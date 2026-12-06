# BooruPlane

<div align="center">
  <img src="src-tauri/icons/128x128.png" width="72" height="72" alt="BooruPlane Icon" />

  <p><strong>Fast, native desktop booru client in Rust + Tauri v2 with zero-ad isolated login, Windows DPAPI credential vault, and local HTTP Range media proxy.</strong></p>

  <img src="docs/screenshots/workspace.png" width="100%" alt="BooruPlane Workspace Overview (Flat Obsidian Dark theme, 6 columns, Score sort, 82 posts)" />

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

**BooruPlane** is a lightweight Windows 10 and 11 desktop client built to replace ad-heavy browser tabs with a crisp virtualized feed, predictable security boundaries, and local SQLite persistence.

> [!NOTE]
> Live-app screenshots are captured without blurring the UI or general feed cards; only personal account IDs (`ID ••••••`), API keys, and Windows user paths are masked/redacted, with selective blur applied solely to specific cards in `favorites.png` and `feed-newest.png`.

- **Multi-Provider Core (`BooruAdapter`)**: full **Rule34.xxx** support (tag search, live post-count autocomplete, ratings, sorting, image notes, comments, and user favorites sync) paired with architectural **Gelbooru** and **Danbooru** stubs.
- **Virtualized Masonry & Grid Feed**: smooth GPU-accelerated vertical hover-scroll for tall comic strips (`strip=360` sharp resize), hover video previews, and built-in anti-promo / anti-AI tag filtering without scraping bloat HTML pages.
- **`booru-media://` Proxy, LRU Disk Cache & CDN Routing**: bounded HTTP `Range` streaming for video playback, selectable **Preferred CDN Location** (`Default`, `Central USA`, `East USA`, `West USA`, `EU`, `API-CDN`) with automatic fallback, strict CDN host allowlists, and preservation of `?<id>` query parameters.
- **Dedicated Tag Blacklist Manager**: filterable interface for single tags, rating exclusions, and compound `AND` rules (up to the 100-tag limit) with two-way account synchronization and offline local fallback.
- **Borderless Lightbox & Reader Mode**: minimal built-in **VideoPlayer** (frame stepping, A-B looping, speed and volume controls), vertical comic **Reader Mode** with adjustable width, and a structured tag/artist/comment sidebar.
- **Isolated WebView2 Login & DPAPI Vault**: dedicated login window featuring 3-layer ad, popup, and redirect blocking with automatic capture of `api_key`, `user_id`, and session cookies, encrypted locally in `%APPDATA%\booruplane\secrets.json` via **Windows DPAPI** and strict owner-only **NTFS DACL**.
- **Downloads, Collections & Proxy**: concurrent downloads with MD5 deduplication, local SQLite (WAL) collections and history, HTTP / HTTPS / SOCKS5 proxy routing, 4-step Onboarding modal, **RU / EN** localization, **Flat Obsidian Dark / Light / System** themes, and `Ctrl+K` Command Palette.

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

Zero-ad isolated WebView2 login window with automatic credential and cookie capture *(original redacted screenshot)*
![Zero-ad WebView2 authentication window](docs/screenshots/auth-webview.png)

Local secret vault encrypted with Windows DPAPI + owner-only NTFS DACL *(original redacted screenshot)*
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
1. Download the `windows-x64` archive from the [latest release](https://github.com/hiez1337/booruplane/releases/latest) and extract `booruplane.exe` into a folder of your choice.
2. Launch `booruplane.exe` and step through the 4-step Onboarding guide (can be hidden permanently or reopened later in *Settings*).
3. To unlock private queries, site favorites, and account blacklist synchronization, sign in via the isolated Rule34.xxx WebView2 window — credentials are encrypted locally via Windows DPAPI.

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

- **Zero Telemetry**: BooruPlane sends zero analytics, telemetry, or crash reports; settings, collections, history, and media caches remain strictly local.
- **DPAPI + Strict DACL**: API keys, `user_id`, and session cookies are encrypted using the current Windows account via DPAPI (`%APPDATA%\booruplane\secrets.json`) with an explicit owner-only NTFS DACL.
- **Strict Host Allowlists**: `booru-media://` validates every CDN target against an allowlist while preserving required `?<id>` query parameters, and `auth-webview` isolates logins from app capabilities and third-party popups. Full details in [SECURITY.md](SECURITY.md).

---

<div align="center">
  <sub>Licensed under the <a href="LICENSE">MIT License</a> · Built for Windows 10 and 11</sub>
</div>
