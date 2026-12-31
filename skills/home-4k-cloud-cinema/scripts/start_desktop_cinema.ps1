# Windows 轨道 B（现成电脑零硬件投入）一键启停 / 防火墙放行脚本
# 用法示例：
#   powershell -ExecutionPolicy Bypass -File .\start_desktop_cinema.ps1 -Mode status
#   powershell -ExecutionPolicy Bypass -File .\start_desktop_cinema.ps1 -Mode start
#   powershell -ExecutionPolicy Bypass -File .\start_desktop_cinema.ps1 -Mode firewall   （需管理员）
#   powershell -ExecutionPolicy Bypass -File .\start_desktop_cinema.ps1 -Mode stop

param(
  [ValidateSet("status", "start", "stop", "firewall")]
  [string]$Mode = "status",
  [string]$LanHost = "",
  [string]$CustomProxyUrl = "",
  [string]$IndexerUrl = "",
  [string]$DataDir = ""
)

$script:_BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W'
$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SkillRoot = Split-Path -Parent $ScriptDir
$EngineRoot = Join-Path $SkillRoot "engine"
if (-not $DataDir) { $DataDir = Join-Path $SkillRoot "runtime" }
$ComposeFile = Join-Path $EngineRoot "deploy\docker-compose.desktop.yml"
$EnvFile = Join-Path $DataDir ".env"
$PidFile = Join-Path $DataDir "engine.pid"

function Get-AutoLanIp {
  $virtualRe = 'Docker|vEthernet|WSL|VMware|VirtualBox|Loopback|TAP|TUN|Tailscale|ZeroTier|Bluetooth'
  $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notmatch $virtualRe } |
    Select-Object -ExpandProperty IPAddress
  $ip = ($ips | Where-Object { $_ -like '192.168.*' } | Select-Object -First 1)
  if (-not $ip) { $ip = ($ips | Select-Object -First 1) }
  if (-not $ip) { $ip = "127.0.0.1" }
  return $ip
}

if (-not $LanHost) { $LanHost = Get-AutoLanIp }

if ($Mode -eq "status") {
  Write-Host "=== 桌面版 4K 云影院只读状态检查 ===" -ForegroundColor Cyan
  Write-Output ("LAN_HOST=" + $LanHost)
  Write-Output ("DATA_DIR=" + $DataDir)
  Write-Output ("COMPOSE_EXISTS=" + (Test-Path -LiteralPath $ComposeFile))
  $engineAlive = $false
  try {
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:8686/api/status" -TimeoutSec 2 -ErrorAction Stop
    $engineAlive = [bool]$resp.ok
  } catch {}
  $jfAlive = $false
  try {
    $null = Invoke-WebRequest -Uri "http://127.0.0.1:8096/System/Info/Public" -TimeoutSec 2 -UseBasicParsing -ErrorAction Stop
    $jfAlive = $true
  } catch {}
  Write-Output ("ENGINE_8686_ONLINE=" + $engineAlive)
  Write-Output ("JELLYFIN_8096_ONLINE=" + $jfAlive)
  exit 0
}

if ($Mode -eq "firewall") {
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $isAdmin) {
    throw "放行防火墙需要管理员权限，请右键 PowerShell 选择「以管理员身份运行」后再执行。"
  }
  foreach ($ruleInfo in @(
    @{ Name = "TV-Cinema-Jellyfin-8096"; Port = 8096 },
    @{ Name = "TV-Cinema-Engine-8686"; Port = 8686 }
  )) {
    if (-not (Get-NetFirewallRule -DisplayName $ruleInfo.Name -ErrorAction SilentlyContinue)) {
      New-NetFirewallRule -DisplayName $ruleInfo.Name -Direction Inbound -Action Allow -Protocol TCP -LocalPort $ruleInfo.Port -Profile Private,Domain | Out-Null
    }
    Write-Host "已放行本地局域网入站端口 TCP $($ruleInfo.Port)" -ForegroundColor Green
  }
  exit 0
}

if ($Mode -eq "stop") {
  if (Test-Path -LiteralPath $PidFile) {
    $oldPid = (Get-Content -LiteralPath $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($oldPid -and (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {
      Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue
      Write-Host "已停止 8686 影院引擎 (PID $oldPid)" -ForegroundColor Yellow
    }
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $EnvFile) {
    & docker compose --env-file $EnvFile -f $ComposeFile down
  }
  Write-Host "桌面版云影院已停止（你的媒体索引与网盘配置完整保留在 $DataDir）。" -ForegroundColor Green
  exit 0
}

# Mode = start
Write-Host "[1/4] 准备数据目录与配置 ($DataDir)..." -ForegroundColor Cyan
foreach ($sub in @("data", "media\movies", "media\tv", "media\anime", "jellyfin\config", "jellyfin\cache", "jellyfin\bin", "logs")) {
  New-Item -ItemType Directory -Force -Path (Join-Path $DataDir $sub) | Out-Null
}
foreach ($pair in @(
  @{ Src = "jellyfin-ffmpeg-wrapper.sh"; Dst = "ffmpeg" },
  @{ Src = "jellyfin-ffprobe-wrapper.sh"; Dst = "ffprobe" }
)) {
  $srcPath = Join-Path $EngineRoot ("deploy\" + $pair.Src)
  $dstPath = Join-Path $DataDir ("jellyfin\bin\" + $pair.Dst)
  $raw = [System.IO.File]::ReadAllText($srcPath, [System.Text.Encoding]::UTF8) -replace "`r`n", "`n"
  [System.IO.File]::WriteAllText($dstPath, $raw, (New-Object System.Text.UTF8Encoding($false)))
}

$dockerRoot = ($DataDir -replace '\\', '/')
$envLines = @(
  "TV_CINEMA_DATA_ROOT=$dockerRoot",
  "TV_CINEMA_LAN_HOST=$LanHost",
  "TV_CINEMA_CUSTOM_PROXY_URL=$CustomProxyUrl",
  "TV_CINEMA_INDEXER_URL=$IndexerUrl"
)
[System.IO.File]::WriteAllLines($EnvFile, $envLines, (New-Object System.Text.UTF8Encoding($false)))

Write-Host "[2/4] 启动 Jellyfin 海报墙容器..." -ForegroundColor Cyan
& docker compose --env-file $EnvFile -f $ComposeFile up -d
if ($LASTEXITCODE -ne 0) { throw "Docker 启动失败，请确认 Docker Desktop 正在运行且已联网。" }

Write-Host "[3/4] 后台启动 8686 个人媒体库主引擎..." -ForegroundColor Cyan
$env:TV_CINEMA_DATA_DIR = Join-Path $DataDir "data"
$env:TV_CINEMA_MEDIA_DIR = Join-Path $DataDir "media"
$env:TV_CINEMA_APK_DIR = Join-Path $EngineRoot "apk"
$env:TV_CINEMA_PORT = "8686"
$env:TV_CINEMA_LAN_HOST = $LanHost
$env:TV_CINEMA_JELLYFIN_URL = "http://${LanHost}:8096"
$env:TV_CINEMA_INDEXER_URL = $IndexerUrl

if (Test-Path -LiteralPath $PidFile) {
  $oldPid = (Get-Content -LiteralPath $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
  if ($oldPid -and (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {
    Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue
  }
}

$stdoutLog = Join-Path $DataDir "logs\engine-out.log"
$stderrLog = Join-Path $DataDir "logs\engine-err.log"
$nodeExe = (Get-Command node -ErrorAction Stop).Source
$proc = Start-Process -FilePath $nodeExe -ArgumentList @((Join-Path $EngineRoot "server.mjs")) -WindowStyle Hidden -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog -PassThru
[System.IO.File]::WriteAllText($PidFile, [string]$proc.Id, (New-Object System.Text.UTF8Encoding($false)))

Write-Host "[4/4] 验活本地服务..." -ForegroundColor Cyan
Start-Sleep -Seconds 3
try {
  $st = Invoke-RestMethod -Uri "http://127.0.0.1:8686/api/status" -TimeoutSec 5
  if ($st.ok) {
    Write-Host "启动成功！" -ForegroundColor Green
    Write-Host "  • 控制中心（填个人网盘凭证 / 导入视频 / 可选对接开源索引）：http://${LanHost}:8686" -ForegroundColor Green
    Write-Host "  • Jellyfin 海报墙：                                         http://${LanHost}:8096" -ForegroundColor Green
    Write-Host "  • 提示：若电视连不上，请管理员运行一次 -Mode firewall 放行 8096/8686！" -ForegroundColor Yellow
  }
} catch {
  Write-Warning "引擎仍在启动或发生异常，请查看日志：$stderrLog"
}
