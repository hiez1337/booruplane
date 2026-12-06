# Security Policy

## Threat Model & Principals

BooruPlane is a native Windows desktop client (Rust + Tauri v2 + Edge WebView2) for booru imageboards. Its architecture enforces strict privilege, network, and storage isolation across four boundaries:

1. **Unprivileged Desktop UI (`ui/`)** — runs inside the Tauri `main` window under a strict Content Security Policy (`object-src 'none'`, `base-uri 'none'`, restricted `img-src`/`media-src`/`connect-src` schemes). It never touches raw API credentials or disk paths directly and cannot open arbitrary external URLs inside app views.
2. **Tauri Backend & Media Proxy (`src-tauri/`)** — mediates all IPC commands, enforces host allowlists before streaming remote media via the `booru-media://` custom protocol, manages the SQLite database and LRU disk cache, and spawns the isolated `auth-webview` authentication window.
3. **Domain Core & Windows Secret Vault (`crates/booru-core/`)** — encrypts API keys, user IDs, and session cookies using Windows DPAPI (`CryptProtectData` scoped to the current Windows user account) protected by an explicit owner-only NTFS DACL.
4. **Remote Endpoints** — official API/CDN hosts for enabled booru providers (and optional user-configured HTTP/HTTPS/SOCKS5 proxies).

## Trust Boundaries & Enforcement

### Credential & Cookie Protection (`crates/booru-core/src/secrets.rs`)

- Secrets are stored in `%APPDATA%\booruplane\secrets.json` encrypted with Windows DPAPI (`CryptProtectData`), bound to the current OS user identity.
- File creation and writes apply a restricted NTFS DACL granting access exclusively to the owning user SID, preventing other local accounts from reading or modifying encrypted credential blobs.
- Credentials and session cookies are masked in the UI (`a1b2••••c3d4`), excluded from logs and error payloads, and redacted before diagnostics/documentation export.

### `booru-media://` Custom Protocol & CDN Routing (`src-tauri/src/media_proxy.rs`, `crates/booru-core/src/security.rs`)

- Every media URL passed to `booru-media://` is validated against a strict host allowlist before any upstream HTTP request is dispatched (`wimg.rule34.xxx`, `us.rule34.xxx`, `api-cdn*.rule34.xxx`, etc.). Arbitrary hosts, private/loopback SSRF targets, and non-HTTPS schemes are rejected.
- Preferred CDN routing (`Default`, `Central USA`, `East USA`, `West USA`, `EU`, `API-CDN`) rewrites hosts strictly within verified official CDN endpoints with automatic fallback, while preserving required Rule34 CDN query strings (`?<id>`) intact so upstream media validation succeeds cleanly.
- HTTP `Range` requests for video playback are normalized with bounded chunk limits and backed by a local LRU disk cache, preventing unbounded memory allocation or third-party CORS leaks.

### 3-Layer Zero-Ad Isolated Login WebView (`src-tauri/src/login_window.rs`)

- **Navigation Allowlist**: Only official authentication and Cloudflare challenge domains are allowed to load inside `auth-webview`; third-party redirects, popups, and ad windows (`on_new_window`) are blocked.
- **Resource/Ad Blocking**: Third-party scripts, trackers, beacons, and injected overlays are stripped or blocked at request/DOM level.
- **Minimal Capability Scope**: `src-tauri/capabilities/default.json` binds Tauri desktop permissions exclusively to `"windows": ["main"]`, isolating `auth-webview` from filesystem, dialog, and shell capabilities, and `tauri-plugin-opener` is constrained to safe HTTP/HTTPS external links.

### Automated Security & Parity Verification (`scripts/check_invariants.mjs`)

- Every verification run (`pnpm verify`) validates Rust ↔ TypeScript enum parity across 9 shared types, verifies Tauri CSP rules and `capabilities/default.json` window scoping, scans UI source for unsafe DOM sinks (`dangerouslySetInnerHTML`, `window.open`), and fails on any hardcoded `api_key=` / `pass_hash=` literals across backend and frontend sources.

## Zero-Telemetry & Privacy Invariant

- BooruPlane collects **zero telemetry**, usage analytics, crash uploads, or background tracking beacons.
- Search history, saved searches, collections, local tag blacklists, LRU preview caches, and SQLite metadata remain strictly local on the user's machine unless the user explicitly signs in and syncs account favorites or blacklist rules with their chosen imageboard.

## In-Scope Security Findings

We treat the following as valid security vulnerabilities:

- Bypass of the `booru-media://` CDN host allowlist (SSRF or arbitrary URL proxying).
- Bypass of the `auth-webview` navigation allowlist or capability boundary allowing untrusted pages to invoke Tauri IPC commands.
- Weakening or bypass of Windows DPAPI / DACL protections for `secrets.json`, or plaintext leakage of `api_key`, `pass_hash`, or session cookies in IPC responses, logs, or URLs.
- Path traversal or arbitrary filesystem write in the LRU disk cache or Concurrent Download Manager.

## Intended Non-Vulnerabilities

The following are outside BooruPlane's threat model and are **not** considered security vulnerabilities:

- Access to decrypted credentials by software already running under the same authenticated Windows user session with permission to call `CryptUnprotectData`.
- Metadata or content visibility on third-party booru platforms explicitly selected by the user (or traffic observed by a user-configured HTTP/SOCKS5 proxy).
- Windows Defender SmartScreen prompts caused by unsigned portable `.exe` builds.

## Reporting a Vulnerability

Please **do not** disclose security vulnerabilities in public GitHub issues or pull requests.

1. Use **GitHub Private Vulnerability Reporting** via the repository's **Security → Advisories** tab (`https://github.com/hiez1337/booruplane/security/advisories/new`).
2. Include the affected BooruPlane version, Windows build, reproduction steps or minimal proof-of-concept, and security impact.
3. Expect an initial response within 7 days and coordinated remediation before public disclosure.
