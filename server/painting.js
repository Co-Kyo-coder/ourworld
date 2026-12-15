import { DEFAULT_DRAW_TIME, DRAW_TIMES, PAINT_MODES, PAPER, validPixels } from '../shared/painting.js';
import { createRelay } from './relay.js';
import { candidates, describeSet, guessText, SYSTEM_SET } from './words.js';

// The room keeps its rules between matches. A round retains its original prompts.
export function createPainting({players, send, wordSets}) {
  const seats = new Map();
  let wordSet = SYSTEM_SET, roundSet = SYSTEM_SET, drawSeconds = DEFAULT_DRAW_TIME;
  function configure({wordSetId=wordSet.id,drawSeconds:seconds=drawSeconds}) {
    const selected = wordSetId === SYSTEM_SET.id ? SYSTEM_SET : wordSets?.get(wordSetId);
    if (!selected) throw Error('词集不存在');
    if (!DRAW_TIMES.includes(seconds)) throw Error('绘画时长无效');
    wordSet = selected;
    drawSeconds = seconds;
  }

  let mode, relay, turn = 0, phase = 'waiting', due = 0, timer, trailing, lastPaint = 0;
  let artist, options, word, winner, pixels = PAPER, guesses = [];

  function canJoin() {
    return !relay && (!mode || seats.size < (PAINT_MODES[mode].max ?? Infinity));
  }

  function sync(player) {
    const mine = player === artist;
    const view = relay ? relay.view(player.id) : {
      pixels, guesses, artist:artist?.id, winner, length:word && [...word].length,
      options:mine && phase === 'choose' ? options : undefined,
      word:mine || phase === 'reveal' ? word : undefined,
    };
    send(player, {
      type:'paint', event:'state', self:player.id, mode, wordSet:describeSet(phase === 'waiting' ? wordSet : roundSet), phase, turn, canJoin:canJoin(),
      seats:[...seats.values()].map(({player,score}) => ({id:player.id, name:player.name, score})),
      remaining:Math.max(0,due-Date.now()), ...view,
    });
  }
  function publish() {
    for (const player of players()) sync(player);
  }
  function broadcast(event, data, exclude) {
    for (const p of players()) {
      if (p !== exclude) send(p,{type:'paint',event,turn,...data});
    }
  }
  function emitCanvas() {
    trailing = null;
    lastPaint = Date.now();
    broadcast('ink',{pixels},artist);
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
  function finishRelay() {
    relay = null;
    advance('waiting');
  }
  function startRelay() {
    roundSet = wordSet;
    relay = createRelay({seats, words:roundSet.words, drawTime:()=>drawSeconds, advance, publish, finish:finishRelay,
      sendVotes:data => broadcast('votes',data)});
    relay.begin();
  }
  function nextRound() {
    const last = seats.get(artist?.id);
    if (last) {
      seats.delete(artist.id);
      seats.set(artist.id,last);
    }
    guesses = [];
    pixels = PAPER;
    word = options = artist = winner = undefined;
    if (!mode || seats.size < PAINT_MODES[mode].min) return transition('waiting');
    artist = seats.values().next().value.player;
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
  function leave(p) {
    if (!seats.delete(p.id)) return;
    if (!seats.size) mode = undefined;
    if (relay) {
      if (!seats.size || (seats.size < 2 && phase !== 'review')) return finishRelay();
      return relay.leave(p.id);
    }
    if (!mode || seats.size < PAINT_MODES[mode].min || p === artist) return nextRound();
    publish();
  }
  function join(p, requested) {
    const selection = requested ?? mode ?? 'group';
    if (typeof selection !== 'string' || !Object.hasOwn(PAINT_MODES,selection) ||
        (mode && mode !== selection) || !canJoin()) return sync(p);
    mode = selection;
    seats.set(p.id,{player:p,score:0,lastGuess:0});
    if (mode !== 'relay' && phase === 'waiting' && seats.size >= PAINT_MODES[mode].min) return nextRound();
    publish();
  }
  function receive(p,msg) {
    const seat = seats.get(p.id);
    if (!seat) return msg.action === 'join' ? join(p,msg.mode) : undefined;
    if (msg.action === 'leave') return leave(p);
    if (msg.turn !== turn) return;
    if (phase === 'waiting') {
      if (p.id !== seats.keys().next().value) return;
      if (mode === 'relay' && msg.action === 'start' &&
          seats.size >= PAINT_MODES.relay.min) startRelay();
      return;
    }
    if (Date.now() >= due) return;
    if (relay) return relay.receive(p.id,msg);
    if (p === artist) {
      if (phase === 'choose' && msg.action === 'choose' && options.includes(msg.word)) start(msg.word);
      if (phase === 'draw' && msg.action === 'ink' && validPixels(msg.pixels) && msg.pixels !== pixels) {
        pixels = msg.pixels;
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
    if (!text || Date.now()-seat.lastGuess < 300) return;
    seat.lastGuess = Date.now();
    if (text === word) {
      winner = p.name;
      seat.score += 2;
      seats.get(artist.id).score++;
      reveal();
    } else {
      guesses.push({name:p.name,text});
      if (guesses.length > 6) guesses.shift();
      publish();
    }
  }
  return {
    sync, receive, leave, configure,
    get settings() { return {wordSet:describeSet(wordSet),drawSeconds}; },
    get active() { return phase !== 'waiting'; },
    get mode() { return mode; },
    close:clearTimers,
  };
}
