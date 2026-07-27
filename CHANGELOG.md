# Changelog

All notable changes to Restock. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/); versions are app-level
(the data formats carry their own version fields).

## Unreleased

### Added
- **Meals module (Phases 0 and 1)** — weekly meal planning inside Restock,
  spec in [meal-planner-plan.md](meal-planner-plan.md). Schema version 2:
  new `mp_` tables plus nutrition columns on the existing `items` table.
  - **Library**: meals of 4 to 7 ingredients, each tagged vegetable, protein,
    grain or flavour base. Archive rather than delete, so old plans stay
    readable.
  - **Profiles**: per-person daily targets and exclude / avoid / prefer rules.
  - **Plan**: build a week by hand from the library and set servings per meal.
    A week is a pool of meals — no day assignment exists in the UI or schema.
  - **Macro panel**: pass or fail against every target with the tolerance
    shown, computed from the ingredient table and never from anything typed
    into a screen. Coverage is stated rather than judging a deliberately short
    week against a full one, and incomplete nutrition is reported instead of
    being counted as zero.
  - **Shopping list**: aggregates across meals, subtracts pantry stock, rounds
    up to whole packs, sorts by aisle walk order, and records every
    contributing meal per line. Degrades rather than fails — an unmapped
    ingredient groups at the end, an unconvertible quantity is flagged on its
    line. Plain-text export for WhatsApp.
  - Unit conversion across g, kg, ml, l and piece, with `density_g_per_ml`
    and `grams_per_piece` as explicit bridges. Volume never silently becomes
    weight at 1:1.
  - `npm run seed:meals` loads two hand-edited CSVs (aisle order, ingredients
    with per-100 g nutrition); idempotent, so re-running after an edit updates
    rather than duplicates. The PWA, whose database lives in the browser out of
    reach of a Node script, loads the same two files through
    **Meals → Library → Ingredient data**.
  - `npm run test:meals` (305 assertions on both engines, including migration
    parity against a frozen v1 schema) and `npm run verify:meals-ui` (screens
    driven in a real browser), both wired into `npm run verify`.

- **Shop mode (Phase 2)** — schema version 3. A full-bleed in-store screen with
  no navigation chrome: pinned section headers, one large row per item, tap
  anywhere on the row to check it off, meal attribution as chips underneath,
  and a substitution note per line. Works with no network and survives a
  reload, which is the phase's acceptance criterion and is tested by putting
  the browser genuinely offline before a single item is checked.
  - Starting a trip **freezes** the list: pack size and section order are
    copied onto the row, so re-importing the seed CSVs mid-week cannot move
    quantities or reorder aisles while someone is standing in the shop.
  - Recomputing a list mid-trip preserves check-off state and substitution
    notes, keyed by ingredient — editing the plan must not empty the basket.
  - **Two-phone conflicts: last-write-wins with attribution.** A lock is not
    enforceable here — the phones have no live channel and there is no network
    in the store — so every check-off is stamped with device and time and the
    header names who last touched the list. Recorded in the spec.
  - WhatsApp export from the frozen list, with checked lines struck through.

### Fixed
- `migrate()` never advanced its version counter, so the first migration case
  added to it would have looped forever. Found while adding one.
- Meal items reported the ingredient's id as their own, because the join
  selected both `mp_meal_item.*` and `items.id` and the second won. Editing or
  removing an item addressed the wrong row. Found by the browser pass.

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
