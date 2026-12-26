/* 査定β版：PDF・画像から文字を読む部品。物件ノート（物件ノート/app.js の「読む部品」）と同じ処理を、画面から切りはなして使えるようにしたもの。
   物件ノートの読み取りを直したときは、ここも同じように直す（2026-12-05 に写した）。
   読み取りの部品（pdf.js・Tesseract.js）は 物件ノート/data/parts/ のものを使い、資料は外へ送らない。 */
(function () {
  "use strict";
  var X = window.BukkenExtract, T = window.BukkenTouki;
  var PARTS = new URL("../物件ノート/data/parts/", location.href).href;
  var MAX_PDF_PAGES = 40, MAX_OCR_PAGES = 30;
  // ---------------------------------------------------------------- 読む部品
  function loadScript(url) {
    return new Promise(function (ok, ng) {
      var s = document.createElement("script"); s.src = url; s.onload = ok;
      s.onerror = function () { ng(new Error("読み取りの部品を読みこめませんでした。インターネットの接続を確かめてください")); };
      document.head.appendChild(s);
    });
  }
  var pdfReady = null, ocrReady = null;
  function pdfLib() {
    if (!pdfReady) pdfReady = loadScript(PARTS + "pdf.min.js").then(function () { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PARTS + "pdf.worker.min.js"; return window.pdfjsLib; }).catch(function (e) { pdfReady = null; throw e; });
    return pdfReady;
  }
  function ocrWorker(status) {
    if (!ocrReady) ocrReady = loadScript(PARTS + "tesseract.min.js").then(function () {
      return window.Tesseract.createWorker("jpn", 1, { workerPath: PARTS + "worker.min.js", corePath: PARTS, langPath: PARTS.replace(/\/$/, ""), gzip: true, workerBlobURL: false, logger: function (m) {
        if (m.status === "loading language traineddata" && status) status("読み取りの部品を準備しています（" + Math.round((m.progress || 0) * 100) + "%）");
      } });
    }).catch(function (e) { ocrReady = null; throw e; });
    return ocrReady;
  }
  // ページの横線を集める（下線を見つけるため）
  async function hLines(page, lib) {
    var ol = await page.getOperatorList(), O = lib.OPS, ctm = [1, 0, 0, 1, 0, 0], st = [], segs = [];
    function pt(x, y) { return [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]]; }
    function add(x0, y0, x1, y1) { var a = pt(x0, y0), b = pt(x1, y1); if (Math.abs(a[1] - b[1]) < 0.8 && Math.abs(a[0] - b[0]) > 3) segs.push({ x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y: (a[1] + b[1]) / 2 }); }
    for (var i = 0; i < ol.fnArray.length; i++) {
      var fn = ol.fnArray[i], a = ol.argsArray[i];
      if (fn === O.save) st.push(ctm.slice());
      else if (fn === O.restore) ctm = st.pop() || ctm;
      else if (fn === O.transform) ctm = [ctm[0] * a[0] + ctm[2] * a[1], ctm[1] * a[0] + ctm[3] * a[1], ctm[0] * a[2] + ctm[2] * a[3], ctm[1] * a[2] + ctm[3] * a[3], ctm[0] * a[4] + ctm[2] * a[5] + ctm[4], ctm[1] * a[4] + ctm[3] * a[5] + ctm[5]];
      else if (fn === O.constructPath) {
        var k = 0, cx = 0, cy = 0, c = a[1];
        a[0].forEach(function (op) {
          if (op === O.rectangle) { if (Math.abs(c[k + 3]) < 2) add(c[k], c[k + 1] + c[k + 3] / 2, c[k] + c[k + 2], c[k + 1] + c[k + 3] / 2); k += 4; }
          else if (op === O.moveTo) { cx = c[k]; cy = c[k + 1]; k += 2; }
          else if (op === O.lineTo) { add(cx, cy, c[k], c[k + 1]); cx = c[k]; cy = c[k + 1]; k += 2; }
          else if (op === O.curveTo) k += 6;
          else if (op === O.curveTo2 || op === O.curveTo3) k += 4;
        });
      }
    }
    return segs;
  }
  // 文字のすぐ下に線があり、線の長さが文字の幅に近ければ下線。長すぎる線は表の罫線として外す
  function underlined(it, segs, items) {
    var x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 10, w = it.width || 0;
    if (!(w > 0) || !it.str.trim()) return false;
    return segs.some(function (s) {
      if (s.y < y - h * 0.45 || s.y > y + h * 0.12) return false;
      var over = Math.min(s.x1, x + w) - Math.max(s.x0, x);
      if (over < w * 0.6) return false;
      var span = 0;
      items.forEach(function (o) {
        if (typeof o.str !== "string" || !o.str.trim() || Math.abs(o.transform[5] - y) > h * 0.4) return;
        var ov = Math.min(s.x1, o.transform[4] + (o.width || 0)) - Math.max(s.x0, o.transform[4]);
        if (ov > 0) span += ov;
      });
      return (s.x1 - s.x0) <= span * 1.6 + h;
    });
  }
  function textFromItems(items, segs) {
    var out = "", lastY = null, lastEnd = null;
    items.forEach(function (it) {
      if (typeof it.str !== "string") return;
      var x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 10;
      if (lastY != null && Math.abs(y - lastY) > h * 0.6) out += "\n";
      else if (lastEnd != null && x - lastEnd > h * 0.8) out += "\t";
      out += segs && underlined(it, segs, items) ? T.ST + it.str + T.EN : it.str;
      if (it.hasEOL) { out += "\n"; lastY = null; lastEnd = null; return; }
      lastY = y; lastEnd = x + (it.width || 0);
    });
    return out;
  }
  async function toCanvas(src) {
    if (src.getContext) return src;
    var bmp = await createImageBitmap(src), c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    var ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0);
    return c;
  }
  // 言葉のすぐ下に、言葉の幅いっぱいの黒い横線があれば下線。行の幅をはるかにこえる線は表の罫線として外す
  function wordUnderlined(px, W, H, b, lineW, strict) {
    var w = b.x1 - b.x0, hh = b.y1 - b.y0; if (w < 3 || hh < 3) return false;
    for (var y = Math.max(0, b.y1 - 2); y < Math.min(H, b.y1 + Math.max(4, hh * 0.35)); y++) {
      var dark = 0;
      for (var x = b.x0; x < b.x1; x++) { var i = (y * W + x) * 4; if (px[i] < 130 && px[i + 1] < 130 && px[i + 2] < 130) dark++; }
      if (dark < w * 0.85) continue;
      var l = b.x0, r = b.x1;
      var isD = function (xx) { var j = (y * W + xx) * 4; return px[j] < 130 && px[j + 1] < 130 && px[j + 2] < 130; };
      while (l > 0 && isD(l - 1)) l--;
      while (r < W - 1 && isD(r + 1)) r++;
      if (r - l > lineW * 1.6 + hh) continue;
      // スキャンの謄本は、表の欄の下の罫線が字のすぐ下を通る。字の幅より大きくはみ出す線は下線ではない（2026-12-26）
      if (strict && r - l > Math.max(w * 2.5, w + hh * 3)) continue;
      // 黒塗りの太い帯は下線ではない
      var mid = (l + r) >> 1, thick = 1, yy = y + 1, isP = function (xx, y2) { if (y2 < 0 || y2 >= H) return false; var j = (y2 * W + xx) * 4; return px[j] < 130 && px[j + 1] < 130 && px[j + 2] < 130; };
      while (isP(mid, yy)) { thick++; yy++; }
      yy = y - 1; while (isP(mid, yy)) { thick++; yy--; }
      if (thick > Math.max(5, hh * 0.4)) continue;
      // 線の端に縦の線がつながっていれば、表の罫線なので下線ではない
      var tied = function (xx) {
        for (var dx = -2; dx <= 2; dx++) {
          var down = true, up = true, n;
          for (n = 3; n <= Math.max(6, hh * 0.5); n++) if (!isP(xx + dx, y + n)) { down = false; break; }
          for (n = 3; n <= hh * 1.3; n++) if (!isP(xx + dx, y - n)) { up = false; break; }
          if (down || up) return true;
        }
        return false;
      };
      if (tied(l) || tied(r)) continue;
      return true;
    }
    return false;
  }
  var ocrRed = 0, ocrDone = 0;
  async function ocrCanvas(src, status, scan) {
    var w = await ocrWorker(status), c = await toCanvas(src), ctx = c.getContext("2d");
    // 下線は元の絵で見分け、文字は罫線と黒塗りを消した絵で読む
    var px = ctx.getImageData(0, 0, c.width, c.height).data, im = ctx.getImageData(0, 0, c.width, c.height);
    var dp = T.dePattern ? T.dePattern(im.data, c.width, c.height) : false;   // 謄本のコピー防止の地紋を先に消す
    // スキャンしたPDFで地紋が無い紙（評価証明の緑の地・「複写」の薄い字など）は、薄い色を白にしてから読む（写真は明るさがむらなので行わない）
    if (!dp && scan) { var dd = im.data; for (var bi = 0; bi < dd.length; bi += 4) { var gv = dd[bi] * 0.3 + dd[bi + 1] * 0.59 + dd[bi + 2] * 0.11 < 150 ? 0 : 255; dd[bi] = dd[bi + 1] = dd[bi + 2] = gv; } }
    var info = T.cleanPage(im.data, c.width, c.height);
    ctx.putImageData(im, 0, 0);
    ocrRed += info.red;
    await w.setParameters({ tessedit_pageseg_mode: info.table ? "6" : "3" });
    var r = await w.recognize(c, {}, { text: true, blocks: true });
    ocrDone++;
    var blocks = r.data.blocks;
    if (!blocks || !blocks.length) return X.tidyOcr(r.data.text || "");
    var out = [];
    blocks.forEach(function (bk) { (bk.paragraphs || []).forEach(function (pa) { (pa.lines || []).forEach(function (ln) {
      var lw = ln.bbox.x1 - ln.bbox.x0;
      var ws = ln.words || [], marks = ws.map(function (wd) { return wordUnderlined(px, c.width, c.height, wd.bbox, lw, dp); });
      // 1行に表の欄がいくつか入るので、離れた所で区切り、区切りごとに半分以上に線があれば下線とする（言葉の切れ目で線を見落としやすいため）
      var segs = [], lh = ln.bbox.y1 - ln.bbox.y0;
      ws.forEach(function (wd, i) {
        if (!segs.length || wd.bbox.x0 - ws[i - 1].bbox.x1 > lh * 0.9) segs.push({ t: [], m: 0 });
        var s = segs[segs.length - 1]; s.t.push(wd.text); if (marks[i]) s.m++;
      });
      out.push(segs.map(function (s) {
        var tx = s.t.join(" "), chars = s.t.join("").replace(/[\s|│\[\]_.,:;'"`~^-]/g, "").length;
        // 見出し・欄の名前・「余白」の枠は、下に罫線や枠の線があるだけなので下線にしない
        var head = /権\s*利\s*部|表\s*題\s*部|甲\s*区|乙\s*区|全\s*部\s*事\s*項|順\s*位\s*番\s*号|登\s*記\s*の\s*目\s*的|余\s*[白自日]|調\s*製|地\s*図\s*番\s*号|筆\s*界\s*特\s*定|不\s*動\s*産\s*番\s*号|所\s*有\s*権\s*に\s*関/.test(tx);
        return !head && s.m * 2 >= s.t.length && chars >= 3 ? T.ST + tx + T.EN : tx;
      }).join(" "));
    }); }); });
    return X.tidyOcr(out.join("\n"));
  }
  // 評価証明（東京都の「関係証明書」など）は、価格の欄が縦に2行分の高さで真ん中にあり、表として読むと字がくずれる。
  // まばらな字として読みなおし、「価格」の見出しの真下にある金額を拾う（2026-12-26 東京都の評価証明で価格が読めなかったため）
  async function priceColumn(src, status) {
    var w = await ocrWorker(status), c = await toCanvas(src), ctx = c.getContext("2d"), im = ctx.getImageData(0, 0, c.width, c.height), d = im.data;
    for (var i = 0; i < d.length; i += 4) { var v = Math.min(d[i], d[i + 1], d[i + 2]) < 150 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; }
    ctx.putImageData(im, 0, 0);
    await w.setParameters({ tessedit_pageseg_mode: "11" });
    var r = await w.recognize(c, {}, { blocks: true });
    ocrDone++;
    var ws = [];
    (r.data.blocks || []).forEach(function (bk) { (bk.paragraphs || []).forEach(function (pa) { (pa.lines || []).forEach(function (ln) { (ln.words || []).forEach(function (wd) { ws.push({ t: wd.text, b: wd.bbox }); }); }); }); });
    // 同じ高さで近い言葉をつなぐ
    ws.sort(function (a, b) { return a.b.y0 - b.b.y0 || a.b.x0 - b.b.x0; });
    var runs = [];
    ws.forEach(function (wd) {
      var h = wd.b.y1 - wd.b.y0, cy = (wd.b.y0 + wd.b.y1) / 2;
      var g = runs.filter(function (q) { return Math.abs(q.cy - cy) < h * 0.6 && wd.b.x0 - q.b.x1 < h * 0.9 && wd.b.x0 - q.b.x1 > -h; })[0];
      if (g) { g.t += wd.t; g.b = { x0: Math.min(g.b.x0, wd.b.x0), y0: Math.min(g.b.y0, wd.b.y0), x1: Math.max(g.b.x1, wd.b.x1), y1: Math.max(g.b.y1, wd.b.y1) }; }
      else runs.push({ t: wd.t, b: { x0: wd.b.x0, y0: wd.b.y0, x1: wd.b.x1, y1: wd.b.y1 }, cy: cy });
    });
    var heads = runs.filter(function (q) { return /価\s*格|^\s*[価格]\s*(?:[(（]\s*円\s*[)）]?)?\s*$/.test(q.t); }).sort(function (a, b) { return a.b.y0 - b.b.y0; });
    var money = runs.map(function (q) { var m = q.t.replace(/\s/g, "").match(/[¥\\yw]?(\d{1,3}(?:[,.]\d{3})+)(?![\d,.])/); return m ? { v: parseInt(m[1].replace(/[,.]/g, ""), 10), b: q.b } : null; }).filter(Boolean);
    var out = [];
    heads.forEach(function (h, k) {
      var nx = heads[k + 1], hh = h.b.y1 - h.b.y0, wd = h.b.x1 - h.b.x0, top = h.b.y1, bot = nx ? nx.b.y0 - hh * 2 : c.height;
      var hit = money.filter(function (m) { var cx = (m.b.x0 + m.b.x1) / 2; return m.b.y0 >= top - hh * 0.3 && m.b.y0 < Math.min(bot, top + hh * 6) && cx > h.b.x0 - wd && cx < h.b.x1 + wd; }).sort(function (a, b) { return a.b.y0 - b.b.y0; })[0];
      if (!hit) return;
      var band = runs.filter(function (q) { return q.b.y0 > h.b.y0 - hh * 3 && q.b.y0 < bot; }).map(function (q) { return q.t; }).join(" ");
      out.push("【価格の欄】" + (/家\s*屋|床\s*面\s*積|居\s*宅|木\s*造/.test(band) ? "家屋" : "土地") + " 価格 " + hit.v + "円");
    });
    return out.join("\n");
  }
  function topHalf(c) {
    if (c.height <= c.width) return c;   // 横長の紙はそのまま
    var o = document.createElement("canvas"); o.width = c.width; o.height = Math.round(c.height * 0.6);
    o.getContext("2d").drawImage(c, 0, 0); return o;
  }
  // 画像の大きさで読める字が変わる。謄本のページは数字が大事なので、3つの大きさで読み、あとで多数決する。make(長い辺) が絵を作る
  async function ocrSizes(make, status, scan) {
    var text = await ocrCanvas(await make(2800), status, scan), again = [];
    // 読み直しは表題部（上の6割）だけにする（地番・地積・床面積の数字の多数決のため。1ページを読むのに20〜30秒かかるので）
    if (/表\s*題\s*部/.test(text)) {
      again.push(await ocrCanvas(topHalf(await make(2400)), status, scan));
      again.push(await ocrCanvas(topHalf(await make(3200)), status, scan));
    }
    if (pageKind(text).kind === "hyoka" && /価\s*格/.test(text)) {
      try { var pc = await priceColumn(await make(2800), status); if (pc) text += "\n" + pc; } catch (e) { /* 読めなければ表として読んだ文だけを使う */ }
    }
    return { text: text, again: again };
  }
  // 1ページの資料の種類（まとめたPDFを資料ごとに分けるため）。謄本は「表題部」のあるページから新しい1通が始まる
  function pageKind(text) {
    var n = String(text).replace(/\s/g, "");
    if (/全部事項証明書|表題部|権利部|登記記録に記録されている事項/.test(n)) return { kind: "touki", start: /表題部/.test(n) };
    if (/固定資産.{0,12}証明|評価証明書|名寄帳|課税明細|価格等?証明/.test(n)) return { kind: "hyoka", start: true };
    if (/地積測量図/.test(n)) return { kind: "sokuryo", start: true };
    if (/建物図面|各階平面図/.test(n)) return { kind: "zumen", start: true };
    if (/公図|地図に準ずる図面/.test(n)) return { kind: "kouzu", start: true };
    if (/物件概要|販売価格|価格目線|取引態様/.test(n)) return { kind: "maisoku", start: true };
    return { kind: X.classify(n, ""), start: false };
  }
  // ページを順に見て、同じ種類が続くあいだを1つの資料にまとめる。謄本は1通ずつ、評価証明は続くページを1つに
  function groupPages(pages) {
    var out = [];
    pages.forEach(function (p) {
      var k = pageKind(p.text), cur = out[out.length - 1];
      var join = cur && (k.kind === cur.kind ? (k.kind === "touki" ? !k.start : k.kind === "hyoka") : (!k.start && k.kind === "other" && cur.kind !== "maisoku"));
      if (join) { cur.pages.push(p); return; }
      out.push({ kind: k.kind, pages: [p] });
    });
    return out;
  }
  function pageLabel(pp) { var a = pp[0].no, b = pp[pp.length - 1].no; return a === b ? a + "ページ" : a + "〜" + b + "ページ"; }
  async function renderPage(pg, size) {
    var vp0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: size / Math.max(vp0.width, vp0.height) });
    var c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    var ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: ctx, viewport: vp, intent: "print" }).promise;
    return c;
  }
  async function readPdf(file, status) {
    var lib = await pdfLib(), pdf = await lib.getDocument({ data: await file.arrayBuffer(), cMapUrl: PARTS + "cmaps/", cMapPacked: true }).promise;
    var pages = Math.min(pdf.numPages, MAX_PDF_PAGES), list = [], ocrCount = 0, skipped = 0;
    // ページごとに、文字が入っていればその文字を、入っていなければ（スキャン）画像から読む。
    // 2026-12-26：概要書（文字あり）と謄本（スキャン）をまとめたPDFで、1ページ目の文字だけで「読めた」としていたため、謄本を読んでいなかった
    for (var p = 1; p <= pages; p++) {
      status(file.name + "：" + pages + "ページ中" + p + "ページ目");
      var page = await pdf.getPage(p), tc = await page.getTextContent();
      var tx = textFromItems(tc.items, await hLines(page, lib));
      if (tx.replace(/\s/g, "").length >= 30) { list.push({ no: p, text: tx, again: [], ocr: false }); continue; }
      if (ocrCount >= MAX_OCR_PAGES) { skipped++; continue; }
      ocrCount++;
      status(file.name + "：画像から文字を読んでいます（" + pages + "ページ中" + p + "ページ目）");
      var rd = await ocrSizes(function (size) { return renderPage(page, size); }, status, true);
      list.push({ no: p, text: rd.text, again: rd.again, ocr: true });
    }
    var pv = await pagePreview(pdf);
    var note = (pdf.numPages > pages ? "はじめの" + pages + "ページだけ読みました（全部で" + pdf.numPages + "ページ）。" : "") + (skipped ? "画像のページが多いため、" + skipped + "ページは読んでいません。" : "");
    var parts = groupPages(list).map(function (g) {
      var anyOcr = g.pages.some(function (x) { return x.ocr; }), again = [];
      g.pages.forEach(function (x) { (x.again || []).forEach(function (a, i) { again[i] = (again[i] || "") + "\n" + a; }); });
      return { label: pageLabel(g.pages), kind: g.kind, text: g.pages.map(function (x) { return x.text; }).join("\n"), again: again.length ? again : undefined, ocr: anyOcr };
    });
    var all = { text: parts.map(function (x) { return x.text; }).join("\n"), ocr: ocrCount > 0, note: note + (ocrCount ? "画像から読んだ文です。数字を必ず資料と見くらべてください。" : ""), preview: pv };
    if (parts.length > 1) all.parts = parts;
    else if (parts[0] && parts[0].again) all.again = parts[0].again;
    return all;
  }
  async function pagePreview(pdf) {
    var pg = await pdf.getPage(1), v0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: Math.min(2, 1200 / Math.max(v0.width, v0.height)) });
    var c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
    var ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: ctx, viewport: vp }).promise;
    return c.toDataURL("image/jpeg", 0.7);
  }
  async function readFile(file, status) {
    if (/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name)) return readPdf(file, status);
    if (/^image\//.test(file.type)) {
      status(file.name + "：画像から文字を読んでいます");
      var base = await toCanvas(file);
      var rd = await ocrSizes(function (size) {
        var s = Math.min(2, size / Math.max(base.width, base.height)), o = document.createElement("canvas");
        o.width = Math.round(base.width * s); o.height = Math.round(base.height * s);
        var x = o.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, o.width, o.height); x.imageSmoothingQuality = "high"; x.drawImage(base, 0, 0, o.width, o.height);
        return o;
      }, status);
      return { text: rd.text, again: rd.again, ocr: true, note: "画像から読んだ文です。数字を必ず資料と見くらべてください。" };
    }
    return { text: await file.text() };
  }
  window.SateiReader = {
    done: function () { return ocrDone; },
    _t: { pageKind: function (t) { return pageKind(t); }, priceColumn: function (c, s) { return priceColumn(c, s || function () {}); } },
    read: async function (file, status) { ocrRed = 0; var r = await readFile(file, status || function () {}); r.red = ocrRed; return r; }
  };
})();
