import { pngChunks } from './png.js';

/** The same limits and validation run on the client and authoritative server. */
export const FRAME = 64;
export const HD_FRAME = 128;
export const COLUMNS = 12;
export const ROW_DIRECTIONS = Object.freeze(['down','left','right','up','down-left','down-right','up-left','up-right']);
export const BASE_ROWS = 2 * ROW_DIRECTIONS.length;
export const LEGACY_ROWS = 10;
const LEGACY_COLUMNS = 7;
export const MAX_ACTIONS = 8;
export const SHEET_WIDTH = COLUMNS * FRAME;
export const LIMITS = Object.freeze({avatarBytes:256 * 1024, avatarPackageBytes:360 * 1024});
const defaultAction = (name,frames=7) => ({name, frames, fps:7, loops:2});
const rates = fps => Object.fromEntries(ROW_DIRECTIONS.map(dir=>[dir,fps]));
export const defaultFps = () => ({idle:rates(4),walk:rates(10)});
export const DEFAULT_ACTIONS = Object.freeze(['招手','开心','爱心'].map(name=>Object.freeze(defaultAction(name))));
export const actionsFor = avatar => avatar?.actions ?? DEFAULT_ACTIONS;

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

const validFrame = size => size === FRAME || size === HD_FRAME;
const validRows = (rows,base) => Number.isInteger(rows) && rows >= base && rows <= base + MAX_ACTIONS;

export function avatarGrid(actions, size = FRAME, fps = defaultFps()) {
  return {version:4, frameWidth:size, frameHeight:size, columns:COLUMNS, rows:BASE_ROWS + actions.length, fps, actions};
}

function legacyGrid(actions,size) {
  return {version:3, frameWidth:size, frameHeight:size, columns:LEGACY_COLUMNS, rows:LEGACY_ROWS + actions.length, actions};
}

// Raw PNGs have no action names or timings.
export function avatarLayout(width, height, allowLegacy=false) {
  const legacy = allowLegacy && validFrame(width / LEGACY_COLUMNS);
  const columns = legacy ? LEGACY_COLUMNS : COLUMNS, base = legacy ? LEGACY_ROWS : BASE_ROWS;
  const size = width / columns, rows = height / size;
  if (!validFrame(size) || !validRows(rows,base)) return null;
  const actions = Array.from({length:rows-base}, (_,i)=>defaultAction('动作'+(i+1),columns));
  return legacy ? legacyGrid(actions,size) : avatarGrid(actions,size);
}

/** Inspect PNG structure, dimensions and chunk CRCs before a browser decodes it. */
function inspectPng(bytes, layout) {
  let hasData = false;
  try {
    for (const {type,view} of pngChunks(bytes,'角色')) {
      if (type === 'IHDR') {
        if (view.getUint32(16) !== layout.columns * layout.frameWidth || view.getUint32(20) !== layout.rows * layout.frameHeight) return false;
        if (bytes[24] !== 8 || bytes[25] !== 6 || bytes[26] || bytes[27] || bytes[28]) return false;
      }
      if (type === 'IDAT') hasData = true;
    }
    return hasData;
  } catch {
    return false;
  }
}

export function validateAvatar(data, png) {
  return checkAvatar(data,png,false);
}

// The client may decode an old file for conversion, never for gameplay.
export function validateAvatarImport(data) {
  return checkAvatar(data,undefined,data?.version===3);
}

function checkAvatar(data,png,legacy) {
  const errors = [];
  if (!isObject(data)) return result(['角色包必须是 JSON 对象。']);
  const inlineBytes = png ? 34 + Math.ceil(png.length / 3) * 4 : 0;
  if (serializedBytes(data) + inlineBytes > LIMITS.avatarPackageBytes) errors.push('角色包不能超过 360 KiB。');
  const {rows, actions = [], frameWidth:size} = data;
  const base = legacy ? LEGACY_ROWS : BASE_ROWS, columns = legacy ? LEGACY_COLUMNS : COLUMNS;
  if (data.version !== (legacy?3:4) || data.columns !== columns || !validRows(rows,base) || !validFrame(size) || data.frameHeight !== size) {
    return result(['请使用 v4 角色图（12 列、16–24 行），每帧 64 × 64 或 128 × 128 像素。']);
  }
  if (!validText(data.name, 24)) return result(['角色名称须为 1–24 个字符。']);
  if (!Array.isArray(actions) || actions.length !== rows - base) return result(['附加动作数量须与图片中的附加行数一致。']);
  const normalized = [];
  const integer = (n,max) => Number.isInteger(n) && n >= 1 && n <= max;
  const fps = defaultFps();
  if (!legacy) {
    for (const kind of ['idle','walk']) {
      const values = data.fps?.[kind];
      if (!isObject(values) || ROW_DIRECTIONS.some(dir=>!integer(values[dir],16))) {
        return result(['fps.idle 和 fps.walk 须为八个方向分别指定 1–16 的整数帧率。']);
      }
      for (const dir of ROW_DIRECTIONS) fps[kind][dir] = values[dir];
    }
  }
  for (const action of actions) {
    if (!isObject(action) || Object.keys(action).some(k=>!['name','frames','fps','loops'].includes(k)) ||
        !validText(action.name,12) || !integer(action.frames,columns) || !integer(action.fps,16) || !integer(action.loops,4)) {
      return result(['动作须包含 1–12 字的 name，以及整数 frames（1 至图片列数）、fps（1–16）、loops（1–4）。']);
    }
    const {name,frames,fps,loops} = action;
    if (frames*loops > 10*fps) return result(['单个动作的总时长不能超过 10 秒。']);
    normalized.push({name:name.trim(),frames,fps,loops});
  }
  const value = {...(legacy ? legacyGrid(normalized,size) : avatarGrid(normalized,size,fps)),name:data.name.trim()};
  if (!png) {
    if (typeof data.sprite !== 'string' || !data.sprite.startsWith('data:image/png;base64,')) return result(['sprite 必须是内嵌 PNG 的 base64 data URL。']);
    const base64 = data.sprite.slice(22);
    if (base64.length > Math.ceil(LIMITS.avatarBytes / 3) * 4) return result(['角色 PNG 不能超过 256 KiB。']);
    try { png = decodeBase64(base64); }
    catch { return result(['PNG base64 数据无效。']); }
    value.sprite=data.sprite;
  }
  if (png.length > LIMITS.avatarBytes) errors.push('角色 PNG 不能超过 256 KiB。');
  else if (!inspectPng(png,value)) errors.push(`角色 PNG 必须是有效的 ${columns * size}×${rows * size}、8-bit RGBA、非交错静态图像。`);
  return result(errors,value);
}
