import { randomUUID } from 'node:crypto';
import { commit } from './revisions.js';
import { join } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { playerAppearance,guestKey,readAppearance } from './player.js';
import { canWalk } from '../shared/owmap.js';
import { MAIN,onLanding } from '../shared/stitch.js';
import { artwork, clean, gallery } from './validation.js';
import { loadWordSets,describeSet } from './words.js';
import { createPlans,openLedger,planError } from './plans.js';
import { createModeration,subject,setKey } from './moderation.js';
import { clientIp } from './client-ip.js';
import { MOVE_MARKER,decodeMove } from '../shared/movement.js';
import { DIRECTIONS } from '../shared/protocol.js';
import { owns, roomDirectory } from './rooms.js';
import { loadCatalog } from './catalog.js';
import { createCityApi } from './city-api.js';
import { createFriends } from './friends.js';
import { validOrigin } from './http.js';
import { send,broadcast,lower,queueMove,flushMoves,syncHeldArt,holdArt,emote,syncEmotes,roster,updatePlayer } from './presence.js';

function entry(room, arrival, player) {
  const map=room.level.map;
  const point = map.points.find(p => p.id === arrival) ?? map.spawn;
  const surface=room.layout?.get(MAIN)??map;
  const peers=[...room.players.values()].filter(p=>p!==player&&p.floor===player.floor);
  const {x, y} = canWalk(surface, point.x, point.y) ? point : map.spawn;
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
        if (!canWalk(surface,x+dx*i/steps,y+dy*i/steps)) { clear=false; break; }
      }
      if (clear) return {x:x+dx, y:y+dy};
    }
  }
  return {x, y};
}

export async function createLanternServer({capacity,persistenceDir,dist,auth,adminIds,simulation,trustLocalProxy}) {
  const directory = persistenceDir && join(persistenceDir, 'city');
  // A damaged index with no identifiable author makes all totals uncertain.
  const incomplete = new Set();
  function onIncomplete(owner) {
    incomplete.add(typeof owner==='string' && /^[a-f0-9]{64}$/.test(owner) ? owner : null);
  }
  const archives = new Map();
  const ledger=openLedger(persistenceDir);
  const {holds}=ledger;
  const levels = await loadCatalog({dist,directory,onIncomplete,archives,holds});
  const blocked=item=>mod.blocked(item);
  const wordSets = await loadWordSets(directory,onIncomplete,holds,blocked);
  const lobby=roomDirectory(levels,capacity,send,wordSets,blocked);
  const {rooms,choose}=lobby;
  function retire(level){
    for(const room of rooms.values())if(room.level===level)broadcast(room,{type:'worldRetired'});
  }
  function checkHostSet(room){
    const host=room.players.get(room.hostId);
    if(!host||wordSets.accessible(room.painting.settings.wordSet.id,host.user?.owner))return;
    room.painting.configure({wordSetId:'system'});
    broadcast(room,{type:'roomSettings',settings:room.settings});
  }
  function wordsChanged(id,withdraw=false,added=false,audience){
    for(const room of rooms.values()){
      if(withdraw){
        if(room.painting.currentSet===id||room.settings.wordSet.id===id){
          room.painting.withdraw(id);
          broadcast(room,{type:'roomSettings',settings:room.settings});
        }
      }else checkHostSet(room);
      for(const player of room.players.values()){
        if(audience&&player.user?.owner!==audience)continue;
        const set=wordSets.accessible(id,player.user?.owner);
        if(set)send(player,{type:'wordSetAdded',wordSet:{...describeSet(set),
          ...(set.owner===player.user?.owner&&{owner:true}),...(set.visibility==='private'&&{visibility:'private'})}});
        else if(!added)send(player,{type:'wordSetRemoved',id});
      }
    }
  }
  const plans=createPlans({enabled:simulation,ledger,levels,archives,wordSets,incomplete,retire,wordsChanged});
  const mod=createModeration({ledger,levels,archives,wordSets,auth,plans,onChange:moderate});
  const friends=createFriends(persistenceDir,auth,mod);
  const clients = new Set();
  let closing=false;
  const avatarLimit=p=>p.user?plans.avatarFrame(p.user.owner):0;
  function appearanceFor(p,msg,limit,png){
    const value=playerAppearance(msg,p.avatar,png);
    if(value.avatar?.frameWidth>limit){
      if(msg.type==='profile')throw Error('128 × 128 角色需要 Plus 会员');
      // A locally saved skin must never block room entry after expiry.
      value.avatar=undefined;
    }
    if(mod.denied(subject(p),'rename'))value.name='Traveler';
    if(mod.denied(subject(p),'skin')||mod.blockedAvatar(value.avatar))value.avatar=undefined;
    return {...value,profile:adminIds.size&&value.avatar?randomUUID():undefined};
  }
  function moderateLists(target,fingerprint,block,apply){
    if(apply)wordsChanged(target,true);
    if(!block)return;
    const copies=new Set(wordSets.live());
    // Archiving normally lets the current round finish. A block must stop
    // that round too, even when its list has already left the catalog.
    if(apply)for(const room of rooms.values())copies.add(wordSets.stored(room.painting.currentSet));
    for(const set of copies){
      if(!set?.owner||set.id===target||setKey(set)!==fingerprint)continue;
      wordsChanged(set.id,apply,false,set.visibility==='private'?set.owner:null);
    }
  }
  function moderate({owner,penalty,kind,target,notice,fingerprint},apply){
    const block=penalty==='block';
    if(penalty==='remove'||block){
      if(kind==='set'){
        moderateLists(target,fingerprint,block,apply);
      }else if(kind==='workshopSkin'&&apply){
        auth.shareSkin(owner,fingerprint,false);
        if(block)for(const room of rooms.values()){
          // Include offline seats reserved for reconnects.
          for(const player of room.players.values()){
            if(!mod.blockedAvatar(player.avatar))continue;
            player.avatar=player.emote=player.profile=undefined;
            updatePlayer(player);
            send(player,{type:'skinBlocked'});
          }
        }
      }else if(kind==='world'&&apply){
        const level=levels.get(target);
        if(level){
          levels.delete(target);
          archives.set(target,{...level,stamp:randomUUID(),archivedAt:holds.get(target).at});
        }
        // Unlike a routine revision, takedown ends access to every room snapshot.
        for(const room of [...rooms.values()])if(room.level.id===target||block&&blocked(room.level)){
          for(const p of [...room.players.values()]){
            leave(p);
            friends.update(p);
            send(p,{type:'worldRemoved'});
          }
        }
      }
    }
    if(penalty==='hide'){
      for(const room of rooms.values())if(room.level.owner===owner){
        for(const [point,art] of Object.entries(room.level.art)){
          if(!apply||mod.hidden(owner,art))broadcast(room,{type:'art',point,art:mod.hidden(owner,art)?null:art});
        }
      }
    }
    // Invalidate open catalogs without sending anyone a private ID or evidence.
    const catalogKind=penalty==='skin'?'workshopSkin':penalty==='remove'||block?kind:null;
    for(const p of clients){
      if(catalogKind&&p.room)send(p,{type:'communityChanged',kind:catalogKind});
      if(subject(p)!==owner)continue;
      if(apply&&penalty==='hide'&&p.held&&mod.hidden(owner,p.held.art)){
        lower(p);
        if(p.room)broadcast(p.room,{type:'hold',id:p.id,remaining:0});
      }
      if(apply&&['rename','skin'].includes(penalty)){
        if(penalty==='rename')p.name='Traveler';
        else{p.avatar=undefined;p.emote=null;}
        p.profile=randomUUID();
        if(p.room){
          updatePlayer(p);
          if(penalty==='rename')friends.update(p);
          for(const player of p.room.players.values())p.room.painting.sync(player);
        }
      }
      send(p,{type:'moderated',apply,penalty,notice:apply?notice:undefined});
    }
    if(apply&&penalty==='mute')for(const room of rooms.values()){
      if(room.recent?.some(m=>m.id===target))broadcast(room,{type:'chatRemoved',target});
    }
  }
  plans.tick();
  const expiryTimer=simulation && setInterval(()=>{
    try{plans.tick();}catch{console.warn('模拟会员到期处理失败，将重试');}
    for(const p of clients){
      if(!p.room||!p.user)continue;
      const limit=avatarLimit(p);
      if(p.avatarLimit!==limit){
        p.avatarLimit=limit;
        send(p,{type:'avatarLimit',limit});
      }
      if(p.avatar?.frameWidth>limit){
        p.avatar=p.profile=undefined;
        p.emote=null;
        updatePlayer(p);
      }
    }
  },1000).unref();

  function leave(p,replacing=false) {
    const room = p.room;
    if (!room||room.players.get(p.id)!==p) return;
    clearTimeout(p.expiry);
    lower(p);
    p.emote = null;
    p.room = null;
    room.players.delete(p.id);
    room.painting.onLeave(p.id);
    if(replacing)return; // The incoming player will publish both changes together.
    if (!room.players.size) {
      clearTimeout(room.moveTimer);
      room.painting.close();
      rooms.delete(room.id);
    } else {
      checkHostSet(room);
      broadcast(room,{type:'players',left:[p.id],hostId:room.hostId});
    }
  }

  // A reservation has no live socket. In particular, a player visiting another
  // room must not receive the old room's private prompts or messages.
  function reserve(p){
    const room=p.room;
    if(!room)return;
    if(closing||!p.tabKey&&!p.user)return leave(p);
    if(p.held)broadcast(room,{type:'hold',id:p.id,remaining:0});
    lower(p);
    const saved={...p,ws:null,offline:true,emote:null};
    p.room=null;
    room.players.set(saved.id,saved);
    saved.expiry=setTimeout(()=>leave(saved),60000).unref();
    updatePlayer(saved);
  }

  function enter(p, msg, png) {
    plans.tick();
    const limit=avatarLimit(p);
    const appearance=appearanceFor(p,msg,limit,png);
    const target = msg.friend?friends.destination(p,msg.friend):clean(msg.room,64);
    const guest=guestKey(msg.token);
    const owner=p.user?.owner??guest;
    // Browser joins supply a tab key. A login replaces that tab's guest or
    // the same account in this room. Tokenless clients have independent seats.
    const replaces=other=>other!==p && ((guest&&other.owner===guest) ||
      (p.user&&other.user?.owner===p.user.owner&&(other.offline||guest&&other.tabKey)));
    const room = choose(target,msg.create,p.room,owner,replaces);
    const level = room.level;
    const left=[];
    const candidates=[...room.players.values()].filter(replaces);
    const resume=candidates.find(other=>other.owner===owner&&(room.painting.active||other.offline));
    for(const other of candidates){
      if(other===resume)continue;
      left.push(other.id);
      leave(other,true);
      other.ws?.close(4002,'已在其他窗口进入房间');
    }
    const changed=p.room!==room;
    const floor=room.layout?MAIN:undefined;
    if(changed){
      if(p.room?.painting.active&&p.room.painting.participating(p.id))reserve(p);
      else leave(p);
    }
    if(resume){
      clearTimeout(resume.expiry);
      lower(resume);
      resume.room=null;
      resume.ws?.close(4002,'已在其他窗口进入房间');
      const {id,x,y,dir,floor,lastChat,lastHold,lastEmote}=resume;
      Object.assign(p,{room,id,x,y,dir,floor,lastChat,lastHold,lastEmote});
      room.players.set(id,p);
    }else if(changed||msg.arrival||p.floor!==floor){
      p.floor=floor;
      Object.assign(p,entry(room,msg.arrival,p),{room,dir:'down'});
      room.players.set(p.id,p);
    }
    p.sync=msg.sync===1?1:undefined;
    if(changed||resume||!p.actor)p.actor=room.lastActor=(room.lastActor??0)+1;
    p.tabKey=guest;
    p.owner = owner;
    p.locale = msg.locale==='en'?'en':'zh-CN';
    Object.assign(p,appearance);
    p.avatarLimit=limit;
    p.emote = null;
    checkHostSet(room);
    const members = roster(room,p);
    send(p, {
      type:'welcome', sync:p.sync, id:p.id, room:room.id, mapId:level.id, visibility:room.visibility, mapVisibility:level.visibility,
      map:msg.mapFormat==='owmap'?undefined:level.map,floor:p.floor,
      owner:owns(level,p.owner), ...members, settings:room.settings, art:mod.visibleArt(level), capacity:room.capacity,
      reports:adminIds.size>0,official:!!level.official,avatarLimit:p.avatarLimit
    });
    updatePlayer(p,{excludeSelf:true,left:left.length?left:undefined});
    syncHeldArt(p);
    syncEmotes(p);
    room.painting.publish();
    friends.update(p);
  }

  async function hang(p, msg) {
    plans.tick();
    const {level} = p.room;
    if (!owns(level,p.owner)) throw Error('仅地图主人可布置画作');
    if (levels.get(level.id)!==level) throw Error('旧房间无法修改挂画，请重新开房');
    if (level.changing) throw Error('正在保存，请稍后再试');
    const point = msg.point;
    if (!gallery(level.map,point)) throw Error('请选择地图上的展位');
    const art = msg.art === null ? null : artwork(msg.art);
    if(art)mod.upload(level.owner);
    if(mod.hidden(level.owner,art))throw Error('画作已被隐藏');
    // One serialized commit per map across all instances. Do not
    // acknowledge a failed write or let a stale write undo a new one.
    const save = async () => {
      const frames = Object.assign(Object.create(null),level.art);
      if (art) frames[point] = art;
      else delete frames[point];
      const next={...level,art:frames};
      await commit(directory,next,()=>auth.active(p.user));
      level.stamp=next.stamp;
      level.art = frames;
      for (const r of rooms.values()) {
        if (r.level === level) broadcast(r,{type:'art',point,art});
      }
    };
    const transaction = (level.saving ?? Promise.resolve()).then(save);
    const pending=level.saving=transaction.catch(() => {});
    try { await transaction; }
    catch { throw Error('画作保存失败，请重试'); }
    finally { if(level.saving===pending)level.saving=undefined; }
  }

  const reportLimits=new Map();
  function fileReport(p,msg){
    try{
      if(!adminIds.size||!p.room||p.user&&!auth.active(p.user))throw planError('举报暂不可用');
      const now=Date.now();
      for(const [key,window] of reportLimits)if(window.until<=now)reportLimits.delete(key);
      const key=p.user?.owner??p.address;
      const window=reportLimits.get(key)??{count:0,until:now+60000};
      reportLimits.set(key,window);
      if(++window.count>10)throw planError('举报过于频繁，请稍后再试');
      send(p,{type:'reportResult',id:mod.report(p,msg)});
    }catch(error){
      send(p,{type:'reportResult',error:error.status?error.message:'举报暂不可用'});
    }
  }
  function receive(p, msg, png) {
    if (!msg || typeof msg.type !== 'string') throw Error('消息格式无效');
    if(p.user && ['join','profile','hang','emote','friends'].includes(msg.type) && !auth.active(p.user))
      return p.ws.close(4001,'登录已失效');
    if(!p.user && (msg.type==='join'||msg.type==='profile') && msg.avatar!=null)
      return send(p,{type:'error',code:'loginRequired',message:'请先登录再使用自定义皮肤'});
    const now = Date.now();
    if(msg.type==='report')return fileReport(p,msg);
    if (msg.type === 'join') {
      if (++p.joins > 4) throw Error('请稍后再进入房间');
      return enter(p,msg,png);
    }
    const room = p.room;
    if (!room) throw Error('请先进入房间');
    switch (msg.type) {
      case 'friends':return friends.handle(p,msg);
      case 'profile': {
        if(++p.joins>4)throw Error('请稍后再更换角色');
        Object.assign(p,appearanceFor(p,msg,avatarLimit(p),png));
        p.emote=null;
        friends.update(p);
        return updatePlayer(p);
      }
      case 'stairs': {
        const gate=room.layout?.get(p.floor).gates.find(g=>g.to===msg.to);
        if(!gate||!onLanding(p,gate.rect)||!canWalk(room.layout.get(msg.to),p.x,p.y))
          return send(p,{type:'stairs',denied:true,floor:p.floor,x:p.x,y:p.y});
        p.floor=msg.to;
        p.emote=null;
        send(p,{type:'stairs',floor:p.floor,x:p.x,y:p.y});
        // Only this viewer needs all the newly visible floor coordinates.
        send(p,{type:'players',...roster(room,p),resetEmote:p.id});
        return updatePlayer(p,{excludeSelf:true});
      }
      case 'move': {
        const {x,y,dir} = msg;
        const surface=room.layout?.get(p.floor)??room.level.map;
        if (!DIRECTIONS.includes(dir) || !canWalk(surface,x,y) || room.layout&&msg.floor!==p.floor) {
          return send(p,{type:'move',id:p.id,x:p.x,y:p.y,dir:p.dir,floor:p.floor});
        }
        p.emote = null;
        p.x=x; p.y=y; p.dir=dir;
        return queueMove(p);
      }
      case 'chat': {
        if(mod.denied(subject(p),'mute'))throw Error('聊天已被禁言');
        const text = clean(msg.text,200);
        if (!text) return;
        if (now - p.lastChat < 400) throw Error('请稍后再发言');
        p.lastChat = now;
        if(room.painting.chat(p,text,msg.turn))return;
        const messageId=randomUUID();
        if(adminIds.size){
          room.recent??=[];
          room.recent.push({id:messageId,owner:subject(p),name:p.name,text,at:now});
          if(room.recent.length>60)room.recent.shift();
        }
        return broadcast(room,{type:'chat',id:p.id,name:p.name,text,messageId});
      }
      case 'hang':
        if (++p.hangs > 6) throw Error('请稍后再布置');
        return hang(p,msg);
      case 'hold':
        mod.upload(subject(p));
        return holdArt(p,msg.art,now,art=>mod.hidden(subject(p),art),adminIds.size?subject(p):undefined);
      case 'emote':
        if(room.moves?.has(p))flushMoves(room);
        return emote(p,msg.index,now);
      case 'roomSettings':
        if (p.id !== room.hostId || msg.room !== room.id) throw Error('只有当前房主可以调整设置');
        if(msg.capacity!==undefined)room.setCapacity(msg.capacity);
        else{
          if(msg.wordSetId!==undefined&&!wordSets.accessible(msg.wordSetId,p.user?.owner))throw Error('词集不存在');
          room.painting.configure(msg);
          if(!room.painting.active)room.painting.publish();
        }
        return broadcast(room,{type:'roomSettings',settings:room.settings});
      case 'paint': {
        if(msg.action==='join'||msg.action==='leave'){
          if(msg.room!==room.id)return;
          return room.painting.register(p,msg.action==='join');
        }
        if(['start','stop'].includes(msg.action)){
          if(p.id!==room.hostId||msg.room!==room.id)throw Error('只有房主可以开始或结束比赛');
          if(msg.action==='start')checkHostSet(room);
          return msg.action==='start'?room.painting.begin():room.painting.stop();
        }
        if(!['ink','submit','choose','vote'].includes(msg.action))throw Error('比赛操作无效');
        return room.painting.receive(p,msg);
      }
      default:
        throw Error('不支持的消息');
    }
  }

  const wss = new WebSocketServer({noServer:true,maxPayload:400*1024,perMessageDeflate:false});
  wss.on('connection',(ws,req) => {
    const now = Date.now();
    const p = {
      id:randomUUID(), ws, address:clientIp(req,trustLocalProxy), user:auth.session(req), room:null, connected:now, pong:now, lastChat:0,
      window:now, messages:0, joins:0, hangs:0, friendActions:0
    };
    clients.add(p);
    ws.on('message',async (raw,binary) => {
      if(ws.readyState!==WebSocket.OPEN)return;
      const t = Date.now();
      if (t - p.window >= 1000) {
        p.window = t;
        p.messages = p.joins = p.hangs = p.friendActions = 0;
      }
      if (++p.messages > 120) return ws.close(1008,'请求过于频繁');
      try {
        if(binary&&p.sync&&raw[0]===MOVE_MARKER)return receive(p,decodeMove(raw));
        const {msg,png}=binary?readAppearance(raw):{msg:JSON.parse(raw.toString())};
        await receive(p,msg,png);
      } catch (error) {
        send(p,{type:'error',message:error instanceof SyntaxError ? '消息格式无效' : error.message});
      }
    });
    ws.on('pong',() => p.pong = Date.now());
    ws.on('error',() => ws.terminate());
    ws.on('close',code => {
      // An explicitly superseded tab in a waiting room has no return trip.
      // Preserve normal disconnects and all active-game reservations.
      if(code===4003&&!p.room?.painting.active)leave(p);
      else if(p.room&&(p.tabKey||p.user&&p.room.painting.active))reserve(p);
      else leave(p);
      clients.delete(p);
      if(!closing)friends.update(p);
    });
  });
  const heartbeat = setInterval(() => {
    const now = Date.now();
    friends.expire();
    for(const room of rooms.values()){
      if(room.recent)room.recent=room.recent.filter(m=>m.at>now-600000);
      if(room.recentHeld)room.recentHeld=room.recentHeld.filter(m=>m.expires>now);
    }
    for (const p of clients) {
      if (now-p.pong > 15000 || (!p.room && now-p.connected > 10000)) p.ws.terminate();
      else if (p.user && !auth.active(p.user)) p.ws.close(4001,'登录已失效');
      else if (p.ws.readyState === WebSocket.OPEN) p.ws.ping();
    }
  },5000);
  heartbeat.unref();

  return {
    handle:createCityApi({auth,adminIds,simulation,plans,ledger,mod,clients,lobby,retire,wordsChanged,
      catalog:{dist,directory,levels,archives,wordSets,incomplete}}),
    stats: () => ({ clients: clients.size, rooms: rooms.size }),
    upgrade(req,socket,head) {
      if (!validOrigin(req)) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      if (clients.size >= 1280) return socket.destroy();
      wss.handleUpgrade(req,socket,head,ws => wss.emit('connection',ws,req));
    },
    async close() {
      closing=true;
      clearInterval(expiryTimer);
      clearInterval(heartbeat);
      for (const p of clients) p.ws.terminate();
      await new Promise(done => wss.close(done));
      for(const room of rooms.values()){
        clearTimeout(room.moveTimer);
        room.painting.close();
        for(const p of room.players.values())clearTimeout(p.expiry);
      }
      await Promise.all([...levels.values()].map(level => level.saving));
      friends.close();
      ledger.close();
    }
  };
}
