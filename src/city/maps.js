import { decodeScene } from './scene.js';

export function ownerToken() {
  let token=localStorage.getItem('ow-map-key');
  if(!/^[a-f0-9]{32}$/.test(token)){
    token=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    localStorage.setItem('ow-map-key',token);
  }
  return token;
}

export function cityLink(room, flat = false) {
  return '/?city=' + encodeURIComponent(room) + (flat ? '&flat=1' : '');
}

export async function loadMap(id,token,room) {
  const response = await fetch('/api/city/maps/' + encodeURIComponent(id),{headers:{'X-Owner':token,'X-Room':room}});
  if (!response.ok) throw Error('地图包不可用');
  return decodeScene(await response.arrayBuffer());
}
