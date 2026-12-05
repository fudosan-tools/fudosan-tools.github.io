/* 査定β版：市街化調整区域の連たんの詳しい判定（画面と切りはなし。node でも試せる）
   ブラウザでは window.RentanCore、node では require("./rentan_core.js")。satei_core.js を先に読む。
   1) 建築物 → 敷地の目安にまとめる（1敷地＝1。同じ敷地の物置・車庫・カーポートはまとめて1。共同住宅は1棟＝1）
   2) 分断する線（鉄道・河川・高速道路）を地図データから取り出す
   3) ①半径100mの円の中の数（地点を中心にした円と、地点を含むいちばん多く入る円）、②50m以内の連なりの数
   4) 横浜市の提案基準（連たんの基準・26号 線引き前宅地・6号 建替え）にそって、条件ごとに ○ × △ ？ をつけ、再建築の可能性を出す
   区画（地番の境）のデータは使っていないので、敷地のまとめ方は建物の大きさと間の距離からの目安。最後は窓口で確認する前提。 */
(function (root) {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports && typeof require === "function";
  var SC = isNode ? require(require("path").join(__dirname, "satei_core.js")) : root.SateiCore;

  // ================================================================ 市区町村ごとの基準
  // 横浜市：都市計画法による開発許可の手引『立地基準編』第3章（令和7年4月1日施行）
  var RULES = {
    "横浜市": {
      name: "横浜市", senbiki: "1970-06-10", senbikiTxt: "昭和45年6月10日",
      need: 50, min: 40, radius: 100, gap: 50, minArea: 125, minAreaEx: 100,
      std1: "予定建築物の敷地を含む半径100mの円の中に、おおむね50以上の建築物",
      std2: "隣棟間隔（敷地相互の距離）50m以内で、50以上の建築物が連たん",
      count: "1敷地＝1（同じ敷地の用途上不可分な数棟も1）、共同住宅は1棟＝1。「おおむね50」は40が下限。数える時点は申請時",
      cut: "高速道路・鉄道・河川などで通行上明らかに分断されていれば、50m以内でも連たんとしない",
      kijun: "建築物の連たんに関する基準（令和7年4月1日施行）。法34条1号の店舗と、提案基準3・5・14・19・22・26・27号（29号は1号のみ）に使う",
      src: [
        { t: "横浜市 建築物の連たんに関する基準", u: "https://www.city.yokohama.lg.jp/business/bunyabetsu/kenchiku/takuchi/kaihatsu/choseikuiki/default2019.files/0482_20250610.pdf" },
        { t: "横浜市 開発許可の手引『立地基準編』（提案基準6号・26号）", u: "https://www.city.yokohama.lg.jp/business/bunyabetsu/kenchiku/takuchi/kaihatsu/tebiki.files/ritti.pdf" },
        { t: "横浜市 市街化調整区域内の開発・建築", u: "https://www.city.yokohama.lg.jp/business/bunyabetsu/kenchiku/takuchi/kaihatsu/choseikuiki/default2019.html" }
      ],
      checked: "2026-12-05"
    }
  };
  function ruleFor(name) {
    name = String(name || "");
    for (var k in RULES) if (name.indexOf(k) >= 0) return RULES[k];
    return null;
  }
  // 接道の道具のデータ（rentan.count / distance の文）から数字を読む。読めなければ 50・50m とする
  function genericRule(rt) {
    if (!rt) return null;
    var c = String(rt.count || ""), d = String(rt.distance || ""), m;
    var need = (m = c.match(/(\d+)/)) ? +m[1] : 50, gap = (m = d.match(/(\d+)\s*m/)) ? +m[1] : 50;
    return { generic: true, need: need, min: need, gap: gap, radius: 100, std2: (d || "敷地間おおむね" + gap + "m以内") + "で" + (c || "おおむね" + need + "以上") + "の建築物", area: rt.area || "", takuchi: rt.takuchi || "", yoto: rt.yoto || "", applies: !!rt.applies };
  }

  // ================================================================ 1) 敷地にまとめる
  var ACC_MAX = 30;   // これ未満（㎡）は物置・車庫などの付属建物の候補
  var ACC_GAP = 6;    // 主な建物からこの距離（m）以内の小さな建物は、同じ敷地の付属建物とみなす
  var SMALL = 20;     // 主な建物から離れて単独でたつ建物で、これ未満は数えない（畑の物置など）
  function bbox(pts) { var a = [Infinity, Infinity, -Infinity, -Infinity]; pts.forEach(function (p) { a[0] = Math.min(a[0], p[0]); a[1] = Math.min(a[1], p[1]); a[2] = Math.max(a[2], p[0]); a[3] = Math.max(a[3], p[1]); }); return a; }
  function boxGap(a, b) { var dx = Math.max(0, a[0] - b[2], b[0] - a[2]), dy = Math.max(0, a[1] - b[3], b[1] - a[3]); return Math.hypot(dx, dy); }
  // 点と線分のいちばん近い点
  function nearOnSeg(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0;
    t = Math.max(0, Math.min(1, t)); return [a[0] + t * dx, a[1] + t * dy];
  }
  // 2つの多角形（点が1つ・2つでもよい）のいちばん近い2点と距離
  function closest(P, Q) {
    var best = { d: Infinity, p: null, q: null };
    function edges(H) { if (H.length === 1) return [[H[0], H[0]]]; var e = []; for (var i = 0; i < H.length; i++) e.push([H[i], H[(i + 1) % H.length]]); return e; }
    var EP = edges(P), EQ = edges(Q);
    P.forEach(function (p) { EQ.forEach(function (e) { var q = nearOnSeg(p, e[0], e[1]), d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < best.d) best = { d: d, p: p, q: q }; }); });
    Q.forEach(function (q) { EP.forEach(function (e) { var p = nearOnSeg(q, e[0], e[1]), d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < best.d) best = { d: d, p: p, q: q }; }); });
    return best;
  }
  function inPoly(p, H) {
    if (!H || H.length < 3) return false;
    var c = false;
    for (var i = 0, j = H.length - 1; i < H.length; j = i++) {
      if ((H[i][1] > p[1]) !== (H[j][1] > p[1]) && p[0] < (H[j][0] - H[i][0]) * (p[1] - H[i][1]) / (H[j][1] - H[i][1]) + H[i][0]) c = !c;
    }
    return c;
  }
  // blds：SateiCore.buildingsFrom の結果。edit：{ ex:[外す建物 id], own:[1敷地として数える建物 id], add:[{x,y}] 足した建物（地点からの m）}
  function sitesFrom(blds, edit) {
    edit = edit || {};
    var ex = {}, own = {}; (edit.ex || []).forEach(function (id) { ex[id] = 1; }); (edit.own || []).forEach(function (id) { own[id] = 1; });
    var sites = [];
    blds.forEach(function (b) {
      b.role = null; b.site = null; b.box = b.box || bbox(b.hull && b.hull.length ? b.hull : b.pts);
      if (ex[b.id]) { b.role = "ex"; return; }
      if (own[b.id] || (b.main && b.area >= ACC_MAX)) { b.role = "site"; sites.push({ id: b.id, blds: [b], main: b }); }
    });
    blds.forEach(function (b) {
      if (b.role) return;
      var best = null, bd = Infinity;
      sites.forEach(function (s) {
        if (s.main.role !== "site" || boxGap(b.box, s.main.box) > ACC_GAP) return;
        var d = closest(b.hull.length ? b.hull : b.pts, s.main.hull.length ? s.main.hull : s.main.pts).d; if (d < bd) { bd = d; best = s; }
      });
      if (best && bd <= ACC_GAP) { b.role = "acc"; b.site = best.id; best.blds.push(b); }
      else if (b.main && b.area >= SMALL) { b.role = "site"; sites.push({ id: b.id, blds: [b], main: b }); }
      else b.role = "tiny";
    });
    (edit.add || []).forEach(function (a, i) { sites.push({ id: "add" + i, added: true, blds: [], main: null, c: [a.x, a.y], poly: [[a.x, a.y]] }); });
    sites.forEach(function (s) {
      if (!s.added) { s.c = s.main.c; s.poly = s.main.hull.length >= 3 ? s.main.hull : s.main.pts; }
      s.d = Math.hypot(s.c[0], s.c[1]); s.box = bbox(s.poly);
    });
    var n = { site: 0, acc: 0, tiny: 0, ex: 0 }; blds.forEach(function (b) { if (n[b.role] != null) n[b.role]++; });
    return { sites: sites, blds: blds, n: n, added: (edit.add || []).length };
  }

  // ================================================================ 2) 分断する線
  var HW = /高速|NEXCO|首都高|阪神高速|本州四国|道路公社/;
  function barriersFrom(geojsons, lat0, lng0) {
    var P = SC.projector(lat0, lng0), out = [], seen = {};
    (geojsons || []).forEach(function (gj) {
      ((gj && gj.features) || []).forEach(function (f) {
        var p = f.properties || {}, kind = null;
        if (p.class === "RailCL" && !/トンネル|地下/.test(p.type || "")) kind = "鉄道";
        else if (p.class === "WL" && /水涯線/.test(p.type || "")) kind = "河川";
        else if (p.class === "RdEdg" && (HW.test(p.admOffice || "") || /高速/.test(p.type || "")) && !/トンネル/.test(p.type || "")) kind = "高速道路";
        if (!kind || !f.geometry) return;
        var lines = f.geometry.type === "MultiLineString" ? f.geometry.coordinates : f.geometry.type === "LineString" ? [f.geometry.coordinates] : [];
        lines.forEach(function (l) {
          for (var i = 1; i < l.length; i++) {
            var key = l[i - 1].join() + "|" + l[i].join(); if (seen[key]) continue; seen[key] = 1;
            var a = P(l[i - 1][1], l[i - 1][0]), b = P(l[i][1], l[i][0]);
            out.push({ a: a, b: b, kind: kind, box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] });
          }
        });
      });
    });
    return out;
  }
  function cross(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
  function segX(p, q, a, b) { var d1 = cross(a, b, p), d2 = cross(a, b, q), d3 = cross(p, q, a), d4 = cross(p, q, b); return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0)) && d1 !== 0 && d2 !== 0; }
  function cutBy(p, q, bars) {
    var bx = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
    for (var i = 0; i < bars.length; i++) { var s = bars[i]; if (s.box[0] > bx[2] || s.box[2] < bx[0] || s.box[1] > bx[3] || s.box[3] < bx[1]) continue; if (segX(p, q, s.a, s.b)) return s.kind; }
    return null;
  }

  // ================================================================ 3) 数える
  // S：sitesFrom の結果、bars：分断する線、opt：{ radius, gap, cap, loaded（読み込んだ範囲の半径 m）}
  function measure(S, bars, opt) {
    opt = opt || {}; bars = bars || [];
    var radius = opt.radius || 100, gapM = opt.gap || 50, cap = opt.cap || 150, loaded = opt.loaded || 300;
    var sites = S.sites, O = [0, 0], subject = null;
    sites.forEach(function (s) { if (!subject && !s.added && s.blds.some(function (b) { return inPoly(O, b.hull); })) subject = s; });
    if (!subject) { var near = null, nd = Infinity; sites.forEach(function (s) { if (s.added) return; var d = closest([O], s.poly).d; if (d < nd) { nd = d; near = s; } }); if (near && nd <= 3) subject = near; }
    var others = sites.filter(function (s) { return s !== subject; });
    // ①-1 地点を中心にした半径 radius の円（敷地の代表点＝主な建物の中心が円に入るもの）
    var center = others.filter(function (s) { return s.d <= radius; });
    // ①-2 地点を含む円のうち、いちばん多く入る位置（10m きざみで中心を動かす）
    var best = { n: center.length, x: 0, y: 0, ids: center.map(function (s) { return s.id; }) };
    for (var gx = -radius; gx <= radius; gx += 10) for (var gy = -radius; gy <= radius; gy += 10) {
      if (Math.hypot(gx, gy) > radius - 5) continue;   // 地点（敷地）が円の中に入るように少し内側
      var ids = []; others.forEach(function (s) { if (Math.hypot(s.c[0] - gx, s.c[1] - gy) <= radius) ids.push(s.id); });
      if (ids.length > best.n || (ids.length === best.n && Math.hypot(gx, gy) < Math.hypot(best.x, best.y))) best = { n: ids.length, x: gx, y: gy, ids: ids };
    }
    // ② 50m 以内の連なり（分断する線をまたぐつながりは数えない）
    var startPoly = subject ? subject.poly : [O], seen = {}, queue = [], edges = [], cuts = [], n = 0, mayExtend = false;
    function link(fromPoly, s) {
      if (seen[s.id] || boxGap(fromPoly.box || bbox(fromPoly), s.box) > gapM) return;
      var c = closest(fromPoly, s.poly); if (c.d > gapM) return;
      var k = cutBy(c.p, c.q, bars);
      if (k) { if (cuts.length < 60) cuts.push({ a: c.p, b: c.q, kind: k, d: Math.round(c.d) }); return; }
      seen[s.id] = 1; n++; queue.push(s); edges.push({ a: c.p, b: c.q, d: Math.round(c.d) });
      if (s.d > loaded - gapM) mayExtend = true;
    }
    others.forEach(function (s) { if (n < cap) link(startPoly, s); });
    while (queue.length && n < cap) {
      var a = queue.shift();
      for (var j = 0; j < others.length && n < cap; j++) link(a.poly, others[j]);
    }
    // 地図に描く線：つながった敷地を、いちばん短い線で結ぶ（最小全域木）。建物どうしの実際の近さが見える
    edges = tree(startPoly, queueAll(seen, others), gapM, bars);
    return {
      subject: subject ? subject.id : null, radius: radius, gap: gapM,
      center: { n: center.length, ids: center.map(function (s) { return s.id; }) },
      best: best, chain: { n: n, capped: n >= cap, ids: Object.keys(seen), edges: edges, mayExtend: mayExtend },
      cuts: cuts, sitesN: sites.length, n: S.n, added: S.added
    };
  }
  function queueAll(seen, others) { return others.filter(function (s) { return seen[s.id]; }); }
  function tree(startPoly, list, gapM, bars) {
    var n = list.length, inT = new Array(n), best = new Array(n), out = [], sb = bbox(startPoly);
    function link(P, pb, s) {
      if (boxGap(pb, s.box) > gapM) return null;
      var c = closest(P, s.poly); if (c.d > gapM || cutBy(c.p, c.q, bars)) return null; return c;
    }
    for (var i = 0; i < n; i++) best[i] = link(startPoly, sb, list[i]);
    for (var k = 0; k < n; k++) {
      var m = -1; for (var j = 0; j < n; j++) if (!inT[j] && best[j] && (m < 0 || best[j].d < best[m].d)) m = j;
      if (m < 0) break;
      inT[m] = true; out.push({ a: best[m].p, b: best[m].q, d: Math.round(best[m].d) });
      for (var j2 = 0; j2 < n; j2++) { if (inT[j2]) continue; var c = link(list[m].poly, list[m].box, list[j2]); if (c && (!best[j2] || c.d < best[j2].d)) best[j2] = c; }
    }
    return out;
  }
  function level(n, need, min) { return n >= need ? "ok" : n >= min ? "near" : "ng"; }

  // ================================================================ 4) 条件の表と判定
  var ERA = { "明治": 1867, "大正": 1911, "昭和": 1925, "平成": 1988, "令和": 2018 };
  // 「昭和44年3月」のように日が無いときは、その月の末日として扱う（線引きの前かどうかを厳しめに見る）
  function isoOf(s) {
    s = String(s || "").normalize("NFKC");
    var m = s.match(/(明治|大正|昭和|平成|令和)\s*(元|\d+)\s*年\s*(\d+)\s*月\s*(\d+)?/), y, mo, d;
    if (m) { y = ERA[m[1]] + (m[2] === "元" ? 1 : +m[2]); mo = +m[3]; d = m[4] ? +m[4] : new Date(y, mo, 0).getDate(); }
    else if ((m = s.match(/((?:18|19|20)\d\d)\s*[年\/.\-]\s*(\d{1,2})(?:\s*[月\/.\-]\s*(\d{1,2}))?/))) { y = +m[1]; mo = +m[2]; d = m[3] ? +m[3] : new Date(y, mo, 0).getDate(); }
    else return null;
    return y + "-" + ("0" + mo).slice(-2) + "-" + ("0" + d).slice(-2);
  }
  var MARK = { ok: "○", ng: "×", near: "△", unk: "？", info: "－" };
  // R：基準（RULES か genericRule）、M：measure の結果、F：資料と入力からわかったこと
  //  F = { chimoku, kazeiChimoku, newBuilt（和暦の文）, area（㎡）, areaSrc, inp:{ zenTakuchi, kazei, kizon, legal, zenBld }（"yes"|"no"|""）}
  function checklist(R, M, F) {
    F = F || {}; var inp = F.inp || {}, rows = [], st = {};
    var need = R.need, min = R.min;
    // --- 連たん
    var l1 = level(Math.max(M.center.n, M.best.n), need, min), l2 = level(M.chain.n, need, min);
    if (!R.generic) rows.push({ grp: "連たん", item: "① 半径" + R.radius + "mの円", std: R.std1 + "（40が下限）", val: "地点を中心：" + M.center.n + "／地点を含むいちばん多い円：" + M.best.n + (M.center.n < need && M.best.n >= need ? "（円の置き方で結果が変わるため、どちらで見るか窓口で確認）" : ""), mark: l1 });
    rows.push({ grp: "連たん", item: "② " + R.gap + "m以内の連なり", std: R.std2 + (R.generic ? "" : "（40が下限）"), val: (M.chain.capped ? M.chain.n + "以上" : M.chain.n) + (M.chain.mayExtend ? "（読み込んだ範囲の外にも続く可能性）" : ""), mark: l2 });
    rows.push({ grp: "連たん", item: "分断", std: R.cut || "鉄道・河川・高速道路などで分断されていないこと", val: M.cuts.length ? "50m以内でも分断の線（" + uniq(M.cuts.map(function (c) { return c.kind; })).join("・") + "）をまたぐ" + M.cuts.length + "か所は数えていない" : "分断の線をまたぐつながりはなし", mark: "info" });
    st.rentan = R.generic ? l2 : (l1 === "ok" || l2 === "ok" ? "ok" : l1 === "near" || l2 === "near" ? "near" : "ng");
    if (R.generic) {
      if (R.area) rows.push({ grp: "区域", item: "区域の指定", std: R.area, val: "市の指定区域に入っているかは窓口で確認", mark: "unk" });
      if (R.takuchi) rows.push({ grp: "宅地", item: "宅地の要件", std: R.takuchi, val: "資料で確認", mark: "unk" });
      if (R.yoto) rows.push({ grp: "用途", item: "建てられる用途", std: R.yoto, val: "", mark: "info" });
      var gv = st.rentan === "ok" ? { level: "中", text: "連たんの数は満たす目安です。区域の指定・宅地の要件は市の窓口で確認してください。" } : st.rentan === "near" ? { level: "中", text: "連たんの数が基準に少し足りません。数え方（敷地の単位・時点）しだいです。" } : { level: "低い", text: "連たんの数が基準に足りません。ほかの許可の根拠（既存建築物の建替えなど）を窓口で確認してください。" };
      return { rows: rows, st: st, verdict: gv };
    }
    // --- 宅地性（提案基準26号 第1項）
    var senbiki = R.senbiki, nb = isoOf(F.newBuilt), bldPre = nb ? (nb < senbiki ? "ok" : "ng") : null;
    var a = inp.zenTakuchi === "yes" ? "ok" : inp.zenTakuchi === "no" ? "ng" : "unk";
    rows.push({ grp: "宅地性（26号）", item: "ア 登記の地目", std: R.senbikiTxt + "より前の登記の日付で「宅地」", val: (F.chimoku ? "いまの登記の地目：" + F.chimoku + "。" : "") + (inp.zenTakuchi ? "入力：" + (a === "ok" ? "線引き前の日付で宅地" : "線引き前は宅地ではない") : "線引き前の日付かは閉鎖登記簿・旧土地台帳で確認"), mark: a });
    var kz = inp.kazei === "yes" ? "ok" : inp.kazei === "no" ? "ng" : F.kazeiChimoku ? (/宅地/.test(F.kazeiChimoku) ? "near" : "ng") : "unk";
    rows.push({ grp: "宅地性（26号）", item: "イ 課税の地目", std: "線引きの時から申請時まで、固定資産課税台帳の現況地目が「宅地」", val: F.kazeiChimoku ? "評価証明などの地目：" + F.kazeiChimoku + (inp.kazei ? "" : "（線引きの時からずっと宅地かは確認）") : inp.kazei ? (kz === "ok" ? "入力：ずっと宅地" : "入力：宅地ではない時期がある") : "評価証明・課税明細で確認", mark: kz });
    // 新築が線引き後でも、その前に別の建物があったかもしれないので「×」にはしない（入力で「なかった」としたときだけ ×）
    var u = inp.zenBld === "yes" ? "ok" : inp.zenBld === "no" ? "ng" : bldPre === "ok" ? "ok" : "unk";
    rows.push({ grp: "宅地性（26号）", item: "ウ 線引き前の建物", std: R.senbikiTxt + "より前に建てられた建物の敷地（その後に適法に建て替えた建物の敷地も含む）", val: F.newBuilt ? "建物の登記の新築：" + F.newBuilt + (bldPre === "ok" ? "（線引きより前）" : "（線引きより後。前に別の建物があったかは航空写真・閉鎖登記で確認）") : inp.zenBld ? (u === "ok" ? "入力：線引き前から建物あり" : "入力：線引き前は建物なし") : "建物の登記・検査済証・航空写真で確認", mark: u });
    var kizon = inp.kizon === "yes" ? "ok" : inp.kizon === "no" ? "ng" : "unk";
    rows.push({ grp: "宅地性（26号）", item: "既存宅地の確認", std: "旧都市計画法43条1項6号の宅地確認を受けた土地（平成12年の法改正で廃止、平成13年5月18日施行）", val: inp.kizon ? (kizon === "ok" ? "入力：確認を受けている" : "入力：受けていない") : "宅地確認の通知書の有無を確認", mark: kizon });
    var tk = [a, kz === "near" ? "unk" : kz, u, kizon];
    st.takuchi = tk.indexOf("ok") >= 0 ? "ok" : tk.every(function (x) { return x === "ng"; }) ? "ng" : "unk";
    // --- 敷地の広さ
    var ar = F.area, la = ar == null ? "unk" : ar >= R.minArea ? "ok" : ar >= R.minAreaEx ? "near" : "ng";
    rows.push({ grp: "敷地・用途（26号）", item: "敷地の広さ", std: "1敷地" + R.minArea + "㎡以上（平成12年7月1日にあった敷地などは例外。崖などの区域や分割では" + R.minAreaEx + "㎡以上の例外あり）", val: ar == null ? "面積の資料なし" : (Math.round(ar * 100) / 100) + "㎡" + (F.areaSrc ? "（" + F.areaSrc + "）" : ""), mark: la });
    rows.push({ grp: "敷地・用途（26号）", item: "建てられる用途", std: "第一種低層住居専用地域に建てられるもの（一戸建て住宅など）。形は「建築物の形態に関する共通基準」", val: "", mark: "info" });
    st.area = la;
    // --- 既存建築物の建替え（提案基準6号）
    // 6号の対象は「いまの建物」が線引き前に建てられたか、線引き後に適法に建てられたもの
    var lg = inp.legal === "yes" ? "ok" : inp.legal === "no" ? "ng" : null, re6 = bldPre === "ok" || lg === "ok" ? "ok" : lg === "ng" ? "ng" : "unk";
    rows.push({ grp: "建替え（6号）", item: "いまの建物", std: "線引き前に建てられた建物、または線引き後に適法に建てた建物（許可・検査済証）。同じ用途・同じ敷地（共同住宅は戸数を増やさない）なら連たんは要らない", val: re6 === "ok" ? (bldPre === "ok" ? "線引き前の建物（新築 " + F.newBuilt + "）" : "入力：適法に建てた建物") : lg === "ng" ? "入力：許可・検査済証なし" : F.newBuilt ? "新築 " + F.newBuilt + "。許可・検査済証の有無を確認" : "建物の資料なし（建物がない土地なら26号で見る）", mark: re6 });
    st.rebuild = re6;
    // --- 判定
    var v;
    if (re6 === "ok") v = { level: "高い", text: "いまの建物の建替え（提案基準6号）にあたる見込みです。同じ用途・同じ敷地なら、連たんの数に関係なく許可の対象になります。", basis: "6号" };
    else if (st.rentan === "ok" && st.takuchi === "ok" && (la === "ok" || la === "unk")) v = { level: "高い", text: "連たんと線引き前からの宅地の両方を満たす見込みです（提案基準26号）" + (la === "unk" ? "。敷地の広さ（125㎡以上）を確認してください。" : "。"), basis: "26号" };
    else if (st.rentan === "ng" && st.takuchi !== "ok" && re6 !== "ok") v = { level: "低い", text: "連たんの数が足りず、建替えの根拠も確認できていません。農家の分家住宅など、人の事情による許可（属人性）でないと難しい見込みです。", basis: "" };
    else if (st.rentan === "ng") v = { level: "低い", text: "線引き前からの宅地でも、連たんの数が足りないため26号にあたらない見込みです。いまの建物の建替え（6号）の根拠があるか確認してください。", basis: "" };
    else if (st.takuchi === "ng") v = { level: "低い", text: "線引き前から宅地だった根拠がありません。26号にあたらず、建替え（6号）の根拠も確認できていません。", basis: "" };
    else if (la === "ng") v = { level: "低い", text: "敷地が" + R.minAreaEx + "㎡未満のため、26号の敷地の広さを満たさない見込みです（平成12年7月1日にあった敷地などの例外を確認）。", basis: "" };
    else v = { level: "中", text: (st.rentan === "near" ? "連たんは40〜49で「おおむね50」の範囲（審査で判断）です。" : "連たんの数は満たす目安です。") + "線引き前からの宅地か（ア〜ウ・既存宅地）を資料で確かめると判定できます。", basis: "" };
    return { rows: rows, st: st, verdict: v };
  }
  function uniq(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }

  var API = { RULES: RULES, ruleFor: ruleFor, genericRule: genericRule, ACC_MAX: ACC_MAX, ACC_GAP: ACC_GAP, SMALL: SMALL,
    sitesFrom: sitesFrom, barriersFrom: barriersFrom, cutBy: cutBy, closest: closest, inPoly: inPoly, measure: measure, level: level,
    isoOf: isoOf, checklist: checklist, MARK: MARK };
  if (isNode) module.exports = API; else root.RentanCore = API;
})(typeof window !== "undefined" ? window : globalThis);
