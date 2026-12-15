import * as T from 'three';

// The projected rectangle is in map pixels. Draw transparent atmosphere and
// moving specular highlights independently of the underlying art.
const vertexShader = `
varying vec2 tex;
void main(){
  tex = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
}`;
const fragmentShader = `
uniform float time, power, phase;
uniform vec3 tint;
uniform vec2 size;
uniform int kind;
varying vec2 tex;
float hash(vec2 p){
  vec3 q = fract(p.xyx*vec3(.1031,.11369,.13787));
  q += dot(q,q.yzx+19.19);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),
             mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
}
void main(){
  float t=time+phase;
  vec2 p=floor(tex*size/2.)*2.;
  vec2 edge=min(tex,1.-tex);
  float envelope=smoothstep(0.,.14,min(edge.x,edge.y));
  float a=0.;
  vec3 c=tint;
  if(kind==0){
    float r=length(tex-.5)*2.;
    a=pow(max(1.-r,0.),2.)*(.84+.08*sin(3.*t)+.08*sin(6.2*t));
  }else if(kind==1){
    float y=p.y+2.*sin(t*1.6+p.x*.024);
    float gleam=noise(vec2(p.x*.062+t*.72,y*.48+t*.58));
    a=smoothstep(.47,.97,gleam)*envelope*.65;
    c=mix(c,vec3(.84,.55,.21),smoothstep(.57,.79,noise(p*vec2(.014,.004)+t*.18)));
  }else if(kind==2){
    float stream = noise(vec2(p.x*.34,p.y*.044+t*6.));
    a=envelope*smoothstep(.32,.91,stream)*.52;
  }else{
    float mist=noise(vec2(p.x*.009-t*.14,p.y*.027+.16*sin(t*.5)));
    a=envelope*mist*mist*.58;
  }
  gl_FragColor=vec4(c,a*power);
  #include <colorspace_fragment>
}`;

export function atmosphere(map, addPlane) {
  const time = {value:0};
  function effect(rect,kind,color,phase){
    const {w,h,power}=rect;
    const mat = new T.ShaderMaterial({
      uniforms:{time, power:{value:power},phase:{value:phase},kind:{value:kind},
        size:{value:new T.Vector2(w,h)},tint:{value:new T.Color(color)}},
      transparent:true,depthWrite:false,depthTest:false,
      blending:kind===3 ? T.NormalBlending : T.AdditiveBlending,vertexShader,fragmentShader
    });
    addPlane(rect,mat,kind===0?2:1);
  }
  map.lights.forEach(({x,y,color,r,power},i)=>effect({x:x-r,y:y-r,w:2*r,h:2*r,power},0,color,i*1.37));
  const particles=[];
  map.effects.forEach((e,i)=>{
    const kind = ['','water','falls','mist'].indexOf(e.kind);
    if (kind>0) return effect(e,kind,kind===1?'#72bddb':'#b6daec',i*4);
    const leaf=e.kind==='leaves', rain=e.kind==='rain';
    const count=Math.ceil(e.power*(rain?120:leaf?14:38));
    const mat=new T.MeshBasicMaterial({transparent:true,depthTest:false,depthWrite:false,
      color:leaf?'#d67248':rain?'#bcd3eb':'#ffe28b',opacity:e.power*(rain?.36:.85)});
    for(let j=0;j<count;j++){
      const obj=addPlane({x:e.x,y:e.y,w:leaf?8:rain?1:3,h:leaf?4:rain?16:3},mat,9000);
      particles.push({e,obj,leaf,rain,k:j*5.179+i*.347});
    }
  });
  return t=>{
    time.value=t;
    for(const {obj,e,k,leaf,rain} of particles){
      const phase=(t*(leaf?.115:rain?1.22:.073)+k)%1;
      const wind=leaf?Math.sin(phase*13+k)*25-phase*85:rain?-80*phase:Math.cos(t*.47+k)*16;
      const u=(k*3.71+wind/e.w+100)%1;
      obj.position.set(e.x+u*e.w,-e.y-e.h*phase,0);
      obj.scale.x=leaf?7*Math.abs(Math.cos(t*2+k))+2:rain?1:1.3+Math.sin(t*2+k)*1.3;
      obj.rotation.z=rain?-.13:leaf?Math.sin(phase*21):.8;
      obj.visible=phase>.03 && phase<.96;
    }
  };
}
