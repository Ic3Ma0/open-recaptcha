// 参数解析与归一化：直接标志（无子命令），未知选项与已移除选项给出迁移提示。
import path from 'node:path';
import { usageError } from './cli.mjs';
import { stateHome } from './browser.mjs';

export const BOOL_FLAGS = new Set([
  'help', 'version', 'check', 'stop', 'submit', 'pretty', 'verbose', 'debug',
  'keep-open', 'reset-profile', 'no-evidence', 'no-stt-fallback', 'no-proxy',
]);

export const VALUE_FLAGS = new Set([
  'url', 'shell', 'port', 'profile', 'timeout', 'verify-timeout', 'attempts',
  'submit-selector', 'token-out', 'evidence', 'python', 'lang', 'stt-key-file',
]);

export const REMOVED_COMMANDS = {
  solve: '不需要子命令：直接运行 open-recaptcha --url <url> [--submit]',
  run: '不需要子命令：直接运行 open-recaptcha --url <url> [--submit]',
  fetch: '不需要子命令：直接运行 open-recaptcha --url <url> [--submit]',
  open: '不需要子命令：直接运行 open-recaptcha --url <url> [--submit]',
  bypass: '不需要子命令：直接运行 open-recaptcha --url <url> [--submit]',
  check: '改用标志 --check',
  stop: '改用标志 --stop',
  version: '改用标志 --version',
  help: '改用标志 --help',
  doctor: '改用标志 --check',
  export: '不导出 cookie；需要 token 时使用 --token-out <file>（0600 写入）',
};

export const REMOVED_OPTIONS = {
  'max-attempts': '改用 --attempts N',
  'verify-timeout-sec': '改用 --verify-timeout SEC',
  headless: '只支持 chromium-headless-shell，不需要 --headless/有头模式',
  headed: '只支持 chromium-headless-shell，不支持有头模式',
  visible: '只支持 chromium-headless-shell，不支持可见窗口',
  chrome: '改用 --shell <chromium-headless-shell 路径>',
  'no-headless': '只支持 chromium-headless-shell，不支持有头模式',
  'chrome-path': '改用 --shell <chromium-headless-shell 路径>',
};

export function parseArgs(argv = []) {
  const opts = {};
  const pos = [];
  let end = false;
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (end) { pos.push(a); continue; }
    if (a === '--') { end = true; continue; }
    if (a === '-h') { opts.help = true; continue; }
    if (!a.startsWith('--') || a === '--') { pos.push(a); continue; }
    const eq = a.indexOf('=');
    const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
    let val = eq > 0 ? a.slice(eq + 1) : undefined;
    if (Object.prototype.hasOwnProperty.call(REMOVED_OPTIONS, key)) {
      throw usageError(`选项 --${key} 已移除/不支持：${REMOVED_OPTIONS[key]}`);
    }
    if (BOOL_FLAGS.has(key)) {
      if (val === undefined) opts[key] = true;
      else if (val === 'true' || val === '1') opts[key] = true;
      else if (val === 'false' || val === '0') opts[key] = false;
      else throw usageError(`选项 --${key} 只接受 true/false`);
    } else if (VALUE_FLAGS.has(key)) {
      if (val === undefined) {
        const next = argv[i + 1];
        if (next === undefined || (String(next).startsWith('--') && String(next).length > 2)) {
          throw usageError(`选项 --${key} 需要一个值`);
        }
        val = String(argv[++i]);
      }
      opts[key] = val;
    } else {
      throw usageError(`未知选项: --${key}（open-recaptcha --help 查看用法）`);
    }
  }
  return { opts, pos };
}

function parseNumber(raw, name, { min, max, integer = false }) {
  const s = String(raw).trim();
  if (!s || !(integer ? /^\d+$/ : /^\d+(\.\d+)?$/).test(s)) throw usageError(`--${name} 必须是${integer ? '整数' : '数字'}: ${raw}`);
  const n = Number(s);
  if (!Number.isFinite(n) || n < min || n > max) throw usageError(`--${name} 超出范围 [${min}, ${max}]: ${raw}`);
  return n;
}

function parseHttpUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) throw usageError('--url 不能为空');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw usageError('--url 不是合法 URL: ' + raw); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw usageError('--url 只支持 http/https: ' + raw);
  if (!u.hostname) throw usageError('--url 缺少主机名: ' + raw);
  return u.toString();
}

export function resolvePaths(opts = {}, cwd = process.cwd(), env = process.env) {
  const profile = opts.profile !== undefined
    ? path.resolve(cwd, String(opts.profile))
    : (env.ORC_HOME ? path.join(env.ORC_HOME, 'profile') : path.join(stateHome(), 'profile'));
  const evidenceRoot = opts.evidence !== undefined
    ? path.resolve(cwd, String(opts.evidence))
    : path.resolve(cwd, '.open-recaptcha', 'cases');
  const tokenOut = opts['token-out'] !== undefined ? path.resolve(cwd, String(opts['token-out'])) : '';
  const sttKeyFile = opts['stt-key-file'] !== undefined ? path.resolve(cwd, String(opts['stt-key-file'])) : '';
  return { profile, evidenceRoot, tokenOut, sttKeyFile, explicitProfile: opts.profile !== undefined };
}

export function normalizeOptions(opts = {}, pos = [], env = process.env) {
  const meta = {
    help: !!opts.help, version: !!opts.version, check: !!opts.check, stop: !!opts.stop,
  };
  const isMeta = meta.help || meta.version || meta.check || meta.stop;

  if (pos.length && Object.prototype.hasOwnProperty.call(REMOVED_COMMANDS, pos[0])) {
    throw usageError(`命令 "${pos[0]}" 已移除/不需要：${REMOVED_COMMANDS[pos[0]]}`);
  }
  let url = null;
  if (!isMeta) {
    let rawUrl = opts.url;
    if (pos.length) {
      if (pos.length > 1) throw usageError('只接受一个目标 URL（多余的位置参数: ' + pos.slice(1).join(' ') + '）');
      if (rawUrl) throw usageError('同时给了位置参数 URL 和 --url，只保留一个');
      rawUrl = pos[0];
    }
    if (!rawUrl) throw usageError('缺少 --url <url>（要过 reCAPTCHA v2 的页面地址）');
    url = parseHttpUrl(rawUrl);
  } else if (pos.length) {
    throw usageError('多余的参数: ' + pos.join(' '));
  }
  if (opts.url !== undefined && !isMeta) url = parseHttpUrl(opts.url);

  const paths = resolvePaths(opts, process.cwd(), env);
  if (opts['reset-profile'] && opts.profile !== undefined) {
    throw usageError('--reset-profile 只作用于工具管理的默认 profile；自定义 --profile 请自行处理');
  }

  const submitSelector = opts['submit-selector'] !== undefined ? String(opts['submit-selector']).trim() : '#recaptcha-demo-submit';
  if (opts['submit-selector'] !== undefined && !submitSelector) throw usageError('--submit-selector 不能为空');

  const shell = opts.shell !== undefined ? String(opts.shell) : String(env.ORC_SHELL || env.RECAPTCHA_SHELL || '');
  const python = opts.python !== undefined ? String(opts.python) : String(env.ORC_PYTHON || env.RECAPTCHA_PYTHON || 'python3');
  const lang = opts.lang !== undefined ? String(opts.lang).trim() : String(env.ORC_STT_LANG || 'en-US');
  if (!lang) throw usageError('--lang 不能为空');

  return {
    meta,
    url,
    shell,
    port: opts.port !== undefined ? parseNumber(opts.port, 'port', { min: 1, max: 65535, integer: true }) : 9333,
    profile: paths.profile,
    explicitProfile: paths.explicitProfile,
    resetProfile: !!opts['reset-profile'],
    keepOpen: !!opts['keep-open'],
    tokenOut: paths.tokenOut,
    evidenceRoot: paths.evidenceRoot,
    noEvidence: !!opts['no-evidence'],
    timeoutSec: opts.timeout !== undefined ? parseNumber(opts.timeout, 'timeout', { min: 5, max: 600 }) : 90,
    verifyTimeoutSec: opts['verify-timeout'] !== undefined ? parseNumber(opts['verify-timeout'], 'verify-timeout', { min: 1, max: 120 }) : 10,
    maxAttempts: opts.attempts !== undefined ? parseNumber(opts.attempts, 'attempts', { min: 1, max: 10, integer: true }) : 3,
    submit: !!opts.submit,
    submitSelector,
    python,
    lang,
    sttKeyFile: paths.sttKeyFile,
    noSttFallback: !!opts['no-stt-fallback'],
    noProxy: !!opts['no-proxy'],
    debug: !!opts.debug,
    pretty: !!opts.pretty,
    verbose: !!opts.verbose,
    browserLog: String(env.ORC_DEBUG_LOG || ''),
  };
}
