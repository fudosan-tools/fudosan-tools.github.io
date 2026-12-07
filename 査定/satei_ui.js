/* 査定β版の画面の小さな仕組み（5代目・2026-12-05）
   1) 明るい／暗いの切りかえ（右上のボタン。この端末に保存。はじめは暗い）
   2) スマホで横に長い表を「1行＝1枚」に組みかえるため、各セルに列の名前（data-l）を写す（見た目は satei.css）
   3) 印刷のときは、折りたたんだ一覧（ほかのバス停など）を開いてから印刷する */
(function () {
  "use strict";
  var KEY = "fudosanSatei.theme", root = document.documentElement;
  function setTheme(t) {
    root.dataset.theme = t;
    try { localStorage.setItem(KEY, t); } catch (e) {}
    var txt = document.getElementById("themeTxt"), btn = document.getElementById("themeBtn");
    if (txt) txt.textContent = t === "light" ? "ライト" : "ダーク";
    if (btn) btn.title = t === "light" ? "暗い画面にする" : "明るい画面にする";
  }
  setTheme(root.dataset.theme === "light" ? "light" : "dark");
  var btn = document.getElementById("themeBtn");
  if (btn) btn.addEventListener("click", function () { setTheme(root.dataset.theme === "light" ? "dark" : "light"); });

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
})();
