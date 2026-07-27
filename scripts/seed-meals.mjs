// Loads seed/sections.csv and seed/ingredients.csv into the server build's
// database. Safe to re-run: rows are matched by name and updated in place.
//
//   npm run seed:meals
//   npm run seed:meals -- --db path/to/restock.db
//
// The standalone PWA keeps its database in the browser, out of reach of a
// Node script. Load the same two files there through Meals -> Library ->
// Ingredient data, which runs this exact loader.

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb } from '../shared/schema.js';
import { seedMeals } from '../shared/meals/seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : null;
}

const DATA_DIR = arg('data-dir') || process.env.RESTOCK_DATA_DIR || path.join(ROOT, 'data');
const DB_PATH = arg('db') || path.join(DATA_DIR, 'restock.db');
const SEED_DIR = arg('seed-dir') || path.join(ROOT, 'seed');

const sectionsPath = path.join(SEED_DIR, 'sections.csv');
const ingredientsPath = path.join(SEED_DIR, 'ingredients.csv');

for (const p of [sectionsPath, ingredientsPath]) {
  if (!fs.existsSync(p)) {
    console.error(`Missing seed file: ${p}`);
    process.exit(1);
  }
}

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
initDb(db); // creates or migrates, so seeding a fresh checkout works

let result;
try {
  result = seedMeals(db, {
    sectionsCsv: fs.readFileSync(sectionsPath, 'utf8'),
    ingredientsCsv: fs.readFileSync(ingredientsPath, 'utf8'),
  });
} catch (err) {
  // A bad CSV is the expected failure here and the message names the line.
  console.error(`\nSeed failed: ${err.message}\n`);
  process.exit(1);
}

const { sections, ingredients } = result;
console.log('');
console.log(`  Database:    ${DB_PATH}`);
console.log(`  Sections:    ${sections.created} created, ${sections.updated} updated  (${sections.stores.join(', ')})`);
console.log(`  Ingredients: ${ingredients.created} created, ${ingredients.updated} updated`);
console.log(`  Pack mappings: ${ingredients.products}`);

if (ingredients.warnings.length) {
  console.log('');
  console.log('  Warnings:');
  for (const w of ingredients.warnings) console.log(`    - ${w}`);
}
console.log('');
db.close();
