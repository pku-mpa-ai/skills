# Phase 0 & Phase 1：前置摸底与硬件红绿灯体检

> 本阶段目标：在动任何代码或容器之前，先花 2 分钟摸清**个人网盘情况、电视播放端、宿主机硬件档次**，绝不盲装把小软路由搞爆。

## 1. 为什么不用买几千块 NAS 硬盘？
传统方案需要买多盘位 NAS + 几块大容量机械硬盘（起步 4000～6500 元）；本方案只在本机存放几 KB 的 `.strm` 轻量索引文件，播放个人网盘里合法存的视频时**按需临时缓冲（默认最多保留 8 个文件 / 20 GB，播完自动按最久未看清理）**，做到零本地硬盘压力。

## 2. 三个必摸清的问题

### ① 个人网盘情况
- 支持 **夸克网盘** 与 **百度网盘**（单盘或双盘均可）；
- 免费账号也可以完整搭好海报墙并播放低码率个人视频，但播放 4K 高码率视频（如家庭 4K 录像、HDR 纪录片）建议根据网盘官方带宽政策选用合适等级。

### ② 电视 / 播放端档次
- **4K HDR 安卓智能电视**（TCL / 小米 / 海信 / 雷鸟 / 索尼等）：直接用随一体化 ZIP 内置的官方开源免费 **`Jellyfin Android TV v0.20.3`** 硬解直出；
- **Apple TV**：在 App Store 下载免费 `Swiftfin`（或 Infuse / VidHub）；
- **电脑端**：安装官方免费 `Jellyfin Media Player`（调用显卡硬解，不要用浏览器网页硬播 4K 杜比视界）。

### ③ 宿主机红绿灯分流表

| 探测结果 (`VERDICT`) | 硬件条件 | 推荐轨道 |
| :--- | :--- | :--- |
| **`GREEN_ROUTER`** | 内存 ≥ `3.5GB` + Docker 运行中 + 可用数据盘 ≥ `4GB` | **轨道 A（24h 常驻软路由 / NAS / Linux 小主机）** |
| **`YELLOW_LOW_RAM`** | 内存 `1.8GB ~ 3.5GB` | 不建议硬塞多服务；优先走 **轨道 B（现成 Windows / Mac 电脑）** |
| **`RED_USE_DESKTOP`** | 内存 `< 1.8GB`、无 Docker 或空间不足 | **轨道 B（现成 Windows / Mac 电脑，零硬件投入）** |

> 提示：关于封面海报刮削网络，本包默认纯直连运行；如果国内普通宽带直连官方影视元数据站点（TMDB）偶尔偏慢，可在 `.env` 中按自身网络环境自行配置相关环境变量，详见 `03-jellyfin-and-media-library.md`。

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W -->
