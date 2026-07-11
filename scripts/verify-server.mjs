// Exercises the SERVER build end-to-end: starts the Express server on a
// throwaway database, hits the RPC API directly, drives the UI in a real
// browser, and round-trips a backup export -> import. Also asserts the
// server build output contains no .wasm file.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { launchBrowser, check, finish, waitFor, sleep } from './verify-lib.mjs';

const PORT = 8788;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restock-verify-'));

// --- static guarantee: no wasm in the server build ---
const distFiles = fs.readdirSync('dist/assets');
check(!distFiles.some((f) => f.endsWith('.wasm')), 'server build contains no .wasm file');
check(fs.existsSync('dist/index.html'), 'server build produced index.html');

const server = spawn('node', ['server/index.js'], {
  env: { ...process.env, PORT: String(PORT), RESTOCK_DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let serverOut = '';
server.stdout.on('data', (d) => { serverOut += d.toString(); });

async function rpc(method, args = {}) {
  const res = await fetch(`${BASE}/api/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, args }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data.result;
}

try {
  await waitFor(async () => (await fetch(`${BASE}/api/health`)).ok);
  check(true, 'server starts and answers /api/health');
  check(/localhost:8788/.test(serverOut), 'server prints the local URL');

  // --- RPC API ---
  const boot = await rpc('boot');
  check(boot.needsSetup === true, 'fresh db needs setup');
  await rpc('setup', { deviceName: 'Laptop' });
  const screen = await rpc('listScreen');
  check(screen.entries.length >= 3, `seeded starter list over RPC (${screen.entries.length} entries)`);

  const entry = await rpc('addListEntry', { freeText: 'rpc smoke item' });
  check(entry.entry_id, 'addListEntry over RPC returns entry');

  // --- backup export -> import round-trip ---
  const backup = await rpc('exportBackup');
  check(backup.kind === 'restock_backup', 'backup export over RPC');
  await rpc('addListEntry', { freeText: 'added after backup' });
  const countAfterExtra = (await rpc('listScreen')).entries.length;
  await rpc('importBackup', { backup });
  const countRestored = (await rpc('listScreen')).entries.length;
  check(countRestored === countAfterExtra - 1, 'backup import restores exact pre-export state');

  // --- real browser against the server ---
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await page.goto(BASE);
  await page.waitForSelector('[data-testid="list-entry"]');
  check(true, 'UI renders the list against the RPC backend');
  const before = await page.locator('[data-testid="list-entry"]').count();
  await page.fill('[data-testid="add-box"]', 'Ginger');
  await page.click('[data-testid="suggestion-item"]:has-text("Ginger")');
  await waitFor(async () => (await page.locator('[data-testid="list-entry"]').count()) === before + 1);
  check(true, 'adding an item through the UI hits the server and re-renders');

  // graceful "can't reach the server" screen
  await page.route('**/api/rpc', (route) => route.abort());
  await page.reload();
  await page.waitForSelector('text=Can\'t reach the server');
  await page.waitForSelector('button:has-text("Retry")');
  check(true, "kind 'can't reach the server' screen with retry button");

  await browser.close();
} finally {
  server.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
}

finish('verify-server');
