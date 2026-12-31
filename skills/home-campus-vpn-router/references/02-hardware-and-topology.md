# Phase 1 & Phase 2 参考手册：硬件盲盒解读、选型硬门槛与联网拓扑配置

## 1. 如何读懂 `probe_router.sh` 盲盒体检单

重点提取以下 5 项，直接填入 `router-profile.json`：

1. **CPU 架构（`CPU_ARCH`）**：
   - `x86_64`：电脑芯片架构（N100/J4125 等），安装包找 `x86_64` / `amd64`。
   - `aarch64`：64 位 ARM（Radxa E20C、R2S/R4S/R5S、N1、树莓派 4/5），安装包找 `aarch64_generic` / `aarch64_cortex-a53` / `arm64`。
   - `armv7l` / `mipsel`：老旧路由器或低功耗小板，资源往往偏紧，务必严格看内存。
2. **总内存与可用内存（`RAM_TOTAL_MB` / `RAM_AVAIL_MB`）**。
3. **系统盘剩余空间（`OVERLAY_FREE_MB`）**：安装校园 VPN 客户端或网络分流管理插件主要占用 `/overlay` 或 `/` 的剩余空间。
4. **已有网络/VPN 插件（`INSTALLED_PLUGINS`）**：如果体检里已经装有对应标准 VPN 插件或管理界面，优先复用现成组件，能省一半折腾时间！
5. **当前网络接口与 DHCP 状态（`NET_INTERFACES`、`LAN_IP`、`LAN_DHCP_IGNORE`）**。

---

## 2. 工具档位硬门槛表（严禁越界强装！）

| 硬件条件 | 允许首选 | 备选 | 红线禁止 |
| :--- | :--- | :--- | :--- |
| 内存 `≥ 512MB` 且 剩余空间 `≥ 50MB` | **完整 Web 管理界面的合规标准 VPN 工具 + 完整按网段分流规则** | 轻量标准 VPN 客户端 | 无 |
| 内存 `256MB ~ 511MB` 且 剩余空间 `≥ 30MB` | **常规轻量标准 VPN 工具（精简分流规则）** | 标准协议命令行客户端（如 OpenConnect / WireGuard / OpenVPN） | 严禁开启大量冗余规则集防内存溢出 |
| 内存 `< 256MB` 或 剩余空间 `< 30MB` | **极简标准 VPN 客户端**（低占用稳定连接） | 先扩容 Overlay 存储后再装管理界面 | **严禁强装重型管理套件**（极易撑爆磁盘或启动即重启） |

---

## 3. 路线 A：单臂旁路由标准配置（默认主推，零断网风险）

### 核心原理（一句话大白话）
家里原主路由照常拨号发 Wi-Fi；软路由只拿 **1 根网线**插在主路由的 LAN 口上，当主路由旁边的一个「校园 VPN 专用门卫」。访问校内资源时由门卫自动走北大校园 VPN 隧道，日常普通网站照常走家里宽带直连；万一门卫坏了拔掉网线，全家照常上网。

### IP 规划铁律
- 先查原主路由网关，记作 `A.B.C.1`（例如 `192.168.1.1`、`192.168.31.1`、`192.168.50.1`）。
- 给软路由选一个同网段且**未被占用**的固定 IP，推荐 `A.B.C.2`（如果 `.2` 已被 NAS 或光猫占用，换 `.3`、`.250` 或 `.253`，并确保尽量避开主路由的 DHCP 自动分配池）。

### 配置方式 1：LuCI 网页界面操作（最稳、适合纯对话向导）
1. `网络 → 接口 → LAN → 修改`：
   - 协议：`静态地址`
   - IPv4 地址：`A.B.C.2`
   - 子网掩码：`255.255.255.0`
   - IPv4 网关：`A.B.C.1`（主路由 IP）
   - 自定义 DNS：`223.5.5.5`、`119.29.29.29`
2. 同一页面下方的 `DHCP 服务器`：
   - `常规设置` → **务必勾选「忽略此接口」**（彻底关闭 DHCP，防止抢主路由的活导致全家断网！）；
   - `IPv6 设置` → 将「路由通告服务」「DHCPv6 服务」「NDP 代理」全选 **已禁用**。
3. 多网口桥接整理（可选但推荐）：
   - 如果接口列表里有多余的 `WAN` / `WAN6`，可以删除它们，然后到 `网络 → 接口 → 设备 → br-lan → 配置` 中把所有物理网口（如 `eth0`、`eth1`）都勾进 `br-lan` 网桥，这样以后软路由随便插哪个网口都能通！
4. 防火墙设置（`网络 → 防火墙 → 常规设置`）：
   - `lan` 区域：入站「接受」、出站「接受」、转发「接受」；
   - **勾选 `lan` 区域的「IP 动态伪装（Masquerading）」**（解决单臂旁路由常见异步路由导致微信/App 断流或网页重置问题）；
   - 如遇到连接卡顿，可取消勾选「启用 SYN-flood 防御」与「丢弃无效数据包」。
5. 点击 **保存并应用** → 把软路由网线改插到**主路由的 LAN 口** → 电脑连回原主路由网络，浏览器访问 `http://A.B.C.2`。

### 配置方式 2：SSH UCI 标准命令（适合有终端的 Agent，操作前必须已备份！）
> **注意**：先把 `<ROUTER_IP>`（如 `192.168.X.2`）和 `<MAIN_GW>`（如 `192.168.X.1`）替换为实测确认值！执行 `reload` 后旧 SSH 会断开属正常现象，改插主路由后用新 IP 重连。

```sh
uci set network.lan.proto='static'
uci set network.lan.ipaddr='<ROUTER_IP>'
uci set network.lan.netmask='255.255.255.0'
uci set network.lan.gateway='<MAIN_GW>'
uci -q delete network.lan.dns
uci add_list network.lan.dns='223.5.5.5'
uci add_list network.lan.dns='119.29.29.29'
uci set dhcp.lan.ignore='1'
uci set dhcp.lan.ra='disabled'
uci set dhcp.lan.dhcpv6='disabled'
uci set dhcp.lan.ndp='disabled'
uci set firewall.@zone[0].masq='1'
uci commit network
uci commit dhcp
uci commit firewall
/etc/init.d/dnsmasq restart
/etc/init.d/firewall restart
/etc/init.d/network restart
```

> 校验提示：在执行 `firewall.@zone[0]` 前，Agent 应先用 `uci show firewall | grep "name='lan'"` 确认 `lan` 区域对应的确实是 `@zone[0]`，严禁盲改错误区域索引！

---

## 4. 路线 B：主路由直连模式（仅用户明确选择替代原主路由时使用）

1. **硬件硬门槛**：软路由必须具备 **≥ 2 个物理网口**（单网口设备不要当主路由）。
2. **接线拓扑**：`光猫千兆口 → 软路由 WAN 口`；`软路由 LAN 口 → 原家用路由器（切为无线 AP / 有线中继模式）或交换机`。
3. **WAN 口联网（二选一）**：
   - **稳妥方案（不改光猫）**：光猫保持原路由模式，软路由 WAN 口选 `DHCP 客户端` 自动拿到光猫给的 IP。
   - **满血方案（光猫改桥接）**：联系运营商或光猫后台改为桥接，软路由 WAN 口选 `PPPoE`，由用户在浏览器亲手填宽带账号密码拨号。
4. **LAN 口网段与 DHCP**：
   - 软路由 LAN 口网段必须和光猫**错开**（例如光猫是 `192.168.1.1`，软路由 LAN 设 `192.168.10.1`）；
   - **保持开启 LAN 口 DHCP**（不要勾选“忽略此接口”），负责给全屋分配 IP。
5. **原无线路由器改 AP**：原路由器切为「AP 模式 / 桥接模式」，只当 Wi-Fi 发射器，避免两层路由嵌套冲突。

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtY2FtcHVzLXZwbi1yb3V0ZXJ8bGljZW5zZT3lvIDmupDliIbkuqvvvIzmrKLov47lrabkuaDkuqTmtYHvvIzkuKXnpoHmnKrnu4/mjojmnYPllYbnlKjmiJbkuozmrKHlgJLljZY= -->
