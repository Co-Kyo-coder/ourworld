import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import { createWorldServer } from '../server/world.js';

try{process.loadEnvFile();}catch(error){if(error.code!=='ENOENT')throw error;}

const city = process.argv.find(arg => arg.startsWith('--city='))?.slice(7);
const gameUrl = 'http://localhost:5173/' + (city ? '?city='+encodeURIComponent(city) : '');
const frontend = 'http://127.0.0.1:5173';
const backend = 'http://127.0.0.1:3001';

async function healthy(origin) {
  try {
    const response = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(2000) });
    const health = await response.json();
    return response.ok && health.ok && health.service === 'ourworld-city';
  } catch {
    return false;
  }
}

async function gameIsOpen() {
  if (!await healthy(frontend)) return false;
  const response = await fetch(frontend, { signal: AbortSignal.timeout(2000) });
  return response.ok && (await response.text()).includes('<title>OurWorld');
}

let world;
let web;
async function close() {
  await web?.close();
  await world?.close();
}

try {
  if (!await gameIsOpen()) {
    console.log('正在启动 OurWorld…');
    if (!await healthy(backend)) {
      world = await createWorldServer();
      await world.listen(3001);
    }
    web = await createServer();
    await web.listen();
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
    console.log('游戏运行中，关闭此窗口即可结束本次启动的服务。');
  }
  console.log(gameUrl);
  if (!process.argv.includes('--no-open')) {
    const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', gameUrl], {
      detached: true, stdio: 'ignore', windowsHide: true,
    });
    browser.once('error', () => console.log('请在浏览器中打开 ' + gameUrl));
    browser.unref();
  }
} catch (error) {
  await close();
  console.error('启动失败。', error.message);
  process.exitCode = 1;
}
