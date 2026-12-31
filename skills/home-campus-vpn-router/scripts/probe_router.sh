#!/bin/sh
# 全屋校园 VPN 软路由只读盲盒体检脚本（兼容 OpenWrt / BusyBox ash，零修改、纯只读）
# _BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtY2FtcHVzLXZwbi1yb3V0ZXJ8bGljZW5zZT3lvIDmupDliIbkuqvvvIzmrKLov47lrabkuaDkuqTmtYHvvIzkuKXnpoHmnKrnu4/mjojmnYPllYbnlKjmiJbkuozmrKHlgJLljZY="

echo "================ ROUTER_PROBE_BEGIN ================"

echo "[SYSTEM]"
if [ -f /etc/openwrt_release ]; then
    grep -E "DISTRIB_ID|DISTRIB_RELEASE|DISTRIB_DESCRIPTION|DISTRIB_TARGET|DISTRIB_ARCH" /etc/openwrt_release 2>/dev/null
elif [ -f /etc/os-release ]; then
    grep -E "^(NAME|VERSION|PRETTY_NAME)=" /etc/os-release 2>/dev/null
else
    echo "OS_RELEASE=unknown"
fi
echo "HOSTNAME=$(uname -n 2>/dev/null)"
echo "CPU_ARCH=$(uname -m 2>/dev/null)"
echo "KERNEL=$(uname -r 2>/dev/null)"
if command -v opkg >/dev/null 2>&1; then
    OPKG_ARCH=$(opkg print-architecture 2>/dev/null | awk '{print $2}' | tr '\n' ' ')
    echo "OPKG_ARCH=${OPKG_ARCH}"
fi

echo ""
echo "[MEMORY]"
if [ -f /proc/meminfo ]; then
    MEM_TOTAL_KB=$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)
    MEM_AVAIL_KB=$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)
    [ -z "$MEM_AVAIL_KB" ] && MEM_AVAIL_KB=$(awk '/^MemFree:/ {print $2}' /proc/meminfo)
    echo "RAM_TOTAL_MB=$((MEM_TOTAL_KB / 1024))"
    echo "RAM_AVAIL_MB=$((MEM_AVAIL_KB / 1024))"
else
    free -m 2>/dev/null
fi

echo ""
echo "[STORAGE]"
df -h / /overlay 2>/dev/null | uniq

echo ""
echo "[NETWORK]"
echo "INTERFACES=$(ls /sys/class/net 2>/dev/null | tr '\n' ' ')"
if command -v ip >/dev/null 2>&1; then
    echo "--- IPv4 ---"
    ip -4 addr show 2>/dev/null | grep -E "^[0-9]+:|inet "
    echo "--- ROUTES ---"
    ip route show 2>/dev/null
else
    ifconfig 2>/dev/null | grep -E "^[a-zA-Z0-9]|inet "
    route -n 2>/dev/null
fi

echo ""
echo "[UCI_SUMMARY]"
if command -v uci >/dev/null 2>&1; then
    echo "LAN_PROTO=$(uci -q get network.lan.proto)"
    echo "LAN_IP=$(uci -q get network.lan.ipaddr)"
    echo "LAN_GATEWAY=$(uci -q get network.lan.gateway)"
    echo "LAN_DNS=$(uci -q get network.lan.dns)"
    echo "LAN_DHCP_IGNORE=$(uci -q get dhcp.lan.ignore)"
    echo "LAN_IPV6_RA=$(uci -q get dhcp.lan.ra)"
    echo "LAN_IPV6_DHCPV6=$(uci -q get dhcp.lan.dhcpv6)"
    echo "WAN_PROTO=$(uci -q get network.wan.proto)"
    echo "FIREWALL_ZONES:"
    uci show firewall 2>/dev/null | grep -E "\.name=|\.masq=" | head -n 20
else
    echo "UCI=not_found"
fi

echo ""
echo "[VPN_AND_NET_PLUGINS]"
if command -v opkg >/dev/null 2>&1; then
    PLUGINS=$(opkg list-installed 2>/dev/null | grep -iE "vpn|openconnect|wireguard|openvpn|ipsec|istore|luci-app-")
    if [ -n "$PLUGINS" ]; then
        echo "$PLUGINS" | head -n 40
    else
        echo "NONE_DETECTED"
    fi
else
    echo "OPKG=not_found"
fi

echo ""
echo "[ACTIVE_TUNNELS]"
TUNS=$(ls /sys/class/net 2>/dev/null | grep -iE "^(tun|tap|wg|vpn|utun)" | tr '\n' ' ')
echo "TUNNEL_IFACES=${TUNS:-none}"

echo ""
echo "[BASIC_CONNECTIVITY]"
GW=$(ip route show default 2>/dev/null | awk '/default/ {print $3; exit}')
echo "DEFAULT_GW=${GW:-none}"
if [ -n "$GW" ]; then
    ping -c 2 -W 2 "$GW" >/dev/null 2>&1 && echo "PING_GW=OK" || echo "PING_GW=FAIL"
fi
ping -c 2 -W 2 223.5.5.5 >/dev/null 2>&1 && echo "PING_223_5_5_5=OK" || echo "PING_223_5_5_5=FAIL"

echo "================ ROUTER_PROBE_END ================"
