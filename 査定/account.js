/* 査定β版：ログイン（Google）・物件のクラウド保存・ドライブの読み込み・代理査定（管理者のみ）。
 * 2026-12-14 SHUさん「どうぞ」（ログイン用の識別子をネットの版に置く OK）。
 * - 識別子（共通/firebase_config.js）が未設定のときは何もしない（今までどおり、ログインなしで使える）。
 * - 物件の記録は「この端末」（IndexedDB）に加え、ログイン中は users/{uid}/props/{id} にも写す（本人だけが読み書きできる決まり）。
 * - ドライブは、ログインした本人の Google アカウントの権限（読み取りのみ）で読む。APIキーは要らない。
 * - 代理査定は、設定表（private/dairi）を読めた人だけに出す。読めるかどうかはデータベースの決まりで決まる（画面の側では判定しない）。
 */
const CFG = window.FUDOSAN_FIREBASE || {};
const READY = /^AIza[0-9A-Za-z_\-]{30,}$/.test(String(CFG.apiKey || ""));
const V = "12.6.0", BASE = "https://www.gstatic.com/firebasejs/" + V + "/";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const TOKEN_KEY = "sateiDriveToken";
const $ = (id) => document.getElementById(id);

const Acc = window.SateiAccount = {
  ready: READY, user: null, owner: false,
  _fns: [],
  onChange(fn) { this._fns.push(fn); try { fn(this.user); } catch (e) {} },
  _emit() { this._fns.forEach((f) => { try { f(this.user); } catch (e) {} }); if (window.sxAccChanged) window.sxAccChanged(this.user); },
  // ドライブの読み取り用の通行証（1時間ほど有効）。切れていたら null（ボタンを押してもらって取りなおす）
  driveToken() {
    try {
      const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || "null");
      if (t && t.uid === (this.user && this.user.uid) && t.exp > Date.now() + 60000) return t.tk;
    } catch (e) {}
    return null;
  },
  login: null, logout: null, askDrive: null
};

function keepToken(cred, uid) {
  if (!cred || !cred.accessToken) return;
  try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ tk: cred.accessToken, uid: uid, exp: Date.now() + 55 * 60000 })); } catch (e) {}
}

// ---------------------------------------------------------------- 画面（上の段のボタン）
function topUI() {
  const bar = document.querySelector(".sx-top");
  if (!bar || $("accBox")) return;
  const box = document.createElement("div");
  box.className = "sx-acc no-print"; box.id = "accBox";
  box.innerHTML = '<span class="sx-acc-who" id="accWho"></span>' +
    '<button type="button" class="sx-acc-btn" id="accBtn">Googleでログイン</button>';
  bar.appendChild(box);
}
function topShow(u) {
  const who = $("accWho"), btn = $("accBtn");
  if (!btn) return;
  if (u) { who.textContent = (u.displayName || u.email || "ログイン中") + (Acc.owner ? "（管理者）" : ""); who.title = u.email || ""; btn.textContent = "ログアウト"; }
  else { who.textContent = ""; btn.textContent = "Googleでログイン"; }
}

// ---------------------------------------------------------------- 物件の記録（クラウドへ写す）
const LIMIT = 900000;   // 1件の上限は約1MB。超える分は写真→資料の文の順に削る
function packRec(rec) {
  const r = Object.assign({}, rec);
  let s = JSON.stringify(r);
  if (s.length > LIMIT && r.photo) { r.photo = null; s = JSON.stringify(r); }
  if (s.length > LIMIT && r.st && r.st.docs) {
    const st = Object.assign({}, r.st);
    st.docs = st.docs.map((d) => Object.assign({}, d, { text: String(d.text || "").slice(0, 8000), again: [] }));
    r.st = st; s = JSON.stringify(r);
  }
  if (s.length > LIMIT) return null;
  return { savedAt: r.savedAt || Date.now(), title: String(r.title || "").slice(0, 200), body: s };
}

async function start() {
  topUI();
  if (!READY) { const b = $("accBox"); if (b) b.hidden = true; return; }
  const [{ initializeApp }, A, F] = await Promise.all([
    import(BASE + "firebase-app.js"), import(BASE + "firebase-auth.js"), import(BASE + "firebase-firestore.js")
  ]);
  const app = initializeApp(CFG);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  try { await A.setPersistence(auth, A.browserLocalPersistence); } catch (e) {}

  function provider() { const p = new A.GoogleAuthProvider(); p.addScope(DRIVE_SCOPE); p.setCustomParameters({ prompt: "select_account" }); return p; }

  Acc.login = async function () {
    const res = await A.signInWithPopup(auth, provider());
    keepToken(A.GoogleAuthProvider.credentialFromResult(res), res.user.uid);
    return res.user;
  };
  Acc.logout = async function () { try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) {} await A.signOut(auth); };
  // ドライブの通行証を取りなおす（ボタンを押したときだけ呼ぶ。押さずに開く窓はブラウザに止められるため）
  Acc.askDrive = async function () {
    if (!auth.currentUser) { await Acc.login(); return Acc.driveToken(); }
    const res = await A.reauthenticateWithPopup(auth.currentUser, provider());
    keepToken(A.GoogleAuthProvider.credentialFromResult(res), res.user.uid);
    return Acc.driveToken();
  };

  $("accBtn").addEventListener("click", async () => {
    const btn = $("accBtn");
    btn.disabled = true;
    try { if (auth.currentUser) await Acc.logout(); else await Acc.login(); }
    catch (e) { if (!/popup-closed|cancelled-popup/.test(String(e && e.code))) alert("ログインできませんでした：" + (e && (e.code || e.message) || e)); }
    finally { btn.disabled = false; }
  });

  // ---- 物件の記録：この端末の保存に、クラウドへの写しを足す
  const P = window.SateiProps, put0 = P && P.put, del0 = P && P.del;
  function col(uid) { return F.collection(db, "users", uid, "props"); }
  if (P) {
    P.put = function (rec) {
      return put0(rec).then((r) => {
        const u = auth.currentUser, pk = u && packRec(rec);
        if (pk) F.setDoc(F.doc(col(u.uid), rec.id), pk).catch((e) => console.warn("クラウド保存の失敗", e));
        return r;
      });
    };
    P.del = function (id) {
      return del0(id).then((r) => {
        const u = auth.currentUser;
        if (u) F.deleteDoc(F.doc(col(u.uid), id)).catch((e) => console.warn("クラウド削除の失敗", e));
        return r;
      });
    };
  }
  // ログインしたとき：クラウドと端末の記録を合わせる（新しい方を残す）
  async function sync(u) {
    if (!P) return;
    try {
      const snap = await F.getDocs(col(u.uid)), remote = {};
      snap.forEach((d) => { remote[d.id] = d.data(); });
      const local = await P.list(), have = {};
      for (const r of local) {
        have[r.id] = 1;
        const x = remote[r.id];
        if (!x || (x.savedAt || 0) < (r.savedAt || 0)) { const pk = packRec(r); if (pk) await F.setDoc(F.doc(col(u.uid), r.id), pk); }
        else if ((x.savedAt || 0) > (r.savedAt || 0)) { try { await put0(JSON.parse(x.body)); } catch (e) {} }
      }
      for (const id in remote) if (!have[id]) { try { await put0(JSON.parse(remote[id].body)); } catch (e) {} }
      if (window.sxPropsRefresh) window.sxPropsRefresh();
    } catch (e) { console.warn("クラウドの記録を読めませんでした", e); }
  }

  // ---- 代理査定：設定表を読めた人（管理者）だけ
  async function ownerCheck(u) {
    Acc.owner = false; Acc.settei = null;
    if (!u) { if (window.DairiUI) window.DairiUI.hide(); return; }
    try {
      const d = await F.getDoc(F.doc(db, "private", "dairi"));
      Acc.owner = true;
      Acc.settei = d.exists() ? JSON.parse(d.data().json) : null;
      Acc.saveSettei = async function (obj) {
        await F.setDoc(F.doc(db, "private", "dairi"), { json: JSON.stringify(obj), updatedAt: Date.now() });
        Acc.settei = obj;
      };
      await loadScript("dairi_core.js?v=20261214a");
      await loadScript("dairi_ui.js?v=20261214a");
      if (window.DairiUI) window.DairiUI.show(Acc);
    } catch (e) {
      // 読めない＝管理者ではない（permission-denied）。それ以外の失敗は記録だけ
      if (!/permission/.test(String(e && e.code))) console.warn("代理査定の設定を読めませんでした", e);
      if (window.DairiUI) window.DairiUI.hide();
    }
  }

  A.onAuthStateChanged(auth, async (u) => {
    Acc.user = u || null;
    topShow(Acc.user);
    Acc._emit();
    if (u) { await ownerCheck(u); topShow(u); Acc._emit(); sync(u); }
    else ownerCheck(null);
  });
}

function loadScript(src) {
  return new Promise((ok, ng) => {
    if (document.querySelector('script[data-src="' + src.split("?")[0] + '"]')) { ok(); return; }
    const s = document.createElement("script");
    s.src = src; s.dataset.src = src.split("?")[0]; s.onload = () => ok(); s.onerror = () => ng(new Error("読み込めません：" + src));
    document.head.appendChild(s);
  });
}

start().catch((e) => { console.warn("ログインの準備に失敗しました", e); const b = $("accBox"); if (b) b.hidden = true; });
