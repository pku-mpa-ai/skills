/**
 * 全屋免费 4K 云影院主服务（软路由 / NAS / 电脑通用 · 零外部依赖 Node.js 18+/20）
 * 功能：
 *  1. 订阅单部电影、连载剧集与长期更新的夸克/百度大合集（零占用只读目录生成 STRM）
 *  2. Apple TV 点播瞬间才 1～2 秒静默转存单集（Singleflight 并发合并防重复转存）
 *  3. 千兆局域网透明流式代理（补认证头防 403、支持 4K 杜比视界 Range 拖拽）
 *  4. 网盘临时缓存 LRU 自动保洁 + 定时自动追更 + 全中文控制台网页
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createStore, makeId, makeStableItemId } from './lib/store.mjs';
import * as quarkDefault from './lib/quark.mjs';
import * as baiduDefault from './lib/baidu.mjs';
import { parseMediaMeta, syncStrmFiles, triggerJellyfinRefresh } from './lib/strm.mjs';
import { handleProxyStream } from './lib/proxy.mjs';
import * as discoverDefault from './lib/discover.mjs';
import { runAutoCurateCycle } from './lib/auto-curate.mjs';
import { normalizeJellyfinMetadata } from './lib/jellyfin-tags.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * 读取 JSON 请求体（限制 2MB 防滥用）
 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON 格式错误'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

/**
 * 计算当前 STRM / 缓存统计
 */
function computeStats(db) {
  const items = Object.values(db.items || {});
  let movieCount = 0;
  let tvEpisodeCount = 0;
  let animeEpisodeCount = 0;
  const tvShows = new Set();
  const animeShows = new Set();
  let cachedCount = 0;
  let cachedBytes = 0;

  for (const item of items) {
    if (item.category === 'anime') {
      animeEpisodeCount += 1;
      animeShows.add(item.title || item.sourceId);
    } else if (item.category === 'tv') {
      tvEpisodeCount += 1;
      tvShows.add(item.title || item.sourceId);
    } else {
      movieCount += 1;
    }
    if (item.cachedRef) {
      cachedCount += 1;
      cachedBytes += Number(item.size) || 0;
    }
  }

  return {
    sourceCount: (db.sources || []).length,
    totalVideos: items.length,
    movieCount,
    tvShowCount: tvShows.size,
    tvEpisodeCount,
    animeShowCount: animeShows.size,
    animeEpisodeCount,
    cachedCount,
    cachedGB: Math.round((cachedBytes / 1024 ** 3) * 100) / 100,
  };
}

/**
 * 对同源多画质版本进行打分（优选 4K + HDR/DV 且体积适中，防一集/一部电影存多份爆盘或重复海报）
 */
function scoreMediaVariant(meta, sizeBytes = 0) {
  const q = String(meta.quality || '');
  const sizeGB = (Number(sizeBytes) || 0) / 1024 ** 3;
  const isMovie = meta.category === 'movie';
  let score = 0;
  if (q.includes('4K')) score += 40;
  else if (q.includes('1080P')) score += 20;
  else if (q.includes('720P')) score += 5;
  if (q.includes('HDR')) score += 12;
  if (q.includes('DV')) score += 8;
  if (isMovie) {
    // 电影允许正常 8~25GB 4K 体积，仅超过 25GB 略降分
    if (sizeGB > 0 && sizeGB <= 25) score += 10;
    else if (sizeGB > 25) score -= 4;
  } else {
    // 剧集单集 <= 8GB 更适合流畅点播与控制缓存空间，过大原盘略扣分
    if (sizeGB > 0 && sizeGB <= 8) score += 10;
    else if (sizeGB > 15) score -= 12;
    else if (sizeGB > 8) score -= 4;
  }
  return score;
}

const SEQUEL_TITLE_RE = /(?:第\s*[二三四五六七八九十2-9]\s*[季部]|Season\s*[2-9]|S0?[2-9]|\d{1}$)/i;
const CN_NUM_TITLE_MAP = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function extractTitleSeasonHint(title = '') {
  const m = String(title || '').match(/第\s*([一二三四五六七八九十\d]+)\s*[季部]/);
  if (!m) return null;
  if (/^\d+$/.test(m[1])) return Number(m[1]);
  return CN_NUM_TITLE_MAP[m[1]] || null;
}

/**
 * 规划剧集源的目录归一化参数：
 * - 多季 / 续季 / 跨年（如异兽魔都 2020+2026、黑色五叶草 第二季、药屋少女的呢喃 第三季）统一 omitTvYear=true，合并到同一目录
 * - 同一物理目录内若混标多个季号但集号互不重复（如飙马野郎 S01E01 + S02E02~12 + S06E08），统一归齐为一季
 */
function planSourceTvNormalization(videos, source, preferSourceTitle) {
  const prelim = videos.map((v) => ({
    v,
    meta: parseMediaMeta(
      v.folderPath,
      v.fileName,
      source.category || 'auto',
      source.title,
      { preferSourceTitle }
    ),
  }));

  const tvEntries = prelim.filter((p) => p.meta.category === 'tv' || p.meta.category === 'anime');
  const isTvSource =
    source.category === 'tv' ||
    source.category === 'anime' ||
    (tvEntries.length > 0 && tvEntries.length >= prelim.length / 2);
  if (!isTvSource) {
    return { omitTvYear: false, folderSeasonMap: new Map() };
  }

  const seasons = new Set();
  const years = new Set();
  const byFolder = new Map();

  for (const entry of tvEntries) {
    if (entry.meta.hasEpisodeTag && entry.meta.season > 0) seasons.add(entry.meta.season);
    if (entry.meta.year) years.add(entry.meta.year);
    const fp = String(entry.v.folderPath || '');
    if (!byFolder.has(fp)) byFolder.set(fp, []);
    byFolder.get(fp).push(entry);
  }

  const hasMultiOrSequel =
    seasons.size > 1 ||
    Array.from(seasons).some((s) => s >= 2) ||
    years.size > 1 ||
    SEQUEL_TITLE_RE.test(String(source.title || '').trim());

  const titleSeason = extractTitleSeasonHint(source.title || '');
  const folderSeasonMap = new Map();

  for (const [fp, entries] of byFolder.entries()) {
    const epEntries = entries.filter((e) => e.meta.hasEpisodeTag && Number.isInteger(e.meta.episode));
    if (epEntries.length < 2) continue;
    const fSeasons = new Set(epEntries.map((e) => e.meta.season));
    const fEps = epEntries.map((e) => e.meta.episode);
    const uniqueEps = new Set(fEps);
    if (fSeasons.size > 1 && uniqueEps.size === fEps.length) {
      let pickedSeason = 1;
      if (Number.isInteger(source.seasonOverride) && source.seasonOverride > 0) {
        pickedSeason = source.seasonOverride;
      } else if (titleSeason && titleSeason > 0) {
        pickedSeason = titleSeason;
      } else {
        // 优先从文件名自身年份（避开外层父目录年份覆盖）中提取 TMDB 系列总表首播年季号（如 2012.S06 vs 2026.S02 → 6）
        const getEntryFileYear = (e) => {
          const m = String(e.v.fileName || '').match(/(?:^|[\s._\(\[（【-])((?:19|20)\d{2})(?:$|[\s._\)\]）】-])/);
          if (m) {
            const y = Number(m[1]);
            if (y >= 1900 && y <= 2035) return y;
          }
          return e.meta.year;
        };
        const epWithYear = epEntries.map((e) => ({ season: e.meta.season, fileYear: getEntryFileYear(e) }));
        const yearValues = epWithYear.map((x) => x.fileYear).filter((y) => Number.isInteger(y) && y > 0);
        if (yearValues.length >= 2) {
          const minYear = Math.min(...yearValues);
          const maxYear = Math.max(...yearValues);
          if (maxYear - minYear >= 2) {
            const seasonCounts = new Map();
            for (const x of epWithYear) {
              if (x.fileYear === minYear && x.season > 0) {
                seasonCounts.set(x.season, (seasonCounts.get(x.season) || 0) + 1);
              }
            }
            let bestCount = 0;
            for (const [s, c] of seasonCounts.entries()) {
              if (c > bestCount) {
                bestCount = c;
                pickedSeason = s;
              }
            }
          }
        }
      }
      folderSeasonMap.set(fp, pickedSeason);
    }
  }

  return { omitTvYear: hasMultiOrSequel, folderSeasonMap };
}

/**
 * 创建主应用服务实例（方便单元测试独立拉起随机端口与 mock 依赖）
 */
export function createAppServer(options = {}) {
  const dataDir = options.dataDir || process.env.TV_CINEMA_DATA_DIR || path.join(__dirname, 'data');
  const mediaDir = options.mediaDir || process.env.TV_CINEMA_MEDIA_DIR || path.join(__dirname, 'media');
  const publicDir = options.publicDir || path.join(__dirname, 'public');
  const apkDir = options.apkDir || process.env.TV_CINEMA_APK_DIR || path.join(__dirname, 'apk');
  const quark = options.quarkClient || quarkDefault;
  const baidu = options.baiduClient || baiduDefault;
  const discover = options.discoverClient || discoverDefault;
  const enableScheduler = options.enableScheduler !== false;
  const autoCurateDelayMs = options.autoCurateDelayMs !== undefined ? options.autoCurateDelayMs : 700;
  const serverStartedAt = Date.now();

  fs.mkdirSync(mediaDir, { recursive: true });
  const store = createStore(dataDir);

  // 内存 Singleflight 并发合并锁（同一集同时来多个 Range 请求只触发 1 次转存/取直链）
  const inflightResolve = new Map();
  // 内存直链缓存：itemId -> { url, headers, expiresAt, fileName, size }
  const directUrlCache = new Map();
  // 内存 Jellyfin / 可选外部开源索引插件在线探测缓存（10 秒）
  let jellyfinProbeCache = { checkedAt: 0, online: false, serverName: '', version: '' };
  let indexerProbeCache = { checkedAt: 0, online: false, configured: false, url: '' };
  let syncAllRunning = false;
  // 全自动 4K HDR 追热榜上新运行态（防并发重入）
  const autoCurateRuntime = {
    running: false,
    startedAt: 0,
    progress: '',
    promise: null,
  };

  function getLanBaseUrl() {
    const cfg = store.getConfig();
    return `http://${cfg.lanHost}:${cfg.port}`;
  }

  function log(level, msg) {
    store.appendLog(level, msg);
    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    console.log(`[${ts}] [${level}] ${msg}`);
  }

  /**
   * 探测 Jellyfin 是否可达（带 10s 缓存）
   */
  async function probeJellyfin() {
    const now = Date.now();
    if (now - jellyfinProbeCache.checkedAt < 10000) return jellyfinProbeCache;
    const cfg = store.getConfig();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch(`${cfg.jellyfinUrl.replace(/\/+$/, '')}/System/Info/Public`, {
        signal: controller.signal,
      });
      if (res.ok) {
        const info = await res.json();
        jellyfinProbeCache = {
          checkedAt: now,
          online: true,
          serverName: info.ServerName || 'Jellyfin',
          version: info.Version || '',
        };
      } else {
        jellyfinProbeCache = { checkedAt: now, online: false, serverName: '', version: '' };
      }
    } catch {
      jellyfinProbeCache = { checkedAt: now, online: false, serverName: '', version: '' };
    } finally {
      clearTimeout(timer);
    }
    return jellyfinProbeCache;
  }

  /**
   * 探测可选外部开源索引插件是否可达（带 10s 缓存，默认未配置）
   */
  async function probeIndexerCached() {
    const now = Date.now();
    if (now - indexerProbeCache.checkedAt < 10000) return indexerProbeCache;
    const cfg = store.getConfig();
    const res = await discover.probeExternalIndexer(cfg.indexerUrl || '');
    indexerProbeCache = {
      checkedAt: now,
      online: Boolean(res.online),
      configured: Boolean(res.configured),
      url: res.url || '',
    };
    return indexerProbeCache;
  }

  /**
   * 执行磁盘 STRM 全量增量同步，并按需通知 Jellyfin 刷新
   */
  async function rebuildStrm(notifyJellyfin = true) {
    const result = syncStrmFiles(mediaDir, store.getDb().items, getLanBaseUrl());
    if (notifyJellyfin && (result.created > 0 || result.removed > 0 || result.updated > 0)) {
      const cfg = store.getConfig();
      const jf = await triggerJellyfinRefresh(cfg.jellyfinUrl, cfg.jellyfinApiKey);
      if (jf.ok) {
        log('info', `已自动通知 Jellyfin 刷新海报墙（新增 ${result.created}，更新 ${result.updated}，清理 ${result.removed}）`);
      }
    }
    return result;
  }

  /**
   * 清理旧缓存（支持 LRU 配额模式、强制全部清空模式、定向腾出空间，以及 excludeItemId 绝不误删正在播的当前文件）
   */
  async function enforceCacheQuota({ forceAll = false, freeAtLeastBytes = 0, excludeItemId = '' } = {}) {
    const cfg = store.getConfig();
    if (!forceAll && freeAtLeastBytes <= 0 && cfg.autoCleanEnabled === false) {
      return { cleanedCount: 0, freedGB: 0 };
    }

    const db = store.getDb();
    const cachedEntries = Object.entries(db.items || {})
      .filter(([id, item]) => item && item.cachedRef && (!excludeItemId || id !== excludeItemId))
      .map(([itemId, item]) => ({ itemId, item }))
      .sort((a, b) => (a.item.lastPlayedAt || 0) - (b.item.lastPlayedAt || 0)); // 最久未看排前面

    if (!cachedEntries.length) return { cleanedCount: 0, freedGB: 0 };

    const maxFiles = Math.max(1, Number(cfg.cacheMaxFiles) || 15);
    const maxBytes = Math.max(1, Number(cfg.cacheMaxGB) || 80) * 1024 ** 3;
    // 若排除了正在播放的文件，也把它计入剩余已占体积/数量，但不把它放进待删列表
    const activeItem = excludeItemId ? db.items[excludeItemId] : null;
    let totalBytes = cachedEntries.reduce((sum, e) => sum + (Number(e.item.size) || 0), 0)
      + (activeItem && activeItem.cachedRef ? (Number(activeItem.size) || 0) : 0);
    let remainCount = cachedEntries.length + (activeItem && activeItem.cachedRef ? 1 : 0);
    let freedPlanned = 0;

    const toDelete = [];
    for (const entry of cachedEntries) {
      const needFreeMore = freeAtLeastBytes > 0 && freedPlanned < freeAtLeastBytes;
      if (forceAll || needFreeMore || remainCount > maxFiles || totalBytes > maxBytes) {
        toDelete.push(entry);
        remainCount -= 1;
        const sz = Number(entry.item.size) || 0;
        totalBytes -= sz;
        freedPlanned += sz;
      }
    }

    if (!toDelete.length) return { cleanedCount: 0, freedGB: 0 };

    const quarkTargets = toDelete.filter((e) => e.item.provider === 'quark');
    const baiduTargets = toDelete.filter((e) => e.item.provider === 'baidu');

    let cleanedCount = 0;
    let freedBytes = 0;

    if (quarkTargets.length > 0 && cfg.quarkCookie) {
      try {
        await quark.deleteFiles(cfg.quarkCookie, quarkTargets.map((e) => e.item.cachedRef));
        for (const e of quarkTargets) {
          e.item.cachedRef = '';
          e.item.cachedAt = 0;
          directUrlCache.delete(e.itemId);
          cleanedCount += 1;
          freedBytes += Number(e.item.size) || 0;
        }
      } catch (err) {
        log('warn', `清理夸克旧缓存失败：${err.message}`);
      }
    }

    if (baiduTargets.length > 0 && cfg.baiduCookie) {
      try {
        await baidu.deleteFiles(cfg.baiduCookie, baiduTargets.map((e) => e.item.cachedRef));
        for (const e of baiduTargets) {
          e.item.cachedRef = '';
          e.item.cachedAt = 0;
          directUrlCache.delete(e.itemId);
          cleanedCount += 1;
          freedBytes += Number(e.item.size) || 0;
        }
      } catch (err) {
        log('warn', `清理百度旧缓存失败：${err.message}`);
      }
    }

    if (cleanedCount > 0) {
      store.saveDb();
      const freedGB = Math.round((freedBytes / 1024 ** 3) * 100) / 100;
      log('info', `${forceAll ? '已清空' : '自动保洁清理'} ${cleanedCount} 个临时缓存文件（释放 ${freedGB} GB）`);
      return { cleanedCount, freedGB };
    }
    return { cleanedCount: 0, freedGB: 0 };
  }

  /**
   * 同步单个订阅源（零转存读取目录 → 增量写入 STRM）
   * 支持 opts.prefetched 复用自动验货时已扫回的目录，避免重复请求夸克 API
   */
  async function syncSource(sourceId, opts = {}) {
    const db = store.getDb();
    const cfg = store.getConfig();
    const source = db.sources.find((s) => s.id === sourceId);
    if (!source) throw new Error('订阅源不存在');

    let shareTitle = source.title || '';
    let videos = [];

    if (source.provider === 'quark') {
      if (opts.prefetched && Array.isArray(opts.prefetched.videos)) {
        source.stoken = opts.prefetched.stoken || source.stoken || '';
        if (!shareTitle && opts.prefetched.title) shareTitle = opts.prefetched.title;
        videos = opts.prefetched.videos;
      } else {
        if (!cfg.quarkCookie) throw new Error('尚未配置夸克网盘 Cookie，请先在下方设置中填入');
        const tokenInfo = await quark.getShareToken(cfg.quarkCookie, source.shareKey, source.passcode);
        source.stoken = tokenInfo.stoken;
        if (!shareTitle && tokenInfo.title) shareTitle = tokenInfo.title;
        videos = await quark.listShareVideos(cfg.quarkCookie, source.shareKey, tokenInfo.stoken);
      }
    } else if (source.provider === 'baidu') {
      if (!cfg.baiduCookie) throw new Error('尚未配置百度网盘 Cookie，请先在下方设置中填入');
      const info = await baidu.resolveShareAndListVideos(cfg.baiduCookie, source.shareKey, source.passcode);
      source.shareId = info.shareId;
      source.uk = info.uk;
      source.sekey = info.sekey;
      if (!shareTitle && info.title) shareTitle = info.title;
      videos = info.videos;
    } else {
      throw new Error(`不支持的网盘类型：${source.provider}`);
    }

    if (shareTitle && !source.title) source.title = shareTitle;

    // 保留本源已有条目的缓存状态，更新或新增视频条目，删除源端已下架条目
    const topDirs = new Set(
      videos.map((v) => String(v.folderPath || '').split(/[\\/]+/).filter(Boolean)[0] || '')
    );
    const preferSourceTitle = Boolean(source.hasCustomTitle && source.title && topDirs.size <= 1);
    const { omitTvYear, folderSeasonMap } = planSourceTvNormalization(videos, source, preferSourceTitle);
    // 同源剧集同季同集、同源同片名电影的多画质版本均智能优选 1 个最佳版本（防爆盘与电影墙重复海报）
    const bestVariantByKey = new Map(); // key -> { v, meta, score }
    const selectedVideos = [];
    for (const v of videos) {
      const overrideSeason = folderSeasonMap.get(String(v.folderPath || ''));
      const meta = parseMediaMeta(
        v.folderPath,
        v.fileName,
        source.category || 'auto',
        source.title,
        { preferSourceTitle, omitTvYear, overrideSeason }
      );
      if (meta.category === 'tv' || meta.category === 'anime') {
        const key = `${meta.category}:${meta.strmRelPath.toLowerCase()}`;
        const score = scoreMediaVariant(meta, v.size);
        const prev = bestVariantByKey.get(key);
        if (!prev || score > prev.score) {
          bestVariantByKey.set(key, { v, meta, score });
        }
      } else {
        const normMovieTitle = String(meta.title || '').trim().toLowerCase();
        const key = `movie:${normMovieTitle}|${meta.year || ''}`;
        const score = scoreMediaVariant(meta, v.size);
        const prev = bestVariantByKey.get(key);
        if (!prev || score > prev.score) {
          bestVariantByKey.set(key, { v, meta, score });
        }
      }
    }
    for (const picked of bestVariantByKey.values()) {
      selectedVideos.push({ v: picked.v, meta: picked.meta });
    }
    const dedupedCount = videos.length - selectedVideos.length;

    const activeIds = new Set();
    let addedCount = 0;

    for (const { v, meta } of selectedVideos) {
      const itemId = makeStableItemId(source.provider, source.id, v.fileId);
      activeIds.add(itemId);
      const existing = db.items[itemId];

      if (existing) {
        existing.fileName = v.fileName;
        existing.size = v.size;
        existing.folderPath = v.folderPath;
        existing.shareFidToken = v.shareFidToken;
        existing.strmRelPath = meta.strmRelPath;
        existing.title = meta.title;
        existing.category = meta.category;
        existing.year = meta.year;
        existing.season = meta.season;
        existing.episode = meta.episode;
        existing.quality = meta.quality;
      } else {
        db.items[itemId] = {
          id: itemId,
          sourceId: source.id,
          provider: source.provider,
          fileId: v.fileId,
          shareFidToken: v.shareFidToken,
          fileName: v.fileName,
          size: v.size,
          folderPath: v.folderPath,
          category: meta.category,
          title: meta.title,
          year: meta.year,
          season: meta.season,
          episode: meta.episode,
          quality: meta.quality,
          strmRelPath: meta.strmRelPath,
          cachedRef: '',
          cachedAt: 0,
          lastPlayedAt: 0,
        };
        addedCount += 1;
      }
    }

    // 移除本源中已不存在的旧条目
    let removedCount = 0;
    for (const [itemId, item] of Object.entries(db.items)) {
      if (item.sourceId === source.id && !activeIds.has(itemId)) {
        delete db.items[itemId];
        directUrlCache.delete(itemId);
        removedCount += 1;
      }
    }

    source.videoCount = selectedVideos.length;
    source.lastSyncAt = new Date().toISOString();
    source.lastError = '';
    store.saveDb();

    const strmRes = await rebuildStrm(true);
    const dedupeTip = dedupedCount > 0 ? `，已自动合并优选重复画质 ${dedupedCount} 份` : '';
    log(
      'info',
      `同步完成「${source.title || source.shareUrl}」：共 ${selectedVideos.length} 个视频（新增 ${addedCount}，下架 ${removedCount}${dedupeTip}）`
    );
    return { source, videoCount: selectedVideos.length, addedCount, removedCount, dedupedCount, strmRes };
  }

  /**
   * 同步所有开启自动追更的订阅源
   */
  async function syncAllSources(onlyWatched = false) {
    if (syncAllRunning) return { skipped: true, message: '已有同步任务正在运行' };
    syncAllRunning = true;
    const db = store.getDb();
    const targets = db.sources.filter((s) => (onlyWatched ? s.autoWatch !== false : true));
    let success = 0;
    let failed = 0;
    try {
      for (const s of targets) {
        try {
          await syncSource(s.id);
          success += 1;
        } catch (err) {
          s.lastError = err.message;
          store.saveDb();
          log('warn', `自动追更失败「${s.title || s.shareUrl}」：${err.message}`);
          failed += 1;
        }
      }
      return { total: targets.length, success, failed };
    } finally {
      syncAllRunning = false;
    }
  }

  /**
   * 刷新夸克分享源的 stoken 以及其下全部条目的 shareFidToken（解决夸克 token校验异常）
   */
  async function refreshQuarkShareTokens(source) {
    const db = store.getDb();
    const cfg = store.getConfig();
    const tokenInfo = await quark.getShareToken(cfg.quarkCookie, source.shareKey, source.passcode);
    source.stoken = tokenInfo.stoken;
    const latestVideos = await quark.listShareVideos(cfg.quarkCookie, source.shareKey, tokenInfo.stoken);
    const tokenByFileId = new Map(latestVideos.map((v) => [v.fileId, v.shareFidToken || '']));
    for (const item of Object.values(db.items || {})) {
      if (item.sourceId === source.id && tokenByFileId.has(item.fileId)) {
        item.shareFidToken = tokenByFileId.get(item.fileId);
      }
    }
    store.saveDb();
  }

  /**
   * 解析某集的可播放直链（按需转存 + Singleflight 并发合并 + 缓存直链）
   */
  async function resolvePlayableStream(itemId, { forceRefresh = false } = {}) {
    if (!forceRefresh) {
      const cached = directUrlCache.get(itemId);
      if (cached && cached.expiresAt > Date.now() + 15000) {
        return cached;
      }
    }

    const inflightKey = forceRefresh ? `${itemId}:refresh` : itemId;
    if (inflightResolve.has(inflightKey)) {
      return inflightResolve.get(inflightKey);
    }

    const task = (async () => {
      const db = store.getDb();
      const cfg = store.getConfig();
      const item = db.items[itemId];
      if (!item) throw new Error('未找到该视频索引（可能已被删除）');
      const source = db.sources.find((s) => s.id === item.sourceId);
      if (!source) throw new Error('视频所属订阅源已移除');

      if (item.provider === 'quark') {
        if (!cfg.quarkCookie) throw new Error('夸克网盘尚未配置 Cookie');

        // 1. 若已在 _TV缓存 中，先尝试直接取直链
        if (item.cachedRef && !forceRefresh) {
          try {
            const dl = await quark.getDownloadUrl(cfg.quarkCookie, item.cachedRef);
            const streamInfo = { ...dl, fileName: item.fileName, size: Number(dl.size || item.size || 0) };
            directUrlCache.set(itemId, streamInfo);
            item.lastPlayedAt = Date.now();
            store.saveDb();
            return streamInfo;
          } catch {
            // 原缓存文件可能已被手动删除，清空后重新静默转存
            item.cachedRef = '';
          }
        } else if (item.cachedRef && forceRefresh) {
          try {
            const dl = await quark.getDownloadUrl(cfg.quarkCookie, item.cachedRef);
            const streamInfo = { ...dl, fileName: item.fileName, size: Number(dl.size || item.size || 0) };
            directUrlCache.set(itemId, streamInfo);
            item.lastPlayedAt = Date.now();
            store.saveDb();
            return streamInfo;
          } catch {
            item.cachedRef = '';
          }
        }

        // 2. 尚未转存：静默转存单集到 /_TV缓存
        log('info', `正在按需转存播放（夸克）：${item.fileName}`);
        if (!source.stoken) {
          const tokenInfo = await quark.getShareToken(cfg.quarkCookie, source.shareKey, source.passcode);
          source.stoken = tokenInfo.stoken;
        }
        let dirFid = cfg.quarkCacheDirFid;
        if (!dirFid) {
          dirFid = await quark.ensureCacheDir(cfg.quarkCookie, cfg.quarkCacheDirName || '_TV缓存');
          store.updateConfig({ quarkCacheDirFid: dirFid });
        }

        let savedFid;
        try {
          savedFid = await quark.saveSingleFile(cfg.quarkCookie, {
            pwdId: source.shareKey,
            stoken: source.stoken,
            fid: item.fileId,
            shareFidToken: item.shareFidToken,
            toPdirFid: dirFid,
          });
        } catch (err) {
          const msg = String(err?.message || '');
          // 若遇空间不足，自动按最久未看顺序先腾出足够空间再重试
          if (/容量|空间|limit|full|exceed/i.test(msg)) {
            log('warn', `夸克空间不足，正在自动清理旧缓存以腾出空间：${item.fileName}`);
            await enforceCacheQuota({ freeAtLeastBytes: Number(item.size) || 4 * 1024 ** 3 });
          } else if (/token|stoken|校验|过期|invalid/i.test(msg)) {
            // 若 share_fid_token / stoken 过期，重新拉取分享目录刷新全部令牌后再重试
            log('warn', `检测到夸克分享令牌失效，正在自动刷新令牌重试：${item.fileName}`);
            await refreshQuarkShareTokens(source);
          } else {
            const tokenInfo = await quark.getShareToken(cfg.quarkCookie, source.shareKey, source.passcode);
            source.stoken = tokenInfo.stoken;
          }
          dirFid = await quark.ensureCacheDir(cfg.quarkCookie, cfg.quarkCacheDirName || '_TV缓存');
          store.updateConfig({ quarkCacheDirFid: dirFid });
          savedFid = await quark.saveSingleFile(cfg.quarkCookie, {
            pwdId: source.shareKey,
            stoken: source.stoken,
            fid: item.fileId,
            shareFidToken: item.shareFidToken,
            toPdirFid: dirFid,
          });
        }

        item.cachedRef = savedFid;
        item.cachedAt = Date.now();
        item.lastPlayedAt = Date.now();
        store.saveDb();

        const dl = await quark.getDownloadUrl(cfg.quarkCookie, savedFid);
        const streamInfo = { ...dl, fileName: item.fileName, size: Number(dl.size || item.size || 0) };
        directUrlCache.set(itemId, streamInfo);

        // 异步执行 LRU 自动保洁，绝不误删正在播的当前文件
        setImmediate(() => {
          enforceCacheQuota({ excludeItemId: itemId }).catch(() => {});
        });
        return streamInfo;
      }

      if (item.provider === 'baidu') {
        if (!cfg.baiduCookie) throw new Error('百度网盘尚未配置 Cookie');

        if (item.cachedRef) {
          try {
            const dl = await baidu.getDownloadUrl(cfg.baiduCookie, item.cachedRef);
            const streamInfo = { ...dl, fileName: item.fileName, size: Number(dl.size || item.size || 0) };
            directUrlCache.set(itemId, streamInfo);
            item.lastPlayedAt = Date.now();
            store.saveDb();
            return streamInfo;
          } catch {
            item.cachedRef = '';
          }
        }

        log('info', `正在按需转存播放（百度）：${item.fileName}`);
        if (!source.shareId || !source.uk) {
          const info = await baidu.resolveShareAndListVideos(cfg.baiduCookie, source.shareKey, source.passcode);
          source.shareId = info.shareId;
          source.uk = info.uk;
          source.sekey = info.sekey;
        }
        const cacheDir = await baidu.ensureCacheDir(cfg.baiduCookie, cfg.baiduCacheDirPath || '/_TV缓存');
        let savedPath;
        try {
          savedPath = await baidu.saveSingleFile(cfg.baiduCookie, {
            shareId: source.shareId,
            uk: source.uk,
            fsId: item.fileId,
            sekey: source.sekey,
            toDir: cacheDir,
            fileName: item.fileName,
          });
        } catch (err) {
          // 若百度分享提取码会话过期，自动刷新 1 次 shareId/uk/sekey 后重试转存
          log('warn', `百度单集转存首次失败，正在刷新分享会话重试：${item.fileName}（${err.message}）`);
          const freshInfo = await baidu.resolveShareAndListVideos(cfg.baiduCookie, source.shareKey, source.passcode);
          source.shareId = freshInfo.shareId;
          source.uk = freshInfo.uk;
          source.sekey = freshInfo.sekey;
          savedPath = await baidu.saveSingleFile(cfg.baiduCookie, {
            shareId: source.shareId,
            uk: source.uk,
            fsId: item.fileId,
            sekey: source.sekey,
            toDir: cacheDir,
            fileName: item.fileName,
          });
        }

        item.cachedRef = savedPath;
        item.cachedAt = Date.now();
        item.lastPlayedAt = Date.now();
        store.saveDb();

        const dl = await baidu.getDownloadUrl(cfg.baiduCookie, savedPath);
        const streamInfo = { ...dl, fileName: item.fileName, size: Number(dl.size || item.size || 0) };
        directUrlCache.set(itemId, streamInfo);

        setImmediate(() => {
          enforceCacheQuota({ excludeItemId: itemId }).catch(() => {});
        });
        return streamInfo;
      }

      throw new Error(`暂不支持的网盘类型：${item.provider}`);
    })();

    inflightResolve.set(inflightKey, task);
    try {
      return await task;
    } finally {
      inflightResolve.delete(inflightKey);
    }
  }

  /**
   * 新增并立即同步自动追热榜精选订阅源（复用验货预拉目录，零重复请求）
   */
  async function addAndSyncCuratedSource(entry) {
    const db = store.getDb();
    let existing = db.sources.find((s) => s.provider === entry.provider && s.shareKey === entry.shareKey);
    if (existing) {
      if (entry.passcode) existing.passcode = entry.passcode;
      if (entry.title) {
        existing.title = entry.title;
        existing.hasCustomTitle = true;
      }
      existing.category = entry.category || existing.category || 'auto';
      existing.autoWatch = true;
      existing.autoCurated = true;
      existing.curatedTab = entry.curatedTab || existing.curatedTab || '';
      existing.curatedQuality = entry.curatedQuality || existing.curatedQuality || '';
      store.saveDb();
      return await syncSource(existing.id, { prefetched: entry.prefetched });
    }

    const newSource = {
      id: makeId('src'),
      provider: entry.provider,
      shareUrl: entry.shareUrl,
      shareKey: entry.shareKey,
      passcode: entry.passcode || '',
      title: entry.title || '',
      hasCustomTitle: Boolean(entry.title),
      category: entry.category || 'auto',
      autoWatch: entry.autoWatch !== false,
      autoCurated: true,
      curatedTab: entry.curatedTab || '',
      curatedQuality: entry.curatedQuality || '',
      videoCount: 0,
      createdAt: new Date().toISOString(),
      lastSyncAt: '',
      lastError: '',
    };
    db.sources.unshift(newSource);
    store.saveDb();
    return await syncSource(newSource.id, { prefetched: entry.prefetched });
  }

  function getAutoCurateStatus() {
    const ac = store.getDb().autoCurate || { lastRunAt: '', lastSummary: null };
    return {
      running: autoCurateRuntime.running,
      startedAt: autoCurateRuntime.startedAt,
      progress: autoCurateRuntime.progress,
      lastRunAt: ac.lastRunAt || '',
      lastSummary: ac.lastSummary || null,
    };
  }

  /**
   * 触发一轮全自动 4K HDR 追热榜上新巡检（防重入）
   */
  function runAutoCurateNow(opts = {}) {
    if (autoCurateRuntime.running && autoCurateRuntime.promise) {
      return autoCurateRuntime.promise;
    }
    autoCurateRuntime.running = true;
    autoCurateRuntime.startedAt = Date.now();
    autoCurateRuntime.progress = '正在准备按已配置开源索引插件执行巡检…';

    const maxTotalNew = opts.maxTotalNew !== undefined ? opts.maxTotalNew : 16;
    const delayMs = opts.delayMs !== undefined ? opts.delayMs : autoCurateDelayMs;

    const p = (async () => {
      try {
        const summary = await runAutoCurateCycle(
          {
            store,
            discover,
            quark,
            baidu,
            addAndSyncSource: addAndSyncCuratedSource,
            log,
            onProgress: (msg) => {
              autoCurateRuntime.progress = msg || '';
            },
          },
          { maxTotalNew, delayMs }
        );
        const db = store.getDb();
        db.autoCurate = {
          lastRunAt: new Date().toISOString(),
          lastSummary: summary,
        };
        store.saveDb();
        if (summary.ok) {
          // 无论本轮有无新增，只要已配好 API 密钥都保底通知 Jellyfin 刷新一次海报墙
          const cfgNow = store.getConfig();
          if (cfgNow.jellyfinApiKey) {
            const jf = await triggerJellyfinRefresh(cfgNow.jellyfinUrl, cfgNow.jellyfinApiKey);
            if (jf.ok) {
              log('info', '已自动通知 Jellyfin 每日保底刷新海报墙');
            }
            // 延迟 35 秒等待 TMDB 完成刮削后，静默自动整理全库中文类型与细分中文标签
            const tagTimer = setTimeout(() => {
              const latestCfg = store.getConfig();
              if (!latestCfg.jellyfinApiKey) return;
              normalizeJellyfinMetadata({
                jellyfinUrl: latestCfg.jellyfinUrl,
                apiKey: latestCfg.jellyfinApiKey,
                log,
              }).catch(() => {});
            }, 35 * 1000);
            if (tagTimer.unref) tagTimer.unref();
          }
          log(
            'info',
            `自动追热榜巡检完成：扫描 ${summary.scannedTitles} 部，新上墙 ${summary.addedCount} 部，跳过已有 ${summary.skippedExisting} 部，暂未匹配 4K ${summary.skippedNoMatch} 部`
          );
        } else {
          log('warn', `自动追热榜巡检未执行：${summary.message || '未知原因'}`);
        }
        return summary;
      } catch (err) {
        const fail = {
          ok: false,
          finishedAt: new Date().toISOString(),
          message: err.message || '自动巡检异常',
          addedCount: 0,
          addedItems: [],
        };
        const db = store.getDb();
        db.autoCurate = { lastRunAt: fail.finishedAt, lastSummary: fail };
        store.saveDb();
        log('warn', `自动追热榜巡检异常：${fail.message}`);
        return fail;
      } finally {
        autoCurateRuntime.running = false;
        autoCurateRuntime.progress = '';
        autoCurateRuntime.promise = null;
      }
    })();

    autoCurateRuntime.promise = p;
    return p;
  }

  /**
   * 定时追更调度器（已有订阅 6 小时追更 + 每日自动 4K HDR 追热榜上新）
   */
  let schedulerTimer = null;
  if (enableScheduler) {
    schedulerTimer = setInterval(() => {
      const cfg = store.getConfig();
      const db = store.getDb();

      // 1. 已有开启追更的订阅源检查更新
      const hours = Number(cfg.autoSyncHours) || 0;
      if (hours > 0) {
        const due = db.sources.some((s) => {
          if (s.autoWatch === false) return false;
          if (!s.lastSyncAt) return true;
          return Date.now() - Date.parse(s.lastSyncAt) >= hours * 3600 * 1000;
        });
        if (due) {
          syncAllSources(true).catch((err) => log('warn', `定时追更异常：${err.message}`));
        }
      }

      // 2. 全自动 4K HDR 追热榜上新（首次启动满 15 分钟后再检查，避免刚重启猛打请求）
      const curateHours = Number(cfg.autoCurateHours);
      if (
        cfg.autoCurateEnabled === true && Boolean(cfg.indexerUrl) &&
        Number.isFinite(curateHours) &&
        curateHours > 0 &&
        cfg.quarkCookie &&
        !autoCurateRuntime.running
      ) {
        const lastRunMs = db.autoCurate?.lastRunAt ? Date.parse(db.autoCurate.lastRunAt) : 0;
        const waitedSinceBoot = Date.now() - serverStartedAt >= 15 * 60 * 1000;
        const dueCurate = lastRunMs
          ? Date.now() - lastRunMs >= curateHours * 3600 * 1000
          : waitedSinceBoot;
        if (dueCurate) {
          runAutoCurateNow().catch((err) => log('warn', `定时自动上新异常：${err.message}`));
        }
      }
    }, 5 * 60 * 1000);
    if (schedulerTimer.unref) schedulerTimer.unref();
  }

  /**
   * 主 HTTP 路由
   */
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = reqUrl.pathname;
    const method = req.method || 'GET';

    try {
      // 1. 控制台网页
      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const htmlPath = path.join(publicDir, 'index.html');
        if (!fs.existsSync(htmlPath)) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('未找到控制台页面 public/index.html');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(htmlPath));
        return;
      }

      // 1.5 安卓电视客户端 APK 局域网高速直链下载
      if ((method === 'GET' || method === 'HEAD') && pathname === '/downloads/jellyfin-tv.apk') {
        const candidates = [
          path.join(apkDir, 'jellyfin-tv.apk'),
          path.join(apkDir, 'Jellyfin-AndroidTV-v0.20.3.apk'),
        ];
        const apkPath = candidates.find((p) => fs.existsSync(p));
        if (!apkPath) {
          return sendJson(res, 404, { ok: false, message: '主机暂未存放 Jellyfin 安卓电视版 APK' });
        }
        const stat = fs.statSync(apkPath);
        res.writeHead(200, {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Length': stat.size,
          'Content-Disposition': 'attachment; filename="Jellyfin-AndroidTV-v0.20.3.apk"',
          'Cache-Control': 'public, max-age=3600',
        });
        if (method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(apkPath).pipe(res);
        return;
      }

      // 2. 按需转存 + 4K 流式播放入口（兼容带/不带视频扩展名的 .strm URL 与跨域预检）
      if (method === 'OPTIONS' && pathname.startsWith('/play/')) {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range, If-Range, Origin, Content-Type',
          'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Disposition',
          'Access-Control-Max-Age': '86400',
        });
        res.end();
        return;
      }
      if ((method === 'GET' || method === 'HEAD') && pathname.startsWith('/play/')) {
        const rawParam = decodeURIComponent(pathname.slice('/play/'.length)).trim();
        const itemId = rawParam.replace(/\.[A-Za-z0-9]{2,5}$/, '');
        if (!itemId) return sendJson(res, 400, { ok: false, message: '缺少视频 ID' });
        await handleProxyStream(req, res, (opts) => resolvePlayableStream(itemId, opts));
        return;
      }

      // 3. 系统状态总览
      if (method === 'GET' && pathname === '/api/status') {
        const db = store.getDb();
        const [jf, idx] = await Promise.all([probeJellyfin(), probeIndexerCached()]);
        return sendJson(res, 200, {
          ok: true,
          config: store.getPublicConfig(),
          stats: computeStats(db),
          jellyfin: jf,
          indexer: idx,
          autoCurate: getAutoCurateStatus(),
          logs: db.logs.slice(0, 40),
        });
      }

      // 3.05 全自动 4K HDR 追热榜上新状态与手动触发
      if (method === 'GET' && pathname === '/api/auto-curate/status') {
        return sendJson(res, 200, { ok: true, autoCurate: getAutoCurateStatus() });
      }
      if (method === 'POST' && pathname === '/api/auto-curate/run') {
        const body = await readJsonBody(req);
        const wait = reqUrl.searchParams.get('wait') === '1' || body.wait === true;
        const maxTotalNew = body.maxTotalNew !== undefined ? Number(body.maxTotalNew) : 16;
        if (autoCurateRuntime.running && !wait) {
          return sendJson(res, 200, {
            ok: true,
            alreadyRunning: true,
            autoCurate: getAutoCurateStatus(),
          });
        }
        const taskPromise = runAutoCurateNow({ maxTotalNew });
        if (wait) {
          const summary = await taskPromise;
          return sendJson(res, 200, {
            ok: Boolean(summary.ok),
            summary,
            autoCurate: getAutoCurateStatus(),
            stats: computeStats(store.getDb()),
          });
        }
        taskPromise.catch(() => {});
        return sendJson(res, 200, {
          ok: true,
          started: true,
          autoCurate: getAutoCurateStatus(),
        });
      }

      // 3.06 一键整理 Jellyfin 中文类型与细分中文标签
      if (method === 'POST' && pathname === '/api/jellyfin/normalize-tags') {
        const cfg = store.getConfig();
        const result = await normalizeJellyfinMetadata({
          jellyfinUrl: cfg.jellyfinUrl,
          apiKey: cfg.jellyfinApiKey,
          log,
        });
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      // 3.1 近期热门电影 / 剧集 / 动漫发现榜（豆瓣公开接口）
      if (method === 'GET' && pathname === '/api/discover') {
        const tab = reqUrl.searchParams.get('tab') || 'hot_tv';
        const page = Number.parseInt(reqUrl.searchParams.get('page') || '0', 10) || 0;
        const data = await discover.fetchDoubanHot(tab, page);
        const items = (data.items || []).map((it) => ({
          ...it,
          cover: it.cover ? `/api/poster?url=${encodeURIComponent(it.cover)}` : '',
        }));
        return sendJson(res, 200, { ...data, items, tabs: discoverDefault.DISCOVER_TABS });
      }

      // 3.2 豆瓣海报安全代理（严格白名单防 SSRF）
      if (method === 'GET' && pathname === '/api/poster') {
        const target = reqUrl.searchParams.get('url') || '';
        await discover.proxyDoubanPoster(target, res);
        return;
      }

      // 3.3 调用用户可选配置的外部开源索引插件
      if (method === 'GET' && pathname === '/api/search-netdisk') {
        const kw = (reqUrl.searchParams.get('kw') || '').trim();
        const provider = reqUrl.searchParams.get('provider') || 'all';
        const refresh = reqUrl.searchParams.get('refresh') === '1';
        const cloudTypes =
          provider === 'quark' ? ['quark'] : provider === 'baidu' ? ['baidu'] : ['quark', 'baidu'];
        const cfg = store.getConfig();
        const result = await discover.searchExternalIndexer(
          cfg.indexerUrl || '',
          kw,
          { cloudTypes, refresh }
        );
        return sendJson(res, result.ok ? 200 : 502, result);
      }

      // 4. 配置读取与保存
      if (method === 'GET' && pathname === '/api/config') {
        return sendJson(res, 200, { ok: true, config: store.getPublicConfig() });
      }
      if (method === 'POST' && pathname === '/api/config') {
        const body = await readJsonBody(req);
        const updated = store.updateConfig(body);
        jellyfinProbeCache.checkedAt = 0; // 刷新 Jellyfin 探测缓存
        indexerProbeCache.checkedAt = 0;   // 刷新外部索引插件探测缓存
        log('info', '已保存系统配置');
        return sendJson(res, 200, { ok: true, config: updated });
      }

      // 5. 测试网盘 Cookie 连通性
      if (method === 'POST' && pathname === '/api/test-auth') {
        const body = await readJsonBody(req);
        const provider = body.provider;
        const cfg = store.getConfig();
        if (provider === 'quark') {
          const cookie = (body.cookie && body.cookie.trim()) || cfg.quarkCookie;
          const result = await quark.testAuth(cookie);
          return sendJson(res, 200, result);
        }
        if (provider === 'baidu') {
          const cookie = (body.cookie && body.cookie.trim()) || cfg.baiduCookie;
          const result = await baidu.testAuth(cookie);
          return sendJson(res, 200, result);
        }
        return sendJson(res, 400, { ok: false, message: '请指定 provider 为 quark 或 baidu' });
      }

      // 6. 订阅源列表
      if (method === 'GET' && pathname === '/api/sources') {
        return sendJson(res, 200, { ok: true, sources: store.getDb().sources });
      }

      // 7. 新增订阅源（支持粘贴整段混杂文本，自动提取夸克/百度链接并立即入库）
      if (method === 'POST' && pathname === '/api/sources') {
        const body = await readJsonBody(req);
        const rawText = String(body.text || body.url || '').trim();
        const category = ['movie', 'tv', 'anime'].includes(body.category) ? body.category : 'auto';
        const autoWatch = body.autoWatch !== false;
        const customTitle = String(body.title || '').trim();
        const syncNow = body.syncNow !== false;

        if (!rawText) {
          return sendJson(res, 400, { ok: false, message: '请粘贴至少一条夸克或百度网盘分享链接' });
        }

        const parsed = [
          ...quark.parseQuarkShareUrl(rawText),
          ...baidu.parseBaiduShareUrl(rawText),
        ];
        if (!parsed.length) {
          return sendJson(res, 400, {
            ok: false,
            message: '未识别到有效的夸克网盘或百度网盘分享链接',
          });
        }

        const db = store.getDb();
        const createdSources = [];
        const syncResults = [];

        for (const p of parsed) {
          const shareKey = p.provider === 'quark' ? p.pwdId : p.surl;
          let existing = db.sources.find((s) => s.provider === p.provider && s.shareKey === shareKey);
          if (existing) {
            if (p.passcode) existing.passcode = p.passcode;
            if (customTitle && parsed.length === 1) {
              existing.title = customTitle;
              existing.hasCustomTitle = true;
            }
            existing.category = category;
            existing.autoWatch = autoWatch;
            createdSources.push(existing);
          } else {
            const newSource = {
              id: makeId('src'),
              provider: p.provider,
              shareUrl: p.shareUrl,
              shareKey,
              passcode: p.passcode || '',
              title: parsed.length === 1 ? customTitle : '',
              hasCustomTitle: Boolean(customTitle && parsed.length === 1),
              category,
              autoWatch,
              videoCount: 0,
              createdAt: new Date().toISOString(),
              lastSyncAt: '',
              lastError: '',
            };
            db.sources.unshift(newSource);
            createdSources.push(newSource);
          }
        }
        store.saveDb();

        if (syncNow) {
          for (const s of createdSources) {
            try {
              const r = await syncSource(s.id);
              syncResults.push({ id: s.id, ok: true, videoCount: r.videoCount, addedCount: r.addedCount });
            } catch (err) {
              s.lastError = err.message;
              store.saveDb();
              log('warn', `新链接首次扫描失败「${s.shareUrl}」：${err.message}`);
              syncResults.push({ id: s.id, ok: false, message: err.message });
            }
          }
        }

        return sendJson(res, 200, {
          ok: true,
          sources: createdSources,
          syncResults,
          stats: computeStats(db),
        });
      }

      // 8. 全部立即同步
      if (method === 'POST' && pathname === '/api/sync-all') {
        const result = await syncAllSources(false);
        return sendJson(res, 200, { ok: true, ...result, stats: computeStats(store.getDb()) });
      }

      // 9. 单个订阅源操作（同步 / 修改 / 删除）
      const sourceMatch = pathname.match(/^\/api\/sources\/([^/]+)(\/sync)?$/);
      if (sourceMatch) {
        const sourceId = decodeURIComponent(sourceMatch[1]);
        const isSync = Boolean(sourceMatch[2]);

        if (method === 'POST' && isSync) {
          const result = await syncSource(sourceId);
          return sendJson(res, 200, { ok: true, ...result, stats: computeStats(store.getDb()) });
        }

        if (method === 'PATCH' && !isSync) {
          const body = await readJsonBody(req);
          const db = store.getDb();
          const source = db.sources.find((s) => s.id === sourceId);
          if (!source) return sendJson(res, 404, { ok: false, message: '订阅源不存在' });
          let needRebuild = false;
          if (typeof body.autoWatch === 'boolean') source.autoWatch = body.autoWatch;
          if (typeof body.title === 'string' && body.title.trim()) {
            source.title = body.title.trim();
            source.hasCustomTitle = true;
            needRebuild = true;
          }
          if (['auto', 'movie', 'tv', 'anime'].includes(body.category) && body.category !== source.category) {
            source.category = body.category;
            needRebuild = true;
          }
          if (body.seasonOverride !== undefined) {
            const ov = Number(body.seasonOverride);
            if (Number.isInteger(ov) && ov > 0 && ov <= 99) {
              source.seasonOverride = ov;
              needRebuild = true;
            } else if (body.seasonOverride === null || body.seasonOverride === '' || ov === 0) {
              delete source.seasonOverride;
              needRebuild = true;
            }
          }

          if (needRebuild) {
            const srcItems = Object.values(db.items).filter((i) => i.sourceId === sourceId);
            const topDirs = new Set(
              srcItems.map((i) => String(i.folderPath || '').split(/[\\/]+/).filter(Boolean)[0] || '')
            );
            const preferSourceTitle = Boolean(source.hasCustomTitle && source.title && topDirs.size <= 1);
            const { omitTvYear, folderSeasonMap } = planSourceTvNormalization(srcItems, source, preferSourceTitle);
            for (const item of srcItems) {
              const overrideSeason = folderSeasonMap.get(String(item.folderPath || ''));
              const meta = parseMediaMeta(
                item.folderPath,
                item.fileName,
                source.category || 'auto',
                source.title,
                { preferSourceTitle, omitTvYear, overrideSeason }
              );
              item.category = meta.category;
              item.title = meta.title;
              item.year = meta.year;
              item.season = meta.season;
              item.episode = meta.episode;
              item.quality = meta.quality;
              item.strmRelPath = meta.strmRelPath;
            }
          }

          store.saveDb();
          if (needRebuild) {
            await rebuildStrm(true);
            log('info', `已更新「${source.title || source.shareUrl}」命名/分类并重建海报墙索引`);
          }
          return sendJson(res, 200, { ok: true, source, stats: computeStats(db) });
        }

        if (method === 'DELETE' && !isSync) {
          const db = store.getDb();
          const idx = db.sources.findIndex((s) => s.id === sourceId);
          if (idx < 0) return sendJson(res, 404, { ok: false, message: '订阅源不存在' });
          const removed = db.sources.splice(idx, 1)[0];
          for (const [itemId, item] of Object.entries(db.items)) {
            if (item.sourceId === sourceId) {
              delete db.items[itemId];
              directUrlCache.delete(itemId);
            }
          }
          store.saveDb();
          await rebuildStrm(true);
          log('info', `已移除订阅源「${removed.title || removed.shareUrl}」并清理对应海报索引`);
          return sendJson(res, 200, { ok: true, stats: computeStats(db) });
        }
      }

      // 10. 临时缓存列表与清理
      if (method === 'GET' && pathname === '/api/cache') {
        const db = store.getDb();
        const items = Object.values(db.items || {})
          .filter((i) => i && i.cachedRef)
          .sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0))
          .map((i) => ({
            id: i.id,
            provider: i.provider,
            title: i.title,
            fileName: i.fileName,
            sizeGB: Math.round(((Number(i.size) || 0) / 1024 ** 3) * 100) / 100,
            lastPlayedAt: i.lastPlayedAt,
            cachedAt: i.cachedAt,
          }));
        return sendJson(res, 200, { ok: true, items, stats: computeStats(db) });
      }

      if (method === 'POST' && pathname === '/api/cache/clean') {
        const body = await readJsonBody(req);
        const result = await enforceCacheQuota({ forceAll: body.forceAll === true });
        return sendJson(res, 200, { ok: true, ...result, stats: computeStats(store.getDb()) });
      }

      sendJson(res, 404, { ok: false, message: `未知接口：${method} ${pathname}` });
    } catch (err) {
      sendJson(res, 500, { ok: false, message: err.message || '服务器内部错误' });
    }
  });

  function closeAll() {
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return {
    server,
    store,
    syncSource,
    syncAllSources,
    resolvePlayableStream,
    enforceCacheQuota,
    rebuildStrm,
    runAutoCurateNow,
    closeAll,
  };
}

// 仅作为主入口直接启动时监听端口（被单测 import 时不自动监听）
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  // 守护进程全局异常兜底：避免个别网络瞬断把整个 8686 引擎撞重启
  process.on('unhandledRejection', (reason) => {
    console.error('[warn] 捕获未处理的异步异常（已忽略防崩溃）：', reason?.message || reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[warn] 捕获未捕获异常（已记录防崩溃）：', err?.message || err);
  });

  const app = createAppServer();
  // 启动时顺手增量更新现有 .strm（确保带上视频真实后缀）
  app.rebuildStrm(false).catch(() => {});
  const cfg = app.store.getConfig();
  const port = Number(process.env.TV_CINEMA_PORT || cfg.port || 8686);
  app.server.listen(port, '0.0.0.0', () => {
    app.store.appendLog('info', `云影院引擎已启动，监听端口 ${port}（Jellyfin 目标：${cfg.jellyfinUrl}）`);
    console.log(`全屋免费 4K 云影院控制中心已启动：http://0.0.0.0:${port}`);
    console.log(`局域网访问地址：http://${cfg.lanHost}:${port}  |  Jellyfin 海报墙：${cfg.jellyfinUrl}`);
  });

  const gracefulStop = () => {
    app.closeAll().then(() => process.exit(0));
  };
  process.on('SIGINT', gracefulStop);
  process.on('SIGTERM', gracefulStop);
}

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W';
