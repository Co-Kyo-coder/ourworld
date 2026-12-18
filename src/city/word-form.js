import { locale,t } from '../i18n.js';
import { CHOICES, SET_NAME_LIMIT, SET_SIZE_LIMIT, splitWords, validateWordSet, wordLimit } from '../../shared/word-sets.js';
import { el,button,row } from './hud.js';
import { suggestWords } from './word-translation.js';
import { visibilityField } from './travel.js';

function field(label,control){
  const box=el('label',label);
  box.append(control);
  return box;
}

export function wordForm(submit){
  const form=el('form',null,'creation-form');
  const name=el('input'),words=el('textarea'),languages=el('select');
  const count=el('small'),message=el('small',null,'form-error'),hint=el('small');
  name.placeholder=t('例如　海底世界');
  name.maxLength=SET_NAME_LIMIT;
  name.required=words.required=true;
  words.rows=3;
  words.maxLength=6000;
  for(const [code,label] of [
    ['zh-CN',t('仅中文')],['en',t('仅英文')],
    ['zh-CN,en',t('中英双语 · 中文原词')],['en,zh-CN',t('中英双语 · 英文原词')]
  ])languages.add(new Option(label,code,code===locale,code===locale));

  const panel=el('section',null,'word-pairs'),table=el('div',null,'word-rows');
  const notes=el('small'),status=el('small'),summary=el('b');
  const translate=button(t('自动翻译'),translateMissing);
  translate.type='button';
  const save=el('button',t('发布词集'),'gold');
  const visibility=visibilityField(t('词集可见性'),t('公开后其他玩家可选用和导入。非公开词集仅你当房主时可选用。'));
  status.setAttribute('role','status');
  message.setAttribute('role','alert');
  panel.append(row(summary,translate),notes,table,status);
  form.append(field(t('词集名称'),name),field(t('支持语言'),languages),field(t('词条'),words),
    hint,panel,visibility.field,message,row(count,save));

  // Key by source text, never by row index. Reordering the input cannot
  // silently attach a translation to the wrong prompt.
  const drafts={'zh-CN':new Map(),en:new Map()};
  const inputs=new Map();
  let job;
  function showCount(){
    const done=Array.from(inputs.values()).filter(input=>input.value.trim()).length;
    summary.textContent=t('译文 {done}/{total}',{done,total:inputs.size});
    translate.disabled=!job && done===inputs.size;
  }
  function render(){
    const [source,target]=languages.value.split(',');
    const list=splitWords(words.value);
    const english=source==='en';
    words.lang=source;
    words.placeholder=english?'Starfish, Whale, Jellyfish':'海星、鲸鱼、水母';
    hint.textContent=t('每行一个词，或用逗号、顿号分隔。共 {min}–{max} 个，每个最多 {limit} 个字符。',{
      min:CHOICES,max:SET_SIZE_LIMIT,limit:wordLimit(source)
    })+t('也可粘贴表格中的原词和译文两列。');
    count.textContent=t('去重后 ')+list.length+' / '+SET_SIZE_LIMIT+t(' 个词');
    status.textContent=message.textContent='';
    inputs.clear();
    table.replaceChildren();
    panel.hidden=!target;
    if(list.length>SET_SIZE_LIMIT){
      message.textContent=t('请填写 3 到 200 个不同的词条');
      panel.hidden=true;
    }
    save.disabled=list.length>SET_SIZE_LIMIT;
    if(panel.hidden)return;
    notes.textContent=t('同一题可用中英文作答。{language}译文最多 {limit} 个字符。',{
      language:english?t('中文'):t('英文'),limit:wordLimit(target)
    })+t('自动翻译只补空白，首次使用可能下载浏览器语言包。');
    for(const word of list){
      const input=el('input');
      input.lang=target;
      input.placeholder=english?t('中文'):t('英文');
      input.value=drafts[source].get(word)??'';
      input.oninput=()=>{
        drafts[source].set(word,input.value);
        status.textContent='';
        showCount();
      };
      inputs.set(word,input);
      table.append(field(word,input));
    }
    showCount();
  }

  words.onpaste=e=>{
    const text=e.clipboardData?.getData('text/plain');
    if(!text?.includes('\t'))return;
    e.preventDefault();
    const source=languages.value.split(',')[0];
    const pairs=new Map();
    for(const line of text.normalize('NFC').split(/\r?\n/)){
      if(!line.trim())continue;
      const [key,value='',...rest]=line.split('\t').map(s=>s.trim());
      if(!key || rest.length || /[,，、;；]/.test(key) || (pairs.has(key)&&pairs.get(key)!==value)){
        message.textContent=t('请粘贴两列，每行一个原词和对应译文。');
        return;
      }
      pairs.set(key,value);
    }
    if(!pairs.size)return;
    const next=[words.value.slice(0,words.selectionStart),...pairs.keys(),words.value.slice(words.selectionEnd)].filter(Boolean).join('\n');
    if(next.length>words.maxLength || splitWords(next).length>SET_SIZE_LIMIT){
      message.textContent=t('词集文件过大');
      return;
    }
    for(const [word,value] of pairs)drafts[source].set(word,value);
    languages.value=source==='en'?'en,zh-CN':'zh-CN,en';
    words.value=next;
    render();
  };

  function lock(busy){
    words.disabled=languages.disabled=name.disabled=save.disabled=visibility.select.disabled=busy;
    for(const input of inputs.values())input.disabled=busy;
  }
  async function translateMissing(){
    if(job)return job.abort();
    const missing=[...inputs.keys()].filter(word=>!inputs.get(word).value.trim());
    const source=languages.value.split(',')[0];
    if(missing.some(word=>word.length>wordLimit(source))){
      message.textContent=t('单个词条不能超过 '+wordLimit(source)+' 个字符');
      return;
    }
    const dialog=form.closest('dialog');
    job=new AbortController();
    const cancel=()=>job.abort();
    dialog.addEventListener('close',cancel,{once:true});
    message.textContent='';
    translate.textContent=t('取消');
    status.textContent=t('正在翻译…');
    lock(true);
    try{
      await suggestWords(missing,source,{
        signal:job.signal,
        fill(word,value){
          inputs.get(word).value=value;
          drafts[source].set(word,value);
          status.textContent=t('正在翻译…');
          showCount();
        },
        progress:percent=>{status.textContent=t('正在下载语言包 {percent}%',{percent});}
      });
    }catch{
      // Keep partial results. A missing model must not block manual entry.
    }finally{
      dialog.removeEventListener('close',cancel);
      job=null;
      lock(false);
      translate.textContent=t('自动翻译');
      showCount();
      status.textContent=missing.some(word=>!inputs.get(word).value.trim())?
        t('部分词条未能自动翻译，请手动补全空白。'):t('请核对译文，确认后再发布。');
    }
  }
  form.oninput=e=>{if(e.target!==words)message.textContent='';};
  words.oninput=languages.onchange=render;
  render();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(job || save.disabled)return;
    const codes=languages.value.split(',');
    const list=splitWords(words.value);
    const data={name:name.value,words:list,languages:codes};
    if(codes.length===2){
      data.translations=list.map(word=>inputs.get(word).value);
      for(const [i,value] of data.translations.entries()){
        const limit=wordLimit(codes[1]);
        if(!value.trim() || value.trim().length>limit){
          message.textContent=value.trim()?t('译文不能超过 '+limit+' 个字符'):t('每个词条都需要一条对应的译文');
          inputs.get(list[i]).focus();
          return;
        }
      }
    }
    lock(true);
    translate.disabled=true;
    try{
      await submit(validateWordSet(data),visibility.select.value);
      form.reset();
      for(const draft of Object.values(drafts))draft.clear();
      render();
    }catch(error){message.textContent=t(error.message);}
    finally{lock(false);showCount();}
  };
  return form;
}
