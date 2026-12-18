// Animation descriptions are data only. The CLI and server use the same limits.
const range=(min,max)=>v=>Number.isFinite(v)&&v>=min&&v<=max;
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(range(-128,128));
const axis=v=>['x','y','z'].includes(v);
const speed=range(.01,32), phase=range(-128,128), amplitude=range(0,8);
const signedSpeed=v=>Number.isFinite(v)&&speed(Math.abs(v));
const face=v=>typeof v==='boolean';
const hinges={axis,pivot:vector,speed,phase,angle:range(-6.29,6.29)};
const schemas={
  float:{rise:amplitude,drift:amplitude,sway:amplitude,speed:range(.01,12),phase},
  orbit:{radius:range(.01,128),radiusZ:range(.01,128),speed:signedSpeed,phase,face},
  path:{points:v=>Array.isArray(v)&&v.length>=2&&v.length<=32&&v.every(vector),
    duration:range(.1,3600),mode:v=>['loop','pingpong'].includes(v),phase,face},
  rotate:{axis,pivot:vector,speed:signedSpeed,phase},
  flap:hinges,
  sway:hinges,
  pulse:{amount:range(0,.95),brightness:range(0,1),speed,phase,pivot:vector}
};
const required={float:['rise'],orbit:['radius'],path:['points','duration'],rotate:[],
  flap:['angle'],sway:['angle'],pulse:['amount']};

function check(ok,path){
  if(!ok)throw Error(path+' 动画参数无效');
}
function record(value){
  return value&&typeof value==='object'&&!Array.isArray(value);
}
function validateStep(step,path,kind,legacy=false){
  check(record(step),path);
  const type=legacy?'float':step.type;
  check(typeof type==='string'&&Object.hasOwn(schemas,type),path+'.type');
  for(const key of required[type])check(Object.hasOwn(step,key),path+'.'+key);
  for(const [key,value] of Object.entries(step)){
    if(!legacy&&key==='type')continue;
    check(Object.hasOwn(schemas[type],key)&&schemas[type][key](value),path+'.'+key.slice(0,40));
  }
  if(type==='float'&&step.sway!==undefined)check(kind==='plane',path+'.sway 仅用于 plane');
  if(type==='path'){
    const {points,mode='loop'}=step;
    check(mode==='pingpong'||points.length>=3,path+'.points 闭环至少需要三个点');
    for(let i=mode==='loop'?0:1;i<points.length;i++){
      check(points[i].some((v,j)=>v!==points.at(i-1)[j]),path+'.points 相邻点不能重复');
    }
  }
}
function validateList(list,path,kind){
  check(Array.isArray(list)&&list.length>=1&&list.length<=8,path+' 需要 1–8 项');
  let faces=0;
  for(const [i,step] of list.entries()){
    validateStep(step,path+'['+i+']',kind);
    if(step.face)check(++faces===1,path+' 最多一个动画控制朝向');
  }
}

export function validateMotions(motions=[]){
  check(Array.isArray(motions)&&motions.length<=64,'scene.motions');
  const ids=new Set();
  for(const [i,m] of motions.entries()){
    const path='scene.motions['+i+']';
    check(record(m)&&Object.keys(m).every(k=>['id','at','animations'].includes(k)),path);
    check(typeof m.id==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(m.id)&&!ids.has(m.id),path+'.id');
    ids.add(m.id);
    check(vector(m.at),path+'.at');
    validateList(m.animations,path+'.animations');
  }
  return ids;
}

export function validateObjectMotion(item,path,ids){
  if(item.motion!==undefined)check(ids.has(item.motion),path+'.motion 未找到对应动画组');
  if(item.animations!==undefined)validateList(item.animations,path+'.animations',item.kind);
  if(item.float!==undefined)validateStep(item.float,path+'.float',item.kind,true);
}
