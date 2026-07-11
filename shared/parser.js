// WhatsApp paste parser (F6). Deterministic rules plus learned aliases only —
// no AI, no network. Produces preview rows; nothing is committed here.

import { normalize, levenshtein } from './normalize.js';
import { FUZZY_MAX_DISTANCE, BUNDLE_TOKEN_RE } from './constants.js';

// WhatsApp message prefixes, tolerated shapes:
//   "[HH:MM, D/M/YYYY] Name: "
//   "[D/M/YYYY, HH:MM(:SS)] Name: "
//   "D/M/YYYY, HH:MM - Name: "
// Unmatched prefixes are left in place.
const WA_PREFIXES = [
  /^\[\d{1,2}:\d{2}(?::\d{2})?,\s*\d{1,2}\/\d{1,2}\/\d{2,4}\]\s*[^:\n]{0,60}:\s*/,
  /^\[\d{1,2}\/\d{1,2}\/\d{2,4},\s*\d{1,2}:\d{2}(?::\d{2})?\]\s*[^:\n]{0,60}:\s*/,
  /^\d{1,2}\/\d{1,2}\/\d{2,4},\s*\d{1,2}:\d{2}(?::\d{2})?\s*-\s*[^:\n]{0,60}:\s*/,
];

export function stripWhatsAppPrefix(line) {
  for (const re of WA_PREFIXES) {
    const m = line.match(re);
    if (m) return line.slice(m[0].length);
  }
  return line;
}

export function findBundleToken(text) {
  const m = String(text || '').match(BUNDLE_TOKEN_RE);
  return m ? m[0] : null;
}

// Store lines may carry trailing decorations like ":::" or ":".
function stripStoreDecorations(text) {
  return text.replace(/[\s:*_.~-]+$/, '');
}

const QTY_SEGMENT_RE = /^(\d+(?:[.,]\d+)?)(?:\s+(.+))?$/;

// Parse one already-prefix-stripped line into name/qty/unit/note/checkFirst.
export function parseItemLine(line, unitWords) {
  let text = line.trim();
  let checkFirst = false;
  if (/\?\s*$/.test(text)) {
    checkFirst = true;
    text = text.replace(/\s*\?\s*$/, '');
  }

  const segments = text.split(/\s*-\s*/).map((s) => s.trim()).filter(Boolean);
  if (segments.length === 0) return null;

  const name = segments[0];
  let qty = 1;
  let unit = null;
  const noteParts = [];
  let qtyFound = false;

  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    const m = !qtyFound && seg.match(QTY_SEGMENT_RE);
    if (m) {
      qtyFound = true;
      qty = parseFloat(m[1].replace(',', '.'));
      const rest = (m[2] || '').trim();
      if (rest) {
        const words = rest.split(/\s+/);
        if (unitWords.includes(normalize(words[0]))) {
          unit = normalize(words[0]);
          const remainder = words.slice(1).join(' ');
          if (remainder) noteParts.push(remainder);
        } else {
          noteParts.push(rest);
        }
      }
    } else {
      noteParts.push(seg);
    }
  }

  return {
    name,
    qty,
    unit,
    note: noteParts.length ? noteParts.join(', ') : null,
    checkFirst,
  };
}

/**
 * Parse pasted text into preview rows.
 * ctx = {
 *   unitWords: [..normalized..],
 *   ignoreList: [..normalized names..],
 *   stores: [{id, name, normalized: [name + aliases, normalized]}],
 *   itemLookup: Map<normalizedNameOrAlias, {id, name}>,
 *   fuzzyCandidates: [{id, name, normalized}]   // canonical names + aliases
 * }
 * Row kinds: 'store' | 'item' | 'ignored' | 'empty-skipped internally'.
 * Item row resolution: 'matched' | 'suggested' | 'unresolved'.
 */
export function parsePaste(text, ctx) {
  const rows = [];
  let store = null;

  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const stripped = stripWhatsAppPrefix(rawLine).trim();
    if (!stripped) continue;

    // Store context line?
    const storeCandidate = normalize(stripStoreDecorations(stripped));
    const matchedStore = storeCandidate
      ? ctx.stores.find((s) => s.normalized.includes(storeCandidate))
      : null;
    if (matchedStore) {
      store = { id: matchedStore.id, name: matchedStore.name };
      rows.push({ kind: 'store', raw: rawLine, storeId: matchedStore.id, storeName: matchedStore.name });
      continue;
    }

    const parsed = parseItemLine(stripped, ctx.unitWords);
    if (!parsed) continue;

    const normName = normalize(parsed.name);

    if (ctx.ignoreList.includes(normName)) {
      rows.push({ kind: 'ignored', raw: rawLine, name: parsed.name });
      continue;
    }

    const row = {
      kind: 'item',
      raw: rawLine,
      name: parsed.name,
      qty: parsed.qty,
      unit: parsed.unit,
      note: parsed.note,
      checkFirst: parsed.checkFirst,
      resolution: 'unresolved',
      itemId: null,
      itemName: null,
    };

    const exact = ctx.itemLookup.get(normName);
    if (exact) {
      row.resolution = 'matched';
      row.itemId = exact.id;
      row.itemName = exact.name;
    } else {
      let best = null;
      for (const cand of ctx.fuzzyCandidates) {
        const d = levenshtein(normName, cand.normalized, FUZZY_MAX_DISTANCE);
        if (d <= FUZZY_MAX_DISTANCE && (!best || d < best.distance)) {
          best = { id: cand.id, name: cand.name, distance: d };
          if (d === 1) break; // cannot beat distance 1 meaningfully (0 = exact, handled)
        }
      }
      if (best) {
        row.resolution = 'suggested';
        row.itemId = best.id;
        row.itemName = best.name;
        row.distance = best.distance;
      }
    }
    rows.push(row);
  }

  return { rows, store };
}
