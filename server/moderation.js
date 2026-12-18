import { createHash,randomUUID } from 'node:crypto';
import { REASONS,decisions } from '../shared/moderation.js';
import { clean } from './validation.js';
import { planError } from './plans.js';
import { avatarPng } from './player.js';

const hash=s=>createHash('sha256').update(s).digest('hex');
const alias=owner=>hash(owner).slice(0,24);
const guest=owner=>owner.startsWith('visitor:');
export const subject=p=>p.user?.owner??'visitor:'+p.id;
const artworkKey=art=>hash(art.pixels.toLowerCase());
// Word lists are immutable. Visibility changes replace the stored object.
const setKeys=new WeakMap();
export function setKey(set){
  if(!setKeys.has(set))setKeys.set(set,hash(JSON.stringify([set.words,set.translations])));
  return setKeys.get(set);
}
const itemKey=item=>item.hash??setKey(item);
const skinKey=skin=>hash(skin.sprite);
const invalid=()=>{throw planError('内容已变化或无法举报，请重新打开',409);};
function note(value,required=true){
  const text=clean(value,401);
  if(text.length>400 || (required&&!text))throw planError('请填写 1 至 400 字的说明',400);
  return text;
}

function worldEvidence(level){
  const {name,author,description}=level.map;
  return {owner:level.owner,title:name,key:level.hash,evidence:{author,description,version:level.history.length+1}};
}
function wordEvidence(set){
  if(!set?.owner)invalid();
  const {name,words,translations,languages}=set;
  return {owner:set.owner,title:name,key:setKey(set),evidence:{words,translations,languages}};
}
function artEvidence(level,point){
  if(typeof point!=='string'||!Object.hasOwn(level.art,point))invalid();
  const art=level.art[point];
  return {owner:level.owner,title:art.title,key:artworkKey(art),evidence:{...art,point},target:level.id};
}

// The room supplies the evidence. The client may identify a target but cannot
// choose its owner, submit a transcript or read another room's contents.
function snapshot(p,msg,wordSets){
  const {room}=p,level=room?.level;
  const {kind,target}=msg;
  if(!room || room.id!==msg.room || typeof target!=='string')invalid();
  if(kind==='world'){
    if(level.official||target!==level.id)invalid();
    return worldEvidence(level);
  }
  if(kind==='set'){
    if(target!==room.painting.settings.wordSet.id && target!==room.painting.currentSet)invalid();
    return wordEvidence(wordSets.get(target));
  }
  if(kind==='art'){
    if(level.official||msg.pixels!==level.art[target]?.pixels)invalid();
    return artEvidence(level,target);
  }
  if(kind==='chat'){
    const chat=room.recent?.find(m=>m.id===target&&m.at>Date.now()-600000);
    if(!chat)invalid();
    const {owner,name,text,at}=chat;
    return {owner,title:name,key:target,evidence:{text,at}};
  }
  if(kind==='held'){
    const now=Date.now();
    const held=room.recentHeld?.findLast(item=>item.target===target && item.expires>now &&
      item.viewers.has(p) && (msg.holdId===undefined ? item.art.pixels===msg.pixels : item.id===msg.holdId));
    if(!held || (msg.pixels!==undefined && held.art.pixels!==msg.pixels))invalid();
    const {art,owner,player}=held;
    return {owner,title:art.title,key:artworkKey(art),evidence:{...art,player}};
  }
  const other=room.players.get(target);
  if(!other)invalid();
  const owner=subject(other),title=other.name;
  if(kind==='name'&&msg.name===title)return {owner,title,key:hash(title),evidence:{}};
  if(kind==='skin'&&other.avatar&&other.profile&&msg.profile===other.profile){
    const sprite='data:image/png;base64,'+avatarPng(other.avatar).toString('base64');
    return {owner,title,key:hash(sprite),evidence:{sprite}};
  }
  invalid();
}

export function createModeration({ledger,levels,archives,wordSets,auth,plans,onChange}){
  const {db,holds}=ledger;
  db.exec(`
    CREATE TABLE IF NOT EXISTS reports(
      id TEXT PRIMARY KEY, kind TEXT, target TEXT, owner TEXT, title TEXT, fingerprint TEXT,
      evidence TEXT, at INTEGER, state TEXT DEFAULT 'pending', revision INTEGER DEFAULT 1,
      penalty TEXT, notice TEXT, appeal TEXT, ruling TEXT);
    CREATE TABLE IF NOT EXISTS flags(
      report TEXT, reporter TEXT, reason TEXT, detail TEXT, at INTEGER, PRIMARY KEY(report,reporter));
    CREATE TABLE IF NOT EXISTS reviews(report TEXT, actor TEXT, action TEXT, note TEXT, at INTEGER);
    CREATE INDEX IF NOT EXISTS reports_state ON reports(state,at);
    CREATE INDEX IF NOT EXISTS flags_reporter ON flags(reporter,at);
    CREATE INDEX IF NOT EXISTS reports_open ON reports(owner,kind,target,fingerprint) WHERE state='pending';
    CREATE INDEX IF NOT EXISTS reports_owner ON reports(owner) WHERE penalty IS NOT NULL;
    CREATE INDEX IF NOT EXISTS reviews_report ON reviews(report);
  `);
  // The immutable PNG lives in the account library. Keep the reviewed
  // metadata and both block keys even if the owner edits or unlists later.
  function skinEvidence({sprite,...metadata}){
    return {...metadata,imageId:hash(sprite),pngHash:hash(Buffer.from(sprite.slice(22),'base64'))};
  }
  function unpackEvidence(value){
    const {imageId,pngHash,...metadata}=JSON.parse(value);
    if(!imageId)return metadata;
    const sprite=auth.imageUrl?.(imageId);
    if(!sprite)throw planError('已保存的角色图无法解码',503);
    return {...metadata,sprite};
  }
  if(auth.imageUrl){
    const old=db.prepare(`SELECT rowid,evidence FROM reports WHERE rowid>? AND kind IN ('skin','workshopSkin')
      AND instr(evidence,'"sprite":')>0 ORDER BY rowid LIMIT 1`);
    const update=db.prepare('UPDATE reports SET evidence=? WHERE rowid=?');
    for(let row=old.get(0);row;row=old.get(row.rowid)){
      const data=JSON.parse(row.evidence);
      if(data.sprite&&auth.imageUrl(hash(data.sprite)))update.run(JSON.stringify(skinEvidence(data)),row.rowid);
    }
  }
  const restrictions=new Map();
  function indexRestriction({owner,penalty,fingerprint},apply){
    const key=JSON.stringify([owner,penalty]);
    let entries=restrictions.get(key);
    if(apply){
      if(!entries)restrictions.set(key,entries=new Set());
      entries.add(fingerprint);
    }else if(entries){
      entries.delete(fingerprint);
      if(!entries.size)restrictions.delete(key);
    }
  }
  const active="state IN ('actioned','appealed','upheld')";
  const fields='id,kind,target,owner,title,at,state,revision,penalty,notice,appeal,ruling';
  // Copies keep their own visibility and ownership. Only the reviewed listing
  // is withdrawn permanently, the other copies are filtered while blocked.
  const blocks={world:new Set(),set:new Set(),workshopSkin:new Set()};
  const blockedPngs=new Set();
  function setBlock({kind,fingerprint,evidence},apply){
    const update=apply?'add':'delete';
    if(kind!=='workshopSkin')blocks[kind][update](fingerprint);
    if(kind==='workshopSkin'){
      // Saved skin IDs hash the data URL. Room avatars hash raw PNG bytes.
      // Index both once per decision instead of encoding every player's PNG.
      const data=JSON.parse(evidence);
      const {imageId,pngHash}=data.imageId?data:skinEvidence(data);
      blocks.workshopSkin[update](imageId);
      blockedPngs[update](pngHash);
    }
  }
  function restrict(item){
    indexRestriction(item,true);
    if(item.penalty==='block')setBlock(item,true);
  }
  const liveReports=db.prepare(`SELECT id,kind,owner,penalty,fingerprint,
    CASE WHEN penalty='block' AND kind='workshopSkin' THEN evidence END evidence FROM reports WHERE ${active}`);
  for(const item of liveReports.iterate())restrict(item);
  const blocked=item=>!item.official&&item.id!=='system'&&(item.hash?
    blocks.world.has(item.hash):blocks.set.size>0&&blocks.set.has(setKey(item)));
  const blockedSkin=id=>blocks.workshopSkin.has(id);
  const blockedAvatar=avatar=>!!avatar&&blockedPngs.has(avatar.hash);
  function denied(owner,penalty,key){
    const entries=restrictions.get(JSON.stringify([owner,penalty]));
    return !!entries&&(!key||entries.has(key));
  }
  const removed=id=>holds.get(id)?.reason==='moderation';
  const removedSkin=(owner,id)=>denied(owner,'remove',id)||denied(owner,'block',id);
  const publicSkin=(owner,id,image)=>!denied(owner,'skin')&&!removedSkin(owner,id)&&!blockedSkin(image);
  function sharedSkin(token){
    const source=auth.sharedSkin(token);
    if(source&&publicSkin(source.owner,source.id,source.image))return source;
  }
  function sharedSkins(viewer,query){
    return auth.sharedSkins(viewer,publicSkin,query)
      .map(({owner,imported,skinId,image,...skin})=>({...skin,owner:owner===viewer,imported:!!imported}));
  }
  const hidden=(owner,art)=>!!art&&denied(owner,'hide',artworkKey(art));
  function visibleArt(level){
    if(!restrictions.size)return level.art;
    return Object.fromEntries(Object.entries(level.art).filter(([,art])=>!hidden(level.owner,art)));
  }
  function upload(owner){
    if(denied(owner,'freeze'))throw planError('上传已冻结，请查看账号中的处理通知',403);
  }
  function verify(owner,item){
    upload(owner);
    if(item&&blocked(item))throw planError('该作品已被封锁',403);
    if(item&&denied(owner,'remove',itemKey(item)))throw planError('作品已下架，可在账号中申诉',403);
  }
  function verifySkin(owner,id,sharing,image=id){
    if(blockedSkin(image))throw planError('该作品已被封锁',403);
    if(sharing&&removedSkin(owner,id))throw planError('作品已下架，可在账号中申诉',403);
  }
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const result=fn();db.exec('COMMIT');return result;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }
  function report(p,msg){
    if(typeof msg.reason!=='string'||!Object.hasOwn(REASONS,msg.reason))invalid();
    if(!p.room||msg.room!==p.room.id)invalid();
    const evidence=msg.source==='community'?publicEvidence(msg):snapshot(p,msg,wordSets);
    if((msg.kind==='art'||msg.kind==='held')&&hidden(evidence.owner,evidence.evidence))invalid();
    return file(subject(p),msg,evidence,false);
  }
  function catalog(){
    const items=[];
    for(const level of levels.values()){
      if(level.official||level.visibility!=='public'||blocked(level))continue;
      items.push({kind:'world',target:level.id,title:level.map.name,stamp:level.stamp});
      for(const [point,art] of Object.entries(visibleArt(level))){
        items.push({kind:'art',target:level.id,point,title:level.map.name+' · '+art.title,stamp:level.stamp});
      }
    }
    for(const {id,name} of wordSets.list())if(id!=='system')items.push({kind:'set',target:id,title:name});
    for(const {id,name} of sharedSkins())items.push({kind:'workshopSkin',target:id,title:name});
    return items;
  }
  // Only public listings can be reported from another room or inspected by
  // staff. Resolve both paths here so neither can read a private word list.
  function publicEvidence(msg,staff=false){
    if(typeof msg?.target!=='string')invalid();
    if(msg.kind==='set')return wordEvidence(wordSets.accessible(msg.target));
    if(msg.kind==='workshopSkin'){
      const source=sharedSkin(msg.target);
      if(!source)invalid();
      const evidence=auth.skin(source.owner,source.id);
      return {owner:source.owner,title:evidence.name,key:source.id,evidence};
    }
    const level=levels.get(msg.target);
    if(!level||level.official||level.visibility!=='public'||blocked(level)||level.stamp!==msg.stamp)invalid();
    if(msg.kind==='world')return worldEvidence(level);
    if(staff&&msg.kind==='art'){
      const data=artEvidence(level,msg.point);
      if(!hidden(level.owner,data.evidence))return data;
    }
    invalid();
  }
  function inspect(actor,msg){
    return file('staff:'+actor,{...msg,reason:'other'},publicEvidence(msg,true),true);
  }
  function file(reporter,msg,data,staff){
    const {owner,title,key,evidence,target=msg.target}=data;
    const now=Date.now();
    if(owner===reporter)throw planError('不能举报自己的内容',400);
    const existing=db.prepare("SELECT id FROM reports WHERE owner=? AND kind=? AND target=? AND fingerprint=? AND state='pending'")
      .get(owner,msg.kind,target,key);
    const id=existing?.id??randomUUID();
    if(staff&&existing)return id;
    const detail=note(msg.detail,msg.reason==='other');
    const stored=msg.kind==='workshopSkin'||msg.kind==='skin'&&auth.imageUrl?.(key)?skinEvidence(evidence):evidence;
    if(db.prepare('SELECT 1 FROM flags WHERE report=? AND reporter=?').get(id,reporter))throw planError('你已举报过这项内容');
    if(!staff&&db.prepare('SELECT count(*) n FROM flags WHERE reporter=? AND at>?').get(reporter,now-3600000).n>=12)
      throw planError('举报过于频繁，请稍后再试',429);
    transaction(()=>{
      if(!existing)db.prepare('INSERT INTO reports(id,kind,target,owner,title,fingerprint,evidence,at) VALUES(?,?,?,?,?,?,?,?)')
        .run(id,msg.kind,target,owner,title,key,JSON.stringify(stored),now);
      else db.prepare('UPDATE reports SET revision=revision+1 WHERE id=?').run(id);
      db.prepare('INSERT INTO flags VALUES(?,?,?,?,?)').run(id,reporter,msg.reason,detail,now);
    });
    return id;
  }
  function mine(owner){
    const notices=db.prepare('SELECT id,kind,title,state,penalty,notice,ruling,revision FROM reports WHERE owner=? AND penalty IS NOT NULL ORDER BY rowid DESC').all(owner);
    const sent=db.prepare('SELECT r.id,r.kind,r.title,r.state FROM flags f JOIN reports r ON r.id=f.report WHERE f.reporter=? ORDER BY f.at DESC LIMIT 20')
      .all(owner).map(r=>({...r,state:['pending','dismissed'].includes(r.state)?r.state:'actioned'}));
    return notices.length||sent.length?{moderation:{notices,sent}}:{};
  }
  function list(filter,offset){
    const counts=db.prepare("SELECT sum(state='pending') pending,sum(state='appealed') appealed,count(*) total FROM reports").get();
    const where=filter==='closed'?"state NOT IN ('pending','appealed')":filter==='appealed'?"state='appealed'":"state='pending'";
    const rows=db.prepare(`SELECT id,kind,title,state,at,
      (SELECT count(*) FROM flags WHERE report=r.id) n,
      EXISTS(SELECT 1 FROM flags WHERE report=r.id AND reason='safety') urgent
      FROM reports r WHERE ${where} ORDER BY urgent DESC,at ${filter==='closed'?'DESC':'ASC'},id LIMIT 21 OFFSET ?`).all(offset);
    return {counts,more:rows.length>20,rows:rows.slice(0,20)};
  }
  function get(id){
    const item=db.prepare('SELECT '+fields+',fingerprint,evidence FROM reports WHERE id=?').get(id);
    if(!item)throw planError('举报记录不存在',404);
    return item;
  }
  function details(id){
    const {owner,fingerprint,evidence,...item}=get(id);
    const flags=db.prepare("SELECT reason,detail,at,CASE WHEN reporter LIKE 'staff:%' THEN substr(reporter,7) END staff FROM flags WHERE report=? ORDER BY at").all(id);
    const reviews=db.prepare('SELECT actor,action,note,at FROM reviews WHERE report=? ORDER BY rowid').all(id);
    return {...item,guest:guest(owner),account:guest(owner)?null:alias(owner),evidence:unpackEvidence(evidence),flags,reviews};
  }
  function mapEvidence(id){
    const item=get(id);
    if(item.kind!=='world')invalid();
    const level=levels.get(item.target)??archives.get(item.target);
    const version=level&&[level,...level.history].find(v=>v.hash===item.fingerprint);
    if(!version||level.owner!==item.owner)invalid();
    return {id:level.id,version};
  }
  function review(actor,body,appealing=false){
    if(typeof body?.id!=='string'||typeof body.action!=='string')invalid();
    const r=get(body.id),{action}=body;
    if(r.revision!==body.revision)throw planError('审核记录已变化，请刷新');
    const reason=note(body.note);
    if(appealing){
      if(r.owner!==actor||action!=='appeal'||r.state!=='actioned')throw planError('无法申诉',403);
      actor=alias(actor);
    }else if(!decisions({...r,guest:guest(r.owner)}).includes(action))invalid();
    const apply=r.state==='pending'&&action!=='dismiss';
    const release=action==='release';
    const penalty=apply?action:r.penalty;
    const state=({dismiss:'dismissed',appeal:'appealed',release:'released',uphold:'upheld'})[action]??'actioned';
    const takeDown=penalty==='remove'||penalty==='block';
    const skin=r.kind==='workshopSkin';
    if(apply){
      const restricted=takeDown?
        blocks[r.kind].has(skin?skinKey(unpackEvidence(r.evidence)):r.fingerprint)||(skin?removedSkin(r.owner,r.fingerprint):removed(r.target)):
        denied(r.owner,penalty,penalty==='hide'?r.fingerprint:null);
      if(restricted)throw planError('该内容或账号已受限制');
    }
    const remove=takeDown&&(apply||release);
    if((takeDown||penalty==='freeze'||penalty==='hide')&&(apply||release)&&plans.writing(r.owner))
      throw planError('正在保存，请稍后再试');
    const level=levels.get(r.target)??archives.get(r.target);
    if(remove&&apply&&skin){
      // An author may unshare while a report is pending. Check the saved
      // version, including names and actions, before applying the decision.
      if(JSON.stringify(auth.skin(r.owner,r.fingerprint))!==JSON.stringify(unpackEvidence(r.evidence)))invalid();
    }else if(remove&&apply){
      const item=r.kind==='world'?level:wordSets.stored(r.target);
      if(!item||item.owner!==r.owner||itemKey(item)!==r.fingerprint)invalid();
    }
    const previous=holds.get(r.target);
    const at=Date.now();
    const hold=remove&&!skin?{id:r.target,owner:r.owner,reason:apply?'moderation':'released',at:previous?.at??level?.archivedAt??at}:null;
    transaction(()=>{
      db.prepare('UPDATE reports SET state=?,revision=revision+1,penalty=?,notice=?,appeal=?,ruling=? WHERE id=?')
        .run(state,penalty,r.state==='pending'?reason:r.notice,appealing?reason:r.appeal,release||action==='uphold'?reason:r.ruling,r.id);
      db.prepare('INSERT INTO reviews VALUES(?,?,?,?,?)').run(r.id,actor,action,reason,at);
      if(hold)db.prepare('INSERT OR REPLACE INTO holds VALUES(?,?,?,?)').run(hold.id,hold.owner,hold.at,hold.reason);
    });
    if(hold)holds.set(hold.id,hold);
    if(apply)restrict({...r,penalty});
    if(release){
      indexRestriction(r,false);
      if(penalty==='block')setBlock(r,false);
    }
    if(apply||release)onChange({...r,penalty,notice:apply?reason:r.notice},apply);
  }
  const pending=()=>db.prepare("SELECT count(*) n FROM reports WHERE state IN ('pending','appealed')").get().n;
  return {report,mine,list,details,mapEvidence,review,denied,removed,hidden,visibleArt,upload,verify,pending,catalog,inspect,
    blocked,blockedSkin,blockedAvatar,removedSkin,verifySkin,skinKey,sharedSkin,sharedSkins};
}
