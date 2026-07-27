// Macro computation. Pure: takes plain ingredient rows and quantities, returns
// numbers. AD1 — nutrition is ALWAYS computed here from the ingredient table,
// never read from a generated payload and never written into a component.
//
// The rule that shapes this file: an ingredient whose macros cannot be
// computed is reported as unknown and excluded from the totals. It is never
// counted as zero. Zero and "I don't know" look identical in a total, and the
// difference is the whole point of checking a plan against a protein target.

import { toGrams } from './units.js';
import {
  MACRO_KEYS, MACRO_TOLERANCE, NUTRITION_BASIS_G, DEFAULT_MEALS_PER_DAY,
} from './constants.js';

const NUTRITION_COLUMN = {
  kcal: 'kcal_100g',
  protein: 'protein_100g',
  carb: 'carb_100g',
  fat: 'fat_100g',
  fibre: 'fibre_100g',
};

export function zeroMacros() {
  return { kcal: 0, protein: 0, carb: 0, fat: 0, fibre: 0 };
}

export function addMacros(a, b) {
  const out = {};
  for (const key of MACRO_KEYS) out[key] = (a[key] || 0) + (b[key] || 0);
  return out;
}

export function scaleMacros(m, factor) {
  const out = {};
  for (const key of MACRO_KEYS) out[key] = (m[key] || 0) * factor;
  return out;
}

function bridgeCtx(ingredient) {
  return {
    densityGPerMl: ingredient.density_g_per_ml,
    gramsPerPiece: ingredient.grams_per_piece,
  };
}

// Macros for one quantity of one ingredient.
// Returns { macros, grams, unknown, reason }. When unknown is true, macros is
// zeroed and the caller must surface the reason rather than absorb it.
export function ingredientMacros(ingredient, qty, unit) {
  if (!ingredient) {
    return { macros: zeroMacros(), grams: null, unknown: true, reason: 'ingredient not found' };
  }
  const grams = toGrams(qty, unit, bridgeCtx(ingredient));
  if (grams === null) {
    return {
      macros: zeroMacros(),
      grams: null,
      unknown: true,
      reason: `cannot convert ${qty} ${unit} to grams`,
    };
  }
  const missing = MACRO_KEYS.filter((key) => {
    const v = ingredient[NUTRITION_COLUMN[key]];
    return v === null || v === undefined || !Number.isFinite(Number(v));
  });
  // Partial nutrition is still unknown. A row with kcal but no fibre would
  // otherwise quietly drag the fibre total down and read as a failed target.
  if (missing.length) {
    return {
      macros: zeroMacros(),
      grams,
      unknown: true,
      reason: `no ${missing.join(', ')} recorded`,
    };
  }
  const factor = grams / NUTRITION_BASIS_G;
  const macros = {};
  for (const key of MACRO_KEYS) macros[key] = Number(ingredient[NUTRITION_COLUMN[key]]) * factor;
  return { macros, grams, unknown: false, reason: null };
}

// Macros for a whole meal at its base servings.
// items: [{ ingredient, qty, unit }] where ingredient is the items row.
export function mealMacros(items) {
  let total = zeroMacros();
  const unknowns = [];
  for (const { ingredient, qty, unit } of items) {
    const res = ingredientMacros(ingredient, qty, unit);
    if (res.unknown) {
      unknowns.push({
        ingredientId: ingredient ? ingredient.id : null,
        name: ingredient ? ingredient.canonical_name : 'unknown ingredient',
        reason: res.reason,
      });
      continue;
    }
    total = addMacros(total, res.macros);
  }
  return { total, unknowns, complete: unknowns.length === 0 };
}

// One target judged against one computed value.
export function evaluateTarget(key, actual, target) {
  const tolerance = MACRO_TOLERANCE[key];
  if (target === null || target === undefined || !Number.isFinite(Number(target))) {
    return { key, actual, target: null, pass: null, tolerance: null, detail: 'no target set' };
  }
  const t = Number(target);
  if (tolerance.kind === 'min') {
    return {
      key,
      actual,
      target: t,
      pass: actual >= t,
      tolerance: { kind: 'min' },
      detail: 'at or above target',
    };
  }
  const low = t * (1 - tolerance.pct);
  const high = t * (1 + tolerance.pct);
  return {
    key,
    actual,
    target: t,
    pass: actual >= low && actual <= high,
    tolerance: { kind: 'pct', pct: tolerance.pct, low, high },
    detail: `within ${Math.round(tolerance.pct * 100)}%`,
  };
}

export function evaluateAll(macros, targets) {
  return MACRO_KEYS.map((key) => evaluateTarget(key, macros[key] || 0, targets[key]));
}

function personTargets(person) {
  return {
    kcal: person.kcal_target,
    protein: person.protein_g,
    carb: person.carb_g,
    fat: person.fat_g,
    fibre: person.fibre_g,
  };
}

// The plan-level macro panel.
//
// slots:  [{ id, mealId, mealName, slot, servings, macros, unknowns }]
//         where macros is the whole meal at its base servings.
// people: mp_person rows.
//
// Denominators follow the spec's "Comparison basis": a serving is judged
// against target/mealsPerDay, and the week against target × days covered.
// Coverage is reported, not hidden — underplanning is the point (N4).
export function planMacroPanel({ slots, people, mealsPerDay = DEFAULT_MEALS_PER_DAY }) {
  const perSlot = [];
  let planTotal = zeroMacros();
  let totalServings = 0;
  const unknowns = [];

  for (const s of slots) {
    const servings = Number(s.servings) || 0;
    const baseServings = Number(s.baseServings) || 0;
    // Meal macros are recorded for base_servings; a slot cooked at different
    // servings scales proportionally.
    const perServing = baseServings > 0 ? scaleMacros(s.macros, 1 / baseServings) : zeroMacros();
    const slotTotal = scaleMacros(perServing, servings);
    perSlot.push({
      planSlotId: s.id,
      mealId: s.mealId,
      mealName: s.mealName,
      slot: s.slot,
      servings,
      perServing,
      total: slotTotal,
      complete: !s.unknowns || s.unknowns.length === 0,
    });
    planTotal = addMacros(planTotal, slotTotal);
    totalServings += servings;
    for (const u of s.unknowns || []) {
      unknowns.push({ ...u, mealName: s.mealName });
    }
  }

  const peopleCount = people.length || 1;
  const servingsPerPerson = totalServings / peopleCount;
  const daysCovered = mealsPerDay > 0 ? servingsPerPerson / mealsPerDay : 0;
  const avgPerServing = totalServings > 0 ? scaleMacros(planTotal, 1 / totalServings) : zeroMacros();
  const perPersonTotal = scaleMacros(planTotal, 1 / peopleCount);

  const byPerson = people.map((person) => {
    const targets = personTargets(person);
    const servingTargets = {};
    const weekTargets = {};
    for (const key of MACRO_KEYS) {
      const daily = targets[key];
      const hasTarget = daily !== null && daily !== undefined && Number.isFinite(Number(daily));
      servingTargets[key] = hasTarget && mealsPerDay > 0 ? Number(daily) / mealsPerDay : null;
      weekTargets[key] = hasTarget ? Number(daily) * daysCovered : null;
    }
    return {
      personId: person.id,
      name: person.name,
      perServing: evaluateAll(avgPerServing, servingTargets),
      perWeek: evaluateAll(perPersonTotal, weekTargets),
    };
  });

  return {
    perSlot,
    planTotal,
    avgPerServing,
    perPersonTotal,
    totalServings,
    servingsPerPerson,
    daysCovered,
    mealsPerDay,
    peopleCount,
    byPerson,
    unknowns,
    // A panel computed over incomplete data is not a pass, whatever the
    // numbers say. The UI must lead with this.
    complete: unknowns.length === 0,
  };
}
