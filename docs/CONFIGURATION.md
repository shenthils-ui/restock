# Configuration Guide

Restock needs no configuration to run — everything below is optional.
There are no accounts, no API keys, and no external services by design.

## Server build (environment variables)

Set these before `npm start` / `node server/index.js`:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | HTTP port the server listens on. |
| `RESTOCK_DATA_DIR` | `./data` | Directory for `restock.db` (SQLite, WAL mode). Back this folder up if the laptop is your primary device. |
| `RESTOCK_DIST` | `./dist` | Built frontend to serve. Only needed for unusual layouts. |

Example (PowerShell): `$env:PORT=9000; npm start`

The server binds `0.0.0.0` so phones on the same Wi-Fi can reach it. There
is deliberately **no authentication** — it is meant for a trusted home
network only. Do not port-forward it to the internet; if you need remote
access, use the standalone PWA instead (that's what it's for).

## Build-time variables

| Variable | Used by | Meaning |
|---|---|---|
| `VITE_BASE` | `npm run build:standalone` (and `build`) | URL base path, e.g. `/restock/` on GitHub Pages. The Pages workflow derives it from the repo name automatically; set it manually only for other hosts. Default `/`. |

The build target itself is chosen by Vite mode: `vite build` produces the
server frontend (RPC over fetch), `vite build --mode standalone` produces
the offline PWA (in-browser sql.js engine). One flag in `vite.config.js`
switches the `#engine` alias; nothing else differs.

## In-app settings (Settings screen)

- **Device name** — shown to the other phone on every sync.
- **Categories** — the grouping used by the list and catalog; one per line,
  display order preserved. Removing a category does not touch items already
  assigned to it.
- **Stores & store aliases** — aliases let pasted lists set store context
  ("Bioplanet" → Bio-Planet). Stores with purchases cannot be deleted.
- **Unit words** — words the paste parser accepts as units after a
  quantity (`Carrot -1 pack`). Comma-separated.
- **Parser ignore list** — lines you told the import preview to "always
  ignore" (e.g. the header "Fruits"). Can be cleared here.
- **Staples overview** — shortcuts to every staple's item detail.
- **Backup / exports** — see the [User Guide](USER-GUIDE.md#backups).
- **Reset all data** — re-seeds the device (double confirmation). Keeps the
  device name, generates a fresh device identity.

## Data seeding

First launch seeds categories, four Belgian stores, ~30 common items, a few
aliases and a 4-item starter list — all editable, defined in
`shared/schema.js`. Purchase history is never seeded; predictions start
from real shopping only.
