import * as T from 'three';
import { builder, lamp, pattern } from './houses.js';

const dark=0x482923, oak=0x885539, red=0x73362a, rim=0xba8651;
const blue=0x215261, gilt=0xe0ab5e;
const v=(x,y,z)=>new T.Vector3(x,y,z);
const signs=[-1,1];
const origin=.45;

function lotusRug(group) {
  // Polar rosette, interlocking cloud fretwork and an ochre double border.
  const map=pattern(256,256,(x,y,rng)=>{
    const a=Math.atan2(y-128,x-128),r=Math.hypot(x-128,y-128)/128;
    const petal=f=>Math.cos(a*f);
    const lobe=petal(8), fringe=petal(32);
    const q=Math.abs((a*16/Math.PI+18)%2-1);
    const t=1+rng()*.09;
    let c=[25,67,79];
    if (r>.978 || (r>.931&&r<.947) || (r>.777&&r<.793) ||
        Math.abs(r-.866-.038*fringe)<.021 || (q<.056&&r>.81&&r<.92)) c=[214,169,98];
    else if (r>.955 || r>.796&&r<.818) c=[131,56,42];
    else if (Math.abs(r-.712-.032*petal(16))<.012 ||
        Math.abs(r-.47-.09*lobe)<.015 || r<.156 ||
        r<.395+.14*lobe && r>.23+.125*lobe ||
        q>.91 && r>.54 && r<.667) c=[221,169,97];
    else if(r<.448+.14*lobe || r>.643+.04*petal(16)&&r<.745) c=[53,113,117];
    return c.map(n=>n*t);
  });
  const rug=new T.Mesh(new T.CylinderGeometry(2.32,2.33,.035,80),
    new T.MeshStandardMaterial({map,roughness:.96}));
  rug.name='青莲团花毯';
  rug.position.set(origin,.019,-.53);
  rug.receiveShadow=true;
  group.add(rug);
}

function floor({box,rod}) {
  const shades=[0xab7148,0xaf7549,0xbc8354,0xb17950,0xa76e44];
  const front=3.165;
  box(.5,-.235,-.5,21.52,.39,7.38,dark);
  for(let i=0;i<23;i++) {
    const z=front-.16-.32*i;
    for(let j=0;j<7;j++) {
      const start=j===0?-10.25:-10.25+3.34*j-(i%3)*.76;
      const end=j===6?11.25:-10.25+3.34*(j+1)-(i%3)*.76;
      box((start+end)/2,-.03,z,end-start-.011,.06,.313,shades[(i*i+j*7+i*j)%5]);
    }
  }
  for(let i=0;i<9;i++){
    const t=i/8;
    box(.5,-.17-.6*t,front+.124+i*.246,6.04,.334,.246,oak);
    box(.5,-.007-.6*t,front+.231+i*.246,6.04,.032,.044,rim,'trim');
  }
  for (const side of signs) {
    const a=.5+side*3.11,b=.5+side*10.61;
    for (const h of [.17,.54,.76]) box((a+b)/2,h,front,7.46,.074,.088,h>.7?rim:red);
    for(let i=0;i<=6;i++) {
      const x=T.MathUtils.lerp(a,b,i/6);
      box(x,.36,front,.15,.9,.15,dark);
      box(x,.802,front,.21,.064,.21,rim);
      box(x,.338,front,.118,.084,.195,blue);
      if(i%3===0) {
        box(x,1,front,.25,.38,.25,gilt,'lantern');
        box(x,1.209,front,.317,.056,.317,dark);
        box(x,1.26,front,.18,.076,.18,oak);
        for(const sx of signs) for(const sz of signs) box(x+.12*sx,1,front+.12*sz,.026,.39,.026,dark);
      }
      if(i<6) {
        const mx=x+.625*side;
        box(mx,.344,front,.97,.283,.052,blue,'trim');
        for(const dx of signs) for(const dy of signs)
          rod(v(mx+.185*dx,.344,front+.04),v(mx,.344+.133*dy,front+.04),.027,rim,'trim');
      }
    }
    rod(v(a,.76,front),v(a,.14,front+2.25),.118,rim);
    for(let j=1;j<=5;j++) box(a,.34-j*.124,front+j*.45,.077,.78,.077,dark);
  }
}

function architecture(build) {
  const {box,rod}=build;
  const x=origin;
  // Panels end at z=-4.10, leaving the rail in front clear for player art.
  box(x,2.97,-4.23,8.18,6.02,.26,oak);
  for (const offset of [-3.99,-1.325,1.325,3.99]) {
    box(x+offset,3,-4.064,.19,6,.16,dark);
    box(x+offset,.296,-4.03,.245,.59,.22,red);
    box(x+offset,.568,-4.024,.256,.075,.244,rim);
  }
  for (const h of [.145,.574,3.27,5.54,5.87]) {
    box(x,h,-4.025,8.21,.125,.14,dark);
    box(x,h+.056,-3.95,8.21,.027,.033,rim);
  }
  box(x,5.46,-4.21,21.57,1.09,.34,oak);
  for (let i=-9;i<=9;i++) {
    box(x+1.12*i,5.51,-3.98,.095,1,.18,dark);
    box(x+1.12*i,5.13,-3.92,.42,.129,.29,red);
    box(x+1.12*i,5.23,-3.9,.579,.072,.34,rim);
  }
  box(x,4.976,-4.015,21.58,.275,.42,dark);
  box(x,5.834,-4.018,21.62,.32,.47,dark);
  for(const s of signs) {
    const win=x+s*6.02;
    box(win,.518,-4.225,4.05,1.043,.25,blue);
    box(win,1.04,-4.055,4.09,.168,.534,rim);
    for (let i=-2;i<=2;i++) {
      box(win+i*.781,.519,-4.04,.073,.927,.09,dark);
      box(win+i*.781,4.53,-4.017,.077,.56,.13,dark);
    }
    for(const h of [.125,.887,4.25,4.83]) box(win,h,-4.049,4.02,.112,.245,dark);
    // Leave an open three-dimensional portal, including the bevelled corners.
    for (const sign of signs) {
      for(const delta of [0,.147]) {
        const a=win+sign*(1.872-delta);
        box(a,2.71,-4.008,.069,3.25,.163,dark);
        for(const b of [1,-1]) {
          const h=2.64+b*(1.587-delta);
          box(win,h,-4.008,3.68-delta*2,.074,.163,dark);
          rod(v(a,h-.478*b,-3.998),v(a-.478*sign,h,-3.998),.081,dark);
        }
      }
    }
    for (let i=-4;i<=4;i++) {
      const cx=win+.426*i;
      for(const a of signs) for(const b of signs)
        rod(v(cx+.209*a,4.53,-3.994),v(cx,4.53+.25*b,-3.994),.052,rim);
    }
    const corner=x+s*9.36;
    box(corner,2.96,-4.227,2.663,6,.26,red);
    box(corner,2.61,-4.018,1.82,3.73,.16,blue);
    for(const sign of signs) {
      box(corner+.934*sign,2.61,-3.92,.1,3.8,.16,rim);
      box(corner,2.61+1.804*sign,-3.92,1.9,.09,.16,rim);
    }
    for(let j=0;j<7;j++) box(corner- .725+j*.236,2.6,-3.878,.079,3.47,.154,dark);
    for (const i of [4.05,8.05,10.58]) {
      const cx=x+s*i;
      box(cx,2.97,-3.961,.299,6,.324,red);
      for (const h of [.35,1,4.79,5.59]) box(cx,h,-3.925,.376,.095,.397,rim);
      box(cx,.23,-3.936,.442,.4,.479,dark);
      for(const dir of signs) rod(v(cx,4.22,-3.85),v(cx+dir*.64,4.88,-3.85),.123,red);
    }
    lamp(build,win-1.367,4.358,-3.685);
    lamp(build,win+1.367,4.358,-3.685);
    lamp(build,corner,4.865,-3.548);
    const end=x+s*10.635;
    box(end,1.66,-1.524,.221,3.386,5.081,oak);
    for (let i=0;i<5;i++) {
      box(end,i?1.75:2.42,-3.94+1.205*i,.32,i?3.56:4.95,.19,dark);
      box(end,3.439,-3.94+1.205*i,.353,.113,.275,rim);
    }
    box(end,3.362,-1.5,.345,.21,5.09,dark);
    box(end,.45,2.075,.19,.91,2.13,dark);
  }
}

function furniture(build) {
  const {box,rod}=build;
  const books=[0x6b3930,0x65725d,0x224557,0x2a3e4c,0x7f473e,0xb4966c];
  for(const s of signs) {
    const x=origin+s*9.275;
    const z=-3.25;
    for (const side of signs) box(x+side*1.163,1.58,z,.14,3.17,.77,dark);
    for(let j=0;j<=4;j++) {
      const y=.142+j*.745;
      box(x,y,z,2.46,.118,.851,oak);
      box(x,y+.037,z+.443,2.46,.035,.044,rim);
      if (j===4) continue;
      const dir=j%2?1:-1;
      for(let k=0;k<7;k++) {
        const h=.34+((k*5+j*3)%11)*.027;
        const px=x+dir*(k*.174-.97);
        box(px,y+.065+h/2,z+.1,.156,h,.443,books[(k*7+j)%6],'trim');
        box(px,y+h*.68,z+.326,.076,.133,.015,0xe5c190,'trim');
      }
      for(let k=0;k<4;k++) {
        box(x+dir*.607,y+.127+.118*k,z+.1,.73,.108,.492,books[(j*3+k)%6],'trim');
        box(x+dir*.595,y+.127+.118*k,z+.346,.672,.07,.012,0xe7c5a4,'trim');
      }
    }
  }
  const x=-8.36,z=-.62;
  box(x,.88,z,1.42,.164,3.35,oak);
  for(const a of signs) for (const b of signs) box(x+a*.57,.43,z+b*1.497,.147,.87,.169,dark);
  box(x,.964,z+.044,.914,.014,1.19,0xeee0b7,'trim');
  box(x+.286,1.055,z+1.18,.338,.202,.326,0x20364b,'trim');
  for(let i=-2;i<=2;i++) {
    const p=v(x-.144,.99,z-.946),q=v(x-.144+.104*i,1.68-.067*Math.abs(i),z-.91+i*.057);
    rod(p,q,.041,oak);rod(q,q.clone().lerp(p,.19),.063,dark);
  }
  box(x-.144,1.167,z-.946,.281,.411,.264,blue,'trim');
  box(x-.144,1.36,z-.946,.305,.04,.31,gilt,'trim');
  const px=x+1.276;
  box(px,.512,z,.646,.126,.646,red);
  for (const a of signs) for (const b of signs) box(px+.223*a,.251,z+.223*b,.087,.504,.087,dark);
  for (const s of signs) {
    const x=origin+s*7.65;
    box(x,.425,-2.98,.565,.78,.568,blue,'trim');
    box(x,.862,-2.98,.323,.28,.323,blue,'trim');
    box(x,.991,-2.98,.409,.057,.41,gilt,'trim');
    for(let i=0;i<7;i++) {
      const t=i*2.4, h=1.74+.42*Math.sin(i*4.5);
      const a=v(x,.891,-2.98),b=v(x+.724*Math.sin(t),h,-2.98+.404*Math.cos(t));
      rod(a,b,.024,oak);
      for(let j=0;j<5;j++) {
        const p=b.clone().lerp(a,j*.103);
        box(p.x+.083*Math.cos(j*4),p.y,p.z+.069*Math.sin(j),.117,.108,.116,j%2?0xf8dfc6:0xd99788,'trim');
      }
    }
  }
}

export function studio(group) {
  const build=builder();
  build.setSite({x:0,y:0,z:0});
  floor(build);
  architecture(build);
  furniture(build);
  build.finish(group);
  lotusRug(group);
}
