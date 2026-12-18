import { $,button,confirmChange,el,icon,row,toast } from './hud.js';
import { t } from '../i18n.js';
import { copyText } from './travel.js';
import './friends.css';

export function createFriends({open,close,chat,send,travel,player}){
  const toggle=$('#friends');
  let state,panel,tab,content,nearby,refreshTimer,selected;
  const shown=()=>panel?.isConnected;
  const current=code=>state?.list.find(item=>item.code===code&&item.state==='friend');
  function badge(){
    chat.contacts(state);
    toggle.classList.toggle('unread',state.list.some(i=>i.invite||i.unread||i.state!=='friend'));
  }
  function request(action,data={}){
    if(send({type:'friends',action,...data}))return true;
    toast(t('当前未连接房间'));
    return false;
  }
  function select(id){
    selected=id;
    request('select',{player:id});
  }
  function selectedPlayer({selected:id,code}){
    if(selected!==id)return;
    selected=null;
    const other=player(id);
    if(!other)return;
    const item=state?.list.find(contact=>contact.code===code);
    if(item?.state==='friend')return chat.direct(item.code);
    if(item?.state==='outgoing')return toast(t('等待对方确认'));
    const incoming=item?.state==='incoming';
    const body=open(incoming?t('好友申请'):t('添加好友'),'friends');
    const action=button(incoming?t('接受'):t('添加好友'),()=>{
      if(incoming?request('accept',{code}):request('request',{player:id}))close();
    },'gold');
    body.append(person(other,incoming?t('好友申请'):t('同一房间')),row(button(t('取消'),close),action));
  }
  function show(){
    const body=open(t('好友'),'friends');
    panel=el('section',null,'friends-panel');
    body.append(panel);
    switchTo('list');
    request('list');
  }
  function switchTo(key){
    tab=key;
    const tabs=el('div',null,'friend-tabs');
    for(const [id,label] of [['list','我的好友'],['add','添加好友'],['inbox','收件箱']]){
      const control=button(t(label),()=>switchTo(id));
      control.setAttribute('aria-pressed',String(tab===id));
      control.dataset.tab=id;
      tabs.append(control);
    }
    content=el('div',null,'friends-panel');
    panel.replaceChildren(tabs);
    if(key==='add'){
      const form=el('form',null,'friend-compose');
      const input=el('input');
      input.placeholder=t('输入好友码');
      input.setAttribute('aria-label',input.placeholder);
      input.autocomplete='off';
      input.maxLength=10;
      input.required=true;
      form.onsubmit=e=>{
        e.preventDefault();
        const code=input.value.trim().toUpperCase();
        if(!/^[A-F0-9]{10}$/.test(code))return toast(t('请输入 10 位好友码'));
        request('request',{code});
      };
      form.append(input,el('button',t('发送申请'),'gold'));
      panel.append(form);
      nearby=null;
      request('nearby');
    }
    panel.append(content);
    render();
  }
  function person(item,detail){
    const info=el('div',null,'friend-person');
    info.append(el('bdi',item.name),el('small',detail));
    if(item.code)info.title=t('好友码')+' '+item.code;
    if(item.online)info.classList.add('online');
    return info;
  }
  function mapName(item){
    return ['lantern','lamplight','studio'].includes(item.mapId)?t(item.map):item.map;
  }
  function status(item){
    if(!item.online)return t('离线');
    if(item.same)return t('同一房间');
    return t('在线')+' · '+(mapName(item)||t('非公开房间'));
  }
  function card(...children){
    const section=el('section',null,'friend-card');
    section.append(...children);
    content.append(section);
  }
  function contact(item){
    const {code,name,online,same,unread,invite}=item;
    const remove=button(t('删除好友'),async()=>{
      if(await confirmChange(t('删除好友「{name}」并清空双方的私聊记录？',{name}),t('确认删除')))
        request('remove',{code});
    },'friend-remove');
    const talk=button(t('聊天')+(unread?' ('+unread+')':''),()=>{close();chat.direct(code);},'gold');
    const offer=button(t('发送邀请函'),()=>request('invite',{code}));
    const visit=button(t('传送'),()=>travel({code,invite}));
    offer.disabled=!online||same;
    visit.disabled=offer.disabled||!item.map;
    if(online&&!same&&!item.map)visit.title=t('非公开房间需要好友邀请');
    const actions=row(talk,offer,visit);
    actions.classList.add('friend-actions');
    card(row(person(item,status(item)),remove),actions);
  }
  function inbox(item){
    const {code,invite,state}=item;
    if(invite){
      card(person(item,t('邀请你前往「{map}」',{map:mapName(item)})),
        row(button(t('拒绝'),()=>request('decline',{code,invite})),
          button(t('接受并传送'),()=>travel({code,invite}),'gold')));
    }else{
      const incoming=state==='incoming';
      const actions=row(button(incoming?t('拒绝'):t('撤回申请'),()=>request('cancel',{code})));
      if(incoming)actions.append(button(t('接受'),()=>request('accept',{code}),'gold'));
      card(row(person(item,incoming?t('好友申请'):t('等待对方确认')),actions));
    }
  }
  function render(){
    if(!shown()||!state)return;
    const inboxItems=state.list.filter(item=>item.state!=='friend'||item.invite);
    const count=inboxItems.length;
    panel.querySelector('[data-tab=inbox]').textContent=t('收件箱')+(count?' ('+count+')':'');
    content.replaceChildren();
    if(tab==='inbox'){
      if(!inboxItems.length)content.append(el('p',t('暂无好友申请或房间邀请。')));
      for(const item of inboxItems)inbox(item);
    }else if(tab==='add'){
      const copy=button(t('复制'),()=>copyText(open,state.code,t('好友码')));
      copy.insertAdjacentHTML('afterbegin',icon('copy'));
      const code=el('b',state.code,'friend-code');
      content.append(row(el('small',t('我的好友码')),code,copy),el('h3',t('同房玩家')));
      if(!nearby?.length)content.append(el('p',nearby?t('房间里暂无可添加的玩家。'):t('连接中…')));
      for(const player of nearby??[])card(row(person(player,t('同一房间')),
        button(t('添加好友'),()=>request('request',{player:player.id}),'gold')));
    }else{
      const friends=state.list.filter(item=>item.state==='friend')
        .sort((a,b)=>b.unread-a.unread||b.online-a.online||a.name.localeCompare(b.name));
      if(!friends.length){
        content.append(el('p',t('用好友码或从同房玩家中添加好友，和朋友私聊、互发房间邀请。')),
          button(t('去添加好友'),()=>switchTo('add'),'gold'));
      }else{
        content.append(el('h3',t('在线 {online} / {total}',{online:friends.filter(f=>f.online).length,total:friends.length})));
        for(const item of friends)contact(item);
      }
    }
  }
  function roomChanged(){
    if(!shown()||tab!=='add')return;
    clearTimeout(refreshTimer);
    refreshTimer=setTimeout(()=>{if(shown()&&tab==='add')request('nearby');},100);
  }
  function receive(msg){
    if(msg.selected)return selectedPlayer(msg);
    if(msg.presence){
      const item=current(msg.presence.code);
      if(!item)return;
      const {name,unread,state:relation}=item;
      state.list[state.list.indexOf(item)]={name:msg.name??name,unread,state:relation,...msg.presence};
      badge();
      render();
    }else if(msg.list){
      const previous=state;
      state=msg;
      badge();
      if(previous)for(const item of msg.list){
        const old=previous.list.find(i=>i.code===item.code);
        if(item.invite&&old?.invite!==item.invite)toast(t('{name} 发来了房间邀请',{name:item.name}));
        if(item.state==='incoming'&&!old)toast(t('{name} 发来了好友申请',{name:item.name}));
      }
      render();
      roomChanged();
    }else if(msg.players){
      nearby=msg.players;
      if(tab==='add')render();
    }else if(msg.entry||msg.history||msg.done==='chat'||msg.action==='chat'){
      chat.privateEvent(msg);
    }else if(msg.done){
      const labels={request:'已发送好友申请',invite:'已发送邀请函',remove:'已删除好友',accept:'已成为好友'};
      if(labels[msg.done])toast(t(labels[msg.done]));
      if(shown()&&msg.done==='accept')switchTo('list');
      if(shown()&&msg.done==='request')switchTo('inbox');
    }
    if(msg.error)toast(t(msg.error));
  }
  function reset(){
    selected=null;
    state=null;
    chat.contacts(null);
    toggle.classList.remove('unread');
    if(shown())switchTo('list');
  }
  return {show,select,receive,reset,roomChanged};
}
