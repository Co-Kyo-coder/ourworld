import { locale, t } from '../i18n.js';
import { FRAME } from '../../shared/avatar.js';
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
  `<button id="${id}" title="${disabled?t('暂未开放'):label}" ${disabled?'disabled':''}><span>${icon(k)}</span>${label}</button>`;
export function mount(){
  document.documentElement.lang=locale;
  const description=$('meta[name=description]');
  description.content=t(description.content);
  if(locale==='en')document.title='OurWorld';
  $('#app').innerHTML=`
    <canvas id="world" aria-label="${t('游戏地图')}"></canvas>
    <div id="labels"></div><div id="pins"></div><span id="goal" hidden></span>
    <header id="plaque">
      <button id="profile" aria-label="${t('登录小镇')}" aria-describedby="profileName" title="${t('登录小镇')}">
        <canvas width="${FRAME}" height="${FRAME}"></canvas>
        <span><small>${t('登录')}</small><strong id="profileName" dir="auto"></strong></span>
        ${icon('pencil')}
      </button>
      <section id="roomInfo" aria-label="${t('房间信息')}">
        <button id="place" title="${t('地图导航')}"><strong id="mapName">${t('正在连接')}</strong>
          <small><i></i><span id="presence">${t('正在抵达')}</span></small></button>
        <button id="copyRoom" hidden>${t('房间号')} <b id="roomNumber"></b><span class="copy-label">${icon('copy')}${t('点击复制')}</span></button>
        <div id="roomStatus" hidden>
          <span id="roomPhase" role="status"></span><button id="roomDetails">${t('房间设置')}</button>
          <button id="toggleMembers" aria-expanded="false" aria-controls="playerList" title="${t('房间成员')}" aria-label="${t('房间成员')}" aria-describedby="matchCounts">
            <span id="matchCounts" aria-live="polite" aria-atomic="true">
              <span>${t('参赛')} <b id="playerCount"></b></span>
              <span>${t('旁观')} <b id="spectatorCount"></b></span>
            </span>
          </button>
          <button id="matchAction"></button>
        </div>
        <ul class="room-list" id="playerList" aria-label="${t('房间成员')}" hidden></ul>
      </section>
    </header>
    <nav id="tools" aria-label="${t('常用功能')}">
      ${action('album','album',t('画册'))}${action('workshop','shop',t('工坊'))}${action('community','gallery',t('社区'))}
      ${action('navigate','compass',t('导航'))}${action('friends','friends',t('好友'))}
    </nav>
    <audio id="bgm" preload="none" hidden></audio>
    <div class="preferences">
    <button id="music" aria-label="${t('背景音乐')}">♫</button>
    <label class="language-picker"><select id="language" aria-label="${t('语言')}">
      <option value="zh-CN" lang="zh-CN">简体中文</option><option value="en" lang="en">English</option>
    </select></label></div>
    <section id="chatPanel" hidden>
      <div class="row">
        <b id="roomChatTitle">${t('房间聊天')}</b>
        <select id="chatTarget" aria-label="${t('发送对象')}" hidden></select>
        <button id="backFriends" hidden title="${t('返回好友')}" aria-label="${t('返回好友')}">${icon('friends')}</button>
        <button id="closeChat" aria-label="${t('收起聊天')}">${icon('close')}</button>
      </div>
      <div id="messages" role="log"></div>
      <div class="friend-log" role="log" data-empty="${t('还没有消息，打个招呼吧。')}" hidden></div>
      <form><input id="say" placeholder="${t('和大家打个招呼…')}" maxlength="200" autocomplete="off" aria-label="${t('聊天消息')}"><button aria-label="${t('发送')}">${icon('enter')}</button></form>
    </section>
    <button id="chat" aria-label="${t('房间聊天')}">${icon('chat')}<span>${t('说点什么…')}</span><kbd>Enter</kbd></button>
    <button id="whisper" hidden aria-live="polite"><b></b><bdi></bdi><span>${t('回复')}</span></button>
    <div id="walkHint">${t('点击地面行走 · 滚轮缩放')}</div>
    <div id="actions">
      <button id="emote" aria-controls="posePanel" aria-expanded="false" aria-label="${t('表情与动作')}" title="${t('表情与动作 · B')}">${icon('smile')}</button>
      <button id="free">${icon('brush')}${t('涂鸦')}</button>
      <button id="game" hidden title="${t('比赛设置')}">${icon('game')}${t('你画我猜')}</button>
    </div>
    <section id="posePanel" aria-label="${t('表情与动作')}" hidden></section>
    <button id="interact" hidden></button>
    <div id="preview" hidden><button id="exit">${t('退出预览')}</button><button id="entries">${t('编辑入口')}</button><button id="exportMap">${t('导出地图')}</button><button id="publish" class="gold">${t('发布地图')}</button></div>
    <div id="fog"><div>${icon('boat')}<span>${t('正在渡江')}</span></div></div>
    <dialog id="dialog" aria-labelledby="title"><div class="heading"><h2 id="title"></h2><button id="close" aria-label="${t('关闭')}">${icon('close')}</button></div><div id="body"></div></dialog>
    <div id="notice" popover="manual" role="status"></div>`;
  const picker=$('#language');
  picker.value=locale;
  picker.onchange=()=>{
    localStorage.setItem('ow-language',picker.value);
    location.reload();
  };
}
let timer;
export function toast(message){
  const e=$('#notice');
  e.textContent=t(message);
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
  const controls=row(button(t('取消'),()=>prompt.close()),button(action,()=>prompt.close('ok'),'gold'));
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
