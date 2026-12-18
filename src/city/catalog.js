import { localizeMap } from '../i18n.js';
import { saveSnapshot } from './map-snapshot.js';
import { api, checked } from '../api.js';

async function request(path,options) {
  const response=await checked(await api('city/'+path,options));
  return response.json();
}

const guest=token=>({headers:token?{'X-Owner':token}:{}});
const localized=list=>list.map(item=>localizeMap(item));
export const listRooms=token=>request('rooms',guest(token)).then(localized);
export const listMaps=token=>request('maps',guest(token)).then(localized);
export const listWordSets=token=>request('word-sets',guest(token));
export const myCreations=profile=>request('me/creations',{profile});

export async function manageCreation(profile,path,change){
  const response=await checked(await api('city/me/'+path,{
    profile,method:change?'POST':'GET',body:change?.bytes,
    headers:change?.stamp?{'If-Match':'"'+change.stamp+'"'}:{}
  }));
  if(change?.bytes&&path.endsWith('/update')){
    await saveSnapshot(profile,path.split('/')[1],response.headers.get('X-Map-Hash'),change.bytes);
  }
  return response;
}

export async function publishMap(profile,bytes,visibility){
  const response=await checked(await api('city/maps',{profile,body:bytes,headers:{'X-Visibility':visibility}}));
  const result=await response.json();
  await saveSnapshot(profile,result.id,response.headers.get('X-Map-Hash'),bytes);
  return result.id;
}

export const publishWordSet=(profile,set,visibility)=>request('word-sets',{profile,json:set,headers:{'X-Visibility':visibility}});
export const listPublic=(profile,kind)=>request('community/'+kind,{profile});
