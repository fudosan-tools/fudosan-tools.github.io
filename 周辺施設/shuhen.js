/* 周辺施設（2026-12-17）
   調べる地点の周り（既定 1km）の生活利便施設と嫌悪施設を集め、距離の一覧と地図にする。査定β・墓地アプリで共通に使う部品。
   データ：
     ・学校・医療機関 … 国土数値情報（学校 P29 2023年度・医療機関 P04 2020年度、CC BY 4.0）を 2次メッシュごとに加工した data/*.js
     ・それ以外       … OpenStreetMap（Geofabrik の日本のデータを make_osm.py で月1回加工した data_osm/*.js。読めないときだけ Overpass API でその場で取得。ODbL・© OpenStreetMap contributors）
   距離：嫌悪施設は直線距離（敷地の形があれば敷地の端まで）。生活利便施設の最寄りは、地理院の道路データで道のりも出す（WALK があるとき）。
   注記：RULES の条件（施設の種類と距離）に当たると、裁判例・自治体の基準・税の取扱いを書き添える。告知の要否は判断しない。 */
window.SHUHEN = (function () {
  "use strict";
  var GROUPS = [
    { g: "edu", l: "教育" }, { g: "kid", l: "保育・幼児教育" }, { g: "med", l: "医療" },
    { g: "shop", l: "買い物" }, { g: "pub", l: "公共・公園" }, { g: "ken", l: "嫌悪施設・環境" }
  ];
  var KINDS = {
    es: { g: "edu", l: "小学校" }, js: { g: "edu", l: "中学校" }, gs: { g: "edu", l: "義務教育学校" }, hs: { g: "edu", l: "高等学校" },
    un: { g: "edu", l: "大学・短大・高専" }, ss: { g: "edu", l: "特別支援学校" },
    kg: { g: "kid", l: "幼稚園" }, kc: { g: "kid", l: "認定こども園" }, nu: { g: "kid", l: "保育所" },
    hp: { g: "med", l: "病院" }, cl: { g: "med", l: "診療所" }, dc: { g: "med", l: "歯科診療所" }, ph: { g: "med", l: "薬局" },
    su: { g: "shop", l: "スーパー" }, cv: { g: "shop", l: "コンビニ" }, dr: { g: "shop", l: "ドラッグストア" }, ml: { g: "shop", l: "商業施設・百貨店" },
    pf: { g: "pub", l: "郵便局" }, bk: { g: "pub", l: "銀行" }, gv: { g: "pub", l: "役所" }, po: { g: "pub", l: "警察署・交番" },
    lb: { g: "pub", l: "図書館" }, pk: { g: "pub", l: "公園" },
    cm: { g: "ken", l: "墓地・霊園" }, cr: { g: "ken", l: "火葬場" }, fh: { g: "ken", l: "葬儀場・斎場" }, wi: { g: "ken", l: "ごみ処理施設" },
    sw: { g: "ken", l: "下水・し尿処理場" }, fu: { g: "ken", l: "ガソリンスタンド" }, pl: { g: "ken", l: "高圧送電線" }
  };
  var ORDER = Object.keys(KINDS);
  // 生活利便施設で道のりを出す種類（最寄り1件ずつ）
  var WALK_KINDS = ["es", "js", "gs", "kg", "kc", "nu", "hp", "cl", "su", "cv", "dr", "pf", "bk", "gv", "po", "pk", "lb"];
  // 嫌悪施設の書き添え（裁判例・自治体の基準・税の取扱い）。max は直線距離（m）。告知の要否の判断ではなく、照らし合わせの材料
  // area：住所がこの形に当たるときだけ（自治体の基準）。not：除く住所。cls：alert＝争いになった・減額の例、caution＝基準の距離の内側、info＝参考
  // 条例の距離は「新しく作るとき」の基準で、今ある施設の告知の要否を決めるものではない（文の頭に「新設の基準（参考）」と書く）
  var KA_OWN = /横浜市|川崎市|相模原市|横須賀市|藤沢市|茅ヶ崎市|茅ケ崎市|寒川町/;
  var RULES = [
    // 墓地
    { k: ["cm"], max: 30, cls: "alert", t: "墓地に接する宅地は相続税評価で10%減の対象となりうるが、道路向かい約25m・里道（幅2.5m）を隔てる例は取引価格への影響なしとして否認された（裁決R4.9.20・R3.8.30）。", src: "国税庁 タックスアンサー No.4617／裁決例の解説（健美家・税研）", url: "https://www.nta.go.jp/taxes/shiraberu/taxanswer/hyoka/4617.htm" },
    { k: ["cm"], max: 110, area: /横浜市/, cls: "caution", t: "新設の基準（参考）：横浜市条例は土葬墓地の新設に学校・公園・住宅から110m以上を求め、110m以内の住民を周辺住民として手続の対象とする。", src: "横浜市墓地等の経営の許可等に関する条例 第9条・第22条", url: "https://cgi.city.yokohama.lg.jp/somu/reiki/reiki_honbun/g202RG00001692.html" },
    { k: ["cm"], max: 110, area: /川崎市/, cls: "caution", t: "新設の基準（参考）：川崎市条例は土葬墓地の新設に学校・公園・住宅・病院等から110m以上を求める。", src: "川崎市墓地等の経営の許可等に関する条例", url: "https://www.city.kawasaki.jp/350/cmsfiles/contents/0000035/35627/jyourei.pdf" },
    { k: ["cm"], max: 110, area: /藤沢市/, cls: "caution", t: "新設の基準（参考）：藤沢市は焼骨墓地に学校・病院等から110m、土葬墓地に居住建物から110mを求める。", src: "藤沢市「墓地、納骨堂又は火葬場」", url: "https://www.city.fujisawa.kanagawa.jp/seiei/kenko/kenko/kankyo/bochi.html" },
    { k: ["cm"], max: 100, area: /横須賀市/, cls: "caution", t: "新設の基準（参考）：横須賀市条例は学校・病院・福祉施設から100m以内の区域に墓地等の設置を原則認めない。", src: "横須賀市 適正な土地利用の調整に関する条例 第9条", url: "https://www.city.yokosuka.kanagawa.jp/reiki/reiki_honbun/g204RG00001195.html" },
    { k: ["cm"], max: 100, area: /相模原市/, cls: "caution", t: "新設の基準（参考）：相模原市は墓地を学校・病院・人家から50m（土葬は100m）以上離す基準を示している。", src: "相模原市「墓地等の経営について」", url: "https://www.city.sagamihara.kanagawa.jp/kosodate/kenko/1026628/seikatsu/1007460.html" },
    { k: ["cm"], max: 110, area: /神奈川県/, not: KA_OWN, cls: "caution", t: "新設の基準（参考）：神奈川県規則（県所管の地域）は焼骨墓地に学校・病院等から110m、土葬墓地に居住建物から110mを求める。", src: "神奈川県墓地等の経営の許可等に関する条例施行規則 第7条", url: "https://www.pref.kanagawa.jp/documents/26245/bochijoureisikoukisoku_210330.pdf" },
    { k: ["cm"], max: 100, area: /東京都/, cls: "caution", t: "新設の基準（参考）：東京都条例は墓地の新設に住宅・学校・病院・店舗等からおおむね100m以上を求める（焼骨墓地は例外あり）。", src: "東京都 墓地等の構造設備及び管理の基準等に関する条例 第6条", url: "https://www.reiki.metro.tokyo.lg.jp/reiki/reiki_honbun/g101RG00000893.html" },
    { k: ["cm", "cr"], max: 300, area: /大阪市/, cls: "caution", t: "新設の基準（参考）：大阪市細則は学校・病院・人家からおおむね300m以内の墓地・火葬場等を原則許可しない（例外あり）。", src: "大阪市墓地、埋葬等に関する法律施行細則 第8条（最判R5.5.9の引用）", url: "https://www.courts.go.jp/assets/hanrei/hanrei-pdf-92062.pdf" },
    { k: ["cm", "cr"], max: 300, area: /大阪府/, not: /大阪市/, cls: "caution", t: "新設の基準（参考）：大阪府条例は墓地・火葬場を住宅・学校・病院・店舗等から300m以上離すことを基準とする。", src: "大阪府墓地等の経営の許可等に関する条例 第7条（神奈川県の調査報告書の引用）", url: "https://www.pref.kanagawa.jp/documents/22482/776300.pdf" },
    { k: ["cm"], max: 100, area: /京都市/, cls: "info", t: "京都市は距離の数値基準を置かず、墓地の新設時に隣接者とおおむね100m以内の住民への事前説明を求める。", src: "京都市墓地等許可取扱要綱", url: "https://www.city.kyoto.lg.jp/hokenfukushi/cmsfiles/contents/0000256/256599/kyoutoshibochitoukyokatoriatsukaiyoukou.pdf" },
    { k: ["cm"], max: 50, area: /川口市/, cls: "caution", t: "新設の基準（参考）：川口市は2,000㎡以上の墓地の新設に住宅・学校・公園等から50m以上を求めている。", src: "川口市の墓地経営許可基準（行政書士の解説）", url: "https://y-gyosei.net/blog/%E3%80%90%E5%9F%BC%E7%8E%89%E7%9C%8C%E5%B7%9D%E5%8F%A3%E5%B8%82%E3%80%91%E5%A2%93%E5%9C%B0%E3%83%BB%E7%B4%8D%E9%AA%A8%E5%A0%82%E7%AD%89%E3%81%AE%E7%B5%8C%E5%96%B6%E8%A8%B1%E5%8F%AF%E6%89%8B%E7%B6%9A/" },
    // 火葬場
    { k: ["cr"], max: 250, area: /東京都/, cls: "caution", t: "新設の基準（参考）：東京都条例は火葬場の新設に住宅等からおおむね250m以上の離隔を求める。", src: "東京都 墓地等の構造設備及び管理の基準等に関する条例 第10条", url: "https://www.reiki.metro.tokyo.lg.jp/reiki/reiki_honbun/g101RG00000893.html" },
    { k: ["cr"], max: 300, area: /神奈川県/, not: /横浜市|川崎市|相模原市/, cls: "caution", t: "新設の基準（参考）：神奈川県規則（藤沢市も同じ）は火葬場の新設に居住建物から300m以上を求め、300m以内の住民を説明会の対象とする。", src: "神奈川県墓地等の経営の許可等に関する条例施行規則 第4条・第7条", url: "https://www.pref.kanagawa.jp/documents/26245/bochijoureisikoukisoku_210330.pdf" },
    { k: ["cr"], max: 200, area: /川崎市/, cls: "caution", t: "新設の基準（参考）：川崎市条例は火葬場の新設に学校・公園・住宅・病院等から200m以上を求める。", src: "川崎市墓地等の経営の許可等に関する条例", url: "https://www.city.kawasaki.jp/350/cmsfiles/contents/0000035/35627/jyourei.pdf" },
    { k: ["cr"], max: 300, area: /相模原市/, cls: "caution", t: "新設の基準（参考）：相模原市は火葬場を学校・病院・人家から300m以上離す基準を示している。", src: "相模原市「墓地等の経営について」", url: "https://www.city.sagamihara.kanagawa.jp/kosodate/kenko/1026628/seikatsu/1007460.html" },
    { k: ["cr", "wi", "sw"], max: 300, cls: "info", t: "参考：旧建設省の計画標準は、火葬場・汚物処理場・ごみ焼却場の付近300m以内に学校・病院・住宅群・公園がないことを求めた（現在は廃止）。", src: "京都市 審議会資料「施設立地に際しての住宅等との離隔距離の事例等」", url: "https://www.city.kyoto.lg.jp/hokenfukushi/cmsfiles/contents/0000173/173264/03kyorikiseishiryou03.pdf" },
    // 葬儀場
    { k: ["fh"], max: 100, area: /川崎市/, cls: "caution", t: "川崎市要綱は葬祭場の敷地から10m以内を近接住民、100m以内を近隣住民として設置時の説明の対象とする。", src: "川崎市葬祭場等の設置等に関する要綱 第2条", url: "https://www.city.kawasaki.jp/templates/outline/cmsfiles/contents/0000066/66199/sousaizyou-ouinnhaishi.pdf" },
    { k: ["fh"], max: 30, cls: "info", t: "幅15.3mの道路を挟む葬儀場について、近隣住民の目隠し請求と賠償を退けた最高裁判決がある（H22.6.29。売買の説明義務の事件ではない）。", src: "最高裁 平成21(受)1709（RETIO 裁判要旨）", url: "https://www.retio.or.jp/wp-content/uploads/2024/12/980.pdf" },
    // ごみ処理施設
    { k: ["wi"], max: 50, cls: "alert", t: "隣接地の産廃最終処分場の計画を告げずに売った売主業者に、契約取消しと賠償が認められた例がある（東京地判H20.10.15）。", src: "RETIO 78号", url: "https://www.retio.or.jp/wp-content/uploads/2024/11/78-110-1.pdf" },
    { k: ["wi"], max: 1000, cls: "info", t: "近隣の町営焼却場等は、有害物質や受忍限度を超える被害が認められず、瑕疵が否定された例がある（横浜地判H20.3.25）。", src: "RETIO 74号", url: "https://www.retio.or.jp/wp-content/uploads/2024/11/74-128-1.pdf" },
    { k: ["wi"], max: 500, area: /長野県/, cls: "caution", t: "長野県指針は周辺地域の目安を、最終処分場1km・焼却施設500m・積替保管50m・その他200mとする。", src: "長野県「廃棄物の処理施設の設置等に係る指針2」", url: "https://www.pref.nagano.lg.jp/haikibut/kurashi/recycling/haikibutsu/jore/setchi/shishin-02.html" },
    // 下水・し尿処理場
    { k: ["sw"], max: 1000, cls: "info", t: "不動産鑑定評価基準は、汚水処理場等の嫌悪施設への接近の程度を住宅地の価格形成要因に挙げる（距離の数値はない）。", src: "不動産鑑定評価基準 総論第3章", url: "https://www.mlit.go.jp/common/001204035.pdf" },
    // ガソリンスタンド
    { k: ["fu"], max: 100, cls: "info", t: "給油取扱所には、製造所等のような住居10m・学校等30mの保安距離の規定は準用されない。", src: "危険物の規制に関する政令 第9条・第17条", url: "https://laws.e-gov.go.jp/law/334CO0000000306" },
    // 高圧送電線
    { k: ["pl"], max: 30, cls: "alert", t: "送電線の振れ幅が敷地に掛かることを説明しなかった業者に、慰謝料100万円が命じられた例がある（東京地判H27.12.25）。", src: "RETIO 106号", url: "https://www.retio.or.jp/wp-content/uploads/2024/11/106-110.pdf" },
    { k: ["pl"], max: 30, cls: "info", t: "線下に地役権がある宅地は、建築不可なら50%か借地権割合、建築制限なら30%を相続税評価で控除できる。登記の地役権を確認。", src: "財産評価基本通達 25(5)・27-5（国税庁 質疑応答）", url: "https://www.nta.go.jp/law/shitsugi/hyoka/04/31.htm" }
  ];
  // 運営のちがう窓口を3つ同時に聞き、だめなら残りの2つ（公開の窓口は混むと失敗・30秒以上かかることがある）
  var WAVES = [["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"],
    ["https://overpass.kumi.systems/api/interpreter", "https://lz4.overpass-api.de/api/interpreter"]];
  var NAME_RE = "清掃工場|クリーンセンター|清掃センター|ごみ焼却|焼却場|焼却施設|最終処分場|資源循環|水再生センター|浄化センター|下水処理場|水処理センター|し尿|衛生センター|火葬場|斎場";

  // ---------------------------------------------------------------- 距離
  function frame(lat0, lng0) {
    var kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
    return function (lat, lng) { return [(lng - lng0) * kx, (lat - lat0) * ky]; };
  }
  function segD(P, A, B) {
    var dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy, t = L ? ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / L : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(P[0] - A[0] - t * dx, P[1] - A[1] - t * dy);
  }
  function inside(P, ring) {
    var c = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var a = ring[i], b = ring[j];
      if ((a[1] > P[1]) !== (b[1] > P[1]) && P[0] < (b[0] - a[0]) * (P[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  // 線・面の集まり（[[[x,y],...],...]）までの距離。面の中なら 0
  function shapeD(P, lines, areas) {
    var d = Infinity;
    lines.forEach(function (ln) {
      if (areas && ln.length > 3 && ln[0][0] === ln[ln.length - 1][0] && ln[0][1] === ln[ln.length - 1][1] && inside(P, ln)) d = 0;
      for (var i = 1; i < ln.length; i++) d = Math.min(d, segD(P, ln[i - 1], ln[i]));
      if (ln.length === 1) d = Math.min(d, Math.hypot(P[0] - ln[0][0], P[1] - ln[0][1]));
    });
    return d;
  }

  // ---------------------------------------------------------------- 国土数値情報（学校・医療機関）
  function mesh2(lat, lng) {
    var p = Math.floor(lat * 1.5), a = lat * 1.5 - p, u = Math.floor(lng - 100), b = lng - 100 - u;
    return String(p).padStart(2, "0") + String(u).padStart(2, "0") + Math.floor(a * 8) + Math.floor(b * 8);
  }
  function script(src) {
    return new Promise(function (ok, ng) {
      var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = function () { ng(new Error(src + " を読み込めません")); };
      document.head.appendChild(s);
    });
  }
  async function ksj(base, lat, lng, R) {
    if (!window.SHUHEN_INDEX) await script(base + "data/index.js?t=" + Math.floor(Date.now() / 36e5));   // 索引は1時間ごとに読みなおす
    var dlat = R / 110540, dlng = R / (111320 * Math.cos(lat * Math.PI / 180)), keys = {};
    [[-1, -1], [-1, 1], [1, -1], [1, 1], [0, 0]].forEach(function (s) { keys[mesh2(lat + s[0] * dlat, lng + s[1] * dlng)] = 1; });
    var have = {}; window.SHUHEN_INDEX.forEach(function (k) { have[k] = 1; });
    var ks = Object.keys(keys).filter(function (k) { return have[k]; });
    window.SHUHEN_TILES = window.SHUHEN_TILES || {};
    await Promise.all(ks.map(function (k) { return window.SHUHEN_TILES[k] ? null : script(base + "data/" + k + ".js" + (window.SHUHEN_DATA_V ? "?v=" + window.SHUHEN_DATA_V : "")); }));
    var P = frame(lat, lng), out = [];
    ks.forEach(function (k) {
      window.SHUHEN_TILES[k].forEach(function (r) {
        var q = P(r[0], r[1]), d = Math.hypot(q[0], q[1]);
        if (d <= R) out.push({ k: r[2], name: r[3], sub: r[4] || "", lat: r[0], lng: r[1], d: d, src: "ksj" });
      });
    });
    return out;
  }

  // ---------------------------------------------------------------- OpenStreetMap（月1回加工したタイル。make_osm.py）
  // 記録：[id, 種類, 名前, 補足, 形]。形は点 [緯度,経度] か、輪の並び（輪は 緯度×1e5・経度×1e5 の整数の差分）
  function decRing(a) {
    var out = [], la = 0, lo = 0;
    for (var i = 0; i + 1 < a.length; i += 2) { la += a[i]; lo += a[i + 1]; out.push([la / 1e5, lo / 1e5]); }
    return out;
  }
  async function osmTiles(base, lat, lng, R) {
    if (!window.SHUHEN_OSM_INDEX) await script(base + "data_osm/index.js?t=" + Math.floor(Date.now() / 36e5));
    var dlat = R / 110540, dlng = R / (111320 * Math.cos(lat * Math.PI / 180)), keys = {};
    [[-1, -1], [-1, 1], [1, -1], [1, 1], [0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]].forEach(function (s) { keys[mesh2(lat + s[0] * dlat, lng + s[1] * dlng)] = 1; });
    var have = {}; window.SHUHEN_OSM_INDEX.forEach(function (k) { have[k] = 1; });
    var ks = Object.keys(keys).filter(function (k) { return have[k]; });
    window.SHUHEN_OSM = window.SHUHEN_OSM || {};
    await Promise.all(ks.map(function (k) { return window.SHUHEN_OSM[k] ? null : script(base + "data_osm/" + k + ".js?v=" + (window.SHUHEN_OSM_V || "")); }));
    var byId = {}, order = [];
    ks.forEach(function (k) {
      window.SHUHEN_OSM[k].forEach(function (r) {
        var g = r[4], x = byId[r[0]];
        if (!x) { x = byId[r[0]] = { id: r[0], k: r[1], name: r[2], sub: r[3], pt: null, rings: [] }; order.push(x); }
        if (typeof g[0] === "number") x.pt = g;
        else if (r[1] === "pl") g.forEach(function (a) { x.rings.push(decRing(a)); });   // 送電線はメッシュごとの区間をつなぐ
        else if (!x.rings.length) g.forEach(function (a) { x.rings.push(decRing(a)); });  // 敷地はどのメッシュにも同じ形
      });
    });
    var P = frame(lat, lng), out = [], kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540;
    order.forEach(function (x) {
      var lines = x.pt ? [[P(x.pt[0], x.pt[1])]] : x.rings.map(function (r) { return r.map(function (q) { return P(q[0], q[1]); }); });
      var area = x.k !== "pl", d = shapeD([0, 0], lines, area);
      if (!(d <= R)) return;
      var c = x.pt;
      if (!c) {
        var pts = [].concat.apply([], lines), best = pts[0];
        if (x.k === "pl") pts.forEach(function (p) { if (Math.hypot(p[0], p[1]) < Math.hypot(best[0], best[1])) best = p; });
        else { var sx = 0, sy = 0; pts.forEach(function (p) { sx += p[0]; sy += p[1]; }); best = [sx / pts.length, sy / pts.length]; }
        c = [lat + best[1] / ky, lng + best[0] / kx];
      }
      out.push({ k: x.k, name: x.name, sub: x.sub, lat: c[0], lng: c[1], d: d, src: "osm", shape: !x.pt && /^(cm|pk|wi|sw|pl)$/.test(x.k) ? lines : null, area: area && lines.some(function (l) { return l.length > 3; }) });
    });
    return out;
  }

  // ---------------------------------------------------------------- OpenStreetMap（その場で Overpass に聞く。タイルが読めないときの予備）
  function query(lat, lng, R) {
    var a = "(around:" + R + "," + lat.toFixed(6) + "," + lng.toFixed(6) + ")";
    var dlat = (R + 200) / 110540, dlng = (R + 200) / (111320 * Math.cos(lat * Math.PI / 180));
    var bb = [lat - dlat, lng - dlng, lat + dlat, lng + dlng].map(function (v) { return v.toFixed(5); }).join(",");
    return "[out:json][timeout:25];(" +
      "nwr" + a + '[shop~"^(supermarket|convenience|chemist|mall|department_store|funeral_directors)$"];' +
      "nwr" + a + '[amenity~"^(pharmacy|post_office|bank|townhall|police|library|fuel|crematorium|funeral_hall|grave_yard|waste_transfer_station|kindergarten|childcare)$"];' +
      "nwr" + a + "[leisure=park];" +
      "nwr" + a + '[landuse~"^(cemetery|landfill)$"];' +
      "nwr" + a + "[man_made=wastewater_plant];" +
      "nwr" + a + '[name~"' + NAME_RE + '"];' +
      "way" + a + "[power=line];" +
      ");out tags geom(" + bb + ");";
  }
  // 先に正しい答え（JSON）が来た窓口の答えを使う
  function ask(u, body) {
    var ctl = typeof AbortController !== "undefined" ? new AbortController() : null, tm = ctl ? setTimeout(function () { ctl.abort(); }, 50000) : 0;
    return fetch(u, { method: "POST", body: body, headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
      .then(function (s) { clearTimeout(tm); var js = JSON.parse(s); if (!js || !Array.isArray(js.elements) || (js.remark && /error/i.test(js.remark))) throw new Error("答えが不完全"); return js; },
        function (e) { clearTimeout(tm); throw e; });
  }
  function firstOk(ps) {
    return new Promise(function (ok, ng) { var n = ps.length, errs = []; ps.forEach(function (p) { p.then(ok, function (e) { errs.push(e); if (errs.length === n) ng(errs[0]); }); }); });
  }
  var CACHE_KEY = "shuhenOsm.v1", CACHE_DAYS = 7;
  function cacheGet(k) {
    try { var c = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}"), x = c[k]; if (x && Date.now() - x.t < CACHE_DAYS * 864e5) return x.js; } catch (e) {}
    return null;
  }
  function cachePut(k, js) {
    try {
      var c = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}"); c[k] = { t: Date.now(), js: js };
      var ks = Object.keys(c).sort(function (a, b) { return c[b].t - c[a].t; }); ks.slice(8).forEach(function (x) { delete c[x]; });   // 新しい8地点だけ
      localStorage.setItem(CACHE_KEY, JSON.stringify(c));
    } catch (e) { try { localStorage.removeItem(CACHE_KEY); } catch (e2) {} }
  }
  async function overpass(lat, lng, R, fresh) {
    var key = lat.toFixed(5) + "," + lng.toFixed(5) + "," + R;
    if (!fresh) { var hit = cacheGet(key); if (hit) return hit; }
    var body = "data=" + encodeURIComponent(query(lat, lng, R)), last = null;
    // 1回目：3つ同時 → 2つ。全部だめなら 4秒・10秒待って、もう一度（混雑はすぐ空くことが多い）
    var plan = [WAVES[0], WAVES[1], 4000, WAVES[0].concat(WAVES[1]), 10000, WAVES[0].concat(WAVES[1])];
    for (var i = 0; i < plan.length; i++) {
      if (typeof plan[i] === "number") { await new Promise(function (ok) { setTimeout(ok, plan[i]); }); continue; }
      try { var js = await firstOk(plan[i].map(function (u) { return ask(u, body); })); cachePut(key, js); return js; }
      catch (e) { last = e; }
    }
    throw last || new Error("取得できませんでした");
  }
  var BAD_NAME = /(前|入口|入り口|駐車場|通り|線|口|バス停|停留所)$/;
  function classify(t) {
    var am = t.amenity, sh = t.shop, nm = t.name || "";
    if (t.power === "line") return "pl";
    if (am === "crematorium" || /火葬場/.test(nm)) return "cr";
    if (am === "funeral_hall" || sh === "funeral_directors") return "fh";
    if (t.landuse === "cemetery" || am === "grave_yard") return "cm";
    if (am === "waste_transfer_station" || t.landuse === "landfill") return "wi";
    if (t.man_made === "wastewater_plant") return "sw";
    if (sh === "supermarket") return "su";
    if (sh === "convenience") return "cv";
    if (sh === "chemist") return "dr";
    if (sh === "mall" || sh === "department_store") return "ml";
    if (am === "pharmacy") return "ph";
    if (am === "post_office") return "pf";
    if (am === "bank") return "bk";
    if (am === "townhall") return "gv";
    if (am === "police") return "po";
    if (am === "library") return "lb";
    if (am === "fuel") return "fu";
    if (t.leisure === "park") return "pk";
    if (am === "childcare" || (am === "kindergarten" && /保育|ナーサリー|託児/.test(nm) && !/幼稚園|こども園/.test(nm))) return "nu";
    if (am === "kindergarten") return null;   // 幼稚園・こども園は国土数値情報を使う
    // 名前だけで当たったもの（施設の印が無い）：バス停・駐車場などは外す
    if (t.highway || t.public_transport || t.railway || am || sh || BAD_NAME.test(nm)) return null;
    if (/清掃工場|クリーンセンター|清掃センター|ごみ焼却|焼却場|焼却施設|最終処分場|資源循環/.test(nm)) return "wi";
    if (/水再生センター|浄化センター|下水処理場|水処理センター|し尿|衛生センター/.test(nm)) return "sw";
    if (/斎場/.test(nm)) return "fh";
    return null;
  }
  function osmItems(js, lat, lng, R) {
    var P = frame(lat, lng), out = [];
    (js.elements || []).forEach(function (e) {
      var t = e.tags || {}, k = classify(t); if (!k) return;
      if (/廃業|閉店|閉鎖|閉園|跡地?$/.test(t.name || "") || t.disused || t["disused:amenity"] || t["disused:shop"] || t.abandoned) return;   // やめた施設は出さない
      var lines = [], c = null;
      if (e.type === "node") lines = [[P(e.lat, e.lon)]], c = [e.lat, e.lon];
      else if (e.type === "way" && e.geometry) lines = [e.geometry.filter(Boolean).map(function (g) { return P(g.lat, g.lon); })];
      else if (e.type === "relation" && e.members) e.members.forEach(function (m) { if (m.geometry && m.role !== "inner") lines.push(m.geometry.filter(Boolean).map(function (g) { return P(g.lat, g.lon); })); });
      lines = lines.filter(function (l) { return l.length; });
      if (!lines.length) return;
      var area = k !== "pl", d = shapeD([0, 0], lines, area);
      if (!(d <= R)) return;
      if (!c) {   // 地図の印の位置：敷地のいちばん近い点（線のとき）か、形の真ん中
        var pts = [].concat.apply([], lines), kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540, best = pts[0];
        if (k === "pl") pts.forEach(function (p) { if (Math.hypot(p[0], p[1]) < Math.hypot(best[0], best[1])) best = p; });
        else { var sx = 0, sy = 0; pts.forEach(function (p) { sx += p[0]; sy += p[1]; }); best = [sx / pts.length, sy / pts.length]; }
        c = [lat + best[1] / ky, lng + best[0] / kx];
      }
      var nm = t.name || "", sub = "";
      if (k === "pl") { nm = t.name || "送電線"; sub = t.voltage ? Math.round(parseInt(t.voltage, 10) / 1000) + "kV" : ""; if (t.operator) sub = (sub ? sub + "・" : "") + t.operator; }
      if (k === "fu" && t.brand && nm.indexOf(t.brand) < 0) nm = (t.brand + " " + nm).trim();
      out.push({ k: k, name: nm, sub: sub, lat: c[0], lng: c[1], d: d, src: "osm", shape: k === "cm" || k === "pk" || k === "wi" || k === "sw" || k === "pl" ? lines : null, area: area && lines.some(function (l) { return l.length > 3; }) });
    });
    return out;
  }
  // 同じ施設が点と敷地の両方で入っているもの、同じ名前の近い送電線などをまとめる
  function dedupe(list) {
    var kept = [];
    list.slice().sort(function (a, b) { return a.d - b.d; }).forEach(function (x) {
      var dup = kept.some(function (y) {
        if (y.k !== x.k) return false;
        var near = Math.hypot((y.lat - x.lat) * 110540, (y.lng - x.lng) * 111320 * Math.cos(x.lat * Math.PI / 180));
        if (x.k === "pl") {   // 送電線は同じ線の名前（「本牧線 / 保土ヶ谷線」のように重なる区間も）を1本にまとめる
          var a = x.name.split(/\s*[\/／;]\s*/), b = y.name.split(/\s*[\/／;]\s*/);
          return (x.name !== "送電線" && a.some(function (n) { return b.indexOf(n) >= 0; })) || near < 30;
        }
        if (x.name && y.name) return x.name === y.name && near < 300;
        return near < 60;
      });
      if (!dup) kept.push(x);
    });
    return kept;
  }

  // ---------------------------------------------------------------- まとめて集める
  // opt: { base: "../周辺施設/", radius: 1000, walk: true }
  async function collect(lat, lng, opt) {
    opt = opt || {}; var R = opt.radius || 1000, base = opt.base || "../周辺施設/";
    var res = { lat: lat, lng: lng, radius: R, items: [], osm: "ok", ksj: "ok", walk: {} };
    var jobs = [
      ksj(base, lat, lng, R).then(function (a) { res.items = res.items.concat(a); }, function () { res.ksj = "fail"; }),
      (opt.fresh ? Promise.reject(new Error("live")) : osmTiles(base, lat, lng, R).then(function (a) { res.osmSrc = "tile"; res.osmDate = window.SHUHEN_OSM_DATE || ""; return a; }))
        .catch(function () {   // タイルが読めないとき（再取得を押したときも）は、その場で Overpass に聞く
          return overpass(lat, lng, R, opt.fresh).then(function (js) { res.osmSrc = "live"; return osmItems(js, lat, lng, R); });
        })
        .then(function (a) { res.items = res.items.concat(a); }, function () { res.osm = "fail"; })
    ];
    await Promise.all(jobs);
    res.items = dedupe(res.items);
    if (opt.walk !== false && window.WALK) {
      var goals = [];
      WALK_KINDS.forEach(function (k) {
        var n = nearest(res.items, k); if (n) goals.push({ key: k, lat: n.lat, lng: n.lng, noPlat: true, it: n });
      });
      try {
        var r = goals.length ? await window.WALK.route(lat, lng, goals) : {};
        goals.forEach(function (g) { if (r[g.key]) g.it.walk = r[g.key].m; });
      } catch (e) { res.walkFail = true; }
    }
    res.addr = opt.addr || ""; res.items.forEach(function (x) { x.notes = notesFor(x, res.addr); });
    return res;
  }
  function nearest(items, k) { var b = null; items.forEach(function (x) { if (x.k === k && (!b || x.d < b.d)) b = x; }); return b; }
  function notesFor(x, addr) {
    addr = String(addr || "");
    return RULES.filter(function (r) {
      if (r.k.indexOf(x.k) < 0 || !(x.d <= r.max)) return false;
      if (r.area && !r.area.test(addr)) return false;
      if (r.not && r.not.test(addr)) return false;
      return true;
    });
  }

  // 査定に渡す目安：今の墓地に接している可能性（敷地の端まで 30m 以内）
  function cemeteryAdjacent(res) {
    var c = res.items.filter(function (x) { return x.k === "cm" && x.d <= 30; }).sort(function (a, b) { return a.d - b.d; })[0];
    return c || null;
  }

  // ---------------------------------------------------------------- 表示
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function walkMin(m) { return Math.max(1, Math.ceil(m / 80)); }
  function dTxt(d, area) { return d === 0 && area ? "敷地内" : d < 10 && area ? "約10m以内" : "約" + (Math.round(d / 10) * 10).toLocaleString() + "m"; }
  function distCell(x) {
    if (x.walk != null) return "徒歩" + walkMin(x.walk) + '分<span class="s">道のり約' + (Math.round(x.walk / 10) * 10).toLocaleString() + "m／直線" + dTxt(x.d) + "</span>";
    return "直線" + dTxt(x.d, x.area);
  }
  function nameOf(x) { return x.name ? esc(x.name) : '<span class="muted">名称なし</span>'; }

  // 生活利便施設：種類ごとに最寄り1件＋半径内の件数（ほかは開くと見える）
  function benriHTML(res, R) {
    var rows = "", groups = GROUPS.filter(function (g) { return g.g !== "ken"; });
    groups.forEach(function (G) {
      ORDER.filter(function (k) { return KINDS[k].g === G.g; }).forEach(function (k) {
        var xs = res.items.filter(function (x) { return x.k === k && x.d <= R; }).sort(function (a, b) { return a.d - b.d; });
        if (!xs.length) return;
        var n = xs[0], more = xs.slice(1, 8);
        rows += "<tr><td>" + esc(KINDS[k].l) + '<span class="s">' + esc(G.l) + "</span></td><td><b>" + nameOf(n) + "</b>" + (n.sub ? '<span class="s">' + esc(n.sub) + "</span>" : "") +
          (more.length ? '<details class="shu-more"><summary>ほか' + (xs.length - 1) + "件</summary>" + more.map(function (y) { return "<div>" + nameOf(y) + '<span class="s">直線' + dTxt(y.d, y.area) + "</span></div>"; }).join("") + (xs.length - 1 > more.length ? '<div class="muted">ほか' + (xs.length - 1 - more.length) + "件</div>" : "") + "</details>" : "") +
          '</td><td class="num">' + distCell(n) + '</td><td class="num">' + xs.length + "件</td></tr>";
      });
    });
    if (!rows) return '<p class="muted small">半径' + R.toLocaleString() + "m以内に該当する施設はありません。</p>";
    return '<div class="tablewrap"><table class="shu benri" data-stk="1"><thead><tr><th>種類</th><th>最寄りの施設</th><th class="num">距離</th><th class="num">半径' + (R >= 1000 ? R / 1000 + "km" : R + "m") + "以内</th></tr></thead><tbody>" + rows + "</tbody></table></div>";
  }
  // 嫌悪施設：近い順に全部（番号は地図の印と同じ）
  function kenItems(res, R) { return res.items.filter(function (x) { return KINDS[x.k].g === "ken" && x.d <= R; }).sort(function (a, b) { return a.d - b.d; }); }
  function kenHTML(res, R) {
    var xs = kenItems(res, R);
    if (!xs.length && res.osm === "fail") return '<p class="note alert">嫌悪施設の地図データを取得できませんでした。下の「再取得」を押してください。</p>';
    if (!xs.length) return '<p class="note">半径' + R.toLocaleString() + "m以内に、データ上の嫌悪施設（" + ORDER.filter(function (k) { return KINDS[k].g === "ken"; }).map(function (k) { return KINDS[k].l; }).join("・") + "）はありません。データに無い施設もあるため、現地で確認してください。</p>";
    var head = '<div class="tablewrap"><table class="shu ken" data-stk="1"><thead><tr><th>種類</th><th>施設名</th><th class="num">直線距離</th><th>参考（裁判例・基準・税）</th></tr></thead><tbody>', SHOW = 12;
    return head +
      xs.map(function (x, i) {
        var nt = (x.notes || []).map(function (r) { return '<div class="shu-rule ' + (r.cls || "") + '">' + esc(r.t) + '<span class="s">' + (r.url ? '<a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.src) + "</a>" : esc(r.src)) + "</span></div>"; }).join("");
        return (i === SHOW ? '</tbody></table></div><details class="shu-more ken-more"><summary>ほか' + (xs.length - SHOW) + "件（" + dTxt(x.d, x.area) + "より遠い）</summary>" + head : "") +
          '<tr><td><span class="shu-no">' + (i + 1) + "</span>" + esc(KINDS[x.k].l) + "</td><td><b>" + nameOf(x) + "</b>" + (x.sub ? '<span class="s">' + esc(x.sub) + "</span>" : "") + '</td><td class="num">' + dTxt(x.d, x.area) + (nt ? "</td><td>" + nt : '</td><td class="nonote"><span class="muted">—</span>') + "</td></tr>";
      }).join("") + "</tbody></table></div>" + (xs.length > SHOW ? "</details>" : "");
  }
  function summaryHTML(res, R) {
    var ken = kenItems(res, R), k300 = ken.filter(function (x) { return x.d <= 300; }).length;
    // 生活利便施設の最寄りは、範囲の切りかえに関係なく取得した範囲（1km）の中で一番近いもの
    var none = (res.radius >= 1000 ? res.radius / 1000 + "km" : res.radius + "m") + "以内になし";
    var pick = function (k) { var n = nearest(res.items, k); return n ? (n.walk != null ? "徒歩" + walkMin(n.walk) + "分" : "直線" + dTxt(n.d)) : none; };
    var cards = [
      res.osm === "fail" ? ["嫌悪施設（300m以内）", "未取得", "地図データの取得に失敗", "warn"] :
      ["嫌悪施設（300m以内）", k300 + "件", ken[0] ? "最寄り：" + KINDS[ken[0].k].l + " " + dTxt(ken[0].d, ken[0].area) : "半径内になし", k300 ? "warn" : ""],
      ["小学校", pick("es"), (nearest(res.items, "es") || {}).name || "", ""],
      ["スーパー", pick("su"), (nearest(res.items, "su") || {}).name || "", ""],
      ["病院・診療所", (function () { var a = nearest(res.items, "hp"), b = nearest(res.items, "cl"), n = !a ? b : !b ? a : a.d <= b.d ? a : b; return n ? (n.walk != null ? "徒歩" + walkMin(n.walk) + "分" : "直線" + dTxt(n.d)) : none; })(), (function () { var a = nearest(res.items, "hp"), b = nearest(res.items, "cl"), n = !a ? b : !b ? a : a.d <= b.d ? a : b; return n ? n.name : ""; })(), ""]
    ];
    return '<div class="shu-sum">' + cards.map(function (c) { return '<div class="shu-kpi ' + c[3] + '"><span class="h">' + esc(c[0]) + '</span><span class="v">' + esc(c[1]) + '</span><span class="s">' + esc(c[2]) + "</span></div>"; }).join("") + "</div>";
  }
  function srcHTML(res) {
    var s = ["学校：国土数値情報（学校データ 2023年度）、医療機関：国土数値情報（医療機関データ 2020年度）（国土交通省、CC BY 4.0）を加工",
      "その他の施設：© OpenStreetMap contributors（ODbL）" + (res.osmSrc === "tile" && res.osmDate ? "、" + res.osmDate.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1年$2月$3日") + "時点のデータを加工" : res.osmSrc === "live" ? "、取得時点のデータ" : ""),
      "距離は地点（所在地の検索点・指定した地点）から施設の位置（敷地の形がある施設は敷地の端）までの直線距離。徒歩分数は地理院の道路データによる道のり（80m＝1分、端数切上げ）の計算値。施設の新設・廃止、データに無い施設があるため、現地・役所で確認してください"];
    var warn = [];
    if (res.osm === "fail") warn.push("OpenStreetMap のデータを取得できなかったため、学校・医療機関のみ表示しています（再取得できます）。");
    if (res.ksj === "fail") warn.push("学校・医療機関のデータを読み込めませんでした。");
    return (warn.length ? '<p class="note caution">' + warn.map(esc).join("<br>") + (res.osm === "fail" ? ' <button type="button" class="btn small shu-retry">再取得</button>' : "") + "</p>" : "") +
      '<p class="shu-src small muted">' + s.map(esc).join("<br>") + "</p>";
  }
  var COLORS = { ken: "#ec6b7a", edu: "#5b8def", kid: "#9b7be0", med: "#3ccaa2", shop: "#eaa03f", pub: "#8b94a1" };
  function drawMap(el, res, R) {
    if (!window.L || !el) return null;
    if (el._shuMap) { el._shuMap.remove(); el._shuMap = null; }
    var m = L.map(el, { scrollWheelZoom: false, preferCanvas: true });
    L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png", { attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">地理院タイル</a>｜© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>｜国土数値情報', maxZoom: 18 }).addTo(m);
    L.circle([res.lat, res.lng], { radius: R, color: "#8b94a1", weight: 1, fill: false, dashArray: "4 4" }).addTo(m);
    if (R > 300) L.circle([res.lat, res.lng], { radius: 300, color: "#ec6b7a", weight: 1, fill: false, dashArray: "2 4" }).addTo(m);
    var ken = kenItems(res, R);
    res.items.filter(function (x) { return x.d <= R; }).forEach(function (x) {
      var g = KINDS[x.k].g, col = COLORS[g];
      if (x.shape && g === "ken") x.shape.forEach(function (ln) {
        var kx = 111320 * Math.cos(res.lat * Math.PI / 180), ky = 110540, ll = ln.map(function (p) { return [res.lat + p[1] / ky, res.lng + p[0] / kx]; });
        (x.k === "pl" || !x.area ? L.polyline(ll, { color: col, weight: 2 }) : L.polygon(ll, { color: col, weight: 1, fillOpacity: .18 })).addTo(m);
      });
      var tip = KINDS[x.k].l + "：" + (x.name || "名称なし") + "（" + (x.walk != null ? "徒歩" + walkMin(x.walk) + "分・" : "") + "直線" + dTxt(x.d, x.area) + "）";
      if (g === "ken") {
        var no = ken.indexOf(x) + 1;
        L.marker([x.lat, x.lng], { icon: L.divIcon({ className: "shu-pin", html: "<span>" + no + "</span>", iconSize: [20, 20], iconAnchor: [10, 10] }) }).bindTooltip(tip).addTo(m);
      } else L.circleMarker([x.lat, x.lng], { radius: 4, color: "#fff", weight: 1, fillColor: col, fillOpacity: .95 }).bindTooltip(tip).addTo(m);
    });
    L.circleMarker([res.lat, res.lng], { radius: 6, color: "#fff", weight: 2, fillColor: "#e7eaee", fillOpacity: 1 }).bindTooltip("調査地点").addTo(m);
    var dlat = R / 110540, dlng = R / (111320 * Math.cos(res.lat * Math.PI / 180));
    var bb = [[res.lat - dlat, res.lng - dlng], [res.lat + dlat, res.lng + dlng]];
    m.fitBounds(bb);
    m._sxRefit = function () { m.fitBounds(bb, { animate: false }); return true; };   // PDF を作るとき、同じ大きさにしてから合わせなおす（pdf_make.js）
    el._shuMap = m;
    return m;
  }
  function legendHTML() {
    return '<div class="shu-legend">' + GROUPS.map(function (G) { return '<span><i style="background:' + COLORS[G.g] + '"></i>' + esc(G.l) + "</span>"; }).join("") + '<span><i class="ring"></i>点線：300m・集計範囲</span></div>';
  }
  // el の中に、まとめ・地図・2つの表・出典を描く。opt: { radius, onRetry }
  function render(el, res, opt) {
    opt = opt || {}; var R = Math.min(opt.radius || res.radius, res.radius);
    el.innerHTML = summaryHTML(res, R) + '<div class="shu-map" role="img" aria-label="周辺施設の地図"></div>' + legendHTML() +
      '<h3 class="rent-h">嫌悪施設・環境<span>近い順。番号は地図の印。参考欄は、距離が条件に当たる裁判例・自治体の基準・税の取扱い（告知の要否の判断ではありません）</span></h3>' + kenHTML(res, R) +
      '<h3 class="rent-h">生活利便施設<span>種類ごとの最寄り。徒歩分数は道のりの計算値</span></h3>' + benriHTML(res, R) + srcHTML(res);
    drawMap(el.querySelector(".shu-map"), res, R);
    var b = el.querySelector(".shu-retry"); if (b && opt.onRetry) b.addEventListener("click", opt.onRetry);
  }

  return { collect: collect, render: render, KINDS: KINDS, GROUPS: GROUPS, RULES: RULES, cemeteryAdjacent: cemeteryAdjacent, kenItems: kenItems, nearest: nearest, walkMin: walkMin, dTxt: dTxt, _classify: classify, _shapeD: shapeD };
})();
