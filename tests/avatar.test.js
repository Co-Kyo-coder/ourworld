import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { LIMITS, avatarLayout, validateAvatar } from '../shared/avatar.js';
import { drawAvatarArt } from '../src/avatars.js';

const avatar = () => JSON.parse(readFileSync(new URL('../public/templates/avatar-template.json', import.meta.url), 'utf8'));

const templateFile = name => fileURLToPath(new URL(`../public/templates/${name}`, import.meta.url));
const legacyAvatar = () => ({
  version: 1, name: '小镇旅人', frameWidth: 32, frameHeight: 32, columns: 3, rows: 4,
  sprite: 'data:image/png;base64,' + readFileSync(templateFile('avatar-v1.png')).toString('base64'),
});

test('PNG detection and metadata distinguish full v2 atlases from legacy v1', () => {
  assert.deepEqual(avatarLayout(224, 320), { version: 2, frameWidth: 32, frameHeight: 32, columns: 7, rows: 10 });
  assert.deepEqual(avatarLayout(96, 128), { version: 1, frameWidth: 32, frameHeight: 32, columns: 3, rows: 4 });
  assert.equal(avatarLayout(320, 224), null);
  assert.equal(avatarLayout(96, 320), null);
  const current = avatar(), legacy = legacyAvatar();
  for (const pack of [current, legacy]) {
    assert.deepEqual(validateAvatar({ ...pack, script: 'extra' }).value, pack);
    assert.equal(validateAvatar({ ...pack, version: 3 - pack.version }).ok, false);
  }
  assert.equal(validateAvatar({ ...current, sprite: legacy.sprite }).ok, false);
  assert.equal(validateAvatar({ ...legacy, sprite: current.sprite }).ok, false);
  assert.deepEqual(Buffer.from(current.sprite.slice(22), 'base64'), readFileSync(templateFile('avatar-sprite.png')));
});
test('PNG packaging command round-trips v1 and v2 without changing artwork', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ourworld-avatar-'));
  const output = join(dir, 'avatar.json');
  try {
    for (const [file, pack] of [['avatar-sprite.png', avatar()], ['avatar-v1.png', legacyAvatar()]]) {
      const run = spawnSync(process.execPath, [templateFile('pack-avatar.mjs'), templateFile(file), output, '小镇旅人'], { encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), pack);
    }
  } finally {
    try { unlinkSync(output); } catch { /* output may not exist when process failed */ }
    rmdirSync(dir);
  }
});
test('standalone pixel source reproduces the runtime hero and every pose used by v2', () => {
  // The template encoder emits a single IDAT and unfiltered scanlines. Compare
  // those instead of compressed bytes, which may differ between zlib versions.
  const scanlines = png => inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  const expected = scanlines(readFileSync(templateFile('avatar-sprite.png')));
  const { spriteWidth: width, spriteHeight: height } = LIMITS;
  const data = Buffer.alloc(width * height * 4);
  drawAvatarArt({ width, height, data });
  const line = width * 4;
  assert.equal(expected.length, (line + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (line + 1);
    assert.equal(expected[start], 0);
    assert.deepEqual(expected.subarray(start + 1, start + 1 + line), data.subarray(y * line, (y + 1) * line));
  }
  for (let row = 0; row < 10; row++) for (let col = 0; col < 7; col++) {
    let sole = -1;
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      if (data[(row * 32 + y) * line + (col * 32 + x) * 4 + 3]) sole = y;
    }
    assert.equal(sole, row >= 8 && col >= 1 && col <= 4 ? -1 : 29);
  }
  const dir = mkdtempSync(join(tmpdir(), 'ourworld-source-'));
  const script = readFileSync(templateFile('avatar-source.mjs'));
  const outputPng = join(dir, 'my-avatar.png'), outputJson = join(dir, 'my-avatar.json');
  try {
    const run = spawnSync(process.execPath, ['--input-type=module'], { cwd: dir, input: script, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const pack = JSON.parse(readFileSync(outputJson, 'utf8'));
    assert.equal(validateAvatar(pack).ok, true);
    assert.deepEqual(Buffer.from(pack.sprite.slice(22), 'base64'), readFileSync(outputPng));
    assert.deepEqual(scanlines(readFileSync(outputPng)), expected);
  } finally {
    for (const file of [outputPng, outputJson]) try { unlinkSync(file); } catch { /* run failed */ }
    rmdirSync(dir);
  }
});
test('avatar grid, metadata, base64 and file budgets are enforced', () => {
  for (const mutation of [a => a.frameWidth = 64, a => a.rows = 8, a => a.columns = 4, a => a.name = '', a => a.version = 3, a => a.version = '2', a => a.sprite = 'https://example.com/image.png', a => a.sprite = 'data:image/png;base64,%%%=', a => a.sprite = 'data:image/png;base64,' + 'A'.repeat(400000), a => a.extra = 'x'.repeat(LIMITS.avatarPackageBytes)]) {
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
