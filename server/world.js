import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { createLanternServer } from './lantern.js';
import { ROOM_CAPACITY, SOCKET_PATH } from '../shared/protocol.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function requestPath(req) {
  try { return decodeURIComponent(new URL(req.url,'http://localhost').pathname); }
  catch { return null; }
}

function fail(res, status, message) {
  res.writeHead(status);
  res.end(message);
}

async function serveStatic(req, res, path, dist, persistenceDir) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res,405,'Method not allowed');
  const target = resolve(dist, path === '/' ? 'index.html' : '.' + path);
  if (!target.startsWith(dist + sep) || (persistenceDir && target.startsWith(persistenceDir + sep))) {
    return fail(res,403,'Forbidden');
  }
  try {
    const data = await readFile(target);
    res.setHeader('Content-Type', MIME[extname(target)] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', target.startsWith(resolve(dist,'assets') + sep)
      ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    fail(res,404,'Not found');
  }
}

export async function createWorldServer(options = {}) {
  const capacity = options.capacity ?? ROOM_CAPACITY;
  const dist = resolve(options.distDirectory ?? 'dist');
  const persistenceDir = options.persistenceDir === false ? null : resolve(options.persistenceDir ?? 'server/data/maps');
  const city = await createLanternServer({capacity, persistenceDir, dist});
  let closing = false;

  const http = createServer((req,res) => {
    res.setHeader('X-Content-Type-Options','nosniff');
    const path = requestPath(req);
    if (!path || path.includes('\0')) return fail(res,400,'Invalid path');
    if (path.startsWith('/api/city/')) return city.handle(req,res,path);
    if (path === '/api/health') {
      res.writeHead(200, {'Content-Type':'application/json','Cache-Control':'no-store'});
      return res.end(JSON.stringify({ok:true, service:'ourworld-city', capacity, ...city.stats()}));
    }
    if (path.startsWith('/api/')) return fail(res,404,'Not found');
    return serveStatic(req,res,path,dist,persistenceDir);
  });

  http.on('upgrade',(req,socket,head) => {
    if (closing || requestPath(req) !== SOCKET_PATH) return socket.destroy();
    city.upgrade(req,socket,head);
  });

  return {
    http,
    async listen(port = options.port ?? 3001, host = options.host ?? '0.0.0.0') {
      await new Promise((accept,reject) => {
        http.once('error',reject);
        http.listen(port,host,() => {
          http.off('error',reject);
          accept();
        });
      });
      return http.address();
    },
    async close() {
      closing = true;
      await city.close();
      if (http.listening) await new Promise(done => http.close(done));
    }
  };
}
