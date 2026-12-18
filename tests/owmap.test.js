import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { zipSync } from 'three/addons/libs/fflate.module.js';
import { MAX_MAP_BYTES, canWalk, mapImages, packMap, unpackMap, validateMap } from '../shared/owmap.js';
import { zipFiles } from '../shared/map-archive.js';
import { findPath } from '../src/city/path.js';

const png = await readFile('public/examples/courtyard/court.png');
const map = {
  version: 1, name: '小桥', width: 320, height: 240, background: 'art/town.png',
  spawn: {x: 15, y: 20},
  walk: [[[0,0],[200,0],[200,160],[0,160]], [[150,80],[280,80],[280,125],[150,125]]],
  blocks: [[[32,32],[128,32],[128,128],[32,128]]],
  points: [{id:'door', label:'进画室', kind:'portal', x:270, y:100, r:24, target:'studio', arrival:'door'}],
  layers: [{src:'tree.png', x:3, y:2, w:60, h:80, frontY:70, opacity:0.8}],
  residents: [{name:'画家',style:2,x:30,y:35,dir:'down-left'}],
};
const files = {'art/town.png':png, 'tree.png':png};
const entries = { 'map.json': Buffer.from(JSON.stringify(map)), ...files };
const stored = data => zipSync(data,{ level:0 });

test('画框可引用包内贴图，平面地图可省略模型或指定静态物件',()=>{
  const frame={kind:'box',at:[0,0,0],size:[12,14,.4],src:'frame.png'};
  const scene={...map,gameFrame:{x:15,y:20,objects:[frame]}};
  assert.throws(()=>packMap(scene,files),/缺少地图资源/);
  const packed=packMap(scene,{...files,'frame.png':png});
  assert.deepEqual(unpackMap(packed).map.gameFrame,scene.gameFrame);
  assert.equal(validateMap(map).gameFrame,undefined);
  for(const objects of [[],Array(97).fill(frame),[{...frame,at:[13,0,0]}],[{...frame,src:'../x.png'}]])
    assert.throws(()=>validateMap({...map,gameFrame:{objects}}));
});

test('场景大屏可随物件动画并打包机身贴图，拒绝嵌套和重复声明',()=>{
  const part={kind:'box',at:[0,0,-1],size:[17,11,1.8],src:'case.png'};
  const screen={kind:'gameFrame',at:[-9,3,-10],size:[6.4,4],yaw:.2,pitch:-.1,roll:.05,
    float:{rise:.2,speed:1.2},motion:'lift',objects:[part]};
  const motions=[{id:'lift',at:screen.at,animations:[{type:'rotate'}]}];
  const scene={...map,scene:{motions,objects:[screen]}};
  assert.ok(mapImages(scene).includes('case.png'));
  assert.throws(()=>packMap(scene,files),/缺少地图资源/);
  const packed=packMap(scene,{...files,'case.png':png});
  assert.deepEqual(unpackMap(packed).map.scene,scene.scene);
  assert.throws(()=>validateMap({...scene,gameFrame:{x:15,y:20}}),/一种方式/);
  assert.throws(()=>validateMap({...map,scene:{motions,objects:[screen,screen]}}),/只能放置一个/);
  for(const changes of [{objects:[screen]},{objects:[]},{size:[6,4,2]},{motion:'missing'},
    {float:{rise:.2,sway:.1}},{objects:[{...part,float:{rise:.2}}]},
    {objects:[{...part,src:'../case.png'}]},{src:'case.png'}]){
    assert.throws(()=>validateMap({...map,scene:{motions,objects:[{...screen,...changes}]}}));
  }
});

test('offline map writer matches the original STORE bytes including Unicode names',()=>{
  const files={...entries,'bgm/夜航.mp3':new Uint8Array([1,2,3])};
  assert.deepEqual(zipFiles(files),zipSync(files,{level:0,mtime:new Date(2000,0,1)}));
});

test('projected polygons include walkable edges, merge overlaps and exclude block edges', () => {
  for (const [x,y] of [[0,0],[200,100],[170,100],[280,125],[15,20]]) assert.ok(canWalk(map,x,y));
  for (const [x,y] of [[-1,0],[32,32],[128,70],[100,100],[210,130],[210,20],[0,Infinity],[NaN,0]]) {
    assert.equal(canWalk(map,x,y), false);
  }
  const triangle = { ...map, walk:[[[0,0],[200,0],[200,200]]], blocks:[] };
  assert.ok(canWalk(triangle, 30,30));
  assert.ok(canWalk(triangle, 31,30));
  assert.equal(canWalk(triangle, 29,30), false);
  const slope = { ...map, width: 1672, height: 941, walk:[[[113,692],[362,599],[139,755]]], blocks:[] };
  for (let i=0; i<=100; i++) assert.ok(canWalk(slope,113+249*i/100,692-93*i/100));
});

test('v1 rendering, navigation and interaction fields reject invalid or executable content', () => {
  const p = map.points[0];
  for (const changes of [
    {version:2}, {width:Infinity}, {height:127}, {scale:0}, {spawn:{x:55,y:45}}, {walk:[]},
    {blocks:[[[1,2],[10,10]]]}, {walk:[[[1,1],[2,2],[3,3]]]}, {background:'https://example.org/x.png'},
    {background:'../outside.png'}, {background:'NUL.png'}, {background:'a\\b.png'}, {name:'<b>test</b>'},
    {script:'example.js'}, {layers:[{...map.layers[0],src:'data:x'}]}, {layers:[{...map.layers[0],w:401}]},
    {layers:[{...map.layers[0],clip:[[4,6],[8,8],[90,8]]}]},
    {residents:[{...map.residents[0],style:6}]}, {residents:[{...map.residents[0],dir:'northeast'}]},
    {lights:[{x:0,y:0,r:12,color:'red',power:0.5}]}, {effects:[{kind:'mist',x:1,y:1,w:50,h:50,power:2}]},
    {effects:Array(4).fill({kind:'rain',x:1,y:1,w:50,h:50,power:1})},
    {width:4096,height:4096,points:[{id:'frame',label:'画',x:70,y:20,r:40,kind:'gallery',display:{x:0,y:0,w:4096,h:4096}}]},
    {points:[p,p]}, {points:[{...p,id:'__proto__'}]}, {points:[{...p,target:'../bad'}]},
    {points:[{...p,display:{x:0,y:0,w:10,h:10}}]},
  ]) assert.throws(() => validateMap({...map,...changes}));
});

test('立体展位可以单独预留画面槽位，打包时校验位置、尺寸和旋转',()=>{
  const slot={at:[2,1,-3],size:[2,1],yaw:.3,pitch:-.2,roll:.1};
  const point={id:'frame',label:'展位',kind:'gallery',x:15,y:20,r:40,slot};
  const scene={...map,scene:{},points:[point]};
  assert.deepEqual(unpackMap(packMap(scene,files)).map.points,[point]);
  assert.throws(()=>validateMap({...map,points:[point]}),/slot/);
  assert.throws(()=>validateMap({...scene,points:[{...point,kind:'board'}]}),/slot/);
  for(const invalid of [null,{}, {...slot,size:[0,1]}, {...slot,at:[1,2]}, {...slot,at:[0,0,129]},
    {...slot,yaw:7}, {...slot,roll:'0'}, {...slot,src:'file.png'}]){
    assert.throws(()=>validateMap({...scene,points:[{...point,slot:invalid}]}),/slot/);
  }
});

test('pack and unpack preserve nested files and round-trip deterministically on server and browser inputs', () => {
  const bytes = packMap(map,files);
  const framed = Buffer.concat([Buffer.alloc(8), bytes]);
  for (const input of [bytes.buffer, framed.subarray(8)]) {
    const result = unpackMap(input);
    assert.deepEqual(result.map,validateMap(map));
    assert.deepEqual(Buffer.from(result.files['art/town.png']),png);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(result.files['map.json'])),map);
  }
  assert.deepEqual(packMap(map,files),bytes);
  assert.deepEqual(mapImages({...map,layers:[...map.layers,...map.layers]}),['art/town.png','tree.png']);
});

test('malformed, oversized and inconsistent archive or PNG content is rejected', () => {
  const incorrectCrc = stored(entries);
  incorrectCrc[48] ^= 1;
  const mismatchedPath = stored(entries);
  mismatchedPath[30] = 47;
  const brokenPng = Buffer.from(png);
  brokenPng[50] ^= 4;
  for (const archive of [
    new Uint8Array(MAX_MAP_BYTES+1), new Uint8Array(10), stored(entries).subarray(0,300),
    incorrectCrc, mismatchedPath, zipSync(entries, {level:1}), stored({...entries,'../a.png':png}),
    stored({...entries,'extra.png':png}), stored({...entries,'art/town.png':brokenPng}),
    stored({...entries,'tree.png':Buffer.from('<svg/>')}), stored({...files,'map.json':Buffer.alloc(65537)}),
  ]) assert.throws(() => unpackMap(archive));
  assert.throws(() => packMap(map,{}), /缺少地图资源/);
});

test('official scenes use the public format and their landmarks are reachable from spawn', async () => {
  for (const room of ['lantern','studio','lamplight']) {
    const root = 'public/city/' + room + '/';
    const scene = JSON.parse(await readFile(root+'map.json','utf8'));
    const assets = {};
    for (const name of mapImages(scene)) assets[name] = await readFile(root+name);
    const {map} = unpackMap(packMap(scene,assets));
    for (const point of map.points) {
      const path = findPath(map,map.spawn,point);
      assert.ok(path, point.label);
      const dest = path.at(-1);
      assert.ok(Math.hypot(point.x-dest.x,point.y-dest.y) <= point.r, point.label);
    }
  }
});
