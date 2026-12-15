import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Group, Raycaster, Vector3 } from 'three';
import { canWalk, validateMap } from '../shared/owmap.js';
import { X, Z, streetHeight } from '../shared/relief.js';
import { buildQuay } from '../src/city/depth/quay.js';
import { findPath } from '../src/city/path.js';

const url = new URL('../public/city/lamplight/map.json', import.meta.url);
const map = JSON.parse(await readFile(url, 'utf8'));
const quay = new Group();
buildQuay(quay);
quay.updateMatrixWorld(true);

function near(actual, expected, tolerance, label) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ' ± ' + tolerance + ', got ' + actual);
}

// Check the nearest actual surface, including railings or snow if they
// mistakenly overlap a route. Coordinates here are in map.json pixels.
function surface(x, y, tolerance = .08) {
  const label = 'map (' + x + ', ' + y + ')';
  assert.ok(canWalk(map,x,y), 'not walkable at ' + label);
  const ray = new Raycaster(new Vector3(X(x), 5, Z(y)), new Vector3(0,-1,0));
  const [hit] = ray.intersectObject(quay);
  assert.ok(hit, 'no surface at ' + label);
  near(hit.point.y, streetHeight(x,y), tolerance, label);
  return hit.point.y;
}

test('legacy lamplight relief still requires fixed dimensions and an empty sites list', () => {
  const relief = {layout:'lamplight', sites:[]};
  const {scene,...rest}=map;
  const legacy={...rest,relief};
  assert.deepEqual(validateMap(legacy).relief,relief);
  const building = {x:0,y:0,z:0,w:4,d:3,floors:1,yaw:0,seed:17};
  for (const change of [
    {width:4001}, {height:1039}, {relief:{layout:'lamplight'}},
    {relief:{...relief,sites:[building]}}, {relief:{...relief,sites:null}},
    {relief:{...relief,unknown:true}}, {relief:{...relief,layout:'terrace'}}
  ]) {
    assert.throws(() => validateMap({...legacy,...change}), /立体|雾灯镇|relief/);
  }
});

test('streetHeight clamps both landings and leaves a level promenade between them', () => {
  for (const [x,y,expected] of [
    [1480,218,1.5], [2920,308,1.5], [1480,386,.75], [2920,464,0],
    [120,554,0], [2000,620,0], [3880,744,0],
    [3520,776,0], [3520,828,-.3], [3520,880,-.6], [3520,995,-.6]
  ]) near(streetHeight(x,y),expected,1e-8,'height at '+[x,y]);
});

test('all lamplight activities and residents have traversable routes from spawn and ground below', () => {
  surface(map.spawn.x,map.spawn.y);
  for (const target of [...map.points,...map.residents]) {
    const route = findPath(map,map.spawn,target);
    const label = target.id ?? target.name;
    assert.ok(route?.length,label);
    assert.deepEqual(route.at(-1),{x:target.x,y:target.y},label);
    let a=map.spawn;
    for (const b of route) {
      const steps=Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/2);
      for (let i=1;i<=steps;i++) {
        const x=a.x+(b.x-a.x)*i/steps, y=a.y+(b.y-a.y)*i/steps;
        assert.ok(canWalk(map,x,y),label+' leaves the path at '+[x,y]+' via '+JSON.stringify(route));
      }
      a=b;
    }
    surface(target.x,target.y);
  }
  for (const [x,y] of [[2000,350],[2600,820],[3520,1020]]) {
    assert.equal(canWalk(map,x,y),false);
  }
});

// Probe both halves of each tread. A smooth ramp would pass a centre-only
// test but could not have two equal elevations followed by a discrete rise.
function checkFlight(x, startY, endY, count, rise) {
  const stride=(endY-startY)/count;
  let previous;
  for (let i=0;i<count;i++) {
    const y=startY+(i+.5)*stride;
    const tread=surface(x,y,.012);
    // Stay within the tread, away from the raised kerb at the first step.
    near(surface(x,y-.125*stride),surface(x,y+.125*stride),.003,'level tread '+i);
    if (i) near(tread-previous,rise,.006,'riser '+i);
    previous=tread;
  }
}

for (const x of [1480,2920]) {
  test('stone alley at x='+x+' has ten physical steps and an elevated landing', () => {
    near(surface(x,505),0,.01,'street');
    checkFlight(x,464,308,10,.15);
    near(surface(x,250),1.5,.01,'landing');
  });
}

test('six descending steps join the street to a walkable lower ferry pier', () => {
  // Offset from the centre seam between the two middle slabs.
  checkFlight(3540,776,880,6,-.1);
  // Stacked shipping crates occupy the northwest corner of the landing.
  assert.equal(canWalk(map,3352,911),false,'shipping crates should block movement');
  for (const x of [3352,3520,3688]) {
    for (const y of [935,955,990]) near(surface(x,y),-.6,.012,'pier '+[x,y]);
  }
});
