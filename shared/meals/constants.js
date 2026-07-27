// Meals module constants. Single source of truth; do not inline these values.

export const SLOTS = ['breakfast', 'lunch', 'dinner'];
export const ROLES = ['veg', 'protein', 'grain', 'flavour', 'other'];
export const REQUIRED_ROLES = ['veg', 'protein', 'grain', 'flavour']; // spec F2
export const ITEMS_PER_MEAL = [4, 7]; // spec F2, inclusive

export const MACRO_KEYS = ['kcal', 'protein', 'carb', 'fat', 'fibre'];

// Tolerance per target, from spec section 5 rule 5. `min` means at or above
// target; `pct` means within that fraction either side.
export const MACRO_TOLERANCE = {
  kcal: { kind: 'pct', pct: 0.15 },
  protein: { kind: 'min' },
  carb: { kind: 'pct', pct: 0.25 },
  fat: { kind: 'pct', pct: 0.25 },
  fibre: { kind: 'min' },
};

export const MACRO_LABELS = {
  kcal: 'Calories',
  protein: 'Protein',
  carb: 'Carbs',
  fat: 'Fat',
  fibre: 'Fibre',
};

export const MACRO_UNITS = { kcal: 'kcal', protein: 'g', carb: 'g', fat: 'g', fibre: 'g' };

// How a daily target is split across meals when judging a single serving.
// Stored in meta so it can be changed without a migration.
export const DEFAULT_MEALS_PER_DAY = 3;
export const META_MEALS_PER_DAY = 'mp_meals_per_day';

// Nutrition is per 100 g.
export const NUTRITION_BASIS_G = 100;

// Guards float noise when rounding up to whole packs. Needing exactly 400 g of
// something sold in 200 g packs must buy 2, not 3, even after the arithmetic
// that produced 400 leaves it at 400.00000000000006.
export const PACK_EPSILON = 1e-9;

// Ingredients with no store_product land here, at the end of the list, rather
// than failing generation.
export const UNMAPPED_SECTION_NAME = 'Unmapped';
export const UNMAPPED_SORT_ORDER = Number.MAX_SAFE_INTEGER;
