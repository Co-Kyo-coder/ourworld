import { DEFAULT_DRAW_TIME, DRAW_TIMES, PAINT_MODES, PAPER, isDrawingArtist, applyPixels, pixelUpdate } from '../shared/painting.js';
import { createRelay } from './relay.js';
import { ROOM_CAPACITY } from '../shared/protocol.js';
import { candidates, describeSet, guessText, SYSTEM_SET } from './words.js';

// The room keeps its rules between matches. A round retains its original prompts.
export function createPainting({players, send, wordSets, limit=ROOM_CAPACITY}) {
  // Keep IDs in signup order. A reconnect replaces the player object in the room.
  const participants=new Set();
  const scores=new Map(),lastGuess=new Map();
  let drawingOrder;
  let mode='group';
  let wordSet = SYSTEM_SET, roundSet = SYSTEM_SET, drawSeconds = DEFAULT_DRAW_TIME;
  function configure({wordSetId=wordSet.id,drawSeconds:seconds=drawSeconds,mode:next=mode}) {
    if(typeof next!=='string'||!Object.hasOwn(PAINT_MODES,next))throw Error('比赛模式无效');
    const rule=PAINT_MODES[next], max=Math.min(limit,rule.max);
    if(phase!=='waiting'&&next!==mode)throw Error('比赛中不能更改玩法');
    if(next!==mode&&max<rule.min)throw Error('比赛人数不足');
    if(participants.size>max)throw Error('参赛人数超过玩法上限');
    const selected = wordSetId === SYSTEM_SET.id ? SYSTEM_SET : wordSets?.get(wordSetId);
    if (!selected) throw Error('词集不存在');
    if (!DRAW_TIMES.includes(seconds)) throw Error('绘画时长无效');
    wordSet = selected;
    drawSeconds = seconds;
    mode=next;
  }

  let relay, turn = 0, phase = 'waiting', due = 0, timer, trailing, lastPaint = 0;
  const canvases=new WeakMap();
  let artist, options, word, winner, pixels = PAPER;

  function register(p,join){
    if(p.offline||players.get(p.id)!==p)return;
    if(phase!=='waiting')throw Error('比赛已开始，请等待下一场');
    if(participants.has(p.id)===join)return;
    if(join){
      if(participants.size>=Math.min(limit,PAINT_MODES[mode].max))throw Error('参赛名额已满');
      participants.add(p.id);
    }else participants.delete(p.id);
    publish();
  }

  const usesTranslation = player => !!roundSet.translations && player.locale===roundSet.languages[1];
  const translationFor = value => roundSet.translations?.[roundSet.words.indexOf(value)];

  // Only localize the prompts this player is already entitled to see.
  // Free-form guesses in later relay legs always stay verbatim.
  function sync(player) {
    if(player.offline||players.get(player.id)!==player)return;
    const translated = usesTranslation(player);
    const display = value=>translated ? translationFor(value) : value;
    const mine = player.id === artist;
    const view = relay ? relay.view(player.id) : {
      pixels:phase==='waiting'?undefined:pixels, artist, winner, length:word && [...display(word)].length,
      options:mine && phase === 'choose' ? options : undefined,
      word:mine || phase === 'reveal' ? word : undefined,
    };
    if(translated){
      if(view.options)view.options=view.options.map(display);
      if(view.word && (!relay || view.step<=1))view.word=display(view.word);
      if(view.books)view.books=view.books.map(book=>({...book,word:display(book.word)}));
    }
    if(player.sync&&!relay)canvases.set(player,pixels);
    send(player, {
      type:'paint', event:'state', ...(player.sync&&{incremental:true}), self:player.id, mode, wordSet:describeSet(phase === 'waiting' ? wordSet : roundSet), phase, turn,
      spectator:!participants.has(player.id),
      seats:Array.from(participants,id=>({id,name:players.get(id).name,score:scores.get(id)??0})),
      remaining:Math.max(0,due-Date.now()), ...view,
    });
  }
  function publish() {
    for (const player of players.values()) sync(player);
  }
  function broadcast(event, data, exclude) {
    for (const p of players.values()) {
      if (!p.offline && p.id !== exclude) send(p,{type:'paint',event,turn,...data});
    }
  }
  function emitCanvas() {
    trailing = null;
    lastPaint = Date.now();
    // A join or a roster refresh can send a snapshot between two throttled
    // broadcasts. Each connection gets a patch against what it actually saw.
    const updates=new Map();
    for(const viewer of players.values()){
      if(viewer.offline||viewer.id===artist)continue;
      const before=viewer.sync?canvases.get(viewer):null;
      if(before===pixels)continue;
      if(!updates.has(before))updates.set(before,{type:'paint',event:'ink',turn,...pixelUpdate(before,pixels)});
      send(viewer,updates.get(before));
      if(viewer.sync)canvases.set(viewer,pixels);
    }
  }
  function clearTimers() {
    clearTimeout(timer);
    clearTimeout(trailing);
    trailing = null;
  }
  function transition(next, seconds = 0, onTimeout) {
    clearTimers();
    phase = next;
    due = seconds ? Date.now()+seconds*1000 : 0;
    if (seconds) timer = setTimeout(onTimeout,seconds*1000);
    publish();
  }
  function advance(...args) {
    turn++;
    transition(...args);
  }
  function stop() {
    relay = null;
    scores.clear();
    drawingOrder=undefined;
    artist=word=options=winner=undefined;
    pixels=PAPER;
    advance('waiting');
  }
  function startRelay() {
    roundSet = wordSet;
    relay = createRelay({players, participants, words:roundSet.words, drawTime:()=>drawSeconds, advance, publish, finish:stop,
      sendVotes:data => broadcast('votes',data)});
    relay.begin();
  }
  function nextRound() {
    pixels = PAPER;
    word = options = winner = undefined;
    if (participants.size < PAINT_MODES[mode].min) return stop();
    // Iterating the live keys skips departed players without changing host order.
    artist=drawingOrder?.next().value;
    if(artist===undefined){
      drawingOrder=participants.values();
      artist=drawingOrder.next().value;
    }
    roundSet = wordSet;
    options = candidates(roundSet.words);
    advance('choose',15,() => start(options[0]));
  }
  function reveal() {
    transition('reveal',7,nextRound);
  }
  function start(chosen) {
    word = chosen;
    transition('draw',drawSeconds,reveal);
  }
  function onLeave(id) {
    if(!participants.delete(id))return;
    scores.delete(id);
    lastGuess.delete(id);
    if(phase==='waiting')return publish();
    if (relay) {
      if (!participants.size || (participants.size < 2 && phase !== 'review')) return stop();
      return relay.leave(id);
    }
    if (participants.size < PAINT_MODES[mode].min || id === artist) return nextRound();
    publish();
  }
  function begin(){
    if(phase!=='waiting')throw Error('比赛已开始');
    if(participants.size<PAINT_MODES[mode].min)throw Error('比赛人数不足');
    for(const id of participants)if(players.get(id).offline)throw Error('请等待离线玩家重连');
    scores.clear();
    lastGuess.clear();
    if(mode==='relay')startRelay();
    else nextRound();
  }
  function receive(p,msg) {
    if (p.offline || players.get(p.id)!==p || !participants.has(p.id)) return;
    if (msg.turn !== turn) return;
    if (phase === 'waiting') return;
    if (Date.now() >= due) return;
    if (phase==='choose' && msg.action==='choose' && usesTranslation(p)){
      const index=roundSet.translations.indexOf(msg.word);
      if(index<0)return;
      msg={...msg,word:roundSet.words[index]};
    }
    if(msg.delta!==undefined&&!p.sync)return;
    if (relay) return relay.receive(p.id,msg);
    if (p.id === artist) {
      if (phase === 'choose' && msg.action === 'choose' && options.includes(msg.word)) start(msg.word);
      if (phase === 'draw' && msg.action === 'ink') {
        const next=applyPixels(pixels,msg);
        if(!next||next===pixels)return;
        pixels=next;
        if (!trailing) {
          const delay = lastPaint+70-Date.now();
          if (delay <= 0) emitCanvas();
          else trailing = setTimeout(emitCanvas,delay);
        }
      }
      return;
    }
    if (phase !== 'draw' || msg.action !== 'guess') return;
    const text = guessText(msg.text);
    if (!text || Date.now()-(lastGuess.get(p.id)??-Infinity) < 300) return;
    lastGuess.set(p.id,Date.now());
    const matches = answer=>roundSet.languages ? text.toLowerCase()===answer?.toLowerCase() : text===answer;
    if (matches(word) || matches(translationFor(word))) {
      winner = p.name;
      scores.set(p.id,(scores.get(p.id)??0)+2);
      scores.set(artist,(scores.get(artist)??0)+1);
      reveal();
    }
  }
  function chat(p,text,expectedTurn){
    if(phase!=='waiting'&&!participants.has(p.id))return true;
    if(isDrawingArtist(phase,mode,artist,p.id))return true;
    if(expectedTurn!=null && (expectedTurn!==turn||!['guess','draw'].includes(phase)))return true;
    if(phase==='guess'&&relay){
      receive(p,{action:'guess',turn,text});
      return true; // Never publish a private relay answer in the room chat.
    }
    if(phase==='draw')receive(p,{action:'guess',turn,text});
    return false;
  }
  return {
    sync, receive, onLeave, configure, register, begin, stop, chat, publish,
    participating:id=>participants.has(id),
    get currentSet(){return phase==='waiting'?wordSet.id:roundSet.id;},
    withdraw(id){
      if(wordSet.id===id)wordSet=SYSTEM_SET;
      if(phase==='waiting'||roundSet.id!==id)return;
      roundSet=SYSTEM_SET;
      stop();
    },
    get settings() { return {wordSet:describeSet(wordSet),drawSeconds,mode}; },
    get active() { return phase !== 'waiting'; },
    get mode() { return mode; },
    close:clearTimers,
  };
}
