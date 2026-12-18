import { api } from '../api.js';
import { localizeMap,t } from '../i18n.js';
import { MAX_MAP_BYTES,mapImages,unpackMap } from '../../shared/owmap.js';
import { mapTracks } from '../../shared/music.js';
import { legacyScene } from './depth/legacy.js';
import { decodeImage } from '../browser.js';

export function runtimeMap(map) {
  return map.relief ? {...map,scene:legacyScene(map.relief)} : map;
}

export async function decodeScene(bytes) {
  const {map,files}=unpackMap(bytes);
  if(map.stitches?.length)return {map:runtimeMap(map),files};
  const music=Object.fromEntries(mapTracks(files).map(path=>[path,files[path]]));
  return {map:runtimeMap(map),assets:await decodeAssets([map],files),files:music};
}
export async function decodeAssets(maps,files){
  const assets = new Map();
  const names=new Set(maps.flatMap(map=>mapImages({...map,stitches:undefined})));
  await Promise.all([...names].map(async name=>{
    try {
      assets.set(name,await decodeImage(new Blob([files[name]],{type:'image/png'})));
    } catch { throw Error(t('无法读取地图图片 ')+name); }
  }));
  return assets;
}

// The server matches guest map downloads to an active room connection.
export function roomKey() {
  // Keep this tab's guest identity across reloads and the Google redirect.
  const key='ow-room-key';
  const saved=sessionStorage.getItem(key);
  if(/^[a-f0-9]{32}$/.test(saved))return saved;
  const token=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  sessionStorage.setItem(key,token);
  return token;
}

export function cityLink(room, flat = false) {
  return '/?city=' + encodeURIComponent(room) + (flat ? '&flat=1' : '');
}

// Official packages use the browser's revalidating HTTP cache. Player maps
// stay in memory for this tab only. Every entry requires a fresh access check.
const packages=new Map();
function remember(id,tag,bytes){
  packages.delete(id);
  if(!tag||bytes.byteLength>MAX_MAP_BYTES)return;
  packages.set(id,{tag,bytes});
  let total=0;
  for(const item of packages.values())total+=item.bytes.byteLength;
  while(total>MAX_MAP_BYTES){
    const first=packages.keys().next().value;
    total-=packages.get(first).bytes.byteLength;
    packages.delete(first);
  }
}
export async function loadMap(id,token,room) {
  const saved=packages.get(id),player=id.startsWith('ow-');
  const headers={'X-Owner':token,'X-Room':room};
  if(saved)headers['If-None-Match']=saved.tag;
  const response=await api('city/maps/'+encodeURIComponent(id),{headers,cache:player?'no-store':'no-cache'});
  const useSaved=saved&&response.status===304;
  if(!useSaved&&!response.ok){
    packages.delete(id);
    throw Error(t('地图包不可用'));
  }
  const bytes=useSaved?saved.bytes:await response.arrayBuffer();
  const data=await decodeScene(bytes);
  if(player)remember(id,useSaved?saved.tag:response.headers.get('ETag'),bytes);
  return {...data,map:localizeMap(data.map,id)};
}
