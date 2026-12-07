import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { api } from "./api";
import { isOnboardingDismissed } from "./components/OnboardingModal";
import { getDict } from "./i18n";
import {
  compileBlacklist,
  filterPostsByBlacklist,
  isComboRule,
  normalizeBlacklistRule,
} from "./lib/blacklist";
import { applyThemeToDocument } from "./lib/theme";
import { setRuntimeInfo } from "./lib/platform";
import { isTauriEnv } from "./lib/url";
import type {
  AccountSyncState,
  AppSettings,
  AuthStatus,
  CacheStats,
  Collection,
  DownloadTask,
  LayoutMode,
  NavSection,
  Post,
  PreferredCdnLocation,
  Rating,
  ReaderPrefs,
  SavedSearch,
  SearchHistoryItem,
  SiteId,
  SiteInfo,
  SortOrder,
} from "./types";

const INITIAL_SETTINGS: AppSettings = {
  language: "ru",
  theme: "dark",
  columns: 4,
  layout_mode: "masonry",
  download_dir: "",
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

const READER_PREFS_STORAGE_KEY = "booruplane_reader_prefs_v1";

const DEFAULT_READER_PREFS: ReaderPrefs = {
  mode: "paged",
  direction: "ltr",
  fit: "contain",
  webGap: "none",
  webWidthPctDesktop: 65,
  webWidthPctMobile: 100,
  preloadAhead: 3,
  defaultOriginal: false,
  bg: "amoled",
  tapZones: true,
  volumeKeys: false,
  volumeKeysReverse: false,
  hideSystemBars: true,
  autoHideChromeOnTurn: true,
  mobileFeedAutoHideBars: true,
};

function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = window.localStorage.getItem(READER_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_READER_PREFS;
    const parsed = JSON.parse(raw) as Partial<ReaderPrefs>;
    const deskW =
      typeof parsed.webWidthPctDesktop === "number" && Number.isFinite(parsed.webWidthPctDesktop)
        ? Math.max(35, Math.min(100, Math.round(parsed.webWidthPctDesktop)))
        : DEFAULT_READER_PREFS.webWidthPctDesktop;
    const mobW =
      typeof parsed.webWidthPctMobile === "number" && Number.isFinite(parsed.webWidthPctMobile)
        ? Math.max(75, Math.min(100, Math.round(parsed.webWidthPctMobile)))
        : DEFAULT_READER_PREFS.webWidthPctMobile;
    const preload =
      parsed.preloadAhead === 0 ||
      parsed.preloadAhead === 3 ||
      parsed.preloadAhead === 5 ||
      parsed.preloadAhead === 10
        ? parsed.preloadAhead
        : DEFAULT_READER_PREFS.preloadAhead;
    return {
      ...DEFAULT_READER_PREFS,
      ...parsed,
      webWidthPctDesktop: deskW,
      webWidthPctMobile: mobW,
      preloadAhead: preload,
    };
  } catch {
    return DEFAULT_READER_PREFS;
  }
}

function saveReaderPrefs(prefs: ReaderPrefs) {
  try {
    window.localStorage.setItem(READER_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export type LightboxSource = "feed" | "site_favorites" | "collections";

export interface NavHistoryEntry {
  section: NavSection;
  activeSite: SiteId;
  activeTags: string;
  ratingFilter: Rating | null;
  sortOrder: SortOrder;
  excludeAi: boolean;
  antiPromo: boolean;
  activeCollectionId: number | null;
  favUserIdInput: string;
  scrollTop: number;
}

export interface ScrollRestoreRequest {
  source: LightboxSource;
  top: number;
  nonce: number;
  focusUid?: string;
}

interface CachedFeedSnapshot {
  posts: Post[];
  page: number;
  hasMore: boolean;
  filteredCount: number;
}

interface AppStore {
  initialized: boolean;
  sites: SiteInfo[];
  activeSite: SiteId;
  section: NavSection;
  sidebarCollapsed: boolean;

  settings: AppSettings;
  authStatus: AuthStatus | null;
  secretsPath: string;
  cacheStats: CacheStats | null;

  // Account blacklist & CDN sync state
  blacklistSyncState: AccountSyncState | "syncing";
  blacklistSyncMessage: string;
  blacklistSyncedAt: string | null;
  blacklistUnsynced: boolean;
  cdnSyncing: boolean;

  // Feed query & results
  searchInput: string;
  activeTags: string;
  ratingFilter: Rating | null;
  sortOrder: SortOrder;
  excludeAi: boolean;
  antiPromo: boolean;
  layoutMode: LayoutMode;
  columns: number;

  posts: Post[];
  page: number;
  hasMore: boolean;
  feedLoading: boolean;
  feedError: string | null;
  authRequired: boolean;
  filteredCount: number;

  // Site favorites
  favUserIdInput: string;
  favPosts: Post[];
  favPage: number;
  favHasMore: boolean;
  favLoading: boolean;
  favError: string | null;
  favWarning: string | null;
  favNeedsCloudflare: boolean;
  siteFavoriteIds: Record<string, true>;

  // Local collections
  collections: Collection[];
  activeCollectionId: number | null;
  collectionPosts: Post[];

  // History & saved searches
  searchHistory: SearchHistoryItem[];
  savedSearches: SavedSearch[];

  // Downloads
  downloads: DownloadTask[];

  // Navigation history (browser-like Back/Forward)
  navHistory: NavHistoryEntry[];
  navIndex: number;
  scrollRestoreRequest: ScrollRestoreRequest | null;
  highlightedPostUid: string | null;
  highlightedSource: LightboxSource | null;

  // Multi-select
  selectMode: boolean;
  selectedUids: string[];

  // Lightbox & modals
  lightboxPostUid: string | null;
  lightboxSource: LightboxSource;
  authModalOpen: boolean;
  cmdkOpen: boolean;
  onboardingOpen: boolean;

  // Zen / Immersive Feed & Reader preferences
  feedZenMode: boolean;
  mobileChromeHidden: boolean;
  readerImmersive: boolean;
  readerPrefs: ReaderPrefs;

  // Toast
  toast: { id: number; text: string; tone: "ok" | "warn" | "error" } | null;

  // Actions
  init: () => Promise<void>;
  setSection: (section: NavSection) => void;
  setActiveSite: (site: SiteId) => void;
  toggleSidebar: () => void;

  setSearchInput: (v: string) => void;
  runSearch: (tagsOverride?: string, opts?: { skipHistory?: boolean }) => Promise<void>;
  loadMoreFeed: () => Promise<void>;
  setRatingFilter: (r: Rating | null) => void;
  setSortOrder: (s: SortOrder) => void;
  setExcludeAi: (v: boolean) => void;
  setAntiPromo: (v: boolean) => void;
  setLayoutMode: (m: LayoutMode) => void;
  setColumns: (n: number) => void;

  appendTagToSearch: (tag: string, exclude?: boolean) => Promise<void>;
  addTagToBlacklist: (tag: string) => Promise<void>;
  updateBlacklistTags: (
    nextRules: string[],
    opts?: { syncRemote?: boolean; silentToast?: boolean }
  ) => Promise<void>;
  pullAccountOptions: (opts?: { silent?: boolean; mergeLocalCombos?: boolean }) => Promise<void>;
  pushBlacklistToAccount: () => Promise<void>;
  setPreferredCdn: (cdn: PreferredCdnLocation) => Promise<void>;

  setFavUserIdInput: (uid: string) => void;
  loadSiteFavorites: (append?: boolean) => Promise<void>;
  addSiteFavorite: (post: Post) => Promise<void>;
  removeSiteFavorite: (post: Post) => Promise<void>;
  toggleSiteFavorite: (post: Post) => Promise<void>;

  refreshCollections: () => Promise<void>;
  selectCollection: (id: number) => Promise<void>;
  createCollection: (name: string, description?: string) => Promise<void>;
  deleteCollection: (id: number) => Promise<void>;
  addPostsToCollection: (collectionId: number, posts: Post[]) => Promise<void>;
  removePostFromCollection: (collectionId: number, post: Post) => Promise<void>;

  refreshHistoryAndSaved: () => Promise<void>;
  saveCurrentSearch: (name: string, tags?: string) => Promise<void>;
  deleteSavedSearch: (id: number) => Promise<void>;
  clearSearchHistory: () => Promise<void>;

  refreshDownloads: () => Promise<void>;
  enqueueDownloads: (posts: Post[]) => Promise<void>;
  cancelDownload: (id: string) => Promise<void>;
  retryDownload: (id: string) => Promise<void>;
  clearFinishedDownloads: () => Promise<void>;
  jumpToDownloadPost: (task: DownloadTask, opts?: { openLightbox?: boolean }) => Promise<void>;

  refreshAuthStatus: () => Promise<void>;
  saveSettings: (next: AppSettings) => Promise<void>;
  refreshCacheStats: () => Promise<void>;
  clearCache: () => Promise<void>;

  toggleSelectMode: () => void;
  toggleSelectPost: (uid: string) => void;
  clearSelection: () => void;

  openLightbox: (uid: string, source: LightboxSource) => void;
  closeLightbox: () => void;
  navigateBack: () => void;
  navigateForward: () => void;
  reportScrollPosition: (source: LightboxSource, top: number) => void;
  setAuthModalOpen: (open: boolean) => void;
  setCmdkOpen: (open: boolean) => void;
  setOnboardingOpen: (open: boolean) => void;
  setFeedZenMode: (enabled: boolean) => void;
  toggleFeedZenMode: () => void;
  setMobileChromeHidden: (hidden: boolean) => void;
  setReaderImmersive: (immersive: boolean) => void;
  updateReaderPrefs: (patch: Partial<ReaderPrefs>) => void;
  showToast: (text: string, tone?: "ok" | "warn" | "error") => void;
}

let toastSeq = 0;
let toastTimer: number | null = null;
let authUnlisten: (() => void) | null = null;
let loginClosedUnlisten: (() => void) | null = null;
let feedRequestSeq = 0;
let favRequestSeq = 0;
let scrollRestoreSeq = 0;
let blacklistSyncSeq = 0;
let highlightTimer: number | null = null;
const MAX_NAV_HISTORY = 60;
const MAX_FEED_CACHE = 15;
const recentFeedCache = new Map<string, CachedFeedSnapshot>();
const liveScrollTop: Record<LightboxSource, number> = {
  feed: 0,
  site_favorites: 0,
  collections: 0,
};

function feedCacheKey(
  site: SiteId,
  tags: string,
  rating: Rating | null,
  sort: SortOrder,
  excludeAi: boolean,
  antiPromo: boolean
): string {
  return `${site}|${tags.trim()}|${rating ?? "all"}|${sort}|${excludeAi}|${antiPromo}`;
}

function saveFeedSnapshot(key: string, snap: CachedFeedSnapshot) {
  if (recentFeedCache.has(key)) recentFeedCache.delete(key);
  recentFeedCache.set(key, snap);
  while (recentFeedCache.size > MAX_FEED_CACHE) {
    const oldest = recentFeedCache.keys().next().value;
    if (oldest !== undefined) recentFeedCache.delete(oldest);
    else break;
  }
}

function scrollForSection(section: NavSection): number {
  if (section === "feed") return liveScrollTop.feed;
  if (section === "site_favorites") return liveScrollTop.site_favorites;
  if (section === "collections") return liveScrollTop.collections;
  return 0;
}

function makeEntryFromState(state: AppStore, overrides?: Partial<NavHistoryEntry>): NavHistoryEntry {
  const section = overrides?.section ?? state.section;
  return {
    section,
    activeSite: overrides?.activeSite ?? state.activeSite,
    activeTags: overrides?.activeTags ?? state.activeTags,
    ratingFilter: overrides?.ratingFilter !== undefined ? overrides.ratingFilter : state.ratingFilter,
    sortOrder: overrides?.sortOrder ?? state.sortOrder,
    excludeAi: overrides?.excludeAi ?? state.excludeAi,
    antiPromo: overrides?.antiPromo ?? state.antiPromo,
    activeCollectionId:
      overrides?.activeCollectionId !== undefined
        ? overrides.activeCollectionId
        : state.activeCollectionId,
    favUserIdInput: overrides?.favUserIdInput ?? state.favUserIdInput,
    scrollTop: overrides?.scrollTop ?? 0,
  };
}

function sameNavTarget(a: NavHistoryEntry, b: NavHistoryEntry): boolean {
  return (
    a.section === b.section &&
    a.activeSite === b.activeSite &&
    a.activeTags === b.activeTags &&
    a.ratingFilter === b.ratingFilter &&
    a.sortOrder === b.sortOrder &&
    a.excludeAi === b.excludeAi &&
    a.antiPromo === b.antiPromo &&
    a.activeCollectionId === b.activeCollectionId &&
    a.favUserIdInput === b.favUserIdInput
  );
}

function pushNavEntry(
  state: AppStore,
  nextEntry: NavHistoryEntry
): Pick<AppStore, "navHistory" | "navIndex"> {
  const history = state.navHistory.slice();
  const idx = state.navIndex;
  if (idx >= 0 && idx < history.length) {
    history[idx] = { ...history[idx], scrollTop: scrollForSection(history[idx].section) };
    if (sameNavTarget(history[idx], nextEntry)) {
      return { navHistory: history, navIndex: idx };
    }
  }
  const truncated = idx >= 0 ? history.slice(0, idx + 1) : [];
  truncated.push({ ...nextEntry, scrollTop: 0 });
  if (truncated.length > MAX_NAV_HISTORY) {
    truncated.splice(0, truncated.length - MAX_NAV_HISTORY);
  }
  return { navHistory: truncated, navIndex: truncated.length - 1 };
}

export const useAppStore = create<AppStore>((set, get) => ({
  initialized: false,
  sites: [],
  activeSite: "rule34",
  section: "feed",
  sidebarCollapsed: false,

  settings: INITIAL_SETTINGS,
  authStatus: null,
  secretsPath: "",
  cacheStats: null,

  blacklistSyncState: "local_only",
  blacklistSyncMessage: "",
  blacklistSyncedAt: null,
  blacklistUnsynced: false,
  cdnSyncing: false,

  searchInput: "",
  activeTags: "",
  ratingFilter: null,
  sortOrder: "newest",
  excludeAi: false,
  antiPromo: true,
  layoutMode: "masonry",
  columns: 4,

  posts: [],
  page: 0,
  hasMore: false,
  feedLoading: false,
  feedError: null,
  authRequired: false,
  filteredCount: 0,

  favUserIdInput: "",
  favPosts: [],
  favPage: 0,
  favHasMore: false,
  favLoading: false,
  favError: null,
  favWarning: null,
  favNeedsCloudflare: false,
  siteFavoriteIds: {},

  collections: [],
  activeCollectionId: null,
  collectionPosts: [],

  searchHistory: [],
  savedSearches: [],
  downloads: [],

  navHistory: [],
  navIndex: -1,
  scrollRestoreRequest: null,
  highlightedPostUid: null,
  highlightedSource: null,

  selectMode: false,
  selectedUids: [],

  lightboxPostUid: null,
  lightboxSource: "feed",
  authModalOpen: false,
  cmdkOpen: false,
  onboardingOpen: false,

  toast: null,

  init: async () => {
    if (get().initialized) return;
    set({ initialized: true });

    const [
      runtimeInfo,
      sites,
      settings,
      authStatus,
      secretsPath,
      collections,
      history,
      saved,
      downloads,
      cacheStats,
    ] = await Promise.all([
      api.getRuntimeInfo().catch(() => null),
      api.getSites().catch(() => []),
      api.getSettings().catch(() => INITIAL_SETTINGS),
      api.getAuthStatus("rule34").catch(() => null),
      api.getSecretsFilePath().catch(() => ""),
      api.listCollections().catch(() => []),
      api.listSearchHistory().catch(() => []),
      api.listSavedSearches().catch(() => []),
      api.listDownloads().catch(() => []),
      api.getCacheStats().catch(() => null),
    ]);
    if (runtimeInfo) {
      setRuntimeInfo(runtimeInfo);
    }

    applyThemeToDocument(settings.theme);

    const firstColId = collections[0]?.id ?? null;
    const colPosts = firstColId
      ? await api.listCollectionPosts(firstColId).catch(() => [])
      : [];

    set({
      sites,
      settings,
      authStatus,
      secretsPath,
      cacheStats,
      collections,
      activeCollectionId: firstColId,
      collectionPosts: colPosts,
      searchHistory: history,
      savedSearches: saved,
      downloads,
      excludeAi: settings.exclude_ai_default,
      antiPromo: settings.anti_promo_enabled,
      layoutMode: settings.layout_mode,
      columns: settings.columns,
      favUserIdInput: authStatus?.user_id ?? "",
      onboardingOpen: !isOnboardingDismissed(),
      navHistory: [
        {
          section: "feed",
          activeSite: "rule34",
          activeTags: "",
          ratingFilter: null,
          sortOrder: "newest",
          excludeAi: settings.exclude_ai_default,
          antiPromo: settings.anti_promo_enabled,
          activeCollectionId: firstColId,
          favUserIdInput: authStatus?.user_id ?? "",
          scrollTop: 0,
        },
      ],
      navIndex: 0,
    });

    if (isTauriEnv() && !authUnlisten) {
      try {
        authUnlisten = await listen<AuthStatus>("booru:auth-updated", (event) => {
          const updated = event.payload;
          const prevAuth = get().authStatus;
          const prevNeedAuth = get().authRequired;
          const prevUid = prevAuth?.user_id ?? "";
          set((s) => ({
            authStatus: updated,
            favUserIdInput: updated.user_id
              ? (!s.favUserIdInput || s.favUserIdInput === prevUid ? updated.user_id : s.favUserIdInput)
              : (s.favUserIdInput === prevUid ? "" : s.favUserIdInput),
            ...(updated.has_cookies
              ? {}
              : {
                  blacklistSyncState: "local_only",
                  blacklistSyncMessage: "",
                  blacklistSyncedAt: null,
                  blacklistUnsynced: false,
                }),
          }));
          const dict = getDict(get().settings.language);
          const lostCookies = Boolean(prevAuth?.has_cookies) && !updated.has_cookies;
          const lostKey = Boolean(prevAuth?.has_api_key) && !updated.has_api_key;
          if (!updated.has_api_key && !updated.has_cookies) {
            get().showToast(dict.auth.clearedToast, "warn");
          } else if (lostCookies || lostKey) {
            get().showToast(dict.auth.loggedOutToast, "warn");
          } else {
            get().showToast(
              updated.has_api_key ? dict.toast.authSaved : dict.toast.authUpdated,
              "ok"
            );
          }
          if (prevNeedAuth && updated.has_api_key) {
            void get().runSearch();
          }
          if (updated.has_cookies) {
            void get().pullAccountOptions({ silent: true, mergeLocalCombos: true });
          }
        });
        if (!loginClosedUnlisten) {
          loginClosedUnlisten = await listen("booru:login-window-closed", () => {
            const st = get();
            if (st.section === "site_favorites" && st.favNeedsCloudflare && !st.favLoading) {
              void st.loadSiteFavorites(false);
            } else if (st.section === "blacklist" && st.authStatus?.has_cookies) {
              void st.pullAccountOptions({ silent: true, mergeLocalCombos: true });
            }
          });
        }
      } catch {
        // ignore event listener setup errors in non-tauri preview
      }
    }

    if (authStatus?.has_cookies) {
      void get().pullAccountOptions({ silent: true, mergeLocalCombos: true });
    }
    await get().runSearch(undefined, { skipHistory: true });
  },

  setSection: (section) => {
    set((s) => ({
      section,
      ...pushNavEntry(s, makeEntryFromState(s, { section })),
    }));
    if (
      section === "site_favorites" &&
      get().favPosts.length === 0 &&
      !get().favLoading &&
      !get().favError
    ) {
      const uid = get().favUserIdInput || get().authStatus?.user_id || "";
      if (uid) {
        void get().loadSiteFavorites(false);
      }
    } else if (section === "collections") {
      void get().refreshCollections();
    } else if (section === "downloads") {
      void get().refreshDownloads();
    } else if (section === "history" || section === "saved_searches") {
      void get().refreshHistoryAndSaved();
    } else if (section === "settings") {
      void get().refreshCacheStats();
    }
  },

  setActiveSite: (site) => {
    const info = get().sites.find((s) => s.id === site);
    if (info && !info.active) {
      get().showToast(`${info.name}: ${info.status_note}`, "warn");
      return;
    }
    set({ activeSite: site });
    void get().runSearch();
  },

  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  setSearchInput: (v) => set({ searchInput: v }),

  runSearch: async (tagsOverride, opts) => {
    const reqId = ++feedRequestSeq;
    const state = get();
    const tags = tagsOverride !== undefined ? tagsOverride : state.searchInput;
    const cleanTags = tags.trim();
    const navPatch = opts?.skipHistory
      ? {}
      : pushNavEntry(state, makeEntryFromState(state, { section: "feed", activeTags: cleanTags }));

    set({
      ...navPatch,
      section: "feed",
      searchInput: tags,
      activeTags: cleanTags,
      page: 0,
      feedLoading: true,
      feedError: null,
      authRequired: false,
      filteredCount: 0,
      selectedUids: [],
    });

    try {
      const res = await api.searchPosts({
        site: state.activeSite,
        tags: cleanTags,
        page: 0,
        limit: 42,
        rating: state.ratingFilter,
        sort: state.sortOrder,
        exclude_ai: state.excludeAi,
        anti_promo: state.antiPromo,
        promo_tags: state.settings.promo_tags,
        blacklist: state.settings.blacklist_tags,
      });

      if (reqId !== feedRequestSeq) return;

      saveFeedSnapshot(
        feedCacheKey(
          state.activeSite,
          cleanTags,
          state.ratingFilter,
          state.sortOrder,
          state.excludeAi,
          state.antiPromo
        ),
        {
          posts: res.posts,
          page: res.page,
          hasMore: res.has_more,
          filteredCount: res.filtered_count,
        }
      );

      set({
        posts: res.posts,
        page: res.page,
        hasMore: res.has_more,
        filteredCount: res.filtered_count,
        feedLoading: false,
        feedError: null,
        authRequired: false,
      });
      if (cleanTags) {
        void get().refreshHistoryAndSaved();
      }
    } catch (err) {
      if (reqId !== feedRequestSeq) return;
      const msg = err instanceof Error ? err.message : String(err);
      const needsAuth = msg.includes("AUTH_REQUIRED") || msg.toLowerCase().includes("missing authentication");
      set({
        posts: [],
        hasMore: false,
        feedLoading: false,
        feedError: needsAuth ? null : msg,
        authRequired: needsAuth,
      });
    }
  },

  loadMoreFeed: async () => {
    const state = get();
    if (state.feedLoading || !state.hasMore) return;
    const reqId = feedRequestSeq;
    const nextPage = state.page + 1;
    set({ feedLoading: true, feedError: null });

    try {
      const res = await api.searchPosts({
        site: state.activeSite,
        tags: state.activeTags,
        page: nextPage,
        limit: 42,
        rating: state.ratingFilter,
        sort: state.sortOrder,
        exclude_ai: state.excludeAi,
        anti_promo: state.antiPromo,
        promo_tags: state.settings.promo_tags,
        blacklist: state.settings.blacklist_tags,
      });

      if (reqId !== feedRequestSeq) return;

      const latest = get();
      const existing = new Set(latest.posts.map((p) => p.uid));
      const fresh = res.posts.filter((p) => !existing.has(p.uid));

      const mergedPosts = [...latest.posts, ...fresh];
      const nextFiltered = latest.filteredCount + res.filtered_count;
      saveFeedSnapshot(
        feedCacheKey(
          latest.activeSite,
          latest.activeTags,
          latest.ratingFilter,
          latest.sortOrder,
          latest.excludeAi,
          latest.antiPromo
        ),
        {
          posts: mergedPosts,
          page: nextPage,
          hasMore: res.has_more,
          filteredCount: nextFiltered,
        }
      );

      set({
        posts: mergedPosts,
        page: nextPage,
        hasMore: res.has_more,
        filteredCount: nextFiltered,
        feedLoading: false,
      });
    } catch (err) {
      if (reqId !== feedRequestSeq) return;
      set({
        feedLoading: false,
        feedError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  setRatingFilter: (ratingFilter) => {
    set({ ratingFilter });
    void get().runSearch();
  },

  setSortOrder: (sortOrder) => {
    set({ sortOrder });
    void get().runSearch();
  },

  setExcludeAi: (excludeAi) => {
    set({ excludeAi });
    void get().runSearch();
  },

  setAntiPromo: (antiPromo) => {
    set({ antiPromo });
    void get().runSearch();
  },

  setLayoutMode: (layoutMode) => {
    set({ layoutMode });
    const next = { ...get().settings, layout_mode: layoutMode };
    set({ settings: next });
    void api.saveSettings(next).catch(() => {});
  },

  setColumns: (n) => {
    const clamped = Math.max(1, Math.min(8, Math.round(n)));
    set({ columns: clamped });
    const next = { ...get().settings, columns: clamped };
    set({ settings: next });
    void api.saveSettings(next).catch(() => {});
  },

  appendTagToSearch: async (tag, exclude = false) => {
    const clean = tag.trim();
    if (!clean) return;
    const token = exclude ? `-${clean.replace(/^-+/, "")}` : clean;
    const current = get().searchInput.trim().split(/\s+/).filter(Boolean);
    if (!current.includes(token)) {
      current.push(token);
    }
    await get().runSearch(current.join(" "));
  },

  addTagToBlacklist: async (tag) => {
    const clean = normalizeBlacklistRule(tag);
    if (!clean) return;
    const cur = get().settings;
    const dict = getDict(cur.language);
    if (cur.blacklist_tags.some((t) => normalizeBlacklistRule(t) === clean)) {
      get().showToast(`${clean} ${dict.toast.tagAlreadyBlacklisted}`, "warn");
      return;
    }
    await get().updateBlacklistTags([...cur.blacklist_tags, clean], {
      syncRemote: true,
      silentToast: true,
    });
    get().showToast(`${dict.toast.tagBlacklisted}: ${clean}`, "ok");
  },

  updateBlacklistTags: async (nextRules, opts) => {
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const raw of nextRules) {
      const norm = normalizeBlacklistRule(raw);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        deduped.push(norm);
      }
    }

    const curSettings = get().settings;
    const nextSettings: AppSettings = {
      ...curSettings,
      blacklist_tags: deduped,
    };
    const compiled = compileBlacklist(deduped);
    recentFeedCache.clear();

    const syncId = ++blacklistSyncSeq;

    set((s) => {
      const nextPosts = filterPostsByBlacklist(s.posts, compiled);
      const removed = s.posts.length - nextPosts.length;
      return {
        settings: nextSettings,
        posts: nextPosts,
        filteredCount: s.filteredCount + removed,
        blacklistSyncState: opts?.syncRemote !== false && s.authStatus?.has_cookies ? "syncing" : "local_only",
        blacklistUnsynced: Boolean(s.authStatus?.has_cookies),
      };
    });

    if (opts?.syncRemote === false) {
      await api.saveSettings(nextSettings).catch(() => {});
      return;
    }

    try {
      const snap = await api.syncAccountBlacklist(get().activeSite, deduped);
      if (syncId !== blacklistSyncSeq) return;
      const isSynced = snap.status === "synced";
      const isLocal = snap.status === "local_only";
      set({
        blacklistSyncState: snap.status,
        blacklistSyncMessage: snap.message,
        blacklistSyncedAt: snap.synced_at ?? get().blacklistSyncedAt,
        blacklistUnsynced: !isSynced && !isLocal,
      });
      if (!opts?.silentToast && !isSynced && !isLocal) {
        get().showToast(snap.message, "warn");
      }
    } catch (err) {
      if (syncId !== blacklistSyncSeq) return;
      const msg = err instanceof Error ? err.message : String(err);
      await api.saveSettings(nextSettings).catch(() => {});
      set({
        blacklistSyncState: "failed",
        blacklistSyncMessage: msg,
        blacklistUnsynced: true,
      });
      if (!opts?.silentToast) {
        get().showToast(msg, "error");
      }
    }
  },

  pullAccountOptions: async (opts) => {
    const st = get();
    if (!st.authStatus?.has_cookies) {
      set({
        blacklistSyncState: "local_only",
        blacklistSyncMessage: getDict(st.settings.language).blacklist.syncStatusLocal,
        blacklistUnsynced: false,
      });
      return;
    }
    if (opts?.silent && st.blacklistUnsynced) {
      return;
    }
    const syncId = ++blacklistSyncSeq;
    set({ blacklistSyncState: "syncing" });
    try {
      const snap = await api.fetchAccountOptions(st.activeSite);
      if (syncId !== blacklistSyncSeq) return;
      if (snap.status !== "synced") {
        set({
          blacklistSyncState: snap.status,
          blacklistSyncMessage: snap.message,
        });
        if (!opts?.silent) {
          get().showToast(snap.message, snap.status === "local_only" ? "warn" : "error");
        }
        return;
      }

      const latest = get();
      // Never wipe pre-existing local rules during an automatic/silent pull if the newly connected
      // Rule34 account has an empty remote blacklist or if local edits are still unsynced.
      if (opts?.silent && latest.blacklistUnsynced) {
        return;
      }
      const existingLocal = latest.settings.blacklist_tags;
      if (opts?.silent && snap.blacklist_tags.length === 0 && existingLocal.length > 0) {
        set({
          blacklistSyncState: "synced",
          blacklistSyncMessage: snap.message,
          blacklistSyncedAt: snap.synced_at,
          blacklistUnsynced: existingLocal.some((r) => !isComboRule(r)),
        });
        return;
      }

      const localCombos =
        opts?.mergeLocalCombos !== false
          ? existingLocal.filter((r) => isComboRule(r))
          : [];
      // Preserve local single-rule overflow beyond Rule34.xxx's 100-tag server limit
      const localSingles = existingLocal.filter((r) => !isComboRule(r));
      const localOverflowSingles =
        opts?.mergeLocalCombos !== false && localSingles.length > 100
          ? localSingles.slice(100)
          : [];

      const merged: string[] = [];
      const seen = new Set<string>();
      for (const r of [...snap.blacklist_tags, ...localOverflowSingles, ...localCombos]) {
        const norm = normalizeBlacklistRule(r);
        if (norm && !seen.has(norm)) {
          seen.add(norm);
          merged.push(norm);
        }
      }

      const nextCdn =
        snap.preferred_cdn && snap.preferred_cdn !== "default"
          ? snap.preferred_cdn
          : latest.settings.preferred_cdn;
      const nextSettings: AppSettings = {
        ...latest.settings,
        blacklist_tags: merged,
        preferred_cdn: nextCdn,
      };
      await api.saveSettings(nextSettings).catch(() => {});
      recentFeedCache.clear();
      const compiled = compileBlacklist(merged);

      set((s) => {
        const nextPosts = filterPostsByBlacklist(s.posts, compiled);
        const removed = s.posts.length - nextPosts.length;
        return {
          settings: nextSettings,
          posts: nextPosts,
          filteredCount: s.filteredCount + removed,
          blacklistSyncState: "synced",
          blacklistSyncMessage: snap.message,
          blacklistSyncedAt: snap.synced_at,
          blacklistUnsynced: false,
        };
      });
      if (!opts?.silent) {
        get().showToast(snap.message, "ok");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ blacklistSyncState: "failed", blacklistSyncMessage: msg });
      if (!opts?.silent) {
        get().showToast(msg, "error");
      }
    }
  },

  pushBlacklistToAccount: async () => {
    const cur = get().settings.blacklist_tags;
    await get().updateBlacklistTags(cur, { syncRemote: true, silentToast: false });
    const after = get();
    if (after.blacklistSyncState === "synced") {
      get().showToast(after.blacklistSyncMessage, "ok");
    }
  },

  setPreferredCdn: async (cdn) => {
    const prev = get().settings;
    const nextSettings: AppSettings = { ...prev, preferred_cdn: cdn };
    set({ settings: nextSettings, cdnSyncing: true });
    try {
      const snap = await api.syncAccountCdn(get().activeSite, cdn);
      const dict = getDict(get().settings.language);
      set({ cdnSyncing: false });
      if (snap.status === "synced") {
        get().showToast(dict.settings.cdnSynced, "ok");
      } else if (snap.status === "local_only") {
        get().showToast(dict.settings.cdnLocalSaved, "ok");
      } else {
        get().showToast(snap.message || dict.settings.cdnLocalSaved, "warn");
      }
    } catch (err) {
      set({ cdnSyncing: false });
      await api.saveSettings(nextSettings).catch(() => {});
      get().showToast(err instanceof Error ? err.message : String(err), "warn");
    }
  },

  setFavUserIdInput: (favUserIdInput) => set({ favUserIdInput }),

  loadSiteFavorites: async (append = false) => {
    const state = get();
    if (state.favLoading && append) return;
    const reqId = append ? favRequestSeq : ++favRequestSeq;
    const targetPage = append ? state.favPage + 1 : 0;
    const uid = state.favUserIdInput.trim() || state.authStatus?.user_id || null;
    set({
      favLoading: true,
      favError: null,
      favNeedsCloudflare: false,
      ...(append ? {} : { favPosts: [], favPage: 0, favWarning: null }),
    });

    try {
      const res = await api.getSiteFavorites(state.activeSite, uid, targetPage);
      if (reqId !== favRequestSeq) return;
      const latest = get();
      const merged = append
        ? [
            ...latest.favPosts,
            ...res.posts.filter((p) => !latest.favPosts.some((old) => old.uid === p.uid)),
          ]
        : res.posts;

      const nextFavIds: Record<string, true> = { ...latest.siteFavoriteIds };
      for (const p of merged) {
        nextFavIds[p.uid] = true;
      }

      set({
        favPosts: merged,
        favPage: targetPage,
        favHasMore: res.has_more,
        favWarning: res.warning,
        favLoading: false,
        favNeedsCloudflare: false,
        siteFavoriteIds: nextFavIds,
      });
    } catch (err) {
      if (reqId !== favRequestSeq) return;
      const msg = err instanceof Error ? err.message : String(err);
      const isCf = msg.includes("403") || msg.toLowerCase().includes("cloudflare");
      set({
        favLoading: false,
        favError: msg,
        favNeedsCloudflare: isCf,
      });
    }
  },

  addSiteFavorite: async (post) => {
    try {
      const res = await api.addSiteFavorite(post.site, post.id);
      if (res.status === "added" || res.status === "already_exists") {
        set((s) => ({
          siteFavoriteIds: { ...s.siteFavoriteIds, [post.uid]: true },
          favPosts:
            res.status === "added" &&
            s.favPosts.length > 0 &&
            !s.favPosts.some((old) => old.uid === post.uid)
              ? [post, ...s.favPosts]
              : s.favPosts,
        }));
      }
      const tone =
        res.status === "added" || res.status === "already_exists"
          ? "ok"
          : res.status === "not_logged_in"
          ? "warn"
          : "error";
      get().showToast(res.message, tone);
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  removeSiteFavorite: async (post) => {
    try {
      const res = await api.removeSiteFavorite(post.site, post.id);
      if (res.status === "removed") {
        set((s) => {
          const nextIds = { ...s.siteFavoriteIds };
          delete nextIds[post.uid];
          return {
            siteFavoriteIds: nextIds,
            favPosts: s.favPosts.filter((p) => p.uid !== post.uid),
          };
        });
        get().showToast(res.message, "ok");
      } else {
        get().showToast(res.message, "warn");
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  toggleSiteFavorite: async (post) => {
    if (get().siteFavoriteIds[post.uid]) {
      await get().removeSiteFavorite(post);
    } else {
      await get().addSiteFavorite(post);
    }
  },

  refreshCollections: async () => {
    const collections = await api.listCollections().catch(() => []);
    const activeId =
      get().activeCollectionId && collections.some((c) => c.id === get().activeCollectionId)
        ? get().activeCollectionId
        : collections[0]?.id ?? null;
    const collectionPosts = activeId
      ? await api.listCollectionPosts(activeId).catch(() => [])
      : [];
    set({ collections, activeCollectionId: activeId, collectionPosts });
  },

  selectCollection: async (id) => {
    set((s) => ({
      activeCollectionId: id,
      ...(s.section === "collections"
        ? pushNavEntry(s, makeEntryFromState(s, { activeCollectionId: id }))
        : {}),
    }));
    const posts = await api.listCollectionPosts(id).catch(() => []);
    set({ collectionPosts: posts });
  },

  createCollection: async (name, description = "") => {
    try {
      const col = await api.createCollection(name, description);
      await get().refreshCollections();
      await get().selectCollection(col.id);
      const dict = getDict(get().settings.language);
      get().showToast(`${dict.toast.collectionCreated}: «${col.name}»`, "ok");
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  deleteCollection: async (id) => {
    try {
      await api.deleteCollection(id);
      await get().refreshCollections();
      const dict = getDict(get().settings.language);
      get().showToast(dict.toast.collectionDeleted, "ok");
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  addPostsToCollection: async (collectionId, posts) => {
    if (posts.length === 0) return;
    try {
      await api.addPostsToCollectionBatch(collectionId, posts);
      await get().refreshCollections();
      const dict = getDict(get().settings.language);
      get().showToast(
        posts.length === 1
          ? `${dict.toast.postAddedToCollection} (#${posts[0].id})`
          : `${dict.toast.postsAddedToCollection}: ${posts.length}`,
        "ok"
      );
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  removePostFromCollection: async (collectionId, post) => {
    try {
      await api.removeFromCollection(collectionId, post.site, post.id);
      await get().refreshCollections();
      const dict = getDict(get().settings.language);
      get().showToast(`${dict.toast.postRemovedFromCollection} (#${post.id})`, "ok");
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  refreshHistoryAndSaved: async () => {
    const [searchHistory, savedSearches] = await Promise.all([
      api.listSearchHistory().catch(() => []),
      api.listSavedSearches().catch(() => []),
    ]);
    set({ searchHistory, savedSearches });
  },

  saveCurrentSearch: async (name, tags) => {
    const cleanTags = (tags ?? get().searchInput).trim();
    try {
      await api.saveSearch(get().activeSite, name, cleanTags);
      await get().refreshHistoryAndSaved();
      const dict = getDict(get().settings.language);
      get().showToast(`${dict.toast.searchSaved}: «${name}»`, "ok");
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  deleteSavedSearch: async (id) => {
    await api.deleteSavedSearch(id).catch(() => {});
    await get().refreshHistoryAndSaved();
  },

  clearSearchHistory: async () => {
    await api.clearSearchHistory().catch(() => {});
    set({ searchHistory: [] });
  },

  refreshDownloads: async () => {
    const downloads = await api.listDownloads().catch(() => []);
    set({ downloads });
  },

  enqueueDownloads: async (posts) => {
    if (posts.length === 0) return;
    try {
      await api.enqueueDownloads(posts);
      await get().refreshDownloads();
      const dict = getDict(get().settings.language);
      get().showToast(
        posts.length === 1
          ? `${dict.toast.downloadQueued} (#${posts[0].id})`
          : `${dict.toast.downloadsQueued}: ${posts.length}`,
        "ok"
      );
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : String(err), "error");
    }
  },

  cancelDownload: async (id) => {
    await api.cancelDownload(id).catch(() => {});
    await get().refreshDownloads();
  },

  retryDownload: async (id) => {
    await api.retryDownload(id).catch(() => {});
    await get().refreshDownloads();
  },

  clearFinishedDownloads: async () => {
    await api.clearFinishedDownloads().catch(() => {});
    await get().refreshDownloads();
  },

  jumpToDownloadPost: async (task, opts) => {
    const state = get();
    const dict = getDict(state.settings.language);
    const openViewer = Boolean(opts?.openLightbox);

    const flashHighlight = (uid: string) => {
      if (highlightTimer !== null) {
        window.clearTimeout(highlightTimer);
      }
      set({ highlightedPostUid: uid, highlightedSource: "feed" });
      highlightTimer = window.setTimeout(() => {
        highlightTimer = null;
        if (get().highlightedPostUid === uid) {
          set({ highlightedPostUid: null, highlightedSource: null });
        }
      }, 2600);
    };

    const existingInFeed =
      state.activeSite === task.site
        ? state.posts.find((p) => p.site === task.site && p.id === task.post_id)
        : undefined;

    if (existingInFeed) {
      set((s) => ({
        ...pushNavEntry(s, makeEntryFromState(s, { section: "feed" })),
        section: "feed",
        selectedUids: [],
        scrollRestoreRequest: {
          source: "feed",
          top: 0,
          nonce: ++scrollRestoreSeq,
          focusUid: existingInFeed.uid,
        },
        ...(openViewer ? { lightboxPostUid: existingInFeed.uid, lightboxSource: "feed" as const } : {}),
      }));
      flashHighlight(existingInFeed.uid);
      return;
    }

    const fromMem =
      state.favPosts.find((p) => p.site === task.site && p.id === task.post_id) ??
      state.collectionPosts.find((p) => p.site === task.site && p.id === task.post_id) ??
      null;

    try {
      const resolved = fromMem ?? (await api.getPostDetail(task.site, task.post_id));
      if (!resolved) {
        get().showToast(dict.downloads.postNotFound, "warn");
        return;
      }

      const latest = get();
      const nowInFeed =
        latest.activeSite === task.site
          ? latest.posts.find((p) => p.uid === resolved.uid)
          : undefined;

      if (nowInFeed) {
        set((s) => ({
          ...pushNavEntry(s, makeEntryFromState(s, { section: "feed" })),
          section: "feed",
          selectedUids: [],
          scrollRestoreRequest: {
            source: "feed",
            top: 0,
            nonce: ++scrollRestoreSeq,
            focusUid: nowInFeed.uid,
          },
          ...(openViewer ? { lightboxPostUid: nowInFeed.uid, lightboxSource: "feed" as const } : {}),
        }));
        flashHighlight(nowInFeed.uid);
        return;
      }

      const targetTag = `id:${task.post_id}`;
      const nextPosts = [resolved];
      saveFeedSnapshot(
        feedCacheKey(
          task.site,
          targetTag,
          null,
          latest.sortOrder,
          latest.excludeAi,
          latest.antiPromo
        ),
        {
          posts: nextPosts,
          page: 0,
          hasMore: false,
          filteredCount: 0,
        }
      );

      set((s) => ({
        ...pushNavEntry(
          s,
          makeEntryFromState(s, {
            section: "feed",
            activeSite: task.site,
            activeTags: targetTag,
            ratingFilter: null,
          })
        ),
        section: "feed",
        activeSite: task.site,
        searchInput: targetTag,
        activeTags: targetTag,
        ratingFilter: null,
        posts: nextPosts,
        page: 0,
        hasMore: false,
        filteredCount: 0,
        feedLoading: false,
        feedError: null,
        authRequired: false,
        selectedUids: [],
        scrollRestoreRequest: {
          source: "feed",
          top: 0,
          nonce: ++scrollRestoreSeq,
          focusUid: resolved.uid,
        },
        ...(openViewer ? { lightboxPostUid: resolved.uid, lightboxSource: "feed" as const } : {}),
      }));
      flashHighlight(resolved.uid);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().showToast(msg || dict.downloads.postNotFound, "error");
    }
  },

  refreshAuthStatus: async () => {
    const authStatus = await api.getAuthStatus(get().activeSite).catch(() => null);
    set((s) => ({
      authStatus,
      favUserIdInput: s.favUserIdInput || authStatus?.user_id || "",
    }));
  },

  saveSettings: async (next) => {
    const saved = await api.saveSettings(next);
    applyThemeToDocument(saved.theme);
    set({
      settings: saved,
      layoutMode: saved.layout_mode,
      columns: saved.columns,
      antiPromo: saved.anti_promo_enabled,
      excludeAi: saved.exclude_ai_default,
    });
  },

  refreshCacheStats: async () => {
    const cacheStats = await api.getCacheStats().catch(() => null);
    set({ cacheStats });
  },

  clearCache: async () => {
    const cacheStats = await api.clearMediaCache().catch(() => null);
    if (cacheStats) set({ cacheStats });
    const dict = getDict(get().settings.language);
    get().showToast(dict.toast.cacheCleared, "ok");
  },

  toggleSelectMode: () =>
    set((s) => ({
      selectMode: !s.selectMode,
      selectedUids: s.selectMode ? [] : s.selectedUids,
    })),

  toggleSelectPost: (uid) =>
    set((s) => {
      const exists = s.selectedUids.includes(uid);
      return {
        selectedUids: exists
          ? s.selectedUids.filter((u) => u !== uid)
          : [...s.selectedUids, uid],
      };
    }),

  clearSelection: () => set({ selectedUids: [], selectMode: false }),

  openLightbox: (uid, source) => set({ lightboxPostUid: uid, lightboxSource: source }),
  closeLightbox: () => set({ lightboxPostUid: null }),

  reportScrollPosition: (source, top) => {
    liveScrollTop[source] = top;
  },

  navigateBack: () => {
    const s = get();
    if (s.onboardingOpen) {
      set({ onboardingOpen: false });
      return;
    }
    if (s.cmdkOpen) {
      set({ cmdkOpen: false });
      return;
    }
    if (s.authModalOpen) {
      set({ authModalOpen: false });
      return;
    }
    if (s.lightboxPostUid !== null) {
      set({ lightboxPostUid: null });
      return;
    }
    if (s.navIndex <= 0) return;

    const history = s.navHistory.slice();
    history[s.navIndex] = {
      ...history[s.navIndex],
      scrollTop: scrollForSection(history[s.navIndex].section),
    };
    const targetIdx = s.navIndex - 1;
    const target = history[targetIdx];
    if (!target) return;

    const restore: ScrollRestoreRequest | null =
      target.section === "feed" ||
      target.section === "site_favorites" ||
      target.section === "collections"
        ? { source: target.section, top: target.scrollTop, nonce: ++scrollRestoreSeq }
        : null;

    if (target.section === "feed") {
      const cached = recentFeedCache.get(
        feedCacheKey(
          target.activeSite,
          target.activeTags,
          target.ratingFilter,
          target.sortOrder,
          target.excludeAi,
          target.antiPromo
        )
      );
      set({
        navHistory: history,
        navIndex: targetIdx,
        section: "feed",
        activeSite: target.activeSite,
        searchInput: target.activeTags,
        activeTags: target.activeTags,
        ratingFilter: target.ratingFilter,
        sortOrder: target.sortOrder,
        excludeAi: target.excludeAi,
        antiPromo: target.antiPromo,
        activeCollectionId: target.activeCollectionId,
        favUserIdInput: target.favUserIdInput,
        selectedUids: [],
        scrollRestoreRequest: restore,
        ...(cached
          ? {
              posts: cached.posts,
              page: cached.page,
              hasMore: cached.hasMore,
              filteredCount: cached.filteredCount,
              feedLoading: false,
              feedError: null,
              authRequired: false,
            }
          : {}),
      });
      if (!cached) {
        void get().runSearch(target.activeTags, { skipHistory: true });
      }
      return;
    }

    set({
      navHistory: history,
      navIndex: targetIdx,
      section: target.section,
      activeSite: target.activeSite,
      searchInput: target.activeTags,
      activeTags: target.activeTags,
      ratingFilter: target.ratingFilter,
      sortOrder: target.sortOrder,
      excludeAi: target.excludeAi,
      antiPromo: target.antiPromo,
      activeCollectionId: target.activeCollectionId,
      favUserIdInput: target.favUserIdInput,
      selectedUids: [],
      scrollRestoreRequest: restore,
    });

    if (target.section === "site_favorites" && get().favPosts.length === 0 && !get().favLoading) {
      if (target.favUserIdInput || get().authStatus?.user_id) {
        void get().loadSiteFavorites(false);
      }
    } else if (target.section === "collections" && target.activeCollectionId !== null) {
      void api
        .listCollectionPosts(target.activeCollectionId)
        .then((collectionPosts) => set({ collectionPosts }))
        .catch(() => {});
    } else if (target.section === "downloads") {
      void get().refreshDownloads();
    } else if (target.section === "history" || target.section === "saved_searches") {
      void get().refreshHistoryAndSaved();
    } else if (target.section === "settings") {
      void get().refreshCacheStats();
    }
  },

  navigateForward: () => {
    const s = get();
    if (s.navIndex < 0 || s.navIndex >= s.navHistory.length - 1) return;

    const history = s.navHistory.slice();
    history[s.navIndex] = {
      ...history[s.navIndex],
      scrollTop: scrollForSection(history[s.navIndex].section),
    };
    const targetIdx = s.navIndex + 1;
    const target = history[targetIdx];
    if (!target) return;

    const restore: ScrollRestoreRequest | null =
      target.section === "feed" ||
      target.section === "site_favorites" ||
      target.section === "collections"
        ? { source: target.section, top: target.scrollTop, nonce: ++scrollRestoreSeq }
        : null;

    if (target.section === "feed") {
      const cached = recentFeedCache.get(
        feedCacheKey(
          target.activeSite,
          target.activeTags,
          target.ratingFilter,
          target.sortOrder,
          target.excludeAi,
          target.antiPromo
        )
      );
      set({
        navHistory: history,
        navIndex: targetIdx,
        lightboxPostUid: null,
        section: "feed",
        activeSite: target.activeSite,
        searchInput: target.activeTags,
        activeTags: target.activeTags,
        ratingFilter: target.ratingFilter,
        sortOrder: target.sortOrder,
        excludeAi: target.excludeAi,
        antiPromo: target.antiPromo,
        activeCollectionId: target.activeCollectionId,
        favUserIdInput: target.favUserIdInput,
        selectedUids: [],
        scrollRestoreRequest: restore,
        ...(cached
          ? {
              posts: cached.posts,
              page: cached.page,
              hasMore: cached.hasMore,
              filteredCount: cached.filteredCount,
              feedLoading: false,
              feedError: null,
              authRequired: false,
            }
          : {}),
      });
      if (!cached) {
        void get().runSearch(target.activeTags, { skipHistory: true });
      }
      return;
    }

    set({
      navHistory: history,
      navIndex: targetIdx,
      lightboxPostUid: null,
      section: target.section,
      activeSite: target.activeSite,
      searchInput: target.activeTags,
      activeTags: target.activeTags,
      ratingFilter: target.ratingFilter,
      sortOrder: target.sortOrder,
      excludeAi: target.excludeAi,
      antiPromo: target.antiPromo,
      activeCollectionId: target.activeCollectionId,
      favUserIdInput: target.favUserIdInput,
      selectedUids: [],
      scrollRestoreRequest: restore,
    });

    if (target.section === "site_favorites" && get().favPosts.length === 0 && !get().favLoading) {
      if (target.favUserIdInput || get().authStatus?.user_id) {
        void get().loadSiteFavorites(false);
      }
    } else if (target.section === "collections" && target.activeCollectionId !== null) {
      void api
        .listCollectionPosts(target.activeCollectionId)
        .then((collectionPosts) => set({ collectionPosts }))
        .catch(() => {});
    } else if (target.section === "downloads") {
      void get().refreshDownloads();
    } else if (target.section === "history" || target.section === "saved_searches") {
      void get().refreshHistoryAndSaved();
    } else if (target.section === "settings") {
      void get().refreshCacheStats();
    }
  },

  setAuthModalOpen: (authModalOpen) => set({ authModalOpen }),
  setCmdkOpen: (cmdkOpen) => set({ cmdkOpen }),
  setOnboardingOpen: (onboardingOpen) => set({ onboardingOpen }),
  feedZenMode: false,
  mobileChromeHidden: false,
  readerImmersive: false,
  readerPrefs: loadReaderPrefs(),
  setFeedZenMode: (feedZenMode) =>
    set({ feedZenMode, mobileChromeHidden: feedZenMode ? true : false }),
  toggleFeedZenMode: () =>
    set((s) => {
      const next = !s.feedZenMode;
      return { feedZenMode: next, mobileChromeHidden: next ? true : false };
    }),
  setMobileChromeHidden: (mobileChromeHidden) =>
    set((s) => (s.mobileChromeHidden === mobileChromeHidden ? s : { mobileChromeHidden })),
  setReaderImmersive: (readerImmersive) =>
    set((s) => (s.readerImmersive === readerImmersive ? s : { readerImmersive })),
  updateReaderPrefs: (patch) =>
    set((s) => {
      const next: ReaderPrefs = { ...s.readerPrefs, ...patch };
      saveReaderPrefs(next);
      return {
        readerPrefs: next,
        ...(patch.mobileFeedAutoHideBars === false && !s.feedZenMode
          ? { mobileChromeHidden: false }
          : {}),
      };
    }),

  showToast: (text, tone = "ok") => {
    const id = ++toastSeq;
    set({ toast: { id, text, tone } });
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
    }
    toastTimer = window.setTimeout(() => {
      if (get().toast?.id === id) {
        set({ toast: null });
      }
    }, 2600);
  },
}));
