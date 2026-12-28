// 光影TV / TVBox JS Spider —— 麦田影院 (发布页 https://mtyy.tv/，域名经常变动)
// 用法：订阅配置 sites[] 增加一条
//   {"key":"mtyy9","name":"麦田影院","type":3,"api":"https://<你的托管地址>/mtyy9-spider.js","searchable":0,"changeable":0,"quickSearch":0}
// 语法基线：ES2015，适配 QuickJS（不用 ?. / ?? / async / Promise）
// 域名链路：Worker (http://url.521986.xyz/mtyy) 从发布页探测最新可用域名 -> Spider 缓存 10 分钟并直连真实域名
//           Worker 不可用时回退上次缓存 / https://www.mtyy9.cc；直连失败自动刷新域名重试，最后走 Worker 代理兜底
// 数据链路：MACCMS 静态页 -> 详情 /voddetail/{id}.html 含全部线路分集 -> 播放页 /vodplay/{id}-{sid}-{nid}.html 内嵌 player_data.url
// 已知限制：站方对「搜索」和「筛选」加了图形验证码（/verify/index.html），无验证码时返回空列表；
//           分类静态页仅生成第 1 页，分页参数不改变列表内容。

var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

var RESOLVE_URLS = [
  'https://url.521986.xyz/mtyy',
  'http://url.521986.xyz/mtyy'
];
var PROXY_BASES = [
  'https://url.521986.xyz/mtyy',
  'http://url.521986.xyz/mtyy'
];
var USE_WORKER_PROXY = true;
var FALLBACK_HOST = 'https://www.mtyy9.cc';
var BASE_TTL = 10 * 60 * 1000;      // 域名缓存 10 分钟
var BASE_RETRY_WAIT = 60 * 1000;    // 解析失败后 1 分钟再试 Worker，期间沿用 stale 缓存

var BASE_CACHE = { url: '', ts: 0, failTs: 0 };
var SKIP_HOSTS = {};                // 直连失败的域名，30 分钟内不再直连，直接走 Worker 代理
var SKIP_TTL = 30 * 60 * 1000;
var LAST_HOST = '';

var CATEGORIES = [
  { type_id: '26', type_name: '短剧' },
  { type_id: '1', type_name: '电影' },
  { type_id: '2', type_name: '电视剧' },
  { type_id: '4', type_name: '动漫' },
  { type_id: '3', type_name: '综艺' }
];

// ---------- 域名发现 ----------
// Worker 首选域名未必在国内网络可达（如 www.mtyy2.cc 常超时），
// 因此对 candidates 逐个做轻量探测，选第一个真正能直连的域名，避免每请求卡 8 秒再绕代理。
function probeHost(u) {
  var host = String(u || '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^\/]+/i.test(host)) return '';
  try {
    var p = req(host + '/', {
      method: 'get',
      headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*' },
      timeout: 3000
    });
    if (p && String(p.code) === '200' && p.content) return host;
  } catch (e) {}
  return '';
}

function getBase(force) {
  var now = Date.now();
  if (!force && BASE_CACHE.url && now - BASE_CACHE.ts < BASE_TTL) return BASE_CACHE.url;
  // 解析刚失败过且已有 stale 缓存：短暂退避，避免每个请求都卡住
  if (!force && BASE_CACHE.url && BASE_CACHE.failTs && now - BASE_CACHE.failTs < BASE_RETRY_WAIT) {
    return BASE_CACHE.url;
  }
  for (var i = 0; i < RESOLVE_URLS.length; i++) {
    try {
      var r = req(RESOLVE_URLS[i], {
        method: 'get',
        headers: { 'User-Agent': UA, 'Accept': 'application/json' },
        timeout: 4000
      });
      if (r && String(r.code) === '200' && r.content) {
        var j = JSON.parse(String(r.content));
        var preferred = j && j.url ? String(j.url).replace(/\/+$/, '') : '';
        var list = [];
        if (preferred) list.push(preferred);
        var cands = (j && j.candidates) || [];
        for (var c = 0; c < cands.length && list.length < 6; c += 1) {
          var cu = String(cands[c] || '').replace(/\/+$/, '');
          if (cu && list.indexOf(cu) < 0) list.push(cu);
        }
        for (var k = 0; k < list.length; k += 1) {
          var ok = probeHost(list[k]);
          if (ok) {
            BASE_CACHE = { url: ok, ts: now, failTs: 0 };
            return ok;
          }
        }
        // Worker 所有候选都不可达：尝试固定兜底域名
        var fb = probeHost(FALLBACK_HOST);
        if (fb) {
          BASE_CACHE = { url: fb, ts: now, failTs: 0 };
          return fb;
        }
      }
    } catch (e) {}
  }
  BASE_CACHE.failTs = now;
  // 全部失败时沿用上次成功域名，最差回退固定域名
  return BASE_CACHE.url || FALLBACK_HOST;
}

function currentHost() {
  return LAST_HOST || BASE_CACHE.url || FALLBACK_HOST;
}

// ---------- 网络请求（path 一律用相对路径，由 get() 负责拼当前域名 + 失败自愈）----------
function isSkipped(host) {
  var ts = SKIP_HOSTS[host];
  if (!ts) return false;
  if (Date.now() - ts > SKIP_TTL) {
    delete SKIP_HOSTS[host];
    return false;
  }
  return true;
}

function proxyGet(p) {
  if (!USE_WORKER_PROXY) return '';
  // 当前已部署 Worker 把 /mtyy/ 当域名查询，首页代理统一走 /mtyy/index.html
  var path = p === '/' ? '/index.html' : p;
  for (var i = 0; i < PROXY_BASES.length; i++) {
    try {
      var proxyOpt = {
        method: 'get',
        headers: {
          'User-Agent': UA,
          'Referer': currentHost() + '/',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9'
        },
        timeout: 15000
      };
      var pr = req(PROXY_BASES[i] + path, proxyOpt);
      if (pr && String(pr.code) === '200' && pr.content) {
        return String(pr.content);
      }
    } catch (e) {}
  }
  return '';
}

function get(path, referer, retry) {
  var p = String(path || '/');
  if (p.charAt(0) !== '/') p = '/' + p;
  var host = getBase(false);
  var skipped = isSkipped(host);

  if (!skipped) {
    var opt = {
      method: 'get',
      headers: {
        'User-Agent': UA,
        'Referer': referer || (host + '/'),
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: 4000
    };
    try {
      var r = req(host + p, opt);
      if (r && String(r.code) === '200' && r.content) {
        LAST_HOST = host;
        return String(r.content);
      }
    } catch (e) {}
  }

  // 仅在实际直连失败时刷新域名；已被跳过的域名直接走代理，避免每请求都查 Worker
  if (!skipped) {
    SKIP_HOSTS[host] = Date.now();
    if (!retry) {
      var fresh = getBase(true);
      if (!isSkipped(fresh)) return get(p, referer, true);
    }
  }

  var out = proxyGet(p);
  if (!out) SKIP_HOSTS = {}; // 代理也失败则清空黑名单，下轮重新尝试直连
  return out;
}

function clean(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function abs(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  if (/^\/\//.test(url)) return 'https:' + url;
  var p = url.charAt(0) === '/' ? url : '/' + url;
  var host = currentHost();
  // 当前域名直连不通时，相对图片/播放地址也走 Worker 代理，避免电视端加载失败
  if (isSkipped(host)) return PROXY_BASES[0] + p;
  return host + p;
}

function enc(s) {
  try { return encodeURIComponent(String(s || '')); } catch (e) { return ''; }
}

function isVerifyPage(html) {
  return html.indexOf('请输入验证码') >= 0 || html.indexOf('msg-jump charge') >= 0;
}

function parseCards(html) {
  var list = [];
  var seen = {};
  var re = /<div class="public-list-box[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var block = m[1];
    var a = block.match(/<a\b[^>]*class=["'][^"']*public-list-exp[^"']*["'][^>]*href=["']\/voddetail\/(\d+)\.html["'][^>]*title=["']([^"']*)["']/i);
    if (!a) a = block.match(/<a\b[^>]*href=["']\/voddetail\/(\d+)\.html["'][^>]*title=["']([^"']*)["']/i);
    if (!a || seen[a[1]]) continue;
    var pic = (block.match(/data-src=["']([^"']+)["']/i) || [])[1] || '';
    var year = (block.match(/public-prt[^>]*>\s*([^<]+)/i) || [])[1] || '';
    var mark = (block.match(/public-list-prb[^>]*>\s*([^<]+)/i) || [])[1] || '';
    seen[a[1]] = 1;
    list.push({
      vod_id: a[1],
      vod_name: clean(a[2]) || a[1],
      vod_pic: abs(pic),
      vod_year: clean(year),
      vod_remarks: clean(mark) || clean(year)
    });
  }
  return list;
}

function parseCategories(html) {
  var cats = [];
  var seen = {};
  var re = /<a\b[^>]*href=["']\/vodtype\/(\d+)\.html["'][^>]*>([\s\S]{0,180}?)<\/a>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var name = clean(m[2].replace(/<em[^>]*>[\s\S]*?<\/em>/g, ''));
    if (!name || seen[m[1]]) continue;
    seen[m[1]] = 1;
    cats.push({ type_id: m[1], type_name: name });
  }
  return cats.length ? cats : CATEGORIES;
}

function parseFilters(html, tid) {
  var area = [], genre = [];
  var seenA = {}, seenG = {};
  var re = /href=["'](\/vodshow\/(\d+)-[^\"']+\.html)["'][^>]*>([^<]{1,20})<\/a>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    if (m[2] !== tid) continue;
    var path = m[1];
    var parts = path.replace(/^\/vodshow\//, '').replace(/\.html$/, '').split('-');
    var name = clean(m[3]);
    if (!name) continue;
    if (parts[1] && !seenA[name]) {
      seenA[name] = 1;
      area.push({ n: name, v: path });
    } else if (parts[3] && !seenG[name]) {
      seenG[name] = 1;
      genre.push({ n: name, v: path });
    }
  }
  var filters = {};
  if (area.length) filters['area'] = [{ key: 'area', name: '地区', init: '全部', value: area }];
  if (genre.length) filters['class'] = [{ key: 'class', name: '类型', init: '全部', value: genre }];
  return filters;
}

function parseInfo(html) {
  var out = {};
  var re = /<li[^>]*>\s*<em class="cor4">([^<]+)<\/em>([\s\S]*?)<\/li>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var key = clean(m[1]).replace(/[：:]$/, '');
    var val = clean(m[2]);
    if (!val) continue;
    out[key] = val;
  }
  return out;
}

function parseLines(html) {
  var tabBlock = html.match(/<div class="anthology-tab[\s\S]*?<\/div><\/div>/i);
  var names = [];
  if (tabBlock) {
    var tRe = /<a class="swiper-slide"[^>]*>([\s\S]*?)<\/a>/gi;
    var tm;
    while ((tm = tRe.exec(tabBlock[0])) !== null) {
      var nm = clean(tm[1].replace(/<i[^>]*>[\s\S]*?<\/i>/g, '').replace(/<span[^>]*>[\s\S]*?<\/span>/g, ''));
      if (nm) names.push(nm);
    }
  }
  var boxes = [];
  var bRe = /<div class="anthology-list-box[^"]*">([\s\S]*?)<\/div>\s*<\/div>/gi;
  var bm;
  while ((bm = bRe.exec(html)) !== null) {
    var eps = [];
    var eRe = /href="\/vodplay\/(\d+)-(\d+)-(\d+)\.html"[^>]*>([^<]*)<\/a>/gi;
    var em;
    while ((em = eRe.exec(bm[1])) !== null) {
      eps.push({ sid: em[2], nid: em[3], name: clean(em[4]) || em[3] });
    }
    if (eps.length) boxes.push(eps);
  }
  var lines = [];
  for (var i = 0; i < boxes.length; i++) {
    var label = names[i] || ('线路' + (i + 1));
    lines.push({ name: label, eps: boxes[i] });
  }
  // NB 源为加密地址，排到最后，避免默认线路走 WebView 解析
  var normal = [], encrypted = [];
  for (var n = 0; n < lines.length; n++) {
    if (/NB源|NBY/i.test(lines[n].name)) encrypted.push(lines[n]);
    else normal.push(lines[n]);
  }
  return normal.concat(encrypted);
}

function buildPlayUrl(eps, vid) {
  var parts = [];
  for (var i = 0; i < eps.length; i++) {
    parts.push(eps[i].name + '$' + '/vodplay/' + vid + '-' + eps[i].sid + '-' + eps[i].nid + '.html');
  }
  return parts.join('#');
}

function getPlayerData(html) {
  var i = html.indexOf('var player_data=');
  if (i < 0) return null;
  var start = i + 'var player_data='.length;
  var end = html.indexOf('</script>', start);
  if (end < 0) end = html.length;
  var raw = html.slice(start, end).trim().replace(/;$/, '');
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function home(filter) {
  var html = get('/');
  if (isVerifyPage(html)) html = '';
  return JSON.stringify({
    class: parseCategories(html || get('/')),
    list: parseCards(html)
  });
}

function homeVod() {
  var html = get('/');
  if (isVerifyPage(html)) html = '';
  return JSON.stringify({ list: parseCards(html) });
}

function category(tid, pg, filter, extend) {
  var url = '/vodtype/' + tid + '.html';
  var ex = extend || {};
  if (ex.area && String(ex.area).indexOf('/vodshow/') === 0) url = String(ex.area);
  else if (ex['class'] && String(ex['class']).indexOf('/vodshow/') === 0) url = String(ex['class']);
  else if (Number(pg) > 1) url += '?page=' + pg;

  var html = get(url);
  var list = isVerifyPage(html) ? [] : parseCards(html);
  var emptyExt = !extend || Object.keys(extend).length === 0;
  var filters = (String(pg) === '1' && emptyExt) ? parseFilters(html, String(tid)) : {};
  return JSON.stringify({
    class: [],
    filters: filters,
    list: list,
    page: Number(pg) || 1,
    pagecount: 1,
    total: list.length
  });
}

function detail(id) {
  var vid = String(id || '').replace(/^.*\/voddetail\//, '').replace(/\.html$/, '');
  var html = get('/voddetail/' + vid + '.html');
  var info = parseInfo(html);
  var lines = parseLines(html);

  var names = [], urls = [];
  for (var i = 0; i < lines.length; i++) {
    names.push(lines[i].name);
    urls.push(buildPlayUrl(lines[i].eps, vid));
  }

  var pic = '';
  if (lines.length && lines[0].eps.length) {
    var first = lines[0].eps[0];
    var pHtml = get('/vodplay/' + vid + '-' + first.sid + '-' + first.nid + '.html');
    var pd = getPlayerData(pHtml);
    if (pd && pd.vod_pic_thumb) pic = abs(pd.vod_pic_thumb);
  }

  var desc = info['简介'] || '';
  var dMeta = html.match(/<meta name="description" content="([^"]*)"/i);
  if (!desc && dMeta) desc = clean(dMeta[1]).replace(/^[^：:]*[：:]/, '');

  return JSON.stringify({
    list: [{
      vod_id: vid,
      vod_name: info['片名'] || clean((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '').split('电视剧')[0].split('免费')[0],
      vod_pic: pic,
      vod_remarks: info['状态'] || '',
      vod_year: info['年份'] || '',
      vod_area: info['地区'] || '',
      vod_actor: info['主演'] || '',
      vod_director: info['导演'] || '',
      vod_content: desc,
      vod_play_from: names.join('$$$'),
      vod_play_url: urls.join('$$$')
    }]
  });
}

function search(key, quick, pg) {
  var page = Number(pg) || 1;
  var path = '/vodsearch/' + enc(key) + '-------------.html';
  if (page > 1) path = '/vodsearch/' + enc(key) + '--------' + page + '---.html';
  var html = get(path);
  var list = isVerifyPage(html) ? [] : parseCards(html);
  return JSON.stringify({
    list: list,
    page: page,
    pagecount: list.length ? page : 0,
    total: list.length
  });
}

function play(flag, id, flags) {
  var path = String(id || '').split('#')[0];
  if (path.indexOf('/vodplay/') < 0) path = '/vodplay/' + path;
  if (!/\.html$/i.test(path)) path += '.html';
  var html = get(path);
  var pd = getPlayerData(html);
  var url = pd && pd.url ? abs(String(pd.url)) : '';
  var header = { 'Referer': currentHost() + '/' };
  if (!url || /-XMYAES/i.test(url) || (pd && pd.encrypt !== undefined && Number(pd.encrypt) !== 0)) {
    var fallbackUrl = abs(path);
    var origin = fallbackUrl.match(/^(https?:\/\/[^/]+)/i);
    // parse=1 交给外部解析器时，Referer 须与页面实际域名一致，否则易被拦截
    return JSON.stringify({ parse: 1, url: fallbackUrl, header: { 'Referer': (origin ? origin[1] : currentHost()) + '/' } });
  }
  return JSON.stringify({ parse: 0, url: url, header: header });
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
