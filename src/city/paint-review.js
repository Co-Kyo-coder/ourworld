import { t } from '../i18n.js';
import { el, button } from './hud.js';
import { renderArt } from './pixel-editor.js';
import { PAPER } from '../../shared/painting.js';

// Browsing is local so a slow reader never holds up the rest of the room.
export function review(root,state,action,bookIndex,save) {
  const {books,self,seats,voted,totals} = state;
  const seated = seats.some(s => s.id === self);
  const book = books[bookIndex];
  root.innerHTML = `
    <div class="ink-row"><b class="ink-caption">${t('接龙回放')}</b><time></time></div>
    <div class="ink-row ink-booknav">
      <button data-prev>${t('上一条')}</button><strong></strong><button data-next>${t('下一条')}</button>
    </div>
    <div class="ink-chain"></div>
    <div class="ink-row ink-votes"></div>
    <div class="ink-row"><small>${t('倒计时结束后回到画桌')}</small></div>`;
  const get = selector => root.querySelector(selector);
  const word=book.word;
  get('strong').textContent = (bookIndex+1)+' / '+books.length+' · '+t('{name} 的「{word}」',{name:book.name,word});
  const chain = get('.ink-chain');
  book.entries.forEach(({name,pixels,text},index) => {
    const item = el('article');
    item.append(el('small', (index+1)+' · '+name));
    if (pixels && pixels !== PAPER) {
      const canvas = el('canvas');
      canvas.setAttribute('aria-label',t('{name} 的画',{name}));
      renderArt(canvas,pixels);
      item.append(canvas);
      if ((bookIndex+index)%books.length===state.mySeat) {
        const title=index ? book.entries[index-1].text : word;
        item.append(button(t('保存到画册'),()=>save({title,pixels})));
      }
    } else item.append(el('b', text==='未猜出'?t('未猜出'):text || t('未作画')));
    chain.append(item);
  });
  for (const [same,label,amount] of [[true,t('没跑偏'),totals[bookIndex].same],[false,t('跑偏了'),totals[bookIndex].changed]]) {
    const b = button(label+' · '+amount,()=>action('vote',{index:bookIndex,same}));
    b.setAttribute('aria-pressed',String(voted[bookIndex] === same));
    b.disabled = !seated || voted[bookIndex] != null;
    get('.ink-votes').append(b);
  }
}
