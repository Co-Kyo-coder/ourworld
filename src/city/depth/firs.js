import * as T from 'three';

// Irregular snow-covered boughs. Each crown is a stack of separate whorls
// with three cross planes so they still have volume from the stairs.
export function firs(group){
  let seed=87212;
  const random=()=>(seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
  const atlas=new Uint8Array(128*128*4);
  const ice=[0x6e93b8,0x91aec9,0xbad1e0,0xe5eef0,0xf9fbff];
  const needles=[0x101c2a,0x152c39,0x193e49,0x305960,0x476e73];
  function ink(tile,x,y,c){
    if(x<0||x>63||y<0||y>31)return;
    const index=((tile%2*64+x)+(127-(tile>>1)*32-y)*128)*4;
    atlas.set([c>>16,c>>8&255,c&255,255],index);
  }
  for(let tile=0;tile<8;tile++){
    // Draw outside twigs first, with the dark underside visible between drifts.
    for(let j=0;j<27;j++){
      const a=(j%2?-1:1)*(.99-.035*j);
      const end=Math.round(31.5+a*(27+4*random()));
      const yEnd=12+Math.floor(random()*5+j*.28);
      for(let i=0;i<=19;i++){
        const t=i/19, x=Math.round(31.5+(end-31.5)*t);
        const y=Math.round(yEnd*(1-(1-t)**1.64)+random()*1.8);
        const r=Math.floor((1-t)*4+random()*2);
        for(let l=-r;l<=r;l++){
          const depth=1+Math.floor((1-t*.67)*random()*9);
          for(let v=-3;v<=depth;v++){
            const k=random()*.93+(1-t)*.74;
            const col=v<1&&i<19?ice[Math.min(4,Math.floor(1-v*.75+k))]:
              needles[Math.max(0,Math.floor(2.4+k-v*.36))];
            ink(tile,x+l,y+v,col);
          }
          if(random()<.041)ink(tile,x+l,y+depth,0xfab649);
        }
      }
    }
  }
  const tex=new T.DataTexture(atlas,128,128);
  tex.needsUpdate=true;tex.colorSpace=T.SRGBColorSpace;
  tex.magFilter=tex.minFilter=T.NearestFilter;
  const positions=[],uv=[],colors=[],normals=[],indices=[];
  function whorl(x,y,z,r,h,angle,tint){
    const tile=Math.floor(random()*8);
    const index=positions.length/3;
    for(const [u,v] of [[0,0],[1,0],[1,1],[0,1]]){
      const side=(u-.5)*r;
      // Lean the branch tips out from the stem. Use outward-facing
      // normals so that crossing the trunk doesn't make a sharp black seam.
      const a=Math.cos(angle),b=Math.sin(angle),out=(1-v)*r*.32;
      positions.push(x+a*side-b*out,y+(v-.5)*h,z+b*side+a*out);
      normals.push(a*(u-.5)-b*.45,.71,b*(u-.5)+a*.45);
      uv.push((tile%2+u)*.5,1-(Math.floor(tile*.5)+1-v)*.25);
      colors.push(tint,tint,tint);
    }
    indices.push(index,index+1,index+2,index,index+2,index+3);
  }
  const stands=[[-9.4,0,-2.59,4.38],[-5.4,.01,2.58,2.32],[1.72,0,-2.53,2.13],
    [5.2,0,2.64,3.4],[6.48,0,-2.68,2.62],[7.16,1.5,-7.78,2.3],[9.71,1.5,-7.83,2.93],
    [8.83,0,2.71,3.12],[12.38,0,-2.87,1.81],[20.96,0,2.65,2.93],
    [24.69,0,-2.79,2.13],[25.23,1.5,-7.47,2.1],[27.68,1.5,-7.69,2.3],
    [27.97,0,2.56,2.91],[32.39,0,-2.62,1.96],[37.81,0,2.67,3.23],[39.18,0,-2.58,4.9]];
  const pots=new T.InstancedMesh(new T.CylinderGeometry(.368,.28,.48,8),
    new T.MeshStandardMaterial({color:0x454854}),stands.length);
  const trunks=new T.InstancedMesh(new T.CylinderGeometry(.041,.11,1,6),
    new T.MeshLambertMaterial({color:0x584a42}),stands.length);
  const m=new T.Matrix4();
  stands.forEach(([x,y,z,h],i)=>{
    pots.setMatrixAt(i,m.makeTranslation(x,y+.243,z));
    trunks.setMatrixAt(i,m.makeScale(1,h*.88,1).setPosition(x,y+h*.44,z));
    const n=7;
    for(let j=0;j<n;j++){
      const q=j/n,d=h*(.64-q*.581),pitch=(.24+q*.64)*h;
      for(let a=0;a<5;a++)whorl(x,y+.25+pitch+h*random()*.04,z,d,h*(.34-q*.15),a*1.257+random()*.42,.75+q*.27+random()*.15);
    }
  });
  group.add(pots,trunks);
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geo.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
  geo.setIndex(indices);
  const trees=new T.Mesh(geo,new T.MeshLambertMaterial({map:tex,vertexColors:true,alphaTest:.5,side:T.DoubleSide}));
  trees.castShadow=trees.receiveShadow=true;
  group.add(trees);
}
