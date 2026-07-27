// Drives the Meals screens in a real browser, on the standalone build, so the
// whole stack is exercised the way a phone would: sql.js in WebAssembly,
// IndexedDB persistence, no server anywhere.
//
// Everything here is a click or a typed value. The arithmetic is already
// covered by test-meals.mjs; what this proves is that a hand-built week
// actually reaches a correct shopping list through the UI, and survives a
// reload — the Phase 1 "done when".

import { execSync } from 'node:child_process';
import path from 'node:path';
import { launchBrowser, check, finish, waitFor } from './verify-lib.mjs';
import { startPagesServer } from './pages-server.mjs';

const BASE_PATH = '/restock/';

console.log('Building standalone target …');
execSync('npm run build:standalone', {
  env: { ...process.env, VITE_BASE: BASE_PATH },
  stdio: 'inherit',
});

const { server, port } = await startPagesServer({
  dir: path.resolve('dist-standalone'),
  base: BASE_PATH,
});
const BASE = `http://127.0.0.1:${port}${BASE_PATH}`;
console.log(`Serving at ${BASE}\n`);

const browser = await launchBrowser();
const pageErrors = [];

const ctx = await browser.newContext();
const page = await ctx.newPage();
page.on('pageerror', (err) => pageErrors.push(err.message));

await page.goto(BASE, { waitUntil: 'networkidle' });

// ---- first-run setup ----
await waitFor(async () => await page.locator('[data-testid="device-name-input"]').count());
await page.fill('[data-testid="device-name-input"]', 'Test phone');
await page.click('[data-testid="device-name-save"]');
await waitFor(async () => await page.locator('[data-testid="bottom-nav"]').count());
check(true, 'app boots to the shopping list');

// This build has no meals seed loaded, so it runs on Restock's own seeded
// items — which carry no nutrition and no store product. That is the harder
// case on purpose: it is what a real database looks like before the CSVs are
// filled in, and both degradation paths have to hold up in the UI.

// ---- Meals tab ----
await page.click('[data-testid="bottom-nav"] >> text=Meals');
await waitFor(async () => await page.locator('[data-testid="meals-plan-screen"]').count());
check(true, 'Meals tab opens the plan screen');
check(await page.locator('[data-testid="meals-subnav"]').count() === 1, 'sub-navigation is present');

// ---- Library: build a meal ----
await page.click('[data-testid="meals-subnav"] >> text=Library');
await waitFor(async () => await page.locator('[data-testid="meals-library-screen"]').count());

await page.click('[data-testid="meal-new"]');
await page.fill('[data-testid="meal-name"]', 'Tofu rice bowl');
await page.selectOption('[data-testid="meal-slot"]', 'dinner');
await page.fill('[data-testid="meal-servings"]', '4');
await page.click('[data-testid="meal-save"]');
await waitFor(async () => await page.locator('[data-testid="meal-card"]').count());
check(true, 'a meal can be created from the library screen');

// Open it and add ingredients.
await page.click('[data-testid="meal-card"] >> text=Tofu rice bowl');
await waitFor(async () => await page.locator('[data-testid="meal-item-ingredient"]').count());

async function addItem(name, qty, unit, role) {
  // Option labels carry a "(no nutrition)" suffix for ingredients that have
  // none, so match on the name and take the value.
  const value = await page.evaluate((n) => {
    const select = document.querySelector('[data-testid="meal-item-ingredient"]');
    const option = [...select.options].find((o) => o.textContent.startsWith(n));
    return option ? option.value : null;
  }, name);
  if (!value) throw new Error(`no ingredient option for "${name}"`);
  await page.selectOption('[data-testid="meal-item-ingredient"]', value);
  await page.fill('[data-testid="meal-item-qty"]', String(qty));
  await page.selectOption('[data-testid="meal-item-unit"]', unit);
  await page.selectOption('[data-testid="meal-item-role"]', role);
  await page.click('[data-testid="meal-item-add"]');
  await waitFor(async () =>
    (await page.locator('[data-testid="meal-item-row"]').allTextContents())
      .some((t) => t.includes(name)));
}

// Restock's own seed ships these items; nutrition is null on all of them,
// which is exactly the case the macro panel has to report rather than hide.
await addItem('Carrot', 300, 'g', 'veg');
await addItem('Tofu', 200, 'g', 'protein');
await addItem('Rice', 250, 'g', 'grain');
await addItem('Olive oil', 20, 'ml', 'flavour');

const rowCount = await page.locator('[data-testid="meal-item-row"]').count();
check(rowCount === 4, `meal has four ingredients (${rowCount})`);

// ---- editing an item in place ----
await page.locator('[data-testid="meal-item-edit-qty"]').first().fill('350');
await page.locator('[data-testid="meal-item-edit-qty"]').first().blur();
await waitFor(async () =>
  (await page.locator('[data-testid="meal-card"]').first().innerText()).includes('350 g'));
check(true, 'an item quantity can be corrected without deleting the row');

await page.locator('[data-testid="meal-item-edit-role"]').first().selectOption('other');
await waitFor(async () =>
  (await page.locator('[data-testid="meal-card"]').first().innerText()).includes('no veg'));
check(true, 'changing a role is reflected in the missing-role warning');
await page.locator('[data-testid="meal-item-edit-role"]').first().selectOption('veg');
await waitFor(async () =>
  !(await page.locator('[data-testid="meal-card"]').first().innerText()).includes('no veg'));

// ---- renaming and re-serving a meal ----
await page.click('[data-testid="meal-edit"]');
await waitFor(async () => await page.locator('[data-testid="meal-edit-name"]').count());
await page.fill('[data-testid="meal-edit-name"]', 'Tofu rice bowl v2');
await page.fill('[data-testid="meal-edit-servings"]', '2');
await page.click('[data-testid="meal-edit-save"]');
await waitFor(async () =>
  (await page.locator('[data-testid="meal-card"]').first().innerText()).includes('Tofu rice bowl v2'));
check(true, 'a meal can be renamed');
check((await page.locator('[data-testid="meal-card"]').first().innerText()).includes('serves 2'),
      'and its base servings changed');

// Put base servings back to 4, both to prove the edit round-trips and to give
// the plan below a round number to scale from.
await page.click('[data-testid="meal-edit"]');
await waitFor(async () => await page.locator('[data-testid="meal-edit-servings"]').count());
await page.fill('[data-testid="meal-edit-servings"]', '4');
await page.click('[data-testid="meal-edit-save"]');
await waitFor(async () =>
  (await page.locator('[data-testid="meal-card"]').first().innerText()).includes('serves 4'));
check(true, 'the base servings edit round-trips');

const cardText = await page.locator('[data-testid="meal-card"]').first().innerText();
check(!/no veg|no protein|no grain|no flavour/.test(cardText),
      'all four required roles are filled, so no role warning');

// ---- Profiles ----
await page.click('[data-testid="meals-subnav"] >> text=Profiles');
await waitFor(async () => await page.locator('[data-testid="meals-profiles-screen"]').count());
await page.fill('[data-testid="person-name"]', 'A');
await page.click('[data-testid="person-add"]');
await waitFor(async () => await page.locator('[data-testid="person-card"]').count());
await page.fill('[data-testid="target-kcalTarget"]', '2100');
await page.fill('[data-testid="target-proteinG"]', '120');
await page.fill('[data-testid="target-carbG"]', '250');
await page.fill('[data-testid="target-fatG"]', '70');
await page.fill('[data-testid="target-fibreG"]', '30');
await page.click('[data-testid="person-save"]');
check(true, 'a profile with all five targets can be saved');

// ---- Plan ----
await page.click('[data-testid="meals-subnav"] >> text=Plan');
await waitFor(async () => await page.locator('[data-testid="meals-plan-screen"]').count());
await page.click('[data-testid="plan-create"]');
await waitFor(async () => await page.locator('[data-testid="plan-add-meal"]').count());
check(true, 'a week can be started');

await page.selectOption('[data-testid="plan-add-meal"]', { label: 'dinner — Tofu rice bowl v2' });
await page.click('[data-testid="plan-add-confirm"]');
await waitFor(async () => await page.locator('[data-testid="plan-slot"]').count());
check(true, 'a meal from the library lands in the week');

// No day-of-week anywhere in the UI (F9).
const planText = await page.locator('[data-testid="meals-plan-screen"]').innerText();
check(!/Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday/.test(planText),
      'the plan screen assigns no days');

// ---- macro panel ----
check(await page.locator('[data-testid="macro-panel"]').count() === 1, 'the macro panel renders');
const targetRows = await page.locator('[data-testid="target-row"]').count();
check(targetRows === 5, `five targets are judged (${targetRows})`);
const coverage = await page.locator('[data-testid="macro-coverage"]').innerText();
check(/covers/.test(coverage), `coverage is stated: "${coverage.replace(/\s+/g, ' ').trim()}"`);

// Restock's seeded items carry no nutrition, so the panel must say the totals
// are incomplete rather than show a confident zero.
check(await page.locator('[data-testid="macro-incomplete"]').count() === 1,
      'incomplete nutrition is reported, not shown as zero');

await page.click('[data-testid="macro-view-perWeek"]');
check(await page.locator('[data-testid="target-row"]').count() === 5,
      'the per-week view judges the same five targets');

// ---- shopping list ----
check(await page.locator('[data-testid="shopping-list"]').count() === 1, 'the shopping list renders');
const lines = await page.locator('[data-testid="list-line"]').allTextContents();
check(lines.length === 4, `four lines on the list (${lines.length})`);
check(lines.every((l) => /Tofu rice bowl v2/.test(l)),
      'every line names the meal that put it there');

// Nothing is mapped to a store product here, so everything is Unmapped and
// carries the raw quantity — the degradation path, working.
// Section headers are uppercased in CSS, and innerText returns them rendered.
const listText = await page.locator('[data-testid="shopping-list"]').innerText();
check(/unmapped/i.test(listText), 'unmapped ingredients are grouped rather than dropped');

// ---- servings drive quantities ----
// Carrot is 350 g for a meal of 4, so cooking it for 8 needs 700 g.
await page.fill('[data-testid="slot-servings"]', '8');
await page.locator('[data-testid="slot-servings"]').blur();
await waitFor(async () =>
  (await page.locator('[data-testid="shopping-list"]').innerText()).includes('700 g'));
check(true, 'doubling the servings doubles the quantities (350 g carrot becomes 700 g)');

// ---- survives a reload ----
await page.reload({ waitUntil: 'networkidle' });
await page.goto(BASE + 'meals', { waitUntil: 'networkidle' });
await waitFor(async () => await page.locator('[data-testid="plan-slot"]').count());
const afterReload = await page.locator('[data-testid="shopping-list"]').innerText();
check(/700 g/.test(afterReload), 'the plan and its list survive a reload');

// ---- seed import: the only route into the phone build's database ----
// Everything above ran on unmapped ingredients with no nutrition. Loading the
// CSVs is what turns that into a real list, so the same plan is re-checked
// afterwards to prove the data actually flows through.
await page.click('[data-testid="meals-subnav"] >> text=Library');
await waitFor(async () => await page.locator('[data-testid="seed-import"]').count());
await page.click('[data-testid="seed-import"] >> text=Ingredient data');
await waitFor(async () => await page.locator('[data-testid="seed-import-run"]').count());

await page.setInputFiles('[data-testid="seed-sections-file"]', {
  name: 'sections.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from([
    'store,section,sort_order',
    'Bio-Planet,Fruit & vegetables,10',
    'Bio-Planet,Refrigerated,20',
    'Bio-Planet,Dry goods,30',
  ].join('\n')),
});
await page.setInputFiles('[data-testid="seed-ingredients-file"]', {
  name: 'ingredients.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from([
    'name,category,default_unit,kcal_100g,protein_100g,carb_100g,fat_100g,fibre_100g,density_g_per_ml,grams_per_piece,nutrition_source,store,section,pack_size,pack_unit,price_cents',
    'Carrot,Vegetables,g,41,0.9,9.6,0.2,2.8,,,pack,Bio-Planet,Fruit & vegetables,500,g,149',
    'Tofu,Protein,g,144,15.8,1.9,8.7,2.3,,,pack,Bio-Planet,Refrigerated,200,g,229',
    'Rice,Grains & staples,g,356,7.5,78,0.9,1.4,,,pack,Bio-Planet,Dry goods,1,kg,249',
    'Olive oil,Grains & staples,ml,884,0,0,100,0,0.91,,pack,Bio-Planet,Dry goods,500,ml,699',
  ].join('\n')),
});
await page.click('[data-testid="seed-import-run"]');
await waitFor(async () => await page.locator('[data-testid="seed-import-result"]').count());
const seedResult = await page.locator('[data-testid="seed-import-result"]').innerText();
check(/Sections: 3 added/.test(seedResult), 'sections import in the browser, with no Node script');
check(/Pack mappings: 4/.test(seedResult), 'four pack mappings imported');
check(await page.locator('[data-testid="seed-import-error"]').count() === 0, 'a good import reports no error');

// A malformed file must name the line rather than fail silently.
await page.setInputFiles('[data-testid="seed-sections-file"]', {
  name: 'sections.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from('store,section,sort_order\nBio-Planet,Broken\n'),
});
await page.click('[data-testid="seed-import-run"]');
await waitFor(async () => await page.locator('[data-testid="seed-import-error"]').count());
const seedError = await page.locator('[data-testid="seed-import-error"]').innerText();
check(/line 2/.test(seedError), `a malformed CSV names the offending line: "${seedError.trim()}"`);

// ---- the same plan, now that the data is real ----
await page.click('[data-testid="meals-subnav"] >> text=Plan');
await waitFor(async () => await page.locator('[data-testid="plan-slot"]').count());

check(await page.locator('[data-testid="macro-incomplete"]').count() === 0,
      'with nutrition loaded, the macro panel is no longer incomplete');

const seededList = await page.locator('[data-testid="shopping-list"]').innerText();
check(!/unmapped/i.test(seededList), 'with packs mapped, nothing is left unmapped');
check(/fruit & vegetables/i.test(seededList) && /dry goods/i.test(seededList),
      'lines are grouped under the imported aisle names');
// 700 g of carrot in 500 g packs is 2 packs.
check(/2 × 500 g/.test(seededList), '700 g of carrot rounds up to two 500 g packs');

// ---- removing a slot empties the list ----
await page.click('[data-testid="slot-remove"]');
await waitFor(async () => await page.locator('[data-testid="plan-slot"]').count() === 0);
check(await page.locator('[data-testid="list-line"]').count() === 0,
      'removing the last meal empties the shopping list');

check(pageErrors.length === 0, `no uncaught page errors (${pageErrors.length})`);
if (pageErrors.length) console.error(pageErrors);

await browser.close();
server.close();
finish('verify-meals-ui');
