# 北大MPA AI社群 · 实用 AI Skill 工具库

欢迎来到 **北大MPA AI社群** 的开源工具分享仓库！

> **📮 欢迎一起共建！** 想把你自己做的实用 Skill、脚本、提示词或开源项目放进官方库？**不需要借号，用你自己的 GitHub 账号就能交稿！**  
> 👉 [**一键提交我的工具（零门槛表单）**](https://github.com/pku-mpa-ai/skills/issues/new/choose) ｜ [**查看大白话投稿指南**](CONTRIBUTING.md)

这里收录由社群原创整理、经过真实环境实测验证的 **Agent Skill（AI 技能包）+ 中文图文使用说明书**。目标很简单：**零基础、非程序员也能照着说明书 5 分钟装好，或者直接把 Skill 丢给你的 AI 助手自动配完。**

---

## 🛠️ 工具总览

| 序号 | 工具名称 | 解决什么痛点 | 适用环境 | PDF 说明书 | 一体化下载 | Skill 源码 |
| :--: | :--- | :--- | :--- | :---: | :---: | :---: |
| 01 | **Mac AI 任务智能防休眠**<br>`mac-ai-smart-awake` | 跑 Antigravity、ChatGPT / Codex 长任务时，2 分钟照常黑屏锁屏、**不插电合盖也能不断网续跑**；任务结束 / 等人工答题自动恢复休眠；电量降至 **20%** 强制休眠保电。 | macOS 12+<br>（实测兼容 macOS 26/27）<br>Amphetamine 6.0+ | [查看 PDF](docs/Mac-AI任务智能防休眠-Skill使用说明书.pdf) | [下载 ZIP](releases/mac-ai-smart-awake-skill.zip) | [源码目录](skills/mac-ai-smart-awake/) |
| 02 | **Mac 自动连接小米手机热点**<br>`mac-xiaomi-auto-hotspot` | 离开家或开盖断网后，Mac 后台自动**蓝牙敲门唤醒小米/红米手机热点并强连上网**，合盖休眠自动释放省电；官方「小米互联服务」兜底，密码仅存系统钥匙串、零明文。 | macOS 12+<br>（实测兼容 macOS 26/27）<br>小米/红米（澎湃 OS 2+） | [查看 PDF](docs/Mac自动连接小米手机热点-Skill使用说明书.pdf) | [下载 ZIP](releases/mac-xiaomi-auto-hotspot-skill.zip) | [源码目录](skills/mac-xiaomi-auto-hotspot/) |
| 03 | **电影级真 3D 交互演讲 HTML**<br>`cinematic-3d-presentation` | 把传统静态 PPT 升级为**单文件完全离线、U 盘双击即演**的 3D 演讲网页：含传统白底 PPT 40 块碎裂破壁彩蛋、发光水晶柱推近特写、全息均值光幕、参数滑块连续推演、4 套高定配色与教室 150 寸大屏 **A+/A-** 缩放。 | Windows / macOS / Linux<br>（任意现代浏览器<br>完全离线运行） | [查看 PDF](docs/电影级真3D交互演讲HTML-Skill使用说明书.pdf) | [下载 ZIP](releases/cinematic-3d-presentation-skill.zip) | [源码目录](skills/cinematic-3d-presentation/) |
| 04 | **全屋校园 VPN 软路由部署导航**<br>`home-campus-vpn-router` | 人在校外在家，通过家用软路由默认走**单臂旁路由安全路线**，让电脑、平板、手机连上 Wi-Fi 即可**统一接入北大校园 VPN 环境**（日常普通流量照常本地直连不绕路）；内置盲盒硬件体检、改前备份、单机切网关与 1 秒秒回滚及 8 大急救表，同时支持网页版 AI 单文件直投。 | OpenWrt / iStoreOS / ImmortalWrt 软路由<br>（含 DeepSeek / 豆包等网页版 AI 向导） | [查看 PDF](docs/全屋校园VPN软路由-Skill使用说明书.pdf) | [下载 ZIP](releases/home-campus-vpn-router-skill.zip) | [源码目录](skills/home-campus-vpn-router/) |
| 05 | **个人 4K 云影院（家庭媒体库）**<br>`home-4k-cloud-cinema` | 零硬盘搭建个人 4K 媒体库：将个人合法网盘视频与公共领域无版权素材自动整理为**电影 / 电视剧 / 动漫三库中文海报墙**（按需缓冲自动保洁、4K 硬解免转码）；软路由（≥4GB+Docker）与现成 Windows/Mac 双轨自适应，一体化包内置官方开源安卓电视客户端，并预留标准开源扩展接口可自行对接 GitHub 合规项目。 | Windows / macOS / Linux / NAS / ≥4GB 软路由<br>（含 DeepSeek / 豆包等网页版 AI 向导） | [查看 PDF](docs/个人4K云影院-Skill使用说明书.pdf) | [下载 ZIP](releases/home-4k-cloud-cinema-skill.zip) | [源码目录](skills/home-4k-cloud-cinema/) |

> 💡 提示：点击表格里的「**下载 ZIP**」后，在跳转页面右上角点击 **Download raw file** 按钮即可把压缩包保存到电脑。

---

## 🚀 非程序员 30 秒上手指南

### 方式一：交给你的 AI 助手自动配置（最省事，推荐）

1. 在上方表格点击 **「下载 ZIP」** 并解压到任意文件夹。
2. 把解压后的 Skill 文件夹（例如 `mac-ai-smart-awake/`）放进你的 AI 工具对应目录：
   - **Antigravity**：`~/.gemini/config/skills/`
   - **Claude Code**：`~/.claude/skills/`
   - **Codex / Cursor**：`~/.codex/skills/` 或项目内 `.agents/skills/`
3. 重启或新开对话，直接对 AI 说：
   - 「帮我按 `mac-ai-smart-awake` 配置 Mac 智能防休眠」
   - 「请使用 `mac-xiaomi-auto-hotspot` 技能，帮我配置 Mac 离开家自动连接我的小米手机热点」
   - 「请使用 `cinematic-3d-presentation` 技能，把我的汇报大纲做成电影级真 3D 离线交互演讲 HTML」
   - 「请使用 `home-campus-vpn-router` 技能，从第 0 步开始带我重置并配通全屋校园 VPN 软路由」
   - 「请使用 `home-4k-cloud-cinema` 技能，从 Phase 0 开始带我体检并搭建个人 4K 云影院」
4. AI 会自动完成环境体检、脚本安装与验活，你只需要按提示在手机或软件界面点 1～2 分钟开关即可。

### 方式二：网页版 / App AI 直投（DeepSeek、豆包、Kimi、元宝，适合 04 / 05 号）

04 号与 05 号一体化压缩包里已额外内置单文件直投指令（`【网页版AI直接发这个】...md`）：解压后新建对话框直接把该文件拖进去，让 AI 从第 0 步开始一步一步带练即可，全程无需配置任何本地工具。

### 方式三：自己看说明书操作

直接点击上方表格的 **「查看 PDF」**，每份说明书均为 **3 页 A4 排版图文教程**，包含原理图、精确按钮名称、避坑重点与一键卸载方法。

---

## 📂 仓库目录结构

```text
.
├── .github/
│   └── ISSUE_TEMPLATE/                        # 可视化投稿表单模板（submit-skill.yml）
├── README.md                                  # 本总览与使用指南
├── CONTRIBUTING.md                            # 社群开源投稿与共建指南（零门槛表单 + Fork/PR）
├── skills/                                    # 标准 Agent Skill 源码目录（可直接放入 AI 工具）
│   ├── mac-ai-smart-awake/                    # Mac AI 任务智能防休眠
│   ├── mac-xiaomi-auto-hotspot/               # Mac 自动连接小米手机热点
│   ├── cinematic-3d-presentation/             # 电影级真 3D 交互演讲 HTML 生成器
│   ├── home-campus-vpn-router/                # 全屋校园 VPN 软路由部署导航
│   └── home-4k-cloud-cinema/                  # 个人 4K 云影院 / 家庭媒体库搭建指南
├── docs/                                      # 高清中文图文 PDF 说明书（各 3 页）
│   ├── Mac-AI任务智能防休眠-Skill使用说明书.pdf
│   ├── Mac自动连接小米手机热点-Skill使用说明书.pdf
│   ├── 电影级真3D交互演讲HTML-Skill使用说明书.pdf
│   ├── 全屋校园VPN软路由-Skill使用说明书.pdf
│   └── 个人4K云影院-Skill使用说明书.pdf
└── releases/                                  # UTF-8 防乱码一体化分享包（Skill + PDF + 单文件向导）
    ├── mac-ai-smart-awake-skill.zip
    ├── mac-xiaomi-auto-hotspot-skill.zip
    ├── cinematic-3d-presentation-skill.zip
    ├── home-campus-vpn-router-skill.zip
    └── home-4k-cloud-cinema-skill.zip
```

---

## 🔒 隐私与安全承诺

- 所有公开脚本与模板**不含任何个人账号、真实路径、密码、设备 MAC 或云端上报逻辑**。
- 涉及热点密码等隐私信息时，均引导用户本人在终端无回显写入 macOS **登录钥匙串**，AI 与日志全程不可见。
- 每个工具均附带只读体检脚本（如 `inspect_env.sh`、`probe_router.sh`、`probe_cinema_host.sh`）与干净的一键卸载/回滚方案。
- **合规边界声明**：04 号（`home-campus-vpn-router`）仅针对校园/企业合规标准 VPN 接入与家庭局域网路由配置；05 号（`home-4k-cloud-cinema`）仅用于个人合法自有视频及公共领域/无版权资料的本地媒体库管理，不内置任何影视资源站点或版权片源。

---

## 🤝 欢迎开源共建：把你的工具放进官方库

**完全不需要借用管理员账号！** 每位同学都用**自己的 GitHub 账号**就能安全投稿：

- **方式一 · 零门槛网页表单（推荐不懂代码的同学，1 分钟搞定）**：点开 [**新建投稿页面**](https://github.com/pku-mpa-ai/skills/issues/new/choose)，选择「**📮 投稿分享我的 AI Skill / 开源工具**」，填好简介并把 ZIP/PDF 拖进输入框提交即可。
- **方式二 · Fork + Pull Request（推荐已经会用 AI 助手的同学）**：Fork 本仓库到自己名下 → 把脱敏后的工具放进 `skills/<英文名>/` → 提 PR 申请合并。审核通过后，你的头像会自动登上仓库贡献者墙！

完整图文步骤、脱敏自查表与「直接丢给 AI 的自动投稿提示词」请见：[CONTRIBUTING.md](CONTRIBUTING.md)。

---

## 📌 使用声明

本仓库由 **北大MPA AI社群** 原创整理并开源分享，欢迎学习、交流与个人自用。  
如需转载、引用或纳入教学材料，请注明来源「**北大MPA AI社群**」；**严禁未经授权商用或二次倒卖**。

后续有新的实用 Skill 和工具教程，会持续更新到本仓库，欢迎右上角点个 **Star ⭐** 收藏追更！
