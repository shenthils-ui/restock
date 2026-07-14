# Changelog

All notable changes to Restock. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/); versions are app-level
(the data formats carry their own version fields).

## 1.1.0 — 2026-07-14

### Added
- **Undo check-off**: the qty/price editor after every check-off now has an
  Undo button that reopens the entry, erases the just-created purchase and
  reverts staple stock — fixing aisle mis-taps on the spot. (The purchase
  had not been shared yet, so append-only sync semantics are preserved.)
- **Cancel trip**: an accidentally started trip can be closed without
  producing a bundle, available until the first item is checked.
- Spontaneous add-and-check in trip mode now opens the same qty/price/undo
  editor as a normal check-off.
- Import preview marks rows whose item is **already on the list**, and
  matched rows can now be skipped line by line.
- React error boundary: a crash in any screen shows a friendly recovery
  screen instead of a blank page.
- ESLint (flat config + react-hooks) wired into `npm run verify`.
- Browser verification now fails on any uncaught page error.
- Documentation suite under `docs/` (quick start, install, configuration,
  user guide with real screenshots, developer guide, troubleshooting) plus
  a screenshot generator (`npm run screenshots`).

### Fixed
- **Backup import validates the file before deleting anything** — a
  truncated or hand-edited backup can no longer wipe a device.
- **Bundle import falls back to alias matching**, so an incoming item whose
  name matches a local alias no longer creates a duplicate item.
- Renaming an item onto an existing name now shows a clear message instead
  of failing silently with a database error.
- Type-ahead search treats `%`/`_` literally instead of as SQL wildcards.
- Item detail surfaces save errors instead of swallowing them.
- Share-target imports clean their URL after being applied, so revisiting
  the Import tab no longer re-runs a stale preview.

### Internal
- Removed dead code (`touchItem`, unused bindings) found by lint.
- Shared test suite extended with undo, cancel-trip, alias-fallback,
  malformed-backup, rename-collision and wildcard-search cases (still runs
  on both engines).

## 1.0.0 — 2026-07-12

Initial release: shopping list with trip mode and one-tap check-off,
WhatsApp paste parser with preview, two-phone sync via share bundles
(idempotent, transport-agnostic), staples with stock tracking and auto-add,
cadence-based Due suggestions, history with backfill, full backup
export/import, purchases export contract, seeded catalog; one codebase
building both a Windows server app (Express + better-sqlite3, `start.bat`)
and a fully offline installable Android PWA (sql.js + IndexedDB) deployed
to GitHub Pages with share-target integration; Playwright verification
suite covering offline boot, persistence, deep links and the six product
acceptance tests.
