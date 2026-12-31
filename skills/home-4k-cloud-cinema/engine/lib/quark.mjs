/**
 * 夸克网盘零依赖客户端（基于 Node 20 原生 fetch）
 * 仅用于用户自己的合法网盘凭证访问分享目录、单集静默转存、获取原画直链与自动清理。
 */

export const QUARK_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';

export const VIDEO_EXTENSIONS = new Set([
  '.mkv', '.mp4', '.avi', '.mov', '.wmv', '.flv', '.ts', '.m2ts', '.rmvb', '.webm', '.mpg', '.mpeg', '.iso', '.strm',
]);

// 默认过滤小于 15MB 的预告片/广告样片
export const MIN_VIDEO_SIZE_BYTES = 15 * 1024 * 1024;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getExtLower(fileName) {
  const idx = String(fileName || '').lastIndexOf('.');
  return idx >= 0 ? String(fileName).slice(idx).toLowerCase() : '';
}

function buildHeaders(cookie, extra = {}) {
  const headers = {
    'User-Agent': QUARK_UA,
    'Referer': 'https://pan.quark.cn/',
    'Origin': 'https://pan.quark.cn',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    ...extra,
  };
  if (cookie && cookie.trim()) {
    headers['Cookie'] = cookie.trim();
  }
  return headers;
}

/**
 * 将 HTTP 响应头中的 Set-Cookie（如夸克每次下发的新 __puus）覆盖合并到原 Cookie 中
 */
export function mergeSetCookies(baseCookie, setCookies) {
  const map = new Map();
  for (const part of String(baseCookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map.set(k, v);
  }
  const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
  for (const sc of list) {
    const first = String(sc || '').split(';')[0];
    const idx = first.indexOf('=');
    if (idx <= 0) continue;
    const k = first.slice(0, idx).trim();
    const v = first.slice(idx + 1).trim();
    if (k) map.set(k, v);
  }
  return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

async function quarkFetchJson(url, { method = 'GET', cookie = '', body = null, timeoutMs = 15000 } = {}) {
  const headers = buildHeaders(cookie, body ? { 'Content-Type': 'application/json;charset=UTF-8' } : {});
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const setCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : res.headers.get('set-cookie')
          ? [res.headers.get('set-cookie')]
          : [];
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`夸克接口返回非 JSON（HTTP ${res.status}）：${text.slice(0, 120)}`);
    }
    return { status: res.status, setCookies, json };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 从任意混杂分享文案中提取所有夸克网盘链接与提取码（自动去重）
 * 兼容：https://pan.quark.cn/s/xxxxxxxx、?pwd=xxxx、提取码: xxxx、密码：xxxx
 */
export function parseQuarkShareUrl(text) {
  if (!text || typeof text !== 'string') return [];
  const results = [];
  const seen = new Set();
  const urlRegex = /https?:\/\/pan\.quark\.cn\/s\/([A-Za-z0-9]{6,20})(?:[?#][A-Za-z0-9_=&%+.-]*)?/gi;

  let match;
  while ((match = urlRegex.exec(text)) !== null) {
    const rawUrl = match[0].replace(/[，。,.;；、)）\]】"']+$/, '');
    const pwdId = match[1];
    if (seen.has(pwdId)) continue;
    seen.add(pwdId);

    // 1. 优先从 URL 查询参数读取 pwd
    let passcode = '';
    try {
      const u = new URL(rawUrl);
      passcode = u.searchParams.get('pwd') || '';
    } catch {
      // 忽略异常 URL
    }

    // 2. 若 URL 无 pwd，则在其后紧跟的 60 个字符内匹配中文提取码文案
    if (!passcode) {
      const tail = text.slice(match.index + match[0].length, match.index + match[0].length + 60);
      const codeMatch = tail.match(/(?:提取码|密码|访问码|口令|pwd)\s*[:：=]?\s*([A-Za-z0-9]{4,8})/i);
      if (codeMatch) passcode = codeMatch[1];
    }

    // 3. 若仍无 pwd，再尝试在 URL 前 30 个字符查找
    if (!passcode && match.index > 0) {
      const head = text.slice(Math.max(0, match.index - 30), match.index);
      const headMatch = head.match(/(?:提取码|密码|访问码)\s*[:：=]?\s*([A-Za-z0-9]{4,8})/i);
      if (headMatch) passcode = headMatch[1];
    }

    results.push({
      provider: 'quark',
      shareUrl: `https://pan.quark.cn/s/${pwdId}`,
      pwdId,
      passcode: passcode.trim(),
    });
  }
  return results;
}

/**
 * 校验夸克 Cookie 有效性并读取会员与容量信息
 */
export async function testAuth(cookie) {
  if (!cookie || !cookie.trim()) {
    return { ok: false, message: '尚未填写夸克网盘 Cookie' };
  }
  try {
    const { json: acc } = await quarkFetchJson(
      'https://pan.quark.cn/account/info?fr=pc&platform=pc',
      { cookie }
    );
    if (!acc || acc.code !== 'OK' || !acc.data || !acc.data.nickname) {
      return {
        ok: false,
        message: acc?.message || '夸克 Cookie 已失效或未登录，请重新复制',
      };
    }

    let isVip = false;
    let vipType = '普通用户';
    let totalGB = 0;
    let usedGB = 0;
    try {
      const { json: mem } = await quarkFetchJson(
        'https://drive-pc.quark.cn/1/clouddrive/member?pr=ucpro&fr=pc&fetch_subscribe=true&_ch=home',
        { cookie }
      );
      if (mem?.data) {
        const typeStr = String(mem.data.member_type || '').toUpperCase();
        isVip = Boolean(typeStr && typeStr !== 'NORMAL' && typeStr !== 'FREE');
        vipType = mem.data.member_type_name || (isVip ? '夸克会员' : '普通用户');
        if (mem.data.total_capacity) {
          totalGB = Math.round((mem.data.total_capacity / 1024 ** 3) * 10) / 10;
        }
        if (mem.data.use_capacity !== undefined) {
          usedGB = Math.round((mem.data.use_capacity / 1024 ** 3) * 10) / 10;
        }
      }
    } catch {
      // 会员查询失败不影响账号连通判定
    }

    return {
      ok: true,
      nickname: acc.data.nickname,
      isVip,
      vipType,
      totalGB,
      usedGB,
      message: `已登录：${acc.data.nickname}（${vipType}）`,
    };
  } catch (err) {
    return { ok: false, message: `连接夸克网盘失败：${err.message}` };
  }
}

/**
 * 获取夸克分享链接访问令牌（stoken）与分享标题
 */
export async function getShareToken(cookie, pwdId, passcode = '') {
  const { json } = await quarkFetchJson(
    'https://drive-pc.quark.cn/1/clouddrive/share/sharepage/token?pr=ucpro&fr=pc',
    {
      method: 'POST',
      cookie,
      body: { pwd_id: pwdId, passcode: passcode || '' },
    }
  );
  if (!json || (json.code !== 0 && json.status !== 200) || !json.data?.stoken) {
    throw new Error(json?.message || `获取夸克分享令牌失败（code=${json?.code ?? '未知'}）`);
  }
  return {
    stoken: json.data.stoken,
    title: json.data.title || '',
  };
}

/**
 * 递归列出夸克分享内的全部有效视频文件（零转存，只读目录）
 */
export async function listShareVideos(
  cookie,
  pwdId,
  stoken,
  { maxDepth = 6, maxFiles = 1500, minSizeBytes = MIN_VIDEO_SIZE_BYTES, delayMs = 120 } = {}
) {
  const videos = [];

  async function walk(pdirFid, folderPath, depth) {
    if (depth > maxDepth || videos.length >= maxFiles) return;
    let page = 1;
    const size = 100;

    while (videos.length < maxFiles) {
      const url =
        `https://drive-pc.quark.cn/1/clouddrive/share/sharepage/detail?pr=ucpro&fr=pc` +
        `&pwd_id=${encodeURIComponent(pwdId)}` +
        `&stoken=${encodeURIComponent(stoken)}` +
        `&pdir_fid=${encodeURIComponent(pdirFid)}` +
        `&force=0&_page=${page}&_size=${size}&_fetch_banner=0&_fetch_share=0&_fetch_total=1&_sort=file_type:asc,updated_at:desc`;

      const { json } = await quarkFetchJson(url, { cookie, timeoutMs: 20000 });
      if (!json || (json.code !== 0 && json.status !== 200)) {
        throw new Error(json?.message || `读取夸克分享目录失败（code=${json?.code ?? '未知'}）`);
      }

      const list = json.data?.list || [];
      if (!list.length) break;

      for (const item of list) {
        if (videos.length >= maxFiles) break;
        const isDir = item.dir === true || item.file_type === 0;
        if (isDir) {
          const nextPath = folderPath ? `${folderPath}/${item.file_name}` : item.file_name;
          if (delayMs > 0) await sleep(delayMs);
          await walk(item.fid, nextPath, depth + 1);
        } else {
          const ext = getExtLower(item.file_name);
          const fileSize = Number(item.size) || 0;
          if (VIDEO_EXTENSIONS.has(ext) && fileSize >= minSizeBytes) {
            videos.push({
              fileId: item.fid,
              shareFidToken: item.share_fid_token || '',
              fileName: item.file_name,
              size: fileSize,
              folderPath,
            });
          }
        }
      }

      const total = Number(json.metadata?._total ?? list.length);
      if (page * size >= total || list.length < size) break;
      page += 1;
      if (delayMs > 0) await sleep(delayMs);
    }
  }

  await walk('0', '', 0);
  return videos;
}

/**
 * 在自己夸克网盘根目录查找或创建临时缓存目录（如 _TV缓存），返回其 fid
 */
export async function ensureCacheDir(cookie, dirName = '_TV缓存') {
  const safeName = dirName.trim().replace(/[\\/]/g, '') || '_TV缓存';

  // 先查根目录已有文件夹
  const listUrl =
    'https://drive-pc.quark.cn/1/clouddrive/file/sort?pr=ucpro&fr=pc' +
    '&pdir_fid=0&_page=1&_size=200&_fetch_total=1&_fetch_sub_dirs=0&_sort=file_type:asc,file_name:asc';
  const { json: listJson } = await quarkFetchJson(listUrl, { cookie });
  if (listJson?.code === 0 || listJson?.status === 200) {
    const existing = (listJson.data?.list || []).find(
      (f) => (f.dir === true || f.file_type === 0) && f.file_name === safeName
    );
    if (existing?.fid) return existing.fid;
  }

  // 不存在则新建
  const { json: mkJson } = await quarkFetchJson(
    'https://drive-pc.quark.cn/1/clouddrive/file?pr=ucpro&fr=pc',
    {
      method: 'POST',
      cookie,
      body: { pdir_fid: '0', file_name: safeName, dir_path: '', dir_init_lock: false },
    }
  );
  if (mkJson?.data?.fid) return mkJson.data.fid;
  throw new Error(mkJson?.message || `创建夸克临时目录「${safeName}」失败`);
}

/**
 * 静默转存单个视频文件到 _TV缓存，并轮询任务拿到保存后的 fid
 */
export async function saveSingleFile(cookie, { pwdId, stoken, fid, shareFidToken, toPdirFid }) {
  const { json: saveJson } = await quarkFetchJson(
    'https://drive-pc.quark.cn/1/clouddrive/share/sharepage/save?pr=ucpro&fr=pc',
    {
      method: 'POST',
      cookie,
      body: {
        fid_list: [fid],
        fid_token_list: [shareFidToken || ''],
        to_pdir_fid: toPdirFid,
        pwd_id: pwdId,
        stoken,
        pdir_fid: '0',
        scene: 'link',
      },
    }
  );

  if (!saveJson || (saveJson.code !== 0 && saveJson.status !== 200)) {
    throw new Error(saveJson?.message || `夸克单集转存请求失败（code=${saveJson?.code ?? '未知'}）`);
  }

  // 若直接返回了任务 ID，则轮询直到转存完成
  const taskId = saveJson.data?.task_id;
  if (!taskId) {
    const directFid = saveJson.data?.save_as?.save_as_top_fids?.[0];
    if (directFid) return directFid;
    throw new Error('夸克转存未返回 task_id，无法确认转存结果');
  }

  for (let i = 0; i < 18; i++) {
    await sleep(400);
    const taskUrl =
      `https://drive-pc.quark.cn/1/clouddrive/task?pr=ucpro&fr=pc` +
      `&task_id=${encodeURIComponent(taskId)}&retry_index=${i}`;
    const { json: taskJson } = await quarkFetchJson(taskUrl, { cookie });
    const status = taskJson?.data?.status;
    if (status === 2) {
      const topFids = taskJson.data?.save_as?.save_as_top_fids || [];
      if (topFids.length > 0 && topFids[0]) {
        return topFids[0];
      }
      throw new Error('夸克转存已完成，但未返回目标文件 fid（可能网盘空间已满）');
    }
    if (status === 3) {
      throw new Error(taskJson?.data?.message || '夸克后台转存任务失败');
    }
  }
  throw new Error('夸克单集转存等待超时，请稍后重试');
}

/**
 * 获取自己网盘内某视频文件的 4K 原画下载直链与转发请求头
 */
export async function getDownloadUrl(cookie, fid) {
  const { json, setCookies } = await quarkFetchJson(
    'https://drive-pc.quark.cn/1/clouddrive/file/download?pr=ucpro&fr=pc',
    {
      method: 'POST',
      cookie,
      body: { fids: [fid] },
    }
  );
  if (!json || (json.code !== 0 && json.status !== 200) || !json.data?.length) {
    const err = new Error(json?.message || `获取夸克原画直链失败（code=${json?.code ?? '未知'}）`);
    err.quarkCode = json?.code;
    throw err;
  }
  const fileInfo = json.data[0];
  if (!fileInfo.download_url) {
    throw new Error('夸克未返回有效下载直链');
  }
  // 合并响应头 Set-Cookie 中最新下发的 __puus，根治夸克 CDN HTTP 412 鉴权失败
  const freshCookie = mergeSetCookies(cookie, setCookies);
  return {
    url: fileInfo.download_url,
    size: Number(fileInfo.size) || 0,
    headers: {
      'User-Agent': QUARK_UA,
      'Referer': 'https://pan.quark.cn/',
      'Cookie': freshCookie,
    },
    // 夸克直链一般 10～15 分钟内有效，保守按 8 分钟缓存
    expiresAt: Date.now() + 8 * 60 * 1000,
  };
}

/**
 * 删除自己夸克网盘中的临时缓存文件
 */
export async function deleteFiles(cookie, fids) {
  const validFids = (Array.isArray(fids) ? fids : [fids]).filter(Boolean);
  if (!validFids.length) return { ok: true, deleted: 0 };
  const { json } = await quarkFetchJson(
    'https://drive-pc.quark.cn/1/clouddrive/file/delete?pr=ucpro&fr=pc',
    {
      method: 'POST',
      cookie,
      body: { action_type: 2, filelist: validFids, exclude_fids: [] },
    }
  );
  if (!json || (json.code !== 0 && json.status !== 200)) {
    throw new Error(json?.message || `清理夸克临时文件失败（code=${json?.code ?? '未知'}）`);
  }
  return { ok: true, deleted: validFids.length };
}

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W';
