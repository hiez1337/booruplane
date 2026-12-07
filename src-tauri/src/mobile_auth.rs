use crate::AppState;
use booru_core::adapters::parse_rule34_blacklist_text;
use booru_core::adapters::rule34::{ParsedFavoriteThumb, Rule34Adapter};
use booru_core::models::{
    AccountOptionsSnapshot, AccountSyncState, AuthStatus, FavoriteActionStatus, FavoriteResult,
    PreferredCdnLocation, SiteId,
};
use booru_core::secrets::{
    has_rule34_auth_cookies, infer_rule34_user_id_from_cookies, parse_rule34_credential_string,
};
use booru_core::security::{
    mobile_login_init_script, normalize_webview_proxy_url, RULE34_SESSION_WORKER_INIT_SCRIPT,
};
use booru_core::util::now_rfc3339;
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_booru_mobile::{BooruMobileExt, OpenLoginSheetRequest, SessionWorkerRequest};
use tokio::sync::Mutex as AsyncMutex;

static WORKER_OP_LOCK: OnceLock<AsyncMutex<()>> = OnceLock::new();
static PENDING_WEBVIEW_RESET: OnceLock<AtomicBool> = OnceLock::new();

fn worker_op_lock() -> &'static AsyncMutex<()> {
    WORKER_OP_LOCK.get_or_init(|| AsyncMutex::new(()))
}

fn pending_webview_reset() -> &'static AtomicBool {
    PENDING_WEBVIEW_RESET.get_or_init(|| AtomicBool::new(false))
}

pub fn close_all_helper_windows(_app: &AppHandle) {}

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

async fn configured_proxy_string(app: &AppHandle) -> Option<String> {
    let state = app.state::<AppState>();
    let raw = state.settings.read().await.proxy_url.clone();
    normalize_webview_proxy_url(&raw).map(|u| u.to_string())
}

async fn persist_captured_auth(
    app: &AppHandle,
    api_key: Option<String>,
    user_id: Option<String>,
    cookies: Option<String>,
    only_if_authenticated_cookies: bool,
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

    if effective_api_key.is_some() || final_uid.is_some() || cookies.is_some() {
        store
            .upsert(SiteId::Rule34, effective_api_key, final_uid, cookies)
            .map_err(|e| e.to_string())?;
    }
    let status = store.status(SiteId::Rule34);
    let _ = app.emit("booru:auth-updated", &status);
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
    Ok(status)
}

pub async fn clear_rule34_webview_session(app: &AppHandle) {
    pending_webview_reset().store(true, Ordering::SeqCst);
    let _ = app.booru_mobile().clear_rule34_session().await;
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
        "https://rule34.xxx/index.php?page=account&s=login&code=00".to_string()
    };

    let reset_session = pending_webview_reset().swap(false, Ordering::SeqCst);
    tauri::async_runtime::spawn(async move {
        let proxy_url = configured_proxy_string(&app).await;
        let req = OpenLoginSheetRequest {
            url: target,
            init_script: mobile_login_init_script(),
            proxy_url,
            reset_session,
        };
        if let Ok(res) = app.booru_mobile().open_login_sheet(req).await {
            if res.logged_out {
                let _ = clear_web_session_credentials(&app).await;
            } else {
                let (api_key, user_id) = res
                    .extracted_raw
                    .as_deref()
                    .map(parse_rule34_credential_string)
                    .unwrap_or((None, None));
                let _ = persist_captured_auth(
                    &app,
                    api_key,
                    user_id,
                    res.cookies,
                    res.extracted_raw.is_none(),
                )
                .await;
            }
        }
        let _ = app.emit("booru:login-window-closed", ());
    });

    Ok(())
}

pub async fn sync_cookies_from_login_window(app: &AppHandle) -> Result<AuthStatus, String> {
    let res = app
        .booru_mobile()
        .read_rule34_cookies()
        .await
        .map_err(|e| e.to_string())?;
    if !res.cookies.as_deref().is_some_and(has_rule34_auth_cookies) {
        return Err("Сначала войдите в аккаунт Rule34.xxx в окне входа".to_string());
    }
    if let Some(status) = persist_captured_auth(app, None, None, res.cookies, true).await? {
        return Ok(status);
    }
    let state = app.state::<AppState>();
    let store = state.secrets.read().await;
    Ok(store.status(SiteId::Rule34))
}

async fn run_worker_step(
    app: &AppHandle,
    url: &str,
    eval_script: Option<String>,
    eval_only: bool,
) -> Result<(WorkerRpcPayload, Option<String>), String> {
    let proxy_url = configured_proxy_string(app).await;
    let res = app
        .booru_mobile()
        .run_session_worker(SessionWorkerRequest {
            url: url.to_string(),
            init_script: RULE34_SESSION_WORKER_INIT_SCRIPT.to_string(),
            eval_script,
            eval_only,
            proxy_url,
            timeout_ms: 16_000,
        })
        .await
        .map_err(|e| e.to_string())?;
    let payload: WorkerRpcPayload = serde_json::from_str(&res.raw_json)
        .map_err(|e| format!("Некорректный ответ мобильной WebView-сессии: {e}"))?;
    Ok((payload, res.cookies))
}

pub async fn fetch_rule34_favorites_via_webview(
    app: &AppHandle,
    user_id: &str,
    page: u32,
) -> Result<(Vec<ParsedFavoriteThumb>, bool), String> {
    let _guard = worker_op_lock().lock().await;
    let uid = user_id.trim();
    if uid.is_empty() || !uid.chars().all(|c| c.is_ascii_digit()) {
        return Err("Введите числовой User ID для загрузки избранного Rule34.xxx".to_string());
    }
    let offset = page.saturating_mul(50);
    let url = format!("https://rule34.xxx/index.php?page=favorites&s=view&id={uid}&pid={offset}");
    let (payload, _) = run_worker_step(app, &url, None, false).await?;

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
    let _guard = worker_op_lock().lock().await;
    let url = format!("https://rule34.xxx/public/addfav.php?id={post_id}");
    let (payload, _) = run_worker_step(app, &url, None, false).await?;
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
    let _guard = worker_op_lock().lock().await;
    let url = format!(
        "https://rule34.xxx/index.php?page=favorites&s=delete&id={post_id}&return_pid=0"
    );
    let (payload, _) = run_worker_step(app, &url, None, false).await?;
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

pub async fn fetch_rule34_account_options_via_webview(
    app: &AppHandle,
) -> Result<AccountOptionsSnapshot, String> {
    let _guard = worker_op_lock().lock().await;
    let url = "https://rule34.xxx/index.php?page=account&s=options";
    let (payload, _) = run_worker_step(app, url, None, false).await?;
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

pub async fn save_rule34_account_options_via_webview(
    app: &AppHandle,
    blacklist_text: Option<&str>,
    preferred_cdn: Option<PreferredCdnLocation>,
) -> Result<AccountOptionsSnapshot, String> {
    let _guard = worker_op_lock().lock().await;
    let url = "https://rule34.xxx/index.php?page=account&s=options";
    let (load_payload, _) = run_worker_step(app, url, None, false).await?;
    if load_payload.cf_blocked || load_payload.status == 403 {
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

    let cdn_cookies_json =
        preferred_cdn.map(|cdn| match (cdn.rule34_hosts(), cdn.as_rule34_cookie_label()) {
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

    let (save_payload, fresh_cookies) = run_worker_step(app, url, Some(script), true).await?;
    if save_payload.cf_blocked || save_payload.status == 403 {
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

    if let Some(cookies) = fresh_cookies
        && has_rule34_auth_cookies(&cookies)
    {
        let state = app.state::<AppState>();
        let mut store = state.secrets.write().await;
        let _ = store.upsert(SiteId::Rule34, None, None, Some(cookies));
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
