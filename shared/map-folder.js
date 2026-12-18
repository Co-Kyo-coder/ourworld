import {readFile,realpath,readdir,stat} from 'node:fs/promises';
import {isAbsolute,join,relative,sep} from 'node:path';
import {MAX_MAP_BYTES,MAX_STITCHED_JSON,mapImages,packMap,validateMap} from './owmap.js';
import {isTrack} from './music.js';

// Both the creator CLI and installed official sources use this package layout.
export async function packageFolder(folder){
  const root=await realpath(folder);
  async function resolveAsset(name){
    const file=await realpath(join(root,name));
    const path=relative(root,file);
    if(isAbsolute(path)||path==='..'||path.startsWith('..'+sep))throw Error('资源路径不能指向地图目录之外');
    return file;
  }
  async function load(name,limit){
    const file=await resolveAsset(name);
    const info=await stat(file);
    if(!info.isFile()||info.size>limit)throw Error(name+' 不是文件或超出大小上限');
    return readFile(file);
  }
  const json=await load('map.json',MAX_STITCHED_JSON);
  const map=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(json));
  validateMap(map);
  const paths=mapImages(map);
  try{
    for(const file of (await readdir(await resolveAsset('bgm'))).sort()){
      if(isTrack('bgm/'+file))paths.push('bgm/'+file);
    }
  }catch(error){if(error.code!=='ENOENT')throw error;}
  let remaining=MAX_MAP_BYTES;
  const files=Object.create(null);
  for(const name of paths){
    files[name]=await load(name,remaining);
    remaining-=files[name].length;
  }
  return packMap(map,files);
}
