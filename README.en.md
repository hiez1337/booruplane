# BooruPlane

<div align="center">
  <img src="src-tauri/icons/128x128.png" width="72" height="72" alt="BooruPlane Icon" />

  <p><strong>Native Windows booru client in Rust + Tauri v2: blocks login ads, encrypts keys with Windows DPAPI, and proxies media locally.</strong></p>

  <img src="docs/screenshots/workspace.png" width="100%" alt="BooruPlane Workspace (Flat Obsidian Dark theme, 6 columns, Score sort, 82 posts)" />

  <br />
  <br />

  [![Download](https://img.shields.io/badge/Download-Windows_x64_ZIP-1b4ed8?logo=windows11&logoColor=white)](https://github.com/hiez1337/booruplane/releases/latest)
  [![Release](https://img.shields.io/github/v/release/hiez1337/booruplane?label=Release&color=346bf1)](https://github.com/hiez1337/booruplane/releases/latest)
  [![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](https://v2.tauri.app/)
  [![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
  [![Rust](https://img.shields.io/badge/Rust-Edition_2024-DEA584?logo=rust&logoColor=black)](https://www.rust-lang.org/)
  [![Windows CI](https://github.com/hiez1337/booruplane/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/hiez1337/booruplane/actions/workflows/ci.yml)
  [![License](https://img.shields.io/badge/License-MIT-555.svg)](LICENSE)

  <br />

  [Русский](README.md) · **English** · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [Latest Release](https://github.com/hiez1337/booruplane/releases/latest)
</div>

---

## Project Overview

**BooruPlane** is a Windows 10 and 11 desktop app that replaces ad-heavy browser tabs with a fast virtualized feed backed by a local SQLite database.

> [!NOTE]
> Screenshots are captured straight from the running app without blurring the feed: only personal account IDs (`ID ••••••`), API keys, and Windows usernames are hidden. Selective blur covers only specific cards in `favorites.png` and `feed-newest.png`.

- Its `BooruAdapter` core supports **Rule34.xxx** out of the box (tag search, live autocomplete with post counts, ratings, sorting, image notes, comments, and site favorites), with starter adapters in place for **Gelbooru** and **Danbooru**.
- Virtualized `Masonry` and `Grid` feeds smoothly scroll tall comic strips on hover without losing sharpness (`strip=360`), play video previews on hover, and drop promo and AI posts via tag filters without fetching bloated HTML or JS.
- The `booru-media://` proxy streams video over bounded HTTP `Range` requests, routes traffic through your chosen **Preferred CDN Location** (`Default`, `Central USA`, `East USA`, `West USA`, `EU`, `API-CDN`) with automatic origin fallback, checks hosts against an allowlist, keeps `?<id>` query parameters intact, and caches media on disk with LRU eviction.
- A dedicated Tag Blacklist screen lets you filter rules and add single tags, ratings (`rating:*`), or compound `AND` groups up to the 100-rule limit. A live meter tracks capacity, single rules sync two-way with your Rule34.xxx account, and local rules keep working signed out.
- The full-screen Lightbox pairs a borderless **VideoPlayer** (frame stepping, A-B looping, speed, and volume) with a width-adjustable vertical **Reader Mode** for comics and strips and a compact metadata sidebar.
- An isolated WebView2 login window blocks ads, popups, and third-party domains across three layers. Once you sign in, it automatically captures `api_key`, `user_id`, and session cookies and encrypts them inside `%APPDATA%\booruplane\secrets.json` via **Windows DPAPI** with an owner-only **NTFS DACL**.
- The concurrent downloader skips duplicates via MD5 checks, collections and view history live in WAL-mode SQLite, and the app supports HTTP / HTTPS / SOCKS5 proxies, a 4-step onboarding guide, **RU / EN** languages, **Flat Obsidian Dark / Light / System** themes, and the `Ctrl+K` Command Palette.

---

<details>
<summary>Interface & Live Application Screenshots Gallery</summary>

<br />

Live Masonry feed (6 columns, Newest sort, Quest. rating filter, 87 posts; selective blur on column 2 row 1, ID masked)
![Masonry feed sorted by Newest in BooruPlane](docs/screenshots/feed-newest.png)

Crisp vertical strip hover-scroll across the Masonry feed (`tall_image`, 5 columns, 120 posts, `СТРИП` strip badges, ID masked)
![Tall strip hover-scroll preview in BooruPlane](docs/screenshots/tall-strips.png)

Tag Blacklist manager with search, single/AND rules (100-tag meter), and account sync
![Tag Blacklist view in BooruPlane](docs/screenshots/blacklist.png)

General settings, Preferred CDN Location selector (6 nodes), proxy routing, and LRU disk cache
![Settings and Preferred CDN Location in BooruPlane](docs/screenshots/settings-cdn.png)

Lightbox with borderless VideoPlayer controls and tag metadata sidebar
![Borderless VideoPlayer inside Lightbox](docs/screenshots/lightbox-video.png)

Full Lightbox view with structured metadata sidebar for artists, characters, tags, collections, and comments
![Lightbox sidebar with tags and metadata](docs/screenshots/lightbox-tags.png)

Synced site favorites grid with multi-select batch download and collection actions *(selective blur on the 3 rightmost cards, ID masked)*
![Site favorites and batch toolbar](docs/screenshots/favorites.png)

Concurrent Download Manager with MD5 deduplication
![Concurrent Download Manager in BooruPlane](docs/screenshots/downloads.png)

</details>

<details>
<summary>Security Architecture, Isolated Auth, Onboarding, Command Palette & Themes</summary>

<br />

3-layer security architecture for API traffic, booru-media:// streaming, and DPAPI key storage
![BooruPlane 3-layer security architecture diagram](docs/screenshots/security-architecture.png)

Zero-ad isolated WebView2 login window with automatic credential and cookie capture *(API key redacted)*
![Zero-ad WebView2 authentication window](docs/screenshots/auth-webview.png)

Local secret vault encrypted with Windows DPAPI + owner-only NTFS DACL *(API key, ID, and path redacted)*
![Windows DPAPI credential status modal](docs/screenshots/auth-dpapi.png)

4-step First-Run Onboarding modal (can be dismissed permanently or reopened from Settings)
![First-run Onboarding modal in BooruPlane](docs/screenshots/onboarding.png)

Native WAI-ARIA Command Palette (`Ctrl+K`) for instant navigation and saved searches
![Command Palette in BooruPlane](docs/screenshots/command-palette.png)

Flat Obsidian Light theme
![Flat Obsidian Light theme in BooruPlane](docs/screenshots/light-theme.png)

</details>

---

## Keyboard Shortcuts

| Scope | Keys | Action |
| :--- | :--- | :--- |
| **Global** | `Ctrl+K` | Toggle Command Palette |
| **Navigation** | `Alt+←` / `Alt+→`, `Mouse4` / `Mouse5` | Navigate view history back / forward |
| **Workspace** | `[` | Collapse / expand sidebar |
| **Feeds** | `Ctrl+Click`, `Shift+Click` | Toggle multi-select or range select posts |
| **Lightbox** | `←` / `→` or `A` / `D` *(plus `Ctrl+←`/`Ctrl+→` in video)* | Previous / next post |
| **Lightbox** | `I` / `R` / `F` / `S` / `Esc` | Info sidebar · Reader Mode · Favorite · Download · Close |
| **VideoPlayer** | `Space` · `J` / `L` (`←` / `→`) · `↑` / `↓` · `M` | Play/Pause · Seek · Volume · Mute |
| **VideoPlayer** | `,` / `.` · `B` | Step 1 frame backward/forward · Set A–B Loop |

---

## Project Structure

```text
booruplane/
├── crates/
│   └── booru-core/                 # Pure Rust domain core
│       ├── src/adapters/           # BooruAdapter trait, Rule34.xxx, Gelbooru/Danbooru stubs
│       ├── src/cache.rs            # Local LRU disk cache for previews and video ranges
│       ├── src/db.rs               # Bundled SQLite (WAL mode) persistence & history
│       ├── src/download.rs         # Concurrent downloader & MD5 deduplication
│       ├── src/models.rs           # Shared domain structs & enums (TS parity enforced)
│       ├── src/secrets.rs          # Windows DPAPI (CryptProtectData) + owner-only DACL
│       ├── src/security.rs         # CDN/WebView2 allowlists & Preferred CDN rewriting
│       └── src/util.rs             # Zero-dep HTML/XML/SHA-256/UTC utilities
├── src-tauri/                      # Tauri v2 Windows desktop host
│   ├── capabilities/default.json   # Capabilities strictly scoped to ["main"] window
│   ├── src/login_window.rs         # Isolated zero-ad WebView2 authentication window
│   ├── src/media_proxy.rs          # booru-media:// custom protocol (Range + strip=360)
│   └── tauri.conf.json             # Window settings, CSP, and bundle config
├── ui/                             # React 19 + TypeScript + Tailwind CSS v4 frontend
│   └── src/
│       ├── components/             # MasonryFeed, LightboxModal, VideoPlayer, BlacklistView, ...
│       ├── lib/                    # Masonry virtualizer, blacklist helpers, themes, URLs
│       ├── i18n.ts                 # Full RU / EN translations
│       └── store.ts                # Zustand store and Tauri IPC orchestration
├── scripts/
│   └── check_invariants.mjs        # Rust <-> TS enum parity, CSP, and secret checks
└── docs/screenshots/               # Redacted UI showcase assets (IDs, keys, and paths masked)
```

---

## Quick Start & Building from Source

### Portable Binary (Windows x64)
1. Download the `windows-x64` archive from the [latest release](https://github.com/hiez1337/booruplane/releases/latest) and extract `booruplane.exe` into any folder.
2. Launch `booruplane.exe` and walk through the 4-step onboarding guide (you can hide it permanently or reopen it later in *Settings*).
3. To run private queries, load favorites, and sync your blacklist, sign in through the built-in Rule34.xxx window — WebView2 strips ads and saves your credentials into the DPAPI vault automatically.

### Building from Source
Requirements on Windows: **Rust** (stable MSVC + Windows 10/11 SDK), **Node.js 22+**, **pnpm 10+**, and **Microsoft Edge WebView2**.

```powershell
# 1. Install root and UI dependencies
pnpm install --frozen-lockfile
pnpm --prefix ui install --frozen-lockfile

# 2. Run full verification: Rust<->TS parity, TypeScript, Clippy (-D warnings), tests, and UI build
pnpm verify

# 3. Build standalone Windows release executable (target\release\booruplane.exe)
cargo build --release --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol
```

---

## Security & Privacy

- BooruPlane sends zero telemetry, analytics, or crash reports; settings, history, collections, and caches stay on your disk.
- API keys, `user_id`, and cookies are encrypted under your Windows account (`%APPDATA%\booruplane\secrets.json`) via DPAPI with an owner-only NTFS DACL.
- The `booru-media://` proxy verifies every host against an allowlist while keeping `?<id>` parameters intact, and the login window blocks third-party scripts and redirects. Full threat model details live in [SECURITY.md](SECURITY.md).

---

<div align="center">
  <sub>Licensed under the <a href="LICENSE">MIT License</a> · Built for Windows 10 and 11</sub>
</div>
