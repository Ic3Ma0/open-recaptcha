import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildShellArgs, findShell, stateHome, defaultProfile, stateFile,
  readState, writeState, clearState, isAlive, stopBrowser,
} from '../lib/browser.mjs';

test('buildShellArgs 包含低内存与反自动化参数', () => {
  const args = buildShellArgs({
    port: 9333, profile: '/tmp/prof',
    identity: { ua: 'Mozilla/5.0 Test' }, platform: 'darwin',
    env: { ORC_EXTRA_FLAGS: '--foo --bar=1' },
  });
  assert.ok(args.includes('--remote-debugging-port=9333'));
  assert.ok(args.includes('--user-data-dir=/tmp/prof'));
  assert.ok(args.includes('--in-process-gpu'));
  assert.ok(args.includes('--enable-features=NetworkServiceInProcess2'));
  assert.ok(args.includes('--disable-features=Translate,MediaRouter,AudioServiceOutOfProcess'));
  assert.ok(args.includes('--js-flags=--max-old-space-size=64 --optimize-for-size'));
  assert.ok(args.includes('--user-agent=Mozilla/5.0 Test'));
  assert.ok(args.includes('--use-angle=metal'));
  assert.ok(args.includes('--disable-blink-features=AutomationControlled'));
  assert.ok(args.includes('--autoplay-policy=no-user-gesture-required'));
  assert.ok(args.includes('--foo'));
  assert.ok(args.includes('--bar=1'));
  assert.equal(args.includes('--password-store=basic'), false);
  assert.deepEqual(args.slice(-2), ['--no-sandbox', 'about:blank']);
});

test('buildShellArgs Linux 加 password-store，兼容 RECAPTCHA_EXTRA_FLAGS', () => {
  const args = buildShellArgs({
    port: 1, profile: '/p', identity: { ua: 'U' }, platform: 'linux',
    env: { RECAPTCHA_EXTRA_FLAGS: '--legacy' },
  });
  assert.ok(args.includes('--password-store=basic'));
  assert.ok(args.includes('--legacy'));
});

test('buildShellArgs 不启用 low-end-device / single-process', () => {
  const args = buildShellArgs({ port: 1, profile: '/p', identity: { ua: 'U' }, env: {} });
  assert.equal(args.some((a) => a.includes('low-end-device')), false);
  assert.equal(args.some((a) => a.includes('single-process')), false);
  assert.equal(args.some((a) => a.includes('enable-low-end')), false);
});

test('findShell 显式路径不可执行时报错；空路径返回 null 或找到真实 shell', () => {
  assert.throws(() => findShell('/definitely/not/here/chrome-headless-shell'), /不可执行/);
  const s = findShell('');
  if (s !== null) {
    assert.equal(typeof s, 'string');
    assert.ok(fs.existsSync(s));
  }
});

test('state 读写、默认路径与 ORC_HOME', () => {
  const oldHome = process.env.ORC_HOME;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-test-state-'));
  try {
    process.env.ORC_HOME = tmp;
    assert.equal(stateHome(), tmp);
    assert.equal(defaultProfile(), path.join(tmp, 'profile'));
    assert.equal(stateFile(), path.join(tmp, 'shell.json'));
    assert.equal(readState(), null);
    const st = { pid: process.pid, port: 9333, profile: '/p', shell: '/s', ua_version: '159.0.0.0' };
    writeState(st);
    assert.equal(fs.statSync(stateFile()).mode & 0o777, 0o600);
    assert.deepEqual(readState(), st);
    clearState();
    assert.equal(readState(), null);
  } finally {
    if (oldHome === undefined) delete process.env.ORC_HOME; else process.env.ORC_HOME = oldHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('isAlive 识别当前进程与不存在 pid', () => {
  assert.equal(isAlive(process.pid), true);
  assert.equal(isAlive(0), false);
  assert.equal(isAlive(undefined), false);
});

test('stopBrowser 对空状态返回 idle 且不触碰其他进程', async () => {
  const oldHome = process.env.ORC_HOME;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-test-stop-'));
  try {
    process.env.ORC_HOME = tmp;
    assert.deepEqual(await stopBrowser({ state: null }), {
      result: 'idle', stopped: false, port: null, pid: null, reason: 'not_running',
    });
    // 伪造 state 指向当前测试进程（不是 headless-shell）：不能被杀，只清理状态
    writeState({ pid: process.pid, port: 1, profile: '/fake-profile', shell: '/fake' });
    const r = await stopBrowser();
    assert.equal(r.result, 'idle');
    assert.equal(r.stopped, false);
    assert.equal(isAlive(process.pid), true);
    assert.equal(readState(), null);
  } finally {
    if (oldHome === undefined) delete process.env.ORC_HOME; else process.env.ORC_HOME = oldHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
