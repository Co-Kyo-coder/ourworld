import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {canWalk,mapImages,packMap,unpackMap,validateMap} from '../shared/owmap.js';
import {buildLayout,galleries,onLanding} from '../shared/stitch.js';
import {appendScene,readSingleScene,removeScene,updateEntry} from '../src/city/entry-package.js';
import {findPath} from '../src/city/path.js';

const example=await readFile('docs/creator-kit/Stitched.owmap');

test('同层路径跨接缝，阻挡、楼梯和子场景展位保留各自坐标',()=>{
  const {map}=unpackMap(example);
  const layout=buildLayout(map);
  const main=layout.get('main'),up=layout.get('up');
  assert.equal(main.width,1600);
  assert.equal(main.parts.length,2);
  assert.equal(up.parts.length,1);
  assert.ok(canWalk(main,800,365));
  assert.ok(!canWalk(main,900,290));
  assert.ok(canWalk(up,900,290));
  const route=findPath(main,map.spawn,main.gates[0]);
  assert.deepEqual(route.at(-1),{x:1021,y:364});
  assert.ok(onLanding(route.at(-1),main.gates[0].rect));
  assert.equal(up.gates[0].to,'main');
  assert.equal(galleries(map)[0].id,'up:frame');
  assert.equal(map.stitches[1].map.points[0].target,'studio');
});

test('每层按自己的场景计算范围和数量上限',()=>{
  const {map}=unpackMap(example);
  const [east,up]=map.stitches;
  const root={...up.map,stitches:[{...up,map:east.map,stairs:{x:480,y:340,w:32,h:32}}]};
  const layout=buildLayout(validateMap(root));
  assert.equal(layout.get('main').width,1600);
  assert.equal(layout.get('up').width,800);
  for(let i=1;i<=3;i++)root.stitches.push({...east,from:'up',id:'east'+i,x:i*800});
  assert.equal(buildLayout(validateMap(root)).get('up').parts.length,4);
  root.stitches.push({...east,from:'up',id:'east4',x:3200});
  assert.throws(()=>validateMap(root),/同一楼层最多/);
});

test('拼接不能引用外部地图、单设权限、嵌套或设置无效楼梯',()=>{
  const fail=(change,pattern)=>{
    const {map}=unpackMap(example);
    change(...map.stitches);
    assert.throws(()=>validateMap(map),pattern);
  };
  fail(a=>a.target='studio',/未知字段/);
  fail(a=>a.visibility='private',/未知字段/);
  fail(a=>a.map.visibility='private',/未知字段/);
  fail(a=>a.map.stitches=[],/嵌套/);
  fail(a=>a.from='up',/来源楼层/);
  fail(a=>a.x=4096,/超出/);
  fail((a,b)=>b.stairs.y=0,/楼梯中心/);
});

test('追加场景会重命名大屏机身的冲突贴图，保留原始模型',()=>{
  const {map,files}=unpackMap(example);
  const root=map.stitches[1].map;
  const base=packMap(root,files);
  const panel={kind:'box',at:[0,0,-1],size:[17,11,1.8],src:root.background};
  const screen={kind:'gameFrame',at:[0,4,0],size:[6.4,4],objects:[panel]};
  const tile={...root,scene:{...root.scene,objects:[screen]}};
  const image=Object.keys(files).find(key=>key.endsWith('.png')&&key!==root.background);
  const source=readSingleScene(packMap(tile,{...files,[root.background]:files[image]}));
  const joined=unpackMap(appendScene(base,source,{x:1500,y:0}).bytes);
  const child=joined.map.stitches[0].map;
  const path=child.scene.objects[0].objects[0].src;
  assert.equal(source.map.scene.objects[0].objects[0].src,root.background);
  assert.notEqual(path,root.background);
  assert.equal(path,child.background);
  assert.deepEqual(joined.files[path],new Uint8Array(files[image]));
});

test('同名贴图可独立导入，局部入口可修改，删除楼层清理其子场景',()=>{
  const {map,files}=unpackMap(example);
  const root=map.stitches[1].map;
  const bytes=packMap(root,files);
  const image=Object.keys(files).find(k=>k.endsWith('.png')&&k!==root.background);
  const child=packMap(root,{...files,[root.background]:files[image]});
  const stairs={x:900,y:320,w:32,h:32};
  assert.throws(()=>readSingleScene(example),/单场景/);
  const source=readSingleScene(child);
  assert.throws(()=>appendScene(bytes,source,{x:4096,y:0,stairs}),/楼梯|超出/);
  const merged=appendScene(bytes,source,{x:0,y:0,stairs});
  assert.equal(source.map.background,root.background);
  const changed=updateEntry(merged.bytes,'studio',null,'part1').bytes;
  const joined=appendScene(changed,readSingleScene(bytes),{from:'part1',x:1500,y:0});
  const tile=unpackMap(joined.bytes).map;
  assert.equal(buildLayout(joined.map).get('part1').width,3100);
  assert.deepEqual(buildLayout(joined.map).get('part1').walk,buildLayout(tile).get('part1').walk);
  assert.notEqual(tile.background,tile.stitches[0].map.background);
  assert.equal(tile.points.length,2);
  assert.equal(tile.stitches[0].map.points.length,1);
  assert.deepEqual(galleries(tile).map(p=>p.id),['frame','part1:frame','part2:frame']);
  const restored=unpackMap(removeScene(joined.bytes,'part1')).map;
  assert.deepEqual(mapImages(restored),mapImages(root));
  assert.equal(buildLayout(restored),undefined);
});
