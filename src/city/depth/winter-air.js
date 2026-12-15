import * as T from 'three';

// Flakes live in world space. Their disk size and opacity depend on the
// distance from the focal plane so nearby snow breaks into soft highlights.
export function winterAir(scene,{snow:flakes,smoke:smokeSource=[],mist:wisps=[]}){
  const time={value:0},scale={value:760},focus={value:new T.Vector3()},distance={value:17};
  function particles(positions,vertexShader,fragmentShader){
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    const mat=new T.ShaderMaterial({
      uniforms:{time,scale,focus,distanceToFocus:distance},
      transparent:true,depthWrite:false,
      vertexShader:`uniform float time,scale,distanceToFocus;uniform vec3 focus;
        float noise1(float n){return fract(sin(n*74.71)*2233.18);}
        `+vertexShader,fragmentShader
    });
    const p=new T.Points(g,mat);
    p.frustumCulled=false;
    p.renderOrder=8;
    scene.add(p);
    return p;
  }
  const seeds=[];
  let state=737;
  const random=()=>(state=Math.imul(state,1664525)+1013904223>>>0)/4294967296;
  for(let i=0;i<4810;i++)seeds.push(random(),random(),random());
  const snow=particles(seeds,`
    varying float blur,lit;
    void main(){
      float r=noise1(position.y);
      float s=noise1(position.x);
      float flight=time*(.51+r*.64);
      float x=position.x*42.+time*.26+sin(1.33*flight+position.y*64.)*.39;
      float z=position.z*31.+cos(.8*flight+position.z*18.)*.28;
      vec3 p=vec3(mod(x-focus.x+21.,42.)-21.+focus.x,
              mod(position.y*14.-flight,14.)-1.,mod(z-focus.z+11.,31.)-11.+focus.z);
      vec4 view=modelViewMatrix*vec4(p,1.);
      float d=max(.18,-view.z);
      blur=smoothstep(.15,.72,(distanceToFocus-d)/distanceToFocus);
      float radius=.029+.094*s*s;
      gl_PointSize=clamp(scale*(radius+blur*.141)/d,1.1,scale*.065);
      lit=(.25+s*.73)*smoothstep(1.,4.,d)*(1.-blur*.63)*(.91+.09*sin(4.*flight+position.x*21.));
      gl_Position=projectionMatrix*view;
    }`,`
    varying float blur,lit;
    void main(){
      float r=length(gl_PointCoord*2.-1.);
      float a=1.-smoothstep(.53-blur*.46,1.,r);
      gl_FragColor=vec4(vec3(.83,.92,1.)*(1.+.29*lit),a*lit);
    }`);
  const seeds2=[];
  for(const position of smokeSource)for(let i=0;i<24;i++)seeds2.push(...position);
  const smoke=particles(seeds2,`
    varying float opacity;
    void main(){
      float id=float(gl_VertexID);
      float u=fract(id/24.+time*.17);
      vec3 p=position+vec3(u*u*1.7+.19*sin(id*9.+u*6.)*u,3.6*u,.24*sin(id*4.)*u);
      vec4 view=modelViewMatrix*vec4(p,1.);
      gl_PointSize=clamp(scale*(.35+u*1.9)/max(1.,-view.z),1.,200.);
      opacity=.14*(1.-u)*smoothstep(0.,.09,u);
      gl_Position=projectionMatrix*view;
    }`,`
    varying float opacity;
    void main(){
      float r=length(gl_PointCoord*2.-1.);
      gl_FragColor=vec4(.65,.74,.87,opacity*(1.-smoothstep(.15,.96,r)));
    }`);
  const haze=[];
  for(const [x,y,z] of wisps){
    for(let i=0;i<6;i++)haze.push(x+random()*3-1.5,y+random()*.6-.3,z+random()*2-1);
  }
  const mist=particles(haze,`
    varying float alpha;
    void main(){
      float id=float(gl_VertexID);
      vec3 p=position+vec3(.72*sin(time*.36+id),.07*cos(time*.47+id),.16*sin(time*.27+id));
      vec4 view=modelViewMatrix*vec4(p,1.);
      gl_PointSize=clamp(scale*4.25/max(1.,-view.z),1.,480.);
      alpha=.065+.026*cos(time*.56+id*1.14);
      gl_Position=projectionMatrix*view;
    }`,`
    varying float alpha;
    void main(){
      float r=length((gl_PointCoord-.5)*vec2(2.,5.));
      gl_FragColor=vec4(.55,.71,.91,alpha*(1.-smoothstep(.06,.99,r)));
    }`);
  return {update(t,c,aim,h,overview){
    mist.visible=!!haze.length&&!overview;
    smoke.visible=!!seeds2.length&&!overview;
    snow.visible=!!flakes&&!overview;
    time.value=t;scale.value=h;
    focus.value.copy(aim);distance.value=c.position.distanceTo(aim);
  }};
}
