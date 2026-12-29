// 光影TV / TVBox JS Spider —— 金鹰资源 (https://jinyingzy.com/)
// 用法：订阅配置 sites[] 增加一条
//   {"key":"jinying","name":"金鹰","type":3,"api":"https://<你的托管地址>/jinying-spider.js","searchable":1,"changeable":1}
// 语法基线：ES2015，适配 QuickJS（不用 ?. / ?? / async / Promise）
// 数据源：苹果CMS采集接口（优先 m3u8 专属 XML 详情接口，体积小；失败回退全量 XML / JSON）
//   m3u8 XML：https://jyzyapi.com/provide/vod/from/jinyingm3u8/at/xml/
//   全量 XML：https://jyzyapi.com/provide/vod/at/xml/
//   JSON    ：https://jyzyapi.com/provide/vod/
// 分类：8 个主分类（电影/电视剧/短剧/综艺/动漫/体育/AI漫剧/预告片）+ 类型筛选（接口不支持年份筛选）
// 内容：屏蔽 伦理片(8)、擦边短剧(47) 等成人分类，列表/搜索/详情统一过滤

var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var API_M3U8 = 'https://jyzyapi.com/provide/vod/from/jinyingm3u8/at/xml/';
var API_XML = 'https://jyzyapi.com/provide/vod/at/xml/';
var API_JSON = 'https://jyzyapi.com/provide/vod/';
var PAGE_REFERER = 'https://jinyingzy.com/';
var REQ_TIMEOUT = 12000;
var SEARCH_TIMEOUT = 12000;
var SEARCH_FALLBACK_TIMEOUT = 8000;
var MEM_TTL = 60 * 1000;
var HOME_TTL = 5 * 60 * 1000;       // 首页卡片缓存 5 分钟（接口偶发慢/超时，缓存可兜底）
var MEM_CACHE = {};

var CLASSES = [
  {
    id: 'movie', name: '电影', def: '9',
    options: [
      { n: '动作片', v: '9' }, { n: '爱情片', v: '10' }, { n: '喜剧片', v: '11' },
      { n: '科幻片', v: '12' }, { n: '恐怖片', v: '13' }, { n: '剧情片', v: '14' },
      { n: '战争片', v: '15' }, { n: '记录片', v: '16' }, { n: '动画片', v: '23' }
    ]
  },
  {
    id: 'tv', name: '电视剧', def: '20',
    options: [
      { n: '内地剧', v: '20' }, { n: '欧美剧', v: '3' }, { n: '香港剧', v: '4' },
      { n: '韩剧', v: '5' }, { n: '日剧', v: '6' }, { n: '马泰剧', v: '7' },
      { n: '台湾剧', v: '28' }
    ]
  },
  {
    id: 'duanju', name: '短剧', def: '40',
    options: [
      { n: '古装仙侠', v: '40' }, { n: '现代都市', v: '41' }, { n: '穿越年代', v: '42' },
      { n: '言情总裁', v: '43' }, { n: '重生民国', v: '44' }, { n: '反转爽剧', v: '45' },
      { n: '脑洞悬疑', v: '46' }
    ]
  },
  {
    id: 'variety', name: '综艺', def: '36',
    options: [
      { n: '大陆综艺', v: '36' }, { n: '日韩综艺', v: '37' },
      { n: '港台综艺', v: '38' }, { n: '欧美综艺', v: '39' }
    ]
  },
  {
    id: 'anime', name: '动漫', def: '24',
    options: [
      { n: '中国动漫', v: '24' }, { n: '日本动漫', v: '25' }, { n: '欧美动漫', v: '26' }
    ]
  },
  {
    id: 'sports', name: '体育', def: '29',
    options: [
      { n: '体育赛事', v: '29' }, { n: '足球', v: '32' }, { n: '篮球', v: '33' },
      { n: '台球', v: '34' }, { n: '其他赛事', v: '35' }
    ]
  },
  { id: 'aiman', name: 'AI漫剧', def: '48', options: [] },
  { id: 'trailer', name: '预告片', def: '31', options: [] }
];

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

function decode(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

function httpGet(url, timeout) {
  try {
    var r = req(url, {
      method: 'get',
      headers: {
        'User-Agent': UA,
        'Referer': PAGE_REFERER,
        'Accept': 'application/json,text/xml,application/xml,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: timeout || REQ_TIMEOUT
    });
    if (r && String(r.code) === '200' && r.content) return String(r.content);
  } catch (e) {}
  return '';
}

// ---------- XML 解析 ----------
function xmlTag(block, name) {
  var re = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + name + '>', 'i');
  var m = block.match(re);
  if (!m) return '';
  var v = m[1].trim();
  var cd = v.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cd) return String(cd[1]).trim();
  return decode(v).trim();
}

function parseXml(txt) {
  var items = [];
  var re = /<video>([\s\S]*?)<\/video>/gi;
  var m;
  while ((m = re.exec(txt)) !== null) {
    var b = m[1];
    var id = xmlTag(b, 'id');
    if (!id) continue;
    var lines = [];
    var dRe = /<dd\s+flag="([^"]*)"[^>]*>([\s\S]*?)<\/dd>/gi;
    var dm;
    while ((dm = dRe.exec(b)) !== null) {
      var u = dm[2].trim();
      var cd = u.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
      u = cd ? String(cd[1]).trim() : decode(u).trim();
      if (u) lines.push({ flag: dm[1] || ('线路' + (lines.length + 1)), url: u });
    }
    items.push({
      id: id,
      tid: xmlTag(b, 'tid'),
      type: xmlTag(b, 'type'),
      name: xmlTag(b, 'name'),
      pic: xmlTag(b, 'pic'),
      note: xmlTag(b, 'note'),
      year: xmlTag(b, 'year'),
      area: xmlTag(b, 'area'),
      lang: xmlTag(b, 'lang'),
      actor: xmlTag(b, 'actor'),
      director: xmlTag(b, 'director'),
      desc: xmlTag(b, 'des'),
      lines: lines
    });
  }
  var pageM = txt.match(/<list\b[^>]*\bpage="(\d+)"/i);
  var pcM = txt.match(/<list\b[^>]*\bpagecount="(\d+)"/i);
  var totM = txt.match(/<list\b[^>]*\brecordcount="(\d+)"/i);
  return {
    ok: /<list\b/i.test(txt),
    items: items,
    page: pageM ? Number(pageM[1]) : 1,
    pagecount: pcM ? Number(pcM[1]) : 1,
    total: totM ? Number(totM[1]) : items.length
  };
}

// ---------- JSON 解析（回退） ----------
function parseJson(txt) {
  try {
    var d = JSON.parse(txt);
    var arr = d.list || [];
    var items = [];
    for (var i = 0; i < arr.length; i += 1) {
      var v = arr[i] || {};
      var id = v.vod_id;
      if (!id) continue;
      var froms = String(v.vod_play_from || '').split('$$$');
      var urls = String(v.vod_play_url || '').split('$$$');
      var lines = [];
      for (var k = 0; k < urls.length; k += 1) {
        if (urls[k]) lines.push({ flag: froms[k] || ('线路' + (k + 1)), url: urls[k] });
      }
      items.push({
        id: String(id),
        tid: String(v.type_id || ''),
        type: String(v.type_name || ''),
        name: String(v.vod_name || ''),
        pic: String(v.vod_pic || ''),
        note: String(v.vod_remarks || ''),
        year: String(v.vod_year || ''),
        area: String(v.vod_area || ''),
        lang: String(v.vod_lang || ''),
        actor: String(v.vod_actor || ''),
        director: String(v.vod_director || ''),
        desc: String(v.vod_content || ''),
        lines: lines
      });
    }
    return {
      ok: true,
      items: items,
      page: Number(d.page) || 1,
      pagecount: Number(d.pagecount) || 1,
      total: Number(d.total) || items.length
    };
  } catch (e) {
    return { ok: false, items: [], page: 1, pagecount: 1, total: 0 };
  }
}

// ---------- 接口请求（m3u8 XML 优先，全量 XML / JSON 回退） ----------
function emptyData() {
  return { ok: false, items: [], page: 1, pagecount: 1, total: 0 };
}

function fetchM3u8(query, timeout) {
  var txt = httpGet(API_M3U8 + '?ac=detail&' + query, timeout || REQ_TIMEOUT);
  if (!txt) return emptyData();
  return parseXml(txt);
}

function fetchXml(query, timeout) {
  var txt = httpGet(API_XML + '?ac=detail&' + query, timeout || REQ_TIMEOUT);
  if (!txt) return emptyData();
  return parseXml(txt);
}

function fetchJson(query, timeout) {
  var txt = httpGet(API_JSON + '?ac=detail&' + query, timeout || REQ_TIMEOUT);
  if (!txt) return emptyData();
  return parseJson(txt);
}

function slim(data) {
  var items = [];
  var arr = data.items || [];
  for (var i = 0; i < arr.length; i += 1) {
    var v = arr[i];
    items.push({
      id: v.id, tid: v.tid, type: v.type, name: v.name,
      pic: v.pic, note: v.note, year: v.year
    });
  }
  return { ok: true, items: items, page: data.page, pagecount: data.pagecount, total: data.total };
}

function loadLocalHome() {
  try {
    if (typeof local !== 'undefined' && local && local.get) {
      var raw = local.get('jinying', 'home');
      if (raw) {
        var o = JSON.parse(String(raw));
        if (o && o.ts && o.data && o.data.items) return o;
      }
    }
  } catch (e) {}
  return null;
}

function saveLocalHome(data) {
  try {
    if (typeof local !== 'undefined' && local && local.set) {
      local.set('jinying', 'home', JSON.stringify({ ts: Date.now(), data: slim(data) }));
    }
  } catch (e) {}
}

function api(query) {
  var now = Date.now();
  var hit = MEM_CACHE[query];
  if (hit && now - hit.ts < MEM_TTL) return hit.data;
  var isHome = query === 'pg=1';
  var cached = isHome ? loadLocalHome() : null;
  if (cached && now - cached.ts < HOME_TTL) return cached.data;
  var data = fetchM3u8(query);
  if (!data.ok) data = fetchXml(query);
  if (!data.ok) data = fetchJson(query);
  if (data.ok) {
    MEM_CACHE[query] = { ts: now, data: data };
    if (isHome) saveLocalHome(data);
  } else if (cached && cached.data) {
    // 接口抖动时用旧缓存兜底，避免首页空白
    return cached.data;
  }
  return data;
}

// ---------- 内容过滤 ----------
function isAdult(v) {
  var tid = String(v.tid || '');
  if (tid === '8' || tid === '47') return true;
  return /里番|伦理|擦边|成人|福利/.test(String(v.type || ''));
}

function toCards(items) {
  var out = [];
  var seen = {};
  for (var i = 0; i < (items || []).length; i += 1) {
    var v = items[i];
    if (!v || !v.id || isAdult(v)) continue;
    if (seen[v.id]) continue;
    seen[v.id] = 1;
    out.push({
      vod_id: String(v.id),
      vod_name: clean(v.name) || String(v.id),
      vod_pic: String(v.pic || ''),
      vod_remarks: clean(v.note),
      type_name: clean(v.type)
    });
  }
  return out;
}

function flagName(flag) {
  var f = String(flag || '');
  if (/^jinyingm3u8$/i.test(f)) return '金鹰M3U8';
  if (/^jinyingyun$/i.test(f)) return '金鹰云播';
  return f || '线路';
}

// ---------- 分类与筛选 ----------
function findClass(tid) {
  var key = String(tid || '');
  for (var i = 0; i < CLASSES.length; i += 1) if (CLASSES[i].id === key) return CLASSES[i];
  return null;
}

function classList() {
  var out = [];
  for (var i = 0; i < CLASSES.length; i += 1) out.push({ type_id: CLASSES[i].id, type_name: CLASSES[i].name });
  return out;
}

function buildFilters() {
  var filters = {};
  for (var i = 0; i < CLASSES.length; i += 1) {
    var c = CLASSES[i];
    var arr = [];
    if (c.options && c.options.length > 1) {
      arr.push({ key: 'cate', name: '类型', init: '全部', value: c.options });
    }
    filters[c.id] = arr;
  }
  return filters;
}

// ---------- 播放地址解析 ----------
function resolveYun(url) {
  // 云播页 hd.kuktxu.com/play/xxx 内嵌 m3u8：const vid = '...index.m3u8'
  var html = httpGet(url);
  if (!html) return '';
  var m = html.match(/https?:\/\/[^'"\s]+\.m3u8[^'"\s]*/i);
  if (m) return m[0];
  return '';
}

// ---------- Spider 方法 ----------
function home(filter) {
  var data = api('pg=1');
  return JSON.stringify({
    class: classList(),
    filters: buildFilters(),
    list: toCards(data.items)
  });
}

function homeVod() {
  var data = api('pg=1');
  return JSON.stringify({ list: toCards(data.items) });
}

function category(tid, pg, filter, extend) {
  var page = Number(pg) || 1;
  var cls = findClass(tid);
  var typeId = cls ? cls.def : String(tid || '9');
  var ex = extend || {};
  if (cls && cls.options && cls.options.length > 1) {
    var cate = ex.cate || ex['class'] || '';
    if (/^\d+$/.test(String(cate))) typeId = String(cate);
  }
  var query = 't=' + enc(typeId) + '&pg=' + page;
  var data = api(query);
  return JSON.stringify({
    class: [],
    filters: {},
    list: toCards(data.items),
    page: data.page || page,
    pagecount: data.pagecount || 1,
    total: data.total || 0
  });
}

function detail(id) {
  var m = String(id || '').match(/(\d+)/);
  if (!m) return JSON.stringify({ list: [] });
  var data = api('ids=' + m[1]);
  var v = data.items && data.items[0];
  if (!v || isAdult(v)) return JSON.stringify({ list: [] });

  var froms = [], urls = [];
  for (var i = 0; i < (v.lines || []).length; i += 1) {
    if (!v.lines[i] || !v.lines[i].url) continue;
    froms.push(flagName(v.lines[i].flag));
    urls.push(String(v.lines[i].url));
  }

  var vod = {
    vod_id: String(v.id),
    vod_name: clean(v.name) || String(v.id),
    vod_pic: String(v.pic || ''),
    vod_remarks: clean(v.note),
    vod_year: clean(v.year),
    vod_area: clean(v.area),
    vod_lang: clean(v.lang),
    vod_actor: clean(v.actor),
    vod_director: clean(v.director),
    vod_content: clean(v.desc),
    type_name: clean(v.type),
    vod_play_from: froms.join('$$$'),
    vod_play_url: urls.join('$$$')
  };
  return JSON.stringify({ list: [vod] });
}

// 关键词变体：去空格 → 原词 → 分词（苹果CMS 的 wd 整串匹配，带空格常搜不到；部分接口还会把空格当 OR）
function keywordVariants(kw) {
  var out = [];
  var raw = String(kw || '').replace(/\s+/g, ' ').trim();
  if (!raw) return out;
  var compact = raw.replace(/\s+/g, '');
  if (compact) out.push(compact);
  if (raw !== compact) out.push(raw);
  if (/\s/.test(raw)) {
    var parts = raw.split(' ');
    for (var i = 0; i < parts.length; i += 1) {
      var p = String(parts[i] || '').trim();
      if (p && out.indexOf(p) < 0) out.push(p);
    }
  }
  return out;
}

// 带空格的关键词命中 OR 匹配时，只保留同时包含所有词的结果
function filterByTokens(items, kw) {
  if (!/\s/.test(String(kw || ''))) return items;
  var tokens = String(kw).toLowerCase().split(/\s+/);
  var out = [];
  for (var i = 0; i < (items || []).length; i += 1) {
    var n = String(items[i].name || '').toLowerCase();
    var ok = true;
    for (var k = 0; k < tokens.length; k += 1) {
      if (tokens[k] && n.indexOf(tokens[k]) < 0) { ok = false; break; }
    }
    if (ok) out.push(items[i]);
  }
  return out;
}

// 搜索请求链：m3u8 专属 XML → 全量 XML → JSON（任一步拿到结果即返回）
function searchApi(query) {
  var d = fetchM3u8(query, SEARCH_TIMEOUT);
  if (d.ok && d.items.length) return d;
  var x = fetchXml(query, SEARCH_FALLBACK_TIMEOUT);
  if (x.ok && x.items.length) return x;
  var j = fetchJson(query, SEARCH_FALLBACK_TIMEOUT);
  if (j.ok && j.items.length) return j;
  if (d.ok) return d;
  if (x.ok) return x;
  if (j.ok) return j;
  return emptyData();
}

function search(key, quick, pg) {
  var page = Number(pg) || 1;
  var kw = String(key || '').trim();
  if (!kw) return JSON.stringify({ list: [], page: 1, pagecount: 1, total: 0 });
  var variants = keywordVariants(kw);
  var data = emptyData();
  for (var i = 0; i < variants.length; i += 1) {
    var cur = searchApi('wd=' + enc(variants[i]) + '&pg=' + page);
    if (cur && cur.items && cur.items.length) {
      var items = filterByTokens(cur.items, variants[i]);
      if (items.length) {
        cur.items = items;
        data = cur;
        break;
      }
    }
    if (!data || !data.items || !data.items.length) data = cur;
  }
  return JSON.stringify({
    list: toCards(data.items),
    page: data.page || page,
    pagecount: data.pagecount || 1,
    total: data.total || 0
  });
}

function play(flag, id, flags) {
  var url = String(id || '').trim();
  var header = { 'User-Agent': UA, 'Referer': PAGE_REFERER };
  if (/\.m3u8(\?|#|$)/i.test(url)) {
    return JSON.stringify({ parse: 0, url: url, header: header });
  }
  if (/^https?:\/\//i.test(url)) {
    var direct = resolveYun(url);
    if (direct) return JSON.stringify({ parse: 0, url: direct, header: header });
    return JSON.stringify({ parse: 1, url: url, header: header });
  }
  return JSON.stringify({ parse: 1, url: url, header: header });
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
