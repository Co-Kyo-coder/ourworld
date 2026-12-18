import { t } from '../i18n.js';
import { downloadFile,decodeImage } from '../browser.js';
import { api,checked } from '../api.js';
import { readSkin } from '../player-profile.js';
import { manageCreation } from './catalog.js';
import { el,button,row,toast } from './hud.js';

function skinHead(context,item,{community=false,locked=false}={}){
  const head=el('div',null,'skin-head');
  const portrait=el('canvas');
  portrait.setAttribute('aria-hidden','true');
  const info=el('div');
  const size=item.frameWidth;
  info.append(el('b',item.name),el('small',size+' × '+size+' · '+t('{count} 个动作',{count:item.actions})));
  if(item.originalAuthor)info.append(el('small',t('原作者 {name}',{name:item.originalAuthor})));
  if(item.derived){
    info.append(el('small',t('衍生自《{name}》 · {author}',item.source)));
  }
  if(item.author&&(item.derived&&community||item.author!==item.originalAuthor))
    info.append(el('small',t('动作改编 {name}',{name:item.author})));
  if(!community)info.append(el('small',item.visibility==='public'?t('公开'):t('非公开'),'visibility-state'));
  if(locked)info.append(el('small',t('128 × 128 角色需要 Plus 会员')));
  head.append(portrait,info);

  const observer=new IntersectionObserver(async entries=>{
    if(!entries.some(e=>e.isIntersecting))return;
    observer.disconnect();
    try{
      if(!head.isConnected)return;
      const path='city/'+(community?'community':'me')+'/skins/'+item.id+'/thumbnail';
      const response=await checked(await api(path,{profile:context.id,cache:'no-cache'}));
      const image=await decodeImage(await response.blob());
      if(!head.isConnected)return;
      portrait.width=portrait.height=size;
      portrait.getContext('2d').drawImage(image,0,0);
    }catch(error){
      if(!head.isConnected)return;
      if(error.status===401)return context.expired();
      info.append(el('small',t('已保存的角色图无法解码')));
    }
  });
  observer.observe(portrait);
  return head;
}

export function publicSkin(context,item){
  return skinHead(context,item,{community:true,locked:!!context.id&&item.frameWidth>context.avatarLimit});
}

export function skinCards(context,skins,limit,refresh,visibility){
  if(!skins.length)return [el('small',t('还没有保存自定义皮肤。在工坊选择「上传角色」，导入文件后点击「保存角色」。'))];
  return skins.map(item=>{
    const card=el('article',null,'skin-card');
    const locked=item.frameWidth>limit,worn=item.wearing&&!locked;
    let pending;
    function load(){
      return pending??=manageCreation(context.id,'skins/'+item.id).then(r=>readSkin(r,context.id))
        .catch(error=>{pending=null;throw error;});
    }
    const head=skinHead(context,item,{locked});
    card.append(head);
    const removed=item.reason==='moderation';
    if(!removed&&(!item.blocked||item.visibility==='public'))head.append(visibility(item));
    if(removed||item.blocked)card.append(el('small',removed?t('作品已下架，可在账号中申诉'):t('该作品已被封锁'),'report-error'));

    function action(label,perform){
      const control=button(label,async()=>{
        control.disabled=true;
        try{
          const data=await load();
          if(control.isConnected)await perform(data);
        }catch(error){
          if(!control.isConnected)return;
          if(error.status===401)return context.expired();
          toast(error.status?error.message:t('暂时无法连接服务器'));
        }finally{control.disabled=false;}
      });
      return control;
    }
    const wear=action(worn?t('穿戴中'):t('穿戴'),async data=>{
      if(await context.wearSkin(data)&&card.isConnected)refresh();
    });
    wear.disabled=worn||locked||item.blocked;
    if(worn)wear.classList.add('worn');
    const edit=action(t('编辑动作'),context.editSkin);
    edit.disabled=locked||item.blocked;
    const save=action(t('导出 JSON'),data=>downloadFile(data.name+'.json',
      new Blob([JSON.stringify(data)],{type:'application/json'})));
    const actions=row(wear,edit,save);
    actions.classList.add('split-tabs','skin-actions');
    card.append(actions);
    return card;
  });
}
