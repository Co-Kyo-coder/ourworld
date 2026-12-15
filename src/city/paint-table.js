import { PAPER, PAINT_MODES } from '../../shared/painting.js';
import { el, button, icon } from './hud.js';
import { editor, renderArt, surface } from './pixel-editor.js';
import { review } from './paint-review.js';

const seated = s => s.seats.some(p => p.id === s.self);
const relay = s => s?.mode === 'relay';
const drawing = s => s?.phase === 'draw' && !s.submitted &&
  (relay(s) ? seated(s) : s.self === s.artist);

export function createTable({send, toast, board, save, free, roomPanel}) {
  let root, state, clock, pending, localPixels, viewKey, bookIndex = 0;
  let selection = 'duo';
  const get = selector => root.querySelector(selector);

  function action(action,extra) {
    if (!send({type:'paint',turn:state?.turn,action,...extra})) toast('连接画桌后才能操作');
  }
  function flush() {
    clearTimeout(pending);
    pending = null;
    if (drawing(state) && localPixels && localPixels !== state.pixels) {
      action('ink',{pixels:localPixels});
    }
  }
  function finishDrawing() {
    clearTimeout(pending);
    pending = null;
    if (drawing(state) && localPixels && localPixels !== PAPER) {
      save({title:state.word,pixels:localPixels},true);
    }
    localPixels = null;
  }
  function tick() {
    if (!root || !state) return;
    const time = get('time');
    if (time) time.textContent = Math.max(0,Math.ceil((state.until-Date.now())/1000))+' 秒';
  }

  function seatBar() {
    const bar = el('div',null,'ink-row ink-join');
    const joined = seated(state);
    const seat = button(joined ? '退出到围观' : '加入游戏',()=>{
      if (joined) {
        flush();
        action('leave');
      } else action('join',{mode:state.mode ?? selection});
    },joined ? '' : 'ink-primary');
    seat.dataset.seat = '';
    if (!joined && !state.canJoin) {
      seat.textContent = relay(state) ? '接龙中 · 仅围观' : '双人已满 · 围观中';
      seat.disabled = true;
    }
    bar.append(seat,joined ? el('small','关闭即离席') : button('涂鸦',free));
    return bar;
  }

  function seatList() {
    const list = get('.ink-seats');
    list.replaceChildren(...state.seats.map((s,i)=>{
      const role = relay(state) ? (i === 0 ? '发起人 ' : '') : (s.id === state.artist ? '画师 ' : '');
      const score = relay(state) || state.phase === 'waiting' ? '' : ' · '+s.score;
      return el('span',role+s.name+(s.id === state.self ? '（你）' : '')+score);
    }));
  }

  function waiting() {
    if (!state.mode) {
      root.innerHTML = `<div class="ink-row"><b class="ink-caption">选择玩法</b><small>每房一桌</small></div>
        <div class="ink-modes"></div><p class="ink-hint"></p>`;
      const modes = get('.ink-modes');
      const pick = id => {
        selection = id;
        for (const item of modes.children) item.setAttribute('aria-pressed',String(item.dataset.mode === id));
        get('.ink-hint').textContent = PAINT_MODES[id].description;
      };
      for (const [id,rule] of Object.entries(PAINT_MODES)) {
        const item = button('',()=>pick(id));
        item.dataset.mode = id;
        item.innerHTML = icon({duo:'brush',relay:'album',group:'chat'}[id]);
        item.append(el('b',rule.label),el('small',rule.min+(rule.max ? ' 人' : ' 人起')));
        modes.append(item);
      }
      pick(selection);
      root.append(roomPanel.controls(),seatBar());
      return;
    }
    const rule = PAINT_MODES[state.mode];
    const missing = Math.max(0,rule.min-state.seats.length);
    root.innerHTML = `<div class="ink-row"><b class="ink-caption"></b></div>
      <div class="ink-wait"><strong></strong><div class="ink-seats"></div><small></small></div>`;
    get('.ink-caption').textContent = rule.label+(seated(state)?' · 已入座':' · 开放加入');
    get('strong').textContent = missing ? '还差 '+missing+' 位画友' : '已到齐 '+state.seats.length+' 人，等待发起人开始';
    get('.ink-wait small').textContent = rule.description;
    seatList();
    const host = state.seats[0].id === state.self;
    root.append(roomPanel.controls());
    const bar = seatBar();
    if (relay(state) && host) {
      const start = button('开始接龙',()=>action('start'),'ink-primary');
      start.disabled = !!missing;
      bar.append(start);
    }
    root.append(bar);
  }

  function caption() {
    const {phase,word,winner,artist,self,length,step,steps,submitted} = state;
    if (relay(state)) {
      if (!seated(state)) return '接龙进行中 · 结束后可看回放';
      if (submitted) return '已提交，等待其他画友';
      if (phase === 'choose') return '选一个词作为起点';
      return '第 '+step+' / '+steps+' 棒 · '+(phase === 'draw' ? '请画「'+word+'」' : '猜猜上一棒画了什么');
    }
    const name = state.seats.find(p=>p.id===artist)?.name;
    if (phase === 'choose') return self === artist ? '轮到你选词' : name+' 正在选词';
    if (phase === 'draw') return self === artist ? '请画「'+word+'」' : name+' 正在画 · '+length+' 个字';
    return (winner ? winner+' 猜中了' : '时间到')+' · '+word;
  }

  function setupTurn() {
    const chain = relay(state), editing = drawing(state);
    const {phase,options,pixels,submitted} = state;
    const guessing = seated(state) && (chain ? phase === 'guess' && !submitted : phase === 'draw' && !editing);
    const covered = phase === 'choose' || (chain && !seated(state));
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
        ${!chain ? '<div class="ink-guesses" aria-live="polite"></div>' : ''}
        ${guessing ? '<form class="ink-row"><input aria-label="猜词" placeholder="输入猜词" maxlength="24" required autocomplete="off"><button class="ink-primary"></button></form>' : ''}
        <small class="ink-info"></small>
      </div></div>`;
    const side = get('.ink-side');
    get('.ink-set-name').textContent = '词集 · '+state.wordSet.name;
    if (covered) {
      const privateBook = chain && !seated(state);
      get('.ink-cover b').textContent = privateBook ? '画作暂时保密' : submitted ? '已选择「'+state.word+'」' :
        options ? '选一个词来画' : '画师正在选词';
      get('.ink-cover span').textContent = privateBook ? '接龙结束后一起揭晓' : submitted ? '即将开画' :
        options ? '超时自动选择第一项' : '即将开画';
      if (options && !submitted) {
        for (const word of options) get('.ink-options').append(button(word,()=>action('choose',{word})));
      }
    }
    if (editing) {
      localPixels = pixels;
      editor(root,pixels,next=>{
        localPixels = next;
        if (!chain) board(next);
        pending ??= setTimeout(flush,75);
      },()=>{});
      if (chain) side.append(button('交画传给下一位',()=>{
        if (localPixels === PAPER) return toast('先画上几笔吧');
        action('submit',{pixels:localPixels});
      },'ink-primary'));
    }
    if (guessing) {
      const input = get('input');
      get('form button').textContent = chain ? '提交猜词' : '猜一猜';
      get('form').onsubmit = e => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        action('guess',{text});
        input.value = '';
        input.focus();
      };
    }
    get('.ink-info').textContent = chain ?
      (submitted ? (state.text ? '你的猜词「'+state.text+'」' : '所有人完成后自动传递。') :
       editing ? '仅下一位能看画。超时自动交画，作品存入本机画册。' :
       guessing ? (pixels === PAPER ? '上一棒未作画，试着猜一个词吧。' : '只有一次机会，猜词会原样传递。') : '每人只看上一棒，最后一起回看。') :
      (phase === 'reveal' ? '倒计时结束后轮换画师。' : editing ? '本轮作品会自动存入本机画册。' : '先猜中得 2 分，画师得 1 分。');
    side.append(roomPanel.gameOptions(),seatBar());
  }

  function game() {
    if (!state) {
      root.innerHTML = '<div class="ink-empty">正在连接画桌…</div>';
      return;
    }
    const {phase,turn,submitted,ready,steps,seats,guesses} = state;
    if (phase === 'waiting') return waiting();
    if (phase === 'review') {
      review(root,state,action,bookIndex);
      get('.ink-row').after(el('small','词集 · '+state.wordSet.name,'ink-set-name'));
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
    const key = [turn,phase,seated(state),submitted,state.canJoin].join('/');
    if (key !== viewKey) {
      viewKey = key;
      setupTurn();
    }
    if (!drawing(state)) renderArt(get('canvas'),state.pixels ?? PAPER);
    get('.ink-side small').textContent = PAINT_MODES[state.mode].label+
      (relay(state) ? ' · 已交 '+ready+'/'+steps : ' · '+seats.length+' 人');
    get('.ink-caption').textContent = caption();
    seatList();
    const log = get('.ink-guesses');
    if (log) {
      log.replaceChildren(...guesses.map(({name,text}) => el('div',name+' 猜 '+text)));
      log.scrollTop = log.scrollHeight;
    }
    tick();
  }

  function receive(msg) {
    if (msg.event === 'ink') {
      if (state?.turn !== msg.turn || state.phase !== 'draw' || relay(state)) return;
      state.pixels = msg.pixels;
      board(msg.pixels);
      if (root) renderArt(get('canvas'),msg.pixels);
    } else if (msg.event === 'votes') {
      if (state?.turn !== msg.turn || state.phase !== 'review') return;
      state.totals = msg.totals;
      if (msg.voter === state.self) state.voted[msg.index] = msg.same;
      if (root) game();
    } else if (msg.event === 'state') {
      if (drawing(state) && (!drawing(msg) || msg.turn !== state.turn)) finishDrawing();
      if (msg.phase === 'review' && state?.phase !== 'review') bookIndex = 0;
      if (msg.phase === 'waiting') viewKey = null;
      state = {...msg,until:Date.now()+msg.remaining};
      const visible = !relay(state) && ['draw','reveal'].includes(state.phase);
      board(visible ? localPixels ?? state.pixels : null);
      if (root) game();
    }
  }

  function dismiss() {
    if (!root) return;
    flush();
    finishDrawing();
    if (state) action('leave');
    clearInterval(clock);
    root = viewKey = null;
  }
  function mount(container) {
    root = container;
    game();
    clock = setInterval(tick,250);
  }
  function reset() {
    finishDrawing();
    state = viewKey = null;
    board(null);
    if (root) game();
  }
  return {mount,receive,dismiss,reset};
}
