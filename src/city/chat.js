import { $,button,el,toast } from './hud.js';
import { t,locale } from '../i18n.js';

export function createChat({scene,reports,send,blocked,onOpen,onFocus,backToFriends}){
  const panel=$('#chatPanel'),toggle=$('#chat'),input=$('#say'),list=$('#messages');
  const submit=panel.querySelector('form button');
  const picker=$('#chatTarget'),log=$('#chatPanel .friend-log'),preview=$('#whisper');
  const drafts=new Map(),friends=new Map();
  let turn,lockReason='',target='',self,sending,timer;
  const placeholder=input.placeholder;
  input.onfocus=onFocus;
  // Release focus before the walker handles this same tap or drag.
  $('#world').addEventListener('pointerdown',()=>input.blur(),true);
  new ResizeObserver(()=>{
    preview.style.setProperty('--chat-height',panel.offsetHeight+'px');
    scene.bubbles.invalidateLayout();
  }).observe(panel);
  const privateLabel=text=>t('悄悄说：')+text;
  let roomPlaceholder=placeholder;
  function configure(){
    const personal=!!target;
    panel.classList.toggle('private-chat',personal);
    scene.bubbles.invalidateLayout();
    list.hidden=personal;
    log.hidden=$('#backFriends').hidden=!personal;
    picker.value=target;
    input.disabled=!personal&&!!lockReason;
    input.readOnly=personal&&!!sending;
    submit.disabled=input.disabled||input.readOnly;
    input.placeholder=personal?t('输入私聊消息'):roomPlaceholder;
    input.setAttribute('aria-label',personal?t('输入私聊消息'):t('聊天消息'));
    input.maxLength=personal||turn===undefined?200:24;
  }
  function channel(code){
    if(code===target)return;
    // A private draft must never become the next room message or guess.
    drafts.set(target,input.value);
    target=code;
    input.value=drafts.get(target)??'';
    log.replaceChildren();
    configure();
    if(code&&!send({type:'friends',action:'history',code}))toast(t('当前未连接房间'));
  }
  function setOpen(on,focus=true){
    scene.bubbles.invalidateLayout();
    panel.hidden=!on;
    toggle.hidden=on;
    if(!on){
      input.blur();
      channel('');
      return;
    }
    onOpen();
    toggle.classList.remove('unread');
    list.scrollTop=list.scrollHeight;
    if(focus)input.focus();
  }
  toggle.onclick=()=>setOpen(true);
  $('#closeChat').onclick=()=>setOpen(false);
  $('#backFriends').onclick=backToFriends;
  picker.onchange=()=>{
    if(picker.value)return direct(picker.value);
    channel('');
    setOpen(true);
  };
  function direct(code){
    if(!friends.has(code)||blocked())return;
    if(preview.dataset.code===code)preview.hidden=true;
    channel(code);
    setOpen(true);
  }
  function contacts(state){
    self=state?.code;
    friends.clear();
    const options=[new Option(t('房间聊天'),'')];
    for(const item of state?.list??[]){
      if(item.state!=='friend')continue;
      friends.set(item.code,item);
      options.push(new Option(privateLabel(item.name)+(item.unread?' ('+item.unread+')':''),item.code));
    }
    if(!state)sending=null;
    if(target&&!friends.has(target))setOpen(false);
    for(const code of drafts.keys())if(code&&!friends.has(code))drafts.delete(code);
    for(const node of list.querySelectorAll('[data-private]'))if(!friends.has(node.dataset.private))node.remove();
    for(const [id,item] of scene.bubbles.active){
      if(item.node.dataset.private&&!friends.has(item.node.dataset.private))scene.bubbles.remove(id);
    }
    if(!friends.has(preview.dataset.code))preview.hidden=true;
    picker.replaceChildren(...options);
    picker.value=target;
    picker.hidden=!friends.size;
    $('#roomChatTitle').hidden=!!friends.size;
  }
  panel.querySelector('form').onsubmit=e=>{
    e.preventDefault();
    const text=input.value.trim();
    if(input.disabled||input.readOnly||!text)return;
    if(target){
      if(!send({type:'friends',action:'chat',code:target,text}))return toast(t('当前未连接房间'));
      if(preview.dataset.code===target)preview.hidden=true;
      sending=target;
      submit.disabled=input.readOnly=true;
      return;
    }
    if(send({type:'chat',text,turn}))input.value='';
    else toast(t('当前未连接房间'));
  };
  document.addEventListener('keydown',e=>{
    if(blocked()||e.isComposing)return;
    if(e.key==='Escape'&&!panel.hidden)setOpen(false);
    if(e.key==='Enter'&&!e.target.closest('button,input,select,textarea')){
      e.preventDefault();
      if(panel.hidden)setOpen(true);
      else input.focus();
    }
  });
  function append(row){
    list.append(row);
    while(list.children.length>60)list.firstChild.remove();
    list.scrollTop=list.scrollHeight;
  }
  function receive(msg,session){
    const row=el('p');
    row.dataset.message=msg.messageId;
    row.dataset.sender=msg.id;
    row.append(el('b',msg.name+'　'),el('span',msg.text));
    if(session.reports&&msg.id!==session.id)row.append(reports.control('举报',msg.name+' · '+msg.text,{kind:'chat',target:msg.messageId}));
    append(row);
    const visible=scene.bubbles.show(msg);
    if(panel.hidden){
      toggle.classList.add('unread');
      if(!visible)toast(msg.name+' · '+msg.text.slice(0,48));
    }
  }
  function thread(entries){
    let through;
    for(const {sender,id,text,at} of entries){
      const mine=sender===self;
      const line=el('div',null,mine?'sent':'received');
      const stamp=new Date(at).toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit'});
      line.append(el('small',(mine?t('我'):friends.get(target).name)+' · '+stamp),el('bdi',text));
      log.append(line);
      if(!mine)through=id;
    }
    while(log.children.length>100)log.firstChild.remove();
    log.scrollTop=log.scrollHeight;
    if(through)send({type:'friends',action:'read',code:target,through});
  }
  function privateEvent({entry,history,code,error,player}){
    if(!entry&&!history){
      if(!error)drafts.delete(sending);
      const active=target===sending;
      sending=null;
      configure();
      if(active&&!error)input.value='';
      return;
    }
    const friend=friends.get(code);
    if(!friend)return;
    if(history){
      if(target!==code)return;
      log.replaceChildren();
      return thread(history);
    }
    const mine=entry.sender===self;
    const row=el('p');
    row.dataset.private=code;
    const label=privateLabel(mine?t('发给 {name}',{name:friend.name}):friend.name);
    row.append(button(label,()=>direct(code)),el('bdi',entry.text));
    append(row);
    if(target===code)thread([entry]);
    if(player)scene.bubbles.show({id:player,text:privateLabel(entry.text),privateCode:code});
    if(mine)return;
    if(panel.hidden)toggle.classList.add('unread');
    preview.dataset.code=code;
    preview.querySelector('b').textContent=label;
    preview.querySelector('bdi').textContent=entry.text;
    preview.onclick=()=>direct(code);
    preview.hidden=false;
    scene.bubbles.invalidateLayout();
    clearTimeout(timer);
    timer=setTimeout(()=>preview.hidden=true,9000);
  }
  function remove(id){
    const item=[...list.children].find(row=>row.dataset.message===id);
    if(item){scene.bubbles.remove(item.dataset.sender);item.remove();}
  }
  function clear(){
    for(const row of [...list.children])if(!row.dataset.private)row.remove();
    drafts.delete('');
    if(!target)input.value='';
    if(!list.children.length)toggle.classList.remove('unread');
  }
  function setMatch({guessTurn:next,relay,readOnly=''}={}){
    if(turn===next&&lockReason===readOnly)return;
    if(turn!==undefined||readOnly){
      drafts.delete('');
      if(!target)input.value='';
    }
    turn=next;
    lockReason=readOnly;
    roomPlaceholder=readOnly||(next===undefined?placeholder:relay?t('猜词只传给下一棒'):t('输入猜词'));
    configure();
    $('#chat span').textContent=readOnly?t('查看聊天'):next===undefined?t('说点什么…'):roomPlaceholder;
  }
  function dock(side){
    if(side){
      channel('');
      side.append(panel);
      setOpen(true,false);
    }else if(panel.closest('.ink-studio')){
      toggle.before(panel);
      setOpen(false);
    }
  }
  return {get open(){return !panel.hidden;},get typing(){return document.activeElement===input;},
    close:()=>setOpen(false),receive,remove,clear,setMatch,dock,
    direct,contacts,privateEvent};
}
