/* 査定β版の「賃料相場（想定家賃）」の計算。
   相場マップ（相場マップ試作/web/index.html の rentCityOf・rentAreaOf・rentK・placeRel・rentCityHtml・rentRankOf）と
   同じ計算の写し。**相場マップの想定家賃の計算を直したら、ここも直す。**
   データ：相場マップ試作/web/data/rent_city.js（住宅・土地統計調査 2023年 第130表）・rent_factor.js・rent_coef.js
   ブラウザでは window.SateiRent、node では require("./rent_est.js")。 */
(function (root) {
  "use strict";
  var isNode = typeof module !== "undefined" && module.exports && typeof require === "function";

  // ひとつ広い間取りの想定家賃は、少なくともこの倍にする（相場マップと同じ）
  // 2026-12-12：SUUMO の104市区で、広い間取り ÷ ひとつ狭い間取り の下から1割の値に下げた（前は 1.28・1.16・1.05。1.28 は半数の市区で実際の差より大きく、木造の1LDK・2LDKを持ち上げすぎていた）
  var RENT_STEP = [1.12, 1.10, 1.15];
  var RENT_LOCAL = 1000;   // 建て方ごとの欄で、その市区の数字をそのまま使う戸数の下限
  var RENT_FEW = 300;
  var RENT_G = [["1R・1K・1DK", "29㎡以下"], ["1LDK・2K・2DK", "30〜49㎡"], ["2LDK・3K・3DK", "50〜69㎡"], ["3LDK以上", "70〜99㎡"]];
  var KINDS = [[0, "全建て方"], [4, "RC・S造等"], [3, "木造アパート"], [1, "一戸建"]];
  var SEIREI = [["札幌市", 1100, 1110], ["仙台市", 4100, 4105], ["名古屋市", 23100, 23116], ["京都市", 26100, 26111], ["大阪市", 27100, 27128], ["神戸市", 28100, 28111], ["広島市", 34100, 34108], ["福岡市", 40130, 40137]];

  function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; }

  // D = { RC: RENT_CITY, RF: RENT_FACTOR, RCO: RENT_COEF, tmed: 外れ値を除いた中央値の関数 }
  function make(D) {
    var RC = D.RC || { c: {}, meta: {} }, RF = D.RF || null, RCO = D.RCO || null, tmed = D.tmed || median;

    function cityOf(code) {   // 町村は表に無いので、都道府県の数字を使う
      if (RC.c[code]) return { d: RC.c[code], label: RC.c[code].name, pref: false };
      var p = code.slice(0, 2) + "000";
      return RC.c[p] ? { d: RC.c[p], label: RC.c[p].name, pref: true } : null;
    }
    function areaOf(code) {
      if (!RF) return null;
      var n = +code, p = code.slice(0, 2);
      if (p === "13") return n >= 13101 && n <= 13123 || code === "13100" ? { name: "東京23区" } : { name: "東京都下" };
      if (p === "14") return { name: "神奈川県" }; if (p === "11") return { name: "埼玉県" }; if (p === "12") return { name: "千葉県" };
      for (var i = 0; i < SEIREI.length; i++) if (n >= SEIREI[i][1] && n <= SEIREI[i][2]) return { name: SEIREI[i][0] };
      return { name: "地方", local: true };
    }
    function coefK(reg, g) {
      var K = RCO.g[g].k; if (K[reg] != null) return K[reg];
      if (RF && RF.area[reg]) {
        var i = Math.min(g, 2), lam = Object.keys(K).filter(function (r) { return RF.area[r]; }).map(function (r) { return K[r] / RF.area[r].m[i]; });
        return lam.reduce(function (a, b) { return a + b; }, 0) / lam.length * RF.area[reg].m[i];
      }
      return K["地方"];
    }
    // 調べている所の売買の単価 ÷ 市区全体の単価（マンションの専有㎡あたり。少なければ土地の㎡あたり）
    function placeRel(rows, cityRows, code) {
      if (!rows || !cityRows) return null;
      var pick = function (rs, t) { return rs.filter(function (r) { return r.type === t && r.unit > 0 && r.cp !== "調整区域"; }).map(function (r) { return r.unit; }); };
      var tries = [["中古マンション等", "中古マンションの専有面積あたり"], ["宅地(土地)", "土地の面積あたり"]];
      for (var i = 0; i < tries.length; i++) {
        var a = pick(rows.filter(function (r) { return r.city === code; }), tries[i][0]), b = pick(cityRows, tries[i][0]);
        if (a.length >= 10 && b.length >= 30) return { rel: Math.min(1.8, Math.max(0.6, tmed(a) / tmed(b))), lab: tries[i][1], n: a.length };
      }
      return null;
    }
    // 査定β版だけの参考：市街化調整区域の立地補正。範囲内の調整区域の土地の単価 ÷ その市区の土地の単価（調整区域を除く）を、
    // 相場マップの立地補正と同じ式（0.6〜1.8倍に収める・間取りごとの指数）で家賃にかける。家賃の統計に調整区域の区分は無いため、売買の差からの推計
    function choseiRel(rows, cityRows) {
      if (!rows || !cityRows) return null;
      var a = rows.filter(function (r) { return r.type === "宅地(土地)" && r.unit > 0 && r.cp === "調整区域"; }).map(function (r) { return r.unit; });
      var b = cityRows.filter(function (r) { return r.type === "宅地(土地)" && r.unit > 0 && r.cp !== "調整区域"; }).map(function (r) { return r.unit; });
      if (a.length < 10 || b.length < 30) return { short: true, n: a.length };
      var raw = tmed(a) / tmed(b);
      return { rel: Math.min(1.8, Math.max(0.6, raw)), raw: raw, lab: "市街化調整区域の土地の面積あたり", n: a.length, clamped: raw < 0.6 || raw > 1.8 };
    }
    // 査定β版だけ：バス便の判定。範囲内の取引のうち、最寄駅まで徒歩30分以上（国のデータの「30分〜60分」以上）の割合
    function busShare(rows) {
      var known = (rows || []).filter(function (r) { return r.walk != null && r.walk > 0; });
      if (known.length < 20) return null;
      var far = known.filter(function (r) { return r.walk >= 30; }), st = {};
      known.forEach(function (r) { if (r.station) st[r.station] = (st[r.station] || 0) + 1; });
      return { share: far.length / known.length, n: known.length, far: far.length, stations: Object.keys(st).sort(function (a, b) { return st[b] - st[a]; }).slice(0, 3) };
    }
    // 査定β版だけ：バス便の目安。駅近の募集相場に合わせる係数（地域係数）をかけず、
    // 国の統計（市区・2023年・入居中の貸家を含む中央値）に、範囲の戸建（土地と建物）の売買単価 ÷ 市区の戸建の単価を、立地補正と同じ指数でかける
    function houseRel(rows, cityRows, code) {
      var pick = function (rs) { return rs.filter(function (r) { return r.type === "宅地(土地と建物)" && r.unit > 0 && r.cp !== "調整区域"; }).map(function (r) { return r.unit; }); };
      var a = pick((rows || []).filter(function (r) { return r.city === code; })), b = pick(cityRows || []);
      if (a.length < 10 || b.length < 30) return null;
      var raw = tmed(a) / tmed(b);
      return { rel: Math.min(1.8, Math.max(0.4, raw)), raw: raw, n: a.length };
    }
    function estimateBus(code, ctx) {
      var r = cityOf(code); if (!r || !RCO) return null;
      var v = r.d.v; if (!v["00"]) return null;
      var H = ctx ? houseRel(ctx.rows, ctx.cityRows, code) : null, rel = H ? H.rel : 1;
      var PV = (RC.c[code.slice(0, 2) + "000"] || {}).v || {}, NV = (RC.c["00000"] || {}).v || {};
      var cell = function (b, a) {
        var x = v[String(b) + a];
        if (b === 0 || (x && x[0] >= RENT_LOCAL)) return x ? { x: x, ratio: 1 } : null;
        var base = v["0" + a]; if (!base || base[0] < RENT_FEW) return null;
        var Ws = [PV, NV];
        for (var i = 0; i < Ws.length; i++) { var W = Ws[i], xb = W[String(b) + a], x0 = W["0" + a]; if (xb && x0 && xb[0] >= RENT_FEW && x0[3] > 0) return { x: base, ratio: xb[3] / x0[3], borrow: true }; }
        return null;
      };
      var cols = KINDS.map(function (k) {
        var b = k[0], prev = null;
        return RENT_G.map(function (_, g) {
          var c = cell(b, g + 1); if (!c) { prev = null; return null; }
          var m = c.ratio * Math.pow(rel, RCO.g[g].beta), x = c.x, low = prev != null && g > 0 ? prev * RENT_STEP[g - 1] : 0, up = x[3] * m < low;
          if (up) m = low / x[3];
          prev = x[3] * m;
          return { v: x[3] * m, lo: x[2] * m, hi: x[4] * m, borrow: !!c.borrow, up: up };
        });
      });
      return { H: H, cols: cols };
    }
    var RANK = null;
    function rankOf(code) {
      if (!RANK) {
        var ks = Object.keys(RC.c).filter(function (k) { return !/000$/.test(k) && RC.c[k].v && RC.c[k].v["00"]; }), names = ks.map(function (k) { return RC.c[k].name; });
        var list = ks.filter(function (k) { var n = RC.c[k].name; return !(/市$/.test(n) && names.some(function (m) { return m !== n && m.indexOf(n) === 0; })); })
          .map(function (k) { var n = RC.c[k].name, m = /^(.+?市).+区$/.exec(n); return { k: k, n: RC.c[k].v["00"][0], pref: k.slice(0, 2), grp: m ? m[1] : (+k >= 13101 && +k <= 13123 ? "東京23区" : null) }; })
          .sort(function (a, b) { return b.n - a.n; });
        var pos = function (arr, x) { return [arr.indexOf(x) + 1, arr.length]; };
        RANK = {};
        list.forEach(function (x) {
          var P = list.filter(function (y) { return y.pref === x.pref; }), G = x.grp ? list.filter(function (y) { return y.grp === x.grp && y.pref === x.pref; }) : null;
          RANK[x.k] = { nat: pos(list, x), pref: pos(P, x), grp: G ? pos(G, x).concat(x.grp) : null };
        });
      }
      return RANK[code] || null;
    }

    // code：市区町村コード、ctx：{ rows: 範囲の取引, cityRows: その市区の全取引 }（無ければ立地補正なし）
    // 戻り値：{ name, pref, reg, P, cols[建て方][間取り] = { v, lo, hi, borrow, up } | null, borrowed, lifted, demand, rank }
    function estimate(code, ctx, cityName) {
      var r = cityOf(code); if (!r) return null;
      var v = r.d.v, all = v["00"], A = areaOf(code), reg = A ? (A.local ? "地方" : A.name) : "地方";
      var name = r.pref ? (cityName || code) + "（統計表にないため" + r.label + "の数値）" : r.label;
      var out = { code: code, name: name, label: r.label, pref: r.pref, reg: reg, local: !!(A && A.local), P: null, cols: null, borrowed: false, lifted: false, demand: null, rank: null, noCoef: !RCO };
      if (!all || !RCO) return out;
      var P = ctx ? (ctx.P !== undefined ? ctx.P : placeRel(ctx.rows, ctx.cityRows, code)) : null, rel = P ? P.rel : 1;
      out.P = P;
      out.coefRef = !RCO.g[0].k[reg];
      // kk：建て方ごとの補正（SUUMO のマンション・アパートの相場に合わせた倍率。無ければ1）
      // city：SUUMO の相場を見た市区だけの補正（その市区のマンション・アパートの相場に合わせた倍率）。全建て方・一戸建は2つの平均
      var CF = RCO.city && RCO.city[code];
      var cityF = function (g, b) {
        if (!CF) return 1;
        var f = function (k) { return CF[k] && CF[k][g] ? CF[k][g] : null; }, a = f("4"), w = f("3");
        if (b === 4) return a || 1; if (b === 3) return w || 1;
        return a && w ? Math.sqrt(a * w) : (a || w || 1);
      };
      out.cityFit = !!CF;
      var fac = function (g, b) { var kk = RCO.g[g].kk && RCO.g[g].kk[reg], t = kk && kk[String(b)] || 1; return coefK(reg, g) * t * cityF(g, b) * Math.pow(rel, RCO.g[g].beta); };
      var PV = (RC.c[code.slice(0, 2) + "000"] || {}).v || {}, NV = (RC.c["00000"] || {}).v || {};
      var cell = function (b, a) {
        var x = v[String(b) + a];
        if (b === 0 || (x && x[0] >= RENT_LOCAL)) return x ? { x: x, ratio: 1 } : null;
        var base = v["0" + a]; if (!base || base[0] < RENT_FEW) return null;
        var Ws = [PV, NV];
        for (var i = 0; i < Ws.length; i++) {
          var W = Ws[i], xb = W[String(b) + a], x0 = W["0" + a];
          if (xb && x0 && xb[0] >= RENT_FEW && x0[3] > 0) { out.borrowed = true; return { x: base, ratio: xb[3] / x0[3], n: x ? x[0] : 0, borrow: W === PV ? "県" : "全国" }; }
        }
        return null;
      };
      out.cols = KINDS.map(function (k) {
        var b = k[0], prev = null;
        return RENT_G.map(function (_, g) {
          var c = cell(b, g + 1), f = fac(g, b); if (!c || !f) { prev = null; return null; }
          var m = f * c.ratio, x = c.x, low = prev != null && g > 0 ? prev * RENT_STEP[g - 1] : 0, up = x[3] * m < low;
          if (up) { m = low / x[3]; out.lifted = true; }
          prev = x[3] * m;
          return { v: x[3] * m, lo: x[2] * m, hi: x[4] * m, borrow: !!c.borrow, up: up, n: c.borrow ? c.n : x[0] };
        });
      });
      // 賃貸需要：民営借家に住む世帯の数
      var cnt = function (b, a) { var x = v[String(b) + a]; return x && x[0] ? x[0] : 0; };
      var dk = [[0, "全体"], [4, "RC・S造等"], [3, "木造アパート"], [1, "一戸建"]];
      out.demand = { kinds: dk.map(function (k) { return k[1]; }),
        rows: RENT_G.map(function (x, g) { return [x[0], x[1], dk.map(function (k) { return cnt(k[0], g + 1); })]; })
          .concat([["広い住宅", "100㎡以上", dk.map(function (k) { return cnt(k[0], 5) + cnt(k[0], 6); })], ["合計", "", dk.map(function (k) { return cnt(k[0], 0); })]]) };
      out.rank = r.pref ? null : rankOf(code);
      return out;
    }
    return { estimate: estimate, estimateBus: estimateBus, busShare: busShare, houseRel: houseRel, choseiRel: choseiRel, cityOf: cityOf, areaOf: areaOf, placeRel: placeRel, RC: RC, RF: RF, RCO: RCO };
  }

  var API = { make: make, RENT_STEP: RENT_STEP, RENT_LOCAL: RENT_LOCAL, RENT_G: RENT_G, KINDS: KINDS };
  if (isNode) module.exports = API; else root.SateiRent = API;
})(typeof window !== "undefined" ? window : globalThis);
