// 一键启动前后端服务，并自动打开浏览器（零依赖）
// 用法：node frontend/start.js [--port 5173] [--backend-port 8787] [--no-open]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createStaticServer } from './server.js';

const require = createRequire(import.meta.url);
const { createServer: createBackendServer } = require('../backend/server.js');

function option(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const host = option('host', process.env.HOST ?? '127.0.0.1');
const backendPort = Number(option('backend-port', process.env.BACKEND_PORT ?? 8787));
const startPort = Number(option('port', process.env.PORT ?? 5173));
const shouldOpen = !process.argv.includes('--no-open');

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}

function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // 忽略无法自动打开浏览器的环境
  }
}

let backend = null;
try {
  const s = createBackendServer();
  await listen(s, backendPort);
  backend = s;
  console.log(`后端已启动：http://${host}:${backendPort}`);
} catch (err) {
  if (err.code === 'EADDRINUSE') {
    console.log(`后端端口 ${backendPort} 已被占用，将直接复用已有后端服务 http://${host}:${backendPort}`);
  } else {
    console.error('后端启动失败：', err.message);
    process.exit(1);
  }
}

const frontend = createStaticServer();
let actualPort = null;
for (let p = startPort; p < startPort + 10; p++) {
  try {
    actualPort = await listen(frontend, p);
    break;
  } catch (err) {
    if (err.code !== 'EADDRINUSE') {
      console.error('前端启动失败：', err.message);
      backend?.close();
      process.exit(1);
    }
  }
}

if (actualPort === null) {
  console.error(`前端端口 ${startPort}–${startPort + 9} 均被占用，请使用 --port 指定其他端口`);
  backend?.close();
  process.exit(1);
}

const url = `http://${host}:${actualPort}/`;
console.log(`前端已启动：${url}`);
console.log('按 Ctrl+C 可同时停止前后端服务。');
if (shouldOpen) openBrowser(url);

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  frontend.close(() => {
    if (backend) backend.close(() => process.exit(0));
    else process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
