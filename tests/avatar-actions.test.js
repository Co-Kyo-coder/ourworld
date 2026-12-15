import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import WebSocket from 'ws';
import { DEFAULT_ACTIONS, LIMITS, avatarLayout, validateAvatar } from '../shared/avatar.js';
import { createWorldServer } from '../server/world.js';

// Make small, real RGBA atlases without depending on the canvas renderer.
function avatar(size,rows) {
  function chunk(type,data) {
    const b = Buffer.alloc(12+data.length);
    b.writeUInt32BE(data.length);
    b.write(type,4);
    data.copy(b,8);
    b.writeUInt32BE(crc32(b.subarray(4,-4)),b.length-4);
    return b;
  }
  const width = size*7, height = size*rows;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height,4);
  header[8] = 8; header[9] = 6;
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(Buffer.alloc((1+width*4)*height))),chunk('IEND',Buffer.alloc(0))
  ]);
  return {...avatarLayout(width,height),name:'访客',sprite:'data:image/png;base64,'+png.toString('base64')};
}

test('v3 原图按额外行数生成默认动作，支持两个帧尺寸和无动作的 56 像素角色',()=>{
  assert.deepEqual(DEFAULT_ACTIONS.map(a=>a.name),['招手','开心','爱心']);
  assert.equal(avatarLayout(224,320).version,2);
  for (const [width,height] of [[224,351],[224,608],[392,504],[392,1064],[336,576]]) {
    assert.equal(avatarLayout(width,height),null);
  }
  for (const [size,rows] of [[32,11],[32,18],[56,10],[56,13],[56,18]]) {
    const pack = avatar(size,rows);
    assert.equal(pack.version,3);
    assert.deepEqual(pack.actions,Array.from({length:rows-10},(_,i)=>({
      name:'动作'+(i+1),frames:7,fps:7,loops:2
    })));
    assert.deepEqual(validateAvatar(pack).value,pack);
  }
});

test('v3 JSON 动作元数据、行数、时长和图片均须通过校验',()=>{
  const pack = avatar(32,11);
  const action = {name:' 轻跳 ',frames:5,fps:1,loops:2};
  const checked = validateAvatar({...pack,actions:[action]});
  assert.deepEqual(checked.value.actions,[{...action,name:'轻跳'}]);
  for (const data of [
    {version:2},{columns:6},{frameHeight:56},{frameWidth:56},{rows:12},{rows:10},
    {actions:null},{actions:undefined},{actions:[]},{actions:[action,action]},{actions:[null]},
    {sprite:avatar(32,12).sprite},{sprite:avatar(56,11).sprite},{sprite:'data:image/png;base64,AAAA'},
    {sprite:'data:image/png;base64,'+'A'.repeat(Math.ceil(LIMITS.avatarBytes/3)*4+4)}
  ]) assert.equal(validateAvatar({...pack,...data}).ok,false);
  for (const bad of [
    {name:' '},{name:'长'.repeat(13)},{name:'a\nb'},{frames:0},{frames:8},{frames:1.5},{frames:6},
    {fps:0},{fps:17},{fps:'2'},{fps:1.5},{loops:0},{loops:5},{loops:1.5},{loops:undefined},{script:'extra'}
  ]) assert.equal(validateAvatar({...pack,actions:[{...action,...bad}]}).ok,false);
});

test('创作工具包的两套角色可直接导入，单行动作与对应帧尺寸一致',async()=>{
  for (const [size,suffix,strip] of [[32,'','action-wave'],[56,'-56','action-heart-56']]) {
    const base='public/templates/avatar-actions'+suffix;
    const pack=JSON.parse(await readFile(base+'.json','utf8'));
    const checked=validateAvatar(pack);
    assert.ok(checked.ok);
    assert.deepEqual(checked.value.actions,DEFAULT_ACTIONS);
    assert.equal(checked.value.frameWidth,size);
    assert.deepEqual(Buffer.from(pack.sprite.split(',')[1],'base64'),await readFile(base+'.png'));
    const row=await readFile('public/templates/'+strip+'.png');
    assert.equal(row.readUInt32BE(16),size*7);
    assert.equal(row.readUInt32BE(20),size);
  }
});

async function start(t) {
  t.mock.timers.enable({apis:['Date'],now:100000});
  const app = await createWorldServer({persistenceDir:false});
  t.after(()=>app.close());
  const {port} = await app.listen(0,'127.0.0.1');
  return async function client() {
    const ws = new WebSocket('ws://127.0.0.1:'+port+'/ws-city');
    await once(ws,'open');
    const stream = on(ws,'message',{signal:AbortSignal.timeout(5000)});
    const send = msg=>ws.send(JSON.stringify(msg));
    const next = async type=>{
      for (;;) {
        const {value:[raw]} = await stream.next();
        const msg = JSON.parse(raw);
        if (msg.type === type) return msg;
        assert.ok(!['error','emote'].includes(msg.type),'收到意外消息 '+raw);
      }
    };
    const join = async (extra={})=>{
      send({type:'join',room:'lamplight',...extra});
      return next('welcome');
    };
    // Room sync precedes a subsequent chat echo on this same connection.
    const noEmote = async ()=>{
      send({type:'chat',text:'同步完毕'});
      await next('chat');
    };
    return {send,next,join,noEmote};
  };
}

test('换装仅更新外观，保留玩家身份、位置、朝向且通知同房玩家',async t=>{
  const client=await start(t);
  const actor=await client(),guest=await client();
  const {id,map}=await actor.join({skin:'winter'});
  await guest.join();
  await actor.next('players');
  const spot={x:map.spawn.x+1,y:map.spawn.y,dir:'right'};
  actor.send({type:'move',...spot});
  await guest.next('move');
  const custom=avatar(32,11);
  actor.send({type:'profile',skin:'classic',avatar:custom,name:'旅人甲',color:'#eeddee',
    id:'other',room:'studio',x:0,y:0,dir:'left'});
  const changed=await guest.next('players');
  assert.equal(changed.resetEmote,id);
  assert.deepEqual(changed,await actor.next('players'));
  assert.deepEqual(changed.players.find(p=>p.id===id),{...spot,id,name:'旅人甲',color:'#eeddee',skin:'classic',avatar:custom});
  actor.send({type:'profile',skin:'winter',avatar:{...custom,actions:[]}});
  assert.match((await actor.next('error')).message,/动作/);
  assert.deepEqual((await guest.join()).players.find(p=>p.id===id).avatar,custom);
});

test('同一地图允许不同皮肤，动作全房同步、限频、补播且到期停止',async t=>{
  const client = await start(t);
  const actor = await client(), guest = await client();
  const {id} = await actor.join({skin:'winter'});
  const {players} = await guest.join();
  assert.deepEqual(players.map(p=>p.skin),['winter','classic']);
  const update = await actor.next('players');
  assert.deepEqual(update.players,players);
  for (const index of [-1,3,0.2,'1',null]) {
    actor.send({type:'emote',index});
    assert.match((await actor.next('error')).message,/动作/);
  }
  actor.send({type:'emote',id:'伪造',elapsed:1200,index:2});
  const expected = {type:'emote',id,index:2,elapsed:0};
  assert.deepEqual(await actor.next('emote'),expected);
  assert.deepEqual(await guest.next('emote'),expected);
  actor.send({type:'emote',index:1});
  assert.match((await actor.next('error')).message,/频繁/);
  t.mock.timers.tick(750);
  const late = await client();
  await late.join();
  assert.deepEqual(await late.next('emote'),{...expected,elapsed:750});
  t.mock.timers.tick(1250);
  await late.join();
  await late.noEmote();
  actor.send({type:'join',room:'lamplight',skin:'other'});
  assert.match((await actor.next('error')).message,/造型/);
});

test('自定义角色仅能播放上传的动作，移动、重选和换房清除动作，旧包不继承内置行',async t=>{
  const client = await start(t);
  const actor = await client(), guest = await client();
  const custom = {...avatar(56,11),actions:[{name:'拉琴',frames:5,fps:1,loops:2}]};
  const {id,map} = await actor.join({avatar:custom});
  assert.deepEqual((await guest.join()).players[0].avatar,custom);
  actor.send({type:'emote',index:1});
  assert.match((await actor.next('error')).message,/动作/);
  const play = async ()=>{
    actor.send({type:'emote',index:0});
    await actor.next('emote');
    assert.deepEqual(await guest.next('emote'),{type:'emote',id,index:0,elapsed:0});
  };
  await play();
  t.mock.timers.tick(9800);
  await guest.join();
  assert.equal((await guest.next('emote')).elapsed,9800);
  actor.send({type:'move',x:map.spawn.x+1,y:map.spawn.y,dir:'right'});
  await guest.next('move');
  await guest.join();
  await guest.noEmote();
  await play();
  await actor.join({avatar:custom});
  assert.equal((await guest.next('players')).resetEmote,id);
  t.mock.timers.tick(600);
  await guest.join();
  await guest.noEmote();
  await play();
  await actor.join({room:'studio',avatar:custom});
  t.mock.timers.tick(500);
  await guest.join({room:'studio'});
  await guest.noEmote();
  const legacy = JSON.parse(await readFile(new URL('../public/templates/avatar-template.json',import.meta.url)));
  await actor.join({room:'studio',avatar:{...legacy,actions:custom.actions}});
  actor.send({type:'emote',index:0});
  assert.match((await actor.next('error')).message,/没有这个动作/);
});
