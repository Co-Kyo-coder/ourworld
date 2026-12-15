import { DEFAULT_ACTIONS } from '../shared/avatar.js';
import { makeAvatarSheet,makeSprite } from './avatars.js';
import { winterSheet } from './city/depth/winter-actors.js';
import { gestureSheet } from './city/gesture-art.js';

export function builtInSheet(skin,color){
  return gestureSheet(skin==='winter'?winterSheet(color):makeAvatarSheet(color));
}
export function actionsFor(avatar){
  return avatar ? avatar.actions??[] : DEFAULT_ACTIONS;
}
// Only residents receive a skin from the map. A player carries the selection
// with their roster entry, including when entering another player's world.
export function playerSprite({skin,color,avatar}){
  return makeSprite(color,avatar,avatar?undefined:builtInSheet(skin,color));
}
export function posePlayer(player,index,elapsed=0){
  const action=player && actionsFor(player.avatar)[index];
  if(!action||elapsed>=1000*action.frames*action.loops/action.fps)return;
  player.sprite.userData.pose={index,action,start:performance.now()-elapsed};
}
export async function imageFor(avatar,skin,color){
  if(!avatar)return builtInSheet(skin,color);
  const img=new Image();
  img.src=avatar.sprite;
  await img.decode();
  return img;
}
export function drawPortrait(canvas,sheet){
  const size=sheet.width===392||sheet.width===56?56:32;
  canvas.width=canvas.height=size;
  const g=canvas.getContext('2d');
  g.imageSmoothingEnabled=false;
  g.drawImage(sheet,0,0,size,size,0,0,size,size);
}
