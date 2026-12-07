import { invoke } from "@tauri-apps/api/core";
import { isMobilePlatform } from "./lib/platform";
import { isTauriEnv, parseSafeHttpsUrl } from "./lib/url";
import type {
  AccountOptionsSnapshot,
  AppSettings,
  AuthStatus,
  CacheStats,
  Collection,
  DownloadTask,
  FavoriteResult,
  Post,
  PostComment,
  PreferredCdnLocation,
  RuntimeInfo,
  SavedSearch,
  SearchHistoryItem,
  SearchQuery,
  SearchResult,
  SiteId,
  SiteInfo,
  TagSuggestion,
} from "./types";

const DEFAULT_SETTINGS: AppSettings = {
  language: "ru",
  theme: "dark",
  columns: 4,
  layout_mode: "masonry",
  download_dir: "Downloads/BooruPlane",
  filename_template: "{site}_{id}_{md5}.{ext}",
  download_concurrency: 3,
  md5_dedup: true,
  proxy_url: "",
  preferred_cdn: "default",
  cache_max_mb: 1024,
  video_muted_default: true,
  video_auto_skip_secs: 0,
  hover_video_preview: true,
  anti_promo_enabled: true,
  exclude_ai_default: false,
  promo_tags: ["advertisement", "ad", "promo", "sponsored", "banner", "comic_ad"],
  blacklist_tags: [],
};

const FALLBACK_SITES: SiteInfo[] = [
  {
    id: "rule34",
    name: "Rule34.xxx",
    base_url: "https://rule34.xxx",
    active: true,
    requires_api_key: true,
    supports_favorites: true,
    supports_autocomplete: true,
    supports_comments: true,
    status_note: "Активен",
  },
  {
    id: "gelbooru",
    name: "Gelbooru",
    base_url: "https://gelbooru.com",
    active: false,
    requires_api_key: true,
    supports_favorites: false,
    supports_autocomplete: false,
    supports_comments: false,
    status_note: "Запланировано (v0.2)",
  },
  {
    id: "danbooru",
    name: "Danbooru",
    base_url: "https://danbooru.donmai.us",
    active: false,
    requires_api_key: true,
    supports_favorites: false,
    supports_autocomplete: false,
    supports_comments: false,
    status_note: "Запланировано (v0.2)",
  },
];

export const api = {
  getRuntimeInfo: async (): Promise<RuntimeInfo> => {
    if (!isTauriEnv()) {
      const mobile = isMobilePlatform();
      return {
        platform: mobile ? "mobile-web" : "windows",
        is_mobile: mobile,
        media_proxy_base: null,
        media_proxy_token: null,
      };
    }
    return invoke<RuntimeInfo>("get_runtime_info");
  },

  getSites: async (): Promise<SiteInfo[]> => {
    if (!isTauriEnv()) return FALLBACK_SITES;
    return invoke<SiteInfo[]>("get_sites");
  },

  searchPosts: async (query: SearchQuery): Promise<SearchResult> => {
    if (!isTauriEnv()) {
      throw new Error(
        "AUTH_REQUIRED: Запустите приложение через Tauri (pnpm dev) или введите API-ключ Rule34.xxx."
      );
    }
    return invoke<SearchResult>("search_posts", { query });
  },

  getPostDetail: async (site: SiteId, postId: number): Promise<Post | null> => {
    if (!isTauriEnv()) return null;
    return invoke<Post | null>("get_post_detail", { site, postId });
  },

  autocompleteTags: async (site: SiteId, prefix: string): Promise<TagSuggestion[]> => {
    if (!isTauriEnv()) return [];
    return invoke<TagSuggestion[]>("autocomplete_tags", { site, prefix });
  },

  getPostComments: async (site: SiteId, postId: number): Promise<PostComment[]> => {
    if (!isTauriEnv()) return [];
    return invoke<PostComment[]>("get_post_comments", { site, postId });
  },

  getAuthStatus: async (site: SiteId): Promise<AuthStatus> => {
    if (!isTauriEnv()) {
      return {
        site,
        has_api_key: false,
        user_id: null,
        masked_api_key: null,
        has_cookies: false,
        cookie_names: [],
      };
    }
    return invoke<AuthStatus>("get_auth_status", { site });
  },

  getSecretsFilePath: async (): Promise<string> => {
    if (!isTauriEnv()) return "%APPDATA%\\booruplane\\secrets.json";
    return invoke<string>("get_secrets_file_path");
  },

  saveManualCredentials: async (params: {
    site: SiteId;
    credentialString?: string;
    apiKey?: string;
    userId?: string;
    cookies?: string;
  }): Promise<AuthStatus> => {
    if (!isTauriEnv()) {
      return {
        site: params.site,
        has_api_key: Boolean(params.apiKey || params.credentialString),
        user_id: params.userId ?? null,
        masked_api_key: "demo••••key",
        has_cookies: Boolean(params.cookies),
        cookie_names: params.cookies ? ["session"] : [],
      };
    }
    return invoke<AuthStatus>("save_manual_credentials", {
      site: params.site,
      credentialString: params.credentialString ?? null,
      apiKey: params.apiKey ?? null,
      userId: params.userId ?? null,
      cookies: params.cookies ?? null,
    });
  },

  clearCredentials: async (site: SiteId): Promise<AuthStatus> => {
    if (!isTauriEnv()) {
      return {
        site,
        has_api_key: false,
        user_id: null,
        masked_api_key: null,
        has_cookies: false,
        cookie_names: [],
      };
    }
    return invoke<AuthStatus>("clear_credentials", { site });
  },

  openLoginWindow: async (openOptions = false, verifyFavoritesUid?: string): Promise<void> => {
    if (!isTauriEnv()) return;
    await invoke<void>("open_login_window", {
      openOptions,
      verifyFavoritesUid: verifyFavoritesUid ?? null,
    });
  },

  syncLoginWindowCookies: async (): Promise<AuthStatus> => {
    if (!isTauriEnv()) {
      throw new Error("Доступно только в десктопном окне BooruPlane");
    }
    return invoke<AuthStatus>("sync_login_window_cookies");
  },

  getSiteFavorites: async (
    site: SiteId,
    userId: string | null,
    page: number
  ): Promise<SearchResult> => {
    if (!isTauriEnv()) {
      return { site, posts: [], page, has_more: false, filtered_count: 0, warning: null };
    }
    return invoke<SearchResult>("get_site_favorites", { site, userId, page });
  },

  addSiteFavorite: async (site: SiteId, postId: number): Promise<FavoriteResult> => {
    if (!isTauriEnv()) {
      return { status: "not_logged_in", message: "Desktop runtime required" };
    }
    return invoke<FavoriteResult>("add_site_favorite", { site, postId });
  },

  removeSiteFavorite: async (site: SiteId, postId: number): Promise<FavoriteResult> => {
    if (!isTauriEnv()) {
      return { status: "not_logged_in", message: "Desktop runtime required" };
    }
    return invoke<FavoriteResult>("remove_site_favorite", { site, postId });
  },

  listCollections: async (): Promise<Collection[]> => {
    if (!isTauriEnv()) {
      return [
        {
          id: 1,
          name: "Избранное",
          description: "Локальная коллекция",
          created_at: new Date().toISOString(),
          item_count: 0,
        },
      ];
    }
    return invoke<Collection[]>("list_collections");
  },

  createCollection: async (name: string, description = ""): Promise<Collection> => {
    if (!isTauriEnv()) {
      return {
        id: Date.now(),
        name,
        description,
        created_at: new Date().toISOString(),
        item_count: 0,
      };
    }
    return invoke<Collection>("create_collection", { name, description });
  },

  deleteCollection: async (collectionId: number): Promise<void> => {
    if (!isTauriEnv()) return;
    await invoke<void>("delete_collection", { collectionId });
  },

  addToCollection: async (collectionId: number, post: Post): Promise<void> => {
    if (!isTauriEnv()) return;
    await invoke<void>("add_to_collection", { collectionId, post });
  },

  addPostsToCollectionBatch: async (collectionId: number, posts: Post[]): Promise<void> => {
    if (!isTauriEnv() || posts.length === 0) return;
    await invoke<void>("add_posts_to_collection_batch", { collectionId, posts });
  },

  removeFromCollection: async (
    collectionId: number,
    site: SiteId,
    postId: number
  ): Promise<void> => {
    if (!isTauriEnv()) return;
    await invoke<void>("remove_from_collection", { collectionId, site, postId });
  },

  listCollectionPosts: async (collectionId: number): Promise<Post[]> => {
    if (!isTauriEnv()) return [];
    return invoke<Post[]>("list_collection_posts", { collectionId });
  },

  getPostCollections: async (site: SiteId, postId: number): Promise<number[]> => {
    if (!isTauriEnv()) return [];
    return invoke<number[]>("get_post_collections", { site, postId });
  },

  listSavedSearches: async (): Promise<SavedSearch[]> => {
    if (!isTauriEnv()) return [];
    return invoke<SavedSearch[]>("list_saved_searches");
  },

  saveSearch: async (site: SiteId, name: string, tags: string): Promise<SavedSearch> => {
    if (!isTauriEnv()) {
      return { id: Date.now(), site, name, tags, created_at: new Date().toISOString() };
    }
    return invoke<SavedSearch>("save_search", { site, name, tags });
  },

  deleteSavedSearch: async (id: number): Promise<void> => {
    if (!isTauriEnv()) return;
    await invoke<void>("delete_saved_search", { id });
  },

  listSearchHistory: async (): Promise<SearchHistoryItem[]> => {
    if (!isTauriEnv()) return [];
    return invoke<SearchHistoryItem[]>("list_search_history");
  },

  clearSearchHistory: async (): Promise<void> => {
    if (!isTauriEnv()) return;
    await invoke<void>("clear_search_history");
  },

  enqueueDownloads: async (posts: Post[]): Promise<DownloadTask[]> => {
    if (!isTauriEnv()) return [];
    return invoke<DownloadTask[]>("enqueue_downloads", { posts });
  },

  listDownloads: async (): Promise<DownloadTask[]> => {
    if (!isTauriEnv()) return [];
    return invoke<DownloadTask[]>("list_downloads");
  },

  cancelDownload: async (id: string): Promise<void> => {
    if (!isTauriEnv()) return;
    await invoke<void>("cancel_download", { id });
  },

  retryDownload: async (id: string): Promise<DownloadTask | null> => {
    if (!isTauriEnv()) return null;
    return invoke<DownloadTask | null>("retry_download", { id });
  },

  clearFinishedDownloads: async (): Promise<void> => {
    if (!isTauriEnv()) return;
    await invoke<void>("clear_finished_downloads");
  },

  openDownloadFolder: async (customPath?: string): Promise<void> => {
    if (!isTauriEnv() || isMobilePlatform()) return;
    await invoke<void>("open_download_folder", { customPath: customPath ?? null });
  },

  saveDownloadToGallery: async (taskId: string): Promise<string> => {
    if (!isTauriEnv()) return "";
    return invoke<string>("save_download_to_gallery", { taskId });
  },

  shareDownload: async (taskId: string): Promise<void> => {
    if (!isTauriEnv()) return;
    await invoke<void>("share_download", { taskId });
  },

  pickFolder: async (defaultPath?: string): Promise<string | null> => {
    if (!isTauriEnv() || isMobilePlatform()) return null;
    const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
    const selected = await openDialog({
      directory: true,
      multiple: false,
      defaultPath,
    });
    return typeof selected === "string" ? selected : null;
  },

  getSettings: async (): Promise<AppSettings> => {
    if (!isTauriEnv()) return DEFAULT_SETTINGS;
    return invoke<AppSettings>("get_settings");
  },

  saveSettings: async (settings: AppSettings): Promise<AppSettings> => {
    if (!isTauriEnv()) return settings;
    return invoke<AppSettings>("save_settings", { settings });
  },

  fetchAccountOptions: async (site: SiteId): Promise<AccountOptionsSnapshot> => {
    if (!isTauriEnv()) {
      return {
        status: "local_only",
        blacklist_tags: [],
        preferred_cdn: "default",
        message: "Local mode",
        synced_at: null,
      };
    }
    return invoke<AccountOptionsSnapshot>("fetch_account_options", { site });
  },

  syncAccountBlacklist: async (
    site: SiteId,
    blacklistTags: string[]
  ): Promise<AccountOptionsSnapshot> => {
    if (!isTauriEnv()) {
      return {
        status: "local_only",
        blacklist_tags: blacklistTags,
        preferred_cdn: null,
        message: "Saved locally",
        synced_at: null,
      };
    }
    return invoke<AccountOptionsSnapshot>("sync_account_blacklist", { site, blacklistTags });
  },

  syncAccountCdn: async (
    site: SiteId,
    preferredCdn: PreferredCdnLocation
  ): Promise<AccountOptionsSnapshot> => {
    if (!isTauriEnv()) {
      return {
        status: "local_only",
        blacklist_tags: [],
        preferred_cdn: preferredCdn,
        message: "Saved locally",
        synced_at: null,
      };
    }
    return invoke<AccountOptionsSnapshot>("sync_account_cdn", { site, preferredCdn });
  },

  getCacheStats: async (): Promise<CacheStats> => {
    if (!isTauriEnv()) {
      return {
        entry_count: 0,
        total_bytes: 0,
        max_bytes: 1024 * 1024 * 1024,
        cache_dir: "%APPDATA%\\booruplane\\cache\\media",
      };
    }
    return invoke<CacheStats>("get_cache_stats");
  },

  clearMediaCache: async (): Promise<CacheStats> => {
    if (!isTauriEnv()) {
      return {
        entry_count: 0,
        total_bytes: 0,
        max_bytes: 1024 * 1024 * 1024,
        cache_dir: "%APPDATA%\\booruplane\\cache\\media",
      };
    }
    return invoke<CacheStats>("clear_media_cache");
  },

  openExternalUrl: async (rawUrl: string): Promise<void> => {
    const safe = parseSafeHttpsUrl(rawUrl);
    if (!safe) return;
    if (!isTauriEnv()) {
      const a = document.createElement("a");
      a.href = safe.href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.click();
      return;
    }
    await invoke<void>("open_external_url", { url: safe.href });
  },

  setMobileImmersiveMode: async (enabled: boolean): Promise<void> => {
    if (!isTauriEnv() || !isMobilePlatform()) return;
    try {
      await invoke<void>("set_mobile_immersive_mode", { enabled });
    } catch {
      // non-fatal on unsupported OS versions
    }
  },

  setVolumeKeyPaging: async (enabled: boolean): Promise<void> => {
    if (!isTauriEnv() || !isMobilePlatform()) return;
    try {
      await invoke<void>("set_volume_key_paging", { enabled });
    } catch {
      // non-fatal on unsupported OS versions
    }
  },

  setMobileBackInterceptor: async (enabled: boolean): Promise<void> => {
    if (!isTauriEnv() || !isMobilePlatform()) return;
    try {
      await invoke<void>("set_mobile_back_interceptor", { enabled });
    } catch {
      // non-fatal on unsupported OS versions
    }
  },

  exitMobileApp: async (): Promise<void> => {
    if (!isTauriEnv() || !isMobilePlatform()) return;
    try {
      await invoke<void>("exit_mobile_app");
    } catch {
      // ignore
    }
  },
};
