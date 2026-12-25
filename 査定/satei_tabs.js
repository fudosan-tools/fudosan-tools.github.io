/* 査定β版：画面を5つのタブに分ける（2026-12-26 SHUさん「一旦全て任せるので綺麗にして」。案は _report/2026-12-18_査定β_タブ分けの案.png の A）
   - 物件・調査｜査定｜仕入｜販売｜契約・重説。所在地・資料の入力と調査は全部のタブで共通（入力し直さない）。
   - 見えないタブの章は「高さ0・見えない」にするだけで、消さない。地図（Leaflet）の大きさがくずれず、PDF・印刷は今までどおり全部の章が出る
     （印刷と PDF は @media screen の決まりを使わないため）。
   - 章の中のリンク（#s4 など）を押すと、その章のタブに切りかえてから移る。最後に見ていたタブは、この端末に残す。 */
(function () {
  "use strict";
  var KEY = "fudosanSatei.tab";
  var TABS = [
    { k: "chosa", t: "物件・調査", s: "全フェーズ共通" },
    { k: "satei", t: "査定", s: "売主様向け" },
    { k: "shiire", t: "仕入", s: "自社買取・管理者" },
    { k: "hanbai", t: "販売", s: "買主様・客付け向け" },
    { k: "keiyaku", t: "契約・重説", s: "契約準備" }
  ];
  // 章（main の中の1段目）→ タブ。章の id か、中の見出しの id で決める
  var MAP = {
    sxOps: "chosa", partA: "chosa", blkItems: "chosa", s4: "chosa", s5: "chosa", s6: "chosa", s7: "chosa",
    partB: "chosa", s1: "chosa", s3: "chosa", s9: "chosa",
    s2: "satei", s8: "satei",
    dairiSec: "shiire", sDairi: "shiire",
    blk0: "hanbai", s0: "hanbai", blkForm: "hanbai", sF: "hanbai"
  };
  var main = document.querySelector("main.page"); if (!main) return;
  var body = document.body, cur = "chosa";
  try { var sv = localStorage.getItem(KEY); if (TABS.some(function (x) { return x.k === sv; })) cur = sv; } catch (e) {}

  function tabOf(el) {
    if (el.dataset.tab) return el.dataset.tab;
    if (MAP[el.id]) return MAP[el.id];
    if (el.classList.contains("deck")) return "chosa";
    var h = el.querySelector("h2[id]"); if (h && MAP[h.id]) return MAP[h.id];
    return "";
  }
  function tagAll() {
    Array.prototype.forEach.call(main.children, function (el) { var t = tabOf(el); if (t && el.dataset.tab !== t) el.dataset.tab = t; });
    // 代理査定（ログインしたあとで足される）は、仕入のタブの先頭へ
    var d = document.getElementById("dairiSec"), first = main.querySelector('[data-tab="shiire"]:not(#dairiSec)');
    if (d && first && d.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_PRECEDING) first.before(d);
    railTag();
    count();
  }

  // タブの帯（ヘッダーのすぐ下）
  var bar = document.createElement("nav");
  bar.className = "sx-tabs no-print"; bar.setAttribute("aria-label", "作業の段階");
  bar.innerHTML = '<div class="in" role="tablist">' + TABS.map(function (x) {
    return '<button type="button" role="tab" data-k="' + x.k + '"><b>' + x.t + '<i class="n" hidden></i></b><small>' + x.s + "</small></button>";
  }).join("") + "</div>";
  var shell = document.querySelector(".sx-shell"); (shell || main).before(bar);
  bar.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-k]"); if (!b) return;
    show(b.dataset.k, true);
    // 下までスクロールしていたら、そのタブの先頭の章へもどす（上の入力欄が見えているときは動かさない）
    var f = main.querySelector('[data-tab="' + b.dataset.k + '"]'); if (!f) return;
    var cs = getComputedStyle(document.documentElement), off = (parseInt(cs.getPropertyValue("--sx-nav-h"), 10) || 0) + (parseInt(cs.getPropertyValue("--sx-tabs-h"), 10) || 0) + 12;
    var y = f.getBoundingClientRect().top + window.scrollY - off;
    if (window.scrollY > y) window.scrollTo(0, Math.max(0, y));
  });

  // 左の目次：今のタブの章だけを見せる。目次の見出しはタブの名前にする
  function railTag() {
    Array.prototype.forEach.call(document.querySelectorAll(".rail a[href^='#']"), function (a) {
      var t = document.getElementById(a.getAttribute("href").slice(1)); if (!t) return;
      var sec = t.closest("main > *"); if (sec && sec.dataset.tab) a.dataset.tab = sec.dataset.tab;
    });
    // 足された章（代理査定・費用）を目次にも足す
    var rin = document.querySelector(".rail-in"), pb = rin && rin.querySelector(".rail-print"); if (!rin) return;
    // 章が消えた（ログアウトで代理査定が無くなった など）ら、足した目次も外す
    Array.prototype.forEach.call(rin.querySelectorAll("a[data-added]"), function (a) { if (!document.getElementById(a.getAttribute("href").slice(1))) a.remove(); });
    Array.prototype.forEach.call(main.querySelectorAll("main > [data-tab] h2[id]"), function (h) {
      if (rin.querySelector('a[href="#' + h.id + '"]')) return;
      var a = document.createElement("a"); a.href = "#" + h.id; a.setAttribute("data-added", "1"); a.dataset.tab = h.closest("main > *").dataset.tab;
      var txt = ""; h.childNodes.forEach(function (n) { if (n.nodeType === 3) txt += n.textContent; });
      a.innerHTML = "<i></i>" + (txt.trim() || h.textContent.trim());
      if (pb) rin.insertBefore(a, pb); else rin.appendChild(a);
    });
    // 目次の並びは、章の並び（上から下）にそろえる
    var ls = Array.prototype.slice.call(rin.querySelectorAll("a[href^='#']")).filter(function (a) { return document.getElementById(a.getAttribute("href").slice(1)); });
    var sorted = ls.slice().sort(function (a, b) { var x = document.getElementById(a.getAttribute("href").slice(1)), y = document.getElementById(b.getAttribute("href").slice(1)); return x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1; });
    if (sorted.some(function (a, i) { return a !== ls[i]; })) sorted.forEach(function (a) { if (pb) rin.insertBefore(a, pb); else rin.appendChild(a); });
    var rt = rin.querySelector(".rail-t"), cx = TABS.filter(function (x) { return x.k === cur; })[0];
    if (rt && cx) rt.textContent = cx.t;
  }
  // タブの横の数（物件・調査：未入力の項目の数）
  function count() {
    var n = parseInt((document.getElementById("dockManN") || {}).textContent, 10), i = bar.querySelector('[data-k="chosa"] .n');
    if (i) { i.hidden = !(n > 0); i.textContent = n > 0 ? n : ""; i.title = n > 0 ? "未入力の項目 " + n + "件" : ""; }
  }

  function show(k, save) {
    cur = k; body.dataset.tab = k;
    Array.prototype.forEach.call(bar.querySelectorAll("button[data-k]"), function (b) { var on = b.dataset.k === k; b.classList.toggle("on", on); b.setAttribute("aria-selected", on ? "true" : "false"); });
    if (save) try { localStorage.setItem(KEY, k); } catch (e) {}
    railTag();
    // 見えるようになった地図は、大きさを測りなおす
    setTimeout(function () { (window.__sxMaps || []).forEach(function (m) { try { m.invalidateSize({ pan: false }); } catch (e) {} }); }, 30);
    try { window.dispatchEvent(new Event("scroll")); } catch (e) {}
  }
  window.sxTab = function (k) { if (k) show(k, true); return cur; };

  // 章へのリンク：その章のタブへ切りかえてから移る（目次・進み具合・下の帯・調査状況のカード）
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#"]'); if (!a || a.hasAttribute("data-sxprint")) return;
    var id = a.getAttribute("href").slice(1), t = id && document.getElementById(id); if (!t) return;
    var sec = t.closest("main > *"), k = sec && sec.dataset.tab; if (!k || k === cur) return;
    e.preventDefault(); show(k, true);
    requestAnimationFrame(function () { t.scrollIntoView({ block: "start" }); try { history.replaceState(null, "", "#" + id); } catch (er) {} });
  }, true);

  tagAll();
  new MutationObserver(function () { clearTimeout(tagAll.t); tagAll.t = setTimeout(tagAll, 60); }).observe(main, { childList: true });
  var dm = document.getElementById("dockManN"); if (dm) new MutationObserver(count).observe(dm, { childList: true, characterData: true, subtree: true });
  body.classList.add("has-tabs");
  // 上に付く帯の高さ（ホームへの帯・タブの帯）を測って、目次の付く位置に使う
  function measure() {
    var nav = document.querySelector(".toolnav"), r = document.documentElement.style;
    r.setProperty("--sx-nav-h", (nav ? Math.round(nav.getBoundingClientRect().height) : 0) + "px");
    r.setProperty("--sx-tabs-h", Math.round(bar.getBoundingClientRect().height) + "px");
  }
  measure(); window.addEventListener("resize", measure);
  if (window.ResizeObserver) new ResizeObserver(measure).observe(bar);
  // 開いたときの #章 は、その章のタブで開く
  var h0 = location.hash.slice(1), t0 = h0 && document.getElementById(h0), s0 = t0 && t0.closest("main > *");
  show(s0 && s0.dataset.tab ? s0.dataset.tab : cur, false);
})();
