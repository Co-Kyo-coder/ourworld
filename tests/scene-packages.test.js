import { unzipSync } from 'three/addons/libs/fflate.module.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import { createWorldServer } from '../server/world.js';
import { testLogin } from './login.js';
import { packMap, unpackMap } from '../shared/owmap.js';

const png = await readFile(new URL('../public/examples/courtyard/court.png',import.meta.url));
const sample = packMap({
  version:1, name:'星屿', width:320, height:240, background:'island.png',arrival:'mooring',
  scene:{camera:{pitch:16,lockYaw:true},objects:[{kind:'box',at:[-8,-.5,-9.6],size:[4,1,4.62]}]},
  walk:[[[0,0],[320,0],[320,240],[0,240]]], spawn:{x:120,y:80},
  points:[{kind:'boat',id:'mooring',label:'泊位',x:230,y:180,r:25}]
},{'island.png':png});

async function start(t,persistenceDir) {
  const {auth,login}=testLogin();
  const app = await createWorldServer({persistenceDir,capacity:1,auth});
  t.after(()=>app.close());
  const {port} = await app.listen(0,'127.0.0.1');
  const base = 'http://127.0.0.1:'+port+'/api/city';
  const member=await login(base);
  async function enter(room,extra={}) {
    const ws = new WebSocket('ws://127.0.0.1:'+port+'/ws-city',{headers:member});
    await once(ws,'open');
    const reply = once(ws,'message',{signal:AbortSignal.timeout(3000)});
    ws.send(JSON.stringify({type:'join',room,...extra}));
    const [message] = await reply;
    return JSON.parse(message);
  }
  return {enter,api:(path,opts)=>fetch(base+path,opts),member};
}

test('内置目录场景与在线房间分发同一份标准地图包',async t=>{
  const {enter,api} = await start(t,false);
  const rooms = await (await api('/maps')).json();
  const welcome = await enter();
  assert.ok(rooms.some(m=>m.id===welcome.mapId && m.visibility==='public'));
  for (const room of rooms) {
    const response = await api('/maps/'+room.id);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-cache');
    const tag=response.headers.get('etag');
    assert.ok(tag);
    const again=await api('/maps/'+room.id,{headers:{'If-None-Match':tag}});
    assert.equal(again.status,304);
    assert.equal((await again.arrayBuffer()).byteLength,0);
    const {map} = unpackMap(await response.arrayBuffer());
    assert.equal(room.name,map.name);
    assert.equal(room.arrival,map.arrival);
    assert.deepEqual((await enter(room.id)).map,map);
  }
});

test('官方预览是独立的版本化 WebP，替换同名官方包会更新地址',async t=>{
  const {api}=await start(t,false);
  const path=url=>url.slice('/api/city'.length);
  const maps=await (await api('/maps')).json();
  const {items}=await (await api('/community/maps?limit=24')).json();
  for(const map of maps){
    assert.match(map.preview,/^\/api\/city\/official-previews\/[a-z0-9_-]+\/[0-9a-f]{64}\.webp$/);
    assert.equal(items.find(item=>item.id===map.id).preview,map.preview);
    const url=path(map.preview);
    const [a,b]=await Promise.all([api(url),api(url)]);
    assert.equal(a.status,200);
    assert.equal(a.headers.get('content-type'),'image/webp');
    assert.equal(a.headers.get('cache-control'),'public, max-age=31536000, immutable');
    const bytes=Buffer.from(await a.arrayBuffer());
    assert.ok(bytes.length<64*1024);
    assert.equal(bytes.toString('ascii',8,12),'WEBP');
    assert.deepEqual(Buffer.from(await b.arrayBuffer()),bytes);
    const head=await api(url,{method:'HEAD'});
    assert.equal(head.headers.get('content-length'),String(bytes.length));
    assert.equal((await head.arrayBuffer()).byteLength,0);
    assert.equal((await api(url,{headers:{'If-None-Match':a.headers.get('etag')}})).status,304);
  }
  const root=await mkdtemp(join(tmpdir(),'ourworld-official-preview-'));
  const folder=join(root,'city','official');
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'studio.owmap'),sample);
  const installed=await start(t,root);
  t.after(()=>rm(root,{recursive:true,force:true}));
  const old=maps.find(m=>m.id==='studio').preview;
  const {preview}=(await (await installed.api('/maps')).json()).find(m=>m.id==='studio');
  assert.notEqual(preview,old);
  assert.equal((await installed.api(path(old))).status,404);
  assert.equal((await installed.api(path(preview))).status,200);
  const {id}=await (await installed.api('/maps',{method:'POST',headers:installed.member,body:sample})).json();
  assert.equal((await installed.api(path(preview).replace('/studio/','/'+id+'/'))).status,404);
});

test('静态文本按 Accept-Encoding 压缩并保留 HEAD 长度与原文回退',async t=>{
  const dist=await mkdtemp(join(tmpdir(),'ourworld-gzip-'));
  const code='// This is a file for gzip.\n'.repeat(100);
  await writeFile(join(dist,'client.js'),code);
  const app=await createWorldServer({distDirectory:dist,persistenceDir:false});
  t.after(async()=>{await app.close();await rm(dist,{recursive:true,force:true});});
  const {port}=await app.listen(0,'127.0.0.1');
  const request=(encoding,method)=>fetch('http://127.0.0.1:'+port+'/client.js',{headers:{'Accept-Encoding':encoding},method});
  const zipped=await request('gzip');
  assert.equal(zipped.headers.get('content-encoding'),'gzip');
  assert.equal(zipped.headers.get('vary'),'Accept-Encoding');
  assert.ok(Number(zipped.headers.get('content-length'))<code.length);
  assert.equal(await zipped.text(),code);
  const head=await request('gzip','HEAD');
  assert.equal(head.headers.get('content-length'),zipped.headers.get('content-length'));
  const raw=await request('gzip;q=0, *');
  assert.equal(raw.headers.get('content-encoding'),null);
  assert.equal(await raw.text(),code);
});

test('服务端安装新包后支持独立开房，忽略损坏包、保留名称与冲突 ID，且与玩家发布兼容',async t=>{
  const root = await mkdtemp(join(tmpdir(),'ourworld-packs-'));
  const folder = join(root,'city','official');
  await mkdir(folder,{recursive:true});
  for (const id of ['isle-of_stars','isle-of_stars-2','ow-123456abcdef','constructor','not valid']) {
    await writeFile(join(folder,id+'.owmap'),sample);
  }
  await writeFile(join(folder,'broken.owmap'),'invalid');
  await writeFile(join(folder,'lantern.owmap'),'invalid');
  await writeFile(join(folder,'studio.owmap'),sample);
  const {api,enter,member} = await start(t,root);
  t.after(()=>rm(root,{recursive:true,force:true}));
  const rooms = await (await api('/maps')).json();
  assert.deepEqual(rooms.filter(r=>r.name==='星屿' && r.official).map(r=>r.id),['isle-of_stars','studio']);
  assert.equal((await api('/maps/broken')).status,404);
  assert.equal((await api('/maps/constructor')).status,404);
  assert.equal((await api('/maps/lantern')).status,200);
  assert.equal((await enter('broken')).type,'error');
  const room = await enter('isle-of_stars',{arrival:'mooring'});
  assert.equal(room.owner,false);
  assert.equal(room.players[0].x,230);
  const extra = await enter('isle-of_stars');
  assert.notEqual(extra.room,room.room);
  assert.equal(extra.mapId,room.mapId);
  assert.match((await enter(extra.room)).message,/已满/);
  const url = '/maps/'+room.mapId;
  assert.equal((await api(url,{method:'HEAD'})).headers.get('content-length'),String(sample.length));
  const bytes = new Uint8Array(await (await api(url)).arrayBuffer());
  assert.deepEqual(bytes,sample);
  const token = '4'.repeat(32);
  const published = await api('/maps',{method:'POST',headers:member,body:bytes});
  assert.equal(published.status,201);
  const {id} = await published.json();
  const uploaded = await enter(id,{token});
  assert.equal(uploaded.owner,true);
  assert.deepEqual(uploaded.map,room.map);
  assert.equal((await api('/maps/'+id)).headers.get('cache-control'),'private, no-store');
});

test('离线创作工具包包含与项目一致的命令行和全部校验依赖',async()=>{
  const kit=unzipSync(await readFile('docs/creator-kit/OurWorld-Creator-Kit-v1.zip'));
  for(const name of ['README.md','CREATOR.md','AGENTS.md']){
    const source=name==='AGENTS.md'?'CREATOR.md':name;
    assert.equal(new TextDecoder().decode(kit[name]).replaceAll('\r\n','\n'),
      (await readFile('docs/creator-kit/'+source,'utf8')).replaceAll('\r\n','\n'),name);
  }
  assert.deepEqual(kit['Stitched.owmap'],new Uint8Array(await readFile('docs/creator-kit/Stitched.owmap')));
  for(const path of ['scripts/owmap.mjs','shared/owmap.js','shared/map-archive.js','shared/map-folder.js','shared/music.js','shared/stitch.js','shared/scene.js','shared/shapes.js','shared/animations.js','shared/png.js']){
    assert.ok(kit[path],path);
    assert.ok((await readFile(path,'utf8')).replaceAll('\r\n','\n') ===
      new TextDecoder().decode(kit[path]).replaceAll('\r\n','\n'),path);
  }
});

test('创作工具包中的月夜风车源码可重建样包，包含七种动画',async()=>{
  const kit=unzipSync(await readFile('docs/creator-kit/OurWorld-Creator-Kit-v1.zip'));
  const prefix='examples/night-mill/';
  const files=Object.fromEntries(Object.entries(kit).filter(([path])=>path.startsWith(prefix))
    .map(([path,data])=>[path.slice(prefix.length),data]));
  const source=JSON.parse(new TextDecoder().decode(files['map.json']));
  assert.deepEqual(source,JSON.parse(await readFile('public/'+prefix+'map.json','utf8')));
  assert.deepEqual(packMap(source,files),kit['NightMill.owmap']);
  assert.deepEqual(kit['NightMill.owmap'],new Uint8Array(await readFile('docs/creator-kit/NightMill.owmap')));
  const {objects,motions}=source.scene;
  const types=new Set([...objects,...motions].flatMap(o=>o.animations??[]).map(a=>a.type));
  assert.deepEqual(types,new Set(['float','orbit','path','rotate','flap','sway','pulse']));
});
