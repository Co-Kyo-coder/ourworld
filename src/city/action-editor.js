import { LIMITS, validateAvatar } from '../../shared/avatar.js';
import { el, button, toast } from './hud.js';
import './action-editor.css';

function canvas(w,h) {
  const c=el('canvas');
  c.width=w;c.height=h;
  return c;
}

// Reuse the original four directions and the v1 walk cycle (1,0,2,0).
// Only writing or exporting a new sheet upgrades a four-direction character.
function expandLegacy(base) {
  const c=canvas(224,320), g=c.getContext('2d');
  [0,1,2,3,1,2,1,2,1,2].forEach((sy,y)=>{
    [0,1,2,0,0,0,0].forEach((sx,x)=>{
      g.drawImage(base,sx*32,sy*32,32,32,x*32,y*32,32,32);
    });
  });
  return c;
}

async function readStrip(file,size) {
  if(file.size>LIMITS.avatarBytes)throw Error('动作图片不能超过 256 KiB');
  const raw=new DataView(await file.arrayBuffer());
  if(raw.byteLength<33 || raw.getUint32(0)!==0x89504e47 || raw.getUint32(4)!==0x0d0a1a0a ||
    raw.getUint32(8)!==13 || raw.getUint32(12)!==0x49484452)throw Error('请上传一张静态 PNG');
  const w=raw.getUint32(16),h=raw.getUint32(20);
  if(h!==size||w%size||w<size||w>7*size)throw Error('请横排 1–7 帧，每帧 '+size+' × '+size+' 像素');
  for(let offset=8;offset+12<=raw.byteLength;offset+=12+raw.getUint32(offset)){
    if(raw.getUint32(offset+4)===0x6163544c)throw Error('请把动画各帧横排在一张静态 PNG 中');
  }
  const img=new Image(), url=URL.createObjectURL(file);
  try {
    img.src=url;
    await img.decode();
    const c=canvas(w,h),g=c.getContext('2d');
    g.drawImage(img,0,0);
    return c;
  } catch {
    throw Error('动作图片无法读取，请重新导出 PNG');
  } finally { URL.revokeObjectURL(url); }
}

function download(avatar,format) {
  const link=el('a');
  link.download=avatar.name.replace(/[\\/:*?"<>|]/g,'_')+'.'+format;
  link.href=format==='png'?avatar.sprite:
    URL.createObjectURL(new Blob([JSON.stringify(avatar)],{type:'application/json'}));
  link.click();
  if(format==='json')URL.revokeObjectURL(link.href);
}

export function actionEditor({base,actions=[],name,onChange}) {
  const width=base.naturalWidth||base.width;
  const legacy=width===96,size=width===392?56:32;
  const body=legacy?expandLegacy(base):base;
  let rows=actions.map((action,i)=>{
    const image=canvas(7*size,size);
    image.getContext('2d').drawImage(body,0,-(10+i)*size);
    return {action:{...action},image};
  });
  let selected=0, sprite, replace=false;

  // Keep metadata edits cheap. Bake the image only when the row data changes.
  function pack(items) {
    if(!sprite||items.length!==rows.length||items.some((r,i)=>r.image!==rows[i].image)){
      const sheet=canvas(size*7,size*(10+items.length)),g=sheet.getContext('2d');
      g.drawImage(body,0,0,size*7,size*10,0,0,size*7,size*10);
      items.forEach(({image},i)=>{
        // Fill unused columns for raw PNG readers which assume seven frames.
        for(let x=0;x<sheet.width;x+=image.width)g.drawImage(image,x,(i+10)*size);
      });
      sprite=sheet.toDataURL('image/png');
    }
    const version=size===32&&!items.length?2:3;
    const check=validateAvatar({
      version,name,frameWidth:size,frameHeight:size,columns:7,rows:10+items.length,sprite,
      ...(version===3?{actions:items.map(r=>r.action)}:{})
    });
    if(!check.ok){
      sprite=null;toast(check.errors[0]);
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
  const title=el('summary','编辑表情与动作');
  const counter=el('span'),panel=el('fieldset'),list=el('div',null,'ae-list');
  title.append(counter);root.append(title);
  const file=el('input');
  file.type='file';file.accept='image/png,.png';file.hidden=true;
  file.setAttribute('aria-label','单行动作 PNG');
  const pick=mode=>{replace=mode;file.click();};
  const add=button('添加动作',()=>pick(false));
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
        {name:label&&label.length<=12?label:'动作'+(index+1),frames,fps:frames,loops:2};
      const next=rows.slice();next[index]={image,action};
      if(commit(next,index))render();
    } catch(err) { toast(err.message); }
    finally { panel.disabled=false; }
  };

  const options=el('div',null,'ae-options');
  const play=button('',preview,'ae-play');
  const viewport=el('span',null,'ae-window'),duration=el('span');
  play.append(viewport,duration);play.setAttribute('aria-label','重播动作');
  const controls=el('div',null,'ae-controls');
  const field=(label,input)=>{
    const wrap=el('label',label);
    input.setAttribute('aria-label',label);wrap.append(input);controls.append(wrap);
    return input;
  };
  const caption=field('动作名称',el('input'));
  caption.maxLength=12;
  const selectors={frames:field('帧数',el('select')),fps:field('每秒帧数',el('select')),loops:field('重复次数',el('select'))};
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
    if(!caption.value.trim())toast('请填写动作名称');
    else update('name',caption.value.trim());
    caption.value=rows[selected].action.name;
  };
  for(const [key,input] of Object.entries(selectors))input.onchange=()=>update(key,Number(input.value));

  // The film is clipped to one cell. CSS steps stop at the requested loop
  // count and are automatically released when the dialog is removed.
  function preview() {
    const {action:{frames,fps,loops},image}=rows[selected];
    const film=canvas(size*frames,size);
    film.getContext('2d').drawImage(image,0,0);
    film.style.width=frames*100+'%';
    film.style.animationDuration=frames/fps+'s';
    film.style.animationTimingFunction='steps('+frames+')';
    film.style.animationIterationCount=loops;
    viewport.replaceChildren(film);
    duration.textContent='重播 · '+Number((frames*loops/fps).toFixed(2))+' 秒';
  }
  const edits=el('div',null,'ae-buttons');
  edits.append(button('替换图片',()=>pick(true)),button('删除动作',()=>{
    const next=rows.filter((_,i)=>i!==selected);
    if(commit(next,Math.max(0,Math.min(selected,next.length-1))))render();
  },'ae-delete'),button('导出单行动作',()=>{
    const {image,action}=rows[selected],strip=canvas(size*action.frames,size);
    strip.getContext('2d').drawImage(image,0,0);
    download({name:action.name,sprite:strip.toDataURL('image/png')},'png');
  }));
  const exports=el('div',null,'ae-buttons');
  for(const ext of ['png','json']){
    exports.append(button('导出 '+ext.toUpperCase(),()=>{
      const avatar=pack(rows);
      if(avatar)download(avatar,ext);
    }));
  }
  function render() {
    counter.textContent=rows.length+' / 8';
    list.replaceChildren();
    rows.forEach(({action},i)=>{
      const b=button(action.name,()=>{selected=i;render();},i===selected?'chosen':'');
      b.setAttribute('aria-pressed',String(i===selected));
      list.append(b);
    });
    add.disabled=rows.length>=8;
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
  panel.append(el('p','上传单行 PNG，横排 1–7 帧，每格 '+size+' × '+size+' 像素，画出完整角色。每个动作最长 10 秒。'),
    file,list,options,edits,el('p','保存角色后生效。导出整张皮肤时，JSON 可保留动作名称和播放设置。'+
      (legacy?'旧版四向皮肤会沿用原来的步态，补齐八向。':'')),exports);
  counter.textContent=rows.length+' / 8';
  root.ontoggle=()=>{
    if(root.open){root.append(panel);render();}
    else panel.remove();
  };
  return root;
}
