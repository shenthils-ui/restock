// Generates the documentation screenshots by driving the standalone build
// through realistic data in a phone-sized viewport. Output: docs/screenshots/.
// Re-run after UI changes so the docs never drift from the app.

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser, sleep } from './verify-lib.mjs';
import { startPagesServer } from './pages-server.mjs';

const OUT = path.resolve('docs/screenshots');
fs.mkdirSync(OUT, { recursive: true });

if (!fs.existsSync('dist-standalone/index.html') || process.env.REBUILD) {
  console.log('Building standalone target…');
  execSync('npm run build:standalone', { stdio: 'inherit', env: { ...process.env, VITE_BASE: '/' } });
}

const { server, port } = await startPagesServer({ dir: path.resolve('dist-standalone'), base: '/' });
const BASE = `http://127.0.0.1:${port}/`;

const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await context.newPage();

const shot = async (name) => {
  await sleep(250);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log(`  ${name}.png`);
};

const FIXTURE = `Bioplanet :::
Tofu- hobbit- big pack-2
Tempeh-1 hobbit
Egg?
Quinoa - tri color -1
Leak-1
Carrot -1 pack
Avocado -5`;

// First launch + setup
await page.goto(BASE);
await page.waitForSelector('[data-testid="device-name-input"]');
await shot('01-first-launch');
await page.fill('[data-testid="device-name-input"]', "Anna's phone");
await page.click('[data-testid="device-name-save"]');
await page.waitForSelector('[data-testid="list-groups"]');

// Backfill some history so Due + stats look real
await page.click('[data-testid="bottom-nav"] a[href$="/history"]');
await page.click('[data-testid="backfill-toggle"]');
const day = (offset) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
for (const [item, offsets] of [['Rice', [22, 15, 8]], ['Oats', [18, 9]]]) {
  for (const offset of offsets) {
    await page.selectOption('[data-testid="backfill-item"]', { label: item });
    await page.fill('[data-testid="backfill-date"]', day(offset));
    await page.click('[data-testid="backfill-save"]');
    await page.waitForSelector('[data-testid="backfill-msg"]');
    await page.waitForSelector('[data-testid="backfill-msg"]', { state: 'detached' });
  }
}

// Staple for the panel
await page.click('[data-testid="bottom-nav"] a[href$="/catalog"]');
await page.fill('[data-testid="catalog-search"]', 'eggs');
await page.click('[data-testid="catalog-item"]:has-text("Eggs")');
await page.click('[data-testid="staple-toggle"]');
await page.waitForSelector('[data-testid="staple-min"]');
await page.fill('[data-testid="staple-min"]', '6');
await page.locator('[data-testid="staple-min"]').blur();
await sleep(300);
await page.fill('[data-testid="staple-stock-input"]', '8');
await page.locator('[data-testid="staple-stock-input"]').blur();
await sleep(300);
await shot('05-item-detail');

// Import preview
await page.click('[data-testid="bottom-nav"] a[href$="/import"]');
await page.fill('[data-testid="paste-box"]', FIXTURE);
await page.click('[data-testid="preview-button"]');
await page.waitForSelector('[data-testid="paste-preview"]');
await shot('03-import-preview');
await page.click('[data-testid="commit-paste"]');
await page.waitForSelector('[data-testid="import-result"]');

// Home list with due section + staples
await page.goto(BASE);
await page.waitForSelector('[data-testid="list-groups"]');
await page.waitForSelector('[data-testid="due-section"]');
await page.click('[data-testid="staples-panel"] > button');
await shot('02-list');

// Trip mode + purchase editor
await page.click('[data-testid="start-trip"]');
await page.selectOption('[data-testid="store-select"]', { label: 'Bio-Planet' });
await page.click('[data-testid="confirm-start-trip"]');
await page.waitForSelector('[data-testid="trip-banner"]');
await page.locator('[data-testid="trip-checkbox"]').first().click();
await page.waitForSelector('[data-testid="purchase-editor"]');
await shot('04-trip-mode');
await page.click('[data-testid="purchase-skip"]');
await page.click('[data-testid="finish-trip"]');
await page.waitForSelector('[data-testid="share-modal"]');
await shot('06-share-bundle');
await page.click('[data-testid="share-modal"] button:has-text("Close")');

// History + settings
await page.click('[data-testid="bottom-nav"] a[href$="/history"]');
await page.waitForSelector('[data-testid="history-row"]');
await shot('07-history');
await page.click('[data-testid="bottom-nav"] a[href$="/settings"]');
await page.waitForSelector('[data-testid="settings-screen"]');
await shot('08-settings');

await browser.close();
server.close();
console.log(`Screenshots written to ${OUT}`);
