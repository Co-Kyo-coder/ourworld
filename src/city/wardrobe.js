import { avatarLayout,validateAvatar,LIMITS } from '../../shared/avatar.js';
import { AVATAR_COLORS } from '../avatars.js';
import { builtInSheet,actionsFor,drawPortrait,imageFor } from '../skins.js';
import { el,button,toast,filePicker } from './hud.js';
import { actionEditor } from './action-editor.js';

async function readCostume(file){
  if(file.size>LIMITS.avatarPackageBytes)throw Error('角色包须小于等于 360 KiB');
  let data;
  if(/\.png$/i.test(file.name)){
    if(file.size<33||file.size>LIMITS.avatarBytes)throw Error('请选择有效的 PNG，最大 256 KiB');
    const raw=new DataView(await file.arrayBuffer());
    const layout=avatarLayout(raw.getUint32(16),raw.getUint32(20));
    if(!layout)throw Error('请用 7 列、10–18 行的 32 或 56 像素方帧，或旧版 96×128 图');
    const sprite=await new Promise((resolve,reject)=>{
      const r=new FileReader();
      r.onload=()=>resolve(r.result);
      r.onerror=()=>reject(Error('无法读取图片'));
      r.readAsDataURL(file);
    });
    data={...layout,name:'自定义旅人',sprite};
  }else data=JSON.parse(await file.text());
  const check=validateAvatar(data);
  if(!check.ok)throw Error(check.errors[0]);
  return check.value;
}

export function wardrobe({body,profile,avatar,lastCustom,editActions,save}){
  const name=el('input');name.maxLength=20;name.value=profile.name;name.placeholder='输入你的昵称';
  name.setAttribute('aria-label','昵称');
  const tabs=el('div',null,'skin-tabs'),styles=el('div',null,'styles'),editor=el('div');
  let chosen=avatar,skin=profile.skin??'classic',color=profile.color;
  let custom=avatar??lastCustom,customImage,current;
  const names={classic:'经典',winter:'冬装'};
  const label=()=>chosen?.name??(names[skin]+'旅人 '+(AVATAR_COLORS.indexOf(color)+1));
  const select=(value,c,sheet)=>{
    chosen=value;color=c;current=sheet;
    const suffix=sheet.width===392?'-56':'';
    template.href='/templates/avatar-actions'+suffix+'.png';
    template.download='avatar-actions'+suffix+'.png';
    pack.href='/templates/avatar-actions'+suffix+'.json';
    pack.download='avatar-actions'+suffix+'.json';
    paintChoices();
    const details=actionEditor({
      base:sheet,actions:actionsFor(chosen),name:label(),
      onChange(value){
        chosen=custom=value;
        // The first frame does not change when editing an action.
        customImage=current;
        paintChoices();
      }
    });
    editor.replaceChildren(details);
    if(editActions){
      editActions=false;details.open=true;
      requestAnimationFrame(()=>details.scrollIntoView({block:'start'}));
    }
  };
  async function selectCustom(value){
    const sheet=await imageFor(value);
    if(!editor.isConnected)return;
    custom=value;customImage=sheet;
    select(value,color,sheet);
  }
  function choice(value,c,sheet,title){
    const active=value ? value===chosen : !chosen&&c===color;
    const b=button('',async()=>{
      if(value){
        try{await selectCustom(value);}catch{toast('无法读取这张角色图');}
      }else if(!active)select(null,c,sheet);
    },active?'chosen':'');
    const canvas=el('canvas');drawPortrait(canvas,sheet);b.append(canvas);
    b.title=title;b.setAttribute('aria-label',title);b.setAttribute('aria-pressed',String(active));
    if(value)b.append(el('small','自定义'));
    styles.append(b);
  }
  function paintChoices(){
    tabs.replaceChildren();
    for(const [id,title] of Object.entries(names)){
      const b=button(title,()=>{
        skin=id;
        select(null,color,builtInSheet(skin,color));
      },id===skin&&!chosen?'chosen':'');
      tabs.append(b);
    }
    styles.replaceChildren();
    AVATAR_COLORS.forEach((c,i)=>choice(null,c,builtInSheet(skin,c),names[skin]+'旅人 '+(i+1)));
    if(custom&&customImage)choice(custom,color,customImage,custom.name);
  }
  const upload=filePicker('上传角色','.json,.png',async file=>selectCustom(await readCostume(file)));
  const template=el('a','动作模板 PNG'),pack=el('a','角色包 JSON');
  upload.append(template,pack);
  const confirm=button('保存角色',()=>{
    if(!name.value.trim())return toast('请输入昵称');
    save({name:name.value.trim(),color,skin},chosen,custom);
  },'gold');
  const nickname=el('label','昵称','nickname');
  nickname.append(name);
  upload.classList.add('skin-files');
  body.append(nickname,tabs,styles,upload,editor,confirm);
  if(chosen){
    confirm.disabled=true;
    selectCustom(chosen).catch(()=>{select(null,color,builtInSheet(skin,color));toast('已保存的角色图无法解码');})
      .finally(()=>{confirm.disabled=false;});
  }else{
    select(null,color,builtInSheet(skin,color));
    if(custom){
      const initial=custom;
      imageFor(initial).then(image=>{
        if(initial===custom&&editor.isConnected){customImage=image;paintChoices();}
      }).catch(()=>{});
    }
  }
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
      b.dataset.pose=index;b.setAttribute('aria-label',action.name);
      const viewport=el('span',null,'pose-strip');
      b.append(viewport,el('span',action.name),el('kbd',String(index+1)));grid.append(b);
      return viewport;
    });
    imageFor(avatar,profile.skin,profile.color).then(sheet=>{
      if(!grid.isConnected)return;
      const size=sheet.width/7;
      actions.forEach(({frames,fps},index)=>{
        const c=el('canvas');c.width=size*frames;c.height=size;
        c.getContext('2d').drawImage(sheet,0,-(10+index)*size);
        c.style.width=(frames*100)+'%';
        c.style.animationTimingFunction='steps('+frames+')';
        c.style.animationDuration=frames/fps+'s';
        buttons[index].append(c);
      });
    }).catch(()=>toast('无法读取动作预览'));
  }else body.append(el('p','这套皮肤还没有动作。打开角色编辑器，添加一行透明 PNG 就能使用。'));
  body.append(button('编辑我的动作',edit));
}
