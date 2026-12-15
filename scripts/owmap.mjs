import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { MAX_MAP_BYTES, canWalk, mapImages, mapSource, packMap, unpackMap, validateMap } from '../shared/owmap.js';

const usage = [
  'OurWorld 地图工具 v1',
  '  node scripts/owmap.mjs validate <地图目录或 .owmap 文件>',
  '  node scripts/owmap.mjs preview <地图目录或 .owmap 文件> <检查图.html>',
  '  node scripts/owmap.mjs pack <地图目录> <新文件.owmap>',
  '  node scripts/owmap.mjs unpack <文件.owmap> <新目录>',
].join('\n');

async function readBytes(file, maxSize) {
  const info = await stat(file);
  if (!info.isFile() || info.size > maxSize) throw new Error(file + ' 不是文件或超出大小上限');
  return readFile(file);
}

async function fromFolder(folder) {
  const root = await realpath(folder);
  async function load(name, limit) {
    const file = await realpath(join(root, name));
    const path = relative(root, file);
    if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) {
      throw new Error('资源路径不能指向地图目录之外');
    }
    return readBytes(file, limit);
  }
  const json = await load('map.json', 65536);
  const map = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  validateMap(map);
  let remaining = MAX_MAP_BYTES;
  const files = {};
  for (const name of mapImages(map)) {
    files[name] = await load(name, remaining);
    remaining -= files[name].length;
  }
  return packMap(map, files);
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

// A self-contained alignment sheet for creators, including those who don't
// have the game server. All markup is fixed; text fields are escaped.
function preview(map, files) {
  const {width:w,height:h}=map;
  const text=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const join=(items,fn)=>items.map(fn).join('\n');
  const images=mapImages(map);
  const polygon=pts=>'<polygon points="'+pts.join(' ')+'"/>';
  const ratio=Math.max(1,w/1200);
  const label=(p,title)=>`<circle cx="${p.x}" cy="${p.y}" r="${5*ratio}"/>
    <text x="${p.x}" y="${p.y-12*ratio}" text-anchor="middle">${text(title)}</text>`;
  return `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8">
    <title>OurWorld · ${text(map.name)}</title>
    <style>
    body{background:#101f2a;color:#f7e2c2;text-align:center;font:15px system-ui;margin:0}
    header{padding:14px;display:flex;flex-wrap:wrap;gap:20px;justify-content:center}
    svg{width:98vw;max-height:88vh;cursor:crosshair}
    text{font:bold ${15*ratio}px system-ui;paint-order:stroke;stroke:#0e1820;stroke-width:${4*ratio};fill:#fff}
    output{min-width:120px;font:16px monospace}
    </style><header><b>${text(map.name)} · ${w} × ${h}</b>
    <label><input type="checkbox" checked data-group="paths"> 通行与障碍</label>
    <label><input type="checkbox" checked data-group="sites"> 互动与展示</label>
    <label><input type="checkbox" data-group="lighting"> 灯光与特效</label>
    <output>移动指针取坐标</output></header>
    <svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
    <defs>${join(images,(name,i)=>`<image id="img${i}" width="1" height="1" preserveAspectRatio="none" href="data:image/png;base64,${Buffer.from(files[name]).toString('base64')}"/>`)}</defs>
    <use href="#img0" transform="scale(${w} ${h})"/>
    ${join(map.layers,(l,i)=>`${l.clip?'<clipPath id="mask'+i+'">'+polygon(l.clip)+'</clipPath>':''}
      <g clip-path="${l.clip?'url(#mask'+i+')':'none'}"><use href="#img${images.indexOf(l.src)}" transform="translate(${l.x} ${l.y}) scale(${l.w} ${l.h})" opacity="${l.opacity??1}"/></g>`)}
    <g id="paths" stroke-width="2">
      <g fill="#56dfae" fill-opacity=".26" stroke="#8dffdb">${join(map.walk,polygon)}</g>
      <g fill="#df4256" fill-opacity=".6" stroke="#ffb9bb">${join(map.blocks,polygon)}</g>
    </g>
    <g id="sites" fill="#ffdf8b">
    ${join(map.points,p=>`<circle cx="${p.x}" cy="${p.y}" r="${p.r}" stroke="#ffdf8b" stroke-dasharray="6 4" stroke-width="2" fill-opacity=".12"/>`)}
    ${join(map.points.filter(p=>p.display),({display:d})=>`<rect x="${d.x}" y="${d.y}" width="${d.w}" height="${d.h}" stroke="#faf4fc" stroke-width="3" fill="none"/>`)}
    ${join(map.points,p=>label(p,p.label))}
    ${label(map.spawn,'出生点')}</g>
    <g id="lighting" style="display:none">
    ${join(map.lights,l=>`<circle cx="${l.x}" cy="${l.y}" r="${l.r}" stroke="${l.color}" fill="${l.color}" fill-opacity=".3"/>`)}
    ${join(map.effects,e=>`<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" stroke="#adcaff" fill="#699bff" fill-opacity=".25"/>${label({x:e.x+e.w/2,y:e.y+e.h/2},e.kind)}`)}
    </g></svg>
    <script>
    const svg=document.querySelector('svg');
    svg.onpointermove=e=>{
      const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
      document.querySelector('output').textContent='['+Math.round(p.x)+', '+Math.round(p.y)+']';
    };
    document.querySelectorAll('input').forEach(b=>b.onchange=()=>{
      document.getElementById(b.dataset.group).style.display=b.checked?'':'none';
    });
    </script></html>`;
}

async function run([command, source, destination, ...extra]) {
  if (command === '--help' || command === '-h') return console.log(usage);
  if (!['pack', 'validate', 'unpack','preview'].includes(command) || !source || extra.length ||
      (command === 'validate' ? destination : !destination)) throw new Error(usage);
  if (command === 'pack' && !destination.endsWith('.owmap')) throw new Error('输出文件名需以 .owmap 结尾');
  if (command === 'preview' && !destination.endsWith('.html')) throw new Error('检查图需以 .html 结尾');
  const input = resolve(source);
  const folder = (await stat(input)).isDirectory();
  if (folder && command === 'unpack' || !folder && command === 'pack') throw new Error(usage);
  const bytes = folder ? await fromFolder(input) : await readBytes(input, MAX_MAP_BYTES);
  const { map, files } = unpackMap(bytes);
  auditRoutes(map);
  console.log('校验通过 · ' + map.name + ' · ' + map.width + '×' + map.height + ' · ' + map.points.length +
    ' 个交互点 · ' + mapImages(map).length + ' 张图片 · ' + (bytes.length / 1048576).toFixed(2) + ' MiB');
  if (command === 'preview') {
    await writeFile(destination,preview(map,files),{flag:'wx'});
    console.log('已写入 '+resolve(destination));
  }
  if (command === 'pack') {
    await writeFile(destination, bytes, {flag:'wx'});
    console.log('已写入 ' + resolve(destination));
  }
  if (command === 'unpack') {
    const root = resolve(destination);
    await mkdir(root);
    for (const [name, file] of Object.entries(files)) {
      // unpackMap permits only map.json and relative paths to PNGs.
      const out = join(root, name);
      await mkdir(dirname(out), {recursive:true});
      const data = name === 'map.json' ? mapSource(JSON.parse(new TextDecoder('utf-8').decode(file))) : file;
      await writeFile(out, data, {flag:'wx'});
    }
    console.log('已解包到 ' + root);
  }
}

run(process.argv.slice(2)).catch(error => {
  console.error(error.code === 'EEXIST' ? '目标已存在，请选择新名称。' : error.message);
  process.exitCode = 1;
});
