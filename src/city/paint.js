import { t } from '../i18n.js';
import { PAPER, validPixels } from '../../shared/painting.js';
import './paint.css';
import { button, confirmChange, el, icon } from './hud.js';
import { renderArt, editor, surface } from './pixel-editor.js';
import { createTable } from './paint-table.js';
import { downloadFile, readStored } from '../browser.js';

const ALBUM = 'ow-album-v1', DRAFT = 'ow-draft-v1';
const titles = { free: t('涂鸦'), album: t('我的画册') };

function download(art) {
  const canvas = document.createElement('canvas');
  renderArt(canvas, art.pixels);
  downloadFile(art.title+'.png',canvas.toDataURL('image/png'));
}

function album() {
  const all = readStored(ALBUM);
  return Array.isArray(all) ? all.filter(a => typeof a?.title === 'string' && validPixels(a.pixels)) : [];
}

export function createPainter({ open, toast, hang, hold, ...match }) {
  let root;
  const table = createTable({...match,open,toast,save});
  const get = selector => root.querySelector(selector);
  function store(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      toast(t('浏览器存储空间不足，请先导出 PNG'));
      return false;
    }
  }
  function save(art) {
    if (art.pixels === PAPER) return toast(t('先画上几笔吧'));
    const items = album();
    if (items.some(a => a.title === art.title && a.pixels === art.pixels)) {
      return toast(t('画册里已经有这幅画了'));
    }
    if (store(ALBUM, [art, ...items])) toast(t('《{title}》已存入本机画册',{title:art.title}));
  }
  function free(initial) {
    const draft = initial || readStored(DRAFT);
    const art = {title: '', pixels: PAPER};
    if (validPixels(draft?.pixels)) {
      art.pixels = draft.pixels;
      art.title = String(draft.title || '').slice(0, 24);
    }
    root.innerHTML = `<div class="ink-layout">${surface}
      <div class="ink-side ink-doodle">
        <div class="ink-row"><b>32 × 32</b><button data-album>${icon('album')}${t('我的画册')}</button></div>
        <div class="ink-tools"></div>
        <input aria-label="${t('作品名称')}" maxlength="24" placeholder="${t('给画起个名字')}">
        <div class="ink-row ink-toolset"><button data-export>${t('导出 PNG')}</button><button data-save class="ink-primary">${t('保存到画册')}</button></div>
        <small>${t('草稿和画册保存在当前浏览器。可从画册选画布置地图。')}</small>
      </div></div>`;
    const currentArt = () => ({...art, title: art.title.trim() || t('无题')});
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
    root.innerHTML = `<div class="ink-row"><small>${t('画册保存在当前浏览器。举画后，同房玩家可在 15 秒内点开欣赏。')}</small><button data-free class="ink-primary">${icon('brush')}${t('涂鸦')}</button></div><div class="ink-album"></div>`;
    get('[data-free]').onclick = () => show('free');
    const items = album();
    if (!items.length) {
      root.insertAdjacentHTML('beforeend', `<div class="ink-empty">${icon('album')}<b>${t('还没有作品')}</b><p>${t('自由涂鸦或参加你画我猜，留下第一幅画。')}</p></div>`);
      return;
    }
    const list=get('.ink-album');
    const checks=new Map();
    const selected=new Set();
    const controls=el('div',null,'ink-row ink-selection');
    const all=button('',()=>{
      const on=selected.size!==items.length;
      for(const [item,check] of checks){
        check.checked=on;
        if(on)selected.add(item);else selected.delete(item);
      }
      update();
    });
    const remove=button('',()=>discard([...selected]),'ink-delete');
    remove.dataset.deleteSelected='';
    function update(){
      all.textContent=selected.size===items.length?t('取消全选'):t('全选');
      remove.disabled=!selected.size;
      remove.textContent=t('删除所选（{count}）',{count:selected.size});
    }
    async function discard(arts){
      if(!arts.length)return;
      const message=arts.length===1?t('从本机画册删除《{title}》？删除后无法恢复。',{title:arts[0].title}):
        t('从本机画册删除选中的 {count} 幅画？删除后无法恢复。',{count:arts.length});
      if(!await confirmChange(message,t('确认删除'))||!list.isConnected)return;
      // A second tab may have added artwork while the prompt was open.
      const key=art=>JSON.stringify([art.title,art.pixels]);
      const keys=new Set(arts.map(key));
      const remaining=album().filter(art=>!keys.delete(key(art)));
      if(!store(ALBUM,remaining))return;
      gallery();
      toast(t('已从画册删除 {count} 幅画',{count:arts.length-keys.size}));
    }
    controls.append(all,remove);
    list.before(controls);
    update();
    for (const item of items) {
      const cell = document.createElement('article');
      cell.innerHTML = `<label><canvas></canvas><span><input type="checkbox"><b></b></span></label>
        <button data-delete class="ink-delete">${t('删除')}</button>
        <div class="ink-row"><button data-edit>${t('续画')}</button><button data-png>PNG</button><button data-hang>${t('挂画')}</button><button data-hold class="ink-primary">${t('举画')}</button></div>`;
      renderArt(cell.querySelector('canvas'), item.pixels);
      cell.querySelector('b').textContent = item.title;
      cell.querySelector('[data-delete]').onclick=()=>discard([item]);
      const check=cell.querySelector('input');
      checks.set(item,check);
      check.onchange=()=>{
        if(check.checked)selected.add(item);else selected.delete(item);
        update();
      };
      cell.querySelector('[data-edit]').onclick = async () => {
        const draft = readStored(DRAFT);
        if (draft?.pixels && draft.pixels !== PAPER && draft.pixels !== item.pixels &&
          !items.some(a => a.pixels === draft.pixels) &&
          !await confirmChange(t('要用这幅画替换尚未保存的草稿吗？'),t('替换草稿'))) return;
        show('free', item);
      };
      cell.querySelector('[data-png]').onclick = () => download(item);
      cell.querySelector('[data-hang]').onclick = () => hang({title:item.title, pixels:item.pixels});
      cell.querySelector('[data-hold]').onclick = () => hold({title:item.title, pixels:item.pixels});
      list.append(cell);
    }
  }

  function show(mode, initial) {
    const body = open(titles[mode],mode==='free'?'brush':mode);
    root = document.createElement('div');
    root.className = 'ink-studio';
    body.append(root);
    if (mode === 'free') free(initial);
    else gallery();
  }
  return {show, ...table};
}
