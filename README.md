# agy-wallpaper

Lightweight, **100% offline** ASCII wallpaper themes and local model-quota chip for Antigravity, trimmed to **Aurora**, **Black Hole**, and **Radar**.

## Security & Architecture
- **Zero external network calls:** No auto-updater, no telemetry, no `child_process` spawning, and no `eval`/`vm` execution at runtime.
- **Local-only IPC (`src/main.js`):** Strict origin check allowing only top-level `https://127.0.0.1:<port>/` frames, storing validated preferences in `userData/agy-wallpaper-prefs.json`.
- **Local-only Quota (`src/preload.js`):** Queries Antigravity's own `127.0.0.1` language server RPC (`RetrieveUserQuotaSummary` / `GetUserStatus`).
- **Safe ASAR Patching (`manage.cjs`):** Verifies Electron ASAR integrity fuses, pre-compiles patched bundles via `vm.Script`, creates SHA-256 verified backups, and rolls back atomically on failure.

## Usage (PowerShell)

```powershell
# Check status without modifying files
node manage.cjs status

# Dry-run repack & integrity verification
node manage.cjs verify

# Install (close Antigravity completely first)
node manage.cjs install

# Restore original stock Antigravity
node manage.cjs uninstall

# Run automated tests
npm test
```

## Shortcuts & Commands
- **Toggle panel:** `Ctrl+Alt+W` (macOS: `Opt+Cmd+W`) or click **Themes** in the top bar
- **Slash command:** `/themes`, `/themes aurora`, `/themes blackhole`, `/themes radar`, `/themes off`

## Push to GitHub

```powershell
git init
git add .
git commit -m "feat: initial lightweight offline agy-wallpaper"
git branch -M main
git remote add origin https://github.com/abrhmjcl/agy-wallpaper.git
git push -u origin main
```
