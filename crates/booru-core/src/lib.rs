pub mod adapters;
pub mod cache;
pub mod db;
pub mod download;
pub mod models;
pub mod secrets;
pub mod security;
pub mod util;

use crate::adapters::{planned::PlannedAdapter, rule34::Rule34Adapter, SiteAdapter};
use crate::models::{SiteId, SiteInfo};
use anyhow::{Context, Result};
use std::time::Duration;

pub const APP_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

pub fn build_http_client(proxy_url: Option<&str>) -> Result<reqwest::Client> {
    let mut builder = reqwest::Client::builder()
        .user_agent(APP_USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(45))
        .pool_max_idle_per_host(12);

    if let Some(raw_proxy) = proxy_url.map(str::trim).filter(|s| !s.is_empty()) {
        let proxy = reqwest::Proxy::all(raw_proxy)
            .with_context(|| format!("invalid proxy URL: {raw_proxy}"))?;
        builder = builder.proxy(proxy);
    }

    builder.build().context("failed building reqwest client")
}

pub fn build_streaming_client(proxy_url: Option<&str>) -> Result<reqwest::Client> {
    // Enforce CDN allowlist on EVERY HTTP redirect hop to prevent SSRF via open redirects.
    let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("too many media redirects");
        }
        match security::validate_media_url(attempt.url().as_str()) {
            Ok(_) => attempt.follow(),
            Err(e) => attempt.error(format!("blocked media redirect: {e}")),
        }
    });

    let mut builder = reqwest::Client::builder()
        .user_agent(APP_USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(20))
        .pool_max_idle_per_host(12)
        .redirect(redirect_policy);

    if let Some(raw_proxy) = proxy_url.map(str::trim).filter(|s| !s.is_empty()) {
        let proxy = reqwest::Proxy::all(raw_proxy)
            .with_context(|| format!("invalid proxy URL: {raw_proxy}"))?;
        builder = builder.proxy(proxy);
    }

    builder
        .build()
        .context("failed building streaming reqwest client")
}

pub fn adapter_for(site: SiteId) -> SiteAdapter {
    match site {
        SiteId::Rule34 => SiteAdapter::Rule34(Rule34Adapter::new()),
        SiteId::Gelbooru => SiteAdapter::Planned(PlannedAdapter::new(SiteId::Gelbooru)),
        SiteId::Danbooru => SiteAdapter::Planned(PlannedAdapter::new(SiteId::Danbooru)),
    }
}

pub fn list_sites() -> Vec<SiteInfo> {
    SiteId::ALL
        .into_iter()
        .map(|s| adapter_for(s).info())
        .collect()
}
