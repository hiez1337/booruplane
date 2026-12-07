use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

pub use error::{Error, Result};
pub use models::*;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

mod error;
mod models;

#[cfg(desktop)]
use desktop::BooruMobile;
#[cfg(mobile)]
use mobile::BooruMobile;

pub trait BooruMobileExt<R: Runtime> {
    fn booru_mobile(&self) -> &BooruMobile<R>;
}

impl<R: Runtime, T: Manager<R>> BooruMobileExt<R> for T {
    fn booru_mobile(&self) -> &BooruMobile<R> {
        self.state::<BooruMobile<R>>().inner()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("booru-mobile")
        .setup(|app, api| {
            #[cfg(mobile)]
            let booru_mobile = mobile::init(app, api)?;
            #[cfg(desktop)]
            let booru_mobile = desktop::init(app, api)?;
            app.manage(booru_mobile);
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_mobile_plugin_requests_in_camel_case() {
        let req = OpenLoginSheetRequest {
            url: "https://rule34.xxx/index.php?page=account&s=login&code=00".to_string(),
            init_script: "window.__BP_MOBILE__ = true;".to_string(),
            proxy_url: Some("http://127.0.0.1:8080".to_string()),
            reset_session: true,
        };
        let v = serde_json::to_value(&req).unwrap();
        assert_eq!(v["initScript"], "window.__BP_MOBILE__ = true;");
        assert_eq!(v["proxyUrl"], "http://127.0.0.1:8080");
        assert_eq!(v["resetSession"], true);

        let worker_req = SessionWorkerRequest {
            url: "https://rule34.xxx/index.php?page=favorites&s=view&id=1".to_string(),
            init_script: "/* init */".to_string(),
            eval_script: Some("window.__bpSaveAccountOptions({})".to_string()),
            eval_only: true,
            proxy_url: None,
            timeout_ms: 16000,
        };
        let wv = serde_json::to_value(&worker_req).unwrap();
        assert_eq!(wv["timeoutMs"], 16000);
        assert_eq!(wv["evalScript"], "window.__bpSaveAccountOptions({})");
        assert!(wv.get("proxyUrl").is_none());
    }

    #[test]
    fn deserializes_mobile_plugin_responses_with_defaults() {
        let login: LoginSheetResponse =
            serde_json::from_str(r#"{"extractedRaw":"&api_key=abc&user_id=42","cookies":"__Host-session=ok"}"#)
                .unwrap();
        assert_eq!(login.extracted_raw.as_deref(), Some("&api_key=abc&user_id=42"));
        assert_eq!(login.cookies.as_deref(), Some("__Host-session=ok"));
        assert!(!login.logged_out);

        let empty_login: LoginSheetResponse = serde_json::from_str("{}").unwrap();
        assert_eq!(empty_login, LoginSheetResponse::default());
    }
}
