/* 査定β版の計算部分（画面と切りはなし、node でも試せるようにしたもの）。
   ブラウザでは window.SateiCore、node では require("./satei_core.js")。
   1) 周辺相場：相場マップの取引データを、検索地点からの半径で集計し、通常（市街化区域等）と市街化調整区域に分ける
   2) 連たんの目安：国土地理院「基盤地図情報（建築物の外周線）」のタイルから、建築物の数を数える
   3) 賃貸借契約書・借地契約書の読み取り（決まった言い回しを探す規則。AI は使わない）
   4) 地積測量図の座標から土地の形を出す（共通/katachi.js を使う）
   5) 面積・権利関係のまとめ
   数字はすべて目安。最後は資料の原本・役所・専門家で確認する前提。 */
(function (root) {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports && typeof require === "function";
  var C = isNode ? require(require("path").join(__dirname, "../相場マップ試作/web/souba_calc.js")) : root.SOUBA_CALC;
  var K = isNode ? require(require("path").join(__dirname, "../共通/katachi.js")) : root.Katachi;
  var TSUBO = 3.30578;

  function nfkc(s) { return String(s == null ? "" : s).normalize("NFKC"); }
  function r2(x) { return Math.round(x * 100) / 100; }

  // ================================================================ 1) 周辺相場
  // 種類ごとの表示（相場マップと同じ種類名）
  var SOUBA_TYPES = [
    { type: "宅地(土地)", label: "土地", unit: "tsubo" },
    { type: "宅地(土地と建物)", label: "戸建（土地と建物）", unit: "total" },
    { type: "中古マンション等", label: "中古マンション", unit: "tsubo" },
    { type: "宅地(土地と建物・戸建以外)", label: "収益・店舗等（土地と建物）", unit: "total" }
  ];
  // 町の代表点と形。相場マップの index.html と同じ作り方（町の形の重心）
  function townGeo(city) {
    var rings = {}, center = {};
    (city.geo || []).forEach(function (g) {
      var key = city.towns[g[0]].key;
      g[2].forEach(function (poly) { (rings[key] = rings[key] || []).push(C.decodeRing(poly[0])); });
    });
    Object.keys(rings).forEach(function (k) { center[k] = C.centroid(rings[k]); });
    return { rings: rings, center: center };
  }
  // 円に入る町：代表点が円の中にある町と、検索地点を含む町（相場マップの半径と同じ数え方）
  function townsInCircle(cities, pt, km) {
    var inside = {}, here = null;
    cities.forEach(function (c) {
      var g = townGeo(c);
      c.towns.forEach(function (t) {
        var p = g.center[t.key]; if (!p) return;
        var d = C.distKm(pt, p), hit = (g.rings[t.key] || []).some(function (r) { return C.inRing(pt, r); });
        if (hit) { here = t.key; inside[t.key] = Math.min(d, km); }
        else if (d <= km) inside[t.key] = d;
      });
    });
    return { inside: inside, here: here };
  }
  // cities：decodeCity 済みの市区町村、pt：[緯度, 経度]、km：半径、years："2021-2026"
  // 戻り値：種類ごとに { all, normal, chosei }（それぞれ stats）と、町の数
  function soubaAround(cities, pt, km, years) {
    var tc = townsInCircle(cities, pt, km), rows = [];
    cities.forEach(function (c) { c.rows.forEach(function (r) { if (tc.inside[r.k] != null) rows.push(r); }); });
    var out = { towns: Object.keys(tc.inside).length, here: tc.here, km: km, byType: {}, rows: rows };
    SOUBA_TYPES.forEach(function (T) {
      var S = { type: T.type, src: "all", year: years, station: "", walk: "", area: "", plan: "", struct: "", age: "", shape: "", road: "", width: "", front: "", cp: "", jijo: "", house: "" };
      var hit = rows.filter(function (r) { return C.pass(r, S); });
      var val = function (list) { return C.stats(list.map(function (r) { return C.mainVal(r, T.type); })); };
      var nor = hit.filter(function (r) { return r.cp !== "調整区域"; }), cho = hit.filter(function (r) { return r.cp === "調整区域"; });
      out.byType[T.type] = { label: T.label, unit: T.unit, all: val(hit), normal: val(nor), chosei: val(cho) };
    });
    return out;
  }
  // 単価（円/㎡）を「万円/坪」に、総額（円）を「万円」に
  function fmtSouba(v, unit) {
    if (v == null) return "—";
    if (unit === "total") { var m = v / 1e4; return m >= 10000 ? (m / 10000).toFixed(2) + "億円" : Math.round(m).toLocaleString("ja-JP") + "万円"; }
    var t = v * TSUBO / 1e4; return t.toFixed(t < 10 ? 1 : 0) + "万円/坪";
  }

  // ================================================================ 2) 連たんの目安（建築物の数）
  // 地理院タイルの番号（ズーム z）
  function tileXY(lat, lng, z) {
    var n = Math.pow(2, z), x = Math.floor((lng + 180) / 360 * n), rad = lat * Math.PI / 180;
    var y = Math.floor((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n);
    return { x: x, y: y };
  }
  function tileBounds(x, y, z) {
    var n = Math.pow(2, z), lng0 = x / n * 360 - 180, lng1 = (x + 1) / n * 360 - 180;
    var lat = function (yy) { var t = Math.PI - 2 * Math.PI * yy / n; return 180 / Math.PI * Math.atan(0.5 * (Math.exp(t) - Math.exp(-t))); };
    return { w: lng0, e: lng1, n: lat(y), s: lat(y + 1) };
  }
  // 地点から m メートルの四角に入るタイルの一覧（基盤地図情報のタイルはズーム18だけ）
  function tilesAround(lat, lng, m, z) {
    z = z || 18;
    var dLat = m / 111320, dLng = m / (111320 * Math.cos(lat * Math.PI / 180));
    var a = tileXY(lat + dLat, lng - dLng, z), b = tileXY(lat - dLat, lng + dLng, z), out = [];
    for (var x = a.x; x <= b.x; x++) for (var y = a.y; y <= b.y; y++) out.push({ z: z, x: x, y: y });
    return out;
  }
  // 緯度経度 → 地点からの平面の座標（m）。数百mの範囲なら誤差は小さい
  function projector(lat0, lng0) {
    var ky = 111320, kx = 111320 * Math.cos(lat0 * Math.PI / 180);
    return function (lat, lng) { return [(lng - lng0) * kx, (lat - lat0) * ky]; };
  }
  // GeoJSON（タイルの中身）の配列 → 建築物の一覧。fid で重なりを除く。建築物の外周線（BldL）だけ使う
  var BLD_MAIN = /普通建物|堅ろう建物/;
  // タイルの境目で切られた建物は、同じ fid の線が複数のタイルに分かれて入っているので、fid ごとに点をまとめて1棟とする
  function buildingsFrom(geojsons, lat0, lng0) {
    var P = projector(lat0, lng0), byId = {}, order = [];
    (geojsons || []).forEach(function (gj) {
      ((gj && gj.features) || []).forEach(function (f) {
        var p = f.properties || {}; if (p.class !== "BldL" || !f.geometry) return;
        var lines = f.geometry.type === "MultiLineString" ? f.geometry.coordinates : f.geometry.type === "LineString" ? [f.geometry.coordinates] : [];
        var id = p.fid || JSON.stringify(lines).slice(0, 80);
        var b = byId[id]; if (!b) { b = byId[id] = { id: id, pts: [], type: p.type || "", parts: 0, date: p.lfSpanFr || p.devDate || "" }; order.push(id); }
        b.parts++;
        lines.forEach(function (l) { l.forEach(function (c) { b.pts.push(P(c[1], c[0])); }); });
      });
    });
    return order.map(function (id) {
      var b = byId[id], pts = b.pts; if (!pts.length) return null;
      var cx = 0, cy = 0; pts.forEach(function (q) { cx += q[0]; cy += q[1]; }); cx /= pts.length; cy /= pts.length;
      var rad = 0; pts.forEach(function (q) { rad = Math.max(rad, Math.hypot(q[0] - cx, q[1] - cy)); });
      var h = hull(pts);
      return { id: id, pts: pts, hull: h, area: Math.round(polyArea(h) * 10) / 10, c: [cx, cy], r: rad, d: Math.hypot(cx, cy), type: b.type, main: BLD_MAIN.test(b.type), parts: b.parts, date: b.date };
    }).filter(Boolean);
  }
  // 点の集まりを囲む凸多角形（建物の外形の目安。長方形や L 字の家なら面積はほぼ建築面積）
  function hull(pts) {
    var p = pts.map(function (q) { return [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100]; })
      .sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    if (p.length < 3) return p;
    var cr = function (o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }, lo = [], up = [];
    p.forEach(function (q) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); });
    for (var i = p.length - 1; i >= 0; i--) { var q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  function polyArea(h) { var a = 0; for (var i = 0; i < h.length; i++) { var j = (i + 1) % h.length; a += h[i][0] * h[j][1] - h[j][0] * h[i][1]; } return Math.abs(a) / 2; }
  // 2つの建物の外周の点どうしのいちばん近い距離（m）
  function gap(a, b) {
    var best = Infinity;
    for (var i = 0; i < a.pts.length; i++) for (var j = 0; j < b.pts.length; j++) {
      var d = Math.hypot(a.pts[i][0] - b.pts[j][0], a.pts[i][1] - b.pts[j][1]); if (d < best) best = d;
    }
    return best;
  }
  // 連たんの目安：
  //  within：検索地点から半径 radius m の円に代表点が入る建築物の数（主な建物＝普通建物・堅ろう建物と、無壁舎を分けて数える）
  //  chain：検索地点から gapM m 以内の建物を起点に、建物どうしの間が gapM m 以内でつながる建物を数える（cap に達したら止める）
  //  建物の間の距離で数えるので、敷地どうしの距離（敷地は建物より広い）で数える基準より少なめに出る
  function rentanCount(blds, opt) {
    opt = opt || {};
    var radius = opt.radius || 100, gapM = opt.gap || 50, cap = opt.cap || 80, onlyMain = opt.onlyMain !== false;
    var list = blds.filter(function (b) { return !onlyMain || b.main; });
    var within = list.filter(function (b) { return b.d <= radius; }).length;
    var withinAll = blds.filter(function (b) { return b.d <= radius; }).length;
    // 連なり
    var origin = { pts: [[0, 0]], c: [0, 0], r: 0 }, inChain = {}, queue = [], n = 0, reached = false, maxD = 0;
    list.forEach(function (b, i) { if (gap(origin, b) <= gapM) { inChain[i] = 1; queue.push(i); n++; } });
    while (queue.length && n < cap) {
      var i = queue.shift(), a = list[i];
      maxD = Math.max(maxD, a.d);
      for (var j = 0; j < list.length && n < cap; j++) {
        if (inChain[j]) continue;
        var b = list[j];
        if (Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) - a.r - b.r > gapM) continue;
        if (gap(a, b) <= gapM) { inChain[j] = 1; queue.push(j); n++; }
      }
    }
    if (n >= cap) reached = true;
    var ds = blds.filter(function (b) { return b.d <= radius * 3 && b.date; }).map(function (b) { return b.date; }).sort();
    return { dateFrom: ds[0] || "", dateTo: ds[ds.length - 1] || "", radius: radius, gap: gapM, within: within, withinAll: withinAll, chain: n, chainCapped: reached, total: list.length, maxD: Math.round(maxD) };
  }

  // ================================================================ 3) 賃貸借契約書・借地契約書
  var ERA = { "昭和": 1925, "平成": 1988, "令和": 2018, "大正": 1911 };
  function dateOf(s) {
    s = nfkc(s);
    var m = s.match(/(昭和|平成|令和|大正)\s*(元|\d+)\s*年\s*(\d+)\s*月\s*(\d+)\s*日/);
    if (m) return (ERA[m[1]] + (m[2] === "元" ? 1 : +m[2])) + "-" + ("0" + m[3]).slice(-2) + "-" + ("0" + m[4]).slice(-2);
    m = s.match(/((?:19|20)\d\d)\s*[年\/.\-]\s*(\d{1,2})\s*[月\/.\-]\s*(\d{1,2})/);
    return m ? m[1] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[3]).slice(-2) : null;
  }
  var DATE_RE = "((?:昭和|平成|令和|大正)\\s*(?:元|\\d+)\\s*年\\s*\\d+\\s*月\\s*\\d+\\s*日|(?:19|20)\\d\\d\\s*[年/.\\-]\\s*\\d{1,2}\\s*[月/.\\-]\\s*\\d{1,2}\\s*日?)";
  function yen(s) {
    s = nfkc(s).replace(/[,，\s]/g, "").replace(/^金/, "");
    var m = s.match(/^(?:(\d+(?:\.\d+)?)億)?(?:(\d+(?:\.\d+)?)万)?(\d+)?円?/);
    if (!m || (!m[1] && !m[2] && !m[3])) return null;
    return Math.round((+(m[1] || 0)) * 1e8 + (+(m[2] || 0)) * 1e4 + (+(m[3] || 0)));
  }
  function money(t, labelRe) {
    // 見出しのあと20字以内の金額（「新賃料の1か月分 金85,000円」のように途中に数字があっても、円で終わる金額を取る）
    var re = new RegExp("(?:" + labelRe + ")[^\\n円]{0,20}?(?:金\\s*)?([\\d,，]+(?:\\.\\d+)?\\s*(?:億|万)?[\\d,，]*)\\s*円");
    var m = t.match(re); return m ? yen(m[1] + "円") : null;
  }
  function personAfter(t, labelRe) {
    var m = t.match(new RegExp("(?:" + labelRe + ")\\s*[（(]?[甲乙]?[)）]?\\s*[:：\\s│|]+(?:住所[^\\n]*\\n\\s*)?(?:氏名|名称|商号)?\\s*[:：]?\\s*([^\\n│|]{2,40})"));
    if (!m) return null;
    var v = m[1].replace(/(住所|所在地)[:：].*$/, "").replace(/[（(]以下.*$/, "").replace(/\s+/g, " ").trim();
    return v.length >= 2 && !/^[甲乙]$/.test(v) ? v.slice(0, 40) : null;
  }
  // 賃貸借の資料か（売買契約書・重要事項説明書が賃貸借に触れているだけのものは除く）
  function isLease(text, name) {
    var t = nfkc(text);
    if (/賃貸借契約書|借地契約書|土地賃貸借|建物賃貸借|定期借家|定期建物賃貸借|定期借地/.test(t.slice(0, 400)) || /賃貸借|借地|賃借|レントロール/.test(name || "") && !/売買/.test(name || "")) return true;
    var lease = (t.match(/賃貸借|賃借人|賃貸人|借地権者|借地人/g) || []).length, sale = (t.match(/売買代金|売主|買主|手付金/g) || []).length;
    return lease >= 4 && lease > sale * 2;
  }
  function parseLease(text) {
    var t = nfkc(text).replace(/[ \t]+/g, " "), f = {};
    var tl = t.replace(/借地借家法/g, "");   // 法律の名前の「借地」で借地と判定しない
    var land = /借地|土地賃貸借|地代|建物所有を目的|建物の所有を目的|定期借地|事業用借地/.test(tl);
    var teiki = /定期借家|定期建物賃貸借|借地借家法\s*第?\s*38\s*条|更新がな(?:く|い)|契約の更新はな/.test(t);
    var teikiLand = land && /定期借地|事業用定期借地|事業用借地|借地借家法\s*第?\s*(?:22|23|24)\s*条|建物譲渡特約/.test(t);
    var oldLaw = /旧借地法|借地法\s*[（(]大正/.test(t) || (land && /(昭和|大正)\s*\d+\s*年[^\n]{0,30}(?:契約|設定|締結)/.test(t) && !/借地借家法/.test(t));
    f.kind = land ? (teikiLand ? "定期借地（借地借家法22〜24条）" : oldLaw ? "借地（旧借地法の可能性）" : "借地（普通借地）") : (teiki ? "定期建物賃貸借（定期借家）" : "建物賃貸借（普通借家）");
    f.isLand = land; f.isTeiki = land ? teikiLand : teiki;
    f.lessor = personAfter(t, "賃貸人|貸主|土地所有者");
    f.lessee = personAfter(t, "賃借人|借主|借地人|借地権者");
    f.rent = land ? (money(t, "地代|賃料|借賃") ) : money(t, "賃料|家賃|月額賃料|借賃");
    f.rentPer = /年額|1\s*年\s*(?:につき|あたり|金)/.test((t.match(/(?:地代|賃料|家賃)[^\n]{0,30}/) || [""])[0]) ? "年額" : "月額";
    f.kyoeki = money(t, "共益費|管理費");
    f.deposit = money(t, "敷金|保証金");
    f.reikin = money(t, "礼金|権利金");
    f.renewFee = money(t, "更新料");
    var per = t.match(new RegExp("(?:契約|賃貸借|借地)?期間[^\\n]{0,20}?" + DATE_RE + "\\s*(?:から|より|~|〜|－|-|ー)\\s*" + DATE_RE));
    if (per) { f.start = dateOf(per[1]); f.end = dateOf(per[2]); }
    else {
      var a = t.match(new RegExp("始期[^\\n]{0,10}?" + DATE_RE)), b = t.match(new RegExp("(?:終期|満了日?)[^\\n]{0,10}?" + DATE_RE));
      if (a) f.start = dateOf(a[1]); if (b) f.end = dateOf(b[1]);
    }
    // 期間の年数：日付から出す。日付が無いときだけ「◯年間」の記載を使う（「令和5年」の5を拾わないため、元号・西暦の直後の数字は使わない）
    if (f.start && f.end) f.years = Math.round((Date.parse(f.end) - Date.parse(f.start)) / (365.25 * 864e5));
    else { var yrs = t.match(/(?:^|[^元号昭和平成令和大正\d])(\d{1,2})\s*年間/m); if (yrs) f.years = +yrs[1]; }
    // 旧借地法：平成4年（1992年）8月1日より前に始まった借地は、旧借地法の適用の可能性がある
    if (land && !teikiLand && !oldLaw && f.start && f.start < "1992-08-01") { oldLaw = true; f.kind = "借地（旧借地法の可能性）"; }
    f.oldLaw = land && oldLaw;
    var use = t.match(/(?:使用目的|用途|目的)\s*[:：]\s*([^\n│|。]{2,20})/) || t.match(/(?:使用目的|用途)[\s│|]+([^\s│|。)）][^\n│|。]{1,19})/);
    if (use) f.purpose = use[1].trim();
    else if (land && /建物(?:の)?所有を目的/.test(t)) f.purpose = "建物所有目的";
    var obj = t.match(/(\d+\s*号室|\d{3,4}\s*号)/); if (obj) f.room = obj[1].replace(/\s/g, "");
    return f;
  }
  // 契約の残りの期間（年）。基準日 today（"YYYY-MM-DD"）
  function leaseLeft(f, today) {
    if (!f || !f.end) return null;
    return Math.round((Date.parse(f.end) - Date.parse(today)) / (365.25 * 864e5) * 10) / 10;
  }

  // ================================================================ 4) 地積測量図の座標 → 土地の形
  // OCR の文には座標以外の数字も多いので、「点名 X Y」の形で、X・Y が小数2〜3けたの行だけ使う
  function surveyRows(text) {
    var lines = nfkc(text).split(/\r?\n/), rows = [];
    // 行を空白で区切り、小数2〜4けたの数が2つ続いた最初の所を X・Y とする。その前の言葉が点名
    var DEC = /^[+-]?\d{1,7}\.\d{2,4}$/;
    lines.forEach(function (ln) {
      var tok = ln.replace(/[−ー―‐–](?=\d)/g, "-").replace(/[│|,，]/g, " ").trim().split(/\s+/).filter(Boolean);
      for (var i = 0; i + 1 < tok.length; i++) {
        if (DEC.test(tok[i]) && DEC.test(tok[i + 1])) {
          var name = tok.slice(0, i).join(" ");
          rows.push({ name: name || ("点" + (rows.length + 1)), X: parseFloat(tok[i]), Y: parseFloat(tok[i + 1]) });
          return;
        }
      }
    });
    // 同じ点が続いたら1つに、最初と最後が同じなら閉じた表なので外す
    var out = [];
    rows.forEach(function (r) { var p = out[out.length - 1]; if (!p || Math.abs(p.X - r.X) > 1e-6 || Math.abs(p.Y - r.Y) > 1e-6) out.push(r); });
    if (out.length > 3 && Math.abs(out[0].X - out[out.length - 1].X) < 1e-6 && Math.abs(out[0].Y - out[out.length - 1].Y) < 1e-6) out.pop();
    // 座標が大きく飛ぶ行（面積・距離の行がまざったもの）を外す：中央値から 500m 以上離れた点
    if (out.length >= 4) {
      var mx = C.median(out.map(function (r) { return r.X; })), my = C.median(out.map(function (r) { return r.Y; }));
      out = out.filter(function (r) { return Math.abs(r.X - mx) < 500 && Math.abs(r.Y - my) < 500; });
    }
    return out;
  }
  // 地積測量図に書かれた地積（「地積 123.45㎡」）
  function surveyArea(text) {
    var t = nfkc(text).replace(/\s+/g, "");
    var m = t.match(/(?:地積|面積|合計)[^\d]{0,6}(\d{1,6}\.\d{2})(?:㎡|m2|平方メートル)?/);
    return m ? parseFloat(m[1]) : null;
  }
  // rows：座標の行、registered：登記の地積（あれば照合する）
  function shapeFromRows(rows, registered) {
    if (!K || !rows || rows.length < 3) return null;
    var L = K.fromSurvey(rows, false), a = K.analyze({ pts: L.pts, roads: [] });
    if (!a || a.ok === false) return { ok: false, errors: (a && a.errors) || ["座標から形を作れませんでした"], rows: rows };
    var edges = a.edges.map(function (e, i) { return { from: rows[i].name, to: rows[(i + 1) % rows.length].name, len: r2(e.len) }; });
    var minAngle = Math.min.apply(null, a.angles), maxAngle = Math.max.apply(null, a.angles);
    var shape = a.isRect ? "長方形" : a.kagePct < 5 ? "ほぼ整形" : a.kagePct < 15 ? "やや不整形" : "不整形";
    var out = { ok: true, rows: rows, n: a.n, area: r2(a.area), tsubo: r2(a.area / TSUBO), edges: edges, angles: a.angles.map(function (x) { return Math.round(x * 10) / 10; }),
      minAngle: Math.round(minAngle * 10) / 10, maxAngle: Math.round(maxAngle * 10) / 10, soteiW: r2(a.sotei.W), soteiD: r2(a.sotei.D), kagePct: Math.round(a.kagePct * 10) / 10, shape: shape,
      pts: L.pts, warnings: a.warnings.filter(function (w) { return !/道路に接する辺/.test(w); }) };
    if (registered > 0) { out.registered = registered; out.diff = r2(out.area - registered); out.diffPct = Math.round((out.area - registered) / registered * 1000) / 10; }
    return out;
  }

  // ================================================================ 5) 面積・権利関係のまとめ
  // parcels：物件ノートの judgeParcels の結果。leases：parseLease の結果の配列
  function rightsRows(parcels, leases) {
    var rows = [];
    (parcels || []).forEach(function (p) {
      var who = p.owners && p.owners.length ? p.owners.map(function (o) { return o.name + "（" + (o.den === 1 && o.num === 1 ? "単独" : "持分" + o.den + "分の" + o.num) + "）"; }).join("、") : (p.ownerUnread ? "読み取れず（原本で確認）" : "—");
      var liens = (p.liens || []).filter(Boolean);
      var flags = [];
      if (liens.some(function (l) { return /地上権|賃借権/.test(l); })) flags.push("借地の登記あり");
      if (liens.some(function (l) { return /差押|仮差押/.test(l); })) flags.push("差押の登記あり");
      if (liens.some(function (l) { return /仮登記/.test(l); })) flags.push("仮登記あり");
      if (p.owners && p.owners.length > 1) flags.push("共有");
      if (p.shikichiken) flags.push("敷地権 " + p.shikichiken.den + "分の" + p.shikichiken.num);
      rows.push({ kind: p.kind === "bldg" ? "建物" : (p.role || "土地"), id: p.kind === "bldg" ? "家屋番号 " + (p.kaoku || "—") : "地番 " + (p.chiban || "—"),
        owners: who, liens: liens.length ? liens.join("・") : "なし（読み取りの範囲）", cleared: (p.lienCleared || []).join("・"), flags: flags, history: (p.history || []).slice(-2).join("／") });
    });
    (leases || []).forEach(function (f) {
      rows.push({ kind: f.isLand ? "借地契約" : "賃貸借契約", id: (f.room || "") + (f.purpose ? (f.room ? "・" : "") + f.purpose : ""), owners: [f.lessor ? "貸主：" + f.lessor : "", f.lessee ? "借主：" + f.lessee : ""].filter(Boolean).join("／") || "—",
        liens: f.kind, cleared: "", flags: f.isTeiki ? ["定期（更新なし）"] : [], history: "" });
    });
    return rows;
  }

  // 謄本から読んだ値と、測量図の面積のちがい（登記の地積と実測の差）
  function areaCompare(registered, surveyed) {
    if (!(registered > 0) || !(surveyed > 0)) return null;
    var d = surveyed - registered;
    return { registered: registered, surveyed: surveyed, diff: r2(d), pct: Math.round(d / registered * 1000) / 10, note: Math.abs(d / registered) > 0.03 ? "登記の地積と実測が3%以上ちがいます（縄伸び・縄縮みの可能性。売買は実測か公簿かを確認）" : "" };
  }

  var API = { TSUBO: TSUBO, SOUBA_TYPES: SOUBA_TYPES, townsInCircle: townsInCircle, soubaAround: soubaAround, fmtSouba: fmtSouba,
    tileXY: tileXY, tileBounds: tileBounds, tilesAround: tilesAround, projector: projector, buildingsFrom: buildingsFrom, rentanCount: rentanCount, hull: hull, polyArea: polyArea,
    isLease: isLease, parseLease: parseLease, leaseLeft: leaseLeft, dateOf: dateOf, yen: yen,
    surveyRows: surveyRows, surveyArea: surveyArea, shapeFromRows: shapeFromRows, rightsRows: rightsRows, areaCompare: areaCompare };
  if (isNode) module.exports = API; else root.SateiCore = API;
})(typeof window !== "undefined" ? window : globalThis);
