import { locale } from './i18n.js';
import { el,icon } from './city/hud.js';

export function group(tag,cls,...items){
  const node=el(tag,null,cls);
  node.append(...items);
  return node;
}
export function heading(symbol,label){
  const node=el('h2',label);
  node.insertAdjacentHTML('afterbegin',icon(symbol));
  return node;
}
export function date(value){
  return new Date(value).toLocaleString(locale,{dateStyle:'short',timeStyle:'short'});
}
