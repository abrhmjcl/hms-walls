# agy-wallpaper

A lightweight, **100% offline** animated ASCII wallpaper and local model-quota mod for the **Antigravity** IDE/client, stripped down to three dark themes (**Aurora**, **Black Hole**, and **Radar Scope**) with a clean, collision-free top-bar layout.

> **Reference Repository:** Inspired by and refactored from [`erlttt0/antigravity-ascii-wallpapers`](https://github.com/erlttt0/antigravity-ascii-wallpapers) (MIT License).

---

## What This Project Is About

`agy-wallpaper` customizes Antigravity's visual shell (`app.asar`) without external network dependencies, background updaters, or UI bloat:

- **3 Animated ASCII Wallpapers:**
  - **Aurora** (`aurora`) — Layered aurora curtains, mountain ridges, lake reflection, and twinkling stars.
  - **Black Hole** (`blackhole`) — Relativistic Doppler-shifted accretion disk, event horizon, photon ring, and gravitational lensing arc.
  - **Radar Scope** (`radar`) — Sweeping polar radar with fading contacts, left-side dual-trace oscilloscope, and spectrum bars.
- **Readable Conversation Column:** Automatically detects the active chat/composer column (`calmBox`) and switches cells behind text into a subtle dithered edge-sketch so code and prose stay crisp.
- **Full UI Recoloring (Toggleable):** Matches Antigravity's CSS variables, sidebar, composer, menus, and native Windows/macOS title bar overlay to the selected theme.
- **Local Model-Quota Chip:** Displays remaining model quota (`Gemini XX%`) in the top bar by querying Antigravity's own local `127.0.0.1` language server RPC, with an expandable per-bucket breakdown popover.
- **Collision-Free Top-Bar Layout:** Positions the **Quota** and **Themes** pills cleanly in the top bar (`Center` by default, or switchable between `Center`, `Left`, and spaced `Right` under **Adjust → Top bar position**) so they don't crowd `Open IDE` or window controls.

---

## What Is Inside This Project

```text
agy-wallpaper/
├── manage.cjs           # Safe Electron app.asar patcher, verifier, and SHA-256 backup/restore CLI
├── package.json         # Project metadata, Node >= 18 engine requirement, and helper npm scripts
├── LICENSE              # MIT License (including upstream attribution)
├── .gitignore           # Excludes backups, temp files, and node_modules
├── README.md            # Documentation
├── src/
│   ├── main.js          # Minimal offline Electron main-process IPC preference store
│   ├── scenes.js        # Dual-pass canvas ASCII character-field engine (3 scenes)
│   └── preload.js       # Shadow DOM UI picker, quota reader, CSS theming, and top-bar layout
└── tests/
    └── smoke.test.cjs   # Zero-dependency Node test suite (node:test)
```

### File Breakdown

| File | Role |
| :--- | :--- |
| **`manage.cjs`** | Locates Antigravity's `app.asar`, verifies Electron's `EnableEmbeddedAsarIntegrityValidation` fuse is disabled, pre-compiles patched `dist/main.js` and `dist/preload.js` via `vm.Script`, rebuilds ASAR SHA-256 block hashes, and creates a verified `.agy-wallpaper.backup` + `.agy-wallpaper.json` receipt for atomic rollback/uninstall. |
| **`src/main.js`** | Registers `agy-wallpaper:get` and `agy-wallpaper:save` IPC handlers in Electron's main process. Strictly validates caller origin (`https://127.0.0.1:<port>/` top-level frame only) and preference schema, writing atomically to `userData/agy-wallpaper-prefs.json` so settings survive localhost port changes. |
| **`src/scenes.js`** | Self-contained 2-pass renderer (`drawAgyScene`) with pre-rendered glyph atlases (`ASCII`, `Braille`, `Blocks`, `Katakana`), cell-level diff caching, `Fine`/`Normal`/`Chunky` grid scales, and only the `aurora`, `blackhole`, and `radar` scene definitions. |
| **`src/preload.js`** | Injects the isolated Shadow DOM `#agy-wallpaper-controls` UI, handles `Ctrl+Alt+W` and `/themes` shortcuts, queries Antigravity's local `127.0.0.1` language server for quota status, recolors UI tokens, and calculates non-overlapping top-bar coordinates. |
| **`tests/smoke.test.cjs`** | Runs 5 automated checks: zero external URL audit, ASAR inspect/repack round-trip, fuse/legacy-marker rejection, headless mock rendering for all 3 scenes across all glyph modes, and IPC origin/schema enforcement. |

---

## How It Differs From the Reference Repo

Compared to [`erlttt0/antigravity-ascii-wallpapers`](https://github.com/erlttt0/antigravity-ascii-wallpapers):

1. **100% Offline & Zero Auto-Updater:** Removed the GitHub `version.json` poller, remote script downloader, `child_process.spawn` updater helper, and runtime `vm.Script` execution.
2. **~71% Smaller Runtime Payload:** Trimmed injected code from ~314 KB (`4` files) down to ~89 KB (`src/scenes.js`, `src/preload.js`, `src/main.js`).
3. **No Extra Bloat:** Removed `model-slider.js` (~2,300 lines), 50 unused themes, search/filter/shuffle controls, and `ipcRenderer.invoke` agent-reactivity hooking.
4. **Cleaner Top-Bar Spacing:** Fixed right-corner crowding and icon clipping with collision-aware spacing and configurable `Center` / `Left` / `Right` placement.

---

## Usage

**Requirements:** Node.js 18+ (`node -v`). Zero npm packages required.

```powershell
# Check current installation status (read-only)
node manage.cjs status

# Dry-run ASAR rebuild and SHA-256 verification (read-only)
node manage.cjs verify

# Install patch (close Antigravity completely, including tray icon, first)
node manage.cjs install

# Restore original stock Antigravity from backup
node manage.cjs uninstall

# Run automated tests
npm test
```

### Shortcuts & Controls
- **Open/Close Picker:** `Ctrl+Alt+W` (macOS: `Opt+Cmd+W`) or click **Themes** in the top bar
- **Slash Commands:** `/themes`, `/themes aurora`, `/themes blackhole`, `/themes radar`, `/themes off`
- **Adjust Drawer:** Customize **Intensity**, **Glyphs**, **Grid**, **Top bar position**, **Theme app**, and **Show quota**

---

## Reference & License

- **Reference Repo:** [`erlttt0/antigravity-ascii-wallpapers`](https://github.com/erlttt0/antigravity-ascii-wallpapers)
- **License:** [MIT License](./LICENSE)
