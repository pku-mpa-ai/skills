/**
 * Jellyfin 全自动中文类型汉化与细分中文标签整理模块（零外部依赖）
 * - 将 TMDB 英文类型（如 Sci-Fi & Fantasy、War & Politics）统一汉化拆分
 * - 基于原英文 Tags、类型与中文简介，自动提取地道中文细分标签（推理、烧脑、古装、权谋、热血、校园青春等）
 * - 命中强推理信号且属悬疑/犯罪类时，自动将「推理」同步补充进一级 Genres 类型入口
 * - 兼容 OpenWrt 无 ICU 版 Node.js v20.12.2（严禁使用 Unicode 属性转义正则）
 */

const GENRE_ZH_MAP = new Map([
  ['sci-fi & fantasy', ['科幻', '奇幻']],
  ['war & politics', ['战争', '政治']],
  ['action & adventure', ['动作', '冒险']],
  ['动作冒险', ['动作', '冒险']],
  ['animation', ['动画']],
  ['comedy', ['喜剧']],
  ['drama', ['剧情']],
  ['mystery', ['悬疑']],
  ['crime', ['犯罪']],
  ['thriller', ['惊悚']],
  ['horror', ['恐怖']],
  ['romance', ['爱情']],
  ['history', ['历史']],
  ['family', ['家庭']],
  ['reality', ['真人秀']],
  ['documentary', ['纪录片']],
  ['fantasy', ['奇幻']],
  ['science fiction', ['科幻']],
  ['action', ['动作']],
  ['adventure', ['冒险']],
  ['war', ['战争']],
  ['western', ['西部']],
  ['music', ['音乐']],
  ['kids', ['儿童']],
]);

const STRONG_DEDUCTION_TAG_RE =
  /\b(?:detective|whodunit|investigation|forensic|mystery solving|crime solving|mind game)\b/i;
const STRONG_DEDUCTION_TEXT_RE =
  /推理|破案|侦探|谜案|探案|凶手|真凶|嫌疑人|解谜/;

const TAG_RULES = [
  {
    label: '推理',
    matchTag: STRONG_DEDUCTION_TAG_RE,
    matchText: STRONG_DEDUCTION_TEXT_RE,
  },
  {
    label: '烧脑',
    matchTag: /\b(?:mind game|conspiracy|psychological|plot twist|time loop|paradox|nonlinear|cyberpunk)\b/i,
    matchText: /烧脑|阴谋|反转|高智商|心理博弈|局中局/,
  },
  {
    label: '悬疑',
    matchGenre: (gs) => gs.has('悬疑'),
    matchTag: /\b(?:suspense|mystery|slow burn)\b/i,
  },
  {
    label: '犯罪',
    matchGenre: (gs) => gs.has('犯罪'),
    matchTag: /\b(?:crime|heist|mobster|organized crime|drug dealing|corruption|thievery|theft|fixer|film noir)\b/i,
  },
  {
    label: '惊悚',
    matchGenre: (gs) => gs.has('惊悚') || gs.has('恐怖'),
    matchTag: /\b(?:horror|body horror|monster|survival)\b/i,
  },
  {
    label: '权谋',
    matchTag: /\b(?:political intrigue|court intrigue|power struggle|politics|imperial court|royal court|intrigue|revenge plot)\b/i,
    matchText: /权谋|朝堂|宫廷|后宫|争权|政变/,
  },
  {
    label: '古装',
    matchTag: /\b(?:costume drama|ancient china|period drama|period piece|historical fiction|medieval|13th century|1830s)\b/i,
    matchText: /古装|古代|王朝|皇宫|江湖|志怪|大宋|大唐|明朝|清朝/,
  },
  {
    label: '律政',
    matchTag: /\b(?:legal|legal drama|courtroom|lawyer)\b/i,
    matchText: /律师|法庭|检察官|庭审|辩护/,
  },
  {
    label: '医疗',
    matchTag: /\b(?:medical|pharmacy|herbal medicines|hospital)\b/i,
    matchText: /医生|药师|医术|医院|治病/,
  },
  {
    label: '职场商战',
    matchTag: /\b(?:financial market|economic thriller|work|show business|showbiz|co-workers relationship)\b/i,
    matchText: /职场|商战|金融|炒股|外汇|创业|公司/,
  },
  {
    label: '热血',
    matchTag: /\b(?:shounen|battle|combat|superhero|warrior|rivalry|adventurer|martial arts|supernatural power|masked vigilante)\b/i,
  },
  {
    label: '暗黑奇幻',
    matchTag: /\b(?:dark fantasy|dystopia|post-apocalyptic|curse|vampire|steampunk)\b/i,
  },
  {
    label: '奇幻魔法',
    matchTag: /\b(?:magic|wizard|witchcraft|elves|fantasy world|high fantasy|sorcerer|supernatural)\b/i,
  },
  {
    label: '科幻赛博',
    matchGenre: (gs) => gs.has('科幻'),
    matchTag: /\b(?:cyberpunk|artificial intelligence|new technology|sci-fi|space|time travel)\b/i,
  },
  {
    label: '校园青春',
    matchTag: /\b(?:high school|school life|school|youth|coming of age|student council|teenage romance|shoujo)\b/i,
  },
  {
    label: '恋爱甜宠',
    matchGenre: (gs) => gs.has('爱情'),
    matchTag: /\b(?:romance|romcom|high school romance|enemies to lovers|love polygon|unrequited love)\b/i,
  },
  {
    label: '治愈日常',
    matchTag: /\b(?:slice of life|found family|emotional growth|cohabitation|friendship|family drama|travel|journey)\b/i,
  },
  {
    label: '黑色幽默',
    matchTag: /\b(?:dark comedy|slapstick comedy|absurd|dramedy|action comedy)\b/i,
  },
  {
    label: '历史年代',
    matchGenre: (gs) => gs.has('历史'),
    matchTag: /\b(?:historical|history|1940s|1970s|1980s|cold war era|war)\b/i,
  },
  {
    label: '真人秀综艺',
    matchGenre: (gs) => gs.has('真人秀'),
  },
  {
    label: '漫改',
    matchTag: /\b(?:based on manga|based on light novel|based on comic)\b/i,
  },
  {
    label: '小说改编',
    matchTag: /\b(?:based on novel or book|based on web novel|based on children's book)\b/i,
  },
];

const PURE_CN_OR_NUM_RE = /^[\u4e00-\u9fff0-9·・\s]+$/;

function sameSortedStringArray(a, b) {
  const sa = Array.from(new Set(a)).sort();
  const sb = Array.from(new Set(b)).sort();
  if (sa.length !== sb.length) return false;
  for (let i = 0; i < sa.length; i += 1) {
    if (sa[i] !== sb[i]) return false;
  }
  return true;
}

/**
 * 计算单部影片汉化后的标准中文 Genres 与精炼中文 Tags（纯函数，严格幂等）
 */
export function computeNormalizedGenresAndTags({ genres = [], tags = [], overview = '' } = {}) {
  const origGenres = Array.isArray(genres) ? genres.map((g) => String(g || '').trim()).filter(Boolean) : [];
  const origTags = Array.isArray(tags) ? tags.map((t) => String(t || '').trim()).filter(Boolean) : [];
  const overviewText = String(overview || '');

  // 1. 类型汉化与去重
  const nextGenreSet = new Set();
  for (const g of origGenres) {
    const mapped = GENRE_ZH_MAP.get(g.toLowerCase()) || GENRE_ZH_MAP.get(g);
    if (mapped) {
      for (const zh of mapped) nextGenreSet.add(zh);
    } else {
      nextGenreSet.add(g);
    }
  }

  // 2. 合并英文标签用于规则匹配（保留已有纯中文自定义标签不丢失）
  const nextTagSet = new Set();
  const rawTagBlob = origTags.join(' | ');
  for (const t of origTags) {
    if (PURE_CN_OR_NUM_RE.test(t) && !/[A-Za-z]/.test(t)) {
      nextTagSet.add(t);
    }
  }

  for (const rule of TAG_RULES) {
    const hitGenre = typeof rule.matchGenre === 'function' ? rule.matchGenre(nextGenreSet) : false;
    const hitTag = rule.matchTag ? rule.matchTag.test(rawTagBlob) : false;
    const hitText = rule.matchText ? rule.matchText.test(overviewText) : false;
    if (hitGenre || hitTag || hitText) {
      nextTagSet.add(rule.label);
    }
  }

  // 3. 若命中强推理信号且属于悬疑/犯罪类，同步将「推理」补进一级 Genres 入口
  const hasDeductionSignal =
    STRONG_DEDUCTION_TAG_RE.test(rawTagBlob) || STRONG_DEDUCTION_TEXT_RE.test(overviewText);
  if (hasDeductionSignal && (nextGenreSet.has('悬疑') || nextGenreSet.has('犯罪'))) {
    nextGenreSet.add('推理');
  }

  const nextGenres = Array.from(nextGenreSet);
  const nextTags = Array.from(nextTagSet);
  const changed =
    !sameSortedStringArray(origGenres, nextGenres) ||
    !sameSortedStringArray(origTags, nextTags);

  return { genres: nextGenres, tags: nextTags, changed };
}

/**
 * 批量整理 Jellyfin 全库电影、电视剧与动漫的中文类型及细分中文标签
 * 更新前先 GET 完整 BaseItemDto 再写回，避免误清空标题/简介/ProviderIds
 */
export async function normalizeJellyfinMetadata({ jellyfinUrl, apiKey, log = () => {} } = {}) {
  const base = String(jellyfinUrl || '').replace(/\/+$/, '');
  const token = String(apiKey || '').trim();
  if (!base || !token) {
    return { ok: false, message: '尚未配置 Jellyfin 地址或 API 密钥' };
  }

  const authHeaders = {
    Authorization: `MediaBrowser Token="${token}"`,
    'Content-Type': 'application/json',
  };

  async function jfFetch(url, opts = {}, timeoutMs = 12000) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      return await fetch(url, { ...opts, headers: authHeaders, signal: ac.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    const uRes = await jfFetch(`${base}/Users`);
    if (!uRes.ok) {
      return { ok: false, message: `读取 Jellyfin 用户列表失败（HTTP ${uRes.status}）` };
    }
    const users = await uRes.json();
    const admin = (users || []).find((u) => u.Policy?.IsAdministrator) || (users || [])[0];
    if (!admin?.Id) {
      return { ok: false, message: '未找到 Jellyfin 管理员账号' };
    }

    const listRes = await jfFetch(
      `${base}/Users/${admin.Id}/Items?IncludeItemTypes=Movie,Series&Recursive=true&Fields=Genres,Tags,Overview`
    );
    if (!listRes.ok) {
      return { ok: false, message: `读取 Jellyfin 媒体列表失败（HTTP ${listRes.status}）` };
    }
    const listJson = await listRes.json();
    const items = Array.isArray(listJson?.Items) ? listJson.Items : [];

    let scanned = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    const allGenreSet = new Set();

    for (const item of items) {
      scanned += 1;
      const calc = computeNormalizedGenresAndTags({
        genres: item.Genres || [],
        tags: item.Tags || [],
        overview: item.Overview || '',
      });
      for (const g of calc.genres) allGenreSet.add(g);

      if (!calc.changed) {
        skipped += 1;
        continue;
      }

      try {
        const dtoRes = await jfFetch(`${base}/Users/${admin.Id}/Items/${item.Id}`);
        if (!dtoRes.ok) {
          failed += 1;
          continue;
        }
        const dto = await dtoRes.json();
        dto.Genres = calc.genres;
        dto.Tags = calc.tags;
        dto.GenreItems = calc.genres.map((name) => ({ Name: name }));
        dto.LockData = false;

        const saveRes = await jfFetch(`${base}/Items/${item.Id}`, {
          method: 'POST',
          body: JSON.stringify(dto),
        });
        if (saveRes.ok) {
          updated += 1;
        } else {
          failed += 1;
          log('warn', `更新中文标签失败《${item.Name}》：HTTP ${saveRes.status}`);
        }
      } catch (err) {
        failed += 1;
        log('warn', `更新中文标签异常《${item.Name}》：${err.message}`);
      }
    }

    const summary = {
      ok: true,
      scanned,
      updated,
      skipped,
      failed,
      sampleGenres: Array.from(allGenreSet).sort(),
    };
    log(
      'info',
      `已完成中文类型与细分标签整理：扫描 ${scanned} 部，更新 ${updated} 部，无需改动 ${skipped} 部${failed ? `，失败 ${failed} 部` : ''}`
    );
    return summary;
  } catch (err) {
    return { ok: false, message: `连接 Jellyfin 整理标签失败：${err.message}` };
  }
}

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W';
