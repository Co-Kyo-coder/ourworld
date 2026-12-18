import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Group,PerspectiveCamera,Scene,Vector3} from 'three';
import {buildObjects} from '../src/city/depth/shapes.js';
import {gameFrame} from '../src/city/game-frame.js';
import {PAPER} from '../shared/painting.js';

function setup(t,screen){
  const ctx={fillRect(){},fillText(){}};
  globalThis.document={createElement:()=>({getContext:()=>ctx})};
  t.after(()=>{delete globalThis.document;});
  const map={scale:1,spawn:{x:800,y:620},scene:{objects:[screen]}};
  const depth={scene:new Scene(),camera:new PerspectiveCamera(45,1,.1,100),moon:{shadow:{}},height:()=>0};
  return {map,depth,assets:new Map(),effectsTime:0,w:800,h:800};
}
const housing={kind:'box',at:[0,0,-1],size:[17,11,1.8]};
const screen={kind:'gameFrame',at:[1,4,-1],size:[6.4,4],objects:[housing]};

test('大屏不进入常驻场景，比赛时与普通物件共用漂浮和动画组，点击和导航同步',t=>{
  const item={...screen,float:{rise:.5,drift:.3,speed:1},motion:'lift',yaw:.15};
  const scene=setup(t,item);
  const spec=scene.map.scene;
  spec.motions=[{id:'lift',at:item.at,animations:[{type:'float',rise:.2,speed:1}]}];
  const group=new Group();
  const idle=buildObjects(group,spec.objects,scene.assets,[],spec.motions);
  assert.equal(group.children.length,0);
  assert.equal(idle.length,0);
  const prop={kind:'box',size:[1,1,1],at:item.at,yaw:item.yaw,float:item.float,motion:item.motion};
  const [animate]=buildObjects(group,[prop],scene.assets,[],spec.motions);
  const frame=gameFrame(scene,true);
  assert.equal(scene.depth.scene.children.length,1);
  assert.equal(frame.model.children.length,3);
  frame.update(PAPER,'绘画中','3 个字','画师 · 甲');
  frame.time(30);
  assert.match(frame.point.title,/绘画中.*30/);
  const point=frame.point;
  for(const time of [0,Math.PI/2,Math.PI,2*Math.PI]){
    scene.effectsTime=time;
    frame.step(1/60);
    animate(time);
    const center=frame.model.getWorldPosition(new Vector3());
    assert.ok(center.distanceTo(group.children[0].geometry.boundingSphere.center)<1e-6);
    assert.ok(Math.abs(center.y-4-.7*Math.sin(time))<1e-6);
    assert.equal(point.x,800+center.x*80);
    assert.equal(point.y,620+center.z*52);
    const {camera}=scene.depth;
    camera.position.copy(center);
    camera.position.z+=9;
    camera.lookAt(center);
    camera.updateMatrixWorld();
    assert.ok(frame.hit(400,400));
    assert.ok(!frame.hit(400,5));
  }
  frame.dispose();
  assert.equal(frame.point,null);
  assert.equal(point.removed,true);
  assert.equal(frame.hit(400,400),false);
  assert.equal(scene.depth.scene.children.length,0);
});

test('相邻场景按各自原点放置大屏，同步画面并导航到最近一台',t=>{
  const scene=setup(t,screen);
  const part={map:scene.map,x:80,y:52};
  scene.map={...scene.map,parts:[part,{...part,x:1680}]};
  const frame=gameFrame(scene,false);
  const stands=scene.depth.scene.children;
  assert.equal(stands.length,2);
  frame.update(PAPER,'选词','2 人','画师 · 甲');
  frame.time(10);
  assert.deepEqual([frame.point.x,frame.point.y],[960,620]);
  scene.me={x:2500,y:620};
  assert.deepEqual([frame.point.x,frame.point.y],[2560,620]);
  assert.match(frame.point.title,/选词.*10/);
  for(const stand of stands){
    const [housing,art,status]=stand.children[0].children;
    assert.ok(housing.material.vertexColors);
    assert.equal(art.material.map.image.width,32);
    assert.equal(status.material.map.image.width,384);
  }
  frame.dispose();
  assert.equal(stands.length,0);
  assert.equal(frame.point,null);
});

test('兼容旧地图的落点和缩放，未设置大屏时仅创建一台默认显示器',t=>{
  const scene=setup(t,screen);
  scene.map.scene.objects=[];
  scene.map.gameFrame={x:720,y:568,scale:.5,objects:[housing]};
  const legacy=gameFrame(scene,false);
  const pos=legacy.model.getWorldPosition(new Vector3());
  assert.ok(pos.distanceTo(new Vector3(-1,7.5*.43*.5,-1))<1e-6);
  assert.equal(legacy.point.x,720);
  legacy.dispose();
  delete scene.map.gameFrame;
  const original=gameFrame(scene,false);
  assert.equal(scene.depth.scene.children.length,1);
  assert.equal(original.point.x,800);
  original.dispose();
});
