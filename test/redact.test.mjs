import test from 'node:test';
import assert from 'node:assert/strict';
import { redactUrl, redactText, redactError, excerpt } from '../lib/redact.mjs';

test('redactUrl 脱敏 query 中的 key/token 等字段', () => {
  const out = redactUrl('https://www.google.com/recaptcha/api2/audio.mp3?k=SECRETVALUE&x=1&token=abc');
  assert.equal(out.includes('SECRETVALUE'), false);
  assert.equal(out.includes('abc'), false);
  assert.ok(out.includes('x=1'));
  assert.ok(out.includes('k=%5Bredacted%5D'));
});

test('redactUrl 非 URL 字符串走正则兜底', () => {
  const out = redactUrl('not a url ?key=SECRET&x=1');
  assert.equal(out.includes('SECRET'), false);
  assert.ok(out.includes('x=1'));
});

test('redactText 脱敏 key/cookie 与 AIza key 形态', () => {
  const fakeKey = ['AIza', 'Sy', 'TESTFAKEKEY', '0123456789012345'].join('');
  const s = redactText('url?key=' + fakeKey + ' cookie=abc; Authorization: Bearer xyz');
  assert.equal(s.includes('AIzaSy'), false);
  assert.equal(s.includes('cookie=abc'), false);
  assert.ok(s.includes('key=[redacted]'));
  assert.equal(redactText('key=plainsecret').includes('plainsecret'), false);
});

test('redactError 截断过长错误', () => {
  const s = redactError('x'.repeat(1000));
  assert.equal(s.length, 500);
  assert.equal(redactError('').length, 0);
});

test('excerpt 压缩空白并脱敏截断', () => {
  const s = excerpt('Yippee!\n\n  You    got it!  ?token=SECRET', 60);
  assert.ok(s.startsWith('Yippee! You got it!'));
  assert.equal(s.includes('SECRET'), false);
  assert.equal(excerpt('a'.repeat(200), 20).length, 20);
});
