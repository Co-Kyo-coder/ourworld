import { outline } from './lens.js';
import * as T from 'three';
import { X, Z } from '../../../shared/relief.js';
import { peaks } from './peaks.js';
import { houses } from './houses.js';
import { studio } from './studio.js';
import { garden } from './garden.js';
import { buildGround } from './ground.js';
import { buildQuay } from './quay.js';
import { shopfronts, victorian } from './victorian.js';
import { firs } from './firs.js';
import { woodwork } from './square.js';
import { ironwork } from './lamplight.js';
import { objectTransform } from './shapes.js';

function gardens(group){
  const trees=[
    [-8.1,-.14,-1.68,'maple',4.18],[-3.56,.04,-3.22,'pine',2.3],
    [-3.2,2.3,-7.5,'maple',3.18],[-7.7,-.51,3.7,'pine',3.05],
    [-6,-1,5.25,'maple',4.11],[.35,-1,4.01,'pine',2.29],
    [4.57,-.76,4.38,'maple',3.22],[7.32,-.73,-.96,'pine',2.1],
    [4.26,-.4,-4.35,'pine',3.92],[10.44,-.36,-5.32,'maple',3.4],
    [11.56,-.2,-2.13,'pine',2.42],[-10,0,1.2,'pine',6.8],
    [-5.7,3.6,-10.42,'pine',6.7],[3.4,3.91,-11.72,'pine',4.94],
    [10.33,3.1,-9.63,'pine',4.4],[15,.44,-4,'pine',3.7],
    [-13,0,6.4,'maple',5.8],[-1.5,2.5,-9.5,'pine',3.3],
  ];
  const beds=[
    [-7.35,0,-.23],[-6.6,0,-1.5],[-5.99,0,-1.66],[-4.41,0,-2.64],[-3.4,0,-2.58],[-3.02,0,-2.99],
    [-1.1,0,-2.87],[-.22,0,-2.17],[3.94,0,-2.02],[4.6,0,-2.1],[5.34,0,-1.98],
    [5.85,0,-.48],[6.65,-.22,.15],[6.56,-.22,.85],[5.07,0,2.34],
    [-7.94,0,2.29],[-7.33,0,2.67],[-6.4,0,2.92],[-4.34,.04,3.08],[-3.62,0,3.35],
    [-.69,0,3.73],[.32,0,3.56],[1.21,0,3.47],[2.31,0,3.19],[3.51,0,2.85],
    [-7.04,2.32,-6.08],[-4.7,2.32,-6.12],[-3.68,2.32,-6.12],
    [7.6,-.77,6.48],[9.4,-.75,6.61],[1.2,-.71,5.2]
  ];
  garden(group,trees.concat(beds).map(([x,y,z,kind='flowers',size],i)=>
    ({x,y,z,kind,size:size||1.04+.39*Math.sin(i*18),seed:957+i*331})));
}

// Offsets are relative to the interaction point in world units. Each style
// accounts for its platform, the framing timbers and space for the viewer.
function framePose(style,board){
  switch(style){
    case 'wall': return {dx:0,y:1.95,dz:-1.132,w:2,h:2};
    case 'stand': return board
      ? {dx:.295,y:1.73,dz:-2.048,w:3.22,h:2.15,yaw:-.12}
      : {dx:-.53,y:1.16,dz:-.58,w:1.13,h:1.13,yaw:1.02};
    case 'easel': {
      const w=board?1.55:1.24;
      return {dx:0,y:1.267,dz:-1.295,w,h:w};
    }
    default: {
      const w=board?1.72:1.2;
      return {dx:0,y:1.3,dz:-.94,w,h:w};
    }
  }
}

function displaySurface(map,image,point,axis,w,h,easel){
  const d=point.display;
  const tex=d?new T.Texture(image):new T.DataTexture(new Uint8Array([248,237,218,255]),1,1);
  if(d){
    tex.offset.set(d.x/map.width,1-(d.y+d.h)/map.height);
    tex.repeat.set(d.w/map.width,d.h/map.height);
  }
  tex.colorSpace=T.SRGBColorSpace;
  tex.magFilter=T.NearestFilter;
  tex.minFilter=easel?T.NearestFilter:T.LinearFilter;
  tex.generateMipmaps=false;tex.needsUpdate=true;
  const panel=new T.Mesh(new T.PlaneGeometry(w,h),
    new T.MeshBasicMaterial({map:tex,color:easel?0xffefd9:0xfff5ea}));
  panel.applyMatrix4(axis);
  if(!point.slot)panel.translateZ(easel ? .015 : .023);
  panel.userData.site=point;
  return {panel,original:tex};
}

// Only parts listed by this package are constructed. Neither the room ID nor
// the presence of a particular terrain, weather or avatar set implies props.
export function assemble(group,map,image,spec,height){
  const parts=new Set(spec.parts);
  const sites=spec.sites??[];
  const homes=sites.filter(s=>s.shop===undefined);
  const shops=sites.filter(s=>s.shop!==undefined);
  if(parts.has('shopfronts'))shops.push(...shopfronts);
  if(parts.has('peaks') || parts.has('cliffs'))peaks(group,parts,sites);
  if(homes.length)houses(group,homes);
  if(parts.has('interior'))studio(group);
  if(parts.has('terraces'))buildGround(group,map,height);
  if(parts.has('garden'))gardens(group);
  if(parts.has('quay'))buildQuay(group);
  if(shops.length)victorian(group,shops);
  if(parts.has('firs'))firs(group);

  const frames=new Map(), anchors=new Map();
  const displays=map.points.filter(p=>p.display||p.slot);
  const style=spec.frames??'simple';
  const easel=style==='easel';
  const wood=woodwork(group,parts,height);
  const metal=parts.has('streetFurniture')||parts.has('towers')||parts.has('skyline')||(easel&&displays.length)
    ? ironwork(group,parts) : null;
  wood.flush();
  metal?.flush();
  const frameStart=group.children.length;
  for(const p of displays){
    let axis,w,h;
    if(p.slot){
      // The map supplies the surround. Its opening shares the objects' local transform.
      axis=objectTransform(p.slot);
      [w,h]=p.slot.size;
    }else{
      const pose=framePose(style,p.kind==='board');
      const {dx,y,dz,yaw=0}=pose;
      w=pose.w;h=pose.h;
      const x=X(p.x)+dx, z=Z(p.y)+dz, base=height(p.x,p.y);
      axis=new T.Matrix4().makeRotationY(yaw).setPosition(x,base+y,z);
      if(easel)metal.easel(x,base,z,w,p);
      else wood.frame(axis,y,w,h,style!=='wall',p);
    }
    const surface=displaySurface(map,image,p,axis,w,h,easel&&!p.slot);
    group.add(surface.panel);
    frames.set(p.id,surface);
    const anchor=new T.Vector3(w*.36,h*.35,.04);
    anchors.set(p.id,anchor.applyMatrix4(axis));
  }
  wood.flush();
  metal?.flush();
  const frameObjects=group.children.slice(frameStart);
  for(const obj of frameObjects)outline(obj.material);
  return {frames,frameObjects,anchors,lamps:wood.lamps.concat(metal?.lamps??[]),sources:metal?.sources??[]};
}
