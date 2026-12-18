import * as T from 'three';

// Both world views are opaque. Reserve zero in the colour buffer's otherwise
// unused alpha channel for visible interactive surfaces, keeping RGB intact.
// Normal depth testing and subsequently drawn actors can still hide them.
export function outline(material){
  const additive=material.blending===T.AdditiveBlending;
  material.blending=T.CustomBlending;
  material.blendSrc=additive||material.transparent?T.SrcAlphaFactor:T.OneFactor;
  material.blendDst=additive?T.OneFactor:material.transparent?T.OneMinusSrcAlphaFactor:T.ZeroFactor;
  material.blendSrcAlpha=material.blendDstAlpha=T.ZeroFactor;
  return material;
}

// Render at game resolution. The depth sample is the actual fragment distance,
// so an intervening tree and a distant window blur by different amounts.
export function createLens(renderer,{winter=false,flat=false}={}){
  const gl=renderer.getContext();
  let fence;
  const target=new T.WebGLRenderTarget(1,1);
  if(!flat)target.depthTexture=new T.DepthTexture(1,1);
  const res=new T.Vector2();
  const screen=new T.Scene(), lensCamera=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const mat=new T.ShaderMaterial({
    defines:flat?{FLAT:1}:winter?{WINTER:1}:{},
    uniforms:{colorBuffer:{value:target.texture},zBuffer:{value:target.depthTexture},
      stroke:{value:new T.Vector2()},pulse:{value:0},
      pixel:{value:new T.Vector2()},focus:{value:15},limits:{value:new T.Vector2()},strength:{value:1}},
    depthWrite:false,depthTest:false,
    vertexShader:`varying vec2 st;
      void main(){ st=uv;gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader:`
      uniform sampler2D colorBuffer,zBuffer;
      uniform vec2 pixel,limits,stroke;
      uniform float focus,strength,pulse;
      varying vec2 st;
      // Four bilinear taps measure coverage across a small screen-space cross.
      vec4 coverage(vec2 r){
        vec2 u=vec2(r.x,0.), v=vec2(0.,r.y);
        return 1.-vec4(texture2D(colorBuffer,st+u).a,texture2D(colorBuffer,st-u).a,
                       texture2D(colorBuffer,st+v).a,texture2D(colorBuffer,st-v).a);
      }
      float strongest(vec4 v){
        return max(max(v.x,v.y),max(v.z,v.w));
      }
      float distanceAt(vec2 uv){
        float z=texture2D(zBuffer,uv).r;
        return limits.x*limits.y/(limits.y-z*(limits.y-limits.x));
      }
      void main(){
        vec4 center=texture2D(colorBuffer,st);
        // The game's emissive display writes 0.94 alpha after depth testing.
        if(abs(center.a-.94)<.003){
          gl_FragColor=vec4(center.rgb,1.);
          #include <colorspace_fragment>
          return;
        }
        vec3 orig=center.rgb;
        vec3 col=orig;
        #ifndef FLAT
        float d=distanceAt(st);
        float blur=strength*(smoothstep(.095,.49,(focus-d)/focus)*6.8+
                      smoothstep(.16,.96,(d-focus)/focus)*4.65);
        #ifdef WINTER
          blur=strength*(smoothstep(.088,.36,(focus-d)/focus)*7.5+
                    smoothstep(.13,.74,(d-focus)/focus)*5.);
        #endif
        vec3 glow=vec3(0.);
        float aura=0.;
        vec2 ray=vec2(.885,.465);
        for(int i=0;i<10;i++){
          float radius=sqrt((float(i)+.5)*.1);
          vec2 offset=ray*pixel*radius;
          col+=texture2D(colorBuffer,st+offset*blur).rgb;
          vec4 s=texture2D(colorBuffer,st+offset*10.);
          glow+=s.rgb*smoothstep(.61,1.,max(s.r,s.g))*(1.-radius*.64);
          aura+=(1.-s.a)*(1.-radius);
          ray=mat2(-.737,.676,-.676,-.737)*ray;
        }
        col=mix(orig,col/11.,smoothstep(0.,.85,blur))+glow*.062;
        vec2 uv=st*2.-1.;
        col*=1.0-.28*dot(uv,uv);
        #ifdef WINTER
          float shade=1.-smoothstep(.035,.48,max(col.r,col.g));
          col*=mix(vec3(1.01,1.009,.98),vec3(.71,.84,1.05),shade);
          col+=vec3(.002,.006,.013)*shade;
          col*=1.-.12*dot(uv,uv);
        #endif
        col=col/(.95+col*.105);
        #endif
        // Leave the picture itself legible. A darker outer stroke keeps
        // the warm inner line readable against snow, sky and lanterns.
        float outside=smoothstep(.15,.85,center.a);
        vec4 nearMask=coverage(stroke), farMask=coverage(stroke*1.55);
        float line=strongest(nearMask), rim=strongest(farMask);
        #ifndef FLAT
          // Don't trace the silhouette of a player or tree in front of a sign.
          if(outside>0. && max(line,rim)>.01){
            vec4 taps=line>.5?nearMask:farMask;
            float peak=strongest(taps);
            vec2 dir=peak==taps.x?vec2(1,0):peak==taps.y?vec2(-1,0):
                     peak==taps.z?vec2(0,1):vec2(0,-1);
            float back=distanceAt(st+dir*stroke*(line>.5?1.:1.55));
            outside*=1.-smoothstep(.12,.42,back-d);
          }
          col+=vec3(1.,.44,.06)*aura*outside*(.075+.11*pulse);
        #endif
        col=mix(col,vec3(.115,.036,.009),rim*outside*.72);
        vec3 ink=mix(vec3(1.,.59,.11),vec3(1.,.96,.61),pulse);
        col=mix(col,ink,line*outside);
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`
  });
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),mat);
  screen.add(quad);
  return {
    draw(scene,camera,t,distance=0,overview=false){
      // Do not queue another reflection, shadow and lens pass while the
      // previous view is still being rasterised on a busy graphics device.
      if(fence){
        if(gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED)return;
        gl.deleteSync(fence);
      }
      renderer.getDrawingBufferSize(res);
      const scale=flat?1:Math.min(1,Math.sqrt(1650000/(res.x*res.y)));
      const w=Math.ceil(res.x*scale), h=Math.ceil(res.y*scale);
      target.setSize(w,h);
      mat.uniforms.pixel.value.set(1/w,1/h);
      renderer.getSize(res);
      mat.uniforms.stroke.value.set(Math.max(1.4/w,2.85/res.x),Math.max(1.4/h,2.85/res.y));
      mat.uniforms.pulse.value=.5+.5*Math.sin(t*2.6);
      mat.uniforms.limits.value.set(camera.near,camera.far);
      mat.uniforms.focus.value=distance;
      mat.uniforms.strength.value=overview?0:h/850;
      renderer.setRenderTarget(target);
      renderer.render(scene,camera);
      renderer.setRenderTarget(null);
      renderer.render(screen,lensCamera);
      fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    },
    dispose(){
      if(fence)gl.deleteSync(fence);
      target.dispose();mat.dispose();quad.geometry.dispose();
    }
  };
}
