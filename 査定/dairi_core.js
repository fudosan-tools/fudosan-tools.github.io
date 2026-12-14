/* 代理査定の計算（出口からさかのぼる型）。
 * ここには「計算のしかた」だけを書く。必要利回り・修繕・諸経費・利益などの数字は
 * 設定表（機密。ネットの公開ファイルには置かない）から受け取る。
 * compute(input, S) → { area, kindKey, income, land, pick, notes }
 * 金額はすべて万円。利回りは小数（0.13＝13%）。
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DairiCore = factory();
})(this, function () {
  "use strict";
  var TSUBO = 3.305785;
  var SHUTOKEN = ["東京都", "神奈川県", "埼玉県", "千葉県"];
  // 政令市（首都圏の4都県をのぞく）と、県庁所在地を「政令市・地方の中核」に入れる
  var SEIREI = ["札幌市", "仙台市", "新潟市", "静岡市", "浜松市", "名古屋市", "京都市", "大阪市", "堺市", "神戸市", "岡山市", "広島市", "北九州市", "福岡市", "熊本市",
    "青森市", "盛岡市", "秋田市", "山形市", "福島市", "水戸市", "宇都宮市", "前橋市", "富山市", "金沢市", "福井市", "甲府市", "長野市", "岐阜市", "津市", "大津市",
    "奈良市", "和歌山市", "鳥取市", "松江市", "山口市", "徳島市", "高松市", "松山市", "高知市", "佐賀市", "長崎市", "大分市", "宮崎市", "鹿児島市", "那覇市"];

  function areaOf(pref, city) {
    city = String(city || "");
    if (pref === "東京都" && /区$/.test(city) && !/^(大島|八丈|三宅)/.test(city)) return "tokyo23";
    if (SHUTOKEN.indexOf(pref) >= 0) return "shutoken";
    var base = city.replace(/^(.+?市).*$/, "$1");
    if (SEIREI.indexOf(base) >= 0) return "seirei";
    return "chiho";
  }

  // 種別の言葉 → 設定表の種別
  function kindKeyOf(inp) {
    var k = String(inp.kind || "");
    var z = String(inp.zoning || "");
    if (/調整/.test(z)) return "chosei";
    if (/非線引/.test(z)) return "hisenbiki";
    if (/再建|再建築不可|再建不/.test(k) || inp.saikenchikuFuka) return "saikenchikuFuka";
    if (/底地/.test(k)) return "sokochi";
    if (/借地/.test(k)) return "shakuchi";
    if (/持分/.test(k)) return "mochibun";
    if (/区分|マンション\(区分\)|ワンルーム/.test(k)) return "kubun";
    if (/戸建|一戸建|古家/.test(k)) return "kodate";
    if (/ビル|店舗|事務所/.test(k)) return "building";
    if (/マンション|RC|ＲＣ/.test(k)) return "mansion";
    if (/アパート|AP|共同住宅/.test(k)) return /RC|ＲＣ|鉄筋|SRC/.test(String(inp.structure || "")) ? "mansion" : "apart";
    if (/土地|更地/.test(k)) return "land";
    return "kodate";
  }

  var ORDER = { tokyo23: ["tokyo23", "shutoken"], shutoken: ["shutoken", "tokyo23", "seirei"], seirei: ["seirei", "shutoken", "chiho"], chiho: ["chiho", "seirei"] };
  function pickYield(S, key, area) {
    var t = S.yield[key];
    if (!t) return null;
    if (t.all && t.all.end) return { y: t.all.end, from: "all", rules: t.all.rules || [] };
    var order = ORDER[area] || [area];
    for (var i = 0; i < order.length; i++) {
      var c = t[order[i]];
      if (c && c.end && c.end.v != null) return { y: c.end, from: order[i], rules: c.rules || [], borrowed: order[i] !== area };
    }
    return null;
  }

  function bandCost(S, exit) {
    var B = S.costs.bandsByExit;
    for (var i = 0; i < B.bands.length; i++) {
      if (exit <= B.bands[i].upTo) {
        if (B.bands[i].cost && B.bands[i].cost.v != null) return { v: B.bands[i].cost.v, how: "販売想定" + B.bands[i].upTo + "万円までの帯" };
        break;
      }
    }
    return { v: Math.round(exit * B.rateFallback.v), how: "販売想定×" + Math.round(B.rateFallback.v * 100) + "%" };
  }

  // 築年数（西暦の築年から）
  function ageOf(inp) { return inp.builtYear ? (inp.asOfYear || new Date().getFullYear()) - inp.builtYear : null; }
  function isRC(inp) { return /RC|ＲＣ|鉄筋|SRC/.test(String(inp.structure || "")); }
  function hasFlag(inp, k) { return (inp.flags || []).indexOf(k) >= 0; }

  // 実質利回りで見るか・経費率（大きい一棟だけ）
  function netOf(S, inp, kindKey, grossEnd) {
    var R = S.risk || {}, std = S.costs.runningCost.unknownRate.v;
    var big = kindKey === "building" || kindKey === "mansion" || (kindKey === "apart" && grossEnd >= (R.bigApartFrom || 5000));
    if (!big) return null;
    if (inp.expenseRate != null) return { rate: inp.expenseRate, std: std, how: "入力の経費率" };
    var rate = std, how = "ふつうの経費率" + Math.round(std * 100) + "%";
    var age = ageOf(inp);
    if (isRC(inp) && age != null && age >= (R.rcOldAge || 30)) { rate += (R.rcOldExpenseAdd || 0); how += "＋RC築" + age + "年（管理・修繕積立・大規模修繕）" + Math.round((R.rcOldExpenseAdd || 0) * 100) + "%"; }
    return { rate: rate, std: std, how: how };
  }

  // 利益：販売価格（エンド出口）の2割が基本。リスクがあるほど厳しく（多く）見る
  function profitOf(S, exit, area, kindKey, jitsuju, inp) {
    inp = inp || {};
    var R = S.risk || {}, T = S.profit.tiers, t, i;
    for (i = 0; i < T.length; i++) {
      t = T[i];
      if (t.key === "kubunJitsuju" && kindKey === "kubun" && jitsuju) return { v: t.fixed.v, how: t["if"] + "：" + t.fixed.v + "万円", risks: [] };
      if (t.key === "small" && exit < 1000) return { v: t.fixed.v, how: t["if"] + "：" + t.fixed.v + "万円", risks: [] };
    }
    var rate = R.baseRate != null ? R.baseRate : 0.2, risks = [];
    (R.adds || []).forEach(function (a) {
      var hit = false, age = ageOf(inp);
      if (a.key === "loanHard") hit = exit > (a.over || 3000) && (area === "chiho" || area === "seirei" || hasFlag(inp, "kizonFutekikaku") || hasFlag(inp, "nonbankOnly"));
      if (a.key === "chihoBig") hit = area === "chiho" && exit > (a.over || 5000);
      if (a.key === "rcOld") hit = isRC(inp) && age != null && age >= (a.age || 35) && /mansion|building|kubun/.test(kindKey);
      if (a.key === "kizon") hit = hasFlag(inp, "kizonFutekikaku");
      if (hit) { rate += a.add; risks.push(a.label + " +" + Math.round(a.add * 100) + "%"); }
    });
    if (R.maxRate) rate = Math.min(rate, R.maxRate);
    return { v: Math.round(exit * rate), rate: rate, how: "販売価格×" + Math.round(rate * 100) + "%" + (risks.length ? "（" + risks.join("・") + "）" : ""), risks: risks };
  }

  function repairOf(S, inp, kindKey) {
    var R = S.repair, st = String(inp.status || ""), bt = (inp.bldgM2 || 0) / TSUBO;
    if (inp.repairMan != null) return { v: inp.repairMan, how: "入力の値" };
    if (/満室|OC|オーナーチェンジ|賃貸中|原状回復/.test(st) && !/空/.test(st)) return { v: 0, how: R.zeroWhen.label };
    if (kindKey === "kodate" || kindKey === "saikenchikuFuka" || kindKey === "chosei" || kindKey === "hisenbiki" || kindKey === "shakuchi") {
      if (bt > 0) return { v: Math.round(bt * R.kodate.perTsuboNobeyuka.v), how: "延床" + bt.toFixed(1) + "坪×" + R.kodate.perTsuboNobeyuka.v + "万円" };
      return { v: R.kodate.lumpSumNoPhoto.v, how: "写真・面積なしの概算" };
    }
    if (kindKey === "apart" || kindKey === "mansion" || kindKey === "building") {
      if (/全空|空室/.test(st) && inp.bldgM2) return { v: Math.round(inp.bldgM2 * 0.85 * R.ittou.kushitsuPerM2.v), how: "空室の専有（延床×0.85）×" + R.ittou.kushitsuPerM2.v + "万円/㎡" };
      return { v: R.ittou.apartTypical.v, how: "一棟の空室の原状回復の目安" };
    }
    if (kindKey === "kubun") {
      if (/空/.test(st) && inp.bldgM2) return { v: Math.round(inp.bldgM2 / TSUBO * R.kubun.jitsujuPerTsubo.v), how: "専有坪×" + R.kubun.jitsujuPerTsubo.v + "万円" };
      return { v: 0, how: "賃貸中" };
    }
    return { v: 0, how: "" };
  }

  function demolishOf(S, inp) {
    if (!inp.bldgM2) return { v: 0, how: "建物なし" };
    var D = S.demolish.perTsubo, s = String(inp.structure || "");
    var u = /RC|ＲＣ|鉄筋/.test(s) ? D.rc.v : D.general.v;
    return { v: Math.round(inp.bldgM2 / TSUBO * u), how: "延床" + (inp.bldgM2 / TSUBO).toFixed(1) + "坪×" + u + "万円" };
  }

  function compute(inp, S) {
    var area = inp.area || areaOf(inp.pref, inp.city);
    var kindKey = inp.kindKey || kindKeyOf(inp);
    var out = { area: area, areaLabel: (S.areaRules.classes[area] || {}).label, kindKey: kindKey, kindLabel: (S.yield[kindKey] || {}).label || "土地", income: null, land: null, pick: null, notes: [] };

    // ---- 収益（賃料 ÷ 必要利回り）
    var rent = inp.rentEstMan != null ? inp.rentEstMan : inp.rentNowMan;
    var py = kindKey === "land" ? null : pickYield(S, kindKey, area);
    if (rent > 0 && py) {
      var y = py.y.v, adds = [];
      (inp.flags || []).forEach(function (f) {
        S.yieldAdj.forEach(function (a) {
          if (a.key !== f) return;
          if (a.type === "add" && a.add) { y += a.add.v; adds.push(a.label + " +" + (a.add.v * 100).toFixed(1) + "%"); }
          if (a.type === "floor" && a.floor != null) { var fv = a.floor.v != null ? a.floor.v : a.floor; if (y < fv) { y = fv; adds.push(a.label + "：下限" + (fv * 100).toFixed(1) + "%"); } }
        });
      });
      var annual = rent * 12;
      if (kindKey === "shakuchi" && inp.chidaiMan) annual -= inp.chidaiMan * 12;
      if (kindKey === "kubun" && inp.kanriMan) annual -= inp.kanriMan * 12;
      // 大きい一棟（ビル・RCマンション・大きいアパート）は実質利回り（経費を引いた手取り÷実質の必要利回り）で見る。
      // 表の必要利回りは「ふつうの経費率」の物件の表面利回りとみなし、実質＝表面×(1−ふつうの経費率)。
      // 経費が重い物件（RCの築古＝管理・修繕積立・大規模修繕）は手取りが減るので、そのぶん出口が下がる。
      var net = netOf(S, inp, kindKey, annual / y), grossEnd = annual / y, noi = null, yNet = null;
      if (net) { noi = annual * (1 - net.rate); yNet = y * (1 - net.std); grossEnd = noi / yNet; }
      var rep = repairOf(S, inp, kindKey);
      // ①エンド出口＝賃料×12÷必要利回り−修繕（エンドの投資家は修繕を厳しく見るので、修繕を引いたところをエンドの出口にする）
      var end = Math.round(grossEnd - rep.v);
      // ②業者に売れる値段＝①−諸経費−利益（業者がさらに転売する分）。うちの仕入れはこの値段以下でまとめる
      var cost = bandCost(S, end), prof = profitOf(S, end, area, kindKey, false, inp);
      var gyo = end - cost.v - prof.v;
      var shiire = gyo;
      if (kindKey === "chosei" && S.yield.chosei.priceCap) shiire = Math.min(shiire, S.yield.chosei.priceCap.v);
      out.income = { rentMan: rent, annualMan: Math.round(annual * 10) / 10, yield: y, yieldBase: py.y, yieldFrom: py.from, yieldBorrowed: !!py.borrowed, yieldAdds: adds,
        net: net ? { rate: net.rate, std: net.std, how: net.how, noiMan: Math.round(noi * 10) / 10, yNet: yNet } : null,
        grossEndMan: Math.round(grossEnd), repair: rep, endMan: end, cost: cost, profit: prof, gyoshaMan: gyo, shiireMan: Math.max(shiire, 0), minus: shiire < 0, rules: py.rules };
    } else if (kindKey !== "land") {
      out.notes.push(rent > 0 ? "この種別・地域の必要利回りが設定表に無い" : "賃料が無いので収益の計算をしていない");
    }

    // ---- 土地（実勢＝成約坪単価×有効坪）
    if (inp.landTsuboMan > 0 && inp.landM2 > 0 && kindKey !== "saikenchikuFuka" && kindKey !== "chosei" && kindKey !== "kubun") {
      var tsubo = (inp.yukoM2 || inp.landM2) / TSUBO;
      var jissei = Math.round(inp.landTsuboMan * tsubo);
      var kk = 1, kkLabel = "";
      (inp.landConds || []).forEach(function (c) {
        S.landKakeme.conditions.forEach(function (x) { if (x.key === c && x.v < kk) { kk = x.v; kkLabel = x.label; } });
      });
      var base = Math.round(jissei * kk);
      var dem = inp.keepBldg ? { v: 0, how: "建物を使う" } : demolishOf(S, inp);
      var sok = S.costs.sokuryo.v;
      var lend = base - dem.v - sok;   // ①エンド出口（土地として：実勢−解体−測量）
      var lcost = bandCost(S, lend), lprof = profitOf(S, lend, area, "land", false, inp);
      var lgyo = lend - lcost.v - lprof.v;   // ②業者に売れる値段
      out.land = { tsubo: Math.round(tsubo * 10) / 10, tsuboMan: inp.landTsuboMan, jisseiMan: jissei, kakeme: kk, kakemeLabel: kkLabel, baseMan: base, demolish: dem, sokuryoMan: sok,
        endMan: lend, cost: lcost, profit: lprof, gyoshaMan: lgyo, oroshiMan: Math.round(jissei * S.landKakeme.gyoshaOroshi.v), shiireMan: Math.max(lgyo, 0) };
    }

    // ---- どちらで見るか（高い方。再建不・調整区域・区分は収益）
    var a = out.income, b = out.land;
    if (a && b) out.pick = a.shiireMan >= b.shiireMan ? "income" : "land";
    else out.pick = a ? "income" : b ? "land" : null;
    var P = out.pick && out[out.pick];
    if (P) {
      out.shiireMan = P.shiireMan;
      out.endMan = P.endMan;
      out.gyoshaMan = P.gyoshaMan;
    }
    if (py && py.borrowed) out.notes.push("必要利回りは近い地域（" + py.from + "）の値を借りた");
    return out;
  }

  return { compute: compute, areaOf: areaOf, kindKeyOf: kindKeyOf, TSUBO: TSUBO };
});
