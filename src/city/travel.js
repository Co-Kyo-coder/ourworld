import { PAINT_MODES } from '../../shared/painting.js';
import { listRooms,listMaps } from './catalog.js';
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
      open('复制'+label,'copy').append(el('p','请长按或按 Ctrl + C 复制'),input);
      input.select();
      return;
    }
  }
  toast('已复制'+label);
}

const pointIcons={board:'game',boat:'boat',travel:'pin',portal:'portal',gallery:'gallery'};
export function showNavigation({open,close,scene,walk,artworkPreview,session,harbor}){
  const {map,depth}=scene;
  const dialog=open('导航','compass');
  const body=el('section',null,'nav-panel');
  if(session){
    const rooms=el('section',null,'nav-panel');
    const local=button('本图地点',()=>switchTab(false));
    const travel=button('房间与地图',()=>switchTab(true));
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
  if(session)header.append(el('small',(session.mapVisibility==='private'?'非公开地图':'公开地图')+' · 地图 ID '+session.mapId));
  body.append(header,el('p',map.points.length?'选择地点，自动走过去并互动。':'这张地图暂时没有交互点。'));
  const grid=el('div',null,'grid nav-points');
  for(const p of map.points){
    const b=button(p.label,()=>{close();walk.moveTo(p,true);});
    b.dataset.kind=p.kind;
    const art=p.kind==='gallery' && artworkPreview(p);
    if(art)b.prepend(art);
    else b.insertAdjacentHTML('afterbegin',icon(p.fixture==='ferry'?'boat':pointIcons[p.kind]));
    grid.append(b);
  }
  if(grid.childElementCount)body.append(grid);
  const camera=el('details',null,'map-camera');
  camera.append(el('summary','地图视角'),row(
    button(scene.overview?'回到近景':'全景地图 · M',()=>{close();scene.overview=!scene.overview;}),
    button('拉近',()=>{close();walk.zoom(.3);}),button('拉远',()=>{close();walk.zoom(-.3);})));
  if(depth?.lockYaw)camera.append(row(button('重置俯角 · R',()=>{close();walk.rotate(0);})));
  else if(depth)camera.append(row(...[['左转 · Q',-.32],['回正 · R',0],['右转 · E',.32]]
    .map(([name,a])=>button(name,()=>{close();walk.rotate(a);}))));
  body.append(camera);
}

function visibilityField(label,help){
  const field=el('label',label,'visibility-field');
  const select=el('select');
  select.setAttribute('aria-label',label);
  select.add(new Option('公开','public'));
  select.add(new Option('非公开','private'));
  field.append(select,el('small',help));
  return {field,select};
}

export const mapField=()=>visibilityField('地图可见性','公开地图可供所有人开房。非公开地图只有你能开房。');
const roomField=()=>visibilityField('房间可见性','公开房间参与自动匹配。非公开房间仅凭房间号或链接加入。');

export function publishOptions(open,publish){
  const body=open('发布地图并开房','shop');
  const map=mapField();
  const room=roomField();
  const submit=button('发布并进入',async()=>{
    submit.disabled=true;
    try{await publish(map.select.value,room.select.value);}
    finally{submit.disabled=false;}
  },'gold');
  body.append(map.field,room.field,el('p','房内玩家会加载地图并看到展品。挂画和撤展仅限地图作者操作，所有使用该地图的房间同步更新。'),submit);
}

function toggleCreation(list,card,map,go){
  const expanded=card.getAttribute('aria-expanded')==='true';
  list.querySelector('.create-room')?.remove();
  list.querySelector('[aria-expanded=true]')?.setAttribute('aria-expanded','false');
  if(expanded)return;
  const panel=el('div',null,'create-room');
  const room=roomField();
  panel.append(room.field,el('small','最后一位玩家离开时房间自动关闭，地图和挂画会保留。'),
    button('创建并进入',()=>go(map.id,map.arrival,room.select.value),'gold'));
  card.setAttribute('aria-expanded','true');
  card.after(panel);
  panel.scrollIntoView({block:'nearest'});
}

export async function showHarbor({open,token,room,go,filter,container}){
  const body=container??open('渡口 · 房间与地图','boat');
  const join=el('form',null,'join-room');
  const code=el('input');
  code.placeholder='输入房间号';
  code.setAttribute('aria-label','房间号');
  code.inputMode='numeric';
  code.autocomplete='off';
  code.required=true;
  code.maxLength=18;
  code.pattern='[0-9]{9}([0-9]{9})?';
  code.title='请输入完整的 9 位或 18 位房间号';
  join.append(code,el('button','加入房间','gold'));
  join.onsubmit=e=>{e.preventDefault();go(code.value);};
  const tabs=row(),list=el('div',null,'destinations');
  tabs.classList.add('room-tabs');
  const copy=button('复制当前房间邀请链接',()=>copyText(open,location.href,'房间链接'));
  copy.insertAdjacentHTML('afterbegin',icon('copy'));
  body.append(join,tabs,list,copy);
  list.append(el('p','正在查看房间和地图…'));
  let rooms,maps;
  try{[rooms,maps]=await Promise.all([listRooms(token),listMaps(token)]);}
  catch{list.replaceChildren(el('p','无法连接渡口，请稍后再试。'));return;}
  if(!list.isConnected)return;
  function render(key){
    list.replaceChildren();
    for(const tab of tabs.children)tab.classList.toggle('chosen',tab.dataset.filter===key);
    const live=key==='rooms';
    const items=live?rooms:maps.filter(m=>key==='mine'?m.owner:m.visibility==='public');
    for(const item of items){
      const {id,name,author,description,owner}=item;
      const b=button('',()=>{
        if(live)go(id,item.arrival);
        else toggleCreation(list,b,item,go);
      },'destination');
      if(live){
        const here=room===id,full=item.count>=item.capacity;
        b.disabled=here||full;
        if(here)b.setAttribute('aria-current','true');
        b.append(row(el('b',name),el('small',(here?'当前房间 · ':full?'已满 · ':'')+item.count+' / '+item.capacity)));
        const mode=item.paintMode?(' · '+PAINT_MODES[item.paintMode].label+(item.active?' · 进行中':' · 等人')):'';
        b.append(el('small','房间号 '+id+mode));
      }else{
        b.setAttribute('aria-expanded','false');
        b.append(row(el('b',name),el('small','创建房间 ▾')));
        b.append(el('small',(item.visibility==='private'?'非公开':'公开')+(owner?' · 我的地图':'')+' · '+id));
      }
      if(author)b.append(el('small','作者　'+author));
      if(description)b.append(el('p',description));
      list.append(b);
    }
    if(!items.length){
      if(live)list.append(el('p','暂无公开房间。'),button('选择地图开房',()=>render('maps')));
      else if(key==='mine')list.append(el('p','还没有地图。可在右上角「工坊」上传地图。'));
      else list.append(el('p','暂无公开地图。'));
    }
  }
  for(const [key,label] of Object.entries({rooms:'公开房间',maps:'公开地图',mine:'我的地图'})){
    const b=button(label,()=>render(key));b.dataset.filter=key;tabs.append(b);
  }
  render(filter);
}
