# BooruPlane — Agent Guidelines

## Architecture

- `crates/booru-core/` — Pure Rust domain core: `BooruAdapter` trait, Rule34.xxx adapter (posts, autocomplete, comments, notes, favorites, account tag blacklist sync) + Gelbooru/Danbooru stubs, DPAPI + strict owner-only DACL encrypted secrets (`%APPDATA%\booruplane\secrets.json`), SQLite storage (`rusqlite` bundled, WAL mode), LRU disk media cache, concurrent download manager with MD5 dedup, zero-dep HTML/XML/SHA-256/UTC utilities, and CDN/navigation security guards (`PreferredCdnLocation` routing + query preservation).
- `src-tauri/` — Tauri v2 desktop shell: `booru-media://` custom protocol with bounded HTTP `Range` video streaming, crisp `strip=360` preview resizing, LRU cache & CDN routing fallback, isolated WebView2 login window (`auth-webview`) with 3-layer ad-blocking and automatic credential/cookie capture, and typed IPC commands.
- `ui/` — React 19 + TypeScript + Tailwind CSS v4 + Zustand + native WAI-ARIA `CommandPalette` + Lucide frontend (`Inter` + `JetBrains Mono`), including virtualized `MasonryFeed` (crisp vertical hover-scroll for tall strips, hover video preview), borderless `VideoPlayer`, `LightboxModal` (with comic/strip Reader Mode), dedicated `BlacklistView`, `SettingsView` (`Preferred CDN Location`, proxy, cache, themes, RU/EN), `SiteFavoritesView`, `DownloadsView`, `CollectionsView`, `HistoryView`, and 4-step `OnboardingModal`.
- `scripts/check_invariants.mjs` — Cross-language Rust <-> TypeScript enum parity (9 enums), Tauri CSP/capability invariants, and UI security checks.
- `docs/screenshots/` — Application showcase screenshots with redacted account IDs, API keys, and Windows user paths (unblurred except selective card redactions in `favorites.png` and `feed-newest.png`).

## Browser Support Policy

Target runtime is Windows Edge WebView2 (modern Chromium). Newly Available CSS/DOM features (`<dialog closedby>`, `light-dark()`, `color-scheme`, `scrollbar-color`) are allowed with lightweight fallbacks (`<= 20` lines, zero polyfill packages). Avoid CSS `corner-shape: squircle` and unnecessary `backdrop-filter`/compositor promotions on scrolling virtualized cards, as they cause DComp tile flicker in Edge WebView2.

## Verification

```bash
pnpm verify
```

## Security Rules

- Never hardcode or commit API keys, user IDs, or session cookies.
- Keep `capabilities/default.json` scoped strictly to `"windows": ["main"]`.
- Never strip `?<id>` query parameters from Rule34 CDN media URLs.
- Always enforce strict CDN host allowlists in `booru-media://` and strict navigation allowlists in the login WebView2 window.

## Subagent Speed & Verification Rules

- **Avoid forced `/boost` double-loops on scoped tasks**: For docs/README edits, screenshot updates, CSS fixes, CI/workflow tweaks, or small localized patches, execute directly or use a single worker without spawning a mandatory secondary `ImprovementWorker` round.
- **No repeated full-suite builds inside edit loops**: Run `pnpm verify` and `cargo build --release` at most once after the final code edit. During iteration, run only targeted checks (`cargo test -p booru-core <test_name>`, `pnpm --prefix ui run typecheck`, or `node scripts/check_invariants.mjs`).
- **Skip unaffected heavy checks**: When only docs, READMEs, CI YAML, or screenshots change, run `node scripts/check_invariants.mjs` and skip redundant Rust/release rebuilds. Do not re-run already-passing suites from the prior step when covered modules were untouched.
- **Budget live E2E sessions**: Limit live isolated `APPDATA` / WebView2 login checks to a single post-fix run for auth or media behavior changes; use fast headless DOM/unit tests instead of spinning up live desktop windows for styling or copy changes.
