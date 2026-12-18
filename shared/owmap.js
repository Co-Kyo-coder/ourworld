import { crc32, pngChunks } from './png.js';
import { zipFiles } from './map-archive.js';
import { POINT_KINDS, validateGallerySlot, validateScene, validateSites } from './scene.js';
import { validateObjects, validateFrameObjects, objectImages } from './shapes.js';
import { MAIN,buildLayout } from './stitch.js';
import { isTrack,mapTracks,validateTrack } from './music.js';

// V1 is a small, data-only scene. The client, server and creator CLI all use
// the same geometry and validation. No uploaded code or resource URLs.
export const FIXTURES = {
  board: ['easel'],
  travel: ['ferry', 'helipad', 'station'],
  portal: ['gate', 'ferry', 'helipad', 'station'],
};
export const PUBLIC_TARGET = '@public';
export const BOARD_LABEL = '你画我猜';
export const MAX_MAP_BYTES = 32 * 1024 * 1024;
export const SNAPSHOT_WIDTH=448,SNAPSHOT_HEIGHT=252;
const MAX_JSON = 64 * 1024;
export const MAX_STITCHED_JSON = 512 * 1024;
function checkJsonSize(map,size){
  if(map?.stitches?.length)check(size<=MAX_STITCHED_JSON,'拼接地图 map.json 不能超过 512 KiB');
  else check(size<=MAX_JSON,'map.json 不能超过 64 KiB');
}
const MAX_PIXELS = 4096 ** 2;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const check = (ok, message) => { if (!ok) throw new Error(message); };
const between = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const array = (v, max) => Array.isArray(v) && v.length <= max;
const id = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) && !Object.hasOwn(Object.prototype, v);
const text = (v, max) => typeof v === 'string' && v.trim() && v.length <= max && !/[\x00-\x1F\x7F<>]/.test(v);
const imagePath = v => typeof v === 'string' && v.length <= 128 &&
  /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.png$/.test(v) &&
  !/(^|\/)(con|prn|aux|nul|com\d|lpt\d)(\/|\.)/i.test(v);
const particleCounts = { rain: 120, leaves: 14, fireflies: 38 };

function fields(obj, allowed, path) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj), path + ' 必须是对象');
  const keys = allowed.split(' ');
  for (const k of Object.keys(obj)) check(keys.includes(k), path + ' 包含未知字段 ' + k.slice(0, 40));
}

// Even–odd containment with explicit treatment of the boundary. Walkable
// polygons include their edges and blocking polygons remove theirs.
function inside(polygon, x, y) {
  // Sub-pixel interpolation along a diagonal boundary can round to either
  // side. Even at the largest map size this is below 1e-8 screen pixels.
  const epsilon = 1e-8;
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j], b = polygon[i];
    if (y < Math.min(a[1],b[1]) - epsilon || y > Math.max(a[1],b[1]) + epsilon) continue;
    const cross = (x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0]);
    if (Math.abs(cross) <= epsilon * Math.max(Math.abs(a[0]-b[0]), Math.abs(a[1]-b[1])) &&
        x >= Math.min(a[0], b[0]) - epsilon && x <= Math.max(a[0], b[0]) + epsilon) return true;
    if ((a[1] > y) !== (b[1] > y) && (cross < 0) === (b[1] > a[1])) hit = !hit;
  }
  return hit;
}

export function canWalk(map, x, y) {
  return between(x, 0, map.width) && between(y, 0, map.height) &&
    map.walk.some(poly => inside(poly, x, y)) && !map.blocks?.some(poly => inside(poly, x, y));
}

export function validateMap(data) {
  fields(data, 'version name description author width height background spawn scale walk blocks layers lights effects residents points relief scene arrival stitches gameFrame', 'map.json');
  const m = { scale: 1, blocks: [], layers: [], lights: [], effects: [], residents: [], ...data };
  check(m.version === 1, '地图 version 必须为 1');
  if(m.gameFrame!==undefined){
    fields(m.gameFrame,'x y yaw scale objects','gameFrame');
    const {x,y,yaw=0,scale=1,objects}=m.gameFrame;
    check(x===undefined&&y===undefined||between(x,0,m.width)&&between(y,0,m.height),'gameFrame 位置超出地图');
    check(between(yaw,-6.29,6.29)&&between(scale,.25,2),'gameFrame 转角或缩放无效');
    if(objects!==undefined)validateFrameObjects(objects,imagePath);
  }
  if(m.scene!==undefined){
    check(m.relief===undefined,'scene 和旧版 relief 不能同时声明');
    validateScene(m.scene);
    validateObjects(m.scene.objects,imagePath,m.scene.motions);
    check(!m.gameFrame||!m.scene.objects?.some(o=>o.kind==='gameFrame'),'请只用一种方式放置比赛大屏');
  }
  if(m.relief!==undefined) {
    const r=m.relief;
    fields(r,'layout sites','relief');
    if(r.layout==='lamplight'){
      check(m.width===4000 && m.height===1040 && array(r.sites,0),
        '雾灯镇立体长街使用 4000 × 1040 的路径坐标和固定街屋，sites 需为空数组');
    }else check(['terrace','atelier'].includes(r.layout) && m.width===1672 && m.height===941,
      '立体场景使用 terrace、atelier 或 lamplight 地形，山城与画室的路径坐标为 1672 × 941');
    validateSites(r.sites);
  }
  check(text(m.name, 40), 'name 须为 1–40 个字符');
  check(m.author === undefined || text(m.author, 32), 'author 须为 1–32 个字符');
  check(m.description === undefined || text(m.description, 200), 'description 须为 1–200 个字符');
  check([m.width, m.height].every(n => Number.isInteger(n) && between(n, 128, 4096)), 'width 和 height 须为 128–4096 的整数');
  check(between(m.scale, 0.25, 4), 'scale 须在 0.25–4 之间');
  check(imagePath(m.background), 'background 必须是地图内的 PNG 相对路径');
  const position = p => between(p.x, 0, m.width) && between(p.y, 0, m.height);
  const rect = p => position(p) && between(p.w, 1, m.width - p.x) && between(p.h, 1, m.height - p.y);
  const radius = r => between(r, 1, Math.max(m.width, m.height));
  check(array(m.walk, 128) && m.walk.length && array(m.blocks, 128 - m.walk.length), '至少需要一片 walk，walk 和 blocks 合计最多 128 片');
  let vertices = 0;
  for (const key of ['walk', 'blocks']) {
    for (const [i, polygon] of m[key].entries()) {
      const path = key + '[' + i + ']';
      check(array(polygon, 1024 - vertices) && polygon.length >= 3, path + ' 至少需要 3 个顶点，全图最多 1024 个顶点');
      vertices += polygon.length;
      let doubleArea = 0;
      for (const [j, p] of polygon.entries()) {
        check(array(p, 2) && between(p[0], 0, m.width) && between(p[1], 0, m.height), path + ' 的顶点 ' + j + ' 须为图内 [x,y]');
        if (j) doubleArea += polygon[j-1][0]*p[1] - p[0]*polygon[j-1][1];
      }
      const end = polygon.at(-1);
      doubleArea += end[0]*polygon[0][1] - end[1]*polygon[0][0];
      check(Math.abs(doubleArea) >= 1, path + ' 面积太小或顶点交叉');
    }
  }
  fields(m.spawn, 'x y', 'spawn');
  check(canWalk(m, m.spawn.x, m.spawn.y), '出生点 spawn 必须位于可行走区域');

  check(array(m.layers, 48), 'layers 最多 48 层');
  for (const [i, p] of m.layers.entries()) {
    const path = 'layers[' + i + ']';
    fields(p, 'src x y w h frontY opacity clip', path);
    check(imagePath(p.src) && rect(p), path + ' 需要 PNG 相对路径和图内矩形');
    check(p.frontY === undefined || between(p.frontY, 0, m.height), path + ' 的 frontY 超出地图');
    check(p.opacity === undefined || between(p.opacity, 0, 1), path + ' 的 opacity 超出 0–1');
    if (p.clip !== undefined) {
      check(array(p.clip, 64) && p.clip.length >= 3 && p.clip.every(v => array(v,2) &&
        between(v[0],p.x,p.x+p.w) && between(v[1],p.y,p.y+p.h)),
        path + ' 的 clip 需为图层内 3–64 个地图坐标点');
    }
  }
  check(array(m.lights, 64), 'lights 最多 64 盏');
  for (const [i, p] of m.lights.entries()) {
    const path = 'lights[' + i + ']';
    fields(p, 'x y r color power', path);
    check(position(p) && radius(p.r) && typeof p.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(p.color) &&
      between(p.power, 0, 1), path + ' 需要图内位置、半径、#rrggbb 颜色和 0–1 强度');
  }
  check(array(m.effects, 32), 'effects 最多 32 项');
  let particles = 0;
  for (const [i, p] of m.effects.entries()) {
    const path = 'effects[' + i + ']';
    fields(p, 'kind x y w h power', path);
    check(['water', 'falls', 'mist', 'leaves', 'fireflies', 'rain'].includes(p.kind) && rect(p) &&
      between(p.power, 0, 1), path + ' 需要支持的特效类型、图内矩形和 0–1 强度');
    particles += Math.ceil((particleCounts[p.kind] ?? 0) * p.power);
    check(particles <= 360, '粒子总数超过 360，请调低雨、落叶或萤火虫的 power');
  }
  check(array(m.residents, 10), 'residents 最多 10 人');
  for (const [i, p] of m.residents.entries()) {
    const path = 'residents[' + i + ']';
    fields(p, 'name style x y dir', path);
    check(text(p.name, 24) && position(p) && Number.isInteger(p.style) && between(p.style, 0, 5) &&
      ['up', 'down', 'left', 'right', 'up-left', 'up-right', 'down-left', 'down-right'].includes(p.dir),
      path + ' 需要名称、图内位置、0–5 的整数外观和八向朝向');
  }
  check(array(m.points, 32), 'points 必须是数组，最多 32 项');
  const ids = new Set();
  let displayPixels = 0;
  for (const [i, p] of m.points.entries()) {
    const path = 'points[' + i + ']';
    fields(p, 'id label kind x y r target arrival display fixture slot', path);
    check(id(p.id) && !ids.has(p.id), path + ' 的 id 不合法或重复');
    ids.add(p.id);
    check(text(p.label, 32), path + ' 的 label 无效');
    check(position(p) && radius(p.r), path + ' 的位置或半径无效');
    check(POINT_KINDS.includes(p.kind), path + ' 的 kind 无效');
    if (p.fixture !== undefined) {
      check(FIXTURES[p.kind]?.includes(p.fixture) && p.display === undefined,
        path + ' 的入口外观 fixture 与交互类型或 display 不兼容');
    }
    if (p.kind === 'portal') {
      check((p.target === PUBLIC_TARGET || id(p.target)) && (p.arrival === undefined || id(p.arrival)), path + ' 需要目标房间 target 和可选入口 arrival');
    } else check(p.target === undefined && p.arrival === undefined, path + ' 只有 portal 可以指定 target 与 arrival');
    if (p.slot !== undefined) {
      check(p.kind==='gallery' && m.scene, path + ' 只有立体场景的 gallery 可以指定 slot');
      validateGallerySlot(p.slot,path+'.slot');
    }
    if (p.display !== undefined) {
      fields(p.display, 'x y w h', path + '.display');
      check(['gallery', 'board'].includes(p.kind) && rect(p.display), path + ' 只有画板和画框可以指定图内 display');
      displayPixels += Math.ceil(p.display.w) * Math.ceil(p.display.h);
      check(displayPixels <= 2048 ** 2, 'display 总计不能超过 4,194,304 像素');
    }
  }
  if(m.arrival!==undefined)check(ids.has(m.arrival),'arrival 必须指向本地图的交互点');
  if(m.stitches!==undefined){
    check(array(m.stitches,8),'stitches 最多 8 个拼接场景');
    const names=new Set([MAIN]), floors=new Set([MAIN]);
    m.stitches=m.stitches.map((s,i)=>{
      const path='stitches['+i+']';
      fields(s,'id from map x y stairs',path);
      const {from=MAIN}=s;
      check(id(s.id)&&!names.has(s.id)&&floors.has(from),path+' 需要唯一 id 和已定义的来源楼层');
      names.add(s.id);
      check([s.x,s.y].every(n=>Number.isInteger(n)&&between(n,0,4096)),path+' 偏移量无效');
      if(s.stairs!==undefined){
        fields(s.stairs,'x y w h',path+'.stairs');
        const {x,y,w,h}=s.stairs;
        check(between(w,8,512)&&between(h,8,512)&&between(x,s.x,4096-w)&&between(y,s.y,4096-h),
          path+' 楼梯区域无效');
        floors.add(s.id);
      }
      check(s.map&&s.map.stitches===undefined,path+' 需要包内场景 map，不能嵌套拼接');
      const child=validateMap(s.map);
      check(child.width+s.x<=4096&&child.height+s.y<=4096,path+' 拼接超出 4096 × 4096');
      return {...s,map:child};
    });
    const depth=p=>!!(p.map.scene||p.map.relief);
    for(const floor of buildLayout(m)?.values()??[]){
      check(floor.parts.length<=4,'同一楼层最多附加 3 个场景');
      check(floor.parts.every(p=>depth(p)===depth(floor.parts[0])),'同一楼层须全部使用平面或立体场景');
      for(const {x,y} of floor.gates){
        check(canWalk(floor,x,y),'楼梯中心需要位于两层的可行走区域');
      }
      if(floor.id===MAIN)check(canWalk(floor,m.spawn.x,m.spawn.y),'拼接后出生点必须可行走');
    }
  }
  // validateObjects has already resolved each object's motion in this scene.
  const hasGroup=id=>m.scene.objects?.some(o=>o.motion===id);
  for(const light of m.scene?.lights??[]){
    if(light.motion)check(hasGroup(light.motion),'lights.motion 必须引用本场景中有物件的动画组');
  }
  const attached=new Set();
  for(const marker of m.scene?.markers??[]){
    if(marker.point)check(ids.has(marker.point),'markers.point 必须指向本地图的交互点');
    if(!marker.motion)continue;
    const point=m.points.find(p=>p.id===marker.point);
    check(point&&!point.fixture&&!point.display&&!point.slot,'markers.motion 需要用 point 绑定场景物件，不能与预制入口或画面共用');
    check(!attached.has(point.id),'每个交互点只能绑定一次 markers.motion');
    check(hasGroup(marker.motion),'markers.motion 必须引用本场景中有物件的动画组');
    attached.add(point.id);
  }
  if(m.stitches?.length)checkJsonSize(null,encoder.encode(JSON.stringify({...data,stitches:undefined})).length);
  checkJsonSize(m,encoder.encode(JSON.stringify(data)).length);
  // All boards open the same table, including boards in user-authored maps.
  m.points=m.points.map(p=>p.kind==='board' && p.label!==BOARD_LABEL ? {...p,label:BOARD_LABEL} : p);
  return m;
}

export function mapImages(map) {
  return [...new Set([map.background, ...(map.layers || []).map(layer => layer.src), ...objectImages(map.scene?.objects),...objectImages(map.gameFrame?.objects),
    ...(map.stitches??[]).flatMap(s=>mapImages(s.map))])];
}

// Keep the editable form within the same budget as the CLI's source reader.
// A few hundred small props can more than double in size with indentation.
export function mapSource(map) {
  const pretty=JSON.stringify(map,null,2)+'\n';
  return encoder.encode(pretty).length<=(map.stitches?.length?MAX_STITCHED_JSON:MAX_JSON) ? pretty : JSON.stringify(map);
}

function pngPixels(bytes, name) {
  const error = name + ' 不是有效的非交错静态 PNG';
  let pixels = 0, chunks = 0, dataSize = 0, palette = false;
  for (const {type,size,view} of pngChunks(bytes,name)) {
    check(++chunks <= 8192, error);
    if (type === 'IHDR') {
      const width = view.getUint32(16), height = view.getUint32(20);
      check(between(width, 1, 4096) && between(height, 1, 4096), name + ' 宽高不得超过 4096');
      pixels = width * height;
      const bits = bytes[24], color = bytes[25];
      check([0,2,3,4,6].includes(color) && (bits === 8 || ([0,3].includes(color) && [1,2,4].includes(bits))) &&
        !bytes[26] && !bytes[27] && !bytes[28], error + '，建议导出为 8 位 RGB 或 RGBA');
    } else if (type === 'PLTE') {
      check(!palette && !dataSize && size >= 3 && size <= 768 && size % 3 === 0, error);
      palette = true;
    } else if (type === 'IDAT') {
      dataSize += size;
    } else if (type === 'IEND') {
      check(dataSize >= 6 && (bytes[25] !== 3 || palette), error);
      return pixels;
    } else check(/^[a-z]/.test(type), error);
  }
  throw new Error(error);
}

function checkAssets(map, files) {
  let pixels = 0, size = 0;
  const names = mapImages(map);
  check(names.length<=65,'地图包最多 65 张不同的 PNG');
  check(new Set(names.map(name => name.toLowerCase())).size === names.length, 'PNG 路径不能仅有大小写差异');
  for (const name of names) {
    const bytes = files[name];
    check(bytes instanceof Uint8Array, '缺少地图资源 ' + name);
    size += bytes.length;
    check(size <= MAX_MAP_BYTES, '地图资源总大小超过 32 MiB');
    pixels += pngPixels(bytes, name);
    check(pixels <= MAX_PIXELS, '地图 PNG 总像素不能超过 16,777,216');
  }
  const tracks=mapTracks(files);
  check(new Set(tracks.map(name=>name.toLowerCase())).size===tracks.length,'音乐文件名不能仅有大小写差异');
  for(const path of tracks){
    validateTrack(path,files[path]);
    size+=files[path].length;
    check(size<=MAX_MAP_BYTES,'地图资源总大小超过 32 MiB');
  }
  return [...names,...tracks];
}

// PNG is already compressed. Keep the envelope STORE-only so accepting a
// package never allocates an untrusted expansion or inflates on the server.
export function packMap(data, files) {
  const map = validateMap(data);
  const assets=checkAssets(map,files);
  const json = encoder.encode(JSON.stringify({...data,points:map.points}));
  checkJsonSize(map,json.length);
  const entries = { 'map.json': json };
  for (const name of assets) entries[name] = files[name];
  const bytes = zipFiles(entries);
  check(bytes.length <= MAX_MAP_BYTES, '地图包超过 32 MiB');
  return bytes;
}

// Read only the simple ZIP profile emitted above, with matching central
// and local names, sizes, offsets and CRCs. No extraction to the filesystem.
function readArchive(bytes) {
  const error = '无效的 .owmap，请使用地图工具重新打包';
  check(bytes instanceof Uint8Array && bytes.length >= 22, error);
  check(bytes.length <= MAX_MAP_BYTES, '地图包超过 32 MiB');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = pos => view.getUint16(pos, true), u32 = pos => view.getUint32(pos, true);
  const end = bytes.length - 22, count = u16(end+10), dir = u32(end+16);
  check(u32(end) === 0x06054b50 && !u32(end+4) && !u16(end+20) && count === u16(end+8) &&
    count>=2 && dir + u32(end+12) === end, error);
  const files = Object.create(null);
  let local = 0, central = dir;
  for (let i = 0; i < count; i++) {
    check(local+30 <= dir && central+46 <= end && u32(local) === 0x04034b50 && u32(central) === 0x02014b50, error);
    // Flags and compression method together. Only the UTF-8 name flag may be set.
    const flags=u32(local+6);
    check((flags===0||flags===0x800)&&flags===u32(central+8), '地图包仅支持无压缩 ZIP STORE，请用地图工具打包');
    const length = u16(local+26), size = u32(local+18), crc = u32(local+14);
    const start = local+30+length;
    check(between(length, 1, 255) && start+size <= dir && central+46+length <= end &&
      !u16(local+28) && !u32(central+30) && !u16(central+34) && u32(central+42) === local &&
      length === u16(central+28) && size === u32(local+22) && size === u32(central+20) &&
      size === u32(central+24) && crc === u32(central+16), error);
    const name = decoder.decode(bytes.subarray(local+30, start));
    check((name === 'map.json' || imagePath(name) || isTrack(name)) && !files[name] &&
      name === decoder.decode(bytes.subarray(central+46, central+46+length)), '地图包路径非法或文件名重复');
    check(name !== 'map.json' || size <= MAX_STITCHED_JSON, 'map.json 不能超过 512 KiB');
    const file = bytes.subarray(start, start+size);
    check(crc32(file) === crc, name + ' 文件校验失败');
    files[name] = file;
    local = start+size;
    central += 46+length;
  }
  check(files['map.json'] && local === dir && central === end, error);
  return files;
}

// Older packages can keep their original files. Remove deprecated interactions
// and their references only in the freshly decoded JSON.
const retiredKinds = new Set(['seat','paint']);
function migratePoints(data) {
  if (!array(data?.points,32)) return;
  const retired = new Set();
  data.points = data.points.filter(p => {
    if (!retiredKinds.has(p?.kind)) {
      if (p?.kind==='portal' && p.target==='@lobby') p.target=PUBLIC_TARGET;
      if (p?.note !== undefined) delete p.note;
      return true;
    }
    if (id(p.id)) retired.add(p.id);
    return false;
  });
  if (retired.has(data.arrival)) delete data.arrival;
  const scene = data.scene;
  if (Array.isArray(scene?.hints)) scene.hints = scene.hints.filter(k => !retiredKinds.has(k));
  if (Array.isArray(scene?.markers)) {
    scene.markers = scene.markers.filter(m => !retiredKinds.has(m?.kind) && !retired.has(m?.point));
  }
}

export function unpackMap(bytes) {
  const files = readArchive(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes);
  let data;
  try { data = JSON.parse(decoder.decode(files['map.json']).replace(/^\uFEFF/, '')); }
  catch { throw new Error('map.json 必须是有效的 UTF-8 JSON'); }
  checkJsonSize(data,files['map.json'].length);
  // Older maps may still name a wardrobe for residents.
  if (data?.scene) delete data.scene.outfit;
  if (Array.isArray(data?.stitches)) for (const part of data.stitches) {
    if (part?.map?.scene) delete part.map.scene.outfit;
  }
  migratePoints(data);
  const map = validateMap(data);
  const assets=checkAssets(map, files);
  check(Object.keys(files).length === assets.length + 1, '地图包中包含未使用的资源');
  return { map, files };
}
