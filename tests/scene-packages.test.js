import { unzipSync } from 'three/addons/libs/fflate.module.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import { createWorldServer } from '../server/world.js';
import { packMap, unpackMap } from '../shared/owmap.js';

const png = await readFile(new URL('../public/templates/avatar-sprite.png',import.meta.url));
const sample = packMap({
  version:1, name:'星屿', width:320, height:240, background:'island.png',arrival:'mooring',
  scene:{camera:{pitch:16,lockYaw:true},objects:[{kind:'box',at:[-8,-.5,-9.6],size:[4,1,4.62]}]},
  walk:[[[0,0],[320,0],[320,240],[0,240]]], spawn:{x:120,y:80},
  points:[{kind:'boat',id:'mooring',label:'泊位',x:230,y:180,r:25}]
},{'island.png':png});

async function start(t,persistenceDir) {
  const app = await createWorldServer({persistenceDir,capacity:1});
  t.after(()=>app.close());
  const {port} = await app.listen(0,'127.0.0.1');
  const base = 'http://127.0.0.1:'+port+'/api/city';
  async function enter(room,extra={}) {
    const ws = new WebSocket('ws://127.0.0.1:'+port+'/ws-city');
    await once(ws,'open');
    const reply = once(ws,'message',{signal:AbortSignal.timeout(3000)});
    ws.send(JSON.stringify({type:'join',room,...extra}));
    const [message] = await reply;
    return JSON.parse(message);
  }
  return {enter,api:(path,opts)=>fetch(base+path,opts)};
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
    const {map} = unpackMap(await response.arrayBuffer());
    assert.equal(room.name,map.name);
    assert.equal(room.arrival,map.arrival);
    assert.deepEqual((await enter(room.id)).map,map);
  }
});

test('服务端安装新包后支持独立开房，忽略损坏包、保留名称与冲突 ID，且与玩家发布兼容',async t=>{
  const root = await mkdtemp(join(tmpdir(),'ourworld-packs-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder = join(root,'city','official');
  await mkdir(folder,{recursive:true});
  for (const id of ['isle-of_stars','isle-of_stars-2','ow-123456abcdef','constructor','not valid']) {
    await writeFile(join(folder,id+'.owmap'),sample);
  }
  await writeFile(join(folder,'broken.owmap'),'invalid');
  await writeFile(join(folder,'lantern.owmap'),'invalid');
  await writeFile(join(folder,'studio.owmap'),sample);
  const {api,enter} = await start(t,root);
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
  const published = await api('/maps',{method:'POST',headers:{'X-Owner':token},body:bytes});
  assert.equal(published.status,201);
  const {id} = await published.json();
  const uploaded = await enter(id,{token});
  assert.equal(uploaded.owner,true);
  assert.deepEqual(uploaded.map,room.map);
  assert.match((await api('/maps/'+id)).headers.get('cache-control'),/immutable/);
});

test('离线创作工具包包含与项目一致的命令行和全部校验依赖',async()=>{
  const kit=unzipSync(await readFile('docs/creator-kit/OurWorld-Creator-Kit-v1.zip'));
  for(const path of ['scripts/owmap.mjs','shared/owmap.js','shared/scene.js','shared/shapes.js','shared/png.js']){
    assert.ok(kit[path],path);
    assert.ok((await readFile(path,'utf8')).replaceAll('\r\n','\n') ===
      new TextDecoder().decode(kit[path]).replaceAll('\r\n','\n'),path);
  }
});
