#!/bin/sh
# macOS / Linux 轨道 B（现成电脑零硬件投入）一键启停脚本
# 用法：sh start_desktop_cinema.sh [status|start|stop] [--lan-host IP] [--proxy-url URL] [--indexer-url URL]
# _BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W"

set -e

MODE="${1:-status}"
[ $# -gt 0 ] && shift || true
LAN_HOST=""
CUSTOM_PROXY_URL=""
INDEXER_URL=""

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
SKILL_ROOT=$(cd "$SCRIPT_DIR/.." && pwd)
ENGINE_ROOT="$SKILL_ROOT/engine"
DATA_DIR="$SKILL_ROOT/runtime"
COMPOSE_FILE="$ENGINE_ROOT/deploy/docker-compose.desktop.yml"
ENV_FILE="$DATA_DIR/.env"
PID_FILE="$DATA_DIR/engine.pid"

while [ $# -gt 0 ]; do
  case "$1" in
    --lan-host) LAN_HOST="$2"; shift 2 ;;
    --proxy-url) CUSTOM_PROXY_URL="$2"; shift 2 ;;
    --indexer-url) INDEXER_URL="$2"; shift 2 ;;
    --data-dir) DATA_DIR="$2"; ENV_FILE="$DATA_DIR/.env"; PID_FILE="$DATA_DIR/engine.pid"; shift 2 ;;
    *) echo "未知参数: $1"; exit 1 ;;
  esac
done

detect_ip() {
  if command -v ipconfig >/dev/null 2>&1; then
    ip=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "")
    [ -n "$ip" ] && { echo "$ip"; return 0; }
  fi
  if command -v ip >/dev/null 2>&1; then
    ip=$(ip -4 addr show scope global 2>/dev/null | awk '/inet / && !/docker|veth|br-|tun|tap/ {print $2}' | cut -d/ -f1 | head -n 1)
    [ -n "$ip" ] && { echo "$ip"; return 0; }
  fi
  echo "127.0.0.1"
}

[ -n "$LAN_HOST" ] || LAN_HOST=$(detect_ip)

case "$MODE" in
  status)
    echo "LAN_HOST=$LAN_HOST"
    echo "DATA_DIR=$DATA_DIR"
    curl -sf --max-time 2 http://127.0.0.1:8686/api/status >/dev/null 2>&1 && echo "ENGINE_8686_ONLINE=true" || echo "ENGINE_8686_ONLINE=false"
    curl -sf --max-time 2 http://127.0.0.1:8096/System/Info/Public >/dev/null 2>&1 && echo "JELLYFIN_8096_ONLINE=true" || echo "JELLYFIN_8096_ONLINE=false"
    ;;
  stop)
    if [ -f "$PID_FILE" ]; then
      kill "$(cat "$PID_FILE")" 2>/dev/null || true
      rm -f "$PID_FILE"
    fi
    [ -f "$ENV_FILE" ] && docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" down
    echo "已停止桌面版云影院（数据保留在 $DATA_DIR）。"
    ;;
  start)
    mkdir -p "$DATA_DIR/data" "$DATA_DIR/media/movies" "$DATA_DIR/media/tv" "$DATA_DIR/media/anime" \
      "$DATA_DIR/jellyfin/config" "$DATA_DIR/jellyfin/cache" "$DATA_DIR/jellyfin/bin" "$DATA_DIR/logs"
    cp -f "$ENGINE_ROOT/deploy/jellyfin-ffmpeg-wrapper.sh" "$DATA_DIR/jellyfin/bin/ffmpeg"
    cp -f "$ENGINE_ROOT/deploy/jellyfin-ffprobe-wrapper.sh" "$DATA_DIR/jellyfin/bin/ffprobe"
    chmod +x "$DATA_DIR/jellyfin/bin/ffmpeg" "$DATA_DIR/jellyfin/bin/ffprobe"
    printf 'TV_CINEMA_DATA_ROOT=%s\nTV_CINEMA_LAN_HOST=%s\nTV_CINEMA_CUSTOM_PROXY_URL=%s\nTV_CINEMA_INDEXER_URL=%s\n' "$DATA_DIR" "$LAN_HOST" "$CUSTOM_PROXY_URL" "$INDEXER_URL" > "$ENV_FILE"
    docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" up -d
    if [ -f "$PID_FILE" ]; then kill "$(cat "$PID_FILE")" 2>/dev/null || true; fi
    TV_CINEMA_DATA_DIR="$DATA_DIR/data" \
    TV_CINEMA_MEDIA_DIR="$DATA_DIR/media" \
    TV_CINEMA_APK_DIR="$ENGINE_ROOT/apk" \
    TV_CINEMA_PORT=8686 \
    TV_CINEMA_LAN_HOST="$LAN_HOST" \
    TV_CINEMA_JELLYFIN_URL="http://${LAN_HOST}:8096" \
    TV_CINEMA_INDEXER_URL="$INDEXER_URL" \
    nohup node "$ENGINE_ROOT/server.mjs" > "$DATA_DIR/logs/engine-out.log" 2> "$DATA_DIR/logs/engine-err.log" &
    echo $! > "$PID_FILE"
    sleep 2
    echo "启动完成！控制中心: http://${LAN_HOST}:8686  |  Jellyfin: http://${LAN_HOST}:8096"
    ;;
  *)
    echo "用法: sh start_desktop_cinema.sh [status|start|stop] [--lan-host IP] [--proxy-url URL] [--indexer-url URL]"
    exit 1
    ;;
esac
