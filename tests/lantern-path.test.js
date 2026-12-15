import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canWalk, validateMap } from '../shared/owmap.js';
import { findPath } from '../src/city/path.js';

function verify(map,from,to) {
  const label = (from.id ?? 'spawn')+' → '+(to.id ?? 'spawn');
  const path = findPath(map,from,to);
  assert.ok(path?.length,label);
  assert.deepEqual(path.at(-1),{x:to.x,y:to.y},label);
  let p=from;
  for (const q of path) {
    const n = Math.ceil(Math.hypot(q.x-p.x,q.y-p.y)*2);
    for (let i=1; i<=n; i++) {
      const x = p.x+(q.x-p.x)*i/n, y = p.y+(q.y-p.y)*i/n;
      assert.ok(canWalk(map,x,y),label);
    }
    p=q;
  }
  return path;
}

for (const id of ['lantern','studio','lamplight']) {
  test(id+' every activity and entrance reachable from every other one',async () => {
    const map = validateMap(JSON.parse(await readFile(new URL('../public/city/'+id+'/map.json',import.meta.url))));
    const sites = [map.spawn,...map.points];
    if (id==='lantern') sites.push({id:'ferry-tip',x:1574,y:745});
    for (const p of sites) {
      assert.ok(canWalk(map,p.x,p.y),p.id);
      for (const q of sites) if (p!==q) verify(map,p,q);
    }
  });
}

const rect=(x1,y1,x2,y2)=>[[x1,y1],[x2,y1],[x2,y2],[x1,y2]];
const island = {width:500,height:300,walk:[rect(50,20,300,280),rect(320,90,480,160)]};
const start = {x:84.2,y:121.7};
test('nearby off-path clicks snap to shore, separated land and distant clicks fail',() => {
  assert.deepEqual(findPath(island,start,start),[]);
  assert.deepEqual(findPath(island,start,{x:25,y:180}),[{x:50,y:180}]);
  assert.deepEqual(findPath(island,start,{x:-5,y:140}),[{x:50,y:140}]);
  assert.equal(findPath(island,start,{x:-6,y:140}),null);
  assert.equal(findPath(island,start,{x:324,y:145}),null);
  assert.equal(findPath(island,start,{x:NaN,y:10}),null);
});
test('smoothed waypoints avoid thin walls between adjacent grid nodes',() => {
  const map = {...island,blocks:[rect(165,28,165.8,202)]};
  const path = verify(map,start,{x:218.4,y:80});
  assert.ok(path.length>=2 && path.length<8);
});
