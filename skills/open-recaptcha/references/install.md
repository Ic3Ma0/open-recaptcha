# 安装

```bash
# 依赖：Node >= 22、chromium-headless-shell、ffmpeg
node --version
npx playwright install chromium-headless-shell   # 若缓存里还没有
ffmpeg -version

# 自检
cd open-recaptcha
./bin/open-recaptcha --check --pretty
```

如果 headless-shell 不在 Playwright 默认缓存：

```bash
export ORC_SHELL=/path/to/chrome-headless-shell
# 或
./bin/open-recaptcha --shell /path/to/chrome-headless-shell --check --pretty
```

安装为命令与 agent skill（幂等，只创建/更新软链）：

```bash
bash scripts/install-agent-skill.sh
```

脚本会：
- 链接 `bin/open-recaptcha` 到 `~/.local/bin/open-recaptcha`
- 链接 `skills/open-recaptcha` 到 `~/.agents/skills/open-recaptcha`、`~/.claude/skills/open-recaptcha`、`~/.codex/skills/open-recaptcha`

禁用自动 skill 安装：`ORC_NO_SKILLS=1 bash scripts/install-agent-skill.sh`。
