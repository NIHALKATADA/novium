# Novium

Windows desktop achievement, playtime, save-backup, and game-library manager built with **Tauri v2**, **Rust**, and a lightweight **WebView2** frontend.

## Key Capabilities

- **Multi-Platform Library & Auto-Discovery** — Tracks Steam (official `localconfig` + GSE/Goldberg/RUNE/Codex emulators), Epic Games (OAuth + GraphQL + playable fallback matching), Ubisoft, RPCS3, Xenia, shadPS4, RetroAchievements, and custom configs.
- **Native Game Watcher & Auto-Launch** — Optional headless background watcher (`--game-watcher`) detects running library titles and launches Novium to the system tray automatically.
- **Playtime, Last Played & Story Completion** — Live session tracking, desktop playtime synchronization, and independent story-finished tracking (`Finished %`).
- **Built-in Save Backups & Cloud Sync** — Native save backup/restore engine with Ludusavi-compatible config import and Rclone Google Drive synchronization.
- **In-Game Overlay & Notifications** — Customizable native and SAN achievement popups, progress toasts, screenshots, replay capture, and controller-friendly overlay support.

## Development

### Prerequisites

- **Rust** toolchain (`cargo`, `rustc`)
- **Node.js** + npm (for `@tauri-apps/cli`)
- **Windows WebView2 Runtime** (pre-installed on Windows 10/11)

### Run Tests

```powershell
cd src-tauri
cargo test
```

### Run / Build

```powershell
npm install
npm run dev
# or release build:
cd src-tauri
cargo build --release
```

## License

See [LICENSE](LICENSE).
