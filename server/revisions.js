import { createHash,randomUUID } from 'node:crypto';
import { readFile,rename,stat,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_MAP_BYTES,unpackMap } from '../shared/owmap.js';
import { artwork,gallery } from './validation.js';
import { galleries } from '../shared/stitch.js';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const validHash=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);

// Original packages keep their old paths. Revisions never overwrite a
// different package. Only the atomic manifest rename makes them visible.
function packagePath(directory,id,{original,hash}){
  if(!original && !validHash(hash))throw Error('无效的版本');
  return join(directory,id+(original?'':'.'+hash)+'.owmap');
}

export async function packageBytes(directory,id,version){
  let bytes=version.bytes;
  if(!bytes){
    const path=packagePath(directory,id,version);
    const info=await stat(path);
    if(!info.isFile() || info.size>MAX_MAP_BYTES)throw Error('地图包无效');
    bytes=await readFile(path);
  }
  if(version.hash && digest(bytes)!==version.hash)throw Error('地图包校验失败');
  return bytes;
}

function framesFor(map,art){
  const frames=Object.create(null);
  for(const [point,value] of Object.entries(art)){
    if(gallery(map,point))frames[point]=artwork(value);
  }
  return frames;
}

export async function readWorld(directory,id,metadata){
  const {owner,visibility='public',art,archivedAt,history=[],original=true,hash,createdAt}=metadata;
  if(!validHash(owner) || !['public','private'].includes(visibility) ||
    (archivedAt!==undefined && !(Number.isSafeInteger(archivedAt)&&archivedAt>0)) ||
    !Array.isArray(history) || history.some(v=>!validHash(v.hash) || !v.art || typeof v.name!=='string'))
    throw Error('无效的地图管理信息');
  // Never allow a serialized byte array or file path to override disk data.
  for(const item of history)delete item.bytes;
  const bytes=await packageBytes(directory,id,{original,hash});
  const {map}=unpackMap(bytes);
  return {id,owner,visibility,archivedAt,history,original,createdAt,map,art:framesFor(map,art),
    hash:hash??digest(bytes),sizeBytes:bytes.length,stamp:randomUUID()};
}

export function snapshot({map,hash,original,bytes,art,sizeBytes,createdAt}){
  return {name:map.name,hash,original,bytes,art,sizeBytes,createdAt};
}

export async function commit(directory,level,active){
  if(directory){
    const path=join(directory,level.id+'.json');
    const {owner,visibility,archivedAt,history}=level;
    await writeFile(path+'.tmp',JSON.stringify({owner,visibility,archivedAt,history,...snapshot(level)}));
    if(!active())throw Error('登录已失效');
    await rename(path+'.tmp',path);
  }else if(!active())throw Error('登录已失效');
  level.stamp=randomUUID();
}

export function newWorld(id,owner,visibility,map,bytes){
  return {id,owner,visibility,map,art:Object.create(null),history:[],original:true,
    createdAt:Date.now(),hash:digest(bytes),sizeBytes:bytes.length};
}

export async function storePackage(directory,level,bytes){
  if(!directory){level.bytes=bytes;return;}
  const path=packagePath(directory,level.id,level);
  if(level.original)return writeFile(path,bytes,{flag:'wx'});
  await writeFile(path+'.tmp',bytes);
  await rename(path+'.tmp',path);
}

export function describeWorld(level){
  const {id,map,history,visibility,archivedAt,stamp,art}=level;
  const versions=[...history,snapshot(level)].map(({name,createdAt,sizeBytes,art},i)=>
    ({version:i+1,name,createdAt,sizeBytes,paintings:Object.keys(art).length}));
  const slots=galleries(map).map(({id,label})=>({id,label,title:art[id]?.title}));
  return {id,visibility,archivedAt,stamp,slots,versions};
}

export async function revise(directory,level,bytes,restore){
  const {id,owner,visibility,history}=level;
  if(restore)bytes=await packageBytes(directory,id,restore);
  const {map}=unpackMap(bytes);
  const next=newWorld(id,owner,visibility,map,bytes);
  next.original=restore?.original??false;
  next.history=[...history,{...snapshot(level),replacedAt:Date.now()}];
  next.art=framesFor(map,restore?restore.art:level.art);
  if(restore)next.bytes=restore.bytes;
  else await storePackage(directory,next,bytes);
  return next;
}
