import en from './locales/en.json' with { type: 'json' };

function resolveLocale(saved,browser){
  if(saved==='zh-CN'||saved==='en')return saved;
  return /^zh(?:-|$)/i.test(browser)?'zh-CN':'en';
}

function currentLocale(){
  if(typeof window==='undefined')return 'zh-CN';
  let saved;
  try{saved=localStorage.getItem('ow-language');}catch{}
  return resolveLocale(saved,navigator.language);
}

export const locale=currentLocale();

// Translate UI literals only. Never interpret user-supplied text as markup.
export function t(key,values){
  const text=locale==='en' && Object.hasOwn(en,key)?en[key]:key;
  return values?text.replace(/\{(\w+)\}/g,(_,name)=>values[name]):text;
}

export function wordListName(set){
  const name=set.id==='system'?t(set.name):set.name;
  return name+' · '+wordLanguages(set);
}

export function wordLanguages({languages}){
  if(!languages)return t('未标注语言');
  if(languages.length===2)return t('中英双语');
  return languages[0]==='en'?t('英文'):t('中文');
}

export function localizeMap(map,id=map.mapId??map.id){
  if(locale!=='en')return map;
  const builtIn=['lantern','lamplight','studio'].includes(id);
  return {...map,
    name:builtIn?t(map.name):map.name,
    description:builtIn?t(map.description):map.description,
    points:map.points?.map(point=>builtIn||point.kind==='board'?{...point,label:t(point.label)}:point)
  };
}
