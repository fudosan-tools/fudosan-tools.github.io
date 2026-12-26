/* 物件ノートの画面。物件と資料は、この端末のブラウザの中（IndexedDB）にだけ保存する。
   読み取りの部品（pdf.js と Tesseract.js）は data/parts/ に置いてあり、資料は外へ送らない。読む処理は 査定/reader.js。 */
(function () {
  "use strict";
  var X = window.BukkenExtract, T = window.BukkenTouki, DB_NAME = "fudosanBukken", STORE = "bukken";
  var SEND_KEY = "fudosanBukkenSend";
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  // ---------------------------------------------------------------- 保存
  var dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (ok, ng) {
      var r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE, { keyPath: "id" }); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { ng(r.error); };
    });
    return dbp;
  }
  function tx(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (ok, ng) {
        var t = d.transaction(STORE, mode), res = fn(t.objectStore(STORE));
        t.oncomplete = function () { ok(res && res.result); };
        t.onerror = t.onabort = function () { ng(t.error); };
      });
    });
  }
  var allP = function () { return tx("readonly", function (s) { return s.getAll(); }); };
  var putP = function (p) { return tx("readwrite", function (s) { return s.put(p); }); };
  var delP = function (id) { return tx("readwrite", function (s) { return s.delete(id); }); };

  var list = [], cur = null, saveTimer = null;
  function newId() { return "b" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function blank() { return { id: newId(), created: Date.now(), updated: Date.now(), docs: [], manual: {}, memo: "", parcelEdits: {}, manualParcels: [], checks: {}, keep: [], checker: "" }; }
  function fillIn(p) { p.parcelEdits = p.parcelEdits || {}; p.manualParcels = p.manualParcels || []; p.checks = p.checks || {}; p.keep = p.keep || []; return p; }
  function parcelsOf(p) { return T.judgeParcels(p.docs, p.parcelEdits, p.manualParcels); }
  // 筆の合計を、資料のひとつとして項目に入れる
  function docsWithSum(p) {
    var ps = parcelsOf(p);
    if (!ps.length) return p.docs;
    var m = T.summary(ps), f = {}, each = function (kind, k) { return ps.filter(function (x) { return x.kind === kind && x[k]; }).map(function (x) { return x[k]; }).join("、"); };
    if (m.hon) f.land = m.hon;
    if (m.floor) f.bldg = m.floor;
    if (m.shi) f.shido = m.shi + "㎡（持分をかけると " + m.shiShare + "㎡）";
    if (each("land", "chiban")) f.chiban = each("land", "chiban");
    if (each("bldg", "kaoku")) f.kaoku = each("bldg", "kaoku");
    // 所在は、筆ごとの謄本でいちばん多く読めた書き方を使う（画像から読むと1通ごとに字がくずれることがあるため。2026-12-26）
    var cnt = {}, best = null;
    ps.forEach(function (x) { if (!x.shozai) return; var k = String(x.shozai).replace(/\d+番地?.*$/, "").trim() || x.shozai; cnt[k] = (cnt[k] || 0) + 1; if (!best || cnt[k] > cnt[best]) best = k; });
    if (best) f.tokiShozai = best;
    // 1筆ごとの値は合計に入っているので、資料どうしの「ちがい」にしない
    var docs = p.docs.map(function (d) {
      if (!d.fields || !d.fields.parcels) return d;
      var g = Object.assign({}, d.fields); ["land", "bldg", "chiban", "kaoku", "tokiShozai"].forEach(function (k) { delete g[k]; });
      return Object.assign({}, d, { fields: g });
    });
    return [{ id: "sum", name: "筆ごとの合計", type: "touki", fields: f }].concat(docs);
  }
  function values(p) {
    var m = X.merge(docsWithSum(p)), o = {};
    X.FIELDS.forEach(function (f) {
      var k = f[0];
      if (p.manual[k] != null) o[k] = p.manual[k];
      else if (m[k] && m[k].length) o[k] = m[k][0].value;
    });
    return o;
  }
  function titleOf(p) { var v = values(p); return v.name || v.address || v.tokiShozai || "名前のない物件"; }
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      if (!cur) return;
      cur.updated = Date.now();
      putP(cur).then(function () { $("saveMsg").textContent = "この端末に保存しました"; renderList(); })
        .catch(function (e) { $("saveMsg").textContent = "保存できませんでした：" + (e && e.message || e) + "（端末の空きを確かめてください）"; });
    }, 300);
  }

  // ---------------------------------------------------------------- 一覧
  function renderList() {
    var q = $("q").value.trim();
    var rows = list.slice().sort(function (a, b) { return b.updated - a.updated; })
      .filter(function (p) { if (!q) return true; var v = values(p); return (titleOf(p) + " " + (v.address || "") + " " + (p.memo || "")).indexOf(q) >= 0; });
    $("emptyMsg").hidden = list.length > 0;
    $("plist").innerHTML = rows.map(function (p) {
      var v = values(p), bits = [];
      if (v.address && v.address !== titleOf(p)) bits.push(v.address);
      if (v.price != null) bits.push(v.price + "万円");
      bits.push("資料 " + p.docs.length + "件", new Date(p.updated).toLocaleDateString("ja-JP"));
      var cs = buildChecks(p), left = cs.filter(function (c) { return !isDone(p, c); }).length;
      return '<li class="' + (cur && cur.id === p.id ? "on" : "") + '"><button type="button" class="open" data-id="' + esc(p.id) + '"><b>' + esc(titleOf(p)) + "</b>" +
        (cs.length ? (left ? '<span class="badge">未確認 ' + left + "</span>" : '<span class="badge ok">確認ずみ</span>') : "") + "<small>" + esc(bits.join("／")) + "</small></button></li>";
    }).join("");
  }
  function open(p) {
    cur = p; $("editor").hidden = false; $("saveMsg").textContent = ""; $("fileStatus").textContent = "";
    fillIn(p);
    $("memo").value = p.memo || ""; $("checker").value = p.checker || "";
    renderList(); renderEditor();
  }
  function ensureCur() {
    if (cur) return cur;
    var p = blank(); list.push(p); open(p); return p;
  }

  // ---------------------------------------------------------------- 編集
  function renderEditor() {
    if (!cur) return;
    var types = X.TYPES.concat([{ id: "other", name: "そのほかの資料" }]);
    $("dlist").innerHTML = cur.docs.map(function (d) {
      var n = Object.keys(d.fields || {}).length;
      return '<li><div class="h"><span class="nm">' + esc(d.name) + "</span>" +
        '<select data-type="' + esc(d.id) + '" aria-label="資料の種類">' + types.map(function (t) { return '<option value="' + t.id + '"' + (t.id === d.type ? " selected" : "") + ">" + esc(t.name) + "</option>"; }).join("") + "</select>" +
        '<span class="small muted">' + n + "項目" + (d.ocr ? "・画像から読んだ" : "") + "</span>" +
        (d.blob ? '<button type="button" class="btn" data-view="' + esc(d.id) + '">元の資料</button>' : "") +
        '<button type="button" class="btn" data-rm="' + esc(d.id) + '">外す</button></div>' +
        (d.note ? '<p class="small note caution" style="margin:6px 0 0">' + esc(d.note) + "</p>" : "") +
        "<details><summary class=\"small\">読み取った文（取り消し線は下線として読んだ部分）</summary><pre>" + esc(T.applyKeep(d.text || "（文字がありません）", cur.keep)).split(T.ST).join("<s>").split(T.EN).join("</s>") + "</pre></details></li>";
    }).join("");
    renderParcels();
    var m = X.merge(docsWithSum(cur));
    $("ftable").innerHTML = X.FIELDS.map(function (f) {
      var k = f[0], cands = m[k] || [], manual = cur.manual[k], val = manual != null ? manual : cands.length ? cands[0].value : "";
      if (manual == null && !cands.length && !["name", "address", "price", "land", "bldg", "built", "structure", "evalLand", "evalBldg", "road", "rosenka"].includes(k)) return "";
      var from = manual != null ? "手で入れた値" : cands.length ? "資料：" + cands[0].docName : "";
      var others = cands.filter(function (c) { return String(c.value) !== String(val); });
      return '<div class="k"><label for="f_' + k + '">' + esc(f[1]) + (f[2] ? "（" + esc(f[2]) + "）" : "") + "</label></div>" +
        '<div class="v"><input type="text" id="f_' + k + '" data-k="' + k + '" value="' + esc(val) + '" autocomplete="off">' +
        (from ? '<span class="src">' + esc(from) + "</span>" : "") +
        (others.length ? '<div class="alt">' + others.map(function (c) { return '<button type="button" data-k="' + k + '" data-v="' + esc(c.value) + '">' + esc(c.value + (f[2] || "")) + "（" + esc(c.docName) + "）</button>"; }).join("") + "</div>" : "") + "</div>";
    }).join("");
    renderSend();
  }
  // ---------------------------------------------------------------- 筆の表と、人の確認（Wチェック）
  var ROLE_NG = ["本地", "私道", "対象外"];
  function label(x) { return x.kind === "bldg" ? "家屋番号 " + (x.kaoku || x.key) : "地番 " + (x.chiban || x.key); }
  function shareText(x) {
    if (x.humanShare) return x.humanShare.den + "分の" + x.humanShare.num;
    return x.owners && x.owners.length ? T.ownersText(x.owners) : x.manual ? "未入力" : x.redacted ? "黒塗りで読めません" : "読み取れていません";
  }
  function readNote(x, what) {
    var unread = what === "床面積" ? x.floorUnread : x.areaUnread, guess = what === "床面積" ? x.floorGuess : x.areaGuess, s = "";
    if (unread) s += "。" + what + "を読み取れませんでした。資料を見て確かめてください";
    if (guess) s += "。" + what + "は読みまちがいやすい数字を直した値です。資料と見くらべてください";
    if (x.readAlt) s += "。読み方によって " + x.readAlt.join("、") + " とも読めました";
    return s;
  }
  // 確認の質問。v は今の値で、値が変わったら答えをやり直す
  function buildChecks(p) {
    fillIn(p);
    var out = [], ps = parcelsOf(p);
    ps.forEach(function (x) {
      if (x.kind === "bldg") out.push({ id: "bld:" + x.key, kind: "bld", key: x.key, v: x.key + ":" + x.floorArea, q: label(x) + " の建物は、この物件のものであっていますか？", warn: !!(x.floorUnread || x.floorGuess || x.readAlt), why: [x.structure, x.floorArea && x.floorArea + "㎡"].filter(Boolean).join("・") + readNote(x, "床面積") });
      else out.push({ id: "role:" + x.key, kind: "role", key: x.key, v: x.role, q: label(x) + " は" + x.role + "であっていますか？", warn: (x.conf === "低" && !x.byHuman) || !!(x.areaUnread || x.areaGuess || x.readAlt),
        why: [x.area != null ? x.area + "㎡" : "", x.chimoku].filter(Boolean).join("・") + "。" + (x.reasons || []).join("。") + readNote(x, "地積") });
      var sum = x.owners && x.owners.length ? T.shareSum(x.owners) : null, noOwner = sum == null && !x.manual && !x.humanShare;
      out.push({ id: "share:" + x.key, kind: "share", key: x.key, v: shareText(x), q: noOwner ? label(x) + " の所有者と持分を読めませんでした。確かめましたか？" : label(x) + " の持分は「" + shareText(x) + "」であっていますか？", warn: noOwner || (sum != null && sum !== 1 && !x.humanShare), why: noOwner ? (x.redacted ? "所有者の部分が黒塗りのようです。" : "") + "黒塗りのない謄本で確かめ、「いいえ」から持分を入れてください。" : sum != null && sum !== 1 && !x.humanShare ? "持分を合計すると " + sum + " になり、1になりません。読み落としか、一部の持分だけの売買かもしれません。" : "" });
      (x.liens || []).forEach(function (l) { out.push({ id: "lien:" + x.key + ":" + l, kind: "ok", v: l, q: label(x) + " に「" + l + "」が残っていますが、あっていますか？", warn: true, why: "下線がある古い登記なら、消えているはずです。" }); });
      if (x.struck && x.struck.length) out.push({ id: "struck:" + x.key, kind: "struck", lines: x.struck, v: x.struck.join("／"), q: label(x) + " で、下線のある " + x.struck.length + " 行を古い情報として扱いました。あっていますか？", why: x.struck.join("　／　") });
    });
    // 土地と建物で、所有権の登記の数がちがえば知らせる（名義の持ち主がちがった時期があるかもしれない）
    var hb = ps.filter(function (x) { return x.kind === "bldg" && x.history && x.history.length; })[0];
    var hl = hb && ps.filter(function (x) { return x.kind === "land" && x.history && x.history.length && x.key.split("-")[0] === hb.key.replace("b:", "").split("-")[0]; })[0];
    if (hl && hb && hl.history.length !== hb.history.length) out.push({ id: "hist", kind: "ok", v: hl.history.length + "/" + hb.history.length, q: "土地と建物で、所有権の登記の数がちがいます（土地 " + hl.history.length + " 件・建物 " + hb.history.length + " 件）。理由を確かめましたか？", warn: true, why: "土地：" + hl.history.join("、") + "。建物：" + hb.history.join("、") + "。" });
    var m = X.merge(docsWithSum(p)), tot = T.summary(ps);
    X.FIELDS.forEach(function (f) {
      var k = f[0], c = m[k]; if (!c || !c.length || p.manual[k] != null) return;
      var ocrDoc = p.docs.find(function (d) { return d.id === c[0].docId && d.ocr; });
      if (c.length > 1) out.push({ id: "field:" + k, kind: "field", field: k, v: String(c[0].value), q: f[1] + "は「" + c[0].value + (f[2] || "") + "」であっていますか？", warn: true, why: "資料どうしで値がちがいます。" + c.map(function (x) { return x.docName + "：" + x.value; }).join("／") + (k === "land" && tot.shi && c.some(function (x) { return parseFloat(x.value) === Math.round((tot.hon + tot.shi) * 100) / 100; }) ? "。本地と私道を足すと " + Math.round((tot.hon + tot.shi) * 100) / 100 + "㎡ で、資料の面積と同じです。道路の分が入っています。" : "") });
      else if (ocrDoc && (f[2] || /地番|所有者/.test(f[1]))) out.push({ id: "field:" + k, kind: "field", field: k, v: String(c[0].value), q: f[1] + "は「" + c[0].value + (f[2] || "") + "」であっていますか？", why: "画像から読んだ値です（" + c[0].docName + "）。" });
    });
    return out;
  }
  function isDone(p, c) { var a = p.checks[c.id]; return !!(a && a.v === c.v && (a.ans === "yes" || a.ans === "fixed")); }
  function answer(c, ans, note) {
    cur.checks[c.id] = { ans: ans, v: c.v, by: cur.checker || "", at: new Date().toISOString(), note: note || (cur.checks[c.id] && cur.checks[c.id].note) || "" };
  }
  function renderParcels() {
    var ps = parcelsOf(cur);
    $("ptable").innerHTML = ps.length ? "<thead><tr><th>筆</th><th>判定</th><th>面積</th><th>地目</th><th>所有者と持分</th></tr></thead><tbody>" + ps.map(function (x) {
      return "<tr><td>" + esc(label(x)) + "</td><td>" + esc(x.role) + (x.byHuman ? "（人が直した）" : x.conf === "低" ? "（要確認）" : "") + "</td><td>" + (x.area != null ? esc(x.area) + "㎡" : x.floorArea ? esc(x.floorArea) + "㎡" : "—") + "</td><td>" + esc(x.chimoku || x.shurui || "—") + "</td><td>" + esc(shareText(x)) + "</td></tr>";
    }).join("") + "</tbody>" : '<tbody><tr><td class="small muted">筆はまだありません。謄本を入れるか、手で足してください。</td></tr></tbody>';
    $("maps").innerHTML = cur.docs.filter(function (d) { return (d.type === "kouzu" || d.type === "sokuryo") && (d.preview || d.blob); }).map(function (d) {
      var src = d.preview || (d.blob && /^image\//.test(d.blob.type) ? URL.createObjectURL(d.blob) : "");
      return src ? '<figure><a href="' + esc(src) + '" target="_blank" rel="noopener"><img src="' + esc(src) + '" alt="' + esc(d.name) + '"></a><figcaption>' + esc(d.name) + "（図の形は目で確かめてください）</figcaption></figure>" : "";
    }).join("");
    var cs = buildChecks(cur), done = cs.filter(function (c) { return isDone(cur, c); }).length;
    $("chkbar").textContent = cs.length ? "人の確認：" + done + "／" + cs.length + (done === cs.length ? "　すべて確認しました" : "　残り " + (cs.length - done)) : "確かめる項目はまだありません。";
    $("chks").innerHTML = cs.map(function (c) {
      var a = cur.checks[c.id], d = isDone(cur, c), no = a && a.v === c.v && a.ans === "no";
      var fix = "";
      if (no) {
        if (c.kind === "role") fix = "選び直す：" + ROLE_NG.map(function (r) { return '<button type="button" class="btn" data-pick="' + r + '">' + r + "</button>"; }).join(" ");
        else if (c.kind === "struck") fix = "下線ではない行を押すと、今の情報として読み直します。" + c.lines.map(function (l, i) { return '<div style="margin-top:6px"><button type="button" class="btn" data-unstruck="' + i + '">' + esc(l) + "</button></div>"; }).join("");
        else if (c.kind === "share") fix = '持分：<input type="number" data-den min="1" style="width:5em" aria-label="分母">分の<input type="number" data-num min="0" style="width:5em" aria-label="分子"> <button type="button" class="btn" data-setshare="1">直す</button>';
        else if (c.kind === "field") fix = '正しい値：<input type="text" data-val style="max-width:14em" aria-label="正しい値"> <button type="button" class="btn" data-setval="1">直す</button>';
        fix = '<div class="fix">' + fix + '<textarea data-comment placeholder="コメント（例：私道です、持分8分の1、地番は123番457、面積45.5㎡）">' + esc(a.note || "") + '</textarea><button type="button" class="btn" data-cmt="1">コメントを読みとって直す</button><span class="small muted" data-cmtmsg>' + esc(a.msg || "") + "</span></div>";
      }
      return '<div class="chk' + (d ? " done" : "") + (c.warn && !d ? " warn" : "") + '" data-c="' + esc(c.id) + '"><div class="q">' + esc(c.q) + "</div>" + (c.why ? '<p class="why">' + esc(c.why) + "</p>" : "") +
        '<div class="ans"><button type="button" class="btn' + (d ? " on" : "") + '" data-yes="1">はい</button><button type="button" class="btn' + (no ? " on" : "") + '" data-no="1">いいえ</button></div>' + fix + "</div>";
    }).join("");
    var left = cs.length - done;
    $("sendWarn").hidden = !left;
    $("sendWarn").textContent = left ? "人の確認がまだ " + left + " 件残っています。送る値が正しいとは限りません。" : "";
  }
  function reread() { cur.docs.forEach(function (d) { d.fields = X.extract(T.applyKeep(d.text || "", cur.keep), d.type, d.name).fields; }); }
  function editParcel(key, o) { cur.parcelEdits[key] = Object.assign(cur.parcelEdits[key] || {}, o); }
  $("chks").addEventListener("click", function (e) {
    var t = e.target, box = t.closest && t.closest("[data-c]"); if (!box || t.tagName !== "BUTTON") return;
    var c = buildChecks(cur).find(function (x) { return x.id === box.getAttribute("data-c"); }); if (!c) return;
    function finish(afterKey) {
      var fresh = buildChecks(cur).find(function (x) { return x.id === (afterKey || c.id); });
      if (fresh) { var note = box.querySelector("[data-comment]"); cur.checks[fresh.id] = { ans: "fixed", v: fresh.v, by: cur.checker || "", at: new Date().toISOString(), note: note ? note.value : "" }; }
      saveSoon(); renderEditor();
    }
    if (t.hasAttribute("data-yes")) { answer(c, "yes"); saveSoon(); renderEditor(); return; }
    if (t.hasAttribute("data-no")) { answer(c, "no"); saveSoon(); renderEditor(); return; }
    if (t.hasAttribute("data-pick")) { editParcel(c.key, { role: t.getAttribute("data-pick") }); finish(); return; }
    if (t.hasAttribute("data-unstruck")) { cur.keep.push(c.lines[+t.getAttribute("data-unstruck")]); reread(); saveSoon(); renderEditor(); return; }
    if (t.hasAttribute("data-setshare")) {
      var den = +box.querySelector("[data-den]").value, n = +box.querySelector("[data-num]").value;
      if (den > 0 && n >= 0) { editParcel(c.key, { share: { den: den, num: n } }); finish(); } return;
    }
    if (t.hasAttribute("data-setval")) { var val = box.querySelector("[data-val]").value.trim(); if (val) { cur.manual[c.field] = val; delete cur.checks[c.id]; saveSoon(); renderEditor(); } return; }
    if (t.hasAttribute("data-cmt")) {
      var text = box.querySelector("[data-comment]").value, r = T.parseComment(text), bits = [], a = cur.checks[c.id];
      if (c.key) {
        if (r.role) { editParcel(c.key, { role: r.role }); bits.push(r.role); }
        if (r.share) { editParcel(c.key, { share: r.share }); bits.push("持分" + r.share.den + "分の" + r.share.num); }
        if (r.area != null) { editParcel(c.key, { area: r.area }); bits.push("面積" + r.area + "㎡"); }
        if (r.chiban) { editParcel(c.key, { chiban: r.chiban }); bits.push("地番" + r.chiban); }
      }
      if (bits.length) { finish(); return; }
      a.note = text; a.msg = "直す内容を読みとれなかったので、メモとして残しました。選び直すか、値を入れてください。";
      saveSoon(); renderEditor();
    }
  });
  $("checker").addEventListener("input", function () { if (cur) { cur.checker = this.value; saveSoon(); } });
  $("aBtn").addEventListener("click", function () {
    var ch = $("aChiban").value.trim(); if (!ch || !T.chibanKey(ch)) { $("aChiban").focus(); return; }
    ensureCur().manualParcels.push({ chiban: ch, area: parseFloat($("aArea").value) || null, chimoku: $("aChimoku").value.trim() });
    $("aChiban").value = $("aArea").value = $("aChimoku").value = "";
    saveSoon(); renderEditor();
  });
  function num(v) { var n = parseFloat(String(v == null ? "" : v).replace(/,/g, "")); return isFinite(n) ? n : null; }
  function renderSend() {
    var v = values(cur), q = new URLSearchParams();
    var addr = v.address || v.tokiShozai;
    if (addr) q.set("addr", addr);
    if (num(v.land)) q.set("area", num(v.land));
    if (num(v.price)) q.set("price", num(v.price));
    if (num(v.bldg)) q.set("floor", num(v.bldg));
    var y = /^(\d{4})/.exec(v.built || ""); if (y) q.set("built", y[1]);
    var sc = X.structCode(v.structure || ""); if (sc) q.set("struct", sc);
    if (v.youto) q.set("youto", v.youto);
    if (v.road) q.set("road", v.road);
    if (num(v.rosenka)) q.set("rosenka", num(v.rosenka));
    $("toSekisan").href = "../シミュレーター/sekisan.html?" + q.toString();
    var c = new URLSearchParams();
    if (num(v.price)) c.set("total", num(v.price));
    if (num(v.evalLand)) c.set("evalLand", num(v.evalLand));
    if (num(v.evalBldg)) c.set("evalBldg", num(v.evalBldg));
    $("toChukai").href = "../シミュレーター/chukai.html" + (c.toString() ? "?" + c.toString() : "");
    $("toSurvey").href = "../物件調査/index.html" + (addr ? "?q=" + encodeURIComponent(addr) : "");
  }

  // ---------------------------------------------------------------- 読む部品
  // 読み取りは 査定/reader.js（査定β版と同じもの）を使う。前は写しを持っていて、直しが片方にしか入らなかった（2026-12-26）。
  // ページごとの読み分け・まとめたPDFを資料ごとに分ける・謄本の地紋を消す・評価証明の価格の欄・下線の見分けは、あちらにある。
  var R = window.SateiReader, ocrRed = 0;
  async function readFile(file, status) { var r = await R.read(file, status); ocrRed = r.red || 0; return r; }
  function addOne(name, res, blob, forced) {
    var p = ensureCur(), r = X.extract(res.text || "", forced || null, name);
    if (res.again && res.again.length && r.fields.parcels) {
      T.reread(r.fields.parcels, res.again.map(function (x) { return X.extract(x, r.type, name).fields.parcels; }));
      // 読み直しで決めた値を、資料の項目にも入れなおす（面積・新築の年）
      var lp = r.fields.parcels.filter(function (x) { return x.kind === "land"; }).sort(function (a, b) { return (b.area || 0) - (a.area || 0); })[0], bp = r.fields.parcels.filter(function (x) { return x.kind === "bldg"; })[0];
      if (lp && lp.area != null) r.fields.land = lp.area;
      if (bp && bp.floorArea != null) r.fields.bldg = bp.floorArea;
      if (bp && bp.newBuilt && X.ymOf(bp.newBuilt)) r.fields.built = X.ymOf(bp.newBuilt);
    }
    if (res.red && r.fields.parcels) r.fields.parcels.forEach(function (x) { x.redacted = true; });
    p.docs.push({ id: newId(), name: name, type: r.type, fields: r.fields, text: res.text || "", ocr: !!res.ocr, note: res.note || "", blob: blob || null, preview: res.preview || null, driveId: res.driveId || undefined });
  }
  function addDoc(name, res, blob) {
    // 概要書・謄本・評価証明などを1つにまとめたPDFは、資料ごと（謄本は1通ごと）に分けて入れる。種類はページから分かったものを使う
    if (res.parts && res.parts.length > 1) {
      res.parts.forEach(function (pt, k) {
        addOne(name + "（" + pt.label + "）", { text: pt.text, again: pt.again, ocr: pt.ocr, red: pt.kind === "touki" ? res.red : 0, note: pt.ocr ? "画像から読んだ文です。数字を必ず資料と見くらべてください。" : "", preview: k ? null : res.preview, driveId: k ? undefined : res.driveId },
          k ? null : blob, X.TYPE_BY_ID[pt.kind] ? pt.kind : "other");
      });
    } else addOne(name, res, blob, null);
    saveSoon();
  }

  // ---------------------------------------------------------------- 操作
  $("newBtn").addEventListener("click", function () { var p = blank(); list.push(p); open(p); $("editor").scrollIntoView({ block: "start" }); });
  $("q").addEventListener("input", renderList);
  $("plist").addEventListener("click", function (e) {
    var b = e.target.closest("[data-id]"); if (!b) return;
    var p = list.find(function (x) { return x.id === b.getAttribute("data-id"); }); if (p) open(p);
  });
  $("file").addEventListener("change", async function () {
    var files = Array.prototype.slice.call(this.files), st = $("fileStatus"), done = 0, bad = [];
    this.value = "";
    if (!files.length) return;
    ensureCur();
    for (var i = 0; i < files.length; i++) {
      try {
        ocrRed = 0;
        var res = await readFile(files[i], function (m) { st.textContent = "（" + (i + 1) + "／" + files.length + "）" + m; });
        res.red = ocrRed;
        addDoc(files[i].name, res, files[i]);
        done++; renderEditor();
      } catch (e) { bad.push(files[i].name + "（" + (e && e.message || e) + "）"); }
    }
    st.textContent = done + "件を読みました。" + (bad.length ? "読めなかった資料：" + bad.join("、") : "下の項目を資料と見くらべてください。");
  });
  // ---------------------------------------------------------------- Googleドライブのリンク
  var D = window.BukkenDrive, DRIVE_KEY = "fudosanDriveKey", driveStop = false;
  function savedKey() { try { return localStorage.getItem(DRIVE_KEY) || ""; } catch (e) { return ""; } }
  function showKey() {
    var has = !!savedKey();
    $("driveKeyInput").hidden = has; $("driveKeySaved").hidden = !has;
  }
  function driveNote(cls, text) {
    var li = document.createElement("li"); if (cls) li.className = cls; li.textContent = text; $("driveResult").appendChild(li);
  }
  $("driveSite").textContent = location.host + "/*";
  showKey();
  $("driveKeyDel").addEventListener("click", function () {
    try { localStorage.removeItem(DRIVE_KEY); } catch (e) {}
    $("driveKey").value = ""; showKey(); $("driveStatus").textContent = "鍵を消しました。";
  });
  $("driveStop").addEventListener("click", function () { driveStop = true; this.disabled = true; $("driveStatus").textContent = "いま読んでいる資料が終わったら止めます。"; });
  $("driveBtn").addEventListener("click", async function () {
    var btn = this, st = $("driveStatus"), box = $("driveResult"), typed = $("driveKey").value.trim(), key = typed || savedKey();
    box.textContent = "";
    var parsed = D.parseLinks($("driveLinks").value);
    // 短縮リンク（bit.ly・share.google など）は、先に中継で行き先に直す（2026-12-12 SHUさん「短縮リンクでも対応できるように」）
    if (parsed.otherUrls && parsed.otherUrls.length && D.resolveShort) {
      st.textContent = "短縮リンクの行き先を確かめています…";
      var rs = await D.resolveShort(parsed.otherUrls);
      rs.errors.forEach(function (e) { driveNote("", "開けなかったリンク：" + e.url + "（" + e.message + "）"); });
      if (rs.urls.length) parsed = D.parseLinks($("driveLinks").value + "\n" + rs.urls.join("\n"));
    }
    if (!parsed.links.length) { st.textContent = "Googleドライブのリンクが見つかりません。フォルダかファイルのリンクを貼ってください（短縮リンクも使えます）。"; return; }
    if (!key) { st.textContent = "Googleの鍵を入れてください。作り方は「鍵の作り方」にあります。"; return; }
    if (/\s/.test(key)) { st.textContent = "鍵に空白がまざっています。貼り直してください。"; return; }
    btn.disabled = true; driveStop = false; $("driveStop").hidden = false; $("driveStop").disabled = false;
    try {
      st.textContent = "リンクの中身を確かめています…";
      var got = await D.collect(parsed.links, key), p = got.files.length ? ensureCur() : null, have = {}, added = 0, same = 0, bad = [], seenN = 0, moved = false;
      got.errors.forEach(function (e) { driveNote("", "開けなかったリンク：" + e.message); });
      // 鍵が使えたときだけ覚える（まちがった鍵を残さないため）。「見つからない」は鍵が通ったあとの返事。
      if (typed && (got.errors.length < parsed.links.length || got.errors.some(function (e) { return e.status === 404; }))) { try { localStorage.setItem(DRIVE_KEY, typed); } catch (e) {} $("driveKey").value = ""; showKey(); }
      if (p) p.docs.forEach(function (d) { if (d.driveId) have[d.driveId] = 1; });
      for (var i = 0; i < got.files.length && !driveStop; i++) {
        var f = got.files[i];
        seenN = i + 1;
        if (have[f.id]) { same++; continue; }
        if (cur !== p) { driveStop = true; moved = true; break; }
        var head = "（" + (i + 1) + "／" + got.files.length + "）";
        try {
          st.textContent = head + f.name + "：取ってきています";
          var file = await D.download(f, key);
          ocrRed = 0;
          var res = await readFile(file, function (m) { st.textContent = head + m; });
          res.red = ocrRed; res.driveId = f.id;
          if (cur !== p) { driveStop = true; moved = true; break; }
          addDoc(f.name, res, file);
          have[f.id] = 1; added++; renderEditor();
        } catch (e) { bad.push(f.path + "（" + (e && e.message || e) + "）"); }
      }
      var left = driveStop ? got.files.length - seenN : 0;
      got.skipped.forEach(function (x) { driveNote("", "読まなかった資料：" + x.name + "（" + x.why + "）"); });
      bad.forEach(function (x) { driveNote("", "読めなかった資料：" + x); });
      if (same) driveNote("", "この物件にもう入っているので、読まなかった資料：" + same + "件");
      if (got.cut) driveNote("", "多すぎるので、はじめの" + D.MAX_FILES + "件だけ読みました（残り" + got.cut + "件）");
      if (moved) driveNote("", "読んでいる途中で別の物件を開いたので、止めました。読んでいた資料は入っていません");
      else if (left > 0) driveNote("", "止めたので、読まなかった資料：" + left + "件");
      if (parsed.others) driveNote("", "Googleドライブ以外のリンクは飛ばしました：" + parsed.others + "本");
      if (!got.files.length && !got.errors.length && !got.skipped.length) driveNote("", "フォルダの中に資料がありません");
      st.textContent = added ? added + "件を読みました。下の項目を資料と見くらべてください。" : "新しく読んだ資料はありません。下の説明を確かめてください。";
      if (added && !got.errors.length && !bad.length && !left && !moved && !got.cut) $("driveLinks").value = "";
    } catch (e) {
      st.textContent = "読めませんでした：" + (e && e.message || e);
    } finally {
      btn.disabled = false; $("driveStop").hidden = true;
    }
  });

  $("pasteBtn").addEventListener("click", function () {
    var t = $("src").value.trim(); if (!t) return;
    addDoc("貼りつけた文 " + new Date().toLocaleString("ja-JP"), { text: t }); $("src").value = ""; renderEditor();
  });
  $("dlist").addEventListener("change", function (e) {
    var id = e.target.getAttribute("data-type"); if (!id) return;
    var d = cur.docs.find(function (x) { return x.id === id; }); if (!d) return;
    var r = X.extract(T.applyKeep(d.text || "", cur.keep), e.target.value, d.name); d.type = e.target.value; d.fields = r.fields;
    saveSoon(); renderEditor();
  });
  $("dlist").addEventListener("click", function (e) {
    var rm = e.target.getAttribute("data-rm"), view = e.target.getAttribute("data-view");
    if (rm && confirm("この資料を物件から外しますか？（読み取った値も消えます）")) { cur.docs = cur.docs.filter(function (d) { return d.id !== rm; }); saveSoon(); renderEditor(); }
    if (view) { var d = cur.docs.find(function (x) { return x.id === view; }); if (d && d.blob) window.open(URL.createObjectURL(d.blob), "_blank", "noopener"); }
  });
  $("ftable").addEventListener("input", function (e) {
    var k = e.target.getAttribute("data-k"); if (!k) return;
    var v = e.target.value.trim(), m = X.merge(cur.docs)[k];
    if (v === "" && !(m && m.length)) delete cur.manual[k]; else cur.manual[k] = v;
    var s = e.target.parentNode.querySelector(".src"); if (s) s.textContent = "手で入れた値";
    saveSoon(); renderSend();
  });
  $("ftable").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-v]"); if (!b) return;
    cur.manual[b.getAttribute("data-k")] = b.getAttribute("data-v");
    saveSoon(); renderEditor();
  });
  $("memo").addEventListener("input", function () { if (cur) { cur.memo = this.value; saveSoon(); } });
  $("delBtn").addEventListener("click", function () {
    if (!cur || !confirm("「" + titleOf(cur) + "」を消しますか？書き出していなければ元に戻せません。")) return;
    var id = cur.id;
    delP(id).then(function () { list = list.filter(function (p) { return p.id !== id; }); cur = null; $("editor").hidden = true; renderList(); });
  });
  // マイソクへは、文をいちど端末に置いてから開く
  $("toMaisoku").href = "../マイソク/index.html#from=bukken";
  $("toMaisoku").addEventListener("click", function () {
    if (!cur) return;
    try { localStorage.setItem(SEND_KEY, cur.docs.map(function (d) { return d.text || ""; }).join("\n")); } catch (e) {}
  });

  // ---------------------------------------------------------------- 書き出しと読みこみ（元のファイルは入れず、文と項目だけ）
  $("exportBtn").addEventListener("click", function () {
    var data = { kind: "fudosan-bukken", v: 1, at: new Date().toISOString(), items: list.map(function (p) {
      return Object.assign({}, p, { docs: p.docs.map(function (d) { var o = Object.assign({}, d); delete o.blob; delete o.preview; return o; }) });
    }) };
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
    a.download = "物件ノート_" + new Date().toISOString().slice(0, 10) + ".json";
    a.click();
    $("listStatus").textContent = list.length + "件を書き出しました。元のPDFや画像は入っていません。個人の情報を含むので、置き場所に気をつけてください。";
  });
  $("importFile").addEventListener("change", async function () {
    var f = this.files[0], st = $("listStatus"); this.value = "";
    if (!f) return;
    try {
      var data = JSON.parse(await f.text());
      if (data.kind !== "fudosan-bukken" || !Array.isArray(data.items)) throw new Error("物件ノートのファイルではありません");
      var n = 0;
      for (var i = 0; i < data.items.length; i++) {
        var p = data.items[i];
        if (!p || typeof p.id !== "string" || !Array.isArray(p.docs)) continue;
        p.manual = p.manual && typeof p.manual === "object" ? p.manual : {};
        fillIn(p);
        if (list.some(function (x) { return x.id === p.id; })) continue;   // すでにある物件は上書きしない
        await putP(p); list.push(p); n++;
      }
      st.textContent = n + "件を読みこみました（同じ物件はそのままにしました）。"; renderList();
    } catch (e) { st.textContent = "読みこめませんでした：" + (e && e.message || e); }
  });

  // ---------------------------------------------------------------- 始め
  if (!window.indexedDB) { $("listStatus").textContent = "このブラウザでは保存が使えません。"; }
  allP().then(function (rows) {
    list = (rows || []).map(fillIn); renderList();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
  }).catch(function (e) { $("listStatus").textContent = "保存した物件を読めませんでした：" + (e && e.message || e); renderList(); });
})();
