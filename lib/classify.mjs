// 结果分类、退出码与 next_steps。
// result 枚举: solved | submitted | submit_failed | throttled | challenged | error (入口另输出 stopped/idle)
export const RESULTS = ['solved', 'submitted', 'submit_failed', 'throttled', 'challenged', 'error'];

export const SUBMIT_SUCCESS_RE = /yippee|you got it|success/i;

export function isSubmitSuccess(body) {
  return SUBMIT_SUCCESS_RE.test(String(body || ''));
}

export function exitCodeFor(result) {
  return (result === 'solved' || result === 'submitted' || result === 'stopped' || result === 'idle') ? 0 : 1;
}

export function isOkResult(result) {
  return exitCodeFor(result) === 0;
}

export function classifyError(err) {
  const msg = String((err && err.message) || err || '');
  if (err && err.code === 'RECAPTCHA_THROTTLED') return 'throttled';
  if (err && err.code === 'RECAPTCHA_QUOTA') return 'error';
  if (/Try again later|automated queries/i.test(msg)) return 'throttled';
  if (/未获取到 #g-recaptcha-response token|\/api2\/anchor|找不到 chromium-headless-shell|无法读取 headless-shell|headless-shell 启动|端口 .* 被其他进程占用|CDP WebSocket|CDP 超时|ffmpeg|ENOENT/i.test(msg)) return 'error';
  if (/Audio challenge failed|Failed to solve the captcha|OOPIF 点击失败|点击失败|页面脚本异常|cross-origin iframe|\/api2\/bframe/i.test(msg)) return 'challenged';
  if (/等待条件超时/.test(msg)) return 'challenged';
  return 'error';
}

export function nextStepsFor(result, errorMsg = '') {
  switch (result) {
    case 'solved':
      return [
        '需要提交页面表单时加 --submit',
        '需要原始 token 时加 --token-out <file>（以 0600 写入，stdout 仍只输出 token_len）',
      ];
    case 'submitted':
      return [];
    case 'submit_failed':
      return [
        '确认 --submit-selector 指向目标页面真实的提交按钮',
        '用 --keep-open 保留浏览器，然后 --stop 结束，便于手工检查页面',
        'token 已拿到时可加 --token-out <file> 自行提交',
      ];
    case 'throttled':
      return [
        'Google 提示 Try again later / automated queries，属于临时风控：暂停几分钟、降低频率后再试',
        '检查出口 IP（含代理）是否被高频使用；不要立即连续重试',
      ];
    case 'challenged':
      return [
        '可增大 --attempts / --verify-timeout 后重试一次',
        '加 --debug 查看 rec.debug 的帧信息、点击几何与验证后状态',
        '确认目标页是 reCAPTCHA v2（音频挑战），不是 v3 / Enterprise / 纯校验码',
      ];
    default: {
      const steps = ['运行 open-recaptcha --check 检查 shell / ffmpeg / STT key 状态', '加 --verbose 查看细节，必要时加 --debug'];
      if (/\/api2\/anchor/.test(String(errorMsg))) steps.unshift('页面中未找到 reCAPTCHA v2 iframe：确认 --url 指向包含 reCAPTCHA v2 组件的页面且网络可达');
      if (/配额耗尽|exceeding reCAPTCHA Enterprise free quota/i.test(String(errorMsg))) steps.unshift('目标站点 sitekey 配额耗尽或 widget 被停用：换用目标自己的测试页/站点，不要重试当前页');
      if (/STT HTTP 403|STT HTTP 429/.test(String(errorMsg))) steps.unshift('Google STT 临时拒绝：稍后重试；或设置 ORC_STT_KEY 使用自己的 key');
      return steps;
    }
  }
}
