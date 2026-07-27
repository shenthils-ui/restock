// Frozen copy of the schema at version 1, taken from commit 71b41a4. This is
// history and must never be edited: it is what a database created by the
// previous release actually looks like, and the migration test is only
// meaningful if it starts from the real thing.
export const V1_SCHEMA_SQL = `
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
  updated_at TEXT NOT NULL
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
