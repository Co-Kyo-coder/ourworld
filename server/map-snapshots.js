import { createHash } from 'node:crypto';
import { readFile,rename,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { mapImages,unpackMap,SNAPSHOT_WIDTH,SNAPSHOT_HEIGHT } from '../shared/owmap.js';
import { pngChunks } from '../shared/png.js';
import { zipFiles } from '../shared/map-archive.js';
import { attachment,readBody } from './http.js';
import { packageBytes } from './revisions.js';

// Official cards show the centered crop of the installed background. The
// input is a view into the server's existing map package, never a user path.
export function officialSnapshot(id,background){
  const quality=80;
  const version=createHash('sha256').update(`webp:cover:${SNAPSHOT_WIDTH}x${SNAPSHOT_HEIGHT}:${quality}:`)
    .update(background).digest('hex');
  const url='/api/city/official-previews/'+id+'/'+version+'.webp';
  let pending;
  async function render(){
    const {default:sharp}=await import('sharp');
    return sharp(background,{limitInputPixels:4096*4096})
      .resize(SNAPSHOT_WIDTH,SNAPSHOT_HEIGHT,{fit:'cover',position:'centre'})
      .webp({quality}).toBuffer();
  }
  async function send(req,res,fail){
    // A single promise handles concurrent visitors and retains just the
    // finished thumbnail for subsequent requests in this server process.
    let image;
    try{image=await (pending??=render());}
    catch{
      pending=null;
      return fail(503,'暂无快照');
    }
    const tag='"'+version+'"';
    res.setHeader('Cache-Control','public, max-age=31536000, immutable');
    res.setHeader('ETag',tag);
    if(req.headers['if-none-match']===tag){res.writeHead(304);return res.end();}
    res.writeHead(200,{'Content-Type':'image/webp','Content-Length':image.length});
    res.end(req.method==='HEAD'?undefined:image);
  }
  return {url,send};
}

function validate(bytes){
  const chunks=[];
  let stride=0;
  for(const chunk of pngChunks(bytes,'地图快照')){
    const {type,view}=chunk;
    if(type==='IHDR'){
      if(view.getUint32(16)!==SNAPSHOT_WIDTH||view.getUint32(20)!==SNAPSHOT_HEIGHT||
        bytes[24]!==8||![2,6].includes(bytes[25])||bytes[26]||bytes[27]||bytes[28])throw Error();
      stride=1+SNAPSHOT_WIDTH*(bytes[25]===6?4:3);
    }else if(type==='IDAT')chunks.push(chunk.bytes);
    else if(type!=='IEND'&&!/^[a-z]/.test(type))throw Error();
  }
  const length=stride*SNAPSHOT_HEIGHT;
  const pixels=inflateSync(Buffer.concat(chunks),{maxOutputLength:length});
  if(pixels.length!==length)throw Error();
  for(let i=0;i<length;i+=stride)if(pixels[i]>4)throw Error();
}

// The map ID and immutable package digest come from the owner's catalog.
// Restoring an old package reuses its snapshot. Archive and visibility
// changes leave it untouched. Never append user content to the map package.
export function mapSnapshots(directory,auth,mod){
  const memory=new Map(),saving=new Set();
  async function lookup(key){
    if(!directory)return memory.get(key);
    try{return await readFile(join(directory,key));}
    catch(error){if(error.code!=='ENOENT')throw error;}
  }
  return async function preview({req,res,user,reading,reply,fail},level,publicAccess){
    const {id,hash}=level;
    const key=id+'.'+hash+'.png',tag='"'+hash+'"';
    if(!reading){
      if(req.headers['if-match']!==tag)return fail(409,'世界状态已变化，请重新打开');
      if(req.headers['content-type']!=='image/png')return fail(400,'快照格式无效');
      mod.upload(user.owner);
      const bytes=await readBody(req,512*1024);
      if(!bytes)return fail(413,'快照过大');
      if(!auth.active(user))return fail(401,'登录已失效');
      if(saving.has(key))return fail(409,'正在保存，请稍后再试');
      saving.add(key);
      try{
        if(!await lookup(key)){
          try{validate(bytes);}catch{return fail(400,'快照格式无效');}
          if(directory){
            const file=join(directory,key);
            await writeFile(file+'.tmp',bytes);
            await rename(file+'.tmp',file);
          }else memory.set(key,bytes);
        }
        return reply(200,{ok:true});
      }finally{saving.delete(key);}
    }
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Map-Hash',hash);
    try{
      const image=await lookup(key);
      if(publicAccess&&(!image||!publicAccess()))return fail(404,'暂无快照');
      if(image){
        if(!publicAccess&&!auth.active(user))return fail(401,'登录已失效');
        res.setHeader('ETag',tag);
        if(req.headers['if-none-match']===tag){res.writeHead(304);return res.end();}
        res.writeHead(200,{'Content-Type':'image/png','Content-Length':image.length,'X-Content-Type-Options':'nosniff'});
        return res.end(req.method==='HEAD'?undefined:image);
      }
      // Older packages are rendered once by the first owner to view them.
      // No music tracks are needed to generate a snapshot.
      const bytes=await packageBytes(directory,id,level);
      if(!auth.active(user))return fail(401,'登录已失效');
      const {map,files}=unpackMap(bytes);
      const assets=['map.json',...mapImages(map)];
      const visual=assets.length===Object.keys(files).length?bytes:
        zipFiles(Object.fromEntries(assets.map(name=>[name,files[name]])));
      return attachment(req,res,id+'.owmap',visual);
    }catch{return fail(503,'版本读取失败');}
  };
}
