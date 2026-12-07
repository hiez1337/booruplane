export type SiteId = "rule34" | "gelbooru" | "danbooru";

export type Rating =
  | "general"
  | "safe"
  | "sensitive"
  | "questionable"
  | "explicit"
  | "unknown";

export type TagCategory =
  | "general"
  | "artist"
  | "copyright"
  | "character"
  | "meta"
  | "unknown";

export type MediaKind = "image" | "gif" | "video";

export type SortOrder = "newest" | "score" | "updated" | "random";

export type DownloadStatus =
  | "queued"
  | "downloading"
  | "completed"
  | "failed"
  | "cancelled"
  | "skipped";

export type FavoriteActionStatus =
  | "added"
  | "already_exists"
  | "not_logged_in"
  | "removed"
  | "failed";

export type PreferredCdnLocation =
  | "default"
  | "central_usa"
  | "east_usa"
  | "west_usa"
  | "eu"
  | "api_cdn";

export type AccountSyncState =
  | "synced"
  | "local_only"
  | "needs_auth"
  | "cloudflare_required"
  | "failed";

export interface AccountOptionsSnapshot {
  status: AccountSyncState;
  blacklist_tags: string[];
  preferred_cdn: PreferredCdnLocation | null;
  message: string;
  synced_at: string | null;
}

export type NavSection =
  | "feed"
  | "site_favorites"
  | "collections"
  | "blacklist"
  | "downloads"
  | "history"
  | "saved_searches"
  | "settings";

export type LayoutMode = "masonry" | "grid";
export type ThemeMode = "dark" | "light" | "system";
export type LanguageCode = "ru" | "en";

export interface RuntimeInfo {
  platform: string;
  is_mobile: boolean;
  media_proxy_base: string | null;
  media_proxy_token: string | null;
}

export interface SiteInfo {
  id: SiteId;
  name: string;
  base_url: string;
  active: boolean;
  requires_api_key: boolean;
  supports_favorites: boolean;
  supports_autocomplete: boolean;
  supports_comments: boolean;
  status_note: string;
}

export interface PostTag {
  name: string;
  category: TagCategory;
}

export interface Post {
  uid: string;
  site: SiteId;
  id: number;
  md5: string;
  width: number;
  height: number;
  score: number;
  rating: Rating;
  preview_url: string;
  sample_url: string;
  file_url: string;
  media_kind: MediaKind;
  file_ext: string;
  tags: PostTag[];
  source: string | null;
  owner: string | null;
  created_at: string | null;
  parent_id: number | null;
  has_children: boolean;
  has_notes: boolean;
  has_comments: boolean;
  page_url: string;
}

export interface SearchQuery {
  site: SiteId;
  tags: string;
  page: number;
  limit: number;
  rating: Rating | null;
  sort: SortOrder;
  exclude_ai: boolean;
  anti_promo: boolean;
  promo_tags: string[];
  blacklist: string[];
}

export interface SearchResult {
  site: SiteId;
  posts: Post[];
  page: number;
  has_more: boolean;
  filtered_count: number;
  warning: string | null;
}

export interface TagSuggestion {
  value: string;
  label: string;
  count: number | null;
  category: TagCategory;
}

export interface PostComment {
  id: number;
  post_id: number;
  creator: string;
  body: string;
  created_at: string;
}

export interface AuthStatus {
  site: SiteId;
  has_api_key: boolean;
  user_id: string | null;
  masked_api_key: string | null;
  has_cookies: boolean;
  cookie_names: string[];
}

export interface FavoriteResult {
  status: FavoriteActionStatus;
  message: string;
}

export interface Collection {
  id: number;
  name: string;
  description: string;
  created_at: string;
  item_count: number;
}

export interface SavedSearch {
  id: number;
  site: SiteId;
  name: string;
  tags: string;
  created_at: string;
}

export interface SearchHistoryItem {
  id: number;
  site: SiteId;
  tags: string;
  searched_at: string;
}

export interface DownloadTask {
  id: string;
  site: SiteId;
  post_id: number;
  md5: string;
  url: string;
  preview_url?: string | null;
  filename: string;
  target_path: string;
  total_bytes: number | null;
  downloaded_bytes: number;
  status: DownloadStatus;
  error: string | null;
  created_at: string;
}

export interface CacheStats {
  entry_count: number;
  total_bytes: number;
  max_bytes: number;
  cache_dir: string;
}

export interface AppSettings {
  language: LanguageCode;
  theme: ThemeMode;
  columns: number;
  layout_mode: LayoutMode;
  download_dir: string;
  filename_template: string;
  download_concurrency: number;
  md5_dedup: boolean;
  proxy_url: string;
  preferred_cdn: PreferredCdnLocation;
  cache_max_mb: number;
  video_muted_default: boolean;
  video_auto_skip_secs: number;
  hover_video_preview: boolean;
  anti_promo_enabled: boolean;
  exclude_ai_default: boolean;
  promo_tags: string[];
  blacklist_tags: string[];
}

export type ReaderViewMode = "paged" | "web";
export type ReaderDirection = "ltr" | "rtl";
export type ReaderFitMode = "contain" | "width" | "height" | "original";
export type ReaderBgMode = "amoled" | "theme" | "gray";
export type ReaderWebGap = "none" | "compact";

export type ReaderPreloadCount = 0 | 3 | 5 | 10;

export interface ReaderPrefs {
  mode: ReaderViewMode;
  direction: ReaderDirection;
  fit: ReaderFitMode;
  webGap: ReaderWebGap;
  webWidthPctDesktop: number;
  webWidthPctMobile: number;
  preloadAhead: ReaderPreloadCount;
  defaultOriginal: boolean;
  bg: ReaderBgMode;
  tapZones: boolean;
  volumeKeys: boolean;
  volumeKeysReverse: boolean;
  hideSystemBars: boolean;
  autoHideChromeOnTurn: boolean;
  mobileFeedAutoHideBars: boolean;
}
