---
name: mac-xiaomi-auto-hotspot
description: >-
  当用户希望让 Mac / MacBook 在离开家或断网后自动连接小米或红米手机（澎湃 OS）个人热点，无需手动掏手机开热点或切 Wi-Fi 时使用。采用官方「小米互联服务」兜底 + 零第三方依赖原生 Swift「蓝牙敲门自动连」双保险方案。
---

# Mac 自动连接小米手机热点

将 Mac 与小米 / 红米手机打通，实现类似小米 Pad 的省心体验：**离开常用 Wi-Fi 或开盖发现断网后，Mac 在后台自动通过蓝牙唤醒手机热点并强力连上网；合盖休眠时自动释放蓝牙让手机关热点省电。**

## 适用场景与前提

- **电脑端**：macOS 12 及以上（实测兼容 macOS 26 / 27），已安装 Apple 命令行工具（`xcode-select --install` 即可获取 `swiftc`，**无需 Homebrew 或任何第三方依赖**）。
- **手机端**：小米 / 红米手机，推荐 **澎湃 OS 2 及以上**（支持官方「小米互联服务」兜底）；纯蓝牙敲门方案理论上兼容大部分带「手机管家 → 自动任务」的小米 / 红米机型。
- **重要安全红线**：
  1. **严禁**在代码、日志、脚本或对话中硬编码或打印任何 Wi-Fi / 热点明文密码；密码只由用户本人通过终端无回显写入 macOS **登录钥匙串**。
  2. **严禁**在 AI 后台命令中直接运行 `--test`、`--daemon` 或 `--set-password`（这些操作会触发 macOS 蓝牙或钥匙串隐私弹窗，在后台进程中容易死锁阻塞）。AI 只负责环境体检、编译打包与 `--check` / `--version` 静态验活，授权弹窗操作一律交由用户双击 `.command` 脚本完成。

## 标准 5 阶段执行流程

### 阶段 1：环境体检（纯只读）

运行体检脚本 [inspect_env.sh](./scripts/inspect_env.sh)：

```bash
bash ./scripts/inspect_env.sh
```

记录以下关键信息：
- macOS 版本与芯片架构；
- 是否已有 `swiftc`（若缺失，提示用户在终端运行 `xcode-select --install`）；
- Wi-Fi 硬件接口名（通常为 `en0`）；
- 当前默认路由网关 IP（用于后续验收时区分家庭 Wi-Fi 与手机热点）；
- 已知 Wi-Fi 列表（确认目标热点是否已连过）；
- 已配对蓝牙设备列表及 MAC 地址；
- 是否已安装官方 `小米互联服务.app`。

### 阶段 2：引导用户完成手机与官方 App 前置准备

用大白话一次性引导用户完成 3 件事：

1. **安装官方「小米互联服务」（推荐兜底 + 传文件/投屏）**：
   - 在 Mac 的 App Store 搜索安装免费的 **「小米互联服务」**，与手机登录同一小米账号，弹出蓝牙/本地网络权限一律点「允许」。
   - 手机端确认 **「设置 → 更多连接 → 小米互传 / 跨屏协同（或澎湃智联）」** 相关开关已开启。
2. **让手机与 Mac 完成蓝牙配对**：
   - Mac 打开 **「系统设置 → 蓝牙」** 保持页面开着；
   - 手机打开 **「设置 → 蓝牙」** 找到 Mac 名称完成配对。
3. **在小米手机配置「自动开热点」规则（最关键一步）**：
   - 打开手机 **「手机管家 → 自动任务」**（部分版本在「设置 → 电池 / 省电与电池 → 自动任务」）；
   - 新建任务：
     - **添加条件**：`连接蓝牙设备` → 勾选刚才配对的这台 Mac；
     - **添加结果**：`个人热点` → `打开个人热点`；
     - **必须彻底关闭 `设置退出条件` / `恢复原状态`**（原因：Mac 并非音频蓝牙设备，系统底层可能短暂踢断，且若开着退出条件，热点一亮就会秒灭！）；
     - **关闭** `执行前通知` 和 `退出前通知`，避免弹窗打扰。
   - 前往 **「设置 → 个人热点」**，开启 **「无设备连接时自动关闭热点」（推荐 10 分钟）**，用于合盖休眠后自动关热点省电；同时核对热点名称准确无误（注意空格和大小写）。

### 阶段 3：一键编译与打包原生应用

用户确认完成阶段 2 后，再运行一次 [inspect_env.sh](./scripts/inspect_env.sh)，读取**实际的小米手机蓝牙 MAC 地址**和确认后的**热点名称**。

调用 [setup.sh](./scripts/setup.sh) 一键渲染模板 [main.swift.tmpl](./scripts/main.swift.tmpl)、编译原生应用、执行本地自签名并生成 4 个交互脚本：

```bash
bash ./scripts/setup.sh \
  --bt-address "<XX-XX-XX-XX-XX-XX>" \
  --ssid "<手机热点名称>" \
  --interface "<Wi-Fi接口名，如 en0>" \
  --out-dir "$HOME/mi-hotspot-auto"
```

（若只想测试模板编译而不写入 `~/Applications` 或 `~/Library/LaunchAgents`，可追加 `--compile-only <临时目录>`。）

运行后校验输出中以下项目均为通过：
- `swiftc` 编译 0 报错；
- `codesign --verify --deep --strict` 校验通过；
- `Info.plist` 与 `LaunchAgent` 的 `plutil -lint` 为 `OK`；
- 静态自检 `--check` 与 `--version` 输出正确且退出码为 `0`（不触碰蓝牙、不读取钥匙串密码数据）。

### 阶段 4：用户亲自授权与端到端实测

**不要在 AI 后台运行测试命令**，引导用户在访达中依次双击 `$HOME/mi-hotspot-auto/` 下的脚本：

1. 双击 **`保存热点密码.command`**：无回显输入一次手机热点密码，加密存入本机登录钥匙串。
2. 在 Mac 顶栏 **断开当前 Wi-Fi（保持 Wi-Fi 开关是开的）**，确认手机个人热点当前为关闭状态并放在旁边。
3. 双击 **`测试敲门.command`**：
   - 首次运行若弹出「蓝牙权限」点 **「允许」**，弹出「钥匙串访问」点 **「始终允许」**；
   - 观察日志是否依次打印「蓝牙敲门成功 → 已通过系统网络服务发起连接 → 已成功连上热点（默认网关：...）」；
   - **必须核对默认网关已从家里路由网关变成手机热点网关**（常见如 `10.x.x.x` 或 `172.20.x.x`），防止误把切回原 Wi-Fi 当成成功；
   - 连上后测试窗口会保持驻留以维持蓝牙低功耗句柄，建议用户打开网页试用 30～60 秒确认稳定不断，然后按回车结束测试。

如遇异常（热点亮一下就灭、`tmpErr` 报错、提示未搜到热点等），立即查阅 [troubleshooting.md](./references/troubleshooting.md)。

### 阶段 5：开启后台开机自启并验活

1. 让用户先连回常规 Wi-Fi（确保初始化检查直接判定已联网、安静待命且不触发弹窗），然后双击 **`开启开机自启.command`**（或在已确认授权完毕的情况下执行 `launchctl bootstrap`）。
2. 验活确认：
   - `launchctl print "gui/$(id -u)/com.local.mi-hotspot-auto"` 显示 `state = running`；
   - `tail -n 6 "$HOME/Library/Logs/mi-hotspot-auto.log"` 显示后台服务已启动且正常识别当前默认网关。
3. 向用户提供日常速查信息：
   - 更换热点密码（或日后升级重编 `.app` 后重新绑定钥匙串指纹）：重新双击 `保存热点密码.command`（保存后后台会自动通过分布式通知热加载新密码，**免重启**，且 v1.4.0 已内置非交互防弹窗、休眠暗唤醒拦截与防刷屏加固）；
   - 查看日志：`$HOME/Library/Logs/mi-hotspot-auto.log`；
   - 彻底卸载：运行 `$HOME/mi-hotspot-auto/uninstall.sh`（停自启、删应用、清钥匙串与日志）。

## 目录结构

```text
mac-xiaomi-auto-hotspot/
├── SKILL.md                      # 主工作流说明（本文件）
├── scripts/
│   ├── inspect_env.sh            # 只读环境体检脚本
│   ├── main.swift.tmpl           # 原生 Swift 通用源码模板（零硬编码）
│   └── setup.sh                  # 一键编译、签名与交互脚本生成器
└── references/
    └── troubleshooting.md        # 实测踩坑与排障手册
```

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPW1hYy14aWFvbWktYXV0by1ob3RzcG90fGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W -->
