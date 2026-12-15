import * as T from 'three';

const V = T.Vector3;
const tau = 2 * Math.PI;
const radial = (angle, width, height = 0) =>
  new V(Math.cos(angle) * width, height, Math.sin(angle) * width);

function dice(seed) {
  let s = Math.imul(seed | 0, 0x45d9f3b) + 134;
  return () => ((s = Math.imul(s, 1664525) + 1013904223 >>> 0) / 4294967296);
}

// Sixteen transparent miniatures, painted once on a common square pixel grid.
// y grows upward to match the UV coordinates of a DataTexture.
function foliageAtlas() {
  const data = new Uint8Array(256 * 256 * 4);
  const maple = [0x492338,0x682336,0x8c303a,0xaf3c3a,0xd95140,0xeb6c4e,0xffac77];
  const pine = [0x102532,0x18383f,0x1d4b4c,0x256059,0x357865,0x539177,0x8eb796];
  const fern = [0x1e3236,0x294a46,0x386253,0x52815a,0x77954d,0x91b668,0xbad894];
  for (let tile = 0; tile < 16; tile++) {
    const rng = dice(tile + 56);
    const px = (x, y, rgb) => {
      x = Math.round(x); y = Math.round(y);
      if (x < 1 || x > 62 || y < 1 || y > 62) return;
      const index = (256 * ((tile >> 2) * 64 + y) + (tile % 4) * 64 + x) * 4;
      data[index] = rgb >> 16;
      data[index+1] = rgb >> 8;
      data[index+2] = rgb;
      data[index+3] = 255;
    };
    const line = (x,y,dx,dy,rgb) => {
      const n = Math.ceil(Math.max(Math.abs(dx),Math.abs(dy))) || 1;
      for (let i=0;i<=n;i++) px(x+dx*i/n,y+dy*i/n,rgb);
    };
    if (tile < 8) {
      const red = tile < 4;
      const ramp = red ? maple : pine;
      // Overpaint broad, shadowed sprays with smaller star leaves or needle fans.
      const sprays = [];
      for (let i=0;i<27;i++) {
        const a=rng()*tau, r=Math.sqrt(rng());
        const x=32+Math.cos(a)*22*r;
        sprays.push({x, y:32+Math.sin(a)*17*r-Math.abs(x-32)*.25, size:5+rng()*5});
      }
      sprays.sort((a,b)=>a.y-b.y);
      for (const {x,y,size} of sprays) {
        const shade = Math.max(0, Math.floor(y/17 + rng()*1.7) - 1);
        for (let j=0;j<34;j++) {
          const a=rng()*tau, r=Math.sqrt(rng())*size;
          const u=x+r*Math.cos(a), dy=r*Math.sin(a), v=y+dy;
          const depth = Math.min(5, Math.max(0, shade + Math.floor(1+dy*.21+rng()*1.4)));
          const tip = rng()>.82 ? ramp[depth+1] : ramp[depth];
          if (red) {
            px(u-1,v+1,tip); px(u+1,v+1,tip); px(u,v+2,tip);
            line(u-2,v,4,0,ramp[depth]);
            line(u-1,v-1,2,0,ramp[Math.max(0,depth-1)]);
            px(u,v-2,ramp[shade]);
          } else {
            const rise = 3+rng()*3;
            line(u,v,(u-32)*.12-2,rise*.72,ramp[depth]);
            line(u,v,(u-32)*.08,rise,tip);
            line(u,v,(u-32)*.13+2,rise*.66,ramp[depth]);
          }
        }
      }
    } else if (tile < 10) {
      for (let i=0;i<11;i++) {
        const side = i%2 ? 1 : -1, width=side*rng()*28, height=22+rng()*36;
        const bend = Math.abs(width)*.8;
        for (let j=0;j<56;j++) {
          const t=j/56, x=32+width*t, y=1+height*t-bend*t*t*t;
          px(x,y,fern[4]);
          if (j%4) continue;
          for (const s of [-1,1]) {
            const span=4*Math.sin(Math.PI*t);
            line(x,y,side*2+s*span,4-s*side*width*.08,fern[1+Math.floor(t*3+rng()*2)]);
          }
        }
      }
    } else {
      for (let i=0;i<52;i++) {
        const x=32+(rng()-.5)*31, width=(rng()-.5)*28;
        const h=(15+rng()*41)*(tile < 12 ? 1 : .52);
        for (let j=0;j<h;j++) {
          const t=j/h, u=x+width*t*t;
          px(u,j,fern[Math.floor(1+4*t+rng())]);
          if (t<.65) px(u+1,j,fern[1+Math.floor(t*4)]);
        }
      }
      if (tile >= 12) {
        const petals = tile%2 ? [0xc15c82,0xf091b5,0xffc7d2] : [0xb9a7a2,0xf1deb7,0xfff5e6];
        for (let i=0;i<19;i++) {
          const x=6+rng()*51, y=18+rng()*38;
          line(32+(x-32)*.5,2,(x-32)*.5,y-2,fern[3]);
          line(x-2,y*.7,5,2,fern[5]);
          for (let j=0;j<5;j++) {
            const a=tau*j/5;
            const u=x+Math.cos(a)*2, v=y+Math.sin(a)*2;
            line(u-1,v,2,0,petals[v>=y?2:0]); px(u,v+1,petals[1]);
          }
          px(x,y,0xffbd5b);
        }
      }
    }
  }
  const texture = new T.DataTexture(data,256,256);
  texture.colorSpace = T.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = T.NearestMipmapLinearFilter;
  texture.magFilter = T.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

// Local tree and bed coordinates are normalized by plant.size. Each batch
// accumulates triangles directly, avoiding thousands of transient meshes.
function batch() {
  const positions=[], colors=[], uv=[];
  const tint = new T.Color();
  let base;
  function vertex(p, color, gain=1) {
    positions.push(base.x+p.x*base.size, base.y+p.y*base.size, base.z+p.z*base.size);
    tint.setHex(color).multiplyScalar(gain);
    colors.push(tint.r,tint.g,tint.b);
  }
  return {
    at: plant => { base = plant; },
    vertex, uv,
    build(group, name, material) {
      if (!positions.length) { material.map?.dispose(); material.dispose(); return; }
      const geometry=new T.BufferGeometry();
      geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
      geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
      if (uv.length) geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      geometry.computeVertexNormals();
      const mesh=new T.Mesh(geometry, material);
      mesh.name = name;
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    },
  };
}

export function garden(group, plants) {
  const solid=batch(), leaves=batch();
  let rng;
  function card(tile, center, width, height, yaw, lean, brightness) {
    const right=radial(yaw,width*.5);
    const up=radial(yaw+Math.PI*.5,-Math.sin(lean)*height*.5,Math.cos(lean)*height*.5);
    const flip = rng()<.5;
    for (const index of [0,1,3,3,2,0]) {
      const x=index&1, y=index>>1;
      const corner=center.clone().addScaledVector(right,x*2-1).addScaledVector(up,y*2-1);
      leaves.vertex(corner,0xffffff,brightness*(y?1.13:.68));
      leaves.uv.push((tile%4+(flip?1-x:x))*.25,((tile>>2)+y)*.25);
    }
  }
  function stem(a,b,base,tip,sides=6) {
    const dir=b.clone().sub(a).normalize();
    const u=new V(.1,.04,1).cross(dir).normalize();
    const v=dir.clone().cross(u);
    const axis = i=>u.clone().multiplyScalar(Math.cos(i*tau/sides)).addScaledVector(v, Math.sin(i*tau/sides));
    for (let i=0;i<sides;i++) {
      const p=axis(i), q=axis(i+1), bark=[0x584339,0x392e32,0x715045,0x413439][Math.floor(rng()*4)];
      const A=a.clone().addScaledVector(p,base), B=a.clone().addScaledVector(q,base);
      const C=b.clone().addScaledVector(p,tip), D=b.clone().addScaledVector(q,tip);
      for (const pt of [A,B,C,C,B,D]) solid.vertex(pt,bark,pt===A||pt===B?.8:1.15);
    }
  }
  function crown(center,red,diameter) {
    const height=diameter*(red?.68:.43);
    for (let i=0;i<5;i++) {
      const angle=tau*i/5+rng()*.4;
      const pos=center.clone().add(radial(angle,diameter*(i?.19:0),height*(i?rng()*.26-.19:.18)));
      // The crossing cards vary in height and slope to keep branches full from above.
      for (let j=0;j<2;j++) {
        const tile=(red?0:4)+Math.floor(rng()*4);
        const yaw=j ? (rng()-.5)*.95 : angle;
        card(tile,pos,diameter*(.69+rng()*.22),height,yaw,j?.24+rng()*.4:.78+rng()*.65,(i?.83:1.13)+rng()*.22);
      }
    }
  }
  function tree(red) {
    const bend=rng()*tau;
    for (let i=0;i<6;i++) {
      const root=radial(i*tau/6+rng()*.5,.08+rng()*.04,-.009);
      stem(new V(0,.066,0),root,.031,.007);
    }
    let lower = new V(0,-.014,0);
    const levels = red?5:6;
    for (let i=0;i<levels;i++) {
      const radius=.045-.032*i/levels;
      const rise = .195+i*(red ? .124 : .107);
      const upper=radial(bend+.94*i,.03+rng()*.04,rise);
      stem(lower,upper,radius*(i?1.08:1.27),radius,8);
      const forks = red?2:3;
      for (let j=0;j<forks;j++) {
        const angle = bend + 2.35*i + tau*j/forks + rng()*.5;
        const width = (red?.34:.275)*(1-i/levels*.6)*(.82+rng()*.32);
        const joint=upper.clone().add(radial(angle+.4,width*.54,(red?.145:.085)+rng()*.06));
        const tip=joint.clone().add(radial(angle-.2,width*.51,(red?.105:.034)+rng()*.045));
        tip.y=Math.min(red ? .89 : .94,tip.y);
        stem(upper,joint,radius*.72,.013);
        stem(joint,tip,.015,.004);
        const twig=joint.clone().add(radial(angle+1.1,width*.49,.055+rng()*.05));
        twig.y=Math.min(red ? .92 : .955,twig.y);
        stem(joint,twig,.009,.002,4);
        const diameter=(red?.39:.305)*(1-i/levels*.42);
        crown(tip,red,diameter);
        crown(twig,red,diameter*.56);
      }
      lower=upper;
    }
  }
  function bed() {
    // Low terraced slate with a pale, chipped upper lip.
    for (let i=0;i<5;i++) {
      const x=rng()*.75-.375, z=rng()*.32-.16, width=.05+rng()*.092;
      const height=width*(.68+rng()*.5);
      const top=new V(x,height,z);
      const ring=Array.from({length:6},(_,k)=>{
        const ray=radial(k*tau/6,width*(.7+rng()*.4));
        return [new V(x,-.01,z).add(ray), new V(x,height*(.54+rng()*.39),z).addScaledVector(ray,.79)];
      });
      for (let j=0;j<6;j++) {
        const [a,b]=ring[j],[c,d]=ring[(j+1)%6];
        const value=.65+rng()*.63;
        for (const pt of [a,b,c,c,b,d]) solid.vertex(pt,0x667689,value*(pt===b||pt===d?1:.48));
        for (const pt of [b,top,d]) solid.vertex(pt,0x98a6ac,value);
      }
    }
    for (let i=0;i<24;i++) {
      const tile=8+Math.floor(rng()*8);
      const x=rng()*.81-.405, z=rng()*.28-.14;
      const h=(.15+rng()*.21)*(1-z*1.8);
      const pos=new V(x,h*.47,z);
      for (const yaw of [rng()*.9-.45,rng()+.7]) {
        card(tile,pos,.18+rng()*.14,h,yaw,.12+rng()*.34,.88+rng()*.4);
      }
    }
  }
  for (const plant of plants) {
    rng=dice(plant.seed);
    solid.at(plant);
    leaves.at(plant);
    if (plant.kind==='flowers') bed();
    else tree(plant.kind==='maple');
  }
  solid.build(group,'Garden-bark-slate',new T.MeshLambertMaterial({vertexColors:true}));
  leaves.build(group,'Garden-foliage',new T.MeshLambertMaterial({
    vertexColors:true, side:T.DoubleSide, map:foliageAtlas(), alphaTest:.4,
  }));
}
