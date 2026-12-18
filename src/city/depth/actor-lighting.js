import * as T from 'three';

// Derive edge normals from the active atlas cell, including custom
// art. Screen-locked lighting would flip directions as the camera orbits;
// instead the CPU projects world-space lanterns into sprite coordinates.
const fragment = /* glsl */ `
  if (actorCell.z > .5) {
    vec2 span = actorCell.xy * vec2(textureSize(map, 0));
    vec2 pixel = floor(actorUV * span);
    vec2 local = (pixel + .5) / span;
    vec2 texel = actorCell.xy/span;
    vec2 dx=vec2(texel.x, 0.), dy=vec2(0., texel.y);
    vec2 edge=vec2(
      (pixel.x<.5 ? 0. : texture2D(map,vMapUv-dx).a) -
      (pixel.x>span.x-1.5 ? 0. : texture2D(map,vMapUv+dx).a),
      (pixel.y<.5 ? 0. : texture2D(map,vMapUv-dy).a) -
      (pixel.y>span.y-1.5 ? 0. : texture2D(map,vMapUv+dy).a)
    );
    vec2 bevel = vec2((local.x-.5)*3.2, (local.y-(local.y>.48?.72:.30))*2.7);
    vec3 normal = normalize(vec3(bevel+edge*.84,.7));
    vec3 ambient = mix(vec3(.56,.61,.76),vec3(.86,.91,1.01),local.y);
    vec3 lit = vec3(0.);
    vec3 rim = vec3(.10,.16,.25)*max(0.,dot(edge,vec2(-.62,.72)));
    for (int i=0; i<2; ++i) {
      vec3 v = actorLamp[i].xyz - vec3((local-.5)*actorCell.w,0.);
      vec3 dir = normalize(v+vec3(0.,0.,.001));
      float e = actorLamp[i].w/(dot(v,v)+1.0);
      float h = max(0.,dot(normal,dir));
      lit += warmth[i]*e*(.18+1.2*h);
      rim += warmth[i]*e*max(0.,dot(edge,dir.xy))*.54;
    }
    diffuseColor.rgb = diffuseColor.rgb*(ambient+min(lit,vec3(.96))) + min(rim,vec3(.56));
  }
`;

export function addEdgeLighting(sprite) {
  const {material}=sprite;
  const texture=material.map;
  const uniforms=sprite.userData.edgeLighting={
    actorCell: {value:new T.Vector4(texture.repeat.x,texture.repeat.y,0,1)},
    actorLamp: {value:[new T.Vector4(),new T.Vector4()]},
    warmth: {value:[new T.Color(),new T.Color()]},
  };
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms);
    shader.vertexShader='varying vec2 actorUV;\n'+shader.vertexShader.replace(
      '#include <uv_vertex>', '#include <uv_vertex>\n actorUV=uv;'
    );
    shader.fragmentShader=`
      uniform vec4 actorCell;
      uniform vec4 actorLamp[2];
      uniform vec3 warmth[2];
      varying vec2 actorUV;
    `+shader.fragmentShader.replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n'+fragment);
  };
  return sprite;
}

export function lightActor(p,bounce,yaw) {
  const {sprite}=p;
  const {actorCell,actorLamp,warmth}=sprite.userData.edgeLighting;
  const {x,y,z}=sprite.position;
  const size=sprite.scale.y;
  actorCell.value.z=1;
  actorCell.value.w=size;
  const c=Math.cos(yaw), s=Math.sin(yaw);
  // Blend the strongest two contributions without any per-frame allocations.
  let first=-1,second=-1,hi=0,lo=0;
  for(let i=0;i<bounce.length;i++) {
    const {light,power}=bounce[i];
    const pos=light.position;
    const d2=(pos.x-x)**2+(pos.y-y-size*.47)**2+(pos.z-z)**2;
    const contribution=power*Math.max(0,1-d2/34)/(1+d2);
    if(contribution>hi) {
      lo=hi;second=first;
      hi=contribution;first=i;
    } else if(contribution>lo) {
      lo=contribution;second=i;
    }
  }
  for(let i=0;i<2;i++) {
    const index=i===0?first:second;
    const lamp=actorLamp.value[i];
    if(index===-1) {lamp.w=0;continue;}
    const {light}=bounce[index];
    const dx=light.position.x-x,dy=light.position.y-y-(.5-sprite.center.y)*size,dz=light.position.z-z;
    const falloff=Math.max(0,1-(dx*dx+dy*dy+dz*dz)/34);
    lamp.set(c*dx-s*dz,dy,s*dx+c*dz,light.intensity*.21*falloff);
    warmth.value[i].copy(light.color);
  }
}
