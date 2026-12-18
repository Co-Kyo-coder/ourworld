import { locale, t } from '../i18n.js';
import { SOCKET_PATH } from '../../shared/protocol.js';
import { MAIN } from '../../shared/stitch.js';
import { editStitches } from './stitch-editor.js';
import { canWalk } from '../../shared/owmap.js';
import { floorView } from './stitches.js';
import { setupMusic } from './music.js';
import './city.css';
import './controls.css';
import './hud.css';
import { downloadFile } from '../browser.js';
import { editEntries } from './entry-editor.js';
import { readPlayer,savePlayer,watchPlayer,restoreAppearance,saveAppearance } from '../player-profile.js';
import { CityScene } from './scene.js';
import { cityLink, roomKey, loadMap, decodeScene } from './maps.js';
import { publishMap } from './catalog.js';
import { createRoomPanel } from './room-panel.js';
import { reporting } from './reports.js';
import { showWorkshop } from './workshop.js';
import { encodeMove,receiveMoves } from '../../shared/movement.js';
import { showCommunity } from './community.js';
import { copyText, showNavigation, publishOptions, showHarbor, updateMapVisibility } from './travel.js';
import { createPainter } from './paint.js';
import { createGallery } from './gallery.js';
import { createChat } from './chat.js';
import { createFriends } from './friends.js';
import { createHold } from './hold.js';
import { drawPortrait,imageFor } from '../skins.js';
import { posePlayer } from '../avatars.js';
import { actionsFor, HD_FRAME } from '../../shared/avatar.js';
import { wardrobe,actionMenu } from './wardrobe.js';
import { roomSkins,mergePlayers } from './room-skins.js';
import { walker } from './walk.js';
import { mount, $, icon, el, button, toast } from './hud.js';
import { finishGoogle, loginStatus, showAccount } from './account.js';

mount();
const music=setupMusic(open);
const finishSignIn=finishGoogle();
const app=$('#app'), dialog=$('#dialog'), body=$('#body'), fog=$('#fog');
const params=new URLSearchParams(location.search);
let identity={account:null},profile,avatar,lastCustom;
let avatarLimit=HD_FRAME,updateWardrobe,refreshCommunity;
const token=roomKey();
let socket,skins,session,preview,transition=0,joined=false;
let room=params.get('city')||'';
// The last player leaving for authorization may close the room.
let returnMap=room && sessionStorage.getItem('ow-room')===room ? sessionStorage.getItem('ow-room-map') : null;
let scene;
try {
  scene=new CityScene($('#world'),$('#labels'),dt=>walk.tick(dt),selectPlayer);
} catch(e){
  fog.textContent=t('无法启动 WebGL 2，请在浏览器中启用硬件加速。');
  throw e;
}
const sendLive=msg=>!preview&&send(msg);
let pendingFloor;
const walk=walker(scene,{use,stairs,switching:()=>!!pendingFloor,blocked:()=>dialog.open||chat.typing||!fog.hidden,
  send:sendLive});
const currentRoom=()=>preview?null:session;
const reports=reporting({open,close,send:sendLive,current:currentRoom});
const chat=createChat({scene,reports,send:sendLive,blocked:()=>dialog.open||preview,
  onOpen:hideActions,onFocus:walk.stop,backToFriends:()=>friends.show()});
const friends=createFriends({open,close,chat,send:sendLive,travel:friend=>go(undefined,undefined,undefined,friend),
  player:id=>!preview&&joined&&fog.hidden&&!dialog.open&&scene.players.get(id)});
const gallery=createGallery({scene,open,close,reports,send:sendLive,current:currentRoom,
  album:()=>painter.show('album'),workshop,harbor});
const hold=createHold({scene,open,close,toast,send:sendLive,reports});
const roomPanel=createRoomPanel({open,send:sendLive,reports,details:()=>painter.details()});
function displayBoard(pixels){
  for(const p of scene.map.points) if(p.kind==='board')scene.picture(p.id,pixels);
}
const painter=createPainter({open,close,scene,chat,send:sendLive,toast,hang:gallery.hang,hold:hold.show,
  ready:()=>!preview&&joined&&session?.id===scene.self&&fog.hidden,
  onState(state){
    const active=state.phase!=='waiting';
    if(active&&!session.active&&!preview){
      close();hideActions();walk.stop();chat.close();
    }
    if(!active&&session.active&&$('.match-settings'))close();
    session.active=active;
    session.scores=new Map(state.seats.map(p=>[p.id,p.score]));
    status();
  },board:pixels=>{
  if(session)session.board=pixels;
  if(scene.map&&!preview)displayBoard(pixels);
}});

function close(){
  updateWardrobe=null;
  refreshCommunity=null;
  painter.dismiss();
  scene.paused=false;
  if(dialog.open)dialog.close();
  body.replaceChildren();
}
function open(title,symbol='gallery'){
  close();hideActions();walk.stop();chat.close();
  scene.paused=true;
  $('#title').innerHTML=icon(symbol);
  $('#title').append(el('span',title));
  dialog.showModal();
  body.scrollTop=0;
  return body;
}
$('#close').onclick=close;
dialog.oncancel=e=>{e.preventDefault();close();};
dialog.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing||e.altKey||!(e.ctrlKey||e.metaKey)||
    e.target.isContentEditable||e.target.closest('input,textarea,select'))return;
  const key=e.key.toLowerCase();
  if(key!=='z'&&!(key==='y'&&e.ctrlKey&&!e.shiftKey))return;
  const op=key==='y'||e.shiftKey?'redo':'undo';
  const control=body.querySelector('.ink-tools [data-op="'+op+'"]');
  if(!control)return;
  e.preventDefault();
  control.click();
});
dialog.onclick=e=>{
  const r=dialog.getBoundingClientRect();
  if(e.target===dialog&&(e.clientX<r.left||e.clientY<r.top||e.clientX>r.right||e.clientY>r.bottom))close();
};
function send(msg){
  if(socket?.readyState!==1||(!joined&&msg.type!=='join'))return false;
  if(msg.type==='move'&&session?.sync===1)socket.send(encodeMove(msg));
  else socket.send(msg.type==='join'||msg.type==='profile'?skins.encode(msg):JSON.stringify(msg));
  return true;
}
function join(target,arrival,create,friend){
  return send({type:'join',sync:1,mapFormat:'owmap',room:target,arrival,create,friend,token,locale,name:profile.name,color:profile.color,avatar});
}
function go(target,arrival,create,friend){
  if(preview)return toast(t('本地预览中，发布后即可前往其他地图'));
  if(!joined)return toast(t('还没有连上服务器'));
  close();hideActions();walk.stop();chat.close();
  fog.hidden=false;
  status();
  if(!join(target,arrival,create,friend)){fog.hidden=true;status();}
}
function status(){
  const online=joined&&!preview&&!!scene.me&&fog.hidden;
  app.dataset.online=String(online);
  roomPanel.update(session,online);
  $('#copyRoom').hidden=!online;
  $('#copyRoom').classList.toggle('private-room',session?.visibility==='private');
  $('#roomNumber').textContent=online?room:'';
  $('#presence').textContent=preview?t('本地预览'):joined&&session?
    (session.owner?t('我的地图 · '):'')+(session.visibility==='private'?t('非公开 · '):'')+session.players.length+' / '+session.capacity+t(' 人'):t('连接中…');
}
function enter({map,assets},self,players,continuing=false){
  pendingFloor=null;
  hideActions();
  const {zoom,depth,overview}=scene;
  scene.setMap(map,assets,self);
  if(continuing){
    scene.zoom=zoom;scene.overview=overview;
    if(depth&&scene.depth&&!scene.depth.lockYaw)Object.assign(scene.depth,{yaw:depth.yaw,goalYaw:depth.goalYaw,tilt:depth.tilt});
  }
  scene.roster(players);
  music.use(preview??session.source);
  hold.refresh();
  profilePic();
  if(!preview){
    for(const [id,v] of Object.entries(session.art))scene.picture(id,v.pixels);
    if(session.board)displayBoard(session.board);
  }
  fog.hidden=true;
  walk.pinsForMap(continuing);
  app.dataset.floor=map.parts?map.id:'';
  $('#walkHint').textContent=scene.depth?.lockYaw?t('点击行走 · 右键上下调俯角 · 滚轮缩放'):
    scene.depth?t('点击行走 · Q / E 转镜头 · 滚轮缩放'):t('点击地面行走 · 滚轮缩放');
  $('#mapName').textContent=map.name;
  $('#preview').hidden=!preview;
  app.classList.toggle('previewing',!!preview);
  document.title='OurWorld · '+map.name;
  status();
  painter.refresh();
}
async function stairs(to){
  if(pendingFloor||(!preview&&!joined))return;
  const source=preview??session?.source;
  if(!source)return;
  const task=pendingFloor={to,source};
  try{
    const view=await floorView(source,to);
    if(task!==pendingFloor)return;
    const {x,y}=scene.me;
    if(!canWalk(view.map,x,y))throw Error(t('楼梯需要位于两层的可行走区域'));
    task.view=view;
    if(preview)return finishStairs({x,y,floor:to});
    if(!send({type:'stairs',to}))throw Error(t('当前未连接房间'));
  }catch(error){
    if(task!==pendingFloor)return;
    pendingFloor=null;
    toast(error.message);
  }
}
function finishStairs({x,y,floor,denied}){
  const task=pendingFloor;
  pendingFloor=null;
  if(!task||task.source!==(preview??session?.source))return;
  if(denied||floor!==task.to){
    Object.assign(scene.me,{x,y});
    return toast(t('请走到楼梯再上下楼'));
  }
  const {id,dir}=scene.me;
  const players=preview?[{...profile,avatar,id}]:session.players;
  Object.assign(players.find(p=>p.id===id),{x,y,dir,floor});
  enter(task.view,id,players,true);
}
async function welcome(data){
  setAvatarLimit(data.avatarLimit);
  const id=++transition;
  const changed=data.room!==session?.room;
  const previous=session?.source;
  if(changed){
    painter.reset();hold.reset();
    chat.clear();
  }
  room=data.room;
  returnMap=null;
  sessionStorage.setItem('ow-room',room);
  sessionStorage.setItem('ow-room-map',data.mapId);
  session=data;
  skins.prepare(session);
  session.poses=new Map();
  session.actors=new Map(session.players.map(p=>[p.actor,p]));
  joined=true;
  history.replaceState(null,'',cityLink(room,scene.flat));
  if(preview)return;
  try{
    // Published, bundled and operator-installed maps share the same byte source.
    data.source=(!changed&&previous)||await loadMap(data.mapId,token,data.room);
    const view=await floorView(data.source,data.floor);
    if(id!==transition||preview||!joined)return;
    enter(view,data.id,data.players);
    for(const [player,pose] of data.poses)posePlayer(scene.players.get(player),pose.index,performance.now()-pose.start);
    data.poses.clear();
  }catch(err){
    if(id!==transition||preview||!joined)return;
    console.error(err);
    toast(err.message);
    $('#fog span').textContent=t('地图加载失败，请刷新重试');
    fog.append(button(t('匹配公开房间'),()=>go('@public')));
  }
}
function receive(msg){
  if(msg.type==='friends')return friends.receive(msg);
  if(msg.type==='welcome')return welcome(msg);
  if(msg.type==='avatarLimit')return setAvatarLimit(msg.limit);
  if(msg.type==='stairs'&&!preview)return finishStairs(msg);
  if(msg.type==='reportResult')return reports.result(msg);
  if(msg.type==='communityChanged')return refreshCommunity?.(msg.kind);
  if(msg.type==='skinBlocked'){
    if(avatar)applyPlayer({profile,avatar:null,lastCustom:avatar},false);
    return toast(t('该作品已被封锁'));
  }
  if(msg.type==='worldRemoved'){
    transition++;
    session=null;
    room='lantern';
    if(!preview){close();chat.close();fog.hidden=false;}
    join(room);
    return toast(t('世界已下架，正在返回小镇'));
  }
  if(msg.type==='moderated')return toast(msg.apply?t('账号或作品受到限制')+' · '+msg.notice:t('限制已解除'));
  if(msg.type==='error'){
    if(msg.code==='loginRequired'&&identity.account)return expired();
    if(joined){
      if(!fog.hidden&&!preview&&session&&scene.self===session.id){
        scene.roster(session.players);
        hold.refresh();
      }
      fog.hidden=true;status();painter.refresh();
      if(!session)socket.close();
    }
    else if(returnMap){
      room=returnMap;
      returnMap=null;
      return join(room);
    }
    else if(room){room='';join(room);}
    else $('#fog span').textContent=t(msg.message);
    return toast(msg.message);
  }
  if(!joined||!session)return;
  const live=!preview&&fog.hidden;
  if(msg.type==='mapVisibility'){
    session.mapVisibility=msg.visibility;
    updateMapVisibility(session);
  }
  if(msg.type==='worldRetired'){
    session.owner=false;
    status();
    toast(t('世界已变更。本房可继续游玩，已停止接待新玩家和修改挂画。'));
  }
  if(msg.type==='hold'&&!preview)hold.receive(msg);
  if(msg.type==='emote'&&!preview){
    if(live)posePlayer(scene.players.get(msg.id),msg.index,msg.elapsed);
    else session.poses.set(msg.id,{index:msg.index,start:performance.now()-msg.elapsed});
  }
  if(msg.type==='players'){
    session.poses.delete(msg.resetEmote);
    const reset=live&&scene.players.get(msg.resetEmote);
    if(reset)reset.sprite.userData.pose=null;
    for(const id of msg.left??[])session.poses.delete(id);
    session.players=mergePlayers(session.players,msg);
    session.actors=new Map(session.players.map(p=>[p.actor,p]));
    friends.roomChanged();
    session.hostId=msg.hostId;
    skins.prepare(session);
    if(live){scene.roster(session.players);hold.refresh();}
    status();
  }
  if(msg.type==='roomSettings'){
    session.settings=msg.settings;
    session.capacity=msg.settings.capacity;
    status();
  }
  if(msg.type==='wordSetAdded')roomPanel.updateChoices([msg.wordSet]);
  if(msg.type==='wordSetRemoved')roomPanel.removeChoice(msg.id);
  if(msg.type==='move'){
    session.poses.delete(msg.id);
    const person=session.players.find(p=>p.id===msg.id);
    if(person)Object.assign(person,{x:msg.x,y:msg.y,dir:msg.dir});
    if(live)scene.move(msg);
  }
  if(msg.type==='chat'&&live)chat.receive(msg,session);
  if(msg.type==='chatRemoved')chat.remove(msg.target);
  if(msg.type==='paint')painter.receive(msg);
  if(msg.type==='art'){
    if(msg.art)session.art[msg.point]=msg.art;
    else delete session.art[msg.point];
    if(live){scene.picture(msg.point,msg.art?.pixels);toast(msg.art?t('已展出《{title}》',{title:msg.art.title}):t('画作已取下'));}
  }
}
let leaving=false;
function disconnect(code=1000){
  leaving=true;
  socket?.close(code);
}
function clearRoom(){
  friends.reset();
  if(!preview)pendingFloor=null;
  joined=false;transition++;session=null;
  painter.reset();hold.reset();scene.bubbles.clear();status();
  if(!preview&&scene.me)scene.roster([scene.me]);
}
function pauseRoom(){
  // This tab is yielding its seat to a signed-in tab, not reconnecting.
  disconnect(4003);
  clearRoom();
  close();chat.close();hideActions();
  fog.hidden=false;
  $('#fog span').textContent=t('已在其他窗口进入房间');
  $('#fog div button')?.remove();
  $('#fog div').append(button(t('重新进入'),reloadIdentity));
}
addEventListener('pagehide',()=>disconnect());
addEventListener('pageshow',event=>{
  if(event.persisted)location.reload();
});
function connect(){
  if(leaving)return;
  skins=roomSkins(token);
  socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+SOCKET_PATH);
  socket.onopen=()=>join(room);
  socket.binaryType='arraybuffer';
  socket.onmessage=e=>{
    if(leaving)return;
    if(typeof e.data==='string')receive(JSON.parse(e.data));
    else if(joined&&session?.sync===1)receiveMoves(e.data,session.actors,session.id,receive);
  };
  socket.onclose=event=>{
    if(leaving)return;
    reports.result({error:'暂时无法连接服务器'});
    if(event.code===4001)return expired();
    if(event.code===4002)return pauseRoom();
    clearRoom();
    if(scene.me)fog.hidden=true;
    else $('#fog span').textContent=t('正在重新连接…');
    setTimeout(connect,1800);
  };
}
let portraitVersion=0;
async function profilePic(){
  $('#profileName').textContent=profile.name;
  const version=++portraitVersion;
  try{
    const sheet=await imageFor(avatar,profile.color);
    if(version===portraitVersion){
      drawPortrait($('#profile canvas'),sheet);
      const face=$('.account-hero canvas');
      if(face)drawPortrait(face,sheet);
    }
  }catch{toast(t('头像加载失败，请重新上传角色'));}
}
function setAvatarLimit(limit){
  if(limit===avatarLimit)return;
  avatarLimit=limit;
  updateWardrobe?.(limit);
  // The saved custom character remains available after renewal.
  if(avatar?.frameWidth>limit){
    applyPlayer({profile,avatar:null,lastCustom:avatar},false);
    toast(t('已切换为内置造型，续期后可重新选择高清角色'));
  }
}
function applyPlayer(next,sync=true){
  ({profile,avatar,lastCustom}=next);
  if(avatar?.frameWidth>avatarLimit)avatar=null;
  if(identity.account)identity.account.name=profile.name;
  const nickname=$('.account-hero b');
  if(nickname)nickname.textContent=profile.name;
  if(!posePanel.hidden)showActions();
  profilePic();
  if(preview && scene.me){
    scene.me.sprite.userData.pose=null;
    scene.roster([{...profile,x:scene.me.x,y:scene.me.y,dir:scene.me.dir,id:'local',avatar}]);
  }
  if(sync&&joined)send({type:'profile',...profile,avatar});
}
function reloadIdentity(){
  disconnect();
  close();
  location.reload();
}
function expired(){
  sessionStorage.setItem('ow-login-expired','1');
  reloadIdentity();
}
function creationContext(){
  return {open,go,id:identity.account?.id,expired,community,reports,login:accountPanel,
    mine:key=>workshop(null,key),
    get avatarLimit(){return avatarLimit;},
    editSkin:skin=>showWardrobe(true,{avatar:skin,lastCustom:skin}),
    wearSkin:skin=>saveOutfit({...profile},skin,skin)};
}
function accountPanel(loginHint){
  showAccount({open,close,status:identity,profile,portrait:$('#profile canvas'),edit:()=>showWardrobe(),
    workshop,context:creationContext(),back:accountPanel,loginHint:typeof loginHint==='string'?loginHint:undefined});
}
$('#profile').onclick=accountPanel;
function selectPlayer(id){
  if(preview||!joined||!fog.hidden||dialog.open||pendingFloor)return;
  if(!identity.account)return accountPanel(t('登录后可以添加好友、私聊和互发房间邀请。'));
  walk.stop();
  if(id)friends.select(id);
  else friends.show();
}
$('#friends').onclick=()=>selectPlayer();
function showWardrobe(editActions=false,draft){
  if(editActions&&!identity.account)return accountPanel();
  open(t('我的角色'),'pencil');
  renderWardrobe(body,editActions,next=>workshop(next),draft);
}
function renderWardrobe(target,editActions,openUpload,draft){
  updateWardrobe=wardrobe({body:target,close,profile,avatar,lastCustom,...draft,openUpload,avatarLimit,
    editActions,openSkins:()=>workshop(null,'skins'),guestLogin:identity.account?null:accountPanel,save:saveOutfit});
}
async function saveOutfit(next,selected,custom,visibility){
  if(selected?.frameWidth>avatarLimit){
    toast(t('128 × 128 角色需要 Plus 会员'));
    return false;
  }
  if(identity.account){
    try{
      const {name}=await saveAppearance(identity.account.id,next,selected,custom===lastCustom?null:custom,visibility);
      next.name=name;
    }catch(error){
      if(error.status===401)return expired();
      if(error.original){
        community('skins',()=>workshop(null,'skins'),error.original);
        return false;
      }
      toast(error.status?error.message:t('暂时无法连接服务器'));
      return false;
    }
  }
  try{savePlayer(next,selected,custom,identity.account?.id);}
  catch{if(!identity.account)toast(t('存储空间不足，本次换装可能无法保留'));}
  applyPlayer({profile:next,avatar:selected,lastCustom:custom});
  if(identity.account)toast(t('角色已保存到账号'));
  return true;
}
function play(index){
  if(!actionsFor(avatar)[index]||!scene.me)return;
  hideActions();walk.stop();
  if(preview)posePlayer(scene.me,index);
  else if(!send({type:'emote',index}))toast(t('连接成功后即可播放动作'));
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
  if(dialog.open||chat.open||e.repeat||e.isComposing||e.altKey||e.metaKey||e.ctrlKey||!fog.hidden)return;
  if(e.code==='Escape')hideActions();
  else if(e.code==='KeyB'&&!preview)emote.click();
  else if(/^Digit[1-8]$/.test(e.code))play(Number(e.code.at(-1))-1);
});
function use(p){
  if(p.kind==='board')return game();
  if(p.kind==='boat'||p.kind==='travel')return harbor();
  if(p.kind==='portal')return go(p.target,p.arrival);
  if(p.kind==='gallery')return gallery.show(p);
}
function game(){
  if(preview)return toast(t('地图发布后即可和朋友一起开局'));
  if(session?.active)return painter.details();
  roomPanel.show();
}
$('#album').onclick=()=>painter.show('album');
$('#free').onclick=()=>painter.show('free');
$('#copyRoom').onclick=()=>copyText(open,room,t('房间号'));
$('#navigate').onclick=$('#place').onclick=()=>showNavigation({open,close,scene,walk,artworkPreview:gallery.artworkPreview,session:currentRoom(),harbor});
function harbor(filter='rooms',container){
  if(preview)return toast(t('本地预览中，退出预览后即可乘船'));
  return showHarbor({open,token,room,go,filter,container,id:identity.account?.id,workshop});
}
function community(key='skins',back,target){
  refreshCommunity=showCommunity(creationContext(),key,back,target);
}
$('#community').onclick=()=>community();
function workshop(draft,key='maps'){
  if(!identity.account)return accountPanel();
  let initial=draft?.profile?draft:null;
  showWorkshop({...creationContext(),initial:key,backToMaps:()=>workshop(),characterFirst:!!initial,
    character(target){renderWardrobe(target,false,null,initial);initial=null;}},async source=>{
    if(!joined)return toast(t('连接服务器后请重新预览'));
    const current=session;
    try{
      const view=await floorView(source);
      if(!joined||current!==session||!$('.creation-form'))return;
      preview=source;
      close();
      enter(view,'local',[{...profile,...view.map.spawn,id:'local',avatar,dir:'down'}]);
    }catch(error){toast(error.message);}
  });
}
function exitPreview(target,create){
  pendingFloor=null;
  preview=null;
  session=null;
  go(target,undefined,create);
}
$('#workshop').onclick=workshop;
$('#entries').onclick=()=>{
  if(!preview||pendingFloor)return;
  const {x,y,dir}=scene.me;
  const current=preview;
  const part=scene.map.parts?.find(p=>canWalk(p.map,x-p.x,y-p.y))??{id:MAIN,x:0,y:0,map:preview.map};
  const floor=scene.map.id??MAIN;
  async function apply(bytes,reset=false){
    const form=body.firstChild;
    try{
      const source=await decodeScene(bytes);
      const view=await floorView(source,reset?MAIN:floor);
      if(current!==preview||!form.isConnected)return;
      preview={...source,bytes};
      const pos=!reset&&canWalk(view.map,x,y)?{x,y}:view.map.spawn;
      close();
      enter(view,'local',[{...profile,...pos,id:'local',avatar,dir}],!reset);
      toast(t('入口已更新，可继续试走或导出地图'));
    }catch(error){toast(error.message);}
  }
  editEntries({open,token,bytes:preview.bytes,part,position:{x:x-part.x,y:y-part.y},apply,
    stitch:()=>editStitches({open,preview,apply,floor,position:{x,y},view:scene.map})});
};
$('#exportMap').onclick=()=>downloadFile(preview.map.name+'.owmap',new Blob([preview.bytes],{type:'application/octet-stream'}));
$('#exit').onclick=()=>{
  if(!joined)return toast(t('请稍等，正在重连'));
  exitPreview(room);
};
$('#publish').onclick=()=>publishOptions(open,async(mapVisibility,roomVisibility)=>{
  if(!joined)return toast(t('请稍等，正在重连'));
  $('#publish').disabled=$('#exit').disabled=$('#entries').disabled=$('#exportMap').disabled=true;
  try{
    const id=await publishMap(identity.account.id,preview.bytes,mapVisibility);
    if(!joined){close();toast(t('已保存到我的地图，请在重连后开房'));return;}
    exitPreview(id,roomVisibility);
  }catch(e){if(e.status===401)return expired();toast(e.message);}
  finally{$('#publish').disabled=$('#exit').disabled=$('#entries').disabled=$('#exportMap').disabled=false;}
});
async function start(){
  try{identity=await loginStatus();}catch{toast(t('暂时无法读取账号，已切换为游客'));}
  const id=identity.account?.id;
  if(sessionStorage.getItem('ow-login-expired')){
    sessionStorage.removeItem('ow-login-expired');
    toast(t('登录已失效'));
  }
  finishSignIn?.(identity.account);
  if(id){
    $('#profile small').textContent=t('账号');
    $('#profile').title=t('我的账号');
    $('#profile').setAttribute('aria-label',t('我的账号'));
  }
  let player=await readPlayer(id,identity.account?.name);
  if(id){
    try{player=await restoreAppearance(id,player);}
    catch(error){
      if(error.status===401)return expired();
      toast(t('角色同步失败，暂时使用本机造型'));
    }
  }
  ({profile,avatar,lastCustom}=player);
  watchPlayer(applyPlayer,id,destination=>{
    if(destination&&destination===room)pauseRoom();
    else reloadIdentity();
  });
  profilePic();
  connect();
}
start();
