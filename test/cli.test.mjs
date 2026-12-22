import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const cli = path.join(root, 'open-recaptcha.mjs');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function run(args, envExtra = {}) {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-cli-test-'));
  try {
    const r = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      env: { ...process.env, ORC_HOME: tmpHome, ...envExtra },
      encoding: 'utf8',
      timeout: 30000,
    });
    return { ...r, json: tryJson(r.stdout) };
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}

function tryJson(s) {
  try { return JSON.parse(s); } catch { return null; }
}

test('--version 输出单个 JSON 并 exit 0', () => {
  const r = run(['--version']);
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  assert.deepEqual(r.json, { tool: 'open-recaptcha', version: pkg.version });
  assert.equal(r.stdout.trim().split('\n').length, 1);
});

test('--version --pretty 两空格缩进', () => {
  const r = run(['--version', '--pretty']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /\n  "tool": "open-recaptcha"/);
  assert.equal(r.json.version, pkg.version);
});

test('--help / -h 输出指南并带起止标记', () => {
  for (const flag of ['--help', '-h']) {
    const r = run([flag]);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.ok(r.stdout.startsWith(`[open-recaptcha:help] 中文使用指南 v${pkg.version}\n`));
    assert.ok(r.stdout.trimEnd().endsWith(`[open-recaptcha:help] end of guide v${pkg.version}`));
    for (const needle of ['--url', '--token-out', '--check', '--stop', 'result', 'throttled']) {
      assert.ok(r.stdout.includes(needle), 'help missing ' + needle);
    }
  }
});

test('缺少 --url / 未知选项 / 已移除命令或选项 / 非法值 全部 JSON exit 2', () => {
  const cases = [
    [[], /缺少 --url/],
    [['--wat'], /未知选项: --wat/],
    [['solve', '--url', 'https://x.test'], /不需要子命令/],
    [['stop'], /--stop/],
    [['--url', 'https://x.test', '--max-attempts', '3'], /--attempts/],
    [['--url', 'ftp://x.test/'], /只支持 http\/https/],
    [['--url', 'https://x.test', '--attempts', '0'], /--attempts/],
    [['--url', 'https://x.test', '--reset-profile', '--profile', '/tmp/p'], /默认 profile/],
  ];
  for (const [args, re] of cases) {
    const r = run(args);
    assert.equal(r.status, 2, 'args=' + args.join(' '));
    assert.equal(r.stderr, '');
    assert.ok(r.json, 'stdout not JSON for ' + args.join(' '));
    assert.equal(r.json.result, 'error');
    assert.equal(r.json.ok, false);
    assert.equal(r.json.tool, 'open-recaptcha');
    assert.match(r.json.error, re);
    assert.ok(Array.isArray(r.json.next_steps) && r.json.next_steps.length > 0);
  }
});

test('--stop 无状态时返回 idle exit 0', () => {
  const r = run(['--stop', '--pretty']);
  assert.equal(r.status, 0);
  assert.equal(r.json.result, 'idle');
  assert.equal(r.json.stopped, false);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.tool, 'open-recaptcha');
});

test('--check 输出结构化环境信息且不泄漏 STT key', () => {
  const r = run(['--check', '--pretty']);
  assert.ok(r.status === 0 || r.status === 1);
  assert.equal(r.stderr, '');
  assert.ok(r.json, 'check stdout must be JSON');
  assert.equal(r.json.tool, 'open-recaptcha');
  assert.equal(r.json.version, pkg.version);
  assert.equal(typeof r.json.node, 'string');
  assert.equal(typeof r.json.platform, 'string');
  assert.equal(typeof r.json.shell.found, 'boolean');
  assert.equal(typeof r.json.running, 'boolean');
  assert.equal(typeof r.json.port, 'number');
  assert.equal(typeof r.json.profile, 'string');
  assert.equal(typeof r.json.evidence_root, 'string');
  assert.ok(Array.isArray(r.json.notes));
  assert.equal(typeof r.json.stt_key.present, 'boolean');
  assert.equal(typeof r.json.stt_key.source, 'string');
  assert.equal('key' in r.json.stt_key, false);
  try {
    const keyText = fs.readFileSync(path.join(root, 'stt-key.txt'), 'utf8').trim();
    if (keyText) assert.equal(r.stdout.includes(keyText), false, 'STT key leaked to stdout');
  } catch {}
  assert.ok(r.json.result === 'checked' || r.json.result === 'error');
});

test('ERR 用法错误在 --pretty 下仍是合法 JSON', () => {
  const r = run(['--pretty', '--nope']);
  assert.equal(r.status, 2);
  assert.ok(r.json);
  assert.match(r.stdout, /\n  "result": "error"/);
});
