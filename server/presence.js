import { WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import { encodeMoves } from '../shared/movement.js';
import { actionsFor } from '../shared/avatar.js';
import { PAPER } from '../shared/painting.js';
import { artwork } from './validation.js';

export function send(p, message) {
  const ws = p.ws;
  if (ws?.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 12*1024*1024) return ws.close(1013, '网络连接过慢');
  ws.send(typeof message === 'string'||message instanceof Uint8Array ? message : JSON.stringify(message));
}

export function broadcast(room, data, exclude, floor) {
  const message = JSON.stringify(data);
  for (const p of room.players.values()) if (p !== exclude && (floor===undefined || p.floor===floor)) send(p, message);
}

// Coalesce bursts while preserving legacy immediate messages. Encode once
// per floor. Clients skip their own actor to keep local prediction intact.
export function queueMove(p){
  const {room,floor}=p;
  let legacy,batch=false;
  for(const viewer of room.players.values()){
    if(viewer===p||viewer.offline||viewer.floor!==floor)continue;
    if(viewer.sync)batch=true;
    else send(viewer,legacy??=JSON.stringify({type:'move',id:p.id,x:p.x,y:p.y,dir:p.dir,floor}));
  }
  if(!batch)return;
  (room.moves??=new Set()).add(p);
  room.moveTimer??=setTimeout(()=>flushMoves(room),32).unref();
}
export function flushMoves(room){
  if(!room.moveTimer)return;
  clearTimeout(room.moveTimer);
  room.moveTimer=null;
  const groups=new Map();
  for(const p of room.moves){
    if(room.players.get(p.id)!==p||p.room!==room)continue;
    if(!groups.has(p.floor))groups.set(p.floor,[]);
    groups.get(p.floor).push(p);
  }
  room.moves.clear();
  for(const [floor,players] of groups){
    const bytes=encodeMoves(players);
    for(const viewer of room.players.values()){
      if(viewer.sync&&!viewer.offline&&viewer.floor===floor&&(players.length>1||players[0]!==viewer))send(viewer,bytes);
    }
  }
}

const HOLD_MS = 15000;

export function lower(p) {
  clearTimeout(p.held?.timer);
  p.held = null;
}

// Unlike a mounted painting this belongs to a single connected player, never
// the map. Late arrivals get the remaining duration in their room only.
export function syncHeldArt(viewer, now = Date.now()) {
  for (const p of viewer.room.players.values()) {
    if (p.held?.until > now) {
      const {art,report,until}=p.held;
      report?.viewers.add(viewer);
      send(viewer, {type:'hold',id:p.id,art,holdId:report?.id,remaining:until-now});
    }
  }
}

export function holdArt(p, value, now = Date.now(), hidden, reportOwner) {
  const art = artwork(value);
  if(hidden?.(art))throw Error('画作已被隐藏');
  if (p.lastHold != null && now - p.lastHold < 2500) throw Error('刚刚举过画，请稍后再试');
  if (value?.title?.length > 24 || value?.pixels === PAPER) throw Error('作品名称太长或画布为空');
  lower(p);
  p.lastHold = now;
  // Retain the original server-side evidence independently of the 15s display.
  // A late arrival is eligible only if syncHeldArt actually shared this hold.
  let report;
  if(reportOwner){
    report={id:randomUUID(),target:p.id,owner:reportOwner,player:p.name,art,
      viewers:new WeakSet(p.room.players.values()),expires:now+600000};
    (p.room.recentHeld??=[]).push(report);
  }
  p.held = {art,report,until:now+HOLD_MS, timer:setTimeout(() => lower(p), HOLD_MS).unref()};
  broadcast(p.room,{type:'hold',id:p.id,art,holdId:report?.id,remaining:HOLD_MS});
}

export function emote(p,index,now) {
  // Only the sender's validated atlas defines its row count and duration.
  const actions = actionsFor(p.avatar);
  if (!Number.isInteger(index) || index < 0 || index >= actions.length) throw Error('当前角色没有这个动作');
  if (p.lastEmote != null && now - p.lastEmote < 500) throw Error('动作过于频繁，请稍后再试');
  const {frames,fps,loops} = actions[index];
  p.lastEmote = now;
  p.emote = {index,until:now+1000*frames*loops/fps};
  broadcast(p.room,{type:'emote',id:p.id,index,elapsed:0});
}

export function syncEmotes(viewer) {
  const now = Date.now();
  for (const p of viewer.room.players.values()) {
    if (p.emote?.until > now) {
      send(viewer,{type:'emote',id:p.id,index:p.emote.index,elapsed:Math.max(0,now-p.lastEmote)});
    }
  }
}

function member(player,viewer){
  const {id,name,color,x,y,dir,avatar,profile,floor}=player;
  return {id,name,color,avatar,profile,floor,...(viewer.sync&&{actor:player.actor}),offline:player.offline||undefined,...(floor===viewer.floor&&{x,y,dir}),
    ...(player===viewer&&avatar&&{skinSeq:player.skinSeq})};
}

export function roster(room,viewer) {
  return {players:Array.from(room.players.values(),p=>member(p,viewer)),hostId:room.hostId};
}

// Only the arriving player needs a snapshot. Existing viewers replace a
// single record and discard any seats superseded by the same login.
export function updatePlayer(player,{excludeSelf=false,left}={}){
  const {room,id}=player;
  room.moves?.delete(player);
  for(const viewer of room.players.values()){
    if(viewer===player&&excludeSelf)continue;
    send(viewer,{type:'players',players:[member(player,viewer)],hostId:room.hostId,resetEmote:id,left});
  }
}
