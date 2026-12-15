import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapSource,validateMap,packMap,unpackMap,mapImages } from '../shared/owmap.js';
import { elevation,streetHeight,studioHeight,heightAt } from '../shared/relief.js';
import { cameraRig } from '../src/city/depth/camera.js';
import { legacyScene } from '../src/city/depth/legacy.js';
const load=async path=>JSON.parse(await readFile('public/'+path+'/map.json','utf8'));
const courtyard=await load('examples/courtyard');
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b);

test('new authored court needs no named layout, includes its own textures, and round trips through the kit',async()=>{
  const files={};
  for(const path of mapImages(courtyard))files[path]=await readFile('public/examples/courtyard/'+path);
  assert.equal(Object.keys(files).length,3);
  const {map}=unpackMap(packMap(courtyard,files));
  assert.ok(!map.scene.parts&&!map.relief);
  assert.deepEqual(map.scene.objects,courtyard.scene.objects);
  const source=mapSource(map);
  assert.ok(Buffer.byteLength(source)<=65536);
  assert.deepEqual(validateMap(JSON.parse(source)),map);
  delete files['paving.png'];
  assert.throws(()=>packMap(courtyard,files),/paving/);
});

test('package denies unknown behavior, invalid settings, untrusted paths and broken arrival references',()=>{
  const bad=[
    {parts:['quay','quay']},{parts:['javascript:alert(1)']},{module:'remote.js'},
    {markers:[{point:'missing',anchor:[0,1,0]}]},{markers:[{kind:'boat',box:[[0,0,0],[0,1,1]]}]},
    {environment:{smoke:[[0,1]]}},{environment:{lens:'file.js'}},{hints:['unknown']},
    {camera:{target:'unknown'}},{camera:{lockYaw:1}},{camera:{pitch:0}},{camera:{transition:{from:2,to:2}}},
    {slopes:[{axis:'z',from:0,to:1,rise:1}]},{slopes:[{axis:'x',from:0,to:1,rise:999}]},
    {objects:[{kind:'box',at:[0,0,0],size:[1,2,3],src:'https://other.example/test.png'}]}
  ];
  for(const scene of bad)assert.throws(()=>validateMap({...courtyard,scene}));
  assert.throws(()=>validateMap({...courtyard,arrival:'absent'}),/arrival/);
  assert.throws(()=>validateMap({...courtyard,relief:{layout:'atelier',sites:[]}}),/relief/);
});

test('bundled ground data matches the ramps of the old packages on walking paths',async()=>{
  for(const [id,layout,original] of [['lantern','terrace',heightAt],['studio','atelier',studioHeight],['lamplight','lamplight',streetHeight]]){
    const map=validateMap(await load('city/'+id));
    assert.ok(map.scene&&!map.relief);
    const height=elevation(map.scene.slopes);
    const legacy=elevation(legacyScene({layout,sites:[]}).slopes);
    for(const p of [map.spawn,...map.points,...map.residents]){
      close(height(p.x,p.y),original(p.x,p.y));
      close(legacy(p.x,p.y),original(p.x,p.y));
    }
  }
});
test('camera comes entirely from package data, including the 13 degree street and ferry ramp',async()=>{
  const map=await load('city/lamplight');
  const rig=cameraRig(courtyard,map.scene.camera);
  assert.ok(rig.lockYaw);
  assert.equal(rig.homeYaw,0);
  function angle(y){return rig.frame({x:100,y},()=>0,1.6,1,0,false).pitch*180/Math.PI}
  close(angle(633),13);
  close(angle(955),42);
  close(angle((747.4+950.2)*.5),27.5);
  const changed=cameraRig(map,{pitch:15,yaw:9,lockYaw:false});
  assert.equal(changed.lockYaw,false);
  close(changed.frame(map.spawn,()=>0,1.6,1,0,false).pitch,Math.PI/12);
});
