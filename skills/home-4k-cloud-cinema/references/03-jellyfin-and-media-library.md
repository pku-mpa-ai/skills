# Phase 3 & Phase 4：Jellyfin 一键收口、个人网盘接入与可选开源插件对接

## 1. Jellyfin 30 秒初始化 + 一键收口
1. 浏览器打开 `http://<主机IP>:8096`，选择 **简体中文**，创建一个你自己的管理员账号密码（进入媒体库步骤时直接点「下一步」跳过，交给脚本自动建！）。
2. 在本机终端通过环境变量运行一键收口脚本（密码绝不写入文件或发给 AI）：
   ```powershell
   # Windows PowerShell
   $env:JF_USER = "你的Jellyfin管理员账号"
   $env:JF_PASS = "你的Jellyfin密码"
   node .\scripts\setup_jellyfin.mjs --jellyfin "http://<主机IP>:8096" --cinema "http://<主机IP>:8686"
   ```
   ```sh
   # macOS / Linux
   JF_USER="你的管理员账号" JF_PASS="你的密码" node ./scripts/setup_jellyfin.mjs --jellyfin "http://<主机IP>:8096" --cinema "http://<主机IP>:8686"
   ```
   脚本会自动完成 3 件关键事：
   - 创建「**电影 / 电视剧 / 动漫**」三个全中文元数据媒体库；
   - **关闭视频软转码**（杜绝 4K 杜比视界把主机 CPU 干满卡顿）；
   - 生成专属 API Key 并自动写入 `8686` 控制中心实现自动刷新。

## 2. 安全填入个人网盘凭证（绝不发进聊天框！）
1. 自己打开浏览器访问 `http://<主机IP>:8686`；
2. 展开页面里的「30 秒获取 Cookie 教程」，把你**个人账号**的夸克或百度 Cookie 粘贴进密码框并点击「保存全部设置 → 测试连通」；
3. 核对自动保洁默认值（推荐保留 **8 个文件 / 20 GB**，播完自动按最久未看清理，零硬盘压力）。

## 3. 导入个人合法视频 & 自动中文标签整理
- 把你个人网盘里**合法自有或无版权/公共领域**的视频链接/目录粘贴到 `8686` 控制中心，点击同步即可在几秒内生成几 KB 的 `.strm` 轻量索引；
- 点击右上角 **「整理中文类型与标签」**，系统会自动把英文类型汉化并整理细分中文标签。

## 4. 如何自行前往 GitHub 对接可选的开源媒体索引插件？
本工具**不内置任何第三方资源站点、频道或版权片源**，默认关闭外部检索。如果你有合规的进阶索引需求（例如检索公共领域影片、教学公开课或个人自建索引源），可以按以下步骤**自行扩展**：
1. 自行前往 **GitHub** 搜索关键词（如 `open source media indexer` / `self-hosted media search api` / `public domain film catalog`），挑选活跃、开源且合规的项目并审阅其开源协议与文档；
2. 按该项目自身说明在你的本地电脑或主机上启动它；
3. 只要其提供的 HTTP 接口兼容标准的搜索与健康检查返回格式（`/api/health` 与 `POST /api/search` 返回 `merged_by_type` 结构），即可在 `8686` 控制中心的 **「外部开源索引插件（可选）」** 栏填入其本地地址（如 `http://127.0.0.1:<端口>`），保存后即可启用。

> **合规提示**：请严格遵守所在地区法律法规及著作权规定，仅用于个人学习交流与管理合法自有、授权或无版权公共领域视频内容。

## 5. 关于封面海报刮削网络偏慢的说明
Jellyfin 默认使用公开影视元数据库（TMDB）匹配海报封面与中文简介。国内宽带直连偶尔会出现图片加载缓慢或超时：
- 可在 Jellyfin 后台插件设置中按需调整元数据刮削来源或缓存策略；
- 也可在 `.env` 中通过预留的 `TV_CINEMA_CUSTOM_PROXY_URL` 环境变量自行按自身网络环境配置（默认留空纯直连）。

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W -->
