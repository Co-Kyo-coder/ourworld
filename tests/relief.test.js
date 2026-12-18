import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Group, Raycaster, Vector3 } from 'three';
import { heightAt, studioHeight, X, Z } from '../shared/relief.js';
import { canWalk, packMap, unpackMap, validateMap } from '../shared/owmap.js';
import { buildGround } from '../src/city/depth/ground.js';

const read = path => readFile(new URL('../public/' + path, import.meta.url));
const lantern = JSON.parse(await read('city/lantern/map.json'));
const studio = JSON.parse(await read('city/studio/map.json'));
const ground = new Group();
buildGround(ground, lantern, heightAt);
ground.updateMatrixWorld(true);

function near(actual, expected, tolerance = 1e-8, label = '') {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ' expected ' + expected + ' ± ' + tolerance + ', got ' + actual);
}

// Use the first upward-facing surface under the player's feet, never a
// floor selected by its name or the one closest to the expected value.
function surface(x, y, tolerance = .10) {
  assert.ok(canWalk(lantern, x, y), 'unwalkable ' + [x,y]);
  const ray = new Raycaster(new Vector3(X(x), 8, Z(y)), new Vector3(0, -1, 0));
  const [hit] = ray.intersectObject(ground);
  assert.ok(hit, 'no ground at ' + [x,y]);
  near(hit.point.y, heightAt(x, y), tolerance, 'surface at ' + [x,y]);
  return hit.point.y;
}

test('relief projects authored routes and caps the landing, bridge, dock and studio heights', () => {
  assert.deepEqual([X(800), Z(620), X(720), Z(672)], [0,0,-1,1]);
  near(heightAt(395,443), 0);
  near(heightAt(635,382), 1.15);
  near(heightAt(365,280), 2.3);
  near(heightAt(550,180), 3.45);
  near(heightAt(1440,453), .73);
  near(heightAt(1440,610), 0);
  near(heightAt(1239,733), -.27);
  near(heightAt(1408,771), -.54);
  near(heightAt(510,860), -.41);
  near(heightAt(510,935), -.82);
  near(studioHeight(810,730), 0);
  near(studioHeight(810,853), -.3);
  near(studioHeight(810,930), -.6);
});

test('three-dimensional ground supports all terrace entrances, residents, interaction sites and route corners', () => {
  for (const {x,y} of [lantern.spawn,...lantern.residents,...lantern.points]) surface(x,y,.05);
  for (const polygon of lantern.walk) for (const [x,y] of polygon) surface(x,y,.16);
});

test('terrace stairs have individual treads and lead to the elevated teahouse', () => {
  let previous = surface(660,480);
  for (let i=0; i<16; i++) {
    const y = 472 - i*12;
    const x = 657 - Math.max(0,403-y)*1.42;
    const tread = surface(x,y);
    assert.ok(tread > previous + .045, 'missing riser at ' + [x,y]);
    near(surface(x,y-3), surface(x,y+3), .025, 'tread should be level');
    previous = tread;
  }
  assert.ok(surface(365,280) > previous);
  assert.ok(surface(564,215) > 2.9);
  assert.ok(surface(510,905) < -.6);
});

test('bridge deck rises and falls over an open arch, ferry ramp reaches the lower dock', () => {
  const deck = [[1250,523],[1340,481],[1440,455],[1540,460],[1600,478]]
    .map(([x,y]) => surface(x,y,.05));
  assert.ok(deck[0]<deck[1] && deck[1]<deck[2] && deck[2]>deck[3] && deck[3]>deck[4]);
  const channel = new Raycaster(new Vector3(X(1440), -.4, Z(540)), new Vector3(0,0,-1), 0, Z(540)-Z(375));
  assert.equal(channel.intersectObject(ground).length,0);
  assert.ok(surface(1165,723) > surface(1240,737));
  assert.ok(surface(1240,737) > surface(1408,771));
});

test('owmap round-trips both relief layouts without changing building sites', async () => {
  const png = await read('examples/courtyard/court.png');
  for (const [source,layout] of [[lantern,'terrace'],[studio,'atelier']]) {
    const {scene,...rest}=source;
    const map={...rest,relief:{layout,sites:scene.sites??[]}};
    assert.equal(validateMap(map).relief.layout,layout);
    const {map:decoded} = unpackMap(packMap(map,{[map.background]:png}));
    assert.deepEqual(decoded.relief,map.relief);
  }
});

test('owmap rejects unknown relief layouts, mismatched extents and invalid building specifications', () => {
  const {scene,...source}=lantern;
  const site = scene.sites[0];
  const valid = {layout:'terrace',sites:[site]};
  const check = relief => validateMap({...source,relief});
  assert.equal(check(undefined).relief, undefined);
  assert.doesNotThrow(() => check({...valid,sites:Array(20).fill(site)}));
  assert.throws(() => validateMap({...source,relief:valid,width:1673}), /1672/);
  assert.throws(() => validateMap({...source,relief:valid,height:942}), /941/);
  for (const patch of [{layout:'unknown'}, {sites:null}, {sites:Array(21).fill(site)}, {script:'test'}]) {
    assert.throws(() => check({...valid,...patch}), /立体|relief/);
  }
  for (const patch of [
    {floors:0}, {floors:4}, {floors:1.5}, {w:2}, {d:8}, {yaw:Infinity},
    {x:49}, {y:-4}, {z:17}, {seed:-1}, {seed:65536}, {seed:.5}, {model:'external'}
  ]) {
    assert.throws(() => check({...valid,sites:[{...site,...patch}]}), /立体|relief/);
  }
});
