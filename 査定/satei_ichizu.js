/* 査定β版：重要事項説明の「水害ハザードマップにおける所在地」の添付資料を作る（2026-12-26）
   SHUさん（12/18）「所在地のマークがなくて、地図から探して塗るのがめんどう。自動でできて契約の資料に使えるとありがたい。
   重説で説明するのは水防法に基づくもの。市区町村の独自のマップは参考資料として出し、水防法に該当しないと書く。洪水だけでなく内水も」
   ・市町村の図面（PDF・画像）を読み込み、物件の位置を1回押すと印がつく。凡例を囲むと、添付の下に写す。
   ・添付の PDF（A4）は、1枚目が3種類（洪水・雨水出水〔内水〕・高潮）のまとめ、2枚目から図面ごとの位置図。文字はコピーできる（見えない文字の層）。
   ・図面のファイルはこの端末の中（IndexedDB）にだけ置き、外へ送らない。
   ・国の地図（重ねるハザードマップ・地理院タイル）は、図面を探すための画面の参考だけに使い、添付の PDF には入れない。
     重ねるハザードマップの規約は重要事項説明での利用を認めていない。地理院の地図を印刷して配る形は測量法の複製承認が要る場合がある（調べもの_ハザードマップ.md）。
   画面だけ（調査資料の印刷・PDF には出さない）。 */
(function () {
  "use strict";
  var main = document.querySelector("main.page");
  if (!main) return;
  var PARTS = new URL("../物件ノート/data/parts/", location.href).href;
  var VENDOR = new URL("../共通/vendor/", location.href).href;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); };
  var today = function () { var d = new Date(); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); };
  var jdate = function (s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ""); return m ? (+m[1]) + "年" + (+m[2]) + "月" + (+m[3]) + "日" : (s || ""); };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var uid = function () { return "z" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); };

  var TYPES = [
    { k: "flood", n: "洪水" },
    { k: "naisui", n: "雨水出水（内水）" },
    { k: "takashio", n: "高潮" },
    { k: "ref", n: "参考資料（水防法に基づかない図面）" }
  ];
  var TN = {}; TYPES.forEach(function (t) { TN[t.k] = t.n; });
  var TS = { flood: "洪水", naisui: "雨水出水・内水", takashio: "高潮", ref: "参考資料" };   // PDF の見出し用（かっこが重ならないように）
  var LAW3 = ["flood", "naisui", "takashio"];

  // ---------------------------------------------------------------- 案件ごとの保存（この端末の中だけ）
  var F = {}, PID = null, S = blank(), LOADED = false;
  function blank() { return { sheets: [], chk: { flood: { st: "", d: "" }, naisui: { st: "", d: "" }, takashio: { st: "", d: "" } } }; }
  var DBP = null;
  function db() {
    if (!DBP) DBP = new Promise(function (ok, ng) {
      if (!window.indexedDB) { ng(new Error("この端末では保存できません")); return; }
      var r = indexedDB.open("fudosanIchizu", 1);
      r.onupgradeneeded = function () { r.result.createObjectStore("cases"); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { ng(r.error || new Error("保存の準備ができませんでした")); };
    }).catch(function (e) { DBP = null; throw e; });
    return DBP;
  }
  function plain() {
    return { sheets: S.sheets.map(function (s) { return { id: s.id, type: s.type, name: s.name, maker: s.maker, date: s.date, fname: s.fname, read: s.read, kind: s.kind, page: s.page, pages: s.pages, mark: s.mark, legend: s.legend, zoom: s.zoom, file: s.file }; }), chk: S.chk };
  }
  var saveT = 0;
  function save() {
    clearTimeout(saveT);
    var pid = PID;
    saveT = setTimeout(function () {
      db().then(function (d) {
        return new Promise(function (ok, ng) { var t = d.transaction("cases", "readwrite"); t.objectStore("cases").put(plain(), pid); t.oncomplete = ok; t.onerror = function () { ng(t.error); }; });
      }).catch(function (e) { note("この端末に保存できませんでした（" + (e && e.message || e) + "）。PDF に書き出して残してください。"); });
    }, 300);
  }
  function load(pid) {
    return db().then(function (d) {
      return new Promise(function (ok) { var r = d.transaction("cases").objectStore("cases").get(pid); r.onsuccess = function () { ok(r.result || null); }; r.onerror = function () { ok(null); }; });
    }).catch(function () { return null; }).then(function (o) {
      var b = blank();
      if (o) { b.sheets = (o.sheets || []).filter(function (s) { return s && s.file; }); if (o.chk) LAW3.forEach(function (k) { if (o.chk[k]) b.chk[k] = o.chk[k]; }); }
      return b;
    });
  }

  // ---------------------------------------------------------------- 部品（pdf.js・jsPDF・見えない文字のフォント）
  function loadScript(src) {
    return new Promise(function (ok, ng) { var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = function () { ng(new Error("部品を読めませんでした：" + src)); }; document.head.appendChild(s); });
  }
  var pdfP = null;
  function pdfLib() {
    if (!pdfP) pdfP = (window.pdfjsLib ? Promise.resolve() : loadScript(PARTS + "pdf.min.js")).then(function () {
      if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) window.pdfjsLib.GlobalWorkerOptions.workerSrc = PARTS + "pdf.worker.min.js";
      return window.pdfjsLib;
    }).catch(function (e) { pdfP = null; throw e; });
    return pdfP;
  }
  function jspdf() { return window.jspdf && window.jspdf.jsPDF ? Promise.resolve() : loadScript(VENDOR + "jspdf.umd.min.js"); }
  var FONT = null;
  function textFont() {
    if (!FONT) FONT = fetch(VENDOR + "sx_text.ttf?v=20261218b").then(function (r) { if (!r.ok) throw new Error("font"); return r.arrayBuffer(); }).then(function (buf) {
      var u = new Uint8Array(buf), s = "", CH = 0x8000;
      for (var i = 0; i < u.length; i += CH) s += String.fromCharCode.apply(null, u.subarray(i, i + CH));
      return btoa(s);
    }).catch(function () { FONT = null; return null; });
    return FONT;
  }

  // 図面1枚の元（PDF のページか画像）。draw(ctx, 元の切り取り範囲, 出す大きさ)
  async function src(sh) {
    if (sh._src) return sh._src;
    if (sh.kind === "pdf") {
      var lib = await pdfLib();
      if (!sh._doc) sh._doc = await lib.getDocument({ data: new Uint8Array(await sh.file.arrayBuffer()), cMapUrl: PARTS + "cmaps/", cMapPacked: true }).promise;
      sh.pages = sh._doc.numPages; sh.page = clamp(sh.page || 1, 1, sh.pages);
      var pg = await sh._doc.getPage(sh.page), v = pg.getViewport({ scale: 1 });
      // intent "print"：PDF を作るときに使う。"display" は画面の描きかえ（requestAnimationFrame）に合わせて進むため、
      // 画面が裏にあると大きな図面で20倍ほど遅くなる（川崎市の多摩区の図面で 45秒→2.4秒）
      sh._src = { w: v.width, h: v.height, draw: async function (ctx, sx, sy, sw, shh, ow, oh, intent) {
        var sc = ow / sw, vp = pg.getViewport({ scale: sc, offsetX: -sx * sc, offsetY: -sy * sc });
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, ow, oh);
        await pg.render({ canvasContext: ctx, viewport: vp, background: "#ffffff", intent: intent || "display" }).promise;
      } };
    } else {
      var bm = await imgOf(sh.file);
      sh.pages = 1; sh.page = 1;
      sh._src = { w: bm.width, h: bm.height, draw: async function (ctx, sx, sy, sw, shh, ow, oh) {
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, ow, oh); ctx.imageSmoothingQuality = "high"; ctx.drawImage(bm, sx, sy, sw, shh, 0, 0, ow, oh);
      } };
    }
    return sh._src;
  }
  function imgOf(blob) {
    if (window.createImageBitmap) return createImageBitmap(blob).catch(function () { return imgEl(blob); });
    return imgEl(blob);
  }
  function imgEl(blob) {
    return new Promise(function (ok, ng) { var u = URL.createObjectURL(blob), im = new Image(); im.onload = function () { ok(im); }; im.onerror = function () { ng(new Error("画像を読めませんでした")); }; im.src = u; });
  }

  // ---------------------------------------------------------------- 画面
  var sec = document.createElement("section");
  sec.className = "blk hy iz no-print"; sec.id = "hy_ichizu"; sec.dataset.tab = "keiyaku";
  sec.innerHTML =
    '<h2 id="sHyIchizu"><span class="no"></span>水害ハザードマップの位置図（重説の添付）</h2>' +
    '<p class="small hy-lead">市町村の図面（PDF・画像）を読み込み、物件の位置を1回押すと印がつきます。洪水・雨水出水（内水）・高潮の3種類をそろえ、添付の PDF（A4）を作ります。ファイルはこの端末の中にだけ保存し、外へ送りません。</p>' +
    '<div class="iz-find"><p class="iz-h">1. 市町村の図面を探す</p><div id="izLinks" class="hy-links"></div>' +
    '<div class="tablewrap"><table class="hy-t" id="izJudge"><tbody></tbody></table></div>' +
    '<div class="iz-maptools" id="izLayers"></div><div id="izMap" class="iz-map" aria-label="参考の地図"></div>' +
    '<p class="small muted">上の判定と地図は、国の「重ねるハザードマップ」（ハザードマップポータルサイト）を見た参考です。重要事項説明には使えません（同サイトの利用規約）。説明には市町村の最新の図面を使います。</p></div>' +
    '<div class="iz-add"><p class="iz-h">2. 図面を読み込んで、物件の位置を押す</p>' +
    '<label class="btn iz-file">図面を追加（PDF・画像）<input type="file" id="izFile" accept="application/pdf,image/*" multiple hidden></label>' +
    '<span class="small muted iz-note" id="izNote"></span></div>' +
    '<div id="izSheets"></div>' +
    '<div class="iz-chk"><p class="iz-h">3. 3種類の図面の有無</p><div class="tablewrap"><table class="hy-t" id="izChk"><tbody></tbody></table></div>' +
    '<p class="small muted">市町村に問い合わせて、水防法に基づく図面を作っていないと確かめた種類は「作成されていない」にします。PDF に「当該宅地又は建物が所在する市町村においては、水防法に基づく〇〇の水害ハザードマップは作成されておりません。」と書きます（国土交通省 Q&amp;A 令和2年7月17日 A4）。市町村の図面はあるが物件の所在地が範囲に入っていない種類（例：海から遠い区の高潮）は「範囲に含まれない」にし、図面の名前を書きます。</p></div>' +
    '<p class="hy-links"><button type="button" class="btn" id="izMake">重説の添付 PDF を作る</button></p>' +
    '<p class="small muted" id="izWarn"></p>';
  var hz = $("hy_hazard");
  if (hz) hz.after(sec); else main.lastElementChild.before(sec);

  function note(t) { var n = $("izNote"); if (n) n.textContent = t || ""; }

  // ---------------------------------------------------------------- 1. 市町村の図面を探す（わがまちハザードマップの一覧・重ねるハザードマップ）
  var CSV = {};
  function csv(n) {
    if (!CSV[n]) CSV[n] = fetch("https://disaportal.gsi.go.jp/hazardmap/uty/hminfo/" + n + ".csv").then(function (r) { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then(function (buf) {
      // 一覧は Shift_JIS（2026-12-26 確かめた）。読めないときは UTF-8 で読む
      var t = ""; try { t = new TextDecoder("shift_jis").decode(buf); } catch (e) { t = ""; }
      if (!/[都道府県]/.test(t)) t = new TextDecoder("utf-8").decode(buf);
      return t.split(/\r?\n/).slice(1).map(function (l) { var a = []; l.replace(/"([^"]*)"/g, function (m, v) { a.push(v); }); return a; }).filter(function (a) { return a.length >= 4; });
    }).catch(function () { CSV[n] = null; return null; });
    return CSV[n];
  }
  function cityOf(addr, rows) {
    var a = String(addr || "").normalize("NFKC").replace(/\s/g, ""), best = null;
    (rows || []).forEach(function (r) {
      var p = r[1], c = r[2]; if (!c) return;
      var hit = a.indexOf(p + c) === 0 || (a.indexOf(p) !== 0 && a.indexOf(c) === 0);
      if (hit && (!best || c.length > best[2].length)) best = r;
    });
    return best;
  }
  function cityName(addr) { var m = /^(?:.{2,3}?[都道府県])?(.+?[市区町村])/.exec(String(addr || "").normalize("NFKC").replace(/\s/g, "")); return m ? m[1] : ""; }
  var LINKS_FOR = null;
  function links() {
    var box = $("izLinks"); if (!box) return;
    var addr = F.addr || "", p = F.pt, key = addr + "|" + (p ? p.lat + "," + p.lng : "");
    if (LINKS_FOR === key) return; LINKS_FOR = key;
    var base = '<a class="btn link" target="_blank" rel="noopener" href="https://disaportal.gsi.go.jp/hazardmap/">わがまちハザードマップ（市町村の図面の一覧）</a>';
    if (!addr) { box.innerHTML = '<span class="hy-wait">所在地を入れると、市町村の図面のページを出します。</span> ' + base; return; }
    box.innerHTML = '<span class="hy-wait">市町村の図面のページを探しています…</span>';
    Promise.all([csv(1), csv(2), csv(3)]).then(function (all) {
      if (LINKS_FOR !== key) return;
      if (!all[0] && !all[1] && !all[2]) { box.innerHTML = '<span class="hy-wait">一覧を読めませんでした。</span> ' + base; return; }
      var h = "", names = ["洪水", "内水", "高潮"], city = "";
      all.forEach(function (rows, i) {
        var r = cityOf(addr, rows);
        if (r) { city = city || r[2]; h += '<a class="btn" target="_blank" rel="noopener" href="' + esc(r[3]) + '">' + esc(r[2]) + "の" + names[i] + "ハザードマップ</a> "; }
        else h += '<span class="iz-miss">' + names[i] + "：一覧に掲載なし</span> ";
      });
      box.innerHTML = h + base;
      if (city) DEF_MAKER = city;
    });
  }
  var DEF_MAKER = "";

  // 国の地図での参考の判定（物件の点の色を読む）
  var HZ = [
    { k: "flood", n: "洪水（想定最大規模）", layer: "01_flood_l2_shinsuishin_data" },
    { k: "naisui", n: "雨水出水（内水）", layer: "02_naisui_data" },
    { k: "takashio", n: "高潮（想定最大規模）", layer: "03_hightide_l2_shinsuishin_data" }
  ];
  // 色と深さ（水害ハザードマップ作成の手引き 図3-3・3-5・表3-2。調べもの_ハザードマップ.md 2章）
  var COL = [[220, 122, 220, "20m以上"], [242, 133, 201, "10〜20m"], [255, 145, 145, "5〜10m"], [255, 183, 183, "3〜5m"], [255, 216, 192, "0.5〜3m（細かい区分では1〜3m）"], [248, 225, 166, "0.5〜1m"], [247, 245, 169, "0.5m未満（細かい区分では0.3〜0.5m）"], [255, 255, 179, "0.3m未満"]];
  function tileOf(lat, lng, z) {
    var n = Math.pow(2, z), x = (lng + 180) / 360 * n, r = lat * Math.PI / 180, y = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
    return { tx: Math.floor(x), ty: Math.floor(y), px: Math.floor((x % 1) * 256), py: Math.floor((y % 1) * 256) };
  }
  async function sample(layer, p) {
    var t = tileOf(p.lat, p.lng, 17);
    var r = await fetch("https://disaportaldata.gsi.go.jp/raster/" + layer + "/17/" + t.tx + "/" + t.ty + ".png");
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(r.status);
    var bm = await imgOf(await r.blob()), c = document.createElement("canvas"); c.width = c.height = 256;
    var x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(bm, 0, 0);
    var d = x.getImageData(t.px, t.py, 1, 1).data;
    return d[3] < 40 ? null : [d[0], d[1], d[2]];
  }
  function depthOf(rgb) {
    var best = null, bd = 1e9;
    COL.forEach(function (c) { var d = Math.abs(c[0] - rgb[0]) + Math.abs(c[1] - rgb[1]) + Math.abs(c[2] - rgb[2]); if (d < bd) { bd = d; best = c; } });
    return bd <= 40 ? best[3] : "色あり（区分は図面の凡例で確認）";
  }
  var JUDGE_FOR = null;
  function judge() {
    var tb = $("izJudge") && $("izJudge").tBodies[0]; if (!tb) return;
    var p = F.pt, key = p ? p.lat.toFixed(6) + "," + p.lng.toFixed(6) : "";
    if (JUDGE_FOR === key) return; JUDGE_FOR = key;
    if (!p) { tb.innerHTML = '<tr><td class="hy-wait">物件の位置が決まると、国の地図での参考の判定を出します。</td></tr>'; return; }
    tb.innerHTML = HZ.map(function (h) { return '<tr><th>' + h.n + '</th><td class="d" id="izJ_' + h.k + '"><span class="hy-wait">調べています…</span></td></tr>'; }).join("");
    HZ.forEach(function (h) {
      sample(h.layer, p).then(function (rgb) {
        if (JUDGE_FOR !== key) return;
        var td = $("izJ_" + h.k); if (!td) return;
        td.innerHTML = rgb ? "<b>" + esc(depthOf(rgb)) + "</b>（物件の点の色から）"
          : h.k === "naisui" ? "色なし。内水のデータは一部の市町村だけなので、市町村の図面で確かめます。"
          : "色なし（想定区域の外か、データの範囲外）。市町村の図面で確かめます。";
      }).catch(function () { var td = $("izJ_" + h.k); if (td && JUDGE_FOR === key) td.innerHTML = '<span class="hy-wait">読めませんでした</span>'; });
    });
  }
  var MAP = null, MK = null, OV = null, OVK = "flood";
  function minimap() {
    var p = F.pt, el = $("izMap");
    if (!el || !window.L) return;
    if (!p) { el.hidden = true; return; }
    el.hidden = false;
    if (!MAP) {
      MAP = L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false }).setView([p.lat, p.lng], 16);
      L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png", { maxZoom: 18, maxNativeZoom: 18, minZoom: 5,
        attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>｜<a href="https://disaportal.gsi.go.jp/hazardmap/copyright/opendata.html" target="_blank" rel="noopener">ハザードマップポータルサイト</a>' }).addTo(MAP);
      MK = L.circleMarker([p.lat, p.lng], { radius: 9, color: "#e11d48", weight: 3, fillOpacity: 0 }).addTo(MAP).bindTooltip("本物件", { permanent: true, direction: "right", className: "iz-tt" });
      var lay = $("izLayers");
      lay.innerHTML = HZ.map(function (h) { return '<label><input type="radio" name="izOv" value="' + h.k + '"' + (h.k === OVK ? " checked" : "") + ">" + h.n.replace(/（.*）/, "") + "</label>"; }).join("") + '<label><input type="radio" name="izOv" value="">重ねない</label>';
      lay.addEventListener("change", function (e) { if (e.target.name === "izOv") { OVK = e.target.value; overlay(); } });
      overlay();
      if (window.ResizeObserver) new ResizeObserver(function () { if (el.clientWidth) MAP.invalidateSize(); }).observe(el);
    } else { MK.setLatLng([p.lat, p.lng]); MAP.setView([p.lat, p.lng], MAP.getZoom()); }
  }
  function overlay() {
    if (OV) { MAP.removeLayer(OV); OV = null; }
    var h = HZ.filter(function (x) { return x.k === OVK; })[0]; if (!h) return;
    OV = L.tileLayer("https://disaportaldata.gsi.go.jp/raster/" + h.layer + "/{z}/{x}/{y}.png", { maxZoom: 18, maxNativeZoom: 17, opacity: 0.65 }).addTo(MAP);
  }

  // ---------------------------------------------------------------- 2. 図面（読み込み・印・凡例）
  function sheetHtml(s) {
    return '<div class="iz-sheet" data-id="' + s.id + '">' +
      '<div class="hy-form iz-meta">' +
      '<label class="hy-f"><span class="hy-l">種類</span><span class="hy-in"><select data-m="type">' + TYPES.map(function (t) { return '<option value="' + t.k + '"' + (s.type === t.k ? " selected" : "") + ">" + esc(t.n) + "</option>"; }).join("") + "</select></span></label>" +
      '<label class="hy-f"><span class="hy-l">図面の名前</span><span class="hy-in"><input data-m="name" value="' + esc(s.name) + '" placeholder="例：〇〇川洪水ハザードマップ"></span></label>' +
      '<label class="hy-f"><span class="hy-l">作成・公表</span><span class="hy-in"><input data-m="maker" value="' + esc(s.maker) + '" placeholder="例：横須賀市"></span></label>' +
      '<label class="hy-f"><span class="hy-l">公表・改定の時期</span><span class="hy-in"><input data-m="date" value="' + esc(s.date) + '" placeholder="例：令和6年3月"></span></label>' +
      '<label class="hy-f"><span class="hy-l">物件の位置の想定（図面で読む）</span><span class="hy-in"><input data-m="read" value="' + esc(s.read || "") + '" placeholder="例：0.5m以上3.0m未満の区域／区域外"></span><small class="hy-src">任意。PDF のまとめに書きます</small></label>' +
      "</div>" +
      '<div class="iz-tools">' +
      '<span class="iz-seg" role="group" aria-label="押したときの動き"><button type="button" data-a="mode" data-v="mark" class="on">印をつける</button><button type="button" data-a="mode" data-v="legend">凡例を囲む</button></span>' +
      '<span class="iz-seg" role="group" aria-label="表示の大きさ"><button type="button" data-a="vz" data-v="1" class="on">全体</button><button type="button" data-a="vz" data-v="2">2倍</button><button type="button" data-a="vz" data-v="4">4倍</button></span>' +
      '<span class="iz-pg" hidden><button type="button" data-a="pg" data-v="-1">前のページ</button><b class="iz-pgn"></b><button type="button" data-a="pg" data-v="1">次のページ</button></span>' +
      '<button type="button" class="btn link" data-a="del">この図面を外す</button></div>' +
      '<p class="small iz-st"></p>' +
      '<div class="iz-view"><div class="iz-stage"><canvas></canvas><div class="iz-lg" hidden></div><div class="iz-mk" hidden><span>本物件</span></div></div></div>' +
      '<div class="hy-form iz-out"><label class="hy-f"><span class="hy-l">添付の範囲</span><span class="hy-in"><select data-m="zoom">' +
      [[1, "図面全体"], [2, "印のまわり（2倍）"], [3, "印のまわり（3倍）"], [4, "印のまわり（4倍）"]].map(function (o) { return '<option value="' + o[0] + '"' + ((s.zoom || 1) === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") +
      '</select></span><small class="hy-src">拡大すると凡例が切れます。「凡例を囲む」で凡例を添付の下に写せます。</small></label></div>' +
      "</div>";
  }
  function sheetEl(s) { return $("izSheets").querySelector('.iz-sheet[data-id="' + s.id + '"]'); }
  function byEl(el) { var w = el.closest(".iz-sheet"); if (!w) return null; var id = w.getAttribute("data-id"); return S.sheets.filter(function (s) { return s.id === id; })[0] || null; }
  function drawSheets() {
    var box = $("izSheets"); if (!box) return;
    box.innerHTML = S.sheets.map(sheetHtml).join("");
    S.sheets.forEach(function (s) { s._vz = 1; s._mode = "mark"; view(s); });
    checks();
  }
  function status(s, t) { var w = sheetEl(s); if (w) w.querySelector(".iz-st").textContent = t || ""; }
  function overlays(s) {
    var w = sheetEl(s); if (!w) return;
    var mk = w.querySelector(".iz-mk"), lg = w.querySelector(".iz-lg");
    mk.hidden = !s.mark; if (s.mark) { mk.style.left = (s.mark.x * 100) + "%"; mk.style.top = (s.mark.y * 100) + "%"; }
    lg.hidden = !s.legend; if (s.legend) { lg.style.left = s.legend.x * 100 + "%"; lg.style.top = s.legend.y * 100 + "%"; lg.style.width = s.legend.w * 100 + "%"; lg.style.height = s.legend.h * 100 + "%"; }
    var t = s.mark ? "印をつけました。位置を直すときは、もう一度押します。" : "図面の上で、物件の位置を1回押してください。";
    if (s._mode === "legend") t = "凡例（色と深さの表）を囲むように、指かマウスでなぞってください。";
    status(s, t + (s.legend ? "（凡例を囲みました）" : ""));
  }
  var VIEWT = {};
  async function view(s) {
    var w = sheetEl(s); if (!w) return;
    var stage = w.querySelector(".iz-stage"), cv = stage.querySelector("canvas"), vw = w.querySelector(".iz-view");
    var tok = VIEWT[s.id] = (VIEWT[s.id] || 0) + 1;
    status(s, "図面を読み込んでいます…");
    try {
      var o = await src(s);
      if (VIEWT[s.id] !== tok) return;
      var cssW = Math.max(200, (vw.clientWidth || 600) - 2) * (s._vz || 1), cssH = cssW * o.h / o.w;
      var dpr = Math.min(2, window.devicePixelRatio || 1), pw = cssW * dpr, ph = cssH * dpr, cap = 14e6;
      if (pw * ph > cap) { var f = Math.sqrt(cap / (pw * ph)); pw *= f; ph *= f; }
      pw = Math.round(pw); ph = Math.round(ph);
      var tmp = document.createElement("canvas"); tmp.width = pw; tmp.height = ph;
      await o.draw(tmp.getContext("2d"), 0, 0, o.w, o.h, pw, ph);
      if (VIEWT[s.id] !== tok) return;
      cv.width = pw; cv.height = ph; cv.getContext("2d").drawImage(tmp, 0, 0); tmp.width = tmp.height = 0;
      stage.style.width = cssW + "px"; stage.style.height = cssH + "px";
      var pgw = w.querySelector(".iz-pg"); pgw.hidden = !(s.pages > 1); w.querySelector(".iz-pgn").textContent = s.page + " / " + s.pages + " ページ";
      overlays(s);
      if (s._vz > 1 && s.mark) { vw.scrollLeft = s.mark.x * cssW - vw.clientWidth / 2; vw.scrollTop = s.mark.y * cssH - vw.clientHeight / 2; }
    } catch (e) {
      status(s, "図面を読めませんでした（" + (e && e.message || e) + "）。PDF に鍵がかかっていないか、壊れていないかを確かめてください。");
    }
  }
  function frac(stage, e) { var r = stage.getBoundingClientRect(); return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) }; }

  // ファイル名がローマ字などのとき（例：tama_tizumen.pdf）、図面の中の文字から種類と名前を推し量る
  var JA = /[\u3040-\u30ff\u4e00-\u9fff]/;
  async function guess(sh) {
    try {
      await src(sh);
      var pg = await sh._doc.getPage(sh.page || 1), tc = await pg.getTextContent(), t = tc.items.map(function (i) { return i.str; }).join("");
      var md = await sh._doc.getMetadata().catch(function () { return null; }), title = md && md.info && md.info.Title ? String(md.info.Title).trim() : "";
      var all = t + " " + title, cnt = function (re) { return (all.match(re) || []).length; };
      var nN = cnt(/内水|雨水出水/g), nT = cnt(/高潮/g), nF = cnt(/洪水/g);
      var tp = nN && nN >= nT && nN >= nF ? "naisui" : nT && nT >= nF ? "takashio" : "flood";
      sh.type = tp;
      sh.name = (tp === "naisui" ? "内水ハザードマップ" : tp === "takashio" ? "高潮ハザードマップ" : "洪水ハザードマップ") + (JA.test(title) ? "（" + title + "）" : "");
      return true;
    } catch (e) { return false; }
  }

  // 図面の追加
  $("izFile").addEventListener("change", async function (e) {
    var files = Array.prototype.slice.call(e.target.files || []); e.target.value = "";
    var guesses = [];
    if (!LOADED) { note("案件を読み込んでいます。少し待ってから、もう一度追加してください。"); return; }
    for (var i = 0; i < files.length; i++) {
      var f = files[i], isPdf = /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name);
      if (!isPdf && !/^image\//.test(f.type)) { note(f.name + " は PDF・画像ではないので読み込みませんでした。"); continue; }
      var nm = f.name.replace(/\.[^.]+$/, ""), t = /内水|雨水/.test(nm) ? "naisui" : /高潮/.test(nm) ? "takashio" : "flood";
      var sh = { id: uid(), type: t, name: nm, maker: DEF_MAKER || cityName(F.addr), date: "", fname: f.name, kind: isPdf ? "pdf" : "img", page: 1, pages: 1, mark: null, legend: null, zoom: 1, file: f };
      S.sheets.push(sh); if (isPdf && !JA.test(nm)) guesses.push(guess(sh));
    }
    note(guesses.length ? "図面を読んでいます…" : "");
    if (guesses.length) {
      var n = (await Promise.all(guesses)).filter(Boolean).length;
      note(n ? "ファイル名が日本語でない図面は、図面の中の文字から種類と名前を入れました。違っていれば直してください。" : "");
    }
    drawSheets(); save();
  });

  var box = $("izSheets");
  // タブを切りかえて幅が変わったら、図面を描きなおす（見えないタブの間は幅が0）
  if (window.ResizeObserver) {
    var lastW = 0, rt = 0;
    new ResizeObserver(function () { var w = box.clientWidth; if (w && Math.abs(w - lastW) > 40) { lastW = w; clearTimeout(rt); rt = setTimeout(function () { S.sheets.forEach(view); }, 200); } }).observe(box);
  }
  box.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-a]"); if (!b) return;
    var s = byEl(b); if (!s) return;
    var a = b.getAttribute("data-a"), v = b.getAttribute("data-v"), w = sheetEl(s);
    if (a === "mode" || a === "vz") {
      Array.prototype.forEach.call(b.parentNode.querySelectorAll("button"), function (x) { x.classList.toggle("on", x === b); });
      if (a === "mode") { s._mode = v; w.querySelector(".iz-stage").classList.toggle("lgmode", v === "legend"); overlays(s); }
      else { s._vz = +v; view(s); }
    } else if (a === "pg") {
      var n = clamp((s.page || 1) + (+v), 1, s.pages || 1); if (n === s.page) return;
      if ((s.mark || s.legend) && !confirm("ページを変えると、このページの印と凡例の囲みを外します。よろしいですか？")) return;
      s.page = n; s.mark = null; s.legend = null; s._src = null; view(s); save(); checks();
    } else if (a === "del") {
      if (!confirm("「" + (s.name || s.fname) + "」をこの案件から外します。よろしいですか？（元のファイルは消えません）")) return;
      S.sheets = S.sheets.filter(function (x) { return x !== s; }); drawSheets(); save();
    }
  });
  box.addEventListener("input", function (e) {
    var el = e.target.closest("[data-m]"); if (!el) return; var s = byEl(el); if (!s) return;
    var k = el.getAttribute("data-m"); s[k] = k === "zoom" ? +el.value : el.value; save(); checks();
  });
  // 押す：印をつける／なぞる：凡例を囲む
  var drag = null;
  box.addEventListener("pointerdown", function (e) {
    var stage = e.target.closest(".iz-stage"); if (!stage) return; var s = byEl(stage); if (!s) return;
    if (s._mode === "legend") { e.preventDefault(); try { stage.setPointerCapture(e.pointerId); } catch (x) {} drag = { s: s, stage: stage, a: frac(stage, e) }; }
    else drag = { s: s, stage: stage, down: { x: e.clientX, y: e.clientY }, mark: true };
  });
  box.addEventListener("pointermove", function (e) {
    if (!drag || drag.mark) return;
    var b = frac(drag.stage, e), a = drag.a;
    drag.s.legend = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }; overlays(drag.s);
  });
  box.addEventListener("pointerup", function (e) {
    if (!drag) return; var d = drag; drag = null;
    if (d.mark) {
      if (Math.abs(e.clientX - d.down.x) > 8 || Math.abs(e.clientY - d.down.y) > 8) return;   // 動かした（スクロール）ときは印をつけない
      d.s.mark = frac(d.stage, e); overlays(d.s); save(); checks(); return;
    }
    if (d.s.legend && (d.s.legend.w < 0.02 || d.s.legend.h < 0.02)) d.s.legend = null;
    overlays(d.s); save();
  });
  box.addEventListener("pointercancel", function () { drag = null; });

  // ---------------------------------------------------------------- 3. 3種類の有無
  function checks() {
    var tb = $("izChk") && $("izChk").tBodies[0]; if (!tb) return;
    tb.innerHTML = LAW3.map(function (k) {
      var list = S.sheets.filter(function (s) { return s.type === k; }), c = S.chk[k];
      var td = list.length ? "<b>図面あり（" + list.length + "枚）</b>" + (list.some(function (s) { return !s.mark; }) ? '<span class="iz-miss">印がまだの図面があります</span>' : "")
        : '<select data-k="' + k + '"><option value=""' + (c.st ? "" : " selected") + '>まだ確かめていない</option><option value="none"' + (c.st === "none" ? " selected" : "") + '>作成されていない（市町村に確認した）</option><option value="out"' + (c.st === "out" ? " selected" : "") + '>図面はあるが、物件の所在地が範囲に含まれない</option></select>' +
          (c.st === "out" ? ' <label class="iz-d iz-dn">図面の名前 <input type="text" data-kn="' + k + '" value="' + esc(c.n || "") + '" placeholder="例：川崎市高潮ハザードマップ（川崎区・幸区・中原区）"></label>' : "") +
          (c.st ? ' <label class="iz-d">確認した日 <input type="date" data-kd="' + k + '" value="' + esc(c.d || "") + '"></label>' : "");
      return "<tr><th>" + TN[k] + '</th><td class="d">' + td + "</td></tr>";
    }).join("");
    warns();
  }
  function warns() {
    var w = [];
    LAW3.forEach(function (k) { if (!S.sheets.some(function (s) { return s.type === k; }) && !S.chk[k].st) w.push(TN[k] + "の図面がまだです");
      if (S.chk[k].st === "out" && !S.chk[k].n && !S.sheets.some(function (s) { return s.type === k; })) w.push(TN[k] + "の図面の名前（範囲に含まれない図面）が空欄です"); });
    S.sheets.forEach(function (s) { if (!s.mark) w.push("「" + (s.name || s.fname) + "」に印がまだです"); if (!s.maker) w.push("「" + (s.name || s.fname) + "」の作成・公表が空欄です"); });
    $("izWarn").textContent = w.length ? "まだのこと：" + w.join("／") + "。このまま作ると、PDF にも「未確認」と出ます。" : "";
  }
  sec.querySelector(".iz-chk").addEventListener("input", function (e) {
    var n = e.target.closest("input[data-kn]"); if (!n) return;
    S.chk[n.getAttribute("data-kn")].n = n.value; save(); warns();
  });
  sec.querySelector(".iz-chk").addEventListener("change", function (e) {
    var s = e.target.closest("select[data-k]"), d = e.target.closest("input[data-kd]");
    if (s) { var k = s.getAttribute("data-k"); S.chk[k].st = s.value; if (s.value && !S.chk[k].d) S.chk[k].d = today(); checks(); save(); }
    if (d) { S.chk[d.getAttribute("data-kd")].d = d.value; save(); }
  });

  // ---------------------------------------------------------------- 添付の PDF
  var K = 8;                          // 1mm を 8px で描く（約 203dpi）
  var FONTS = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic","Meiryo",sans-serif';
  var MPT = 0.3528;                   // 1pt は 0.3528mm
  function Page() {
    var c = document.createElement("canvas"); c.width = 210 * K; c.height = 297 * K;
    var x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
    return { c: c, x: x, runs: [], imgs: [] };
  }
  // 文字を書く（はみ出す所で折り返す）。下の端の y（mm）を返す
  function txt(P, s, xm, ym, pt, o) {
    o = o || {};
    var x = P.x, fpx = pt * MPT * K, lh = pt * MPT * (o.lh || 1.5), maxW = (o.w || 186) * K;
    x.font = (o.bold ? "700 " : "400 ") + fpx + "px " + FONTS; x.fillStyle = o.color || "#111827"; x.textBaseline = "alphabetic";
    var lines = [];
    String(s).split("\n").forEach(function (para) {
      var cur = "";
      for (var i = 0; i < para.length; i++) {
        var ch = para.charAt(i);
        if (cur && x.measureText(cur + ch).width > maxW) { lines.push(cur); cur = ""; if (/[、。）」』]/.test(ch)) { lines[lines.length - 1] += ch; continue; } }
        cur += ch;
      }
      lines.push(cur);
    });
    var y = ym;
    lines.forEach(function (l) {
      var base = y + pt * MPT * 0.95, wpx = x.measureText(l).width, xx = o.right ? xm - wpx / K : xm;
      x.fillText(l, xx * K, base * K);
      if (l.trim()) P.runs.push({ s: l, x: xx, y: base, w: wpx / K, pt: pt });
      y += lh;
    });
    return y;
  }
  function line(P, x0, y0, x1, y1, c, wmm) { var x = P.x; x.strokeStyle = c || "#9aa6b6"; x.lineWidth = (wmm || 0.25) * K; x.beginPath(); x.moveTo(x0 * K, y0 * K); x.lineTo(x1 * K, y1 * K); x.stroke(); }
  function rect(P, x0, y0, w, h, stroke, fill, wmm) { var x = P.x; if (fill) { x.fillStyle = fill; x.fillRect(x0 * K, y0 * K, w * K, h * K); } if (stroke) { x.strokeStyle = stroke; x.lineWidth = (wmm || 0.25) * K; x.strokeRect(x0 * K, y0 * K, w * K, h * K); } }
  function header(P, title, sub) {
    txt(P, title, 12, 11, 13, { bold: true });
    txt(P, sub, 198, 12.5, 8, { right: true, color: "#475569" });
    line(P, 12, 19.5, 198, 19.5, "#0f172a", 0.4);
  }
  var FOOT1 = "図面上の物件の位置（赤い丸）は、当社が追記したおおよその位置です。";
  var FOOT2 = "浸水想定区域に入っていない場合でも、水害が起きないことを意味するものではありません。避難所の位置は各図面でご確認ください。";

  // 図面の切り取り（印つき）を作る
  async function cropImg(s, bw, bh) {
    var o = await src(s), W = o.w, H = o.h, z = s.mark ? (s.zoom || 1) : 1;
    var sx = 0, sy = 0, sw = W, sh = H;
    if (z > 1) {
      sw = W / z; sh = sw * bh / bw;
      if (sh > H) { sh = H; sw = Math.min(W, sh * bw / bh); }
      sx = clamp(s.mark.x * W - sw / 2, 0, W - sw); sy = clamp(s.mark.y * H - sh / 2, 0, H - sh);
    }
    var fit = Math.min(bw / sw, bh / sh), wmm = sw * fit, hmm = sh * fit;
    var ow = Math.round(wmm * 12), oh = Math.round(hmm * 12);
    if (s.kind !== "pdf") { var up = Math.min(1, (sw * 1.6) / ow); ow = Math.round(ow * up); oh = Math.round(oh * up); }
    var c = document.createElement("canvas"); c.width = ow; c.height = oh;
    var x = c.getContext("2d"); await o.draw(x, sx, sy, sw, sh, ow, oh, "print");
    var mk = null;
    if (s.mark) {
      var px = (s.mark.x * W - sx) / sw * ow, py = (s.mark.y * H - sy) / sh * oh, k = ow / wmm, r = 4.2 * k;
      x.lineWidth = 1.1 * k; x.strokeStyle = "#fff"; x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.stroke();
      x.lineWidth = 0.75 * k; x.strokeStyle = "#e11d48"; x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.stroke();
      x.fillStyle = "#e11d48"; x.beginPath(); x.arc(px, py, 0.55 * k, 0, Math.PI * 2); x.fill();
      var fs = 3.4 * k, lx = px + r + 1.2 * k, ly = py - r * 0.4; x.font = "700 " + fs + "px " + FONTS;
      var tw = x.measureText("本物件").width; if (lx + tw + 1.2 * k > ow) lx = px - r - 1.2 * k - tw;
      x.fillStyle = "rgba(255,255,255,.92)"; x.fillRect(lx - 0.8 * k, ly - fs * 0.95, tw + 1.6 * k, fs * 1.3);
      x.strokeStyle = "#e11d48"; x.lineWidth = 0.3 * k; x.strokeRect(lx - 0.8 * k, ly - fs * 0.95, tw + 1.6 * k, fs * 1.3);
      x.fillStyle = "#e11d48"; x.fillText("本物件", lx, ly + fs * 0.15);
      mk = { x: lx / k, y: (ly + fs * 0.15) / k, w: tw / k, pt: 3.4 / MPT };
    }
    return { c: c, w: wmm, h: hmm, mk: mk, outside: z === 1 ? false : null };
  }
  async function legendImg(s, bw, bh) {
    if (!s.legend) return null;
    var o = await src(s), L0 = s.legend, sx = L0.x * o.w, sy = L0.y * o.h, sw = L0.w * o.w, sh = L0.h * o.h;
    var fit = Math.min(bw / sw, bh / sh), wmm = sw * fit, hmm = sh * fit, ow = Math.round(wmm * 12), oh = Math.round(hmm * 12);
    if (s.kind !== "pdf") { var up = Math.min(1, (sw * 1.6) / ow); ow = Math.round(ow * up); oh = Math.round(oh * up); }
    var c = document.createElement("canvas"); c.width = Math.max(1, ow); c.height = Math.max(1, oh);
    await o.draw(c.getContext("2d"), sx, sy, sw, sh, c.width, c.height, "print");
    return { c: c, w: wmm, h: hmm };
  }

  function addrOf() { return (F.addr || "").trim() || "（所在地が未入力）"; }
  function summaryPage(pages, list) {
    var P = Page(), addr = addrOf();
    header(P, "水害ハザードマップにおける宅地建物の所在地", "重要事項説明 添付資料｜作成日 " + jdate(today()));
    var y = 24;
    y = txt(P, "物件の所在地：" + addr, 12, y, 10, { bold: true }) + 1.5;
    y = txt(P, "宅地建物取引業法施行規則第16条の4の3第3号の2に基づき、水防法施行規則第11条第1号の規定により市町村の長が提供する図面（洪水・雨水出水〔内水〕・高潮）における物件の所在地を、以下の図面で示します。", 12, y, 9, { w: 186, color: "#334155" }) + 3;
    // 表
    var cols = [12, 44, 140, 198], rowsY = [y];
    rect(P, 12, y, 186, 7, null, "#eef2f7"); txt(P, "種類", 14, y + 1.6, 9, { bold: true }); txt(P, "説明に使う図面", 46, y + 1.6, 9, { bold: true }); txt(P, "物件の位置", 142, y + 1.6, 9, { bold: true });
    y += 7;
    LAW3.forEach(function (k) {
      var its = list.filter(function (it) { return it.s.type === k; }), c = S.chk[k], y0 = y, y1 = y, y2 = y;
      txt(P, TS[k], 14, y + 1.8, 9.5, { bold: true, w: 29 });
      if (its.length) {
        its.forEach(function (it) {
          y1 = txt(P, (it.s.maker ? it.s.maker + "「" : "「") + (it.s.name || it.s.fname) + "」" + (it.s.date ? "（" + it.s.date + "）" : ""), 46, y1 + 1.8, 9, { w: 92 }) - 0.6;
          y2 = txt(P, (it.s.mark ? "添付資料 " + it.no + " に表示" : "添付資料 " + it.no + "（位置は未表示）") + (it.s.read ? "\n" + it.s.read : ""), 142, y2 + 1.8, 9, { w: 55, color: it.s.mark ? "#111827" : "#b91c1c" }) - 0.6;
        });
      } else if (c.st === "none") {
        y1 = txt(P, "当該宅地又は建物が所在する市町村においては、水防法に基づく" + TS[k] + "の水害ハザードマップは作成されておりません。" + (c.d ? "（" + jdate(c.d) + " 市町村に確認）" : ""), 46, y1 + 1.8, 9, { w: 92 });
        y2 = txt(P, "―", 142, y2 + 1.8, 9);
      } else if (c.st === "out") {
        y1 = txt(P, (cityName(F.addr) || "市町村") + "が水防法に基づき作成した" + TS[k] + "の水害ハザードマップ" + (c.n ? "「" + c.n + "」" : "") + "の範囲に、当該宅地又は建物の所在地は含まれておりません。" + (c.d ? "（" + jdate(c.d) + " 確認）" : ""), 46, y1 + 1.8, 9, { w: 92 });
        y2 = txt(P, "図面の範囲外", 142, y2 + 1.8, 9);
      } else {
        y1 = txt(P, "未確認", 46, y1 + 1.8, 9, { color: "#b91c1c", bold: true });
        y2 = txt(P, "―", 142, y2 + 1.8, 9);
      }
      y = Math.max(y1, y2, y0 + 8) + 1.6;
      rowsY.push(y);
    });
    rowsY.forEach(function (yy) { line(P, 12, yy, 198, yy); });
    cols.forEach(function (xx) { line(P, xx, rowsY[0], xx, y); });
    y += 4;
    var refs = list.filter(function (it) { return it.s.type === "ref"; });
    if (refs.length) {
      y = txt(P, "参考資料（水防法に基づく図面ではありません）", 12, y, 10, { bold: true }) + 1;
      refs.forEach(function (it) { y = txt(P, "・" + (it.s.maker ? it.s.maker + "「" : "「") + (it.s.name || it.s.fname) + "」" + (it.s.date ? "（" + it.s.date + "）" : "") + "　→ 添付資料 " + it.no, 14, y, 9, { w: 184 }); });
      y += 3;
    }
    y = txt(P, "ご注意", 12, y, 10, { bold: true }) + 1;
    ["図面上の物件の位置は、おおよその位置を示したものです。",
      "浸水想定区域に入っていない場合でも、水害の危険が無いことを意味するものではありません。",
      "避難所の位置は、各図面でご確認ください。",
      "図面は、説明の時点で市町村が提供しているものを使用しています（公表・改定の時期は各図面に記載）。"].forEach(function (t) { y = txt(P, "・" + t, 14, y, 9, { w: 184 }); });
    txt(P, PGL(1, pages), 198, 285, 7.5, { right: true, color: "#64748b" });
    return P;
  }
  async function sheetPage(it, n, pages) {
    var s = it.s, P = Page(), isRef = s.type === "ref";
    header(P, isRef ? "参考資料：" + (s.name || s.fname) : "水害ハザードマップ（" + TS[s.type] + "）における物件の位置", "重要事項説明 添付資料 " + it.no);
    var y = 23;
    y = txt(P, "図面：" + (s.maker ? s.maker + "「" : "「") + (s.name || s.fname) + "」" + (s.date ? "（" + s.date + "）" : "") + (s.pages > 1 ? "　" + s.page + "ページ目" : ""), 12, y, 9, { w: 186 });
    y = txt(P, "物件の所在地：" + addrOf(), 12, y, 9, { w: 186 });
    if (s.read) y = txt(P, "物件の位置の想定（図面から）：" + s.read, 12, y, 9, { w: 186, bold: true });
    y += 1;
    if (isRef) {
      rect(P, 12, y, 186, 7, "#b91c1c", "#fef2f2", 0.3);
      txt(P, "参考資料：この図面は、水防法に基づく図面ではありません。", 15, y + 1.7, 9.5, { bold: true, color: "#b91c1c" });
      y += 9;
    }
    var footTop = 297 - 12 - 13, lg = null, lgH = 0;
    if (s.legend) {
      // 凡例は、地図の切り取りと同じくらいの縮み方にする（小さすぎて字が読めないのを防ぐ）。高さは 46〜70mm
      var o0 = await src(s), z0 = s.mark ? (s.zoom || 1) : 1, mpu = 186 / (o0.w / z0);
      var nw = s.legend.w * o0.w * mpu, nh = s.legend.h * o0.h * mpu, lh = clamp(nh, 46, 70);
      if (nw * lh / nh > 186) lh = 186 * nh / nw;
      lg = await legendImg(s, 186, lh); if (lg) lgH = lg.h + 6;
    }
    var bh = footTop - 2 - lgH - y, bw = 186;
    var im = await cropImg(s, bw, bh), ix = 12 + (bw - im.w) / 2;
    P.imgs.push({ c: im.c, x: ix, y: y, w: im.w, h: im.h });
    rect(P, ix, y, im.w, im.h, "#64748b", null, 0.25);
    if (im.mk) P.runs.push({ s: "本物件", x: ix + im.mk.x, y: y + im.mk.y, w: im.mk.w, pt: im.mk.pt });
    if (!s.mark) txt(P, "※ この図面には、物件の位置の印がまだありません。", 12, y + im.h + 0.8, 8.5, { color: "#b91c1c", bold: true });
    if (lg) {
      var ly = y + im.h + 4.5;
      txt(P, "凡例（図面から写したもの）", 12, ly - 3.8, 7.5, { color: "#475569" });
      P.imgs.push({ c: lg.c, x: 12, y: ly, w: lg.w, h: lg.h }); rect(P, 12, ly, lg.w, lg.h, "#94a3b8", null, 0.2);
    }
    var fy = footTop;
    line(P, 12, fy - 1, 198, fy - 1, "#cbd5e1", 0.2);
    fy = txt(P, "出典：" + (s.maker || "（作成者が未入力）") + "「" + (s.name || s.fname) + "」。" + FOOT1, 12, fy, 7.5, { w: 186, color: "#334155" });
    txt(P, FOOT2, 12, fy, 7.5, { w: 186, color: "#334155" });
    txt(P, PGL(n, pages), 198, 285, 7.5, { right: true, color: "#64748b" });
    return P;
  }
  function advOf(c) { var n = c.charCodeAt(0); return n < 0x2000 || (n >= 0xFF61 && n <= 0xFF9F) ? 500 : 1000; }
  function putRun(pdf, r) {
    var t = r.s.replace(/[\uD800-\uDFFF]/g, ""); if (!t) return;
    var nat = 0; for (var i = 0; i < t.length; i++) nat += advOf(t.charAt(i));
    var fsmm = r.pt * MPT, natmm = nat / 1000 * fsmm;
    pdf.setFontSize(r.pt);
    pdf.text(t, r.x, r.y, { renderingMode: "invisible", horizontalScale: natmm > 0 ? clamp(r.w / natmm, 0.2, 5) : 1 });
  }
  var PGL = function (n, pages) { return n + " / " + pages; };   // ページ番号の書き方（調査資料につなげるときは通しの番号）
  function sheetList() {
    return S.sheets.slice().sort(function (a, b) { var o = { flood: 0, naisui: 1, takashio: 2, ref: 3 }; return o[a.type] - o[b.type]; })
      .map(function (s, i) { return { s: s, no: i + 2 }; });
  }
  // pdf にページを足す（first=true のときは今のページに描く）
  async function addPages(pdf, hasFont, first, onStep) {
    var list = sheetList(), pages = list.length + 1;
    var put = function (P, isFirst) {
      if (!isFirst) pdf.addPage("a4", "portrait");
      pdf.addImage(P.c.toDataURL("image/png"), "PNG", 0, 0, 210, 297, undefined, "FAST");
      P.imgs.forEach(function (im) { pdf.addImage(im.c.toDataURL("image/jpeg", 0.9), "JPEG", im.x, im.y, im.w, im.h, undefined, "FAST"); im.c.width = im.c.height = 0; });
      if (hasFont) P.runs.forEach(function (r) { putRun(pdf, r); });
      P.c.width = P.c.height = 0;
    };
    onStep && onStep(1, pages);
    put(summaryPage(pages, list), first);
    for (var i = 0; i < list.length; i++) {
      onStep && onStep(i + 2, pages);
      put(await sheetPage(list[i], i + 2, pages), false);
      await new Promise(function (ok) { setTimeout(ok, 20); });
    }
    return pages;
  }
  async function make(onStep) {
    await jspdf();
    var font64 = await textFont();
    var pdf = new window.jspdf.jsPDF({ unit: "mm", format: "a4", compress: true }), hasFont = false;
    if (font64) { try { pdf.addFileToVFS("sx_text.ttf", font64); pdf.addFont("sx_text.ttf", "SxText", "normal", "Identity-H"); pdf.setFont("SxText", "normal"); hasFont = true; } catch (e) { hasFont = false; } }
    var pages = await addPages(pdf, hasFont, true, onStep);
    var name = ("【重説添付】水害ハザードマップ_" + (F.addr || "物件")).replace(/[\\/:*?"<>|\s]/g, "_") + ".pdf";
    return { blob: pdf.output("blob"), name: name, pages: pages, text: hasFont };
  }
  // 調査資料（pdf_make.js）の後ろにつなげる。offset＝前のページ数、total＝全部のページ数
  async function appendTo(pdf, hasFont, offset, total, onStep) {
    if (!S.sheets.length) return 0;
    var keep = PGL; PGL = function (n) { return (offset + n) + " / " + total; };
    try { if (hasFont) pdf.setFont("SxText", "normal"); return await addPages(pdf, hasFont, false, onStep); }
    finally { PGL = keep; }
  }
  function panel(html) {
    var d = $("izPanel");
    if (!d) { d = document.createElement("div"); d.id = "izPanel"; d.className = "print-guide no-print"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "添付の PDF"); document.body.appendChild(d); }
    d.innerHTML = '<div class="pg-in">' + html + "</div>";
    return d;
  }
  $("izMake").addEventListener("click", function () {
    var d = panel('<p class="pg-t">添付の PDF を作っています</p><p class="pg-why" id="izStep">準備しています…</p>');
    var t0 = Date.now();
    make(function (n, all) { var s = $("izStep"); if (s) s.textContent = n + " / " + all + " ページ目を作っています…"; }).then(function (r) {
      var file = null; try { file = new File([r.blob], r.name, { type: "application/pdf" }); } catch (e) {}
      var url = URL.createObjectURL(r.blob), canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
      d = panel('<p class="pg-t">添付の PDF ができました（' + r.pages + " ページ）</p>" +
        '<p class="pg-why">' + (canShare ? "「共有・プリント」から印刷・保存できます。" : "「PDF を開く」で開き、印刷・保存できます。") + "</p>" +
        ($("izWarn").textContent ? '<p class="pg-note">' + esc($("izWarn").textContent) + "</p>" : "") +
        '<div class="pg-btns">' + (canShare ? '<button type="button" class="btn" id="izShare">共有・プリント</button>' : "") +
        '<a class="btn' + (canShare ? " link" : "") + '" href="' + url + '" download="' + esc(r.name) + '" target="_blank" rel="noopener">PDF を開く</a>' +
        '<button type="button" class="btn link" id="izClose">閉じる</button></div>');
      d.querySelector("#izClose").addEventListener("click", function () { d.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 60000); });
      var sb = d.querySelector("#izShare"); if (sb) sb.addEventListener("click", function () { navigator.share({ files: [file], title: r.name.replace(/\.pdf$/, "") }).catch(function () {}); });
      window.__izPdfLast = { name: r.name, pages: r.pages, size: r.blob.size, text: r.text, ms: Date.now() - t0, blob: r.blob };
    }).catch(function (e) {
      d = panel('<p class="pg-t">添付の PDF を作れませんでした</p><p class="pg-why">' + esc(e && e.message || e) + '</p><div class="pg-btns"><button type="button" class="btn link" id="izClose">閉じる</button></div>');
      d.querySelector("#izClose").addEventListener("click", function () { d.remove(); });
      window.__izPdfLast = { error: String(e && e.message || e) };
    });
  });

  // ---------------------------------------------------------------- 案件が変わったとき
  function refresh() {
    try { F = window.sxFacts ? window.sxFacts() || {} : {}; } catch (e) { F = {}; }
    var pid = F.pid || "cur";
    links(); judge(); minimap();
    if (pid !== PID) {
      PID = pid; LOADED = false;
      load(pid).then(function (b) { if (PID !== pid) return; S = b; LOADED = true; drawSheets(); });
    }
  }
  refresh();
  document.addEventListener("sx:facts", refresh);
  window.sxIchizu = {
    state: function () { return S; }, make: make,                                     // 確かめ用
    pageCount: function () { return S.sheets.length ? S.sheets.length + 1 : 0; },     // 調査資料につなげるページ数
    appendTo: appendTo, sample: sample, depthOf: depthOf, sheets: sheetList,
    loaded: function () { return LOADED; }
  };
})();
