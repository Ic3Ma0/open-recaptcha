#!/usr/bin/env node
// 真实 e2e 自检：打一次 reCAPTCHA v2 demo（默认 Google 官方 demo），验证：
// - exit 0 / result=submitted / token_len > 0
// - stdout 不含 token 值 / STT key
// - --token-out 文件 0600 且含 token，summary evidence 目录 0700、文件 0600、不含 token 值
// - --keep-open 后 --check 显示 running、--stop 返回 stopped 且端口释放
// 用法：node selftest.mjs [--url <url>]
// 环境：ORC_E2E_URL 可替换目标（必须是你已获授权的真实 reCAPTCHA v2 测试页）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(ROOT, 'open-recaptcha.mjs');
const args = process.argv.slice(2);
let url = process.env.ORC_E2E_URL || 'https://www.google.com/recaptcha/api2/demo';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--url' && args[i + 1]) url = args[++i];
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function runNode(cliArgs, env, timeout = 150000) {
  return spawnSync(process.execPath, [CLI, ...cliArgs], {
    cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8', timeout,
  });
}

function parseOut(stdout) {
  const s = String(stdout || '').trim();
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
}

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg);
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-selftest-'));
  const home = path.join(tmp, 'home');
  const evidence = path.join(tmp, 'evidence');
  const tokenOut = path.join(tmp, 'token.json');
  const port = await freePort();
  const env = { ORC_HOME: home };
  const log = [];
  try {
    console.log('[selftest] target:', url);
    console.log('[selftest] port:', port, 'tmp:', tmp);

    const r = runNode([
      '--url', url, '--submit', '--keep-open', '--pretty',
      '--port', String(port), '--evidence', evidence, '--token-out', tokenOut,
    ], env);
    if (r.status !== 0) {
      console.error('[selftest] solve failed status=' + r.status);
      console.error(r.stdout);
      console.error(r.stderr);
      throw new Error('解决流程未成功');
    }
    const rec = parseOut(r.stdout);
    assert(rec && typeof rec === 'object', 'stdout 不是单个 JSON');
    log.push({ result: rec.result, ok: rec.ok, token_len: rec.token_len, solve_sec: rec.solve_sec, wall_sec: rec.wall_sec, peak_rss_mb: rec.peak_rss_mb });
    assert(rec.tool === 'open-recaptcha', 'tool 字段');
    assert(rec.result === 'submitted', 'result=submitted，实际 ' + rec.result);
    assert(rec.ok === true, 'ok=true');
    assert(rec.submit && rec.submit.success === true, 'submit.success');
    assert(typeof rec.token_len === 'number' && rec.token_len > 0, 'token_len>0');
    assert(typeof rec.peak_rss_mb === 'number' && rec.peak_rss_mb > 0, 'peak_rss_mb');
    assert(rec.browser && rec.browser.keep_open === true && rec.browser.running === true, 'keep-open running');
    assert(rec.token_out === tokenOut, 'token_out path');
    assert(rec.evidence_dir && rec.evidence_dir.startsWith(evidence), 'evidence_dir');
    assert(r.stderr === '', '默认无 verbose 时 stderr 为空，实际: ' + r.stderr.slice(0, 200));

    // token 文件权限与内容；绝不把 token 打印出来
    const tok = JSON.parse(fs.readFileSync(tokenOut, 'utf8'));
    assert(typeof tok.token === 'string' && tok.token.length === rec.token_len, 'token 文件长度一致');
    assert((fs.statSync(tokenOut).mode & 0o777) === 0o600, 'token 文件 0600');
    assert(!r.stdout.includes(tok.token), 'stdout 泄漏 token');
    try {
      const keyText = fs.readFileSync(path.join(ROOT, 'stt-key.txt'), 'utf8').trim();
      if (keyText) assert(!r.stdout.includes(keyText), 'stdout 泄漏 STT key');
    } catch {}

    // evidence 权限与脱敏
    const sumPath = path.join(rec.evidence_dir, 'summary.json');
    assert((fs.statSync(rec.evidence_dir).mode & 0o777) === 0o700, 'evidence dir 0700');
    assert((fs.statSync(sumPath).mode & 0o777) === 0o600, 'summary 0600');
    const sumText = fs.readFileSync(sumPath, 'utf8');
    assert(!sumText.includes(tok.token), 'summary 泄漏 token');
    const sum = JSON.parse(sumText);
    assert(sum.result === 'submitted' && sum.token_len === rec.token_len, 'summary 字段');

    // keep-open 浏览器仍在运行；--check / --stop
    const check = runNode(['--check', '--port', String(port), '--pretty'], env, 30000);
    const chk = parseOut(check.stdout);
    assert(chk && chk.running === true, '--check running=true');
    assert(chk.state && chk.state.port === port && chk.state.pid === rec.browser.pid, '--check state 匹配');
    const stop = runNode(['--stop', '--pretty'], env, 30000);
    const stp = parseOut(stop.stdout);
    assert(stop.status === 0 && stp && stp.result === 'stopped' && stp.stopped === true, '--stop stopped');
    const check2 = runNode(['--check', '--port', String(port)], env, 30000);
    const chk2 = parseOut(check2.stdout);
    assert(chk2 && chk2.running === false, '--stop 后 running=false');

    console.log('[selftest] OK', JSON.stringify(log[0]));
    console.log('[selftest] 检查项: solve+submit / token 文件 0600 / 无泄漏 / evidence 0700+0600 / keep-open / --stop');
  } finally {
    try {
      const st = runNode(['--stop'], env, 15000);
      if (st.status !== 0) console.error('[selftest] 清理 --stop 失败');
    } catch {}
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error('[selftest] FAILED:', e && e.message || e);
  process.exit(1);
});
