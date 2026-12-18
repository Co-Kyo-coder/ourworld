import { t } from '../i18n.js';
import { PAINT_MODES } from '../../shared/painting.js';
import { listRooms,listMaps } from './catalog.js';
import { mapSnapshot } from './map-snapshot.js';
import { $, el, icon, button, row, toast } from './hud.js';

export async function copyText(open,text,label){
  try{
    await navigator.clipboard.writeText(text);
  }catch{
    // On HTTP LAN addresses the Clipboard API may be unavailable.
    const parent=$('#dialog').open?$('#body'):document.body;
    const input=el('input');
    input.value=text;
    input.readOnly=true;
    input.style.position='fixed';
    parent.append(input);
    input.select();
    let copied=false;
    try{copied=document.execCommand('copy');}catch{}
    input.remove();
    if(!copied){
      input.style.position='';
      open(t('复制')+label,'copy').append(el('p',t('请长按或按 Ctrl + C 复制')),input);
      input.select();
      return;
    }
  }
  toast(t('已复制')+label);
}

export function updateMapVisibility(session,label=$('.nav-location small')){
  if(label)label.textContent=(session.mapVisibility==='private'?t('非公开地图 · 地图 ID '):t('公开地图 · 地图 ID '))+session.mapId;
}

const pointIcons={board:'game',boat:'boat',travel:'pin',portal:'portal',gallery:'gallery'};
export function showNavigation({open,close,scene,walk,artworkPreview,session,harbor}){
  const {map,depth}=scene;
  const dialog=open(t('导航'),'compass');
  const body=el('section',null,'nav-panel');
  if(session){
    const rooms=el('section',null,'nav-panel');
    const local=button(t('本图地点'),()=>switchTab(false));
    const travel=button(t('房间与地图'),()=>switchTab(true));
    function switchTab(toRooms){
      local.setAttribute('aria-pressed',String(!toRooms));
      travel.setAttribute('aria-pressed',String(toRooms));
      body.hidden=toRooms;
      rooms.hidden=!toRooms;
      if(toRooms && !rooms.childElementCount)harbor('rooms',rooms);
    }
    const tabs=row(local,travel);
    tabs.classList.add('split-tabs');
    dialog.append(tabs,rooms);
    switchTab(false);
  }
  dialog.append(body);
  const name=el('b',map.name);
  const header=row(name);
  header.classList.add('nav-location');
  if(session){
    const label=el('small');
    updateMapVisibility(session,label);
    header.append(label);
  }
  const screen=scene.gameFrame?.point;
  const points=screen?[screen,...map.points.filter(p=>p.kind!=='board')]:map.points;
  body.append(header,el('p',points.length||map.gates?.length?t('选择地点，自动走过去并互动。'):t('这张地图暂时没有交互点。')));
  const grid=el('div',null,'grid nav-points');
  for(const p of points){
    const b=button(p.label,()=>{close();walk.moveTo(p,true);});
    b.dataset.kind=p.kind;
    const art=p.kind==='gallery' && artworkPreview(p);
    if(art)b.prepend(art);
    else b.insertAdjacentHTML('afterbegin',icon(p.fixture==='ferry'?'boat':pointIcons[p.kind]));
    grid.append(b);
  }
  for(const gate of map.gates??[]){
    const b=button(t('楼梯 · {name}',{name:gate.label}),()=>{close();walk.takeStairs(gate);});
    b.dataset.kind='stairs';
    b.insertAdjacentHTML('afterbegin',icon('pin'));
    grid.append(b);
  }
  if(grid.childElementCount)body.append(grid);
  const camera=el('details',null,'map-camera');
  camera.append(el('summary',t('地图视角')),row(
    button(scene.overview?t('回到近景'):t('全景地图 · M'),()=>{close();scene.overview=!scene.overview;}),
    button(t('拉近'),()=>{close();walk.zoom(.3);}),button(t('拉远'),()=>{close();walk.zoom(-.3);})));
  if(depth?.lockYaw)camera.append(row(button(t('重置俯角 · R'),()=>{close();walk.rotate(0);})));
  else if(depth)camera.append(row(...[[t('左转 · Q'),-.32],[t('回正 · R'),0],[t('右转 · E'),.32]]
    .map(([name,a])=>button(name,()=>{close();walk.rotate(a);}))));
  body.append(camera);
}

export function visibilityField(label,help){
  const field=el('label',label,'visibility-field');
  const select=el('select');
  select.setAttribute('aria-label',label);
  select.add(new Option(t('公开'),'public'));
  select.add(new Option(t('非公开'),'private'));
  field.append(select,el('small',help));
  return {field,select};
}

export const mapField=()=>visibilityField(t('地图可见性'),t('公开地图可供所有人开房。非公开地图只有你能开房。'));
const roomField=()=>visibilityField(t('房间可见性'),t('公开房间参与自动匹配。非公开房间仅凭房间号或链接加入。'));

export function publishOptions(open,publish){
  const body=open(t('发布地图并开房'),'shop');
  const map=mapField();
  const room=roomField();
  const submit=button(t('发布并进入'),async()=>{
    submit.disabled=true;
    try{await publish(map.select.value,room.select.value);}
    finally{submit.disabled=false;}
  },'gold');
  body.append(map.field,room.field,el('p',t('房内玩家会加载地图并看到展品。挂画和撤展仅限地图作者操作，所有使用该地图的房间同步更新。')),submit);
}

export function toggleCreation(list,card,map,go){
  const expanded=card.getAttribute('aria-expanded')==='true';
  list.querySelector('.create-room')?.remove();
  list.querySelector('[aria-expanded=true]')?.setAttribute('aria-expanded','false');
  if(expanded)return;
  const panel=el('div',null,'create-room');
  const room=roomField();
  panel.append(room.field,el('small',t('最后一位玩家离开时房间自动关闭，地图和挂画会保留。')),
    button(t('创建并进入'),()=>go(map.id,map.arrival,room.select.value),'gold'));
  card.setAttribute('aria-expanded','true');
  card.after(panel);
  panel.scrollIntoView({block:'nearest'});
}

// The ferry and community use the same map cards and room options.
export function mapChoice(list,item,go,account){
  const card=button('',()=>toggleCreation(list,card,item,go),'destination map-preview');
  card.setAttribute('aria-expanded','false');
  const info=el('span',null,'map-summary');
  const label=item.official?t('官方地图'):item.visibility==='private'?t('非公开'):t('公开');
  info.append(el('b',item.name),el('small',label+(item.owner?t(' · 我的地图'):'')+' · '+item.id));
  if(item.author)info.append(el('small',t('作者　')+item.author));
  if(item.description)info.append(el('span',item.description,'map-description'));
  info.append(el('span',t('创建房间 ▾'),'map-host'));
  if(item.official){
    const img=el('img');
    img.alt='';img.loading='lazy';img.decoding='async';
    const unavailable=()=>img.replaceWith(el('small',t('暂无快照')));
    img.onerror=unavailable;
    card.append(img);
    if(item.preview)img.src=item.preview;
    else unavailable();
  }else card.append(mapSnapshot(item.owner?account:null,item));
  card.append(info);
  return card;
}

export async function showHarbor({open,token,room,go,filter,container,id:account,workshop}){
  const body=container??open(t('渡口 · 房间与地图'),'boat');
  const join=el('form',null,'join-room');
  const code=el('input');
  code.placeholder=t('输入房间号');
  code.setAttribute('aria-label',t('房间号'));
  code.inputMode='numeric';
  code.autocomplete='off';
  code.required=true;
  code.maxLength=18;
  code.pattern='[0-9]{9}([0-9]{9})?';
  code.title=t('请输入完整的 9 位或 18 位房间号');
  join.append(code,el('button',t('加入房间'),'gold'));
  join.onsubmit=e=>{e.preventDefault();go(code.value);};
  const tabs=row(),list=el('div',null,'destinations');
  tabs.classList.add('room-tabs');
  const copy=button(t('复制当前房间邀请链接'),()=>copyText(open,location.href,t('房间链接')));
  copy.insertAdjacentHTML('afterbegin',icon('copy'));
  body.append(join,tabs,list,copy);
  list.append(el('p',t('正在查看房间和地图…')));
  let rooms,maps;
  try{[rooms,maps]=await Promise.all([listRooms(token),listMaps(token)]);}
  catch{list.replaceChildren(el('p',t('无法连接渡口，请稍后再试。')));return;}
  if(!list.isConnected)return;
  function render(key){
    list.replaceChildren();
    for(const tab of tabs.children)tab.classList.toggle('chosen',tab.dataset.filter===key);
    const live=key==='rooms';
    const items=live?rooms:maps.filter(m=>key==='mine'?m.owner:m.visibility==='public');
    for(const item of items){
      if(!live){
        const card=mapChoice(list,item,go,account);
        if(key==='mine')card.classList.add('map-card');
        list.append(card);
        continue;
      }
      const {id,name,author,description}=item;
      const b=button('',()=>go(id,item.arrival),'destination');
      const here=room===id,full=item.count>=item.capacity;
      b.disabled=here||(!item.resume&&full);
      if(here)b.setAttribute('aria-current','true');
      b.append(row(el('b',name),el('small',(here?t('当前房间 · '):item.resume?t('重新进入')+' · ':full?t('已满 · '):'')+item.count+' / '+item.capacity)));
      const mode=item.paintMode?(' · '+t(PAINT_MODES[item.paintMode].label)+(item.active?t(' · 进行中')+(!full&&!here&&!item.resume?' · '+t('可旁观'):''):t(' · 等人'))):'';
      b.append(el('small',t('房间号 ')+id+mode));
      if(author)b.append(el('small',t('作者　')+author));
      if(description)b.append(el('p',description));
      list.append(b);
    }
    if(!items.length){
      if(live)list.append(el('p',t('暂无公开房间。')),button(t('选择地图开房'),()=>render('maps')));
      else if(key==='mine')list.append(el('p',t('还没有地图。可在右上角「工坊」上传地图。')));
      else list.append(el('p',t('暂无公开地图。')));
    }
    if(key==='mine'&&account)list.append(button(t('到工坊管理地图'),()=>workshop()));
  }
  for(const [key,label] of Object.entries({rooms:t('公开房间'),maps:t('公开地图'),mine:t('我的地图')})){
    const b=button(label,()=>render(key));b.dataset.filter=key;tabs.append(b);
  }
  render(filter);
}
