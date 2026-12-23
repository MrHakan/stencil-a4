/* What stays in this browser between visits: the draft and one uploaded font. */
(function (S) {
  'use strict';

  const KEY = 'stencil-maker-project', FONT = 'stencil-font';
  let db = null;

  function open() {
    db = db || new Promise((resolve, reject) => {
      const req = indexedDB.open('stencil-maker-v1', 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('font')) req.result.createObjectStore('font'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return db;
  }
  async function run(mode, work) {
    const base = await open();
    return new Promise((resolve, reject) => {
      const tx = base.transaction('font', mode), req = work(tx.objectStore('font'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }

  S.store = {
    /* Storage can be blocked (private windows, file://): callers get a boolean, not an exception. */
    save(state) {
      try { localStorage.setItem(KEY, JSON.stringify({ v: 3, ...state })); return true; } catch (e) { return false; }
    },
    load() {
      try { return S.layout.migrate(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch (e) { return S.layout.migrate(null); }
    },
    saveFont: (blob, name) => run('readwrite', s => s.put({ blob, name }, FONT)).then(() => true, () => false),
    loadFont: () => run('readonly', s => s.get(FONT)).then(v => v || null, () => null),
    dropFont: () => run('readwrite', s => s.delete(FONT)).then(() => true, () => false)
  };
})(globalThis.Stencil = globalThis.Stencil || {});
