import { WebGLRenderer } from 'three';
import { t } from '../i18n.js';
import { MAIN } from '../../shared/stitch.js';
import { Stage } from './depth/stage.js';
import { decodeScene } from './maps.js';
import { floorView } from './stitches.js';
import { api,checked } from '../api.js';
import { SNAPSHOT_WIDTH as width,SNAPSHOT_HEIGHT as height } from '../../shared/owmap.js';

const cache=new Map();
let renderer;
let pending=Promise.resolve();

// Render one frame from the game's spawn camera. Reuse one detached WebGL
// canvas across visible cards, retaining only small previews between visits.
async function render(bytes){
  const source=await decodeScene(bytes);
  const {map,assets}=await floorView(source,MAIN);
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');
  let stage;
  try{
    if(map.scene){
      renderer??=new WebGLRenderer({antialias:false});
      renderer.setSize(width,height,false);
      stage=new Stage({map,assets,renderer,w:width,h:height,players:new Map(),overview:false,zoom:1,effectsTime:0},map.scene);
      stage.draw(0,0);
      ctx.drawImage(renderer.domElement,0,0);
    }else{
      const scale=Math.max(width/map.width,height/map.height);
      ctx.translate((width-map.width*scale)/2,(height-map.height*scale)/2);
      ctx.scale(scale,scale);
      for(const bg of map.backgrounds??[{src:map.background,x:0,y:0,w:map.width,h:map.height}]){
        ctx.drawImage(assets.get(bg.src),bg.x,bg.y,bg.w,bg.h);
      }
      for(const layer of map.layers){
        ctx.save();
        if(layer.clip){
          ctx.beginPath();
          for(const [x,y] of layer.clip)ctx.lineTo(x,y);
          ctx.clip();
        }
        ctx.globalAlpha=layer.opacity??1;
        ctx.drawImage(assets.get(layer.src),layer.x,layer.y,layer.w,layer.h);
        ctx.restore();
      }
    }
  }catch{
    ctx.resetTransform();
    ctx.drawImage(assets.get(map.background),0,0,width,height);
  }finally{
    stage?.dispose();
    for(const asset of assets.values())asset.close?.();
  }
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('PNG')),'image/png'));
}

const path=id=>'city/me/worlds/'+id+'/preview';

function remember(key,blob,hash){
  if(!cache.has(key)&&cache.size>=24)cache.delete(cache.keys().next().value);
  cache.set(key,{blob,hash});
}

async function store(profile,id,hash,blob){
  await checked(await api(path(id),{profile,body:blob,headers:{'If-Match':'"'+hash+'"'}}));
  remember(profile+'/'+id,blob,hash);
}

// A snapshot is an optional sidecar. If the browser closes or a render fails,
// the published package stays intact and a later list visit can fill the gap.
export async function saveSnapshot(profile,id,hash,bytes){
  if(!hash)return;
  try{await store(profile,id,hash,await render(bytes));}
  catch{/* Backfill on the next visit. */}
}

async function load(node){
  if(!node.isConnected||!node.getClientRects().length)return;
  const {account,world}=node;
  const key=account+'/'+world;
  const cached=cache.get(key);
  try{
    const headers=cached?{'If-None-Match':'"'+cached.hash+'"'}:{};
    const response=await api(account?path(world):'city/community/maps/'+world+'/preview',{profile:account,headers});
    if(response.status===304){node.show(cached.blob);return;}
    await checked(response);
    if(!node.isConnected){await response.body?.cancel();return;}
    const hash=response.headers.get('X-Map-Hash');
    if(response.headers.get('content-type')==='image/png'){
      const blob=await response.blob();
      remember(key,blob,hash);
      node.show(blob);
      return;
    }
    if(!account)throw Error('Missing public snapshot');
    const blob=await render(new Uint8Array(await response.arrayBuffer()));
    node.show(blob);
    await store(account,world,hash,blob).catch(()=>{});
  }catch{
    if(!cached)node.textContent=t('暂无快照');
  }
}

const visible=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(!isIntersecting)continue;
    visible.unobserve(target);
    pending=pending.then(()=>load(target));
  }
},{rootMargin:'160px'});

customElements.define('map-snapshot',class extends HTMLElement{
  connectedCallback(){visible.observe(this);}
  disconnectedCallback(){visible.unobserve(this);}
  show(blob){
    if(this.current===blob)return;
    this.current=blob;
    const img=new Image();
    const url=URL.createObjectURL(blob);
    img.onload=img.onerror=()=>URL.revokeObjectURL(url);
    img.alt='';
    img.src=url;
    this.replaceChildren(img);
  }
});

export function mapSnapshot(account,item){
  const node=document.createElement('map-snapshot');
  node.account=account;node.world=item.id;
  node.setAttribute('aria-hidden','true');
  const saved=cache.get(account+'/'+item.id);
  if(saved)node.show(saved.blob);
  else node.textContent=t('正在读取…');
  return node;
}
