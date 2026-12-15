import * as T from 'three';

const TAU = Math.PI * 2;
const offset=([x,y,z],a,b,c)=>[x+a,y+b,z+c];

// Tileable, stepped veins in the darker stone at the water line.
function shale() {
  const bytes=new Uint8Array(128*128*4);
  const hash=(x,y)=>Math.abs(Math.sin(x*72.799+y*23.38)*1e4)%1;
  for(let i=0;i<128*128;i++) {
    const x=i%128,y=i>>7;
    const height=y+2.33*Math.cos(x*TAU/64)+.82*Math.sin(x*TAU/16);
    const band=Math.floor(height/8);
    const u=x+2.4*Math.sin(y*TAU/64)+1.3*Math.cos(y*TAU/16);
    const t=hash(Math.floor(u/9),band);
    const crack=height-8*band<.8 ? -.22 : height-8*band>6.8 ? .14 : 0;
    const mineral=hash(Math.floor(u/23),Math.floor(y/21));
    const v=255*Math.min(1,.37+.23*t+.27*mineral+.15*hash(x,y)+crack);
    bytes.set([v,v,v,255],i*4);
  }
  const texture=new T.DataTexture(bytes,128,128);
  texture.magFilter=T.NearestFilter;
  texture.minFilter=T.NearestMipmapLinearFilter;
  texture.wrapS=texture.wrapT=T.RepeatWrapping;
  texture.generateMipmaps=texture.needsUpdate=true;
  return texture;
}

function batch() {
  const pos=[], color=[];
  function tri(p,q,r,tint,mul=1) {
    const tone=new T.Color(tint).multiplyScalar(mul);
    pos.push(...p,...q,...r);
    for(let i=0;i<3;i++) color.push(tone.r,tone.g,tone.b);
  }
  function finish(group,name,lit=false) {
    if(!pos.length)return;
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    geometry.setAttribute('color',new T.Float32BufferAttribute(color,3));
    if(lit) {
      const uv=[];
      for(let i=0;i<pos.length;i+=3) {
        uv.push((pos[i]+pos[i+2]*.53)*.34,(pos[i+1]+.13*pos[i]+.22*pos[i+2])*.48);
      }
      geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      geometry.computeVertexNormals();
    }
    const Material=lit?T.MeshLambertMaterial:T.MeshBasicMaterial;
    const mesh=new T.Mesh(geometry,new Material({vertexColors:true,side:T.DoubleSide,map:lit?shale():null}));
    mesh.name=name;
    mesh.castShadow=mesh.receiveShadow=lit;
    group.add(mesh);
  }
  return {tri,finish};
}

export function peaks(group,parts,sites=[]) {
  let s=81572;
  const rnd=()=>((s=Math.imul(s,1664525)+1013904223>>>0)/4294967296);
  const distant=batch(), banks=batch();
  const pick=tints=>tints[Math.floor(rnd()*tints.length)];
  const stone=[0x4c5965,0x505963,0x394955,0x4d525d,0x333f4c];
  const karst=[0x172f3f,0x243b4a,0x2a4554,0x243947];
  const canopy=[0x214042,0x243a42,0x264747,0x162e3b];

  function pine(base,h) {
    const tint=pick(canopy), dx=rnd()*.17-.085;
    for(let i=0;i<3;i++) {
      const w=h*(.24-.05*i);
      const a=offset(base,h*dx,(i*.21+.55)*h,0);
      const p=offset(base,0,(i*.22-.06)*h,0);
      distant.tri(a,offset(p,-w,0,0),offset(p,w,0,0),tint,.89+i*.08);
      distant.tri(a,offset(p,0,0,-w),offset(p,0,0,w),tint,.71+i*.09);
    }
  }
  function village(base,width,angle) {
    // Tiny lit window chains break the distant silhouette along the river.
    const c=Math.cos(angle), d=Math.sin(angle);
    const pt=(u,v,z=0)=>offset(base,c*u-d*z,v,c*z+d*u);
    const h=.32+rnd()*.41;
    const roof=0x112937;
    distant.tri(pt(-width,h),pt(0,h+.36),pt(width,h),roof);
    distant.tri(pt(-width*.86,-.64),pt(width*.86,h),pt(-width*.86,h),0x293546);
    distant.tri(pt(-width*.86,-.64),pt(width*.86,h),pt(width*.86,-.64),0x293546);
    for(let i=-width*.74;i<width*.68;i+=.24) {
      if(rnd()<.32)continue;
      const glow=new T.Color(0xffb75e).multiplyScalar(2+rnd()*3);
      const a=pt(i,.06,.035),b=pt(i+.135,.06,.035);
      const e=pt(i,h-.08,.035),f=pt(i+.135,h-.08,.035);
      distant.tri(a,b,e,glow);
      distant.tri(b,f,e,glow);
    }
  }

  // A continuous seam from foot to summit keeps each vertical strata visible.
  // Narrow terraces catch a cooler green rim and support sprigs of pine.
  function crag(x,z,h,rx,rz,near=false,shelf=false) {
    const b=near?banks:distant;
    const sides=near?11:14, a0=rnd()*.4;
    const seams=Array.from({length:sides},(_,i)=>{
      const angle=a0+TAU*(i+rnd()*.35)/sides;
      const r=.77+rnd()*.28;
      return {a:Math.cos(angle)*r,b:Math.sin(angle)*r,tint:pick(near?stone:karst)};
    });
    const drift=(rnd()-.5)*rx*(shelf ? .1 : .6);
    const tiers=shelf?[[0,1.13],[.36,1.2],[.4,1.04],[.68,1.06],[.72,.9],[.93,.94],[1,.83]]:
      [[0,1.22],[.28,1],[.43,.95],[.47,.77],[.8,.63],[.94,.51],[1,.24]];
    let low;
    for(const [t,span] of tiers) {
      const ring=seams.map(seam=>{
        const r=span*(.88+rnd()*.15);
        return [x+seam.a*rx*r+drift*t,t*(h+2)-2-(shelf ? .14 : h*.08)*rnd(),z+seam.b*rz*r];
      });
      if(low) for(let j=0;j<sides;j++) {
        const k=(j+1)%sides;
        const tone=t===1 || t===.47 || t===.72 ? pick(canopy) : seams[j].tint;
        const shade=(.7+t*.38)*(.91+rnd()*.3-seams[j].a*.15)*(near ? 1.58 : 1);
        b.tri(low[j],ring[j],ring[k],tone,shade);
        b.tri(low[j],ring[k],low[k],tone,shade*.9);
        if(t===1) b.tri(ring[j],[x+drift,h,z],ring[k],pick(canopy),.98);
        if(!shelf && (t===1 || t===.47 || t===.94) && rnd()<.44) {
          pine(ring[j],(near ? .35 : .65)+rnd()*(near ? .61 : 1.49));
        }
      }
      low=ring;
    }
  }

  // Receding steep islands sweep around the camera, leaving a river channel
  // north-east of the city. Fog is evaluated from real depth as the camera turns.
  if(parts.has('peaks')) for(let tier=0;tier<3;tier++) {
    const n=26+tier*6;
    for(let i=0;i<n;i++) {
      const a=(i+rnd()*.63)/n*4.4-2.17;
      const radius=29+13*tier+rnd()*6;
      const x=Math.sin(a)*radius, z=-Math.cos(a)*radius;
      if(tier<2 && x>15 && x<33 && z<-4) continue;
      const size=4.9+rnd()*3.8;
      const height=5+rnd()*12+4*tier+2.6*Math.sin(a*6+tier);
      crag(x,z,height,size,size*.72);
      if(tier===0 && z<5) {
        const foot=[x*.69,-.35+rnd()*.59,z*.69];
        village(foot,.93+rnd()*.6,a);
        village(offset(foot,1.85*Math.cos(a),.24,1.85*Math.sin(a)),.97,a);
      }
    }
  }
  if(parts.has('cliffs')) {
    for(const {x,y,z,w,d} of sites) {
      crag(x,z,y-.16,w*.65,d*.7,true,true);
    }
    for(const [x,z,h,r,d] of [
      [-16,-10,5.3,4,4],[-14,-15,7.1,3,4],[-19,-3,3.8,4,4],
      [-8,-19,4.7,5,4],[.4,-21,6.7,5,3.4],[7.5,-17,6.3,4.3,4],
      [17,-14,5.6,3.4,3.3],[18,-8,3,2.4,4],[18,-5,2.8,2.4,2.1],
    ]) crag(x,z,h,r,d,true);
    // Staggered stone spurs frame the front of the water curtain at x=6.65.
    crag(6.65,-11.36,6.76,2.45,1.99,true,true);
    for(let i=0;i<12;i++) {
      const x=4.86+i*.325;
      crag(x,-9.54,6.72+rnd()*.08,.52,.49,true,true);
    }
    for(const side of [-1,1]) {
      for(let i=0;i<6;i++) {
        crag(6.65+side*(1.91+rnd()*.32),-9.75+i*.47,7.1-i*1.25+rnd()*.75,.65,.73,true);
      }
    }
    for(let i=0;i<20;i++) {
      const x=5.02+rnd()*3.26;
      pine([x,6.59,-9.83-rnd()*1.6],.51+rnd()*1.1);
    }
    // Small shelves of rock around the foot of the quay, below the trees.
    for(const [x,z,h] of [[-6,5.25,-.89],[.35,4.01,-.93],[4.57,4.38,-.69],
      [7.32,-.96,-.65],[7.6,6.48,-.71],[9.4,6.61,-.67],[1.2,5.2,-.68],[-7.7,3.7,-.47],
      [4.26,-4.35,-.33],[10.44,-5.32,-.28],[11.56,-2.13,-.13]]) {
      crag(x,z,h,.88,.64,true,true);
      crag(x-.64,z+.24,h-.12,.43,.39,true,true);
    }
  }
  distant.finish(group,'Mountain-ridge');
  banks.finish(group,'River-cliffs',true);
}
