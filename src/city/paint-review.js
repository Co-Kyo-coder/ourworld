import { el, button } from './hud.js';
import { renderArt } from './pixel-editor.js';
import { PAPER } from '../../shared/painting.js';

// Browsing is local so a slow reader never holds up the rest of the room.
export function review(root,state,action,bookIndex) {
  const {books,self,seats,voted,totals} = state;
  const seated = seats.some(s => s.id === self);
  const host = seats[0]?.id === self;
  const book = books[bookIndex];
  root.innerHTML = `
    <div class="ink-row"><b class="ink-caption">接龙回放</b><time></time></div>
    <div class="ink-row ink-booknav">
      <button data-prev>上一条</button><strong></strong><button data-next>下一条</button>
    </div>
    <div class="ink-chain"></div>
    <div class="ink-row ink-votes"></div>
    <div class="ink-row"><button data-seat></button><small>倒计时结束后回到画桌</small></div>`;
  const get = selector => root.querySelector(selector);
  get('strong').textContent = (bookIndex+1)+' / '+books.length+' · '+book.name+' 的「'+book.word+'」';
  const chain = get('.ink-chain');
  book.entries.forEach(({name,pixels,text},index) => {
    const item = el('article');
    item.append(el('small', (index+1)+' · '+name));
    if (pixels && pixels !== PAPER) {
      const canvas = el('canvas');
      canvas.setAttribute('aria-label',name+' 的画');
      renderArt(canvas,pixels);
      item.append(canvas);
    } else item.append(el('b', text || '未作画'));
    chain.append(item);
  });
  for (const [same,label,amount] of [[true,'没跑偏',totals[bookIndex].same],[false,'跑偏了',totals[bookIndex].changed]]) {
    const b = button(label+' · '+amount,()=>action('vote',{index:bookIndex,same}));
    b.setAttribute('aria-pressed',String(voted[bookIndex] === same));
    b.disabled = !seated || voted[bookIndex] != null;
    get('.ink-votes').append(b);
  }
  const exit = get('[data-seat]');
  exit.textContent = seated ? '离开画桌' : '围观中';
  exit.disabled = !seated;
  exit.onclick = () => action('leave');
  if (host) exit.parentElement.append(button('回到候场',()=>action('again'),'ink-primary'));
}
