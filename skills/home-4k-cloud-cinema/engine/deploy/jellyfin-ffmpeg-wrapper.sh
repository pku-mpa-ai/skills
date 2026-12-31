#!/bin/sh
# _BUILD_SIG="UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W"
# Jellyfin 无损直出 ffmpeg 安全包装脚本（兼容 ARM64 与 x86_64）
# 避免对未探测 .strm 默认调用 `-f hls`（不带 -c:v）时误触发硬编/软转码崩溃
# 同时把 200M/1G 的超大探测缓冲收紧至 10M/20M 加速起播。

REAL_FFMPEG="/usr/lib/jellyfin-ffmpeg/ffmpeg"

has_hls=0
has_vcodec=0
prev=""
for arg in "$@"; do
  if [ "$prev" = "-f" ] && [ "$arg" = "hls" ]; then
    has_hls=1
  fi
  case "$arg" in
    -c:v|-c:v:*|-codec:v|-codec:v:*|-vcodec|-vf|-filter_complex)
      has_vcodec=1
      ;;
  esac
  prev="$arg"
done

count=$#
i=0
prev=""
while [ "$i" -lt "$count" ]; do
  cur="$1"
  shift
  i=$((i + 1))

  if [ "$prev" = "-analyzeduration" ] && [ "$cur" = "200M" ]; then
    set -- "$@" "10M"
    prev="$cur"
    continue
  fi
  if [ "$prev" = "-probesize" ] && [ "$cur" = "1G" ]; then
    set -- "$@" "20M"
    prev="$cur"
    continue
  fi
  if [ "$has_hls" = "1" ] && [ "$has_vcodec" = "0" ] && [ "$cur" = "-f" ] && [ "$i" -lt "$count" ] && [ "$1" = "hls" ]; then
    set -- "$@" "-map" "0:v:0" "-map" "0:a:0?" "-c:v" "copy" "-c:a" "copy" "$cur"
    prev="$cur"
    continue
  fi
  set -- "$@" "$cur"
  prev="$cur"
done

exec "$REAL_FFMPEG" "$@"
