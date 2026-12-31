/**
 * 本地持久化存储模块（零外部依赖）
 * 负责原子读写 config.json 与 db.json，并在 Linux 下收紧文件权限保护 Cookie。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * 自动探测本机局域网 IPv4（跳过 Docker/WSL/Hyper-V/VPN 等虚拟网卡）
 */
export function detectLocalLanIp() {
  const ifaces = os.networkInterfaces();
  const virtualRe = /(?:docker|veth|br-|virbr|wsl|hyper-v|vethernet|tailscale|utun|tun|tap|lo|vmware|virtualbox)/i;
  let candidate10 = '';
  let candidate172 = '';
  for (const [name, list] of Object.entries(ifaces || {})) {
    if (virtualRe.test(name)) continue;
    for (const info of list || []) {
      if (!info || info.internal || info.family !== 'IPv4') continue;
      const addr = String(info.address || '').trim();
      if (!addr || addr.startsWith('169.254.')) continue;
      if (addr.startsWith('192.168.')) return addr;
      if (addr.startsWith('10.') && !candidate10) candidate10 = addr;
      const m172 = addr.match(/^172\.(\d{1,3})\./);
      if (m172) {
        const oct = Number(m172[1]);
        if (oct >= 16 && oct <= 31 && !candidate172) candidate172 = addr;
      }
    }
  }
  return candidate10 || candidate172 || '127.0.0.1';
}

/**
 * 按当前环境变量与自动探测的局域网 IP 生成默认配置
 */
export function buildDefaultConfig(env = process.env) {
  const lanHost = String(env.TV_CINEMA_LAN_HOST || '').trim() || detectLocalLanIp();
  const port = Number(env.TV_CINEMA_PORT) || 8686;
  const jellyfinUrl =
    String(env.TV_CINEMA_JELLYFIN_URL || '').trim().replace(/\/+$/, '') || `http://${lanHost}:8096`;
  const indexerUrl =
    String(env.TV_CINEMA_INDEXER_URL || '').trim().replace(/\/+$/, '');
  return {
    lanHost,
    port,
    jellyfinUrl,
    jellyfinApiKey: '',
    indexerUrl,
    quarkCookie: '',
    quarkCacheDirName: '_TV缓存',
    quarkCacheDirFid: '',
    baiduCookie: '',
    baiduCacheDirPath: '/_TV缓存',
    cacheMaxFiles: 8,
    cacheMaxGB: 20,
    autoCleanEnabled: true,
    autoSyncHours: 6,
    // 可选自动归档巡检（仅对接用户自建开源索引插件后按需开启，默认关闭）
    autoCurateEnabled: false,
    autoCurateTabs: ['hot_tv', 'hot_movie', 'new_movie', 'anime'],
    autoCurateQuality: '4k_prefer_hdr',
    autoCuratePerTabLimit: 6,
    autoCurateHours: 24,
  };
}

export const DEFAULT_CONFIG = Object.freeze(buildDefaultConfig());

const VALID_CURATE_TABS = new Set(['hot_tv', 'hot_movie', 'new_movie', 'cn_tv', 'us_tv', 'anime']);
const VALID_CURATE_QUALITIES = new Set(['hdr_only', '4k_prefer_hdr', '1080p_fallback']);

const MAX_LOG_ENTRIES = 120;

/**
 * 原子写入 JSON 文件（先写临时文件再 rename，防止断电损坏）
 */
function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Windows 下忽略 POSIX 权限异常
  }
}

/**
 * 安全读取 JSON 文件，损坏或不存在时返回 fallback
 */
function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * 生成短随机 ID
 */
export function makeId(prefix = '') {
  const hex = crypto.randomBytes(6).toString('hex');
  return prefix ? `${prefix}_${hex}` : hex;
}

/**
 * 生成确定性哈希 ID（用于相同网盘文件幂等映射，重启不丢播放进度）
 */
export function makeStableItemId(provider, sourceId, fileId) {
  return crypto
    .createHash('sha1')
    .update(`${provider}:${sourceId}:${fileId}`)
    .digest('hex')
    .slice(0, 16);
}

/**
 * 对敏感字符串进行脱敏掩码显示
 */
export function maskSecret(value) {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 10) return '****';
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}（已保存 ${trimmed.length} 字符）`;
}

/**
 * 创建存储实例
 */
export function createStore(dataDir) {
  const resolvedDir = path.resolve(dataDir || process.env.TV_CINEMA_DATA_DIR || './data');
  const configPath = path.join(resolvedDir, 'config.json');
  const dbPath = path.join(resolvedDir, 'db.json');

  fs.mkdirSync(resolvedDir, { recursive: true });

  // 初始数据库结构
  const emptyDb = () => ({
    sources: [], // 订阅源列表（单部链接或大合集链接）
    items: {},   // itemId -> 视频条目元数据与缓存状态
    logs: [],    // 最近 120 条中文运行日志
    autoCurate: { lastRunAt: '', lastSummary: null }, // 全自动上新最近战报
  });

  const hasExistingConfig = fs.existsSync(configPath);
  const dynamicDefaults = buildDefaultConfig();
  const loadedCfg = readJsonSafe(configPath, {});
  let config = { ...dynamicDefaults, ...loadedCfg };
  if (!hasExistingConfig) {
    config = { ...dynamicDefaults };
  }
  const loadedDb = readJsonSafe(dbPath, emptyDb());
  let db = {
    sources: Array.isArray(loadedDb.sources) ? loadedDb.sources : [],
    items: loadedDb.items && typeof loadedDb.items === 'object' ? loadedDb.items : {},
    logs: Array.isArray(loadedDb.logs) ? loadedDb.logs : [],
    autoCurate:
      loadedDb.autoCurate && typeof loadedDb.autoCurate === 'object'
        ? {
            lastRunAt: String(loadedDb.autoCurate.lastRunAt || ''),
            lastSummary: loadedDb.autoCurate.lastSummary || null,
          }
        : { lastRunAt: '', lastSummary: null },
  };

  function saveConfig() {
    atomicWriteJson(configPath, config);
  }

  function saveDb() {
    atomicWriteJson(dbPath, db);
  }

  function getConfig() {
    return config;
  }

  /**
   * 导出给前端的安全脱敏配置（绝不回传明文 Cookie / API Key）
   */
  function getPublicConfig() {
    return {
      lanHost: config.lanHost,
      port: config.port,
      jellyfinUrl: config.jellyfinUrl,
      indexerUrl: String(config.indexerUrl || '').trim(),
      hasJellyfinApiKey: Boolean(config.jellyfinApiKey && config.jellyfinApiKey.trim()),
      jellyfinApiKeyMask: maskSecret(config.jellyfinApiKey),
      hasQuarkCookie: Boolean(config.quarkCookie && config.quarkCookie.trim()),
      quarkCookieMask: maskSecret(config.quarkCookie),
      quarkCacheDirName: config.quarkCacheDirName || '_TV缓存',
      quarkCacheDirFid: config.quarkCacheDirFid || '',
      hasBaiduCookie: Boolean(config.baiduCookie && config.baiduCookie.trim()),
      baiduCookieMask: maskSecret(config.baiduCookie),
      baiduCacheDirPath: config.baiduCacheDirPath || '/_TV缓存',
      cacheMaxFiles: Number(config.cacheMaxFiles) || 15,
      cacheMaxGB: Number(config.cacheMaxGB) || 80,
      autoCleanEnabled: config.autoCleanEnabled !== false,
      autoSyncHours: Number(config.autoSyncHours) || 6,
      autoCurateEnabled: config.autoCurateEnabled === true,
      autoCurateTabs: Array.isArray(config.autoCurateTabs)
        ? config.autoCurateTabs.filter((t) => VALID_CURATE_TABS.has(t))
        : [...DEFAULT_CONFIG.autoCurateTabs],
      autoCurateQuality: VALID_CURATE_QUALITIES.has(config.autoCurateQuality)
        ? config.autoCurateQuality
        : DEFAULT_CONFIG.autoCurateQuality,
      autoCuratePerTabLimit: Math.max(1, Math.min(15, Number(config.autoCuratePerTabLimit) || 6)),
      autoCurateHours:
        config.autoCurateHours === 0
          ? 0
          : Math.max(0, Math.min(168, Number(config.autoCurateHours) || 24)),
    };
  }

  /**
   * 更新配置：敏感字段若未提交或为空字符串，保留原值（清空需显式传 clear* 标志）
   */
  function updateConfig(patch = {}) {
    const next = { ...config };

    if (typeof patch.lanHost === 'string' && patch.lanHost.trim()) {
      next.lanHost = patch.lanHost.trim();
    }
    if (patch.port !== undefined) {
      const p = Number(patch.port);
      if (Number.isInteger(p) && p > 0 && p < 65536) next.port = p;
    }
    if (typeof patch.jellyfinUrl === 'string' && patch.jellyfinUrl.trim()) {
      next.jellyfinUrl = patch.jellyfinUrl.trim().replace(/\/+$/, '');
    }
    if (typeof patch.indexerUrl === 'string') {
      next.indexerUrl = patch.indexerUrl.trim().replace(/\/+$/, '');
    }
    if (typeof patch.quarkCacheDirName === 'string' && patch.quarkCacheDirName.trim()) {
      const dirName = patch.quarkCacheDirName.trim().replace(/[\\/]/g, '');
      if (dirName && dirName !== next.quarkCacheDirName) {
        next.quarkCacheDirName = dirName;
        next.quarkCacheDirFid = ''; // 目录名变更后清空旧 fid 以便重建
      }
    }
    if (typeof patch.baiduCacheDirPath === 'string' && patch.baiduCacheDirPath.trim()) {
      let dirPath = patch.baiduCacheDirPath.trim();
      if (!dirPath.startsWith('/')) dirPath = `/${dirPath}`;
      next.baiduCacheDirPath = dirPath.replace(/\/+$/, '') || '/_TV缓存';
    }

    // 敏感凭证：显式 clear 才清空；空字符串表示用户未修改，保留原值
    if (patch.clearJellyfinApiKey === true) {
      next.jellyfinApiKey = '';
    } else if (typeof patch.jellyfinApiKey === 'string' && patch.jellyfinApiKey.trim()) {
      next.jellyfinApiKey = patch.jellyfinApiKey.trim();
    }

    if (patch.clearQuarkCookie === true) {
      next.quarkCookie = '';
      next.quarkCacheDirFid = '';
    } else if (typeof patch.quarkCookie === 'string' && patch.quarkCookie.trim()) {
      const cleaned = patch.quarkCookie.trim().replace(/^cookie:\s*/i, '');
      if (cleaned !== next.quarkCookie) {
        next.quarkCookie = cleaned;
        next.quarkCacheDirFid = ''; // 更换账号后重新定位缓存目录
      }
    }

    if (patch.clearBaiduCookie === true) {
      next.baiduCookie = '';
    } else if (typeof patch.baiduCookie === 'string' && patch.baiduCookie.trim()) {
      next.baiduCookie = patch.baiduCookie.trim().replace(/^cookie:\s*/i, '');
    }

    if (patch.quarkCacheDirFid !== undefined && typeof patch.quarkCacheDirFid === 'string') {
      next.quarkCacheDirFid = patch.quarkCacheDirFid.trim();
    }

    if (patch.cacheMaxFiles !== undefined) {
      const n = Number(patch.cacheMaxFiles);
      if (Number.isFinite(n)) next.cacheMaxFiles = Math.max(1, Math.min(200, Math.round(n)));
    }
    if (patch.cacheMaxGB !== undefined) {
      const g = Number(patch.cacheMaxGB);
      if (Number.isFinite(g)) next.cacheMaxGB = Math.max(5, Math.min(2000, Math.round(g)));
    }
    if (typeof patch.autoCleanEnabled === 'boolean') {
      next.autoCleanEnabled = patch.autoCleanEnabled;
    }
    if (patch.autoSyncHours !== undefined) {
      const h = Number(patch.autoSyncHours);
      if (Number.isFinite(h)) next.autoSyncHours = Math.max(0, Math.min(168, Math.round(h)));
    }
    if (typeof patch.autoCurateEnabled === 'boolean') {
      next.autoCurateEnabled = patch.autoCurateEnabled;
    }
    if (Array.isArray(patch.autoCurateTabs)) {
      const filtered = [...new Set(patch.autoCurateTabs.filter((t) => VALID_CURATE_TABS.has(t)))];
      next.autoCurateTabs = filtered.length ? filtered : [...DEFAULT_CONFIG.autoCurateTabs];
    }
    if (typeof patch.autoCurateQuality === 'string' && VALID_CURATE_QUALITIES.has(patch.autoCurateQuality)) {
      next.autoCurateQuality = patch.autoCurateQuality;
    }
    if (patch.autoCuratePerTabLimit !== undefined) {
      const lim = Number(patch.autoCuratePerTabLimit);
      if (Number.isFinite(lim)) next.autoCuratePerTabLimit = Math.max(1, Math.min(15, Math.round(lim)));
    }
    if (patch.autoCurateHours !== undefined) {
      const ch = Number(patch.autoCurateHours);
      if (Number.isFinite(ch)) next.autoCurateHours = Math.max(0, Math.min(168, Math.round(ch)));
    }

    config = next;
    saveConfig();
    return getPublicConfig();
  }

  function getDb() {
    return db;
  }

  function appendLog(level, message) {
    const entry = {
      time: new Date().toISOString(),
      level: level || 'info',
      message: String(message || ''),
    };
    db.logs.unshift(entry);
    if (db.logs.length > MAX_LOG_ENTRIES) {
      db.logs = db.logs.slice(0, MAX_LOG_ENTRIES);
    }
    saveDb();
    return entry;
  }

  // 若首次运行且文件尚不存在，立即落盘初始结构
  if (!fs.existsSync(configPath)) saveConfig();
  if (!fs.existsSync(dbPath)) saveDb();

  return {
    dataDir: resolvedDir,
    configPath,
    dbPath,
    getConfig,
    getPublicConfig,
    updateConfig,
    getDb,
    saveConfig,
    saveDb,
    appendLog,
  };
}

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W';
