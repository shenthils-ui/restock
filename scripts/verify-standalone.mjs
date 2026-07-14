// Drives the STANDALONE build in a real browser under a SIMULATED GitHub
// Pages subpath (/restock/ with 404-for-unknown-paths semantics) and proves
// the acceptance criteria: offline-first boot with zero external requests,
// IndexedDB persistence, deep links before and after the service worker,
// and the six app-specific acceptance tests.

import { execSync } from 'node:child_process';
import { launchBrowser, check, finish, waitFor, sleep } from './verify-lib.mjs';
import { startPagesServer } from './pages-server.mjs';
import { encodeBundle } from '../shared/bundle.js';
import path from 'node:path';

const BASE_PATH = '/restock/';

console.log('Building standalone target with VITE_BASE=/restock/ …');
execSync('npm run build:standalone', {
  env: { ...process.env, VITE_BASE: BASE_PATH },
  stdio: 'inherit',
});

const { server, port } = await startPagesServer({
  dir: path.resolve('dist-standalone'),
  base: BASE_PATH,
});
const ORIGIN = `http://127.0.0.1:${port}`;
const BASE = ORIGIN + BASE_PATH;
console.log(`Simulated Pages at ${BASE}\n`);

const browser = await launchBrowser();

const FIXTURE = `[09:03, 7/7/2026] A: Bioplanet :::
Fruits
Frozen blueberry
Onion
Tofu- hobbit- big pack-2
Tempeh-1 hobbit
Egg?
Broccoli -1
Beans-1
Flaxseeds -2
Brazil nuts
Walnut
Macadamia
Soya yogurt -1
Quinoa - tri color -1
Leak-1
Carrot -1 pack
Spinach-1
Zucchini -1
Paprika -2
Raddish-1
Avocado -5
[09:40, 7/7/2026] A: Parsley -2`;

// Any uncaught exception on any page fails the whole suite.
const pageErrors = [];
function trapErrors(page) {
  page.on('pageerror', (err) => pageErrors.push(err.message));
}

async function newAppContext(deviceName) {
  const context = await browser.newContext();
  const external = [];
  await context.route('**/*', (route) => {
    try {
      const u = new URL(route.request().url());
      if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
        external.push(u.href);
        return route.abort();
      }
    } catch { /* non-http scheme */ }
    return route.continue();
  });
  const page = await context.newPage();
  trapErrors(page);
  await page.goto(BASE);
  await page.fill('[data-testid="device-name-input"]', deviceName);
  await page.click('[data-testid="device-name-save"]');
  await page.waitForSelector('[data-testid="list-groups"]');
  return { context, page, external };
}

async function settle() {
  // Let the debounced IndexedDB persistence flush.
  await sleep(1100);
}

async function checkAllTripEntries(page, { priceFirstN = 0 } = {}) {
  let priced = 0;
  for (;;) {
    const boxes = page.locator('[data-testid="trip-entry"] [data-testid="trip-checkbox"]');
    if ((await boxes.count()) === 0) break;
    await boxes.first().click();
    await page.waitForSelector('[data-testid="purchase-editor"]');
    if (priced < priceFirstN) {
      await page.fill('[data-testid="purchase-price"]', '2.5');
      await page.click('[data-testid="purchase-save"]');
      priced += 1;
    } else {
      await page.click('[data-testid="purchase-skip"]');
    }
    await page.waitForSelector('[data-testid="purchase-editor"]', { state: 'detached' });
  }
}

async function historyRows(page) {
  await page.click('[data-testid="bottom-nav"] a[href$="/history"]');
  await page.waitForSelector('[data-testid="history-screen"]');
  await waitFor(async () =>
    (await page.locator('[data-testid="history-row"]').count()) > 0 ||
    (await page.locator('[data-testid="history-empty"]').count()) > 0);
  const rows = await page.locator('[data-testid="history-row"]').allTextContents();
  return rows.map((r) => r.replace(/\s+/g, ' ').trim()).sort();
}

// ---------------------------------------------------------------------------
console.log('— boot, seed, zero external requests —');
{
  const { context, page, external } = await newAppContext('Boot test');
  check((await page.locator('[data-testid="list-entry"]').count()) >= 3, 'boots and seeds itself (starter list visible)');
  check(external.length === 0, `zero requests left localhost (${external.length} external)`);

  console.log('\n— persistence across reload (IndexedDB) —');
  await page.fill('[data-testid="add-box"]', 'Persist Test 123');
  await page.click('[data-testid="add-free-text"]');
  await page.waitForSelector('text=Persist Test 123');
  await settle();
  await page.reload();
  await page.waitForSelector('[data-testid="list-groups"]');
  check(await page.locator('text=Persist Test 123').isVisible(), 'entry added via UI survives a full page reload');

  console.log('\n— every screen renders from the on-device engine —');
  await page.click('[data-testid="bottom-nav"] a[href$="/import"]');
  await page.waitForSelector('[data-testid="paste-box"]');
  check(true, 'Import screen renders');
  await page.click('[data-testid="bottom-nav"] a[href$="/catalog"]');
  await page.waitForSelector('[data-testid="catalog-item"]');
  check(true, 'Catalog screen renders');
  await page.click('[data-testid="catalog-item"]:has-text("Onion")');
  await page.waitForSelector('[data-testid="item-detail"]');
  check(true, 'Item detail renders');
  await page.click('[data-testid="bottom-nav"] a[href$="/history"]');
  await page.waitForSelector('[data-testid="history-screen"]');
  check(true, 'History screen renders');
  await page.click('[data-testid="bottom-nav"] a[href$="/settings"]');
  await page.waitForSelector('[data-testid="settings-screen"]');
  check(true, 'Settings screen renders');

  console.log('\n— acceptance 6: share target route opens Import preview —');
  const token = encodeBundle({
    v: 1,
    bundle_id: 'testdev-99',
    from: { id: 'testdev', name: 'Tester' },
    sent_at: new Date().toISOString(),
    items: [{ name: 'Onion', category: 'Vegetables', unit: null, is_staple: 0, min_stock: null }],
    aliases: [],
    list_add: [{ entry_id: 'testdev-1', item: 'Onion', free_text: null, qty: 3, unit: null, note: null, check_first: 0, at: new Date().toISOString() }],
    list_clear: [],
    purchases: [],
  });
  await page.goto(`${BASE}import?text=${encodeURIComponent('Restock sync\n- Onion x3\n' + token)}`);
  await page.waitForSelector('[data-testid="bundle-preview"]');
  const previewText = await page.locator('[data-testid="bundle-preview"]').textContent();
  check(/From Tester: 1 list items, 0 purchases/.test(previewText), 'share-target request populates the Import preview');

  check(external.length === 0, 'still zero external requests after visiting every screen');
  await settle();
  await context.close();
}

// ---------------------------------------------------------------------------
console.log('\n— deep link BEFORE any service worker exists (404.html path) —');
{
  const context = await browser.newContext();
  const page = await context.newPage();
  trapErrors(page);
  const resp = await page.goto(`${BASE}settings`);
  check(resp.status() === 404, `Pages serves deep link via 404.html (status ${resp.status()})`);
  await page.waitForSelector('[data-testid="device-name-input"]');
  check(true, 'app boots on a deep link with no service worker');
  await page.fill('[data-testid="device-name-input"]', 'Deep Link');
  await page.click('[data-testid="device-name-save"]');
  await page.waitForSelector('[data-testid="settings-screen"]');
  check(true, 'deep-linked route (Settings) renders after setup');
  await context.close();
}

// ---------------------------------------------------------------------------
console.log('\n— service worker registers; app fully works offline —');
{
  const context = await browser.newContext();
  const page = await context.newPage();
  trapErrors(page);
  await page.goto(BASE);
  await page.fill('[data-testid="device-name-input"]', 'Offline test');
  await page.click('[data-testid="device-name-save"]');
  await page.waitForSelector('[data-testid="list-groups"]');
  await waitFor(() => page.evaluate(async () => {
    const regs = await navigator.serviceWorker.getRegistrations();
    return regs.some((r) => r.active);
  }), { timeout: 20000 });
  check(true, 'service worker registers and activates');
  await settle();

  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('[data-testid="list-groups"]');
  check(true, 'app boots offline after reload (precache incl. wasm)');
  await page.fill('[data-testid="add-box"]', 'Offline Added Item');
  await page.click('[data-testid="add-free-text"]');
  await page.waitForSelector('text=Offline Added Item');
  check(true, 'data entry works fully offline');
  await page.goto(`${BASE}history`);
  await page.waitForSelector('[data-testid="history-screen"]');
  check(true, 'deep link renders offline via SW navigateFallback');
  await context.setOffline(false);
  await settle();
  await context.close();
}

// ---------------------------------------------------------------------------
console.log('\n— acceptance 1: parser fixture in Import preview —');
{
  const { context, page } = await newAppContext('Parser test');
  await page.click('[data-testid="bottom-nav"] a[href$="/import"]');
  await page.fill('[data-testid="paste-box"]', FIXTURE);
  await page.click('[data-testid="preview-button"]');
  await page.waitForSelector('[data-testid="paste-preview"]');

  const storeRow = await page.locator('[data-testid="preview-store-row"]').textContent();
  check(/Bio-Planet/.test(storeRow), 'store = Bio-Planet (WhatsApp prefix stripped, ::: tolerated)');

  const row = (name) => page.locator(`[data-testid="preview-item-row"][data-row-name="${name}"]`);
  check((await row('Fruits').locator('[data-testid="choice-free"]').count()) === 1, '"Fruits" unresolved (create / free text / ignore choices)');
  check((await row('Egg').locator('[data-testid="preview-check-first"]').count()) === 1, '"Egg" flagged check_first');
  const tofuText = (await row('Tofu').textContent()).replace(/\s+/g, ' ');
  check(/×2/.test(tofuText) && /hobbit, big pack/.test(tofuText), 'Tofu qty 2 with note "hobbit, big pack"');
  const tempehText = (await row('Tempeh').textContent()).replace(/\s+/g, ' ');
  check(/×1/.test(tempehText) && /hobbit/.test(tempehText), 'Tempeh qty 1 note "hobbit"');
  const quinoaText = (await row('Quinoa').textContent()).replace(/\s+/g, ' ');
  check(/×1/.test(quinoaText) && /tri color/.test(quinoaText), 'Quinoa qty 1 note "tri color"');
  const carrotText = (await row('Carrot').textContent()).replace(/\s+/g, ' ');
  check(/×1 pack/.test(carrotText), 'Carrot qty 1 unit pack');
  check(/→ Leek/.test(await row('Leak').textContent()), '"Leak" -> Leek');
  check(/→ Radish/.test(await row('Raddish').textContent()), '"Raddish" -> Radish');
  check(/→ Walnuts\?/.test(await row('Walnut').textContent()), '"Walnut" suggests Walnuts (fuzzy)');
  for (const plain of ['Onion', 'Brazil nuts', 'Macadamia', 'Spinach', 'Zucchini']) {
    check(/×1/.test(await row(plain).textContent()), `plain line "${plain}" parsed as qty-1 item`);
  }
  check(/×2/.test(await row('Parsley').textContent()), 'second WhatsApp prefix stripped (Parsley -2)');
  check(/×5/.test(await row('Avocado').textContent()), 'Avocado qty 5');

  // Commit and confirm entries land on the list.
  await page.click('[data-testid="commit-paste"]');
  await page.waitForSelector('[data-testid="import-result"]');
  await page.goto(BASE);
  await page.waitForSelector('[data-testid="list-groups"]');
  check(await page.locator('[data-testid="list-entry"]:has-text("Tofu")').isVisible(), 'committed parse lands on the shopping list');
  await settle();
  await context.close();
}

// ---------------------------------------------------------------------------
console.log('\n— acceptance 2 + 3: two-phone convergence and idempotency —');
{
  const A = await newAppContext('Anna');
  const B = await newAppContext('Ben');

  // A builds a list (seed list + Tofu) and produces a bundle string.
  await A.page.fill('[data-testid="add-box"]', 'Tofu');
  await A.page.click('[data-testid="suggestion-item"]:has-text("Tofu")');
  await A.page.waitForSelector('[data-testid="list-entry"]:has-text("Tofu")');
  await A.page.click('[data-testid="share-sync"]');
  await A.page.waitForSelector('[data-testid="share-modal"]');
  const bundleA = await A.page.inputValue('[data-testid="bundle-text"]');
  check(/RSTK1:/.test(bundleA), 'A produces a bundle string with RSTK1 token');
  await A.page.click('[data-testid="share-modal"] button:has-text("Close")');

  // B imports it.
  await B.page.click('[data-testid="bottom-nav"] a[href$="/import"]');
  await B.page.fill('[data-testid="paste-box"]', bundleA);
  await B.page.click('[data-testid="preview-button"]');
  await B.page.waitForSelector('[data-testid="bundle-preview"]');
  check(/From Anna: 5 list items/.test(await B.page.locator('[data-testid="bundle-preview"]').textContent()),
        'B previews "From Anna: 5 list items"');
  await B.page.click('[data-testid="apply-bundle"]');
  await B.page.waitForSelector('[data-testid="import-result"]');

  // B runs a trip, checks items with prices, finishes, produces return bundle.
  await B.page.goto(BASE);
  await B.page.waitForSelector('[data-testid="list-groups"]');
  await B.page.click('[data-testid="start-trip"]');
  await B.page.selectOption('[data-testid="store-select"]', { label: 'Bio-Planet' });
  await B.page.click('[data-testid="confirm-start-trip"]');
  await B.page.waitForSelector('[data-testid="trip-banner"]');
  await checkAllTripEntries(B.page, { priceFirstN: 2 });
  await B.page.click('[data-testid="finish-trip"]');
  await B.page.waitForSelector('[data-testid="share-modal"]');
  const bundleB = await B.page.inputValue('[data-testid="bundle-text"]');
  check(/Restock \(Bio-Planet\)/.test(bundleB), 'return bundle has human-readable header with store');
  await B.page.click('[data-testid="share-modal"] button:has-text("Close")');

  // A imports the return bundle.
  await A.page.click('[data-testid="bottom-nav"] a[href$="/import"]');
  await A.page.fill('[data-testid="paste-box"]', bundleB);
  await A.page.click('[data-testid="preview-button"]');
  await A.page.waitForSelector('[data-testid="bundle-preview"]');
  await A.page.click('[data-testid="apply-bundle"]');
  await A.page.waitForSelector('[data-testid="import-result"]');

  // Assert: purchase sets identical, checked entries cleared, peers updated.
  const rowsA = await historyRows(A.page);
  const rowsB = await historyRows(B.page);
  check(rowsA.length > 0 && JSON.stringify(rowsA) === JSON.stringify(rowsB),
        `purchase sets identical on A and B (${rowsA.length} purchases)`);

  await A.page.goto(BASE);
  await A.page.waitForSelector('[data-testid="list-groups"]');
  check((await A.page.locator('[data-testid="list-entry"]').count()) === 0, 'checked entries cleared on A');
  await B.page.goto(BASE);
  await B.page.waitForSelector('[data-testid="list-groups"]');
  check((await B.page.locator('[data-testid="trip-entry"], [data-testid="list-entry"]').count()) === 0, 'checked entries cleared on B');
  check(/Ben/.test(await A.page.locator('[data-testid="drift-indicator"]').textContent()), 'drift indicator on A shows Ben');
  check(/Anna/.test(await B.page.locator('[data-testid="drift-indicator"]').textContent()), 'drift indicator on B shows Anna');

  // Acceptance 3: importing the same bundle twice.
  await A.page.click('[data-testid="bottom-nav"] a[href$="/import"]');
  await A.page.fill('[data-testid="paste-box"]', bundleB);
  await A.page.click('[data-testid="preview-button"]');
  await A.page.waitForSelector('[data-testid="already-imported"]');
  check(true, 're-import reports "already imported"');
  const rowsA2 = await historyRows(A.page);
  check(JSON.stringify(rowsA2) === JSON.stringify(rowsA), 're-import changes no row counts');

  await settle();
  await A.context.close(); await B.context.close();
}

// ---------------------------------------------------------------------------
console.log('\n— acceptance 4: staples —');
{
  const { context, page } = await newAppContext('Staples test');
  await page.click('[data-testid="bottom-nav"] a[href$="/catalog"]');
  await page.fill('[data-testid="catalog-search"]', 'olive');
  await page.click('[data-testid="catalog-item"]:has-text("Olive oil")');
  await page.waitForSelector('[data-testid="staple-settings"]');
  await page.click('[data-testid="staple-toggle"]');
  await page.waitForSelector('[data-testid="staple-min"]');
  await page.fill('[data-testid="staple-min"]', '2');
  await page.locator('[data-testid="staple-min"]').blur();
  await sleep(300);
  await page.fill('[data-testid="staple-stock-input"]', '3');
  await page.locator('[data-testid="staple-stock-input"]').blur();
  await sleep(300);

  await page.goto(BASE);
  await page.waitForSelector('[data-testid="staples-panel"]');
  await page.click('[data-testid="staples-panel"] > button'); // expand
  const stapleRow = page.locator('[data-testid="staple-row"][data-item-name="Olive oil"]');
  await stapleRow.waitFor();
  await stapleRow.locator('[data-testid="staple-minus"]').click(); // 2, not below min
  await sleep(300);
  check((await page.locator('[data-testid="list-entry"]:has-text("Olive oil")').count()) === 0,
        'no auto-add while stock >= min_stock');
  await stapleRow.locator('[data-testid="staple-minus"]').click(); // 1 < 2
  await page.waitForSelector('[data-testid="list-entry"]:has-text("Olive oil")');
  const entryText = await page.locator('[data-testid="list-entry"]:has-text("Olive oil")').textContent();
  check(/stock/.test(entryText), 'staple below min auto-appears on list with source=stock');
  await settle();
  await context.close();
}

// ---------------------------------------------------------------------------
console.log('\n— acceptance 5: cadence —');
{
  const { context, page } = await newAppContext('Cadence test');
  const day = (offset) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
  await page.click('[data-testid="bottom-nav"] a[href$="/history"]');
  await page.click('[data-testid="backfill-toggle"]');
  for (const offset of [22, 15, 8]) {
    await page.selectOption('[data-testid="backfill-item"]', { label: 'Rice' });
    await page.fill('[data-testid="backfill-date"]', day(offset));
    await page.fill('[data-testid="backfill-qty"]', '1');
    await page.click('[data-testid="backfill-save"]');
    await page.waitForSelector('[data-testid="backfill-msg"]');
    await page.waitForSelector('[data-testid="backfill-msg"]', { state: 'detached' });
  }
  await page.goto(BASE);
  await page.waitForSelector('[data-testid="due-section"]');
  const dueRice = page.locator('[data-testid="due-item"][data-item-name="Rice"]');
  await dueRice.waitFor();
  check(/8d since last · usually every 7d/.test((await dueRice.textContent()).replace(/\s+/g, ' ')),
        'Rice due: 3 purchases at 7-day gaps, last 8 days ago');
  await dueRice.locator('[data-testid="due-snooze"]').click();
  await dueRice.waitFor({ state: 'detached' });
  check(true, 'snoozed item disappears from Due');
  await settle();
  await context.close();
}

// ---------------------------------------------------------------------------
console.log('\n— undo check-off and cancel trip —');
{
  const { context, page } = await newAppContext('Undo test');
  // Cancel an accidentally started trip.
  await page.click('[data-testid="start-trip"]');
  await page.click('[data-testid="confirm-start-trip"]');
  await page.waitForSelector('[data-testid="trip-banner"]');
  await page.click('[data-testid="cancel-trip"]');
  await page.waitForSelector('[data-testid="start-trip"]');
  check(true, 'accidental trip can be cancelled (no bundle, back to list)');

  // Mis-tap a checkbox, then undo.
  await page.click('[data-testid="start-trip"]');
  await page.click('[data-testid="confirm-start-trip"]');
  await page.waitForSelector('[data-testid="trip-banner"]');
  const before = await page.locator('[data-testid="trip-entry"]').count();
  await page.locator('[data-testid="trip-checkbox"]').first().click();
  await page.waitForSelector('[data-testid="purchase-editor"]');
  await page.click('[data-testid="purchase-undo"]');
  await page.waitForSelector('[data-testid="purchase-editor"]', { state: 'detached' });
  await waitFor(async () => (await page.locator('[data-testid="trip-entry"]').count()) === before);
  check(true, 'undo reopens the entry in trip mode');
  const rows = await historyRows(page);
  check(rows.length === 0, 'undo leaves no purchase behind');
  await settle();
  await context.close();
}

await browser.close();
server.close();
check(pageErrors.length === 0, `no uncaught page errors anywhere (${pageErrors.length})${pageErrors.length ? ': ' + pageErrors[0] : ''}`);
finish('verify-standalone');
