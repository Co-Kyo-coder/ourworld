import { t } from '../i18n.js';
import { MAX_MAP_BYTES } from '../../shared/owmap.js';
import { buildLayout,MAIN } from '../../shared/stitch.js';
import { wordForm } from './word-form.js';
import { decodeScene } from './maps.js';
import { musicEditor } from './music-editor.js';
import { publishMap, publishWordSet } from './catalog.js';
import { creationList } from './creations.js';
import { mapField } from './travel.js';
import { el, icon, button, row, filePicker, toast } from './hud.js';

export function showWorkshop(context,onPreview){
  const {open,id,expired}=context;
  const body=open(t('创作工坊'),'shop');
  const actions=el('div',null,'workshop-links');
  actions.classList.add('workshop-actions');
  const picker=filePicker(t('上传地图'),'.owmap',prepare);
  const upload=picker.firstChild;
  const words=button(t('提交词集'),()=>display(form.hidden?form:null));
  const characterPanel=el('section',null,'creation-form character-upload');
  const character=button(t('上传角色'),()=>display(characterPanel.hidden?characterPanel:null));
  const mapPanel=el('section',null,'creation-form');
  const status=el('small',null,'creation-status');
  status.setAttribute('role','status');
  const form=wordForm(async(set,visibility)=>{
    upload.disabled=words.disabled=character.disabled=true;
    try{
      await publishWordSet(id,set,visibility);
      complete('sets',visibility==='private'?t('词集「{name}」已保存为非公开。',{name:set.name}):
        t('词集「{name}」已发布，所有玩家都可以选用。',{name:set.name}));
    }catch(error){
      if(error.status===401 && actions.isConnected)expired();
      throw error;
    }finally{upload.disabled=words.disabled=character.disabled=false;}
  });
  const kit=button(t('下载创作工具包'),()=>{
    const link=el('a');
    link.href='/api/city/creator-kit';
    link.download='OurWorld-Creator-Kit-v1.zip';
    link.click();
  });
  for(const [item,symbol] of [[upload,'pin'],[words,'album'],[character,'smile'],[kit,'copy']]){
    item.insertAdjacentHTML('afterbegin',icon(symbol));
  }
  actions.append(picker,words,character);
  const heading=el('h3',t('我的创作'));
  const hint=el('small',t('解压后双击 Station.html 预览三维地图。角色模板与动作说明见 AVATAR.md。'));
  const guide=el('small',t('支持 PNG 或 JSON 角色包。工具包里的 AVATAR.md 说明了方向、动作行和帧率。保存后可在「我的皮肤」中换装。'));
  const mine=creationList({...context,async wearSkin(skin){
    if(!await context.wearSkin(skin))return false;
    characterPanel.replaceChildren(guide);
    if(!characterPanel.hidden)context.character(characterPanel);
    return true;
  }},context.initial);
  characterPanel.append(guide);
  body.append(kit,actions,hint,mapPanel,form,characterPanel,status,heading,mine.tabs,mine.list);
  display(context.characterFirst?characterPanel:null);

  function display(panel){
    status.textContent='';
    form.hidden=panel!==form;
    characterPanel.hidden=panel!==characterPanel;
    hint.hidden=!!panel;
    for(const node of [heading,mine.tabs,mine.list])node.hidden=!characterPanel.hidden;
    if(!characterPanel.hidden&&!characterPanel.querySelector('.styles'))context.character(characterPanel);
    character.setAttribute('aria-expanded',String(!characterPanel.hidden));
    mapPanel.hidden=panel!==mapPanel;
    upload.setAttribute('aria-pressed',String(!mapPanel.hidden));
    words.setAttribute('aria-expanded',String(!form.hidden));
    if(panel===form)form.querySelector('input').focus({preventScroll:true});
  }
  function complete(key,message){
    if(!actions.isConnected)return;
    display(null);
    status.textContent=message;
    mine.show(key);
  }
  async function prepare(file){
    if(!mapPanel.hidden)display(null);
    mapPanel.replaceChildren();
    if(file.size>MAX_MAP_BYTES)throw Error(t('地图包须小于等于 32 MiB'));
    upload.disabled=words.disabled=character.disabled=true;
    try{
      const original=new Uint8Array(await file.arrayBuffer());
      let bytes=original;
      const source=await decodeScene(original);
      const {map}=source;
      if(!actions.isConnected)return;
      const {field,select}=mapField();
      const preview=button(t('试走并编辑入口'),async()=>{
        const chosen=bytes;
        try{
          const data=chosen===original?source:await decodeScene(chosen);
          if(preview.isConnected&&bytes===chosen)onPreview({...data,bytes:chosen});
        }catch(error){toast(error.message);}
      });
      const confirm=button(t('确认上传'),async()=>{
        confirm.disabled=upload.disabled=preview.disabled=select.disabled=words.disabled=character.disabled=true;
        try{
          await publishMap(id,bytes,select.value);
          mapPanel.replaceChildren();
          complete('maps',t('地图「{name}」已上传',{name:map.name}));
        }catch(error){
          if(actions.isConnected)error.status===401?expired():toast(error.message);
        }
        finally{confirm.disabled=upload.disabled=preview.disabled=select.disabled=words.disabled=character.disabled=false;}
      },'gold');
      const base=buildLayout(map)?.get(MAIN)??map;
      const count=(map.stitches??[]).reduce((n,s)=>n+s.map.points.length,map.points.length);
      const music=el('details');
      music.append(el('summary',t('地图音乐')));
      music.ontoggle=()=>{
        if(music.open&&music.childElementCount===1)music.append(musicEditor(bytes,{
          limit:mine.mapLimit,changed:next=>bytes=next,
          loading:value=>{preview.disabled=confirm.disabled=value;}
        }));
      };
      mapPanel.replaceChildren(row(el('b',map.name),el('small',base.width+' × '+base.height+' · '+count+t(' 个交互点'))),
        field,music,row(preview,confirm));
      display(mapPanel);
    }finally{upload.disabled=words.disabled=character.disabled=false;}
  }
}
