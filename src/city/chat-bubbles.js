import { $, el } from './hud.js';

// Attach speech to the projected nameplate so both cameras and custom avatars
// use the same anchor. The room log remains the accessible, full-length copy.
export class ChatBubbles {
  constructor(scene) {
    this.scene=scene;
    this.active=new Map();
    this.panel=$('#chatPanel');
    this.preview=$('#whisper');
  }

  invalidateLayout(){
    this.log=this.alert=null;
  }

  remove(id) {
    const item=this.active.get(id);
    if(!item)return;
    clearTimeout(item.timer);
    item.node.remove();
    this.active.delete(id);
  }

  clear() {
    for(const id of this.active.keys())this.remove(id);
  }

  show({id,text,privateCode}) {
    if(!this.scene.players.get(id)?.label)return false;
    this.remove(id);
    const node=el('span',null,'chat-bubble');
    if(privateCode)node.dataset.private=privateCode;
    node.setAttribute('aria-hidden','true');
    const message=el('span',text);
    message.dir='auto';
    node.append(message);
    const life=Math.min(10000,5000+Array.from(text).length*60);
    node.style.setProperty('--life',life+'ms');
    this.active.set(id,{node,timer:setTimeout(()=>this.remove(id),life)});
    this.layout();
    return node.style.visibility!=='hidden';
  }

  layout() {
    if(!this.active.size)return;
    const {players,w,h}=this.scene;
    const placed=[];
    // The expanded log can reach the speaker's name on a narrow phone.
    if(this.panel.hidden)this.log=null;
    else{
      if(this.log?.w!==w || this.log?.h!==h)this.log={w,h,box:this.panel.getBoundingClientRect()};
      placed.push(this.log.box);
    }
    if(this.preview.hidden)this.alert=null;
    else{
      if(this.alert?.w!==w||this.alert?.h!==h)this.alert={w,h,box:this.preview.getBoundingClientRect()};
      placed.push(this.alert.box);
      placed.sort((a,b)=>b.bottom-a.bottom);
    }
    // The newest line stays closest to its speaker. Lift older messages when
    // two players meet, and keep the tail pointing at its original anchor.
    for(const [id,item] of [...this.active].reverse()){
      const label=players.get(id)?.label;
      if(!label){this.remove(id);continue;}
      const {node}=item;
      const art=label.querySelector('.held-art');
      if(node.parentNode!==label || item.w!==w || item.h!==h || art!==item.art){
        if(node.parentNode!==label)label.append(node);
        // Only measure on a new message, resize, costume or held-art change.
        Object.assign(item,{w,h,art,width:node.offsetWidth,height:node.offsetHeight,
          gap:label.offsetHeight+12,artHeight:art?art.offsetHeight+14:0});
      }
      const x=parseFloat(label.style.left), y=parseFloat(label.style.top);
      const onScreen=x>=0&&x<=w&&y>0&&y<=h;
      node.style.visibility=onScreen?'visible':'hidden';
      if(!onScreen)continue;
      const left=Math.max(8,Math.min(w-item.width-8,x-item.width/2));
      const right=left+item.width;
      const base=y-item.gap;
      let bottom=base-item.artHeight;
      for(const box of placed){
        if(right+6>box.left && left<box.right+6 && bottom+12>box.top && bottom-item.height<box.bottom+12){
          bottom=box.top-12;
        }
      }
      if(bottom-item.height<6 && placed.length){
        node.style.visibility='hidden';
        continue;
      }
      bottom=Math.max(bottom,item.height+6);
      placed.push({left,right,top:bottom-item.height,bottom});
      placed.sort((a,b)=>b.bottom-a.bottom);
      const shift=left+item.width/2-x, rise=base-bottom;
      if(shift!==item.shift)node.style.setProperty('--shift',shift+'px');
      if(rise!==item.rise)node.style.setProperty('--rise',rise+'px');
      item.shift=shift;
      item.rise=rise;
    }
  }
}
