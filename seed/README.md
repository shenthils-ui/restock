# Seed files

Two plain CSVs, edited by hand, loaded by `npm run seed:meals`. They ship with
a header and three example rows so the format is unambiguous — replace those
rows with your own data, the loader has no opinion about what is in them.

Both files are idempotent: running the seed twice updates existing rows rather
than duplicating them. Matching is by name (store, section name, ingredient
name), normalised the same way the rest of Restock normalises names, so
`Bio-Planet` and `bioplanet` are the same store.

## sections.csv

The walk order through one shop. This is the entire store-layout model —
there is no store-specific code anywhere (AD4).

| column | meaning |
| --- | --- |
| `store` | store name; created if it does not exist |
| `section` | aisle or zone name, as you would describe it out loud |
| `sort_order` | ascending along your actual walk; leave gaps (10, 20, 30) so a forgotten aisle can be slotted in later without renumbering |

Get the order right by walking the shop once with the list in hand. It is the
difference between a list you work top to bottom and a list you backtrack
through.

## ingredients.csv

The ingredient catalogue with per-100 g nutrition, and optionally the pack the
shop sells it in.

| column | meaning |
| --- | --- |
| `name` | ingredient name; matches an existing Restock item or creates one |
| `category` | Restock category, e.g. `Vegetables` |
| `default_unit` | how you measure it in a recipe: `g`, `kg`, `ml`, `l` or `piece` |
| `kcal_100g` … `fibre_100g` | nutrition per 100 g, from the pack |
| `density_g_per_ml` | only for things measured by volume — oil is about 0.91 |
| `grams_per_piece` | only for things counted — one egg is about 55 |
| `nutrition_source` | where the numbers came from, e.g. `pack`, so a doubtful row can be rechecked |
| `store`, `section` | which shop and aisle; both blank means no pack mapping |
| `pack_size`, `pack_unit` | what the shop actually sells — 200 g, 500 ml, 1 piece |
| `price_cents` | EUR cents, optional, not used for optimisation |

Nutrition is stored per 100 g and every quantity is converted to grams before
it counts. Something measured in `ml` needs `density_g_per_ml`, something in
`piece` needs `grams_per_piece`; without them the ingredient still works on the
shopping list but reports its macros as unknown rather than as zero.

An ingredient with no `store`/`section`/`pack_size` is still perfectly usable.
It lands in an "Unmapped" group at the end of the shopping list, in the
quantity the meals actually need, with no pack rounding applied.

Aim for the 60 to 100 things you genuinely buy. Coverage of your real basket
matters far more than the size of the catalogue.
