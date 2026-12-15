import { SIDE, PAPER, PALETTE, validPixels } from '../../shared/painting.js';

const colorNames = ['纸白','墨黑','烟灰','褐色','朱红','橘色','金黄','浅杏','松绿','草绿','嫩绿','青色','靛蓝','天蓝','紫色','粉色'];
export function renderArt(canvas, pixels) {
  if (canvas.width !== SIDE || canvas.height !== SIDE) canvas.width = canvas.height = SIDE;
  const ctx = canvas.getContext('2d');
  if (!validPixels(pixels)) return ctx.clearRect(0, 0, SIDE, SIDE);
  for (let i = 0; i < pixels.length; i++) {
    ctx.fillStyle = PALETTE[parseInt(pixels[i], 16)];
    ctx.fillRect(i % SIDE, Math.floor(i / SIDE), 1, 1);
  }
}

function flood(grid, index, color) {
  const previous = grid[index];
  if (previous === color) return;
  const queue = [index];
  while (queue.length) {
    const i = queue.pop();
    if (grid[i] !== previous) continue;
    grid[i] = color;
    if (i % SIDE) queue.push(i - 1);
    if ((i + 1) % SIDE) queue.push(i + 1);
    queue.push(i - SIDE, i + SIDE);
  }
}

// The same editor handles private drafts and the online artist's turn.
export function editor(root, initial, onChange, onCommit) {
  const canvas = root.querySelector('canvas');
  const tools = root.querySelector('.ink-tools');
  tools.innerHTML = `
    <div class="ink-palette" aria-label="调色板"></div>
    <div class="ink-row ink-toolset">
      <button data-tool="pen">画笔</button><button data-tool="fill">填色</button><button data-tool="erase">橡皮</button>
    </div>
    <div class="ink-row ink-toolset">
      <button data-op="undo">撤销</button><button data-op="redo">重做</button>
      <button data-op="clear">清空</button><button data-op="grid">网格</button>
    </div>`;
  const grid = [...initial], history = [], future = [];
  let color = '1', tool = 'pen', stroke;
  const palette = tools.querySelector('.ink-palette');
  PALETTE.forEach((hex, i) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.title = colorNames[i];
    item.setAttribute('aria-label', item.title);
    item.style.setProperty('--swatch', hex);
    item.onclick = () => {
      color = i.toString(16);
      if (tool === 'erase') tool = 'pen';
      controls();
    };
    palette.append(item);
  });
  const op = name => tools.querySelector('[data-op="' + name + '"]');
  function controls() {
    [...palette.children].forEach((b,i) => b.setAttribute('aria-pressed', i.toString(16) === color && tool !== 'erase'));
    tools.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === tool));
    op('grid').setAttribute('aria-pressed', canvas.parentElement.classList.contains('gridded'));
    op('undo').disabled = !history.length;
    op('redo').disabled = !future.length;
    op('clear').disabled = grid.join('') === PAPER;
  }
  function change() {
    const pixels = grid.join('');
    renderArt(canvas, pixels);
    onChange(pixels);
  }
  function commit(before) {
    const pixels = grid.join('');
    if (before === pixels) return;
    history.push(before);
    if (history.length > 80) history.shift();
    future.length = 0;
    controls();
    onCommit(pixels);
  }
  function restore(from, to) {
    if (!from.length || stroke) return;
    to.push(grid.join(''));
    grid.splice(0, grid.length, ...from.pop());
    change();
    controls();
    onCommit(grid.join(''));
  }
  function point(e) {
    const r = canvas.getBoundingClientRect();
    const clamp = v => Math.max(0, Math.min(SIDE - 1, Math.floor(v * SIDE)));
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  }
  canvas.oncontextmenu = e => e.preventDefault();
  canvas.onpointerdown = e => {
    if (stroke || !e.isPrimary || ![0, 2].includes(e.button)) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = point(e), before = grid.join('');
    const ink = tool === 'erase' || e.button === 2 ? '0' : color;
    if (tool === 'fill') {
      flood(grid, y * SIDE + x, ink);
      change();
      commit(before);
      return;
    }
    stroke = {x, y, ink, before, id: e.pointerId};
    grid[y * SIDE + x] = ink;
    change();
  };
  canvas.onpointermove = e => {
    if (stroke?.id !== e.pointerId) return;
    const [x, y] = point(e), dx = x - stroke.x, dy = y - stroke.y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    if (!steps) return;
    for (let i = 1; i <= steps; i++) {
      const px = stroke.x + Math.round(dx * i / steps);
      const py = stroke.y + Math.round(dy * i / steps);
      grid[py * SIDE + px] = stroke.ink;
    }
    stroke.x = x;
    stroke.y = y;
    change();
  };
  canvas.onlostpointercapture = e => {
    if (stroke?.id !== e.pointerId) return;
    commit(stroke.before);
    stroke = null;
  };
  canvas.classList.add('ink-drawing');
  tools.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => { tool = b.dataset.tool; controls(); });
  op('grid').onclick = () => { canvas.parentElement.classList.toggle('gridded'); controls(); };
  op('undo').onclick = () => restore(history, future);
  op('redo').onclick = () => restore(future, history);
  op('clear').onclick = () => {
    const before = grid.join('');
    grid.fill('0');
    change();
    commit(before);
  };
  controls();
  renderArt(canvas, initial);
}

export const surface = '<div class="ink-paper"><canvas aria-label="32 × 32 像素画布"></canvas></div>';
