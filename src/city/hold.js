import { renderArt } from './paint.js';

// Follow the existing nameplate's projection in both 3D and flat maps.
// Roster refreshes can replace the whole label while the event is active.
export function createHold({scene, open, close, send, toast}) {
  const active = new Map();
  function remove(id) {
    const item = active.get(id);
    if (!item) return;
    clearTimeout(item.timeout);
    item.button.remove();
    active.delete(id);
  }
  function attach(id) {
    const {button, art} = active.get(id);
    const player = scene.players.get(id);
    if (!player?.label) return;
    button.title = '欣赏' + player.name + '举起的《' + art.title + '》';
    button.setAttribute('aria-label', button.title);
    if (button.parentNode !== player.label) player.label.append(button);
  }
  function refresh() {
    for (const id of active.keys()) {
      if (scene.players.has(id)) attach(id);
      else remove(id);
    }
  }
  function receive({id, art, remaining}) {
    remove(id);
    if (!(remaining > 0)) return;
    const button = document.createElement('button');
    button.className = 'held-art';
    const thumbnail = document.createElement('canvas');
    renderArt(thumbnail, art.pixels);
    button.append(thumbnail);
    button.onclick = () => {
      const player = scene.players.get(id);
      if (!player) return;
      const body = open(art.title);
      const full = document.createElement('canvas');
      full.className = 'artwork';
      renderArt(full, art.pixels);
      const caption = document.createElement('p');
      caption.textContent = player.name + ' 举起的作品　·　32 × 32 像素';
      body.append(full, caption);
    };
    active.set(id, {art, button, timeout: setTimeout(() => remove(id), remaining)});
    attach(id);
    if (id === scene.self) toast('已举起《' + art.title + '》，同房玩家可点击欣赏');
  }
  function show(art) {
    if (!send({type:'hold', art})) return toast('回到在线房间后即可举画');
    close();
  }
  function reset() {
    for (const id of active.keys()) remove(id);
  }
  return {show, receive, refresh, reset};
}
