// 光影TV / TVBox JS Spider —— PPnix (https://www.ppnix.com/cn/)
// 用法：订阅配置 sites[] 增加一条
//   {"key":"ppnix","name":"PPnix","type":3,"api":"https://<你的托管地址>/ppnix-spider.js","searchable":1,"changeable":1}
// 语法基线：ES2015，适配 QuickJS（不用 ?. / ?? / class 字段）
// 数据链路：静态 HTML 列表 -> 详情页内嵌 classid/infoid/sub/m3u8=[...] -> /info/m3u8/{infoid}/{param}.m3u8

var HOST = 'https://www.ppnix.com';
var HOME = HOST + '/cn/';
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function get(url) {
  try {
    var r = req(url, {
      method: 'get',
      headers: {
        'User-Agent': UA,
        'Referer': HOME,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: 15000
    });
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
    .replace(/&mdash;/g, '—').replace(/&hellip;/g, '…')
    .replace(/\s+/g, ' ').trim();
}

function abs(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  if (/^\/\//.test(url)) return 'https:' + url;
  if (url.charAt(0) === '/') return HOST + url;
  return HOME + url;
}

function enc(s) {
  return encodeURIComponent(String(s || ''));
}

function parseCards(html) {
  var list = [];
  var seen = {};
  var re = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var block = m[1];
    var a = block.match(/<a\b[^>]*href=["'](\/cn\/(?:movie|tv)\/(\d+)\.html)["']/i);
    if (!a || seen[a[2]]) continue;
    var href = a[1];
    var infoid = a[2];
    var tid = href.indexOf('/movie/') >= 0 ? '1' : '2';
    var h2 = block.match(/<h2\b[^>]*>[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i);
    var img = block.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
    var rate = ((block.match(/class=["']rate["']>\s*([^<]+)/i) || [])[1] || '').trim();
    var year = ((block.match(/class=["']orange["']>\s*([^<]+)/i) || [])[1] || '').trim();
    var title = clean(h2 ? h2[1] : ((block.match(/title=["']([^"']+)["']/i) || [])[1] || ''));
    if (!title) title = clean((block.match(/alt=["']([^"']+)["']/i) || [])[1] || '');
    seen[infoid] = 1;
    list.push({
      vod_id: tid + '-' + infoid,
      vod_name: title || infoid,
      vod_pic: abs(img ? img[1] : ''),
      vod_remarks: (rate && rate !== '0' ? '评分' + rate : (year || ''))
    });
  }
  return list;
}

function parseFilters(html, typeId) {
  var result = {};
  var re = /<dl><dt>\s*([^<]+?)\s*:?<\/dt><dd>([\s\S]*?)<\/dd><\/dl>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var name = clean(m[1]).replace(/:$/, '');
    var values = [];
    var are = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    var a;
    while ((a = are.exec(m[2])) !== null) {
      var label = clean(a[2]);
      if (!label || label === '全部') continue;
      var seg = a[1].match(new RegExp('/cn/(?:movie|tv)/([^/]+)\\.html'));
      if (!seg) continue;
      var parts = seg[1].split('-');
      var idx = name.indexOf('类型') >= 0 ? 0 : (name.indexOf('国家') >= 0 ? 1 : -1);
      if (idx < 0 || !parts[idx]) continue;
      values.push({ n: label, v: parts[idx] });
    }
    if (values.length) {
      result[name.indexOf('类型') >= 0 ? 'genre' : 'country'] = {
        key: name.indexOf('类型') >= 0 ? 'genre' : 'country',
        name: name,
        init: '全部',
        value: values
      };
    }
  }
  return result;
}

function filterToArray(filters) {
  var arr = [];
  for (var k in filters) if (filters.hasOwnProperty(k)) arr.push(filters[k]);
  return arr;
}

function pageCount(html) {
  var m = html.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>\s*尾页\s*<\/a>/i);
  if (!m) return 1;
  var href = m[1];
  var p = href.match(/---(\d+)-\.html$/);
  if (p) return parseInt(p[1], 10) + 1;
  p = href.match(/-(\d+)-\.html$/);
  return p ? (parseInt(p[1], 10) + 1) : 1;
}

function categoryUrl(tid, pg, extend) {
  var seg = tid === '2' ? 'tv' : 'movie';
  var e = extend || {};
  var genre = e.genre && e.genre !== '全部' ? String(e.genre) : '';
  var country = e.country && e.country !== '全部' ? String(e.country) : '';
  var page = Math.max(0, (parseInt(pg, 10) || 1) - 1);
  return HOME + seg + '/' + genre + '-' + country + '--' + page + '-.html';
}

function parseMeta(html) {
  var m = html.match(/<script>\s*classid\s*=\s*(\d+)\s*;\s*classurl\s*=\s*['"]([^'"]+)['"]\s*;\s*infoid\s*=\s*(\d+)\s*;\s*sub\s*=\s*['"]([^'"]*)['"]\s*;\s*m3u8\s*=\s*\[([^\]]*)\]\s*<\/script>/i);
  if (!m) return null;
  var params = [];
  var re = /['"]([^'"]+)['"]/g;
  var p;
  while ((p = re.exec(m[5])) !== null) params.push(p[1]);
  return {
    classid: m[1],
    classurl: m[2],
    infoid: m[3],
    sub: m[4],
    params: params
  };
}

function excerpt(html, label) {
  var re = new RegExp('<div class="product-excerpt">\\s*' + label + '：([\\s\\S]*?)<\\/div>', 'i');
  var m = html.match(re);
  return m ? clean(m[1]) : '';
}

function m3u8Url(infoid, param) {
  return HOST + '/info/m3u8/' + infoid + '/' + enc(param) + '.m3u8';
}

function buildVod(html, infoid, tid) {
  var meta = parseMeta(html);
  if (!meta) return null;
  var realTid = meta.classurl.indexOf('tv') >= 0 ? '2' : '1';
  var title = '';
  var year = '';
  var h1 = html.match(/<h1\b[^>]*class=["'][^"']*product-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
  if (h1) {
    year = (h1[1].match(/\((\d{4})\)/) || [])[1] || '';
    title = clean(h1[1].split('<span')[0]);
  }
  if (!title) title = clean((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s*-\s*PPnix\s*$/i, '');
  if (!year) year = (title.match(/\((\d{4})\)/) || [])[1] || '';
  var pic = '';
  var img = html.match(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*class=["'][^"']*thumb[^"']*["']/i);
  if (!img) {
    var imgRe = /<img\b([^>]*)>/gi;
    var t;
    while ((t = imgRe.exec(html)) !== null) {
      if (/class=["'][^"']*thumb[^"']*["']/i.test(t[1])) {
        pic = (t[1].match(/\bsrc=["']([^"']+)["']/i) || [])[1] || '';
        break;
      }
    }
  } else pic = img[1];
  var rate = (html.match(/class=["']rate["']>\s*([^<]+)/i) || [])[1] || '';
  var eps = [];
  for (var i = 0; i < meta.params.length; i++) {
    var param = meta.params[i];
    var name = realTid === '2' ? ('第' + param + '集') : param;
    eps.push(name + '$' + m3u8Url(meta.infoid, param));
  }
  return {
    vod_id: realTid + '-' + meta.infoid,
    vod_name: title || ('PPnix ' + meta.infoid),
    vod_pic: abs(pic),
    vod_remarks: (rate && rate.trim() !== '0') ? ('评分' + rate.trim()) : '',
    vod_year: year,
    vod_area: excerpt(html, '国家'),
    vod_director: excerpt(html, '导演'),
    vod_actor: excerpt(html, '主演'),
    vod_content: excerpt(html, '简介'),
    vod_play_from: 'PPnix',
    vod_play_url: eps.join('#')
  };
}

export default {
  init: function (ext) {
    this.ext = ext || '';
  },

  home: function (filter) {
    var html = get(HOME);
    var movieHtml = get(HOME + 'movie/');
    var tvHtml = get(HOME + 'tv/');
    var filters = {
      '1': filterToArray(parseFilters(movieHtml, '1')),
      '2': filterToArray(parseFilters(tvHtml, '2'))
    };
    return JSON.stringify({
      class: [{ type_id: '1', type_name: '电影' }, { type_id: '2', type_name: '电视剧' }],
      filters: filters,
      list: parseCards(html),
      page: 1,
      pagecount: 1,
      total: 0
    });
  },

  homeVod: function () {
    return JSON.stringify({ list: parseCards(get(HOME)) });
  },

  category: function (tid, pg, filter, extend) {
    var url = categoryUrl(tid === '2' ? '2' : '1', pg, extend);
    var html = get(url);
    return JSON.stringify({
      list: parseCards(html),
      page: parseInt(pg, 10) || 1,
      pagecount: pageCount(html),
      total: 0
    });
  },

  detail: function (id) {
    var parts = String(id || '').split('-');
    var tid = parts.length > 1 ? parts[0] : '1';
    var infoid = parts.length > 1 ? parts[1] : parts[0];
    var path = tid === '2' ? '/cn/tv/' : '/cn/movie/';
    var html = get(HOST + path + infoid + '.html');
    var vod = buildVod(html, infoid, tid);
    if (!vod && tid === '1') {
      html = get(HOST + '/cn/tv/' + infoid + '.html');
      vod = buildVod(html, infoid, '2');
    }
    return JSON.stringify({ list: vod ? [vod] : [] });
  },

  search: function (key, quick, pg) {
    var page = parseInt(pg, 10) || 1;
    var word = String(key || '').replace(/-/g, ' ');
    var url = page <= 1
      ? HOME + 'search/' + enc(word) + '--.html'
      : HOME + 'search/' + enc(word) + '-' + (page - 1) + '-.html';
    var html = get(url);
    return JSON.stringify({
      list: parseCards(html),
      page: page,
      pagecount: pageCount(html),
      total: 0
    });
  },

  play: function (flag, id, flags) {
    return JSON.stringify({
      parse: 0,
      url: id,
      header: { 'User-Agent': UA },
      format: 'application/x-mpegURL'
    });
  }
};
