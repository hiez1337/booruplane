use crate::adapters::BooruAdapter;
use crate::models::{
    FavoriteActionStatus, FavoriteResult, Post, PostComment, SearchQuery, SearchResult,
    SiteCredentials, SiteId, SiteInfo, TagSuggestion,
};
use anyhow::{bail, Result};

pub struct PlannedAdapter {
    site: SiteId,
}

impl PlannedAdapter {
    pub fn new(site: SiteId) -> Self {
        Self { site }
    }
}

impl BooruAdapter for PlannedAdapter {
    fn site_id(&self) -> SiteId {
        self.site
    }

    fn info(&self) -> SiteInfo {
        SiteInfo {
            id: self.site,
            name: self.site.display_name().to_string(),
            base_url: self.site.base_url().to_string(),
            active: false,
            requires_api_key: true,
            supports_favorites: false,
            supports_autocomplete: false,
            supports_comments: false,
            status_note: "Запланировано (v0.2)".to_string(),
        }
    }

    async fn search_posts(
        &self,
        _client: &reqwest::Client,
        _creds: Option<&SiteCredentials>,
        _query: &SearchQuery,
    ) -> Result<SearchResult> {
        bail!(
            "{} запланирован на следующее обновление (v0.2).",
            self.site.display_name()
        )
    }

    async fn get_post(
        &self,
        _client: &reqwest::Client,
        _creds: Option<&SiteCredentials>,
        _post_id: u64,
    ) -> Result<Option<Post>> {
        bail!("{} запланирован (v0.2)", self.site.display_name())
    }

    async fn autocomplete(
        &self,
        _client: &reqwest::Client,
        _prefix: &str,
    ) -> Result<Vec<TagSuggestion>> {
        Ok(Vec::new())
    }

    async fn get_comments(
        &self,
        _client: &reqwest::Client,
        _creds: Option<&SiteCredentials>,
        _post_id: u64,
    ) -> Result<Vec<PostComment>> {
        Ok(Vec::new())
    }

    async fn get_favorites(
        &self,
        _client: &reqwest::Client,
        _creds: Option<&SiteCredentials>,
        _user_id: &str,
        _page: u32,
    ) -> Result<SearchResult> {
        bail!("{} запланирован (v0.2)", self.site.display_name())
    }

    async fn add_favorite(
        &self,
        _client: &reqwest::Client,
        _creds: Option<&SiteCredentials>,
        _post_id: u64,
    ) -> Result<FavoriteResult> {
        Ok(FavoriteResult {
            status: FavoriteActionStatus::Failed,
            message: format!("{} запланирован (v0.2)", self.site.display_name()),
        })
    }

    async fn remove_favorite(
        &self,
        _client: &reqwest::Client,
        _creds: Option<&SiteCredentials>,
        _post_id: u64,
    ) -> Result<FavoriteResult> {
        Ok(FavoriteResult {
            status: FavoriteActionStatus::Failed,
            message: format!("{} запланирован (v0.2)", self.site.display_name()),
        })
    }
}
