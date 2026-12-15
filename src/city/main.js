import { SOCKET_PATH } from '../../shared/protocol.js';
import './city.css';
import './controls.css';
import './hud.css';
import { editEntries, exportMap } from './entry-editor.js';
import { readPlayer,savePlayer,watchPlayer } from '../player-profile.js';
import { CityScene } from './scene.js';
import { cityLink, ownerToken, loadMap } from './maps.js';
import { publishMap } from './catalog.js';
import { createRoomPanel } from './room-panel.js';
import { showWorkshop } from './workshop.js';
import { copyText, showNavigation, publishOptions, showHarbor } from './travel.js';
import { createPainter, renderArt } from './paint.js';
import { createHold } from './hold.js';
import { drawPortrait,imageFor,actionsFor,posePlayer } from '../skins.js';
import { wardrobe,actionMenu } from './wardrobe.js';
import { walker } from './walk.js';
import { mount, $, icon, el, button, row, toast } from './hud.js';

mount();
const app=$('#app'), dialog=$('#dialog'), body=$('#body'), fog=$('#fog');
const params=new URLSearchParams(location.search);
let {profile,avatar,lastCustom}=readPlayer();
const token=ownerToken();
let socket,session,preview,transition=0,joined=false,chatOpen=false;
let room=params.get('city')||'';
let scene;
try {
  scene=new CityScene($('#world'),$('#labels'),dt=>walk.tick(dt));
} catch(e){
  fog.textContent='无法启动 WebGL 2，请在浏览器中启用硬件加速。';
  throw e;
}
const sendLive=msg=>!preview&&send(msg);
const walk=walker(scene,{use,blocked:()=>dialog.open||chatOpen||!fog.hidden,
  send:sendLive});
const hold=createHold({scene,open,close,toast,send:sendLive});
const roomPanel=createRoomPanel({open,send:sendLive});
const painter=createPainter({open,close,roomPanel,send:sendLive,toast,hang,hold:hold.show,board:pixels=>{
  if(session)session.board=pixels;
  if(!scene.map||preview)return;
  for(const p of scene.map.points) if(p.kind==='board')scene.picture(p.id,pixels);
}});

function close(){
  scene.paused=false;
  if(dialog.open){painter.dismiss();dialog.close();}
  body.replaceChildren();
}
function open(title,symbol='gallery'){
  close();hideActions();walk.stop();chat(false);
  scene.paused=true;
  $('#title').innerHTML=icon(symbol);
  $('#title').append(el('span',title));
  dialog.showModal();
  body.scrollTop=0;
  return body;
}
$('#close').onclick=close;
dialog.oncancel=e=>{e.preventDefault();close();};
dialog.onclick=e=>{
  const r=dialog.getBoundingClientRect();
  if(e.target===dialog&&(e.clientX<r.left||e.clientY<r.top||e.clientX>r.right||e.clientY>r.bottom))close();
};
function send(msg){
  if(socket?.readyState!==1||(!joined&&msg.type!=='join'))return false;
  socket.send(JSON.stringify(msg));
  return true;
}
function join(target,arrival,create){
  return send({type:'join',mapFormat:'owmap',room:target,arrival,create,token,name:profile.name,color:profile.color,skin:profile.skin,avatar});
}
function go(target,arrival,create){
  if(preview)return toast('本地预览中，发布后即可前往其他地图');
  if(!joined)return toast('还没有连上服务器');
  close();hideActions();walk.stop();chat(false);
  fog.hidden=false;
  status();
  if(!join(target,arrival,create)){fog.hidden=true;status();}
}
function status(){
  const online=joined&&!preview&&!!scene.me&&fog.hidden;
  app.dataset.online=String(online);
  roomPanel.update(session,online);
  $('#copyRoom').hidden=!online;
  $('#copyRoom').classList.toggle('private-room',session?.visibility==='private');
  $('#roomNumber').textContent=online?room:'';
  $('#presence').textContent=preview?'本地预览':joined&&session?
    (session.owner?'我的地图 · ':'')+(session.visibility==='private'?'非公开 · ':'')+session.players.length+' / '+session.capacity+' 在线':'连接中…';
}
function enter(map,assets,self,players,art={}){
  hideActions();walk.stop();
  scene.setMap(map,assets,self);
  scene.roster(players);
  hold.refresh();
  profilePic();
  for(const [id,v] of Object.entries(art))scene.picture(id,v.pixels);
  fog.hidden=true;
  walk.pinsForMap();
  $('#walkHint').textContent=scene.depth?.lockYaw?'点击行走 · 右键上下调俯角 · 滚轮缩放':
    scene.depth?'点击行走 · Q / E 转镜头 · 滚轮缩放':'点击地面行走 · 滚轮缩放';
  $('#mapName').textContent=map.name;
  $('#preview').hidden=!preview;
  app.classList.toggle('previewing',!!preview);
  document.title='OurWorld · '+map.name;
  status();
}
async function welcome(data){
  const id=++transition;
  const changed=data.room!==session?.room;
  if(changed){
    painter.reset();hold.reset();
    $('#messages').replaceChildren();
    $('#chat').classList.remove('unread');
  }
  room=data.room;
  session=data;
  session.poses=new Map();
  joined=true;
  history.replaceState(null,'',cityLink(room,scene.flat));
  if(preview)return;
  try{
    // Published, bundled and operator-installed maps share the same byte source.
    let {map,assets}=scene;
    if(changed||!map){
      ({map,assets}=await loadMap(data.mapId,token,data.room));
    }
    if(id!==transition||preview||!joined)return;
    enter(map,assets,data.id,data.players,data.art);
    for(const [player,pose] of data.poses)posePlayer(scene.players.get(player),pose.index,performance.now()-pose.start);
    data.poses.clear();
    if(data.board)for(const p of map.points)if(p.kind==='board')scene.picture(p.id,data.board);
  }catch(err){
    if(id!==transition||preview||!joined)return;
    console.error(err);
    toast(err.message);
    $('#fog span').textContent='地图加载失败，请刷新重试';
    fog.append(button('匹配公开房间',()=>go('@public')));
  }
}
function receive(msg){
  if(msg.type==='welcome')return welcome(msg);
  if(msg.type==='error'){
    if(joined){
      fog.hidden=true;status();
      if(!session)socket.close();
    }
    else if(room){room='';join(room);}
    else $('#fog span').textContent=msg.message;
    return toast(msg.message);
  }
  if(!joined||!session)return;
  const live=!preview&&fog.hidden;
  if(msg.type==='hold'&&!preview)hold.receive(msg);
  if(msg.type==='emote'&&!preview){
    if(live)posePlayer(scene.players.get(msg.id),msg.index,msg.elapsed);
    else session.poses.set(msg.id,{index:msg.index,start:performance.now()-msg.elapsed});
  }
  if(msg.type==='players'){
    session.poses.delete(msg.resetEmote);
    const reset=live&&scene.players.get(msg.resetEmote);
    if(reset)reset.sprite.userData.pose=null;
    session.players=msg.players;
    session.hostId=msg.hostId;
    if(live){scene.roster(msg.players);hold.refresh();}
    status();
  }
  if(msg.type==='roomSettings'){
    session.settings=msg.settings;
    roomPanel.update(session,live);
  }
  if(msg.type==='wordSetAdded')roomPanel.updateChoices([msg.wordSet]);
  if(msg.type==='move'){
    session.poses.delete(msg.id);
    const person=session.players.find(p=>p.id===msg.id);
    if(person)Object.assign(person,{x:msg.x,y:msg.y,dir:msg.dir});
    if(live)scene.move(msg);
  }
  if(msg.type==='chat'&&live){
    const row=el('p');
    row.append(el('b',msg.name+'　'),el('span',msg.text));
    const list=$('#messages');list.append(row);
    while(list.children.length>60)list.firstChild.remove();
    list.scrollTop=list.scrollHeight;
    const visible=scene.bubbles.show(msg);
    if(!chatOpen){
      $('#chat').classList.add('unread');
      if(!visible)toast(msg.name+' · '+msg.text.slice(0,48));
    }
  }
  if(msg.type==='paint')painter.receive(msg);
  if(msg.type==='art'){
    if(msg.art)session.art[msg.point]=msg.art;
    else delete session.art[msg.point];
    if(live){scene.picture(msg.point,msg.art?.pixels);toast(msg.art?'已展出《'+msg.art.title+'》':'画作已取下');}
  }
}
function connect(){
  socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+SOCKET_PATH);
  socket.onopen=()=>join(room);
  socket.onmessage=e=>receive(JSON.parse(e.data));
  socket.onclose=()=>{
    joined=false;transition++;session=null;
    painter.reset();hold.reset();scene.bubbles.clear();status();
    if(scene.me)fog.hidden=true;
    else $('#fog span').textContent='正在重新连接…';
    setTimeout(connect,1800);
  };
}
function chat(on){
  chatOpen=on;
  $('#chatPanel').hidden=!on;
  $('#chat').hidden=on;
  if(on){
    hideActions();walk.stop();
    $('#chat').classList.remove('unread');
    $('#messages').scrollTop=$('#messages').scrollHeight;
    $('#say').focus();
  } else $('#say').blur();
}
$('#chat').onclick=()=>chat(true);
$('#closeChat').onclick=()=>chat(false);
$('#chatPanel form').onsubmit=e=>{
  e.preventDefault();
  const text=$('#say').value.trim();
  if(!text)return;
  if(!preview&&send({type:'chat',text}))$('#say').value='';
  else toast('当前未连接房间');
};
document.addEventListener('keydown',e=>{
  if(dialog.open||e.isComposing||preview)return;
  if(e.key==='Escape'&&chatOpen)chat(false);
  if(e.key==='Enter'&&!chatOpen&&document.activeElement.tagName!=='BUTTON'){e.preventDefault();chat(true);}
});

let portraitVersion=0;
async function profilePic(){
  const version=++portraitVersion;
  try{
    const sheet=await imageFor(avatar,profile.skin,profile.color);
    if(version===portraitVersion)drawPortrait($('#profile canvas'),sheet);
  }catch{toast('头像加载失败，请重新上传角色');}
}
function applyPlayer(next){
  ({profile,avatar,lastCustom}=next);
  if(!posePanel.hidden)showActions();
  profilePic();
  if(preview && scene.me){
    scene.me.sprite.userData.pose=null;
    scene.roster([{...profile,x:scene.me.x,y:scene.me.y,dir:scene.me.dir,id:'local',avatar}]);
  }
  if(joined)send({type:'profile',...profile,avatar});
}
watchPlayer(applyPlayer);
function showWardrobe(editActions=false){
  open('我的角色','pencil');
  wardrobe({body,profile,avatar,lastCustom,editActions,save(next,selected,custom){
    try{savePlayer(next,selected,custom);}
    catch{toast('存储空间不足，本次换装可能无法保留');}
    close();
    applyPlayer({profile:next,avatar:selected,lastCustom:custom});
  }});
}
$('#profile').onclick=()=>showWardrobe();
function play(index){
  if(!actionsFor(avatar)[index]||!scene.me)return;
  hideActions();walk.stop();
  if(preview)posePlayer(scene.me,index);
  else if(!send({type:'emote',index}))toast('连接成功后即可播放动作');
}
const emote=$('#emote'), posePanel=$('#posePanel');
function hideActions(){
  if(posePanel.hidden)return;
  posePanel.hidden=true;
  posePanel.replaceChildren();
  emote.setAttribute('aria-expanded','false');
}
function showActions(){
  posePanel.replaceChildren();
  posePanel.hidden=false;
  emote.setAttribute('aria-expanded','true');
  actionMenu({body:posePanel,profile,avatar,play,edit:()=>showWardrobe(true)});
}
emote.onmousedown=e=>e.preventDefault();
emote.onclick=()=>posePanel.hidden?showActions():hideActions();
document.addEventListener('pointerdown',e=>{
  if(!emote.contains(e.target)&&!posePanel.contains(e.target))hideActions();
});
addEventListener('keydown',e=>{
  if(dialog.open||chatOpen||e.repeat||e.isComposing||e.altKey||e.metaKey||e.ctrlKey||!fog.hidden)return;
  if(e.code==='Escape')hideActions();
  else if(e.code==='KeyB'&&!preview)emote.click();
  else if(/^Digit[1-8]$/.test(e.code))play(Number(e.code.at(-1))-1);
});
function use(p){
  if(p.kind==='board')return game();
  if(p.kind==='boat'||p.kind==='travel')return harbor();
  if(p.kind==='portal')return go(p.target,p.arrival);
  if(p.kind==='gallery')return gallery(p);
}
function artworkPreview(p){
  const art=!preview&&session?.art[p.id];
  if(!art&&!p.display)return null;
  const c=el('canvas',null,'artwork');
  if(art)renderArt(c,art.pixels);
  else if(p.display){
    const d=p.display,m=scene.map;
    const img=scene.assets.get(m.background);
    c.width=d.w;c.height=d.h;
    c.getContext('2d').drawImage(img,d.x*img.width/m.width,d.y*img.height/m.height,d.w*img.width/m.width,d.h*img.height/m.height,0,0,d.w,d.h);
  }
  return c;
}
function gallery(p){
  const art=!preview&&session?.art[p.id];
  open(art?.title||p.label);
  const c=artworkPreview(p);
  if(c)body.append(c);
  else body.append(el('p','这是一个空展位。'));
  const bar=row(button('我的画册',()=>painter.show('album')));
  if(!preview&&session?.owner&&art)bar.append(button('取下作品',()=>{send({type:'hang',point:p.id,art:null});close();}));
  body.append(bar);
}
function hang(art){
  open('选择展位');
  const slots=scene.map.points.filter(p=>p.kind==='gallery');
  if(preview||!session?.owner){
    body.append(el('p','在自己发布的地图里才能挂画。在工坊导入带画框的地图，发布后即可从画册挑选作品。'),
      row(button('前往工坊',workshop),button('我的地图',()=>harbor('mine'))));
    return;
  }
  if(!slots.length)return body.append(el('p','这张地图尚未设置画框。请在地图中添加 gallery 展位。'));
  body.append(el('p','把《'+art.title+'》放在下列展位。所有使用这张地图的房间都会同步更新，原作仍保存在画册。'));
  for(const p of slots){
    const old=session.art[p.id];
    body.append(button(p.label+'　·　'+(old?'替换《'+old.title+'》':'挂在这里'),()=>{
      if(send({type:'hang',point:p.id,art}))close();
    },'destination'));
  }
}
function game(){
  if(preview)return toast('地图发布后即可和朋友一起开局');
  painter.show('game');
}
$('#game').onclick=game;
$('#album').onclick=()=>painter.show('album');
$('#free').onclick=()=>painter.show('free');
$('#copyRoom').onclick=()=>copyText(open,room,'房间号');
$('#navigate').onclick=$('#place').onclick=()=>showNavigation({open,close,scene,walk,artworkPreview,session:preview?null:session,harbor});
function harbor(filter='rooms',container){
  if(preview)return toast('本地预览中，退出预览后即可乘船');
  return showHarbor({open,token,room,go,filter,container});
}
function workshop(){
  showWorkshop(open,token,({bytes,map,assets})=>{
    if(!joined)return toast('连接服务器后请重新预览');
    preview={bytes};
    close();
    enter(map,assets,'local',[{...profile,...map.spawn,id:'local',avatar,dir:'down'}]);
  });
}
function exitPreview(target,create){
  preview=null;
  session=null;
  go(target,undefined,create);
}
$('#workshop').onclick=workshop;
$('#entries').onclick=()=>{
  if(!preview)return;
  const {x,y,dir}=scene.me;
  editEntries({open,token,bytes:preview.bytes,position:{x,y},apply(bytes,map){
    preview.bytes=bytes;
    const {assets,zoom,overview,depth}=scene;
    close();
    enter(map,assets,'local',[{...profile,x,y,id:'local',avatar,dir}]);
    scene.zoom=zoom;scene.overview=overview;
    if(depth)Object.assign(scene.depth,{goalYaw:depth.goalYaw,tilt:depth.tilt});
    scene.align(true);
    toast('入口已更新，可继续试走或导出地图');
  }});
};
$('#exportMap').onclick=()=>exportMap(scene.map.name,preview.bytes);
$('#exit').onclick=()=>{
  if(!joined)return toast('请稍等，正在重连');
  exitPreview(room);
};
$('#publish').onclick=()=>publishOptions(open,async(mapVisibility,roomVisibility)=>{
  if(!joined)return toast('请稍等，正在重连');
  $('#publish').disabled=$('#exit').disabled=$('#entries').disabled=$('#exportMap').disabled=true;
  try{
    const id=await publishMap(token,preview.bytes,mapVisibility);
    if(!joined){close();toast('已保存到我的地图，请在重连后开房');return;}
    exitPreview(id,roomVisibility);
  }catch(e){toast(e.message);}
  finally{$('#publish').disabled=$('#exit').disabled=$('#entries').disabled=$('#exportMap').disabled=false;}
});
profilePic();
connect();
