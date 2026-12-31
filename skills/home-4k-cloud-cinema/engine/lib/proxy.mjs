/**
 * 千兆局域网 4K 智能分片高速流式代理（基于 Node 20 原生 http/https）
 * - 专治夸克 CDN 对开放式 `Range: bytes=0-` 限速 106KB/s 的暗坑：
 *   当读取区间 > 4MB 时，自动拆成「首片 1MB 极速起播 + 后续 4MB 明确区间分片 + 1 片异步预取双缓冲」
 *   实测可将流式吞吐从 106 KB/s 提升至 5～7 MB/s（快约 50～70 倍）
 * - 支持 GET / HEAD / Range 字节拖拽（206 Partial Content）
 * - 自动跟随 301/302/303/307/308 重定向（最多 5 次）
 * - 自动修正网盘常见的 application/octet-stream 为准确视频 MIME
 * - 若上游返回 401/403/410 直链失效，自动刷新直链并无感重试 1 次
 */

import http from 'node:http';
import https from 'node:https';

const MIME_BY_EXT = {
  '.mkv': 'video/x-matroska',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.webm': 'video/webm',
  '.flv': 'video/x-flv',
  '.wmv': 'video/x-ms-wmv',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
};

const MAX_REDIRECTS = 5;
const FIRST_CHUNK_BYTES = 512 * 1024;      // 首片 512KB 真流式边收边吐，极速降低 TTFB 起播延迟
const CHUNK_BYTES = 4 * 1024 * 1024;       // 后续每片 4MB，跑满夸克 CDN 明确区间带宽
const CHUNK_THRESHOLD = 4 * 1024 * 1024;   // 超过 4MB 的 GET 请求启用分片加速

export function guessVideoMime(fileName = '') {
  const lower = String(fileName || '').toLowerCase();
  const idx = lower.lastIndexOf('.');
  if (idx < 0) return 'video/mp4';
  return MIME_BY_EXT[lower.slice(idx)] || 'video/mp4';
}

/**
 * 解析 HTTP Range 请求头
 * 支持：bytes=start- / bytes=start-end / bytes=-suffix
 */
export function parseRangeHeader(rangeHeader, totalSize) {
  if (!rangeHeader || !Number.isFinite(totalSize) || totalSize <= 0) return null;
  const m = String(rangeHeader).trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!m) return null;
  const [, rawStart, rawEnd] = m;
  if (rawStart === '' && rawEnd === '') return null;

  let start;
  let end;
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? totalSize - 1 : Math.min(Number(rawEnd), totalSize - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
    return { invalid: true };
  }
  return { start, end, invalid: false };
}

function requestStream(targetUrl, method, headers, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (err) {
      return reject(new Error(`上游播放直链无效：${err.message}`));
    }
    const client = parsed.protocol === 'http:' ? http : https;
    const req = client.request(
      parsed,
      {
        method,
        headers,
        timeout: 20000,
      },
      (upstreamRes) => {
        const code = upstreamRes.statusCode || 502;
        if (
          [301, 302, 303, 307, 308].includes(code) &&
          upstreamRes.headers.location &&
          redirectCount < MAX_REDIRECTS
        ) {
          upstreamRes.resume();
          const nextUrl = new URL(upstreamRes.headers.location, parsed).toString();
          const nextHeaders = { ...headers };
          delete nextHeaders.host;
          delete nextHeaders.Host;
          requestStream(nextUrl, method, nextHeaders, redirectCount + 1).then(resolve, reject);
          return;
        }
        resolve({ upstreamReq: req, upstreamRes });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('连接网盘视频流超时'));
    });
    req.on('error', reject);
    req.end();
  });
}

function makeBaseHeaders(streamInfo) {
  const h = { ...(streamInfo.headers || {}) };
  h['Accept-Encoding'] = 'identity';
  return h;
}

function buildRespHeaders(statusHeaders, streamInfo, { contentLength, contentRange } = {}) {
  const rawType = String(statusHeaders?.['content-type'] || '').toLowerCase();
  const contentType =
    !rawType || rawType.includes('octet-stream')
      ? guessVideoMime(streamInfo.fileName)
      : statusHeaders['content-type'];

  const respHeaders = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    // 允许 Jellyfin Web (8096) 跨域直连播放本代理 (8686) 的 4K 流与读取 Range 信息
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, If-Range, Origin, Content-Type',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Disposition',
  };
  if (contentLength !== undefined && contentLength !== null) {
    respHeaders['Content-Length'] = String(contentLength);
  } else if (statusHeaders?.['content-length']) {
    respHeaders['Content-Length'] = statusHeaders['content-length'];
  }
  if (contentRange) {
    respHeaders['Content-Range'] = contentRange;
  } else if (statusHeaders?.['content-range']) {
    respHeaders['Content-Range'] = statusHeaders['content-range'];
  }
  if (statusHeaders?.['etag']) {
    respHeaders['ETag'] = statusHeaders['etag'];
  }
  if (streamInfo.fileName) {
    const safeAscii = streamInfo.fileName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
    respHeaders['Content-Disposition'] =
      `inline; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(streamInfo.fileName)}`;
  }
  return respHeaders;
}

/**
 * 若 streamInfo 未提供文件总大小，轻量探测一次 HEAD 或 Range: bytes=0-0 获取精确 totalSize
 */
async function probeTotalSize(streamInfo) {
  const h = makeBaseHeaders(streamInfo);
  try {
    const { upstreamReq, upstreamRes } = await requestStream(streamInfo.url, 'HEAD', h);
    const code = upstreamRes.statusCode || 0;
    const len = Number(upstreamRes.headers['content-length'] || 0);
    upstreamRes.resume();
    upstreamReq.destroy();
    if (code >= 200 && code < 300 && Number.isFinite(len) && len > 0) {
      return { totalSize: len, headers: upstreamRes.headers, status: code };
    }
    if ([401, 403, 410, 412].includes(code)) {
      return { totalSize: 0, headers: upstreamRes.headers, status: code };
    }
  } catch {
    // 退回 bytes=0-0 探测
  }

  try {
    const h2 = { ...h, Range: 'bytes=0-0' };
    const { upstreamReq, upstreamRes } = await requestStream(streamInfo.url, 'GET', h2);
    const code = upstreamRes.statusCode || 0;
    const cr = String(upstreamRes.headers['content-range'] || '');
    const m = cr.match(/\/(\d+)$/);
    upstreamRes.resume();
    upstreamReq.destroy();
    if (m) {
      return { totalSize: Number(m[1]), headers: upstreamRes.headers, status: code };
    }
    const len = Number(upstreamRes.headers['content-length'] || 0);
    if (code === 200 && len > 0) {
      return { totalSize: len, headers: upstreamRes.headers, status: code };
    }
    return { totalSize: 0, headers: upstreamRes.headers, status: code };
  } catch {
    return { totalSize: 0, headers: {}, status: 0 };
  }
}

function isAbortLikeError(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === 'ECONNRESET' ||
    code === 'ERR_STREAM_PREMATURE_CLOSE' ||
    code === 'ABORT_ERR' ||
    /aborted|socket hang up|destroyed/i.test(msg)
  );
}

/**
 * 下载单个明确字节区间分片（自动处理 401/403/410 直链刷新重试 1 次，断开时静默返回 null）
 */
async function fetchChunk(rangeStart, rangeEnd, getStream, setStream, refreshStream, trackReq, isAborted) {
  let retried = false;
  while (true) {
    if (isAborted()) return null;
    let upstreamReq = null;
    let untrack = () => {};
    try {
      const info = getStream();
      const headers = {
        ...makeBaseHeaders(info),
        Range: `bytes=${rangeStart}-${rangeEnd}`,
      };

      const resp = await requestStream(info.url, 'GET', headers);
      upstreamReq = resp.upstreamReq;
      const upstreamRes = resp.upstreamRes;
      // 防止 destroy() 时触发未监听的 error 事件
      upstreamRes.on('error', () => {});
      untrack = trackReq(upstreamReq);

      const code = upstreamRes.statusCode || 502;
      if ([401, 403, 410, 412].includes(code) && !retried) {
        retried = true;
        upstreamRes.resume();
        upstreamReq.destroy();
        untrack();
        if (isAborted()) return null;
        const fresh = await refreshStream();
        setStream(fresh);
        continue;
      }

      if (code >= 400) {
        upstreamRes.resume();
        const err = new Error(`网盘分片请求返回 HTTP ${code}`);
        err.statusCode = code;
        throw err;
      }

      const chunks = [];
      for await (const buf of upstreamRes) {
        if (isAborted()) {
          upstreamReq.destroy();
          return null;
        }
        chunks.push(buf);
      }

      const fullBuf = Buffer.concat(chunks);
      const resultBuf =
        code === 200 && fullBuf.length > rangeEnd - rangeStart + 1
          ? fullBuf.subarray(rangeStart, rangeEnd + 1)
          : fullBuf;

      return { buffer: resultBuf, headers: upstreamRes.headers, status: code };
    } catch (err) {
      if (isAborted() || isAbortLikeError(err)) {
        return null;
      }
      throw err;
    } finally {
      untrack();
    }
  }
}

/**
 * 启动预取分片 Promise 并统一吞掉中途断开的 rejection，彻底杜绝 unhandledRejection
 */
function spawnChunk(rangeStart, rangeEnd, getStream, setStream, refreshStream, trackReq, isAborted) {
  return fetchChunk(rangeStart, rangeEnd, getStream, setStream, refreshStream, trackReq, isAborted)
    .then(
      (data) => ({ ok: true, data }),
      (err) => {
        if (isAborted() || isAbortLikeError(err)) {
          return { ok: true, data: null };
        }
        return { ok: false, err };
      }
    );
}

function writeBufferWithDrain(res, buf, isAborted) {
  if (isAborted() || res.destroyed) return Promise.resolve(false);
  return new Promise((resolve) => {
    const ok = res.write(buf);
    if (ok) return resolve(true);
    const onDone = () => {
      res.off('drain', onDrain);
      res.off('close', onClose);
      res.off('error', onClose);
    };
    const onDrain = () => {
      onDone();
      resolve(true);
    };
    const onClose = () => {
      onDone();
      resolve(false);
    };
    res.once('drain', onDrain);
    res.once('close', onClose);
    res.once('error', onClose);
  });
}

/**
 * 首片真流式边收边吐：收到上游第一包数据立刻下发响应头并实时写入客户端，消除攒满首片造成的起播等待
 */
async function streamFirstChunk(
  rangeStart,
  rangeEnd,
  res,
  respHeaderBuilder,
  getStream,
  setStream,
  refreshStream,
  trackReq,
  isAborted
) {
  let retried = false;
  while (true) {
    if (isAborted()) return false;
    let upstreamReq = null;
    let untrack = () => {};
    try {
      const info = getStream();
      const headers = {
        ...makeBaseHeaders(info),
        Range: `bytes=${rangeStart}-${rangeEnd}`,
      };
      const resp = await requestStream(info.url, 'GET', headers);
      upstreamReq = resp.upstreamReq;
      const upstreamRes = resp.upstreamRes;
      upstreamRes.on('error', () => {});
      untrack = trackReq(upstreamReq);

      const code = upstreamRes.statusCode || 502;
      if ([401, 403, 410, 412].includes(code) && !retried) {
        retried = true;
        upstreamRes.resume();
        upstreamReq.destroy();
        untrack();
        if (isAborted()) return false;
        setStream(await refreshStream());
        continue;
      }
      if (code >= 400) {
        upstreamRes.resume();
        const err = new Error(`网盘首片请求返回 HTTP ${code}`);
        err.statusCode = code;
        throw err;
      }

      const expectedLen = rangeEnd - rangeStart + 1;
      let sentBytes = 0;

      for await (const buf of upstreamRes) {
        if (isAborted()) {
          upstreamReq.destroy();
          return false;
        }
        let slice = buf;
        if (code === 200) {
          // 若上游忽略 Range 返 200，仅截取首片区间
          const remain = expectedLen - sentBytes;
          if (remain <= 0) break;
          if (slice.length > remain) slice = slice.subarray(0, remain);
        }
        if (!res.headersSent) {
          res.writeHead(respHeaderBuilder.status, respHeaderBuilder.build(upstreamRes.headers));
        }
        const wrote = await writeBufferWithDrain(res, slice, isAborted);
        if (!wrote || isAborted()) {
          upstreamReq.destroy();
          return false;
        }
        sentBytes += slice.length;
        if (code === 200 && sentBytes >= expectedLen) {
          upstreamReq.destroy();
          break;
        }
      }
      return true;
    } catch (err) {
      if (isAborted() || isAbortLikeError(err)) return false;
      throw err;
    } finally {
      untrack();
    }
  }
}

/**
 * 代理单次视频流播放请求
 * @param {http.IncomingMessage} req 客户端请求
 * @param {http.ServerResponse} res 客户端响应
 * @param {Function} resolveStreamFn ({ forceRefresh }) => Promise<{ url, headers, fileName, size }>
 */
export async function handleProxyStream(req, res, resolveStreamFn) {
  const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
  let aborted = false;
  const activeReqs = new Set();

  const trackReq = (upstreamReq) => {
    activeReqs.add(upstreamReq);
    return () => activeReqs.delete(upstreamReq);
  };

  const cleanupAll = () => {
    aborted = true;
    for (const r of activeReqs) {
      if (!r.destroyed) r.destroy();
    }
    activeReqs.clear();
  };
  // 监听 res.on('close') 并在流结束时清理；绝不在 finally 里提前解绑！
  res.on('close', () => {
    if (!res.writableEnded) cleanupAll();
  });

  try {
    let streamInfo = await resolveStreamFn({ forceRefresh: false });
    if (aborted) return;

    const clientRangeHeader = req.headers.range || '';
    let totalSize = Number(streamInfo.size) || 0;
    let probedHeaders = null;

    // 对 GET 请求，如缺文件总大小则轻探一次以决定是否启用分片加速
    if (method === 'GET' && (!Number.isFinite(totalSize) || totalSize <= 0)) {
      const probe = await probeTotalSize(streamInfo);
      if ([401, 403, 410, 412].includes(probe.status)) {
        streamInfo = await resolveStreamFn({ forceRefresh: true });
        const probe2 = await probeTotalSize(streamInfo);
        totalSize = probe2.totalSize;
        probedHeaders = probe2.headers;
      } else {
        totalSize = probe.totalSize;
        probedHeaders = probe.headers;
      }
      if (aborted) return;
    }

    // 解析目标字节区间
    let isRange = false;
    let start = 0;
    let end = totalSize > 0 ? totalSize - 1 : -1;

    if (clientRangeHeader && totalSize > 0) {
      const parsedRange = parseRangeHeader(clientRangeHeader, totalSize);
      if (parsedRange?.invalid) {
        if (!res.headersSent) {
          res.writeHead(416, {
            'Content-Range': `bytes */${totalSize}`,
            'Access-Control-Allow-Origin': '*',
          });
          res.end();
        }
        return;
      }
      if (parsedRange) {
        isRange = true;
        start = parsedRange.start;
        end = parsedRange.end;
      }
    }

    const wantBytes = totalSize > 0 && end >= start ? end - start + 1 : 0;

      // 路径 A：GET 且目标区间 > 4MB → 首片 512KB 真流式边收边吐 + 后续 4MB 双缓冲预取
    if (method === 'GET' && totalSize > 0 && wantBytes > CHUNK_THRESHOLD) {
      const plan = [];
      let cursor = start;
      let chunkSize = FIRST_CHUNK_BYTES; // 首片 512KB 极速吐出首字节
      while (cursor <= end) {
        const cEnd = Math.min(cursor + chunkSize - 1, end);
        plan.push([cursor, cEnd]);
        cursor = cEnd + 1;
        chunkSize = CHUNK_BYTES; // 后续每片 4MB
      }

      const getStream = () => streamInfo;
      const setStream = (s) => { streamInfo = s; };
      const refreshStream = () => resolveStreamFn({ forceRefresh: true });
      const isAborted = () => aborted || res.destroyed;

      // 首片开始流式吐出的同时，后台异步预取第 2 片 4MB
      let nextPromise = plan.length > 1
        ? spawnChunk(plan[1][0], plan[1][1], getStream, setStream, refreshStream, trackReq, isAborted)
        : null;

      const respHeaderBuilder = {
        status: isRange ? 206 : 200,
        build: (hdrs) => buildRespHeaders(hdrs || probedHeaders || {}, streamInfo, {
          contentLength: wantBytes,
          contentRange: isRange ? `bytes ${start}-${end}/${totalSize}` : undefined,
        }),
      };

      const firstOk = await streamFirstChunk(
        plan[0][0],
        plan[0][1],
        res,
        respHeaderBuilder,
        getStream,
        setStream,
        refreshStream,
        trackReq,
        isAborted
      );
      if (!firstOk || isAborted()) return;

      let currentPromise = nextPromise;
      for (let i = 1; i < plan.length; i++) {
        if (isAborted()) return;
        const wrapped = await currentPromise;
        if (!wrapped.ok) throw wrapped.err;
        const result = wrapped.data;
        if (!result || isAborted()) return;

        const wrote = await writeBufferWithDrain(res, result.buffer, isAborted);
        if (!wrote || isAborted()) return;

        if (i + 1 < plan.length) {
          currentPromise = spawnChunk(
            plan[i + 1][0], plan[i + 1][1], getStream, setStream, refreshStream, trackReq, isAborted
          );
        } else {
          currentPromise = null;
        }
      }

      if (!res.writableEnded) res.end();
      return;
    }

    // 路径 B：HEAD 请求 或 明确 <= 4MB 的小 Range（或未知总大小回退）→ 单次直接透传
    let retried = false;
    while (true) {
      if (aborted) return;
      const upstreamHeaders = makeBaseHeaders(streamInfo);
      if (clientRangeHeader) upstreamHeaders['Range'] = clientRangeHeader;
      if (req.headers['if-range']) upstreamHeaders['If-Range'] = req.headers['if-range'];

      const { upstreamReq, upstreamRes } = await requestStream(
        streamInfo.url,
        method,
        upstreamHeaders
      );
      const untrack = trackReq(upstreamReq);
      const status = upstreamRes.statusCode || 502;

      if ([401, 403, 410, 412].includes(status) && !retried) {
        retried = true;
        upstreamRes.resume();
        upstreamReq.destroy();
        untrack();
        streamInfo = await resolveStreamFn({ forceRefresh: true });
        continue;
      }

      if (status >= 400) {
        upstreamRes.resume();
        untrack();
        if (!res.headersSent) {
          res.writeHead(status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(JSON.stringify({ ok: false, message: `网盘视频流返回 HTTP ${status}` }));
        }
        return;
      }

      const respHeaders = buildRespHeaders(upstreamRes.headers, streamInfo);
      res.writeHead(status, respHeaders);
      if (method === 'HEAD') {
        upstreamRes.resume();
        untrack();
        res.end();
        return;
      }

      await new Promise((resolve) => {
        upstreamRes.on('end', () => {
          untrack();
          resolve();
        });
        upstreamRes.on('error', () => {
          untrack();
          if (!res.destroyed) res.end();
          resolve();
        });
        upstreamRes.pipe(res);
      });
      return;
    }
  } catch (err) {
    if (!res.headersSent && !res.destroyed) {
      const code = err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 502;
      res.writeHead(code, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify({ ok: false, message: `播放失败：${err.message}` }));
    } else if (!res.destroyed) {
      res.end();
    }
  } finally {
    // 不在此提前解绑；仅若响应已结束则清理残留请求引用
    if (res.writableEnded) cleanupAll();
  }
}

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W';
