import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Group,Ray,Vector3} from 'three';
import {validateObjects} from '../shared/shapes.js';
import {packMap,unpackMap,validateMap} from '../shared/owmap.js';
import {motionFor} from '../src/city/depth/motion.js';
import {buildObjects} from '../src/city/depth/shapes.js';
import {movingSites} from '../src/city/depth/moving-sites.js';
import {findPath} from '../src/city/path.js';

const body={kind:'box',at:[3,2,1],size:[1,1,1]};
const path={type:'path',points:[[0,0,0],[4,2,0]],mode:'pingpong',duration:8};
const motion={id:'bat',at:body.at,animations:[path,{type:'float',rise:1,speed:Math.PI/4}]};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,a+' ≠ '+b);
const near=(v,xyz)=>close(v.distanceTo(new Vector3(...xyz)),0);

test('动画限制类型、范围、分组引用、路径长度及控制朝向的动画数',()=>{
  const valid={...body,motion:'bat',animations:[{type:'flap',angle:-1}]};
  validateObjects([valid],null,[motion]);
  for(const step of [null,{}, {type:'constructor'}, {type:'script'}, {...path,url:'https://invalid'},
    {...path,points:[[0,0,0],[0,0,0]]},{...path,mode:'loop'},{...path,duration:0},
    {...path,points:Array(33).fill([0,1,0])},{...path,points:[[0,0,0],[1,0,NaN]]},
    {type:'pulse',amount:1},{type:'float',rise:1,sway:.1},{type:'orbit',radius:0},
    {type:'rotate',axis:'xyz'},{type:'sway',angle:1,pivot:[1,2]},{type:'flap',angle:Infinity}]){
    assert.throws(()=>validateObjects([{...body,animations:[step]}]),/animations/);
  }
  for(const animations of [[],{},Array(9).fill(path),[{...path,face:true},{...path,face:true}]]){
    assert.throws(()=>validateObjects([{...body,animations}]),/animations/);
  }
  assert.throws(()=>validateObjects([valid]),/motion/);
  assert.throws(()=>validateObjects([],null,[motion,motion]),/id/);
  assert.throws(()=>validateObjects([],null,[{...motion,at:null}]),/at/);
  assert.throws(()=>validateObjects([],null,[{...motion,animations:[{type:'float',rise:1,sway:1}]}]),/sway/);
});

test('往返、闭环和椭圆轨道按时间采样，朝向跟随前进方向',()=>{
  const sample=a=>motionFor({...body,animations:[a]});
  const center=p=>new Vector3(...body.at).applyMatrix4(p.matrix);
  const forward=p=>new Vector3(0,0,1).transformDirection(p.matrix);
  const route=sample({...path,face:true});
  near(center(route(2)),[5,3,1]);
  near(forward(route(2)),[1,0,0]);
  near(center(route(4)),[7,4,1]);
  near(forward(route(6)),[-1,0,0]);
  near(center(route(8)),body.at);
  const loop=sample({type:'path',duration:4,points:[[0,0,0],[4,0,0],[4,0,4],[0,0,4]]});
  near(center(loop(2)),[7,2,5]);
  near(center(loop(4)),body.at);
  const orbit=sample({type:'orbit',radius:2,radiusZ:1,speed:-1,face:true});
  near(center(orbit(0)),[5,2,1]);
  near(forward(orbit(0)),[0,0,-1]);
  near(center(orbit(Math.PI/2)),[3,2,0]);
});

test('扇翼先绕翼根旋转再跟随整组飞行，跨材质对齐且不累积误差',()=>{
  const group=new Group();
  const objects=[{...body,motion:'bat'},...[-1,1].map(sign=>({
    ...body,at:[3+sign,2,1],glow:true,motion:'bat',
    animations:[{type:'flap',pivot:[3+sign*.5,2,1],angle:sign*Math.PI/2,speed:Math.PI/4}]
  }))];
  validateObjects(objects,null,[motion]);
  const updates=buildObjects(group,objects,null,[],[motion]);
  assert.equal(updates.length,2);
  const tick=t=>updates.forEach(update=>update(t));
  const [torso,wings]=group.children.map(m=>m.geometry);
  const center=(g,start=0)=>{
    const {position}=g.attributes,v=new Vector3();
    for(let i=start;i<start+24;i++)v.add(new Vector3().fromBufferAttribute(position,i));
    return v.divideScalar(24);
  };
  tick(2);
  near(center(torso),[5,4,1]);
  near(center(wings),[4.5,4.5,1]);
  near(center(wings,24),[5.5,4.5,1]);
  const before=wings.attributes.position.array.slice();
  tick(203);tick(2);
  assert.deepEqual(wings.attributes.position.array,before);
  assert.ok(wings.boundingSphere.containsPoint(center(wings)));
});

test('旋转、摇摆和呼吸围绕指定中心组合，同时更新法线和亮度',()=>{
  const group=new Group();
  const animations=[{type:'rotate',axis:'z',pivot:[0,0,0]},
    {type:'sway',angle:Math.PI/2,axis:'y',pivot:[0,0,0]},
    {type:'pulse',amount:.5,brightness:.4,pivot:[0,0,0]}];
  const [update]=buildObjects(group,[{...body,animations}]);
  const {position,color,normal}=group.children[0].geometry.attributes;
  const v=new Vector3().fromBufferAttribute(position,0);
  update(Math.PI/2);
  near(new Vector3().fromBufferAttribute(position,0),[v.z*1.5,v.x*1.5,v.y*1.5]);
  near(new Vector3().fromBufferAttribute(normal,0),[0,1,0]);
  close(color.getX(0),1.4);
  update(0);
  close(color.getX(0),1);
});

test('新动画和旧 float 可共同打包，拼接子图的同名组独立生效',async()=>{
  const png=await readFile('public/examples/courtyard/court.png');
  const map={version:1,name:'示例',width:320,height:240,background:'bg.png',
    spawn:{x:60,y:60},walk:[[[0,0],[320,0],[320,240],[0,240]]],points:[],
    scene:{motions:[motion],objects:[{...body,motion:'bat',float:{rise:.1}}]}};
  const second=structuredClone(map);
  second.scene.motions[0].animations[0].duration=12;
  const data={...map,stitches:[{id:'east',x:320,y:0,map:second}]};
  const {map:copy}=unpackMap(packMap(data,{'bg.png':png}));
  assert.deepEqual(copy.scene,map.scene);
  assert.deepEqual(copy.stitches[0].map.scene,second.scene);
  second.scene.motions=[];
  assert.throws(()=>packMap(data,{'bg.png':png}),/motion/);
});

test('移动交互点的闪光、点击盒和地面站位共用动画，拼接偏移只加一次',()=>{
  const point={id:'ride',kind:'travel',label:'远行',x:1040,y:672,r:80};
  const site={...point,id:'east:ride',x:1360,y:776};
  const marker={point:'ride',motion:'bat',anchor:[3,3,1],box:[[2.8,1.5,.8],[3.2,2.5,1.2]]};
  const map={points:[point],scene:{motions:[motion],markers:[marker]}};
  const anchors=new Map(),sites=movingSites([{map,points:[site],x:320,y:104}],anchors);
  const ray=x=>new Ray(new Vector3(x,4,6),new Vector3(0,0,-1));
  sites.update(2);
  near(anchors.get(site.id),[9,5,3]);
  assert.equal(sites.pick(ray(9)),site);
  assert.equal(sites.pick(ray(7)),undefined);
  assert.equal(sites.pick(ray(9),1),undefined);
  assert.deepEqual(sites.targets.get(site),{x:1520,y:776});
  sites.update(0);
  near(anchors.get(site.id),[7,3,3]);
  assert.deepEqual(sites.targets.get(site),{x:1360,y:776});
  assert.equal(site.x,1360);
});

test('移动入口只能绑定同场景内的有效物件组，越过岸边时允许走到半径内',()=>{
  const map={version:1,name:'示例',width:320,height:240,background:'bg.png',
    spawn:{x:60,y:60},walk:[[[0,0],[200,0],[200,240],[0,240]]],
    points:[{id:'ride',kind:'travel',label:'远行',x:104,y:96,r:80}],
    scene:{motions:[motion],objects:[{...body,motion:'bat'}]}};
  const marker={point:'ride',motion:'bat',anchor:[3,3,1]};
  const check=markers=>validateMap({...map,scene:{...map.scene,markers}});
  check([marker]);
  assert.throws(()=>check([marker,marker]),/motion/);
  assert.throws(()=>check([{...marker,motion:'other'}]),/motion/);
  assert.throws(()=>check([{kind:'travel',motion:'bat',anchor:body.at}]),/motion/);
  const destination={x:270,y:60};
  assert.equal(findPath(map,map.spawn,destination),null);
  assert.deepEqual(findPath(map,map.spawn,destination,80),[{x:200,y:60}]);
  map.scene.objects=[];
  assert.throws(()=>check([marker]),/motion/);
});
