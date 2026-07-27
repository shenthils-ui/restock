// Standalone-build engine: sql.js (SQLite compiled to WebAssembly) running
// entirely in the browser, persisted to IndexedDB (debounced after writes,
// flushed on visibilitychange/pagehide). No backend, no network calls.

import { wrapSqlJsDb } from '../../shared/sqljs-adapter.js';
import { initDb } from '../../shared/schema.js';
import { createApi } from '../../shared/api.js';

const IDB_NAME = 'restock';
const IDB_STORE = 'kv';
const IDB_KEY = 'sqlite-db';
const PERSIST_DEBOUNCE_MS = 400;

// One long-lived connection: flushes during pagehide must be able to start
// their transaction synchronously, or the write is lost when the page dies.
let idbConn = null;
function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGet(key) {
  return new Promise((resolve, reject) => {
    const tx = idbConn.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbSet(key, value) {
  return new Promise((resolve, reject) => {
    const tx = idbConn.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

let db = null;
let api = null;
let apiPromise = null;
let persistTimer = null;
let dirty = false;

function persistNow() {
  if (!db || !dirty) return Promise.resolve();
  clearTimeout(persistTimer);
  persistTimer = null;
  dirty = false;
  // export() is synchronous and the transaction starts synchronously on the
  // already-open connection, so this survives pagehide.
  const bytes = db.export();
  return idbSet(IDB_KEY, bytes).catch((err) => {
    dirty = true;
    console.error('Restock: failed to persist to IndexedDB', err);
  });
}

function schedulePersist() {
  dirty = true;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, PERSIST_DEBOUNCE_MS);
}

async function init() {
  // Dynamic import so the wasm is loaded lazily and NEVER appears in the
  // server build (which aliases #engine to remote.js instead of this file).
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
    import('sql.js'),
    import('sql.js/dist/sql-wasm.wasm?url'),
  ]);
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  idbConn = await openIdb();
  const saved = await idbGet(IDB_KEY);
  const sqlJsDb = saved ? new SQL.Database(new Uint8Array(saved)) : new SQL.Database();
  db = wrapSqlJsDb(sqlJsDb);
  db.pragma('foreign_keys = ON');
  initDb(db);
  api = createApi(db);
  if (!saved) {
    dirty = true;
    await persistNow(); // make the freshly seeded db durable
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistNow();
  });
  window.addEventListener('pagehide', () => persistNow());
  return api;
}

// Methods that never modify the database. Everything else is persisted to
// IndexedDB before the call resolves, so a reload right after any UI action
// can never lose data.
const READ_ONLY = new Set([
  'boot', 'listScreen', 'searchItems', 'previewImport', 'dueItems',
  'catalog', 'getItem', 'history', 'getSettings', 'exportBackup', 'exportPurchases',
  // Meals module. planScreen computes the macro panel and the shopping list on
  // every read but writes nothing — the list is only persisted by
  // saveShoppingList, which is deliberately absent from this set.
  'mealsLibrary', 'getMeal', 'profiles', 'plans', 'planScreen', 'shopScreen',
]);

export async function rpc(method, args = {}) {
  if (!apiPromise) apiPromise = init();
  const readyApi = await apiPromise;
  if (typeof readyApi[method] !== 'function') throw new Error(`Unknown method: ${method}`);
  const result = readyApi[method](args || {});
  if (READ_ONLY.has(method)) {
    schedulePersist(); // safety net only; reads should not change anything
  } else {
    dirty = true;
    await persistNow();
  }
  // JSON round-trip for parity with the server build's fetch responses.
  return result === undefined ? null : JSON.parse(JSON.stringify(result));
}
