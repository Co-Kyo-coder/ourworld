import { canWalk, mapImages, packMap, unpackMap } from '../../shared/owmap.js';
import { objectParts } from '../../shared/shapes.js';
import { MAIN } from '../../shared/stitch.js';

// Keep the original package separate from renderer defaults and legacy scene expansion.
export function updateEntry(bytes,previousId,next,part=MAIN) {
  const {map:root,files} = unpackMap(bytes);
  const map=part===MAIN?root:root.stitches.find(p=>p.id===part).map;
  const index = map.points.findIndex(p=>p.id===previousId);
  const old = map.points[index];
  if (previousId && !old) throw Error('找不到原入口');
  if (next && !canWalk(map,next.x,next.y)) throw Error('入口需要放在可行走的地面');
  if (old) {
    // A moving marker stays on its model when only the approach point changes.
    if (map.scene?.markers && (!next || old.x!==next.x || old.y!==next.y || old.fixture!==next.fixture)) {
      map.scene.markers = map.scene.markers.filter(m =>
        (m.point ? m.point : map.points.find(p=>p.kind===m.kind)?.id) !== previousId ||
        (m.motion && next && !next.fixture));
    }
    if (next) map.points[index] = next;
    else {
      map.points.splice(index,1);
      if (map.arrival===previousId) delete map.arrival;
    }
  } else map.points.push(next);
  return {bytes:packMap(root,files),map:root};
}

export function readSingleScene(bytes){
  const source=unpackMap(bytes);
  if(source.map.stitches?.length)throw Error('请选择未拼接的单场景地图包');
  return source;
}

// Rename textures on a copy so a failed placement can be retried.
export function appendScene(bytes,source,{from=MAIN,x,y,stairs}){
  const {map,files}=unpackMap(bytes);
  const tile=structuredClone(source.map),images=source.files;
  delete tile.stitches;
  const parts=map.stitches??[];
  let i=1;
  while(parts.some(p=>p.id==='part'+i))i++;
  const id='part'+i;
  const names=new Set(Object.keys(files).map(k=>k.toLowerCase()));
  let serial=0;
  const paths=new Map();
  for(const key of mapImages(tile)){
    if(files[key]?.length===images[key].length&&images[key].every((byte,i)=>byte===files[key][i])){
      paths.set(key,key);
      continue;
    }
    let name;
    do{name=id+'-'+(++serial)+'.png';}while(names.has(name));
    files[name]=images[key];
    paths.set(key,name);
  }
  tile.background=paths.get(tile.background);
  for(const item of [...tile.layers,...objectParts(tile.scene?.objects),...(tile.gameFrame?.objects??[])])if(item.src)item.src=paths.get(item.src);
  // Layouts are cached by map identity. Each edit needs a new root.
  const part={id,from,x,y,map:tile,...(stairs&&{stairs})};
  const next={...map,stitches:[...parts,part]};
  return {bytes:packMap(next,files),map:next};
}

export function removeScene(bytes,id){
  const {map,files}=unpackMap(bytes);
  const removed=new Set([id]);
  map.stitches=map.stitches.filter(p=>{
    if(removed.has(p.from))removed.add(p.id);
    return !removed.has(p.id);
  });
  if(!map.stitches.length)delete map.stitches;
  return packMap(map,files);
}
