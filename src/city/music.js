import lanterns from './music/lanterns.mp3';
import rain from './music/rain.mp3';
import {musicPlayer} from './music-player.js';
import {t} from '../i18n.js';
import {$,el,button,row} from './hud.js';

export function setupMusic(open){
  const audio=$('#bgm'),trigger=$('#music');
  const player=musicPlayer(audio,[
    {name:t('千灯晚渡'),path:lanterns,official:true},
    {name:t('雨落窗边'),path:rain,official:true}
  ],render);
  const saved=Number(localStorage.getItem('ow-volume')??.35);
  audio.volume=saved>=0&&saved<=1?saved:.35;
  player.setPaused(localStorage.getItem('ow-music-paused')==='1');
  const sync=()=>player.visibility(document.hidden);
  sync();
  document.addEventListener('visibilitychange',sync);
  for(const name of ['pointerdown','keydown','touchend'])document.addEventListener(name,player.unlock,true);
  trigger.onclick=()=>{
    const body=open(t('背景音乐'),'album');
    const line=el('section',null,'creation-form');
    const skip=button(t('下一首'),player.next);
    const pause=button('',()=>{
      player.setPaused(!player.paused);
      localStorage.setItem('ow-music-paused',player.paused?'1':'0');
    });
    pause.id='musicPause';
    const volume=el('input');
    volume.type='range';volume.min=0;volume.max=100;volume.value=Math.round(audio.volume*100);
    volume.setAttribute('aria-label',t('音乐音量'));
    const meter=el('label');
    const label=el('span');
    volume.oninput=()=>{
      audio.volume=volume.valueAsNumber/100;
      localStorage.setItem('ow-volume',String(audio.volume));
      label.textContent=t('音乐音量')+' · '+volume.value+'%';
      render();
    };
    meter.append(label,volume);
    const title=el('b');title.id='song';
    const subtitle=el('small');subtitle.id='musicSource';
    line.append(subtitle,title,row(pause,skip),meter);
    body.append(line);
    volume.oninput();
  };
  function render(){
    const {current,paused,blocked}=player;
    trigger.textContent=paused||!audio.volume?'♩':'♫';
    trigger.title=t('背景音乐')+(current?' · '+current.name:'');
    const title=$('#song');
    if(!title)return;
    title.textContent=current?.name??t('暂无可播放的音乐');
    $('#musicSource').textContent=blocked?t('点击播放以开启音乐'):current?.official?t('官方音乐 · 随机播放'):t('地图音乐 · 随机播放');
    $('#musicPause').textContent=paused||blocked?t('播放'):t('暂停');
  }
  return player;
}
