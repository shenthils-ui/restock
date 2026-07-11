// Restock server build: Node + Express + better-sqlite3. Serves the built
// frontend and exposes ALL app logic through one small RPC endpoint. The
// exact same shared/ logic also runs in the browser on the standalone build.

import express from 'express';
import Database from 'better-sqlite3';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initDb } from '../shared/schema.js';
import { createApi } from '../shared/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const PORT = parseInt(process.env.PORT || '8787', 10);
const DATA_DIR = process.env.RESTOCK_DATA_DIR || path.join(ROOT, 'data');
const DIST = process.env.RESTOCK_DIST || path.join(ROOT, 'dist');

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'restock.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
initDb(db);
const api = createApi(db);

const app = express();
app.use(express.json({ limit: '20mb' }));

app.post('/api/rpc', (req, res) => {
  const { method, args } = req.body || {};
  if (!method || typeof api[method] !== 'function') {
    return res.status(400).json({ error: `Unknown method: ${method}` });
  }
  try {
    const result = api[method](args || {});
    res.json({ result: result === undefined ? null : result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/health', (_req, res) => res.json({ ok: true }));

if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  // SPA fallback for client-side routes.
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.sendFile(path.join(DIST, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.status(503).send('Frontend not built yet. Run: npm run build');
  });
}

function lanAddresses() {
  const out = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces || []) {
      if (iface.family === 'IPv4' && !iface.internal) out.push(iface.address);
    }
  }
  return out;
}

app.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  Restock is running.');
  console.log(`  On this computer:  http://localhost:${PORT}`);
  const lan = lanAddresses();
  if (lan.length) {
    console.log('  On phones connected to the same Wi-Fi:');
    for (const addr of lan) console.log(`                     http://${addr}:${PORT}`);
  }
  console.log('');
  console.log('  Keep this window open while using the app. Press Ctrl+C to stop.');
});
