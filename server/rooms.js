import { randomInt } from 'node:crypto';
import { PUBLIC_TARGET } from '../shared/owmap.js';
import { createPainting } from './painting.js';

const ROOM_LIMIT=64;
export const owns=(level,key)=>!!key && level.owner===key;
const availableMap=(level,key)=>level.visibility==='public'||owns(level,key);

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

export function roomDirectory(levels,capacity,send,wordSets){
  const rooms=new Map();
  let nextMap=0;

  function listMaps(key){
    return [...levels.values()].filter(level=>availableMap(level,key)).map(level=>describe(level,key));
  }

  function listRooms(key){
    return [...rooms.values()].filter(r=>r.visibility==='public').map(r=>({
      ...describe(r.level,key),id:r.id,mapId:r.level.id,mapVisibility:r.level.visibility,
      visibility:r.visibility,count:r.players.size,capacity,active:r.painting.active,paintMode:r.painting.mode
    }));
  }

  function create(level,visibility,current){
    if(rooms.size>=ROOM_LIMIT && current?.players.size!==1)throw Error('服务器暂时已满');
    let id;
    do{id=roomNumber(visibility);}while(rooms.has(id));
    const players=new Map();
    const painting=createPainting({players:()=>players.values(),send,wordSets});
    // Map preserves arrival order. Leaving hands control to the oldest remaining member.
    const room={id,level,visibility,players,painting,
      get hostId(){return players.keys().next().value;}
    };
    rooms.set(id,room);
    return room;
  }

  function choose(target,visibility,current,key){
    const canJoin=r=>r===current || r.players.size<capacity;
    if(visibility!==undefined){
      if(!['public','private'].includes(visibility))throw Error('房间可见性无效');
      const level=levels.get(target);
      if(!level||!availableMap(level,key))throw Error('地图不存在或没有开房权限');
      return create(level,visibility,current);
    }
    const exact=rooms.get(target);
    if(exact){
      if(!canJoin(exact))throw Error('房间已满');
      return exact;
    }
    const match=!target||target===PUBLIC_TARGET;
    const level=levels.get(target);
    if(!match&&(!level||!availableMap(level,key)))throw Error('找不到目的地，房间可能已关闭');
    for(const r of rooms.values()){
      if(r.visibility==='public' && (match||r.level===level) && canJoin(r))return r;
    }
    if(level)return create(level,level.visibility,current);
    const pool=[...levels.values()].filter(m=>m.visibility==='public');
    if(!pool.length)throw Error('没有可用的公开地图');
    return create(pool[nextMap++%pool.length],'public',current);
  }

  // Private packages can be rendered by a current participant, even when
  // the author opened a public room. Membership grants no publishing rights.
  function canRead(level,key,roomId){
    if(availableMap(level,key))return true;
    const room=rooms.get(roomId);
    return !!key && room?.level===level && [...room.players.values()].some(p=>p.owner===key);
  }
  return {rooms,listRooms,listMaps,choose,canRead};
}
