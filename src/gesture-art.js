import { FRAME as n, BASE_ROWS, DEFAULT_ACTIONS } from '../shared/avatar.js';

// Draw in the same local coordinates as the front pose, with room for effects.
const mid=28,offset=n/2-mid;
export function drawGestures(sheet,top){
  const at=(x,y)=>{
    const k=((y+top)*sheet.width+x+offset)*4;
    const data=sheet.data;
    return data[k]<<16|data[k+1]<<8|data[k+2];
  };
  for(let row=0;row<DEFAULT_ACTIONS.length;row++){
    for(let i=0;i<DEFAULT_ACTIONS[row].frames;i++)pose(sheet,at,top,row,i);
  }
}

function pose(sheet,at,top,action,i){
  const wave=action===0,joy=action===1;
  const ink=0x1c1528,skin=0xffd4a2;
  const coat=at(31,35),shade=at(20,44),trim=at(21,44);
  const snow=0xfff5d3;
  const bend=joy?[0,1,-1,-1,-1,1,0][i]:wave?[0,0,-1,0,0,-1,0][i]:[0,1,0,-1,0,0,0][i];
  const dy=bend>0?2:bend;
  const pixel=(x,y,c)=>{
    x+=offset; y+=top;
    if(x<0||x>=n||y<0||y>=n||!c)return;
    const k=4*((y+n*(BASE_ROWS+action))*sheet.width+i*n+x);
    sheet.data[k]=c>>16;sheet.data[k+1]=c>>8&255;sheet.data[k+2]=c&255;sheet.data[k+3]=255;
  };
  function rect(x,y,w,h,c){
    for(let a=y;a<y+h;a++)for(let b=x;b<x+w;b++)pixel(b,a,c);
  }
  function dab(x,y,r,c){
    for(let j=-r;j<=r;j++){
      const span=Math.round(Math.sqrt(r*r-j*j));
      rect(x-span,y+j,2*span+1,1,c);
    }
  }

  // Restore the coat behind raised arms.
  const braids=at(17,37)===ink;
  const bag=at(32,44)===ink;
  function body(x,y){
    const u=x-mid,s=Math.abs(u);
    if((u>0||!wave)&&s>=6&&y>=(braids?37:34)&&y<=42){
      const r=y>39?9:8;
      if(bag&&u>0&&y>=36){
        if(u>10)return 0;
        if(u===10||y===36)return ink;
        if(u<=7&&(y===39||y===40))return 0xeaaa4d;
        return [0xc57834,0xffda75,0xc57834,0x2f1c2a,0x6b3e36,0x6b3e36][y-37];
      }
      if(s>r+2)return 0;
      if(s>r)return ink;
      if(y===42)return u>0&&s>=5?0xa49399:0xf0dfbf;
      return s===r?at(19,44):s===r-1?shade:u<0?trim:coat;
    }
    return at(x,y);
  }
  // Plant the boots on the anticipation and landing frames, then tuck
  // both knees outwards during the jump. All poses retain the same pivot.
  const hem=45;
  const kick=joy?[0,0,1,2,1,0,0][i]:0;
  for(let y=n-1-top;y>=-top;y--)for(let x=-offset;x<n-offset;x++){
    const foot=y>hem;
    const dx=foot?(x<mid?-1:1)*kick*2:0;
    const lift=foot?Math.min(0,dy)-kick:dy;
    pixel(x+dx,y+lift,body(x,y));
  }

  // Happy closed eyes, a wink, and a small open smile.
  const smiling=joy||(!wave&&i>=1&&i<=4);
  for(const s of [-1,1]){
    if(!smiling&&!(wave&&s>0&&(i===2||i===3)))continue;
    const x=mid+s*4;
    rect(x-1,19+dy,3,5,skin);
    rect(x-1,20+dy,3,2,ink);
    for(const k of [-2,2])rect(x+k,21+dy,1,2,ink);
    rect(x+s*2-1,24+dy,3,1,0xfa847c);
  }
  for(const x of [26,30])pixel(x,23+dy,0x994652);
  rect(27,24+dy,3,1,0x994652);
  if(joy&&kick){rect(27,23+dy,3,2,0x682843);rect(27,25+dy,3,1,0xee665e);}

  function arm(sign,handX,handY,elbowX,elbowY){
    const x=mid+sign*handX,y=handY+dy;
    const a=mid+sign*8,b=34+dy;
    const ex=mid+sign*elbowX,ey=elbowY+dy;
    const r=3;
    function segment(ax,ay,bx,by,r,c){
      const steps=Math.max(1,Math.abs(ax-bx),Math.abs(ay-by));
      for(let j=0;j<=steps;j++)dab(ax+Math.round((bx-ax)*j/steps),ay+Math.round((by-ay)*j/steps),r,c);
    }
    for(const [size,color] of [[r,ink],[r-1,shade],[r-2,coat]]){
      segment(a,b,ex,ey,size,color);segment(ex,ey,x,y,size,color);
    }
    const ratio=Math.min(1,(r+1)/Math.max(1,Math.hypot(ex-x,ey-y)));
    const cx=x+Math.round((ex-x)*ratio),cy=y+Math.round((ey-y)*ratio);
    dab(cx,cy,r,ink);dab(cx,cy,r-1,snow);
    dab(x,y,r,ink);dab(x,y,r-1,0x713a39);
    rect(x-1,y-1,3,1,0xd79153);
    rect(x-1,y,3,1,0x94563a);
    pixel(cx-1,cy-2,trim);
  }
  function star(x,y,size,color=0xffbe48){
    if(!size)return;
    rect(x-size,y,2*size+1,1,color);rect(x,y-size,1,2*size+1,color);
    dab(x,y,size>1?1:0,snow);
  }
  function heart(x,y,large){
    const rows=large?[0,3,3,3,2,1,0]:[0,2,2,1,0];
    const r=large?3:2;
    const scale=2;
    function fill(edge){
      const pad=edge?1:0;
      for(let j=0;j<rows.length;j++){
        const width=rows[j];
        const centers=j===0?[1-r,r-1]:[0];
        for(const center of centers){
          const w=j===0&&large?1:width;
          rect(x+(center-w)*scale-pad,y+(j-r)*scale-pad,(w*2+1)*scale+pad*2,scale+pad*2,
            edge?0x81284b:j<2?0xff8197:j===2?0xff5571:0xe3315b);
        }
      }
    }
    fill(true);fill(false);
    if(large)rect(x-2*scale,y-2*scale,scale,scale,0xfff1ce);
  }
  if(wave){
    const dx=[8,11,9,11,12,10,9][i],y=[18,15,12,13,15,13,13][i];
    arm(1,2*dx-1,2*y-2,14,34);
    const size=[0,1,2,1,0,1,2][i];
    star(50,15+dy,size);
    if(size===2)star(45,12+dy,1,0x66e3dc);
  }else if(joy){
    const dx=[9,8,11,11,11,9,8][i],y=[19,21,15,12,15,20,20][i];
    for(const s of [-1,1]){
      arm(s,2*dx,2*y-2,14,kick?32:37);
      const size=[0,1,2,2,1,0,0][i];
      star(mid+s*21,20-kick*4,size,s<0?0x72dcd2:0xffbf49);
      if(kick===2)star(mid+s*24,34,1);
      if(i===5)star(mid+s*14,49,1);
    }
  }else{
    const dx=[4,3,3,4,5,6,5][i],y=[21,22,22,21,20,20,21][i];
    for(const s of [-1,1]){
      arm(s,dx*2-1,y*2-5,10,38);
    }
    const hx=[0,0,0,0,8,10,10][i],hy=[21,20,19,19,17,12,8][i];
    heart(mid+hx*2,hy*2-4,i>=1&&i<=3);
    if(i>=3)star(mid-19,22,i===4?2:1,0xff98b5);
    if(i>=5)star(mid+17,27,1);
  }
}
