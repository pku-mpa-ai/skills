# Phase 2B（轨道 B）：Windows / Mac 现成电脑零硬件投入部署

> 适用条件：没有 4GB+ 软路由/NAS，或只想先在自己现成电脑上体验效果。零额外硬件花费，看片时电脑开着即可。

## 1. 前置检查（仅需 2 个免费软件）
1. **Docker Desktop**（已启动运行）
2. **Node.js 18+ / 20 LTS**

Windows 下可先运行只读体检：
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\probe_desktop_win.ps1
```

## 2. 一键启动

### Windows
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start_desktop_cinema.ps1 -Mode start
```
为了让家里同一 Wi-Fi 下的电视能访问到电脑，请**右键以管理员身份打开 PowerShell** 放行一次局域网端口（`8096` 与 `8686`，仅限专用/域网络）：
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start_desktop_cinema.ps1 -Mode firewall
```

### macOS / Linux
```sh
sh ./scripts/start_desktop_cinema.sh start
```

## 3. 一键停止与干净卸载
```powershell
# Windows 停止（保留个人媒体索引和配置）
powershell -ExecutionPolicy Bypass -File .\scripts\start_desktop_cinema.ps1 -Mode stop
```
```sh
# macOS / Linux 停止
sh ./scripts/start_desktop_cinema.sh stop
```
彻底卸载只需停机后删除 `runtime/` 文件夹即可，不污染系统。

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W -->
