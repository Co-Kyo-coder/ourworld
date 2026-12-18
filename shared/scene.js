// Scene packages are data. Only the named engine components below can be
// instantiated. JSON from a package is never passed on as material options.
export const PARTS = ['peaks','cliffs','terraces','garden','arch','lanterns','interior','pendants',
  'quay','shopfronts','firs','streetFurniture','towers','skyline'];
export const POINT_KINDS = ['travel','boat','board','gallery','portal'];
const number = (min,max) => v => Number.isFinite(v) && v>=min && v<=max;
const integer = (min,max) => v => Number.isInteger(v) && number(min,max)(v);
const bool = v => typeof v==='boolean';
const color = v => typeof v==='string' && /^#[0-9a-f]{6}$/i.test(v);
const choice = (...values) => v => values.includes(v);
const list = (max,valid) => v => Array.isArray(v)&&v.length<=max&&v.every(item=>valid(item));
const distinct = options => v => list(options.length,choice(...options))(v)&&v.length===new Set(v).size;
const tuple = (...validators) => v => Array.isArray(v)&&v.length===validators.length&&v.every((n,i)=>validators[i](n));
const coord=number(-128,128), xyz=tuple(coord,coord,coord);
const distance=number(4,100), pitch=number(8,65), axis=number(0,4096);
function verify(condition,path){
  if(!condition)throw Error('立体场景 '+path+' 参数无效');
}
function object(data,path,schema,required=[]){
  verify(data && typeof data==='object' && !Array.isArray(data),path);
  for(const key of required)verify(Object.hasOwn(data,key),path+'.'+key);
  for(const [k,v] of Object.entries(data))verify(Object.hasOwn(schema,k)&&schema[k](v),path+'.'+k.slice(0,40));
  return true;
}
export function validateSites(sites,allowShops=false){
  const schema={
    x:number(-48,48),z:number(-48,16),y:number(-3,20),w:number(2.8,9),d:number(2,7),
    floors:integer(1,3),yaw:number(-6.29,6.29),seed:integer(0,65535)
  };
  const required=Object.keys(schema);
  if(allowShops)schema.shop=integer(0,9);
  verify(list(20,item=>object(item,'sites',schema,required))(sites),'sites');
  return true;
}

function transition(v){
  return object(v,'camera.transition',{
    from:axis,to:axis,pitch,distance,lift:number(-4,8),zOffset:number(-10,10)
  },['from','to']) && v.from!==v.to;
}
function camera(v){
  return object(v,'camera',{
    fov:number(18,64),pitch,yaw:number(-44,44),lockYaw:bool,distance,
    centerX:coord,followX:number(0,1),followZ:number(0,1),leadLimit:number(0,32),
    lift:number(-4,8),zOffset:number(-10,10),transition,
    overview:tuple(coord,coord,number(8,180),number(8,240))
  });
}
function environment(v){
  return object(v,'environment',{
    sky:color,fog:color,sun:color,sunAt:xyz,sunTarget:xyz,sunPower:number(0,5),
    ambient:number(0,4),shadowSize:number(4,96),halo:number(0,6),
    fogRange:tuple(number(0,20),number(2,150)),lens:choice('soft','crisp'),
    water:choice('off','cool','teal'),falls:xyz,motes:bool,snow:bool,
    smoke:list(32,xyz),mist:list(48,xyz)
  }) && (!v.falls || v.water==='cool'||v.water==='teal');
}
function slope(v){
  return object(v,'slopes',{
    axis:choice('x','y'),from:axis,to:axis,rise:number(-5,5),arch:bool,
    area:tuple(axis,axis,axis,axis)
  },['axis','from','to','rise']) && v.from!==v.to &&
    (!v.area || v.area[0]<=v.area[2] && v.area[1]<=v.area[3]);
}
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(v);
const power=number(0,48),fixedLight=tuple(coord,coord,coord,power);
function light(v){
  return Array.isArray(v)?fixedLight(v):object(v,'lights',{at:xyz,power,color,motion:id},['at','power']);
}
function marker(v){
  return object(v,'markers',{
    kind:choice(...POINT_KINDS),point:id,anchor:xyz,box:tuple(xyz,xyz),motion:id
  }) && !!v.kind!==!!v.point && !!(v.anchor||v.box) &&
    (!v.box||v.box[0].every((min,i)=>min<v.box[1][i]));
}

export function validateGallerySlot(slot,path){
  const length=number(.01,128),angle=number(-6.29,6.29);
  object(slot,path,{at:xyz,size:tuple(length,length),yaw:angle,pitch:angle,roll:angle},['at','size']);
}

export function validateScene(spec){
  object(spec,'scene',{
    parts:distinct(PARTS),sites:v=>validateSites(v,true),frames:choice('simple','wall','stand','easel'),
    // The package validator checks the object assets against its own PNG path rules.
    objects:Array.isArray,motions:Array.isArray,slopes:list(32,slope),camera,environment,markers:list(32,marker),
    lights:list(64,light),hints:distinct(POINT_KINDS),
    actorScale:number(.5,2)
  });
  verify((spec.slopes??[]).reduce((sum,s)=>sum+Math.abs(s.rise),0)<=16,'slopes');
}
