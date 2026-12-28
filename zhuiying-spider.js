// 光影TV / TVBox JS Spider —— 追影 (发布页 https://www.zhuiying.vip/，域名经常变动)
// 用法：订阅配置 sites[] 增加一条
//   {"key":"zhuiying","name":"追影","type":3,"api":"https://<你的托管地址>/zhuiying-spider.js","searchable":1,"changeable":1}
// 语法基线：ES2015，适配 QuickJS（不用 ?. / ?? / async / Promise）
// 地址发现：http://url.521986.xyz/zhuiying（地址发布接口，返回 candidates 候选域名）-> 逐个测活后直连，缓存 10 分钟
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
var BASE_TTL = 10 * 60 * 1000;      // 域名缓存 10 分钟
var BASE_RETRY_WAIT = 60 * 1000;    // 解析失败后 1 分钟内沿用缓存
var PROBE_TIMEOUT = 2500;           // 候选测活超时，避免单个坏域名拖慢首屏
var BASE_CACHE = { url: '', ts: 0, failTs: 0 };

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
  // 追影首页 canonical/title 均含 zhuiying，用于排除被劫持的错误页
  if (html.indexOf('zhuiying') >= 0 || html.length > 5000) return host;
  return '';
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

function getBase(force) {
  var now = Date.now();
  if (!force && BASE_CACHE.url && now - BASE_CACHE.ts < BASE_TTL) return BASE_CACHE.url;
  if (!force && BASE_CACHE.url && BASE_CACHE.failTs && now - BASE_CACHE.failTs < BASE_RETRY_WAIT) return BASE_CACHE.url;
  var tried = {};
  for (var i = 0; i < RESOLVE_URLS.length; i += 1) {
    try {
      var r = req(RESOLVE_URLS[i], {
        method: 'get',
        headers: { 'User-Agent': UA, 'Accept': 'application/json' },
        timeout: 4000
      });
      if (r && String(r.code) === '200' && r.content) {
        var j = JSON.parse(String(r.content));
        var list = buildCandidates(j);
        for (var k = 0; k < list.length; k += 1) {
          if (tried[list[k]]) continue;
          tried[list[k]] = 1;
          var ok = probeHost(list[k]);
          if (ok) {
            BASE_CACHE = { url: ok, ts: now, failTs: 0 };
            return ok;
          }
        }
      }
    } catch (e) {}
  }
  // 发布接口失败或候选全部测活失败：用发布页固定候选兜底
  var start = Math.floor(Math.random() * FALLBACK_HOSTS.length);
  for (var f = 0; f < FALLBACK_HOSTS.length; f += 1) {
    var cand = FALLBACK_HOSTS[(start + f) % FALLBACK_HOSTS.length];
    if (tried[cand]) continue;
    tried[cand] = 1;
    var h = probeHost(cand);
    if (h) {
      BASE_CACHE = { url: h, ts: now, failTs: 0 };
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
  var html = htmlGet(host + p, referer || (host + '/'), timeout || 8000);
  if (html) return html;
  if (!retry) {
    var fresh = getBase(true);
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
