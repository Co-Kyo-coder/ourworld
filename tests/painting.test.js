import test from 'node:test';
import assert from 'node:assert/strict';
import { createPainting } from '../server/painting.js';
import { validPixels, PAPER } from '../shared/painting.js';

const painted = 'f' + PAPER.slice(1);

function table(t,mode,size=3) {
  const clients = 'abcdef'.slice(0,size).split('').map(id => ({id, name:'画友' + id, log:[]}));
  const seats = createPainting({
    players: () => clients,
    send(p, message) { p.log.push(JSON.parse(JSON.stringify(message))); },
  });
  t.after(() => seats.close());
  for (const player of clients) {
    player.last = () => player.log.at(-1);
    player.send = (action, args) => seats.receive(player, {action,turn:player.last()?.turn,...args});
    seats.sync(player);
  }
  const [a,b,c] = clients;
  a.send('join',{mode});
  assert.equal(a.last().phase, 'waiting');
  b.send('join');
  return { seats, a, b, c, clients };
}

test('pixel grids have 32×32 hex palette entries and no extra characters', () => {
  assert.ok(validPixels(PAPER));
  assert.ok(validPixels(painted));
  for (const pixels of [null, [PAPER], PAPER + '\n', 'é' + PAPER.slice(1), PAPER.slice(1)]) {
    assert.equal(validPixels(pixels), false);
  }
});

test('private artist words, broadcast strokes, validated actions and scores', t => {
  const {seats,a,b,c} = table(t);
  assert.equal(seats.active, true);
  assert.equal(a.last().phase, 'choose');
  assert.equal(a.last().artist, a.id);
  assert.equal(new Set(a.last().options).size, 3);
  assert.equal(b.last().options, undefined);
  const word = a.last().options[1];
  a.send('choose', {word:'not a candidate'});
  b.send('choose', {word});
  assert.equal(a.last().phase, 'choose');
  a.send('choose', {word});
  assert.equal(a.last().word, word);
  assert.equal(b.last().word, undefined);
  assert.equal(c.last().word, undefined);
  c.send('guess', {text:word});
  a.send('guess', {text:word});
  a.send('ink', {pixels:'short'});
  b.send('ink', {pixels:painted});
  assert.equal(c.last().phase, 'draw');
  assert.equal(c.last().pixels, PAPER);
  a.send('ink', {pixels:painted});
  assert.equal(b.last().pixels, painted);
  assert.equal(c.last().pixels, painted);
  seats.sync(c);
  assert.equal(c.last().pixels, painted);
  assert.equal(c.last().word, undefined);
  b.send('guess', {text: ' ' + word + ' '});
  assert.equal(c.last().phase, 'reveal');
  assert.equal(c.last().word, word);
  assert.equal(c.last().winner, b.name);
  assert.deepEqual(c.last().seats.map(seat => seat.score), [1,2]);
  a.send('ink', {pixels:PAPER});
  assert.equal(c.last().pixels, painted);
});

test('timeout, automatic rotation, stale messages and phase cleanup', t => {
  t.mock.timers.enable({apis:['setTimeout','Date'],now:100000});
  const {seats,a,b,c} = table(t);
  const {turn,options} = a.last();
  t.mock.timers.tick(15000);
  assert.equal(a.last().word, options[0]);
  b.send('guess', {text:'错误答案'});
  assert.equal(c.last().guesses[0].text, '错误答案');
  t.mock.timers.tick(90000);
  assert.equal(c.last().phase,'reveal');
  assert.equal(c.last().winner, undefined);
  t.mock.timers.tick(7000);
  assert.equal(c.last().artist, b.id);
  assert.equal(b.last().phase, 'choose');
  b.send('choose', {word:b.last().options[0],turn});
  assert.equal(b.last().phase, 'choose');
  c.send('join');
  seats.leave(b);
  assert.equal(c.last().artist, a.id);
  a.send('leave');
  assert.equal(c.last().phase, 'waiting');
  assert.equal(seats.active, false);
  t.mock.timers.tick(100000);
  assert.equal(c.last().phase, 'waiting');
});

test('双人满座只能围观，空桌解锁模式，一画众猜接受中途加入',t=>{
  const {a,b,c} = table(t,'duo');
  c.send('join',{mode:'group'});
  c.send('join');
  assert.equal(c.last().canJoin,false);
  assert.equal(c.last().seats.length,2);
  const word=a.last().options[0];
  a.send('choose',{word});
  c.send('guess',{text:word});
  assert.equal(c.last().phase,'draw');
  b.send('guess',{text:word});
  assert.equal(c.last().phase,'reveal');
  a.send('leave');
  b.send('leave');
  c.send('join',{mode:'invalid'});
  assert.equal(c.last().seats.length,0);
  c.send('join',{mode:'group'});
  b.send('join');
  a.send('join');
  const next=c.last().options[1];
  c.send('choose',{word:next});
  a.send('guess',{text:next});
  b.send('guess',{text:next});
  assert.equal(a.last().winner,a.name);
  assert.deepEqual(a.last().seats.map(s=>s.score),[1,0,2]);
});

test('四人独立开画，每棒只见上一棒，回放复原四条链且每人每条限投一次',t=>{
  const {a,b,c,clients,seats}=table(t,'relay',5);
  const [,,,d,viewer]=clients;
  const team=clients.slice(0,4);
  a.send('start');
  assert.equal(seats.active,false);
  c.send('join');
  d.send('join');
  b.send('start');
  assert.equal(a.last().phase,'waiting');
  a.send('start');
  assert.equal(seats.active,true);
  viewer.send('join');
  assert.equal(viewer.last().seats.length,4);
  assert.equal(viewer.last().options,undefined);
  const words=team.map(p=>p.last().options[0]);
  a.send('choose',{word:'自定义题目'});
  assert.equal(a.last().submitted,false);
  team.forEach((p,i)=>p.send('choose',{word:words[i]}));
  const drawings=team.map((_,i)=>String(i+1).repeat(PAPER.length));
  const firstTurn=a.last().turn;
  team.forEach((p,i)=>{
    assert.equal(p.last().word,words[i]);
    p.send('ink',{pixels:drawings[i]});
    p.send('submit',{pixels:'invalid'});
    assert.equal(p.last().submitted,false);
    p.send('submit',{pixels:drawings[i]});
    p.send('submit',{pixels:painted,turn:firstTurn});
  });
  team.forEach((p,i)=>{
    assert.equal(p.last().phase,'guess');
    assert.equal(p.last().word,undefined);
    assert.equal(p.last().pixels,drawings[(i+3)%4]);
    p.send('guess',{text:'旧消息',turn:firstTurn});
    assert.equal(p.last().submitted,false);
    p.send('guess',{text:'猜'+i});
  });
  team.forEach((p,i)=>{
    assert.equal(p.last().word,'猜'+((i+3)%4));
    assert.equal(p.last().pixels,PAPER);
    p.send('submit',{pixels:painted});
  });
  for(const msg of viewer.log.filter(m=>m.phase!=='waiting')){
    for(const key of ['word','options','pixels','books','text'])assert.equal(msg[key],undefined);
  }
  team.forEach((p,i)=>p.send('guess',{text:'最终'+i}));
  assert.equal(viewer.last().phase,'review');
  const books=viewer.last().books;
  assert.equal(books.length,4);
  assert.equal(books[0].word,words[0]);
  assert.deepEqual(books[0].entries,[
    {name:a.name,pixels:drawings[0]}, {name:b.name,text:'猜1'},
    {name:c.name,pixels:painted}, {name:d.name,text:'最终3'}
  ]);
  viewer.send('vote',{index:0,same:false});
  b.send('vote',{index:0,same:true});
  b.send('vote',{index:0,same:false});
  assert.deepEqual(a.last().totals[0],{same:1,changed:0});
  b.send('again');
  assert.equal(a.last().event,'votes');
  a.send('again');
  assert.equal(c.last().phase,'waiting');
  assert.equal(c.last().books,undefined);
});

test('接龙自动选词、收画和跳过掉线座位，超时回到候场，清桌不遗留计时器',t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:100000});
  const {a,b,c,seats}=table(t,'relay');
  c.send('join');
  a.send('start');
  const word=a.last().options[0];
  t.mock.timers.tick(15000);
  assert.equal(a.last().word,word);
  a.send('ink',{pixels:painted});
  c.send('leave');
  t.mock.timers.tick(90000);
  assert.equal(b.last().pixels,painted);
  assert.equal(c.last().pixels,undefined);
  t.mock.timers.tick(35000);
  assert.equal(c.last().word,undefined);
  assert.equal(a.last().word,'未猜出');
  t.mock.timers.tick(90000);
  assert.equal(a.last().phase,'review');
  t.mock.timers.tick(120000);
  assert.equal(a.last().phase,'waiting');
  c.send('join');
  a.send('start');
  a.send('leave');
  b.send('leave');
  assert.equal(seats.active,false);
  t.mock.timers.tick(999999);
  assert.equal(c.last().phase,'waiting');
});

test('三种比赛按房间规则选词和计时，修改设置不改变当前题目和已开始的倒计时',t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:100000});
  const custom={id:'custom',name:'天气',words:['霜','冰雹','暴雨']};
  const wordSets=new Map([[custom.id,custom]]);
  for(const mode of ['duo','group','relay']){
    const players=['a','b','c','d'].map(id=>({id,name:id}));
    const [first,guest,third,viewer]=players;
    const table=createPainting({wordSets,players:()=>players,send(p,msg){p.view=msg;}});
    t.after(()=>table.close());
    function act(p,action,extra){
      table.receive(p,{action,mode,turn:p.view?.turn,...extra});
    }
    assert.throws(()=>table.configure({wordSetId:'missing'}),/词集/);
    assert.throws(()=>table.configure({wordSetId:custom.id,drawSeconds:3}),/时长/);
    assert.equal(table.settings.wordSet.id,'system');
    table.configure({wordSetId:custom.id,drawSeconds:30});
    act(first,'join',{wordSetId:'system'});
    act(guest,'join');
    if(mode==='relay'){
      act(third,'join');
      act(first,'start');
    }
    assert.equal(first.view.phase,'choose');
    const artists=mode==='relay'?[first,guest,third]:[first];
    for(const p of artists){
      assert.deepEqual(new Set(p.view.options),new Set(custom.words));
      act(p,'choose',{word:p.view.options[0]});
    }
    assert.equal(viewer.view.options,undefined);
    assert.equal(first.view.remaining,30000);
    t.mock.timers.tick(6000);
    table.configure({wordSetId:'system',drawSeconds:45});
    table.sync(first);
    assert.equal(first.view.remaining,24000);
    assert.deepEqual(first.view.wordSet,{id:custom.id,name:'天气',count:3});
    t.mock.timers.tick(24000);
    if(mode==='relay'){
      assert.equal(guest.view.phase,'guess');
      t.mock.timers.tick(35000);
      assert.equal(guest.view.wordSet.id,custom.id);
    }else{
      assert.equal(guest.view.phase,'reveal');
      t.mock.timers.tick(7000);
      t.mock.timers.tick(15000);
      assert.equal(guest.view.wordSet.id,'system');
    }
    assert.equal(guest.view.phase,'draw');
    assert.equal(guest.view.remaining,45000);
    for(const p of players)table.leave(p);
    assert.equal(viewer.view.mode,undefined);
    assert.equal(table.settings.drawSeconds,45);
  }
});
