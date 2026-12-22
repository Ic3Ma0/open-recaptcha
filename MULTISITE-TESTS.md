# 多站点实测记录（2026-12-22）

环境：macOS arm64，`chromium-headless-shell`（Chrome for Testing 148 / UA 159），`frame_mode=frame`（跨域 iframe 隔离世界回退）。
所有结果只记录状态、长度、耗时与内存，不保存 token/key/cookie。

## 结果

| 目标 | 结果 | 说明 | 解题 / 总耗时 | 峰值内存 |
|---|---|---|---|---|
| `https://cleantalk.org/captcha-test/recaptcha-v2` | **solved** | 点击复选框直接通过（未弹音频挑战），token_len 1913 | 0.4s / 3.8s | 458.2 MB |
| `https://capmonster.cloud/en/demo/recaptcha-v2` | **submitted** | 默认弹图像挑战，切入音频挑战后识别并提交成功；token_len 2553，STT 文本 `deficient when compared` | 5.11s / 10.29s | 506.1 MB |
| `https://2captcha.com/demo/recaptcha-v2` | error（站点配额耗尽） | anchor 显示 `This site is exceeding reCAPTCHA Enterprise free quota.`；bframe 保持隐藏（0×0，y=-9999）。修复前表现为音频按钮点击超时，现在会提前报配额耗尽 | — / 6.34s | 508.3 MB |
| `https://recaptcha-demo.appspot.com/recaptcha-v2-checkbox.php` | error（站点配额耗尽） | 与 2Captcha 相同配额提示；更早一次曾返回 `throttled`（Try again later），冷却后变为配额提示 | — / 4.66s | 391.1 MB |
| `https://recaptcha-demo.appspot.com/recaptcha-v2-checkbox-explicit.php` | error（站点配额耗尽） | 与 checkbox 页同一 sitekey，同样配额提示 | — / 4.97s | 375.6 MB |
| `https://recaptcha-demo.appspot.com/recaptcha-v2-invisible.php` | 未测（能力边界） | invisible 页面需先点 Submit 才渲染挑战，当前工具只支持可见 anchor 流程 | — | — |
| `https://scrapingcourse.com/recaptcha-v2` | 不可用 | 301 到 `www.scrapingcourse.com` 后返回 404，无 reCAPTCHA 表单 | — | — |

## 本轮顺带修复

1. **跨域 iframe 回退（`frame` 模式）**：headless-shell 默认不启用 site isolation，跨域 Google iframe 不会成为 OOPIF target。
   改用 `Page.getFrameTree` + `Page.createIsolatedWorld` 在子帧隔离世界求值，主文档按 iframe 矩形与子帧元素坐标缩放后点击；
   有 OOPIF 时仍优先 `oopif`。
2. **避免多余滚动**：`clickFrame` 仅在 iframe/元素不在视口内时 `scrollIntoView`。
   否则 CapMonster 页面上多余滚动后 reCAPTCHA 全屏遮罩会挡住 bframe，音频按钮坐标点击失效（已用 DOM 命中测试定位）。
3. **配额耗尽提前识别**：anchor 文本出现 `exceeding reCAPTCHA Enterprise free quota` 时直接报错并给出 next step，
   不再等到 bframe/音频按钮超时。

## 复现命令

```bash
node open-recaptcha.mjs --url '<目标地址>' --timeout 90 --attempts 1 --debug \
  --submit --submit-selector 'button[type="submit"]'
```

离线测试：`npm test` → 56/56 通过。
