// Meals module API. The only file in the module that knows about tables.
// Everything it returns is JSON-serializable, and every computation it does is
// delegated to the pure modules beside it, so the interesting logic stays
// testable without a database.

import { generateShoppingList, shoppingListToText } from './shopping-list.js';
import { mealMacros, planMacroPanel } from './macros.js';
import { seedMeals } from './seed.js';
import { canonicalUnit, isCanonicalUnit, CANONICAL_UNITS } from './units.js';
import { humanQty } from './units.js';
import {
  SLOTS, ROLES, REQUIRED_ROLES, ITEMS_PER_MEAL,
  DEFAULT_MEALS_PER_DAY, META_MEALS_PER_DAY, MACRO_LABELS, MACRO_UNITS, MACRO_KEYS,
  UNMAPPED_SECTION_NAME, UNMAPPED_SORT_ORDER,
} from './constants.js';

// How a quantity reads on a shelf: "2 × 500 g" when it is sold in packs, the
// bare amount when it is not.
function shopQtyText(line) {
  return line.buyPacks > 0 && line.packSize
    ? `${line.buyPacks} × ${humanQty(line.packSize, line.packUnit)}`
    : humanQty(line.buyQty, line.buyUnit);
}

function groupShopLines(lines) {
  const out = [];
  for (const line of lines) {
    let group = out[out.length - 1];
    if (!group || group.sectionName !== line.sectionName) {
      group = { sectionName: line.sectionName, lines: [] };
      out.push(group);
    }
    group.lines.push(line);
  }
  return out;
}

// WhatsApp export from the frozen list (N3). Checked lines are struck through
// with a tilde, which is what WhatsApp renders as strikethrough.
function shopListToText(lines, weekOf) {
  const out = [`Shopping list — week of ${weekOf}`, ''];
  let section = null;
  for (const line of lines) {
    if (line.sectionName !== section) {
      section = line.sectionName;
      out.push(`*${section}*`);
    }
    const body = `${line.name} — ${shopQtyText(line)}`;
    out.push(line.checked ? `- ~${body}~` : `- ${body}`);
    if (line.note) out.push(`    (${line.note})`);
  }
  return out.join('\n');
}

// Columns of `items` the module reads. Selected explicitly so a change to
// Restock's table cannot silently alter what nutrition is computed from.
const INGREDIENT_COLUMNS = `
  i.id, i.canonical_name, i.category, i.default_unit, i.stock,
  i.kcal_100g, i.protein_100g, i.carb_100g, i.fat_100g, i.fibre_100g,
  i.density_g_per_ml, i.grams_per_piece, i.nutrition_source`;

export function createMealsApi(db, { now, getMeta, setMeta }) {
  function mealsPerDay() {
    const raw = getMeta(META_MEALS_PER_DAY);
    const n = raw == null ? NaN : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_MEALS_PER_DAY;
  }

  function ingredientRows() {
    return db.prepare(`SELECT ${INGREDIENT_COLUMNS} FROM items i ORDER BY i.canonical_name`).all();
  }

  // mi.id is aliased because INGREDIENT_COLUMNS selects i.id: with `mi.*` both
  // land on `id` and the ingredient's wins, so every row would carry the wrong
  // identity and edits would address the wrong item. r.id stays the INGREDIENT
  // id, which is what the macro code reads.
  function mealItemRows(mealId) {
    return db.prepare(
      `SELECT mi.id AS meal_item_id, mi.meal_id, mi.ingredient_id, mi.qty, mi.unit, mi.role,
              ${INGREDIENT_COLUMNS}
       FROM mp_meal_item mi JOIN items i ON i.id = mi.ingredient_id
       WHERE mi.meal_id = ? ORDER BY mi.id`
    ).all(mealId);
  }

  // A meal plus its items, its computed macros at base servings, and the
  // structural checks the spec puts on every meal (F2).
  function mealDetail(mealId) {
    const meal = db.prepare('SELECT * FROM mp_meal WHERE id = ?').get(mealId);
    if (!meal) return null;
    const rows = mealItemRows(mealId);
    const items = rows.map((r) => ({
      id: r.meal_item_id,
      ingredientId: r.ingredient_id,
      name: r.canonical_name,
      qty: r.qty,
      unit: r.unit,
      role: r.role,
    }));
    const { total, unknowns } = mealMacros(
      rows.map((r) => ({ ingredient: r, qty: r.qty, unit: r.unit }))
    );
    const roles = new Set(rows.map((r) => r.role));
    const missingRoles = REQUIRED_ROLES.filter((role) => !roles.has(role));
    return {
      ...meal,
      items,
      macros: total,
      perServing: meal.base_servings > 0
        ? Object.fromEntries(MACRO_KEYS.map((k) => [k, total[k] / meal.base_servings]))
        : null,
      unknowns,
      missingRoles,
      itemCountOk: items.length >= ITEMS_PER_MEAL[0] && items.length <= ITEMS_PER_MEAL[1],
    };
  }

  function assertUnit(unit) {
    if (!isCanonicalUnit(unit)) {
      throw new Error(`"${unit}" is not a unit this module can convert. Use one of: ${CANONICAL_UNITS.join(', ')}.`);
    }
    return canonicalUnit(unit);
  }

  function planSlotRows(planId) {
    return db.prepare(
      `SELECT ps.*, m.name AS meal_name, m.base_servings, m.cuisine_tag
       FROM mp_plan_slot ps JOIN mp_meal m ON m.id = ps.meal_id
       WHERE ps.plan_id = ? ORDER BY ps.id`
    ).all(planId);
  }

  // Shared by the macro panel and the shopping list: the plan's slots with
  // their meal items resolved.
  function loadPlanSlots(planId) {
    return planSlotRows(planId).map((ps) => {
      const rows = mealItemRows(ps.meal_id);
      const { total, unknowns } = mealMacros(
        rows.map((r) => ({ ingredient: r, qty: r.qty, unit: r.unit }))
      );
      return {
        id: ps.id,
        mealId: ps.meal_id,
        mealName: ps.meal_name,
        slot: ps.slot,
        servings: ps.servings,
        baseServings: ps.base_servings,
        cuisineTag: ps.cuisine_tag,
        macros: total,
        unknowns,
        items: rows.map((r) => ({
          ingredientId: r.ingredient_id,
          qty: r.qty,
          unit: r.unit,
          role: r.role,
        })),
      };
    });
  }

  function buildList(planId) {
    const slots = loadPlanSlots(planId);
    return generateShoppingList({
      slots,
      ingredients: ingredientRows(),
      // Restock has no pantry table: on-hand quantity is items.stock, measured
      // in the item's own default_unit.
      pantry: db.prepare(
        'SELECT id AS ingredientId, stock AS qty, default_unit AS unit FROM items WHERE stock IS NOT NULL AND stock != 0'
      ).all(),
      products: db.prepare('SELECT * FROM mp_store_product').all(),
      sections: db.prepare('SELECT * FROM mp_store_section ORDER BY sort_order, name').all(),
    });
  }

  function macroPanel(planId) {
    return planMacroPanel({
      slots: loadPlanSlots(planId),
      people: db.prepare('SELECT * FROM mp_person ORDER BY id').all(),
      mealsPerDay: mealsPerDay(),
    });
  }

  const mealsApi = {
    // ---------- library ----------
    mealsLibrary({ includeArchived = false } = {}) {
      const meals = db.prepare(
        `SELECT * FROM mp_meal ${includeArchived ? '' : 'WHERE archived = 0'}
         ORDER BY slot, name`
      ).all();
      return {
        meals: meals.map((m) => mealDetail(m.id)),
        slots: SLOTS,
        roles: ROLES,
        requiredRoles: REQUIRED_ROLES,
        itemsPerMeal: ITEMS_PER_MEAL,
        units: CANONICAL_UNITS,
        ingredients: ingredientRows().map((i) => ({
          id: i.id,
          name: i.canonical_name,
          category: i.category,
          defaultUnit: i.default_unit,
          hasNutrition: MACRO_KEYS.every((k) => {
            const col = { kcal: 'kcal_100g', protein: 'protein_100g', carb: 'carb_100g', fat: 'fat_100g', fibre: 'fibre_100g' }[k];
            return i[col] !== null && i[col] !== undefined;
          }),
        })),
      };
    },

    getMeal({ mealId }) {
      const meal = mealDetail(mealId);
      if (!meal) throw new Error('Meal not found');
      return meal;
    },

    createMeal({ name, slot, baseServings = 4, cuisineTag = null, flavourBaseId = null, source = 'manual' }) {
      const trimmed = String(name || '').trim();
      if (!trimmed) throw new Error('A meal needs a name');
      if (!SLOTS.includes(slot)) throw new Error(`Slot must be one of: ${SLOTS.join(', ')}`);
      const servings = Number(baseServings);
      if (!Number.isFinite(servings) || servings <= 0) throw new Error('Base servings must be a positive number');
      const res = db.prepare(
        `INSERT INTO mp_meal (name, slot, base_servings, flavour_base_id, cuisine_tag, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(trimmed, slot, servings, flavourBaseId, cuisineTag, source, now());
      return mealDetail(res.lastInsertRowid);
    },

    updateMeal({ mealId, name, slot, baseServings, cuisineTag, flavourBaseId }) {
      const meal = db.prepare('SELECT * FROM mp_meal WHERE id = ?').get(mealId);
      if (!meal) throw new Error('Meal not found');
      if (slot !== undefined && !SLOTS.includes(slot)) {
        throw new Error(`Slot must be one of: ${SLOTS.join(', ')}`);
      }
      db.prepare(
        `UPDATE mp_meal SET name = ?, slot = ?, base_servings = ?, cuisine_tag = ?, flavour_base_id = ?
         WHERE id = ?`
      ).run(
        name !== undefined ? String(name).trim() || meal.name : meal.name,
        slot !== undefined ? slot : meal.slot,
        baseServings !== undefined ? Number(baseServings) : meal.base_servings,
        cuisineTag !== undefined ? cuisineTag : meal.cuisine_tag,
        flavourBaseId !== undefined ? flavourBaseId : meal.flavour_base_id,
        mealId
      );
      return mealDetail(mealId);
    },

    // Archive rather than delete: a meal referenced by an old plan has to stay
    // resolvable, or last month's list stops explaining itself.
    setMealArchived({ mealId, archived = true }) {
      db.prepare('UPDATE mp_meal SET archived = ? WHERE id = ?').run(archived ? 1 : 0, mealId);
      return mealDetail(mealId);
    },

    addMealItem({ mealId, ingredientId, qty, unit, role = 'other' }) {
      if (!db.prepare('SELECT 1 FROM mp_meal WHERE id = ?').get(mealId)) throw new Error('Meal not found');
      if (!db.prepare('SELECT 1 FROM items WHERE id = ?').get(ingredientId)) throw new Error('Ingredient not found');
      const q = Number(qty);
      if (!Number.isFinite(q) || q <= 0) throw new Error('Quantity must be a positive number');
      if (!ROLES.includes(role)) throw new Error(`Role must be one of: ${ROLES.join(', ')}`);
      db.prepare(
        'INSERT INTO mp_meal_item (meal_id, ingredient_id, qty, unit, role) VALUES (?, ?, ?, ?, ?)'
      ).run(mealId, ingredientId, q, assertUnit(unit), role);
      return mealDetail(mealId);
    },

    updateMealItem({ itemId, qty, unit, role }) {
      const row = db.prepare('SELECT * FROM mp_meal_item WHERE id = ?').get(itemId);
      if (!row) throw new Error('Meal item not found');
      if (role !== undefined && !ROLES.includes(role)) throw new Error(`Role must be one of: ${ROLES.join(', ')}`);
      db.prepare('UPDATE mp_meal_item SET qty = ?, unit = ?, role = ? WHERE id = ?').run(
        qty !== undefined ? Number(qty) : row.qty,
        unit !== undefined ? assertUnit(unit) : row.unit,
        role !== undefined ? role : row.role,
        itemId
      );
      return mealDetail(row.meal_id);
    },

    removeMealItem({ itemId }) {
      const row = db.prepare('SELECT * FROM mp_meal_item WHERE id = ?').get(itemId);
      if (!row) throw new Error('Meal item not found');
      db.prepare('DELETE FROM mp_meal_item WHERE id = ?').run(itemId);
      return mealDetail(row.meal_id);
    },

    // ---------- profiles ----------
    profiles() {
      const people = db.prepare('SELECT * FROM mp_person ORDER BY id').all();
      const rules = db.prepare(
        `SELECT r.*, i.canonical_name AS ingredient_name
         FROM mp_rule r LEFT JOIN items i ON i.id = r.ingredient_id
         ORDER BY r.id`
      ).all();
      return {
        people: people.map((p) => ({ ...p, rules: rules.filter((r) => r.person_id === p.id) })),
        householdRules: rules.filter((r) => r.person_id === null),
        mealsPerDay: mealsPerDay(),
        macroLabels: MACRO_LABELS,
        macroUnits: MACRO_UNITS,
      };
    },

    createPerson({ name, kcalTarget = null, proteinG = null, carbG = null, fatG = null, fibreG = null }) {
      const trimmed = String(name || '').trim();
      if (!trimmed) throw new Error('A person needs a name');
      const res = db.prepare(
        `INSERT INTO mp_person (name, kcal_target, protein_g, carb_g, fat_g, fibre_g)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(trimmed, kcalTarget, proteinG, carbG, fatG, fibreG);
      return db.prepare('SELECT * FROM mp_person WHERE id = ?').get(res.lastInsertRowid);
    },

    updatePerson({ personId, name, kcalTarget, proteinG, carbG, fatG, fibreG }) {
      const person = db.prepare('SELECT * FROM mp_person WHERE id = ?').get(personId);
      if (!person) throw new Error('Person not found');
      const pick = (v, fallback) => (v === undefined ? fallback : (v === null || v === '' ? null : Number(v)));
      db.prepare(
        `UPDATE mp_person SET name = ?, kcal_target = ?, protein_g = ?, carb_g = ?, fat_g = ?, fibre_g = ?
         WHERE id = ?`
      ).run(
        name !== undefined ? String(name).trim() || person.name : person.name,
        pick(kcalTarget, person.kcal_target), pick(proteinG, person.protein_g),
        pick(carbG, person.carb_g), pick(fatG, person.fat_g), pick(fibreG, person.fibre_g),
        personId
      );
      return db.prepare('SELECT * FROM mp_person WHERE id = ?').get(personId);
    },

    deletePerson({ personId }) {
      db.prepare('DELETE FROM mp_person WHERE id = ?').run(personId);
      return { ok: true };
    },

    setMealsPerDay({ mealsPerDay: value }) {
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0) throw new Error('Meals per day must be a positive number');
      setMeta(META_MEALS_PER_DAY, String(n));
      return { mealsPerDay: n };
    },

    addRule({ personId = null, ingredientId = null, tag = null, mode, note = null }) {
      if (!['exclude', 'avoid', 'prefer'].includes(mode)) {
        throw new Error('Mode must be exclude, avoid or prefer');
      }
      if (!ingredientId && !tag) throw new Error('A rule needs an ingredient or a tag');
      if (ingredientId && tag) throw new Error('A rule takes an ingredient or a tag, not both');
      const res = db.prepare(
        'INSERT INTO mp_rule (person_id, ingredient_id, tag, mode, note) VALUES (?, ?, ?, ?, ?)'
      ).run(personId, ingredientId, tag ? String(tag).trim() : null, mode, note);
      return db.prepare('SELECT * FROM mp_rule WHERE id = ?').get(res.lastInsertRowid);
    },

    removeRule({ ruleId }) {
      db.prepare('DELETE FROM mp_rule WHERE id = ?').run(ruleId);
      return { ok: true };
    },

    // ---------- plan ----------
    plans() {
      return db.prepare('SELECT * FROM mp_plan ORDER BY week_of DESC, id DESC').all();
    },

    createPlan({ weekOf, notes = null }) {
      const week = String(weekOf || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) throw new Error('Week must be a date like 2026-08-03');
      const res = db.prepare(
        'INSERT INTO mp_plan (week_of, status, notes, created_at) VALUES (?, ?, ?, ?)'
      ).run(week, 'draft', notes, now());
      return db.prepare('SELECT * FROM mp_plan WHERE id = ?').get(res.lastInsertRowid);
    },

    deletePlan({ planId }) {
      db.prepare('DELETE FROM mp_plan WHERE id = ?').run(planId);
      return { ok: true };
    },

    // Everything the plan screen needs in one call: slots, the macro panel and
    // the shopping list, all computed from the ingredient table (AD1).
    planScreen({ planId }) {
      const plan = planId
        ? db.prepare('SELECT * FROM mp_plan WHERE id = ?').get(planId)
        : db.prepare('SELECT * FROM mp_plan ORDER BY week_of DESC, id DESC LIMIT 1').get();
      if (!plan) {
        return { plan: null, plans: db.prepare('SELECT * FROM mp_plan ORDER BY week_of DESC').all() };
      }
      const list = buildList(plan.id);
      return {
        plan,
        plans: db.prepare('SELECT * FROM mp_plan ORDER BY week_of DESC, id DESC').all(),
        slots: loadPlanSlots(plan.id),
        macros: macroPanel(plan.id),
        list,
        listText: shoppingListToText({ lines: list.lines, weekOf: plan.week_of }),
        library: db.prepare('SELECT * FROM mp_meal WHERE archived = 0 ORDER BY slot, name').all(),
        slotNames: SLOTS,
        macroLabels: MACRO_LABELS,
        macroUnits: MACRO_UNITS,
      };
    },

    addPlanSlot({ planId, mealId, servings = null }) {
      const plan = db.prepare('SELECT * FROM mp_plan WHERE id = ?').get(planId);
      if (!plan) throw new Error('Plan not found');
      const meal = db.prepare('SELECT * FROM mp_meal WHERE id = ?').get(mealId);
      if (!meal) throw new Error('Meal not found');
      const n = servings === null ? meal.base_servings : Number(servings);
      if (!Number.isFinite(n) || n <= 0) throw new Error('Servings must be a positive number');
      db.prepare(
        'INSERT INTO mp_plan_slot (plan_id, meal_id, slot, servings) VALUES (?, ?, ?, ?)'
      ).run(planId, mealId, meal.slot, n);
      return { ok: true };
    },

    updatePlanSlot({ planSlotId, servings }) {
      const row = db.prepare('SELECT * FROM mp_plan_slot WHERE id = ?').get(planSlotId);
      if (!row) throw new Error('Plan slot not found');
      const n = Number(servings);
      if (!Number.isFinite(n) || n <= 0) throw new Error('Servings must be a positive number');
      db.prepare('UPDATE mp_plan_slot SET servings = ? WHERE id = ?').run(n, planSlotId);
      return { ok: true };
    },

    removePlanSlot({ planSlotId }) {
      db.prepare('DELETE FROM mp_plan_slot WHERE id = ?').run(planSlotId);
      return { ok: true };
    },

    // Recomputes and stores the list. Reading the plan screen computes it on
    // the fly; this is what freezes it for shopping, copying in the pack size
    // and section order so nothing shifts once someone is in the aisle.
    //
    // Check-off state is preserved across a recompute, keyed by ingredient: a
    // plan edited mid-trip must not silently un-check the basket.
    saveShoppingList({ planId }) {
      const { lines } = buildList(planId);
      const run = db.transaction(() => {
        const previous = new Map(
          db.prepare(
            `SELECT ingredient_id, checked, checked_at, checked_by, substituted_note
             FROM mp_list_item WHERE plan_id = ?`
          ).all(planId).map((r) => [r.ingredient_id, r])
        );
        // Sources are deleted explicitly rather than left to ON DELETE
        // CASCADE: this runs on every recompute, and if foreign_keys is ever
        // off the orphans would accumulate silently on every save.
        db.prepare(
          `DELETE FROM mp_list_item_source
           WHERE list_item_id IN (SELECT id FROM mp_list_item WHERE plan_id = ?)`
        ).run(planId);
        db.prepare('DELETE FROM mp_list_item WHERE plan_id = ?').run(planId);
        for (const line of lines) {
          const prev = previous.get(line.ingredientId);
          const res = db.prepare(
            `INSERT INTO mp_list_item
               (plan_id, ingredient_id, section_id, needed_qty, needed_unit,
                pantry_qty, buy_packs, buy_qty, checked, substituted_note,
                pack_size, pack_unit, section_name, section_sort, checked_at, checked_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(planId, line.ingredientId, line.sectionId, line.neededQty, line.neededUnit,
                line.pantryQty, line.buyPacks, line.buyQty,
                prev ? prev.checked : 0, prev ? prev.substituted_note : null,
                line.packSize, line.packUnit, line.sectionName, line.sortOrder,
                prev ? prev.checked_at : null, prev ? prev.checked_by : null);
          for (const src of line.sources) {
            db.prepare(
              'INSERT INTO mp_list_item_source (list_item_id, meal_id, qty_contributed, unit) VALUES (?, ?, ?, ?)'
            ).run(res.lastInsertRowid, src.mealId, src.qty, src.unit);
          }
        }
      });
      run();
      return { saved: lines.length };
    },

    // ---------- shop mode ----------
    // Freezes the list and moves the plan into shopping. Called again on a
    // plan already shopping, it recomputes without losing check-off state.
    startShopping({ planId }) {
      const plan = db.prepare('SELECT * FROM mp_plan WHERE id = ?').get(planId);
      if (!plan) throw new Error('Plan not found');
      mealsApi.saveShoppingList({ planId });
      db.prepare(`UPDATE mp_plan SET status = 'shopping' WHERE id = ?`).run(planId);
      return mealsApi.shopScreen({ planId });
    },

    // The in-store view. Reads only the frozen mp_list_item rows — no
    // recomputation, no dependency on the meal or product tables — so what is
    // on screen cannot change under someone mid-aisle.
    shopScreen({ planId }) {
      const plan = db.prepare('SELECT * FROM mp_plan WHERE id = ?').get(planId);
      if (!plan) throw new Error('Plan not found');
      const rows = db.prepare(
        `SELECT li.*, i.canonical_name AS name
         FROM mp_list_item li JOIN items i ON i.id = li.ingredient_id
         WHERE li.plan_id = ?
         ORDER BY COALESCE(li.section_sort, ${UNMAPPED_SORT_ORDER}), li.section_name, i.canonical_name`
      ).all(planId);

      const sources = db.prepare(
        `SELECT s.list_item_id, s.qty_contributed, s.unit, m.name AS meal_name, m.id AS meal_id
         FROM mp_list_item_source s JOIN mp_meal m ON m.id = s.meal_id
         WHERE s.list_item_id IN (SELECT id FROM mp_list_item WHERE plan_id = ?)
         ORDER BY s.id`
      ).all(planId);

      const lines = rows
        // A line the pantry already covers is not shopping. It stays in the
        // database for the record but never reaches the aisle view.
        .filter((r) => r.buy_qty > 0 || r.buy_packs > 0)
        .map((r) => ({
          id: r.id,
          name: r.name,
          sectionName: r.section_name || UNMAPPED_SECTION_NAME,
          buyPacks: r.buy_packs,
          buyQty: r.buy_qty,
          buyUnit: r.needed_unit,
          packSize: r.pack_size,
          packUnit: r.pack_unit,
          checked: !!r.checked,
          checkedAt: r.checked_at,
          checkedBy: r.checked_by,
          note: r.substituted_note,
          sources: sources.filter((s) => s.list_item_id === r.id).map((s) => ({
            mealId: s.meal_id, mealName: s.meal_name, qty: s.qty_contributed, unit: s.unit,
          })),
        }));

      // Last write wins, so the list has to say whose it was — otherwise the
      // losing write is invisible and the two phones quietly disagree.
      const touched = rows
        .filter((r) => r.checked_at)
        .sort((a, b) => String(b.checked_at).localeCompare(String(a.checked_at)))[0];

      return {
        plan,
        lines,
        sections: groupShopLines(lines),
        remaining: lines.filter((l) => !l.checked).length,
        total: lines.length,
        lastTouchedAt: touched ? touched.checked_at : null,
        lastTouchedBy: touched ? touched.checked_by : null,
        deviceName: getMeta('device_name'),
        text: shopListToText(lines, plan.week_of),
      };
    },

    checkListItem({ listItemId, checked = true }) {
      const row = db.prepare('SELECT * FROM mp_list_item WHERE id = ?').get(listItemId);
      if (!row) throw new Error('List item not found');
      db.prepare(
        'UPDATE mp_list_item SET checked = ?, checked_at = ?, checked_by = ? WHERE id = ?'
      ).run(checked ? 1 : 0, now(), getMeta('device_name'), listItemId);
      return mealsApi.shopScreen({ planId: row.plan_id });
    },

    setSubstitutionNote({ listItemId, note }) {
      const row = db.prepare('SELECT * FROM mp_list_item WHERE id = ?').get(listItemId);
      if (!row) throw new Error('List item not found');
      const text = note === null || note === undefined ? null : String(note).trim() || null;
      db.prepare('UPDATE mp_list_item SET substituted_note = ? WHERE id = ?').run(text, listItemId);
      return mealsApi.shopScreen({ planId: row.plan_id });
    },

    finishShopping({ planId }) {
      const plan = db.prepare('SELECT * FROM mp_plan WHERE id = ?').get(planId);
      if (!plan) throw new Error('Plan not found');
      db.prepare(`UPDATE mp_plan SET status = 'active' WHERE id = ?`).run(planId);
      return db.prepare('SELECT * FROM mp_plan WHERE id = ?').get(planId);
    },

    // ---------- seed ----------
    // Same loader the CLI script uses, exposed so the standalone PWA — whose
    // database lives in the browser — can import the same two files.
    importSeedCsv({ sectionsCsv = null, ingredientsCsv = null }) {
      if (!sectionsCsv && !ingredientsCsv) throw new Error('Nothing to import');
      return seedMeals(db, { sectionsCsv, ingredientsCsv, now: now() });
    },
  };

  return mealsApi;
}
