---
name: booruplane-ui-mock-verify
description: >-
  Verify built BooruPlane UI changes in headless Microsoft Edge using Playwright and a complete mocked Tauri IPC bridge (`window.__TAURI_INTERNALS__`). Use when testing React UI flows, navigation, downloads, lightboxes, or modals without launching a live Tauri desktop binary.
---

# BooruPlane UI Mock Verification

Run fast headless DOM and interaction checks against `ui/dist` without spinning up the full desktop window or hitting live external booru hosts.

## Steps

1. Ensure `ui/dist` is up to date (`pnpm --prefix ui run build` or reuse after `pnpm verify`).
2. Serve `f:/yandere-masonry/ui/dist` on `http://127.0.0.1:0` (Python `http.server.SimpleHTTPRequestHandler` in a daemon thread).
3. Inject both `window.__TAURI_INTERNALS__` and `window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} }` via `page.add_init_script(...)` before `page.goto(...)`.
4. Satisfy the exact Rust serde shapes from `crates/booru-core/src/models.rs`:
   - **`get_settings` (`AppSettings`)**: include `promo_tags` and `blacklist_tags` arrays (omitting array fields causes `Cannot read properties of undefined (reading 'length')`), `language`, `theme`, `columns`, `layout_mode`, `download_dir`, `filename_template`, `download_concurrency`, `md5_dedup`, `proxy_url`, `preferred_cdn`, `cache_max_mb`, `video_muted_default`, `video_auto_skip_secs`, `hover_video_preview`, `anti_promo_enabled`, `exclude_ai_default`.
   - **`get_sites` (`SiteInfo[]`)**: return an array with `{ id, name, base_url, active, requires_api_key, supports_favorites, supports_autocomplete, supports_comments, status_note }`.
   - **`get_auth_status` (`AuthStatus[]`)**: return an **array**, not a dictionary (`[{ site: "rule34", has_api_key: false, user_id: null, masked_api_key: null, has_cookies: false, cookie_names: [] }]`).
   - **`Post` items (`search_posts`, `get_post_detail`)**: always populate `file_ext` (`"jpg"` / `"mp4"` / `"gif"`) and `media_kind` (`"image"` / `"video"` / `"gif"`). Missing `file_ext` crashes `LightboxModal` (`post.file_ext.toUpperCase()`) and card badges. Also include `uid`, `site`, `id`, `md5`, `width`, `height`, `score`, `rating`, `preview_url`, `sample_url`, `file_url`, `tags: [{ name, category }]`, `source`, `owner`, `created_at`, `parent_id`, `has_children`, `has_notes`, `has_comments`, `page_url`.
   - **Other IPC commands**: return `[]` for `list_collections`, `list_search_history`, `list_saved_searches`, `list_downloads` (or fixtures), `get_post_comments`, `get_post_notes`; `""` for `get_secrets_file_path`; `{ total_bytes: 0, file_count: 0 }` for `get_cache_stats`; `null` for `plugin:*`.
5. On initial load, check `page.locator("dialog[open]").count() > 0` and press `Escape` to close `OnboardingModal` before clicking navigation controls.
6. Attach `page.on("pageerror", ...)` and fail if any page errors appear. Remove temporary test screenshots from `scratch/` once verified.
