use crate::models::*;
use serde::de::DeserializeOwned;
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_booru_mobile);

pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<BooruMobile<R>> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin("app.booruplane.plugin.mobile", "BooruMobilePlugin")?;
    #[cfg(target_os = "ios")]
    let handle = api.register_ios_plugin(init_plugin_booru_mobile)?;
    Ok(BooruMobile(handle))
}

/// Mobile bridge backed by native Android `WebView` (Kotlin) or iOS `WKWebView` (Swift).
pub struct BooruMobile<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> BooruMobile<R> {
    pub async fn open_login_sheet(
        &self,
        req: OpenLoginSheetRequest,
    ) -> crate::Result<LoginSheetResponse> {
        self.0
            .run_mobile_plugin_async("openLoginSheet", req)
            .await
            .map_err(Into::into)
    }

    pub async fn read_rule34_cookies(&self) -> crate::Result<CookieReadResponse> {
        self.0
            .run_mobile_plugin_async("readRule34Cookies", serde_json::json!({}))
            .await
            .map_err(Into::into)
    }

    pub async fn clear_rule34_session(&self) -> crate::Result<()> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin_async("clearRule34Session", serde_json::json!({}))
            .await?;
        Ok(())
    }

    pub async fn run_session_worker(
        &self,
        req: SessionWorkerRequest,
    ) -> crate::Result<SessionWorkerResponse> {
        self.0
            .run_mobile_plugin_async("runSessionWorker", req)
            .await
            .map_err(Into::into)
    }

    pub async fn save_media_to_gallery(
        &self,
        req: SaveGalleryRequest,
    ) -> crate::Result<SaveGalleryResponse> {
        self.0
            .run_mobile_plugin_async("saveMediaToGallery", req)
            .await
            .map_err(Into::into)
    }

    pub async fn share_file(&self, req: ShareFileRequest) -> crate::Result<()> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin_async("shareFile", req)
            .await?;
        Ok(())
    }

    pub async fn set_immersive_mode(&self, enabled: bool) -> crate::Result<()> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin_async("setImmersiveMode", ToggleFlagRequest { enabled })
            .await?;
        Ok(())
    }

    pub async fn set_volume_key_paging(&self, enabled: bool) -> crate::Result<()> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin_async("setVolumeKeyPaging", ToggleFlagRequest { enabled })
            .await?;
        Ok(())
    }

    pub async fn set_back_interceptor(&self, enabled: bool) -> crate::Result<()> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin_async("setBackInterceptor", ToggleFlagRequest { enabled })
            .await?;
        Ok(())
    }

    pub async fn exit_app(&self) -> crate::Result<()> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin_async("exitApp", serde_json::json!({}))
            .await?;
        Ok(())
    }
}
