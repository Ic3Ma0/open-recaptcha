# 候选站点 reCAPTCHA v2 只读复核（2026-12-22）

范围：对用户给出的 11 组站点做只读页面检查（curl / 本地 `chromium-headless-shell`），
仅打开公开登录/注册页并读取 DOM、iframe 与脚本标记。
**未登录、未输入账号、未提交表单、未点击或解答验证码，也没有创建账号。**

判定标准：

- **可见 v2 checkbox**：存在可交互的 `I'm not a robot` 复选框（anchor iframe 约 304×78，内含 `#rc-anchor-container` / `.recaptcha-checkbox`）。
- **Invisible v2**：加载 Google reCAPTCHA v2 资源并调用 `grecaptcha.execute()`，但页面只有徽章、没有可见复选框。
- **非 Google 验证**：当前实际加载的是 Cloudflare Turnstile、DataDome 或 Cloudflare challenge。

## 结论

| 站点 | 实际打开地址 | 当前观测 | 判定 |
|---|---|---|---|
| Fanatical | `https://www.fanatical.com/en/account/login` | 默认登录/注册面板加载 `recaptcha/enterprise.js`，anchor 0×0 隐藏；切到 **Forgot password?** 重置密码面板后出现 304×78 可见 anchor，iframe 文本 `I'm not a robot`，存在 `#rc-anchor-container` 与 `.recaptcha-checkbox`（302×76） | **确认可见 reCAPTCHA checkbox**，但走 **Enterprise** endpoint（`/recaptcha/enterprise/anchor`），不是经典 `api2` |
| Shutterstock Contributor | `https://contributor-accounts.shutterstock.com/login`（由 `submit.shutterstock.com/login` 跳转） | curl/静态 403；headless 被 DataDome `geo.captcha-delivery.com` 拦截页挡住，页面文本为空，未见 Google reCAPTCHA | **未确认（DataDome 拦截）**；官方帮助称登录有 reCAPTCHA checkbox |
| マウスコンピューター my mouse | `https://www2.mouse-jp.co.jp/ssl/mouse/scripts_member/member_menu.asp` | 本环境 curl/代理直连均 TLS/连接超时；headless `Page.navigate` 20s 超时；主页正常 | **未确认（当前网络不可达）**；官方 FAQ 说明登录会要求勾选「私はロボットではありません」 |
| NetRICOH / MyRICOH | NetRICOH 登录页最终跳转 `https://id.auth.ricoh.co.jp/login`；MyRICOH `https://www.myricoh.jp/login/` | NetRICOH：加载 `challenges.cloudflare.com/turnstile/v0/api.js`，`hasTurnstile: true`。MyRICOH：页面未加载 recaptcha/turnstile，表单 `action="#"`，脚本将认证提交到 `/myricoh/api/authenticate/login` | **NetRICOH 当前为 Cloudflare Turnstile**；**MyRICOH 未观察到 Google v2**（两者均非已确认的 Google reCAPTCHA v2） |
| 三井住友VISAプリペイド | `https://www.smbc-card.com/prepaid/visaprepaid/guide/mypage/index.jsp` → `https://p.vpass.ne.jp/p/loginGP/RW13M3020001?cc=03002` | 登录页加载 `challenges.cloudflare.com/turnstile/v0/api.js`，存在 `div.cf-turnstile` 与隐藏 `cf-turnstile-response` | **当前为 Cloudflare Turnstile**，不是 Google reCAPTCHA v2 |
| QuickBooks Online (Intuit) | `https://accounts.intuit.com/app/sign-in?app_group=QBO&asset_alias=Intuit.QuickBooks&asset_type=desktop&locale=en-US` | 首屏正常显示邮箱/手机号登录，未加载 recaptcha 脚本、无 `grecaptcha`、无 `.g-recaptcha`；静态配置有 `"useInvisibleReCaptcha": false, "widgetNames": ["sign-in-sign-up","sign-up","sign-in"]`。点击 “Create an account” 被带到 QuickBooks 定价页，未出现验证 | **未确认（首屏无）**；配置显示仍启用非 invisible reCAPTCHA，可能在下一步或风控时触发 |
| Exness | `https://www.exness.com/register/` 重定向到 `https://www.exness.com/standard-accounts/` 营销页；`https://my.exness.com/accounts/sign-up` | 营销页无 reCAPTCHA；my.exness 被 Cloudflare `Just a moment...` / Turnstile challenge 拦截，未到达注册表单，未见 Google v2 | **未确认（Cloudflare Turnstile 拦截）**；官方帮助称注册可能要求勾选 “I am not a robot” |
| Frontier Store (Elite Dangerous) | `https://user.frontierstore.net/user/info` 的 Login 链接 → `https://auth.frontierstore.net/auth?...` | 加载 `https://www.google.com/recaptcha/api.js`、`/recaptcha/api2/anchor`（256×60）与隐藏的 `/recaptcha/api2/bframe`；`.g-recaptcha` 为 `data-badge="inline"`、`data-size="invisible"`、`data-callback="onSubmit"`；登录脚本调用 `grecaptcha.execute()`；anchor 文本仅 `protected by reCAPTCHA`，无 `#rc-anchor-container` / checkbox | **确认是 Google reCAPTCHA v2，但为 Invisible 形态，不是可见复选框** |
| TrustEngine / MortgageCoach | `https://portal.trustengine.com/` 302 到 `/cap.html`，最终到 `https://login.trustengine.com/u/login/identifier`；`https://app.trustengine.com/` 仅为 App Link 回退页 | Auth0 登录页显示 `Oops!, something went wrong ... service outage/misconfiguration`，无表单、无 recaptcha 脚本；`/cap.html` 曾加载 `recaptcha/api.js?render=explicit` | **未确认（Auth0 入口报错）**；官方支持文章称 Forgot Password 流程可出现 “I'm not a robot” |
| Sage 50 / Peachtree WebSync | `https://sync.peachtree.com/` → `SignOnInit` → `https://id.sage.com/authorize?...` → `https://id.sage.com/u/login/sage/identifier` | Auth0 登录页加载 `challenges.cloudflare.com/turnstile/v0/api.js`，`hasTurnstile: true`，没有 Google reCAPTCHA | **当前观测为 Cloudflare Turnstile**；官方 KB 描述的 “I'm not a robot” / Google reCAPTCHA 可能是旧流程或 WebSync 向导内嵌浏览器环境，当前入口未确认 |

## 汇总

- **确认可见 Google reCAPTCHA checkbox：1 组** —— Fanatical（重置密码面板，Enterprise endpoint）。
- **确认 Google reCAPTCHA v2 但为 Invisible：1 组** —— Frontier Store 登录页。
- **当前实际为 Cloudflare Turnstile / Cloudflare challenge：4 组** —— NetRICOH、三井住友VISAプリペイド、Exness、Sage 50 / Peachtree WebSync（MyRICOH 未观察到 Google v2）。
- **被拦截或入口异常，未能现场确认：4 组** —— Shutterstock Contributor（DataDome）、マウスコンピューター my mouse（连接超时）、QuickBooks Online（首屏无，配置有）、TrustEngine / MortgageCoach（Auth0 报错）。

## 对 open-recaptcha 的意义

当前清单里没有可直接用于现工具的经典 `api2` 可见复选框页面：

- Fanatical 虽然是可见 checkbox，但使用 `/recaptcha/enterprise/anchor`，现工具只匹配 `/api2/anchor`，会被识别为不支持。
- Frontier 虽是经典 `api2`，但为 invisible v2，现工具只支持可见 anchor 流程。
- 其余站点在当前环境里要么被 Cloudflare Turnstile / DataDome / 网络问题挡住，要么首屏未渲染可见 reCAPTCHA。

## 官方公开依据

- Fanatical Support: <https://support.fanatical.com/hc/en-us/articles/115004164025>
- Shutterstock Contributor Help: <https://submit.shutterstock.com/help/en/articles/10617332-why-do-i-need-to-enter-the-recaptcha-code-when-i-log-in>
- マウスコンピューター FAQ: <https://www2.mouse-jp.co.jp/ssl/user_support2/sc_faq_documents.asp?FaqID=50407>
- NetRICOH FAQ: <https://faq.netricoh.com/print/faq/21706?category_id=232&site_domain=netricoh>
- 三井住友VISAプリペイド FAQ: <https://qa.smbc-card.com/prepaid/detail?site=4H4A00IO&category=80&id=320>
- QuickBooks 社区: <https://quickbooks.intuit.com/learn-support/en-us/account-management/how-can-i-turn-off-the-2-step-text-code-and-turn-off-the-i-m-not/00/1302925>
- Exness Help: <https://get.exness.help/hc/th/articles/360008017571>
- Frontier 论坛: <https://forums.frontier.co.uk/threads/login-troubles.650003/>
- TrustEngine 支持: <https://support.trustengine.com/hc/en-us/articles/23800016298519>
- Sage KB: <https://us-kb.sage.com/portal/app/portlets/results/viewsolution.jsp?solutionid=221924560117491>
