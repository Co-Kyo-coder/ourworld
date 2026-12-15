import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { DEFAULT_ACTIONS } from '../shared/avatar.js';
import { playerAppearance } from './player.js';
import { canWalk, MAX_MAP_BYTES, unpackMap } from '../shared/owmap.js';
import { PAPER } from '../shared/painting.js';
import { artwork, clean, gallery } from './validation.js';
import { loadWordSets } from './words.js';
import { DIRECTIONS } from '../shared/protocol.js';
import { owns, roomDirectory } from './rooms.js';
import { loadCatalog, MAP_LIMIT } from './catalog.js';

// Vite and production proxies must preserve the original Host. Native
// clients and CLI tools do not necessarily supply a browser Origin.
function validOrigin(req) {
  if (req.headers.origin === undefined) return true;
  try {
    const origin = new URL(req.headers.origin);
    return ['http:', 'https:'].includes(origin.protocol) && origin.host === req.headers.host?.toLowerCase();
  } catch { return false; }
}

// Only store a digest of the publisher's local key. Never expose it in the
// room list, the downloaded package, or the public player state.
function ownerHash(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) return null;
  return createHash('sha256').update(token).digest('hex');
}

function entry(map, arrival, peers) {
  const point = map.points.find(p => p.id === arrival) ?? map.spawn;
  const {x, y} = canWalk(map, point.x, point.y) ? point : map.spawn;
  const free = (px, py) => peers.every(p => Math.hypot((p.x - px) / 55, (p.y - py) / 32) >= 1);
  if (free(x,y)) return {x, y};
  // Don't push late arrivals through walls into an adjacent courtyard.
  for (let r=1; r<=3; r++) {
    for (let j=0; j<r*8; j++) {
      const angle = j*Math.PI/(4*r);
      const dx = Math.round(58*r*Math.cos(angle)), dy = Math.round(35*r*Math.sin(angle));
      if (!free(x+dx,y+dy)) continue;
      let clear = true;
      const steps = Math.ceil(Math.hypot(dx,dy)/4);
      for (let i=1; i<=steps; i++) {
        if (!canWalk(map,x+dx*i/steps,y+dy*i/steps)) { clear=false; break; }
      }
      if (clear) return {x:x+dx, y:y+dy};
    }
  }
  return {x, y};
}

function send(p, message) {
  const ws = p.ws;
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 12*1024*1024) return ws.close(1013, '网络连接过慢');
  ws.send(typeof message === 'string' ? message : JSON.stringify(message));
}

function broadcast(room, data, exclude) {
  const message = JSON.stringify(data);
  for (const p of room.players.values()) if (p !== exclude) send(p, message);
}

const HOLD_MS = 15000;

function lower(p) {
  clearTimeout(p.held?.timer);
  p.held = null;
}

// Unlike a mounted painting this belongs to a single connected player, never
// the map. Late arrivals get the remaining duration in their room only.
export function syncHeldArt(viewer, now = Date.now()) {
  for (const p of viewer.room.players.values()) {
    if (p.held?.until > now) {
      send(viewer, {type:'hold',id:p.id,art:p.held.art,remaining:p.held.until-now});
    }
  }
}

export function holdArt(p, value, now = Date.now()) {
  if (p.lastHold != null && now - p.lastHold < 2500) throw Error('刚刚举过画，请稍后再试');
  if (value?.title?.length > 24 || value?.pixels === PAPER) throw Error('作品名称太长或画布为空');
  const art = artwork(value);
  lower(p);
  p.lastHold = now;
  p.held = {art, until:now+HOLD_MS, timer:setTimeout(() => lower(p), HOLD_MS).unref()};
  broadcast(p.room,{type:'hold',id:p.id,art,remaining:HOLD_MS});
}

function emote(p,index,now) {
  // Only the sender's validated atlas defines its row count and duration.
  const actions = p.avatar ? p.avatar.actions ?? [] : DEFAULT_ACTIONS;
  if (!Number.isInteger(index) || index < 0 || index >= actions.length) throw Error('当前角色没有这个动作');
  if (p.lastEmote != null && now - p.lastEmote < 500) throw Error('动作过于频繁，请稍后再试');
  const {frames,fps,loops} = actions[index];
  p.lastEmote = now;
  p.emote = {index,until:now+1000*frames*loops/fps};
  broadcast(p.room,{type:'emote',id:p.id,index,elapsed:0});
}

function syncEmotes(viewer) {
  const now = Date.now();
  for (const p of viewer.room.players.values()) {
    if (p.emote?.until > now) {
      send(viewer,{type:'emote',id:p.id,index:p.emote.index,elapsed:Math.max(0,now-p.lastEmote)});
    }
  }
}

function roster(room) {
  const players=Array.from(room.players.values(), ({id,name,color,x,y,dir,avatar,skin}) => ({id,name,color,x,y,dir,avatar,skin}));
  return {players,hostId:room.hostId};
}

async function saveFrames(directory, level, art) {
  if (!directory) return;
  const file = join(directory,level.id+'.json');
  const temporary = file+'.tmp';
  await writeFile(temporary, JSON.stringify({owner:level.owner, visibility:level.visibility, art}));
  await rename(temporary,file);
}

async function readBody(req,limit) {
  if (Number(req.headers['content-length']) > limit) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,size);
}

export async function createLanternServer({capacity, persistenceDir, dist}) {
  const directory = persistenceDir && join(persistenceDir, 'city');
  const levels = await loadCatalog({dist,directory});
  const wordSets = await loadWordSets(directory);
  const {rooms,listMaps,listRooms,choose,canRead} = roomDirectory(levels,capacity,send,wordSets);
  let publishing = 0;

  async function handle(req,res,path) {
    function reply(status,data) {
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
      res.end(JSON.stringify(data));
    }
    const fail = (status,error) => reply(status,{error});
    if (!validOrigin(req)) return fail(403,'请求来源不匹配');
    if (req.method === 'GET' || req.method === 'HEAD') {
      const key=ownerHash(req.headers['x-owner']);
      if (path === '/api/city/word-sets') return reply(200,wordSets.list(key));
      if (path === '/api/city/rooms') return reply(200,listRooms(key));
      if (path === '/api/city/maps') return reply(200,listMaps(key));
      const id = /^\/api\/city\/maps\/([^/]+)$/.exec(path)?.[1];
      const level = levels.get(id);
      if (!level || !canRead(level,key,req.headers['x-room'])) return fail(404,'地图不存在');
      try {
        const bytes = level.bytes ?? await readFile(join(directory,id+'.owmap'));
        res.writeHead(200, {
          'Content-Type':'application/octet-stream', 'Content-Length':bytes.length,
          'Content-Disposition':'attachment; filename="'+id+'.owmap"',
          'Cache-Control':level.visibility==='private' ? 'private, no-store' : level.official ? 'no-cache' : 'public, max-age=31536000, immutable'
        });
        return res.end(req.method === 'HEAD' ? undefined : bytes);
      } catch { return fail(404,'地图资源暂不可用'); }
    }
    if (req.method !== 'POST') return fail(405,'请求方式无效');
    const owner = ownerHash(req.headers['x-owner']);
    if (!owner) return fail(400,'缺少有效的管理密钥');
    if (path === '/api/city/word-sets') {
      try {
        const bytes = await readBody(req,32768);
        if (!bytes) return fail(413,'词集文件过大');
        const wordSet = await wordSets.add(JSON.parse(bytes.toString('utf8')),owner);
        for (const p of clients) {
          if (p.room) send(p,{type:'wordSetAdded',wordSet});
        }
        return reply(201,wordSet);
      } catch (error) {
        if (error instanceof SyntaxError) return fail(400,'词集格式无效');
        if (error.code) return fail(500,'词集保存失败，请重试');
        return fail(400,error.message);
      }
    }
    if (path !== '/api/city/maps') return fail(405,'请求方式无效');
    const visibility=req.headers['x-visibility'] ?? 'public';
    if (!['public','private'].includes(visibility)) return fail(400,'地图可见性无效');
    if (publishing >= 2 || levels.size+publishing >= MAP_LIMIT) return fail(429,'地图空间已满或上传繁忙');
    publishing++;
    try {
      const bytes = await readBody(req,MAX_MAP_BYTES);
      if (!bytes) return fail(413,'地图包过大');
      let map;
      try { ({map} = unpackMap(bytes)); }
      catch (error) { return fail(400,clean(error.message,150) || '无效的地图包'); }
      const id = 'ow-'+randomBytes(6).toString('hex');
      const level = {id, owner, visibility, map, art:Object.create(null)};
      if (directory) {
        // Commit metadata last so an interrupted publish cannot go live.
        await writeFile(join(directory,id+'.owmap'),bytes,{flag:'wx'});
        await saveFrames(directory,level,level.art);
      } else level.bytes = bytes;
      levels.set(id,level);
      return reply(201,{id});
    } catch { return fail(500,'地图保存失败，请重试'); }
    finally { publishing--; }
  }

  function leave(p) {
    const room = p.room;
    if (!room) return;
    lower(p);
    p.emote = null;
    p.room = null;
    room.players.delete(p.id);
    room.painting.leave(p);
    if (!room.players.size) {
      room.painting.close();
      rooms.delete(room.id);
    } else broadcast(room,{type:'players',...roster(room)});
  }

  function enter(p, msg) {
    const appearance=playerAppearance(msg);
    const target = clean(msg.room,64);
    const owner=ownerHash(msg.token);
    const room = choose(target,msg.create,p.room,owner);
    const level = room.level;
    if (p.room !== room) {
      leave(p);
      const spot = entry(level.map, msg.arrival, [...room.players.values()]);
      Object.assign(p,spot,{room,dir:'down'});
      room.players.set(p.id,p);
    } else if (msg.arrival) {
      const peers = [...room.players.values()].filter(other => other !== p);
      Object.assign(p,entry(level.map,msg.arrival,peers),{dir:'down'});
    }
    p.owner = owner;
    Object.assign(p,appearance);
    p.emote = null;
    const members = roster(room);
    send(p, {
      type:'welcome', id:p.id, room:room.id, mapId:level.id, visibility:room.visibility, mapVisibility:level.visibility,
      map:msg.mapFormat==='owmap'?undefined:level.map,
      owner:owns(level,p.owner), ...members, settings:room.painting.settings, art:level.art, capacity
    });
    broadcast(room,{type:'players',...members,resetEmote:p.id},p);
    syncHeldArt(p);
    syncEmotes(p);
    room.painting.sync(p);
  }

  async function hang(p, msg) {
    const {level} = p.room;
    if (!owns(level,p.owner)) throw Error('仅地图主人可布置画作');
    const point = msg.point;
    if (!gallery(level.map,point)) throw Error('请选择地图上的展位');
    const art = msg.art === null ? null : artwork(msg.art);
    // One serialized commit per map across all instances. Do not
    // acknowledge a failed write or let a stale write undo a new one.
    const save = async () => {
      const frames = Object.assign(Object.create(null),level.art);
      if (art) frames[point] = art;
      else delete frames[point];
      await saveFrames(directory,level,frames);
      level.art = frames;
      for (const r of rooms.values()) {
        if (r.level === level) broadcast(r,{type:'art',point,art});
      }
    };
    const transaction = (level.saving ?? Promise.resolve()).then(save);
    level.saving = transaction.catch(() => {});
    try { await transaction; }
    catch { throw Error('画作保存失败，请重试'); }
  }

  function receive(p, msg) {
    if (!msg || typeof msg.type !== 'string') throw Error('消息格式无效');
    const now = Date.now();
    if (msg.type === 'join') {
      if (++p.joins > 4) throw Error('请稍后再进入房间');
      return enter(p,msg);
    }
    const room = p.room;
    if (!room) throw Error('请先进入房间');
    switch (msg.type) {
      case 'profile': {
        if(++p.joins>4)throw Error('请稍后再更换角色');
        Object.assign(p,playerAppearance(msg));
        p.emote=null;
        return broadcast(room,{type:'players',...roster(room),resetEmote:p.id});
      }
      case 'move': {
        const {x,y,dir} = msg;
        if (!DIRECTIONS.includes(dir) || !canWalk(room.level.map,x,y)) {
          return send(p,{type:'move',id:p.id,x:p.x,y:p.y,dir:p.dir});
        }
        p.emote = null;
        p.x=x; p.y=y; p.dir=dir;
        return broadcast(room,{type:'move',id:p.id,x,y,dir},p);
      }
      case 'chat': {
        const text = clean(msg.text,200);
        if (!text) return;
        if (now - p.lastChat < 400) throw Error('请稍后再发言');
        p.lastChat = now;
        return broadcast(room,{type:'chat',id:p.id,name:p.name,text});
      }
      case 'hang':
        if (++p.hangs > 6) throw Error('请稍后再布置');
        return hang(p,msg);
      case 'hold':
        return holdArt(p,msg.art,now);
      case 'emote':
        return emote(p,msg.index,now);
      case 'roomSettings':
        if (p.id !== room.hostId || msg.room !== room.id) throw Error('只有当前房主可以调整比赛设置');
        room.painting.configure(msg);
        return broadcast(room,{type:'roomSettings',settings:room.painting.settings});
      case 'paint':
        return room.painting.receive(p,msg);
      default:
        throw Error('不支持的消息');
    }
  }

  const wss = new WebSocketServer({noServer:true,maxPayload:400*1024,perMessageDeflate:false});
  const clients = new Set();
  wss.on('connection',ws => {
    const now = Date.now();
    const p = {
      id:randomUUID(), ws, room:null, connected:now, pong:now, lastChat:0,
      window:now, messages:0, joins:0, hangs:0
    };
    clients.add(p);
    ws.on('message',async (raw,binary) => {
      const t = Date.now();
      if (t - p.window >= 1000) {
        p.window = t;
        p.messages = p.joins = p.hangs = 0;
      }
      if (++p.messages > 120) return ws.close(1008,'请求过于频繁');
      try {
        if (binary) throw Error('请发送 JSON 消息');
        await receive(p,JSON.parse(raw.toString()));
      } catch (error) {
        send(p,{type:'error',message:error instanceof SyntaxError ? '消息格式无效' : error.message});
      }
    });
    ws.on('pong',() => p.pong = Date.now());
    ws.on('error',() => ws.terminate());
    ws.on('close',() => {
      leave(p);
      clients.delete(p);
    });
  });
  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const p of clients) {
      if (now-p.pong > 45000 || (!p.room && now-p.connected > 10000)) p.ws.terminate();
      else if (p.ws.readyState === WebSocket.OPEN) p.ws.ping();
    }
  },5000);
  heartbeat.unref();

  return {
    handle,
    stats: () => ({ clients: clients.size, rooms: rooms.size }),
    upgrade(req,socket,head) {
      if (!validOrigin(req)) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      if (clients.size >= 1280) return socket.destroy();
      wss.handleUpgrade(req,socket,head,ws => wss.emit('connection',ws,req));
    },
    async close() {
      clearInterval(heartbeat);
      for (const p of clients) p.ws.terminate();
      await new Promise(done => wss.close(done));
      await Promise.all([...levels.values()].map(level => level.saving));
    }
  };
}
