export const DEFAULT_WORD_SET = {id:'system',name:'系统默认词集'};
export const SET_NAME_LIMIT = 20;
export const WORD_LIMIT = 12;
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
  const words = [...new Set(input.words.map(word=>field(word,'单个词条',WORD_LIMIT)))];
  if (words.length < CHOICES || words.length > SET_SIZE_LIMIT) {
    throw Error('请填写 '+CHOICES+' 到 '+SET_SIZE_LIMIT+' 个不同的词条');
  }
  return {name,words};
}
