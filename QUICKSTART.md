# QUICKSTART

```bash
cd open-recaptcha
./bin/open-recaptcha --check --pretty
```

1. `ok:true` 后跑官方 demo：

   ```bash
   ./bin/open-recaptcha --url https://www.google.com/recaptcha/api2/demo --submit --pretty
   ```

2. 换到你被授权测试的目标页：

   ```bash
   ./bin/open-recaptcha --url https://your-target/form --token-out /tmp/token.json --pretty
   ```

   stdout 中关注 `result:"solved"`、`token_len`、`token_out`、`peak_rss_mb`、`wall_sec`。
   token 只写入 `/tmp/token.json`（0600）。

3. 需要留页面排查：

   ```bash
   ./bin/open-recaptcha --url <url> --keep-open --debug --pretty
   ./bin/open-recaptcha --check --pretty   # running: true
   ./bin/open-recaptcha --stop --pretty    # result: stopped
   ```

4. 遇到 `throttled`（Try again later）：停止重试，等待几分钟再试，或更换出口 IP。

完整说明：`./bin/open-recaptcha --help` 或 [SKILL-GUIDE.md](SKILL-GUIDE.md)。
