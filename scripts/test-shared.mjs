// Headless tests for the shared data layer, run against BOTH engines:
// better-sqlite3 (server) and sql.js through the shim (standalone), proving
// the shared logic behaves identically on the two builds.

import Database from 'better-sqlite3';
import initSqlJs from 'sql.js';
import { createRequire } from 'node:module';
import { initDb } from '../shared/schema.js';
import { createApi } from '../shared/api.js';
import { wrapSqlJsDb } from '../shared/sqljs-adapter.js';
import { normalize, levenshtein } from '../shared/normalize.js';
import { findBundleToken } from '../shared/parser.js';

const require = createRequire(import.meta.url);

let failures = 0;
function assert(cond, label) {
  if (cond) {
    console.log(`  ok  ${label}`);
  } else {
    failures += 1;
    console.error(`FAIL  ${label}`);
  }
}
function eq(actual, expected, label) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  if (!pass) {
    failures += 1;
    console.error(`FAIL  ${label}\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`);
  } else {
    console.log(`  ok  ${label}`);
  }
}

const FIXTURE = `[09:03, 7/7/2026] A: Bioplanet :::
Fruits
Frozen blueberry
Onion
Tofu- hobbit- big pack-2
Tempeh-1 hobbit
Egg?
Broccoli -1
Beans-1
Flaxseeds -2
Brazil nuts
Walnut
Macadamia
Soya yogurt -1
Quinoa - tri color -1
Leak-1
Carrot -1 pack
Spinach-1
Zucchini -1
Paprika -2
Raddish-1
Avocado -5
[09:40, 7/7/2026] A: Parsley -2`;

let SQL = null;
async function makeDb(engine) {
  if (engine === 'better-sqlite3') return new Database(':memory:');
  if (!SQL) {
    SQL = await initSqlJs({
      locateFile: (f) => require.resolve('sql.js/dist/' + f),
    });
  }
  return wrapSqlJsDb(new SQL.Database());
}

async function newApi(engine, nowRef) {
  const db = await makeDb(engine);
  initDb(db);
  const api = createApi(db, { now: () => nowRef.iso });
  api.setup({ deviceName: `dev-${Math.random().toString(36).slice(2, 6)}` });
  return { db, api };
}

async function runSuite(engine) {
  console.log(`\n=== engine: ${engine} ===`);
  const nowRef = { iso: '2026-07-11T10:00:00.000Z' };

  // --- normalization ---
  eq(normalize('  Café  au   LAIT '), 'cafe au lait', 'normalize strips diacritics/whitespace');
  eq(levenshtein('leak', 'leek'), 1, 'levenshtein basic');

  // --- seed ---
  const { api } = await newApi(engine, nowRef);
  const screen = api.listScreen();
  assert(screen.entries.length >= 3, `seed starter list has entries (${screen.entries.length})`);
  assert(screen.categories.includes('Vegetables'), 'seed categories present');
  assert(screen.stores.some((s) => s.name === 'Bio-Planet'), 'seed stores present');

  // --- parser fixture (acceptance test 1) ---
  const preview = api.previewImport({ text: FIXTURE });
  eq(preview.type, 'paste', 'fixture parses as paste, not bundle');
  eq(preview.store && preview.store.name, 'Bio-Planet', 'store context = Bio-Planet');
  const rows = preview.rows;
  const byName = (n) => rows.find((r) => r.kind === 'item' && normalize(r.name) === normalize(n));

  const fruits = byName('Fruits');
  eq(fruits && fruits.resolution, 'unresolved', '"Fruits" unresolved');
  const egg = byName('Egg');
  assert(egg && egg.checkFirst === true, '"Egg" flagged check_first');
  const tofu = byName('Tofu');
  eq([tofu.qty, tofu.note], [2, 'hobbit, big pack'], 'Tofu qty 2 note "hobbit, big pack"');
  const tempeh = byName('Tempeh');
  eq([tempeh.qty, tempeh.note], [1, 'hobbit'], 'Tempeh qty 1 note "hobbit"');
  const quinoa = byName('Quinoa');
  eq([quinoa.qty, quinoa.note], [1, 'tri color'], 'Quinoa qty 1 note "tri color"');
  const carrot = byName('Carrot');
  eq([carrot.qty, carrot.unit], [1, 'pack'], 'Carrot qty 1 unit pack');
  // Seed aliases (leak -> Leek, raddish -> Radish) make these exact alias
  // matches; the preview renders them as "Leak -> Leek".
  const leak = byName('Leak');
  eq([leak.resolution, leak.itemName], ['matched', 'Leek'], '"Leak" resolves to Leek (seed alias)');
  const raddish = byName('Raddish');
  eq([raddish.resolution, raddish.itemName], ['matched', 'Radish'], '"Raddish" resolves to Radish');
  // Fuzzy suggestions (Levenshtein <= 2) on non-aliased variants:
  const walnut = byName('Walnut');
  eq([walnut.resolution, walnut.itemName], ['suggested', 'Walnuts'], '"Walnut" suggests Walnuts');
  const soya = byName('Soya yogurt');
  eq([soya.resolution, soya.itemName], ['suggested', 'Soy yogurt'], '"Soya yogurt" suggests Soy yogurt');
  const flax = byName('Flaxseeds');
  eq([flax.resolution, flax.itemName], ['suggested', 'Flaxseed'], '"Flaxseeds" suggests Flaxseed');
  eq([egg.resolution, egg.itemName], ['suggested', 'Eggs'], '"Egg" suggests Eggs');
  const frozenBlueberry = byName('Frozen blueberry');
  eq(frozenBlueberry.resolution, 'unresolved',
     '"Frozen blueberry" unresolved (distance 3 from "Frozen blueberries")');
  for (const plain of ['Onion', 'Brazil nuts', 'Macadamia', 'Spinach', 'Broccoli']) {
    const r = byName(plain);
    assert(r && r.qty === 1, `plain line "${plain}" qty 1`);
  }
  const parsley = byName('Parsley');
  eq([parsley.qty], [2], 'second WhatsApp prefix stripped (Parsley -2)');
  const avocado = byName('Avocado');
  eq(avocado.qty, 5, 'Avocado qty 5');
  assert(!rows.some((r) => r.kind === 'item' && /bioplanet/i.test(r.name)),
         'store line is not an item row');

  // --- commit paste ---
  const before = api.listScreen().entries.length;
  const commitRows = rows
    .filter((r) => r.kind === 'item')
    .map((r) => {
      if (r.resolution === 'matched') return { action: 'add', itemId: r.itemId, qty: r.qty, unit: r.unit, note: r.note, checkFirst: r.checkFirst };
      if (r.resolution === 'suggested') return { action: 'confirm-suggestion', itemId: r.itemId, name: r.name, qty: r.qty, unit: r.unit, note: r.note, checkFirst: r.checkFirst };
      if (normalize(r.name) === 'fruits') return { action: 'ignore', name: r.name, rememberIgnore: true };
      return { action: 'create', name: r.name, category: 'Other', qty: r.qty, unit: r.unit, note: r.note, checkFirst: r.checkFirst };
    });
  const committed = api.commitPaste({ rows: commitRows });
  assert(committed.added > 15, `commit adds entries (${committed.added})`);
  const after = api.listScreen();
  eq(after.entries.length, before + committed.added, 'entries count grows by committed rows');
  // alias learned permanently
  const preview2 = api.previewImport({ text: 'Walnut-1' });
  eq(preview2.rows[0].resolution, 'matched', 'confirmed suggestion writes alias (Walnut now matches)');
  // ignore remembered
  const preview3 = api.previewImport({ text: 'Fruits' });
  eq(preview3.rows[0].kind, 'ignored', 'remembered ignore list hides "Fruits"');

  // --- two-phone sync (acceptance test 2) + idempotency (3) ---
  const A = await newApi(engine, nowRef);
  const B = await newApi(engine, nowRef);
  // A builds a list
  const onion = A.api.searchItems({ query: 'onion' })[0];
  const tofuItem = A.api.searchItems({ query: 'tofu' })[0];
  A.api.addListEntry({ itemId: onion.id, qty: 2 });
  A.api.addListEntry({ itemId: tofuItem.id, qty: 1, note: 'hobbit' });
  const outA = A.api.buildSyncBundle().bundleText;
  assert(findBundleToken(outA), 'A bundle contains RSTK1 token');

  // B imports it
  const previewB = B.api.previewImport({ text: outA });
  eq(previewB.type, 'bundle', 'B sees bundle preview');
  assert(previewB.listAdd >= 2, `B preview lists ${previewB.listAdd} adds`);
  const resB = B.api.applyBundle({ text: outA });
  assert(resB.listAdded >= 2, `B applied ${resB.listAdded} list adds`);

  // B runs a trip, checks items with prices, finishes
  const bio = B.api.listScreen().stores.find((s) => s.name === 'Bio-Planet');
  B.api.startTrip({ storeId: bio.id });
  const bEntries = B.api.listScreen().entries;
  for (const e of bEntries) {
    if (e.item_id) B.api.checkEntry({ entryId: e.entry_id, price: 2.5 });
  }
  const finished = B.api.finishTrip();
  assert(/Restock \(Bio-Planet\)/.test(finished.bundleText), 'trip bundle has human header with store');

  // A imports the return bundle
  const resA = A.api.applyBundle({ text: finished.bundleText });
  assert(resA.purchasesAdded > 0, `A imported ${resA.purchasesAdded} purchases`);

  const purchasesA = A.api.history({}).purchases.map((p) => p.event_id).sort();
  const purchasesB = B.api.history({}).purchases.map((p) => p.event_id).sort();
  eq(purchasesA, purchasesB, 'purchase sets identical on A and B');
  eq(A.api.listScreen().entries.filter((e) => e.item_id).length, 0, 'checked entries cleared on A');
  eq(B.api.listScreen().entries.filter((e) => e.item_id).length, 0, 'checked entries cleared on B');
  assert(A.api.listScreen().peers.length === 1, 'peer recorded on A');
  assert(B.api.listScreen().peers.length === 1, 'peer recorded on B');

  // idempotency
  const beforeCounts = A.api.history({}).total;
  const again = A.api.applyBundle({ text: finished.bundleText });
  eq(again.alreadyImported, true, 're-import reports already imported');
  eq(A.api.history({}).total, beforeCounts, 're-import changes no row counts');

  // --- staples (acceptance test 4) ---
  const S = await newApi(engine, nowRef);
  const eggs = S.api.searchItems({ query: 'eggs' })[0];
  S.api.updateItem({ itemId: eggs.id, isStaple: true, minStock: 6, stock: 8, defaultUnit: 'pcs' });
  // seed list contains Eggs; remove any open entry so auto-add is observable
  for (const e of S.api.listScreen().entries) {
    if (e.item_id === eggs.id) S.api.removeListEntry({ entryId: e.entry_id });
  }
  S.api.adjustStock({ itemId: eggs.id, delta: -1 }); // 7, above min
  assert(!S.api.listScreen().entries.some((e) => e.item_id === eggs.id), 'no auto-add above min_stock');
  S.api.adjustStock({ itemId: eggs.id, delta: -2 }); // 5, below min 6
  const stockEntry = S.api.listScreen().entries.find((e) => e.item_id === eggs.id);
  assert(stockEntry && stockEntry.source === 'stock', 'staple below min auto-added with source=stock');
  // check-off adds purchased qty back to stock
  S.api.startTrip({});
  S.api.checkEntry({ entryId: stockEntry.entry_id, qty: 6 });
  const eggsAfter = S.api.getItem({ itemId: eggs.id }).item;
  eq(eggsAfter.stock, 11, 'check-off adds purchased qty to stock (5 + 6)');
  S.api.finishTrip();

  // --- cadence (acceptance test 5) ---
  const C = await newApi(engine, nowRef);
  const rice = C.api.searchItems({ query: 'rice' })[0];
  const day = (offset) => new Date(Date.parse(nowRef.iso) - offset * 86400000).toISOString().slice(0, 10);
  C.api.addPastPurchase({ itemId: rice.id, date: day(22), qty: 1 });
  C.api.addPastPurchase({ itemId: rice.id, date: day(15), qty: 1 });
  C.api.addPastPurchase({ itemId: rice.id, date: day(8), qty: 1 });
  let due = C.api.dueItems();
  const riceDue = due.find((d) => d.itemId === rice.id);
  assert(riceDue, 'item with 3 purchases at 7-day gaps, last 8 days ago, is due');
  eq(riceDue && riceDue.medianGapDays, 7, 'median gap = 7');
  assert(riceDue && !riceDue.overdue, 'not yet overdue (8 < 7*1.3)');
  C.api.snoozeItem({ itemId: rice.id });
  due = C.api.dueItems();
  assert(!due.find((d) => d.itemId === rice.id), 'snoozed item disappears from due');
  // below threshold: silent
  const oats = C.api.searchItems({ query: 'oats' })[0];
  C.api.addPastPurchase({ itemId: oats.id, date: day(30), qty: 1 });
  C.api.addPastPurchase({ itemId: oats.id, date: day(20), qty: 1 });
  assert(!C.api.dueItems().find((d) => d.itemId === oats.id), '2 purchases stay silent (below threshold)');
  // open list entry suppresses suggestion
  const banana = C.api.searchItems({ query: 'banana' })[0];
  C.api.addPastPurchase({ itemId: banana.id, date: day(21), qty: 1 });
  C.api.addPastPurchase({ itemId: banana.id, date: day(14), qty: 1 });
  C.api.addPastPurchase({ itemId: banana.id, date: day(7), qty: 1 });
  assert(!C.api.dueItems().find((d) => d.itemId === banana.id),
         'item with open list entry never suggested (Banana is on seed list)');

  // --- backup round-trip ---
  const backup = C.api.exportBackup();
  eq(backup.kind, 'restock_backup', 'backup kind');
  const D = await newApi(engine, nowRef);
  D.api.importBackup({ backup });
  eq(D.api.boot().deviceId, C.api.boot().deviceId, 'backup import replaces identity (replace-all)');
  eq(D.api.history({}).total, C.api.history({}).total, 'backup import restores purchases');

  // --- purchases export contract ---
  const exp = C.api.exportPurchases({ from: day(60), to: day(0) });
  eq(exp.kind, 'restock_purchases', 'purchases export kind');
  assert(exp.purchases.length === 8, `purchases export rows (${exp.purchases.length})`);
  assert(exp.items.some((i) => i.name === 'Rice' && i.category === 'Grains & staples'),
         'purchases export includes item categories');
  const p0 = exp.purchases[0];
  eq(Object.keys(p0).sort(), ['date', 'device', 'item', 'price', 'qty', 'store', 'unit'],
     'purchases export row shape frozen');

  // --- reset ---
  const E = await newApi(engine, nowRef);
  E.api.addListEntry({ freeText: 'something' });
  E.api.resetAll();
  assert(E.api.boot().deviceName, 'reset keeps device name');

  // --- undo check-off (mis-tap in the aisle) ---
  const U = await newApi(engine, nowRef);
  const milk = U.api.searchItems({ query: 'milk' })[0];
  U.api.updateItem({ itemId: milk.id, isStaple: true, minStock: 1, stock: 2 });
  U.api.startTrip({});
  const milkEntry = U.api.listScreen().entries.find((e) => e.item_id === milk.id);
  const checked = U.api.checkEntry({ entryId: milkEntry.entry_id, qty: 3 });
  assert(checked.eventId, 'check-off returns the purchase event id');
  eq(U.api.getItem({ itemId: milk.id }).item.stock, 5, 'staple stock rose on check (2 + 3)');
  U.api.undoCheck({ entryId: milkEntry.entry_id, eventId: checked.eventId });
  eq(U.api.history({ itemId: milk.id }).total, 0, 'undo deletes the just-created purchase');
  eq(U.api.getItem({ itemId: milk.id }).item.stock, 2, 'undo reverts the staple stock');
  const reopened = U.api.listScreen().entries.find((e) => e.item_id === milk.id);
  assert(reopened && reopened.status === 'open', 'undo reopens the list entry');

  // --- cancel trip ---
  const openTripBefore = U.api.listScreen().trip;
  assert(openTripBefore, 'trip still open');
  U.api.cancelTrip();
  assert(!U.api.listScreen().trip, 'cancelTrip closes the trip without a bundle');

  // --- bundle import falls back to aliases (no duplicate items) ---
  const P = await newApi(engine, nowRef);
  const Q = await newApi(engine, nowRef);
  const soy = Q.api.searchItems({ query: 'soy yogurt' })[0];
  Q.api.addItemAlias({ itemId: soy.id, alias: 'Soya yogurt' });
  // P renames its item so its canonical name matches Q's alias
  const soyP = P.api.searchItems({ query: 'soy yogurt' })[0];
  P.api.updateItem({ itemId: soyP.id, canonicalName: 'Soya yogurt' });
  P.api.addListEntry({ itemId: soyP.id });
  const itemsBefore = Q.api.catalog().items.length;
  Q.api.applyBundle({ text: P.api.buildSyncBundle().bundleText });
  eq(Q.api.catalog().items.length, itemsBefore, 'incoming canonical name matching a local alias creates no duplicate item');

  // --- rename collision is a friendly error ---
  let renameErr = null;
  try {
    P.api.updateItem({ itemId: P.api.searchItems({ query: 'onion' })[0].id, canonicalName: 'Tofu' });
  } catch (err) { renameErr = err.message; }
  assert(/already exists/.test(renameErr || ''), 'renaming onto an existing item gives a clear error');

  // --- backup import refuses malformed payloads without wiping ---
  const entriesBefore = P.api.listScreen().entries.length;
  for (const bad of [
    { kind: 'restock_backup', v: 1, schema_version: 1 },                      // no data
    { kind: 'restock_backup', v: 1, schema_version: 1, data: { meta: 'x' } }, // wrong type
    { kind: 'restock_backup', v: 1, schema_version: 1, data: { meta: [] } },  // no identity
  ]) {
    let threw = false;
    try { P.api.importBackup({ backup: bad }); } catch { threw = true; }
    assert(threw, 'malformed backup rejected');
  }
  eq(P.api.listScreen().entries.length, entriesBefore, 'rejected backups leave data untouched');

  // --- search is safe with LIKE wildcards ---
  eq(P.api.searchItems({ query: '%' }).length, 0, 'LIKE wildcards in search are escaped');
}

const engines = ['better-sqlite3', 'sql.js'];
for (const engine of engines) {
  await runSuite(engine);
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nAll shared-layer tests passed on both engines.');
