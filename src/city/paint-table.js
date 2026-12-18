import { t,wordListName } from '../i18n.js';
import { PAPER, PAINT_MODES, isDrawingArtist, applyPixels, pixelUpdate } from '../../shared/painting.js';
import { el, button } from './hud.js';
import { editor, renderArt, surface } from './pixel-editor.js';
import { gameFrame } from './game-frame.js';
import { review } from './paint-review.js';

const relay = s => s?.mode === 'relay';
const artist = s => !s.spectator && isDrawingArtist(s.phase,s.mode,s.artist,s.self);
const drawing = s => s && !s.submitted && artist(s);
const guessing = s => !s.spectator && (relay(s) ? s.phase === 'guess' && !s.submitted : s.phase === 'draw' && !artist(s));

export function createTable({send, toast, board, save, open, close, scene, chat, ready, onState}) {
  let root, state, clock, pending, localPixels, previousDrawing, viewKey, seenTurn, bookIndex = 0;

  const get = selector => root.querySelector(selector);

  function action(action,extra) {
    const sent = send({type:'paint',turn:state?.turn,action,...extra});
    if (!sent) toast(t('连接画桌后才能操作'));
    return sent;
  }
  function flush() {
    clearTimeout(pending);
    pending = null;
    if (drawing(state) && localPixels && localPixels !== state.pixels) {
      // The server only echoes ink to the other players.
      if (action('ink',state.incremental?pixelUpdate(state.pixels,localPixels):{pixels:localPixels})) state.pixels = localPixels;
    }
  }
  function finishDrawing() {
    clearTimeout(pending);
    pending = null;
    localPixels = null;
  }
  function tick() {
    if (!state) return;
    const seconds=Math.max(0,Math.ceil((state.until-Date.now())/1000));
    scene.gameFrame?.time(seconds);
    const time=root&&get('time');
    if(time)time.textContent=seconds+t(' 秒');
  }

  function seatList() {
    const list = get('.ink-seats');
    list.replaceChildren(...state.seats.map(s=>{
      const role = !relay(state) && s.id === state.artist ? t('画师 ') : '';
      const score = relay(state) || state.phase === 'waiting' ? '' : ' · '+s.score;
      return el('span',role+s.name+(s.id === state.self ? t('（你）') : '')+score);
    }));
  }

  function caption() {
    const {phase,word,winner,artist,self,length,step,steps,submitted} = state;
    if (phase==='review')return t('接龙回放');
    if (relay(state)) {
      if(state.spectator)return t('旁观者')+' · '+(phase==='choose'?t('选词'):phase==='draw'?t('绘画中'):t('猜词'));
      if (submitted) return t('已提交，等待其他画友');
      if (phase === 'choose') return t('选一个词作为起点');
      return t('第 {step} / {steps} 棒 · ',{step,steps})+(phase === 'draw' ? t('请画「{word}」',{word}) : t('猜猜上一棒画了什么'));
    }
    const name = state.seats.find(p=>p.id===artist)?.name;
    if (phase === 'choose') return self === artist ? t('轮到你选词') : name+t(' 正在选词');
    if (phase === 'draw') return self === artist ? t('请画「{word}」',{word}) : name+t(' 正在画 · ')+length+t(' 个字');
    return (winner ? winner+t(' 猜中了') : t('时间到'))+' · '+word;
  }

  function setupTurn() {
    const chain = relay(state), editing = drawing(state);
    const {phase,options,pixels,submitted} = state;
    const privateLeg=chain&&state.spectator;
    const covered = phase === 'choose'||privateLeg;
    root.innerHTML = `<div class="ink-layout">
      <div class="ink-stage">${surface}
        ${covered ? '<div class="ink-cover"><b></b><span></span><div class="ink-options"></div></div>' : ''}
      </div>
      <div class="ink-side">
        <div class="ink-row"><small></small><time></time></div>
        <small class="ink-set-name"></small>
        <b class="ink-caption" aria-live="polite"></b>
        <div class="ink-seats"></div>
        ${editing ? '<div class="ink-tools"></div>' : ''}
        <small class="ink-info"></small>
      </div></div>`;
    const side = get('.ink-side');
    get('.ink-set-name').textContent = t('词集 · ')+wordListName(state.wordSet);
    if(privateLeg){
      get('.ink-cover b').textContent=t('接龙进行中');
      get('.ink-cover span').textContent=t('回放时可以查看所有画作。');
    }else if (covered) {
      get('.ink-cover b').textContent = submitted ? t('已选择「{word}」',{word:state.word}) :
        options ? t('选一个词来画') : t('画师正在选词');
      get('.ink-cover span').textContent = options&&!submitted ? t('超时自动选择第一项') : t('即将开画');
      if (options && !submitted) {
        for (const word of options) get('.ink-options').append(button(word,()=>action('choose',{word})));
      }
    }
    if (editing) {
      localPixels ??= pixels;
      editor(root,localPixels,next=>{
        localPixels = next;
        if (!chain) board(next);
        frameContent();
        pending ??= setTimeout(flush,75);
      },()=>{});
    }
    const mine = chain ? phase==='draw'&&!state.spectator :
      state.self===state.artist && (phase==='draw'||phase==='reveal');
    const last = chain && phase==='guess' && previousDrawing;
    if (mine || last) {
      const bar=el('div',null,'ink-row ink-toolset');
      const keep=button(last?t('保存我上一棒的画'):t('保存到画册'),()=>{
        save(previousDrawing ?? {title:state.word,pixels:localPixels??state.pixels});
      });
      keep.dataset.save='';
      bar.append(keep);
      if (chain && editing) bar.append(button(t('交画传给下一位'),()=>{
        if (localPixels === PAPER) return toast(t('先画上几笔吧'));
        action('submit',{pixels:localPixels});
      },'ink-primary'));
      side.append(bar);
    }
    if(artist(state))chat.dock(get('.ink-stage'));
    else if(!chain||privateLeg||guessing(state))chat.dock(side);
    get('.ink-info').textContent = state.spectator?t('比赛期间，旁观者只能查看消息'):chain ?
      (submitted ? (state.text ? t('你的猜词「{text}」',{text:state.text}) : t('所有人完成后自动传递。')) :
       editing ? t('仅下一位能看画。超时自动交画，想留存请手动保存。') :
       guessing(state) ? (pixels === PAPER ? t('上一棒未作画，试着猜一个词吧。') : t('只有一次机会，猜词会原样传递。')) : t('每人只看上一棒，最后一起回看。')) :
      (phase === 'reveal' ? t('倒计时结束后轮换画师。') : editing ? t('作品不会自动保存，揭晓后仍可保存到画册。') : t('先猜中得 2 分，画师得 1 分。'));

  }

  function game() {
    const {phase,turn,submitted,ready,steps,seats} = state;
    if (phase === 'review') {
      chat.dock(null);
      review(root,state,action,bookIndex,save);
      get('.ink-row').after(el('small',t('词集 · ')+wordListName(state.wordSet),'ink-set-name'));
      const move = delta => {
        bookIndex = (bookIndex+delta+state.books.length)%state.books.length;
        game();
        get(delta > 0 ? '[data-next]' : '[data-prev]').focus({preventScroll:true});
      };
      get('[data-next]').onclick = ()=>move(1);
      get('[data-prev]').onclick = ()=>move(-1);
      tick();
      return;
    }
    // Don't replace the editor or IME input when another player submits.
    const key = [turn,phase,submitted,state.spectator].join('/');
    if (key !== viewKey) {
      chat.dock(null);
      viewKey = key;
      setupTurn();
    }
    if (!drawing(state)) renderArt(get('canvas'),state.phase==='reveal' && previousDrawing ? previousDrawing.pixels : state.pixels ?? PAPER);
    get('.ink-side small').textContent = t(PAINT_MODES[state.mode].label)+
      (relay(state) ? t(' · 已交 ')+ready+'/'+steps : ' · '+seats.length+t(' 人'));
    get('.ink-caption').textContent = caption();
    seatList();
    tick();
  }

  function receive(msg) {
    if (msg.event === 'ink') {
      if (state?.turn !== msg.turn || state.phase !== 'draw' || relay(state)) return;
      const next=applyPixels(state.pixels,msg);
      if(!next)return;
      state.pixels=next;
      board(next);
      frameContent();
      if (root) renderArt(get('canvas'),next);
    } else if (msg.event === 'votes') {
      if (state?.turn !== msg.turn || state.phase !== 'review') return;
      state.totals = msg.totals;
      if (msg.voter === state.self) state.voted[msg.index] = msg.same;
      if (root) game();
    } else if (msg.event === 'state') {
      // Keep only the artist's last local canvas in memory, including any stroke
      // still waiting for the network throttle when the answer was guessed.
      if (drawing(state) && (!drawing(msg) || msg.turn !== state.turn)) {
        previousDrawing=localPixels ? {title:state.word,pixels:localPixels} : null;
        finishDrawing();
      }
      const keepDrawing=relay(msg) ? msg.phase==='guess'||(msg.phase==='draw'&&msg.submitted) : msg.phase==='reveal';
      if (!keepDrawing) previousDrawing=null;
      if (msg.phase === 'review' && state?.phase !== 'review') bookIndex = 0;
      if (msg.phase === 'waiting') viewKey = null;
      // A roster refresh can be older than an in-flight artist update.
      // Keep the last sent base until a new turn or a connection reset.
      const keep=drawing(state)&&drawing(msg)&&state.turn===msg.turn;
      state = {...msg,pixels:keep?state.pixels:msg.pixels,until:Date.now()+msg.remaining};
      if(relay(state)&&state.step>1&&msg.word==='未猜出')state.word=t('未猜出');
      const visible = !relay(state) && ['draw','reveal'].includes(state.phase);
      board(visible ? localPixels ?? state.pixels : null);
      onState(state);
      refresh();
    }
  }

  function dismiss() {
    if (!root) return;
    flush();
    finishDrawing();
    chat.dock(null);
    viewKey=root=null;
  }
  function details(){
    if(!state||state.phase==='waiting'||!ready())return;
    const body=open(t(PAINT_MODES[state.mode].label),'game');
    root=el('div',null,'ink-studio');
    body.append(root);
    frameContent();
    game();
    tick();
  }
  function frameContent(){
    const frame=scene.gameFrame;
    if(!frame)return;
    const {phase,pixels,submitted,options,length,turn,winner,seats,artist}=state;
    if(root)seenTurn=turn;
    const remind=seenTurn!==turn&&!submitted;
    const choosing=phase==='choose'&&options&&remind;
    const activeArtist=seats.find(s=>s.id===artist);
    const image=phase==='review'?state.books[0].entries[0].pixels:
      relay(state)&&state.spectator?PAPER:localPixels??pixels;
    const stage={choose:t('选词'),draw:t('绘画中'),guess:t('猜词'),reveal:t('揭晓'),review:t('接龙回放')};
    const label=phase==='reveal'?state.word:phase==='draw'&&!relay(state)?length+t(' 个字'):
      phase==='choose'||phase==='review'?seats.length+t(' 人'):state.step+' / '+state.steps;
    const info=relay(state)&&state.spectator&&phase!=='review'?t('旁观者')+' · '+state.ready+' / '+state.steps:
      choosing?t('轮到你选词'):remind&&drawing(state)?t('轮到你画了'):
      phase==='reveal'?(winner?winner+t(' 猜中了'):t('时间到')):
      relay(state)?(phase==='review'?t('接龙模式'):t('已交卷')+' · '+state.ready+' / '+state.steps):
      t('画师')+' · '+(activeArtist?.name??'');
    frame.update(image??PAPER,stage[phase],label,info);
  }
  function clearFrame(){
    if(root)close();
    scene.gameFrame?.dispose();
    scene.gameFrame=null;
    clearInterval(clock);
    clock=null;
    chat.setMatch();
  }
  function refresh(){
    if(!ready()||!state||state.phase==='waiting')return clearFrame();
    if(scene.gameFrame?.map!==scene.map){
      scene.gameFrame?.dispose();
      scene.gameFrame=gameFrame(scene,state.phase==='choose'&&state.remaining>13000);
    }
    const readOnly=state.spectator?t('比赛期间，旁观者只能查看消息'):artist(state)?t('作画期间，画师只能查看消息'):'';
    chat.setMatch({guessTurn:guessing(state)?state.turn:undefined,relay:relay(state),readOnly});
    clock??=setInterval(tick,250);
    frameContent();
    if(root)game();
    tick();
  }
  function reset() {
    clearFrame();
    finishDrawing();
    state=viewKey=seenTurn=previousDrawing=null;
    board(null);
  }
  return {details,refresh,receive,dismiss,reset};
}
