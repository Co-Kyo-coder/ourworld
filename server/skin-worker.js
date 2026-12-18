import { parentPort } from 'node:worker_threads';
import { describeImage } from './skin-image.js';

parentPort.on('message',({id,png,layout})=>{
  try{
    const info=describeImage(png,layout);
    parentPort.postMessage({id,info},[info.thumbnail.buffer]);
  }catch{
    parentPort.postMessage({id});
  }
});
