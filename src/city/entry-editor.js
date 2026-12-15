import { BOARD_LABEL, FIXTURES, PUBLIC_TARGET, unpackMap } from '../../shared/owmap.js';
import { updateEntry } from './entry-package.js';
import { runtimeMap } from './scene.js';
import { listRooms, listMaps } from './catalog.js';
import { button, confirmChange, el, row, toast } from './hud.js';

const labels = {board:BOARD_LABEL,travel:'旅行选世界',portal:'直达指定房间'};
const looks = {easel:'画架',ferry:'船渡',helipad:'停机坪',station:'车站',gate:'传送门'};
const kindOf = p => p.kind === 'boat' ? 'travel' : p.kind;

export function exportMap(name,bytes) {
  const url = URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
  const link = el('a');
  link.href = url;
  link.download = name.replace(/[<>:"/\\|?*]/g,'_')+'.owmap';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

export function editEntries({open,token,bytes,position,apply}) {
  const {map} = unpackMap(bytes);
  const body = open('编辑入口','portal');
  const select = el('select');
  select.setAttribute('aria-label','选择入口');
  select.add(new Option('＋ 在当前位置添加入口',''));
  for (const p of map.points) {
    if (Object.hasOwn(labels,kindOf(p))) select.add(new Option(p.label+' · '+p.id,p.id));
  }
  const form = el('form',null,'entry-form');
  body.append(select,form);
  const destinations = el('datalist');
  destinations.id = 'known-rooms';
  destinations.append(new Option('匹配公开房间',PUBLIC_TARGET));
  Promise.all([listRooms(token),listMaps(token)]).then(([rooms,maps])=>{
    for (const r of rooms) destinations.append(new Option('房间 · '+r.name,r.id));
    for (const m of maps) if(m.visibility==='public')destinations.append(new Option('地图 · '+m.name,m.id));
  }).catch(()=>{}); // A destination can also be entered offline by ID.
  body.append(destinations);

  function show() {
    const old = map.points.find(p=>p.id===select.value);
    form.innerHTML = `
      <label>交互类型<select name="kind"></select></label>
      <label>物体外观<select name="fixture"></select></label>
      <label>导览名称<input name="label" maxlength="32" required></label>
      <label>入口 ID<input name="pointId" maxlength="64" required></label>
      <label class="direct">目标地图或房间 ID<input name="target" list="known-rooms" maxlength="64" placeholder="选择房间或填 ID"></label>
      <label class="direct">对方入口 ID（选填）<input name="arrival" maxlength="64" placeholder="默认出生点"></label>
      <div class="coordinates">
        <label>X<input name="x" type="number" min="0" step="any" required></label>
        <label>Y<input name="y" type="number" min="0" step="any" required></label>
        <label>互动半径<input name="radius" type="number" min="1" step="any" required></label>
      </div>
      <small>坐标是人物站立的位置。自带模型会放在站位后方。选「使用场景原物」可给已有物体加闪光。</small>`;
    const {kind,fixture,label,pointId,target,arrival,x,y,radius} = form.elements;
    for (const [id,name] of Object.entries(labels)) kind.add(new Option(name,id));
    kind.value = old ? kindOf(old) : 'board';
    kind.disabled = !!old;
    pointId.readOnly = !!old;
    let n=1;
    while (map.points.some(p=>p.id==='entry'+n)) n++;
    pointId.value = old?.id ?? 'entry'+n;
    target.value = old?.target ?? '';
    arrival.value = old?.arrival ?? '';
    x.max = map.width; y.max = map.height;
    radius.max = Math.max(map.width,map.height);
    radius.value = old?.r ?? Math.min(96,radius.max);
    const locate = p => {x.value=p.x; y.value=p.y;};
    locate(old ?? position);
    let customName;
    function changeKind() {
      const direct = kind.value==='portal';
      for (const field of form.querySelectorAll('.direct')) field.hidden = !direct;
      target.required = direct;
      fixture.replaceChildren();
      if (!old?.display) {
        for (const key of FIXTURES[kind.value]) fixture.add(new Option(looks[key],key));
      }
      fixture.add(new Option('使用场景原物',''));
      if (old) fixture.value=old.fixture??'';
      label.readOnly=kind.value==='board';
      label.value=label.readOnly ? BOARD_LABEL : customName ?? old?.label ?? (direct ? '传送门' : looks[fixture.value]);
    }
    kind.onchange=changeKind;
    label.oninput=()=>{ customName=label.value; };
    fixture.onchange=()=>{
      if (customName===undefined && !old && kind.value==='travel') label.value=looks[fixture.value]??'旅行';
    };
    changeKind();
    const controls=row();
    const addButton = (title,fn) => {
      const b=button(title,fn);
      b.type='button';
      controls.append(b);
    };
    const commit = next => {
      try {
        const result=updateEntry(bytes,old?.id,next);
        apply(result.bytes,runtimeMap(result.map));
      } catch (error) {toast(error.message);}
    };
    addButton('移到脚下',()=>locate(position));
    if (old) addButton('移除入口',async()=>{
      const warning=map.arrival===old.id?'此处是默认抵达点，移除后访客将从出生点进入。':'';
      if (await confirmChange(warning+'移除「'+old.label+'」？','确认移除')) commit(null);
    });
    const save=el('button',old?'保存修改':'放置入口','gold');
    save.type='submit';
    controls.append(save);
    form.append(controls);
    form.onsubmit=e=>{
      e.preventDefault();
      const p={...old,id:pointId.value.trim(),label:label.value.trim(),kind:kind.value,
        x:x.valueAsNumber,y:y.valueAsNumber,r:radius.valueAsNumber};
      if (old?.kind==='boat' && !fixture.value) p.kind='boat';
      if (fixture.value) p.fixture=fixture.value;
      else delete p.fixture;
      if (p.kind==='portal') {
        p.target=target.value.trim();
        if (arrival.value.trim()) p.arrival=arrival.value.trim();
        else delete p.arrival;
      }
      commit(p);
    };
  }
  select.onchange=show;
  show();
}
