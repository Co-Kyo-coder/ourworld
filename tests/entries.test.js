import { test } from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import { zipSync, unzipSync } from 'three/addons/libs/fflate.module.js';
import { Group, Mesh, BoxGeometry, Box3, MeshBasicMaterial, Vector3,
  AdditiveBlending, CustomBlending, ZeroFactor, OneFactor, OneMinusSrcAlphaFactor, SrcAlphaFactor } from 'three';
import { updateEntry } from '../src/city/entry-package.js';
import { buildFixtures } from '../src/city/fixtures.js';
import { highlightSurfaces, roundSurface } from '../src/city/depth/highlight.js';
import { outline } from '../src/city/depth/lens.js';
import { packMap, unpackMap, validateMap } from '../shared/owmap.js';

const original=await readFile('docs/creator-kit/Courtyard.owmap');
const {map,files}=unpackMap(original);
const entry={id:'extra',label:'出发',kind:'travel',fixture:'station',x:800,y:638,r:95};

test('旧包去除仅显示文案的交互点、提示和抵达引用，重新打包不会恢复',()=>{
  const point={id:'rest',label:'旧留言',x:800,y:638,r:70,kind:'seat',note:'留言'};
  const old={...map,points:[...map.points,point],arrival:'rest',scene:{...map.scene,
    hints:['seat','board'],markers:[{point:'rest',anchor:[0,1,0]},{kind:'seat',anchor:[0,1,0]}]}};
  assert.throws(()=>validateMap({...map,points:[{...entry,fixture:undefined,kind:'seat'}]}),/kind/);
  const bytes=zipSync({...files,'map.json':new TextEncoder().encode(JSON.stringify(old))},{level:0});
  const result=unpackMap(bytes).map;
  assert.deepEqual(result.points,map.points);
  assert.deepEqual(result.scene.hints,['board']);
  assert.deepEqual(result.scene.markers,[]);
  assert.equal(result.arrival,undefined);
  assert.deepEqual(unpackMap(packMap(result,files)).map,result);
});

test('旧地图移除写生点和关联引用，画板在读取和打包时统一命名',()=>{
  const sketch={id:'desk',label:'窗前写生',x:800,y:638,r:70,kind:'paint'};
  const board={id:'game',label:'窗旁猜画',kind:'board',x:610,y:560,r:72};
  const old={...map,points:[sketch,board,entry],arrival:'desk',scene:{...map.scene,
    hints:['board','paint','travel'],markers:[
      {point:'desk',anchor:[0,1,0]},{kind:'paint',box:[[0,0,0],[2,2,2]]},
      {point:'extra',anchor:[1,1,0]}
    ]}};
  assert.throws(()=>validateMap({...map,points:[sketch]}),/kind/);
  const bytes=zipSync({...files,'map.json':new TextEncoder().encode(JSON.stringify(old))},{level:0});
  const result=unpackMap(bytes).map;
  assert.deepEqual(result.points,[{...board,label:'你画我猜'},entry]);
  assert.deepEqual(result.scene.hints,['board','travel']);
  assert.deepEqual(result.scene.markers,[{point:'extra',anchor:[1,1,0]}]);
  assert.equal(result.arrival,undefined);
  const packed=packMap({...result,points:[board,entry]},files);
  const source=JSON.parse(new TextDecoder().decode(unzipSync(packed)['map.json']));
  assert.deepEqual(source.points,result.points);
  assert.equal(board.label,'窗旁猜画');
});

test('发布的地图与工具包示例同步，地图源文件中仅保留功能交互',async()=>{
  const kit=unzipSync(await readFile('docs/creator-kit/OurWorld-Creator-Kit-v1.zip'));
  for(const name of ['Lantern','Lamplight','Studio','Courtyard']){
    const path=name==='Courtyard'?'public/examples/courtyard/map.json':'public/city/'+name.toLowerCase()+'/map.json';
    const source=JSON.parse(await readFile(path,'utf8'));
    const samples=[kit[name==='Courtyard'?'examples/courtyard/map.json':path]];
    if(name!=='Studio')samples.push(unzipSync(await readFile('docs/creator-kit/'+name+'.owmap'))['map.json']);
    for(const json of samples){
      assert.deepEqual(JSON.parse(new TextDecoder().decode(json)).points,source.points);
    }
    assert.equal(source.points.some(p=>['seat','paint'].includes(p.kind)||'note' in p),false);
    for(const p of source.points)if(p.kind==='board')assert.equal(p.label,'你画我猜');
    validateMap(source);
  }
});

test('编辑、移动和移除，保持地图和图片，清理失效的锚点及抵达点',()=>{
  const added=updateEntry(original,null,entry);
  const moved=updateEntry(added.bytes,'extra',{...entry,x:830,fixture:'ferry'});
  const result=unpackMap(moved.bytes);
  assert.deepEqual(result.map.points.at(-1),{...entry,x:830,fixture:'ferry'});
  assert.ok(files[map.background].equals(result.files[map.background]));
  const tagged={...result.map,arrival:'extra',scene:{...map.scene,markers:[{point:'extra',anchor:[0,1,2]}]}};
  const removed=updateEntry(packMap(tagged,files),'extra',null);
  assert.deepEqual(removed.map.points,map.points);
  assert.equal(removed.map.arrival,undefined);
  assert.deepEqual(removed.map.scene.markers,[]);
  assert.throws(()=>updateEntry(original,null,{...entry,x:2,y:2}),/可行走/);
  assert.throws(()=>updateEntry(original,null,{...entry,id:map.points[0].id}),/重复/);
});

test('旅行入口与直达传送分离，限制外观，保留旧版渡口',()=>{
  for(const p of [
    {...entry,kind:'portal',fixture:'gate',target:'island-2',arrival:'beach'},
    {...entry,kind:'portal',fixture:'station',target:'@public'},
    {...entry,kind:'board',fixture:'easel'},
    {...entry,kind:'boat',fixture:undefined},
    {...entry,fixture:undefined}
  ])assert.doesNotThrow(()=>validateMap({...map,points:[...map.points,p]}));
  for(const p of [{kind:'portal'}, {kind:'board'}, {target:'any'}, {fixture:'gate'}, {fixture:'unknown'},
    {kind:'portal',fixture:'gate',target:'http://other'}, {kind:'board',fixture:'easel',display:{x:1,y:1,w:2,h:2}}]){
    assert.throws(()=>validateMap({...map,points:[...map.points,{...entry,...p}]}));
  }
});

test('两种镜头均合并多个入口，锚点落在相应点击范围内，闪光不增建灯光',()=>{
  const points=Array.from({length:32},(_,i)=>({...entry,x:330+i*28,fixture:['station','easel','ferry','gate','helipad'][i%5]}));
  for(const height of [undefined,()=>2]){
    const group=new Group();
    const result=buildFixtures(group,{...map,points},height);
    assert.equal(group.children.length,1);
    assert.equal(result.mesh.material.blending,CustomBlending);
    assert.equal(result.hits.size,points.length);
    for(const [p,box] of result.hits){
      assert.ok(box.min.toArray().every(Number.isFinite));
      assert.ok(box.max.toArray().every(Number.isFinite));
      assert.ok(box.min.x<(height?(p.x-800)/80:p.x));
      if(height)assert.ok(Math.abs(box.min.y-2)<.03);
    }
    result.update(0);
    const r=result.mesh.material.color.r;
    result.update(.5);
    assert.notEqual(result.mesh.material.color.r,r);
  }
});

test('只有命中范围内的模型表面产生高亮，整组共用一层',()=>{
  const group=new Group();
  for(const x of [0,4,8]){
    const mesh=new Mesh(new BoxGeometry(),new MeshBasicMaterial());
    mesh.position.x=x;group.add(mesh);
  }
  const boxes=[0,4].map(x=>({box:new Box3(new Vector3(x-1,-1,-1),new Vector3(x+1,1,1))}));
  assert.ok(highlightSurfaces(group,boxes));
  assert.equal(group.children.length,4);
  const geometry=group.children.at(-1).geometry;
  assert.equal(geometry.attributes.position.count,72);
  geometry.computeBoundingBox();
  assert.ok(geometry.boundingBox.max.x<5);
});

test('描边只写入交互标记，保留画板、透明展位与加色高亮的颜色混合方式',()=>{
  for(const [options,src,dst] of [
    [{},OneFactor,ZeroFactor],
    [{transparent:true,opacity:0},SrcAlphaFactor,OneMinusSrcAlphaFactor],
    [{transparent:true,blending:AdditiveBlending},SrcAlphaFactor,OneFactor]
  ]){
    const m=outline(new MeshBasicMaterial(options));
    assert.equal(m.blending,CustomBlending);
    assert.deepEqual([m.blendSrc,m.blendDst,m.blendSrcAlpha,m.blendDstAlpha],[src,dst,ZeroFactor,ZeroFactor]);
    assert.equal(m.depthTest,true);
  }
});

test('圆形交互面需要命中标记，描边避开同范围的墙面与树叶',()=>{
  const group=new Group();
  group.add(new Mesh(new BoxGeometry(3,3,1),new MeshBasicMaterial()));
  roundSurface(group,new Vector3(0,0,.55),1);
  assert.equal(highlightSurfaces(group,[]),undefined);
  const box=new Box3(new Vector3(-2,-2,-2),new Vector3(2,2,2));
  highlightSurfaces(group,[{box}]);
  const geo=group.children.at(-1).geometry;
  geo.computeBoundingBox();
  const size=geo.boundingBox.getSize(new Vector3());
  assert.deepEqual(size.toArray(),[2,2,0]);
  const tree=new Group();
  tree.add(new Mesh(new BoxGeometry(),new MeshBasicMaterial({alphaTest:.4})));
  assert.equal(highlightSurfaces(tree,[{box}]),undefined);
});
