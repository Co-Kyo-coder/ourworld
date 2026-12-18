import { decodeImage } from '../browser.js';

// The browser HTTP cache retains compressed PNGs across maps and reloads.
// Share one pending request and decoded image per distinct live skin.
function sheetFor(hash,room,token,local){
  let sheet;
  async function load(){
    if(local)return decodeImage(local);
    const response=await fetch('/api/city/skins/'+hash,{headers:{'X-Room':room,'X-Owner':token}});
    if(!response.ok)throw Error('Skin unavailable');
    return decodeImage(await response.blob());
  }
  return ()=>sheet??=load().catch(error=>{sheet=null;throw error;});
}

export function roomSkins(token){
  let sent,sequence=0,activeRoom,active=new Map();

  function encode(message){
    if(!message.avatar){
      sent=null;
      return JSON.stringify(message);
    }
    const {sprite,...avatar}=message.avatar;
    if(sent?.sprite===sprite&&sent.hash){
      return JSON.stringify({...message,avatar:{...avatar,hash:sent.hash},skinSeq:sent.seq});
    }
    // Send the image and metadata atomically. A late acknowledgement for a
    // previous outfit must never associate its hash with a newer local PNG.
    sent={sprite,seq:++sequence};
    const header=JSON.stringify({...message,avatar,skinSeq:sent.seq});
    const png=Uint8Array.from(atob(sprite.slice(22)),c=>c.charCodeAt(0));
    return new Blob([header,'\0',png]);
  }

  function prepare({room,id,players}){
    // A pending fetch from the previous room may lose its authorization
    // during travel. Reuse the HTTP cache with the new room credentials.
    if(room!==activeRoom){
      active.clear();
      activeRoom=room;
    }
    const me=players.find(p=>p.id===id);
    if(sent&&me?.skinSeq===sent.seq)sent.hash=me.avatar.hash;
    else if(sent?.hash)sent=null;
    const next=new Map();
    for(const {avatar} of players){
      if(!avatar)continue;
      const {hash}=avatar;
      const local=sent?.hash===hash?sent.sprite:null;
      const load=next.get(hash)??active.get(hash)??sheetFor(hash,room,token,local);
      next.set(hash,load);
      avatar.load=load;
    }
    active=next;
  }
  return {encode,prepare};
}

// Replace records, don't patch fields: a floor change removes coordinates
// and switching to a built-in look removes the avatar entirely.
export function mergePlayers(players,{players:changed=[],left=[]}){
  const people=new Map(players.map(p=>[p.id,p]));
  for(const id of left)people.delete(id);
  for(const player of changed)people.set(player.id,player);
  return [...people.values()];
}
