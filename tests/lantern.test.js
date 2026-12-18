import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes,createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { crc32 } from '../shared/png.js';
import { mergePlayers,roomSkins } from '../src/city/room-skins.js';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { createWorldServer } from '../server/world.js';
import { MAP_LIMIT } from '../server/catalog.js';
import { testLogin } from './login.js';
import { encodeMove,receiveMoves } from '../shared/movement.js';
import { canWalk, packMap, unpackMap, SNAPSHOT_WIDTH, SNAPSHOT_HEIGHT } from '../shared/owmap.js';

async function start(t, persistenceDir=false, capacity=20) {
  const {auth,login}=testLogin();
  const app = await createWorldServer({persistenceDir,capacity,auth});
  const address = await app.listen(0,'127.0.0.1');
  const host = '127.0.0.1:'+address.port;
  const http = 'http://'+host+'/api/city';
  let stopped = false;
  const stop = async () => {
    if (!stopped) await app.close();
    stopped = true;
  };
  t.after(stop);
  const member=await login(http);
  async function client(headers={},autoPong=true) {
    const ws = new WebSocket('ws://'+host+'/ws-city',{headers,autoPong});
    const queue = [];
    let wake;
    ws.on('message', (raw,binary) => {
      queue.push(binary?{type:'moves',data:Uint8Array.from(raw).buffer}:JSON.parse(raw));
      wake?.();
    });
    await once(ws,'open');
    const send = msg => ws.send(JSON.stringify(msg));
    async function next(type, match = () => true) {
      const timeout = AbortSignal.timeout(3000);
      while (true) {
        const i = queue.findIndex(m => m.type === type && match(m));
        if (i >= 0) return queue.splice(i,1)[0];
        await new Promise((res,rej) => {
          const fail = () => rej(Error('未收到 '+type));
          timeout.addEventListener('abort',fail,{once:true});
          wake = () => { timeout.removeEventListener('abort',fail); res(); };
        });
      }
    }
    return {
      ws, send, next, queue,
      enter(room,extra={}) {
        send({type:'join',room,name:'旅人',...extra});
        return next('welcome');
      }
    };
  }
  const list = token => fetch(http+'/rooms', token ? {headers:{'X-Owner':token}} : {}).then(r => r.json());
  const maps = headers => fetch(http+'/maps',{headers}).then(r=>r.json());
  return {http, stop, list, maps, client,member,login};
}

test('地图点选仅允许同房在线玩家，陌生玩家的好友码不公开',async t=>{
  const app=await start(t);
  const a=await app.client(app.member),b=await app.client(await app.login(app.http,'13800000002'));
  const guest=await app.client();
  const room=await a.enter('studio');
  const visitor=await guest.enter(room.room);
  const other=await b.enter(room.room);
  const {code}=await b.next('friends');
  const select=async player=>{
    a.send({type:'friends',action:'select',player});
    return a.next('friends',m=>m.selected||m.error);
  };
  assert.match((await select(visitor.id)).error,/游客/);
  assert.deepEqual(await select(other.id),{type:'friends',selected:other.id});
  b.send({type:'friends',action:'request',player:room.id});
  await a.next('friends',m=>m.list?.[0]?.state==='incoming');
  assert.equal((await select(other.id)).code,code);
  await b.enter('lantern');
  assert.match((await select(other.id)).error,/找不到/);
});

test('移动协议协商后合并位置并保留精度，兼容旧连接与越界校正',async t=>{
  const app=await start(t);
  const mover=await app.client(),viewer=await app.client(),legacy=await app.client();
  const first=await mover.enter('studio',{sync:1});
  const view=await viewer.enter(first.room,{sync:1});
  const old=await legacy.enter(first.room);
  assert.equal(first.sync,1);
  assert.equal(old.sync,undefined);
  assert.equal(old.players[0].actor,undefined);
  const {x,y}=first.players[0];
  const last={x,y,dir:'left'};
  mover.ws.send(encodeMove({...last,dir:'right'}));
  mover.ws.send(encodeMove(last));
  assert.equal((await legacy.next('move')).dir,'right');
  assert.equal((await legacy.next('move')).dir,'left');
  const moves=[];
  const actors=new Map(view.players.map(p=>[p.actor,p]));
  const batch=await viewer.next('moves');
  receiveMoves(batch.data,actors,view.id,m=>moves.push(m));
  assert.equal(batch.data.byteLength,21);
  assert.deepEqual(moves,[{...last,id:first.id,type:'move',floor:undefined}]);
  mover.ws.send(encodeMove({...last,x:NaN}));
  assert.equal((await mover.next('move')).x,x);
  const other=old.players.find(p=>p.id===old.id);
  const join=await viewer.next('players',msg=>msg.players.some(p=>p.id===old.id));
  actors.set(join.players[0].actor,join.players[0]);
  legacy.send({type:'move',x:other.x,y:other.y,dir:'up'});
  receiveMoves((await viewer.next('moves')).data,actors,view.id,m=>moves.push(m));
  assert.equal(moves[1].id,old.id);
});

test('迁移旧皮肤表只保留首个公开版本并保留所有私有收藏',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-migrate-'));
  let app=await start(t,root);
  t.after(async()=>{await app.stop();await rm(root,{force:true,recursive:true});});
  await app.login(app.http,'13800000002');
  await app.stop();
  const custom=JSON.parse(await readFile('public/templates/avatar-actions.json'));
  const id=createHash('sha256').update(custom.sprite).digest('hex');
  const db=new DatabaseSync(join(root,'accounts.sqlite'));
  try{
    // Replace the empty fixture schema with its pre-upgrade layout.
    db.exec(`DROP TABLE shared_skins; DROP TABLE skins;
      CREATE TABLE skins(owner TEXT,id TEXT,name TEXT,frameWidth INTEGER,actions INTEGER,data TEXT,PRIMARY KEY(owner,id));
      CREATE TABLE shared_skins(owner TEXT,id TEXT,token TEXT UNIQUE,PRIMARY KEY(owner,id));`);
    for(const {owner} of db.prepare('SELECT owner FROM accounts ORDER BY rowid').all()){
      db.prepare('INSERT INTO skins VALUES(?,?,?,?,?,?)').run(owner,id,custom.name,64,custom.actions.length,JSON.stringify(custom));
      db.prepare('INSERT INTO shared_skins VALUES(?,?,?)').run(owner,id,randomBytes(32).toString('hex'));
    }
  }finally{db.close();}
  app=await start(t,root);
  const visitor=await app.login(app.http,'13800000002');
  const list=await (await fetch(app.http+'/community/skins',{headers:app.member})).json();
  assert.equal(list.length,1);
  assert.equal(list[0].owner,true);
  const get=async path=>(await fetch(app.http+'/me/'+path,{headers:visitor})).json();
  assert.equal((await get('creations')).skins[0].visibility,'private');
  assert.deepEqual(await get('skins/'+id),custom);
});

test('好友须双向确认，私聊隔离，非公开房间只可受邀传送，删除后撤销权限',async t=>{
  const app=await start(t);
  const a=await app.client(app.member),b=await app.client(await app.login(app.http,'13800000002'));
  const guest=await app.client();
  const home=await a.enter('studio',{name:'甲',create:'private'});
  await b.enter('lantern',{name:'乙',create:'public'});
  await guest.enter(home.room);
  const {code:A}=await a.next('friends'),{code:B}=await b.next('friends');
  const act=(client,action,code,extra)=>client.send({type:'friends',action,code,...extra});
  const error=client=>client.next('friends',m=>!!m.error);
  act(guest,'request',A);
  assert.equal((await error(guest)).error,'请先登录');
  act(a,'request',B);
  await b.next('friends',m=>m.list?.[0]?.state==='incoming');
  act(a,'accept',B);
  await error(a);
  act(b,'chat',A,{text:'还没同意'});
  await error(b);
  act(b,'accept',A);
  const list=await b.next('friends',m=>m.list?.[0]?.state==='friend');
  assert.equal(list.list[0].map,undefined);
  assert.ok(!JSON.stringify(list).includes(home.room));
  const visit=invite=>b.send({type:'join',friend:{code:A,invite},name:'乙'});
  visit();
  assert.match((await b.next('error')).message,/需要好友邀请/);
  act(a,'chat',B,{text:'<b>私聊</b>'});
  const message=await b.next('friends',m=>m.entry);
  assert.equal(message.entry.text,'<b>私聊</b>');
  assert.equal(message.player,undefined);
  assert.equal(guest.queue.some(m=>m.type==='chat'||m.entry),false);
  await b.next('friends',m=>m.list?.[0]?.unread===1);
  act(b,'read',A,{through:message.entry.id});
  await b.next('friends',m=>m.list?.[0]?.unread===0);
  act(a,'invite',B);
  const invitation=await b.next('friends',m=>m.list?.[0]?.invite);
  const {invite}=invitation.list[0];
  visit('stale');
  assert.match((await b.next('error')).message,/失效/);
  visit(invite);
  const arrived=await b.next('welcome');
  assert.equal(arrived.room,home.room);
  await b.next('friends',m=>m.list?.[0]?.same&&!m.list[0].invite);
  act(b,'chat',A,{text:'同房私聊'});
  assert.equal((await a.next('friends',m=>m.entry?.text==='同房私聊')).player,arrived.id);
  assert.equal(guest.queue.some(m=>m.type==='chat'||m.entry),false);
  act(b,'remove',A);
  await a.next('friends',m=>m.list?.length===0);
  act(a,'history',B);
  await error(a);
  act(a,'invite',B);
  await error(a);
  a.send({type:'join',friend:{code:B}});
  assert.match((await a.next('error')).message,/好友关系/);
});

test('好友关系和离线消息重启后保留，公开传送跟随好友当前房间',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-friends-'));
  let app=await start(t,root);
  t.after(async()=>{await app.stop();await rm(root,{recursive:true,force:true});});
  let a=await app.client(app.member),b=await app.client(await app.login(app.http,'13800000002'));
  const home=await a.enter('studio');
  await b.enter(home.room);
  const {code:A}=await a.next('friends'),{code:B}=await b.next('friends');
  a.send({type:'friends',action:'request',code:B});
  await b.next('friends',m=>m.list?.[0]?.state==='incoming');
  b.send({type:'friends',action:'accept',code:A});
  await a.next('friends',m=>m.list?.[0]?.online);
  b.ws.close();
  await a.next('friends',m=>m.presence?.online===false);
  a.send({type:'friends',action:'chat',code:B,text:'晚点见'});
  await a.next('friends',m=>m.done==='chat');
  await app.stop();
  app=await start(t,root);
  a=await app.client(app.member);
  b=await app.client(await app.login(app.http,'13800000002'));
  await a.enter('studio');
  await b.enter('lantern');
  const saved=await b.next('friends');
  assert.equal(saved.list[0].code,A);
  assert.equal(saved.list[0].unread,1);
  b.send({type:'friends',action:'history',code:A});
  assert.equal((await b.next('friends',m=>m.history)).history[0].text,'晚点见');
  const next=await a.enter('studio',{create:'public'});
  assert.equal((await b.enter('',{friend:{code:A}})).room,next.room);
});

test('同房上下楼校验楼梯和楼层，保留邀请、坐标、展位和房主',async t=>{
  const app=await start(t);
  const body=await readFile('docs/creator-kit/Stitched.owmap');
  const {id}=await (await fetch(app.http+'/maps',{method:'POST',headers:{...app.member,'X-Visibility':'private'},body})).json();
  const host=await app.client(app.member),guest=await app.client();
  const startRoom=await host.enter(id,{create:'private'});
  const invite=await guest.enter(startRoom.room);
  assert.equal(invite.mapVisibility,'private');
  assert.equal(invite.floor,'main');
  host.send({type:'stairs',to:'up'});
  assert.equal((await host.next('stairs')).denied,true);
  const pos={x:1010,y:365};
  host.send({type:'move',floor:'main',...pos,dir:'right'});
  assert.equal((await guest.next('move')).x,pos.x);
  host.send({type:'stairs',to:'up'});
  assert.deepEqual(await host.next('stairs'),{type:'stairs',floor:'up',...pos});
  const roster=await guest.next('players');
  assert.equal(roster.hostId,startRoom.id);
  assert.equal(roster.players.length,1);
  assert.equal(mergePlayers(invite.players,roster).length,2);
  const upstairs=roster.players.find(p=>p.id===startRoom.id);
  assert.equal(upstairs.floor,'up');
  assert.ok(!('x' in upstairs));
  host.send({type:'move',floor:'main',x:1100,y:365,dir:'right'});
  assert.equal((await host.next('move')).x,pos.x);
  const art={title:'阁楼',pixels:'4'.repeat(1024)};
  host.send({type:'hang',point:'up:frame',art});
  assert.deepEqual((await guest.next('art')).art,art);
  host.send({type:'stairs',to:'main'});
  assert.deepEqual(await host.next('stairs'),{type:'stairs',floor:'main',...pos});
  assert.equal((await guest.next('players')).players.find(p=>p.id===startRoom.id).x,pos.x);
});

test('账号昵称重启后保留，其他账号不能读取或覆盖',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-nickname-'));
  let app=await start(t,root);
  const account=async headers=>(await (await fetch(new URL('/api/auth/session',app.http),{headers})).json()).account;
  const {id}=await account(app.member);
  const save=headers=>fetch(new URL('/api/auth/nickname',app.http),{
    method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({id,name:'雨夜'})
  });
  assert.equal((await save(app.member)).status,200);
  await app.stop();
  app=await start(t,root);
  t.after(()=>rm(root,{recursive:true,force:true}));
  const other=await app.login(app.http,'13800000002');
  assert.equal((await account(other)).name,undefined);
  assert.equal((await save(other)).status,401);
  assert.equal((await account(app.member)).name,'雨夜');
});

test('角色按账号保存，重启、旧缓存迁移和切回内置造型都保留原动作',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-look-'));
  let app=await start(t,root);
  const endpoint=()=>app.http+'/me/appearance';
  const read=headers=>fetch(endpoint(),{headers});
  const save=(body,headers=app.member)=>fetch(endpoint(),{method:'POST',
    headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const custom=JSON.parse(await readFile('public/templates/avatar-actions.json'));
  custom.actions[0].name='举手';
  const look={color:'#fb8436',wearing:true,custom};
  assert.equal((await read({})).status,401);
  assert.equal((await save(look,{origin:app.member.origin})).status,401);
  assert.equal((await save({...look,initial:true},{...app.member,'X-Profile-Id':'wrong'})).status,401);
  assert.equal((await read(app.member)).headers.get('cache-control'),'no-store');
  assert.equal(await (await read(app.member)).json(),null);
  assert.deepEqual(await (await save({...look,initial:true})).json(),look);
  assert.equal((await save({...look,name:'云雀',custom:{...custom,sprite:'invalid'}})).status,400);
  assert.equal((await save({...look,name:'云雀'})).status,200);
  await app.stop();
  app=await start(t,root);
  t.after(()=>rm(root,{recursive:true,force:true}));
  const other=await app.login(app.http,'13800000002');
  assert.equal(await (await read(other)).json(),null);
  const builtin={wearing:false,color:'#123456'};
  assert.equal((await save({...builtin,name:'小满'},other)).status,200);
  assert.deepEqual(await (await save({...look,initial:true},other)).json(),{...builtin,custom});
  assert.deepEqual(await (await read(app.member)).json(),look);
  const stale=await save({...look,initial:true,color:'#aaaaaa',custom:{...custom,name:'旧缓存'}});
  assert.deepEqual(await stale.json(),look);
  assert.equal((await save({name:'云雀',wearing:false,color:'#abcdef'})).status,200);
  assert.deepEqual(await (await read(app.member)).json(),{color:'#abcdef',wearing:false,custom});
});

test('我的皮肤迁移旧账号造型，隔离账号，更新动作不重复，重启后仍能换装',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-skins-'));
  let app=await start(t,root);
  const custom=JSON.parse(await readFile('public/templates/avatar-actions.json'));
  const look={color:'#fb8436',wearing:true,custom};
  const list=async(headers=app.member)=>(await (await fetch(app.http+'/me/creations',{headers})).json()).skins??[];
  const save=skin=>fetch(app.http+'/me/appearance',{method:'POST',
    headers:{...app.member,'Content-Type':'application/json'},body:JSON.stringify({...look,name:'云雀',custom:skin})});
  const read=(id,headers=app.member)=>fetch(app.http+'/me/skins/'+id,{headers});
  const db=new DatabaseSync(join(root,'accounts.sqlite'));
  try{
    db.prepare('INSERT INTO appearances(owner,data) SELECT owner,? FROM accounts').run(JSON.stringify(look));
  }finally{db.close();}
  const [original]=await list();
  assert.deepEqual(original,{id:createHash('sha256').update(custom.sprite).digest('hex'),name:custom.name,
    frameWidth:64,actions:custom.actions.length,wearing:true,visibility:'private'});
  const other=await app.login(app.http,'13800000002');
  assert.deepEqual(await list(other),[]);
  assert.equal((await read(original.id,{})).status,401);
  assert.equal((await read(original.id,other)).status,404);
  assert.deepEqual(await (await read(original.id)).json(),custom);
  const hd={...structuredClone(custom),name:'高清',frameWidth:128,frameHeight:128,
    sprite:'data:image/png;base64,'+(await readFile('public/templates/avatar-actions-128.png')).toString('base64')};
  assert.equal((await save(hd)).status,200);
  assert.deepEqual((await list()).map(x=>[x.name,x.wearing]),[['高清',true],[custom.name,false]]);
  await app.stop();
  app=await start(t,root);
  t.after(()=>rm(root,{recursive:true,force:true}));
  custom.actions[0].name='问好';
  assert.equal((await save(custom)).status,200);
  const entries=await list();
  assert.equal(entries.length,2);
  assert.equal(entries[0].wearing,false);
  assert.deepEqual(entries[1],original);
  assert.deepEqual(await (await read(entries[0].id)).json(),hd);
  assert.deepEqual(await (await read(original.id)).json(),custom);
});

test('社区仅公开授权作品，皮肤和双语词集导入为非公开副本，撤回与重启后继续使用',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-community-'));
  let app=await start(t,root);
  let visitor=await app.login(app.http,'13800000002');
  const post=(path,headers=app.member,body,extra={})=>fetch(app.http+'/'+path,{method:'POST',
    headers:{...headers,'Content-Type':'application/json',...extra},body:JSON.stringify(body)});
  const read=(path,headers=visitor)=>fetch(app.http+'/'+path,{headers});
  const view=async(path,headers)=>(await read(path,headers)).json();
  const custom=JSON.parse(await readFile('public/templates/avatar-actions.json'));
  const set={name:'动物朋友',languages:['zh-CN','en'],words:['猫','狗','鹿'],translations:['cat','dog','deer']};
  assert.equal((await post('me/appearance',app.member,{name:'青山',color:'#fb8436',wearing:true,custom})).status,200);
  const {id}=await (await post('word-sets',app.member,set,{'X-Visibility':'private'})).json();
  const mine=await view('me/creations',app.member);
  const skin=mine.skins[0].id;
  assert.equal(mine.wordSets[0].visibility,'private');
  assert.deepEqual(await view('community/skins'),[]);
  assert.deepEqual(await view('community/word-sets'),[]);
  assert.equal((await view('word-sets')).length,1);
  assert.equal((await view('word-sets',app.member)).length,2);
  assert.equal((await post('me/import/word-sets/'+id,visitor)).status,404);
  assert.equal((await post('me/word-sets/'+id+'/public',visitor)).status,404);
  assert.equal((await post('me/skins/'+skin+'/public',visitor)).status,404);
  assert.equal((await post('me/skins/'+skin+'/public')).status,200);
  assert.equal((await post('me/word-sets/'+id+'/public')).status,200);
  const [published]=await view('community/skins',{});
  const [words]=await view('community/word-sets',{});
  assert.equal(published.owner,false);
  assert.equal(published.sprite,undefined);
  assert.notEqual(published.id,skin);
  assert.equal(words.id,id);
  assert.equal(words.words,undefined);
  assert.equal(words.translations,undefined);
  assert.deepEqual(await view('community/skins/'+published.id),custom);
  for(const path of ['skins/'+published.id,'word-sets/'+id]){
    assert.equal((await post('me/import/'+path,{})).status,401);
    assert.equal((await post('me/import/'+path,visitor)).status,201);
    assert.ok(!(await post('me/import/'+path,visitor)).ok);
  }
  assert.equal((await view('community/skins'))[0].imported,true);
  assert.equal((await view('community/word-sets'))[0].imported,true);
  const copied=await view('me/creations');
  assert.equal(copied.skins[0].wearing,false);
  assert.equal(copied.skins[0].visibility,'private');
  assert.equal(copied.wordSets[0].visibility,'private');
  assert.notEqual(copied.wordSets[0].id,id);
  const copy=copied.wordSets[0].id;
  const player=await app.client(visitor);
  const {room}=await player.enter('studio');
  player.send({type:'roomSettings',room,wordSetId:id});
  await player.next('roomSettings',m=>m.settings.wordSet.id===id);
  assert.equal((await post('me/word-sets/'+id+'/private')).status,200);
  await player.next('roomSettings',m=>m.settings.wordSet.id==='system');
  player.send({type:'roomSettings',room,wordSetId:id});
  await player.next('error',e=>e.message==='词集不存在');
  player.send({type:'roomSettings',room,wordSetId:copy});
  await player.next('roomSettings',m=>m.settings.wordSet.id===copy);
  const guest=await app.client();
  const viewing=await guest.enter(room);
  assert.equal(viewing.settings.wordSet.name,set.name);
  assert.equal(viewing.settings.wordSet.words,undefined);
  guest.send({type:'roomSettings',room,capacity:2});
  assert.match((await guest.next('error')).message,/只有当前房主/);
  guest.send({type:'paint',room,action:'start'});
  assert.match((await guest.next('error')).message,/只有房主/);
  await player.enter('lamplight');
  await guest.next('players',m=>m.hostId===viewing.id);
  await guest.next('roomSettings',m=>m.settings.wordSet.id==='system');
  guest.send({type:'roomSettings',room,wordSetId:copy});
  assert.equal((await guest.next('error')).message,'词集不存在');
  assert.equal((await post('me/skins/'+skin+'/private')).status,200);
  assert.equal((await read('community/skins/'+published.id)).status,404);
  assert.equal((await post('me/import/skins/'+published.id,visitor)).status,404);
  await app.stop();
  app=await start(t,root);
  t.after(()=>rm(root,{recursive:true,force:true}));
  visitor=await app.login(app.http,'13800000002');
  assert.deepEqual(await view('community/skins'),[]);
  assert.deepEqual(await view('community/word-sets'),[]);
  assert.deepEqual(await view('me/skins/'+skin),custom);
  assert.deepEqual(await view('me/word-sets/'+copy),set);
  assert.equal((await view('word-sets'))[1].id,copy);
  assert.equal((await view('word-sets',app.member))[1].id,id);
});

test('快照按作者和版本隔离，旧图首次补生成后重启服务只返回图片',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-snapshot-'));
  let app=await start(t,root);
  const other=await app.login(app.http,'13800000002');
  const {map,files}=unpackMap(await readFile('docs/creator-kit/Courtyard.owmap'));
  const music=(await readFile('src/city/music/rain.mp3')).subarray(0,1728);
  const body=packMap(map,{...files,'bgm/rain.mp3':music});
  const {id}=await (await fetch(app.http+'/maps',{method:'POST',headers:{...app.member,'X-Visibility':'private'},body})).json();
  const preview=headers=>fetch(app.http+'/me/worlds/'+id+'/preview',{headers});
  assert.equal((await preview(other)).status,404);
  assert.equal((await preview({})).status,401);
  const response=await preview(app.member);
  assert.equal(response.status,200);
  const result=unpackMap(await response.arrayBuffer());
  assert.deepEqual(result.map,map);
  assert.ok(!result.files['bgm/rain.mp3']);
  const tag='"'+response.headers.get('x-map-hash')+'"';
  const save=(data,match=tag)=>fetch(app.http+'/me/worlds/'+id+'/preview',{method:'POST',
    headers:{...app.member,'If-Match':match,'Content-Type':'image/png'},body:data});
  assert.equal((await save(body,'old')).status,409);
  assert.equal((await save(body)).status,400);
  const chunk=(name,data)=>{
    const bytes=Buffer.alloc(data.length+12);
    bytes.writeUInt32BE(data.length);bytes.write(name,4);data.copy(bytes,8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4,-4)),bytes.length-4);
    return bytes;
  };
  const header=Buffer.alloc(13);
  header.writeUInt32BE(SNAPSHOT_WIDTH);header.writeUInt32BE(SNAPSHOT_HEIGHT,4);
  header[8]=8;header[9]=6;
  const image=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(Buffer.alloc((SNAPSHOT_WIDTH*4+1)*SNAPSHOT_HEIGHT))),chunk('IEND',Buffer.alloc(0))]);
  assert.equal((await save(image)).status,200);
  assert.equal((await preview({...app.member,'If-None-Match':tag})).status,304);
  assert.equal((await preview({...other,'If-None-Match':tag})).status,404);
  await app.stop();
  app=await start(t,root);
  t.after(()=>rm(root,{recursive:true,force:true}));
  const saved=await preview(app.member);
  assert.equal(saved.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await saved.arrayBuffer()),image);
  const base=app.http+'/me/worlds/'+id;
  async function change(action,data){
    const {stamp}=await (await fetch(base,{headers:app.member})).json();
    const res=await fetch(base+'/'+action,{method:'POST',headers:{...app.member,'If-Match':'"'+stamp+'"'},body:data});
    assert.equal(res.status,200);
  }
  const communityPreview=()=>fetch(app.http+'/community/maps/'+id+'/preview');
  assert.equal((await communityPreview()).status,404);
  await change('public');
  assert.deepEqual(Buffer.from(await (await communityPreview()).arrayBuffer()),image);
  await change('private');
  assert.equal((await communityPreview()).status,404);
  await change('update',packMap({...map,name:'新地图'},files));
  assert.equal((await save(image)).status,409);
  assert.equal((await preview(app.member)).headers.get('content-type'),'application/octet-stream');
  await change('restore/1');
  assert.deepEqual(Buffer.from(await (await preview(app.member)).arrayBuffer()),image);
});

test('账号中心按会话隔离，完整包按地图计量，重登与重启保留统计',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-usage-'));
  let app=await start(t,root);
  const other=await app.login(app.http,'13800000002');
  const get=(headers,query='')=>fetch(app.http+'/me/creations'+query,{headers});
  const mine=async headers=>{
    const result=await get(headers);
    assert.equal(result.status,200);
    assert.equal(result.headers.get('cache-control'),'no-store');
    return result.json();
  };
  const empty={worlds:[],archived:[],wordSets:[],usage:{worldCount:0,publicCount:0,privateCount:0,totalBytes:0,maxBytes:0,wordSetCount:0}};
  assert.deepEqual(await mine(app.member),empty);
  const worlds=[];
  for(const [file,visibility] of [['Courtyard','public'],['Lamplight','private']]){
    const body=await readFile('docs/creator-kit/'+file+'.owmap');
    const {id}=await (await fetch(app.http+'/maps',{method:'POST',headers:{...app.member,'X-Visibility':visibility},body})).json();
    const {name,arrival}=(await app.maps(app.member)).find(map=>map.id===id);
    worlds.push({id,name,visibility,sizeBytes:body.length,...(arrival && {arrival})});
  }
  const words={name:'海边',languages:['en','zh-CN'],words:['Whale','Seahorse','Coral'],translations:['鲸鱼','海马','珊瑚']};
  const posted=await fetch(app.http+'/word-sets',{method:'POST',headers:app.member,body:JSON.stringify(words)});
  assert.equal(posted.status,201);
  const {id}=await posted.json();
  const wordUrl=app.http+'/me/word-sets/'+id;
  assert.equal((await fetch(wordUrl,{headers:other})).status,404);
  assert.deepEqual(await (await fetch(wordUrl,{headers:app.member})).json(),words);
  const expected={worlds,archived:[],wordSets:[{id,name:words.name,languages:words.languages,count:3}],usage:{
    worldCount:2,publicCount:1,privateCount:1,wordSetCount:1,
    totalBytes:worlds[0].sizeBytes+worlds[1].sizeBytes,maxBytes:worlds[1].sizeBytes
  }};
  assert.deepEqual(await mine(app.member),expected);
  const [a,b]=await Promise.all([app.client(app.member),app.client(app.member)]);
  const first=await a.enter(worlds[1].id,{create:'private'});
  assert.notEqual((await b.enter(worlds[1].id,{create:'private'})).room,first.room);
  assert.deepEqual(await mine(app.member),expected);
  const {owner}=JSON.parse(await readFile(join(root,'city',worlds[1].id+'.json')));
  const query='?owner='+owner+'&name=旅人&mapId='+worlds[1].id;
  for(const token of [owner,'a'.repeat(32)]){
    const headers={'X-Owner':token,'X-Room':first.room};
    assert.equal((await get(headers,query)).status,401);
    assert.deepEqual(await (await get({...other,...headers},query)).json(),empty);
  }
  assert.equal((await get({...other,'X-Profile-Id':'wrong'})).status,401);
  const visible=await app.maps(other);
  assert.equal(visible.find(m=>m.id===worlds[0].id).owner,false);
  assert.ok(!visible.some(m=>m.id===worlds[1].id));
  assert.equal((await fetch(new URL('/api/auth/logout',app.http),{method:'POST',headers:{...app.member,'Content-Type':'application/json'},body:'{}'})).status,200);
  assert.equal((await get(app.member)).status,401);
  await app.stop();
  app=await start(t,root);
  const restored=await mine(app.member);
  restored.worlds.sort((a,b)=>a.visibility==='public'?-1:1);
  assert.deepEqual(restored,expected);
  await app.stop();
  await writeFile(join(root,'city',worlds[1].id+'.owmap'),'broken');
  app=await start(t,root);
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.equal((await get(app.member)).status,503);
  assert.deepEqual(await mine(await app.login(app.http,'13800000002')),empty);
});

for(const disk of [false,true])test('世界管理保留 ID、快照与挂画，归档可导出和恢复 · '+(disk?'落盘':'内存'),async t=>{
  const root=disk && await mkdtemp(join(tmpdir(),'ourworld-revisions-'));
  let app=await start(t,root);
  if(root)t.after(async()=>{await app.stop();await rm(root,{recursive:true,force:true});});
  const other=await app.login(app.http,'13800000002');
  const original=await readFile('docs/creator-kit/Courtyard.owmap');
  const {map,files}=unpackMap(original);
  const point=map.points.find(p=>p.kind==='gallery').id;
  const {id}=await (await fetch(app.http+'/maps',{method:'POST',headers:app.member,body:original})).json();
  const path=()=>app.http+'/me/worlds/'+id;
  const get=(suffix='',headers=app.member)=>fetch(path()+suffix,{headers});
  const details=async()=> (await get()).json();
  const mine=async()=> (await fetch(app.http+'/me/creations',{headers:app.member})).json();
  const post=(action,stamp,body,headers=app.member)=>fetch(path()+'/'+action,{
    method:'POST',headers:{...headers,'If-Match':'"'+stamp+'"'},body
  });
  const initial=await details();
  assert.equal(initial.versions.length,1);
  assert.equal(JSON.stringify(initial).includes('owner'),false);
  for(const url of ['','/map/1','/art/1']){
    assert.equal((await get(url,{})).status,401);
    assert.equal((await get(url,other)).status,404);
  }
  for(const action of ['update','archive','restore/1','publish','private']){
    assert.equal((await post(action,initial.stamp,null,{...other,'X-Owner':'a'.repeat(32)})).status,404);
    assert.equal((await post(action,initial.stamp,null,{})).status,401);
  }
  assert.equal((await post('archive',initial.stamp,null,{cookie:app.member.cookie})).status,403);
  const host=await app.client(app.member),guest=await app.client();
  const token='a'.repeat(32);
  const old=await host.enter(id,{create:'public'});
  await guest.enter(old.room,{token});
  const art={title:'午后',pixels:'2'.repeat(1024)};
  host.send({type:'hang',point,art});
  await guest.next('art');
  assert.equal((await post('archive',initial.stamp)).status,409);
  const {stamp}=await details();
  assert.equal((await post('update',stamp,'invalid')).status,400);
  const updated=Buffer.from(packMap({...map,name:'小院新版'},files));
  const concurrent=await Promise.all([post('update',stamp,updated),post('update',stamp,updated)]);
  assert.equal(concurrent.filter(r=>r.ok).length,1);
  assert.ok([409,429].includes(concurrent.find(r=>!r.ok).status));
  assert.equal((await details()).versions.length,2);
  assert.equal((await mine()).usage.totalBytes,updated.length);
  assert.equal((await mine()).usage.worldCount,1);
  assert.deepEqual(await app.list(),[]);
  const bundle=headers=>fetch(app.http+'/maps/'+id,{headers});
  const participant={'X-Owner':token,'X-Room':old.room};
  const snapshot=await bundle(participant);
  assert.deepEqual(Buffer.from(await snapshot.arrayBuffer()),original);
  const cached={'If-None-Match':snapshot.headers.get('etag')};
  assert.equal((await bundle({...participant,...cached})).status,304);
  const newBundle=await bundle(cached);
  assert.notEqual(newBundle.headers.get('etag'),cached['If-None-Match']);
  assert.deepEqual(Buffer.from(await newBundle.arrayBuffer()),updated);
  host.send({type:'hang',point,art:null});
  assert.match((await host.next('error')).message,/旧房间/);
  const visitor=await app.client();
  visitor.send({type:'join',room:old.room});
  assert.match((await visitor.next('error')).message,/接待/);
  const second=await visitor.enter(id);
  assert.equal(second.map.name,'小院新版');
  assert.deepEqual(second.art[point],art);
  const removed=Buffer.from(packMap({...map,name:'空院',points:map.points.filter(p=>p.id!==point)},files));
  assert.equal((await post('update',(await details()).stamp,removed)).status,200);
  assert.deepEqual((await details()).slots.filter(s=>s.title),[]);
  assert.deepEqual((await (await get('/art/2')).json()).art[point],art);
  const latest=(await bundle()).headers.get('etag');
  assert.equal((await post('private',(await details()).stamp)).status,200);
  assert.equal((await bundle({'If-None-Match':latest})).status,404);
  assert.equal((await bundle()).status,404);
  assert.equal((await post('archive',(await details()).stamp)).status,200);
  assert.equal((await mine()).usage.totalBytes,0);
  assert.equal((await mine()).archived[0].id,id);
  assert.equal((await app.maps(app.member)).some(m=>m.id===id),false);
  assert.equal((await bundle(app.member)).status,404);
  if(root){await app.stop();app=await start(t,root);}
  const archived=await details();
  assert.ok(archived.archivedAt);
  assert.equal(archived.visibility,'private');
  for(const [i,bytes] of [original,updated,removed].entries()){
    const response=await get('/map/'+(i+1));
    assert.match(response.headers.get('cache-control'),/no-store/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  }
  assert.equal((await post('publish',archived.stamp)).status,200);
  assert.equal((await post('restore/1',(await details()).stamp)).status,200);
  if(root){await app.stop();app=await start(t,root);}
  const current=await details();
  assert.equal(current.versions.length,4);
  assert.equal(current.visibility,'private');
  assert.equal((await mine()).usage.totalBytes,original.length);
  assert.deepEqual(Buffer.from(await (await bundle(app.member)).arrayBuffer()),original);
  const restored=await (await app.client(app.member)).enter(id);
  assert.deepEqual(restored.art[point],art);
  assert.equal((await post('public',current.stamp)).status,200);
  assert.equal((await bundle()).status,200);
});

test('旧地图无需迁移，提交失败和历史包校验失败保留当前版本',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-legacy-'));
  let app=await start(t,root);
  t.after(async()=>{await app.stop();await rm(root,{recursive:true,force:true});});
  const original=await readFile('docs/creator-kit/Courtyard.owmap');
  const {id}=await (await fetch(app.http+'/maps',{method:'POST',headers:app.member,body:original})).json();
  await app.stop();
  const path=join(root,'city',id+'.json');
  const {owner}=JSON.parse(await readFile(path));
  const legacy=JSON.stringify({owner,art:{}});
  await writeFile(path,legacy);
  app=await start(t,root);
  const url=()=>app.http+'/me/worlds/'+id;
  const detail=async()=> (await fetch(url(),{headers:app.member})).json();
  const modify=async(action,body)=>fetch(url()+'/'+action,{method:'POST',body,
    headers:{...app.member,'If-Match':'"'+(await detail()).stamp+'"'}});
  assert.equal((await detail()).visibility,'public');
  assert.equal(await readFile(path,'utf8'),legacy);
  const next=await readFile('docs/creator-kit/Lamplight.owmap');
  // Make the temporary manifest unwritable after the package write.
  await mkdir(path+'.tmp');
  assert.equal((await modify('update',next)).status,503);
  assert.equal(await readFile(path,'utf8'),legacy);
  assert.equal((await detail()).versions.length,1);
  await rm(path+'.tmp',{recursive:true});
  assert.equal((await modify('update',next)).status,200);
  await app.stop();
  await writeFile(join(root,'city',id+'.owmap'),next);
  app=await start(t,root);
  assert.equal((await modify('restore/1')).status,503);
  assert.equal((await detail()).versions.length,2);
  const current=await fetch(app.http+'/maps/'+id);
  assert.deepEqual(Buffer.from(await current.arrayBuffer()),next);
});

test('全服满额时仍能原 ID 更新，归档释放名额，最后一位不能并发重复占用',async t=>{
  const app=await start(t);
  const body=await readFile('docs/creator-kit/Courtyard.owmap');
  const publish=()=>fetch(app.http+'/maps',{method:'POST',headers:app.member,body});
  const count=MAP_LIMIT-(await app.maps()).length;
  const ids=[];
  for(let i=0;i<count;i++){
    const response=await publish();
    assert.equal(response.status,201);
    ids.push((await response.json()).id);
  }
  assert.equal((await publish()).status,429);
  const url=id=>app.http+'/me/worlds/'+id;
  const view=async id=>(await fetch(url(id),{headers:app.member})).json();
  const change=(id,action,{stamp})=>fetch(url(id)+'/'+action,{
    method:'POST',headers:{...app.member,'If-Match':'"'+stamp+'"'},body:action==='update'?body:null
  });
  const [a,b]=ids;
  assert.equal((await change(a,'update',await view(a))).status,200);
  for(const id of [a,b])assert.equal((await change(id,'archive',await view(id))).status,200);
  assert.equal((await publish()).status,201);
  const [left,right]=await Promise.all([view(a),view(b)]);
  const results=await Promise.all([change(a,'publish',left),change(b,'publish',right)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,429]);
  assert.equal((await app.maps()).length,MAP_LIMIT);
  const mine=await (await fetch(app.http+'/me/creations',{headers:app.member})).json();
  assert.equal(mine.archived.length,1);
  assert.equal(mine.usage.worldCount,count);
  assert.equal(mine.usage.totalBytes,count*body.length);
});

test('千灯山城 同站请求与跨站来源隔离',async t => {
  const {http} = await start(t);
  const origin = new URL(http).origin;
  assert.equal((await fetch(http+'/rooms',{headers:{origin}})).status,200);
  const other = 'https://other.example';
  assert.equal((await fetch(http+'/rooms',{headers:{origin:other}})).status,403);
  const ws = new WebSocket(origin.replace('http:', 'ws:')+'/ws-city',{origin:other});
  const [error] = await once(ws, 'error');
  assert.match(error.message,/403/);
});

test('满房重连、游客转账号和同账号重新入房替换旧连接，保留同名他人',async t=>{
  const {client,list,member}=await start(t,false,2);
  const observer=await client(),guest=await client();
  const room=(await observer.enter('studio')).room;
  const token=randomBytes(16).toString('hex');
  let current=await guest.enter(room,{token});
  let roster=(await observer.next('players')).players;
  let previous=guest;
  for(const [headers,key] of [[{},token],[member,token],[member,randomBytes(16).toString('hex')]]){
    const next=await client(headers);
    const closed=once(previous.ws,'close',{signal:AbortSignal.timeout(3000)});
    const joined=await next.enter(room,{token:key});
    assert.equal((await closed)[0],4002);
    const update=await observer.next('players');
    assert.deepEqual(update.left,[current.id]);
    assert.deepEqual(update.players,[joined.players[1]]);
    assert.deepEqual(mergePlayers([joined.players[0],...roster],update),joined.players);
    roster=update.players;
    assert.deepEqual(joined.players.map(p=>p.name),['旅人','旅人']);
    assert.ok(!joined.players.some(p=>p.id===current.id));
    assert.equal((await list())[0].count,2);
    current=joined;
    previous=next;
  }
  previous.ws.terminate();
  const offline=(await observer.next('players')).players[0];
  assert.equal(offline.id,current.id);
  assert.equal(offline.offline,true);
  const returning=await client(member);
  assert.equal((await returning.enter(room,{token})).id,current.id);
});

test('保留席位 60 秒后离房并移交房主',async t=>{
  const {client,list}=await start(t);
  const host=await client(),guest=await client();
  const {room,id}=await host.enter('studio',{token:'a'.repeat(32)});
  const second=await guest.enter(room);
  t.mock.timers.enable({apis:['setTimeout']});
  host.ws.close();
  await guest.next('players',m=>m.players?.[0].offline);
  t.mock.timers.tick(59999);
  assert.equal((await list())[0].count,2);
  t.mock.timers.tick(1);
  const update=await guest.next('players',m=>m.left?.includes(id));
  assert.equal(update.hostId,second.id);
  assert.equal((await list())[0].count,1);
});

test('游客心跳超时后离房，房主转交仍在线的玩家',async t=>{
  t.mock.timers.enable({apis:['Date','setInterval'],now:100000});
  const {client,list}=await start(t);
  const guest=await client({},false);
  const first=await guest.enter('studio');
  t.mock.timers.tick(14000);
  const observer=await client();
  const second=await observer.enter(first.room);
  assert.equal(second.hostId,first.id);
  t.mock.timers.tick(6000);
  const update=await observer.next('players');
  assert.deepEqual(update.left,[first.id]);
  assert.deepEqual(mergePlayers(second.players,update).map(p=>p.id),[second.id]);
  assert.equal(update.hostId,second.id);
  assert.equal((await list())[0].count,1);
});

test('角色按 PNG 哈希同步，二进制上传只需一次，只有同房成员能按需读取',async t=>{
  const {client,member,http,login}=await start(t);
  const artist=await client(member),viewer=await client(),outsider=await client(await login(http,'13800000002'));
  const token=randomBytes(16).toString('hex');
  const skins=roomSkins(token);
  const avatar=JSON.parse(await readFile('public/templates/avatar-actions.json','utf8'));
  const png=Buffer.from(avatar.sprite.slice(22),'base64');
  const hash=createHash('sha256').update(png).digest('hex');
  const upload=skins.encode({type:'join',token,room:'studio',create:'private',avatar});
  const bytes=Buffer.from(await upload.arrayBuffer());
  assert.ok(bytes.length<png.length+1024);
  assert.ok(bytes.subarray(-png.length).equals(png));
  artist.ws.send(bytes);
  const welcome=await artist.next('welcome');
  const {room}=welcome;
  const image=http+'/skins/'+hash;
  const guest=randomBytes(16).toString('hex');
  const get=(key,where=room)=>fetch(image,{headers:{'X-Room':where,'X-Owner':key}});
  assert.equal((await get(guest)).status,404);
  const invite=await viewer.enter(room,{token:guest});
  assert.equal(invite.players[0].avatar.hash,hash);
  assert.equal(invite.players[0].skinSeq,undefined);
  assert.ok(!JSON.stringify(invite.players).includes('base64'));
  const response=await get(guest);
  assert.equal(response.headers.get('content-type'),'image/png');
  assert.match(response.headers.get('cache-control'),/private.*immutable/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),png);
  assert.equal((await fetch(image,{headers:{...member,'X-Room':room}})).status,200);
  assert.equal((await get(guest,'other')).status,404);
  assert.equal((await get(randomBytes(16).toString('hex'))).status,404);
  const remote=await outsider.enter('lantern');
  outsider.send({type:'profile',avatar:invite.players[0].avatar});
  assert.match((await outsider.next('error')).message,/失效/);
  assert.equal((await get(guest,remote.room)).status,404);

  skins.prepare(welcome);
  avatar.actions[0].name='再见';
  const change=skins.encode({type:'profile',avatar,name:'阿风'});
  assert.equal(JSON.parse(change).avatar.hash,hash);
  assert.ok(Buffer.byteLength(change)<1024);
  artist.ws.send(change);
  const delta=await viewer.next('players');
  assert.equal(delta.players.length,1);
  assert.equal(delta.players[0].avatar.actions[0].name,'再见');
  assert.equal(delta.players[0].avatar.hash,hash);
  assert.ok(Buffer.byteLength(JSON.stringify(delta))<1024);
  const travel=skins.encode({type:'join',token,room:'lantern',avatar});
  assert.equal(JSON.parse(travel).avatar.hash,hash);
  artist.ws.send(travel);
  assert.equal((await artist.next('welcome')).players.find(p=>p.id===welcome.id).avatar.hash,hash);
  assert.deepEqual(await viewer.next('players'),{type:'players',left:[welcome.id],hostId:invite.id});
  assert.equal((await get(guest)).status,404);

  const corrupt=Buffer.from(bytes);
  corrupt[corrupt.length-16]^=1;
  for(const packet of [Buffer.from('bad'),Buffer.from('{"type":"move"}\0png'),corrupt]){
    artist.ws.send(packet);
    assert.match((await artist.next('error')).message,/格式|PNG/);
  }
  viewer.ws.send(bytes);
  assert.equal((await viewer.next('error')).code,'loginRequired');
});

test('千灯山城 多房间、同行者、角色与房间消息隔离',async t => {
  const {client,list,member} = await start(t,false,2);
  const a = await client(member), b = await client(member), c = await client();
  const avatar = JSON.parse(await readFile(new URL('../public/templates/avatar-actions.json',import.meta.url)));
  const first = await a.enter('lantern',{name:'小舟',avatar});
  const second = await b.enter(first.room);
  const {sprite,...metadata}=avatar;
  assert.deepEqual(second.players[0].avatar,{...metadata,hash:createHash('sha256').update(Buffer.from(sprite.slice(22),'base64')).digest('hex')});
  assert.notDeepEqual([second.players[0].x,second.players[0].y],[second.players[1].x,second.players[1].y]);
  assert.deepEqual((await a.next('players')).players,[second.players[1]]);
  const other = await c.enter('lantern');
  assert.notEqual(other.room,first.room);
  assert.equal(other.mapId,'lantern');
  assert.equal(other.players.length,1);
  const rooms = await list();
  assert.equal(rooms.find(r=>r.mapId==='lantern').count,2);
  assert.equal(rooms.find(r=>r.id===other.room).count,1);
  assert.equal(rooms.length,2);

  const {x,y} = second.players[1];
  a.send({type:'move',x,y,dir:'left'});
  assert.deepEqual(await b.next('move'),{type:'move',id:first.id,x,y,dir:'left'});
  a.send({type:'move',x:-8000,y:0,dir:'up'});
  assert.deepEqual(await a.next('move'),{type:'move',id:first.id,x,y,dir:'left'});
  a.send({type:'chat',text:'  你好！ '});
  const chat = await b.next('chat');
  assert.equal(chat.name,'小舟');
  assert.equal(chat.text,'你好！');
  assert.ok(c.queue.every(m => !['chat','players','move'].includes(m.type)));
  b.ws.send('{');
  assert.match((await b.next('error')).message,/格式/);
  b.send({type:'join',room:'missing'});
  assert.match((await b.next('error')).message,/目的地/);
  b.send({type:'join',room:'studio',avatar:{...avatar,sprite:'invalid'}});
  assert.match((await b.next('error')).message,/PNG/);
  assert.equal((await list()).find(r=>r.mapId==='lantern').count,2);
  const back = await b.enter('studio');
  assert.equal(back.mapId,'studio');
  assert.deepEqual((await a.next('players')).left,[second.id]);
  assert.ok(canWalk(back.map,back.players[0].x,back.players[0].y));
});

test('报名参赛、仅房主可开局、中途旁观、聊天猜词与断线续画',async t=>{
  const {client,list}=await start(t);
  const a=await client(),b=await client(),other=await client();
  const token='a'.repeat(32);
  const {room,id}=await a.enter('lantern',{token});
  const guest=await b.enter(room,{token:'b'.repeat(32)});
  assert.equal(guest.capacity,20);
  a.send({type:'paint',action:'join',room});
  await a.next('paint',m=>!m.spectator);
  a.send({type:'paint',action:'start',room});
  assert.match((await a.next('error')).message,/人数不足/);
  b.send({type:'paint',action:'join',room});
  await a.next('paint',m=>m.seats?.length===2&&m.phase==='waiting');
  b.send({type:'paint',action:'start',room});
  assert.match((await b.next('error')).message,/房主/);
  a.send({type:'roomSettings',room,capacity:2});
  assert.equal((await b.next('roomSettings')).settings.capacity,2);
  other.send({type:'join',room});
  assert.match((await other.next('error')).message,/已满/);
  a.send({type:'roomSettings',room,capacity:4});
  a.send({type:'paint',action:'start',room});
  const {turn,options}=await a.next('paint',m=>m.phase==='choose');
  assert.equal((await b.next('paint',m=>m.phase==='choose')).options,undefined);
  const info=(await list()).find(r=>r.id===room);
  assert.equal(info.capacity,4);
  assert.equal(info.active,true);
  const auto=await client();
  assert.notEqual((await auto.enter('lantern')).room,room);
  await other.enter(room,{token:'f'.repeat(32)});
  assert.equal((await other.next('paint',m=>m.phase==='choose')).spectator,true);
  a.send({type:'paint',action:'choose',turn,word:options[0]});
  assert.equal((await b.next('paint',m=>m.phase==='draw')).word,undefined);
  other.send({type:'chat',text:options[0],turn});
  other.send({type:'paint',action:'join',room});
  assert.match((await other.next('error')).message,/下一场/);
  const pixels='3'.repeat(1024);
  a.send({type:'paint',action:'ink',pixels,turn});
  assert.equal((await b.next('paint',m=>m.event==='ink')).pixels,pixels);
  assert.equal((await other.next('paint',m=>m.event==='ink')).pixels,pixels);
  assert.ok(!b.queue.some(m=>m.type==='chat'));
  a.ws.close();
  await b.next('players',m=>m.players?.some(p=>p.id===id&&p.offline));
  assert.equal((await list(token)).find(r=>r.id===room).resume,true);
  const back=await client();
  const joined=await back.enter(room,{token});
  assert.equal(joined.id,id);
  assert.equal(joined.hostId,id);
  const state=await back.next('paint',m=>m.phase==='draw');
  assert.equal(state.pixels,pixels);
  assert.equal(state.word,options[0]);
  assert.equal(state.turn,turn);
  b.send({type:'chat',text:options[0]});
  const reveal=await back.next('paint',m=>m.phase==='reveal');
  assert.equal(reveal.word,options[0]);
  assert.deepEqual(reveal.seats.map(p=>p.score),[1,2]);
  await b.enter('studio',{token:'b'.repeat(32)});
  const resumed=await b.enter(room,{token:'b'.repeat(32)});
  assert.equal(resumed.id,guest.id);
  const scores=await b.next('paint',m=>m.phase==='reveal'&&m.self===guest.id);
  assert.equal(scores.seats[1].score,2);
  back.send({type:'paint',action:'stop',room});
  await b.next('paint',m=>m.phase==='waiting'&&m.turn>turn);
  assert.equal((await other.enter(room)).players.length,3);
});

test('千灯山城 发布校验、入口、展位权限、多房间同步及重启恢复',async t => {
  const directory = await mkdtemp(join(tmpdir(),'ourworld-lantern-'));
  let app;
  t.after(async () => {
    await app?.stop();
    assert.ok(resolve(directory).startsWith(resolve(tmpdir())+sep+'ourworld-lantern-'));
    await rm(directory,{recursive:true,force:true});
  });
  app = await start(t,directory,1);
  const token = randomBytes(16).toString('hex');
  const post = body => fetch(app.http+'/maps',{method:'POST',headers:{...app.member,'X-Owner':token},body});
  assert.equal((await post('wrong')).status,400);
  assert.equal((await fetch(app.http+'/maps',{method:'POST',body:'none'})).status,401);
  const map = {
    version:1, name:'木屋', width:256,height:256, spawn:{x:120,y:90},background:'base.png',
    walk:[[[10,10],[240,10],[240,240],[10,240]]],
    points:[
      {kind:'gallery',id:'one',label:'窗前',x:100,y:110,r:50,display:{x:80,y:10,w:50,h:50}},
      {kind:'portal',id:'gate',label:'回城',target:'lantern',x:120,y:220,r:50}
    ]
  };
  const png = await readFile(new URL('../public/examples/courtyard/court.png',import.meta.url));
  const bytes = packMap(map,{'base.png':png});
  const response = await post(bytes);
  assert.equal(response.status,201);
  const {id} = await response.json();
  assert.match(id,/^ow-[0-9a-f]{12}$/);
  const meta = await readFile(join(directory,'city',id+'.json'),'utf8');
  assert.ok(!meta.includes(token));
  const listText = JSON.stringify(await app.maps(app.member));
  assert.ok(!listText.includes(JSON.parse(meta).owner));
  assert.equal((await app.maps(app.member)).find(r=>r.id===id).owner,true);
  assert.equal((await app.maps()).find(r=>r.id===id).owner,false);
  const owner = await app.client(app.member), guest = await app.client();
  const editor = await owner.enter(id,{token,arrival:'gate'});
  assert.equal(editor.players[0].y,220);
  assert.equal(editor.owner,true);
  assert.ok(!JSON.stringify(editor).includes(token));
  const visit = await guest.enter(id,{create:'private'});
  assert.equal(visit.owner,false);
  assert.notEqual(visit.room,editor.room);
  assert.equal(visit.visibility,'private');
  const art = {title:'猫',pixels:'4'.repeat(1024)};
  const hang = {type:'hang',point:'one',art};
  guest.send(hang);
  assert.match((await guest.next('error')).message,/主人/);
  owner.send({...hang,point:'gate'});
  assert.match((await owner.next('error')).message,/展位/);
  owner.send({...hang,art:{title:'坏图',pixels:'Z'.repeat(1024)}});
  assert.match((await owner.next('error')).message,/无效/);
  owner.send(hang);
  assert.deepEqual((await guest.next('art')).art,art);
  await app.stop();
  app = await start(t,directory);
  const bundle = await fetch(app.http+'/maps/'+id);
  assert.deepEqual(new Uint8Array(await bundle.arrayBuffer()),bytes);
  const returning = await app.client(app.member);
  const restored = await returning.enter(id,{token});
  assert.equal(restored.owner,true);
  assert.deepEqual(restored.art.one,art);
  returning.send({...hang,art:null});
  assert.equal((await returning.next('art')).art,null);
  await returning.enter('lantern',{token});
  assert.deepEqual((await returning.enter(id,{token})).art,{});
});

test('健康检查统计在线房间，停用的接口不会返回旧房间',async t=>{
  const {http,client}=await start(t,false,2);
  const health=()=>fetch(new URL('/api/health',http)).then(r=>r.json());
  assert.deepEqual(await health(),{ok:true,service:'ourworld-city',capacity:2,rooms:0,clients:0});
  const guest=await client();
  await guest.enter('lantern');
  assert.deepEqual(await health(),{ok:true,service:'ourworld-city',capacity:2,rooms:1,clients:1});
  for(const path of ['/api/rooms','/api/scenes','/api/legacy-models/town']){
    assert.equal((await fetch(new URL(path,http))).status,404);
  }
  const socket=new WebSocket(new URL('/ws',http).href.replace('http:', 'ws:'));
  await assert.rejects(once(socket,'open'));
});

test('优先补满公开房，客满后轮换公开地图，最后一人离开即销毁房间',async t=>{
  const {client,list,maps}=await start(t,false,2);
  const [a,b,c,d]=await Promise.all([client(),client(),client(),client()]);
  assert.deepEqual(await list(),[]);
  const first=await a.enter();
  assert.equal(first.visibility,'public');
  assert.ok((await maps()).some(m=>m.id===first.mapId && m.visibility==='public'));
  assert.equal((await b.enter()).room,first.room);
  const fresh=await c.enter();
  assert.notEqual(fresh.room,first.room);
  assert.notEqual(fresh.mapId,first.mapId);
  assert.equal((await d.enter('@public')).room,fresh.room);
  assert.deepEqual((await list()).map(r=>r.count),[2,2]);
  await a.enter('studio',{create:'private'});
  assert.equal((await list())[0].count,1);
  b.ws.close();
  await once(b.ws,'close');
  for(let n=0;n<20&&(await list()).length===2;n++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual((await list()).map(r=>r.id),[fresh.room]);
  c.send({type:'join',room:first.room});
  assert.match((await c.next('error')).message,/已关闭/);
  assert.equal((await list())[0].count,2);
});

test('非公开地图由作者开房，访客凭房间号加载，地图与房间分别控制可见性',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-visibility-'));
  const token='1'.repeat(32),visitor='2'.repeat(32);
  const bytes=await readFile('docs/creator-kit/Courtyard.owmap');
  let app=await start(t,root);
  const publish=visibility=>fetch(app.http+'/maps',{method:'POST',headers:{...app.member,'X-Visibility':visibility},body:bytes});
  assert.equal((await publish('unknown')).status,400);
  const {id}=await (await publish('private')).json();
  const bundle=(room,key)=>fetch(app.http+'/maps/'+id,{headers:{'X-Room':room,'X-Owner':key}});
  assert.equal((await app.maps({'X-Owner':token})).some(m=>m.id===id),false);
  assert.equal((await app.maps(app.member)).find(m=>m.id===id).visibility,'private');
  const author=await app.client(app.member),guest=await app.client(),outsider=await app.client();
  const locked=await author.enter(id,{token,create:'private'});
  assert.match(locked.room,/^\d{18}$/);
  assert.equal(locked.mapVisibility,'private');
  assert.deepEqual(await app.list(),[]);
  assert.equal((await bundle(locked.room,visitor)).status,404);
  guest.send({type:'join',room:id,create:'public',token:visitor});
  assert.match((await guest.next('error')).message,/开房权限/);
  guest.send({type:'join',room:id,token:visitor});
  assert.match((await guest.next('error')).message,/目的地/);
  const visit=await guest.enter(locked.room,{token:visitor,mapFormat:'owmap'});
  assert.equal(visit.room,locked.room);
  assert.equal(visit.owner,false);
  const payload=await bundle(locked.room,visitor);
  assert.equal(payload.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(Buffer.from(await payload.arrayBuffer()),bytes);
  const matched=await outsider.enter();
  assert.notEqual(matched.mapId,id);
  await guest.enter(matched.room,{token:visitor});
  assert.equal((await bundle(locked.room,visitor)).status,404);
  const live=await author.enter(id,{token,create:'public'});
  assert.match(live.room,/^\d{9}$/);
  assert.equal((await app.list()).find(r=>r.id===live.room).mapVisibility,'private');
  assert.equal((await outsider.enter(live.room,{token:visitor})).owner,false);
  await app.stop();
  app=await start(t,root);
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.deepEqual(await app.list(),[]);
  assert.equal((await app.maps()).some(m=>m.id===id),false);
  assert.equal((await app.maps(app.member)).find(m=>m.id===id).visibility,'private');
});

test('同一公开地图可同时创建多个公开房，开房者不继承作者的展位权限',async t=>{
  const {client,http,list,member}=await start(t);
  const token='7'.repeat(32);
  const body=await readFile('docs/creator-kit/Courtyard.owmap');
  const {id}=await (await fetch(http+'/maps',{method:'POST',headers:member,body})).json();
  const [a,b,c]=await Promise.all([client(member),client(),client()]);
  const first=await a.enter(id,{create:'public',token});
  const second=await b.enter(id,{create:'public'});
  const third=await c.enter(id,{create:'private'});
  assert.notEqual(first.room,second.room);
  assert.equal((await list()).length,2);
  const point=first.map.points.find(p=>p.kind==='gallery').id;
  const art={title:'同一片天',pixels:'a'.repeat(1024)};
  const hang={type:'hang',point,art};
  b.send(hang);
  assert.match((await b.next('error')).message,/主人/);
  for(const value of [art,null]){
    a.send({...hang,art:value});
    for(const player of [a,b,c])assert.deepEqual((await player.next('art')).art,value);
  }
  assert.equal(third.owner,false);
  const {usage}=await (await fetch(http+'/me/creations',{headers:member})).json();
  assert.deepEqual(usage,{worldCount:1,publicCount:1,privateCount:0,totalBytes:body.length,maxBytes:body.length,wordSetCount:0});
});

test('公开词集校验、并发同名提交、作者标识、跨房间通知和重启恢复',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-sets-'));
  const app=await start(t,root);
  const url=app.http+'/word-sets';
  const headers={...app.member,'Content-Type':'application/json'};
  const post=(data,h=headers)=>fetch(url,{method:'POST',headers:h,body:JSON.stringify(data)});
  const guest=await app.client();
  await guest.enter('lantern');
  const input={name:' 森林 ',words:[' 青苔','蒲草','山梨','青苔']};
  assert.equal((await post(input,{})).status,401);
  assert.equal((await post(input,{...headers,Origin:'https://other.example'})).status,403);
  assert.equal((await post('x'.repeat(32769))).status,413);
  for(const bad of [null,{name:''},{words:['a','a','b']},{name:'系统默认词集'},
    {words:['a','b','\u0000']},{words:['a','b','x'.repeat(13)]},
    {words:[1,'b','c']},{words:Array.from({length:201},(_,i)=>String(i))}]){
    assert.equal((await post(bad && {...input,...bad})).status,400);
  }
  const results=await Promise.all([post(input),post(input)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[201,400]);
  const set=await results.find(r=>r.ok).json();
  assert.match(set.id,/^ws-/);
  assert.deepEqual(set,{id:set.id,name:'森林',count:3});
  const event=await guest.next('wordSetAdded');
  assert.deepEqual(event.wordSet,set);
  const publicList=await (await fetch(url)).json();
  assert.equal(publicList.length,2);
  assert.equal(publicList[0].id,'system');
  assert.deepEqual(publicList[1],{...set,owner:false});
  await app.stop();
  const restarted=await start(t,root);
  t.after(()=>rm(root,{recursive:true,force:true}));
  const list=await (await fetch(restarted.http+'/word-sets',{headers:restarted.member})).json();
  assert.deepEqual(list[1],{...set,owner:true});
  const own=await (await fetch(restarted.http+'/me/creations',{headers:restarted.member})).json();
  assert.deepEqual(own.wordSets,[{id:set.id,name:'森林',count:3}]);
  const host=await restarted.client(),player=await restarted.client();
  const {room}=await host.enter('lantern');
  await player.enter(room);
  host.send({type:'roomSettings',room,wordSetId:set.id});
  await player.next('roomSettings');
  for(const p of [host,player]){
    p.send({type:'paint',action:'join',room});
    await p.next('paint',m=>!m.spectator);
  }
  host.send({type:'paint',action:'start',room});
  const choice=await host.next('paint',m=>m.phase==='choose');
  assert.deepEqual(choice.wordSet,set);
  assert.deepEqual(new Set(choice.options),new Set(['青苔','蒲草','山梨']));
  const view=await player.next('paint',m=>m.phase==='choose');
  assert.equal(view.options,undefined);
  assert.deepEqual(view.wordSet,set);
});

test('房主由进房顺序决定，改名不换人，访客不能改规则，离开时继承，房间间隔离',async t=>{
  const {client}=await start(t);
  const a=await client(),b=await client(),c=await client(),d=await client();
  const first=await a.enter('lantern');
  const room=first.room;
  assert.equal(first.hostId,first.id);
  assert.equal(first.owner,false);
  assert.equal(first.settings.drawSeconds,90);
  const second=await b.enter(room);
  assert.equal(second.hostId,first.id);
  await b.next('paint',m=>m.spectator&&m.seats.length===0);
  b.send({type:'roomSettings',room,drawSeconds:30});
  assert.match((await b.next('error')).message,/房主/);
  a.send({type:'roomSettings',room,drawSeconds:0});
  assert.match((await a.next('error')).message,/时长/);
  a.send({type:'roomSettings',room,drawSeconds:60});
  assert.equal((await b.next('roomSettings')).settings.drawSeconds,60);
  const third=await c.enter(room);
  assert.equal(third.settings.drawSeconds,60);
  a.send({type:'profile',name:'小鱼'});
  const profile=await c.next('players',m=>m.players.some(p=>p.name==='小鱼'));
  assert.equal(profile.hostId,first.id);
  const other=await a.enter('lantern',{create:'private'});
  assert.equal(other.settings.drawSeconds,90);
  assert.equal(other.hostId,first.id);
  const changed=await c.next('players',m=>m.hostId!==first.id);
  assert.equal(changed.hostId,second.id);
  b.send({type:'roomSettings',room,drawSeconds:120});
  assert.equal((await c.next('roomSettings')).settings.drawSeconds,120);
  b.ws.close();
  await c.next('players',m=>m.hostId===third.id);
  const fourth=await d.enter(room);
  assert.equal(fourth.hostId,third.id);
  assert.equal(fourth.settings.drawSeconds,120);
});
