import { decodeImage } from './browser.js';
import { FRAME, SHEET_WIDTH, COLUMNS, BASE_ROWS } from '../shared/avatar.js';
import { animationRows, scanFrames } from '../shared/avatar-frames.js';
import { AVATAR_COLORS, BUILTIN_ROWS, drawAvatarArt } from './avatar-art.js';

const sheets = new Map();
const info = new WeakMap();

function analyze(sheet,pixels) {
  const size=sheet.width/COLUMNS;
  const {visible,sole}=scanFrames(pixels,size,BASE_ROWS);
  const result={size,sole,...animationRows(visible)};
  info.set(sheet,result);
  return result;
}

// Decoded sheets can be shared by several players with different timings.
export function sheetInfo(sheet) {
  if(info.has(sheet))return info.get(sheet);
  const canvas=document.createElement('canvas');
  canvas.width=sheet.width;canvas.height=sheet.height;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(sheet,0,0);
  return analyze(sheet,ctx.getImageData(0,0,sheet.width,sheet.height));
}

export function builtInSheet(color) {
  const style = Math.max(0, AVATAR_COLORS.indexOf(color));
  if (!sheets.has(style)) {
    const canvas = document.createElement('canvas');
    canvas.width = SHEET_WIDTH;
    canvas.height = FRAME * BUILTIN_ROWS;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(canvas.width,canvas.height);
    drawAvatarArt(image,style);
    analyze(canvas,image);
    ctx.putImageData(image,0,0);
    sheets.set(style,canvas);
  }
  return sheets.get(style);
}

export async function imageFor(avatar,color) {
  if (!avatar) return builtInSheet(color);
  return avatar.load ? avatar.load() : decodeImage(avatar.sprite);
}

export function drawPortrait(canvas,sheet) {
  const {size,idle}=sheetInfo(sheet);
  canvas.width = canvas.height = size;
  const pose=idle.down;
  if(pose)canvas.getContext('2d').drawImage(sheet,-pose.frames[0]*size,-pose.row*size);
}
