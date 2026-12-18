import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { mapImages, mapSource, packMap, unpackMap, validateMap } from '../shared/owmap.js';
import { buildViewer } from './creator-view.js';
import { zipFiles } from '../shared/map-archive.js';
import { preview } from '../shared/map-preview.js';

const root=join(import.meta.dirname,'..');
const docs=join(root,'docs/creator-kit');
const source=join(root,'public');
export const KIT_NAME='OurWorld-Creator-Kit-v1.zip';

export function creatorViewer(dist=join(root,'dist')){
  if(existsSync(join(root,'src/creator-view.js'))&&existsSync(join(root,'node_modules/vite')))
    return buildViewer(root);
  return readFile(join(dist,'creator-view.js'),'utf8');
}

// Assemble exclusively from the installed samples. User uploads and the
// operator's private data directory must never enter the creator kit.
export async function buildCreatorKit(dist=join(root,'dist')){
  const assets=existsSync(join(source,'city'))?source:dist;
  const files={};
  async function include(base,path,target=path){
    files[target]=await readFile(join(base,path));
  }
  for(const file of ['README.md','AVATAR.md','CREATOR.md','Stitched.owmap','NightMill.owmap']){
    await include(docs,file);
  }
  files['AGENTS.md']=files['CREATOR.md'];
  files['package.json']=Buffer.from('{"name":"ourworld-creator-kit","private":true,"type":"module"}\n');
  await include(root,'scripts/owmap.mjs');
  const script=await creatorViewer(dist);
  files['scripts/creator-view.js']=Buffer.from(script);
  for(const name of ['owmap','map-archive','map-folder','map-preview','music','stitch','scene','shapes','animations','png']){
    await include(root,'shared/'+name+'.js');
  }
  for(const name of ['avatar-actions.png','avatar-actions-128.png','avatar-actions.json','action-wave.png']){
    await include(assets,'templates/'+name,'public/templates/'+name);
  }
  for(const path of ['city/lantern','city/studio','city/lamplight','examples/station','examples/courtyard','examples/night-mill']){
    const target=path.startsWith('city/')?'public/'+path:path;
    await include(assets,path+'/map.json',target+'/map.json');
    const data=JSON.parse(files[target+'/map.json']);
    const map=validateMap(data);
    for(const image of mapImages(map))await include(assets,path+'/'+image,target+'/'+image);
    if(path==='examples/station'){
      const images=Object.fromEntries(mapImages(map).map(name=>[name,files[target+'/'+name]]));
      files['Station.owmap']=packMap(data,images);
      files['Station.html']=Buffer.from(preview(map,images,[],script));
    }
  }
  const stitched=unpackMap(files['Stitched.owmap']).files;
  for(const [name,data] of Object.entries(stitched)){
    files['examples/stitched/'+name]=name==='map.json'
      ? Buffer.from(mapSource(JSON.parse(new TextDecoder().decode(data)))) : data;
  }
  return zipFiles(files,(path,bytes)=>path.endsWith('.png')?bytes:deflateRawSync(bytes));
}
