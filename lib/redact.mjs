// 脱敏与令牌安全：stdout / 日志 / 证据都不输出 token、key、cookie 值。
export function redactUrl(raw) {
  const s = String(raw || '');
  try {
    const u = new URL(s);
    const keys = [...u.searchParams.keys()];
    for (const k of keys) {
      if (/^(key|token|k|response|g-recaptcha-response|__cf|cf_clearance|cookie|session|sid|auth)$/i.test(k)) u.searchParams.set(k, '[redacted]');
    }
    if (u.username || u.password) { u.username = ''; u.password = ''; }
    return u.toString();
  } catch {
    return s.replace(/([?&](?:key|token|k|response|cookie|session)=)[^&\s]+/gi, '$1[redacted]');
  }
}

export function redactText(raw) {
  let s = String(raw || '');
  s = s.replace(/([?&](?:key|token|k|response|cookie|session|sid|auth)=)[^&\s"']+/gi, '$1[redacted]');
  s = s.replace(/((?:api[_-]?key|key|token|authorization|cookie)\s*[:=]\s*)[^\s"',;]+/gi, '$1[redacted]');
  s = s.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[redacted-key]');
  return s;
}

export function redactError(msg) {
  return redactText(String(msg || '')).slice(0, 500);
}

export function excerpt(body, max = 120) {
  return redactText(String(body || '').replace(/\s+/g, ' ').trim()).slice(0, max);
}
