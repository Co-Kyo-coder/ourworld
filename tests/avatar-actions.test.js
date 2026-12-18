import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import WebSocket from 'ws';
import { createHash } from 'node:crypto';
import { DEFAULT_ACTIONS, LIMITS, avatarLayout, validateAvatar } from '../shared/avatar.js';
import { createWorldServer } from '../server/world.js';
import { testLogin } from './login.js';

function description({sprite,...metadata}){
  return {...metadata,hash:createHash('sha256').update(Buffer.from(sprite.slice(22),'base64')).digest('hex')};
}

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
  const width = size*12, height = size*rows;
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

test('仅接受 64 和 128 像素方帧，额外行按顺序生成默认动作',()=>{
  assert.deepEqual(DEFAULT_ACTIONS.map(a=>a.name),['招手','开心','爱心']);
  for (const [width,height] of [[768,960],[768,1600],[1536,1920],[1536,3200],[448,832],[896,1664],[96,128],[224,320],[224,416],[392,728],[448,639],[448,641],[448,1216],[449,832],[672,960],[896,832],[896,1281],[896,2432]]) {
    assert.equal(avatarLayout(width,height),null);
  }
  for(const size of [64,128])for(let rows=16;rows<=24;rows++){
    const pack = avatar(size,rows);
    assert.equal(pack.version,4);
    assert.equal(pack.frameWidth,size);
    assert.equal(pack.frameHeight,size);
    assert.deepEqual(pack.actions,Array.from({length:rows-16},(_,i)=>({
      name:'动作'+(i+1),frames:12,fps:7,loops:2
    })));
    assert.deepEqual(validateAvatar(pack).value,pack);
  }
});

test('v4 JSON 动作元数据、行数、时长和图片均须通过校验',()=>{
  const pack = avatar(64,17);
  const action = {name:' 轻跳 ',frames:5,fps:1,loops:2};
  const checked = validateAvatar({...pack,actions:[action]});
  assert.deepEqual(checked.value.actions,[{...action,name:'轻跳'}]);
  for (const data of [
    {version:2},{columns:6},{frameHeight:56},{frameWidth:56},{rows:18},{rows:16},
    {frameWidth:128},{frameHeight:128},{frameWidth:128,frameHeight:128},{sprite:avatar(128,17).sprite},
    {actions:null},{actions:undefined},{actions:[]},{actions:[action,action]},{actions:[null]},
    {sprite:avatar(64,18).sprite},{sprite:avatar(56,17).sprite},{sprite:'data:image/png;base64,AAAA'},
    {sprite:'data:image/png;base64,'+'A'.repeat(Math.ceil(LIMITS.avatarBytes/3)*4+4)}
  ]) assert.equal(validateAvatar({...pack,...data}).ok,false);
  assert.equal(validateAvatar({...pack,actions:[{...action,frames:12,fps:3}]}).ok,true);
  for(const kind of ['idle','walk']){
    for(const n of [0,17,1.5,'3',undefined]){
      const fps=structuredClone(pack.fps);
      fps[kind]['up-left']=n;
      assert.equal(validateAvatar({...pack,fps}).ok,false);
    }
  }
  assert.equal(validateAvatar({...pack,fps:undefined}).ok,false);
  for (const bad of [
    {name:' '},{name:'长'.repeat(13)},{name:'a\nb'},{frames:0},{frames:13},{frames:1.5},{frames:6},
    {fps:0},{fps:17},{fps:'2'},{fps:1.5},{loops:0},{loops:5},{loops:1.5},{loops:undefined},{script:'extra'}
  ]) assert.equal(validateAvatar({...pack,actions:[{...action,...bad}]}).ok,false);
});

async function start(t) {
  t.mock.timers.enable({apis:['Date'],now:100000});
  const {auth,login}=testLogin();
  const app = await createWorldServer({persistenceDir:false,auth});
  t.after(()=>app.close());
  const {port} = await app.listen(0,'127.0.0.1');
  const headers=await login('http://127.0.0.1:'+port);
  return async function client() {
    const ws = new WebSocket('ws://127.0.0.1:'+port+'/ws-city',{headers});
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
  const {id,map}=await actor.join();
  await guest.join();
  await actor.next('players');
  const spot={x:map.spawn.x+1,y:map.spawn.y,dir:'right'};
  actor.send({type:'move',...spot});
  await guest.next('move');
  const custom=avatar(128,17);
  actor.send({type:'profile',avatar:custom,name:'旅人甲',color:'#eeddee',
    id:'other',room:'studio',x:0,y:0,dir:'left'});
  const changed=await guest.next('players');
  assert.equal(changed.resetEmote,id);
  assert.deepEqual(changed,await actor.next('players'));
  assert.deepEqual(changed.players,[{...spot,id,name:'旅人甲',color:'#eeddee',avatar:description(custom)}]);
  actor.send({type:'profile',avatar:{...custom,actions:[]}});
  assert.match((await actor.next('error')).message,/动作/);
  assert.deepEqual((await guest.join()).players.find(p=>p.id===id).avatar,description(custom));
});

test('同一地图允许不同皮肤，动作全房同步、限频、补播且到期停止',async t=>{
  const client = await start(t);
  const actor = await client(), guest = await client();
  const {id} = await actor.join();
  const {players} = await guest.join();
  assert.ok(players.every(p=>!('skin' in p)));
  const update = await actor.next('players');
  assert.deepEqual(update.players,[players[1]]);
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
  actor.send({type:'join',room:'lamplight',avatar:{...avatar(64,16),frameWidth:32}});
  assert.match((await actor.next('error')).message,/64/);
});

test('自定义角色仅能播放上传的动作，移动、重选和换房清除动作，空动作包不继承内置行',async t=>{
  const client = await start(t);
  const actor = await client(), guest = await client();
  const custom = {...avatar(64,17),actions:[{name:'拉琴',frames:5,fps:1,loops:2}]};
  const {id,map} = await actor.join({avatar:custom});
  assert.deepEqual((await guest.join()).players[0].avatar,description(custom));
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
  await actor.join({room:'studio',avatar:avatar(64,16)});
  actor.send({type:'emote',index:0});
  assert.match((await actor.next('error')).message,/没有这个动作/);
});
