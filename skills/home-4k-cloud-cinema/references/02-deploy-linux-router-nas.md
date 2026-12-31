# Phase 2A（轨道 A）：软路由 / NAS / Linux 24h 常驻部署

> 适用条件：`probe_cinema_host.sh` 输出 `VERDICT=GREEN_ROUTER`（内存 ≥ 3.5GB + Docker 运行中 + 可用数据盘 ≥ 4GB）。

## 1. Windows 电脑一键推送部署
在解压后的 `home-4k-cloud-cinema/scripts/` 目录打开 PowerShell 执行：
```powershell
powershell -ExecutionPolicy Bypass -File .\deploy_to_linux.ps1 `
  -RouterHost root@<你的主机IP> `
  -DataRoot <可用空间大于4GB的数据盘路径，例如 /mnt/sda1/tv-cinema 或 /opt/tv-cinema>
```
- 脚本会自动检测远端系统（OpenWrt procd / Linux systemd），**不会覆盖已有 `data/config.json` 与 `data/db.json`**；
- 如果宿主机未安装 Node.js ≥ 18，脚本会自动启用 `--profile with-node` 启动容器版 `8686` 引擎；
- 如需自定义环境变量（可选，默认纯直连留空），可附加 `-CustomProxyUrl <地址>` 或 `-IndexerUrl <自建开源索引插件HTTP地址>`。

## 2. macOS / Linux 本机部署或推送部署
```sh
# 本机 Linux / NAS 直装
sh ./scripts/deploy_local_linux.sh --mode local --data-root /opt/tv-cinema --lan-host <本机局域网IP>

# 从 Mac / Linux 推送到远端主机
sh ./scripts/deploy_local_linux.sh --mode ssh --host root@<主机IP> --data-root /mnt/sda1/tv-cinema
```

## 3. 验收门槛
部署完成后等约 15 秒，确认：
1. `docker ps` 中 `tv-cinema-jellyfin` 状态为 `Up`；
2. 浏览器能打开控制中心 `http://<主机IP>:8686`；
3. 浏览器能打开 Jellyfin 海报墙 `http://<主机IP>:8096`。

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W -->
