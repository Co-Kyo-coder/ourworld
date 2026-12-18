import { PAPER, applyPixels } from '../shared/painting.js';
import { candidates, guessText } from './words.js';

// A fixed ring keeps every chain moving one seat per leg, even if somebody
// disconnects. Only the server can see the complete books before review.
export function createRelay({players, participants, advance, publish, sendVotes, finish, words, drawTime}) {
  const ring = Array.from(participants,id=>({id,name:players.get(id).name}));
  const books = ring.map(({name}) => ({name, entries:[]}));
  const options = ring.map(()=>candidates(words));
  const votes = ring.map(() => new Map());
  const tasks = new Map();
  let step = 0;

  function phase() {
    if (!step) return 'choose';
    if (step > ring.length) return 'review';
    return step % 2 ? 'draw' : 'guess';
  }

  function begin() {
    tasks.clear();
    const stage = phase();
    if (stage === 'review') return advance(stage, 120, finish);
    ring.forEach(({id}, i) => {
      const book = books[(i - Math.max(0,step-1) + ring.length) % ring.length];
      const prior = book.entries.at(-1);
      const task = {book, done:!participants.has(id)};
      if (stage === 'choose') task.options = options[i];
      if (stage === 'draw') {
        task.word = prior ? prior.text : book.word;
        task.pixels = PAPER;
      }
      if (stage === 'guess') task.pixels = prior.pixels;
      tasks.set(id,task);
    });
    advance(stage, stage === 'draw' ? drawTime() : stage === 'choose' ? 15 : 35, complete);
  }

  function complete() {
    for (const {id,name} of ring) {
      const task = tasks.get(id);
      if (step === 0) task.book.word = task.word ?? task.options[0];
      else if (step % 2) task.book.entries.push({name, pixels:task.pixels});
      else task.book.entries.push({name, text:task.text || '未猜出'});
    }
    step++;
    begin();
  }

  function check() {
    if ([...tasks.values()].every(t => t.done)) complete();
    else publish();
  }

  function totals() {
    return votes.map(ballots => {
      const same = [...ballots.values()].filter(Boolean).length;
      return {same, changed:ballots.size-same};
    });
  }

  function view(id) {
    if (phase() === 'review') {
      return {books, mySeat:ring.findIndex(player=>player.id===id), totals:totals(), voted:votes.map(ballots => ballots.get(id))};
    }
    const task = tasks.get(id);
    const progress = {step, steps:ring.length, ready:[...tasks.values()].filter(t=>t.done).length};
    if (!participants.has(id) || !task) return progress;
    return {...progress, submitted:task.done, options:task.options, word:task.word, pixels:task.pixels, text:task.text};
  }

  function receive(id,msg) {
    const stage = phase();
    if (stage === 'review') {
      if (msg.action !== 'vote' || !Number.isInteger(msg.index) || typeof msg.same !== 'boolean') return;
      const ballots = votes[msg.index];
      if (!ballots || ballots.has(id)) return;
      ballots.set(id,msg.same);
      return sendVotes({totals:totals(), voter:id, index:msg.index, same:msg.same});
    }
    const task = tasks.get(id);
    if (!task || task.done) return;
    if (stage === 'choose') {
      if (msg.action !== 'choose' || !task.options.includes(msg.word)) return;
      task.word = msg.word;
    } else if (stage === 'draw') {
      if (!['ink','submit'].includes(msg.action)) return;
      const pixels=applyPixels(task.pixels,msg);
      if(!pixels)return;
      task.pixels=pixels;
      if (msg.action === 'ink' || task.pixels === PAPER) return;
    } else {
      const text = guessText(msg.text);
      if (msg.action !== 'guess' || !text) return;
      task.text = text;
    }
    task.done = true;
    check();
  }

  function leave(id) {
    if (phase() === 'review') return publish();
    tasks.get(id).done = true;
    check();
  }

  return {begin, view, receive, leave};
}
