import { BOARD_LABEL } from '../../shared/owmap.js';
import { PAPER, validPixels } from '../../shared/painting.js';
import './paint.css';
import { confirmChange, icon } from './hud.js';
import { renderArt, editor, surface } from './pixel-editor.js';
import { createTable } from './paint-table.js';
export { renderArt } from './pixel-editor.js';

const ALBUM = 'ow-album-v1', DRAFT = 'ow-draft-v1';
const titles = { free: '涂鸦', album: '我的画册', game: BOARD_LABEL };

function download(art) {
  const canvas = document.createElement('canvas');
  renderArt(canvas, art.pixels);
  const link = document.createElement('a');
  link.download = art.title + '.png';
  link.href = canvas.toDataURL('image/png');
  link.click();
}

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function album() {
  const all = read(ALBUM);
  return Array.isArray(all) ? all.filter(a => typeof a?.title === 'string' && validPixels(a.pixels)) : [];
}

export function createPainter({ open, send, toast, hang, hold, board, roomPanel }) {
  let root;
  const table = createTable({roomPanel,send,toast,board,save,free:() => show('free')});
  const get = selector => root.querySelector(selector);
  function store(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      toast('浏览器存储空间不足，请先导出 PNG');
      return false;
    }
  }
  function save(art, auto = false) {
    if (art.pixels === PAPER) return toast('先画上几笔吧');
    const items = album();
    if (items.some(a => a.title === art.title && a.pixels === art.pixels)) {
      if (!auto) toast('画册里已经有这幅画了');
      return;
    }
    if (store(ALBUM, [art, ...items])) toast('《' + art.title + '》已存入本机画册');
  }
  function free(initial) {
    const draft = initial || read(DRAFT);
    const art = {title: '', pixels: PAPER};
    if (validPixels(draft?.pixels)) {
      art.pixels = draft.pixels;
      art.title = String(draft.title || '').slice(0, 24);
    }
    root.innerHTML = `<div class="ink-layout">${surface}
      <div class="ink-side">
        <div class="ink-row"><b>32 × 32</b><button data-album>${icon('album')}我的画册</button></div>
        <div class="ink-tools"></div>
        <input aria-label="作品名称" maxlength="24" placeholder="给画起个名字">
        <div class="ink-row ink-toolset"><button data-export>导出 PNG</button><button data-save class="ink-primary">保存到画册</button></div>
        <small>草稿和画册保存在当前浏览器。可从画册选画布置地图。</small>
      </div></div>`;
    const currentArt = () => ({...art, title: art.title.trim() || '无题'});
    const persist = () => store(DRAFT, art);
    get('input').value = art.title;
    get('input').oninput = e => { art.title = e.target.value; persist(); };
    get('[data-save]').onclick = () => save(currentArt());
    get('[data-export]').onclick = () => download(currentArt());
    get('[data-album]').onclick = () => show('album');
    editor(root, art.pixels, pixels => { art.pixels = pixels; }, persist);
    if (initial) persist();
  }
  function gallery() {
    root.innerHTML = `<div class="ink-row"><small>画册保存在当前浏览器。举画后，同房玩家可在 15 秒内点开欣赏。</small><button data-free class="ink-primary">${icon('brush')}涂鸦</button></div><div class="ink-album"></div>`;
    get('[data-free]').onclick = () => show('free');
    const items = album();
    if (!items.length) {
      root.insertAdjacentHTML('beforeend', `<div class="ink-empty">${icon('album')}<b>还没有作品</b><p>自由涂鸦或参加你画我猜，留下第一幅画。</p></div>`);
    }
    for (const item of items) {
      const cell = document.createElement('article');
      cell.innerHTML = `<canvas></canvas><b></b><div class="ink-row"><button data-edit>续画</button><button data-png>PNG</button><button data-hang>挂画</button><button data-hold class="ink-primary">举画</button></div>`;
      renderArt(cell.querySelector('canvas'), item.pixels);
      cell.querySelector('b').textContent = item.title;
      cell.querySelector('[data-edit]').onclick = async () => {
        const draft = read(DRAFT);
        if (draft?.pixels && draft.pixels !== PAPER && draft.pixels !== item.pixels &&
          !items.some(a => a.pixels === draft.pixels) &&
          !await confirmChange('要用这幅画替换尚未保存的草稿吗？','替换草稿')) return;
        show('free', item);
      };
      cell.querySelector('[data-png]').onclick = () => download(item);
      cell.querySelector('[data-hang]').onclick = () => hang({title:item.title, pixels:item.pixels});
      cell.querySelector('[data-hold]').onclick = () => hold({title:item.title, pixels:item.pixels});
      get('.ink-album').append(cell);
    }
  }

  function show(mode, initial) {
    const body = open(titles[mode],mode==='free'?'brush':mode);
    root = document.createElement('div');
    root.className = 'ink-studio';
    body.append(root);
    if (mode === 'game') table.mount(root);
    else if (mode === 'free') free(initial);
    else gallery();
  }
  return {show, receive:table.receive, reset:table.reset, dismiss:table.dismiss};
}
