const types={mp3:'audio/mpeg',ogg:'audio/ogg',opus:'audio/ogg',wav:'audio/wav',m4a:'audio/mp4',flac:'audio/flac'};
export const audioAccept=Object.keys(types).map(ext=>'.'+ext).join(',');
export const audioType=path=>types[path.split('.').at(-1).toLowerCase()];
export const isTrack=path=>path.startsWith('bgm/')&&Object.hasOwn(types,path.split('.').at(-1).toLowerCase());
export const mapTracks=files=>Object.keys(files).filter(isTrack);

// Only immediate children of bgm/ can be music. These names are also used by
// the offline extractor, so reject path components and Windows device names.
const encoder=new TextEncoder();
export function validateTrack(path,bytes){
  const name=path.slice(4);
  if(!isTrack(path)||encoder.encode(path).length>255||!/^[^ .][^<>:"/\\|?*\x00-\x1f]*\.[a-z0-9]+$/i.test(name)||
    /[<>:"/\\|?*\x00-\x1f]/.test(name)||/^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)){
    throw Error('无效的音乐文件名 · '+name);
  }
  const match=(i,s)=>[...s].every((c,j)=>bytes[i+j]===c.charCodeAt(0));
  function recognizable(){
    if(!(bytes instanceof Uint8Array)||bytes.length<12)return false;
    switch(audioType(path)){
      case 'audio/mpeg':{
        let i=0;
        if(match(0,'ID3')){
          i=10;
          for(let k=6;k<=9;k++)i+=(bytes[k]&127)*128**(9-k);
          if(bytes[5]&16)i+=10;
        }
        return bytes[i]===255&&(bytes[i+1]&0xe6)===0xe2&&(bytes[i+2]&12)!==12&&i+4<bytes.length;
      }
      case 'audio/wav':return match(0,'RIFF')&&match(8,'WAVE')&&bytes.length>44;
      case 'audio/mp4':return match(4,'ftyp')&&bytes.length>24;
      case 'audio/flac':return match(0,'fLaC')&&bytes.length>42;
      case 'audio/ogg':{
        const start=27+bytes[26];
        return match(0,'OggS')&&(match(start,'OpusHead')||match(start+1,'vorbis'));
      }
    }
  }
  if(!recognizable())throw Error('无法识别音乐文件 · '+name);
}
