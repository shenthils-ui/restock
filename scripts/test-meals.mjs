// Tests for the Meals module.
//
// Two halves, for two reasons:
//
//   Pure    — units, macros and shopping list generation take plain objects
//             and return plain objects, so they are tested directly against
//             hand arithmetic with no database in the way. This is the half
//             that matters: pack rounding and macro totals are the parts
//             nobody re-checks by eye every week.
//
//   Engine  — schema, seed and api need a database, so they run twice, once
//             on better-sqlite3 and once on sql.js, exactly like
//             test-shared.mjs. The two builds ship the same logic and have to
//             prove it.

import Database from 'better-sqlite3';
import initSqlJs from 'sql.js';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { initDb, migrate, SCHEMA_SQL } from '../shared/schema.js';
import { createApi } from '../shared/api.js';
import { wrapSqlJsDb } from '../shared/sqljs-adapter.js';
import { SCHEMA_VERSION } from '../shared/constants.js';
import { V1_SCHEMA_SQL } from './fixtures/v1-schema.js';

import { convert, toGrams, canonicalUnit, conversionProblem, humanQty } from '../shared/meals/units.js';
import { ingredientMacros, mealMacros, evaluateTarget, planMacroPanel } from '../shared/meals/macros.js';
import { generateShoppingList, shoppingListToText } from '../shared/meals/shopping-list.js';
import { parseCsv } from '../shared/meals/csv.js';
import { MP_TABLES_IN_FK_ORDER } from '../shared/meals/schema-mp.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let failures = 0;
function assert(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else { failures += 1; console.error(`FAIL  ${label}`); }
}
function eq(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) console.log(`  ok  ${label}`);
  else {
    failures += 1;
    console.error(`FAIL  ${label}\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`);
  }
}
// Macro arithmetic runs through binary floating point, so 15.8 * 2 is not
// exactly 31.6. Compare to a tolerance far tighter than any real difference.
function close(actual, expected, label, epsilon = 1e-9) {
  if (Math.abs(actual - expected) <= epsilon) console.log(`  ok  ${label}`);
  else {
    failures += 1;
    console.error(`FAIL  ${label}\n      expected ${expected}\n      got      ${actual}`);
  }
}
function throws(fn, label) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  assert(threw, label);
}

// ============================================================================
// Fixtures. Nutrition figures are per 100 g and deliberately not round, so an
// arithmetic slip cannot coincidentally produce the right answer.
// ============================================================================

const CARROT = {
  id: 1, canonical_name: 'Carrot', default_unit: 'g',
  kcal_100g: 41, protein_100g: 0.9, carb_100g: 9.6, fat_100g: 0.2, fibre_100g: 2.8,
  density_g_per_ml: null, grams_per_piece: null,
};
const TOFU = {
  id: 2, canonical_name: 'Tofu', default_unit: 'g',
  kcal_100g: 144, protein_100g: 15.8, carb_100g: 1.9, fat_100g: 8.7, fibre_100g: 2.3,
  density_g_per_ml: null, grams_per_piece: null,
};
const OLIVE_OIL = {
  id: 3, canonical_name: 'Olive oil', default_unit: 'ml',
  kcal_100g: 884, protein_100g: 0, carb_100g: 0, fat_100g: 100, fibre_100g: 0,
  density_g_per_ml: 0.91, grams_per_piece: null,
};
const EGG = {
  id: 4, canonical_name: 'Egg', default_unit: 'piece',
  kcal_100g: 143, protein_100g: 12.6, carb_100g: 0.7, fat_100g: 9.5, fibre_100g: 0,
  density_g_per_ml: null, grams_per_piece: 55,
};
const RICE = {
  id: 5, canonical_name: 'Rice', default_unit: 'g',
  kcal_100g: 356, protein_100g: 7.5, carb_100g: 78, fat_100g: 0.9, fibre_100g: 1.4,
  density_g_per_ml: null, grams_per_piece: null,
};
// No density recorded: measured by volume but cannot reach grams.
const STOCK = {
  id: 6, canonical_name: 'Vegetable stock', default_unit: 'ml',
  kcal_100g: 4, protein_100g: 0.2, carb_100g: 0.6, fat_100g: 0.1, fibre_100g: 0,
  density_g_per_ml: null, grams_per_piece: null,
};
// Nutrition never entered.
const SPICE = {
  id: 7, canonical_name: 'Ras el hanout', default_unit: 'g',
  kcal_100g: null, protein_100g: null, carb_100g: null, fat_100g: null, fibre_100g: null,
  density_g_per_ml: null, grams_per_piece: null,
};

const ALL_INGREDIENTS = [CARROT, TOFU, OLIVE_OIL, EGG, RICE, STOCK, SPICE];

// Walk order, deliberately declared out of order to prove sorting happens.
const SECTIONS = [
  { id: 30, name: 'Dry goods', sort_order: 30 },
  { id: 10, name: 'Fruit & vegetables', sort_order: 10 },
  { id: 20, name: 'Refrigerated', sort_order: 20 },
];

const PRODUCTS = [
  { ingredient_id: CARROT.id, section_id: 10, pack_size: 500, pack_unit: 'g', price_cents: 149 },
  { ingredient_id: TOFU.id, section_id: 20, pack_size: 200, pack_unit: 'g', price_cents: 229 },
  { ingredient_id: OLIVE_OIL.id, section_id: 30, pack_size: 500, pack_unit: 'ml', price_cents: 699 },
  { ingredient_id: EGG.id, section_id: 20, pack_size: 6, pack_unit: 'piece', price_cents: 289 },
  { ingredient_id: RICE.id, section_id: 30, pack_size: 1, pack_unit: 'kg', price_cents: 249 },
  { ingredient_id: STOCK.id, section_id: 30, pack_size: 1000, pack_unit: 'ml', price_cents: 199 },
  // SPICE has no product on purpose: it is the unmapped case.
];

function slot(id, mealId, mealName, servings, baseServings, items) {
  return { id, mealId, mealName, servings, baseServings, items };
}
function item(ingredient, qty, unit, role = 'other') {
  return { ingredientId: ingredient.id, qty, unit, role };
}
function listOf(slots, { pantry = [], products = PRODUCTS } = {}) {
  return generateShoppingList({
    slots, ingredients: ALL_INGREDIENTS, pantry, products, sections: SECTIONS,
  });
}
function lineFor(result, ingredient) {
  return result.lines.find((l) => l.ingredientId === ingredient.id);
}

// ============================================================================
// Pure: units
// ============================================================================

function testUnits() {
  console.log('\n--- units ---');

  eq(canonicalUnit('G'), 'g', 'unit names are case-insensitive');
  eq(canonicalUnit('grams'), 'g', 'plural spellings normalise');
  eq(canonicalUnit('pcs'), 'piece', "Restock's 'pcs' is a count");
  eq(canonicalUnit('sausage'), null, 'an unknown unit is null, not a guess');

  eq(convert(1, 'kg', 'g'), 1000, 'kg to g');
  eq(convert(250, 'g', 'kg'), 0.25, 'g to kg');
  eq(convert(1, 'l', 'ml'), 1000, 'l to ml');
  eq(convert(1500, 'ml', 'l'), 1.5, 'ml to l');
  eq(convert(7, 'g', 'g'), 7, 'identity conversion');

  // Cross-dimension needs an explicit bridge.
  eq(convert(100, 'ml', 'g', {}), null, 'ml to g without density is null');
  eq(convert(100, 'ml', 'g', { densityGPerMl: 0.91 }), 91, 'ml to g via density');
  close(convert(91, 'g', 'ml', { densityGPerMl: 0.91 }), 100, 'g to ml via density');
  eq(convert(2, 'piece', 'g', { gramsPerPiece: 55 }), 110, 'piece to g via grams_per_piece');
  eq(convert(2, 'piece', 'g', {}), null, 'piece to g without grams_per_piece is null');

  // The failure everyone eventually writes by hand: 1 ml is not 1 g.
  assert(convert(100, 'ml', 'g', {}) !== 100, 'volume never silently becomes weight 1:1');

  // A pack is only a unit once someone says how big it is.
  eq(convert(2, 'pack', 'g', {}), null, 'pack with no size is null');
  eq(convert(2, 'pack', 'g', { packSize: 200, packUnit: 'g' }), 400, 'pack resolves via pack size');
  eq(convert(2, 'pack', 'kg', { packSize: 500, packUnit: 'g' }), 1, 'pack resolves and converts');

  eq(toGrams(1.5, 'kg'), 1500, 'toGrams from kg');
  eq(toGrams(20, 'ml', { densityGPerMl: 0.91 }), 18.2, 'toGrams from ml via density');

  assert(/density/.test(conversionProblem('ml', 'g', {}) || ''), 'missing density is explained');
  assert(/grams_per_piece/.test(conversionProblem('piece', 'g', {}) || ''), 'missing grams_per_piece is explained');
  eq(conversionProblem('kg', 'g', {}), null, 'a possible conversion reports no problem');

  eq(humanQty(1500, 'g'), '1.5 kg', 'grams read as kg above 1000');
  eq(humanQty(500, 'ml'), '500 ml', 'millilitres stay millilitres below 1000');
  eq(humanQty(2, 'piece'), '2×', 'pieces render as a count');
}

// ============================================================================
// Pure: macros, against arithmetic done by hand
// ============================================================================

function testMacros() {
  console.log('\n--- macros ---');

  // 200 g of tofu is 2 × the per-100 g figures.
  const tofu = ingredientMacros(TOFU, 200, 'g');
  assert(!tofu.unknown, '200 g tofu computes');
  close(tofu.macros.kcal, 288, 'tofu 200 g = 288 kcal');
  close(tofu.macros.protein, 31.6, 'tofu 200 g = 31.6 g protein');
  close(tofu.macros.fat, 17.4, 'tofu 200 g = 17.4 g fat');

  // 20 ml of oil is 18.2 g, so 0.182 × the per-100 g figures.
  const oil = ingredientMacros(OLIVE_OIL, 20, 'ml');
  close(oil.grams, 18.2, '20 ml olive oil weighs 18.2 g');
  close(oil.macros.kcal, 160.888, '20 ml olive oil = 160.888 kcal');
  close(oil.macros.fat, 18.2, '20 ml olive oil = 18.2 g fat');

  // 2 eggs at 55 g each is 110 g, so 1.1 ×.
  const eggs = ingredientMacros(EGG, 2, 'piece');
  close(eggs.grams, 110, '2 eggs weigh 110 g');
  close(eggs.macros.protein, 13.86, '2 eggs = 13.86 g protein');

  // Quantities that cannot reach grams, and nutrition never entered, are both
  // unknown. Neither may be counted as zero.
  const noDensity = ingredientMacros(STOCK, 200, 'ml');
  assert(noDensity.unknown, 'volume with no density is unknown');
  assert(/convert/.test(noDensity.reason), 'and says why');
  const noNutrition = ingredientMacros(SPICE, 5, 'g');
  assert(noNutrition.unknown, 'ingredient with no nutrition is unknown');
  assert(/no kcal/.test(noNutrition.reason), 'and names what is missing');

  // Partial data is still unknown: a row with kcal but no fibre must not drag
  // the fibre total down and read as a failed target.
  const partial = ingredientMacros({ ...SPICE, kcal_100g: 300 }, 5, 'g');
  assert(partial.unknown, 'partially filled nutrition is still unknown');

  // Whole meal: 200 g tofu + 300 g carrot + 20 ml oil.
  //   kcal    288    + 123    + 160.888 = 571.888
  //   protein 31.6   + 2.7    + 0       = 34.3
  //   carb    3.8    + 28.8   + 0       = 32.6
  //   fat     17.4   + 0.6    + 18.2    = 36.2
  //   fibre   4.6    + 8.4    + 0       = 13.0
  const meal = mealMacros([
    { ingredient: TOFU, qty: 200, unit: 'g' },
    { ingredient: CARROT, qty: 300, unit: 'g' },
    { ingredient: OLIVE_OIL, qty: 20, unit: 'ml' },
  ]);
  assert(meal.complete, 'fully specified meal computes completely');
  close(meal.total.kcal, 571.888, 'meal total 571.888 kcal');
  close(meal.total.protein, 34.3, 'meal total 34.3 g protein');
  close(meal.total.carb, 32.6, 'meal total 32.6 g carb');
  close(meal.total.fat, 36.2, 'meal total 36.2 g fat');
  close(meal.total.fibre, 13, 'meal total 13 g fibre');

  // One unknown ingredient does not zero the meal, it flags it.
  const flagged = mealMacros([
    { ingredient: TOFU, qty: 200, unit: 'g' },
    { ingredient: SPICE, qty: 5, unit: 'g' },
  ]);
  assert(!flagged.complete, 'a meal with an unknown ingredient is incomplete');
  eq(flagged.unknowns.length, 1, 'and reports exactly one unknown');
  close(flagged.total.protein, 31.6, 'the known part still totals correctly');

  // --- tolerances, from spec section 5 rule 5 ---
  assert(evaluateTarget('protein', 60, 50).pass, 'protein above target passes');
  assert(evaluateTarget('protein', 50, 50).pass, 'protein exactly at target passes');
  assert(!evaluateTarget('protein', 49.9, 50).pass, 'protein below target fails');
  assert(evaluateTarget('fibre', 31, 30).pass, 'fibre above target passes');
  assert(!evaluateTarget('fibre', 29, 30).pass, 'fibre below target fails');

  assert(evaluateTarget('kcal', 2000, 2000).pass, 'kcal on target passes');
  assert(evaluateTarget('kcal', 2300, 2000).pass, 'kcal at +15% passes');
  assert(evaluateTarget('kcal', 1700, 2000).pass, 'kcal at -15% passes');
  assert(!evaluateTarget('kcal', 2301, 2000).pass, 'kcal past +15% fails');
  assert(!evaluateTarget('kcal', 1699, 2000).pass, 'kcal past -15% fails');

  assert(evaluateTarget('carb', 250, 200).pass, 'carb at +25% passes');
  assert(!evaluateTarget('carb', 251, 200).pass, 'carb past +25% fails');
  assert(evaluateTarget('fat', 52.5, 70).pass, 'fat at -25% passes');
  assert(!evaluateTarget('fat', 52, 70).pass, 'fat past -25% fails');

  eq(evaluateTarget('kcal', 2000, null).pass, null, 'no target is neither pass nor fail');

  // --- plan panel denominators ---
  // One meal, base 4, cooked 4, totalling 2000 kcal at base servings.
  // 4 servings, 2 people => 2 servings each => at 3 meals/day, 0.667 days.
  const panel = planMacroPanel({
    slots: [{
      id: 1, mealId: 1, mealName: 'Test', slot: 'dinner', servings: 4, baseServings: 4,
      macros: { kcal: 2000, protein: 100, carb: 200, fat: 60, fibre: 40 }, unknowns: [],
    }],
    people: [
      { id: 1, name: 'A', kcal_target: 2100, protein_g: 120, carb_g: 250, fat_g: 70, fibre_g: 30 },
      { id: 2, name: 'B', kcal_target: 1800, protein_g: 90, carb_g: 200, fat_g: 60, fibre_g: 30 },
    ],
    mealsPerDay: 3,
  });
  close(panel.totalServings, 4, 'panel counts 4 servings');
  close(panel.servingsPerPerson, 2, 'which is 2 servings each for 2 people');
  close(panel.daysCovered, 2 / 3, 'covering two thirds of a day at 3 meals a day');
  close(panel.avgPerServing.kcal, 500, 'average serving is 500 kcal');
  close(panel.perPersonTotal.kcal, 1000, 'each person gets 1000 kcal from the plan');

  // A's per-serving kcal target is 2100/3 = 700; 500 is more than 15% under.
  const aServing = panel.byPerson[0].perServing.find((t) => t.key === 'kcal');
  close(aServing.target, 700, "A's per-serving kcal target is 700");
  assert(!aServing.pass, 'and a 500 kcal serving fails it');
  // A's week target is 2100 × 2/3 = 1400; actual 1000 is more than 15% under.
  const aWeek = panel.byPerson[0].perWeek.find((t) => t.key === 'kcal');
  close(aWeek.target, 1400, "A's covered-days kcal target is 1400");
  assert(!aWeek.pass, 'and 1000 kcal fails it');
  // Protein is a floor: 100 g / 2 people = 50 g each, under B's 90 g.
  const bProtein = panel.byPerson[1].perWeek.find((t) => t.key === 'protein');
  assert(!bProtein.pass, 'protein floor applies per person');

  // An incomplete panel is not a pass whatever the numbers say.
  const incomplete = planMacroPanel({
    slots: [{
      id: 1, mealId: 1, mealName: 'Test', slot: 'dinner', servings: 4, baseServings: 4,
      macros: { kcal: 2000, protein: 100, carb: 200, fat: 60, fibre: 40 },
      unknowns: [{ name: 'Ras el hanout', reason: 'no kcal recorded' }],
    }],
    people: [{ id: 1, name: 'A', kcal_target: 2100, protein_g: 120, carb_g: 250, fat_g: 70, fibre_g: 30 }],
    mealsPerDay: 3,
  });
  assert(!incomplete.complete, 'a panel over incomplete data reports itself incomplete');
  eq(incomplete.unknowns.length, 1, 'and carries the unknown up to the plan level');

  // A slot cooked at more servings than the meal was written for scales up.
  const scaled = planMacroPanel({
    slots: [{
      id: 1, mealId: 1, mealName: 'Test', slot: 'dinner', servings: 6, baseServings: 4,
      macros: { kcal: 2000, protein: 100, carb: 200, fat: 60, fibre: 40 }, unknowns: [],
    }],
    people: [{ id: 1, name: 'A', kcal_target: 2100, protein_g: 120, carb_g: 250, fat_g: 70, fibre_g: 30 }],
    mealsPerDay: 3,
  });
  close(scaled.planTotal.kcal, 3000, 'a meal for 4 cooked for 6 totals 1.5×');
  close(scaled.avgPerServing.kcal, 500, 'but the per-serving figure is unchanged');
}

// ============================================================================
// Pure: shopping list generation
// ============================================================================

function testShoppingList() {
  console.log('\n--- shopping list: aggregation ---');

  // Two meals share carrot: 200 g + 300 g = 500 g, one 500 g pack.
  const shared = listOf([
    slot(1, 10, 'Carrot soup', 4, 4, [item(CARROT, 200, 'g')]),
    slot(2, 11, 'Carrot salad', 4, 4, [item(CARROT, 300, 'g')]),
  ]);
  const carrot = lineFor(shared, CARROT);
  close(carrot.neededQty, 500, 'two meals sharing an ingredient aggregate to 500 g');
  eq(carrot.buyPacks, 1, 'which is one 500 g pack');
  close(carrot.buyQty, 500, 'and 500 g bought');
  eq(carrot.sources.length, 2, 'both meals are recorded as sources');
  eq(carrot.sources.map((s) => s.mealName).sort(), ['Carrot salad', 'Carrot soup'], 'by name');
  close(carrot.sources.find((s) => s.mealName === 'Carrot soup').qty, 200, 'soup contributed 200 g');
  close(carrot.sources.find((s) => s.mealName === 'Carrot salad').qty, 300, 'salad contributed 300 g');
  eq(carrot.priceCents, 149, 'price follows the pack count');

  // Servings scale the requirement: a meal for 4 cooked for 8 needs double.
  const scaled = listOf([slot(1, 10, 'Carrot soup', 8, 4, [item(CARROT, 200, 'g')])]);
  close(lineFor(scaled, CARROT).neededQty, 400, 'a meal for 4 cooked for 8 needs 400 g');

  // The same meal twice collapses to one source row with the summed quantity.
  const twice = listOf([
    slot(1, 10, 'Carrot soup', 4, 4, [item(CARROT, 200, 'g')]),
    slot(2, 10, 'Carrot soup', 4, 4, [item(CARROT, 200, 'g')]),
  ]);
  eq(lineFor(twice, CARROT).sources.length, 1, 'a meal cooked twice is one source row');
  close(lineFor(twice, CARROT).sources[0].qty, 400, 'with both contributions summed');

  console.log('\n--- shopping list: pantry subtraction ---');

  // Exactly zero: 500 g needed, 500 g on hand.
  const exact = listOf(
    [slot(1, 10, 'Carrot soup', 4, 4, [item(CARROT, 500, 'g')])],
    { pantry: [{ ingredientId: CARROT.id, qty: 500, unit: 'g' }] }
  );
  close(lineFor(exact, CARROT).pantryQty, 500, 'pantry of 500 g is applied');
  close(lineFor(exact, CARROT).shortfallQty, 0, 'shortfall is exactly zero');
  eq(lineFor(exact, CARROT).buyPacks, 0, 'nothing is bought');
  assert(lineFor(exact, CARROT).covered, 'and the line is marked covered');

  // Below zero: more on hand than the plan needs. Surplus is not a negative
  // shopping line.
  const surplus = listOf(
    [slot(1, 10, 'Carrot soup', 4, 4, [item(CARROT, 500, 'g')])],
    { pantry: [{ ingredientId: CARROT.id, qty: 800, unit: 'g' }] }
  );
  close(lineFor(surplus, CARROT).shortfallQty, 0, 'surplus pantry floors the shortfall at zero');
  eq(lineFor(surplus, CARROT).buyPacks, 0, 'and buys nothing');
  close(lineFor(surplus, CARROT).buyQty, 0, 'buy quantity never goes negative');

  // Partial cover still rounds up to a whole pack.
  const partial = listOf(
    [slot(1, 10, 'Carrot soup', 4, 4, [item(CARROT, 900, 'g')])],
    { pantry: [{ ingredientId: CARROT.id, qty: 200, unit: 'g' }] }
  );
  close(lineFor(partial, CARROT).shortfallQty, 700, '900 g needed less 200 g on hand is 700 g');
  eq(lineFor(partial, CARROT).buyPacks, 2, 'which is two 500 g packs');

  // Pantry recorded in a different unit converts before subtracting.
  const pantryKg = listOf(
    [slot(1, 10, 'Rice bowl', 4, 4, [item(RICE, 1500, 'g')])],
    { pantry: [{ ingredientId: RICE.id, qty: 500, unit: 'g' }] }
  );
  close(lineFor(pantryKg, RICE).pantryQty, 0.5, 'pantry in g converts into a line totalled in kg');
  close(lineFor(pantryKg, RICE).shortfallQty, 1, 'leaving 1 kg to buy');

  // Pantry counted in packs resolves through the mapped pack size.
  const pantryPacks = listOf(
    [slot(1, 10, 'Tofu curry', 4, 4, [item(TOFU, 500, 'g')])],
    { pantry: [{ ingredientId: TOFU.id, qty: 2, unit: 'pack' }] }
  );
  close(lineFor(pantryPacks, TOFU).pantryQty, 400, '2 packs of tofu is 400 g');
  close(lineFor(pantryPacks, TOFU).shortfallQty, 100, 'leaving 100 g short');
  eq(lineFor(pantryPacks, TOFU).buyPacks, 1, 'bought as one more pack');

  console.log('\n--- shopping list: pack rounding ---');

  // Exact multiple: 400 g of tofu in 200 g packs is 2, not 3.
  const exactPacks = listOf([slot(1, 10, 'Tofu curry', 4, 4, [item(TOFU, 400, 'g')])]);
  eq(lineFor(exactPacks, TOFU).buyPacks, 2, '400 g in 200 g packs is exactly 2 packs');
  close(lineFor(exactPacks, TOFU).buyQty, 400, 'buying 400 g');

  // One gram over: 401 g needs a third pack.
  const oneOver = listOf([slot(1, 10, 'Tofu curry', 4, 4, [item(TOFU, 401, 'g')])]);
  eq(lineFor(oneOver, TOFU).buyPacks, 3, '401 g in 200 g packs rounds up to 3 packs');
  close(lineFor(oneOver, TOFU).buyQty, 600, 'buying 600 g');

  // One gram under stays at 2.
  const oneUnder = listOf([slot(1, 10, 'Tofu curry', 4, 4, [item(TOFU, 399, 'g')])]);
  eq(lineFor(oneUnder, TOFU).buyPacks, 2, '399 g still fits in 2 packs');

  // The exact multiple must survive arithmetic that leaves float residue:
  // 133.33... g × 3 servings is 400 g and must still buy 2 packs, not 3.
  const floatExact = listOf([slot(1, 10, 'Tofu curry', 3, 1, [item(TOFU, 400 / 3, 'g')])]);
  eq(lineFor(floatExact, TOFU).buyPacks, 2, 'float residue does not buy a spare pack');

  // Rounding applies to counts too: 7 eggs from a box of 6 is 2 boxes.
  const eggs = listOf([slot(1, 10, 'Omelette', 4, 4, [item(EGG, 7, 'piece')])]);
  eq(lineFor(eggs, EGG).buyPacks, 2, '7 eggs from boxes of 6 is 2 boxes');
  close(lineFor(eggs, EGG).buyQty, 12, 'buying 12 eggs');

  console.log('\n--- shopping list: unit conversion ---');

  // g and kg in the same line, totalled in the pack's unit (kg).
  const gAndKg = listOf([
    slot(1, 10, 'Rice bowl', 4, 4, [item(RICE, 500, 'g')]),
    slot(2, 11, 'Fried rice', 4, 4, [item(RICE, 1, 'kg')]),
  ]);
  const rice = lineFor(gAndKg, RICE);
  eq(rice.neededUnit, 'kg', 'the line totals in the unit the shop sells it in');
  close(rice.neededQty, 1.5, '500 g plus 1 kg is 1.5 kg');
  eq(rice.buyPacks, 2, 'which is two 1 kg packs');

  // ml and l in the same line.
  const mlAndL = listOf([
    slot(1, 10, 'Dressing', 4, 4, [item(OLIVE_OIL, 200, 'ml')]),
    slot(2, 11, 'Roast', 4, 4, [item(OLIVE_OIL, 0.5, 'l')]),
  ]);
  const oil = lineFor(mlAndL, OLIVE_OIL);
  close(oil.neededQty, 700, '200 ml plus 0.5 l is 700 ml');
  eq(oil.buyPacks, 2, 'which is two 500 ml bottles');

  // A recipe in grams for something sold by volume converts via density.
  const oilByWeight = listOf([slot(1, 10, 'Roast', 4, 4, [item(OLIVE_OIL, 91, 'g')])]);
  close(lineFor(oilByWeight, OLIVE_OIL).neededQty, 100, '91 g of oil is 100 ml at density 0.91');

  console.log('\n--- shopping list: unmapped and unconvertible ---');

  // No store product: still on the list, in the quantity needed, at the end.
  const unmapped = listOf([slot(1, 10, 'Tagine', 4, 4, [item(SPICE, 15, 'g')])]);
  const spice = lineFor(unmapped, SPICE);
  assert(spice, 'an ingredient with no store product still appears');
  assert(spice.unmapped, 'flagged as unmapped');
  eq(spice.sectionName, 'Unmapped', 'in the Unmapped section');
  eq(spice.buyPacks, 0, 'with no pack rounding');
  close(spice.buyQty, 15, 'and the raw quantity to buy');

  // Unmapped sorts after every real section, whatever its name.
  const mixed = listOf([
    slot(1, 10, 'Tagine', 4, 4, [item(SPICE, 15, 'g'), item(CARROT, 200, 'g'), item(RICE, 200, 'g')]),
  ]);
  eq(mixed.lines[mixed.lines.length - 1].name, 'Ras el hanout', 'unmapped sorts last');

  // A quantity that cannot be converted is reported, not counted as zero and
  // not fatal to the rest of the list.
  const badUnit = listOf([
    slot(1, 10, 'Soup', 4, 4, [item(STOCK, 500, 'ml'), item(CARROT, 200, 'g')]),
    slot(2, 11, 'Stew', 4, 4, [item(STOCK, 200, 'g')]),
  ]);
  const stock = lineFor(badUnit, STOCK);
  close(stock.neededQty, 500, 'the convertible part of the line still totals');
  assert(stock.issues.length === 1, 'the unconvertible part raises exactly one issue');
  assert(/not counted/.test(stock.issues[0]), 'and says it was not counted');
  assert(badUnit.issues.length === 1, 'the issue surfaces at the list level too');
  eq(stock.sources.length, 2, 'both meals still show as sources');
  assert(stock.sources.some((s) => s.counted === false), 'with the uncounted one marked');
  assert(lineFor(badUnit, CARROT).buyPacks === 1, 'and the rest of the list is unaffected');

  console.log('\n--- shopping list: section ordering ---');

  const ordered = listOf([
    slot(1, 10, 'Everything', 4, 4, [
      item(RICE, 200, 'g'),        // Dry goods, 30
      item(TOFU, 200, 'g'),        // Refrigerated, 20
      item(CARROT, 200, 'g'),      // Fruit & vegetables, 10
      item(SPICE, 5, 'g'),         // unmapped
    ]),
  ]);
  eq(
    ordered.lines.map((l) => l.sectionName),
    ['Fruit & vegetables', 'Refrigerated', 'Dry goods', 'Unmapped'],
    'lines follow the walk order, unmapped last'
  );
  eq(
    ordered.sections.map((s) => s.sectionName),
    ['Fruit & vegetables', 'Refrigerated', 'Dry goods', 'Unmapped'],
    'and are grouped in the same order'
  );

  // Ties inside a section are alphabetical, so the list is stable between runs.
  const tie = listOf([
    slot(1, 10, 'Two greens', 4, 4, [item(TOFU, 200, 'g'), item(EGG, 2, 'piece')]),
  ]);
  eq(tie.lines.map((l) => l.name), ['Egg', 'Tofu'], 'ties within a section sort by name');

  console.log('\n--- shopping list: text export ---');

  const text = shoppingListToText({ lines: ordered.lines, weekOf: '2026-08-03' });
  assert(/week of 2026-08-03/.test(text), 'export names the week');
  assert(/\*Fruit & vegetables\*/.test(text), 'export has section headers');
  assert(/Carrot/.test(text) && /Everything/.test(text), 'export names items and their meals');
  const coveredText = shoppingListToText({
    lines: listOf(
      [slot(1, 10, 'Carrot soup', 4, 4, [item(CARROT, 500, 'g')])],
      { pantry: [{ ingredientId: CARROT.id, qty: 500, unit: 'g' }] }
    ).lines,
    weekOf: '2026-08-03',
  });
  assert(!/Carrot/.test(coveredText), 'covered lines are left out of the export');

  // An empty plan is an empty list, not a crash.
  eq(generateShoppingList({}).lines, [], 'no slots produces no lines');
}

// ============================================================================
// Pure: CSV
// ============================================================================

function testCsv() {
  console.log('\n--- csv ---');
  const { header, rows } = parseCsv('a,b,c\n1,2,3\n');
  eq(header, ['a', 'b', 'c'], 'header parsed');
  eq(rows.length, 1, 'one row parsed');
  eq(rows[0].b, '2', 'value parsed');
  eq(rows[0].__line, 2, 'row carries its line number for error messages');

  eq(parseCsv('a,b\n"x,y",z').rows[0].a, 'x,y', 'quoted comma stays in the field');
  eq(parseCsv('a\n"say ""hi"""').rows[0].a, 'say "hi"', 'doubled quotes unescape');
  eq(parseCsv('a,b\r\n1,2\r\n').rows[0].b, '2', 'CRLF handled');
  eq(parseCsv('a,b\n\n1,2\n\n').rows.length, 1, 'blank lines skipped');
  throws(() => parseCsv('a,b,c\n1,2'), 'a short row is an error, not a silent null');

  // The seed files in the repo must actually parse.
  const sections = parseCsv(fs.readFileSync(path.join(ROOT, 'seed/sections.csv'), 'utf8'));
  const ingredients = parseCsv(fs.readFileSync(path.join(ROOT, 'seed/ingredients.csv'), 'utf8'));
  assert(sections.rows.length === 3, 'seed/sections.csv has its three example rows');
  assert(ingredients.rows.length === 3, 'seed/ingredients.csv has its three example rows');
  assert(sections.header.join(',') === 'store,section,sort_order', 'sections.csv header is as documented');
}

// ============================================================================
// Engine-dependent: schema, seed, api
// ============================================================================

let SQL = null;
async function makeDb(engine) {
  let db;
  if (engine === 'better-sqlite3') {
    db = new Database(':memory:');
  } else {
    if (!SQL) SQL = await initSqlJs({ locateFile: (f) => require.resolve('sql.js/dist/' + f) });
    db = wrapSqlJsDb(new SQL.Database());
  }
  // Both real builds turn this on (server/index.js, src/engine/local.js). The
  // module leans on ON DELETE CASCADE, so a test without it would be testing a
  // database that ships nowhere.
  db.pragma('foreign_keys = ON');
  return db;
}

function tableShape(db) {
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  ).all().map((r) => r.name);
  const out = {};
  for (const t of tables) {
    out[t] = db.prepare(`PRAGMA table_info(${t})`).all()
      .map((c) => `${c.name}:${String(c.type).toUpperCase()}`).join(',');
  }
  return out;
}

async function runEngineSuite(engine) {
  console.log(`\n=== engine: ${engine} ===`);
  const nowRef = { iso: '2026-07-27T10:00:00.000Z' };

  // --- migration parity: the two ways to reach v2 must agree exactly ---
  const fresh = await makeDb(engine);
  initDb(fresh, nowRef.iso);

  const upgraded = await makeDb(engine);
  upgraded.exec(V1_SCHEMA_SQL);
  upgraded.pragma('user_version = 1');
  migrate(upgraded, 1);

  const a = tableShape(fresh);
  const b = tableShape(upgraded);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  const diffs = keys.filter((k) => a[k] !== b[k]);
  eq(diffs, [], 'a migrated v1 database matches a freshly created one, table for table');
  assert(keys.length >= 20, `both have the full set of tables (${keys.length})`);
  eq(upgraded.pragma('user_version', { simple: true }), SCHEMA_VERSION, 'migration lands on the current version');
  for (const t of MP_TABLES_IN_FK_ORDER) {
    assert(keys.includes(t), `${t} exists after migration`);
  }
  assert(a.items.includes('grams_per_piece:REAL'), 'items gained the nutrition columns');

  // --- seed ---
  const db = await makeDb(engine);
  initDb(db, nowRef.iso);
  const api = createApi(db, { now: () => nowRef.iso });
  api.setup({ deviceName: 'test' });

  const sectionsCsv = fs.readFileSync(path.join(ROOT, 'seed/sections.csv'), 'utf8');
  const ingredientsCsv = fs.readFileSync(path.join(ROOT, 'seed/ingredients.csv'), 'utf8');
  const seeded = api.importSeedCsv({ sectionsCsv, ingredientsCsv });
  eq(seeded.sections.created, 3, 'seed creates three sections');
  eq(seeded.ingredients.products, 3, 'seed maps three products');
  eq(seeded.ingredients.warnings, [], 'the shipped seed files produce no warnings');

  // Idempotent: running it again updates, never duplicates.
  const again = api.importSeedCsv({ sectionsCsv, ingredientsCsv });
  eq(again.sections.created, 0, 're-seeding creates no duplicate sections');
  eq(again.sections.updated, 3, 'it updates the existing three');
  eq(
    db.prepare('SELECT COUNT(*) AS n FROM mp_store_section').get().n, 3,
    'still exactly three sections after two runs'
  );
  eq(
    db.prepare('SELECT COUNT(*) AS n FROM mp_store_product').get().n, 3,
    'still exactly three products after two runs'
  );
  // Carrot already exists in Restock's own seed, so it must be matched, not
  // duplicated, and it must come out carrying nutrition.
  const carrotRow = db.prepare("SELECT * FROM items WHERE normalized_name = 'carrot'").get();
  eq(carrotRow.kcal_100g, 41, 'seeding fills nutrition on an existing Restock item');
  eq(carrotRow.nutrition_source, 'pack', 'and records where the numbers came from');
  eq(db.prepare("SELECT COUNT(*) AS n FROM items WHERE normalized_name = 'carrot'").get().n, 1,
     'without creating a second Carrot');

  // --- library ---
  const meal = api.createMeal({ name: 'Carrot & tofu bowl', slot: 'dinner', baseServings: 4, cuisineTag: 'levantine' });
  const carrotId = carrotRow.id;
  const tofuId = db.prepare("SELECT id FROM items WHERE normalized_name = 'tofu'").get().id;
  const oilId = db.prepare("SELECT id FROM items WHERE normalized_name = 'olive oil'").get().id;

  api.addMealItem({ mealId: meal.id, ingredientId: carrotId, qty: 300, unit: 'g', role: 'veg' });
  api.addMealItem({ mealId: meal.id, ingredientId: tofuId, qty: 200, unit: 'g', role: 'protein' });
  const withThree = api.addMealItem({ mealId: meal.id, ingredientId: oilId, qty: 20, unit: 'ml', role: 'flavour' });

  eq(withThree.items.length, 3, 'meal has three items');
  assert(!withThree.itemCountOk, 'three items is under the four-to-seven rule');
  eq(withThree.missingRoles, ['grain'], 'and the missing role is reported');
  // Same hand arithmetic as the pure test, now through the database.
  close(withThree.macros.kcal, 571.888, 'meal macros computed from the ingredient table');
  close(withThree.macros.protein, 34.3, 'protein total matches the hand calculation');
  close(withThree.perServing.protein, 34.3 / 4, 'per serving is the total over base servings');

  // The ids a caller gets back must address meal items, not the ingredients
  // they point at. Both tables have an `id`, and a join that lets one shadow
  // the other silently edits the wrong row.
  const oilItem = withThree.items.find((i) => i.name === 'Olive oil');
  assert(oilItem.id !== oilItem.ingredientId,
         'a meal item id is its own id, not the ingredient it points at');

  const edited = api.updateMealItem({ itemId: oilItem.id, qty: 40, unit: 'ml', role: 'other' });
  eq(edited.items.find((i) => i.name === 'Olive oil').qty, 40, 'an item quantity can be edited');
  eq(edited.items.find((i) => i.name === 'Olive oil').role, 'other', 'and its role');
  eq(edited.items.length, 3, 'editing changes no other row');
  close(edited.macros.kcal, 288 + 123 + 321.776, 'editing the quantity recomputes the macros');
  api.updateMealItem({ itemId: oilItem.id, qty: 20, unit: 'ml', role: 'flavour' });
  throws(() => api.updateMealItem({ itemId: oilItem.id, role: 'garnish' }), 'an unknown role is refused');

  const trimmed = api.removeMealItem({ itemId: oilItem.id });
  eq(trimmed.items.length, 2, 'an item can be removed');
  assert(!trimmed.items.some((i) => i.name === 'Olive oil'), 'and it is the one that was asked for');
  assert(trimmed.items.some((i) => i.name === 'Carrot'), 'the others survive');
  api.addMealItem({ mealId: meal.id, ingredientId: oilId, qty: 20, unit: 'ml', role: 'flavour' });

  throws(() => api.updateMealItem({ itemId: 999999, qty: 1 }), 'editing a missing item is an error');
  throws(() => api.removeMealItem({ itemId: 999999 }), 'removing a missing item is an error');

  // Renaming and re-serving, which the library screen needs.
  const renamed = api.updateMeal({ mealId: meal.id, name: 'Bowl v2', baseServings: 2 });
  eq(renamed.name, 'Bowl v2', 'a meal can be renamed');
  eq(renamed.base_servings, 2, 'and its base servings changed');
  close(renamed.perServing.protein, 34.3 / 2, 'which changes the per-serving figures');
  api.updateMeal({ mealId: meal.id, name: 'Carrot & tofu bowl', baseServings: 4 });

  throws(() => api.addMealItem({ mealId: meal.id, ingredientId: carrotId, qty: 1, unit: 'cup' }),
         'an unconvertible unit is refused at the door');
  throws(() => api.createMeal({ name: 'x', slot: 'brunch' }), 'an unknown slot is refused');
  throws(() => api.createMeal({ name: '', slot: 'dinner' }), 'a nameless meal is refused');

  // --- profiles ---
  const personA = api.createPerson({ name: 'A', kcalTarget: 2100, proteinG: 120, carbG: 250, fatG: 70, fibreG: 30 });
  api.createPerson({ name: 'B', kcalTarget: 1800, proteinG: 90, carbG: 200, fatG: 60, fibreG: 30 });
  eq(api.profiles().people.length, 2, 'two profiles');
  api.addRule({ personId: personA.id, ingredientId: tofuId, mode: 'avoid', note: 'texture' });
  eq(api.profiles().people[0].rules.length, 1, 'a rule attaches to its person');
  throws(() => api.addRule({ personId: personA.id, ingredientId: tofuId, tag: 'soy', mode: 'avoid' }),
         'a rule takes an ingredient or a tag, not both');
  throws(() => api.addRule({ personId: personA.id, mode: 'avoid' }), 'a rule needs a subject');

  // --- plan ---
  const plan = api.createPlan({ weekOf: '2026-08-03' });
  throws(() => api.createPlan({ weekOf: 'next week' }), 'a plan needs a real date');
  api.addPlanSlot({ planId: plan.id, mealId: meal.id, servings: 4 });

  const screen = api.planScreen({ planId: plan.id });
  eq(screen.slots.length, 1, 'the plan has one slot');
  assert(!('day' in screen.slots[0]), 'no day assignment anywhere in the plan');
  close(screen.macros.planTotal.kcal, 571.888, 'the panel totals the plan');
  eq(screen.macros.byPerson.length, 2, 'evaluated against both profiles');
  assert(screen.macros.byPerson[0].perServing.length === 5, 'five targets per person per view');

  // The shopping list, end to end, through the seeded pack sizes:
  //   carrot 300 g in 500 g packs -> 1 pack
  //   tofu   200 g in 200 g packs -> 1 pack
  //   oil     20 ml in 500 ml     -> 1 pack
  const lines = screen.list.lines;
  eq(lines.length, 3, 'three lines on the list');
  eq(lines.map((l) => l.sectionName), ['Fruit & vegetables', 'Refrigerated', 'Dry goods'],
     'ordered by the seeded walk order');
  eq(lines.find((l) => l.name === 'Carrot').buyPacks, 1, 'carrot: one pack');
  eq(lines.find((l) => l.name === 'Tofu').buyPacks, 1, 'tofu: one pack');
  eq(lines.find((l) => l.name === 'Olive oil').buyPacks, 1, 'olive oil: one bottle');
  assert(lines.every((l) => l.sources.length === 1), 'every line names the meal that put it there');
  assert(screen.listText.includes('Carrot'), 'the text export is ready for WhatsApp');

  // Pantry stock is Restock's items.stock, and it feeds straight through.
  api.updateItem({ itemId: carrotId, stock: 300 });
  const withPantry = api.planScreen({ planId: plan.id });
  const carrotLine = withPantry.list.lines.find((l) => l.name === 'Carrot');
  close(carrotLine.pantryQty, 300, 'pantry comes from items.stock');
  assert(carrotLine.covered, 'and 300 g on hand covers a 300 g requirement');
  eq(carrotLine.buyPacks, 0, 'so no carrots are bought');
  api.updateItem({ itemId: carrotId, stock: null });

  // Servings drive the quantities.
  const slotId = api.planScreen({ planId: plan.id }).slots[0].id;
  api.updatePlanSlot({ planSlotId: slotId, servings: 8 });
  const doubled = api.planScreen({ planId: plan.id });
  close(doubled.list.lines.find((l) => l.name === 'Tofu').neededQty, 400,
        'doubling the servings doubles the requirement');
  eq(doubled.list.lines.find((l) => l.name === 'Tofu').buyPacks, 2, 'and buys two packs');
  throws(() => api.updatePlanSlot({ planSlotId: slotId, servings: 0 }), 'zero servings is refused');
  api.updatePlanSlot({ planSlotId: slotId, servings: 4 });

  // --- persisting the list, with its meal attribution ---
  const saved = api.saveShoppingList({ planId: plan.id });
  eq(saved.saved, 3, 'three lines saved');
  eq(db.prepare('SELECT COUNT(*) AS n FROM mp_list_item WHERE plan_id = ?').get(plan.id).n, 3,
     'stored as three list items');
  eq(db.prepare('SELECT COUNT(*) AS n FROM mp_list_item_source').get().n, 3,
     'each with its contributing meal recorded');
  // Saving twice replaces rather than accumulates.
  api.saveShoppingList({ planId: plan.id });
  eq(db.prepare('SELECT COUNT(*) AS n FROM mp_list_item WHERE plan_id = ?').get(plan.id).n, 3,
     're-saving replaces the stored list rather than doubling it');
  eq(db.prepare('SELECT COUNT(*) AS n FROM mp_list_item_source').get().n, 3,
     'and its sources with it');

  // --- shop mode ---
  const shop = api.startShopping({ planId: plan.id });
  eq(db.prepare('SELECT status FROM mp_plan WHERE id = ?').get(plan.id).status, 'shopping',
     'starting a trip moves the plan into shopping');
  eq(shop.lines.length, 3, 'the shop view has the three lines to buy');
  eq(shop.lines.map((l) => l.sectionName),
     ['Fruit & vegetables', 'Refrigerated', 'Dry goods'],
     'ordered by the frozen walk order');
  eq(shop.remaining, 3, 'nothing checked off yet');
  assert(shop.lines.every((l) => l.sources.length === 1), 'every line still names its meal');

  // The list is frozen: pack size and section come from the row, not a live
  // join, so re-seeding mid-trip cannot move quantities in the aisle.
  const frozen = db.prepare('SELECT * FROM mp_list_item WHERE plan_id = ? LIMIT 1').get(plan.id);
  assert(frozen.pack_size !== null && frozen.pack_unit !== null, 'pack size is frozen onto the line');
  assert(frozen.section_name !== null, 'section name is frozen onto the line');

  const carrotLineId = shop.lines.find((l) => l.name === 'Carrot').id;
  const afterCheck = api.checkListItem({ listItemId: carrotLineId });
  eq(afterCheck.remaining, 2, 'checking a line leaves two remaining');
  assert(afterCheck.lines.find((l) => l.id === carrotLineId).checked, 'and that line is checked');
  eq(afterCheck.lastTouchedBy, 'test', 'the check-off records which device did it');
  assert(afterCheck.lastTouchedAt, 'and when');

  const afterUncheck = api.checkListItem({ listItemId: carrotLineId, checked: false });
  eq(afterUncheck.remaining, 3, 'a mis-tap can be undone');

  api.checkListItem({ listItemId: carrotLineId });
  const noted = api.setSubstitutionNote({ listItemId: carrotLineId, note: '  took the big bag  ' });
  eq(noted.lines.find((l) => l.id === carrotLineId).note, 'took the big bag',
     'a substitution note is stored, trimmed');
  eq(api.setSubstitutionNote({ listItemId: carrotLineId, note: '   ' })
       .lines.find((l) => l.id === carrotLineId).note, null,
     'and a blank note clears rather than storing whitespace');
  api.setSubstitutionNote({ listItemId: carrotLineId, note: 'took the big bag' });

  // Recomputing mid-trip must not empty the basket. This is the case the
  // browser test cannot see: editing the plan while shopping.
  api.saveShoppingList({ planId: plan.id });
  const afterRecompute = api.shopScreen({ planId: plan.id });
  const carrotAfter = afterRecompute.lines.find((l) => l.name === 'Carrot');
  assert(carrotAfter.checked, 'a recompute preserves check-off state');
  eq(carrotAfter.note, 'took the big bag', 'and the substitution note');
  eq(afterRecompute.lastTouchedBy, 'test', 'and who last touched it');

  // Text export, with checked lines struck through for WhatsApp.
  assert(/~Carrot/.test(afterRecompute.text), 'the export strikes through checked lines');
  assert(/\*Fruit & vegetables\*/.test(afterRecompute.text), 'and keeps section headers');
  assert(/took the big bag/.test(afterRecompute.text), 'and carries substitution notes');

  eq(api.finishShopping({ planId: plan.id }).status, 'active', 'finishing moves the plan to active');
  throws(() => api.shopScreen({ planId: 999999 }), 'shopping a missing plan is an error');
  throws(() => api.checkListItem({ listItemId: 999999 }), 'checking a missing line is an error');

  // A line the pantry covers is not shopping: it stays in the database for the
  // record but never reaches the aisle view.
  api.updateItem({ itemId: carrotId, stock: 10000 });
  api.saveShoppingList({ planId: plan.id });
  const covered = api.shopScreen({ planId: plan.id });
  assert(!covered.lines.some((l) => l.name === 'Carrot'), 'a fully covered line is not shown in the shop');
  eq(db.prepare('SELECT COUNT(*) AS n FROM mp_list_item WHERE plan_id = ?').get(plan.id).n, 3,
     'but it is still stored');
  api.updateItem({ itemId: carrotId, stock: null });
  api.saveShoppingList({ planId: plan.id });

  // --- archiving keeps history readable ---
  api.setMealArchived({ mealId: meal.id, archived: true });
  eq(api.mealsLibrary().meals.length, 0, 'an archived meal leaves the library');
  eq(api.planScreen({ planId: plan.id }).slots.length, 1, 'but the plan that used it still resolves');
  api.setMealArchived({ mealId: meal.id, archived: false });

  // --- deleting a plan takes its list with it ---
  api.deletePlan({ planId: plan.id });
  eq(db.prepare('SELECT COUNT(*) AS n FROM mp_list_item WHERE plan_id = ?').get(plan.id).n, 0,
     'deleting a plan cascades to its list items');
  eq(db.prepare('SELECT COUNT(*) AS n FROM mp_list_item_source').get().n, 0,
     'and to their sources');

  // --- resetAll clears the module too ---
  api.resetAll();
  for (const t of MP_TABLES_IN_FK_ORDER) {
    eq(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, `resetAll clears ${t}`);
  }
}

// ============================================================================

testUnits();
testMacros();
testShoppingList();
testCsv();

for (const engine of ['better-sqlite3', 'sql.js']) {
  await runEngineSuite(engine);
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nAll Meals module tests passed.');
