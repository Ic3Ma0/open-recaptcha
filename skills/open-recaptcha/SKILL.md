---
name: open-recaptcha
description: 当被授权测试的页面出现 Google reCAPTCHA v2（"I'm not a robot" 复选框 / 音频挑战）且需要拿到 g-recaptcha-response token 或提交表单时使用。零依赖 Node CLI，用 chromium-headless-shell 自动点选、语音挑战、STT、Verify。不适用于 Cloudflare Turnstile（用 open-cloudflare）、reCAPTCHA v3/Enterprise、图像验证码。
---

# open-recaptcha

## 何时使用

- 目标页（已获当前会话用户授权）嵌入了 **reCAPTCHA v2** checkbox/audio challenge。
- 需要拿到 `#g-recaptcha-response` token，或在解题后提交页面表单。
- 不适用：Cloudflare Turnstile / JS 挑战 → `open-cloudflare`；纯 403 WAF → 先做 WAF 指纹；
  v3 / Enterprise / 图像验证码不在能力范围内。

## 流程

1. 确认授权目标 URL（必须由用户在当前会话明确给出；不要自行扩展域名/端口）。
2. 自检：

   ```bash
   ./bin/open-recaptcha --check --pretty
   ```

   `ok:true` 说明 Node>=22、chromium-headless-shell、ffmpeg 就绪；看 `notes` 处理缺失项。

3. 解题（stdout 单 JSON）：

   ```bash
   # 只要 token 长度（不落盘 token 值）
   ./bin/open-recaptcha --url <URL> --pretty

   # 需要原始 token：显式写到 0600 文件
   ./bin/open-recaptcha --url <URL> --token-out /tmp/orc-token.json --pretty

   # 官方 demo：过盾并提交表单
   ./bin/open-recaptcha --url https://www.google.com/recaptcha/api2/demo --submit --pretty
   ```

4. 读 `result`：
   - `solved` / `submitted`（exit 0）：成功；`token_len` > 0，必要时看 `token_out`、`submit.success`。
   - `submit_failed`（exit 1）：token 已拿到但提交未成功；检查 `--submit-selector`，或加 `--keep-open` 排查。
   - `throttled`（exit 1）：看到 `Try again later / automated queries`，**立即停止**并告知用户稍后再试；
     不要连续重试或更换代理刷。
   - `challenged`（exit 1）：挑战未过；可看 `next_steps`，必要时加 `--debug`，最多小幅重试一次。
   - `error`（exit 1）：按 `error` / `next_steps` 修环境或目标 URL。
   - exit 2：用法错误（未知选项、已移除命令/选项、缺少 URL）；按提示改命令行。

5. 清理：用了 `--keep-open` 后执行 `./bin/open-recaptcha --stop --pretty`。
   不要把 token 值、STT key、cookie 打印到对话或提交到仓库；`--token-out` 文件用完自行处理。

## 选项速查

`--url` `--submit` `--submit-selector` `--token-out` `--attempts` `--verify-timeout` `--timeout`
`--port` `--shell` `--profile` `--reset-profile` `--keep-open` `--evidence` `--no-evidence`
`--lang` `--python` `--stt-key-file` `--no-stt-fallback` `--no-proxy` `--debug` `--verbose` `--pretty`
元命令：`--check` `--stop` `--version` `--help`

完整契约：`./bin/open-recaptcha --help`。

## 环境变量（`ORC_*`，兼容旧 `RECAPTCHA_*`）

`ORC_HOME`、`ORC_SHELL`、`ORC_UA_VERSION`、`ORC_PLATFORM_VERSION`、`ORC_STT_KEY`、`ORC_STT_KEY_FILE`、
`ORC_EXTRA_FLAGS`、`ORC_DEBUG_LOG`、`ORC_NO_PROXY`、`ORC_PYTHON`、`ORC_FFMPEG`、`ORC_STT_LANG`。

## 注意

- 同一出口 IP/UA 上不要高频连打；一次失败先看 `result` 分类。
- token 与解题时的 UA/IP 绑定，通常约 2 分钟有效；提交目标时保持一致。
- 证据默认 `.open-recaptcha/cases/<case>/summary.json`（0700/0600，脱敏，无 token）；
  分享前人工复核。`--no-evidence` 可关闭。
- 更多参考：`references/install.md`、`references/security.md`、`references/recaptcha.md`。
