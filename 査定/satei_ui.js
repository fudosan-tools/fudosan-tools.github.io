/* 査定β版の画面の小さな仕組み（5代目・2026-12-05）
   1) 明るい／暗いの切りかえ（右上のボタン。押したときだけこの端末に保存。はじめは明るい＝2026-12-10 SHUさん「明るいのがデフォルト」。
      前は開くたびに保存していて全員に「暗い」が残っているので、鍵の名前を theme2 に変えた）
   2) スマホで横に長い表を「1行＝1枚」に組みかえるため、各セルに列の名前（data-l）を写す（見た目は satei.css）
   3) 印刷のときは、折りたたんだ一覧（ほかのバス停など）を開いてから印刷する */
(function () {
  "use strict";
  var KEY = "fudosanSatei.theme2", root = document.documentElement;
  function setTheme(t, save) {
    root.dataset.theme = t;
    if (save) try { localStorage.setItem(KEY, t); } catch (e) {}
    var txt = document.getElementById("themeTxt"), btn = document.getElementById("themeBtn");
    if (txt) txt.textContent = t === "light" ? "ライト" : "ダーク";
    if (btn) btn.title = t === "light" ? "ダーク表示に切り替え" : "ライト表示に切り替え";
  }
  setTheme(root.dataset.theme === "dark" ? "dark" : "light");
  var btn = document.getElementById("themeBtn");
  // 「ライト」「ダーク」の押した側にする（2026-12-11：ライトの画面でライトを押すと暗くなっていたのを直した）。
  // 文字の外（ボタンの枠など）を押したときと、キーボードで押したときは、今と逆にする。
  if (btn) btn.addEventListener("click", function (e) {
    var sg = e.target && e.target.closest ? e.target.closest(".sg") : null;
    var t = sg ? (sg.classList.contains("sg-d") ? "dark" : "light") : (root.dataset.theme === "light" ? "dark" : "light");
    setTheme(t, true);
  });

  // 見出しの文字（小さな説明 .s は除く）
  function headText(th) {
    var t = "";
    th.childNodes.forEach(function (n) { if (n.nodeType === 3) t += n.textContent; else if (n.nodeType === 1 && !n.classList.contains("s")) t += n.textContent; });
    return t.replace(/\s+/g, " ").trim();
  }
  // 見出しの行（colspan・rowspan つき）から、列ごとの名前を作る
  function colLabels(thead) {
    var grid = [];
    Array.prototype.forEach.call(thead.rows, function (tr, r) {
      grid[r] = grid[r] || []; var c = 0;
      Array.prototype.forEach.call(tr.cells, function (th) {
        while (grid[r][c] !== undefined) c++;
        var txt = headText(th);
        for (var i = 0; i < th.colSpan; i++) for (var j = 0; j < th.rowSpan; j++) { grid[r + j] = grid[r + j] || []; grid[r + j][c + i] = txt; }
        c += th.colSpan;
      });
    });
    var n = Math.max.apply(null, grid.map(function (g) { return g.length; })), out = [];
    for (var c = 0; c < n; c++) {
      var parts = [];
      grid.forEach(function (g) { var t = g[c]; if (t && parts.indexOf(t) < 0) parts.push(t); });
      out.push(parts.join("・"));
    }
    return out;
  }
  function stack(table) {
    if (!table.tHead || table.classList.contains("kv") || table.classList.contains("gaiyou") || table.classList.contains("kotsu")) return;
    var labels = colLabels(table.tHead);
    if (labels.length < 3) return;
    table.classList.add("stk");
    if (table.classList.contains("souba")) table.classList.add("n");
    Array.prototype.forEach.call(table.tBodies, function (tb) {
      Array.prototype.forEach.call(tb.rows, function (tr) {
        var c = 0;
        Array.prototype.forEach.call(tr.cells, function (td) {
          var l = labels[c];
          if (c > 0 && l) td.setAttribute("data-l", l.replace("通常（市街化区域等）", "通常").replace(/^市街化調整区域（参考）$/, "調整区域（参考）").replace("市街化調整区域", "調整区域")); else td.removeAttribute("data-l");
          c += td.colSpan;
        });
      });
    });
    table.setAttribute("data-stk", "1");
  }
  function run() { document.querySelectorAll("main table:not([data-stk])").forEach(stack); }
  var timer = 0;
  new MutationObserver(function () { clearTimeout(timer); timer = setTimeout(run, 60); }).observe(document.querySelector("main") || document.body, { childList: true, subtree: true });
  run();

  // 印刷：紙ごとに余白を変えるしくみ（@page の名前）が無いブラウザ（iPhone・Mac の Safari）では、
  // 物件概要書の紙がふつうの余白に入りきらず白紙が1枚ふえるので、少し縮めて1枚に収める
  try { if (!(window.CSS && CSS.supports && CSS.supports("page", "gs"))) document.documentElement.classList.add("no-npage"); } catch (e) {}
  // 印刷：折りたたんだ一覧を開く（終わったら元にもどす）
  var opened = [];
  window.addEventListener("beforeprint", function () { opened = []; document.querySelectorAll("details:not([open])").forEach(function (d) { d.open = true; opened.push(d); }); });
  window.addEventListener("afterprint", function () { opened.forEach(function (d) { d.open = false; }); opened = []; });

  // 印刷ボタン（2026-12-09 SHUさん「印刷ボタン反応しない」）
  // iPhone の「ホーム画面に追加」したアイコンや、LINE などアプリの中の画面では window.print() が何も起こさない。
  // 印刷の画面が開いたかを beforeprint で確かめ、開かなければ、開き方の案内を出す（ボタンを押しても無反応にしない）
  var pStarted = false;
  window.addEventListener("beforeprint", function () { pStarted = true; var g = document.getElementById("printGuide"); if (g) g.remove(); });
  function guideUrl() {
    var u = location.origin + location.pathname, q = "";
    try { q = (document.getElementById("q") || {}).value || ""; } catch (e) {}
    var ps = new URLSearchParams(); if (q) ps.set("q", q);
    if (/\bLine\//i.test(navigator.userAgent)) ps.set("openExternalBrowser", "1");
    var t = ps.toString(); return u + (t ? "?" + t : "");
  }
  function showGuide() {
    var old = document.getElementById("printGuide"); if (old) old.remove();
    var ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    var stand = window.navigator.standalone === true || (window.matchMedia && matchMedia("(display-mode: standalone)").matches);
    var inApp = /\bLine\/|FBAN|FBAV|Instagram|Twitter|MicroMessenger/i.test(ua);
    var why = stand ? "ホーム画面に追加したアイコンから開いた画面では、iPhone の仕様で印刷画面を開けません。"
      : inApp ? "LINE などアプリ内の画面では、印刷画面を開けません。"
      : "このブラウザでは、ボタンから印刷画面を開けませんでした。";
    var how = ios ? "<li>Safari で開いて、もう一度「印刷」を押す</li><li>または、Safari の共有ボタン（□↑）→「プリント」</li><li>PDF保存は、プリント画面の共有ボタン →「ファイルに保存」</li>"
      : "<li>ブラウザのメニュー →「印刷」（パソコンは Ctrl＋P／⌘＋P）</li>";
    var d = document.createElement("div"); d.id = "printGuide"; d.className = "print-guide no-print"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "印刷の方法");
    d.innerHTML = '<div class="pg-in"><p class="pg-t">印刷画面が開きませんでした</p><p class="pg-why">' + why + '</p><ol class="pg-how">' + how + '</ol>'
      + (stand ? '<p class="pg-note">ホーム画面のアイコンと Safari は保存場所が別のため、資料と入力内容は Safari 側で再度の読み込みが必要です。</p>' : "")
      + '<div class="pg-btns">' + (window.sxMakePdf ? '<button type="button" class="btn" id="pgPdf">PDFを作成</button>' : "") + '<a class="btn" id="pgOpen" href="' + guideUrl().replace(/"/g, "&quot;") + '" target="_blank" rel="noopener">Safari で開く</a><button type="button" class="btn link" id="pgCopy">アドレスをコピー</button><button type="button" class="btn link" id="pgClose">閉じる</button></div></div>';
    document.body.appendChild(d);
    if (!ios) d.querySelector("#pgOpen").textContent = "別の画面で開く"; else if (!stand && !inApp) d.querySelector("#pgOpen").remove();
    d.querySelector("#pgClose").addEventListener("click", function () { d.remove(); });
    var pp = d.querySelector("#pgPdf"); if (pp) pp.addEventListener("click", function () { window.sxMakePdf(lastMode); });
    d.querySelector("#pgCopy").addEventListener("click", function () {
      var b = this, u = guideUrl().replace(/[?&]openExternalBrowser=1/, "");
      var ok = function () { b.textContent = "コピーしました"; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(u).then(ok, function () { prompt("アドレス", u); });
      else prompt("アドレス", u);
    });
  }
  // mode="gs"：物件概要書だけ。印刷の画面ができるまで data-print を残す（iPhone は print() がすぐ戻るため、時間で外すと全ページが出ていた）
  var lastMode = "all";
  window.sxPrint = function (mode) {
    lastMode = mode || "all";
    var t0 = document.title, b = document.body;
    var done = function () { b.removeAttribute("data-print"); document.title = t0; window.removeEventListener("afterprint", done); };
    if (mode === "gs") {
      var a = window.GS_ADDR || ""; b.setAttribute("data-print", "gs"); document.title = a ? "【物件概要書】" + a : "物件概要書";
      window.addEventListener("afterprint", done);
    }
    // iPhone のホーム画面アイコンの画面は print() が無視されるので、はじめから PDF を作る（pdf_make.js）
    var ua = navigator.userAgent, iosApp = window.navigator.standalone === true && (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1));
    if (iosApp && window.sxMakePdf) { done(); window.sxMakePdf(mode); return; }
    pStarted = false;
    try { window.print(); } catch (e) {}
    setTimeout(function () { if (!pStarted) { done(); showGuide(); } }, 2500);
  };
  document.addEventListener("click", function (e) { var t = e.target.closest && e.target.closest("[data-sxprint]"); if (t) { e.preventDefault(); window.sxPrint(t.getAttribute("data-sxprint")); } });

  // 資料の入れ口（検索欄の下）：読み取りの進み具合を、下の 04 と同じ文で上にも出す。指で使う端末では「ドラッグ」の文を変える
  (function () {
    var src = document.getElementById("fileStatus"), dst = document.getElementById("fileStatusTop");
    if (src && dst) new MutationObserver(function () { dst.textContent = src.textContent; }).observe(src, { childList: true, characterData: true, subtree: true });
    // ドライブのリンク：下へ移らず、上の入力欄にそのまま貼れるようにする（2026-12-12 SHUさん「上のところで完結」）
    var dj = document.getElementById("driveJump"), qi = document.getElementById("q"), bar = document.getElementById("searchBox");
    if (dj && qi) dj.addEventListener("click", function () {
      qi.placeholder = "ドライブのリンクを貼り付け";
      try { qi.focus({ preventScroll: true }); } catch (e) { qi.focus(); }
      if (bar) { bar.classList.add("flash"); setTimeout(function () { bar.classList.remove("flash"); }, 1600); }
      if (window.sxDriveOpen) window.sxDriveOpen();
      if (dst) dst.textContent = "ドライブ：上の欄にリンクを貼り付けると、資料を読み込み、資料の所在で地点まで調べます。";
    });
    var ds = document.getElementById("driveStatus");
    if (ds && dst) new MutationObserver(function () { if (ds.textContent) dst.textContent = "ドライブ：" + ds.textContent; }).observe(ds, { childList: true, characterData: true, subtree: true });
    var dt = document.getElementById("dropTxt");
    if (dt && window.matchMedia && matchMedia("(pointer: coarse)").matches) dt.textContent = "PDF・写真を選択（複数可）";
  })();
})();
