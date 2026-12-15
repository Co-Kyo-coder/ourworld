// Coordinates shared by navigation, rendering and creator checks. The two
// axes use different units because v1 routes were authored in projection.
export const X = x => (x-800)/80;
export const Z = y => (y-620)/52;
const ramp=t=>Math.min(1,Math.max(0,t));
// Slopes describe the walking surface, independently from the visible meshes.
// A rectangle includes its leading edges so adjacent ramps never double up.
export function elevation(slopes=[]){
  return (x,y)=>{
    let result=0;
    for(const s of slopes){
      const a=s.area;
      if(a&&(x<a[0]||y<a[1]||x>=a[2]||y>=a[3]))continue;
      const t=ramp(((s.axis==='x'?x:y)-s.from)/(s.to-s.from));
      result+=s.rise*(s.arch?Math.sin(Math.PI*t):t);
    }
    return result;
  };
}
export function heightAt(x,y){
  if(y<478 && x<760 && (y<=335 || x>=515))
    return 2.3*ramp((478-y)/192)+1.15*ramp((260-y)/75);
  if(x>=1240 && y<560)return .73*Math.sin(Math.PI*ramp((x-1240)/400));
  if(x>1130 && y>680)return -.54*ramp((x-1180)/118);
  if(x<700 && y>800)return -.82*ramp((y-800)/120);
  return 0;
}
export const studioHeight=(x,y)=>-.6*ramp((y-805)/96);
export function streetHeight(x,y){
  if(y<464)return 1.5*ramp((464-y)/156);
  return -.6*ramp((y-776)/104);
}
