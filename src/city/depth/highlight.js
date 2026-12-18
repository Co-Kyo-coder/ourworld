import { outline } from './lens.js';
import * as T from 'three';

// An opening in a wall has no standalone mesh. Record its face
// alongside the model, but activate it only when a map binds a hit box to it.
export function roundSurface(group,center,radius,yaw=0) {
  (group.userData.discs??=[]).push({center,radius,yaw});
}

// Scenery merges many props into a single mesh. Select only faces inside the
// authored hit boxes at load time. No second scene render or full-screen blur.
export function highlightSurfaces(group, destinations) {
  if (!destinations.length) return;
  const positions = [], center = new T.Vector3(), vertex = new T.Vector3();
  const bounds = new T.Box3();
  const remaining=destinations.filter(({box})=>{
    const disc=group.userData.discs?.find(d=>box.containsPoint(d.center));
    if(!disc)return true;
    const g=new T.CircleGeometry(disc.radius,64);
    g.rotateY(disc.yaw).translate(...disc.center);
    const pos=g.attributes.position;
    for(const index of g.index.array)vertex.fromBufferAttribute(pos,index).toArray(positions,positions.length);
    g.dispose();
    return false;
  });
  group.updateMatrixWorld(true);
  group.traverse(mesh=>{
    if (!remaining.length || !mesh.isMesh || mesh.isInstancedMesh || mesh.userData.site || mesh.userData.animated ||
        mesh.material.transparent || mesh.material.alphaTest>0) return;
    const g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    bounds.copy(g.boundingBox).applyMatrix4(mesh.matrixWorld);
    const boxes = remaining.filter(d=>bounds.intersectsBox(d.box));
    if (!boxes.length) return;
    const pos = g.attributes.position, index = g.index?.array;
    const count = index?.length ?? pos.count;
    const read = i => vertex.fromBufferAttribute(pos,index ? index[i] : i).applyMatrix4(mesh.matrixWorld);
    // Bound the cost even when a marker covers the entire landscape.
    for (let i=0; i<count && positions.length<90000; i+=3) {
      center.copy(read(i)).add(read(i+1)).add(read(i+2)).multiplyScalar(1/3);
      for (const {box} of boxes) {
        if (!box.containsPoint(center)) continue;
        // A large floor triangle may have its centre in a small marker.
        if (!box.containsPoint(read(i)) && !box.containsPoint(read(i+1)) && !box.containsPoint(read(i+2))) continue;
        for(let j=0;j<3;j++) read(i+j).toArray(positions,positions.length);
        break;
      }
    }
  });
  if (!positions.length) return;
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  const material=new T.MeshBasicMaterial({color:0xffbd54,side:T.DoubleSide,transparent:true,
    blending:T.AdditiveBlending,depthWrite:true,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
  material.forceSinglePass=true;
  group.add(new T.Mesh(geometry,material));
  return outline(material);
}
