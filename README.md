<div align="center">
  <img src="ui/assets/icon.png" alt="Novium Logo" width="96" height="96" />
  <h1>Novium</h1>
  <h2>All-in-One Windows Achievement Tracker, Playtime Companion & Game Save Manager</h2>
  <p>
    <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D4?style=flat-square&logo=windows" alt="Windows 10/11 x64" />
    <img src="https://img.shields.io/badge/Stack-Tauri%20v2%20%C2%B7%20Rust%20%C2%B7%20WebView2-FFC131?style=flat-square&logo=tauri" alt="Tauri v2 + Rust" />
    <img src="https://img.shields.io/badge/License-MIT-22C55E?style=flat-square" alt="MIT License" />
  </p>
</div>

**Novium** is a fast, lightweight Windows desktop application built with **Tauri v2**, **Rust**, and **WebView2** that unifies PC achievement tracking, session playtime logging, automated game-save backups, and real-time in-game unlock notifications in a single native app. Instead of juggling separate trackers, Playnite extensions, or external backup scripts, Novium monitors running games in the background, repairs missing emulator achievement schemas, resolves artwork automatically, and keeps your game progress organized across storefronts.

---

## Preview & Architecture

![Novium Dashboard Preview](docs/preview.png)

```mermaid
flowchart LR
    GW["Headless Watcher (--game-watcher)"] -->|Detects game process| APP["Novium Core (Rust / Tauri v2)"]
    APP --> DISC["Storefront & Emu Discovery (Steam / Epic / GSE / RPCS3 / Xenia / shadPS4)"]
    APP --> PLAY["Playtime & Last Played Sync"]
    APP --> SAVE["Save Backup Engine (Ludusavi Configs + Rclone Drive)"]
    APP --> UI["WebView2 UI (Dashboard / Overlay / Popups)"]
```

### Core Capabilities

- **Unified Library Discovery:** Tracks Steam (official `localconfig` + GSE/Goldberg/RUNE/Codex emulators), Epic Games (OAuth + GraphQL entitlements + playable fallback title matching), Ubisoft, RPCS3, Xenia, shadPS4, RetroAchievements, and manual configs.
- **Automatic Launch on Game Start:** Optional lightweight headless `--game-watcher` daemon detects when any game in your library starts and silently launches Novium into the system tray.
- **Autonomous Schema & Artwork Resolution:** Automatically seeds missing `steam_settings/achievements.json` and achievement icon assets for Steamworks emulators and resolves high-resolution (`library_hero_2x`, cover, header) artwork for Steam and matched Epic titles.
- **Playtime, Last Played & Story Tracking:** Real-time session timers synced across main cards, Recently Played shelves, and the docked game preview sidebar—plus independent `Finished` toggles (`Finished %`), hover explanations for header metrics, and non-overlapping smart multi-monitor window bounds.
- **Built-in Save Backups & Cloud Sync:** Native backup/restore engine supporting Ludusavi-compatible YAML configurations and Rclone Google Drive synchronization with explicit cloud-conflict and rclone error detection.
- **In-Game Overlay, Popups & Media Capture:** Customizable native and SAN achievement notifications, progress toasts, automatic unlock screenshots, replay recording, and controller shortcuts.

---

## Installation & Usage (End-Users)

> **Platform:** Windows 10 / 11 (x64) with Microsoft Edge WebView2 Runtime (pre-installed on modern Windows).

1. **Download or Build the Binary**
   Grab the latest release executable from [Releases](https://github.com/NIHALKATADA/novium/releases) (when published) or build from source using the steps below.
2. **Launch Novium**
   Run `novium.exe` (installed under `%LOCALAPPDATA%\Programs\Novium\novium.exe`). On first boot, Novium loads your configured library folders and resolves artwork automatically.
3. **Connect Storefronts & Folders**
   - Open **Settings** (`⚙`) to sign in with **Epic Games** or add local Steam/emulator config directories under **Watched Folders**.
   - Enable **Launch automatically when a game starts** under **Settings → Startup** so the background watcher starts Novium silently whenever you launch a game.
4. **Track Completion & Backups**
   - Click the check toggle on any game card to mark story completion (`Finished %`).
   - Right-click any game card to open quick actions, view Steam/SteamDB metadata, or launch the title.

---

## Development Setup (Contributors)

### Prerequisites

- **Rust** (`rustup` / `cargo` stable)
- **Node.js** (v18+) & **npm**
- **Windows 10/11 SDK / MSVC Build Tools** + **WebView2**

### Clone, Test & Run Locally

```powershell
git clone https://github.com/NIHALKATADA/novium.git
cd novium

# Install Tauri CLI dev dependency
npm install

# Run Rust unit tests
cd src-tauri
cargo test

# Start development build
cd ..
npm run dev
```

### Release Build

```powershell
$env:CARGO_BUILD_JOBS = "2"
cd src-tauri
cargo build --release
```

The compiled Windows executable is output to `src-tauri\target\release\novium.exe`.

> **Data Isolation Note:** By default, development and local builds write user configs, caches, and logs to `%APPDATA%\Achievements-Tauri`. Pass `--live-appdata` only if you intentionally want reads and writes merged into `%APPDATA%\Achievements`.

### Security & Data Protection

- **Encrypted Credentials at Rest:** Epic Games, Steam Cloud, RetroAchievements, and Xbox authentication data is encrypted with Windows DPAPI (per-user scope). The Steam Web API key in preferences is encrypted with the same DPAPI envelope. Legacy encrypted and plaintext auth files/keys are still read for seamless migration and re-encrypted on the next save.
- **Redacted Logs:** App and UI logs automatically mask token-like values (`Authorization`, `Cookie`, `access_token`, `webApiKey`, `steamApiKey`, RetroAchievements `y=` query keys, etc.).
- **Hardened Archive Extraction:** SAN preset archives and profile backups validate entry paths against traversal/absolute paths, reserved Windows names, and enforce entry-count and expanded-size limits.
- **Restricted Auth Popups:** Storefront sign-in windows only allow `https` navigation and new windows.
- **Safe Game Launching:** `.lnk`, `.bat`, and `.cmd` launch targets reject `cmd.exe` metacharacters to prevent shell command injection.
- **Strict Content Security Policy:** Remote/untrusted script sources are disallowed while preserving bundled inline preset rendering and local `achmedia` asset loading.

### Prior Art & References

Novium builds on ideas and security practices proven by other open-source game-library tools:

- **[Ludusavi](https://github.com/mtkennerly/ludusavi)** — Rust save-backup engine and manifest format; reference for safe save/backup path handling and restore flows.
- **[Playnite](https://github.com/JosefNemec/Playnite)** — multi-storefront library management; reference for Windows DPAPI credential protection in desktop game launchers.
- **[Heroic Games Launcher](https://github.com/Heroic-Games-Launcher/HeroicGamesLauncher)** — storefront login and launcher integration; reference for restricting auth window navigation and redacting secrets from logged commands/output.
- **[Achievement Watcher](https://github.com/xan105/Achievement-Watcher)** and **[Achievement Watcher Next](https://github.com/Shirowwww/Achievement-Watcher-Next)** — achievement file parsing, local-first library tracking, cached/encrypted sessions, and notification presets.
- **[Achievements](https://github.com/PSerban93/Achievements)** — predecessor project and inspiration for Novium's feature set.

---

## Contributing

Contributions, bug reports, and feature ideas are welcome:

1. **Open an Issue First:** For new features or non-trivial refactors, open a GitHub issue describing the problem and proposed change before writing code.
2. **Fork & Branch:** Create a focused branch off `main` (e.g., `fix/epic-cover-match` or `feat/xenia-sync`).
3. **Keep Windows Hygiene Intact:**
   - Every child `std::process::Command` must pass `.creation_flags(0x08000000)` (`CREATE_NO_WINDOW`) unless intentionally opening a user-facing window.
   - Never invoke blocking WebView2 creation inside `run_on_main_thread`.
4. **Verify Before Opening a PR:** Ensure `cargo test` passes (`0 failed`) and test the built binary cleanly.

---

## Known Issues

- **Windows Only:** Process watching (`CreateToolhelp32Snapshot`), registry startup entries, and HDR/capture utilities currently target Windows x64; macOS/Linux builds are not supported.
- **Epic Games Without Native Schemas:** Epic titles marked as having no Epic achievement set fall back to matching Steam AppIDs for achievement schemas and artwork, which requires an exact/close Steam store title match.
- **Protected System Shortcuts:** Updating shortcuts inside `C:\ProgramData\Microsoft\Windows\Start Menu` requires administrator privileges; per-user Desktop and Start Menu shortcuts work without elevation.

---

## Support & License

If Novium helps keep your game library organized, consider starring the repository or filing issues with reproduction details.

Distributed under the **MIT License**. See [LICENSE](LICENSE) for full terms.
