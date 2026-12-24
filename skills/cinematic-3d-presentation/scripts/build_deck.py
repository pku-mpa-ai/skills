# -*- coding: utf-8 -*-
"""
电影级真 3D 交互演讲 HTML 生成器（零第三方依赖，仅用 Python 3.8+ 标准库）
功能：
  1. 将 JSON 配置文件 + 内联 Three.js 引擎 + 可选自定义 Logo 打包为 100% 离线单文件 HTML；
  2. 支持 4 套高定主题：crimson-gold / indigo-cyan / emerald-gold / obsidian-amber；
  3. 严禁使用 re.sub 替换 JS 代码，统一采用安全纯字符串 .replace()；
  4. 提供 --check-only 静态体检与 --dump-sample-config 导出示范配置。
"""

import argparse
import base64
import json
import mimetypes
import os
import re
import sys

_BUILD_SIG = "UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWNpbmVtYXRpYy0zZC1wcmVzZW50YXRpb258bGljZW5zZT3lvIDmupDliIbkuqvvvIzmrKLov47lrabkuaDkuqTmtYHvvIzkuKXnpoHmnKrnu4/mjojmnYPllYbnlKjmiJbkuozmrKHlgJLljZY="

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SKILL_ROOT = os.path.dirname(SCRIPT_DIR)
DEFAULT_TEMPLATE = os.path.join(SCRIPT_DIR, "deck_template.html")
DEFAULT_THREE_JS = os.path.join(SKILL_ROOT, "assets", "three.min.js")

SAMPLE_CONFIG = {
    "theme": "crimson-gold",
    "meta": {
        "title": "人工智能赋能公共服务数字化转型",
        "brandName": "公共管理创新研讨",
        "topTag": "DIGITAL GOVERNANCE · 3D EDITION",
        "boringTitle": "人工智能赋能公共服务数字化转型",
        "boringBullets": [
            "•  一、公共服务数字化演进阶段与总体规模",
            "•  二、区域数字化成熟度差异横向对比",
            "•  三、基层落地阻力机制与动态推演模型",
            "•  四、分阶段治理优化路径与政策建议",
        ],
        "boringFooter": "示例汇报组   |   2026 年 12 月   |   第 1 页 / 共 18 页",
    },
    "cover": {
        "kicker": "PUBLIC GOVERNANCE · 3D INTERACTIVE DECK",
        "titleHtml": "人工智能赋能<br><span class='hl'>公共服务数字化转型</span>",
        "subtitle": "从“多头跑腿”到“一网通办”：用真 3D 数据剧场拆解演进脉络、区域差异与破局机制",
        "presenter": "主讲团队（现场可点击改字）",
        "date": "2026 年 12 月 · 示范样板",
        "metrics": [
            {"value": "4 阶段", "label": "演进时间轴"},
            {"value": "96%", "label": "示范事项网办率"},
            {"value": "100%", "label": "单文件离线运行"},
        ],
    },
    "timeline": {
        "kicker": "01 · 演进脉络",
        "titleHtml": "公共服务数字化的 <span class='hl'>五大关键跃迁</span>",
        "subtitle": "点击任意水晶柱标签可推近特写；点击底部按钮展开核心体量看板（示例演示数据）",
        "nodes": [
            {
                "year": "阶段 1",
                "short": "窗口电子化",
                "title": "部门内部单机录入与档案数字化",
                "tag": "信息化起步",
                "detail": "各部门分别采购业务系统，纸质台账转向电子存档，但横向数据仍处于“各自建库、互不联通”的孤岛状态。",
            },
            {
                "year": "阶段 2",
                "short": "门户上网",
                "title": "政务服务大厅与在线申请入口统一",
                "tag": "渠道整合",
                "detail": "办事指南与申报表单搬上互联网，群众可在线预约排号，但材料核验与跨部门审批仍依赖线下流转。",
            },
            {
                "year": "阶段 3",
                "short": "一网通办",
                "title": "数据共享交换平台打通高频事项",
                "tag": "流程再造",
                "detail": "电子证照互认与并联审批大幅压缩提交材料，部分标准化高频事项实现“最多跑一次”乃至“零跑动”。",
            },
            {
                "year": "阶段 4",
                "short": "智能辅办",
                "title": "大模型与知识图谱赋能主动服务",
                "tag": "智能升级",
                "detail": "面向办事人提供自然语言导办与材料预审，面向基层工作人员辅助归档核验，显著降低沟通与等待成本。",
            },
            {
                "year": "阶段 5",
                "short": "无感智办",
                "title": "跨区域协同与免申即享常态化",
                "tag": "治理协同",
                "detail": "依托统一标准与跨区信用互认，围绕生命周期主动推送政策红利，从“人找服务”迈向“服务找人”。",
            },
        ],
        "kpiPanel": {
            "title": "数字化转型示范成效总览（演示示例指标）",
            "topCards": [
                {"value": "3.4 倍", "label": "高频事项审批提速", "sub": "流程并联优化后平均时限对比"},
                {"value": "68%", "label": "重复提交材料压减", "sub": "电子证照自动调用核验"},
                {"value": "94.2%", "label": "群众线上满意度", "sub": "匿名评价闭环追踪（示例）"},
            ],
            "bars": [
                {"label": "跨部门数据共享覆盖率", "value": "82%", "pct": 82, "sub": "核心高频目录已完成标准化对接"},
                {"label": "适老化与无障碍改造完成率", "value": "74%", "pct": 74, "sub": "大字版、语音引导与线下帮办并轨"},
            ],
        },
    },
    "comparison": {
        "kicker": "02 · 区域对比",
        "titleHtml": "区域数字化成熟度 <span class='hl'>横向分布（示例）</span>",
        "subtitle": "鼠标悬停或点击柱体查看解读，支持 360° 拖拽与滚轮缩放；全息光幕为样本均值",
        "unit": " 分",
        "averageValue": 74,
        "averageLabel": "样本均值 74 分",
        "items": [
            {"name": "东部枢纽 A", "value": 91, "note": "跨部门底座完善，主动推送与智能导办应用领先。"},
            {"name": "东部省会 B", "value": 86, "note": "政务服务评价闭环成熟，高频事项全程网办率高。"},
            {"name": "中部中心 C", "value": 78, "note": "流程再造进展较快，正补齐跨省协同接口短板。"},
            {"name": "西南示范 D", "value": 75, "note": "场景化特色鲜明，贴合均值水平。"},
            {"name": "北部城市 E", "value": 68, "note": "基础设施齐全，但历史数据清洗与口径统一仍待推进。"},
            {"name": "西部地市 F", "value": 61, "note": "基层数字化运维人才偏紧，需区域统筹共享能力。"},
            {"name": "县域试点 G", "value": 59, "note": "更依赖上级统一平台下沉与轻量化标准工具包。"},
        ],
    },
    "simulation": {
        "kicker": "03 · 机制推演",
        "titleHtml": "制度摩擦成本如何决定 <span class='hl'>协同效率</span>？",
        "panelTitle": "三大核心阻滞机制",
        "sliderLabel": "制度与合规摩擦成本",
        "originLabel": "供给端 / 原始部门",
        "targetLabel": "服务端 / 跨区协同",
        "mechanisms": [
            {
                "title": "① 数据标准碎片化",
                "brief": "字段口径与权限规范不一",
                "chain": ["各自建库", "接口难对齐", "共享成本飙升"],
                "detail": "当不同部门对同一业务对象的定义和校验规则不一致时，AI 模型即便能力强，也难以直接实现跨系统调用与自动化核验。",
            },
            {
                "title": "② 权责不对等顾虑",
                "brief": "数据出错谁来担责缺乏边界",
                "chain": ["责任模糊", "宁保守勿放开", "流程回退线下"],
                "detail": "在缺乏容错清单与审计溯源机制时，业务经办人往往倾向于保留纸质复印件与人工复核，导致“线上跑一遍、线下再跑一遍”。",
            },
            {
                "title": "③ 运维能力鸿沟",
                "brief": "基层缺乏持续迭代资源",
                "chain": ["重建设轻运维", "问题响应慢", "使用体验滑坡"],
                "detail": "智能服务不是一锤子买卖；若缺乏统一的知识库更新与轻量化运维托管，基层窗口很快会出现“答非所问”和员工弃用。",
            },
        ],
    },
    "conclusion": {
        "kicker": "04 · 结论与路线图",
        "titleHtml": "以<span class='hl'>降摩擦、重协同、守底线</span>推进落地",
        "subtitle": "从“单点技术演示”转向“可复制、可审计、有温度”的公共服务长效机制",
        "roadmap": [
            {
                "phase": "短期 · 0～6 个月",
                "title": "统一口径与快赢试点",
                "detail": "先抓 10 个高频痛点事项建立统一字段词典与 AI 辅助预审清单，确保人工兜底和清晰留痕。",
            },
            {
                "phase": "中期 · 6～18 个月",
                "title": "共享中枢与权责清单",
                "detail": "搭建跨部门统一能力池与审计追踪机制，明确数据提供方、使用方与复核方的权责边界。",
            },
            {
                "phase": "长期 · 18 个月+",
                "title": "普惠下沉与人机协同",
                "detail": "向上沉淀标准工具包赋能基层，向下保留线下暖心帮办通道，做到效率提升与公平包容并行。",
            },
        ],
        "sourceNote": "注：本示范样板采用通用演示结构与示例数值，实际正式汇报时请替换为核实后的官方权威统计数据。",
    },
    "notes": [
        {"tag": "Stop 0 · 破壁彩蛋", "time": "建议 10 秒", "text": "先停在这张传统的白底 PPT 上 2 秒，笑着说：“正式开始前，我们先打破沉闷的静态幻灯片——” 按 → 键炸裂入场！"},
        {"tag": "Stop 1 · 封面总览", "time": "建议 30 秒", "text": "简洁亮出核心主题与 3 个关键指标，直接告诉听众今天用 4 幕 3D 交互场景讲清楚什么问题。"},
        {"tag": "Stop 2 · 演进脉络", "time": "建议 1 分 20 秒", "text": "逐一点开 2～3 根代表性水晶柱拉近特写，最后点击「展开核心体量看板」收束总规模与成效。"},
        {"tag": "Stop 3 · 区域对比", "time": "建议 1 分钟", "text": "悬停或点击最高柱与最低柱做反差解读，拖动 360° 让全场看清全息均值光幕上下的分布差异。"},
        {"tag": "Stop 4 · 机制推演", "time": "建议 1 分 30 秒", "text": "依次点击左侧三条阻滞机制展开因果链，再慢拉底部滑块展示“摩擦升高→车队逐渐减速→临界锁死”的动态过程。"},
        {"tag": "Stop 5 · 结论路线图", "time": "建议 50 秒", "text": "用短中长期三步走稳稳收尾；如需现场查备查题，可轻按键盘 Q 键悄悄唤出应急 Q&A。"},
    ],
    "qa": [
        {
            "q": "Q1：如果现场电脑没网，这个 3D 演讲网页还能打开吗？",
            "short": "100% 可以！Zero 外部依赖。",
            "detail": "Three.js 引擎与图标已全部内联在这个单一 .html 文件里，U 盘拷走双击用 Edge/Chrome 就能全功能离线演示。",
        },
        {
            "q": "Q2：教室后排同学看不清字怎么办？",
            "short": "随时点右侧 A+ 按钮放大字号。",
            "detail": "页面所有标题、卡片与 3D 悬浮标签均绑定全局缩放变量 --fs，最高可放大至 140% 且保持弹性居中不截断。",
        },
        {
            "q": "Q3：演示中途想跳回某一幕或看提词稿怎么操作？",
            "short": "按 G 键打开全局目录，按 N 键开关提词器。",
            "detail": "也可直接按 0 键一键复位相机视角与字号，或按 Esc 关闭任意弹出窗口。",
        },
    ],
}


def load_logo_data_url(logo_path: str) -> str:
    """将本地 PNG/SVG/JPG 图片编码为可离线内联的 Data URL。"""
    if not os.path.isfile(logo_path):
        raise FileNotFoundError(f"找不到 Logo 文件: {logo_path}")
    mime, _ = mimetypes.guess_type(logo_path)
    if not mime:
        ext = os.path.splitext(logo_path)[1].lower()
        mime = "image/svg+xml" if ext == ".svg" else "image/png"
    with open(logo_path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")
    return f"data:{mime};base64,{b64}"


def check_html(html_path: str) -> int:
    """只读静态体检：零外部依赖、已内联 Three.js、无残余占位符。"""
    if not os.path.isfile(html_path):
        print(f"[FAIL] 文件不存在: {html_path}")
        return 1
    with open(html_path, "r", encoding="utf-8") as f:
        content = f.read()

    checks = []
    size_kb = os.path.getsize(html_path) / 1024
    checks.append(("UTF-8 文件可读且体积正常 (>100KB)", size_kb > 100, f"{size_kb:.1f} KB"))

    ext_script = re.findall(r'<script[^>]+src=["\']https?://[^"\']+["\']', content, re.I)
    ext_link = re.findall(r'<link[^>]+href=["\']https?://[^"\']+["\']', content, re.I)
    checks.append(("零外部 HTTP(S) <script> 依赖", len(ext_script) == 0, f"命中 {len(ext_script)}"))
    checks.append(("零外部 HTTP(S) <link> 依赖", len(ext_link) == 0, f"命中 {len(ext_link)}"))
    checks.append(("已完整内联 Three.js 渲染引擎", "WebGLRenderer" in content, "已内联" if "WebGLRenderer" in content else "缺失"))
    checks.append(("无残余占位符 __THREE_JS__", "__THREE_JS__" not in content, "干净" if "__THREE_JS__" not in content else "残留"))
    checks.append(("无残余占位符 __CONFIG_JSON__", "__CONFIG_JSON__" not in content, "干净" if "__CONFIG_JSON__" not in content else "残留"))
    checks.append(("包含溯源暗水印 _BUILD_SIG", _BUILD_SIG in content, "存在" if _BUILD_SIG in content else "缺失"))

    failed = 0
    print(f"=== 静态体检报告: {os.path.basename(html_path)} ===")
    for name, ok, info in checks:
        print(f"[{'PASS' if ok else 'FAIL'}] {name} ({info})")
        if not ok:
            failed += 1
    return 1 if failed else 0


def build_html(args) -> int:
    if args.config:
        with open(args.config, "r", encoding="utf-8") as f:
            config = json.load(f)
    else:
        config = json.loads(json.dumps(SAMPLE_CONFIG, ensure_ascii=False))

    if args.theme:
        config["theme"] = args.theme
    if args.logo:
        config.setdefault("meta", {})["logoDataUrl"] = load_logo_data_url(args.logo)

    with open(args.template, "r", encoding="utf-8") as f:
        template = f.read()
    with open(args.three_js, "r", encoding="utf-8") as f:
        three_js = f.read()

    # 严格防止 JSON 中出现 </script> 提前闭合 HTML 标签
    cfg_json = json.dumps(config, ensure_ascii=False).replace("</", "<\\/")

    # 铁律：严禁使用 re.sub 替换 minified JS，必须用纯字符串 .replace()
    output_html = (
        template
        .replace("__THREE_JS__", three_js)
        .replace("__CONFIG_JSON__", cfg_json)
    )

    out_dir = os.path.dirname(os.path.abspath(args.output))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    with open(args.output, "w", encoding="utf-8", newline="\n") as f:
        f.write(output_html)

    sz_kb = os.path.getsize(args.output) / 1024
    print(f"[OK] 已生成离线单文件 3D 演讲网页: {args.output} ({sz_kb:.1f} KB)")
    print(f"[OK] 主题: {config.get('theme', 'crimson-gold')} | 外部依赖: 0")
    return check_html(args.output)


def main():
    parser = argparse.ArgumentParser(description="构建单文件完全离线真 3D 交互演讲 HTML")
    parser.add_argument("--config", help="自定义 JSON 配置文件路径（不传则使用内置示范配置）")
    parser.add_argument("--theme", choices=["crimson-gold", "indigo-cyan", "emerald-gold", "obsidian-amber"], help="覆盖配色主题")
    parser.add_argument("--logo", help="可选：自定义校徽/单位 Logo（PNG/SVG），将自动 Base64 内联")
    parser.add_argument("--template", default=DEFAULT_TEMPLATE, help="HTML 模板路径")
    parser.add_argument("--three-js", default=DEFAULT_THREE_JS, help="three.min.js 路径")
    parser.add_argument("--output", default="./presentation_3d.html", help="输出单文件 HTML 路径")
    parser.add_argument("--dump-sample-config", help="导出一份示范 JSON 配置文件供修改")
    parser.add_argument("--check-only", help="仅对已有 HTML 执行只读静态体检")
    args = parser.parse_args()

    if args.dump_sample_config:
        out_dir = os.path.dirname(os.path.abspath(args.dump_sample_config))
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        with open(args.dump_sample_config, "w", encoding="utf-8", newline="\n") as f:
            json.dump(SAMPLE_CONFIG, f, ensure_ascii=False, indent=2)
        print(f"[OK] 已导出示范配置文件: {args.dump_sample_config}")
        return 0

    if args.check_only:
        return check_html(args.check_only)

    return build_html(args)


if __name__ == "__main__":
    sys.exit(main())
