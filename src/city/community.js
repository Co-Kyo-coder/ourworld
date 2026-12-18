import { t,wordLanguages,localizeMap } from '../i18n.js';
import { listPublic,manageCreation } from './catalog.js';
import { el,button,icon,toast } from './hud.js';
import { publicSkin } from './skin-cards.js';
import { mapChoice } from './travel.js';

const sections={
  skins:{title:t('公开皮肤'),mine:t('我的皮肤'),path:'skins',kind:'workshopSkin'},
  maps:{title:t('公开地图'),mine:t('我的地图'),path:'maps',kind:'world'},
  sets:{title:t('公开词集'),mine:t('我的词集'),path:'word-sets',kind:'set'}
};

function importButton(context,key,item){
  if(!context.id)return button(t('登录后导入'),context.login);
  const control=button('',async()=>{
    control.disabled=true;
    try{
      await manageCreation(context.id,'import/'+sections[key].path+'/'+item.id,{});
      item.imported=true;
      if(control.isConnected)toast(key==='skins'?t('已导入「我的皮肤」，可随时穿戴。'):t('已导入「我的词集」，当房主时可选用。'));
    }catch(error){
      if(!control.isConnected)return;
      if(error.status===401)return context.expired();
      toast(error.status?error.message:t('暂时无法连接服务器'));
    }finally{update();}
  });
  function update(){
    control.textContent=item.owner?t('我的作品'):item.imported?t('已导入'):t('导入');
    control.disabled=item.owner||item.imported;
    control.classList.toggle('gold',!control.disabled);
  }
  update();
  return control;
}

function entry(context,key,item,list){
  const {reports}=context;
  const report=reports.enabled()&&!item.owner&&!item.official&&reports.control('举报',item.name,{
    source:'community',kind:sections[key].kind,target:item.id,stamp:item.stamp
  });
  if(key==='maps'){
    const choice=mapChoice(list,item,context.go,context.id);
    if(!report)return choice;
    const card=el('article',null,'community-map');
    card.append(choice,report);
    return card;
  }
  const card=el('article',null,'community-entry');
  let head;
  if(key==='skins')head=publicSkin(context,item);
  else{
    head=el('div',null,'set-head');
    const info=el('div');
    info.append(el('b',item.name),el('small',wordLanguages(item)+' · '+item.count+t(' 词')));
    head.innerHTML=icon('album');
    head.append(info);
  }
  const actions=el('div');
  actions.append(importButton(context,key,item));
  if(report)actions.append(report);
  head.append(actions);
  card.append(head);
  return card;
}

export function showCommunity(context,initial,back,target){
  const body=context.open(t('社区'),'gallery');
  const tabs=el('div',null,'split-tabs creation-tabs');
  const filter=el('div',null,'community-filter');
  const search=el('input');
  search.type='search';
  search.placeholder=t('搜索作品名称');
  search.setAttribute('aria-label',search.placeholder);
  const list=el('div',null,'creation-list community-list');
  const hint=el('small');
  search.maxLength=100;
  const pages=el('div',null,'split-tabs');
  const limit=24;
  let current,active,offset=0,timer;
  for(const [key,section] of Object.entries(sections)){
    const tab=button(section.title,()=>show(key));
    tab.dataset.section=key;
    tabs.append(tab);
  }
  body.append(tabs,filter,hint,list,pages);
  function show(key,refresh=false){
    active=key;
    const section=sections[key];
    for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(tab.dataset.section===key));
    if(!refresh){
      search.value='';
      offset=0;
      if(current)target=null;
    }
    filter.replaceChildren(search);
    if(context.id){
      const link=button(section.mine,key===initial&&back?back:()=>context.mine(key));
      filter.append(link);
    }
    list.classList.toggle('destinations',key==='maps');
    search.oninput=()=>{target=null;load(0,true);};
    load(offset);
  }
  function load(start,debounce=false){
    const request={},key=active,section=sections[key];
    current=request;
    offset=start;
    clearTimeout(timer);
    const query=search.value.trim();
    const params=new URLSearchParams({q:query,offset:start,limit});
    // Built-in maps have localized display names. Match the translated
    // names as well as the originals before the server slices the page.
    if(key==='maps'&&query){
      for(const name of ['千灯山城','听雨画室','雾灯镇']){
        if(t(name).toLowerCase().includes(query.toLowerCase()))params.append('official',name);
      }
    }
    if(target)params.set('target',target);
    hint.hidden=key==='maps';
    hint.textContent=target?t('已有相同动作的作品，请修改动作后再公开'):
      key==='skins'?t('导入的皮肤默认非公开，在「我的皮肤」中穿戴。'):t('导入的词集默认非公开，可在房主设置中选用。');
    pages.replaceChildren();
    list.replaceChildren(el('small',t('正在读取…')));
    async function fetchPage(){
      if(!list.isConnected)return;
      try{
        const {items,more}=await listPublic(context.id,section.path+'?'+params);
        if(request!==current||!list.isConnected)return;
        if(!items.length&&start)return load(Math.max(0,start-limit));
        list.replaceChildren(...items.map(item=>entry(context,key,key==='maps'?localizeMap(item):item,list)));
        if(!items.length)list.append(el('small',query?t('没有找到匹配的作品。'):t('这里还没有公开作品。')));
        if(start||more){
          const previous=button(t('上一页'),()=>load(start-limit));
          const next=button(t('下一页'),()=>load(start+limit));
          previous.disabled=!start;
          next.disabled=!more;
          pages.append(previous,el('span',String(start/limit+1)),next);
        }
        if(start||more)body.scrollTop=0;
      }catch(error){
        if(request!==current||!list.isConnected)return;
        if(error.status===401)return context.expired();
        list.replaceChildren(button(t('读取失败，点击重试'),()=>load(start)));
      }
    }
    if(debounce)timer=setTimeout(fetchPage,180);
    else fetchPage();
  }
  show(initial);
  return kind=>{
    if(list.isConnected&&kind===sections[active].kind)show(active,true);
  };
}
