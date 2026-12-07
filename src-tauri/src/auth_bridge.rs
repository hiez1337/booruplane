#[cfg(desktop)]
pub use crate::login_window::{
    add_rule34_favorite_via_webview, clear_rule34_webview_session, close_all_helper_windows,
    fetch_rule34_account_options_via_webview, fetch_rule34_favorites_via_webview,
    open_rule34_login_window, remove_rule34_favorite_via_webview,
    save_rule34_account_options_via_webview, sync_cookies_from_login_window,
};

#[cfg(mobile)]
pub use crate::mobile_auth::{
    add_rule34_favorite_via_webview, clear_rule34_webview_session, close_all_helper_windows,
    fetch_rule34_account_options_via_webview, fetch_rule34_favorites_via_webview,
    open_rule34_login_window, remove_rule34_favorite_via_webview,
    save_rule34_account_options_via_webview, sync_cookies_from_login_window,
};
