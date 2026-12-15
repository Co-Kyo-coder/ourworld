import { validateAvatar } from '../shared/avatar.js';

// Whitelist appearance fields. A wardrobe update cannot change room, owner,
// player id, game seat or position.
export function playerAppearance(msg) {
  const skin=msg.skin??'classic';
  if(skin!=='classic' && skin!=='winter')throw Error('未知的角色造型');
  const avatar=msg.avatar==null?null:validateAvatar(msg.avatar);
  if(avatar && !avatar.ok)throw Error(avatar.errors[0]);
  const name=typeof msg.name==='string'?msg.name.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,20):'';
  const color=typeof msg.color==='string' && /^#[a-fA-F0-9]{6}$/.test(msg.color)?msg.color:'#e6a050';
  return {name:name||'旅人',color,skin,avatar:avatar?.value};
}
