/**
 * 公开片单元数据参考榜（豆瓣公开接口）+ 可选外部开源索引插件客户端（零外部依赖）
 * - 仅提供本地个人媒体库管理；外部索引插件默认关闭，须由用户自行部署合规开源项目后按标准 HTTP 接口对接
 * - 海报代理严格限制 *.doubanio.com 白名单，彻底防 SSRF
 */

import { parseQuarkShareUrl } from './quark.mjs';
import { parseBaiduShareUrl } from './baidu.mjs';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const DISCOVER_TABS = Object.freeze({
  hot_tv: { label: '热门剧集', type: 'tv', tag: '热门', sort: 'recommend', mediaCategory: 'tv' },
  hot_movie: { label: '热门电影', type: 'movie', tag: '热门', sort: 'recommend', mediaCategory: 'movie' },
  new_movie: { label: '最新电影', type: 'movie', tag: '最新', sort: 'time', mediaCategory: 'movie' },
  cn_tv: { label: '国产热剧', type: 'tv', tag: '国产剧', sort: 'recommend', mediaCategory: 'tv' },
  us_tv: { label: '美剧', type: 'tv', tag: '美剧', sort: 'recommend', mediaCategory: 'tv' },
  anime: { label: '动漫新番', type: 'tv', tag: '日本动画', sort: 'recommend', mediaCategory: 'anime' },
});

const DOUBAN_CACHE_TTL_MS = 30 * 60 * 1000;
const doubanCache = new Map(); // cacheKey -> { expiresAt, payload }

/**
 * 严格校验海报 URL 是否为合法豆瓣图片域名（防 SSRF）
 */
export function isAllowedPosterUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return /^img\d*\.doubanio\.com$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * 获取豆瓣公开热门榜单（带 30 分钟内存缓存）
 */
export async function fetchDoubanHot(tab = 'hot_tv', page = 0) {
  const safeTab = DISCOVER_TABS[tab] ? tab : 'hot_tv';
  const cfg = DISCOVER_TABS[safeTab];
  const safePage = Math.max(0, Math.min(20, Number.parseInt(page, 10) || 0));
  const pageLimit = 18;
  const pageStart = safePage * pageLimit;
  const cacheKey = `${safeTab}:${safePage}`;

  const hit = doubanCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.payload;
  }

  const url =
    `https://movie.douban.com/j/search_subjects?type=${encodeURIComponent(cfg.type)}` +
    `&tag=${encodeURIComponent(cfg.tag)}` +
    `&sort=${encodeURIComponent(cfg.sort)}` +
    `&page_limit=${pageLimit}&page_start=${pageStart}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Referer': 'https://movie.douban.com/',
        'Accept': 'application/json, text/plain, */*',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`豆瓣榜单接口返回 HTTP ${res.status}`);
    }
    const json = await res.json();
    const subjects = Array.isArray(json?.subjects) ? json.subjects : [];
    const items = subjects.map((s) => ({
      id: String(s.id || ''),
      title: String(s.title || '').trim(),
      rate: String(s.rate || '').trim(),
      cover: String(s.cover || '').replace(/^http:\/\//i, 'https://'),
      isNew: Boolean(s.is_new),
      episodesInfo: String(s.episodes_info || '').trim(),
      mediaCategory: cfg.mediaCategory,
    }));

    const payload = {
      ok: true,
      tab: safeTab,
      tabLabel: cfg.label,
      page: safePage,
      items,
      hasMore: items.length >= pageLimit,
    };
    doubanCache.set(cacheKey, { expiresAt: Date.now() + DOUBAN_CACHE_TTL_MS, payload });
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 代理豆瓣海报图（解决浏览器 Referer 防盗链裂图）
 */
export async function proxyDoubanPoster(rawUrl, res) {
  if (!isAllowedPosterUrl(rawUrl)) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, message: '非法的海报地址' }));
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const upstream = await fetch(rawUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Referer': 'https://movie.douban.com/',
      },
      signal: controller.signal,
    });
    if (!upstream.ok) {
      res.writeHead(upstream.status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('海报加载失败');
      return;
    }
    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': String(buf.length),
      'Cache-Control': 'public, max-age=86400',
    });
    res.end(buf);
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`海报代理异常：${err.message}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 解析并打分排序外部开源索引插件返回的候选结果
 * 兼容 data.merged_by_type 与顶层 merged_by_type 两种响应结构
 */
export function scoreAndNormalizeIndexerResults(rawJson, cloudTypes = ['quark', 'baidu']) {
  const allowed = new Set(Array.isArray(cloudTypes) && cloudTypes.length ? cloudTypes : ['quark', 'baidu']);
  const merged = rawJson?.data?.merged_by_type || rawJson?.merged_by_type || {};
  const list = [];
  const seenUrls = new Set();

  for (const provider of ['quark', 'baidu']) {
    if (!allowed.has(provider)) continue;
    const entries = Array.isArray(merged[provider]) ? merged[provider] : [];
    for (const item of entries) {
      const rawUrl = String(item?.url || '').trim();
      if (!rawUrl) continue;
      const note = String(item?.note || item?.title || '').trim();
      const rawPwd = String(item?.password || item?.passcode || '').trim();
      const combinedText = `${note} ${rawUrl}${rawPwd ? ` 提取码:${rawPwd}` : ''}`;

      // 用已有严谨正则标准化提取链接与提取码
      const parsedArr = provider === 'quark'
        ? parseQuarkShareUrl(combinedText)
        : parseBaiduShareUrl(combinedText);
      const parsed = parsedArr[0];
      const shareUrl = parsed ? parsed.shareUrl : rawUrl.split('?')[0];
      const passcode = rawPwd || parsed?.passcode || '';
      const dedupeKey = `${provider}:${shareUrl.toLowerCase()}`;
      if (seenUrls.has(dedupeKey)) continue;
      seenUrls.add(dedupeKey);

      const dtStr = String(item?.datetime || item?.time || '').trim();
      const dtMs = dtStr ? Date.parse(dtStr) : 0;
      const tags = [];
      let score = 0;

      // 网盘画质/完整性加分
      if (provider === 'quark') score += 8; // 夸克秒播直链主力优先
      if (/4K|2160p/i.test(note)) { score += 45; tags.push('4K'); }
      if (/HDR|DV|杜比视界/i.test(note)) { score += 16; tags.push('HDR'); }
      if (/REMUX|蓝光原盘|高码率/i.test(note)) { score += 14; tags.push('高码'); }
      if (/全集|合集|完结|全\d+集|更新至|持续更新|日更/i.test(note)) { score += 22; tags.push('全集/更新'); }
      if (/1080p/i.test(note) && !tags.includes('4K')) { score += 10; tags.push('1080P'); }
      if (/国语|中字|双语|简繁/i.test(note)) score += 6;

      // 广告 / 预告 / 无关短剧降权
      if (/预告片?|花絮|抢先版|枪版|TS版|TC版|解说|小说|TXT|PDF|电子书|短剧合集/i.test(note)) {
        score -= 40;
      }
      if (/加微|V信|公众号|付费|代找|私信/i.test(note)) {
        score -= 50;
      }

      // 时间新鲜度适度加分（近 90 天内）
      if (dtMs > 0 && Number.isFinite(dtMs)) {
        const ageDays = Math.max(0, (Date.now() - dtMs) / 86400000);
        if (ageDays <= 30) score += 15;
        else if (ageDays <= 90) score += 8;
      }

      list.push({
        provider,
        url: shareUrl,
        passcode,
        shareText: passcode ? `${shareUrl} 提取码:${passcode}` : shareUrl,
        note: note || `${provider === 'quark' ? '夸克' : '百度'}资源`,
        datetime: dtStr,
        source: String(item?.source || '').trim(),
        tags,
        score,
        _ts: Number.isFinite(dtMs) ? dtMs : 0,
      });
    }
  }

  list.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b._ts - a._ts;
  });

  return list.slice(0, 30).map(({ _ts, ...rest }) => rest);
}

/**
 * 调用用户自行对接的可选外部开源索引插件（标准 HTTP JSON 接口，默认未配置关闭）
 */
export async function searchExternalIndexer(indexerUrl, keyword, { cloudTypes = ['quark', 'baidu'], refresh = false } = {}) {
  const kw = String(keyword || '').trim();
  if (!kw) return { ok: false, message: '请输入要检索的关键词', items: [] };
  const base = String(indexerUrl || '').trim().replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      keyword: kw,
      total: 0,
      items: [],
      message: '尚未配置外部开源索引插件。本工具不内置资源站，你可在下方设置填入自行部署的合规开源检索服务地址，或直接手动粘贴个人合法拥有的网盘视频链接。',
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const res = await fetch(`${base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kw,
        res: 'merge',
        cloud_types: cloudTypes,
        refresh: Boolean(refresh),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`外部开源索引插件返回 HTTP ${res.status}`);
    }
    const json = await res.json();
    const items = scoreAndNormalizeIndexerResults(json, cloudTypes);
    return { ok: true, keyword: kw, total: items.length, items };
  } catch (err) {
    return {
      ok: false,
      keyword: kw,
      total: 0,
      items: [],
      message: `连接外部开源索引插件失败：${err.message}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 轻量探测用户可选配置的外部开源索引插件是否在线
 */
export async function probeExternalIndexer(indexerUrl) {
  const base = String(indexerUrl || '').trim().replace(/\/+$/, '');
  if (!base) {
    return { online: false, configured: false, url: '', healthy: false, reason: '未配置可选外部开源索引插件' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const res = await fetch(`${base}/api/health`, { signal: controller.signal });
    const online = res.status > 0 && res.status < 500;
    return { online, configured: true, url: base, healthy: online, reason: online ? '' : `HTTP ${res.status}` };
  } catch {
    return { online: false, configured: true, url: base, healthy: false, reason: '无法连接配置的外部开源索引插件' };
  } finally {
    clearTimeout(timer);
  }
}

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W';
