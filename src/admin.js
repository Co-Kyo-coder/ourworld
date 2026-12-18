import './admin.css';
import { locale,t } from './i18n.js';
import { size } from './city/file-size.js';
import { $,el,button } from './city/hud.js';
import { group,heading,date } from './admin-ui.js';
import { api } from './api.js';
import { reviewQueue } from './review-queue.js';

const root=$('#dashboard'),notice=$('#notice'),dialog=$('dialog');
document.documentElement.lang=locale;
document.title='OurWorld · '+t('管理后台');
$('h1').textContent=t('管理后台');
$('nav').append(button(locale==='en'?'简体中文':'English',()=>{
  localStorage.setItem('ow-language',locale==='en'?'zh-CN':'en');
  location.reload();
}),button(t('刷新'),()=>load()));
let selected,operator,filter='',busy=false,revision=0,reviewing=false;

function pair(label,value){
  return group('div','pair',el('span',label),el('b',value));
}
function confirm(question,explanation){
  $('#question').textContent=question;
  $('dialog p').textContent=explanation;
  const cancel=el('button',t('取消')),yes=el('button',t('确认'),'primary');
  yes.value='yes';
  $('dialog form').replaceChildren(cancel,yes);
  dialog.returnValue='';
  dialog.showModal();
  return new Promise(resolve=>{
    dialog.onclose=()=>resolve(dialog.returnValue==='yes');
  });
}
function details(account,simulation){
  const {id,label,usage,plan,archived,archivedSets}=account;
  const panel=group('section','panel detail',heading('shop',t('创作权益')),
    el('h3',label||t('暂无登录提示')),el('code',id));
  if(!usage){panel.append(el('p',t('作品数据暂时无法完整读取'),'warn'));return panel;}
  const plus=plan?.tier==='plus';
  const limit=plan?.limits;
  const count=(n,cap)=>cap?n+' / '+cap:n;
  panel.append(el('h3',simulation?(plus?t('模拟 Plus · 不扣费'):t('免费账号 · 内测')):t('仅查看用量'),'tier'),
    pair(t('在线世界'),count(usage.worldCount,limit?.worlds)),
    pair(t('公开 / 非公开'),usage.publicCount+' / '+usage.privateCount),
    pair(t('地图包总计'),count(size(usage.totalBytes),limit&&size(limit.bytes))),
    pair(t('最大单图'),count(size(usage.maxBytes),limit&&size(limit.single))),
    pair(t('自建词集'),count(usage.wordSetCount,limit?.sets)),
    pair(t('归档世界 / 词集'),archived+' / '+archivedSets));
  if(!simulation)return panel;
  if(plus){
    panel.append(pair(t('到期时间'),date(plan.until)),el('p',t('将归档 {n} 件超额作品，现有房间可继续游玩。',{n:plan.willArchive.length}),'warn'));
    if(plan.willArchive.length)panel.append(el('code',plan.willArchive.join(' · ')));
  }
  const duration=el('select');
  duration.setAttribute('aria-label',t('模拟时长'));
  for(const days of [1,7,30,90,365])duration.add(new Option(days===1?t('1 天'):t('{days} 天',{days}),days));
  duration.value='30';
  async function submit(action){
    const days=Number(duration.value);
    const add=action==='grant';
    if(busy||!await confirm(add?t('增加 {days} 天模拟 Plus？',{days}):t('立即结束模拟 Plus？'),
      account.id+'\n'+(add?t('仅改变内测权益，不收取费用。'):t('将归档 {n} 件超额作品，现有房间可继续游玩。',{n:account.plan.willArchive.length})))||!panel.isConnected)return;
    await load({id,action,days,until:plan.until,expected:plan.willArchive});
  }
  panel.append(group('div','actions',duration,button(plus?t('延长模拟 Plus'):t('开通模拟 Plus'),()=>submit('grant'),'primary')));
  if(plus)panel.append(button(t('立即到期'),()=>submit('expire'),'end'));
  return panel;
}

function invitePanel(enabled){
  const address=el('input');
  address.type='email';
  address.required=true;
  address.maxLength=254;
  address.autocomplete='off';
  address.placeholder=t('受邀邮箱地址');
  address.setAttribute('aria-label',address.placeholder);
  const add=el('button',t('添加受邀邮箱'),'primary');
  add.type='submit';
  const form=group('form','invite-form',address,add);
  const feedback=el('p',null,'invite-result');
  feedback.setAttribute('role','status');
  const panel=group('section','panel invites',heading('friends',t('邮箱邀请')),
    el('p',t('添加后，受邀者可自行申请登录验证码。此操作不会发送邮件。')),form,feedback);
  if(!enabled)panel.append(el('p',t('邮箱登录尚未开启。可先保存邀请，开启后生效。'),'invite-off'));
  form.onsubmit=async event=>{
    event.preventDefault();
    if(add.disabled)return;
    add.disabled=address.disabled=true;
    feedback.textContent=t('正在保存…');
    try{
      const response=await api('city/admin/email-invites',{profile:operator,json:{email:address.value}});
      if(!form.isConnected)return;
      if(response.status===401||response.status===403)return load();
      const result=await response.json();
      if(!response.ok){feedback.textContent=t(result.error);return;}
      feedback.textContent=result.added?t('已添加受邀邮箱'):t('该邮箱已在受邀名单中');
      address.value='';
    }catch{feedback.textContent=t('暂时无法连接服务器');}
    finally{add.disabled=address.disabled=false;}
  };
  address.oninput=()=>{feedback.textContent='';};
  return panel;
}

function render({stats:s,accounts,audit,simulation,emailEnabled,tiers,pendingReviews}){
  const status=group('div','mode',el('b',simulation?t('模拟会员已启用'):t('模拟会员已关闭')),el('span',t('仅限内测 · 不涉及支付')));
  const stats=el('section',null,'stats');
  for(const [label,n] of [[t('账号总数'),accounts.length],[t('在线玩家 / 房间'),s.online+' / '+s.rooms],
    [t('地图（含官方）'),s.maps+' / '+s.mapLimit],[t('词集（含系统）'),s.sets+' / '+s.setLimit]])
    stats.append(group('div','metric',el('span',label),el('strong',n)));
  const space=group('div','capacity',pair(t('在线地图包'),size(s.bytes)),pair(t('归档地图包'),size(s.archiveBytes)),
    pair(t('历史版本逻辑用量'),size(s.historyBytes)));
  const input=el('input');
  input.type='search';
  input.placeholder=t('搜索账号 ID 或脱敏标识');
  input.setAttribute('aria-label',input.placeholder);
  input.value=filter;
  const list=el('div',null,'list'),detail=el('div');
  const directory=group('section','panel directory',heading('friends',t('玩家账号')),input,list);
  if(simulation){
    const rules=group('div','rules',heading('pin',t('内测方案')),
      pair(t('方案'),'Free  /  Plus'));
    for(const [label,key] of [[t('在线世界'),'worlds'],[t('单图大小'),'single'],[t('地图包总计'),'bytes'],[t('自建词集'),'sets'],[t('角色帧边长（像素）'),'avatarFrame']]){
      const format=['single','bytes'].includes(key)?size:String;
      rules.append(pair(label,format(tiers.free[key])+'  /  '+format(tiers.plus[key])));
    }
    directory.append(rules);
  }
  function search(){
    filter=input.value;
    const matches=accounts.filter(a=>(a.id+' '+(a.label??'')).toLowerCase().includes(filter.trim().toLowerCase()));
    const focus=matches.find(a=>a.id===selected)??matches[0];
    list.replaceChildren();
    detail.replaceChildren();
    if(!focus){list.append(el('p',t('没有匹配的账号')));return;}
    selected=focus.id;
    for(const a of matches){
      const item=button('',()=>{
        selected=a.id;
        for(const b of list.children)b.setAttribute('aria-pressed',String(b===item));
        detail.replaceChildren(details(a,simulation));
        if(matchMedia('(max-width: 720px)').matches)detail.scrollIntoView({block:'start'});
      });
      item.setAttribute('aria-pressed',String(a.id===selected));
      item.append(group('span','user',el('b',a.label||t('暂无登录提示')),el('code',a.id)),
        el('small',a.admin?t('管理员'):a.plan?.tier==='plus'?'Plus':t('玩家')));
      list.append(item);
    }
    detail.append(details(focus,simulation));
  }
  input.oninput=search;
  search();
  const history=group('section','panel log',heading('album',t('最近操作')));
  const names={grant:t('开通'),extend:t('延长'),expire:t('到期'),prefer:t('优先保留'),restore:t('重新发布'),archive:t('已归档')};
  for(const event of audit){
    const action=names[event.action];
    history.append(group('div','entry',el('time',date(event.at)),el('b',action),
      el('code',event.account),el('span',t('操作人')+' '+(event.actor==='system'?t('系统'):event.actor.slice(-8))),
      el('span',event.until?t('至 {date}',{date:date(event.until)}):t('归档 {n} 件',{n:event.archived}))));
  }
  if(!audit.length)history.append(el('p',t('暂无操作记录')));
  const overview=group('div','overview',status,stats,space,invitePanel(emailEnabled),group('div','columns',directory,detail),history);
  const queue=el('div');
  const accountsTab=button(t('玩家与权益'),()=>switchTab(false));
  const reviewTab=button(t('内容审核')+' · '+pendingReviews,()=>switchTab(true));
  function switchTab(value){
    reviewing=value;
    accountsTab.setAttribute('aria-pressed',String(!value));
    reviewTab.setAttribute('aria-pressed',String(value));
    overview.hidden=value;
    queue.hidden=!value;
    queue.replaceChildren();
    if(value)reviewQueue(queue,{operator,confirm,refresh:()=>load(),counts:n=>{reviewTab.textContent=t('内容审核')+' · '+n;}});
  }
  root.replaceChildren(group('div','admin-tabs',accountsTab,reviewTab),overview,queue);
  switchTab(reviewing);
  if(s.errors)notice.textContent=t('作品数据暂时无法完整读取');
}

async function load(change){
  if(busy)return;
  const token=++revision;
  busy=true;
  root.inert=true;
  notice.textContent=change?t('正在保存…'):t('正在读取…');
  try{
    const response=await api('city/admin',change?{profile:operator,json:change}:{});
    const data=await response.json();
    if(token!==revision)return;
    if(!response.ok){
      root.replaceChildren();
      notice.textContent=response.status===401?t('请先返回游戏登录管理员账号。'):t(data.error);
      return;
    }
    notice.textContent=change?t('已保存模拟权益'):'';
    operator=data.operator;
    render(data);
  }catch{
    root.replaceChildren();
    notice.textContent=t('暂时无法连接服务器');
  }finally{busy=false;root.inert=false;}
}
addEventListener('storage',e=>{
  if(e.key==='ow-login-change'){
    root.replaceChildren();
    dialog.close();
    location.reload();
  }
});
addEventListener('pagehide',()=>{revision++;root.replaceChildren();dialog.close();});
addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
async function checkSession(){
  if(document.hidden||busy||!operator)return;
  const token=revision;
  try{
    const response=await api('auth/session');
    if(response.ok&&(await response.json()).account?.id===operator)return;
  }catch{}
  if(token!==revision)return;
  dialog.close();
  root.replaceChildren();
  load();
}
addEventListener('focus',checkSession);
setInterval(checkSession,60000);
load();
