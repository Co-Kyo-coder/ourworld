import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {testLogin} from './login.js';
import { createWorldServer } from '../server/world.js';
import { emailConfig,normalizeEmail } from '../server/email.js';
import { loginConfig } from '../server/providers.js';
import { clientIp } from '../server/client-ip.js';

const env={AUTH_SECRET:'test-only-'.repeat(4),AUTH_ORIGIN:'https://game.example.test',
  SMTP_HOST:'smtp.example.test',SMTP_USER:'noreply@example.test',SMTP_AUTH_CODE:'test-only',
  OURWORLD_EMAIL_LOGIN:'1',EMAIL_TEST_RECIPIENTS:'player@example.test,second@example.test'};
const email='player@example.test';
async function setup(t){
  const inbox=[];
  const mailer=emailConfig(env,options=>{
    assert.equal(options.secure,true);
    assert.equal(options.tls.rejectUnauthorized,true);
    assert.equal(options.port,465);
    return {sendMail:async msg=>{
      if(msg.to.address==='second@example.test')throw Error('PRIVATE SMTP LOG');
      inbox.push(msg);
      return {accepted:[msg.to.address]};
    }};
  });
  const app=await createWorldServer({persistenceDir:false,auth:{secret:env.AUTH_SECRET,mailer}});
  t.after(()=>app.close());
  const {port}=await app.listen(0,'127.0.0.1');
  const origin='http://127.0.0.1:'+port;
  const post=(path,body,cookie='',from=origin)=>fetch(origin+'/api/auth/email/'+path,{
    method:'POST',headers:{'Content-Type':'application/json',origin:from,cookie},body:JSON.stringify(body)
  });
  const send=(name=email,locale='en')=>post('send',{email:name,locale});
  const verify=(cookie,code)=>post('verify',{email,code},cookie);
  const session=async cookie=>(await fetch(origin+'/api/auth/session',{headers:{cookie}})).json();
  return {inbox,post,send,verify,session};
}
const cookie=(r,name='email')=>r.headers.getSetCookie().find(s=>s.startsWith('ow-'+name+'=')).split(';')[0];

test('邮箱登录只用完整配置和显式收件人，访客来源只信任本机代理',()=>{
  for(const field of ['SMTP_AUTH_CODE','SMTP_HOST','OURWORLD_EMAIL_LOGIN','AUTH_ORIGIN']){
    assert.equal(loginConfig({...env,[field]:''}).mailer,null);
  }
  assert.equal(emailConfig({...env,EMAIL_TEST_RECIPIENTS:'*'}),null);
  assert.equal(loginConfig({...env,EMAIL_TEST_RECIPIENTS:''}).mailer.allowed(email),false);
  assert.equal(normalizeEmail('hello@foo.test\r\nCc:bad@test.com'),null);
  assert.equal(normalizeEmail('x@..test'),null);
  const req={socket:{remoteAddress:'127.0.0.1'},headers:{'x-real-ip':'192.0.2.1'}};
  assert.equal(clientIp(req,false),'127.0.0.1');
  assert.equal(clientIp(req,true),'192.0.2.1');
  req.socket.remoteAddress='192.0.2.2';
  assert.equal(clientIp(req,true),'192.0.2.2');
});

test('验证码仅发给受邀者且绑定浏览器，防跨站、重放、错输、过期，重登保留账号',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1900000000000});
  const {inbox,post,send,verify,session}=await setup(t);
  assert.equal((await session('')).email,true);
  assert.equal((await post('send',{email},'','https://other.test')).status,403);
  assert.equal((await send('no-domain')).status,400);
  assert.deepEqual(await (await send('unknown@example.test')).json(),{ok:true});
  assert.equal(inbox.length,0);
  const result=await send('PLAYER@example.test');
  assert.deepEqual(await result.json(),{ok:true});
  assert.equal((await send()).status,429);
  assert.equal(inbox[0].to.address,email);
  assert.equal(inbox[0].from.address,env.SMTP_USER);
  assert.match(inbox[0].text,/5 minutes/);
  const code=()=>inbox.at(-1).text.match(/\d{6}/)[0];
  assert.equal((await verify('',code())).status,400);
  const ok=await verify(cookie(result),code());
  assert.equal(ok.status,200);
  const first=(await session(cookie(ok,'session'))).account;
  assert.equal(first.label,'p…@example.test');
  assert.equal((await verify(cookie(result),code())).status,400);
  t.mock.timers.tick(60000);
  const second=cookie(await send(email,'zh-CN'));
  assert.match(inbox.at(-1).text,/5 分钟/);
  for(let i=0;i<5;i++)assert.equal((await verify(second,'wrong')).status,400);
  assert.equal((await verify(second,code())).status,400);
  t.mock.timers.tick(60000);
  const third=cookie(await send());
  t.mock.timers.tick(300000);
  assert.equal((await verify(third,code())).status,400);
  const last=cookie(await send());
  assert.equal((await session(cookie(await verify(last,code()),'session'))).account.id,first.id);
});

test('管理员添加邮箱即时生效，重启保留，原配置仍有效且不向未邀请的地址发送验证码',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ow-invites-'));
  const {auth,login}=testLogin(),adminIds=new Set(),inbox=[];
  const address='invited+1@example.test';
  let app;
  async function start(seed){
    const mailer=emailConfig({...env,EMAIL_TEST_RECIPIENTS:seed},()=>({
      sendMail:async message=>{inbox.push(message);return {accepted:[message.to.address]};}
    }));
    app=await createWorldServer({persistenceDir:root,auth:{...auth,mailer},adminIds});
    const {port}=await app.listen(0,'127.0.0.1');
    return 'http://127.0.0.1:'+port;
  }
  t.after(async()=>{await app?.close();await rm(root,{recursive:true,force:true});});
  let origin=await start(email);
  const admin=await login(origin),other=await login(origin,'13800000002');
  const session=async headers=>(await (await fetch(origin+'/api/auth/session',{headers})).json()).account;
  const actor=(await session(admin)).id;
  adminIds.add(actor);
  const post=(path,body,headers={})=>fetch(origin+'/api/'+path,{
    method:'POST',headers:{origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)
  });
  const invite=(value,headers=admin)=>post('city/admin/email-invites',{email:value},headers);
  const send=email=>post('auth/email/send',{email});
  assert.equal((await invite(address,{})).status,401);
  assert.equal((await invite(address,other)).status,403);
  assert.equal((await invite(address,{...admin,origin:'https://other.test'})).status,403);
  assert.equal((await invite(address,{...admin,'X-Profile-Id':'stale'})).status,401);
  for(const bad of ['*','a@b','a@b.test\nCc:evil@x.test',null,[]])assert.equal((await invite(bad)).status,400);
  assert.deepEqual(await (await invite(email)).json(),{added:false});
  assert.deepEqual(await (await send(address)).json(),{ok:true});
  const first=await invite('  '+address.toUpperCase()+'  ');
  assert.equal(first.status,201);
  assert.deepEqual(await first.json(),{added:true});
  assert.equal(inbox.length,0);
  const challenge=await send(address);
  assert.equal(inbox.length,1);
  assert.equal(inbox[0].to.address,address);
  assert.deepEqual(await (await invite(address)).json(),{added:false});
  assert.equal((await send(address)).status,429);
  const code=inbox[0].text.match(/\d{6}/)[0];
  const verified=await post('auth/email/verify',{email:address,code},{cookie:cookie(challenge)});
  assert.equal(verified.status,200);
  assert.equal((await session({cookie:cookie(verified,'session')})).label,'i…@example.test');
  assert.equal((await send(email)).status,200);
  assert.equal(inbox[1].to.address,email);
  assert.ok(!(await (await fetch(origin+'/api/city/admin',{headers:admin})).text()).includes(address));
  await app.close();
  app=null;
  assert.equal((await readFile(join(root,'accounts.sqlite'))).includes(address),false);
  origin=await start('');
  await send('nobody@example.test');
  await send(address);
  assert.deepEqual(inbox.map(m=>m.to.address),[address,email,address]);
});

test('发信异常不会泄露凭据或生成可用验证码',async t=>{
  const {send,inbox}=await setup(t);
  const failed=await send('second@example.test');
  assert.equal(failed.status,502);
  assert.equal(failed.headers.has('set-cookie'),false);
  assert.doesNotMatch(await failed.text(),/PRIVATE|SMTP|test-only/);
  assert.equal(inbox.length,0);
});
