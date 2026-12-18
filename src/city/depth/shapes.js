import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { groupMotion, motionFor } from './motion.js';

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

export function objectTransform({at,yaw=0,pitch=0,roll=0}) {
  return new T.Matrix4().makeRotationFromEuler(new T.Euler(pitch,yaw,roll,'YXZ')).setPosition(...at);
}

function shape(item) {
  const {kind,size,color='#ffffff',repeat=[1,1]}=item;
  let g;
  switch (kind) {
    case 'roof': g=roof(); break;
    case 'box': g=new T.BoxGeometry(); break;
    case 'plane': g=new T.PlaneGeometry(); break;
    case 'cylinder': g=new T.CylinderGeometry(.5,.5,1,12); break;
    default: throw Error('未知物件形状');
  }
  g.scale(size[0],size[1],size[2]??1);
  g.applyMatrix4(objectTransform(item));
  const uv=g.attributes.uv, tint=new T.Color(color);
  const rgb=new Float32Array(uv.count*3);
  for (let i=0;i<uv.count;i++) {
    uv.setXY(i,uv.getX(i)*repeat[0],uv.getY(i)*repeat[1]);
    tint.toArray(rgb,i*3);
  }
  g.setAttribute('color',new T.BufferAttribute(rgb,3));
  return g;
}

// Keep one draw call per moving material. Offsets always start at the
// authored position, so frame rate and time spent off screen cannot add drift.
function animateBatch(geometry,spans,glow){
  const {position,uv,normal,color}=geometry.attributes;
  const base=position.array.slice();
  const normals=glow?null:normal.array.slice();
  const colors=spans.some(s=>s.pulse)?color.array.slice():null;
  position.setUsage(T.DynamicDrawUsage);
  if(normals)normal.setUsage(T.DynamicDrawUsage);
  if(colors)color.setUsage(T.DynamicDrawUsage);
  const transform=new T.Matrix4(),point=new T.Vector3(),sphere=new T.Sphere();
  const bounds=geometry.boundingSphere=new T.Sphere();
  let last;
  return time=>{
    if(time===last)return;
    last=time;
    bounds.makeEmpty();
    for(const {start,end,local,parent,tiles,rest,pulse} of spans){
      const part=local?.(time),group=parent?.(time);
      const bend=part?.bend??0,light=(part?.light??1)*(group?.light??1);
      transform.identity();
      if(group)transform.copy(group.matrix);
      if(part)transform.multiply(part.matrix);
      sphere.copy(rest);
      sphere.radius+=Math.abs(bend);
      bounds.union(sphere.applyMatrix4(transform));
      for(let i=start;i<end;i++){
        point.fromArray(base,3*i);
        if(bend)point.x+=bend*(1-uv.getY(i)/tiles);
        point.applyMatrix4(transform).toArray(position.array,3*i);
        // Rigid transforms and uniform scale preserve normal directions.
        if(normals)point.fromArray(normals,3*i).transformDirection(transform).toArray(normal.array,3*i);
        if(pulse)point.fromArray(colors,3*i).multiplyScalar(light).toArray(color.array,3*i);
      }
    }
    position.needsUpdate=true;
    if(normals)normal.needsUpdate=true;
    if(colors)color.needsUpdate=true;
  };
}

// Moving batches share textures with static geometry, without re-uploading it.
export function buildObjects(group,objects=[],assets,motions=[],groups=[]) {
  const batches=new Map(), textures=new Map();
  const pulses=item=>item.animations?.some(a=>a.type==='pulse'&&a.brightness);
  const parents=new Map(groups.map(g=>[g.id,{sample:groupMotion(g),pulse:pulses(g)}]));
  for (const item of objects) {
    // Match screens are instantiated by the live table, never baked into
    // the static scenery or its hit volumes.
    if(item.kind==='gameFrame')continue;
    const {src,glow=false}=item;
    const parent=parents.get(item.motion),local=motionFor(item);
    const key=glow+':'+!!(parent||local)+':'+(src??'');
    if (!batches.has(key)) batches.set(key,{src,glow,parts:[],spans:[],count:0});
    const batch=batches.get(key),part=shape(item);
    const start=batch.count;
    batch.count+=part.attributes.position.count;
    if(parent||local){
      part.computeBoundingSphere();
      batch.spans.push({local,parent:parent?.sample,pulse:pulses(item)||parent?.pulse,
        start,end:batch.count,tiles:item.repeat?.[1]??1,rest:part.boundingSphere});
    }
    batch.parts.push(part);
  }
  for (const {src,glow,parts,spans} of batches.values()) {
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
    if(spans.length){
      mesh.userData.animated=true;
      motions.push(animateBatch(mesh.geometry,spans,glow));
    }
    // The sun shadow map is baked once per scene.
    mesh.castShadow=!glow&&!spans.length;
    mesh.receiveShadow=!glow;
    group.add(mesh);
    for (const g of parts) g.dispose();
  }
  return motions;
}
