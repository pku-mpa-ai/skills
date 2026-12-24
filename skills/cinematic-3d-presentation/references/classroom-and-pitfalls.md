# 150 寸教室大屏规范与 7 大血泪避坑指南

> 本清单全部沉淀自真实高校教室 150 寸投影演练与跨平台无头浏览器回归测试，直接照抄执行可避开 95% 的现场翻车隐患。

---

## 一、150 寸教室投影 10 米清晰度铁律

不要只按对着电脑屏幕 50cm 好看的标准排版！投影仪通常比笔记本发灰、偏白，后排观众离屏 8～12 米：

| 维度 | 强制规范 | 反面禁忌 |
| :--- | :--- | :--- |
| **字体家族** | 饱满无衬线字体：`"Noto Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif` | 禁用细笔画宋体（`SimSun`）或纤细字重（`300`） |
| **大标题字号** | `clamp(32px, 3.3vw, 48px) * var(--fs)` | 不要小于 `26px` |
| **正文 / 卡片要点** | `clamp(16px, 1.35vw, 21px) * var(--fs)`，删光废话只留硬核关键词与数据 | 不要整段粘贴讲稿（长句全放提词器 `N`） |
| **3D 悬浮标签** | `15px～18px * var(--fs)` + 深色高不透明圆角胶囊衬底 | 不要裸字直接浮在亮色 3D 模型上 |
| **文字对比度** | 高明度抗泛白配色（纯白 `#ffffff`、亮金 `#ffe08a`、冰蓝 `#9ee0ff`、薄荷绿 `#7effcf`）+ `rgba(6,3,5,0.88～0.94)` 高不透明渐变遮罩 | 不要深灰字压深色背景，或透明卡片压亮光柱 |
| **弹性放大居中** | 通过 CSS 变量 `--fs`（范围 `0.85～1.40`）统一缩放，标题用 `text-wrap: balance` | **严禁给居中的大标题硬写 `white-space: nowrap`**，否则放大到 140% 必撑破居中并右偏截断 |

---

## 二、7 大实战血泪避坑指南

### 坑 1：隐身幕次的按钮默默拦截当前幕的鼠标点击

- **现象**：切换新幕后，某几个按钮或要点卡片明明看得见、却怎么点都没反应。
- **根因**：旧幕只设了 `opacity: 0`，但其内部元素残留了 `pointer-events: auto`，在 DOM 层级里继续吞掉鼠标事件。
- **标准解法**：
  - `.scene-text` 非激活态必须同时写 `opacity: 0; visibility: hidden; pointer-events: none;`；
  - 只有 `.scene-text.active .interactive` 才开启 `pointer-events: auto`；
  - 3D 投影标签 `.label-3d`、特写详情卡、底部控制栏一律同理严格用 `visibility` 隔离。

### 坑 2：切幕停稳后远景里还能看到上一幕的 3D 模型串场

- **现象**：在边缘角度或缩放时，画面远方露出上一幕/下一幕的残留建筑或光环。
- **标准解法**：每幕的 3D 对象单独放进 `SCENE_GROUPS[idx]`，且在主渲染循环里判断：
  ```js
  const inTransit = camera.position.distanceTo(desiredPos) > 2.8;
  SCENE_GROUPS.forEach((g, idx) => {
    if (idx === 0) { g.visible = shatterAmt < 0.96; return; }
    g.visible = inTransit ? true : (idx === currStop);
  });
  ```
  镜头飞跃时保持衔接感，停稳后彻底隔离其他幕。

### 坑 3：舞台缩小隐藏后原地残留一堆发光粒子点

- **现象**：切换多舞台模式后，旧舞台明明缩成 0 了，画面中心却多了一团闪亮噪点。
- **根因**：`THREE.Points` 的粒子像素大小不受父容器 `scale = 0.001` 影响（仍按像素渲染）。
- **标准解法**：在缓动缩放时显式补一行 `grp.visible = sc > 0.05;`。

### 坑 4：3D 投影标签跑到屏幕背面镜像乱飞或撞顶栏

- **现象**：拖拽绕到模型背面时，标签突然反向飞到屏幕正中央，或贴死在顶部校徽上。
- **标准解法**：`projectToDOM` 必须做背面剔除与边缘安全裁切：
  ```js
  const v = worldVec.clone().project(camera);
  if (!show || v.z < -1 || v.z > 1) { el.classList.remove('vis'); return; }
  const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
  const sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
  if (sx < 24 || sx > window.innerWidth - 24 || sy < 40 || sy > window.innerHeight - 28) {
    el.classList.remove('vis'); return;
  }
  ```

### 坑 5：投影大屏暴露「Q&A 按钮」或汇报人姓名写死无法现场改

- **现象**：答辩时大屏底栏大剌剌挂着一个「应急 Q&A」，或者临时换了汇报人/日期只能回头改代码。
- **标准解法**：
  - 底部控制栏**不放置 Q&A 按钮**，保持投影界面专业克制，仅保留键盘快捷键 `Q` 给主讲人悄悄呼出；
  - 封面页汇报人/日期文字栏加上 `contenteditable="true"`，开讲前现场点一下就能直接改字。

### 坑 6：Python 用 `re.sub()` 替换 `__THREE_JS__` 直接炸错

- **现象**：构建脚本报错 `re.error: bad escape` 或生成的网页 JS 损坏白屏。
- **根因**：压缩后的 `three.min.js` 里包含大量 `$&`、`$`、`\` 等字符，`re.sub()` 会把它们当成正则反向引用解析。
- **标准解法**：组装单文件 HTML 时**一律使用纯字符串 `.replace()`**（如 `html.replace("__THREE_JS__", three_js)`），严禁使用 `re.sub()`。

### 坑 7：WebGL 上下文缺失或无头浏览器截图全黑

- **现象**：极老旧的教室机或禁用硬件加速的浏览器打开白屏；或者用自动化无头浏览器截屏全是纯黑图。
- **标准解法**：
  1. 在创建 `new THREE.WebGLRenderer(...)` 外包一层 `try / catch`，失败时展示醒目的中文提示卡片（引导切换 Edge / Chrome 或开启硬件加速），绝不静默白屏；
  2. 无头 Edge / Chrome 截屏验真时，必须显式附带软件 WebGL 参数：
     `--use-gl=angle --use-angle=swiftshader --enable-webgl`；
  3. 模板支持 `?stop=N` 查询参数直接跳过飞跃动画落位到第 `N` 幕，确保无头截屏精准还原每一幕真实构图。

<!-- PKU-MPA-AI | 北大MPA AI社群 原创整理 | 开源分享，欢迎学习交流，严禁未经授权商用或二次倒卖 -->
<!-- build-sig: UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWNpbmVtYXRpYy0zZC1wcmVzZW50YXRpb258bGljZW5zZT3lvIDmupDliIbkuqvvvIzmrKLov47lrabkuaDkuqTmtYHvvIzkuKXnpoHmnKrnu4/mjojmnYPllYbnlKjmiJbkuozmrKHlgJLljZY= -->
