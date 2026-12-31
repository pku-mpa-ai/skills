---
name: home-campus-vpn-router
description: >-
  当用户希望在「硬件型号、OpenWrt 固件派系、校园 VPN 客户端形态均不确定」的情况下，从零重置、排查、部署并调通一台家用全屋校园 VPN 软路由（默认单臂旁路由安全路线，兼顾主路由分支），让全屋电脑、平板、手机连上 Wi-Fi 即可统一接入北大校园 VPN 环境（日常普通流量照常走本地宽带不绕路，兼容用户自备的其他合规校园/单位标准 VPN 工具）时使用。内置只读盲盒硬件体检脚本、改前备份脚本、4 类 VPN 接入形态决策树、3 级通网验收脚本、Windows 单机切网关与秒回滚脚本，以及防断网与防隐私泄露铁律。
---

# 全屋校园 VPN 软路由（OpenWrt 系）通用导航部署技能（home-campus-vpn-router）

把「硬件未知、固件未知、VPN 客户端形态未知」的全屋校园 VPN 软路由搭建过程，变成一条**有护栏、可回滚、一步一验的铁轨流程**。即使驱动本 Skill 的是轻量或中等能力模型，也能严格按状态机稳步打通。

> **定位与兼容说明**：本技能以「**人在校外在家，通过家用软路由让全屋设备统一接入北大校园 VPN 环境**（查文献、访问图书馆数据库、登录校内系统，日常普通流量照常走本地宽带直连）」为标准场景编写；同时保留通用局域网路由与标准 VPN 接入框架，用户若配合自身持有的其他合规校园或企业标准 VPN 工具与规则，同样兼容适用。

## 执行铁律（最高优先级，全流程强制生效）

1. **全程大白话简体中文**：面向非程序员解释，遇到网络术语用一句话打比方；每次推进**只做 1 个清晰动作或问 ≤3 个选择题**，严禁一次堆砌千字教程。
2. **隐私安全零容忍**：**严禁**将用户的校园 VPN 账号密码、私钥、配置文件链接、宽带账号或路由器明文密码写入 `router-profile.json`、日志或云端聊天上下文。需要填写账号或配置时，一律让用户自己在浏览器打开软路由 LuCI 网页亲手粘贴填写（或仅在用户本地环境中操作且不打印明文）。
3. **禁止盲猜硬件与瞎编命令**：
   - 未跑完 `Phase 1` 盲盒体检前，禁止猜测 CPU 架构、内存或固件派系；
   - OpenWrt 默认环境是 BusyBox `sh` + `opkg` + `uci` + `/etc/init.d/`，**严禁**在软路由上执行 `apt`、`yum`、`systemctl`、`ufw` 等非 OpenWrt 命令；
   - 在 Windows PowerShell 调用 `ssh` 时，非交互读取必须加 `-n`（关闭 stdin）或用标准脚本管道传输，避免终端挂起死锁。
4. **默认走「单臂旁路由」安全路线**：除非用户明确要求替换原主路由拨号，否则一律默认配成单臂旁路由——不动原主路由 Wi-Fi，单机实测 3 级验收全绿后再引导切全屋。
5. **改前必备份 + 测前必防冲突**：任何涉及修改软路由网络/防火墙的操作前必须先备份；单机实测前必须先确认电脑已关闭本地原有的单机 VPN 客户端或系统网络设置，防止双重接管或假通。
6. **双模式自适应**：
   - **Agent 自动模式**（当前 AI 有本地终端/SSH 工具）：优先执行 `scripts/` 下的只读体检、备份、验收与 Windows 切网关脚本；任何写入软路由或改本机网卡的命令，执行前简明告知用户影响与回滚方式；
   - **纯对话向导模式**（当前 AI 无终端工具）：把对应只读单行命令或网页操作步骤发给用户，等用户贴回结果后按 `references/` 查表推进。

---

## 状态档案（全程持续同步）

开工时在工作目录复制一份 [router-profile.json](./templates/router-profile.json) 记录当前已知进度（绝不存任何密码/密钥/配置链接明文），每完成一个 Phase 更新一次 `current_phase` 和已确认字段，断线重开对话可直接续跑。

---

## 7 阶段有限状态机（严格按序推进，验收不通过绝不跳步）

### Phase 0：摸底现状与找回/重置软路由
- **先问 3 个定位选择题**：① 软路由当前状态（刚到手/想重置 / 已有后台 / 裸机未刷系统）；② 联网路线（默认推荐旁路由 / 主路由直连）；③ VPN 接入形态（支持标准配置文件/路由规则 / 标准协议单点参数 / 仅封闭单机桌面客户端 / 不清楚）。
- 若软路由失联、需重置或属于裸机，先阅读 [01-reset-and-find-router.md](./references/01-reset-and-find-router.md) 按步骤找回后台或完成重置。
- **退出门槛**：能打开软路由 LuCI 网页后台，或 SSH 已连通。

### Phase 1：盲盒硬件体检与工具评估
- **禁止靠口述猜配置！** 优先通过 SSH 将 [probe_router.sh](./scripts/probe_router.sh) 传至软路由只读运行（无本地执行权限时让用户跑单行体检命令或截图「状态 → 概览」与「服务」菜单）：
  ```powershell
  Get-Content -Raw .\scripts\probe_router.sh | ssh -o ConnectTimeout=8 root@<软路由IP> "sh -s"
  ```
- 同时摸清家里原主路由网段与网关 IP（例如 `192.168.X.1`）。
- 对照 [02-hardware-and-topology.md](./references/02-hardware-and-topology.md) 的**内存/空间硬门槛表**，评估可运行的工具规格：
  - `RAM ≥ 512MB && Overlay ≥ 50MB` → 适合完整 Web 管理界面的合规标准 VPN 工具与复杂按网段分流规则；
  - `RAM 256~511MB` → 适合常规轻量标准 VPN 工具与精简路由规则；
  - `RAM < 256MB || Overlay < 30MB` → **硬拦截重型管理插件**，仅建议极简标准 VPN 客户端或先扩容存储。
- **退出门槛**：已填完 `router-profile.json` 的硬件与主路由字段，并确定目标 VPN 工具档位。

### Phase 2：改前备份与网络拓扑落盘
- **先做备份**（强制）：运行 [backup_openwrt.sh](./scripts/backup_openwrt.sh)（或在网页 `系统 → 备份与升级` 下载备份）：
  ```powershell
  Get-Content -Raw .\scripts\backup_openwrt.sh | ssh -o ConnectTimeout=8 root@<软路由IP> "sh -s"
  ```
- 阅读 [02-hardware-and-topology.md](./references/02-hardware-and-topology.md)，按用户选择的拓扑完成配置：
  - **单臂旁路由（默认）**：设同网段不冲突固定 IP（如 `192.168.X.2`）、网关指向主路由、填国内公共 DNS、**关闭 LAN DHCP（`ignore=1`）**、暂关 IPv6 通告、防火墙 LAN 开启 IP 动态伪装、网线接入主路由 LAN 口；
  - **主路由直连（可选）**：确认双网口，设置 WAN（光猫桥接 PPPoE 或光猫下 DHCP）与不同网段 LAN（保留 DHCP），原路由改 AP 模式。
- **退出门槛**：软路由接入目标位置后，电脑从主路由网络能打开 `http://<软路由固定IP>`，且软路由自身可 ping 通主路由与本地公网基础地址。

### Phase 3：VPN 接入形态 4 选 1 路由与安全边界检查
- 阅读 [03-vpn-client-and-routing.md](./references/03-vpn-client-and-routing.md)，把用户的校园 VPN 或自备合规工具归入 4 类之一：
  1. **分支 A（支持标准配置文件/路由规则的 VPN 工具）** → 直奔 Phase 4 在工具管理界面导入；
  2. **分支 B（标准协议如 OpenConnect / WireGuard / OpenVPN 或通用连接参数）** → 直接在软路由安装对应官方标准协议客户端并导入配置；
  3. **分支 C（仅封闭单机桌面客户端、无标准导出能力）** → 先核查是否提供合规标准协议入口或导出配置功能；若完全封闭无法在路由器上运行，**立即亮红灯止损并说明原因**，避免白费时间；
  4. **分支 D（学校/单位自建合规网关）** → 按官方给出的标准协议参数手工填写。
- **退出门槛**：确认拿到合规可用的标准接入方式（且未在聊天记录暴露账号密码或密钥明文）。

### Phase 4：VPN 客户端安装与分流策略启动
- 按 [03-vpn-client-and-routing.md](./references/03-vpn-client-and-routing.md) 完成：
  1. 若未装对应工具：依次走「固件自带软件商店 → `opkg` 在线源 → 按 `CPU_ARCH` 离线下载 `.ipk` 上传安装」；
  2. 由用户在浏览器 LuCI 后台亲手填写校园 VPN 认证信息或导入自备标准配置；
  3. 关键分流策略核对：开启 **按目标/规则分流**（校内/目标网段走校园 VPN 隧道，日常普通流量照常走本地宽带直连）、配置清晰的 DNS 解析避免冲突、启动服务并确认隧道接口或状态灯转绿。
- **退出门槛**：VPN 服务运行状态正常，隧道状态活跃或工具面板显示已连通。

### Phase 5：单台电脑安全实测与 3 级验收
- **先查冲突**：Windows 上先以只读方式运行体检（无需管理员权限）：
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\win_switch_gateway.ps1 -Mode status
  ```
  若检测到本机原有的单机 VPN 客户端或系统网络设置已开启，**必须先关闭再测**！
- **单机切网关测试（旁路由模式）**：用管理员权限运行：
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\win_switch_gateway.ps1 -Mode test -RouterIp <软路由IP>
  ```
  （测试完随时可用 `-Mode restore` 1 秒恢复直连主路由！）
- **软路由侧自动 3 级自检**（可按需传入校内门户或目标测试地址作为参数）：
  ```powershell
  Get-Content -Raw .\scripts\verify_router.sh | ssh -o ConnectTimeout=10 root@<软路由IP> "sh -s -- <可选测试URL>"
  ```
- 对照 [04-verify-rollout-and-rescue.md](./references/04-verify-rollout-and-rescue.md) 确认 3 级验收全绿：① 局域网与软路由后台正常；② 日常普通网站显示本地宽带 IP 且秒开；③ 北大校内门户/文献数据库（或用户自备目标内网）正常打开。
- **退出门槛**：单机 3 级验收全通过。

### Phase 6：切全屋自动生效与留好急救退路
- 按 [04-verify-rollout-and-rescue.md](./references/04-verify-rollout-and-rescue.md) 引导用户二选一落地：
  - **精选设备模式**：仅在需要接入北大校园 VPN 环境的电脑/平板/手机上手动改网关与 DNS；
  - **全屋自动模式**：在主路由 DHCP 设置里把下发网关与 DNS 改为软路由 IP（若主路由不支持下发第三方网关，按文档切换为“关主路由 DHCP + 开软路由 DHCP”）。
- 交付前把「10 秒断网急救退路」发给用户收藏。

---

## 目录索引

```text
home-campus-vpn-router/
├── SKILL.md                                # 主状态机与执行铁律（本文件）
├── templates/
│   └── router-profile.json                 # 脱敏软路由配置进度档案表
├── references/
│   ├── 01-reset-and-find-router.md         # Phase 0：重置、找回失联软路由与裸机边界
│   ├── 02-hardware-and-topology.md         # Phase 1-2：体检解码、选型硬门槛、旁路由/主路由配置
│   ├── 03-vpn-client-and-routing.md        # Phase 3-4：4类接入形态分流、安装与分流策略
│   └── 04-verify-rollout-and-rescue.md     # Phase 5-6：防冲突验收、各品牌主路由切全屋、8大急救表
└── scripts/
    ├── probe_router.sh                     # 只读无害硬件与环境盲盒体检脚本（BusyBox 兼容）
    ├── backup_openwrt.sh                   # 改前强制备份脚本（BusyBox 兼容）
    ├── verify_router.sh                    # 软路由侧 3 级通网验收脚本（BusyBox 兼容）
    └── win_switch_gateway.ps1              # Windows 防冲突检查 + 一键单机切旁路由/秒恢复脚本
```

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtY2FtcHVzLXZwbi1yb3V0ZXJ8bGljZW5zZT3lvIDmupDliIbkuqvvvIzmrKLov47lrabkuaDkuqTmtYHvvIzkuKXnpoHmnKrnu4/mjojmnYPllYbnlKjmiJbkuozmrKHlgJLljZY= -->
