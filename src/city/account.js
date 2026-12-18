import { el,button,toast,icon,row } from './hud.js';
import { creationList,loadCreations,usagePanel } from './creations.js';
import { t,locale } from '../i18n.js';
import { inbox } from './reports.js';
import { api,checked } from '../api.js';

async function request(path,json){
  const response=await checked(await api('auth/'+path,{json}),'登录失败，请稍后重试');
  return response.json();
}

export const loginStatus=()=>request('session');

function syncTabs(signingIn=false){
  // Tabs in the login destination must not race the returning tab to rejoin.
  const room=signingIn?new URLSearchParams(location.search).get('city'):null;
  try{localStorage.setItem('ow-login-change',Date.now()+':'+(room||''));}catch{}
}

function emailSignIn(){
  const form=el('form',null,'email-login');
  const address=el('input'),code=el('input');
  address.type='email';
  address.autocomplete='email';
  address.required=true;
  address.maxLength=254;
  address.placeholder=t('受邀邮箱地址');
  address.setAttribute('aria-label',address.placeholder);
  code.inputMode='numeric';
  code.autocomplete='one-time-code';
  code.required=true;
  code.maxLength=6;
  code.pattern='[0-9]{6}';
  code.placeholder=t('6 位验证码');
  code.setAttribute('aria-label',code.placeholder);
  const status=el('small');
  status.setAttribute('role','status');
  const send=el('button',t('发送验证码'));
  const login=el('button',t('验证码登录'),'gold');
  const entry=el('div',null,'email-entry');
  entry.append(code,login);
  entry.hidden=code.disabled=true;
  form.append(el('h3',t('邮箱验证码登录')),el('small',t('仅限受邀邮箱。与 Google 登录使用不同账号。')),address,send,status,entry);
  let busy=false;
  const error=e=>{status.textContent=e instanceof TypeError?t('暂时无法连接服务器'):e.message;};
  address.oninput=()=>{
    entry.hidden=code.disabled=true;
    code.value=status.textContent='';
    send.type='submit';
  };
  async function issue(){
    if(busy||send.disabled||!address.reportValidity())return;
    busy=address.readOnly=send.disabled=login.disabled=true;
    status.textContent=t('正在发送…');
    try{
      await request('email/send',{email:address.value,locale});
      if(!form.isConnected)return;
      status.textContent=t('若邮箱受邀，验证码将在 5 分钟内有效。请在本浏览器输入。');
      entry.hidden=code.disabled=false;
      send.type='button';
      code.value='';
      code.focus();
      const until=Date.now()+60000;
      function tick(){
        if(!form.isConnected)return;
        const seconds=Math.ceil((until-Date.now())/1000);
        send.disabled=seconds>0;
        send.textContent=send.disabled?t('{seconds} 秒后重发',{seconds}):t('重新发送');
        if(send.disabled)setTimeout(tick,1000);
      }
      tick();
    }catch(e){send.disabled=false;error(e);}
    finally{busy=address.readOnly=login.disabled=false;}
  }
  send.onclick=e=>{e.preventDefault();issue();};
  form.onsubmit=async e=>{
    e.preventDefault();
    if(entry.hidden)return issue();
    if(busy)return;
    busy=login.disabled=address.readOnly=code.readOnly=true;
    try{
      await request('email/verify',{email:address.value,code:code.value});
      syncTabs(true);
      location.reload();
    }catch(e){
      busy=login.disabled=address.readOnly=code.readOnly=false;
      error(e);
      code.select();
    }
  };
  return form;
}

// Restore only this tab's room query. Never navigate to an external return URL.
export function finishGoogle(){
  if(!['#google-ok','#google-failed'].includes(location.hash))return;
  const success=location.hash==='#google-ok';
  const query=sessionStorage.getItem('ow-google-return');
  sessionStorage.removeItem('ow-google-return');
  history.replaceState(null,'','/'+(query?.startsWith('?')?query:''));
  return account=>{
    if(success&&account){
      syncTabs(true);
      toast(t('Google 登录成功'));
    }else toast(t('Google 授权未完成，请重试'));
  };
}

export function showAccount({open,close,status,profile,portrait,edit,workshop,context,back,loginHint}){
  const {account,google}=status;
  const body=open(account?t('我的账号'):t('登录小镇'),'smile');
  if(account){
    const logout=button(t('退出登录'),async()=>{
      logout.disabled=true;
      try{await request('logout',{});close();syncTabs();location.reload();}
      catch{logout.disabled=false;toast(t('退出失败，请重试'));}
    });
    const hero=el('section',null,'account-hero');
    const face=portrait.cloneNode();
    face.getContext('2d').drawImage(portrait,0,0);
    face.setAttribute('aria-hidden','true');
    const player=el('div');
    player.append(el('b',profile.name),el('small',account.label));
    const change=button(t('编辑角色'),edit);
    change.insertAdjacentHTML('afterbegin',icon('pencil'));
    hero.append(face,player,change);
    const overview=el('section',null,'account-overview');
    const visit=(key='maps')=>button(t('前往工坊'),()=>workshop(null,key),'gold');
    const controls=row(visit(),logout);
    controls.classList.add('split-tabs');
    body.append(hero,el('small',t('昵称、角色、动作、世界和词集随账号保存。')),
      el('h3',t('我的创作')),overview,controls);
    function browse(key,label,symbol){
      const panel=open(label,symbol);
      const actions=row(button(t('返回账号'),back),visit(key));
      actions.classList.add('split-tabs');
      panel.append(actions,creationList({...context,backToMine:()=>browse(key,label,symbol),backToMaps:()=>browse(key,label,symbol)},key).list);
    }
    loadCreations(overview,context,({usage,plan,admin,moderation,skins=[]})=>{
      const links=el('div',null,'workshop-links');
      for(const [key,label,symbol,count] of [['maps',t('我的地图'),'pin',usage.worldCount],['sets',t('我的词集'),'album',usage.wordSetCount],['skins',t('我的皮肤'),'smile',skins.length]]){
        const link=button('',()=>browse(key,label,symbol));
        link.append(el('span',label));
        link.insertAdjacentHTML('afterbegin',icon(symbol));
        link.append(el('b',count));
        links.append(link);
      }
      const content=[links,usagePanel(usage,plan)];
      if(moderation)content.push(inbox(context,moderation,back));
      if(admin){
        const link=el('a',t('管理后台'));
        link.href='/admin.html';
        link.target='_blank';
        link.rel='noopener';
        content.push(link);
      }
      return content;
    });
    return;
  }
  body.append(el('p',loginHint??t('登录后可使用创作工坊、自定义皮肤和动作。')));
  const signIn=button(t('使用 Google 账号登录'),async()=>{
    signIn.disabled=true;
    try{
      sessionStorage.setItem('ow-google-return',location.search);
      const {url}=await request('google',{});
      location.assign(url);
    }catch{
      signIn.disabled=false;
      toast(t('登录失败，请稍后重试'));
    }
  },'google-login');
  signIn.disabled=!google;
  body.append(signIn);
  if(status.email)body.append(emailSignIn());
  else if(!google)body.append(el('small',t('本站暂未配置 Google 登录。')));
  body.append(row(button(t('编辑角色'),edit),button(t('继续以游客身份游玩'),close)));
}
