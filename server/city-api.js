import { randomBytes } from 'node:crypto';
import { digest } from './skin-image.js';
import { buildCreatorKit, KIT_NAME } from './creator-kit.js';
import { MAX_MAP_BYTES, unpackMap } from '../shared/owmap.js';
import { mapSnapshots } from './map-snapshots.js';
import { LIMITS, validateAvatar } from '../shared/avatar.js';
import { MAP_LIMIT } from './catalog.js';
import { WORD_SET_LIMIT, describeSet } from './words.js';
import { owns } from './rooms.js';
import { clean } from './validation.js';
import { avatarPng, guestKey } from './player.js';
import { broadcast } from './presence.js';
import { planError,FREE,PLUS } from './plans.js';
import { commit,describeWorld,newWorld,packageBytes,revise,snapshot,storePackage } from './revisions.js';
import { validOrigin,readBody,readJson,jsonResponse,attachment } from './http.js';

export function createCityApi({auth,adminIds,simulation,plans,ledger,mod,clients,lobby,catalog,retire,wordsChanged}){
  const {dist,directory,levels,archives,wordSets,incomplete}=catalog;
  const {rooms,listRooms,listMaps,canRead}=lobby;
  const {holds}=ledger;
  const preview=mapSnapshots(directory,auth,mod);
  let kit;
  let publishing=0,pendingSlots=0;

  function creations(owner) {
    const worlds = [];
    // Blocked copies stay in the owner's library for export and still count
    // toward storage limits, even though they cannot be used in rooms.
    const owned=wordSets.owned(owner);
    const sets=owned.filter(s=>!holds.has(s.id)).map(s=>({...describeSet(s),
      ...(s.visibility==='private'&&{visibility:'private'}),...(mod.blocked(s)&&{blocked:true})}));
    const usage = {worldCount:0,publicCount:0,privateCount:0,totalBytes:0,maxBytes:0,wordSetCount:sets.length};
    // The catalog is keyed by map ID, independent of live room instances.
    for (const level of levels.values()) {
      if (level.official || !owns(level,owner)) continue;
      const {id,visibility,sizeBytes,map:{name,arrival}} = level;
      worlds.push({id,name,visibility,sizeBytes,arrival,...(mod.blocked(level)&&{blocked:true})});
      usage.worldCount++;
      if (visibility==='private') usage.privateCount++;
      else usage.publicCount++;
      usage.totalBytes+=sizeBytes;
      usage.maxBytes=Math.max(usage.maxBytes,sizeBytes);
    }
    const archived=[...archives.values()].filter(level=>owns(level,owner))
      .map(level=>({id:level.id,name:level.map.name,visibility:level.visibility,sizeBytes:level.sizeBytes,
        archivedAt:level.archivedAt,...(mod.blocked(level)&&{blocked:true})}));
    const archivedSets=owned.filter(s=>holds.has(s.id))
      .map(s=>({...describeSet(s),visibility:s.visibility??'public',archivedAt:holds.get(s.id).at,reason:holds.get(s.id).reason,
        ...(mod.blocked(s)&&{blocked:true})}));
    for(const item of archived)if(holds.has(item.id))item.reason=holds.get(item.id).reason;
    return {worlds,archived,wordSets:sets,usage,...(archivedSets.length&&{archivedSets}),
      ...(simulation&&{plan:plans.status(owner)})};
  }

  function dashboard(operator){
    const accounts=auth.accounts().map(({id,label,owner})=>{
      const {usage,archived,archivedSets=[],plan}=creations(owner);
      return {id,label,usage:plans.broken(owner)?null:usage,archived:archived.length,
        archivedSets:archivedSets.length,plan,admin:adminIds.has(id)};
    });
    const worlds=[...levels.values()].filter(l=>!l.official);
    const all=[...worlds,...archives.values()];
    return {operator,accounts,simulation,emailEnabled:auth.emailEnabled,pendingReviews:mod.pending(),tiers:{free:FREE,plus:PLUS},audit:ledger.audit(),stats:{
      rooms:rooms.size,online:clients.size,maps:levels.size,mapLimit:MAP_LIMIT,worlds:worlds.length,
      sets:wordSets.count(),setLimit:WORD_SET_LIMIT,archived:archives.size,errors:incomplete.size,
      bytes:worlds.reduce((n,l)=>n+l.sizeBytes,0),archiveBytes:[...archives.values()].reduce((n,l)=>n+l.sizeBytes,0),
      historyBytes:all.reduce((n,l)=>n+l.history.reduce((sum,v)=>sum+v.sizeBytes,0),0)
    }};
  }

  async function handle(req,res,path){
    plans.tick();
    const user=auth.session(req);
    const reserve=(simulation||adminIds.size>0) && user && req.method==='POST' &&
      !path.startsWith('/api/city/admin')&&!path.endsWith('/preview');
    if(reserve && plans.busy.has(user.owner)){
      res.setHeader('Retry-After','1');
      return jsonResponse(res).fail(429,'正在保存，请稍后再试');
    }
    if(reserve)plans.busy.add(user.owner);
    const timeout=reserve && setTimeout(()=>req.destroy(),60000).unref();
    try{
      await dispatch(req,res,path,user);
    }catch(error){
      if(req.aborted)return;
      if(!error.status)throw error;
      if(error.original&&mod.sharedSkin(error.original))
        return jsonResponse(res).reply(409,{error:error.message,original:error.original});
      jsonResponse(res).fail(error.status,error.message);
    }finally{
      if(reserve){
        clearTimeout(timeout);
        plans.busy.delete(user.owner);
        plans.tick();
      }
    }
  }

  async function dispatch(req,res,path,user) {
    const {reply,fail}=jsonResponse(res);
    if (!validOrigin(req)) return fail(403,'请求来源不匹配');
    // A stale tab may share cookies with a newly signed-in account. This
    // optional precondition can only reject a request, never authorize one.
    const expected=req.headers['x-profile-id'];
    if (expected && expected!==user?.profileId) return fail(401,'登录已失效');
    const reading=req.method==='GET' || req.method==='HEAD';
    const context={req,res,path,user,reading,reply,fail};
    if(path==='/api/city/admin'||path.startsWith('/api/city/admin/'))return admin(context);
    if(path.startsWith('/api/city/me/'))return account(context);
    return reading?download(context):publish(context);
  }

  async function admin({req,res,path,user,reading,reply,fail}){
    if(!user)return fail(401,'登录已失效');
    if(!adminIds.has(user.profileId))return fail(403,'仅管理员可访问');
    if(reading){
      if(path==='/api/city/admin')return reply(200,dashboard(user.profileId));
      if(path==='/api/city/admin/reports/catalog')return reply(200,mod.catalog());
      const queue=/^\/api\/city\/admin\/reports\/(pending|appealed|closed)\/(\d{1,7})$/.exec(path);
      if(queue)return reply(200,mod.list(queue[1],Number(queue[2])));
      const item=/^\/api\/city\/admin\/reports\/([a-f0-9-]{36})(\/map)?$/.exec(path);
      if(!item)return fail(404,'举报记录不存在');
      if(!item[2])return reply(200,mod.details(item[1]));
      const {id,version}=mod.mapEvidence(item[1]);
      const bytes=await packageBytes(directory,id,version);
      if(!auth.active(user))return fail(401,'登录已失效');
      res.writeHead(200,{'Cache-Control':'private, no-store','Content-Type':'application/octet-stream'});
      return res.end(bytes);
    }
    if(req.method!=='POST'||!req.headers.origin||req.headers['content-type']!=='application/json')
      return fail(403,'请求来源不匹配');
    const body=await readJson(req,8192);
    if(!body)return fail(400,'请求格式无效');
    if(!auth.active(user))return fail(401,'登录已失效');
    if(path==='/api/city/admin/email-invites'){
      const result=auth.inviteEmail(body?.email,user.profileId);
      if(!result)return fail(400,'请输入有效的邮箱地址');
      return reply(result.added?201:200,result);
    }
    if(path==='/api/city/admin/reports/inspect')return reply(200,{id:mod.inspect(user.profileId,body)});
    if(path==='/api/city/admin/reports'){
      mod.review(user.profileId,body);
      return reply(200,{ok:true});
    }
    if(path!=='/api/city/admin')return fail(404,'举报记录不存在');
    const account=auth.accounts().find(row=>row.id===body?.id);
    if(!account)return fail(404,'账号不存在');
    plans.tick();
    plans.change(account.owner,user.profileId,body);
    return reply(200,dashboard(user.profileId));
  }

  async function account(context){
    const {req,path,user,reading,reply,fail}=context;
    if(!user)return fail(401,'登录已失效');
    if(!reading && (req.method!=='POST'||!req.headers.origin))return fail(403,'请求来源不匹配');
    if(path==='/api/city/me/appearance')return appearance(context);
    const skin=/^\/api\/city\/me\/skins\/([a-f0-9]{64})(?:\/(public|private|thumbnail))?$/.exec(path);
    if(skin&&!reading&&skin[2]&&skin[2]!=='thumbnail'){
      const on=skin[2]==='public';
      if(on){
        mod.upload(user.owner);
        if(mod.denied(user.owner,'skin'))return fail(403,'自定义皮肤已停用');
        const row=auth.skinInfo(user.owner,skin[1]);
        if(!row)return fail(404,'皮肤不存在');
        mod.verifySkin(user.owner,skin[1],true,row.image);
      }
      return auth.shareSkin(user.owner,skin[1],on)?reply(200,{ok:true}):fail(404,'皮肤不存在');
    }
    if(reading&&skin&&(!skin[2]||skin[2]==='thumbnail')){
      const row=auth.skinInfo(user.owner,skin[1]);
      if(!row)return fail(404,'皮肤不存在');
      if(skin[2])return thumbnail(req,context.res,row.image);
      skinHeaders(context.res,row);
      const data=auth.skin(user.owner,skin[1]);
      return data?reply(200,data):fail(404,'皮肤不存在');
    }
    const importSkin=/^\/api\/city\/me\/import\/skins\/([a-f0-9]{64})$/.exec(path);
    if(!reading&&importSkin){
      const source=mod.sharedSkin(importSkin[1]);
      if(!source)return fail(404,'皮肤不存在');
      mod.upload(user.owner);
      if(mod.denied(user.owner,'skin'))return fail(403,'自定义皮肤已停用');
      if(!auth.importSkin(user.owner,importSkin[1]))return fail(409,'已导入');
      return reply(201,{ok:true});
    }
    const importSet=/^\/api\/city\/me\/import\/word-sets\/(ws-[a-f0-9]{16})$/.exec(path);
    if(!reading&&importSet)return addWords(context,importSet[1]);
    if(!reading&&path==='/api/city/me/appeal'){
      if(req.headers['content-type']!=='application/json')return fail(400,'无法申诉');
      const body=await readJson(req,4096);
      if(!body)return fail(400,'无法申诉');
      if(!auth.active(user))return fail(401,'登录已失效');
      mod.review(user.owner,body,true);
      return reply(200,{ok:true});
    }
    const priority=/^\/api\/city\/me\/prefer\/((?:ws|ow)-[a-f0-9]+)\/(on|off)$/.exec(path);
    if(!reading && priority){
      plans.prefer(user.owner,priority[1],priority[2]==='on');
      return reply(200,{ok:true});
    }
    const words=/^\/api\/city\/me\/word-sets\/(ws-[a-f0-9]{16})(?:\/(archive|publish|public|private))?$/.exec(path);
    if(words){
      const set=wordSets.stored(words[1]);
      if(set?.owner!==user.owner)return fail(404,'词集不存在');
      if(!reading){
        if(words[2]==='public'||words[2]==='private'){
          try{
            await wordSets.visibility(set,words[2],()=>{
              if(!auth.active(user))throw planError('登录已失效',401);
              if(holds.has(set.id))throw planError('账号状态已变化，请刷新');
              if(words[2]==='public')mod.verify(user.owner,set);
            });
          }catch(error){
            if(error.status)throw error;
            return fail(error.code?500:409,error.code?'词集保存失败，请重试':error.message);
          }
          wordsChanged(set.id);
          return reply(200,{ok:true});
        }
        const publish=words[2]==='publish';
        if(!words[2]||publish!==holds.has(set.id)||(!simulation&&!publish))return fail(409,'账号状态已变化，请刷新');
        if(publish){
          if(mod.removed(set.id))return fail(403,'作品已下架，可在账号中申诉');
          mod.verify(user.owner,set);
          plans.check(user.owner,'set');
          if(wordSets.full())return fail(429,'词集数量已达上限');
        }
        plans.hold(user.owner,set.id,publish?null:'manual');
        wordsChanged(set.id);
        return reply(200,{ok:true});
      }
      if(words[2])return fail(405,'请求方式无效');
      const {name,languages,words:entries,translations}=set;
      return reply(200,{name,languages,words:entries,translations});
    }
    const match=/^\/api\/city\/me\/worlds\/(ow-[0-9a-f]{12})(?:\/(update|archive|publish|public|private|restore|map|art|preview)(?:\/(\d+))?)?$/.exec(path);
    if(match)return manageWorld(context,match);
    if (reading && path === '/api/city/me/creations') {
      if (incomplete.has(null) || incomplete.has(user.owner)) return fail(503,'作品数据暂时无法完整读取');
      const skins=auth.skins(user.owner);
      for(const skin of skins){
        if(mod.removedSkin(user.owner,skin.id))skin.reason='moderation';
        const {image}=skin;
        delete skin.image;
        if(mod.blockedSkin(image)){
          skin.blocked=true;
          skin.wearing=false;
        }
      }
      return reply(200,{...creations(user.owner),...(skins.length&&{skins}),...mod.mine(user.owner),...(adminIds.has(user.profileId)&&{admin:true})});
    }
    return reading?fail(404,'地图不存在'):fail(405,'请求方式无效');
  }

  async function appearance({req,res,user,reading,reply,fail}){
    const {owner}=user;
    function current(selected){
      if(!selected)return null;
      const {color,wearing,skinId}=selected;
      const row=auth.skinInfo(owner,skinId);
      skinHeaders(res,row);
      return {color,wearing:!!wearing&&!mod.blockedSkin(row?.image),custom:auth.skin(owner,skinId)};
    }
    if(reading)return reply(200,current(auth.selection(owner)));
    if(req.headers['content-type']!=='application/json')return fail(400,'请求格式无效');
    const body=await readJson(req,LIMITS.avatarPackageBytes+1024);
    if(!auth.active(user))return fail(401,'登录已失效');
    if(!body||typeof body.color!=='string'||!/^#[0-9a-f]{6}$/i.test(body.color)||typeof body.wearing!=='boolean')
      return fail(400,'角色信息无效');
    let previous=auth.selection(owner);
    const initial=body.initial===true;
    if(initial&&previous?.skinId)return reply(200,current(previous));
    const name=initial?null:clean(body.name,20);
    if(!name&&!initial)return fail(400,'请输入昵称');
    // A reference is scoped to this account and this exact metadata revision.
    // Nickname, color and outfit selection can skip PNG reads and validation.
    let ref=auth.skinInfo(owner,previous?.skinId);
    if(body.skinId!==undefined){
      if(typeof body.skinId!=='string'||!/^[a-f0-9]{64}$/.test(body.skinId)||typeof body.revision!=='string'||initial)
        return fail(400,'角色信息无效');
      ref=auth.skinRef(owner,body.skinId,body.revision);
    }
    let custom=null,prepared;
    if(body.custom!=null){
      const input=body.custom;
      if(body.skinId&&input.sprite===undefined&&typeof input==='object')input.sprite=auth.skin(owner,ref.id).sprite;
      const checked=validateAvatar(input);
      if(!checked.ok)return fail(400,checked.errors[0]);
      const {sprite,...meta}=checked.value;
      const png=Buffer.from(sprite.slice(22),'base64');
      const normalized='data:image/png;base64,'+png.toString('base64');
      const image=digest(normalized);
      if(ref?.image!==image||ref.data!==JSON.stringify(meta)){
        mod.upload(owner);
        if(mod.denied(owner,'skin'))return fail(403,'自定义皮肤已停用');
        if(meta.frameWidth>plans.avatarFrame(owner))return fail(403,'128 × 128 角色需要 Plus 会员');
        custom={...meta,sprite:normalized};
        mod.verifySkin(owner,image,false);
        const pending=auth.prepareImage(image,png,meta);
        if(pending){
          prepared=await pending;
          // Other tabs can save or sign out while the worker is decoding.
          if(!auth.active(user))return fail(401,'登录已失效');
          previous=auth.selection(owner);
          if(initial&&previous?.skinId)return reply(200,current(previous));
          ref=body.skinId?auth.skinRef(owner,body.skinId,body.revision):auth.skinInfo(owner,previous?.skinId);
          mod.upload(owner);
          if(mod.denied(owner,'skin'))return fail(403,'自定义皮肤已停用');
          if(meta.frameWidth>plans.avatarFrame(owner))return fail(403,'128 × 128 角色需要 Plus 会员');
          mod.verifySkin(owner,image,false);
        }
      }
    }
    const {color,wearing}=initial&&previous?previous:body;
    if(wearing){
      if(!custom&&!ref)return fail(400,'角色信息无效');
      if(mod.denied(owner,'skin'))return fail(403,'自定义皮肤已停用');
      if((custom??ref).frameWidth>plans.avatarFrame(owner))return fail(403,'128 × 128 角色需要 Plus 会员');
    }
    if(body.visibility!==undefined){
      if(initial||!(body.custom||body.skinId)||!wearing||!['public','private'].includes(body.visibility))return fail(400,'可见性无效');
      if(body.visibility==='public')mod.upload(owner);
    }
    const saved=auth.saveAppearance(owner,{color,wearing,custom,prepared},name,body.visibility,ref,
      row=>mod.verifySkin(owner,row.id,body.visibility==='public',row.image));
    if(!saved)return fail(429,'请求过于频繁，请稍后再试');
    if(initial)return reply(200,current(auth.selection(owner)));
    skinHeaders(res,saved);
    return reply(200,{name});
  }

  function skinHeaders(res,row){
    if(!row?.id)return;
    res.setHeader('X-Skin-Id',row.id);
    res.setHeader('X-Skin-Revision',digest(row.data));
  }
  function thumbnail(req,res,id){
    const bytes=auth.thumbnail(id);
    if(!bytes)return jsonResponse(res).fail(404,'皮肤不存在');
    const tag='"'+digest(bytes)+'"';
    res.setHeader('ETag',tag);
    res.setHeader('Cache-Control','private, no-cache');
    if(req.headers['if-none-match']===tag){res.writeHead(304);return res.end();}
    res.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length});
    res.end(req.method==='HEAD'?undefined:bytes);
  }

  async function manageWorld(context,match){
    const {req,res,user,reading,reply,fail}=context;
    const [,id,action,number]=match;
    const level=levels.get(id)??archives.get(id);
    if(!level || !owns(level,user.owner))return fail(404,'地图不存在');
    const index=Number(number)-1;
    const version=index===level.history.length?snapshot(level):level.history[index];
    const active=()=>auth.active(user);
    if(action==='preview'&&!number)return preview(context,level);
    if(reading){
      if(!action){
        const data=describeWorld(level);
        if(simulation)data.versions.forEach((v,i)=>{v.canRestore=plans.canRestore(level,i);});
        return reply(200,data);
      }
      if(!version)return fail(404,'版本不存在');
      if(action==='art')return reply(200,{id,version:index+1,art:version.art});
      if(action!=='map')return fail(405,'请求方式无效');
      try{
        const bytes=await packageBytes(directory,id,version);
        if(!active())return fail(401,'登录已失效');
        return attachment(req,res,id+'-v'+number+'.owmap',bytes);
      }catch{return fail(503,'版本读取失败');}
    }
    if(!['update','archive','publish','public','private','restore'].includes(action) ||
      (action==='restore')!==!!number)return fail(405,'请求方式无效');
    if(action==='restore' && !level.history[index])return fail(404,'版本不存在');
    function checkSize(size){
      if(mod.removed(id))throw planError('作品已下架，可在账号中申诉',403);
      if(action!=='archive'&&action!=='private')mod.upload(user.owner);
      if(action==='restore' && !plans.canRestore(level,index))throw planError('仅模拟 Plus 可恢复最近 30 天内的 3 个旧版',403);
      if(action==='update'||action==='restore')plans.check(user.owner,'map',size,level.sizeBytes);
      if(action==='publish')plans.check(user.owner,'map',level.sizeBytes);
      if(action==='archive')plans.check(user.owner,'archive');
    }
    const publish=action==='publish';
    if(publish!==!!level.archivedAt || level.visibility===action)return fail(409,'世界状态已变化，请重新打开');
    if(level.changing || publishing>=2)return fail(429,'正在保存，请稍后再试');
    if(publish && levels.size+pendingSlots>=MAP_LIMIT)return fail(429,'地图空间已满或上传繁忙');
    level.changing=true;
    publishing++;
    if(publish)pendingSlots++;
    try{
      await level.saving;
      if(req.headers['if-match']!=='"'+level.stamp+'"')return fail(409,'世界状态已变化，请重新打开');
      checkSize(version?.sizeBytes??Number(req.headers['content-length']||0));
      let next;
      if(action==='update'||action==='restore'){
        const bytes=action==='update'?await readBody(req,MAX_MAP_BYTES):null;
        if(action==='update' && !bytes)return fail(413,'地图包过大');
        if(!active())return fail(401,'登录已失效');
        checkSize(bytes?.length??version.sizeBytes);
        next=await revise(directory,level,bytes,version);
      }else{
        next={...level,changing:false,saving:undefined};
        if(action==='archive')next.archivedAt=Date.now();
        else if(publish){
          await packageBytes(directory,id,level);
          delete next.archivedAt;
        }else next.visibility=action;
      }
      await commit(directory,next,()=>{
        checkSize(next.sizeBytes);
        if(['update','restore','publish','public'].includes(action))mod.verify(user.owner,next);
        return active();
      });
      if(publish && holds.has(id))plans.hold(user.owner,id,null);
      if(next.archivedAt){levels.delete(id);archives.set(id,next);}
      else{archives.delete(id);levels.set(id,next);}
      retire(level);
      if(level.visibility!==next.visibility){
        for(const room of rooms.values())if(room.level.id===id)
          broadcast(room,{type:'mapVisibility',visibility:next.visibility});
      }
      res.setHeader('X-Map-Hash',next.hash);
      return reply(200,describeWorld(next));
    }catch(error){
      if(error.status)throw error;
      if(!active())return fail(401,'登录已失效');
      if(action==='update' && !error.code)return fail(400,'无效的地图包');
      return fail(503,'版本保存失败，请重试');
    }finally{
      level.changing=false;
      publishing--;
      if(publish)pendingSlots--;
    }
  }

  async function download({req,res,path,user,reply,fail}){
    const key=user?.owner??guestKey(req.headers['x-owner']);
    if(['skins','word-sets','maps'].some(kind=>path==='/api/city/community/'+kind)){
      const params=new URL(req.url,'http://localhost').searchParams;
      const q=(params.get('q')??'').trim().toLowerCase();
      const target=params.get('target')??'';
      const offset=Number(params.get('offset')??0),limit=Number(params.get('limit')??24);
      if(!Number.isSafeInteger(limit)||limit<1||limit>60||!Number.isSafeInteger(offset)||offset<0||
        q.length>128||target&&!/^[a-f0-9]{64}$/.test(target))return fail(400,'请求格式无效');
      const query=params.size?{limit,offset,q,target}:null;
      let items;
      if(path.endsWith('/skins'))items=mod.sharedSkins(user?.owner,query);
      else{
        const maps=path.endsWith('/maps');
        items=maps?listMaps(key).filter(m=>m.visibility==='public'):
          wordSets.list().filter(set=>set.id!=='system').reverse();
        if(query){
          const aliases=new Set(params.getAll('official'));
          items=items.filter(item=>item.name.toLowerCase().includes(q)||item.official&&aliases.has(item.name))
            .slice(offset,offset+limit+1);
        }
        if(!maps){
          const imported=new Set(user?wordSets.owned(user.owner).map(s=>s.sourceId??s.id):[]);
          items=items.map(item=>{
            const set=wordSets.get(item.id);
            return {...item,owner:set.owner===user?.owner,imported:imported.has(set.sourceId??set.id)};
          });
        }
      }
      return reply(200,query?{items:items.slice(0,limit),more:items.length>limit}:items);
    }
    const skin=/^\/api\/city\/community\/skins\/([a-f0-9]{64})(\/thumbnail)?$/.exec(path);
    if(skin){
      const source=mod.sharedSkin(skin[1]);
      if(!source)return fail(404,'皮肤不存在');
      if(skin[2])return thumbnail(req,res,source.image);
      return reply(200,auth.skin(source.owner,source.id));
    }
    const official=/^\/api\/city\/official-previews\/([^/]+)\/[a-f0-9]{64}\.webp$/.exec(path);
    if(official){
      const level=levels.get(official[1]);
      if(!level?.official||level.visibility!=='public'||level.preview.url!==path)return fail(404,'暂无快照');
      return level.preview.send(req,res,fail);
    }
    const mapPreview=/^\/api\/city\/community\/maps\/(ow-[a-f0-9]{12})\/preview$/.exec(path);
    if(mapPreview){
      const level=levels.get(mapPreview[1]);
      const allowed=()=>level&&level.visibility==='public'&&levels.get(level.id)===level&&!mod.removed(level.id)&&!mod.blocked(level);
      if(!allowed())return fail(404,'地图不存在');
      return preview({req,res,reading:true,fail},level,allowed);
    }
    if(path.startsWith('/api/city/skins/')){
      const hash=/^\/api\/city\/skins\/([a-f0-9]{64})$/.exec(path)?.[1];
      const room=rooms.get(req.headers['x-room']);
      const members=room&&key&&hash?[...room.players.values()]:[];
      const wearer=members.find(p=>p.avatar?.hash===hash);
      if(!wearer||!members.some(p=>!p.offline&&p.owner===key))return fail(404,'角色图片不可用');
      const png=avatarPng(wearer.avatar);
      res.writeHead(200,{'Content-Type':'image/png','Content-Length':png.length,
        'Cache-Control':'private, max-age=86400, immutable','Cross-Origin-Resource-Policy':'same-origin'});
      return res.end(req.method==='HEAD'?undefined:png);
    }
    if (path === '/api/city/creator-kit') {
      if (!user) return fail(401,'请先登录再使用工坊');
      try {
        kit??=buildCreatorKit(dist);
        return attachment(req,res,KIT_NAME,await kit);
      } catch {
        kit=undefined;
        return fail(404,'创作工具包暂不可用');
      }
    }
    if (path === '/api/city/word-sets') return reply(200,wordSets.list(user?.owner));
    if (path === '/api/city/rooms') return reply(200,listRooms(key));
    if (path === '/api/city/maps') return reply(200,listMaps(key));
    const id = /^\/api\/city\/maps\/([^/]+)$/.exec(path)?.[1];
    const roomLevel=rooms.get(req.headers['x-room'])?.level;
    const level=roomLevel?.id===id && id ? roomLevel : levels.get(id);
    const readable=()=>level&&!mod.removed(id)&&canRead(level,key,req.headers['x-room']);
    if (!readable()) return fail(404,'地图不存在');
    try {
      const tag='"'+(level.hash??=digest(level.bytes))+'"';
      res.setHeader('ETag',tag);
      if(req.headers['if-none-match']===tag){
        res.writeHead(304,{'Cache-Control':level.official?'no-cache':'private, no-store'});
        return res.end();
      }
      const bytes = level.official?level.bytes:await packageBytes(directory,id,level);
      if(!readable())return fail(404,'地图不存在');
      return attachment(req,res,id+'.owmap',bytes,level.official);
    } catch { return fail(404,'地图资源暂不可用'); }
  }

  async function addWords({req,user,reply,fail},source){
    const owner=user.owner;
    const original=source&&wordSets.accessible(source);
    if(source&&!original)return fail(404,'词集不存在');
    const visibility=source?'private':req.headers['x-visibility']??'public';
    const check=set=>{
      if(!auth.active(user))throw planError('登录已失效',401);
      if(source&&wordSets.accessible(source)!==original)throw planError('词集不存在',404);
      mod.verify(owner,set);
      plans.check(owner,'set');
    };
    try{
      check();
      const bytes=!source&&await readBody(req,32768);
      if(!source&&!bytes)return fail(413,'词集文件过大');
      const data=original||JSON.parse(bytes.toString('utf8'));
      const wordSet=await wordSets.add(data,owner,check,visibility,original?.sourceId??source);
      wordsChanged(wordSet.id,false,true);
      return reply(201,wordSet);
    }catch(error){
      if(error.status)throw error;
      if(error instanceof SyntaxError)return fail(400,'词集格式无效');
      if(error.code)return fail(500,'词集保存失败，请重试');
      return fail(400,error.message);
    }
  }

  async function publish({req,res,path,user,reply,fail}){
    if (req.method !== 'POST') return fail(405,'请求方式无效');
    if (!user) return fail(401,'请先登录再使用工坊');
    if (!req.headers.origin) return fail(403,'缺少请求来源');
    const {owner}=user;
    if(path==='/api/city/word-sets')return addWords({req,user,reply,fail});
    mod.upload(owner);
    if (path !== '/api/city/maps') return fail(405,'请求方式无效');
    const visibility=req.headers['x-visibility'] ?? 'public';
    if (!['public','private'].includes(visibility)) return fail(400,'地图可见性无效');
    plans.check(owner,'map',Number(req.headers['content-length']||0));
    if (publishing >= 2 || levels.size+pendingSlots >= MAP_LIMIT) return fail(429,'地图空间已满或上传繁忙');
    publishing++;
    pendingSlots++;
    try {
      const bytes = await readBody(req,MAX_MAP_BYTES);
      if (!bytes) return fail(413,'地图包过大');
      plans.check(owner,'map',bytes.length);
      if (!auth.active(user)) return fail(401,'登录已失效');
      let map;
      try { ({map} = unpackMap(bytes)); }
      catch (error) { return fail(400,clean(error.message,150) || '无效的地图包'); }
      const id = 'ow-'+randomBytes(6).toString('hex');
      const level = newWorld(id,owner,visibility,map,bytes);
      mod.verify(owner,level);
      await storePackage(directory,level,bytes);
      await commit(directory,level,()=>{
        mod.verify(owner,level);
        plans.check(owner,'map',bytes.length);
        if(!auth.active(user))throw planError('登录已失效',401);
        return true;
      });
      levels.set(id,level);
      res.setHeader('X-Map-Hash',level.hash);
      return reply(201,{id});
    } catch(error) { if(error.status)throw error;return fail(500,'地图保存失败，请重试'); }
    finally { publishing--;pendingSlots--; }
  }

  return handle;
}
