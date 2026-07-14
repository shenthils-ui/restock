# Developer Guide

## Architecture

```
                 ┌─────────────────────────────────────────┐
                 │              shared/                     │
                 │  schema.js   – SQL schema, seed, migrate │
                 │  api.js      – ALL business logic        │
                 │  parser.js   – WhatsApp paste parser     │
                 │  bundle.js   – sync bundle codec         │
                 │  normalize.js, constants.js              │
                 │  sqljs-adapter.js – better-sqlite3-      │
                 │                     compatible shim      │
                 └───────────┬─────────────┬───────────────┘
              better-sqlite3 │             │ sql.js (wasm)
                             │             │
       ┌─────────────────────┴──┐   ┌──────┴──────────────────┐
       │ server/index.js        │   │ src/engine/local.js     │
       │ Express, POST /api/rpc │   │ in-browser engine,      │
       │ SQLite file in data/   │   │ IndexedDB persistence   │
       └─────────────────────┬──┘   └──────┬──────────────────┘
                             │             │
                   src/engine/remote.js    │
                       (fetch)             │
                             └──────┬──────┘
                                    │  '#engine' alias, bound in
                                    │  vite.config.js at build time
                          ┌─────────┴─────────┐
                          │   src/ (React UI) │
                          └───────────────────┘
```

**The one rule that matters:** every piece of data logic lives in `shared/`
as a function over a db handle, and runs unchanged on better-sqlite3 (Node)
and on sql.js in the browser through the shim. Never implement logic twice;
never put SQL in `src/` or `server/`.

### Key design decisions

- **Single RPC endpoint** (`POST /api/rpc {method, args}`) instead of REST:
  the API surface is `createApi()`'s method map, so both engines and the
  server dispatcher stay trivially in sync.
- **Build-time engine choice**: `vite.config.js` aliases `#engine` to
  `local.js` or `remote.js` depending on mode. Guarantees (checked in CI
  scripts) that no wasm reaches the server bundle and no fetch reaches the
  standalone bundle.
- **Write-through persistence** (standalone): every mutating RPC exports
  the sql.js database and awaits the IndexedDB write before resolving, so a
  reload can never lose an acknowledged action. Reads only debounce a
  safety-net flush. A long-lived IndexedDB connection makes the
  pagehide flush able to start its transaction synchronously.
- **Append-only purchases** keyed by `event_id = <device_id>-<counter>`;
  sync is idempotent via `INSERT OR IGNORE` + a `sync_log` of bundle ids.
  The single exception is **undo**, which deletes a purchase that was
  created seconds earlier on the same device and has never been shared.
- **Device-local integer ids never cross devices** — only `event_id`,
  `entry_id`, `bundle_id` strings do; items match across phones by
  normalized canonical name with alias fallback.

## Folder structure

```
shared/          data layer (see above) — the heart of the app
server/index.js  Express server for the laptop build
src/             React UI
  engine/        local.js (sql.js+IndexedDB) / remote.js (fetch)
  screens/       one file per screen
  App.jsx        boot gate, error boundary, routes, bottom nav
  rpc.js         re-exports '#engine'
scripts/         tests, verification, icon & screenshot generators
docs/            this documentation + generated screenshots
.github/         Pages deploy workflow
start.bat        Windows launcher
```

## Commands

```bash
npm run dev              # Vite dev server (server mode; also run `npm start`)
npm run dev:standalone   # Vite dev server with the in-browser engine
npm run build            # server frontend -> dist/
npm run build:standalone # PWA -> dist-standalone/   (VITE_BASE for subpath)
npm start                # Express on :8787 (PORT, RESTOCK_DATA_DIR env vars)
npm run lint             # ESLint (flat config, react-hooks rules)
npm run test:shared      # data-layer suite on BOTH engines
npm run verify:server    # server build e2e (RPC + Playwright)
npm run verify:standalone# PWA e2e under simulated GitHub Pages subpath
npm run verify           # lint + all of the above; the merge gate
npm run screenshots      # regenerate docs/screenshots/
```

## Testing strategy

Three layers, all runnable offline and kept in `scripts/`:

1. **`test-shared.mjs`** — fast headless suite for the data layer, executed
   twice: on better-sqlite3 and on sql.js through the shim. Covers the
   parser fixture, two-phone convergence, idempotency, staples, cadence,
   undo, backups, exports, and input-validation edges. Add a case here for
   any new shared/ behavior first.
2. **`verify-server.mjs`** — boots the real Express server on a temp
   database, exercises the RPC API and the UI in Chromium, verifies the
   no-wasm guarantee and the unreachable-server screen.
3. **`verify-standalone.mjs`** — builds with `VITE_BASE=/restock/`, serves
   through `pages-server.mjs` (real GitHub Pages semantics: subpath +
   404.html), and proves in Chromium: zero non-localhost requests,
   IndexedDB persistence across reload, deep links before/after the service
   worker, full offline operation, and the six product acceptance tests.
   Any uncaught page error fails the suite.

Playwright launches the pre-installed Chromium via
`/opt/pw-browsers/chromium` when present (`verify-lib.mjs`), falling back
to playwright-core's own resolution.

## CI/CD

`.github/workflows/deploy-pages.yml`: on push to `main`, `npm ci`, build the
standalone target with `VITE_BASE=/<repo-name>/`, upload and deploy to
GitHub Pages. There is intentionally no server-side deploy — the server
build is a local artifact (`start.bat`).

## Adding features — checklist

1. Logic goes in `shared/api.js` as a new method (or extend one). Keep it a
   pure function over the db handle; JSON-serializable in/out.
2. If it writes, nothing extra is needed — the standalone engine treats
   every non-read method as a write (see `READ_ONLY` in
   `src/engine/local.js`; add read-only methods there for snappier UX).
3. Schema change? Bump `SCHEMA_VERSION` in `shared/constants.js` and add a
   migration case in `shared/schema.js` `migrate()`. Never edit the
   existing `SCHEMA_SQL` in a way that breaks existing databases.
4. Bundle/backup shape change? Bump the relevant version constant and keep
   old versions importable (or reject them with a clear message). The
   purchases export is a **frozen contract** — new optional fields only.
5. Test in `scripts/test-shared.mjs`; add UI coverage to the verify scripts
   if there's a new flow.
6. `npm run verify` must pass; update the docs and `CHANGELOG.md`.

## Debugging

- **Server:** the SQLite file is `data/restock.db` — inspect with any
  SQLite tool while the server is stopped (WAL mode).
- **Standalone:** DevTools → Application → IndexedDB → `restock/kv/sqlite-db`
  holds the database image. Delete it to simulate a first launch. Console
  errors surface in the error boundary; the app can always be recovered
  with a reload because writes persist before resolving.
- **Simulated Pages:** `node scripts/pages-server.mjs dist-standalone /restock/ 8931`
  then open `http://localhost:8931/restock/`.

## Conventions

- Plain functions, positional SQL parameters, no ORM, no state library.
- UI text is English; item names are free text in any language; all
  matching goes through `normalize()` (lowercase, trim, collapse spaces,
  strip diacritics).
- Tunable behavior lives in `shared/constants.js` — no magic numbers
  elsewhere.
- `data-testid` attributes are the UI's public test surface; keep them
  stable.
