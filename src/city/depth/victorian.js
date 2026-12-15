import * as T from 'three';

// Sign, trim, brick, window display, initial seed. Each shop keeps the same
// details when the creator moves it, reorders the sites or removes a neighbour.
const styles = [
  ['TOYS',0x713a3f,0xcd8367,2,4198512822],
  ['TEA ROOM',0x375c63,0xb67662,2,1489945885],
  ['ARTS',0x3f536d,0xd4a977,0,214723589],
  ['FLOWERS',0x24564e,0xab6954,3,2851084493],
  ['BOOKS',0x184f51,0xbc644d,0,1226131223],
  ['BAKERY',0x823b33,0xe2a979,1,2660407188],
  ['COFFEE',0x2f5364,0xaf6552,2,2943988942],
  ['MUSIC',0x643949,0xba7a5f,0,3036184488],
  ['POST',0x852b2c,0xdba77c,0,2543490458],
  ['INN',0x274e42,0xaf685a,2,1505187876],
];

// The original shopfronts prop remains available as a single optional row.
export const shopfronts = [
  [-9.7,4.6,4.7327,2],[-5,4.8,4.3303,3],[-.25,4.7,4.1409,2],[4.4,4.6,4.5325,3],
  [12.8,5,4.2911,3],[17.7,4.8,4.5042,2],[22.4,4.6,4.5463,3],
  [30.6,4.6,4.56,2],[35.25,4.7,4.4868,3],[39.8,4.4,4.3326,2],
].map(([x,w,d,floors],shop)=>({x,y:0,z:-3.72-d*.5,w,d,floors,shop,yaw:0,seed:0}));
const p=(x,y,z)=>new T.Vector3(x,y,z);
const pair=[-1,1], gold=0xdeab5d, ice=0xd9e5f1, cream=0xdcb993, soot=0x283042;
function random(seed) {
  return () => ((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
}

// Five-column pixel capitals drawn into the signboards with a gilt shadow.
const letters={
  A:[14,17,17,31,17,17,17], B:[30,17,17,30,17,17,30], C:[15,16,16,16,16,16,15],
  E:[31,16,16,30,16,16,31], F:[31,16,16,30,16,16,16], I:[14,4,4,4,4,4,14],
  K:[17,18,20,24,20,18,17], L:[16,16,16,16,16,16,31], M:[17,27,21,21,17,17,17],
  N:[17,25,25,21,19,19,17], O:[14,17,17,17,17,17,14], P:[30,17,17,30,16,16,16],
  R:[30,17,17,30,20,18,17], S:[15,16,16,14,1,1,30], T:[31,4,4,4,4,4,4],
  U:[17,17,17,17,17,17,14], W:[17,17,17,21,21,21,10], Y:[17,17,10,4,4,4,4],
};
function pixelMap(w,h,draw,repeat=false) {
  const buf=new Uint8Array(w*h*4);
  function dot(x,y,rgb,k=1){
    if(x<0||x>=w||y<0||y>=h)return;
    const index=4*(x+w*y);
    for(let i=0;i<3;i++)buf[index+i]=Math.min(255,Math.round(((rgb>>(16-8*i))&255)*k));
    buf[index+3]=255;
  }
  function rect(x,y,width,height,color,k){
    for(let j=y;j<y+height;j++)for(let i=x;i<x+width;i++)dot(i,j,color,k);
  }
  draw(dot,rect,random(319));
  const tex=new T.DataTexture(buf,w,h);
  tex.colorSpace=T.SRGBColorSpace;
  if(repeat)tex.wrapS=tex.wrapT=T.RepeatWrapping;
  tex.magFilter=T.NearestFilter;tex.minFilter=T.LinearMipmapLinearFilter;
  tex.generateMipmaps=true;tex.needsUpdate=true;
  return tex;
}

// Lower-left origin. Ten 128 × 64 shop strips, then four upper windows.
function shopAtlas(){
  return pixelMap(128,704,(dot,rect,rng)=>{
    function pendant(x,y,n) {
      rect(x,y,1,n,0x613725);
      rect(x-2,y-1,5,2,0x603522);
      rect(x-4,y-3,9,2,0xa34f23);
      rect(x-3,y-4,7,1,0xffdf82);
      rect(x-1,y-6,3,2,0xfff5d7);
    }
    function books(x,y,w) {
      const palette=[0x8e3023,0x634032,0x23454e,0xba632f,0x366560,0x442932];
      while(w>=3){
        const h=4+Math.floor(rng()*5),b=2+Math.floor(rng()*2);
        rect(x,y,b,h,palette[Math.floor(rng()*6)]);
        dot(x,y+1,0xecaa57);dot(x,y+h-2,0xffce7c);
        x+=b;w-=b;
      }
    }
    function goods(x,y,kind){
      if(!kind)books(x-7,y,16);
      if(kind===1) {
        rect(x-7,y,15,1,0xe9bb79);
        rect(x-6,y+1,13,3,0xb45b21);
        rect(x-5,y+3,11,2,0xe99634);
        rect(x-4,y+5,9,1,0xffd36e);
        for(let i=-3;i<=3;i+=3)rect(x+i,y+3,1,2,0xffecac);
      }
      if(kind===2) {
        rect(x-5,y,12,1,0xa6663c);
        rect(x-2,y+1,6,1,0xbd8665);
        rect(x-4,y+2,10,4,0xffdb99);
        rect(x-4,y+2,8,4,0x46706b);
        rect(x-4,y+5,8,1,0xffe8b8);
        for(let i=0;i<5;i++)dot(x+(i%3),y+i+7,0xffda92);
      }
      if(kind===3){
        rect(x-2,y,5,5,0x934832);rect(x-3,y+4,7,2,0xc67242);
        for(let i=0;i<10;i++) {
          const dx=x-5+Math.floor(rng()*10),dy=y+6+Math.floor(rng()*7);
          rect(dx,dy,3,3,i<5?0x2a6146:0xdd5252);
          dot(dx+1,dy+1,0xfaca73);
        }
      }
    }
    styles.forEach(([name,paint,,kind],index)=>{
      const y=index*64;
      for(let j=0;j<44;j++) for(let i=0;i<128;i++){
        const light=.53+.48*Math.sin(Math.PI*(j+3)/49)+.045*Math.cos(i*.19)+rng()*.045;
        dot(i,y+j,0xffb355,light);
      }
      for(let i=0;i<9;i++) {
        const x=i*11;
        rect(x,y+14,10,15,0x803a20,.54+.35*rng());
        books(x,y+15,10);
        rect(x,y+30,13,2,0x814325);
      }
      for(const i of [15,47,79])pendant(i,y+35,9);
      rect(0,y,96,4,0x3b2321);
      for(const j of [4,17]){
        rect(0,y+j,96,2,0x62311d);
        rect(0,y+j+2,96,1,0xcf7d38);
        for(let i=0;i<5;i++)goods(i*19+9,y+j+3,kind);
      }
      for(let j=0;j<42;j++)for(let i=1;i<93;i++)
        if((i-j+48)%33===1 || (j>20 && (i-j+48)%33===4))dot(i,y+j,0xffdc94,.74);
      rect(0,y+40,96,4,0x5f301e);
      for(let x=3;x<94;x+=6)rect(x,y+40,4,3,0xfbb351);
      pendant(112,y+34,10);
      rect(100,y+4,24,2,0xbe6c34);
      rect(100,y+5,24,13,0x58342a);books(101,y+5,23);
      for(let j=0;j<16;j++)rect(0,y+46+j,128,1,paint,.45+.25*Math.sin(j*.17)+rng()*.17);
      for(let x=6;x<123;x+=3) for(const j of [47,60])dot(x,y+j,0xc39354);
      const mid=64-((name.length*8-3)>>1);
      for(const s of pair) {
        const cx=64+s*(72-mid+5);
        rect(cx-9,y+53,19,1,0x966a42);rect(cx-3,y+52,7,3,0xf3bf69);
        rect(cx-1,y+50,3,7,0xf3bf69);dot(cx,y+53,0xfff8d1);
      }
      for(const [i,ch] of [...name].entries())letters[ch]?.forEach((line,j)=>{
        for(let bit=0;bit<5;bit++)if(line&(16>>bit)){
          const x=mid+i*8+bit,h=y+57-j;
          dot(x+1,h-1,0x78522e);dot(x,h,j<3?0xffefb1:0xedba70);
        }
      });
    });
    for(let t=0;t<4;t++) {
      const x=t*32;
      for(let j=0;j<48;j++)for(let i=0;i<32;i++){
        const edge=Math.min(i,31-i);
        const k=.47+.52*Math.sin((j+7)*.056)+.06*rng();
        const curtain=edge<3+(j>24?(j-24)*.24:1.5);
        dot(x+i,640+j,curtain?0x863e2d:0xffc271,k*[1,.82,.63,.39][t]);
      }
      if(t<2)pendant(x+16,678,10);
      if(t===0)books(x+5,640,21);
      if(t===3)rect(x,640,32,48,0x344052);
    }
  });
}

function surface(type) {
  return pixelMap(96,96,(dot,rect,rng)=>{
    const w=12,h=type==='brick'?6:8;
    for(let row=0;row<96/h;row++)for(let col=-1;col<8;col++){
      const value=.75+.23*rng();
      for(let i=0;i<w;i++)for(let j=0;j<h;j++){
        const x=w*col+i+(row%2)*6,y=h*row+j;
        let k=value-.07*rng();
        if(type==='brick')k*=!i||!j?.48:j===h-1?1.11:1;
        if(type==='slate')k*=!i||j===h-1?.53:!j?1.24:1;
        if(type==='snow')k=.915+.076*rng()-.021*Math.cos(y*.33+x*.12);
        if(type==='timber')k=.9+.07*Math.sin(x*3+Math.floor(y/14))-.09*rng();
        dot(x,y,0xffffff,k);
      }
    }
  },true);
}

// Leave a shared wall plain. Side windows and projecting sills belong to
// exposed walls, regardless of the shop's style or its orientation.
function exposedSides(site,sites) {
  const c=Math.cos(site.yaw),s=Math.sin(site.yaw);
  return pair.filter(side=>!sites.some(other=>{
    if(site===other || Math.abs(site.y-other.y)>.05 || Math.cos(site.yaw-other.yaw)<.9999)return false;
    const dx=other.x-site.x, dz=other.z-site.z;
    const gap=c*dx-s*dz-side*(site.w+other.w)*.5;
    const setback=s*dx+c*dz+(other.d-site.d)*.5;
    return Math.abs(gap)<.05 && Math.abs(setback)<.05;
  }));
}

function model(group) {
  const batches = new Map(), palette=new Map();
  const origin=new T.Matrix4(),world=new T.Vector3();
  let outer,edge;
  function setSite(site,sides,w){
    // The local model is drawn from the facade inward. Map positions refer
    // to the footprint centre, including when the building faces a side alley.
    origin.makeRotationY(site.yaw).setPosition(site.x,site.y,site.z);
    origin.scale(p(site.w/w,1,1));
    origin.multiply(new T.Matrix4().makeTranslation(0,0,site.d*.5));
    outer=sides;
    edge=w*.5-.64;
  }
  function quad(key,color,a,b,c,d,uv){
    if(!batches.has(key))batches.set(key,{pos:[],rgb:[],uvs:[],idx:[]});
    const {pos,rgb,uvs,idx}=batches.get(key);
    const i=pos.length/3;
    if(!palette.has(color))palette.set(color,new T.Color(color));
    const k=palette.get(color);
    for(const q of [a,b,c,d]) {
      world.copy(q);
      // Tuck projecting details in at an alley opening.
      for(const side of outer)world.x-=side*Math.max(0,side*q.x-edge)*.27;
      world.applyMatrix4(origin);
      pos.push(world.x,world.y,world.z);
      rgb.push(k.r,k.g,k.b);
    }
    const [x,y,w,h,topW=w]=uv||[0,0,a.distanceTo(b)/3,a.distanceTo(d)/3];
    uvs.push(x,y,x+w,y,x+.5*(w+topW),y+h,x+.5*(w-topW),y+h);
    idx.push(i,i+1,i+2,i,i+2,i+3);
  }
  function box(x,y,z,w,h,d,color,key='timber',rot){
    const corners=[];
    for(let i=0;i<8;i++) {
      const q=p((i&1?.5:-.5)*w,(i&2?.5:-.5)*h,(i&4?.5:-.5)*d);
      if(rot)q.applyQuaternion(rot);
      corners.push(q.add(p(x,y,z)));
    }
    const face=(a,b,c,d)=>quad(key,color,corners[a],corners[b],corners[c],corners[d]);
    face(4,5,7,6); face(1,0,2,3); face(5,1,3,7);
    face(0,4,6,2); face(6,7,3,2); face(0,1,5,4);
  }
  function beam(a,b,w,d,color,key='timber'){
    const centre=a.clone().lerp(b,.5),direction=b.clone().sub(a);
    const rotation=new T.Quaternion().setFromUnitVectors(p(0,1,0),direction.normalize());
    box(centre.x,centre.y,centre.z,w,a.distanceTo(b)+.008,d,color,key,rotation);
  }
  function paint(x,y,z,w,h,tx,ty,tw,th) {
    const a=x-w/2,b=x+w/2;
    quad('shop',0xffffff,p(a,y,z),p(b,y,z),p(b,y+h,z),p(a,y+h,z),
      [(tx+.5)/128,(ty+.5)/704,(tw-1)/128,(th-1)/704]);
  }
  function bake(){
    for(const [key,{pos,rgb,uvs,idx}] of batches){
      const geometry=new T.BufferGeometry();
      geometry.setAttribute('position',new T.Float32BufferAttribute(pos,3));
      geometry.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
      geometry.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
      geometry.setIndex(idx);
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      const light=key==='shop'||key==='lamp';
      const mat=light?new T.MeshBasicMaterial({vertexColors:true,map:key==='shop'?shopAtlas():null}):
        new T.MeshStandardMaterial({map:surface(key),vertexColors:true,roughness:key==='snow'?.73:.88});
      const mesh=new T.Mesh(geometry,mat);
      mesh.castShadow=mesh.receiveShadow=!light;
      mesh.name='Shop · '+key;
      group.add(mesh);
    }
  }
  return {setSite,box,quad,beam,paint,bake};
}

function snow({box},x,y,z,w,d,rng){
  box(x,y+.029,z,w,.063,d,ice,'snow');
  const n=Math.ceil(w/.33);
  for(let i=0;i<n;i++){
    const h=.022+.053*rng();
    box(x-w*.5+(i+.5)*w/n,y+.054+h*.26,z+.014,w/n,.044+h,d-.019,0xe9f4ff,'snow');
  }
}

function bay(m,x,y,z,k,rng) {
  const {box,beam,paint}=m;
  const r=.462,cy=y+1.01;
  box(x,y+.53,z,.977,1.1,.135,soot);
  paint(x,y,z+.074,.886,1.015,32*k,640,32,32);
  // Splayed stone voussoirs and spokes of the fanlight.
  const end=(i,rad)=>p(x+Math.cos(i*Math.PI/10)*rad,cy+Math.sin(i*Math.PI/10)*rad,z+.074);
  for(let j=0;j<10;j++){
    const a=end(j,r), b=end(j+1,r);
    beam(a,b,j===4||j===5?.179:.139,.165,j%2?cream:0xc29e7a);
    const u=end(j,r*.87), t=end(j+1,r*.87),c=p(x,cy,z+.07);
    const hue=[0xffbd60,0xce8945,0x915833,0x354658][k];
    m.quad('lamp',hue,c.clone().lerp(u,.01),u,t,c.clone().lerp(t,.01));
    if(j%2===1)beam(c,u,.027,.036,soot);
  }
  for(const s of pair){
    box(x+s*r,y+.494,z+.064,.115,1.066,.153,cream);
    box(x+s*r,y+.971,z+.061,.17,.12,.18,0xc59a70);
  }
  box(x,y+.49,z+.092,.044,1.03,.067,soot);
  for(const v of [.46,1.003])box(x,y+v,z+.097,.924,.049,.079,soot);
  box(x,y-.072,z+.086,1.206,.14,.278,cream);
  snow(m,x,y-.013,z+.121,1.225,.231,rng);
}

function shop(m,index,c,w,paintColor,kind,rng){
  const {box,beam,paint}=m;
  const edge=w*.5,side=index%2?1:-1;
  const door=c+side*(edge-.844),cx=c-side*.624;
  const ww=w-1.884;
  box(c,1.239,.047,w-.024,2.49,.113,paintColor);
  box(c,.131,.138,w-.024,.22,.253,soot);
  box(door,1,.141,1.119,1.968,.097,soot);
  box(door,.938,.195,.926,1.791,.084,paintColor);
  paint(door,.683,.242,.702,1.105,100,index*64,24,44);
  for(const s of pair) {
    box(door+s*.415,1.21,.263,.073,1.183,.079,soot);
    box(door+s*.214,.388,.241,.342,.425,.056,soot);
    box(door+s*.214,.388,.271,.291,.356,.05,paintColor);
    box(c+s*(edge-.111),1.046,.18,.176,1.985,.282,soot);
  }
  box(door,1.242,.27,.026,1.067,.063,soot);
  box(door,1.456,.27,.726,.039,.061,soot);
  box(door+.356,.81,.298,.074,.21,.064,gold);
  box(door+.349,.844,.354,.084,.071,.068,0xffcc72,'lamp');
  box(door,.042,.295,1.347,.092,.44,0x9d978c,'snow');
  for(const dx of [-ww*.5,ww*.5]) {
    const x=cx+dx;
    box(x,1.007,.218,.156,1.945,.251,paintColor);
    for(const h of [.232,1.856])box(x,h,.221,.229,.13,.27,gold);
  }
  paint(cx,.453,.154,ww-.108,1.404,0,index*64,96,44);
  for(let i=1;i<4;i++){
    const x=cx+(i/4-.5)*ww;
    box(x,1.13,.198,.06,1.441,.086,soot);
    box(x-.024,1.13,.241,.018,1.441,.015,0x927455);
  }
  box(cx,1.577,.21,ww,.058,.096,soot);
  box(cx,.402,.248,ww+.099,.12,.289,paintColor);
  snow(m,cx,.451,.324,ww+.061,.142,rng);
  for(let j=0;j<3;j++){
    const x=cx+(j-1)*ww/3;
    box(x,.258,.169,ww*.273,.154,.156,0x1e2734);
    box(x,.254,.25,ww*.263,.114,.028,paintColor);
  }
  // Projecting carved fascia, striped cloth valance and a snow-capped cornice.
  box(c,2.188,.183,w-.05,.628,.296,soot);
  paint(c,1.982,.335,w-.295,.434,0,index*64+46,128,16);
  for (const y of [1.968,2.428])box(c,y,.355,w-.073,.028,.038,gold);
  box(c,2.51,.185,w-.04,.112,.452,paintColor);
  snow(m,c,2.57,.212,w-.034,.433,rng);
  if(kind===1||kind===3||index===6){
    const steps=16,dx=ww/steps;
    for(let i=0;i<steps;i++){
      const x=cx-ww*.5+dx*(i+.5), shade=i%2?paintColor:cream;
      beam(p(x,1.946,.173),p(x,1.759,.519),dx,.049,shade);
      box(x,1.712,.522,dx,.127,.05,shade);
      box(x,1.637,.522,dx*.654,.049,.048,shade);
      if(i%4<2)box(x,1.809,.469,dx,.053,.097,ice,'snow');
    }
  }
  const lx=door+side*.537;
  box(lx,1.877,.342,.06,.103,.345,soot);
  box(lx,1.632,.432,.173,.291,.163,0xffcf84,'lamp');
  for(const s of pair){
    box(lx,1.632+s*.166,.436,.228,.056,.209,soot);
    box(lx+s*.078,1.627,.51,.026,.272,.023,soot);
  }
  box(lx,1.839,.432,.167,.046,.163,ice,'snow');
}

function top(m,x,y,w,d,gable,rng){
  const {box,beam,quad}=m;
  const a=w*.5-.016,b=d*.5;
  const h=gable?1.99:1.62,centre=-b+.035;
  for(const s of pair){
    const lo=gable?p(x+a*s,y,centre):p(x,y,centre+(b+.31)*s);
    const hi=p(x,y+h,centre);
    const len=lo.distanceTo(hi);
    const rot=new T.Quaternion().setFromAxisAngle(gable?p(0,0,1):p(1,0,0),
      (gable?-1:1)*s*Math.asin(h/len));
    const mid=lo.clone().lerp(hi,.5);
    const span=gable?d+.636:w-.014;
    function slope(yoff,width,depth,thickness,color,mat,dx=0,dz=0) {
      const pos=p(dx,yoff,dz).applyQuaternion(rot).add(mid);
      box(pos.x,pos.y,pos.z,width,thickness,depth,color,mat,rot);
    }
    slope(0,gable?len:span,gable?span:len,.156,0x52637d,'slate');
    slope(.109,gable?len-.215:span,gable?span-.174:len-.254,.103,ice,'snow');
    const n=Math.floor(span/.294);
    for(let j=0;j<n;j++) {
      const t=(j+.5)*span/n-span*.5;
      const at=s*(len/2-.093-rng()*.144);
      slope(.123,gable?.302:span/n,gable?span/n:.302,.10+rng()*.085,0xe0ecfa,'snow',gable?at:t,gable?t:at);
    }
    if(gable){
      const left=p(x-a,y-.055,.007),right=p(x+a,y-.055,.007),peak=p(x,y+h,.007);
      if(s===1)quad('brick',0xa36a54,left,right,peak.clone().lerp(right,.004),peak.clone().lerp(left,.004),[0,0,w/3,h/3,.003]);
      beam(p(lo.x,lo.y,.343),p(x,y+h,.343),.145,.123,soot);
      beam(p(lo.x,lo.y+.102,.361),p(x,y+h+.102,.361),.061,.104,ice,'snow');
    }else{
      const xEdge=x+a*s;
      const back=p(xEdge,y-.06,-d),front=p(xEdge,y-.06,.018),peak=p(xEdge,y+h,centre);
      const [A,B]=s>0?[front,back]:[back,front];
      quad('brick',0x945649,A,B,peak.clone().lerp(B,.006),peak.clone().lerp(A,.006),[0,0,d/3,h/3,.003]);
    }
  }
  if(gable) {
    const cy=y+.691;
    for(let j=0;j<14;j++){
      const ring=(i,r)=>p(x+Math.cos(i*Math.PI/7)*r,cy+Math.sin(i*Math.PI/7)*r,.12);
      beam(ring(j,.385),ring(j+1,.385),.105,.178,cream);
      quad('lamp',0xe3a153,ring(j,.012),ring(j,.36),ring(j+1,.36),ring(j+1,.012));
    }
    box(x,cy,.18,.051,.691,.067,soot);
    box(x,cy,.18,.691,.051,.067,soot);
  }
  const cx=x+(rng()>.5?1:-1)*w*.287,cz=centre+.314;
  box(cx,y+.965,cz,.614,2.52,.536,0xc4765e,'brick');
  box(cx,y+2.272,cz,.768,.149,.687,soot);
  snow(m,cx,y+2.35,cz,.763,.663,rng);
  for(const s of pair){
    box(cx+.189*s,y+2.535,cz,.199,.423,.199,0xad5943,'brick');
    box(cx+.189*s,y+2.711,cz,.255,.092,.255,0xc7755f);
    box(cx+.189*s,y+2.771,cz,.235,.055,.225,ice,'snow');
  }
}

function details({box,quad,beam},index,x,w,d,h,floors,sides) {
  const rng=random(index*784+94);
  for(const outer of sides) {
    // Keep a little light in the two rising alleyways too.
    const sx=x+outer*(w/2-.018);
    for (let f=0;f<floors;f++)for(const n of [.28,.72]){
      const y=.68+f*2.31,z=-n*d;
      const a=p(sx+outer*.018,y,z+outer*.411);
      const b=p(sx+outer*.018,y,z-outer*.411);
      const dy=p(0,1.25,0);
      const tile=Math.floor(4*rng());
      quad('shop',0xffffff,a,b,b.clone().add(dy),a.clone().add(dy),[(tile*32+.5)/128,640.5/704,31/128,42/704]);
      for(const j of [-1,0,1]){
        box(sx,y+.624,z+j*.434,.117,1.27,j?.098:.047,soot);
        box(sx,y+.625+j*.662,z,.145,j?.104:.047,.936,j?cream:soot);
      }
      box(sx+outer*.057,y-.02,z,.16,.061,1.01,ice,'snow');
    }
    box(sx,h*.48,-.35,.112,h*.967,.116,soot);
    for(let j=0;j<h-.3;j+=1.2)box(sx,h-j-.21,-.35,.144,.096,.135,0x836649);
  }
  // Evergreen garlands follow the sag of the balcony rail. Small pixel
  // lamps cast alternating honey and scarlet accents against the snow.
  const runs=index%3===1?3:2;
  const count=runs*12;
  for(let i=0;i<=count;i++){
    const px=x+(i/count-.5)*(w-.45);
    const y=2.588-.135*Math.sin((i%12)/12*Math.PI);
    box(px,y,.448,.17,.096+rng()*.066,.101,i%2?0x255448:0x3a674f);
    if(i%3===0)box(px,y-.046,.524,.053,.067,.044,i%6?0xe54831:0xffdc84,'lamp');
    if(i%12===0)for(const s of pair){
      beam(p(px,y,.526),p(px+.089*s,y-.11,.526),.066,.047,0xbc3830);
      box(px+.055*s,y+.005,.511,.086,.066,.046,0xc9422e);
    }
  }
  for(let i=0;i<10;i++) {
    const px=x+(rng()-.5)*(w-.18);
    const len=.096+rng()*.22;
    box(px,h-.079,.233,.046,.142,.048,0xb8ccdd,'snow');
    box(px,h-.075-len*.5,.229,.027,len,.032,0xacc2db,'snow');
  }
}

export function victorian(group,sites=shopfronts) {
  const m=model(group);
  for(const site of sites){
    const {d,floors,shop:i,seed}=site;
    const [,paint,clay,kind,start]=styles[i];
    const rng=random(start+seed),sides=exposedSides(site,sites);
    // Scale the whole facade for a narrow lot to keep the doorway usable.
    const x=0,w=Math.max(4.4,site.w),h=2.66+2.28*(floors-1);
    m.setSite(site,sides,w);
    const {box}=m;
    box(x,(h-.217)/2,-d/2,w-.024,h+.217,d,clay,'brick');
    shop(m,i,x,w,paint,kind,rng);
    for(let f=1;f<floors;f++){
      const y=2.674+(f-1)*2.28;
      for(const s of pair)for(let j=0;j<8;j++){
        const width=j%2?.171:.244;
        box(x+s*(w*.5-width/2-.02),y+.136+j*.284,.013,width,.268,.09,cream,'brick');
      }
      for(let j=-1;j<=1;j++){
        const cx=x+j*w*.307;
        bay(m,cx,y+.36,.033,Math.floor(rng()*4),rng);
      }
      box(x,y+2.133,.021,w-.022,.111,.257,cream);
      box(x,y+2.219,.072,w-.019,.105,.263,soot);
      snow(m,x,y+2.247,.109,w-.02,.217,rng);
      if(f===1&&i%3!==0){
        box(x,y+.125,.257,w-.32,.164,.496,soot);
        for (let j=0;j<=20;j++) {
          const cx=x+(w-.48)*(j/20-.5);
          box(cx,y+.488,.447,.032,.621,.048,0x182435);
          if(j%2===0)box(cx,y+.486,.45,.062,.072,.067,gold);
        }
        for(const ofs of [.27,.767])box(x,y+ofs,.447,w-.424,.064,.084,soot);
        snow(m,x,y+.785,.44,w-.411,.099,rng);
      }
    }
    top(m,x,h,w,d,i%2===0,rng);
    details(m,i,x,w,d,h,floors,sides);
  }
  m.bake();
}
