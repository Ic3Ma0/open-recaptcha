# 安全边界

- 只处理当前会话用户明确授权的 URL；工具不内置 scope 白名单，也不提供批量/并发模式。
- `--url` 必填；只支持 http/https。不要把未授权域名交给本工具。
- `Try again later / automated queries` 视为风控信号：立即停止（`throttled`），不自动重放。
- token 值不进 stdout/stderr/证据；仅 `--token-out` 显式写出（0600）。
- STT key：优先 `ORC_STT_KEY` / `--stt-key-file`；输入 key 不在日志/JSON 中回显。
  `stt-key.txt` 是公开 Chromium 端点默认 key，分享代码前仍建议忽略或替换。
- 证据 0700/0600、脱敏、无原始 token/cookie；分享前人工复核。
- `--profile` 可能保留 Google cookie；不要外发 profile 或 `.open-recaptcha/`。
- `--reset-profile` 只作用于工具默认 profile（`$ORC_HOME/profile`），与自定义 `--profile` 同用报错。
- `--stop` 只停止 `shell.json` 记录且命令行匹配的工具浏览器。
- 仅在授权范围内提交表单；`--submit` 会真的点击目标页面按钮，先用 `--token-out` 或明确授权再使用。
