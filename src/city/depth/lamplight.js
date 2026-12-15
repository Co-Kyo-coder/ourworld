import * as T from 'three';

const V=T.Vector3;
const snow=0xe0eaf6,trim=0x405067,iron=0x1a2637,brass=0xbc8545,oak=0x693e2d;
const TAU=Math.PI*2;

// Repeated cast iron, snow caps and carpentry share geometry and draw calls.
export function ironwork(group,components){
  let seed=721;
  const random=()=>(seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
  const parts=new Map();
  const cube=new T.BoxGeometry(), taper=new T.CylinderGeometry(.29,.5,1,8);
  const pole=new T.CylinderGeometry(.5,.5,1,8),cone=new T.CylinderGeometry(.015,.5,1,8);
  const ring=new T.CylinderGeometry(.5,.5,1,32);
  const lampGlass=new T.CylinderGeometry(.5,.31,1,4,1,false,Math.PI/4);
  const lightBox=new T.BoxGeometry();
  const pose=new T.Object3D();
  let site;
  function stamp(g,x,y,z,w,h,d,color,rz=0,ry=0,rx=0){
    pose.position.set(x,y,z);pose.scale.set(w,h,d);pose.rotation.set(rx,ry,rz);
    pose.updateMatrix();
    if(!parts.has(g))parts.set(g,[]);
    parts.get(g).push([pose.matrix.clone(),new T.Color(color),site]);
  }
  const box=(...args)=>stamp(cube,...args);
  const shaft=(g,x,y,z,w,h,c)=>stamp(g,x,y,z,w,h,w,c);
  const lamps=[],sources=[];
  function lamp(x,y,z){
    const base=(g,h,d,len,c)=>shaft(g,x,y+h,z,d,len,c);
    base(pole,.11,.32,.22,iron);base(taper,.33,.24,.24,trim);
    base(pole,.48,.155,.15,iron);base(taper,1.14,.11,1.31,iron);
    for(const h of [.47,.61,1.64,1.76])base(pole,h,.16,.052,brass);
    base(taper,1.84,.29,.15,iron);
    box(x,y+1.94,z,.32,.065,.32,iron);
    base(lampGlass,2.195,.56,.46,0xffd38b);
    for(const a of [-1,1])for(const b of [-1,1]){
      box(x+a*.156,y+2.195,z+b*.156,.029,.49,.029,iron,-a*.16,0,b*.16);
    }
    box(x,y+2.45,z,.49,.07,.49,iron);
    base(cone,2.59,.65,.25,iron);base(cone,2.634,.64,.234,snow);
    base(pole,2.77,.075,.11,brass);
    for(const s of [-1,1]){
      box(x+s*.135,y+1.72,z,.32,.032,.039,iron);
      box(x+s*.187,y+1.82,z,.24,.033,.035,iron,-s*.76);
      box(x+s*.268,y+1.761,z,.064,.06,.071,snow);
    }
    lamps.push({pos:new V(x,y+2.19,z),size:1.12});
    sources.push([x,y+2.02,z+.12,10.6]);
  }
  if(components.has('streetFurniture')){
    for(const x of [-7.5,-1.45,4.5,10.5,19.5,25.6,31.8,36.2,40])lamp(x,0,2.91);
    for(const x of [-5.42,.24,6.84,10.17,15.25,20.08,24.84,28.19,33.86,38.05])lamp(x,0,-2.39);
    for(const x of [7.25,27.77])lamp(x,1.5,-6.32);
    lamp(31.52,-.6,6.91);lamp(36.45,-.6,6.91);
    // Iron balusters with finials and a broken cap of snow along the river.
    for(const [left,right] of [[-12,32.5],[35.5,42]]){
      const n=Math.round((right-left)/1.68),span=(right-left)/n;
      for(let i=0;i<=n;i++){
        const x=left+span*i;
        box(x,.37,2.934,.115,.74,.115,iron);
        box(x,.72,2.934,.155,.057,.155,brass);
        shaft(taper,x,.805,2.934,.167,.11,iron);
        shaft(cone,x,.896,2.934,.14,.105,snow);
        if(i===n)break;
        for(const y of [.14,.54,.675])box(x+span/2,y,2.934,span,.048,.064,iron);
        const k=.65+.35*random();
        box(x+span*k/2,.72,2.934,span*k,.047,.095,snow);
        for(let j=1;j<8;j++){
          const u=x+j*span/8;
          box(u,.39,2.934,.029,.56,.032,iron);
          if(j%2)box(u,.57,2.934,.077,.077,.065,trim,Math.PI/4);
        }
      }
    }
    function bench(x,y,z){
      for(const s of [-1,1]){
        for(const d of [-1,1])box(x+s*.74,y+.23,z+d*.21,.076,.46,.083,iron,d*.07);
        box(x+s*.74,y+.6,z+.23,.072,.67,.064,iron);
        box(x+s*.74,y+.57,z,.096,.067,.58,brass);
      }
      for(let i=0;i<4;i++){
        box(x,y+.417,z-.21+i*.13,1.74,.069,.118,oak);
        box(x,y+.637+i*.093,z+.233,1.74,.074,.066,oak);
      }
      box(x,y+.98,z+.23,1.76,.062,.112,snow);
      box(x-.72,y+.465,z,.28,.04,.48,snow);
    }
    for(const x of [-3,2.53,18.2,29.42])bench(x,0,2.48);
    bench(26.47,1.5,-7.54);

    function postbox(x,z){
      const red=0xb93329;
      shaft(pole,x,.14,z,.56,.28,iron);shaft(pole,x,.726,z,.458,1.04,red);
      shaft(pole,x,1.23,z,.59,.1,red);shaft(cone,x,1.341,z,.595,.135,snow);
      box(x,1.035,z+.229,.295,.083,.046,iron);
      box(x,1.094,z+.243,.369,.048,.101,red);
      box(x,.763,z+.233,.206,.286,.026,brass);
      box(x,.765,z+.25,.16,.231,.025,0xede0bf);
    }
    for(const x of [-1.26,5.83,19.48,31.44])postbox(x,-2.22);
  }

  // Facades at the top of each alley and the roofline behind the street.
  function clock(x,y,z,r){
    stamp(ring,x,y,z,r*2.33,.15,r*2.33,iron,0,0,Math.PI/2);
    stamp(ring,x,y,z+.095,r*2.17,.071,r*2.17,brass,0,0,Math.PI/2);
    for(let i=0;i<24;i++){
      const a=i*TAU/24;
      stamp(lightBox,x+Math.sin(a)*r*.48,y+Math.cos(a)*r*.48,z+.169,r*.28,r,.029,0xffdfa0,-a);
      if(i%2===0)box(x+Math.sin(a)*r*.803,y+Math.cos(a)*r*.803,z+.208,.041,.115,.04,iron,-a);
    }
    box(x,y,z+.242,.099,.099,.06,iron);
    box(x-r*.236,y+r*.12,z+.239,.58*r,.048,.028,iron,-.48);
    box(x+r*.208,y+r*.307,z+.241,.78*r,.039,.03,iron,.98);
  }
  if(components.has('towers')){
    for(const x of [8.5,26.5]){
      const z=-10.44;
      box(x,3.7,z,4.64,8.31,3.64,0x4c4650);
      for(let i=-3;i<=3;i++)box(x+i*.571,3.79,z+1.839,.13,7.71,.17,0x675f61);
      for(const h of [1.54,4.29,6.87,7.8]){
        box(x,h,z,4.87,.16,3.93,trim);
        box(x,h+.114,z,4.9,.085,3.93,snow);
      }
      for(const d of [-1,0,1]){
        box(x+d*.92,2.73,z+1.94,.84,2.27,.147,iron);
        stamp(lightBox,x+d*.92,2.9,z+2.032,.664,1.63,.059,d?0xe5a260:0xffcd87);
        for(const j of [-1,0,1])box(x+d*.92+j*.196,2.9,z+2.091,.027,1.64,.032,iron);
        for(const h of [2.52,2.91,3.37])box(x+d*.92,h,z+2.083,.666,.034,.035,iron);
      }
      if(x<15)clock(x,5.61,z+2.003,.93);
      else for(const j of [-1,0,1]){
        box(x+j*.86,5.55,z+1.95,.66,1.94,.09,iron);
        stamp(lightBox,x+j*.86,5.57,z+2.011,.5,1.75,.05,0xffbc70);
        box(x+j*.86,5.57,z+2.078,.057,1.84,.063,iron);
        for(const y of [5.11,5.72,6.22])box(x+j*.86,y,z+2.077,.55,.047,.06,iron);
      }
      // Twisted wires sag between the two buildings across the landing.
      for(const dz of [-3.94,-5.9]){
        for(let j=-10;j<=10;j++){
          const u=j*.16,h=3.18+.144*u*u-(dz+4)*.53;
          box(x+u,h,dz,.183,.022,.022,iron,u*.267);
          if(j%2===0){
            box(x+u,h-.06,dz,.045,.12,.05,iron);
            stamp(lightBox,x+u,h-.136,dz,.066,.095,.064,j%6===0?0xff934d:0xffdb81);
          }
        }
      }
      shaft(cone,x,9.833,z,5.496,4.12,trim);
      shaft(cone,x,9.991,z,5.49,4.04,snow);
      shaft(pole,x,12.28,z,.138,1.26,iron);
      for(const s of [-1,1]){
        box(x+s*1.724,5,z+1.906,.24,9,.42,trim);
        shaft(cone,x+s*1.724,10,z+1.906,.485,1.17,snow);
      }
    }
  }

  if(components.has('skyline')){
    // A second bank of houses and a quay extend behind the side alleys.
    box(15,-.35,-15,78,1.4,12,0x2f3f56);
    box(15,.39,-15,78,.12,12,0xb2c7df);
    for(let i=0;i<36;i++){
      const x=i*2.67-28,z=-16-random()*11,h=3.8+random()*8;
      box(x,h*.5-.84,z,3.26,h+1.68,3,0x253348);
      box(x,h,z,3.35,.16,3.1,0xa0b6d4);
      box(x-.9,h+.77,z,.59,1.65,.58,0x352d3c);
      for(let j=0;j<3;j++)for(let k=0;k<3;k++){
        if(random()<.45)stamp(lightBox,x+.81*(j-1),h-.92-k*1.62,z+1.513,.37,.71,.06,0xe2a364);
      }
    }
  }

  // A canvas easel is kept on the pavement so the street stays open.
  function easel(x,y,z,k,point){
    site=point;
    const plank=(px,py,...args)=>box(px,y+py,...args);
    for(const s of [-1,1]){
      plank(x+s*k*.39,.632,z-.045,.104,1.38,.112,oak,s*.15);
      plank(x+s*k*.515,1.267,z,.082,k+.17,.148,oak);
      for(const y of [1.267-k*.516,1.267+k*.516]){
        plank(x,y,z,k+.19,.093,.148,brass);
        plank(x+s*k*.51,y,z+.081,.111,.118,.034,iron,Math.PI/4);
      }
    }
    plank(x,1.267,z-.064,k+.039,k+.039,.093,iron);
    plank(x,1.353+k*.516,z,k+.21,.062,.2,snow);
    plank(x,1.17-k*.516,z+.066,k+.289,.075,.263,oak);
    site=null;
  }
  function flush(){
    for(const [g,items] of parts){
      const lit=g===lampGlass||g===lightBox;
      const mat=lit?new T.MeshBasicMaterial():new T.MeshStandardMaterial({roughness:.73});
      const mesh=new T.InstancedMesh(g,mat,items.length);
      if(items[0][2]){
        const owners=items.map(item=>item[2]);
        mesh.userData.pick=hit=>owners[hit.instanceId];
      }
      items.forEach(([m,c],i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,c);});
      mesh.castShadow=mesh.receiveShadow=!lit;
      mesh.name='Ironwork · '+(lit?'glazing':'trim');
      group.add(mesh);
    }
    parts.clear();
  }
  return {flush,easel,lamps,sources};
}
