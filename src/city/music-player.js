import {audioType,mapTracks} from '../../shared/music.js';

// Shuffle once per round. Exclude the previous last song from the next start.
function shuffle(tracks,last){
  const list=tracks.slice();
  for(let i=list.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [list[i],list[j]]=[list[j],list[i]];
  }
  if(list.length>1&&list.at(-1)===last)list.reverse();
  return list;
}

export function musicPlayer(audio,official,changed){
  let source,library=[],bag=[],current,url,paused=false,blocked=false,hidden=false;
  function play(){
    if(!current||paused||hidden)return;
    const active=current;
    audio.play().catch(error=>{
      if(active!==current||error.name==='AbortError')return;
      // Browser autoplay policy is not a bad track. Retry the same song on input.
      if(error.name==='NotAllowedError'){blocked=true;changed();}
      else if(!audio.error)failed();
    });
  }
  function failed(){
    if(!current)return;
    library=library.filter(track=>track!==current);
    if(!library.length&&!current.official)library=official.slice();
    next();
  }
  function next(){
    audio.pause();
    if(url)URL.revokeObjectURL(url);
    url=null;
    if(!bag.length)bag=shuffle(library,current);
    current=bag.pop();
    if(current){
      if(!current.official)url=URL.createObjectURL(new Blob([current.bytes],{type:audioType(current.path)}));
      audio.src=url??current.path;
      play();
    }else{
      audio.removeAttribute('src');
      audio.load();
    }
    changed();
  }
  audio.onended=next;
  audio.onerror=()=>{if(audio.error)failed();};
  audio.onplaying=()=>{blocked=false;changed();};
  return {
    get current(){return current;},
    get paused(){return paused;},
    get blocked(){return blocked;},
    next,
    use(data){
      if(data===source)return;
      source=data;
      const files=data.files??{};
      const tracks=mapTracks(files).map(path=>({path,bytes:files[path],name:path.slice(4)}));
      // Do not mix official songs into a map playlist, even at round boundaries.
      library=tracks.length?tracks:official.slice();
      bag=[];
      next();
    },
    setPaused(value){
      paused=value;
      if(paused)audio.pause();else play();
      changed();
    },
    visibility(value){
      hidden=value;
      if(hidden)audio.pause();else play();
    },
    unlock(){
      if(blocked&&!paused&&!hidden){
        blocked=false;
        play();
      }
    }
  };
}
