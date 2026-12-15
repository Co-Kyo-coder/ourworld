import * as T from 'three';

const tau = 2*Math.PI;
const clamp = T.MathUtils.clamp;
const mix = T.MathUtils.lerp;
const byte = n => clamp(Math.round(n),0,255);
const iron = 0x303640, bronze = 0xca9050, snow = 0xdce7f0;

function texture(bytes,width,height,srgb=false) {
  const tex=new T.DataTexture(bytes,width,height);
  if(srgb) tex.colorSpace=T.SRGBColorSpace;
  tex.magFilter=T.NearestFilter;
  tex.minFilter=T.LinearMipmapLinearFilter;
  tex.generateMipmaps=true;
  tex.anisotropy=4;
  tex.needsUpdate=true;
  return tex;
}

// The street has one continuous 32 px/m material. Its colour, joint relief and
// puddles share a grid so highlights break naturally at the edge of each sett.
function roadway(group,random) {
  const w=1728,h=215;
  const color=new Uint8Array(w*h*4), orm=new Uint8Array(color.length);
  const normal=new Uint8Array(color.length), lift=new Float32Array(w*h);
  const pattern=Float32Array.from({length:128*128},random);
  function noise(x,y,scale){
    const a=x/scale,b=y/scale,i=Math.floor(a),j=Math.floor(b);
    const m=(i&127)+((j&127)<<7),n=((i+1)&127)+((j&127)<<7);
    return mix(mix(pattern[m],pattern[n],a-i),mix(pattern[(m+128)%16384],pattern[(n+128)%16384],a-i),b-j);
  }
  const types=[[114,122,136],[99,110,126],[108,115,128],[120,122,129],
    [102,113,123],[102,106,119],[123,121,125],[104,107,117]];
  let row=0;
  for(let j=0;j<h;row++) {
    const depth=7+Math.floor(4*random());
    for(let i=-(row%2)*7; i<w;){
      const width=10+Math.floor(10*random()), base=types[Math.floor(random()*types.length)];
      const bias=random()*.12;
      for(let py=j;py<Math.min(j+depth,h);py++)for(let px=Math.max(i,0);px<Math.min(w,i+width);px++) {
        const u=px-i,v=py-j, dx=Math.min(u,width-1-u),dy=Math.min(v,depth-1-v);
        const edge=dx+dy<2 || u===0 || v===0 || (dx+dy<3 && random()<.23);
        const noiseA=noise(px,py,4),noiseB=noise(px,py,17);
        const wet=clamp((noise(px,py,41)*.55+noiseB*.3+noiseA*.15-.51)*7,0,1);
        const k=(px+py*w)*4;
        const grit=Math.floor((noiseA*.48+random()*.32+noiseB*.2)*7)*4-12;
        const factor=(edge ? .56 : (v===1||u===1) ? 1.11 : 1)*(1-.135*wet);
        let r=base[0]*factor+grit,g=base[1]*factor+grit,b=base[2]*factor+grit;
        let height=(edge ? -.24 : bias)+grit*.002, rough=edge ? .79 : .62+bias-wet*.46, metal=.015;
        const margin=Math.min(py,h-1-py);
        // Parallel stone borders with brass and dark lozenges.
        if(margin>=21 && margin<=27){
          const d=Math.abs(margin-24)+Math.abs(px%12-6);
          const trim=margin===21||margin===27||d===2;
          r=(trim?166:68)+grit;g=(trim?139:79)+grit;b=(trim?94:99)+grit;
          height=trim ? .12 : .03;metal=trim ? .4 : 0;
        }
        // Inlaid eight-point compass in the central meeting square.
        const cx=px+.5-864,cy=py+.5-96;
        if(Math.abs(cx)<=51 && Math.abs(cy)<=51){
          const radius=Math.hypot(cx,cy);
          if(radius<51){
            const a=Math.atan2(cy,cx), sector=Math.round(a*8/Math.PI);
            const rel=a-sector*Math.PI/8;
            const ray=sector%2===0?39:24;
            const star=radius*(Math.cos(rel)/ray+Math.abs(Math.sin(rel))*.155);
            const line=radius<4 || (radius>7&&radius<8) || radius>49 ||
              Math.abs(radius-42)<.85 || (radius>43&&radius<48&&Math.abs(rel)<.019);
            if(line||star<1){
              const tint=(line||rel<0?1:.69)*(1-wet*.09);
              r=199*tint+grit;g=157*tint+grit;b=98*tint+grit;
              height=.09;rough=.36;metal=.47;
            }else{
              r*=.79;g*=.83;b*=.9;
            }
          }
        }
        const opening=(py<40 && px>32*44.35 && px<32*47.65) ||
          (py>h-40 && ((px>=19*32 && px<=22*32)||(px>=37*32 && px<=40*32)));
        const frost=opening?0:clamp((noiseB*31+noiseA*15+random()*5-margin-6)*.42,0,1);
        color[k]=byte(mix(r,196+grit,frost));color[k+1]=byte(mix(g,211+grit,frost));
        color[k+2]=byte(mix(b,225+grit,frost));color[k+3]=255;
        orm[k]=255;orm[k+1]=byte(mix(rough,.92,frost)*255);orm[k+2]=byte(metal*255);orm[k+3]=255;
        lift[k/4]=height*(1-.63*wet)+frost*.4;
      }
      i+=width;
    }
    j+=depth;
  }
  for(let i=0;i<lift.length;i++){
    const u=i%w,v=Math.floor(i/w),p=i*4;
    const x=lift[u?i-1:i]-lift[u===w-1?i:i+1], y=lift[v?i-w:i]-lift[v===h-1?i:i+w];
    const length=127/Math.sqrt(1+x*x+y*y);
    normal[p]=byte(128+x*length);normal[p+1]=byte(128+y*length);
    normal[p+2]=byte(128+length);normal[p+3]=255;
  }
  const response=texture(orm,w,h);
  const mat=new T.MeshStandardMaterial({
    map:texture(color,w,h,true),normalMap:texture(normal,w,h),
    roughnessMap:response,metalnessMap:response,metalness:1,roughness:1
  });
  const plane=new T.Mesh(new T.PlaneGeometry(54,6.72),mat);
  plane.rotation.x=-Math.PI/2;
  plane.position.set(15,0,-.36);
  plane.receiveShadow=true;
  plane.name='quay-cobbles';
  group.add(plane);
}

// Batched low-poly masonry and joinery. UVs use world metres for the same
// texel size on the narrowest sill and the tall riverside retaining wall.
function details(group,random) {
  const batches=new Map();
  function quad(a,b,c,d,color,finish='stone',value=1){
    if(!batches.has(finish))batches.set(finish,{pos:[],rgb:[],uv:[]});
    const {pos,rgb,uv}=batches.get(finish);
    const tint=new T.Color(color).multiplyScalar(value);
    for(const [x,y,z] of [a,c,b,a,d,c]){
      pos.push(x,y,z);
      rgb.push(tint.r,tint.g,tint.b);
      uv.push((x+.41*y)*.5,(z+.9*y)*.5);
    }
  }
  function shell(upper,lower,color,finish){
    const n=upper.length;
    for(let i=0;i<n;i++){
      const j=(i+1)%n;
      quad(upper[i],lower[i],lower[j],upper[j],color,finish,.86);
    }
  }
  function beam(a,b,w,h,color,finish){
    const dx=b[0]-a[0],dz=b[2]-a[2],length=Math.hypot(dx,dz);
    const vx=length?dz*w/length*.5:0,vz=length?-dx*w/length*.5:0;
    const shift=([x,y,z],sign)=>[x+vx*sign,y,z+vz*sign];
    const edge=[shift(a,1),shift(b,1),shift(b,-1),shift(a,-1)];
    const lower=edge.map(([x,y,z])=>[x,y-h,z]);
    quad(...edge,color,finish);
    shell(edge,lower,color,finish);
    quad(...lower.reverse(),color,finish,.6);
  }
  // All boxes take the elevation of the *top* face.
  function box(x,y,z,w,h,d,color,finish){
    beam([x-w*.5,y,z],[x+w*.5,y,z],d,h,color,finish);
  }
  function drum(x,y,z,r,h,color,finish='metal',count=12,lowerR=r){
    const ring=(radius,height)=>Array.from({length:count},(_,i)=>
      [x+Math.cos(i*tau/count)*radius,height,z+Math.sin(i*tau/count)*radius]);
    const upper=ring(r,y),lower=ring(lowerR,y-h);
    shell(upper,lower,color,finish);
    for(let i=1;i<count-1;i+=2)quad(upper[0],upper[i],upper[i+1],upper[i+2]??upper[0],color,finish);
  }
  function finish(){
    for(const [name,{pos,rgb,uv}] of batches){
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
      g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
      g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      g.computeVertexNormals();
      const mat=name==='lit' ? new T.MeshBasicMaterial({vertexColors:true}) :
        new T.MeshStandardMaterial({vertexColors:true,roughness:name==='metal' ? .32 : .74,metalness:name==='metal' ? .42 : .015});
      if(name==='stone'||name==='wood'||name==='snow'){
        const data=new Uint8Array(64*64*4);
        for(let i=0;i<4096;i++){
          const grain=name==='wood'?Math.cos(tau*(i%64)/8+Math.sin(tau*Math.floor(i/64)/64)*.53):0;
          const range=name==='snow'?15:49;
          const light=byte(255-range*(.14+.70*random()+.16*grain));
          data.set([light,light,light,255],i*4);
        }
        const map=texture(data,64,64);
        map.wrapS=map.wrapT=T.RepeatWrapping;
        mat.map=map;
      }
      const mesh=new T.Mesh(g,mat);
      mesh.name='quay-'+name;
      mesh.castShadow=mesh.receiveShadow=name!=='lit';
      group.add(mesh);
    }
  }
  return {box,quad,beam,drum,shell,finish};
}

function promenade({box,beam,drum},random){
  const setts=[0x858792,0x747985,0x757482,0x7b8291,0x666e80,0x7c7e85,0x888693];
  const brick=()=>setts[Math.floor(random()*setts.length)];
  box(15,-.013,-.425,54,1.88,6.59,0x333e50);
  for(let row=0;row<6;row++){
    let x=-12;
    while(x<42){
      const width=Math.min(42-x,.45+random()*.49),y=-row*.24-.032;
      if(width>.012){
        box(x+width*.5,y,2.945,width-.012,.224,.15+random()*.07,brick());
        if(row===0)box(x+width*.5,-.032,3.04,width-.016,.055,.14,0xabb0b2);
      }
      x+=width;
    }
  }
  for(const s of [-1,1])for(let i=0;i<108;i++){
    const x=-11.75+i*.5,z=s===1?2.882:-3.594;
    if(s===1 ? Math.abs(x-34)<1.5 : Math.min(Math.abs(x-8.5),Math.abs(x-26.5))<1.5)continue;
    box(x,.04,z,.49,.106,.245,brick());
    // Level, stepped drifts sit against the kerb, occasionally spilling
    // around its inner edge. No drifts across a stair opening.
    const depth=.12+.085*Math.cos(x*2.6)+random()*.14;
    box(x,.084,z,.504,.045,.226,snow,'snow');
    if(random()<.78)box(x,.105+random()*.044,z,.37+random()*.13,.068,.22,snow,'snow');
    box(x,.036+random()*.022,z-s*(.09+depth/2),.493,.064,depth,0xd3dfe7,'snow');
    if(i%6===0&&s===1) {
      box(x,-.27,3.046,.36,.95,.29,0x535c67);
      box(x,-.2,3.04,.42,.19,.34,0x7a818c);
      box(x,-.87,3.04,.46,.36,.36,0x434e56);
    }
  }
  function stair(x,z0,z1,top,rise,n,width,sections){
    const tread=(z1-z0)/n;
    for(let i=0;i<n;i++){
      const z=z0+tread*(i+.5), y=top-(i+.5)*rise/n;
      const span=width/sections;
      box(x,y-.024,z,width,1.85,tread,0x454c58);
      for(let j=0;j<sections;j++){
        const px=x+(j-(sections-1)*.5)*span;
        box(px,y,z,span-.009,.133,tread+.003,brick());
        box(px,y-.004,z+tread*.5,span-.009,.028,.034,0xadb3bc);
      }
      for(const s of [-1,1]){
        const d=.068+.21*random();
        box(x+s*(width/2-d/2),y+.038,z,d,.047,tread+.002,snow,'snow');
      }
    }
  }
  for(const x of [8.5,26.5]){
    stair(x,-6,-3,1.5,1.5,10,3,5);
    box(x,1.495,-7.5,3,1.65,3,0x414a56);
    for(let i=0;i<8;i++)for(let k=0;k<6;k++){
      box(x-1.25+.5*k,1.5,-8.8125+i*.375,.49,.12,.365,brick());
    }
    for(const sign of [-1,1]){
      const a=x+sign*1.6;
      for(let k=0;k<10;k++){
        const y=1.49-Math.max(0,k-4.5)*.30,z=-8.7+k*.6;
        box(a,y+.19,z,.276,1.95,.61,brick());
        box(a,y+.24,z,.318,.073,.596,0x747b87);
        box(a,y+.288,z,.323,.053,.605,snow,'snow');
      }
      const railHeight=z=>clamp(-.5*(z+3),0,1.5);
      for(let i=0;i<=24;i++){
        const z=-9+i*.25,y=railHeight(z);
        const heavy=i%6===0;
        const d=heavy ? .077 : .032;
        box(a,y+.86,z,d,.76,d,iron,'metal');
        if(heavy) {
          drum(a,y+.938,z,.069,.112,bronze,'metal',8);
          drum(a,y+1,z,.031,.072,bronze,'metal',8,.085);
        }
        if(i===24)continue;
        for(const [dy,w,h,c,m] of [[.87,.081,.079,iron,'metal'],[.41,.043,.044,iron,'metal'],[.893,.068,.024,snow,'snow']]){
          beam([a,y+dy,z],[a,railHeight(z+.25)+dy,z+.25],w,h,c,m);
        }
      }
    }
  }
  stair(34,3,5,0,.6,6,3,6);
}

function landing({box,drum,beam},random){
  const timber=[0x835538,0x875b42,0x724734,0x78513b];
  box(34,-.605,6.3,5.6,.154,2.6,0x342920,'wood');
  for(let i=0;i<28;i++){
    const x=31.3+i*.2;
    box(x,-.60,6.3,.194,.106,2.6,timber[Math.floor(random()*4)],'wood');
    for(const z of [5.16,7.46])box(x,-.595,z,.026,.009,.027,iron,'metal');
    if(i<4 || i>23) {
      box(x,-.552,5.23,.2,.052,.18+.28*random(),snow,'snow');
      box(x,-.57,7.49,.2,.032,.15+.23*random(),snow,'snow');
    }
  }
  for(const z of [5.1,7.5])box(34,-.65,z,5.71,.187,.247,0x62412f,'wood');
  for(const x of [31.3,36.7]){
    for(const z of [5.15,6.35,7.43]){
      drum(x,-.11,z,.128,1.87,0x653e2e,'wood',8);
      for(const y of [-.45,-.401,-.206])drum(x,y,z,.135,.036,y<-.3?0xc39d63:iron,'metal',8);
      drum(x,-.069,z,.126,.047,snow,'snow',8,.133);
    }
    for(let segment=0;segment<2;segment++){
      const rope=t=>[x,-.272-.124*Math.sin(t*Math.PI),segment?6.35+t*1.08:5.15+t*1.2];
      for(let k=0;k<6;k++)beam(rope(k/6),rope((k+1)/6),.03,.032,0xaa8561,'wood');
    }
  }
  for(let i=0;i<3;i++){
    const x=31.88+(i===1 ? .48 : .02), y=i===2 ? .29 : -.16, z=5.47;
    box(x,y,z,.416,.44,.436,0x936642,'wood');
    for(const d of [-.178,.178]){
      box(x+d,y+.01,z,.047,.436,.45,0x60402b,'wood');
      box(x,y-.2+d,z,.458,.048,.451,0x795032,'wood');
    }
    box(x,y+.039,z,.431,.042,.435,snow,'snow');
  }
}

// Riveted river launch. Hull rings taper at the waterline and sweep up at
// the bow. She is moored broadside so both banks see the glazed saloon.
function ferry({box,beam,quad,shell,drum}){
  const x0=34,z0=8.68;
  const mahogany=0x683b28,cream=0xdbc4a0,hull=0x224049;
  const deck=(u,s,drop=0,scale=1)=>[
    x0+3.67*u, -.456+.206*Math.pow(Math.abs(u),4)-drop,
    z0+s*(.94-.87*Math.pow(Math.abs(u),3.86))*scale
  ];
  const rim=(drop,scale)=>{
    const ring=[];
    for(const s of [-1,1])for(let i=0;i<=24;i++)ring.push(deck(s*(1-i/12),s,drop,scale));
    return ring;
  };
  let prev=rim(0,1);
  for(const [dy,size,color] of [[.064,1.02,bronze],[.123,1.02,iron],[.404,.94,hull],[.45,.93,cream],[.76,.78,0x913e30]]){
    const next=rim(dy,size);
    shell(prev,next,color,'metal');
    prev=next;
  }
  for(let j=0;j<24;j++){
    const a=j/12-1,b=(j+1)/12-1;
    quad(deck(a,-1),deck(b,-1),deck(b,1),deck(a,1),j%2?0x805339:0x774a34,'wood');
    for(const s of [-1,1]){
      beam(deck(a,s,-.065),deck(b,s,-.065),.074,.078,mahogany,'wood');
      if(j>=9&&j<=13) continue;
      const p=deck(a,s,-.38);
      box(...p,.035,.356,.035,bronze,'metal');
      beam(p,deck(b,s,-.38),.044,.042,mahogany,'wood');
      beam(deck(a,s,-.21),deck(b,s,-.21),.018,.021,bronze,'metal');
      if(j%4===0)beam(deck(a,s,-.406),deck(b,s,-.406),.046,.024,snow,'snow');
    }
  }
  for(const x of [31.3,36.7]){
    const line=t=>[x+(x<x0?.49:-.49)*t,-.312-.064*Math.sin(Math.PI*t),7.43+t*.49];
    for(let j=0;j<5;j++)beam(line(j/5),line((j+1)/5),.032,.03,0xb09463,'wood');
  }

  // Board-and-batten saloon, cast-brass mullions, snowy overhang.
  const cx=33.84;
  box(cx,.74,z0,3.95,1.22,1.33,mahogany,'wood');
  for(const s of [-1,1]){
    const z=z0+s*.681;
    box(cx,.742,z,3.95,.94,.042,cream,'wood');
    for(let i=-3;i<=3;i++){
      const x=cx+i*.546;
      if(!i){
        box(x,.725,z,.534,1.13,.096,mahogany,'wood');
        box(x,.555,z,.318,.466,.113,0xffb053,'lit');
        box(x-.186,-.053,z,.047,.053,.157,bronze,'metal');
      } else {
        box(x,.61,z,.462,.77,.093,0x46281e,'wood');
        box(x,.534,z,.373,.625,.103,i%3?0xffb763:0xffd98e,'lit');
        box(x,.588,z,.031,.742,.115,0x714021,'wood');
      }
      box(x,.42,z,.468,.041,.12,0x714227,'wood');
      box(x,.623,z,.478,.026,.113,bronze,'metal');
    }
    box(cx,.737,z,4.07,.073,.167,bronze,'metal');
    const front=cx+s*1.985;
    for(const d of [-.4,0,.4]){
      box(front,.59,z0+d,.048,.759,.365,cream,'wood');
      box(front,.532,z0+d,.055,.615,.278,0xffca74,'lit');
      box(front,.396,z0+d,.062,.04,.31,mahogany,'wood');
    }
    for(let k=0;k<6;k++){
      const d=(k+.5)*.139;
      const h=.91-d*d*.13;
      box(cx,h,z0+s*d,4.33,.12,.143,0x33434b,'metal');
      box(cx,h+.052,z0+s*d,4.31,.062,.14,snow,'snow');
    }
    // Paired brass coach lanterns at opposite corners.
    for(const e of [-1,1]){
      const x=cx+e*2.042, z=z0+s*.714;
      drum(x,.52,z,.086,.19,0xffb544,'lit',8);
      drum(x,.34,z,.097,.036,bronze,'metal',8);
      drum(x,.628,z,.032,.112,iron,'metal',8,.115);
      box(x,.78,z,.037,.193,.037,bronze,'metal');
    }
  }
  // Wheelhouse and sight windows.
  box(35.276,1.546,z0,1.006,.599,1.046,mahogany,'wood');
  for(const side of [-1,1]){
    for(let i=-1;i<=1;i++){
      box(35.276+i*.309,1.462,z0+side*.531,.254,.361,.036,0xffd698,'lit');
      box(35.276+side*.505,1.462,z0+.307*i,.036,.361,.254,0xffd698,'lit');
    }
  }
  box(35.276,1.616,z0,1.24,.093,1.28,hull,'metal');
  box(35.276,1.663,z0,1.214,.057,1.246,snow,'snow');
  drum(35.276,1.927,z0,.081,.277,bronze);
  drum(35.276,1.91,z0,.093,.158,0xffbc68,'lit');
  drum(35.276,1.994,z0,.026,.083,iron,'metal',10,.124);
  // Funnel, copper hoops and whistle.
  drum(33.15,2.17,z0,.208,1.259,iron,'metal',16,.248);
  for(const [h,r,d,c] of [[1.036,.299,.095,bronze],[1.762,.236,.426,0x994336],
    [1.385,.254,.043,bronze],[1.778,.246,.048,bronze],[2.135,.264,.082,iron],[2.18,.264,.053,bronze]]){
    drum(33.15,h,z0,r,d,c,'metal',16);
  }
  drum(33.15,2.181,z0,.22,.02,0x121721,'metal',16);
  drum(33.58,1.608,z0,.035,.69,bronze);
  drum(33.58,1.681,z0,.085,.155,bronze,'metal',10,.04);
  drum(33.58,1.704,z0,.083,.032,0x38281e);
}

export function buildQuay(group){
  let state=0x31c9be;
  const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  roadway(group,random);
  const geometry=details(group,random);
  promenade(geometry,random);
  landing(geometry,random);
  ferry(geometry);
  geometry.finish();
}
