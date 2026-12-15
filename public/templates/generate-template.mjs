// Sync the downloadable templates with the runtime art and shared map.
// Run from the project with node public/templates/generate-template.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { validateAvatar } from '../../shared/avatar.js';
import { drawAvatarArt } from '../../src/avatars.js';

function encodePng(width, height, rgba) {
  function chunk(type, data) {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, 'ascii');
    data.copy(out, 8);
    let crc = 0xffffffff;
    for (const byte of out.subarray(4, data.length + 8)) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, data.length + 8);
    return out;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 6;
  const scanlines = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(scanlines, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(scanlines)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildAvatar(name = '小镇旅人', color) {
  const width = 224, height = 320;
  const rgba = Buffer.alloc(width * height * 4);
  drawAvatarArt({ width, height, data: rgba }, color);
  const png = encodePng(width, height, rgba);
  const avatar = { version: 2, name, frameWidth: 32, frameHeight: 32, columns: 7, rows: 10, sprite: `data:image/png;base64,${png.toString('base64')}` };
  return { png, avatar };
}

// Keep the editable download self-contained and free of Three.js and project imports.
function standaloneSource() {
  const source = readFileSync(new URL('../../src/avatars.js', import.meta.url), 'utf8');
  const art = source.match(/\/\/ BEGIN AVATAR ART([\s\S]+)\/\/ END AVATAR ART/)?.[1];
  if (!art) throw new Error('Drawing code not found in src/avatars.js');
  return `// OurWorld 原创角色模板，按 CC0-1.0 提供。可自由修改和再分发。
// 修改调色板或像素图案。在空文件夹运行 node avatar-source.mjs，无需安装依赖。
// 脚本会在当前文件夹生成 my-avatar.png 和 my-avatar.json，已有同名文件时会停止。
// 项目内的原始绘图代码位于 src/avatars.js。
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
${art}
${encodePng.toString()}

${buildAvatar.toString()}

// 可把 0 改为 1 至 5 以选择另一套造型。
const { png, avatar } = buildAvatar('小镇旅人', AVATAR_COLORS[0]);
writeFileSync('my-avatar.png', png, { flag: 'wx' });
writeFileSync('my-avatar.json', JSON.stringify(avatar, null, 2) + '\\n', { flag: 'wx' });
`.replaceAll('\r\n', '\n');
}

const { avatar, png } = buildAvatar();
const check = validateAvatar(avatar);
if (!check.ok) throw new Error(check.errors.join('\n'));
const save = (name, data) => writeFileSync(new URL(name, import.meta.url), data);
save('avatar-source.mjs', standaloneSource());
save('avatar-sprite.png', png);
save('avatar-template.json', JSON.stringify(avatar, null, 2) + '\n');
