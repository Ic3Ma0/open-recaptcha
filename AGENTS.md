# AGENTS.md — open-recaptcha

最短契约（Claude Code / Codex / 其他 agent 通用）：

- **先问是否授权**：只有当用户在当前会话中给出/确认了目标 URL，才运行本工具。
- **优先 `--check --pretty`**：确认 `ok:true`（Node>=22、chromium-headless-shell、ffmpeg）。
- **解题**：`./bin/open-recaptcha --url <url> [--submit] [--token-out <file>] --pretty`。
  没有子命令；stdout 是单个 JSON，按 `result` / `ok` / `next_steps` 判断下一步。
- **结果**：exit 0 = `solved`/`submitted`；exit 1 = `submit_failed`/`throttled`/`challenged`/`error`；
  exit 2 = 用法错误。
- **token**：只在需要时用 `--token-out` 写入 0600 文件；不要打印 token 值、STT key、cookie。
- **限速**：遇到 `throttled` 立即停下告知用户，不重试、不换代理刷。
- **清理**：用了 `--keep-open` 就记得 `--stop`；不要删除用户的 profile 或证据。
- **不适用**：Cloudflare Turnstile 用 `open-cloudflare`；v3/Enterprise/图像验证码不在范围内。
- **开发**：`npm test` 离线；`npm run test:e2e` 打真实 Google demo（消耗一次挑战）；改完跑两者。
- 完整指南：`./bin/open-recaptcha --help` / `SKILL-GUIDE.md`。安全边界：`SECURITY.md`。
