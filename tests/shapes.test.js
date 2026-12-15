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
