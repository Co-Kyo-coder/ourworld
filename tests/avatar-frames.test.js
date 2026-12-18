import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultFps, ROW_DIRECTIONS } from '../shared/avatar.js';
import { animationRows, scanFrames } from '../shared/avatar-frames.js';
import { DIRECTIONS } from '../shared/protocol.js';
import { animatePlayer } from '../src/avatars.js';

test('八方向的所有非空组合均使用最小夹角，向上和向下在等距时优先右侧',()=>{
  for(let mask=1;mask<256;mask++){
    const rows=ROW_DIRECTIONS.map((_,i)=>mask&(1<<i)?[2]:[]);
    const available=DIRECTIONS.filter(dir=>rows[ROW_DIRECTIONS.indexOf(dir)].length);
    const atlas=animationRows([...rows,...rows]);
    for(const [i,dir] of DIRECTIONS.entries()){
      const delta=d=>Math.abs(DIRECTIONS.indexOf(d)-i);
      const distance=d=>Math.min(delta(d),8-delta(d));
      for(const kind of ['idle','walk']){
        const source=atlas[kind][dir];
        assert.equal(source.kind,kind);
        assert.ok(available.includes(source.dir));
        assert.equal(distance(source.dir),Math.min(...available.map(distance)));
      }
    }
  }
  const clips=dirs=>animationRows(Array.from({length:16},(_,i)=>dirs.includes(ROW_DIRECTIONS[i%8])?[0]:[]));
  const sides=clips(['left','right']);
  assert.equal(sides.walk.up.dir,'right');
  assert.equal(sides.walk.down.dir,'right');
  const angles=clips(['left','right','up-left','down-right']);
  assert.equal(angles.walk.up.dir,'up-left');
  assert.equal(angles.walk.down.dir,'down-right');
});

test('透明帧不占用播放时间，摄像机转向后使用替代行自己的帧率，脚底忽略附加动作',()=>{
  const size=2,width=24,height=34,data=new Uint8Array(width*height*4);
  function mark(row,col,y=0,alpha=255){
    data[((row*size+y)*width+col*size)*4+3]=alpha;
  }
  mark(3,0);mark(3,1);
  mark(15,3);mark(15,5,0,50);mark(15,11);
  mark(16,11,1);mark(16,2,1);
  const {visible,sole}=scanFrames({data,width,height},size,16);
  assert.equal(sole,0);
  const atlas=animationRows(visible);
  assert.deepEqual(atlas.actions,[[2,11]]);
  assert.deepEqual(atlas.walk.up.frames,[3,11]);
  const fps=defaultFps();
  fps.walk['up-right']=2;
  fps.idle.up=3;
  let cell;
  const map={repeat:{x:1/12,y:1/17},offset:{set(x,y){cell=[Math.round(12*x),Math.round(17*(1-y))-1];}}};
  const sprite={userData:{atlas,idleOffset:0},material:{map}};
  const player={sprite,avatar:{fps},dir:'right',step:0,moving:true};
  const draw=(time,dt)=>animatePlayer(player,time,dt,-Math.PI/2);
  draw(.4,.4);assert.deepEqual(cell,[3,15]);
  draw(.5,.1);assert.deepEqual(cell,[11,15]);
  draw(1,.5);assert.deepEqual(cell,[3,15]);
  player.moving=false;
  draw(.4,0);assert.deepEqual(cell,[1,3]);
  fps.idle.up=1;
  draw(.4,0);assert.deepEqual(cell,[0,3]);
});

test('整组缺失时借用另一组，全部为空时没有可播放的方向',()=>{
  const rows=Array.from({length:16},()=>[]);
  assert.equal(animationRows(rows).idle.up,undefined);
  rows[2]=[11];
  assert.equal(animationRows(rows).walk.down.kind,'idle');
  rows[2]=[];rows[8]=[3];
  assert.equal(animationRows(rows).idle.down.kind,'walk');
});
