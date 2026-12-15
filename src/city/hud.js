import { BOARD_LABEL } from '../../shared/owmap.js';
import { tiles, grid } from './ui/manifest.json';

export function icon(name){
  const [cols,rows]=grid,index=tiles.indexOf(name);
  return `<i class="pixel-icon" aria-hidden="true" style="background-position:${index%cols*100/(cols-1)}% ${Math.floor(index/cols)*100/(rows-1)}%"></i>`;
}

export const $=s=>document.querySelector(s);
export const el=(tag,text,cls)=>{
  const e=document.createElement(tag);
  if(text!=null)e.textContent=text;
  if(cls)e.className=cls;
  return e;
};
export function button(label,onClick,cls=''){
  const e=el('button',label,cls);
  e.onclick=onClick;
  return e;
}
const action=(id,k,label,disabled=false)=>
  `<button id="${id}" title="${disabled?'暂未开放':label}" ${disabled?'disabled':''}><span>${icon(k)}</span>${label}</button>`;
export function mount(){
  $('#app').innerHTML=`
    <canvas id="world" aria-label="游戏地图"></canvas>
    <div id="labels"></div><div id="pins"></div><span id="goal" hidden></span>
    <header id="plaque">
      <button id="profile" aria-label="我的角色" title="修改角色和昵称"><canvas width="32" height="32"></canvas>${icon('pencil')}</button>
      <button id="place" title="地图导航"><strong id="mapName">正在连接</strong>
        <small><i></i><span id="presence">正在抵达</span></small></button>
      <button id="copyRoom" hidden>房间号 <b id="roomNumber"></b><span class="copy-label">${icon('copy')}点击复制</span></button>
      <section id="roomMembers" hidden aria-label="房间成员">
        <div><button id="toggleMembers" aria-expanded="true" aria-controls="playerList">房间成员</button>
          <button id="roomRules" aria-label="房间设置">设置</button></div>
        <ul class="room-list" id="playerList"></ul>
      </section>
    </header>
    <nav id="tools" aria-label="常用功能">
      ${action('album','album','画册')}${action('workshop','shop','工坊')}
      ${action('navigate','compass','导航')}${action('friends','friends','好友',true)}
    </nav>
    <section id="chatPanel" hidden>
      <div class="row"><b>房间聊天</b><button id="closeChat" aria-label="收起聊天">${icon('close')}</button></div>
      <div id="messages" role="log"></div>
      <form><input id="say" placeholder="和大家打个招呼…" maxlength="200" autocomplete="off" aria-label="聊天消息"><button aria-label="发送">${icon('enter')}</button></form>
    </section>
    <button id="chat" aria-label="房间聊天">${icon('chat')}<span>说点什么…</span><kbd>Enter</kbd></button>
    <div id="walkHint">点击地面行走 · 滚轮缩放</div>
    <div id="actions">
      <button id="emote" aria-controls="posePanel" aria-expanded="false" aria-label="表情与动作" title="表情与动作 · B">${icon('smile')}</button>
      <button id="free">${icon('brush')}涂鸦</button>
      <button id="game">${icon('game')}${BOARD_LABEL}</button>
    </div>
    <section id="posePanel" aria-label="表情与动作" hidden></section>
    <button id="interact" hidden></button>
    <div id="preview" hidden><button id="exit">退出预览</button><button id="entries">编辑入口</button><button id="exportMap">导出地图</button><button id="publish" class="gold">发布地图</button></div>
    <div id="fog"><div>${icon('boat')}<span>正在渡江</span></div></div>
    <dialog id="dialog" aria-labelledby="title"><div class="heading"><h2 id="title"></h2><button id="close" aria-label="关闭">${icon('close')}</button></div><div id="body"></div></dialog>
    <div id="notice" popover="manual" role="status"></div>`;
}
let timer;
export function toast(message){
  const e=$('#notice');
  e.textContent=message;
  e.showPopover();
  clearTimeout(timer);
  timer=setTimeout(()=>e.hidePopover(),3100);
}

export function row(...nodes){
  const r=el('div',null,'row');r.append(...nodes);return r;
}

// Keep the editor intact under the prompt. Escape and the first button cancel.
export function confirmChange(message,action){
  const prompt=el('dialog',null,'confirm-change');
  prompt.setAttribute('role','alertdialog');
  prompt.setAttribute('aria-label',message);
  const controls=row(button('取消',()=>prompt.close()),button(action,()=>prompt.close('ok'),'gold'));
  prompt.append(el('p',message),controls);
  document.body.append(prompt);
  return new Promise(resolve=>{
    prompt.onclose=()=>{
      prompt.remove();
      resolve(prompt.returnValue==='ok');
    };
    prompt.showModal();
  });
}

export function filePicker(label,accept,cb){
  const pick=el('input');pick.type='file';pick.accept=accept;pick.hidden=true;
  pick.onchange=async()=>{
    try{if(pick.files[0])await cb(pick.files[0]);}catch(err){toast(err.message);}
    pick.value='';
  };
  const box=row(button(label,()=>pick.click()),pick);
  return box;
}
