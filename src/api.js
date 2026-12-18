import { t } from './i18n.js';

// Use the account that opened the form as a precondition for writes from stale tabs.
export function api(path,{profile,json,body,headers={},method,cache='no-store'}={}) {
  const fields={...headers};
  if(profile)fields['X-Profile-Id']=profile;
  if(json!==undefined){
    fields['Content-Type']='application/json';
    body=JSON.stringify(json);
  }
  return fetch('/api/'+path,{method:method??(body===undefined?'GET':'POST'),headers:fields,body,cache});
}

export async function checked(response,fallback='暂时无法连接服务器'){
  if(response.ok)return response;
  const data=await response.json().catch(()=>null);
  throw Object.assign(Error(t(data?.error||fallback)),{status:response.status,original:data?.original});
}
