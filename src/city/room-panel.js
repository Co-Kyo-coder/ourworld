import { DRAW_TIMES } from '../../shared/painting.js';
import { DEFAULT_WORD_SET } from '../../shared/word-sets.js';
import { drawPortrait, imageFor } from '../skins.js';
import { listWordSets } from './catalog.js';
import { $, el, row, toast } from './hud.js';

function playerRow(player){
  const face=el('canvas');
  const name=el('span',player.name);
  const item=el('li');
  name.title=player.name;
  item.append(face,name);
  imageFor(player.avatar,player.skin,player.color).then(sheet=>drawPortrait(face,sheet))
    .catch(()=>{face.hidden=true;});
  return item;
}

export function createRoomPanel({open,send}){
  const panel=$('#roomMembers'),list=$('#playerList');
  const toggle=$('#toggleMembers'),rules=$('#roomRules');
  const sets=new Map([[DEFAULT_WORD_SET.id,DEFAULT_WORD_SET]]);
  let room,roster,hostId,settings,self,loading;
  const isHost=()=>self===hostId;
  function expand(value){
    list.hidden=!value;
    toggle.setAttribute('aria-expanded',String(value));
  }
  toggle.onclick=()=>expand(list.hidden);

  function showMembers(players){
    const makeItem=player=>{
      const item=playerRow(player);
      if(player.id===self)item.append(el('small','我','member-self'));
      if(player.id===hostId)item.append(el('b','房主','member-host'));
      return item;
    };
    list.replaceChildren(...players.map(makeItem));
    $('#body .room-list')?.replaceChildren(...players.map(makeItem));
    rules.textContent=isHost()?'设置':'规则';
    rules.setAttribute('aria-label',isHost()?'房间设置':'比赛规则');
  }

  function update(data,online){
    panel.hidden=!online;
    if(!data){loading=null;return;}
    if(!data.settings)return;
    if(data.room!==room)expand(true);
    const changed=hostId!==data.hostId || settings!==data.settings;
    if(roster!==data.players || changed){
      room=data.room;
      hostId=data.hostId;
      self=data.id;
      settings=data.settings;
      sets.set(settings.wordSet.id,settings.wordSet);
      if(roster!==data.players)showMembers(data.players);
      roster=data.players;
      if(changed){
        const fields=$('#body .match-settings');
        if(fields)render(fields);
      }
    }
  }

  function updateChoices(items){
    for(const set of items)sets.set(set.id,set);
    const select=$('#body .match-settings [name=wordSetId]');
    if(select)fillChoices(select,select.value);
  }
  function fillChoices(select,value){
    select.replaceChildren(...Array.from(sets.values(),set=>
      new Option(set.name+(set.count?' · '+set.count+' 词':''),set.id)));
    select.value=value;
  }
  function loadChoices(){
    if(loading)return;
    loading=listWordSets().then(updateChoices).catch(()=>{
      loading=null;
      toast('词集列表加载失败，请重新打开设置');
    });
  }
  function selectField(text,key){
    const field=el('label',text);
    const select=el('select');
    select.name=key;
    select.setAttribute('aria-label',text);
    select.onchange=()=>{
      const value=key==='drawSeconds'?Number(select.value):select.value;
      if(!send({type:'roomSettings',room,[key]:value})){
        toast('正在重连，请稍后再试');
        render(field.parentElement);
      }
    };
    field.append(select);
    return {field,select};
  }
  function render(container){
    if(!settings)return;
    const {wordSet,drawSeconds}=settings;
    if(!isHost()){
      const info=row(el('span','词集 · '+wordSet.name,'setting-word'),el('span','每轮绘画 '+drawSeconds+' 秒'));
      container.replaceChildren(info,el('small','比赛设置由房主调整。'));
      return;
    }
    loadChoices();
    const current=container.querySelector('[name=wordSetId]');
    if(current){
      current.value=wordSet.id;
      container.querySelector('[name=drawSeconds]').value=String(drawSeconds);
      return;
    }
    const words=selectField('比赛词集','wordSetId');
    fillChoices(words.select,wordSet.id);
    const time=selectField('每轮绘画时长','drawSeconds');
    for(const seconds of DRAW_TIMES)time.select.add(new Option(seconds+' 秒',seconds));
    time.select.value=String(drawSeconds);
    container.replaceChildren(words.field,time.field);
  }
  function controls(){
    const container=el('div',null,'match-settings');
    render(container);
    return container;
  }
  function gameOptions(){
    const section=el('details',null,'round-settings');
    section.append(el('summary','后续比赛设置'),controls(),
      el('small','新时长从下一次开画生效。新词集从下次抽词生效。'));
    return section;
  }
  rules.onclick=()=>{
    const body=open('房间比赛设置','game');
    body.append(controls(),el('p','设置自动同步到本房间。绘画时长从下一次开画生效，词集从下一次抽词生效。接龙只在开局抽词。'),
      el('h3','房间成员'),el('ul',null,'room-list'));
    showMembers(roster);
  };
  return {update,updateChoices,controls,gameOptions};
}
