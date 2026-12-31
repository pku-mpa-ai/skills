# Windows 单机切旁路由测试 / 防本机旧 VPN 冲突体检 / 一键秒恢复脚本（兼容 Windows PowerShell 5.1）
param(
    [ValidateSet('status', 'test', 'restore')]
    [string]$Mode = 'status',

    [string]$RouterIp = '',

    [string]$InterfaceAlias = ''
)

$script:_BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtY2FtcHVzLXZwbi1yb3V0ZXJ8bGljZW5zZT3lvIDmupDliIbkuqvvvIzmrKLov47lrabkuaDkuqTmtYHvvIzkuKXnpoHmnKrnu4/mjojmnYPllYbnlKjmiJbkuozmrKHlgJLljZY='
$ErrorActionPreference = 'Stop'

function Test-IsAdmin {
    $currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    return $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Test-ValidIPv4 {
    param([string]$Ip)
    if ([string]::IsNullOrWhiteSpace($Ip)) { return $false }
    $parsed = $null
    if (-not [System.Net.IPAddress]::TryParse($Ip, [ref]$parsed)) { return $false }
    return ($parsed.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork)
}

function Get-TargetAdapter {
    param([string]$Alias)
    if (-not [string]::IsNullOrWhiteSpace($Alias)) {
        $nic = Get-NetAdapter -Name $Alias -ErrorAction SilentlyContinue
        if (-not $nic) {
            throw "未找到名为 '$Alias' 的网卡，请先运行 -Mode status 查看可用网卡名。"
        }
        return $nic
    }

    $defaultRoute = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Sort-Object -Property RouteMetric, InterfaceMetric |
        Select-Object -First 1

    if ($defaultRoute) {
        $nic = Get-NetAdapter -InterfaceIndex $defaultRoute.ifIndex -ErrorAction SilentlyContinue
        if ($nic) { return $nic }
    }

    $upNic = Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' } | Select-Object -First 1
    if ($upNic) { return $upNic }

    throw "未检测到任何已联网的可用网卡，请用 -InterfaceAlias 手动指定网卡名称。"
}

function Show-VpnConflictCheck {
    Write-Host ""
    Write-Host "=== 防冲突体检（测试旁路由前必看） ===" -ForegroundColor Cyan
    $regPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    $proxyEnable = (Get-ItemProperty -Path $regPath -Name ProxyEnable -ErrorAction SilentlyContinue).ProxyEnable
    $proxyServer = (Get-ItemProperty -Path $regPath -Name ProxyServer -ErrorAction SilentlyContinue).ProxyServer
    $autoConfig  = (Get-ItemProperty -Path $regPath -Name AutoConfigURL -ErrorAction SilentlyContinue).AutoConfigURL

    $hasRisk = $false
    if ($proxyEnable -eq 1) {
        Write-Host "[警告] Windows 系统网络接管设置当前处于【开启】状态：$proxyServer" -ForegroundColor Yellow
        $hasRisk = $true
    } else {
        Write-Host "[正常] Windows 系统网络接管设置已关闭。" -ForegroundColor Green
    }

    if (-not [string]::IsNullOrWhiteSpace($autoConfig)) {
        Write-Host "[警告] 检测到系统 PAC 自动配置脚本：$autoConfig" -ForegroundColor Yellow
        $hasRisk = $true
    }

    foreach ($envName in @('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy')) {
        $val = [Environment]::GetEnvironmentVariable($envName, 'Process')
        if ([string]::IsNullOrWhiteSpace($val)) {
            $val = [Environment]::GetEnvironmentVariable($envName, 'User')
        }
        if (-not [string]::IsNullOrWhiteSpace($val)) {
            Write-Host "[警告] 检测到环境变量 $envName = $val" -ForegroundColor Yellow
            $hasRisk = $true
        }
    }

    $vpnAdapters = Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object {
        $_.Status -eq 'Up' -and ($_.Name -match 'VPN|TAP|TUN|WireGuard|OpenConnect|EasyConnect' -or $_.InterfaceDescription -match 'VPN|TAP|TUN|WireGuard|OpenConnect|EasyConnect')
    }
    if ($vpnAdapters) {
        $names = ($vpnAdapters | Select-Object -ExpandProperty Name) -join ', '
        Write-Host "[警告] 检测到本机存在正在连接的虚拟网卡/单机 VPN：$names" -ForegroundColor Yellow
        $hasRisk = $true
    }

    if ($hasRisk) {
        Write-Host "[提醒] 测试软路由前，请先退出本机原有的单机 VPN 客户端，否则会导致冲突或误以为软路由已接通！" -ForegroundColor Red
    } else {
        Write-Host "[正常] 未检测到残留单机 VPN 或冲突网络设置。" -ForegroundColor Green
    }
}

$adapter = Get-TargetAdapter -Alias $InterfaceAlias
$ifIndex = $adapter.ifIndex
$ipConfig = Get-NetIPConfiguration -InterfaceIndex $ifIndex
$ipv4Obj  = $ipConfig.IPv4Address | Select-Object -First 1
$gwObj    = $ipConfig.IPv4DefaultGateway | Select-Object -First 1
$dnsList  = ($ipConfig.DNSServer | Where-Object { $_.AddressFamily -eq 2 }).ServerAddresses -join ', '

if ($Mode -eq 'status') {
    Write-Host "=== 当前活动网络状态 ===" -ForegroundColor Cyan
    Write-Host "活动网卡名称 : $($adapter.Name)"
    Write-Host "网卡描述     : $($adapter.InterfaceDescription)"
    Write-Host "当前 IPv4    : $(if ($ipv4Obj) { "$($ipv4Obj.IPAddress)/$($ipv4Obj.PrefixLength)" } else { '无' })"
    Write-Host "当前默认网关 : $(if ($gwObj) { $gwObj.NextHop } else { '无' })"
    Write-Host "当前 DNS     : $(if ($dnsList) { $dnsList } else { '自动/无' })"
    Show-VpnConflictCheck
    exit 0
}

if (-not (Test-IsAdmin)) {
    Write-Host "[提示] 切换或恢复网卡设置需要管理员权限！" -ForegroundColor Red
    Write-Host "请右键点击 PowerShell 选择「以管理员身份运行」，再重新执行本命令。" -ForegroundColor Yellow
    exit 1
}

if ($Mode -eq 'test') {
    if (-not (Test-ValidIPv4 -Ip $RouterIp)) {
        Write-Host "[错误] 请使用 -RouterIp 传入合法的软路由 IPv4 地址（例如 -RouterIp 192.168.1.2）。" -ForegroundColor Red
        exit 1
    }
    if (-not $ipv4Obj) {
        Write-Host "[错误] 当前网卡 '$($adapter.Name)' 没有有效的 IPv4 地址，无法安全切换。" -ForegroundColor Red
        exit 1
    }

    $currentIp = $ipv4Obj.IPAddress
    $prefixLen = $ipv4Obj.PrefixLength

    if ($currentIp -eq $RouterIp) {
        Write-Host "[拦截] 本机当前 IP ($currentIp) 与软路由 IP ($RouterIp) 相同，会产生 IP 冲突，已中止修改！" -ForegroundColor Red
        exit 1
    }

    $currParts = $currentIp.Split('.')
    $rtrParts  = $RouterIp.Split('.')
    if (($prefixLen -ge 24) -and (($currParts[0] -ne $rtrParts[0]) -or ($currParts[1] -ne $rtrParts[1]) -or ($currParts[2] -ne $rtrParts[2]))) {
        Write-Host "[拦截] 本机 IP ($currentIp/$prefixLen) 与软路由 IP ($RouterIp) 不在同一个网段！" -ForegroundColor Red
        Write-Host "强行切换会导致本机断网失联。请先确认软路由已改到与主路由相同网段。" -ForegroundColor Yellow
        exit 1
    }

    Write-Host "正在将网卡 [$($adapter.Name)] 切换至软路由测试..." -ForegroundColor Cyan
    Write-Host "  保留本机 IP : $currentIp/$prefixLen"
    Write-Host "  新默认网关  : $RouterIp"
    Write-Host "  新首选 DNS  : $RouterIp"

    $existingRoutes = Get-NetRoute -InterfaceIndex $ifIndex -DestinationPrefix '0.0.0.0/0' -AddressFamily IPv4 -ErrorAction SilentlyContinue
    if ($existingRoutes) {
        $existingRoutes | Remove-NetRoute -Confirm:$false -ErrorAction SilentlyContinue
    }

    $existingIps = Get-NetIPAddress -InterfaceIndex $ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue
    if ($existingIps) {
        $existingIps | Remove-NetIPAddress -Confirm:$false -ErrorAction SilentlyContinue
    }

    New-NetIPAddress -InterfaceIndex $ifIndex -IPAddress $currentIp -PrefixLength $prefixLen -DefaultGateway $RouterIp | Out-Null
    Set-DnsClientServerAddress -InterfaceIndex $ifIndex -ServerAddresses $RouterIp
    Clear-DnsClientCache

    Write-Host ""
    Write-Host "[完成] 已将本机单机切换至软路由 $RouterIp！" -ForegroundColor Green
    Show-VpnConflictCheck
    Write-Host ""
    Write-Host "下一步验收：打开常规国内网站（看是否本地宽带直连）+ 打开校内门户/文献库（看是否走通校园 VPN）。"
    Write-Host "随时想恢复直连主路由，执行：powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Mode restore" -ForegroundColor Cyan
    exit 0
}

if ($Mode -eq 'restore') {
    Write-Host "正在将网卡 [$($adapter.Name)] 恢复为自动获取（DHCP，直连原主路由）..." -ForegroundColor Cyan

    $existingRoutes = Get-NetRoute -InterfaceIndex $ifIndex -DestinationPrefix '0.0.0.0/0' -AddressFamily IPv4 -ErrorAction SilentlyContinue
    if ($existingRoutes) {
        $existingRoutes | Remove-NetRoute -Confirm:$false -ErrorAction SilentlyContinue
    }

    Set-NetIPInterface -InterfaceIndex $ifIndex -AddressFamily IPv4 -Dhcp Enabled
    Set-DnsClientServerAddress -InterfaceIndex $ifIndex -ResetServerAddresses
    Clear-DnsClientCache
    ipconfig /renew | Out-Null

    Write-Host "[完成] 已恢复为 DHCP 自动获取！如仍未刷新，稍等 3～5 秒或重新插拔/重连一次 Wi-Fi 即可。" -ForegroundColor Green
    exit 0
}
