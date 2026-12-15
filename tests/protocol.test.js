import assert from 'node:assert/strict';
import test from 'node:test';
import { bearing, screenDirection, DIRECTIONS } from '../shared/protocol.js';

test('八向行走与镜头旋转使用相同方向，支持正反多圈',()=>{
  for(const [i,dir] of DIRECTIONS.entries()){
    const angle=i*Math.PI/4;
    assert.equal(bearing(Math.cos(angle),Math.sin(angle)),dir);
    assert.equal(screenDirection(dir,0),dir);
    assert.equal(screenDirection('right',angle-4*Math.PI),dir);
    assert.equal(screenDirection(dir,4*Math.PI-angle),'right');
  }
});
