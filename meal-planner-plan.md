# Meal Planner: module inside Restock

Scope: weekly meal plan generation, macro-checked, producing a store-ordered shopping list.
Target stack (existing suite): React + Vite + Tailwind, SQLite, dual PWA / local-server build, no cloud.

Note on sources: the referenced repo could not be retrieved, so nothing here is derived from that codebase. Everything below is derived from the post text and from your existing stack.

---

## 1. Requirements, extracted from the post

Functional:

- F1. Generate a weekly plan of 1 breakfast, 1 lunch, 2 dinners. Each breakfast and lunch yields 3 to 5 servings. Dinners carry leftovers. Counts are configurable, not fixed.
- F2. Every meal is 4 to 7 ingredients and has four roles filled: vegetable, protein, grain, flavour base.
- F3. Plan must hit per-person targets for kcal, protein, carbohydrate, fat, fibre.
- F4. Plan must respect hard dietary exclusions and soft dislikes, per person.
- F5. Output a shopping list ordered to match the physical walk order of one specific store.
- F6. Each shopping list line shows which meal or meals it belongs to, so quantity can be adjusted or the item substituted in-store.
- F7. Variety: do not repeat a meal, or the same dominant ingredient, inside a cooldown window.
- F8. Read the weekly promotions folder and prefer discounted items where they fit the constraints.
- F9. No fixed day-of-week assignment. The plan is a pool of meals for the week, cooked in any order.
- F10. Method stays freeform. The app specifies components and quantities, not a cooking procedure.

Non-functional:

- N1. Two users, two phones, no account system.
- N2. Shopping mode must work with no network in the store.
- N3. Plan and list must export as plain text for WhatsApp.
- N4. Deliberate underplanning. The system should refuse to fill a full 21-meal week.

Non-goals:

- Not a recipe app. No step-by-step instructions, no photos, no timers.
- No calendar or day assignment.
- No calorie logging or intake tracking. Targets are planning inputs only.
- No price optimisation. Promotions are a tiebreaker, not an objective function.

---

## 2. Architecture decisions

**AD1. The model composes, the app computes.**
A language model must never produce a nutrition number. It selects ingredients and names meals. All kcal, protein, carbohydrate, fat and fibre figures are computed by the app from the ingredient table by quantity. The app then validates the composed plan against targets and rejects it if out of tolerance. This is the single most important rule in the design. Generated macro figures are plausible and wrong, and there is no way to detect that at read time.

**AD2. Plan generation is a bounded step behind a file contract, not an embedded service.**
The app writes `plan-request.json` and reads `plan-response.json`. Three interchangeable fillers:

1. Claude Code or a Claude session, run manually once a week.
2. A direct API call from the local server build, if you later want it automatic.
3. Hand editing, for when you already know what you want.

This keeps the app itself fully offline and keeps the one outbound dependency explicit, swappable and auditable. It also means the whole app is testable with fixture JSON and no network.

**AD3. Generation is constrained retrieval, not free invention.**
The request payload contains the candidate ingredient list from your own database only. The model may not introduce an ingredient that is not in the catalogue. This removes the failure mode where the plan calls for something the store does not stock.

**AD4. Store layout is data, not code.**
`store_section.sort_order` is the walk order. Changing store or aisle layout is a data edit. No store-specific logic anywhere in the codebase.

**AD5. Pack size is a first-class concept.**
Recipes need 150 g of something, the store sells 200 g. The shopping list must round up to purchasable units and push the surplus into pantry stock, which the next plan then consumes. Unmodelled surplus is the direct cause of the uneaten vegetable problem described in the post.

**AD6. It is a module, not an app.**
Shares the Restock SQLite database, pantry table, ingredient table and shell. New tables are namespaced `mp_`. Restock keeps working if the module is disabled.

---

## 3. Data model

Reused from Restock (assumed to exist, adapt names):

- `ingredient` — canonical item. Add columns if missing: `kcal_100g`, `protein_100g`, `carb_100g`, `fat_100g`, `fibre_100g`, `density_g_per_ml`, `grams_per_piece`, `nutrition_source`.

  Nutrition is stored per 100 g, so every quantity must reach grams to be counted.
  `density_g_per_ml` bridges volume to mass. `grams_per_piece` bridges count to
  mass, and without it an ingredient bought by the piece — an egg, an avocado —
  can carry no macros at all. Both are nullable. A quantity that cannot be
  converted to grams is reported as unknown and never silently treated as zero,
  because a zero here reads as "this meal has no protein" and is indistinguishable
  from the truth at a glance.
- `pantry_stock` — on-hand quantity per ingredient.
- `store`, `store_section` — add `sort_order` on section if missing.
- `store_product` — ingredient to SKU, `pack_size`, `pack_unit`, `price_cents`, `section_id`.

New:

```
mp_person            id, name, kcal_target, protein_g, carb_g, fat_g, fibre_g
mp_rule              id, person_id, ingredient_id | tag, mode(exclude|avoid|prefer), note
mp_meal              id, name, slot(breakfast|lunch|dinner), base_servings,
                     flavour_base_id, cuisine_tag, source(seed|generated|manual),
                     created_at, last_planned_at, times_planned
mp_meal_item         meal_id, ingredient_id, qty, unit, role(veg|protein|grain|flavour|other)
mp_plan              id, week_of, status(draft|shopping|active|closed), notes
mp_plan_slot         plan_id, meal_id, slot, servings, computed_macros_json
mp_list_item         plan_id, ingredient_id, section_id, needed_qty, needed_unit,
                     pantry_qty, buy_packs, buy_qty, checked, substituted_note
mp_list_item_source  list_item_id, meal_id, qty_contributed
mp_feedback          plan_slot_id, cooked(bool), rating(1-5), wasted(bool), note
mp_promo             store_id, ingredient_id, valid_from, valid_to, note, imported_at
```

`mp_list_item_source` is what makes F6 work. Do not collapse it into a text field.

---

## 4. Product map

```
Restock
├─ Pantry            (existing)
├─ Shopping          (existing, receives generated lists)
└─ Meals             (new module)
   ├─ Library        browse, edit, add meals; tag roles; archive
   ├─ Profiles       per-person targets and rules
   ├─ Plan           the week: slots, swap a meal, macro panel with
   │                 pass/fail per target, regenerate one slot
   ├─ Generate       build plan-request.json, import plan-response.json,
   │                 validation report before commit
   ├─ Shop           in-store view: section-ordered, large tap targets,
   │                 meal attribution per line, offline, no navigation chrome
   ├─ Close-out      end of week: cooked / not cooked, rating, waste flag
   └─ Promo import   paste or file, maps to catalogue ingredients
```

Screen priority for the in-store view: one line per item, section headers pinned, item name at full size, quantity and pack count secondary, meal names as small chips underneath. Tap anywhere on the row to check. Nothing else on screen.

---

## 5. Generation contract

`plan-request.json`:

```json
{
  "week_of": "2026-08-03",
  "slots": [
    {"slot": "breakfast", "count": 1, "servings": 4},
    {"slot": "lunch", "count": 1, "servings": 4},
    {"slot": "dinner", "count": 2, "servings": 3}
  ],
  "people": [{"name": "A", "kcal": 0, "protein_g": 0, "carb_g": 0, "fat_g": 0, "fibre_g": 0}],
  "rules": {"exclude": [], "avoid": [], "prefer": []},
  "catalogue": [{"id": 0, "name": "", "role": "", "unit": "", "in_promo": false}],
  "pantry": [{"id": 0, "qty": 0, "unit": ""}],
  "cooldown": {"meal_weeks": 6, "dominant_ingredient_weeks": 2},
  "recent": [{"meal_id": 0, "name": "", "planned_weeks_ago": 0}],
  "constraints": {
    "items_per_meal": [4, 7],
    "required_roles": ["veg", "protein", "grain", "flavour"],
    "catalogue_only": true
  }
}
```

`plan-response.json`:

```json
{
  "meals": [
    {
      "slot": "dinner",
      "name": "",
      "cuisine_tag": "",
      "items": [{"ingredient_id": 0, "qty": 0, "unit": "", "role": ""}]
    }
  ],
  "notes": ""
}
```

No macro fields in the response. If the model emits them, discard them.

Validator, run on import, before anything is written:

1. Every `ingredient_id` exists in the catalogue sent. Reject otherwise.
2. Item count per meal within bounds, all required roles present.
3. No `exclude` ingredient present anywhere.
4. No meal name or dominant ingredient inside its cooldown window.
5. Computed per-serving macros within tolerance of target. Default tolerance: protein and fibre at or above target, kcal within 15 percent, carb and fat within 25 percent.

### Comparison basis

Targets on `mp_person` are per person per day. A plan is a pool of servings, not
a set of days, so the two views compare against different denominators:

- **Per serving.** Average macros per serving, against `target / meals_per_day`
  (`meals_per_day` defaults to 3, stored in `meta`). Also computed per slot, so a
  single protein-poor meal is visible even when the week averages out.
- **Per week.** Plan totals divided by the number of people, against
  `target × days_covered`, where `days_covered = servings_per_person / meals_per_day`.

Coverage is reported alongside, never hidden. Underplanning is deliberate (N4),
so a plan that covers three days of a seven-day week is working as intended and
must not be rendered as five failed targets.

Failures render as a report with a per-rule pass/fail line and a regenerate button for the offending slot only. Never auto-accept a partial pass.

---

## 6. Build phases

**Phase 0. Schema and seed.** Migrations for the `mp_` tables. Nutrition columns added to `ingredient`. Seed script for one store's sections in walk order. Seed 60 to 100 ingredients you actually buy, with per-100 g nutrition.
Done when: migrations run forward and back, seed loads, section order matches a real walk through the shop.

**Phase 1. Library and manual plan.** Add and edit meals. Build a week by hand from the library. Macro panel computes and shows pass/fail. Shopping list generated: aggregate quantities, subtract pantry, round up to pack size, sort by section, attach meal sources.
Done when: a hand-built week produces a correct list, verified line by line against manual arithmetic on at least two weeks. This phase alone delivers most of the value and requires no model.

**Phase 2. Shop mode.** Offline, section-ordered, check off, substitution note per line, WhatsApp text export.
Done when: the full list can be worked through in airplane mode and state survives a reload.

**Phase 3. Generation.** Request builder, response import, validator, per-slot regeneration.
Done when: a deliberately bad fixture response fails on each of the five validator rules independently.

**Phase 4. Feedback loop.** Close-out screen. `last_planned_at` and `times_planned` maintained. Cooldown enforced from real history. Waste flag feeds a report of ingredients repeatedly bought and not used.
Done when: a meal planned last week cannot be planned again inside its window without an explicit override.

**Phase 5. Promotions.** Import path, matching to catalogue, `in_promo` flag surfaced to the request builder and to the library.
Done when: a promo import changes generator input without changing any other behaviour.

Do not build phases out of order. Phase 1 tells you whether the concept works for the two of you before any generation code exists.

---

## 7. Risks

| Risk | Handling |
| --- | --- |
| Nutrition data quality for Belgian products | Enter your own values for the core 60 to 100 items, from the pack. Open Food Facts is a candidate bulk source, but verify coverage and licence terms yourself before depending on it. Mark every row with `nutrition_source`. |
| Model invents ingredients or quantities | AD3 plus validator rule 1. Non-negotiable. |
| Promo folder access | Treat as manual paste first. Automated retrieval of a retailer's folder may breach their terms. Decide that separately, keep the import interface identical either way. |
| Pack size surplus accumulates | Phase 4 waste report. If an ingredient shows up wasted twice, it should get an `avoid` rule. |
| Over-planning creeps back in | Slot counts default low and the UI should show remaining servings against household size, not empty days to fill. |
| Two-device conflict | **Decided: last-write-wins with attribution.** A lock cannot be honestly enforced here — the two phones have no live channel (sync is manual bundle exchange) and in the store there is no network at all, so a lock could never be checked at the moment of writing. Every check-off is stamped with device and time, and the shop header names who last touched the list. |

---

## 8. Open decisions for you

1. Which store, and does its section layout differ between the branches you use.
2. Household size and whether both profiles have different targets or one shared target.
3. Whether generation stays manual (Claude Code weekly) or gets automated later. Affects nothing before Phase 3.
4. ~~Plan lock versus last-write-wins for two phones.~~ Decided in section 7:
   last-write-wins with attribution, because a lock cannot be enforced by an
   architecture with no shared server at shopping time.
