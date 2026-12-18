import { randomBytes, randomInt } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CHOICES, DEFAULT_WORD_SET, validateWordSet } from '../shared/word-sets.js';
import { clean } from './validation.js';
import { PROMPTS } from '../shared/prompts.js';

const WORDS = Object.keys(PROMPTS);

export const SYSTEM_SET = {...DEFAULT_WORD_SET,words:WORDS,translations:Object.values(PROMPTS)};
export const WORD_SET_LIMIT = 256;

export function describeSet({id,name,words,languages}) {
  return {id,name,count:words.length,...(languages && {languages})};
}

export async function loadWordSets(directory,onIncomplete,holds=new Map(),blocked=()=>false) {
  const folder = directory && join(directory,'word-sets');
  const sets = new Map([[SYSTEM_SET.id,SYSTEM_SET]]);
  let pending=0;
  const live=()=>[...sets.values()].filter(set=>!holds.has(set.id));
  const full=()=>live().length+pending>=WORD_SET_LIMIT;
  const get=id=>{
    const set=sets.get(id);
    return set&&!holds.has(id)&&!blocked(set)?set:undefined;
  };
  const accessible=(id,owner)=>{
    const set=get(id);
    return set&&(set.visibility!=='private'||owner===set.owner)?set:undefined;
  };
  const changing=new Set(),imports=new Set();
  const imported=(owner,id)=>!!owner&&[...sets.values()].some(s=>s.owner===owner&&(s.sourceId===id||s.id===id));
  async function persist(set,check){
    if(!folder)return;
    const file=join(folder,set.id+'.json');
    await writeFile(file+'.tmp',JSON.stringify(set));
    check(set);
    await rename(file+'.tmp',file);
  }
  // Reserve names before awaiting disk writes, including concurrent uploads.
  const names = new Set([SYSTEM_SET.name]);
  if (folder) {
    await mkdir(folder,{recursive:true});
    for (const file of await readdir(folder)) {
      if (!/^ws-[a-f0-9]{16}\.json$/.test(file)) continue;
      let data;
      try {
        const id = file.slice(0,-5);
        data = JSON.parse(await readFile(join(folder,file),'utf8'));
        if (!holds.has(id) && full()) throw Error('词集数量已达上限');
        const set = validateWordSet(data);
        const {owner,visibility='public',sourceId}=data;
        if ((!sourceId&&names.has(set.name)) || !/^[a-f0-9]{64}$/.test(owner) ||
          !['public','private'].includes(visibility) || sourceId&&!/^ws-[a-f0-9]{16}$/.test(sourceId))throw Error('词集管理信息无效');
        sets.set(id,{id,...set,owner,createdAt:data.createdAt??0,...(visibility==='private'&&{visibility}),...(sourceId&&{sourceId})});
        if(!sourceId)names.add(set.name);
      } catch (error) {
        onIncomplete?.(data?.owner);
        console.warn('无法恢复词集',file,error.message);
      }
    }
  }
  return {
    get,
    stored:id=>sets.get(id),
    accessible,imported,live,
    count:()=>live().length,
    owned:owner=>[...sets.values()].filter(set=>set.owner===owner),
    full,
    list:key=>live().filter(set=>accessible(set.id,key)).map(set=>({...describeSet(set),owner:!!key && key===set.owner,
      ...(set.visibility==='private'&&{visibility:'private'})})),
    async visibility(set,visibility,check){
      if(changing.has(set.id))throw Error('正在保存，请稍后再试');
      changing.add(set.id);
      try{
        const next={...set,visibility};
        check(next);
        await persist(next,check);
        sets.set(set.id,next);
      }finally{changing.delete(set.id);}
    },
    async add(input,owner,check=()=>{},visibility='public',sourceId) {
      const validated = validateWordSet(input);
      check(validated);
      const {name} = validated;
      if(!['public','private'].includes(visibility))throw Error('可见性无效');
      const claim=owner+'/'+sourceId;
      if(sourceId){
        if(imported(owner,sourceId)||imports.has(claim))throw Error('已导入');
      }else if(names.has(name))throw Error('已有同名词集，请换个名称');
      if (full()) throw Error('词集数量已达上限');
      const id = 'ws-'+randomBytes(8).toString('hex');
      const set = {id,...validated,owner,createdAt:Date.now(),...(visibility==='private'&&{visibility}),...(sourceId&&{sourceId})};
      if(sourceId)imports.add(claim);
      else names.add(name);
      pending++;
      try {
        await persist(set,check);
        sets.set(id,set);
        return describeSet(set);
      } catch (error) {
        if(!sourceId)names.delete(name);
        throw error;
      } finally { pending--;imports.delete(claim); }
    },
  };
}

export function candidates(words=WORDS) {
  const pool = [...words];
  return Array.from({length:CHOICES}, () => pool.splice(randomInt(pool.length),1)[0]);
}

export function guessText(value) {
  return clean(value,24).normalize('NFC');
}
