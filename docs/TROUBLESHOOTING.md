# Troubleshooting Guide

## Install & build

**`start.bat` closes immediately / says Node is missing**
Install Node.js LTS from nodejs.org, then reopen `start.bat`. If Node was
just installed, the PATH change needs a fresh window.

**`npm install` fails building `better-sqlite3`**
Use an LTS Node (20/22). Prebuilt binaries exist for LTS; exotic versions
force a source build that needs a C++ toolchain.

**Build fails with "Cannot find package"**
`node_modules` is stale — delete it and `npm install` again (on the laptop:
delete `.first-run-done` and rerun `start.bat`).

## Server build (laptop)

**Phone shows "Can't reach the server"**
The friendly error screen with Retry means the app loaded but the API is
unreachable: check that the `start.bat` window is still open, both devices
are on the same Wi-Fi, and Windows Firewall allowed Node (re-run and accept
the prompt). The correct URL is printed in the console window.

**Port already in use**
Another Restock (or other app) is on 8787. Close it, or start with a
different port: `set PORT=9000` then `npm start`.

**Where is my data? / backing it up**
`data/restock.db` next to `start.bat` (plus `-wal`/`-shm` companions while
running). Copy the folder while the server is stopped, or use Settings →
Export backup for a portable JSON file.

## Standalone PWA (phones)

**The Pages URL shows 404**
Repo Settings → Pages → Source must be **"GitHub Actions"**, and the
*Deploy to GitHub Pages* workflow must have run green at least once.

**App doesn't update after a new deploy**
Open the installed app once while online; the service worker fetches the
new version in the background and applies it on the next launch. Two opens
after a deploy is normal.

**"Add to Home screen" doesn't offer Install**
Use Chrome (not an in-app browser). The manifest requires the exact Pages
URL — open `https://<user>.github.io/<repo>/`, not a redirect of it.

**Sharing from WhatsApp doesn't list Restock**
The share target registers when the PWA is *installed*, not merely
bookmarked. Reinstall via Add to Home screen. Fallback that always works:
copy the message, open Restock → Import → paste.

**Data disappeared after clearing browser storage**
The PWA stores everything in the browser's IndexedDB; "Clear browsing
data" for the site deletes it. Restore from your latest backup file
(Settings → Import backup). Export a backup once in a while.

**iPhone?**
The app loads and works in Safari, but installation with share-target
integration is Android/Chrome-only in v1.

## Sync

**"Already imported — nothing changed"**
Not an error: that bundle was applied before. Bundles are idempotent by
design.

**Partner's items show up twice on my list**
Both of you added the same item independently — the entries are distinct.
The import preview marks such rows "already on list" so you can skip them;
during a trip, just check both off.

**A removed item came back after importing a bundle**
Removing an entry is local-only (v1 rule). If the other phone still has the
entry open, its bundles re-announce it — but an entry you removed stays
removed on your phone; only *new* entries appear. If it was re-added as a
new entry on the other phone, it will genuinely come back.

**The bundle text got mangled**
Only the single `RSTK1:` line matters and it survives WhatsApp intact.
If a preview says the bundle can't be read, re-share it from the sender
(Share sync) rather than forwarding a forwarded copy.

## Predictions

**An item never shows up in Due**
It needs ≥3 recorded purchases on this phone (syncs count), spread over
≥2 different days, and no open list entry. Check the item's detail page:
"Times bought" and "Median interval" show exactly what the app knows.
Backfill old receipts (History → + Past purchase) to warm it up.

**Due shows something I just bought**
Did the purchase get recorded? Buying outside trip mode (just deleting the
entry) records nothing. Always check items off in a trip — that *is* the
data entry.

## Performance

The database is a single in-memory SQLite image; a household's decade of
shopping is a few MB. If the standalone app ever feels slow to boot, check
DevTools → Application → IndexedDB for an unexpectedly huge `sqlite-db`
entry — and please file an issue, that's a bug, not a usage problem.

## Recovery, worst case

1. Export a backup from any device that still works (Settings).
2. On the broken device: Settings → Reset all data (or clear site storage /
   delete `data/restock.db`).
3. Import the backup. Identity, list, history — everything returns.
