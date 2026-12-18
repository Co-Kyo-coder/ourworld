import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {zipSync} from 'three/addons/libs/fflate.module.js';
import {MAX_MAP_BYTES,packMap,unpackMap} from '../shared/owmap.js';
import {mapTracks} from '../shared/music.js';
import {packageFolder} from '../shared/map-folder.js';
import {musicPlayer} from '../src/city/music-player.js';
import {updateEntry} from '../src/city/entry-package.js';

const base=await readFile('docs/creator-kit/Stitched.owmap');
const {map,files}=unpackMap(base);
const mp3=await readFile('src/city/music/rain.mp3');
const track=mp3.subarray(0,1728);

test('音乐独立于图片和 JSON 数量限制，编辑和导出保留所有曲目',()=>{
  const tracks=Object.fromEntries(Array.from({length:130},(_,i)=>['bgm/小镇 '+i+'.mp3',track]));
  const bytes=packMap(map,{...files,...tracks});
  const changed=updateEntry(bytes,'studio',null,'up');
  const result=unpackMap(changed.bytes);
  assert.deepEqual(mapTracks(result.files),Object.keys(tracks));
  assert.deepEqual(Buffer.from(result.files['bgm/小镇 99.mp3']),track);
  assert.ok(changed.bytes.length>130*track.length);
});

test('音乐大小计入整包上限，拒绝越界路径、伪音频和未声明类型',()=>{
  const tooBig=new Uint8Array(MAX_MAP_BYTES);
  tooBig.set(track);
  assert.throws(()=>packMap(map,{...files,'bgm/long.mp3':tooBig}),/32 MiB/);
  for(const name of ['bgm/../a.mp3','bgm/NUL.mp3','bgm/a.js','bgm/x/y.mp3','bgm/a:b.mp3','other/music.mp3']){
    assert.throws(()=>unpackMap(zipSync({...files,[name]:track},{level:0})));
  }
  assert.throws(()=>packMap(map,{...files,'bgm/a.mp3':files['court.png']}),/无法识别/);
  assert.throws(()=>packMap(map,{...files,'bgm/X.mp3':track,'bgm/x.mp3':track}),/大小写/);
});

test('创作工具目录打包读取 BGM，保持原始音频',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'ow-music-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  for(const [name,bytes] of Object.entries(files))await writeFile(join(folder,name),bytes);
  await mkdir(join(folder,'bgm'));
  await writeFile(join(folder,'bgm','雨声.mp3'),mp3);
  const result=unpackMap(await packageFolder(folder));
  assert.deepEqual(Buffer.from(result.files['bgm/雨声.mp3']),mp3);
});

function setup(){
  const audio={play:async()=>{},pause:()=>{},load:()=>{},removeAttribute:()=>{}};
  const official=[{name:'灯',path:'/light.mp3',official:true},{name:'雨',path:'/rain.mp3',official:true}];
  const player=musicPlayer(audio,official,()=>{});
  return {audio,player};
}
test('每轮随机遍历地图曲目，跨轮不连播同首，同图换层不中断，全部失败才回退官方',()=>{
  const {audio,player}=setup();
  const source={files:{'bgm/a.mp3':track,'bgm/b.mp3':track,'bgm/c.mp3':track}};
  player.use(source);
  const url=audio.src;
  player.use(source);
  assert.equal(audio.src,url);
  let last;
  for(let i=0;i<5;i++){
    const names=new Set();
    for(let j=0;j<3;j++){
      assert.ok(!player.current.official);
      assert.notEqual(last,player.current.name);
      last=player.current.name;
      names.add(last);
      audio.onended();
    }
    assert.equal(names.size,3);
  }
  audio.error=true;
  audio.onerror();audio.onerror();
  assert.ok(!player.current.official);
  audio.onerror();
  assert.ok(player.current.official);
  audio.onerror();audio.onerror();
  assert.equal(player.current,undefined);
});

test('浏览器禁止自动播放时等待用户操作，只有一首地图音乐时循环播放',async()=>{
  const {audio,player}=setup();
  audio.play=async()=>{throw new DOMException('gesture','NotAllowedError');};
  player.use({files:{'bgm/a.mp3':track}});
  await Promise.resolve();
  assert.ok(player.blocked);
  const url=audio.src;
  let played=0;
  audio.play=async()=>{played++;};
  player.unlock();
  assert.equal(played,1);
  assert.equal(audio.src,url);
  audio.onended();
  assert.equal(player.current.name,'a.mp3');
  player.use({files:{}});
  assert.ok(player.current.official);
});
