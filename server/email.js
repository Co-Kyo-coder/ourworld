import { createTransport } from 'nodemailer';
import { createHmac,randomBytes,randomInt,timingSafeEqual } from 'node:crypto';

export function normalizeEmail(value){
  if(typeof value!=='string'||value.length>254)return null;
  const email=value.trim().toLowerCase();
  const [local,domain,...rest]=email.split('@');
  if(rest.length||!local||!domain||local.length>64||local.startsWith('.')||local.endsWith('.')||local.includes('..'))return null;
  if(!/^[a-z0-9._%+-]+$/.test(local)||!domain.includes('.')||
    domain.split('.').some(label=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))return null;
  return email;
}

export function emailConfig(env,transport=createTransport){
  if(env.OURWORLD_EMAIL_LOGIN!=='1')return null;
  const {SMTP_USER:user,SMTP_AUTH_CODE:pass,SMTP_HOST:host,AUTH_ORIGIN:origin}=env;
  const seed=env.EMAIL_TEST_RECIPIENTS?.trim();
  const recipients=seed?seed.split(',').map(normalizeEmail):[];
  if(!user||normalizeEmail(user)!==user||!pass||!host||!origin||recipients.includes(null))return null;
  const port=Number(env.SMTP_PORT||465);
  if(![465,994].includes(port))throw Error('SMTP_PORT 须为隐式 TLS 端口 465 或 994');
  const smtp=transport({host,port,secure:true,auth:{user,pass},tls:{minVersion:'TLSv1.2',rejectUnauthorized:true},
    connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,disableFileAccess:true,disableUrlAccess:true});
  const allowed=new Set(recipients);
  return {
    allowed:email=>allowed.has(email),
    verify:()=>smtp.verify(),
    async send(email,code,locale,invites){
      if(!allowed.has(email)&&!invites?.has(email))throw Error('未获邀请');
      const en=locale==='en';
      const result=await smtp.sendMail({
        from:{name:'OurWorld',address:user},to:{address:email,name:''},
        subject:en?'Your OurWorld sign-in code':'OurWorld · 我们的小世界登录验证码',
        text:en?
          'Your OurWorld code is '+code+'. It expires in 5 minutes.\nOnly enter it at '+origin+'. Never share it. If you did not request it, ignore this email.':
          '你的 OurWorld 登录验证码为 '+code+'，5 分钟内有效。\n仅在 '+origin+' 输入，请勿转发或告知他人。如非本人操作，请忽略本邮件。'
      });
      if(!result.accepted?.length)throw Error('邮件未被接受');
    }
  };
}

// Use the same opaque address key as the OTP challenge. The operator ID and
// time are retained for accountability, without storing the email address.
function emailKey(secret,email){
  return 'email:'+createHmac('sha256',secret).update(email).digest('hex');
}
export function emailInvites(db,secret,mailer,limits){
  db.exec(`CREATE TABLE IF NOT EXISTS email_invites(
    address_key TEXT PRIMARY KEY, actor TEXT NOT NULL, created_at INTEGER NOT NULL
  )`);
  const find=db.prepare('SELECT 1 FROM email_invites WHERE address_key=?');
  const insert=db.prepare('INSERT OR IGNORE INTO email_invites(address_key,actor,created_at) VALUES(?,?,?)');
  return {
    has:email=>!!find.get(emailKey(secret,email)),
    add(value,actor){
      const email=normalizeEmail(value);
      if(!email)return null;
      if(mailer?.allowed(email))return {added:false};
      const key=emailKey(secret,email);
      const added=insert.run(key,actor,Date.now()).changes===1;
      if(added){
        // A previous request before invitation did not actually send an email.
        limits.delete('mail-delay:'+key);
        limits.delete('mail-day:'+key);
      }
      return {added};
    }
  };
}

// Keep the code out of cookies, JSON, logs and persistent storage. Each
// challenge is scoped to the browser that requested it and to one address.
export function emailLogin({mailer,secret,codes,limited,invites}){
  const minute=60000;
  const mac=str=>createHmac('sha256',secret).update(str).digest();
  return async function handle({data,send,ip,browser,setCookie,login,fail,reply,busy}){
    const email=normalizeEmail(data.email);
    if(!email)return fail(400,'请输入有效的邮箱地址');
    const key=emailKey(secret,email);
    if(send){
      if(limited('mail-ip:'+ip,20,60*minute)||limited('mail-delay:'+key,1,minute)||limited('mail-day:'+key,5,1440*minute))return busy();
      const nonce=randomBytes(32).toString('hex');
      if(mailer.allowed(email)||invites.has(email)){
        if(limited('mail-total',100,1440*minute))return busy();
        const otp=String(randomInt(1000000)).padStart(6,'0');
        try{await mailer.send(email,otp,data.locale,invites);}
        catch{return fail(502,'验证码发送失败，请稍后重试');}
        codes.set(key,{digest:mac(nonce+':'+otp),nonce,expires:Date.now()+5*minute,tries:5});
      }
      setCookie('email',nonce,5*minute);
      return reply(200,{ok:true});
    }
    if(limited('mail-verify:'+ip,40,minute))return busy();
    const item=codes.get(key);
    if(!item||item.expires<=Date.now()||browser!==item.nonce)return fail(400,'验证码错误或已失效');
    if(typeof data.code!=='string'||!/^\d{6}$/.test(data.code)||!timingSafeEqual(item.digest,mac(browser+':'+data.code))){
      if(--item.tries<=0)codes.delete(key);
      return fail(400,'验证码错误或已失效');
    }
    codes.delete(key);
    setCookie('email','',0);
    login('email',email,email[0]+'…@'+email.split('@')[1]);
    reply(200,{ok:true});
  };
}
