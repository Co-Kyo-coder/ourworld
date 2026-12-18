import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { clean } from './validation.js';
import { send } from './presence.js';

const pair=(a,b)=>a<b?a+b:b+a;
const invalid=()=>{throw Error('好友关系已变化，请刷新列表');};

export function createFriends(directory,auth,mod){
  const db=new DatabaseSync(directory?join(directory,'friends.sqlite'):':memory:');
  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles(owner TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS links(id TEXT PRIMARY KEY, sender TEXT NOT NULL, recipient TEXT NOT NULL, accepted INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS outgoing ON links(sender);
    CREATE INDEX IF NOT EXISTS incoming ON links(recipient);
    CREATE TABLE IF NOT EXISTS messages(
      id INTEGER PRIMARY KEY AUTOINCREMENT, link TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
      sender TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, unread INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS thread ON messages(link,id);
    CREATE INDEX IF NOT EXISTS unread_by_sender ON messages(link,sender,id) WHERE unread=1;
  `);
  const register=db.prepare(`INSERT INTO profiles VALUES(?,?,?)
    ON CONFLICT(owner) DO UPDATE SET name=excluded.name RETURNING code`);
  const peers=db.prepare(`SELECT CASE WHEN sender=? THEN recipient ELSE sender END code
    FROM links WHERE accepted=1 AND (sender=? OR recipient=?)`);
  const contacts=db.prepare(`SELECT p.name,p.code,l.sender,l.accepted,
    (SELECT count(*) FROM messages WHERE link=l.id AND sender=p.code AND unread=1) unread
    FROM links l JOIN profiles p ON p.code=CASE WHEN l.sender=? THEN l.recipient ELSE l.sender END
    WHERE l.sender=? OR l.recipient=?`);
  const lookup=db.prepare('SELECT * FROM links WHERE id=?');
  const history=db.prepare('SELECT id,sender,text,at FROM messages WHERE link=? ORDER BY id DESC LIMIT 100');
  const sessions=new Map(),invitations=new Map();
  const live=p=>p.room && p.ws?.readyState===1 && auth.active(p.user);
  const online=code=>[...(sessions.get(code)??[])].filter(live);
  function inviteFor(from,to){
    const invite=invitations.get(from+to);
    if(invite && invite.until>Date.now() && invite.player.room===invite.room && live(invite.player))return invite;
    invitations.delete(from+to);
  }
  function location(p,code){
    const invite=inviteFor(code,p.code);
    const peers=online(code);
    const peer=invite?.player??peers.findLast(other=>other.room===p.room)??peers.at(-1);
    return {peer,invite};
  }
  function presence(p,code){
    const {peer,invite}=location(p,code);
    const same=peer?.room===p.room;
    const visible=peer && (same||invite||peer.room.visibility==='public');
    return {code,online:!!peer,same,invite:same?undefined:invite?.id,
      map:visible?peer.room.level.map.name:undefined,mapId:visible?peer.room.level.id:undefined};
  }
  function snapshot(p){
    const list=contacts.all(p.code,p.code,p.code).map(({name,code,sender,accepted,unread})=>{
      if(!accepted)return {name,code,state:sender===code?'incoming':'outgoing'};
      return {name,state:'friend',unread,...presence(p,code)};
    });
    send(p,{type:'friends',code:p.code,list});
  }
  function refresh(...codes){
    for(const code of codes)for(const p of online(code))snapshot(p);
  }
  // Presence follows connected accounts, never the reserved seats of disconnected players.
  function update(p){
    if(!p.user)return;
    if(p.room){
      p.code=register.get(p.user.owner,randomBytes(5).toString('hex').toUpperCase(),p.name).code;
      if(!sessions.has(p.code))sessions.set(p.code,new Set());
      const tabs=sessions.get(p.code);
      tabs.delete(p);
      tabs.add(p);
    }else{
      if(!sessions.get(p.code)?.delete(p))return;
      if(!sessions.get(p.code).size)sessions.delete(p.code);
    }
    // Send one changed contact per viewer, not every friend's entire address book.
    for(const {code} of peers.all(p.code,p.code,p.code)){
      const offer=inviteFor(code,p.code);
      if(offer?.room===p.room)invitations.delete(code+p.code);
      inviteFor(p.code,code);
      for(const viewer of online(code)){
        const change=presence(viewer,p.code);
        send(viewer,{type:'friends',presence:change,name:p.room?p.name:undefined});
      }
    }
    refresh(p.code);
  }
  function destination(p,{code,invite}){
    if(!p.code||typeof code!=='string'||!lookup.get(pair(p.code,code))?.accepted)invalid();
    const target=location(p,code);
    if(!target.peer)throw Error('好友已离线');
    if(invite && target.invite?.id!==invite)throw Error('邀请函已失效');
    if(target.peer.room.visibility!=='public' && !invite)throw Error('非公开房间需要好友邀请');
    return target.peer.room.id;
  }
  function receive(p,msg){
    if(!p.code)throw Error('请先登录');
    const now=Date.now(),me=p.code;
    if(++p.friendActions>12)throw Error('操作过于频繁，请稍后再试');
    const {action}=msg;
    if(action==='list')return snapshot(p);
    if(action==='nearby'){
      const known=new Set(contacts.all(me,me,me).map(row=>row.code));
      const players=[];
      for(const other of p.room.players.values()){
        if(other.code&&other.code!==me&&!known.has(other.code)&&!other.offline&&live(other))
          players.push({id:other.id,name:other.name});
      }
      return send(p,{type:'friends',players});
    }
    let code=msg.code;
    if(action==='select'||action==='request'&&msg.player){
      const other=p.room.players.get(msg.player);
      if(!other||other.offline||action==='select'&&other.floor!==p.floor)throw Error('找不到该玩家');
      if(!other.user)throw Error('对方是游客，登录后才能添加好友');
      if(!other.code||!live(other))throw Error('找不到该玩家');
      code=other.code;
    }
    if(typeof code!=='string'||!/^[A-F0-9]{10}$/.test(code))throw Error('找不到该玩家');
    if(code===me)throw Error('不能添加自己');
    const id=pair(me,code),link=lookup.get(id);
    // An unfamiliar player's room ID suffices for a request. Their persistent
    // code is only returned if it is already in the viewer's contacts.
    if(action==='select')return send(p,{type:'friends',selected:msg.player,code:link?code:undefined});
    if(action==='request'){
      if(link)throw Error('已是好友或已有待处理申请');
      if(!db.prepare('SELECT 1 FROM profiles WHERE code=?').get(code))throw Error('找不到该玩家');
      const count=db.prepare('SELECT count(*) n FROM links WHERE sender=? OR recipient=?');
      if([me,code].some(c=>count.get(c,c).n>=200))throw Error('好友和申请数量已达上限');
      db.prepare('INSERT INTO links VALUES(?,?,?,0)').run(id,me,code);
    }else if(action==='accept'){
      if(!link||link.accepted||link.recipient!==me)invalid();
      db.prepare('UPDATE links SET accepted=1 WHERE id=?').run(id);
    }else if(action==='cancel'||action==='remove'){
      if(!link||!!link.accepted!==(action==='remove'))invalid();
      db.prepare('DELETE FROM links WHERE id=?').run(id);
      invitations.delete(me+code);
      invitations.delete(code+me);
    }else{
      if(!link?.accepted)invalid();
      switch(action){
        case 'invite': {
          const targets=online(code);
          if(!targets.length)throw Error('好友已离线');
          if(targets.some(other=>other.room===p.room))throw Error('已在同一房间');
          if(inviteFor(me,code)?.room===p.room)throw Error('已发送邀请函');
          const offer={id:randomUUID(),player:p,room:p.room,recipient:code,until:now+300000};
          invitations.set(me+code,offer);
          return refresh(code);
        }
        case 'decline':
          if(!msg.invite||inviteFor(code,me)?.id!==msg.invite)throw Error('邀请函已失效');
          invitations.delete(code+me);
          return refresh(me);
        case 'history':
          return send(p,{type:'friends',code,history:history.all(id).reverse()});
        case 'read':
          if(!Number.isSafeInteger(msg.through))invalid();
          if(db.prepare('UPDATE messages SET unread=0 WHERE link=? AND sender=? AND id<=? AND unread=1')
            .run(id,code,msg.through).changes)refresh(me);
          return;
        case 'chat': {
          if(mod.denied(p.user.owner,'mute'))throw Error('聊天已被禁言');
          const text=clean(msg.text,200);
          if(!text)throw Error('请输入消息');
          if(now-p.lastChat<400)throw Error('请稍后再发言');
          p.lastChat=now;
          const result=db.prepare('INSERT INTO messages(link,sender,text,at) VALUES(?,?,?,?)').run(id,me,text,now);
          db.prepare(`DELETE FROM messages WHERE link=? AND id<=
            (SELECT id FROM messages WHERE link=? ORDER BY id DESC LIMIT 1 OFFSET 100)`).run(id,id);
          const entry={id:result.lastInsertRowid,sender:me,text,at:now};
          for(const viewer of [...online(me),...online(code)]){
            // Only the two accounts receive this message. A local seat anchors
            // the bubble without matching by nickname or revealing a remote room.
            const player=viewer.room===p.room&&viewer.floor===p.floor?p.id:undefined;
            send(viewer,{type:'friends',code:viewer.code===me?code:me,entry,player});
          }
          return refresh(code);
        }
        default:invalid();
      }
    }
    refresh(me,code);
  }
  function handle(p,msg){
    try{
      receive(p,msg);
      if(['request','accept','cancel','remove','invite','chat'].includes(msg.action))
        send(p,{type:'friends',done:msg.action,code:msg.code});
    }catch(error){
      send(p,{type:'friends',error:error.code?'好友服务暂不可用':error.message,action:msg.action});
    }
  }
  function expire(){
    for(const [key,offer] of invitations){
      if(offer.until>Date.now())continue;
      invitations.delete(key);
      refresh(offer.recipient);
    }
  }
  return {update,destination,handle,expire,close:()=>db.close()};
}
