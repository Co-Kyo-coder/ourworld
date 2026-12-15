import { roundSurface } from './highlight.js';
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { X,Z } from '../../../shared/relief.js';

// Flush the scenery and the interactive frames separately. Each set shares
// a timber and a light batch, regardless of the number of pictures.
export function woodwork(group,parts,height) {
  const pieces=[], bulbs=[], lamps=[];
  let site;
  const wood=0x753b27, red=0x903f2a, dark=0x42292a, gold=0xe0aa58, tile=0x364455;
  const axis=new T.Matrix4();
  const pos=(x,y,z,yaw=0)=>axis.makeRotationY(yaw).setPosition(x,y,z);
  const location=(x,y,z)=>new T.Vector3(x,y,z).applyMatrix4(axis);
  function add(g,color,lit=false){
    const b=g.index?g.toNonIndexed():g;
    const attr=b.attributes.position,colors=new Float32Array(attr.count*3);
    const rgb=new T.Color(color);
    for(let i=0;i<attr.count;i++)rgb.toArray(colors,3*i);
    b.setAttribute('color',new T.BufferAttribute(colors,3));
    b.applyMatrix4(axis);
    b.deleteAttribute('uv');
    if(site)b.userData.site=site;
    (lit?bulbs:pieces).push(b);
  }
  function box(x,y,z,w,h,d,color,lit=false){
    add(new T.BoxGeometry(w,h,d).translate(x,y,z),color,lit);
  }
  function lantern(x,y,z,k=1,base=false){
    if(base){
      box(x,y+.21*k,z,.38*k,.42*k,.38*k,tile);
      box(x,y+.48*k,z,.45*k,.12*k,.45*k,0x778391);
      box(x,y+.81*k,z,.18*k,.84*k,.18*k,dark);
      y+=1.36*k;
    }
    for(const s of [-1,1]){
      box(x,y+s*.325*k,z,.55*k,.07*k,.55*k,dark);
      box(x,y+s*.27*k,z,.48*k,.038*k,.48*k,gold);
      box(x+s*.2*k,y,z,.035*k,.62*k,.45*k,wood);
      box(x,y,z+s*.201*k,.024*k,.64*k,.016*k,red);
      if(!base){
        box(x+s*.055*k,y-.5*k,z,.04*k,.26*k,.042*k,red);
      }
    }
    box(x,y,z,.395*k,.55*k,.395*k,0xffc777,true);
    box(x,y+.41*k,z,.32*k,.105*k,.32*k,tile);
    box(x,y+.49*k,z,.11*k,.08*k,.11*k,gold);
    lamps.push({pos:location(x,y,z),size:k});
  }
  function frame(matrix,y,w,h,standing,point){
    site=point;
    const primary=point.kind==='board';
    axis.copy(matrix);
    const side=w*.5,top=h*.5;
    box(0,0,-.08,w+.21,h+.21,.16,dark);
    for(const s of [-1,1]){
      box(s*(side+.05),0,.01,.09,h+.16,.09,wood);
      box(s*(side+.008),0,.05,.021,h+.01,.027,gold);
      box(0,s*(top+.05),.01,w+.18,.09,.09,red);
      box(0,s*top,.05,w,.022,.03,gold);
      for(const u of [-1,1]){
        box(s*side,u*top,.084,.095,.095,.05,gold);
        box(s*side,u*top,.119,.046,.046,.022,dark);
      }
      if(standing){
        const a=s*(side+.13);
        box(a,-y/2+.06,-.09,.14,y+1.48,.16,red);
        box(a,-y+.115,-.08,.32,.23,.34,tile);
        box(a,-y+.25,-.08,.23,.06,.23,gold);
        if(primary){
          box(a,top+.17,0,.34,.26,.26,dark);
          box(a,top+.18,.15,.22,.16,.05,gold);
          box(a+s*.25,top-.09,-.01,.56,.095,.11,wood);
          lantern(a+s*.39,top-.59,.023,.92);
        }
      }
    }
    if(primary){
      box(0,top+.15,0,w+.81,.12,.19,red);
      box(0,top+.23,0,w+.81,.045,.23,gold);
      box(0,-top-.117,.08,w+.58,.105,.29,wood);
      for(let j=0;j<5;j++)box(side-.24-j*.116,-top-.034,.159,.085,.06,.081,[0xe88349,0x41669c,0x5fa18c,0xe0a76b,0xecd9ae][j]);
    }
    site=null;
  }

  if(parts.has('arch')){
    // Deep circular moon gate, tile caps, suspended lanterns and brass inlay.
    const yaw=.16;
    pos(-5.1,0,-3.88,yaw);
    roundSurface(group,location(0,1.04,.49),1.21,yaw);
    // Behind the round arch is a recessed pair of backlit lattice doors.
    box(0,.99,-.92,3.55,2.88,.14,dark);
    box(0,-.05,-.37,3.24,.1,1.21,0x78675d);
    for(const side of [-1,1]){
      const x=side*.65;
      box(x,1.45,-.823,1.19,1.74,.032,0xdb8842,true);
      box(x,.32,-.8,1.16,.45,.094,red);
      box(x,.32,-.746,.97,.33,.019,wood);
      for(let i=-3;i<=3;i++)box(x+i*.168,1.45,-.79,.034,1.77,.048,wood);
      for(let i=0;i<=6;i++)box(x,.58+i*.28,-.76,1.2,.04,.045,wood);
      for(const y of [.74,.84,1.78,1.88])box(x,y,-.745,1.19,.032,.038,dark);
      box(side*.07,1.12,-.75,.15,2.31,.19,red);
      box(side*.108,.92,-.63,.067,.18,.04,gold);
    }
    const wall=new T.Shape();
    wall.moveTo(-1.85,-.37);wall.lineTo(-1.85,2.97);wall.lineTo(1.85,2.97);
    wall.lineTo(1.85,-.37);wall.closePath();
    const hole=new T.Path();hole.absarc(0,1.04,1.24,0,Math.PI*2,true);wall.holes.push(hole);
    add(new T.ExtrudeGeometry(wall,{depth:.43,bevelThickness:.03,bevelSize:.03,bevelSegments:1}),0xafa494);
    for(let i=0;i<38;i++){
      const a=(i+.5)*2*Math.PI/38;
      if(Math.sin(a)<-.81)continue;
      add(new T.BoxGeometry(.237,.209,.56).translate(1.315,0,.22).rotateZ(a).translate(0,1.04,0),i%2?0x657282:0x71767c);
    }
    for(const s of [-1,1]){
      box(s*1.74,1.43,.26,.21,2.98,.54,dark);
      box(s*1.73,2.7,.49,.255,.28,.15,wood);
      lantern(s*1.64,2.08,.74,.76);
      box(s*1.62,2.58,.55,.14,.16,.72,dark);
    }
    box(0,2.91,.19,4.07,.16,1.13,wood);
    for(let i=-14;i<=14;i++){
      const x=i*.15,dy=.24*Math.pow(i/14,4);
      for(const s of [-1,1]){
        add(new T.BoxGeometry(.156,.14,.89).rotateX(s*.34).translate(x,3.072+dy,.18+s*.387),tile);
        add(new T.CylinderGeometry(.069,.069,.94,8).rotateX(Math.PI/2+s*.34).translate(x,3.135+dy,.18+s*.387),0x53657a);
      }
    }
    box(0,3.37,.18,4.38,.14,.16,tile);
  }
  if(parts.has('lanterns')){
    for(const [x,y,k,lift=0] of [[592,439,.77],[718,435,.76],[289,278,.81],[1340,460,.56,.53],[1540,438,.56,.53],[1120,775,.84],[315,790,.86],[667,800,.86],[1264,562,.79],[134,727,.81],[656,265,.7]]){
      pos(X(x),height(x,y)+lift,Z(y));lantern(0,0,0,k,true);
    }
  }
  if(parts.has('pendants')){
    for(const x of [-2.2,.45,3.1]){
      pos(x,0,-3.7);
      lantern(0,3.61,.1,.83);
      box(0,4.32,.1,.035,.76,.035,dark);
    }
  }
  function flush(){
    for(const items of [pieces,bulbs]){
      if(!items.length)continue;
      const Material=items===pieces?T.MeshLambertMaterial:T.MeshBasicMaterial;
      const mesh=new T.Mesh(mergeGeometries(items),new Material({vertexColors:true}));
      if(items[0].userData.site){
        // Preserve ownership across merging, including posts and lamps.
        const ranges=[];
        for(const g of items){
          const point=g.userData.site;
          if(ranges.at(-1)?.point!==point)ranges.push({point,end:ranges.at(-1)?.end??0});
          ranges.at(-1).end+=g.attributes.position.count/3;
        }
        mesh.userData.pick=hit=>ranges.find(r=>hit.faceIndex<r.end)?.point;
      }
      mesh.castShadow=mesh.receiveShadow=items===pieces;group.add(mesh);
      for(const g of items)g.dispose();
      items.length=0;
    }
  }
  return {flush,frame,lamps};
}
