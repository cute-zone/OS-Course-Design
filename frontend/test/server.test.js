// 静态开发服务器：MIME、目录穿越防护、404 / 405
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaticServer } from '../server.js';

let server;
let base;
test.before(async () => {
  server = createStaticServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('首页与模块脚本使用正确的 Content-Type', async () => {
  const home = await fetch(base + '/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.match(await home.text(), /<script type="module" src="src\/main.js">/);
  const js = await fetch(base + '/src/main.js');
  assert.match(js.headers.get('content-type'), /text\/javascript/);
  const font = await fetch(base + '/assets/fonts/archivo-latin-wdth-normal.woff2', { method: 'HEAD' });
  assert.equal(font.headers.get('content-type'), 'font/woff2');
});

test('拒绝目录穿越，未知路径 404，非 GET 405', async () => {
  for (const p of ['/../server.js', '/%2e%2e/server.js', '/..%2fpackage.json', '/src/../../test/server.test.js']) {
    const res = await fetch(base + p);
    assert.ok([403, 404].includes(res.status), `${p} → ${res.status}`);
  }
  assert.equal((await fetch(base + '/nope.js')).status, 404);
  assert.equal((await fetch(base + '/', { method: 'POST' })).status, 405);
});

test('页面不引用任何外部 CDN 资源', async () => {
  const html = await (await fetch(base + '/')).text();
  assert.doesNotMatch(html, /(src|href)="https?:\/\//);
  const css = await (await fetch(base + '/styles/app.css')).text();
  assert.doesNotMatch(css, /url\(\s*['"]?https?:/);
});
