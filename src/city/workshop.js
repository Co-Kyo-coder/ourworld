import { MAX_MAP_BYTES } from '../../shared/owmap.js';
import { CHOICES, SET_NAME_LIMIT, SET_SIZE_LIMIT, WORD_LIMIT, splitWords, validateWordSet } from '../../shared/word-sets.js';
import kitUrl from '../../docs/creator-kit/OurWorld-Creator-Kit-v1.zip?url';
import { decodeScene } from './scene.js';
import { listMaps, listWordSets, publishMap, publishWordSet } from './catalog.js';
import { mapField } from './travel.js';
import { el, icon, button, row, filePicker, toast } from './hud.js';

function creations(token){
  const list=el('div',null,'creation-list');
  const maps=button('我的地图',()=>show('maps'));
  const sets=button('我的词集',()=>show('sets'));
  const tabs=row(maps,sets);
  tabs.classList.add('split-tabs');
  let selected='maps',revision=0;
  async function show(key){
    selected=key;
    const current=++revision,isMap=key==='maps';
    maps.setAttribute('aria-pressed',String(isMap));
    sets.setAttribute('aria-pressed',String(!isMap));
    list.replaceChildren(el('small','正在读取…'));
    try{
      const items=await (isMap?listMaps(token):listWordSets(token));
      if(revision!==current)return;
      list.replaceChildren();
      for(const item of items.filter(item=>item.owner).reverse()){
        const info=isMap?(item.visibility==='private'?'非公开':'公开')+' · '+item.id:item.count+' 个词 · 公开';
        const card=row(el('b',item.name),el('small',info));
        card.insertAdjacentHTML('afterbegin',icon(isMap?'pin':'album'));
        list.append(card);
      }
      if(!list.childElementCount)list.append(el('small',isMap?'还没有上传地图。':'还没有提交词集。'));
      list.append(el('small',isMap?'开房请到「导航」里的「房间与地图」。':'房主可以在「你画我猜」里选择词集。'));
    }catch{
      if(revision===current)list.replaceChildren(button('读取失败，点击重试',()=>show(selected)));
    }
  }
  show(selected);
  return {tabs,list,show};
}

function wordForm(submit){
  const form=el('form',null,'creation-form');
  const name=el('input'),words=el('textarea'),count=el('small'),message=el('small');
  name.placeholder='例如　海底世界';
  name.maxLength=SET_NAME_LIMIT;
  name.required=true;
  words.rows=4;
  words.maxLength=6000;
  words.placeholder='海星、鲸鱼、水母';
  words.required=true;
  const field=el('label','词集名称');
  field.append(name);
  const entries=el('label','词条');
  entries.append(words);
  message.setAttribute('role','alert');
  message.className='form-error';
  const save=el('button','发布词集','gold');
  function update(){
    count.textContent='去重后 '+splitWords(words.value).length+' / '+SET_SIZE_LIMIT+' 个词';
    message.textContent='';
  }
  form.oninput=update;
  update();
  form.append(field,entries,el('small','每行一个词，或用逗号、顿号分隔。至少 '+CHOICES+' 个不同的词，每个最多 '+WORD_LIMIT+' 个字符。发布后所有玩家都能选用。'),
    message,row(count,save));
  form.onsubmit=async e=>{
    e.preventDefault();
    save.disabled=name.disabled=words.disabled=true;
    try{
      await submit(validateWordSet({name:name.value,words:splitWords(words.value)}));
      form.reset();
      update();
    }catch(error){message.textContent=error.message;}
    finally{save.disabled=name.disabled=words.disabled=false;}
  };
  return form;
}

export function showWorkshop(open,token,onPreview){
  const body=open('创作工坊','shop');
  const mine=creations(token);
  const actions=el('div',null,'workshop-links');
  const picker=filePicker('上传地图','.owmap',prepare);
  const upload=picker.firstChild;
  const words=button('提交词集',()=>display(form.hidden?form:null));
  const mapPanel=el('section',null,'creation-form');
  const status=el('small',null,'creation-status');
  status.setAttribute('role','status');
  const form=wordForm(async set=>{
    upload.disabled=words.disabled=true;
    try{
      await publishWordSet(token,set);
      complete('sets','词集「'+set.name+'」已发布，所有玩家都可以选用。');
    }finally{upload.disabled=words.disabled=false;}
  });
  const kit=button('下载创作工具包',()=>{
    const link=el('a');
    link.href=kitUrl;
    link.download='OurWorld-Creator-Kit-v1.zip';
    link.click();
  });
  for(const [item,symbol] of [[upload,'pin'],[words,'album'],[kit,'copy']]){
    item.insertAdjacentHTML('afterbegin',icon(symbol));
  }
  actions.append(picker,words);
  body.append(actions,mapPanel,form,status,el('h3','我的创作'),mine.tabs,mine.list,kit,
    el('small','工具包内含 .owmap 样例和制作说明。清除浏览器数据会丢失管理权限。'));
  display(null);

  function display(panel){
    status.textContent='';
    form.hidden=panel!==form;
    mapPanel.hidden=panel!==mapPanel;
    upload.setAttribute('aria-pressed',String(!mapPanel.hidden));
    words.setAttribute('aria-expanded',String(!form.hidden));
    if(panel===form)form.querySelector('input').focus({preventScroll:true});
  }
  function complete(key,message){
    if(!actions.isConnected)return toast(message);
    display(null);
    status.textContent=message;
    mine.show(key);
  }
  async function prepare(file){
    if(!mapPanel.hidden)display(null);
    mapPanel.replaceChildren();
    if(file.size>MAX_MAP_BYTES)throw Error('地图包须小于等于 16 MiB');
    upload.disabled=words.disabled=true;
    try{
      const bytes=new Uint8Array(await file.arrayBuffer());
      const {map,assets}=await decodeScene(bytes);
      if(!actions.isConnected)return;
      const {field,select}=mapField();
      const preview=button('试走并编辑入口',()=>onPreview({bytes,map,assets}));
      const confirm=button('确认上传',async()=>{
        confirm.disabled=upload.disabled=preview.disabled=select.disabled=words.disabled=true;
        try{
          await publishMap(token,bytes,select.value);
          mapPanel.replaceChildren();
          complete('maps','地图「'+map.name+'」已上传');
        }catch(error){toast(error.message);}
        finally{confirm.disabled=upload.disabled=preview.disabled=select.disabled=words.disabled=false;}
      },'gold');
      mapPanel.replaceChildren(row(el('b',map.name),el('small',map.width+' × '+map.height+' · '+map.points.length+' 个交互点')),
        field,row(preview,confirm));
      display(mapPanel);
    }finally{upload.disabled=words.disabled=false;}
  }
}
