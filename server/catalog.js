import { artwork, gallery } from './validation.js';
import { mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { mapImages, MAX_MAP_BYTES, packMap, unpackMap, validateMap } from '../shared/owmap.js';

export const MAP_LIMIT = 64;

// Reserve the user namespace and the numeric suffix used for room instances.
function officialId(id) {
  return /^[a-z][a-z0-9_-]{0,47}$/.test(id) && !id.startsWith('ow-') && !/-\d+$/.test(id) &&
    !/^(con|prn|aux|nul|com\d|lpt\d|prototype)$/.test(id) && !Object.hasOwn(Object.prototype,id);
}

async function readAsset(file, limit = MAX_MAP_BYTES) {
  const info = await stat(file);
  if (!info.isFile() || info.size > limit) throw Error('地图资源不是文件或超出大小上限');
  return readFile(file);
}

// Unpacked development sources go through the same archive as published maps.
async function packageFolder(folder) {
  const root = await realpath(folder);
  async function load(name, limit) {
    const file = await realpath(join(root,name));
    if (!file.startsWith(root + sep)) throw Error('资源路径超出地图目录');
    return readAsset(file,limit);
  }
  const source = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await load('map.json')));
  const map = validateMap(source);
  const files = Object.create(null);
  let remaining = MAX_MAP_BYTES;
  for (const name of mapImages(map)) {
    files[name] = await load(name,remaining);
    remaining -= files[name].length;
  }
  return packMap(source,files);
}

async function officialSources(dist, directory) {
  // Development loads public/city. Docker's runtime image contains only dist.
  let root = join(import.meta.dirname,'../public/city');
  let entries;
  try {
    entries = await readdir(root,{withFileTypes:true});
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    root = join(dist,'city');
    try {
      entries = await readdir(root,{withFileTypes:true});
    } catch (fallback) {
      if (fallback.code !== 'ENOENT') throw fallback;
      entries = [];
    }
  }
  const sources = new Map();
  function add(id,load) {
    if (!officialId(id)) return;
    if (!sources.has(id)) sources.set(id,[]);
    sources.get(id).unshift(load);
  }
  function archives(folder,files) {
    for (const file of files) {
      if (file.isFile() && file.name.endsWith('.owmap')) {
        add(file.name.slice(0,-6),()=>readAsset(join(folder,file.name)));
      }
    }
  }
  for (const {name} of entries.filter(e => e.isDirectory())) {
    add(name,()=>packageFolder(join(root,name)));
  }
  archives(root,entries);
  if (directory) {
    const installed = join(directory,'official');
    await mkdir(installed,{recursive:true});
    archives(installed,await readdir(installed,{withFileTypes:true}));
  }
  return sources;
}

async function publishedLevel(directory, id) {
  const {owner, art, visibility='public'} = JSON.parse(await readFile(join(directory,id+'.json'), 'utf8'));
  if (typeof owner !== 'string' || !/^[0-9a-f]{64}$/.test(owner)) throw Error('无效的地图管理信息');
  const {map} = unpackMap(await readAsset(join(directory,id+'.owmap')));
  const frames = Object.create(null);
  for (const [point,value] of Object.entries(art)) {
    if (gallery(map,point)) frames[point] = artwork(value);
  }
  if (!['public','private'].includes(visibility)) throw Error('无效的地图可见性');
  return {id, map, owner, art:frames, visibility};
}

export async function loadCatalog({dist, directory}) {
  const sources = await officialSources(dist,directory);
  const published = directory ? (await readdir(directory))
    .filter(name => /^ow-[0-9a-f]{12}\.json$/.test(name)).map(name => name.slice(0,-5)) : [];
  const levels = new Map();
  for (const id of [...sources.keys()].sort().concat(published)) {
    if (levels.size >= MAP_LIMIT) break;
    if (published.includes(id)) {
      try { levels.set(id,await publishedLevel(directory,id)); }
      catch (error) { console.warn('无法恢复地图',id,error.message); }
    } else {
      for (const load of sources.get(id) ?? []) {
        try {
          const bytes = await load();
          const {map} = unpackMap(bytes);
          levels.set(id,{id,official:true,visibility:'public',map,bytes,art:Object.create(null)});
          break;
        } catch (error) {
          console.warn('无法加载官方地图包',id,error.message);
        }
      }
    }
  }
  return levels;
}
