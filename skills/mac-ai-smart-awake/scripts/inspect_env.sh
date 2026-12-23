#!/usr/bin/env bash
# 只读环境体检脚本：检测 Mac AI 任务智能防休眠所需的系统设置与软件状态
set -u
_BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPW1hYy1haS1zbWFydC1hd2FrZXxsaWNlbnNlPeW8gOa6kOWIhuS6q++8jOasoui/juWtpuS5oOS6pOa1ge+8jOS4peemgeacque7j+aOiOadg+WVhueUqOaIluS6jOasoeWAkuWNlg=="

echo "========================================"
echo "  Mac AI 智能防休眠 · 只读环境体检"
echo "========================================"

echo ""
echo "[1] 系统与 Python 环境"
echo "  macOS 版本: $(sw_vers -productVersion 2>/dev/null || echo '未知') ($(uname -m))"
if [ -x /usr/bin/python3 ]; then
  echo "  Python:     $(/usr/bin/python3 --version 2>&1)"
else
  echo "  Python:     未找到 /usr/bin/python3"
fi

echo ""
echo "[2] 当前电源与锁屏设置"
pmset -g custom 2>/dev/null | awk '
  /^Battery Power:/ { sec="电池 (Battery)"; print "  " sec ":" }
  /^AC Power:/      { sec="插电 (AC)"; print "  " sec ":" }
  /^[[:space:]]+(displaysleep|sleep)[[:space:]]/ { print "   " $0 }
'
echo "  锁屏延迟:   $(sysadminctl -screenLock status 2>&1 | sed 's/.*screenLock delay is //')"
SLEEP_DISABLED="$(pmset -g 2>/dev/null | awk '/SleepDisabled/ {print $2; exit}')"
echo "  SleepDisabled: ${SLEEP_DISABLED:-未知}"

echo ""
echo "[3] Amphetamine 与 PowerProtect"
if [ -d "/Applications/Amphetamine.app" ]; then
  AMPH_VER="$(defaults read /Applications/Amphetamine.app/Contents/Info.plist CFBundleShortVersionString 2>/dev/null || echo '未知')"
  echo "  Amphetamine.app: 已安装 (版本 ${AMPH_VER})"
else
  echo "  Amphetamine.app: 未安装（请前往 App Store 免费下载）"
fi
if pgrep -x Amphetamine >/dev/null 2>&1; then
  echo "  Amphetamine 进程: 运行中"
else
  echo "  Amphetamine 进程: 未运行"
fi

if [ -d "/Library/Application Support/Amphetamine/PowerProtect.noindex" ]; then
  echo "  PowerProtect:    已安装"
else
  echo "  PowerProtect:    未检测到（建议在 Amphetamine → Settings → Extensions 中安装）"
fi
if pgrep -f "Amphetamine PowerProtect" >/dev/null 2>&1; then
  echo "  PowerProtect 进程: 运行中"
else
  echo "  PowerProtect 进程: 未运行"
fi

echo ""
echo "[4] AI 工具与现有钩子配置"
if [ -d "/Applications/Antigravity.app" ]; then
  echo "  Antigravity.app: 已安装"
else
  echo "  Antigravity.app: 未在 /Applications 检测到"
fi
if [ -f "$HOME/.gemini/config/hooks.json" ]; then
  if /usr/bin/python3 -c "import json, os; d=json.load(open(os.path.expanduser('~/.gemini/config/hooks.json'))); raise SystemExit(0 if 'amphetamine-ai-awake' in d else 1)" 2>/dev/null; then
    echo "  Antigravity hooks.json: 已存在（已含 amphetamine-ai-awake）"
  else
    echo "  Antigravity hooks.json: 已存在（未含 amphetamine-ai-awake，安装时将安全合并）"
  fi
else
  echo "  Antigravity hooks.json: 尚未创建"
fi

if [ -f "$HOME/.gemini/config/scripts/amphetamine-hook.py" ]; then
  echo "  联动脚本:        已部署 (~/.gemini/config/scripts/amphetamine-hook.py)"
else
  echo "  联动脚本:        未部署"
fi

if [ -d "/Applications/ChatGPT.app" ]; then
  echo "  ChatGPT.app:     已安装"
else
  echo "  ChatGPT.app:     未安装"
fi
if [ -f "$HOME/.codex/config.toml" ]; then
  if grep -q "amphetamine-hook.py" "$HOME/.codex/config.toml" 2>/dev/null; then
    echo "  Codex config.toml: 已存在（已含 amphetamine-hook.py 钩子）"
  else
    echo "  Codex config.toml: 已存在（未含防休眠钩子，可用 install.sh --with-codex 接入）"
  fi
else
  echo "  Codex config.toml: 未检测到"
fi

echo ""
echo "========================================"
echo "  体检完成（未修改任何文件或系统设置）"
echo "========================================"

# PKU-MPA-AI | 北大MPA AI社群 原创整理 | 仅限社群内部学习交流，严禁商用倒卖
