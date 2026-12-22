// 浏览器生命周期：查找 chromium-headless-shell、启动/复用、状态文件、CDP、停止。
// 只支持 chromium-headless-shell（reCAPTCHA 语音挑战不依赖有头 Chrome），
// 启动参数里合并 GPU/Audio/Network 进程并限制 renderer V8 堆，实测整套 ~400MB。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { sleep } from './cli.mjs';
import { isExecutable } from './stealth.mjs';
import { LocalWebSocket } from './ws.mjs';

export { isExecutable };

const SHELL_NAMES = () => process.platform === 'darwin'
  ? (process.arch === 'arm64'
    ? ['chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-mac/headless_shell']
    : ['chrome-headless-shell-mac-x64/chrome-headless-shell', 'chrome-mac/headless_shell'])
  : process.platform === 'win32'
    ? ['chrome-headless-shell-win64/chrome-headless-shell.exe']
    : (process.arch === 'arm64'
      ? ['chrome-headless-shell-linux-arm64/chrome-headless-shell']
      : ['chrome-headless-shell-linux64/chrome-headless-shell']);

export function findShell(explicit = '') {
  if (explicit) {
    if (!isExecutable(explicit)) throw new Error('指定的 headless-shell 不可执行: ' + explicit);
    return explicit;
  }
  const roots = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
    for (const p of String(process.env.PLAYWRIGHT_BROWSERS_PATH).split(path.delimiter)) if (p) roots.push(p);
  }
  if (process.platform === 'darwin') roots.push(path.join(os.homedir(), 'Library/Caches/ms-playwright'));
  roots.push(path.join(os.homedir(), '.cache/ms-playwright'));
  if (process.env.LOCALAPPDATA) roots.push(path.join(process.env.LOCALAPPDATA, 'ms-playwright'));
  const names = SHELL_NAMES();
  for (const root of roots) {
    let dirs = [];
    try {
      dirs = fs.readdirSync(root)
        .filter((n) => n.startsWith('chromium_headless_shell-'))
        .sort((a, b) => Number(b.split('-')[1] || 0) - Number(a.split('-')[1] || 0));
    } catch { continue; }
    for (const d of dirs) {
      for (const rel of names) {
        const p = path.join(root, d, rel);
        if (isExecutable(p)) return p;
      }
    }
  }
  for (const n of ['chrome-headless-shell', 'chromium-headless-shell']) {
    for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
      if (!dir) continue;
      const p = path.join(dir, n);
      if (isExecutable(p)) return p;
    }
  }
  return null;
}

export function shellVersion(shellPath) {
  try {
    const out = execFileSync(shellPath, ['--version'], { timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    return { raw: out.trim(), full: (out.match(/([\d]+\.[\d]+\.[\d]+\.[\d]+)/) || [])[1] || '0.0.0.0' };
  } catch {
    return null;
  }
}

export function stateHome() {
  return process.env.ORC_HOME || path.join(os.tmpdir(), 'open-recaptcha');
}
export function defaultProfile() {
  return path.join(stateHome(), 'profile');
}
export function stateFile() {
  return path.join(stateHome(), 'shell.json');
}

export function readState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return null; }
}
export function writeState(state) {
  fs.mkdirSync(stateHome(), { recursive: true, mode: 0o700 });
  try { fs.chmodSync(stateHome(), 0o700); } catch {}
  const f = stateFile();
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + String.fromCharCode(10), { mode: 0o600 });
  fs.renameSync(tmp, f);
  try { fs.chmodSync(f, 0o600); } catch {}
}
export function clearState() {
  try { fs.unlinkSync(stateFile()); } catch {}
}

// ---------- HTTP 小工具 ----------
export function httpGetJson(url, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

export async function pingBrowser(port) {
  try {
    const v = await httpGetJson(`http://127.0.0.1:${port}/json/version`, 1200);
    return !!(v && v.webSocketDebuggerUrl);
  } catch { return false; }
}

export async function listPages(port) {
  const pages = await httpGetJson(`http://127.0.0.1:${port}/json/list`, 2000);
  return Array.isArray(pages) ? pages : [];
}

export async function pickPageTarget(port) {
  const pages = await listPages(port);
  return pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl) || null;
}

// ---------- 最小 CDP 客户端 ----------
export class CDP {
  static async connect(wsUrl, timeoutMs = 10000) {
    const ws = new LocalWebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('CDP WebSocket 连接超时')); }, timeoutMs);
      ws.onopen = () => { clearTimeout(timer); resolve(); };
      ws.onerror = () => { clearTimeout(timer); reject(new Error('CDP WebSocket 连接失败')); };
    });
    return new CDP(ws);
  }

  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error('CDP 错误: ' + (msg.error.message || JSON.stringify(msg.error))));
        else p.resolve(msg.result || {});
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const cb of this.listeners.get(msg.method)) {
          try { cb(msg.params || {}, msg.sessionId || null); } catch {}
        }
      }
    };
    ws.onclose = () => {
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('CDP 连接已关闭')); }
      this.pending.clear();
    };
  }

  send(method, params = {}, timeoutMs = 15000, sessionId) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP 超时 ${method} (${timeoutMs}ms)`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      try { this.ws.send(JSON.stringify(msg)); } catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }

  on(method, cb) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(cb);
  }

  close() { try { this.ws.close(); } catch {} }
}

// ---------- 启动参数（纯函数，便于单测） ----------
export function buildShellArgs({ port, profile, identity, platform = process.platform, env = process.env }) {
  const extra = String(env.ORC_EXTRA_FLAGS || env.RECAPTCHA_EXTRA_FLAGS || '').trim().split(/\s+/).filter(Boolean);
  return [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run', '--disable-session-crashed-bubble', '--no-default-browser-check',
    '--remote-allow-origins=*', '--use-mock-keychain', '--disable-sync',
    '--disable-features=Translate,MediaRouter,AudioServiceOutOfProcess', '--window-size=1280,900',
    // 进程合并 + 内存限制：GPU/Audio/Network 合入 browser 进程；renderer V8 老生代堆上限 64MB
    '--ignore-gpu-blocklist', '--enable-webgl', '--use-angle=metal', '--in-process-gpu', '--force-color-profile=display-p3',
    '--enable-features=NetworkServiceInProcess2',
    '--js-flags=--max-old-space-size=64 --optimize-for-size',
    '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--noerrdialogs', '--disable-crash-reporter',
    '--disable-blink-features=AutomationControlled',
    '--disable-background-networking', '--disable-component-update',
    `--user-agent=${identity.ua}`,
    ...(platform === 'linux' ? ['--password-store=basic'] : []),
    ...extra,
    // headless-shell 需要显式初始 URL，否则 /json/list 为空；容器/开放沙箱下 --no-sandbox 更稳
    '--no-sandbox', 'about:blank',
  ];
}

export function clearSingletonLocks(profile) {
  for (const name of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
    try { fs.unlinkSync(path.join(profile, name)); } catch {}
  }
}

export function isAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); }
}
function groupAlive(pid) {
  if (!pid) return false;
  try { process.kill(-pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); }
}

export async function stopShell(pid, { graceMs = 900 } = {}) {
  if (!pid) return false;
  const wasAlive = isAlive(pid) || groupAlive(pid);
  try { process.kill(-pid, 'SIGTERM'); } catch {}
  try { process.kill(pid, 'SIGTERM'); } catch {}
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    if (!isAlive(pid) && !groupAlive(pid)) break;
    await sleep(80);
  }
  try { process.kill(-pid, 'SIGKILL'); } catch {}
  try { process.kill(pid, 'SIGKILL'); } catch {}
  return wasAlive;
}

export async function smokeTest(wsUrl) {
  const cdp = await CDP.connect(wsUrl, 5000);
  try {
    const r = await cdp.send('Runtime.evaluate', { expression: '1+1', returnByValue: true }, 5000);
    if (!r || !r.result || r.result.value !== 2) throw new Error('浏览器 CDP 冒烟测试失败');
  } finally {
    cdp.close();
  }
}

export async function launchShell(shellPath, { port, profile, identity, debugLog = '' }) {
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  clearSingletonLocks(profile);
  const args = buildShellArgs({ port, profile, identity });
  let stdio = 'ignore';
  let logFd = null;
  if (debugLog) {
    try {
      fs.mkdirSync(path.dirname(debugLog), { recursive: true, mode: 0o700 });
      logFd = fs.openSync(debugLog, 'a', 0o600);
      stdio = ['ignore', logFd, logFd];
    } catch { stdio = 'ignore'; }
  }
  let child;
  try {
    child = spawn(shellPath, args, { detached: true, stdio });
    child.unref();
  } finally {
    if (logFd !== null) { try { fs.closeSync(logFd); } catch {} }
  }
  const deadline = Date.now() + 15000;
  let page = null;
  while (Date.now() < deadline) {
    if (!isAlive(child.pid)) break;
    try { page = await pickPageTarget(port); if (page) break; } catch {}
    await sleep(100);
  }
  if (!page) {
    await stopShell(child.pid);
    throw new Error('headless-shell 启动失败或没有 page target（端口 ' + port + '）');
  }
  try {
    await smokeTest(page.webSocketDebuggerUrl);
  } catch (e) {
    await stopShell(child.pid);
    throw new Error('headless-shell 启动后不可用: ' + e.message);
  }
  const state = {
    pid: child.pid, port, profile, shell: shellPath, ua_version: identity.fullVersion,
    started_at: new Date().toISOString(),
  };
  writeState(state);
  return { pid: child.pid, page, state };
}

function looksLikeOurShell(pid, state) {
  if (!pid || !state) return false;
  try {
    const out = execFileSync('ps', ['-p', String(pid), '-ww', '-o', 'command='], { timeout: 2000, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    if (!/chrome-headless-shell/.test(out)) return false;
    return !state.profile || out.includes(String(state.profile));
  } catch { return false; }
}

export function pidMatchesState(state) {
  return !!(state && state.pid && isAlive(state.pid) && looksLikeOurShell(state.pid, state));
}

// 停止工具管理的浏览器（--stop 与清理路径）。只认 shell.json 记录且命令行校验通过的进程，
// 不会因为端口被其他进程占用就关闭别人的浏览器。
export async function stopBrowser({ state = readState() } = {}) {
  const targetPort = state && state.port ? state.port : null;
  if (!state || !pidMatchesState(state)) {
    if (state) clearState();
    return {
      result: 'idle', stopped: false,
      port: targetPort, pid: (state && state.pid) || null,
      reason: state ? 'state_not_running' : 'not_running',
    };
  }
  let closedByCdp = false;
  const running = targetPort ? await pingBrowser(targetPort) : false;
  if (running && targetPort) {
    try {
      const ver = await httpGetJson(`http://127.0.0.1:${targetPort}/json/version`, 1200);
      if (ver && ver.webSocketDebuggerUrl) {
        const cdp = await CDP.connect(ver.webSocketDebuggerUrl, 2000);
        try { await cdp.send('Browser.close', {}, 2500); closedByCdp = true; } catch {} finally { cdp.close(); }
      }
    } catch {}
  }
  await stopShell(state.pid);
  if (running && targetPort) {
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline && await pingBrowser(targetPort)) await sleep(100);
  }
  clearState();
  return {
    result: 'stopped', stopped: true,
    port: targetPort, pid: state.pid,
    reason: closedByCdp ? 'browser_close' : 'terminated',
  };
}
