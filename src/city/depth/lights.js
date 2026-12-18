import {Color,PointLight,Vector3} from 'three';
import {groupMotion} from './motion.js';

export function lightSources(spec,builtIns=[],offset=new Vector3()){
  return [...builtIns,...(spec.lights??[])].map(item=>{
    const legacy=Array.isArray(item);
    const {at,power,color=0xffa555,motion}=legacy?{at:item,power:item[3]}:item;
    const position=new Vector3().fromArray(at).add(offset);
    const source={position,power,color:new Color(color),legacy};
    if(motion){
      const sample=groupMotion(spec.motions.find(group=>group.id===motion));
      source.update=t=>{
        const pose=sample(t);
        // Transform in this section's coordinates, then apply its floor offset.
        position.fromArray(at).applyMatrix4(pose.matrix).add(offset);
        source.power=Math.min(48,power*pose.light);
      };
    }
    return source;
  });
}

export function createLightPool(scene,sources){
  const bounce=sources.slice(0,9).map(()=>{
    const light=new PointLight(0xffa555,0,5.8,2);
    scene.add(light);
    return {light,power:0,actorGain:0};
  });
  const moving=sources.filter(s=>s.update);
  function update(t,focus){
    // Even a source outside the pool can move into view this frame.
    for(const source of moving)source.update(t);
    let nearest=sources;
    if(sources.length>bounce.length){
      const score=({position:p})=>(p.x-focus.x)**2+(p.z-focus.z)**2;
      nearest=sources.slice().sort((a,b)=>score(a)-score(b));
    }
    for(let i=0;i<bounce.length;i++){
      const slot=bounce[i],{light}=slot;
      const {position,color,power,legacy}=nearest[i];
      light.position.copy(position);
      light.color.copy(color);
      // Keep the old lantern flicker and sprite tint for tuple lights only.
      light.intensity=legacy?power*(1+.07*Math.sin(t*3.2+i*1.8)):power;
      slot.power=power;
      slot.actorGain=legacy?1:power/6;
    }
  }
  return {bounce,update};
}
