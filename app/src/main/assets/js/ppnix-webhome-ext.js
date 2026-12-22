// 光影TV WebHome 扩展 - PPnix 精选（末尾板块）
// 导入：设置 → 增强功能 → WebHome 扩展 → 新增 → 代码（粘贴全文）或 文件（选本文件）
// 匹配范围：正则 .* （或勾选当前 WebHome 首页站点）
// 效果：原 WebHome 首页完全保留，仅在「链接播放」之后、页脚之前追加一个与首页同风格的
//       「PPnix 精选」板块（section-title + 工具栏 + 横向海报 rail），不浮动、不遮挡
//      若直接打开 ppnix 页面，则在详情页注入同配色「▶ 光影TV 播放」工具栏
// 兼容：ES2017 语法基线，适配旧电视 WebView
(function () {
  var ID = "gy-ppnix-native";
  var ORIGIN = "https://www.ppnix.com";
  var HOME = ORIGIN + "/cn/";
  var SECTION_ID = "gy-ppnix-section";
  var ENABLE_HOME_SECTION = true;
  var TABS = [
    { text: "热门", path: "/cn/" },
    { text: "电影", path: "/cn/movie/" },
    { text: "剧集", path: "/cn/tv/" }
  ];
  var onPpnix = /^(www\.)?ppnix\.com$/i.test(location.hostname);

  function log() {
    var args = Array.prototype.slice.call(arguments);
    if (typeof GM_log === "function") GM_log.apply(null, args);
    else if (window.console && console.log) console.log.apply(console, ["[fm-ext] " + ID].concat(args));
  }

  function toast(msg) {
    try {
      if (window.fm && fm.ext && typeof fm.ext.toast === "function") fm.ext.toast(msg);
    } catch (e) {}
    log(msg);
  }

  function whenFm() {
    if (window.fm) return Promise.resolve(window.fm);
    return new Promise(function (resolve) {
      window.addEventListener("fmsdk", function () { resolve(window.fm); }, { once: true });
    });
  }

  function res(url) {
    if (url && window.fm && typeof window.fm.res === "function") {
      try { return window.fm.res(url); } catch (e) { return url; }
    }
    return url;
  }

  function absUrl(path) {
    if (/^https?:\/\//i.test(path)) return path;
    if (path.charAt(0) === "/") return ORIGIN + path;
    return HOME + path;
  }

  function reqHtml(url) {
    return whenFm().then(function (fm) {
      return fm.req(absUrl(url), { method: "GET", headers: { Referer: HOME }, timeout: 20 });
    }).then(function (r) {
      if (!r || !r.ok || !r.body) throw new Error((r && r.error) || ("HTTP " + (r && r.status)));
      return String(r.body);
    });
  }

  function decodeEntities(s) {
    return String(s || "")
      .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&nbsp;/g, " ");
  }

  function stripTags(s) {
    return decodeEntities(String(s || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).trim();
  }

  function parseMeta(html) {
    var infoid = (html.match(/\binfoid\s*=\s*(\d+)/i) || [])[1] || "";
    var classid = (html.match(/\bclassid\s*=\s*(\d+)/i) || [])[1] || "";
    var sub = (html.match(/\bsub\s*=\s*'([^']*)'/i) || [])[1] || "";
    var raw = (html.match(/\bm3u8\s*=\s*\[([^\]]*)\]/i) || [])[1] || "";
    var params = [];
    var re = /['"]([^'"]+)['"]/g;
    var m;
    while ((m = re.exec(raw)) !== null) params.push(m[1]);
    return { infoid: infoid, classid: classid, sub: sub, params: params };
  }

  function parseDetail(html, pageUrl) {
    var meta = parseMeta(html);
    var title = "";
    var mTitle = html.match(/<h1\b[^>]*class=["'][^"']*product-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
    if (mTitle) title = stripTags(mTitle[1].split("<span")[0]);
    if (!title) title = stripTags((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/\s*-\s*PPnix\s*$/i, "");
    if (!title) title = pageUrl || "PPnix 影片";

    var pic = "";
    var imgRe = /<img\b([^>]*)>/gi;
    var imgTag;
    while ((imgTag = imgRe.exec(html)) !== null) {
      if (/class=["'][^"']*thumb[^"']*["']/i.test(imgTag[1])) {
        pic = (imgTag[1].match(/\bsrc=["']([^"']+)["']/i) || [])[1] || "";
        break;
      }
    }
    if (pic && !/^https?:\/\//i.test(pic)) pic = absUrl(pic);
    var rate = (html.match(/class=["']rate["']>\s*([^<]+)/i) || [])[1] || "";
    return {
      infoid: meta.infoid, classid: meta.classid, sub: meta.sub, params: meta.params,
      title: title, pic: pic, rate: rate.trim(), pageUrl: pageUrl
    };
  }

  function parseList(html) {
    var items = [];
    var seen = {};
    var liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    var m;
    while ((m = liRe.exec(html)) !== null) {
      var block = m[1];
      var href = (block.match(/<a\b[^>]*href=["'](\/cn\/(?:movie|tv)\/\d+\.html)["']/i) || [])[1] || "";
      if (!href || seen[href]) continue;
      var t = block.match(/<h2\b[^>]*>\s*<a\b[^>]*>([\s\S]*?)<\/a>/i);
      var title = t ? stripTags(t[1]) : "";
      var pic = (block.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i) || [])[1] || "";
      if (!title) title = decodeEntities((block.match(/<img\b[^>]*alt=["']([^"']*)["']/i) || [])[1] || "").trim();
      if (!title) title = (block.match(/title=["']([^"']+)["']/i) || [])[1] || "";
      var rate = (block.match(/class=["']rate["']>\s*([^<]+)/i) || [])[1] || "";
      seen[href] = 1;
      items.push({ href: href, title: title || href, pic: absUrl(pic), rate: rate.trim() });
      if (items.length >= 60) break;
    }
    return items;
  }

  function m3u8Url(infoid, param) {
    return ORIGIN + "/info/m3u8/" + infoid + "/" + encodeURIComponent(param) + ".m3u8";
  }

  function playDetail(detail, param) {
    if (!detail || !detail.infoid || !detail.params.length) {
      toast("未找到可播放线路");
      return Promise.resolve(false);
    }
    var fm = window.fm;
    if (!fm) { toast("App 能力未就绪"); return Promise.resolve(false); }
    var eps = detail.params.map(function (p) {
      return { name: p, url: m3u8Url(detail.infoid, p), format: "application/x-mpegURL" };
    });
    var task;
    if (eps.length === 1) {
      task = fm.play(eps[0].url, detail.title, { pic: detail.pic, wallPic: detail.pic });
    } else {
      task = fm.vodInline({
        vod_id: "ppnix-" + detail.infoid,
        vod_name: detail.title,
        vod_pic: detail.pic,
        vod_play_from: "PPnix",
        mark: param || eps[0].name,
        episodes: eps
      });
    }
    return Promise.resolve(task).then(function () {
      toast("已推送到光影TV：" + detail.title);
      return true;
    }).catch(function (err) {
      toast("播放推送失败：" + (err && err.message ? err.message : err));
      return false;
    });
  }

  function tvMode() {
    return !!(window.fongmiClient && window.fongmiClient.isLeanback);
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    if (tag === "button") n.setAttribute("tabindex", "0");
    return n;
  }

  function tvKey(node, fn) {
    node.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.keyCode === 13 || e.keyCode === 23) {
        e.preventDefault();
        e.stopPropagation();
        node.click();
      }
    });
  }

  function injectStyle() {
    var css = ""
      /* ppnix 页面工具栏：同首页深蓝配色 */
      + ".gy-ppnix-bar{display:flex;flex-wrap:wrap;align-items:center;margin:12px 0;padding:10px 14px;"
      + "background:rgba(9,24,52,.75);border:1px solid rgba(120,190,255,.24);border-radius:12px;}"
      + ".gy-ppnix-bar button{padding:9px 18px;color:#fff;font-size:14px;font-weight:600;cursor:pointer;"
      + "border:1px solid rgba(120,190,255,.35);border-radius:999px;background:linear-gradient(135deg,#2E9BFF,#1B6FD1);}"
      + ".gy-ppnix-bar button.gy-sub{color:#A9CCEF;font-weight:400;background:rgba(10,30,60,.45);border-color:rgba(120,180,240,.28);}"
      + ".gy-ppnix-bar button:focus{outline:2px solid #4FC3F7;outline-offset:2px;}"
      + ".gy-ppnix-bar .gy-tv-hint{font-size:12px;color:#6F93BD;margin-left:8px;}"
      + ".gy-ppnix-eps{display:none;width:100%;flex-wrap:wrap;padding-top:8px;}"
      + ".gy-ppnix-eps.gy-show{display:flex;}"
      + ".gy-ppnix-eps button{margin:0 8px 8px 0;min-width:48px;padding:7px 12px;font-weight:400;}"
      /* 首页末尾板块：仅补首页 class 未覆盖的搜索输入框，其余全部复用首页样式 */
      + "#" + SECTION_ID + " .gy-kw{flex:1 1 220px;min-width:160px;height:30px;padding:0 12px;"
      + "font-size:12px;line-height:1;color:#E6F2FF;background:rgba(4,14,34,.85);"
      + "border:1px solid rgba(120,180,240,.3);border-radius:8px;outline:none;}"
      + "#" + SECTION_ID + " .gy-kw::placeholder{color:#6F93BD;}"
      + "#" + SECTION_ID + " .gy-kw:focus{outline:2px solid #4FC3F7;}"
      + "#" + SECTION_ID + " .gy-more-list{display:flex;flex-wrap:wrap;}"
      + "#" + SECTION_ID + " .gy-more-list .ctl-btn{margin:0 8px 8px 0;font-size:13px;max-width:220px;"
      + "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}";
    var style = document.createElement("style");
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  // ---------- ppnix 页面：详情页工具栏 ----------
  function hookPopup() {
    var rawOpen = window.open;
    window.open = function (url) {
      var s = String(url || "");
      if (/^https?:\/\//i.test(s) && !/ppnix\.com/i.test(s)) {
        log("blocked external popup:", s);
        return null;
      }
      return rawOpen.apply(window, arguments);
    };
  }

  function scanPpnixPage() {
    if (!onPpnix) return;
    var html = document.documentElement.innerHTML;
    if (!/\binfoid\s*=\s*\d+/i.test(html)) return;
    var detail = parseDetail(html, location.href);
    var host = document.querySelector(".playlists") || document.querySelector(".article-content") || document.body;
    if (!host) return;
    var bar = document.getElementById("gy-ppnix-bar");
    if (bar && bar.getAttribute("data-infoid") === detail.infoid) return;
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
    bar = el("div", "gy-ppnix-bar");
    bar.id = "gy-ppnix-bar";
    bar.setAttribute("data-infoid", detail.infoid);

    var main = el("button", "", "▶ 光影TV 播放" + (detail.params.length > 1 ? "（" + detail.params.length + " 集）" : ""));
    main.onclick = function () { playDetail(detail, detail.params[0]); };
    tvKey(main, function () { main.click(); });
    bar.appendChild(main);

    if (detail.params.length > 1) {
      var eps = el("div", "gy-ppnix-eps");
      detail.params.forEach(function (p) {
        var b = el("button", "", p);
        b.onclick = function () { playDetail(detail, p); };
        tvKey(b, function () { b.click(); });
        eps.appendChild(b);
      });
      var toggle = el("button", "gy-sub", "选集");
      toggle.onclick = function () {
        var shown = eps.classList.contains("gy-show");
        if (shown) eps.classList.remove("gy-show");
        else eps.classList.add("gy-show");
        toggle.textContent = shown ? "选集" : "收起选集";
      };
      tvKey(toggle, function () { toggle.click(); });
      bar.appendChild(toggle);
      bar.appendChild(eps);
    }
    var hint = el("span", "gy-tv-hint", tvMode() ? "遥控器 OK 键播放" : "点击直接调用 App 播放器");
    bar.appendChild(hint);
    host.parentNode.insertBefore(bar, host);
    log("ppnix toolbar injected:", detail.infoid, detail.params.length);
  }

  // ---------- WebHome 首页末尾：复用首页样式的「PPnix 精选」板块 ----------
  function buildSection() {
    if (document.getElementById(SECTION_ID)) return;
    var wrap = el("div", "");
    wrap.id = SECTION_ID;

    // 标题：与首页 .section-title 完全同构
    var h2 = el("h2", "section-title");
    h2.appendChild(el("span", "", "PPnix 精选"));
    var tag = el("span", "src-tag", "加载中");
    h2.appendChild(tag);
    wrap.appendChild(h2);

    // 工具栏：与 TMDB 热门的 .rec-toolbar 同构
    var tools = el("div", "rec-toolbar");
    var tabBox = el("div", "board-tabs");
    var tabBtns = [];
    TABS.forEach(function (t, i) {
      var b = el("button", i === 0 ? "on" : "", t.text);
      b.setAttribute("type", "button");
      b.onclick = function () { setActive(i); load(t.path, t.text); };
      tvKey(b, function () { b.click(); });
      tabBtns.push(b);
      tabBox.appendChild(b);
    });
    tools.appendChild(tabBox);

    var input = document.createElement("input");
    input.type = "text";
    input.className = "gy-kw";
    input.placeholder = "搜索 PPnix 影片…";
    input.setAttribute("autocomplete", "off");
    tools.appendChild(input);

    var go = el("button", "ctl-btn", "搜索");
    go.setAttribute("type", "button");
    tools.appendChild(go);

    var more = el("button", "ctl-btn", "全部 ▾");
    more.setAttribute("type", "button");
    tools.appendChild(more);
    wrap.appendChild(tools);

    // 折叠的全部列表：复用首页 .cfg-panel
    var morePanel = el("div", "cfg-panel");
    morePanel.style.display = "none";
    wrap.appendChild(morePanel);

    // 海报横向轨道：与首页 .rail 完全同构
    var rail = el("section", "rail");
    rail.appendChild(el("div", "empty", "正在加载 PPnix 影片…"));
    wrap.appendChild(rail);

    var footer = document.querySelector(".footer") || document.querySelector("main.app > .footer");
    if (footer && footer.parentNode) footer.parentNode.insertBefore(wrap, footer);
    else {
      var app = document.querySelector("main.app") || document.querySelector("main") || document.body;
      app.appendChild(wrap);
    }

    var state = { seq: 0, items: [], path: "/cn/", label: "热门", busy: false };

    function setActive(idx) {
      for (var i = 0; i < tabBtns.length; i += 1) tabBtns[i].className = (i === idx) ? "on" : "";
    }

    function toggleMore(force) {
      var show = typeof force === "boolean" ? force : (morePanel.style.display !== "block");
      morePanel.style.display = show ? "block" : "none";
      more.textContent = show ? "收起 ▴" : "全部 ▾";
      if (show) renderMore();
    }

    function renderMore() {
      morePanel.textContent = "";
      if (!state.items.length) {
        morePanel.appendChild(el("span", "hint", "暂无可显示的影片"));
        return;
      }
      var box = el("div", "gy-more-list");
      state.items.forEach(function (item) {
        var b = el("button", "ctl-btn", item.title + (item.rate && item.rate !== "0" ? " · " + item.rate : ""));
        b.setAttribute("type", "button");
        b.title = item.title;
        b.onclick = function () { openItem(item); };
        tvKey(b, function () { b.click(); });
        box.appendChild(b);
      });
      morePanel.appendChild(box);
    }

    function renderRail(items) {
      rail.textContent = "";
      if (!items || !items.length) {
        rail.appendChild(el("div", "empty", "没有找到影片"));
        return;
      }
      items.forEach(function (item) {
        var card = el("article", "poster");
        card.setAttribute("tabindex", "0");
        var thumb = el("div", "thumb");
        if (item.pic) {
          var img = document.createElement("img");
          img.src = res(item.pic);
          img.alt = "";
          img.setAttribute("referrerpolicy", "no-referrer");
          img.onerror = function () {
            var ph = el("div", "ph", item.title.charAt(0));
            thumb.textContent = "";
            thumb.appendChild(ph);
          };
          thumb.appendChild(img);
        } else {
          thumb.appendChild(el("div", "ph", item.title.charAt(0)));
        }
        if (item.rate && item.rate !== "0") {
          thumb.appendChild(el("span", "score", "★ " + item.rate));
        }
        card.appendChild(thumb);
        card.appendChild(el("div", "name", item.title));
        card.onclick = function () { openItem(item); };
        tvKey(card, function () { card.click(); });
        rail.appendChild(card);
      });
    }

    function openItem(item) {
      if (state.busy) return;
      state.busy = true;
      tag.textContent = "读取中…";
      reqHtml(item.href).then(function (html) {
        state.busy = false;
        tag.textContent = state.label + " · " + state.items.length + " 部";
        var d = parseDetail(html, absUrl(item.href));
        if (!d.infoid || !d.params.length) { toast("未找到可播放线路"); return; }
        d.pic = d.pic || item.pic;
        playDetail(d, d.params[0]);
      }).catch(function (err) {
        state.busy = false;
        tag.textContent = "离线";
        toast("读取失败：" + (err && err.message ? err.message : err));
      });
    }

    function load(path, label) {
      var my = ++state.seq;
      state.path = path;
      state.label = label;
      tag.textContent = "加载中";
      reqHtml(path).then(function (html) {
        if (my !== state.seq) return;
        var items = parseList(html);
        state.items = items;
        renderRail(items.slice(0, 14));
        tag.textContent = label + " · " + items.length + " 部";
        if (morePanel.style.display === "block") renderMore();
      }).catch(function (err) {
        if (my !== state.seq) return;
        rail.textContent = "";
        rail.appendChild(el("div", "empty", "PPnix 暂不可用"));
        tag.textContent = "离线";
        log("load failed:", err);
      });
    }

    function doSearch() {
      var kw = input.value.replace(/^\s+|\s+$/g, "");
      if (!kw) { toast("请输入搜索关键词"); return; }
      setActive(-1);
      load("/cn/search/" + encodeURIComponent(kw) + "--.html", "搜索：" + kw);
    }

    go.onclick = doSearch;
    tvKey(go, function () { go.click(); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.keyCode === 13) { e.preventDefault(); doSearch(); }
    });
    more.onclick = function () { toggleMore(); };
    tvKey(more, function () { more.click(); });

    load("/cn/", "热门");
  }

  function schedule(fn) {
    clearTimeout(schedule.timer);
    schedule.timer = setTimeout(fn, 150);
  }

  function init() {
    if (!onPpnix && !ENABLE_HOME_SECTION) {
      log("inactive on non-ppnix page:", location.href);
      return;
    }
    injectStyle();
    log("ready", location.href, "onPpnix=" + onPpnix);
    if (onPpnix) {
      hookPopup();
      scanPpnixPage();
      if (typeof MutationObserver === "function") {
        new MutationObserver(function () { schedule(scanPpnixPage); })
          .observe(document.documentElement, { childList: true, subtree: true });
      }
      window.addEventListener("fmurlchange", function () { schedule(scanPpnixPage); });
      window.addEventListener("popstate", function () { schedule(scanPpnixPage); });
    } else {
      buildSection();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
