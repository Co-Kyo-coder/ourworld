import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { emailInvites,emailLogin } from './email.js';
import { clientIp } from './client-ip.js';
import { readJson, jsonResponse } from './http.js';
import { skinLibrary } from './skin-library.js';
import { clean } from './validation.js';

const minute=60000,day=1440*minute,lifetime=7*day;
const random=()=>randomBytes(32).toString('hex');
const digest=value=>createHash('sha256').update(value).digest('hex');
const loopback=/^(localhost|127\.0\.0\.1)(:\d+)?$/;

export function createAuth(directory,{origin,secret,google,qq,sendSms,mailer}={},trustLocalProxy=false) {
  if(origin){
    const url=new URL(origin);
    if(origin!==url.origin || !(url.protocol==='https:' || (url.protocol==='http:'&&loopback.test(url.host))))
      throw Error('AUTH_ORIGIN 须为 HTTPS 网站源地址或本机 HTTP 地址，不含路径和末尾斜杠');
  }
  const secure=origin?.startsWith('https:');
  const prefix=secure?'__Host-ow-':'ow-';
  const enabled=secret?.length>=32 && !!(google||qq||sendSms||mailer);
  const db=enabled?new DatabaseSync(directory?join(directory,'accounts.sqlite'):':memory:'):null;
  db?.exec(`
    CREATE TABLE IF NOT EXISTS accounts(identity TEXT PRIMARY KEY, owner TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS nicknames(owner TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS appearances(owner TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS skins(owner TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
      frameWidth INTEGER NOT NULL, actions INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,id));
    CREATE TABLE IF NOT EXISTS shared_skins(owner TEXT NOT NULL, id TEXT NOT NULL, token TEXT UNIQUE NOT NULL,
      PRIMARY KEY(owner,id), FOREIGN KEY(owner,id) REFERENCES skins(owner,id));
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, owner TEXT NOT NULL, label TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS expiry ON sessions(expires);
  `);
  const find=db?.prepare('SELECT owner,label,expires FROM sessions WHERE id=? AND expires>?');
  const nickname=db?.prepare('SELECT name FROM nicknames WHERE owner=?');
  const appearance=db?.prepare('SELECT data FROM appearances WHERE owner=?');
  const library=skinLibrary(db);
  const saveLook=db?.prepare(`INSERT INTO appearances(owner,data) VALUES(?,?) ON CONFLICT(owner)
    DO UPDATE SET data=excluded.data WHERE appearances.data<>excluded.data`);
  const saveName=db?.prepare(`INSERT INTO nicknames(owner,name) VALUES(?,?) ON CONFLICT(owner)
    DO UPDATE SET name=excluded.name WHERE nicknames.name<>excluded.name`);
  function currentLook(owner){
    const row=appearance.get(owner);
    if(!row)return null;
    const value=JSON.parse(row.data);
    if(!value.custom)return value;
    const {color,wearing,custom}=value;
    const selected={color,wearing,skinId:library.saveSkin(owner,custom,null,null,true).id};
    saveLook.run(owner,JSON.stringify(selected));
    return selected;
  }
  if(db){
    for(const {owner} of db.prepare("SELECT owner FROM appearances WHERE instr(data,'\"custom\"')>0").all())currentLook(owner);
  }
  const codes=new Map(),states=new Map(),limits=new Map();
  const invites=enabled&&emailInvites(db,secret,mailer,limits);
  const email=enabled&&mailer&&emailLogin({mailer,secret,codes,limited,invites});
  function cleanup(){
    const now=Date.now();
    for(const map of [codes,states,limits])for(const [key,value] of map)if(value.expires<=now)map.delete(key);
    db?.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
  }
  const timer=setInterval(cleanup,minute).unref();

  function limited(key,max,duration){
    let item=limits.get(key);
    if(!item||item.expires<=Date.now()){
      item={count:0,expires:Date.now()+duration};
      limits.set(key,item);
    }
    return ++item.count>max;
  }
  function site(req){
    const host=req.headers.host;
    if(!enabled||!host)return null;
    if(!origin)return loopback.test(host)?'http://'+host:null;
    return new URL(origin).host===host?origin:null;
  }
  function cookie(req,name){
    const start=prefix+name+'=';
    return req.headers.cookie?.split(/;\s*/).find(s=>s.startsWith(start))?.slice(start.length);
  }
  function session(req){
    const id=cookie(req,'session'),base=site(req);
    if(!base||!id||(req.headers.origin && req.headers.origin!==base))return null;
    const hash=digest(id);
    const user=find.get(hash,Date.now());
    return user?{...user,hash,profileId:digest(user.owner).slice(0,24)}:null;
  }

  async function handle(req,res,path){
    const base=site(req),user=session(req);
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    const {reply,fail}=jsonResponse(res);
    function setCookie(name,value,age){
      res.appendHeader('Set-Cookie',prefix+name+'='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+age/1000+(secure?'; Secure':''));
    }
    function revoke(){
      if(user)db.prepare('DELETE FROM sessions WHERE id=?').run(user.hash);
    }
    function login(provider,subject,label){
      const identity=createHmac('sha256',secret).update(provider+':'+subject).digest('hex');
      db.prepare('INSERT OR IGNORE INTO accounts VALUES(?,?)').run(identity,random());
      const {owner}=db.prepare('SELECT owner FROM accounts WHERE identity=?').get(identity);
      const id=random();
      revoke();
      db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(digest(id),owner,label,Date.now()+lifetime);
      setCookie('session',id,lifetime);
    }
    if(req.method==='GET' && path==='/api/auth/session'){
      return reply(200,{account:user?{label:user.label,id:user.profileId,name:nickname.get(user.owner)?.name}:null,
        google:!!(base&&google),qq:!!(base&&qq),phone:!!(base&&sendSms),...(base&&email&&{email:true})});
    }
    const provider=/^\/api\/auth\/(google|qq)(?:\/callback)?$/.exec(path)?.[1];
    const oauth=provider==='google'?google:qq;
    const callback='/api/auth/'+provider+'/callback';
    if(req.method==='GET' && provider && path===callback){
      const redirect=result=>{res.writeHead(303,{Location:'/#'+provider+'-'+result});res.end();};
      const params=new URL(req.url,'http://localhost').searchParams;
      const state=params.get('state'),pending=states.get(state),code=params.get('code');
      if(!base||!oauth||!pending||pending.provider!==provider||pending.base!==base||
        pending.expires<=Date.now()||pending.browser!==cookie(req,'nonce'))return redirect('failed');
      states.delete(state);
      setCookie('nonce','',0);
      if(!code||code.length>1024)return redirect('failed');
      try{
        const result=await oauth.identify(base+callback,code,pending);
        if(provider==='google')login(provider,result.subject,result.label);
        else login(provider,result,'QQ 账号');
        return redirect('ok');
      }catch{return redirect('failed');}
    }
    if(req.method!=='POST')return fail(404,'接口不存在');
    if(!base)return fail(503,'当前站点暂未开通登录');
    if(req.headers.origin!==base)return fail(403,'请求来源不匹配');
    const data=req.headers['content-type']?.split(';')[0]==='application/json'?await readJson(req,1024):null;
    if(!data||typeof data!=='object')return fail(400,'请求格式无效');
    const ip=clientIp(req,trustLocalProxy);
    const busy=()=>fail(429,'请求过于频繁，请稍后再试');
    if(path==='/api/auth/nickname'){
      if(!user||data.id!==user.profileId||!find.get(user.hash,Date.now()))return fail(401,'登录已失效');
      const name=clean(data.name,20);
      if(!name)return fail(400,'请输入昵称');
      if(limited('nickname:'+user.owner,30,minute))return busy();
      saveName.run(user.owner,name);
      return reply(200,{name});
    }
    if(path==='/api/auth/email/send'||path==='/api/auth/email/verify'){
      if(!email)return fail(503,'暂未开通邮箱登录');
      return email({data,send:path.endsWith('/send'),ip,browser:cookie(req,'email'),setCookie,login,fail,reply,busy});
    }
    if(path==='/api/auth/logout'){
      revoke();
      setCookie('session','',0);
      return reply(200,{ok:true});
    }
    if(provider && path!==callback){
      if(!oauth)return fail(503,'此登录方式暂未开通');
      if(limited('oauth:'+ip,30,minute)||states.size>=2000)return busy();
      const state=random();
      const pending={provider,base,browser:random(),nonce:random(),verifier:random(),expires:Date.now()+5*minute};
      states.set(state,pending);
      setCookie('nonce',pending.browser,5*minute);
      return reply(200,{url:oauth.authorize(base+callback,state,pending)});
    }
    if(!['/api/auth/send','/api/auth/verify'].includes(path))return fail(404,'接口不存在');
    if(!sendSms)return fail(503,'暂未开通手机登录');
    const {phone,code}=data;
    if(typeof phone!=='string'||!/^1[3-9]\d{9}$/.test(phone))return fail(400,'请输入 11 位中国大陆手机号');
    if(path==='/api/auth/send'){
      if(limited('send:'+ip,20,60*minute)||limited('cooldown:'+phone,1,minute)||
        limited('daily:'+phone,5,day)||limited('total',200,day))return busy();
      const otp=String(randomInt(1000000)).padStart(6,'0');
      codes.delete(phone);
      try{await sendSms(phone,otp);}catch{return fail(502,'短信发送失败，请稍后重试');}
      codes.set(phone,{code:otp,expires:Date.now()+5*minute,tries:5});
      return reply(200,{ok:true});
    }
    if(limited('verify:'+ip,60,minute))return busy();
    const item=codes.get(phone);
    if(!item||item.expires<=Date.now()||item.code!==code){
      if(item&&--item.tries<=0)codes.delete(phone);
      return fail(400,'验证码错误或已失效');
    }
    codes.delete(phone);
    login('phone',phone,phone.slice(0,3)+'****'+phone.slice(-4));
    reply(200,{ok:true});
  }
  return {
    session,active:user=>!!find?.get(user.hash,Date.now()),
    ...library,
    selection:currentLook,
    skins(owner){
      const selected=currentLook(owner);
      return library.skins(owner).map(item=>({...item,wearing:!!selected?.wearing&&item.id===selected.skinId}));
    },
    saveAppearance(owner,{color,wearing,custom,prepared},name,visibility,ref,verify){
      if(limited('nickname:'+owner,30,minute))return false;
      db.exec('BEGIN IMMEDIATE');
      try{
        if(name)saveName.run(owner,name);
        const row=custom?library.saveSkin(owner,custom,ref,visibility,false,prepared):ref;
        if(!custom&&visibility)library.shareSkin(owner,row.id,visibility==='public');
        if(row&&(wearing||custom))verify(row);
        saveLook.run(owner,JSON.stringify({color,wearing,skinId:row?.id??null}));
        db.exec('COMMIT');
        return row??true;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    emailEnabled:!!email,
    inviteEmail:(value,actor)=>invites.add(value,actor),
    accounts(){
      const rows=db?.prepare(`SELECT owner, (SELECT label FROM sessions s
        WHERE s.owner=a.owner AND expires>? ORDER BY expires DESC LIMIT 1) AS label
        FROM accounts a ORDER BY a.rowid DESC`).all(Date.now())??[];
      return rows.map(row=>({...row,id:digest(row.owner).slice(0,24)}));
    },
    handle:(req,res,path)=>handle(req,res,path).catch(()=>{res.writeHead(500);res.end();}),
    close(){clearInterval(timer);library.closeDecoder?.();db?.close();}
  };
}
