import { createLens, outline } from './depth/lens.js';
import { ChatBubbles } from './chat-bubbles.js';
import { buildFixtures } from './fixtures.js';
import * as T from 'three';
import { AVATAR_COLORS } from '../avatar-art.js';
import { animatePlayer, playerSprite } from '../avatars.js';
import { atmosphere } from './effects.js';
import { renderArt } from './pixel-editor.js';
import { Stage } from './depth/stage.js';

function texture(image,pixel=false){
  const t=new T.Texture(image);
  t.colorSpace=T.SRGBColorSpace;
  t.generateMipmaps=false;
  t.magFilter=t.minFilter=pixel?T.NearestFilter:T.LinearFilter;
  t.needsUpdate=true;
  return t;
}
function material(map,opacity=1){
  return new T.MeshBasicMaterial({map,transparent:true,depthTest:false,depthWrite:false,opacity});
}

function paintSlot({canvas,tex,slot},art){
  // Clamp the outer paper pixels across any margin. Even a very wide slot
  // needs just the original artwork and one extra pixel on each side.
  const [w,h]=slot.size, side=Math.min(w,h);
  const size=art.width+2;
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#f8edda';
  ctx.fillRect(0,0,size,size);
  ctx.drawImage(art,1,1);
  const scale=art.width/size/side;
  tex.repeat.set(w*scale,h*scale);
  tex.offset.set((1-tex.repeat.x)/2,(1-tex.repeat.y)/2);
}

// Project a geometry mask into the same UV space as its unclipped layer.
// The bridge rail can occlude passing feet without duplicating a texture.
function clippedGeometry(layer){
  const outline=layer.clip.map(([x,y])=>new T.Vector2(
    (x-layer.x)/layer.w-.5, .5-(y-layer.y)/layer.h));
  const g=new T.ShapeGeometry(new T.Shape(outline));
  const uv=g.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)+.5,uv.getY(i)+.5);
  return g;
}

function footTexture(self){
  const c=document.createElement('canvas');
  c.width=c.height=128;
  const g=c.getContext('2d');
  const shadow=g.createRadialGradient(64,64,0,64,64,63);
  shadow.addColorStop(0,'#0c1019db');
  shadow.addColorStop(.54,'#0c101996');
  shadow.addColorStop(1,'#0c101900');
  g.fillStyle=shadow; g.fillRect(0,0,128,128);
  if(self){
    g.strokeStyle='#ffd991';g.lineWidth=4;g.shadowColor='#ffa23a';g.shadowBlur=9;
    g.beginPath();g.arc(64,64,56,0,Math.PI*2);g.stroke();
  }
  return texture(c);
}

export class CityScene {
  constructor(canvas,labels,tick,selectPlayer) {
    this.labels=labels;
    this.selectPlayer=selectPlayer;
    this.flat=new URLSearchParams(location.search).get('flat')==='1';
    this.renderer=new T.WebGLRenderer({canvas,antialias:false,alpha:false});
    this.renderer.setClearColor(0x101b26);
    this.scene=new T.Scene();
    // Leave depth for tilted 3D props in otherwise flat maps.
    this.camera=new T.OrthographicCamera(-1,1,1,-1,1,4000);
    this.geometry=new T.PlaneGeometry(1,1);
    this.players=new Map();
    this.bubbles=new ChatBubbles(this);
    this.zoom=1;
    this.overview=false;
    this.effectsTime=0;
    this.reduce=matchMedia('(prefers-reduced-motion: reduce)');
    this.footprints=[footTexture(false),footTexture(true)];
    this.pixelBudget=2400000;
    this.resize=()=>{
      this.w=innerWidth;this.h=innerHeight;
      this.renderer.setPixelRatio(Math.min(devicePixelRatio,1.7,Math.sqrt(this.pixelBudget/(this.w*this.h))));
      this.renderer.setSize(this.w,this.h,false);
      if(this.map) this.align(true);
    };
    window.addEventListener('resize',this.resize);
    this.resize();
    let prev=0,slowFrames=0,paintedAt=0;
    this.renderer.setAnimationLoop(ms=>{
      const dt=Math.min(.16,Math.max(0,(ms-prev)/1000));prev=ms;
      if(!this.map || !this.me || document.hidden || this.paused) return;
      // Keep the overlays crisp and reduce the fill cost of the world only
      // after sustained low frame rates, ignoring one-off map uploads.
      if(this.depth&&this.pixelBudget>400000){
        slowFrames=dt>.048?slowFrames+(dt>.12?4:1):Math.max(0,slowFrames-2);
        if(slowFrames>=20){
          this.pixelBudget=Math.max(400000,this.renderer.domElement.width*this.renderer.domElement.height*.55);
          slowFrames=0;this.resize();
        }
      }
      if(!this.reduce.matches)this.effectsTime+=dt;
      this.depth?.moving.update(this.effectsTime);
      this.gameFrame?.step(dt);
      tick(dt);
      if(!this.me) return;
      // Throttle only painting in an unfocused window. Keep route progress,
      // room updates and input independent of the presentation rate.
      if(!document.hasFocus()&&ms-paintedAt<200&&this.paintedMap===this.map)return;
      this.paintedMap=this.map;
      paintedAt=ms;
      this.draw(dt);
      this.bubbles.layout();
    });
  }
  plane(rect,mat,order){
    const mesh=new T.Mesh(this.geometry,mat);
    mesh.scale.set(rect.w,rect.h,1);
    mesh.position.set(rect.x+rect.w/2,-rect.y-rect.h/2,0);
    mesh.renderOrder=order;
    this.scene.add(mesh);
    return mesh;
  }
  align(snap,dt=0){
    if(this.depth)return this.depth.align(snap,dt);
    const {width,height,spawn}=this.map;
    const focus=this.me||spawn;
    const fit=Math.min(this.w/width,this.h/height);
    const cover=Math.max(this.w/width,this.h/height);
    // On tall and ultrawide screens follow the player without losing the edges.
    const target=this.overview?fit:(this.gameFrame?Math.min(cover,this.w/(560*this.map.scale)):cover)*this.zoom;
    const factor=snap?1:1-Math.exp(-dt*10);
    this.ppu=snap?target:this.ppu+(target-this.ppu)*factor;
    const hx=this.w/(2*this.ppu), hy=this.h/(2*this.ppu);
    const bound=(v,half,size)=>half*2>=size?size/2:T.MathUtils.clamp(v,half,size-half);
    const lead=Math.min(hx*.38,Math.max(-hx*.38,(width/2-focus.x)*.93));
    const x=bound(focus.x+(hx<320?lead:0),hx,width),y=bound(focus.y-.28*hy,hy,height);
    const c=this.camera;
    c.position.set(snap?x:c.position.x+(x-c.position.x)*factor,snap?-y:c.position.y+(-y-c.position.y)*factor,2000);
    c.left=-hx;c.right=hx;c.top=hy;c.bottom=-hy;c.updateProjectionMatrix();
    this.left=c.position.x-hx;this.top=-c.position.y-hy;
  }
  position(el,x,y){
    if(this.depth)return this.depth.place(el,x,y,.09);
    el.style.left=Math.round((x-this.left)*this.ppu)+'px';
    el.style.top=Math.round((y-this.top)*this.ppu)+'px';
  }
  coords(x,y){return {x:x/this.ppu+this.left,y:y/this.ppu+this.top};}
  playerAt(x,y){
    if(this.players.size<2)return;
    const ray=new T.Raycaster();
    ray.setFromCamera({x:2*x/this.w-1,y:1-2*y/this.h},this.depth?.camera??this.camera);
    const sprites=[...this.players.values()].map(player=>player.sprite);
    const hits=ray.intersectObjects(sprites,false);
    if(!this.depth)hits.sort((a,b)=>b.object.renderOrder-a.object.renderOrder);
    for(const {object,uv} of hits){
      const {map,alphaTest}=object.material;
      if(!map.image)continue;
      // Match the displayed animation frame, excluding transparent margins.
      map.updateMatrix();
      map.transformUv(uv);
      if(!this.sample){
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=1;
        this.sample=canvas.getContext('2d',{willReadFrequently:true});
      }
      this.sample.clearRect(0,0,1,1);
      this.sample.drawImage(map.image,Math.floor(uv.x*map.image.width),Math.floor(uv.y*map.image.height),1,1,0,0,1,1);
      if(this.sample.getImageData(0,0,1,1).data[3]<alphaTest*255)continue;
      const player=this.players.get(object.userData.playerId);
      if(!player||player.npc||player===this.me)return;
      return player;
    }
  }
  setMap(map,assets,self){
    this.gameFrame?.dispose();
    this.gameFrame=null;
    this.bubbles.clear();
    for (const p of this.players.values()) this.drop(p);
    this.players.clear();
    this.me=null;
    this.depth?.dispose();this.depth=null;
    this.fx=null;
    this.flatLens?.dispose();this.flatLens=null;
    this.renderer.shadowMap.enabled=false;
    this.scene.children.forEach(o=>o.material.dispose());
    this.layers?.forEach(({obj})=>{if(obj.geometry!==this.geometry)obj.geometry.dispose();});
    this.fixtures?.mesh.geometry.dispose();
    this.fixtures=null;
    this.scene.clear();
    this.textures?.forEach(t=>t.dispose());
    this.textures=[];
    this.map=map;this.assets=assets;this.self=self;
    this.zoom=1;this.overview=false;
    if(map.scene&&!this.flat){
      this.frames=new Map();this.layers=[];
      for(const p of map.points){
        if(!p.display&&!p.slot)continue;
        const canvas=document.createElement('canvas'),tex=texture(canvas,true);
        this.textures.push(tex);
        this.frames.set(p.id,{canvas,tex,slot:p.slot});
      }
      this.depth=new Stage(this,map.scene);
      return;
    }
    const textures=new Map();
    for(const [path,img] of assets){
      const t=texture(img);
      this.textures.push(t);textures.set(path,t);
    }
    for(const bg of map.backgrounds??[{x:0,y:0,w:map.width,h:map.height,src:map.background}]){
      this.plane(bg,material(textures.get(bg.src)),0);
    }
    this.layers=map.layers.map(l=>{
      const obj=this.plane(l,material(textures.get(l.src),l.opacity),l.frontY==null?3:10+l.frontY);
      if(l.clip)obj.geometry=clippedGeometry(l);
      return {data:l,obj};
    });
    this.frames=new Map();
    for (const p of map.points) {
      if(!p.display) continue;
      const canvas=document.createElement('canvas');
      const tex=texture(canvas,true);
      this.textures.push(tex);
      // An empty frame keeps the background visible and marks its footprint.
      const mesh=this.plane(p.display,outline(material(tex,0)),4);
      this.frames.set(p.id,{canvas,tex,mesh});
    }
    this.fixtures=buildFixtures(this.scene,map);
    if(this.frames.size||this.fixtures)this.flatLens=createLens(this.renderer,{flat:true});
    this.fx=atmosphere(map,(...args)=>this.plane(...args));
    this.align(true);
  }
  picture(id,pixels){
    const frame=this.frames.get(id);
    if(!frame) return;
    if(this.depth)this.depth.picture(id,frame.tex,!!pixels);
    else frame.mesh.material.opacity=pixels?1:0;
    if(!pixels) return;
    const c=document.createElement('canvas');
    renderArt(c,pixels);
    if(frame.slot){
      paintSlot(frame,c);
      frame.tex.needsUpdate=true;
      return;
    }
    const {w,h}=this.map.points.find(p=>p.id===id).display;
    const paint=frame.canvas;
    paint.width=Math.round(w);paint.height=Math.round(h);
    const ctx=paint.getContext('2d');
    ctx.fillStyle='#f8edda';ctx.fillRect(0,0,w,h);
    const size=Math.min(w,h);
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(c,(w-size)/2,(h-size)/2,size,size);
    frame.tex.needsUpdate=true;
  }
  drop(p){
    (this.depth?.scene||this.scene).remove(p.sprite,p.foot,p.shadow);
    p.shadow.material.dispose();
    p.label?.remove(); p.sprite.material.map.dispose();p.sprite.material.dispose();p.foot.material.dispose();
  }
  roster(list) {
    list=list.filter(p=>!p.offline);
    // The stairs acknowledgement precedes the roster with new neighbours' coordinates.
    if(this.map.parts)list=list.filter(p=>p.id===this.self||(p.floor===this.map.id&&p.x!=null));
    const data=[...list,...(this.map.residents||[]).map((n,i)=>({
      ...n,id:'npc'+i,npc:true,color:AVATAR_COLORS[n.style]
    }))];
    const ids=new Set(data.map(item=>item.id));
    for(const [id,p] of this.players) if(!ids.has(id)){this.drop(p);this.players.delete(id);}
    for(const item of data){
      const mine=item.id===this.self;
      let p=this.players.get(item.id);
      if(p && (p.color!==item.color || p.avatar?.hash!==item.avatar?.hash || p.avatar?.sprite!==item.avatar?.sprite)){
        this.drop(p);p=null;
      }
      if(!p){
        const sprite=playerSprite(item);
        sprite.userData.playerId=item.id;
        sprite.children[0].visible=false;
        sprite.material.depthTest=sprite.material.depthWrite=false;
        this.scene.add(sprite);
        const foot=this.plane({x:0,y:0,w:1,h:1},material(this.footprints[+mine]),5);
        const shadowMat=material(sprite.material.map,.24);
        shadowMat.color.setHex(0x070c19);
        shadowMat.side=T.DoubleSide;
        const shadow=this.plane({x:0,y:0,w:1,h:1},shadowMat,4.5);
        shadow.matrixAutoUpdate=false;
        let label;
        if(!item.npc){
          label=document.createElement('span');
          label.className='nameplate'+(mine?' mine':'');
          label.dataset.skin=item.avatar?'custom':'builtin';
          const name=document.createElement(mine?'span':'button');
          name.textContent=item.name;
          name.dir='auto';
          if(!mine)name.onclick=()=>this.selectPlayer(item.id);
          label.append(name);
          this.labels.append(label);
        }
        p={...item,sprite,foot,shadow,label,tx:item.x,ty:item.y,step:0};
        this.depth?.attach(p);
        this.players.set(item.id,p);
        if(mine){
          this.me=p;this.align(true);
          // Position the nameplate before revealing the room. Avoid blocking
          // the join handshake on the GPU compiling the first draw.
          this.depth?.actor(p,0,this.effectsTime);
        }
      }else{
        if(p.name!==item.name){
          p.name=item.name;
          if(p.label)p.label.firstChild.textContent=p.name;
        }
        // Renaming an action or changing its speed can leave the PNG unchanged.
        p.avatar=item.avatar;
        if(!mine)Object.assign(p,{tx:item.x,ty:item.y,dir:item.dir});
      }
    }
    this.bubbles.layout();
  }
  move({id,x,y,dir}){
    const p=this.players.get(id);
    if(!p)return;
    p.sprite.userData.pose=null;
    if(p===this.me) Object.assign(p,{x,y});
    Object.assign(p,{tx:x,ty:y,dir});
  }
  draw(dt){
    const t=this.effectsTime, focus=this.me;
    for(const p of this.players.values()){
      if(!p.label)continue;
      const name=p.sprite.userData.pose?.action.name;
      if(name!==p.label.dataset.action){
        if(name)p.label.dataset.action=name;
        else delete p.label.dataset.action;
      }
    }
    if(this.depth)return this.depth.draw(t,dt);
    this.fixtures?.update(t);
    this.fx(t);
    for(const {data:l,obj} of this.layers){
      const fade=!l.clip&&l.frontY>focus.y&&focus.x>=l.x&&focus.x<=l.x+l.w&&focus.y>=l.y&&focus.y<=l.y+l.h;
      obj.material.opacity+=( (l.opacity??1)*(fade?.35:1)-obj.material.opacity)*Math.min(dt*11,1);
    }
    for(const p of this.players.values()){
      const {sprite,foot}=p;
      if(p!==focus){
        const dx=p.tx-p.x,dy=p.ty-p.y;
        p.moving=Math.hypot(dx,dy)>.6;
        const blend=1-Math.exp(-dt*18);
        p.x+=dx*blend; p.y+=dy*blend;
      }
      const w=112*this.map.scale*(.67+.43*p.y/this.map.height);
      const x=Math.round(p.x),y=Math.round(p.y);
      sprite.position.set(x,-y,0);
      sprite.scale.set(w,w,1);
      sprite.renderOrder=10+p.y;
      foot.position.set(x,-y+1,0);
      foot.scale.set(w*.75,w*.232,1);
      // Local bounce light on the actors. Keep the source sheet legible.
      sprite.material.color.setRGB(.83,.85,.92);
      let tilt=.18, length=.16, intensity=0;
      for (const l of this.map.lights){
        const dist=Math.hypot(x-l.x,y-w*.46-l.y);
        if(dist<l.r*1.9){
          const light=(1-dist/(l.r*1.9))*l.power;
          const c=new T.Color(l.color).multiplyScalar(light*2.7);
          sprite.material.color.add(c);
          tilt+=light*(x-l.x)/l.r*2.8;
          length+=light*(y-l.y)/l.r;
          intensity+=light;
        }
      }
      // Skew the current animation frame away from adjacent lights, pivoting
      // at the soles. The shadow shares the sprite's texture and UV offset.
      const sx=w*T.MathUtils.clamp(tilt,-.7,.7), sy=-w*T.MathUtils.clamp(length,.08,.43);
      const anchor=.5-sprite.center.y;
      p.shadow.material.opacity=.2+Math.min(.21,intensity);
      p.shadow.matrix.set(w, sx,0,x+sx*anchor, 0,sy,0,-y+sy*anchor, 0,0,1,0, 0,0,0,1);
      p.shadow.matrixWorldNeedsUpdate=true;
      animatePlayer(p,t,dt);
      if(p.label)this.position(p.label,x,y-w*.94);
    }
    if(this.flatLens)this.flatLens.draw(this.scene,this.camera,t);
    else this.renderer.render(this.scene,this.camera);
  }
}
