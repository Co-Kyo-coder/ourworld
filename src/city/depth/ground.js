import * as THREE from 'three';

const P=(x,y,h=0)=>[(x-800)/80,h,(y-620)/52];
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const offset=([x,y,z],dx,dy,dz)=>[x+dx,y+dy,z+dz];
const up=(p,h)=>offset(p,0,h,0);
const curve=(points,x)=>{
  for(let i=1;i<points.length;i++){
    const [a,u]=points[i-1],[b,v]=points[i];
    if(x<=b)return u+(v-u)*Math.max(0,(x-a)/(b-a));
  }
  return points.at(-1)[1];
};

// One mesh per finish. Per-face vertex colours keep individually weathered
// blocks, stair treads, cornices and timbers inexpensive to draw.
export function buildGround(group,map,heightAt){
  let seed=441;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const pick=a=>a[Math.floor(rand()*a.length)];
  const stone=[0x929097,0x99989b,0x958e8b,0x888994,0x838794,0x948e89,0xa6a4a7,0x8d929f];
  const ash=[0x666875,0x68646a,0x5c606e,0x77717a,0x525865,0x697077];
  const wood=[0x885638,0xa57551,0x946448,0x7d5438,0x87563c];
  const ivory=0xc7b99b, moss=[0x495441,0x6d7751,0x455b46,0x6c6843];
  const batches=new Map();
  function quad(a,b,c,d,color,k=1,finish='stone'){
    if(!batches.has(finish)) batches.set(finish,{pos:[],rgb:[],uv:[]});
    const {pos,rgb,uv}=batches.get(finish);
    const tint=new THREE.Color(color).multiplyScalar(k);
    const points=[a,c,b,a,d,c];
    for(const p of points) {
      pos.push(...p);
      rgb.push(tint.r,tint.g,tint.b);
      uv.push((p[0]+p[1]*.55)*.56,(p[2]+p[1]*.81)*.56);
    }
  }
  function block(rim,bottom,color,finish='stone',shade=.75){
    quad(...rim,color,1,finish);
    for(let i=0;i<4;i++){
      const j=(i+1)%4;
      quad(rim[i],bottom[i],bottom[j],rim[j],color,shade,finish);
    }
  }
  function beam(a,b,width,h,color,finish='stone'){
    const x=b[0]-a[0],z=b[2]-a[2],s=width/2/(Math.hypot(x,z)||1);
    const rim=[offset(a,z*s,0,-x*s),offset(b,z*s,0,-x*s),offset(b,-z*s,0,x*s),offset(a,-z*s,0,x*s)];
    block(rim,rim.map(p=>up(p,-h)),color,finish);
  }
  function box(p,w,d,h,color,finish){
    beam(offset(p,-w/2,0,0),offset(p,w/2,0,0),d,h,color,finish);
  }
  function tile(rim,color,depth=.08){
    const center=mix(rim[0],rim[2],.5);
    const edge=rim.map(p=>mix(p,center,.025));
    const top=rim.map(p=>up(mix(p,center,.078+rand()*.038),.011+rand()*.005));
    quad(...top,color);
    for(let i=0;i<4;i++){
      const j=(i+1)%4;
      quad(edge[i],edge[j],top[j],top[i],color,i===2?1.23:.69);
      quad(edge[i],up(edge[i],-depth),up(edge[j],-depth),edge[j],color,.42);
      if(rand()<.10){
        const p=mix(edge[i],edge[j],rand());
        const side=.013+rand()*.032;
        quad(p,up(offset(p,side,0,0),.004),offset(p,side,.005,side),offset(p,0,.004,side),pick(moss));
      }
    }
  }
  // Waterfront retaining wall, masonry courses and coping.
  function wall(a,b){
    const n=Math.ceil(Math.hypot(b[0]-a[0],b[2]-a[2])/.53);
    beam(up(a,-.08),up(b,-.08),.26,4,0x323944);
    for(let row=0;row<5;row++)for(let i=0;i<=n;i++){
      const u=row%2?.5:0;
      const l=Math.max(0,(i-u)/n),r=Math.min(1,(i+1-u)/n);
      if(l>=r)continue;
      const c=up(mix(a,b,l+.001),-.08-row*.235);
      const d=up(mix(a,b,r-.001),-.08-row*.235);
      beam(c,d,.29+rand()*.07,.224,pick(ash));
    }
    beam(a,b,.35,.1,0x686c77);
    for(let i=0;i<n;i++)beam(up(mix(a,b,(i+.01)/n),.036),up(mix(a,b,(i+.99)/n),.036),.34,.11,pick(stone));
  }

  const left=[[409,357],[509,210],[600,100],[684,68],[787,81],[800,319]];
  const right=[[409,1110],[475,1202],[527,1264],[557,1247],[607,1330],[670,1338],[680,1305],[705,1253],[740,1187],[790,1140],[800,1056]];
  const edgeY=(x,y)=>x>1180&&y>680?heightAt(x,y):0;
  const slab=(x,y,h=0)=>P(x,y,h+edgeY(x,y));
  const rows=[409,428,445,461,478,493,507,526,542,558,579,598,613,632,647,666,680,681,696,712,728,745,760,779,800];
  for(let i=1;i<rows.length;i++){
    const y=rows[i-1],v=rows[i];
    const a=curve(left,y),b=curve(right,y),c=curve(right,v),d=curve(left,v);
    const section=(l,r,dy)=>[slab(a+(b-a)*l,y,dy),slab(a+(b-a)*r,y,dy),slab(d+(c-d)*r,v,dy),slab(d+(c-d)*l,v,dy)];
    for(let l=0;l<1;){
      let r=Math.min(1,l+(.35+rand()*.29)*80/(b-a));
      if(1-r<.02)r=1;
      const rim=section(l,r,-.031);
      if(l===0 || r===1 || v===800 || y===409)block(rim,rim.map(p=>up(p,-2)),0x343947);
      else quad(...rim,0x343947);
      const stoneRim=section(l,r,-.013);
      if(stoneRim.some(p=>Math.hypot(p[0]+.625,p[2]-10/52)>3.31))tile(stoneRim,pick(stone));
      l=r;
    }
    if(y<760)wall(slab(a,y),slab(d,v));
    if(y>542&&y<680 || y>=745)wall(slab(b,y),slab(c,v));
  }
  wall(P(650,800),P(1056,800));
  const circle=(r,a,h=0)=>P(750+r*Math.cos(a)*80,630+r*Math.sin(a)*52,h);
  const bands=[0,.175,.35,.625,.74,1.02,1.32,1.625,1.75,2.08,2.4,2.69,2.985,3.185,3.31];
  for(let j=1;j<bands.length;j++){
    const a=bands[j-1],b=bands[j],inlay=[4,8,14].includes(j);
    const n=8*Math.ceil(Math.PI*b/1.8),step=2*Math.PI/n;
    for(let i=0;i<n;i++){
      const q=step*(i+(j%2)*.5),t=q+step;
      const tint=inlay?(i%4===0?ivory:0x8d7b61):pick(stone);
      tile([circle(a,q),circle(b,q),circle(b,t),circle(a,t)],tint);
      if(inlay){
        const r=(a+b)/2;
        quad(circle(r-.014,q,.019),circle(r+.014,q,.019),circle(r+.014,t,.019),circle(r-.014,t,.019),0xd9af69,.9,'brass');
      }
    }
  }

  function stairs(start,end,count,span){
    for(let i=0;i<count;i++){
      const y=start+(end-start)*i/count,v=start+(end-start)*(i+1)/count;
      const [a,b]=span(y),[d,c]=span(v);
      const h=heightAt((a+b+c+d)/4,(y+v)/2);
      const rim=[P(a,y,h),P(b,y,h),P(c,v,h),P(d,v,h)];
      block(rim,rim.map(p=>up(p,-6)),pick(ash));
      const n=Math.ceil((b-a)/43);
      for(let k=0;k<n;k++){
        const l=k/n,r=(k+1)/n;
        tile([mix(rim[0],rim[1],l),mix(rim[0],rim[1],r),mix(rim[3],rim[2],r),mix(rim[3],rim[2],l)],pick(stone),.085);
      }
      for(let k=0;k<2;k++)beam(up(rim[k],.09),up(rim[3-k],.09),.135,.32,pick(ash));
    }
  }
  stairs(286,478,16,y=>[
    curve([[286,402],[335,506],[403,589],[478,589]],y),
    curve([[286,548],[335,642],[418,736],[478,741]],y)
  ]);
  stairs(178,260,8,y=>[curve([[178,525],[235,505],[260,452]],y),curve([[178,609],[235,621],[260,598]],y)]);
  stairs(800,948,10,()=>[309,681]);
  box(P(402,259.5,2.28),4.98,53/52,4.5,0x555962);
  box(P(306,292,2.28),2.58,12/52,4.5,0x555962);
  for(let j=0;j<4;j++)for(let i=0;i<10;i++){
    const x=203+i*40,y=233+j*13.25;
    tile([P(x,y,2.29),P(x+40,y,2.29),P(x+40,y+13.25,2.29),P(x,y+13.25,2.29)],pick(stone));
  }
  for(let i=0;i<5;i++){
    const x=203+i*41;
    tile([P(x,286,2.29),P(x+41,286,2.29),P(x+41,298,2.29),P(x,298,2.29)],pick(stone));
  }
  wall(P(203,298,2.3),P(407,298,2.3));

  // Single-span bridge. Wedge stones frame the open arch under the deck.
  const bridge=(i,dz=0)=>{
    const x=1220+i*14;
    const y=curve([[1220,533],[1330,487],[1400,458],[1494,452],[1560,464],[1640,486]],x);
    return P(x,y+dz,heightAt(x,y));
  };
  const depth=i=>.225+1.8*Math.pow(Math.abs(i-15)/15,5);
  for(let i=0;i<30;i++){
    const rim=[bridge(i,-38),bridge(i+1,-38),bridge(i+1,38),bridge(i,38)];
    const bottom=rim.map((p,k)=>up(p,-depth(i+(k===1||k===2?1:0))));
    block(rim,bottom,pick(ash));
    quad(...bottom.reverse(),0x252833);
    for(let k=0;k<4;k++){
      const a=k/4,b=(k+1)/4;
      tile([mix(rim[0],rim[3],a),mix(rim[1],rim[2],a),mix(rim[1],rim[2],b),mix(rim[0],rim[3],b)],pick(stone));
    }
    for(const sign of [-1,1]){
      const a=bridge(i,sign*36),b=bridge(i+1,sign*36);
      beam(up(a,.07),up(b,.07),.18,.16,pick(ash));
      if(sign===1 && i<3)continue;
      beam(up(a,.45),up(b,.45),.114,.086,0xa9a3a1);
      beam(up(a,.24),up(b,.24),.067,.054,0x757785);
      beam(up(a,-depth(i)+.1),up(b,-depth(i+1)+.1),.22,.155,pick(stone));
      if(i%3===0){
        box(up(a,.52),.15,.15,.52,0x7a7982);
        box(up(a,.545),.195,.195,.054,0x9a9899);
        box(up(a,.585),.124,.124,.043,0xbbb2a3);
      }
    }
  }
  box(P(1657,483,-.01),.83,1.99,2.2,0x6d7276);

  // Raised ferry landing and timber fenders.
  const pier=(i,dz=0)=>{
    const x=1150+i*15;
    const y=curve([[1150,724],[1215,733],[1300,762],[1415,771],[1600,753]],x);
    return P(x,y+dz,heightAt(x,y)+.024);
  };
  for(let i=0;i<30;i++){
    const a=pier(i+.03,-34),b=pier(i+.97,-34),c=pier(i+.97,34),d=pier(i+.03,34);
    const keel=[pier(i,-34),pier(i+1,-34),pier(i+1,34),pier(i,34)].map(p=>up(p,-.07));
    block(keel,keel.map(p=>up(p,-.048)),0x412821,'wood');
    block([a,b,c,d],[a,b,c,d].map(p=>up(p,-.104)),pick(wood),'wood');
    for(const sign of [-1,1]){
      const p=pier(i,sign*31),q=pier(i+1,sign*31);
      beam(up(p,-.11),up(q,-.11),.12,.17,0x442d26,'wood');
      box(up(p,.007),.023,.023,.012,0x352923);
      if(i%5===4 && i>5){
        const post=pier(i,sign*37);
        box(up(post,.28),.148,.15,1.9,0x644431,'wood');
        for(const h of [.1,.155,.25])box(up(post,h),.165,.165,.029,0xbd9863);
      }
    }
  }
  const boat=(x,h,z)=>offset(P(1510,849),x,h,z);
  const hull=x=>-.52+.26*Math.pow(Math.abs(x)/2,4);
  const tint=0x693b25;
  for(let i=0;i<20;i++){
    const x=-2+i*.2,w=.63-.45*Math.pow(Math.abs(x)/2,4),v=.63-.45*Math.pow(Math.abs(x+.2)/2,4);
    const rim=[boat(x,hull(x),-w),boat(x+.2,hull(x+.2),-v),boat(x+.2,hull(x+.2),v),boat(x,hull(x),w)];
    block(rim,rim.map(p=>up(p,-.78)),pick(wood),'wood');
    for(const sign of [-1,1]){
      const a=boat(x,hull(x),sign*w),b=boat(x+.2,hull(x+.2),sign*v);
      beam(up(a,.12),up(b,.12),.065,.17,tint,'wood');
      beam(up(a,.13),up(b,.13),.073,.025,0xe6ac60,'brass');
    }
  }
  for(const s of [-1,1]){
    box(boat(0,.31,s*.48),1.87,.034,.69,0xffab4b,'silk');
    for(let j=-4;j<=4;j++)box(boat(j*.235,.46,s*.515),.047,.07,1.01,tint,'wood');
    for(const y of [-.24,.18,.3])box(boat(0,y,s*.527),1.97,.062,.039,tint,'wood');
    for(let i=0;i<8;i++){
      const z=(i+.5)*.086;
      box(boat(0,.53-z*z*.44,s*z),2.21,.095,.13,pick(ash));
    }
    for(const end of [-1,1]){
      const light=boat(end*1.08,.18,s*.51);
      box(light,.155,.155,.24,0xffba53,'silk');
      for(const h of [.035,-.229])box(up(light,h),.17,.17,.04,tint);
    }
  }

  for(const [name,{pos,rgb,uv}] of batches){
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    g.computeVertexNormals();
    const glowing=name==='silk';
    const material=glowing ? new THREE.MeshBasicMaterial({vertexColors:true}) :
      new THREE.MeshStandardMaterial({vertexColors:true,roughness:name==='stone'?.54:.65,metalness:name==='brass'?.68:.025});
    if(name==='stone'||name==='wood'){
      const data=new Uint8Array(128*128*4);
      for(let i=0;i<data.length;i+=4){
        const x=i/4%128,y=Math.floor(i/512);
        const grain=name==='wood'?Math.sin(y*1.9+Math.sin(x*.13)*.4)*.32:Math.sin(x*.43+y*.14)*.12;
        const value=Math.min(255,Math.round((rand()*.48+grain+.48)*6)*18+138);
        data.set([value,value,value,255],i);
      }
      const texture=new THREE.DataTexture(data,128,128);
      texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
      texture.minFilter=THREE.LinearMipmapLinearFilter;
      texture.generateMipmaps=true;
      texture.needsUpdate=true;
      material.map=texture;
      material.roughnessMap=texture;
    }
    const mesh=new THREE.Mesh(g,material);
    mesh.name='mountain-quay-'+name;
    mesh.castShadow=mesh.receiveShadow=!glowing;
    group.add(mesh);
  }
}
