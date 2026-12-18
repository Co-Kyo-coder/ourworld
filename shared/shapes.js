// Scene geometry is data. The client, server and standalone kit use the same
// allowlist and the same package-local PNG path policy as the flat layers.
import {validateMotions,validateObjectMotion} from './animations.js';
const fields = new Set(['kind','at','size','yaw','pitch','roll','color','src','repeat','glow','float','motion','animations']);
const frameFields=new Set(['kind','at','size','yaw','pitch','roll','motion','animations','float','objects']);
const kinds = new Set(['box','plane','cylinder','roof']);
const within = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;

function tuple(v, length, min, max) {
  if (!Array.isArray(v) || v.length !== length) return false;
  for (const n of v) if (!within(n,min,max)) return false;
  return true;
}

// A match screen is one rigid prop. Its optional local housing uses only
// static primitives, so nested screens and independent moving parts are invalid.
export function objectParts(objects=[]){
  return objects.flatMap(o=>o.kind==='gameFrame'?o.objects??[]:[o]);
}

export function objectImages(objects = []) {
  return [...new Set(objectParts(objects).map(o => o.src).filter(Boolean))];
}

export function validateFrameObjects(objects,imagePath){
  if(!Array.isArray(objects)||!objects.length||objects.length>96)throw Error('gameFrame 须包含 1 到 96 个物件');
  validateObjects(objects,imagePath,undefined,true);
  if(objects.some(o=>o.animations||o.float))throw Error('gameFrame 仅支持静态物件');
  if(objects.some(o=>o.at.some(n=>Math.abs(n)>12)||o.size.some(n=>n>24)))
    throw Error('gameFrame 的中心坐标不能超过 ±12，尺寸不能超过 24');
}

export function validateObjects(objects = [], imagePath, motions, housing=false) {
  const ids=validateMotions(motions);
  if (!Array.isArray(objects) || objects.length > 384) throw Error('scene.objects 最多 384 个物件');
  let screen=false;
  for (const [i,o] of objects.entries()) {
    const path = 'scene.objects[' + i + ']';
    const frame=!housing&&o?.kind==='gameFrame';
    const allowed=frame?frameFields:fields;
    if (!o || typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some(k => !allowed.has(k)))
      throw Error(path + ' 必须是物件，不能包含未知字段');
    if(frame){
      if(screen)throw Error('一个场景只能放置一个比赛大屏');
      screen=true;
      if(o.objects!==undefined)validateFrameObjects(o.objects,imagePath);
    }else if (!kinds.has(o.kind)) throw Error(path + ' 的 kind 无效');
    if (!tuple(o.at,3,-128,128)) throw Error(path + ' 的 at 须为三维中心坐标，每轴在 ±128 内');
    if (!tuple(o.size,frame||o.kind === 'plane' ? 2 : 3,.01,128))
      throw Error(path + ' 的 size 须为 [宽,高,深]，plane 和 gameFrame 为 [宽,高]，各值在 0.01–128 内');
    for (const key of ['yaw','pitch','roll']) {
      if (o[key] !== undefined && !within(o[key],-6.29,6.29)) throw Error(path + '.' + key + ' 须在 ±6.29 弧度内');
    }
    if (o.color !== undefined && (typeof o.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(o.color)))
      throw Error(path + ' 的 color 须为 #rrggbb');
    if (o.glow !== undefined && typeof o.glow !== 'boolean') throw Error(path + ' 的 glow 须为布尔值');
    validateObjectMotion(o,path,ids);
    if (o.src !== undefined && !imagePath(o.src)) throw Error(path + ' 的 src 须为包内 PNG 相对路径');
    if (o.repeat !== undefined && (!o.src || !tuple(o.repeat,2,.125,128)))
      throw Error(path + ' 的 repeat 需要 src 和 [横向次数,纵向次数]，各值在 0.125–128 内');
  }
  if (objectImages(objects).length > 16) throw Error('scene.objects 最多引用 16 张不同的 PNG');
}
