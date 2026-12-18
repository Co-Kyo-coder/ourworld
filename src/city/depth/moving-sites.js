import {Box3,Matrix4,Ray,Vector3} from 'three';
import {groupMotion} from './motion.js';

// The model and hit volume share a transform in the source map. Only the
// horizontal displacement of its centre moves the player's approach point.
export function movingSites(parts,anchors){
  const targets=new Map(),bindings=[];
  for(const {map,points,x,y} of parts){
    for(const marker of map.scene.markers??[]){
      if(!marker.motion)continue;
      const site=points[map.points.findIndex(p=>p.id===marker.point)];
      const group=map.scene.motions.find(g=>g.id===marker.motion);
      const center=new Vector3(...group.at);
      const box=marker.box&&new Box3(...marker.box.map(p=>new Vector3(...p)));
      const rest=marker.anchor?new Vector3(...marker.anchor):box.getCenter(new Vector3()).lerp(box.max,.25);
      const anchor=rest.clone(),target={x:site.x,y:site.y};
      anchors.set(site.id,anchor);
      targets.set(site,target);
      bindings.push({site,target,center,box,rest,anchor,sample:groupMotion(group),
        offset:new Vector3(x/80,0,y/52),world:new Matrix4(),inverse:new Matrix4()});
    }
  }
  const delta=new Vector3(),localRay=new Ray(),hit=new Vector3();
  function update(t){
    for(const b of bindings){
      const {matrix}=b.sample(t);
      b.world.makeTranslation(b.offset).multiply(matrix);
      if(b.box)b.inverse.copy(b.world).invert();
      b.anchor.copy(b.rest).applyMatrix4(b.world);
      delta.copy(b.center).applyMatrix4(matrix).sub(b.center);
      b.target.x=b.site.x+delta.x*80;
      b.target.y=b.site.y+delta.z*52;
    }
  }
  function pick(ray,maxDistance=Infinity){
    let site;
    for(const b of bindings){
      // Test in model space so rotating boxes don't acquire oversized corners.
      if(!b.box||!localRay.copy(ray).applyMatrix4(b.inverse).intersectBox(b.box,hit))continue;
      const distance=ray.origin.distanceTo(hit.applyMatrix4(b.world));
      if(distance<maxDistance){maxDistance=distance;site=b.site;}
    }
    return site;
  }
  return {targets,update,pick};
}
