import * as T from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

const noise=`
float hash(vec2 p){vec3 q=fract(p.xyx*vec3(.1031,.11369,.13787));q+=dot(q,q.yzx+19.19);return fract((q.x+q.y)*q.z);}
float field(vec2 p) {
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}`;
const shader={
  uniforms:{tDiffuse:{value:null},color:{value:null},textureMatrix:{value:null},t:{value:0},winter:{value:0}},
  vertexShader:`
    varying vec4 proj;
    varying vec3 world;
    uniform mat4 textureMatrix;
    void main(){
      proj=textureMatrix*vec4(position,1.);
      world=(modelMatrix*vec4(position,1.)).xyz;
      gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
    }`,
  fragmentShader:`
    varying vec4 proj;
    varying vec3 world;
    uniform sampler2D tDiffuse;
    uniform float t,winter;
    ${noise}
    void main(){
      vec2 p=floor(world.xz*35.)/35.;
      float swell=field(p*vec2(1.3,5.)+vec2(t*.4,t*.81));
      float ripple=field(p*vec2(4.,18.)-vec2(t*.51,t*1.32));
      vec2 wave=vec2((swell-.5)*.023,(ripple-.5)*.056+(swell-.5)*.025);
      vec3 reflected=texture2D(tDiffuse,proj.xy/proj.w+wave).rgb;
      float d=distance(cameraPosition,world);
      float fresnel=pow(1.-abs(cameraPosition.y-world.y)/d,2.);
      vec3 base=mix(vec3(.009,.085,.114),vec3(.008,.034,.092),winter)*(.62+.64*swell);
      vec3 col=mix(base,reflected,.31+fresnel*.34);
      col+=vec3(.34,.64,.68)*smoothstep(.75,.96,ripple*.7+swell*.3);
      col+=reflected*reflected.r*.32;
      col=mix(col,mix(vec3(.24,.34,.46),vec3(.028,.067,.139),winter),smoothstep(18.,72.,d)*(1.-winter*.62));
      gl_FragColor=vec4(col,1.);
    }`
};

export function river(group,{water,falls:position}){
  if(!water||water==='off')return;
  const sea=new Reflector(new T.PlaneGeometry(170,170),{
    shader,textureWidth:480,textureHeight:300,multisample:0,clipBias:.0001
  });
  sea.name='River · reflected view';
  sea.material.uniforms.winter.value=water==='cool'?1:0;
  sea.rotation.x=-Math.PI/2;sea.position.y=-1;
  // The surrounding landscape is static. Ripples animate every frame while
  // the mirror camera only needs a fresh capture when the view changes.
  const reflect=sea.onBeforeRender;
  let last=-1;
  const prior=new T.Matrix4();
  const tick=sea.material.uniforms.t;
  sea.onBeforeRender=function(renderer,scene,camera,...rest){
    if(last>=0 && prior.equals(camera.matrixWorld) && tick.value-last<.75)return;
    last=tick.value;prior.copy(camera.matrixWorld);
    reflect.call(this,renderer,scene,camera,...rest);
  };
  group.add(sea);
  if(position){
    const falls=new T.Mesh(new T.CylinderGeometry(1.21,1.57,7.91,32,1,true,-1.38,2.76),
      new T.ShaderMaterial({
      transparent:true,side:T.DoubleSide,depthWrite:false,
      uniforms:{t:tick},
      vertexShader:`varying vec2 v;
        void main(){
          v=uv;
          vec3 p=position;
          p.z+=.86*pow(1.-uv.y,2.);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        }`,
      fragmentShader:`varying vec2 v;
        uniform float t;
        ${noise}
        void main(){
          vec2 p=floor(v*vec2(98.,240.));
          float n=field(p*vec2(.13,.013)+vec2(.03*t,1.9*t));
          float mist=field(vec2(p.x*.61,p.y*.085+t*7.));
          float strip=field(vec2(p.x*.21,.2));
          float f=clamp(.26*n+.43*mist+.52*strip+.32*pow(1.-v.y,5.),0.,1.);
          float a=smoothstep(.0,.12,min(v.x,1.-v.x))*smoothstep(.0,.03,1.-v.y);
          gl_FragColor=vec4(mix(vec3(.047,.18,.26),vec3(.72,.93,1.),f*f),a*(.24+f));
        }`
    }));
    falls.position.set(...position);
    group.add(falls);
  }
  return {time:tick,dispose(){sea.getRenderTarget().dispose();}};
}
