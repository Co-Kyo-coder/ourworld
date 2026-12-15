// The two built-in wardrobes share a seven-frame rhythm. Read only the
// front-facing idle cell, keeping the source sheets (and custom art) intact.
const cache=new WeakMap();

export function gestureSheet(base){
  if(cache.has(base))return cache.get(base);
  const n=base.width/7;
  if((n!==32 && n!==56)||base.height!==10*n)throw Error('Expected a built-in 7 × 10 character sheet');
  const out=document.createElement('canvas');
  out.width=base.width;out.height=n*13;
  const ctx=out.getContext('2d');
  ctx.drawImage(base,0,0);
  const src=ctx.getImageData(0,0,n,n).data;
  const front=new Uint32Array(n*n);
  for(let i=0;i<front.length;i++){
    const k=i*4;
    if(src[k+3])front[i]=src[k]<<16|src[k+1]<<8|src[k+2];
  }
  const extra=ctx.createImageData(out.width,3*n);
  for(let row=0;row<3;row++)for(let i=0;i<7;i++)pose(extra,front,n,row,i);
  ctx.putImageData(extra,0,n*10);
  cache.set(base,out);
  return out;
}

function pose(sheet,front,n,action,i){
  const winter=n===56,mid=n/2;
  const wave=action===0,joy=action===1;
  const at=(x,y)=>front[y*n+x];
  const ink=winter?0x1c1528:0x160f1a;
  const skin=winter?0xffd4a2:0xffe1bd;
  const coat=winter?at(31,35):at(15,20);
  const shade=winter?at(20,44):at(15,23);
  const trim=winter?at(21,44):0xffeac4;
  const snow=0xfff5d3;
  const bend=joy?[0,1,-1,-1,-1,1,0][i]:wave?[0,0,-1,0,0,-1,0][i]:[0,1,0,-1,0,0,0][i];
  const dy=bend>0&&winter?2:bend;
  const pixel=(x,y,c)=>{
    if(x<0||x>=n||y<0||y>=n||!c)return;
    const k=4*((y+n*action)*sheet.width+i*n+x);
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

  // Rebuild the coat edges previously hidden by the lowered arms. Keep
  // long braids, the apple basket, scarf and leather satchel in their layers.
  const basket=!winter&&at(8,22)===0xa85427;
  const braids=winter&&at(17,37)===ink;
  const bag=winter&&at(32,44)===ink;
  function body(x,y){
    const u=x-mid,s=Math.abs(u);
    if(!winter){
      if((u>0||!wave)&&!(basket&&u<0)&&y>=20&&y<=24&&(x<12||x>19)){
        if(u<0&&y<=21&&at(6,19))return at(x,y);
        return x===11||x===20?ink:0;
      }
    }else if((u>0||!wave)&&s>=6&&y>=(braids?37:34)&&y<=42){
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
  const hem=winter?45:25;
  const kick=joy?[0,0,1,2,1,0,0][i]:0;
  for(let y=n-1;y>=0;y--)for(let x=0;x<n;x++){
    const foot=y>hem;
    const dx=foot?(x<mid?-1:1)*kick*(winter?2:1):0;
    const lift=foot?Math.min(0,dy)-kick:dy;
    pixel(x+dx,y+lift,body(x,y));
  }

  // Happy closed eyes, a wink, and a small open smile.
  const smiling=joy||(!wave&&i>=1&&i<=4);
  for(const s of [-1,1]){
    if(!smiling&&!(wave&&s>0&&(i===2||i===3)))continue;
    if(winter){
      const x=mid+s*4;
      rect(x-1,19+dy,3,5,skin);
      rect(x-1,20+dy,3,2,ink);
      for(const k of [-2,2])rect(x+k,21+dy,1,2,ink);
      rect(x+s*2-1,24+dy,3,1,0xfa847c);
    }else{
      const x=s<0?13:18;
      pixel(x,11+dy,skin);
      rect(x-1,12+dy,3,1,ink);
      pixel(x,13+dy,skin);
      for(const k of [-1,1])pixel(x+k,13+dy,ink);
    }
  }
  if(winter){
    for(const x of [26,30])pixel(x,23+dy,0x994652);
    rect(27,24+dy,3,1,0x994652);
    if(joy&&kick){rect(27,23+dy,3,2,0x682843);rect(27,25+dy,3,1,0xee665e);}
  }else {
    rect(15,14+dy,2,1,0xa53c4d);
    if(joy&&kick)rect(15,15+dy,2,1,0xfa7465);
  }

  // Redraw each sleeve around a shoulder, elbow and wrist. Separate keys
  // for the two sprite sizes avoid resampling their different proportions.
  function arm(sign,handX,handY,elbowX,elbowY){
    const x=mid+sign*handX,y=handY+dy;
    const a=mid+sign*(winter?8:4),b=(winter?34:19)+dy;
    const ex=mid+sign*elbowX,ey=elbowY+dy;
    const r=winter?3:2;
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
    dab(x,y,r,ink);dab(x,y,r-1,winter?0x713a39:skin);
    if(winter){
      rect(x-1,y-1,3,1,0xd79153);
      rect(x-1,y,3,1,0x94563a);
      pixel(cx-1,cy-2,trim);
    } else pixel(x,y+1,0xf4ad87);
  }
  function star(x,y,size,color=0xffbe48){
    if(!size)return;
    rect(x-size,y,2*size+1,1,color);rect(x,y-size,1,2*size+1,color);
    dab(x,y,size>1?1:0,snow);
  }
  function heart(x,y,large){
    const rows=large?[0,3,3,3,2,1,0]:[0,2,2,1,0];
    const r=large?3:2;
    const scale=winter?2:1;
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
    if(winter)arm(1,2*dx-1,2*y-2,14,34);
    else arm(1,dx,y,7,19);
    const size=[0,1,2,1,0,1,2][i];
    star(winter?50:28,(winter?15:8)+dy,size);
    if(size===2)star(winter?45:24,(winter?12:5)+dy,1,0x66e3dc);
  }else if(joy){
    const dx=[9,8,11,11,11,9,8][i],y=[19,21,15,12,15,20,20][i];
    for(const s of [-1,1]){
      if(winter)arm(s,2*dx,2*y-2,14,kick?32:37);
      else arm(s,dx,y,7,kick?17:20);
      const size=[0,1,2,2,1,0,0][i];
      star(mid+s*(winter?21:11),(winter?20:10)-kick*(winter?4:2),size,s<0?0x72dcd2:0xffbf49);
      if(kick===2)star(mid+s*(winter?24:13),winter?34:20,1);
      if(i===5)star(mid+s*(winter?14:8),winter?49:28,1);
    }
  }else{
    const dx=[4,3,3,4,5,6,5][i],y=[21,22,22,21,20,20,21][i];
    for(const s of [-1,1]){
      if(winter)arm(s,dx*2-1,y*2-5,10,38);
      else arm(s,dx,y,6,21);
    }
    const hx=[0,0,0,0,8,10,10][i],hy=[21,20,19,19,17,12,8][i];
    heart(mid+(winter?hx*2:hx),winter?hy*2-4:hy,i>=1&&i<=3);
    if(i>=3)star(mid-(winter?19:10),winter?22:12,i===4?2:1,0xff98b5);
    if(i>=5)star(mid+(winter?17:8),winter?27:16,1);
  }
}
