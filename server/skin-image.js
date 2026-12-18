import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { deflateSync,inflateSync } from 'node:zlib';
import { BASE_ROWS } from '../shared/avatar.js';
import { scanFrames,animationRows } from '../shared/avatar-frames.js';
import { pngChunks } from '../shared/png.js';
import { encodeSheet } from '../shared/avatar-png.js';

export const digest=value=>createHash('sha256').update(value).digest('hex');

// Bound decompression concurrency and share work for simultaneous imports.
export function imageDecoder(){
  let worker;
  const pending=new Map();
  function launch(){
    const thread=new Worker(new URL('./skin-worker.js',import.meta.url),{execArgv:[]});
    thread.on('message',({id,info})=>{
      const task=pending.get(id);
      if(!task||worker!==thread)return;
      pending.delete(id);
      if(info)task.resolve(info);
      else task.reject(Object.assign(Error('已保存的角色图无法解码'),{status:400}));
      if(!pending.size)thread.unref();
    });
    thread.on('error',()=>{if(thread===worker)close();});
    return thread;
  }
  function decode(id,png,{columns,rows,frameWidth}){
    if(pending.has(id))return pending.get(id).promise;
    if(pending.size>=16)throw Object.assign(Error('正在保存，请稍后再试'),{status:429});
    worker??=launch();
    const task=Promise.withResolvers();
    pending.set(id,task);
    worker.ref();
    worker.postMessage({id,png,layout:{columns,rows,frameWidth}});
    return task.promise;
  }
  function close(){
    worker?.terminate();
    worker=null;
    for(const task of pending.values())task.reject(Object.assign(Error('已保存的角色图无法解码'),{status:503}));
    pending.clear();
  }
  return {decode,close};
}

function paeth(a,b,c){
  const p=a+b-c,da=Math.abs(p-a),db=Math.abs(p-b),dc=Math.abs(p-c);
  return da<=db&&da<=dc?a:db<=dc?b:c;
}

// Only for validated, non-interlaced RGBA8 sheets. Decode once per new image,
// never in the listing or preview request paths.
export function describeImage(png,{columns,rows,frameWidth:size}){
  const width=columns*size,height=rows*size,stride=width*4;
  const length=(stride+1)*height;
  if(!Number.isSafeInteger(length)||length<1||length>20*1024*1024)throw Error('Invalid dimensions');
  const parts=[];
  for(const chunk of pngChunks(png,'角色'))if(chunk.type==='IDAT')parts.push(chunk.bytes);
  const bytes=inflateSync(Buffer.concat(parts),{maxOutputLength:length});
  if(bytes.length!==length)throw Error('Invalid scanlines');
  const data=Buffer.alloc(stride*height);
  for(let y=0;y<height;y++){
    const start=y*(stride+1),filter=bytes[start];
    if(filter>4)throw Error('Invalid filter');
    if(!filter){
      bytes.copy(data,y*stride,start+1,start+1+stride);
      continue;
    }
    for(let x=0;x<stride;x++){
      const i=y*stride+x;
      const a=x>=4?data[i-4]:0,b=y?data[i-stride]:0,c=x>=4&&y?data[i-stride-4]:0;
      data[i]=bytes[start+1+x]+(filter===1?a:filter===2?b:filter===3?(a+b)>>1:paeth(a,b,c));
    }
  }
  const atlas=animationRows(scanFrames({data,width,height},size).visible);
  const pose=atlas.idle.down;
  const x=pose?.frames[0]??0,y=pose?.row??0;
  const portrait=Buffer.alloc(size*size*4);
  for(let i=0;i<size;i++){
    const start=(y*size+i)*stride+x*size*4;
    data.copy(portrait,i*size*4,start,start+size*4);
  }
  const thumbnail=encodeSheet({width:size,height:size,data:portrait},deflateSync);
  // Canvas round trips discard transparent RGB. Fingerprint visible pixels
  // independently of PNG compression and metadata.
  for(let i=3;i<data.length;i+=4){
    const alpha=data[i];
    if(alpha===255)continue;
    for(let j=i-3;j<i;j++)data[j]=Math.round(data[j]*alpha/255);
  }
  const end=Math.min(rows,BASE_ROWS)*size*stride;
  return {thumbnail,base:digest(data.subarray(0,end)),motion:digest(data.subarray(end))};
}
