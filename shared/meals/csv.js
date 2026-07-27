// Minimal CSV reader for the hand-edited seed files. Deliberately not a
// dependency: the input is two files a human types, and the failure mode that
// matters is a bad row being reported clearly, not exotic dialect support.
//
// Handles: quoted fields, embedded commas, doubled quotes ("" inside a quoted
// field), CRLF, a trailing newline, and blank lines. Does not handle embedded
// newlines inside quoted fields — the seed format has no use for them, and
// silently accepting one would make a row-number in an error message a lie.

export function parseCsv(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim() !== '');
  if (!lines.length) return { header: [], rows: [] };

  const header = splitLine(lines[0]).map((h) => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const values = splitLine(lines[i]);
    if (values.length !== header.length) {
      throw new Error(
        `CSV line ${i + 1}: expected ${header.length} columns, found ${values.length}`
      );
    }
    const row = {};
    header.forEach((key, idx) => { row[key] = values[idx].trim(); });
    row.__line = i + 1; // for error messages that point at the file
    rows.push(row);
  }
  return { header, rows };
}

function splitLine(line) {
  const out = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { field += '"'; i++; } // escaped quote
        else quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      out.push(field);
      field = '';
    } else {
      field += ch;
    }
  }
  out.push(field);
  return out;
}

// Empty cell means "not stated", which is not the same as zero. A nutrition
// column left blank must stay null so it reports as unknown rather than
// claiming the ingredient has no protein.
export function optionalNumber(row, key) {
  const raw = row[key];
  if (raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`CSV line ${row.__line}: ${key} is not a number: "${raw}"`);
  }
  return n;
}

export function optionalText(row, key) {
  const raw = row[key];
  return raw === undefined || raw === '' ? null : raw;
}

export function requiredText(row, key) {
  const raw = optionalText(row, key);
  if (raw === null) throw new Error(`CSV line ${row.__line}: ${key} is required`);
  return raw;
}
