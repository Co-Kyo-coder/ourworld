import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once,on } from 'node:events';
import { createHash } from 'node:crypto';
import WebSocket from 'ws';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createWorldServer } from '../server/world.js';
import { testLogin } from './login.js';
import { crc32 } from '../shared/png.js';
import { createPlans,openLedger } from '../server/plans.js';
import { avatarLayout } from '../shared/avatar.js';
import { packMap,unpackMap } from '../shared/owmap.js';

const day=86400000,MiB=1024**2;
const sample=await readFile('docs/creator-kit/Courtyard.owmap');
async function setup(t,persistenceDir=false,simulation=true){
  const {auth,login}=testLogin();
  const adminIds=new Set();
  const app=await createWorldServer({persistenceDir,auth,adminIds,simulation});
  const {port}=await app.listen(0,'127.0.0.1');
  let stopped=false;
  const stop=async()=>{if(!stopped)await app.close();stopped=true;};
  t.after(stop);
  const base='http://127.0.0.1:'+port;
  const admin=await login(base),player=await login(base,'13800000002');
  const identity=async headers=>(await (await fetch(base+'/api/auth/session',{headers})).json()).account.id;
  adminIds.add(await identity(admin));
  const id=await identity(player);
  const api=(path,headers=player,body)=>fetch(base+'/api/city/'+path,{
    headers,method:body===undefined?'GET':'POST',body
  });
  const update=(data,headers=admin)=>api('admin',{...headers,'Content-Type':'application/json'},JSON.stringify({id,...data}));
  const mine=async()=> (await api('me/creations')).json();
  const grant=async(days=1)=>assert.equal((await update({action:'grant',days,until:null})).status,200);
  const publish=async()=> (await api('maps',player,sample)).json();
  const words=n=>api('word-sets',player,JSON.stringify({name:'list'+n,words:['red','blue','green']}));
  const change=async(map,action,body='')=>{
    const path='me/worlds/'+map;
    const {stamp}=await (await api(path)).json();
    return api(path+'/'+action,{...player,'If-Match':'"'+stamp+'"'},body);
  };
  return {http:app.http,stop,admin,player,id,api,update,mine,grant,publish,words,change};
}

test('会员模式校验高清皮肤，免费账号可进房，开通后可穿戴，到期自动切回内置造型',async t=>{
  const a=await setup(t);
  const png=await readFile('public/templates/avatar-actions-128.png');
  const hd={...avatarLayout(png.readUInt32BE(16),png.readUInt32BE(20)),name:'高清',sprite:'data:image/png;base64,'+png.toString('base64')};
  const ws=new WebSocket(a.player.origin.replace('http:','ws:')+'/ws-city',{headers:a.player});
  await once(ws,'open');
  const stream=on(ws,'message',{signal:AbortSignal.timeout(10000)});
  async function next(type){
    for(;;){
      const {value:[raw]}=await stream.next();
      const msg=JSON.parse(raw);
      if(msg.type===type)return msg;
      assert.notEqual(msg.type,'error',msg.message);
    }
  }
  const send=(type,avatar)=>ws.send(JSON.stringify({type,room:'studio',avatar,avatarLimit:128,tier:'plus'}));
  send('join',hd);
  const welcome=await next('welcome');
  assert.equal(welcome.avatarLimit,64);
  assert.equal(welcome.players[0].avatar,undefined);
  send('profile',hd);
  assert.match((await next('error')).message,/Plus/);
  send('profile',JSON.parse(await readFile('public/templates/avatar-actions.json')));
  assert.equal((await next('players')).players[0].avatar.frameWidth,64);
  await a.grant();
  assert.equal((await next('avatarLimit')).limit,128);
  send('profile',hd);
  const {sprite,...metadata}=hd;
  assert.deepEqual((await next('players')).players[0].avatar,{...metadata,hash:createHash('sha256').update(png).digest('hex')});
  const {plan}=await a.mine();
  assert.equal(plan.limits.avatarFrame,128);
  assert.equal((await a.update({action:'expire',until:plan.until,expected:[]})).status,200);
  assert.equal((await next('avatarLimit')).limit,64);
  assert.equal((await next('players')).players[0].avatar,undefined);
  ws.close();
});

test('后台按管理员会话授权，关闭模拟后只读，普通账号不能自助提权',async t=>{
  const {api,player,admin,id,update,mine}=await setup(t,false,false);
  assert.equal((await api('admin',{})).status,401);
  assert.equal((await api('admin',{...player,'X-Owner':id})).status,403);
  const input={action:'grant',days:7,until:null};
  assert.equal((await update(input,player)).status,403);
  assert.equal((await update(input,{cookie:admin.cookie})).status,403);
  assert.equal((await update(input,{...admin,origin:'https://other.test'})).status,403);
  assert.equal((await update(input)).status,403);
  assert.equal((await mine()).plan,undefined);
  const result=await api('admin',admin);
  assert.equal(result.headers.get('cache-control'),'no-store');
  const data=await result.json();
  assert.equal(data.accounts.length,2);
  assert.equal(data.simulation,false);
  assert.doesNotMatch(JSON.stringify(data),/owner|cookie|13800000002|[a-f0-9]{64}/);
});

test('模拟会员 2/8 世界与 5/30 词集上限、优先保留、自然到期、归档与重启',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1800000000000});
  const root=await mkdtemp(join(tmpdir(),'ourworld-plans-'));
  let a=await setup(t,root);
  t.after(async()=>{await a.stop();await rm(root,{recursive:true,force:true});});
  const first=await a.publish();
  const race=await Promise.all([1,2].map(()=>a.api('maps',a.player,sample)));
  assert.equal(race.filter(r=>r.status===201).length,1);
  assert.ok(race.some(r=>[409,429].includes(r.status)));
  assert.equal((await a.api('maps',a.player,sample)).status,409);
  assert.equal((await a.change(first.id,'update',sample)).status,200);
  assert.equal((await a.change(first.id,'restore/1')).status,403);
  for(let i=0;i<5;i++)assert.equal((await a.words(i)).status,201);
  assert.equal((await a.words(5)).status,409);
  await a.grant();
  assert.equal((await a.update({action:'grant',days:1,until:null})).status,409);
  assert.equal((await a.change(first.id,'restore/1')).status,200);
  for(let i=2;i<8;i++){t.mock.timers.tick(10);await a.publish();}
  assert.equal((await a.api('maps',a.player,sample)).status,409);
  for(let i=5;i<30;i++){t.mock.timers.tick(10);assert.equal((await a.words(i)).status,201);}
  assert.equal((await a.words(30)).status,409);
  const current=await a.mine();
  assert.equal(current.usage.worldCount,8);
  assert.equal(current.usage.wordSetCount,30);
  assert.equal(current.plan.willArchive.length,31);
  assert.equal((await a.api('me/prefer/'+first.id+'/on',a.player,'')).status,200);
  const pinned=current.wordSets[0].id;
  assert.equal((await a.api('me/prefer/'+pinned+'/on',a.player,'')).status,200);
  assert.equal((await a.update({until:current.plan.until,action:'expire',expected:current.plan.willArchive})).status,409);
  await a.stop();
  a=await setup(t,root);
  assert.equal((await a.mine()).plan.tier,'plus');
  t.mock.timers.tick(day);
  const expired=await a.mine();
  assert.equal(expired.plan.tier,'free');
  assert.ok(expired.worlds.some(v=>v.id===first.id));
  assert.ok(expired.wordSets.some(v=>v.id===pinned));
  assert.equal(expired.archived.length,6);
  assert.equal(expired.archivedSets.length,25);
  assert.equal(expired.usage.totalBytes,2*sample.length);
  const map=expired.archived[0].id,set=expired.archivedSets[0].id;
  assert.equal((await a.api('maps/'+map,{})).status,404);
  assert.equal((await a.api('me/worlds/'+map+'/map/1')).status,200);
  assert.equal((await (await a.api('word-sets',{})).json()).length,6);
  assert.equal((await a.api('me/word-sets/'+set)).status,200);
  assert.equal((await a.change(map,'publish')).status,409);
  assert.equal((await a.api('me/word-sets/'+set+'/publish',a.player,'')).status,409);
  await a.stop();
  a=await setup(t,root);
  await a.grant();
  assert.equal((await a.mine()).archived.length,6);
  assert.equal((await a.change(map,'publish')).status,200);
  assert.equal((await a.api('me/word-sets/'+set+'/publish',a.player,'')).status,200);
  await a.stop();
  a=await setup(t,root);
  assert.equal((await a.mine()).usage.worldCount,3);
  assert.equal((await a.mine()).usage.wordSetCount,6);
  assert.ok((await (await a.api('admin',a.admin)).json()).audit.some(row=>row.actor==='system'));
});

test('上传中断释放预留，其他作者可并行发布，到期后拒绝在途扩容',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1800000000000});
  const a=await setup(t);
  async function start(){
    const received=once(a.http,'request');
    const req=request(a.player.origin+'/api/city/maps',{method:'POST',headers:a.player});
    req.write(sample.subarray(0,128));
    const [incoming]=await received;
    return {req,incoming};
  }
  const partial=await start();
  assert.equal((await a.api('maps',a.player,sample)).status,429);
  assert.equal((await a.api('maps',a.admin,sample)).status,201);
  const closed=new Promise(resolve=>partial.incoming.once('close',resolve));
  partial.req.on('error',()=>{});
  partial.req.destroy();
  await closed;
  assert.ok((await a.publish()).id);
  assert.ok((await a.publish()).id);
  await a.grant();
  const {req}=await start();
  const response=once(req,'response');
  t.mock.timers.tick(day);
  req.end(sample.subarray(128));
  const [result]=await response;
  result.resume();
  assert.equal(result.statusCode,409);
  const state=await a.mine();
  assert.equal(state.plan.tier,'free');
  assert.equal(state.usage.worldCount,2);
  assert.equal(state.archived.length,0);
  await a.grant();
  assert.ok((await a.publish()).id);
});

test('到期归档等待挂画落盘，保留最后一次写入的展品',t=>{
  t.mock.timers.enable({apis:['Date'],now:1800000000000});
  const ledger=openLedger(false);
  t.after(()=>ledger.close());
  const owner='a'.repeat(64),levels=new Map(),archives=new Map();
  const plans=createPlans({enabled:true,ledger,levels,archives,wordSets:{owned:()=>[]},
    incomplete:new Set(),retire:()=>{}});
  plans.change(owner,'admin',{action:'grant',days:1,until:null});
  const level={id:'large',owner,sizeBytes:17*MiB,saving:Promise.resolve()};
  levels.set(level.id,level);
  t.mock.timers.tick(day);
  plans.tick();
  assert.ok(levels.has(level.id));
  level.art={frame:{title:'新画'}};
  level.saving=undefined;
  plans.tick();
  assert.equal(archives.get(level.id).art.frame.title,'新画');
  assert.equal(levels.size,0);
});

test('存量保护、模拟续期和最近 3 个历史版本的 30 天恢复窗口',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1800000000000});
  const root=await mkdtemp(join(tmpdir(),'ourworld-existing-'));
  let a=await setup(t,root,false);
  t.after(async()=>{await a.stop();await rm(root,{recursive:true,force:true});});
  const {id}=await a.publish();
  await a.publish();await a.publish();
  await a.stop();
  a=await setup(t,root);
  assert.equal((await a.mine()).usage.worldCount,3);
  assert.equal((await a.api('maps',a.player,sample)).status,409);
  assert.equal((await a.change(id,'update',sample)).status,200);
  await a.grant();
  const {until}= (await a.mine()).plan;
  assert.equal((await a.update({action:'grant',days:45,until})).status,200);
  assert.equal((await a.mine()).plan.until,until+45*day);
  for(let i=0;i<3;i++)assert.equal((await a.change(id,'update',sample)).status,200);
  assert.equal((await a.change(id,'restore/1')).status,403);
  assert.equal((await a.change(id,'restore/2')).status,200);
  await a.publish();
  t.mock.timers.tick(31*day);
  await a.stop();
  a=await setup(t,root);
  assert.equal((await a.change(id,'restore/5')).status,403);
  assert.equal((await a.api('me/worlds/'+id+'/map/5')).status,200);
  assert.equal((await a.mine()).plan.willArchive.length,1);
  t.mock.timers.tick(16*day);
  await a.stop();
  a=await setup(t,root);
  assert.equal((await a.mine()).usage.worldCount,3);
  assert.equal((await a.mine()).archived.length,1);
});

test('主动归档的 7 天名额与降级归档分开，关闭模拟重启也不重新公开',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1800000000000});
  const root=await mkdtemp(join(tmpdir(),'ourworld-archives-'));
  let a=await setup(t,root);
  t.after(async()=>{await a.stop();await rm(root,{recursive:true,force:true});});
  await a.grant(30);
  const maps=[];
  for(let i=0;i<6;i++)maps.push((await a.publish()).id);
  assert.equal((await a.words(1)).status,201);
  const set=(await a.mine()).wordSets[0].id;
  assert.equal((await a.api('me/word-sets/'+set+'/archive',a.player,'')).status,200);
  for(const id of maps.slice(0,2))assert.equal((await a.change(id,'archive')).status,200);
  assert.equal((await a.change(maps[2],'archive')).status,409);
  t.mock.timers.tick(7*day+1);
  await a.stop();
  a=await setup(t,root);
  assert.equal((await a.change(maps[2],'archive')).status,200);
  const {plan}=await a.mine();
  assert.equal(plan.willArchive.length,1);
  assert.equal((await a.update({action:'expire',until:plan.until,expected:plan.willArchive})).status,200);
  await a.stop();
  a=await setup(t,root,false);
  const after=await a.mine();
  assert.equal(after.plan,undefined);
  assert.equal(after.archived.length,4);
  assert.equal(after.archivedSets[0].id,set);
  assert.equal((await (await a.api('word-sets',{})).json()).length,1);
  for(const {id} of after.archived)assert.equal((await a.api('maps/'+id,{})).status,404);
  assert.equal((await a.api('me/word-sets/'+set+'/publish',a.player,'')).status,200);
  assert.equal((await a.change(plan.willArchive[0],'publish')).status,200);
});

test('按整数计算总容量，更新只计算新旧包差额，缩小存量包不受阻',t=>{
  const ledger=openLedger(false);
  t.after(()=>ledger.close());
  const owner='a'.repeat(64);
  const levels=new Map([['one',{id:'one',owner,sizeBytes:16*MiB+1}],['two',{id:'two',owner,sizeBytes:8*MiB}]]);
  const plans=createPlans({enabled:true,ledger,levels,wordSets:{owned:()=>[]},incomplete:new Set()});
  plans.check(owner,'map',16*MiB-1,8*MiB);
  assert.throws(()=>plans.check(owner,'map',16*MiB,8*MiB),/总容量/);
  plans.check(owner,'map',16*MiB,16*MiB+1);
  plans.change(owner,'admin',{action:'grant',days:1,until:null});
  for(let i=0;i<6;i++)levels.set(i,{owner,sizeBytes:32*MiB});
  levels.get('one').sizeBytes=32*MiB;
  plans.check(owner,'map',32*MiB,8*MiB);
  levels.get('one').sizeBytes++;
  assert.throws(()=>plans.check(owner,'map',32*MiB,8*MiB),/总容量/);
});

function paddedMap(total){
  const {map,files}=unpackMap(sample);
  const file=Object.keys(files).find(name=>name.endsWith('.png')),png=Buffer.from(files[file]);
  const chunk=Buffer.alloc(total-packMap(map,files).length);
  chunk.writeUInt32BE(chunk.length-12);
  chunk.write('owPd',4);
  chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4);
  files[file]=Buffer.concat([png.subarray(0,-12),chunk,png.subarray(-12)]);
  const bytes=packMap(map,files);
  assert.equal(bytes.length,total);
  return bytes;
}

test('真实地图包 16/32 MiB、超出 1 字节、访客读取及超大图降级保护',async t=>{
  const a=await setup(t);
  const upload=bytes=>a.api('maps',a.player,bytes);
  const base=paddedMap(16*MiB);
  const small=await (await upload(base)).json();
  assert.ok(small.id);
  assert.equal((await upload(paddedMap(16*MiB+1))).status,413);
  await a.grant();
  const large=paddedMap(32*MiB);
  const uploaded=await upload(large);
  assert.equal(uploaded.status,201);
  const {id}=await uploaded.json();
  assert.equal((await upload(new Uint8Array(32*MiB+1))).status,413);
  const visitor=await a.api('maps/'+id,{});
  assert.equal((await visitor.arrayBuffer()).byteLength,large.length);
  const {usage,plan}=await a.mine();
  assert.equal(usage.totalBytes,48*MiB);
  assert.deepEqual(plan.willArchive,[id]);
  assert.equal((await a.update({action:'expire',until:plan.until,expected:[id]})).status,200);
  assert.equal((await a.mine()).usage.totalBytes,16*MiB);
  assert.equal((await a.change(id,'publish')).status,413);
  assert.equal((await a.api('me/worlds/'+id+'/map/1')).status,200);
});

test('20 位访客同房进入 32 MiB 世界，降级后原房间可继续活动',async t=>{
  const a=await setup(t);
  await a.grant();
  const large=paddedMap(32*MiB);
  const {id}=await (await a.api('maps',a.player,large)).json();
  assert.ok(id);
  const guests=await Promise.all(Array.from({length:20},async()=>{
    const ws=new WebSocket(a.player.origin.replace('http:','ws:')+'/ws-city');
    const options={signal:AbortSignal.timeout(15000)};
    await once(ws,'open',options);
    const welcome=once(ws,'message',options);
    ws.send(JSON.stringify({type:'join',room:id,mapFormat:'owmap'}));
    const message=JSON.parse((await welcome)[0]);
    assert.equal(message.type,'welcome');
    assert.equal(message.mapId,id);
    return {ws,room:message.room};
  }));
  assert.equal(new Set(guests.map(g=>g.room)).size,1);
  // The full transfer check moves 640 MiB on loopback. Keep it opt-in for CI.
  if(process.env.OURWORLD_CAPACITY_CHECK==='1'){
    const expected=createHash('sha256').update(large).digest('hex');
    await Promise.all(guests.map(async()=>{
      const response=await a.api('maps/'+id,{});
      assert.equal(response.status,200);
      const hash=createHash('sha256');
      for await(const bytes of response.body)hash.update(bytes);
      assert.equal(hash.digest('hex'),expected);
    }));
  }
  const {plan}=await a.mine();
  async function receive(ws,type){
    for await(const [raw] of on(ws,'message',{signal:AbortSignal.timeout(5000)})){
      const msg=JSON.parse(raw);
      if(msg.type===type)return msg;
    }
  }
  const retired=receive(guests[0].ws,'worldRetired');
  assert.equal((await a.update({action:'expire',until:plan.until,expected:[id]})).status,200);
  await retired;
  assert.equal((await (await a.api('rooms',{})).json()).length,0);
  const chat=receive(guests[1].ws,'chat');
  guests[0].ws.send(JSON.stringify({type:'chat',text:'still here'}));
  assert.equal((await chat).text,'still here');
});
