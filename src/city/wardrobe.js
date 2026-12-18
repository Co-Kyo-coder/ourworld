import { inheritSkin } from '../player-profile.js';
import { t } from '../i18n.js';
import { avatarLayout,LIMITS,actionsFor,HD_FRAME } from '../../shared/avatar.js';
import { importAvatar } from '../avatar-import.js';
import { AVATAR_COLORS } from '../avatar-art.js';
import { builtInSheet,drawPortrait,imageFor,sheetInfo } from '../skins.js';
import { el,button,toast,filePicker } from './hud.js';
import { actionEditor, actionFilm } from './action-editor.js';
import { visibilityField } from './travel.js';

async function readCostume(file){
  if(file.size>LIMITS.avatarPackageBytes)throw Error(t('角色包须小于等于 360 KiB'));
  let data;
  if(/\.png$/i.test(file.name)){
    if(file.size<33||file.size>LIMITS.avatarBytes)throw Error(t('请选择有效的 PNG，最大 256 KiB'));
    const raw=new DataView(await file.arrayBuffer());
    const layout=avatarLayout(raw.getUint32(16),raw.getUint32(20),true);
    if(!layout)throw Error(t('请使用 v4 角色图（12 列、16–24 行）或 v3 角色图（7 列、10–18 行），每帧 64 × 64 或 128 × 128 像素。'));
    const sprite=await new Promise((resolve,reject)=>{
      const r=new FileReader();
      r.onload=()=>resolve(r.result);
      r.onerror=()=>reject(Error(t('无法读取图片')));
      r.readAsDataURL(file);
    });
    data={...layout,name:t('自定义旅人'),sprite};
  }else data=JSON.parse(await file.text());
  return importAvatar(data);
}

export function wardrobe({body,profile,avatar,lastCustom,avatarLimit,editActions,save,guestLogin,close,openUpload,openSkins}){
  const name=el('input');name.maxLength=20;name.value=profile.name;name.placeholder=t('输入你的昵称');
  name.setAttribute('aria-label',t('昵称'));
  const styles=el('div',null,'styles'),editor=el('div');
  let chosen=avatar,color=profile.color;
  let custom=avatar??lastCustom,customImage;
  let imported=false;
  const visibility=!openUpload&&!guestLogin&&visibilityField(t('皮肤可见性'),t('公开后，其他玩家可以导入副本。改回非公开后，已导入的副本仍会保留。'));
  if(visibility)visibility.field.hidden=true;
  const traveler=c=>t('旅人 ')+(AVATAR_COLORS.indexOf(c)+1);
  const select=(value,c,sheet)=>{
    chosen=value;color=c;
    if(visibility)visibility.field.hidden=!imported||!value;
    paintChoices();
    if(guestLogin)return;
    const details=actionEditor({
      base:sheet,sprite:chosen?.sprite,fps:chosen?.fps,actions:actionsFor(chosen).map(a=>chosen?a:{...a,name:t(a.name)}),name:chosen?.name??traveler(c),
      onChange(value){
        inheritSkin(chosen,value);
        chosen=custom=value;
        // The first frame does not change when editing an action.
        customImage=sheet;
        paintChoices();
      }
    });
    editor.replaceChildren(details);
    if(editActions){
      editActions=false;details.open=true;
      requestAnimationFrame(()=>details.scrollIntoView({block:'start'}));
    }
  };
  async function selectCustom(value,fromFile=false){
    if(value.frameWidth>avatarLimit)return toast(t('128 × 128 角色需要 Plus 会员'));
    const sheet=await imageFor(value);
    if(!editor.isConnected||value.frameWidth>avatarLimit)return;
    const atlas=sheetInfo(sheet);
    if(!atlas.idle.down)throw Error(t('请至少画一帧待机或行走动画'));
    const original=value;
    value={...value,actions:value.actions.map((action,i)=>({
      ...action,frames:Math.min(action.frames,atlas.actions[i].length||1)
    }))};
    inheritSkin(original,value);
    custom=value;customImage=sheet;
    if(fromFile){
      imported=true;
      visibility.select.value='private';
    }
    select(value,color,sheet);
  }
  function choice(value,c,sheet,title){
    const active=value ? value===chosen : !chosen&&c===color;
    const b=button('',async()=>{
      if(value){
        try{await selectCustom(value);}catch{toast(t('无法读取这张角色图'));}
      }else if(!active)select(null,c,sheet);
    },active?'chosen':'');
    const canvas=el('canvas');drawPortrait(canvas,sheet);b.append(canvas);
    b.title=title;b.setAttribute('aria-label',title);b.setAttribute('aria-pressed',String(active));
    if(value){
      b.disabled=value.frameWidth>avatarLimit;
      b.append(el('small',b.disabled?'Plus':t('自定义')));
    }
    styles.append(b);
  }
  function paintChoices(){
    styles.replaceChildren();
    AVATAR_COLORS.forEach(c=>choice(null,c,builtInSheet(c),traveler(c)));
    if(custom&&customImage)choice(custom,color,customImage,custom.name);
  }
  const upload=openUpload?button(t('上传角色'),()=>openUpload({
    profile:{name:name.value,color},avatar:chosen,lastCustom:custom
  })):filePicker(t('选择角色文件'),'.json,.png',async file=>{
    confirm.disabled=upload.firstChild.disabled=true;
    try{await selectCustom(await readCostume(file),true);}
    finally{confirm.disabled=upload.firstChild.disabled=false;}
  });
  const hint=el('small',t('128 × 128 角色需要 Plus 会员'));
  hint.hidden=avatarLimit>=HD_FRAME;
  const confirm=button(t('保存角色'),async()=>{
    if(!name.value.trim())return toast(t('请输入昵称'));
    confirm.disabled=true;
    try{
      const sharing=visibility&&!visibility.field.hidden?visibility.select.value:undefined;
      const result=await save({name:name.value.trim(),color},chosen,custom,sharing);
      if(result!==false&&confirm.isConnected)close();
    }finally{confirm.disabled=false;}
  },'gold');
  const nickname=el('label',t('昵称'),'nickname');
  nickname.append(name);
  if(!openUpload)upload.classList.add('skin-files');
  if(visibility)body.append(upload,hint,visibility.field);
  body.append(nickname,styles);
  if(guestLogin)body.append(button(t('登录后自定义皮肤和动作'),guestLogin));
  else{
    if(openUpload){
      const shortcuts=el('div',null,'split-tabs');
      shortcuts.append(button(t('我的皮肤'),openSkins),upload);
      body.append(shortcuts,hint);
    }
    body.append(editor);
  }
  body.append(confirm);
  if(chosen){
    confirm.disabled=true;
    if(!openUpload)upload.firstChild.disabled=true;
    selectCustom(chosen).catch(()=>{select(null,color,builtInSheet(color));toast(t('已保存的角色图无法解码'));})
      .finally(()=>{confirm.disabled=false;if(!openUpload)upload.firstChild.disabled=false;});
  }else{
    select(null,color,builtInSheet(color));
    if(custom){
      const initial=custom;
      imageFor(initial).then(image=>{
        if(initial===custom&&editor.isConnected){customImage=image;paintChoices();}
      }).catch(()=>{});
    }
  }
  return limit=>{
    avatarLimit=limit;
    hint.hidden=limit>=HD_FRAME;
    paintChoices();
  };
}

// One cropped strip per button. CSS steps advance it exactly one cell at a
// time, and closing the panel automatically stops the previews.
export function actionMenu({body,profile,avatar,play,edit}){
  const actions=actionsFor(avatar);
  const grid=el('div',null,'pose-grid');
  body.append(grid);
  if(actions.length){
    const buttons=actions.map((action,index)=>{
      const b=button('',()=>play(index));
      const name=avatar?action.name:t(action.name);
      b.dataset.pose=index;b.setAttribute('aria-label',name);
      const viewport=el('span',null,'pose-strip');
      b.append(viewport,el('span',name),el('kbd',String(index+1)));grid.append(b);
      return viewport;
    });
    imageFor(avatar,profile.color).then(sheet=>{
      if(!grid.isConnected)return;
      actions.forEach((action,index)=>buttons[index].append(actionFilm(sheet,action,index)));
    }).catch(()=>toast(t('无法读取动作预览')));
  }else body.append(el('p',t('这套皮肤还没有动作。打开角色编辑器，添加一行透明 PNG 就能使用。')));
  body.append(button(t('编辑我的动作'),edit));
}
