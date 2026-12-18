import test from 'node:test';
import assert from 'node:assert/strict';
import { createPainting } from '../server/painting.js';
import { applyPixels, pixelUpdate, validPixels, PAPER, PALETTE, PIXEL_CODES } from '../shared/painting.js';
import { PROMPTS } from '../shared/prompts.js';

const painted = PIXEL_CODES + PAPER.slice(PIXEL_CODES.length);

function table(t,mode='group',size=2) {
  const clients = 'abcde'.split('').map(id => ({id, name:'画友' + id, log:[]}));
  const players=new Map(clients.slice(0,size).map(p=>[p.id,p]));
  const seats = createPainting({
    players,
    send(p, message) { p.log.push(JSON.parse(JSON.stringify(message))); },
  });
  t.after(() => seats.close());
  for (const player of clients) {
    player.last = () => player.log.at(-1);
    player.send = (action, args) => seats.receive(player, {action,turn:player.last()?.turn,...args});
  }
  const [a,b,c] = clients;
  seats.configure({mode});
  seats.publish();
  assert.equal(a.last().phase, 'waiting');
  assert.deepEqual(a.last().seats,[]);
  for(const p of players.values())seats.register(p,true);
  assert.deepEqual(a.last().seats.map(p=>p.id),[...players.keys()]);
  if(mode!=='relay')seats.begin();
  const leave=p=>{players.delete(p.id);seats.onLeave(p.id);};
  return { seats, a, b, c, clients, players, leave };
}

test('40 色画布保留旧 16 色编码和色值，每像素一字符', () => {
  assert.equal(PIXEL_CODES.slice(0,16),'0123456789abcdef');
  assert.deepEqual(PALETTE.slice(0,16),[
    '#fff3d9','#262333','#75677a','#8f4c38','#dc5148','#f79947','#ffdb6b','#ffe9ac',
    '#305949','#71aa5e','#a9dca0','#429e9a','#345990','#72b7e1','#9264be','#ee91ac',
  ]);
  for (const values of [PALETTE,PIXEL_CODES]) {
    assert.equal(values.length,40);
    assert.equal(new Set(values).size,40);
  }
  assert.equal(painted.length,1024);
  assert.ok(validPixels(PAPER));
  assert.ok(validPixels(painted));
  for (const pixels of [null, [PAPER], PAPER + '\n', 'é' + PAPER.slice(1), PAPER.slice(1), 'E'.repeat(1024), '\n'+PAPER.slice(1)]) {
    assert.equal(validPixels(pixels), false);
  }
});

test('画板增量合并连续笔画，越界和重叠输入无效，密集更改使用快照',()=>{
  const changed='0A0B'+PAPER.slice(4,-1)+'D';
  const patch=pixelUpdate(PAPER,changed);
  assert.deepEqual(patch.delta,[1,'A0B',1023,'D']);
  assert.equal(applyPixels(PAPER,patch),changed);
  assert.equal(applyPixels(changed,pixelUpdate(changed,PAPER)),PAPER);
  assert.equal(pixelUpdate(PAPER,'D'.repeat(1024)).pixels.length,1024);
  for(const delta of [[1024,'A'],[-1,'1'],[1,'E'],[2,'11',3,'1'],[0,'A',1],[2.1,'A'],[0,''],{}])
    assert.equal(applyPixels(PAPER,{delta}),null);
});

test('画板按各自快照发送增量，旧连接接收整图，重新同步不会覆盖等待发送的笔画',t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:100000});
  const {seats,a,b,c}=table(t,'group',3);
  a.sync=b.sync=1;
  a.send('choose',{word:a.last().options[0]});
  a.send('ink',{delta:[1,'B']});
  assert.deepEqual(b.last().delta,[1,'B']);
  assert.equal(c.last().pixels[1],'B');
  a.send('ink',{delta:[2,'D']});
  seats.sync(b);
  const base=b.last().pixels;
  a.send('ink',{delta:[1,'0']});
  a.send('ink',{delta:[1023,'zz']});
  b.send('ink',{delta:[3,'9']});
  t.mock.timers.tick(80);
  assert.deepEqual(b.last().delta,[1,'0']);
  assert.equal(applyPixels(base,b.last()),c.last().pixels);
  assert.equal(c.last().pixels,'00D'+PAPER.slice(3));
});

test('同一局内置词支持中英文猜词',t=>{
  const {a,b,c}=table(t,'group',3);
  b.locale='en';
  const word=a.last().options[0];
  const english=PROMPTS[word];
  assert.notEqual(english,word);
  assert.deepEqual(a.last().wordSet.languages,['zh-CN','en']);
  a.send('choose',{word});
  assert.equal(b.last().word,undefined);
  assert.equal(b.last().length,english.length);
  assert.equal(c.last().length,word.length);
  b.send('guess',{text:english.toUpperCase()});
  assert.equal(b.last().winner,b.name);
  assert.equal(b.last().word,english);
});

test('private artist words, broadcast strokes, validated actions and scores', t => {
  const {seats,a,b,c} = table(t,'group',3);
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
  seats.receive({...c},{action:'guess',text:word,turn:c.last().turn});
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
  assert.deepEqual(c.last().seats.map(seat => seat.score), [1,2,0]);
  a.send('ink', {pixels:PAPER});
  assert.equal(c.last().pixels, painted);
});

test('作画期间拦截画师的房间消息，揭晓后恢复发言并随画师轮换', t => {
  t.mock.timers.enable({apis:['setTimeout','Date'],now:100000});
  const {seats,a,b} = table(t);
  assert.equal(seats.chat(a,'选词中'),false);
  const word=a.last().options[0];
  a.send('choose',{word});
  assert.equal(seats.chat(a,word),true);
  assert.equal(seats.chat(a,word,a.last().turn),true);
  assert.equal(a.last().phase,'draw');
  assert.equal(seats.chat(b,word,b.last().turn),false);
  assert.equal(a.last().phase,'reveal');
  assert.equal(seats.chat(a,'猜对了'),false);
  t.mock.timers.tick(7000);
  b.send('choose',{word:b.last().options[0]});
  assert.equal(seats.chat(b,'提示'),true);
  assert.equal(seats.chat(a,'猜一猜'),false);
  seats.stop();
  assert.equal(seats.chat(b,'结束了'),false);
});

test('timeout, automatic rotation, stale messages and phase cleanup', t => {
  t.mock.timers.enable({apis:['setTimeout','Date'],now:100000});
  const {seats,a,b,leave} = table(t);
  const {turn,options} = a.last();
  t.mock.timers.tick(15000);
  assert.equal(a.last().word, options[0]);
  b.send('guess', {text:'错误答案'});
  assert.equal(a.last().phase,'draw');
  t.mock.timers.tick(90000);
  assert.equal(a.last().phase,'reveal');
  assert.equal(a.last().winner, undefined);
  t.mock.timers.tick(7000);
  assert.equal(a.last().artist, b.id);
  assert.deepEqual(a.last().seats.map(p=>p.id),[a.id,b.id]);
  assert.equal(b.last().phase, 'choose');
  b.send('choose', {word:b.last().options[0],turn});
  assert.equal(b.last().phase, 'choose');
  leave(b);
  assert.equal(a.last().phase, 'waiting');
  assert.equal(seats.active, false);
  t.mock.timers.tick(100000);
  assert.equal(a.last().phase, 'waiting');
});

test('画师轮换不改变房主，重连延续计分，移除当前画师后轮到下一位成员',t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:100000});
  const {seats,a,b,c,players,leave}=table(t,'group',3);
  const word=a.last().options[0];
  a.send('choose',{word});
  b.send('guess',{text:word});
  t.mock.timers.tick(7000);
  assert.equal(a.last().artist,b.id);
  assert.equal(players.keys().next().value,a.id);
  const resumed={id:b.id,name:'回来啦',log:[]};
  players.set(b.id,resumed);
  seats.sync(resumed);
  const state=resumed.log.at(-1);
  assert.equal(state.artist,b.id);
  assert.deepEqual(state.seats.map(p=>p.name),[a.name,resumed.name,c.name]);
  assert.deepEqual(state.seats.map(p=>p.score),[1,2,0]);
  b.send('choose',{word:state.options[0]});
  assert.equal(a.last().phase,'choose');
  leave(resumed);
  assert.equal(a.last().artist,c.id);
  assert.deepEqual(a.last().seats.map(p=>p.id),[a.id,c.id]);
  t.mock.timers.tick(15000);
  t.mock.timers.tick(90000);
  t.mock.timers.tick(7000);
  assert.equal(c.last().artist,a.id);
  assert.equal(players.keys().next().value,a.id);
});

test('报名独立于房间成员，旁观者不能抢答、发言或影响轮换',t=>{
  const {a,b,c,seats,players}=table(t);
  assert.throws(()=>seats.configure({mode:'duo'}),/模式/);
  assert.throws(()=>seats.configure({mode:'relay'}),/比赛中/);
  assert.throws(()=>seats.begin(),/比赛已开始/);
  seats.stop();
  assert.equal(a.last().seats.length,2);
  seats.configure({mode:'relay'});
  players.set(c.id,c);
  seats.register(c,true);
  seats.register(c,false);
  assert.throws(()=>seats.begin(),/人数不足/);
  assert.equal(seats.chat(c,'开局前'),false);
  seats.configure({mode:'group'});
  seats.begin();
  assert.equal(c.last().spectator,true);
  assert.equal(seats.chat(c,'选词中'),true);
  assert.throws(()=>seats.register(c,true),/下一场/);
  const word=a.last().options[0];
  a.send('choose',{word});
  assert.equal(seats.chat(c,word),true);
  c.send('guess',{text:word});
  assert.equal(a.last().phase,'draw');
  assert.equal(seats.chat(b,word),false);
  assert.equal(seats.chat(c,'揭晓中'),true);
  assert.deepEqual(a.last().seats.map(s=>s.score),[1,2]);
  seats.stop();
  assert.equal(seats.chat(c,'结束了'),false);
});

test('四人独立开画，每棒只见上一棒，回放复原四条链且每人每条限投一次',t=>{
  const {a,b,c,clients,seats,players}=table(t,'relay');
  const [,,,d,viewer]=clients;
  const team=clients.slice(0,4);
  assert.throws(()=>seats.begin(),/人数不足/);
  assert.equal(seats.active,false);
  players.set(c.id,c);
  players.set(d.id,d);
  seats.register(c,true);
  seats.register(d,true);
  players.set(viewer.id,viewer);
  assert.equal(a.last().phase,'waiting');
  seats.begin();
  assert.equal(seats.active,true);
  seats.sync(viewer);
  assert.equal(a.last().seats.length,4);
  assert.equal(viewer.last().spectator,true);
  assert.equal(viewer.last().options,undefined);
  const words=team.map(p=>p.last().options[0]);
  a.send('choose',{word:'自定义题目'});
  assert.equal(a.last().submitted,false);
  team.forEach((p,i)=>p.send('choose',{word:words[i]}));
  const drawings=team.map((_,i)=>'ABCD'[i].repeat(PAPER.length));
  const firstTurn=a.last().turn;
  viewer.send('submit',{pixels:painted});
  team.forEach((p,i)=>{
    assert.equal(seats.chat(p,'正在画'),true);
    assert.equal(p.last().word,words[i]);
    p.send('ink',{pixels:drawings[i]});
    seats.sync(p);
    assert.equal(p.last().pixels,drawings[i]);
    p.send('submit',{pixels:'invalid'});
    assert.equal(p.last().submitted,false);
    p.send('submit',{pixels:drawings[i]});
    if(i<team.length-1)assert.equal(seats.chat(p,'已交画'),true);
    p.send('submit',{pixels:painted,turn:firstTurn});
  });
  team.forEach((p,i)=>{
    assert.equal(p.last().phase,'guess');
    assert.equal(p.last().word,undefined);
    assert.equal(p.last().pixels,drawings[(i+3)%4]);
    p.send('guess',{text:'旧消息',turn:firstTurn});
    assert.equal(p.last().submitted,false);
    assert.equal(seats.chat(p,'猜'+i,p.last().turn),true);
  });
  team.forEach((p,i)=>{
    assert.equal(p.last().word,'猜'+((i+3)%4));
    assert.equal(p.last().pixels,PAPER);
    p.send('submit',{pixels:painted});
  });
  for(const msg of viewer.log){
    for(const key of ['options','word','text','pixels','books'])assert.equal(msg[key],undefined);
  }
  team.forEach((p,i)=>p.send('guess',{text:'最终'+i}));
  assert.equal(a.last().phase,'review');
  assert.deepEqual(viewer.last().books,a.last().books);
  assert.equal(seats.chat(viewer,'回放中'),true);
  const books=a.last().books;
  assert.equal(books.length,4);
  assert.equal(books[0].word,words[0]);
  assert.deepEqual(books[0].entries,[
    {name:a.name,pixels:drawings[0]}, {name:b.name,text:'猜1'},
    {name:c.name,pixels:painted}, {name:d.name,text:'最终3'}
  ]);
  viewer.send('vote',{index:0,same:false,turn:a.last().turn});
  assert.equal(a.last().event,'state');
  b.send('vote',{index:0,same:true});
  b.send('vote',{index:0,same:false});
  assert.deepEqual(a.last().totals[0],{same:1,changed:0});
  seats.stop();
  assert.equal(c.last().phase,'waiting');
  assert.equal(c.last().books,undefined);
});

test('接龙自动选词、收画和跳过掉线座位，超时回到候场，清桌不遗留计时器',t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:100000});
  const {a,b,c,seats,players,leave}=table(t,'relay',3);
  seats.begin();
  const word=a.last().options[0];
  t.mock.timers.tick(15000);
  assert.equal(a.last().word,word);
  a.send('ink',{pixels:painted});
  leave(c);
  const sent=c.log.length;
  t.mock.timers.tick(90000);
  assert.equal(b.last().pixels,painted);
  assert.equal(c.log.length,sent);
  t.mock.timers.tick(35000);
  assert.equal(c.log.length,sent);
  assert.equal(a.last().word,'未猜出');
  t.mock.timers.tick(90000);
  assert.equal(a.last().phase,'review');
  t.mock.timers.tick(120000);
  assert.equal(a.last().phase,'waiting');
  players.set(c.id,c);
  seats.register(c,true);
  seats.begin();
  leave(a);
  leave(b);
  assert.equal(seats.active,false);
  t.mock.timers.tick(999999);
  assert.equal(c.last().phase,'waiting');
});

test('两种比赛按房间规则选词和计时，修改设置不改变当前题目和已开始的倒计时',t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:100000});
  const custom={id:'custom',name:'天气',words:['霜','冰雹','暴雨']};
  const wordSets=new Map([[custom.id,custom]]);
  for(const mode of ['group','relay']){
    const players=new Map(['a','b','c'].map(id=>[id,{id,name:id}]));
    const [first,guest,third]=players.values();
    const table=createPainting({wordSets,players,send(p,msg){p.view=msg;}});
    t.after(()=>table.close());
    function act(p,action,extra){
      table.receive(p,{action,mode,turn:p.view?.turn,...extra});
    }
    assert.throws(()=>table.configure({wordSetId:'missing'}),/词集/);
    assert.throws(()=>table.configure({wordSetId:custom.id,drawSeconds:3}),/时长/);
    assert.equal(table.settings.wordSet.id,'system');
    table.configure({wordSetId:custom.id,drawSeconds:30});
    table.configure({mode});
    for(const p of players.values())table.register(p,true);
    table.begin();
    assert.equal(first.view.phase,'choose');
    const artists=mode==='relay'?[first,guest,third]:[first];
    for(const p of artists){
      assert.deepEqual(new Set(p.view.options),new Set(custom.words));
      act(p,'choose',{word:p.view.options[0]});
    }
    assert.equal(guest.view.options,undefined);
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
    assert.equal(guest.view.mode,mode);
    for(const id of players.keys()){players.delete(id);table.onLeave(id);}
    assert.equal(table.active,false);
    assert.equal(table.settings.drawSeconds,45);
  }
});
