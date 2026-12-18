import { t } from './i18n.js';
import { importAvatar } from './avatar-import.js';
import { AVATAR_COLORS } from './avatar-art.js';
import { readStored } from './browser.js';
import { api,checked } from './api.js';

async function storedAvatar(key) {
  const data=readStored(key);
  if(!data)return null;
  let value;
  try { value=await importAvatar(data); } catch { return null; }
  if(data.version!==value.version){
    // Another tab may have changed the skin while the PNG was decoding.
    try {
      if(JSON.stringify(readStored(key))===JSON.stringify(data))localStorage.setItem(key,JSON.stringify(value));
    } catch { /* Quota exceeded. Keep the original and use the upgrade in memory. */ }
  }
  return value;
}

export async function readPlayer(id,accountName) {
  const key=id?'ow-profile:'+id:'ow-profile';
  const existing=readStored(key);
  const saved=existing??(id?readStored('ow-profile'):null);
  const profile=saved?.name && saved.color
    ? {name:saved.name,color:saved.color}
    : {name:t('旅人')+Math.floor(100+Math.random()*900),color:AVATAR_COLORS[0]};
  if(id&&accountName)profile.name=accountName;
  if(existing?.name!==profile.name){
    try { localStorage.setItem(key,JSON.stringify(profile)); } catch {}
  }
  if(!id)return {profile,avatar:null,lastCustom:null};
  const avatar=await storedAvatar('ow-avatar:'+id);
  return {profile,avatar,lastCustom:avatar??await storedAvatar('ow-last-skin:'+id)};
}

export function savePlayer(profile,avatar,lastCustom,id) {
  localStorage.setItem(id?'ow-profile:'+id:'ow-profile',JSON.stringify(profile));
  if(!id)return;
  if(avatar)localStorage.removeItem('ow-last-skin:'+id);
  localStorage.setItem('ow-avatar:'+id,JSON.stringify(avatar??null));
  if(!avatar && lastCustom)localStorage.setItem('ow-last-skin:'+id,JSON.stringify(lastCustom));
  if(!avatar && !lastCustom)localStorage.removeItem('ow-last-skin:'+id);
}

// Keep private reference tokens out of exported files, local storage and
// room messages. A metadata edit can reuse its original, owned PNG.
const references=new WeakMap();
function metadata({sprite,...fields}){return JSON.stringify(fields);}
function remember(avatar,response,id){
  const skinId=response.headers.get('X-Skin-Id'),revision=response.headers.get('X-Skin-Revision');
  if(avatar&&skinId&&revision)references.set(avatar,{id,skinId,revision,sprite:avatar.sprite,fields:metadata(avatar)});
}
export function inheritSkin(before,after){
  const ref=references.get(before);
  if(ref&&after)references.set(after,ref);
}
export async function readSkin(response,id){
  const skin=await response.json();
  remember(skin,response,id);
  return skin;
}
async function appearance(id,json,avatar){
  const response=await api('city/me/appearance',{profile:id,json});
  const saved=await (await checked(response)).json();
  remember(saved?.custom??avatar,response,id);
  return saved;
}

// Local storage still notifies other tabs. Only seed an empty account,
// never push cached data over a more recent save from a different browser.
export async function restoreAppearance(id,local){
  let saved=await appearance(id);
  if(!saved?.custom&&local.lastCustom){
    saved=await appearance(id,{initial:true,color:local.profile.color,wearing:!!local.avatar,custom:local.lastCustom});
  }
  if(!saved)return local;
  const profile={...local.profile,color:saved.color};
  const lastCustom=saved.custom?await importAvatar(saved.custom):null;
  if(saved.custom?.version===lastCustom?.version)inheritSkin(saved.custom,lastCustom);
  const avatar=saved.wearing?lastCustom:null;
  try{savePlayer(profile,avatar,lastCustom,id);}catch{/* The account remains authoritative. */}
  return {profile,avatar,lastCustom};
}

export function saveAppearance(id,profile,avatar,custom,visibility){
  const skin=avatar??custom;
  const ref=references.get(skin);
  const body={...profile,wearing:!!avatar,visibility};
  if(ref&&ref.id===id){
    body.skinId=ref.skinId;
    body.revision=ref.revision;
    if(ref.sprite!==skin.sprite)body.custom=skin;
    else if(ref.fields!==metadata(skin)){
      const {sprite,...fields}=skin;
      body.custom=fields;
    }
  }else body.custom=skin;
  return appearance(id,body,skin);
}

// A single save may write three keys. Read them together, after the other
// tab finishes saving. Never echo the notification back into storage.
export function watchPlayer(apply,id,onLoginChange) {
  let timer;
  const keys=id?['ow-profile','ow-avatar','ow-last-skin'].map(key=>key+':'+id):['ow-profile'];
  window.addEventListener('storage',event=>{
    if(event.storageArea!==localStorage)return;
    if(event.key==='ow-login-change')return onLoginChange(event.newValue?.split(':')[1]);
    if(!keys.includes(event.key))return;
    clearTimeout(timer);
    timer=setTimeout(async()=>apply(await readPlayer(id)),60);
  });
}
