#!/usr/bin/env node
// open-recaptcha 入口：直接标志（无子命令），单 JSON stdout 契约。
// 元命令：--version / --help / --check / --stop；默认执行 solve。
import './lib/tune-v8.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { TOOL, VERSION, NL, emit, writeAll } from './lib/cli.mjs';
import { parseArgs, normalizeOptions } from './lib/options.mjs';
import { findShell, shellVersion, pingBrowser, readState, stateHome, httpGetJson, stopBrowser } from './lib/browser.mjs';
import { pickUaVersion, buildIdentity, installedChromeVersion } from './lib/stealth.mjs';
import { ffmpegBin, sttKeyInfo } from './lib/stt.mjs';
import { redactError } from './lib/redact.mjs';
import { runSolve } from './lib/commands/solve.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

function toolVersion() {
  return { tool: TOOL, version: VERSION };
}

function printHelp() {
  let guide = '';
  try { guide = fs.readFileSync(path.join(ROOT, 'SKILL-GUIDE.md'), 'utf8'); } catch {}
  if (!guide.trim()) {
    guide = [
      '# open-recaptcha 使用指南',
      '',
      '用法: open-recaptcha --url <url> [--submit] [--token-out <file>] [选项]',
      '元命令: --check | --stop | --version | --help',
      '',
    ].join(NL);
  }
  const text = `[${TOOL}:help] 中文使用指南 v${VERSION}${NL}${guide.replace(/\s+$/, '')}${NL}[${TOOL}:help] end of guide v${VERSION}${NL}`;
  writeAll(1, text);
}

function cmdVersion() {
  try {
    const out = execFileSync('ffmpeg', ['-version'], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    return out.split(NL)[0].trim();
  } catch { return ''; }
}

function cmdVersionOf(bin, arg = '--version') {
  try {
    return execFileSync(bin, [arg], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim().split(NL)[0];
  } catch { return ''; }
}

function versionAtLeast(v, major) {
  const n = Number(String(v || '').split('.')[0]);
  return Number.isFinite(n) && n >= major;
}

async function runCheck(opts) {
  const notes = [];
  const nodeVersion = process.versions.node;
  const nodeOk = versionAtLeast(nodeVersion, 22);
  if (!nodeOk) notes.push(`Node 版本过低（${nodeVersion}），需要 >= 22`);

  let shellPath = null;
  let shellErr = '';
  try { shellPath = findShell(opts.shell); } catch (e) { shellErr = e.message; }
  const shellFound = !!shellPath;
  const ver = shellPath ? shellVersion(shellPath) : null;
  if (!shellFound) notes.push(shellErr || '未找到 chromium-headless-shell：安装 Playwright 缓存，或设置 ORC_SHELL / --shell');
  if (shellPath && !ver) notes.push('找到了 headless-shell 但无法读取版本: ' + shellPath);

  const chromeFull = installedChromeVersion();
  const uaVersion = ver ? pickUaVersion(ver.full) : '';
  const identity = uaVersion ? buildIdentity(uaVersion) : null;
  if (ver) notes.push(`UA 报告版本 ${uaVersion}（shell ${ver.full}，本机 Chrome ${chromeFull || '未检测到'}）`);

  const ffmpeg = cmdVersion();
  if (!ffmpeg) notes.push('未找到 ffmpeg：音频转码与 STT 依赖它');
  const pythonOut = cmdVersionOf(opts.python, '--version');
  if (!pythonOut) notes.push(`未找到 ${opts.python}：仅影响 Python 回退路径（stt.py）`);
  const sttInfo = sttKeyInfo({ keyFile: opts.sttKeyFile });
  if (!sttInfo.key) notes.push('未找到 STT key（ORC_STT_KEY / --stt-key-file / stt-key.txt）：Node STT 不可用，将回退 Python');
  else if (sttInfo.source === 'file') notes.push('STT key 来自文件: ' + sttInfo.file);
  else notes.push('STT key 来自环境变量 ORC_STT_KEY');

  const running = await pingBrowser(opts.port);
  const state = readState();
  let browserVersion = '';
  if (running) {
    try {
      const v = await httpGetJson(`http://127.0.0.1:${opts.port}/json/version`, 1200);
      browserVersion = v && v.Browser ? String(v.Browser) : '';
    } catch {}
    notes.push(`端口 ${opts.port} 上有可调试浏览器${browserVersion ? '（' + browserVersion + '）' : ''}`);
  }
  if (state && !running) notes.push('发现过期的 shell.json 状态文件，下次运行/--stop 会自动清理');

  const ok = nodeOk && shellFound && !!ver && !!ffmpeg;
  const rec = {
    ...toolVersion(),
    result: ok ? 'checked' : 'error',
    ok,
    node: nodeVersion,
    platform: process.platform + '-' + process.arch,
    shell: {
      path: shellPath,
      found: shellFound,
      version: ver ? ver.full : null,
      version_raw: ver ? ver.raw : null,
      source: opts.shell ? 'flag_or_env' : 'auto',
    },
    chrome_version: chromeFull || null,
    ua_version: uaVersion || null,
    identity: identity ? {
      ua: identity.ua,
      platform: identity.platform,
      navigator_platform: identity.navigatorPlatform,
      platform_version: identity.platformVersion,
      architecture: identity.arch,
      bitness: identity.bitness,
    } : null,
    ffmpeg: ffmpeg || null,
    python: pythonOut || null,
    stt_key: {
      present: !!sttInfo.key,
      source: sttInfo.source,
      file: sttInfo.file,
    },
    running,
    browser_version: browserVersion || null,
    state: state ? {
      pid: state.pid, port: state.port, profile: state.profile,
      shell: state.shell, ua_version: state.ua_version, started_at: state.started_at,
    } : null,
    port: opts.port,
    state_home: stateHome(),
    profile: opts.profile,
    evidence_root: opts.evidenceRoot,
    notes,
    next_steps: ok ? [] : ['按 notes 修复环境后重跑 open-recaptcha --check'],
  };
  return { rec, exitCode: ok ? 0 : 1 };
}

function failJson(err, code, pretty) {
  const obj = {
    ...toolVersion(),
    result: 'error',
    ok: false,
    error: redactError(err && err.message || err),
    exit_code: code,
    next_steps: ['运行 open-recaptcha --help 查看用法与示例'],
  };
  emit(obj, { pretty: !!pretty });
  return code;
}

async function main() {
  const argv = process.argv.slice(2);
  const prettyHint = argv.includes('--pretty');
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    return failJson(e, e.exitCode || 2, prettyHint);
  }
  let opts;
  try {
    opts = normalizeOptions(parsed.opts, parsed.pos);
  } catch (e) {
    return failJson(e, e.exitCode || 2, !!parsed.opts.pretty);
  }

  if (opts.meta.help) { printHelp(); return 0; }
  if (opts.meta.version) { emit(toolVersion(), opts); return 0; }

  if (opts.meta.check) {
    const { rec, exitCode } = await runCheck(opts);
    emit(rec, opts);
    return exitCode;
  }
  if (opts.meta.stop) {
    try {
      const stopped = await stopBrowser({ state: readState() });
      emit({
        ...toolVersion(),
        result: stopped.result,
        ok: true,
        ...stopped,
        next_steps: [],
      }, opts);
      return 0;
    } catch (e) {
      emit({
        ...toolVersion(), result: 'error', ok: false,
        error: redactError(e.message), next_steps: ['检查端口占用或手动结束 chrome-headless-shell 进程'],
      }, opts);
      return 1;
    }
  }

  const { rec, exitCode } = await runSolve(opts);
  emit(rec, opts);
  return exitCode;
}

main().then((code) => process.exit(code ?? 0)).catch((e) => {
  emit({
    ...toolVersion(), result: 'error', ok: false,
    error: redactError(e && e.message || e),
    next_steps: ['加 --verbose 重试；若是用法问题运行 open-recaptcha --help'],
  }, { pretty: process.argv.includes('--pretty') });
  process.exit(1);
});
