import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { validateObjects, objectImages } from '../shared/shapes.js';
import { buildObjects } from '../src/city/depth/shapes.js';

const box={kind:'box',at:[0,1,0],size:[4,2,3],color:'#944832'};
const png=s=>typeof s==='string' && /^\w+\.png$/.test(s);

test('objects are optional, bounded, data-only and use the package path validator',()=>{
  validateObjects();
  assert.deepEqual(objectImages(),[]);
  const empty=new T.Group();
  buildObjects(empty);
  assert.equal(empty.children.length,0);
  validateObjects(Array(384).fill(box),png);
  for (const row of [
    null,[],{...box,script:'test'}, {...box,kind:'constructor'}, {...box,at:[0,0]},
    {...box,at:[0,0,129]}, {...box,size:[1,-1,1]}, {...box,size:[1,2,3,4]}, {...box,kind:'plane'},
    {...box,yaw:Infinity}, {...box,pitch:'1'}, {...box,roll:7}, {...box,color:'red'},
    {...box,glow:1}, {...box,src:'https://x/a.png'}, {...box,src:'../a.png'},
    {...box,repeat:[1,2]}, {...box,src:'a.png',repeat:[1,0]},
  ]) assert.throws(()=>validateObjects([row],png),/scene.objects/);
  assert.throws(()=>validateObjects(null,png));
  assert.throws(()=>validateObjects(Array(385).fill(box),png));
  assert.throws(()=>validateObjects(Array.from({length:17},(_,i)=>({...box,src:i+'.png'})),png));
});

test('a cabin, roof, cylinder and ground plane merge into one correctly transformed mesh',()=>{
  const group=new T.Group();
  const objects=[
    box, {kind:'roof',at:[0,2.75,0],size:[4.4,1.5,3.4],yaw:Math.PI/2},
    {kind:'cylinder',at:[4,1.5,1],size:[1,3,2]},
    {kind:'plane',at:[0,0,0],size:[12,6],pitch:-Math.PI/2}
  ];
  validateObjects(objects,png);
  buildObjects(group,objects);
  group.updateMatrixWorld();
  assert.equal(group.children.length,1);
  const mesh=group.children[0];
  assert.ok(mesh.castShadow && mesh.receiveShadow && mesh.material.isMeshStandardMaterial);
  const height=(x,z)=>new T.Raycaster(new T.Vector3(x,10,z),new T.Vector3(0,-1,0)).intersectObject(group)[0].point.y;
  for (const [x,z,y] of [[0,0,3.5],[1,0,3.5],[0,1.1,2.75],[4,1,3],[4.4,1,3],[5,2,0]]) {
    assert.ok(Math.abs(height(x,z)-y)<1e-5);
  }
});

test('浮动参数受限，合批后各组独立起伏，触须顶端跟随伞部，静态物件不动',()=>{
  const floating={rise:.23,drift:.12,speed:1.45,phase:0};
  for(const f of [null,[],{}, {rise:-1},{rise:9},{rise:1,drift:Infinity},{rise:1,speed:0},
    {rise:1,phase:'1'},{rise:1,sway:.1},{rise:1,script:'x'}]){
    assert.throws(()=>validateObjects([{...box,float:f}],png),/float/);
  }
  const body={...box,kind:'cylinder',glow:true,float:floating};
  const objects=[box,body,{...body,float:{...floating,phase:Math.PI}},
    {kind:'plane',size:[2,3],at:[0,0,0],src:'silk.png',repeat:[1,3],float:{...floating,sway:.32}}];
  validateObjects(objects,png);
  const group=new T.Group();
  const motions=buildObjects(group,objects,new Map([['silk.png',{}]]));
  assert.equal(motions.length,2);
  const [fixed,bells,silk]=group.children.map(m=>m.geometry.attributes.position);
  const rest=bells.array.slice(),base=silk.array.slice();
  const tick=t=>motions.forEach(update=>update(t));
  const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5);
  tick(Math.PI/2/floating.speed);
  near(bells.getY(0)-rest[1],.23);
  near(bells.getY(bells.count/2)-rest[1],-.23);
  near(silk.getY(0)-base[1],.23);
  near(silk.getX(0)-base[0],bells.getX(0)-rest[0]);
  near(silk.getX(2)-silk.getX(0),.32*Math.cos(.8));
  const first=bells.array.slice();
  tick(101);tick(Math.PI/2/floating.speed);
  assert.deepEqual(bells.array,first);
  assert.equal(fixed.version,0);
});

test('tints and tile counts share a draw call while glowing panels reuse the PNG texture',()=>{
  const src='tile.png';
  const objects=[
    {...box,src,repeat:[3,2]}, {...box,src,color:'#ffffff',at:[9,0,1]},
    {kind:'plane',at:[0,1,1.51],size:[.8,1],glow:true,src},
  ];
  validateObjects(objects,png);
  assert.deepEqual(objectImages(objects),[src]);
  const group=new T.Group();
  assert.throws(()=>buildObjects(group,objects,new Map()),/tile.png/);
  buildObjects(group,objects,new Map([[src,{width:8,height:8}]]));
  assert.equal(group.children.length,2);
  const [walls,window]=group.children;
  assert.equal(walls.material.map,window.material.map);
  assert.equal(walls.material.map.magFilter,T.NearestFilter);
  assert.ok(window.material.isMeshBasicMaterial && !window.castShadow);
  const {color,uv}=walls.geometry.attributes;
  assert.ok(color.getX(0)<color.getX(color.count-1));
  assert.equal(Math.max(...uv.array),3);
});
