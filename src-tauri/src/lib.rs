mod auth_bridge;
#[cfg(desktop)]
mod login_window;
mod media_proxy;
#[cfg(mobile)]
mod mobile_auth;

use booru_core::adapters::rule34::Rule34Adapter;
use booru_core::adapters::{normalize_blacklist_rule, split_syncable_blacklist};
use booru_core::cache::MediaCache;
use booru_core::db::Database;
use booru_core::download::DownloadManager;
use booru_core::models::{
    AccountOptionsSnapshot, AccountSyncState, AppSettings, AuthStatus, CacheStats, Collection,
    DownloadStatus, DownloadTask, FavoriteResult, Post, PostComment, PreferredCdnLocation,
    SavedSearch, SearchHistoryItem, SearchQuery, SearchResult, SiteId, SiteInfo, TagSuggestion,
};
use booru_core::secrets::{
    db_path, media_cache_dir, parse_rule34_credential_string, secrets_path, SecretStore,
};
use booru_core::security::{merge_rule34_cdn_cookies, validate_external_url};
use booru_core::{adapter_for, build_http_client, build_streaming_client, list_sites};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::{RwLock, Semaphore};

#[derive(Debug, Clone, Serialize)]
pub struct RuntimeInfo {
    pub platform: String,
    pub is_mobile: bool,
    pub media_proxy_base: Option<String>,
    pub media_proxy_token: Option<String>,
}

pub struct AppState {
    pub api_client: Arc<RwLock<reqwest::Client>>,
    pub stream_client: Arc<RwLock<reqwest::Client>>,
    pub secrets: Arc<RwLock<SecretStore>>,
    pub settings: Arc<RwLock<AppSettings>>,
    pub db: Arc<Database>,
    pub cache: Arc<MediaCache>,
    pub downloads: Arc<DownloadManager>,
    pub strip_semaphore: Arc<Semaphore>,
    pub runtime_info: RuntimeInfo,
}

#[tauri::command]
async fn get_runtime_info(state: State<'_, AppState>) -> Result<RuntimeInfo, String> {
    Ok(state.runtime_info.clone())
}

#[tauri::command]
async fn get_sites() -> Result<Vec<SiteInfo>, String> {
    Ok(list_sites())
}

#[tauri::command]
async fn search_posts(
    state: State<'_, AppState>,
    query: SearchQuery,
) -> Result<SearchResult, String> {
    let client = state.api_client.read().await.clone();
    let creds = {
        let store = state.secrets.read().await;
        store.get(query.site).cloned()
    };
    let adapter = adapter_for(query.site);
    let result = adapter
        .search_posts(&client, creds.as_ref(), &query)
        .await
        .map_err(|e| e.to_string())?;

    if query.page == 0 && !query.tags.trim().is_empty() {
        let _ = state.db.record_search_history(query.site, &query.tags);
    }
    Ok(result)
}

#[tauri::command]
async fn get_post_detail(
    state: State<'_, AppState>,
    site: SiteId,
    post_id: u64,
) -> Result<Option<Post>, String> {
    let client = state.api_client.read().await.clone();
    let creds = {
        let store = state.secrets.read().await;
        store.get(site).cloned()
    };
    let adapter = adapter_for(site);
    adapter
        .get_post(&client, creds.as_ref(), post_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn autocomplete_tags(
    state: State<'_, AppState>,
    site: SiteId,
    prefix: String,
) -> Result<Vec<TagSuggestion>, String> {
    let client = state.api_client.read().await.clone();
    let adapter = adapter_for(site);
    adapter
        .autocomplete(&client, &prefix)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_post_comments(
    state: State<'_, AppState>,
    site: SiteId,
    post_id: u64,
) -> Result<Vec<PostComment>, String> {
    let client = state.api_client.read().await.clone();
    let creds = {
        let store = state.secrets.read().await;
        store.get(site).cloned()
    };
    let adapter = adapter_for(site);
    adapter
        .get_comments(&client, creds.as_ref(), post_id)
        .await
        .map_err(|e| e.to_string())
}

// --- Auth ---

#[tauri::command]
async fn get_auth_status(state: State<'_, AppState>, site: SiteId) -> Result<AuthStatus, String> {
    let store = state.secrets.read().await;
    Ok(store.status(site))
}

#[tauri::command]
async fn get_secrets_file_path() -> Result<String, String> {
    secrets_path()
        .map(|p| p.display().to_string())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_manual_credentials(
    app: AppHandle,
    state: State<'_, AppState>,
    site: SiteId,
    credential_string: Option<String>,
    api_key: Option<String>,
    user_id: Option<String>,
    cookies: Option<String>,
) -> Result<AuthStatus, String> {
    let (parsed_key, parsed_uid) = credential_string
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(parse_rule34_credential_string)
        .unwrap_or((None, None));

    let final_key = parsed_key.or(api_key);
    let final_uid = parsed_uid.or(user_id);

    let mut store = state.secrets.write().await;
    store
        .upsert(site, final_key, final_uid, cookies)
        .map_err(|e| e.to_string())?;
    let status = store.status(site);
    let _ = app.emit("booru:auth-updated", &status);
    Ok(status)
}

#[tauri::command]
async fn clear_credentials(
    app: AppHandle,
    state: State<'_, AppState>,
    site: SiteId,
) -> Result<AuthStatus, String> {
    let status = {
        let mut store = state.secrets.write().await;
        store.clear(site).map_err(|e| e.to_string())?;
        store.status(site)
    };
    if site == SiteId::Rule34 {
        auth_bridge::clear_rule34_webview_session(&app).await;
    }
    let _ = app.emit("booru:auth-updated", &status);
    Ok(status)
}

#[tauri::command]
async fn open_login_window(
    app: AppHandle,
    open_options: bool,
    verify_favorites_uid: Option<String>,
) -> Result<(), String> {
    auth_bridge::open_rule34_login_window(app, open_options, verify_favorites_uid)
}

#[tauri::command]
async fn sync_login_window_cookies(app: AppHandle) -> Result<AuthStatus, String> {
    auth_bridge::sync_cookies_from_login_window(&app).await
}

// --- Site Favorites ---

#[tauri::command]
async fn get_site_favorites(
    app: AppHandle,
    state: State<'_, AppState>,
    site: SiteId,
    user_id: Option<String>,
    page: u32,
) -> Result<SearchResult, String> {
    let client = state.api_client.read().await.clone();
    let creds = {
        let store = state.secrets.read().await;
        store.get(site).cloned()
    };
    let effective_uid = user_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or_else(|| creds.as_ref().and_then(|c| c.user_id.clone()))
        .ok_or_else(|| {
            "User ID не указан. Войдите в аккаунт или укажите User ID в настройках авторизации."
                .to_string()
        })?;

    if site == SiteId::Rule34 {
        // Use the native platform WebView session worker (shares cookies/TLS with login view)
        // so Cloudflare does not reject reqwest with HTTP 403, then hydrate full media via api.rule34.xxx.
        match auth_bridge::fetch_rule34_favorites_via_webview(&app, &effective_uid, page).await {
            Ok((thumbs, has_more)) => {
                return Rule34Adapter::new()
                    .hydrate_favorite_thumbs(&client, creds.as_ref(), thumbs, has_more, page)
                    .await
                    .map_err(|e| e.to_string());
            }
            Err(wv_err) => {
                let adapter = adapter_for(site);
                if let Ok(res) = adapter
                    .get_favorites(&client, creds.as_ref(), &effective_uid, page)
                    .await
                {
                    return Ok(res);
                }
                return Err(wv_err);
            }
        }
    }

    let adapter = adapter_for(site);
    adapter
        .get_favorites(&client, creds.as_ref(), &effective_uid, page)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn add_site_favorite(
    app: AppHandle,
    state: State<'_, AppState>,
    site: SiteId,
    post_id: u64,
) -> Result<FavoriteResult, String> {
    if site == SiteId::Rule34
        && let Ok(res) = auth_bridge::add_rule34_favorite_via_webview(&app, post_id).await
    {
        return Ok(res);
    }
    let client = state.api_client.read().await.clone();
    let creds = {
        let store = state.secrets.read().await;
        store.get(site).cloned()
    };
    let adapter = adapter_for(site);
    adapter
        .add_favorite(&client, creds.as_ref(), post_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn remove_site_favorite(
    app: AppHandle,
    state: State<'_, AppState>,
    site: SiteId,
    post_id: u64,
) -> Result<FavoriteResult, String> {
    if site == SiteId::Rule34
        && let Ok(res) = auth_bridge::remove_rule34_favorite_via_webview(&app, post_id).await
    {
        return Ok(res);
    }
    let client = state.api_client.read().await.clone();
    let creds = {
        let store = state.secrets.read().await;
        store.get(site).cloned()
    };
    let adapter = adapter_for(site);
    adapter
        .remove_favorite(&client, creds.as_ref(), post_id)
        .await
        .map_err(|e| e.to_string())
}

// --- Local Collections ---

#[tauri::command]
async fn list_collections(state: State<'_, AppState>) -> Result<Vec<Collection>, String> {
    state.db.list_collections().map_err(|e| e.to_string())
}

#[tauri::command]
async fn create_collection(
    state: State<'_, AppState>,
    name: String,
    description: String,
) -> Result<Collection, String> {
    state
        .db
        .create_collection(&name, &description)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_collection(state: State<'_, AppState>, collection_id: i64) -> Result<(), String> {
    state
        .db
        .delete_collection(collection_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn add_to_collection(
    state: State<'_, AppState>,
    collection_id: i64,
    post: Post,
) -> Result<(), String> {
    state
        .db
        .add_to_collection(collection_id, &post)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn add_posts_to_collection_batch(
    state: State<'_, AppState>,
    collection_id: i64,
    posts: Vec<Post>,
) -> Result<(), String> {
    state
        .db
        .add_batch_to_collection(collection_id, &posts)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn remove_from_collection(
    state: State<'_, AppState>,
    collection_id: i64,
    site: SiteId,
    post_id: u64,
) -> Result<(), String> {
    state
        .db
        .remove_from_collection(collection_id, site, post_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_collection_posts(
    state: State<'_, AppState>,
    collection_id: i64,
) -> Result<Vec<Post>, String> {
    state
        .db
        .list_collection_posts(collection_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_post_collections(
    state: State<'_, AppState>,
    site: SiteId,
    post_id: u64,
) -> Result<Vec<i64>, String> {
    state
        .db
        .get_post_collections(site, post_id)
        .map_err(|e| e.to_string())
}

// --- Saved Searches & History ---

#[tauri::command]
async fn list_saved_searches(state: State<'_, AppState>) -> Result<Vec<SavedSearch>, String> {
    state.db.list_saved_searches().map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_search(
    state: State<'_, AppState>,
    site: SiteId,
    name: String,
    tags: String,
) -> Result<SavedSearch, String> {
    state
        .db
        .save_search(site, &name, &tags)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_saved_search(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    state.db.delete_saved_search(id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_search_history(state: State<'_, AppState>) -> Result<Vec<SearchHistoryItem>, String> {
    state.db.list_search_history().map_err(|e| e.to_string())
}

#[tauri::command]
async fn clear_search_history(state: State<'_, AppState>) -> Result<(), String> {
    state.db.clear_search_history().map_err(|e| e.to_string())
}

// --- Downloads ---

#[tauri::command]
async fn enqueue_downloads(
    state: State<'_, AppState>,
    posts: Vec<Post>,
) -> Result<Vec<DownloadTask>, String> {
    let settings = state.settings.read().await.clone();
    let client = state.stream_client.read().await.clone();
    state
        .downloads
        .enqueue_posts(posts, &settings, client, state.db.clone())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_downloads(state: State<'_, AppState>) -> Result<Vec<DownloadTask>, String> {
    Ok(state.downloads.list_tasks().await)
}

#[tauri::command]
async fn cancel_download(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state
        .downloads
        .cancel_task(&id, &state.db)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn retry_download(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<DownloadTask>, String> {
    let client = state.stream_client.read().await.clone();
    let preferred_cdn = state.settings.read().await.preferred_cdn;
    state
        .downloads
        .retry_task(&id, client, state.db.clone(), preferred_cdn)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn clear_finished_downloads(state: State<'_, AppState>) -> Result<(), String> {
    state
        .downloads
        .clear_finished(&state.db)
        .await
        .map_err(|e| e.to_string())
}

#[cfg_attr(not(mobile), allow(dead_code))]
fn mime_type_for_filename(filename: &str) -> &'static str {
    let ext = Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        _ => "application/octet-stream",
    }
}

#[tauri::command]
async fn save_download_to_gallery(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<String, String> {
    let task = state
        .downloads
        .list_tasks()
        .await
        .into_iter()
        .find(|t| t.id == task_id)
        .ok_or_else(|| "Загрузка не найдена".to_string())?;
    if task.status != DownloadStatus::Completed {
        return Err("Файл ещё не завершил загрузку".to_string());
    }
    if !Path::new(&task.target_path).is_file() {
        return Err("Загруженный файл не найден на устройстве".to_string());
    }

    #[cfg(mobile)]
    {
        use tauri_plugin_booru_mobile::{BooruMobileExt, SaveGalleryRequest};
        let res = app
            .booru_mobile()
            .save_media_to_gallery(SaveGalleryRequest {
                file_path: task.target_path.clone(),
                filename: task.filename.clone(),
                mime_type: mime_type_for_filename(&task.filename).to_string(),
            })
            .await
            .map_err(|e| e.to_string())?;
        Ok(res.saved_location)
    }
    #[cfg(desktop)]
    {
        let _ = app;
        Ok(task.target_path)
    }
}

#[tauri::command]
async fn share_download(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    let task = state
        .downloads
        .list_tasks()
        .await
        .into_iter()
        .find(|t| t.id == task_id)
        .ok_or_else(|| "Загрузка не найдена".to_string())?;
    if task.status != DownloadStatus::Completed {
        return Err("Файл ещё не завершил загрузку".to_string());
    }
    if !Path::new(&task.target_path).is_file() {
        return Err("Загруженный файл не найден на устройстве".to_string());
    }

    #[cfg(mobile)]
    {
        use tauri_plugin_booru_mobile::{BooruMobileExt, ShareFileRequest};
        app.booru_mobile()
            .share_file(ShareFileRequest {
                file_path: task.target_path,
                mime_type: mime_type_for_filename(&task.filename).to_string(),
            })
            .await
            .map_err(|e| e.to_string())
    }
    #[cfg(desktop)]
    {
        let parent = Path::new(&task.target_path)
            .parent()
            .unwrap_or_else(|| Path::new(&task.target_path))
            .display()
            .to_string();
        app.opener()
            .open_path(parent, None::<&str>)
            .map_err(|e| e.to_string())
    }
}

#[tauri::command]
async fn open_download_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    custom_path: Option<String>,
) -> Result<(), String> {
    #[cfg(mobile)]
    {
        let _ = (app, state, custom_path);
        Err("На мобильных используйте кнопки «В Галерею» или «Поделиться» у загруженного файла."
            .to_string())
    }
    #[cfg(desktop)]
    {
        let settings = state.settings.read().await.clone();
        let base_dir = PathBuf::from(settings.download_dir.trim());
        let _ = std::fs::create_dir_all(&base_dir);
        let canonical_base = std::fs::canonicalize(&base_dir).unwrap_or(base_dir);

        let target_dir = match custom_path.filter(|s| !s.trim().is_empty()) {
            Some(raw) => {
                let candidate = PathBuf::from(raw.trim());
                let canonical = std::fs::canonicalize(&candidate)
                    .map_err(|_| "Указанная папка загрузок не существует".to_string())?;
                if !canonical.is_dir() || !canonical.starts_with(&canonical_base) {
                    return Err(
                        "Можно открывать только папки внутри каталога загрузок".to_string(),
                    );
                }
                canonical
            }
            None => canonical_base,
        };

        let open_str = target_dir.display().to_string();
        let clean_path = open_str
            .strip_prefix(r"\\?\")
            .unwrap_or(&open_str)
            .to_string();

        app.opener()
            .open_path(clean_path, None::<&str>)
            .map_err(|e| e.to_string())
    }
}

// --- Settings, Account Options Sync & Cache ---

#[tauri::command]
async fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    Ok(state.settings.read().await.clone())
}

#[tauri::command]
async fn save_settings(
    state: State<'_, AppState>,
    mut settings: AppSettings,
) -> Result<AppSettings, String> {
    settings.columns = settings.columns.clamp(1, 8);
    settings.download_concurrency = settings.download_concurrency.clamp(1, 8);
    settings.cache_max_mb = settings.cache_max_mb.clamp(32, 32768);
    settings.video_auto_skip_secs = settings.video_auto_skip_secs.min(300);

    let prev = state.settings.read().await.clone();
    let proxy_changed = prev.proxy_url.trim() != settings.proxy_url.trim();
    let concurrency_changed = prev.download_concurrency != settings.download_concurrency;
    let cache_cap_changed = prev.cache_max_mb != settings.cache_max_mb;
    let cdn_changed = prev.preferred_cdn != settings.preferred_cdn;

    // Only rebuild reqwest clients & TLS pools when proxy_url actually changed
    let rebuilt_clients = if proxy_changed {
        let proxy_opt = {
            let p = settings.proxy_url.trim();
            if p.is_empty() { None } else { Some(p) }
        };
        let new_api = build_http_client(proxy_opt).map_err(|e| e.to_string())?;
        let new_stream = build_streaming_client(proxy_opt).map_err(|e| e.to_string())?;
        Some((new_api, new_stream))
    } else {
        None
    };

    state
        .db
        .save_settings(&settings)
        .map_err(|e| e.to_string())?;

    *state.settings.write().await = settings.clone();

    if let Some((new_api, new_stream)) = rebuilt_clients {
        *state.api_client.write().await = new_api;
        *state.stream_client.write().await = new_stream;
    }
    if concurrency_changed {
        state
            .downloads
            .set_concurrency(settings.download_concurrency)
            .await;
    }
    if cache_cap_changed {
        let cache = state.cache.clone();
        let max_mb = settings.cache_max_mb;
        let _ = tokio::task::spawn_blocking(move || cache.set_max_mb(max_mb)).await;
    }
    if cdn_changed {
        let mut store = state.secrets.write().await;
        if let Some(existing_cookies) = store
            .get(SiteId::Rule34)
            .and_then(|c| c.cookies.clone())
        {
            let merged = merge_rule34_cdn_cookies(Some(&existing_cookies), settings.preferred_cdn);
            let _ = store.upsert(SiteId::Rule34, None, None, Some(merged));
        }
    }

    Ok(settings)
}

#[tauri::command]
async fn fetch_account_options(
    app: AppHandle,
    state: State<'_, AppState>,
    site: SiteId,
) -> Result<AccountOptionsSnapshot, String> {
    if site != SiteId::Rule34 {
        return Ok(AccountOptionsSnapshot {
            status: AccountSyncState::LocalOnly,
            blacklist_tags: state.settings.read().await.blacklist_tags.clone(),
            preferred_cdn: None,
            message: "Синхронизация профиля пока доступна только для Rule34.xxx".to_string(),
            synced_at: None,
        });
    }

    let creds = state.secrets.read().await.get(site).cloned();
    if creds.as_ref().is_none_or(|c| !c.has_cookies()) {
        return Ok(AccountOptionsSnapshot {
            status: AccountSyncState::LocalOnly,
            blacklist_tags: state.settings.read().await.blacklist_tags.clone(),
            preferred_cdn: Some(state.settings.read().await.preferred_cdn),
            message: "Локальный режим: войдите в аккаунт Rule34.xxx для синхронизации".to_string(),
            synced_at: None,
        });
    }

    match auth_bridge::fetch_rule34_account_options_via_webview(&app).await {
        Ok(snap) => Ok(snap),
        Err(_) => {
            let client = state.api_client.read().await.clone();
            Rule34Adapter::new()
                .fetch_account_options_http(&client, creds.as_ref())
                .await
                .map_err(|e| e.to_string())
        }
    }
}

#[tauri::command]
async fn sync_account_blacklist(
    app: AppHandle,
    state: State<'_, AppState>,
    site: SiteId,
    blacklist_tags: Vec<String>,
) -> Result<AccountOptionsSnapshot, String> {
    let mut normalized = Vec::with_capacity(blacklist_tags.len());
    for raw in &blacklist_tags {
        let norm = normalize_blacklist_rule(raw);
        if !norm.is_empty() && !normalized.contains(&norm) {
            normalized.push(norm);
        }
    }

    // Always persist locally immediately without holding the async settings lock across SQLite I/O
    let updated_settings = {
        let mut cur = state.settings.write().await;
        cur.blacklist_tags = normalized.clone();
        cur.clone()
    };
    state
        .db
        .save_settings(&updated_settings)
        .map_err(|e| e.to_string())?;

    if site != SiteId::Rule34 {
        return Ok(AccountOptionsSnapshot {
            status: AccountSyncState::LocalOnly,
            blacklist_tags: normalized,
            preferred_cdn: None,
            message: "Сохранено локально".to_string(),
            synced_at: None,
        });
    }

    let creds = state.secrets.read().await.get(site).cloned();
    if creds.as_ref().is_none_or(|c| !c.has_cookies()) {
        return Ok(AccountOptionsSnapshot {
            status: AccountSyncState::LocalOnly,
            blacklist_tags: normalized,
            preferred_cdn: Some(state.settings.read().await.preferred_cdn),
            message: "Сохранено локально (аккаунт не подключён)".to_string(),
            synced_at: None,
        });
    }

    let (syncable, _local_combos) = split_syncable_blacklist(&normalized);
    let capped: Vec<&str> = syncable.iter().take(100).map(String::as_str).collect();
    let remote_text = capped.join(" ");

    match auth_bridge::save_rule34_account_options_via_webview(&app, Some(&remote_text), None)
        .await
    {
        Ok(mut snap) => {
            snap.blacklist_tags = normalized;
            Ok(snap)
        }
        Err(_) => {
            let client = state.api_client.read().await.clone();
            let mut snap = Rule34Adapter::new()
                .save_account_blacklist_http(&client, creds.as_ref(), &remote_text)
                .await
                .map_err(|e| e.to_string())?;
            snap.blacklist_tags = normalized;
            Ok(snap)
        }
    }
}

#[tauri::command]
async fn sync_account_cdn(
    app: AppHandle,
    state: State<'_, AppState>,
    site: SiteId,
    preferred_cdn: PreferredCdnLocation,
) -> Result<AccountOptionsSnapshot, String> {
    let (updated_settings, local_blacklist) = {
        let mut cur = state.settings.write().await;
        cur.preferred_cdn = preferred_cdn;
        (cur.clone(), cur.blacklist_tags.clone())
    };
    state
        .db
        .save_settings(&updated_settings)
        .map_err(|e| e.to_string())?;

    let has_cookies = {
        let mut store = state.secrets.write().await;
        if let Some(existing) = store.get(SiteId::Rule34).and_then(|c| c.cookies.clone()) {
            let merged = merge_rule34_cdn_cookies(Some(&existing), preferred_cdn);
            let _ = store.upsert(SiteId::Rule34, None, None, Some(merged));
            true
        } else {
            false
        }
    };

    if site != SiteId::Rule34 || !has_cookies {
        return Ok(AccountOptionsSnapshot {
            status: AccountSyncState::LocalOnly,
            blacklist_tags: local_blacklist,
            preferred_cdn: Some(preferred_cdn),
            message: "CDN сохранён локально (аккаунт не подключён)".to_string(),
            synced_at: None,
        });
    }

    match auth_bridge::save_rule34_account_options_via_webview(&app, None, Some(preferred_cdn))
        .await
    {
        Ok(mut snap) => {
            snap.blacklist_tags = local_blacklist;
            Ok(snap)
        }
        Err(err) => Ok(AccountOptionsSnapshot {
            status: AccountSyncState::LocalOnly,
            blacklist_tags: local_blacklist,
            preferred_cdn: Some(preferred_cdn),
            message: format!("CDN сохранён локально ({err})"),
            synced_at: None,
        }),
    }
}

#[tauri::command]
async fn get_cache_stats(state: State<'_, AppState>) -> Result<CacheStats, String> {
    let cache = state.cache.clone();
    tokio::task::spawn_blocking(move || cache.stats())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn clear_media_cache(state: State<'_, AppState>) -> Result<CacheStats, String> {
    let cache = state.cache.clone();
    tokio::task::spawn_blocking(move || cache.clear())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    let safe_url = validate_external_url(&url).map_err(|e| e.to_string())?;
    app.opener()
        .open_url(safe_url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_mobile_immersive_mode(app: AppHandle, enabled: bool) -> Result<(), String> {
    #[cfg(mobile)]
    {
        use tauri_plugin_booru_mobile::BooruMobileExt;
        app.booru_mobile()
            .set_immersive_mode(enabled)
            .await
            .map_err(|e| e.to_string())
    }
    #[cfg(desktop)]
    {
        let _ = (app, enabled);
        Ok(())
    }
}

#[tauri::command]
async fn set_volume_key_paging(app: AppHandle, enabled: bool) -> Result<(), String> {
    #[cfg(mobile)]
    {
        use tauri_plugin_booru_mobile::BooruMobileExt;
        app.booru_mobile()
            .set_volume_key_paging(enabled)
            .await
            .map_err(|e| e.to_string())
    }
    #[cfg(desktop)]
    {
        let _ = (app, enabled);
        Ok(())
    }
}

#[tauri::command]
async fn set_mobile_back_interceptor(app: AppHandle, enabled: bool) -> Result<(), String> {
    #[cfg(mobile)]
    {
        use tauri_plugin_booru_mobile::BooruMobileExt;
        app.booru_mobile()
            .set_back_interceptor(enabled)
            .await
            .map_err(|e| e.to_string())
    }
    #[cfg(desktop)]
    {
        let _ = (app, enabled);
        Ok(())
    }
}

#[tauri::command]
async fn exit_mobile_app(app: AppHandle) -> Result<(), String> {
    #[cfg(mobile)]
    {
        use tauri_plugin_booru_mobile::BooruMobileExt;
        app.booru_mobile().exit_app().await.map_err(|e| e.to_string())
    }
    #[cfg(desktop)]
    {
        let _ = app;
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default().plugin(tauri_plugin_opener::init());

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_dialog::init())
            .on_window_event(|window, event| {
                if window.label() == "main"
                    && matches!(
                        event,
                        tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
                    )
                {
                    auth_bridge::close_all_helper_windows(window.app_handle());
                }
            });
    }

    #[cfg(mobile)]
    {
        builder = builder.plugin(tauri_plugin_booru_mobile::init());
    }

    builder
        .register_asynchronous_uri_scheme_protocol("booru-media", |ctx, request, responder| {
            media_proxy::handle_media_protocol(ctx.app_handle().clone(), request, responder);
        })
        .setup(|app| {
            #[cfg(mobile)]
            {
                let data_dir = app
                    .path()
                    .app_data_dir()
                    .map_err(|e| std::io::Error::other(format!("failed resolving app_data_dir: {e}")))?;
                let _ = std::fs::create_dir_all(&data_dir);
                booru_core::secrets::set_app_data_dir_override(data_dir);
            }

            let db_file = db_path().expect("failed resolving database path");
            let db = Arc::new(Database::open(&db_file).expect("failed opening SQLite database"));
            #[cfg_attr(not(mobile), allow(unused_mut))]
            let mut settings = db.load_settings().unwrap_or_default();

            #[cfg(mobile)]
            {
                let mobile_dl = booru_core::models::default_download_dir();
                if settings.download_dir.trim().is_empty()
                    || settings.download_dir.contains('\\')
                    || settings.download_dir.starts_with("Downloads/")
                {
                    settings.download_dir = mobile_dl;
                    let _ = db.save_settings(&settings);
                }
                let _ = std::fs::create_dir_all(PathBuf::from(settings.download_dir.trim()));
            }

            let proxy_opt = {
                let p = settings.proxy_url.trim();
                if p.is_empty() { None } else { Some(p) }
            };

            let api_client = build_http_client(proxy_opt)
                .or_else(|_| build_http_client(None))
                .expect("failed creating API client");
            let stream_client = build_streaming_client(proxy_opt)
                .or_else(|_| build_streaming_client(None))
                .expect("failed creating streaming client");

            let secrets = SecretStore::load().unwrap_or_default();
            let cache_dir = media_cache_dir().expect("failed resolving media cache dir");
            let cache = Arc::new(
                MediaCache::new(cache_dir, settings.cache_max_mb)
                    .expect("failed initializing media cache"),
            );

            let history = db.list_download_history().unwrap_or_default();
            let downloads = Arc::new(DownloadManager::new(history, settings.download_concurrency));

            #[cfg(mobile)]
            let runtime_info = {
                let (media_proxy_base, media_proxy_token) =
                    match tauri::async_runtime::block_on(media_proxy::start_loopback_proxy(
                        app.handle().clone(),
                    )) {
                        Ok((port, token)) => (
                            Some(format!("http://127.0.0.1:{port}/proxy")),
                            Some(token),
                        ),
                        Err(_) => (None, None),
                    };
                RuntimeInfo {
                    platform: std::env::consts::OS.to_string(),
                    is_mobile: true,
                    media_proxy_base,
                    media_proxy_token,
                }
            };

            #[cfg(desktop)]
            let runtime_info = RuntimeInfo {
                platform: std::env::consts::OS.to_string(),
                is_mobile: false,
                media_proxy_base: None,
                media_proxy_token: None,
            };

            app.manage(AppState {
                api_client: Arc::new(RwLock::new(api_client)),
                stream_client: Arc::new(RwLock::new(stream_client)),
                secrets: Arc::new(RwLock::new(secrets)),
                settings: Arc::new(RwLock::new(settings)),
                db,
                cache,
                downloads,
                strip_semaphore: Arc::new(Semaphore::new(4)),
                runtime_info,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_runtime_info,
            get_sites,
            search_posts,
            get_post_detail,
            autocomplete_tags,
            get_post_comments,
            get_auth_status,
            get_secrets_file_path,
            save_manual_credentials,
            clear_credentials,
            open_login_window,
            sync_login_window_cookies,
            get_site_favorites,
            add_site_favorite,
            remove_site_favorite,
            list_collections,
            create_collection,
            delete_collection,
            add_to_collection,
            add_posts_to_collection_batch,
            remove_from_collection,
            list_collection_posts,
            get_post_collections,
            list_saved_searches,
            save_search,
            delete_saved_search,
            list_search_history,
            clear_search_history,
            enqueue_downloads,
            list_downloads,
            cancel_download,
            retry_download,
            clear_finished_downloads,
            open_download_folder,
            save_download_to_gallery,
            share_download,
            get_settings,
            save_settings,
            fetch_account_options,
            sync_account_blacklist,
            sync_account_cdn,
            get_cache_stats,
            clear_media_cache,
            open_external_url,
            set_mobile_immersive_mode,
            set_volume_key_paging,
            set_mobile_back_interceptor,
            exit_mobile_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running BooruPlane");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn infers_media_mime_types_for_mobile_export() {
        assert_eq!(mime_type_for_filename("rule34_1_abc.JPG"), "image/jpeg");
        assert_eq!(mime_type_for_filename("art.png"), "image/png");
        assert_eq!(mime_type_for_filename("anim.gif"), "image/gif");
        assert_eq!(mime_type_for_filename("clip.mp4"), "video/mp4");
        assert_eq!(mime_type_for_filename("clip.webm"), "video/webm");
        assert_eq!(mime_type_for_filename("clip.mov"), "video/quicktime");
        assert_eq!(mime_type_for_filename("blob.bin"), "application/octet-stream");
    }
}
