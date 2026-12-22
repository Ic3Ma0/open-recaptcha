// chromium-headless-shell 身份与 stealth 注入源。
// UA / UA-CH 默认取「headless-shell 与本机正式 Chrome 中较新的版本」：
// reCAPTCHA 会把过旧的内核版本当可疑信号（实测 shell 148 的 UA 被语音挑战拒绝，改报本机 Chrome 159 即通过）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STEALTH_SOURCE = fs.readFileSync(path.join(HERE, 'stealth-shell.js'), 'utf8');

export function isExecutable(f) {
  try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; }
}

export function installedChromeVersion(opts = {}) {
  const platform = opts.platform || process.platform;
  const env = opts.env || process.env;
  const candidates = [];
  if (platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'));
  } else if (platform === 'win32') {
    candidates.push(path.join(env.PROGRAMFILES || 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe'),
      path.join(env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google/Chrome/Application/chrome.exe'),
      path.join(env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'));
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome');
  }
  for (const p of candidates) {
    if (!isExecutable(p)) continue;
    try {
      const out = execFileSync(p, ['--version'], { timeout: 8000 }).toString();
      const v = (out.match(/([\d]+\.[\d]+\.[\d]+\.[\d]+)/) || [])[1];
      if (v) return v;
    } catch {}
  }
  return '';
}

export function compareVersions(a, b) {
  const num = (v) => String(v || '0').split('.').map((x) => Number(x) || 0);
  const x = num(a), y = num(b);
  for (let i = 0; i < 4; i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? 1 : -1;
  }
  return 0;
}

export function pickUaVersion(shellFull, opts = {}) {
  const env = opts.env || process.env;
  const override = opts.override || env.ORC_UA_VERSION || env.RECAPTCHA_UA_VERSION || '';
  if (override) return String(override);
  const chromeFull = opts.chromeFull !== undefined ? opts.chromeFull : installedChromeVersion(opts);
  if (!chromeFull) return shellFull;
  return compareVersions(chromeFull, shellFull) > 0 ? chromeFull : shellFull;
}

function macosProductVersion(env = process.env, platform = process.platform) {
  if (platform !== 'darwin') return '';
  try {
    const plist = fs.readFileSync('/System/Library/CoreServices/SystemVersion.plist', 'utf8');
    return (plist.match(/<key>ProductVersion<\/key>\s*<string>([^<]+)<\/string>/) || [])[1] || '';
  } catch { return ''; }
}

// 与 open-cloudflare 同一套 UA / UA-CH 生成逻辑；iframeMeta 用于跨域 OOPIF 会话。
export function buildIdentity(fullVersion, opts = {}) {
  const platformName = opts.platform || process.platform;
  const archName = opts.arch || process.arch;
  const env = opts.env || process.env;
  const full = String(fullVersion || '0.0.0.0');
  const major = full.split('.')[0] || '0';
  const pname = platformName === 'darwin' ? 'macOS' : platformName === 'win32' ? 'Windows' : 'Linux';
  const arch = archName === 'arm64' ? 'arm' : 'x86';
  const bitness = archName === 'ia32' ? '32' : '64';
  const uaPlatform = pname === 'macOS' ? 'Macintosh; Intel Mac OS X 10_15_7'
    : pname === 'Windows' ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64';
  const navigatorPlatform = pname === 'macOS' ? 'MacIntel' : pname === 'Windows' ? 'Win32' : 'Linux x86_64';
  const platformVersion = opts.platformVersion !== undefined
    ? opts.platformVersion
    : (pname === 'macOS' ? (env.ORC_PLATFORM_VERSION || env.ORC_SHELL_PLATFORM_VERSION || macosProductVersion(env, platformName)) : '');
  const ua = `Mozilla/5.0 (${uaPlatform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  const meta = {
    brands: [
      { brand: 'Not)A;Brand', version: '99' },
      { brand: 'Google Chrome', version: major },
      { brand: 'Chromium', version: major },
    ],
    fullVersionList: [
      { brand: 'Not)A;Brand', version: '99.0.0.0' },
      { brand: 'Google Chrome', version: full },
      { brand: 'Chromium', version: full },
    ],
    fullVersion: full, platform: pname, platformVersion,
    architecture: arch, model: '', mobile: false, bitness, wow64: false, formFactors: ['Desktop'],
  };
  const iframeMeta = {
    brands: [{ brand: 'Not/A)Brand', version: '99' }, { brand: 'Chromium', version: major }],
    fullVersionList: [], fullVersion: full, platform: pname, platformVersion: '',
    architecture: '', model: '', mobile: false, bitness: '', wow64: false,
  };
  return { ua, meta, iframeMeta, navigatorPlatform, fullVersion: full, major, platform: pname, arch, bitness, platformVersion };
}
