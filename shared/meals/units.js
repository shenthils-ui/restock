// Unit conversion for the Meals module. Pure: no db, no io, no state.
//
// Five canonical units, in three dimensions:
//   mass    g, kg      (base: g)
//   volume  ml, l      (base: ml)
//   count   piece      (base: piece)
//
// Plus one pseudo-unit, `pack`, for quantities recorded as "2 packs". A pack
// is not a unit — it is whatever the shop decided — so it converts to nothing
// until someone supplies the pack size. That is a caller's job, and the caller
// has the store_product row that answers it.
//
// Crossing dimensions needs an explicit bridge on the ingredient:
// density_g_per_ml for volume to mass, grams_per_piece for count to mass.
// Missing a bridge returns null. It never guesses, and it never falls back to
// treating one millilitre as one gram, which is right for water and wrong for
// everything else in the shop.

export const GRAM = 'g';
export const MILLILITRE = 'ml';
export const PIECE = 'piece';
export const PACK = 'pack';

export const MASS = 'mass';
export const VOLUME = 'volume';
export const COUNT = 'count';
export const PACK_DIM = 'pack';

// perBase: how many base units one of this unit is worth.
const UNITS = {
  g: { dim: MASS, perBase: 1 },
  kg: { dim: MASS, perBase: 1000 },
  ml: { dim: VOLUME, perBase: 1 },
  l: { dim: VOLUME, perBase: 1000 },
  piece: { dim: COUNT, perBase: 1 },
  pack: { dim: PACK_DIM, perBase: 1 },
};

export const CANONICAL_UNITS = [GRAM, 'kg', MILLILITRE, 'l', PIECE];

// Spellings accepted from CSVs, the UI and Restock's existing default_unit
// values. Restock ships 'pcs' and 'bunch' in DEFAULT_UNIT_WORDS, so both have
// to land somewhere sensible: 'pcs' is a count, 'bunch'/'box' are containers
// and share the pack treatment.
const ALIASES = {
  g: GRAM, gr: GRAM, gram: GRAM, grams: GRAM, gramme: GRAM, grammes: GRAM,
  kg: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  ml: MILLILITRE, milliliter: MILLILITRE, millilitre: MILLILITRE,
  milliliters: MILLILITRE, millilitres: MILLILITRE,
  l: 'l', liter: 'l', litre: 'l', liters: 'l', litres: 'l',
  piece: PIECE, pieces: PIECE, pc: PIECE, pcs: PIECE, stuk: PIECE, stuks: PIECE,
  x: PIECE, unit: PIECE, units: PIECE,
  pack: PACK, packs: PACK, packet: PACK, packets: PACK,
  box: PACK, boxes: PACK, bunch: PACK, bunches: PACK, bag: PACK, bags: PACK,
};

// Returns a canonical unit name, or null for something unrecognised. Null is a
// real answer here and callers are expected to surface it.
export function canonicalUnit(unit) {
  if (unit == null) return null;
  const key = String(unit).trim().toLowerCase().replace(/\.$/, '');
  if (!key) return null;
  return ALIASES[key] || (UNITS[key] ? key : null);
}

export function dimensionOf(unit) {
  const c = canonicalUnit(unit);
  return c ? UNITS[c].dim : null;
}

export function isCanonicalUnit(unit) {
  return canonicalUnit(unit) !== null;
}

// ctx carries the ingredient's bridges and, where the caller knows it, the
// pack it is sold in: { densityGPerMl, gramsPerPiece, packSize, packUnit }.
function packToBase(qty, ctx) {
  const size = Number(ctx.packSize);
  const unit = canonicalUnit(ctx.packUnit);
  if (!Number.isFinite(size) || size <= 0 || !unit || unit === PACK) return null;
  return { qty: qty * size, unit };
}

// Everything reduces to grams, because nutrition is stored per 100 g and the
// shopping list has to add a 500 g bag to a 1 kg one.
export function toGrams(qty, unit, ctx = {}) {
  const c = canonicalUnit(unit);
  if (c === null || !Number.isFinite(qty)) return null;
  const { dim, perBase } = UNITS[c];
  if (dim === MASS) return qty * perBase;
  if (dim === VOLUME) {
    const density = Number(ctx.densityGPerMl);
    if (!Number.isFinite(density) || density <= 0) return null;
    return qty * perBase * density;
  }
  if (dim === COUNT) {
    const gpp = Number(ctx.gramsPerPiece);
    if (!Number.isFinite(gpp) || gpp <= 0) return null;
    return qty * gpp;
  }
  const resolved = packToBase(qty, ctx);
  return resolved ? toGrams(resolved.qty, resolved.unit, ctx) : null;
}

function fromGrams(grams, unit, ctx = {}) {
  const c = canonicalUnit(unit);
  if (c === null || !Number.isFinite(grams)) return null;
  const { dim, perBase } = UNITS[c];
  if (dim === MASS) return grams / perBase;
  if (dim === VOLUME) {
    const density = Number(ctx.densityGPerMl);
    if (!Number.isFinite(density) || density <= 0) return null;
    return grams / density / perBase;
  }
  if (dim === COUNT) {
    const gpp = Number(ctx.gramsPerPiece);
    if (!Number.isFinite(gpp) || gpp <= 0) return null;
    return grams / gpp;
  }
  const resolved = packToBase(1, ctx);
  if (!resolved) return null;
  const gramsPerPack = toGrams(resolved.qty, resolved.unit, ctx);
  return gramsPerPack ? grams / gramsPerPack : null;
}

// Convert qty between two units, returning null when no bridge exists.
export function convert(qty, fromUnit, toUnit, ctx = {}) {
  const from = canonicalUnit(fromUnit);
  const to = canonicalUnit(toUnit);
  if (from === null || to === null || !Number.isFinite(qty)) return null;
  if (from === to) return qty;

  const fromDim = UNITS[from].dim;
  const toDim = UNITS[to].dim;
  // Same dimension is exact and needs no bridge: kg to g, l to ml.
  if (fromDim === toDim && fromDim !== PACK_DIM) {
    return qty * UNITS[from].perBase / UNITS[to].perBase;
  }
  const grams = toGrams(qty, from, ctx);
  if (grams === null) return null;
  return fromGrams(grams, to, ctx);
}

// Why a conversion failed, phrased for someone editing a CSV rather than
// reading a stack trace. Returns null when the conversion would succeed.
export function conversionProblem(fromUnit, toUnit, ctx = {}) {
  const from = canonicalUnit(fromUnit);
  const to = canonicalUnit(toUnit);
  if (from === null) return `unknown unit "${fromUnit}"`;
  if (to === null) return `unknown unit "${toUnit}"`;
  if (convert(1, from, to, ctx) !== null) return null;

  const dims = [UNITS[from].dim, UNITS[to].dim];
  if (dims.includes(PACK_DIM)) return 'no pack size is mapped for this ingredient';
  if (dims.includes(VOLUME) && !(Number(ctx.densityGPerMl) > 0)) {
    return 'needs density_g_per_ml to convert between volume and weight';
  }
  if (dims.includes(COUNT) && !(Number(ctx.gramsPerPiece) > 0)) {
    return 'needs grams_per_piece to convert between pieces and weight';
  }
  return `cannot convert ${from} to ${to}`;
}

// Display helper: 1500 g reads better as 1.5 kg, 0.5 l as 500 ml. Only ever
// changes presentation, never what is stored or compared.
export function humanQty(qty, unit) {
  const c = canonicalUnit(unit) || unit;
  let q = qty;
  let u = c;
  if (c === GRAM && Math.abs(q) >= 1000) { q = q / 1000; u = 'kg'; }
  else if (c === MILLILITRE && Math.abs(q) >= 1000) { q = q / 1000; u = 'l'; }
  else if (c === 'kg' && Math.abs(q) < 1) { q = q * 1000; u = GRAM; }
  else if (c === 'l' && Math.abs(q) < 1) { q = q * 1000; u = MILLILITRE; }

  const rounded = Math.round(q * 100) / 100;
  const text = Number.isInteger(rounded) ? String(rounded) : String(rounded);
  if (u === PIECE) return `${text}×`;
  if (u === PACK) return `${text} pack${Math.abs(rounded) === 1 ? '' : 's'}`;
  return `${text} ${u}`;
}
