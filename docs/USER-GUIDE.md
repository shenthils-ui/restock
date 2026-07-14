# Restock User Guide

## What Restock is

Restock keeps a two-adult household stocked without anyone maintaining a
pantry spreadsheet. The core idea: **checking off an item while shopping is
the only routine data entry.** Each check-off is recorded as a purchase, and
from those purchases the app learns each item's buying rhythm, warns you
when something is probably running out, and keeps both phones in agreement
by exchanging small text bundles over WhatsApp.

It never talks to a server. All data lives on your own device.

**Target users:** two people sharing groceries, each with the app installed
on an Android phone (a laptop install works the same way with a mouse).

## Main concepts

- **Item** — a thing you buy, with a canonical name, category, and optional
  *aliases* (other spellings/languages that should match it).
- **List entry** — an item (or free-text line) currently on the shopping
  list, with quantity, note, and a "?" *check-first* flag.
- **Trip** — a shopping session. Check-offs during a trip become
  **purchases** (the permanent history).
- **Staple** — one of a handful of essentials whose exact stock you track
  (eggs, rice, oil). Deliberately opt-in per item.
- **Bundle** — the sync payload: a readable list plus one `RSTK1:` line,
  sent through any messaging app.

---

## The List screen (home)

![List screen](screenshots/02-list.png)

- **Add box** — type to search canonical names *and* aliases; tap a match to
  add it. No match: create a new item (name + category) or add the text as
  an unsorted line.
- Entries are grouped by category; free-text lines appear under
  **Unsorted**. Each row shows qty/unit, a smaller note, a **?** badge for
  check-first entries, and a subtle badge showing where the entry came from
  (parsed / due / stock / synced).
- Tap a row to edit its quantity or note, or to **Remove** it. Removals are
  local only — they do not sync (see [What syncs](#what-syncs-and-what-doesnt)).
- **Due** — collapsible section of items whose buying rhythm says you're
  out. **Add** puts it on the list; **Snooze** hides it for half a cycle.
- **Staples** — collapsible panel with one-tap **−** when you use one (and
  **+** for corrections). Low staples are highlighted.
- Footer: **Start trip**, **Share sync**, and the drift indicator ("Last
  exchange with Ben: 2 days ago").

## Shopping: trip mode

![Trip mode](screenshots/04-trip-mode.png)

**Start trip** asks which store (optional) and switches the list to big
rows with big checkboxes — designed for one hand in a busy aisle.

- **Tap the checkbox** as an item lands in the cart. That single tap records
  the purchase (quantity from the entry, store from the trip, date now).
- A small dark editor pops up: adjust the quantity, type a price, or ignore
  it — **Skip** and carry on. Price entry is never required.
- **Undo** in that editor reverses a mis-tap completely (entry reopens, the
  purchase is erased). It's only offered right after the tap, before
  anything has been shared.
- Checked items sink to an **"In the cart"** section at the bottom.
- Something not on the list? Type it in the add box — it is added *and*
  checked in one step, with the same price/undo editor.
- Started a trip by accident? **Cancel** (visible until you check something)
  closes it without any bundle.
- **Finish trip** closes the trip and immediately opens the share sheet with
  the sync bundle — sharing is the natural closing act of every trip. If the
  share sheet isn't available, the bundle appears in a dialog with a Copy
  button.

![Share bundle](screenshots/06-share-bundle.png)

## Syncing two phones

The bundle you share after a trip contains: all open list entries, recent
check-offs, and the last 60 days of purchases (overlap between bundles is
expected and harmless — importing the same thing twice changes nothing).

On the receiving phone, either:

- WhatsApp: long-press the message → **Share → Restock**, or
- copy the message and paste it into the **Import** screen.

A preview shows "From Anna: 5 list items, 12 purchases" — tap **Apply**.
Re-importing a bundle you already applied shows *already imported* and does
nothing. You can also send a bundle at any time without a trip:
**Share sync** on the list screen or in Settings.

### What syncs and what doesn't

- ✅ Open list entries, check-offs (they clear the matching entries on the
  other phone), purchases (last 60 days), items, aliases, staple settings.
- ❌ Manual removals and edits of list entries (v1 simplification — entries
  leave both phones by being checked off in a trip).
- ❌ Staple *stock counts* — each phone tracks its own count; only the
  staple flag, unit and minimum travel.

## Importing a pasted WhatsApp list

![Import preview](screenshots/03-import-preview.png)

Paste anything into **Import** — including raw WhatsApp exports with
`[09:03, 7/7/2026] Anna:` prefixes. The parser understands, per line:

- A store name or alias (e.g. `Bioplanet :::`) sets the store context.
- Trailing `?` → check-first flag (`Egg?`).
- A hyphen-attached number → quantity (`Broccoli -1`, `Avocado -5`), a
  known unit word after it → unit (`Carrot -1 pack`), and remaining
  hyphen segments → note (`Tofu- hobbit- big pack-2` → qty 2, note
  "hobbit, big pack").
- Names match your catalog exactly (including aliases) or fuzzily:
  `Leak-1` shows "→ Leek", `Walnut` shows "→ Walnuts?" — one tap confirms
  and the spelling is remembered forever as an alias.
- Unknown lines offer three choices: create a new item, keep as text, or
  ignore — with "always" to permanently ignore recurring non-items like a
  "Fruits" header.
- Items already on the list are marked *already on list* so you can skip
  duplicates.

Nothing is committed until you tap the button under the preview.

## Catalog and item detail

![Item detail](screenshots/05-item-detail.png)

**Catalog** lists every item, searchable, grouped by category. Item detail
lets you rename (with duplicate protection), recategorize, set a default
unit, manage aliases, and see the item's buying rhythm: times bought,
median interval, last purchase, full history with gaps and prices.

**Staples:** flip the toggle (a deliberate act — staples are meant for a
handful of essentials), set the unit, minimum and current stock. When the
stock drops below the minimum and the item isn't already on the list, it
adds itself with a *stock* badge. Check-offs add the purchased quantity
back onto the stock.

**Snooze state** is shown here too and can be lifted early.

## History and backfill

![History](screenshots/07-history.png)

Purchases newest-first, filterable by item and store. **+ Past purchase**
enters old receipts or remembered trips; backfilled purchases sync and feed
the predictions like any others (they don't touch staple stock — they're in
the past).

## Due predictions — how they work

After an item has **3 or more purchases**, the app computes the median gap
between purchase dates. When the days since the last purchase reach that
median, the item appears in **Due**; at 1.3× the median it's marked
*overdue*. Items already on the list are never suggested, items below the
threshold stay silent (the app must not guess), and **Snooze** hides an
item for half its cycle. No seeded or faked history — predictions come only
from real shopping.

## Backups

![Settings](screenshots/08-settings.png)

- **Export backup** (Settings) downloads one JSON file containing
  everything, identical on both builds.
- **Import backup** replaces *all* data on the device with the file's
  contents (double-confirmed; malformed files are rejected without touching
  anything). This is how you move a household's data between laptop and
  phone, or onto a new phone.
- **Export purchases** produces a date-ranged, stable JSON bridge file for
  future sibling apps (budgeting, nutrition).

## FAQ

**Do both phones need the laptop?** No. The installed PWA is fully
self-contained; the laptop build is just an alternative home for the same
app.

**What if we both add the same item?** You'll see it twice (the import
preview warns "already on list" so you can skip it). Checking either copy
records the purchase; check both off during a trip and they both clear.

**Can I use it offline in the shop?** Yes — the app works with no
connection at all. You only need connectivity to *send* the WhatsApp
message, which can happen later ("share later" — the bundle can be
re-shared any time via Share sync).

**Wrong tap on a checkbox?** Tap **Undo** in the editor that pops up.

**Prices — do I have to enter them?** Never. They're an optional extra for
the price history and future budget exports.

## Known limitations (v1, by design)

- Manual list removals/edits don't propagate to the other phone.
- Staple stock is per-device.
- No barcode scanning, charts, recipes, reminders, or automatic sync.
- iOS: the app runs in the browser, but share-target install is
  Android/Chrome only.
