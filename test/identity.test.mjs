import test from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, pickUaVersion, buildIdentity, STEALTH_SOURCE } from '../lib/stealth.mjs';

test('compareVersions 按数字逐段比较', () => {
  assert.equal(compareVersions('159.0.8154.113', '148.0.7778.0'), 1);
  assert.equal(compareVersions('148.0.7778.0', '159.0.8154.113'), -1);
  assert.equal(compareVersions('148.0.0.0', '148.0.0.0'), 0);
  assert.equal(compareVersions('159.0.0.0', '159.0.0.1'), -1);
});

test('pickUaVersion 取较新版本，并支持环境覆盖', () => {
  assert.equal(pickUaVersion('148.0.7778.0', { chromeFull: '159.0.8154.113', env: {} }), '159.0.8154.113');
  assert.equal(pickUaVersion('159.0.8154.113', { chromeFull: '148.0.0.0', env: {} }), '159.0.8154.113');
  assert.equal(pickUaVersion('148.0.0.0', { chromeFull: '', env: {} }), '148.0.0.0');
  assert.equal(pickUaVersion('148.0.0.0', { chromeFull: '159.0.0.0', env: { ORC_UA_VERSION: '160.0.1.2' } }), '160.0.1.2');
  assert.equal(pickUaVersion('148.0.0.0', { chromeFull: '159.0.0.0', env: { RECAPTCHA_UA_VERSION: '150.0.0.0' } }), '150.0.0.0');
  assert.equal(pickUaVersion('148.0.0.0', { override: '161.0.0.0', env: { ORC_UA_VERSION: 'x' } }), '161.0.0.0');
});

test('buildIdentity macOS UA / UA-CH / iframeMeta 一致', () => {
  const id = buildIdentity('159.0.8154.113', { platform: 'darwin', arch: 'arm64', platformVersion: '15.2.0' });
  assert.equal(id.major, '159');
  assert.equal(id.ua, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36');
  assert.equal(id.navigatorPlatform, 'MacIntel');
  assert.equal(id.platform, 'macOS');
  assert.equal(id.arch, 'arm');
  assert.equal(id.bitness, '64');
  assert.equal(id.meta.platformVersion, '15.2.0');
  assert.equal(id.meta.fullVersion, '159.0.8154.113');
  assert.ok(id.meta.brands.some((b) => b.brand === 'Google Chrome' && b.version === '159'));
  assert.ok(id.meta.fullVersionList.some((b) => b.brand === 'Chromium' && b.version === '159.0.8154.113'));
  assert.equal(id.iframeMeta.fullVersion, '159.0.8154.113');
  assert.equal(id.iframeMeta.platformVersion, '');
  assert.equal(id.iframeMeta.fullVersionList.length, 0);
  assert.ok(id.iframeMeta.brands.some((b) => b.brand === 'Chromium' && b.version === '159'));
});

test('buildIdentity Linux/Windows 与平台版本环境覆盖', () => {
  const lin = buildIdentity('150.0.1.2', { platform: 'linux', arch: 'x64' });
  assert.match(lin.ua, /X11; Linux x86_64/);
  assert.equal(lin.navigatorPlatform, 'Linux x86_64');
  assert.equal(lin.meta.platformVersion, '');
  assert.equal(lin.meta.architecture, 'x86');
  const win = buildIdentity('150.0.1.2', { platform: 'win32', arch: 'ia32' });
  assert.match(win.ua, /Windows NT 10.0; Win64; x64/);
  assert.equal(win.navigatorPlatform, 'Win32');
  assert.equal(win.bitness, '32');
  const mac = buildIdentity('159.0.0.0', { platform: 'darwin', arch: 'arm64', env: { ORC_PLATFORM_VERSION: '14.7.1' } });
  assert.equal(mac.meta.platformVersion, '14.7.1');
});

test('stealth 注入源包含关键伪装与 mediaDevices 伪造', () => {
  assert.equal(typeof STEALTH_SOURCE, 'string');
  assert.ok(STEALTH_SOURCE.length > 1000);
  for (const needle of ['enumerateDevices', 'getUserMedia', 'NotFoundError', 'InputDeviceInfo', 'chrome', 'plugins']) {
    assert.ok(STEALTH_SOURCE.includes(needle), 'missing ' + needle);
  }
});
