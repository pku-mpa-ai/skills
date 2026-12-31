/**
 * 智能影视片名清洗、剧集季集识别、大合集分类与 STRM 索引增量同步模块
 */

import fs from 'node:fs';
import path from 'node:path';

// 常见的噪声后缀与画质标签正则
const QUALITY_TAG_REGEX = /\b(4K|2160p|1080p|720p|UHD|BluRay|Blu-ray|REMUX|WEB-DL|WEBRip|HDR10\+?|HDR|DV|Dolby[\s._-]*Vision|DoVi|x265|x264|H\.?265|H\.?264|HEVC|AVC|AAC|DDP5\.1|Atmos|TrueHD|DTS(?:-HD)?|10bit|60fps|HQ|FLAC)\b/gi;
const CN_NOISE_REGEX = /(国粤双语|国英双语|中英双字|中文字幕|双语字幕|特效字幕|简繁字幕|简中|繁中|无水印|高码率|杜比视界|杜比全景声|蓝光原盘|未删减版?|导演剪辑版?|加长版?|臻彩|高帧率|收藏版|修复版|精校版|压制版|先看|资源|合集|更新至\s*\d+\s*集?|全\s*\d+\s*集?|完结)/gi;
const GENERIC_DIR_REGEX = /^(4k|2160p|1080p|720p|原盘|正片|视频|资源|电影|电视剧|剧集|动漫|合集|最新|分享|转存|mkv|mp4|hdr|dv|remux|blu-?ray|season\s*\d+|s\d{1,2}|第[一二三四五六七八九十\d]+季)$/i;

const CN_NUM_MAP = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function cnNumToInt(str) {
  if (!str) return null;
  if (/^\d+$/.test(str)) return Number(str);
  if (str.length === 1 && CN_NUM_MAP[str]) return CN_NUM_MAP[str];
  if (str.startsWith('十') && str.length === 2 && CN_NUM_MAP[str[1]]) return 10 + CN_NUM_MAP[str[1]];
  if (str.length === 2 && str[1] === '十' && CN_NUM_MAP[str[0]]) return CN_NUM_MAP[str[0]] * 10;
  if (str.length === 3 && str[1] === '十' && CN_NUM_MAP[str[0]] && CN_NUM_MAP[str[2]]) {
    return CN_NUM_MAP[str[0]] * 10 + CN_NUM_MAP[str[2]];
  }
  return null;
}

/**
 * 清理文件系统非法字符，保持中文干净易读
 */
export function sanitizeSegment(name, fallback = '未命名') {
  const cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!cleaned) return fallback;
  return cleaned.slice(0, 90);
}

function pad2(n) {
  return String(Math.max(0, Number(n) || 0)).padStart(2, '0');
}

/**
 * 提取画质摘要标签（用于电影文件名区分多版本，如 [4K HDR]）
 */
function extractQualityTag(text) {
  const tags = [];
  if (/4K|2160p/i.test(text)) tags.push('4K');
  else if (/1080p/i.test(text)) tags.push('1080P');
  else if (/720p/i.test(text)) tags.push('720P');
  if (/\b(DV|DoVi|Dolby[\s._-]*Vision)\b|杜比视界/i.test(text)) tags.push('DV');
  if (/HDR/i.test(text)) tags.push('HDR');
  if (/REMUX|蓝光原盘/i.test(text)) tags.push('REMUX');
  return tags.join(' ');
}

/**
 * 清洗单段标题文本
 */
export function cleanTitleText(raw) {
  let s = String(raw || '');
  // 去掉文件扩展名（仅当结尾是已知视频后缀）
  s = s.replace(/\.(mkv|mp4|avi|mov|wmv|flv|ts|m2ts|rmvb|webm|mpg|mpeg|iso|strm)$/i, '');
  // 去掉方括号、书名号内噪声
  s = s.replace(/【[^】]*】/g, ' ');
  s = s.replace(/\[[^\]]*\]/g, ' ');
  // 去掉末尾常见的发布组后缀（如 -HDSky, -ADE）
  s = s.replace(/-[A-Za-z0-9]{2,15}$/, ' ');
  // 去掉季/集信息与年份
  s = s.replace(/\bS\d{1,2}E\d{1,4}\b/gi, ' ');
  s = s.replace(/\bSeason\s*\d{1,2}\b/gi, ' ');
  s = s.replace(/第\s*[一二三四五六七八九十\d]+\s*[季部]/g, ' ');
  s = s.replace(/(?:第\s*\d{1,4}\s*[集话期]|\bEP?\s*\d{1,4}\b)/gi, ' ');
  s = s.replace(/[\(\[（【]?\b(19\d{2}|20[0-3]\d)\b[\)\]）】]?/g, ' ');
  // 去掉画质和中文噪声标签
  s = s.replace(QUALITY_TAG_REGEX, ' ');
  s = s.replace(CN_NOISE_REGEX, ' ');
  // 统一分隔符为空格
  s = s.replace(/[._—–]+/g, ' ');
  s = s.replace(/[\(\)（）]+/g, ' ');
  // 如果同时带中文片名与大片英文后缀，保留更简洁干净的形式
  s = s.replace(/\s*-\s*$/g, '').replace(/\s+/g, ' ').trim();
  return sanitizeSegment(s, '');
}

function extractYear(text) {
  const m = String(text || '').match(/(?:^|[\s._\(\[（【-])((?:19|20)\d{2})(?:$|[\s._\)\]）】-])/);
  if (!m) return null;
  const y = Number(m[1]);
  return y >= 1900 && y <= 2035 ? y : null;
}

function extractSeason(folderParts, fileName) {
  // 优先看文件名 S02E05（兼容下划线 _、中文无空格粘连）
  const fnSE = fileName.match(/(?:^|[^A-Za-z0-9])S(\d{1,2})\s*E\d{1,4}(?:$|[^0-9])/i);
  if (fnSE) return Number(fnSE[1]);
  const fnS = fileName.match(/(?:Season\s*(\d{1,2})|第\s*([一二三四五六七八九十\d]+)\s*季)/i);
  if (fnS) return fnS[1] ? Number(fnS[1]) : (cnNumToInt(fnS[2]) || 1);

  // 再从父目录倒序查
  for (let i = folderParts.length - 1; i >= 0; i--) {
    const part = folderParts[i];
    const m1 = part.match(/^(?:Season\s*(\d{1,2})|S(\d{1,2}))$/i);
    if (m1) return Number(m1[1] || m1[2]);
    const m2 = part.match(/第\s*([一二三四五六七八九十\d]+)\s*季/);
    if (m2) return cnNumToInt(m2[1]) || 1;
  }
  return null;
}

const NON_EPISODE_NUMS = new Set([264, 265, 480, 720, 1080, 2160, 4320]);

/**
 * 从视频文件名提取集号（无法可靠提取时返回 null，避免把年份/编码/日期误当集号）
 */
export function extractEpisode(fileName) {
  const base = String(fileName || '').replace(/\.[A-Za-z0-9]{2,5}$/, '');
  // 1. 标准 S01E03（兼容下划线 _ 与中文粘连，如 S01E05_4K_HDR_60fps）
  let m = base.match(/(?:^|[^A-Za-z0-9])S\d{1,2}\s*E(\d{1,4})(?:$|[^0-9])/i);
  if (m) return Number(m[1]);
  // 2. 第03集 / 第3话 / 第3期
  m = base.match(/第\s*(\d{1,4})\s*[集话期]/);
  if (m) return Number(m[1]);
  // 3. E03 / EP03（同样兼容下划线与竖线分隔）
  m = base.match(/(?:^|[\s._\-\[\(（丨|｜])EP?\s*(\d{1,4})(?:$|[\s._\-\]\)）丨|｜])/i);
  if (m) return Number(m[1]);
  // 3.5 动漫字幕组方括号集号（如 [CZ&MAI] ... [10][Ma10p_2160p]... / [01v2] / 【05】）
  m = base.match(/[\[【]\s*(\d{1,3})(?:v\d)?\s*[\]】]/i);
  if (m) {
    const num = Number(m[1]);
    if (num >= 1 && num <= 500 && !NON_EPISODE_NUMS.has(num)) return num;
  }
  // 3.6 日漫井号集号（如 [AI-Raws] 葬送のフリーレン #09 (BD HEVC ...).mkv）
  m = base.match(/(?:^|[\s._\-\[\(（])#(\d{1,3})(?:$|[\s._\-\]\)）])/i);
  if (m) {
    const num = Number(m[1]);
    if (num >= 1 && num <= 500 && !NON_EPISODE_NUMS.has(num)) return num;
  }
  // 4. 纯数字文件名（如 01.mkv / 12.mp4）
  m = base.match(/^\s*(\d{1,4})\s*$/);
  if (m) return Number(m[1]);

  // 构造去噪副本，避免把完整日期(2026-12-25)、编码(H.265/x264)、声道/分辨率/帧率/色深/年份误当集号
  const cleanBase = base
    .replace(/(?:19|20)\d{2}[\s._\-](?:1[0-2]|0?[1-9])[\s._\-](?:[12]\d|3[01]|0?[1-9])/g, ' ')
    .replace(/(?:^|[\s._\-\[\(（])[Hx]\.?\s*26[45](?:$|[\s._\-\]\)）])/gi, ' ')
    .replace(/\b(?:DDP?\s*\d\.\d|AAC\s*\d\.\d|AC3|DTS|FLAC|Atmos|\d{3,4}p|\d+fps|\d+bit)\b/gi, ' ')
    .replace(/\b(?:19|20)\d{2}\b/g, ' ');

  // 5. 文件名开头的集号（如 21丨4K.mp4、29-4K.mp4、18 4K.mkv）
  m = cleanBase.match(/^\s*(\d{1,4})(?:[\s._\-丨|｜]+|$)/);
  if (m) {
    const num = Number(m[1]);
    if (num >= 1 && num <= 999 && !NON_EPISODE_NUMS.has(num)) return num;
  }
  // 6. 文件名中后段单独的集号（如 GZLXQDY-24，排除年份与常见分辨率/编码）
  m = cleanBase.match(/[\s._\-丨|｜](\d{2,3})(?:$|[\s._\-丨|｜])/);
  if (m) {
    const num = Number(m[1]);
    if (num >= 1 && num <= 500 && !NON_EPISODE_NUMS.has(num)) return num;
  }
  return null;
}

/**
 * 判断某个目录名是否是季目录或通用噪声目录
 */
function isSeasonOrGenericDir(dirName) {
  const trimmed = String(dirName || '').trim();
  if (!trimmed) return true;
  if (GENERIC_DIR_REGEX.test(trimmed)) return true;
  if (/^(?:Season\s*\d{1,2}|S\d{1,2}|第\s*[一二三四五六七八九十\d]+\s*季)$/i.test(trimmed)) return true;
  return false;
}

/**
 * 解析单个视频文件的分类、规范名称、年份、季集与目标 STRM 相对路径
 * @param {string} folderPath 网盘分享内的相对目录路径
 * @param {string} fileName 视频文件名
 * @param {string} forceCategory 'auto' | 'movie' | 'tv' | 'anime'
 * @param {string} sourceTitle 分享源或用户自定义标题
 * @param {{ preferSourceTitle?: boolean }} options 额外解析选项
 */
export function parseMediaMeta(folderPath = '', fileName = '', forceCategory = 'auto', sourceTitle = '', options = {}) {
  const folderParts = String(folderPath || '')
    .split(/[\\/]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  // 从目录路径倒序找最具代表性的影视名目录（跳过 Season 1 / 4K / 原盘 等通用子目录）
  let bestDirName = '';
  for (let i = folderParts.length - 1; i >= 0; i--) {
    if (!isSeasonOrGenericDir(folderParts[i])) {
      bestDirName = folderParts[i];
      break;
    }
  }

  const seasonFromMeta = extractSeason(folderParts, fileName);
  const episodeNum = extractEpisode(fileName);
  const year = extractYear(bestDirName) || extractYear(fileName) || extractYear(sourceTitle);
  const quality = extractQualityTag(`${fileName} ${bestDirName}`);
  const customCleanTitle =
    options?.preferSourceTitle && sourceTitle
      ? cleanTitleText(sourceTitle) || sanitizeSegment(sourceTitle, '')
      : '';

  let category = ['movie', 'tv', 'anime'].includes(forceCategory) ? forceCategory : 'auto';
  if (category === 'auto') {
    if (seasonFromMeta !== null || episodeNum !== null) {
      category = 'tv';
    } else if (/动漫|番剧|动画/i.test(`${folderPath} ${sourceTitle}`)) {
      category = 'anime';
    } else if (/电视剧|剧集|连续剧|美剧|日剧|韩剧|综艺/i.test(`${folderPath} ${sourceTitle}`)) {
      category = 'tv';
    } else {
      category = 'movie';
    }
  }

  // 决定最终影视名（大合集下不同子目录各自独立命名；单剧改名时优先用用户填的真实剧名覆盖暗号目录）
  let title = '';
  if (category === 'tv' || category === 'anime') {
    const rootFolder = category === 'anime' ? 'anime' : 'tv';
    title = customCleanTitle || cleanTitleText(bestDirName) || cleanTitleText(fileName) || cleanTitleText(sourceTitle) || '未知剧集';
    const overrideSeason = Number.isInteger(options?.overrideSeason) && options.overrideSeason > 0
      ? options.overrideSeason
      : null;
    const effectiveSeason = overrideSeason !== null ? overrideSeason : seasonFromMeta;
    // 若标题末尾紧跟与当前续季号相同的单个阿拉伯数字（如「喜人奇妙夜3」配第 3 季），去除尾数以匹配 TMDB 主剧条目
    if (effectiveSeason !== null && effectiveSeason >= 2) {
      const tailRe = new RegExp(`\\s*${effectiveSeason}$`);
      if (tailRe.test(title) && title.length > String(effectiveSeason).length + 1) {
        title = title.replace(tailRe, '').trim();
      }
    }
    const isMultiOrSequel =
      Boolean(options?.omitTvYear) ||
      (effectiveSeason !== null && effectiveSeason >= 2) ||
      /(?:第\s*[二三四五六七八九十2-9]\s*[季部]|Season\s*[2-9]|S0?[2-9])(?:\b|$)/i.test(String(sourceTitle || ''));
    const showDirName = !isMultiOrSequel && year && !title.includes(String(year)) ? `${title} (${year})` : title;
    const safeShowDir = sanitizeSegment(showDirName, '未知剧集');
    if (episodeNum !== null) {
      const season = effectiveSeason || 1;
      const ep = episodeNum;
      const epTag = `S${pad2(season)}E${pad2(ep)}`;
      const safeFileBase = sanitizeSegment(`${title} ${epTag}`, epTag);
      return {
        category,
        title,
        year,
        season,
        episode: ep,
        hasEpisodeTag: true,
        quality,
        strmRelPath: `${rootFolder}/${safeShowDir}/Season ${pad2(season)}/${safeFileBase}.strm`,
      };
    }

    // 无明确集号的特别篇（如综艺 集结篇 / 网络大电影 / SP / OVA）归入 Jellyfin 标准 Season 00，绝不覆盖正片 S01E01
    const fallbackRawBase = String(fileName || '').replace(/\.[A-Za-z0-9]{2,5}$/, '');
    const cleanedSpecial = cleanTitleText(fileName) || sanitizeSegment(fallbackRawBase, '特别篇');
    const strippedDate = cleanedSpecial
      .replace(/^[\s._\-]*(?:(?:19|20)\d{2}[\s._\-])?(?:1[0-2]|0?[1-9])[\s._\-](?:[12]\d|3[01]|0?[1-9])[\s._\-]*/g, '')
      .trim();
    const specialLabel = strippedDate || cleanedSpecial || '特别篇';
    const specialName = specialLabel.toLowerCase().startsWith(title.toLowerCase())
      ? specialLabel
      : `${title} ${specialLabel}`;
    const safeSpecialBase = sanitizeSegment(specialName, `${title} 特别篇`);
    return {
      category,
      title,
      year,
      season: 0,
      episode: null,
      hasEpisodeTag: false,
      quality,
      strmRelPath: `${rootFolder}/${safeShowDir}/Season 00/${safeSpecialBase}.strm`,
    };
  }

  // 电影模式：若用户显式改名了单部源则优先用自定义名；否则优先文件名清洗，再回退目录名
  const cleanFromFile = cleanTitleText(fileName);
  const cleanFromDir = cleanTitleText(bestDirName);
  if (customCleanTitle) {
    title = customCleanTitle;
  } else if (cleanFromFile && cleanFromFile.length >= 2) {
    title = cleanFromFile;
  } else if (cleanFromDir) {
    title = cleanFromDir;
  } else {
    title = cleanTitleText(sourceTitle) || '未知电影';
  }

  const folderLabel = year ? `${title} (${year})` : title;
  const safeFolder = sanitizeSegment(folderLabel, '未知电影');
  const fileLabel = quality ? `${title} [${quality}]` : title;
  const safeFile = sanitizeSegment(fileLabel, title);
  return {
    category: 'movie',
    title,
    year,
    season: null,
    episode: null,
    quality,
    strmRelPath: `movies/${safeFolder}/${safeFile}.strm`,
  };
}

/**
 * 递归扫描目录下所有已存在的 .strm 文件（返回相对路径集合，统一用 / 分隔）
 */
function collectExistingStrm(rootDir) {
  const found = new Set();
  if (!fs.existsSync(rootDir)) return found;

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.strm')) {
        const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
        found.add(rel);
      }
    }
  }

  walk(rootDir);
  return found;
}

/**
 * 递归清理空子目录（不删除 movies/tv 根目录本身）
 */
function removeEmptyDirs(dir, stopAt) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      removeEmptyDirs(path.join(dir, entry.name), stopAt);
    }
  }
  if (path.resolve(dir) === path.resolve(stopAt)) return;
  if (fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
  }
}

/**
 * 将数据库 items 增量同步为磁盘上的 .strm 文件
 * - 相同内容不重复写盘
 * - 失效/删除的 .strm 自动清理并移除空目录
 */
export function syncStrmFiles(mediaDir, itemsMap, lanBaseUrl) {
  const resolvedMediaDir = path.resolve(mediaDir);
  const moviesRoot = path.join(resolvedMediaDir, 'movies');
  const tvRoot = path.join(resolvedMediaDir, 'tv');
  const animeRoot = path.join(resolvedMediaDir, 'anime');
  fs.mkdirSync(moviesRoot, { recursive: true });
  fs.mkdirSync(tvRoot, { recursive: true });
  fs.mkdirSync(animeRoot, { recursive: true });

  const base = String(lanBaseUrl || '').replace(/\/+$/, '');
  const desired = new Map(); // relPath -> content

  for (const [itemId, item] of Object.entries(itemsMap || {})) {
    if (!item || !item.strmRelPath) continue;
    let rel = item.strmRelPath.replace(/\\/g, '/');
    // 防止同片同画质冲突覆盖，若撞名则追加短 itemId 区分
    if (desired.has(rel)) {
      rel = rel.replace(/\.strm$/i, ` [${itemId.slice(0, 6)}].strm`);
    }
    const extMatch = String(item.fileName || '').match(/\.(mkv|mp4|m4v|mov|avi|ts|m2ts|webm|flv|wmv|mpg|mpeg)$/i);
    const ext = extMatch ? extMatch[0].toLowerCase() : '';
    desired.set(rel, `${base}/play/${itemId}${ext}`);
  }

  const existing = collectExistingStrm(resolvedMediaDir);
  let created = 0;
  let updated = 0;
  let removed = 0;

  // 写入新增或变更的 .strm
  for (const [rel, content] of desired.entries()) {
    const absPath = path.join(resolvedMediaDir, ...rel.split('/'));
    if (fs.existsSync(absPath)) {
      const old = fs.readFileSync(absPath, 'utf8').trim();
      if (old === content) continue;
      fs.writeFileSync(absPath, content, 'utf8');
      updated += 1;
    } else {
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, content, 'utf8');
      created += 1;
    }
  }

  // 删除不再需要的旧 .strm
  for (const rel of existing) {
    if (!desired.has(rel)) {
      const absPath = path.join(resolvedMediaDir, ...rel.split('/'));
      try {
        fs.unlinkSync(absPath);
        removed += 1;
      } catch {
        // 忽略并发删除
      }
    }
  }

  removeEmptyDirs(moviesRoot, moviesRoot);
  removeEmptyDirs(tvRoot, tvRoot);
  removeEmptyDirs(animeRoot, animeRoot);

  return { total: desired.size, created, updated, removed };
}

/**
 * 若配置了 Jellyfin API Key，异步通知媒体库刷新（失败不抛错）
 */
export async function triggerJellyfinRefresh(jellyfinUrl, apiKey) {
  if (!jellyfinUrl || !apiKey || !apiKey.trim()) {
    return { ok: false, skipped: true };
  }
  const url = `${jellyfinUrl.replace(/\/+$/, '')}/Library/Refresh`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const token = apiKey.trim();
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        // Jellyfin 12.4.0 已移除旧 X-Emby-Token，必须使用标准 MediaBrowser Authorization 头
        'Authorization': `MediaBrowser Token="${token}"`,
      },
      signal: controller.signal,
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, message: err.message };
  } finally {
    clearTimeout(timer);
  }
}

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W';
