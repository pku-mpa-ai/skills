#!/bin/bash
set -euo pipefail
_BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPW1hYy14aWFvbWktYXV0by1ob3RzcG90fGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TMPL_PATH="$SCRIPT_DIR/main.swift.tmpl"

BT_ADDRESS=""
HOTSPOT_SSID=""
WIFI_INTERFACE="en0"
BUNDLE_ID="com.local.mi-hotspot-auto"
OUT_DIR="$HOME/mi-hotspot-auto"
APP_DIR="$HOME/Applications/小米热点自动连.app"
COMPILE_ONLY_DIR=""

usage() {
    cat <<'EOF'
用法：
  bash setup.sh --bt-address "<MAC地址>" --ssid "<手机热点名>" [可选参数]

必选参数：
  --bt-address    小米手机蓝牙 MAC 地址（支持冒号 AA:BB:CC:DD:EE:FF 或连字符 aa-bb-cc-dd-ee-ff）
  --ssid          手机个人热点名称（必须与手机里显示的一字不差，含空格与大小写）

可选参数：
  --interface     Wi-Fi 接口名（默认：en0）
  --bundle-id     应用标识符（默认：com.local.mi-hotspot-auto）
  --out-dir       交互脚本与源码输出目录（默认：~/mi-hotspot-auto）
  --app-dir       应用安装路径（默认：~/Applications/小米热点自动连.app）
  --compile-only  仅在指定临时目录完成渲染、编译、签名与静态校验（不写入 ~/Applications 和 ~/Library/LaunchAgents）
EOF
}

while [ $# -gt 0 ]; do
    case "$1" in
        --bt-address)
            BT_ADDRESS="${2:-}"
            shift 2
            ;;
        --ssid)
            HOTSPOT_SSID="${2:-}"
            shift 2
            ;;
        --interface)
            WIFI_INTERFACE="${2:-}"
            shift 2
            ;;
        --bundle-id)
            BUNDLE_ID="${2:-}"
            shift 2
            ;;
        --out-dir)
            OUT_DIR="${2:-}"
            shift 2
            ;;
        --app-dir)
            APP_DIR="${2:-}"
            shift 2
            ;;
        --compile-only)
            COMPILE_ONLY_DIR="${2:-}"
            shift 2
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "未知参数：$1"
            usage
            exit 1
            ;;
    esac
done

if [ -z "$BT_ADDRESS" ] || [ -z "$HOTSPOT_SSID" ]; then
    echo "错误：必须提供 --bt-address 和 --ssid。"
    usage
    exit 1
fi

# 规范化蓝牙地址为小写连字符格式 aa-bb-cc-dd-ee-ff
BT_NORMALIZED="$(printf '%s' "$BT_ADDRESS" | tr '[:upper:]' '[:lower:]' | tr ':' '-')"
if ! printf '%s' "$BT_NORMALIZED" | grep -Eq '^[0-9a-f]{2}(-[0-9a-f]{2}){5}$'; then
    echo "错误：蓝牙 MAC 地址格式不正确：$BT_ADDRESS（示例：AA:BB:CC:DD:EE:FF）"
    exit 1
fi

if ! command -v swiftc >/dev/null 2>&1; then
    echo "错误：未检测到 swiftc，请先运行 xcode-select --install 安装命令行工具。"
    exit 1
fi

if [ ! -f "$TMPL_PATH" ]; then
    echo "错误：未找到源码模板：$TMPL_PATH"
    exit 1
fi

if [ -n "$COMPILE_ONLY_DIR" ]; then
    OUT_DIR="$COMPILE_ONLY_DIR/out"
    APP_DIR="$COMPILE_ONLY_DIR/小米热点自动连.app"
    LAUNCH_AGENTS_DIR="$COMPILE_ONLY_DIR/LaunchAgents"
else
    LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
fi

MACOS_DIR="$APP_DIR/Contents/MacOS"
BIN_PATH="$MACOS_DIR/mi-hotspot-auto"
INFO_PLIST="$APP_DIR/Contents/Info.plist"
AGENT_PLIST="$LAUNCH_AGENTS_DIR/$BUNDLE_ID.plist"
SWIFT_SRC="$OUT_DIR/main.swift"

echo "正在准备输出目录..."
mkdir -p "$OUT_DIR" "$MACOS_DIR" "$LAUNCH_AGENTS_DIR"

echo "正在渲染通用 Swift 源码（热点：${HOTSPOT_SSID}，蓝牙：${BT_NORMALIZED}，接口：${WIFI_INTERFACE}）..."
/usr/bin/python3 - "$TMPL_PATH" "$SWIFT_SRC" "$BUNDLE_ID" "$WIFI_INTERFACE" "$BT_NORMALIZED" "$HOTSPOT_SSID" <<'PY'
import sys

tmpl_path, out_path, bundle_id, wifi_if, bt_addr, ssid = sys.argv[1:7]

def swift_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"')

with open(tmpl_path, "r", encoding="utf-8") as f:
    text = f.read()

text = text.replace("__BUNDLE_ID__", swift_escape(bundle_id))
text = text.replace("__WIFI_INTERFACE__", swift_escape(wifi_if))
text = text.replace("__BT_ADDRESS__", swift_escape(bt_addr))
text = text.replace("__HOTSPOT_SSID__", swift_escape(ssid))

with open(out_path, "w", encoding="utf-8") as f:
    f.write(text)
PY

echo "正在编译原生 Swift 应用（零第三方依赖）..."
swiftc -O \
    -framework Foundation \
    -framework AppKit \
    -framework IOBluetooth \
    -framework CoreWLAN \
    -framework SystemConfiguration \
    -framework Security \
    "$SWIFT_SRC" \
    -o "$BIN_PATH"
chmod +x "$BIN_PATH"

echo "正在写入 Info.plist..."
cat > "$INFO_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleExecutable</key>
    <string>mi-hotspot-auto</string>
    <key>CFBundleIdentifier</key>
    <string>$BUNDLE_ID</string>
    <key>CFBundleName</key>
    <string>小米热点自动连</string>
    <key>CFBundleDisplayName</key>
    <string>小米热点自动连</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>1.3.0</string>
    <key>CFBundleVersion</key>
    <string>4</string>
    <key>LSUIElement</key>
    <true/>
    <key>NSBluetoothAlwaysUsageDescription</key>
    <string>用于离开家断网时通过蓝牙唤醒小米手机自动开启个人热点</string>
</dict>
</plist>
EOF

echo "正在执行本地自签名..."
codesign --force --deep --sign - "$APP_DIR"

echo "正在生成 LaunchAgent 配置文件（暂不自动启动，待实测通过后开启）..."
cat > "$AGENT_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$BUNDLE_ID</string>
    <key>ProgramArguments</key>
    <array>
        <string>$BIN_PATH</string>
        <string>--daemon</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ProcessType</key>
    <string>Background</string>
    <key>StandardOutPath</key>
    <string>$HOME/Library/Logs/mi-hotspot-auto.out.log</string>
    <key>StandardErrorPath</key>
    <string>$HOME/Library/Logs/mi-hotspot-auto.err.log</string>
</dict>
</plist>
EOF

echo "正在生成 4 个中文交互脚本..."

cat > "$OUT_DIR/保存热点密码.command" <<EOF
#!/bin/zsh
clear
echo "=============================================="
echo "   小米热点自动连 · 安全保存热点密码"
echo "=============================================="
echo ""
echo "说明："
echo "  1. 密码只会加密保存在本机「登录钥匙串」里；"
echo "  2. 代码、日志和对话里都不会保存或打印明文密码；"
echo "  3. 输入时屏幕上不会显示字符，输完直接按回车即可。"
echo ""

"$BIN_PATH" --set-password
SAVE_EXIT=\$?

echo ""
echo "----------------------------------------------"
if [ "\$SAVE_EXIT" -eq 0 ]; then
    echo "下一步：断开当前 Wi-Fi（保持 Wi-Fi 开关打开），然后双击「测试敲门.command」测试自动连网！"
else
    echo "保存未完成（退出码 \$SAVE_EXIT），如需重试可重新双击本脚本。"
fi
echo "----------------------------------------------"
echo "按回车关闭窗口…"
read -r
EOF

cat > "$OUT_DIR/测试敲门.command" <<EOF
#!/bin/zsh
clear
echo "=============================================="
echo "   小米热点自动连 · 现场蓝牙敲门单次实测"
echo "=============================================="
echo ""
echo "开始前请确认这 4 件事："
echo "  1. 手机放在旁边、个人热点处于关闭状态；"
echo "  2. 手机「自动任务」已彻底关闭「退出条件 / 恢复原状态」；"
echo "  3. 断开 Mac 当前 Wi-Fi（保持 Wi-Fi 开关打开）；"
echo "  4. 若系统首次弹出「蓝牙」或「钥匙串访问」，请分别点「允许」/「始终允许」。"
echo ""
echo "准备就绪后，按回车开始测试…"
read -r

"$BIN_PATH" --test
TEST_EXIT=\$?

echo ""
echo "----------------------------------------------"
if [ "\$TEST_EXIT" -eq 0 ]; then
    echo "测试脚本结束（退出码 0）。"
else
    echo "测试未成功（退出码 \$TEST_EXIT），请查看上方日志提示排障。"
fi
echo "日志文件位置：\$HOME/Library/Logs/mi-hotspot-auto.log"
echo "----------------------------------------------"
echo "按回车关闭窗口…"
read -r
EOF

cat > "$OUT_DIR/开启开机自启.command" <<EOF
#!/bin/zsh
clear
echo "=============================================="
echo "   小米热点自动连 · 开启开机后台自动运行"
echo "=============================================="
echo ""

AGENT_PLIST="$AGENT_PLIST"
DOMAIN="gui/\$(id -u)"

if [ ! -f "\$AGENT_PLIST" ]; then
    echo "错误：未找到自启配置文件：\$AGENT_PLIST"
    echo "按回车关闭窗口…"
    read -r
    exit 1
fi

echo "正在加载后台服务..."
launchctl bootout "\$DOMAIN" "\$AGENT_PLIST" 2>/dev/null || true
if launchctl bootstrap "\$DOMAIN" "\$AGENT_PLIST"; then
    sleep 2
    echo ""
    echo "开启成功！后台服务已启动，以后开机也会自动安静运行。"
    echo "当前服务状态："
    launchctl print "\$DOMAIN/$BUNDLE_ID" 2>/dev/null | grep -E "state =|pid =|last exit code" || echo "已注册到 \$DOMAIN"
    echo "日志文件位置：\$HOME/Library/Logs/mi-hotspot-auto.log"
else
    echo ""
    echo "开启失败，请把上面的报错信息发给 AI 排查。"
fi

echo ""
echo "按回车关闭窗口…"
read -r
EOF

cat > "$OUT_DIR/uninstall.sh" <<EOF
#!/bin/zsh
set -euo pipefail
_BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPW1hYy14aWFvbWktYXV0by1ob3RzcG90fGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W"

DOMAIN="gui/\$(id -u)"
AGENT_PLIST="$AGENT_PLIST"
APP_DIR="$APP_DIR"
LOG_MAIN="\$HOME/Library/Logs/mi-hotspot-auto.log"
LOG_OUT="\$HOME/Library/Logs/mi-hotspot-auto.out.log"
LOG_ERR="\$HOME/Library/Logs/mi-hotspot-auto.err.log"

echo "正在卸载「小米热点自动连」..."

if [ -f "\$AGENT_PLIST" ]; then
    launchctl bootout "\$DOMAIN" "\$AGENT_PLIST" 2>/dev/null || true
    rm -f "\$AGENT_PLIST"
    echo "已移除开机自启配置：\$AGENT_PLIST"
fi

if [ -d "\$APP_DIR" ]; then
    rm -rf "\$APP_DIR"
    echo "已删除应用包：\$APP_DIR"
fi

security delete-generic-password -s "$BUNDLE_ID" 2>/dev/null || true
echo "已尝试清理钥匙串中的热点密码条目。"

rm -f "\$LOG_MAIN" "\$LOG_OUT" "\$LOG_ERR"
echo "已清理日志文件。"
echo "卸载完成。"
EOF

chmod +x "$OUT_DIR/保存热点密码.command" \
         "$OUT_DIR/测试敲门.command" \
         "$OUT_DIR/开启开机自启.command" \
         "$OUT_DIR/uninstall.sh"

echo ""
echo "正在执行签名、plist 格式与纯静态自检..."
codesign --verify --deep --strict "$APP_DIR"
plutil -lint "$INFO_PLIST"
plutil -lint "$AGENT_PLIST"
"$BIN_PATH" --version
"$BIN_PATH" --check

echo ""
echo "构建与静态校验全部通过！"
echo "  应用包：$APP_DIR"
echo "  脚本目录：$OUT_DIR"
echo "  自启配置：$AGENT_PLIST"

# PKU-MPA-AI | 北大MPA AI社群 原创整理 | 仅限社群内部学习交流，严禁商用倒卖
