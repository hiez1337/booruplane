use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SiteId {
    Rule34,
    Gelbooru,
    Danbooru,
}

impl SiteId {
    pub const ALL: [SiteId; 3] = [SiteId::Rule34, SiteId::Gelbooru, SiteId::Danbooru];

    pub fn as_str(self) -> &'static str {
        match self {
            SiteId::Rule34 => "rule34",
            SiteId::Gelbooru => "gelbooru",
            SiteId::Danbooru => "danbooru",
        }
    }

    pub fn from_slug(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "rule34" | "rule34.xxx" => Some(SiteId::Rule34),
            "gelbooru" | "gelbooru.com" => Some(SiteId::Gelbooru),
            "danbooru" | "danbooru.donmai.us" => Some(SiteId::Danbooru),
            _ => None,
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            SiteId::Rule34 => "Rule34.xxx",
            SiteId::Gelbooru => "Gelbooru",
            SiteId::Danbooru => "Danbooru",
        }
    }

    pub fn base_url(self) -> &'static str {
        match self {
            SiteId::Rule34 => "https://rule34.xxx",
            SiteId::Gelbooru => "https://gelbooru.com",
            SiteId::Danbooru => "https://danbooru.donmai.us",
        }
    }

    pub fn is_active(self) -> bool {
        matches!(self, SiteId::Rule34)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiteInfo {
    pub id: SiteId,
    pub name: String,
    pub base_url: String,
    pub active: bool,
    pub requires_api_key: bool,
    pub supports_favorites: bool,
    pub supports_autocomplete: bool,
    pub supports_comments: bool,
    pub status_note: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Rating {
    General,
    Safe,
    Sensitive,
    Questionable,
    Explicit,
    Unknown,
}

impl Rating {
    pub fn from_raw(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "g" | "general" => Rating::General,
            "s" | "safe" => Rating::Safe,
            "sensitive" => Rating::Sensitive,
            "q" | "questionable" => Rating::Questionable,
            "e" | "explicit" => Rating::Explicit,
            _ => Rating::Unknown,
        }
    }

    pub fn as_rule34_query_tag(self) -> Option<&'static str> {
        match self {
            Rating::General | Rating::Safe => Some("rating:safe"),
            Rating::Sensitive | Rating::Questionable => Some("rating:questionable"),
            Rating::Explicit => Some("rating:explicit"),
            Rating::Unknown => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Rating::General => "general",
            Rating::Safe => "safe",
            Rating::Sensitive => "sensitive",
            Rating::Questionable => "questionable",
            Rating::Explicit => "explicit",
            Rating::Unknown => "unknown",
        }
    }

    pub fn bit(self) -> u8 {
        match self {
            Rating::General => 1 << 0,
            Rating::Safe => 1 << 1,
            Rating::Sensitive => 1 << 2,
            Rating::Questionable => 1 << 3,
            Rating::Explicit => 1 << 4,
            Rating::Unknown => 1 << 5,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TagCategory {
    General,
    Artist,
    Copyright,
    Character,
    Meta,
    Unknown,
}

impl TagCategory {
    pub fn from_raw(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "artist" | "1" => TagCategory::Artist,
            "copyright" | "3" => TagCategory::Copyright,
            "character" | "4" => TagCategory::Character,
            "meta" | "metadata" | "5" => TagCategory::Meta,
            "general" | "0" => TagCategory::General,
            _ => TagCategory::Unknown,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MediaKind {
    Image,
    Gif,
    Video,
}

impl MediaKind {
    pub fn from_ext(ext: &str) -> Self {
        match ext.trim().trim_start_matches('.').to_ascii_lowercase().as_str() {
            "mp4" | "webm" | "mov" | "m4v" => MediaKind::Video,
            "gif" => MediaKind::Gif,
            _ => MediaKind::Image,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SortOrder {
    Newest,
    Score,
    Updated,
    Random,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PostTag {
    pub name: String,
    pub category: TagCategory,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Post {
    pub uid: String,
    pub site: SiteId,
    pub id: u64,
    pub md5: String,
    pub width: u32,
    pub height: u32,
    pub score: i64,
    pub rating: Rating,
    pub preview_url: String,
    pub sample_url: String,
    pub file_url: String,
    pub media_kind: MediaKind,
    pub file_ext: String,
    pub tags: Vec<PostTag>,
    pub source: Option<String>,
    pub owner: Option<String>,
    pub created_at: Option<String>,
    pub parent_id: Option<u64>,
    pub has_children: bool,
    pub has_notes: bool,
    pub has_comments: bool,
    pub page_url: String,
}

impl Post {
    pub fn artist_tag(&self) -> Option<&str> {
        self.tags
            .iter()
            .find(|t| t.category == TagCategory::Artist)
            .map(|t| t.name.as_str())
    }

    pub fn has_tag(&self, tag: &str) -> bool {
        let needle = tag.trim().to_ascii_lowercase();
        if needle.is_empty() {
            return false;
        }
        self.tags
            .iter()
            .any(|t| t.name.eq_ignore_ascii_case(&needle))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchQuery {
    pub site: SiteId,
    #[serde(default)]
    pub tags: String,
    #[serde(default)]
    pub page: u32,
    #[serde(default = "default_page_limit")]
    pub limit: u32,
    pub rating: Option<Rating>,
    #[serde(default = "default_sort")]
    pub sort: SortOrder,
    #[serde(default)]
    pub exclude_ai: bool,
    #[serde(default = "default_true")]
    pub anti_promo: bool,
    #[serde(default)]
    pub promo_tags: Vec<String>,
    #[serde(default)]
    pub blacklist: Vec<String>,
}

fn default_page_limit() -> u32 {
    42
}

fn default_sort() -> SortOrder {
    SortOrder::Newest
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResult {
    pub site: SiteId,
    pub posts: Vec<Post>,
    pub page: u32,
    pub has_more: bool,
    pub filtered_count: usize,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TagSuggestion {
    pub value: String,
    pub label: String,
    pub count: Option<u64>,
    pub category: TagCategory,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PostComment {
    pub id: u64,
    pub post_id: u64,
    pub creator: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SiteCredentials {
    pub api_key: Option<String>,
    pub user_id: Option<String>,
    pub cookies: Option<String>,
}

impl SiteCredentials {
    pub fn has_api_pair(&self) -> bool {
        self.api_key
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
            && self
                .user_id
                .as_deref()
                .is_some_and(|s| !s.trim().is_empty())
    }

    pub fn has_cookies(&self) -> bool {
        self.cookies
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
    }

    pub fn is_empty(&self) -> bool {
        !self.has_api_pair()
            && self.api_key.as_deref().is_none_or(|s| s.trim().is_empty())
            && self.user_id.as_deref().is_none_or(|s| s.trim().is_empty())
            && !self.has_cookies()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthStatus {
    pub site: SiteId,
    pub has_api_key: bool,
    pub user_id: Option<String>,
    pub masked_api_key: Option<String>,
    pub has_cookies: bool,
    pub cookie_names: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FavoriteActionStatus {
    Added,
    AlreadyExists,
    NotLoggedIn,
    Removed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FavoriteResult {
    pub status: FavoriteActionStatus,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Collection {
    pub id: i64,
    pub name: String,
    pub description: String,
    pub created_at: String,
    pub item_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedSearch {
    pub id: i64,
    pub site: SiteId,
    pub name: String,
    pub tags: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHistoryItem {
    pub id: i64,
    pub site: SiteId,
    pub tags: String,
    pub searched_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PreferredCdnLocation {
    #[default]
    Default,
    CentralUsa,
    EastUsa,
    WestUsa,
    Eu,
    ApiCdn,
}

impl PreferredCdnLocation {
    /// Parses Rule34.xxx `domain_override_location` cookie (including URL-encoded `%20`/`+`)
    /// or radio element suffix / UI label into `PreferredCdnLocation`.
    pub fn from_rule34_label(raw: &str) -> Option<Self> {
        let decoded = raw
            .trim()
            .replace("%20", " ")
            .replace("%2d", "-")
            .replace("%2D", "-")
            .replace('+', " ")
            .to_ascii_lowercase();
        match decoded.trim() {
            "" | "default" => Some(Self::Default),
            "central usa" | "central_usa" | "central-usa" | "centralusa" => Some(Self::CentralUsa),
            "east usa" | "east_usa" | "east-usa" | "eastusa" => Some(Self::EastUsa),
            "west usa" | "west_usa" | "west-usa" | "westusa" => Some(Self::WestUsa),
            "eu" => Some(Self::Eu),
            "api-cdn" | "api_cdn" | "apicdn" | "api cdn" => Some(Self::ApiCdn),
            _ => None,
        }
    }

    pub fn as_rule34_cookie_label(self) -> Option<&'static str> {
        match self {
            Self::Default => None,
            Self::CentralUsa => Some("Central USA"),
            Self::EastUsa => Some("East USA"),
            Self::WestUsa => Some("West USA"),
            Self::Eu => Some("EU"),
            Self::ApiCdn => Some("API-CDN"),
        }
    }

    /// Exact verified Rule34.xxx CDN host overrides `(video_host, image_host, thumb_host)`
    /// matching live `index.php?page=account&s=options` radio handlers.
    pub fn rule34_hosts(self) -> Option<(&'static str, &'static str, &'static str)> {
        match self {
            Self::Default => None,
            Self::CentralUsa => Some(("uswebm.rule34.xxx", "wimg.rule34.xxx", "us.rule34.xxx")),
            Self::EastUsa => Some(("nymp4.rule34.xxx", "wimg.rule34.xxx", "us.rule34.xxx")),
            Self::WestUsa => Some(("ahrimp4.rule34.xxx", "wimg.rule34.xxx", "us.rule34.xxx")),
            Self::Eu => Some(("ws-cdn-video.rule34.xxx", "wimg.rule34.xxx", "wimg.rule34.xxx")),
            Self::ApiCdn => Some(("api-cdn-mp4.rule34.xxx", "api-cdn.rule34.xxx", "api-cdn.rule34.xxx")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccountSyncState {
    Synced,
    LocalOnly,
    NeedsAuth,
    CloudflareRequired,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountOptionsSnapshot {
    pub status: AccountSyncState,
    pub blacklist_tags: Vec<String>,
    pub preferred_cdn: Option<PreferredCdnLocation>,
    pub message: String,
    pub synced_at: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DownloadStatus {
    Queued,
    Downloading,
    Completed,
    Failed,
    Cancelled,
    Skipped,
}

impl DownloadStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Downloading => "downloading",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
            Self::Skipped => "skipped",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        match s.trim() {
            "queued" => Self::Queued,
            "downloading" => Self::Downloading,
            "completed" => Self::Completed,
            "failed" => Self::Failed,
            "cancelled" => Self::Cancelled,
            "skipped" => Self::Skipped,
            _ => Self::Failed,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadTask {
    pub id: String,
    pub site: SiteId,
    pub post_id: u64,
    pub md5: String,
    pub url: String,
    #[serde(default)]
    pub preview_url: Option<String>,
    pub filename: String,
    pub target_path: String,
    pub total_bytes: Option<u64>,
    pub downloaded_bytes: u64,
    pub status: DownloadStatus,
    pub error: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CacheStats {
    pub entry_count: u64,
    pub total_bytes: u64,
    pub max_bytes: u64,
    pub cache_dir: String,
}

pub fn default_promo_tags() -> Vec<String> {
    vec![
        "advertisement".to_string(),
        "ad".to_string(),
        "promo".to_string(),
        "sponsored".to_string(),
        "banner".to_string(),
        "comic_ad".to_string(),
    ]
}

pub fn default_ai_tags() -> Vec<String> {
    vec![
        "ai_generated".to_string(),
        "ai-generated".to_string(),
        "stable_diffusion".to_string(),
        "novelai".to_string(),
        "midjourney".to_string(),
        "nai_diffusion".to_string(),
    ]
}

pub fn default_download_dir() -> String {
    if let Some(override_dir) = crate::secrets::app_data_dir_override() {
        return override_dir.join("downloads").display().to_string();
    }
    if let Ok(profile) = std::env::var("USERPROFILE")
        && !profile.trim().is_empty()
    {
        return std::path::PathBuf::from(profile)
            .join("Downloads")
            .join("BooruPlane")
            .display()
            .to_string();
    }
    if let Ok(home) = std::env::var("HOME")
        && !home.trim().is_empty()
    {
        return std::path::PathBuf::from(home)
            .join("Downloads")
            .join("BooruPlane")
            .display()
            .to_string();
    }
    "BooruPlaneDownloads".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    pub language: String,
    pub theme: String,
    pub columns: u8,
    pub layout_mode: String,
    pub download_dir: String,
    pub filename_template: String,
    pub download_concurrency: u8,
    pub md5_dedup: bool,
    pub proxy_url: String,
    #[serde(default)]
    pub preferred_cdn: PreferredCdnLocation,
    pub cache_max_mb: u32,
    pub video_muted_default: bool,
    pub video_auto_skip_secs: u16,
    pub hover_video_preview: bool,
    pub anti_promo_enabled: bool,
    pub exclude_ai_default: bool,
    pub promo_tags: Vec<String>,
    pub blacklist_tags: Vec<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            language: "ru".to_string(),
            theme: "dark".to_string(),
            columns: 4,
            layout_mode: "masonry".to_string(),
            download_dir: default_download_dir(),
            filename_template: "{site}_{id}_{md5}.{ext}".to_string(),
            download_concurrency: 3,
            md5_dedup: true,
            proxy_url: String::new(),
            preferred_cdn: PreferredCdnLocation::Default,
            cache_max_mb: 1024,
            video_muted_default: true,
            video_auto_skip_secs: 0,
            hover_video_preview: true,
            anti_promo_enabled: true,
            exclude_ai_default: false,
            promo_tags: default_promo_tags(),
            blacklist_tags: Vec::new(),
        }
    }
}
