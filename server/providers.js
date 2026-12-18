import { createHash, createHmac } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { emailConfig } from './email.js';

async function request(url,options={}) {
  const res=await fetch(url,{...options,signal:AbortSignal.timeout(10000),redirect:'error'});
  if(!res.ok)throw Error('登录服务请求失败');
  return res.json();
}

export function googleConnect(clientId,clientSecret,keys) {
  if(!clientId||!clientSecret)return null;
  const issuer='https://accounts.google.com';
  const jwks=keys??createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
  return {
    authorize(redirect_uri,state,{nonce,verifier}){
      return issuer+'/o/oauth2/v2/auth?'+new URLSearchParams({
        client_id:clientId,redirect_uri,response_type:'code',scope:'openid email',
        prompt:'select_account',state,nonce,code_challenge_method:'S256',
        code_challenge:createHash('sha256').update(verifier).digest('base64url')
      });
    },
    async identify(redirect_uri,code,{nonce,verifier}){
      const {id_token}=await request('https://oauth2.googleapis.com/token',{
        method:'POST',body:new URLSearchParams({
          grant_type:'authorization_code',client_id:clientId,client_secret:clientSecret,
          code,redirect_uri,code_verifier:verifier
        })
      });
      const {payload}=await jwtVerify(id_token,jwks,{
        algorithms:['RS256'],issuer:[issuer,'accounts.google.com'],audience:clientId,
        requiredClaims:['sub','exp','iat','nonce'],maxTokenAge:'10m',clockTolerance:10
      });
      if(payload.nonce!==nonce || typeof payload.sub!=='string' || !payload.sub || payload.sub.length>255 ||
        (payload.azp!==undefined && payload.azp!==clientId))
        throw Error('Google 身份校验失败');
      // Email can change. Keep only a masked hint for the account panel.
      const email=payload.email_verified===true && typeof payload.email==='string'
        ? /^([^@])[^@]*@([^@]+)$/.exec(payload.email) : null;
      const hint=email?email[1]+'…@'+email[2]:'';
      return {subject:payload.sub,label:hint?'Google · '+hint:'Google'};
    }
  };
}

export function qqConnect(appId,appKey) {
  if(!appId||!appKey)return null;
  const endpoint=(path,params)=>'https://graph.qq.com/oauth2.0/'+path+'?'+new URLSearchParams(params);
  return {
    authorize(redirect_uri,state) {
      return endpoint('authorize',{response_type:'code',client_id:appId,redirect_uri,state});
    },
    async identify(redirect_uri,code) {
      const {access_token}=await request(endpoint('token',{
        grant_type:'authorization_code',client_id:appId,client_secret:appKey,redirect_uri,code,fmt:'json'
      }));
      if(!access_token)throw Error('QQ 授权失败');
      const {openid,client_id}=await request(endpoint('me',{access_token,fmt:'json'}));
      if(String(client_id)!==appId||typeof openid!=='string'||!openid)throw Error('QQ 身份校验失败');
      return appId+':'+openid;
    }
  };
}

// Tencent Cloud API 3.0, SendSms. Sign exactly the UTF-8 bytes sent below.
export function tencentSms(env) {
  const {TENCENT_SECRET_ID:id,TENCENT_SECRET_KEY:key,SMS_APP_ID:SmsSdkAppId,
    SMS_SIGN_NAME:SignName,SMS_TEMPLATE_ID:TemplateId}=env;
  if(!id||!key||!SmsSdkAppId||!SignName||!TemplateId)return null;
  const hash=value=>createHash('sha256').update(value).digest('hex');
  const hmac=(key,value)=>createHmac('sha256',key).update(value).digest();
  return async (phone,code)=>{
    const host='sms.tencentcloudapi.com',type='application/json; charset=utf-8';
    const body=JSON.stringify({SmsSdkAppId,SignName,TemplateId,PhoneNumberSet:['+86'+phone],TemplateParamSet:[code]});
    const timestamp=Math.floor(Date.now()/1000);
    const date=new Date(timestamp*1000).toISOString().slice(0,10);
    const scope=date+'/sms/tc3_request',algorithm='TC3-HMAC-SHA256',signed='content-type;host';
    const canonical=['POST','/','','content-type:'+type,'host:'+host,'',signed,hash(body)].join('\n');
    const signingKey=hmac(hmac(hmac('TC3'+key,date),'sms'),'tc3_request');
    const signature=hmac(signingKey,[algorithm,timestamp,scope,hash(canonical)].join('\n')).toString('hex');
    const {Response}=await request('https://'+host+'/',{method:'POST',body,headers:{
      'Content-Type':type,'X-TC-Action':'SendSms','X-TC-Version':'2021-01-11',
      'X-TC-Timestamp':String(timestamp),'X-TC-Region':env.SMS_REGION||'ap-guangzhou',
      Authorization:algorithm+' Credential='+id+'/'+scope+', SignedHeaders='+signed+', Signature='+signature
    }});
    if(Response?.SendStatusSet?.[0]?.Code!=='Ok')throw Error('短信服务未接受请求');
  };
}

export function loginConfig(env) {
  return {
    origin:env.AUTH_ORIGIN,secret:env.AUTH_SECRET,
    mailer:emailConfig(env),
    // The public build keeps QQ and SMS off even if old secrets are present.
    google:googleConnect(env.GOOGLE_CLIENT_ID,env.GOOGLE_CLIENT_SECRET)
  };
}
