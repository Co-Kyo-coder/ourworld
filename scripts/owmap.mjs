import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { MAX_MAP_BYTES, canWalk, mapImages, mapSource, unpackMap } from '../shared/owmap.js';
import { preview } from '../shared/map-preview.js';
import { packageFolder } from '../shared/map-folder.js';
import { mapTracks } from '../shared/music.js';
import { MAIN,buildLayout,translate } from '../shared/stitch.js';

const usage = [
  'OurWorld 地图工具 v1',
  '  node scripts/owmap.mjs init <新目录>     从三维车站样板开始',
  '  node scripts/owmap.mjs validate <地图目录或 .owmap 文件> [--3d]',
  '  node scripts/owmap.mjs preview <地图目录或 .owmap 文件> <预览.html>',
  '  node scripts/owmap.mjs pack <地图目录> <新文件.owmap> [--3d]',
  '  node scripts/owmap.mjs unpack <文件.owmap> <新目录>',
  '  三维交付请加 --3d，检查地图主体和自定义比赛大屏的体积，再用 preview 从侧面核对。',
].join('\n');

const local=path=>new URL(path,import.meta.url);
async function viewer(){
  const file=local('./creator-view.js');
  if(existsSync(file))return readFile(file,'utf8');
  // Source checkout or server installation. The standalone kit always
  // includes the bundled file above and needs no dependencies.
  return (await import('../server/creator-kit.js')).creatorViewer();
}

// Authoring heuristic only. A ground slab, billboard or a small prop beside
// one full-scene card should not pass as the primary model.
function modelStats(objects=[],ground=false){
  let solids=0,planes=0,area=0,card=0;
  for(const {kind,size:[w,h,d],at,pitch=0,roll=0,src} of objects){
    if(kind==='gameFrame')continue;
    if(kind==='plane')planes++;
    if(ground&&!pitch&&!roll&&(at[1]+h/2<=.05||h<=.3&&at[1]<=.15))continue;
    const thin=kind==='plane'||Math.min(w,h,d)<.05||Math.min(w,h,d)<.025*Math.max(w,h,d);
    if(thin){
      if(src&&Math.abs(Math.cos(pitch))>.5)card=Math.max(card,w*h);
      continue;
    }
    area+=Math.max(w,d)*h;
    solids++;
  }
  // Scenes with detailed geometry can legitimately have a very large
  // illustrated sky behind the models (e.g. NightMill).
  return {solids,planes,dominantCard:solids<5&&card>area*4};
}
function inspectModels(root){
  const warnings=[];
  for(const {map,id} of [{map:root,id:MAIN},...root.stitches??[]]){
    const name=id+' · '+map.name;
    const {scene,relief,gameFrame}=map;
    if(!scene&&!relief)warnings.push(name+' 使用固定视角分层 PNG。新建三维地图可从 examples/station/ 开始。');
    else if(scene){
      const {objects,sites=[],parts=[]}=scene;
      const {solids,planes,dominantCard}=modelStats(objects,true);
      console.log(name+' · 3D · '+solids+' 个实体部件 · '+planes+' 张平面 · '+sites.length+' 栋楼 · '+parts.length+' 个内置部件');
      if(!sites.length&&!parts.length){
        if(!solids)warnings.push(name+' 未找到立体主体。请用 box、roof、cylinder 或内置部件搭出建筑和道具，检查侧面与背面。');
        else if(dominantCard)warnings.push(name+' 的竖直贴图远大于实体。请在预览中勾选「只看体块」，检查是否用大幅贴图代替了建筑。');
      }
    }else console.log(name+' · 旧版三维 relief');
    const frame=scene?.objects?.find(o=>o.kind==='gameFrame')??gameFrame;
    if(frame?.objects){
      const {solids,dominantCard}=modelStats(frame.objects);
      if(!solids||dominantCard)
        warnings.push(name+' 的 gameFrame.objects 缺少立体机身。请搭出机身和背板，或省略 objects 使用公共模型。');
    }
  }
  return warnings;
}

async function readBytes(file, maxSize) {
  const info = await stat(file);
  if (!info.isFile() || info.size > maxSize) throw new Error(file + ' 不是文件或超出大小上限');
  return readFile(file);
}

// Sampling the reachable floor catches errors such as a separate island or
// a shifted gallery. Thin paths can miss this grid, so report warnings only.
function auditRoutes(map) {
  if (!map.points.length) return;
  const step = Math.max(3, Math.ceil(Math.max(map.width, map.height) / 256));
  const cols = Math.ceil(map.width / step) + 1;
  const cells = new Uint8Array(cols * (Math.ceil(map.height / step) + 1));
  const paths = [map.spawn], missing = new Set(map.points);
  for (let i = 0; i < paths.length && missing.size; i++) {
    const {x, y} = paths[i];
    for (const p of missing) if (Math.hypot(p.x - x, p.y - y) <= p.r) missing.delete(p);
    for (const [dx,dy] of [[0,step], [0,-step], [step,0], [-step,0]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || nx > map.width || ny < 0 || ny > map.height) continue;
      const index = Math.floor(ny / step) * cols + Math.floor(nx / step);
      if (cells[index]) continue;
      cells[index] = 1;
      if (canWalk(map, nx, ny)) paths.push({x:nx, y:ny});
    }
  }
  for (const p of missing) console.warn('提示：按 ' + step + ' 像素采样未找到通往「' + p.label + '」的路径，请在预览中实测。');
}

async function run(args) {
  const strict=args.includes('--3d');
  const [command,source,destination,...extra]=args.filter(arg=>arg!=='--3d');
  if (command === '--help' || command === '-h') return console.log(usage);
  if(strict&&!['validate','pack'].includes(command))throw Error(usage);
  if(command==='init'&&source&&!destination){
    const sample=['../examples/station/','../public/examples/station/','../dist/examples/station/'].map(local).find(existsSync);
    if(!sample)throw Error('缺少 examples/station/ 样板，请重新解压完整开发包。');
    const {files}=unpackMap(await packageFolder(sample));
    await extract(files,source,await readFile(new URL('map.json',sample),'utf8'));
    console.log('三维车站样板已就绪。修改 map.json 后用 preview 查看侧面，用 validate --3d 检查。');
    return;
  }
  if (!['pack', 'validate', 'unpack','preview'].includes(command) || !source || extra.length ||
      (command === 'validate' ? destination : !destination)) throw new Error(usage);
  if (command === 'pack' && !destination.endsWith('.owmap')) throw new Error('输出文件名需以 .owmap 结尾');
  if (command === 'preview' && !destination.endsWith('.html')) throw new Error('预览文件需以 .html 结尾');
  const input = resolve(source);
  const folder = (await stat(input)).isDirectory();
  if (folder && command === 'unpack' || !folder && command === 'pack') throw new Error(usage);
  const bytes = folder ? await packageFolder(input) : await readBytes(input, MAX_MAP_BYTES);
  const { map, files } = unpackMap(bytes);
  const warnings=inspectModels(map);
  for(const warning of warnings)console.warn('建模提示 · '+warning);
  if(strict&&warnings.length)throw Error('三维检查未通过。若明确制作平面地图，普通校验和打包仍然可用。');
  const layout=buildLayout(map);
  let count=layout?0:map.points.length;
  if(!layout)auditRoutes(map);
  for(const floor of layout?.values()??[]){
    const points=floor.parts.flatMap(s=>s.map.points.map(p=>translate(s,p)));
    count+=points.length;
    auditRoutes({...floor,spawn:floor.id===MAIN?map.spawn:floor.gates[0],points:[...points,...floor.gates]});
  }
  const base=layout?.get(MAIN)??map;
  console.log('校验通过 · ' + map.name + ' · ' + base.width + '×' + base.height + ' · ' + count +
    ' 个交互点 · ' + mapImages(map).length + ' 张图片 · ' + mapTracks(files).length + ' 首 BGM · ' + (bytes.length / 1048576).toFixed(2) + ' MiB');
  if (command === 'preview') {
    const spatial=map.scene||map.relief||map.stitches?.some(s=>s.map.scene||s.map.relief);
    const script=spatial?await viewer():'';
    await writeFile(destination,preview(map,files,warnings,script),{flag:'wx'});
    console.log('已写入 '+resolve(destination));
  }
  if (command === 'pack') {
    await writeFile(destination, bytes, {flag:'wx'});
    console.log('已写入 ' + resolve(destination));
  }
  if (command === 'unpack')await extract(files,destination);
}

async function extract(files,destination,sourceJson){
  const root = resolve(destination);
  await mkdir(root);
  for (const [name, file] of Object.entries(files)) {
    const out = join(root, name);
    await mkdir(dirname(out), {recursive:true});
    const data = name === 'map.json' ? sourceJson??mapSource(JSON.parse(new TextDecoder().decode(file))) : file;
    await writeFile(out, data, {flag:'wx'});
  }
  console.log('已解包到 ' + root);
}

run(process.argv.slice(2)).catch(error => {
  console.error(error.code === 'EEXIST' ? '目标已存在，请选择新名称。' : error.message);
  process.exitCode = 1;
});
