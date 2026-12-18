import { randomInt } from 'node:crypto';
import { PUBLIC_TARGET } from '../shared/owmap.js';
import { buildLayout } from '../shared/stitch.js';
import { createPainting } from './painting.js';

const ROOM_LIMIT=64;
export const owns=(level,key)=>!!key && level.owner===key;

// Room numbers start with a digit. Map IDs start with a letter, so a stale
// invitation can never silently create a replacement room.
function roomNumber(visibility){
  const digits=()=>randomInt(100_000_000,1_000_000_000);
  return visibility==='public'?String(digits()):String(digits())+digits();
}

function describe(level,key){
  const {name,author='',description='',arrival}=level.map;
  return {id:level.id,name,author,description,arrival,visibility:level.visibility,
    owner:owns(level,key),official:!!level.official};
}

export function roomDirectory(levels,capacity,send,wordSets,blocked){
  const rooms=new Map();
  const live=level=>levels.get(level.id)===level&&!blocked(level);
  const availableMap=(level,key)=>!blocked(level)&&(level.visibility==='public'||owns(level,key));
  let nextMap=0;

  function listMaps(key){
    return [...levels.values()].filter(level=>availableMap(level,key)).map(level=>({
      ...describe(level,key),...(level.official?{preview:level.preview.url}:level.visibility==='public'&&{stamp:level.stamp})
    }));
  }

  function listRooms(key){
    return [...rooms.values()].filter(r=>live(r.level)&&r.visibility==='public'&&
      [...r.players.values()].some(p=>!p.offline||key&&p.owner===key)).map(r=>({
      ...describe(r.level,key),id:r.id,mapId:r.level.id,mapVisibility:r.level.visibility,
      visibility:r.visibility,count:r.players.size,capacity:r.capacity,active:r.painting.active,paintMode:r.painting.mode,
      ...(key&&[...r.players.values()].some(p=>p.owner===key&&p.offline)&&{resume:true})
    }));
  }

  function create(level,visibility,current){
    if(rooms.size>=ROOM_LIMIT && current?.players.size!==1)throw Error('服务器暂时已满');
    let id;
    do{id=roomNumber(visibility);}while(rooms.has(id));
    const players=new Map();
    const painting=createPainting({players,send,wordSets,limit:capacity});
    // Map preserves arrival order. Leaving hands control to the oldest remaining member.
    const room={id,level,visibility,players,painting,capacity,layout:buildLayout(level.map),
      get settings(){return {...painting.settings,capacity:this.capacity,limit:capacity};},
      setCapacity(size){
        if(!Number.isInteger(size)||size<Math.min(2,capacity)||size>capacity)throw Error('房间人数上限无效');
        if(size<players.size)throw Error('人数上限不能少于当前房间人数');
        this.capacity=size;
      },
      get hostId(){return players.keys().next().value;}
    };
    rooms.set(id,room);
    return room;
  }

  function choose(target,visibility,current,key,replaces){
    const canJoin=r=>r===current || r.players.size<r.capacity || [...r.players.values()].some(replaces);
    if(visibility!==undefined){
      if(!['public','private'].includes(visibility))throw Error('房间可见性无效');
      const level=levels.get(target);
      if(!level||!availableMap(level,key))throw Error('地图不存在或没有开房权限');
      return create(level,visibility,current);
    }
    const exact=rooms.get(target);
    if(exact){
      if(!live(exact.level) && exact!==current)throw Error('房间已停止接待新玩家');
      if(!canJoin(exact))throw Error('房间已满');
      return exact;
    }
    const match=!target||target===PUBLIC_TARGET;
    const level=levels.get(target);
    if(!match&&(!level||!availableMap(level,key)))throw Error('找不到目的地，房间可能已关闭');
    for(const r of rooms.values()){
      if(live(r.level) && r.visibility==='public' && (match||r.level===level) && !r.painting.active &&
         canJoin(r) && [...r.players.values()].some(p=>!p.offline||replaces(p)))return r;
    }
    if(level)return create(level,level.visibility,current);
    const pool=[...levels.values()].filter(m=>availableMap(m));
    if(!pool.length)throw Error('没有可用的公开地图');
    return create(pool[nextMap++%pool.length],'public',current);
  }

  // Private packages can be rendered by a current participant, even when
  // the author opened a public room. Membership grants no publishing rights.
  function canRead(level,key,roomId){
    if(live(level) && availableMap(level,key))return true;
    const room=rooms.get(roomId);
    return !!key && room?.level===level && !blocked(level) && [...room.players.values()].some(p=>!p.offline&&p.owner===key);
  }
  return {rooms,listRooms,listMaps,choose,canRead};
}
