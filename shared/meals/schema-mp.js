// Meals module schema. Kept out of shared/schema.js so the module stays a
// module (AD6): Restock's own tables are untouched and nothing here is needed
// to run the rest of the app.
//
// Two consumers, and they must agree exactly:
//   - MP_SCHEMA_SQL, appended to Restock's SCHEMA_SQL for a fresh database
//   - MP_MIGRATION_UP, run by migrate() on a database already at version 1
// The only difference is the ALTER TABLE statements, which a fresh database
// gets from its CREATE TABLE instead. scripts/test-meals.mjs asserts that both
// paths land on an identical database.

// Nutrition and conversion columns added to the EXISTING items table. This is
// the one place the module touches a Restock table, and it is additive only.
// Nutrition is per 100 g. density_g_per_ml converts volume to mass,
// grams_per_piece converts count to mass; both nullable.
export const ITEM_NUTRITION_COLUMNS = [
  ['kcal_100g', 'REAL'],
  ['protein_100g', 'REAL'],
  ['carb_100g', 'REAL'],
  ['fat_100g', 'REAL'],
  ['fibre_100g', 'REAL'],
  ['density_g_per_ml', 'REAL'],
  ['grams_per_piece', 'REAL'],
  ['nutrition_source', 'TEXT'],
];

// Every mp_ table. No DEFAULT/NOT NULL trickery that ALTER TABLE could not
// reproduce, so the fresh path and the migration path cannot drift.
export const MP_TABLES_SQL = `
-- Walk order through one store. Changing the shop's layout is a data edit,
-- never a code edit (AD4).
CREATE TABLE IF NOT EXISTS mp_store_section (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (store_id, name)
);
CREATE INDEX IF NOT EXISTS idx_mp_section_order ON mp_store_section(store_id, sort_order);

-- Ingredient to purchasable pack. pack_size is what the shop actually sells,
-- and is the whole reason the list can round up (AD5).
CREATE TABLE IF NOT EXISTS mp_store_product (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ingredient_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  section_id INTEGER REFERENCES mp_store_section(id) ON DELETE SET NULL,
  sku TEXT,
  pack_size REAL NOT NULL,
  pack_unit TEXT NOT NULL,
  price_cents INTEGER,
  UNIQUE (store_id, ingredient_id)
);
CREATE INDEX IF NOT EXISTS idx_mp_product_ingredient ON mp_store_product(ingredient_id);

CREATE TABLE IF NOT EXISTS mp_person (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kcal_target REAL,
  protein_g REAL,
  carb_g REAL,
  fat_g REAL,
  fibre_g REAL
);

-- Either ingredient_id or tag is set, not both. mode is the hardness of it:
-- exclude never appears, avoid appears only with no alternative.
CREATE TABLE IF NOT EXISTS mp_rule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER REFERENCES mp_person(id) ON DELETE CASCADE,
  ingredient_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
  tag TEXT,
  mode TEXT NOT NULL CHECK (mode IN ('exclude','avoid','prefer')),
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_mp_rule_person ON mp_rule(person_id);

CREATE TABLE IF NOT EXISTS mp_meal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slot TEXT NOT NULL CHECK (slot IN ('breakfast','lunch','dinner')),
  base_servings REAL NOT NULL DEFAULT 4,
  flavour_base_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
  cuisine_tag TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('seed','generated','manual')),
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_planned_at TEXT,
  times_planned INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_mp_meal_slot ON mp_meal(slot, archived);

CREATE TABLE IF NOT EXISTS mp_meal_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meal_id INTEGER NOT NULL REFERENCES mp_meal(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  qty REAL NOT NULL,
  unit TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('veg','protein','grain','flavour','other'))
);
CREATE INDEX IF NOT EXISTS idx_mp_meal_item_meal ON mp_meal_item(meal_id);

-- week_of is a Monday date. There is deliberately no day-of-week column
-- anywhere: a plan is a pool of meals, cooked in any order (F9).
CREATE TABLE IF NOT EXISTS mp_plan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  week_of TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','shopping','active','closed')),
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mp_plan_slot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES mp_plan(id) ON DELETE CASCADE,
  meal_id INTEGER NOT NULL REFERENCES mp_meal(id) ON DELETE CASCADE,
  slot TEXT NOT NULL CHECK (slot IN ('breakfast','lunch','dinner')),
  servings REAL NOT NULL,
  computed_macros_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_mp_plan_slot_plan ON mp_plan_slot(plan_id);

-- A saved list is a FROZEN list. pack_size, pack_unit and section_sort are
-- copied in at save time rather than joined at read time, so re-importing the
-- seed CSVs mid-week cannot move quantities or reorder aisles while someone is
-- standing in the shop. checked_by/checked_at carry the last-write-wins
-- attribution: two phones have no live channel, so the only honest conflict
-- story is "most recent write, and here is whose it was".
CREATE TABLE IF NOT EXISTS mp_list_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES mp_plan(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  section_id INTEGER REFERENCES mp_store_section(id) ON DELETE SET NULL,
  needed_qty REAL NOT NULL,
  needed_unit TEXT NOT NULL,
  pantry_qty REAL NOT NULL DEFAULT 0,
  buy_packs REAL NOT NULL DEFAULT 0,
  buy_qty REAL NOT NULL DEFAULT 0,
  checked INTEGER NOT NULL DEFAULT 0,
  substituted_note TEXT,
  pack_size REAL,
  pack_unit TEXT,
  section_name TEXT,
  section_sort INTEGER,
  checked_at TEXT,
  checked_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_mp_list_item_plan ON mp_list_item(plan_id);

-- Which meals put this line on the list, and how much each contributed. This
-- is what makes a line adjustable in the shop (F6); do not collapse it into a
-- text field.
CREATE TABLE IF NOT EXISTS mp_list_item_source (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_item_id INTEGER NOT NULL REFERENCES mp_list_item(id) ON DELETE CASCADE,
  meal_id INTEGER NOT NULL REFERENCES mp_meal(id) ON DELETE CASCADE,
  qty_contributed REAL NOT NULL,
  unit TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mp_list_source_item ON mp_list_item_source(list_item_id);

-- Phase 4 writes this; the table exists now so there is one migration, not two.
CREATE TABLE IF NOT EXISTS mp_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_slot_id INTEGER NOT NULL REFERENCES mp_plan_slot(id) ON DELETE CASCADE,
  cooked INTEGER NOT NULL DEFAULT 0,
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  wasted INTEGER NOT NULL DEFAULT 0,
  note TEXT
);

-- Phase 5 writes this, same reasoning.
CREATE TABLE IF NOT EXISTS mp_promo (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  valid_from TEXT,
  valid_to TEXT,
  note TEXT,
  imported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mp_promo_ingredient ON mp_promo(ingredient_id);
`;

// Fresh-database path: columns arrive via the items CREATE TABLE, so only the
// mp_ tables are appended here.
export const MP_SCHEMA_SQL = MP_TABLES_SQL;

// Migration path: existing database at version 1 needs the ALTERs as well.
export const MP_MIGRATION_UP = `
${ITEM_NUTRITION_COLUMNS.map(([name, type]) => `ALTER TABLE items ADD COLUMN ${name} ${type};`).join('\n')}
${MP_TABLES_SQL}`;

// Added to mp_list_item in schema v3 (shop mode). MP_TABLES_SQL above already
// declares them, so a database arriving from v1 gets them from the CREATE
// TABLE and a database already at v2 needs the ALTERs — addColumnIfMissing in
// schema.js tells the two apart instead of freezing a copy of the v2 DDL here.
export const LIST_ITEM_V3_COLUMNS = [
  ['pack_size', 'REAL'],
  ['pack_unit', 'TEXT'],
  ['section_name', 'TEXT'],
  ['section_sort', 'INTEGER'],
  ['checked_at', 'TEXT'],
  ['checked_by', 'TEXT'],
];

// There is no down-migration runner in this codebase — migrate() only walks
// user_version forward. This is the reversal, kept beside the thing it
// reverses so it cannot rot, and applied by hand if a rollback is ever needed.
// SQLite cannot DROP COLUMN before 3.35, and better-sqlite3 and sql.js do not
// necessarily ship the same version, so the nutrition columns are left in
// place: they are nullable and nothing outside this module reads them.
export const MP_MIGRATION_DOWN = `
DROP TABLE IF EXISTS mp_promo;
DROP TABLE IF EXISTS mp_feedback;
DROP TABLE IF EXISTS mp_list_item_source;
DROP TABLE IF EXISTS mp_list_item;
DROP TABLE IF EXISTS mp_plan_slot;
DROP TABLE IF EXISTS mp_plan;
DROP TABLE IF EXISTS mp_meal_item;
DROP TABLE IF EXISTS mp_meal;
DROP TABLE IF EXISTS mp_rule;
DROP TABLE IF EXISTS mp_person;
DROP TABLE IF EXISTS mp_store_product;
DROP TABLE IF EXISTS mp_store_section;
`;

// Tables to clear on resetAll, in an order that respects foreign keys.
export const MP_TABLES_IN_FK_ORDER = [
  'mp_promo', 'mp_feedback', 'mp_list_item_source', 'mp_list_item',
  'mp_plan_slot', 'mp_plan', 'mp_meal_item', 'mp_meal', 'mp_rule',
  'mp_person', 'mp_store_product', 'mp_store_section',
];
