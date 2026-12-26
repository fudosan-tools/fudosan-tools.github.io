/* 物件ノート：謄本（登記事項証明書）を筆ごとに読む部分と、本地・私道の判定、人に確かめる質問づくり。
   下線で消された部分は、読み取りのときに ST〜EN の印で囲んである（印の中は古い情報として今の値に使わない）。 */
(function (root) {
  "use strict";
  var ST = "", EN = "";
  var STRUCK_RE = new RegExp(ST + "([\\s\\S]*?)" + EN, "g");
  var CHIMOKU = "宅地|公衆用道路|田|畑|雑種地|山林|原野|池沼|墓地|境内地|鉱泉地|塩田|牧場|運河用地|水道用地|用悪水路|ため池|堤|井溝|保安林|学校用地|鉄道用地";

  function joinMarks(t) { return String(t).split(EN + ST).join(""); }
  function plain(t) { return String(t).split(ST).join("").split(EN).join(""); }
  // 1行の中の下線の部分をつないだ文（これが「古い情報の行」の単位）
  function lineStruck(ln) {
    var out = [], m; STRUCK_RE.lastIndex = 0;
    while ((m = STRUCK_RE.exec(ln))) { var c = m[1].replace(/\s+/g, " ").trim(); if (c) out.push(c); }
    return out.join(" ");
  }
  // 「下線ではない」と人が直した行は、ふつうの文にもどす
  function applyKeep(t, keep) {
    if (!keep || !keep.length) return t;
    var keys = keep.map(keepKey);
    return joinMarks(t).split("\n").map(function (ln) { var k = lineStruck(ln); return k && keys.indexOf(keepKey(k)) >= 0 ? plain(ln) : ln; }).join("\n");
  }
  // 質問に出す行は全角を半角にそろえたあとの文、資料の文は全角のままなので、そろえてから比べる
  function keepKey(s) { return String(s).normalize("NFKC").replace(/[‐‑‒–−]/g, "-").replace(/\s+/g, ""); }
  function active(t) { return joinMarks(t).replace(STRUCK_RE, " "); }
  function struckList(t) {
    var out = [];
    joinMarks(t).split("\n").forEach(function (ln) { var k = lineStruck(ln); if (k && out.indexOf(k) < 0) out.push(k); });
    return out;
  }

  // 地番を比べるための形：「123番456」「123-456」「123の456」→「123-456」
  function chibanKey(s) {
    var m = String(s == null ? "" : s).normalize("NFKC").replace(/\s/g, "").match(/(\d+)(?:番地?|[-ーの−])?(\d+)?(?:[-ーの−](\d+))?/);
    return m ? m[1] + (m[2] ? "-" + m[2] : "") + (m[3] ? "-" + m[3] : "") : "";
  }
  function areaOf(s) {
    var m = String(s).match(/(\d[\d,]*)\s*[:：.]\s*(\d{0,2})/) || String(s).match(/(\d[\d,]*)/);
    return m ? parseFloat(m[1].replace(/,/g, "") + (m[2] ? "." + m[2] : "")) : null;
  }
  // 地積の小数は2けた。画像から読むと、この書体の5が「35」「3S」「S」になりやすいので直し、直したら guess の印をつける
  function readArea(s) {
    var m = String(s).match(/(\d[\d,]*)\s*[:：.・･]\s*([0-9A-Za-z]{0,4})(?![0-9A-Za-z])/);
    if (!m) { var n = String(s).match(/(\d[\d,]*)/); return n ? { v: parseFloat(n[1].replace(/,/g, "")), guess: false } : { v: null, unread: true }; }
    // 2けたの数字そのまま（「.35」など）は直さない（2026-12-26：0.35㎡が0.5㎡になっていた）
    var d = /^\d{2}$/.test(m[2]) ? m[2] : m[2].replace(/3[5Ss]/g, "5").replace(/[Ss]/g, "5").replace(/[Oo]/g, "0").replace(/[lI]/g, "1");
    if (!/^\d{0,2}$/.test(d)) return { v: null, unread: true };
    return { v: parseFloat(m[1].replace(/,/g, "") + (d ? "." + d : "")), guess: d !== m[2] };
  }
  function flat(s) { return String(s).replace(/[│|┃]/g, " ").replace(/\s+/g, " ").trim(); }
  // 欄の右にある「余白」から後ろは値ではない
  function cutNote(s) { return String(s).replace(/\s*[\[［]?\s*余\s*\S?.*$/, "").replace(/\s*[\[［].*$/, "").trim(); }
  // 謄本の下の注意書きは、登記の中身ではないので読まない（「所有者」の言葉が入っている）
  function stripNotes(t) {
    return String(t).split("\n").filter(function (ln) {
      // 画像から読むと字がまちがうので、注意書きの言葉のどれか1つが合えば外す（「登記官が虐権で」「抹導事頂」など）
      return !/相続人申告|登記の目的.{0,3}欄|登.{0,2}官が|職権で|申出があった|権利関係を公|下線のある|線のあるものは|抹消事項|これは登.記録に|事項の全部を証明|整理番号|乙区に記録されている事項は/.test(ln.replace(/\s/g, ""));
    }).join("\n");
  }

  // 謄本のコピー防止の地紋（「COPY」の縞・花の模様・網の点）を消す。px は getImageData の data（書きかえる）。
  // 細い点や縞は3×3でぼかすと薄くなり、文字の線は濃いまま残るので、濃く残った所のまわりだけ元の黒を残す。
  // 地紋の無いページでは黒がほとんど減らないので、減り方が小さいときは何もしない。戻り値：消したか
  // 2026-12-26：地紋つきの謄本で、文字読みが何分も終わらず、読めた字もほとんど無かったため
  function dePattern(px, W, H) {
    var n = W * H, g = new Uint8Array(n), i, x, y, dark0 = 0;
    for (i = 0; i < n; i++) { var j = i * 4, v = px[j] * 0.3 + px[j + 1] * 0.59 + px[j + 2] * 0.11; g[i] = v; if (v < 170) dark0++; }
    if (!dark0 || dark0 > n * 0.45) return false;
    // 3×3 の平均（横→縦）
    var hs = new Uint16Array(n);
    for (y = 0; y < H; y++) { var r = y * W; for (x = 0; x < W; x++) hs[r + x] = g[r + x] + (x > 0 ? g[r + x - 1] : 255) + (x < W - 1 ? g[r + x + 1] : 255); }
    var core = new Uint8Array(n);
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) { var k = y * W + x, s = hs[k] + (y > 0 ? hs[k - W] : 765) + (y < H - 1 ? hs[k + W] : 765); if (s < 990) core[k] = 1; }   // 平均110より濃い
    // 濃い所から、つながっている黒を6画素先までたどって残す（明朝の「5」の上の細い横棒など、細い線が字から切れないように）
    var keep = new Uint8Array(n), dist = new Uint8Array(n), q = new Int32Array(n), qh = 0, qt = 0, LIM = 6;
    for (i = 0; i < n; i++) if (core[i]) { keep[i] = 1; q[qt++] = i; }
    while (qh < qt) {
      var p0 = q[qh++], px0 = p0 % W, dd = dist[p0] + 1; if (dd > LIM) continue;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        var nx = px0 + dx, np = p0 + dy * W + dx; if ((!dx && !dy) || nx < 0 || nx >= W || np < 0 || np >= n || keep[np] || g[np] >= 170) continue;
        keep[np] = 1; dist[np] = dd; q[qt++] = np;
      }
    }
    // 地紋があるかの判定：64画素ほどの升目ごとに、消える黒の割合を数える。地紋は広い範囲で升目の15%以上が消える。
    // 評価証明のような細い字だけの紙は、字の細い所が少し消えるだけなので、升目の5%未満になる（そのときは何もしない）
    var B = Math.max(32, Math.round(Math.max(W, H) / 44)), bw = Math.ceil(W / B), bh = Math.ceil(H / B), rem = new Uint32Array(bw * bh), dark1 = 0;
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) { var kk = y * W + x; if (g[kk] < 170) { if (keep[kk]) dark1++; else rem[((y / B) | 0) * bw + ((x / B) | 0)]++; } }
    var heavy = 0; for (i = 0; i < rem.length; i++) if (rem[i] > B * B * 0.15) heavy++;
    if (heavy < rem.length * 0.05 || dark1 > dark0 * 0.85) return false;   // 地紋が無い
    // 地紋つきの紙の罫線は点の集まりなので、地紋を消すと点線になり「ーーー」と読まれる。長く続く細い線を先に見つけて消す
    var hl = lineMask(g, W, H, true), vl = lineMask(g, W, H, false);
    for (i = 0; i < n; i++) { var o4 = i * 4, b = g[i] < 170 && keep[i] && !hl[i] && !vl[i] ? 0 : 255; px[o4] = px[o4 + 1] = px[o4 + 2] = b; }
    return true;
  }
  // 横（horiz）か縦の罫線の場所：81画素の幅で6割以上が濃く、6画素はなれた上下（左右）がほぼ白い所。線の向きに±20、太さの向きに±1広げる
  function lineMask(g, W, H, horiz) {
    var n = W * H, LO = horiz ? H : W, LI = horiz ? W : H, K = 81, hk = 40, D = 6, m = new Float32Array(n), pre = new Float64Array(LI + 1), o, i, d;
    var at = horiz ? function (oo, ii) { return oo * W + ii; } : function (oo, ii) { return ii * W + oo; };
    for (o = 0; o < LO; o++) {
      pre[0] = 0; for (i = 0; i < LI; i++) pre[i + 1] = pre[i] + (g[at(o, i)] < 200 ? 1 : 0);
      for (i = 0; i < LI; i++) { var a = Math.max(0, i - hk), b = Math.min(LI, i + hk + 1); m[at(o, i)] = (pre[b] - pre[a]) / K; }
    }
    var mk = new Uint8Array(n), out = new Uint8Array(n);
    for (o = D; o < LO - D; o++) for (i = 0; i < LI; i++) { if (m[at(o, i)] >= 0.6 && m[at(o - D, i)] < 0.2 && m[at(o + D, i)] < 0.2) mk[at(o, i)] = 1; }
    for (o = 0; o < LO; o++) {
      var last = -1e9;
      for (i = 0; i < LI; i++) { if (mk[at(o, i)]) last = i; if (i - last <= 20) for (d = -1; d <= 1; d++) if (o + d >= 0 && o + d < LO) out[at(o + d, i)] = 1; }
      last = 1e9;
      for (i = LI - 1; i >= 0; i--) { if (mk[at(o, i)]) last = i; if (last - i <= 20) for (d = -1; d <= 1; d++) if (o + d >= 0 && o + d < LO) out[at(o + d, i)] = 1; }
    }
    return out;
  }

  // 画像の表の罫線と黒塗りを白くして、文字だけを残す（px は getImageData の data）。戻り値：表があるか、黒塗りの数
  function cleanPage(px, W, H) {
    var n = W * H, dark = new Uint8Array(n), wipe = new Uint8Array(n), count = 0, i, x, y, s;
    for (i = 0; i < n; i++) { var j = i * 4; if (px[j] * 0.3 + px[j + 1] * 0.59 + px[j + 2] * 0.11 < 140) { dark[i] = 1; count++; } }
    if (count > n * 0.35) return { table: false, red: 0 };   // 暗い写真は線と文字を分けられないので、そのまま読む
    var L = Math.max(40, Math.round(W * 0.045)), VL = Math.max(40, Math.round(H * 0.028)), TH = Math.max(4, Math.round(H * 0.0035)), long = 0, red = 0;
    for (y = 0; y < H; y++) {
      x = 0;
      while (x < W) {
        if (!dark[y * W + x]) { x++; continue; }
        s = x; while (x < W && dark[y * W + x]) x++;
        if (x - s < L) continue;
        var mid = (s + x) >> 1, t = y, b = y;
        while (t > 0 && dark[(t - 1) * W + mid]) t--;
        while (b < H - 1 && dark[(b + 1) * W + mid]) b++;
        if (b - t + 1 > TH * 2) { if (y === t) red++; } else if (y === t) long++;
        for (i = s; i < x; i++) wipe[y * W + i] = 1;
      }
    }
    for (x = 0; x < W; x++) {
      y = 0;
      while (y < H) {
        if (!dark[y * W + x]) { y++; continue; }
        s = y; while (y < H && dark[y * W + x]) y++;
        if (y - s >= VL) for (i = s; i < y; i++) wipe[i * W + x] = 1;
      }
    }
    for (i = 0; i < n; i++) if (wipe[i]) { var k = i * 4; px[k] = px[k + 1] = px[k + 2] = 255; }
    return { table: long >= 3, red: red };
  }

  // 甲区の所有者：いちばん新しい状態を、登記の順にたどって出す
  function nameFrom(s) {
    s = flat(s).replace(/(順位\d+番|権利部|共同担保|これは登記|付記|[0-9]+番(?:抵当|根抵当)).*$/, "").trim();
    var m = s.match(/^(.*(?:番地\d*|号|番\d*|丁目\d*))\s*([^\d\s].*)$/);
    return m ? { addr: m[1].trim(), name: m[2].trim() } : { addr: "", name: s };
  }
  function okName(n) {
    n = String(n || "").trim();
    return !!n && n.length <= 30 && !/[0-9０-９]|番|号|分の|登記|所有|移転|証明|順位|原因|権利|申出|相続|共有者|余白|[|│\[\]（）()「」]/.test(n);
  }
  function ownersOf(sec) {
    sec = String(sec).replace(/(\d)[ \t]+(?=\d)/g, "$1");   // 画像から読むと「持分2 8分の1 9」のように数字の間が空く
    var EV = /(所有権保存|所有権移転|[^\s│|]{0,24}持分全部移転|[^\s│|]{0,24}持分一部移転)/g, evs = [], m;
    while ((m = EV.exec(sec))) evs.push({ i: m.index, w: m[1] });
    if (!evs.length) evs = [{ i: 0, w: "" }];
    var owners = [];
    evs.forEach(function (ev, k) {
      var slice = sec.slice(ev.i, k + 1 < evs.length ? evs[k + 1].i : undefined);
      var people = [], shareRe = /持分\s*(\d[\d,]*)\s*分の\s*(\d[\d,]*)\s*([^\s│|]+)/g, sm, hit = false;
      var pos = slice.search(/(?:共有者|所有者|権利者)(?!その他|\s*[)）])/);
      var body = pos >= 0 ? flat(slice.slice(pos)).replace(/^(共有者|所有者|権利者)\s*/, "") : /持分\s*\d/.test(slice) ? flat(slice) : "";
      var last = 0;
      while ((sm = shareRe.exec(body))) {
        hit = true;
        people.push({ addr: flat(body.slice(last, sm.index)), name: sm[3], den: +sm[1].replace(/,/g, ""), num: +sm[2].replace(/,/g, "") });
        last = shareRe.lastIndex;
      }
      if (!hit && body) { var p = nameFrom(body); if (p.name && p.name.length <= 40) people.push({ addr: p.addr, name: p.name, den: 1, num: 1 }); }
      // 氏名が白く消してある・画像から読めないとき、次の行の字（「28分の9」「順位4番の登記を移記」など）を氏名にしない
      //（持分の数字が読めた人は、氏名だけ「読取不可」にして残す）
      people = people.filter(function (o) { if (okName(o.name)) return true; if (o.den === 1 && o.num === 1) return false; o.name = "（氏名読取不可）"; o.unread = true; return true; });
      if (/持分全部移転/.test(ev.w)) {
        var from = ev.w.replace(/共有者全員/, "").replace(/持分全部移転/, "");
        var gone = owners.filter(function (o) { return from && from.indexOf(o.name) >= 0; });
        if (gone.length && people.length === 1 && people[0].den === 1) { people[0].den = gone[0].den; people[0].num = gone[0].num; }
        owners = from && !/全員/.test(ev.w) ? owners.filter(function (o) { return from.indexOf(o.name) < 0; }).concat(people) : people;
      } else if (/持分一部移転/.test(ev.w)) owners = owners.concat(people);
      else if (people.length) owners = people;
      else if (/所有権(?:保存|移転)/.test(ev.w)) owners = [];   // 新しい所有者が読めないときは、前の所有者を今の所有者にしない
    });
    return owners;
  }
  function shareSum(owners) {
    var v = owners.reduce(function (t, o) { return t + (o.den ? o.num / o.den : 0); }, 0);
    return Math.round(v * 1e6) / 1e6;
  }

  // 画像から読んだ表題部（土地）のくせを直す（2026-12-26 地紋つきの謄本）
  //  ・地積の「23 ┊ 57」は、点線の区切りが消えて「23 57」になる → 「23.57」（後ろが番・号・年・月・日のときは直さない）
  //  ・「宅地」が「補地」「守地」「宇地」「午地」になる
  //  ・地番の「18番19 3」のように数字の間に空白が入る
  function ocrLandHead(t) {
    var lines = String(t).split("\n"), start = -1;
    lines.forEach(function (ln, i) { if (start < 0 && /地\s*番/.test(ln) && /地\s*[目積]|原\s*因/.test(ln)) start = i; });
    if (start < 0) return t;
    for (var i = start + 1; i < lines.length; i++) {
      if (/権\s*利\s*部/.test(lines[i])) break;
      lines[i] = lines[i]
        .replace(/(\d+\s*番)\s*(\d+)[ \t]+(\d)(?=[\s|│]*(?:[^\d\s番の、,]|$))/, "$1$2$3")
        .replace(/[守補宇字窄宙寄午]地(?=[\s|│\d]|$)/g, "宅地");
      // 地積の整数と、右の欄の「18番18から分筆」がくっついて「2318番18」になる → 「23 18番18」
      var lead = lines[i].match(/^\D*?(\d+)\s*番/);
      if (lead) lines[i] = lines[i].replace(new RegExp("(" + CHIMOKU + ")[\\s│|]*(\\d+?)(" + lead[1] + "番)"), "$1$2 $3");
      lines[i] = lines[i]
        .replace(/(^|[^\d番の第,，.])(\d{1,6})[ \t]*[!！|｜:：;]?[ \t]+(\d{2})(?![\d番号年月日のケ])(?![ \t]*[!！|｜:：;]?[ \t]+\d{2}(?![\d番号年月日のケ]))/g, "$1$2.$3");   // 「1 23 57」は後ろの「23 57」を使う
    }
    return lines.join("\n");
  }

  // 画像から読んだ所在のくせを直す（2026-12-26）
  //  ・「5丁目」の「5丁」が「カリ」「太」「ヵち」」のようにくずれる → いちばん上の行（「…5丁目18-190 全部事項証明書」）の丁目の数を使う
  //  ・行の終わりに残った枠の線・「余白」のくずれ（「史自」「(」）を外す
  function ocrShozai(s, raw) {
    var top = String(raw).match(/(\d{1,2})\s*丁\s*\S?\s*\d+\s*\S\s*\d+[^\n]{0,4}全\s*部\s*事\s*項/);
    if (top && !/町\s*\d+\s*丁/.test(s)) s = s.replace(/町[^\s\d丁町、,番地]{1,3}目/, "町" + top[1] + "丁目");
    return s.replace(/(\d)[^\d\s、,番地号]{0,2}[自白]\s*[|｜!！]?\s*$/, "$1").replace(/[\s(（!！|｜,，、]+$/, "").trim();
  }

  // 画像から読んだ表題部（建物）のくせを直す（2026-12-26）
  //  ・床面積の「35 ┊ 56」が「35i56」「35!56」「36「78」になる → 「35.56」
  //  ・「1階」の「1」が消えて「! 階35.56」になる（下に「2階」があるとき、上の行を1階とする）
  //  ・「葺」が「黄」「茸」「聞」になる
  function ocrBldgHead(t) {
    var lines = String(t).split("\n"), seen2 = /(^|[^\d])2\s*階\s*\d/.test(t), fixed1 = false;
    for (var i = 0; i < lines.length; i++) {
      lines[i] = lines[i].replace(/(瓦|スレート|亜鉛メッキ鋼板|鋼板|陸屋根)?[黄茸聞革]((?:\d|平家|平屋)[^\n]{0,4}?(?:建|階))/g, function (m, a, b) { return (a || "") + "葺" + b; })
        .replace(/(\d\s*階|階)\s*(\d{1,4})\s*[!！i|｜」「;:：lI'\]]?\s*(\d{2})(?!\d)/g, "$1$2.$3");
      if (seen2 && !fixed1 && /(^|[^\d地下])階\s*\d+\.\d{2}/.test(lines[i]) && !/\d\s*階\s*\d+\.\d{2}/.test(lines[i])) { lines[i] = lines[i].replace(/(^|[^\d地下])階(\s*\d+\.\d{2})/, "$11階$2"); fixed1 = true; }
    }
    return lines.join("\n");
  }

  // 1枚の謄本の文 → 筆・建物の記録の配列
  function parseRecords(text) {
    var marked = stripNotes(joinMarks(text)), idx = [], m, re = /表\s*題\s*部/g;
    while ((m = re.exec(marked))) idx.push(m.index);
    // マンションは1通に表題部がいくつもあるので、権利部が出たあとの表題部だけを次の謄本の始まりとする
    idx = idx.filter(function (s, i) { return i === 0 || /権\s*利\s*部|[（(]\s*甲\s*区/.test(marked.slice(idx[i - 1], s)); });
    var parts = idx.length ? idx.map(function (s, i) { return marked.slice(i === 0 ? 0 : s, i + 1 < idx.length ? idx[i + 1] : undefined); }) : [marked];
    return parts.map(function (raw) {
      var t = active(raw), r = { kind: /家\s*屋\s*番\s*号|建物の表示/.test(t) ? "bldg" : "land", struck: struckList(raw), owners: [], liens: [] }, v;
      var firstRights = t.search(/権\s*利\s*部/), head = firstRights >= 0 ? t.slice(0, firstRights) : t;
      v = head.match(/所\s*_*\s*在(?!\s*図)[\s│|_]*([^\n│|]+)/) || head.match(/^[\s│|]*所[\s│|_]+([^\n│|]*[市区町村郡][^\n│|]*)/m); if (v) r.shozai = cutNote(flat(v[1]));
      // 画像から読むと、所在の行の次の表の見出し（①地番②地目…）を所在として拾うことがある
      if (r.shozai && (/[①②③④]|地\s*番|地\s*目|地\s*積|原\s*因|家\s*屋\s*番\s*号/.test(r.shozai) || !/[都道府県市区町村郡]/.test(r.shozai))) delete r.shozai;
      if (r.shozai) r.shozai = ocrShozai(r.shozai, raw);
      if (r.kind === "land") {
        head = ocrLandHead(head); raw = ocrLandHead(raw);
        // 表の形：「40番10 │宅地│150：23」の行のうち、いちばん下（新しい）を使う。画像から読むと区切りが消えることがある
        var num = "\\d+\\s*番\\s*\\d*(?:の\\d+)?", rowRe = new RegExp("(" + num + ")[\\s│|]*(" + CHIMOKU + ")[^\\n]{0,6}?(\\d[\\d,]*\\s*[:：.・･]\\s*[0-9A-Za-z]{0,4})", "g"), row, lastRow = null;
        while ((row = rowRe.exec(head))) lastRow = row;
        if (!lastRow) { rowRe = new RegExp("(" + num + ")[\\s│|]*(" + CHIMOKU + ")[\\s│|]*(\\d[\\d,]*)(?![\\d.])", "g"); while ((row = rowRe.exec(head))) lastRow = row; }
        // 地目が読めなかった行（「18番196 | 0.35」）も筆として読む
        if (!lastRow) { rowRe = new RegExp("(" + num + ")[\\s│|]+(\\d[\\d,]*\\s*[:：.・･]\\s*\\d{1,2})(?![\\d番])", "g"); while ((row = rowRe.exec(head))) lastRow = { index: row.index, 0: row[0], 1: row[1], 2: undefined, 3: row[2] }; }
        // 地番の行が丸ごと下線でも、筆を落とさない（下線は読みまちがいのこともある）
        if (!lastRow && /余/.test(head)) {
          var allHead = plain(raw), rp = allHead.search(/権\s*利\s*部/); if (rp >= 0) allHead = allHead.slice(0, rp);
          rowRe = new RegExp("(" + num + ")[\\s│|]*(" + CHIMOKU + ")[^\\n]{0,6}?(\\d[\\d,]*\\s*[:：.・･]\\s*[0-9A-Za-z]{0,4})", "g");
          while ((row = rowRe.exec(allHead))) lastRow = row;
          if (lastRow) head = allHead;
        }
        var setArea = function (s) { var a = readArea(s); r.area = a.v == null ? undefined : a.v; if (a.guess) r.areaGuess = true; if (a.unread) r.areaUnread = true; };
        if (lastRow) {
          r.chiban = lastRow[1].replace(/\s/g, ""); r.chimoku = lastRow[2]; setArea(lastRow[3]);
          // 地積や地目を直した行は、地番の欄が「余白」になる。下の行ほど新しい
          var later = head.slice(lastRow.index + lastRow[0].length), fix = new RegExp("余\\S?[\\s│|\\[\\]]*(余\\S?|" + CHIMOKU + ")[\\s│|\\[\\]]*(?:余\\S?[\\s│|\\[\\]]*)?(\\d[\\d,]*\\s*[:：.・･]\\s*[0-9A-Za-z]{0,4})", "g"), fm, lastFix = null;
          while ((fm = fix.exec(later))) lastFix = fm;
          if (lastFix) { r.areaOld = r.area; r.areaGuess = false; setArea(lastFix[2]); if (lastFix[1].charAt(0) !== "余") r.chimoku = lastFix[1]; }
          else {
            // 画像から読むと「余白」が「余自」「祭邊」などになるので、下の行の地積だけを手がかりにする（いちばん下の地積が今の地積）
            var tk = /(^|[^\d番の第.,])(\d{1,6}\s*[:：.・･]\s*\d{2})(?![\d番号年月日])/g, tm, lastTk = null, cmk = null;
            while ((tm = tk.exec(later))) { lastTk = tm; var ln0 = later.slice(later.lastIndexOf("\n", tm.index) + 1, tm.index + tm[1].length).match(new RegExp("(" + CHIMOKU + ")")); if (ln0) cmk = ln0[1]; }
            if (lastTk) {
              var nv = readArea(lastTk[2]).v;
              if (nv != null && nv !== r.area) {
                r.areaOld = r.area; r.areaGuess = false; setArea(lastTk[2]);
                if (cmk) r.chimoku = cmk;   // 地目を変えた行（下ほど新しい）
              }
            }
          }
        }
        else {
          v = head.match(/地\s*番[^\d\n]*(\d+\s*番\s*\d*(?:の\d+)?|\d[^\n│|]*)/); if (v) r.chiban = flat(v[1]).replace(/\s/g, "").slice(0, 24);
          v = head.match(new RegExp("地\\s*目[\\s│|_]*(" + CHIMOKU + ")")); if (v) r.chimoku = v[1];
          v = head.match(/地\s*積[\s\S]{0,30}?(\d[\d,]*\s*[:：.・･]\s*[0-9A-Za-z]{0,4})/); if (v) setArea(v[1]);
        }
        // 画像から読むと「18番190」が「18秋190」「18番 f93」になり、表の行が読めないことがある。
        // そのときは、紙のいちばん上の「…18-190 全部事項証明書（土地）」の地番と、表の中の地目・いちばん下の地積を使う
        var hd = plain(raw).match(/(\d{1,5})\s*[ー一\-－−―‐]\s*(\d(?:[\d \t]{0,6}\d)?)\s*[全金]\s*部\s*事\s*項/);
        if (hd && !/^\d+番\d+(?:の\d+)?$/.test(r.chiban || "")) { r.chiban = hd[1] + "番" + hd[2].replace(/\s/g, ""); r.chibanFromHead = true; }
        if (!lastRow || r.area == null || r.areaUnread) {   // 表の行が読めなかったときは、いちばん下の地積を今の地積とする
          var tb = head.split("\n"), st0 = -1, la = null, lc = null;
          tb.forEach(function (ln, i) { if (st0 < 0 && /地\s*番/.test(ln) && /地\s*[目積]|原\s*因/.test(ln)) st0 = i; });
          for (var ti = st0 + 1; st0 >= 0 && ti < tb.length; ti++) {
            var am = tb[ti].match(/(^|[^\d番の第.,])(\d{1,6}\s*[:：.・･]\s*\d{2})(?![\d番号年月日])/), cm2 = tb[ti].match(new RegExp("(" + CHIMOKU + ")"));
            if (cm2) lc = cm2[1];
            if (am) la = am[2];
          }
          if (la) { delete r.areaUnread; setArea(la); r.areaGuess = true; }
          if (lc && !r.chimoku) r.chimoku = lc;
        }
      } else {
        head = ocrBldgHead(head);
        v = head.match(/家.?\s*番\s*号[\s│|]*([^\n│|]+)/) || head.match(/^\D*(\d+\s*番\s*\d+\s*の\s*\d+)/m); if (v) r.kaoku = cutNote(flat(v[1])).replace(/\s/g, "").replace(/[^\d番]+$/, "").slice(0, 24);
        var KIND = "居宅|店舗|事務所|共同住宅|寄宿舎|倉庫|車庫|工場|旅館|ホテル|病院|診療所|作業場|物置|農家住宅|保育所|集会所|駐車場";
        v = head.match(new RegExp("(?:^|[\\s│|])((?:" + KIND + ")(?:[・、](?:" + KIND + "))*)", "m")) || head.match(/種\s*類[\s│|]*([^\n│|\s②]+)/); if (v) r.shurui = v[1];
        v = head.match(/([木鉄軽土石煉レれ][^\n│|]{0,30}?造[^\n│|]{0,30}?(?:平家建|平屋建|階建))/) || head.match(/構\s*造[\s│|]*([^\n│|]*(?:造|ぶき|葺|建)[^\n│|]*)/); if (v) r.structure = flat(v[1]).replace(/茸/g, "葺").slice(0, 40);
        var floors = head.match(/(?:\d+階(?:部分)?|地下\d+階)[\s│|]*\d[\d,]*\s*[:：.・･]\s*[0-9A-Za-z]{0,4}/g);
        if (!floors) { v = head.match(/(?:平家建|平屋建|階建|床\s*面\s*積)[\s│|㎡mM]*(\d[\d,]*\s*[:：.・･]\s*[0-9A-Za-z]{0,4})/); if (v) floors = [v[1]]; }
        if (floors) {
          var sum = 0, bad = false;
          r.floorList = [];
          floors.forEach(function (x) { var a = readArea(x.replace(/^(?:地下)?\d+階(?:部分)?/, "")); if (a.v == null) bad = true; else sum += a.v; r.floorList.push(a.v); if (a.guess) r.floorGuess = true; });
          if (bad) r.floorUnread = true; else r.floorArea = Math.round(sum * 100) / 100;
        } else r.floorUnread = true;
        v = head.match(/((?:昭和|平成|令和)\s*(?:元|\d+)\s*年\s*\d+\s*月\s*\d*\s*日?)\s*新/); if (v) r.newBuilt = v[1];
        v = head.match(/敷地権の割合[\s│|]*(\d[\d,]*)\s*分の\s*(\d[\d,]*)/); if (v) r.shikichiken = { den: +v[1].replace(/,/g, ""), num: +v[2].replace(/,/g, "") };
      }
      // 「権」を読みまちがえても、かっこの中の「甲区」で見つける
      var KO = /権\s*利\s*部\s*[（(]?\s*甲\s*区|[（(]\s*甲\s*区/, OTSU = /権\s*利\s*部\s*[（(]?\s*乙\s*区|[（(]\s*乙\s*区|所有権以外の権利/, ko = t.search(KO), otsu = t.search(OTSU);
      if (ko >= 0) {
        r.owners = ownersOf(t.slice(ko, otsu > ko ? otsu : undefined));
        if (!r.owners.length) r.ownerUnread = true;
        var all = plain(raw), kk = all.search(KO), oo = all.search(OTSU), hr = /(所有権保存|所有権移転|持分全部移転|持分一部移転)[\s│|]*((?:昭和|平成|令和)\s*(?:元|\d+)\s*年)/g, hm;
        r.history = []; var hs = all.slice(kk, oo > kk ? oo : undefined);
        while ((hm = hr.exec(hs))) r.history.push(hm[1] + " " + hm[2].replace(/\s/g, ""));
      }
      var rest = t.slice(ko >= 0 ? ko : 0), gone = rest.match(/\d+番(?:根?抵当権|差押|仮登記)[^\s│|]{0,6}抹消/g) || [];
      if (gone.length) r.lienCleared = gone;
      // 「1番抵当権抹消」があれば、順位1番の抵当権は残っていない（下線を読み落としても）。順位の数字がくっついて「21番」と読めることもある
      var goneNo = gone.map(function (g) { return g.match(/^\d+/)[0]; }), lr = /(\d*)\s*[│|]?\s*(根抵当権設定|抵当権設定|差押|仮差押|仮登記|賃借権設定|地上権設定|地役権設定)/g, lm, left = {};
      while ((lm = lr.exec(rest))) {
        var no = lm[1];
        if (!(no && goneNo.some(function (g) { return g === no || (g.length === no.length + 1 && g.slice(1) === no); }))) left[lm[2]] = 1;
      }
      r.liens = Object.keys(left);
      r.key = r.kind === "land" ? chibanKey(r.chiban) : "b:" + chibanKey(r.kaoku);
      return r;
    }).filter(function (r) { return r.chiban || r.kaoku || r.owners.length; });
  }

  function fmtShare(o) { return o.den === 1 && o.num === 1 ? "単独" : o.den + "分の" + o.num; }
  function ownersText(owners) { return owners.map(function (o) { return o.name + "（" + fmtShare(o) + "）"; }).join("、"); }

  // 同じ筆を別の資料でも読んだとき：読めていない値を埋める。読みまちがいを直した値より、そのまま読めた値を先にする。ちがう値は記録する
  function mergeRead(cur, r) {
    ["chiban", "kaoku", "shozai", "chimoku", "shurui", "structure", "newBuilt"].forEach(function (k) { if (!cur[k] && r[k]) cur[k] = r[k]; });
    [["area", "areaGuess", "areaUnread"], ["floorArea", "floorGuess", "floorUnread"]].forEach(function (x) {
      var k = x[0], g = x[1], u = x[2];
      if (r[k] == null) return;
      if (cur[k] == null) { cur[k] = r[k]; cur[g] = r[g]; cur[u] = false; return; }
      if (cur[k] === r[k]) { if (!r[g]) cur[g] = false; return; }
      (cur.readAlt = cur.readAlt || []).push(r[k]);
      if (cur[g] && !r[g]) { cur[k] = r[k]; cur[g] = false; }
    });
    if (!(cur.owners || []).length && (r.owners || []).length) { cur.owners = r.owners; cur.ownerUnread = false; }
    if (!(cur.liens || []).length && (r.liens || []).length) cur.liens = r.liens;
    if (!(cur.history || []).length && r.history) cur.history = r.history;
  }

  // 同じページを大きさを変えて何回か読んだ結果で多数決する。同じ数なら、読みまちがいやすい字（5→3 や S）を直した値を先にする。割れたら印を残す
  // a と b が、同じ長さで「5と3」だけがちがうとき、5の多いほうを返す（それ以外は null）
  function only53(a, b) {
    var x = typeof a === "number" ? a.toFixed(2) : String(a), y = typeof b === "number" ? b.toFixed(2) : String(b);
    if (x === y || x.length !== y.length) return null;
    var nx = 0, ny = 0;
    for (var i = 0; i < x.length; i++) { if (x[i] === y[i]) continue; if (x[i] === "5" && y[i] === "3") nx++; else if (x[i] === "3" && y[i] === "5") ny++; else return null; }
    return nx && !ny ? a : ny && !nx ? b : null;
  }
  function reread(first, others) {
    (first || []).forEach(function (a) {
      // 地番を読みまちがえて合わないときは、1通に1筆なら同じ筆として比べる
      var same = (others || []).map(function (list) { list = list || []; return list.filter(function (x) { return x.key === a.key; })[0] || (first.length === 1 && list.length === 1 && list[0].kind === a.kind ? list[0] : null); }).filter(Boolean);
      ["chiban", "kaoku", "shozai", "chimoku", "shurui", "structure", "newBuilt"].forEach(function (k) { same.forEach(function (b) { if (!a[k] && b[k]) a[k] = b[k]; }); });
      // 新築の日・地番も、5と3だけがちがう読みがあれば5を使う
      ["newBuilt", "chiban", "kaoku"].forEach(function (k) { same.forEach(function (b) { if (a[k] && b[k] && only53(a[k], b[k]) === b[k]) { a[k] = b[k]; a[k + "Fix"] = true; } }); });
      same.forEach(function (b) { if ((b.history || []).length > (a.history || []).length) a.history = b.history; });
      // 階ごとの床面積も、読み直しと比べて1階ずつ決める（5と3の取りちがえは5を使う）
      if (a.floorList && a.floorList.length) {
        var fl = a.floorList.map(function (v0, idx) {
          var vs = [v0].concat(same.map(function (b) { return b.floorList && b.floorList.length === a.floorList.length ? b.floorList[idx] : undefined; })).filter(function (v) { return v != null; });
          var best = vs[0], bn = 0;
          vs.forEach(function (v) { var n = vs.filter(function (o) { return o === v; }).length; if (n > bn) { best = v; bn = n; } });
          vs.forEach(function (v) { if (only53(best, v) === v) best = v; });
          return best;
        });
        if (fl.every(function (v) { return v != null; })) { var nsum = Math.round(fl.reduce(function (t, v) { return t + v; }, 0) * 100) / 100; if (nsum !== a.floorArea) { a.floorList = fl; same.forEach(function (b) { if (b.floorArea != null) b.floorArea = nsum; }); a.floorArea = nsum; } }
      }
      [["area", "areaGuess", "areaUnread"], ["floorArea", "floorGuess", "floorUnread"]].forEach(function (x) {
        var k = x[0], g = x[1], u = x[2], reads = [a].concat(same).filter(function (r) { return r[k] != null; }), best = null, alts = [];
        if (!reads.length) return;
        reads.forEach(function (r) {
          var n = reads.filter(function (o) { return o[k] === r[k]; }).length, fixed = reads.some(function (o) { return o[k] === r[k] && o[g]; }) ? 1 : 0;
          if (!best || n > best.n || (n === best.n && fixed > best.fixed)) best = { v: r[k], n: n, fixed: fixed };
        });
        reads.forEach(function (r) { if (r[k] !== best.v && alts.indexOf(r[k]) < 0) alts.push(r[k]); });
        // 明朝の「5」は「3」と読まれやすい（逆はほとんど無い）。5と3だけがちがう読みがあれば、5のほうを使う
        alts.forEach(function (v) { if (only53(best.v, v) === v) best.v = v; });
        alts = alts.filter(function (v) { return v !== best.v; });
        a[k] = best.v; a[u] = false;
        a[g] = alts.length > 0 || reads.filter(function (r) { return r[k] === best.v; }).every(function (r) { return r[g]; });
        if (alts.length) a.readAlt = (a.readAlt || []).concat(alts);
      });
    });
    return first;
  }

  // docs：{ type, name, text, fields:{ parcels, labels } }。edits：{ key: { role, share:{den,num}, chiban, area, comment } }
  // 戻り値：筆の配列（判定と理由つき）
  function judgeParcels(docs, edits, manual) {
    edits = edits || {};
    var map = {}, order = [];
    docs.forEach(function (d) {
      ((d.fields && d.fields.parcels) || []).forEach(function (r) {
        if (!r.key) return;
        if (!map[r.key]) { map[r.key] = Object.assign({ docs: [] }, r); order.push(r.key); }
        else mergeRead(map[r.key], r);
        map[r.key].docs.push(d.name);
      });
    });
    (manual || []).forEach(function (r) {
      var key = chibanKey(r.chiban); if (!key) return;
      if (!map[key]) { order.push(key); map[key] = { kind: "land", key: key, owners: [], liens: [], struck: [], docs: [], manual: true }; }
      Object.assign(map[key], { chiban: r.chiban, area: r.area != null ? r.area : map[key].area, chimoku: r.chimoku || map[key].chimoku });
    });
    var lands = order.map(function (k) { return map[k]; }).filter(function (r) { return r.kind === "land"; });
    var maxArea = lands.reduce(function (a, r) { return Math.max(a, r.area || 0); }, 0);
    var others = docs.filter(function (d) { return d.type !== "touki"; });
    return order.map(function (k) {
      var r = map[k], out = Object.assign({}, r), reasons = [], score = 0;
      if (r.kind === "bldg") { out.role = "建物"; out.conf = "高"; out.reasons = ["家屋番号がある謄本です"]; }
      else {
        var s = shareSum(r.owners), keyDigits = r.key.split("-");
        if (r.chimoku === "公衆用道路") { score += 3; reasons.push("地目が公衆用道路です"); }
        if (r.owners.length && s === 1 && r.owners.length > 1 && maxArea && (r.area || 0) < maxArea * 0.5) { score += 1; reasons.push("共有で、いちばん広い筆より小さい筆です"); }
        if (maxArea && r.area === maxArea && lands.length > 1 && r.chimoku !== "公衆用道路") { score -= 2; reasons.push("いちばん広い筆です"); }
        others.forEach(function (d) {
          plain(d.text || "").normalize("NFKC").split("\n").forEach(function (ln) {
            var lk = ln.replace(/\s/g, "").replace(/(\d)(?:番地?|の|ー|−)(?=\d)/g, "$1-");
            if (r.key.indexOf("-") < 0 || !new RegExp("(^|[^\\d-])" + r.key + "($|[^\\d-])").test(lk)) return;
            if (/私道|位置指定道路|持分.*道路|道路.*持分/.test(ln)) { score += 3; reasons.push(d.name + " に、この地番と私道の記載があります"); }
            else if (/本地|敷地/.test(ln)) { score -= 2; reasons.push(d.name + " に、この地番と敷地の記載があります"); }
          });
          if (d.fields && d.fields.shido != null && r.area != null && String(d.fields.shido).indexOf(String(r.area)) >= 0) { score += 2; reasons.push(d.name + " の私道負担の面積と同じです"); }
        });
        // 公図・測量図：地番がのっているか、面積が合うか
        out.onMap = null;
        docs.filter(function (d) { return d.type === "kouzu" || d.type === "sokuryo"; }).forEach(function (d) {
          var L = (d.fields && d.fields.labels) || [];
          var found = L.indexOf(r.key) >= 0 || (keyDigits[1] && L.indexOf(keyDigits[1]) >= 0);
          if (L.length) { reasons.push(d.name + (found ? " にこの地番があります" : " でこの地番を読み取れませんでした")); if (found) out.onMap = true; else if (out.onMap == null) out.onMap = false; }
          if (d.type === "sokuryo" && r.area != null && plain(d.text || "").normalize("NFKC").indexOf(String(r.area)) >= 0) reasons.push(d.name + " の面積と謄本の地積が同じです");
        });
        out.role = score >= 2 ? "私道" : "本地";
        out.conf = Math.abs(score) >= 3 ? "高" : "低";
        if (!reasons.length) reasons.push("決め手が見つからないので、本地としました");
        out.reasons = reasons;
      }
      var e = edits[k] || {};
      if (e.role) { out.role = e.role; out.byHuman = true; }
      if (e.area != null) out.area = e.area;
      if (e.chiban) out.chiban = e.chiban;
      if (e.share) out.humanShare = e.share;
      return out;
    });
  }

  // 本地と私道の合計。私道の持分は、本地の所有者が持っている分を足す（本地の所有者が分からなければ全体）
  function ownerShare(p, names) {
    if (p.humanShare) return p.humanShare.num / p.humanShare.den;
    var own = (p.owners || []).filter(function (o) { return !names.length || names.indexOf(o.name) >= 0; });
    if (!own.length) return names.length && (p.owners || []).length ? 0 : 1;
    return own.reduce(function (t, o) { return t + o.num / o.den; }, 0);
  }
  function summary(parcels) {
    var hon = 0, shi = 0, shiShare = 0, hasBldg = false, names = [], floor = 0, floorAll = true;
    parcels.forEach(function (p) { if (p.role === "本地") (p.owners || []).forEach(function (o) { if (names.indexOf(o.name) < 0) names.push(o.name); }); });
    parcels.forEach(function (p) {
      if (p.role === "建物") { hasBldg = true; if (p.floorArea == null) floorAll = false; else floor += p.floorArea; return; }
      var a = p.area || 0;
      if (p.role === "本地") hon += a;
      else if (p.role === "私道") { shi += a; shiShare += a * ownerShare(p, names); }
    });
    var r2 = function (x) { return Math.round(x * 100) / 100; };
    return { hon: r2(hon), shi: r2(shi), shiShare: r2(shiShare), hasBldg: hasBldg, names: names, floor: hasBldg && floorAll ? r2(floor) : null };
  }

  // コメントから読み取る：役割・持分・地番・面積。読めないものはメモのまま
  function parseComment(c) {
    var t = String(c || "").normalize("NFKC"), r = {};
    if (/対象外|関係(ない|なし)|含まない|別物件/.test(t)) r.role = "対象外";
    else if (/私道|道路/.test(t)) r.role = "私道";
    else if (/本地|敷地|宅地/.test(t)) r.role = "本地";
    var m = t.match(/(\d+)\s*分の\s*(\d+)/); if (m) r.share = { den: +m[1], num: +m[2] };
    else if ((m = t.match(/(\d+)\s*\/\s*(\d+)/))) r.share = { den: +m[2], num: +m[1] };
    m = t.match(/地番\s*(?:は|を)?\s*(\d+\s*(?:番地?|-|の)\s*\d*)/); if (m) r.chiban = m[1].replace(/\s/g, "");
    m = t.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:㎡|平米|m2)/); if (m) r.area = parseFloat(m[1].replace(/,/g, ""));
    return r;
  }

  // 公図・測量図の文から地番らしい数字を拾う
  function mapLabels(text) {
    var t = plain(text).normalize("NFKC"), out = {}, m, re = /(\d{1,5})\s*(?:番地?|[-−ーの])\s*(\d{1,5})|(?:^|[^\d.,:])(\d{1,5})(?![\d.,:㎡mM年月日])/g;
    while ((m = re.exec(t))) { if (m[1]) out[m[1] + "-" + m[2]] = 1; else if (m[3]) out[m[3]] = 1; }
    return Object.keys(out);
  }

  var API = { only53: only53, ocrLandHead: ocrLandHead, ocrBldgHead: ocrBldgHead, dePattern: dePattern, cleanPage: cleanPage, readArea: readArea, reread: reread, ST: ST, EN: EN, plain: plain, active: active, applyKeep: applyKeep, struckList: struckList, chibanKey: chibanKey, parseRecords: parseRecords, shareSum: shareSum, ownersText: ownersText, fmtShare: fmtShare, judgeParcels: judgeParcels, summary: summary, parseComment: parseComment, mapLabels: mapLabels };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.BukkenTouki = API;
})(typeof window !== "undefined" ? window : globalThis);
