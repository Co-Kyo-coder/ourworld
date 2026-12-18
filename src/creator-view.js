// Bundled into the offline kit. The map supplies data and PNGs only.
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Stage } from './city/depth/stage.js';
import { gameFrame } from './city/game-frame.js';
import { floorView } from './city/stitches.js';
import { runtimeMap, decodeAssets } from './city/maps.js';
import { mapImages } from '../shared/owmap.js';
import { buildLayout, MAIN } from '../shared/stitch.js';

const $=selector=>document.querySelector(selector);
const root=JSON.parse($('#model').textContent);
const layout=buildLayout(root);
const floors=layout?[...layout.values()]:[{id:MAIN,parts:[{map:root}]}];
const plan=$('svg'),legend=$('header'),select=$('select');
document.body.insertAdjacentHTML('afterbegin',`
  <style>
    body{display:flex;flex-direction:column;height:100dvh;background:#111d28;color:#e8edea;text-align:left}
    nav,.controls,footer,nav div{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
    nav,.controls,footer{padding:12px 20px;border-bottom:1px solid #344758}
    nav strong{letter-spacing:.08em;color:#f7c788;font:700 14px system-ui}
    nav b{overflow-wrap:anywhere;margin-right:auto}
    button,select{font:inherit;color:inherit;border:1px solid #435866;background:#1a2e3d;border-radius:6px;padding:7px 13px;cursor:pointer}
    button:hover{border-color:#ffcf84} button[aria-pressed=true]{background:#ffcf84;color:#142331;border-color:transparent;font-weight:600}
    .controls{padding-block:9px;background:#182835;font-size:14px}
    .controls label{margin-left:8px;cursor:pointer}input{accent-color:#f8c77f}
    .controls span{margin-left:auto;color:#86decf}
    main{min-height:220px;position:relative;flex:1}
    canvas{display:block;position:absolute;inset:0;width:100%;height:100%;cursor:grab;touch-action:none}
    canvas:active{cursor:grabbing}svg{align-self:center;flex:1;min-height:230px}
    footer{justify-content:space-between;color:#b8c8d3;font-size:13px;border-top:1px solid #344758}
    #problem{padding:10px 20px;background:#572f25;color:#ffdab0}
    @media(max-width:640px){nav,.controls,footer{padding:9px;gap:6px}button,select{padding:6px 8px}nav div{width:100%}}
  </style>
  <nav><strong>OURWORLD</strong><b></b><div>
    <button id="scene">三维场景</button><button id="screen">比赛大屏</button><button id="paths">通行平面图</button>
  </div></nav>
  <div id="problem" role="alert" hidden></div>
  <div class="controls">
    <button id="reset">复位</button><button id="side">侧面</button><button id="back">背面</button>
    <label><input type="checkbox" id="solid"> 只看体块</label>
    <label hidden><input type="checkbox" id="isolate" checked> 单独看大屏</label>
    <span id="stats"></span>
  </div>
  <main><canvas aria-label="地图三维预览"></canvas></main>
  <footer><span>拖动旋转　右键平移　滚轮缩放</span><span>检查视角可自由旋转，游戏镜头以地图设置为准</span></footer>`);
$('nav b').textContent=root.name;
if(select)$('nav div').prepend(select);
const canvas=$('canvas'), solid=$('#solid'), isolate=$('#isolate');
const files=Object.create(null);
// Reuse the embedded plan's image data. A preview never needs BGM or a URL.
mapImages(root).forEach((name,i)=>{
  const data=$('#img'+i).getAttribute('href').split(',')[1];
  files[name]=Uint8Array.from(atob(data),ch=>ch.charCodeAt(0));
});

let renderer,owner,controls,mode='scene',revision=0,home;
const resize=()=>{
  if(!owner||mode==='paths')return;
  const {clientWidth:w,clientHeight:h}=canvas;
  if(!w||!h)return;
  owner.w=w;owner.h=h;
  renderer.setSize(w,h,false);
  const camera=owner.depth?.camera;
  if(camera){camera.aspect=w/h;camera.updateProjectionMatrix();}
};
new ResizeObserver(resize).observe($('main'));

function clear(){
  controls?.dispose();
  owner?.gameFrame?.dispose();
  owner?.depth?.dispose();
  controls=owner=null;
}

function setAngle(radians){
  if(!controls)return;
  const camera=owner.depth.camera;
  controls.target.copy(home.focus);
  camera.position.copy(home.eye).sub(home.focus).applyAxisAngle(camera.up,radians).add(home.focus);
  controls.update();
}

// Suppress painted scenery while leaving the package and its motions intact.
function volumes(items){
  return items?.filter(o=>o.kind!=='plane').map(o=>o.kind==='gameFrame'
    ? {...o,objects:volumes(o.objects)}
    : {...o,src:undefined,repeat:undefined});
}

async function show(next,keepAngle=false){
  const current=++revision;
  const view=keepAngle&&controls&&{focus:controls.target.clone(),eye:owner.depth.camera.position.clone()};
  clear();
  const floor=floors[select?.selectedIndex??0];
  const spatial=floor.parts[0].map.scene||floor.parts[0].map.relief;
  mode=spatial?next:'paths';
  isolate.parentElement.hidden=mode!=='screen';
  for(const id of ['scene','screen','paths']){
    const button=$('#'+id);
    button.disabled=!spatial&&id!=='paths';
    button.setAttribute('aria-pressed',String(mode===id));
  }
  legend.hidden=mode!=='paths';
  // SVG elements lack a reflected HTML hidden property.
  plan.toggleAttribute('hidden',mode!=='paths');
  $('main').hidden=$('.controls').hidden=$('footer').hidden=mode==='paths';
  if(mode==='paths')return;
  $('#problem').hidden=true;
  $('#stats').textContent='正在搭建模型…';
  try{
    const source={map:runtimeMap(solid.checked?structuredClone(root):root),files};
    if(!layout)source.assets=await decodeAssets([root],files);
    const {map,assets}=await floorView(source,floor.id);
    if(current!==revision)return;
    if(!renderer){
      renderer=new T.WebGLRenderer({canvas,antialias:true});
      renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
    }
    const parts=map.parts??[{map}];
    const objects=parts.flatMap(p=>p.map.scene.objects??[]);
    if(solid.checked){
      for(const part of parts){
        const {scene}=part.map;
        part.map.scene={...scene,objects:volumes(scene.objects)};
      }
      if(map.gameFrame?.objects)map.gameFrame={...map.gameFrame,objects:volumes(map.gameFrame.objects)};
    }
    owner={renderer,map,assets,players:new Map(),zoom:1,overview:false,effectsTime:0};
    resize();
    const depth=owner.depth=new Stage(owner,map.scene);
    const camera=depth.camera;
    controls=new OrbitControls(camera,canvas);
    controls.maxPolarAngle=Math.PI*.495;
    controls.minDistance=1;controls.maxDistance=280;
    controls.target.copy(depth.focus);
    if(mode==='screen'){
      if(isolate.checked)depth.scene.traverse(o=>{
        if(o.isMesh||o.isSprite||o.isPoints||o.isLine)o.visible=false;
      });
      const screen=owner.gameFrame=gameFrame(owner,false);
      screen.update('0'.repeat(1024),'绘画中','3 个字','画师 · 预览');
      screen.time(90);
      const glass=screen.model;
      glass.updateWorldMatrix(true,false);
      const bounds=new T.Box3().setFromObject(glass,true);
      const center=bounds.getCenter(new T.Vector3()),size=bounds.getSize(new T.Vector3());
      const distance=Math.max(size.y,size.x/camera.aspect)*.68/Math.tan(T.MathUtils.degToRad(camera.fov/2))+size.z*.4;
      controls.maxDistance=Math.max(controls.maxDistance,distance*2);
      camera.position.set(.42,.22,1).normalize().applyQuaternion(glass.getWorldQuaternion(new T.Quaternion()))
        .multiplyScalar(distance).add(center);
      controls.target.copy(center);
      const frame=objects.find(o=>o.kind==='gameFrame')??map.gameFrame;
      $('#stats').textContent=frame?.objects?'自定义机身 · '+frame.objects.length+' 件':'公共机身';
    }else{
      const scenery=objects.filter(o=>o.kind!=='gameFrame');
      const planes=scenery.filter(o=>o.kind==='plane').length;
      const builtins=parts.reduce((sum,p)=>sum+(p.map.scene.parts?.length??0)+(p.map.scene.sites?.length??0),0);
      const sheets=solid.checked?'已隐藏平面 ':'平面 ';
      $('#stats').textContent='几何体 '+(scenery.length-planes)+'　'+sheets+planes+'　内置部件及楼房 '+builtins;
    }
    home={focus:controls.target.clone(),eye:camera.position.clone()};
    if(view){
      controls.target.copy(view.focus);
      camera.position.copy(view.eye);
      controls.update();
    }else setAngle(0);
  }catch(err){
    if(current!==revision)return;
    show('paths');
    $('#problem').textContent='三维预览未启动，请检查 WebGL 2。'+err.message;
    $('#problem').hidden=false;
  }
}

let previous=0;
function animate(ms){
  requestAnimationFrame(animate);
  if(!controls||document.hidden)return;
  const dt=Math.min(.1,(ms-previous)/1000);
  previous=ms;
  const depth=owner.depth;
  depth.focus.copy(controls.target);
  depth.distance=depth.camera.position.distanceTo(depth.focus);
  depth.scene.fog.near=depth.distance-depth.fogRange[0];
  depth.scene.fog.far=depth.distance+depth.fogRange[1];
  depth.camera.far=Math.max(340,depth.distance+150);
  depth.camera.updateProjectionMatrix();
  owner.effectsTime+=dt;
  owner.gameFrame?.step(dt);
  depth.moving.update(owner.effectsTime);
  depth.draw(owner.effectsTime,dt);
}
for(const id of ['scene','screen','paths'])$('#'+id).onclick=()=>show(id);
$('#reset').onclick=()=>setAngle(0);
$('#side').onclick=()=>setAngle(Math.PI/2);
$('#back').onclick=()=>setAngle(Math.PI);
solid.onchange=isolate.onchange=()=>show(mode,true);
select?.addEventListener('change',()=>show(mode==='paths'?'scene':mode));
show('scene');
requestAnimationFrame(animate);
