import { PROMPTS } from '../../shared/prompts.js';

// A small reversible glossary also works offline and without browser AI.
const glossary={
  ...PROMPTS, 鲸鱼:'Whale', 水母:'Jellyfish', 海豹:'Seal', 海马:'Seahorse', 海豚:'Dolphin',
  海龟:'Sea turtle', 鲨鱼:'Shark', 螃蟹:'Crab', 章鱼:'Octopus', 贝壳:'Seashell', 珊瑚:'Coral',
  小猫:'Kitten', 小狗:'Puppy', 猫:'Cat', 狗:'Dog', 马:'Horse', 鸟:'Bird', 鱼:'Fish', 老虎:'Tiger',
  狮子:'Lion', 长颈鹿:'Giraffe', 猴子:'Monkey', 苹果:'Apple', 香蕉:'Banana', 橙子:'Orange',
  葡萄:'Grapes', 桃子:'Peach', 樱桃:'Cherry', 梨:'Pear', 太阳:'Sun', 星星:'Star', 云:'Cloud',
  雨:'Rain', 雪:'Snow', 树:'Tree', 花:'Flower', 房子:'House', 汽车:'Car', 飞机:'Airplane',
  火车:'Train', 篮球:'Basketball', 足球:'Soccer ball', 书:'Book', 铅笔:'Pencil', 电脑:'Computer'
};
const reverse=new Map(Object.entries(glossary).map(([zh,en])=>[en.toLowerCase(),zh]));

export async function suggestWords(words,source,{signal,fill,progress,api=globalThis.Translator}){
  const fromEnglish=source==='en';
  const pending=[];
  for(const word of words){
    const value=fromEnglish?reverse.get(word.toLowerCase()):Object.hasOwn(glossary,word)?glossary[word]:null;
    if(value)fill(word,value);
    else pending.push(word);
  }
  if(!pending.length || !api || signal.aborted)return;
  const pair=fromEnglish?{sourceLanguage:'en',targetLanguage:'zh'}:{sourceLanguage:'zh',targetLanguage:'en'};
  if(await api.availability(pair)==='unavailable' || signal.aborted)return;
  const translator=await api.create({...pair,signal,monitor(m){
    m.addEventListener('downloadprogress',event=>progress(Math.round(event.loaded*100)));
  }});
  try{
    for(const word of pending){
      if(signal.aborted)return;
      const result=(await translator.translate(word,{signal})).trim();
      if(!signal.aborted && result && word.toLowerCase()!==result.toLowerCase())fill(word,result);
    }
  }finally{translator.destroy();}
}
