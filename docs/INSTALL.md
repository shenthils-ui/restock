# Installation Guide

Restock ships as one codebase with two runnable forms. Install whichever
fits (or both — they share the same data format, moved via backup files):

| Form | Where it runs | Storage |
|---|---|---|
| **Standalone PWA** | Android phone (Chrome), any modern browser | Browser IndexedDB, fully offline |
| **Server build** | Windows/macOS/Linux machine with Node.js | SQLite file on disk |

## System requirements

- **Phones:** Android with Chrome (any recent version). iOS is not a v1
  target (the app loads in Safari but the share-target integration is
  Android-only).
- **Laptop/server:** Node.js **18 or newer** (22 LTS recommended), ~300 MB
  disk for dependencies. Windows, macOS and Linux all work; `start.bat` is
  Windows-specific, other platforms use `npm start`.
- **Build machine / CI:** the same Node.js requirement. No other tools.

## A. Standalone PWA via GitHub Pages (the normal way)

1. Push this repository to GitHub.
2. One-time setting: repo **Settings → Pages → Source** → select
   **"GitHub Actions"**.
3. Push to `main` (or run the *Deploy to GitHub Pages* workflow manually).
   The workflow builds the standalone target with the correct `/repo-name/`
   base path and publishes it.
4. On each phone: open `https://<user>.github.io/<repo>/` in Chrome → menu
   (⋮) → **Add to Home screen** → **Install**.

**Verification:** open the installed app, turn on airplane mode, and reopen
it — it must load and work fully offline. The Pages URL is only contacted
again when you open the app online (to pick up app updates).

> Any static host works, not just GitHub Pages: build with
> `VITE_BASE=/your/path/ npm run build:standalone` and upload
> `dist-standalone/`. The host must serve `404.html` for unknown paths (or
> rewrite all paths to `index.html`).

## B. Windows laptop (server build)

1. Install Node.js LTS from <https://nodejs.org/> (default settings).
2. Double-click **`start.bat`**.
   - First run: installs dependencies and builds the frontend (a few
     minutes), then starts the server.
   - Later runs: starts immediately (delete the `.first-run-done` file to
     force a rebuild, e.g. after pulling an update).
3. The browser opens `http://localhost:8787`; the console window prints a
   LAN URL like `http://192.168.1.23:8787` for phones on the same Wi-Fi.

**Verification:** the console prints "Restock is running", and the browser
shows the list screen after asking for a device name.

## C. Manual / other platforms

```bash
npm install
npm run build          # frontend for the server -> dist/
npm start              # serves app + API on http://0.0.0.0:8787
```

For development setups, see the [Developer Guide](DEVELOPER.md).

## Common installation problems

| Symptom | Cause / fix |
|---|---|
| `start.bat` says Node.js is not installed | Install Node.js LTS, then run `start.bat` again. If you just installed it, close and reopen the window (PATH refresh). |
| `npm install` fails on `better-sqlite3` | It ships prebuilt binaries for LTS Node versions. Use Node 20/22 LTS rather than an odd-numbered or brand-new release. |
| Phone can't reach the laptop URL | Both devices must be on the same Wi-Fi; allow Node through the Windows firewall prompt on first start. |
| Pages deploy is green but URL 404s | The Pages **Source** setting must be "GitHub Actions" (not "Deploy from a branch"). |
| Installed PWA shows an old version | Open it once while online; the service worker downloads the update and applies it on the next launch. |

More in the [Troubleshooting Guide](TROUBLESHOOTING.md).
