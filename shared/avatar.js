import { pngChunks } from './png.js';

/** The same limits and validation run on the client and authoritative server. */
export const LIMITS = Object.freeze({
  avatarBytes: 256 * 1024, avatarPackageBytes: 360 * 1024,
  frameWidth: 32, frameHeight: 32, columns: 7, rows: 10,
  spriteWidth: 224, spriteHeight: 320,
});
const defaultAction = name => Object.freeze({name, frames:7, fps:7, loops:2});
export const DEFAULT_ACTIONS = Object.freeze(['招手','开心','爱心'].map(defaultAction));
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const validText = (v, max = 48) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const serializedBytes = (v) => { try { return new TextEncoder().encode(JSON.stringify(v)).length; } catch { return Infinity; } };
const result = (errors, value) => ({ ok: errors.length === 0, errors, value: errors.length ? undefined : value });

function decodeBase64(value) {
  // Browser atob and Node's atob have identical semantics after the strict syntax check.
  if (!value || value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error('invalid base64');
  const raw = atob(value);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

const avatarLayouts = [
  Object.freeze({ version: 1, frameWidth: 32, frameHeight: 32, columns: 3, rows: 4 }),
  Object.freeze({ version: 2, frameWidth: LIMITS.frameWidth, frameHeight: LIMITS.frameHeight, columns: LIMITS.columns, rows: LIMITS.rows }),
];
// Raw PNG imports have no names or playback metadata. Attach those defaults
// here so JSON packs must still supply an explicit description for every row.
for (const size of [32,56]) {
  for (let count = size === 32 ? 1 : 0; count <= 8; count++) {
    avatarLayouts.push(Object.freeze({
      version:3, frameWidth:size, frameHeight:size, columns:LIMITS.columns, rows:LIMITS.rows+count,
      actions:Object.freeze(Array.from({length:count},(_,i)=>defaultAction('动作'+(i+1)))),
    }));
  }
}

/** Detect a raw PNG's layout. JSON packs must also declare the matching version. */
export function avatarLayout(width, height) {
  return avatarLayouts.find(a => width === a.frameWidth * a.columns && height === a.frameHeight * a.rows) ?? null;
}

/** Inspect PNG structure, dimensions and chunk CRCs before a browser decodes it. */
function inspectPng(bytes, layout) {
  let hasData = false;
  try {
    for (const {type,view} of pngChunks(bytes,'角色')) {
      if (type === 'IHDR') {
        if (avatarLayout(view.getUint32(16), view.getUint32(20)) !== layout) return false;
        if (bytes[24] !== 8 || bytes[25] !== 6 || bytes[26] || bytes[27] || bytes[28]) return false;
      }
      if (type === 'IDAT') hasData = true;
    }
    return hasData;
  } catch {
    return false;
  }
}

export function validateAvatar(data) {
  const errors = [];
  if (!isObject(data)) return result(['角色包必须是 JSON 对象。']);
  if (serializedBytes(data) > LIMITS.avatarPackageBytes) errors.push('角色包不能超过 360 KiB。');
  const layout = avatarLayouts.find(a => data.version === a.version &&
    (a.version !== 3 || (a.frameWidth === data.frameWidth && a.rows === data.rows)));
  if (!layout) return result(['角色包须为 v1、v2 或 v3。v3 须为 7 列，32 像素帧 11–18 行，或 56 像素帧 10–18 行。']);
  if (!validText(data.name, 24)) errors.push('角色名称须为 1–24 个字符。');
  for (const key of ['frameWidth', 'frameHeight', 'columns', 'rows']) if (data[key] !== layout[key]) errors.push(`角色 v${layout.version} 的 ${key} 必须为 ${layout[key]}。`);
  const value = { ...layout, name: typeof data.name === 'string' ? data.name.trim() : '', sprite: data.sprite };
  if (layout.version === 3) {
    const count = layout.rows - LIMITS.rows;
    const actions = count === 0 && data.actions === undefined ? [] : data.actions;
    if (!Array.isArray(actions) || actions.length !== count) return result(['actions 必须与第 11 行起的动作行一一对应。']);
    value.actions = [];
    for (const action of actions) {
      const integer = (n,max) => Number.isInteger(n) && n >= 1 && n <= max;
      if (!isObject(action) || Object.keys(action).some(k=>!['name','frames','fps','loops'].includes(k)) ||
          !validText(action.name,12) || !integer(action.frames,7) || !integer(action.fps,16) || !integer(action.loops,4)) {
        return result(['动作须包含 1–12 字的 name，以及整数 frames（1–7）、fps（1–16）、loops（1–4）。']);
      }
      const {name,frames,fps,loops} = action;
      if (frames*loops > 10*fps) return result(['单个动作的总时长不能超过 10 秒。']);
      value.actions.push({name:name.trim(),frames,fps,loops});
    }
  }
  if (typeof data.sprite !== 'string' || !data.sprite.startsWith('data:image/png;base64,')) errors.push('sprite 必须是内嵌 PNG 的 base64 data URL。');
  else {
    const base64 = data.sprite.slice(22);
    if (base64.length > Math.ceil(LIMITS.avatarBytes / 3) * 4) errors.push('角色 PNG 不能超过 256 KiB。');
    else try {
      const bytes = decodeBase64(base64);
      if (bytes.length > LIMITS.avatarBytes) errors.push('角色 PNG 不能超过 256 KiB。');
      else if (!inspectPng(bytes, layout)) errors.push(`角色 v${layout.version} 的 PNG 必须是有效的 ${layout.columns * layout.frameWidth}×${layout.rows * layout.frameHeight}、8-bit RGBA、非交错静态图像。`);
    } catch { errors.push('PNG base64 数据无效。'); }
  }
  return result(errors,value);
}
