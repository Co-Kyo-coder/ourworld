import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { DEFAULT_ACTIONS, LIMITS, avatarLayout, validateAvatar } from '../shared/avatar.js';
import { drawAvatarArt, AVATAR_COLORS, SOLE_PADDING } from '../src/avatar-art.js';
import { unzipSync } from 'three/addons/libs/fflate.module.js';

const avatar = () => JSON.parse(readFileSync(new URL('../public/templates/avatar-actions.json', import.meta.url), 'utf8'));

const templateFile = name => fileURLToPath(new URL(`../public/templates/${name}`, import.meta.url));
test('the shared template, downloadable kit and generated art match',()=>{
  const files=unzipSync(readFileSync('docs/creator-kit/OurWorld-Creator-Kit-v1.zip'));
  const templates=['action-wave.png','avatar-actions-128.png','avatar-actions.json','avatar-actions.png'];
  assert.deepEqual(Object.keys(files).filter(k=>k.startsWith('public/templates/')).sort(),templates.map(n=>'public/templates/'+n));
  for(const name of templates){
    const bytes=Buffer.from(files['public/templates/'+name]);
    if(name.endsWith('.json'))assert.deepEqual(JSON.parse(bytes),avatar());
    else assert.deepEqual(bytes,readFileSync(templateFile(name)));
  }
  assert.equal(Buffer.from(files['AVATAR.md']).toString().replaceAll('\r\n','\n'),readFileSync('docs/creator-kit/AVATAR.md','utf8').replaceAll('\r\n','\n'));
  const pack=avatar();
  assert.deepEqual(validateAvatar({...pack,script:'ignored'}).value,pack);
  assert.deepEqual(pack.actions,DEFAULT_ACTIONS);
  const png=readFileSync(templateFile('avatar-actions.png'));
  assert.deepEqual(Buffer.from(pack.sprite.slice(22),'base64'),png);
  const data=Buffer.alloc(768*1216*4);
  drawAvatarArt({width:768,height:1216,data});
  // The generator uses one IDAT and unfiltered scanlines.
  for(const [image,start,height] of [[png,0,1216],[readFileSync(templateFile('action-wave.png')),1024,64]]){
    assert.equal(image.readUInt32BE(16),768);
    assert.equal(image.readUInt32BE(20),height);
    const pixels=inflateSync(image.subarray(41,41+image.readUInt32BE(33)));
    const line=768*4;
    for(let y=0;y<height;y++){
      const pos=y*(line+1);
      assert.equal(pixels[pos],0);
      assert.deepEqual(pixels.subarray(pos+1,pos+1+line),data.subarray((start+y)*line,(start+y+1)*line));
    }
  }
});

test('six built-ins have populated 64px frames, clear edges and a shared sole',()=>{
  for(const style of AVATAR_COLORS.keys()){
    const data=Buffer.alloc(768*1216*4);
    drawAvatarArt({width:768,height:1216,data},style);
    for(let row=0;row<19;row++)for(let col=0;col<12;col++){
      let sole=-1;
      for(let y=0;y<64;y++)for(let x=0;x<64;x++){
        if(!data[((row*64+y)*768+col*64+x)*4+3])continue;
        assert.ok(x>0&&x<63&&y>0&&y<63);
        sole=y;
      }
      if(col>=(row<8?12:row<16?4:7)){assert.equal(sole,-1);continue;}
      assert.ok(sole>0);
      if(row<16)assert.equal(sole,63-SOLE_PADDING);
    }
  }
});

for(const size of [64,128])test('packaging a '+size+'px sprite preserves the PNG and assigns default actions',()=>{
  const dir=mkdtempSync(join(tmpdir(),'ourworld-avatar-'));
  const output=join(dir,'avatar.json');
  try{
    const file=templateFile(size===64?'avatar-actions.png':'avatar-actions-128.png');
    const run=spawnSync(process.execPath,['scripts/avatar.mjs',file,output,'旅人'],{encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    const sprite='data:image/png;base64,'+readFileSync(file).toString('base64');
    const layout=avatarLayout(12*size,19*size);
    for(const action of layout.actions)action.frames=7;
    assert.deepEqual(JSON.parse(readFileSync(output,'utf8')),{...layout,name:'旅人',sprite});
  } finally {
    try { unlinkSync(output); } catch {}
    rmdirSync(dir);
  }
});

test('avatar grid, metadata, base64 and file budgets are enforced', () => {
  for (const mutation of [a => a.frameWidth = 32, a => a.rows = 8, a => a.columns = 4, a => a.name = '', a => a.version = 2, a => a.version = '2', a => a.sprite = 'https://example.com/image.png', a => a.sprite = 'data:image/png;base64,%%%=', a => a.sprite = 'data:image/png;base64,' + 'A'.repeat(400000), a => a.extra = 'x'.repeat(LIMITS.avatarPackageBytes)]) {
    const a = avatar(); mutation(a); assert.equal(validateAvatar(a).ok, false);
  }
});
test('PNG corruption, forged dimensions, truncated and trailing data are rejected', () => {
  for (const mutation of [b => { b[16] = 1; return b; }, b => {b[44] ^= 255; return b;}, b => b.subarray(0,50), b => Buffer.concat([b,Buffer.from('junk')])]) {
    const a = avatar(); a.sprite = 'data:image/png;base64,' + mutation(Buffer.from(a.sprite.slice(22),'base64')).toString('base64'); assert.equal(validateAvatar(a).ok, false);
  }
});
test('null and malformed roots fail without throwing', () => {
  for (const value of [null, undefined, [], 'hello', 5, {}]) { assert.equal(validateAvatar(value).ok, false); }
});
