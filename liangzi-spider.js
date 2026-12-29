// 光影TV / TVBox JS Spider —— 量子资源 (https://cj.lziapi.com/)
// 用法：订阅配置 sites[] 增加一条
//   {"key":"liangzi","name":"量子","type":3,"api":"https://<托管地址>/liangzi-spider.js","searchable":1,"changeable":1}
// 语法基线：ES2015，适配 QuickJS（不用 ?. / ?? / async / Promise）
// 数据源：苹果CMS采集接口 https://cj.lziapi.com/api.php/provide/vod/
//   - 该域名在国内被 DNS 污染，App 直连不通：优先走自有 Worker 代理（https://url.521986.xyz/lz/），
//     失败再回退直连；代理失败冷却 5 分钟，避免每次请求都卡超时
//   - 分类：运行时从接口 ac=list 的 class 数组动态生成（12 小时缓存），不写死分类 ID
//   - 线路：liangzi(分享页) + lzm3u8(m3u8 直链)，直链线路自动排前
//   - 过滤：屏蔽 伦理片(34) 等成人分类，列表/搜索/详情统一过滤

var SITE = 'liangzi';
var API_PROXY = 'https://url.521986.xyz/lz/api.php/provide/vod/';
var API_DIRECT = 'https://cj.lziapi.com/api.php/provide/vod/';
var API_BASES = [
  { url: API_PROXY, proxy: true },
  { url: API_DIRECT, proxy: false }
];
var PAGE_REFERER = 'https://cj.lziapi.com/';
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

var CLASS_BLOCK = ['伦理', '倫理', '福利', '里番', '擦边', '情色', '三级', '写真', '女优', '成人', '禁片', '午夜'];
var TITLE_BLOCK = /里番|无码|有码|av女优|成人片|情色片|伦理片|福利视频/;
var NAME_MAP = { '电影片': '电影', '连续剧': '剧集', '综艺片': '综艺', '动漫片': '动漫' };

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
        'Accept': 'application/json,text/plain,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: timeout || REQ_TIMEOUT
    });
    if (r && String(r.code) === '200' && r.content) return String(r.content);
  } catch (e) {}
  return '';
}

function isApiData(d) {
  if (!d || typeof d !== 'object') return false;
  if (d.list && typeof d.list === 'object') return true;
  if (d['class'] && typeof d['class'] === 'object') return true;
  return String(d.code) === '1';
}

function tryBase(b, query) {
  var txt = httpGet(b.url + '?' + query, PAGE_REFERER, b.proxy ? PROXY_TIMEOUT : DIRECT_TIMEOUT);
  if (!txt) return null;
  var d = null;
  try { d = JSON.parse(txt); } catch (e) {}
  if (!isApiData(d)) return null;
  return d;
}

function getJson(query) {
  var now = Date.now();
  var i;
  for (i = 0; i < API_BASES.length; i += 1) {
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

function getJsonRetry(query) {
  var d = getJson(query);
  if (d) return d;
  // 代理偶发超时：清掉冷却再试一次（直连基本不可用，优先恢复代理通道）
  delete BASE_FAIL[API_BASES[0].url];
  return getJson(query);
}

// ---------- 分类（动态解析 class 数组） ----------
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

function parseClasses(d) {
  var arr = (d && d['class']) || [];
  var all = [];
  var i;
  for (i = 0; i < arr.length; i += 1) {
    var c = arr[i] || {};
    var id = String(c.type_id || '');
    var name = clean(c.type_name || '');
    if (!id || !name) continue;
    if (isBlockName(name)) continue;
    all.push({ id: id, name: name, pid: String(c.type_pid || '0') });
  }
  var mains = [];
  for (i = 0; i < all.length; i += 1) {
    if (all[i].pid === '0' || all[i].pid === '') mains.push(all[i]);
  }
  if (!mains.length) mains = all; // 接口未返回 type_pid 时退化为平铺分类
  var out = [];
  for (i = 0; i < mains.length; i += 1) {
    var m = mains[i];
    var kids = [];
    for (var k = 0; k < all.length; k += 1) {
      if (all[k].id !== m.id && all[k].pid === m.id) kids.push({ n: shortName(all[k].name), v: all[k].id });
    }
    out.push({ id: m.id, name: shortName(m.name), def: kids.length ? kids[0].v : m.id, kids: kids });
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
  var d = getJsonRetry('ac=list&pg=1');
  var list = parseClasses(d);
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

// ---------- 解析列表 ----------
function parseItems(d) {
  var arr = (d && d.list) || [];
  var out = [];
  for (var i = 0; i < arr.length; i += 1) {
    var v = arr[i] || {};
    var id = v.vod_id;
    if (!id) continue;
    var typeName = clean(v.type_name || '');
    if (isBlockName(typeName)) continue;
    var name = clean(v.vod_name || '');
    if (TITLE_BLOCK.test(name)) continue;
    out.push({
      id: String(id),
      type: typeName,
      name: name || String(id),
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
  if (hit && now - hit.ts < (ttl || MEM_TTL)) return hit.data;
  var d = getJsonRetry(query);
  if (!d) return hit ? hit.data : { list: [], page: 1, pagecount: 1, total: 0 };
  var data = {
    items: parseItems(d),
    page: Number(d.page) || 1,
    pagecount: Number(d.pagecount) || 1,
    total: Number(d.total) || 0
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
  // 列表用 ac=list（约 13KB / 2s），ac=detail 单页 1MB+ / 3~7s，只用于详情
  var data = api('ac=list&t=' + enc(typeId) + '&pg=' + page);
  if (!data.items || !data.items.length) {
    var alt = api('ac=detail&t=' + enc(typeId) + '&pg=' + page);
    if (alt && alt.items && alt.items.length) data = alt;
  }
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
  var data = api('ac=detail&ids=' + vid);
  var items = data.items || [];
  var v = null;
  for (var i = 0; i < items.length; i += 1) {
    if (items[i].id === vid) { v = items[i]; break; }
  }
  if (!v && items.length === 1) v = items[0];
  if (!v) return JSON.stringify({ list: [] });

  var lines = splitLines(v);
  if (!lines.length) {
    var alt = api('ac=videolist&ids=' + vid);
    if (alt.items && alt.items.length) {
      var v2 = alt.items[0];
      lines = splitLines(v2);
      if (!v.desc) v.desc = v2.desc;
    }
  }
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
  if (!data.items || !data.items.length) {
    var alt = api('ac=detail&wd=' + enc(kw) + '&pg=' + page);
    if (alt && alt.items && alt.items.length) data = alt;
  }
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
