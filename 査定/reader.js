/* 査定β版：PDF・画像から文字を読む部品。物件ノート（物件ノート/app.js の「読む部品」）と同じ処理を、画面から切りはなして使えるようにしたもの。
   物件ノートの読み取りを直したときは、ここも同じように直す（2026-12-05 に写した）。
   読み取りの部品（pdf.js・Tesseract.js）は 物件ノート/data/parts/ のものを使い、資料は外へ送らない。 */
(function () {
  "use strict";
  var X = window.BukkenExtract, T = window.BukkenTouki;
  var PARTS = new URL("../物件ノート/data/parts/", location.href).href;
  var MAX_PDF_PAGES = 40, MAX_OCR_PAGES = 15;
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
  function wordUnderlined(px, W, H, b, lineW) {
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
  var ocrRed = 0;
  async function ocrCanvas(src, status) {
    var w = await ocrWorker(status), c = await toCanvas(src), ctx = c.getContext("2d");
    // 下線は元の絵で見分け、文字は罫線と黒塗りを消した絵で読む
    var px = ctx.getImageData(0, 0, c.width, c.height).data, im = ctx.getImageData(0, 0, c.width, c.height), info = T.cleanPage(im.data, c.width, c.height);
    ctx.putImageData(im, 0, 0);
    ocrRed += info.red;
    await w.setParameters({ tessedit_pageseg_mode: info.table ? "6" : "3" });
    var r = await w.recognize(c, {}, { text: true, blocks: true });
    var blocks = r.data.blocks;
    if (!blocks || !blocks.length) return X.tidyOcr(r.data.text || "");
    var out = [];
    blocks.forEach(function (bk) { (bk.paragraphs || []).forEach(function (pa) { (pa.lines || []).forEach(function (ln) {
      var lw = ln.bbox.x1 - ln.bbox.x0;
      var ws = ln.words || [], marks = ws.map(function (wd) { return wordUnderlined(px, c.width, c.height, wd.bbox, lw); });
      // 1行に表の欄がいくつか入るので、離れた所で区切り、区切りごとに半分以上に線があれば下線とする（言葉の切れ目で線を見落としやすいため）
      var segs = [], lh = ln.bbox.y1 - ln.bbox.y0;
      ws.forEach(function (wd, i) {
        if (!segs.length || wd.bbox.x0 - ws[i - 1].bbox.x1 > lh * 0.9) segs.push({ t: [], m: 0 });
        var s = segs[segs.length - 1]; s.t.push(wd.text); if (marks[i]) s.m++;
      });
      out.push(segs.map(function (s) {
        var tx = s.t.join(" "), chars = s.t.join("").replace(/[\s|│\[\]_.,:;'"`~^-]/g, "").length;
        return s.m * 2 >= s.t.length && chars >= 3 ? T.ST + tx + T.EN : tx;
      }).join(" "));
    }); }); });
    return X.tidyOcr(out.join("\n"));
  }
  // 画像の大きさで読める字が変わる。謄本のページは数字が大事なので、3つの大きさで読み、あとで多数決する。make(長い辺) が絵を作る
  async function ocrSizes(make, status) {
    var text = await ocrCanvas(await make(2800), status), again = [];
    if (/表\s*題\s*部/.test(text)) {
      again.push(await ocrCanvas(await make(2400), status));
      again.push(await ocrCanvas(await make(1800), status));
    }
    return { text: text, again: again };
  }
  async function readPdf(file, status) {
    var lib = await pdfLib(), pdf = await lib.getDocument({ data: await file.arrayBuffer(), cMapUrl: PARTS + "cmaps/", cMapPacked: true }).promise;
    var pages = Math.min(pdf.numPages, MAX_PDF_PAGES), texts = [];
    for (var p = 1; p <= pages; p++) {
      status(file.name + "：" + pages + "ページ中" + p + "ページ目");
      var page = await pdf.getPage(p), tc = await page.getTextContent();
      texts.push(textFromItems(tc.items, await hLines(page, lib)));
    }
    var pv = await pagePreview(pdf);
    var text = texts.join("\n"), note = pdf.numPages > pages ? "はじめの" + pages + "ページだけ読みました（全部で" + pdf.numPages + "ページ）。" : "";
    if (text.replace(/\s/g, "").length >= pages * 20) return { text: text, note: note, preview: pv };
    // 文字が入っていない（スキャンなど）ときは、ページを画像にして読む
    var n = Math.min(pdf.numPages, MAX_OCR_PAGES), parts = [], again = [];
    for (var q = 1; q <= n; q++) {
      status(file.name + "：画像から文字を読んでいます（" + n + "ページ中" + q + "ページ目）");
      var pg = await pdf.getPage(q);
      var rd = await ocrSizes(async function (size) {
        var vp0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: size / Math.max(vp0.width, vp0.height) });
        var c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
        var ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
        await pg.render({ canvasContext: ctx, viewport: vp }).promise;
        return c;
      }, status);
      parts.push(rd.text); rd.again.forEach(function (x, i) { again[i] = (again[i] || "") + "\n" + x; });
    }
    return { text: parts.join("\n"), again: again, ocr: true, note: (pdf.numPages > n ? "はじめの" + n + "ページだけ読みました（全部で" + pdf.numPages + "ページ）。" : "") + "画像から読んだ文です。数字を必ず資料と見くらべてください。", preview: pv };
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
    read: async function (file, status) { ocrRed = 0; var r = await readFile(file, status || function () {}); r.red = ocrRed; return r; }
  };
})();
