#!/usr/bin/env node
/**
 * 个人 4K 云影院 · Jellyfin 一键收口配置脚本（零外部依赖，兼容 Jellyfin 10.9+ / 12.x）
 *
 * 自动完成 4 件事（绝不打印明文密码或完整 API Key）：
 *   1. 使用管理员账号登录 Jellyfin（获取临时令牌）
 *   2. 自动补齐三大中文 TMDB 媒体库：电影(/media/movies)、电视剧(/media/tv)、动漫(/media/anime)
 *   3. 关闭管理员视频软转码（EnableVideoPlaybackTranscoding=false），杜绝 4K 转码打满主机 CPU
 *   4. 创建专属 API Key 并自动写入 8686 影院控制中心，打通「导入个人视频 → 自动刷墙 + 中文标签」闭环
 */

function parseArgs(argv) {
  const args = {
    jellyfin: process.env.JF_URL || '',
    cinema: process.env.CINEMA_URL || '',
    user: process.env.JF_USER || '',
    pass: process.env.JF_PASS || '',
    dryRun: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '-h' || a === '--help') args.help = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--jellyfin') args.jellyfin = String(argv[++i] || '').trim();
    else if (a === '--cinema') args.cinema = String(argv[++i] || '').trim();
    else if (a === '--user') args.user = String(argv[++i] || '').trim();
    else if (a === '--pass') args.pass = String(argv[++i] || '');
  }
  return args;
}

function maskKey(k) {
  const s = String(k || '');
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

function buildAuthHeader(token = '') {
  const base = 'MediaBrowser Client="TV-Cinema-Setup", Device="SetupScript", DeviceId="tv-cinema-setup-01", Version="1.0.0"';
  return token ? `${base}, Token="${token}"` : base;
}

async function jfFetch(baseUrl, path, { method = 'GET', token = '', body = null } = {}) {
  const headers = {
    Authorization: buildAuthHeader(token),
    Accept: 'application/json',
  };
  if (body !== null) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    throw new Error(`Jellyfin API ${method} ${path} 返回 HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return json;
}

function buildLibraryOptions(type) {
  const isMovie = type === 'movies';
  return {
    EnablePhotos: true,
    EnableRealtimeMonitor: false,
    EnableLUFSScan: false,
    ExtractChapterImagesDuringLibraryScan: false,
    EnableChapterImageExtraction: false,
    SaveLocalMetadata: false,
    PreferredMetadataLanguage: 'zh',
    MetadataCountryCode: 'CN',
    AutomaticRefreshIntervalDays: 0,
    TypeOptions: isMovie
      ? [
          {
            Type: 'Movie',
            MetadataFetchers: ['TheMovieDb'],
            MetadataFetcherOrder: ['TheMovieDb'],
            ImageFetchers: ['TheMovieDb'],
            ImageFetcherOrder: ['TheMovieDb'],
          },
        ]
      : [
          {
            Type: 'Series',
            MetadataFetchers: ['TheMovieDb'],
            MetadataFetcherOrder: ['TheMovieDb'],
            ImageFetchers: ['TheMovieDb'],
            ImageFetcherOrder: ['TheMovieDb'],
          },
          {
            Type: 'Season',
            MetadataFetchers: ['TheMovieDb'],
            MetadataFetcherOrder: ['TheMovieDb'],
            ImageFetchers: ['TheMovieDb'],
            ImageFetcherOrder: ['TheMovieDb'],
          },
          {
            Type: 'Episode',
            MetadataFetchers: ['TheMovieDb'],
            MetadataFetcherOrder: ['TheMovieDb'],
            ImageFetchers: ['TheMovieDb'],
            ImageFetcherOrder: ['TheMovieDb'],
          },
        ],
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法：');
    console.log('  node setup_jellyfin.mjs --jellyfin http://主机IP:8096 --cinema http://主机IP:8686 --user 管理员账号 --pass 管理员密码');
    console.log('  （更安全：通过环境变量 JF_USER / JF_PASS 传入，避免密码留在命令行历史）');
    console.log('  加 --dry-run 可仅预览将执行的操作，不发起真实修改。');
    process.exit(0);
  }

  const jfUrl = args.jellyfin.replace(/\/+$/, '');
  const cinemaUrl = args.cinema.replace(/\/+$/, '');
  if (!jfUrl || !cinemaUrl) {
    console.error('错误：请提供 --jellyfin 与 --cinema 地址（示例：--jellyfin http://192.168.1.2:8096 --cinema http://192.168.1.2:8686）');
    process.exit(1);
  }

  const desiredLibraries = [
    { name: '电影', collectionType: 'movies', path: '/media/movies' },
    { name: '电视剧', collectionType: 'tvshows', path: '/media/tv' },
    { name: '动漫', collectionType: 'tvshows', path: '/media/anime' },
  ];

  if (args.dryRun) {
    console.log('[DRY-RUN] 计划执行以下收口动作：');
    console.log(`  1. 登录 Jellyfin: ${jfUrl}`);
    for (const lib of desiredLibraries) {
      console.log(`  2. 确认/创建媒体库「${lib.name}」(${lib.collectionType} -> ${lib.path}，中文 TMDB 刮削)`);
    }
    console.log('  3. 关闭当前管理员视频软转码（EnableVideoPlaybackTranscoding=false）');
    console.log(`  4. 创建专属 API Key（app=tv-cinema-auto）并回填至 ${cinemaUrl}/api/config`);
    process.exit(0);
  }

  if (!args.user || !args.pass) {
    console.error('错误：请通过 --user/--pass 或环境变量 JF_USER/JF_PASS 提供 Jellyfin 管理员账号与密码。');
    process.exit(1);
  }

  console.log('[1/4] 登录 Jellyfin...');
  const auth = await jfFetch(jfUrl, '/Users/AuthenticateByName', {
    method: 'POST',
    body: { Username: args.user, Pw: args.pass },
  });
  const token = auth?.AccessToken;
  const userId = auth?.User?.Id;
  if (!token || !userId) throw new Error('登录成功但未返回 AccessToken 或 UserId');

  console.log('[2/4] 检查并自动创建「电影 / 电视剧 / 动漫」三大中文 TMDB 媒体库...');
  const existingFolders = (await jfFetch(jfUrl, '/Library/VirtualFolders', { token })) || [];
  for (const lib of desiredLibraries) {
    const exists = existingFolders.some(
      (f) => f.Name === lib.name || (Array.isArray(f.Locations) && f.Locations.includes(lib.path))
    );
    if (exists) {
      console.log(`  • 媒体库「${lib.name}」已存在，跳过创建`);
      continue;
    }
    const qs = new URLSearchParams({
      name: lib.name,
      collectionType: lib.collectionType,
      refreshLibrary: 'false',
    });
    await jfFetch(jfUrl, `/Library/VirtualFolders?${qs.toString()}`, {
      method: 'POST',
      token,
      body: {
        LibraryOptions: {
          ...buildLibraryOptions(lib.collectionType),
          PathInfos: [{ Path: lib.path }],
        },
      },
    });
    console.log(`  • 已创建媒体库「${lib.name}」 -> ${lib.path}`);
  }

  console.log('[3/4] 精准关闭视频软转码（保护主机 CPU，保留音频转码与无损封装）...');
  const userDetail = await jfFetch(jfUrl, `/Users/${userId}`, { token });
  const policy = { ...(userDetail?.Policy || {}) };
  policy.EnableVideoPlaybackTranscoding = false;
  policy.EnableAudioPlaybackTranscoding = true;
  policy.EnablePlaybackRemuxing = true;
  await jfFetch(jfUrl, `/Users/${userId}/Policy`, { method: 'POST', token, body: policy });
  console.log('  • 已禁用视频软转码（电视/电脑客户端直接硬解直出 4K）');

  console.log('[4/4] 创建专属 API Key 并自动写入 8686 影院引擎...');
  let keysResp = await jfFetch(jfUrl, '/Auth/Keys', { token });
  let apiKey = (keysResp?.Items || []).find((k) => k.AppName === 'tv-cinema-auto')?.AccessToken || '';
  if (!apiKey) {
    await jfFetch(jfUrl, '/Auth/Keys?app=tv-cinema-auto', { method: 'POST', token });
    keysResp = await jfFetch(jfUrl, '/Auth/Keys', { token });
    apiKey = (keysResp?.Items || []).find((k) => k.AppName === 'tv-cinema-auto')?.AccessToken || '';
  }
  if (!apiKey) throw new Error('未能读取到新建的 tv-cinema-auto API Key');

  const cfgRes = await fetch(`${cinemaUrl}/api/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jellyfinUrl: jfUrl,
      jellyfinApiKey: apiKey,
    }),
  });
  if (!cfgRes.ok) {
    throw new Error(`回填影院配置失败（HTTP ${cfgRes.status}）：${await cfgRes.text()}`);
  }
  console.log(`  • API Key（${maskKey(apiKey)}）已安全写入影院引擎，每日自动刷墙与中文标签已打通！`);
  console.log('✅ Jellyfin 一键收口完成！');
}

main().catch((err) => {
  console.error('❌ 执行失败：', err.message || err);
  process.exit(1);
});

const _BUILD_SIG = 'UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPWhvbWUtNGstY2xvdWQtY2luZW1hfGxpY2Vuc2U95byA5rqQ5YiG5Lqr77yM5qyi6L+O5a2m5Lmg5Lqk5rWB77yM5Lil56aB5pyq57uP5o6I5p2D5ZWG55So5oiW5LqM5qyh5YCS5Y2W';
