import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { holdArt, syncHeldArt } from '../server/presence.js';
import { PAPER } from '../shared/painting.js';

const art = {title:'雪中灯',pixels:'D'+PAPER.slice(1)};

// Test the same room broadcasts used by the WebSocket handler without
// opening any network ports or waiting fifteen seconds per case.
function join(room, id) {
  const log = [];
  const ws = {readyState:WebSocket.OPEN,bufferedAmount:0,send:text=>log.push(JSON.parse(text))};
  const p = {id,room,log,ws};
  room.players.set(id,p);
  return p;
}

test('举画只在当前房间显示，后来者仅看剩余时长，15 秒自动收起', t => {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:100000});
  const level = {id:'lamplight'};
  const room = {level,players:new Map()};
  const painter = join(room,'artist');
  const guest = join(room,'viewer');
  const outsider = join({level,players:new Map()},'other');
  holdArt(painter,{...art,id:'spoof',token:'must not leave server'});
  const expected = {type:'hold',art,id:'artist',remaining:15000};
  assert.deepEqual(painter.log,[expected]);
  assert.deepEqual(guest.log,[expected]);
  syncHeldArt(outsider);
  assert.deepEqual(outsider.log,[]);
  t.mock.timers.tick(4000);
  const late = join(room,'late');
  syncHeldArt(late);
  assert.deepEqual(late.log,[{...expected,remaining:11000}]);
  t.mock.timers.tick(11000);
  assert.equal(painter.held,null);
  syncHeldArt(late);
  assert.equal(late.log.length,1);
});

test('举画校验标题与像素，限制频率，换画不会被上张画的计时器收起', t => {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:100000});
  const artist = join({players:new Map()},'artist');
  for (const bad of [null,{...art,title:' '},{...art,title:'a'.repeat(25)},
    {...art,pixels:PAPER},{...art,pixels:'E'+PAPER.slice(1)},{...art,pixels:art.pixels+'f'}]) {
    assert.throws(()=>holdArt(artist,bad));
  }
  assert.equal(artist.log.length,0);
  holdArt(artist,art);
  assert.throws(()=>holdArt(artist,art),/稍后/);
  t.mock.timers.tick(2500);
  holdArt(artist,{...art,title:'夜航'});
  t.mock.timers.tick(12500);
  assert.equal(artist.held.art.title,'夜航');
  t.mock.timers.tick(2500);
  assert.equal(artist.held,null);
});
