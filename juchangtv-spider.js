// 光影TV / TVBox JS Spider —— 剧场tv (https://www.juchangtv.cc/)
// 用法：订阅配置 sites[] 增加一条
//   {"key":"juchangtv","name":"剧场tv","type":3,"api":"https://<你的托管地址>/juchangtv-spider.js","searchable":1,"changeable":1}
// 语法基线：ES2015，适配 QuickJS（不用 ?. / ?? / class 字段）
// 播放链路：详情页 -> 播放页 data-play-catalog -> /api/v2/vods/{vod}/play/ticket -> /api/v2/play/resolve

var HOST = 'https://www.juchangtv.cc';
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function get(url, ref) {
  try {
    var r = req(url, {
      method: 'get',
      headers: {
        'User-Agent': UA,
        'Referer': ref || HOST + '/',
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

function post(url, body, ref) {
  try {
    var r = req(url, {
      method: 'post',
      postType: 'json',
      data: body,
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/json',
        'Referer': ref || HOST + '/',
        'Origin': HOST
      },
      timeout: 15000
    });
    if (!r || !r.content) return null;
    return JSON.parse(String(r.content));
  } catch (e) {
    return null;
  }
}

function clean(s) {
  return String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').trim();
}

function attr(tag, name) {
  var m = String(tag || '').match(new RegExp(name + '="([^"]*)"', 'i'));
  return m ? m[1] : '';
}

function abs(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  if (url.charAt(0) === '/') return HOST + url;
  return HOST + '/' + url;
}

function vodId(url) {
  var m = String(url || '').match(/\/v\/(\d+)-/);
  return m ? m[1] : '';
}

function parseCards(html) {
  var list = [];
  var seen = {};
  var re = /<h3 class="vod-item-title[^"]*">\s*<a href="(\/v\/\d+-[^"]+\.html)" title="([^"]*)"/g;
  var m;
  while ((m = re.exec(html)) !== null) {
    var id = vodId(m[1]);
    if (!id || seen[id]) continue;
    seen[id] = true;
    var before = html.slice(Math.max(0, m.index - 1200), m.index);
    var coverAt = before.lastIndexOf('<div class="vod-item-cover">');
    var coverPart = coverAt >= 0 ? before.slice(coverAt) : before;
    var after = html.slice(m.index, m.index + 1200);
    var pic = (coverPart.match(/data-original="([^"]+)"/) || [])[1] || '';
    var status = (coverPart.match(/vod-item-status[^>]*title="([^"]*)"/) || [])[1] || '';
    var actor = (after.match(/vod-item-actor[^>]*title="([^"]*)"/) || [])[1] || '';
    list.push({
      vod_id: id,
      vod_name: clean(m[2]),
      vod_pic: abs(pic),
      vod_remarks: clean(status),
      vod_actor: clean(actor)
    });
  }
  return list;
}

function parseSearch(html) {
  var list = [];
  var re = /<div class="search-item[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>/g;
  var m;
  while ((m = re.exec(html)) !== null) {
    var block = m[1];
    var a = block.match(/<a class="search-item-cover" href="(\/v\/\d+-[^"]+\.html)"[^>]*>/);
    if (!a) continue;
    var pic = (block.match(/data-original="([^"]+)"/) || [])[1] || '';
    var title = (block.match(/<h3 class="search-item-title[^"]*">\s*<a[^>]*title="([^"]*)"/) || [])[1] || '';
    var year = (block.match(/<small[^>]*>(\d{4})<\/small>/) || [])[1] || '';
    var actor = (block.match(/<div class="search-item-actor[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '';
    var desc = (block.match(/<div class="search-item-desc[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '';
    list.push({
      vod_id: vodId(a[1]),
      vod_name: clean(title),
      vod_pic: abs(pic),
      vod_year: year,
      vod_actor: clean(actor).replace(/^主演：/, ''),
      vod_content: clean(desc).replace(/^简介：/, '')
    });
  }
  return list;
}

function parseClasses(html) {
  var classes = [];
  var filters = {};
  var re = /<dl class="index-type-item[^"]*"[^>]*>([\s\S]*?)<\/dl>/g;
  var m;
  while ((m = re.exec(html)) !== null) {
    var block = m[1];
    var c = block.match(/<dt[^>]*>\s*<a href="\/t\/(\d+)\/">([^<]+)<\/a>/);
    if (!c) continue;
    var tid = c[1];
    classes.push({ type_id: tid, type_name: clean(c[2]) });
    var group = {};
    var subRe = /<a[^>]*href="\/t\/\d+\/s\/\?([^"]+)"[^>]*>([^<]+)<\/a>/g;
    var s;
    while ((s = subRe.exec(block)) !== null) {
      var parts = s[1].split('&');
      for (var i = 0; i < parts.length; i++) {
        var kv = parts[i].split('=');
        if (kv.length !== 2 || kv[0] === 'style') continue;
        var key = decodeURIComponent(kv[0]);
        var val = decodeURIComponent(kv[1]);
        if (!group[key]) group[key] = [];
        var exists = false;
        for (var j = 0; j < group[key].length; j++) if (group[key][j].v === val) exists = true;
        if (!exists) group[key].push({ n: clean(s[2]), v: val });
      }
    }
    var arr = [];
    for (var k in group) if (Object.prototype.hasOwnProperty.call(group, k)) {
      arr.push({ key: k, name: k === 'class' ? '类型' : k === 'area' ? '地区' : k === 'year' ? '年份' : k, init: '全部', value: group[k] });
    }
    if (arr.length) filters[tid] = arr;
  }
  return { classes: classes, filters: filters };
}

function parseDetail(html, id) {
  var vod = {};
  vod.vod_id = id;
  var shareTitle = attr((html.match(/data-share-title="[^"]*"/) || [])[0], 'data-share-title');
  var title = clean((html.match(/<h1 class="detail-title">([\s\S]*?)<\/h1>/) || [])[1]);
  vod.vod_name = clean(shareTitle) || title;
  var coverBlock = (html.match(/<div class="detail-cover">([\s\S]*?)<\/div>\s*<\/div>/) || [])[1] || html;
  vod.vod_pic = abs((coverBlock.match(/data-original="([^"]+)"/) || [])[1] || '');
  vod.vod_content = clean((html.match(/<p class="vod-detail-desc[^"]*">([\s\S]*?)<\/p>/) || [])[1]).replace(/^简介：/, '');
  var metaRe = /<li class="detail-meta-item[^"]*">\s*<span class="detail-meta-label">([^<]+)<\/span>\s*<span class="detail-meta-value">([\s\S]*?)<\/span>/g;
  var mm;
  while ((mm = metaRe.exec(html)) !== null) {
    var label = clean(mm[1]);
    var val = clean(mm[2]);
    if (label === '导演') vod.vod_director = val;
    else if (label === '地区') vod.vod_area = val;
    else if (label === '上映时间') vod.vod_year = val;
    else if (label === '状态') vod.vod_remarks = val;
  }
  var tagBlock = (html.match(/<div class="detail-tag">([\s\S]*?)<\/div>/) || [])[1] || '';
  var tNames = [];
  var tRe = /<a[^>]*href="\/t\/\d+\/s\/\?class=([^"]*)"[^>]*>([^<]*)<\/a>/g;
  while ((mm = tRe.exec(tagBlock)) !== null) tNames.push(clean(mm[2]));
  if (tNames.length) vod.type_name = tNames.join(',');

  var tabRe = /data-target="#(ewave-playlist-panel-\d+)"[^>]*data-label="([^"]*)"/g;
  var tabs = [];
  while ((mm = tabRe.exec(html)) !== null) tabs.push({ panel: mm[1], label: clean(mm[2]) });
  var froms = [];
  var urls = [];
  for (var i = 0; i < tabs.length; i++) {
    var panelRe = new RegExp('id="' + tabs[i].panel + '"[^>]*>([\\s\\S]*?)<\\/ul>');
    var p = html.match(panelRe);
    if (!p) continue;
    var eps = [];
    var epRe = /<a[^>]*href="\/p\/(\d+)-(\d+)-(\d+)\.html"[^>]*>([^<]*)<\/a>/g;
    var em;
    while ((em = epRe.exec(p[1])) !== null) {
      var name = clean(em[4]).replace(/[$#]/g, '');
      eps.push(name + '$' + em[1] + '|' + em[2] + '|' + em[3]);
    }
    if (!eps.length) continue;
    froms.push(tabs[i].label || ('线路' + (i + 1)));
    urls.push(eps.join('#'));
  }
  if (froms.length) {
    vod.vod_play_from = froms.join('$$$');
    vod.vod_play_url = urls.join('$$$');
  }
  return vod;
}

function init(ext) {
  return '';
}

function home(filter) {
  var html = get(HOST + '/');
  var meta = parseClasses(html);
  var result = { class: meta.classes, filters: meta.filters, list: parseCards(html), page: 1, pagecount: 1, total: 0 };
  return JSON.stringify(result);
}

function homeVod() {
  return JSON.stringify({ list: parseCards(get(HOST + '/')) });
}

function category(tid, pg, filter, extend) {
  pg = String(pg || '1');
  var qs = [];
  if (extend && typeof extend === 'object') {
    for (var k in extend) if (Object.prototype.hasOwnProperty.call(extend, k) && extend[k] && extend[k] !== '全部') {
      qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(extend[k]));
    }
  }
  var url = qs.length ? HOST + '/t/' + tid + '/s/?' + qs.join('&') : HOST + '/t/' + tid + '/';
  if (pg !== '1') url += (qs.length ? '&' : '?') + 'page=' + pg;
  var html = get(url);
  var hasNext = html.indexOf('下一页') !== -1;
  return JSON.stringify({
    list: parseCards(html),
    page: Number(pg) || 1,
    pagecount: hasNext ? Math.max((Number(pg) || 1) + 1, 99) : (Number(pg) || 1),
    total: 0
  });
}

function detail(id) {
  var vod = String(id || '');
  var m = vod.match(/(\d+)/);
  if (!m) return JSON.stringify({ list: [] });
  vod = m[1];
  var html = get(HOST + '/v/' + vod + '-v.html');
  var item = parseDetail(html, vod);
  return JSON.stringify({ list: item.vod_name ? [item] : [] });
}

function search(key, quick, pg) {
  pg = String(pg || '1');
  var url = HOST + '/search?wd=' + encodeURIComponent(key) + '&scope=all&group=all';
  var html = get(url, HOST + '/');
  var totalMatch = html.match(/ewave-total">(\d+)</);
  return JSON.stringify({
    list: parseSearch(html),
    page: Number(pg) || 1,
    pagecount: 1,
    total: totalMatch ? Number(totalMatch[1]) : 0
  });
}

function play(flag, id, flags) {
  var parts = String(id || '').split('|');
  if (parts.length < 3) return JSON.stringify({ parse: 0, url: id, flag: flag || '' });
  var vod = parts[0], sid = parts[1], nid = parts[2];
  var playUrl = HOST + '/p/' + vod + '-' + sid + '-' + nid + '.html';
  var detailRef = HOST + '/v/' + vod + '-v.html';
  var html = get(playUrl, detailRef);
  var catMatch = html.match(/<script type="application\/json" data-play-catalog>([\s\S]*?)<\/script>/);
  if (!catMatch) return JSON.stringify({ parse: 1, url: playUrl, flag: flag || '' });
  var catalog = JSON.parse(catMatch[1]);
  var lines = catalog && catalog.lines ? catalog.lines : [];
  if (!lines.length) return JSON.stringify({ parse: 1, url: playUrl, flag: flag || '' });

  var line = null;
  var labels = (html.match(/data-line-labels="([^"]*)"/) || [])[1] || '';
  labels = labels.replace(/&quot;/g, '"');
  try {
    var labelArr = JSON.parse(labels);
    var target = labelArr[Number(sid) - 1];
    if (target) for (var i = 0; i < lines.length; i++) if (Number(lines[i].line_id) === Number(target.line_id)) { line = lines[i]; break; }
  } catch (e) {}
  if (!line) {
    for (var j = 0; j < lines.length; j++) {
      if (lines[j].source_label === flag || lines[j].play_from === flag) { line = lines[j]; break; }
    }
  }
  if (!line) line = lines[Number(sid) - 1] || lines[0];

  var ep = null;
  var eps = line.episodes || [];
  for (var k = 0; k < eps.length; k++) if (Number(eps[k].episode_no) === Number(nid)) { ep = eps[k]; break; }
  if (!ep) ep = eps[0];
  if (!ep) return JSON.stringify({ parse: 1, url: playUrl, flag: flag || '' });

  var ticket = post(HOST + '/api/v2/vods/' + vod + '/play/ticket', {
    vod_id: Number(vod),
    line_id: Number(line.line_id),
    url_id: Number(ep.url_id),
    source_vod_id: Number(line.source_vod_id || vod)
  }, playUrl);
  if (!ticket || ticket.code !== 0 || !ticket.data || !ticket.data.token) {
    return JSON.stringify({ parse: 1, url: playUrl, flag: flag || '' });
  }
  var resolved = post(HOST + '/api/v2/play/resolve', { token: ticket.data.token }, playUrl);
  if (!resolved || resolved.code !== 0 || !resolved.data || !resolved.data.play_url) {
    return JSON.stringify({ parse: 1, url: playUrl, flag: flag || '' });
  }
  return JSON.stringify({
    parse: 0,
    url: resolved.data.play_url,
    format: resolved.data.url_type === 'm3u8' ? 'application/x-mpegURL' : '',
    flag: flag || line.source_label || '',
    header: { 'User-Agent': UA }
  });
}

export default { init: init, home: home, homeVod: homeVod, category: category, detail: detail, search: search, play: play };
