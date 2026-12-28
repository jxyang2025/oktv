// 光影TV / TVBox JS Spider —— TV剧场之家 (https://addtv.cc/)
// 用法：订阅配置 sites[] 增加一条
//   {"key":"addtv","name":"TV剧场之家","type":3,"api":"https://<你的托管地址>/addtv-spider.js","searchable":1,"changeable":1}
// 语法基线：ES2015，适配 QuickJS（不用 ?. / ?? / class 字段）
// 数据链路：MACCMS 静态页 -> 详情页 /dby_{id}.html 含全部线路分集 -> 播放页 /dplay_{id}-{sid}-{nid}.html 内嵌 player_aaaa.url

var HOST = 'https://addtv.cc';
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

var CATEGORIES = [
  { type_id: '1', type_name: '电影' },
  { type_id: '2', type_name: '电视剧' },
  { type_id: '3', type_name: '4k电影' },
  { type_id: '4', type_name: '1080电影' },
  { type_id: '5', type_name: '综艺节目' },
  { type_id: '21', type_name: '动漫' }
];

function get(url, postData) {
  try {
    var opt = {
      method: postData ? 'post' : 'get',
      headers: {
        'User-Agent': UA,
        'Referer': HOST + '/',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: 15000
    };
    if (postData) opt.data = postData;
    var r = req(url, opt);
    if (!r || String(r.code) !== '200' || !r.content) return '';
    return String(r.content);
  } catch (e) {
    return '';
  }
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
  if (url.charAt(0) === '/') return HOST + url;
  return HOST + '/' + url;
}

function parseCards(html) {
  var list = [];
  var seen = {};
  var ulRe = /<ul class="c2_list[^"]*"[^>]*>([\s\S]*?)<\/ul>/gi;
  var u;
  while ((u = ulRe.exec(html)) !== null) {
    var liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    var m;
    while ((m = liRe.exec(u[1])) !== null) {
      var block = m[1];
      var a = block.match(/<a\b[^>]*href=["']\/dby_(\d+)\.html["']\s+class=["']tcl-img["'][^>]*title=["']([^"']*)["']/i);
      if (!a) continue;
      if (seen[a[1]]) continue;
      var title = clean(a[2] || (block.match(/<div class="name[^"]*"[^>]*>[\s\S]*?<a[^>]*title=["']([^"']+)["']/i) || [])[1] || '');
      var pic = (block.match(/data-original=["']([^"']+)["']/i) || [])[1] || '';
      var rate = (block.match(/class=["']show_pf[^"']*["']>\s*([^<]+)/i) || [])[1] || '';
      var mark = (block.match(/class=["']tc_wz["']>\s*([^<]+)/i) || [])[1] || '';
      seen[a[1]] = 1;
      list.push({
        vod_id: a[1],
        vod_name: title || a[1],
        vod_pic: abs(pic),
        vod_remarks: (rate && rate !== '0') ? ('评分' + rate.trim()) : clean(mark)
      });
    }
  }
  return list;
}

function parseSearchCards(html) {
  var list = [];
  var seen = {};
  var re = /<div class="result_list">([\s\S]*?)(?=<div class="result_list">|<div class="pages"|<\/div>\s*<div class="recommended")/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var block = m[1];
    var a = block.match(/href="\/dby_(\d+)\.html"/);
    if (!a || seen[a[1]]) continue;
    var title = clean((block.match(/class="result_title">\s*<a[^>]*>([\s\S]*?)<\/a>/i) || [])[1] || '');
    var pic = (block.match(/data-original=["']([^"']+)["']/i) || [])[1] || '';
    var score = (block.match(/class="reuslt_score">\s*([^<]+)/i) || [])[1] || '';
    var detail = clean((block.match(/<ul class="result_detail">([\s\S]*?)<\/ul>/i) || [])[1] || '');
    var parts = detail.split(' ');
    var status = '';
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].indexOf('状态：') === 0) { status = parts[i].replace('状态：', ''); break; }
    }
    seen[a[1]] = 1;
    list.push({
      vod_id: a[1],
      vod_name: title || a[1],
      vod_pic: abs(pic),
      vod_remarks: status || (score ? '评分' + score.trim() : '')
    });
  }
  return list;
}

function pageCount(html) {
  var m = html.match(/<a[^>]*href=["']([^"']+)["'][^>]*>\s*尾页\s*<\/a>/i);
  if (!m) return 1;
  var p = m[1].match(/----------(\d+)---\.html$/) || m[1].match(/-(\d+)\.html$/);
  return p ? (parseInt(p[1], 10) || 1) : 1;
}

function unescapeJs(s) {
  return String(s || '').replace(/%u([0-9a-fA-F]{4})/g, function (_, h) {
    return String.fromCharCode(parseInt(h, 16));
  }).replace(/%([0-9a-fA-F]{2})/g, function (_, h) {
    return String.fromCharCode(parseInt(h, 16));
  });
}

function base64Decode(s) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var out = '';
  var str = String(s || '').replace(/[^A-Za-z0-9+/=]/g, '');
  for (var i = 0; i < str.length; i += 4) {
    var c1 = chars.indexOf(str.charAt(i));
    var c2 = chars.indexOf(str.charAt(i + 1));
    var c3 = chars.indexOf(str.charAt(i + 2));
    var c4 = chars.indexOf(str.charAt(i + 3));
    if (c1 < 0 || c2 < 0) break;
    out += String.fromCharCode((c1 << 2) | (c2 >> 4));
    if (c3 >= 0) out += String.fromCharCode(((c2 & 15) << 4) | (c3 >> 2));
    if (c4 >= 0) out += String.fromCharCode(((c3 & 3) << 6) | c4);
  }
  return out;
}

function decodePlayerUrl(url, encrypt) {
  var u = String(url || '');
  if (String(encrypt) === '1') u = unescapeJs(u);
  else if (String(encrypt) === '2') u = unescapeJs(base64Decode(u));
  // 站点混淆：https:// -> DF，. -> D（与同片其他线路明码地址比对验证）
  if (!/^https?:\/\//i.test(u) && /^DF/.test(u)) {
    u = 'https://' + u.slice(2).replace(/D/g, '.');
  }
  return u;
}

function excerpt(html, label) {
  var m = html.match(new RegExp('<p class="zy"[^>]*>[\\s\\S]{0,120}?' + label + '：([\\s\\S]*?)<\\/p>', 'i'));
  if (!m) m = html.match(new RegExp('<li>\\s*' + label + '：([\\s\\S]*?)<\\/li>', 'i'));
  return m ? clean(m[1]) : '';
}

export default {
  init: function (ext) {
    this.ext = ext || '';
  },

  home: function (filter) {
    var html = get(HOST + '/');
    return JSON.stringify({
      class: CATEGORIES,
      list: parseCards(html),
      page: 1,
      pagecount: 1,
      total: 0
    });
  },

  homeVod: function () {
    return JSON.stringify({ list: parseCards(get(HOST + '/')) });
  },

  category: function (tid, pg, filter, extend) {
    var page = parseInt(pg, 10) || 1;
    var url = page <= 1 ? HOST + '/t_' + tid + '.html' : HOST + '/t_' + tid + '-' + page + '.html';
    var html = get(url);
    return JSON.stringify({
      list: parseCards(html),
      page: page,
      pagecount: pageCount(html),
      total: 0
    });
  },

  detail: function (id) {
    var vid = String(id || '').replace(/\D/g, '');
    var html = get(HOST + '/dby_' + vid + '.html');
    if (!html) return JSON.stringify({ list: [] });

    var title = clean((html.match(/<h1[^>]*class="l"[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i) || [])[1] || '');
    if (!title) title = clean((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
    var pic = (html.match(/<div class="leftimg">[\s\S]*?data-original=["']([^"']+)["']/i) || [])[1] || '';
    var score = (html.match(/class="detail-rating-result[^"]*"[^>]*>\s*([^<]+)/i) || [])[1] || '';
    var desc = '';
    var dm = html.match(/简介：[\s\S]{0,160}?<span>([\s\S]*?)<\/span>/i) ||
             html.match(/class="reusltbox_info[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    if (dm) desc = clean(dm[1]);

    var names = {};
    var tre = /switch=["']tab_con_playlist_(\d+)["'][^>]*>\s*<a[^>]*>([^<]*)<\/a>/gi;
    var tm;
    while ((tm = tre.exec(html)) !== null) names[tm[1]] = clean(tm[2]);

    var groups = {};
    var sids = [];
    var lre = /href="\/dplay_(\d+)-(\d+)-(\d+)\.html"/g;
    var lm;
    while ((lm = lre.exec(html)) !== null) {
      var sid = lm[2];
      var nid = parseInt(lm[3], 10);
      if (!groups[sid]) { groups[sid] = []; sids.push(sid); }
      groups[sid].push({ nid: nid, url: '/dplay_' + lm[1] + '-' + sid + '-' + lm[3] + '.html' });
    }
    sids.sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10); });

    var froms = [];
    var urls = [];
    for (var i = 0; i < sids.length; i++) {
      var s = sids[i];
      var eps = groups[s];
      eps.sort(function (a, b) { return a.nid - b.nid; });
      froms.push(names[s] || ('线路' + s));
      var line = [];
      for (var j = 0; j < eps.length; j++) {
        line.push('第' + eps[j].nid + '集$' + eps[j].url);
      }
      urls.push(line.join('#'));
    }

    var vod = {
      vod_id: vid,
      vod_name: title || ('视频' + vid),
      vod_pic: abs(pic),
      vod_remarks: score ? ('评分' + score.trim()) : '',
      vod_actor: excerpt(html, '主演'),
      vod_content: desc,
      vod_play_from: froms.join('$$$'),
      vod_play_url: urls.join('$$$')
    };
    return JSON.stringify({ list: [vod] });
  },

  search: function (key, quick, pg) {
    var page = parseInt(pg, 10) || 1;
    var word = String(key || '').replace(/[\s\-]/g, '');
    var url = page <= 1
      ? HOST + '/search_' + encodeURIComponent(word) + '-------------.html'
      : HOST + '/search_' + encodeURIComponent(word) + '----------' + page + '---.html';
    var html = get(url);
    return JSON.stringify({
      list: parseSearchCards(html),
      page: page,
      pagecount: pageCount(html),
      total: 0
    });
  },

  play: function (flag, id, flags) {
    var path = String(id || '');
    if (path.charAt(0) !== '/') path = '/' + path;
    var html = get(HOST + path);
    var m = html.match(/var player_aaaa\s*=\s*(\{[\s\S]*?\})\s*<\/script>/i);
    if (!m) return JSON.stringify({ parse: 0, url: '', header: { 'User-Agent': UA } });
    var data;
    try { data = JSON.parse(m[1]); } catch (e) { return JSON.stringify({ parse: 0, url: '', header: { 'User-Agent': UA } }); }
    var url = decodePlayerUrl(data.url, data.encrypt);
    var direct = /\.m3u8(\?|$)/i.test(url) || /\.mp4(\?|$)/i.test(url);
    return JSON.stringify({
      parse: direct ? 0 : 1,
      url: url,
      header: { 'User-Agent': UA, 'Referer': HOST + '/' }
    });
  }
};
