// Loads the hand-edited seed CSVs into the database. Idempotent: rows are
// matched by normalised name, so running it again after editing a file updates
// what is there instead of duplicating it. That matters because these files
// get edited repeatedly — you walk the shop, discover the aisle order is
// wrong, fix three numbers and re-run.
//
// Takes already-parsed rows rather than file paths, so the same code runs in
// the browser build and under test with no filesystem.

import { normalize } from '../normalize.js';
import { parseCsv, optionalNumber, optionalText, requiredText } from './csv.js';
import { canonicalUnit, isCanonicalUnit } from './units.js';

function findStoreByName(db, name) {
  const norm = normalize(name);
  const direct = db.prepare('SELECT * FROM stores').all().find((s) => normalize(s.name) === norm);
  if (direct) return direct;
  return db.prepare(
    `SELECT s.* FROM store_aliases a JOIN stores s ON s.id = a.store_id
     WHERE a.normalized_alias = ?`
  ).get(norm) || null;
}

function findOrCreateStore(db, name) {
  const existing = findStoreByName(db, name);
  if (existing) return existing;
  const res = db.prepare('INSERT INTO stores (name) VALUES (?)').run(name.trim());
  return db.prepare('SELECT * FROM stores WHERE id = ?').get(res.lastInsertRowid);
}

function findSection(db, storeId, name) {
  const norm = normalize(name);
  return db.prepare('SELECT * FROM mp_store_section WHERE store_id = ?').all(storeId)
    .find((s) => normalize(s.name) === norm) || null;
}

function findItemByName(db, name) {
  const norm = normalize(name);
  const direct = db.prepare('SELECT * FROM items WHERE normalized_name = ?').get(norm);
  if (direct) return direct;
  return db.prepare(
    `SELECT i.* FROM item_aliases a JOIN items i ON i.id = a.item_id
     WHERE a.normalized_alias = ?`
  ).get(norm) || null;
}

export function seedSections(db, rows) {
  const result = { created: 0, updated: 0, stores: new Set() };
  const run = db.transaction(() => {
    for (const row of rows) {
      const storeName = requiredText(row, 'store');
      const sectionName = requiredText(row, 'section');
      const sortOrder = optionalNumber(row, 'sort_order');
      if (sortOrder === null) {
        throw new Error(`sections.csv line ${row.__line}: sort_order is required`);
      }
      const store = findOrCreateStore(db, storeName);
      result.stores.add(store.name);
      const existing = findSection(db, store.id, sectionName);
      if (existing) {
        db.prepare('UPDATE mp_store_section SET name = ?, sort_order = ? WHERE id = ?')
          .run(sectionName, sortOrder, existing.id);
        result.updated += 1;
      } else {
        db.prepare('INSERT INTO mp_store_section (store_id, name, sort_order) VALUES (?, ?, ?)')
          .run(store.id, sectionName, sortOrder);
        result.created += 1;
      }
    }
  });
  run();
  return { ...result, stores: [...result.stores] };
}

const NUTRITION_FIELDS = [
  'kcal_100g', 'protein_100g', 'carb_100g', 'fat_100g', 'fibre_100g',
  'density_g_per_ml', 'grams_per_piece',
];

export function seedIngredients(db, rows, nowIso = new Date().toISOString()) {
  const result = { created: 0, updated: 0, products: 0, warnings: [] };
  const run = db.transaction(() => {
    for (const row of rows) {
      const name = requiredText(row, 'name');
      const category = optionalText(row, 'category') || 'Other';
      const defaultUnit = optionalText(row, 'default_unit');
      if (defaultUnit && !isCanonicalUnit(defaultUnit)) {
        result.warnings.push(
          `ingredients.csv line ${row.__line}: "${defaultUnit}" is not a unit this module can convert`
        );
      }

      let item = findItemByName(db, name);
      if (!item) {
        const res = db.prepare(
          `INSERT INTO items (canonical_name, normalized_name, category, default_unit,
                              created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(name, normalize(name), category, defaultUnit, nowIso, nowIso);
        item = db.prepare('SELECT * FROM items WHERE id = ?').get(res.lastInsertRowid);
        result.created += 1;
      } else {
        // The CSV owns nutrition, but must not stomp a category the user has
        // since corrected in the app unless it actually says something.
        db.prepare('UPDATE items SET category = ?, default_unit = ?, updated_at = ? WHERE id = ?')
          .run(category, defaultUnit ?? item.default_unit, nowIso, item.id);
        result.updated += 1;
      }

      const values = NUTRITION_FIELDS.map((f) => optionalNumber(row, f));
      db.prepare(
        `UPDATE items SET ${NUTRITION_FIELDS.map((f) => `${f} = ?`).join(', ')},
                          nutrition_source = ?, updated_at = ?
         WHERE id = ?`
      ).run(...values, optionalText(row, 'nutrition_source'), nowIso, item.id);

      // ---- optional pack mapping ----
      const storeName = optionalText(row, 'store');
      const sectionName = optionalText(row, 'section');
      const packSize = optionalNumber(row, 'pack_size');
      const packUnit = optionalText(row, 'pack_unit');
      if (!storeName && !packSize) continue;
      if (!storeName || !packSize || !packUnit) {
        result.warnings.push(
          `ingredients.csv line ${row.__line}: ${name} needs store, pack_size and pack_unit together to be mapped — left unmapped`
        );
        continue;
      }
      if (!canonicalUnit(packUnit)) {
        result.warnings.push(
          `ingredients.csv line ${row.__line}: pack_unit "${packUnit}" is not a convertible unit — ${name} left unmapped`
        );
        continue;
      }
      const store = findOrCreateStore(db, storeName);
      let sectionId = null;
      if (sectionName) {
        const section = findSection(db, store.id, sectionName);
        if (!section) {
          result.warnings.push(
            `ingredients.csv line ${row.__line}: section "${sectionName}" is not in sections.csv for ${store.name} — ${name} will sort as unmapped`
          );
        } else {
          sectionId = section.id;
        }
      }
      const existing = db.prepare(
        'SELECT * FROM mp_store_product WHERE store_id = ? AND ingredient_id = ?'
      ).get(store.id, item.id);
      if (existing) {
        db.prepare(
          `UPDATE mp_store_product
             SET section_id = ?, sku = ?, pack_size = ?, pack_unit = ?, price_cents = ?
           WHERE id = ?`
        ).run(sectionId, optionalText(row, 'sku'), packSize, canonicalUnit(packUnit),
              optionalNumber(row, 'price_cents'), existing.id);
      } else {
        db.prepare(
          `INSERT INTO mp_store_product
             (ingredient_id, store_id, section_id, sku, pack_size, pack_unit, price_cents)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(item.id, store.id, sectionId, optionalText(row, 'sku'), packSize,
              canonicalUnit(packUnit), optionalNumber(row, 'price_cents'));
      }
      result.products += 1;
    }
  });
  run();
  return result;
}

// Sections must load before ingredients: an ingredient's section is resolved
// by name against what sections.csv just created.
export function seedMeals(db, { sectionsCsv, ingredientsCsv, now } = {}) {
  const nowIso = now || new Date().toISOString();
  const sections = sectionsCsv ? seedSections(db, parseCsv(sectionsCsv).rows) : null;
  const ingredients = ingredientsCsv
    ? seedIngredients(db, parseCsv(ingredientsCsv).rows, nowIso)
    : null;
  return { sections, ingredients };
}
