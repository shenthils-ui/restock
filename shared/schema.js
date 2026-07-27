// SQL schema + migrations + seed data. ONE source of truth for both builds.
// The db handle is better-sqlite3 or the sql.js shim (shared/sqljs-adapter.js).

import { SCHEMA_VERSION, DEFAULT_CATEGORIES, DEFAULT_UNIT_WORDS } from './constants.js';
import { normalize } from './normalize.js';
import {
  MP_SCHEMA_SQL, MP_MIGRATION_UP, ITEM_NUTRITION_COLUMNS, LIST_ITEM_V3_COLUMNS,
} from './meals/schema-mp.js';

const RESTOCK_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  canonical_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'Other',
  default_unit TEXT,
  is_staple INTEGER NOT NULL DEFAULT 0,
  min_stock REAL,
  stock REAL,
  snoozed_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- Meals module (schema v2). Nutrition is per 100 g; density_g_per_ml and
  -- grams_per_piece convert volume and count to mass. Must stay last and in
  -- this order to match what ALTER TABLE produces on the migration path.
  kcal_100g REAL,
  protein_100g REAL,
  carb_100g REAL,
  fat_100g REAL,
  fibre_100g REAL,
  density_g_per_ml REAL,
  grams_per_piece REAL,
  nutrition_source TEXT
);

CREATE TABLE IF NOT EXISTS item_aliases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  normalized_alias TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS store_aliases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  normalized_alias TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS trips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  store_id INTEGER REFERENCES stores(id),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','finished'))
);

-- APPEND-ONLY purchase log. event_id = "<device_id>-<local_counter>".
CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  device_id TEXT NOT NULL,
  item_id INTEGER NOT NULL REFERENCES items(id),
  trip_id INTEGER REFERENCES trips(id),
  date TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  unit TEXT,
  price REAL,
  store_id INTEGER REFERENCES stores(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_purchases_item_date ON purchases(item_id, date);
CREATE INDEX IF NOT EXISTS idx_purchases_created ON purchases(created_at);

-- entry_id = "<device_id>-<local_counter>".
CREATE TABLE IF NOT EXISTS shopping_list_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id TEXT NOT NULL UNIQUE,
  item_id INTEGER REFERENCES items(id),
  free_text TEXT,
  qty REAL NOT NULL DEFAULT 1,
  unit TEXT,
  note TEXT,
  check_first INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual','parsed','cadence','stock','synced')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','checked','removed')),
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_list_status ON shopping_list_items(status);

CREATE TABLE IF NOT EXISTS sync_log (
  bundle_id TEXT PRIMARY KEY,
  from_device TEXT NOT NULL,
  from_name TEXT,
  received_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS peers (
  device_id TEXT PRIMARY KEY,
  name TEXT,
  last_exchange_at TEXT
);
`;

// Restock's tables plus the Meals module's. Split so it stays obvious which
// half is which, and so disabling the module is one line here.
export const SCHEMA_SQL = RESTOCK_SCHEMA_SQL + MP_SCHEMA_SQL;

export { ITEM_NUTRITION_COLUMNS };

export const SEED_STORES = [
  { name: 'Bio-Planet', aliases: ['Bioplanet'] },
  { name: 'Colruyt', aliases: [] },
  { name: 'Delhaize', aliases: [] },
  { name: 'Lidl', aliases: [] },
];

export const SEED_ITEMS = [
  ['Onion', 'Vegetables'], ['Broccoli', 'Vegetables'], ['Green beans', 'Vegetables'],
  ['Leek', 'Vegetables'], ['Carrot', 'Vegetables'], ['Spinach', 'Vegetables'],
  ['Zucchini', 'Vegetables'], ['Paprika', 'Vegetables'], ['Radish', 'Vegetables'],
  ['Parsley', 'Vegetables'], ['Avocado', 'Vegetables'], ['Tomato', 'Vegetables'],
  ['Potato', 'Vegetables'], ['Garlic', 'Vegetables'], ['Ginger', 'Vegetables'],
  ['Banana', 'Fruit'], ['Apple', 'Fruit'], ['Frozen blueberries', 'Frozen'],
  ['Eggs', 'Dairy & eggs'], ['Soy yogurt', 'Dairy & eggs'], ['Milk', 'Dairy & eggs'],
  ['Tofu', 'Protein'], ['Tempeh', 'Protein'],
  ['Quinoa', 'Grains & staples'], ['Rice', 'Grains & staples'],
  ['Flaxseed', 'Grains & staples'], ['Oats', 'Grains & staples'],
  ['Bread', 'Grains & staples'], ['Olive oil', 'Grains & staples'],
  ['Brazil nuts', 'Nuts & seeds'], ['Walnuts', 'Nuts & seeds'], ['Macadamia', 'Nuts & seeds'],
];

export const SEED_ALIASES = [
  ['leak', 'Leek'], ['raddish', 'Radish'],
];

// A small starter shopping list so the first screen is not empty.
export const SEED_LIST_ITEMS = ['Banana', 'Milk', 'Bread', 'Eggs'];

function randomDeviceId() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function initDb(db, nowIso = new Date().toISOString()) {
  const version = db.pragma('user_version', { simple: true }) || 0;
  if (version === 0) {
    const create = db.transaction(() => {
      db.exec(SCHEMA_SQL);
      seed(db, nowIso);
      db.pragma(`user_version = ${SCHEMA_VERSION}`);
    });
    create();
  } else if (version < SCHEMA_VERSION) {
    migrate(db, version);
  }
}

// Migration path for schema upgrades: one case per version bump, and each
// case MUST advance v or this loops forever. Whatever a case does has to leave
// the database identical to what SCHEMA_SQL builds from scratch at the same
// version — scripts/test-meals.mjs compares the two paths column by column.
// SQLite has no ADD COLUMN IF NOT EXISTS. A migration that creates its tables
// from the CURRENT schema will already have later columns, while a database
// upgrading from the version in between will not, so the check has to be made
// at runtime rather than assumed either way.
function addColumnIfMissing(db, table, name, type) {
  const existing = db.prepare(`PRAGMA table_info(${table})`).all();
  if (existing.some((c) => c.name === name)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}

export function migrate(db, fromVersion) {
  const run = db.transaction(() => {
    let v = fromVersion;
    while (v < SCHEMA_VERSION) {
      switch (v) {
        case 1:
          // 1 -> 2: Meals module. Adds nutrition columns to items and creates
          // the mp_ tables. Additive only; nothing existing is restructured.
          db.exec(MP_MIGRATION_UP);
          v = 2;
          break;
        case 2:
          // 2 -> 3: shop mode. Freezes pack size and section order onto the
          // saved list, and records who checked a line and when.
          for (const [name, type] of LIST_ITEM_V3_COLUMNS) {
            addColumnIfMissing(db, 'mp_list_item', name, type);
          }
          v = 3;
          break;
        default:
          throw new Error(`No migration path from schema version ${v}`);
      }
    }
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
      .run('schema_version', String(SCHEMA_VERSION));
    db.pragma(`user_version = ${SCHEMA_VERSION}`);
  });
  run();
}

export function seed(db, now) {
  const deviceId = randomDeviceId();
  const setMeta = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
  setMeta.run('schema_version', String(SCHEMA_VERSION));
  setMeta.run('device_id', deviceId);
  setMeta.run('local_counter', '0');
  setMeta.run('categories', JSON.stringify(DEFAULT_CATEGORIES));
  setMeta.run('unit_words', JSON.stringify(DEFAULT_UNIT_WORDS));
  setMeta.run('parse_ignore_list', JSON.stringify([]));

  const insertItem = db.prepare(
    `INSERT INTO items (canonical_name, normalized_name, category, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  );
  for (const [name, category] of SEED_ITEMS) {
    insertItem.run(name, normalize(name), category, now, now);
  }

  const insertAlias = db.prepare(
    'INSERT INTO item_aliases (item_id, alias, normalized_alias) VALUES (?, ?, ?)'
  );
  const findItem = db.prepare('SELECT id FROM items WHERE normalized_name = ?');
  for (const [alias, canonical] of SEED_ALIASES) {
    const item = findItem.get(normalize(canonical));
    if (item) insertAlias.run(item.id, alias, normalize(alias));
  }

  const insertStore = db.prepare('INSERT INTO stores (name) VALUES (?)');
  const insertStoreAlias = db.prepare(
    'INSERT INTO store_aliases (store_id, alias, normalized_alias) VALUES (?, ?, ?)'
  );
  for (const { name, aliases } of SEED_STORES) {
    const res = insertStore.run(name);
    for (const alias of aliases) {
      insertStoreAlias.run(res.lastInsertRowid, alias, normalize(alias));
    }
  }

  // Starter list entries (source=manual) so the first screen has content.
  const insertEntry = db.prepare(
    `INSERT INTO shopping_list_items
       (entry_id, item_id, qty, source, status, added_at, updated_at)
     VALUES (?, ?, 1, 'manual', 'open', ?, ?)`
  );
  let counter = 0;
  for (const name of SEED_LIST_ITEMS) {
    const item = findItem.get(normalize(name));
    if (item) {
      counter += 1;
      insertEntry.run(`${deviceId}-${counter}`, item.id, now, now);
    }
  }
  setMeta.run('local_counter', String(counter));
}
