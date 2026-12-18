import { FRAME as SIZE, ROW_DIRECTIONS, BASE_ROWS, DEFAULT_ACTIONS } from '../shared/avatar.js';
import { POSES } from '../shared/avatar-frames.js';
import { drawGestures } from './gesture-art.js';

export const AVATAR_COLORS = ['#e6a050', '#5b9384', '#8a7bb0', '#ca7270', '#6b99bb', '#d3b85f'];
export const BUILTIN_ROWS = BASE_ROWS + DEFAULT_ACTIONS.length;
export const SOLE_PADDING = 5;
const TOP = SIZE - SOLE_PADDING - 53;

const ramp = hex => hex.split(' ').map(s => parseInt(s,16));
const wool = ramp('655465 a49399 d2c1ae f0dfbf fff6d9');
const red = ramp('581d38 92203c ce3741 f3604b ffa36d');
const pine = ramp('163344 22525c 37796e 69aa8c abdfac');
const blue = ramp('152640 273f67 365882 5e8fba 91d1dc');
const berry = ramp('382348 583e71 866499 bd90bc f6c7d9');
const honey = ramp('623332 995132 c57834 eaaa4d ffda75');
const cocoa = ramp('2f1c2a 492a32 6b3e36 94563a d79153');
const ash = ramp('211d32 322940 4c3e55 736074 ac8b8b');
const ginger = ramp('512639 863c31 b75335 d87a45 fbbc6a');
const skin = ramp('994652 d47b62 f4ac83 ffd4a2 ffe3bc');
const ink = 0x1c1528;
const looks = [
  { hat:'bobble', coat:blue, cap:honey, scarf:red, hair:cocoa, bag:true },
  { hat:'earflaps', coat:pine, cap:pine, scarf:honey, hair:ginger, braids:true },
  { hat:'beret', coat:berry, cap:berry, scarf:wool, hair:cocoa, long:true },
  { hat:'ears', coat:red, cap:wool, scarf:pine, hair:ash, long:true },
  { hat:'stripe', coat:blue, cap:blue, scarf:wool, hair:ash, bag:true },
  { hat:'earflaps', coat:honey, cap:cocoa, scarf:red, hair:cocoa, braids:true },
];

// Coordinates are relative to the centre line of the frame. Paint
// hard-edged spans, with outlines only where different forms meet.
function draw(frame, row, outfit, sheet, col, targetRow) {
  const {coat, hair, scarf, hat, cap} = outfit;
  const pixels = new Uint32Array(SIZE*SIZE);
  const mirror = [1,4,6].includes(row);
  const side = row===1 || row===2;
  const back = row===3 || row===6 || row===7;
  const quarter = row>=4 && row<8;
  const turn = side ? 1 : quarter ? .65 : 0;
  const travel = [0,1,-1,1,-1,0,0][frame];
  const stride = frame===1 || frame===2 ? travel : 0;
  const passing = frame===3 || frame===4;
  const lift = passing ? -1 : frame===5 ? 1 : 0;
  const wind = frame===5 || frame===2 ? 1 : passing ? -2 : 0;
  const focus = Math.round(4*turn);
  let y0 = TOP;
  function span(x,y,w,color) {
    const i=(Math.round(y)+y0)*SIZE + SIZE/2 + Math.round(x);
    pixels.fill(color,i,i+w);
  }
  function dot(x,y,c) { span(x,y,1,c); }
  function box(x,y,w,h,c) {
    for(let j=0;j<h;j++) span(x,y+j,w,c);
  }
  function oval(x,y,rx,ry,c) {
    for(let j=-ry;j<=ry;j++) {
      const d=Math.floor((rx+.4)*Math.sqrt(1-(j/(ry+.25))**2));
      span(x-d,y+j,2*d+1,c);
    }
  }
  function stroke(x,y,a,b,w,c) {
    const steps=Math.max(Math.abs(a-x),Math.abs(b-y),1);
    for(let i=0;i<=steps;i++) {
      span(x+(a-x)*i/steps,y+(b-y)*i/steps,w,c);
    }
  }
  function tuft(x,y,r,p) {
    oval(x,y,r,r,ink);
    oval(x,y,r-1,r-1,p[1]);
    oval(x,y-1,r-1,r-2,p[2]);
    oval(x-1,y-1,r-2,r-2,p[3]);
    span(x-1,y-r+1,2,p[4]);
  }
  function boot(sign) {
    const step = sign*travel;
    const high = step && (back ? step>0 : step<0);
    const x = sign*(side ? 2 : 4) + Math.round(stride*turn*sign*4);
    const toe = 51 - (high ? passing ? 3 : 2 : 0);
    const heel = x-3;
    box(heel+1,39,5,toe-39,ink);
    box(heel+2,40,3,toe-40,ash[2]);
    const reach = side || quarter ? 2 : 0;
    box(heel,toe-4,6,5,ink);
    box(heel,toe-2,6+reach,3,ink);
    span(heel+1,toe-5,4,wool[2]);
    span(heel+1,toe-4,4,cocoa[3]);
    box(heel+1,toe-3,4,3,cocoa[1]);
    span(heel+2,toe-2,3+reach,cocoa[3]);
    dot(heel+3,toe-2,honey[4]);
    span(heel+2,toe-1,3+reach,cocoa[2]);
  }
  boot(1); boot(-1);
  y0+=lift;
  function hand(sign,near) {
    const x=(side ? -1 : sign*9), y=37+(turn ? -Math.abs(stride) : sign*stride);
    const dx=turn ? (near ? -1 : 1)*stride*5 : 0;
    const wrist=x+dx;
    for(let i=0;i<=7;i++) {
      const u=x+Math.round(dx*i/7), v=y-7+i;
      span(u-3,v,7,ink);
      span(u-2,v,5,coat[1]);
      span(u-2,v,4,coat[near?2:1]);
      span(u-2,v,2,coat[near?3:2]);
    }
    oval(wrist,y+2,3,3,ink);
    oval(wrist,y+2,2,2,cocoa[1]);
    span(wrist-1,y+2,3,cocoa[3]);
    span(wrist-2,y+1,5,wool[1]);
    span(wrist-2,y,5,wool[3]);
    span(wrist-2,y-1,3,wool[4]);
  }
  if(turn)hand(1,false);
  const half=side ? 6 : 8;
  for(let y=27;y<=44;y++) {
    const r=half+(y>39 ? 1 : 0)-(y<30 ? 1 : 0);
    span(-r-1,y,2*r+3,ink);
    span(-r,y,2*r+1,coat[0]);
    span(-r+1,y,2*r-1,coat[1]);
    span(-r+2,y,2*r-4,coat[2]);
    span(-r+2,y,3,coat[3]);
    if(y===42 || y===43) {
      span(-r+1,y,2*r-1,wool[y===42?3:1]);
      span(r-4,y,4,wool[1]);
    }
  }
  if(back) {
    span(-6,37,13,coat[1]);span(-5,38,11,coat[3]);
    dot(-5,37,honey[4]); dot(5,37,honey[4]);
    for(const x of [-3,4])box(x,39,1,3,coat[1]);
  } else if(!side) {
    box(focus,31,1,13,coat[0]);
    box(focus-1,32,1,9,coat[3]);
    for(const y of [32,36,40]) {
      span(focus-2,y+1,4,coat[0]);
      span(focus-2,y,4,coat[1]);
      span(focus-1,y,2,honey[4]);
    }
    for(const x of [-6,4]) {
      span(x,39,3,coat[0]); span(x,38,3,coat[3]);
    }
  }
  if(outfit.bag) {
    if(!side && !back) {
      for(let x=-5;x<=6;x++) {
        const u=x-Math.round(turn*4);
        const y=30+Math.round((x+5)*.76);
        box(u,y,1,3,cocoa[1]); dot(u,y,cocoa[4]);
      }
    }
    const x=back ? -focus : turn ? -7 : 6;
    const y=back || side ? 32 : 37;
    const width=back ? 12 : 7;
    const start=x-Math.floor(width/2);
    box(start-1,y-1,width+2,9,ink);
    box(start,y,width,7,cocoa[2]);
    box(start,y,width,3,honey[2]);
    span(start+1,y,width-2,honey[4]);
    span(start,y+3,width,cocoa[0]);
    box(x-1,y+2,2,3,honey[3]); dot(x-1,y+2,wool[4]);
  }
  hand(-1,true);
  if(!turn) hand(1,true);

  // A free end of the scarf changes its arc at each passing pose.
  if(!outfit.long) {
    const origin=back?0:-6;
    for(let i=0;i<13;i++) {
      const u=origin-i, v=27+Math.round(Math.sin(i*.39)*2+wind*i/12);
      box(u,v-1,1,6,scarf[0]);
      box(u,v,1,3,i===10?wool[3]:scarf[2]);
      dot(u,v,scarf[3]);
      if(i===12)for(const dy of [0,2,4])span(u-2,v+dy,3,scarf[3]);
    }
  }
  oval(0,28,11,4,ink);
  oval(0,28,10,3,scarf[1]);
  oval(0,28,10,2,scarf[2]);
  span(-8,29,12,scarf[3]); span(-7,30,4,scarf[4]);
  span(-4,27,11,scarf[1]);
  if(!back) {
    const knot=side ? 5 : -5+focus;
    for(let y=30;y<=35;y++) {
      const x=knot+Math.round((y-30)*.4);
      span(x-2,y,5,scarf[0]);span(x-1,y,3,y===34?wool[3]:scarf[2]);
      dot(x-1,y,scarf[3]);
    }
  }

  // Head and hair. Cover the cheek with a longer lock as the head turns.
  if(outfit.long || outfit.braids) {
    for(const sign of [-1,1]) {
      if(sign>0 && side) continue;
      const x=sign*10-focus;
      if(outfit.braids) {
        for(let j=0;j<5;j++)tuft(x+j%2+Math.round(wind*j*.25),22+j*3,3,hair);
        span(x-2+wind,35,5,scarf[3]);
        span(x-1+wind,36,3,hair[3]);
      } else {
        for(let i=0;i<13;i++) {
          const u=x+Math.round(Math.sin(i*.43)*sign+i*wind*.09);
          span(u-3,21+i,7,ink);
          span(u-2,21+i,5,hair[1]);span(u-1,21+i,2,hair[2]);
          if(i===6||i===8)dot(u,21+i,hair[3]);
        }
      }
    }
  }
  oval(0,17,13,11,ink);
  oval(0,17,12,10,hair[1]);
  oval(-1,16,11,9,hair[2]);
  const faceX=side?7:focus;
  if(!back) {
    const rx=side?6:quarter?9:10;
    oval(faceX,20,rx,7,skin[0]);
    oval(faceX,20,rx-1,7,skin[2]);
    oval(faceX,21,rx-1,5,skin[3]);
    span(faceX-3,26,7,skin[2]);
    function eye(x) {
      span(x-1,18,4,hair[1]);
      if(frame===6) {
        span(x-1,21,4,ink); dot(x-1,20,ink);
      } else {
        box(x,19,3,5,ink);
        span(x,23,2,cocoa[3]);
        dot(x,20,0xffffff);dot(x+1,22,cocoa[3]);
      }
    }
    for(const s of [-1,1]) {
      if(side && s===-1)continue;
      const ex=side?9:faceX-1+s*4;
      eye(ex);
      const blush=side?6:ex+(s===1?2:-1);
      span(blush-1,24,3,0xf38f78);dot(blush-1,24,0xffad8a);
    }
    if(!side)span(faceX,24,2,skin[0]);
    else dot(13,22,skin[3]);
  }
  for(let i=0;i<8;i++) {
    const x=-11+i*3;
    const end=back?24+(i%3):i===0?24:i===7 && !turn?22:16+(i%3);
    const swept=side?4:quarter?3:1;
    for(let y=12;y<=end;y++) {
      const dx=Math.round((end-y)*swept*.16);
      const u=x+dx;
      span(u-1,y,y===end?2:4,hair[0]);
      if(y<end)span(u-1,y,3,hair[1]);
      if(y<end-1)span(u-1,y,2,hair[2]);
      if(y===14+(i%2))span(u-1,y,2,hair[3]);
    }
  }
  if(turn) {
    oval(-7,19,5,7,hair[1]);
    oval(-7,18,4,6,hair[2]);
    span(-10,16,4,hair[3]);span(-6,17,2,hair[3]);
    stroke(-10,18,-8,22,1,hair[1]);
    stroke(-8,19,-6,24,1,hair[1]);
    stroke(-6,18,-4,22,1,hair[3]);
    if(side || back) {
      oval(-1,19,4,7,hair[1]);oval(-2,18,3,6,hair[2]);
      if(!back) {
        oval(1,22,2,2,skin[1]);span(1,21,2,skin[2]);
      }
    }
    if(back)box(10,18,2,5,skin[2]);
  }

  if(hat==='beret') {
    oval(-3,10,14,7,ink);oval(-3,10,13,6,cap[1]);
    oval(-4,9,12,5,cap[2]);oval(-6,8,8,3,cap[3]);
    span(-12,7,6,cap[4]); box(-3,2,3,3,cap[0]);
    for(let i=0;i<23;i++)box(i-11,14-Math.floor(i/6),1,2,cap[1]);
    tuft(-10,12,3,honey);dot(-10,12,wool[4]);
  } else {
    if(hat==='ears') {
      for(const s of [-1,1]) {
        const x=s*10;
        for(let j=0;j<8;j++) {
          span(x-Math.floor(j*.6),2+j,1+2*Math.floor(j*.6),cap[3]);
          if(j>2)span(x-Math.floor(j*.3),2+j,1+2*Math.floor(j*.3),red[3]);
        }
      }
    }
    const brimRow=(13+y0)*SIZE;
    const below=pixels.slice(brimRow,brimRow+10*SIZE);
    oval(0,12,13,9,ink);
    oval(0,11,12,8,cap[1]);
    oval(-1,10,11,7,cap[2]);
    oval(-3,9,9,5,cap[3]);
    span(-6,5,6,cap[4]);span(-8,6,3,cap[4]);
    for(let i=-8;i<=8;i+=4) {
      stroke(i,7,i+(i>0?1:-1),10,1,cap[2]);dot(i-1,8,cap[3]);
      if(hat==='stripe') {
        span(i-2,8,4,wool[3]);span(i-2,10,4,red[2]);
      }
    }
    // Restore the brim shape above the eyes; the cap never covers the face.
    pixels.set(below,brimRow);
    const brim=hat==='earflaps'?wool:cap;
    for(let x=-13;x<=13;x++) {
      const y=11+Math.floor((x-focus)**2/96);
      box(x,y-1,1,5,brim[1]); box(x,y,1,3,brim[x%3===0?2:3]);
      if(x<3)dot(x,y,brim[4]);
    }
    if(hat==='bobble' || hat==='stripe')tuft(-3+wind,6,4,wool);
    for(const s of [-1,1]) {
      if(hat==='earflaps' && !(turn && s>0))tuft(s*12-focus,19,5,wool);
    }
    if(!back) {
      const x=turn ? -4 : -8;
      box(x-1,12,4,3,cocoa[2]);span(x,12,2,honey[4]);dot(x,13,wool[4]);
    }
  }

  for(let k=0;k<pixels.length;k++) {
    let c=pixels[k];
    if(!c && (pixels[k-1] || pixels[k+1] || pixels[k-SIZE] || pixels[k+SIZE])) c=ink;
    if(!c)continue;
    const x=mirror ? SIZE-1-k%SIZE : k%SIZE;
    const index=4*((targetRow*SIZE+Math.floor(k/SIZE))*sheet.width+col*SIZE+x);
    sheet.data[index]=c>>>16;
    sheet.data[index+1]=(c>>8)&255;
    sheet.data[index+2]=c&255;
    sheet.data[index+3]=255;
  }
}

// Both the game and the PNG generator use this RGBA buffer.
export function drawAvatarArt(image, style=0) {
  for(let row=0;row<ROW_DIRECTIONS.length;row++) {
    POSES.idle.forEach((pose,col)=>draw(pose,row,looks[style],image,col,row));
    POSES.walk.forEach((pose,col)=>draw(pose,row,looks[style],image,col,row+ROW_DIRECTIONS.length));
  }
  drawGestures(image,TOP);
}
