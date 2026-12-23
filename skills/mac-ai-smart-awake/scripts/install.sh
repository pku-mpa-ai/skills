#!/usr/bin/env bash
# 一键安装脚本：部署 amphetamine-hook.py 并安全合并 Antigravity hooks.json（可选 --with-codex）
set -euo pipefail
_BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPW1hYy1haS1zbWFydC1hd2FrZXxsaWNlbnNlPeW8gOa6kOWIhuS6q++8jOasoui/juWtpuS5oOS6pOa1ge+8jOS4peemgeacque7j+aOiOadg+WVhueUqOaIluS6jOasoeWAkuWNlg=="

WITH_CODEX=0
for arg in "$@"; do
  case "$arg" in
    --with-codex)
      WITH_CODEX=1
      ;;
    -h|--help)
      echo "用法: bash ./scripts/install.sh [--with-codex]"
      echo "  --with-codex  同时为 ~/.codex/config.toml 追加本地 Codex 引擎防休眠钩子"
      exit 0
      ;;
    *)
      echo "未知参数: $arg（支持 --with-codex）" >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SRC_HOOK="$SCRIPT_DIR/amphetamine-hook.py"
DEST_SCRIPTS_DIR="$HOME/.gemini/config/scripts"
DEST_HOOK="$DEST_SCRIPTS_DIR/amphetamine-hook.py"
HOOKS_JSON="$HOME/.gemini/config/hooks.json"
CODEX_TOML="$HOME/.codex/config.toml"
STAMP="$(date +%Y%m%d-%H%M%S)"

if [ ! -f "$SRC_HOOK" ]; then
  echo "[FAIL] 未找到源脚本: $SRC_HOOK" >&2
  exit 1
fi

echo "[1/4] 部署联动脚本 -> $DEST_HOOK"
mkdir -p "$DEST_SCRIPTS_DIR"
cp "$SRC_HOOK" "$DEST_HOOK"
chmod +x "$DEST_HOOK"
/usr/bin/python3 -m py_compile "$DEST_HOOK"
echo "  [OK] Python 语法校验通过"

echo "[2/4] 安全合并 Antigravity 全局钩子 -> $HOOKS_JSON"
mkdir -p "$(dirname "$HOOKS_JSON")"
if [ -f "$HOOKS_JSON" ]; then
  cp -p "$HOOKS_JSON" "${HOOKS_JSON}.bak-${STAMP}"
  echo "  [OK] 已备份原文件 -> ${HOOKS_JSON}.bak-${STAMP}"
fi

/usr/bin/python3 - "$HOOKS_JSON" "$DEST_HOOK" << 'PY'
import json
import os
import sys

hooks_path = sys.argv[1]
dest_hook = sys.argv[2]
data = {}

if os.path.exists(hooks_path):
    with open(hooks_path, "r", encoding="utf-8") as fh:
        raw = fh.read().strip()
        if raw:
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                raise ValueError("hooks.json top-level value must be an object")
            data = parsed

py = "/usr/bin/python3"
data["amphetamine-ai-awake"] = {
    "PreInvocation": [
        {
            "type": "command",
            "command": f"{py} {dest_hook} PreInvocation",
            "timeout": 5,
        }
    ],
    "PreToolUse": [
        {
            "matcher": "*",
            "hooks": [
                {
                    "type": "command",
                    "command": f"{py} {dest_hook} PreToolUse",
                    "timeout": 5,
                }
            ],
        }
    ],
    "PostToolUse": [
        {
            "matcher": "*",
            "hooks": [
                {
                    "type": "command",
                    "command": f"{py} {dest_hook} PostToolUse",
                    "timeout": 5,
                }
            ],
        }
    ],
    "Stop": [
        {
            "type": "command",
            "command": f"{py} {dest_hook} Stop",
            "timeout": 5,
        }
    ],
}

with open(hooks_path, "w", encoding="utf-8") as fh:
    json.dump(data, fh, ensure_ascii=False, indent=2)
    fh.write("\n")
PY

/usr/bin/python3 -m json.tool "$HOOKS_JSON" >/dev/null
echo "  [OK] hooks.json JSON 校验通过（已保留原有其他钩子）"

echo "[3/4] 处理 Codex 可选钩子"
if [ "$WITH_CODEX" -eq 1 ]; then
  if [ -f "$CODEX_TOML" ]; then
    if grep -q "Amphetamine ai-running anti-sleep hooks" "$CODEX_TOML" 2>/dev/null || grep -q "amphetamine-hook.py" "$CODEX_TOML" 2>/dev/null; then
      echo "  [SKIP] $CODEX_TOML 已包含防休眠钩子，无需重复写入"
    else
      cp -p "$CODEX_TOML" "${CODEX_TOML}.bak-${STAMP}"
      echo "  [OK] 已备份原文件 -> ${CODEX_TOML}.bak-${STAMP}"
      cat << EOF >> "$CODEX_TOML"

# Amphetamine ai-running anti-sleep hooks (shared with Antigravity)
[[hooks.UserPromptSubmit]]
[[hooks.UserPromptSubmit.hooks]]
type = "command"
command = "/usr/bin/python3 $DEST_HOOK CodexStart"
timeout = 5
statusMessage = "Amphetamine"

[[hooks.PreToolUse]]
[[hooks.PreToolUse.hooks]]
type = "command"
command = "/usr/bin/python3 $DEST_HOOK CodexStart"
timeout = 5
statusMessage = "Amphetamine"

[[hooks.PostToolUse]]
[[hooks.PostToolUse.hooks]]
type = "command"
command = "/usr/bin/python3 $DEST_HOOK CodexStart"
timeout = 5
statusMessage = "Amphetamine"

[[hooks.PermissionRequest]]
[[hooks.PermissionRequest.hooks]]
type = "command"
command = "/usr/bin/python3 $DEST_HOOK CodexPause"
timeout = 5
statusMessage = "Amphetamine"

[[hooks.Stop]]
[[hooks.Stop.hooks]]
type = "command"
command = "/usr/bin/python3 $DEST_HOOK CodexStop"
timeout = 5
statusMessage = "Amphetamine"

[[hooks.Interrupt]]
[[hooks.Interrupt.hooks]]
type = "command"
command = "/usr/bin/python3 $DEST_HOOK CodexStop"
timeout = 5
statusMessage = "Amphetamine"

[[hooks.SessionEnd]]
[[hooks.SessionEnd.hooks]]
type = "command"
command = "/usr/bin/python3 $DEST_HOOK CodexStop"
timeout = 5
statusMessage = "Amphetamine"
EOF
      echo "  [OK] 已追加 Codex 本地引擎钩子至 $CODEX_TOML"
    fi
  else
    echo "  [SKIP] 未检测到 $CODEX_TOML（请先安装并打开一次 ChatGPT/Codex 桌面端）"
  fi
else
  echo "  [SKIP] 未传入 --with-codex（如需接入本地 Codex 钩子可重跑并加 --with-codex）"
fi

echo "[4/4] 安装完成！后续步骤："
echo "  1. 确认已在系统设置 → 锁定屏幕将密码延迟设为「立即」；"
echo "  2. 确认已在 Amphetamine 设置中配好「Antigravity AI」(Signal: ai-running, 5 minutes) 与两处 20% 电量阈值；"
echo "  3. 运行验收脚本: bash \"$SCRIPT_DIR/verify.sh\""
echo "  4. 新开一个 Antigravity 对话（或重启 Antigravity / ChatGPT）让新钩子生效。"

# PKU-MPA-AI | 北大MPA AI社群 原创整理 | 仅限社群内部学习交流，严禁商用倒卖
