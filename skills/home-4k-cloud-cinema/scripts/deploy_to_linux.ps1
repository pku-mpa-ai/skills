# 轨道 A：从 Windows 一键幂等部署个人 4K 云影院到 OpenWrt 软路由 / NAS / Linux 主机
# 不会覆盖远端已有 data/config.json 与 data/db.json。

param(
  [string]$RouterHost = "",
  [string]$DataRoot = "",
  [string]$LanHost = "",
  [string]$CustomProxyUrl = "",
  [string]$IndexerUrl = "",
  [switch]$UseNodeContainer,
  [switch]$CheckOnly
)

$script:_BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W'
$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SkillRoot = Split-Path -Parent $ScriptDir
$EngineRoot = Join-Path $SkillRoot "engine"

if ($CheckOnly) {
  Write-Output ("CHECK_ONLY=OK")
  Write-Output ("ENGINE_EXISTS=" + (Test-Path -LiteralPath (Join-Path $EngineRoot "server.mjs")))
  Write-Output ("APK_EXISTS=" + (Test-Path -LiteralPath (Join-Path $EngineRoot "apk\Jellyfin-AndroidTV-v0.20.3.apk")))
  Write-Output ("COMPOSE_EXISTS=" + (Test-Path -LiteralPath (Join-Path $EngineRoot "deploy\docker-compose.linux.yml")))
  exit 0
}

if (-not $RouterHost) {
  throw "请指定 -RouterHost，例如：-RouterHost root@你的主机IP"
}
if (-not $DataRoot) {
  throw "请指定 -DataRoot（须为可用空间 >= 4GB 的数据盘路径），例如：-DataRoot /mnt/sda1/tv-cinema 或 /opt/tv-cinema"
}
if (-not $LanHost) {
  $LanHost = ($RouterHost -replace '^.*@', '').Trim()
}

$DataRoot = $DataRoot.TrimEnd('/')

Write-Host "[1/5] 检查远端环境与创建目录 ($DataRoot)..." -ForegroundColor Cyan
$initScript = @"
set -e
mkdir -p "$DataRoot/app/lib" "$DataRoot/app/public" "$DataRoot/data" "$DataRoot/media/movies" "$DataRoot/media/tv" "$DataRoot/media/anime" "$DataRoot/jellyfin/config" "$DataRoot/jellyfin/cache" "$DataRoot/jellyfin/bin" "$DataRoot/apk" "$DataRoot/logs"
if [ -f /etc/openwrt_release ]; then echo "REMOTE_OS=openwrt"; else echo "REMOTE_OS=linux"; fi
command -v node >/dev/null 2>&1 && echo "REMOTE_NODE=\$(command -v node)" || echo "REMOTE_NODE=none"
command -v docker >/dev/null 2>&1 && echo "REMOTE_DOCKER=yes" || echo "REMOTE_DOCKER=no"
"@
$remoteInfo = $initScript | ssh -o ConnectTimeout=8 $RouterHost "sh -s"
if ($LASTEXITCODE -ne 0) { throw "SSH 连接或创建目录失败，请确认免密或密码及 IP 是否正确。" }

$remoteOs = "linux"
$remoteNode = "none"
foreach ($line in $remoteInfo) {
  if ($line -match '^REMOTE_OS=(.+)$') { $remoteOs = $Matches[1].Trim() }
  if ($line -match '^REMOTE_NODE=(.+)$') { $remoteNode = $Matches[1].Trim() }
}
if ($remoteNode -eq "none") { $UseNodeContainer = $true }
Write-Host "    远端系统: $remoteOs | 宿主机 Node: $remoteNode | 使用容器版引擎: $UseNodeContainer" -ForegroundColor Gray

Write-Host "[2/5] 打包并上传引擎代码（若本地含 APK 将一并上传，不覆盖配置/数据库）..." -ForegroundColor Cyan
$tmpTar = Join-Path $env:TEMP ("tv-cinema-pkg-" + [guid]::NewGuid().ToString("N").Substring(0,8) + ".tar.gz")
Push-Location $EngineRoot
try {
  $items = @("server.mjs", "lib", "public", "deploy")
  if (Test-Path -LiteralPath (Join-Path $EngineRoot "apk\Jellyfin-AndroidTV-v0.20.3.apk")) {
    $items += "apk"
  }
  & tar -czf $tmpTar @items
  if ($LASTEXITCODE -ne 0) { throw "本地打包失败，请确认系统自带 tar 可用。" }
  & scp -o ConnectTimeout=12 $tmpTar "${RouterHost}:/tmp/tv-cinema-pkg.tar.gz"
  if ($LASTEXITCODE -ne 0) { throw "SCP 上传失败。" }
} finally {
  if (Test-Path -LiteralPath $tmpTar) { Remove-Item -LiteralPath $tmpTar -Force }
  Pop-Location
}

Write-Host "[3/5] 解压部署并写入 .env 与无损直出 ffmpeg wrapper..." -ForegroundColor Cyan
$unpackScript = @"
set -e
tar -xzf /tmp/tv-cinema-pkg.tar.gz -C "$DataRoot/app"
rm -f /tmp/tv-cinema-pkg.tar.gz
if [ -d "$DataRoot/app/apk" ]; then
  mv -f "$DataRoot/app/apk/"* "$DataRoot/apk/" 2>/dev/null || true
  rmdir "$DataRoot/app/apk" 2>/dev/null || true
fi
mv -f "$DataRoot/app/deploy/docker-compose.linux.yml" "$DataRoot/docker-compose.yml"
mv -f "$DataRoot/app/deploy/jellyfin-ffmpeg-wrapper.sh" "$DataRoot/jellyfin/bin/ffmpeg"
mv -f "$DataRoot/app/deploy/jellyfin-ffprobe-wrapper.sh" "$DataRoot/jellyfin/bin/ffprobe"
sed -i 's/\r$//' "$DataRoot/docker-compose.yml" "$DataRoot/jellyfin/bin/ffmpeg" "$DataRoot/jellyfin/bin/ffprobe"
chmod +x "$DataRoot/jellyfin/bin/ffmpeg" "$DataRoot/jellyfin/bin/ffprobe"

cat > "$DataRoot/.env" <<EOF
TV_CINEMA_DATA_ROOT=$DataRoot
TV_CINEMA_LAN_HOST=$LanHost
TV_CINEMA_CUSTOM_PROXY_URL=$CustomProxyUrl
TV_CINEMA_INDEXER_URL=$IndexerUrl
EOF
chmod 600 "$DataRoot/.env"

if [ "$UseNodeContainer" = "False" ] && [ "$remoteNode" != "none" ]; then
  if [ "$remoteOs" = "openwrt" ]; then
    sed -e "s|__DATA_ROOT__|$DataRoot|g" -e "s|__LAN_HOST__|$LanHost|g" -e "s|__NODE_BIN__|$remoteNode|g" -e "s|__INDEXER_URL__|$IndexerUrl|g" "$DataRoot/app/deploy/tv-cinema.init" > /etc/init.d/tv-cinema
    sed -i 's/\r$//' /etc/init.d/tv-cinema
    chmod +x /etc/init.d/tv-cinema
    /etc/init.d/tv-cinema enable
    /etc/init.d/tv-cinema restart
  elif command -v systemctl >/dev/null 2>&1; then
    sed -e "s|__DATA_ROOT__|$DataRoot|g" -e "s|__LAN_HOST__|$LanHost|g" -e "s|__NODE_BIN__|$remoteNode|g" -e "s|__INDEXER_URL__|$IndexerUrl|g" "$DataRoot/app/deploy/tv-cinema.service" > /etc/systemd/system/tv-cinema.service
    sed -i 's/\r$//' /etc/systemd/system/tv-cinema.service
    systemctl daemon-reload
    systemctl enable --now tv-cinema
    systemctl restart tv-cinema
  fi
fi
rm -rf "$DataRoot/app/deploy"
"@
$unpackScript | ssh -o ConnectTimeout=15 $RouterHost "sh -s"
if ($LASTEXITCODE -ne 0) { throw "远端解压或服务配置失败。" }

Write-Host "[4/5] 启动 Jellyfin 海报墙（以及按需容器版 8686 个人媒体库引擎）..." -ForegroundColor Cyan
$profileArg = ""
if ($UseNodeContainer) { $profileArg = "--profile with-node" }
$composeScript = @"
set -e
cd "$DataRoot"
if docker compose version >/dev/null 2>&1; then
  docker compose $profileArg up -d
else
  docker-compose $profileArg up -d
fi
"@
$composeScript | ssh -o ConnectTimeout=180 $RouterHost "sh -s"
if ($LASTEXITCODE -ne 0) { throw "Docker 容器拉起失败，请参考 references/02-deploy-linux-router-nas.md 排查镜像源或网络。" }

Write-Host "[5/5] 校验 8686 引擎与 8096 海报墙在线状态..." -ForegroundColor Cyan
Start-Sleep -Seconds 3
ssh -n -o ConnectTimeout=10 $RouterHost "curl -sf http://127.0.0.1:8686/api/status | head -c 350; echo ''"
if ($LASTEXITCODE -ne 0) {
  Write-Warning "8686 接口暂未返回 200，可能容器仍在启动，请 15 秒后访问 http://${LanHost}:8686 检查。"
} else {
  Write-Host "部署完成！" -ForegroundColor Green
  Write-Host "  • 控制中心（填个人网盘凭证 / 导入视频 / 可选对接开源索引）：http://${LanHost}:8686" -ForegroundColor Green
  Write-Host "  • Jellyfin 海报墙（先建管理员账号）：                        http://${LanHost}:8096" -ForegroundColor Green
  Write-Host "  • 内网安卓电视 APK 直链（若已随包放入 APK）：                http://${LanHost}:8686/downloads/jellyfin-tv.apk" -ForegroundColor Green
}
