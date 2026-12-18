import { t } from '../i18n.js';
import { LIMITS, validateAvatar, avatarGrid, COLUMNS, BASE_ROWS, MAX_ACTIONS, ROW_DIRECTIONS, defaultFps } from '../../shared/avatar.js';
import { scanFrames } from '../../shared/avatar-frames.js';
import { copyFrames, sheetUrl } from '../avatar-import.js';
import { sheetInfo } from '../skins.js';
import { decodeImage, downloadFile } from '../browser.js';
import { pngChunks } from '../../shared/png.js';
import { el, button, toast } from './hud.js';
import './action-editor.css';

function canvas(w,h) {
  const c=el('canvas');
  c.width=w;c.height=h;
  return c;
}

function actionStrip(sheet,frames,index) {
  const atlas=index===undefined?null:sheetInfo(sheet);
  const size=atlas?.size??sheet.height;
  const columns=atlas?.actions[index].slice(0,frames);
  const strip=canvas(size*Math.max(1,columns?.length??frames),size);
  const ctx=strip.getContext('2d');
  if(atlas)copyFrames(ctx,sheet,size,BASE_ROWS+index,columns);
  else ctx.drawImage(sheet,0,0);
  return strip;
}

export function actionFilm(sheet,{frames,fps},index) {
  const film=actionStrip(sheet,frames,index);
  frames=film.width/film.height;
  film.style.width=frames*100+'%';
  film.style.animationDuration=frames/fps+'s';
  film.style.animationTimingFunction='steps('+frames+')';
  return film;
}

async function readStrip(file,size) {
  if(file.size>LIMITS.avatarBytes)throw Error(t('动作图片不能超过 256 KiB'));
  const bytes=new Uint8Array(await file.arrayBuffer());
  let w,h;
  try {
    for(const {type,view} of pngChunks(bytes,'动作')){
      if(type==='IHDR'){w=view.getUint32(16);h=view.getUint32(20);}
    }
  } catch { throw Error(t('请上传一张静态 PNG')); }
  if(h!==size||w%size||w<size||w>size*COLUMNS)throw Error(t('请横排 1–12 帧，每帧 {size} × {size} 像素',{size}));
  let image;
  try {
    image=await decodeImage(file);
  } catch {
    throw Error(t('动作图片无法读取，请重新导出 PNG'));
  }
  const ctx=canvas(w,h).getContext('2d');
  ctx.drawImage(image,0,0);
  const [columns]=scanFrames(ctx.getImageData(0,0,w,h),size).visible;
  if(!columns.length)throw Error(t('动作图片中没有可见帧'));
  const strip=canvas(columns.length*size,size);
  copyFrames(strip.getContext('2d'),image,size,0,columns);
  return strip;
}

function download(avatar,format) {
  const source=format==='png'?avatar.sprite:new Blob([JSON.stringify(avatar)],{type:'application/json'});
  downloadFile(avatar.name+'.'+format,source);
}

export function actionEditor({base,sprite,actions=[],name,fps=defaultFps(),onChange}) {
  const {size}=sheetInfo(base);
  let rows=actions.map((action,i)=>{
    const image=actionStrip(base,COLUMNS,i);
    return {action:{...action,frames:Math.min(action.frames,image.width/size)},image};
  });
  let selected=0, replace=false;

  // Keep metadata edits cheap. Bake the image only when the row data changes.
  function pack(items) {
    const previous=sprite;
    if(!sprite||items.length!==rows.length||items.some((r,i)=>r.image!==rows[i].image||r.action.frames!==rows[i].action.frames)){
      const height=BASE_ROWS*size;
      const sheet=canvas(COLUMNS*size,height+size*items.length),g=sheet.getContext('2d');
      g.drawImage(base,0,0,base.width,height,0,0,base.width,height);
      items.forEach(({image,action},i)=>{
        const width=action.frames*size;
        g.drawImage(image,0,0,width,size,0,height+i*size,width,size);
      });
      sprite=sheetUrl(sheet);
    }
    const check=validateAvatar({...avatarGrid(items.map(r=>r.action),size,fps),name,sprite});
    if(!check.ok){
      sprite=previous;toast(check.errors[0]);
      return;
    }
    return check.value;
  }

  function commit(items,index) {
    const avatar=pack(items);
    if(!avatar)return false;
    rows=items;selected=index;
    onChange(avatar);
    return true;
  }

  const root=el('details',null,'action-editor');
  const title=el('summary',t('编辑表情与动作'));
  const counter=el('span'),panel=el('fieldset'),list=el('div',null,'ae-list');
  title.append(counter);root.append(title);
  const file=el('input');
  file.type='file';file.accept='image/png,.png';file.hidden=true;
  file.setAttribute('aria-label',t('单行动作 PNG'));
  const pick=mode=>{replace=mode;file.click();};
  const add=button(t('添加动作'),()=>pick(false));
  file.oncancel=()=>replace=false;
  file.onchange=async()=>{
    const upload=file.files[0],index=replace?selected:rows.length;
    replace=false;file.value='';
    if(!upload)return;
    panel.disabled=true;
    try {
      const image=await readStrip(upload,size);
      if(!root.isConnected||!root.open)return;
      const frames=image.width/size,prev=rows[index]?.action;
      const label=upload.name.replace(/\.png$/i,'').trim();
      const action=prev?{...prev,frames,fps:Math.max(prev.fps,Math.ceil(frames*prev.loops/10))}:
        {name:label&&label.length<=12?label:t('动作')+(index+1),frames,fps:frames,loops:2};
      const next=rows.slice();next[index]={image,action};
      if(commit(next,index))render();
    } catch(err) { toast(err.message); }
    finally { panel.disabled=false; }
  };

  const options=el('div',null,'ae-options');
  const play=button('',preview,'ae-play');
  const viewport=el('span',null,'ae-window'),duration=el('span');
  play.append(viewport,duration);play.setAttribute('aria-label',t('重播动作'));
  const controls=el('div',null,'ae-controls');
  const field=(label,input,group=controls)=>{
    const wrap=el('label',label);
    input.setAttribute('aria-label',label);wrap.append(input);group.append(wrap);
    return input;
  };
  const speeds=el('div',null,'ae-controls ae-speeds');
  const direction=field(t('方向'),el('select'),speeds);
  direction.append(new Option(t('全部方向'),''));
  const labels=[t('向下'),t('向左'),t('向右'),t('向上'),t('左下'),t('右下'),t('左上'),t('右上')];
  ROW_DIRECTIONS.forEach((dir,i)=>direction.append(new Option(labels[i],dir)));
  const speed={idle:field(t('待机帧率'),el('select'),speeds),walk:field(t('行走帧率'),el('select'),speeds)};
  function showRates(){
    for(const [kind,input] of Object.entries(speed)){
      const rates=fps[kind],all=Object.values(rates);
      input.value=direction.value?rates[direction.value]:all.every(n=>n===all[0])?all[0]:'';
    }
  }
  for(const [kind,input] of Object.entries(speed)){
    const mixed=new Option(t('不同'),'');mixed.disabled=true;input.append(mixed);
    for(let i=1;i<=16;i++)input.append(new Option(String(i),String(i)));
    input.onchange=()=>{
      const previous=fps;
      const rates={...fps[kind]};
      for(const dir of direction.value?[direction.value]:ROW_DIRECTIONS)rates[dir]=Number(input.value);
      fps={...fps,[kind]:rates};
      if(!commit(rows,selected))fps=previous;
      showRates();
    };
  }
  direction.onchange=showRates;
  showRates();
  const caption=field(t('动作名称'),el('input'));
  caption.maxLength=12;
  const selectors={frames:field(t('帧数'),el('select')),fps:field(t('每秒帧数'),el('select')),loops:field(t('重复次数'),el('select'))};
  options.append(play,controls);
  function update(key,value){
    const row=rows[selected];
    if(row.action[key]===value)return;
    const next=rows.slice();
    next[selected]={...row,action:{...row.action,[key]:value}};
    if(commit(next,selected)){
      if(key==='name')list.children[selected].textContent=value;
      else preview();
    } else if(key!=='name')selectors[key].value=row.action[key];
  }
  caption.oninput=e=>{
    if(!e.isComposing&&caption.value.trim())update('name',caption.value.trim());
  };
  caption.onchange=()=>{
    if(!caption.value.trim())toast(t('请填写动作名称'));
    else update('name',caption.value.trim());
    caption.value=rows[selected].action.name;
  };
  for(const [key,input] of Object.entries(selectors))input.onchange=()=>update(key,Number(input.value));

  // The film is clipped to one cell. CSS steps stop at the requested loop
  // count and are automatically released when the dialog is removed.
  function preview() {
    const {action,image}=rows[selected],{frames,fps,loops}=action;
    const film=actionFilm(image,action);
    film.style.animationIterationCount=loops;
    viewport.replaceChildren(film);
    duration.textContent=t('重播 · ')+Number((frames*loops/fps).toFixed(2))+t(' 秒');
  }
  const edits=el('div',null,'ae-buttons');
  edits.append(button(t('替换图片'),()=>pick(true)),button(t('删除动作'),()=>{
    const next=rows.filter((_,i)=>i!==selected);
    if(commit(next,Math.max(0,Math.min(selected,next.length-1))))render();
  },'ae-delete'),button(t('导出单行动作'),()=>{
    const {image,action}=rows[selected],strip=canvas(COLUMNS*size,size);
    const width=action.frames*size;
    strip.getContext('2d').drawImage(image,0,0,width,size,0,0,width,size);
    download({name:action.name,sprite:sheetUrl(strip)},'png');
  }));
  const exports=el('div',null,'ae-buttons');
  for(const ext of ['png','json']){
    exports.append(button(t('导出 ')+ext.toUpperCase(),()=>{
      const avatar=pack(rows);
      if(avatar)download(avatar,ext);
    }));
  }
  function render() {
    counter.textContent=rows.length+' / '+MAX_ACTIONS;
    list.replaceChildren();
    rows.forEach(({action},i)=>{
      const b=button(action.name,()=>{selected=i;render();},i===selected?'chosen':'');
      b.setAttribute('aria-pressed',String(i===selected));
      list.append(b);
    });
    add.disabled=rows.length>=MAX_ACTIONS;
    list.append(add);
    options.hidden=edits.hidden=!rows.length;
    if(!rows.length){viewport.replaceChildren();return;}
    const {image,action}=rows[selected];
    caption.value=action.name;
    const counts={frames:image.width/size,fps:16,loops:4};
    for(const [key,input] of Object.entries(selectors)){
      input.replaceChildren();
      for(let i=1;i<=counts[key];i++)input.append(new Option(String(i),String(i)));
      input.value=action[key];
    }
    preview();
  }
  panel.append(speeds,el('p',t('上传单行 PNG，横排 1–12 帧，每格 {size} × {size} 像素。空白格会跳过，每个动作最长 10 秒。',{size})),
    file,list,options,edits,el('p',t('保存角色后生效。导出整张皮肤时，JSON 可保留动作名称和播放设置。')),exports);
  counter.textContent=rows.length+' / '+MAX_ACTIONS;
  root.ontoggle=()=>{
    if(root.open){root.append(panel);render();}
    else panel.remove();
  };
  return root;
}
