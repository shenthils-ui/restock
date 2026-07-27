// Phase 2 acceptance test, written before the feature.
//
// Section 6: "Done when: the full list can be worked through in airplane mode
// and state survives a reload."
//
// That sentence is the whole test. It runs on the standalone PWA because that
// is the build that can honour it — the server build is a thin client and
// cannot reach the laptop from inside a shop. The browser is put genuinely
// offline (no service worker fallback to a live server, no requests at all)
// before a single item is checked, and it stays offline across a reload.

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
const context = await browser.newContext();
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(err.message));

const SECTIONS_CSV = [
  'store,section,sort_order',
  'Bio-Planet,Fruit & vegetables,10',
  'Bio-Planet,Refrigerated,20',
  'Bio-Planet,Dry goods,30',
].join('\n');

const INGREDIENTS_CSV = [
  'name,category,default_unit,kcal_100g,protein_100g,carb_100g,fat_100g,fibre_100g,density_g_per_ml,grams_per_piece,nutrition_source,store,section,pack_size,pack_unit,price_cents',
  'Carrot,Vegetables,g,41,0.9,9.6,0.2,2.8,,,pack,Bio-Planet,Fruit & vegetables,500,g,149',
  'Spinach,Vegetables,g,23,2.9,1.1,0.4,2.2,,,pack,Bio-Planet,Fruit & vegetables,300,g,199',
  'Tofu,Protein,g,144,15.8,1.9,8.7,2.3,,,pack,Bio-Planet,Refrigerated,200,g,229',
  'Rice,Grains & staples,g,356,7.5,78,0.9,1.4,,,pack,Bio-Planet,Dry goods,1,kg,249',
  'Olive oil,Grains & staples,ml,884,0,0,100,0,0.91,,pack,Bio-Planet,Dry goods,500,ml,699',
].join('\n');

// ---------------------------------------------------------------- setup ----
// All of this is Phase 0 and 1 ground already covered elsewhere; it exists
// here only to produce a list worth shopping.
await page.goto(BASE, { waitUntil: 'networkidle' });
await waitFor(async () => await page.locator('[data-testid="device-name-input"]').count());
await page.fill('[data-testid="device-name-input"]', "Anna's phone");
await page.click('[data-testid="device-name-save"]');
await waitFor(async () => await page.locator('[data-testid="bottom-nav"]').count());

await page.click('[data-testid="bottom-nav"] >> text=Meals');
await page.click('[data-testid="meals-subnav"] >> text=Library');
await waitFor(async () => await page.locator('[data-testid="seed-import"]').count());
await page.click('[data-testid="seed-import"] >> text=Ingredient data');
await waitFor(async () => await page.locator('[data-testid="seed-import-run"]').count());
await page.setInputFiles('[data-testid="seed-sections-file"]',
  { name: 'sections.csv', mimeType: 'text/csv', buffer: Buffer.from(SECTIONS_CSV) });
await page.setInputFiles('[data-testid="seed-ingredients-file"]',
  { name: 'ingredients.csv', mimeType: 'text/csv', buffer: Buffer.from(INGREDIENTS_CSV) });
await page.click('[data-testid="seed-import-run"]');
await waitFor(async () => await page.locator('[data-testid="seed-import-result"]').count());

async function optionValue(testid, label) {
  return page.evaluate(({ testid, label }) => {
    const select = document.querySelector(`[data-testid="${testid}"]`);
    const option = [...select.options].find((o) => o.textContent.startsWith(label));
    return option ? option.value : null;
  }, { testid, label });
}

async function buildMeal(name, items) {
  await page.click('[data-testid="meal-new"]');
  await page.fill('[data-testid="meal-name"]', name);
  await page.selectOption('[data-testid="meal-slot"]', 'dinner');
  await page.fill('[data-testid="meal-servings"]', '4');
  await page.click('[data-testid="meal-save"]');
  await waitFor(async () =>
    (await page.locator('[data-testid="meal-card"]').allTextContents()).some((t) => t.includes(name)));
  await page.click(`[data-testid="meal-card"] >> text=${name}`);
  await waitFor(async () => await page.locator('[data-testid="meal-item-ingredient"]').count());
  for (const [ingredient, qty, unit, role] of items) {
    await page.selectOption('[data-testid="meal-item-ingredient"]',
      await optionValue('meal-item-ingredient', ingredient));
    await page.fill('[data-testid="meal-item-qty"]', String(qty));
    await page.selectOption('[data-testid="meal-item-unit"]', unit);
    await page.selectOption('[data-testid="meal-item-role"]', role);
    await page.click('[data-testid="meal-item-add"]');
    await waitFor(async () =>
      (await page.locator('[data-testid="meal-item-row"]').allTextContents())
        .some((t) => t.includes(ingredient)));
  }
  // Collapse so the next meal's controls are unambiguous.
  await page.click(`[data-testid="meal-card"] >> text=${name}`);
}

await buildMeal('Tofu rice bowl', [
  ['Carrot', 300, 'g', 'veg'],
  ['Tofu', 200, 'g', 'protein'],
  ['Rice', 250, 'g', 'grain'],
  ['Olive oil', 20, 'ml', 'flavour'],
]);
await buildMeal('Spinach rice', [
  ['Spinach', 400, 'g', 'veg'],
  ['Tofu', 150, 'g', 'protein'],
  ['Rice', 200, 'g', 'grain'],
  ['Olive oil', 15, 'ml', 'flavour'],
]);

await page.click('[data-testid="meals-subnav"] >> text=Plan');
await waitFor(async () => await page.locator('[data-testid="plan-create"]').count());
await page.click('[data-testid="plan-create"]');
await waitFor(async () => await page.locator('[data-testid="plan-add-meal"]').count());
let expectedSlots = 0;
for (const label of ['dinner — Tofu rice bowl', 'dinner — Spinach rice']) {
  await page.selectOption('[data-testid="plan-add-meal"]', { label });
  await page.click('[data-testid="plan-add-confirm"]');
  expectedSlots += 1;
  // Each add re-renders the whole screen; queueing the next one before that
  // lands loses it.
  await waitFor(async () =>
    await page.locator('[data-testid="plan-slot"]').count() === expectedSlots);
}
check(true, 'a two-meal week is planned');

// ------------------------------------------------------------ shop mode ----
await page.click('[data-testid="start-shopping"]');
await waitFor(async () => await page.locator('[data-testid="shop-screen"]').count());
check(true, 'shopping can be started from the plan');

// "Nothing else on screen": the app's bottom navigation must be gone.
check(await page.locator('[data-testid="bottom-nav"]').count() === 0,
      'the in-store view has no navigation chrome');

const rowCount = await page.locator('[data-testid="shop-row"]').count();
check(rowCount === 5, `five lines to buy (${rowCount})`);

// Section order is the walk order, and headers are pinned.
const headers = await page.locator('[data-testid="shop-section"]').allTextContents();
check(JSON.stringify(headers.map((h) => h.trim())) ===
      JSON.stringify(['Fruit & vegetables', 'Refrigerated', 'Dry goods']),
      `sections follow the walk order (${headers.map((h) => h.trim()).join(' → ')})`);
const sticky = await page.locator('[data-testid="shop-section"]').first()
  .evaluate((el) => getComputedStyle(el).position);
check(sticky === 'sticky', `section headers are pinned (position: ${sticky})`);

// Rows are found by exact item name. Playwright's hasText is a case-insensitive
// substring match, so "Rice" would otherwise also match the Carrot row through
// its "Tofu rice bowl" chip.
function rowIndexByName(name) {
  return page.evaluate((n) => {
    const rows = [...document.querySelectorAll('[data-testid="shop-row"]')];
    return rows.findIndex((r) =>
      r.querySelector('[data-testid="shop-name"]').textContent.trim() === n);
  }, name);
}

// Meal attribution per line (F6): Rice and Tofu are each wanted by both meals.
const riceIndex = await rowIndexByName('Rice');
check(riceIndex >= 0, 'the Rice line is on the list');
const riceChips = await page.locator('[data-testid="shop-row"]').nth(riceIndex)
  .locator('[data-testid="shop-chip"]').allTextContents();
check(riceChips.length === 2, `Rice names both meals that want it (${riceChips.length})`);
check(riceChips.join(' ').includes('Tofu rice bowl') && riceChips.join(' ').includes('Spinach rice'),
      'and names them both by name');

// ---------------------------------------------------------- AIRPLANE MODE --
await context.setOffline(true);
check(true, 'network disabled — everything below runs offline');

// Prove it: a fetch to the origin must now fail.
const netDead = await page.evaluate(async () => {
  try { await fetch(window.location.href, { cache: 'no-store' }); return false; } catch { return true; }
});
check(netDead, 'the network really is unreachable');

// Work through the whole list by tapping rows.
const rows = await page.locator('[data-testid="shop-row"]').count();
for (let i = 0; i < rows; i++) {
  await page.locator('[data-testid="shop-row"]').nth(i).click();
  await waitFor(async () =>
    await page.locator('[data-testid="shop-row"][data-checked="true"]').count() === i + 1);
}
check(await page.locator('[data-testid="shop-row"][data-checked="true"]').count() === rows,
      'every line can be checked off with no network');

// A substitution note per line, for when the shop is out of something.
const tofuIndex = await rowIndexByName('Tofu');
check(tofuIndex >= 0, 'the Tofu line is on the list');
await page.locator('[data-testid="shop-row"]').nth(tofuIndex)
  .locator('[data-testid="shop-note-open"]').click();
await waitFor(async () => await page.locator('[data-testid="shop-note-input"]').count());
await page.fill('[data-testid="shop-note-input"]', 'took smoked instead');
await page.click('[data-testid="shop-note-save"]');
await waitFor(async () =>
  (await page.locator('[data-testid="shop-screen"]').innerText()).includes('took smoked instead'));
check(true, 'a substitution note can be written offline');

// Un-checking works too — the aisle mis-tap case.
await page.locator('[data-testid="shop-row"]').first().click();
await waitFor(async () =>
  await page.locator('[data-testid="shop-row"][data-checked="true"]').count() === rows - 1);
check(true, 'a mis-tapped line can be un-checked');
await page.locator('[data-testid="shop-row"]').first().click();
await waitFor(async () =>
  await page.locator('[data-testid="shop-row"][data-checked="true"]').count() === rows);

// ------------------------------------------- the actual acceptance check ----
// Still offline. A reload here is the real test: the PWA has to boot from its
// service worker cache and the database has to come back from IndexedDB.
await page.reload({ waitUntil: 'domcontentloaded' });
await waitFor(async () => await page.locator('[data-testid="shop-screen"]').count(), { timeout: 20000 });
check(true, 'the app reloads with no network at all');

const checkedAfter = await page.locator('[data-testid="shop-row"][data-checked="true"]').count();
check(checkedAfter === rows, `every check-off survived the offline reload (${checkedAfter}/${rows})`);
const tofuAfterReload = await rowIndexByName('Tofu');
const tofuText = await page.locator('[data-testid="shop-row"]').nth(tofuAfterReload).innerText();
check(/took smoked instead/.test(tofuText),
      'the substitution note survived the offline reload, on the line it was written for');

// Last-write-wins is the chosen two-phone model, so the list has to say who
// touched it and when, or the losing write is invisible.
const attribution = await page.locator('[data-testid="shop-attribution"]').innerText();
check(/Anna's phone/.test(attribution), `the list shows who last touched it: "${attribution.trim()}"`);

// WhatsApp export, still offline.
const exported = await page.evaluate(() =>
  document.querySelector('[data-testid="shop-export"]').getAttribute('data-text'));
check(/Fruit & vegetables/.test(exported) && /Rice/.test(exported),
      'the list exports as plain text offline');

// Finishing returns to the plan.
await context.setOffline(false);
await page.click('[data-testid="shop-finish"]');
await waitFor(async () => await page.locator('[data-testid="meals-plan-screen"]').count());
check(true, 'finishing the trip returns to the plan');

check(pageErrors.length === 0, `no uncaught page errors (${pageErrors.length})`);
if (pageErrors.length) console.error(pageErrors);

await browser.close();
server.close();
finish('verify-shop-mode');
