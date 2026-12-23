#!/usr/bin/env bash
# 端到端自动验收脚本（安全模式：不覆盖或丢失用户当前真实活跃会话）
set -u
_BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPW1hYy1haS1zbWFydC1hd2FrZXxsaWNlbnNlPeW8gOa6kOWIhuS6q++8jOasoui/juWtpuS5oOS6pOa1ge+8jOS4peemgeacque7j+aOiOadg+WVhueUqOaIluS6jOasoeWAkuWNlg=="

HOOK_SCRIPT="$HOME/.gemini/config/scripts/amphetamine-hook.py"
HOOKS_JSON="$HOME/.gemini/config/hooks.json"
ACTIVE_DIR="$HOME/.gemini/config/state/ai-awake/active"

PASS=0
WARN=0
FAIL=0

ok()   { echo "  [PASS] $1"; PASS=$((PASS + 1)); }
warn() { echo "  [WARN] $1"; WARN=$((WARN + 1)); }
fail() { echo "  [FAIL] $1"; FAIL=$((FAIL + 1)); }

echo "========================================"
echo "  Mac AI 智能防休眠 · 端到端验收"
echo "========================================"

echo ""
echo "[1] 系统锁屏设置"
LOCK_STATUS="$(sysadminctl -screenLock status 2>&1 || true)"
if echo "$LOCK_STATUS" | grep -qi "immediate"; then
  ok "黑屏后立即锁屏已启用 ($LOCK_STATUS)"
else
  warn "黑屏锁屏延迟尚未改为「立即」: $LOCK_STATUS（请去 系统设置 → 锁定屏幕 修改）"
fi

echo ""
echo "[2] Amphetamine 与 PowerProtect 进程"
if pgrep -x Amphetamine >/dev/null 2>&1; then
  ok "Amphetamine 正在运行"
else
  fail "Amphetamine 未运行（请先打开 Amphetamine）"
fi
if pgrep -f "Amphetamine PowerProtect" >/dev/null 2>&1; then
  ok "PowerProtect 后台服务正在运行"
else
  warn "PowerProtect 未运行（电池合盖稳定性会受影响，请在 Amphetamine → Settings → Extensions 开启）"
fi

echo ""
echo "[3] 脚本与全局钩子校验"
if [ -f "$HOOK_SCRIPT" ] && /usr/bin/python3 -m py_compile "$HOOK_SCRIPT" 2>/dev/null; then
  ok "amphetamine-hook.py 存在且语法通过"
else
  fail "amphetamine-hook.py 缺失或语法有误（请先运行 install.sh）"
fi

if [ -f "$HOOKS_JSON" ] && /usr/bin/python3 -c "import json,sys; d=json.load(open(sys.argv[1])); assert 'amphetamine-ai-awake' in d" "$HOOKS_JSON" 2>/dev/null; then
  ok "hooks.json 合法且已注册 amphetamine-ai-awake"
else
  fail "hooks.json 缺失、格式错误或未包含 amphetamine-ai-awake"
fi

echo ""
echo "[4] Amphetamine 触发器实测（ai-running）"
if pgrep -x Amphetamine >/dev/null 2>&1; then
  TRIG_ON="$(osascript -e 'tell application "Amphetamine" to Triggers are enabled' 2>&1 || true)"
  if [ "$TRIG_ON" = "true" ]; then
    ok "Amphetamine 触发器总开关已开启"
  else
    fail "Amphetamine 触发器总开关异常: $TRIG_ON（若提示 -1743 请在 系统设置 → 隐私与安全性 → 自动化 允许控制 Amphetamine）"
  fi

  AGY_TRIG="$(osascript -e 'tell application "Amphetamine" to Triggers are enabled trigger "Antigravity AI"' 2>&1 || true)"
  if [ "$AGY_TRIG" = "true" ]; then
    ok "触发器「Antigravity AI」已启用"
  else
    warn "未找到或未启用名为「Antigravity AI」的触发器 (返回: $AGY_TRIG)"
  fi

  ON_RES="$(osascript -e 'tell application "Amphetamine" to set signal "ai-running" active true' 2>&1 || true)"
  sleep 2
  S_ACT="$(osascript -e 'tell application "Amphetamine" to session is active' 2>&1 || true)"
  S_TRG="$(osascript -e 'tell application "Amphetamine" to session is Trigger' 2>&1 || true)"
  D_OK="$(osascript -e 'tell application "Amphetamine" to display sleep allowed' 2>&1 || true)"
  CDM="$(osascript -e 'tell application "Amphetamine" to closed display mode enabled' 2>&1 || true)"
  SD_ON="$(pmset -g 2>/dev/null | awk '/SleepDisabled/ {print $2; exit}')"

  if [ "$ON_RES" = "true" ] && [ "$S_ACT" = "true" ] && [ "$S_TRG" = "true" ]; then
    ok "信号 ON 成功触发会话 (active=$S_ACT, trigger=$S_TRG)"
  else
    fail "信号 ON 未能触发会话 (set=$ON_RES, active=$S_ACT, trigger=$S_TRG)"
  fi

  if [ "$D_OK" = "true" ]; then
    ok "允许黑屏锁屏 (display sleep allowed=true)"
  else
    warn "当前会话未允许黑屏（请在触发器 Session 页关闭 Keep display awake）"
  fi

  if [ "$CDM" = "true" ] && [ "${SD_ON:-0}" = "1" ]; then
    ok "合盖模式已生效 (closed display mode=true, SleepDisabled=1)"
  else
    warn "合盖模式未完全生效 (cdm=$CDM, SleepDisabled=${SD_ON:-未知})"
  fi

  osascript -e 'tell application "Amphetamine" to set signal "ai-running" active false' >/dev/null 2>&1 || true
  sleep 2
  S_AFTER="$(osascript -e 'tell application "Amphetamine" to session is active' 2>&1 || true)"
  SD_OFF="$(pmset -g 2>/dev/null | awk '/SleepDisabled/ {print $2; exit}')"
  CHATGPT_TRIG="$(osascript -e 'tell application "Amphetamine" to Triggers are enabled trigger "ChatGPT"' 2>&1 || true)"

  if pgrep -x ChatGPT >/dev/null 2>&1 && [ "$CHATGPT_TRIG" = "true" ]; then
    if [ "$S_AFTER" = "true" ]; then
      ok "信号 OFF 后，已由「ChatGPT」触发器无缝接管 (ChatGPT 正在运行)"
    else
      warn "ChatGPT 正在运行且触发器已启用，但未接管会话 (active=$S_AFTER)"
    fi
  else
    if [ "$S_AFTER" = "false" ] && [ "${SD_OFF:-0}" = "0" ]; then
      ok "信号 OFF 后已恢复正常休眠 (active=false, SleepDisabled=0)"
    else
      warn "信号 OFF 后仍有会话在运行 (active=$S_AFTER, SleepDisabled=${SD_OFF:-未知}，可能为你手动开启的会话)"
    fi
  fi
fi

echo ""
echo "[5] 钩子逻辑单元自检（独立测试 ID，不影响真实任务）"
if [ -f "$HOOK_SCRIPT" ]; then
  # 记住测试前是否已有真实活跃对话
  REAL_BEFORE=0
  if [ -d "$ACTIVE_DIR" ] && ls "$ACTIVE_DIR"/*.json >/dev/null 2>&1; then
    REAL_BEFORE=1
  fi

  O1="$(echo '{"conversationId":"test-verify-1"}' | /usr/bin/python3 "$HOOK_SCRIPT" PreInvocation)"
  O2="$(echo '{"conversationId":"test-verify-1","toolCall":{"name":"ask_question"}}' | /usr/bin/python3 "$HOOK_SCRIPT" PreToolUse)"
  ASK_REMOVED=0
  [ ! -f "$ACTIVE_DIR/test-verify-1.json" ] && ASK_REMOVED=1
  O3="$(echo '{"conversationId":"test-verify-1","toolCall":{"name":"ask_question"}}' | /usr/bin/python3 "$HOOK_SCRIPT" PostToolUse)"
  ASK_RESTORED=0
  [ -f "$ACTIVE_DIR/test-verify-1.json" ] && ASK_RESTORED=1
  O4="$(echo '{"conversationId":"test-verify-1"}' | /usr/bin/python3 "$HOOK_SCRIPT" Stop)"

  O5="$(echo '{"session_id":"test-verify-codex","hook_event_name":"UserPromptSubmit"}' | /usr/bin/python3 "$HOOK_SCRIPT" CodexStart)"
  CX_ADDED=0
  [ -f "$ACTIVE_DIR/codex-test-verify-codex.json" ] && CX_ADDED=1
  O6="$(echo '{"session_id":"test-verify-codex","hook_event_name":"PermissionRequest"}' | /usr/bin/python3 "$HOOK_SCRIPT" CodexPause)"
  CX_PAUSED=0
  [ ! -f "$ACTIVE_DIR/codex-test-verify-codex.json" ] && CX_PAUSED=1
  O7="$(echo '{"session_id":"test-verify-codex","hook_event_name":"Stop"}' | /usr/bin/python3 "$HOOK_SCRIPT" CodexStop)"

  sleep 1
  if [ "$O1" = "{}" ] && [ "$O2" = '{"decision": "allow"}' ] && [ "$O3" = "{}" ] && [ "$O4" = '{"decision": "stop"}' ] && [ "$ASK_REMOVED" -eq 1 ] && [ "$ASK_RESTORED" -eq 1 ]; then
    ok "Antigravity 钩子契约与 ask_question 自动暂停/恢复通过"
  else
    fail "Antigravity 钩子测试未通过 (O1=$O1 O2=$O2 O3=$O3 O4=$O4 removed=$ASK_REMOVED restored=$ASK_RESTORED)"
  fi

  if [ -z "$O5" ] && [ -z "$O6" ] && [ -z "$O7" ] && [ "$CX_ADDED" -eq 1 ] && [ "$CX_PAUSED" -eq 1 ]; then
    ok "Codex 钩子静默契约与 Pause/Stop 清理通过"
  else
    fail "Codex 钩子测试未通过 (added=$CX_ADDED paused=$CX_PAUSED)"
  fi

  # 如果测试前还有真实活跃对话，恢复 ai-running 信号
  if [ "$REAL_BEFORE" -eq 1 ] && pgrep -x Amphetamine >/dev/null 2>&1; then
    osascript -e 'tell application "Amphetamine" to set signal "ai-running" active true' >/dev/null 2>&1 || true
  fi
fi

echo ""
echo "========================================"
echo "  汇总: 通过 $PASS 项 · 提醒 $WARN 项 · 失败 $FAIL 项"
echo "========================================"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0

# PKU-MPA-AI | 北大MPA AI社群 原创整理 | 仅限社群内部学习交流，严禁商用倒卖
