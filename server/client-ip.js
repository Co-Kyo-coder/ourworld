import { isIP } from 'node:net';

// Only the local reverse proxy is allowed to supply the client address.
export function clientIp(req,trustLocalProxy){
  const remote=req.socket.remoteAddress;
  const forwarded=req.headers['x-real-ip'];
  if(trustLocalProxy&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(remote)&&
    typeof forwarded==='string'&&isIP(forwarded))return forwarded;
  return remote;
}
