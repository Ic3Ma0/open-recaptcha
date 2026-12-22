import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {
  findShell, shellVersion, launchShell, CDP, readState, stopBrowser,
} from '../lib/browser.mjs';
import { Page } from '../lib/page.mjs';
import { pickUaVersion, buildIdentity } from '../lib/stealth.mjs';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
    srv.on('error', reject);
  });
}

test('跨域 iframe：隔离世界求值、坐标点击、stealth 注入（本地 fixture）', async (t) => {
  const shell = findShell('');
  if (!shell) return t.skip('未安装 chromium-headless-shell');
  const inner = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><body><button id="b" onclick="this.textContent='clicked'">hi</button><script>document.body.dataset.wd=String(navigator.webdriver)</script></body>`);
  });
  await new Promise((r) => inner.listen(0, '127.0.0.1', r));
  const bport = inner.address().port;
  const outer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><body style="margin:0"><iframe id="f" src="http://localhost:${bport}/inner.html" width="300" height="200" style="margin:40px"></iframe></body>`);
  });
  await new Promise((r) => outer.listen(0, '127.0.0.1', r));
  const aport = outer.address().port;

  const oldHome = process.env.ORC_HOME;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-test-cross-'));
  let cdp = null;
  try {
    process.env.ORC_HOME = path.join(tmp, 'home');
    const port = await freePort();
    const identity = buildIdentity(pickUaVersion(shellVersion(shell).full));
    const launched = await launchShell(shell, { port, profile: path.join(tmp, 'profile'), identity });
    cdp = await CDP.connect(launched.page.webSocketDebuggerUrl);
    const page = new Page(cdp, identity);
    await page.setup();
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${aport}/` });
    const acc = await page.waitCrossOriginFrame('/inner.html', 10000, 0);
    assert.equal(acc.kind, 'context');
    assert.equal(await page.evalFrame(acc.frameId, 'document.body.innerText'), 'hi');
    assert.equal(await page.evalFrame(acc.frameId, 'document.body.dataset.wd'), 'false');
    await page.clickFrame(acc.frameId, '/inner.html', '#b', 5000);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await page.evalFrame(acc.frameId, 'document.body.innerText'), 'clicked');
  } finally {
    try { if (cdp) cdp.close(); } catch {}
    await stopBrowser({ state: readState() }).catch(() => {});
    if (oldHome === undefined) delete process.env.ORC_HOME; else process.env.ORC_HOME = oldHome;
    inner.close();
    outer.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
