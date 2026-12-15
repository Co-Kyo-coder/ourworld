import * as T from 'three';

// The street is assembled in local coordinates, then baked into one indexed
// mesh per surface. A site origin is the centre of its ground-floor deck.
const v = (x,y,z) => new T.Vector3(x,y,z);
const sides = [-1,1];
function dice(seed) {
  let n = (Number(seed) | 0) ^ 0x74928;
  return () => ((n = Math.imul(n,1664525) + 1013904223 | 0) >>> 0) / 4294967296;
}

// Small, hand-patterned colour maps. Each channel is authored as sRGB.
export function pattern(w,h, sample) {
  const pixels = new Uint8Array(w*h*4);
  const rng = dice(7462);
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    const rgb = sample(x,y,rng);
    const i = (y*w+x)*4;
    for (let c=0;c<3;c++) pixels[i+c]=Math.round(Math.max(0,Math.min(255,rgb[c])));
    pixels[i+3]=255;
  }
  const tex = new T.DataTexture(pixels,w,h);
  tex.wrapS=tex.wrapT=T.RepeatWrapping;
  tex.colorSpace=T.SRGBColorSpace;
  tex.magFilter=T.NearestFilter;
  tex.minFilter=T.LinearMipmapLinearFilter;
  tex.generateMipmaps=true;
  tex.needsUpdate=true;
  return tex;
}
function finishes() {
  const gray = n => [n,n,n];
  const wood = pattern(64,128,(x,y,rng)=>{
    const vein = x + 1.25*Math.sin(y*.063+x*.3)+.48*Math.cos(y*.196);
    const stripe = Math.floor(vein*1.75);
    const l = 223 + 11*Math.sin(stripe*18)+9*Math.cos(vein*.83)+rng()*9;
    return gray(l - ((x&15)===0 ? 35 : (x&15)===1 ? -12 : 0));
  });
  const tile = pattern(128,96,(x,y,rng)=>{
    const u = x%16, t=y%16;
    const sheen = [0,34,65,44,11,-45,-67,-36,-18,-10,-3,0,8,10,-23,-49][u];
    const seam = t===0 ? -70 : t===1 ? -40 : t===15 ? 17 : 0;
    const val = 181 + sheen + seam + 7*Math.cos((x>>4)*6.16+(y>>4)*3.5)+rng()*12;
    return [val*.94,val,val*1.04];
  });
  // Pierced geometric woodwork in the upper panels. Wide paper panes stay
  // readable under minification. Deep frames and key rails are physical.
  const paper = pattern(64,96,(x,y,rng)=>{
    const i=x%16,j=y%16;
    if (x<2 || x>=62 || y<3 || y>92 || x===31 || x===32 || y===62 || y===63 ||
      (y>=64 && (i<2 || j<2 || Math.abs(i-8)+Math.abs(j-8)===5)) ||
      (y<64 && (i===0 || y===32))) return [39,25,22];
    const fade = .68+.35*Math.sin((x+.5)*.049)*Math.sin((y+8)*.03)+rng()*.045;
    const sill = Math.max(0,1-y/20)*.42;
    return [249*(fade-sill),192*(fade-sill),124*(fade-sill)];
  });
  const silk = pattern(64,64,(x,y,rng)=>{
    const t = .62+.36*Math.sin(y/64*Math.PI)+(x%8===0?-.15:0)+rng()*.03;
    return [250*t,170*t*t,86*t*t];
  });
  const lit = (map,emissive,intensity) => new T.MeshStandardMaterial({
    color:0x936f52, map, emissiveMap:map, emissive, emissiveIntensity:intensity, roughness:.81,
  });
  return {
    wood:new T.MeshStandardMaterial({map:wood,vertexColors:true,roughness:.8}),
    trim:new T.MeshStandardMaterial({vertexColors:true,roughness:.62}),
    slate:new T.MeshStandardMaterial({vertexColors:true, map:tile, side:T.DoubleSide,roughness:.51}),
    window:lit(paper,0xffe3c5,1.48),
    dim:lit(paper,0xffceb3,.44),
    shutter:lit(paper,0x8199bc,.05),
    lantern:lit(silk,0xffd799,2.35)
  };
}

export function builder() {
  const buckets = new Map(), colors = new Map();
  let origin;
  function setSite(site) {
    origin = new T.Matrix4().makeRotationY(site.yaw||0);
    origin.setPosition(site.x,site.y,site.z);
  }
  function quad(mat, shade, a,b,c,d, u=1,h=1, left=0,base=0) {
    if (!buckets.has(mat)) buckets.set(mat,{pos:[],uv:[],rgb:[],idx:[]});
    const {pos,uv,rgb,idx} = buckets.get(mat);
    const i=pos.length/3;
    if (!colors.has(shade)) colors.set(shade,new T.Color(shade));
    const color = colors.get(shade);
    for (const p of [a,b,c,d]) {
      const q=p.clone().applyMatrix4(origin);
      pos.push(q.x,q.y,q.z);
      rgb.push(color.r,color.g,color.b);
    }
    uv.push(left,base, u,base, u,h, left,h);
    idx.push(i,i+1,i+2,i,i+2,i+3);
  }
  function finish(parent) {
    const materials=finishes();
    for (const [key,mat] of Object.entries(materials)) {
      if (!buckets.has(key)) mat.dispose();
    }
    for (const [name,{pos,uv,rgb,idx}] of buckets) {
      const g=new T.BufferGeometry(), mat=materials[name];
      g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
      if (mat.map) g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      if (mat.vertexColors) g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const mesh=new T.Mesh(g,mat);
      mesh.name='吊脚楼 · '+name;
      mesh.castShadow=mesh.receiveShadow=!mat.emissiveMap;
      parent.add(mesh);
    }
  }
  function box(x,y,z,w,h,d,color,mat='wood',rotation=null) {
    const p=[];
    for (let i=0;i<8;i++) {
      const point=v((i&1?.5:-.5)*w,(i&2?.5:-.5)*h,(i&4?.5:-.5)*d);
      if (rotation) point.applyQuaternion(rotation);
      p.push(point.add(v(x,y,z)));
    }
    const face=(a,b,c,e,s,t)=>quad(mat,color,p[a],p[b],p[c],p[e],Math.max(.125,s),Math.max(.25,t*.7));
    face(4,5,7,6,w,h);face(1,0,2,3,w,h);
    face(0,4,6,2,d,h);face(5,1,3,7,d,h);
    face(6,7,3,2,w,d);face(0,1,5,4,w,d);
  }
  function rod(a,b,r,color,mat='wood') {
    const dir=b.clone().sub(a);
    const centre=a.clone().lerp(b,.5);
    const q=new T.Quaternion().setFromUnitVectors(v(0,1,0),dir.clone().normalize());
    box(centre.x,centre.y,centre.z,r,a.distanceTo(b)+r*.32,r,color,mat,q);
  }
  return {setSite,quad,box,rod,finish};
}

const dark=0x462d2b, timber=0x79503d, rail=0x986142, gold=0xc89158;
const ridge=0x536575, fascia=0x313b4c;

export function lamp({quad,box},x,top,z) {
  const cy=top-.39;
  const rows=[[-.21,.093],[-.145,.163],[.145,.163],[.21,.093]];
  const point=(i,k)=>{
    const a=i*Math.PI/4;
    return v(x+Math.cos(a)*rows[k][1],cy+rows[k][0],z+Math.sin(a)*rows[k][1]);
  };
  for (let k=0;k<3;k++) for (let i=0;i<8;i++) {
    quad('lantern',0xffffff,point(i+1,k),point(i,k),point(i,k+1),point(i+1,k+1),
      (i+1)/8,(k+1)/3,i/8,k/3);
  }
  box(x,cy+.32,z,.032,.225,.032,dark);
  for (const sign of sides) box(x,cy+.213*sign,z,.196,.048,.196,gold,'trim');
  box(x,cy-.272,z,.036,.082,.036,gold,'trim');
  box(x,cy-.39,z,.058,.162,.058,0xb33826,'trim');
}

// Four curved slopes meet at swept hip ribs. Their UVs cover the same
// number of physical tiles near the eaves, regardless of roof width.
function roof({quad,rod,box},y,width,depth,top,tone) {
  const a=width/2+.53, b=depth/2+.5;
  const high=top ? 1.12 : .46;
  const A=top ? a*.58 : a-.72, B=top ? .08 : b-.83;
  const curl=top ? .44 : .22;
  function surface(u,t,side,sign) {
    const w=a+(A-a)*t, d=b+(B-b)*t;
    const tip=Math.pow(Math.abs(u),4);
    const dy=high*(.3*t+.7*t*t)+curl*tip*(1-t)**2;
    return v(side?w*sign:w*u,y+dy,side?d*u:d*sign);
  }
  const cols=8, rows=top?5:3;
  for (const side of [false,true]) for (const sign of sides) {
    const dir=side ? -sign : sign;
    const length=side?b:a;
    const tiles=length*1.38;
    const run=(side ? a-A : b-B)*.97;
    const p=(i,j)=>surface((i/cols*2-1)*dir,j/rows,side,sign);
    for(let i=0;i<cols;i++) {
      for(let j=0;j<rows;j++) {
        quad('slate',tone,p(i,j),p(i+1,j),p(i+1,j+1),p(i,j+1),
          tiles*(i+1)/cols,run*(j+1)/rows,tiles*i/cols,run*j/rows);
      }
      const l=p(i,0), r=p(i+1,0);
      const drop=v(0,-.13,0);
      quad('trim',fascia,l.clone().add(drop),r.clone().add(drop),r,l);
      rod(l,r,.066,ridge,'trim');
    }
    if (!side) {
      // Fan-shaped eave brackets on the street-facing and back edges.
      for (let i=1;i<12;i++) {
        const t=i/6-1;
        const e=surface(t,0,false,sign);
        box(e.x,e.y-.156,e.z-sign*.175,.095,.087,.33,i%3?timber:rail);
      }
      for (const end of sides) {
        const corner = j=>surface(end,j/rows,false,sign).add(v(0,.05,0));
        for(let j=0;j<rows;j++) rod(corner(j),corner(j+1),.098,ridge,'trim');
        const point=corner(0);
        const hook=point.clone().add(v(end*.11,.19,sign*.08));
        rod(point,hook,.093,fascia,'trim');
        box(hook.x,hook.y,hook.z,.104,.08,.104,gold,'trim');
      }
    }
  }
  if (top) {
    box(0,y+high,.0,A*2+.38,.155,.215,fascia,'trim');
    box(0,y+high+.09,0,A*2+.4,.056,.24,ridge,'trim');
    for (const s of sides) {
      rod(v(A*s,y+high,0),v((A+.27)*s,y+high+.26,0),.153,fascia,'trim');
      box((A+.27)*s,y+high+.28,0,.173,.1,.184,ridge,'trim');
    }
  }
}

function house(build, site) {
  const {box,rod,quad}=build;
  const {w,d,floors}=site;
  const rng=dice(site.seed), a=w/2, b=d/2;
  const post = [0x7a4a36,0x693831,0x6d4436][Math.floor(rng()*3)];
  const tone = [0x647b8b,0x5e697f,0x52737a][Math.floor(rng()*3)];
  const n = w>5.65 ? 5 : 3;
  const span=(w-.25)/n;
  if (site.y>0) {
    const h=site.y+2.5;
    for(const s of sides) {
      const z = (b-.14)*s;
      for(let i=0;i<=n;i++) {
        const x=(i-n/2)*span;
        box(x,-h/2,z,.185,h,.185,dark);
        box(x,-.25,z,.28,.34,.29,timber);
        if(i<n) rod(v(x,-Math.min(h-.1,2.4),z),v(x+span,-.28,z),.103,timber);
      }
      box(0,-1.66,z,w,.135,.155,timber);
      for(let level=2;level<h-1.5;level+=2.65) {
        box(0,-level-1.17,z,w,.145,.16,dark);
        rod(v(-a+.13,-level+.27,z),v(a-.13,-level-1.1,z),.1,dark);
      }
      rod(v(s*(a-.18),-2,-b+.2),v(s*(a-.18),-.2,b-.2),.16,timber);
    }
  }
  const front=b-.46, back=-b+.12;
  for (let f=0;f<floors;f++) {
    const base=f*2.3;
    const ledge=base+2.19;
    box(0,base-.05,0,w+.15,.2,d+.31,rail);
    box(0,base+1.155,(front+back)/2,w-.24,2.235,front-back,post);
    // Each panel is inset from the sill, jambs and lintel.
    for (const s of sides) {
      const z=s>0?front:back;
      const frame=z+s*.045;
      box(0,base+.45,frame,w,.116,.102,timber);
      box(0,base+1.79,frame,w,.096,.102,rail);
      box(0,base+1.965,frame,w+.16,.17,.22,dark);
      for(let i=0;i<=n;i++) {
        const x=(i-n/2)*span;
        box(x,base+1.13,frame,.136,2.25,.168,dark);
        if(i===n) continue;
        const centre=x+span*.5;
        const edge=span*.39*s;
        const door=s>0 && !f && i===(n-1)/2;
        const lower=base+(door?.094:.51);
        const panel=(offset,h)=>v(centre+offset,h,z+s*.012);
        const r=rng();
        const paper=door || r<.39?'window':r<.72?'dim':'shutter';
        quad(paper,0xffffff,panel(-edge,lower),panel(edge,lower),panel(edge,base+1.76),panel(-edge,base+1.76));
        box(centre,base+1.31,frame,span*.8,.048,.067,dark);
        box(centre,(lower+base+1.76)/2,frame,.042,base+1.76-lower,.073,dark);
        if (door) {
          box(centre,base+.354,frame,span*.8,.54,.074,post);
          box(centre,base+.81,frame+.045,.116,.063,.044,gold,'trim');
        }
      }
      const x=s*(a-.12);
      const section=(front-back)/2;
      for(let j=0;j<2;j++) {
        const cz=back+section*(j+.5);
        const edge=section*.38*s;
        const pt=(u,y)=>v(x+s*.015,base+y,cz-u);
        const mat=rng()>.6?'window':rng()>.4?'dim':'shutter';
        quad(mat,0xffffff,pt(-edge,.52),pt(edge,.52),pt(edge,1.74),pt(-edge,1.74));
      }
      box(x,base+1.12,(front+back)/2,.16,2.2,.136,dark);
      for (const level of [.47,1.78,1.96]) box(x,base+level,0,.162,.106,d,timber);
    }
    const z=b+.085;
    for (let i=0;i<=n;i++) {
      const x=(i-n/2)*span;
      box(x,base+1.031,z,.112,2.017,.12,post);
      box(x,base+1.84,z,.24,.137,.25,rail);
      box(x,base+.157,z,.153,.18,.16,fascia,'trim');
      if(i===n || (!f && i===(n-1)/2)) continue;
      const cx=x+span/2;
      for(const h of [.18,.485,.63]) box(cx,base+h,z,span,h>.6?.078:.046,.069,h>.6?rail:timber);
      for(let j=1;j<=4;j++) box(x+j*span/5,base+.334,z,.044,.31,.044,timber);
    }
    for(const s of sides) {
      box((a-.11)*s,base+.627,b-.224,.075,.072,.604,rail);
      rod(v((a-.14)*s,base+1.59,z),v((a-.56)*s,base+1.96,z),.076,rail);
      if (!f || rng()<.66) lamp(build,s*(a-.39),base+1.989,z+.17);
    }
    roof(build,ledge,w,d,f===floors-1,tone);
  }
  if (site.y<=0) {
    for (let i=0;i<3;i++) box(0,.029-.049*i,b+.185+i*.158,span+.19,.124,.173,0x716056,'trim');
  }
}

export function houses(group,sites) {
  const build=builder();
  for (const site of sites) {
    build.setSite(site);
    house(build,site);
  }
  build.finish(group);
}
