const LANGUAGES = ['zh-CN','en'];
export const DEFAULT_WORD_SET = {id:'system',name:'系统默认词集',languages:LANGUAGES};
export const SET_NAME_LIMIT = 20;
const WORD_LIMIT = 12;
export const wordLimit = language => language==='en' ? 24 : WORD_LIMIT;
export const SET_SIZE_LIMIT = 200;
export const CHOICES = 3;

export function splitWords(text) {
  return [...new Set(text.normalize('NFC').split(/[\r\n,，、;；]+/).map(s=>s.trim()).filter(Boolean))];
}

function field(value,label,limit) {
  const text = typeof value === 'string' ? value.normalize('NFC').trim() : '';
  if (!text || !/[^\s\p{C}]/u.test(text)) throw Error('请填写'+label);
  if (text.length > limit) throw Error(label+'不能超过 '+limit+' 个字符');
  if (/[\p{C}\p{Zl}\p{Zp},，、;；]/u.test(text)) throw Error(label+'不能包含分隔符或控制字符');
  return text;
}

export function validateWordSet(input) {
  const name = field(input?.name,'词集名称',SET_NAME_LIMIT);
  if (!Array.isArray(input.words)) throw Error('请填写词条');
  const {languages,translations}=input;
  // Older lists have no language metadata and must keep exact matching.
  if (languages!==undefined && (!Array.isArray(languages) || !languages.length ||
      languages.length>LANGUAGES.length || new Set(languages).size!==languages.length ||
      languages.some(code=>!LANGUAGES.includes(code)))) throw Error('词集语言无效');
  const paired=languages?.length===2;
  if (paired ? !Array.isArray(translations) || translations.length!==input.words.length
             : translations!==undefined) throw Error('每个词条都需要一条对应的译文');
  const words=[],translated=[],seen=new Map();
  for(const [i,value] of input.words.entries()){
    const word=field(value,'单个词条',wordLimit(languages?.[0]));
    const key=languages?word.toLowerCase():word;
    const other=paired?field(translations[i],'译文',wordLimit(languages[1])):undefined;
    if(seen.has(key)){
      const index=seen.get(key);
      if(!paired || (words[index].toLowerCase()===key && translated[index].toLowerCase()===other.toLowerCase()))continue;
      throw Error('不同题目不能使用相同的词条或译文');
    }
    if(paired){
      if(seen.has(other.toLowerCase()))throw Error('不同题目不能使用相同的词条或译文');
      seen.set(other.toLowerCase(),words.length);
      translated.push(other);
    }
    seen.set(key,words.length);
    words.push(word);
  }
  if (words.length < CHOICES || words.length > SET_SIZE_LIMIT) {
    throw Error('请填写 '+CHOICES+' 到 '+SET_SIZE_LIMIT+' 个不同的词条');
  }
  return {name,words,...(languages && {languages}),...(paired && {translations:translated})};
}
