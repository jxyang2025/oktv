// 光影TV / TVBox JS Spider —— 神马云 (https://www.1080zyku.com/)
// 用法：订阅配置 sites[] 增加一条
//   {"key":"shenma","name":"神马","type":3,"api":"https://<托管地址>/shenma-spider.js","searchable":1,"changeable":1}
// 语法基线：ES2015，适配 QuickJS（不用 ?. / ?? / async / Promise）
// 数据源：https://api.1080zyku.com/api.php/provide/vod/
//   - 该域名在国内被 DNS 污染，App 直连不通：优先走自有 Worker 代理（https://url.521986.xyz/zyku/），
//     失败再回退直连；代理失败冷却 5 分钟，避免每次请求都卡超时
//   - 该接口只输出 XML（rss 5.1）：ac=list 给列表（无封面），ac=videolist&ids= 给详情（封面 + dl/dd 线路）
//     代码同时兼容 JSON 输出，按响应首字符自动识别
//   - 封面：ac=list 不带 pic，列表/搜索拿到 id 后批量用 ac=videolist&ids= 补封面（20 条一批，
//     结果按 id 缓存；补封面失败只降级为无封面，不影响列表）
//   - 分类：XML 的 <class><ty id> 没有父级字段，按名称归并成 电影 / 剧集 / 综艺 / 动漫 / 短剧 五组 + 类型筛选
//   - 线路：1080zyk 为 m3u8 直链（排前），zykyun 为分享页，播放时从分享页提取 m3u8
//   - 过滤：屏蔽 福利 / 倫理片 / 擦边剧 等成人分类，列表/搜索/详情统一过滤

var SITE = 'shenma';
var API_PROXY = 'https://url.521986.xyz/zyku/api.php/provide/vod/';
var API_DIRECT = 'https://api.1080zyku.com/api.php/provide/vod/';
var API_BASES = [
  { url: API_PROXY, proxy: true },
  { url: API_DIRECT, proxy: false }
];
var PAGE_REFERER = 'https://www.1080zyku.com/';
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var REQ_TIMEOUT = 12000;
var PROXY_TIMEOUT = 15000;
var PROXY_FAIL_TTL = 30 * 1000;   // 代理偶发抖动：短冷却，避免一次超时丢 5 分钟
var DIRECT_FAIL_TTL = 5 * 60 * 1000;
var DIRECT_TIMEOUT = 5000;        // 直连在国内被 DNS 污染，只做快速兜底
var BASE_FAIL = {};
var MEM_TTL = 60 * 1000;
var HOME_TTL = 5 * 60 * 1000;
var CLASS_TTL = 12 * 60 * 60 * 1000;
var MEM_CACHE = {};
var CLS_CACHE = null;
var PIC_MEM = {};                 // id -> 封面地址（跨请求复用，落本地缓存）
var PIC_LOADED = false;
var PIC_BATCH = 20;               // 每次批量补封面的 id 数
var PIC_TIMEOUT = 12000;          // 补封面单独超时（不参与代理健康判定）

var CLASS_BLOCK = ['伦理', '倫理', '福利', '里番', '擦边', '情色', '三级', '写真', '女优', '成人', '禁片', '午夜'];
var TITLE_BLOCK = /里番|无码|有码|av女优|成人片|情色片|伦理片|福利视频/;

// 分类归并：接口只给平铺分类，按名称后缀归入 5 个主分类
var GROUP_DEF = [
  { key: 'movie', name: '电影' },
  { key: 'tv', name: '剧集' },
  { key: 'variety', name: '综艺' },
  { key: 'anime', name: '动漫' },
  { key: 'short', name: '短剧' }
];
var PARENT_NAMES = { '电影': 1, '连续剧': 1, '综艺': 1, '动漫': 1, '短剧大全': 1 };
var VARIETY_EXTRA = { '搞笑': 1, '音乐': 1, '影视': 1, '汽车': 1, '体育': 1, '游戏': 1, '时尚': 1, '生活': 1 };
var NAME_MAP = { '电影片': '电影', '连续剧': '剧集', '综艺片': '综艺', '动漫片': '动漫', '记录片': '纪录片' };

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

function loadLocal(key) {
  try {
    if (typeof local !== 'undefined' && local && local.get) {
      var raw = local.get(SITE, key);
      if (raw) return String(raw);
    }
  } catch (e) {}
  return '';
}

function saveLocal(key, val) {
  try {
    if (typeof local !== 'undefined' && local && local.set) local.set(SITE, key, String(val));
  } catch (e) {}
}

function httpGet(url, referer, timeout) {
  try {
    var r = req(url, {
      method: 'get',
      headers: {
        'User-Agent': UA,
        'Referer': referer || PAGE_REFERER,
        'Accept': 'application/json,text/xml,application/xml,text/plain,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: timeout || REQ_TIMEOUT
    });
    if (r && String(r.code) === '200' && r.content) return String(r.content);
  } catch (e) {}
  return '';
}

// ---------- XML 解析（rss 5.1）----------
function xmlText(raw) {
  var t = String(raw || '');
  var m = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(t);
  if (m) t = m[1];
  return clean(t);
}

function tagRaw(block, tag) {
  var re = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>', 'i');
  var m = re.exec(block);
  return m ? m[1] : '';
}

function tagVal(block, tag) {
  return xmlText(tagRaw(block, tag));
}

function attrVal(attrs, name) {
  var re = new RegExp(name + '="([^"]*)"', 'i');
  var m = re.exec(String(attrs || ''));
  return m ? m[1] : '';
}

function normalizeXml(txt) {
  var out = { items: [], classes: [], page: 1, pagecount: 1, total: 0, xml: true };
  var lm = /<list\s([^>]*)>/i.exec(txt);
  if (lm) {
    out.page = Number(attrVal(lm[1], 'page')) || 1;
    out.pagecount = Number(attrVal(lm[1], 'pagecount')) || 1;
    out.total = Number(attrVal(lm[1], 'recordcount')) || 0;
  }
  var cm = /<class>([\s\S]*?)<\/class>/i.exec(txt);
  if (cm) {
    var tyRe = /<ty\s+id="(\d+)"[^>]*>([\s\S]*?)<\/ty>/gi;
    var t;
    while ((t = tyRe.exec(cm[1])) !== null) {
      var cn = clean(t[2]);
      if (cn) out.classes.push({ id: String(t[1]), name: cn });
    }
  }
  var vRe = /<video>([\s\S]*?)<\/video>/gi;
  var m;
  while ((m = vRe.exec(txt)) !== null) {
    var b = m[1];
    var id = String(tagVal(b, 'id')).replace(/[^0-9]/g, '');
    if (!id) continue;
    var froms = [], urls = [];
    var ddRe = /<dd\s+flag="([^"]*)"[^>]*>([\s\S]*?)<\/dd>/gi;
    var dm;
    while ((dm = ddRe.exec(b)) !== null) {
      var content = String(dm[2] || '').replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '').trim();
      if (!content) continue;
      froms.push(clean(dm[1]) || ('线路' + (froms.length + 1)));
      urls.push(content);
    }
    out.items.push({
      id: id,
      type: tagVal(b, 'type'),
      name: tagVal(b, 'name') || id,
      pic: tagVal(b, 'pic'),
      note: tagVal(b, 'note'),
      year: tagVal(b, 'year'),
      area: tagVal(b, 'area'),
      lang: tagVal(b, 'lang'),
      actor: tagVal(b, 'actor'),
      director: tagVal(b, 'director'),
      desc: tagVal(b, 'des'),
      from: froms.join('$$$'),
      url: urls.join('$$$')
    });
  }
  return out;
}

// ---------- JSON 解析（兼容接口若切回 JSON 输出）----------
function normalizeJson(j) {
  var out = { items: [], classes: [], page: Number(j.page) || 1, pagecount: Number(j.pagecount) || 1, total: Number(j.total) || 0, xml: false };
  var arr = j.list || [];
  for (var i = 0; i < arr.length; i += 1) {
    var v = arr[i] || {};
    var id = String(v.vod_id || '').replace(/[^0-9]/g, '');
    if (!id) continue;
    out.items.push({
      id: id,
      type: clean(v.type_name || ''),
      name: clean(v.vod_name || '') || id,
      pic: String(v.vod_pic || ''),
      note: clean(v.vod_remarks || ''),
      year: clean(v.vod_year || ''),
      area: clean(v.vod_area || ''),
      lang: clean(v.vod_lang || ''),
      actor: clean(v.vod_actor || ''),
      director: clean(v.vod_director || ''),
      desc: clean(v.vod_content || ''),
      from: String(v.vod_play_from || ''),
      url: String(v.vod_play_url || '')
    });
  }
  var cls = j['class'] || [];
  for (i = 0; i < cls.length; i += 1) {
    var c = cls[i] || {};
    var cid = String(c.type_id || '');
    var cname = clean(c.type_name || '');
    if (cid && cname) out.classes.push({ id: cid, name: cname });
  }
  return out;
}

function isJsonText(s) {
  return String(s || '').replace(/^\uFEFF/, '').trim().charAt(0) === '{';
}

function parseAny(txt) {
  var s = String(txt || '').replace(/^\uFEFF/, '').trim();
  if (!s) return null;
  if (s.charAt(0) === '{') {
    var j = null;
    try { j = JSON.parse(s); } catch (e) {}
    if (!j) return null;
    if (!(j.list || j['class'] || String(j.code) === '1')) return null;
    return normalizeJson(j);
  }
  if (s.indexOf('<rss') >= 0 || s.indexOf('<list') >= 0) {
    var d = normalizeXml(s);
    if (!d.items.length && !d.classes.length) return null;
    return d;
  }
  return null;
}

function tryBase(b, query) {
  var txt = httpGet(b.url + '?' + query, PAGE_REFERER, b.proxy ? PROXY_TIMEOUT : DIRECT_TIMEOUT);
  if (!txt) return null;
  return parseAny(txt);
}

function fetchData(query) {
  var now = Date.now();
  for (var i = 0; i < API_BASES.length; i += 1) {
    var b = API_BASES[i];
    var ttl = b.proxy ? PROXY_FAIL_TTL : DIRECT_FAIL_TTL;
    var fts = BASE_FAIL[b.url];
    if (fts && now - fts < ttl) continue;
    var d = tryBase(b, query);
    if (!d) { BASE_FAIL[b.url] = now; continue; }
    delete BASE_FAIL[b.url];
    return d;
  }
  return null;
}

function fetchDataRetry(query) {
  var d = fetchData(query);
  if (d) return d;
  // 代理偶发超时：清掉冷却再试一次（直连基本不可用，优先恢复代理通道）
  delete BASE_FAIL[API_BASES[0].url];
  return fetchData(query);
}

// 补封面专用：失败不计入 BASE_FAIL（列表已成功说明通道正常，别因补封面慢把通道冷却掉）
function fetchDataSoft(query, timeout) {
  var now = Date.now();
  for (var i = 0; i < API_BASES.length; i += 1) {
    var b = API_BASES[i];
    var ttl = b.proxy ? PROXY_FAIL_TTL : DIRECT_FAIL_TTL;
    var fts = BASE_FAIL[b.url];
    if (fts && now - fts < ttl) continue;
    var txt = httpGet(b.url + '?' + query, PAGE_REFERER, timeout || (b.proxy ? PROXY_TIMEOUT : DIRECT_TIMEOUT));
    if (!txt) continue;
    var d = parseAny(txt);
    if (d && d.items && d.items.length) return d;
  }
  return null;
}

// ---------- 封面补齐 ----------
function loadPicCache() {
  if (PIC_LOADED) return;
  PIC_LOADED = true;
  var raw = loadLocal('pics');
  if (!raw) return;
  try {
    var o = JSON.parse(raw);
    if (o && typeof o === 'object') {
      for (var k in o) {
        if (o[k]) PIC_MEM[k] = String(o[k]);
      }
    }
  } catch (e) {}
}

function savePicCache() {
  try {
    var keys = [];
    for (var k in PIC_MEM) keys.push(k);
    if (keys.length > 600) {
      for (var i = 0; i < keys.length - 600; i += 1) delete PIC_MEM[keys[i]];
    }
    saveLocal('pics', JSON.stringify(PIC_MEM));
  } catch (e) {}
}

function fillPics(items) {
  if (!items || !items.length) return items;
  loadPicCache();
  var need = [], seen = {};
  var i, v;
  for (i = 0; i < items.length; i += 1) {
    v = items[i];
    if (!v || !v.id) continue;
    if (!v.pic && PIC_MEM[v.id]) v.pic = PIC_MEM[v.id];
    if (!v.pic && !seen[v.id]) { seen[v.id] = 1; need.push(v.id); }
  }
  if (!need.length) return items;
  var changed = false;
  var fails = 0;
  for (i = 0; i < need.length; i += PIC_BATCH) {
    if (fails >= 2) break; // 连续两批失败就放弃，别让列表卡在补封面上
    var chunk = need.slice(i, i + PIC_BATCH);
    var d = fetchDataSoft('ac=videolist&ids=' + chunk.join(','), PIC_TIMEOUT);
    if (!d || !d.items) { fails += 1; continue; }
    for (var j = 0; j < d.items.length; j += 1) {
      var it = d.items[j];
      if (it && it.id && it.pic) { PIC_MEM[it.id] = it.pic; changed = true; }
    }
  }
  if (changed) savePicCache();
  for (i = 0; i < items.length; i += 1) {
    v = items[i];
    if (v && v.id && !v.pic && PIC_MEM[v.id]) v.pic = PIC_MEM[v.id];
  }
  return items;
}

// ---------- 分类归并 ----------
function isBlockName(name) {
  var s = String(name || '');
  for (var i = 0; i < CLASS_BLOCK.length; i += 1) {
    if (s.indexOf(CLASS_BLOCK[i]) >= 0) return true;
  }
  return false;
}

function shortName(name) {
  var s = clean(name);
  return NAME_MAP[s] || s;
}

function groupKey(name) {
  var s = String(name || '');
  if (PARENT_NAMES[s]) return '';
  if (/短剧|漫剧/.test(s)) return 'short';
  if (/动漫$/.test(s)) return 'anime';
  if (/综艺$/.test(s) || VARIETY_EXTRA[s]) return 'variety';
  if (/^(国产|台湾|韩国|欧美|香港|泰国|日本|海外|新马)剧$/.test(s)) return 'tv'; // 喜剧/漫剧等短剧标签不归剧集
  if (/片$/.test(s)) return 'movie';
  return 'short';
}

function buildClasses(flat) {
  var groups = {};
  for (var i = 0; i < flat.length; i += 1) {
    var c = flat[i];
    if (!c || !c.id || !c.name) continue;
    if (isBlockName(c.name)) continue;
    var k = groupKey(c.name);
    if (!k) continue;
    if (!groups[k]) groups[k] = [];
    groups[k].push({ n: shortName(c.name), v: String(c.id) });
  }
  var out = [];
  for (var j = 0; j < GROUP_DEF.length; j += 1) {
    var g = GROUP_DEF[j];
    var kids = groups[g.key] || [];
    if (!kids.length) continue;
    out.push({ id: g.key, name: g.name, def: kids[0].v, kids: kids });
  }
  return out;
}

function ensureClasses(force) {
  var now = Date.now();
  if (!force && CLS_CACHE && now - CLS_CACHE.ts < CLASS_TTL) return CLS_CACHE.list;
  var stale = CLS_CACHE;
  if (!force) {
    var raw = loadLocal('cls');
    if (raw) {
      try {
        var o = JSON.parse(raw);
        if (o && o.list && o.list.length) {
          if (o.ts && now - o.ts < CLASS_TTL) { CLS_CACHE = o; return o.list; }
          stale = o;
        }
      } catch (e) {}
    }
  }
  var d = fetchDataRetry('ac=list&pg=1');
  var list = buildClasses((d && d.classes) || []);
  // 这次请求本身已带回首页列表，存进缓存给 homeData 复用，省一次 ~2s 的请求
  if (d && d.items && d.items.length && !MEM_CACHE['ac=list&pg=1']) {
    MEM_CACHE['ac=list&pg=1'] = {
      ts: now,
      data: {
        items: filterItems(d.items),
        page: d.page || 1,
        pagecount: d.pagecount || 1,
        total: d.total || 0
      }
    };
  }
  if (list.length) {
    CLS_CACHE = { ts: now, list: list };
    saveLocal('cls', JSON.stringify(CLS_CACHE));
    return list;
  }
  if (stale && stale.list) { CLS_CACHE = stale; return stale.list; }
  return [];
}

function findClass(tid) {
  var key = String(tid || '');
  var list = (CLS_CACHE && CLS_CACHE.list) || [];
  for (var i = 0; i < list.length; i += 1) {
    if (list[i].id === key) return list[i];
  }
  return null;
}

// ---------- 列表 ----------
function filterItems(items) {
  var out = [];
  for (var i = 0; i < items.length; i += 1) {
    var v = items[i];
    if (!v || !v.id) continue;
    if (isBlockName(v.type)) continue;
    if (TITLE_BLOCK.test(v.name)) continue;
    out.push(v);
  }
  return out;
}

function toCards(items) {
  var out = [];
  var seen = {};
  for (var i = 0; i < items.length; i += 1) {
    var v = items[i];
    if (seen[v.id]) continue;
    seen[v.id] = 1;
    out.push({
      vod_id: v.id,
      vod_name: v.name,
      vod_pic: v.pic,
      vod_remarks: v.note,
      type_name: v.type
    });
  }
  return out;
}

function api(query, ttl) {
  var now = Date.now();
  var hit = MEM_CACHE[query];
  if (hit && now - hit.ts < (ttl || MEM_TTL)) {
    fillPics(hit.data.items);
    return hit.data;
  }
  var d = fetchDataRetry(query);
  if (!d) return hit ? hit.data : { items: [], page: 1, pagecount: 1, total: 0 };
  var data = {
    items: fillPics(filterItems(d.items || [])),
    page: d.page || 1,
    pagecount: d.pagecount || 1,
    total: d.total || 0
  };
  MEM_CACHE[query] = { ts: now, data: data };
  return data;
}

function homeData() {
  var now = Date.now();
  var raw = loadLocal('home');
  if (raw) {
    try {
      var o = JSON.parse(raw);
      if (o && o.data && o.ts && now - o.ts < HOME_TTL) return o.data;
    } catch (e) {}
  }
  var data = api('ac=list&pg=1', HOME_TTL);
  if (data && data.items && data.items.length) {
    saveLocal('home', JSON.stringify({ ts: now, data: data }));
  }
  return data;
}

// ---------- 线路 ----------
function splitLines(v) {
  var fromRaw = String(v.from || '');
  var urlRaw = String(v.url || '');
  if (!urlRaw) return [];
  var froms = fromRaw.indexOf('$$$') >= 0 ? fromRaw.split('$$$') : fromRaw.split(/[,;]+/);
  var urls = urlRaw.split('$$$');
  var lines = [];
  for (var i = 0; i < urls.length; i += 1) {
    var u = String(urls[i] || '').trim();
    if (!u) continue;
    var f = clean(froms[i] || '') || ('线路' + (i + 1));
    lines.push({ flag: f, url: u, direct: lineIsDirect(u) ? 0 : 1 });
  }
  // 直链 m3u8 线路排前面，方便默认线路直接播放
  lines.sort(function (a, b) { return a.direct - b.direct; });
  return lines;
}

function lineIsDirect(u) {
  var parts = String(u || '').split('#');
  if (!parts.length) return false;
  for (var i = 0; i < parts.length; i += 1) {
    var seg = parts[i];
    var idx = seg.indexOf('$');
    var link = idx >= 0 ? seg.slice(idx + 1) : seg;
    link = String(link || '').trim();
    if (!link) continue;
    if (!/\.m3u8(\?|#|$)/i.test(link)) return false;
  }
  return true;
}

// ---------- 播放解析 ----------
function originOf(url) {
  var m = String(url || '').match(/^(https?:\/\/[^\/]+)/i);
  return m ? m[1] + '/' : PAGE_REFERER;
}

function extractM3u8(html, pageUrl) {
  var s = String(html || '');
  if (!s) return '';
  var t = s.replace(/\\\//g, '/');
  var m = t.match(/https?:\/\/[^"'\s<>\\]+?\.m3u8[^"'\s<>\\]*/i);
  if (m) return m[0];
  var m2 = t.match(/["'](\/[^"'\s<>]+?\.m3u8[^"'\s<>]*)["']/i);
  if (m2) return originOf(pageUrl).replace(/\/$/, '') + m2[1];
  return '';
}

function play(flag, id, flags) {
  var url = String(id || '').trim();
  if (!url) return JSON.stringify({ parse: 1, url: '' });
  var ref = originOf(url);
  var header = { 'User-Agent': UA, 'Referer': ref };
  if (/\.m3u8(\?|#|$)/i.test(url)) {
    return JSON.stringify({ parse: 0, url: url, header: header });
  }
  var html = httpGet(url, ref);
  var found = extractM3u8(html, url);
  if (found) {
    return JSON.stringify({ parse: 0, url: found, header: header });
  }
  return JSON.stringify({ parse: 1, url: url, header: header });
}

// ---------- 关键词变体（去空格 / 原词 / 分词）----------
function keywordVariants(kw) {
  var out = [];
  var raw = String(kw || '').replace(/\s+/g, ' ').trim();
  if (!raw) return out;
  var compact = raw.replace(/\s+/g, '');
  if (compact && compact !== raw) out.push(compact);
  out.push(raw);
  if (/\s/.test(raw)) {
    var parts = raw.split(' ');
    for (var i = 0; i < parts.length; i += 1) {
      var p = String(parts[i] || '').trim();
      if (p && out.indexOf(p) < 0) out.push(p);
    }
  }
  return out;
}

// ---------- Spider 方法 ----------
function home(filter) {
  var classes = ensureClasses();
  var data = homeData();
  var cls = [], filters = {};
  for (var i = 0; i < classes.length; i += 1) {
    var c = classes[i];
    cls.push({ type_id: c.id, type_name: c.name });
    if (c.kids && c.kids.length > 1) {
      filters[c.id] = [{ key: 'cate', name: '类型', init: c.kids[0].n, value: c.kids }];
    } else {
      filters[c.id] = [];
    }
  }
  return JSON.stringify({
    class: cls,
    filters: filters,
    list: toCards(data.items || [])
  });
}

function homeVod() {
  var data = homeData();
  return JSON.stringify({ list: toCards(data.items || []) });
}

function category(tid, pg, filter, extend) {
  var page = Number(pg) || 1;
  var key = String(tid || '');
  ensureClasses();
  var cls = findClass(key);
  var typeId = cls ? cls.def : key;
  var ex = extend || {};
  var cate = String(ex.cate || ex['class'] || '');
  if (cate) {
    if (/^\d+$/.test(cate)) {
      typeId = cate;
    } else if (cls && cls.kids) {
      for (var i = 0; i < cls.kids.length; i += 1) {
        if (cls.kids[i].n === cate) { typeId = cls.kids[i].v; break; }
      }
    }
  }
  var data = api('ac=list&t=' + enc(typeId) + '&pg=' + page);
  return JSON.stringify({
    class: [],
    filters: {},
    list: toCards(data.items || []),
    page: data.page || page,
    pagecount: data.pagecount || 1,
    total: data.total || 0
  });
}

function detail(id) {
  var m = String(id || '').match(/(\d+)/);
  if (!m) return JSON.stringify({ list: [] });
  var vid = m[1];
  // XML 接口必须用 ac=videolist&ids= 才有 pic 与 dl/dd 线路；JSON 接口两者皆可
  var d = fetchData('ac=videolist&ids=' + vid);
  if (!d || !d.items || !d.items.length) d = fetchData('ac=detail&ids=' + vid);
  var items = (d && d.items) || [];
  var v = null;
  for (var i = 0; i < items.length; i += 1) {
    if (items[i].id === vid) { v = items[i]; break; }
  }
  if (!v && items.length) v = items[0];
  if (!v) return JSON.stringify({ list: [] });
  if (isBlockName(v.type) || TITLE_BLOCK.test(v.name)) return JSON.stringify({ list: [] });
  if (!v.pic) fillPics([v]);

  var lines = splitLines(v);
  var froms = [], urls = [];
  for (i = 0; i < lines.length; i += 1) {
    froms.push(lines[i].flag);
    urls.push(lines[i].url);
  }

  var vod = {
    vod_id: v.id,
    vod_name: v.name,
    vod_pic: v.pic,
    vod_remarks: v.note,
    vod_year: v.year,
    vod_area: v.area,
    vod_lang: v.lang,
    vod_actor: v.actor,
    vod_director: v.director,
    vod_content: v.desc,
    type_name: v.type,
    vod_play_from: froms.join('$$$'),
    vod_play_url: urls.join('$$$')
  };
  return JSON.stringify({ list: [vod] });
}

function search(key, quick, pg) {
  var page = Number(pg) || 1;
  var kw = String(key || '').trim();
  if (!kw) return JSON.stringify({ list: [], page: 1, pagecount: 1, total: 0 });
  var variants = keywordVariants(kw);
  var data = null;
  for (var i = 0; i < variants.length; i += 1) {
    var cur = api('ac=list&wd=' + enc(variants[i]) + '&pg=' + page);
    if (cur && cur.items && cur.items.length) { data = cur; break; }
    if (!data) data = cur;
  }
  if (!data) data = { items: [], page: page, pagecount: 1, total: 0 };
  return JSON.stringify({
    list: toCards(data.items || []),
    page: data.page || page,
    pagecount: data.pagecount || 1,
    total: data.total || 0
  });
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
