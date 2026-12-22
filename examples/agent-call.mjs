#!/usr/bin/env node
// 最小 agent 调用示例：spawn CLI、解析单个 JSON stdout、按 result 分支。
// 用法：node examples/agent-call.mjs https://www.google.com/recaptcha/api2/demo
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '..', 'bin', 'open-recaptcha');
const url = process.argv[2];
if (!url) {
  process.stderr.write('usage: node examples/agent-call.mjs <authorized-url> [--submit]\n');
  process.exit(2);
}
const extra = process.argv.slice(3);

let out = '';
let code = 0;
try {
  out = execFileSync(cli, ['--url', url, '--pretty', ...extra], { encoding: 'utf8' });
} catch (e) {
  out = String(e.stdout || '');
  code = typeof e.status === 'number' ? e.status : 1;
}

let rec;
try { rec = JSON.parse(out); } catch {
  process.stderr.write('stdout 不是单个 JSON\n');
  process.exit(1);
}

// 不要把 token 值、STT key、cookie 输出到日志；这里只打印安全字段。
const summary = {
  result: rec.result,
  ok: rec.ok,
  exit_code: code,
  token_len: rec.token_len,
  token_out: rec.token_out,
  submit_success: rec.submit ? rec.submit.success : undefined,
  peak_rss_mb: rec.peak_rss_mb,
  wall_sec: rec.wall_sec,
  evidence_dir: rec.evidence_dir,
  error: rec.error,
  next_steps: rec.next_steps,
};
process.stdout.write(JSON.stringify(summary, null, 2) + '\n');

if (rec.result === 'throttled') process.exit(1);
process.exit(rec.ok ? 0 : (code || 1));
