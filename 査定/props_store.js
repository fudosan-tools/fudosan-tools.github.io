/* 査定β版：物件ごとの保存（この端末のブラウザの中・IndexedDB）。
 * 2026-12-13 SHUさん「査定のツールに物件を保存するシステムがない」「新しい資料をつけても前のデータが残っている」
 * → 物件ごとに1件の記録（所在・リンク・読み取った資料・入力・写真）を残し、一覧から開きなおせるようにする。
 * のちに Firebase（ログイン）へ同じ形で写す予定。
 */
(function (root) {
  "use strict";
  var DB = "fudosanSatei", STORE = "props", dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (ok, ng) {
      if (!root.indexedDB) { ng(new Error("この端末では保存できません")); return; }
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { var db = r.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" }); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { ng(r.error); };
    });
    return dbp;
  }
  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (ok, ng) {
        var t = db.transaction(STORE, mode), req = fn(t.objectStore(STORE));
        t.oncomplete = function () { ok(req && "result" in req ? req.result : undefined); };
        t.onerror = function () { ng(t.error); };
      });
    });
  }
  function safe(p, dflt) { return p["catch"](function () { return dflt; }); }
  root.SateiProps = {
    put: function (rec) { return safe(tx("readwrite", function (s) { return s.put(rec); }), null); },
    get: function (id) { return safe(tx("readonly", function (s) { return s.get(id); }), null); },
    del: function (id) { return safe(tx("readwrite", function (s) { return s["delete"](id); }), null); },
    list: function () {
      return safe(tx("readonly", function (s) { return s.getAll(); }), []).then(function (a) {
        return (a || []).sort(function (x, y) { return (y.savedAt || 0) - (x.savedAt || 0); });
      });
    }
  };
})(this);
