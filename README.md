# Restock

A local-first, privacy-first household grocery app. Restock tells a two-adult
household what to buy without anyone tracking stock manually: **checking off an
item while shopping is the only routine data entry.** That check-off IS the
purchase log — buying-rhythm predictions, history, and exports all derive from
it.

No cloud, no accounts, no analytics, **no network calls at runtime.** The two
phones stay in sync by exchanging small text bundles through any messaging app
(WhatsApp in practice) using the Android share sheet.

One codebase, two ways to run it:

| | Server build | Standalone PWA |
|---|---|---|
| Runs on | Your Windows laptop (`start.bat`) | Installed on each Android phone |
| Data lives in | SQLite file on the laptop (`data/restock.db`) | The phone's own browser storage (IndexedDB) |
| Needs the laptop? | Yes (phones reach it over Wi-Fi) | **No — fully offline after install** |

Both use the identical data format: a backup exported from either one imports
cleanly into the other.

**Documentation:** [Quick Start](docs/QUICKSTART.md) ·
[Installation](docs/INSTALL.md) · [Configuration](docs/CONFIGURATION.md) ·
[User Guide](docs/USER-GUIDE.md) · [Developer Guide](docs/DEVELOPER.md) ·
[Troubleshooting](docs/TROUBLESHOOTING.md) · [Changelog](CHANGELOG.md)

## Running on Windows (server build)

1. **Install Node.js** (once): download the LTS version from
   [nodejs.org](https://nodejs.org/) and run the installer with default
   settings.
2. **Double-click `start.bat`.** On first run it installs dependencies and
   builds the app (a few minutes); afterwards it starts instantly. Your
   browser opens `http://localhost:8787`, and the window prints an address
   like `http://192.168.1.23:8787` that phones on the same Wi-Fi can open.
3. Keep the window open while using the app; close it (or Ctrl+C) to stop.

## Installing the PWA on Android (standalone build)

One-time GitHub setting: in this repository go to **Settings → Pages →
Source** and choose **"GitHub Actions"**. Every push to `main` then builds and
deploys the app automatically.

On each phone:

1. Open the Pages URL in **Chrome** (shown in the repo's Pages settings,
   `https://<user>.github.io/<repo>/`).
2. Menu (⋮) → **Add to Home screen** → **Install**.
3. Open Restock from the home screen, give the phone a name — done. The app
   now works with no internet connection and never talks to any server; the
   Pages URL is only needed again to install updates.

## The two-phone workflow

1. Either adult adds items (typing, or pasting a WhatsApp list into
   **Import**, which previews before committing anything).
2. In the shop: **Start trip** → tap items off as you put them in the cart
   (adjust qty / add a price right there, or skip). Bought something extra?
   The add box adds-and-checks in one step.
3. **Finish trip** → the Android share sheet opens with the sync bundle →
   send it to the other adult on WhatsApp.
4. On the other phone: long-press the message → **Share → Restock** (or copy
   it and paste into the Import screen) → preview → **Apply**.

The bundle is a short human-readable list plus one `RSTK1:` machine line.
Importing the same bundle twice is harmless — the app says "already imported"
and changes nothing. The list footer shows when you last exchanged with the
other phone.

### What syncs and what doesn't

- **Syncs:** open list entries, check-offs (they clear the entry on both
  phones), purchases from the last 60 days, items and their aliases.
- **Does NOT sync (v1, by design):** manual removals and edits of list
  entries — they stay local. Entries leave both phones by being checked off
  in a trip. Staple *stock counts* are also per-phone; only the staple flag,
  unit and minimum sync.

## Features worth knowing

- **Due suggestions:** after an item has been bought 3+ times, Restock learns
  its rhythm (median days between purchases) and suggests it when it's due.
  No guessing below that threshold. Snooze pushes a suggestion away for half
  a cycle.
- **Staples:** flag a handful of essentials in item detail (unit, minimum,
  current stock). One-tap minus on the home screen when you use one; drop
  below the minimum and it auto-appears on the list.
- **Aliases:** "Leak → Leek?" — one tap confirms and the spelling is
  remembered forever. Item names can be in any language.
- **History & backfill:** every purchase with price and store; "Add past
  purchase" enters old receipts so predictions warm up faster.

## Backups (moving all data between devices)

**Settings → Backup → Export backup** downloads one JSON file with
everything. **Import backup** on any device (laptop or phone build) replaces
all data on it with the backup's contents — that's the supported way to move
a household's data around. There is also **Export purchases** (date range),
a stable bridge file for future sibling apps.

## Development

```bash
npm install
npm run dev             # dev server against the Express backend (run `npm start` too)
npm run dev:standalone  # dev server with the in-browser sql.js engine
npm run build           # server frontend -> dist/
npm run build:standalone# PWA -> dist-standalone/ (set VITE_BASE for a subpath)
npm start               # Express + better-sqlite3 on :8787
npm run verify          # everything below
npm run lint            # ESLint
npm run test:shared     # data-layer tests on BOTH engines (better-sqlite3 + sql.js)
npm run verify:server   # server build end-to-end (RPC + real browser)
npm run verify:standalone # PWA under a simulated GitHub Pages subpath (Playwright)
npm run screenshots     # regenerate the User Guide screenshots
```

More detail in the [Developer Guide](docs/DEVELOPER.md).

Architecture in one paragraph: all schema and business logic live in
`shared/` as plain functions over a db handle. The server runs them on
better-sqlite3 behind a single `POST /api/rpc` endpoint; the standalone build
runs the *same files* in the browser on sql.js (WebAssembly) through a thin
better-sqlite3-compatible shim (`shared/sqljs-adapter.js`), persisted to
IndexedDB. `vite.config.js` binds `#engine` to one or the other at build
time, so the server bundle contains no wasm and the PWA contains no fetch
calls. `scripts/verify-standalone.mjs` proves the offline story on every
change.
