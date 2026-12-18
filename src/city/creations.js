import { t,wordLanguages,locale } from '../i18n.js';
import { myCreations,manageCreation } from './catalog.js';
import { button,el,icon,row,confirmChange,toast } from './hud.js';
import { copyText,toggleCreation } from './travel.js';
import { worldControls,downloadCreation } from './world-controls.js';
import { mapSnapshot } from './map-snapshot.js';
import { size } from './file-size.js';
import { skinCards } from './skin-cards.js';

// Each load owns a distinct placeholder. Changing tabs, closing the dialog
// or replacing the account detaches it, including while a retry is pending.
export async function loadCreations(target,{id,expired},render){
  const pending=el('small',t('正在读取…'));
  pending.setAttribute('role','status');
  target.replaceChildren(pending);
  try{
    const data=await myCreations(id);
    if(pending.isConnected)pending.replaceWith(...render(data));
  }catch(error){
    if(!pending.isConnected)return;
    if(error.status===401)return expired();
    pending.replaceWith(button(t('读取失败，点击重试'),()=>loadCreations(target,{id,expired},render)));
  }
}

function allowance(usage,plan){
  const block=el('section',null,'allowance');
  const {worlds,single,bytes,sets,avatarFrame}=plan.limits;
  const plus=plan.tier==='plus';
  block.append(el('strong',plus?t('模拟 Plus · 不扣费'):t('免费账号 · 内测')),
    el('small',t('世界 {a}/{b} · 词集 {c}/{d}',{a:usage.worldCount,b:worlds,c:usage.wordSetCount,d:sets})),
    el('small',t('角色每帧最高 {size} × {size} 像素',{size:avatarFrame})));
  const meter=el('progress');
  meter.max=bytes;
  meter.value=usage.totalBytes;
  meter.setAttribute('aria-label',t('地图包总计'));
  block.append(meter,el('small',t('剩余 {remaining} / {total} · 单图 {single}',{
    remaining:size(Math.max(0,bytes-usage.totalBytes)),total:size(bytes),single:size(single)})));
  if(plus){
    block.append(el('small',t('到期时间 {date}',{date:new Date(plan.until).toLocaleString(locale)})),
      el('small',t('预计归档 {n} 件。可在作品列表选择优先保留。',{n:plan.willArchive.length})));
  }else if(usage.worldCount>worlds || usage.wordSetCount>sets || usage.totalBytes>bytes || usage.maxBytes>single){
    block.append(el('small',t('原有超额作品已保留，仍可导出或缩小地图。')));
  }
  return block;
}

export function usagePanel(usage,plan){
  const panel=el('div',null,'usage');
  const {publicCount,privateCount,totalBytes,maxBytes}=usage;
  panel.append(el('span',t('公开 {publicCount} · 非公开 {privateCount}',{publicCount,privateCount})));
  for(const [label,bytes] of [[t('地图包总计'),totalBytes],[t('最大单图'),maxBytes]]){
    const line=row(el('span',label),el('b',size(bytes)));
    line.title=t('{bytes} 字节',{bytes});
    panel.append(line);
  }
  if(plan)panel.prepend(allowance(usage,plan));
  return panel;
}

export function creationList(context,initial='maps'){
  const {open,go}=context;
  let mapLimit=16*1024**2;
  const list=el('div',null,'creation-list');
  const maps=button(t('我的地图'),()=>show('maps'));
  const sets=button(t('我的词集'),()=>show('sets'));
  const skins=button(t('我的皮肤'),()=>show('skins'));
  const tabs=row(maps,sets,skins);
  tabs.classList.add('split-tabs','creation-tabs');

  function action(path,label,key,warning){
    const control=button(label,async()=>{
      if(warning && !await confirmChange(warning,label))return;
      if(!control.isConnected)return;
      control.disabled=true;
      try{
        await manageCreation(context.id,path,{});
        if(control.isConnected)show(key);
      }catch(error){
        if(!control.isConnected)return;
        if(error.status===401)return context.expired();
        if(error.original)return context.community('skins',()=>context.mine('skins'),error.original);
        toast(error.status?error.message:t('暂时无法连接服务器'));
      }finally{control.disabled=false;}
    });
    return control;
  }
  function priority(card,item,plan,key){
    if(item.blocked&&item.reason!=='moderation')card.append(el('small',t('该作品已被封锁'),'report-error'));
    if(item.archivedAt){
      if(item.reason==='moderation')card.append(el('small',t('作品已下架，可在账号中申诉')));
      if(item.reason==='downgrade')card.append(el('small',t('降级归档 · 至少保留 90 天，可导出')));
      return;
    }
    if(item.blocked||plan?.tier!=='plus')return;
    if(plan.protected.includes(item.id))return card.append(el('small',plan.willArchive.includes(item.id)?t('到期将归档'):t('存量保护')));
    const on=plan.pinned.includes(item.id);
    const bar=el('div',null,'priority');
    bar.append(el('small',plan.willArchive.includes(item.id)?t('到期将归档'):t('到期保留')));
    const pin=action('prefer/'+item.id+'/'+(on?'off':'on'),on?t('取消优先'):t('优先保留'),key);
    pin.setAttribute('aria-pressed',String(on));
    bar.append(pin);
    card.append(bar);
  }
  function meta(item){
    const visibility=item.visibility==='private'?t('非公开'):t('公开');
    const label=el('small',visibility+' · '+size(item.sizeBytes));
    label.title=t('{bytes} 字节',{bytes:item.sizeBytes});
    return label;
  }
  function editWorld(original){
    const body=open(t('编辑地图'),'pencil');
    const back=button(t('返回我的地图'),context.backToMaps);
    const editor=el('div',null,'creation-list map-editor');
    body.append(back,editor);
    function refresh(saved){
      loadCreations(editor,context,({worlds,archived,usage,plan})=>{
        const item=[...worlds,...archived].find(m=>m.id===original.id);
        if(!item)return [el('small',t('世界状态已变化，请重新打开'))];
        const card=el('article');
        const info=row(el('b',item.name),meta(item));
        const copy=button(t('复制地图 ID'),()=>copyText(open,item.id,t('地图 ID')));
        const actions=row(copy);
        if(!item.archivedAt&&!item.blocked){
          const host=button(t('创建房间 ▾'),()=>toggleCreation(card,host,item,go));
          host.setAttribute('aria-expanded','false');
          actions.classList.add('split-tabs');
          actions.append(host);
        }else card.append(el('small',item.blocked?t('该作品已被封锁'):t('已归档')));
        if(saved){
          const message=el('small',t('世界已保存'),'creation-status');
          message.setAttribute('role','status');
          card.append(message);
        }
        card.append(info,mapSnapshot(context.id,item),el('code',item.id),actions);
        const {box,toggle,music}=worldControls(context,item,refresh,plan?.limits.single??mapLimit);
        if(toggle){
          const visibility=row(el('span',t('地图可见性')),toggle);
          visibility.classList.add('map-visibility');
          card.append(visibility,music);
        }
        card.append(box);
        return plan?[card,allowance(usage,plan)]:[card];
      });
    }
    refresh();
  }
  function world(item,plan){
    const card=el('article',null,'map-card');
    const edit=button(t('编辑'),()=>editWorld(item),'map-edit');
    const info=el('span',null,'map-summary');
    info.append(el('b',item.name),meta(item));
    const available=!item.archivedAt&&!item.blocked;
    const preview=available?button('',()=>toggleCreation(list,preview,item,go)):el('div');
    preview.className='map-preview';
    if(available){
      preview.setAttribute('aria-expanded','false');
      info.append(el('span',t('创建房间 ▾'),'map-host'));
    }
    preview.append(mapSnapshot(context.id,item),info);
    card.append(preview,edit);
    priority(card,item,plan,'maps');
    return card;
  }
  function visibility(item,key,path){
    const hidden=item.visibility==='private';
    const control=action(path+(hidden?'/public':'/private'),hidden?t('设为公开'):t('设为非公开'),key,
      hidden?t('公开后，其他玩家可以导入副本。改回非公开后，已导入的副本仍会保留。'):null);
    control.className='share-toggle';
    return control;
  }
  function browse(key){
    const label=key==='skins'?t('浏览公开皮肤'):key==='maps'?t('浏览公开地图'):t('浏览公开词集');
    const control=button(label,()=>context.community(key,context.backToMine??(()=>context.mine(key))),'browse-public');
    control.insertAdjacentHTML('afterbegin',icon('gallery'));
    return control;
  }
  function wordSet(item,plan){
    const card=el('article');
    const status=item.archivedAt?t(' 个词 · 已归档'):item.visibility==='private'?t(' 个词 · 非公开'):t(' 个词 · 公开');
    const info=row(el('b',item.name),el('small',wordLanguages(item)+' · '+item.count+status));
    info.insertAdjacentHTML('afterbegin',icon('album'));
    card.append(info);
    priority(card,item,plan,'sets');
    const path='word-sets/'+item.id;
    const buttons=row(button(t('导出词集'),e=>downloadCreation(context,e.currentTarget,path,item.id+'.json')));
    buttons.classList.add('split-tabs');
    if(!item.archivedAt&&(!item.blocked||item.visibility!=='private'))buttons.prepend(visibility(item,'sets',path));
    if((plan||item.archivedAt)&&item.reason!=='moderation'&&!(item.archivedAt&&item.blocked)){
      if(!item.archivedAt)buttons.classList.add('creation-tabs');
      buttons.append(item.archivedAt?action(path+'/publish',t('重新发布'),'sets',t('重新发布后保留原来的可见性。')):
        action(path+'/archive',t('归档词集'),'sets',t('归档后停止新选用，当前轮可继续。')));
    }
    card.append(buttons);
    return card;
  }
  function show(key){
    const isMap=key==='maps';
    maps.setAttribute('aria-pressed',String(isMap));
    sets.setAttribute('aria-pressed',String(key==='sets'));
    skins.setAttribute('aria-pressed',String(key==='skins'));
    loadCreations(list,context,({worlds,wordSets,archived,archivedSets=[],skins=[],plan,usage})=>{
      if(plan)mapLimit=plan.limits.single;
      if(key==='skins')return [...skinCards(context,skins,plan?.limits.avatarFrame??context.avatarLimit,
        ()=>show(key),item=>visibility(item,key,'skins/'+item.id)),browse(key)];
      const cards=plan?[allowance(usage,plan)]:[];
      if(!isMap){
        if(wordSets.length)cards.push(el('small',t('房主可以在「你画我猜」里选择词集。')),...wordSets.reverse().map(item=>wordSet(item,plan)));
        if(archivedSets.length)cards.push(el('h3',t('已归档')),...archivedSets.map(item=>wordSet(item,plan)));
        if(!wordSets.length&&!archivedSets.length)cards.push(el('small',t('还没有提交词集。在工坊选择「提交词集」，添加至少三个词。')));
        cards.push(browse(key));
        return cards;
      }
      const render=item=>world(item,plan);
      if(worlds.length)cards.push(...worlds.reverse().map(render));
      if(archived.length)cards.push(el('h3',t('已归档')),el('small',t('归档世界不占在线用量，可导出或按原 ID 重新发布。')),...archived.map(render));
      if(!worlds.length&&!archived.length)cards.push(el('small',t('还没有上传地图。在工坊选择「上传地图」，发布第一个世界。')));
      cards.push(browse(key));
      return cards;
    });
  }
  show(initial);
  return {tabs,list,show,get mapLimit(){return mapLimit;}};
}
