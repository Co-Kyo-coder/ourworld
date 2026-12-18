import {MAX_MAP_BYTES,packMap,unpackMap} from '../../shared/owmap.js';
import {audioAccept,mapTracks,validateTrack} from '../../shared/music.js';
import {t} from '../i18n.js';
import {size} from './file-size.js';
import {el,button,row,toast} from './hud.js';

// Work on a copy. The active version changes only after the usual stamped update.
export function musicEditor(initial,{limit,changed,save,loading}){
  let {files}=unpackMap(initial);
  const original=JSON.parse(new TextDecoder().decode(files['map.json']));
  const panel=el('section',null,'music-editor');
  const total=el('small'),list=el('div',null,'track-list');
  const input=el('input');
  input.type='file';input.multiple=true;input.accept=audioAccept;input.hidden=true;
  const add=button(t('添加音乐'),()=>input.click());
  const submit=button(t('保存音乐'),()=>save(bytes),'gold');
  let bytes=initial;
  const status=el('small');
  status.setAttribute('role','status');
  panel.append(el('small',t('优先随机播放地图音乐。曲数不限，音频计入地图包总大小。')),
    el('small','MP3 · M4A · OGG · Opus · WAV · FLAC'),total,list,input,add,status);
  if(save)panel.append(submit);
  function render(){
    const paths=mapTracks(files);
    total.textContent=t('{count} 首 · 地图包 {size} / {limit}',{count:paths.length,size:size(bytes.length),limit:size(limit)});
    submit.disabled=bytes===initial||bytes.length>limit;
    list.replaceChildren();
    if(!paths.length)list.append(el('small',t('未添加音乐，将播放官方音乐。')));
    for(const path of paths){
      const remove=button(t('移除'),()=>{
        try{
          const next={...files};
          delete next[path];
          update(next);
        }catch(error){toast(error.message);}
      });
      remove.setAttribute('aria-label',t('移除')+' '+path.slice(4));
      list.append(row(el('span',path.slice(4)),el('small',size(files[path].length)),remove));
    }
  }
  function update(next){
    const packed=packMap(original,next);
    if(packed.length>limit&&packed.length>bytes.length)throw Error(t('地图包大小超过上限 · {size}',{size:size(limit)}));
    bytes=packed;
    files=next;
    changed?.(bytes);
    status.textContent='';
    render();
  }
  input.onchange=async()=>{
    const tracks=[...input.files];
    input.value='';
    if(!tracks.length)return;
    panel.inert=true;loading?.(true);
    try{
      if(tracks.reduce((s,f)=>s+f.size,bytes.length)>Math.min(MAX_MAP_BYTES,limit))
        throw Error(t('地图包大小超过上限 · {size}',{size:size(limit)}));
      const next={...files};
      const used=new Set(mapTracks(files).map(path=>path.toLowerCase()));
      for(const file of tracks){
        const name=file.name.trim(),dot=name.lastIndexOf('.');
        let path='bgm/'+name,index=2;
        while(used.has(path.toLowerCase()))path='bgm/'+name.slice(0,dot)+' ('+(index++)+')'+name.slice(dot);
        used.add(path.toLowerCase());
        const data=new Uint8Array(await file.arrayBuffer());
        validateTrack(path,data);
        next[path]=data;
      }
      if(panel.isConnected)update(next);
    }catch(error){status.textContent=error.message;}
    finally{panel.inert=false;loading?.(false);}
  };
  render();
  return panel;
}
