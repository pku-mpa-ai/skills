/**
 * 百度网盘零依赖客户端（基于 Node 20 原生 fetch）
 * 仅用于用户自己的合法百度网盘凭证访问分享目录、单集静默转存、获取 SVIP 直链与自动清理。
 */

import { VIDEO_EXTENSIONS, MIN_VIDEO_SIZE_BYTES } from './quark.mjs';

export const BAIDU_WEB_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
export const BAIDU_DL_UA = 'netdisk;P2SP;3.0.0.8';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getExtLower(fileName) {
  const idx = String(fileName || '').lastIndexOf('.');
  return idx >= 0 ? String(fileName).slice(idx).toLowerCase() : '';
}

function mergeCookie(baseCookie, extraPair) {
  const map = new Map();
  const addParts = (str) => {
    for (const part of String(str || '').split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) map.set(k, v);
    }
  };
  addParts(baseCookie);
  addParts(extraPair);
  return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

function buildHeaders(cookie, extra = {}) {
  const headers = {
    'User-Agent': BAIDU_WEB_UA,
    'Referer': 'https://pan.baidu.com/',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    ...extra,
  };
  if (cookie && cookie.trim()) headers['Cookie'] = cookie.trim();
  return headers;
}

async function baiduFetchJson(url, { method = 'GET', cookie = '', form = null, timeoutMs = 15000, extraHeaders = {} } = {}) {
  const headers = buildHeaders(
    cookie,
    form
      ? { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', ...extraHeaders }
      : extraHeaders
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: form ? new URLSearchParams(form).toString() : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`百度网盘接口返回非 JSON（HTTP ${res.status}）：${text.slice(0, 120)}`);
    }
    return { status: res.status, headers: res.headers, json };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 从任意混杂分享文案提取全部百度网盘链接与提取码（自动去重）
 * 兼容：/s/1xxxxx、/share/init?surl=xxxxx、?pwd=xxxx、提取码: xxxx
 */
export function parseBaiduShareUrl(text) {
  if (!text || typeof text !== 'string') return [];
  const results = [];
  const seen = new Set();
  const regex =
    /https?:\/\/pan\.baidu\.com\/(?:s\/(1[A-Za-z0-9_-]{6,32})|share\/init\?[^\s"'<>，。；、）\]】]*surl=([A-Za-z0-9_-]{6,32}))(?:[?&#][A-Za-z0-9_=&%+.-]*)?/gi;

  let match;
  while ((match = regex.exec(text)) !== null) {
    const rawUrl = match[0].replace(/[，。,.;；、)）\]】"']+$/, '');
    const shortRaw = match[1] ? match[1].slice(1) : match[2]; // 统一去掉开头的 1 作为标准 surl
    const shareCode = match[1] ? match[1] : `1${match[2]}`;
    if (!shortRaw || seen.has(shortRaw)) continue;
    seen.add(shortRaw);

    let passcode = '';
    try {
      const u = new URL(rawUrl);
      passcode = u.searchParams.get('pwd') || '';
    } catch {
      // 忽略异常 URL
    }

    if (!passcode) {
      const tail = text.slice(match.index + match[0].length, match.index + match[0].length + 60);
      const codeMatch = tail.match(/(?:提取码|密码|访问码|pwd)\s*[:：=]?\s*([A-Za-z0-9]{4,8})/i);
      if (codeMatch) passcode = codeMatch[1];
    }

    if (!passcode && match.index > 0) {
      const head = text.slice(Math.max(0, match.index - 30), match.index);
      const headMatch = head.match(/(?:提取码|密码|访问码)\s*[:：=]?\s*([A-Za-z0-9]{4,8})/i);
      if (headMatch) passcode = headMatch[1];
    }

    results.push({
      provider: 'baidu',
      shareUrl: `https://pan.baidu.com/s/${shareCode}`,
      surl: shortRaw,
      passcode: passcode.trim(),
    });
  }
  return results;
}

/**
 * 验证百度网盘 Cookie 有效性，返回会员等级与容量
 */
export async function testAuth(cookie) {
  if (!cookie || !cookie.trim()) {
    return { ok: false, message: '尚未填写百度网盘 Cookie' };
  }
  try {
    const { json: quota } = await baiduFetchJson(
      'https://pan.baidu.com/api/quota?checkfree=1&checkexpire=1',
      { cookie }
    );
    if (!quota || quota.errno !== 0) {
      return {
        ok: false,
        message: `百度网盘 Cookie 已失效或未登录（errno=${quota?.errno ?? '未知'}）`,
      };
    }

    let nickname = '百度网盘用户';
    let isVip = false;
    let vipType = '普通用户';
    try {
      const { json: info } = await baiduFetchJson(
        'https://pan.baidu.com/rest/2.0/xpan/nas?method=uinfo',
        { cookie }
      );
      if (info && info.errno === 0) {
        nickname = info.baidu_name || info.netdisk_name || nickname;
        const vipNum = Number(info.vip_type) || 0;
        isVip = vipNum > 0;
        vipType = vipNum === 2 ? 'SVIP 超级会员' : vipNum === 1 ? 'VIP 会员' : '普通用户';
      }
    } catch {
      // 用户资料接口异常不影响容量验证
    }

    const totalGB = Math.round(((Number(quota.total) || 0) / 1024 ** 3) * 10) / 10;
    const usedGB = Math.round(((Number(quota.used) || 0) / 1024 ** 3) * 10) / 10;
    return {
      ok: true,
      nickname,
      isVip,
      vipType,
      totalGB,
      usedGB,
      message: `已登录：${nickname}（${vipType}）`,
    };
  } catch (err) {
    return { ok: false, message: `连接百度网盘失败：${err.message}` };
  }
}

/**
 * 获取当前登录态对应的 bdstoken（转存、建目录、删文件必备）
 */
export async function getBdstoken(cookie) {
  const { json } = await baiduFetchJson(
    'https://pan.baidu.com/api/gettemplatevariable?fields=%5B%22bdstoken%22%5D',
    { cookie }
  );
  if (!json || json.errno !== 0 || !json.result?.bdstoken) {
    throw new Error(`获取百度 bdstoken 失败（errno=${json?.errno ?? '未知'}），请确认 Cookie 是否完整有效`);
  }
  return json.result.bdstoken;
}

/**
 * 验证百度提取码（若有）并递归列出分享内全部有效视频文件
 */
export async function resolveShareAndListVideos(
  cookie,
  surl,
  passcode = '',
  { maxDepth = 6, maxFiles = 1500, minSizeBytes = MIN_VIDEO_SIZE_BYTES, delayMs = 150 } = {}
) {
  let activeCookie = cookie;
  let sekey = '';

  // 1. 如带提取码则先校验换取 randsk (BDCLND)
  if (passcode && passcode.trim()) {
    const verifyUrl =
      `https://pan.baidu.com/share/verify?surl=${encodeURIComponent(surl)}&channel=chunlei&web=1&app_id=250528&clienttype=0`;
    const { json: verifyJson } = await baiduFetchJson(verifyUrl, {
      method: 'POST',
      cookie: activeCookie,
      form: { pwd: passcode.trim(), vcode: '', vcode_str: '' },
      extraHeaders: { Referer: `https://pan.baidu.com/share/init?surl=${surl}` },
    });
    if (!verifyJson || verifyJson.errno !== 0 || !verifyJson.randsk) {
      throw new Error(`百度提取码验证失败（errno=${verifyJson?.errno ?? '未知'}），请核对提取码`);
    }
    sekey = verifyJson.randsk;
    // 百度返回的 randsk 本身已 URL 编码，切忌二次 encodeURIComponent
    activeCookie = mergeCookie(activeCookie, `BDCLND=${sekey}`);
  }

  const videos = [];
  let shareId = '';
  let uk = '';
  let title = '';

  async function walk(remoteDir, folderPath, depth, isRoot) {
    if (depth > maxDepth || videos.length >= maxFiles) return;
    let page = 1;
    const num = 100;

    while (videos.length < maxFiles) {
      const params = new URLSearchParams({
        shorturl: surl,
        page: String(page),
        num: String(num),
        order: 'time',
        desc: '1',
        channel: 'chunlei',
        web: '1',
        app_id: '250528',
        clienttype: '0',
      });
      if (isRoot) {
        params.set('root', '1');
      } else {
        params.set('dir', remoteDir);
      }

      const { json } = await baiduFetchJson(`https://pan.baidu.com/share/list?${params.toString()}`, {
        cookie: activeCookie,
        extraHeaders: { Referer: `https://pan.baidu.com/s/1${surl}` },
        timeoutMs: 20000,
      });

      if (!json || json.errno !== 0) {
        if (json?.errno === -9 || json?.errno === -62) {
          throw new Error('百度分享需要提取码或提取码已失效');
        }
        throw new Error(`读取百度分享目录失败（errno=${json?.errno ?? '未知'}）`);
      }

      if (!shareId && json.share_id) shareId = String(json.share_id);
      if (!uk && json.uk) uk = String(json.uk);
      if (!title && json.title) title = String(json.title);

      const list = json.list || [];
      if (!list.length) break;

      for (const item of list) {
        if (videos.length >= maxFiles) break;
        const isDir = Number(item.isdir) === 1;
        if (isDir) {
          const name = item.server_filename || item.path.split('/').pop();
          const nextPath = folderPath ? `${folderPath}/${name}` : name;
          if (delayMs > 0) await sleep(delayMs);
          await walk(item.path, nextPath, depth + 1, false);
        } else {
          const fileName = item.server_filename || '';
          const ext = getExtLower(fileName);
          const fileSize = Number(item.size) || 0;
          if (VIDEO_EXTENSIONS.has(ext) && fileSize >= minSizeBytes) {
            videos.push({
              fileId: String(item.fs_id),
              shareFidToken: item.path || '',
              fileName,
              size: fileSize,
              folderPath,
            });
          }
        }
      }

      if (list.length < num) break;
      page += 1;
      if (delayMs > 0) await sleep(delayMs);
    }
  }

  await walk('', '', 0, true);
  return { shareId, uk, sekey, title, videos };
}

/**
 * 确保百度网盘中存在 /_TV缓存 目录
 */
export async function ensureCacheDir(cookie, dirPath = '/_TV缓存') {
  const normalized = dirPath.startsWith('/') ? dirPath.replace(/\/+$/, '') : `/${dirPath.replace(/\/+$/, '')}`;
  const bdstoken = await getBdstoken(cookie);
  const url =
    `https://pan.baidu.com/api/create?a=commit&channel=chunlei&web=1&app_id=250528&clienttype=0` +
    `&bdstoken=${encodeURIComponent(bdstoken)}`;
  const { json } = await baiduFetchJson(url, {
    method: 'POST',
    cookie,
    form: { path: normalized, isdir: '1', block_list: '[]' },
  });
  // errno 0 新建成功；errno -8 表示目录已存在，均视为就绪
  if (json?.errno === 0 || json?.errno === -8) {
    return normalized;
  }
  throw new Error(`创建百度临时目录「${normalized}」失败（errno=${json?.errno ?? '未知'}）`);
}

/**
 * 静默转存单个百度分享文件至 /_TV缓存 并返回保存后的网盘路径
 */
export async function saveSingleFile(cookie, { shareId, uk, fsId, sekey, toDir = '/_TV缓存', fileName = '' }) {
  const normalizedDir = toDir.startsWith('/') ? toDir.replace(/\/+$/, '') : `/${toDir.replace(/\/+$/, '')}`;
  const bdstoken = await getBdstoken(cookie);
  const transferCookie = sekey ? mergeCookie(cookie, `BDCLND=${sekey}`) : cookie;
  const url =
    `https://pan.baidu.com/share/transfer?shareid=${encodeURIComponent(shareId)}` +
    `&from=${encodeURIComponent(uk)}&ondup=overwrite&async=1&channel=chunlei&web=1&app_id=250528&clienttype=0` +
    `&bdstoken=${encodeURIComponent(bdstoken)}`;

  const { json } = await baiduFetchJson(url, {
    method: 'POST',
    cookie: transferCookie,
    form: {
      fsidlist: JSON.stringify([String(fsId)]),
      path: normalizedDir,
    },
    extraHeaders: { Referer: 'https://pan.baidu.com/' },
  });

  if (!json || (json.errno !== 0 && json.errno !== 12)) {
    throw new Error(`百度单集转存失败（errno=${json?.errno ?? '未知'}）`);
  }

  const savedPath = json.extra?.list?.[0]?.to;
  if (savedPath) return savedPath;
  if (fileName) return `${normalizedDir}/${fileName}`;
  throw new Error('百度转存未返回保存后的文件路径');
}

/**
 * 获取自己百度网盘内文件的 SVIP 官方客户端下载直链（locatedownload）及转发请求头
 */
export async function getDownloadUrl(cookie, savedPath) {
  const url =
    `https://d.pcs.baidu.com/rest/2.0/pcs/file?method=locatedownload` +
    `&app_id=250528&ver=4.0&dtype=1&esl=1&ehps=0&check_blue=1&clienttype=8` +
    `&path=${encodeURIComponent(savedPath)}`;
  const { json } = await baiduFetchJson(url, {
    cookie,
    extraHeaders: {
      'User-Agent': BAIDU_DL_UA,
    },
  });
  const urls = Array.isArray(json?.urls) ? json.urls : [];
  const httpsHit = urls.find((u) => typeof u?.url === 'string' && u.url.startsWith('https://'));
  const pickedUrl = httpsHit?.url || urls[0]?.url || '';
  if ((json?.error_code && json.error_code !== 0) || !pickedUrl) {
    const err = new Error(
      `获取百度原画直链失败（error_code=${json?.error_code ?? '未知'}：${json?.error_msg || '未返回可用节点'}）`
    );
    err.baiduErrno = json?.error_code;
    throw err;
  }
  return {
    url: pickedUrl,
    size: Number(json?.size) || 0,
    headers: {
      'User-Agent': BAIDU_DL_UA,
    },
    // 百度 locatedownload 直链有效期较长，保守缓存 2 小时
    expiresAt: Date.now() + 2 * 60 * 60 * 1000,
  };
}

/**
 * 删除自己百度网盘里的临时缓存文件
 */
export async function deleteFiles(cookie, paths) {
  const validPaths = (Array.isArray(paths) ? paths : [paths]).filter(Boolean);
  if (!validPaths.length) return { ok: true, deleted: 0 };
  const bdstoken = await getBdstoken(cookie);
  const url =
    `https://pan.baidu.com/api/filemanager?opera=delete&async=0&onnest=fail&channel=chunlei&web=1&app_id=250528&clienttype=0` +
    `&bdstoken=${encodeURIComponent(bdstoken)}`;
  const { json } = await baiduFetchJson(url, {
    method: 'POST',
    cookie,
    form: { filelist: JSON.stringify(validPaths) },
  });
  if (!json || json.errno !== 0) {
    throw new Error(`清理百度临时文件失败（errno=${json?.errno ?? '未知'}）`);
  }
  return { ok: true, deleted: validPaths.length };
}

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W';
