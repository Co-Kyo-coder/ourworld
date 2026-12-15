import { validateAvatar } from '../shared/avatar.js';
import { AVATAR_COLORS } from './avatars.js';

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

// Pre-outfit profiles used the classic sheet.
export function readPlayer() {
  const saved=read('ow-profile');
  const profile=saved?.name && saved.color
    ? {name:saved.name,color:saved.color,skin:saved.skin==='winter'?'winter':'classic'}
    : {name:'旅人'+Math.floor(100+Math.random()*900),color:AVATAR_COLORS[0],skin:'winter'};
  if(!saved?.skin){
    try { localStorage.setItem('ow-profile',JSON.stringify(profile)); } catch {}
  }
  const avatar=validateAvatar(read('ow-avatar')).value??null;
  return {profile,avatar,lastCustom:avatar??validateAvatar(read('ow-last-skin')).value};
}

export function savePlayer(profile,avatar,lastCustom) {
  localStorage.setItem('ow-profile',JSON.stringify(profile));
  if(avatar)localStorage.removeItem('ow-last-skin');
  localStorage.setItem('ow-avatar',JSON.stringify(avatar??null));
  if(!avatar && lastCustom)localStorage.setItem('ow-last-skin',JSON.stringify(lastCustom));
}

// A single save may write three keys. Read them together, after the other
// tab finishes saving. Never echo the notification back into storage.
export function watchPlayer(apply) {
  let timer;
  window.addEventListener('storage',event=>{
    if(event.storageArea!==localStorage || !['ow-profile','ow-avatar','ow-last-skin'].includes(event.key))return;
    clearTimeout(timer);
    timer=setTimeout(()=>apply(readPlayer()),60);
  });
}
