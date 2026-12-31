# Phase 5 & Phase 6：电视/电脑客户端接入、3 级终检与常见故障急救表

## 1. 客户端接入（全平台免费硬解直出）

### 安卓智能电视（小米 / 海信 / 雷鸟 / TCL / 索尼等）
- **方式 A（最省事，一体化 ZIP 已内置）**：如果你下载的是本仓库 `releases/home-4k-cloud-cinema-skill.zip`，压缩包已直接内置官方开源免费的 **`Jellyfin Android TV v0.20.3`**（约 28.6MB）。部署后用电视浏览器访问 `http://<主机IP>:8686/downloads/jellyfin-tv.apk` 即可免 U 盘直接下载安装（也可拷贝到 U 盘插电视装）。
- **方式 B（克隆源码版用户）**：前往 Jellyfin 官方 GitHub Releases（`jellyfin/jellyfin-androidtv`）下载最新版 APK，直接安装或放入 `engine/apk/` 激活局域网下载链接。
- 打开 App → 服务器地址填入 **`http://<主机IP>:8096`** → 输入你在 Phase 3 创建的账号密码登录即可。

### Apple TV
- 在 App Store 安装免费开源客户端 **`Swiftfin`**（也支持 Infuse / VidHub），服务器填 `http://<主机IP>:8096`。

### Windows / Mac 电脑
- 安装官方免费 **`Jellyfin Media Player`**（独立客户端，直接调用显卡硬解播放 4K HDR，切勿只用浏览器网页硬播）。

---

## 2. 3 级终检验收清单

1. **Level 1**：`http://<主机IP>:8686` 控制中心与 `http://<主机IP>:8096` Jellyfin 均能正常打开；
2. **Level 2**：电影 / 电视剧 / 动漫三个媒体库已建立，测试视频已自动生成中文海报与中文标签；
3. **Level 3**：电视或电脑独立客户端点播 1～3 秒开播，拖动进度条流畅且主机 CPU 保持低负载。

---

## 3. 常见故障急救速查表

| 编号 | 故障现象 | 常见原因 | 立刻见效的处理方式 |
| :--- | :--- | :--- | :--- |
| 1 | 电视打开 `8096` 或下载 APK 连不上 | Windows 防火墙拦了局域网入站端口 | 管理员 PowerShell 运行 `start_desktop_cinema.ps1 -Mode firewall` 放行 `8096/8686` |
| 2 | 点播 4K 视频一直转圈或主机风扇狂转 | 用了网页浏览器播放触发了视频软转码 | 确认已跑过 `setup_jellyfin.mjs` 禁用视频软转码，改用电视 APK 或 Jellyfin Media Player 硬解 |
| 3 | 网盘 Cookie 显示失效 / 403 / 412 | 登录态过期或 Cookie 不完整 | 重新在浏览器登录网盘复制完整 Cookie 粘贴保存并点「测试连通」 |
| 4 | 网盘空间提示快满了 | 缓存上限设置过大或有旧临时文件 | 在 `8686` 控制中心把上限调为 `8 个 / 20 GB`，点「一键清空临时缓存」 |
| 5 | 影片封面或简介是空白 / 加载慢 | 国内宽带直连元数据库偶发超时 | 稍后重试刷新元数据，或在 `.env` 按自身网络情况配置自定义环境变量 |
| 6 | Docker 拉取镜像慢或超时 | 默认源连接不稳定 | 确认本机网络通畅，compose 文件已默认使用国内加速镜像前缀 |
| 7 | `8686` 端口被占用 | 同机其他服务占用了 `8686` | 用体检脚本确认冲突进程，停止旧进程或改用 `TV_CINEMA_PORT` 指定新端口 |
| 8 | 点「检索插件」提示未配置 | 公开版默认不内置资源站，处于关闭态 | 属于正常合规行为；直接手动粘贴个人合法网盘链接，或自行去 GitHub 对接开源索引插件后填地址 |

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W -->
