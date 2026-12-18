// Same host and public endpoints as the browser. No login or delivery request.
import WebSocket from 'ws';
import { once } from 'node:events';
import assert from 'node:assert/strict';
const origin='https://ourworld.atapcb.com';
async function get(path){
  const res=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(15000)});
  assert.equal(res.status,200,path+' HTTP '+res.status);
  return res;
}
const health=await (await get('/api/health')).json();
assert.equal(health.service,'ourworld-city');
for(const path of ['/','/admin.html'])assert.match((await get(path)).headers.get('content-type'),/text\/html/);
const session=await (await get('/api/auth/session')).json();
console.log('Google:',!!session.google,'Email:',!!session.email);
const ws=new WebSocket('wss://ourworld.atapcb.com/ws-city',{origin,handshakeTimeout:10000});
try{
  await once(ws,'open');
  const welcome=once(ws,'message',{signal:AbortSignal.timeout(10000)});
  ws.send(JSON.stringify({type:'join',room:'studio',create:'private',name:'OurWorld check',mapFormat:'owmap'}));
  assert.equal(JSON.parse((await welcome)[0]).type,'welcome');
  console.log('HTTPS, HTTP API and WSS passed');
}finally{ws.terminate();}
if(!session.google||!session.email){
  console.error('登录配置未全部启用。请检查环境文件和对应的密钥。');
  process.exitCode=1;
}
