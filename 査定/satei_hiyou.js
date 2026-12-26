/* 査定β版：費用・按分の計算をタブの中に置く（2026-12-26 タブ分け。前はシミュレーターに別々にあった）
   計算はシミュレーターの部品（../シミュレーター/zei_calc.js＝window.ZEI。根拠は 調べもの_税と印紙と手数料.md）をそのまま使う。
   案件の価格・面積・評価額・築年は window.sxFacts()（satei.js）から入れ、手で直した値はこの端末に案件ごとに残す。
   数字の出どころが無いもの（司法書士の報酬・ローンの諸費用など）は、こちらで決めずに入力欄にする。
   画面だけ（印刷・PDF には出さない）。 */
(function () {
  "use strict";
  var Z = window.ZEI, main = document.querySelector("main.page");
  if (!Z || !main) return;
  var KEY = "fudosanSatei.hiyou.v1";
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); };
  var yen = function (v) { return Math.round(v || 0).toLocaleString("ja-JP") + "円"; };
  var man = function (v) { return (Math.round((v || 0) / 1e3) / 10).toLocaleString("ja-JP", { maximumFractionDigits: 1 }) + "万円"; };
  var today = function () { var d = new Date(); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); };
  var F = {}, ALL = {};
  function store() { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { return {}; } }
  function pid() { return (F && F.pid) || "cur"; }
  function mine() { var a = store(); return a[pid()] || {}; }
  // 販売価格（price）は、販売条件の「価格」と同じ1つの値にする（概要書と食いちがわないように）
  function put(k, v) {
    if (k === "price") { var g = $("g_price"); if (g) { g.value = v; g.dispatchEvent(new Event("input", { bubbles: true })); F.price = parseFloat(v) || 0; } return; }
    var a = store(), o = a[pid()] || (a[pid()] = {}); if (v === "" || v == null) delete o[k]; else o[k] = v; try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) {} }

  // 案件の値（資料から）と、手で入れた値。手で入れた値が先
  var FACT = { price: "price", sellPrice: "price", buyPrice: "price", evalLand: "evalLand", evalBldg: "evalBldg", floorM2: "floorM2", landM2: "landM2", built: "built", nReal: null, rosenka: "rosenka", age: null, struct: null };
  function factOf(k) {
    if (k === "nReal") { var n = (F.nLand || 0) + (F.nBldg || 0); return n > 0 ? n : ""; }
    if (k === "house") return F.nBldg > 0 || (F.kind && F.kind !== "売地") ? "1" : "";
    if (k === "saleDate" || k === "buyDate") return today();
    if (k === "age") return ageOf(F.built);
    if (k === "struct") return structCodeOf(F.structure);
    var f = FACT[k]; return f && F[f] ? F[f] : "";
  }
  function val(k) { var o = mine(); return k !== "price" && o[k] != null ? o[k] : factOf(k); }
  function num(k) { var n = parseFloat(String(val(k)).normalize("NFKC").replace(/[,，\s]/g, "")); return n > 0 ? n : 0; }
  function on(k, def) { var v = mine()[k]; return v == null ? !!def : v === "1"; }

  // 入力欄の部品
  function fi(k, label, unit, hint, type) {
    return '<label class="hy-f"><span class="hy-l">' + esc(label) + '</span><span class="hy-in"><input data-h="' + k + '"' + (type === "date" ? ' type="date"' : ' inputmode="decimal"') + ">" + "<em>" + esc(unit || "") + "</em>" + '</span><small class="hy-src" data-src="' + k + '">' + esc(hint || "") + "</small></label>";
  }
  function ck(k, label, def) { return '<label class="hy-c"><input type="checkbox" data-c="' + k + '" data-def="' + (def ? 1 : 0) + '"><span>' + esc(label) + "</span></label>"; }
  function sel(k, label, opts) { return '<label class="hy-f"><span class="hy-l">' + esc(label) + '</span><span class="hy-in"><select data-h="' + k + '">' + opts.map(function (o) { return '<option value="' + o[0] + '">' + esc(o[1]) + "</option>"; }).join("") + "</select></span></label>"; }
  function section(id, tab, hid, title, lead, inner) {
    var s = document.createElement("section");
    s.className = "blk hy no-print"; s.id = id; s.dataset.tab = tab;
    s.innerHTML = '<h2 id="' + hid + '"><span class="no"></span>' + esc(title) + '</h2><p class="small hy-lead">' + lead + "</p>" + inner;
    return s;
  }
  // 結果の表：[名前, 円, 説明]
  function table(rows, sumLabel) {
    var tot = 0, h = '<div class="tablewrap"><table class="hy-t"><tbody>';
    rows.forEach(function (r) {
      if (r == null) return;
      var v = r[1];
      if (typeof v === "number") tot += v;
      h += "<tr><th>" + esc(r[0]) + '</th><td class="v">' + (typeof v === "number" ? yen(v) : '<span class="hy-na">' + esc(v) + "</span>") + '</td><td class="d">' + (r[2] || "") + "</td></tr>";
    });
    if (sumLabel) h += '<tr class="sum"><th>' + esc(sumLabel) + '</th><td class="v">' + yen(tot) + '</td><td class="d">' + man(tot) + "</td></tr>";
    return { html: h + "</tbody></table></div>", total: tot };
  }
  function needPrice() { return '<p class="hy-wait">価格を入れると計算します（販売タブの「販売条件」の価格、または上の欄）。</p>'; }

  // ---------------------------------------------------------------- 査定：積算（土地＝面積×前面道路の相続税路線価、建物＝再調達単価×延床×残耐用÷耐用）
  // 2026-12-27 SHUさん「前面道路の路線価からの積算がなくない？」。式は積算の目安（../シミュレーター/sekisan_calc.js＝window.SEKISAN）と同じ。
  // 路線価は道路ごとなので、住所から数字を決めない。国税庁の路線価図のページを出し、前面道路の数字を読んで入れてもらう（記憶 fudosan-sekisan-formula）。
  var SK = window.SEKISAN, RZ = { want: "", ready: "" };
  function structCodeOf(t) {
    t = String(t || "").normalize("NFKC");
    if (/鉄骨鉄筋|SRC/i.test(t)) return "src";
    if (/鉄筋コンクリート|RC|コンクリート/i.test(t)) return "rc";
    if (/軽量鉄骨/.test(t)) return "ls3";
    if (/鉄骨|S造/.test(t)) return "s";
    if (/木造|W造/.test(t)) return "w";
    return "";
  }
  function ageOf(iso) {
    var m = /^(\d{4})-(\d{2})/.exec(String(iso || "")); if (!m) return "";
    var d = new Date(), a = d.getFullYear() - +m[1] - (d.getMonth() + 1 < +m[2] ? 1 : 0);
    return a >= 0 ? a : "";
  }
  // 国税庁の路線価図の索引（全国の目次 → その都道府県のファイル）を、要るときだけ読む
  function rosenkaIdx(addr) {
    if (!SK || !addr) return null;
    var base = "../シミュレーター/data/rosenka/", a = String(addr).normalize("NFKC").replace(/\s/g, "");
    function load(src, done) { var sc = document.createElement("script"); sc.src = base + src; sc.onload = sc.onerror = done; document.head.appendChild(sc); }
    var idx = window.ROSENKA_INDEX;
    if (!idx) { if (RZ.want !== "idx") { RZ.want = "idx"; load("index.js", calcAll); } return null; }
    var pref = Object.keys(idx.prefs).filter(function (p) { return a.indexOf(p) === 0; })[0], P = pref && idx.prefs[pref];
    if (P && !(window.ROSENKA_PREFS && window.ROSENKA_PREFS[pref])) { if (RZ.want !== pref) { RZ.want = pref; load("p_" + P.no + ".js", calcAll); } return null; }
    return SK.findRosenkaMaps(idx, addr);
  }
  function rosenkaLinks() {
    var f = rosenkaIdx(F.addr), idx = window.ROSENKA_INDEX;
    if (!F.addr) return '<p class="small muted">所在地を入れると、国税庁の路線価図のページを出します。</p>';
    if (!f) return idx ? '<p class="small muted">この所在地の路線価図の索引が見つかりませんでした。<a target="_blank" rel="noopener" href="https://www.rosenka.nta.go.jp/">国税庁 路線価図・評価倍率表</a></p>' : '<p class="small muted">路線価図の索引を読みこんでいます…</p>';
    var y = "令和" + idx.meta.reiwa + "年分";
    if (f.town) return '<p class="hy-links"><span class="small">' + esc(f.city + f.town) + " の路線価図（" + y + "）：</span>" +
      f.nums.map(function (n) { return '<a class="btn" target="_blank" rel="noopener" href="' + SK.rosenkaMapUrl(idx, f, n) + '">' + n + "</a>"; }).join("") +
      '</p><p class="small muted">物件が接する道路の数字を読んで、上の欄に入れてください（例：300D は 300千円/㎡＝30万円/㎡。英字は借地権割合）。番地で1枚に絞れないので、町にかかる図を全部出しています。</p>';
    if (!f.city) return '<p class="small muted">路線価図の一覧にこの市区町村がありません（倍率地域の可能性）。<a target="_blank" rel="noopener" href="' + SK.bairitsuCityUrl(idx, f) + '">評価倍率表</a></p>';
    return '<p class="small muted">' + esc(f.city) + ' の索引にこの町名がありません（倍率地域か、住所の書き方のちがい）。<a target="_blank" rel="noopener" href="' + SK.rosenkaCityUrl(idx, f) + '">町名の一覧</a>　<a target="_blank" rel="noopener" href="' + SK.bairitsuCityUrl(idx, f) + '">評価倍率表</a></p>';
  }
  ALL.sekisan = {
    tab: "satei", h: "sHySekisan", title: "積算価格（土地＋建物）",
    lead: "金融機関の担保評価でよく使われる形です。土地＝土地面積×前面道路の相続税路線価、建物＝再調達単価×延床面積×残りの耐用年数÷法定耐用年数。相続税評価の補正（奥行・不整形など）は入れていません。",
    form: fi("rosenka", "前面道路の相続税路線価", "千円/㎡", "下の路線価図で読む") + fi("landM2", "土地の面積", "㎡", "") +
      sel("struct", "建物の構造", [["", "（資料から）"], ["w", "木造（22年）"], ["ls3", "軽量鉄骨 3mm以下（19年）"], ["ls4", "軽量鉄骨 3〜4mm（27年）"], ["s", "重量鉄骨（34年）"], ["rc", "RC（47年）"], ["src", "SRC（47年）"]]) +
      fi("floorM2", "建物の延床面積", "㎡", "") + fi("age", "築年数", "年", "") + fi("unitMan", "再調達単価", "万円/㎡", "空欄は金融機関の目安（木造15・鉄骨18・RC20）"),
    calc: function () {
      if (!SK) return '<p class="hy-wait">積算の部品を読みこめませんでした。</p>';
      var rz = num("rosenka"), land = num("landM2"), st = val("struct") || structCodeOf(F.structure) || "", fl = num("floorM2"), ageV = val("age"), age = parseFloat(ageV);
      var unit = num("unitMan") ? num("unitMan") * 1e4 : st ? SK.UNIT_PRESETS.bank[st] : 0;
      var landV = rz && land ? Math.round(land * rz * 1000) : null;
      var B = st && fl && ageV !== "" && !isNaN(age) ? SK.building({ struct: st, unit: unit, floorM2: fl, age: age, over: "zero" }) : null;
      var rows = [
        ["土地", landV != null ? landV : rz ? "土地の面積を入れてください" : "前面道路の路線価を入れてください", landV != null ? esc(SK.fmtM2(land)) + " × " + rz.toLocaleString("ja-JP") + "千円/㎡" : ""],
        ["建物", B ? B.value : !fl ? "延床面積を入れてください" : !st ? "構造を選んでください" : "築年数を入れてください",
          B ? esc(B.name) + "：" + (unit / 1e4).toLocaleString("ja-JP") + "万円/㎡ × " + esc(SK.fmtM2(fl)) + "＝再調達 " + man(B.full) + " × 残り" + B.remain + "年÷" + B.life + "年" + (B.expired ? "（耐用年数を過ぎているので0円）" : "") : ""]
      ];
      var t = table(rows, landV != null ? "積算価格" : "");   // 土地が出ないうちは合計を出さない（建物だけの額を積算と見まちがえないように）
      var h = (landV != null || B) ? t.html : '<p class="hy-wait">前面道路の路線価を入れると計算します。</p>';
      if (landV != null && F.price > 0) {
        var P = F.price * 1e4, r = t.total / P;
        h += '<div class="hy-out"><div><span>積算価格</span><b>' + man(t.total) + '</b></div><div><span>価格（販売条件・資料）</span><b>' + man(P) + '</b></div><div class="main"><span>積算÷価格</span><b>' + Math.round(r * 100) + "%</b></div></div>";
      }
      if (landV != null) h += '<p class="small muted">路線価は公示価格の約8割の水準です（国税庁）。時価の目安にするときは ÷0.8 して ' + man(landV / 0.8) + "（土地）。</p>";
      if (/建築基準法外|基準法外|再建築不可|接道なし|未接道/.test(String(F.road || ""))) h += '<p class="small"><span class="flag red">再建築不可</span>接道が建築基準法の道路ではないため、金融機関によっては担保評価を大きく下げるか、対象外とします。積算は参考にとどめ、融資先に確認してください。</p>';
      h += rosenkaLinks();
      var q = new URLSearchParams(); if (F.addr) q.set("addr", F.addr); if (land) q.set("area", land); if (rz) q.set("rosenka", rz); if (fl) q.set("floor", fl); if (F.built) q.set("built", String(F.built).slice(0, 4)); if (st) q.set("struct", st); if (F.road) q.set("road", F.road);
      h += '<p class="hy-links"><a class="btn link" target="_blank" rel="noopener" href="../シミュレーター/sekisan.html?' + q.toString() + '">補正も入れて計算する（積算の目安）</a></p>';
      return h;
    }
  };

  // ---------------------------------------------------------------- 査定：売却時の諸費用と手取り（売主様向け）
  ALL.sell = {
    tab: "satei", h: "sHySell", title: "売却時の諸費用と手取りの目安",
    lead: "売主様（個人）が売るときの費用と税金の概算です。数字の出どころが無い司法書士の報酬などは、見積りを入れてください。",
    form: fi("sellPrice", "売却価格（査定額）", "万円", "空欄は販売条件の価格") + fi("loanLeft", "ローン残高", "万円", "任意") +
      fi("acqCost", "取得費（買った値段＋買ったときの費用）", "万円", "空欄は売却価格の5%（概算取得費）。建物は減価償却後の額") +
      fi("acqDate", "取得日", "", "所有期間の判定（売った年の1月1日で5年超か）", "date") + fi("saleDate", "売却日", "", "", "date") +
      fi("otherCost", "その他の譲渡費用（測量・解体など）", "万円", "任意") + fi("nReal", "抵当権を抹消する不動産の数", "個", "抵当権があるとき") +
      fi("shihoSell", "司法書士の報酬（抹消）", "万円", "見積りを入力") +
      '<div class="hy-cks">' + ck("lowFee", "低廉な空家等の特例（800万円以下・売主様と合意ずみ）") + ck("mt", "抵当権の抹消あり") + ck("my3000", "居住用財産の3,000万円特別控除") + ck("my10", "所有10年超の居住用財産の軽減税率") + "</div>",
    calc: function () {
      var P = num("sellPrice") * 1e4; if (!(P > 0)) return needPrice();
      var fee = Z.brokerSale({ priceEx: P, vendor: "taxable", special: on("lowFee") });
      var st = Z.stamp({ doc: "sale", amount: P, date: val("saleDate") || today(), copies: 1 });
      var mt = on("mt") ? Math.max(1, num("nReal") || 1) * 1000 : 0;
      var other = num("otherCost") * 1e4, shiho = num("shihoSell") * 1e4;
      var cg = val("acqDate") ? Z.capitalGain({ sale: P, acqCost: num("acqCost") * 1e4, sellCost: fee.cap + st.total + other, acqDate: val("acqDate"), saleDate: val("saleDate") || today(), deduct3000: on("my3000"), myHome10: on("my10") }) : null;
      var t = table([
        ["仲介手数料（上限・税込）", fee.cap, fee.usedSpecial ? "低廉な空家等の特例（30万円×消費税）" : "（3%＋6万円）×1.1 など、価格の段ごとの上限"],
        ["売買契約書の印紙（売主様の1通）", st.total, st.reduced ? "軽減税率（" + esc(Z.LIMIT_STAMP) + "まで）" : ""],
        on("mt") ? ["抵当権抹消の登録免許税", mt, "不動産1個につき1,000円"] : null,
        on("mt") ? ["司法書士の報酬（抹消）", shiho > 0 ? shiho : "見積り未入力", ""] : null,
        other > 0 ? ["その他の譲渡費用", other, ""] : null,
        ["譲渡所得税・住民税", cg && cg.ok ? cg.tax : "取得日を入れると計算", cg && cg.ok ? esc(cg.kind) + "・譲渡所得 " + man(cg.gain) + (cg.useGaisan ? "（概算取得費5%）" : "") + (cg.deduct ? "・控除 " + man(cg.deduct) : "") : ""]
      ], "費用と税金の合計");
      var left = num("loanLeft") * 1e4, net = P - t.total - left;
      return t.html + '<div class="hy-out"><div><span>売却価格</span><b>' + man(P) + '</b></div><div><span>費用と税金</span><b>−' + man(t.total) + "</b></div>" + (left ? '<div><span>ローン残高</span><b>−' + man(left) + "</b></div>" : "") + '<div class="main"><span>手取りの目安</span><b>' + man(net) + "</b></div></div>" +
        '<p class="small muted">譲渡所得税は個人の概算（復興特別所得税を含む）。特例の要件・取得費の計算は税理士・税務署で確認してください。仲介手数料は宅建業法の報酬の上限です。</p>';
    }
  };

  // ---------------------------------------------------------------- 仕入：取得時の諸費用（自社で買い取るとき）
  ALL.buy = {
    tab: "shiire", h: "sHyBuy", title: "取得時の諸費用（自社買取）",
    lead: "自社（宅建業者・法人）が買い取るときの費用の概算です。登録免許税と不動産取得税は、固定資産の評価額から計算します。",
    form: fi("buyPrice", "仕入価格", "万円", "空欄は販売条件の価格") + fi("evalLand", "土地の評価額", "万円", "評価証明") + fi("evalBldg", "建物の評価額", "万円", "評価証明") +
      fi("floorM2", "建物の床面積", "㎡", "") + fi("landM2", "土地の面積", "㎡", "") + fi("buyDate", "取得日", "", "", "date") +
      fi("loanBuy", "借入額", "万円", "任意（抵当権の設定）") + fi("fixYear", "固定資産税・都市計画税（年額）", "万円", "精算の計算に使う") +
      sel("fixStart", "精算の起算日", [["01-01", "1月1日（関東の慣行）"], ["04-01", "4月1日（関西の慣行）"]]) +
      fi("shihoBuy", "司法書士の報酬", "万円", "見積りを入力") +
      '<div class="hy-cks">' + ck("feeBuy", "仲介あり（手数料を払う）", true) + ck("house", "住宅（建物あり）") + "</div>",
    calc: function () {
      var P = num("buyPrice") * 1e4; if (!(P > 0)) return needPrice();
      var L = num("evalLand") * 1e4, B = num("evalBldg") * 1e4, d = val("buyDate") || today();
      var fee = on("feeBuy", true) ? Z.brokerSale({ priceEx: P, vendor: "taxable" }) : null;
      var st = Z.stamp({ doc: "sale", amount: P, date: d, copies: 1 });
      var rg = Z.registration({ date: d, landEval: L, bldgEval: B, loan: num("loanBuy") * 1e4, kind: "used", cause: "sale", selfUse: false, floorM2: num("floorM2") });
      var aq = Z.acquisition({ date: d, landEval: L, bldgEval: B, isHousing: on("house", factOf("house") === "1"), kind: "used", floorM2: num("floorM2"), landM2: num("landM2"), built: val("built"), selfUse: false });
      var pr = num("fixYear") > 0 ? Z.proration({ date: d, start: val("fixStart") || "01-01", annual: num("fixYear") * 1e4 }) : null;
      var noEval = !(L > 0 || B > 0), shiho = num("shihoBuy") * 1e4;
      var t = table([
        fee ? ["仲介手数料（上限・税込）", fee.cap, ""] : null,
        ["売買契約書の印紙（1通）", st.total, st.reduced ? "軽減税率（" + esc(Z.LIMIT_STAMP) + "まで）" : ""],
        ["登録免許税", noEval ? "評価額を入れると計算" : rg.total, rg.items.map(function (x) { return esc(x.name) + " " + (x.rate * 100).toFixed(1) + "%"; }).join("・")],
        ["不動産取得税", noEval ? "評価額を入れると計算" : aq.total, noEval ? "" : "土地 " + yen(aq.landTax) + "・建物 " + yen(aq.bldgTax) + (aq.notes.length ? "<br>" + aq.notes.map(esc).join("<br>") : "")],
        pr ? ["固定資産税等の精算（買主の負担分）", pr.buyer, pr.buyerDays + "日分／" + pr.days + "日"] : null,
        ["司法書士の報酬", shiho > 0 ? shiho : "見積り未入力", ""]
      ], "諸費用の合計");
      return t.html + '<div class="hy-out"><div><span>仕入価格</span><b>' + man(P) + '</b></div><div><span>諸費用</span><b>＋' + man(t.total) + '</b></div><div class="main"><span>取得の総額</span><b>' + man(P + t.total) + "</b></div></div>" +
        '<p class="small muted">宅建業者の買取再販の特例（不動産取得税・登録免許税の軽減）と、法人の消費税の扱いは計算に入れていません。税額は都道府県・法務局・税理士で確認してください。</p>';
    }
  };

  // ---------------------------------------------------------------- 仕入・契約：土地・建物の按分と消費税
  function anbunForm(pk) {
    return fi(pk, pk === "buyPrice" ? "仕入価格（総額・税込）" : "売買代金（総額・税込）", "万円", pk === "buyPrice" ? "取得時の諸費用と同じ" : "販売条件の価格と同じ") + fi("evalLand", "土地の評価額", "万円", "評価証明") + fi("evalBldg", "建物の評価額", "万円", "評価証明") +
      sel("anMode", "分け方", [["eval", "評価額の比で分ける（建物は税込とみて1.1で割る）"], ["none", "売主が個人（消費税なし）"], ["bldgIn", "建物の税込の金額が決まっている"], ["tax", "消費税の額が決まっている"]]) +
      '<div class="hy-x" data-x="bldgIn">' + fi("bldgIn", "建物の金額（税込）", "万円", "") + '</div><div class="hy-x" data-x="tax">' + fi("taxAmt", "消費税の額", "万円", "") + "</div>";
  }
  function anbunCalc(pk) {
    var P = num(pk) * 1e4; if (!(P > 0)) return needPrice();
    var mode = val("anMode") || "eval", L = num("evalLand") * 1e4, B = num("evalBldg") * 1e4, r;
    if (mode === "none") {
      if (L > 0 && B > 0) { var b = Math.round(P * B / (L + B)); r = { ok: true, land: P - b, bldgEx: b, tax: 0, total: P, note: "消費税なし。土地と建物は評価額の比で分けた参考値" }; }
      else r = { ok: true, land: null, bldgEx: null, tax: 0, total: P, note: "消費税なし。土地と建物を分けるときは評価額を入れてください" };
    } else r = Z.splitPrice({ mode: mode, total: P, evalLand: L, evalBldg: B, bldgIn: num("bldgIn") * 1e4, tax: num("taxAmt") * 1e4 });
    if (!r.ok) return '<p class="hy-wait">' + esc(r.msg) + "</p>";
    var t = table([
      ["土地", r.land == null ? "評価額が未入力" : r.land, "非課税"],
      ["建物（税抜）", r.bldgEx == null ? "評価額が未入力" : r.bldgEx, ""],
      ["消費税（建物の10%）", r.tax, mode === "none" ? "売主が個人のため無し" : ""]
    ], "売買代金");
    return t.html + (r.note ? '<p class="small muted">' + esc(r.note) + "</p>" : "") + '<p class="small muted">評価額の比で分ける方法は目安の一つです。契約書の記載・税務の扱いは税理士・売主様と確認してください。</p>';
  }
  ALL.anbun = { tab: "shiire", h: "sHyAnbun", title: "土地・建物の按分と消費税", lead: "仕入価格を土地と建物に分け、建物の消費税を出します。", form: anbunForm("buyPrice"), calc: function () { return anbunCalc("buyPrice"); } };

  // ---------------------------------------------------------------- 販売：購入時の諸費用（買主様向け）
  ALL.buyer = {
    tab: "hanbai", h: "sHyBuyer", title: "購入時の諸費用の目安（買主様向け）",
    lead: "個人の買主様が住むために買うときの概算です。住宅の軽減は、床面積・築年・耐震の要件に当たるときだけ入れています。",
    form: fi("price", "販売価格", "万円", "販売条件の価格と同じ") + fi("evalLand", "土地の評価額", "万円", "評価証明") + fi("evalBldg", "建物の評価額", "万円", "評価証明") +
      fi("floorM2", "建物の床面積", "㎡", "") + fi("landM2", "土地の面積", "㎡", "") + fi("built", "建物の新築日", "", "登記の新築日", "date") +
      fi("loanBuyer", "住宅ローンの借入額", "万円", "任意") + fi("loanCost", "ローンの事務手数料・保証料", "万円", "金融機関の見積りを入力") +
      fi("shihoBuyer", "司法書士の報酬", "万円", "見積りを入力") + fi("otherBuyer", "その他（火災保険など）", "万円", "任意") +
      '<div class="hy-cks">' + ck("selfUse", "買主様が自分で住む", true) + ck("quake", "耐震基準の証明あり（1981年以前の建物）") + ck("house", "住宅（建物あり）") + "</div>",
    calc: function () {
      var P = num("price") * 1e4; if (!(P > 0)) return needPrice();
      var L = num("evalLand") * 1e4, B = num("evalBldg") * 1e4, d = today(), self = on("selfUse", true), house = on("house", factOf("house") === "1");
      var fee = Z.brokerSale({ priceEx: P, vendor: "taxable" });
      var st = Z.stamp({ doc: "sale", amount: P, date: d, copies: 1 });
      var rg = Z.registration({ date: d, landEval: L, bldgEval: house ? B : 0, loan: num("loanBuyer") * 1e4, kind: "used", cause: "sale", selfUse: self && house, floorM2: num("floorM2") });
      var aq = Z.acquisition({ date: d, landEval: L, bldgEval: house ? B : 0, isHousing: house, kind: "used", floorM2: num("floorM2"), landM2: num("landM2"), built: val("built"), selfUse: self, quakeOK: on("quake") });
      var noEval = !(L > 0 || B > 0);
      var lc = num("loanCost") * 1e4, sh = num("shihoBuyer") * 1e4, ot = num("otherBuyer") * 1e4;
      var t = table([
        ["仲介手数料（上限・税込）", fee.cap, ""],
        ["売買契約書の印紙（買主様の1通）", st.total, st.reduced ? "軽減税率（" + esc(Z.LIMIT_STAMP) + "まで）" : ""],
        ["登録免許税", noEval ? "評価額を入れると計算" : rg.total, rg.items.map(function (x) { return esc(x.name) + " " + (x.rate * 100).toFixed(1) + "%（" + esc(x.why) + "）"; }).join("<br>")],
        ["不動産取得税", noEval ? "評価額を入れると計算" : aq.total, noEval ? "" : esc(aq.dedName) + (aq.notes.length ? "<br>" + aq.notes.map(esc).join("<br>") : "")],
        num("loanBuyer") > 0 ? ["ローンの事務手数料・保証料", lc > 0 ? lc : "見積り未入力", ""] : null,
        ["司法書士の報酬", sh > 0 ? sh : "見積り未入力", ""],
        ot > 0 ? ["その他", ot, ""] : null
      ], "諸費用の合計");
      return t.html + '<div class="hy-out"><div><span>販売価格</span><b>' + man(P) + '</b></div><div><span>諸費用</span><b>＋' + man(t.total) + '</b></div><div class="main"><span>購入の総額の目安</span><b>' + man(P + t.total) + "</b></div></div>" +
        '<p class="small muted">固定資産税等の精算金は含みません。不動産取得税は取得の数か月後に都道府県から届きます。税額・軽減の要件は都道府県・法務局で確認してください。</p>';
    }
  };

  // ---------------------------------------------------------------- 契約・重説：契約書の印紙・売買代金の内訳・水害ハザードマップ
  ALL.anbun2 = { tab: "keiyaku", h: "sHyAnbun2", title: "売買代金の内訳（土地・建物・消費税）", lead: "契約書に書く内訳です。分け方は仕入タブの按分と同じ設定を使います。", form: anbunForm("price"), calc: function () { return anbunCalc("price"); } };
  ALL.inshi = {
    tab: "keiyaku", h: "sHyInshi", title: "契約書の印紙代",
    lead: "不動産の売買契約書（印紙税法 第1号の1文書）。売主様・買主様が1通ずつ持つときは2通分です。",
    form: fi("price", "売買代金（記載金額）", "万円", "消費税を区分して書けば税抜の額") + fi("saleDate", "契約書を作る日", "", "", "date") +
      '<div class="hy-cks">' + ck("elec", "電子契約（印紙は不要）") + "</div>",
    calc: function () {
      var P = num("price") * 1e4; if (!(P > 0)) return needPrice();
      var st = Z.stamp({ doc: "sale", amount: P, date: val("saleDate") || today(), copies: 2, electronic: on("elec") });
      if (st.electronic) return '<p class="hy-wait">電子契約の契約書には印紙税がかかりません。</p>';
      return table([["1通あたり", st.each, st.reduced ? "軽減税率（" + esc(Z.LIMIT_STAMP) + "までに作る契約書）。本則 " + yen(st.normalEach) : ""], ["2通の合計", st.total, "売主様・買主様が1通ずつ"]]).html;
    }
  };
  ALL.hazard = {
    tab: "keiyaku", h: "sHyHazard", title: "水害ハザードマップの説明",
    lead: "重要事項説明では、水防法に基づいて市町村が出す図面（洪水・雨水出水〔内水〕・高潮）に物件の位置を示して説明します（宅建業法施行規則16条の4の3 第3号の2）。",
    form: "",
    calc: function () {
      var p = F.pt, ll = p ? p.lat.toFixed(5) + "," + p.lng.toFixed(5) : "";
      return '<ul class="hy-list">' +
        "<li><b>説明に使う図面</b>：水防法施行規則11条1号により市町村の長が提供する図面（洪水・雨水出水〔内水〕・高潮の3種類）。図面が無い種類も、無い旨を説明します。</li>" +
        "<li><b>市町村が独自に作った図</b>（水防法に基づかないもの）は参考資料として添付し、「水防法に基づく図面ではない」と書いておきます。</li>" +
        "<li><b>洪水だけでなく内水も</b>確かめます。内水の図面は、作っていない市町村や、洪水と別の冊子のことがあります。</li></ul>" +
        '<p class="hy-links">' + (ll ? '<a class="btn" target="_blank" rel="noopener" href="https://disaportal.gsi.go.jp/maps/?ll=' + ll + '&z=16&base=pale">重ねるハザードマップでこの地点を開く</a> ' : "") +
        '<a class="btn" target="_blank" rel="noopener" href="https://disaportal.gsi.go.jp/hazardmap/">わがまちハザードマップ（市町村の図面の一覧）</a></p>' +
        '<p class="small muted">重ねるハザードマップ（国土交通省・国土地理院）は全国の参考の地図で、市町村の図面の代わりにはなりません。説明には市町村の最新の図面を使ってください。</p>';
    }
  };

  // ---------------------------------------------------------------- 画面に置く・計算する
  var ORDER = ["sekisan", "sell", "buy", "anbun", "buyer", "anbun2", "inshi", "hazard"];
  function place() {
    var s8 = $("s8"), notes = s8 && s8.closest("main > *");
    ORDER.forEach(function (k) {
      var P = ALL[k], id = "hy_" + k; if ($(id)) return;
      var sec = section(id, P.tab, P.h, P.title, P.lead, (P.form ? '<div class="hy-form">' + P.form + "</div>" : "") + '<div class="hy-res" id="hyr_' + k + '"></div>');
      if ((k === "sell" || k === "sekisan") && notes) notes.before(sec);
      else if (P.tab === "hanbai" && $("blkForm")) $("blkForm").after(sec);
      else { var last = main.lastElementChild; last.before(sec); }
    });
  }
  function fillInputs() {
    var o = mine();
    Array.prototype.forEach.call(main.querySelectorAll(".hy [data-h]"), function (el) {
      var k = el.getAttribute("data-h"), v = val(k);
      if (document.activeElement !== el && el.value !== String(v)) el.value = v;
      if (el.tagName === "SELECT" && !el.value && el.options.length) el.value = el.options[0].value;
      var s = el.closest(".hy-f") && el.closest(".hy-f").querySelector(".hy-src"), fv = factOf(k);
      var fromG = FACT[k] === "price", nm = fromG ? "販売条件の価格" : "資料";
      if (s) { if (!s.dataset.hint) s.dataset.hint = s.textContent; s.textContent = k !== "price" && o[k] != null && o[k] !== "" ? "手入力" + (fv && String(fv) !== String(o[k]) ? "（" + nm + "：" + fv + (fromG ? "万円" : "") + "）" : "") : fv && FACT[k] && k !== "price" ? nm + "から" : s.dataset.hint; s.classList.toggle("man", k !== "price" && o[k] != null && o[k] !== ""); }
    });
    Array.prototype.forEach.call(main.querySelectorAll(".hy [data-c]"), function (el) {
      var k = el.getAttribute("data-c"), def = el.getAttribute("data-def") === "1";
      if (k === "house" && mine()[k] == null) def = factOf("house") === "1";
      el.checked = on(k, def);
    });
    var mode = val("anMode") || "eval";
    Array.prototype.forEach.call(main.querySelectorAll(".hy-x"), function (x) { x.hidden = x.getAttribute("data-x") !== mode; });
  }
  function calcAll() {
    ORDER.forEach(function (k) { var box = $("hyr_" + k); if (!box) return; try { box.innerHTML = ALL[k].calc(); } catch (e) { box.innerHTML = '<p class="hy-wait">計算できませんでした（' + esc(e.message) + "）</p>"; } });
  }
  function refresh() { try { F = window.sxFacts ? window.sxFacts() || {} : {}; } catch (e) { F = {}; } fillInputs(); calcAll(); }
  main.addEventListener("input", function (e) {
    var el = e.target.closest && e.target.closest(".hy [data-h]"); if (!el) return;
    put(el.getAttribute("data-h"), el.value.trim()); fillInputs(); calcAll();
  });
  main.addEventListener("change", function (e) {
    var c = e.target.closest && e.target.closest(".hy [data-c]"), s = e.target.closest && e.target.closest(".hy select[data-h]");
    if (c) put(c.getAttribute("data-c"), c.checked ? "1" : "0");
    if (s) put(s.getAttribute("data-h"), s.value);
    if (c || s) { fillInputs(); calcAll(); }
  });
  place();
  refresh();
  document.addEventListener("sx:facts", refresh);
})();
