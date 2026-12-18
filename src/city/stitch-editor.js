import { MAX_MAP_BYTES } from '../../shared/owmap.js';
import { buildLayout } from '../../shared/stitch.js';
import { findPath } from './path.js';
import { appendScene,readSingleScene,removeScene } from './entry-package.js';
import { el,button,row,filePicker,confirmChange,toast } from './hud.js';
import { t } from '../i18n.js';

// Align the facing walk edges, including maps with a decorative margin.
function edge(map,axis,end){
  const points=map.walk.flat();
  const limit=(end?Math.max:Math.min)(...points.map(p=>p[axis]));
  const span=points.filter(p=>p[axis]===limit).map(p=>p[1-axis]);
  return [limit,(Math.min(...span)+Math.max(...span))/2];
}

export function editStitches({open,preview,apply,floor,position,view}){
  const {map,bytes}=preview;
  const body=open(t('拼接场景'),'pin');
  const panel=el('div',null,'creation-form');
  panel.hidden=true;
  const chooser=filePicker(t('选择单场景地图包'),'.owmap',configure);
  body.append(el('b',view.name+' · '+view.width+' × '+view.height),
    el('small',t('将另一个 .owmap 的内容复制到本图，沿用本图的房间和公开设置。跨地图旅行请使用直达入口。')),
    chooser,panel);
  for(const part of map.stitches??[]){
    const remove=button(t('移除场景'),async()=>{
      if(await confirmChange(t('移除此场景及连接在它上面的所有场景？'),t('移除场景'))&&remove.isConnected){
        try{await apply(removeScene(bytes,part.id),true);}catch(error){toast(error.message);}
      }
    });
    body.append(row(el('span',part.map.name+' · '+(part.stairs?t('楼梯'):t('同层'))+' ('+part.x+', '+part.y+')'),remove));
  }

  async function configure(file){
    panel.hidden=true;
    if(file.size>MAX_MAP_BYTES)throw Error(t('地图包须小于等于 32 MiB'));
    const child=readSingleScene(await file.arrayBuffer());
    const tile=child.map;
    const mode=el('select');
    mode.setAttribute('aria-label',t('拼接方式'));
    mode.add(new Option(t('同层 · 向右拼接'),'right'));
    mode.add(new Option(t('同层 · 向下拼接'),'below'));
    mode.add(new Option(t('楼梯 · 在脚下连接新楼层'),'stairs'));
    const coords=row();
    const [x,y]=['X','Y'].map(axis=>{
      const field=el('label',axis);
      const input=el('input');
      input.type='number';input.min=0;input.max=4096;input.required=true;
      field.append(input);coords.append(field);
      return input;
    });
    const guide=el('canvas');
    guide.width=720;guide.height=300;
    const context=guide.getContext('2d');
    function draw(){
      const dx=x.valueAsNumber||0,dy=y.valueAsNumber||0;
      const scale=Math.min(690/Math.max(view.width,dx+tile.width),270/Math.max(view.height,dy+tile.height));
      context.fillStyle='#102032';context.fillRect(0,0,720,300);
      function paths(polygons,a,b,color){
        context.fillStyle=color;
        for(const poly of polygons){
          context.beginPath();
          for(const [u,v] of poly)context.lineTo(15+(u+a)*scale,15+(v+b)*scale);
          context.closePath();context.fill();
        }
      }
      paths(view.walk,0,0,'#64beaaa0');
      paths(tile.walk,dx,dy,'#ffbb61a0');
      paths(view.blocks,0,0,'#a93b50');
      paths(tile.blocks,dx,dy,'#a93b50');
      context.fillStyle='white';context.beginPath();
      context.arc(15+position.x*scale,15+position.y*scale,6,0,Math.PI*2);context.fill();
    }
    mode.onchange=()=>{
      const axis=mode.value==='below'?1:0;
      const start=edge(tile,axis,false);
      const offset=mode.value==='stairs'?[position.x-tile.spawn.x,position.y-tile.spawn.y]:
        edge(view,axis,true).map((v,i)=>v-start[i]);
      if(axis)offset.reverse();
      x.value=Math.max(0,Math.floor(offset[0]));
      y.value=Math.max(0,Math.floor(offset[1]));
      draw();
    };
    x.oninput=y.oninput=draw;
    mode.onchange();
    const save=button(t('拼接并试走'),async()=>{
      if(!x.reportValidity()||!y.reportValidity())return;
      save.disabled=true;
      try{
        const stairs=mode.value==='stairs'?{x:Math.round(position.x)-16,y:Math.round(position.y)-16,w:32,h:32}:null;
        const dx=x.valueAsNumber,dy=y.valueAsNumber;
        const next=appendScene(bytes,child,{from:floor,x:dx,y:dy,stairs});
        if(!stairs){
          const surface=buildLayout(next.map).get(floor);
          const goal={x:dx+tile.spawn.x,y:dy+tile.spawn.y};
          const route=findPath(surface,position,goal);
          const end=route?.at(-1)??position;
          if(!route||end.x!==goal.x||end.y!==goal.y)return toast(t('走不到新场景的出生点，请调整坐标让两侧通路相接'));
        }
        await apply(next.bytes);
      }catch(error){toast(t(error.message));}
      finally{save.disabled=false;}
    },'gold');
    panel.replaceChildren(el('b',tile.name+' · '+tile.width+' × '+tile.height),mode,guide,
      el('small',t('青色是当前通路，金色是新通路，白点是你。调整新场景左上角的坐标，让同层通路相接，或让楼梯两端都能站人。')),
      coords,save);
    panel.hidden=false;
    panel.scrollIntoView({block:'nearest'});
  }
}
