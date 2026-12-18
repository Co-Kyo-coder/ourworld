import { t } from '../i18n.js';
import { bearing } from '../../shared/protocol.js';
import { canWalk } from '../../shared/owmap.js';
import { onLanding } from '../../shared/stitch.js';
import { findPath } from './path.js';
import { $, el, toast, button } from './hud.js';

const dirs={KeyW:[0,-1],KeyS:[0,1],KeyA:[-1,0],KeyD:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const canCross=(g,p)=>onLanding(p,g.rect)&&canWalk(g.destination,p.x,p.y);
export function walker(scene,{send,use,blocked,stairs,switching}){
  const keys=new Set(), pins=[];
  const canvas=$('#world'), action=$('#interact'), goal=$('#goal');
  let route=[],onArrival,nearest,lastSend=0,dirty=false;
  let touch,tappedPlayer,replanIn=0;
  const movingTarget=q=>q.matchScreen?q:scene.depth?.moving?.targets.get(q);
  const target=q=>movingTarget(q)??q;
  function stop(){
    keys.clear();route=[];onArrival=null;touch=null;goal.hidden=true;
  }
  function pinsForMap(continuing=false){
    if(!continuing)stop();
    route=[];onArrival=null;dirty=false;goal.hidden=true;
    nearest=null;action.hidden=true;pins.length=0;$('#pins').replaceChildren();
    for(const p of scene.map.points){
      const b=button('',()=>moveTo(p,true),'pin '+p.kind);
      b.setAttribute('aria-label',p.label);
      b.dataset.point=p.id;
      b.style.animationDelay=(-pins.length*.39)+'s';
      $('#pins').append(b);pins.push([p,b]);
    }
    for(const gate of scene.map.gates??[]){
      const b=button('↕',()=>takeStairs(gate),'pin stairs');
      b.title=t('楼梯 · {name}',{name:gate.label});
      b.setAttribute('aria-label',b.title);
      $('#pins').append(b);pins.push([gate,b]);
    }
    // A keypress can arrive before the first animation callback on room
    // changes. Resolve arrival actions and the projected pin locations now.
    previewPoints();
  }
  function sendPosition(now=performance.now()){
    const {x,y,dir}=scene.me;
    send({type:'move',x,y,dir,floor:scene.map.id});
    dirty=false;lastSend=now;
  }
  function takeStairs(gate){
    if(!scene.me||switching())return;
    if(!canCross(gate,scene.me))return moveTo(gate);
    if(dirty)sendPosition();
    stairs(gate.to);
  }
  function moveTo(q,interact=false){
    if(!scene.me||q.removed)return;
    stop();
    scene.overview=false;
    const moving=movingTarget(q);
    const destination=moving??q;
    if(interact && dist(scene.me,destination)<=q.r) return use(q);
    const path=findPath(scene.map,scene.me,destination,moving?q.r:undefined);
    if(!path) return toast(t('这里走不到，试试旁边的石板路'));
    route=path;
    replanIn=.3;
    if(interact)onArrival=q;
    goal.hidden=!route.length;
  }
  function previewPoints(){
    const {me,map}=scene;
    let found;
    for(const [p,b] of pins){
      if(p.kind==='board'&&scene.gameFrame){b.hidden=true;continue;}
      if(p.kind==='stairs'){
        const pos=scene.position(b,p.x,p.y);
        b.hidden=!!pos?.behind;
        continue;
      }
      const d=dist(target(p),me);
      if(d<=p.r&&(!found||d<dist(target(found),me)))found=p;
      const hints=scene.depth?.hints;
      b.hidden=!!(hints && !hints.has(p.kind) && !p.fixture && !scene.overview && d>p.r*1.5);
      if(b.hidden)continue;
      if(scene.depth){
        const {x,y,behind}=scene.depth.place(b,p.x,p.y,.42,p);
        b.hidden=behind||x<0||x>scene.w||y<0||y>scene.h;
      }else{
        const a=p.display, box=scene.fixtures?.hits.get(p);
        const x=a?a.x+a.w*.83:box?box.max.x*.8+box.min.x*.2:p.x;
        const y=a?a.y+a.h*.17:box?-box.max.y*.8-box.min.y*.2:p.y-32*map.scale;
        scene.position(b,x,y);
      }
    }
    const screen=scene.gameFrame?.point;
    if(screen&&dist(screen,me)<=screen.r&&(!found||dist(found,me)>64))found=screen;
    action.title=found?.title??'';
    if(nearest!==found){
      nearest=found;
      if(found) {
        action.replaceChildren(el('kbd','F'),el('span',found.label));
        action.onclick=()=>{stop();use(found);};
      }
    }
    action.hidden=blocked()||scene.overview||!found||!!route.length;
    action.classList.toggle('raised',!scene.depth&&(me.y-scene.top)*scene.ppu>scene.h-140);
    if(route.length){const last=route.at(-1);scene.position(goal,last.x,last.y);}
  }
  function manual(p,x,y,dt){
    const m=scene.map;
    if(scene.depth){
      const a=scene.depth.yaw,c=Math.cos(a),s=Math.sin(a);
      [x,y]=[c*x+s*y,c*y-s*x];
    }
    const d=dt*269*m.scale/Math.max(1,Math.hypot(x,y));
    const steps=Math.ceil(d/2)||1;
    const dx=x*d/steps,dy=y*d*(scene.depth ? .65 : .72)/steps;
    for(let i=0;i<steps;i++){
      if(canWalk(m,p.x+dx,p.y+dy)){p.x+=dx;p.y+=dy;}
      else if(canWalk(m,p.x+dx,p.y))p.x+=dx;
      else if(canWalk(m,p.x,p.y+dy))p.y+=dy;
    }
  }
  function tick(dt){
    const p=scene.me;
    if(switching())return;
    const {x,y}=p;
    if(blocked()||onArrival?.removed)stop();
    // Follow the ground projection, never the airborne model's height. Avoid
    // running a full path search every frame for small, idle oscillations.
    const moving=onArrival&&movingTarget(onArrival);
    if(moving){
      replanIn-=dt;
      if(dist(p,moving)<=onArrival.r)route=[];
      else if(!route.length || (replanIn<=0&&dist(route.at(-1),moving)>onArrival.r)){
        const next=findPath(scene.map,p,moving,onArrival.r);
        if(!next){
          stop();
          toast(t('这里走不到，试试旁边的石板路'));
        }else{
          route=next;
          replanIn=.3;
          goal.hidden=!route.length;
        }
      }
    }
    if(keys.size||touch?.drag){
      let dx=0,dy=0;
      for(const k of keys){dx+=dirs[k][0];dy+=dirs[k][1];}
      if(touch?.drag){dx=touch.dx;dy=touch.dy;}
      manual(p,dx,dy,dt);
    }else if(route.length){
      let left=dt*270*scene.map.scale;
      while(left>0&&route.length){
        const q=route[0],dx=q.x-p.x,dy=q.y-p.y;
        const step=Math.hypot(dx,dy/(scene.depth ? .65 : .72));
        if(step<=left){p.x=q.x;p.y=q.y;route.shift();left-=step;}
        else {p.x+=dx*left/step;p.y+=dy*left/step;break;}
      }
    }
    // A long frame can span the whole landing. Stop on it, without moving
    // the player to an artificial spawn or bouncing back on the next frame.
    let crossing;
    if(scene.map.gates?.length&&(x!==p.x||y!==p.y)){
      const n=Math.ceil(Math.hypot(p.x-x,p.y-y)/2);
      for(let i=1;i<=n;i++){
        const q={x:x+(p.x-x)*i/n,y:y+(p.y-y)*i/n};
        crossing=scene.map.gates.find(g=>canCross(g,q)&&!canCross(g,{x,y}));
        if(crossing&&canWalk(scene.map,q.x,q.y)){Object.assign(p,q);break;}
        crossing=null;
      }
    }
    p.moving=p.x!==x||p.y!==y;
    if(p.moving){
      p.sprite.userData.pose=null;
      p.dir=bearing(p.x-x,(p.y-y)/.72);
      dirty=true;
    }
    if(moving&&onArrival&&dist(p,moving)<=onArrival.r)route=[];
    const now=performance.now();
    if(dirty&&(crossing||!p.moving||now-lastSend>61||!route.length&&onArrival))sendPosition(now);
    if(crossing){
      route=[];onArrival=null;goal.hidden=true;
      stairs(crossing.to);
      return;
    }
    if(!route.length){
      goal.hidden=true;
      if(onArrival){
        const q=onArrival;
        if(dist(p,target(q))<=q.r){onArrival=null;use(q);}
        else if(!moving)onArrival=null;
      }
    }
    scene.align(false,dt);
    previewPoints();
  }
  function zoom(step){
    scene.overview=false;
    scene.zoom=Math.min(2.2,Math.max(scene.depth ? .78 : 1,scene.zoom+step));
  }
  function rotate(step){
    if(!scene.depth||(scene.depth.lockYaw&&step))return;
    scene.overview=false;
    scene.depth.goalYaw=step?Math.max(-.77,Math.min(.77,scene.depth.goalYaw+step)):scene.depth.homeYaw;
    if(!step)scene.depth.tilt=0;
  }
  function orbit(dx,dy){
    if(scene.depth.lockYaw&&!dy)return;
    scene.overview=false;
    if(dx)rotate(-dx*.005);
    scene.depth.tilt=Math.max(-.19,Math.min(.48,scene.depth.tilt+dy*.003));
  }
  canvas.addEventListener('wheel',e=>{
    if(!blocked()){e.preventDefault();zoom(e.deltaY>0?-.12:.12);}
  },{passive:false});
  canvas.oncontextmenu=e=>{if(scene.depth)e.preventDefault();};
  canvas.onpointerdown=e=>{
    tappedPlayer=null;
    if(blocked()||!scene.me)return;
    if(!e.isPrimary){
      if(e.pointerType!=='touch'||!scene.depth||!touch||touch.pair)return;
      touch.x=touch.lastX??touch.x;touch.y=touch.lastY??touch.y;
      touch.pair={id:e.pointerId,x:e.clientX,y:e.clientY};
      touch.drag=false;
    }else{
      touch={id:e.pointerId,x:e.clientX,y:e.clientY,orbit:e.button===2&&!!scene.depth};
    }
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if(touch?.pair){
      const a=touch,b=touch.pair;
      const finger=a.id===e.pointerId?a:b.id===e.pointerId?b:null;
      if(!finger)return;
      const before=dist(a,b);
      orbit((e.clientX-finger.x)*.5,(e.clientY-finger.y)*.5);
      finger.x=e.clientX;finger.y=e.clientY;
      if(before>20)zoom(scene.zoom*(dist(a,b)/before-1));
      return;
    }
    if(touch?.id!==e.pointerId)return;
    const x=e.clientX-touch.x,y=e.clientY-touch.y;
    if(touch.orbit){
      orbit(x,y);
      touch.x=e.clientX;touch.y=e.clientY;
      return;
    }
    touch.lastX=e.clientX;touch.lastY=e.clientY;
    if(Math.hypot(x,y)>10||touch.drag){
      route=[];onArrival=null;scene.overview=false;
      Object.assign(touch,{dx:x/32,dy:y/32,drag:true});
    }
  };
  canvas.onpointercancel=()=>touch=null;
  // Wait for the completed click so a touch's synthesized mouse events
  // cannot land inside the newly opened dialog or steal input focus.
  canvas.onclick=()=>{
    if(tappedPlayer&&!blocked())scene.selectPlayer(tappedPlayer);
    tappedPlayer=null;
  };
  canvas.onpointerup=e=>{
    if(touch?.pair){touch=null;return;}
    if(touch?.id!==e.pointerId)return;
    const click=!touch.drag&&!touch.orbit;
    touch=null;
    if(!click)return;
    const player=e.button===0&&scene.playerAt(e.clientX,e.clientY);
    if(player){
      stop();
      tappedPlayer=player.id;
      return;
    }
    if(scene.gameFrame?.hit(e.clientX,e.clientY)){
      stop();
      return use(scene.gameFrame.point);
    }
    if(scene.depth){
      const q=scene.depth.pick(e.clientX,e.clientY);
      if(q?.site)moveTo(q.site,true);
      else if(q)moveTo(q);
      return;
    }
    const q=scene.coords(e.clientX,e.clientY);
    const hit=scene.map.points.find(p=>{
      const box=scene.fixtures?.hits.get(p);
      if(box)return q.x>=box.min.x&&q.x<=box.max.x&&-q.y>=box.min.y&&-q.y<=box.max.y;
      const d=p.display;
      if(d)return q.x>=d.x&&q.y>=d.y&&q.x<=d.x+d.w&&q.y<=d.y+d.h;
      return Math.abs(q.x-p.x)<p.r*.88&&q.y<p.y+10&&q.y>p.y-100*scene.map.scale;
    });
    if(hit)moveTo(hit,true);else moveTo(q);
  };
  addEventListener('keydown',e=>{
    if(blocked()||e.ctrlKey||e.metaKey||e.altKey||!scene.me)return;
    if(dirs[e.code]){
      e.preventDefault();keys.add(e.code);route=[];onArrival=null;scene.overview=false;
    }
    if(e.repeat)return;
    if(e.code==='KeyQ')rotate(-.32);
    if(e.code==='KeyE')rotate(.32);
    if(e.code==='KeyR')rotate(0);
    if(e.code==='KeyF'&&nearest){stop();use(nearest);}
    if(e.code==='KeyM'){scene.overview=!scene.overview;}
    if(e.code==='Equal')zoom(.15);
    if(e.code==='Minus')zoom(-.15);
    if(e.code==='Escape'){stop();scene.overview=false;}
  });
  addEventListener('keyup',e=>keys.delete(e.code));
  addEventListener('blur',stop);
  return {tick,stop,pinsForMap,moveTo,takeStairs,zoom,rotate};
}
