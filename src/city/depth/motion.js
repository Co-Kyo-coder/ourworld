import {CatmullRomCurve3,LineCurve3,Matrix4,Vector3} from 'three';

const tau=Math.PI*2;
const axes={x:new Vector3(1,0,0),y:new Vector3(0,1,0),z:new Vector3(0,0,1)};

// Geometry, interactive markers and lights share the same group pose.
const samples=new WeakMap();
export function groupMotion(group){
  if(!samples.has(group))samples.set(group,motionFor(group));
  return samples.get(group);
}

// Compile curves and pivots once. All coordinates here are local to the map
// section, before the floor applies its stitching offset.
function stepFor(a,center){
  const {speed=1,phase=0,pivot=center}=a;
  const axis=axes[a.axis??(a.type==='rotate'?'y':'z')];
  switch(a.type){
    case 'float':return (pose,t)=>{
      const angle=t*speed+phase;
      pose.move.y+=a.rise*Math.sin(angle);
      pose.move.x+=(a.drift??0)*Math.cos(angle*.7);
      pose.bend+=(a.sway??0)*Math.sin(angle-.8);
    };
    case 'orbit':return (pose,t)=>{
      const angle=t*speed+phase,x=a.radius,z=a.radiusZ??x;
      pose.move.x+=x*Math.cos(angle);
      pose.move.z+=z*Math.sin(angle);
      if(a.face)pose.heading=Math.atan2(-x*speed*Math.sin(angle),z*speed*Math.cos(angle));
    };
    case 'path':{
      const loop=a.mode!=='pingpong';
      const points=a.points.map(p=>new Vector3(...p));
      const curve=points.length===2?new LineCurve3(...points):new CatmullRomCurve3(points,loop);
      const point=new Vector3();
      return (pose,t)=>{
        const cycle=t/a.duration+phase/tau;
        const u=cycle-Math.floor(cycle);
        const back=!loop&&u>=.5;
        const fraction=loop?u:2*(back?1-u:u);
        pose.move.add(curve.getPointAt(fraction,point));
        if(a.face){
          curve.getTangentAt(fraction,point);
          pose.heading=Math.atan2(point.x,point.z)+(back?Math.PI:0);
        }
      };
    }
    case 'rotate':return (pose,t)=>pose.turn(axis,t*speed+phase,pivot);
    case 'flap':
    case 'sway':return (pose,t)=>pose.turn(axis,a.angle*Math.sin(t*speed+phase),pivot);
    case 'pulse':return (pose,t)=>{
      const wave=Math.sin(t*speed+phase);
      const scale=1+a.amount*wave;
      pose.around(pose.temp.makeScale(scale,scale,scale),pivot);
      pose.light*=1+(a.brightness??0)*wave;
    };
  }
}

// A shared group is sampled only once per frame, even across material batches.
export function motionFor({at,animations=[],float}){
  const steps=animations.map(a=>stepFor(a,at));
  if(float)steps.push(stepFor({...float,type:'float'},at));
  if(!steps.length)return null;
  const pose={
    matrix:new Matrix4(),temp:new Matrix4(),move:new Vector3(),
    around(transform,[x,y,z]){
      // Translation p - M*p holds the hinge in place.
      const m=transform.elements;
      transform.setPosition(x-m[0]*x-m[4]*y-m[8]*z,
        y-m[1]*x-m[5]*y-m[9]*z,z-m[2]*x-m[6]*y-m[10]*z);
      this.matrix.premultiply(transform);
    },
    turn(axis,angle,pivot){
      this.around(this.temp.makeRotationAxis(axis,angle),pivot);
    }
  };
  let last;
  return time=>{
    if(time===last)return pose;
    last=time;
    pose.matrix.identity();
    pose.move.set(0,0,0);
    pose.bend=pose.heading=0;
    pose.light=1;
    for(const step of steps)step(pose,time);
    if(pose.heading)pose.turn(axes.y,pose.heading,at);
    pose.matrix.premultiply(pose.temp.makeTranslation(pose.move));
    return pose;
  };
}
