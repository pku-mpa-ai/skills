#!/bin/bash
set -euo pipefail
_BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPW1hYy14aWFvbWktYXV0by1ob3RzcG90fGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W"

echo "=============================================="
echo "  Mac × 小米手机热点自动连 · 只读环境体检"
echo "=============================================="

echo ""
echo "[1] 系统版本与芯片架构"
sw_vers
uname -m

echo ""
echo "[2] 编译工具链（swiftc / Xcode Command Line Tools）"
if command -v swiftc >/dev/null 2>&1; then
    echo "swiftc 路径：$(command -v swiftc)"
    swiftc --version | head -n 1
else
    echo "未检测到 swiftc，请先运行：xcode-select --install"
fi
if xcode-select -p >/dev/null 2>&1; then
    echo "Command Line Tools：$(xcode-select -p)"
else
    echo "未检测到 Command Line Tools，请先运行：xcode-select --install"
fi

echo ""
echo "[3] Wi-Fi 硬件接口"
WIFI_IFACE="$(networksetup -listallhardwareports | awk '/Hardware Port: (Wi-Fi|AirPort)/{getline; print $2; exit}')"
if [ -n "${WIFI_IFACE:-}" ]; then
    echo "检测到 Wi-Fi 接口：$WIFI_IFACE"
else
    echo "未自动识别到 Wi-Fi 接口，完整列表如下："
    networksetup -listallhardwareports
    WIFI_IFACE="en0"
fi

echo ""
echo "[4] 当前默认路由网关（仅作参考，不依赖定位权限）"
route -n get default 2>/dev/null | grep -E "gateway:|interface:" || echo "当前无默认 IPv4 路由（未联网）"

echo ""
echo "[5] 已知 Wi-Fi 网络列表（$WIFI_IFACE）"
networksetup -listpreferredwirelessnetworks "$WIFI_IFACE" 2>/dev/null || echo "读取失败"

echo ""
echo "[6] 已配对蓝牙设备（请找到你的小米/红米手机名称与 MAC 地址）"
system_profiler SPBluetoothDataType 2>/dev/null | grep -E "Connected:|Not Connected:|Address:|Minor Type:|Services:|Vendor ID:" -B 1 | head -n 80 || echo "未能读取蓝牙设备信息"

echo ""
echo "[7] 官方「小米互联服务」安装状态"
if [ -d "/Applications/小米互联服务.app" ]; then
    echo "已安装：/Applications/小米互联服务.app"
else
    echo "未安装（建议在 Mac App Store 搜索安装「小米互联服务」作为官方兜底）"
fi

echo ""
echo "体检完成（全程只读，未修改任何系统设置，未触发隐私弹窗）。"

# PKU-MPA-AI | 北大MPA AI社群 原创整理 | 仅限社群内部学习交流，严禁商用倒卖
