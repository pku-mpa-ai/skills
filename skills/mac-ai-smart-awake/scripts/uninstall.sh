#!/usr/bin/env bash
# 一键卸载脚本：只清理本方案写入的钩子与状态，保留用户其他钩子与 Amphetamine 软件本身
set -euo pipefail
_BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPW1hYy1haS1zbWFydC1hd2FrZXxsaWNlbnNlPeW8gOa6kOWIhuS6q++8jOasoui/juWtpuS5oOS6pOa1ge+8jOS4peemgeacque7j+aOiOadg+WVhueUqOaIluS6jOasoeWAkuWNlg=="

HOOK_SCRIPT="$HOME/.gemini/config/scripts/amphetamine-hook.py"
STATE_DIR="$HOME/.gemini/config/state/ai-awake"
PID_FILE="$STATE_DIR/heartbeat.pid"
HOOKS_JSON="$HOME/.gemini/config/hooks.json"
CODEX_TOML="$HOME/.codex/config.toml"
STAMP="$(date +%Y%m%d-%H%M%S)"

echo "[1/4] 停止心跳进程并关闭 ai-running 信号"
if [ -f "$PID_FILE" ]; then
  PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$PID" ]; then
    kill "$PID" 2>/dev/null || true
  fi
fi
if pgrep -x Amphetamine >/dev/null 2>&1; then
  osascript -e 'tell application "Amphetamine" to set signal "ai-running" active false' >/dev/null 2>&1 || true
fi
echo "  [OK] 已尝试停止心跳并熄灭信号"

echo "[2/4] 从 Antigravity hooks.json 移除 amphetamine-ai-awake"
if [ -f "$HOOKS_JSON" ]; then
  cp -p "$HOOKS_JSON" "${HOOKS_JSON}.bak-uninstall-${STAMP}"
  /usr/bin/python3 - "$HOOKS_JSON" << 'PY'
import json
import sys

path = sys.argv[1]
with open(path, "r", encoding="utf-8") as fh:
    raw = fh.read().strip()
if raw:
    data = json.loads(raw)
    if isinstance(data, dict) and "amphetamine-ai-awake" in data:
        del data["amphetamine-ai-awake"]
        with open(path, "w", encoding="utf-8") as out:
            json.dump(data, out, ensure_ascii=False, indent=2)
            out.write("\n")
PY
  echo "  [OK] 已备份并移除 amphetamine-ai-awake（保留其他钩子）"
else
  echo "  [SKIP] 未找到 $HOOKS_JSON"
fi

echo "[3/4] 从 Codex config.toml 移除本方案钩子段（如有）"
if [ -f "$CODEX_TOML" ] && grep -q "Amphetamine ai-running anti-sleep hooks" "$CODEX_TOML" 2>/dev/null; then
  cp -p "$CODEX_TOML" "${CODEX_TOML}.bak-uninstall-${STAMP}"
  /usr/bin/python3 - "$CODEX_TOML" << 'PY'
import sys

path = sys.argv[1]
marker = "# Amphetamine ai-running anti-sleep hooks"
with open(path, "r", encoding="utf-8") as fh:
    text = fh.read()
idx = text.find(marker)
if idx != -1:
    # Remove the trailing block written by install.sh
    cleaned = text[:idx].rstrip() + "\n"
    with open(path, "w", encoding="utf-8") as out:
        out.write(cleaned)
PY
  echo "  [OK] 已备份并移除 Codex 钩子段"
else
  echo "  [SKIP] Codex config.toml 无需修改"
fi

echo "[4/4] 清理脚本与运行状态目录"
rm -f "$HOOK_SCRIPT"
rm -rf "$STATE_DIR"
echo "  [OK] 已清理 $HOOK_SCRIPT 与 $STATE_DIR"

echo ""
echo "卸载完成！如需同时移除触发器，请在 Amphetamine → Settings → Triggers 中手动删除「Antigravity AI」和「ChatGPT」。"

# PKU-MPA-AI | 北大MPA AI社群 原创整理 | 仅限社群内部学习交流，严禁商用倒卖
