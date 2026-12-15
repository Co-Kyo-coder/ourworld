import { MathUtils, Vector3 } from 'three';
import { X,Z } from '../../../shared/relief.js';

const {clamp,lerp,degToRad}=MathUtils;

// Coordinates in a transition are map y, so authors can fit it to a ramp
// without referring to internal camera distances. All angles in the file are degrees.
export function cameraRig(map,config={}){
  const center=X(map.width/2);
  const {fov=34,lockYaw=false,yaw=0,pitch=21,distance=17.4,centerX=center,
    followX=1,followZ=1,leadLimit=32,lift=1.36,zOffset=-.86,transition}=config;
  const [ox,oz,minDistance,width]=config.overview??[
    center,Z(map.height/2),Math.max(10,map.height/52/Math.tan(degToRad(fov/2))*.62),
    map.width/80/Math.tan(degToRad(fov/2))*.61
  ];
  function frame(target,height,aspect,zoom,tilt,overview){
    if(overview)return {aim:new Vector3(ox,.25,oz),pitch:1.11,distance:Math.max(minDistance,width/aspect)};
    const x=X(target.x),z=Z(target.y),t=transition;
    const u=t?clamp((target.y-t.from)/(t.to-t.from),0,1):0;
    const blend=u*u*(3-2*u);
    const aim=new Vector3(
      x+clamp((centerX-x)*(1-followX),-leadLimit,leadLimit),
      height(target.x,target.y)+lerp(lift,t?.lift??lift,blend),
      z*followZ+lerp(zOffset,t?.zOffset??zOffset,blend)
    );
    return {
      aim,
      distance:lerp(distance,t?.distance??distance,blend)*clamp(1.55/aspect,1,1.31)/zoom,
      pitch:clamp(degToRad(lerp(pitch,t?.pitch??pitch,blend))+(1-zoom)*.06+tilt,degToRad(8),degToRad(65))
    };
  }
  return {fov,lockYaw,homeYaw:degToRad(yaw),frame};
}
