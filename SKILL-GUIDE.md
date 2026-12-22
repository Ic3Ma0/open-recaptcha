# open-recaptcha 使用指南

零依赖 Node CLI：用 `chromium-headless-shell` 自动完成 **reCAPTCHA v2 语音挑战**，
拿到 `#g-recaptcha-response` token（只输出长度，值仅在内存或 `--token-out` 文件里）。

只对**当前会话中用户明确授权的地址**使用；不要用于批量刷 token 或高频重放。

## 1. 最短用法

```bash
# 过盾并提交 Google 官方 demo 表单
./bin/open-recaptcha --url https://www.google.com/recaptcha/api2/demo --submit --pretty

# 只要 token：写到 0600 文件，stdout 仍只报 token_len
./bin/open-recaptcha --url https://example.test/form --token-out /tmp/token.json --pretty

# 先检查环境（不启动解题）
./bin/open-recaptcha --check --pretty

# 保留浏览器供排查，用完停止
./bin/open-recaptcha --url <url> --keep-open
./bin/open-recaptcha --stop --pretty
```

也可以把 URL 作为唯一位置参数：`open-recaptcha https://... --submit`。
**没有子命令**；`solve`/`fetch`/`stop` 等旧写法会给出迁移提示并 exit 2。

## 2. 常用选项

| 选项 | 说明 | 默认 |
|---|---|---|
| `--url <url>` | 包含 reCAPTCHA v2 的页面（只支持 http/https） | 必填 |
| `--submit` | 过盾后点击页面提交按钮并判断成功文案 | 关 |
| `--submit-selector <css>` | 提交按钮选择器 | `#recaptcha-demo-submit` |
| `--token-out <file>` | 显式写出 token JSON（0600） | 不写 |
| `--attempts <1-10>` | 音频挑战最多尝试次数 | `3` |
| `--verify-timeout <秒>` | 点 Verify 后等待通过的时间 | `10` |
| `--timeout <秒>` | 整个解题流程上限（5–600） | `90` |
| `--port <1-65535>` | 本地 CDP 调试端口 | `9333` |
| `--shell <path>` | 指定 chromium-headless-shell（或 `ORC_SHELL`） | 自动查找 |
| `--profile <dir>` | 持久化浏览器 profile（或 `ORC_HOME/profile`） | `$ORC_HOME/profile` |
| `--reset-profile` | 清理工具管理的默认 profile 后再启动（不能与 `--profile` 同用） | 关 |
| `--keep-open` | 结束后保留浏览器；再次运行同参数会复用，`--stop` 停止 | 关 |
| `--evidence <dir>` | 证据根目录；每次运行一个 `0700` case 目录 | `.open-recaptcha/cases` |
| `--no-evidence` | 不写证据 | 关 |
| `--lang <bcp47>` | STT 语言 | `en-US` |
| `--python <bin>` | Python 回退路径解释器 | `python3` |
| `--stt-key-file <file>` | STT key 文件 | 工具目录 `stt-key.txt` |
| `--no-stt-fallback` | Node STT 失败时不回退 `stt.py`，直接报错 | 关 |
| `--no-proxy` | 下载音频/调 STT 时不用系统代理或环境代理 | 关 |
| `--debug` | 输出指纹、点击几何、STT/错误详情（已脱敏） | 关 |
| `--verbose` | stderr 输出 `[open-recaptcha] ...` 过程日志 | 关 |
| `--pretty` | stdout JSON 按 2 空格缩进 | 关 |

元命令：`--check`（环境自检）、`--stop`（停止 managed 浏览器）、`--version`、`--help`/`-h`。
布尔选项支持 `--flag=false`；值选项支持 `--key=value`（值以 `--` 开头时用 `=`）。

## 3. 输出契约

- stdout 永远是**单个 JSON 对象**（错误也是 JSON；`--help` 是文本）。
- 关键字段：`tool`、`version`、`result`、`ok`、`url`（脱敏）、`token_len`、`browser`、
  `identity`、`stt`、`stages`、`peak_rss_mb`、`wall_sec`、`next_steps`、`error`、
  `evidence_dir`（有证据时）、`token_out`（指定时，只有路径）。
- `result` 枚举：
  - `solved`（exit 0）：拿到 token；
  - `submitted`（exit 0）：拿到 token 且 `--submit` 表单提交成功；
  - `submit_failed`（exit 1）：拿到 token 但提交未检测到成功文案；
  - `throttled`（exit 1）：Google 提示 `Try again later` / `automated queries`，**立即停止重试**；
  - `challenged`（exit 1）：音频挑战未通过 / 等待超时 / 验证未完成；
  - `error`（exit 1）：环境、参数之外的运行错误（找不到 shell、无 token 等）；
  - `checked`（`--check` 且 exit 0）、`stopped` / `idle`（`--stop`，exit 0）。
- 用法错误 exit 2；`--stop` 成功 exit 0；`--check` 有 shell/ffmpeg/node 缺失时 exit 1。
- 错误：JSON 输出带 `error` 与 `next_steps`，不把 token / STT key / cookie 打进 stdout 或日志。

### token 与 `--token-out`

stdout 只给 `token_len`，不打印 token 本身。需要原始 token 时显式传 `--token-out <file>`：

```json
{
  "tool": "open-recaptcha",
  "version": "0.1.0",
  "url": "https://example.test/form",
  "sitekey": "6Lc...",
  "user_agent": "Mozilla/5.0 ... Chrome/159.0.0.0 Safari/537.36",
  "token": "<原始 token>",
  "token_len": 2517,
  "captured_at": "2026-12-22T08:00:00.000Z"
}
```

文件以 0600 写入；**UA 与出口 IP 需与解题时一致**，token 有效期通常约 2 分钟，提交给目标后才算完成闭环。

## 4. 环境变量

`ORC_*` 为统一前缀，旧的 `RECAPTCHA_*` 作为兼容别名：

| 变量 | 作用 |
|---|---|
| `ORC_HOME` | 状态目录（`shell.json`、默认 `profile/`），默认 `$TMPDIR/open-recaptcha` |
| `ORC_SHELL` | chromium-headless-shell 路径（等价 `--shell`） |
| `ORC_UA_VERSION` | 强制 UA/UA-CH 版本（默认取 headless-shell 与本机 Chrome 较新者） |
| `ORC_PLATFORM_VERSION` | 强制 macOS UA-CH platformVersion（测试用） |
| `ORC_STT_KEY` / `ORC_STT_KEY_FILE` | STT key 或 key 文件路径 |
| `ORC_EXTRA_FLAGS` | 追加到浏览器启动参数的字符串 |
| `ORC_DEBUG_LOG` | 浏览器 stderr 日志文件路径 |
| `ORC_NO_PROXY=1` | 等同 `--no-proxy`（音频下载/STT 不走代理） |
| `ORC_PYTHON` / `ORC_FFMPEG` | 回退 Python / ffmpeg 可执行文件 |
| `ORC_STT_LANG` | 默认 STT 语言 |

## 5. 环境依赖

- Node.js >= 22（自带最小本机 WebSocket 客户端，零 npm 依赖）
- `chromium-headless-shell`（`npx playwright install chromium-headless-shell` 产生的 Playwright 缓存，
  或 PATH / `ORC_SHELL` / `--shell` 指定）
- `ffmpeg`（MP3 → FLAC/WAV 转码）
- Python 3 可选：仅当 Node STT 失败时回退 `stt.py`（依赖 `SpeechRecognition`）

先跑 `open-recaptcha --check --pretty`，`ok:true` 再解题。

## 6. 证据与隐私

- 默认在 `.open-recaptcha/cases/<YYYYMMDD-HHMMSS>-<hash>/summary.json` 写脱敏摘要
  （目录 0700、文件 0600）：结果、耗时、峰值内存、token_len、STT 文本、帧模式、
  debug 字段与 next_steps；**不包含 token 值、STT key、cookie**。
- 自动脱敏只是 best-effort，分享证据前仍建议人工复核。
- `--keep-open` 留下的 profile 可能含 Google cookie；不要提交或打包 `profile/`、`stt-key.txt`、
  `.open-recaptcha/` 与任何 `--token-out` 文件。

## 7. 常见错误

| 现象 | 处理 |
|---|---|
| `throttled`：`Try again later ... automated queries` | 暂停数分钟、降低频率，检查出口 IP；不要连续重放 |
| `challenged` | 加 `--debug` 看 `rec.debug`；可 `--attempts 4 --verify-timeout 15` 重试一次 |
| `找不到 chromium-headless-shell` | `npx playwright install chromium-headless-shell` 或 `--shell` 指定 |
| 音频下载失败 | 检查网络/代理；`--no-proxy` 或设置 `HTTPS_PROXY` |
| `STT HTTP 403/429` | Google STT 临时拒绝：稍后再试，或 `ORC_STT_KEY` 用自己的 key |
| `submit_failed` | 检查 `--submit-selector`；用 `--keep-open` 保留页面排查；token 可用 `--token-out` 自行提交 |
| 端口被占用 | `--port` 换一个；若上轮用了 `--keep-open`，先 `--stop` |

## 8. 停止与清理

```bash
open-recaptcha --stop --pretty     # 只停止本工具通过 shell.json 管理的浏览器
```

中断（Ctrl-C / kill）不会自动停掉 detached 浏览器；再次运行或 `--stop` 会清理过期状态。
不要用 `--single-process`、有头 Chrome 或 `--enable-low-end-device-mode`（会崩或改变指纹）。
