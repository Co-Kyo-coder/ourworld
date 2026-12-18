import { api,checked } from './api.js';
import { group,heading,date } from './admin-ui.js';
import { t } from './i18n.js';
import { el,button } from './city/hud.js';
import { renderArt } from './city/pixel-editor.js';
import { unpackMap } from '../shared/owmap.js';
import { TYPES,REASONS,ACTIONS,STATES,decisions } from '../shared/moderation.js';

const pageSize=20;
const strip=(cls,...nodes)=>group('div',cls,...nodes);

export function reviewQueue(root,{operator,confirm,refresh,counts}){
  let filter='pending',offset=0,token=0;
  const tabs=el('div',null,'admin-tabs filters'),list=el('div',null,'panel queue'),details=el('div',null,'panel evidence');
  const notice=el('p',null,'review-notice');
  notice.setAttribute('role','status');
  root.append(tabs,notice,strip('columns review-columns',list,details));
  async function request(path,change,binary=false){
    const response=await api('city/admin/reports'+path,{profile:operator,json:change});
    if(response.status===401||response.status===403){
      if(list.isConnected){root.replaceChildren();refresh();}
      throw Error(t('登录已失效'));
    }
    await checked(response);
    return binary?response.arrayBuffer():response.json();
  }
  function fail(error){
    notice.textContent=error instanceof TypeError?t('暂时无法连接服务器'):error.message;
  }
  async function load(message='',focus=null){
    const turn=++token;
    notice.textContent=t('正在读取…');
    list.replaceChildren();
    details.replaceChildren();
    try{
      const data=await request('/'+filter+'/'+offset);
      if(!list.isConnected||turn!==token)return;
      const {pending,appealed,total}=data.counts;
      counts(Number(pending)+Number(appealed));
      tabs.replaceChildren();
      for(const [key,label,n] of [['pending','待审核',pending],['appealed','待复核',appealed],['closed','处理记录',total-pending-appealed]]){
        const btn=button(t(label)+' '+(n||0),()=>{filter=key;offset=0;load();});
        btn.setAttribute('aria-pressed',String(filter===key));
        tabs.append(btn);
      }
      notice.textContent=message;
      list.append(heading('album',t('举报队列')),patrol());
      const entries=el('div',null,'list');
      list.append(entries);
      for(const item of data.rows){
        const btn=button('',()=>select(item,btn,true));
        btn.append(strip('user',el('b',t(TYPES[item.kind])+' · '+item.title),
          el('code',date(item.at)+' · '+t('{n} 条举报',{n:item.n}))));
        if(item.urgent)btn.append(el('small',t('紧急'),'urgent'));
        entries.append(btn);
      }
      const pager=el('div',null,'admin-tabs');
      if(offset)pager.append(button(t('上一页'),()=>{offset-=pageSize;load();}));
      if(data.more)pager.append(button(t('下一页'),()=>{offset+=pageSize;load();}));
      list.append(pager);
      if(!data.rows.length&&offset){offset-=pageSize;return load(message);}
      if(!data.rows.length)list.append(el('p',t('暂无记录')));
      details.append(heading('album',t('审核详情')),el('p',t('选择一条记录查看证据。处理理由会向当事人展示。')));
      if(focus)await select({id:focus},entries.children[data.rows.findIndex(r=>r.id===focus)],true);
    }catch(error){if(turn===token)fail(error);}
  }

  function patrol(){
    const section=el('details',null,'patrol');
    const content=el('div');
    section.append(el('summary',t('巡查公开作品')),content);
    section.ontoggle=async()=>{
      if(!section.open)return;
      content.replaceChildren(el('p',t('正在读取…')));
      try{
        const items=await request('/catalog');
        if(!section.isConnected)return;
        const search=el('input'),options=el('select'),reason=el('input'),info=el('p',null,'record');
        search.type='search';
        search.placeholder=t('搜索名称或作品 ID');
        search.setAttribute('aria-label',search.placeholder);
        options.setAttribute('aria-label',t('公开作品'));
        reason.maxLength=400;
        reason.placeholder=t('发起审核的原因');
        reason.setAttribute('aria-label',reason.placeholder);
        const inspect=button(t('发起审核'),async()=>{
          if(!reason.value.trim()){reason.focus();return;}
          inspect.disabled=true;
          try{
            const {kind,target,stamp,point}=items[options.value];
            const {id}=await request('/inspect',{kind,target,stamp,point,detail:reason.value});
            if(!section.isConnected)return;
            filter='pending';
            offset=0;
            await load('',id);
          }catch(error){info.textContent=error.message;}
          finally{inspect.disabled=false;}
        });
        options.onchange=()=>{
          const item=items[options.value];
          info.textContent=item?[item.title,item.target,item.point].filter(Boolean).join(' · '):t('暂无记录');
          inspect.disabled=!item;
        };
        search.oninput=()=>{
          options.replaceChildren();
          items.forEach((item,i)=>{
            const label=t(TYPES[item.kind])+' · '+item.title;
            if((label+' '+item.target).toLowerCase().includes(search.value.trim().toLowerCase()))options.add(new Option(label,String(i)));
          });
          options.onchange();
        };
        search.oninput();
        content.replaceChildren(search,options,info,reason,inspect);
      }catch(error){content.replaceChildren(el('p',error.message));}
    };
    return section;
  }
  async function select(item,btn,scroll){
    const turn=++token;
    if(btn)for(const entry of btn.parentElement.children)entry.setAttribute('aria-pressed',String(entry===btn));
    notice.textContent='';
    details.replaceChildren(el('p',t('正在读取…')));
    try{
      const report=await request('/'+item.id);
      if(turn!==token||!details.isConnected)return;
      render(report);
      if(scroll&&matchMedia('(max-width: 720px)').matches)details.scrollIntoView({block:'start'});
    }catch(error){if(turn===token)fail(error);}
  }

  function evidence(item){
    const data=item.evidence;
    const block=el('div',null,'proof');
    if(item.kind==='world'){
      block.append(el('b','V'+data.version+' · '+(data.author||'')),el('p',data.description));
      const preview=button(t('查看地图素材'),async()=>{
        preview.disabled=true;
        try{
          const bytes=await request('/'+item.id+'/map',undefined,true);
          if(!preview.isConnected)return;
          const {map,files}=unpackMap(bytes);
          const show=el('select');
          show.setAttribute('aria-label',t('地图素材'));
          for(const key of Object.keys(files))if(key.endsWith('.png'))show.add(new Option(key,key));
          show.value=map.background;
          let image=el('img');
          show.onchange=()=>{
            const url=URL.createObjectURL(new Blob([files[show.value]],{type:'image/png'}));
            const img=new Image();
            img.onload=img.onerror=()=>URL.revokeObjectURL(url);
            img.src=url;
            image.replaceWith(img);
            image=img;
          };
          preview.replaceWith(show,image);
          show.onchange();
          block.append(el('p',map.points.map(p=>p.label).join(' · ')));
        }catch(error){fail(error);preview.disabled=false;}
      });
      block.append(preview);
    }
    if(item.kind==='set')block.append(el('p',data.words.map((word,i)=>[word,data.translations?.[i]].filter(Boolean).join(' / ')).join(' · ')));
    if(item.kind==='chat')block.append(el('time',date(data.at)),el('p',data.text));
    if(data.pixels){
      const canvas=el('canvas');
      renderArt(canvas,data.pixels);
      block.append(el('code',data.point||data.player),canvas);
    }
    if(data.sprite){
      if(item.kind==='workshopSkin'){
        block.append(el('b',data.frameWidth+' × '+data.frameHeight+' · '+t('{count} 个动作',{count:data.actions.length})));
        if(data.actions.length)block.append(el('p',data.actions.map(a=>a.name).join(' · ')));
      }
      const img=el('img');img.src=data.sprite;img.alt=t('自定义皮肤');block.append(img);
    }
    return block;
  }
  function render(item){
    details.replaceChildren(heading('album',t('审核详情')),el('h3',t(TYPES[item.kind])+' · '+item.title),el('code',item.id),
      el('p',t(STATES[item.state])+' · '+(item.guest?t('游客（仅当前连接）'):item.account)),el('code',item.target),evidence(item));
    for(const flag of item.flags)details.append(strip('record',el('b',(flag.staff?t('巡查公开作品'):t(REASONS[flag.reason]))+' · '+date(flag.at)),
      ...(flag.staff?[el('code',flag.staff)]:[]),el('p',flag.detail)));
    for(const step of item.reviews)details.append(strip('record',el('b',t(ACTIONS[step.action])+' · '+date(step.at)),
      el('code',step.action==='appeal'?t('当事人'):step.actor),el('p',step.note)));
    const actions=decisions(item);
    if(!actions.length)return;
    const choice=el('select');
    choice.setAttribute('aria-label',t('处理方式'));
    for(const key of actions)choice.add(new Option(t(ACTIONS[key]),key));
    const input=el('textarea');
    input.placeholder=t('处理理由（必填，请勿包含举报人信息）');
    input.setAttribute('aria-label',t('处理理由'));
    input.maxLength=400;
    const hint=el('p',null,'warn');
    const blockHints={
      world:'下架此地图并关闭全服使用相同地图包的房间。相同地图包不可开房、公开下载或重传，作者仍可导出。',
      set:'下架此词集。全服词条和译文相同的副本将无法选用、导入或重传，相关对局立即结束。',
      workshopSkin:'下架此皮肤。全服相同 PNG 将无法穿戴、导入或重传，正在穿戴的玩家会换回内置造型。'
    };
    choice.onchange=()=>{hint.textContent=t(({remove:item.kind==='workshopSkin'?
      '撤回这件皮肤，禁止作者再次公开。已导入的副本和其他皮肤不受影响。':'将立即结束相关房间或词集对局。原作保留，作者可申诉。',
      block:blockHints[item.kind],freeze:'暂停该账号发布、更新和上传画作。',
      release:item.penalty==='block'?'解除后，原作仍需作者重新发布，其他副本恢复原有权限。':'解除限制后，已下架作品仍需作者重新发布。',
      dismiss:'结束审核，不采取限制。',uphold:'本次申诉将结案，原限制继续生效。'})[choice.value]||'限制将立即生效，直至管理员解除。');};
    choice.onchange();
    const submit=button(t('确认处理'),async()=>{
      if(!input.value.trim()){input.focus();hint.textContent=t('请填写 1 至 400 字的说明');return;}
      const action=choice.value,note=input.value.trim();
      if(!await confirm(t(ACTIONS[action])+'？',item.title+'\n'+hint.textContent+'\n'+note)||!submit.isConnected)return;
      root.inert=true;
      try{
        await request('',{id:item.id,revision:item.revision,action,note});
        if(list.isConnected)await load(t('审核结果已保存'));
      }catch(error){hint.textContent=error.message;fail(error);}
      finally{root.inert=false;}
    },'primary');
    details.append(el('h3',t('处理方式')),choice,input,hint,submit);
  }
  load();
}
