/**
 * 可选自动归档巡检引擎（零外部依赖）
 * - 仅在用户自行配置外部开源索引插件地址后启用；默认关闭，不内置任何第三方资源站点
 * - 按画质门槛严格筛选（默认：优先 4K HDR / 杜比视界，无 HDR 先收普通 4K，绝不收 1080P 及以下）
 * - 零转存真实扫目录验货：防失效顺延、防预告片/假资源、防电影串剧集、防重复建墙
 * - 仅写入几 KB 的 .strm 索引，0 GB 提前占用网盘空间
 */

import { DISCOVER_TABS } from './discover.mjs';
import { parseQuarkShareUrl } from './quark.mjs';
import { parseBaiduShareUrl } from './baidu.mjs';
import { extractEpisode } from './strm.mjs';

const BAD_TITLE_RE =
  /预告片?|花絮|抢先版|枪版|TS版|TC版|\bCAM\b|解说|小说|TXT|PDF|电子书|短剧合集|加微|V信|公众号|付费|代找|私信/i;
const EXTRA_VIDEO_RE = /花絮|特辑|幕后|预告|先导|宣传片|彩蛋|采访|片花|定档|纪录片/i;
const EPISODE_HINT_RE = /(?:S\d{1,2}E\d{1,3}|EP\d{1,3}|第\d{1,3}[集话期])/i;
const LOW_QUALITY_FILE_RE = /(?:720p|480p|\bTC\b|\bTS\b)/i;
const HIGH_4K_FILE_RE = /(?:4K|2160p|UHD)/i;
const ALL_SEASON_HINT_RE = /合集|全季|全\d+[季部]|1\s*[-~～到至]\s*\d/i;
const SEASON_PART_ONLY_RE = /^(?:第\s*[一二三四五六七八九十\d]+\s*[季部期]|Season\s*\d+|S\d{1,2}|(?:19|20)\d{2})$/i;
const SHORT_TITLE_SUFFIX_RE =
  /^(?:全|更|第|合集|完结|国语|粤语|日语|韩语|英语|双语|中字|简|繁|蓝光|杜比|高码|原盘|版|电影|剧集|韩剧|日剧|美剧|国产|动漫|动画|番剧|综艺|无删减|未删减|修复)/;
const CJK_OR_LATIN_RE = /[\u4e00-\u9fffA-Za-z]/;
const CN_SEASON_MAP = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function parseCnOrInt(token) {
  const s = String(token || '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  if (s.length === 1 && CN_SEASON_MAP[s]) return CN_SEASON_MAP[s];
  if (s.startsWith('十') && s.length === 2 && CN_SEASON_MAP[s[1]]) return 10 + CN_SEASON_MAP[s[1]];
  if (s.length === 2 && s[1] === '十' && CN_SEASON_MAP[s[0]]) return CN_SEASON_MAP[s[0]] * 10;
  if (s.length === 3 && s[1] === '十' && CN_SEASON_MAP[s[0]] && CN_SEASON_MAP[s[2]]) {
    return CN_SEASON_MAP[s[0]] * 10 + CN_SEASON_MAP[s[2]];
  }
  return null;
}

/**
 * 提取文本中的季号（返回数字或 null）
 */
function extractSeasonNum(text = '') {
  const s = String(text || '');
  const mCn = s.match(/第\s*([一二三四五六七八九十\d]+)\s*[季部期]/);
  if (mCn) return parseCnOrInt(mCn[1]);
  const mEn = s.match(/(?:^|[^A-Za-z0-9])(?:Season\s*|S)(\d{1,2})(?:$|[^0-9])/i);
  if (mEn) return Number(mEn[1]);
  return null;
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 短片名（归一化长度 <= 3）严格词边界匹配，避免《信号》命中《求救信号》或《求z救z信z号》
 */
function matchesShortTitleWithBoundary(rawTitle, noteText) {
  const note = String(noteText || '');
  const chars = Array.from(String(rawTitle || '').trim()).filter((ch) => !/[\s\-—–_·・•:：;；,，.。!！?？'"“”‘’()（）\[\]【】《》<>「」『』/\\]/.test(ch));
  if (!chars.length || !note) return false;
  // 字符间允许至多 1 个常见防和谐分隔符
  const pattern = chars.map(escapeRegExp).join('[.\\s·・_-]?');
  const re = new RegExp(pattern, 'gi');
  let m;
  while ((m = re.exec(note)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    const prev = start > 0 ? note[start - 1] : '';
    const nextRest = note.slice(end);
    const nextChar = nextRest ? nextRest[0] : '';

    const prevOk = !prev || !CJK_OR_LATIN_RE.test(prev);
    const nextOk =
      !nextChar ||
      !CJK_OR_LATIN_RE.test(nextChar) ||
      SHORT_TITLE_SUFFIX_RE.test(nextRest);

    if (prevOk && nextOk) return true;
    if (m[0].length === 0) re.lastIndex += 1;
  }
  return false;
}

/**
 * 归一化片名，用于去重与相关性匹配
 * 去除尾部年份、季数后缀、空白及所有中英文标点，转小写
 */
export function normalizeTitleKey(title = '') {
  return String(title || '')
    .replace(/\s*[（(]\s*(?:19|20)\d{2}\s*[)）]\s*$/g, '')
    .replace(/\s*第[一二三四五六七八九十\d]+季\s*$/g, '')
    .replace(/\s*S\d{1,2}\s*$/i, '')
    // 兼容 OpenWrt 无 ICU 版 Node.js，不使用 \p{P}/\p{S} Unicode 属性转义
    .replace(/[\s\-—–_·・•:：;；,，.。!！?？'"“”‘’()（）\[\]【】《》<>「」『』/\\|@#$%^&*+=~`]+/g, '')
    .toLowerCase();
}

/**
 * 判断候选条目名称/备注是否确实对应目标影片，避免搜进杂烩合集、同系列旧作或子串假匹配
 */
export function isTitleRelevant(subjectTitle, noteText) {
  const rawTitle = String(subjectTitle || '').trim();
  const rawNote = String(noteText || '').trim();
  const noteNorm = normalizeTitleKey(rawNote);
  if (!rawTitle || !noteNorm) return false;

  // 1. 季数冲突拦截：目标片名明确带季号时，拒绝只标注了其他季号（且非全季/合集）的旧季资源
  const targetSeason = extractSeasonNum(rawTitle);
  if (targetSeason !== null && !ALL_SEASON_HINT_RE.test(rawNote)) {
    const noteMatchesTarget =
      new RegExp(`第\\s*(?:${targetSeason}|${Object.keys(CN_SEASON_MAP).find((k) => CN_SEASON_MAP[k] === targetSeason) || targetSeason})\\s*[季部期]`).test(rawNote) ||
      new RegExp(`(?:^|[^A-Za-z0-9])(?:Season\\s*|S)0?${targetSeason}(?:$|[^0-9])`, 'i').test(rawNote);
    if (!noteMatchesTarget) {
      const noteSeason = extractSeasonNum(rawNote);
      if (noteSeason !== null && noteSeason !== targetSeason) {
        return false;
      }
    }
  }

  const baseTitle = rawTitle
    .replace(/\s*[（(]\s*(?:19|20)\d{2}\s*[)）]\s*$/g, '')
    .replace(/\s*(?:第\s*[一二三四五六七八九十\d]+\s*[季部期]|Season\s*\d+|S\d{1,2})\s*$/i, '')
    .trim();
  const fullNorm = normalizeTitleKey(baseTitle || rawTitle);
  if (!fullNorm) return false;

  // 2. 系列主名 + 副标题双校验（如「JOJO的奇妙冒险 飙马野郎」）：严禁只凭系列主名放行其他部旧作
  let mainPart = '';
  let subPart = '';
  const colonIdx = baseTitle.search(/[:：]/);
  if (colonIdx > 0) {
    mainPart = baseTitle.slice(0, colonIdx).trim();
    subPart = baseTitle.slice(colonIdx + 1).trim();
  } else {
    const wsParts = baseTitle.split(/\s+/).filter(Boolean);
    if (wsParts.length >= 2) {
      mainPart = wsParts[0].trim();
      subPart = wsParts.slice(1).join(' ').trim();
    }
  }

  if (mainPart && subPart && !SEASON_PART_ONLY_RE.test(subPart)) {
    const mainNorm = normalizeTitleKey(mainPart);
    const subNorm = normalizeTitleKey(subPart);
    if (mainNorm.length >= 2 && subNorm.length >= 2) {
      if (noteNorm.includes(fullNorm)) return true;
      return noteNorm.includes(mainNorm) && noteNorm.includes(subNorm);
    }
  }

  // 3. 短片名（归一化长度 <= 3，如《信号》《故土》）启用严格词边界匹配
  if (fullNorm.length <= 3) {
    return matchesShortTitleWithBoundary(baseTitle || rawTitle, rawNote);
  }

  return noteNorm.includes(fullNorm);
}

/**
 * 按画质门槛评估单个候选条目
 * qualityMode: 'hdr_only' | '4k_prefer_hdr' | '1080p_fallback'
 * options: { allowQuark?: boolean, allowBaidu?: boolean }（夸克主力优先，单盘模式严格只放行已配置网盘）
 */
export function evaluateCandidateQuality(candidate, qualityMode = '4k_prefer_hdr', { allowQuark = true, allowBaidu = false } = {}) {
  if (!candidate) {
    return { ok: false, reason: '候选为空' };
  }
  const provider = candidate.provider;
  const allowed = (allowQuark && provider === 'quark') || (allowBaidu && provider === 'baidu');
  if (!allowed) {
    return { ok: false, reason: '非当前允许的网盘源' };
  }
  const note = String(candidate.note || '');
  if (BAD_TITLE_RE.test(note)) {
    return { ok: false, reason: '命中预告/枪版/广告过滤词' };
  }

  const is4k = /4K|2160p|UHD/i.test(note);
  const isHdr = /HDR|DV|DoVi|Dolby|杜比视界|HDR10|HDR\.?Vivid|菁彩/i.test(note);
  const is1080 = /1080p|蓝光|REMUX/i.test(note);
  const baseScore = Number(candidate.score) || 0;
  // 夸克主力额外 +15 优先于百度兜底
  const providerBonus = provider === 'quark' ? 15 : 0;

  if (qualityMode === 'hdr_only') {
    if (!is4k || !isHdr) {
      return { ok: false, reason: '未达到纯 4K HDR/杜比视界门槛' };
    }
    return { ok: true, tierLabel: '4K HDR', rankScore: baseScore + 60 + providerBonus };
  }

  if (qualityMode === '1080p_fallback') {
    if (!is4k && !is1080) {
      return { ok: false, reason: '低于 1080P 高清门槛' };
    }
    if (is4k && isHdr) return { ok: true, tierLabel: '4K HDR', rankScore: baseScore + 60 + providerBonus };
    if (is4k) return { ok: true, tierLabel: '4K', rankScore: baseScore + 30 + providerBonus };
    return { ok: true, tierLabel: '1080P', rankScore: baseScore + providerBonus };
  }

  // 默认：4k_prefer_hdr（严格优先 4K HDR，无 HDR 可先收普通 4K，不收 1080P 及以下）
  if (!is4k) {
    return { ok: false, reason: '未达到 4K 门槛' };
  }
  if (isHdr) {
    return { ok: true, tierLabel: '4K HDR', rankScore: baseScore + 40 + providerBonus };
  }
  return { ok: true, tierLabel: '4K', rankScore: baseScore + providerBonus };
}

/**
 * 对夸克零转存扫回的真实视频文件列表做验货，防止假链接/预告片/电影串剧集
 */
export function validateVerifiedVideos(videos, mediaCategory = 'movie', qualityMode = '4k_prefer_hdr') {
  if (!Array.isArray(videos) || videos.length === 0) {
    return { ok: false, reason: '分享内无可用视频文件' };
  }

  const sizes = videos.map((v) => Number(v?.size) || 0);
  const maxSize = Math.max(0, ...sizes);
  const names = videos.map((v) => String(v?.fileName || ''));
  const strict4k = qualityMode === '4k_prefer_hdr' || qualityMode === 'hdr_only';

  if (mediaCategory === 'movie') {
    if (videos.length > 6) {
      return { ok: false, reason: `电影候选内含 ${videos.length} 个视频，疑似剧集或大合集` };
    }
    const epCount = names.filter((n) => EPISODE_HINT_RE.test(n)).length;
    if (epCount >= 3) {
      return { ok: false, reason: `命中 ${epCount} 个剧集集号特征，拒绝误入电影库` };
    }
    // 已知体积且处于 4K 门槛时，拦截过小预告片/假 4K 文件（< 1.2 GB）
    if (strict4k && maxSize > 0 && maxSize < 1.2 * 1024 ** 3) {
      return { ok: false, reason: `最大视频仅 ${(maxSize / 1024 ** 3).toFixed(2)} GB，疑似预告片或低码假 4K` };
    }
    return { ok: true, reason: '电影验货通过' };
  }

  // 剧集 / 动漫验货
  if (maxSize > 0 && maxSize < 120 * 1024 ** 2) {
    return { ok: false, reason: `最大单集仅 ${(maxSize / 1024 ** 2).toFixed(0)} MB，疑似极糊压缩或假资源` };
  }
  if (videos.length === 1) {
    const only = videos[0];
    const hasEp =
      extractEpisode(only.fileName) !== null ||
      EPISODE_HINT_RE.test(only.fileName || '') ||
      EPISODE_HINT_RE.test(only.folderPath || '');
    if (!hasEp) {
      return { ok: false, reason: '分享内仅 1 个无集号视频，疑似单部电影误入剧集库' };
    }
  } else if (videos.length >= 2) {
    // 拦截纯花絮/特辑空壳源（例如 7 条幕后花絮 + 1 期衍生节目，无正片连续剧集）
    const mainEpCount = videos.filter((v) => {
      const fn = String(v?.fileName || '');
      const fp = String(v?.folderPath || '');
      return extractEpisode(fn) !== null && !EXTRA_VIDEO_RE.test(fn) && !EXTRA_VIDEO_RE.test(fp);
    }).length;
    if (mainEpCount < 2) {
      return { ok: false, reason: '分享内多为花絮/特辑，缺少正片剧集' };
    }
  }
  if (strict4k) {
    const allLow = names.length > 0 && names.every((n) => LOW_QUALITY_FILE_RE.test(n) && !HIGH_4K_FILE_RE.test(n));
    if (allLow) {
      return { ok: false, reason: '实扫文件名均为标清/720P，不符合 4K 门槛' };
    }
  }
  return { ok: true, reason: '剧集验货通过' };
}

/**
 * 为带季数或明确独立副标题的片名生成精确回退搜索词
 * - 有季数后缀时仅剥离季数（例如「咒术回战 第三季」→「咒术回战」）
 * - 有独立副标题时提取副标题（例如「JOJO的奇妙冒险 飙马野郎」→「飙马野郎」），严禁截成系列头词
 */
export function buildFallbackKeyword(title = '') {
  const raw = String(title || '').trim();
  if (!raw) return '';

  // 第一优先：仅剥离尾部明确季数/部数/期数后缀
  const strippedSeason = raw
    .replace(/\s*(?:第\s*[一二三四五六七八九十\d]+\s*[季部期]|Season\s*\d+|S\d{1,2})\s*$/i, '')
    .trim();
  if (strippedSeason && strippedSeason.length >= 2 && strippedSeason !== raw) {
    return strippedSeason;
  }

  // 第二优先：按冒号或空格拆分，仅返回满足长度要求的独立副标题（绝不返回系列主名）
  let head = '';
  let tail = '';
  const colonIdx = raw.search(/[:：]/);
  if (colonIdx > 0) {
    head = raw.slice(0, colonIdx).trim();
    tail = raw.slice(colonIdx + 1).trim();
  } else {
    const parts = raw.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      head = parts[0].trim();
      tail = parts[parts.length - 1].trim();
    }
  }

  if (
    head.length >= 2 &&
    tail.length >= 3 &&
    tail !== raw &&
    !SEASON_PART_ONLY_RE.test(tail)
  ) {
    return tail;
  }
  return '';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 执行一轮全自动 4K HDR 追热榜上新巡检
 * @param {object} deps { store, discover, quark, addAndSyncSource, log, onProgress }
 * @param {object} options { maxTotalNew, delayMs, probeCandidatesPerTitle }
 */
export async function runAutoCurateCycle(deps, options = {}) {
  const { store, discover, quark, baidu = null, addAndSyncSource, log = () => {}, onProgress = () => {} } = deps;
  const maxTotalNew = Math.max(1, Number(options.maxTotalNew) || 12);
  const delayMs = options.delayMs !== undefined ? Math.max(0, Number(options.delayMs)) : 700;
  const probeCandidatesPerTitle = Math.max(1, Math.min(8, Number(options.probeCandidatesPerTitle) || 6));

  const cfg = store.getConfig();
  const hasQuark = Boolean(cfg.quarkCookie && String(cfg.quarkCookie).trim());
  const allowBaidu = Boolean(cfg.baiduCookie && String(cfg.baiduCookie).trim() && baidu && typeof baidu.resolveShareAndListVideos === 'function');
  if (!hasQuark && !allowBaidu) {
    return { ok: false, message: '请先配置夸克或百度网盘 Cookie 后再开启自动上新' };
  }
  const cloudTypes = [];
  if (hasQuark) cloudTypes.push('quark');
  if (allowBaidu) cloudTypes.push('baidu');

  const indexerUrl = String(cfg.indexerUrl || '').trim();
  if (!indexerUrl) {
    return {
      ok: false,
      message: '尚未配置外部开源索引插件。如需自动检索归档，请自行部署合规开源检索服务并在设置中填入地址；也可直接手动粘贴个人合法拥有的视频分享链接。',
    };
  }
  // 巡检前先核验用户配置的外部开源索引插件健康状态
  if (typeof discover.probeExternalIndexer === 'function') {
    const idxProbe = await discover.probeExternalIndexer(indexerUrl);
    if (!idxProbe || !idxProbe.online) {
      return {
        ok: false,
        message: `外部开源索引插件当前不可达，已跳过本轮巡检（${idxProbe?.reason || '请检查自建插件是否已启动'}）`,
      };
    }
  }

  const qualityMode = ['hdr_only', '4k_prefer_hdr', '1080p_fallback'].includes(cfg.autoCurateQuality)
    ? cfg.autoCurateQuality
    : '4k_prefer_hdr';
  const perTabLimit = Math.max(1, Math.min(15, Number(cfg.autoCuratePerTabLimit) || 6));
  const rawTabs = Array.isArray(cfg.autoCurateTabs) ? cfg.autoCurateTabs : [];
  const tabs = rawTabs.filter((t) => Boolean(DISCOVER_TABS[t]));
  if (!tabs.length) {
    return { ok: false, message: '请至少勾选一个要自动追更的榜单分类' };
  }

  const db = store.getDb();
  const existingTitles = new Set();
  const existingShareKeys = new Set();

  for (const s of db.sources || []) {
    if (s?.title) {
      const k = normalizeTitleKey(s.title);
      if (k) existingTitles.add(k);
    }
    if (s?.shareKey && (s.provider === 'quark' || s.provider === 'baidu')) {
      existingShareKeys.add(`${s.provider}:${String(s.shareKey)}`);
    }
  }
  for (const it of Object.values(db.items || {})) {
    if (it?.title) {
      const k = normalizeTitleKey(it.title);
      if (k) existingTitles.add(k);
    }
  }

  let scannedTitles = 0;
  let skippedExisting = 0;
  let skippedNoMatch = 0;
  const addedItems = [];
  const errors = [];

  for (const tab of tabs) {
    if (addedItems.length >= maxTotalNew) break;
    const tabCfg = DISCOVER_TABS[tab];
    onProgress(`正在拉取豆瓣 [${tabCfg.label}] 榜单…`);

    let hotData;
    try {
      hotData = await discover.fetchDoubanHot(tab, 0);
    } catch (err) {
      const msg = `拉取 [${tabCfg.label}] 榜单失败：${err.message}`;
      errors.push(msg);
      log('warn', msg);
      continue;
    }

    const candidatesLimit = Math.min(16, Math.max(perTabLimit * 2, 10));
    const subjects = (hotData?.items || []).slice(0, candidatesLimit);
    // 日本动漫新番原生多为 1080P，默认 4k_prefer_hdr 模式下对动漫优雅允许「4K HDR > 4K > 1080P 兜底」，电影和真人剧仍严守 4K 门槛
    const effectiveQuality =
      tab === 'anime' && qualityMode === '4k_prefer_hdr' ? '1080p_fallback' : qualityMode;
    let tabAdded = 0;

    for (const subject of subjects) {
      if (addedItems.length >= maxTotalNew || tabAdded >= perTabLimit) break;
      const title = String(subject?.title || '').trim();
      if (!title) continue;
      const titleKey = normalizeTitleKey(title);
      if (!titleKey) continue;

      if (existingTitles.has(titleKey)) {
        skippedExisting += 1;
        continue;
      }

      scannedTitles += 1;
      const fallbackKw = buildFallbackKeyword(title);
      const searchKeywords = fallbackKw ? [title, fallbackKw] : [title];
      let matched = false;

      for (const kw of searchKeywords) {
        if (matched) break;
        const tipSuffix = kw !== title ? `（补搜：${kw}）` : '';
        onProgress(`正在检索 [${tabCfg.label}]《${title}》${tipSuffix}…`);

        let searchRes;
        try {
          searchRes = await discover.searchExternalIndexer(indexerUrl, kw, {
            cloudTypes,
            refresh: false,
          });
        } catch (err) {
          errors.push(`搜片《${kw}》异常：${err.message}`);
          continue;
        }

        if (!searchRes?.ok || !Array.isArray(searchRes.items) || !searchRes.items.length) {
          if (delayMs > 0) await sleep(Math.min(delayMs, 400));
          continue;
        }

        // 过滤片名相关性 + 画质门槛 + 排除已有分享链接，夸克优先、百度兜底，按综合分降序取前 N 条验货
        const qualified = [];
        for (const item of searchRes.items) {
          if (!isTitleRelevant(title, item.note)) continue;
          const evalRes = evaluateCandidateQuality(item, effectiveQuality, { allowQuark: hasQuark, allowBaidu });
          if (!evalRes.ok) continue;
          if (item.provider === 'quark' && hasQuark) {
            const parsed = parseQuarkShareUrl(item.shareText || item.url)[0];
            if (!parsed?.pwdId) continue;
            if (existingShareKeys.has(`quark:${parsed.pwdId}`)) continue;
            qualified.push({
              provider: 'quark',
              raw: item,
              shareUrl: parsed.shareUrl,
              shareKey: parsed.pwdId,
              passcode: item.passcode || parsed.passcode || '',
              tierLabel: evalRes.tierLabel,
              rankScore: evalRes.rankScore,
            });
          } else if (item.provider === 'baidu' && allowBaidu) {
            const parsed = parseBaiduShareUrl(item.shareText || item.url)[0];
            if (!parsed?.surl) continue;
            if (existingShareKeys.has(`baidu:${parsed.surl}`)) continue;
            qualified.push({
              provider: 'baidu',
              raw: item,
              shareUrl: parsed.shareUrl,
              shareKey: parsed.surl,
              passcode: item.passcode || parsed.passcode || '',
              tierLabel: evalRes.tierLabel,
              rankScore: evalRes.rankScore,
            });
          }
        }
        qualified.sort((a, b) => b.rankScore - a.rankScore);

        for (const cand of qualified.slice(0, probeCandidatesPerTitle)) {
          try {
            const pLabel = cand.provider === 'baidu' ? '百度' : '夸克';
            onProgress(`正在验货 [${tabCfg.label}]《${title}》(${pLabel} ${cand.tierLabel})…`);
            let videos = [];
            let prefetched = null;
            if (cand.provider === 'quark') {
              const tokenInfo = await quark.getShareToken(cfg.quarkCookie, cand.shareKey, cand.passcode);
              videos = await quark.listShareVideos(cfg.quarkCookie, cand.shareKey, tokenInfo.stoken);
              prefetched = {
                stoken: tokenInfo.stoken,
                title: tokenInfo.title || title,
                videos,
              };
            } else {
              const info = await baidu.resolveShareAndListVideos(cfg.baiduCookie, cand.shareKey, cand.passcode);
              videos = info.videos;
              prefetched = {
                shareId: info.shareId,
                uk: info.uk,
                sekey: info.sekey,
                title: info.title || title,
                videos,
              };
            }
            const check = validateVerifiedVideos(videos, tabCfg.mediaCategory, effectiveQuality);
            if (!check.ok) {
              continue;
            }

            const syncRes = await addAndSyncSource({
              provider: cand.provider,
              shareUrl: cand.shareUrl,
              shareKey: cand.shareKey,
              passcode: cand.passcode,
              title,
              category: tabCfg.mediaCategory,
              autoWatch: true,
              autoCurated: true,
              curatedTab: tab,
              curatedQuality: cand.tierLabel,
              prefetched,
            });

            existingTitles.add(titleKey);
            existingShareKeys.add(`${cand.provider}:${cand.shareKey}`);
            tabAdded += 1;
            matched = true;
            addedItems.push({
              title,
              tab,
              tabLabel: tabCfg.label,
              provider: cand.provider,
              category: tabCfg.mediaCategory,
              quality: cand.tierLabel,
              videoCount: syncRes?.videoCount ?? videos.length,
            });
            log(
              'info',
              `自动上新 [${tabCfg.label}]《${title}》(${pLabel} ${cand.tierLabel}，${syncRes?.videoCount ?? videos.length} 个视频)`
            );
            break;
          } catch (err) {
            // 当前候选失效或受限，继续自动顺延尝试下一条候选
            errors.push(`验货《${title}》候选失败：${err.message}`);
          }
        }
      }

      if (!matched) {
        skippedNoMatch += 1;
      }
      if (delayMs > 0) await sleep(delayMs);
    }
  }

  onProgress('');
  return {
    ok: true,
    finishedAt: new Date().toISOString(),
    scannedTitles,
    addedCount: addedItems.length,
    addedItems,
    skippedExisting,
    skippedNoMatch,
    errors: errors.slice(0, 20),
  };
}

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W';
