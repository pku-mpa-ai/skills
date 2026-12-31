/**
 * 全屋免费 4K 云影院全量自动化单元测试（基于 Node 20 内置 node:test）
 * 覆盖：分享链接解析、片名清洗与大合集分类、STRM 增量同步、LRU 配额淘汰、
 *       4K 流式代理（200/206/HEAD/头透传/MIME 修正/403 刷新重试）、Singleflight 并发合并、全路由 API 闭环。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseQuarkShareUrl, mergeSetCookies } from '../lib/quark.mjs';
import { parseBaiduShareUrl, BAIDU_DL_UA } from '../lib/baidu.mjs';
import { parseMediaMeta, extractEpisode, syncStrmFiles } from '../lib/strm.mjs';
import {
  buildFallbackKeyword,
  isTitleRelevant,
  validateVerifiedVideos,
  runAutoCurateCycle,
} from '../lib/auto-curate.mjs';
import { handleProxyStream, guessVideoMime } from '../lib/proxy.mjs';
import { isAllowedPosterUrl, scoreAndNormalizeIndexerResults, DISCOVER_TABS } from '../lib/discover.mjs';
import { computeNormalizedGenresAndTags } from '../lib/jellyfin-tags.mjs';
import { createAppServer } from '../server.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('1. 夸克与百度分享文案多链接及提取码解析', () => {
  const text = `
    今日推荐电影：
    《教父》4K 杜比视界 https://pan.quark.cn/s/AbCdEf123456?pwd=q1w2
    第二部无参数：https://pan.quark.cn/s/987654xyzABC，提取码：8899
    重复链接去重：https://pan.quark.cn/s/AbCdEf123456
    百度主链接：https://pan.baidu.com/s/1abcDEF_234567 提取码: b3d4
    百度init链接：https://pan.baidu.com/share/init?surl=XyZ98765432&pwd=m9n8
  `;

  const q = parseQuarkShareUrl(text);
  assert.equal(q.length, 2);
  assert.equal(q[0].pwdId, 'AbCdEf123456');
  assert.equal(q[0].passcode, 'q1w2');
  assert.equal(q[1].pwdId, '987654xyzABC');
  assert.equal(q[1].passcode, '8899');

  const b = parseBaiduShareUrl(text);
  assert.equal(b.length, 2);
  assert.equal(b[0].surl, 'abcDEF_234567');
  assert.equal(b[0].passcode, 'b3d4');
  assert.equal(b[1].surl, 'XyZ98765432');
  assert.equal(b[1].passcode, 'm9n8');
});

test('2. 片名清洗、多季剧集与大合集子目录智能分类', () => {
  // 单部 4K HDR 电影
  const m1 = parseMediaMeta('', '【高清首发】沙丘2.Dune.Part.Two.2024.2160p.WEB-DL.DV.HDR.H265.国英双语.mkv', 'auto', '');
  assert.equal(m1.category, 'movie');
  assert.equal(m1.year, 2024);
  assert.match(m1.strmRelPath, /^movies\/.*\(2024\)\/.*\[4K DV HDR\]\.strm$/);

  // 标准多季剧集
  const t1 = parseMediaMeta('庆余年 第二季/Season 2', '庆余年.S02E05.2160p.HDR.mp4', 'auto', '');
  assert.equal(t1.category, 'tv');
  assert.equal(t1.season, 2);
  assert.equal(t1.episode, 5);
  assert.match(t1.strmRelPath, /^tv\/庆余年.*\/Season 02\/.*S02E05\.strm$/);

  // 中文“第12集”
  const t2 = parseMediaMeta('漫长的季节 (2023)', '第12集 4K高码率.mkv', 'auto', '');
  assert.equal(t2.category, 'tv');
  assert.equal(t2.season, 1);
  assert.equal(t2.episode, 12);
  assert.equal(t2.year, 2023);
  assert.equal(t2.strmRelPath, 'tv/漫长的季节 (2023)/Season 01/漫长的季节 S01E12.strm');

  // 大合集里不同子目录各自独立
  const c1 = parseMediaMeta('2026新片大合集/奥本海默 (2023)', '奥本海默.2023.4K.REMUX.mkv', 'auto', '2026新片大合集');
  const c2 = parseMediaMeta('2026新片大合集/星际穿越 (2014)', '星际穿越.2014.4K.HDR.mkv', 'auto', '2026新片大合集');
  assert.equal(c1.category, 'movie');
  assert.equal(c2.category, 'movie');
  assert.notEqual(c1.strmRelPath, c2.strmRelPath);
  assert.ok(c1.strmRelPath.includes('奥本海默'));
  assert.ok(c2.strmRelPath.includes('星际穿越'));

  // 剧集 EP08 格式
  const t3 = parseMediaMeta('黑镜', 'Black.Mirror.EP08.1080p.mp4', 'tv', '');
  assert.equal(t3.category, 'tv');
  assert.equal(t3.episode, 8);

  // 网盘实战特殊命名：下划线粘连 S01E05_4K、开头集号 21丨4K / 29-4K / 18 4K、尾部 GZLXQDY-24 与防和谐目录改名
  const realFiles = [
    ['S01E05_4K_HDR_60fps.mkv', 5],
    ['21丨4K.mp4', 21],
    ['29-4K.mp4', 29],
    ['18 4K.mkv', 18],
    ['GZLXQDY-24.mkv', 24],
    ['07.mkv', 7],
  ];
  for (const [fn, expectedEp] of realFiles) {
    const r = parseMediaMeta('G【古@语】', fn, 'auto', '长安十二时辰', { preferSourceTitle: true });
    assert.equal(r.category, 'tv', `${fn} 应识别为剧集`);
    assert.equal(r.episode, expectedEp, `${fn} 集号应为 ${expectedEp}`);
    assert.equal(r.title, '长安十二时辰');
    assert.ok(r.strmRelPath.startsWith('tv/长安十二时辰/Season 01/'));
  }
});

test('3. STRM 索引增量写入与过期清理及空目录回收', () => {
  const mediaDir = makeTempDir('tv-cinema-strm-');
  try {
    const items = {
      id1: { strmRelPath: 'movies/测试电影 (2025)/测试电影 [4K].strm' },
      id2: { strmRelPath: 'tv/测试剧/Season 01/测试剧 S01E01.strm' },
    };
    const r1 = syncStrmFiles(mediaDir, items, 'http://192.0.2.10:8686');
    assert.equal(r1.created, 2);
    assert.equal(r1.removed, 0);
    const content = fs.readFileSync(path.join(mediaDir, 'movies/测试电影 (2025)/测试电影 [4K].strm'), 'utf8');
    assert.equal(content, 'http://192.0.2.10:8686/play/id1');

    // 再次同步无变化不重复写入
    const r2 = syncStrmFiles(mediaDir, items, 'http://192.0.2.10:8686');
    assert.equal(r2.created, 0);
    assert.equal(r2.updated, 0);

    // 移除电影后，.strm 与空目录应自动删除
    const r3 = syncStrmFiles(mediaDir, { id2: items.id2 }, 'http://192.0.2.10:8686');
    assert.equal(r3.removed, 1);
    assert.equal(fs.existsSync(path.join(mediaDir, 'movies/测试电影 (2025)')), false);
    assert.equal(fs.existsSync(path.join(mediaDir, 'tv/测试剧/Season 01/测试剧 S01E01.strm')), true);
  } finally {
    fs.rmSync(mediaDir, { recursive: true, force: true });
  }
});

test('4. proxy.mjs 流式代理（200 / 206 Range / HEAD / 头透传 / MIME 修正 / 403 刷新重试）', async () => {
  const payload = Buffer.alloc(4096);
  for (let i = 0; i < payload.length; i++) payload[i] = i % 251;

  let seenAuth = '';
  let seenReferer = '';
  let expireOnce = true;

  const upstream = http.createServer((req, res) => {
    seenAuth = req.headers.cookie || '';
    seenReferer = req.headers.referer || '';

    if (req.url === '/expired' && expireOnce) {
      expireOnce = false;
      res.writeHead(403);
      res.end('expired');
      return;
    }

    const range = req.headers.range;
    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/);
      const start = Number(m[1]);
      const end = m[2] ? Number(m[2]) : payload.length - 1;
      const slice = payload.subarray(start, end + 1);
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': slice.length,
        'Content-Range': `bytes ${start}-${end}/${payload.length}`,
      });
      if (req.method === 'HEAD') return res.end();
      return res.end(slice);
    }

    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': payload.length,
    });
    if (req.method === 'HEAD') return res.end();
    res.end(payload);
  });

  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = upstream.address().port;

  let refreshCount = 0;
  const proxyServer = http.createServer((req, res) => {
    handleProxyStream(req, res, async ({ forceRefresh }) => {
      if (forceRefresh) refreshCount += 1;
      const pathPart = req.url === '/retry' && !forceRefresh ? '/expired' : '/ok';
      return {
        url: `http://127.0.0.1:${upPort}${pathPart}`,
        fileName: '演示影片.mkv',
        headers: {
          Cookie: 'test_token=xyz',
          Referer: 'https://pan.quark.cn/',
        },
      };
    });
  });
  await new Promise((r) => proxyServer.listen(0, '127.0.0.1', r));
  const pxPort = proxyServer.address().port;

  try {
    assert.equal(guessVideoMime('movie.mkv'), 'video/x-matroska');

    // 200 全量 + MIME 修正 + 头透传
    const rFull = await fetch(`http://127.0.0.1:${pxPort}/normal`);
    assert.equal(rFull.status, 200);
    assert.equal(rFull.headers.get('content-type'), 'video/x-matroska');
    assert.equal(seenAuth, 'test_token=xyz');
    assert.equal(seenReferer, 'https://pan.quark.cn/');
    const bufFull = Buffer.from(await rFull.arrayBuffer());
    assert.deepEqual(bufFull, payload);

    // 206 Range 字节拖拽
    const rRange = await fetch(`http://127.0.0.1:${pxPort}/normal`, {
      headers: { Range: 'bytes=1024-2047' },
    });
    assert.equal(rRange.status, 206);
    assert.equal(rRange.headers.get('content-range'), 'bytes 1024-2047/4096');
    const bufRange = Buffer.from(await rRange.arrayBuffer());
    assert.deepEqual(bufRange, payload.subarray(1024, 2048));

    // HEAD 请求
    const rHead = await fetch(`http://127.0.0.1:${pxPort}/normal`, { method: 'HEAD' });
    assert.equal(rHead.status, 200);
    assert.equal(rHead.headers.get('content-length'), '4096');

    // 403 过期自动刷新直链无感重试
    const rRetry = await fetch(`http://127.0.0.1:${pxPort}/retry`);
    assert.equal(rRetry.status, 200);
    assert.equal(refreshCount, 1);
    const bufRetry = Buffer.from(await rRetry.arrayBuffer());
    assert.deepEqual(bufRetry, payload);
  } finally {
    await new Promise((r) => proxyServer.close(r));
    await new Promise((r) => upstream.close(r));
  }
});

test('5. 主服务全路由闭环 + Singleflight 并发锁 + LRU 配额保洁', async () => {
  const dataDir = makeTempDir('tv-cinema-data-');
  const mediaDir = makeTempDir('tv-cinema-media-');
  const videoBytes = Buffer.from('0123456789ABCDEF'.repeat(64));

  const mockUpstream = http.createServer((req, res) => {
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': videoBytes.length,
    });
    res.end(videoBytes);
  });
  await new Promise((r) => mockUpstream.listen(0, '127.0.0.1', r));
  const mockPort = mockUpstream.address().port;

  let saveCalls = 0;
  let deletedFids = [];
  const mockQuark = {
    parseQuarkShareUrl,
    testAuth: async () => ({ ok: true, nickname: '测试号', isVip: true, vipType: 'SVIP', totalGB: 6000, usedGB: 100, message: 'ok' }),
    getShareToken: async () => ({ stoken: 'st_mock', title: '测试电影合集' }),
    listShareVideos: async () => [
      { fileId: 'f1', shareFidToken: 't1', fileName: '电影甲.2025.4K.mp4', size: 20 * 1024 ** 3, folderPath: '电影甲 (2025)' },
      { fileId: 'f2', shareFidToken: 't2', fileName: '电影乙.2025.4K.mp4', size: 20 * 1024 ** 3, folderPath: '电影乙 (2025)' },
      { fileId: 'f3', shareFidToken: 't3', fileName: '电影丙.2025.4K.mp4', size: 20 * 1024 ** 3, folderPath: '电影丙 (2025)' },
    ],
    ensureCacheDir: async () => 'dir_cache_1',
    saveSingleFile: async (_c, { fid }) => {
      saveCalls += 1;
      await new Promise((r) => setTimeout(r, 80));
      return `saved_${fid}`;
    },
    getDownloadUrl: async (_c, fid) => ({
      url: `http://127.0.0.1:${mockPort}/${fid}.mp4`,
      headers: { Cookie: 'mock=1' },
      size: videoBytes.length,
      expiresAt: Date.now() + 60000,
    }),
    deleteFiles: async (_c, fids) => {
      deletedFids.push(...fids);
      return { ok: true, deleted: fids.length };
    },
  };

  const app = createAppServer({
    dataDir,
    mediaDir,
    quarkClient: mockQuark,
    enableScheduler: false,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 控制台页面
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(await htmlRes.text(), /全屋 4K 云影院/);

    // 保存脱敏配置（保留文件数上限设为 2）
    const cfgRes = await fetch(`${base}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quarkCookie: 'secret_cookie_123456', cacheMaxFiles: 2, cacheMaxGB: 200 }),
    });
    const cfgJson = await cfgRes.json();
    assert.equal(cfgJson.ok, true);
    assert.equal(cfgJson.config.hasQuarkCookie, true);
    // 绝不回传明文 Cookie
    assert.equal(JSON.stringify(cfgJson).includes('secret_cookie_123456'), false);

    // 投喂合集链接
    const addRes = await fetch(`${base}/api/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '推荐 https://pan.quark.cn/s/TestCol001 提取码: abcd' }),
    });
    const addJson = await addRes.json();
    assert.equal(addJson.ok, true);
    assert.equal(addJson.stats.movieCount, 3);

    const itemIds = Object.keys(app.store.getDb().items);
    assert.equal(itemIds.length, 3);

    // 校验播放入口 CORS 预检与跨域响应头（防止 8096 → 8686 浏览器 DirectPlay 被拦截）
    const optRes = await fetch(`${base}/play/${itemIds[0]}.mp4`, { method: 'OPTIONS' });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get('access-control-allow-origin'), '*');
    assert.match(optRes.headers.get('access-control-allow-methods') || '', /GET/);

    // 8 路并发点播同一部电影：Singleflight 应只触发 1 次转存！
    const results = await Promise.all(
      Array.from({ length: 8 }, () => fetch(`${base}/play/${itemIds[0]}`))
    );
    for (const r of results) {
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('access-control-allow-origin'), '*');
      assert.match(r.headers.get('access-control-expose-headers') || '', /Content-Range/i);
      assert.deepEqual(Buffer.from(await r.arrayBuffer()), videoBytes);
    }
    assert.equal(saveCalls, 1);

    // 再播第 2 部和第 3 部，应触发 LRU 自动淘汰最早看过的第 1 部（上限为 2）
    await fetch(`${base}/play/${itemIds[1]}`).then((r) => r.arrayBuffer());
    await new Promise((r) => setTimeout(r, 20));
    await fetch(`${base}/play/${itemIds[2]}`).then((r) => r.arrayBuffer());
    await new Promise((r) => setTimeout(r, 120));

    assert.equal(saveCalls, 3);
    assert.ok(deletedFids.length >= 1, '超出 cacheMaxFiles=2 应自动清理最旧缓存');
    assert.equal(deletedFids[0], 'saved_f1');

    // 状态与缓存接口
    const cacheJson = await (await fetch(`${base}/api/cache`)).json();
    assert.equal(cacheJson.ok, true);
    assert.equal(cacheJson.items.length, 2);

    // 强制清空缓存
    const cleanJson = await (await fetch(`${base}/api/cache/clean`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceAll: true }),
    })).json();
    assert.equal(cleanJson.ok, true);
    assert.equal(cleanJson.cleanedCount, 2);

    // 删除订阅源后 STRM 应自动清空
    const srcId = addJson.sources[0].id;
    const delJson = await (await fetch(`${base}/api/sources/${srcId}`, { method: 'DELETE' })).json();
    assert.equal(delJson.ok, true);
    assert.equal(delJson.stats.totalVideos, 0);
  } finally {
    await app.closeAll();
    await new Promise((r) => mockUpstream.close(r));
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(mediaDir, { recursive: true, force: true });
  }
});

test('6. 智能分片双缓冲加速代理（10MB 开放 Range 自动拆分明确区间）+ 带后缀 /play/:id.mp4', async () => {
  const totalBytes = 10 * 1024 * 1024;
  const payload = Buffer.alloc(totalBytes);
  for (let i = 0; i < totalBytes; i += 4096) payload[i] = (i / 4096) % 251;

  const receivedRanges = [];
  const upstream = http.createServer((req, res) => {
    const range = req.headers.range || '';
    receivedRanges.push(range);
    const m = range.match(/^bytes=(\d+)-(\d+)$/);
    if (m) {
      const s = Number(m[1]);
      const e = Number(m[2]);
      const slice = payload.subarray(s, e + 1);
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': slice.length,
        'Content-Range': `bytes ${s}-${e}/${totalBytes}`,
      });
      return res.end(slice);
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': totalBytes,
    });
    res.end(payload);
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = upstream.address().port;

  const proxyServer = http.createServer((req, res) => {
    handleProxyStream(req, res, async () => ({
      url: `http://127.0.0.1:${upPort}/video.mp4`,
      fileName: '测试4K大片.mp4',
      size: totalBytes,
      headers: { Cookie: 'c=1' },
    }));
  });
  await new Promise((r) => proxyServer.listen(0, '127.0.0.1', r));
  const pxPort = proxyServer.address().port;

  try {
    // 发起开放式 Range: bytes=0-，验证代理自动拆成明确区间（首片 1MB + 后续 4MB）
    const r = await fetch(`http://127.0.0.1:${pxPort}/play/demo123.mp4`, {
      headers: { Range: 'bytes=0-' },
    });
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-type'), 'video/mp4');
    assert.equal(r.headers.get('content-range'), `bytes 0-${totalBytes - 1}/${totalBytes}`);
    const out = Buffer.from(await r.arrayBuffer());
    assert.equal(out.length, totalBytes);
    assert.deepEqual(out, payload);

    // 应拆出 4 个明确闭区间分片：0-512KB（首片真流式）/ 512KB-4.5MB / 4.5MB-8.5MB / 8.5MB-10MB（首片与第 2 片并发，按起点排序核对）
    assert.equal(receivedRanges.length, 4);
    const sortedRanges = [...receivedRanges].sort((a, b) => Number(a.match(/bytes=(\d+)-/)[1]) - Number(b.match(/bytes=(\d+)-/)[1]));
    assert.equal(sortedRanges[0], `bytes=0-${512 * 1024 - 1}`);
    assert.equal(sortedRanges[1], `bytes=${512 * 1024}-${(4 * 1024 + 512) * 1024 - 1}`);
    assert.equal(sortedRanges[2], `bytes=${(4 * 1024 + 512) * 1024}-${(8 * 1024 + 512) * 1024 - 1}`);
    assert.equal(sortedRanges[3], `bytes=${(8 * 1024 + 512) * 1024}-${totalBytes - 1}`);

    // 中途强行掐断流：模拟 ffprobe / 播放器读 64KB 后立即断开，严禁触发 unhandledRejection
    let unhandledCount = 0;
    const onUnhandled = () => { unhandledCount += 1; };
    process.on('unhandledRejection', onUnhandled);
    try {
      const ac = new AbortController();
      const rAbort = await fetch(`http://127.0.0.1:${pxPort}/play/demo123.mp4`, {
        headers: { Range: 'bytes=0-' },
        signal: ac.signal,
      });
      const reader = rAbort.body.getReader();
      await reader.read(); // 只读第一块就掐断
      ac.abort();
      await new Promise((res) => setTimeout(res, 200));
      assert.equal(unhandledCount, 0, '中途掐断绝不能触发 unhandledRejection');

      // 掐断后代理仍应健康响应后续请求
      const rAfter = await fetch(`http://127.0.0.1:${pxPort}/play/demo123.mp4`, {
        headers: { Range: 'bytes=0-1023' },
      });
      assert.equal(rAfter.status, 206);
      assert.equal((await rAfter.arrayBuffer()).byteLength, 1024);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  } finally {
    await new Promise((r) => proxyServer.close(r));
    await new Promise((r) => upstream.close(r));
  }
});

test('7. 热门发现与 外部开源索引插件 搜索（SSRF 白名单 + 4K/全集打分去重 + 路由闭环）', async () => {
  // 1) 海报代理严格白名单校验（防 SSRF）
  assert.equal(isAllowedPosterUrl('https://img9.doubanio.com/view/photo/s_ratio_poster/public/p123.jpg'), true);
  assert.equal(isAllowedPosterUrl('http://img9.doubanio.com/test.jpg'), false);
  assert.equal(isAllowedPosterUrl('https://127.0.0.1:8080/secret'), false);
  assert.equal(isAllowedPosterUrl('https://evil.com/img9.doubanio.com.jpg'), false);

  // 2) 外部开源索引插件 结果标准化、去重、广告降权与 4K/全集优先排序
  const mockRaw = {
    data: {
      merged_by_type: {
        quark: [
          { url: 'https://pan.quark.cn/s/adv001', note: '预告片 花絮 加微代找' },
          { url: 'https://pan.quark.cn/s/best4k?pwd=q1w2', note: '谷雨 4K HDR 全集 国语中字', datetime: new Date().toISOString() },
          { url: 'https://pan.quark.cn/s/best4k', note: '谷雨 重复链接' },
        ],
        baidu: [
          { url: 'https://pan.baidu.com/s/1bd00001', password: 'abcd', note: '谷雨 1080P 全集', datetime: new Date().toISOString() },
        ],
      },
    },
  };
  const ranked = scoreAndNormalizeIndexerResults(mockRaw, ['quark', 'baidu']);
  assert.equal(ranked.length, 3);
  assert.equal(ranked[0].provider, 'quark');
  assert.equal(ranked[0].passcode, 'q1w2');
  assert.ok(ranked[0].tags.includes('4K'));
  assert.ok(ranked[0].tags.includes('全集/更新'));
  assert.equal(ranked[1].provider, 'baidu');
  assert.equal(ranked[1].passcode, 'abcd');
  assert.equal(ranked[2].url, 'https://pan.quark.cn/s/adv001'); // 广告垫底

  // 3) /api/discover 与 /api/search-netdisk 路由闭环
  const dataDir = makeTempDir('tv-cinema-disc-data-');
  const mediaDir = makeTempDir('tv-cinema-disc-media-');
  const app = createAppServer({
    dataDir,
    mediaDir,
    enableScheduler: false,
    discoverClient: {
      fetchDoubanHot: async (tab, page) => ({
        ok: true,
        tab,
        page,
        hasMore: false,
        items: [{ id: '1', title: '谷雨', rate: '7.2', cover: 'https://img9.doubanio.com/test.jpg', isNew: true, episodesInfo: '全30集', mediaCategory: 'tv' }],
      }),
      proxyDoubanPoster: async (_u, res) => { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); res.end('ok'); },
      searchExternalIndexer: async (_url, kw) => ({ ok: true, keyword: kw, total: ranked.length, items: ranked }),
      probeExternalIndexer: async () => ({ online: true, url: 'http://127.0.0.1:18888' }),
    },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const st = await (await fetch(`${base}/api/status`)).json();
    assert.equal(st.indexer.online, true);

    const disc = await (await fetch(`${base}/api/discover?tab=hot_tv&page=0`)).json();
    assert.equal(disc.ok, true);
    assert.equal(disc.items[0].title, '谷雨');
    assert.ok(disc.items[0].cover.startsWith('/api/poster?url='));

    const sr = await (await fetch(`${base}/api/search-netdisk?kw=${encodeURIComponent('谷雨')}`)).json();
    assert.equal(sr.ok, true);
    assert.equal(sr.total, 3);
    assert.equal(sr.items[0].passcode, 'q1w2');
  } finally {
    await app.closeAll();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(mediaDir, { recursive: true, force: true });
  }
});

test('8. 剧集与电影同源多画质版本智能优选 1 份（防爆盘与重复海报）', async () => {
  const dataDir = makeTempDir('tv-cinema-dedup-data-');
  const mediaDir = makeTempDir('tv-cinema-dedup-media-');
  const mockQuark = {
    parseQuarkShareUrl,
    getShareToken: async () => ({ stoken: 'st_d', title: '测试剧' }),
    listShareVideos: async (_c, pwdId) => {
      if (pwdId === 'DedupMovie01') {
        return [
          { fileId: 'm1', shareFidToken: 'tm1', fileName: 'TestFilm.2026.1080p.mkv', size: 2.2 * 1024 ** 3, folderPath: '测试电影' },
          { fileId: 'm2', shareFidToken: 'tm2', fileName: 'TestFilm.2026.2160p.DV.HDR.mkv', size: 12.5 * 1024 ** 3, folderPath: '测试电影' },
          { fileId: 'm3', shareFidToken: 'tm3', fileName: 'TestFilm.2026.2160p.mkv', size: 9.0 * 1024 ** 3, folderPath: '测试电影' },
        ];
      }
      return [
        { fileId: 'v1', shareFidToken: 't1', fileName: 'Show.S01E01.1080p.mkv', size: 1.5 * 1024 ** 3, folderPath: '测试剧' },
        { fileId: 'v2', shareFidToken: 't2', fileName: 'Show.S01E01.2160p.DV.HDR.mkv', size: 3.8 * 1024 ** 3, folderPath: '测试剧' },
        { fileId: 'v3', shareFidToken: 't3', fileName: 'Show.S01E01.2160p.mkv', size: 22 * 1024 ** 3, folderPath: '测试剧' },
        { fileId: 'v4', shareFidToken: 't4', fileName: 'Show.S01E02.2160p.HDR.mkv', size: 3.2 * 1024 ** 3, folderPath: '测试剧' },
      ];
    },
  };
  const app = createAppServer({ dataDir, mediaDir, quarkClient: mockQuark, enableScheduler: false });
  app.store.updateConfig({ quarkCookie: 'mock=1' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const res = await (await fetch(`${base}/api/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'https://pan.quark.cn/s/Dedup01', category: 'tv', title: '哈利波特测试' }),
    })).json();
    assert.equal(res.ok, true);
    assert.equal(res.stats.tvEpisodeCount, 2, 'S01E01 的 3 个版本应优选保留 1 份，加 S01E02 共 2 集');
    const items = Object.values(app.store.getDb().items);
    const ep1 = items.find((i) => i.episode === 1);
    assert.equal(ep1.fileId, 'v2', '应优选 4K DV HDR 且体积适中 3.8GB 的 v2');

    // 再验证同部电影的 3 个画质版本也自动收敛为 1 份最佳 4K DV HDR
    const mRes = await (await fetch(`${base}/api/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'https://pan.quark.cn/s/DedupMovie01', category: 'movie', title: '测试电影去重' }),
    })).json();
    assert.equal(mRes.ok, true);
    assert.equal(mRes.stats.movieCount, 1, '同部电影 3 个画质版本应优选保留 1 份，避免重复海报');
    const pickedMovie = Object.values(app.store.getDb().items).find((i) => i.category === 'movie');
    assert.equal(pickedMovie.fileId, 'm2', '电影应优选 4K DV HDR 12.5GB 的 m2');
  } finally {
    await app.closeAll();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(mediaDir, { recursive: true, force: true });
  }
});

test('9. 全自动 4K HDR 追热榜上新引擎（画质筛选 / 去重 / 失效顺延 / 防串味 / API 闭环）', async () => {
  const dataDir = makeTempDir('tv-cinema-curate-data-');
  const mediaDir = makeTempDir('tv-cinema-curate-media-');

  const mockDiscover = {
    fetchDoubanHot: async (tab) => {
      if (tab === 'hot_movie') {
        return {
          ok: true,
          tab,
          items: [
            { id: 'm0', title: '已有老电影', mediaCategory: 'movie' },
            { id: 'm1', title: '新晋神片', mediaCategory: 'movie' },
            { id: 'm2', title: '只有高清片', mediaCategory: 'movie' },
          ],
        };
      }
      if (tab === 'anime') {
        return {
          ok: true,
          tab,
          items: [
            { id: 'a1', title: '热血新番', mediaCategory: 'tv' },
            { id: 'a2', title: '咒术新番 第三季', mediaCategory: 'tv' },
          ],
        };
      }
      return { ok: true, tab, items: [] };
    },
    searchExternalIndexer: async (_url, kw) => {
      if (kw === '新晋神片') {
        return {
          ok: true,
          keyword: kw,
          items: [
            { provider: 'quark', url: 'https://pan.quark.cn/s/DeadLink01', shareText: 'https://pan.quark.cn/s/DeadLink01', note: '新晋神片 4K HDR 杜比视界', score: 90 },
            { provider: 'quark', url: 'https://pan.quark.cn/s/WrongTv02', shareText: 'https://pan.quark.cn/s/WrongTv02', note: '新晋神片 4K HDR 全集', score: 85 },
            { provider: 'quark', url: 'https://pan.quark.cn/s/RealMov03', shareText: 'https://pan.quark.cn/s/RealMov03 提取码: ab12', passcode: 'ab12', note: '新晋神片 2026 2160p DV HDR', score: 80 },
          ],
        };
      }
      if (kw === '只有高清片') {
        return {
          ok: true,
          keyword: kw,
          items: [
            { provider: 'quark', url: 'https://pan.quark.cn/s/Only1080p', shareText: 'https://pan.quark.cn/s/Only1080p', note: '只有高清片 1080p 中字', score: 50 },
          ],
        };
      }
      if (kw === '热血新番') {
        return {
          ok: true,
          keyword: kw,
          items: [
            { provider: 'quark', url: 'https://pan.quark.cn/s/Anime4k01', shareText: 'https://pan.quark.cn/s/Anime4k01', note: '热血新番 4K 完结', score: 75 },
          ],
        };
      }
      // 模拟带季数的动漫：全名搜不到，去季数「咒术新番」命中 1080P，应优雅兜底入库
      if (kw === '咒术新番') {
        return {
          ok: true,
          keyword: kw,
          items: [
            { provider: 'quark', url: 'https://pan.quark.cn/s/Anime1080p', shareText: 'https://pan.quark.cn/s/Anime1080p', note: '咒术新番 1080P 简中全集', score: 60 },
          ],
        };
      }
      return { ok: true, keyword: kw, items: [] };
    },
    probeExternalIndexer: async () => ({ online: true, healthy: true, url: 'http://127.0.0.1:18888' }),
  };

  const mockQuark = {
    parseQuarkShareUrl,
    getShareToken: async (_cookie, pwdId) => {
      if (pwdId === 'DeadLink01') throw new Error('分享已失效');
      return { stoken: `st_${pwdId}`, title: `暗号_${pwdId}` };
    },
    listShareVideos: async (_cookie, pwdId) => {
      if (pwdId === 'WrongTv02') {
        return Array.from({ length: 12 }, (_, i) => ({
          fileId: `wtv_${i}`,
          shareFidToken: `tk_${i}`,
          fileName: `Wrong.S01E${String(i + 1).padStart(2, '0')}.4K.mkv`,
          size: 1.5 * 1024 ** 3,
          folderPath: '同名剧集',
        }));
      }
      if (pwdId === 'RealMov03') {
        return [
          { fileId: 'rm_1', shareFidToken: 'tr_1', fileName: 'NewMovie.2026.2160p.DV.HDR.mkv', size: 8.2 * 1024 ** 3, folderPath: '加密文件夹' },
        ];
      }
      if (pwdId === 'Anime4k01') {
        return [
          { fileId: 'an_1', shareFidToken: 'ta_1', fileName: 'Anime.S01E01.2160p.mkv', size: 1.1 * 1024 ** 3, folderPath: '暗号番剧' },
          { fileId: 'an_2', shareFidToken: 'ta_2', fileName: 'Anime.S01E02.2160p.mkv', size: 1.0 * 1024 ** 3, folderPath: '暗号番剧' },
        ];
      }
      if (pwdId === 'Anime1080p') {
        return [
          { fileId: 'an2_1', shareFidToken: 'ta2_1', fileName: 'Jujutsu.S03E01.1080p.mp4', size: 420 * 1024 ** 2, folderPath: '咒术暗号' },
        ];
      }
      return [];
    },
  };

  const app = createAppServer({
    dataDir,
    mediaDir,
    quarkClient: mockQuark,
    discoverClient: mockDiscover,
    enableScheduler: false,
    autoCurateDelayMs: 0,
  });
  // 预置 1 部已有老电影验证去重，并配置仅巡检 hot_movie + anime
  app.store.updateConfig({
    quarkCookie: 'mock_cookie=1',
    autoCurateEnabled: true,
    autoCurateTabs: ['hot_movie', 'anime'],
        indexerUrl: 'http://127.0.0.1:18888',
    autoCurateQuality: '4k_prefer_hdr',
    autoCuratePerTabLimit: 6,
  });
  app.store.getDb().sources.push({
    id: 'src_existing',
    provider: 'quark',
    shareUrl: 'https://pan.quark.cn/s/OldExist0',
    shareKey: 'OldExist0',
    title: '已有老电影',
    hasCustomTitle: true,
    category: 'movie',
    autoWatch: true,
    videoCount: 1,
  });
  app.store.saveDb();

  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const runRes = await (await fetch(`${base}/api/auto-curate/run?wait=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wait: true }),
    })).json();

    assert.equal(runRes.ok, true);
    assert.equal(runRes.summary.addedCount, 3, '应精准新增 3 部（新晋神片 + 热血新番 + 兜底 1080P 的咒术新番 第三季）');
    assert.equal(runRes.summary.skippedExisting, 1, '已有老电影应被去重跳过');
    assert.equal(runRes.summary.skippedNoMatch, 1, '只有 1080P 的电影仍应被严格 4K 门槛拦截');

    const addedTitles = runRes.summary.addedItems.map((i) => i.title);
    assert.deepEqual(addedTitles, ['新晋神片', '热血新番', '咒术新番 第三季']);
    assert.equal(runRes.summary.addedItems[0].quality, '4K HDR');
    assert.equal(runRes.summary.addedItems[1].quality, '4K');
    assert.equal(runRes.summary.addedItems[2].quality, '1080P');

    // 验证 /api/status 返回完整战报
    const st = await (await fetch(`${base}/api/status`)).json();
    assert.equal(st.autoCurate.running, false);
    assert.equal(st.autoCurate.lastSummary.addedCount, 3);

    // 验证真实 .strm 文件是否按标准中文片名落盘
    const moviesDirs = fs.existsSync(path.join(mediaDir, 'movies')) ? fs.readdirSync(path.join(mediaDir, 'movies')) : [];
    const animeDirs = fs.existsSync(path.join(mediaDir, 'anime')) ? fs.readdirSync(path.join(mediaDir, 'anime')) : [];
    assert.ok(moviesDirs.some((d) => d.includes('新晋神片')), `movies 应包含真片名新晋神片，实际：${moviesDirs.join(',')}`);
    assert.ok(animeDirs.some((d) => d.includes('热血新番')), `anime 应包含真片名热血新番，实际：${animeDirs.join(',')}`);
  } finally {
    await app.closeAll();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(mediaDir, { recursive: true, force: true });
  }
});

test('10. 防串片与集号识别回归（方括号集号 / H.265与日期去噪 / 特别篇Season 00 / 副标题双校验 / 短名边界 / 单电影拒入剧集库）', async () => {
  // 1) extractEpisode 与 Season 00 回归
  assert.equal(
    extractEpisode("[CZ&MAI] JoJo&#39;s Bizarre Adventure - Golden Wind [10][Ma10p_2160p][x265_DTS-HDMA_ass].mkv"),
    10
  );
  assert.equal(
    extractEpisode('Mayday.2026.2160p.ATVP.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265.mkv'),
    null
  );
  assert.equal(extractEpisode('2026-12-25-网络大电影.mkv'), null);
  assert.equal(extractEpisode('2026-12-24-集结篇.mkv'), null);
  assert.equal(extractEpisode('2026-12-24-第11期（下).mkv'), 11);
  assert.equal(extractEpisode('GZLXQDY-24.mkv'), 24);
  assert.equal(extractEpisode('S01E05_4K_HDR_60fps.mkv'), 5);

  const spMeta = parseMediaMeta('like 叶的we', '2026-12-24-集结篇.mkv', 'tv', '向野的我们', { preferSourceTitle: true });
  const ep1Meta = parseMediaMeta('like 叶的we', '2026-12-26-第01期（上）.mkv', 'tv', '向野的我们', { preferSourceTitle: true });
  assert.equal(spMeta.season, 0);
  assert.equal(spMeta.episode, null);
  assert.equal(spMeta.hasEpisodeTag, false);
  assert.match(spMeta.strmRelPath, /^tv\/向野的我们(?: \(\d{4}\))?\/Season 00\/向野的我们 集结篇\.strm$/);
  assert.equal(ep1Meta.season, 1);
  assert.equal(ep1Meta.episode, 1);
  assert.equal(ep1Meta.hasEpisodeTag, true);
  assert.notEqual(spMeta.strmRelPath, ep1Meta.strmRelPath);

  // 2) buildFallbackKeyword 回归
  assert.equal(buildFallbackKeyword('JOJO的奇妙冒险 飙马野郎'), '飙马野郎');
  assert.equal(buildFallbackKeyword('咒术新番 第三季'), '咒术新番');
  assert.equal(buildFallbackKeyword('药屋少女的呢喃 第三季'), '药屋少女的呢喃');
  assert.equal(buildFallbackKeyword('信号'), '');

  // 3) isTitleRelevant 回归（副标题双校验 + 季数冲突 + 短名边界）
  assert.equal(isTitleRelevant('JOJO的奇妙冒险 飙马野郎', 'JOJO的奇妙冒险：黄金之风 第四季 (2018) 4K 全集'), false);
  assert.equal(isTitleRelevant('JOJO的奇妙冒险 飙马野郎', 'JOJO的奇妙冒险 飙马野郎 (2026) 1080P 全12集'), true);
  assert.equal(isTitleRelevant('药屋少女的呢喃 第三季', '药屋少女的呢喃 第二季 (2025) 1080P 全集'), false);
  assert.equal(isTitleRelevant('药屋少女的呢喃 第三季', '药屋少女的呢喃 第三季 (2026) 1080P'), true);
  assert.equal(isTitleRelevant('信号', '求救信号 (2026) 4K HDR'), false);
  assert.equal(isTitleRelevant('信号', '求z救z信z号 (2026) 4K'), false);
  assert.equal(isTitleRelevant('信号', '【韩剧】信号 (2016) 4K 全16集'), true);
  assert.equal(isTitleRelevant('信号', '《信号》4K HDR'), true);
  assert.equal(isTitleRelevant('故土', 'Fatherland 故土 4K'), true);

  // 4) validateVerifiedVideos 防单部电影误入剧集库
  assert.equal(
    validateVerifiedVideos(
      [{ fileName: 'Mayday.2026.2160p.H.265.mkv', size: 12 * 1024 ** 3, folderPath: '求救信号' }],
      'tv',
      '4k_prefer_hdr'
    ).ok,
    false
  );
  assert.equal(
    validateVerifiedVideos(
      [{ fileName: 'Jujutsu.S03E01.1080p.mp4', size: 400 * 1024 ** 2, folderPath: '咒术' }],
      'tv',
      '1080p_fallback'
    ).ok,
    true
  );

  // 5) 端到端 runAutoCurateCycle 防串片回归
  const added = [];
  const fakeStore = {
    getConfig: () => ({
      quarkCookie: 'mock=1',
      autoCurateQuality: '4k_prefer_hdr',
      autoCuratePerTabLimit: 6,
      autoCurateTabs: ['anime', 'hot_tv'],
        indexerUrl: 'http://127.0.0.1:18888',
      indexerUrl: 'http://127.0.0.1:18888',
    }),
    getDb: () => ({ sources: [], items: {} }),
  };
  const fakeDiscover = {
    probeExternalIndexer: async () => ({ online: true, healthy: true }),
    fetchDoubanHot: async (tab) => {
      if (tab === 'anime') {
        return { ok: true, tab, items: [{ id: 'j1', title: 'JOJO的奇妙冒险 飙马野郎', mediaCategory: 'tv' }] };
      }
      return { ok: true, tab, items: [{ id: 's1', title: '信号', mediaCategory: 'tv' }] };
    },
    searchExternalIndexer: async (_url, kw) => {
      if (kw === 'JOJO的奇妙冒险 飙马野郎' || kw === '飙马野郎') {
        return {
          ok: true,
          keyword: kw,
          items: [
            { provider: 'quark', url: 'https://pan.quark.cn/s/OldGoldenWind', shareText: 'https://pan.quark.cn/s/OldGoldenWind', note: 'JOJO的奇妙冒险：黄金之风 第四季 (2018) 4K 全集', score: 95 },
          ],
        };
      }
      if (kw === '信号') {
        return {
          ok: true,
          keyword: kw,
          items: [
            { provider: 'quark', url: 'https://pan.quark.cn/s/FakeMayday', shareText: 'https://pan.quark.cn/s/FakeMayday', note: '求救信号 (2026) 4K HDR', score: 90 },
            { provider: 'quark', url: 'https://pan.quark.cn/s/SingleMovieSig', shareText: 'https://pan.quark.cn/s/SingleMovieSig', note: '《信号》4K HDR', score: 85 },
          ],
        };
      }
      return { ok: true, keyword: kw, items: [] };
    },
  };
  const fakeQuark = {
    getShareToken: async (_c, pwdId) => ({ stoken: `st_${pwdId}`, title: pwdId }),
    listShareVideos: async (_c, pwdId) => {
      if (pwdId === 'OldGoldenWind') {
        return [{ fileId: 'g1', fileName: '[CZ&MAI] JoJo Golden Wind [10][2160p].mkv', size: 2.2 * 1024 ** 3, folderPath: '黄金之风' }];
      }
      return [{ fileId: 'm1', fileName: 'Mayday.2026.2160p.ATVP.WEB-DL.H.265.mkv', size: 12 * 1024 ** 3, folderPath: '求救信号' }];
    },
  };
  const res = await runAutoCurateCycle(
    {
      store: fakeStore,
      discover: fakeDiscover,
      quark: fakeQuark,
      addAndSyncSource: async (entry) => { added.push(entry); return { videoCount: 1 }; },
    },
    { delayMs: 0, maxTotalNew: 10 }
  );
  assert.equal(res.ok, true);
  assert.equal(res.addedCount, 0, '黄金之风旧作与求救信号单电影均必须被拦截，0 误入库');
  assert.equal(added.length, 0);
});

test('11. 夸克412续命 / 百度客户端UA / #09井号集号 / 多季与混标归一化 / 花絮空壳源拦截', async () => {
  // 1) mergeSetCookies 覆盖 __puus 并保留其他 Cookie
  const merged = mergeSetCookies('a=1; __puus=old_tok; b=2', ['__puus=new_tok; Path=/; HttpOnly', 'c=3; Path=/']);
  assert.ok(merged.includes('a=1'));
  assert.ok(merged.includes('b=2'));
  assert.ok(merged.includes('c=3'));
  assert.ok(merged.includes('__puus=new_tok'));
  assert.equal(merged.includes('__puus=old_tok'), false);

  // 2) proxy.mjs 遇到 HTTP 412 自动 forceRefresh 重试
  const payload = Buffer.from('QUARK_412_RECOVERED_STREAM');
  let hitCount = 0;
  let refreshed412 = false;
  const up412 = http.createServer((req, res) => {
    hitCount += 1;
    if (hitCount === 1) {
      res.writeHead(412);
      return res.end('Precondition Failed');
    }
    res.writeHead(200, { 'Content-Type': 'video/x-matroska', 'Content-Length': payload.length });
    res.end(payload);
  });
  await new Promise((r) => up412.listen(0, '127.0.0.1', r));
  const px412 = http.createServer((req, res) => {
    handleProxyStream(req, res, async ({ forceRefresh }) => {
      if (forceRefresh) refreshed412 = true;
      return { url: `http://127.0.0.1:${up412.address().port}/v.mkv`, fileName: 'v.mkv', headers: {} };
    });
  });
  await new Promise((r) => px412.listen(0, '127.0.0.1', r));
  try {
    const r412 = await fetch(`http://127.0.0.1:${px412.address().port}/v.mkv`);
    assert.equal(r412.status, 200);
    assert.equal(refreshed412, true, '收到 HTTP 412 应自动触发 forceRefresh 重试');
    assert.deepEqual(Buffer.from(await r412.arrayBuffer()), payload);
  } finally {
    await new Promise((r) => px412.close(r));
    await new Promise((r) => up412.close(r));
  }

  // 3) 百度客户端下载 UA
  assert.equal(BAIDU_DL_UA, 'netdisk;P2SP;3.0.0.8');

  // 4) #09 井号集号与多季/续季剧名去尾数去括号年份
  assert.equal(extractEpisode('[AI-Raws] 葬送のフリーレン #09 (BD HEVC  FLAC 日本語字幕).mkv'), 9);
  const bcMeta = parseMediaMeta('H 黑色五叶草 第二季/4K', 'Black.Clover.S02E13.2026.2160p.mkv', 'tv', '黑色五叶草 第二季', { preferSourceTitle: true });
  assert.equal(bcMeta.strmRelPath, 'tv/黑色五叶草/Season 02/黑色五叶草 S02E13.strm');
  const adMeta = parseMediaMeta('药屋少女的呢喃 第三季 (2026)', 'The.Apothecary.Diaries.S03E12.1080p.mkv', 'tv', '药屋少女的呢喃 第三季', { preferSourceTitle: true });
  assert.equal(adMeta.strmRelPath, 'tv/药屋少女的呢喃/Season 03/药屋少女的呢喃 S03E12.strm');
  const xrMeta = parseMediaMeta('X 喜人 第3季', '2026.12.14.第1期.mkv', 'tv', '喜人奇妙夜3', { preferSourceTitle: true });
  assert.equal(xrMeta.strmRelPath, 'tv/喜人奇妙夜/Season 03/喜人奇妙夜 S03E01.strm');

  // 5) server.mjs 完整源同步：异兽魔都跨 2020+2026 合并同目录；飙马野郎混标季号自动归齐 TMDB 首播年 Season 06；同年混标回退 Season 01
  const dataDir = makeTempDir('tv-cinema-norm-data-');
  const mediaDir = makeTempDir('tv-cinema-norm-media-');
  const mockQuark = {
    parseQuarkShareUrl,
    getShareToken: async () => ({ stoken: 'st_n', title: '异兽魔都' }),
    listShareVideos: async () => [
      { fileId: 'd1', shareFidToken: 't1', fileName: '异兽魔都.2020.S01E01.2160p.mkv', size: 2 * 1024 ** 3, folderPath: 'Y.兽.M.毒/Season 1' },
      { fileId: 'd2', shareFidToken: 't2', fileName: '异兽魔都.2026.S02E01.2160p.mkv', size: 2 * 1024 ** 3, folderPath: 'Y.兽.M.毒/Season 2' },
    ],
  };
  const mockBaidu = {
    parseBaiduShareUrl,
    resolveShareAndListVideos: async (_c, surl) => {
      if (surl === 'SameYearMix') {
        return {
          shareId: 'sh2',
          uk: 'uk2',
          sekey: 'sk2',
          title: 'MIX_2026',
          videos: [
            { fileId: 'm1', fileName: 'Demo.2026.S01E01.1080p.mkv', size: 9e8, folderPath: 'MIX' },
            { fileId: 'm2', fileName: 'Demo.2026.S02E02.1080p.mkv', size: 9e8, folderPath: 'MIX' },
          ],
        };
      }
      return {
        shareId: 'sh1',
        uk: 'uk1',
        sekey: 'sk1',
        title: 'STEEL.BALL.RUN',
        videos: [
          { fileId: 'b1', fileName: 'STEEL.BALL.RUN.2026.S01E01.1080p.mkv', size: 1.7 * 1024 ** 3, folderPath: 'STEEL.BALL.RUN.JoJos.Bizarre.Adventure.2026.S02' },
          { fileId: 'b2', fileName: 'STEEL.BALL.RUN.2026.S02E02.1080p.mkv', size: 9e8, folderPath: 'STEEL.BALL.RUN.JoJos.Bizarre.Adventure.2026.S02' },
          { fileId: 'b8', fileName: 'JoJos.Bizarre.Adventure.2012.S06E08.1080p.mkv', size: 9e8, folderPath: 'STEEL.BALL.RUN.JoJos.Bizarre.Adventure.2026.S02' },
        ],
      };
    },
  };
  const app = createAppServer({ dataDir, mediaDir, quarkClient: mockQuark, baiduClient: mockBaidu, enableScheduler: false });
  app.store.updateConfig({ quarkCookie: 'q=1', baiduCookie: 'b=1' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    await fetch(`${base}/api/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'https://pan.quark.cn/s/Doro001', title: '异兽魔都 第二季', category: 'tv' }),
    });
    const doroItems = Object.values(app.store.getDb().items).filter((i) => i.fileId === 'd1' || i.fileId === 'd2');
    assert.deepEqual(
      doroItems.map((i) => i.strmRelPath).sort(),
      ['tv/异兽魔都/Season 01/异兽魔都 S01E01.strm', 'tv/异兽魔都/Season 02/异兽魔都 S02E01.strm']
    );

    await fetch(`${base}/api/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'https://pan.baidu.com/s/1SbrTest01?pwd=cjck', title: 'JOJO的奇妙冒险 飙马野郎', category: 'tv' }),
    });
    const sbrItems = Object.values(app.store.getDb().items).filter((i) => ['b1', 'b2', 'b8'].includes(i.fileId));
    assert.deepEqual(
      sbrItems.map((i) => i.strmRelPath).sort(),
      [
        'tv/JOJO的奇妙冒险 飙马野郎/Season 06/JOJO的奇妙冒险 飙马野郎 S06E01.strm',
        'tv/JOJO的奇妙冒险 飙马野郎/Season 06/JOJO的奇妙冒险 飙马野郎 S06E02.strm',
        'tv/JOJO的奇妙冒险 飙马野郎/Season 06/JOJO的奇妙冒险 飙马野郎 S06E08.strm',
      ]
    );

    await fetch(`${base}/api/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'https://pan.baidu.com/s/1SameYearMix?pwd=abcd', title: '同年混标剧', category: 'tv' }),
    });
    const mixItems = Object.values(app.store.getDb().items).filter((i) => i.fileId === 'm1' || i.fileId === 'm2');
    assert.deepEqual(
      mixItems.map((i) => i.strmRelPath).sort(),
      [
        'tv/同年混标剧/Season 01/同年混标剧 S01E01.strm',
        'tv/同年混标剧/Season 01/同年混标剧 S01E02.strm',
      ]
    );
  } finally {
    await app.closeAll();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(mediaDir, { recursive: true, force: true });
  }

  // 6) 纯花絮/特辑空壳源拦截（如喜人奇妙夜3：7 条花絮 + 1 期衍生）
  const extraOnly = [
    { fileName: '2026.12.14.第1期喜脑王.mkv', size: 2e9, folderPath: '喜人/喜脑王' },
    { fileName: '2026.12.20.花絮特辑：纪录片下.mkv', size: 1.5e9, folderPath: '喜人/特辑' },
    { fileName: '2026.12.19.花絮特辑：片头幕后.mkv', size: 1.2e9, folderPath: '喜人/特辑' },
  ];
  assert.equal(validateVerifiedVideos(extraOnly, 'tv', '4k_prefer_hdr').ok, false);
});

test('12. 三库分家（电影/电视剧/动漫）与中文类型汉化及细分中文标签自动标注', () => {
  // 1) DISCOVER_TABS.anime 已独立指向 anime 分类
  assert.equal(DISCOVER_TABS.anime.mediaCategory, 'anime');

  // 2) parseMediaMeta 对 anime 分类输出 anime/ 路径，并延续多季去尾数去年份规则
  const a1 = parseMediaMeta('H 黑色五叶草 第二季/4K', 'Black.Clover.S02E13.2026.2160p.mkv', 'anime', '黑色五叶草 第二季', { preferSourceTitle: true });
  assert.equal(a1.category, 'anime');
  assert.equal(a1.strmRelPath, 'anime/黑色五叶草/Season 02/黑色五叶草 S02E13.strm');

  const a2 = parseMediaMeta('冰之城墙 (2026)', 'The.Ramparts.of.Ice.S01E01.1080p.mkv', 'anime', '冰之城墙', { preferSourceTitle: true });
  assert.equal(a2.category, 'anime');
  assert.equal(a2.strmRelPath, 'anime/冰之城墙 (2026)/Season 01/冰之城墙 S01E01.strm');

  // 3) syncStrmFiles 正确维护 movies/tv/anime 三个根目录并回收空子目录
  const tmpDir = makeTempDir('tv-cinema-3lib-');
  try {
    const r1 = syncStrmFiles(
      tmpDir,
      {
        m1: { strmRelPath: 'movies/测试电影/测试电影 [4K].strm', fileName: 'a.mkv' },
        t1: { strmRelPath: 'tv/测试剧/Season 01/测试剧 S01E01.strm', fileName: 'b.mkv' },
        a1: { strmRelPath: 'anime/测试番/Season 01/测试番 S01E01.strm', fileName: 'c.mkv' },
      },
      'http://192.0.2.10:8686'
    );
    assert.equal(r1.created, 3);
    assert.equal(fs.existsSync(path.join(tmpDir, 'anime/测试番/Season 01/测试番 S01E01.strm')), true);
    syncStrmFiles(tmpDir, { m1: { strmRelPath: 'movies/测试电影/测试电影 [4K].strm', fileName: 'a.mkv' } }, 'http://192.0.2.10:8686');
    assert.equal(fs.existsSync(path.join(tmpDir, 'anime')), true, 'anime 根目录应保留');
    assert.equal(fs.existsSync(path.join(tmpDir, 'anime/测试番')), false, '过期动漫子目录应回收');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4) computeNormalizedGenresAndTags 类型汉化、推理补齐与全中文标签幂等
  const apoth = computeNormalizedGenresAndTags({
    genres: ['动画', '悬疑', '剧情', 'Sci-Fi & Fantasy', 'War & Politics'],
    tags: ['detective', 'imperial court', 'pharmacy', 'ancient china', 'based on light novel', 'anime', '纯中文标签'],
    overview: '药师猫猫在皇宫中推理破案',
  });
  assert.equal(apoth.changed, true);
  assert.ok(apoth.genres.includes('科幻'));
  assert.ok(apoth.genres.includes('奇幻'));
  assert.ok(apoth.genres.includes('战争'));
  assert.ok(apoth.genres.includes('政治'));
  assert.ok(apoth.genres.includes('推理'), '悬疑+强推理信号应把推理同步补充进一级类型');
  assert.equal(apoth.genres.some((g) => /[A-Za-z]/.test(g)), false, '类型中绝不应残留英文');
  for (const expectedTag of ['推理', '悬疑', '权谋', '古装', '医疗', '漫改', '纯中文标签']) {
    assert.ok(apoth.tags.includes(expectedTag), `应包含中文标签「${expectedTag}」，实际：${apoth.tags.join(',')}`);
  }
  assert.equal(apoth.tags.some((t) => /[A-Za-z]/.test(t)), false, '标签中绝不应残留英文碎片');

  // 幂等性验证：再跑一次 changed 必须为 false
  const second = computeNormalizedGenresAndTags({
    genres: apoth.genres,
    tags: apoth.tags,
    overview: '药师猫猫在皇宫中推理破案',
  });
  assert.equal(second.changed, false, '二次整理必须严格幂等');
});

test('13. 通用化脱敏回归：动态局域网IP + 仅百度单盘自动追榜 + 通用APK直链', async () => {
  const { buildDefaultConfig, detectLocalLanIp, createStore } = await import('../lib/store.mjs');
  const { evaluateCandidateQuality, runAutoCurateCycle } = await import('../lib/auto-curate.mjs');
  const { createAppServer } = await import('../server.mjs');

  // 1) 动态探测 IPv4 与环境变量覆盖
  const detected = detectLocalLanIp();
  assert.match(detected, /^\d{1,3}(\.\d{1,3}){3}$/, '应返回合法 IPv4');
  const envCfg = buildDefaultConfig({
    TV_CINEMA_LAN_HOST: '198.51.100.8',
    TV_CINEMA_PORT: '9696',
  });
  assert.equal(envCfg.lanHost, '198.51.100.8');
  assert.equal(envCfg.port, 9696);
  assert.equal(envCfg.jellyfinUrl, 'http://198.51.100.8:8096');
  assert.equal(envCfg.cacheMaxGB, 20);
  assert.equal(envCfg.cacheMaxFiles, 8);
  assert.equal(buildDefaultConfig({ TV_CINEMA_LAN_HOST: '' }).lanHost, detected);

  // 2) 仅百度单盘模式：拒绝夸克候选、放行百度候选并成功自动入库
  const qReject = evaluateCandidateQuality(
    { provider: 'quark', note: '测试电影 2026 4K HDR', score: 90 },
    '4k_prefer_hdr',
    { allowQuark: false, allowBaidu: true }
  );
  assert.equal(qReject.ok, false, '仅百度单盘模式必须拦截夸克候选');
  const bPass = evaluateCandidateQuality(
    { provider: 'baidu', note: '测试电影 2026 4K HDR', score: 80 },
    '4k_prefer_hdr',
    { allowQuark: false, allowBaidu: true }
  );
  assert.equal(bPass.ok, true, '仅百度单盘模式必须放行百度 4K HDR 候选');

  const tmpDir = makeTempDir('tv-cinema-baidu-only-');
  const addedCalls = [];
  let app = null;
  try {
    const store = createStore(tmpDir);
    store.updateConfig({
      baiduCookie: 'BDUSS=fake_test_only',
      autoCurateTabs: ['hot_movie'],
        indexerUrl: 'http://127.0.0.1:18888',
      autoCurateQuality: '4k_prefer_hdr',
      autoCuratePerTabLimit: 1,
    });
    const fakeDiscover = {
      probeExternalIndexer: async () => ({ online: true, healthy: true }),
      fetchDoubanHot: async () => ({
        items: [{ title: '星海远航', year: '2026' }],
      }),
      searchExternalIndexer: async (_url, _kw, opts) => {
        assert.deepEqual(opts.cloudTypes, ['baidu'], '仅百度单盘时只应检索 baidu');
        return {
          ok: true,
          items: [
            { provider: 'quark', note: '星海远航 2026 4K DV HDR', shareText: 'https://pan.quark.cn/s/abcdef123456', score: 99 },
            { provider: 'baidu', note: '星海远航 2026 4K HDR', shareText: 'https://pan.baidu.com/s/1TestBaiduKey01?pwd=abcd', score: 85 },
          ],
        };
      },
    };
    const fakeBaidu = {
      resolveShareAndListVideos: async () => ({
        videos: [{ fileName: 'XingHai.2026.2160p.HDR.mkv', folderPath: '星海远航', size: 6 * 1024 ** 3 }],
      }),
    };
    const summary = await runAutoCurateCycle(
      {
        store,
        discover: fakeDiscover,
        quark: { resolveShareAndListVideos: async () => { throw new Error('不应调用夸克'); } },
        baidu: fakeBaidu,
        addAndSyncSource: async (payload) => {
          addedCalls.push(payload);
          return { ok: true, videoCount: 1 };
        },
      },
      { maxTotalNew: 1, delayMs: 0 }
    );
    assert.equal(summary.ok, true);
    assert.equal(addedCalls.length, 1);
    assert.equal(addedCalls[0].provider, 'baidu');
    assert.equal(addedCalls[0].title, '星海远航');

    // 3) 通用 APK 下载头校验
    const apkDir = path.join(tmpDir, 'apk');
    fs.mkdirSync(apkDir, { recursive: true });
    fs.writeFileSync(path.join(apkDir, 'Jellyfin-AndroidTV-v0.20.3.apk'), Buffer.from('PKTESTAPK'));
    app = createAppServer({ dataDir: path.join(tmpDir, 'data'), mediaDir: path.join(tmpDir, 'media'), apkDir });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const addr = app.server.address();
    const res = await fetch(`http://127.0.0.1:${addr.port}/downloads/jellyfin-tv.apk`, { method: 'HEAD' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="Jellyfin-AndroidTV-v0.20.3.apk"');
  } finally {
    if (app) await app.closeAll();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W';
