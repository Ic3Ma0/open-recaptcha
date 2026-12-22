#!/bin/sh
# 安装 open-recaptcha 命令与 agent skill（幂等，仅创建/更新软链）。
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
BIN_SRC="$REPO_DIR/bin/open-recaptcha"
SKILL_SRC="$REPO_DIR/skills/open-recaptcha"

if [ ! -x "$BIN_SRC" ]; then
  echo "找不到可执行入口: $BIN_SRC" >&2
  exit 1
fi

mkdir -p "$HOME/.local/bin"
ln -sfn "$BIN_SRC" "$HOME/.local/bin/open-recaptcha"
echo "linked: $HOME/.local/bin/open-recaptcha -> $BIN_SRC"

if [ "${ORC_NO_SKILLS:-0}" = "1" ]; then
  echo "ORC_NO_SKILLS=1：跳过 agent skill 链接"
  exit 0
fi

for base in "$HOME/.agents/skills" "$HOME/.claude/skills" "$HOME/.codex/skills"; do
  mkdir -p "$base"
  ln -sfn "$SKILL_SRC" "$base/open-recaptcha"
  echo "linked: $base/open-recaptcha -> $SKILL_SRC"
done

case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) echo "提示：请把 $HOME/.local/bin 加入 PATH" ;;
esac
