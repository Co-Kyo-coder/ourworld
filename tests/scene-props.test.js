import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Raycaster, Vector3, CustomBlending } from 'three';
import { PARTS, validateScene } from '../shared/scene.js';
import { assemble } from '../src/city/depth/props.js';

function make(spec,points=[],height=()=>0) {
  validateScene(spec);
  const group=new Group();
  const result=assemble(group,{width:1600,height:960,points},{},spec,height);
  return {group,...result};
}

test('a blank scene has no scenery and every declared part can be assembled independently',()=>{
  assert.equal(make({}).group.children.length,0);
  for(const part of PARTS){
    const {group}=make({parts:[part]});
    assert.ok(group.children.length,part);
    for(const mesh of group.children){
      mesh.geometry.computeBoundingBox();
      assert.ok(mesh.geometry.boundingBox.min.toArray().every(Number.isFinite),part);
    }
  }
});

test('gallery and board frames follow the interaction point and terrain in any scene',()=>{
  const point={x:800,y:620,id:'art',display:{x:200,y:120,w:100,h:120}};
  for(const frames of ['simple','easel','stand','wall']){
    const a={...point,kind:'board'}, b={...point,id:'postcard',kind:'gallery',x:880,y:672};
    const spec={frames};
    const items=make(spec,[a,b]);
    assert.equal(items.frames.size,2);
    assert.equal(items.anchors.size,2);
    for(const p of [a,b]){
      const {panel,original}=items.frames.get(p.id);
      assert.equal(panel.userData.site,p);
      assert.equal(panel.material.map,original);
      assert.deepEqual(original.repeat.toArray(),[1/16,1/8]);
      const moved=make(spec,[{...p,x:p.x+160,y:p.y+52}],()=>1);
      const delta=moved.frames.get(p.id).panel.position.clone().sub(panel.position);
      assert.ok(delta.distanceTo({x:2,y:1,z:1})<1e-6);
      const shift=moved.anchors.get(p.id).clone().sub(items.anchors.get(p.id));
      assert.ok(shift.distanceTo(delta)<1e-6);
    }
  }
});

test('自定义槽位直接对齐场景物件，保留点击和描边，省略预制画框',()=>{
  const slot={at:[2,1.2,-3],size:[2,1],yaw:.5,pitch:.2,roll:-.1};
  const p={id:'art',kind:'gallery',x:800,y:620,slot};
  const {group,frames,anchors,frameObjects}=make({frames:'easel'},[p],()=>4);
  const {panel,original}=frames.get(p.id);
  assert.deepEqual(group.children,[panel]);
  assert.equal(panel.material.map,original);
  assert.ok(original.isDataTexture);
  assert.deepEqual(panel.position.toArray(),slot.at);
  assert.deepEqual([panel.geometry.parameters.width,panel.geometry.parameters.height],slot.size);
  assert.equal(panel.material.blending,CustomBlending);
  group.updateMatrixWorld(true);
  assert.ok(panel.worldToLocal(anchors.get(p.id)).distanceTo(new Vector3(.72,.35,.04))<1e-6);
  const ray=new Raycaster(panel.localToWorld(new Vector3(0,0,2)),
    new Vector3(0,0,-1).transformDirection(panel.matrixWorld));
  assert.equal(ray.intersectObjects(frameObjects)[0].object.userData.site,p);
});

test('描边覆盖画架和边框，合批后点击任一画框仍能找到自己的展位',()=>{
  const display={x:0,y:0,w:96,h:96};
  const points=[
    {id:'play',kind:'board',x:560,y:620,display},
    {id:'view',kind:'gallery',x:1040,y:620,display}
  ];
  for(const style of ['stand','simple','wall','easel']){
    const parts=style==='easel'?['streetFurniture']:['lanterns'];
    const {group,frameObjects,frames}=make({frames:style,parts},points);
    group.updateMatrixWorld(true);
    assert.ok(frameObjects.every(o=>o.material.blending===CustomBlending));
    assert.ok(group.children.some(o=>o.material.blending!==CustomBlending));
    for(const p of points){
      const {panel}=frames.get(p.id);
      const width=panel.geometry.parameters.width;
      const x=style==='easel'?width*.515:width*.5+.05;
      const origin=panel.localToWorld(new Vector3(x,0,2));
      const ray=new Raycaster(origin,new Vector3(0,0,-1).transformDirection(panel.matrixWorld));
      const hit=ray.intersectObjects(frameObjects,false)[0];
      assert.ok(hit,style);
      assert.notEqual(hit.object,panel);
      assert.equal(hit.object.userData.pick(hit),p,style);
    }
  }
});

test('shops are individual sites, support position and yaw, and share material batches',()=>{
  const shop={x:0,y:0,z:0,w:4.8,d:4,floors:2,shop:0,seed:17,yaw:0};
  for(const invalid of [-1,10,'1',.5,null]){
    assert.throws(()=>validateScene({sites:[{...shop,shop:invalid}]}));
  }
  const origin=make({sites:[shop]}).group;
  const moved={...shop,x:6,y:1,z:-2,yaw:Math.PI/2};
  const rotated=make({sites:[moved]}).group;
  assert.equal(rotated.children.length,origin.children.length);
  for(const [i,m] of origin.children.entries()){
    const a=m.geometry.getAttribute('position');
    const b=rotated.children[i].geometry.getAttribute('position');
    assert.equal(a.count,b.count);
    for(let j=0;j<a.count;j++){
      assert.ok(Math.abs(b.getX(j)-(6+a.getZ(j)))<1e-5);
      assert.ok(Math.abs(b.getY(j)-(1+a.getY(j)))<1e-5);
      assert.ok(Math.abs(b.getZ(j)-(-2-a.getX(j)))<1e-5);
    }
  }
  const pair=make({sites:[shop,{...moved,shop:9}]}).group;
  assert.equal(pair.children.length,origin.children.length);
});
