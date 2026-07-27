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

await page.selectOption('[data-testid="plan-add-meal"]', { label: 'dinner — Tofu rice bowl' });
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
check(lines.every((l) => /Tofu rice bowl/.test(l)),
      'every line names the meal that put it there');

// Nothing is mapped to a store product here, so everything is Unmapped and
// carries the raw quantity — the degradation path, working.
// Section headers are uppercased in CSS, and innerText returns them rendered.
const listText = await page.locator('[data-testid="shopping-list"]').innerText();
check(/unmapped/i.test(listText), 'unmapped ingredients are grouped rather than dropped');

// ---- servings drive quantities ----
await page.fill('[data-testid="slot-servings"]', '8');
await page.locator('[data-testid="slot-servings"]').blur();
await waitFor(async () =>
  (await page.locator('[data-testid="shopping-list"]').innerText()).includes('600 g'));
check(true, 'doubling the servings doubles the quantities (300 g carrot becomes 600 g)');

// ---- survives a reload ----
await page.reload({ waitUntil: 'networkidle' });
await page.goto(BASE + 'meals', { waitUntil: 'networkidle' });
await waitFor(async () => await page.locator('[data-testid="plan-slot"]').count());
const afterReload = await page.locator('[data-testid="shopping-list"]').innerText();
check(/600 g/.test(afterReload), 'the plan and its list survive a reload');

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
