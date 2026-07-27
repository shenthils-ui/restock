# Restock

Local-first household grocery app. Two builds from one codebase:

- **server** — Node + Express + better-sqlite3, runs on the laptop (`npm start`).
- **standalone** — React PWA with sql.js (SQLite in WebAssembly) persisted to
  IndexedDB, no backend at all.

All business logic lives in `shared/` as functions over a db handle, so the
exact same code runs on both engines. Never write a second implementation for
one build. `shared/sqljs-adapter.js` makes sql.js look like better-sqlite3.

Layout:

```
shared/      schema, api, parser, sync bundles, normalization — the whole app
src/         React screens; src/rpc.js picks the engine at build time
server/      Express host for the server build
scripts/     tests and build verification
```

Tests run against **both** engines. `npm run verify` is the gate: lint, shared
tests, both builds, both verification passes.

## Meals module

Spec: meal-planner-plan.md in repo root. It is authoritative. If code and spec
disagree, the spec wins or the spec gets changed first, in a separate commit.

Rules for this module:
- New tables are prefixed mp_. Do not rename or restructure existing Restock tables.
  If an existing table needs a column, add it in its own migration and say so.
- No new runtime dependencies without asking. Stack is React, Vite, Tailwind, SQLite.
- No network calls from the app. Plan generation happens through JSON files on disk.
- Nutrition figures are always computed from the ingredient table. Never accepted
  from an external payload, never hardcoded in a component.
- Every quantity carries a unit. No bare numbers in the schema or in function
  signatures.
- Metric units and EUR only.
- Build one phase at a time. Do not start the next phase without being asked.

### How the spec maps onto this codebase

The spec's section 3 assumes table names that predate this repo. The mapping:

| Spec name | Here |
| --- | --- |
| `ingredient` | existing `items` table, plus nutrition columns |
| `pantry_stock` | existing `items.stock` / `items.default_unit` — no separate table |
| `store` | existing `stores` |
| `store_section` | new `mp_store_section` |
| `store_product` | new `mp_store_product` |

Migrations are not files. `shared/schema.js` holds `SCHEMA_SQL` for fresh
databases and a `migrate()` switch keyed on `PRAGMA user_version`, bumped via
`SCHEMA_VERSION` in `shared/constants.js`. Both paths must produce an identical
database — there is a test that asserts exactly that.
