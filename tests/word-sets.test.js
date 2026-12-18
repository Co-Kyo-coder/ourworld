import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadWordSets } from '../server/words.js';
import { validateWordSet } from '../shared/word-sets.js';
import { suggestWords } from '../src/city/word-translation.js';
import { createPainting } from '../server/painting.js';
import { PAPER } from '../shared/painting.js';

const list={name:'Ocean',languages:['en','zh-CN'],words:['Whale','Blue jellyfish','Seahorse'],translations:['鲸鱼','蓝水母','海马']};

test('词集只允许受支持语言、完整无歧义的翻译和可输入的答案',()=>{
  assert.deepEqual(validateWordSet(list),list);
  assert.deepEqual(validateWordSet({...list,words:[...list.words,' whale '],translations:[...list.translations,'鲸鱼']}),list);
  for(const data of [
    {languages:['en','en']},{languages:'en'},{languages:['fr']},{languages:[]},
    {languages:['zh-CN']},{languages:undefined},{translations:null},{translations:['鲸鱼']},
    {translations:['鲸鱼','鲸鱼','海马']},{translations:['鲸鱼','Whale','海马']},
    {translations:['鲸鱼','a,b','海马']},{translations:['鲸鱼',' ','海马']},
    {words:['Whale','whale','Seahorse']},{words:['Whale','a'.repeat(25),'Seahorse']}
  ])assert.throws(()=>validateWordSet({...list,...data}));
});

test('双语词集重启保留配对，公开列表不包含答案',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'ow-words-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const sets=await loadWordSets(folder);
  const owner='b'.repeat(64);
  const summary=await sets.add(list,owner);
  assert.deepEqual(summary,{id:summary.id,name:list.name,count:3,languages:list.languages});
  const restored=await loadWordSets(folder);
  const {createdAt}=sets.get(summary.id);
  assert.ok(Number.isSafeInteger(createdAt));
  assert.deepEqual(restored.get(summary.id),{...list,id:summary.id,owner,createdAt});
  assert.deepEqual(restored.list(owner)[1],{...summary,owner:true});
});

test('离线双向翻译，未知词通过浏览器本地模型补全并释放资源',async()=>{
  const filled=new Map();
  const options={signal:new AbortController().signal,fill:(k,v)=>filled.set(k,v),api:null};
  await suggestWords(['WHALE','Unknown'],'en',options);
  assert.deepEqual([...filled],[['WHALE','鲸鱼']]);
  let closed=false;
  const api={
    async availability(pair){
      assert.deepEqual(pair,{sourceLanguage:'zh',targetLanguage:'en'});
      return 'downloadable';
    },
    async create({signal}){
      assert.equal(signal,options.signal);
      return {translate:async word=>{assert.equal(word,'石头');return 'Stone';},destroy(){closed=true;}};
    }
  };
  await suggestWords(['海星','石头'],'zh-CN',{...options,api});
  assert.equal(filled.get('海星'),'Starfish');
  assert.equal(filled.get('石头'),'Stone');
  assert.ok(closed);
});

function match(t,mode,set=list){
  const people=['zh-CN','en','zh-CN'].map((locale,i)=>({id:i+1,name:'P'+i,locale}));
  const table=createPainting({players:new Map(people.map(p=>[p.id,p])),send(p,m){p.view=JSON.parse(JSON.stringify(m));},
    wordSets:new Map([['custom',{...set,id:'custom'}]])});
  t.after(()=>table.close());
  table.configure({wordSetId:'custom',mode});
  people.forEach(p=>{
    table.register(p,true);
    p.act=(action,data)=>table.receive(p,{action,turn:p.view?.turn,...data});
  });
  table.begin();
  return people;
}

test('中文画师和英文玩家同局选词，分别提示长度与揭晓，支持大写英文答案',t=>{
  const [a,b,c]=match(t,'group');
  assert.deepEqual(new Set(a.view.options),new Set(list.translations));
  a.act('choose',{word:'蓝水母'});
  assert.equal(b.view.length,14);
  assert.equal(c.view.length,3);
  for(const p of [b,c])assert.doesNotMatch(JSON.stringify(p.view),/蓝水母|jellyfish|translations/i);
  b.act('guess',{text:' BLUE JELLYFISH '});
  assert.equal(b.view.winner,b.name);
  assert.equal(a.view.word,'蓝水母');
  assert.equal(b.view.word,'Blue jellyfish');
  assert.deepEqual(b.view.seats.map(s=>s.score),[1,2,0]);
});

test('单语英文词集按原文提示，不会给未标注的旧词集添加译文',t=>{
  const [a,b]=match(t,'group',{name:'Animals',languages:['en'],words:['Fox','Cat','Horse']});
  a.act('choose',{word:'Fox'});
  b.act('guess',{text:'fox'});
  assert.equal(a.view.winner,b.name);
  const [old,player]=match(t,'group',{name:'动物',words:['狐狸','猫','马']});
  old.act('choose',{word:'狐狸'});
  player.act('guess',{text:'Fox'});
  assert.equal(player.view.phase,'draw');
  assert.equal(player.view.length,2);
});

test('接龙选项和回放按玩家语言显示，玩家的后续猜测不翻译',t=>{
  const [a,b,c]=match(t,'relay');
  const team=[a,b,c];
  assert.deepEqual(new Set(b.view.options),new Set(list.words));
  team.forEach((p,i)=>p.act('choose',{word:i===1?'Seahorse':'鲸鱼'}));
  assert.equal(b.view.word,'Seahorse');
  const pixels='f'+PAPER.slice(1);
  team.forEach(p=>p.act('submit',{pixels}));
  team.forEach(p=>p.act('guess',{text:'Whale'}));
  assert.equal(a.view.word,'Whale');
  assert.equal(b.view.word,'Whale');
  team.forEach(p=>p.act('submit',{pixels}));
  assert.deepEqual(a.view.books.map(book=>book.word),['鲸鱼','海马','鲸鱼']);
  assert.deepEqual(b.view.books.map(book=>book.word),['Whale','Seahorse','Whale']);
  assert.equal(a.view.books[0].entries[1].text,'Whale');
});
