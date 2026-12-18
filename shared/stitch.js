export const MAIN='main';
export const onLanding=(p,r)=>p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h;
export const translate=(part,p)=>({...p,x:p.x+part.x,y:p.y+part.y});
export const pointId=(part,id)=>part===MAIN?id:part+':'+id;

export function galleries(map){
  const result=map.points.filter(p=>p.kind==='gallery');
  for(const part of map.stitches??[]){
    for(const p of part.map.points)if(p.kind==='gallery')result.push({...p,id:pointId(part.id,p.id)});
  }
  return result;
}

// Static geometry belongs to the package. All room instances share it, while
// the client creates meshes and decodes textures for the active floor only.
const layouts=new WeakMap();
export function buildLayout(root){
  if(!root.stitches?.length)return;
  if(layouts.has(root))return layouts.get(root);
  const floors=new Map();
  function add(part){
    const {x,y,id,map,from=MAIN,stairs}=part;
    const key=stairs?id:from;
    if(!floors.has(key)){
      floors.set(key,{id:key,width:0,height:0,parts:[],gates:[],walk:[],blocks:[]});
    }
    const floor=floors.get(key);
    if(stairs){
      const parent=floors.get(from);
      const {x,y,w,h}=stairs;
      const landing={kind:'stairs',rect:stairs,x:x+w/2,y:y+h/2,r:Math.min(w,h)/2};
      parent.gates.push({...landing,to:id,label:map.name});
      floor.gates.push({...landing,to:from,label:parent.parts[0].map.name});
    }
    floor.parts.push(part);
    floor.width=Math.max(floor.width,x+map.width);
    floor.height=Math.max(floor.height,y+map.height);
    for(const kind of ['walk','blocks']){
      for(const poly of map[kind]??[])floor[kind].push(poly.map(([a,b])=>[a+x,b+y]));
    }
  }
  add({id:MAIN,map:root,x:0,y:0});
  root.stitches.forEach(add);
  layouts.set(root,floors);
  return floors;
}
