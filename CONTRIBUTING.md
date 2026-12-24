# 北大MPA AI社群 · 开源投稿与共建指南

欢迎把你自己打磨出来的实用 **AI Skill、自动化脚本、提示词模板、离线网页工具或开源项目** 分享到社群官方库！

> **先说最重要的一件事：完全不用借号，也绝不需要任何人的密码！**  
> GitHub 天生就是让每个人**用自己的账号交稿、由管理员审核放行**的。审核通过后，你的成果会收录进官方库并署名；走标准开源路径（PR）合并的同学，头像还会自动挂上仓库首页的 **Contributors（贡献者墙）**！

---

## 方式一：零门槛网页表单投稿（不懂代码首选 · 1 分钟搞定）

1. 用你**自己的 GitHub 账号**登录，点开 [**一键投稿入口**](https://github.com/pku-mpa-ai/skills/issues/new/choose)。
2. 选择 **「📮 投稿分享我的 AI Skill / 开源工具」**。
3. 像填问卷一样写清楚：工具叫什么、解决什么痛点、适用 Windows 还是 Mac。
4. 在「使用步骤、亮点与文件附件」输入框里，**直接把打包好的 `.zip` / `.pdf` / 截图拖进去**（会自动上传），或者贴上你自己的 GitHub 仓库链接。
5. 勾选底部的隐私与开源自检，点绿色按钮 **Submit new issue** 就交稿完成啦！管理员审核后会帮你整理入库并署名。

---

## 方式二：标准开源协作 Fork + Pull Request（有 AI 助手最省事）

如果你已经会用 **Antigravity / Claude Code / Codex / Cursor**，这是最标准的开源做法：

1. **Fork（复印一份）**：点击本仓库右上角 **`Fork`**，把 `pku-mpa-ai/skills` 复印一份到你自己的 GitHub 名下。
2. **放入工具**：按现有目录规范放入你脱敏后的文件：
   - Skill 源码：`skills/<工具英文短名>/`（建议包含 `SKILL.md`）
   - 中文说明 PDF（可选）：`docs/<中文说明名>.pdf`
   - 一体化 ZIP（可选）：`releases/<工具英文短名>-skill.zip`
   - 在 `README.md` 表格里追加一行（也可以只放源码，管理员合并时帮你补表格）。
3. **跑一遍隐私自查**（见下方 3 条红线）。
4. **提 Pull Request（交卷申请合并）**：回到你自己的仓库点 **`Contribute → Open pull request`**，写一句简介提交即可。管理员审核通过点合并，就正式上线官方库并展示你的贡献者头像！

### 💡 直接复制给你的 AI 助手，让它帮你自动投稿

```text
请帮我把当前做好的工具整理并提交 PR 到北大MPA AI社群开源仓库（https://github.com/pku-mpa-ai/skills）：
1. 先按 CONTRIBUTING.md 的 3 条脱敏清单做全量隐私扫描，去掉所有个人路径、API Key、密码、邮箱和未授权真实姓名；
2. 按照 skills/<工具英文短名>/ 的标准目录结构整理好 SKILL.md 与说明文档；
3. 引导我用自己的 GitHub 账号 Fork 后推送并提交 Pull Request（不要改动他人的已有工具）。
```

---

## 投稿前必看：3 条脱敏安全红线

为了保护你自己和他人的隐私，提交前务必确认 **0 命中**：

1. **严禁包含敏感凭证**：密码、API Key、Token、Cookie、私钥、热点明文密码等一律不准放进代码或截图。
2. **严禁暴露本机真实路径与私有账号**：如 `C:\Users\你的名字\...`、`/Users/你的名字/...`、个人邮箱、真实学号、手机号、设备 MAC 地址等，请统一改成通用占位符（如 `~/.gemini/...` 或 `<你的目录>`）。
3. **严禁包含未授权的他人隐私或内部业务资料**：涉及同事/搭档/老师真实姓名、课堂内部数据或单位非公开业务的内容，请先脱敏或替换为通用示例。

---

## 长期共建招募

如果后续想一起维护仓库、帮忙整理大家的投稿，可以在群里联系管理员，把你**自己的 GitHub 账号**加入协作者（Collaborators），同样全程无需共享任何账号密码。

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWNvbnRyaWJ1dGluZy1ndWlkZXxsaWNlbnNlPeW8gOa6kOWIhuS6q++8jOasoui/juWtpuS5oOS6pOa1ge+8jOS4peemgeacque7j+aOiOadg+WVhueUqOaIluS6jOasoeWAkuWNlg== -->
