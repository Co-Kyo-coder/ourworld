import { canWalk, packMap, unpackMap } from '../../shared/owmap.js';

// Keep the original package separate from renderer defaults and legacy scene expansion.
export function updateEntry(bytes,previousId,next) {
  const {map,files} = unpackMap(bytes);
  const index = map.points.findIndex(p=>p.id===previousId);
  const old = map.points[index];
  if (previousId && !old) throw Error('找不到原入口');
  if (next && !canWalk(map,next.x,next.y)) throw Error('入口需要放在可行走的地面');
  if (old) {
    // An authored hit volume belongs to its old prop, not the replacement.
    if (map.scene?.markers && (!next || old.x!==next.x || old.y!==next.y || old.fixture!==next.fixture)) {
      map.scene.markers = map.scene.markers.filter(m =>
        (m.point ? m.point : map.points.find(p=>p.kind===m.kind)?.id) !== previousId);
    }
    if (next) map.points[index] = next;
    else {
      map.points.splice(index,1);
      if (map.arrival===previousId) delete map.arrival;
    }
  } else map.points.push(next);
  return {bytes:packMap(map,files),map};
}
