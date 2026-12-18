import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { deflateSync } from 'node:zlib';
import { encodeSheet } from '../shared/avatar-png.js';
import WebSocket from 'ws';
import { createWorldServer } from '../server/world.js';
import { testLogin } from './login.js';

const sample=await readFile('docs/creator-kit/Courtyard.owmap');
const avatar=JSON.parse(await readFile('public/templates/avatar-actions.json','utf8'));
const art={title:'展品',pixels:'3'.repeat(1024)};
const outfit={name:'旅人',color:'#fb8436',wearing:true,custom:avatar,visibility:'public'};
const derivative=structuredClone(outfit);
derivative.custom.actions[0].fps=12;
const community={source:'community'};
async function start(t,persistenceDir=false,simulation=false){
  const {auth,login}=testLogin(),adminIds=new Set();
  const app=await createWorldServer({auth,adminIds,persistenceDir,simulation});
  const {port}=await app.listen(0,'127.0.0.1'),url='http://127.0.0.1:'+port;
  let stopped=false;
  async function stop(){if(!stopped)await app.close();stopped=true;}
  t.after(stop);
  const admin=await login(url),author=await login(url,'13800000002'),reader=await login(url,'13800000003');
  const identity=async headers=>(await (await fetch(url+'/api/auth/session',{headers})).json()).account.id;
  adminIds.add(await identity(admin));
  const api=(path,headers=author,body)=>fetch(url+'/api/city/'+path,{
    method:body===undefined?'GET':'POST',headers:{...headers,'Content-Type':'application/json'},
    body:body instanceof Uint8Array?body:JSON.stringify(body)
  });
  const view=async(path,headers=admin)=> (await api(path,headers)).json();
  const inspect=id=>view('admin/reports/'+id);
  async function review(id,action,revision,headers=admin,note='审核说明'){
    return api('admin/reports',headers,{id,action,note,revision:revision??(await inspect(id)).revision});
  }
  async function connect(headers={},room='studio',profile={}){
    const ws=new WebSocket(url.replace('http:','ws:')+'/ws-city',{headers});
    const queue=[];
    let wake;
    ws.on('message',raw=>{queue.push(JSON.parse(raw));wake?.();});
    await once(ws,'open');
    const send=data=>ws.send(JSON.stringify(data));
    async function next(type,match=()=>true){
      while(true){
        const i=queue.findIndex(m=>m.type===type&&match(m));
        if(i>=0)return queue.splice(i,1)[0];
        await new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>reject(Error('等待消息超时 '+type)),2500);
          wake=()=>{clearTimeout(timer);resolve();};
        });
      }
    }
    send({type:'join',room,mapFormat:'owmap',name:'作者',...profile});
    const welcome=await next('welcome');
    async function report(kind,target,extra={}){
      send({type:'report',room:welcome.room,kind,target,reason:'safety',detail:'说明',...extra});
      return next('reportResult');
    }
    return {send,next,welcome,report,ws};
  }
  return {stop,admin,author,reader,api,view,inspect,review,connect};
}

test('工坊举报仅接受公开作品，地图校验版本，房间与社区举报合并',async t=>{
  const a=await start(t);
  const {id}=await (await a.api('maps',a.author,sample)).json();
  const privateHeaders={...a.author,'X-Visibility':'private'};
  const secret=await (await a.api('maps',privateHeaders,sample)).json();
  const set=await (await a.api('word-sets',privateHeaders,{name:'私有',words:['苹果','香蕉','树莓']})).json();
  const reader=await a.connect(a.reader),author=await a.connect(a.author);
  const {stamp}= (await a.view('maps',{})).find(m=>m.id===id);
  assert.ok(stamp);
  assert.ok((await reader.report('world',id,{...community,stamp:'old'})).error);
  assert.ok((await reader.report('world','studio',community)).error);
  const privateStamp=(await a.view('me/worlds/'+secret.id,a.author)).stamp;
  assert.ok((await reader.report('world',secret.id,{...community,stamp:privateStamp})).error);
  assert.ok((await reader.report('set',set.id,community)).error);
  assert.ok((await reader.report('set','system',community)).error);
  assert.ok((await reader.report('art',id,{...community,stamp,point:'sail'})).error);
  assert.equal((await a.api('admin/reports/inspect',a.admin,{kind:'set',target:set.id,detail:'巡查'})).status,409);
  assert.match((await author.report('world',id,{...community,stamp})).error,/自己/);
  const report=await reader.report('world',id,{...community,stamp,title:'假标题'});
  assert.equal((await a.inspect(report.id)).title,'明亮小院');
  const visitor=await a.connect({},id);
  assert.equal((await visitor.report('world',id)).id,report.id);
  assert.equal((await a.inspect(report.id)).flags.length,2);
  assert.equal((await a.review(report.id,'remove')).status,200);
  assert.ok((await reader.report('world',id,{...community,stamp})).error);
});

test('重新压缩相同像素不能重复上架，替换动作帧后仍指向同一原作者',async t=>{
  const a=await start(t);
  const {frameWidth:size,columns,rows}=avatar;
  const width=columns*size,height=rows*size;
  const data=Buffer.alloc(width*height*4);
  data[3]=255;
  const firstAction=(rows-avatar.actions.length)*size*width*4;
  data[firstAction+3]=255;
  function sheet(level){
    const png=encodeSheet({width,height,data},raw=>deflateSync(raw,{level}));
    return 'data:image/png;base64,'+Buffer.from(png).toString('base64');
  }
  const publish=(user,name,sprite)=>a.api('me/appearance',user,{...outfit,name,custom:{...avatar,sprite}});
  const before=sheet(1),repacked=sheet(9);
  assert.notEqual(before,repacked);
  assert.equal((await publish(a.author,'橘子',before)).status,200);
  const [original]=await a.view('community/skins',{});
  const duplicate=await publish(a.reader,'雨天',repacked);
  assert.equal(duplicate.status,409);
  assert.equal((await duplicate.json()).original,original.id);
  data[firstAction]=255;
  assert.equal((await publish(a.reader,'雨天',sheet(9))).status,200);
  const [changed]=await a.view('community/skins',{});
  assert.equal(changed.derived,true);
  assert.equal(changed.originalAuthor,'橘子');
  assert.equal(changed.author,'雨天');
  assert.deepEqual(changed.source,{author:'橘子',name:avatar.name});
});

test('皮肤去重、署名、原作跳转与动作衍生版本在重启后保留',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ourworld-versions-'));
  let a=await start(t,dir);
  t.after(async()=>{await a.stop();await rm(dir,{recursive:true,force:true});});
  const publish=(user,data)=>a.api('me/appearance',user,data);
  const page=(query='')=>a.view('community/skins?limit=1'+query,a.reader);
  assert.equal((await publish(a.author,{...outfit,name:'小帆'})).status,200);
  const [card]=(await page()).items;
  assert.equal(card.originalAuthor,'小帆');
  const path='community/skins/'+card.id;
  const thumbnail=await a.api(path+'/thumbnail',{});
  assert.equal(thumbnail.headers.get('content-type'),'image/png');
  const bytes=Buffer.from(await thumbnail.arrayBuffer());
  assert.equal(bytes.readUInt32BE(16),64);
  assert.ok(bytes.length<avatar.sprite.length/4);
  assert.equal((await a.api('me/import/skins/'+card.id,a.reader,{})).status,201);
  const [copy]=(await a.view('me/creations',a.reader)).skins;
  assert.equal(copy.source.author,'小帆');
  const own='me/skins/'+copy.id;
  const clash=await a.api(own+'/public',a.reader,{});
  assert.equal(clash.status,409);
  assert.equal((await clash.json()).original,card.id);
  const changeName=structuredClone(outfit);
  changeName.custom.name='新名字';
  changeName.custom.actions[0].name='动作换名';
  const duplicate=await publish(a.reader,changeName);
  assert.equal(duplicate.status,409);
  assert.equal((await duplicate.json()).original,card.id);
  assert.equal((await a.view(own,a.reader)).name,avatar.name);
  const response=await a.api(own,a.reader);
  const ref={name:'微雨',skinId:copy.id,revision:response.headers.get('X-Skin-Revision'),wearing:true,color:outfit.color};
  assert.equal((await publish(a.reader,ref)).status,200);
  assert.equal((await publish(a.admin,ref)).status,409);
  const {sprite,...custom}=derivative.custom;
  assert.equal((await publish(a.reader,{...ref,custom,visibility:'public'})).status,200);
  assert.equal((await publish(a.reader,ref)).status,409);
  const {items:[edited],more}=await page();
  assert.equal(more,true);
  assert.equal(edited.author,'微雨');
  assert.equal(edited.originalAuthor,'小帆');
  assert.equal(edited.derived,true);
  assert.equal(edited.source.name,avatar.name);
  assert.equal((await page('&offset=1')).items[0].id,card.id);
  assert.equal((await page('&target='+card.id)).items[0].id,card.id);
  assert.deepEqual((await page('&q=unmatched')).items,[]);
  assert.equal((await a.api('community/skins?limit=9999')).status,400);
  assert.equal((await a.api('me/import/skins/'+card.id,a.reader,{})).status,201);
  assert.equal((await a.view('me/creations',a.reader)).skins.length,2);
  assert.equal((await a.api(own+'/private',a.author,{})).status,200);
  assert.equal((await a.api(path+'/thumbnail',{'If-None-Match':thumbnail.headers.get('etag')})).status,404);
  const second=(await a.view('me/creations',a.reader)).skins.find(s=>s.id!==copy.id);
  const hidden=await a.api('me/skins/'+second.id+'/public',a.reader,{});
  assert.equal(hidden.status,409);
  assert.equal((await hidden.json()).original,undefined);
  await a.stop();
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(join(dir,'accounts.sqlite'));
  try{
    assert.equal(db.prepare('SELECT COUNT(*) n FROM skin_images').get().n,1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM skins WHERE data LIKE '%base64%'").get().n,0);
  }finally{db.close();}
  a=await start(t,dir);
  assert.equal((await page()).items[0].originalAuthor,'小帆');
  assert.deepEqual(await a.view(own,a.reader),derivative.custom);
  assert.deepEqual((await a.view('me/appearance',a.reader)).custom,derivative.custom);
});

test('工坊皮肤按公开版本取证，下架仅撤回该件，旧链接、导入和再次公开均受限',async t=>{
  const a=await start(t);
  assert.equal((await a.api('me/appearance',a.author,outfit)).status,200);
  const reader=await a.connect(a.reader),author=await a.connect(a.author);
  const [skin]=await a.view('community/skins',{});
  const [mine]=(await a.view('me/creations',a.author)).skins;
  assert.equal(skin.skinId,undefined);
  assert.ok((await reader.report('workshopSkin',mine.id,community)).error);
  assert.match((await author.report('workshopSkin',skin.id,community)).error,/自己/);
  const first=await reader.report('workshopSkin',skin.id,{...community,sprite:'伪造'});
  assert.deepEqual((await a.inspect(first.id)).evidence,avatar);
  const renamed={...outfit,custom:{...avatar,name:'改名后的皮肤'}};
  assert.equal((await a.api('me/appearance',a.author,renamed)).status,200);
  assert.ok((await reader.report('workshopSkin',skin.id,community)).error);
  assert.equal((await a.review(first.id,'block')).status,409);
  const [latest]=await a.view('community/skins',{});
  assert.notEqual(latest.id,skin.id);
  assert.equal((await a.api('me/import/skins/'+latest.id,a.reader,{})).status,201);
  const report=await reader.report('workshopSkin',latest.id,community);
  assert.match((await reader.report('workshopSkin',latest.id,community)).error,/已举报/);
  assert.equal((await a.review(report.id,'skin')).status,409);
  assert.equal((await a.review(report.id,'remove')).status,200);
  assert.deepEqual(await a.view('community/skins',{}),[]);
  assert.equal((await a.api('community/skins/'+latest.id,{})).status,404);
  assert.equal((await a.api('me/import/skins/'+latest.id,a.admin,{})).status,404);
  const path='me/skins/'+mine.id;
  assert.equal((await a.api(path+'/public',a.author,{})).status,403);
  assert.equal((await a.api('me/appearance',a.author,outfit)).status,403);
  assert.equal((await a.view(path,a.author)).name,renamed.custom.name);
  assert.equal((await a.view('me/creations',a.author)).skins[0].reason,'moderation');
  assert.equal((await a.api(path+'/public',a.reader,{})).status,409);
  assert.equal((await a.api('me/appearance',a.reader,derivative)).status,200);
  assert.equal((await a.review(report.id,'release')).status,200);
  assert.equal((await a.view('me/creations',a.author)).skins[0].visibility,'private');
  assert.equal((await a.api(path+'/public',a.author,{})).status,200);
  assert.equal((await a.api('community/skins/'+latest.id,{})).status,404);
});

test('巡查封锁工坊皮肤阻止全服同图穿戴与重传，重启及申诉期间仍生效，解除后原作需重新公开',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ourworld-skin-block-'));
  let a=await start(t,dir);
  t.after(async()=>{await a.stop();await rm(dir,{recursive:true,force:true});});
  assert.equal((await a.api('me/appearance',a.author,outfit)).status,200);
  assert.equal((await a.api('me/appearance',a.reader,derivative)).status,200);
  const [mine]=(await a.view('me/creations',a.author)).skins;
  const source=(await a.view('community/skins',a.author)).find(s=>s.owner);
  const entry=(await a.view('admin/reports/catalog')).find(s=>s.target===source.id);
  assert.equal(entry.kind,'workshopSkin');
  const {id}=await (await a.api('admin/reports/inspect',a.admin,{...entry,detail:'巡查'})).json();
  const user=await a.connect(a.reader,'studio',{avatar}),guest=await a.connect();
  const hash=user.welcome.players[0].avatar.hash;
  assert.equal((await a.review(id,'block',1,a.author)).status,403);
  assert.equal((await a.review(id,'block')).status,200);
  await user.next('skinBlocked');
  const update=await guest.next('players',msg=>msg.players?.some(p=>p.id===user.welcome.id));
  assert.equal(update.players[0].avatar,undefined);
  assert.equal((await a.api('skins/'+hash,{...a.reader,'X-Room':user.welcome.room})).status,404);
  assert.equal((await a.api('me/appeal',a.author,{id,revision:2,action:'appeal',note:'请复核'})).status,200);
  await a.stop();
  a=await start(t,dir);
  assert.deepEqual(await a.view('community/skins',{}),[]);
  assert.deepEqual(await a.view('admin/reports/catalog'),[]);
  assert.equal((await a.view('me/appearance',a.reader)).wearing,false);
  assert.equal((await a.view('me/creations',a.reader)).skins[0].blocked,true);
  assert.equal((await a.api('me/skins/'+mine.id+'/public',a.reader,{})).status,403);
  assert.equal((await a.api('me/appearance',a.admin,{...outfit,custom:{...avatar,name:'换名'}})).status,403);
  assert.equal((await a.connect(a.author,'studio',{avatar})).welcome.players[0].avatar,undefined);
  assert.equal((await a.api('me/skins/'+mine.id,a.author)).status,200);
  const hd={...avatar,frameWidth:128,frameHeight:128,
    sprite:'data:image/png;base64,'+(await readFile('public/templates/avatar-actions-128.png')).toString('base64')};
  assert.equal((await a.api('me/appearance',a.author,{...outfit,custom:hd})).status,200);
  assert.equal((await a.view('community/skins',{})).length,1);
  assert.equal((await a.review(id,'release')).status,200);
  assert.equal((await a.view('community/skins',{})).length,2);
  assert.equal((await a.api('me/skins/'+mine.id+'/public',a.author,{})).status,200);
  assert.equal((await a.view('community/skins',{})).length,3);
});

test('封锁词集停用已导入的副本，阻止同内容重传，解除后副本恢复原来的非公开状态',async t=>{
  const a=await start(t);
  const words={name:'果园',words:['苹果','香蕉','树莓']};
  const {id}=await (await a.api('word-sets',a.author,words)).json();
  const copy=await (await a.api('me/import/word-sets/'+id,a.reader,{})).json();
  const reader=await a.connect(a.reader),guest=await a.connect();
  const choose=()=>reader.send({type:'roomSettings',room:reader.welcome.room,wordSetId:copy.id});
  choose();
  await reader.next('roomSettings',m=>m.settings.wordSet.id===copy.id);
  const report=await guest.report('set',id,community);
  assert.deepEqual((await a.inspect(report.id)).evidence.words,words.words);
  assert.equal((await a.review(report.id,'block')).status,200);
  await reader.next('roomSettings',m=>m.settings.wordSet.id==='system');
  choose();
  assert.match((await reader.next('error')).message,/词集不存在/);
  assert.deepEqual(await a.view('community/word-sets',{}),[]);
  assert.equal((await a.api('me/import/word-sets/'+id,a.admin,{})).status,404);
  assert.equal((await a.api('me/word-sets/'+copy.id+'/public',a.reader,{})).status,403);
  assert.equal((await a.api('word-sets',a.admin,{...words,name:'又一份'})).status,403);
  assert.deepEqual(await a.view('me/word-sets/'+copy.id,a.reader),words);
  assert.equal((await a.review(report.id,'release')).status,200);
  await reader.next('wordSetAdded',m=>m.wordSet.id===copy.id);
  choose();
  await reader.next('roomSettings',m=>m.settings.wordSet.id===copy.id);
  assert.deepEqual(await a.view('community/word-sets',{}),[]);
});

test('封锁地图同时关闭同包副本的房间，禁止开房和直接下载，解除后只恢复副本',async t=>{
  const a=await start(t);
  const {id}=await (await a.api('maps',a.author,sample)).json();
  const copy=await (await a.api('maps',a.reader,sample)).json();
  const {stamp}=(await a.view('maps',{})).find(m=>m.id===id);
  const visitor=await a.connect({},copy.id);
  const report=await visitor.report('world',id,{...community,stamp});
  assert.equal((await a.review(report.id,'block')).status,200);
  await visitor.next('worldRemoved');
  assert.ok((await a.view('maps',{})).every(m=>m.official));
  assert.equal((await a.api('maps/'+copy.id,{})).status,404);
  assert.equal((await a.api('maps',a.admin,sample)).status,403);
  assert.equal((await a.api('me/worlds/'+copy.id+'/map/1',a.reader)).status,200);
  visitor.send({type:'join',room:copy.id,create:'public'});
  assert.match((await visitor.next('error')).message,/权限/);
  assert.equal((await a.review(report.id,'release')).status,200);
  assert.equal((await a.api('maps/'+id,{})).status,404);
  assert.equal((await a.api('maps/'+copy.id,{})).status,200);
});

test('主动巡查仅列出公开作品，校验版本并保留驳回记录',async t=>{
  const a=await start(t);
  const {id}=await (await a.api('maps',a.author,sample)).json();
  const hidden=await (await a.api('maps',{...a.author,'X-Visibility':'private'},sample)).json();
  const path='admin/reports/inspect';
  const list=await a.view('admin/reports/catalog');
  assert.equal(list.length,1);
  assert.equal(list[0].target,id);
  const body={...list[0],detail:'例行复核'};
  assert.equal((await a.api(path,a.author,body)).status,403);
  assert.equal((await a.api(path,a.admin,{...body,target:hidden.id})).status,409);
  assert.equal((await a.api(path,a.admin,{...body,stamp:'wrong'})).status,409);
  const {id:report}=await (await a.api(path,a.admin,body)).json();
  assert.ok(report);
  assert.equal((await (await a.api(path,a.admin,body)).json()).id,report);
  assert.ok((await a.inspect(report)).flags[0].staff);
  assert.equal((await a.review(report,'dismiss')).status,200);
  assert.equal((await a.inspect(report)).state,'dismissed');
  assert.equal((await a.view('admin/reports/closed/0')).rows.length,1);
  assert.equal((await a.api('maps/'+id,{})).status,200);
  assert.equal((await a.view('me/creations',a.author)).moderation,undefined);
});

test('世界举报按房间取证、合并去重、权限与并发校验，重启保留下架和复核结果',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ourworld-reviews-'));
  let a=await start(t,dir,true);
  t.after(async()=>{await a.stop();await rm(dir,{recursive:true,force:true});});
  const {id}=await (await a.api('maps',a.author,sample)).json();
  const owner=await a.connect(a.author,id),reader=await a.connect(a.reader,id),guest=await a.connect({},id);
  assert.ok((await owner.report('world',id)).error);
  assert.ok((await reader.report('world','lantern')).error);
  assert.ok((await reader.report('world',id,{room:'unknown'})).error);
  const report=await reader.report('world',id,{title:'伪造证据',owner:'invalid'});
  assert.ok(report.id);
  assert.match((await reader.report('world',id)).error,/已举报/);
  assert.equal((await guest.report('world',id)).id,report.id);
  const path='admin/reports/'+report.id;
  for(const route of [path,path+'/map','admin/reports/pending/0']){
    assert.equal((await a.api(route,{})).status,401);
    assert.equal((await a.api(route,a.author)).status,403);
  }
  const item=await a.inspect(report.id);
  assert.equal(item.title,'明亮小院');
  assert.equal(item.flags.length,2);
  assert.doesNotMatch(JSON.stringify(item),/reporter|owner|伪造|13800000/);
  assert.equal((await a.review(report.id,'remove',1)).status,409);
  assert.equal((await a.review(report.id,'remove',2,a.reader)).status,403);
  assert.equal((await a.review(report.id,'remove',2,{...a.admin,origin:'https://other.test'})).status,403);
  assert.equal((await a.review(report.id,'remove',2,a.admin,'  ')).status,400);
  assert.equal((await a.review(report.id,'remove',2)).status,200);
  await owner.next('worldRemoved');
  await reader.next('worldRemoved');
  assert.equal((await a.api('maps/'+id,{})).status,404);
  assert.equal((await a.api('maps',a.author,sample)).status,403);
  await a.stop();
  a=await start(t,dir);
  const my=await a.view('me/creations',a.author);
  assert.equal(my.archived[0].reason,'moderation');
  assert.equal(my.moderation.notices[0].notice,'审核说明');
  assert.doesNotMatch(JSON.stringify(my),/reporter|flags|13800000003/);
  const world='me/worlds/'+id;
  const publish=async()=>{
    const {stamp}=await a.view(world,a.author);
    return a.api(world+'/publish',{...a.author,'If-Match':'"'+stamp+'"'},{});
  };
  assert.equal((await publish()).status,403);
  assert.equal((await a.api(world+'/map/1')).status,200);
  const appeal={id:report.id,action:'appeal',note:'申诉理由',revision:3};
  assert.equal((await a.api('me/appeal',a.reader,appeal)).status,403);
  assert.equal((await a.api('me/appeal',a.author,appeal)).status,200);
  assert.equal((await a.api('me/appeal',a.author,appeal)).status,409);
  assert.equal((await a.view('admin/reports/appealed/0')).rows.length,1);
  assert.equal((await a.review(report.id,'uphold')).status,200);
  assert.equal((await publish()).status,403);
  assert.equal((await a.review(report.id,'release')).status,200);
  assert.equal((await a.api('maps/'+id,{})).status,404);
  assert.equal((await publish()).status,200);
  assert.equal((await a.inspect(report.id)).reviews.length,4);
  assert.equal((await a.view('me/creations',a.reader)).moderation.sent[0].state,'actioned');
});

test('聊天取证、禁言及解除，隐藏昵称、皮肤和举画，冻结上传不影响导出',async t=>{
  const a=await start(t);
  const {id}=await (await a.api('maps',a.author,sample)).json();
  const owner=await a.connect(a.author,id,{avatar});
  const reader=await a.connect(a.reader,id),actor=owner.welcome.id;
  owner.send({type:'chat',text:'原始文本'});
  const msg=await reader.next('chat');
  const report=await reader.report('chat',msg.messageId,{text:'假证据'});
  assert.equal((await a.inspect(report.id)).evidence.text,'原始文本');
  assert.equal((await a.review(report.id,'mute')).status,200);
  await reader.next('chatRemoved');
  owner.send({type:'chat',text:'被禁止'});
  assert.match((await owner.next('error')).message,/禁言/);
  assert.equal((await a.review(report.id,'release')).status,200);
  const profile=reader.welcome.players.find(p=>p.id===actor).profile;
  const skin=await reader.report('skin',actor,{profile});
  assert.ok((await a.inspect(skin.id)).evidence.sprite);
  assert.equal((await a.review(skin.id,'skin')).status,200);
  const name=await reader.report('name',actor,{name:'作者'});
  assert.equal((await a.review(name.id,'rename')).status,200);
  const again=await a.connect(a.author,id,{avatar});
  const current=again.welcome.players.find(p=>p.id===again.welcome.id);
  assert.equal(current.name,'Traveler');
  assert.equal(current.avatar,undefined);
  owner.send({type:'hold',art});
  await reader.next('hold');
  const held=await reader.report('held',actor,{pixels:art.pixels});
  assert.equal((await a.review(held.id,'hide')).status,200);
  await reader.next('hold',m=>m.remaining===0);
  owner.send({type:'hold',art});
  assert.match((await owner.next('error')).message,/隐藏/);
  const freeze=await reader.report('world',id);
  assert.equal((await a.review(freeze.id,'freeze')).status,200);
  assert.equal((await a.api('maps',a.author,sample)).status,403);
  assert.equal((await a.api('me/worlds/'+id+'/map/1')).status,200);
  assert.equal((await a.review(freeze.id,'release')).status,200);
  assert.equal((await a.api('maps',a.author,sample)).status,201);
});

test('收起、换画或离开后仍能举报原画，按展示时的观众、房间和期限取证',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1800000000000});
  const a=await start(t);
  const artist=await a.connect(a.author),viewer=await a.connect(a.reader),outside=await a.connect({},'lantern');
  const target=artist.welcome.id;
  artist.send({type:'hold',art});
  const {holdId}=await viewer.next('hold');
  assert.ok(holdId);
  const late=await a.connect();
  assert.equal((await late.next('hold')).holdId,holdId);
  assert.ok((await outside.report('held',target,{holdId})).error);
  assert.ok((await viewer.report('held',target,{holdId:'fake',pixels:art.pixels})).error);
  assert.ok((await viewer.report('held',target,{holdId,pixels:'1'.repeat(1024)})).error);
  assert.ok((await artist.report('held',target,{holdId})).error);
  t.mock.timers.tick(3000);
  artist.send({type:'profile',name:'改名后'});
  artist.send({type:'hold',art:{...art,title:'同图新标题'}});
  const second=await viewer.next('hold');
  assert.notEqual(holdId,second.holdId);
  t.mock.timers.tick(16000);
  const absent=await a.connect();
  assert.ok((await absent.report('held',target,{holdId})).error);
  artist.ws.close();
  await viewer.next('players',m=>m.left?.includes(target));
  const report=await viewer.report('held',target,{holdId,title:'伪造'});
  assert.ok(report.id);
  assert.deepEqual((await a.inspect(report.id)).evidence,{...art,player:'作者'});
  assert.equal((await late.report('held',target,{holdId})).id,report.id);
  t.mock.timers.tick(600001);
  assert.ok((await viewer.report('held',target,{holdId:second.holdId})).error);
});

test('非公开世界仅在房内可举报，审核原包与新版隔离，不下架已替换的内容',async t=>{
  const a=await start(t);
  const {id}=await (await a.api('maps',{...a.author,'X-Visibility':'private'},sample)).json();
  const owner=await a.connect(a.author,id);
  const outside=await a.connect(a.reader);
  assert.ok((await outside.report('world',id)).error);
  const inside=await a.connect({},owner.welcome.room);
  const reported=await inside.report('world',id);
  assert.ok(reported.id);
  const path='me/worlds/'+id;
  const {stamp}=await a.view(path,a.author);
  const updated=await readFile('docs/creator-kit/Lamplight.owmap');
  assert.equal((await a.api(path+'/update',{...a.author,'If-Match':'"'+stamp+'"'},updated)).status,200);
  const response=await a.api('admin/reports/'+reported.id+'/map',a.admin);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.ok(sample.equals(Buffer.from(await response.arrayBuffer())));
  assert.equal((await a.review(reported.id,'remove')).status,409);
  assert.equal((await a.view('me/creations',a.author)).usage.privateCount,1);
  assert.equal((await a.api('maps/'+id,{})).status,404);
});

test('仅受理本房间的近期聊天，限制高频操作，内容不由举报人提供',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1800000000000});
  const a=await start(t);
  const author=await a.connect(a.author),guest=await a.connect(),outside=await a.connect(a.reader,'lantern');
  author.send({type:'chat',text:'片刻之前'});
  const {messageId}=await guest.next('chat');
  assert.ok((await outside.report('chat',messageId)).error);
  t.mock.timers.tick(600001);
  assert.ok((await guest.report('chat',messageId)).error);
  for(let i=0;i<9;i++)assert.ok((await guest.report('chat','bad-id')).error);
  assert.match((await guest.report('chat','bad-id')).error,/频繁/);
  assert.equal((await a.view('admin/reports/pending/0')).rows.length,0);
});

test('隐藏单件展品不影响世界，词集下架停止选用，解除后由作者恢复',async t=>{
  const a=await start(t);
  const {id}=await (await a.api('maps',a.author,sample)).json();
  const set={name:'测试词集',words:['苹果','香蕉','树莓']};
  const words=await (await a.api('word-sets',a.author,set)).json();
  const owner=await a.connect(a.author,id),guest=await a.connect({},id);
  owner.send({type:'hang',point:'sail',art});
  await guest.next('art');
  assert.ok((await guest.report('art','sail',{pixels:'x'})).error);
  const report=await guest.report('art','sail',{pixels:art.pixels});
  assert.equal((await a.review(report.id,'hide')).status,200);
  assert.equal((await guest.next('art')).art,null);
  assert.equal((await a.connect({},id)).welcome.art.sail,undefined);
  assert.equal((await a.view('me/worlds/'+id+'/art/1',a.author)).art.sail.title,art.title);
  assert.equal((await a.review(report.id,'release')).status,200);
  assert.equal((await guest.next('art')).art.title,art.title);
  assert.ok((await guest.report('set',words.id)).error);
  owner.send({type:'roomSettings',room:owner.welcome.room,wordSetId:words.id});
  await guest.next('roomSettings');
  for(const p of [owner,guest]){
    p.send({type:'paint',action:'join',room:owner.welcome.room});
    await p.next('paint',m=>!m.spectator);
  }
  owner.send({type:'paint',action:'start',room:owner.welcome.room});
  const round=await owner.next('paint',m=>m.phase==='choose');
  assert.equal(round.wordSet.id,words.id);
  const list=await guest.report('set',words.id);
  assert.deepEqual((await a.inspect(list.id)).evidence.words,set.words);
  assert.equal((await a.review(list.id,'remove')).status,200);
  assert.equal((await guest.next('roomSettings')).settings.wordSet.id,'system');
  const cleared=await owner.next('paint',m=>m.phase==='waiting'&&m.turn>round.turn);
  assert.equal(cleared.wordSet.id,'system');
  assert.equal(cleared.options,undefined);
  assert.deepEqual(cleared.seats,round.seats);
  owner.send({type:'paint',action:'start',room:owner.welcome.room});
  assert.equal((await owner.next('paint',m=>m.phase==='choose')).wordSet.id,'system');
  assert.equal((await a.view('word-sets',{})).length,1);
  const path='me/word-sets/'+words.id+'/publish';
  assert.equal((await a.api(path,a.author,{})).status,403);
  assert.equal((await a.api('word-sets',a.author,{...set,name:'复制'})).status,403);
  assert.equal((await a.review(list.id,'release')).status,200);
  assert.equal((await a.api(path,a.author,{})).status,200);
  assert.equal((await a.view('word-sets',{})).length,2);
});
