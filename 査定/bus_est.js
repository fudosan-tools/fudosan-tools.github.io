// 交通（駅・バス）の目安（2026-12-05）
// 駅：国土数値情報（鉄道データ）の駅の地点まで、地理院の道路の線で道のりを出す（相場マップの walkroute.js を使う）。
// バス：国土数値情報（バス停留所 P11-22・バスルート N07-22）を相場マップ試作/scripts/build_bus.py で前もって計算したもの。
//   バス停ごとに「系統 → 行く駅 → バスの網の上の道のり（km）」が入っている。本数は国の公開データ（2022年）に入っていない。
// 乗車時間の目安：道のり÷時速15km〜時速9km（5kmをこえる分は時速40km〜25km）。こすずめ号（小雀浄水場前→大船駅東口）の時刻表で、網の道のり3.2kmが18〜19分（約時速10km）。
//   網の上の最短の道のりなので、遠回りの系統（循環など）や朝の渋滞では長くなる。
// 徒歩の分数：道のり80mを1分とし、1分未満は切り上げ（不動産の表示に関する公正競争規約施行規則 第9条(9)）。
(function (root) {
  var SPEED_FAST = 15, SPEED_SLOW = 9, NEAR_KM = 5, FAR_FAST = 40, FAR_SLOW = 25;      // km/h
  var STOP_MAX_M = 1000, STATION_MAX_M = 3000;
  function meters(lat1, lng1, lat2, lng2) { return Math.hypot((lat1 - lat2) * 110940, (lng1 - lng2) * 111320 * Math.cos(lat1 * Math.PI / 180)); }
  function walkMin(m) { return Math.max(1, Math.ceil(m / 80)); }
  function ride(km) {
    if (km == null) return null;
    if (km === 0) return [0, 0];
    // 5kmをこえる分は郊外の道として時速40km〜25kmで足す（長い路線は止まる所が少なく速いため。目安）
    var a = Math.min(km, NEAR_KM), b = Math.max(0, km - NEAR_KM);
    return [Math.max(1, Math.round((a / SPEED_FAST + b / FAR_FAST) * 60)), Math.max(1, Math.ceil((a / SPEED_SLOW + b / FAR_SLOW) * 60))];
  }
  // datas：SATEI_BUS の県ごとのデータの配列。近いバス停（同じ名前・同じ会社は1つ）を近い順に。
  // 近い3つに、まだ出ていない駅へ行くバス停（1km以内）を足して、5つまで。
  function nearStops(datas, lat, lng, maxM) {
    maxM = maxM || STOP_MAX_M;
    var c = [];
    datas.forEach(function (D) {
      if (!D || !D.s) return;
      var M = D.meta;
      D.s.forEach(function (s) {
        var d = meters(lat, lng, s[1], s[2]); if (d > maxM) return;
        c.push({ name: s[0], lat: s[1], lng: s[2], op: M.ops[s[3]], d: d,
          go: s[4].map(function (g) { return { sta: M.stations[g[0]], km: g[1], routes: g[2].map(function (i) { return M.routes[i]; }) }; }) });
      });
    });
    c.sort(function (a, b) { return a.d - b.d; });
    var seen = {}, u = [];
    c.forEach(function (s) { var k = s.name + "|" + s.op; if (!seen[k]) { seen[k] = 1; u.push(s); } });
    var out = u.slice(0, 3), stas = {};
    out.forEach(function (s) { s.go.forEach(function (g) { stas[g.sta] = 1; }); });
    for (var i = 3; i < u.length && out.length < 5; i++) {
      if (u[i].go.some(function (g) { return !stas[g.sta]; })) { out.push(u[i]); u[i].go.forEach(function (g) { stas[g.sta] = 1; }); }
    }
    return out;
  }
  // H：SOUBA_STATIONS.h（[名前, 緯度, 経度, 路線]）。近い駅を3つまで
  function nearStations(H, lat, lng, maxM) {
    maxM = maxM || STATION_MAX_M;
    return (H || []).map(function (h) { return { name: h[0], lat: h[1], lng: h[2], lines: h[3], d: meters(lat, lng, h[1], h[2]) }; })
      .filter(function (s) { return s.d <= maxM; }).sort(function (a, b) { return a.d - b.d; }).slice(0, 3);
  }
  // 会社名を短く（「神奈川中央交通（株）」→「神奈川中央交通」）
  function opShort(op) { return String(op || "").replace(/（株）|\(株\)|株式会社|（有）|（一社）|（同）/g, "").trim(); }
  // バス停からの、いちばん早く着く駅（乗車時間の目安の速い方で比べる）
  function bestGo(stop) {
    var g = stop.go.filter(function (x) { return x.km != null; }).sort(function (a, b) { return a.km - b.km; });
    return g[0] || null;
  }
  var api = { meters: meters, walkMin: walkMin, ride: ride, nearStops: nearStops, nearStations: nearStations, opShort: opShort, bestGo: bestGo,
    SPEED_FAST: SPEED_FAST, SPEED_SLOW: SPEED_SLOW, NEAR_KM: NEAR_KM, FAR_FAST: FAR_FAST, FAR_SLOW: FAR_SLOW, STOP_MAX_M: STOP_MAX_M };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.BUS_EST = api;
})(typeof window !== "undefined" ? window : this);
