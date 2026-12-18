import { officialSnapshot } from './map-snapshots.js';
import { readWorld } from './revisions.js';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_MAP_BYTES, unpackMap } from '../shared/owmap.js';
import { packageFolder } from '../shared/map-folder.js';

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

// Archived worlds are outside the live map directory and its capacity.

export async function loadCatalog({dist, directory, onIncomplete, archives,holds}) {
  const sources = await officialSources(dist,directory);
  const published = directory ? (await readdir(directory))
    .filter(name => /^ow-[0-9a-f]{12}\.json$/.test(name)).map(name => name.slice(0,-5)) : [];
  const levels = new Map();
  for (const id of [...sources.keys()].sort().concat(published)) {
    if (published.includes(id)) {
      let metadata;
      try {
        metadata = JSON.parse(await readFile(join(directory,id+'.json'), 'utf8'));
        const hold=holds?.get(id);
        if(hold)metadata.archivedAt=hold.at;
        if (!metadata.archivedAt && levels.size >= MAP_LIMIT) throw Error('地图数量已达上限');
        const level=await readWorld(directory,id,metadata);
        (level.archivedAt?archives:levels).set(id,level);
      } catch (error) {
        onIncomplete?.(metadata?.owner);
        console.warn('无法恢复地图',id,error.message);
      }
    } else {
      if (levels.size >= MAP_LIMIT) continue;
      for (const load of sources.get(id) ?? []) {
        try {
          const bytes = await load();
          const {map,files} = unpackMap(bytes);
          const preview=officialSnapshot(id,files[map.background]);
          levels.set(id,{id,official:true,visibility:'public',map,bytes,preview,art:Object.create(null)});
          break;
        } catch (error) {
          console.warn('无法加载官方地图包',id,error.message);
        }
      }
    }
  }
  return levels;
}
