#!/bin/sh
# 软路由侧 3 级通网验收脚本（纯只读，兼容 BusyBox ash）
# 用法：sh verify_router.sh [可选：校内或目标内网测试URL]
# _BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtY2FtcHVzLXZwbi1yb3V0ZXJ8bGljZW5zZT3lvIDmupDliIbkuqvvvIzmrKLov47lrabkuaDkuqTmtYHvvIzkuKXnpoHmnKrnu4/mjojmnYPllYbnlKjmiJbkuozmrKHlgJLljZY="

TARGET_URL="${1:-${VERIFY_URL:-}}"
PASS_COUNT=0
WARN_COUNT=0
FAIL_COUNT=0

mark_pass() { PASS_COUNT=$((PASS_COUNT + 1)); echo "[PASS] $1"; }
mark_warn() { WARN_COUNT=$((WARN_COUNT + 1)); echo "[WARN] $1"; }
mark_fail() { FAIL_COUNT=$((FAIL_COUNT + 1)); echo "[FAIL] $1"; }

http_probe() {
    URL="$1"
    if command -v curl >/dev/null 2>&1; then
        curl -sS -o /dev/null -w "%{http_code}" --connect-timeout 5 --max-time 8 "$URL" 2>/dev/null
    elif command -v uclient-fetch >/dev/null 2>&1; then
        uclient-fetch -q -T 6 -O /dev/null "$URL" >/dev/null 2>&1 && echo "200" || echo "000"
    elif command -v wget >/dev/null 2>&1; then
        wget -q -T 6 -O /dev/null "$URL" >/dev/null 2>&1 && echo "200" || echo "000"
    else
        echo "NO_HTTP_CLIENT"
    fi
}

echo "================ ROUTER_VERIFY_BEGIN ================"

echo "--- Level 1: 局域网与上游主路由连通 ---"
GW=$(ip route show default 2>/dev/null | awk '/default/ {print $3; exit}')
if [ -n "$GW" ]; then
    if ping -c 2 -W 2 "$GW" >/dev/null 2>&1; then
        mark_pass "默认网关 ${GW} 连通正常"
    else
        mark_fail "无法 ping 通默认网关 ${GW}（请检查网线与同网段设置）"
    fi
else
    mark_fail "未找到默认路由网关（旁路由请检查 LAN 网关是否指向主路由）"
fi

if command -v uci >/dev/null 2>&1; then
    DHCP_IGN=$(uci -q get dhcp.lan.ignore)
    if [ "$DHCP_IGN" = "1" ]; then
        mark_pass "LAN DHCP 已关闭（ignore=1，符合旁路由防冲突标准）"
    else
        mark_warn "LAN DHCP 当前为开启状态（主路由模式正常；若做旁路由请务必关闭防全家断网！）"
    fi
fi

echo ""
echo "--- Level 2: 日常宽带直连解析与连通 ---"
if ping -c 2 -W 3 223.5.5.5 >/dev/null 2>&1; then
    mark_pass "公网基础 IP (223.5.5.5) 连通正常"
else
    mark_fail "公网基础 IP (223.5.5.5) 不通，请先检查主路由和网线"
fi

if nslookup www.baidu.com >/dev/null 2>&1; then
    mark_pass "常规域名 DNS 解析正常 (www.baidu.com)"
else
    mark_fail "常规域名 DNS 解析失败（检查 LAN DNS 设置）"
fi

CN_CODE=$(http_probe "http://connect.rom.miui.com/generate_204")
if [ "$CN_CODE" = "204" ] || [ "$CN_CODE" = "200" ]; then
    mark_pass "日常宽带 HTTP 连通正常 (HTTP ${CN_CODE})"
elif [ "$CN_CODE" = "NO_HTTP_CLIENT" ]; then
    mark_warn "软路由未装 curl/uclient-fetch/wget，跳过 HTTP 探测，请用测试电脑浏览器验收"
else
    mark_fail "日常宽带 HTTP 探测异常 (返回: ${CN_CODE})"
fi

echo ""
echo "--- Level 3: 校园 VPN 隧道与目标地址连通 ---"
TUNS=$(ls /sys/class/net 2>/dev/null | grep -iE "^(tun|tap|wg|vpn|utun)" | tr '\n' ' ')
VPN_PROC=$(ps 2>/dev/null | grep -iE "openconnect|openvpn|wireguard|vpn" | grep -v grep)
if [ -n "$TUNS" ] || [ -n "$VPN_PROC" ]; then
    mark_pass "检测到活跃 VPN 隧道或服务进程（接口: ${TUNS:-见服务进程}）"
else
    mark_warn "未检测到常见标准 VPN 隧道接口/进程（若使用自备管理工具，请以管理面板状态和下方浏览器实测为准）"
fi

if [ -n "$TARGET_URL" ]; then
    TGT_CODE=$(http_probe "$TARGET_URL")
    if [ "$TGT_CODE" = "200" ] || [ "$TGT_CODE" = "204" ] || [ "$TGT_CODE" = "301" ] || [ "$TGT_CODE" = "302" ]; then
        mark_pass "目标测试地址连通正常 (${TARGET_URL} -> HTTP ${TGT_CODE})"
    elif [ "$TGT_CODE" = "NO_HTTP_CLIENT" ]; then
        mark_warn "无内置 HTTP 客户端，请在测试电脑浏览器打开 ${TARGET_URL} 验收"
    else
        mark_fail "目标测试地址探测异常 (${TARGET_URL} -> 返回: ${TGT_CODE})，请检查 VPN 连接与分流规则"
    fi
else
    mark_warn "未传入校内/目标测试 URL（可在测试电脑直接打开北大校内门户或文献库完成最终验证）"
fi

echo ""
echo "SUMMARY: PASS=${PASS_COUNT} WARN=${WARN_COUNT} FAIL=${FAIL_COUNT}"
echo "================ ROUTER_VERIFY_END ================"

[ "$FAIL_COUNT" -eq 0 ] && exit 0 || exit 1
