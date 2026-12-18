import { buildFixtures } from '../fixtures.js';
import { highlightSurfaces } from './highlight.js';
import * as T from 'three';
import { X,Z,elevation } from '../../../shared/relief.js';
import { animatePlayer } from '../../avatars.js';
import { canWalk } from '../../../shared/owmap.js';
import { assemble } from './props.js';
import { buildObjects } from './shapes.js';
import { movingSites } from './moving-sites.js';
import { createLightPool, lightSources } from './lights.js';
import { cameraRig } from './camera.js';
import { winterAir } from './winter-air.js';
import { addEdgeLighting, lightActor } from './actor-lighting.js';
import { river } from './river.js';
import { createLens } from './lens.js';

const V=T.Vector3;
// Build each section in its own local coordinates and translate the group.
// Geometry, lights, picking and elevation all share the same world offset.
function assembleFloor(stage,parts,motions){
  const result={frames:new Map(),anchors:new Map(),frameObjects:[],lamps:[],sources:[],markers:[]};
  for(const part of parts){
    const local=part.map,spec=local.scene;
    const pos=new V(part.x/80,0,part.y/52);
    const group=new T.Group();
    group.position.copy(pos);
    stage.add(group);
    const sites=new Map(local.points.map((p,i)=>[p,part.points[i]]));
    const layout=assemble(group,local,part.assets.get(local.background),spec,part.height);
    for(const disc of group.userData.discs??[]){
      (stage.userData.discs??=[]).push({...disc,center:disc.center.clone().add(pos)});
    }
    buildObjects(group,spec.objects,part.assets,motions,spec.motions);
    for(const [p,site] of sites){
      if(layout.frames.has(p.id))result.frames.set(site.id,layout.frames.get(p.id));
      if(layout.anchors.has(p.id))result.anchors.set(site.id,layout.anchors.get(p.id).add(pos));
    }
    for(const o of layout.frameObjects){
      const {site,pick}=o.userData;
      if(site)o.userData.site=sites.get(site);
      if(pick)o.userData.pick=hit=>sites.get(pick(hit));
      result.frameObjects.push(o);
    }
    for(const lamp of layout.lamps)result.lamps.push({...lamp,pos:lamp.pos.clone().add(pos)});
    result.sources.push(...lightSources(spec,layout.sources,pos));
    const offset=([x,y,z])=>[x+pos.x,y,z+pos.z];
    for(const m of spec.markers??[]){
      if(m.motion)continue;
      const point=part.points[local.points.findIndex(p=>m.point?p.id===m.point:p.kind===m.kind)];
      if(point)result.markers.push({point:point.id,box:m.box?.map(offset),anchor:m.anchor&&offset(m.anchor)});
    }
  }
  return result;
}
function glowTexture(){
  const c=document.createElement('canvas');c.width=c.height=64;
  const g=c.getContext('2d'),a=g.createRadialGradient(32,32,0,32,32,32);
  for(const [k,v] of [[0,1],[.1,.66],[.32,.26],[.65,.054],[1,0]])a.addColorStop(k,'rgba(255,255,255,'+v+')');
  g.fillStyle=a;g.fillRect(0,0,64,64);
  return new T.CanvasTexture(c);
}

export class Stage {
  constructor(owner,spec){
    this.owner=owner;
    const {map,renderer,assets}=owner;
    const env=spec.environment??{};
    this.edgeLighting=env.lens==='crisp';
    this.actorScale=spec.actorScale??1;
    this.hints=spec.hints && new Set(spec.hints);
    const parts=map.parts??[{map,assets,x:0,y:0,points:map.points}];
    const slopes=parts.flatMap(p=>p.map.scene.slopes??[]);
    for(const p of parts)p.height=elevation(p.map.scene.slopes);
    this.height=parts.length===1&&!parts[0].x&&!parts[0].y?parts[0].height:(x,y)=>{
      const part=parts.find(p=>canWalk(p.map,x-p.x,y-p.y))??parts[0];
      return part.height(x-part.x,y-part.y);
    };
    this.maxRise=slopes.reduce((total,s)=>total+Math.max(0,s.rise),0);
    this.minRise=slopes.reduce((total,s)=>total+Math.min(0,s.rise),0);
    const scene=this.scene=new T.Scene();
    scene.background=new T.Color(env.sky??0x93adbf);
    scene.fog=new T.Fog(env.fog??0x7898b3,13,57);
    this.fogRange=env.fogRange??[2,33];
    const stage=new T.Group();
    scene.add(stage);
    this.rig=cameraRig(map,spec.camera);
    this.camera=new T.PerspectiveCamera(this.rig.fov,1,.22,340);
    this.homeYaw=this.rig.homeYaw;
    this.lockYaw=this.rig.lockYaw;
    this.focus=new V();this.yaw=this.goalYaw=this.homeYaw;this.distance=0;this.tilt=0;
    this.ray=new T.Raycaster();
    this.lens=createLens(renderer,{winter:this.edgeLighting});
    const sun=this.moon=new T.DirectionalLight(env.sun??0xcde6ff,env.sunPower??1.87);
    sun.position.set(...(env.sunAt??[-10,17,-9]));
    sun.target.position.set(...(env.sunTarget??[0,0,0]));
    sun.castShadow=true;
    sun.shadow.mapSize.set(1536,1536);
    const half=env.shadowSize??14;
    Object.assign(sun.shadow.camera,{left:-half,right:half,top:half,bottom:-half,near:.5,far:Math.max(48,half*2+9)});
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias=-.00034;sun.shadow.normalBias=.028;
    sun.shadow.autoUpdate=false;sun.shadow.needsUpdate=true;
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=T.PCFSoftShadowMap;
    scene.add(sun,sun.target,new T.HemisphereLight(0xb9d6ff,0x998ba5,env.ambient??1.12));
    this.motions=[];
    const layout=map.parts?assembleFloor(stage,parts,this.motions):assemble(stage,map,assets.get(map.background),spec,this.height);
    if(!map.parts)buildObjects(stage,spec.objects,assets,this.motions,spec.motions);
    if(env.snow||env.smoke?.length||env.mist?.length)this.weather=winterAir(scene,env);
    this.river=river(stage,env);
    const {frames,anchors,lamps}=layout;
    this.frames=frames;this.frameObjects=layout.frameObjects;this.anchors=anchors;
    this.destinations=[];
    for(const {kind,point,anchor,box,motion} of layout.markers??spec.markers??[]){
      if(motion)continue;
      const site=map.points.find(p=>point?p.id===point:p.kind===kind);
      if(!site)continue;
      if(box){
        const bounds=new T.Box3(new V(...box[0]),new V(...box[1]));
        this.destinations.push({site,box:bounds});
        anchors.set(site.id,bounds.getCenter(new V()).lerp(bounds.max,.25));
      }
      if(anchor && (!box || point))anchors.set(site.id,new V(...anchor));
    }
    this.highlight=highlightSurfaces(stage,this.destinations);
    this.fixtures=buildFixtures(stage,map,this.height);
    for(const [site,box] of this.fixtures?.hits??[]){
      this.destinations.push({site,box});
      anchors.set(site.id,box.getCenter(new V()).lerp(box.max,.45));
    }
    this.moving=movingSites(parts,anchors);
    this.moving.update(owner.effectsTime);
    this.geometry=stage;
    const glow=glowTexture();
    this.halos=lamps.map(({pos,size})=>{
      const obj=new T.Sprite(new T.SpriteMaterial({map:glow,depthWrite:false,color:0xff9e41,
        transparent:true,blending:T.AdditiveBlending}));
      obj.position.copy(pos);obj.position.z+=.28*size;
      obj.scale.setScalar((env.halo??2.38)*size);
      scene.add(obj);
      return obj;
    });
    this.lighting=createLightPool(scene,map.parts?layout.sources:lightSources(spec,layout.sources));
    const cloud=new T.BufferGeometry();
    const drops=Array.from({length:115},(_,i)=>[Math.sin(i*67.3)*11,Math.sin(i*53.7)+1.7,Math.cos(i*7.433)*5]);
    cloud.setAttribute('position',new T.Float32BufferAttribute(drops.flat(),3));
    this.motes=new T.Points(cloud,new T.PointsMaterial({size:.047,transparent:true,depthWrite:false,color:0xffc572,opacity:.75}));
    this.motes.visible=!!env.motes;
    scene.add(this.motes);
    this.align(true);
    this.lighting.update(owner.effectsTime,this.focus);
  }
  align(snap,dt=0){
    const {me,w,h,map,zoom,overview}=this.owner;
    const target=me||map.spawn;
    const f=snap?1:1-Math.exp(-dt*7.5);
    const aspect=w/h;
    this.yaw+=((overview?0:this.goalYaw)-this.yaw)*f;
    const frame=this.rig.frame(target,this.height,aspect,zoom,this.tilt,overview);
    // Leave room for the cabinet on portrait phones. The model stays in
    // world units and still disappears behind scenery and outside the view.
    if(this.owner.gameFrame&&!overview)frame.distance*=T.MathUtils.clamp(.68/aspect,1,1.65);
    this.focus.lerp(frame.aim,f);
    this.distance+=(frame.distance-this.distance)*f;
    this.pitch=snap?frame.pitch:this.pitch+(frame.pitch-this.pitch)*f;
    const pitch=this.pitch;
    this.scene.fog.near=this.distance-this.fogRange[0];
    this.scene.fog.far=this.distance+this.fogRange[1];
    const r=this.distance*Math.cos(pitch), c=this.camera;
    c.position.set(Math.sin(this.yaw)*r,this.distance*Math.sin(pitch),Math.cos(this.yaw)*r).add(this.focus);
    c.far=Math.max(340,this.distance+150);c.aspect=aspect;c.lookAt(this.focus);c.updateProjectionMatrix();c.updateMatrixWorld();
  }
  project(v){
    const {w,h}=this.owner;
    const n=v.clone().project(this.camera);
    return {x:Math.round((.5+.5*n.x)*w),y:Math.round((.5-.5*n.y)*h),behind:n.z>1||n.z< -1};
  }
  place(el,x,y,lift=0,point=null){
    const pos=this.anchors.get(point?.id)||new V(X(x),this.height(x,y)+lift,Z(y));
    const p=this.project(pos);
    el.style.left=p.x+'px';el.style.top=p.y+'px';
    return p;
  }
  pick(x,y){
    this.ray.setFromCamera({x:2*x/this.owner.w-1,y:1-2*y/this.owner.h},this.camera);
    const {ray}=this.ray;
    const hit=this.ray.intersectObjects(this.frameObjects,false)[0];
    const moving=this.moving.pick(ray,hit?.distance);
    if(moving)return {site:moving};
    if(hit){
      const {site,pick}=hit.object.userData;
      return {site:site??pick(hit)};
    }
    for(const {site,box} of this.destinations)if(ray.intersectsBox(box))return {site};
    const p=new V();
    if(ray.direction.y>=0)return null;
    // Intersect walkable surfaces first. The stairs and the approach to the
    // bridge need a different inverse projection from the level square.
    const start=Math.max(0,(ray.origin.y-this.maxRise-.06)/-ray.direction.y);
    const end=Math.min((ray.origin.y-this.minRise+.06)/-ray.direction.y,this.camera.far);
    for(let d=start; d<end; d+=.027){
      ray.at(d,p);
      const x=p.x*80+800,y=p.z*52+620;
      if(Math.abs(p.y-this.height(x,y))<.027&&canWalk(this.owner.map,x,y))return {x,y};
    }
    ray.at(-ray.origin.y/ray.direction.y,p);
    return {x:p.x*80+800,y:p.z*52+620};
  }
  picture(id,texture,show){
    const f=this.frames.get(id);
    if(!f)return;
    f.panel.material.map=show?texture:f.original;
  }
  attach(p){
    const {sprite,foot,shadow}=p;
    if(this.edgeLighting)addEdgeLighting(sprite);
    this.scene.add(sprite,foot,shadow);
    sprite.material.depthTest=sprite.material.depthWrite=true;
    const outline=sprite.children[0];
    outline.visible=p.id===this.owner.self;
    // Keep the current animation readable through eaves while retaining
    // depth occlusion for everybody else and the unoccluded sprite.
    outline.material.onBeforeCompile=()=>{};
    outline.material.color.setHex(0xffefdc);
    outline.material.opacity=.65;
    sprite.renderOrder=2;
    for(const m of [foot,shadow]){
      m.material.depthTest=true;m.renderOrder=1;
    }
    foot.rotation.x=-Math.PI/2;
    shadow.material.side=T.DoubleSide;
  }
  actor(p,dt,t){
    const {sprite,foot,shadow}=p;
    const size=1.41*this.owner.map.scale*this.actorScale;
    if(p!==this.owner.me){
      const dx=p.tx-p.x,dy=p.ty-p.y;
      p.moving=Math.hypot(dx,dy)>.6;
      const a=1-Math.exp(-dt*17);
      p.x+=dx*a;p.y+=dy*a;
    }
    const x=X(p.x),z=Z(p.y),rise=this.height(p.x,p.y)+.046;
    sprite.scale.setScalar(size);
    sprite.position.set(x,rise,z);
    if(this.edgeLighting)lightActor(p,this.lighting.bounce,this.yaw);
    else{
      const shade=new T.Color(.80,.85,.99);
      for(const {light,actorGain} of this.lighting.bounce) {
        const d=sprite.position.distanceToSquared(light.position);
        if(d<15)shade.add(light.color.clone().multiplyScalar(.77*actorGain/(d+1)));
      }
      sprite.material.color.copy(shade);
    }
    foot.position.set(x,rise+.015,z);
    foot.scale.set(size*.67,size*.47,1);
    // The contact plane follows the local slope of the terrain.
    const gradientX=this.height(p.x+40,p.y)-this.height(p.x-40,p.y);
    const gradientZ=this.height(p.x,p.y+26)-this.height(p.x,p.y-26);
    const a=size*.43,b=size*.45,base=.5-sprite.center.y;
    shadow.matrix.set(size,a,0,x+base*a,
      gradientX*size,a*gradientX+b*gradientZ,1,rise+.003+base*(a*gradientX+b*gradientZ),
      0,b,0,z+base*b,0,0,0,1);
    shadow.matrixWorldNeedsUpdate=true;shadow.material.side=T.DoubleSide;
    animatePlayer(p,t,dt,this.yaw);
    if(p.label)this.place(p.label,p.x,p.y,size/Math.cos(this.pitch)+.02);
  }
  draw(t,dt){
    for(const update of this.motions)update(t);
    this.fixtures?.update(t);
    const pulse=.5+.5*Math.sin(t*2.6);
    if(this.highlight)this.highlight.opacity=.035+.13*pulse;
    for(const {panel} of this.frames.values()){
      panel.material.color.setRGB(1+.19*pulse,.97+.14*pulse,.91+.08*pulse);
    }
    this.weather?.update(t,this.camera,this.focus,this.owner.h,this.owner.overview);
    this.lighting.update(t,this.focus);
    for(const p of this.owner.players.values())this.actor(p,dt,t);
    for(const [i,s] of this.halos.entries())s.material.opacity=.89+.10*Math.sin(t*3.7+i*2.18);
    if(this.river)this.river.time.value=t;
    this.motes.position.set(Math.sin(t*.32)*1.55,Math.cos(t*.5)*.45,Math.cos(t*.26)*.98);
    this.lens.draw(this.scene,this.camera,t,this.distance,this.owner.overview);
  }
  dispose(){
    this.lens.dispose();this.river?.dispose();
    this.moon.shadow.dispose();
    const resources=new Set();
    this.scene.traverse(o=>{
      if(o.isInstancedMesh)resources.add(o);
      if(o.isMesh||o.isPoints)resources.add(o.geometry);
      if(o.material){
        resources.add(o.material);
        for(const v of Object.values(o.material))if(v?.isTexture)resources.add(v);
      }
    });
    for(const f of this.frames.values())resources.add(f.original);
    resources.forEach(o=>o.dispose());
    this.scene.clear();
  }
}
