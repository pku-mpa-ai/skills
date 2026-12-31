---
name: home-4k-cloud-cinema
description: >-
  当用户希望在自己家里从零搭建一套「完全独立自建、0 硬盘占用、电影/电视剧/动漫三库分家、全自动中文类型与细分标签、电视端硬解直出 4K」的个人 4K 云影院 / 家庭媒体库（Jellyfin + 零依赖 Node.js 管理引擎）时使用。支持双轨硬件自动分流：先体检软路由/NAS，够格（>=4GB 内存 + Docker + >=4GB 存储）就 24 小时常驻部署；不够格或无软路由则无缝切换到现成 Windows/Mac 电脑零硬件投入部署。仅管理用户个人合法自有及无版权/公共领域视频，不内置任何影视资源站点或版权片源，并预留标准 HTTP 扩展接口供用户自行前往 GitHub 对接合规开源媒体索引插件。
---

# 个人 4K 云影院 / 家庭媒体库通用导航搭建技能（home-4k-cloud-cinema）

把「宿主机配置未知、网盘账号未知、电视档次未知」的个人 4K 媒体库搭建，变成一条**有护栏、双轨分流、一步一验、合规纯净、隐私零泄露**的铁轨流程。

> **合规与纯净说明**：本工具纯属本地个人媒体库管理框架，用于整理用户**个人合法拥有的家庭录像、公开课、公共领域无版权纪录片或自备网盘备份视频**；**不内置任何第三方资源站点、频道或版权片源**。引擎默认关闭自动检索，并预留了中性的「外部开源索引插件」标准 HTTP 接口，如需扩展可由用户自行前往 GitHub 查找合规开源项目对接，与本仓库无关。

## 执行铁律（最高优先级，全流程强制生效）

1. **全程大白话简体中文**：面向非程序员解释，遇到 Docker、STRM、API Key 等术语用一句话打比方；每次推进**只做 1 个清晰动作或问 ≤3 个选择题**，严禁一次堆砌千字教程。
2. **隐私安全零容忍**：**严禁**将用户的网盘 Cookie、Jellyfin 管理员密码或 API Key 写入 `cinema-profile.json`、日志或云端聊天上下文。Cookie 一律让用户自己在浏览器打开 `http://<主机IP>:8686` 亲手粘贴；运行 `setup_jellyfin.mjs` 优先用环境变量传入账号密码。
3. **严禁盲猜硬件 & 严禁硬塞小软路由**：
   - 未跑完 `Phase 1` 只读体检前，绝不猜内存、存储或架构；
   - OpenWrt 环境为 BusyBox `sh`，严禁执行 `apt`/`yum`/`systemctl` 等非 OpenWrt 命令；
   - Windows PowerShell 调用 `ssh` 必须加 `-n` 或走 stdin 管道，防终端挂起死锁；
   - 软路由内存 `< 3.5GB` 或无 Docker 时，**禁止硬塞**，必须平滑引导切至 **轨道 B（现成 Windows/Mac 电脑）**。
4. **独立自建、不碰主路由网络**：本技能只搭建个人媒体库（`8096`/`8686`），默认纯直连运行，不改动家里主路由 Wi-Fi 或现有网络规则，随时可干净卸载。
5. **严禁用浏览器网页硬播 4K 杜比视界**：务必在 `Phase 3` 通过 `setup_jellyfin.mjs` 禁用视频软转码，并在 `Phase 5` 引导使用安卓电视 APK / Apple TV / 电脑硬解客户端。
6. **双模式自适应**：
   - **Agent 自动模式**（当前 AI 有本地终端/SSH 工具）：优先调用 `scripts/` 下的只读体检、部署与 `setup_jellyfin.mjs`；写入远端或改防火墙前先告知影响；
   - **纯对话向导模式**（当前 AI 无终端工具）：按阶段把对应单条命令发给用户复制执行，等用户贴回输出后查 `references/` 推进。

---

## 状态档案（全程持续同步）

开工时在工作目录复制一份 [cinema-profile.json](./templates/cinema-profile.json)（绝不存任何 Cookie/密码），每过一个 Phase 更新 `current_phase` 与已确认字段，断线重开对话可直接续跑。

---

## 7 阶段双轨有限状态机（严格按序推进，验收不过绝不跳步）

### Phase 0：摸底门票与使用偏好
- **先问 3 个定位选择题**：
  1. **个人网盘情况**：目前有哪家网盘？（夸克 / 百度 / 两家都有 / 暂先本地测试）
  2. **主力播放端与清晰度**：主要在哪看？（4K HDR 安卓电视 / 4K Apple TV / 1080P 老电视 / 电脑）
  3. **宿主机现状**：有没有全天候开着的软路由或 NAS？（有，先体检 / 没有，直接用现成电脑 / 不确定）
- 结合 [01-preflight-and-hardware.md](./references/01-preflight-and-hardware.md) 给清晰预期：网盘临时缓存默认上限仅 `8 个文件 / 20 GB`、播完自动清旧，免费号可完整搭好海报墙，4K 高码流畅度取决于个人网盘带宽/会员等级。
- **退出门槛**：明确网盘类型、画质策略与待体检的目标宿主机。

### Phase 1：盲盒只读硬件体检与双轨分流
- **有软路由/NAS/Linux**：运行 [probe_cinema_host.sh](./scripts/probe_cinema_host.sh)：
  ```powershell
  Get-Content -Raw .\scripts\probe_cinema_host.sh | ssh -o ConnectTimeout=8 root@<主机IP> "sh -s"
  ```
  按 `VERDICT` 分流：
  - `GREEN_ROUTER`（内存 ≥ 3.5GB + Docker 运行中 + 可用存储 ≥ 4GB）→ **轨道 A（Phase 2A）**
  - `YELLOW_LOW_RAM` / `RED_USE_DESKTOP` → **轨道 B（Phase 2B）**
- **无软路由 / 走电脑**：
  - Windows：运行 [probe_desktop_win.ps1](./scripts/probe_desktop_win.ps1)
  - macOS / Linux：运行 `sh ./scripts/start_desktop_cinema.sh status`
- **退出门槛**：确定 `host_track`（`linux_router_nas` 或 `desktop_win_mac`）、`lan_host` 与 `data_root`。

### Phase 2A（轨道 A）：软路由 / NAS / Linux 24h 常驻部署
- 阅读 [02-deploy-linux-router-nas.md](./references/02-deploy-linux-router-nas.md)。
- Windows 推送运行 [deploy_to_linux.ps1](./scripts/deploy_to_linux.ps1)；macOS/Linux 或本机运行 [deploy_local_linux.sh](./scripts/deploy_local_linux.sh)。若 `NODE_MAJOR < 18`，自动启用 `--profile with-node` 容器版引擎兜底。
- **退出门槛**：`tv-cinema-jellyfin` 为 `Up`，且 `http://<LAN_HOST>:8686` 与 `http://<LAN_HOST>:8096` 均可访问。

### Phase 2B（轨道 B）：Windows / Mac 现成电脑零硬件投入部署
- 阅读 [02-deploy-desktop-win-mac.md](./references/02-deploy-desktop-win-mac.md)。
- 确认已装 Docker Desktop + Node.js ≥ 18。
- Windows 运行 `start_desktop_cinema.ps1 -Mode start`（并提示管理员执行一次 `-Mode firewall` 放行 `8096`/`8686`）；macOS/Linux 运行 `start_desktop_cinema.sh start`。
- **退出门槛**：`ENGINE_8686_ONLINE=True` 且 `JELLYFIN_8096_ONLINE=True`。

### Phase 3：Jellyfin 30 秒建号 + 一键收口三库/禁软转码/绑密钥
- 阅读 [03-jellyfin-and-media-library.md](./references/03-jellyfin-and-media-library.md)。
- 引导用户在浏览器打开 `http://<LAN_HOST>:8096` 选简体中文建管理员账号（**跳过手动建媒体库**）。
- 引导运行 [setup_jellyfin.mjs](./scripts/setup_jellyfin.mjs)（通过环境变量 `JF_USER`/`JF_PASS` 传入，绝不回显密码/密钥）自动完成：
  1. 创建「电影 / 电视剧 / 动漫」三个中文媒体库；
  2. 精准关闭视频软转码（`EnableVideoPlaybackTranscoding=false`）；
  3. 生成专属 API Key 并自动写入 `8686` 控制中心。
- **退出门槛**：`setup_jellyfin.mjs` 打印 `✅ Jellyfin 一键收口完成！`。

### Phase 4：安全填入个人网盘凭证 + 导入个人视频（含可选开源插件对接指引）
- 按 [03-jellyfin-and-media-library.md](./references/03-jellyfin-and-media-library.md) 引导用户**自己打开浏览器**进入 `http://<LAN_HOST>:8686` 粘贴个人网盘凭证并点「测试连通」（**绝不发进聊天框**）。
- 核对缓存保洁默认值（`8 个 / 20 GB`），导入自己个人合法拥有的网盘视频链接或目录，点击「整理中文类型与标签」刷新海报墙。
- 若用户希望扩展自动检索能力，指引其自行前往 GitHub 查找合规开源媒体索引项目，部署后在 `8686` 控制中心的「外部开源索引插件（可选）」栏填入本地 HTTP 地址即可。
- **退出门槛**：`8686` 与 `8096` 在线，个人测试视频已出现在 Jellyfin 对应媒体库中。

### Phase 5：电视 / 电脑客户端接入
- 阅读 [04-tv-clients-verify-and-rescue.md](./references/04-tv-clients-verify-and-rescue.md)。
- 引导安装免费硬解客户端：
  - **安卓电视（小米/海信/雷鸟/索尼/TCL 等）**：一体化 ZIP 已内置官方开源免费 `Jellyfin-AndroidTV-v0.20.3.apk`，浏览器访问 `http://<LAN_HOST>:8686/downloads/jellyfin-tv.apk` 零 U 盘安装（源码版亦可在 GitHub Releases 自行下载放入 `engine/apk/`）；
  - **Apple TV**：App Store 装免费 `Swiftfin`（或 Infuse / VidHub）；
  - **电脑**：装官方免费 `Jellyfin Media Player`。

### Phase 6：3 级终检验收与急救退路交付
- 完成 3 级终验：① `8686`/`8096` 双在线；② 三库中文海报+中文标签正常；③ 电视端硬解点播 1～3 秒开播且拖动流畅。
- 交付前把常见故障急救表（`references/04-tv-clients-verify-and-rescue.md`）的位置留给用户收藏。

---

## 目录索引

```text
home-4k-cloud-cinema/
├── SKILL.md                                          # 主状态机与执行铁律（本文件）
├── templates/
│   └── cinema-profile.json                           # 脱敏搭建进度档案
├── references/
│   ├── 01-preflight-and-hardware.md                  # Phase 0-1：网盘/电视/宿主机红绿灯体检
│   ├── 02-deploy-linux-router-nas.md                 # Phase 2A：软路由/NAS/Linux 24h 常驻部署
│   ├── 02-deploy-desktop-win-mac.md                  # Phase 2B：Windows/Mac 现成电脑零硬件部署
│   ├── 03-jellyfin-and-media-library.md              # Phase 3-4：一键收口、个人网盘与可选开源插件对接
│   └── 04-tv-clients-verify-and-rescue.md            # Phase 5-6：客户端接入、3 级验收与急救表
├── scripts/
│   ├── probe_cinema_host.sh                          # Linux/OpenWrt 只读硬件体检
│   ├── probe_desktop_win.ps1                         # Windows 只读环境体检
│   ├── deploy_to_linux.ps1                           # Windows 推送部署到软路由/NAS
│   ├── deploy_local_linux.sh                         # Mac/Linux 本机部署或推送部署
│   ├── start_desktop_cinema.ps1                      # Windows 桌面版一键启停/防火墙放行
│   ├── start_desktop_cinema.sh                       # Mac/Linux 桌面版一键启停
│   └── setup_jellyfin.mjs                            # Jellyfin 一键三库+禁软转码+绑 API Key
└── engine/                                           # 通用脱敏零依赖媒体库引擎（APK 随一体化 ZIP 内置）
```

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W -->
