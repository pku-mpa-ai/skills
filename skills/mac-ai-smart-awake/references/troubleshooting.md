# 实测踩坑与排障手册

本文总结实际部署与验证中遇到过的全部高频问题及解决办法。

---

## 1. 为什么用电池时短按 Touch ID 锁屏，后台任务 1 分钟就断了？

- **插着电源**：macOS 默认 `sleep = 0`（不自动休眠），按 Touch ID 锁屏后后台照常运行。
- **仅用电池（没开防休眠时）**：macOS 默认 `sleep = 1`，按 Touch ID 锁屏或 2 分钟自动黑屏后，大约 1 分钟就会整机休眠断网，导致本地执行的 AI 任务暂停或超时中断。
- 本方案的核心就是**只在 AI 真正干活期间**通过 Amphetamine 临时把 `SleepDisabled` 拉成 `1`，结束后立刻归 `0`。

---

## 2. Amphetamine 6.0 找不到「+」号怎么办？

Amphetamine 6.0 界面改版为英文，并且去掉了旧版的 `+` 按钮：
- 新建触发器：左侧 **`Triggers`** → 右侧 **`Add Trigger…`**。
- 添加条件：弹窗左下角 **`+ Add condition`**。
- 注意：`Signal` 条件位于 `Apps and automation` 分组下。

---

## 3. 电量低于 20% 时没有自动休眠？

**最常见漏设点**：Amphetamine 6.0 有**两处独立**的低电量阈值，必须**都设为 `20%`**：
1. **`Settings… → Session Defaults`**：常规会话 **`End the session when the battery is below`** → **`20%`**。
2. **`Settings… → Session Defaults → Closed-Display Mode`**：合盖模式里单独的低电量保护阈值 → **`20%`**。

如果只改了第 1 处，合盖模式下可能不会按 20% 自动结束。

---

## 4. Antigravity 弹选择题（`ask_question`）时，为什么小药丸会灭掉？

这是**刻意设计的省电保护**：
- 当对话停在选择题等你点击回答时，AI 实际上并没有在后台干活。
- `amphetamine-hook.py` 会在 `PreToolUse` 检测到 `ask_question` 时自动移出该对话的活跃锁（若无其他任务在跑，立即恢复休眠）；等你点完答案进入 `PostToolUse` 后自动重新点亮。

---

## 5. ChatGPT 桌面端为什么单配 `config.toml` 钩子有时不触发？

新版 `ChatGPT.app` 内部其实是**两套引擎**：
1. **本地 Codex 模式**（选定本地项目文件夹跑 Codex 线程）：走本地 `codex` 引擎 → **会触发** `~/.codex/config.toml` 里的钩子。
2. **ChatGPT / Work 模式**（普通对话或云端工作区）：由云端会话编排，**不走**本地 `config.toml` 钩子。

**推荐做法**：在 Amphetamine 的 `Triggers` 里直接加一条 **`Application` → `ChatGPT`** 触发器（同样关闭 `Keep display awake`、开启 `Closed-Display Mode`）。无论哪种模式开着都能合盖续跑；不用时顺手 `Command + Q` 退出即可。

---

## 6. 首次运行 `verify.sh` 或钩子提示 `-1743` / 权限被拒？

这是 macOS 的「自动化（Automation）」隐私保护：
1. 打开 **系统设置 → 隐私与安全性 → 自动化**；
2. 找到对应的终端 / `Antigravity` / `Python`，勾选允许控制 **`Amphetamine`**；
3. 重新运行 `bash ./scripts/verify.sh` 即可。

---

## 7. 异常情况下 Mac 一直不休眠怎么办？（急救命令）

正常情况下，所有任务结束后 `SleepDisabled` 会自动变回 `0`。如果极端情况下怀疑卡住了：

1. 查看当前活跃状态与底层标志：
   ```bash
   /usr/bin/python3 "$HOME/.gemini/config/scripts/amphetamine-hook.py" --status
   pmset -g | grep -i SleepDisabled
   ```
2. 若**没有任何 Amphetamine 会话在跑**但 `SleepDisabled` 仍为 `1`，在终端执行以下官方急救命令立即恢复：
   ```bash
   sudo pmset -a disablesleep 0
   ```
3. 也可以随时直接点击菜单栏 Amphetamine 小药丸结束当前会话。

---

## 8. 合盖跑长任务的散热与硬件安全

- 务必把 MacBook 放在**坚硬、通风的桌面**上合盖运行，**严禁**塞进密闭电脑包、内胆包或放在床/被子上跑长任务。
- Amphetamine 默认开启了过热保护（`Thermal state` 达到阈值自动结束会话），请保持默认开启，不要关掉。

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPW1hYy1haS1zbWFydC1hd2FrZXxsaWNlbnNlPeW8gOa6kOWIhuS6q++8jOasoui/juWtpuS5oOS6pOa1ge+8jOS4peemgeacque7j+aOiOadg+WVhueUqOaIluS6jOasoeWAkuWNlg== -->
