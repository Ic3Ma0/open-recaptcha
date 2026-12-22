// 音频下载与 STT：Node 原生 HTTP/CONNECT 隧道（免 Python）；
// 仅当没有 STT key 或 Node STT 失败时回退 stt.py（SpeechRecognition）。
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function ffmpegBin(env = process.env) {
  return env.ORC_FFMPEG || env.RECAPTCHA_FFMPEG || 'ffmpeg';
}

export function systemProxy(env = process.env, platform = process.platform) {
  if (env.ORC_NO_PROXY === '1' || env.RECAPTCHA_NO_PROXY === '1') return null;
  for (const k of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) {
    const v = env[k];
    if (!v) continue;
    try { const u = new URL(v); if (u.hostname && u.port) return { host: u.hostname, port: Number(u.port) }; } catch {}
  }
  if (platform === 'darwin') {
    try {
      const out = execFileSync('/usr/sbin/scutil', ['--proxy'], { timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
      const get = (k) => { const m = out.match(new RegExp(`^\\s*${k}\\s*:\\s*(.+)$`, 'm')); return m ? m[1].trim() : ''; };
      const host = get('HTTPSProxy') || get('HTTPProxy');
      const port = get('HTTPSPort') || get('HTTPPort');
      if (host && port) return { host, port: Number(port) };
    } catch {}
  }
  return null;
}

export function openTunnel(proxy, targetHost, targetPort, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: proxy.host, port: proxy.port, method: 'CONNECT', path: `${targetHost}:${targetPort}`,
      headers: { Host: `${targetHost}:${targetPort}` },
    });
    const timer = setTimeout(() => req.destroy(new Error('proxy CONNECT 超时')), timeoutMs);
    req.on('connect', (res, socket) => {
      clearTimeout(timer);
      if (res.statusCode !== 200) { socket.destroy(); reject(new Error('proxy CONNECT ' + res.statusCode)); return; }
      const tlsSock = tls.connect({ socket, servername: targetHost, ALPNProtocols: ['http/1.1'] });
      tlsSock.once('secureConnect', () => resolve(tlsSock));
      tlsSock.once('error', reject);
    });
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    req.end();
  });
}

export async function httpOnce(target, { method = 'GET', headers = {}, body = null, timeoutMs = 30000 } = {}, proxy) {
  const u = new URL(target);
  const isHttps = u.protocol === 'https:';
  const port = Number(u.port || (isHttps ? 443 : 80));
  const reqPath = u.pathname + u.search;
  const hdrs = { Host: u.host, ...headers };
  if (body) hdrs['Content-Length'] = Buffer.byteLength(body);
  const cb = (resolve, reject) => (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), url: target }));
    res.on('error', reject);
  };
  let sock = null;
  if (proxy && isHttps) {
    sock = await openTunnel(proxy, u.hostname, port, 10000);
    return new Promise((resolve, reject) => {
      const agent = new http.Agent({ keepAlive: false });
      agent.createConnection = () => sock;
      const req = http.request({ host: u.hostname, port, path: reqPath, method, headers: hdrs, agent, timeout: timeoutMs }, cb(resolve, reject));
      req.on('timeout', () => req.destroy(new Error('请求超时')));
      req.on('error', reject);
      req.end(body || undefined);
    });
  }
  if (proxy && !isHttps) {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: proxy.host, port: proxy.port, path: u.href, method, headers: hdrs, timeout: timeoutMs }, cb(resolve, reject));
      req.on('timeout', () => req.destroy(new Error('请求超时')));
      req.on('error', reject);
      req.end(body || undefined);
    });
  }
  const mod = isHttps ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request({ host: u.hostname, port, path: reqPath, method, headers: hdrs, timeout: timeoutMs, servername: isHttps ? u.hostname : undefined }, cb(resolve, reject));
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    req.end(body || undefined);
  });
}

export async function httpFollow(url, opts = {}, maxRedirects = 5) {
  const proxy = opts.proxy !== undefined ? opts.proxy : systemProxy();
  let cur = url;
  let o = opts;
  for (let i = 0; i <= maxRedirects; i++) {
    const res = await httpOnce(cur, { method: o.method, headers: o.headers, body: o.body, timeoutMs: o.timeoutMs }, proxy);
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      cur = new URL(res.headers.location, cur).toString();
      if (res.status === 303) o = { ...o, method: 'GET', body: null };
      continue;
    }
    return res;
  }
  throw new Error('重定向次数过多');
}

export async function downloadAudioNode(url, dest, opts = {}) {
  const proxy = opts.proxy !== undefined ? opts.proxy : systemProxy();
  const res = await httpFollow(url, { timeoutMs: 30000, headers: { 'User-Agent': 'Mozilla/5.0' }, proxy });
  if (res.status !== 200) throw new Error('音频下载 HTTP ' + res.status);
  fs.writeFileSync(dest, res.body);
  return res.body;
}

// 旧回退路径：Python urllib（会走系统代理）
export function downloadAudio(url, dest, python) {
  execFileSync(python, ['-c', 'import sys,urllib.request; urllib.request.urlretrieve(sys.argv[1], sys.argv[2])', url, dest], {
    timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return fs.readFileSync(dest);
}

export function sttKeyInfo({ env = process.env, keyFile = '' } = {}) {
  const fromEnv = String(env.ORC_STT_KEY || env.RECAPTCHA_STT_KEY || '').trim();
  if (fromEnv) return { key: fromEnv, source: 'env', file: null };
  const file = keyFile || env.ORC_STT_KEY_FILE || env.RECAPTCHA_STT_KEY_FILE || path.join(ROOT, 'stt-key.txt');
  try {
    const k = fs.readFileSync(file, 'utf8').trim();
    if (k) return { key: k, source: 'file', file };
  } catch {}
  return { key: '', source: 'none', file };
}

export function sttKey(options = {}) {
  return sttKeyInfo(options).key;
}

export function parseSttNdjson(text) {
  for (const line of String(text || '').split('\n')) {
    if (!line) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    const result = obj && obj.result;
    if (!Array.isArray(result) || !result.length) continue;
    const alts = result[0].alternative || [];
    if (!alts.length) return '';
    return typeof alts[0].transcript === 'string' ? alts[0].transcript : '';
  }
  return '';
}

export async function sttNode(mp3Path, key, lang = 'en-US', env = process.env) {
  const flac = execFileSync(ffmpegBin(env), ['-y', '-loglevel', 'error', '-i', mp3Path, '-ar', '16000', '-ac', '1', '-c:a', 'flac', '-f', 'flac', 'pipe:1'], {
    maxBuffer: 16 * 1024 * 1024, timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const p = `/speech-api/v2/recognize?client=chromium&lang=${encodeURIComponent(lang)}&key=${encodeURIComponent(key)}&pFilter=0`;
  const res = await httpFollow('https://www.google.com' + p, {
    method: 'POST',
    headers: { 'Content-Type': 'audio/x-flac; rate=16000', 'User-Agent': 'Mozilla/5.0' },
    body: flac,
    timeoutMs: 20000,
  });
  if (res.status !== 200) throw new Error('STT HTTP ' + res.status);
  const text = parseSttNdjson(res.body.toString('utf8'));
  if (!text) throw new Error('STT 返回空结果');
  return text;
}

export function pythonStt(wavPath, python, env = process.env) {
  let out;
  try {
    out = execFileSync(python, [path.join(ROOT, 'stt.py'), wavPath], {
      timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, PYTHONWARNINGS: 'ignore' },
    }).toString();
  } catch (e) {
    out = (e.stdout || '').toString();
    if (!out) throw new Error('STT 进程失败: ' + (e.message || e));
  }
  const j = JSON.parse(out.trim().split('\n').pop());
  if (j.error) throw new Error(j.error);
  return j.text;
}

export function mp3ToWav(mp3Path, wavPath, env = process.env) {
  execFileSync(ffmpegBin(env), ['-y', '-loglevel', 'error', '-i', mp3Path, wavPath], { timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
  return wavPath;
}
