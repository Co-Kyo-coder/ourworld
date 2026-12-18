import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync } from 'three/addons/libs/fflate.module.js';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import WebSocket from 'ws';
import { createWorldServer } from '../server/world.js';
import { googleConnect,loginConfig,qqConnect,tencentSms } from '../server/providers.js';
import { createHash } from 'node:crypto';
import { generateKeyPair,SignJWT } from 'jose';
import { testLogin } from './login.js';

async function start(t,extra={}){
  const {auth,inbox,login}=testLogin();
  const app=await createWorldServer({persistenceDir:false,auth:{...auth,...extra}});
  t.after(()=>app.close());
  const {port}=await app.listen(0,'127.0.0.1');
  const origin='http://127.0.0.1:'+port;
  const post=(path,body,headers={})=>fetch(origin+'/api/auth/'+path,{
    method:'POST',headers:{origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)
  });
  const session=headers=>fetch(origin+'/api/auth/session',{headers}).then(res=>res.json());
  return {post,session,origin,inbox,login:phone=>login(origin,phone)};
}

test('未配置登录服务时保持游客入口，无法签发账号',async t=>{
  const {post,session}=await start(t,{secret:undefined});
  assert.deepEqual(await session(),{account:null,phone:false,qq:false,google:false});
  assert.equal((await post('send',{phone:'13800000001'})).status,503);
});

test('短信注册、重复登录、跨站保护、限频、错误次数和过期时间',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1000000});
  const {post,session,inbox}=await start(t);
  const phone='13800000001';
  const send=()=>post('send',{phone});
  const verify=code=>post('verify',{phone,code});
  assert.equal((await post('send',{phone},{origin:'https://other.test'})).status,403);
  assert.equal((await post('send',{phone:'abc'})).status,400);
  assert.equal(inbox.size,0);
  assert.deepEqual(await (await send()).json(),{ok:true});
  assert.equal((await send()).status,429);
  assert.match(inbox.get(phone),/^\d{6}$/);
  for(let i=0;i<5;i++)assert.equal((await verify('wrong')).status,400);
  assert.equal((await verify(inbox.get(phone))).status,400);
  t.mock.timers.tick(60000);
  await send();
  t.mock.timers.tick(300000);
  assert.equal((await verify(inbox.get(phone))).status,400);
  let id;
  for(let i=0;i<2;i++){
    await send();
    const result=await verify(inbox.get(phone));
    assert.equal(result.status,200);
    const cookie=result.headers.get('set-cookie');
    assert.match(cookie,/HttpOnly; SameSite=Lax/);
    const {account}=await session({cookie:cookie.split(';')[0]});
    assert.equal(account.label,'138****0001');
    if(id)assert.equal(account.id,id);
    id=account.id;
    assert.equal((await verify(inbox.get(phone))).status,400);
    t.mock.timers.tick(60000);
  }
});

test('下载服务复用安装资源，返回与离线包相同的文件及可用的 HEAD 长度',async t=>{
  const {origin,login}=await start(t);
  const headers=await login();
  const url=origin+'/api/city/creator-kit';
  const head=await fetch(url,{headers,method:'HEAD'});
  const response=await fetch(url,{headers});
  const data=new Uint8Array(await response.arrayBuffer());
  assert.equal(response.status,200);
  assert.equal(Number(head.headers.get('content-length')),data.length);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const kit=unzipSync(data);
  const offline=unzipSync(await readFile('docs/creator-kit/OurWorld-Creator-Kit-v1.zip'));
  assert.deepEqual(Object.keys(kit).sort(),Object.keys(offline).sort());
  for(const [name,bytes] of Object.entries(kit)){
    if(/\.(md|m?js|json)$/.test(name)){
      const text=b=>new TextDecoder().decode(b).replaceAll('\r\n','\n');
      assert.equal(text(bytes),text(offline[name]),name);
    }else assert.deepEqual(bytes,offline[name],name);
  }
});

test('游客无法通过旧密钥发布或使用自定义角色，退出登录后旧连接失效',async t=>{
  const {origin,login,post,session}=await start(t);
  const token='a'.repeat(32);
  const avatar=JSON.parse(await readFile('public/templates/avatar-actions.json'));
  const member=await login();
  const guest={origin,'X-Owner':token};
  assert.equal((await fetch(origin+'/api/city/creator-kit',{headers:guest})).status,401);
  const publish=(path,headers)=>fetch(origin+'/api/city/'+path,{method:'POST',headers,body:'{}'});
  for(const path of ['maps','word-sets'])assert.equal((await publish(path,guest)).status,401);
  const connect=async headers=>{
    const ws=new WebSocket(origin.replace('http:','ws:')+'/ws-city',{headers});
    await once(ws,'open');
    return ws;
  };
  const exchange=async(ws,msg)=>{
    const next=once(ws,'message',{signal:AbortSignal.timeout(3000)});
    ws.send(JSON.stringify(msg));
    return JSON.parse((await next)[0]);
  };
  const ws=await connect(guest);
  const join={type:'join',room:'studio',token};
  assert.match((await exchange(ws,{...join,avatar})).message,/登录/);
  assert.equal((await exchange(ws,join)).type,'welcome');
  assert.match((await exchange(ws,{type:'profile',avatar})).message,/登录/);
  assert.equal((await exchange(ws,{type:'profile',color:'#5b9384'})).type,'players');
  const editor=await connect(member);
  assert.equal((await exchange(editor,{...join,avatar})).type,'welcome');
  assert.equal((await post('logout',{},member)).status,200);
  assert.equal((await session(member)).account,null);
  assert.equal((await publish('maps',member)).status,401);
  const closed=once(editor,'close',{signal:AbortSignal.timeout(3000)});
  editor.send(JSON.stringify({type:'profile',avatar}));
  assert.equal((await closed)[0],4001);
});

test('不同账号发布权限相互隔离，会话到期后回到游客权限',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1000000});
  const {origin,login,session}=await start(t);
  const first=await login(),second=await login('13800000002');
  const url=origin+'/api/city/word-sets';
  const post=headers=>fetch(url,{method:'POST',headers,body:JSON.stringify({name:'四季',words:['春','夏','秋','冬']})});
  const owned=async headers=>(await (await fetch(url,{headers})).json()).find(set=>set.name==='四季').owner;
  assert.equal((await post(first)).status,201);
  assert.equal(await owned(first),true);
  assert.equal(await owned(second),false);
  t.mock.timers.tick(7*86400000);
  assert.equal((await session(first)).account,null);
  assert.equal(await owned(first),false);
  assert.equal((await post(first)).status,401);
  const expired=await fetch(origin+'/api/city/me/creations',{headers:first});
  assert.equal(expired.status,401);
  assert.equal(expired.headers.get('cache-control'),'no-store');
});

test('即使仍有旧密钥，正式配置也不启用 QQ 或短信',async t=>{
  const config=loginConfig({AUTH_SECRET:'s'.repeat(32),QQ_APP_ID:'id',QQ_APP_KEY:'key',
    GOOGLE_CLIENT_ID:'client',GOOGLE_CLIENT_SECRET:'secret',TENCENT_SECRET_ID:'a',
    TENCENT_SECRET_KEY:'b',SMS_APP_ID:'c',SMS_SIGN_NAME:'d',SMS_TEMPLATE_ID:'e'});
  const {session,post}=await start(t,{...config,sendSms:config.sendSms});
  assert.deepEqual(await session(),{account:null,qq:false,phone:false,google:true});
  assert.equal((await post('qq',{})).status,503);
  assert.equal((await post('send',{phone:'13800000000'})).status,503);
});

test('Google 授权校验 PKCE、浏览器、签名和令牌字段，邮箱变化不影响账号',async t=>{
  const {publicKey,privateKey}=await generateKeyPair('RS256');
  const other=await generateKeyPair('RS256');
  const google=googleConnect('client-id','client-secret',publicKey);
  const {origin,post,session}=await start(t,{google});
  const original=global.fetch;
  let params,overrides,signer,exchanges=0;
  t.mock.method(global,'fetch',async(url,options)=>{
    if(url!=='https://oauth2.googleapis.com/token')return original(url,options);
    exchanges++;
    const data=options.body;
    assert.equal(options.method,'POST');
    assert.equal(data.get('client_secret'),'client-secret');
    assert.equal(data.get('redirect_uri'),origin+'/api/auth/google/callback');
    assert.equal(createHash('sha256').update(data.get('code_verifier')).digest('base64url'),params.get('code_challenge'));
    const token=await new SignJWT({sub:'123',nonce:params.get('nonce'),aud:'client-id',
      iss:'https://accounts.google.com',email_verified:true,email:'demo@example.com',
      exp:Math.floor(Date.now()/1000)+300,...overrides})
      .setProtectedHeader({alg:'RS256'}).setIssuedAt().sign(signer);
    return Response.json({id_token:token});
  });
  async function attempt(changes={},key=privateKey){
    overrides=changes;signer=key;
    const start=await post('google',{});
    const url=new URL((await start.json()).url);
    params=url.searchParams;
    assert.equal(url.origin,'https://accounts.google.com');
    assert.ok(!url.href.includes('client-secret'));
    assert.equal(params.get('scope'),'openid email');
    assert.equal(params.get('code_challenge_method'),'S256');
    const cookie=start.headers.get('set-cookie').split(';')[0];
    const callback=(state,cookie)=>fetch(params.get('redirect_uri')+'?code=abc&state='+state,{
      headers:{cookie},redirect:'manual'
    });
    const state=params.get('state');
    const before=exchanges;
    assert.equal((await callback('wrong',cookie)).headers.get('location'),'/#google-failed');
    assert.equal((await callback(state,'')).headers.get('location'),'/#google-failed');
    assert.equal(exchanges,before);
    const result=await callback(state,cookie);
    assert.equal((await callback(state,cookie)).headers.get('location'),'/#google-failed');
    assert.equal(exchanges,before+1);
    const sessionCookie=result.headers.getSetCookie().find(v=>v.startsWith('ow-session='));
    if(!sessionCookie){
      assert.equal(result.headers.get('location'),'/#google-failed');
      return null;
    }
    assert.equal(result.headers.get('location'),'/#google-ok');
    const headers={cookie:sessionCookie.split(';')[0]};
    const account=(await session(headers)).account;
    if(!savedSession)savedSession=headers;
    return account;
  }
  let savedSession;
  const account=await attempt();
  assert.equal(account.label,'Google · d…@example.com');
  const rename=(name,id=account.id,headers=savedSession)=>post('nickname',{id,name},headers);
  assert.equal((await rename('小舟',account.id,{})).status,401);
  assert.equal((await rename('小舟','another')).status,401);
  assert.equal((await rename('  ')).status,400);
  assert.equal((await rename(' 小舟 ')).status,200);
  assert.equal((await post('logout',{},savedSession)).status,200);
  assert.equal((await rename('旧会话')).status,401);
  const again=await attempt({email:'other@example.com'});
  assert.equal(again.id,account.id);
  assert.equal(again.name,'小舟');
  const different=await attempt({sub:'456'});
  assert.notEqual(different.id,account.id);
  assert.equal(different.name,undefined);
  for(const bad of [{iss:'other'},{aud:'other'},{nonce:'other'},{exp:1},{azp:'other'},{sub:''}])
    assert.equal(await attempt(bad),null);
  assert.equal(await attempt({},other.privateKey),null);
});

test('QQ 回调校验浏览器、state 和应用身份，授权仅可用一次',async t=>{
  const {post,origin,session}=await start(t,{qq:qqConnect('123','private')});
  const auth=await post('qq',{});
  const nonce=auth.headers.get('set-cookie').split(';')[0];
  const url=new URL((await auth.json()).url);
  assert.equal(url.origin,'https://graph.qq.com');
  assert.equal(url.searchParams.get('redirect_uri'),origin+'/api/auth/qq/callback');
  assert.ok(!url.href.includes('private'));
  const state=url.searchParams.get('state');
  const callback=(cookie,s)=>fetch(origin+'/api/auth/qq/callback?code=test&state='+s,{
    headers:{cookie},redirect:'manual'
  });
  const original=global.fetch;
  const calls=[];
  t.mock.method(global,'fetch',(url,options)=>{
    if(!url.startsWith('https://graph.qq.com/'))return original(url,options);
    const path=new URL(url).pathname;
    calls.push(path);
    return Response.json(path.endsWith('/token')?{access_token:'secret'}:{client_id:'123',openid:'abc'});
  });
  assert.equal((await callback('',state)).headers.get('location'),'/#qq-failed');
  assert.equal((await callback(nonce,'wrong')).headers.get('location'),'/#qq-failed');
  assert.deepEqual(calls,[]);
  const result=await callback(nonce,state);
  assert.equal(result.headers.get('location'),'/#qq-ok');
  const cookie=result.headers.getSetCookie().find(v=>v.startsWith('ow-session=')).split(';')[0];
  assert.equal((await session({cookie})).account.label,'QQ 账号');
  assert.equal((await callback(nonce,state)).headers.get('location'),'/#qq-failed');
  assert.deepEqual(calls,['/oauth2.0/token','/oauth2.0/me']);
  await assert.rejects(qqConnect('999','private').identify(origin,'test'),/身份校验/);
});

test('腾讯云短信按单变量模板签名，供应商拒绝时不得报告成功',async t=>{
  const send=tencentSms({TENCENT_SECRET_ID:'id',TENCENT_SECRET_KEY:'key',SMS_APP_ID:'123',
    SMS_SIGN_NAME:'小镇',SMS_TEMPLATE_ID:'456'});
  t.mock.method(global,'fetch',async(url,{headers,body})=>{
    assert.equal(url,'https://sms.tencentcloudapi.com/');
    assert.match(headers.Authorization,/^TC3-HMAC-SHA256 Credential=id\/.*Signature=[a-f0-9]{64}$/);
    assert.deepEqual(JSON.parse(body),{SmsSdkAppId:'123',SignName:'小镇',TemplateId:'456',
      PhoneNumberSet:['+8613800000001'],TemplateParamSet:['000123']});
    return Response.json({Response:{SendStatusSet:[{Code:'FailedOperation'}]}});
  });
  await assert.rejects(send('13800000001','000123'),/短信服务/);
});
