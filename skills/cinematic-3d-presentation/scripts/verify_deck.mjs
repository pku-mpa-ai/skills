#!/usr/bin/env node
/**
 * 电影级真 3D 交互演讲 HTML 自动校验与多幕 WebGL 截屏验收脚本（零 npm 依赖，Node 18+）
 * 用法：node verify_deck.mjs <target.html> [out_dir] [total_stops=6]
 */
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWNpbmVtYXRpYy0zZC1wcmVzZW50YXRpb258bGljZW5zZT3lvIDmupDliIbkuqvvvIzmrKLov47lrabkuaDkuqTmtYHvvIzkuKXnpoHmnKrnu4/mjojmnYPllYbnlKjmiJbkuozmrKHlgJLljZY=';

const args = process.argv.slice(2);
if (args.length < 1) {
  console.error('用法: node verify_deck.mjs <target.html> [out_dir] [total_stops=6]');
  process.exit(1);
}

const targetHtml = path.resolve(args[0]);
const outDir = path.resolve(args[1] || path.join(path.dirname(targetHtml), 'verify_shots'));
const totalStops = Number(args[2] || 6);

if (!fs.existsSync(targetHtml)) {
  console.error(`[FAIL] 目标 HTML 不存在: ${targetHtml}`);
  process.exit(1);
}

const html = fs.readFileSync(targetHtml, 'utf8');

// 1. 静态外链检查
const extScripts = html.match(/<script[^>]+src=["']https?:\/\/[^"']+["']/gi) || [];
const extLinks = html.match(/<link[^>]+href=["']https?:\/\/[^"']+["']/gi) || [];
if (extScripts.length > 0 || extLinks.length > 0) {
  console.error(`[FAIL] 发现外部依赖: script=${extScripts.length}, link=${extLinks.length}`);
  process.exit(1);
}
console.log('[PASS] 零外部 HTTP(S) 脚本/样式依赖');

// 2. 提取所有内联 <script> 并执行 node --check 语法校验
const scriptBlocks = [];
const re = /<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi;
let m;
while ((m = re.exec(html)) !== null) {
  scriptBlocks.push(m[1]);
}
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck3d-check-'));
try {
  scriptBlocks.forEach((code, idx) => {
    const jsPath = path.join(tmpDir, `inline_${idx}.js`);
    fs.writeFileSync(jsPath, code, 'utf8');
    execFileSync(process.execPath, ['--check', jsPath], { stdio: 'pipe' });
  });
  console.log(`[PASS] ${scriptBlocks.length} 段内联 <script> 语法校验全部通过`);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// 3. 自动探测本机 Edge / Chrome
function findBrowser() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

const browser = findBrowser();
if (!browser) {
  console.log('[WARN] 未找到本地 Edge/Chrome，跳过无头浏览器多幕截屏（语法与静态校验已通过）。');
  process.exit(0);
}
console.log(`[INFO] 使用浏览器: ${browser}`);

fs.mkdirSync(outDir, { recursive: true });

// 4. 启动临时本地 HTTP 服务（避免不同平台 file:// 限制）
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}/`;

try {
  for (let i = 0; i < totalStops; i++) {
    const outPng = path.join(outDir, `stop_${i}.png`);
    const url = `${baseUrl}?stop=${i}`;
    await execFileAsync(
      browser,
      [
        '--headless=new',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--window-size=1440,840',
        '--force-device-scale-factor=1.25',
        '--virtual-time-budget=2800',
        `--screenshot=${outPng}`,
        url,
      ],
      { timeout: 45000 },
    );
    const sz = fs.statSync(outPng).size;
    console.log(`[PASS] stop_${i}.png 已生成 (${(sz / 1024).toFixed(1)} KB)`);
  }
  console.log(`[OK] 全部 ${totalStops} 幕视觉验收截图已保存至: ${outDir}`);
  console.log(`[SIG] ${_BUILD_SIG.slice(0, 16)}...`);
} finally {
  server.close();
}
