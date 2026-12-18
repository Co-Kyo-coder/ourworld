import { Matrix4,Vector3 } from 'three';
import { objectTransform } from './shapes.js';
import { groupMotion,motionFor } from './motion.js';

// Match the order used by batched props: base pose, individual motion,
// shared motion, then the origin of this stitched scene. Apply it to the
// entire rigid screen so the live textures and the pick target move together.
export function placeFrame(stand,model,point,{item,part},flat){
  const local=motionFor(item);
  const parent=item.motion&&groupMotion(part.map.scene.motions.find(group=>group.id===item.motion));
  const [width,height]=item.size;
  const base=objectTransform(item).scale(new Vector3(width/16,height/10,height/10));
  const offset=new Matrix4().makeTranslation(part.x/80,0,part.y/52);
  const pose=stand.matrix;
  stand.matrixAutoUpdate=false;
  const position=new Vector3();
  const axis=new Vector3(1,0,0);
  const housing=model.children.filter(mesh=>mesh.material.vertexColors);
  if(local||parent)for(const mesh of housing)mesh.castShadow=false;
  const tilt=flat&&stand.quaternion.clone().setFromAxisAngle(axis,.23);
  let last;
  function update(time){
    if(last!==undefined&&(!local&&!parent||last===time))return;
    last=time;
    const own=local?.(time),group=parent?.(time);
    pose.copy(base);
    if(own)pose.premultiply(own.matrix);
    if(group)pose.premultiply(group.matrix);
    pose.premultiply(offset);
    const brightness=(own?.light??1)*(group?.light??1);
    for(const mesh of housing)mesh.material.color.setScalar(brightness);
    position.setFromMatrixPosition(pose);
    point.x=800+position.x*80;
    point.y=620+position.z*52;
    if(flat){
      // The flat view uses map pixels for its horizontal and vertical axes.
      // Preserve the authored height above the map plane.
      pose.decompose(position,stand.quaternion,stand.scale);
      stand.quaternion.premultiply(tilt);
      stand.scale.multiplyScalar(26/.43);
      stand.scale.z=Math.min(stand.scale.z,9);
      position.set(point.x,-point.y+position.y*26/.43,0);
      pose.compose(position,stand.quaternion,stand.scale);
      for(const mesh of model.children)mesh.renderOrder=10+point.y;
    }
    stand.matrixWorldNeedsUpdate=true;
  }
  return update;
}
