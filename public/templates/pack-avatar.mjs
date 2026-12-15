// Preserve the supplied PNG exactly, including legacy 96×128 artwork.
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { avatarLayout, validateAvatar, LIMITS } from '../../shared/avatar.js';
const [input, output, name = '我的角色'] = process.argv.slice(2);
if (!input || !output) {
  console.error('Usage: node public/templates/pack-avatar.mjs input.png output.json "角色名"'); process.exit(1);
}
if (statSync(input).size > LIMITS.avatarBytes) { console.error('角色 PNG 不能超过 256 KiB。'); process.exit(1); }
const png = readFileSync(input);
const layout = png.length >= 24 && avatarLayout(png.readUInt32BE(16), png.readUInt32BE(20));
if (!layout) { console.error('请提供 7 列、10–18 行的 PNG，单帧 32 或 56 像素，也支持旧版 96×128。'); process.exit(1); }
const avatar = { ...layout, name, sprite: `data:image/png;base64,${png.toString('base64')}` };
const validation = validateAvatar(avatar);
if (!validation.ok) { console.error(validation.errors.join('\n')); process.exit(1); }
writeFileSync(output, JSON.stringify(validation.value, null, 2) + '\n');
console.log(`Saved ${output}`);
