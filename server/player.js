import { createHash } from 'node:crypto';
import { validateAvatar, LIMITS } from '../shared/avatar.js';

// Keep image bytes out of serialized player records. Their lifetime follows
// the live avatar, including when a skin is removed by moderation or expiry.
const images = new WeakMap();
export const avatarPng = avatar => images.get(avatar);

// A binary join/profile is UTF-8 JSON, one NUL separator, then raw PNG bytes.
// JSON strings cannot contain an unescaped NUL.
export function readAppearance(raw){
  const end=raw.indexOf(0);
  if(end<1||end>16384||end+1>=raw.length||raw.length-end-1>LIMITS.avatarBytes)throw Error('角色消息格式无效');
  const msg=JSON.parse(raw.toString('utf8',0,end));
  if(!['join','profile'].includes(msg?.type)||!msg.avatar||msg.avatar.sprite!=null||msg.avatar.hash!=null)
    throw Error('角色消息格式无效');
  return {msg,png:raw.subarray(end+1)};
}

function validateSkin(data,previous,png){
  // A hash is only a reference to this socket's own validated upload.
  if(data.hash!=null){
    if(!previous||data.hash!==previous.hash||data.sprite!=null)throw Error('角色图片已失效，请重新上传');
    png=avatarPng(previous);
  }
  const check=validateAvatar(data,png);
  if(!check.ok)throw Error(check.errors[0]);
  const {sprite,...avatar}=check.value;
  png??=Buffer.from(sprite.slice(22),'base64');
  avatar.hash=data.hash??createHash('sha256').update(png).digest('hex');
  images.set(avatar,png);
  return avatar;
}

// A guest key links reconnects and proves membership for private map downloads.
// The prefix can never match a stored publisher (64 hex digits).
export function guestKey(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) return null;
  return 'guest:'+token;
}

// Whitelist appearance fields. A wardrobe update cannot change room, owner,
// player id, game seat or position.
export function playerAppearance(msg,previous,png) {
  const avatar=msg.avatar==null?undefined:validateSkin(msg.avatar,previous,png);
  const name=typeof msg.name==='string'?msg.name.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,20):'';
  const color=typeof msg.color==='string' && /^#[a-fA-F0-9]{6}$/.test(msg.color)?msg.color:'#e6a050';
  return {name:name||'旅人',color,avatar,skinSeq:Number.isSafeInteger(msg.skinSeq)?msg.skinSeq:undefined};
}
