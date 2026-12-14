/* Googleドライブの公開リンクから資料を取ってくる部品。
   問い合わせ先は Google の窓口だけ。鍵は使う人が自分で作ったもので、URLには入れない。
   画面のことはここに書かない（node で試験できるように）。 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BukkenDrive = factory();
})(this, function () {
  "use strict";
  var API = "https://www.googleapis.com/drive/v3/files";
  var FOLDER = "application/vnd.google-apps.folder", SHORTCUT = "application/vnd.google-apps.shortcut", GOOGLE = "application/vnd.google-apps.";
  var EXPORTABLE = { "document": "ドキュメント", "spreadsheet": "スプレッドシート", "presentation": "スライド", "drawing": "図形描画" };
  var MAX_FILES = 50, MAX_DEPTH = 3, MAX_BYTES = 50 * 1024 * 1024, RETRIES = 2;
  var ID = "[\\w-]{10,}";

  function DriveError(message, status, reason) {
    var e = new Error(message); e.status = status || 0; e.reason = reason || ""; return e;
  }

  // 1本のリンクを読む。Googleドライブのリンクでなければ null。
  function parseLink(s) {
    var u;
    try { u = new URL(String(s).trim()); } catch (e) { return null; }
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (["drive.google.com", "docs.google.com", "drive.usercontent.google.com"].indexOf(u.hostname) < 0) return null;
    var path = u.pathname, q = u.searchParams, m, out = null;
    if ((m = path.match(new RegExp("/folders/(" + ID + ")")))) out = { kind: "folder", id: m[1] };
    else if ((m = path.match(new RegExp("/d/(" + ID + ")")))) out = { kind: "file", id: m[1] };
    else if (new RegExp("^" + ID + "$").test(q.get("id") || "")) out = { kind: /folderview/.test(path) ? "folder" : "file", id: q.get("id") };
    if (out && q.get("resourcekey")) out.resourceKey = q.get("resourcekey");
    return out;
  }

  // 貼られた文（メールの本文でもよい）からリンクを全部ひろう。同じものは1つにまとめる。
  function parseLinks(text) {
    var found = String(text || "").match(/https?:\/\/[^\s<>"'（）「」、。]+/g) || [], seen = {}, links = [], bad = 0, urls = [];
    found.forEach(function (raw) {
      var clean = raw.replace(/[).,;:!?\]]+$/, ""), p = parseLink(clean);
      if (!p) { bad++; if (urls.indexOf(clean) < 0) urls.push(clean); return; }
      if (!seen[p.id]) { seen[p.id] = 1; links.push(p); }
    });
    return { links: links, others: bad, otherUrls: urls };
  }

  // 短縮リンク（bit.ly・share.google など）の行き先を、不動産ツール用の中継に聞く（2026-12-12 SHUさん「短縮リンクでも対応できるように」）。
  // ブラウザだけでは短縮サービスの行き先を読めないため。中継が返すのは、行き先が Googleドライブのときのアドレスだけ。
  var RESOLVER = "https://fudosan-link.fudosan-tools.workers.dev/";
  async function resolveShort(urls, fetchFn) {
    var f = fetchFn || (typeof fetch === "function" ? fetch : null), got = [], errors = [];
    for (var i = 0; i < urls.length && i < 10; i++) {
      try {
        var r = await f(RESOLVER + "?u=" + encodeURIComponent(urls[i])), j = await r.json().catch(function () { return {}; });
        if (r.ok && j.url && parseLink(j.url)) got.push(j.url);
        else errors.push({ url: urls[i], message: j.error || "行き先を確認できませんでした" });
      } catch (e) { errors.push({ url: urls[i], message: "短縮リンクの行き先を確認できませんでした（通信）" }); }
    }
    return { urls: got, errors: errors };
  }

  // Google の返事を、使う人がすることの分かる言葉にする
  function explain(status, reason) {
    var r = String(reason || ""), kind = r.replace(/^API.KEY./, "");
    if (status === 0) return "Googleに接続できませんでした。通信状況をご確認ください";
    if (kind === "HTTP_REFERRER_BLOCKED") return "APIキーのウェブサイト制限に、このサイトが登録されていません。キーの設定をご確認ください";
    if (kind === "SERVICE_BLOCKED") return "APIキーのAPI制限に Google Drive API が含まれていません。キーの設定をご確認ください";
    if (kind === "INVALID" || r === "keyInvalid" || r === "badRequest") return "APIキーが無効です。貼り付けた内容をご確認ください（作成直後は有効になるまで数分かかる場合があります）";
    if (r === "accessNotConfigured" || r === "SERVICE_DISABLED") return "Google Cloud のプロジェクトで Google Drive API が有効になっていません";
    if (r === "downloadQuotaExceeded") return "このファイルはダウンロード回数の上限に達しています。時間をおくか、共有元にご確認ください";
    if (r === "cannotDownloadAbusiveFile") return "Googleが不審なファイルと判定したため、ダウンロードできません";
    if (r === "fileNotDownloadable" || r === "cannotExportFile" || r === "exportSizeLimitExceeded") return "この形式のファイルは取得できません（容量の大きいGoogleドキュメントなど）。PDFに変換してから読み込んでください";
    if (status === 404) return "ファイルが見つかりません。共有設定が「リンクを知っている全員」になっているか、リンクが正しいかをご確認ください";
    if (status === 429 || /rateLimit|userRateLimit|RATE_LIMIT/i.test(r)) return "アクセスが集中しています。しばらくしてから再度お試しください";
    if (status === 403) return "アクセスが拒否されました。共有設定が「リンクを知っている全員」か、共有元がダウンロードを制限していないかをご確認ください";
    if (status >= 500) return "Google側が混雑しています。しばらくしてから再度お試しください";
    return "取得できませんでした（" + status + "）";
  }

  function wait(ms, env) { return env && env.sleep ? env.sleep(ms) : new Promise(function (ok) { setTimeout(ok, ms); }); }

  async function ask(url, key, opts) {
    opts = opts || {};
    var fetcher = opts.fetch || (typeof fetch === "function" ? fetch.bind(globalThis) : null), headers = /^Bearer /.test(String(key)) ? { Authorization: key } : { "X-Goog-Api-Key": key };   // ログインした人の通行証（Bearer）か、APIキー
    if (opts.resourceKey && opts.id) headers["X-Goog-Drive-Resource-Keys"] = opts.id + "/" + opts.resourceKey;
    for (var n = 0; ; n++) {
      var r;
      try { r = await fetcher(url, { headers: headers, credentials: "omit" }); }
      catch (e) {
        if (n < RETRIES) { await wait(800 * (n + 1), opts); continue; }
        throw DriveError(explain(0), 0, "network");
      }
      if (r.ok) return r;
      var reason = "";
      try {
        var j = await r.json(), err = j.error || {}, info = (err.details || []).filter(function (d) { return d.reason; })[0];
        reason = info ? info.reason : ((err.errors || [])[0] || {}).reason || "";
      } catch (e2) {}
      var busy = r.status === 429 || r.status >= 500 || /^(rateLimitExceeded|userRateLimitExceeded)$/.test(reason);
      if (busy && n < RETRIES) { await wait(800 * (n + 1), opts); continue; }
      throw DriveError(explain(r.status, reason), r.status, reason);
    }
  }

  var FIELDS = "id,name,mimeType,size,resourceKey,shortcutDetails(targetId,targetMimeType,targetResourceKey)";

  async function getMeta(id, key, opts, resourceKey) {
    var r = await ask(API + "/" + encodeURIComponent(id) + "?supportsAllDrives=true&fields=" + encodeURIComponent(FIELDS), key, Object.assign({}, opts, { id: id, resourceKey: resourceKey }));
    return r.json();
  }

  async function listChildren(id, key, opts, resourceKey) {
    var all = [], token = "", q = "'" + id + "' in parents and trashed = false";
    do {
      var url = API + "?pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=" + encodeURIComponent("nextPageToken,files(" + FIELDS + ")") +
        "&q=" + encodeURIComponent(q) + (token ? "&pageToken=" + encodeURIComponent(token) : "");
      var j = await (await ask(url, key, Object.assign({}, opts, { id: id, resourceKey: resourceKey }))).json();
      all = all.concat(j.files || []);
      token = j.nextPageToken || "";
    } while (token);
    return all;
  }

  // 近道（ショートカット）は、指している先に置きかえる
  function resolve(f) {
    if (f.mimeType === SHORTCUT && f.shortcutDetails && f.shortcutDetails.targetId) {
      return { id: f.shortcutDetails.targetId, name: f.name, mimeType: f.shortcutDetails.targetMimeType || "", resourceKey: f.shortcutDetails.targetResourceKey, shortcut: true };
    }
    return f;
  }

  // 物件ノートで読める形かどうかを分ける
  function classify(f) {
    var mt = String(f.mimeType || ""), name = String(f.name || "");
    if (mt.indexOf(GOOGLE) === 0) {   // 名前が「〜.pdf」でも、Googleの書類はPDFに変えて取る
      var sub = mt.slice(GOOGLE.length);
      if (EXPORTABLE[sub]) return { ok: true, type: "application/pdf", exportPdf: true };
      return { ok: false, why: "この形のGoogleのファイルは読めません" };
    }
    if (mt === "application/pdf" || /\.pdf$/i.test(name)) return { ok: true, type: "application/pdf" };
    if (/^image\//.test(mt)) return { ok: true, type: mt };
    if (/^text\/plain/.test(mt) || /\.txt$/i.test(name)) return { ok: true, type: "text/plain" };
    if (/spreadsheet|ms-excel|\.xlsx?$/i.test(mt + " " + name)) return { ok: false, why: "Excelは読めません。PDFにしてください" };
    if (/wordprocessing|msword|\.docx?$/i.test(mt + " " + name)) return { ok: false, why: "Wordは読めません。PDFにしてください" };
    return { ok: false, why: "読めない形です" };
  }

  // リンクたちから、読むファイルの一覧を作る。
  // 返すもの：files（読むもの）、skipped（読まないもの）、errors（開けなかったリンク）、cut（多すぎて外した数）
  async function collect(links, key, opts) {
    opts = opts || {};
    var files = [], skipped = [], errors = [], seen = {}, seenFolder = {}, max = opts.maxFiles || MAX_FILES, cut = 0;
    function add(raw, prefix) {
      var f = resolve(raw);
      if (seen[f.id]) return;
      seen[f.id] = 1;
      var c = classify(f), label = (prefix || "") + (f.name || "名前なし");
      if (!c.ok) { skipped.push({ name: label, why: c.why }); return; }
      if (f.size && Number(f.size) > MAX_BYTES) { skipped.push({ name: label, why: "大きすぎます（" + Math.round(Number(f.size) / 1048576) + "MB。50MBまで）" }); return; }
      if (files.length >= max) { cut++; return; }
      files.push({ id: f.id, name: f.name || "名前なし", path: label, mimeType: f.mimeType, resourceKey: f.resourceKey, type: c.type, exportPdf: !!c.exportPdf });
    }
    async function walk(id, resourceKey, prefix, depth) {
      if (seenFolder[id]) return;
      seenFolder[id] = 1;
      var kids = await listChildren(id, key, opts, resourceKey);
      kids.sort(function (a, b) { return String(a.name).localeCompare(String(b.name), "ja", { numeric: true }); });
      for (var i = 0; i < kids.length; i++) {
        var k = resolve(kids[i]);
        if (k.mimeType === FOLDER) {
          if (depth >= MAX_DEPTH) { skipped.push({ name: prefix + k.name + "／", why: "フォルダの階が深すぎます（" + MAX_DEPTH + "階まで）" }); continue; }
          await walk(k.id, k.resourceKey, prefix + k.name + "／", depth + 1);
        } else add(k, prefix);
      }
    }
    for (var i = 0; i < links.length; i++) {
      var L = links[i];
      try {
        // フォルダも先に情報を聞く。非公開のフォルダは一覧だと「0件」としか返らず、見分けられないため。
        var meta = await getMeta(L.id, key, opts, L.resourceKey), t = resolve(meta);
        if (t.mimeType === FOLDER) await walk(t.id, t.resourceKey || L.resourceKey, "", 1);
        else add(meta.resourceKey ? meta : Object.assign({}, meta, { resourceKey: L.resourceKey }));
      } catch (e) { errors.push({ link: L, message: e.message, status: e.status, reason: e.reason }); }
    }
    return { files: files, skipped: skipped, errors: errors, cut: cut };
  }

  // 1つのファイルの中身を取ってくる。File を返す。
  async function download(f, key, opts) {
    var url = API + "/" + encodeURIComponent(f.id) + (f.exportPdf ? "/export?mimeType=application%2Fpdf" : "?alt=media&supportsAllDrives=true");
    var r = await ask(url, key, Object.assign({}, opts, { id: f.id, resourceKey: f.resourceKey }));
    var blob = await r.blob();
    if (blob.size > MAX_BYTES) throw DriveError("大きすぎます（50MBまで）");
    var name = f.exportPdf && !/\.pdf$/i.test(f.name) ? f.name + ".pdf" : f.name;
    return new File([blob], name, { type: f.type });
  }

  return { parseLink: parseLink, parseLinks: parseLinks, resolveShort: resolveShort, RESOLVER: RESOLVER, explain: explain, classify: classify, collect: collect, download: download, MAX_FILES: MAX_FILES };
});
