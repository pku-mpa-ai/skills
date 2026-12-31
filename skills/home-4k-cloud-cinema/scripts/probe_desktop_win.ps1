# Windows 桌面轨道（轨道 B）只读环境体检脚本
# 纯只读：不修改防火墙、不安装软件、不读取密码或网盘凭证。
$script:_BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W'

Write-Host "=== TV_CINEMA_DESKTOP_WIN_PROBE ===" -ForegroundColor Cyan

# 1. 局域网 IPv4（优先物理/无线网卡，跳过虚拟网卡）
$virtualRe = 'Docker|vEthernet|WSL|VMware|VirtualBox|Loopback|TAP|TUN|Tailscale|ZeroTier|Bluetooth'
$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object {
    $_.IPAddress -notlike '127.*' -and
    $_.IPAddress -notlike '169.254.*' -and
    $_.InterfaceAlias -notmatch $virtualRe
  } |
  Select-Object -ExpandProperty IPAddress
$lanIp = ($ips | Where-Object { $_ -like '192.168.*' } | Select-Object -First 1)
if (-not $lanIp) { $lanIp = ($ips | Select-Object -First 1) }
if (-not $lanIp) { $lanIp = "127.0.0.1" }
Write-Output ("LAN_IP=" + $lanIp)
Write-Output ("ALL_IPS=" + (($ips -join ",") -replace '^$', 'none'))

# 2. 内存与磁盘空间
$osInfo = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
if ($osInfo) {
  $ramTotalGB = [math]::Round($osInfo.TotalVisibleMemorySize / 1MB, 1)
  $ramFreeGB  = [math]::Round($osInfo.FreePhysicalMemory / 1MB, 1)
} else {
  $ramTotalGB = 0; $ramFreeGB = 0
}
Write-Output ("RAM_TOTAL_GB=" + $ramTotalGB)
Write-Output ("RAM_FREE_GB=" + $ramFreeGB)

$drives = Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue |
  Where-Object { $_.Free -ne $null -and $_.Free -gt 0 } |
  ForEach-Object { "$($_.Name):$([math]::Round($_.Free / 1GB, 1))GB" }
Write-Output ("DISK_FREE=" + (($drives -join ",") -replace '^$', 'unknown'))

# 3. Node.js 状态
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd) {
  $nodeVer = (& node -v 2>$null).Trim()
  $nodeMajor = 0
  if ($nodeVer -match '^v(\d+)') { $nodeMajor = [int]$Matches[1] }
  Write-Output ("NODE_VERSION=" + $nodeVer)
  Write-Output ("NODE_MAJOR=" + $nodeMajor)
} else {
  Write-Output "NODE_VERSION=none"
  Write-Output "NODE_MAJOR=0"
}

# 4. Docker Desktop 状态
$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
$dockerRunning = $false
$composeOk = $false
if ($dockerCmd) {
  & docker info *> $null
  if ($LASTEXITCODE -eq 0) { $dockerRunning = $true }
  & docker compose version *> $null
  if ($LASTEXITCODE -eq 0) { $composeOk = $true }
}
Write-Output ("HAS_DOCKER=" + [bool]$dockerCmd)
Write-Output ("DOCKER_RUNNING=" + $dockerRunning)
Write-Output ("DOCKER_COMPOSE_OK=" + $composeOk)

# 5. 目标端口占用检查
$listening = @()
try {
  $listening = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty LocalPort -Unique
} catch {
  $listening = @()
}

$conflicts = @(8096, 8686) |
  Where-Object { $listening -contains $_ }
Write-Output ("PORT_CONFLICTS=" + (($conflicts -join ",") -replace '^$', 'none'))

# 6. Windows 防火墙入站放行检查
$fw8096 = $false
$fw8686 = $false
try {
  $rules = Get-NetFirewallRule -Direction Inbound -Enabled True -Action Allow -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -match 'TV-Cinema|Jellyfin|8096|8686' }
  foreach ($r in $rules) {
    $pf = $r | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue
    if ($pf.LocalPort -contains '8096' -or $r.DisplayName -match '8096') { $fw8096 = $true }
    if ($pf.LocalPort -contains '8686' -or $r.DisplayName -match '8686') { $fw8686 = $true }
  }
} catch {
  # 非管理员权限或服务关闭时忽略
}
Write-Output ("FIREWALL_ALLOW_8096=" + $fw8096)
Write-Output ("FIREWALL_ALLOW_8686=" + $fw8686)

# 7. 结论
if ($dockerRunning -and $nodeCmd -and $ramTotalGB -ge 7.5) {
  Write-Output "VERDICT=READY_DESKTOP"
  Write-Output "VERDICT_REASON=Docker Desktop 与 Node.js 均已就绪，可直接运行 start_desktop_cinema.ps1 -Mode start。"
} else {
  Write-Output "VERDICT=NEED_PREREQ"
  $missing = @()
  if (-not $dockerRunning) { $missing += "启动/安装 Docker Desktop" }
  if (-not $nodeCmd) { $missing += "安装 Node.js 20 LTS" }
  if ($ramTotalGB -lt 7.5) { $missing += "本机内存偏小(<8GB)，建议关闭多余后台" }
  Write-Output ("VERDICT_REASON=待补齐前置条件：" + ($missing -join "；"))
}
Write-Host "=== END_PROBE ===" -ForegroundColor Cyan
