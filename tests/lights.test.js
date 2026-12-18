import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Group,Vector3} from 'three';
import {packMap,unpackMap,validateMap} from '../shared/owmap.js';
import {createLightPool,lightSources} from '../src/city/depth/lights.js';
import {buildObjects} from '../src/city/depth/shapes.js';

const group={id:'jelly',at:[1,2,0],animations:[
  {type:'rotate',axis:'y'},{type:'float',rise:1},{type:'pulse',amount:.5,brightness:1}
]};
const lamp={at:[2,2,0],power:6,motion:'jelly',color:'#71e4ff'};
const scene={motions:[group],objects:[{kind:'box',size:[1,1,1],at:lamp.at,motion:'jelly',glow:true}],
  lights:[lamp,[3,2,1,8],{at:[0,1,0],power:4,color:'#ee3322'}]};
const map={version:1,name:'测试',width:320,height:240,background:'bg.png',spawn:{x:60,y:60},
  walk:[[[0,0],[320,0],[320,240],[0,240]]],points:[],scene};

test('固定灯与移动灯可混合打包，拒绝非法参数、未使用的组和跨场景引用',async()=>{
  const png=await readFile('public/examples/courtyard/court.png');
  assert.deepEqual(unpackMap(packMap(map,{'bg.png':png})).map.scene,scene);
  const check=lights=>validateMap({...map,scene:{...scene,lights}});
  check(Array(64).fill(lamp));
  assert.throws(()=>check(Array(65).fill(lamp)),/lights/);
  for(const bad of [null,[1,2,3],{at:lamp.at},{power:2},{...lamp,power:49},{...lamp,power:-1},
    {...lamp,at:[129,0,0]},{...lamp,color:'#abc'},{...lamp,motion:''},{...lamp,motion:'other'},
    {...lamp,script:'x'}])assert.throws(()=>check([bad]),/lights/);
  for(const motions of [[],[group]]){
    const child={...map,scene:{motions,objects:[],lights:[lamp]}};
    assert.throws(()=>validateMap({...map,stitches:[{id:'east',x:320,y:0,map:child}]}),/lights.motion/);
  }
});

test('灯心跟随发光物件旋转、升降和缩放，拼接偏移只加一次，呼吸同步且不累积',()=>{
  const geometry=new Group(),offset=new Vector3(4,0,2);
  const [move]=buildObjects(geometry,scene.objects,null,[],scene.motions);
  const pool=createLightPool(new Group(),lightSources(scene,[],offset));
  const [moving,fixed,tinted]=pool.bounce;
  for(const t of [0,Math.PI/2,Math.PI*1.5,Math.PI/2]){
    move(t);
    pool.update(t,offset);
    const shape=geometry.children[0].geometry;
    shape.computeBoundingBox();
    const center=shape.boundingBox.getCenter(new Vector3()).add(offset);
    assert.ok(moving.light.position.distanceTo(center)<1e-5);
    assert.equal(moving.light.color.getHex(),0x71e4ff);
    assert.equal(moving.light.intensity,6*(1+Math.sin(t)));
    assert.equal(moving.actorGain,1+Math.sin(t));
    assert.deepEqual(fixed.light.position.toArray(),[7,2,3]);
    assert.equal(fixed.light.intensity,8*(1+.07*Math.sin(t*3.2+1.8)));
    assert.equal(tinted.light.intensity,4);
    assert.deepEqual(tinted.light.position.toArray(),[4,1,2]);
  }
  assert.deepEqual(lamp.at,[2,2,0]);
});

test('先更新所有灯的位置再选最近九盏，复用时恢复原有灯色和亮度',()=>{
  const route={...group,animations:[{type:'orbit',radius:12},{type:'pulse',amount:0,brightness:1,phase:Math.PI/2}]};
  const sources=lightSources({motions:[route],lights:[{...lamp,at:[-12,2,0],power:36}]},
    Array.from({length:9},(_,i)=>[i+1,2,0,4]));
  const stage=new Group(),pool=createLightPool(stage,sources),focus=new Vector3();
  const first=pool.bounce[0].light;
  pool.update(Math.PI,focus);
  assert.equal(first.color.getHex(),0xffa555);
  pool.update(0,focus);
  assert.equal(first.position.x,0);
  assert.equal(first.color.getHex(),0x71e4ff);
  assert.equal(first.intensity,48);
  pool.update(Math.PI,focus);
  assert.equal(first.position.x,1);
  assert.equal(first.color.getHex(),0xffa555);
  assert.equal(pool.bounce[0].power,4);
  assert.equal(stage.children.length,9);
});
