---
name: mac-ai-smart-awake
description: >-
  当用户希望让 Mac / MacBook 在后台跑 Antigravity、ChatGPT / Codex 等 AI 长任务时，支持 2 分钟自动黑屏并立刻锁屏、不插电合盖也能持续干活不断网，任务完成/中断/等待人工点选时自动恢复休眠，并在电量降至 20% 时强制休眠保护电池时使用。采用免费工具 Amphetamine 6.0（Signal 信号触发器 + PowerProtect 合盖守护）+ 零依赖 Python 生命周期钩子方案。
---

# Mac AI 任务智能防休眠（锁屏/合盖续跑 + 20% 保电）

让 Mac 在跑 AI 长任务时做到**“干活绝不睡，干完立刻睡，低电强制睡”**：
- **开着 AI 但没在干活**：照常 2 分钟黑屏立即锁屏、随后休眠，合盖立刻休眠，**不白耗电**。
- **Antigravity 正在执行任务**：2 分钟照常黑屏并立刻锁屏防窥，**不插电合盖**也能持续不断网运行；一旦任务完成、出错取消，或停在选择题 `ask_question` 等你点回答，自动松开防休眠恢复正常休眠。
- **ChatGPT / Codex 正在运行**：本地 Codex 引擎走同一套 `ai-running` 钩子；同时在 Amphetamine 加一条 `Application → ChatGPT` 兜底覆盖 ChatGPT Work 云端模式（用完顺手 `Command + Q` 退出即恢复休眠）。
- **低电量双保险**：电池电量降到 **20%** 时 Amphetamine 强制结束防休眠交还系统休眠；软件异常闪退或超过 2 小时无活动也会自动释放，绝不把 Mac 卡死在不休眠状态。

## 适用前提与两条重要提醒

- **电脑端**：macOS 12 及以上（已实测兼容 macOS 26 / 27），系统自带 `/usr/bin/python3`（兼容 Python 3.9+），**无需 Homebrew 或任何第三方依赖**。
- **必备免费软件**：App Store 免费安装 **Amphetamine 6.0+**，并在其设置里安装合盖守护组件 **PowerProtect**。
- **两条重要提醒**：
  1. **沙盒限制**：Amphetamine 是 App Store 沙盒软件，系统禁止外部脚本代改它的界面设置。所以它的「触发器」与「20% 电量阈值」需要用户本人按下面步骤点选一次（约 1 分钟），AI 负责体检、部署钩子与端到端验活。
  2. **合盖散热**：不插电合盖跑长任务时，务必把 Mac 放在**桌面通风处**，**不要塞进密闭电脑包或放在被子上闷着跑**。

## 标准 5 阶段执行流程

### 阶段 1：只读环境体检

先运行体检脚本，了解用户当前电源与软件状态（纯只读，不改动任何系统设置）：

```bash
bash ./scripts/inspect_env.sh
```

重点核对以下输出：
- macOS 版本、芯片架构及 `/usr/bin/python3` 是否可用；
- `pmset -g custom` 中插电（AC Power）与电池（Battery Power）的 `displaysleep` 和 `sleep` 值；
- `sysadminctl -screenLock status` 是否已为 `immediate`；
- `Amphetamine.app` 版本（确认是否为 6.0+）及 `PowerProtect` 是否已安装并运行；
- `Antigravity.app`、`~/.gemini/config/hooks.json`、`ChatGPT.app`、`~/.codex/config.toml` 是否存在。

### 阶段 2：引导用户完成 3 处界面设置（约 1～2 分钟）

用大白话一次性引导用户完成以下 3 件事（**Amphetamine 6.0 为英文界面**，务必附上精确英文按钮名）：

1. **安装并启动 `Amphetamine` + `PowerProtect`**：
   - 在 Mac App Store 搜索免费安装 **`Amphetamine`**（图标是一颗小药丸），打开一次。
   - 点菜单栏小药丸 → **`Settings…`** → 左侧 **`Extensions`** → 安装/开启 **`PowerProtect`**（用于电池合盖模式稳定保持唤醒）；若 macOS 提示在「系统设置 → 通用 → 登录项与扩展」允许，点允许。
2. **在 Mac 系统把「黑屏后要求输密码」改为「立即」**：
   - 打开 **系统设置 → 锁定屏幕**（或运行 `open "x-apple.systempreferences:com.apple.Lock-Screen-Settings.extension"`）；
   - 将 **「在屏幕保护程序开始或显示器关闭后要求输入密码」** 改为 **`立即`**。
3. **在 `Amphetamine` → `Settings…` 完成 3 处勾选**：
   - 左侧 **`General`**：勾选 **`Launch at login`**（开机自启）。
   - 左侧 **`Session Defaults`**：
     - 开启 **`End the session when the battery is below`** → 设为 **`20%`**；
     - 点开 **`Closed-Display Mode`**（合盖模式），确认启用并把**合盖模式里单独的低电量保护**也设为 **`20%`**（6.0 有这两处独立的电量阈值，必须都设！）。
   - 左侧 **`Triggers`** → 点右侧 **`Add Trigger…`** 新建触发器：
     - **触发器 1（必建，精准管 Antigravity 及本地 Codex）**：
       - 顶部 **`Name`** 填：**`Antigravity AI`**
       - 点左下角 **`+ Add condition`** → 选 **`Signal`**（`Switched by a script, link or tool`）
       - **`Signal`** 输入框精确填 **`ai-running`**（全小写带横杠），右侧保持 **`is on`**
       - **`Counts as off after`** 设为 **`5`**，单位 **`minutes`**
       - 切到顶部 **`Session`** 页签：**关闭 `Keep display awake`**（让屏幕照常 2 分钟黑屏锁屏）、**开启 `Closed-Display Mode`**（允许电池合盖续跑）
       - 点右下角 **`Save`**
     - **触发器 2（可选，若用 ChatGPT / Work 模式建议加上）**：
       - 再点一次 **`Add Trigger…`**，顶部 **`Name`** 填 **`ChatGPT`**
       - 点 **`+ Add condition`** → 选第一项 **`Application`**（`An app is running`）→ 选中 **`ChatGPT`**
       - 切到 **`Session`** 页签：**关闭 `Keep display awake`**、**开启 `Closed-Display Mode`**
       - 点 **`Save`**（以后用完 ChatGPT 顺手 `Command + Q` 退出，电脑就自动恢复休眠）

### 阶段 3：一键安装联动脚本与全局钩子

用户确认完成阶段 2 后，执行安装脚本（会自动备份原有配置、绝不覆盖用户已有的其他钩子）：

- **仅配 Antigravity**（推荐大多数用户）：
  ```bash
  bash ./scripts/install.sh
  ```
- **同时接入本地 Codex 引擎钩子**（若同时使用 ChatGPT / Codex 桌面端本地项目模式）：
  ```bash
  bash ./scripts/install.sh --with-codex
  ```

安装脚本会完成：
1. 部署 `~/.gemini/config/scripts/amphetamine-hook.py` 并赋予执行权限、`py_compile` 校验；
2. 安全合并 `amphetamine-ai-awake` 钩子段至 `~/.gemini/config/hooks.json`（挂载 `PreInvocation`、`PreToolUse`、`PostToolUse`、`Stop`）；
3. 若加了 `--with-codex` 且存在 `~/.codex/config.toml`，先备份再幂等追加 `[[hooks.*]]` 钩子段；
4. 校验 JSON 语法无误。

> 提示：全局 `hooks.json` 会在**新开的 Antigravity 对话**或重启 Antigravity 后加载生效；若改了 `~/.codex/config.toml`，需按 `Command + Q` 重启 ChatGPT/Codex 后生效。

### 阶段 4：端到端自动验收 + 30 秒肉眼实测

1. **运行自动化验收脚本**：
   ```bash
   bash ./scripts/verify.sh
   ```
   确认输出全部 `[PASS]`（锁屏 `immediate`、Amphetamine 与 PowerProtect 运行中、`ai-running` 信号开启后 `display sleep allowed = true` + `closed display mode enabled = true` + `pmset SleepDisabled = 1`、关闭后正常释放或由 `ChatGPT` 触发器接管、`ask_question` 暂停/恢复与 Codex 模式单测全绿、无测试残留）。
   - 若首次调用 `osascript` 出现 `-1743` 或弹窗提示“允许控制 Amphetamine”，请用户在 **「系统设置 → 隐私与安全性 → 自动化」** 里勾选允许。
2. **引导用户花 30 秒肉眼确认**：
   - 在 Antigravity 发一个耗时 15 秒的小任务（如让终端跑 `sleep 15 && echo ok`）；
   - 观察右上角菜单栏 Amphetamine **小药丸自动亮起**，期间按 Touch ID 锁屏或合盖 10 秒再打开，任务顺利完成；
   - 回复结束 2～3 秒后小药丸**自动熄灭**（若开着 ChatGPT 且配了触发器 2，先 `Command + Q` 退出 ChatGPT 即可看到熄灭）。

如遇异常（小药丸不亮、一直不灭、合盖秒睡等），立即查阅 [troubleshooting.md](./references/troubleshooting.md)。

### 阶段 5：日常使用速查与卸载

- **查看实时状态**：
  ```bash
  /usr/bin/python3 "$HOME/.gemini/config/scripts/amphetamine-hook.py" --status
  ```
- **日常心智模型**：
  - Antigravity 干活 → 自动亮起，锁屏/合盖照跑；干完/停在选择题等你 → 自动熄灭恢复休眠。
  - ChatGPT（含 Work/Codex）→ 开着就罩住，不用时顺手 `Command + Q` 退出。
  - 低电量 20% → Amphetamine 自动退出防休眠，Mac 随后休眠保电。
- **一键彻底卸载**（会自动备份并只移除本方案写入的配置段，保留其他钩子）：
  ```bash
  bash ./scripts/uninstall.sh
  ```

## 目录结构

```text
mac-ai-smart-awake/
├── SKILL.md                        # 主工作流说明（本文件）
├── scripts/
│   ├── amphetamine-hook.py         # 零依赖 Python 3.9+ 联动与心跳脚本
│   ├── inspect_env.sh              # 只读环境体检脚本
│   ├── install.sh                  # 一键安全安装与配置合并脚本
│   ├── verify.sh                   # 端到端自动验收脚本
│   └── uninstall.sh                # 一键干净卸载脚本
└── references/
    └── troubleshooting.md          # 高频踩坑与急救排障手册
```

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPW1hYy1haS1zbWFydC1hd2FrZXxsaWNlbnNlPeW8gOa6kOWIhuS6q++8jOasoui/juWtpuS5oOS6pOa1ge+8jOS4peemgeacque7j+aOiOadg+WVhueUqOaIluS6jOasoeWAkuWNlg== -->
