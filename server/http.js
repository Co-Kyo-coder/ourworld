// Vite and production proxies must preserve the original Host. Native
// clients and CLI tools do not necessarily supply a browser Origin.
export function validOrigin(req) {
  if (req.headers.origin === undefined) return true;
  try {
    const origin = new URL(req.headers.origin);
    return ['http:', 'https:'].includes(origin.protocol) && origin.host === req.headers.host?.toLowerCase();
  } catch { return false; }
}

export async function readBody(req,limit) {
  if (Number(req.headers['content-length']) > limit) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,size);
}

export async function readJson(req,limit) {
  const bytes=await readBody(req,limit);
  if(!bytes)return null;
  try { return JSON.parse(bytes.toString('utf8')); } catch { return null; }
}

export function jsonResponse(res){
  function reply(status,data){
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
    res.end(JSON.stringify(data));
  }
  return {reply,fail:(status,error)=>reply(status,{error})};
}

export function attachment(req,res,filename,bytes,official=false){
  res.writeHead(200,{
    'Content-Type':filename.endsWith('.zip')?'application/zip':'application/octet-stream',
    'Content-Length':bytes.length,
    'Content-Disposition':'attachment; filename="'+filename+'"',
    'Cache-Control':official?'no-cache':'private, no-store'
  });
  res.end(req.method==='HEAD'?undefined:bytes);
}
