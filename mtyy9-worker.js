// 光影TV / 麦田影院 + 追影 —— 发布页域名发现 + 应急代理 Worker
// 部署：Cloudflare Workers，自定义域名绑定 url.521986.xyz
// 接口：
//   GET  /               -> {"site":"mtyy","url":"https://www.mtyy2.cc","ts":...,"stale":false}
//   GET  /mtyy           -> 同上（mtyy9-spider.js 默认调用 http://url.521986.xyz/mtyy）
//   GET  /zhuiying       -> 追影当前可用域名；Worker 出口受限时返回全量候选 + unverified:true
//   GET  /debug/<site>   -> 发布页候选列表 + 逐个探测结果（含失败响应体片段）
//   ANY  /<site>/<原站路径> -> 应急代理转发（Spider 直连失败时的兜底通道）
//   ANY  /zyku/<原站路径> -> 神马资源 https://api.1080zyku.com 直通代理（该域名国内 DNS 污染，App 无法直连）
//   ANY  /lz/<原站路径>   -> 量子资源 https://cj.lziapi.com 直通代理（同上）
//   GET  /debug/static   -> 探测 zyku / lz 上游可达性
//
// 相比原版完善：
//   1. 先剥离 HTML 注释，避免把发布页注释掉的开关域名（mtyy1.cc / mtyy9.cc）当成候选
//   2. 存活校验不只判 <400，而是读取前 64KB 验证站点特征串，挡掉 Cloudflare 502 / 假 200
//   3. 按优先级分批并发探测（4 个一批），兼顾优先级确定性与速度，单请求 6 秒超时
//   4. TTL 从 30 分钟降到 8 分钟；探测全失败时沿用 stale 缓存（24 小时内）而不是直接 500
//   5. fallbackOnProbeFail 站点（追影）在全部探测失败且无缓存时返回全量候选供客户端自行测活
//   6. 代理转发删除 content-encoding/content-length/transfer-encoding，保留 Set-Cookie 并重写 Path，
//      3xx 重写 Location 回 Worker 路径，POST 加 duplex:'half'，上游 5xx 自动刷新域名重试一次
//   7. 新增 /zyku、/lz 固定上游直通代理，解决神马/量子采集接口域名国内 DNS 污染导致 App 无内容的问题
//      （神马上游只输出 XML rss 5.1，/debug/static 同时识别 XML 与 JSON）
//   8. /<site>/ 带尾斜杠时走代理首页而不是返回域名 JSON，避免 Spider 代理兜底拿到 JSON

const SITES = {
  mtyy: {
    name: '麦田影院',
    publishUrl: 'https://mtyy.tv/',
    domainPattern: /(?:www\.)?mtyy\d+\.(?:cc|com)/i,
    preferredText: '最快线路',
    excludeHosts: ['mtyy.tv'],
    signature: ['麦田影院', '/voddetail/'],
  },
  zhuiying: {
    name: '追影',
    publishUrl: 'https://www.zhuiying.vip/',
    domainPattern: /(?:www\.)?zhuiying\d+\.(?:cc|com)/i,
    preferredText: '', // 最快线路由发布页 JS 测速动态决定，HTML 无静态标记；按域名数字越小越优先
    excludeHosts: ['www.zhuiying.vip', 'zhuiying.vip'],
    signature: ['追影', '/vodtype/'], // 6 个候选首页前 64KB 均命中
    fallbackOnProbeFail: true,        // Worker 出口被 520 时返回全量候选，交给客户端测活
  },
};

// 固定上游直通代理（域名国内被 DNS 污染，App 直连不通，经 Worker 转发）
const STATIC_SITES = {
  zyku: { name: '神马资源', base: 'https://api.1080zyku.com' },
  lz: { name: '量子资源', base: 'https://cj.lziapi.com' },
};

const CACHE_TTL = 8 * 60 * 1000;           // 正常缓存 8 分钟
const STALE_TTL = 24 * 60 * 60 * 1000;     // 全失败时 stale 兜底上限
const PROBE_TIMEOUT = 6000;                // 单个候选探测超时
const PROBE_BATCH = 4;                     // 每批并发数
const STATIC_TIMEOUT = 25000;              // 静态代理上游超时（采集接口偶发 5~20s 慢响应）

const CACHE = new Map(); // siteKey -> { url, ts, candidates, details }

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*',
};

function cleanText(s) {
  return String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function json(data, status) {
  return new Response(JSON.stringify(data, null, 2), {
    status: status || 200,
    headers: JSON_HEADERS,
  });
}

// ---------- 从发布页提取候选域名（去重 + 按优先级排序）----------
function extractCandidates(html, site) {
  // 关键：发布页用 HTML 注释开关域名，必须先剥离注释
  const clean = html.replace(/<!--[\s\S]*?-->/g, '');
  const linkRe = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const map = new Map(); // host -> { host, url, priority, label }
  let m;

  while ((m = linkRe.exec(clean)) !== null) {
    const href = m[1].trim();
    const text = cleanText(m[2]);
    let host;
    try {
      host = new URL(href).host.toLowerCase();
    } catch {
      continue;
    }
    if (!site.domainPattern.test(host)) continue;
    if (site.excludeHosts.includes(host)) continue;

    // 优先级：最快线路 > 域名数字越小越优先 > 其他
    const isPref = site.preferredText && text.includes(site.preferredText);
    const numMatch = host.match(/(\d+)/);
    const num = numMatch ? parseInt(numMatch[1], 10) : 99;
    const priority = isPref ? 0 : num;

    if (!map.has(host) || priority < map.get(host).priority) {
      map.set(host, { host, url: `https://${host}`, priority, label: text });
    }
  }

  // 兜底：扫描整页文本，兼容 data-href / JS 跳转等非标准链接（跟随各站点自己的域名规则）
  const hostRe = new RegExp(site.domainPattern.source, 'gi');
  const seen = new Set(map.keys());
  while ((m = hostRe.exec(clean)) !== null) {
    const host = m[0].toLowerCase();
    if (site.excludeHosts.includes(host) || seen.has(host)) continue;
    seen.add(host);
    const numMatch = host.match(/(\d+)/);
    const num = numMatch ? parseInt(numMatch[1], 10) : 99;
    map.set(host, { host, url: `https://${host}`, priority: num + 0.5, label: '' });
  }

  return [...map.values()].sort((a, b) => a.priority - b.priority);
}

// ---------- 读取响应前 64KB 做内容校验 ----------
async function readHead(res, maxBytes) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (bytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      bytes += value.byteLength;
    }
    const buf = new Uint8Array(bytes);
    let off = 0;
    for (const c of chunks) {
      buf.set(c, off);
      off += c.byteLength;
    }
    return new TextDecoder('utf-8').decode(buf);
  } finally {
    try { await reader.cancel(); } catch {}
  }
}

async function probeAlive(base, site) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT);
  try {
    const res = await fetch(base + '/', {
      method: 'GET',
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      cf: { cacheTtl: 0, cacheEverything: false },
      redirect: 'follow',
      signal: ctrl.signal,
    });
    if (res.status < 200 || res.status >= 400) {
      let body = '';
      try { body = (await res.text()).replace(/\s+/g, ' ').slice(0, 160); } catch {}
      return { ok: false, reason: 'HTTP ' + res.status + (body ? ' | ' + body : '') };
    }
    // 关键：只判状态码会把 Cloudflare 502 / 网关错误页误判为可用
    const head = await readHead(res, 65536);
    for (const sig of site.signature) {
      if (!head.includes(sig)) return { ok: false, reason: '内容校验失败(缺 ' + sig + ')' };
    }
    return { ok: true, status: res.status };
  } catch (e) {
    return { ok: false, reason: e && e.name === 'AbortError' ? '超时' : (e && e.message) || '未知错误' };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- 按优先级分批并发探测，返回第一个内容合格的域名 ----------
async function pickAlive(candidates, site) {
  const details = [];
  for (let i = 0; i < candidates.length; i += PROBE_BATCH) {
    const group = candidates.slice(i, i + PROBE_BATCH);
    const results = await Promise.all(
      group.map(async (c) => ({ c, r: await probeAlive(c.url, site) }))
    );
    for (const item of results) {
      details.push({
        url: item.c.url,
        label: item.c.label || '',
        priority: item.c.priority,
        ok: item.r.ok,
        reason: item.r.reason || '',
      });
    }
    // 同一批内按优先级顺序取第一个成功的
    const winner = results.find((item) => item.r.ok);
    if (winner) return { winner: winner.c.url, details };
  }
  return { winner: '', details };
}

// ---------- 获取最新可用域名（stale / 全量候选兜底）----------
async function getLatest(siteKey, force) {
  const site = SITES[siteKey];
  if (!site) throw new Error('未知站点: ' + siteKey);

  const cached = CACHE.get(siteKey);
  const now = Date.now();
  if (!force && cached && now - cached.ts < CACHE_TTL) {
    return { site: siteKey, url: cached.url, ts: cached.ts, stale: false, candidates: cached.candidates || [] };
  }

  let html = '';
  try {
    const res = await fetch(site.publishUrl, {
      headers: { 'User-Agent': UA, 'Accept': 'text/html', 'Accept-Language': 'zh-CN,zh;q=0.9' },
      cf: { cacheTtl: 0, cacheEverything: false },
      redirect: 'follow',
    });
    if (!res.ok) throw new Error('发布页请求失败: ' + res.status);
    html = await res.text();
  } catch (e) {
    if (cached && now - cached.ts < STALE_TTL) {
      return { site: siteKey, url: cached.url, ts: cached.ts, stale: true, reason: '发布页请求失败: ' + e.message };
    }
    throw e;
  }

  const candidates = extractCandidates(html, site);
  console.log(`[${siteKey}] 候选(${candidates.length}):`, candidates.map((c) => c.url).join(', '));

  if (!candidates.length) {
    if (cached && now - cached.ts < STALE_TTL) {
      return { site: siteKey, url: cached.url, ts: cached.ts, stale: true, reason: '发布页无候选' };
    }
    throw new Error('发布页没有可用的候选域名');
  }

  const allUrls = candidates.map((c) => c.url);
  const { winner, details } = await pickAlive(candidates, site);
  console.log(`[${siteKey}] 选中: ${winner || '无'}`);

  if (winner) {
    CACHE.set(siteKey, {
      url: winner,
      ts: now,
      candidates: allUrls,
      details,
    });
    return { site: siteKey, url: winner, ts: now, stale: false, candidates: allUrls };
  }

  // 全失败：24 小时内的旧缓存优先
  if (cached && now - cached.ts < STALE_TTL) {
    return {
      site: siteKey,
      url: cached.url,
      ts: cached.ts,
      stale: true,
      reason: '全部候选探测失败',
      candidates: cached.candidates || allUrls,
      details,
    };
  }

  // 无缓存 + 配置了降级：返回全量候选，由客户端自行测活
  if (site.fallbackOnProbeFail) {
    return {
      site: siteKey,
      url: allUrls[0],       // 兼容只读 url 的旧 Spider
      urls: allUrls,         // 全量候选（按优先级排序）
      ts: now,
      stale: true,
      unverified: true,      // 标明 Worker 未能验活
      reason: '全部候选探测失败(Worker 出口受限)，返回全量候选供客户端自行测活',
      publishUrl: site.publishUrl,
      candidates: allUrls,
      details,
    };
  }
  throw new Error('所有候选域名均不可用');
}

// ---------- 应急代理转发 ----------
async function doProxy(request, siteKey, forceRefresh) {
  const info = await getLatest(siteKey, forceRefresh);
  const reqUrl = new URL(request.url);
  // 修正路径切片：只剥掉开头的 /<siteKey>，避免正则未转义导致误替换
  const restPath = reqUrl.pathname.slice(siteKey.length + 1) || '/';
  const target = new URL(restPath + reqUrl.search, info.url + '/');

  const headers = new Headers(request.headers);
  for (const h of [
    'host', 'cf-connecting-ip', 'cf-ray',
    'content-encoding', 'content-length', 'transfer-encoding',
  ]) {
    headers.delete(h);
  }

  // 客户端若带了旧域名 Referer / Origin，改写为当前目标域名，防防盗链拦截
  const ref = headers.get('referer');
  let needFix = !ref;
  if (ref) {
    try { needFix = new URL(ref).host !== target.host; } catch { needFix = true; }
  }
  if (needFix) headers.set('referer', target.origin + '/');

  const origin = headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== target.host) headers.set('origin', target.origin);
    } catch {
      headers.set('origin', target.origin);
    }
  }

  const init = { method: request.method, headers, redirect: 'manual' };
  if (!['GET', 'HEAD'].includes(request.method) && request.body) {
    init.body = request.body;
    init.duplex = 'half'; // Cloudflare Workers POST 转发必需
  }

  let resp = await fetch(target.toString(), init);

  // 上游 5xx 或 403：强制刷新域名再重试一次
  if ((resp.status >= 500 || resp.status === 403) && !forceRefresh) {
    try { await resp.body?.cancel(); } catch {}
    return doProxy(request, siteKey, true);
  }

  // 3xx 重定向：把 Location 改写回 Worker 路径，避免客户端直连失效域名
  if (resp.status >= 300 && resp.status < 400) {
    const loc = resp.headers.get('location');
    if (loc) {
      const absLoc = new URL(loc, target);
      const h = new Headers(resp.headers);
      h.set('Location', '/' + siteKey + absLoc.pathname + absLoc.search);
      h.set('Cache-Control', 'no-store');
      return new Response(null, { status: resp.status, headers: h });
    }
  }

  const rh = new Headers(resp.headers);
  for (const h of ['content-encoding', 'content-length', 'transfer-encoding', 'access-control-allow-origin']) {
    rh.delete(h);
  }
  rh.set('Cache-Control', 'no-store');
  rh.set('Access-Control-Allow-Origin', '*');
  rh.set('X-Resolved-Host', target.host);
  rh.set('X-Mtyy-Resolved-Host', target.host); // 兼容原版 Spider

  // Set-Cookie 逐条保留，Path 改到 /<siteKey>/ 下
  const cookies = typeof resp.headers.getSetCookie === 'function'
    ? resp.headers.getSetCookie()
    : (resp.headers.get('set-cookie') ? [resp.headers.get('set-cookie')] : []);
  if (cookies.length) {
    rh.delete('set-cookie');
    for (const c of cookies) {
      rh.append('Set-Cookie', c.replace(/Path=[^;]*/i, `Path=/${siteKey}/`));
    }
  }

  return new Response(resp.body, { status: resp.status, headers: rh });
}

// ---------- 固定上游直通代理（神马 / 量子 采集接口）----------
async function proxyStatic(request, siteKey) {
  const site = STATIC_SITES[siteKey];
  const reqUrl = new URL(request.url);
  const restPath = reqUrl.pathname.slice(siteKey.length + 1) || '/';
  const target = new URL(restPath + reqUrl.search, site.base + '/');

  // 不透传客户端 Referer / Origin / Cookie，避免上游按来源域名拦截
  const headers = new Headers();
  headers.set('User-Agent', request.headers.get('user-agent') || UA);
  headers.set('Accept', 'application/json,text/xml,application/xml,text/plain,*/*;q=0.8');
  headers.set('Accept-Language', 'zh-CN,zh;q=0.9');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), STATIC_TIMEOUT);
  const init = {
    method: request.method,
    headers,
    redirect: 'follow',
    cf: { cacheTtl: 0, cacheEverything: false },
    signal: ctrl.signal,
  };
  if (!['GET', 'HEAD'].includes(request.method) && request.body) {
    init.body = request.body;
    init.duplex = 'half';
  }

  let resp;
  try {
    resp = await fetch(target.toString(), init);
  } catch (e) {
    throw new Error('上游请求失败: ' + (e && e.name === 'AbortError' ? '超时' : (e && e.message) || '未知错误'));
  } finally {
    clearTimeout(timer);
  }

  const rh = new Headers(resp.headers);
  for (const h of ['content-encoding', 'content-length', 'transfer-encoding', 'access-control-allow-origin', 'set-cookie']) {
    rh.delete(h);
  }
  rh.set('Cache-Control', 'no-store');
  rh.set('Access-Control-Allow-Origin', '*');
  rh.set('X-Proxy-Upstream', target.host);
  return new Response(resp.body, { status: resp.status, headers: rh });
}

async function probeStatic(siteKey) {
  const site = STATIC_SITES[siteKey];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(site.base + '/api.php/provide/vod/?ac=list&pg=1', {
      headers: { 'User-Agent': UA, 'Accept': 'application/json,text/plain,*/*' },
      cf: { cacheTtl: 0, cacheEverything: false },
      signal: ctrl.signal,
    });
    const text = await res.text();
    // 神马接口只输出 XML（rss 5.1），量子输出 JSON，两种都算有效数据
    let ok = false;
    let format = 'unknown';
    try {
      const j = JSON.parse(text);
      ok = !!(j && (j.code === 1 || (j.list && j.list.length)));
      format = 'json';
    } catch {
      ok = /<rss[\s>]/i.test(text) && /<list\s/i.test(text);
      format = ok ? 'xml' : 'unknown';
    }
    return { ok: res.ok && ok, status: res.status, size: text.length, format, head: text.slice(0, 120) };
  } catch (e) {
    return { ok: false, error: e && e.name === 'AbortError' ? '超时' : (e && e.message) || '未知错误' };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- 入口 ----------
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);
    const siteKey = parts[0];

    // /debug/static：探测固定上游是否可达
    if (siteKey === 'debug' && parts[1] === 'static') {
      const out = {};
      for (const key of Object.keys(STATIC_SITES)) out[key] = await probeStatic(key);
      return json(out);
    }

    // /debug/<siteKey>：查看候选与逐个探测结果
    if (siteKey === 'debug') {
      const key = parts[1] || 'mtyy';
      const site = SITES[key];
      if (!site) return json({ error: '未知站点: ' + key }, 404);
      try {
        const res = await fetch(site.publishUrl, {
          headers: { 'User-Agent': UA },
          cf: { cacheTtl: 0 },
        });
        if (!res.ok) return json({ error: '发布页请求失败: ' + res.status }, 502);
        const html = await res.text();
        const candidates = extractCandidates(html, site);
        const { winner, details } = await pickAlive(candidates, site);
        return json({
          publishUrl: site.publishUrl,
          selected: winner,
          candidates: candidates.map((c) => c.url),
          details,
        });
      } catch (e) {
        return json({ error: e.message }, 500);
      }
    }

    // /zyku/... 或 /lz/...：固定上游直通代理（神马 / 量子采集接口）
    if (siteKey && STATIC_SITES[siteKey]) {
      try {
        return await proxyStatic(request, siteKey);
      } catch (e) {
        return json({ site: siteKey, error: e.message }, 502);
      }
    }

    // 根路径 / 或 /<siteKey>（无尾斜杠）：只返回当前选中域名，不做代理
    // /<siteKey>/ 带尾斜杠时走代理首页，避免 Spider 代理兜底拿到 JSON
    const hasTrailingSlash = url.pathname.charAt(url.pathname.length - 1) === '/';
    if (!siteKey || !SITES[siteKey] || (parts.length === 1 && !hasTrailingSlash)) {
      const key = siteKey && SITES[siteKey] ? siteKey : 'mtyy';
      try {
        return json(await getLatest(key, false));
      } catch (e) {
        return json({ site: key, error: e.message }, 500);
      }
    }

    // /<siteKey>/<原站路径>：应急代理
    try {
      return await doProxy(request, siteKey, false);
    } catch (e) {
      return json({ site: siteKey, error: e.message }, 502);
    }
  },
};
