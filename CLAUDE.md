# CLAUDE.md

本目录是 open-recaptcha（reCAPTCHA v2 语音挑战自动化，零依赖 Node CLI）。
工作约定见 [AGENTS.md](AGENTS.md)，完整用法见 [SKILL-GUIDE.md](SKILL-GUIDE.md)，安全边界见 [SECURITY.md](SECURITY.md)。

- 修改后先跑 `npm test`；真实回归跑 `npm run test:e2e`（会访问 Google demo，消耗一次挑战，按需限频）。
- 入口是 `open-recaptcha.mjs` + `lib/`，`legacy/` 仅作参考不再维护。
- 不打印或落盘 token/key/cookie 值；证据只写脱敏摘要。
