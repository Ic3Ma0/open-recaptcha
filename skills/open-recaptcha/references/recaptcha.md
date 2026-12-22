# reCAPTCHA v2 模式与排查

## 工作机制

1. 打开页面上 reCAPTCHA v2 anchor iframe（`/api2/anchor`），点 `.rc-anchor-content` 复选框。
2. 若出现挑战：切到 bframe（`/api2/bframe`），点 `#recaptcha-audio-button` 进入音频挑战。
3. 读取 `#audio-source` 的 src（每次不同，重试前等新 src），下载 MP3。
4. Node ffmpeg → 16k mono FLAC → Google Chromium STT（`speech-api/v2/recognize?client=chromium`）；
   无 key 或失败回退 `stt.py`（SpeechRecognition）。
5. 将识别文本小写填入 `#audio-response`，点 `#recaptcha-verify-button`，轮询 checkbox 通过标记。
6. 读取主文档 `#g-recaptcha-response` 的 token（只输出长度；`--token-out` 时 0600 写出）。

## 帧模式

- `direct`：iframe 与主文档同源（如 Google demo，均为 `www.google.com`），直接读 `contentDocument` 算坐标。
- `oopif`：跨域 iframe 且浏览器启用 site isolation，靠 `Target.setAutoAttach` 拿 OOPIF session，并在其中注入 stealth/UA-CH。
- `frame`：跨域 iframe 但未生成 OOPIF target（如 headless-shell 默认），用 `Page.getFrameTree` +
  `Page.createIsolatedWorld` 在子帧隔离世界求值，主文档按 iframe 矩形 + 子帧元素坐标做缩放换算后点击。
  iframe/元素已在视口内时不再额外 `scrollIntoView`，避免触发 reCAPTCHA 全屏遮罩挡住跨域 iframe。

## 指纹相关

- UA/UA-CH 版本取 headless-shell 与本机正式 Chrome 的较新者，可 `ORC_UA_VERSION` 覆盖；
  过旧内核版本会被语音挑战拒绝。
- 不启 `--enable-low-end-device-mode`（会把 `navigator.deviceMemory` 变成 2）。
- `lib/stealth-shell.js` 伪造无权限时的 `mediaDevices.enumerateDevices()` 3 设备结构，
  避免拉起常驻 VideoCaptureService（~50MB）。
- 每个版本的 reCAPTCHA 可能调整 DOM/行为；失败先 `--debug` 看 `rec.debug` 的
  `fp`、`media_fp`、`pre_verify` 几何、`after_verify.anchorState`。

## 结果分类

- `throttled`：页面出现 `Try again later` / `automated queries`。立即停，隔几分钟再试。
- `challenged`：音频答错/点击未生效/验证超时；检查 `--attempts`、`--verify-timeout` 与 debug。
- `submit_failed`：token 有了但页面没出现成功文案；检查 `--submit-selector`，用 `--keep-open` 观察。
- `error`：环境或目标不匹配（找不到 shell、无 token、页面无 `/api2/anchor`）。

## 与 Cloudflare Turnstile 的区别

Cloudflare Turnstile（`.cf-turnstile` / `cf-mitigated: challenge`）用 `open-cloudflare`，不要混用。
