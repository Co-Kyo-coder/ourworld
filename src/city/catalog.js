async function request(path,token,body,headers={}) {
  if (token) headers['X-Owner']=token;
  const response=await fetch('/api/city/'+path,{method:body?'POST':'GET',headers,body});
  const data=await response.json();
  if(!response.ok)throw Error(data.error || '暂时无法连接服务器');
  return data;
}

export const listRooms=token=>request('rooms',token);
export const listMaps=token=>request('maps',token);
export const listWordSets=token=>request('word-sets',token);

export async function publishMap(token,bytes,visibility){
  const result=await request('maps',token,bytes,{'X-Visibility':visibility});
  return result.id;
}

export const publishWordSet=(token,set)=>request('word-sets',token,JSON.stringify(set),{'Content-Type':'application/json'});
