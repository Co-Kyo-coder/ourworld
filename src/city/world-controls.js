import { MAX_MAP_BYTES,unpackMap } from '../../shared/owmap.js';
import { galleries } from '../../shared/stitch.js';
import { locale,t } from '../i18n.js';
import { downloadFile } from '../browser.js';
import { manageCreation } from './catalog.js';
import { size } from './file-size.js';
import { musicEditor } from './music-editor.js';
import { el,button,row,toast,confirmChange,filePicker } from './hud.js';

function failure(context,error){
  if(error.status===401)return context.expired();
  toast(error.status?error.message:t('暂时无法连接服务器'));
}

export async function downloadCreation(context,trigger,path,filename){
  trigger.disabled=true;
  try{
    const response=await manageCreation(context.id,path);
    const blob=await response.blob();
    if(!trigger.isConnected)return;
    downloadFile(filename,blob);
  }catch(error){
    if(trigger.isConnected)failure(context,error);
  }finally{trigger.disabled=false;}
}

function split(...children){
  const group=row(...children);
  group.classList.add('split-tabs');
  return group;
}

export function worldControls(context,item,refresh,mapLimit){
  const box=el('details',null,'world-controls');
  const panel=el('div',null,'world-options');
  box.append(el('summary',t('管理世界')),panel);
  const path='worlds/'+item.id;
  let busy=false;
  box.ontoggle=()=>{if(box.open&&!busy)load();};

  async function details(){
    const data=await (await manageCreation(context.id,path)).json();
    const current=data.versions.at(-1);
    if(!!data.archivedAt!==!!item.archivedAt || data.visibility!==item.visibility ||
      current.name!==item.name || current.sizeBytes!==item.sizeBytes){
      throw Object.assign(Error(t('世界状态已变化，请重新打开')),{status:409});
    }
    return data;
  }

  async function save(action,stamp,bytes){
    if(busy||!box.isConnected)return;
    busy=true;
    if(toggle)toggle.disabled=true;
    panel.replaceChildren(el('small',t('正在保存…')));
    try{
      await manageCreation(context.id,path+'/'+action,{stamp,bytes});
      if(box.isConnected)refresh(true);
    }catch(error){
      if(!box.isConnected)return;
      if(error.status===401)return context.expired();
      if(!box.open){
        failure(context,error);
        return refresh();
      }
      panel.replaceChildren(el('small',error.status?error.message:t('暂时无法连接服务器')),button(t('刷新列表'),()=>refresh()));
    }finally{
      busy=false;
      if(toggle)toggle.disabled=false;
    }
  }

  const privateMap=item.visibility==='private';
  const label=privateMap?t('设为公开'):t('设为非公开');
  const toggle=item.archivedAt?null:button(label,async()=>{
    toggle.disabled=true;
    try{
      const {stamp}=await details();
      if(!toggle.isConnected||busy)return;
      const warning=privateMap?t('公开后，所有玩家都能下载地图和开房。继续吗？'):
        t('非公开后仅你能开房。已下载的地图无法收回。继续吗？');
      if(await confirmChange(item.name+'\n'+warning+'\n'+t('更改世界后，原房间可继续游玩，但停止接待新玩家和修改挂画。'),label)){
        await save(privateMap?'public':'private',stamp);
      }
    }catch(error){
      if(!toggle.isConnected)return;
      failure(context,error);
      if(error.status===409)refresh();
    }finally{toggle.disabled=busy;}
  });

  async function load(){
    const pending=el('small',t('正在读取…'));
    panel.replaceChildren(pending);
    try{
      const data=await details();
      if(pending.isConnected)render(data);
    }catch(error){
      if(!pending.isConnected)return;
      if(error.status===401)return context.expired();
      if(error.status===409)return pending.replaceWith(button(error.message,()=>refresh()));
      pending.replaceWith(button(t('读取失败，点击重试'),load));
    }
  }

  function render({stamp,versions,slots,archivedAt}){
    const current=versions.at(-1);
    const title=el('b',t('当前版本 {version} · {count} 幅挂画',{version:current.version,count:current.paintings}));
    panel.replaceChildren(title);

    async function change(action,message,label,bytes){
      if(busy || !panel.isConnected || !await confirmChange(message,label) || !title.isConnected)return;
      await save(action,stamp,bytes);
    }

    async function update(file){
      if(file.size>MAX_MAP_BYTES)throw Error(t('地图包须小于等于 32 MiB'));
      const bytes=new Uint8Array(await file.arrayBuffer());
      if(!title.isConnected)return;
      let map;
      try{({map}=unpackMap(bytes));}catch{throw Error(t('无效的地图包'));}
      const ids=new Set(galleries(map).map(p=>p.id));
      const removed=slots.filter(slot=>!ids.has(slot.id));
      const lines=[t('更新为「{name}」 · {size}。保留地图 ID、可见性和相同展位 ID 的挂画。',{name:map.name,size:size(bytes.length)})];
      if(removed.length){
        lines.push(t('以下展位和挂画仅保留在旧版中'));
        for(const slot of removed)lines.push(slot.label+' ('+slot.id+')'+(slot.title?' · '+slot.title:''));
      }
      lines.push(t('原版本可在历史中恢复。'));
      await change('update',lines.join('\n'),t('确认更新'),bytes);
    }

    function exportsFor(version){
      const prefix=item.id+'-v'+version;
      return split(
        button(t('导出地图包'),e=>downloadCreation(context,e.currentTarget,path+'/map/'+version,prefix+'.owmap')),
        button(t('导出挂画'),e=>downloadCreation(context,e.currentTarget,path+'/art/'+version,prefix+'-art.json'))
      );
    }

    panel.append(exportsFor(current.version));
    if(archivedAt){
      panel.append(el('small',t('归档于 {date}',{date:new Date(archivedAt).toLocaleString(locale)})));
      if(item.reason!=='moderation'&&!item.blocked)panel.append(button(t('重新发布'),()=>change('publish',t('按原地图 ID 和原可见性重新发布这个世界？'),t('重新发布')),'gold'));
    }else{
      const upload=filePicker(t('上传新版'),'.owmap',update);
      panel.append(upload,
        el('small',t('更改世界后，原房间可继续游玩，但停止接待新玩家和修改挂画。')));
    }
    if(versions.length>1){
      const history=el('details',null,'world-history');
      history.append(el('summary',t('历史版本（{count}）',{count:versions.length-1})));
      for(const v of versions.slice(0,-1).reverse()){
        const line=el('section');
        line.append(el('b','V'+v.version+' · '+v.name),
          el('small',[v.createdAt?new Date(v.createdAt).toLocaleString(locale):null,size(v.sizeBytes),
            t('{count} 幅挂画',{count:v.paintings})].filter(Boolean).join(' · ')),exportsFor(v.version));
        if(!archivedAt && v.canRestore===false)line.append(el('small',t('仅模拟 Plus 可恢复最近 30 天内的 3 个旧版')));
        else if(!archivedAt)line.append(button(t('恢复此版本'),()=>change('restore/'+v.version,
          t('用 V{version} 的地图和挂画创建新版本？保留当前可见性，当前版本也将存入历史。',{version:v.version}),t('确认恢复'))));
        history.append(line);
      }
      panel.append(history);
    }
    if(!archivedAt)panel.append(button(t('撤下并归档'),()=>change('archive',
      t('撤下「{name}」后将停止开房。地图、挂画和版本历史会保留，可随时导出和重新发布。',{name:item.name}),t('确认撤下')),'archive-world'));
  }
  const music=item.archivedAt?null:button(t('地图音乐'),async()=>{
    music.disabled=true;
    try{
      const {stamp,versions}=await details();
      if(!music.isConnected||busy)return;
      const response=await manageCreation(context.id,path+'/map/'+versions.at(-1).version);
      const bytes=new Uint8Array(await response.arrayBuffer());
      if(!music.isConnected||busy)return;
      music.replaceWith(musicEditor(bytes,{limit:Math.max(item.sizeBytes,mapLimit),save:async next=>{
        if(busy||!box.isConnected)return;
        const message=t('将音乐保存为新版本（{size}）。现有房间沿用旧版，新房间使用新音乐。',{size:size(next.length)});
        if(await confirmChange(message,t('确认更新')))await save('update',stamp,next);
      }}));
    }catch(error){if(music.isConnected)failure(context,error);}
    finally{music.disabled=false;}
  });
  if(item.blocked&&privateMap&&toggle)toggle.disabled=true;
  return {box,toggle,music};
}
