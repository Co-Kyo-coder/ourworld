import { BASE_ROWS, ROW_DIRECTIONS } from './avatar.js';
import { DIRECTIONS } from './protocol.js';

// Pose indices on a v3 sheet. The built-in artist uses the same poses.
export const POSES = {
  idle:[0,5,5,0, 0,5,5,0, 0,5,6,0],
  walk:[1,3,2,4]
};

// Match the sprite material's alpha test. Record cells in column order even
// when the first visible pixel in a later frame is higher up the sheet.
export function scanFrames({data,width,height},size,base=0) {
  const columns=width/size;
  const cells=Array.from({length:height/size},()=>new Uint8Array(columns));
  let sole=-1;
  for(let y=0;y<height;y++){
    const row=Math.floor(y/size),line=y*width;
    for(let x=0;x<width;x++){
      if(data[(line+x)*4+3]<51)continue;
      const col=Math.floor(x/size);
      cells[row][col]=1;
      if(row<base)sole=Math.max(sole,y%size);
      x=(col+1)*size-1;
    }
  }
  const visible=cells.map(row=>Array.from(row.keys()).filter(i=>row[i]));
  return {visible,sole};
}

// One step around the compass is 45°. Prefer the right side on ties.
function distance(a,b) {
  const delta=Math.abs(DIRECTIONS.indexOf(a)-DIRECTIONS.indexOf(b));
  return Math.min(delta,8-delta);
}

const nearest=Object.fromEntries(DIRECTIONS.map(dir=>[dir,[...DIRECTIONS].sort((a,b)=>
  distance(a,dir)-distance(b,dir) || distance(a,'right')-distance(b,'right')
)]));

export function animationRows(visible) {
  const rows={idle:{},walk:{}};
  for(const [i,dir] of ROW_DIRECTIONS.entries()){
    for(const kind of ['idle','walk']){
      const row=i+(kind==='walk' ? ROW_DIRECTIONS.length : 0);
      const frames=visible[row];
      if(frames.length)rows[kind][dir]={row,frames,dir,kind};
    }
  }
  // Resolve against original rows only. A borrowed row must never become
  // a closer candidate for another direction.
  const resolved={idle:{},walk:{}};
  for(const kind of ['idle','walk']){
    const source=Object.keys(rows[kind]).length ? rows[kind] : rows[kind==='walk'?'idle':'walk'];
    for(const dir of DIRECTIONS){
      resolved[kind][dir]=source[nearest[dir].find(d=>source[d])];
    }
  }
  return {...resolved,actions:visible.slice(BASE_ROWS)};
}
