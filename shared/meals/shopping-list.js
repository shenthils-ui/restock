// Shopping list generation. A pure function with no UI and no db dependency:
// plain data in, plain data out, so it can be tested exhaustively against
// hand arithmetic. shared/meals/api.js is the only thing that knows about
// tables, and all it does is load rows and hand them here.
//
// The pipeline, in the order the spec sets out:
//   aggregate required quantity per ingredient across all slots
//   subtract pantry stock
//   round up to whole packs using the store product's pack size
//   sort by section walk order
//   record every contributing meal and how much it contributed
//
// Two failure modes are handled by degrading rather than throwing, because a
// list that is 95% right on shopping day beats an exception:
//   - an ingredient with no store product goes to an "Unmapped" group at the
//     end, in the quantity the meals need, with no pack rounding
//   - a quantity that cannot be converted is dropped from the total and
//     reported on the line, never silently counted as zero

import { canonicalUnit, convert, conversionProblem, humanQty } from './units.js';
import {
  PACK_EPSILON, UNMAPPED_SECTION_NAME, UNMAPPED_SORT_ORDER,
} from './constants.js';

function bridgeCtx(ingredient, product) {
  return {
    densityGPerMl: ingredient ? ingredient.density_g_per_ml : null,
    gramsPerPiece: ingredient ? ingredient.grams_per_piece : null,
    packSize: product ? product.pack_size : null,
    packUnit: product ? product.pack_unit : null,
  };
}

// What unit this ingredient's line is totalled in. Buying decides it: if the
// shop sells it in 200 g packs, the line is in grams, whatever the recipes
// happen to say. Without a product, fall back to how the ingredient is
// normally measured, then to whatever the first recipe used.
function aggregationUnit(ingredient, product, firstContributionUnit) {
  const fromPack = product ? canonicalUnit(product.pack_unit) : null;
  if (fromPack) return fromPack;
  const fromIngredient = ingredient ? canonicalUnit(ingredient.default_unit) : null;
  if (fromIngredient) return fromIngredient;
  return canonicalUnit(firstContributionUnit) || firstContributionUnit || null;
}

function ceilPacks(shortfall, packSize) {
  if (!(packSize > 0)) return 0;
  if (shortfall <= 0) return 0;
  // The epsilon keeps an exact multiple from buying one pack too many after
  // floating point drift; it is far smaller than any real quantity, so a
  // genuine one-gram overshoot still rounds up.
  return Math.ceil((shortfall - PACK_EPSILON) / packSize);
}

/**
 * @param {object}   input
 * @param {Array}    input.slots       [{ id, mealId, mealName, servings, baseServings,
 *                                        items: [{ ingredientId, qty, unit, role }] }]
 * @param {Array}    input.ingredients items rows, keyed by id below
 * @param {Array}    input.pantry      [{ ingredientId, qty, unit }]
 * @param {Array}    input.products    [{ ingredientId, sectionId, pack_size, pack_unit, price_cents }]
 * @param {Array}    input.sections    [{ id, name, sort_order }]
 */
export function generateShoppingList({
  slots = [], ingredients = [], pantry = [], products = [], sections = [],
} = {}) {
  const ingredientById = new Map(ingredients.map((i) => [i.id, i]));
  const productByIngredient = new Map(products.map((p) => [p.ingredient_id ?? p.ingredientId, p]));
  const sectionById = new Map(sections.map((s) => [s.id, s]));
  const pantryByIngredient = new Map();
  for (const p of pantry) {
    const id = p.ingredientId ?? p.ingredient_id;
    const qty = Number(p.qty);
    if (!Number.isFinite(qty) || qty === 0) continue;
    // Two pantry rows for one ingredient would be a data bug, but summing is
    // the harmless reading of it.
    const prev = pantryByIngredient.get(id);
    pantryByIngredient.set(id, prev ? { ...prev, qty: prev.qty + qty } : { ...p, qty });
  }

  // ---- aggregate across slots ----
  const acc = new Map(); // ingredientId -> working line
  const issues = [];

  for (const slot of slots) {
    const servings = Number(slot.servings);
    const baseServings = Number(slot.baseServings);
    if (!Number.isFinite(servings) || servings <= 0) continue;
    // A meal written for 4 and cooked for 6 scales by 1.5.
    const factor = Number.isFinite(baseServings) && baseServings > 0 ? servings / baseServings : 1;

    for (const item of slot.items || []) {
      const id = item.ingredientId ?? item.ingredient_id;
      const qty = Number(item.qty) * factor;
      if (!Number.isFinite(qty)) continue;

      let line = acc.get(id);
      if (!line) {
        const ingredient = ingredientById.get(id) || null;
        const product = productByIngredient.get(id) || null;
        line = {
          ingredientId: id,
          ingredient,
          product,
          name: ingredient ? ingredient.canonical_name : `Unknown ingredient #${id}`,
          unit: aggregationUnit(ingredient, product, item.unit),
          total: 0,
          sources: new Map(),
          issues: [],
        };
        acc.set(id, line);
        if (!ingredient) {
          line.issues.push('This ingredient is no longer in the catalogue.');
        }
      }

      const ctx = bridgeCtx(line.ingredient, line.product);
      const converted = line.unit ? convert(qty, item.unit, line.unit, ctx) : null;
      if (converted === null) {
        const why = conversionProblem(item.unit, line.unit, ctx) || 'cannot convert';
        const text = `${slot.mealName}: ${humanQty(qty, item.unit)} not counted — ${why}.`;
        if (!line.issues.includes(text)) line.issues.push(text);
        issues.push({ ingredientId: id, name: line.name, message: text });
        // Still recorded as a source, in its own unit, so the line in the shop
        // shows which meal wanted it even though the total could not include it.
        recordSource(line, slot, qty, canonicalUnit(item.unit) || item.unit, false);
        continue;
      }
      line.total += converted;
      recordSource(line, slot, converted, line.unit, true);
    }
  }

  // ---- pantry, packs, sections ----
  const lines = [];
  for (const line of acc.values()) {
    const ctx = bridgeCtx(line.ingredient, line.product);
    let pantryQty = 0;
    const stock = pantryByIngredient.get(line.ingredientId);
    if (stock && line.unit) {
      const converted = convert(Number(stock.qty), stock.unit, line.unit, ctx);
      if (converted === null) {
        const why = conversionProblem(stock.unit, line.unit, ctx) || 'cannot convert';
        const text = `${humanQty(Number(stock.qty), stock.unit)} in the pantry not subtracted — ${why}.`;
        line.issues.push(text);
        issues.push({ ingredientId: line.ingredientId, name: line.name, message: text });
      } else {
        pantryQty = converted;
      }
    }

    // Pantry beyond what the plan needs is surplus, not a negative shopping
    // line: the shortfall floors at zero.
    const shortfall = Math.max(0, line.total - pantryQty);
    const packSize = line.product ? Number(line.product.pack_size) : null;
    const hasPack = Number.isFinite(packSize) && packSize > 0;
    const buyPacks = hasPack ? ceilPacks(shortfall, packSize) : 0;
    const buyQty = hasPack ? buyPacks * packSize : shortfall;

    const section = line.product && line.product.section_id != null
      ? sectionById.get(line.product.section_id)
      : null;

    lines.push({
      ingredientId: line.ingredientId,
      name: line.name,
      sectionId: section ? section.id : null,
      sectionName: section ? section.name : UNMAPPED_SECTION_NAME,
      sortOrder: section ? Number(section.sort_order) : UNMAPPED_SORT_ORDER,
      unmapped: !line.product,
      neededQty: round(line.total),
      neededUnit: line.unit,
      pantryQty: round(pantryQty),
      shortfallQty: round(shortfall),
      packSize: hasPack ? packSize : null,
      packUnit: hasPack ? canonicalUnit(line.product.pack_unit) : null,
      buyPacks,
      buyQty: round(buyQty),
      buyUnit: line.unit,
      priceCents: line.product && line.product.price_cents != null
        ? Number(line.product.price_cents) * buyPacks
        : null,
      // Nothing to buy: the pantry already covers it. Kept on the list so the
      // plan screen can show it as covered; shop mode filters these out.
      covered: shortfall <= 0,
      sources: [...line.sources.values()].map((s) => ({
        mealId: s.mealId,
        mealName: s.mealName,
        qty: round(s.qty),
        unit: s.unit,
        counted: s.counted,
      })),
      issues: line.issues,
    });
  }

  lines.sort((a, b) =>
    a.sortOrder - b.sortOrder
    || a.sectionName.localeCompare(b.sectionName)
    || a.name.localeCompare(b.name));

  return { lines, issues, sections: groupBySection(lines) };
}

// A meal cooked twice in one week contributes twice to the same line, and the
// shop only needs to see one row per meal with the summed quantity.
function recordSource(line, slot, qty, unit, counted) {
  const key = `${slot.mealId}:${unit}`;
  const prev = line.sources.get(key);
  if (prev) {
    prev.qty += qty;
    return;
  }
  line.sources.set(key, { mealId: slot.mealId, mealName: slot.mealName, qty, unit, counted });
}

function groupBySection(lines) {
  const out = [];
  for (const line of lines) {
    let group = out[out.length - 1];
    if (!group || group.sectionName !== line.sectionName) {
      group = { sectionId: line.sectionId, sectionName: line.sectionName, sortOrder: line.sortOrder, lines: [] };
      out.push(group);
    }
    group.lines.push(line);
  }
  return out;
}

// Quantities are grams and millilitres, so anything past a few decimals is
// float noise rather than information.
function round(n) {
  return Math.round(n * 1e6) / 1e6;
}

// Plain-text export for WhatsApp (N3). Phase 2 owns shop mode, but the list
// has to leave the app somehow from day one.
export function shoppingListToText({ lines, weekOf }) {
  const out = [];
  if (weekOf) out.push(`Shopping list — week of ${weekOf}`, '');
  let section = null;
  for (const line of lines) {
    if (line.covered) continue;
    if (line.sectionName !== section) {
      section = line.sectionName;
      out.push(`*${section}*`);
    }
    const qty = line.buyPacks > 0
      ? `${line.buyPacks} × ${humanQty(line.packSize, line.packUnit)}`
      : humanQty(line.buyQty, line.buyUnit);
    const meals = line.sources.map((s) => s.mealName).join(', ');
    out.push(`- ${line.name} — ${qty}${meals ? ` (${meals})` : ''}`);
  }
  return out.join('\n');
}
