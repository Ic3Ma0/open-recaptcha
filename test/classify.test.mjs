import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyError, isSubmitSuccess, exitCodeFor, isOkResult, nextStepsFor } from '../lib/classify.mjs';

test('classifyError 识别 throttled', () => {
  const e = new Error('Captcha detected bot behavior: Try again later');
  e.code = 'RECAPTCHA_THROTTLED';
  assert.equal(classifyError(e), 'throttled');
  assert.equal(classifyError(new Error('Try again later ... automated queries')), 'throttled');
});

test('classifyError 区分 challenged 与 error', () => {
  assert.equal(classifyError(new Error('Audio challenge failed after 3 attempts: Failed to solve the captcha')), 'challenged');
  assert.equal(classifyError(new Error('等待条件超时: ... /api2/bframe ...')), 'challenged');
  assert.equal(classifyError(new Error('等待条件超时: ... /api2/anchor ...')), 'error');
  assert.equal(classifyError(new Error('未获取到 #g-recaptcha-response token')), 'error');
  assert.equal(classifyError(new Error('找不到 chromium-headless-shell')), 'error');
  assert.equal(classifyError(new Error('端口 9333 已被其他进程占用')), 'error');
  assert.equal(classifyError(new Error('EACCES foo')), 'error');
  assert.equal(classifyError(new Error('ffmpeg exited 1')), 'error');
  const quota = new Error('目标站点 reCAPTCHA 配额耗尽: This site is exceeding reCAPTCHA Enterprise free quota.');
  quota.code = 'RECAPTCHA_QUOTA';
  assert.equal(classifyError(quota), 'error');
});

test('isSubmitSuccess 匹配 demo 成功文案', () => {
  assert.equal(isSubmitSuccess('Yippee! You got it!'), true);
  assert.equal(isSubmitSuccess('success'), true);
  assert.equal(isSubmitSuccess('Try again'), false);
  assert.equal(isSubmitSuccess(''), false);
});

test('exitCodeFor / isOkResult 契约', () => {
  assert.equal(exitCodeFor('solved'), 0);
  assert.equal(exitCodeFor('submitted'), 0);
  assert.equal(exitCodeFor('stopped'), 0);
  assert.equal(exitCodeFor('idle'), 0);
  assert.equal(exitCodeFor('submit_failed'), 1);
  assert.equal(exitCodeFor('throttled'), 1);
  assert.equal(exitCodeFor('challenged'), 1);
  assert.equal(exitCodeFor('error'), 1);
  assert.equal(isOkResult('solved'), true);
  assert.equal(isOkResult('error'), false);
});

test('nextStepsFor 覆盖全部结果', () => {
  assert.ok(nextStepsFor('solved').length > 0);
  assert.deepEqual(nextStepsFor('submitted'), []);
  assert.ok(nextStepsFor('throttled').some((s) => /Try again later/.test(s)));
  assert.ok(nextStepsFor('challenged').some((s) => /--attempts/.test(s)));
  assert.ok(nextStepsFor('submit_failed').some((s) => /token-out/.test(s)));
  assert.ok(nextStepsFor('error', 'STT HTTP 429').some((s) => /STT/.test(s)));
  assert.ok(nextStepsFor('error', '等待条件超时 /api2/anchor').some((s) => /reCAPTCHA v2 iframe/.test(s)));
  assert.ok(nextStepsFor('error', '目标站点 reCAPTCHA 配额耗尽').some((s) => /配额耗尽/.test(s)));
  assert.ok(nextStepsFor('error').some((s) => /--check/.test(s)));
});
