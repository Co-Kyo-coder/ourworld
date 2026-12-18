import assert from 'node:assert/strict';

// Only injected into isolated test servers. Exercise the same OTP and cookie
// endpoints used by the browser without contacting any SMS provider.
export function testLogin() {
  const inbox=new Map();
  const auth={secret:'testing-only-'.repeat(3),sendSms:async(phone,code)=>inbox.set(phone,code)};
  async function login(base,phone='13800000001') {
    const origin=new URL(base).origin;
    const post=(path,body)=>fetch(origin+'/api/auth/'+path,{
      method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    assert.equal((await post('send',{phone})).status,200);
    const response=await post('verify',{phone,code:inbox.get(phone)});
    assert.equal(response.status,200);
    return {origin,cookie:response.headers.get('set-cookie').split(';')[0]};
  }
  return {auth,login,inbox};
}
