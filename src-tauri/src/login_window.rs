use crate::AppState;
use booru_core::adapters::parse_rule34_blacklist_text;
use booru_core::adapters::rule34::{ParsedFavoriteThumb, Rule34Adapter};
use booru_core::models::{
    AccountOptionsSnapshot, AccountSyncState, AuthStatus, FavoriteActionStatus, FavoriteResult,
    PreferredCdnLocation, SiteId,
};
use booru_core::secrets::{
    has_rule34_auth_cookies, infer_rule34_user_id_from_cookies, login_webview_dir,
    parse_rule34_credential_string,
};
use booru_core::security::{
    is_login_navigation_allowed, login_proxy_profile_tag, normalize_webview_proxy_url,
    RULE34_LOGIN_INIT_SCRIPT, RULE34_SESSION_WORKER_INIT_SCRIPT,
};
use booru_core::util::now_rfc3339;
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tokio::sync::{oneshot, Mutex as AsyncMutex};
use url::Url;

pub const LOGIN_WINDOW_LABEL: &str = "booru-login";
pub const SESSION_WORKER_LABEL: &str = "booru-r34-session";

static ACTIVE_LOGIN_PROFILE: OnceLock<Mutex<Option<String>>> = OnceLock::new();
static ACTIVE_WORKER_PROFILE: OnceLock<Mutex<Option<String>>> = OnceLock::new();
static WORKER_RESULT_TX: OnceLock<Mutex<Option<oneshot::Sender<String>>>> = OnceLock::new();
static WORKER_OP_LOCK: OnceLock<AsyncMutex<()>> = OnceLock::new();
static PENDING_WEBVIEW_RESET: OnceLock<AtomicBool> = OnceLock::new();

fn active_profile_slot() -> &'static Mutex<Option<String>> {
    ACTIVE_LOGIN_PROFILE.get_or_init(|| Mutex::new(None))
}

fn active_worker_profile_slot() -> &'static Mutex<Option<String>> {
    ACTIVE_WORKER_PROFILE.get_or_init(|| Mutex::new(None))
}

fn worker_result_slot() -> &'static Mutex<Option<oneshot::Sender<String>>> {
    WORKER_RESULT_TX.get_or_init(|| Mutex::new(None))
}

fn worker_op_lock() -> &'static AsyncMutex<()> {
    WORKER_OP_LOCK.get_or_init(|| AsyncMutex::new(()))
}

fn pending_webview_reset() -> &'static AtomicBool {
    PENDING_WEBVIEW_RESET.get_or_init(|| AtomicBool::new(false))
}

pub fn reset_session_worker(app: &AppHandle) {
    if let Ok(mut slot) = active_worker_profile_slot().lock() {
        *slot = None;
    }
    if let Ok(mut tx_slot) = worker_result_slot().lock() {
        tx_slot.take();
    }
    if let Some(w) = app.get_webview_window(SESSION_WORKER_LABEL) {
        let _ = w.destroy();
    }
}

pub fn close_all_helper_windows(app: &AppHandle) {
    reset_session_worker(app);
    if let Some(w) = app.get_webview_window(LOGIN_WINDOW_LABEL) {
        let _ = w.destroy();
    }
}

fn read_rule34_cookie_header(win: &WebviewWindow) -> Option<String> {
    let url = Url::parse("https://rule34.xxx/").ok()?;
    let cookies = win.cookies_for_url(url).ok()?;
    let mut parts = Vec::new();
    for c in cookies {
        let name = c.name().trim();
        let val = c.value().trim();
        if !name.is_empty() && !val.is_empty() {
            parts.push(format!("{name}={val}"));
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("; "))
    }
}

async fn read_rule34_cookie_header_async(win: WebviewWindow) -> Option<String> {
    // WebView2 requires reading cookies off the main UI/event handler thread on Windows to avoid deadlock.
    tokio::task::spawn_blocking(move || read_rule34_cookie_header(&win))
        .await
        .ok()
        .flatten()
}

fn clear_rule34_cookies_sync(win: &WebviewWindow) -> Result<(), String> {
    let mut deleted_any = false;
    for base in ["https://rule34.xxx/", "https://www.rule34.xxx/"] {
        let url = Url::parse(base).map_err(|e| e.to_string())?;
        let cookies = win.cookies_for_url(url).map_err(|e| e.to_string())?;
        for c in cookies {
            if win.delete_cookie(c).is_ok() {
                deleted_any = true;
            }
        }
    }
    if deleted_any {
        let _ = win.clear_all_browsing_data();
    }
    Ok(())
}

async fn clear_rule34_cookies_async(win: WebviewWindow) -> bool {
    tokio::task::spawn_blocking(move || clear_rule34_cookies_sync(&win).is_ok())
        .await
        .unwrap_or(false)
}

pub async fn clear_rule34_webview_session(app: &AppHandle) {
    if let Some(worker) = app.get_webview_window(SESSION_WORKER_LABEL) {
        let _ = clear_rule34_cookies_async(worker.clone()).await;
        let _ = worker.clear_all_browsing_data();
        tokio::time::sleep(std::time::Duration::from_millis(80)).await;
    }
    reset_session_worker(app);
    if let Some(login_win) = app.get_webview_window(LOGIN_WINDOW_LABEL) {
        let _ = clear_rule34_cookies_async(login_win.clone()).await;
        let _ = login_win.clear_all_browsing_data();
        tokio::time::sleep(std::time::Duration::from_millis(80)).await;
        if let Ok(login_url) = Url::parse("https://rule34.xxx/index.php?page=account&s=login&code=00")
        {
            let _ = login_win.navigate(login_url);
        }
        pending_webview_reset().store(false, Ordering::SeqCst);
    } else {
        pending_webview_reset().store(true, Ordering::SeqCst);
    }
}

async fn persist_captured_auth(
    app: &AppHandle,
    api_key: Option<String>,
    user_id: Option<String>,
    cookies: Option<String>,
    only_if_authenticated_cookies: bool,
    quiet_if_unchanged: bool,
) -> Result<Option<AuthStatus>, String> {
    if only_if_authenticated_cookies
        && api_key.is_none()
        && user_id.is_none()
        && !cookies
            .as_deref()
            .is_some_and(has_rule34_auth_cookies)
    {
        return Ok(None);
    }

    let state = app.state::<AppState>();
    let mut store = state.secrets.write().await;

    let cookie_uid = cookies
        .as_deref()
        .and_then(infer_rule34_user_id_from_cookies);

    let sanitized_uid = user_id.filter(|u| {
        let t = u.trim();
        !t.is_empty() && (api_key.is_some() || (t != "2" && t != "0"))
    });
    let final_uid = sanitized_uid.or(cookie_uid);

    let prev_uid = store
        .get(SiteId::Rule34)
        .and_then(|c| c.user_id.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "2")
        .map(ToString::to_string);

    let account_switched = matches!(
        (final_uid.as_deref(), prev_uid.as_deref()),
        (Some(new_u), Some(old_u)) if new_u.trim() != old_u
    );
    let effective_api_key = if api_key.is_none() && account_switched {
        Some(String::new())
    } else {
        api_key
    };

    if quiet_if_unchanged {
        let prev = store.get(SiteId::Rule34);
        let key_unchanged = effective_api_key
            .as_deref()
            .is_none_or(|k| prev.and_then(|c| c.api_key.as_deref()).unwrap_or("") == k.trim());
        let uid_unchanged = final_uid
            .as_deref()
            .is_none_or(|u| prev.and_then(|c| c.user_id.as_deref()) == Some(u.trim()));
        let cookies_unchanged = cookies
            .as_deref()
            .is_none_or(|ck| prev.and_then(|c| c.cookies.as_deref()) == Some(ck.trim()));
        if key_unchanged && uid_unchanged && cookies_unchanged {
            return Ok(None);
        }
    }

    if effective_api_key.is_some() || final_uid.is_some() || cookies.is_some() {
        store
            .upsert(SiteId::Rule34, effective_api_key, final_uid, cookies)
            .map_err(|e| e.to_string())?;
    }
    let status = store.status(SiteId::Rule34);
    let _ = app.emit("booru:auth-updated", &status);
    reset_session_worker(app);
    Ok(Some(status))
}

async fn clear_web_session_credentials(app: &AppHandle) -> Result<AuthStatus, String> {
    let state = app.state::<AppState>();
    let mut store = state.secrets.write().await;
    let has_api_key = store
        .get(SiteId::Rule34)
        .and_then(|c| c.api_key.as_deref())
        .is_some_and(|k| !k.trim().is_empty());
    let uid_patch = if has_api_key { None } else { Some(String::new()) };
    store
        .upsert(SiteId::Rule34, None, uid_patch, Some(String::new()))
        .map_err(|e| e.to_string())?;
    let status = store.status(SiteId::Rule34);
    let _ = app.emit("booru:auth-updated", &status);
    reset_session_worker(app);
    Ok(status)
}

pub async fn sync_cookies_from_login_window(app: &AppHandle) -> Result<AuthStatus, String> {
    let Some(win) = app.get_webview_window(LOGIN_WINDOW_LABEL) else {
        return Err("Окно входа Rule34.xxx сейчас не открыто".to_string());
    };
    let cookie_header = read_rule34_cookie_header_async(win).await;
    if !cookie_header.as_deref().is_some_and(has_rule34_auth_cookies) {
        return Err("Сначала войдите в аккаунт Rule34.xxx в окне входа".to_string());
    }
    if let Some(status) = persist_captured_auth(app, None, None, cookie_header, true, false).await? {
        return Ok(status);
    }
    let state = app.state::<AppState>();
    let store = state.secrets.read().await;
    Ok(store.status(SiteId::Rule34))
}

pub fn open_rule34_login_window(
    app: AppHandle,
    open_options: bool,
    verify_favorites_uid: Option<String>,
) -> Result<(), String> {
    let target = if let Some(uid) = verify_favorites_uid
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty() && u.chars().all(|c| c.is_ascii_digit()))
    {
        format!("https://rule34.xxx/index.php?page=favorites&s=view&id={uid}")
    } else if open_options {
        "https://rule34.xxx/index.php?page=account&s=options".to_string()
    } else {
        // `s=login&code=00` renders the login form when signed out and redirects to `s=home` when signed in.
        // (`s=login` without `&code=00` always returns an empty body on Rule34.xxx.)
        "https://rule34.xxx/index.php?page=account&s=login&code=00".to_string()
    };
    let url = Url::parse(&target).map_err(|e| e.to_string())?;

    let configured_proxy = {
        let state = app.state::<AppState>();
        let raw_proxy = state
            .settings
            .try_read()
            .map(|s| s.proxy_url.clone())
            .ok()
            .or_else(|| state.db.load_settings().ok().map(|s| s.proxy_url))
            .unwrap_or_default();
        normalize_webview_proxy_url(&raw_proxy)
    };
    let desired_profile = login_proxy_profile_tag(configured_proxy.as_ref());
    let needs_reset = pending_webview_reset().swap(false, Ordering::SeqCst);

    if let Some(existing) = app.get_webview_window(LOGIN_WINDOW_LABEL) {
        let same_profile = active_profile_slot()
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .as_deref()
            == Some(desired_profile.as_str());
        if same_profile && !needs_reset {
            let _ = existing.navigate(url);
            let _ = existing.show();
            let _ = existing.set_focus();
            return Ok(());
        }
        if needs_reset {
            let _ = existing.clear_all_browsing_data();
        }
        let _ = existing.destroy();
    }

    let initial_url = if needs_reset {
        Url::parse("https://rule34.xxx/__booruplane_auth__/boot-reset").unwrap_or_else(|_| url.clone())
    } else {
        url.clone()
    };

    let app_for_nav = app.clone();
    let mut builder = WebviewWindowBuilder::new(&app, LOGIN_WINDOW_LABEL, WebviewUrl::External(initial_url))
        .title("Rule34.xxx — Аккаунт (BooruPlane)")
        .inner_size(940.0, 760.0)
        .min_inner_size(720.0, 520.0)
        .center()
        .decorations(false)
        .shadow(true)
        .background_color(Color(4, 4, 5, 255))
        .initialization_script(RULE34_LOGIN_INIT_SCRIPT)
        .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Deny)
        .on_navigation(move |nav_url| {
            if nav_url.scheme() == "https"
                && matches!(nav_url.host_str(), Some("rule34.xxx" | "www.rule34.xxx"))
                && let Some(action) = nav_url.path().strip_prefix("/__booruplane_auth__/")
            {
                let action = action.to_string();
                if action == "boot-reset" {
                    return false;
                }
                if matches!(action.as_str(), "win-drag" | "win-min" | "win-toggle-max" | "win-close") {
                    let app_h = app_for_nav.clone();
                    let act = action.clone();
                    let _ = app_for_nav.run_on_main_thread(move || {
                        let Some(win) = app_h.get_webview_window(LOGIN_WINDOW_LABEL) else {
                            return;
                        };
                        match act.as_str() {
                            "win-drag" => {
                                let _ = win.start_dragging();
                            }
                            "win-min" => {
                                let _ = win.minimize();
                            }
                            "win-toggle-max" => {
                                if win.is_maximized().unwrap_or(false) {
                                    let _ = win.unmaximize();
                                } else {
                                    let _ = win.maximize();
                                }
                            }
                            "win-close" => {
                                let _ = win.close();
                            }
                            _ => {}
                        }
                    });
                    return false;
                }
                let raw_param = nav_url
                    .query_pairs()
                    .find(|(k, _)| k == "raw")
                    .map(|(_, v)| v.into_owned());
                let explicit_logout = nav_url
                    .query_pairs()
                    .any(|(k, v)| k == "explicit" && v == "1");
                let app_handle = app_for_nav.clone();

                tauri::async_runtime::spawn(async move {
                    if action == "logged-out" {
                        if explicit_logout {
                            let _ = clear_web_session_credentials(&app_handle).await;
                        }
                        return;
                    }

                    let cookies = match app_handle.get_webview_window(LOGIN_WINDOW_LABEL) {
                        Some(w) => read_rule34_cookie_header_async(w).await,
                        None => None,
                    };

                    let (api_key, user_id) = if action == "extract" {
                        raw_param
                            .as_deref()
                            .map(parse_rule34_credential_string)
                            .unwrap_or((None, None))
                    } else {
                        (None, None)
                    };

                    let quiet = action == "sync-cookies-quiet";
                    let only_auth = action == "sync-cookies" || quiet;
                    let _ = persist_captured_auth(
                        &app_handle,
                        api_key,
                        user_id,
                        cookies,
                        only_auth,
                        quiet,
                    )
                    .await;
                });
                return false;
            }

            let allowed = is_login_navigation_allowed(nav_url, SiteId::Rule34);
            if allowed
                && matches!(nav_url.host_str(), Some("rule34.xxx" | "www.rule34.xxx"))
                && nav_url.query_pairs().any(|(k, v)| k == "page" && v == "account")
                && !nav_url.query_pairs().any(|(k, v)| k == "code" && v == "01")
            {
                let app_handle = app_for_nav.clone();
                tauri::async_runtime::spawn(async move {
                    let cookies = match app_handle.get_webview_window(LOGIN_WINDOW_LABEL) {
                        Some(w) => read_rule34_cookie_header_async(w).await,
                        None => None,
                    };
                    let _ = persist_captured_auth(&app_handle, None, None, cookies, true, true).await;
                });
            }
            allowed
        });

    if let Ok(data_dir) = login_webview_dir(&desired_profile) {
        let _ = std::fs::create_dir_all(&data_dir);
        builder = builder.data_directory(data_dir);
    }
    if let Some(proxy_url) = configured_proxy {
        builder = builder.proxy_url(proxy_url);
    }

    let window = builder
        .build()
        .map_err(|e| format!("Не удалось открыть окно входа: {e}"))?;

    if needs_reset {
        let win_reset = window.clone();
        let target_url = url.clone();
        tauri::async_runtime::spawn(async move {
            for _ in 0..8 {
                if clear_rule34_cookies_async(win_reset.clone()).await {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(60)).await;
            }
            let _ = win_reset.clear_all_browsing_data();
            tokio::time::sleep(std::time::Duration::from_millis(80)).await;
            let _ = win_reset.navigate(target_url);
        });
    }

    if let Ok(mut slot) = active_profile_slot().lock() {
        *slot = Some(desired_profile);
    }

    let app_on_close = app.clone();
    let win_on_close = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let app_handle = app_on_close.clone();
            let win_handle = win_on_close.clone();
            tauri::async_runtime::spawn(async move {
                let cookies = tokio::time::timeout(
                    std::time::Duration::from_millis(800),
                    read_rule34_cookie_header_async(win_handle.clone()),
                )
                .await
                .ok()
                .flatten();
                let _ = persist_captured_auth(&app_handle, None, None, cookies, true, true).await;
                let _ = app_handle.emit("booru:login-window-closed", ());
                let _ = win_handle.destroy();
            });
        }
    });

    Ok(())
}

#[derive(Debug, Deserialize)]
struct WorkerFavItem {
    id: u64,
    preview: String,
    #[serde(default)]
    title: String,
}

#[derive(Debug, Deserialize)]
struct WorkerRpcPayload {
    #[serde(default)]
    ok: bool,
    #[serde(default)]
    mode: String,
    #[serde(default)]
    status: u16,
    #[serde(default, rename = "cfBlocked")]
    cf_blocked: bool,
    #[serde(default, rename = "hasMore")]
    has_more: bool,
    #[serde(default)]
    items: Vec<WorkerFavItem>,
    #[serde(default)]
    url: String,
    #[serde(default)]
    text: String,
    #[serde(default, rename = "blacklistText")]
    blacklist_text: String,
    #[serde(default, rename = "cdnLocation")]
    cdn_location: String,
}

/// Runs a single direct top-level document navigation in the hidden WebView2 worker
/// sharing the exact login `data_directory`, proxy, Edge TLS fingerprint, and cookies.
async fn navigate_session_worker(app: &AppHandle, target_url: &str) -> Result<WorkerRpcPayload, String> {
    let _guard = worker_op_lock().lock().await;
    let url = Url::parse(target_url).map_err(|e| e.to_string())?;

    let configured_proxy = {
        let state = app.state::<AppState>();
        let s = state.settings.read().await;
        normalize_webview_proxy_url(&s.proxy_url)
    };
    let desired_profile = login_proxy_profile_tag(configured_proxy.as_ref());

    let (tx, rx) = oneshot::channel::<String>();
    if let Ok(mut slot) = worker_result_slot().lock() {
        *slot = Some(tx);
    }

    let reused = if let Some(existing) = app.get_webview_window(SESSION_WORKER_LABEL) {
        let same_profile = active_worker_profile_slot()
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .as_deref()
            == Some(desired_profile.as_str());
        if same_profile {
            existing.navigate(url.clone()).is_ok()
        } else {
            let _ = existing.destroy();
            false
        }
    } else {
        false
    };

    if !reused {
        let mut builder = WebviewWindowBuilder::new(
            app,
            SESSION_WORKER_LABEL,
            WebviewUrl::External(url),
        )
        .title("BooruPlane Session Worker")
        .inner_size(640.0, 480.0)
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .decorations(false)
        .background_color(Color(4, 4, 5, 255))
        .initialization_script(RULE34_SESSION_WORKER_INIT_SCRIPT)
        .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Deny)
        .on_navigation(|nav_url| {
            if nav_url.scheme() == "https"
                && matches!(nav_url.host_str(), Some("rule34.xxx" | "www.rule34.xxx"))
                && nav_url.path() == "/__booruplane_rpc__/result"
            {
                let data = nav_url
                    .query_pairs()
                    .find(|(k, _)| k == "data")
                    .map(|(_, v)| v.into_owned())
                    .unwrap_or_default();
                if let Ok(mut slot) = worker_result_slot().lock()
                    && let Some(sender) = slot.take()
                {
                    let _ = sender.send(data);
                }
                return false;
            }
            is_login_navigation_allowed(nav_url, SiteId::Rule34)
        });

        if let Ok(data_dir) = login_webview_dir(&desired_profile) {
            let _ = std::fs::create_dir_all(&data_dir);
            builder = builder.data_directory(data_dir);
        }
        if let Some(proxy_url) = configured_proxy {
            builder = builder.proxy_url(proxy_url);
        }

        if let Err(e) = builder.build() {
            if let Ok(mut slot) = worker_result_slot().lock() {
                slot.take();
            }
            return Err(format!("Не удалось запустить WebView2-сессию: {e}"));
        }

        if let Ok(mut slot) = active_worker_profile_slot().lock() {
            *slot = Some(desired_profile);
        }
    }

    let raw = match tokio::time::timeout(std::time::Duration::from_secs(16), rx).await {
        Ok(Ok(data)) => data,
        _ => {
            reset_session_worker(app);
            return Err(
                "Cloudflare требует проверку или превышен таймаут. Нажмите «Пройти проверку Cloudflare», подтвердите вход и закройте окно."
                    .to_string(),
            );
        }
    };

    let payload: WorkerRpcPayload = serde_json::from_str(&raw)
        .map_err(|e| format!("Некорректный ответ WebView2-сессии: {e}"))?;
    if payload.cf_blocked {
        reset_session_worker(app);
    }
    Ok(payload)
}

pub async fn fetch_rule34_favorites_via_webview(
    app: &AppHandle,
    user_id: &str,
    page: u32,
) -> Result<(Vec<ParsedFavoriteThumb>, bool), String> {
    let uid = user_id.trim();
    if uid.is_empty() || !uid.chars().all(|c| c.is_ascii_digit()) {
        return Err(
            "Введите числовой User ID для загрузки избранного Rule34.xxx".to_string(),
        );
    }
    let offset = page.saturating_mul(50);
    let url = format!("https://rule34.xxx/index.php?page=favorites&s=view&id={uid}&pid={offset}");
    let payload = navigate_session_worker(app, &url).await?;

    if payload.cf_blocked || payload.status == 403 {
        return Err(
            "Cloudflare требует проверку (HTTP 403). Нажмите «Пройти проверку Cloudflare» и закройте окно."
                .to_string(),
        );
    }
    if payload.mode == "login" {
        return Err("Сессия истекла. Войдите в аккаунт Rule34.xxx в окне входа.".to_string());
    }
    if !payload.ok {
        return Err(format!("Rule34 favorites HTTP {}", payload.status));
    }

    let thumbs = payload
        .items
        .into_iter()
        .map(|it| ParsedFavoriteThumb::from_raw(it.id, it.preview, &it.title))
        .collect();
    Ok((thumbs, payload.has_more))
}

pub async fn add_rule34_favorite_via_webview(
    app: &AppHandle,
    post_id: u64,
) -> Result<FavoriteResult, String> {
    let url = format!("https://rule34.xxx/public/addfav.php?id={post_id}");
    let payload = navigate_session_worker(app, &url).await?;
    if payload.cf_blocked {
        return Ok(FavoriteResult {
            status: FavoriteActionStatus::NotLoggedIn,
            message:
                "Cloudflare требует проверку. Откройте окно входа Rule34.xxx и пройдите капчу."
                    .to_string(),
        });
    }
    Ok(Rule34Adapter::parse_add_favorite_response(
        payload.status,
        &payload.text,
    ))
}

pub async fn remove_rule34_favorite_via_webview(
    app: &AppHandle,
    post_id: u64,
) -> Result<FavoriteResult, String> {
    let url = format!(
        "https://rule34.xxx/index.php?page=favorites&s=delete&id={post_id}&return_pid=0"
    );
    let payload = navigate_session_worker(app, &url).await?;
    if payload.cf_blocked {
        return Ok(FavoriteResult {
            status: FavoriteActionStatus::NotLoggedIn,
            message:
                "Cloudflare требует проверку. Откройте окно входа Rule34.xxx и пройдите капчу."
                    .to_string(),
        });
    }
    if payload.mode == "login" {
        return Ok(FavoriteResult {
            status: FavoriteActionStatus::NotLoggedIn,
            message: "Сессия истекла. Войдите заново в окне входа.".to_string(),
        });
    }
    Ok(Rule34Adapter::parse_remove_favorite_response(
        payload.status,
        &payload.url,
        &payload.text,
    ))
}

/// Fetches Rule34.xxx Account Options (Tag Blacklist + Preferred CDN Location) via the
/// shared Edge WebView2 session worker (bypasses Cloudflare TLS/clearance mismatch).
pub async fn fetch_rule34_account_options_via_webview(
    app: &AppHandle,
) -> Result<AccountOptionsSnapshot, String> {
    let url = "https://rule34.xxx/index.php?page=account&s=options";
    let payload = navigate_session_worker(app, url).await?;
    if payload.cf_blocked || payload.status == 403 {
        return Ok(AccountOptionsSnapshot {
            status: AccountSyncState::CloudflareRequired,
            blacklist_tags: Vec::new(),
            preferred_cdn: None,
            message: "Требуется проверка Cloudflare. Откройте окно входа Rule34.xxx.".to_string(),
            synced_at: None,
        });
    }
    if payload.mode == "login" || payload.mode == "options_anon" || !payload.ok {
        return Ok(AccountOptionsSnapshot {
            status: AccountSyncState::NeedsAuth,
            blacklist_tags: Vec::new(),
            preferred_cdn: PreferredCdnLocation::from_rule34_label(&payload.cdn_location),
            message: "Войдите в аккаунт Rule34.xxx, чтобы синхронизировать чёрный список."
                .to_string(),
            synced_at: None,
        });
    }

    let blacklist_tags = parse_rule34_blacklist_text(&payload.blacklist_text);
    let preferred_cdn = PreferredCdnLocation::from_rule34_label(&payload.cdn_location)
        .or(Some(PreferredCdnLocation::Default));

    Ok(AccountOptionsSnapshot {
        status: AccountSyncState::Synced,
        blacklist_tags,
        preferred_cdn,
        message: "Загружено из аккаунта Rule34.xxx".to_string(),
        synced_at: Some(now_rfc3339()),
    })
}

/// Saves Tag Blacklist (via authenticated POST preserving CSRF + other form fields) and/or
/// Preferred CDN Location cookies inside the shared Rule34.xxx WebView2 session worker.
pub async fn save_rule34_account_options_via_webview(
    app: &AppHandle,
    blacklist_text: Option<&str>,
    preferred_cdn: Option<PreferredCdnLocation>,
) -> Result<AccountOptionsSnapshot, String> {
    let _guard = worker_op_lock().lock().await;
    let target_url = "https://rule34.xxx/index.php?page=account&s=options";
    let url = Url::parse(target_url).map_err(|e| e.to_string())?;

    let configured_proxy = app
        .state::<AppState>()
        .settings
        .read()
        .await
        .proxy_url
        .clone();
    let configured_proxy = normalize_webview_proxy_url(&configured_proxy);
    let desired_profile = login_proxy_profile_tag(configured_proxy.as_ref());

    let (tx, rx) = oneshot::channel::<String>();
    if let Ok(mut slot) = worker_result_slot().lock() {
        *slot = Some(tx);
    }

    let reused = if let Some(existing) = app.get_webview_window(SESSION_WORKER_LABEL) {
        let same_profile = active_worker_profile_slot()
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .as_deref()
            == Some(desired_profile.as_str());
        if same_profile {
            existing.navigate(url.clone()).is_ok()
        } else {
            let _ = existing.destroy();
            false
        }
    } else {
        false
    };

    if !reused {
        let mut builder =
            WebviewWindowBuilder::new(app, SESSION_WORKER_LABEL, WebviewUrl::External(url))
                .title("BooruPlane Session Worker")
                .inner_size(640.0, 480.0)
                .visible(false)
                .focused(false)
                .skip_taskbar(true)
                .decorations(false)
                .background_color(Color(4, 4, 5, 255))
                .initialization_script(RULE34_SESSION_WORKER_INIT_SCRIPT)
                .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Deny)
                .on_navigation(|nav_url| {
                    if nav_url.scheme() == "https"
                        && matches!(nav_url.host_str(), Some("rule34.xxx" | "www.rule34.xxx"))
                        && nav_url.path() == "/__booruplane_rpc__/result"
                    {
                        let data = nav_url
                            .query_pairs()
                            .find(|(k, _)| k == "data")
                            .map(|(_, v)| v.into_owned())
                            .unwrap_or_default();
                        if let Ok(mut slot) = worker_result_slot().lock()
                            && let Some(sender) = slot.take()
                        {
                            let _ = sender.send(data);
                        }
                        return false;
                    }
                    is_login_navigation_allowed(nav_url, SiteId::Rule34)
                });

        if let Ok(data_dir) = login_webview_dir(&desired_profile) {
            let _ = std::fs::create_dir_all(&data_dir);
            builder = builder.data_directory(data_dir);
        }
        if let Some(proxy_url) = configured_proxy {
            builder = builder.proxy_url(proxy_url);
        }
        if let Err(e) = builder.build() {
            if let Ok(mut slot) = worker_result_slot().lock() {
                slot.take();
            }
            return Err(format!("Не удалось запустить WebView2-сессию: {e}"));
        }
        if let Ok(mut slot) = active_worker_profile_slot().lock() {
            *slot = Some(desired_profile);
        }
    }

    let load_raw = match tokio::time::timeout(std::time::Duration::from_secs(16), rx).await {
        Ok(Ok(data)) => data,
        _ => {
            reset_session_worker(app);
            return Ok(AccountOptionsSnapshot {
                status: AccountSyncState::CloudflareRequired,
                blacklist_tags: blacklist_text
                    .map(parse_rule34_blacklist_text)
                    .unwrap_or_default(),
                preferred_cdn,
                message: "Превышен таймаут или требуется проверка Cloudflare.".to_string(),
                synced_at: None,
            });
        }
    };

    let load_payload: WorkerRpcPayload = serde_json::from_str(&load_raw)
        .map_err(|e| format!("Некорректный ответ WebView2-сессии: {e}"))?;
    if load_payload.cf_blocked || load_payload.status == 403 {
        reset_session_worker(app);
        return Ok(AccountOptionsSnapshot {
            status: AccountSyncState::CloudflareRequired,
            blacklist_tags: blacklist_text
                .map(parse_rule34_blacklist_text)
                .unwrap_or_default(),
            preferred_cdn,
            message: "Требуется проверка Cloudflare. Откройте окно входа Rule34.xxx.".to_string(),
            synced_at: None,
        });
    }
    if load_payload.mode == "login"
        || (blacklist_text.is_some() && (load_payload.mode == "options_anon" || !load_payload.ok))
        || (load_payload.mode != "options" && load_payload.mode != "options_anon")
    {
        return Ok(AccountOptionsSnapshot {
            status: AccountSyncState::NeedsAuth,
            blacklist_tags: blacklist_text
                .map(parse_rule34_blacklist_text)
                .unwrap_or_default(),
            preferred_cdn,
            message: "Сессия аккаунта Rule34.xxx неактивна. Войдите заново.".to_string(),
            synced_at: None,
        });
    }

    let Some(win) = app.get_webview_window(SESSION_WORKER_LABEL) else {
        return Err("WebView2-сессия закрыта".to_string());
    };

    let cdn_cookies_json = preferred_cdn.map(|cdn| match (cdn.rule34_hosts(), cdn.as_rule34_cookie_label()) {
        (Some((vid, img, thumb)), Some(loc)) => serde_json::json!({
            "vid": format!("https://{vid}/"),
            "img": format!("https://{img}/"),
            "thumb": format!("https://{thumb}/"),
            "loc": loc,
        }),
        _ => serde_json::json!({ "vid": "", "img": "", "thumb": "", "loc": "" }),
    });
    let req_json = serde_json::json!({
        "blacklistText": blacklist_text,
        "cdnCookies": cdn_cookies_json,
    });
    let script = format!(
        "(function(){{ if (typeof window.__bpSaveAccountOptions === 'function') {{ window.__bpSaveAccountOptions({}); }} else {{ window.location.href = 'https://rule34.xxx/__booruplane_rpc__/result?data=' + encodeURIComponent(JSON.stringify({{ok:false,mode:'login',status:401,cfBlocked:false,url:location.href,text:'worker_not_ready'}})); }} }})();",
        serde_json::to_string(&req_json).map_err(|e| e.to_string())?
    );

    let (save_tx, save_rx) = oneshot::channel::<String>();
    if let Ok(mut slot) = worker_result_slot().lock() {
        *slot = Some(save_tx);
    }
    if let Err(e) = win.eval(&script) {
        if let Ok(mut slot) = worker_result_slot().lock() {
            slot.take();
        }
        return Err(format!("Ошибка отправки настроек аккаунта: {e}"));
    }

    let save_raw = match tokio::time::timeout(std::time::Duration::from_secs(16), save_rx).await {
        Ok(Ok(data)) => data,
        _ => {
            reset_session_worker(app);
            return Ok(AccountOptionsSnapshot {
                status: AccountSyncState::Failed,
                blacklist_tags: blacklist_text
                    .map(parse_rule34_blacklist_text)
                    .unwrap_or_default(),
                preferred_cdn,
                message: "Превышен таймаут сохранения в аккаунт Rule34.xxx.".to_string(),
                synced_at: None,
            });
        }
    };

    let save_payload: WorkerRpcPayload = serde_json::from_str(&save_raw)
        .map_err(|e| format!("Некорректный ответ сохранения настроек: {e}"))?;
    if save_payload.cf_blocked || save_payload.status == 403 {
        reset_session_worker(app);
        return Ok(AccountOptionsSnapshot {
            status: AccountSyncState::CloudflareRequired,
            blacklist_tags: blacklist_text
                .map(parse_rule34_blacklist_text)
                .unwrap_or_default(),
            preferred_cdn,
            message: "Требуется проверка Cloudflare.".to_string(),
            synced_at: None,
        });
    }
    if save_payload.mode == "login" || !save_payload.ok {
        return Ok(AccountOptionsSnapshot {
            status: if save_payload.mode == "login" {
                AccountSyncState::NeedsAuth
            } else {
                AccountSyncState::Failed
            },
            blacklist_tags: blacklist_text
                .map(parse_rule34_blacklist_text)
                .unwrap_or_default(),
            preferred_cdn,
            message: format!("Не удалось сохранить в аккаунт ({})", save_payload.text),
            synced_at: None,
        });
    }

    // Refresh encrypted DPAPI cookies ONLY if the WebView2 worker actually holds authenticated
    // session cookies, so manually-pasted pass_hash/user_id cookies are never wiped on anonymous CDN sync.
    if let Some(fresh_cookies) = read_rule34_cookie_header_async(win).await
        && has_rule34_auth_cookies(&fresh_cookies)
    {
        let state = app.state::<AppState>();
        let mut store = state.secrets.write().await;
        let _ = store.upsert(SiteId::Rule34, None, None, Some(fresh_cookies));
    }

    Ok(AccountOptionsSnapshot {
        status: AccountSyncState::Synced,
        blacklist_tags: parse_rule34_blacklist_text(&save_payload.blacklist_text),
        preferred_cdn: PreferredCdnLocation::from_rule34_label(&save_payload.cdn_location)
            .or(preferred_cdn),
        message: "Синхронизировано с аккаунтом Rule34.xxx".to_string(),
        synced_at: Some(now_rfc3339()),
    })
}
