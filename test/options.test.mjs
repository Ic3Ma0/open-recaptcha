import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { parseArgs, normalizeOptions, resolvePaths, BOOL_FLAGS, VALUE_FLAGS } from '../lib/options.mjs';

test('parseArgs 支持 --key=value、布尔 =false 与 -- 终止符', () => {
  const { opts, pos } = parseArgs(['--url=https://a.test/x', '--pretty=false', '--submit=true', '--', '--literal']);
  assert.equal(opts.url, 'https://a.test/x');
  assert.equal(opts.pretty, false);
  assert.equal(opts.submit, true);
  assert.deepEqual(pos, ['--literal']);
});

test('parseArgs 值选项缺值报用法错误 exitCode=2', () => {
  assert.throws(() => parseArgs(['--url']), (e) => e.exitCode === 2 && /需要一个值/.test(e.message));
  assert.throws(() => parseArgs(['--port', '--pretty']), (e) => e.exitCode === 2 && /--port/.test(e.message));
});

test('parseArgs 未知选项与已移除选项给出迁移提示', () => {
  assert.throws(() => parseArgs(['--wat']), (e) => e.exitCode === 2 && /未知选项: --wat/.test(e.message));
  assert.throws(() => parseArgs(['--max-attempts', '3']), (e) => e.exitCode === 2 && /--attempts/.test(e.message));
  assert.throws(() => parseArgs(['--headed']), (e) => e.exitCode === 2 && /只支持 chromium-headless-shell/.test(e.message));
});

test('parseArgs 布尔非法值报错', () => {
  assert.throws(() => parseArgs(['--pretty=maybe']), (e) => e.exitCode === 2 && /只接受 true\/false/.test(e.message));
});

test('normalizeOptions 默认值与 URL 归一化', () => {
  const o = normalizeOptions({ url: 'example.com/form' }, []);
  assert.equal(o.url, 'https://example.com/form');
  assert.equal(o.port, 9333);
  assert.equal(o.timeoutSec, 90);
  assert.equal(o.verifyTimeoutSec, 10);
  assert.equal(o.maxAttempts, 3);
  assert.equal(o.submitSelector, '#recaptcha-demo-submit');
  assert.equal(o.lang, 'en-US');
  assert.equal(o.python, 'python3');
  assert.equal(o.evidenceRoot, path.resolve(process.cwd(), '.open-recaptcha', 'cases'));
  assert.equal(o.submit, false);
  assert.equal(o.debug, false);
  assert.equal(o.noEvidence, false);
  assert.equal(o.explicitProfile, false);
});

test('normalizeOptions 支持位置参数 URL 且拒绝冲突/多个', () => {
  assert.equal(normalizeOptions({}, ['https://demo.test/']).url, 'https://demo.test/');
  assert.throws(() => normalizeOptions({ url: 'https://a.test' }, ['https://b.test']), (e) => e.exitCode === 2 && /同时给了/.test(e.message));
  assert.throws(() => normalizeOptions({}, ['https://a.test', 'https://b.test']), (e) => e.exitCode === 2 && /只接受一个/.test(e.message));
});

test('normalizeOptions 要求 --url 并校验协议/数值范围', () => {
  assert.throws(() => normalizeOptions({}, []), (e) => e.exitCode === 2 && /缺少 --url/.test(e.message));
  assert.throws(() => normalizeOptions({ url: 'ftp://x.test/' }, []), (e) => e.exitCode === 2 && /只支持 http\/https/.test(e.message));
  assert.throws(() => normalizeOptions({ url: 'https://x.test', port: '0' }, []), (e) => e.exitCode === 2 && /--port/.test(e.message));
  assert.throws(() => normalizeOptions({ url: 'https://x.test', port: 'abc' }, []), (e) => e.exitCode === 2 && /--port/.test(e.message));
  assert.throws(() => normalizeOptions({ url: 'https://x.test', attempts: '11' }, []), (e) => e.exitCode === 2 && /--attempts/.test(e.message));
  assert.throws(() => normalizeOptions({ url: 'https://x.test', timeout: '1' }, []), (e) => e.exitCode === 2 && /--timeout/.test(e.message));
  assert.throws(() => normalizeOptions({ url: 'https://x.test', 'submit-selector': '  ' }, []), (e) => e.exitCode === 2 && /不能为空/.test(e.message));
});

test('normalizeOptions 已移除命令与元命令位置参数', () => {
  assert.throws(() => normalizeOptions({}, ['solve', '--url', 'https://x.test']), (e) => e.exitCode === 2 && /不需要子命令/.test(e.message));
  assert.throws(() => normalizeOptions({}, ['stop']), (e) => e.exitCode === 2 && /--stop/.test(e.message));
  assert.equal(normalizeOptions({ help: true }, []).meta.help, true);
  assert.equal(normalizeOptions({ version: true }, []).url, null);
  assert.throws(() => normalizeOptions({ version: true }, ['extra']), (e) => e.exitCode === 2 && /多余的参数/.test(e.message));
});

test('normalizeOptions --reset-profile 仅限默认 profile', () => {
  assert.equal(normalizeOptions({ url: 'https://x.test', 'reset-profile': true }, []).resetProfile, true);
  assert.throws(
    () => normalizeOptions({ url: 'https://x.test', 'reset-profile': true, profile: '/tmp/p' }, []),
    (e) => e.exitCode === 2 && /默认 profile/.test(e.message),
  );
});

test('normalizeOptions 环境变量回退（ORC_* 优先，兼容 RECAPTCHA_*）', () => {
  const o = normalizeOptions({ url: 'https://x.test' }, [], {
    ORC_SHELL: '/orc/shell', RECAPTCHA_SHELL: '/old/shell',
    ORC_PYTHON: 'py-orc', RECAPTCHA_PYTHON: 'py-old',
    ORC_STT_LANG: 'zh-CN', ORC_HOME: '/tmp/orc-home',
  });
  assert.equal(o.shell, '/orc/shell');
  assert.equal(o.python, 'py-orc');
  assert.equal(o.lang, 'zh-CN');
  assert.equal(o.profile, path.join('/tmp/orc-home', 'profile'));
  const legacy = normalizeOptions({ url: 'https://x.test' }, [], { RECAPTCHA_SHELL: '/old/shell', RECAPTCHA_PYTHON: 'py-old' });
  assert.equal(legacy.shell, '/old/shell');
  assert.equal(legacy.python, 'py-old');
});

test('normalizeOptions 路径与布尔映射', () => {
  const o = normalizeOptions({
    url: 'https://x.test', profile: 'prof', evidence: 'ev', 'token-out': 'tok.json',
    'stt-key-file': 'k.txt', 'keep-open': true, 'no-evidence': true, 'no-stt-fallback': true,
    'no-proxy': true, submit: true, debug: true, pretty: true, verbose: true, port: '9666',
  }, []);
  assert.equal(o.profile, path.resolve('prof'));
  assert.equal(o.evidenceRoot, path.resolve('ev'));
  assert.equal(o.tokenOut, path.resolve('tok.json'));
  assert.equal(o.sttKeyFile, path.resolve('k.txt'));
  assert.equal(o.keepOpen, true);
  assert.equal(o.noEvidence, true);
  assert.equal(o.noSttFallback, true);
  assert.equal(o.noProxy, true);
  assert.equal(o.port, 9666);
  const p = resolvePaths({'token-out': 'x'}, '/work', {});
  assert.equal(p.tokenOut, '/work/x');
});

test('标志集合不重叠', () => {
  for (const k of BOOL_FLAGS) assert.equal(VALUE_FLAGS.has(k), false, k);
});
