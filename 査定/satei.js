/* 査定β版の画面。所在地 → 都市計画・周辺相場・連たん、物件資料 → 面積・権利関係・土地形状。
   計算は satei_core.js、資料の読み取りは reader.js（物件ノートと同じ処理）、都市計画は 物件調査/survey_core.js を使う。 */
(function () {
  "use strict";
  var SC = window.SateiCore, C = window.SOUBA_CALC, X = window.BukkenExtract, T = window.BukkenTouki, K = window.Katachi, R = window.SateiReader;
  var KEY = "fudosanSatei.v1", TSUBO = 3.30578;
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function n2(v, d) { return v == null || isNaN(v) ? "—" : (+v).toLocaleString("ja-JP", { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d }); }
  function m2t(v) { return v == null || isNaN(v) ? "—" : n2(v) + "㎡（" + n2(v / TSUBO) + "坪）"; }
  function yenTxt(v) { return v == null ? "—" : v >= 1e4 && v % 100 === 0 ? (v / 1e4).toLocaleString("ja-JP", { maximumFractionDigits: 2 }) + "万円" : v.toLocaleString("ja-JP") + "円"; }
  function newId() { return "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function script(src) {
    return new Promise(function (ok, ng) { var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = function () { ng(new Error("読み込めませんでした：" + src)); }; document.head.appendChild(s); });
  }

  // ---------------------------------------------------------------- 保存
  var ST = { q: "", pt: null, km: "1", docs: [], coords: "", rx: null };
  try { Object.assign(ST, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) {}
  ST.docs = (ST.docs || []).filter(function (d) { return d && d.id; });
  if (!ST.pid) ST.pid = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);   // 物件ごとの記録の番号（props_store.js）
  var PREVIEW = {};   // 資料の1ページ目の画像（保存しない）
  function save() {
    try {
      var o = { pid: ST.pid, link: ST.link || "", q: ST.q, pt: ST.pt, km: ST.km, coords: ST.coords, rx: ST.rx, gs: ST.gs, na: ST.na, noBldg: ST.noBldg, docs: ST.docs.map(function (d) { return Object.assign({}, d, { text: String(d.text || "").slice(0, 80000), again: (d.again || []).map(function (x) { return String(x).slice(0, 80000); }) }); }) };
      localStorage.setItem(KEY, JSON.stringify(o));
      propsMirror(o); newTopShow();
    } catch (e) { $("fileStatus").textContent = "端末の保存容量不足のため、読み取り結果を保存できません（画面を閉じると消去されます）。"; }
  }

  function newTopShow() { var b = document.getElementById("newTop"); if (b) b.hidden = !(ST.pt || ST.docs.length || ST.link); }
  // 物件ごとの保存（この端末の中）。所在地・資料・リンクのどれかがあれば、一覧に残す
  var propsTimer = 0;
  function propsTitle(o) { return (o.pt && o.pt.label) || o.q || (o.gs && o.gs.addr) || ""; }
  function propsMirror(o) {
    if (!window.SateiProps || !(o.pt || (o.docs && o.docs.length) || o.link)) return;
    clearTimeout(propsTimer);
    propsTimer = setTimeout(function () {
      var ph = null; try { ph = localStorage.getItem(PHOTO_KEY); } catch (e) {}
      window.SateiProps.put({ id: o.pid, savedAt: Date.now(), title: propsTitle(o), link: o.link || "", docsN: (o.docs || []).length, st: o, photo: ph || null }).then(propsCount);
    }, 600);
  }

  // ---------------------------------------------------------------- 地図
  // PDF を作るとき、どの端末でも地図を同じ大きさ・同じ縮尺で写すため、作った地図を覚えておく（pdf_make.js が使う）
  if (L.Map && L.Map.addInitHook && !window.__sxMapHook) { window.__sxMapHook = 1; L.Map.addInitHook(function () { (window.__sxMaps = window.__sxMaps || []).push(this); }); }
  var map = L.map("map", { scrollWheelZoom: true }).setView([35.45, 139.55], 11);
  // 印刷・PDF に出る地図は OpenStreetMap（出典を書けば印刷して配れる）。地理院の地図に印を足して配る形は測量法の承認が要る場合があるため（2026-12-26 SHUさん「ややこしいことは避けて」）
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, maxNativeZoom: 19, minZoom: 5,
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }).addTo(map);
  // 印刷では地図の枠が画面より狭くなるので、画面と同じ大きさの地図を枠のまん中に置く（査定地点が中央に来るように）
  function mapVars() { var z = map.getSize(); if (z.x > 0) { document.documentElement.style.setProperty("--mapw", z.x + "px"); document.documentElement.style.setProperty("--maph", z.y + "px"); } }
  map.on("resize load", mapVars); setTimeout(mapVars, 0);
  var pin = null, ring = null, ring100 = null;
  function drawPin() {
    [pin, ring, ring100].forEach(function (l) { if (l) map.removeLayer(l); });
    pin = ring = ring100 = null;
    if (!ST.pt) return;
    var ll = [ST.pt.lat, ST.pt.lng];
    ring = L.circle(ll, { radius: +ST.km * 1000, color: "#44c8ff", weight: 1.5, fillColor: "#44c8ff", fillOpacity: 0.07, interactive: false, className: "sx-ring" }).addTo(map);
    ring100 = L.circle(ll, { radius: 100, color: "#1ed3a6", weight: 1.2, dashArray: "3 4", fill: false, interactive: false, className: "sx-ring100" }).addTo(map);
    pin = L.marker(ll, { interactive: false, keyboard: false, icon: L.divIcon({ className: "sx-pin", iconSize: [64, 64], iconAnchor: [32, 32],
      html: '<span class="pulse"></span><span class="xh h"></span><span class="xh v"></span><span class="dot"></span>' }) }).addTo(map);
  }
  // 相場の集計範囲の円が入る大きさに地図を合わせる
  function fitRing() { if (ST.pt) map.fitBounds(L.latLng(ST.pt.lat, ST.pt.lng).toBounds(+ST.km * 2000), { padding: [10, 10], maxZoom: 16 }); }
  map._sxRefit = function () { if (ST.pt) { map.fitBounds(L.latLng(ST.pt.lat, ST.pt.lng).toBounds(+ST.km * 2000), { padding: [10, 10], maxZoom: 16, animate: false }); return true; } };
  map.on("click", function (e) { setPoint(e.latlng.lat, e.latlng.lng, "地図で指定した地点", false); });

  // ---------------------------------------------------------------- 住所検索（国土地理院）
  var PREF_RE = /^(北海道|青森県|岩手県|宮城県|秋田県|山形県|福島県|茨城県|栃木県|群馬県|埼玉県|千葉県|東京都|神奈川県|新潟県|富山県|石川県|福井県|山梨県|長野県|岐阜県|静岡県|愛知県|三重県|滋賀県|京都府|大阪府|兵庫県|奈良県|和歌山県|鳥取県|島根県|岡山県|広島県|山口県|徳島県|香川県|愛媛県|高知県|福岡県|佐賀県|長崎県|熊本県|大分県|宮崎県|鹿児島県|沖縄県)/;
  function msg(t, err) { var m = $("searchMsg"); m.textContent = t; m.classList.toggle("err", !!err); }
  // 前の物件の資料が残っているときに、別の所在地を調べた場合は「新しい物件にするか」を聞く
  // （2026-12-16 SHUさん「物件資料添付した後の保存やクリアがないと、ずっと住所打っても資料のデータが優先されてしまう」）
  function townKey(t) {
    t = half(String(t || "")).replace(/\s|　/g, "").replace(PREF_RE, "").replace(/大字|字/g, "");
    var m = t.search(/[0-9]/); return m > 0 ? t.slice(0, m) : t;
  }
  function sameTown(a, b) { a = townKey(a); b = townKey(b); return !!a && !!b && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0); }
  function oldProperty(q) {
    if (!(ST.docs.length || ST.link)) return false;
    var known = [ST.q, docAddress(), ST.pt && ST.pt.label !== "地図で指定した地点" ? ST.pt.label : ""].filter(Boolean);
    if (!known.length) return false;
    return !known.some(function (k) { return sameTown(q, k); });
  }
  function search(q) {
    q = String(q || "").trim();
    if (!q) { msg("所在地を入力してください。", true); return; }
    if (oldProperty(q)) {
      var was = (ST.pt && ST.pt.label) || docAddress() || ST.q || "前の物件";
      if (confirm("読み込み済みの物件資料（" + ST.docs.length + "件）は「" + was + "」のものです。\n\n" +
        "［OK］新しい物件として「" + q + "」を調査します。資料と入力は空になります（今の物件は「保存した物件」に残ります）。\n" +
        "［キャンセル］資料を残したまま、この所在地で調べなおします（同じ物件の所在地の修正）。")) { propsFresh(null, q); return; }
    }
    ST.q = q; save();
    msg("国土地理院の住所検索で検索中です。");
    (window.SURVEY_INDEX ? Promise.resolve() : script("../物件調査/data/tiles/index.js").catch(function () {})).then(function () { return fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + encodeURIComponent(q))
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (list) {
        var all = (list || []).filter(function (h) { return h && h.properties && PREF_RE.test(h.properties.title); });
        if (!all.length) { msg("該当する所在地が見つかりません。都道府県・市区町村名から入力してください。", true); return; }
        var hit = all[0], title = hit.properties.title;
        if (!finerThanMuni(title)) { msg("地点を特定できませんでした（" + title + " まで）。町名・番地まで入力してください。", true); return; }
        msg("検索結果：" + title + (all.length > 1 ? "（他の候補 " + (all.length - 1) + " 件。異なる場合は町名以下まで入力してください）" : ""));
        var c = hit.geometry.coordinates; setPoint(c[1], c[0], title, true);
      })
      .catch(function () { msg("住所検索に接続できません。通信状況を確認するか、地図のクリックで地点を指定してください。", true); }); });
  }
  // 結果が市区町村までしか当たっていないとき（「横浜市戸塚区」だけ等）は地点を決めない（物件調査と同じ判定）
  function finerThanMuni(title) {
    var names = (window.SURVEY_INDEX && window.SURVEY_INDEX.names) || {}, best = "";
    Object.keys(names).forEach(function (c) { var nm = names[c]; if (title.indexOf(nm) === 0 && nm.length > best.length) best = nm; });
    if (!best) return /[区市町村].+/.test(title.replace(PREF_RE, ""));
    return title.length > best.length;
  }
  // 上の入力欄は、所在地とGoogleドライブのリンクの両方を受け付ける（2026-12-12 SHUさん「リンク貼り付けるところは上で完結」）
  function hasUrl(t) { return /https?:\/\/|(^|\s)(drive|docs)\.google\.com\//i.test(String(t || "")); }
  $("searchForm").addEventListener("submit", function (e) { e.preventDefault(); var v = $("q").value; if (hasUrl(v)) linkFlow(v); else search(v); });
  $("q").addEventListener("paste", function () { var qi = this; setTimeout(function () { if (hasUrl(qi.value)) linkFlow(qi.value); }, 0); });

  var seq = 0;
  // 住所の全角の数字・ハイフンを半角に（「小雀町２２１５番地」→「小雀町2215番地」。表示・PDFの題名をそろえるため）
  function half(t) { return String(t || "").replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).replace(/[－‐]/g, "-"); }
  if (ST.pt && ST.pt.label) ST.pt.label = half(ST.pt.label);
  function setPoint(lat, lng, label, zoom) {
    ST.pt = { lat: lat, lng: lng, label: half(label) }; save();
    drawPin();
    if (zoom) fitRing(); else map.panTo([lat, lng]);
    run();
  }
  async function run() {
    var my = ++seq;
    if (!ST.pt) return;
    $("cityPlan").innerHTML = '<p class="muted">都市計画を取得しています…</p>';
    $("souba").innerHTML = '<p class="muted">周辺相場を集計しています…</p>';
    $("rentan").innerHTML = '<p class="muted">取得しています…</p>';
    $("kotsu").innerHTML = '<p class="muted">最寄駅・バス停を調べています…</p>'; CUR.kotsu = null; CUR.verdict = null; CUR.souba = null;
    document.body.classList.add("scanning"); renderTarget();
    var sv = null;
    try { sv = await survey(ST.pt.lat, ST.pt.lng); } catch (e) { sv = { fail: true }; }
    if (my !== seq) return;
    CUR.sv = sv;
    document.body.classList.remove("scanning");
    renderCityPlan(sv);
    renderGaiyou();
    soubaRun(my);
    kotsuRun(my);
    rentanRun(my, false);
    shuhenRun(my);
    $("toMap").href = "../相場マップ試作/web/index.html";
  }
  // ---------------------------------------------------------------- 3-4 周辺施設（../周辺施設/shuhen.js）
  var SHU = { r: 1000, res: null };
  async function shuhenRun(my, fresh) {
    var el = $("shuhen"); if (!el || !window.SHUHEN || !ST.pt) return;
    el.innerHTML = '<p class="muted">周辺の施設を調べています…</p>'; SHU.res = null; CUR.shuhen = null;
    var res;
    try { res = await SHUHEN.collect(ST.pt.lat, ST.pt.lng, { base: "../周辺施設/", radius: 1000, fresh: !!fresh, addr: (ST.pt.label || "") + " " + (ST.q || "") }); }
    catch (e) { if (my === seq) el.innerHTML = '<p class="note alert">周辺施設を読み込めませんでした（' + esc(e.message) + "）。</p>"; return; }
    if (my !== seq) return;
    SHU.res = res; CUR.shuhen = res; shuhenDraw();
  }
  function shuhenDraw() {
    var el = $("shuhen"); if (!SHU.res || !el) return;
    SHUHEN.render(el, SHU.res, { radius: SHU.r, onRetry: function () { shuhenRun(seq, true); } });
    var c = SHUHEN.cemeteryAdjacent(SHU.res);
    if (c) el.insertAdjacentHTML("afterbegin", '<p class="note caution"><b>隣接する墓地の可能性</b>：' + (c.d === 0 ? "調査地点が" + esc(c.name || "墓地") + "の敷地の中にあります（検索点の位置のため、物件の位置を地図で指定しなおしてください）" : esc(c.name || "墓地") + "の敷地まで" + esc(SHUHEN.dTxt(c.d, c.area))) +
      "。墓地に接する宅地は、相続税の評価で「利用価値が著しく低下している宅地」として10%の減額が認められる場合があります（国税庁 タックスアンサー No.4617）。道路をはさむ場合は一般に対象外です。査定額には自動で反映していません（地点の位置は検索点のため、現地で接道・隣地を確認）。</p>");
  }
  Array.prototype.forEach.call(document.querySelectorAll("#shuSeg button"), function (b) {
    b.addEventListener("click", function () {
      SHU.r = +b.getAttribute("data-r");
      Array.prototype.forEach.call(document.querySelectorAll("#shuSeg button"), function (x) { x.classList.toggle("on", x === b); });
      shuhenDraw();
    });
  });
  var CUR = { sv: null, souba: null };
  function isChosei() { return !!(CUR.sv && CUR.sv.kuiki && CUR.sv.kuiki.code === 23); }

  // ---------------------------------------------------------------- 01 都市計画（物件調査のデータ）
  var SV_TILES = {};
  async function survey(lat, lng) {
    if (!window.SURVEY_INDEX) await script("../物件調査/data/tiles/index.js");
    var S = window.SURVEY, IX = window.SURVEY_INDEX, key = S.tileKey(IX.meta.grid, lat, lng);
    if (!SV_TILES[key]) {
      if (!S.hasTile(IX, key)) return { inData: false };
      if (!(window.SURVEY_TILES && window.SURVEY_TILES[key])) await script("../物件調査/data/tiles/" + key + ".js");
      SV_TILES[key] = S.prepareTile(IX, key, window.SURVEY_TILES[key]);
    }
    var res = S.lookup(SV_TILES[key], lat, lng);
    try { res.kukaku = await kukakuAt(lat, lng); } catch (e) { res.kukaku = { fail: true }; }
    return res;
  }
  // 土地区画整理事業の区域と都市計画道路（国土数値情報 A55・2024年度。../物件調査/scripts/build_kukaku.py で作成）
  async function kukakuAt(lat, lng) {
    if (!window.SX_KUKAKU_INDEX) await script("../物件調査/data/kukaku/index.js");
    var M = window.SX_KUKAKU_INDEX, k = Math.floor((lng - M.lon0) / M.w) + "_" + Math.floor((lat - M.lat0) / M.h);
    var out = { tochiku: [], douroM: null };
    if (M.keys.indexOf(k) < 0) return out;
    if (!(window.SX_KUKAKU && window.SX_KUKAKU[k])) await script("../物件調査/data/kukaku/" + k + ".js");
    var T = window.SX_KUKAKU[k], q = M.q, kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110574;
    var dec = function (a) { var pts = [], x = 0, y = 0; for (var i = 0; i < a.length; i += 2) { if (i === 0) { x = a[0]; y = a[1]; } else { x += a[i]; y += a[i + 1]; } pts.push([x / q, y / q]); } return pts; };
    T.t.forEach(function (f) {
      var inside = false;
      f[3].forEach(function (r) {
        var p = dec(r);
        for (var i = 0, j = p.length - 1; i < p.length; j = i++) {
          if ((p[i][1] > lat) !== (p[j][1] > lat) && lng < (p[j][0] - p[i][0]) * (lat - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) inside = !inside;
        }
      });
      if (inside && out.tochiku.indexOf(f[0] || "土地区画整理事業") < 0) out.tochiku.push(f[0] || "土地区画整理事業");
    });
    T.d.forEach(function (f) {
      f[3].forEach(function (r) {
        var p = dec(r);
        for (var i = 1; i < p.length; i++) {
          var ax = (p[i - 1][0] - lng) * kx, ay = (p[i - 1][1] - lat) * ky, bx = (p[i][0] - lng) * kx, by = (p[i][1] - lat) * ky;
          var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
          var d = Math.hypot(ax + t * dx, ay + t * dy);
          if (out.douroM == null || d < out.douroM) out.douroM = d;
        }
      });
    });
    return out;
  }
  function kukakuOther(sv) {   // 物件概要書・物件の項目の「その他の制限」に入れる文
    var a = [], kk = sv && sv.kukaku;
    if (!kk || kk.fail) return a;
    if (kk.tochiku.length) a.push("土地区画整理事業の区域（" + esc(kk.tochiku.join("、")) + "）");
    if (kk.douroM != null && kk.douroM <= 30) a.push("都市計画道路の計画線まで約" + Math.round(kk.douroM) + "m（計画区域にかかるかは要確認）");
    return a;
  }
  function stateTxt(st, yes) { return st === "yes" ? yes : st === "nodata" ? '<span style="color:var(--caution)">データなし（役所で確認）</span>' : st === "unknown" ? "不明（役所で確認）" : "指定なし"; }
  function renderCityPlan(r) {
    var h = '<p class="place">' + esc(ST.pt.label) + '</p><p class="sub">緯度 ' + ST.pt.lat.toFixed(6) + "　経度 " + ST.pt.lng.toFixed(6) + (r && r.muni && r.muni.name ? "　" + esc(r.muni.pref + r.muni.name) : "") + "</p>";
    if (!r || r.fail) { $("cityPlan").innerHTML = h + '<p class="note alert">都市計画データを読み込めませんでした。物件調査で確認してください。</p>'; return; }
    if (!r.inData || (!r.youto && !r.kuiki && !r.toshiKeikaku)) { $("cityPlan").innerHTML = h + '<p class="note caution">この地点の都市計画データがありません（都市計画区域外、またはデータ未整備）。市区町村で確認してください。</p>'; return; }
    if (isChosei()) h += '<div class="chosei-flag"><b>市街化調整区域</b>です。原則として建築が制限されます（開発許可・建築許可が必要）。連たんの目安は3-3を参照。</div>';
    var y = r.youto, rows = [];
    rows.push(["区域区分", r.kuiki ? esc(r.kuiki.name) : r.toshiKeikaku ? "非線引き都市計画区域" : "—"]);
    rows.push(["用途地域", y ? esc(y.name) + (r.youtoMixed ? '<span class="s">敷地が複数の用途地域にかかる可能性あり</span>' : "") : (isChosei() ? "指定なし（市街化調整区域）" : "指定なし")]);
    if (y) {
      rows.push(["建ぺい率", y.kenpei > 0 ? y.kenpei + "%" + (y.fill2019 ? '<span class="s">2019年度データで補完（古い可能性）</span>' : "") : "データなし"]);
      rows.push(["容積率", y.youseki > 0 ? y.youseki + "%" + (y.tokurei ? "（特例容積率適用区域）" : "") : "データなし"]);
      if (y.takasa > 0) rows.push(["絶対高さ", y.takasa + "m"]);
      if (y.minArea > 0) rows.push(["敷地面積の最低限度", y.minArea + "㎡"]);
      if (y.gaiheki > 0) rows.push(["外壁の後退距離", y.gaiheki + "m"]);
    }
    rows.push(["高度地区", r.koudo ? esc(r.koudo.name) + (r.koudo.max > 0 ? "（最高" + r.koudo.max + "m）" : "") : stateTxt(r.koudoState, "")]);
    rows.push(["防火・準防火", stateTxt(r.bouka.state, esc(r.bouka.name))]);
    rows.push(["地区計画", stateTxt(r.chikuState, r.chiku.map(function (c) { return esc(c.name); }).join("、"))]);
    if (r.kukaku && !r.kukaku.fail) {
      var kk = r.kukaku;
      rows.push(["土地区画整理事業", kk.tochiku.length ? "<b>区域内</b>（" + esc(kk.tochiku.join("、")) + '）<span class="s">都市計画決定された施行区域に含まれます。施行中か換地処分済みかはデータに無いため、市区町村で確認（施行中は仮換地・建築等の許可〔土地区画整理法76条〕・清算金の有無）</span>' : "区域外（都市計画データの範囲）"]);
      rows.push(["都市計画道路", kk.douroM != null && kk.douroM <= 30 ? "<b>計画線まで約" + Math.round(kk.douroM) + 'm</b><span class="s">計画幅員によっては敷地が計画区域にかかります。区域内は建築の許可〔都市計画法53条〕が必要なため、市区町村で計画図を確認</span>'
        : kk.douroM != null && kk.douroM <= 100 ? "計画線まで約" + Math.round(kk.douroM) + "m（敷地にかかる可能性は低い）" : "周辺100m以内に計画線なし（都市計画データの範囲）"]);
    }
    if (r.fuchi && r.fuchi.length) rows.push(["風致地区", r.fuchi.map(function (f) { return esc(f.name); }).join("、")]);
    if (r.other && r.other.length) rows.push(["その他の地域地区", r.other.map(function (o) { return esc(o.kind + (o.name && o.name !== o.kind ? "（" + o.name + "）" : "")); }).join("、")]);
    if (r.edgeM != null && r.edgeM < 15) rows.push(["注意", "用途地域の境界まで約" + Math.round(r.edgeM) + "m（敷地がまたがる場合は過半の地域の制限）"]);
    h += '<div class="tablewrap"><table class="kv"><tbody>' + rows.map(function (x) { return "<tr><th>" + x[0] + "</th><td>" + x[1] + "</td></tr>"; }).join("") + "</tbody></table></div>";
    var m = r.muni || {};
    h += '<p class="src-line">出典：' + (r.src === "T" ? "東京都都市整備局「都市計画決定情報GISデータ」" : "国土交通省「国土数値情報（都市計画決定情報）」2024年度版" + (m.name ? "（" + esc(m.name) + "の時点：" + esc(m.asOf || "記載なし") + "）" : "")) + (m.note ? "。注記：" + esc(m.note) : "") +
      '　<a href="../物件調査/index.html?q=' + encodeURIComponent(ST.q || "") + '">物件調査で高さ制限・チェックリストを見る</a></p>';
    $("cityPlan").innerHTML = h;
  }

  // ---------------------------------------------------------------- 02 周辺相場（相場マップのデータ）
  var CITY = {}, PENDING = {}, CITY_INFO = null;
  window.SOUBA = { add: function (o) { var c = C.decodeCity(o); CITY[c.code] = c; if (PENDING[c.code]) { PENDING[c.code].forEach(function (f) { f(c); }); delete PENDING[c.code]; } } };
  window.SOUBA_LIQ = window.SOUBA_LIQ || { add: function () {} };
  function loadCity(code) {
    if (CITY[code]) return Promise.resolve(CITY[code]);
    return new Promise(function (ok, ng) {
      var first = !PENDING[code]; (PENDING[code] = PENDING[code] || []).push(ok);
      if (first) script("../相場マップ試作/web/data/c_" + code + ".js").catch(function (e) { delete PENDING[code]; ng(e); });
    });
  }
  async function soubaRun(my) {
    try {
      if (!window.SOUBA_INDEX) await script("../相場マップ試作/web/data/index.js");
      if (!window.RENT_CITY) await Promise.all(["rent_city.js", "rent_factor.js", "rent_coef.js"].map(function (f) { return script("../相場マップ試作/web/data/" + f).catch(function () {}); }));
      var IX = window.SOUBA_INDEX;
      if (!CITY_INFO) { CITY_INFO = []; IX.prefs.forEach(function (p) { p.cities.forEach(function (c) { CITY_INFO.push({ code: c[0], name: c[1], n: c[2], bbox: c[4] }); }); }); }
      $("soubaPeriod").textContent = "対象期間 " + IX.from[0] + "年第" + IX.from[1] + "四半期〜" + IX.to[0] + "年第" + IX.to[1] + "四半期、データ作成 " + IX.built;
      var lat = ST.pt.lat, lng = ST.pt.lng, km = +ST.km, dLat = km / 111, dLng = km / (111 * Math.cos(lat * Math.PI / 180));
      var codes = CITY_INFO.filter(function (i) { return i.n > 0 && i.bbox && i.bbox[0] <= lng + dLng && i.bbox[2] >= lng - dLng && i.bbox[1] <= lat + dLat && i.bbox[3] >= lat - dLat; }).map(function (i) { return i.code; });
      if (!codes.length) { $("souba").innerHTML = '<p class="note caution">周辺に取引データがありません。</p>'; return; }
      var cities = await Promise.all(codes.map(loadCity));
      if (my !== seq) return;
      var res = SC.soubaAround(cities, [lat, lng], km, IX.from[0] + "-" + IX.to[0]);
      res.years = (IX.to[0] - IX.from[0]) + (IX.to[1] / 4);
      CUR.souba = res;
      renderSouba(res, cities);
      renderGaiyou();
    } catch (e) { $("souba").innerHTML = '<p class="note alert">周辺相場を読み込めませんでした（' + esc(e.message) + "）。</p>"; }
  }
  // ---------------------------------------------------------------- 01 交通（駅・バス）
  var BUSE = window.BUS_EST;
  if ($("busSpeed")) $("busSpeed").textContent = "時速" + BUSE.SPEED_SLOW + "〜" + BUSE.SPEED_FAST + "km（" + BUSE.NEAR_KM + "km超の部分は" + BUSE.FAR_SLOW + "〜" + BUSE.FAR_FAST + "km）";   // 末尾の注記に乗車時間の速度を出す
  function busPrefs(lat, lng) {
    var IX = window.SOUBA_INDEX, d = 0.015, set = {};
    (IX ? IX.prefs : []).forEach(function (p) { p.cities.forEach(function (c) { var b = c[4]; if (b && b[0] <= lng + d && b[2] >= lng - d && b[1] <= lat + d && b[3] >= lat - d) set[p.code] = 1; }); });
    return Object.keys(set);
  }
  async function kotsuRun(my) {
    var el = $("kotsu");
    try {
      if (!window.SOUBA_INDEX) await script("../相場マップ試作/web/data/index.js");
      if (!window.SOUBA_STATIONS) await script("../相場マップ試作/web/data/stations.js");
      var lat = ST.pt.lat, lng = ST.pt.lng, prefs = busPrefs(lat, lng);
      window.SATEI_BUS = window.SATEI_BUS || {};
      await Promise.all(prefs.map(function (c) { return window.SATEI_BUS[c] ? null : script("../相場マップ試作/web/data/bus/b_" + c + ".js").catch(function () {}); }));
      if (my !== seq) return;
      var stas = BUSE.nearStations(window.SOUBA_STATIONS.h, lat, lng), stops = BUSE.nearStops(prefs.map(function (c) { return window.SATEI_BUS[c]; }), lat, lng);
      var goals = stas.map(function (x, i) { return { key: "s" + i, lat: x.lat, lng: x.lng }; }).concat(stops.map(function (x, i) { return { key: "b" + i, lat: x.lat, lng: x.lng, noPlat: true }; }));
      var r = {};
      try { if (window.WALK && goals.length) r = await WALK.route(lat, lng, goals); } catch (e) { r = { fail: true }; }
      if (my !== seq) return;
      stas.forEach(function (x, i) { x.walk = r["s" + i] ? r["s" + i].m : null; });
      stops.forEach(function (x, i) { x.walk = r["b" + i] ? r["b" + i].m : null; });
      CUR.kotsu = { stas: stas, stops: stops, prefs: prefs, hasBus: prefs.some(function (c) { return window.SATEI_BUS[c]; }), fail: !!r.fail };
      renderKotsu(CUR.kotsu);
      renderGaiyou();
    } catch (e) { el.innerHTML = '<p class="note alert">交通の情報を読み込めませんでした（' + esc(e.message) + "）。</p>"; }
  }
  function walkTxt(m, straight) {
    if (m != null) return "徒歩" + BUSE.walkMin(m) + "分" + '<span class="s">道のり約' + (Math.round(m / 10) * 10).toLocaleString() + "m</span>";
    return '<span class="muted">徒歩' + BUSE.walkMin(straight * 1.3) + "分程度</span>" + '<span class="s">直線' + (Math.round(straight / 10) * 10).toLocaleString() + "m×1.3（道路データなし）</span>";
  }
  function rideTxt(km) { var x = BUSE.ride(km); return !x ? "—" : x[1] === 0 ? "駅前" : "約" + x[0] + "〜" + x[1] + "分"; }
  function ttLink(stop) { return "https://www.google.com/search?q=" + encodeURIComponent(stop.name + " バス停 時刻表 " + BUSE.opShort(stop.op)); }
  // 物件概要の「交通」の行に出す1行（いちばん近い駅か、バス便）
  function kotsuLine(K) {   // 概要書の「交通」と同じ行（地図で確かめた道のりがあれば、その分数）
    var KI = gsKotsuItems(K); if (!KI.length) return null;
    return "（参考）" + gsKotsuSort(KI).map(function (it) { return esc(gsKotsuText(it)) + (it.ver ? "（地図で確認）" : ""); }).join("／") + '<span class="src">国土数値情報・地理院の道路データによる計算値（3-1「交通」）。マイソク・現地で要確認</span>';
  }
  function gsKotsuSort(KI) { return KI.slice().sort(function (a, b) { return a.kind === b.kind ? a.m - b.m : a.kind === "bus" ? -1 : 1; }); }
  // 概要書の「交通」：路線名をマイソクの書き方に（「東日本旅客鉄道 中央線」→「JR中央線」）
  function gsLine(raw) {
    var p = String(raw || "").split("、")[0].split(" "), op = p[0] || "", ln = p.slice(1).join(" ");
    if (!ln) return op;
    var strip = function (x) { return x.replace(/^\d+号線/, "").replace(/分岐線$/, ""); }, par = function (x) { var m = x.match(/\((.+)\)/); return m ? m[1] : x; };
    if (/旅客鉄道$/.test(op)) return "JR" + ln;
    if (op === "東京地下鉄") return "東京メトロ" + strip(ln);
    if (op === "東京都") return /号線/.test(ln) ? "都営" + strip(ln) : ln === "荒川線" ? "都電荒川線" : ln;
    if (op === "大阪市高速電気軌道") return "Osaka Metro" + par(ln);
    if (op === "横浜市") return "横浜市営地下鉄" + (/^4号線/.test(ln) ? "グリーンライン" : "ブルーライン");
    if (op === "名古屋市") return "名古屋市営地下鉄" + strip(ln);
    if (op === "福岡市") return "福岡市地下鉄" + par(ln);
    if (/^(札幌市|仙台市|京都市|神戸市)$/.test(op)) return op + "営地下鉄" + ln;
    var SH = { "近畿日本鉄道": "近鉄", "京浜急行電鉄": "京急", "西日本鉄道": "西鉄", "名古屋鉄道": "名鉄", "相模鉄道": "" };
    var sh = op in SH ? SH[op] : op.replace(/(電気鉄道|電鉄|鉄道)$/, "");
    if (!(op in SH) && !/^(阪急|阪神|京阪|南海|京成|京王|東急|東武|西武|小田急|山陽|神戸|北総|新京成|秩父)$/.test(sh)) sh = op;   // 略し方が決まっていない会社は、会社名をそのまま
    return ln.indexOf(sh) === 0 ? ln : sh + ln;
  }
  // 地図で確かめた道のり（m）。地点ごとに持つ（所在地を変えたら使わない）
  function kmKey(k) { return (ST.pt ? ST.pt.lat.toFixed(5) + "," + ST.pt.lng.toFixed(5) : "") + "|" + k; }
  function kmGet(k) { var v = ((ST.gs || {}).kotsuM || {})[kmKey(k)]; return v > 0 ? v : null; }
  // 概要書に出す交通（2026-12-10 SHUさん「バスならバス表記、電車なら何線。バスの場合は駅までの徒歩距離と所要時間（一定ライン超えたら距離と車での所要時間）、バスを利用した場合の所要時間」）
  //   電車：路線「駅」駅 徒歩◯分（徒歩30分＝2,400mをこえる駅は「約◯km・車で約◯〜◯分」）
  //   バス：路線「駅」駅 バス◯〜◯分「停」停 徒歩◯分（表示規約の書き方）＋ その駅までの徒歩か車の行
  var WALK_LIMIT_MIN = 30, CAR_FAST = 30, CAR_SLOW = 20;   // 車は道のり÷時速30〜20km（信号・渋滞を含む市街地の目安）
  function carMin(m) { var km = m / 1000; return [Math.max(1, Math.round(km / CAR_FAST * 60)), Math.max(1, Math.ceil(km / CAR_SLOW * 60))]; }
  function gsLines(raw, max) {   // 駅の路線を3つまで（「JR東海道線・JR横須賀線・JR根岸線ほか」）
    var seen = {}, out = [];
    String(raw || "").split("、").forEach(function (x) { var l = gsLine(x); if (l && !seen[l]) { seen[l] = 1; out.push(l); } });
    max = max || 3;
    return out.slice(0, max).join("・") + (out.length > max ? "ほか" : "");
  }
  function staLinesNear(name, lat, lng) {   // バスの行き先の駅の路線（同じ名前の駅が全国にあるので、バス停にいちばん近いもの）
    var H = (window.SOUBA_STATIONS || {}).h || [], best = null, bd = 1e9;
    H.forEach(function (h) { if (h[0] !== name) return; var d = BUSE.meters(lat, lng, h[1], h[2]); if (d < bd) { bd = d; best = h; } });
    return best && bd < 30000 ? best[3] : "";
  }
  function gsKotsuItems(K) {
    if (!K || !ST.pt) return [];
    var out = [], st = K.stas.map(function (x) { return { x: x, m: x.walk != null ? x.walk : x.d * 1.3, straight: x.walk == null }; }).sort(function (a, b) { return a.m - b.m; });
    st.forEach(function (o, i) { var x = o.x, key = "s:" + x.name, vm = kmGet(key), m = vm || o.m, min = BUSE.walkMin(m);
      if (i === 0 || (i === 1 && min <= 20)) out.push({ key: key, kind: "sta", name: x.name + "駅", lat: x.lat, lng: x.lng, calc: o.m, straight: o.straight && !vm, ver: vm, m: m, min: min, far: min > WALK_LIMIT_MIN, head: gsLines(x.lines, 2) + "「" + x.name + "」駅" }); });
    var b = K.stops.filter(function (x) { return BUSE.bestGo(x); })[0], s0 = out[0];
    if (b && (!s0 || s0.min > 15)) { var g = BUSE.bestGo(b), rd = BUSE.ride(g.km), key = "b:" + b.name, calc = b.walk != null ? b.walk : b.d * 1.3, vm = kmGet(key);
      var ln = gsLines(staLinesNear(g.sta, b.lat, b.lng) || (K.stas.filter(function (x) { return x.name === g.sta; })[0] || {}).lines, 1);
      out.unshift({ key: key, kind: "bus", name: b.name, lat: b.lat, lng: b.lng, calc: calc, straight: b.walk == null && !vm, ver: vm, m: vm || calc, min: BUSE.walkMin(vm || calc), op: BUSE.opShort(b.op), sta: g.sta,
        ride: rd && rd[1] > 0 ? rd : null, head: (ln ? ln : "") + "「" + g.sta + "」駅 " + (rd && rd[1] > 0 ? "バス" + rd[0] + "〜" + rd[1] + "分" : "バス（駅前まで）") + "「" + b.name + "」停" });
      out.forEach(function (it) { if (it.kind === "sta" && it.name === g.sta + "駅") it.viaBus = true; });
      if (!out.some(function (it) { return it.viaBus; })) {   // バスの行き先の駅が3km より遠いときも、駅までの距離と車の目安を出す
        var H = ((window.SOUBA_STATIONS || {}).h || []).filter(function (h) { return h[0] === g.sta; }).sort(function (p, q) { return BUSE.meters(b.lat, b.lng, p[1], p[2]) - BUSE.meters(b.lat, b.lng, q[1], q[2]); })[0];
        if (H) { var k2 = "s:" + g.sta, v2 = kmGet(k2), c2 = BUSE.meters(ST.pt.lat, ST.pt.lng, H[1], H[2]) * 1.3, m2 = v2 || c2;
          out.push({ key: k2, kind: "sta", name: g.sta + "駅", lat: H[1], lng: H[2], calc: c2, straight: !v2, ver: v2, m: m2, min: BUSE.walkMin(m2), far: BUSE.walkMin(m2) > WALK_LIMIT_MIN, viaBus: true, head: gsLines(H[3], 2) + "「" + g.sta + "」駅" }); }
      } }   // バスで行く駅は「◯◯駅まで」の行にする（路線はバスの行に書いたので省く）
    return out;
  }
  function gsKotsuText(it) {
    var hd = it.viaBus ? "「" + it.name.replace(/駅$/, "") + "」駅まで" : it.head;
    if (it.kind === "sta" && it.far) { var c = carMin(it.m); return hd + " 約" + (it.m / 1000).toFixed(1) + "km（車で約" + c[0] + "〜" + c[1] + "分）"; }
    return hd + " 徒歩" + it.min + "分" + (it.viaBus ? "（約" + (Math.round(it.m / 10) * 10).toLocaleString() + "m）" : "");
  }
  function gsMapLinks(it) {
    var o = ST.pt.lat + "," + ST.pt.lng;
    var gg = "https://www.google.com/maps/dir/?api=1&origin=" + o + "&destination=" + encodeURIComponent(it.kind === "sta" ? it.name : it.lat + "," + it.lng) + "&travelmode=walking";
    var nv = "https://www.navitime.co.jp/maps/routeResult?start=" + encodeURIComponent(JSON.stringify({ name: "物件", lat: ST.pt.lat, lon: ST.pt.lng })) + "&goal=" + encodeURIComponent(JSON.stringify({ name: it.name, lat: it.lat, lon: it.lng })) + "&type=walk&walk-speed=standard&walk-route=recommend";
    return '<a href="' + esc(gg) + '" target="_blank" rel="noopener">Googleマップ</a><a href="' + esc(nv) + '" target="_blank" rel="noopener">NAVITIME</a>';
  }
  function gsKotsuForm() {   // 入力欄「交通」：計算した行ごとに、地図のリンクと「地図の道のり」の欄
    var box = $("g_kotsuList"); if (!box) return;
    var KI = gsKotsuItems(CUR.kotsu), sig = (ST.pt ? kmKey("") : "") + KI.map(function (it) { return it.key; }).join("/");
    var stat = function (it) { var cm = BUSE.walkMin(it.calc), d = it.min - cm;
      return it.ver ? '<span class="ok">地図で確認：道のり' + Math.round(it.ver).toLocaleString() + "m → 徒歩" + it.min + "分</span>（計算は約" + (Math.round(it.calc / 10) * 10).toLocaleString() + "m・" + cm + "分" + (d ? "。差 " + (d > 0 ? "+" : "") + d + "分" : "。差なし") + "）"
        : '<span class="ng">地図で未確認</span>　' + (it.op ? "バス会社：" + esc(it.op) + "。" : "") + '計算：道のり約' + (Math.round(it.calc / 10) * 10).toLocaleString() + "m" + (it.straight ? "（直線距離×1.3）" : "") + " → 徒歩" + cm + "分" + (it.far ? "（徒歩" + WALK_LIMIT_MIN + "分超のため、概要書は距離と車の所要時間で表示）" : ""); };
    if (!KI.length) { box.dataset.sig = ""; box.innerHTML = '<p class="gs-auto small" style="margin-left:0">' + (!ST.pt ? "所在地の入力後に最寄駅までの徒歩分数を計算します。" : !CUR.kotsu ? "最寄駅・バス停を計算しています…" : "近くに駅・バス停がありません。2-1「交通」に入力してください。") + "</p>"; return; }
    if (box.dataset.sig === sig) { KI.forEach(function (it, i) { var r = box.children[i]; if (!r) return; r.querySelector(".t").textContent = gsKotsuText(it); r.querySelector(".st").innerHTML = stat(it); }); return; }
    box.dataset.sig = sig;
    box.innerHTML = KI.map(function (it) {
      return '<div class="gs-kt"><div class="t">' + esc(gsKotsuText(it)) + '</div><div class="st small">' + stat(it) + "</div>" +
        '<div class="row"><span class="lk">' + gsMapLinks(it) + '</span><label>地図の道のり<input data-km="' + esc(it.key) + '" aria-label="' + esc(it.name) + 'までの地図の道のり（m）" inputmode="numeric" placeholder="例：' + Math.round(it.calc / 10) * 10 + '" value="' + (it.ver ? Math.round(it.ver) : "") + '">m</label></div></div>';
    }).join("");
  }
  function renderKotsu(K) {
    var R0 = bestRoute(K), h = R0 ? '<div class="route-card"><div class="rc-h"><span class="en">BEST ROUTE</span>' + (R0.bus ? "バス便の最短ルート" : "最寄駅まで徒歩") + '</div><div class="rc-v"><span class="num">' + (R0.lo === R0.hi ? R0.lo : R0.lo + "–" + R0.hi) + "</span><small>分</small><span class=\"rc-to\">" + esc(R0.sta) + "駅まで" + (R0.bus ? "（待ち時間を除く）" : "") + "</span></div>" + routeStrip(R0, true) + "</div>" : "";
    // 最寄駅
    var lineTxt = function (x) { return esc(String(x || "").replace(/東日本旅客鉄道/g, "JR東日本").replace(/西日本旅客鉄道/g, "JR西日本").replace(/東海旅客鉄道/g, "JR東海").replace(/北海道旅客鉄道/g, "JR北海道").replace(/九州旅客鉄道/g, "JR九州").replace(/四国旅客鉄道/g, "JR四国")); };
    if (K.stas.length) {
      h += '<div class="tablewrap"><table class="kotsu"><thead><tr><th>最寄駅<span class="s">路線</span></th><th class="num">徒歩</th></tr></thead><tbody>' +
        K.stas.map(function (x) { return "<tr><td><b>" + esc(x.name) + '駅</b><span class="s">' + lineTxt(x.lines) + '</span></td><td class="num">' + (x.walk != null ? walkTxt(x.walk) : x.d > 2500 ? '<span class="muted">2.5km以上</span><span class="s">直線' + (x.d / 1000).toFixed(1) + "km（バス等を利用）</span>" : walkTxt(null, x.d)) + "</td></tr>"; }).join("") + "</tbody></table></div>";
    } else h += '<p class="note caution">半径3km以内に駅がありません。</p>';
    // バス：1つのバス停を1行。行き先の駅は行の中に縦に並べる
    if (!K.hasBus) h += '<p class="muted small">この地域のバス停データを読み込めませんでした。</p>';
    else if (!K.stops.length) h += '<p class="muted small">半径1km以内にバス停がありません（国土数値情報 2022年）。</p>';
    else if (K.stas[0] && K.stas[0].walk != null && BUSE.walkMin(K.stas[0].walk) <= 15) {
      var wOf = function (x) { return x.walk != null ? x.walk : x.d * 1.3; }, b0 = K.stops.slice().sort(function (a, b) { return wOf(a) - wOf(b); })[0];
      h += '<p class="muted small">駅徒歩' + BUSE.walkMin(K.stas[0].walk) + "分のためバス一覧は省略（最寄りのバス停：" + esc(b0.name) + "〔" + esc(BUSE.opShort(b0.op)) + "〕徒歩" + BUSE.walkMin(b0.walk != null ? b0.walk : b0.d * 1.3) + "分）。</p>";
    } else {
      var bHead = '<div class="tablewrap"><table class="kotsu bus"><thead><tr><th>バス停<span class="s">会社</span></th><th class="num">徒歩</th><th>行き先の駅・乗車の目安<span class="s">駅まで合計は待ち時間を除く</span></th></tr></thead><tbody>', SHOW = 3;
      h += bHead;
      K.stops.forEach(function (b, bi) {
        var w = b.walk != null ? b.walk : b.d * 1.3, wm = BUSE.walkMin(w);
        if (bi === SHOW) h += '</tbody></table></div><details class="kotsu-more"><summary>その他のバス停を表示（' + (K.stops.length - SHOW) + '件）</summary>' + bHead;
        h += '<tr><td><a href="' + esc(ttLink(b)) + '" target="_blank" rel="noopener"><b>' + esc(b.name) + '</b></a><span class="s">' + esc(BUSE.opShort(b.op)) + '</span></td><td class="num">' + (b.walk != null ? walkTxt(b.walk) : walkTxt(null, b.d)) + "</td><td>";
        var gos = b.go.filter(function (g) { return g.km != null; }); if (!gos.length) gos = b.go;
        if (!gos.length) h += '<span class="muted">駅へ行く系統を特定できません</span>';
        gos.forEach(function (g) {
          var rd = BUSE.ride(g.km), rs = g.routes.length > 4 ? g.routes.slice(0, 4).join("・") + " ほか" + (g.routes.length - 4) : g.routes.join("・");
          h += '<div class="go"><b>' + esc(g.sta) + "駅</b>　" + (!rd ? "—" : rd[1] === 0 ? "駅前のバス停" : "乗車" + rideTxt(g.km) + '<span class="tot">（駅まで合計 約' + (wm + rd[0]) + "〜" + (wm + rd[1]) + "分）</span>") +
            '<span class="s">' + esc(rs) + (g.km ? "・道のり約" + g.km.toFixed(1) + "km" : "") + "</span></div>";
        });
        h += "</td></tr>";
      });
      h += "</tbody></table></div>" + (K.stops.length > SHOW ? "</details>" + '<p class="print-note small">その他のバス停' + (K.stops.length - SHOW) + "件は画面で確認できます。</p>" : "");
      h += '<p class="note caution small">バスの<b>運行本数</b>は公開データにないため、バス停名のリンク（時刻表検索）等で平日朝の本数を確認してください。</p>';
    }
    h += '<p class="muted small">徒歩は道のり80m＝1分（1分未満切上げ）。乗車時間は目安のため時刻表で確認してください（計算方法・出典は末尾）。</p>';
    $("kotsu").innerHTML = h;
  }

  function cell(st, unit) {
    if (!st || !st.nAll) return '<td class="muted">—</td><td class="muted nw">0件</td>';
    var few = st.nAll < C.MIN_N;
    var mini = "";
    if (st.q1 != null && st.nAll >= 4 && st.max > st.min) { var P = function (v) { return Math.max(0, Math.min(100, (v - st.min) / (st.max - st.min) * 100)).toFixed(1); };
      mini = '<span class="mbar"><i style="left:' + P(st.q1) + "%;width:" + (P(st.q3) - P(st.q1)).toFixed(1) + '%"></i><b style="left:' + P(st.med) + '%"></b></span>'; }
    return "<td><b>" + SC.fmtSouba(st.med, unit) + "</b>" + mini + (st.q1 != null && st.nAll >= 4 ? '<span class="s">' + SC.fmtSouba(st.q1, unit) + "〜" + SC.fmtSouba(st.q3, unit) + "</span>" : "") + "</td><td class=\"nw\">" + st.nAll + "件" + (few ? '<span class="s">参考値</span>' : "") + "</td>";
  }
  function renderSouba(res, cities) {
    var cho = isChosei(), here = res.here ? res.here.split("|")[1] : null, kmL = res.km < 1 ? res.km * 1000 + "m" : res.km + "km";
    var h = '<p class="small" style="margin:0 0 6px">集計範囲：半径' + kmL + "（" + res.towns + "町" + (here ? "・査定地点の町：" + esc(here) : "") + "）。上段：中央値、下段：中央50%の価格帯。</p>";
    if (cho) h += '<p class="chosei-flag" style="margin-top:0">市街化調整区域のため、<b>通常（市街化区域等）</b>と<b>市街化調整区域</b>の相場を併記。</p>';
    h += '<div class="tablewrap"><table class="souba"><thead>';
    if (cho) h += '<tr><th rowspan="2">種類</th><th colspan="2" class="grp">通常（市街化区域等）</th><th colspan="2" class="grp cho">市街化調整区域</th></tr><tr><th>価格</th><th class="nw">件数</th><th class="cho">価格</th><th class="cho nw">件数</th></tr>';
    else h += "<tr><th>種類</th><th>価格（調整区域を除く）</th><th>件数</th></tr>";
    h += "</thead><tbody>";
    SC.SOUBA_TYPES.forEach(function (T) {
      var v = res.byType[T.type]; if (!v) return;
      var unitTxt = T.unit === "total" ? "総額" : T.type === "中古マンション等" ? "専有面積の坪単価" : "土地の坪単価";
      h += "<tr><td>" + esc(v.label) + '<span class="s">' + unitTxt + "</span></td>" + cell(v.normal, T.unit) + (cho ? cell(v.chosei, T.unit).replace(/<td(?: class="([^"]*)")?/g, function (m, c) { return '<td class="cho' + (c ? " " + c : "") + '"'; }) : "") + "</tr>";
    });
    h += "</tbody></table></div>";
    if (!cho) {
      var n = SC.SOUBA_TYPES.reduce(function (s, T) { return s + (res.byType[T.type] ? res.byType[T.type].chosei.nAll : 0); }, 0);
      if (n) h += '<p class="muted small">範囲内の市街化調整区域の取引' + n + "件は除外（査定地点が調整区域外のため）。</p>";
    } else {
      var land = res.byType["宅地(土地)"];
      if (land && land.normal.med && land.chosei.med) h += '<p class="small">土地坪単価：調整区域は通常の約<b>' + Math.round(land.chosei.med / land.normal.med * 100) + "%</b>（中央値比）。</p>";
      if (land && land.chosei.nAll < C.MIN_N) h += '<p class="muted small">調整区域の土地の取引が' + C.MIN_N + "件未満のため、集計範囲を広げて確認してください。</p>";
    }
    h += rentHtml(res);
    $("souba").innerHTML = h;
  }
  // ---- 賃料相場（想定家賃）：相場マップと同じ計算（rent_est.js）。対象の市区は査定地点の町の市区
  var RENT = null;
  function man(v) { return v == null ? "—" : (v / 1e4).toFixed(1) + "万円"; }
  function rentHtml(res) {
    if (!window.SateiRent || !window.RENT_CITY) return '<h3 class="rent-h">賃料相場（想定家賃）</h3><p class="muted">家賃のデータを読み込めませんでした。</p>';
    if (!RENT) RENT = window.SateiRent.make({ RC: window.RENT_CITY, RF: window.RENT_FACTOR, RCO: window.RENT_COEF, tmed: C.tmed });
    var cnt = {}; (res.rows || []).forEach(function (r) { cnt[r.city] = (cnt[r.city] || 0) + 1; });
    var code = res.here ? res.here.split("|")[0] : Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0];
    if (!code) return "";
    var info = CITY_INFO.filter(function (i) { return i.code === code; })[0], cname = info ? info.name : code;
    var cityRows = CITY[code] ? CITY[code].rows : null;
    var E = RENT.estimate(code, { rows: res.rows, cityRows: cityRows }, cname);
    if (!E) return '<h3 class="rent-h">賃料相場（想定家賃）</h3><p class="muted">この市区町村の家賃の統計がありません。</p>';
    if (!E.cols) return '<h3 class="rent-h">賃料相場（想定家賃・' + esc(E.name) + '）</h3><p class="muted">該当する数値がありません。</p>';
    var G = window.SateiRent.RENT_G, KD = window.SateiRent.KINDS, cho = isChosei();
    var h = '<h3 class="rent-h">賃料相場（想定家賃・' + esc(E.name) + '）<span>新規募集想定・月額・管理費除く' + (E.P ? "・売買単価で立地補正" : "") + "</span></h3>";
    if (cho) h += '<p class="chosei-flag" style="margin-top:0">家賃統計に調整区域の区分がないため、下表は<b>' + esc(E.name) + '全体（市街化区域等）の水準</b>です（調整区域の参考値は表の下）。</p>';
    h += '<div class="tablewrap"><table class="souba rent"><thead><tr><th>間取り<span class="s">面積の目安</span></th>' + KD.map(function (k) { return "<th>" + k[1] + '<span class="s">主な賃料帯</span></th>'; }).join("") + "</tr></thead><tbody>" +
      G.map(function (g, i) { return "<tr><td>" + g[0] + '<span class="s">' + g[1] + "</span></td>" + E.cols.map(function (col) { var x = col[i];
        return x ? '<td><span class="nw"><b>' + man(x.v) + "</b>" + (x.borrow ? '<span class="tg">県の比率</span>' : "") + (x.up ? '<span class="tg">補正</span>' : "") + '</span><span class="s">' + (x.lo / 1e4).toFixed(1) + "〜" + (x.hi / 1e4).toFixed(1) + "</span></td>" : '<td class="muted">—</td>'; }).join("") + "</tr>"; }).join("") +
      "</tbody></table></div>";
    // バス便：範囲内の取引の半分以上が最寄駅まで徒歩30分以上なら、駅近の募集相場に合わせた上の表は高めに出るので、バス便の目安を出す
    var BS = RENT.busShare(res.rows);
    if (BS && BS.share >= 0.5) {
      var BE = RENT.estimateBus(code, { rows: res.rows, cityRows: cityRows });
      h += '<div class="bus-box"><p class="small" style="margin:0 0 4px"><b>バス便の目安</b>（範囲内の取引の' + Math.round(BS.share * 100) + "%が最寄駅" + (BS.stations.length ? "（" + BS.stations.map(esc).join("・") + "）" : "") + "まで徒歩30分以上のため）</p>" +
        '<p class="small" style="margin:0 0 6px">上表は<b>駅徒歩5〜10分・築10〜15年の募集相場</b>基準のため、バス便地域では高めに出ます。下の目安を優先してください。</p>';
      if (BE) h += '<div class="tablewrap"><table class="souba rent"><thead><tr><th>間取り<span class="s">面積の目安</span></th>' + KD.map(function (k) { return "<th>" + k[1] + '<span class="s">主な賃料帯</span></th>'; }).join("") + "</tr></thead><tbody>" +
        G.map(function (g, i) { return "<tr><td>" + g[0] + '<span class="s">' + g[1] + "</span></td>" + BE.cols.map(function (col) { var x = col[i];
          return x ? '<td class="bus"><span class="nw"><b>' + man(x.v) + "</b>" + (x.borrow ? '<span class="tg">県の比率</span>' : "") + '</span><span class="s">' + (x.lo / 1e4).toFixed(1) + "〜" + (x.hi / 1e4).toFixed(1) + "</span></td>" : '<td class="muted">—</td>'; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>" +
        '<p class="muted small">バス便の目安＝統計の家賃中央値（' + esc(E.name) + "・2023年・入居中を含む）" + (BE.H ? "×戸建売買単価の比（" + BE.H.n + "件・" + esc(cname) + "全体の" + BE.H.raw.toFixed(2) + "倍" + (BE.H.raw < 0.4 ? "・下限0.4倍" : "") + "）" : "") + "。地域係数は不使用。築年数・設備・バス停距離は未反映のため、近隣の募集事例で確認してください。</p>";
      h += "</div>";
    }
    if (cho) {
      var CR = RENT.choseiRel(res.rows, cityRows);
      if (CR && !CR.short && E.P && CR.rel >= E.P.rel) h += '<p class="muted small">調整区域の参考：調整区域の土地単価（' + CR.n + "件）は" + esc(cname) + "全体の" + CR.raw.toFixed(2) + "倍ですが、上表は立地補正の下限（" + E.P.rel.toFixed(2) + "倍）に達しているため差が出ません。実際の家賃は上表より低い可能性があり、近隣の募集事例で確認してください。</p>";
      else if (CR && !CR.short) {
        var EC = RENT.estimate(code, { rows: res.rows, cityRows: cityRows, P: CR }, cname);
        h += '<p class="small" style="margin:10px 0 4px"><b>市街化調整区域の参考</b>（全建て方・月額）</p><div class="tablewrap"><table class="souba rent"><thead><tr><th>間取り</th><th>通常（市街化区域等）</th><th class="cho">市街化調整区域（参考）</th></tr></thead><tbody>' +
          G.map(function (g, i) { var a = E.cols[0][i], b = EC.cols[0][i]; return "<tr><td>" + g[0] + "</td><td>" + (a ? "<b>" + man(a.v) + "</b>" : "—") + '</td><td class="cho">' + (b ? "<b>" + man(b.v) + "</b>" : "—") + "</td></tr>"; }).join("") + "</tbody></table></div>";
        h += '<p class="muted small">調整区域の参考値＝通常の想定家賃に、調整区域の土地単価（' + CR.n + "件）と" + esc(cname) + "全体（調整区域を除く）の比" + CR.raw.toFixed(2) + "倍を立地補正と同じ式で反映" + (CR.clamped ? "（下限0.6倍）" : "") + "。実例ではないため、近隣の募集事例で確認してください。</p>";
      } else h += '<p class="muted small">調整区域の土地の取引が10件未満のため、参考家賃は算出していません（集計範囲の拡大で算出できる場合あり）。</p>';
    }
    // 賃貸需要
    if (E.demand) {
      var f = function (n) { return n ? n.toLocaleString() : "—"; };
      h += '<p class="small" style="margin:12px 0 4px"><b>賃貸需要</b>（' + esc(E.name) + "・民営借家に住む世帯数）</p>";
      h += '<div class="tablewrap"><table class="souba rent dem"><thead><tr><th>間取り<span class="s">面積の目安</span></th>' + E.demand.kinds.map(function (k) { return "<th>" + k + "</th>"; }).join("") + "</tr></thead><tbody>" +
        E.demand.rows.map(function (r) { return '<tr' + (r[0] === "合計" ? ' class="sum"' : "") + "><td>" + r[0] + (r[1] ? '<span class="s">' + r[1] + "</span>" : "") + "</td>" + r[2].map(function (n) { return "<td>" + f(n) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>";
      if (E.rank) {
        var rk = function (a) { return a[0].toLocaleString() + "位／" + a[1].toLocaleString(); };
        h += '<p class="small" style="margin:4px 0">世帯数の順位：' + (E.rank.grp ? esc(E.rank.grp[2]) + "内 " + rk(E.rank.grp) + "区、" : "") + esc((RENT.RC.c[code.slice(0, 2) + "000"] || { name: "都道府県" }).name) + "内 " + rk(E.rank.pref) + "、全国 " + rk(E.rank.nat) + "</p>";
      }
    }
    var RCO = RENT.RCO;
    h += '<p class="muted small">想定家賃＝統計の家賃中央値×地域係数（' + (RCO.suumo ? esc(RCO.suumo.asOf) + "時点・全国" + RCO.suumo.nCity + "市区の公表家賃相場（駅徒歩5〜10分・築10〜15年）に合わせた値" + (E.cityFit ? "。" + esc(E.label) + "は市区の相場に合わせて調整" : "") : esc(RCO.asOf) + "時点・全国" + RCO.nStation + "駅の募集相場に合わせた値") + (E.coefRef ? "。" + esc(E.reg) + "は近隣地域からの推計" : "") + "）" + (E.P ? "×立地補正（" + esc(E.P.lab) + "・" + E.P.n + "件・" + esc(cname) + "全体の" + E.P.rel.toFixed(2) + "倍）" : "（取引が少ないため立地補正なし）") + "。「主な賃料帯」は中央50%（万円）。" +
      (E.borrowed ? "「県の比率」は戸数" + window.SateiRent.RENT_LOCAL.toLocaleString() + "戸未満のため、都道府県（または全国）の建て方別の家賃比で算出。" : "") +
      (E.lifted ? "「補正」は一つ狭い間取りを下回ったため調整した値。" : "") +
      "計算方法・出典は末尾。</p>";
    return h;
  }
  $("kmSeg").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-km]"); if (!b) return;
    ST.km = b.getAttribute("data-km"); save(); segOn(); drawPin(); fitRing();
    if (ST.pt) { $("souba").innerHTML = '<p class="muted">周辺相場を集計しています…</p>'; soubaRun(seq); }
  });
  function segOn() { [].forEach.call($("kmSeg").querySelectorAll("button"), function (b) { b.classList.toggle("on", b.getAttribute("data-km") === String(ST.km)); }); }

  // ---------------------------------------------------------------- 03 市街化調整区域・連たん
  var FGD = {};
  async function fgdTile(t) {
    var k = t.z + "/" + t.x + "/" + t.y;
    if (FGD[k] !== undefined) return FGD[k];
    try { var r = await fetch("https://cyberjapandata.gsi.go.jp/xyz/experimental_fgd/" + k + ".geojson"); FGD[k] = r.ok ? await r.json() : null; }
    catch (e) { FGD[k] = null; }
    return FGD[k];
  }
  // 連たんの計測のための読み込みと計算の結果（地点ごと）
  var RC = window.RentanCore, RX = { key: null, gj: null, blds: null, bars: null, S: null, M: null, R: null, rt: null, city: "" }, rmap = null, rLayer = null, ADDING = false;
  function ptKey() { return ST.pt ? ST.pt.lat.toFixed(5) + "," + ST.pt.lng.toFixed(5) : ""; }
  function rxState() {
    var k = ptKey();
    if (!ST.rx || ST.rx.key !== k) ST.rx = { key: k, ex: [], own: [], add: [], inp: {} };
    return ST.rx;
  }
  async function rentanRun(my, force) {
    var r = CUR.sv, box = $("rentan"), body = $("rentanBody");
    body.hidden = true; $("rentanVerdict").innerHTML = "";
    if (!r || r.fail) { box.innerHTML = '<p class="muted">都市計画を取得できなかったため表示できません。</p>'; return; }
    if (!isChosei() && !force) {
      box.innerHTML = '<p class="small">査定地点は市街化調整区域ではありません（区域区分：' + esc(r.kuiki ? r.kuiki.name : r.toshiKeikaku ? "非線引き都市計画区域" : "データなし") + '）。</p><p class="no-print"><button type="button" class="btn" id="rentanForce">連たんを計測する</button></p>';
      $("rentanForce").addEventListener("click", function () { rentanRun(seq, true); });
      return;
    }
    var h = "";
    // 市区町村の基準（接道の特例と同じデータ）
    var city = r.muni && r.muni.name ? r.muni.pref + r.muni.name : ST.pt.label, rule = null;
    try {
      if (!window.SETSUDOU_DATA) await script("../接道/data/setsudou_data.js");
      window.Setsudou.load(window.SETSUDOU_DATA);
      rule = window.Setsudou.lookup(city);
    } catch (e) { rule = null; }
    if (my !== seq) return;
    var R = RC.ruleFor(city) || (rule && rule.ok && rule.rentan ? RC.genericRule(rule.rentan) : null) || RC.genericRule({ count: "おおむね50以上", distance: "50m" });
    RX.R = R; RX.rt = rule && rule.ok ? rule.rentan : null; RX.city = r.muni && r.muni.name ? r.muni.name : "この市区町村";
    h += "<h3>" + esc(RX.city) + "の連たんの基準</h3>";
    if (!R.generic) {
      h += '<div class="tablewrap"><table class="kv"><tbody>' +
        "<tr><th>要件（どちらか一方）</th><td>①" + esc(R.std1) + "<br>②" + esc(R.std2) + "</td></tr>" +
        "<tr><th>数え方</th><td>" + esc(R.count) + "</td></tr>" +
        "<tr><th>例外（分断）</th><td>" + esc(R.cut) + "（②の要件）</td></tr>" +
        "<tr><th>適用場面</th><td>" + esc(R.kijun) + "</td></tr>" +
        "<tr><th>線引きの日</th><td>" + esc(R.senbikiTxt) + "（横浜市の当初線引き。区域により異なる場合があるため建築局都市計画課で確認）</td></tr>" +
        "</tbody></table></div>";
      h += '<p class="src-line">出典：' + R.src.map(function (x) { return '<a href="' + esc(x.u) + '" target="_blank" rel="noopener">' + esc(x.t) + "</a>"; }).join("／") + "（確認日 " + esc(R.checked) + "）</p>";
    } else if (RX.rt) {
      var rt = RX.rt;
      h += '<p class="small">' + (rt.applies ? '<span class="flag">都市計画法34条11号の条例あり</span>' : '<span class="flag">34条11号の条例は確認できず</span>') + esc(rt.summary) + "</p>";
      if (rt.src && rt.src.length) h += '<p class="src-line">出典：' + rt.src.map(function (x) { return '<a href="' + esc(x.u) + '" target="_blank" rel="noopener">' + esc(x.t) + "</a>"; }).join("／") + (rule.checked ? "（確認日 " + esc(rule.checked) + "）" : "") + "</p>";
      h += '<p class="small">この市区町村は宅地性・建替えの判定に未対応のため、連たんの数のみ計測します（基準：' + esc(R.std2) + "）。</p>";
    } else h += '<p class="small">この市区町村の基準は未収録のため、一般的な目安（50m以内で50以上）で計測します。開発許可の窓口で確認してください。</p>';
    h += '<p class="small"><a href="../接道/index.html">接道の特例（43条2項・連たん）で詳細を見る</a></p>';
    box.innerHTML = h + '<p class="muted">国土地理院の基盤地図情報（建築物・鉄道・河川）を読み込んでいます…</p>';
    // 地図データ（約300m四方）
    var key = ptKey();
    if (RX.key !== key || !RX.gj) {
      var tiles = SC.tilesAround(ST.pt.lat, ST.pt.lng, 300), gj = [];
      for (var i = 0; i < tiles.length; i += 6) {
        var part = await Promise.all(tiles.slice(i, i + 6).map(fgdTile)); gj = gj.concat(part.filter(Boolean));
        if (my !== seq) return;
      }
      if (!gj.length) { box.innerHTML = h + '<p class="note caution">基盤地図情報を取得できませんでした。通信状況を確認してください。</p>'; return; }
      RX.key = key; RX.gj = gj; RX.blds = SC.buildingsFrom(gj, ST.pt.lat, ST.pt.lng); RX.bars = RC.barriersFrom(gj, ST.pt.lat, ST.pt.lng);
      var ds = RX.blds.map(function (b) { return b.date; }).filter(Boolean).sort(); RX.dateFrom = ds[0] || ""; RX.dateTo = ds[ds.length - 1] || "";
    }
    box.innerHTML = h;
    body.hidden = false;
    rentanCompute();
    renderRentanInputs();
    renderRentanChecks();
    rentanMap();
  }
  function rentanCompute() {
    var e = rxState();
    var P = SC.projector(ST.pt.lat, ST.pt.lng), add = e.add.map(function (a) { var q = P(a[0], a[1]); return { x: q[0], y: q[1] }; });
    RX.S = RC.sitesFrom(RX.blds, { ex: e.ex, own: e.own, add: add });
    RX.M = RC.measure(RX.S, RX.bars, { radius: RX.R.radius || 100, gap: RX.R.gap || 50, loaded: 300 });
  }
  // 資料からわかること（地目・新築・面積・検査済証）
  function rentanFacts() {
    var ps = parcels(), lands = ps.filter(function (p) { return p.kind === "land" && p.role !== "私道"; }), bl = ps.filter(function (p) { return p.kind === "bldg" && p.newBuilt; });
    var f = { chimoku: lands.length ? lands.map(function (p) { return p.chimoku; }).filter(Boolean).join("・") : "", newBuilt: bl.length ? bl[0].newBuilt : "" };
    var hy = ST.docs.filter(function (d) { return d.type === "hyoka" && d.fields && d.fields.chimoku; })[0]; if (hy) f.kazeiChimoku = hy.fields.chimoku;
    var shape = currentShape(), sum = T.summary(ps);
    if (shape && shape.ok) { f.area = shape.area; f.areaSrc = "実測・" + shape.from; } else if (lands.length && sum.hon) { f.area = sum.hon; f.areaSrc = "登記"; }
    f.kensa = ST.docs.some(function (d) { return d.type === "kakunin" && /検査済/.test(d.text || ""); });
    return f;
  }
  var INPUTS = [
    ["zenTakuchi", "ア 線引き前の日付で登記の地目が「宅地」", "閉鎖登記簿・旧土地台帳で確認"],
    ["kazei", "イ 線引き時から課税地目が継続して「宅地」", "評価証明・課税明細・名寄帳で確認"],
    ["zenBld", "ウ 線引き前から建物が存在（敷地として利用）", "建物の閉鎖登記・航空写真で確認"],
    ["kizon", "既存宅地の確認（旧法43条1項6号）を受けている", "宅地確認の通知書"],
    ["legal", "現在の建物は適法に建築（許可・検査済証あり）", "検査済証・29条/43条の許可書"]
  ];
  function renderRentanInputs() {
    var box = $("rentanInputs");
    if (RX.R.generic) { box.innerHTML = '<p class="small muted">この市区町村は宅地性・建替えの判定に未対応です。</p>'; return; }
    var e = rxState(), F = rentanFacts();
    box.innerHTML = INPUTS.map(function (x) {
      var v = e.inp[x[0]] || "", auto = x[0] === "legal" && F.kensa ? "検査済証の資料あり" : x[0] === "zenBld" && F.newBuilt && RC.isoOf(F.newBuilt) < RX.R.senbiki ? "建物登記の新築日が線引き前（" + F.newBuilt + "）" : "";
      return '<label>' + esc(x[1]) + '<select data-k="' + x[0] + '"><option value=""' + (v ? "" : " selected") + ">未確認（" + esc(x[2]) + '）</option><option value="yes"' + (v === "yes" ? " selected" : "") + '>はい</option><option value="no"' + (v === "no" ? " selected" : "") + ">いいえ</option></select>" + (auto ? '<span class="auto">資料から：' + esc(auto) + "</span>" : "") + "</label>";
    }).join("");
  }
  $("rentanInputs").addEventListener("change", function (ev) {
    var k = ev.target.getAttribute("data-k"); if (!k) return;
    var e = rxState(); if (ev.target.value) e.inp[k] = ev.target.value; else delete e.inp[k];
    save(); renderRentanChecks();
  });
  var LV = { "高い": "hi", "中": "mid", "低い": "lo" };
  function renderRentanChecks() {
    if (!RX.M) return;
    var e = rxState(), F = rentanFacts(), inp = Object.assign({}, e.inp);
    if (!inp.legal && F.kensa) inp.legal = "yes";
    F.inp = inp;
    var C = RC.checklist(RX.R, RX.M, F), MK = RC.MARK;
    CUR.verdict = C.verdict; renderSummary();
    $("rentanVerdict").innerHTML = '<div class="verdict ' + (LV[C.verdict.level] || "mid") + '"><div><div class="k">再建築の可能性（目安）</div><div class="lv">' + esc(C.verdict.level) + '</div>' + lvMeter(C.verdict.level) + '</div><div class="small">' + esc(C.verdict.text) +
      (RX.R.generic ? "" : '<br><span class="muted">連たん ' + MK[C.st.rentan] + "　宅地性 " + MK[C.st.takuchi] + "　敷地の広さ " + MK[C.st.area] + "　建替え " + MK[C.st.rebuild] + "</span>") + "</div></div>";
    $("rentanChecks").innerHTML = '<p class="small muted mk-legend">○ 適合　× 不適合　△ 境界（審査で判断）　？ 未確認　－ 参考。最終判断は開発許可の窓口（横浜市は建築局）で確認してください。</p><div class="tablewrap"><table class="checks left"><thead><tr><th>区分</th><th>条件</th><th>基準</th><th>この物件</th><th>判定</th></tr></thead><tbody>' +
      C.rows.map(function (x) { return '<tr><td class="grp">' + esc(x.grp) + "</td><td>" + esc(x.item) + '</td><td class="small">' + esc(x.std) + '</td><td class="small">' + esc(x.val || "—") + '</td><td class="mk ' + x.mark + '">' + MK[x.mark] + "</td></tr>"; }).join("") +
      '</tbody></table></div>';
    renderRentanFigures();
  }
  function renderRentanFigures() {
    var M = RX.M, R = RX.R, n = M.n;
    var lv = function (k) { return { ok: "基準に適合", near: "40〜49（おおむね50の範囲）", ng: "基準未満" }[RC.level(k, R.need, R.min)]; };
    $("rentanFigures").innerHTML = '<div class="figures">' +
      (R.generic ? "" : '<div class="figure main"><div class="k">① 半径' + M.radius + 'mの円（地点が中心）</div><div class="v">' + M.center.n + '<small>敷地</small></div><div class="s">' + lv(M.center.n) + "（実線の円）</div></div>" +
      '<div class="figure"><div class="k">① 地点を含む円（最多となる位置）</div><div class="v">' + M.best.n + '<small>敷地</small></div><div class="s">' + lv(M.best.n) + "（点線の円・中心を10m刻みで移動して計測）</div></div>") +
      '<div class="figure"><div class="k">② ' + M.gap + 'm以内の連なり</div><div class="v">' + M.chain.n + "<small>" + (M.chain.capped ? "敷地以上" : "敷地") + '</small></div><div class="s">' + lv(M.chain.n) + "（青線で連なる建物）</div></div></div>" +
      '<p class="small">建物' + RX.blds.length + "棟 → 計上する敷地" + M.sitesN + "（同一敷地の物置・車庫等" + n.acc + "棟を統合、離れた小建物" + n.tiny + "棟は除外" + (n.ex ? "・手動で除外" + n.ex + "棟" : "") + (M.added ? "・追加" + M.added + "棟" : "") + "）。査定地点の敷地は計上しません。" +
      (M.cuts.length ? '<br><span class="flag red">分断</span>50m以内でも鉄道・河川・高速道路をまたぐ' + M.cuts.length + "か所は計上外（赤の点線）。" : "") +
      (M.chain.mayExtend ? "<br>連なりは読込範囲（約300m）の外に続く可能性があります。" : "") + "</p>";
    $("rentanNotes").innerHTML = '<h3>数え方の注意</h3><ul class="small">' +
      "<li>建物データの時点：" + esc(RX.dateFrom || "不明") + (RX.dateTo && RX.dateTo !== RX.dateFrom ? "〜" + esc(RX.dateTo) : "") + "（基盤地図情報）。基準は申請時点で数えるため、以降の新築は「建物を追加」、解体済みはクリックで除外してください。</li>" +
      "<li>主な建物（" + RC.ACC_MAX + "㎡以上）から" + RC.ACC_GAP + "m以内の小建物・カーポートは付属建物として統合し、単独で建つ" + RC.SMALL + "㎡未満の建物は除外（区画データ不使用のため目安）。</li>" +
      "<li>共同住宅は1棟＝1として計上。</li>" +
      "<li>②は建物間の距離で判定（基準は敷地間の距離のため、実際より少なめ）。</li>" +
      "<li>分断は鉄道（トンネル除く）・河川・高速道路で判定。幅員の広い道路・崖等は地図で確認してください。</li></ul>" +
      (RX.R.generic ? "" : '<div class="rhist"><h3>線引き・既存宅地・建替えの関係（横浜市）</h3><div class="tablewrap"><table class="left"><thead><tr><th>時点</th><th>内容</th><th>査定上の意味</th></tr></thead><tbody>' +
      "<tr><td>昭和45年6月10日</td><td>横浜市の当初線引き（市街化区域・市街化調整区域の区分）</td><td>以前からの宅地は提案基準26号（線引き前宅地）、以前に建築した建物は6号（建替え）の対象</td></tr>" +
      "<tr><td>平成12年7月1日</td><td>26号の敷地面積の基準日</td><td>同日に存在した敷地をそのまま使う場合は125㎡未満も可</td></tr>" +
      "<tr><td>平成13年5月18日</td><td>改正都市計画法の施行。既存宅地制度（旧法43条1項6号）の廃止</td><td>確認を受けた土地は26号の対象（1項2号）。経過措置（平成18年5月17日まで）の終了後は許可（26号等）が必要</td></tr>" +
      "<tr><td>令和7年4月1日</td><td>現行の連たん基準・提案基準の施行</td><td>連たんは①②のいずれか。1敷地＝1、40が下限</td></tr>" +
      "</tbody></table></div><p class=\"small\">「但書」は建築基準法43条ただし書き（現行43条2項2号、接道2m未満の敷地の許可）で、線引き・既存宅地とは別の制度です（<a href=\"../接道/index.html\">接道の特例</a>参照）。</p></div>");
    // 印刷では、物件ごとに変わらない参考の表（線引きの歴史）を最後の「08 算出方法と注記」に回す（03 を1ページに収めるため）
    var hist = $("rentanNotes").querySelector(".rhist"), hp = $("rentanHistPrint");
    if (hp) hp.innerHTML = hist ? hist.innerHTML.replace("<h3>", '<h3>参考：').replace("（横浜市）</h3>", "（横浜市・3-3の判定の背景）</h3>") : "";
  }

  // ---- 連たんの地図
  function toLL(q) { var lat0 = ST.pt.lat, lng0 = ST.pt.lng; return [lat0 + q[1] / 111320, lng0 + q[0] / (111320 * Math.cos(lat0 * Math.PI / 180))]; }
  function rentanMap() {
    if (!rmap) {
      rmap = L.map("rmap", { scrollWheelZoom: false, preferCanvas: true });
      // 印刷では地図の枠が画面より小さくなるので、画面の大きさのまま枠のまん中に置く（査定地点が中央に来るように）
      var rmapVars = function () { var z = rmap.getSize(); if (z.x > 0) { document.documentElement.style.setProperty("--rmapw", z.x + "px"); document.documentElement.style.setProperty("--rmaph", z.y + "px"); } };
      rmap.on("resize load viewreset", rmapVars); setTimeout(rmapVars, 80);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 20, maxNativeZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }).addTo(rmap);   // 連たんの地図も印刷に出るので OpenStreetMap（2026-12-26）
      rmap.on("click", function (ev) {
        if (!ADDING) return;
        var e = rxState(); e.add.push([ev.latlng.lat, ev.latlng.lng]); save();
        rentanCompute(); renderRentanChecks(); drawRentan();
      });
    }
    rmap.setView([ST.pt.lat, ST.pt.lng], 17);
    setTimeout(function () { rmap.invalidateSize(); }, 50);
    drawRentan();
  }
  var COL = { center: "#d9822b", chain: "#3567a8", site: "#9aa3ad", acc: "#cfd4d9", tiny: "#ffffff", ex: "#ffffff", subject: "#b5452b" };
  function drawRentan() {
    if (!rmap || !RX.M) return;
    if (rLayer) rmap.removeLayer(rLayer);
    var M = RX.M, items = [], inC = {}, inCh = {}, e = rxState();
    M.center.ids.forEach(function (id) { inC[id] = 1; }); M.chain.ids.forEach(function (id) { inCh[id] = 1; });
    // 分断の線
    RX.bars.forEach(function (b) { items.push(L.polyline([toLL(b.a), toLL(b.b)], { color: b.kind === "河川" ? "#4a90c2" : b.kind === "鉄道" ? "#333" : "#7a4b9a", weight: b.kind === "鉄道" ? 3 : 2, opacity: 0.8, dashArray: b.kind === "鉄道" ? "8 4" : null, interactive: false })); });
    // 建物
    var siteOf = {}; RX.S.sites.forEach(function (s) { s.blds.forEach(function (b) { siteOf[b.id] = s.id; }); });
    RX.blds.forEach(function (b) {
      if (!b.hull || b.hull.length < 3) return;
      var sid = siteOf[b.id], fill, op = 0.75, line = "#555", dash = null;
      if (b.role === "ex") { fill = COL.ex; line = "#c0392b"; dash = "3 3"; op = 0.2; }
      else if (b.role === "tiny") { fill = COL.tiny; line = "#999"; dash = "2 3"; op = 0.4; }
      else if (sid && sid === M.subject) fill = COL.subject;
      else if (sid && inC[sid]) fill = COL.center;
      else if (sid && inCh[sid]) fill = COL.chain;
      else fill = COL.site;
      if (b.role === "acc") { op = 0.35; dash = "2 2"; }
      var pg = L.polygon(b.hull.map(toLL), { color: line, weight: 1, fillColor: fill, fillOpacity: op, dashArray: dash });
      pg.bindTooltip(roleTxt(b, sid, inC, inCh) + "（" + Math.round(b.area) + "㎡・" + esc(b.type) + "）<br>クリックで切り替え", { sticky: true });
      pg.on("click", function (ev) { L.DomEvent.stop(ev); if (ADDING) return; toggleBld(b); });
      items.push(pg);
    });
    // 足した建物
    e.add.forEach(function (a, i) {
      var id = "add" + i, mk = L.circleMarker(a, { radius: 7, color: "#2f6b3a", weight: 2, fillColor: inC[id] ? COL.center : inCh[id] ? COL.chain : "#8fc49a", fillOpacity: 0.9 });
      mk.bindTooltip("追加した建物（クリックで削除）"); mk.on("click", function (ev) { L.DomEvent.stop(ev); e.add.splice(i, 1); save(); rentanCompute(); renderRentanChecks(); drawRentan(); });
      items.push(mk);
    });
    // ② 連なりの線と、分断で切れた線
    M.chain.edges.forEach(function (x) { items.push(L.polyline([toLL(x.a), toLL(x.b)], { color: COL.chain, weight: 1.5, opacity: 0.9, interactive: false })); });
    M.cuts.forEach(function (x) { items.push(L.polyline([toLL(x.a), toLL(x.b)], { color: "#c0392b", weight: 2, dashArray: "4 4", interactive: false })); });
    var far = M.chain.edges.reduce(function (m, x) { return !m || x.d > m.d ? x : m; }, null);
    if (far) items.push(L.marker(toLL([(far.a[0] + far.b[0]) / 2, (far.a[1] + far.b[1]) / 2]), { interactive: false, icon: L.divIcon({ className: "", iconSize: null, html: '<span class="rlabel" style="border-color:' + COL.chain + '">最長間隔 ' + far.d + "m</span>" }) }));
    // ① 円
    var ll = [ST.pt.lat, ST.pt.lng], rad = M.radius;
    items.push(L.circle(ll, { radius: rad, color: "#1f3a5f", weight: 2.5, fill: false, interactive: false }));
    items.push(L.marker(toLL([0, rad]), { interactive: false, icon: L.divIcon({ className: "", iconSize: null, html: '<span class="rlabel">半径' + rad + "m：" + M.center.n + "</span>" }) }));
    if (M.best.x || M.best.y) {
      var bc = toLL([M.best.x, M.best.y]);
      items.push(L.circle(bc, { radius: rad, color: COL.center, weight: 2.5, dashArray: "6 6", fill: false, interactive: false }));
      items.push(L.marker(toLL([M.best.x, M.best.y - rad]), { interactive: false, icon: L.divIcon({ className: "", iconSize: null, html: '<span class="rlabel" style="border-color:' + COL.center + '">地点を含む円：' + M.best.n + "</span>" }) }));
    }
    items.push(L.circleMarker(ll, { radius: 6, color: "#b5452b", weight: 3, fillColor: "#fff", fillOpacity: 1, interactive: false }));
    rLayer = L.layerGroup(items).addTo(rmap);
    $("rentanLegend").innerHTML = [["subject", "査定地点の敷地"], ["center", "①地点中心の円内"], ["chain", "②連なり（円外）"], ["site", "計上敷地（①②外）"], ["acc", "統合した付属建物"], ["tiny", "除外した小建物"]].map(function (x) { return '<span><i style="background:' + COL[x[0]] + (x[0] === "acc" || x[0] === "tiny" ? ";border-style:dashed" : "") + '"></i>' + x[1] + "</span>"; }).join("") +
      '<span><i style="background:none;border:0;border-top:2px solid #1f3a5f;height:0"></i>半径' + rad + 'mの円</span><span><i style="background:none;border:0;border-top:2px dashed ' + COL.center + ';height:0"></i>地点を含む円</span><span><i style="background:none;border:0;border-top:2px dashed #c0392b;height:0"></i>分断により計上外</span><span><i style="background:none;border:0;border-top:3px dashed #333;height:0"></i>鉄道</span><span><i style="background:none;border:0;border-top:2px solid #4a90c2;height:0"></i>河川</span>';
  }
  function roleTxt(b, sid, inC, inCh) {
    if (b.role === "ex") return "手動で除外した建物";
    if (b.role === "tiny") return "除外した小建物";
    if (b.role === "acc") return "付属建物（隣接建物と同一敷地）";
    if (sid === RX.M.subject) return "査定地点の敷地";
    return inC[sid] ? "①の円内の敷地" : inCh[sid] ? "②の連なりの敷地" : "計上敷地（範囲外）";
  }
  function toggleBld(b) {
    var e = rxState(), rm = function (a, id) { var i = a.indexOf(id); if (i >= 0) a.splice(i, 1); return i >= 0; };
    if (rm(e.ex, b.id)) {}                       // 外した → 自動に戻す
    else if (rm(e.own, b.id)) {}                 // 手で数えた → 自動に戻す
    else if (b.role === "site") e.ex.push(b.id); // 数えている → 外す
    else e.own.push(b.id);                       // 付属・小さい → 1敷地として数える
    save(); rentanCompute(); renderRentanChecks(); drawRentan();
  }
  $("rAdd").addEventListener("click", function () { ADDING = !ADDING; this.classList.toggle("on", ADDING); $("rEditMsg").textContent = ADDING ? "地図のクリックで建物（1敷地）を追加。終了時はもう一度押してください。" : ""; if (rmap) rmap.getContainer().style.cursor = ADDING ? "crosshair" : ""; });
  $("rReset").addEventListener("click", function () { var e = rxState(); e.ex = []; e.own = []; e.add = []; save(); if (RX.M) { rentanCompute(); renderRentanChecks(); drawRentan(); } });

  // ---------------------------------------------------------------- 04 物件資料
  var TYPE_OPTS = X.TYPES.map(function (t) { return [t.id, t.name]; }).concat([["lease", "賃貸借契約書・借地契約書"], ["other", "その他の資料"]]);
  function typeName(id) { var t = TYPE_OPTS.filter(function (x) { return x[0] === id; })[0]; return t ? t[1] : id; }
  function analyzeDoc(d, forced) {
    var text = d.text || "", type = forced || (SC.isLease(text, d.name) ? "lease" : null);
    if (type === "lease") { d.type = "lease"; d.fields = SC.parseLease(text); return d; }
    var r = X.extract(text, type, d.name);
    if (d.again && d.again.length && r.fields.parcels) {
      T.reread(r.fields.parcels, d.again.map(function (x) { return X.extract(x, r.type, d.name).fields.parcels; }));
      // 読み直しで決めた値を、資料の項目にも入れなおす（面積・新築の年）
      var lp = r.fields.parcels.filter(function (x) { return x.kind === "land"; }).sort(function (a, b) { return (b.area || 0) - (a.area || 0); })[0], bp = r.fields.parcels.filter(function (x) { return x.kind === "bldg"; })[0];
      if (lp && lp.area != null) r.fields.land = lp.area;
      if (bp && bp.floorArea != null) r.fields.bldg = bp.floorArea;
      if (bp && bp.newBuilt && X.ymOf(bp.newBuilt)) r.fields.built = X.ymOf(bp.newBuilt);
    }
    if (d.red && r.fields.parcels) r.fields.parcels.forEach(function (x) { x.redacted = true; });
    d.type = r.type; d.fields = r.fields;
    if (r.type === "sokuryo") { d.fields.coords = SC.surveyRows(text); d.fields.surveyArea = SC.surveyArea(text); }
    return d;
  }
  function addDoc(name, res, extra) {
    var d = Object.assign({ id: newId(), name: name, text: res.text || "", again: res.again, red: res.red || 0, ocr: !!res.ocr, note: res.note || "" }, extra || {});
    analyzeDoc(d, d.forced); ST.docs.push(d);
    if (res.preview) PREVIEW[d.id] = res.preview;
    save(); renderDocs();
  }
  async function readFiles(files) {
    var st = $("fileStatus"), done = 0, bad = [];
    for (var i = 0; i < files.length; i++) {
      try {
        var res = await R.read(files[i], function (m) { st.textContent = "（" + (i + 1) + "／" + files.length + "）" + m; });
        if (!res.preview && /^image\//.test(files[i].type)) res.preview = URL.createObjectURL(files[i]);   // 画像の資料（公図など）は、その場だけ画像を表示する
        // 概要書・謄本・評価証明などを1つにまとめたPDFは、資料ごと（謄本は1通ごと）に分けて読む（2026-12-26）
        if (res.parts && res.parts.length > 1) {
          var fname = files[i].name;
          res.parts.forEach(function (pt, k) { addDoc(fname + "（" + pt.label + "）", { text: pt.text, again: pt.again, ocr: pt.ocr, red: pt.kind === "touki" ? res.red : 0, note: pt.ocr ? "画像から読んだ文です。数字を必ず資料と見くらべてください。" : "", preview: k ? null : res.preview },
            // ファイル名の「概要書」などで、謄本の部分まで概要書と判定しないよう、ページから分かった種類を使う
            { forced: X.TYPE_BY_ID[pt.kind] ? pt.kind : "other" }); });
          done++; continue;
        }
        addDoc(files[i].name, res); done++;
      } catch (e) { bad.push(files[i].name + "（" + (e && e.message || e) + "）"); }
    }
    st.textContent = done + "件を読み込みました。" + (bad.length ? "読み込めなかった資料：" + bad.join("、") : "読み取り結果は原本と照合してください。");
    // 所在地がまだ空なら、資料に書いてある所在を入れておく（地番のことがあるので、調べるのは「調査する」を押したとき）
    var qi = $("q");
    if (done && qi && !qi.value.trim() && !ST.pt) {
      var hit = docAddress();
      if (hit) { qi.value = hit; msg("資料の所在「" + hit + "」を入力しました。住居表示と異なる場合は修正してから「調査する」を押してください。"); }
    }
  }
  // 資料に書いてある所在（マイソク等の住所を優先し、無ければ登記の所在＋地番）
  function docAddress() {
    var hit = null;
    ST.docs.forEach(function (d) { var f = d.fields || {}, a = typeof f.address === "string" && f.address ? f.address : typeof f.tokiShozai === "string" && f.tokiShozai ? f.tokiShozai + (typeof f.chiban === "string" && f.chiban && f.tokiShozai.indexOf(f.chiban) < 0 ? f.chiban : "") : ""; if (!hit && a) hit = a; });
    return hit;
  }
  $("file").addEventListener("change", function () { var f = Array.prototype.slice.call(this.files); this.value = ""; if (f.length) readFiles(f); });
  var drop = $("drop");
  ["dragenter", "dragover"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("on"); }); });
  ["dragleave", "drop"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("on"); }); });
  drop.addEventListener("drop", function (e) { var f = Array.prototype.slice.call(e.dataTransfer.files || []); if (f.length) readFiles(f); });
  // 上の入力欄（所在地＋物件資料）にファイルを落としても読み込む
  var sbox = $("searchBox");
  if (sbox) {
    var hasFiles = function (e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0; };
    ["dragenter", "dragover"].forEach(function (ev) { sbox.addEventListener(ev, function (e) { if (!hasFiles(e)) return; e.preventDefault(); sbox.classList.add("drop"); }); });
    sbox.addEventListener("dragleave", function (e) { if (!sbox.contains(e.relatedTarget)) sbox.classList.remove("drop"); });
    sbox.addEventListener("drop", function (e) { if (!hasFiles(e)) return; e.preventDefault(); sbox.classList.remove("drop"); var f = Array.prototype.slice.call(e.dataTransfer.files || []); if (f.length) readFiles(f); });
  }

  function docSummary(d) {
    var f = d.fields || {}, bits = [];
    if (d.type === "lease") {
      if (f.kind) bits.push(f.kind); if (f.rent) bits.push((f.rentPer || "月額") + (f.isLand ? "地代 " : "賃料 ") + yenTxt(f.rent)); if (f.start || f.end) bits.push("期間 " + (f.start || "?") + "〜" + (f.end || "?"));
    } else {
      if (f.parcels && f.parcels.length) bits.push("筆・建物 " + f.parcels.length + "件");
      if (f.coords && f.coords.length) bits.push("座標 " + f.coords.length + "点");
      if (f.labels && f.labels.length && d.type === "kouzu") bits.push("地番候補 " + f.labels.length + "件");
      // そのほかの項目（物件ノートの項目名で、最大5つ）
      var shown = 0;
      X.FIELDS.forEach(function (fd) { var v = f[fd[0]]; if (v == null || v === "" || typeof v === "object" || shown >= 5) return; bits.push(fd[1] + " " + v + (fd[2] || "")); shown++; });
    }
    return bits.join("／") || '<span class="muted">読み取れた項目がありません（低解像度の画像・文字のない図面等）</span>';
  }
  function renderDocs() {
    if ($("docCountTop")) { $("docCountTop").textContent = ST.docs.length; $("docLinkTop").classList.toggle("zero", !ST.docs.length); }   // 上の入力欄にも件数を出す
    if (!ST.docs.length) { $("docs").innerHTML = '<div class="empty">資料は未読込です。</div>'; renderAll(); return; }
    // 読み取れる項目が無かった資料（写真・文字の無い画像など）は1件ずつ並べない（2026-12-10 SHUさん「こういうの絶対いらないじゃん」：印刷で写真40件の空の行が2ページ続いた）
    var sel = function (d) { return '<select data-type="' + d.id + '" aria-label="' + esc(d.name) + 'の種類">' + TYPE_OPTS.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === d.type ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("") + "</select>"; };
    var useful = [], empty = [];
    ST.docs.forEach(function (d) { var sm = docSummary(d); (sm.indexOf("読み取れた項目がありません") >= 0 ? empty : useful).push({ d: d, sm: sm }); });
    var h = "";
    if (useful.length) {
      h += '<div class="tablewrap"><table class="doclist left"><thead><tr><th>資料</th><th>種類（変更可）</th><th>主な読取項目</th><th></th></tr></thead><tbody>';
      useful.forEach(function (o) { var d = o.d;
        h += "<tr><td>" + esc(d.name) + (d.ocr ? '<span class="s">画像から読取。数値は原本と照合</span>' : "") + (d.note && !d.ocr ? '<span class="s">' + esc(d.note) + "</span>" : "") + "</td><td>" + sel(d) + "</td><td>" + o.sm + '</td><td><button type="button" class="del" data-del="' + d.id + '">削除</button></td></tr>'; });
      h += "</tbody></table></div>";
    } else h += '<p class="note caution small">読み取れた項目がありません。文字情報のあるPDFか、明るく正面から撮影した写真を使用してください。</p>';
    if (empty.length) {
      h += '<p class="doc-empty-sum">読取項目のない資料：<b>' + empty.length + "件</b>（写真・文字のない画像等）。" + '<span class="no-print">謄本等の写真は、種類を選び直すと再読取します。</span></p>' +
        '<details class="doc-empty no-print"><summary>' + empty.length + "件の一覧・種類の再選択</summary><ul>" +
        empty.map(function (o) { return '<li><span class="nm">' + esc(o.d.name) + "</span>" + sel(o.d) + '<button type="button" class="del" data-del="' + o.d.id + '">削除</button></li>'; }).join("") +
        '</ul><p><button type="button" class="btn" data-delempty>' + empty.length + "件を一覧から一括除外</button></p></details>";
    }
    $("docs").innerHTML = h;
    renderAll();
  }
  $("docs").addEventListener("change", function (e) {
    var id = e.target.getAttribute("data-type"); if (!id) return;
    var d = ST.docs.filter(function (x) { return x.id === id; })[0]; if (!d) return;
    d.forced = e.target.value; analyzeDoc(d, d.forced); save(); renderDocs();
  });
  $("docs").addEventListener("click", function (e) {
    if (e.target.closest("[data-delempty]")) {   // 読み取れる項目の無い資料をまとめて外す（ファイルそのものは消えない）
      var keep = ST.docs.filter(function (d) { return docSummary(d).indexOf("読み取れた項目がありません") < 0; }), n = ST.docs.length - keep.length;
      if (!n || !confirm("読取項目のない資料" + n + "件を一覧から除外します（元のファイルは削除されません）。よろしいですか？")) return;
      ST.docs.forEach(function (d) { if (keep.indexOf(d) < 0) delete PREVIEW[d.id]; }); ST.docs = keep; save(); renderDocs(); return;
    }
    var id = e.target.getAttribute("data-del"); if (!id) return;
    ST.docs = ST.docs.filter(function (x) { return x.id !== id; }); delete PREVIEW[id]; save(); renderDocs();
  });

  // ---------------------------------------------------------------- 00 物件概要書（マイソク＝販売図面と同じ並びの A4 1枚）
  // 並び：物件種目・所在・価格 → 区画図と案内図 → 物件概要の表（項目｜内容｜項目｜内容）→ 備考 → 帯（取引態様・会社）
  // 項目は表示規約の施行規則 別表3（売地）・別表5（中古住宅）の必要な表示事項を土台にした（../マイソク/調べもの_マイソク.md）
  var OBI_KEY = "fudosan.maisoku.obi.v1";   // 帯はマイソクの道具と共通（同じ端末なら1回入れれば両方に出る）
  function obiLoad() { try { return JSON.parse(localStorage.getItem(OBI_KEY) || "{}") || {}; } catch (e) { return {}; } }
  function noSrc(h) { return String(h || "").replace(/<span class="src">[^<]*<\/span>/g, ""); }
  function gsMiss(t) { return '<span class="gs-miss"><span class="scr">' + esc(t || "未入力") + '</span><span class="prt">—</span></span>'; }
  function townOf(a) {   // 見出しは町名まで（表示規約：所在地は町または字まで）
    return String(a || "").replace(/^(東京都|北海道|京都府|大阪府|.{2,3}?県)/, "").replace(/[0-9０-９一二三四五六七八九十]+(丁目|番地?|号|-|－).*$/, "").replace(/[0-9０-９].*$/, "").trim();
  }
  var GS_LAST = null, GS_KDOC = "";
  var GS_KIND_LABEL = { "売地": "土地のみ", "中古一戸建て": "建物あり", "土地（古家あり）": "土地（古家あり）" };
  function gsKind(c) { var k = (ST.gs || {}).kind; return GS_KIND_LABEL[k] ? k : (c && c.bldgs && c.bldgs.length ? "中古一戸建て" : "売地"); }
  function feeYen(pr) {   // 宅建業法の報酬の上限（売買・税込）。pr は万円
    if (!(pr > 0)) return 0; var y = pr * 10000, base = y <= 2e6 ? y * 0.05 : y <= 4e6 ? y * 0.04 + 2e4 : y * 0.03 + 6e4;
    return Math.floor(base * 1.1);
  }
  function feeFormula(pr) { return pr > 0 && pr <= 200 ? "5%×消費税" : pr > 0 && pr <= 400 ? "（4%＋2万円）×消費税" : "（3%＋6万円）×消費税"; }
  function feeText(g, pr) {   // 帯に出す手数料の文（未選択なら空）
    var f = g.fee || "";
    if (f === "正規") { var y = feeYen(pr); return feeFormula(pr) + (y ? "<br>" + y.toLocaleString("ja-JP") + "円（税込）" : ""); }
    if (f === "33万円") return "33万円（税込）";
    if (f === "分かれ" || f === "片手") return f;
    if (f === "なし") return "なし";
    if (f === "自由") return esc(String(g.feeTxt || "").trim());
    return "";
  }
  function renderSheet(R, c) {
    GS_LAST = { R: R, c: c };
    clearTimeout(window.__sxFactsT); window.__sxFactsT = setTimeout(function () { try { document.dispatchEvent(new Event("sx:facts")); } catch (e) {} }, 30);
    var g = ST.gs || {}, obi = obiLoad(), chosei = isChosei();
    var has = function (k) { return R[k] && !R[k].miss; };
    var V = function (k, man, missTxt) { if (man != null && String(man).trim()) return esc(String(man).trim()); return has(k) ? noSrc(R[k].h) : gsMiss(missTxt); };
    var kind = gsKind(c), house = kind === "中古一戸建て", kofu = kind === "土地（古家あり）";
    var bArea = function () { return V("建物面積", g.bArea); };
    var full = c.addr || "", town = townOf(full) || full;
    var pr = parseFloat(String(g.price || "").replace(/[,，\s]/g, ""));
    if (!(pr > 0) && has("価格")) pr = parseFloat(noSrc(R["価格"].h).replace(/[,，]/g, ""));
    var priceH = pr > 0 ? Math.round(pr).toLocaleString("ja-JP") + "<small>万円</small>" : '<span class="gs-miss"><span class="scr">価格を入力</span><span class="prt">未定</span></span>';
    // 表
    var tr = function (a, b, a2, b2) { return "<tr><th>" + a + "</th>" + (a2 == null ? '<td colspan="3">' + b + "</td>" : "<td>" + b + "</td><th>" + a2 + "</th><td>" + b2 + "</td>") + "</tr>"; };
    var land = [];
    if (has("土地面積（登記）")) land.push("公簿 " + noSrc(R["土地面積（登記）"].h).replace(/（1筆）$/, ""));
    if (has("土地面積（実測）")) land.push("実測 " + noSrc(R["土地面積（実測）"].h));
    if (!land.length && has("土地面積（資料記載）")) land.push(noSrc(R["土地面積（資料記載）"].h));
    if (String(g.landArea || "").trim()) land = [esc(String(g.landArea).trim()).replace(/\n+/g, "<br>")];
    var other = [];
    if (chosei) other.push("市街化調整区域（建築・用途変更は都市計画法の許可が必要）");
    if (c.sv && c.sv.koudo) other.push(esc(c.sv.koudo.name));
    if (c.sv && c.sv.chiku && c.sv.chiku.length) other.push("地区計画あり");
    other = other.concat(kukakuOther(c.sv));
    if (String(g.seigen || "").trim()) other = [esc(String(g.seigen).trim()).replace(/\n+/g, "<br>")];
    var t = tr("所在地", (full ? esc(full) : gsMiss("所在地を入力")) + (has("地番（登記）") ? '<span class="gs-sub">（地番）' + noSrc(R["地番（登記）"].h) + "</span>" : ""));
    // 交通：手で書いた文 → 資料（マイソク等）の記載 → 計算（地図で確かめていない行は、画面だけ「地図で未確認」）
    var KI = gsKotsuItems(CUR.kotsu), kDoc = has("交通") && !/^（参考）/.test(noSrc(R["交通"].h)) ? noSrc(R["交通"].h) : "";
    GS_KDOC = kDoc;
    t += tr("交通", String(g.kotsu || "").trim() ? esc(String(g.kotsu).trim()).replace(/\n+/g, "<br>") : kDoc ? kDoc :
      KI.length ? gsKotsuSort(KI).map(function (it) { return esc(gsKotsuText(it)) + (it.ver ? "" : '<span class="gs-miss gs-unchk"><span class="scr">地図で未確認</span><span class="prt"></span></span>'); }).join("<br>") :
      gsMiss(!ST.pt ? "所在地を入力" : !CUR.kotsu ? "計算中" : "マイソク・重要事項説明書で確認"));
    t += tr("土地面積", land.length ? land.join("<br>") : gsMiss("登記事項証明書で確認"), "私道負担", V("私道負担", null));
    t += tr("地目", V("地目"), "土地の権利", V("土地の権利", g.kenri));
    t += tr("区域区分", V("区域区分"), "用途地域", V("用途地域"));
    t += tr("建ぺい率／容積率", V("建ぺい率／容積率"), "防火の指定", V("防火の指定"));
    t += tr("接道状況", V("接道", g.road));
    t += tr("その他の制限", other.length ? other.join("<br>") : gsMiss("重要事項説明書・役所で確認"));
    var opt = function (v) { return v != null && String(v).trim() ? esc(String(v).trim()) : ""; };
    if (house) {
      t += tr("建物面積", bArea(), "構造・階数", V("構造・階数", g.kozo));
      t += tr("建築年月", V("建築年月", g.chiku), "間取り", V("間取り", g.madori));
      t += tr("駐車場", V("駐車場", g.parking), "設備", V("設備", g.setsubi));
      if (has("家屋番号")) t += tr("家屋番号", V("家屋番号"));
    } else {
      if (kofu) {   // 売地に古家があるときは、その旨と引渡しの条件を書く
        var kd = [has("建物面積") || opt(g.bArea) ? "建物面積 " + bArea() : "", has("構造・階数") || opt(g.kozo) ? V("構造・階数", g.kozo) : "", has("建築年月") || opt(g.chiku) ? "築 " + V("建築年月", g.chiku) : ""].filter(Boolean);
        t += tr("古家", "あり・" + esc(g.kofu || "現況渡し") + (kd.length ? '<span class="gs-sub">' + kd.join("・") + "</span>" : ""));
      }
      t += tr("設備", V("設備", g.setsubi));
    }
    t += tr("現況", kofu && !opt(g.genkyo) && !has("現況") ? "古家あり" : V("現況", g.genkyo), "引渡し", V("引渡し", g.hiki));
    // 備考（資料から分かった注意＋入力）
    var notes = [];
    if (chosei) notes.push("市街化調整区域内の物件です。再建築・建替え・用途変更の可否は許可内容と市の基準によります。");
    if (c.shp && c.shp.ok && c.shp.registered && Math.abs(c.shp.diff) >= 0.01) notes.push("公簿面積と実測面積が異なります（差 " + (c.shp.diff >= 0 ? "+" : "") + n2(c.shp.diff) + "㎡）。取引面積（公簿・実測）を確認してください。");
    if (kofu) notes.push(g.kofu && g.kofu.indexOf("更地") === 0 ? "古家は売主様の負担で解体し、更地でお引渡しします。" : g.kofu === "相談" ? "古家の解体・お引渡しの条件はご相談に応じます。" : "古家があります。現況渡しです（解体費用は買主様負担）。");
    if (c.sum && c.sum.shi) notes.push("私道負担があります（" + m2t(c.sum.shi) + "・持分換算 " + n2(c.sum.shiShare) + "㎡）。");
    String(g.bikou || "").split(/\n/).map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (x) { notes.push(esc(x)); });
    // 図
    // 左の図は「物件写真」。写真が無いときは区画図（地積測量図があるとき）、それも無ければ案内図を横いっぱいに出す
    var photo = gsPhoto(), shpOk = !!(c.shp && c.shp.ok);
    var planCap = c.shp && c.shp.ok ? "地積測量図の座標から作図（" + esc(c.shp.from) + "）。辺の数字は辺長（m）・縮尺任意" : "";
    var taiyo = g.taiyo || "", fee = feeText(g, pr);
    var d = new Date(), ds = d.getFullYear() + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日";
    var h = '<header class="gs-head"><div class="gs-hl"><div class="gs-kind"><b>' + (kofu ? "売地" : esc(kind)) + "</b>" + (kofu ? "<em>古家あり</em>" : "") + "<span>物件概要書</span></div>" +
      '<div class="gs-name">' + (town ? esc(town) : gsMiss("所在地を入力")) + "</div>" +
      '<div class="gs-lead">' + [land.length ? "土地 " + noSrc(land[land.length - 1]).replace(/^(公簿|実測) /, "").replace(/（\d+筆）/, "") : "", house && (opt(g.bArea) || has("建物面積")) ? "建物 " + (opt(g.bArea) || noSrc(R["建物面積"].h)).replace(/（[^）]*）/g, "") : "", kofu ? "古家あり" : "", chosei ? "市街化調整区域" : has("用途地域") ? noSrc(R["用途地域"].h) : ""].filter(Boolean).join("　｜　") + "</div></div>" +
      '<div class="gs-price"><div class="k">価格</div><div class="v">' + priceH + "</div></div></header>" +
      (function () {
        var f1 = photo ? '<figure><figcaption>物件写真</figcaption><div class="gs-box gs-photo' + (g.photoFit === "contain" ? " fit" : "") + '"><img alt="物件写真" src="' + photo + '"></div><p class="gs-cap"></p></figure>'
          : shpOk ? '<figure><figcaption>区画図</figcaption><div class="gs-box gs-plan">' + shapeSvg(c.shp) + '</div><p class="gs-cap">' + planCap + "</p></figure>" : "";
        return '<div class="gs-figs' + (f1 ? "" : " one") + '">' + f1;
      })() +
      '<figure><figcaption>案内図</figcaption><div class="gs-box gs-map" id="gsMap"></div><p class="gs-cap">●：対象地</p></figure></div>' +
      '<table class="gs-t"><colgroup><col class="a"><col><col class="a"><col></colgroup><tbody>' + t + "</tbody></table>" +
      '<div class="gs-notes"><div class="t">備考</div>' + (notes.length ? notes.map(function (x) { return "<p>・" + x + "</p>"; }).join("") : '<p class="gs-miss"><span class="scr">特記事項は2-2の備考に入力</span><span class="prt"></span></p>') + "</div>" +
      '<footer class="gs-obi"><div class="taiyo"><span>取引態様</span><b>' + (taiyo ? esc(taiyo.replace("（仲介）", "")) : gsMiss("未選択")) + "</b>" + (taiyo === "媒介（仲介）" ? "<i>（仲介）</i>" : "") + (fee ? '<div class="fee"><span>手数料</span>' + fee + "</div>" : '<div class="fee gs-miss"><span class="scr">手数料 未選択</span><span class="prt"></span></div>') + "</div>" +
      '<div class="co"><div class="cn">' + (obi.company ? esc(obi.company) : gsMiss("業者名（2-2で入力）")) + '</div><div class="cs">' + esc([obi.office, obi.license, obi.assoc].filter(Boolean).join("　")) + "</div></div>" +
      '<div class="tel">' + (obi.phone ? '<div class="tn">TEL ' + esc(obi.phone) + "</div>" : "") + (obi.person ? '<div class="cs">担当 ' + esc(obi.person) + "</div>" : "") + "</div></footer>" +
      '<div class="gs-foot"><span>作成日 ' + ds + "</span><span>出典：" + (c.nDocs ? "物件資料" + c.nDocs + "件、" : "") + "都市計画データ（国土数値情報）、地図 © OpenStreetMap contributors</span><span>図面・記載と現況が異なる場合は現況を優先します。</span></div>";
    $("gsSheet").innerHTML = h;
    drawGsMap(); fitSheet(); gsHints(R); gsFormSync(c, pr);
  }
  // 物件写真：この端末にだけ保存（長い辺 1600px の JPEG に縮めてから）。資料の欄とは別に持つ
  var PHOTO_KEY = "fudosanSatei.photo.v1", PHOTO = null, PHOTO_SAVED = true;
  try { PHOTO = localStorage.getItem(PHOTO_KEY); if (PHOTO && PHOTO.indexOf("data:image/") !== 0) PHOTO = null; } catch (e) {}
  function gsPhoto() { return PHOTO; }
  function gsRerender() { if (GS_LAST) renderSheet(GS_LAST.R, GS_LAST.c); else gsFormSync(null, 0); }
  function gsPhotoMsg(t) { var n = $("g_photoNote"); if (n) { n.textContent = t; n.hidden = !t; n.classList.add("warn"); } }
  function loadPhoto(file) {
    if (!file) return;
    if (!/^image\//.test(file.type || "") && !/\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name || "")) { gsPhotoMsg("写真（JPEG・PNG など）を選んでください。"); return; }
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      var k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
      var cx = cv.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      PHOTO = cv.toDataURL("image/jpeg", 0.85); PHOTO_SAVED = true;
      try { localStorage.setItem(PHOTO_KEY, PHOTO); } catch (e) { PHOTO_SAVED = false; }
      gsRerender();
    };
    img.onerror = function () { URL.revokeObjectURL(url); gsPhotoMsg("この写真は読み込めません。JPEGかPNGに変換してください（HEICは写真アプリの「書き出す」で変換可）。"); };
    img.src = url;
  }
  function gsFormSync(c, pr) {   // 入力欄の出し分け（写真・種目のボタン・建物の欄・手数料の自由入力と計算）
    var g = ST.gs || {}, kind = gsKind(c), auto = !GS_KIND_LABEL[g.kind];
    var pl = document.querySelector('label[for="g_photo"]'); if (pl) pl.textContent = PHOTO ? "写真を差し替える" : "写真を選ぶ";
    var pd = $("g_photoDel"); if (pd) pd.hidden = !PHOTO;
    var pf = $("g_photoFit"); if (pf) pf.hidden = !PHOTO;
    var pn = $("g_photoNote");
    if (pn) { pn.classList.remove("warn"); pn.textContent = PHOTO ? (PHOTO_SAVED ? "写真はこの端末にのみ保存します。" : "保存容量不足のため、写真は画面を閉じると消去されます。") : "写真がない場合は" + (c && c.shp && c.shp.ok ? "区画図（地積測量図から作図）を表示します。" : "案内図を拡大表示します。"); pn.hidden = false; }
    Array.prototype.forEach.call(document.querySelectorAll("#g_kindSeg button"), function (b) { var on = b.getAttribute("data-kind") === kind; b.classList.toggle("on", on); b.setAttribute("aria-checked", on ? "true" : "false"); b.setAttribute("role", "radio"); });
    var au = $("g_kindAuto");
    if (au) au.innerHTML = auto ? "自動判定：" + (c && c.bldgs && c.bldgs.length ? "建物登記ありのため「建物あり」" : "建物登記なしのため「土地のみ」") : '手動で選択した種目です。<button type="button" class="btn link" id="g_kindReset">自動に戻す</button>';
    var bb = $("g_bldBox"); if (bb) bb.hidden = kind === "売地";
    var kr = $("g_kofuRow"); if (kr) kr.hidden = kind !== "土地（古家あり）";
    var bh = $("g_bldH"); if (bh) bh.innerHTML = kind === "土地（古家あり）" ? "古家<span>分かる範囲で入力（概要書の「古家」欄に表示）</span>" : "建物<span>登記事項証明書から自動入力（入力値を優先）</span>";
    gsKotsuForm();
    var kn = $("g_kotsuNote"); if (kn) { var kx = kn.querySelector(".pri"); if (kx) kx.remove(); var pri = String(g.kotsu || "").trim() ? "現在は2-1「交通」の手入力を概要書に表示しています。" : GS_KDOC ? "現在は資料（マイソク等）の交通の記載を概要書に表示しています。" : ""; if (pri) kn.insertAdjacentHTML("afterbegin", '<b class="pri">' + pri + "</b>"); }
    var ff = $("g_feeFree"); if (ff) ff.hidden = g.fee !== "自由";
    var fc = $("g_feeCalc"); if (fc) { var y = feeYen(pr); fc.textContent = g.fee === "正規" ? (y ? "上限の計算：" + feeFormula(pr) + " ＝ " + y.toLocaleString("ja-JP") + "円（税込）" : "価格の入力で金額を表示します。") : g.fee === "33万円" ? "800万円以下の物件の特例（報酬上限30万円＋消費税）に基づく表記です。" : ""; fc.hidden = !fc.textContent; }
  }
  function drawGsMap() {
    var box = $("gsMap"); if (!box) return;
    if (!ST.pt) { box.innerHTML = '<div class="gs-ph">案内図<span>所在地の入力後に表示</span></div>'; return; }
    var w = box.clientWidth, h = box.clientHeight, z = 16; if (!w || !h) return;
    var s = Math.pow(2, z), rad = ST.pt.lat * Math.PI / 180, px = (ST.pt.lng + 180) / 360 * s * 256, py = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * s * 256;
    var x0 = Math.floor((px - w / 2) / 256), x1 = Math.floor((px + w / 2) / 256), y0 = Math.floor((py - h / 2) / 256), y1 = Math.floor((py + h / 2) / 256), o = "";
    for (var tx = x0; tx <= x1; tx++) for (var ty = y0; ty <= y1; ty++) o += '<img class="tile" alt="" src="https://tile.openstreetmap.org/' + z + "/" + tx + "/" + ty + '.png" style="left:' + Math.round(tx * 256 - px + w / 2) + "px;top:" + Math.round(ty * 256 - py + h / 2) + 'px">';
    box.innerHTML = o + '<span class="pin" style="left:' + w / 2 + "px;top:" + h / 2 + 'px"></span><span class="attr">© OpenStreetMap contributors</span>';
  }
  function fitSheet() {   // 画面では A4 の紙を枠の幅に縮めて見せる（印刷は原寸）
    var st = $("gsStage"), sh = $("gsSheet"); if (!st || !sh) return;
    var k = st.classList.contains("zoom") ? 1 : Math.min(1, st.clientWidth / sh.offsetWidth);
    st.classList.toggle("small", k < 0.75);
    sh.style.transform = k < 1 ? "scale(" + k + ")" : ""; sh.style.margin = k < 1 ? "0" : "0 auto"; st.style.height = Math.ceil(sh.offsetHeight * k) + "px";
  }
  function gsHints(R) {   // 資料から読めた値は、入力欄のうすい字で見せる（入力すると概要書ではそちらを優先）
    var map = { kenri: "土地の権利", road: "接道", madori: "間取り", genkyo: "現況", hiki: "引渡し", price: "価格", bArea: "建物面積", kozo: "構造・階数", chiku: "建築年月" };
    Object.keys(map).forEach(function (k) { var el = document.querySelector('[data-gs="' + k + '"]'); if (!el) return; var r = R[map[k]];
      if (r && !r.miss) el.placeholder = "資料：" + noSrc(r.h).replace(/<[^>]+>/g, ""); });
  }
  // 概要書の押した所 → 入力の鍵（表の見出し・価格・備考）。取引態様・手数料・会社は「販売条件・会社の情報」の欄へ
  function sheetKeyOf(t) {
    if (!t.closest || !t.closest("#gsSheet")) return null;
    var td = t.closest("table.gs-t td"); if (td) { var th = td.previousElementSibling; return th ? SHEET_KEY[th.textContent.trim()] || null : null; }
    if (t.closest(".gs-price")) return "price";
    if (t.closest(".gs-notes")) return "bikou";
    if (t.closest(".gs-obi .taiyo")) return t.closest(".fee") ? "#g_fee" : "#g_taiyo";
    if (t.closest(".gs-obi")) return "#o_company";
    return null;
  }
  var ED = null;
  function edOpen(key) {
    if (!ED) {
      ED = document.createElement("div"); ED.className = "ed-dlg no-print"; ED.hidden = true;
      ED.innerHTML = '<div class="ed-box" role="dialog" aria-modal="true" aria-labelledby="edT"><h3 id="edT"></h3><p class="ed-now" id="edNow"></p><div id="edIn"></div>' +
        '<div class="ed-btns"><button type="button" class="btn link ed-clear" id="edClr">手入力を削除</button><button type="button" class="btn" id="edNo">閉じる</button><button type="button" class="btn primary" id="edOk">保存</button></div></div>';
      document.body.appendChild(ED);
      ED.addEventListener("click", function (e) { if (e.target === ED || e.target.id === "edNo") edClose(); });
      ED.addEventListener("keydown", function (e) { if (e.key === "Escape") edClose(); if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); $("edOk").click(); } });
      $("edOk").addEventListener("click", function () { var f = $("edIn").firstChild; manSet(ED.dataset.key, f.value); edClose(); });
      $("edClr").addEventListener("click", function () { manSet(ED.dataset.key, ""); edClose(); });
    }
    var g = ST.gs || {}, lab = MAN_LABEL[key] || key, cur = String(g[key] == null ? "" : g[key]), r = GS_LAST && GS_LAST.R[lab];
    var auto = r && !r.man && !r.miss ? noSrc(r.h).replace(/<br>/g, "／").replace(/<[^>]+>/g, "") : "";
    ED.dataset.key = key;
    $("edT").textContent = lab + "を入力";
    $("edNow").textContent = auto ? "資料・自動取得の値：" + auto + "（入力値を優先）" : r && r.miss ? r.h.replace(/^(資料不十分|未入力)/, "未取得") : "入力内容を概要書に表示します。";
    var multi = MAN_MULTI[key] || key === "bikou";
    $("edIn").innerHTML = multi ? '<textarea aria-label="' + esc(lab) + '"></textarea>' : '<input aria-label="' + esc(lab) + '"' + (key === "price" ? ' inputmode="decimal" placeholder="例：3980（万円）"' : "") + ">";
    $("edIn").firstChild.value = cur;
    $("edClr").hidden = !cur.trim();
    ED.hidden = false; setTimeout(function () { var f = $("edIn").firstChild; f.focus(); }, 30);
  }
  function edClose() { if (ED) ED.hidden = true; }
  (function bindMan() {
    var box = $("gaiyou");
    box.addEventListener("change", function (e) {
      // 「建物なし（更地）」は概要書の物件種別「土地のみ」とつなげる（片方を変えると、もう片方も変わる）
      var nb = e.target.closest("[data-nobldg]"); if (nb) { ST.noBldg = nb.checked; ST.gs = ST.gs || {}; if (nb.checked) ST.gs.kind = "売地"; else if (ST.gs.kind === "売地") ST.gs.kind = ""; save(); renderGaiyou(); gsFormSync(GS_LAST ? GS_LAST.c : null, 0); return; }
      var el = e.target.closest("[data-man]"); if (el) manSet(el.getAttribute("data-man"), el.value);
    });
    box.addEventListener("keydown", function (e) { var el = e.target.closest("input[data-man]"); if (el && e.key === "Enter") { e.preventDefault(); el.blur(); } });
    box.addEventListener("click", function (e) {
      var u = e.target.closest("[data-unman]"); if (u) { manSet(u.getAttribute("data-unman"), ""); return; }
      var na = e.target.closest("[data-na]"); if (na) { ST.na = ST.na || {}; ST.na[na.getAttribute("data-na")] = 1; save(); renderGaiyou(); return; }
      var un = e.target.closest("[data-unna]"); if (un) { if (ST.na) delete ST.na[un.getAttribute("data-unna")]; save(); renderGaiyou(); return; }
      var f = e.target.closest("[data-fix]"); if (f) { var td = f.closest("td"), m = td.querySelector(".man"); m.classList.add("open"); f.hidden = true; var ub = td.querySelector("[data-unman]"); if (ub) ub.hidden = true; var i = m.querySelector("input,textarea"); if (i) i.focus(); }
    });
  })();
  (function bindGs() {
    var obi = obiLoad();
    Array.prototype.forEach.call(document.querySelectorAll("[data-gs]"), function (el) {
      var k = el.getAttribute("data-gs"); el.value = (ST.gs || {})[k] || "";
      el.addEventListener("input", function () { ST.gs = ST.gs || {}; ST.gs[k] = el.value; save(); if (GS_LAST) renderSheet(GS_LAST.R, GS_LAST.c); });
      el.addEventListener("change", function () { ST.gs = ST.gs || {}; ST.gs[k] = el.value; save(); if (GS_LAST) renderSheet(GS_LAST.R, GS_LAST.c); });
    });
    $("gsForm").addEventListener("input", function (e) {
      var el = e.target.closest("[data-km]"); if (!el) return;
      ST.gs = ST.gs || {}; ST.gs.kotsuM = ST.gs.kotsuM || {};
      var v = parseFloat(String(el.value).replace(/[,，\s]/g, "").replace(/[０-９]/g, function (d) { return String.fromCharCode(d.charCodeAt(0) - 65248); }));
      var k = kmKey(el.getAttribute("data-km")); if (v > 0 && v < 20000) ST.gs.kotsuM[k] = v; else delete ST.gs.kotsuM[k];
      save(); renderGaiyou();
    });
    $("gsForm").addEventListener("click", function (e) {
      var b = e.target.closest("[data-kind]"), r = e.target.closest("#g_kindReset"); if (!b && !r) return;
      ST.gs = ST.gs || {}; ST.gs.kind = b ? b.getAttribute("data-kind") : ""; ST.noBldg = ST.gs.kind === "売地"; save();
      renderGaiyou();
    });
    gsFormSync(null, 0);
    $("g_photo").addEventListener("change", function (e) { loadPhoto(e.target.files && e.target.files[0]); e.target.value = ""; });
    $("g_photoDel").addEventListener("click", function () { PHOTO = null; try { localStorage.removeItem(PHOTO_KEY); } catch (e) {} gsRerender(); });
    // 概要書の紙に写真を落としても追加できる（パソコン）
    var stg = $("gsStage");
    stg.addEventListener("dragover", function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0) { e.preventDefault(); e.stopPropagation(); stg.classList.add("drop"); } });
    stg.addEventListener("dragleave", function () { stg.classList.remove("drop"); });
    stg.addEventListener("drop", function (e) { stg.classList.remove("drop"); var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (!f || !/^image\//.test(f.type)) return; e.preventDefault(); e.stopPropagation(); loadPhoto(f); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-obi]"), function (el) {
      var k = el.getAttribute("data-obi"); el.value = obi[k] || "";
      el.addEventListener("input", function () { var o = obiLoad(); o[k] = el.value; try { localStorage.setItem(OBI_KEY, JSON.stringify(o)); } catch (e) {} if (GS_LAST) renderSheet(GS_LAST.R, GS_LAST.c); });
    });
    window.addEventListener("resize", function () { fitSheet(); });
    // 概要書の項目を押すと、その場で入力できる（2026-12-10）。スマホで縮んで見えるときは、「未確認」以外を押すと原寸⇔全体
    $("gsStage").addEventListener("click", function (e) {
      var st = $("gsStage"), small = st.classList.contains("small"), zoom = st.classList.contains("zoom");
      var key = sheetKeyOf(e.target), miss = e.target.closest(".gs-miss");
      if (key && (!small || miss)) { e.stopPropagation(); if (key.charAt(0) === "#") { var el = document.querySelector(key); if (el) { el.scrollIntoView({ block: "center" }); el.focus({ preventScroll: true }); } } else edOpen(key); return; }
      if (!small && !zoom) return; st.classList.toggle("zoom"); st.scrollLeft = 0; fitSheet();
    });
    var pb = $("gsPrint");
    if (pb) pb.addEventListener("click", function () { window.GS_ADDR = (GS_LAST && GS_LAST.c.addr) || ""; window.sxPrint("gs"); });
  })();

  // ---------------------------------------------------------------- 00 の下：項目ごとの出典と確認（概要書の元のデータ）
  // 手入力の鍵（項目の名前 → ST.gs の鍵）。概要書の入力欄（data-gs）と同じ鍵を使う
  var MAN_KEY = { "地番（登記）": "chiban", "家屋番号": "kaoku", "交通": "kotsu", "土地面積": "landArea", "私道負担": "shido", "地目": "chimoku", "土地の権利": "kenri", "接道": "road", "設備": "setsubi",
    "建物面積": "bArea", "構造・階数": "kozo", "建築年月": "chiku", "間取り": "madori", "駐車場": "parking", "区域区分": "kuiki", "用途地域": "youto", "建ぺい率／容積率": "kenyo", "防火の指定": "bouka", "その他の制限": "seigen",
    "価格": "price", "現況": "genkyo", "引渡し": "hiki" };
  var MAN_MULTI = { kotsu: 1, seigen: 1, landArea: 1 };
  // 概要書の表の見出し → 鍵（概要書の「未確認」を押したときの入力の窓）
  var SHEET_KEY = { "所在地": "chiban", "交通": "kotsu", "土地面積": "landArea", "私道負担": "shido", "地目": "chimoku", "土地の権利": "kenri", "区域区分": "kuiki", "用途地域": "youto", "建ぺい率／容積率": "kenyo", "防火の指定": "bouka",
    "接道状況": "road", "その他の制限": "seigen", "建物面積": "bArea", "構造・階数": "kozo", "建築年月": "chiku", "間取り": "madori", "駐車場": "parking", "設備": "setsubi", "家屋番号": "kaoku", "現況": "genkyo", "引渡し": "hiki" };
  var MAN_LABEL = {}; Object.keys(MAN_KEY).forEach(function (k) { MAN_LABEL[MAN_KEY[k]] = k; }); MAN_LABEL.bikou = "備考";
  function manSet(key, val) {   // 手入力を保存して、概要書と表を作りなおす（同じ鍵の入力欄があれば、そちらもそろえる）
    ST.gs = ST.gs || {}; val = String(val == null ? "" : val);
    if (val.trim()) ST.gs[key] = val; else delete ST.gs[key];
    Array.prototype.forEach.call(document.querySelectorAll('[data-gs="' + key + '"]'), function (el) { el.value = val; });
    save(); renderGaiyou();
  }
  // 値の出どころの札（7代目・2026-12-10）：資料をAIで読んだ値は「AI読み取り」、国・自治体の公開データは「公開データ」（見た目は satei.css。印刷には出さない）
  function srcKinds(root) {
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll(".src"), function (s) {
      var t = s.textContent || "";
      var k = /^手入力/.test(t) ? "" : /データ|国土|ライブラリ|地理院|国交省|国土交通省/.test(t) ? "open" : /証明書|測量図|公図|謄本|重要事項|マイソク|契約書|評価|図面|検査済|資料/.test(t) ? "doc" : "";
      if (k) s.setAttribute("data-k", k);
    });
  }
  // AI調査の概要（7代目・2026-12-10。画面だけ）：2-1 の表から数を数えて、上のまとめに入れる
  var ZONE_COL = [["第一種低層", "#2e9e5b"], ["第二種低層", "#8cc97b"], ["第一種中高層", "#b8d86b"], ["第二種中高層", "#e3dc6f"], ["第一種住居", "#f3df85"], ["第二種住居", "#f2c98a"], ["準住居", "#efb27c"], ["田園住居", "#b5d68c"], ["近隣商業", "#f2a7bb"], ["商業", "#e5738f"], ["準工業", "#b9a3d6"], ["工業専用", "#7fa8d8"], ["工業", "#a3c4e8"]];
  function opsUpdate(o) {
    var box = $("sxOps"); if (!box) return;
    var g = $("gaiyou"), trs = g ? g.querySelectorAll("tr[data-row]:not(.na)") : [], tot = trs.length, nNa = g ? g.querySelectorAll("tr.na").length : 0;
    var cnt = function (sel) { return g ? g.querySelectorAll(sel).length : 0; };
    var miss = cnt("td.miss"), man = cnt(".st.man");
    var doc = 0, open = 0;
    Array.prototype.forEach.call(trs, function (tr) { if (tr.querySelector('.src[data-k="doc"]')) doc++; else if (tr.querySelector('.src[data-k="open"]')) open++; });
    var pct = tot ? Math.round((tot - miss) / tot * 100) : 0;
    var n = function (id, v, u) { var el = $(id); if (el) el.innerHTML = v + (u == null ? "<small>件</small>" : u); };
    $("opsPct").innerHTML = tot ? (tot - miss) + "<small> / " + tot + "</small>" : "—";
    $("opsBar").style.width = (tot ? pct : 0) + "%";
    $("opsCnt").innerHTML = tot ? (miss ? '<i class="mk ng"></i>未入力 ' + miss + "項目" : '<i class="mk ok"></i>すべて入力済み') + (nNa ? "　該当なし " + nNa + "項目" : "") : "所在地を入力してください";
    n("ocDocs", o ? o.nDocs : 0); n("ocDoc", doc); n("ocOpen", open); n("ocMiss", miss); n("ocMan", man);
    n("ocKm", ST.pt && ST.km ? "半径 " + ST.km : "—", ST.pt && ST.km ? "<small>km</small>" : "");
    box.classList.toggle("has-miss", miss > 0);
    // 土地の形（地積測量図の座標から）
    var sh = $("opsShape");
    if (sh) sh.innerHTML = o && o.shp ? shapeSvg(o.shp) : '<span class="none">地積測量図の読込後に表示</span>';
    // 用途地域（色は都市計画図の慣例に近い色）
    var z = $("opsZone");
    if (z) {
      if (!o || !o.sv) z.innerHTML = '<span class="none">所在地の入力後に表示</span>';
      else {
        var nm = o.y ? o.y.name : (o.sv.kuiki ? o.sv.kuiki.name : "指定なし"), col = "#cfd6e3";
        ZONE_COL.some(function (c) { if (nm.indexOf(c[0]) >= 0) { col = c[1]; return true; } return false; });
        z.innerHTML = '<div class="zn"><i style="background:' + col + '"></i><b>' + esc(nm) + "</b></div>" +
          (o.y && (o.y.kenpei > 0 || o.y.youseki > 0) ? '<div class="zr"><div><span>建ぺい率</span><b>' + (o.y.kenpei > 0 ? o.y.kenpei : "—") + "<small>%</small></b></div><div><span>容積率</span><b>" + (o.y.youseki > 0 ? o.y.youseki : "—") + "<small>%</small></b></div></div>" : '<p class="zs">' + (isChosei() ? "建築は許可内容による" : "用途地域の指定なし") + "</p>");
      }
    }
  }
  // 上の帯の小さな地図（7代目）：調べている地点を真ん中に、座標を等幅で出す。動かせない飾りの地図（押すと周辺の調査へ移る）
  var MINI = null;
  function miniMap() {
    var box = $("sxLoc");
    if (!box || typeof L === "undefined" || getComputedStyle(box).display === "none") return;
    if (!ST.pt) { box.classList.remove("on"); return; }
    box.classList.add("on");
    if (!MINI) {
      MINI = L.map("sxLocMap", { zoomControl: false, attributionControl: true, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, tap: false });
      MINI.attributionControl.setPrefix(false);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, maxNativeZoom: 19, attribution: "© OpenStreetMap" }).addTo(MINI);
    }
    MINI.invalidateSize();
    MINI.setView([ST.pt.lat, ST.pt.lng], 16, { animate: false });
    $("sxLocXY").textContent = ST.pt.lat.toFixed(5) + ", " + ST.pt.lng.toFixed(5);
  }
  function stepsUpdate(nMiss) {   // 上の進み具合と、スマホの下の帯の数
    try { miniMap(); } catch (e) {}
    var set = function (id, t) { var el = $(id); if (el) el.textContent = t; };
    var li = function (k, on, warn) { var el = document.querySelector('#sxSteps [data-step="' + k + '"]'); if (el) { el.classList.toggle("done", !!on); el.classList.toggle("todo", !!warn); } };
    set("stAddr", ST.pt ? townOf(ST.pt.label) || ST.pt.label : "未入力"); li("addr", !!ST.pt, !ST.pt);
    set("stDocs", ST.docs.length + "件"); li("docs", ST.docs.length > 0, false);
    var any = !!ST.pt || ST.docs.length > 0;
    set("stMan", !any ? "—" : nMiss ? nMiss + "件" : "入力完了"); li("man", any && !nMiss, any && nMiss > 0);
    set("dockManN", any && nMiss ? nMiss : "");
  }
  function renderGaiyou() {
    var docs = parcelDocs(), has = docs.length > 0, m = has ? X.merge(docs) : {}, ps = has ? parcels() : [];
    var sum = T.summary(ps), lands = ps.filter(function (p) { return p.kind === "land"; }), hon = lands.filter(function (p) { return p.role === "本地"; }), bldgs = ps.filter(function (p) { return p.kind === "bldg"; });
    if (!ST.pt && !has) { $("gaiyou").innerHTML = '<div class="empty">所在地を入力するか、物件資料を読み込むと表示します。</div>'; stepsUpdate(0); try { opsUpdate(null); } catch (e) {} return; }
    var first = function (k) { return m[k] && m[k].length ? m[k][0] : null; };
    var src = function (x) { return x ? '<span class="src">' + esc(typeName(x.type)) + "：" + esc(x.docName) + (m[x.k] && m[x.k].length > 1 ? "（資料間で記載相違あり。2-4で照合）" : "") + "</span>" : ""; };
    var fv = function (k, unit) { var x = first(k); if (!x) return null; x.k = k; return esc(x.value) + (unit && !isNaN(parseFloat(x.value)) ? unit : "") + src(x); };
    // 値が無いとき：資料が1つも無ければ「未入力」、資料はあるが読み取れなければ「資料不十分」
    var miss = function (need) { return { miss: true, h: has ? "資料不十分" + (need ? "（" + need + "で確認）" : "") : "未入力" + (need ? "（" + need + "が未読込）" : "") }; };
    var rows = [], grp = function (t) { rows.push({ grp: t }); }, row = function (k, v, need) { rows.push({ k: k, v: v != null && v !== "" ? { h: v } : miss(need) }); };
    var sv = CUR.sv && !CUR.sv.fail && CUR.sv.inData ? CUR.sv : null, y = sv && sv.youto;
    grp("所在・交通");
    row("所在（住居表示）", ST.pt ? esc(ST.pt.label) + '<span class="src">所在地の検索・地図で指定</span>' : fv("address"), "所在地の入力");
    row("地番（登記）", hon.length ? hon.map(function (p) { return esc(p.chiban || "?"); }).join("、") + (lands.length > hon.length ? '<span class="src">他に私道等' + (lands.length - hon.length) + "筆（2-4参照）</span>" : "") + '<span class="src">登記事項証明書</span>' : fv("chiban"), "登記事項証明書");
    if (bldgs.length || first("kaoku")) row("家屋番号", bldgs.length ? bldgs.map(function (p) { return esc(p.kaoku || "?"); }).join("、") : fv("kaoku"));
    var sta = first("sta"), BS = CUR.souba && RENT ? RENT.busShare(CUR.souba.rows) : null;
    row("交通", sta ? (first("line") ? esc(first("line").value) + "　" : "") + esc(sta.value) + "駅" + (first("walk") ? " 徒歩" + esc(first("walk").value) + "分" : "") + src(Object.assign(sta, { k: "sta" })) :
      kotsuLine(CUR.kotsu) || (BS && BS.stations.length ? "（参考）周辺の取引の最寄駅：" + BS.stations.map(esc).join("・") + "駅" + (BS.share >= 0.5 ? "　徒歩30分以上が" + Math.round(BS.share * 100) + "%（バス便の地域）" : "") + '<span class="src">不動産情報ライブラリの取引データ。マイソク・現地で要確認</span>' : null), "マイソク・重要事項説明書");
    grp("土地");
    var shp = has ? currentShape() : null, surveyed = shp && shp.ok ? shp.area : null, stated = docs.map(function (d) { return d.fields && d.fields.surveyArea; }).filter(Boolean)[0] || null;
    var hide = function (k, v) { rows.push({ k: k, v: v != null && v !== "" ? { h: v } : { miss: true, h: "" }, hide: true }); };   // 概要書だけが使う行（表には出さない）
    var lTou = hon.length && sum.hon ? m2t(sum.hon) + "（" + hon.length + "筆）" + '<span class="src">登記事項証明書</span>' : null;
    var landDoc = (m.land || []).filter(function (x) { return x.type !== "touki" && x.type !== "sokuryo"; })[0]; if (landDoc) landDoc.k = "land";
    var lDoc = landDoc ? esc(landDoc.value) + "㎡" + src(landDoc) : null;
    var lSur = surveyed || stated ? m2t(surveyed || stated) + '<span class="src">地積測量図' + (surveyed ? "の座標から計算" : "の記載") + "</span>" : null;
    hide("土地面積（登記）", lTou); if (lDoc) hide("土地面積（資料記載）", lDoc); hide("土地面積（実測）", lSur);
    row("土地面積", [lTou ? "公簿 " + lTou : "", lDoc && !lTou ? "資料記載 " + lDoc : "", lSur ? "実測 " + lSur : ""].filter(Boolean).join("<br>") || null, "登記事項証明書・地積測量図");
    row("私道負担", sum.shi ? m2t(sum.shi) + "（持分換算 " + n2(sum.shiShare) + "㎡）" + '<span class="src">登記事項証明書</span>' : fv("shido"), "登記事項証明書・重要事項説明書");
    row("地目", hon.length && hon.some(function (p) { return p.chimoku; }) ? hon.map(function (p) { return esc(p.chimoku || "?"); }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join("・") + '<span class="src">登記事項証明書</span>' : fv("chimoku"), "登記事項証明書");
    row("土地の権利", fv("kenri"), "マイソク・重要事項説明書");
    row("接道", fv("road"), "重要事項説明書・現地");
    row("設備", fv("setsubi"), "マイソク・重要事項説明書");
    grp("建物");
    row("建物面積", sum.floor ? m2t(sum.floor) + "（" + bldgs.length + "棟）" + '<span class="src">登記事項証明書</span>' : fv("bldg", "㎡") || fv("senyu", "㎡"), "登記事項証明書（建物）");
    row("構造・階数", (bldgs.length && bldgs[0].structure ? esc(bldgs[0].structure) + '<span class="src">登記事項証明書</span>' : fv("structure")) ? (bldgs.length && bldgs[0].structure ? esc(bldgs[0].structure) + '<span class="src">登記事項証明書</span>' : fv("structure")) + (first("floors") ? "　" + esc(first("floors").value) : "") : null, "登記事項証明書（建物）");
    row("建築年月", bldgs.length && bldgs[0].newBuilt ? esc(bldgs[0].newBuilt) + '<span class="src">登記事項証明書</span>' : fv("built"), "登記事項証明書・検査済証");
    row("間取り", fv("madori"), "マイソク");
    row("駐車場", fv("parking"), "マイソク・現地");
    grp("法令上の制限");
    row("区域区分", sv ? (sv.kuiki ? esc(sv.kuiki.name) : sv.toshiKeikaku ? "非線引き都市計画区域" : "—") + '<span class="src">都市計画データ</span>' : null, "所在地の入力");
    row("用途地域", sv ? (y ? esc(y.name) : isChosei() ? "指定なし（市街化調整区域）" : "指定なし") + (first("youto") && y && first("youto").value.indexOf(y.name.slice(0, 2)) < 0 ? '<span class="src">資料の記載：' + esc(first("youto").value) + "（要確認）</span>" : "") : fv("youto"), "所在地の入力・重要事項説明書");
    row("建ぺい率／容積率", y && (y.kenpei > 0 || y.youseki > 0) ? (y.kenpei > 0 ? y.kenpei + "%" : "—") + "／" + (y.youseki > 0 ? y.youseki + "%" : "—") + '<span class="src">都市計画データ</span>' : first("kenpei") || first("yoseki") ? (first("kenpei") ? esc(first("kenpei").value) + "%" : "—") + "／" + (first("yoseki") ? esc(first("yoseki").value) + "%" : "—") + src(Object.assign(first("kenpei") || first("yoseki"), { k: first("kenpei") ? "kenpei" : "yoseki" })) + (isChosei() ? '<span class="src">市街化調整区域：許可内容・市の基準も要確認</span>' : "") : isChosei() ? "市街化調整区域（許可内容による）" : null, "重要事項説明書・役所");
    row("防火の指定", sv ? (sv.bouka && sv.bouka.state === "yes" ? esc(sv.bouka.name) : sv.bouka && sv.bouka.state === "nodata" ? null : "指定なし") : null, "役所");
    var oth = []; if (isChosei()) oth.push("市街化調整区域（建築・用途変更は都市計画法の許可が必要）"); if (sv && sv.koudo) oth.push(esc(sv.koudo.name)); if (sv && sv.chiku && sv.chiku.length) oth.push("地区計画あり"); oth = oth.concat(kukakuOther(sv));
    row("その他の制限", oth.length ? oth.join("<br>") + '<span class="src">都市計画データ</span>' : sv ? "なし（都市計画データの範囲）" + '<span class="src">都市計画データ。条例・協定等は役所で確認</span>' : null, "重要事項説明書・役所");
    grp("取引");
    row("価格", fv("price", "万円") || fv("priceNote"), "マイソク・売買契約書");
    row("現況", fv("genkyo"), "マイソク・現地");
    row("引渡し", fv("hikiwatashi"), "マイソク");
    // 手入力（2026-12-10 SHUさん「読み取れなかった部分を手打ちで入力できるように」）：入れた値を資料・自動より優先する
    var gs = ST.gs || {};
    rows.forEach(function (r) {
      var key = r.grp ? null : MAN_KEY[r.k]; if (!key) return; r.key = key;
      var mv = String(gs[key] == null ? "" : gs[key]).trim(); if (!mv) return;
      r.auto = r.v; r.v = { h: esc(mv).replace(/\n+/g, "<br>") + (key === "price" ? "万円" : "") + '<span class="src">手入力</span>', man: true };
    });
    // 該当なし（2026-12-12 SHUさん「未入力でいい部分は、ユーザーが選べるように」）：行ごとの「該当なし」と、建物の「建物なし（更地）」。
    // 手入力の値がある行はそちらを出す。該当なしの行は、未入力として数えない
    var NA = ST.na || {}, curG = "";
    rows.forEach(function (r) {
      if (r.grp) { curG = r.grp; return; }
      if (r.hide || r.v.man) return;
      var byB = ST.noBldg && (curG === "建物" || r.k === "家屋番号");
      if (byB || NA[r.k]) r.v = { na: true, byB: byB, h: "該当なし" };
    });
    // 区分ごとに1つの表にして、広い画面と印刷では2段に並べる。未確認の行はその場に入力欄、値のある行は「直す」で出す
    var h = '<div class="gaiyou-cols">', open = false;
    rows.forEach(function (r) {
      if (r.hide) return;
      if (r.grp) { if (open) h += "</tbody></table>"; h += '<table class="kv gaiyou"><thead><tr class="grp"><th colspan="2">' + r.grp + (r.grp === "建物" ? '<label class="nob no-print"><input type="checkbox" data-nobldg' + (ST.noBldg ? " checked" : "") + '>建物なし（更地）</label>' : "") + "</th></tr></thead><tbody>"; open = true; return; }
      var st = r.v.man ? '<span class="st man">手入力</span>' : "";
      var mk = r.v.na ? '<i class="mk na" title="該当なし"></i>' : r.v.miss ? '<i class="mk ng" title="未入力"></i>' : '<i class="mk ok" title="入力済み"></i>';
      var ed = "";
      if (r.v.na) ed = r.v.byB ? "" : '<button type="button" class="btn link fix no-print" data-unna="' + esc(r.k) + '">取り消す</button>';
      else if (r.key) {
        var cur = String(gs[r.key] == null ? "" : gs[r.key]), multi = MAN_MULTI[r.key], ph = r.v.miss ? r.v.h.replace(/^(資料不十分|未入力)/, "手入力") : "資料・自動取得の値より優先";
        var inp = multi ? '<textarea data-man="' + r.key + '" rows="2" placeholder="' + esc(ph) + '">' + esc(cur) + "</textarea>" : '<input data-man="' + r.key + '" value="' + esc(cur) + '" placeholder="' + esc(ph) + '"' + (r.key === "price" ? ' inputmode="decimal"' : "") + ">";
        ed = (!r.v.miss ? '<button type="button" class="btn link fix no-print" data-fix>直す</button>' : "") + (r.v.man ? '<button type="button" class="btn link fix no-print" data-unman="' + r.key + '">自動に戻す</button>' : "") +
          '<div class="man no-print' + (r.v.miss ? " open" : "") + '">' + inp + "</div>";
      }
      if (r.v.miss) ed += '<button type="button" class="btn link fix na-b no-print" data-na="' + esc(r.k) + '">該当なし</button>';
      h += '<tr data-row="' + esc(r.k) + '"' + (r.v.na ? ' class="na"' : "") + "><th>" + mk + r.k + "</th><td" + (r.v.miss ? ' class="miss"' : "") + ">" + st + '<span class="vv">' + (r.v.miss ? '<span class="mh">' + r.v.h + "</span>" : r.v.h) + "</span>" + ed + "</td></tr>";
    });
    h += (open ? "</tbody></table>" : "") + "</div>";
    var nMiss = rows.filter(function (r) { return !r.hide && r.v && r.v.miss; }).length, nMan = rows.filter(function (r) { return r.v && r.v.man; }).length;
    h += '<p class="muted small">' + (has ? "物件資料" + docs.length + "件と" : "物件資料は未読込。") + "都市計画データから作成。" + (nMan ? "手入力" + nMan + "件。" : "") + (nMiss ? "未入力" + nMiss + "件は、資料の読み込みまたは原本・現地での確認後に入力してください。" : "") + "</p>";
    $("gaiyou").innerHTML = h;
    srcKinds($("gaiyou"));
    try { opsUpdate({ shp: shp, y: y, sv: sv, nDocs: docs.length }); } catch (e) {}
    if ($("manCount")) $("manCount").textContent = nMiss ? "未入力 " + nMiss + "件" : "入力完了";
    stepsUpdate(nMiss);
    var R = {}; rows.forEach(function (r) { if (!r.grp) R[r.k] = r.v && r.v.na ? { h: "—" } : r.v; });
    renderSheet(R, { hon: hon, lands: lands, bldgs: bldgs, sum: sum, sv: sv, y: y, shp: shp, nDocs: docs.length, addr: ST.pt ? ST.pt.label : first("address") ? first("address").value : "" });
    var d = new Date(), ds = d.getFullYear() + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日";
    $("printHead").textContent = "作成日 " + ds + (ST.pt ? "　所在地 " + ST.pt.label : "");
    // PDF の題名（印刷で保存するときのファイル名）：β版は「【調査資料】住所」（SHUさん 2026-12-05）
    var addr = ST.pt ? ST.pt.label : first("address") ? first("address").value : "";
    document.title = addr ? "【調査資料】" + addr : "査定β版";
    document.documentElement.style.setProperty("--rep-title", JSON.stringify(addr ? "【調査資料】" + addr : "【調査資料】"));   // 印刷の各ページの上
    document.documentElement.style.setProperty("--rep-date", JSON.stringify(ds));
    SUMMARY.addr = addr; SUMMARY.date = ds; SUMMARY.land = surveyed || stated || (hon.length && sum.hon) || null; SUMMARY.nMiss = nMiss; SUMMARY.nDocs = docs.length; SUMMARY.nRows = rows.filter(function (r) { return !r.grp && !r.hide && !(r.v && r.v.na); }).length;
    renderSummary();
  }

  // ---------------------------------------------------------------- 概要の数字（画面のいちばん上と、印刷の1ページ目）
  // 計器の部品（主要指標で使う）
  function segBar(val, per, n, cls) {   // n コマの帯。1コマ＝per
    var k = Math.max(0, Math.min(n, Math.round(val / per))), h = '<span class="seg10' + (cls ? " " + cls : "") + '">';
    for (var i = 0; i < n; i++) h += "<i" + (i < k ? ' class="on"' : "") + ' style="--d:' + i * 40 + 'ms"></i>';
    return h + "</span>";
  }
  function rangeBar(st, unit) {          // 最小〜最大の中に、中央50%の幅と中央値の印
    if (!st || st.min == null || st.max == null || st.max <= st.min || st.q1 == null) return "";
    var P = function (v) { return Math.max(0, Math.min(100, (v - st.min) / (st.max - st.min) * 100)).toFixed(1); };
    var f = function (v) { return SC.fmtSouba(v, unit).replace(/万円\/坪|万円/, ""); };
    return '<div class="rbar"><div class="trk"><i class="iqr" style="left:' + P(st.q1) + "%;width:" + (P(st.q3) - P(st.q1)).toFixed(1) + '%"></i><b class="med" style="left:' + P(st.med) + '%"></b></div>' +
      '<div class="ax"><span>' + f(st.min) + "</span><span>中央50% " + f(st.q1) + "〜" + f(st.q3) + "</span><span>" + f(st.max) + "</span></div></div>";
  }
  function lvMeter(level) {
    var L3 = [["低い", "lo"], ["中", "mid"], ["高い", "hi"]], on = L3.map(function (x) { return x[0]; }).indexOf(level);
    return '<div class="lvm ' + (on >= 0 ? L3[on][1] : "") + '">' + L3.map(function (x, i) { return '<span class="' + x[1] + (i <= on ? " on" : "") + (i === on ? " cur" : "") + '"><i></i>' + x[0] + "</span>"; }).join("") + "</div>";
  }
  // 交通のいちばんよい道すじ（現地→バス停→駅、または現地→駅）
  function bestRoute(K) {
    if (!K) return null;
    var s0 = K.stas.filter(function (x) { return x.walk != null; })[0], b = K.stops.filter(function (x) { return BUSE.bestGo(x); })[0];
    if (b && (!s0 || BUSE.walkMin(s0.walk) > 15)) {
      var g = BUSE.bestGo(b), rd = BUSE.ride(g.km), w = BUSE.walkMin(b.walk != null ? b.walk : b.d * 1.3);
      if (rd && rd[1] > 0) return { bus: true, sta: g.sta, stop: b.name, op: BUSE.opShort(b.op), walk: w, ride: rd, lo: w + rd[0], hi: w + rd[1] };
    }
    if (s0) return { bus: false, sta: s0.name, walk: BUSE.walkMin(s0.walk), m: s0.walk, lo: BUSE.walkMin(s0.walk), hi: BUSE.walkMin(s0.walk) };
    return null;
  }
  function routeStrip(r, big) {
    if (!r) return "";
    var tot = r.hi || 1, wp = Math.max(8, r.walk / tot * 100);
    var h = '<div class="route' + (big ? " big" : "") + '"><div class="rt-bar"><i class="w" style="width:' + (r.bus ? wp.toFixed(1) : 100) + '%"></i>' + (r.bus ? '<i class="b" style="width:' + (100 - wp).toFixed(1) + '%"></i>' : "") + "</div>" +
      '<div class="rt-st"><span class="n0">現地</span>' + (r.bus && wp >= 24 ? '<span class="n1" style="left:' + wp.toFixed(1) + '%">' + esc(r.stop) + "</span>" : "") + '<span class="n2">' + esc(r.sta) + "駅</span></div>" +
      '<div class="rt-lb"><span class="w">徒歩 ' + r.walk + "分" + (r.bus ? "（" + esc(r.stop) + "停）" : "") + "</span>" + (r.bus ? '<span class="b">バス ' + r.ride[0] + "〜" + r.ride[1] + "分</span>" : "") + "</div></div>";
    return h;
  }

  var SUMMARY = {};
  function renderSummary() {
    var el = $("summary"); if (!el) return;
    var sv = CUR.sv && !CUR.sv.fail && CUR.sv.inData ? CUR.sv : null, y = sv && sv.youto, cho = isChosei();
    var cards = [];
    var card = function (k, en, v, s, cls, viz) { cards.push('<div class="kpi' + (cls ? " " + cls : "") + '"><div class="k"><span class="en">' + en + "</span>" + k + '</div><div class="v">' + (v || '<span class="na">—</span>') + "</div>" + (viz || "") + (s ? '<div class="s">' + s + "</div>" : "") + "</div>"); };
    // 1 区域区分
    var zk = sv ? (sv.kuiki && sv.kuiki.code === 22 ? 0 : cho ? 1 : 2) : -1;
    var zviz = sv ? '<div class="zone3">' + [["市街化", ""], ["調整", "w"], ["その他", ""]].map(function (x, i) { return '<span class="' + (i === zk ? "cur " + x[1] : "") + '">' + x[0] + "</span>"; }).join("") + "</div>" : "";
    card("区域区分", "ZONING", sv ? esc(sv.kuiki ? sv.kuiki.name : sv.toshiKeikaku ? "非線引き" : "—") : null, sv ? (y ? esc(y.name) : cho ? "用途地域の指定なし・建築は許可制" : "用途地域なし") : "所在地を入力", cho ? "warn" : sv ? "ok" : "", zviz);
    // 2 建ぺい率／容積率（10コマの帯）
    if (y && (y.kenpei > 0 || y.youseki > 0)) card("建ぺい率／容積率", "COVERAGE / FAR", '<span class="num">' + (y.kenpei > 0 ? y.kenpei : "—") + '</span><small>%</small><span class="sl">/</span><span class="num">' + (y.youseki > 0 ? y.youseki : "—") + "</span><small>%</small>",
      sv && sv.bouka && sv.bouka.state === "yes" ? esc(sv.bouka.name) : "防火の指定なし", "",
      '<div class="gz"><div><em>建ぺい</em>' + segBar(y.kenpei, 10, 10) + '</div><div><em>容積</em>' + segBar(y.youseki, 100, 10, "c") + '</div><div class="gz-n">1コマ＝建ぺい10%・容積100%</div></div>');
    else card("建ぺい率／容積率", "COVERAGE / FAR", cho ? '<span class="t">許可内容による</span>' : null, cho ? "市街化調整区域のため都市計画の指定なし" : sv ? "データなし" : "", "");
    // 3 土地の相場（中央値＋価格の幅）
    var land = CUR.souba && CUR.souba.byType["宅地(土地)"], lm = land && (cho && land.chosei.med ? land.chosei : land.normal);
    var kmL = CUR.souba ? (CUR.souba.km < 1 ? CUR.souba.km * 1000 + "m" : CUR.souba.km + "km") : "";
    card(cho ? "土地の相場（調整区域）" : "土地の相場", "LAND PRICE", lm && lm.med ? '<span class="num">' + SC.fmtSouba(lm.med, "tsubo").replace("万円/坪", "") + "</span><small>万円/坪</small>" : null,
      lm && lm.nAll ? "中央値・" + lm.nAll + "件" + (lm.nAll < C.MIN_N ? "（参考値）" : "") + "・半径" + kmL : CUR.souba ? "取引なし" : sv ? "集計中…" : "", "", lm && lm.nAll >= 4 ? rangeBar(lm, "tsubo") : "");
    // 4 交通（道すじの帯）
    var R = bestRoute(CUR.kotsu);
    card(R ? esc(R.sta) + "駅まで" : "交通（駅まで）", "ACCESS", R ? '<span class="num">' + (R.lo === R.hi ? R.lo : R.lo + "–" + R.hi) + "</span><small>分</small>" : null,
      R ? (R.bus ? "バス便・「" + esc(R.stop) + "」停から乗車（待ち時間を除く）" : "徒歩・道のり約" + (Math.round(R.m / 10) * 10).toLocaleString() + "m") : CUR.kotsu ? "駅・バス停が近くにありません" : sv ? "計算中…" : "", "", routeStrip(R));
    // 5 再建築の可能性（調整区域）／土地面積
    if (cho) card("再建築の可能性", "REBUILD", CUR.verdict ? esc(CUR.verdict.level) : null, CUR.verdict ? "連たん等の条件による目安（3-3）" : "3-3で判定中…", CUR.verdict ? "lv-" + (LV[CUR.verdict.level] || "mid") : "", CUR.verdict ? lvMeter(CUR.verdict.level) : "");
    else card("土地面積", "LAND AREA", SUMMARY.land ? '<span class="num">' + n2(SUMMARY.land) + "</span><small>㎡</small>" : null, SUMMARY.land ? n2(SUMMARY.land / TSUBO) + "坪" : "資料の読み込みで表示", "");
    el.innerHTML = cards.join("");
    renderTarget();
    // 印刷の表紙の情報
    if ($("repAddr")) $("repAddr").textContent = SUMMARY.addr || "（所在地 未入力）";
    if ($("repDate")) $("repDate").textContent = SUMMARY.date || "";
    if ($("repNo")) { var d = new Date(); $("repNo").textContent = "SR-" + d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0") + "-" + (ST.pt ? String(Math.abs(Math.round(ST.pt.lat * 1e4 + ST.pt.lng * 1e4)) % 10000).padStart(4, "0") : "0000"); }
    if ($("repSrc")) $("repSrc").textContent = SUMMARY.nDocs ? "所在地の公開データ＋物件資料 " + SUMMARY.nDocs + "件" : "所在地の公開データ（物件資料は未読込）";
    railStatus();
  }
  // 対象地の札（住所・座標・指定の札・情報のそろい具合）
  function renderTarget() {
    if (!$("tAddr")) return;
    var live = $("tLive");
    if (!ST.pt) { live.textContent = "待機中"; live.className = "live"; return; }
    var scan = document.body.classList.contains("scanning"), sv = CUR.sv && !CUR.sv.fail && CUR.sv.inData ? CUR.sv : null, cho = isChosei();
    var now = new Date();
    live.textContent = scan ? "調査中" : "取得済 " + String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
    live.className = "live " + (scan ? "scan" : "done");
    $("tAddr").textContent = ST.pt.label;
    var muni = CUR.sv && CUR.sv.muni && CUR.sv.muni.name ? CUR.sv.muni.pref + CUR.sv.muni.name : "";
    var ll = Math.abs(ST.pt.lat).toFixed(6) + "°" + (ST.pt.lat >= 0 ? "N" : "S") + "　" + Math.abs(ST.pt.lng).toFixed(6) + "°" + (ST.pt.lng >= 0 ? "E" : "W");
    $("tGeo").innerHTML = '<span class="mono">' + ll + "</span>" + (muni ? '<span class="dotsep"></span>' + esc(muni) : "");
    if ($("mcGeo")) $("mcGeo").innerHTML = '<span class="mono">' + ll + "</span>" + (CUR.souba ? '<span class="mc-r">集計範囲 半径' + (CUR.souba.km < 1 ? CUR.souba.km * 1000 + "m" : CUR.souba.km + "km") + "</span>" : "");
    // 相場の読み出し（種類ごとの中央値。調整区域は2本）
    var rd = [];
    if (CUR.souba) SC.SOUBA_TYPES.forEach(function (T) {
      var v = CUR.souba.byType[T.type]; if (!v) return;
      var f = function (st) { return st && st.med ? SC.fmtSouba(st.med, T.unit) : "—"; };
      rd.push('<div class="rd"><span class="rk">' + esc(v.label) + '</span><i></i><span class="rv">' + f(v.normal) + (cho ? '<em>調整 ' + f(v.chosei) + "</em>" : "") + "</span></div>");
    });
    $("tRead").innerHTML = rd.length ? '<div class="rd-h"><span class="code">MARKET READOUT</span>周辺相場の中央値' + (cho ? "（通常／調整区域）" : "") + "</div>" + rd.join("") : "";
    var chips = [];
    if (sv) {
      var y = sv.youto;
      chips.push('<span class="chip' + (cho ? " warn" : " on") + '"><i></i>' + esc(sv.kuiki ? sv.kuiki.name : sv.toshiKeikaku ? "非線引き都市計画区域" : "区域区分なし") + "</span>");
      chips.push('<span class="chip"><i></i>' + (y ? esc(y.name) : "用途地域の指定なし") + "</span>");
      chips.push('<span class="chip"><i></i>' + (sv.bouka && sv.bouka.state === "yes" ? esc(sv.bouka.name) : "防火の指定なし") + "</span>");
      if (sv.koudo) chips.push('<span class="chip"><i></i>' + esc(sv.koudo.name) + "</span>");
      if (sv.chiku && sv.chiku.length) chips.push('<span class="chip"><i></i>地区計画あり</span>');
    } else if (scan) chips.push('<span class="chip ghost">都市計画を取得しています</span>');
    $("tChips").innerHTML = chips.join("");
    if (SUMMARY.nRows) {
      var got = SUMMARY.nRows - SUMMARY.nMiss, pc = Math.round(got / SUMMARY.nRows * 100);
      $("tCov").innerHTML = '<div class="cov-h"><span>入力済み</span><b class="mono">' + got + "<small> / " + SUMMARY.nRows + '項目</small></b></div><div class="cov-bar"><i style="width:' + pc + '%"></i></div>' +
        '<div class="cov-n"><span><b class="mono">' + got + "</b> 項目 取得</span><span><b class=\"mono warn\">" + SUMMARY.nMiss + "</b> 項目 未入力</span><span>物件資料 <b class=\"mono\">" + (SUMMARY.nDocs || 0) + "</b> 件</span></div>";
    } else $("tCov").innerHTML = "";
  }
  // 左の目次：中身が入った項目に印
  function railStatus() {
    var map = { s0: "gsSheet", sI: "gaiyou", s1: "cityPlan", s2: "souba", s3: "rentan", s4: "docs", s5: "area", s6: "rights", s7: "shape" };
    [].forEach.call(document.querySelectorAll(".rail a[href^='#s']"), function (a) {
      var id = a.getAttribute("href").slice(1), box = map[id] ? $(map[id]) : null;
      a.classList.toggle("has", !!(box && !box.querySelector(".empty") && box.textContent.trim()));
    });
  }

  // ---------------------------------------------------------------- 05〜07 まとめ
  function parcelDocs() { return ST.docs.filter(function (d) { return d.type !== "lease"; }); }
  function parcels() { return T.judgeParcels(parcelDocs(), {}, []); }
  // 費用の計算（satei_hiyou.js）に渡す、案件の数字。価格は万円・面積は㎡・評価額は万円・築年は YYYY-MM-DD（2026-12-26 タブ分け）
  window.sxFacts = function () {
    var docs = parcelDocs(), m = docs.length ? X.merge(docs) : {}, ps = docs.length ? parcels() : [], sum = T.summary(ps);
    var num = function (v) { var n = parseFloat(String(v == null ? "" : v).normalize("NFKC").replace(/[,，\s㎡万円]/g, "")); return n > 0 ? n : 0; };
    var first = function (k) { return m[k] && m[k].length ? m[k][0].value : ""; };
    var g = ST.gs || {}, bl = ps.filter(function (p) { return p.kind === "bldg"; }), hon = ps.filter(function (p) { return p.kind === "land" && p.role === "本地"; });
    var builtTxt = (bl[0] && bl[0].newBuilt) || first("built") || g.chiku || "";
    return { addr: ST.pt ? ST.pt.label : first("address"), pt: ST.pt ? { lat: ST.pt.lat, lng: ST.pt.lng } : null, pid: ST.pid || "",
      price: num(g.price) || num(first("price")), landM2: num(sum.hon) || num(first("land")), floorM2: num(sum.floor) || num(g.bArea) || num(first("bldg")) || num(first("senyu")),
      evalLand: num(first("evalLand")), evalBldg: num(first("evalBldg")), builtTxt: builtTxt, built: RC && RC.isoOf ? (RC.isoOf(builtTxt) || "") : "",
      kind: gsKind(GS_LAST ? GS_LAST.c : null), nLand: hon.length, nBldg: bl.length, chosei: isChosei(),
      structure: (bl[0] && bl[0].structure) || first("structure") || "", road: first("road") || "", rosenka: num(first("rosenka")) };
  };
  function renderAll() { renderGaiyou(); renderArea(); renderRights(); renderShape(); if (RX.M && !$("rentanBody").hidden) { renderRentanInputs(); renderRentanChecks(); } }

  var CHECK_FIELDS = [["land", "土地面積", "㎡"], ["bldg", "建物面積", "㎡"], ["senyu", "専有面積", "㎡"], ["chimoku", "地目"], ["kenri", "土地の権利"], ["shido", "私道負担"], ["structure", "構造"], ["built", "建築年月"], ["price", "価格", "万円"]];
  function renderArea() {
    var ps = parcels(), docs = parcelDocs();
    if (!docs.length) { $("area").innerHTML = '<div class="empty">資料の読み込み後に表示します。</div>'; return; }
    var sum = T.summary(ps), lands = ps.filter(function (p) { return p.kind === "land"; }), bldgs = ps.filter(function (p) { return p.kind === "bldg"; }), h = "";
    var shape = currentShape(), surveyed = shape && shape.ok ? shape.area : null;
    var stated = docs.map(function (d) { return d.fields && d.fields.surveyArea; }).filter(Boolean)[0] || null;
    h += '<div class="figures">' +
      '<div class="figure main"><div class="k">土地（登記・本地の合計）</div><div class="v">' + (lands.length ? n2(sum.hon) + "<small>㎡</small>" : "—") + '</div><div class="s">' + (lands.length ? n2(sum.hon / TSUBO) + "坪・" + lands.filter(function (p) { return p.role === "本地"; }).length + "筆" : "登記事項証明書（土地）が未読込") + "</div></div>" +
      '<div class="figure"><div class="k">私道（登記）</div><div class="v">' + (sum.shi ? n2(sum.shi) + "<small>㎡</small>" : "—") + '</div><div class="s">' + (sum.shi ? "持分換算 " + n2(sum.shiShare) + "㎡" : "判定された私道なし") + "</div></div>" +
      '<div class="figure"><div class="k">実測（地積測量図）</div><div class="v">' + (surveyed || stated ? n2(surveyed || stated) + "<small>㎡</small>" : "—") + '</div><div class="s">' + (surveyed ? "座標から計算" + (stated ? "（図面記載 " + n2(stated) + "㎡）" : "") : stated ? "図面の記載" : "地積測量図が未読込") + "</div></div>" +
      '<div class="figure"><div class="k">建物（登記・床面積合計）</div><div class="v">' + (sum.floor ? n2(sum.floor) + "<small>㎡</small>" : "—") + '</div><div class="s">' + (bldgs.length ? bldgs.length + "棟" + (sum.floor ? "・" + n2(sum.floor / TSUBO) + "坪" : "・床面積を読み取れず") : "登記事項証明書（建物）が未読込") + "</div></div></div>";
    var cmp = SC.areaCompare(sum.hon, surveyed || stated);
    if (cmp) h += '<p class="small">登記と実測の差：' + (cmp.diff >= 0 ? "+" : "") + n2(cmp.diff) + "㎡（" + (cmp.pct >= 0 ? "+" : "") + cmp.pct + "%）" + (cmp.note ? '　<span class="flag">' + esc(cmp.note) + "</span>" : "") + "</p>";
    if (lands.length) {
      h += '<h3>土地（筆ごと）</h3><div class="tablewrap"><table class="left"><thead><tr><th>地番</th><th>地目</th><th>地積（登記）</th><th>判定</th><th>根拠</th></tr></thead><tbody>' +
        lands.map(function (p) { return "<tr><td>" + esc(p.chiban || "—") + "</td><td>" + esc(p.chimoku || "—") + "</td><td>" + (p.area != null ? m2t(p.area) : '<span style="color:var(--alert)">読み取れず</span>') + (p.areaGuess ? '<span class="s">読み取りを補正（要照合）</span>' : "") + (p.areaOld != null ? '<span class="s">変更前 ' + n2(p.areaOld) + "㎡</span>" : "") + "</td><td>" + esc(p.role) + '<span class="s">確度 ' + esc(p.conf) + "</span></td><td class=\"small\">" + esc((p.reasons || []).join("／")) + "</td></tr>"; }).join("") + "</tbody></table></div>";
    }
    if (bldgs.length) {
      h += '<h3>建物</h3><div class="tablewrap"><table class="left"><thead><tr><th>家屋番号</th><th>種類</th><th>構造</th><th>床面積</th><th>新築</th></tr></thead><tbody>' +
        bldgs.map(function (p) { return "<tr><td>" + esc(p.kaoku || "—") + "</td><td>" + esc(p.shurui || "—") + "</td><td>" + esc(p.structure || "—") + "</td><td>" + (p.floorArea != null ? m2t(p.floorArea) : '<span style="color:var(--alert)">読み取れず</span>') + "</td><td>" + esc(p.newBuilt || "—") + "</td></tr>"; }).join("") + "</tbody></table></div>";
    }
    // 資料ごとの記載の照合
    var m = X.merge(docs), rows = [];
    CHECK_FIELDS.forEach(function (f) {
      var c = m[f[0]]; if (!c || !c.length) return;
      rows.push("<tr><td>" + f[1] + "</td><td>" + c.map(function (x, i) { return (i ? '<span class="flag red">相違</span>' : "") + esc(x.value) + (f[2] && !isNaN(parseFloat(x.value)) ? esc(f[2]) : "") + '<span class="s">' + esc(typeName(x.type)) + "：" + esc(x.docName) + "</span>"; }).join("") + "</td></tr>");
    });
    if (rows.length) h += '<h3>資料ごとの記載の照合</h3><p class="small" style="margin:0 0 4px">資料間で記載が異なる項目は「相違」と表示（優先順：登記 → 測量図 → 契約書 → 重要事項説明書 → マイソク）。</p><div class="tablewrap"><table class="left"><tbody>' + rows.join("") + "</tbody></table></div>";
    $("area").innerHTML = h;
  }

  function renderRights() {
    var ps = parcels(), leases = ST.docs.filter(function (d) { return d.type === "lease"; });
    var rr = SC.rightsRows(ps, leases.map(function (d) { return d.fields; }));
    var m = X.merge(parcelDocs()), h = "";
    if (!rr.length && !(m.kenri && m.kenri.length)) { $("rights").innerHTML = '<div class="empty">登記事項証明書・賃貸借契約書等の読み込み後に表示します。</div>'; return; }
    if (m.kenri && m.kenri.length) h += '<p class="small">資料記載の土地の権利：' + m.kenri.map(function (x) { return "<b>" + esc(x.value) + "</b>（" + esc(x.docName) + "）"; }).join("、") + "</p>";
    var alert = [];
    ps.forEach(function (p) {
      if (p.owners && p.owners.length && Math.abs(T.shareSum(p.owners) - 1) > 1e-6) alert.push((p.kind === "bldg" ? "家屋番号 " + p.kaoku : "地番 " + p.chiban) + "：持分の合計が1になりません（読取誤り、または一部が別名義の可能性）");
      if (p.redacted) alert.push((p.chiban || p.kaoku || "") + "：黒塗りのため所有者・持分を読み取れない可能性があります");
    });
    if (rr.length) {
      h += '<div class="tablewrap"><table class="left"><thead><tr><th>区分</th><th>対象</th><th>所有者・持分／当事者</th><th>所有権以外の権利・契約の種類</th><th>注意</th></tr></thead><tbody>' +
        rr.map(function (x) { return "<tr><td>" + esc(x.kind) + "</td><td>" + esc(x.id || "—") + "</td><td>" + esc(x.owners) + (x.history ? '<span class="s">' + esc(x.history) + "</span>" : "") + "</td><td>" + esc(x.liens) + (x.cleared ? '<span class="s">抹消済み：' + esc(x.cleared) + "</span>" : "") + "</td><td>" + x.flags.map(function (f) { return '<span class="flag' + (/差押|仮登記/.test(f) ? " red" : "") + '">' + esc(f) + "</span>"; }).join("") + "</td></tr>"; }).join("") + "</tbody></table></div>";
    }
    if (leases.length) {
      var today = new Date().toISOString().slice(0, 10);
      h += '<h3>賃貸借・借地の契約内容</h3><div class="tablewrap"><table class="left"><thead><tr><th>資料</th><th>種類</th><th>賃料・地代</th><th>敷金・保証金／礼金・権利金</th><th>期間</th><th>残存期間</th><th>更新料</th></tr></thead><tbody>' +
        leases.map(function (d) { var f = d.fields || {}, left = SC.leaseLeft(f, today);
          return "<tr><td>" + esc(d.name) + (f.room ? '<span class="s">' + esc(f.room) + "</span>" : "") + "</td><td>" + esc(f.kind || "—") + (f.purpose ? '<span class="s">目的：' + esc(f.purpose) + "</span>" : "") + "</td><td>" + (f.rent ? (f.rentPer || "月額") + " " + yenTxt(f.rent) : "—") + (f.kyoeki ? '<span class="s">共益費・管理費 ' + yenTxt(f.kyoeki) + "</span>" : "") + "</td><td>" + (f.deposit ? yenTxt(f.deposit) : "—") + " ／ " + (f.reikin ? yenTxt(f.reikin) : "—") + "</td><td>" + (f.start || f.end ? esc(f.start || "?") + "〜" + esc(f.end || "?") : "—") + (f.years ? '<span class="s">' + f.years + "年</span>" : "") + "</td><td>" + (left == null ? "—" : left < 0 ? '<span style="color:var(--caution)">期間満了（' + (-left) + "年経過）</span>" + '<span class="s">' + (f.isTeiki ? "定期のため更新なし（再契約の有無を確認）" : "法定更新・合意更新の状況を確認") + "</span>" : left + "年") + "</td><td>" + (f.renewFee ? yenTxt(f.renewFee) : "—") + "</td></tr>"; }).join("") + "</tbody></table></div>";
      if (leases.some(function (d) { return d.fields && d.fields.isLand; })) h += '<p class="small"><span class="flag">借地</span>借地契約を含みます。底地・借地権の評価では、借地権割合（路線価図）・地代・契約期間・更新料／承諾料・旧法／新法の別を確認してください。</p>';
    }
    if (m.monthlyRent || m.annualRent) h += '<p class="small">レントロール：' + (m.monthlyRent ? "月額賃料合計 " + esc(m.monthlyRent[0].value) + "万円　" : "") + (m.annualRent ? "年間賃料 " + esc(m.annualRent[0].value) + "万円" : "") + "</p>";
    if (alert.length) h += alert.map(function (a) { return '<p class="note caution">' + esc(a) + "</p>"; }).join("");
    h += '<p class="muted small">所有者名等の個人情報はこの端末の画面にのみ表示。登記は下線（抹消事項）を除いた現在の内容です。</p>';
    $("rights").innerHTML = h;
  }

  function currentShape() {
    var reg = T.summary(parcels()).hon || null;
    if (ST.coords && ST.coords.trim()) { var rows = SC.surveyRows(ST.coords); if (rows.length < 3) rows = K.parseSurveyText(ST.coords); var s = SC.shapeFromRows(rows, reg); if (s) { s.from = "入力した座標"; return s; } }
    var d = ST.docs.filter(function (x) { return x.type === "sokuryo" && x.fields && x.fields.coords && x.fields.coords.length >= 3; })[0];
    if (!d) return null;
    var sh = SC.shapeFromRows(d.fields.coords, reg); if (sh) sh.from = d.name;
    return sh;
  }
  function shapeSvg(s) {
    var pts = s.pts, xs = pts.map(function (p) { return p[0]; }), ys = pts.map(function (p) { return p[1]; });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs), minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    var W = 320, H = 320, pad = 34, sc = Math.min((W - pad * 2) / Math.max(maxX - minX, 1e-6), (H - pad * 2) / Math.max(maxY - minY, 1e-6));
    var P = function (p) { return [pad + (p[0] - minX) * sc + ((W - pad * 2) - (maxX - minX) * sc) / 2, H - pad - (p[1] - minY) * sc - ((H - pad * 2) - (maxY - minY) * sc) / 2]; };
    var q = pts.map(P), g = '<polygon points="' + q.map(function (p) { return p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" ") + '" fill="#fbf1ee" stroke="#b5452b" stroke-width="2"/>';
    q.forEach(function (p, i) {
      var r2 = q[(i + 1) % q.length], mx = (p[0] + r2[0]) / 2, my = (p[1] + r2[1]) / 2;
      g += '<text x="' + mx.toFixed(1) + '" y="' + my.toFixed(1) + '" font-size="10.5" text-anchor="middle" fill="#2a4570" paint-order="stroke" stroke="#fff" stroke-width="3">' + s.edges[i].len.toFixed(2) + "</text>";
      g += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="2.5" fill="#b5452b"/><text x="' + (p[0] + 4).toFixed(1) + '" y="' + (p[1] - 4).toFixed(1) + '" font-size="9.5" fill="#4f4d48">' + esc(s.rows[i].name) + "</text>";
    });
    g += '<text x="' + (W - 12) + '" y="18" font-size="11" text-anchor="end" fill="#4f4d48">↑北</text>';
    return '<svg class="shape-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="地積測量図の座標から描いた土地の形">' + g + "</svg>";
  }
  function renderShape() {
    var s = currentShape(), kouzu = ST.docs.filter(function (d) { return d.type === "kouzu"; }), sok = ST.docs.filter(function (d) { return d.type === "sokuryo"; }), h = "";
    if (!s && !kouzu.length && !sok.length) { $("shape").innerHTML = '<div class="empty">地積測量図・公図の読み込みまたは座標の入力後に表示します。</div>'; return; }
    if (s && s.ok) {
      h += '<div class="shape-wrap"><div>' + shapeSvg(s) + '<p class="muted small" style="margin:4px 0 0">座標の出典：' + esc(s.from) + "（辺の数字は辺長m）</p></div><div>" +
        '<div class="figures"><div class="figure main"><div class="k">面積（座標計算）</div><div class="v">' + n2(s.area) + '<small>㎡</small></div><div class="s">' + n2(s.tsubo) + "坪" + (s.registered ? "・登記 " + n2(s.registered) + "㎡との差 " + (s.diff >= 0 ? "+" : "") + n2(s.diff) + "㎡" : "") + "</div></div>" +
        '<div class="figure"><div class="k">形状</div><div class="v" style="font-size:18px">' + esc(s.shape) + '</div><div class="s">' + s.n + "角形・かげ地割合 " + s.kagePct + "%</div></div></div>" +
        '<div class="tablewrap"><table class="left"><tbody>' +
        "<tr><th>想定整形地</th><td>" + n2(s.soteiW) + "m × " + n2(s.soteiD) + "m<span class=\"s\">最長辺の向きの外接長方形（前面道路は未設定）</span></td></tr>" +
        "<tr><th>内角</th><td>最小 " + s.minAngle + "°／最大 " + s.maxAngle + "°" + (s.minAngle < 60 ? '<span class="s">鋭角部分があり、建物配置に制約あり</span>' : "") + "</td></tr>" +
        "<tr><th>辺長</th><td>" + s.edges.map(function (e) { return esc(e.from) + "–" + esc(e.to) + " " + e.len.toFixed(2) + "m"; }).join("、") + "</td></tr>" +
        "</tbody></table></div>" + s.warnings.map(function (w) { return '<p class="note caution">' + esc(w) + "</p>"; }).join("") +
        '<p class="small"><a href="../シミュレーター/kenchiku.html?' + K.toQuery({ pts: s.pts, roads: [] }) + '">建築・ボリュームで道路を設定し、間口・奥行・建築可能範囲を確認</a></p></div></div>';
    } else if (s && !s.ok) h += '<p class="note caution">座標から形状を作成できません：' + esc((s.errors || []).join("、")) + "</p>";
    else if (sok.length) h += '<p class="note caution">地積測量図から座標求積表を読み取れません。下欄に座標を入力してください。</p>';
    if (kouzu.length) {
      var ps = parcels().filter(function (p) { return p.kind === "land"; });
      h += "<h3>公図</h3>";
      kouzu.forEach(function (d) {
        var L = (d.fields && d.fields.labels) || [];
        h += '<p class="small"><b>' + esc(d.name) + "</b>：地番候補 " + (L.length ? esc(L.slice(0, 40).join("、")) + (L.length > 40 ? " ほか" : "") : "なし（図面の文字不足）") + "</p>";
        if (PREVIEW[d.id]) h += '<img src="' + PREVIEW[d.id] + '" alt="' + esc(d.name) + '" style="max-width:100%;max-height:420px;border:1px solid var(--rule)">';
      });
      if (ps.length) h += '<p class="small">登記の地番との照合：' + ps.map(function (p) { return esc(p.chiban || "?") + "（" + (p.onMap === true ? "公図にあり" : p.onMap === false ? "公図で読み取れず" : "—") + "）"; }).join("、") + "。隣接地・道路との位置関係は公図の画像で確認。</p>";
    }
    $("shape").innerHTML = h;
  }
  $("coordsIn").value = ST.coords || "";
  $("coordsBtn").addEventListener("click", function () { ST.coords = $("coordsIn").value; save(); renderAll(); $("s7").scrollIntoView({ block: "start" }); });
  $("coordsClear").addEventListener("click", function () { $("coordsIn").value = ""; ST.coords = ""; save(); renderAll(); });

  // ---------------------------------------------------------------- Googleドライブ（物件ノートと同じ部品・同じキー）
  var D = window.BukkenDrive, DRIVE_KEY = "fudosanDriveKey", driveStop = false;
  function savedKey() { try { return localStorage.getItem(DRIVE_KEY) || ""; } catch (e) { return ""; } }
  // ログイン中（account.js）は、本人の Google アカウントの許可でドライブを読む（APIキーは要らない）
  function acct() { var A = window.SateiAccount; return A && A.user ? A : null; }
  function showKey() {
    var has = !!savedKey(), ac = !!acct();
    $("driveKeyInput").hidden = has || ac; $("driveKeySaved").hidden = !has || ac;
    if ($("driveAcc")) $("driveAcc").hidden = !ac;
    if ($("driveBox")) driveBoxShow();
  }
  window.sxAccChanged = function () { showKey(); };
  function driveNote(t) { var li = document.createElement("li"); li.textContent = t; $("driveResult").appendChild(li); }
  $("driveSite").textContent = location.host + "/*";
  showKey();
  $("driveKeyDel").addEventListener("click", function () { try { localStorage.removeItem(DRIVE_KEY); } catch (e) {} showKey(); $("driveStatus").textContent = "APIキーを削除しました。"; });
  $("driveAccBtn").addEventListener("click", async function () {
    var b = this; b.disabled = true;
    try { await window.SateiAccount.askDrive(); showKey(); $("driveBtn").click(); }
    catch (e) { if (!/popup-closed|cancelled-popup/.test(String(e && e.code))) $("driveStatus").textContent = "許可を取れませんでした：" + (e && (e.code || e.message) || e); }
    finally { b.disabled = false; }
  });
  $("driveStop").addEventListener("click", function () { driveStop = true; this.disabled = true; $("driveStatus").textContent = "読み込み中の資料の完了後に中止します。"; });
  $("driveBtn").addEventListener("click", async function () {
    var btn = this, st = $("driveStatus"), typed = $("driveKey").value.trim(), key = typed || savedKey(), ac = acct();
    if (ac && !typed) {
      var tk = ac.driveToken();
      if (tk) key = "Bearer " + tk;
      else if (!key) { st.textContent = "ドライブの読み取りの許可が切れています。「Googleで許可して読み込む」を押してください。"; driveNeedKey = true; driveBoxShow(); $("fileStatusTop").textContent = "ドライブ：Googleの許可が必要です（下の「Googleで許可して読み込む」）"; return; }
    }
    $("driveResult").textContent = "";
    var parsed = D.parseLinks($("driveLinks").value); driveLast = $("driveLinks").value + "|" + (typed ? 1 : 0);
    if (!parsed.links.length) { st.textContent = "Googleドライブのリンクが見つかりません。"; return; }
    if (!key) { st.textContent = "Google APIキーを入力してください。"; return; }
    btn.disabled = true; driveStop = false; $("driveStop").hidden = false; $("driveStop").disabled = false; driveBoxShow();
    try {
      st.textContent = "リンク先を確認中…";
      var got = await D.collect(parsed.links, key), have = {}, added = 0, bad = [];
      got.errors.forEach(function (e) { driveNote("開けなかったリンク：" + e.message); });
      if (typed && (got.errors.length < parsed.links.length || got.errors.some(function (e) { return e.status === 404; }))) { try { localStorage.setItem(DRIVE_KEY, typed); } catch (e) {} $("driveKey").value = ""; driveNeedKey = false; showKey(); }
      ST.docs.forEach(function (d) { if (d.driveId) have[d.driveId] = 1; });
      for (var i = 0; i < got.files.length && !driveStop; i++) {
        var f = got.files[i]; if (have[f.id]) continue;
        var head = "（" + (i + 1) + "／" + got.files.length + "）";
        try {
          st.textContent = head + f.name + "：取得中";
          var file = await D.download(f, key), res = await R.read(file, function (m) { st.textContent = head + m; });
          addDoc(f.name, res, { driveId: f.id }); have[f.id] = 1; added++;
        } catch (e) { bad.push(f.path + "（" + (e && e.message || e) + "）"); }
      }
      got.skipped.forEach(function (x) { driveNote("読込対象外の資料：" + x.name + "（" + x.why + "）"); });
      bad.forEach(function (x) { driveNote("読み込めなかった資料：" + x); });
      if (got.cut) driveNote("件数が多いため、最初の" + D.MAX_FILES + "件のみ読み込みました（残り" + got.cut + "件）");
      // 全部のリンクが開けなかったときは、その理由を上の段にも出す（「新しく読み込んだ資料はありません」だけだと、何が悪いか分からない）
      st.textContent = added ? added + "件を読み込みました。" : got.errors.length && !got.files.length ? "読み込めませんでした：" + got.errors[0].message : "新規の資料はありません。";
      // リンクから読んだときは、資料の所在で地点まで自動で調べる（2026-12-12 SHUさん「リンクから住所など自動取得できるべき」）
      if (added && !ST.pt) {
        var hit = docAddress();
        if (hit) { $("q").value = hit; search(hit); st.textContent = added + "件を読み込み、資料の所在「" + hit + "」で調べました。住居表示と異なる場合は所在地を修正して「調査する」を押してください。"; }
        else st.textContent = added + "件を読み込みました。資料から所在を読み取れなかったため、所在地を入力してください。";
      }
    } catch (e) { st.textContent = "読み込めませんでした：" + (e && e.message || e); }
    finally { btn.disabled = false; $("driveStop").hidden = true; driveBoxShow(); }
  });
  // 箱を出すのは、キーを入れてもらうとき・読み込み中・読めなかった資料があるとき・「ドライブのリンク」を押したときだけ
  var driveNeedKey = false, driveOpen = false;
  function driveBoxShow() { var b = $("driveBox"); if (b) b.hidden = !((driveNeedKey || driveOpen) || $("driveResult").children.length || !$("driveStop").hidden); }
  window.sxDriveOpen = function () { driveOpen = true; if (!savedKey()) driveNeedKey = true; driveBoxShow(); };
  // 上の欄にリンクが入ったとき。前の物件の所在地・資料が残っていれば、消してから読み込む（新しいリンク＝新しい物件。同じ物件の資料が複数のリンクにあるときは、まとめて貼る）（2026-12-12 SHUさん「前の住所検索が残ってるのはおかしい」）
  // 短縮リンク（bit.ly・share.google など）は、先に中継で行き先（drive.google.com のアドレス）に直してから読む（2026-12-12 SHUさん「短縮リンクでも対応できるように」）
  function linkFlow(text) {
    var parsed = D.parseLinks(text);
    if (parsed.otherUrls && parsed.otherUrls.length && D.resolveShort) {
      msg("短縮リンクの行き先を確認しています…");
      $("fileStatusTop").textContent = "ドライブ：短縮リンクの行き先を確認しています…";
      D.resolveShort(parsed.otherUrls).then(function (r) {
        var full = r.urls.concat(text.match(/https?:\/\/[^\s<>"'（）「」、。]+/g) || []).join("\n");
        if (!D.parseLinks(full).links.length) {
          var why = r.errors.length ? r.errors[0].message : "Googleドライブのリンクが見つかりません";
          msg("リンクを開けませんでした：" + why + "。Googleドライブの共有リンク（短縮リンク可）を貼り付けてください。", true);
          $("fileStatusTop").textContent = "ドライブ：リンクを開けませんでした（" + why + "）";
          return;
        }
        linkGo(full);
      });
      return;
    }
    if (!parsed.links.length) { msg("Googleドライブのリンクが見つかりません。", true); return; }
    linkGo(text);
  }
  function linkGo(text) {
    if (ST.pt || ST.q || ST.docs.length) {
      try { sessionStorage.setItem("sateiPendingLink", text); } catch (e) { startDrive(text); return; }
      ST = { pid: "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), link: text, q: "", pt: null, km: ST.km || "1", docs: [], coords: "" }; PREVIEW = {}; save(); try { localStorage.removeItem(PHOTO_KEY); } catch (e) {}
      location.replace(location.pathname);   // 地図・表を前の物件の分から作りなおす
      return;
    }
    startDrive(text);
  }
  function startDrive(text) {
    if (!ST.link) { ST.link = text; save(); }
    $("q").value = ""; msg("Googleドライブのリンクから資料を読み込みます。");
    $("driveLinks").value = text; driveLast = "";
    if (!$("driveKey").value.trim() && !savedKey() && !acct()) { $("driveKeyInput").hidden = false; $("driveKeySaved").hidden = true; driveNeedKey = true; driveBoxShow(); $("fileStatusTop").textContent = "ドライブ：APIキーが未保存です。下の欄にキーを貼り付けると読み込みを開始します。"; try { $("driveKey").focus({ preventScroll: true }); } catch (e) {} return; }
    $("driveBtn").click(); driveBoxShow();
  }

  // ---------------------------------------------------------------- 保存した物件の一覧
  function propsDate(t) { var d = new Date(t); return (d.getMonth() + 1) + "/" + d.getDate() + " " + d.getHours() + ":" + ("0" + d.getMinutes()).slice(-2); }
  window.sxPropsRefresh = function () { propsCount(); };
  function propsCount() {
    if (!window.SateiProps) return;
    window.SateiProps.list().then(function (a) { var n = $("propsN"); if (n) n.textContent = a.length ? String(a.length) : ""; if (!$("propsPanel").hidden) propsRender(a); });
  }
  function propsRender(a) {
    var ol = $("propsList");
    if (!a.length) { ol.innerHTML = '<li class="sx-props-empty">保存した物件はまだありません。所在地を調べるか、資料・ドライブのリンクを入れると自動で保存されます。</li>'; return; }
    ol.innerHTML = a.map(function (r) {
      var cur = r.id === ST.pid;
      return '<li class="sx-props-item' + (cur ? ' cur' : '') + '"><button type="button" class="sx-props-open" data-pid="' + esc(r.id) + '">' +
        '<span class="t">' + esc(r.title || (r.link ? "ドライブのリンク（所在地の読み取り前）" : "所在地なし")) + '</span>' +
        '<span class="m">' + esc(propsDate(r.savedAt)) + '・資料' + (r.docsN || 0) + '件' + (r.link ? '・ドライブ' : '') + (cur ? '・表示中' : '') + '</span></button>' +
        (cur ? '' : '<button type="button" class="sx-props-del" data-del="' + esc(r.id) + '" aria-label="この物件を一覧から削除">削除</button>') + '</li>';
    }).join("");
  }
  function propsToggle(open) {
    var p = $("propsPanel"); p.hidden = !open; $("propsBtn").setAttribute("aria-expanded", open ? "true" : "false");
    if (open) window.SateiProps.list().then(propsRender);
  }
  function propsFresh(rec, nextQ) {   // 別の物件を開く／新しい物件：今の物件は一覧に残したまま、画面を作りなおす（nextQ＝作りなおしたあとに調べる所在地）
    save();
    if (nextQ) { try { sessionStorage.setItem("sateiPendingQ", nextQ); } catch (e) {} }
    msg("今の物件を「保存した物件」に保存して、新しい物件の画面に切り替えます…");
    setTimeout(function () {
      try {
        if (rec) { localStorage.setItem(KEY, JSON.stringify(rec.st)); if (rec.photo) localStorage.setItem(PHOTO_KEY, rec.photo); else localStorage.removeItem(PHOTO_KEY); }
        else { localStorage.setItem(KEY, JSON.stringify({ km: ST.km || "1" })); localStorage.removeItem(PHOTO_KEY); }
      } catch (e) {}
      location.replace(location.pathname);
    }, 700);
  }
  if (window.SateiProps) {
    $("propsBtn").addEventListener("click", function () { propsToggle($("propsPanel").hidden); });
    $("propsClose").addEventListener("click", function () { propsToggle(false); });
    $("propsNew").addEventListener("click", function () { propsFresh(null); });
    $("newTop").addEventListener("click", function () { propsFresh(null); });
    $("propsList").addEventListener("click", function (e) {
      var o = e.target.closest("[data-pid]"), d = e.target.closest("[data-del]");
      if (d) { if (confirm("この物件を一覧から削除しますか？（この端末の記録が消えます）")) window.SateiProps.del(d.getAttribute("data-del")).then(propsCount); return; }
      if (!o) return;
      var id = o.getAttribute("data-pid");
      if (id === ST.pid) { propsToggle(false); return; }
      window.SateiProps.get(id).then(function (rec) { if (rec && rec.st) propsFresh(rec); });
    });
    propsCount();
    if (ST.pt || ST.docs.length || ST.link) save();   // いま開いている物件も一覧に入れる
  } else { $("propsBtn").hidden = true; $("newTop").addEventListener("click", function () { $("resetAll").click(); }); }

  // 貼り付けたら、そのまま読み込みを始める（2026-12-11 SHUさん「ドライブ貼り付けても反応ありません」。
  // 前は下の「リンクから読み込む」を押すまで何も起きなかった）。キーが無いときは、キーの欄へ案内する。
  var driveLast = "", driveTimer = 0;
  function driveAuto() {
    clearTimeout(driveTimer);
    driveTimer = setTimeout(function () {
      var txt = $("driveLinks").value, st = $("driveStatus");
      if (!D.parseLinks(txt).links.length || $("driveBtn").disabled) return;
      if (!$("driveKey").value.trim() && !savedKey() && !acct()) {
        st.textContent = "APIキーが未保存です。下の欄にキーを貼り付けると読み込みを開始します。";
        $("driveKeyInput").hidden = false; driveNeedKey = true; driveBoxShow(); try { $("driveKey").focus({ preventScroll: true }); } catch (e) {}
        return;
      }
      var sig = txt + "|" + ($("driveKey").value.trim() ? 1 : 0);
      if (sig === driveLast) return; driveLast = sig;
      $("driveBtn").click();
    }, 250);
  }
  $("driveLinks").addEventListener("paste", driveAuto);
  $("driveLinks").addEventListener("input", driveAuto);
  $("driveKey").addEventListener("paste", driveAuto);
  $("driveKey").addEventListener("input", function () { if (this.value.trim().length >= 30) driveAuto(); });

  (function () { var t = null; try { t = sessionStorage.getItem("sateiPendingLink"); sessionStorage.removeItem("sateiPendingLink"); } catch (e) {} if (t) setTimeout(function () { startDrive(t); }, 300); })();

  // ---------------------------------------------------------------- 消去・はじめ
  // 左の目次：いま見ている項目に印（画面だけ）
  (function () {
    var links = [].slice.call(document.querySelectorAll(".rail a[href^='#s']")); if (!links.length) return;
    var heads = links.map(function (a) { return document.getElementById(a.getAttribute("href").slice(1)); }).filter(Boolean), tick = 0;
    // タブ分け（2026-12-26）：目次で見えている章（今のタブ）だけで決める。足された章（費用など）も拾う
    function spy() { tick = 0; links = [].slice.call(document.querySelectorAll(".rail a[href^='#s']")).filter(function (a) { return a.offsetParent !== null; });
      var hs = links.map(function (a) { return document.getElementById(a.getAttribute("href").slice(1)); }).filter(Boolean); if (!hs.length) return;
      var cur = hs[0].id; hs.forEach(function (h) { if (h.getBoundingClientRect().top < 170) cur = h.id; }); [].forEach.call(document.querySelectorAll(".rail a"), function (a) { a.classList.toggle("on", a.getAttribute("href") === "#" + cur); }); }
    window.addEventListener("scroll", function () { if (!tick) tick = requestAnimationFrame(spy); }, { passive: true }); spy();
  })();
  $("resetAll").addEventListener("click", function () {
    if (!confirm("所在地と読み込んだ資料の読み取り結果をすべて消去します。よろしいですか？")) return;
    ST = { q: "", pt: null, km: "1", docs: [], coords: "" }; PREVIEW = {}; save(); try { localStorage.removeItem(PHOTO_KEY); } catch (e) {} location.reload();
  });
  // 保存してあった資料は、読み取りの規則を直したときに新しい規則で読み直す（文は保存してある）
  ST.docs.forEach(function (d) { try { analyzeDoc(d, d.forced || null); } catch (e) {} });
  segOn();
  msg("所在地を入力してください。");
  var qp = new URLSearchParams(location.search).get("q");
  if (!qp) { try { qp = sessionStorage.getItem("sateiPendingQ"); sessionStorage.removeItem("sateiPendingQ"); } catch (e) {} }
  newTopShow();
  if (qp) { $("q").value = qp; search(qp); }
  else if (ST.pt) { $("q").value = ST.q || ""; msg("前回の査定地点：" + ST.pt.label); drawPin(); fitRing(); run(); }
  renderDocs();
})();
