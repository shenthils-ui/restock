// ALL business logic as functions over a db handle (better-sqlite3 on the
// server, sql.js via shared/sqljs-adapter.js in the browser). Never two
// implementations. Every method takes a single args object and returns
// JSON-serializable data.

import {
  SCHEMA_VERSION, BACKUP_FORMAT_VERSION, BUNDLE_VERSION, PURCHASES_EXPORT_VERSION,
  MIN_PURCHASES_FOR_CADENCE, DUE_FACTOR, OVERDUE_FACTOR, SYNC_WINDOW_DAYS,
} from './constants.js';
import { normalize } from './normalize.js';
import { initDb, seed, SCHEMA_SQL } from './schema.js';
import { parsePaste, findBundleToken } from './parser.js';
import { encodeBundle, decodeBundle, humanBlock } from './bundle.js';
import { MP_TABLES_IN_FK_ORDER } from './meals/schema-mp.js';
import { createMealsApi } from './meals/api.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export function createApi(db, opts = {}) {
  const now = opts.now || (() => new Date().toISOString());

  // ---- meta helpers ----
  const getMetaStmt = () => db.prepare('SELECT value FROM meta WHERE key = ?');
  function getMeta(key) {
    const row = getMetaStmt().get(key);
    return row ? row.value : null;
  }
  function setMeta(key, value) {
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);
  }
  function getJsonMeta(key, fallback) {
    const raw = getMeta(key);
    if (raw == null) return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  }
  function deviceId() { return getMeta('device_id'); }
  function nextLocalId() {
    const counter = parseInt(getMeta('local_counter') || '0', 10) + 1;
    setMeta('local_counter', String(counter));
    return `${deviceId()}-${counter}`;
  }

  // ---- item helpers ----
  function findItemByNormalizedName(norm) {
    return db.prepare('SELECT * FROM items WHERE normalized_name = ?').get(norm);
  }
  function findItemByNameOrAlias(norm) {
    const item = findItemByNormalizedName(norm);
    if (item) return item;
    const alias = db.prepare(
      `SELECT i.* FROM item_aliases a JOIN items i ON i.id = a.item_id
       WHERE a.normalized_alias = ?`
    ).get(norm);
    return alias || undefined;
  }
  function createItemRow({ name, category, unit = null, isStaple = 0, minStock = null }) {
    const at = now();
    const res = db.prepare(
      `INSERT INTO items (canonical_name, normalized_name, category, default_unit,
                          is_staple, min_stock, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(name.trim(), normalize(name), category || 'Other', unit, isStaple ? 1 : 0, minStock, at, at);
    return db.prepare('SELECT * FROM items WHERE id = ?').get(res.lastInsertRowid);
  }
  function storeName(storeId) {
    if (!storeId) return null;
    const row = db.prepare('SELECT name FROM stores WHERE id = ?').get(storeId);
    return row ? row.name : null;
  }
  function findOrCreateStore(name) {
    if (!name) return null;
    const norm = normalize(name);
    let row = db.prepare('SELECT * FROM stores').all().find((s) => normalize(s.name) === norm);
    if (!row) {
      row = db.prepare(
        `SELECT s.* FROM store_aliases a JOIN stores s ON s.id = a.store_id
         WHERE a.normalized_alias = ?`
      ).get(norm);
    }
    if (!row) {
      const res = db.prepare('INSERT INTO stores (name) VALUES (?)').run(name.trim());
      row = db.prepare('SELECT * FROM stores WHERE id = ?').get(res.lastInsertRowid);
    }
    return row;
  }

  // ---- cadence ----
  function itemCadence(itemId, nowMs) {
    const rows = db.prepare(
      `SELECT DISTINCT substr(date, 1, 10) AS day FROM purchases
       WHERE item_id = ? ORDER BY day`
    ).all(itemId);
    const countRow = db.prepare('SELECT COUNT(*) AS n FROM purchases WHERE item_id = ?').get(itemId);
    const purchaseCount = countRow ? countRow.n : 0;
    const days = rows.map((r) => r.day);
    if (purchaseCount < MIN_PURCHASES_FOR_CADENCE || days.length < 2) {
      return { purchaseCount, medianGapDays: null, lastPurchase: days[days.length - 1] || null, daysSinceLast: null };
    }
    const gaps = [];
    for (let i = 1; i < days.length; i++) {
      gaps.push(Math.round((Date.parse(days[i]) - Date.parse(days[i - 1])) / DAY_MS));
    }
    gaps.sort((a, b) => a - b);
    const mid = Math.floor(gaps.length / 2);
    const median = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
    const last = days[days.length - 1];
    const daysSinceLast = (nowMs - Date.parse(last)) / DAY_MS;
    return { purchaseCount, medianGapDays: median, lastPurchase: last, daysSinceLast };
  }

  function computeDue() {
    const nowMs = Date.parse(now());
    const items = db.prepare(
      `SELECT i.* FROM items i
       WHERE i.id IN (SELECT item_id FROM purchases GROUP BY item_id
                      HAVING COUNT(*) >= ${MIN_PURCHASES_FOR_CADENCE})
         AND i.id NOT IN (SELECT item_id FROM shopping_list_items
                          WHERE status = 'open' AND item_id IS NOT NULL)`
    ).all();
    const due = [];
    for (const item of items) {
      if (item.snoozed_until && Date.parse(item.snoozed_until) > nowMs) continue;
      const c = itemCadence(item.id, nowMs);
      if (c.medianGapDays == null || c.medianGapDays <= 0) continue;
      if (c.daysSinceLast >= c.medianGapDays * DUE_FACTOR) {
        due.push({
          itemId: item.id,
          name: item.canonical_name,
          category: item.category,
          medianGapDays: c.medianGapDays,
          daysSinceLast: Math.floor(c.daysSinceLast),
          lastPurchase: c.lastPurchase,
          overdue: c.daysSinceLast >= c.medianGapDays * OVERDUE_FACTOR,
        });
      }
    }
    due.sort((a, b) => (b.overdue - a.overdue) || (b.daysSinceLast / b.medianGapDays - a.daysSinceLast / a.medianGapDays));
    return due;
  }

  // ---- staples auto-add ----
  function stapleAutoAdd(item) {
    if (!item.is_staple || item.min_stock == null || item.stock == null) return;
    if (item.stock >= item.min_stock) return;
    const open = db.prepare(
      `SELECT 1 FROM shopping_list_items WHERE item_id = ? AND status = 'open'`
    ).get(item.id);
    if (open) return;
    const at = now();
    db.prepare(
      `INSERT INTO shopping_list_items (entry_id, item_id, qty, unit, source, status, added_at, updated_at)
       VALUES (?, ?, ?, ?, 'stock', 'open', ?, ?)`
    ).run(nextLocalId(), item.id, Math.max(1, (item.min_stock - item.stock)), item.default_unit, at, at);
  }

  // ---- list entry helpers ----
  function entryRow(entryId) {
    return db.prepare(
      `SELECT e.*, i.canonical_name AS item_name, i.category AS item_category,
              i.is_staple, i.default_unit
       FROM shopping_list_items e LEFT JOIN items i ON i.id = e.item_id
       WHERE e.entry_id = ?`
    ).get(entryId);
  }
  function openEntries() {
    return db.prepare(
      `SELECT e.*, i.canonical_name AS item_name, i.category AS item_category, i.is_staple
       FROM shopping_list_items e LEFT JOIN items i ON i.id = e.item_id
       WHERE e.status = 'open' ORDER BY e.added_at, e.id`
    ).all();
  }

  function openTripRow() {
    const trip = db.prepare(`SELECT * FROM trips WHERE status = 'open' ORDER BY id DESC LIMIT 1`).get();
    if (!trip) return null;
    return { ...trip, storeName: storeName(trip.store_id) };
  }

  function insertPurchase({ itemId, tripId = null, date, qty, unit = null, price = null, storeId = null }) {
    const eventId = nextLocalId();
    db.prepare(
      `INSERT INTO purchases (event_id, device_id, item_id, trip_id, date, qty, unit, price, store_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(eventId, deviceId(), itemId, tripId, date, qty, unit, price, storeId, now());
    return eventId;
  }

  // ---- bundle building ----
  function buildBundlePayload() {
    const cutoff = new Date(Date.parse(now()) - SYNC_WINDOW_DAYS * DAY_MS).toISOString();
    const open = openEntries();
    const cleared = db.prepare(
      `SELECT entry_id, item_id FROM shopping_list_items
       WHERE status = 'checked' AND updated_at >= ?`
    ).all(cutoff);
    const purchases = db.prepare(
      `SELECT p.*, i.canonical_name AS item_name, s.name AS store_name
       FROM purchases p JOIN items i ON i.id = p.item_id
       LEFT JOIN stores s ON s.id = p.store_id
       WHERE p.created_at >= ? ORDER BY p.created_at`
    ).all(cutoff);

    const itemIds = new Set();
    for (const e of open) if (e.item_id) itemIds.add(e.item_id);
    for (const c of cleared) if (c.item_id) itemIds.add(c.item_id);
    for (const p of purchases) itemIds.add(p.item_id);

    const items = [];
    const aliases = [];
    for (const id of itemIds) {
      const item = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
      if (!item) continue;
      items.push({
        name: item.canonical_name, category: item.category, unit: item.default_unit,
        is_staple: item.is_staple ? 1 : 0, min_stock: item.min_stock,
      });
      for (const a of db.prepare('SELECT alias FROM item_aliases WHERE item_id = ?').all(id)) {
        aliases.push({ item: item.canonical_name, alias: a.alias });
      }
    }

    const itemName = (itemId) => {
      const r = db.prepare('SELECT canonical_name FROM items WHERE id = ?').get(itemId);
      return r ? r.canonical_name : null;
    };

    return {
      v: BUNDLE_VERSION,
      bundle_id: nextLocalId(),
      from: { id: deviceId(), name: getMeta('device_name') || '' },
      sent_at: now(),
      items,
      aliases,
      list_add: open.map((e) => ({
        entry_id: e.entry_id,
        item: e.item_id ? itemName(e.item_id) : null,
        free_text: e.free_text || null,
        qty: e.qty, unit: e.unit, note: e.note,
        check_first: e.check_first ? 1 : 0,
        at: e.added_at,
      })),
      list_clear: cleared.map((c) => c.entry_id),
      purchases: purchases.map((p) => ({
        event_id: p.event_id, item: p.item_name, date: p.date,
        qty: p.qty, unit: p.unit, price: p.price, store: p.store_name || null,
      })),
    };
  }

  function bundleText({ tripId = null } = {}) {
    const payload = buildBundlePayload();
    let header;
    if (tripId) {
      const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);
      const tripPurchases = db.prepare(
        `SELECT p.qty, p.unit, i.canonical_name AS name, e.note
         FROM purchases p JOIN items i ON i.id = p.item_id
         LEFT JOIN shopping_list_items e ON e.item_id = p.item_id AND e.status = 'checked'
              AND e.updated_at >= ?
         WHERE p.trip_id = ? GROUP BY p.event_id ORDER BY p.id`
      ).all(trip.started_at, tripId);
      header = humanBlock({
        storeName: storeName(trip.store_id),
        lines: tripPurchases.map((p) => ({ name: p.name, note: p.note, qty: p.qty, unit: p.unit })),
      });
    } else {
      const open = openEntries();
      header = humanBlock({
        storeName: null,
        headerSuffix: 'sync',
        lines: open.map((e) => ({
          name: e.item_name || e.free_text || '?', note: e.note, qty: e.qty, unit: e.unit,
        })),
      });
    }
    return `${header}\n${encodeBundle(payload)}`;
  }

  // ---- parse context ----
  function parseContext() {
    const unitWords = getJsonMeta('unit_words', []);
    const ignoreList = getJsonMeta('parse_ignore_list', []);
    const stores = db.prepare('SELECT * FROM stores').all().map((s) => ({
      id: s.id, name: s.name,
      normalized: [normalize(s.name),
        ...db.prepare('SELECT normalized_alias FROM store_aliases WHERE store_id = ?').all(s.id)
          .map((a) => a.normalized_alias)],
    }));
    const itemLookup = new Map();
    const fuzzyCandidates = [];
    for (const i of db.prepare('SELECT id, canonical_name, normalized_name FROM items').all()) {
      itemLookup.set(i.normalized_name, { id: i.id, name: i.canonical_name });
      fuzzyCandidates.push({ id: i.id, name: i.canonical_name, normalized: i.normalized_name });
    }
    for (const a of db.prepare(
      `SELECT a.normalized_alias, i.id, i.canonical_name FROM item_aliases a
       JOIN items i ON i.id = a.item_id`
    ).all()) {
      if (!itemLookup.has(a.normalized_alias)) {
        itemLookup.set(a.normalized_alias, { id: a.id, name: a.canonical_name });
      }
      fuzzyCandidates.push({ id: a.id, name: a.canonical_name, normalized: a.normalized_alias });
    }
    return { unitWords, ignoreList, stores, itemLookup, fuzzyCandidates };
  }

  // ================= public API =================
  const api = {
    boot() {
      return {
        deviceId: deviceId(),
        deviceName: getMeta('device_name'),
        needsSetup: !getMeta('device_name'),
        schemaVersion: SCHEMA_VERSION,
      };
    },

    setup({ deviceName }) {
      setMeta('device_name', String(deviceName || '').trim() || 'My phone');
      return api.boot();
    },

    // ---------- list screen ----------
    listScreen() {
      const trip = openTripRow();
      let checkedThisTrip = [];
      if (trip) {
        checkedThisTrip = db.prepare(
          `SELECT e.*, i.canonical_name AS item_name, i.category AS item_category
           FROM shopping_list_items e LEFT JOIN items i ON i.id = e.item_id
           WHERE e.status = 'checked' AND e.updated_at >= ? ORDER BY e.updated_at DESC`
        ).all(trip.started_at);
      }
      const staples = db.prepare(
        `SELECT id, canonical_name AS name, default_unit, min_stock, stock
         FROM items WHERE is_staple = 1 ORDER BY canonical_name`
      ).all();
      return {
        entries: openEntries(),
        checkedThisTrip,
        due: computeDue(),
        staples,
        trip,
        stores: db.prepare('SELECT * FROM stores ORDER BY name').all(),
        categories: getJsonMeta('categories', []),
        peers: db.prepare('SELECT * FROM peers ORDER BY last_exchange_at DESC').all(),
        now: now(),
      };
    },

    searchItems({ query }) {
      const q = normalize(query).replace(/([%_\\])/g, '\\$1');
      if (!q) return [];
      const like = `%${q}%`;
      const rows = db.prepare(
        `SELECT DISTINCT i.id, i.canonical_name AS name, i.category
         FROM items i LEFT JOIN item_aliases a ON a.item_id = i.id
         WHERE i.normalized_name LIKE ? ESCAPE '\\' OR a.normalized_alias LIKE ? ESCAPE '\\'
         ORDER BY CASE WHEN i.normalized_name LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, i.canonical_name
         LIMIT 10`
      ).all(like, like, `${q}%`);
      return rows;
    },

    addListEntry({ itemId = null, freeText = null, newItem = null, qty = 1, unit = null,
                   note = null, checkFirst = false, source = 'manual', checked = false,
                   checkArgs = null }) {
      const run = db.transaction(() => {
        let resolvedItemId = itemId;
        if (!resolvedItemId && newItem && newItem.name) {
          const existing = findItemByNameOrAlias(normalize(newItem.name));
          resolvedItemId = existing ? existing.id : createItemRow(newItem).id;
        }
        const at = now();
        const entryId = nextLocalId();
        db.prepare(
          `INSERT INTO shopping_list_items
             (entry_id, item_id, free_text, qty, unit, note, check_first, source, status, added_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
        ).run(entryId, resolvedItemId, resolvedItemId ? null : freeText, qty, unit, note,
              checkFirst ? 1 : 0, source, at, at);
        if (checked) api.checkEntry({ entryId, ...(checkArgs || {}) });
        return entryRow(entryId);
      });
      return run();
    },

    updateListEntry({ entryId, qty, unit, note, checkFirst }) {
      const e = entryRow(entryId);
      if (!e) throw new Error('Entry not found');
      db.prepare(
        `UPDATE shopping_list_items SET qty = ?, unit = ?, note = ?, check_first = ?, updated_at = ?
         WHERE entry_id = ?`
      ).run(qty ?? e.qty, unit !== undefined ? unit : e.unit, note !== undefined ? note : e.note,
            checkFirst !== undefined ? (checkFirst ? 1 : 0) : e.check_first, now(), entryId);
      return entryRow(entryId);
    },

    // Removals are local only; they do not sync (v1, by design).
    removeListEntry({ entryId }) {
      db.prepare(
        `UPDATE shopping_list_items SET status = 'removed', updated_at = ? WHERE entry_id = ? AND status = 'open'`
      ).run(now(), entryId);
      return { ok: true };
    },

    // ---------- trip mode ----------
    startTrip({ storeId = null } = {}) {
      const existing = openTripRow();
      if (existing) return existing;
      db.prepare(
        `INSERT INTO trips (device_id, store_id, started_at, status) VALUES (?, ?, ?, 'open')`
      ).run(deviceId(), storeId, now());
      return openTripRow();
    },

    checkEntry({ entryId, qty, unit, price = null }) {
      const run = db.transaction(() => {
        const e = entryRow(entryId);
        if (!e) throw new Error('Entry not found');
        if (e.status !== 'open') return { entry: entryRow(entryId), eventId: null };
        const trip = openTripRow();
        const at = now();
        const finalQty = qty ?? e.qty ?? 1;
        const finalUnit = unit !== undefined ? unit : (e.unit || e.default_unit || null);
        db.prepare(
          `UPDATE shopping_list_items SET status = 'checked', qty = ?, unit = ?, updated_at = ?
           WHERE entry_id = ?`
        ).run(finalQty, finalUnit, at, entryId);
        let eventId = null;
        if (e.item_id) {
          eventId = insertPurchase({
            itemId: e.item_id, tripId: trip ? trip.id : null, date: at,
            qty: finalQty, unit: finalUnit, price,
            storeId: trip ? trip.store_id : null,
          });
          // Check-off of a staple adds the purchased qty to stock.
          const item = db.prepare('SELECT * FROM items WHERE id = ?').get(e.item_id);
          if (item.is_staple) {
            db.prepare('UPDATE items SET stock = COALESCE(stock, 0) + ?, updated_at = ? WHERE id = ?')
              .run(finalQty, at, item.id);
          }
        }
        return { entry: entryRow(entryId), eventId };
      });
      return run();
    },

    // Adjust qty/price of a just-created purchase from the trip-mode inline
    // editor, before the trip bundle is shared. Same event_id, final values.
    amendPurchase({ eventId, qty, unit, price }) {
      const run = db.transaction(() => {
        const p = db.prepare('SELECT * FROM purchases WHERE event_id = ?').get(eventId);
        if (!p) throw new Error('Purchase not found');
        const newQty = qty ?? p.qty;
        db.prepare('UPDATE purchases SET qty = ?, unit = ?, price = ? WHERE event_id = ?')
          .run(newQty, unit !== undefined ? unit : p.unit,
               price !== undefined ? price : p.price, eventId);
        const item = db.prepare('SELECT * FROM items WHERE id = ?').get(p.item_id);
        if (item && item.is_staple && newQty !== p.qty) {
          db.prepare('UPDATE items SET stock = MAX(0, COALESCE(stock, 0) + ?), updated_at = ? WHERE id = ?')
            .run(newQty - p.qty, now(), item.id);
        }
        // Keep the checked list entry's qty in step for the human-readable block.
        const entry = db.prepare(
          `SELECT * FROM shopping_list_items WHERE item_id = ? AND status = 'checked'
           ORDER BY updated_at DESC LIMIT 1`
        ).get(p.item_id);
        if (entry && qty != null) {
          db.prepare('UPDATE shopping_list_items SET qty = ? WHERE id = ?').run(newQty, entry.id);
        }
        return db.prepare('SELECT * FROM purchases WHERE event_id = ?').get(eventId);
      });
      return run();
    },

    finishTrip() {
      const trip = openTripRow();
      if (!trip) throw new Error('No open trip');
      db.prepare(`UPDATE trips SET status = 'finished', finished_at = ? WHERE id = ?`)
        .run(now(), trip.id);
      return { trip: { ...trip, status: 'finished' }, bundleText: bundleText({ tripId: trip.id }) };
    },

    // Close an accidentally started trip without producing a bundle. Any
    // purchases already made during it are real and stay.
    cancelTrip() {
      const trip = openTripRow();
      if (!trip) throw new Error('No open trip');
      db.prepare(`UPDATE trips SET status = 'finished', finished_at = ? WHERE id = ?`)
        .run(now(), trip.id);
      return { ok: true };
    },

    // Undo a mis-tapped check-off, immediately after it happened. The
    // purchase event was created moments ago on THIS device and has never
    // been shared (bundles are only built on finish/share), so deleting it
    // does not violate the append-only contract across devices.
    undoCheck({ entryId, eventId = null }) {
      const run = db.transaction(() => {
        const e = entryRow(entryId);
        if (!e) throw new Error('Entry not found');
        const at = now();
        if (eventId) {
          const p = db.prepare('SELECT * FROM purchases WHERE event_id = ?').get(eventId);
          if (p && p.device_id === deviceId()) {
            db.prepare('DELETE FROM purchases WHERE event_id = ?').run(eventId);
            const item = db.prepare('SELECT * FROM items WHERE id = ?').get(p.item_id);
            if (item && item.is_staple) {
              db.prepare('UPDATE items SET stock = MAX(0, COALESCE(stock, 0) - ?), updated_at = ? WHERE id = ?')
                .run(p.qty, at, item.id);
            }
          }
        }
        if (e.status === 'checked') {
          db.prepare(`UPDATE shopping_list_items SET status = 'open', updated_at = ? WHERE entry_id = ?`)
            .run(at, entryId);
        }
        return entryRow(entryId);
      });
      return run();
    },

    buildSyncBundle() {
      return { bundleText: bundleText() };
    },

    // ---------- import (paste parser + bundles) ----------
    previewImport({ text }) {
      const token = findBundleToken(text);
      if (token) {
        const payload = decodeBundle(token);
        if (!payload) return { type: 'invalid-bundle' };
        const already = db.prepare('SELECT 1 FROM sync_log WHERE bundle_id = ?').get(payload.bundle_id);
        return {
          type: 'bundle',
          from: payload.from,
          sentAt: payload.sent_at,
          listAdd: payload.list_add.length,
          listClear: payload.list_clear.length,
          purchases: payload.purchases.length,
          alreadyImported: !!already,
        };
      }
      const { rows, store } = parsePaste(text, parseContext());
      // Flag items that already have an open list entry so the preview can
      // warn about duplicates (both adults often type the same item).
      const openByItem = new Set(
        db.prepare(`SELECT item_id FROM shopping_list_items WHERE status = 'open' AND item_id IS NOT NULL`)
          .all().map((r) => r.item_id)
      );
      for (const row of rows) {
        if (row.kind === 'item' && row.itemId && openByItem.has(row.itemId)) row.onList = true;
      }
      return { type: 'paste', rows, store, categories: getJsonMeta('categories', []) };
    },

    applyBundle({ text }) {
      const payload = decodeBundle(text);
      if (!payload) throw new Error('Not a valid Restock bundle');
      const already = db.prepare('SELECT 1 FROM sync_log WHERE bundle_id = ?').get(payload.bundle_id);
      if (already) return { alreadyImported: true, listAdded: 0, listCleared: 0, purchasesAdded: 0 };

      const run = db.transaction(() => {
        const at = now();
        let itemsCreated = 0;
        // Matching across phones is by normalized canonical name, falling
        // back to learned aliases so the same product never gets duplicated
        // just because the two phones spell it differently.
        const resolveItem = (name, spec = null) => {
          if (!name) return null;
          let item = findItemByNameOrAlias(normalize(name));
          if (!item) {
            item = createItemRow({
              name,
              category: spec ? spec.category : 'Other',
              unit: spec ? spec.unit : null,
              isStaple: spec ? spec.is_staple : 0,
              minStock: spec ? spec.min_stock : null,
            });
            itemsCreated += 1;
          }
          return item;
        };
        const specByName = new Map();
        for (const it of payload.items || []) specByName.set(normalize(it.name), it);
        for (const it of payload.items || []) resolveItem(it.name, it);
        for (const a of payload.aliases || []) {
          const item = resolveItem(a.item, specByName.get(normalize(a.item)));
          if (item && normalize(a.alias)) {
            db.prepare(
              'INSERT OR IGNORE INTO item_aliases (item_id, alias, normalized_alias) VALUES (?, ?, ?)'
            ).run(item.id, a.alias, normalize(a.alias));
          }
        }

        let listAdded = 0;
        for (const e of payload.list_add || []) {
          const item = e.item ? resolveItem(e.item, specByName.get(normalize(e.item))) : null;
          const res = db.prepare(
            `INSERT OR IGNORE INTO shopping_list_items
               (entry_id, item_id, free_text, qty, unit, note, check_first, source, status, added_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'synced', 'open', ?, ?)`
          ).run(e.entry_id, item ? item.id : null, item ? null : e.free_text,
                e.qty ?? 1, e.unit ?? null, e.note ?? null, e.check_first ? 1 : 0,
                e.at || at, at);
          listAdded += res.changes;
        }

        let listCleared = 0;
        for (const entryId of payload.list_clear || []) {
          const res = db.prepare(
            `UPDATE shopping_list_items SET status = 'checked', updated_at = ?
             WHERE entry_id = ? AND status = 'open'`
          ).run(at, entryId);
          listCleared += res.changes;
        }

        let purchasesAdded = 0;
        for (const p of payload.purchases || []) {
          const item = resolveItem(p.item, specByName.get(normalize(p.item)));
          if (!item) continue;
          const store = p.store ? findOrCreateStore(p.store) : null;
          const fromDevice = String(p.event_id).split('-')[0] || payload.from.id;
          const res = db.prepare(
            `INSERT OR IGNORE INTO purchases
               (event_id, device_id, item_id, date, qty, unit, price, store_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(p.event_id, fromDevice, item.id, p.date, p.qty ?? 1, p.unit ?? null,
                p.price ?? null, store ? store.id : null, at);
          purchasesAdded += res.changes;
        }

        db.prepare(
          'INSERT INTO sync_log (bundle_id, from_device, from_name, received_at) VALUES (?, ?, ?, ?)'
        ).run(payload.bundle_id, payload.from.id, payload.from.name || null, at);
        db.prepare(
          `INSERT INTO peers (device_id, name, last_exchange_at) VALUES (?, ?, ?)
           ON CONFLICT(device_id) DO UPDATE SET name = excluded.name, last_exchange_at = excluded.last_exchange_at`
        ).run(payload.from.id, payload.from.name || null, at);

        return { alreadyImported: false, listAdded, listCleared, purchasesAdded, itemsCreated };
      });
      return run();
    },

    // rows: [{action, name, qty, unit, note, checkFirst, itemId, category, rememberIgnore}]
    // action: 'add' (itemId) | 'confirm-suggestion' (itemId; writes alias) |
    //         'create' (name+category) | 'free' | 'ignore'
    commitPaste({ rows }) {
      const run = db.transaction(() => {
        const at = now();
        let added = 0;
        const ignoreList = getJsonMeta('parse_ignore_list', []);
        for (const row of rows || []) {
          const base = {
            qty: row.qty ?? 1, unit: row.unit ?? null, note: row.note ?? null,
            checkFirst: !!row.checkFirst, source: 'parsed',
          };
          if (row.action === 'add') {
            api.addListEntry({ ...base, itemId: row.itemId });
            added += 1;
          } else if (row.action === 'confirm-suggestion') {
            // One tap confirms and writes the alias permanently.
            const alias = String(row.name || '').trim();
            if (alias && normalize(alias)) {
              db.prepare(
                'INSERT OR IGNORE INTO item_aliases (item_id, alias, normalized_alias) VALUES (?, ?, ?)'
              ).run(row.itemId, alias, normalize(alias));
            }
            api.addListEntry({ ...base, itemId: row.itemId });
            added += 1;
          } else if (row.action === 'create') {
            api.addListEntry({ ...base, newItem: { name: row.name, category: row.category || 'Other' } });
            added += 1;
          } else if (row.action === 'free') {
            api.addListEntry({ ...base, freeText: row.name });
            added += 1;
          } else if (row.action === 'ignore' && row.rememberIgnore) {
            const norm = normalize(row.name);
            if (norm && !ignoreList.includes(norm)) ignoreList.push(norm);
          }
        }
        setMeta('parse_ignore_list', JSON.stringify(ignoreList));
        return { added, at };
      });
      return run();
    },

    // ---------- catalog ----------
    catalog() {
      const items = db.prepare(
        `SELECT i.*, (SELECT COUNT(*) FROM purchases p WHERE p.item_id = i.id) AS times_bought
         FROM items i ORDER BY i.category, i.canonical_name`
      ).all();
      return { items, categories: getJsonMeta('categories', []) };
    },

    getItem({ itemId }) {
      const item = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
      if (!item) throw new Error('Item not found');
      const aliases = db.prepare('SELECT * FROM item_aliases WHERE item_id = ? ORDER BY alias').all(itemId);
      const purchases = db.prepare(
        `SELECT p.*, s.name AS store_name FROM purchases p
         LEFT JOIN stores s ON s.id = p.store_id
         WHERE p.item_id = ? ORDER BY p.date DESC LIMIT 100`
      ).all(itemId);
      const cadence = itemCadence(itemId, Date.parse(now()));
      // Gaps between consecutive purchase dates, newest first, for the detail view.
      const gaps = [];
      for (let i = 0; i < purchases.length - 1; i++) {
        gaps.push(Math.round((Date.parse(purchases[i].date) - Date.parse(purchases[i + 1].date)) / DAY_MS));
      }
      return {
        item, aliases, purchases, cadence, gaps,
        categories: getJsonMeta('categories', []),
        now: now(),
      };
    },

    createItem({ name, category, unit = null }) {
      const existing = findItemByNameOrAlias(normalize(name));
      if (existing) return { item: existing, existed: true };
      return { item: createItemRow({ name, category, unit }), existed: false };
    },

    updateItem({ itemId, canonicalName, category, defaultUnit, isStaple, minStock, stock, snoozedUntil }) {
      const item = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
      if (!item) throw new Error('Item not found');
      const name = canonicalName !== undefined ? String(canonicalName).trim() : item.canonical_name;
      const clash = db.prepare('SELECT id FROM items WHERE normalized_name = ? AND id != ?')
        .get(normalize(name), itemId);
      if (clash) throw new Error(`An item named “${name}” already exists`);
      db.prepare(
        `UPDATE items SET canonical_name = ?, normalized_name = ?, category = ?, default_unit = ?,
                is_staple = ?, min_stock = ?, stock = ?, snoozed_until = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        name, normalize(name),
        category !== undefined ? category : item.category,
        defaultUnit !== undefined ? defaultUnit : item.default_unit,
        isStaple !== undefined ? (isStaple ? 1 : 0) : item.is_staple,
        minStock !== undefined ? minStock : item.min_stock,
        stock !== undefined ? stock : item.stock,
        snoozedUntil !== undefined ? snoozedUntil : item.snoozed_until,
        now(), itemId
      );
      const updated = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
      if (updated.is_staple) stapleAutoAdd(updated);
      return updated;
    },

    addItemAlias({ itemId, alias }) {
      const norm = normalize(alias);
      if (!norm) throw new Error('Empty alias');
      db.prepare(
        'INSERT OR IGNORE INTO item_aliases (item_id, alias, normalized_alias) VALUES (?, ?, ?)'
      ).run(itemId, String(alias).trim(), norm);
      return db.prepare('SELECT * FROM item_aliases WHERE item_id = ? ORDER BY alias').all(itemId);
    },

    removeItemAlias({ aliasId }) {
      db.prepare('DELETE FROM item_aliases WHERE id = ?').run(aliasId);
      return { ok: true };
    },

    // ---------- staples ----------
    adjustStock({ itemId, delta }) {
      const run = db.transaction(() => {
        db.prepare(
          'UPDATE items SET stock = MAX(0, COALESCE(stock, 0) + ?), updated_at = ? WHERE id = ?'
        ).run(delta, now(), itemId);
        const item = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
        stapleAutoAdd(item);
        return item;
      });
      return run();
    },

    // ---------- cadence ----------
    dueItems() {
      return computeDue();
    },

    addDueToList({ itemId }) {
      return api.addListEntry({ itemId, source: 'cadence' });
    },

    snoozeItem({ itemId }) {
      const c = itemCadence(itemId, Date.parse(now()));
      const days = c.medianGapDays ? c.medianGapDays / 2 : 3;
      const until = new Date(Date.parse(now()) + days * DAY_MS).toISOString();
      db.prepare('UPDATE items SET snoozed_until = ?, updated_at = ? WHERE id = ?')
        .run(until, now(), itemId);
      return { snoozedUntil: until };
    },

    // ---------- history / backfill ----------
    history({ itemId = null, storeId = null, limit = 100, offset = 0 } = {}) {
      const where = ['1=1'];
      const params = [];
      if (itemId) { where.push('p.item_id = ?'); params.push(itemId); }
      if (storeId) { where.push('p.store_id = ?'); params.push(storeId); }
      const rows = db.prepare(
        `SELECT p.*, i.canonical_name AS item_name, s.name AS store_name
         FROM purchases p JOIN items i ON i.id = p.item_id
         LEFT JOIN stores s ON s.id = p.store_id
         WHERE ${where.join(' AND ')}
         ORDER BY p.date DESC, p.id DESC LIMIT ? OFFSET ?`
      ).all(...params, limit, offset);
      const total = db.prepare(
        `SELECT COUNT(*) AS n FROM purchases p WHERE ${where.join(' AND ')}`
      ).get(...params);
      return {
        purchases: rows, total: total.n,
        items: db.prepare('SELECT id, canonical_name AS name FROM items ORDER BY canonical_name').all(),
        stores: db.prepare('SELECT * FROM stores ORDER BY name').all(),
      };
    },

    // Creates a normal purchase event (own event_id) so it syncs and feeds
    // cadence like any other. Does not touch staple stock (it is a past buy).
    addPastPurchase({ itemId, newItem = null, date, qty = 1, unit = null, price = null, storeId = null }) {
      const run = db.transaction(() => {
        let resolvedItemId = itemId;
        if (!resolvedItemId && newItem && newItem.name) {
          const existing = findItemByNameOrAlias(normalize(newItem.name));
          resolvedItemId = existing ? existing.id : createItemRow(newItem).id;
        }
        if (!resolvedItemId) throw new Error('Item required');
        const day = String(date).slice(0, 10);
        const eventId = insertPurchase({
          itemId: resolvedItemId, date: day, qty, unit, price, storeId,
        });
        return { eventId };
      });
      return run();
    },

    // ---------- settings ----------
    getSettings() {
      const stores = db.prepare('SELECT * FROM stores ORDER BY name').all().map((s) => ({
        ...s,
        aliases: db.prepare('SELECT * FROM store_aliases WHERE store_id = ? ORDER BY alias').all(s.id),
      }));
      return {
        deviceId: deviceId(),
        deviceName: getMeta('device_name'),
        categories: getJsonMeta('categories', []),
        unitWords: getJsonMeta('unit_words', []),
        ignoreList: getJsonMeta('parse_ignore_list', []),
        stores,
        staples: db.prepare(
          `SELECT id, canonical_name AS name, default_unit, min_stock, stock
           FROM items WHERE is_staple = 1 ORDER BY canonical_name`
        ).all(),
        peers: db.prepare('SELECT * FROM peers ORDER BY last_exchange_at DESC').all(),
        schemaVersion: SCHEMA_VERSION,
      };
    },

    setDeviceName({ deviceName }) {
      setMeta('device_name', String(deviceName || '').trim());
      return { ok: true };
    },

    setCategories({ categories }) {
      setMeta('categories', JSON.stringify(categories.map((c) => String(c).trim()).filter(Boolean)));
      return { ok: true };
    },

    setUnitWords({ words }) {
      setMeta('unit_words', JSON.stringify(words.map((w) => normalize(w)).filter(Boolean)));
      return { ok: true };
    },

    clearIgnoreList() {
      setMeta('parse_ignore_list', JSON.stringify([]));
      return { ok: true };
    },

    createStore({ name }) {
      return findOrCreateStore(name);
    },

    renameStore({ storeId, name }) {
      db.prepare('UPDATE stores SET name = ? WHERE id = ?').run(String(name).trim(), storeId);
      return { ok: true };
    },

    deleteStore({ storeId }) {
      const used = db.prepare('SELECT 1 FROM purchases WHERE store_id = ? LIMIT 1').get(storeId);
      if (used) throw new Error('Store has purchases and cannot be deleted');
      const run = db.transaction(() => {
        db.prepare('DELETE FROM store_aliases WHERE store_id = ?').run(storeId);
        db.prepare('DELETE FROM stores WHERE id = ?').run(storeId);
      });
      run();
      return { ok: true };
    },

    addStoreAlias({ storeId, alias }) {
      const norm = normalize(alias);
      if (!norm) throw new Error('Empty alias');
      db.prepare(
        'INSERT OR IGNORE INTO store_aliases (store_id, alias, normalized_alias) VALUES (?, ?, ?)'
      ).run(storeId, String(alias).trim(), norm);
      return { ok: true };
    },

    removeStoreAlias({ aliasId }) {
      db.prepare('DELETE FROM store_aliases WHERE id = ?').run(aliasId);
      return { ok: true };
    },

    // ---------- backup & exports ----------
    exportBackup() {
      const dump = (table) => db.prepare(`SELECT * FROM ${table}`).all();
      return {
        v: BACKUP_FORMAT_VERSION,
        kind: 'restock_backup',
        schema_version: SCHEMA_VERSION,
        exported_at: now(),
        data: {
          meta: dump('meta'),
          items: dump('items'),
          item_aliases: dump('item_aliases'),
          stores: dump('stores'),
          store_aliases: dump('store_aliases'),
          trips: dump('trips'),
          purchases: dump('purchases'),
          shopping_list_items: dump('shopping_list_items'),
          sync_log: dump('sync_log'),
          peers: dump('peers'),
        },
      };
    },

    // Replace-all, in a transaction.
    importBackup({ backup }) {
      if (!backup || backup.kind !== 'restock_backup') throw new Error('Not a Restock backup file');
      if (backup.v !== BACKUP_FORMAT_VERSION) throw new Error(`Unsupported backup version ${backup.v}`);
      if (backup.schema_version > SCHEMA_VERSION) {
        throw new Error('Backup was made by a newer app version; update this app first');
      }
      // Insert parents before children; delete in reverse.
      const tables = ['meta', 'stores', 'store_aliases', 'items', 'item_aliases',
                      'trips', 'purchases', 'shopping_list_items', 'sync_log', 'peers'];
      // Validate the payload BEFORE deleting anything — a truncated or
      // hand-edited file must never be able to wipe the device.
      if (!backup.data || typeof backup.data !== 'object') throw new Error('Backup file has no data section');
      for (const t of tables) {
        if (backup.data[t] !== undefined && !Array.isArray(backup.data[t])) {
          throw new Error(`Backup file is corrupt (${t} is not a list)`);
        }
      }
      const metaRows = backup.data.meta || [];
      if (!metaRows.some((r) => r && r.key === 'device_id' && r.value)) {
        throw new Error('Backup file is incomplete (no device identity) — refusing to replace data');
      }
      const run = db.transaction(() => {
        for (const t of [...tables].reverse()) db.prepare(`DELETE FROM ${t}`).run();
        for (const t of tables) {
          const rows = backup.data[t] || [];
          for (const row of rows) {
            const cols = Object.keys(row);
            db.prepare(
              `INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
            ).run(...cols.map((c) => row[c]));
          }
        }
      });
      run();
      return { ok: true, restored: Object.fromEntries(tables.map((t) => [t, (backup.data[t] || []).length])) };
    },

    // Frozen contract for sibling apps (Budget, Health). Extend only with new
    // optional fields plus a version bump.
    exportPurchases({ from, to }) {
      const fromDay = String(from).slice(0, 10);
      const toDay = String(to).slice(0, 10);
      const purchases = db.prepare(
        `SELECT p.*, i.canonical_name AS item_name, i.category, s.name AS store_name
         FROM purchases p JOIN items i ON i.id = p.item_id
         LEFT JOIN stores s ON s.id = p.store_id
         WHERE substr(p.date, 1, 10) >= ? AND substr(p.date, 1, 10) <= ?
         ORDER BY p.date`
      ).all(fromDay, toDay);
      const itemNames = new Map();
      const storeNames = new Set();
      for (const p of purchases) {
        itemNames.set(p.item_name, p.category);
        if (p.store_name) storeNames.add(p.store_name);
      }
      return {
        v: PURCHASES_EXPORT_VERSION,
        kind: 'restock_purchases',
        exported_at: now(),
        range: { from: fromDay, to: toDay },
        items: [...itemNames].map(([name, category]) => ({ name, category })),
        stores: [...storeNames].sort(),
        purchases: purchases.map((p) => ({
          date: String(p.date).slice(0, 10), item: p.item_name, qty: p.qty,
          unit: p.unit, price: p.price, store: p.store_name || null,
          device: p.device_id,
        })),
      };
    },

    resetAll() {
      const keepName = getMeta('device_name');
      // Meals tables first: they reference items and stores.
      const tables = [...MP_TABLES_IN_FK_ORDER,
                      'peers', 'sync_log', 'shopping_list_items', 'purchases', 'trips',
                      'item_aliases', 'items', 'store_aliases', 'stores', 'meta'];
      const run = db.transaction(() => {
        for (const t of tables) db.prepare(`DELETE FROM ${t}`).run();
        seed(db, now());
        if (keepName) setMeta('device_name', keepName);
      });
      run();
      return api.boot();
    },
  };

  // Meals module methods live in their own file and are merged in here, so
  // the module stays separable (AD6) without a second rpc surface.
  Object.assign(api, createMealsApi(db, { now, getMeta, setMeta, getJsonMeta }));

  return api;
}

export { initDb, SCHEMA_SQL };
