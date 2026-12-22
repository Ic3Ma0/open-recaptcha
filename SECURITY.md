# SECURITY

## 授权边界

- 只访问当前会话中用户明确给出的目标 URL。本工具**不内置 scope 白名单**，也没有隐式默认目标；
  每个调用都必须显式提供 `--url`。
- 不提供批量/并发/循环模式；一次调用只解一个页面上的一个 reCAPTCHA v2。
- 遇到 `Try again later` / `automated queries` 立即停止（`throttled`，exit 1），不做自动退避重放。
- 不向目标外回连；音频下载与 Google STT 只访问 reCAPTCHA 页面给出的音频 URL 与 Google STT 端点。

## 令牌、key 与日志

- `#g-recaptcha-response` 的 token 值只保留在内存；stdout、stderr、证据摘要、错误信息都不包含 token 值，
  只输出 `token_len`。
- 原始 token 只在显式 `--token-out <file>` 时写入，文件权限 0600。
- STT key 来源优先级：`ORC_STT_KEY` / `RECAPTCHA_STT_KEY` 环境变量 → `--stt-key-file` / `ORC_STT_KEY_FILE`
  → 工具目录 `stt-key.txt`（权限 0600）。`--check` 只报告是否存在与来源，不打印 key 内容。
- 仓库里的 `stt-key.txt` 是从 SpeechRecognition 公开默认常量复制的 Chromium STT 端点 key，不是个人凭证；
  分享或提交代码前仍建议用 `ORC_STT_KEY` 替换并忽略该文件。
- `--debug` 已把 audio src / iframe src 截断为去 query 的路径或长度；错误与响应摘录经 `redact.mjs` 脱敏。
- 自动脱敏是 best-effort；分享 `evidence` 或 profile 前人工复核。

## 文件权限与状态

- 证据：`.open-recaptcha/cases/<ts>-<hash>/`（目录 0700），`summary.json` 通过临时文件 + link 写入（0600，不覆盖已有文件）。
- `ORC_HOME`（默认 `$TMPDIR/open-recaptcha`）：`shell.json` 0600、`profile/` 0700。
- `--reset-profile` 只允许清理工具管理的默认 `$ORC_HOME/profile`；与自定义 `--profile` 同用会直接报错（exit 2）。
- `--stop` 只停止 `shell.json` 记录且命令行匹配 `chrome-headless-shell` + profile 的进程，
  不会按端口随意 kill 其他进程。
- 端口复用仅限同 port/profile/shell/UA 的工具 managed 浏览器；被其他进程占用时报错，不抢占。

## 浏览器与内存

- 固定 `chromium-headless-shell`（`--no-sandbox`；Linux 加 `--password-store=basic`），不提供有头 Chrome。
- 不用 `--enable-low-end-device-mode` 等会改变指纹的降内存开关。
- `--keep-open` 与中断可能留下 detached 浏览器；用 `open-recaptcha --stop` 停止。
- 临时音频目录位于系统临时目录，运行结束即清理；默认 profile 会保留 Google cookie，不要外发。

## 报告漏洞

请勿在公开 issue 中披露漏洞。请通过本仓库 GitHub 页面的 **Security → Report a vulnerability** 私下向维护者报告，并尽量附上复现步骤、影响范围和受影响的版本。

- 支持版本：当前发布版本（见 `package.json` 的 `version` 字段）；更早版本仅在可能时一并修复。
- 响应时限：维护者尽力在 7 天内确认收到，并在 30 天内给出初步评估。这是个人项目，响应时间为尽力而为。
