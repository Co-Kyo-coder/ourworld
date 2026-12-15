import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// A closed gable with a Z-axis ridge. Give each face its own normals and UVs
// so authors can tile a single pixel texture across differently sized roofs.
function roof() {
  const a=[-.5,-.5,.5], b=[.5,-.5,.5], c=[0,.5,.5];
  const d=[-.5,-.5,-.5], e=[.5,-.5,-.5], f=[0,.5,-.5];
  const positions=[], uvs=[], indices=[];
  for (const face of [[a,b,c],[e,d,f],[d,a,c,f],[b,e,f,c],[d,e,b,a]]) {
    const i=positions.length/3;
    for (const p of face) positions.push(...p);
    indices.push(i,i+1,i+2);
    if (face.length===3) uvs.push(0,0,1,0,.5,1);
    else {
      indices.push(i,i+2,i+3);
      uvs.push(0,0,1,0,1,1,0,1);
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function shape({kind,at,size,yaw=0,pitch=0,roll=0,color='#ffffff',repeat=[1,1]}) {
  let g;
  switch (kind) {
    case 'roof': g=roof(); break;
    case 'box': g=new T.BoxGeometry(); break;
    case 'plane': g=new T.PlaneGeometry(); break;
    case 'cylinder': g=new T.CylinderGeometry(.5,.5,1,12); break;
    default: throw Error('未知物件形状');
  }
  g.scale(size[0],size[1],size[2]??1);
  g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(pitch,yaw,roll,'YXZ')).setPosition(...at));
  const uv=g.attributes.uv, tint=new T.Color(color);
  const rgb=new Float32Array(uv.count*3);
  for (let i=0;i<uv.count;i++) {
    uv.setXY(i,uv.getX(i)*repeat[0],uv.getY(i)*repeat[1]);
    tint.toArray(rgb,i*3);
  }
  g.setAttribute('color',new T.BufferAttribute(rgb,3));
  return g;
}

// Bake transforms, tint and tile counts into static attributes. Both lit and
// unlit batches reference one texture per file, regardless of shape or tint.
export function buildObjects(group,objects=[],assets) {
  const batches=new Map(), textures=new Map();
  for (const item of objects) {
    const {src,glow=false}=item;
    const key=glow+':'+(src??'');
    if (!batches.has(key)) batches.set(key,{src,glow,parts:[]});
    batches.get(key).parts.push(shape(item));
  }
  for (const {src,glow,parts} of batches.values()) {
    if (src && !textures.has(src)) {
      const image=assets.get(src);
      if (!image) throw Error('缺少物件贴图 '+src);
      const texture=new T.Texture(image);
      texture.colorSpace=T.SRGBColorSpace;
      texture.wrapS=texture.wrapT=T.RepeatWrapping;
      texture.magFilter=T.NearestFilter;
      texture.minFilter=T.NearestMipmapLinearFilter;
      texture.needsUpdate=true;
      textures.set(src,texture);
    }
    const Material=glow ? T.MeshBasicMaterial : T.MeshStandardMaterial;
    const mat=new Material({
      vertexColors:true, side:T.DoubleSide, map:textures.get(src)??null, alphaTest:src ? .5 : 0,
    });
    const mesh=new T.Mesh(mergeGeometries(parts),mat);
    mesh.castShadow=mesh.receiveShadow=!glow;
    group.add(mesh);
    for (const g of parts) g.dispose();
  }
}
