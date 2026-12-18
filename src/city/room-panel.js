import { t,wordListName } from '../i18n.js';
import { DRAW_TIMES, PAINT_MODES } from '../../shared/painting.js';
import { DEFAULT_WORD_SET } from '../../shared/word-sets.js';
import { drawPortrait, imageFor } from '../skins.js';
import { listWordSets } from './catalog.js';
import { $, button, el, row, toast } from './hud.js';

function playerRow(player){
  const face=el('canvas');
  const name=el('span',player.name);
  const item=el('li');
  name.title=player.name;
  item.append(face,name);
  imageFor(player.avatar,player.color).then(sheet=>drawPortrait(face,sheet))
    .catch(()=>{face.hidden=true;});
  return item;
}

export function createRoomPanel({open,send,reports,details}){
  const list=$('#playerList');
  const toggle=$('#toggleMembers'),game=$('#game');
  const sets=new Map([[DEFAULT_WORD_SET.id,DEFAULT_WORD_SET]]);
  let room,roster,hostId,settings,self,loading,session,active=false,scores;
  const isHost=()=>self===hostId;
  const seatLimit=()=>Math.min(settings.capacity,PAINT_MODES[settings.mode].max);
  function updateMatchAction(action){
    const playing=scores.has(self);
    action.disabled=!active&&!playing&&scores.size>=seatLimit();
    action.classList.toggle('ink-primary',!active&&!playing&&!action.disabled);
    action.textContent=active?(playing?t('打开画桌'):t('观看比赛')):
      playing?t('取消参赛'):action.disabled?t('名额已满'):t('参加比赛');
    action.onclick=active?details:()=>{
      if(!send({type:'paint',room,action:playing?'leave':'join'}))toast(t('正在重连，请稍后再试'));
    };
  }
  game.onclick=show;
  function expand(value){
    list.hidden=!value;
    toggle.setAttribute('aria-expanded',String(value));
  }
  toggle.onclick=()=>expand(list.hidden);
  const compact=matchMedia('(max-width: 960px), (max-height: 520px)');
  compact.onchange=()=>{if(active&&compact.matches)expand(false);};

  function showMembers(players){
    const makeItem=(player,detail=false)=>{
      const item=playerRow(player);
      if(player.offline)item.append(el('small',t('重连中')));
      if(scores?.has(player.id)){
        item.append(el('small',active&&settings.mode==='group'?String(scores.get(player.id)):t('参赛者')));
      }else if(active||detail)item.append(el('small',t('旁观者')));
      if(player.id===self)item.append(el('small',t('我'),'member-self'));
      if(player.id===hostId)item.append(el('b',t('房主'),'member-host'));
      return item;
    };
    list.replaceChildren(...players.map(p=>makeItem(p)));
    $('#body .room-list')?.replaceChildren(...players.map(player=>{
      const item=makeItem(player,true);
      if(player.id!==self&&reports.enabled()){
        const options=[{kind:'name',target:player.id,name:player.name}];
        if(player.avatar)options.push({kind:'skin',target:player.id,profile:player.profile});
        item.append(reports.control('举报',player.name,...options));
      }
      return item;
    }));
  }

  function update(data,online){
    $('#roomStatus').hidden=!online;
    if(!online)expand(false);
    game.hidden=!online||!data?.settings;
    if(!data){
      loading=roster=session=null;
      sets.clear();
      sets.set(DEFAULT_WORD_SET.id,DEFAULT_WORD_SET);
      active=false;
      list.replaceChildren();
      $('#body .room-list')?.replaceChildren();
      return;
    }
    if(!data.settings)return;
    session=data;
    if(data.room!==room)expand(false);
    const changed=self!==data.id || hostId!==data.hostId || settings!==data.settings || active!==!!data.active || scores!==data.scores;
    if(roster!==data.players || changed){
      if(!active&&data.active&&compact.matches)expand(false);
      active=!!data.active;
      scores=data.scores??new Map();
      room=data.room;
      hostId=data.hostId;
      self=data.id;
      settings=data.settings;
      $('#roomStatus').classList.toggle('playing',active);
      $('#roomPhase').textContent=(active?t('比赛中'):t('等待中'))+' · '+(scores.has(self)?t('参赛者'):t('旁观者'));
      $('#playerCount').textContent=scores.size;
      $('#spectatorCount').textContent=data.players.length-scores.size;
      updateMatchAction($('#matchAction'));
      if(isHost()&&!sets.has(settings.wordSet.id))sets.set(settings.wordSet.id,settings.wordSet);
      roster=data.players;
      showMembers(roster);
      reportButtons();
      const fields=$('#body .match-settings');
      if(fields)render(fields);
      const roomFields=$('#body .room-settings');
      if(roomFields)renderRoom(roomFields);
    }
  }

  function updateChoices(items){
    for(const set of items)sets.set(set.id,set);
    const select=$('#body .match-settings [name=wordSetId]');
    if(select)fillChoices(select,select.value);
  }
  function fillChoices(select,value){
    // Imports keep the original name and prompts. Keep the current selection
    // stable, otherwise prefer the host's copy over the public source.
    const choices=new Map();
    for(const set of sets.values()){
      const existing=choices.get(set.name);
      if(!existing||set.id===value||existing.id!==value&&set.owner)choices.set(set.name,set);
    }
    select.replaceChildren(...Array.from(choices.values(),set=>
      new Option((set.visibility==='private'?t('非公开')+' · ':'')+wordListName(set)+(set.count?' · '+set.count+t(' 词'):''),set.id)));
    select.value=value;
  }
  function loadChoices(){
    if(loading)return;
    const pending=loading=listWordSets();
    pending.then(items=>{
      if(loading===pending)updateChoices(items);
    }).catch(()=>{
      if(loading!==pending)return;
      loading=null;
      toast(t('词集列表加载失败，请重新打开设置'));
    });
  }
  function selectField(text,key){
    const field=el('label',text);
    const select=el('select');
    select.name=key;
    select.setAttribute('aria-label',text);
    select.onchange=()=>{
      const value=key==='drawSeconds'||key==='capacity'?Number(select.value):select.value;
      if(!send({type:'roomSettings',room,[key]:value})){
        toast(t('正在重连，请稍后再试'));
        select.value=String(key==='wordSetId'?settings.wordSet.id:settings[key]);
      }
    };
    field.append(select);
    return {field,select};
  }
  function value(label,text,cls){
    const field=el('div',null,'setting-value');
    field.append(el('small',label),el('span',text,cls));
    return field;
  }
  function renderRoom(container){
    const {capacity,limit}=settings;
    if(!isHost())return container.replaceChildren(value(t('房间人数上限'),capacity+t(' 人')));
    const size=selectField(t('房间人数上限'),'capacity');
    for(let n=Math.max(Math.min(limit,2),roster.length);n<=limit;n++)size.select.add(new Option(n+t(' 人'),n));
    size.select.value=String(capacity);
    container.replaceChildren(size.field);
  }
  function render(container){
    const {wordSet,drawSeconds,mode,capacity}=settings;
    const rule=PAINT_MODES[mode],max=seatLimit();
    const playing=scores.has(self);
    const team=el('div',null,'match-roster');
    const action=el('button');
    updateMatchAction(action);
    const names=el('div',null,'ink-seats');
    const members=new Map(roster.map(p=>[p.id,p]));
    for(const id of scores.keys()){
      const p=members.get(id);
      if(p)names.append(el('span',p.name+(id===self?t('（你）'):'')+(p.offline?' · '+t('重连中'):'')));
    }
    team.append(row(el('b',t('参赛')+' '+scores.size+' / '+max),action),names);
    if(!playing)team.append(el('small',active?t('比赛期间，旁观者只能查看消息'):
      action.disabled?t('参赛名额已满'):t('未参赛将作为旁观者，比赛期间不能发言。')));
    const description=el('small',t(rule.description));
    if(!isHost()){
      container.replaceChildren(team,value(t('房主'),members.get(hostId)?.name??''),
        value(t('选择玩法'),t(rule.label)),value(t('每轮绘画时长'),drawSeconds+t(' 秒')),
        value(t('比赛词集'),wordListName(wordSet),'setting-word'),description);
      return;
    }
    loadChoices();
    const modes=selectField(t('选择玩法'),'mode');
    for(const [id,item] of Object.entries(PAINT_MODES)){
      const option=new Option(t(item.label),id);
      option.disabled=item.max<scores.size||item.min>capacity;
      modes.select.add(option);
    }
    modes.select.value=mode;
    modes.select.disabled=active;
    const words=selectField(t('比赛词集'),'wordSetId');
    fillChoices(words.select,wordSet.id);
    const time=selectField(t('每轮绘画时长'),'drawSeconds');
    for(const seconds of DRAW_TIMES)time.select.add(new Option(seconds+t(' 秒'),seconds));
    time.select.value=String(drawSeconds);
    const start=button(active?t('结束比赛'):t('开始游戏'),()=>{
      send({type:'paint',room,action:active?'stop':'start'});
    },'ink-primary');
    start.dataset.match='';
    const missing=rule.min-scores.size;
    const offline=roster.some(p=>scores.has(p.id)&&p.offline);
    start.disabled=!active&&(missing>0||offline);
    const hint=active?t('比赛中'):capacity<rule.min?t('请在房间设置中提高人数上限'):offline?t('请等待离线玩家重连'):
      missing>0?t('还差 {count} 位画友',{count:missing}):t('可以开始比赛了');
    container.replaceChildren(team,modes.field,time.field,words.field,description,row(el('small',hint),start));
  }
  function show(){
    if(!session||game.hidden)return;
    const body=open(t('比赛设置'),'game');
    const container=el('div',null,'match-settings');
    body.append(container);
    render(container);
  }
  $('#roomDetails').onclick=()=>{
    if(!session)return;
    const body=open(t('房间设置'),'friends');
    const fields=el('div',null,'room-settings');
    body.append(fields,el('h3',t('房间成员')),el('ul',null,'room-list'),el('div',null,'row room-reports'));
    renderRoom(fields);
    reportButtons();
    showMembers(roster);
  };
  function reportButtons(){
    const row=$('#body .room-reports');
    if(!row||!reports.enabled())return;
    row.replaceChildren();
    if(!session.official&&!session.owner)row.append(reports.control('举报世界',$('#mapName').textContent,{kind:'world',target:session.mapId}));
    const set=settings.wordSet;
    if(set.id!=='system')row.append(reports.control('举报词集',set.name,{kind:'set',target:set.id}));
  }
  function removeChoice(id){
    sets.delete(id);
    updateChoices([]);
  }
  return {update,updateChoices,removeChoice,show,reportButtons};
}
