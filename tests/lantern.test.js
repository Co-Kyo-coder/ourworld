import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { createWorldServer } from '../server/world.js';
import { canWalk, packMap } from '../shared/owmap.js';

async function start(t, persistenceDir=false, capacity=20) {
  const app = await createWorldServer({persistenceDir,capacity});
  const address = await app.listen(0,'127.0.0.1');
  const host = '127.0.0.1:'+address.port;
  const http = 'http://'+host+'/api/city';
  let stopped = false;
  const stop = async () => {
    if (!stopped) await app.close();
    stopped = true;
  };
  t.after(stop);
  async function client() {
    const ws = new WebSocket('ws://'+host+'/ws-city');
    const queue = [];
    let wake;
    ws.on('message', raw => { queue.push(JSON.parse(raw)); wake?.(); });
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
  const maps = token => fetch(http+'/maps', token ? {headers:{'X-Owner':token}} : {}).then(r=>r.json());
  return {http, stop, list, maps, client};
}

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

test('千灯山城 多房间、同行者、角色与房间消息隔离',async t => {
  const {client,list} = await start(t,false,2);
  const a = await client(), b = await client(), c = await client();
  const avatar = JSON.parse(await readFile(new URL('../public/templates/avatar-template.json',import.meta.url)));
  const first = await a.enter('lantern',{name:'小舟',avatar});
  const second = await b.enter(first.room);
  assert.deepEqual(second.players[0].avatar,avatar);
  assert.notDeepEqual([second.players[0].x,second.players[0].y],[second.players[1].x,second.players[1].y]);
  assert.equal((await a.next('players')).players.length,2);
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
  assert.equal((await a.next('players')).players.length,1);
  assert.ok(canWalk(back.map,back.players[0].x,back.players[0].y));
});

test('千灯山城 实时画局保密、围观与离房退席',async t => {
  const {client,list} = await start(t);
  const a = await client(), b = await client(), spectator = await client();
  await a.enter('lantern');
  await b.enter('lantern');
  a.send({type:'paint',action:'join'});
  await a.next('paint',m => m.seats?.length === 1);
  b.send({type:'paint',action:'join'});
  const {turn,options} = await a.next('paint',m => m.phase==='choose');
  assert.equal((await b.next('paint',m => m.phase==='choose')).options,undefined);
  assert.equal((await list()).find(r=>r.mapId==='lantern').active,true);
  a.send({type:'paint',action:'choose',turn,word:options[0]});
  assert.equal((await b.next('paint',m => m.phase==='draw')).word,undefined);
  await spectator.enter('lantern');
  assert.equal((await spectator.next('paint')).word,undefined);
  const pixels = '3'.repeat(1024);
  a.send({type:'paint',action:'ink',pixels,turn});
  assert.equal((await spectator.next('paint',m => m.event === 'ink')).pixels,pixels);
  b.send({type:'paint',action:'guess',turn,text:options[0]});
  assert.equal((await spectator.next('paint',m => m.phase==='reveal')).word,options[0]);
  await a.enter('studio');
  assert.equal((await spectator.next('paint',m => m.phase==='waiting')).seats.length,1);
  assert.equal((await list()).find(r=>r.mapId==='lantern').active,false);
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
  const post = body => fetch(app.http+'/maps',{method:'POST',headers:{'X-Owner':token},body});
  assert.equal((await post('wrong')).status,400);
  assert.equal((await fetch(app.http+'/maps',{method:'POST',body:'none'})).status,400);
  const map = {
    version:1, name:'木屋', width:256,height:256, spawn:{x:120,y:90},background:'base.png',
    walk:[[[10,10],[240,10],[240,240],[10,240]]],
    points:[
      {kind:'gallery',id:'one',label:'窗前',x:100,y:110,r:50,display:{x:80,y:10,w:50,h:50}},
      {kind:'portal',id:'gate',label:'回城',target:'lantern',x:120,y:220,r:50}
    ]
  };
  const png = await readFile(new URL('../public/templates/avatar-sprite.png',import.meta.url));
  const bytes = packMap(map,{'base.png':png});
  const response = await post(bytes);
  assert.equal(response.status,201);
  const {id} = await response.json();
  assert.match(id,/^ow-[0-9a-f]{12}$/);
  const meta = await readFile(join(directory,'city',id+'.json'),'utf8');
  assert.ok(!meta.includes(token));
  const listText = JSON.stringify(await app.maps(token));
  assert.ok(!listText.includes(JSON.parse(meta).owner));
  assert.equal((await app.maps(token)).find(r=>r.id===id).owner,true);
  assert.equal((await app.maps()).find(r=>r.id===id).owner,false);
  const owner = await app.client(), guest = await app.client();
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
  const returning = await app.client();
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
  t.after(()=>rm(root,{recursive:true,force:true}));
  const token='1'.repeat(32),visitor='2'.repeat(32);
  const bytes=await readFile('docs/creator-kit/Courtyard.owmap');
  let app=await start(t,root);
  const publish=visibility=>fetch(app.http+'/maps',{method:'POST',headers:{'X-Owner':token,'X-Visibility':visibility},body:bytes});
  assert.equal((await publish('unknown')).status,400);
  const {id}=await (await publish('private')).json();
  const bundle=(room,key)=>fetch(app.http+'/maps/'+id,{headers:{'X-Room':room,'X-Owner':key}});
  assert.equal((await app.maps(visitor)).some(m=>m.id===id),false);
  assert.equal((await app.maps(token)).find(m=>m.id===id).visibility,'private');
  const author=await app.client(),guest=await app.client(),outsider=await app.client();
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
  assert.deepEqual(await app.list(),[]);
  assert.equal((await app.maps()).some(m=>m.id===id),false);
  assert.equal((await app.maps(token)).find(m=>m.id===id).visibility,'private');
});

test('同一公开地图可同时创建多个公开房，开房者不继承作者的展位权限',async t=>{
  const {client,http,list}=await start(t);
  const token='7'.repeat(32);
  const body=await readFile('docs/creator-kit/Courtyard.owmap');
  const {id}=await (await fetch(http+'/maps',{method:'POST',headers:{'X-Owner':token},body})).json();
  const [a,b,c]=await Promise.all([client(),client(),client()]);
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
});

test('公开词集校验、并发同名提交、作者标识、跨房间通知和重启恢复',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ourworld-sets-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const app=await start(t,root);
  const url=app.http+'/word-sets';
  const headers={'X-Owner':randomBytes(16).toString('hex'),'Content-Type':'application/json'};
  const post=(data,h=headers)=>fetch(url,{method:'POST',headers:h,body:JSON.stringify(data)});
  const guest=await app.client();
  await guest.enter('lantern');
  const input={name:' 森林 ',words:[' 青苔','蒲草','山梨','青苔']};
  assert.equal((await post(input,{})).status,400);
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
  const list=await (await fetch(restarted.http+'/word-sets',{headers})).json();
  assert.deepEqual(list[1],{...set,owner:true});
  const host=await restarted.client(),player=await restarted.client();
  const {room}=await host.enter('lantern');
  await player.enter(room);
  host.send({type:'roomSettings',room,wordSetId:set.id});
  await player.next('roomSettings');
  host.send({type:'paint',action:'join',mode:'group'});
  await host.next('paint',m=>m.seats?.length===1);
  player.send({type:'paint',action:'join'});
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
  b.send({type:'paint',action:'join',mode:'duo'});
  await b.next('paint',m=>m.seats?.length===1);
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
