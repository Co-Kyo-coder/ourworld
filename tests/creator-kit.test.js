import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { unzipSync } from 'three/addons/libs/fflate.module.js';
import { preview } from '../shared/map-preview.js';
import { unpackMap } from '../shared/owmap.js';

const exec=promisify(execFile);
const cli=(cwd,...args)=>exec(process.execPath,['scripts/owmap.mjs',...args],{cwd});
const kit=unzipSync(await readFile('docs/creator-kit/OurWorld-Creator-Kit-v1.zip'));
const text=path=>new TextDecoder().decode(kit[path]);

async function standalone(t){
  const cwd=await mkdtemp(join(tmpdir(),'ourworld-creator-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  for(const [path,data] of Object.entries(kit)){
    if(!/^(scripts\/|shared\/|examples\/station\/|Station\.owmap|package\.json)/.test(path))continue;
    const file=join(cwd,path);
    await mkdir(dirname(file),{recursive:true});
    await writeFile(file,data);
  }
  return cwd;
}

test('解压后无需项目依赖即可建模、预览并重建车站样包',async t=>{
  const cwd=await standalone(t);
  const run=(...args)=>cli(cwd,...args);
  assert.match(text('AGENTS.md'),/gameFrame\.objects/);
  assert.match(text('AGENTS.md'),/--3d/);
  await run('init','my-town');
  await assert.rejects(run('init','my-town'),/目标已存在/);
  const source=JSON.parse(await readFile(join(cwd,'my-town/map.json')));
  assert.deepEqual(source,JSON.parse(text('examples/station/map.json')));
  const frame=source.scene.objects.find(o=>o.kind==='gameFrame');
  assert.ok(frame);
  for(const {objects} of [source.scene,frame]){
    assert.ok(objects.length>0&&objects.every(o=>o.kind!=='plane'&&!o.src));
  }
  await run('validate','my-town','--3d');
  await run('pack','my-town','my-town.owmap','--3d');
  await run('validate','my-town.owmap','--3d');
  assert.deepEqual(new Uint8Array(await readFile(join(cwd,'my-town.owmap'))),kit['Station.owmap']);
  await run('preview','my-town.owmap','check.html');
  const html=await readFile(join(cwd,'check.html'),'utf8');
  assert.ok(html.includes('id="model"')&&html.includes('只看体块'));
  assert.ok(html===text('Station.html'));
  await assert.rejects(run('preview','my-town','check.html'),/目标已存在/);
});

test('三维交付检查每个分区与自制机身，兼容明确制作的平面地图',async t=>{
  const cwd=await standalone(t);
  const run=(...args)=>cli(cwd,...args);
  const base={version:1,name:'广场',width:1600,height:960,background:'plan.png',points:[],
    spawn:{x:300,y:300},walk:[[[0,0],[1600,0],[1600,960],[0,960]]]};
  const folder='examples/station';
  const save=map=>writeFile(join(cwd,folder,'map.json'),JSON.stringify({...base,...map}));
  const strict=()=>run('validate',folder,'--3d');
  const card={kind:'plane',at:[0,4,0],size:[16,8],src:'plan.png'};
  const ground={kind:'box',at:[0,-.25,0],size:[12,.5,9]};
  const slab={...card,kind:'box',size:[16,8,.06]};
  const prop={kind:'box',at:[0,.5,1],size:[1,1,1]};
  await save({});
  await assert.rejects(strict(),/分层 PNG/);
  await assert.rejects(run('pack',folder,'flat.owmap','--3d'),/三维检查未通过/);
  assert.match((await run('pack',folder,'flat.owmap')).stderr,/建模提示/);
  await run('preview','flat.owmap','flat.html');
  assert.doesNotMatch(await readFile(join(cwd,'flat.html'),'utf8'),/id="model"/);
  for(const objects of [[],[card],[ground],[ground,slab,card]]){
    await save({scene:{objects}});
    await assert.rejects(strict(),/未找到立体主体/);
  }
  await save({scene:{objects:[ground,card,prop]}});
  await assert.rejects(strict(),/竖直贴图/);
  const scene={parts:['interior']};
  await save({scene,gameFrame:{objects:[card]}});
  await assert.rejects(strict(),/gameFrame\.objects/);
  const screen={kind:'gameFrame',at:[0,4,0],size:[6.4,4],objects:[card]};
  await save({scene:{...scene,objects:[screen]}});
  await assert.rejects(strict(),/gameFrame\.objects/);
  await save({scene:{objects:[ground,{...screen,objects:[prop]}]}});
  await assert.rejects(strict(),/未找到立体主体/);
  await save({scene,gameFrame:{scale:1}});
  await strict();
  await save({scene,stitches:[{id:'other',x:1600,y:0,map:{...base,scene:{objects:[card]}}}]});
  await assert.rejects(strict(),/other · 广场 未找到立体主体/);
  await save({scene:{objects:[prop]}});
  await strict();
});

test('离线预览的地图数据不能提前关闭脚本块',()=>{
  const {map,files}=unpackMap(kit['Station.owmap']);
  const html=preview({...map,name:'</script><img>'},files,[],'/* viewer */');
  assert.ok(!html.includes('</script><img>')&&html.includes('\\u003c/script>'));
});

test('三维样板可以保留远景天空、局部贴图和内置建筑',async()=>{
  for(const path of ['examples/night-mill','examples/courtyard','city/lantern','city/studio','city/lamplight']){
    const {stderr}=await cli(process.cwd(),'validate','public/'+path,'--3d');
    assert.doesNotMatch(stderr,/建模提示/);
  }
});
