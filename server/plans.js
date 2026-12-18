import { DatabaseSync } from 'node:sqlite';
import { createHash,randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { FRAME, HD_FRAME } from '../shared/avatar.js';

const MiB=1024**2, day=86400000;
export const FREE={worlds:2,single:16*MiB,bytes:32*MiB,sets:5,avatarFrame:FRAME};
export const PLUS={worlds:8,single:32*MiB,bytes:256*MiB,sets:30,avatarFrame:HD_FRAME};
const ref=owner=>createHash('sha256').update(owner).digest('hex').slice(0,24);
const newest=(a,b)=>(b.createdAt??0)-(a.createdAt??0)||a.id.localeCompare(b.id);

export function planError(message,status=409){
  return Object.assign(Error(message),{status});
}

export function openLedger(directory){
  const db=new DatabaseSync(directory?join(directory,'plans.sqlite'):':memory:');
  db.exec(`
    CREATE TABLE IF NOT EXISTS grants(owner TEXT PRIMARY KEY, until INTEGER, pinned TEXT, protected TEXT);
    CREATE TABLE IF NOT EXISTS holds(id TEXT PRIMARY KEY, owner TEXT, at INTEGER, reason TEXT);
    CREATE TABLE IF NOT EXISTS audit(actor TEXT, account TEXT, action TEXT, at INTEGER, until INTEGER, archived INTEGER);
  `);
  const grants=new Map(db.prepare('SELECT * FROM grants').all().map(g=>
    [g.owner,{until:g.until,pinned:JSON.parse(g.pinned),protected:JSON.parse(g.protected)}]));
  const holds=new Map(db.prepare('SELECT * FROM holds').all().map(row=>[row.id,row]));
  function write(owner,grant,changes,actor,action){
    const at=Date.now();
    db.exec('BEGIN IMMEDIATE');
    try{
      if(grant)db.prepare('INSERT OR REPLACE INTO grants VALUES(?,?,?,?)')
        .run(owner,grant.until,JSON.stringify(grant.pinned),JSON.stringify(grant.protected));
      else db.prepare('DELETE FROM grants WHERE owner=?').run(owner);
      for(const {id,reason} of changes){
        if(reason)db.prepare('INSERT INTO holds VALUES(?,?,?,?)').run(id,owner,at,reason);
        else db.prepare('DELETE FROM holds WHERE id=? AND owner=?').run(id,owner);
      }
      db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?)')
        .run(actor,ref(owner),action,at,grant?.until??0,changes.filter(c=>c.reason).length);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    if(grant)grants.set(owner,grant);
    else grants.delete(owner);
    for(const {id,reason} of changes){
      if(reason)holds.set(id,{owner,at,reason});
      else holds.delete(id);
    }
  }
  return {db,grants,holds,write,close:()=>db.close(),
    audit:()=>db.prepare('SELECT * FROM audit ORDER BY rowid DESC LIMIT 50').all()};
}

export function createPlans({enabled,ledger,levels,archives,wordSets,incomplete,retire,wordsChanged}){
  const {grants,holds,write}=ledger;
  // Serialize each author's uploads and quota changes through commit.
  // Other authors can still publish in parallel.
  const busy=new Set();
  // Expiring a world snapshots its artwork. Wait for queued frame writes
  // as well as HTTP uploads so an acknowledged painting cannot be lost.
  const writing=owner=>busy.has(owner)||[...levels.values()].some(l=>l.owner===owner&&l.saving);
  const broken=owner=>incomplete.has(null)||incomplete.has(owner);
  function inventory(owner){
    const worlds=[...levels.values()].filter(l=>l.owner===owner);
    const sets=wordSets.owned(owner).filter(s=>!holds.has(s.id));
    const bytes=worlds.reduce((sum,l)=>sum+l.sizeBytes,0);
    return {worlds,sets,bytes};
  }
  function excess(owner,grant){
    const {worlds,sets}=inventory(owner);
    const priority=item=>grant.protected.some(saved=>saved.id===item.id)?2:grant.pinned.includes(item.id)?1:0;
    const order=(a,b)=>priority(b)-priority(a)||newest(a,b);
    let count=0,bytes=0;
    const maps=worlds.sort(order).filter(l=>{
      const baseline=grant.protected.find(saved=>saved.id===l.id);
      if((!baseline || l.sizeBytes>Math.max(FREE.single,baseline.sizeBytes)) &&
        (count>=FREE.worlds || l.sizeBytes>FREE.single || bytes+l.sizeBytes>FREE.bytes))return true;
      count++;
      bytes+=l.sizeBytes;
      return false;
    });
    const lists=sets.sort(order).filter((s,i)=>i>=FREE.sets&&priority(s)!==2);
    return [...maps,...lists].map(item=>item.id);
  }
  function expire(owner,actor){
    const grant=grants.get(owner);
    if(!grant || broken(owner) || writing(owner))throw planError('账号繁忙或存档不完整，请稍后再试');
    const ids=excess(owner,grant);
    // Commit the whole downgrade before changing the live directories.
    write(owner,null,ids.map(id=>({id,reason:'downgrade'})),actor,'expire');
    for(const id of ids){
      const level=levels.get(id);
      if(level){
        levels.delete(id);
        archives.set(id,{...level,stamp:randomUUID(),archivedAt:holds.get(id).at});
        retire(level);
      }else wordsChanged(id);
    }
  }
  function tick(){
    if(!enabled)return;
    for(const [owner,grant] of grants){
      if(grant.until<=Date.now()&&!writing(owner)&&!broken(owner))expire(owner,'system');
    }
  }
  const isPlus=owner=>grants.get(owner)?.until>Date.now();
  // During open testing all signed-in players can use both resolutions.
  const avatarFrame=owner=>!enabled||isPlus(owner)?PLUS.avatarFrame:FREE.avatarFrame;
  function status(owner){
    if(!enabled)return;
    const g=grants.get(owner);
    const plus=isPlus(owner);
    return {tier:plus?'plus':'free',limits:plus?PLUS:FREE,until:g?.until??null,
      pinned:g?.pinned??[],protected:g?.protected.map(item=>item.id)??[],willArchive:g&&!broken(owner)?excess(owner,g):[]};
  }
  function change(owner,actor,body){
    if(!enabled)throw planError('模拟会员未启用',403);
    if(writing(owner)||broken(owner))throw planError('账号繁忙或存档不完整，请稍后再试');
    const current=grants.get(owner);
    if(body.until!==(current?.until??null))throw planError('账号状态已变化，请刷新');
    if(body.action==='expire' && current){
      if(JSON.stringify(body.expected)!==JSON.stringify(excess(owner,current)))throw planError('账号状态已变化，请刷新');
      return expire(owner,actor);
    }
    if(body.action!=='grant'||!Number.isInteger(body.days)||body.days<1||body.days>365)throw planError('无效的会员操作',400);
    const grant=current??{protected:[],pinned:[]};
    // Existing over-limit creations predate this trial. Protect them on expiry.
    if(!current){
      const {worlds,sets,bytes}=inventory(owner);
      if(worlds.length>FREE.worlds||bytes>FREE.bytes||worlds.some(l=>l.sizeBytes>FREE.single))
        grant.protected.push(...worlds.map(({id,sizeBytes})=>({id,sizeBytes})));
      if(sets.length>FREE.sets)grant.protected.push(...sets.map(({id})=>({id})));
    }
    write(owner,{...grant,until:Math.max(Date.now(),grant.until??0)+body.days*day},[],actor,current?'extend':'grant');
  }
  function check(owner,kind,size=0,old=0){
    if(!enabled){
      if(size>Math.max(old,FREE.single))throw planError('地图包须小于等于 16 MiB',413);
      return;
    }
    if(broken(owner))throw planError('作品数据暂时无法完整读取',503);
    const grant=grants.get(owner);
    if(grant && grant.until<=Date.now())throw planError('账号状态已变化，请刷新');
    const limits=grant?PLUS:FREE;
    const {worlds,sets,bytes}=inventory(owner);
    if(kind==='set'){
      if(sets.length>=limits.sets)throw planError('已达到当前方案的词集数量上限');
      return;
    }
    if(kind==='archive'){
      const manual=[...archives.values()].filter(l=>l.owner===owner&&!holds.has(l.id)&&l.archivedAt>Date.now()-7*day);
      if(manual.length>=2)throw planError('主动归档已满，请先重新发布一个归档世界');
      return;
    }
    if(!old && worlds.length>=limits.worlds)throw planError('已达到当前方案的世界数量上限');
    if(size>old && worlds.length>limits.worlds)throw planError('超额期间只能更新为相同或更小的地图包');
    if(size>limits.single && size>old)throw planError(limits===FREE?'地图包须小于等于 16 MiB':'地图包须小于等于 32 MiB',413);
    if(size>old && bytes+size-old>limits.bytes)throw planError('已达到当前方案的地图总容量上限');
  }
  function canRestore(level,index){
    if(!enabled)return true;
    const g=grants.get(level.owner);
    const version=level.history[index];
    return !!version && g?.until>Date.now() && index>=level.history.length-3 &&
      (version.replacedAt??level.history[index+1]?.createdAt??level.createdAt??0)>Date.now()-30*day;
  }
  function prefer(owner,id,on){
    const grant=grants.get(owner);
    const item=levels.get(id)??wordSets.get(id);
    if(!enabled||!grant||!item||item.owner!==owner||typeof on!=='boolean')throw planError('无法设置优先保留');
    const pinned=grant.pinned.filter(v=>v!==id);
    if(on){
      const map=levels.has(id);
      if(item.sizeBytes>FREE.single || pinned.filter(v=>map?levels.has(v):wordSets.get(v)).length>=(map?FREE.worlds:FREE.sets))
        throw planError('已超出免费保留范围');
      pinned.push(id);
      if(excess(owner,{...grant,pinned}).includes(id))throw planError('已超出免费保留范围');
    }
    write(owner,{...grant,pinned},[],ref(owner),'prefer');
  }
  function hold(owner,id,reason){
    const g=grants.get(owner);
    const grant=g && {...g,pinned:g.pinned.filter(v=>v!==id),protected:g.protected.filter(v=>v.id!==id)};
    write(owner,grant,[{id,reason}],ref(owner),reason?'archive':'restore');
  }
  return {tick,change,status,avatarFrame,check,busy,writing,canRestore,prefer,hold,broken};
}
