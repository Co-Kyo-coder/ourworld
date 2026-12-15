import { outline } from './depth/lens.js';
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { X,Z } from '../../shared/relief.js';
import { buildObjects } from './depth/shapes.js';

// These pieces use the same primitive builder as hand-authored scene objects.
const wood='#934c30', dark='#3b3036', trim='#f3bc61', cream='#fff0c4', red='#bb4737', teal='#25616a';
function model(name) {
  const parts=[];
  function box(x,y,z,w,h,d,color,roll=0,kind='box') {
    parts.push({kind,at:[x,y,z],size:[w,h,d],color,roll,glow:true});
  }
  const disk=(y,r,h,color)=>box(0,y,0,2*r,h,2*r,color,0,'cylinder');
  if(name==='easel'){
    for (const s of [-1,1]) box(s*.38,.837,0,.105,1.68,.13,wood,s*.17);
    box(0,1.09,0,1.47,1.14,.16,dark);
    box(0,1.1,.09,1.32,1,.06,trim);
    box(0,1.1,.13,1.22,.9,.05,cream);
    box(-.29,1.31,.17,.2,.2,.04,red);
    for(let i=0;i<9;i++) {
      const h=[1,2,3,2,3,4,5,4,3][i]*.103;
      box((i-4)*.122,.69+h/2,.17,.123,h,.04,i<4?'#529693':teal);
    }
    box(0,.51,.12,1.65,.1,.4,wood);
    for (const [i,c] of [red,trim,teal].entries()) box(.16+i*.18,.61,.22,.145,.12,.1,c);
  } else if(name==='helipad'){
    disk(.06,1.23,.12,dark);disk(.134,1.18,.04,trim);disk(.16,1.09,.03,teal);
    disk(.18,.89,.025,cream);disk(.20,.81,.025,teal);
    for(const s of [-1,1]){
      box(s*.34,.23,0,.16,.04,1.13,cream);
      for(const z of [-.69,.69]){
        box(s*.89,.22,z,.12,.24,.12,dark);
        box(s*.89,.38,z,.14,.13,.14,'#ff8956');
      }
    }
    box(0,.23,0,.54,.04,.17,cream);
  } else if(name==='station'){
    box(0,.09,0,2,.18,.9,dark);
    for(const s of [-1,1]){
      box(s*.78,.94,0,.12,1.8,.14,wood);
      box(s*.78,.4,0,.18,.5,.18,trim);
    }
    box(0,.53,0,1.53,.12,.5,wood);
    box(0,.74,-.19,1.53,.21,.09,wood);
    box(0,1.81,0,2.14,.11,1.08,trim);
    box(0,2,0,2.26,.32,1.18,teal,0,'roof');
    box(0,1.42,.12,1.08,.65,.13,dark);
    box(0,1.42,.2,.86,.55,.09,red);
    for(const s of [-1,1]){
      box(s*.19,1.49,.26,.31,.21,.06,cream);
      box(s*.25,1.26,.26,.1,.08,.06,trim);
      box(s*.21,1.08,.25,.14,.14,.06,dark);
    }
  } else if(name==='ferry'){
    box(0,.09,0,2.35,.16,.9,teal);
    box(0,.23,0,1.73,.22,.62,dark);
    box(0,.39,0,2.04,.14,.76,red);
    box(0,.49,0,2.16,.08,.78,trim);
    box(-.1,.8,0,1.29,.57,.64,cream);
    for (let i=0;i<4;i++) box(i*.29-.53,.83,0,.214,.31,.66,teal);
    box(-.11,1.12,0,1.52,.11,.78,red);
    box(-.38,1.33,0,.28,.35,.29,dark);
    box(-.38,1.5,0,.33,.1,.32,trim);
    box(.39,1.41,0,.06,.56,.06,wood);
    box(.57,1.6,0,.34,.19,.06,red);
  } else if(name==='gate'){
    box(0,.1,0,1.98,.2,.85,dark);
    for(const s of [-1,1]){
      box(s*.72,1,0,.2,2,.2,red);
      box(s*.72,.35,0,.33,.5,.35,wood);
      box(s*.72,.6,0,.37,.09,.39,trim);
      box(s*.51,1.51,.04,.12,.38,.12,trim);
    }
    box(0,1.85,0,2.03,.14,.39,trim);
    box(0,2.06,0,2.24,.32,.66,teal,0,'roof');
    box(0,1.06,0,.4,.4,.12,'#87ffec',Math.PI/4);
    box(0,1.06,.08,.23,.23,.06,teal,Math.PI/4);
  }
  const group=new T.Group();
  buildObjects(group,parts);
  const mesh=group.children[0];
  mesh.material.dispose();
  return mesh.geometry;
}

// Combine every placed entrance into one draw call, including in orthographic maps.
export function buildFixtures(scene,map,height) {
  const flat=!height, shapes=[], hits=new Map(), cache=new Map();
  for(const p of map.points) {
    if(!p.fixture)continue;
    if(!cache.has(p.fixture))cache.set(p.fixture,model(p.fixture));
    const g=cache.get(p.fixture).clone();
    const offset=p.fixture==='helipad'?1.2:.86;
    if(flat){
      const scale=62*map.scale;
      g.rotateY(-.18);
      g.rotateX(p.fixture==='helipad'?.76:.26);
      g.scale(scale,scale,Math.min(scale,40));
      g.translate(p.x,-p.y+scale*.56,0);
    } else {
      const z=Z(p.y)-offset;
      g.translate(X(p.x),height(p.x,p.y-offset*52),z);
    }
    const {color,normal}=g.attributes;
    for(let i=0;i<color.count;i++){
      const k=.72+.27*normal.getY(i)+.13*normal.getZ(i)-.12*normal.getX(i);
      color.setXYZ(i,color.getX(i)*k,color.getY(i)*k,color.getZ(i)*k);
    }
    g.computeBoundingBox();
    hits.set(p,g.boundingBox);
    shapes.push(g);
  }
  if(!shapes.length)return;
  const material=new T.MeshBasicMaterial({vertexColors:true,transparent:flat});
  const mesh=new T.Mesh(mergeGeometries(shapes),outline(material));
  if(flat)mesh.renderOrder=6;
  scene.add(mesh);
  for(const g of [...cache.values(),...shapes])g.dispose();
  return {mesh,hits,update(t){
    const pulse=.5+.5*Math.sin(t*2.6);
    material.color.setRGB(1+.48*pulse,1+.3*pulse,1+.1*pulse);
  }};
}
