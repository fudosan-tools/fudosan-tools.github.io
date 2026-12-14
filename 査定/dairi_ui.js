/* 代理査定の画面（管理者としてログインしたときだけ account.js が読み込む）。
 * 計算は dairi_core.js（数字は持たない）。数字（設定表）はデータベースの private/dairi から受け取る。
 * 流れ：①エンド出口＝賃料×12÷必要利回り−修繕 → ②業者に売れる値段＝①−諸経費−利益 → ③仕入れ ≤ ②
 */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var ACC = null;
  var KINDS = [["戸建", "戸建・古家"], ["アパート", "アパート一棟（木造・軽量鉄骨）"], ["マンション", "マンション一棟（RC・S造）"], ["ビル", "ビル・店舗・事務所"], ["区分", "区分マンション"], ["土地", "土地"], ["底地", "底地"], ["借地", "借地権"], ["持分", "共有持分"], ["再建築不可", "再建築不可"]];
  var ZONES = [["", "市街化区域"], ["市街化調整区域", "市街化調整区域"], ["非線引き", "非線引き区域"]];
  var STRUCTS = [["木造", "木造"], ["軽量鉄骨", "軽量鉄骨"], ["S造", "鉄骨造"], ["RC", "RC・SRC"]];
  var FLAGS0 = [["kizonFutekikaku", "既存不適格（融資が付きにくい）"]];

  function opts(a, v) { return a.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === v ? " selected" : "") + ">" + x[1] + "</option>"; }).join(""); }
  function num(id) { var s = String(($(id) || {}).value || "").replace(/[,，\s]/g, ""); if (s === "") return null; var n = Number(s.replace(/[０-９．]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })); return isFinite(n) ? n : null; }
  function man(v) { return v == null ? "—" : Math.round(v).toLocaleString("ja-JP") + "万円"; }
  function pct(v) { return v == null ? "—" : (v * 100).toFixed(1).replace(/\.0$/, "") + "%"; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  // 査定β版の今の物件（所在・価格）を読む
  function current() {
    try { return JSON.parse(localStorage.getItem("fudosanSatei.v1") || "{}") || {}; } catch (e) { return {}; }
  }
  function splitAddr(s) {
    s = String(s || "").replace(/\s/g, "");
    var m = s.match(/^(東京都|北海道|京都府|大阪府|.{2,3}?県)(.+?市.+?区|.+?[市区町村])/);
    return m ? { pref: m[1], city: m[2] } : { pref: "", city: "" };
  }

  // 設定表から、人の名前やメモにつながる項目を外す（数字・項目名・ルール番号だけ残す）
  var DROP = { who: 1, note: 1, notes: 1, examples: 1, caution: 1, howChosen: 1, meta: 1, checks: 1, source: 1 };
  function clean(o) {
    if (Array.isArray(o)) return o.map(clean);
    if (o && typeof o === "object") { var r = {}; Object.keys(o).forEach(function (k) { if (!DROP[k]) r[k] = clean(o[k]); }); return r; }
    return o;
  }

  function build() {
    if ($("dairiSec")) return;
    var h8 = $("s8"); if (!h8) return;
    var sec = document.createElement("section");
    sec.id = "dairiSec"; sec.className = "dairi no-print";
    var st = current(), ad = splitAddr((st.pt && st.pt.label) || st.q || "");
    sec.innerHTML =
      '<h2 id="sDairi" data-en="PROXY APPRAISAL"><span class="no">管</span>代理査定<small class="dairi-tag">管理者のみ表示</small></h2>' +
      '<p class="small dairi-lead">エンドの出口（賃料×12÷必要利回り−修繕）から、業者に売れる値段（−諸経費−利益）を逆算し、仕入れの上限を出します。</p>' +
      '<div class="dairi-set" id="dairiSet" hidden><p class="small">設定表が未登録です。SSD の「設定表_クラウド用.json」を選んで登録してください（本人のアカウントだけが読めます）。</p>' +
      '<input type="file" id="dairiSetFile" accept=".json,application/json"> <span class="small" id="dairiSetMsg"></span></div>' +
      '<div class="dairi-form" id="dairiForm">' +
      '<div class="dairi-grid">' +
      f("都道府県", '<input id="dq_pref" value="' + esc(ad.pref) + '">') +
      f("市区町村", '<input id="dq_city" value="' + esc(ad.city) + '">') +
      f("種別", '<select id="dq_kind">' + opts(KINDS, "戸建") + "</select>") +
      f("区域区分", '<select id="dq_zone">' + opts(ZONES, "") + "</select>") +
      f("構造", '<select id="dq_struct">' + opts(STRUCTS, "木造") + "</select>") +
      f("築年（西暦）", '<input id="dq_built" inputmode="numeric" placeholder="例：1985">') +
      f("想定賃料（月・万円）", '<input id="dq_rent" inputmode="decimal" placeholder="底地は地代">') +
      f("現況賃料（月・万円）", '<input id="dq_rentNow" inputmode="decimal" placeholder="任意">') +
      f("状態", '<select id="dq_status"><option value="空室">空室</option><option value="賃貸中">賃貸中（オーナーチェンジ）</option><option value="全空">全空（一棟）</option></select>') +
      f("建物面積（㎡）", '<input id="dq_bldg" inputmode="decimal">') +
      f("土地面積（㎡）", '<input id="dq_land" inputmode="decimal">') +
      f("土地の成約坪単価（万円）", '<input id="dq_tsubo" inputmode="decimal" placeholder="土地で見るとき">') +
      f("地代（月・万円）", '<input id="dq_chidai" inputmode="decimal" placeholder="借地のとき">') +
      f("管理費等（月・万円）", '<input id="dq_kanri" inputmode="decimal" placeholder="区分のとき">') +
      f("修繕（万円）", '<input id="dq_repair" inputmode="decimal" placeholder="空欄＝延床×単価で概算">') +
      f("販売価格（万円）", '<input id="dq_price" inputmode="decimal" value="' + esc(st.gs && st.gs.price || "") + '">') +
      "</div>" +
      '<fieldset class="dairi-flags"><legend>リスク・条件</legend><div id="dq_flags"></div></fieldset>' +
      '<fieldset class="dairi-flags"><legend>土地の掛け目（土地で見るとき）</legend><div id="dq_conds"></div></fieldset>' +
      '<button type="button" class="btn primary" id="dq_go">代理査定する</button>' +
      "</div>" +
      '<div class="dairi-out" id="dairiOut"></div>';
    h8.parentNode.insertBefore(sec, h8);
    $("dq_go").addEventListener("click", run);
    $("dairiSetFile").addEventListener("change", upload);
    function f(lab, html) { return '<label class="dairi-f"><span>' + lab + "</span>" + html + "</label>"; }
  }

  function fillFlags(S) {
    var fl = FLAGS0.concat((S.yieldAdj || []).filter(function (a) { return a.type !== "info"; }).map(function (a) { return [a.key, a.label]; }));
    $("dq_flags").innerHTML = fl.map(function (x) { return '<label class="dairi-ck"><input type="checkbox" value="' + esc(x[0]) + '">' + esc(x[1]) + "</label>"; }).join("");
    var cs = ((S.landKakeme || {}).conditions || []);
    $("dq_conds").innerHTML = cs.map(function (c) { return '<label class="dairi-ck"><input type="checkbox" value="' + esc(c.key) + '">' + esc(c.label) + "（×" + c.v + "）</label>"; }).join("");
  }

  async function upload(ev) {
    var file = ev.target.files && ev.target.files[0], m = $("dairiSetMsg");
    if (!file) return;
    try {
      var obj = clean(JSON.parse(await file.text()));
      if (!obj.yield || !obj.costs || !obj.profit) throw new Error("設定表の形ではありません");
      await ACC.saveSettei(obj);
      m.textContent = "登録しました。"; $("dairiSet").hidden = true; $("dairiForm").hidden = false; fillFlags(obj);
    } catch (e) { m.textContent = "登録できませんでした：" + (e && (e.code || e.message) || e); }
    ev.target.value = "";
  }

  function run() {
    var S = ACC && ACC.settei, out = $("dairiOut");
    if (!S || !window.DairiCore) { out.textContent = "設定表が未登録です。"; return; }
    var kind = $("dq_kind").value, zone = $("dq_zone").value;
    var flags = [].slice.call($("dq_flags").querySelectorAll("input:checked")).map(function (x) { return x.value; });
    var conds = [].slice.call($("dq_conds").querySelectorAll("input:checked")).map(function (x) { return x.value; });
    var inp = {
      pref: $("dq_pref").value.trim(), city: $("dq_city").value.trim(), kind: kind, zoning: zone, structure: $("dq_struct").value,
      builtYear: num("dq_built"), rentEstMan: num("dq_rent"), rentNowMan: num("dq_rentNow"), status: $("dq_status").value,
      bldgM2: num("dq_bldg"), landM2: num("dq_land"), landTsuboMan: num("dq_tsubo"), chidaiMan: num("dq_chidai"), kanriMan: num("dq_kanri"),
      repairMan: num("dq_repair"), flags: flags, landConds: conds
    };
    if (inp.rentEstMan == null) delete inp.rentEstMan;
    var r;
    try { r = window.DairiCore.compute(inp, S); } catch (e) { out.textContent = "計算できませんでした：" + (e && e.message || e); return; }
    var price = num("dq_price");
    var rows = [], P = r.pick && r[r.pick];
    if (r.income) {
      var I = r.income;
      rows.push(["見方", "収益（" + esc(r.kindLabel || "") + "・" + esc(r.areaLabel || r.area) + "）"]);
      rows.push(["年間賃料", man(I.annualMan)]);
      rows.push(["必要利回り", pct(I.yield) + (I.yieldAdds.length ? "（" + esc(I.yieldAdds.join("・")) + "）" : "") + (I.yieldBorrowed ? "（近い地域の値）" : "")]);
      if (I.net) rows.push(["実質で見る", esc(I.net.how) + "・手取り" + man(I.net.noiMan)]);
      rows.push(["修繕", man(I.repair.v) + (I.repair.how ? "（" + esc(I.repair.how) + "）" : "")]);
      rows.push(["<b>①エンド出口</b>", "<b>" + man(I.endMan) + "</b>"]);
      rows.push(["諸経費", man(I.cost.v) + "（" + esc(I.cost.how) + "）"]);
      rows.push(["利益", man(I.profit.v) + "（" + esc(I.profit.how) + "）"]);
      rows.push(["<b>②業者に売れる値段</b>", "<b>" + man(I.gyoshaMan) + "</b>"]);
    }
    if (r.land) {
      var Ld = r.land;
      rows.push(["土地で見る", Ld.tsubo + "坪×" + Ld.tsuboMan + "万円＝" + man(Ld.jisseiMan) + (Ld.kakeme < 1 ? "×" + Ld.kakeme + "（" + esc(Ld.kakemeLabel) + "）" : "")]);
      rows.push(["解体・測量", man(Ld.demolish.v) + "・" + man(Ld.sokuryoMan)]);
      rows.push(["<b>①エンド出口（土地）</b>", "<b>" + man(Ld.endMan) + "</b>"]);
      rows.push(["諸経費・利益", man(Ld.cost.v) + "・" + man(Ld.profit.v)]);
      rows.push(["<b>②業者に売れる値段（土地）</b>", "<b>" + man(Ld.gyoshaMan) + "</b>"]);
    }
    var head = P ? '<div class="dairi-big"><div><span>③仕入れの上限</span><b>' + man(r.shiireMan) + "</b></div>" +
      (price ? "<div><span>販売価格との差</span><b>" + (r.gyoshaMan - price >= 0 ? "＋" : "−") + man(Math.abs(r.gyoshaMan - price)) + "</b></div>" : "") +
      "<div><span>採用</span><b>" + (r.pick === "income" ? "収益" : "土地") + "</b></div></div>" : "";
    out.innerHTML = head + (rows.length ? '<table class="dairi-tb">' + rows.map(function (x) { return "<tr><th>" + x[0] + "</th><td>" + x[1] + "</td></tr>"; }).join("") + "</table>" : "") +
      (r.notes.length ? '<ul class="small">' + r.notes.map(function (n) { return "<li>" + esc(n) + "</li>"; }).join("") + "</ul>" : "") +
      (P && P.minus ? '<p class="small dairi-warn">②がマイナスです。この条件では業者の利益が出ません。</p>' : "");
  }

  window.DairiUI = {
    show: function (acc) {
      ACC = acc; build();
      var sec = $("dairiSec"); if (!sec) return;
      sec.hidden = false;
      var has = !!(acc.settei && acc.settei.yield);
      $("dairiSet").hidden = has; $("dairiForm").hidden = !has;
      if (has) fillFlags(acc.settei);
    },
    hide: function () { var s = $("dairiSec"); if (s) { s.hidden = true; $("dairiOut").innerHTML = ""; } ACC = null; }
  };
})();
