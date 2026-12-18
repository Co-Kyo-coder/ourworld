import { MAIN,buildLayout,pointId,translate } from '../../shared/stitch.js';
import { runtimeMap,decodeAssets } from './maps.js';

export async function floorView(root,floor=MAIN){
  const layout=buildLayout(root.map);
  if(!layout)return root;
  const geometry=layout.get(floor);
  const assets=await decodeAssets(geometry.parts.map(p=>p.map),root.files);
  const parts=geometry.parts.map(part=>({...part,map:runtimeMap(part.map),assets}));
  const base=parts[0].map;
  const map={...base,...geometry,parts,stitches:undefined,spawn:translate(parts[0],base.spawn),
    gates:geometry.gates.map(g=>({...g,destination:layout.get(g.to)})),
    points:[],residents:[],effects:[],layers:[],lights:[],backgrounds:[]};
  for(const part of parts){
    const m=part.map;
    const move=p=>translate(part,p);
    if(part===parts[0]&&m.gameFrame?.x!=null)map.gameFrame=move(m.gameFrame);
    map.backgrounds.push({x:part.x,y:part.y,w:m.width,h:m.height,src:m.background});
    for(const key of ['residents','effects','lights'])map[key].push(...m[key].map(move));
    for(const layer of m.layers){
      map.layers.push({...move(layer),frontY:layer.frontY==null?undefined:layer.frontY+part.y,
        clip:layer.clip?.map(([x,y])=>[x+part.x,y+part.y])});
    }
    part.points=m.points.map(p=>({...move(p),id:pointId(part.id,p.id),display:p.display&&move(p.display),
      source:p.display&&{image:part.assets.get(m.background),rect:p.display,width:m.width,height:m.height}}));
    map.points.push(...part.points);
  }
  return {map,assets};
}
