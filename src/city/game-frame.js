import * as T from 'three';
import { placeFrame } from './depth/frame-placement.js';
import { X,Z } from '../../shared/relief.js';
import { buildObjects } from './depth/shapes.js';
import { renderArt } from './pixel-editor.js';
import { t } from '../i18n.js';

// Local origin is the centre of the glass. The original feet end at -7.5.
// The housing, side vents, rear access hatch, feet and bumpers are solid meshes.
function monitor(){
  const parts=[];
  const box=(x,y,z,w,h,d,color,glow=false)=>parts.push({kind:'box',at:[x,y,z],size:[w,h,d],color,glow});
  const rubber='#162238',steel='#48566e',rim='#8594a1',bronze='#bd7137',gold='#f6b84f';
  box(0,0,-1.23,18.2,11.9,2.1,steel);
  box(0,0,-2.51,16.6,10.7,.72,rubber);
  box(0,0,-2.95,12,8,.42,steel);
  box(0,0,-3.18,6,3,.12,rubber);
  box(0,0,-.22,17,11,.36,rubber);
  for(const s of [-1,1]){
    box(0,s*5.76,-1,17.9,.32,2.3,rim);
    box(0,s*5.37,-.07,17.5,.25,.34,steel);
    box(0,s*5.09,0,16.35,.14,.18,bronze);
    box(s*8.1,0,0,.14,10.32,.18,bronze);
    box(s*8.58,0,-.11,.71,10.6,.49,rubber);
    box(s*9.12,0,-1.25,.26,8,1.95,rubber);
    for(let i=-6;i<=6;i++){
      box(s*9.29,i*.55,-1.24,.12,.25,1.61,steel);
      box(s*8.56,i*.39,.16,.38,.12,.07,rim);
      box(s*4.42,i*.48,-3.19,2.12,.19,.14,rubber);
    }
    for(const end of [-1,1]){
      box(s*8.66,end*5.37,-1,1.36,1.46,2.88,bronze);
      box(s*8.66,end*5.45,.48,1.08,1.04,.12,gold);
      box(s*8.66,end*5.45,.58,.38,.38,.15,steel);
      box(s*9.36,end*5.37,-1,.14,.87,2.56,gold);
    }
    const x=s*5.7;
    box(x,-6.49,-1.04,1.12,1.5,1.26,steel);
    box(x,-6.43,-.38,.69,1,.16,bronze);
    box(x,-7.05,-1,2.6,.52,4.8,steel);
    box(x,-7.39,-1,2.94,.22,5.1,rubber);
    box(x,-7.04,1.44,2.32,.24,.12,gold);
  }
  for(let i=0;i<3;i++)box(6.12+i*.47,-5.43,.17,.31,.15,.11,i?'#ffbb4a':'#67ffbe',true);
  return parts;
}

function screen(model,canvas,width,x,pixel){
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;
  texture.magFilter=pixel?T.NearestFilter:T.LinearFilter;
  texture.minFilter=pixel?T.LinearFilter:T.LinearMipmapLinearFilter;
  texture.generateMipmaps=!pixel;
  const material=new T.MeshBasicMaterial({map:texture});
  // Reserve a narrow alpha band in the opaque scene buffer. The lens can
  // distinguish a lit display from a lamp without blurring text or artwork.
  material.blending=T.CustomBlending;
  material.blendSrc=T.OneFactor;material.blendDst=T.ZeroFactor;
  material.blendSrcAlpha=T.ConstantAlphaFactor;material.blendDstAlpha=T.ZeroFactor;
  material.blendAlpha=.94;
  const mesh=new T.Mesh(new T.PlaneGeometry(width,10),material);
  mesh.position.set(x,0,.025);
  model.add(mesh);
  return texture;
}

function panel(ctx,phase,caption,hint,seconds){
  ctx.fillStyle='#11253a';ctx.fillRect(0,0,384,640);
  ctx.fillStyle='#24425a';ctx.fillRect(0,0,384,106);
  ctx.fillStyle='#efb556';ctx.fillRect(0,104,384,6);
  ctx.fillStyle='#325069';ctx.fillRect(32,380,320,5);
  ctx.textAlign='center';ctx.textBaseline='middle';
  function text(value,y,size,color){
    ctx.fillStyle=color;
    ctx.font='bold '+size+'px QiuYe, sans-serif';
    ctx.fillText(value,192,y,338);
  }
  text(phase,54,56,'#fbe4ad');
  text(Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'),195,110,seconds<=5?'#ff8260':'#ffcd68');
  text(caption,316,68,'#fff8e6');
  const lines=hint.split(' · ',2);
  lines.forEach((line,i)=>text(line,502+(i-(lines.length-1)/2)*80,50,'#83e5cc'));
}

// Only an active table (or explicit creator preview) builds these props.
// Each authored scene on this floor can show the same match at its own site.
export function gameFrame(scene,drop){
  const {map}=scene;
  const frames=[];
  for(const part of map.parts??[{map,x:0,y:0}]){
    const item=part.map.scene?.objects?.find(o=>o.kind==='gameFrame');
    if(item)frames.push(display(scene,false,{item,part}));
  }
  if(!frames.length)return display(scene,drop);
  if(frames.length===1)return frames[0];
  return {
    map,model:frames[0].model,
    step:dt=>frames.forEach(f=>f.step(dt)),
    update:(...args)=>frames.forEach(f=>f.update(...args)),
    time:value=>frames.forEach(f=>f.time(value)),
    hit:(x,y)=>frames.some(f=>f.hit(x,y)),
    dispose:()=>frames.forEach(f=>f.dispose()),
    get point(){
      if(!frames[0].point)return null;
      const p=scene.me??map.spawn;
      const distance=f=>Math.hypot(f.point.x-p.x,f.point.y-p.y);
      return frames.reduce((a,b)=>distance(a)<=distance(b)?a:b).point;
    }
  };
}

function display(scene,drop,placement){
  const {map,depth,assets}=scene;
  const spec=placement?.item??map.gameFrame??{};
  const world=depth?.scene??scene.scene;
  const stand=new T.Group(),model=new T.Group();
  const scale=placement?spec.size[1]/4.3:(spec.scale??1)*map.scale;
  const unit=scale*(depth?.actorScale??1)*(depth ? .43 : 26);
  const x=spec.x??map.spawn.x,y=spec.y??Math.max(0,map.spawn.y-96*map.scale);
  const ground=placement?0:depth?depth.height(x,y):-y;
  if(!placement){
    // Legacy map-space cabinets retain their original drop and bounce.
    stand.position.set(depth?X(x):x,ground,depth?Z(y):0);
    stand.rotation.set(depth?0:.23,spec.yaw??-.22,0);
    stand.scale.set(unit,unit,depth?unit:Math.min(unit,9));
    model.position.y=7.5;
  }
  stand.add(model);
  buildObjects(model,spec.objects??monitor(),assets);
  const paper=document.createElement('canvas'),info=document.createElement('canvas');
  info.width=384;info.height=640;
  const art=screen(model,paper,10,-3,true),status=screen(model,info,6,5,false);
  if(!depth){
    // Flat sprites are painter-sorted by foot height. Keep the cabinet in
    // that order, with its own depth buffer and light for its solid faces.
    stand.add(new T.HemisphereLight(0xfff7ed,0xc9cce3,1.6));
    const sun=new T.DirectionalLight(0xffe4b6,2);
    sun.position.set(-4,10,8);sun.target=model;
    stand.add(sun);
    for(const mesh of model.children){
      mesh.material.transparent=true;
      mesh.renderOrder=10+y;
    }
  }
  world.add(stand);
  const point={kind:'board',matchScreen:true,label:t('你画我猜'),x:map.spawn.x,y:map.spawn.y,r:210*scale};
  if(spec.x!=null)Object.assign(point,{x,y});
  const place=placement&&placeFrame(stand,model,point,placement,!depth);
  if(place){
    place(scene.effectsTime??0);
    if(depth)depth.moon.shadow.needsUpdate=true;
  }
  const ray=new T.Raycaster();
  function hit(px,py){
    if(!landed||point.removed)return false;
    model.updateWorldMatrix(true,true);
    ray.setFromCamera({x:2*px/scene.w-1,y:1-2*py/scene.h},depth?.camera??scene.camera);
    return ray.intersectObject(model,true).length>0;
  }
  let last,phase,caption,hint,seconds;
  function update(pixels,nextPhase,nextCaption,nextHint){
    if(pixels!==last){
      renderArt(paper,pixels);
      art.needsUpdate=true;
      last=pixels;
    }
    if(phase===nextPhase&&caption===nextCaption&&hint===nextHint)return;
    phase=nextPhase;caption=nextCaption;hint=nextHint;
    seconds=undefined;
  }
  function time(value){
    if(value===seconds||!phase)return;
    seconds=value;
    panel(info.getContext('2d'),phase,caption,hint,seconds);
    status.needsUpdate=true;
    point.title=[phase,caption,value+t(' 秒'),hint].join(' · ');
  }
  const falling=drop&&!scene.reduce?.matches;
  let elapsed=falling?0:2,landed=!!placement;
  function step(dt){
    if(place)return place(scene.effectsTime??0);
    if(landed)return;
    const previous=elapsed;
    elapsed+=dt;
    const t=elapsed;
    const lift=t<.67?34*(1-(t/.67)**2):t<.89?70*(t-.67)*(.89-t):t<1?52*(t-.89)*(1-t):0;
    stand.position.y=ground+lift*unit;
    if(previous<.67&&t>=.67)impact();
    model.rotation.z=t<.67?(.67-t)*.105:t<1?Math.sin((t-.67)*38)*(1-t)*.045:0;
    if(t>=1){
      landed=true;
      if(depth)depth.moon.shadow.needsUpdate=true;
    }
  }
  step(0);
  function dispose(){
    point.removed=true;
    stand.removeFromParent();
    if(depth)depth.moon.shadow.needsUpdate=true;
    for(const mesh of model.children){
      mesh.geometry.dispose();
      mesh.material.map?.dispose();
      mesh.material.dispose();
    }
  }
  return {map,model,step,update,time,hit,dispose,get point(){return landed&&!point.removed?point:null;}};
}

// Short low impact followed by metal ringing. Respect the existing sound
// controls and autoplay restrictions, including for a passive guest.
function impact(){
  const audio=document.querySelector('#bgm');
  if(!audio?.volume||audio.paused||audio.muted||!window.AudioContext)return;
  const ctx=new AudioContext();
  for(const [hz,end,delay,level] of [[145,39,0,.62],[354,316,.015,.13],[832,728,.024,.06],[104,50,.21,.17]]){
    const tone=ctx.createOscillator(),gain=ctx.createGain();
    const at=ctx.currentTime+delay;
    tone.frequency.setValueAtTime(hz,at);
    tone.frequency.exponentialRampToValueAtTime(end,at+.15);
    gain.gain.setValueAtTime(level*audio.volume,at);
    gain.gain.exponentialRampToValueAtTime(.0001,at+.38);
    tone.connect(gain).connect(ctx.destination);
    tone.start(at);tone.stop(at+.4);
  }
  setTimeout(()=>ctx.close(),900);
}
