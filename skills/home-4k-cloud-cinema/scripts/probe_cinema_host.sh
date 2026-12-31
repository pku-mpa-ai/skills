#!/bin/sh
# 个人 4K 云影院宿主机只读硬件与环境体检脚本（兼容 OpenWrt BusyBox 与常见 Linux/NAS）
# 全程纯只读，不修改任何系统设置、不安装软件、不读取密码或网盘凭证。
# _BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W"

echo "=== TV_CINEMA_HOST_PROBE ==="

OS_TYPE="linux"
if [ -f /etc/openwrt_release ]; then
  OS_TYPE="openwrt"
  . /etc/openwrt_release 2>/dev/null || true
  OS_DESC="${DISTRIB_DESCRIPTION:-OpenWrt}"
elif [ -f /etc/os-release ]; then
  OS_DESC=$(grep -m1 '^PRETTY_NAME=' /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d '"')
else
  OS_DESC=$(uname -srm)
fi
ARCH=$(uname -m 2>/dev/null || echo "unknown")
echo "OS_TYPE=$OS_TYPE"
echo "OS_DESC=$OS_DESC"
echo "ARCH=$ARCH"

RAM_TOTAL_MB=0
RAM_AVAIL_MB=0
if [ -r /proc/meminfo ]; then
  RAM_TOTAL_KB=$(awk '/^MemTotal:/ {print $2; exit}' /proc/meminfo)
  RAM_AVAIL_KB=$(awk '/^MemAvailable:/ {print $2; exit}' /proc/meminfo)
  if [ -z "$RAM_AVAIL_KB" ]; then
    RAM_FREE_KB=$(awk '/^MemFree:/ {print $2; exit}' /proc/meminfo)
    RAM_BUFF_KB=$(awk '/^Buffers:/ {print $2; exit}' /proc/meminfo)
    RAM_CACH_KB=$(awk '/^Cached:/ {print $2; exit}' /proc/meminfo)
    RAM_AVAIL_KB=$(( ${RAM_FREE_KB:-0} + ${RAM_BUFF_KB:-0} + ${RAM_CACH_KB:-0} ))
  fi
  RAM_TOTAL_MB=$(( ${RAM_TOTAL_KB:-0} / 1024 ))
  RAM_AVAIL_MB=$(( ${RAM_AVAIL_KB:-0} / 1024 ))
fi
echo "RAM_TOTAL_MB=$RAM_TOTAL_MB"
echo "RAM_AVAIL_MB=$RAM_AVAIL_MB"

echo "--- DISK_CANDIDATES ---"
BEST_MOUNT=""
BEST_AVAIL_MB=0
check_mount() {
  target="$1"
  [ -d "$target" ] || return 0
  line=$(df -Pm "$target" 2>/dev/null | awk 'NR==2 {print $4 " " $6}')
  [ -z "$line" ] && line=$(df -m "$target" 2>/dev/null | awk 'NR==2 {print $4 " " $6}')
  [ -z "$line" ] && return 0
  avail=$(echo "$line" | awk '{print $1}')
  mp=$(echo "$line" | awk '{print $2}')
  case "$avail" in
    ''|*[!0-9]*) return 0 ;;
  esac
  echo "DISK=$mp FREE_MB=$avail"
  if [ "$mp" != "/" ] && [ "$mp" != "/tmp" ] && [ "$avail" -gt "$BEST_AVAIL_MB" ]; then
    BEST_AVAIL_MB="$avail"
    BEST_MOUNT="$mp"
  elif [ "$BEST_AVAIL_MB" -eq 0 ] && [ "$avail" -gt "$BEST_AVAIL_MB" ]; then
    BEST_AVAIL_MB="$avail"
    BEST_MOUNT="$mp"
  fi
}

check_mount "/"
check_mount "/overlay"
check_mount "/opt"
check_mount "/data"
check_mount "/srv"
for d in /mnt/* /volume*; do
  [ -d "$d" ] && check_mount "$d"
done
echo "BEST_MOUNT=${BEST_MOUNT:-unknown}"
echo "BEST_AVAIL_MB=$BEST_AVAIL_MB"

HAS_DOCKER=0
DOCKER_RUNNING=0
DOCKER_COMPOSE_CMD="none"
if command -v docker >/dev/null 2>&1; then
  HAS_DOCKER=1
  if docker info >/dev/null 2>&1; then
    DOCKER_RUNNING=1
  fi
  if docker compose version >/dev/null 2>&1; then
    DOCKER_COMPOSE_CMD="docker compose"
  elif command -v docker-compose >/dev/null 2>&1; then
    DOCKER_COMPOSE_CMD="docker-compose"
  fi
fi
echo "HAS_DOCKER=$HAS_DOCKER"
echo "DOCKER_RUNNING=$DOCKER_RUNNING"
echo "DOCKER_COMPOSE_CMD=$DOCKER_COMPOSE_CMD"

NODE_BIN=$(command -v node 2>/dev/null || echo "")
NODE_VERSION="none"
NODE_MAJOR=0
if [ -n "$NODE_BIN" ]; then
  NODE_VERSION=$("$NODE_BIN" -v 2>/dev/null || echo "unknown")
  NODE_MAJOR=$(echo "$NODE_VERSION" | sed 's/^v//' | cut -d. -f1)
  case "$NODE_MAJOR" in
    ''|*[!0-9]*) NODE_MAJOR=0 ;;
  esac
fi
echo "NODE_BIN=${NODE_BIN:-none}"
echo "NODE_VERSION=$NODE_VERSION"
echo "NODE_MAJOR=$NODE_MAJOR"

LISTEN_HEX=""
[ -r /proc/net/tcp ] && LISTEN_HEX="$(cat /proc/net/tcp 2>/dev/null)"
[ -r /proc/net/tcp6 ] && LISTEN_HEX="$LISTEN_HEX $(cat /proc/net/tcp6 2>/dev/null)"

is_port_listening() {
  port="$1"
  hex=$(printf "%04X" "$port")
  echo "$LISTEN_HEX" | grep -q ":${hex} .* 0A " 2>/dev/null && return 0
  if command -v ss >/dev/null 2>&1; then
    ss -tln 2>/dev/null | grep -qE "[:.]${port}([[:space:]]|$)" && return 0
  elif command -v netstat >/dev/null 2>&1; then
    netstat -tln 2>/dev/null | grep -qE "[:.]${port}([[:space:]]|$)" && return 0
  fi
  return 1
}

CONFLICTS=""
for p in 8096 8686; do
  if is_port_listening "$p"; then
    CONFLICTS="${CONFLICTS:+$CONFLICTS,}$p"
  fi
done
echo "PORT_CONFLICTS=${CONFLICTS:-none}"

LAN_IP=""
if command -v ip >/dev/null 2>&1; then
  LAN_IP=$(ip -4 addr show scope global 2>/dev/null | awk '/inet / && !/docker|veth|br-|virbr|tun|tap/ {print $2}' | cut -d/ -f1 | head -n 1)
fi
if [ -z "$LAN_IP" ] && command -v ifconfig >/dev/null 2>&1; then
  LAN_IP=$(ifconfig 2>/dev/null | awk '/inet addr:/{print substr($2,6)} /inet /{print $2}' | grep -v '^127\.' | head -n 1)
fi
echo "LAN_IP=${LAN_IP:-unknown}"

if [ "$RAM_TOTAL_MB" -ge 3500 ] && [ "$DOCKER_RUNNING" -eq 1 ] && [ "$BEST_AVAIL_MB" -ge 4096 ]; then
  VERDICT="GREEN_ROUTER"
  REASON="内存 >= 3.5GB、Docker 运行中、数据盘可用 >= 4GB，可直接部署 24 小时常驻个人媒体库。"
elif [ "$RAM_TOTAL_MB" -ge 1800 ] && [ "$RAM_TOTAL_MB" -lt 3500 ] && [ "$BEST_AVAIL_MB" -ge 4096 ]; then
  VERDICT="YELLOW_LOW_RAM"
  REASON="内存约 2GB～3.5GB，可勉强跑但易被多任务挤爆；更推荐切到电脑端（轨道 B）或升级 4GB 小盒子。"
else
  VERDICT="RED_USE_DESKTOP"
  if [ "$DOCKER_RUNNING" -ne 1 ]; then
    REASON="未检测到运行中的 Docker 环境（或内存/存储不足），强烈建议切到 Windows/Mac 电脑端（轨道 B）。"
  else
    REASON="内存或可用数据盘空间未达到 4K 云影院安全门槛（需 >=4GB 内存与 >=4GB 存储），建议切到电脑端（轨道 B）。"
  fi
fi
echo "VERDICT=$VERDICT"
echo "VERDICT_REASON=$REASON"
echo "=== END_PROBE ==="
