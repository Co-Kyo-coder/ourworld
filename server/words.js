import { randomBytes, randomInt } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CHOICES, DEFAULT_WORD_SET, validateWordSet } from '../shared/word-sets.js';
import { clean } from './validation.js';

const WORDS = [
  '灯笼', '石桥', '小船', '竹子', '荷花', '瀑布', '熊猫', '狐狸', '锦鲤', '蘑菇', '月亮',
  '西瓜', '南瓜', '草莓', '雪人', '雨伞', '蜗牛', '蝴蝶', '海星', '企鹅', '猫头鹰',
  '向日葵', '自行车', '热气球', '仙人掌', '冰淇淋', '小提琴', '直升机', '摩天轮', '蒲公英',
  '生日蛋糕', '流星雨', '跷跷板', '风筝', '兔子', '松鼠', '大象', '彩虹', '风车', '蛋挞',
];

export const SYSTEM_SET = {...DEFAULT_WORD_SET,words:WORDS};
const LIMIT = 256;

export function describeSet({id,name,words}) {
  return {id,name,count:words.length};
}

export async function loadWordSets(directory) {
  const folder = directory && join(directory,'word-sets');
  const sets = new Map([[SYSTEM_SET.id,SYSTEM_SET]]);
  // Reserve names before awaiting disk writes, including concurrent uploads.
  const names = new Set([SYSTEM_SET.name]);
  if (folder) {
    await mkdir(folder,{recursive:true});
    for (const file of await readdir(folder)) {
      if (!/^ws-[a-f0-9]{16}\.json$/.test(file) || sets.size >= LIMIT) continue;
      try {
        const id = file.slice(0,-5);
        const data = JSON.parse(await readFile(join(folder,file),'utf8'));
        const {name,words} = validateWordSet(data);
        if (names.has(name) || !/^[a-f0-9]{64}$/.test(data.owner)) throw Error('词集管理信息无效');
        sets.set(id,{id,name,words,owner:data.owner});
        names.add(name);
      } catch (error) { console.warn('无法恢复词集',file,error.message); }
    }
  }
  return {
    get:id=>sets.get(id),
    list:key=>[...sets.values()].map(set=>({...describeSet(set),owner:!!key && key===set.owner})),
    async add(input,owner) {
      const {name,words} = validateWordSet(input);
      if (names.has(name)) throw Error('已有同名词集，请换个名称');
      if (names.size >= LIMIT) throw Error('词集数量已达上限');
      const id = 'ws-'+randomBytes(8).toString('hex');
      const set = {id,name,words,owner};
      names.add(name);
      try {
        if (folder) {
          const file = join(folder,id+'.json');
          await writeFile(file+'.tmp',JSON.stringify(set),{flag:'wx'});
          await rename(file+'.tmp',file);
        }
        sets.set(id,set);
        return describeSet(set);
      } catch (error) {
        names.delete(name);
        throw error;
      }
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
