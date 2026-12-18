import { api } from '../api.js';
import { t } from '../i18n.js';
import { TYPES,REASONS,STATES,ACTIONS } from '../../shared/moderation.js';
import { el,row,button,toast } from './hud.js';

function explanation(label){
  const input=el('textarea');
  input.maxLength=400;
  input.placeholder=label;
  input.setAttribute('aria-label',label);
  return input;
}

export function reporting({open,close,send,current}){
  let pending;
  function form(session,options,title){
    const body=open(t('举报内容'),'friends');
    const kind=el('select');
    kind.setAttribute('aria-label',t('举报对象'));
    for(const item of options)kind.add(new Option(t(TYPES[item.kind]),item.kind));
    const reason=el('select');
    reason.setAttribute('aria-label',t('举报原因'));
    for(const [key,label] of Object.entries(REASONS))reason.add(new Option(t(label),key));
    reason.value='abuse';
    const input=explanation(t('补充说明（可选，最多 400 字）'));
    const error=el('p',null,'report-error');
    const submit=button(t('提交举报'),()=>{
      if(pending)return toast(t('正在保存…'));
      if(reason.value==='other'&&!input.value.trim()){input.focus();error.textContent=t('请填写 1 至 400 字的说明');return;}
      if(session!==current()||!send({type:'report',room:session.room,...options[kind.selectedIndex],reason:reason.value,detail:input.value})){
        error.textContent=t('内容已变化或无法举报，请重新打开');
        return;
      }
      error.textContent='';
      submit.disabled=true;
      pending={error,submit};
    },'gold');
    body.append(el('h3',t('举报对象')),el('p',title),kind,el('h3',t('举报原因')),reason,input,
      el('small',t('管理员将看到相关内容和说明。请勿填写联系方式或其他隐私。')),error,row(button(t('取消'),close),submit));
  }
  function control(label,title,...items){
    const session=current();
    return button(t(label),()=>form(session,items,title),'report-link');
  }
  function result(msg){
    if(!pending)return;
    const {error,submit}=pending;
    pending=null;
    submit.disabled=false;
    if(msg.error){
      if(error.isConnected)error.textContent=t(msg.error);
      else toast(msg.error);
      return;
    }
    if(submit.isConnected){
      const body=open(t('举报已提交'),'album');
      body.append(el('p',t('管理员会核查这条举报。请保留举报编号。')),el('code',msg.id,'report-id'),button(t('完成'),close,'gold'));
    }else toast(t('举报已提交'));
  }
  return {control,result,enabled:()=>!!current()?.reports};
}

export function inbox(context,moderation,back){
  const {notices,sent}=moderation;
  const show=()=>{
    const body=context.open(t('举报与申诉'),'album');
    body.append(button(t('返回账号'),back));
    if(notices.length)body.append(el('h3',t('处理通知')));
    for(const item of notices){
      const card=el('article',null,'report-card');
      card.append(el('b',t(ACTIONS[item.penalty])+' · '+t(STATES[item.state])),el('p',t(TYPES[item.kind])+' · '+item.title),
        el('p',item.notice),el('code',item.id,'report-id'));
      if(item.ruling)card.append(el('p',t('复核意见')+' · '+item.ruling));
      if(['remove','block'].includes(item.penalty)&&item.state==='released')card.append(el('p',item.kind==='workshopSkin'?
        t('限制已解除。可在「我的皮肤」中重新设为公开。'):t('限制已解除。可在已归档列表中重新发布。')));
      if(item.state==='actioned'){
        const appeal=button(t('提交申诉'),()=>{
          const input=explanation(t('请填写 1 至 400 字的说明'));
          const submit=button(t('确认申诉'),async()=>{
            if(!input.value.trim()){input.focus();return;}
            submit.disabled=true;
            try{
              const res=await api('city/me/appeal',{profile:context.id,
                json:{id:item.id,revision:item.revision,action:'appeal',note:input.value}});
              if(!submit.isConnected)return;
              if(res.status===401)return context.expired();
              if(!res.ok){toast(t((await res.json()).error));return;}
              item.state='appealed';
              show();
              toast(t('申诉已提交'));
            }catch{toast(t('暂时无法连接服务器'));}
            finally{submit.disabled=false;}
          },'gold');
          appeal.replaceWith(input,submit);
          input.focus();
        });
        card.append(appeal);
      }
      body.append(card);
    }
    if(sent.length)body.append(el('h3',t('我的举报')));
    for(const item of sent){
      const card=el('article',null,'report-card');
      card.append(el('b',t(TYPES[item.kind])+' · '+t(STATES[item.state])),el('p',item.title),el('code',item.id,'report-id'));
      body.append(card);
    }
  };
  return button(t('举报与申诉')+' · '+(notices.length+sent.length),show);
}
