// Each square is a palette index in row-major order. Keep these indices stable:
// the same strings are saved in albums, transmitted in games and hung on maps.
export const SIDE = 32;
export const PAPER = '0'.repeat(SIDE * SIDE);
// Codes are case-sensitive. 0..f retain their original hexadecimal meanings.
export const PIXEL_CODES = '0123456789abcdefghijklmnopqrstuvwxyzABCD';
export const PALETTE = [
  '#fff3d9', '#262333', '#75677a', '#8f4c38', '#dc5148', '#f79947', '#ffdb6b', '#ffe9ac',
  '#305949', '#71aa5e', '#a9dca0', '#429e9a', '#345990', '#72b7e1', '#9264be', '#ee91ac',
  '#ffffff', '#ffd4d0', '#e2f4ac', '#c3f7e9', '#cbe8ff', '#e7d5ff', '#d4d6df', '#f1c292',
  '#79dcc5', '#c09cf0', '#9b9fb1', '#c78455', '#ff766c', '#4384cc', '#d16b2e', '#45834f',
  '#227478', '#903e83', '#532f2c', '#9d2d49', '#91451f', '#194656', '#1d315c', '#502c6a',
];

const invalidPixel = new RegExp('[^' + PIXEL_CODES + ']');
export function validPixels(value) {
  return typeof value === 'string' && value.length === PAPER.length && !invalidPixel.test(value);
}

// Ordered (offset, run) pairs. Small unchanged gaps are cheaper to include
// in a run than to encode another offset. Dense edits fall back to a snapshot.
export function pixelUpdate(before,pixels){
  if(!before)return {pixels};
  const delta=[];
  for(let i=0;i<pixels.length;i++){
    if(before[i]===pixels[i])continue;
    const start=i;
    let end=i+1;
    while(++i<pixels.length&&i-end<5)if(before[i]!==pixels[i])end=i+1;
    delta.push(start,pixels.slice(start,end));
    i=end-1;
  }
  return JSON.stringify(delta).length<pixels.length?{delta}:{pixels};
}

export function applyPixels(before,{pixels,delta}){
  if(delta===undefined)return validPixels(pixels)?pixels:null;
  if(pixels!==undefined||!validPixels(before)||!Array.isArray(delta)||delta.length%2||delta.length>PAPER.length*2)return null;
  let result='',end=0;
  for(let i=0;i<delta.length;i+=2){
    const start=delta[i],run=delta[i+1];
    if(!Number.isInteger(start)||start<end||typeof run!=='string'||!run.length||
      start+run.length>PAPER.length||invalidPixel.test(run))return null;
    result+=before.slice(end,start)+run;
    end=start+run.length;
  }
  return result+before.slice(end);
}

export const DRAW_TIMES = [15,30,45,60,90,120,150,180,240,300];
export const DEFAULT_DRAW_TIME = 90;

// In relay everyone is an artist until the whole drawing leg ends.
export function isDrawingArtist(phase, mode, artist, player) {
  return phase === 'draw' && (mode === 'relay' || artist === player);
}

export const PAINT_MODES = {
  group: {label:'一画众猜', min:2, max:20, description:'轮流作画，其他人在聊天框抢答。猜中得 2 分，画师得 1 分。'},
  relay: {label:'接龙模式', min:3, max:8, description:'每人选词开画，轮流看图猜词、看词作画。猜词只传给下一棒，最后一起回看。'},
};
