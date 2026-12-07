use crate::models::*;
use crate::Error;
use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> crate::Result<BooruMobile<R>> {
    Ok(BooruMobile(app.clone()))
}

/// Desktop no-op stub: Windows/Linux/macOS use `login_window.rs` (WebView2) instead.
pub struct BooruMobile<R: Runtime>(#[allow(dead_code)] AppHandle<R>);

impl<R: Runtime> BooruMobile<R> {
    pub async fn open_login_sheet(
        &self,
        _req: OpenLoginSheetRequest,
    ) -> crate::Result<LoginSheetResponse> {
        Err(Error::Message(
            "tauri-plugin-booru-mobile is only available on mobile targets".into(),
        ))
    }

    pub async fn read_rule34_cookies(&self) -> crate::Result<CookieReadResponse> {
        Err(Error::Message(
            "tauri-plugin-booru-mobile is only available on mobile targets".into(),
        ))
    }

    pub async fn clear_rule34_session(&self) -> crate::Result<()> {
        Ok(())
    }

    pub async fn run_session_worker(
        &self,
        _req: SessionWorkerRequest,
    ) -> crate::Result<SessionWorkerResponse> {
        Err(Error::Message(
            "tauri-plugin-booru-mobile is only available on mobile targets".into(),
        ))
    }

    pub async fn save_media_to_gallery(
        &self,
        _req: SaveGalleryRequest,
    ) -> crate::Result<SaveGalleryResponse> {
        Err(Error::Message(
            "save_media_to_gallery is only available on mobile targets".into(),
        ))
    }

    pub async fn share_file(&self, _req: ShareFileRequest) -> crate::Result<()> {
        Err(Error::Message(
            "share_file is only available on mobile targets".into(),
        ))
    }

    pub async fn set_immersive_mode(&self, _enabled: bool) -> crate::Result<()> {
        Ok(())
    }

    pub async fn set_volume_key_paging(&self, _enabled: bool) -> crate::Result<()> {
        Ok(())
    }

    pub async fn set_back_interceptor(&self, _enabled: bool) -> crate::Result<()> {
        Ok(())
    }

    pub async fn exit_app(&self) -> crate::Result<()> {
        Ok(())
    }
}
