# 贡献指南

感谢你愿意改进 open-recaptcha。

## 开发

- Node.js >= 22，无 npm 依赖。
- 提交 pull request 前先运行 `npm test`。
- 除非改动就是针对 CLI 接口或输出格式，否则保持二者稳定。

## Pull requests

- 每个 pull request 只做一件事。
- 说明改了什么，以及如何验证。
- 每次提交都用 `git commit -s` 签署 Developer Certificate of Origin 1.1
  （https://developercertificate.org/），表示你有权以本项目 MIT 许可证提交该贡献。

## 请勿提交

- 真实凭证、token、key、Cookie、浏览器 profile 或原始请求/响应正文。
- 含未获授权分享的数据的测试夹具。
- 删除授权边界或放宽默认文件权限的改动。

## 安全问题

漏洞请勿公开提 issue，按 [SECURITY.md](SECURITY.md) 私下报告。
