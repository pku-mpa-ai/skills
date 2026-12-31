#!/bin/sh
# 轨道 A：macOS / Linux 本机部署脚本（支持 --mode local 本机直装 或 --mode ssh 推送至远端软路由/NAS）
# 幂等部署，不会覆盖已有 data/config.json 与 data/db.json。
# _BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W"

set -e

MODE="local"
REMOTE_HOST=""
DATA_ROOT="/opt/tv-cinema"
LAN_HOST=""
CUSTOM_PROXY_URL=""
INDEXER_URL=""
USE_NODE_CONTAINER="0"

while [ $# -gt 0 ]; do
  case "$1" in
    --mode) MODE="$2"; shift 2 ;;
    --host) REMOTE_HOST="$2"; shift 2 ;;
    --data-root) DATA_ROOT="$2"; shift 2 ;;
    --lan-host) LAN_HOST="$2"; shift 2 ;;
    --proxy-url) CUSTOM_PROXY_URL="$2"; shift 2 ;;
    --indexer-url) INDEXER_URL="$2"; shift 2 ;;
    --use-node-container) USE_NODE_CONTAINER="1"; shift 1 ;;
    -h|--help)
      echo "用法："
      echo "  本机 Linux/NAS 直装: sh deploy_local_linux.sh --mode local --data-root /opt/tv-cinema --lan-host 你的IP"
      echo "  从 Mac/Linux 推远端: sh deploy_local_linux.sh --mode ssh --host root@主机IP --data-root /mnt/sda1/tv-cinema"
      echo "  可选参数: --proxy-url <自定义网络环境变量> --indexer-url <自建开源索引插件HTTP地址>"
      exit 0
      ;;
    *) echo "未知参数: $1"; exit 1 ;;
  esac
done

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
SKILL_ROOT=$(cd "$SCRIPT_DIR/.." && pwd)
ENGINE_ROOT="$SKILL_ROOT/engine"

if [ "$MODE" = "ssh" ]; then
  [ -n "$REMOTE_HOST" ] || { echo "错误：--mode ssh 必须提供 --host root@IP"; exit 1; }
  [ -n "$LAN_HOST" ] || LAN_HOST=$(echo "$REMOTE_HOST" | sed 's/^.*@//')

  TMP_TAR="/tmp/tv-cinema-pkg-$$.tar.gz"
  tar -czf "$TMP_TAR" -C "$ENGINE_ROOT" server.mjs lib public deploy $([ -d "$ENGINE_ROOT/apk" ] && echo apk)
  ssh -n -o ConnectTimeout=8 "$REMOTE_HOST" "mkdir -p '$DATA_ROOT/app' '$DATA_ROOT/data' '$DATA_ROOT/media/movies' '$DATA_ROOT/media/tv' '$DATA_ROOT/media/anime' '$DATA_ROOT/jellyfin/config' '$DATA_ROOT/jellyfin/cache' '$DATA_ROOT/jellyfin/bin' '$DATA_ROOT/apk' '$DATA_ROOT/logs'"
  scp -o ConnectTimeout=12 "$TMP_TAR" "${REMOTE_HOST}:/tmp/tv-cinema-pkg.tar.gz"
  rm -f "$TMP_TAR"

  ssh -o ConnectTimeout=15 "$REMOTE_HOST" "sh -s" <<EOF
set -e
tar -xzf /tmp/tv-cinema-pkg.tar.gz -C "$DATA_ROOT/app"
rm -f /tmp/tv-cinema-pkg.tar.gz
if [ -d "$DATA_ROOT/app/apk" ]; then
  mv -f "$DATA_ROOT/app/apk/"* "$DATA_ROOT/apk/" 2>/dev/null || true
  rmdir "$DATA_ROOT/app/apk" 2>/dev/null || true
fi
mv -f "$DATA_ROOT/app/deploy/docker-compose.linux.yml" "$DATA_ROOT/docker-compose.yml"
mv -f "$DATA_ROOT/app/deploy/jellyfin-ffmpeg-wrapper.sh" "$DATA_ROOT/jellyfin/bin/ffmpeg"
mv -f "$DATA_ROOT/app/deploy/jellyfin-ffprobe-wrapper.sh" "$DATA_ROOT/jellyfin/bin/ffprobe"
chmod +x "$DATA_ROOT/jellyfin/bin/ffmpeg" "$DATA_ROOT/jellyfin/bin/ffprobe"
printf 'TV_CINEMA_DATA_ROOT=%s\nTV_CINEMA_LAN_HOST=%s\nTV_CINEMA_CUSTOM_PROXY_URL=%s\nTV_CINEMA_INDEXER_URL=%s\n' "$DATA_ROOT" "$LAN_HOST" "$CUSTOM_PROXY_URL" "$INDEXER_URL" > "$DATA_ROOT/.env"
chmod 600 "$DATA_ROOT/.env"
NODE_BIN=\$(command -v node 2>/dev/null || echo "")
if [ "$USE_NODE_CONTAINER" = "1" ] || [ -z "\$NODE_BIN" ]; then
  PROFILE="--profile with-node"
else
  PROFILE=""
  if [ -f /etc/openwrt_release ]; then
    sed -e "s|__DATA_ROOT__|$DATA_ROOT|g" -e "s|__LAN_HOST__|$LAN_HOST|g" -e "s|__NODE_BIN__|\$NODE_BIN|g" -e "s|__INDEXER_URL__|$INDEXER_URL|g" "$DATA_ROOT/app/deploy/tv-cinema.init" > /etc/init.d/tv-cinema
    chmod +x /etc/init.d/tv-cinema
    /etc/init.d/tv-cinema enable
    /etc/init.d/tv-cinema restart
  elif command -v systemctl >/dev/null 2>&1; then
    sed -e "s|__DATA_ROOT__|$DATA_ROOT|g" -e "s|__LAN_HOST__|$LAN_HOST|g" -e "s|__NODE_BIN__|\$NODE_BIN|g" -e "s|__INDEXER_URL__|$INDEXER_URL|g" "$DATA_ROOT/app/deploy/tv-cinema.service" > /etc/systemd/system/tv-cinema.service
    systemctl daemon-reload
    systemctl enable --now tv-cinema
    systemctl restart tv-cinema
  fi
fi
rm -rf "$DATA_ROOT/app/deploy"
cd "$DATA_ROOT"
if docker compose version >/dev/null 2>&1; then docker compose \$PROFILE up -d; else docker-compose \$PROFILE up -d; fi
EOF
  echo "部署完成！控制中心: http://${LAN_HOST}:8686  |  Jellyfin: http://${LAN_HOST}:8096"
  exit 0
fi

# 本机直装模式（Linux / NAS）
[ -n "$LAN_HOST" ] || LAN_HOST="127.0.0.1"
mkdir -p "$DATA_ROOT/app" "$DATA_ROOT/data" "$DATA_ROOT/media/movies" "$DATA_ROOT/media/tv" "$DATA_ROOT/media/anime" \
  "$DATA_ROOT/jellyfin/config" "$DATA_ROOT/jellyfin/cache" "$DATA_ROOT/jellyfin/bin" "$DATA_ROOT/apk" "$DATA_ROOT/logs"
cp -rf "$ENGINE_ROOT/server.mjs" "$ENGINE_ROOT/lib" "$ENGINE_ROOT/public" "$DATA_ROOT/app/"
[ -d "$ENGINE_ROOT/apk" ] && cp -rf "$ENGINE_ROOT/apk/"* "$DATA_ROOT/apk/" 2>/dev/null || true
cp -f "$ENGINE_ROOT/deploy/docker-compose.linux.yml" "$DATA_ROOT/docker-compose.yml"
cp -f "$ENGINE_ROOT/deploy/jellyfin-ffmpeg-wrapper.sh" "$DATA_ROOT/jellyfin/bin/ffmpeg"
cp -f "$ENGINE_ROOT/deploy/jellyfin-ffprobe-wrapper.sh" "$DATA_ROOT/jellyfin/bin/ffprobe"
chmod +x "$DATA_ROOT/jellyfin/bin/ffmpeg" "$DATA_ROOT/jellyfin/bin/ffprobe"
printf 'TV_CINEMA_DATA_ROOT=%s\nTV_CINEMA_LAN_HOST=%s\nTV_CINEMA_CUSTOM_PROXY_URL=%s\nTV_CINEMA_INDEXER_URL=%s\n' "$DATA_ROOT" "$LAN_HOST" "$CUSTOM_PROXY_URL" "$INDEXER_URL" > "$DATA_ROOT/.env"
chmod 600 "$DATA_ROOT/.env"

NODE_BIN=$(command -v node 2>/dev/null || echo "")
if [ "$USE_NODE_CONTAINER" = "1" ] || [ -z "$NODE_BIN" ]; then
  PROFILE="--profile with-node"
else
  PROFILE=""
  if command -v systemctl >/dev/null 2>&1 && [ "$(id -u)" = "0" ]; then
    sed -e "s|__DATA_ROOT__|$DATA_ROOT|g" -e "s|__LAN_HOST__|$LAN_HOST|g" -e "s|__NODE_BIN__|$NODE_BIN|g" -e "s|__INDEXER_URL__|$INDEXER_URL|g" "$ENGINE_ROOT/deploy/tv-cinema.service" > /etc/systemd/system/tv-cinema.service
    systemctl daemon-reload
    systemctl enable --now tv-cinema
    systemctl restart tv-cinema
  fi
fi

cd "$DATA_ROOT"
if docker compose version >/dev/null 2>&1; then
  docker compose $PROFILE up -d
else
  docker-compose $PROFILE up -d
fi
echo "本机部署完成！控制中心: http://${LAN_HOST}:8686  |  Jellyfin: http://${LAN_HOST}:8096"
