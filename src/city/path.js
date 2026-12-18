import {canWalk} from '../../shared/owmap.js';

const STEP = 8;
const SNAP = 55;
const END_CELLS = 4; // Reach past corners narrower than one grid interval, e.g. the bow of the ferry.
const neighbours = [[1,0],[0,1],[-1,0],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
const cache = new WeakMap();
const distance = (a,b) => Math.hypot(b.x-a.x,b.y-a.y);

// Scene geometry is immutable. Reuse lattice tests on subsequent clicks.
function navigation(map) {
  if (cache.has(map)) return cache.get(map);
  const cols = Math.floor(map.width/STEP)+1, rows = Math.floor(map.height/STEP)+1;
  const state = new Int8Array(rows*cols);
  const xy = i => ({x:i%cols*STEP,y:Math.floor(i/cols)*STEP});
  const edges = [];
  for (const polygons of [map.walk, map.blocks ?? []]) {
    for (const poly of polygons) {
      let [a,b] = poly.at(-1);
      for (const [x,y] of poly) {
        if (x!==a || y!==b) edges.push({a,b,u:x-a,v:y-b,block:polygons===map.blocks});
        a=x; b=y;
      }
    }
  }
  function index(x,y) {
    if (x<0 || x>=cols || y<0 || y>=rows) return -1;
    const i = x+y*cols;
    if (!state[i]) state[i] = canWalk(map,x*STEP,y*STEP) ? 1 : -1;
    return state[i]>0 ? i : -1;
  }
  // An off-path click can land on the shoreline between grid nodes. Project
  // to the closest edge and nudge inside if the edge itself is blocked.
  function snap(p,limit) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    if (canWalk(map,p.x,p.y)) return {x:p.x,y:p.y};
    let best = null;
    for (const {a,b,u,v} of edges) {
      const t = Math.min(1,Math.max(0,((p.x-a)*u+(p.y-b)*v)/(u*u+v*v)));
      const foot = {x:a+u*t, y:b+v*t};
      if (distance(foot,p)>limit) continue;
      for (const [dx,dy] of [[0,0],...neighbours]) {
        const q = {x:foot.x+dx*.25,y:foot.y+dy*.25};
        if (distance(q,p)<=limit && (!best || distance(q,p)<distance(best,p)) && canWalk(map,q.x,q.y)) best=q;
      }
    }
    return best;
  }
  // Both endpoints are walkable. Test the intervals between *all* boundary
  // crossings so a shortcut can't skip a thin wall or cut across water.
  function clear(p,q) {
    const dx=q.x-p.x, dy=q.y-p.y;
    const cuts = [0,1];
    for (const {a,b,u,v,block} of edges) {
      const det = dx*v-dy*u;
      if (det===0) continue;
      const tx = a-p.x, ty = b-p.y;
      const t = (tx*v-ty*u)/det, s = (tx*dy-ty*dx)/det;
      if (t>0 && t<1 && s>=0 && s<=1) {
        if (block) return false;
        cuts.push(t);
      }
    }
    // A segment with both ends on different boundaries can still cross
    // an outside corner without any interior edge intersection.
    if (cuts.length === 2) return canWalk(map,(p.x+q.x)/2,(p.y+q.y)/2);
    cuts.sort((a,b) => a-b);
    for (let i=1; i<cuts.length; i++) {
      const t=(cuts[i]+cuts[i-1])/2;
      if (!canWalk(map,p.x+t*dx,p.y+t*dy)) return false;
    }
    return true;
  }
  const nav = {cols, rows, index, xy, clear, snap};
  cache.set(map,nav);
  return nav;
}

export function findPath(map,from,to,snapDistance=SNAP) {
  if (!canWalk(map,from.x,from.y)) return null;
  const {cols,rows,index,xy,clear,snap} = navigation(map);
  const goal = snap(to,snapDistance);
  if (!goal) return null;
  if (goal.x===from.x && goal.y===from.y) return [];
  if (clear(from,goal)) return [goal];
  const prev = new Int32Array(cols*rows).fill(-1), queue = [];
  // Connect the exact start to nearby visible nodes, including corners.
  const col=Math.round(from.x/STEP), row=Math.round(from.y/STEP);
  for (let y=row-END_CELLS; y<=row+END_CELLS; y++) for (let x=col-END_CELLS; x<=col+END_CELLS; x++) {
    const i=index(x,y);
    if (i>=0 && distance(from,xy(i))<=STEP*END_CELLS && clear(from,xy(i))) { prev[i]=i; queue.push(i); }
  }
  for (let n=0; n<queue.length; n++) {
    const i=queue[n], p=xy(i);
    if (distance(p,goal)<=STEP*END_CELLS && clear(p,goal)) {
      // Trace back from the goal, skipping redundant intermediate nodes.
      const route=[goal];
      let pivot=p;
      for (let j=i; prev[j]!==j; j=prev[j]) {
        const next=xy(prev[j]);
        if (!clear(route.at(-1),next)) route.push(pivot);
        pivot=next;
      }
      if (!clear(from,route.at(-1))) route.push(pivot);
      return route.reverse();
    }
    for (const [dx,dy] of neighbours) {
      const j=index(p.x/STEP+dx,p.y/STEP+dy);
      if (j<0 || prev[j]!==-1 || !clear(p,xy(j))) continue;
      prev[j]=i;
      queue.push(j);
    }
  }
  return null;
}
