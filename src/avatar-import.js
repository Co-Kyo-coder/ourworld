import { zlibSync } from 'three/addons/libs/fflate.module.js';
import { avatarGrid, BASE_ROWS, COLUMNS, LEGACY_ROWS, ROW_DIRECTIONS, validateAvatar, validateAvatarImport } from '../shared/avatar.js';
import { POSES, scanFrames } from '../shared/avatar-frames.js';
import { encodeSheet } from '../shared/avatar-png.js';
import { decodeImage } from './browser.js';

export function sheetUrl(canvas) {
  const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
  const png=encodeSheet(pixels,data=>zlibSync(data,{level:6}));
  let binary='';
  for(let i=0;i<png.length;i+=8192)binary+=String.fromCharCode(...png.subarray(i,i+8192));
  return 'data:image/png;base64,'+btoa(binary);
}

export function copyFrames(ctx,sheet,size,row,columns,y=0) {
  columns.forEach((col,i)=>ctx.drawImage(sheet,col*size,row*size,size,size,i*size,y,size,size));
}

// Only the import boundary knows about the old mixed idle/walk rows.
export async function importAvatar(data) {
  const check=validateAvatarImport(data);
  if(!check.ok)throw Error(check.errors[0]);
  const old=check.value;
  if(old.version===4)return old;
  const image=await decodeImage(old.sprite),size=old.frameWidth;
  const sheet=document.createElement('canvas');
  sheet.width=COLUMNS*size;sheet.height=(BASE_ROWS+old.actions.length)*size;
  const ctx=sheet.getContext('2d');
  ctx.drawImage(image,0,0);
  const {visible}=scanFrames(ctx.getImageData(0,0,image.width,image.height),size);
  ctx.clearRect(0,0,sheet.width,sheet.height);
  for(const i of ROW_DIRECTIONS.keys()){
    // A static pose needs just one cell. Use held poses only for animated idles.
    const idle=POSES.idle.filter(c=>visible[i].includes(c));
    copyFrames(ctx,image,size,i,new Set(idle).size===1?idle.slice(0,1):idle,i*size);
    copyFrames(ctx,image,size,i,POSES.walk.filter(c=>visible[i].includes(c)),(i+ROW_DIRECTIONS.length)*size);
  }
  if(!visible.slice(0,ROW_DIRECTIONS.length).some(row=>row.length))throw Error('请至少画一帧待机或行走动画');
  const actions=old.actions.map((action,i)=>{
    const row=LEGACY_ROWS+i;
    const columns=visible[row].filter(col=>col<action.frames);
    copyFrames(ctx,image,size,row,columns,(BASE_ROWS+i)*size);
    return {...action,frames:columns.length||1};
  });
  const upgraded=validateAvatar({...avatarGrid(actions,size),name:old.name,sprite:sheetUrl(sheet)});
  if(!upgraded.ok)throw Error(upgraded.errors[0]);
  return upgraded.value;
}
