// 光影TV / TVBox JS Spider —— 追影 (发布页 https://www.zhuiying.vip/，域名经常变动)
// 用法：订阅配置 sites[] 增加一条
//   {"key":"zhuiying","name":"追影","type":3,"api":"https://<你的托管地址>/zhuiying-spider.js","searchable":1,"changeable":1}
// 语法基线：ES2015，适配 QuickJS（不用 ?. / ?? / async / Promise）
// 地址发现：优先复用 local 持久化的上次可用域名（冷启动直接请求，不等待 Worker）；
//           无缓存/缓存失效时先探测固定候选，再走 http://url.521986.xyz/zhuiying 候选列表测活，缓存 30 分钟
// 性能要点：测活拿到的首页 HTML 直接复用给 home()/homeVod()；首页 HTML 30 秒内短缓存；解析耗时 <5ms
// 数据链路：/ -> /vodtype/{tid}.html 列表 -> /video/{id}.html 详情（source-tabs + ep-list-N 剧集）
//           -> /play/{id}-{sid}-{nid}.html 播放页（能取到直链则 parse:0，否则 parse:1 交 App 解析/嗅探）
// 已知限制：站方对播放页有反爬（首访 403 + JS 跳转），非浏览器环境常拿不到播放页 HTML，此时返回 parse:1；
//           部分时段站点 502 频繁属站方波动，脚本会换候选域名重试。

var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var PUBLISH_REFERER = 'https://www.zhuiying.vip/';

var RESOLVE_URLS = [
  'http://url.521986.xyz/zhuiying',
  'https://url.521986.xyz/zhuiying'
];
var FALLBACK_HOSTS = [
  'https://www.zhuiying1.com',
  'https://www.zhuiying2.com',
  'https://www.zhuiying3.com',
  'https://www.zhuiying1.cc',
  'https://www.zhuiying2.cc',
  'https://www.zhuiying3.cc'
];
var BASE_TTL = 30 * 60 * 1000;      // 域名缓存 30 分钟（命中缓存直接请求，失败会自动刷新）
var BASE_RETRY_WAIT = 60 * 1000;    // 解析失败后 1 分钟内沿用缓存
var PROBE_TIMEOUT = 2500;           // 候选测活超时，避免单个坏域名拖慢首屏
var RESOLVE_TIMEOUT = 2200;         // 地址发布接口超时：Worker 正常 1~1.7s，超时直接走本地兜底
var PAGE_TTL = 30 * 1000;           // 首页 HTML 短缓存：测活与 home/homeVod 共用，避免重复下载
var BASE_CACHE = { url: '', ts: 0, failTs: 0, cands: [] };
var PAGE_CACHE = { key: '', html: '', ts: 0 };
var LOCAL_LOADED = false;

var DEFAULT_CATEGORIES = [
  { type_id: 'dianying', type_name: '电影' },
  { type_id: 'dianshiju', type_name: '电视剧' },
  { type_id: 'dongman', type_name: '动漫' },
  { type_id: 'zongyi', type_name: '综艺' },
  { type_id: 'duanju', type_name: '短剧' },
  { type_id: 'aiju', type_name: '爱剧' }
];

// ---------- 网络 ----------
function htmlGet(url, referer, timeout) {
  try {
    var r = req(url, {
      method: 'get',
      headers: {
        'User-Agent': UA,
        'Referer': referer || PUBLISH_REFERER,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: timeout || 8000
    });
    if (r && String(r.code) === '200' && r.content) return String(r.content);
  } catch (e) {}
  return '';
}

// ---------- 域名发现 ----------
function probeHost(u) {
  var host = String(u || '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^\/]+/i.test(host)) return '';
  var html = htmlGet(host + '/', PUBLISH_REFERER, PROBE_TIMEOUT);
  if (!html) return '';
  // 校验真实追影首页（发布页只有 zhuiying 字样，没有 vodtype/video 路径）：挡掉假 200、劫持页和发布页
  var ok = html.indexOf('/vodtype/') >= 0 && html.indexOf('/video/') >= 0;
  if (!ok) return '';
  // 测活拿到的就是首页 HTML，直接给 home()/homeVod() 复用，省掉一次整页下载
  PAGE_CACHE = { key: host + '/', html: html, ts: Date.now() };
  return host;
}

function buildCandidates(j) {
  var list = [];
  function push(u) {
    var s = String(u || '').replace(/\/+$/, '');
    if (/^https?:\/\/[^\/]+/i.test(s) && list.indexOf(s) < 0 && list.length < 8) list.push(s);
  }
  if (j) {
    push(j.url);
    var arr = j.candidates || j.urls || [];
    for (var i = 0; i < arr.length; i += 1) push(arr[i]);
  }
  return list;
}

// 域名结果持久化到 App 的 local（SharedPreferences）：冷启动无需再等 Worker 解析
function loadLocal() {
  if (LOCAL_LOADED) return;
  LOCAL_LOADED = true;
  try {
    if (typeof local !== 'undefined' && local && local.get) {
      var raw = local.get('zhuiying', 'base');
      if (raw) {
        var o = JSON.parse(String(raw));
        if (o && o.url && /^https?:\/\/[^\/]+/i.test(String(o.url))) {
          BASE_CACHE.url = String(o.url).replace(/\/+$/, '');
          BASE_CACHE.ts = Number(o.ts) || 0;
          if (o.cands && o.cands.length) BASE_CACHE.cands = o.cands;
        }
      }
    }
  } catch (e) {}
}

function saveBase(host, now) {
  BASE_CACHE.url = host;
  BASE_CACHE.ts = now || Date.now();
  BASE_CACHE.failTs = 0;
  try {
    if (typeof local !== 'undefined' && local && local.set) {
      local.set('zhuiying', 'base', JSON.stringify({
        url: BASE_CACHE.url,
        ts: BASE_CACHE.ts,
        cands: BASE_CACHE.cands || []
      }));
    }
  } catch (e) {}
}

function getBase(force, skipHost) {
  loadLocal();
  var now = Date.now();
  if (!force && BASE_CACHE.url && now - BASE_CACHE.ts < BASE_TTL) return BASE_CACHE.url;
  if (!force && BASE_CACHE.url && BASE_CACHE.failTs && now - BASE_CACHE.failTs < BASE_RETRY_WAIT) return BASE_CACHE.url;
  var tried = {};
  if (skipHost) tried[String(skipHost).replace(/\/+$/, '')] = 1;

  // 0) 首次启动且无本地缓存：先快速试主候选，通了就不用等 Worker 解析
  if (!force && !BASE_CACHE.url && !tried[FALLBACK_HOSTS[0]]) {
    tried[FALLBACK_HOSTS[0]] = 1;
    if (probeHost(FALLBACK_HOSTS[0])) {
      saveBase(FALLBACK_HOSTS[0], now);
      return FALLBACK_HOSTS[0];
    }
  }

  // 1) 非强制刷新（缓存过期/首次冷启动有旧缓存）：先探测上次可用域名和候选，通常 0.2~0.5s 直接出结果，不等 Worker
  if (!force) {
    var pre = [];
    if (BASE_CACHE.url) pre.push(BASE_CACHE.url);
    for (var c = 0; c < BASE_CACHE.cands.length; c += 1) pre.push(BASE_CACHE.cands[c]);
    for (var a = 0; a < pre.length; a += 1) {
      var h0 = String(pre[a] || '').replace(/\/+$/, '');
      if (!h0 || tried[h0]) continue;
      tried[h0] = 1;
      if (probeHost(h0)) {
        saveBase(h0, now);
        return h0;
      }
    }
  }

  // 2) 缓存候选都不可用：向地址发布接口要新候选（仅 force 或本地全部失败时才走这里）
  for (var i = 0; i < RESOLVE_URLS.length; i += 1) {
    try {
      var r = req(RESOLVE_URLS[i], {
        method: 'get',
        headers: { 'User-Agent': UA, 'Accept': 'application/json' },
        timeout: RESOLVE_TIMEOUT
      });
      if (r && String(r.code) === '200' && r.content) {
        var j = JSON.parse(String(r.content));
        var list = buildCandidates(j);
        // 记住候选域名，下次冷启动/换线时可直接本地探测
        var merged = [];
        for (var q = 0; q < list.length; q += 1) if (merged.indexOf(list[q]) < 0) merged.push(list[q]);
        for (var q2 = 0; q2 < BASE_CACHE.cands.length; q2 += 1) {
          var old = String(BASE_CACHE.cands[q2] || '').replace(/\/+$/, '');
          if (old && merged.indexOf(old) < 0 && merged.length < 8) merged.push(old);
        }
        if (merged.length) BASE_CACHE.cands = merged;
        for (var k = 0; k < list.length; k += 1) {
          if (tried[list[k]]) continue;
          tried[list[k]] = 1;
          if (probeHost(list[k])) {
            saveBase(list[k], now);
            return list[k];
          }
        }
      }
    } catch (e) {}
  }

  // 3) 发布接口失败或候选全部测活失败：用固定候选兜底
  var start = Math.floor(Math.random() * FALLBACK_HOSTS.length);
  for (var f = 0; f < FALLBACK_HOSTS.length; f += 1) {
    var cand = FALLBACK_HOSTS[(start + f) % FALLBACK_HOSTS.length];
    if (tried[cand]) continue;
    tried[cand] = 1;
    var h = probeHost(cand);
    if (h) {
      saveBase(h, now);
      return h;
    }
  }
  BASE_CACHE.failTs = now;
  return BASE_CACHE.url || FALLBACK_HOSTS[0];
}

function currentHost() {
  return BASE_CACHE.url || FALLBACK_HOSTS[0];
}

function get(path, referer, retry, timeout) {
  var p = String(path || '/');
  if (p.charAt(0) !== '/') p = '/' + p;
  var host = getBase(false);
  // 首页短缓存：测活复用的首页 / home 与 homeVod 连续调用只下载一次（换线重试时也直接复用新域名的测活结果）
  if (p === '/' && PAGE_CACHE.html && PAGE_CACHE.key === host + '/' && Date.now() - PAGE_CACHE.ts < PAGE_TTL) {
    return PAGE_CACHE.html;
  }
  var html = htmlGet(host + p, referer || (host + '/'), timeout || 8000);
  if (html) {
    if (p === '/') PAGE_CACHE = { key: host + '/', html: html, ts: Date.now() };
    return html;
  }
  if (!retry) {
    var fresh = getBase(true, host);
    if (fresh && fresh !== host) return get(p, referer, true, timeout);
  }
  return '';
}

// ---------- 工具 ----------
function clean(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function enc(s) {
  try { return encodeURIComponent(String(s || '')); } catch (e) { return ''; }
}

// ---------- 解析 ----------
function parseCategories(html) {
  var cats = [];
  var seen = {};
  var re = /<a\b[^>]*href="\/vodtype\/([a-z0-9]+)\.html"[^>]*>([\s\S]*?)<\/a>/gi;
  var m;
  while ((m = re.exec(html || '')) !== null) {
    if (seen[m[1]]) continue;
    var name = clean(m[2]);
    if (!name || name.length > 8) continue;
    seen[m[1]] = 1;
    cats.push({ type_id: m[1], type_name: name });
  }
  return cats.length ? cats : DEFAULT_CATEGORIES;
}

function pickImg(seg) {
  var tags = seg.match(/<img\b[^>]*>/gi) || [];
  for (var i = 0; i < tags.length; i += 1) {
    var t = tags[i];
    var m = t.match(/data-original="([^"]+)"/i) || t.match(/data-src="([^"]+)"/i) || t.match(/data-lazy-src="([^"]+)"/i) || t.match(/src="([^"]+)"/i);
    if (m && m[1] && !/^data:/i.test(m[1])) return m[1];
  }
  return '';
}

function absPic(u) {
  var s = String(u || '');
  if (/^\/\//.test(s)) return 'https:' + s;
  if (s.charAt(0) === '/') return currentHost() + s;
  return s;
}

// 通用卡片解析：首页/分类页是 a.card.js-card-item（相对链接），搜索页是独立的搜索结果模板
// （绝对链接 + 标题/简介/播放按钮），所以这里不再依赖 js-card-item，按 /video/{id}.html 链接定位条目。
// strict 模式：首页/分类页只认站点卡片 a.js-card-item（避免把侧栏排行榜 top1/top2 当卡片）；
// 搜索页是独立模板，传 loose=true 放宽为任意 /video/{id}.html 链接，并跳过 rank/top 类条目。
function parseCards(html, loose) {
  var text = String(html || '');
  var all = [];
  var re = /href="([^"]*\/video\/([A-Za-z0-9]+)\.html(?:\?[^"]*)?)"/gi;
  var m;
  while ((m = re.exec(text)) !== null) {
    var tagStart = text.lastIndexOf('<a', m.index);
    var tagEnd = text.indexOf('>', m.index);
    var tag = tagStart >= 0 && m.index - tagStart < 400 ? text.slice(tagStart, tagEnd > 0 ? tagEnd + 1 : m.index + m[0].length) : '';
    if (!loose) {
      if (tag.indexOf('js-card-item') < 0) continue;
    } else if (/class="[^"]*(?:rank|top-list|top-item)/i.test(tag)) {
      continue;
    }
    var tAttr = tag.match(/\btitle="([^"]+)"/i);
    all.push({ id: m[2], index: m.index, title: tAttr ? tAttr[1] : '' });
  }
  var list = [];
  var seen = {};
  for (var i = 0; i < all.length; i += 1) {
    var id = all[i].id;
    if (seen[id]) continue;
    var start = all[i].index;
    var end = start + 3000;
    for (var j = i + 1; j < all.length; j += 1) {
      if (all[j].id !== id) { end = all[j].index; break; }
    }
    if (end - start > 3500) end = start + 3500;
    var seg = text.slice(start, end);
    var title = '';
    var tm = seg.match(/<div[^>]*class="[^"]*card-title[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    if (tm) title = clean(tm[1]);
    if (!title && all[i].title) title = clean(all[i].title);
    if (!title) {
      tm = seg.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i);
      if (tm) title = clean(tm[1]);
    }
    if (!title) {
      tm = seg.match(/<img[^>]+alt="([^"]+)"/i);
      if (tm) title = clean(tm[1]);
    }
    if (!title) title = id;
    // 搜索页侧栏排行榜条目（名字是 top1/top2…）不算搜索结果：跳过且不占用 seen，让同 ID 的真实卡片冒出来
    if (loose) {
      var head = seg.slice(0, 800);
      if (/^top\s*\d{1,4}$/i.test(title)) continue;
      if (/alt="Top\s*\d+"/i.test(head)) continue;
      if (/class="[^"]*(?:rank-num|rank-num-box|ranking|side-rank|hot-rank|top-item|rank-item|top-list)/i.test(head)) continue;
    }
    seen[id] = 1;
    var statusM = seg.match(/<span[^>]*class="[^"]*card-status[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    if (!statusM) statusM = seg.match(/<(?:span|div)[^>]*class="[^"]*(?:remarks|pic-text|video-note)[^"]*"[^>]*>([\s\S]*?)<\/(?:span|div)>/i);
    list.push({
      vod_id: id,
      vod_name: title,
      vod_pic: absPic(pickImg(seg)),
      vod_remarks: clean(statusM ? statusM[1] : '')
    });
  }
  return list;
}

function parseEpLists(html) {
  var text = String(html || '');
  var tabs = [];
  var tRe = /<div[^>]*class="[^"]*source-tab[^"]*"[^>]*data-target="(ep-list-\d+)"[^>]*>([\s\S]*?)<\/div>/gi;
  var tm;
  while ((tm = tRe.exec(text)) !== null) {
    var nm = tm[2].match(/<span[^>]*class="[^"]*tab-name[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    tabs.push({ target: tm[1], name: clean(nm ? nm[1] : '') || ('线路' + (tabs.length + 1)) });
  }
  var names = [], urls = [];
  for (var i = 0; i < tabs.length; i += 1) {
    var key = 'id="' + tabs[i].target + '"';
    var start = text.indexOf(key);
    if (start < 0) continue;
    var next = text.indexOf('id="ep-list-', start + key.length);
    var block = text.slice(start, next > start ? next : start + 30000);
    var eps = [];
    var eRe = /<a\b[^>]*href="(\/play\/[A-Za-z0-9-]+\.html)"[^>]*>([\s\S]*?)<\/a>/gi;
    var em;
    while ((em = eRe.exec(block)) !== null) {
      var epName = clean(em[2]);
      var dn = em[0].match(/data-name="([^"]*)"/i);
      if (dn && clean(dn[1])) epName = clean(dn[1]);
      if (!epName) epName = String(eps.length + 1);
      eps.push(epName + '$' + em[1]);
    }
    if (!eps.length) continue;
    names.push(tabs[i].name);
    urls.push(eps.join('#'));
  }
  return { names: names, urls: urls };
}

function extractPlayUrl(html) {
  var text = String(html || '');
  var keys = ['player_data', 'player_aaaa'];
  for (var i = 0; i < keys.length; i += 1) {
    var idx = text.indexOf('var ' + keys[i]);
    if (idx < 0) continue;
    var eq = text.indexOf('=', idx);
    if (eq < 0) continue;
    var end = text.indexOf('</script>', eq);
    var raw = text.slice(eq + 1, end > eq ? end : eq + 4000).trim().replace(/;\s*$/, '');
    try {
      var j = JSON.parse(raw);
      if (j && j.url) return String(j.url);
    } catch (e) {}
  }
  var m = text.match(/https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*/i);
  if (m) return m[0];
  m = text.match(/"url"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
  if (m) return String(m[1]).replace(/\\\//g, '/');
  m = text.match(/["']url["']\s*:\s*["']([^"']+)["']/i);
  if (m) return m[1];
  return '';
}

// ---------- Spider 方法 ----------
function home(filter) {
  var html = get('/');
  return JSON.stringify({
    class: parseCategories(html),
    list: parseCards(html)
  });
}

function homeVod() {
  var html = get('/');
  return JSON.stringify({ list: parseCards(html) });
}

function category(tid, pg, filter, extend) {
  var page = Number(pg) || 1;
  var html = get('/vodtype/' + String(tid || 'dianying') + '.html');
  var list = parseCards(html);
  return JSON.stringify({
    class: [],
    filters: {},
    list: list,
    page: page,
    pagecount: 1,
    total: list.length
  });
}

function detail(id) {
  var vid = String(id || '').replace(/^.*\/video\//, '').replace(/\.html.*$/, '');
  var html = get('/video/' + vid + '.html');
  var titleM = html.match(/<h1[^>]*class="[^"]*detail-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
  var yearM = html.match(/<span[^>]*class="[^"]*detail-year[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
  var posterM = html.match(/<img[^>]*class="[^"]*detail-poster[^"]*"[^>]*>/i);
  var pic = posterM ? ((posterM[0].match(/src="([^"]+)"/i) || [])[1] || '') : '';
  var descM = html.match(/<div[^>]*id="synopsisContent"[^>]*>([\s\S]*?)<\/div>/i);
  var typeName = '', area = '';
  var mRe = /<span[^>]*class="[^"]*m-val[^"]*"[^>]*>([\s\S]*?)<\/span>\s*<span[^>]*class="[^"]*m-lbl[^"]*"[^>]*>([\s\S]*?)<\/span>/gi;
  var mm;
  while ((mm = mRe.exec(html)) !== null) {
    var val = clean(mm[1]), lbl = clean(mm[2]);
    if (lbl.indexOf('类型') >= 0) typeName = val;
    else if (lbl.indexOf('地区') >= 0) area = val;
  }
  var ep = parseEpLists(html);
  var year = yearM ? clean(yearM[1]).replace(/[()（）]/g, '') : '';
  return JSON.stringify({
    list: [{
      vod_id: vid,
      vod_name: clean(titleM ? titleM[1] : '') || vid,
      vod_pic: pic,
      vod_remarks: '',
      vod_year: year,
      vod_area: area,
      vod_content: clean(descM ? descM[1] : ''),
      type_name: typeName,
      vod_play_from: ep.names.join('$$$'),
      vod_play_url: ep.urls.join('$$$')
    }]
  });
}

// 搜索页顶部有站点全站 Top1~Top10 榜单（与关键词无关），真正的结果在搜索类型 tab 之后
function searchScope(html) {
  var text = String(html || '');
  var idx = text.search(/\/vod\/search\/tid\/\d+\/wd\//);
  if (idx > 0) return text.slice(idx);
  return text;
}

function search(key, quick, pg) {
  var page = Number(pg) || 1;
  var kw = enc(key);
  var firstPath = '/vod/search/wd/' + kw + '.html';
  var path = page > 1 ? ('/vod/search/wd/' + kw + '/page/' + page + '.html') : firstPath;
  var html = get(path, '', false, 12000);
  var list = parseCards(searchScope(html), true);
  if (!list.length && path !== firstPath) {
    // 翻页路径不对或该页无结果时回到第一页，避免误报为空
    html = get(firstPath, '', false, 12000);
    list = parseCards(searchScope(html), true);
    page = 1;
  }
  var pagecount = 0;
  if (list.length) {
    pagecount = page;
    var maxp = page;
    var pr = /\/vod\/search\/wd\/[^"'\s]*?\/page\/(\d+)\.html/gi;
    var pm;
    while ((pm = pr.exec(html)) !== null) {
      var n = Number(pm[1]);
      if (n > maxp && n < 1000) maxp = n;
    }
    if (maxp > page) pagecount = maxp;
    else if (html.indexOf('下一页') >= 0) pagecount = page + 1;
  }
  return JSON.stringify({
    list: list,
    page: page,
    pagecount: pagecount,
    total: list.length
  });
}

function play(flag, id, flags) {
  var path = String(id || '').split('#')[0];
  if (path.indexOf('/play/') < 0) path = '/play/' + path;
  if (!/\.html$/i.test(path)) path += '.html';
  var host = getBase(false) || currentHost();
  if (path.indexOf('http') === 0) {
    var m0 = path.match(/^(https?:\/\/[^\/]+)/i);
    if (m0) host = m0[1];
  }
  var html = get(path);
  var url = html ? extractPlayUrl(html) : '';
  if (url) {
    if (/^\/\//.test(url)) url = 'https:' + url;
    if (url.charAt(0) === '/') url = host + url;
    return JSON.stringify({ parse: 0, url: url, header: { 'Referer': host + '/' } });
  }
  // 播放页被反爬拦截时交给 App 侧解析/嗅探
  return JSON.stringify({ parse: 1, url: host + (path.indexOf('/') === 0 ? path : '/' + path), header: { 'Referer': host + '/' } });
}

export default {
  init: function (ext) { this.ext = ext; },
  home: home,
  homeVod: homeVod,
  category: category,
  detail: detail,
  search: search,
  play: play
};
