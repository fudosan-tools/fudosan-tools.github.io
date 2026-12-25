/* 査定β版：ページの中で PDF を作る（2026-12-09 SHUさん「印刷ボタン反応しない」→ ホーム画面のアイコンから開いている）
   iPhone の「ホーム画面に追加」したアイコンの画面では window.print() が無視される（印刷の画面も出ない・知らせも来ない）。
   そこで、印刷用の見た目（satei.css の @media print）を画面に当てた写しを見えない所に作り、ページごとに絵にして A4 の PDF に並べる。
   できた PDF は iPhone の「共有」から「プリント」「ファイルに保存」ができる。
   部品：../共通/vendor/ の html2canvas-pro（画面を絵にする）と jspdf（PDF にする）。使うときだけ読む。 */
(function () {
  "use strict";
  var ME = document.currentScript ? document.currentScript.src : location.href;
  var VENDOR = new URL("../共通/vendor/", ME).href;
  var MM = 25.4 / 96;                       // 画面の 1px は 0.2646mm
  var REP = { x: 15, y: 18, w: 180, h: 263 }; // 調査資料の紙の中身の枠（@page の余白 18/15/16mm）
  var GS = { x: 8, y: 8, w: 194, h: 281 };    // 物件概要書の紙（@page gs の余白 8mm）
  var REP_ZOOM = 0.86;                        // 章は印刷で 0.86 倍（satei.css と同じ）
  var W = Math.round(REP.w / MM / REP_ZOOM);  // 写しの横幅（px）＝ 180mm を 0.86 倍で割った幅

  function loadScript(src) {
    return new Promise(function (ok, ng) {
      var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = function () { ng(new Error("部品を読めませんでした：" + src)); };
      document.head.appendChild(s);
    });
  }
  function libs() {
    var p = Promise.resolve();
    if (typeof window.html2canvas !== "function") p = p.then(function () { return loadScript(VENDOR + "html2canvas-pro.min.js"); });
    if (!(window.jspdf && window.jspdf.jsPDF)) p = p.then(function () { return loadScript(VENDOR + "jspdf.umd.min.js"); });
    return p;
  }

  // 印刷の決まりを画面に当てる：print → all、画面だけの決まり（screen）と Safari 用の印刷の調整 → 使わない、zoom → 外す（幅で合わせる）
  function tx(css) {
    return css
      .replace(/@media\s+print\s+and\s*\([^)]*\)/g, "@media not all")
      .replace(/@media\s+print\s*,\s*\([^)]*\)/g, "@media all")
      .replace(/@media\s+print\b/g, "@media all")
      .replace(/@media\s+screen\b(\s+and\s*\([^)]*\))*/g, "@media not all")
      .replace(/(^|[;{\s])zoom\s*:\s*[^;}]+;?/g, "$1");
  }
  function absUrls(css, base) {
    return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, function (m, q, u) {
      if (/^(data:|https?:|#)/.test(u)) return m;
      try { return "url(" + q + new URL(u, base).href + q + ")"; } catch (e) { return m; }
    });
  }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;"); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // 見えない所に、印刷の見た目の写しを作る
  function buildFrame(mode) {
    var nodes = Array.prototype.slice.call(document.querySelectorAll('link[rel="stylesheet"], style'));
    return Promise.all(nodes.map(function (n) {
      if (n.tagName === "STYLE") return Promise.resolve({ t: tx(n.textContent) });
      var u = new URL(n.href, location.href);
      if (u.origin !== location.origin) return Promise.resolve({ href: u.href });
      return fetch(u.href).then(function (r) { return r.text(); }).then(function (t) { return { t: absUrls(tx(t), u.href) }; });
    })).then(function (parts) {
      var root = document.documentElement.cloneNode(true);
      Array.prototype.forEach.call(root.querySelectorAll('script, link, style, #printGuide, #pdfPanel, iframe'), function (n) { n.remove(); });
      Array.prototype.forEach.call(root.querySelectorAll("details"), function (d) { d.setAttribute("open", ""); });
      // 画面の中の絵（canvas）は、写すと白くなるので画像に置きかえる
      var cvs = document.querySelectorAll("canvas"), ccl = root.querySelectorAll("canvas");
      Array.prototype.forEach.call(cvs, function (c, i) { try { var im = document.createElement("img"); im.src = c.toDataURL("image/png"); im.style.cssText = c.style.cssText; im.width = c.width; im.height = c.height; if (ccl[i]) ccl[i].replaceWith(im); } catch (e) {} });
      // 画面で縮めて見せている概要書の紙は、原寸にもどす（縮めたままだと、絵にしたとき白い字が消えた）
      Array.prototype.forEach.call(root.querySelectorAll(".gs-stage, .gs-sheet"), function (n) { n.classList.remove("small", "zoom"); n.style.transform = ""; n.style.height = ""; n.style.margin = ""; });
      var body = root.querySelector("body");
      if (mode === "gs") body.setAttribute("data-print", "gs"); else body.removeAttribute("data-print");
      var attrs = "";
      Array.prototype.forEach.call(document.documentElement.attributes, function (a) { if (a.name !== "data-theme") attrs += " " + a.name + '="' + esc(a.value) + '"'; });
      attrs += ' data-theme="light"';
      var head = '<meta charset="utf-8"><base href="' + esc(location.href) + '">' + parts.map(function (p) { return p.href ? '<link rel="stylesheet" href="' + esc(p.href) + '">' : "<style>" + p.t + "</style>"; }).join("")
        + "<style>html,body{margin:0;width:" + W + "px;background:#fff}"
        // 画面の文字の詰め（かなと記号の間）をやめる：絵にする部品は詰めを知らず、「（」「・」が次の字と重なるため
        + "*{font-kerning:none !important;font-feature-settings:normal !important}" + (window.__sxPdfCss || "") + "</style>";
      var ifr = document.createElement("iframe");
      ifr.setAttribute("aria-hidden", "true"); ifr.tabIndex = -1;
      ifr.style.cssText = "position:absolute;left:-30000px;top:0;width:" + W + "px;height:1600px;border:0;";
      document.body.appendChild(ifr);
      var d = ifr.contentDocument;
      d.open(); d.write("<!DOCTYPE html><html" + attrs + "><head>" + head + "</head>" + body.outerHTML + "</html>"); d.close();
      return settle(ifr).then(function () { return ifr; });
    });
  }
  function settle(ifr) {
    var d = ifr.contentDocument;
    var links = Array.prototype.slice.call(d.querySelectorAll('link[rel="stylesheet"]'));
    var imgs = Array.prototype.slice.call(d.images);
    var one = function (el, ev) { return new Promise(function (r) { if ((el.tagName === "IMG" && el.complete) || (el.tagName === "LINK" && el.sheet)) return r(); el.addEventListener("load", r, { once: true }); el.addEventListener("error", r, { once: true }); setTimeout(r, 6000); }); };
    return Promise.all(links.map(one).concat(imgs.map(one)))
      .then(function () { return d.fonts && d.fonts.ready ? Promise.race([d.fonts.ready, wait(4000)]) : null; })
      .then(function () { return wait(250); });
  }

  // ページの区切り：印刷の決まりで「ここから新しい紙」（break-before/after: page）になる所
  function pages(ifr, mode) {
    var d = ifr.contentDocument, win = ifr.contentWindow, body = d.body;
    var top = function (el) { return el.getBoundingClientRect().top + win.scrollY; };
    var bot = function (el) { return el.getBoundingClientRect().bottom + win.scrollY; };
    var H = Math.max(body.scrollHeight, d.documentElement.scrollHeight);
    ifr.style.height = H + "px";
    var gsEl = d.querySelector(".gs-stage");
    var isShown = function (el) { return el && el.getClientRects().length > 0; };
    if (mode === "gs") return isShown(gsEl) ? [{ y: top(gsEl), h: gsEl.getBoundingClientRect().height, gs: true }] : [];
    var cuts = [0, H];
    Array.prototype.forEach.call(body.querySelectorAll("*"), function (el) {
      var cs = win.getComputedStyle(el);
      if (cs.display === "none" || !isShown(el)) return;
      var bb = cs.breakBefore || cs.pageBreakBefore, ba = cs.breakAfter || cs.pageBreakAfter;
      if (bb === "page" || bb === "always") cuts.push(top(el));
      if (ba === "page" || ba === "always") cuts.push(bot(el));
    });
    cuts = cuts.map(Math.round).sort(function (a, b) { return a - b; }).filter(function (v, i, a) { return i === 0 || v - a[i - 1] > 2; });
    var gsY = isShown(gsEl) ? Math.round(top(gsEl)) : -1;
    var maxH = REP.h / (REP.w / W);   // 1枚に入る高さ（写しの px）
    // 長すぎる区切りは、中の段の切れ目で分ける（Chrome の印刷と同じく、表や図の途中では切らない）
    var marks = Array.prototype.map.call(body.querySelectorAll(".blk > *, .blk > * > *, .page > *, tr, li"), function (el) { return isShown(el) ? Math.round(top(el)) : -1; }).filter(function (v) { return v > 0; }).sort(function (a, b) { return a - b; });
    var out = [];
    for (var i = 0; i < cuts.length - 1; i++) {
      var s = cuts[i], e = cuts[i + 1];
      if (e - s < 6) continue;
      if (blank(d, s, e)) continue;
      var gs = gsY >= s - 2 && gsY < e - 2;
      if (gs || e - s <= maxH * 1.25) { out.push({ y: s, h: e - s, gs: gs }); continue; }
      var cur = s;
      while (e - cur > maxH * 1.25) {
        var best = -1;
        for (var k = 0; k < marks.length; k++) { var m = marks[k]; if (m > cur + maxH * 0.45 && m <= cur + maxH) best = m; }
        if (best < 0) best = Math.round(cur + maxH);
        out.push({ y: cur, h: best - cur, gs: false }); cur = best;
      }
      if (e - cur > 6) out.push({ y: cur, h: e - cur, gs: false });
    }
    return out;
  }
  // 区切りの中に、見える中身があるか
  function blank(d, s, e) {
    var win = d.defaultView, found = false;
    var walker = d.createTreeWalker(d.body, NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) {
      var el = walker.currentNode, r = el.getBoundingClientRect();
      if (r.height < 1 || r.bottom + win.scrollY <= s || r.top + win.scrollY >= e) continue;
      if (el.children.length === 0 && (el.textContent.trim() || /^(IMG|SVG|svg|CANVAS)$/.test(el.tagName))) { found = true; break; }
    }
    return !found;
  }

  // 上下の帯（ページの上の題名・作成日、下の注意書き・ページ番号）を絵で作る（PDF の部品は日本語の文字を持たないため）
  function strip(left, right, wmm, hmm, opt) {
    var k = 12, c = document.createElement("canvas"); c.width = Math.round(wmm * k); c.height = Math.round(hmm * k);
    var x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
    var fs = (opt.pt || 7.5) * 0.3528 * k, base = opt.line === "bottom" ? c.height - 3 * k : fs + 2.5 * k;
    x.textBaseline = "alphabetic";
    x.font = (opt.bold ? "600 " : "") + fs + 'px "Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif'; x.fillStyle = opt.color || "#0f172a";
    if (left) x.fillText(left, 0, base);
    x.font = (opt.boldR ? "600 " : "") + (opt.ptR ? opt.ptR * 0.3528 * k : fs) + 'px "Hiragino Sans","Hiragino Kaku Gothic ProN",sans-serif'; x.fillStyle = opt.colorR || "#5b6878";
    if (right) { x.textAlign = "right"; x.fillText(right, c.width, base); }
    if (opt.line === "bottom") { x.fillStyle = "#9aa6b6"; x.fillRect(0, c.height - 0.18 * k, c.width, Math.max(1, 0.18 * k)); }
    return c.toDataURL("image/png");
  }
  // ── 見えない文字の層（2026-12-18 SHUさん「PCでもスマホでも同じものが作れないといけない。文字もコピーできるのが必須」）
  // ページは絵のままにして、その上の同じ位置に「見えない文字」を置く（スキャンした書類の文字認識と同じ形）。
  // 選ぶ・コピーする・検索するができる。字の形は要らないので、形の無い小さなフォント（共通/vendor/sx_text.ttf・約130KB）を使う。
  var FONT = null;
  function textFont() {
    if (FONT) return FONT;
    FONT = fetch(VENDOR + "sx_text.ttf?v=20261218b").then(function (r) { if (!r.ok) throw new Error("font"); return r.arrayBuffer(); }).then(function (buf) {
      var u = new Uint8Array(buf), s = "", CH = 0x8000;
      for (var i = 0; i < u.length; i += CH) s += String.fromCharCode.apply(null, u.subarray(i, i + CH));
      return btoa(s);
    }).catch(function () { FONT = null; return null; });
    return FONT;
  }
  function advOf(c) { var n = c.charCodeAt(0); return n < 0x2000 || (n >= 0xFF61 && n <= 0xFF9F) ? 500 : 1000; }
  // 写しの中の文字を、1字ずつの位置から「同じ行の続き」にまとめる
  function textRuns(d) {
    var win = d.defaultView, runs = [], rg = d.createRange();
    var walker = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!n.nodeValue || !/\S/.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
        var el = n.parentElement; if (!el) return NodeFilter.FILTER_REJECT;
        var cs = win.getComputedStyle(el);
        if (cs.visibility === "hidden" || cs.display === "none" || +cs.opacity === 0 || !el.getClientRects().length) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    while (walker.nextNode()) {
      var n = walker.currentNode, t = n.nodeValue, cs = win.getComputedStyle(n.parentElement);
      var fs = parseFloat(cs.fontSize) || 12, cur = null;
      for (var i = 0; i < t.length; i++) {
        var ch = t.charAt(i), code = t.charCodeAt(i);
        if (code >= 0xD800 && code <= 0xDBFF) { i++; continue; }      // 4バイトの字は層に入れない（形の無いフォントに無い）
        rg.setStart(n, i); rg.setEnd(n, i + 1);
        var rs = rg.getClientRects(); if (!rs.length) { cur = null; continue; }
        var r = rs[0];
        if (r.width < 0.1 || r.height < 0.1) { cur = null; continue; }
        var top = r.top + win.scrollY;
        if (/\s/.test(ch)) { if (cur) { cur.t += " "; cur.r = r.right; } continue; }
        if (cur && Math.abs(top - cur.top) < Math.max(1.5, fs * 0.3) && r.left >= cur.r - 1.5 && r.left - cur.r < fs * 1.2) { cur.t += ch; cur.r = r.right; continue; }
        cur = { t: ch, l: r.left, r: r.right, top: top, h: r.height, fs: fs };
        runs.push(cur);
      }
    }
    runs.forEach(function (x) { x.t = x.t.replace(/\s+$/, ""); });
    return runs.filter(function (x) { return x.t; });
  }
  // 1枚分の見えない文字を置く（p＝区切り、ox/oy＝絵の左上(mm)、s＝1px が何mmか）
  function putRuns(pdf, runs, p, ox, oy, s) {
    runs.forEach(function (x) {
      var mid = x.top + x.h / 2;
      if (mid < p.y || mid >= p.y + p.h) return;
      var fsmm = x.fs * s, base = oy + (x.top - p.y + x.h / 2) * s + fsmm * 0.35;
      var nat = 0; for (var i = 0; i < x.t.length; i++) nat += advOf(x.t.charAt(i));
      nat = nat / 1000 * fsmm;
      var w = (x.r - x.l) * s;
      pdf.setFontSize(fsmm / 0.3528);
      pdf.text(x.t, ox + x.l * s, base, { renderingMode: "invisible", horizontalScale: nat > 0 ? Math.max(0.2, Math.min(5, w / nat)) : 1 });
    });
  }
  function putPlain(pdf, str, x, y, wmm, pt) {   // 上下の帯の文字（絵で描いた分）にも見えない文字を置く
    if (!str) return;
    var fsmm = pt * 0.3528, nat = 0; for (var i = 0; i < str.length; i++) nat += advOf(str.charAt(i));
    pdf.setFontSize(pt);
    pdf.text(str, x, y, { renderingMode: "invisible", horizontalScale: wmm ? Math.max(0.2, Math.min(5, wmm / (nat / 1000 * fsmm))) : 1 });
  }

  // ── 地図を、どの端末でも同じ大きさ・同じ縮尺で写す（2026-12-18）
  // 画面の地図は端末の幅で大きさが変わる（スマホでは狭く、PDF の枠の右が灰色になっていた）。
  // PDF を作る間だけ、画面の地図を「PDF の中の枠と同じ大きさ（px）」にして合わせなおし、地図の絵がそろうのを待つ。終わったら元にもどす。
  var DECK = { w: 900, h: 520 };   // 1章・3-1 の大きい地図（PDF では、この大きさのまん中を枠で切り出す）
  function liveMaps() {
    return (window.__sxMaps || []).filter(function (m) { var c = m._container; return c && m._loaded && document.body.contains(c) && c.getClientRects().length && !c.closest(".no-print"); });
  }
  function tilesDone(ms, ms0) {
    var t0 = Date.now();
    return new Promise(function (ok) {
      (function poll() {
        var busy = ms.some(function (m) { var b = false; m.eachLayer(function (l) { if (l.isLoading && l.isLoading()) b = true; }); return b; });
        if ((!busy && Date.now() - t0 > 700) || Date.now() - t0 > ms0) return setTimeout(ok, 300);
        setTimeout(poll, 120);
      })();
    });
  }
  function fixMaps(ifr) {
    var ms = liveMaps(); if (!ms.length) return Promise.resolve(function () {});
    var all = Array.prototype.slice.call(document.querySelectorAll(".leaflet-container"));
    var cl = ifr ? ifr.contentDocument.querySelectorAll(".leaflet-container") : [];
    var saved = ms.map(function (m) {
      var c = m._container, k = all.indexOf(c), cc = cl[k], w, h;
      if (c.id === "map") { w = DECK.w; h = DECK.h; }
      else if (cc) { var r = cc.getBoundingClientRect(); w = Math.round(r.width); h = Math.round(r.height); }
      var o = { m: m, c: c, st: c.getAttribute("style"), center: m.getCenter(), zoom: m.getZoom() };
      if (w > 40 && h > 40) {
        c.style.setProperty("width", w + "px", "important"); c.style.setProperty("height", h + "px", "important");
        if (c.id === "map") { c.style.setProperty("inset", "auto", "important"); c.style.setProperty("left", "0", "important"); c.style.setProperty("top", "0", "important"); }
        m.invalidateSize({ pan: false, animate: false });
        if (!(m._sxRefit && m._sxRefit())) m.setView(o.center, o.zoom, { animate: false });
        m.fire("moveend");   // 新しい大きさの分の地図の絵を取りにいかせる
      }
      return o;
    });
    return tilesDone(ms, 6000).then(function () {
      return function restore() {
        saved.forEach(function (o) {
          if (o.st == null) o.c.removeAttribute("style"); else o.c.setAttribute("style", o.st);
          o.m.invalidateSize({ pan: false, animate: false });
          if (!(o.m._sxRefit && o.m._sxRefit())) o.m.setView(o.center, o.zoom, { animate: false });
        });
      };
    });
  }

  function cssVar(n) { var v = getComputedStyle(document.documentElement).getPropertyValue(n).trim(); try { return v ? JSON.parse(v) : ""; } catch (e) { return v.replace(/^["']|["']$/g, ""); } }

  // 本体：PDF を作って File を返す。onStep(何枚目, 全部) で進み具合を知らせる
  function make(mode, onStep) {
    var ifr;
    var font64 = null, restore = function () {};
    return libs().then(function () { return Promise.all([buildFrame(mode), textFont()]); }).then(function (fr) {
      // 1回目の写しで PDF の中の地図の枠の大きさを測り、画面の地図をその大きさにしてから、もう一度写す
      font64 = fr[1];
      return fixMaps(fr[0]).then(function (rs) { restore = rs; fr[0].remove(); return buildFrame(mode); });
    }).then(function (f) {
      ifr = f; try { restore(); } catch (e) {} restore = function () {};
      var list = pages(ifr, mode);
      if (!list.length) throw new Error("印刷する中身がありません");
      // 調査資料（all）のときは、後ろに水害ハザードマップの位置図（satei_ichizu.js）をつなげる。ページ番号は通し
      var IZ = mode === "all" && window.sxIchizu && window.sxIchizu.pageCount ? window.sxIchizu : null;
      var extra = IZ ? IZ.pageCount() : 0, total = list.length + extra;
      var pdf = new window.jspdf.jsPDF({ unit: "mm", format: "a4", compress: true });
      var runs = [];
      if (font64) {
        try { pdf.addFileToVFS("sx_text.ttf", font64); pdf.addFont("sx_text.ttf", "SxText", "normal", "Identity-H"); pdf.setFont("SxText", "normal"); runs = textRuns(ifr.contentDocument); }
        catch (e) { runs = []; font64 = null; }
      }
      var title = cssVar("--rep-title") || "【調査資料】", date = cssVar("--rep-date");
      var hd = strip(title, "査定補助資料（β版）｜作成日 " + date, REP.w, 9, { line: "bottom", bold: true });
      var scale = Math.min(2, Math.max(1.5, (window.devicePixelRatio || 2)));
      var i = 0;
      var step = function () {
        if (i >= list.length) return null;
        var p = list[i], n = i + 1; onStep && onStep(n, total);
        return window.html2canvas(ifr.contentDocument.body, {
          x: 0, y: p.y, width: W, height: Math.ceil(p.h), windowWidth: W, windowHeight: Math.max(1600, ifr.contentDocument.body.scrollHeight),
          scrollX: 0, scrollY: 0, scale: scale, useCORS: true, backgroundColor: "#ffffff", logging: false, imageTimeout: 8000
        }).then(function (cv) {
          if (i > 0) pdf.addPage("a4", "portrait");
          var box = p.gs ? GS : REP, k = p.gs ? MM : REP.w / W;
          var wmm = W * k, hmm = p.h * k;
          if (p.gs) { var gsEl = ifr.contentDocument.querySelector(".gs-sheet"); if (gsEl) { wmm = W * k; } }
          var f = Math.min(1, box.w / wmm, box.h / hmm);
          wmm *= f; hmm *= f;
          var x = box.x + (box.w - wmm) / 2;
          pdf.addImage(cv.toDataURL("image/jpeg", 0.88), "JPEG", x, box.y, wmm, hmm, undefined, "FAST");
          if (font64) putRuns(pdf, runs, p, x, box.y, k * f);
          var FOOT = "本資料は公開データと資料の自動読み取りに基づく目安です。正確性を保証するものではありません。";
          if (!p.gs && i > 0) {
            pdf.addImage(hd, "PNG", REP.x, 6, REP.w, 9, undefined, "FAST");
            if (font64) { putPlain(pdf, title, REP.x, 6 + 7.5 * 0.3528 + 2.5, 0, 7.5); var rt = "査定補助資料（β版）｜作成日 " + date; putPlain(pdf, rt, REP.x + REP.w - rt.length * 7.5 * 0.3528 * 0.92, 6 + 7.5 * 0.3528 + 2.5, rt.length * 7.5 * 0.3528 * 0.92, 7.5); }
          }
          if (!p.gs) {
            pdf.addImage(strip(FOOT, n + " / " + total, REP.w, 7, { pt: 6.5, color: "#7b8798", ptR: 7.5, boldR: true, colorR: "#0f172a" }), "PNG", REP.x, 297 - 16 + 1, REP.w, 7, undefined, "FAST");
            if (font64) { putPlain(pdf, FOOT, REP.x, 297 - 16 + 1 + 6.5 * 0.3528 + 2.5, 0, 6.5); }
          }
          cv.width = cv.height = 0; i++;
          return wait(30).then(step);
        });
      };
      return Promise.resolve(step()).then(function () {
        if (!extra) return 0;
        return IZ.appendTo(pdf, !!font64, list.length, total, function (n) { onStep && onStep(list.length + n, total); });
      }).then(function (added) {
        var name = (mode === "gs" ? (title.replace("【調査資料】", "【物件概要書】") || "【物件概要書】") : title) + ".pdf";
        var blob = pdf.output("blob");
        return { blob: blob, name: name.replace(/[\\/:*?"<>|]/g, "_"), pages: list.length + (added || 0), text: !!font64, runs: runs.length, ichizu: added || 0 };
      });
    }).then(function (r) { if (ifr) ifr.remove(); return r; }, function (e) { try { restore(); } catch (x) {} if (ifr) ifr.remove(); throw e; });
  }

  // 画面：作っている間の表示と、できたあとの「共有・プリント」
  function panel(html) {
    var d = document.getElementById("pdfPanel");
    if (!d) { d = document.createElement("div"); d.id = "pdfPanel"; d.className = "print-guide no-print"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "PDF"); document.body.appendChild(d); }
    d.innerHTML = '<div class="pg-in">' + html + "</div>";
    return d;
  }
  window.sxMakePdf = function (mode) {
    var g = document.getElementById("printGuide"); if (g) g.remove();
    var d = panel('<p class="pg-t">PDF を作っています</p><p class="pg-why" id="pdfStep">準備しています…</p><p class="pg-note">iPhone のホーム画面アイコンの画面では印刷画面を開けないため、PDF を作ってから「共有」で印刷します。10〜30秒ほどかかります。</p>');
    var t0 = Date.now();
    var busy = /(集計中|計算中|判定中|調べています|読み込んでいます)…/.test((document.querySelector("main") || document.body).innerText);
    make(mode, function (n, all) { var s = document.getElementById("pdfStep"); if (s) s.textContent = n + " / " + all + " ページ目を作っています…"; })
      .then(function (r) {
        var file = null; try { file = new File([r.blob], r.name, { type: "application/pdf" }); } catch (e) {}
        var url = URL.createObjectURL(r.blob);
        var canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
        d = panel('<p class="pg-t">PDF ができました（' + r.pages + ' ページ）</p>'
          + '<p class="pg-why">' + (canShare ? "「共有・プリント」を押し、出てきた一覧の「プリント」で印刷、「ファイルに保存」で保存できます。" : "「PDF を開く」で開き、共有ボタンから印刷・保存できます。") + "</p>"
          + (busy ? '<p class="pg-note">作った時点で、まだ読み込み中の項目がありました。気になるときは、読み込みが終わってからもう一度作ってください。</p>' : "")
          + '<div class="pg-btns">' + (canShare ? '<button type="button" class="btn" id="pdfShare">共有・プリント</button>' : "")
          + '<a class="btn' + (canShare ? " link" : "") + '" id="pdfOpen" href="' + url + '" download="' + esc(r.name) + '" target="_blank" rel="noopener">PDF を開く</a>'
          + '<button type="button" class="btn link" id="pdfClose">閉じる</button></div>');
        d.querySelector("#pdfClose").addEventListener("click", function () { d.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 60000); });
        var sb = d.querySelector("#pdfShare");
        if (sb) sb.addEventListener("click", function () { navigator.share({ files: [file], title: r.name.replace(/\.pdf$/, "") }).catch(function () {}); });
        window.__sxPdfLast = { name: r.name, pages: r.pages, size: r.blob.size, ms: Date.now() - t0, blob: r.blob };
      })
      .catch(function (e) {
        d = panel('<p class="pg-t">PDF を作れませんでした</p><p class="pg-why">' + esc(e && e.message || e) + '</p><p class="pg-note">Safari で開いて、共有ボタン（□↑）→「プリント」でも印刷できます。</p><div class="pg-btns"><button type="button" class="btn link" id="pdfClose">閉じる</button></div>');
        d.querySelector("#pdfClose").addEventListener("click", function () { d.remove(); });
        window.__sxPdfLast = { error: String(e && e.message || e) };
      });
  };
  window.sxPdfTest = make;   // 確かめ用
  window.sxPdfFrame = function (m) { return libs().then(function () { return buildFrame(m || "all"); }); };
})();
