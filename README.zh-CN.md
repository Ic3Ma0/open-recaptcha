# ![open-recaptcha](./assets/overview.svg)

[English](README.md) · **简体中文**　 · 　Node.js ≥ 22　 · 　[MIT](LICENSE)　 · 　[安全政策](SECURITY.md) · [参与贡献](CONTRIBUTING.md)

**open-recaptcha** — 零依赖 Node.js 命令行工具：用 `chromium-headless-shell` 解决 **reCAPTCHA v2 语音挑战**——点击复选框、切到音频挑战、下载并转写音频、点击 Verify、读取 `#g-recaptcha-response` token，可选提交表单。一条命令、一个 JSON，全程无头。

## 核心优势

- 🪶 **内存占用低于 500 MB** — 整棵进程树（含 Node）峰值仅 **~395 MB**（Google demo，macOS arm64），而原版 Python DrissionPage 实现约 **1.1–1.7 GB**，最初的 Node 版本约 **622–650 MB**。全程不启动完整 Chrome。
- 🥷 **真无头** — 只用 `chromium-headless-shell`，没有窗口、不需要桌面和显示服务器；服务器、容器、CI 都能跑。
- 📦 **零 npm 依赖** — 只需要 Node.js ≥ 22 加一个手写的最小 CDP 客户端（不用 Puppeteer / Playwright），并把内存抠到极致：进程合并、renderer 堆限制、去掉常驻 `VideoCaptureService`、V8 调优、最小 WebSocket 实现。
- 🧠 **Agent 原生** — stdout 永远是单个 JSON，带稳定的 `result`、退出码和 `next_steps`；自带 agent skill。
- ⚙️ **只取 token 或完整提交** — `--submit` 自动点击表单提交；`--token-out <file>` 把 token 写入 `0600` 文件（stdout 只输出 `token_len`）。
- 🔁 **实例可复用** — 跨调用复用受管 headless-shell 会话；`--check` / `--stop` 管理生命周期。

## 它能做什么

| 能力 | 细节 |
|---|---|
| 挑战流程 | reCAPTCHA v2 checkbox → **语音挑战** → 填答案 → Verify → 读取 `#g-recaptcha-response` → 可选提交表单 |
| iframe 处理 | 同源 iframe 走 `direct`；跨域优先 OOPIF 会话，无 site isolation 时回退 `frame` 隔离世界（`Page.createIsolatedWorld` + 坐标点击） |
| 不支持 | reCAPTCHA v3 / Enterprise、图像验证码、Cloudflare Turnstile（Turnstile 请用 open-cloudflare） |
| 只跑无头 | 固定使用 `chromium-headless-shell`（低内存），不提供有头模式或完整 Chrome 选项 |

## 安装与依赖

- Node.js **>= 22**（自带最小本机 WebSocket 客户端；无 `node_modules`）
- `chromium-headless-shell`（Playwright 缓存 / PATH / `--shell` / `ORC_SHELL`）
- `ffmpeg`
- 可选 Python 3 + `SpeechRecognition`：仅在无 STT key 或 Node STT 失败时回退 `stt.py`
- 工具目录带 `stt-key.txt`（从 SpeechRecognition 公开默认常量复制，权限 0600，可用 `ORC_STT_KEY` 覆盖）

```bash
cd open-recaptcha
node --version
./bin/open-recaptcha --check --pretty
```

安装为命令行与 agent skill（可选，幂等）：

```bash
bash scripts/install-agent-skill.sh
```

## 快速开始

```bash
# Google 官方 reCAPTCHA v2 demo：过盾 + 提交表单
./bin/open-recaptcha --url https://www.google.com/recaptcha/api2/demo --submit --pretty

# 目标页：只取 token 到 0600 文件（stdout 只输出 token_len）
./bin/open-recaptcha --url https://target.example/form --token-out /tmp/token.json --pretty

# 环境自检 / 停止 keep-open 的浏览器
./bin/open-recaptcha --check --pretty
./bin/open-recaptcha --stop --pretty
```

完整参数、输出契约、错误处理见 [SKILL-GUIDE.md](SKILL-GUIDE.md)（`--help` 会原样打印它）。

## 结果与退出码

stdout 永远是单个 JSON（`--help` 除外）：

| `result` | exit | 含义 |
|---|---|---|
| `solved` | 0 | 拿到 token（未要求 `--submit`） |
| `submitted` | 0 | 拿到 token 且 `--submit` 提交成功 |
| `submit_failed` | 1 | 有 token，但提交后未检测到成功文案 |
| `throttled` | 1 | Google 报 `Try again later / automated queries`，立即停 |
| `challenged` | 1 | 音频挑战未通过或验证超时 |
| `error` | 1 | 运行/环境错误（找不到 shell、未拿到 token 等） |
| `checked` | 0/1 | `--check` 通过/未通过 |
| `stopped` / `idle` | 0 | `--stop` 停止成功 / 没有运行中的浏览器 |

用法错误统一 exit 2；token 值默认不进 stdout / 日志，只在 `--token-out <file>`（0600）里。

## 低内存实现要点

实测（macOS arm64，Chrome 148 内核的 headless-shell 报 159 UA）：

| 版本 | 峰值内存（整棵进程树，含 Node） | 解题 | 备注 |
|---|---|---|---|
| Python 原版（DrissionPage） | ~1.1–1.7 GB | 10s+ | 退出慢 |
| Node 初版 | ~622–650 MB | ~5s | 独立进程模型 |
| **open-recaptcha（当前）** | **~395 MB** | **~5–11s** | 最新 e2e：395.3 MB / 395.8 MB；解题 6.3s / 10.6s（Google STT 延迟 1.3–6.6s 波动） |

构成（Google demo 最新一轮）：renderer ~174–178 MB + browser ~145–147 MB + Node ~71 MB + ps ~2 MB。
第三方测试页（CleanTalk / CapMonster）因页面资源与挑战图片更多，实测峰值约 458–518 MB，解题 0.4–5.1s。
Node 侧较之前再降约 10–25 MB；浏览器部分是主要开销。

- 进程合并：`--in-process-gpu`、`--disable-features=...AudioServiceOutOfProcess`、
  `--enable-features=NetworkServiceInProcess2`
- renderer 限堆：`--js-flags=--max-old-space-size=64 --optimize-for-size`
- 去掉常驻 `VideoCaptureService`（~50MB）：`lib/stealth-shell.js` 伪造
  `navigator.mediaDevices.enumerateDevices()` 为原生无权限时的 3 个设备结构，并让 `getUserMedia` reject `NotFoundError`
- Node 侧 V8 调优：入口最早执行 `lib/tune-v8.mjs`（`--optimize-for-size --max-semi-space-size=1`），
  避免 CDP/STT 期间堆膨胀；本机 CDP 改用 `lib/ws.mjs` 的最小 `net` WebSocket 实现，
  不再加载 Node 内置 WebSocket/undici（单连接约省 10–12 MB）
- 音频下载 + STT：Node 原生 HTTP/CONNECT 隧道（自动读 env 代理 / macOS `scutil --proxy`），
  `ffmpeg` 直接输出 16k mono FLAC 到 Google Chromium STT 端点；Python 仅作 fallback
- 已排除：`--single-process`（CDP 断开）、`--enable-low-end-device-mode`（deviceMemory 变 2 指纹风险）、
  `--disable-gpu-compositing`（renderer 反增）、renderer 侧 `--max-semi-space-size`（无收益）

### 通过率相关修复（都在当前代码里）

- UA/UA-CH 对齐较新的正式版 Chrome（过旧内核 UA 会被语音挑战拒绝）
- `--use-angle=metal` + `--in-process-gpu` 保证 WebGL 可用；iframe 与主文档 screen/language 一致
- verify 按钮仅在不在视口内时 `scrollIntoView`，并把 iframe 缩放换算进坐标
  （避免多余滚动让 reCAPTCHA 全屏遮罩挡住 iframe 点击）
- demo 提交偶发未触发：3s 后若表单仍在补点一次
- 复用时严格核对 port/profile/shell/UA；不抢其他进程占用的端口

## 架构

```
open-recaptcha/
├── bin/open-recaptcha            符号链接友好启动器
├── open-recaptcha.mjs            入口：解析参数 / --help / --version / --check / --stop / solve
├── lib/
│   ├── cli.mjs                   版本、日志、同步 writeAll、emit JSON、usageError
│   ├── options.mjs               直接标志解析、移除项迁移提示、归一化
│   ├── browser.mjs               headless-shell 查找、buildShellArgs、CDP、launch/reuse/stop、state
│   ├── page.mjs                  iframe 定位、坐标点击（direct / OOPIF / frame 隔离世界）
│   ├── solve.mjs                 音频挑战主流程（可注入 page/rec 便于单测）
│   ├── stt.mjs                   代理隧道、音频下载、Node STT、Python 回退
│   ├── stealth.mjs               UA/UA-CH 身份、stealth 注入源
│   ├── stealth-shell.js          页面端 stealth（chrome.*、plugins、mediaDevices 等）
│   ├── memory.mjs                进程树 RSS 采样（含 Node 自身）
│   ├── classify.mjs              结果/退出码/next_steps 分类
│   ├── evidence.mjs              0700 case 目录与 0600 文件
│   ├── redact.mjs                URL/文本/错误脱敏
│   └── commands/solve.mjs        完整生命周期编排
├── test/*.test.mjs               node --test 离线单测与 CLI 契约测试
├── selftest.mjs                  真实 demo e2e（npm run test:e2e）
├── stt.py                         可选 Python STT 回退（stt-key.txt 为本地文件，不入库）
├── legacy/                        历史 Python 参考实现（仅本地保留，不随仓库分发）
├── skills/open-recaptcha/        agent skill 与 references
├── scripts/install-agent-skill.sh
└── examples/agent-call.mjs
```

## 测试

```bash
npm test          # 离线单测 + CLI 契约（不需要网络/浏览器）
npm run test:e2e  # 真实 Google demo 过盾 + 提交 + keep-open/--stop/证据权限检查（会消耗一次挑战）
```

`selftest.mjs` 支持 `ORC_E2E_URL` 指向本地/自部署的 reCAPTCHA v2 测试页。

## 安全

见 [SECURITY.md](SECURITY.md)：只测授权目标；证据 0700/0600；不打印 token/key/cookie；
`Try again later` 立即停；`--reset-profile` 只清理工具默认 profile；`--stop` 只停 `shell.json` 记录的进程。
证据会自动脱敏，但分享前请人工复核。

## 历史参考

原 GitHub 项目 `sarperavci/GoogleRecaptchaBypass` 的 Python 实现（`legacy/`、`stt.py`）仅作为思路参考保留在本地：
上游未声明开源许可证，因此不随本仓库分发，也无需依赖 DrissionPage/Selenium。

## 免责声明

本工具仅用于对您拥有或已获得明确授权的系统进行安全测试与研究。使用方式由使用者自行负责；作者不对滥用行为或由此造成的任何损失承担责任。不要批量收集 token 或高频重放请求。

## 许可证

[MIT](LICENSE) © 2026 Miles Li (Ic3Ma0)。本项目与 Google LLC 无关联，也未获其认可；名称仅指工具所交互的验证码类型。

欢迎按 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) 参与贡献。
