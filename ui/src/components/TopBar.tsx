import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  BookmarkPlus,
  BotOff,
  CheckSquare,
  Columns3,
  Copy,
  Download,
  EyeOff,
  Grid2x2,
  KeyRound,
  LayoutGrid,
  Menu,
  Minus,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import { isMobilePlatform, useIsMobileLayout } from "../lib/platform";
import { isTauriEnv } from "../lib/url";
import { useAppStore } from "../store";
import type { Rating, SortOrder, TagCategory, TagSuggestion } from "../types";

function tagCategoryColor(cat: TagCategory): string {
  switch (cat) {
    case "artist":
      return "text-tag-artist";
    case "character":
      return "text-tag-character";
    case "copyright":
      return "text-tag-copyright";
    case "meta":
      return "text-tag-meta";
    default:
      return "text-tag-general";
  }
}

export const TopBar = memo(function TopBar({
  onOpenDrawer,
  overlayMode = false,
  hidden = false,
}: {
  onOpenDrawer?: () => void;
  overlayMode?: boolean;
  hidden?: boolean;
}) {
  const {
    activeSite,
    searchInput,
    setSearchInput,
    runSearch,
    ratingFilter,
    setRatingFilter,
    sortOrder,
    setSortOrder,
    excludeAi,
    setExcludeAi,
    antiPromo,
    setAntiPromo,
    layoutMode,
    setLayoutMode,
    columns,
    setColumns,
    selectMode,
    toggleSelectMode,
    selectedCount,
    feedLoading,
    authStatus,
    setAuthModalOpen,
    setCmdkOpen,
    setSection,
    activeDownloadCount,
    saveCurrentSearch,
    language,
    canGoBack,
    canGoForward,
    navigateBack,
    navigateForward,
    toggleFeedZenMode,
    openLightbox,
    firstFeedPostUid,
  } = useAppStore(
    useShallow((s) => ({
      activeSite: s.activeSite,
      searchInput: s.searchInput,
      setSearchInput: s.setSearchInput,
      runSearch: s.runSearch,
      ratingFilter: s.ratingFilter,
      setRatingFilter: s.setRatingFilter,
      sortOrder: s.sortOrder,
      setSortOrder: s.setSortOrder,
      excludeAi: s.excludeAi,
      setExcludeAi: s.setExcludeAi,
      antiPromo: s.antiPromo,
      setAntiPromo: s.setAntiPromo,
      layoutMode: s.layoutMode,
      setLayoutMode: s.setLayoutMode,
      columns: s.columns,
      setColumns: s.setColumns,
      selectMode: s.selectMode,
      toggleSelectMode: s.toggleSelectMode,
      selectedCount: s.selectedUids.length,
      feedLoading: s.feedLoading,
      authStatus: s.authStatus,
      setAuthModalOpen: s.setAuthModalOpen,
      setCmdkOpen: s.setCmdkOpen,
      setSection: s.setSection,
      activeDownloadCount: s.downloads.reduce(
        (acc, d) => acc + (d.status === "queued" || d.status === "downloading" ? 1 : 0),
        0
      ),
      saveCurrentSearch: s.saveCurrentSearch,
      language: s.settings.language,
      canGoBack: s.navIndex > 0 || s.lightboxPostUid !== null,
      canGoForward: s.navIndex >= 0 && s.navIndex < s.navHistory.length - 1,
      navigateBack: s.navigateBack,
      navigateForward: s.navigateForward,
      toggleFeedZenMode: s.toggleFeedZenMode,
      openLightbox: s.openLightbox,
      firstFeedPostUid:
        s.section === "site_favorites"
          ? s.favPosts[0]?.uid ?? null
          : s.section === "collections"
            ? s.collectionPosts[0]?.uid ?? null
            : s.posts[0]?.uid ?? null,
    }))
  );

  const t = getDict(language);
  const inputRef = useRef<HTMLInputElement>(null);
  const acBoxRef = useRef<HTMLDivElement>(null);
  const [maximized, setMaximized] = useState(false);
  const [suggestions, setSuggestions] = useState<TagSuggestion[]>([]);
  const [acOpen, setAcOpen] = useState(false);
  const [acIndex, setAcIndex] = useState(0);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const tauriMode = isTauriEnv();
  const nativeMobile = isMobilePlatform();
  const isMobileLayout = useIsMobileLayout();

  useEffect(() => {
    if (!tauriMode || nativeMobile) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    const win = getCurrentWindow();

    void win
      .isMaximized()
      .then((v) => {
        if (alive) setMaximized(v);
      })
      .catch(() => {});

    void win
      .onResized(async () => {
        try {
          const v = await win.isMaximized();
          if (alive) setMaximized(v);
        } catch {
          // ignore
        }
      })
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      alive = false;
      unlisten?.();
    };
  }, [tauriMode, nativeMobile]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyF") {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Debounced live autocomplete for the last token being typed
  useEffect(() => {
    const trimmed = searchInput;
    const match = /(?:^|\s)([^\s]+)$/.exec(trimmed);
    const token = match?.[1] ?? "";
    const bare = token.replace(/^-+/, "");

    if (!acOpen || bare.length < 2) {
      setSuggestions([]);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api
        .autocompleteTags(activeSite, token)
        .then((list) => {
          if (!cancelled) {
            setSuggestions(list.slice(0, 14));
            setAcIndex(0);
          }
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchInput, activeSite, acOpen]);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (
        acBoxRef.current &&
        !acBoxRef.current.contains(e.target as Node) &&
        e.target !== inputRef.current
      ) {
        setAcOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, []);

  const applySuggestion = (sug: TagSuggestion) => {
    const replaced = searchInput.replace(/([^\s]+)$/, () => `${sug.value} `);
    setSearchInput(replaced);
    setSuggestions([]);
    setAcOpen(false);
    inputRef.current?.focus();
  };

  const ratings: { id: Rating | null; label: string }[] = [
    { id: null, label: t.topbar.ratingAll },
    { id: "safe", label: t.topbar.ratingSafe },
    { id: "questionable", label: t.topbar.ratingQuestionable },
    { id: "explicit", label: t.topbar.ratingExplicit },
  ];

  const sorts: { id: SortOrder; label: string }[] = [
    { id: "newest", label: t.topbar.sortNewest },
    { id: "score", label: t.topbar.sortScore },
    { id: "updated", label: t.topbar.sortUpdated },
    { id: "random", label: t.topbar.sortRandom },
  ];

  const hasActiveMobileFilters =
    ratingFilter !== null || sortOrder !== "newest" || excludeAi || !antiPromo || selectMode;

  return (
    <header
      style={
        isMobileLayout
          ? {
              paddingTop: "var(--safe-top)",
              paddingLeft: "var(--safe-left)",
              paddingRight: "var(--safe-right)",
            }
          : undefined
      }
      className={`bp-feed-topbar z-30 shrink-0 isolate overflow-visible bg-panel ${
        overlayMode
          ? "fixed inset-x-0 top-0 border-b border-line"
          : "relative rounded-b-card"
      } ${hidden && !mobileFiltersOpen ? "bp-bar-hidden" : ""}`}
    >
      {/* Row 1: Brand + Search + Window Controls */}
      <div
        className={`flex items-center justify-between ${
          isMobileLayout ? "min-h-[52px] gap-1.5 px-2.5 py-1.5" : "h-11 gap-2.5 pl-3 pr-2.5"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {isMobileLayout ? (
            <button
              type="button"
              onClick={onOpenDrawer}
              aria-label={t.nav.menu}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl bg-raised text-fg hover:bg-hover"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <>
              <div
                data-tauri-drag-region
                className="flex h-full shrink-0 cursor-default select-none items-center gap-2 pr-1"
              >
                <img
                  src="/icons/app-icon.png"
                  alt=""
                  data-tauri-drag-region
                  draggable={false}
                  className="pointer-events-none h-6 w-6 shrink-0 rounded-badge object-contain"
                />
                <span
                  data-tauri-drag-region
                  className="whitespace-nowrap text-[13.5px] font-semibold tracking-tight text-fg"
                >
                  {t.appName}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  disabled={!canGoBack}
                  onClick={navigateBack}
                  title={t.topbar.navBack}
                  aria-label={t.topbar.navBack}
                  className="flex h-7 w-7 items-center justify-center rounded-ctl text-muted transition-colors hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-30"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canGoForward}
                  onClick={navigateForward}
                  title={t.topbar.navForward}
                  aria-label={t.topbar.navForward}
                  className="flex h-7 w-7 items-center justify-center rounded-ctl text-muted transition-colors hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-30"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}

          <div
            className={`relative flex ${
              isMobileLayout ? "min-w-0 flex-1" : "min-w-[200px] max-w-xl flex-[7]"
            }`}
          >
            <div
              className={`flex w-full items-center gap-1.5 rounded-ctl bg-canvas px-2.5 transition-colors focus-within:bg-raised ${
                isMobileLayout ? "h-9" : "h-8"
              }`}
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-faint" />
              <input
                ref={inputRef}
                value={searchInput}
                onFocus={() => setAcOpen(true)}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  setAcOpen(true);
                }}
                onKeyDown={(e) => {
                  if (acOpen && suggestions.length > 0) {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setAcIndex((i) => (i + 1) % suggestions.length);
                      return;
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setAcIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
                      return;
                    }
                    if (e.key === "Tab") {
                      e.preventDefault();
                      applySuggestion(suggestions[acIndex] ?? suggestions[0]);
                      return;
                    }
                  }
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setAcOpen(false);
                    inputRef.current?.blur();
                    void runSearch();
                  } else if (e.key === "Escape") {
                    if (acOpen && suggestions.length > 0) {
                      setAcOpen(false);
                    } else if (searchInput) {
                      setSearchInput("");
                      void runSearch("");
                    }
                  }
                }}
                placeholder={
                  isMobileLayout ? t.topbar.searchPlaceholderCompact : t.topbar.searchPlaceholder
                }
                className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] text-fg placeholder:font-sans placeholder:text-faint focus:outline-none"
              />
              {searchInput && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const label = searchInput.trim().slice(0, 40);
                      if (label) void saveCurrentSearch(label, searchInput.trim());
                    }}
                    title={t.topbar.saveSearch}
                    aria-label={t.topbar.saveSearch}
                    className="shrink-0 rounded-badge p-1 text-faint transition-colors hover:bg-hover hover:text-fg"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput("");
                      void runSearch("");
                    }}
                    title={t.topbar.searchClear}
                    aria-label={t.topbar.searchClear}
                    className="shrink-0 rounded-badge p-0.5 text-faint hover:bg-hover hover:text-fg"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
              {!isMobileLayout && (
                <button
                  type="button"
                  onClick={() => setCmdkOpen(true)}
                  title="Ctrl+K"
                  className="shrink-0 rounded-badge bg-raised px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted transition-colors hover:bg-hover hover:text-fg"
                >
                  Ctrl+K
                </button>
              )}
            </div>

            {acOpen && suggestions.length > 0 && (
              <div
                ref={acBoxRef}
                role="listbox"
                className="absolute left-0 right-0 top-[40px] z-50 max-h-[300px] overflow-y-auto rounded-card border border-line-strong bg-panel p-1.5 shadow-pop"
              >
                {suggestions.map((sug, idx) => (
                  <button
                    key={sug.value}
                    type="button"
                    role="option"
                    aria-selected={idx === acIndex}
                    onMouseEnter={() => setAcIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applySuggestion(sug);
                    }}
                    className={`flex min-h-[36px] w-full items-center justify-between gap-2 rounded-ctl px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                      idx === acIndex ? "bg-hover text-fg" : "text-fg/90 hover:bg-hover/60"
                    }`}
                  >
                    <span className={`truncate font-mono ${tagCategoryColor(sug.category)}`}>
                      {sug.value}
                    </span>
                    <span className="tnum shrink-0 font-mono text-[11px] text-faint">
                      {sug.count !== null ? sug.count.toLocaleString() : sug.category}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {!isMobileLayout && (
            <div data-tauri-drag-region className="hidden h-9 min-w-[12px] flex-1 sm:block" />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isMobileLayout ? (
            <button
              type="button"
              onClick={() => setMobileFiltersOpen((v) => !v)}
              aria-expanded={mobileFiltersOpen}
              aria-label={t.topbar.filters}
              title={t.topbar.filters}
              className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl transition-colors ${
                mobileFiltersOpen || hasActiveMobileFilters
                  ? "bg-active text-fg"
                  : "bg-raised text-muted hover:bg-hover hover:text-fg"
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              {hasActiveMobileFilters && (
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-ok" />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSection("downloads")}
              className="tnum flex h-8 shrink-0 items-center gap-1.5 rounded-ctl bg-raised px-2.5 text-[12px] font-medium text-muted transition-colors hover:bg-hover hover:text-fg"
              title={t.nav.downloads}
            >
              <Download
                className={`h-3.5 w-3.5 ${activeDownloadCount > 0 ? "text-ok animate-pulse" : ""}`}
              />
              {activeDownloadCount > 0 && <span>{activeDownloadCount}</span>}
            </button>
          )}

          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className={`flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-ctl bg-raised text-[12px] font-medium text-muted transition-colors hover:bg-hover hover:text-fg ${
              isMobileLayout ? "h-9 w-9" : "h-8 px-2.5"
            }`}
            title={t.auth.title}
            aria-label={t.auth.title}
          >
            <KeyRound
              className={`h-3.5 w-3.5 ${
                authStatus?.has_api_key && authStatus?.user_id && authStatus?.has_cookies
                  ? "text-ok"
                  : authStatus?.has_api_key && authStatus?.user_id
                  ? "text-warn"
                  : "text-faint"
              }`}
            />
            {!isMobileLayout && (
              <span className="hidden md:inline">
                {authStatus?.has_api_key && authStatus?.user_id
                  ? `ID ${authStatus.user_id}`
                  : t.topbar.authNeeded}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => void runSearch()}
            disabled={feedLoading}
            className={`flex shrink-0 items-center justify-center gap-1.5 rounded-ctl bg-raised text-[12px] font-medium text-fg transition-colors hover:bg-hover disabled:opacity-50 ${
              isMobileLayout ? "h-9 w-9" : "h-8 px-2.5"
            }`}
            title={t.topbar.refresh}
            aria-label={t.topbar.refresh}
          >
            <RefreshCw className={`h-3.5 w-3.5 text-muted ${feedLoading ? "animate-spin" : ""}`} />
          </button>

          <button
            type="button"
            onClick={toggleFeedZenMode}
            className={`flex shrink-0 items-center justify-center rounded-ctl bg-raised text-muted transition-colors hover:bg-hover hover:text-fg ${
              isMobileLayout ? "h-9 w-9" : "h-8 w-8"
            }`}
            title={t.topbar.zenMode}
            aria-label={t.topbar.zenMode}
          >
            <EyeOff className="h-3.5 w-3.5" />
          </button>

          {!isMobileLayout && !nativeMobile && (
            <div className="ml-1 flex shrink-0 items-center gap-0.5 pl-1">
              <button
                type="button"
                onClick={() => tauriMode && void getCurrentWindow().minimize()}
                title={t.topbar.minimize}
                aria-label={t.topbar.minimize}
                className="flex h-7 w-7 items-center justify-center rounded-badge text-muted transition-colors hover:bg-raised hover:text-fg"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => tauriMode && void getCurrentWindow().toggleMaximize()}
                title={maximized ? t.topbar.restore : t.topbar.maximize}
                aria-label={maximized ? t.topbar.restore : t.topbar.maximize}
                className="flex h-7 w-7 items-center justify-center rounded-badge text-muted transition-colors hover:bg-raised hover:text-fg"
              >
                {maximized ? (
                  <Copy className="h-3 w-3 -scale-x-100" />
                ) : (
                  <Square className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                onClick={() => tauriMode && void getCurrentWindow().close()}
                title={t.topbar.close}
                aria-label={t.topbar.close}
                className="flex h-7 w-7 items-center justify-center rounded-badge text-muted transition-colors hover:bg-danger/20 hover:text-danger"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Compact Filter & View Strip (always visible on desktop, collapsible on mobile) */}
      {(!isMobileLayout || mobileFiltersOpen) && (
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 border-t border-line/60 bg-canvas/60 px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Rating segmented control */}
            <div className="flex items-center rounded-ctl bg-canvas p-0.5 text-[11.5px]">
              {ratings.map((r) => (
                <button
                  key={r.id ?? "all"}
                  type="button"
                  onClick={() => setRatingFilter(r.id)}
                  className={`rounded-pill px-2 py-0.5 font-medium transition-colors ${
                    ratingFilter === r.id
                      ? "bg-active text-fg"
                      : "text-muted hover:text-fg"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            {/* Sort segmented control */}
            <div className="flex items-center rounded-ctl bg-canvas p-0.5 text-[11.5px]">
              {sorts.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSortOrder(s.id)}
                  className={`rounded-pill px-2 py-0.5 font-medium transition-colors ${
                    sortOrder === s.id
                      ? "bg-active text-fg"
                      : "text-muted hover:text-fg"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setExcludeAi(!excludeAi)}
              className={`flex items-center gap-1 rounded-pill px-2 py-1 text-[11.5px] font-medium transition-colors ${
                excludeAi
                  ? "bg-active text-fg"
                  : "text-muted hover:bg-raised hover:text-fg"
              }`}
            >
              <BotOff className={`h-3.5 w-3.5 ${excludeAi ? "text-ok" : "text-faint"}`} />
              <span>{t.topbar.excludeAi}</span>
            </button>

            <button
              type="button"
              onClick={() => setAntiPromo(!antiPromo)}
              className={`flex items-center gap-1 rounded-pill px-2 py-1 text-[11.5px] font-medium transition-colors ${
                antiPromo
                  ? "bg-active text-fg"
                  : "text-muted hover:bg-raised hover:text-fg"
              }`}
            >
              <ShieldAlert className={`h-3.5 w-3.5 ${antiPromo ? "text-ok" : "text-faint"}`} />
              <span>{t.topbar.antiPromo}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {firstFeedPostUid && (
              <button
                type="button"
                onClick={() => {
                  const sec = useAppStore.getState().section;
                  const src =
                    sec === "site_favorites"
                      ? "site_favorites"
                      : sec === "collections"
                        ? "collections"
                        : "feed";
                  setMobileFiltersOpen(false);
                  openLightbox(firstFeedPostUid, src);
                }}
                title={t.topbar.openReader}
                className="flex items-center gap-1 rounded-pill bg-raised px-2.5 py-1 text-[11.5px] font-medium text-fg transition-colors hover:bg-hover"
              >
                <BookOpen className="h-3.5 w-3.5 text-muted" />
                <span>{t.topbar.openReader}</span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleSelectMode}
              className={`tnum flex items-center gap-1 rounded-pill px-2 py-1 text-[11.5px] font-medium transition-colors ${
                selectMode
                  ? "bg-active text-fg"
                  : "text-muted hover:bg-raised hover:text-fg"
              }`}
            >
              <CheckSquare className={`h-3.5 w-3.5 ${selectMode ? "text-ok" : "text-faint"}`} />
              <span>
                {t.topbar.selectMode}
                {selectedCount > 0 ? ` (${selectedCount})` : ""}
              </span>
            </button>

            {/* Layout switch */}
            <div className="flex items-center rounded-ctl bg-canvas p-0.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => setLayoutMode("masonry")}
                title={t.topbar.masonry}
                className={`flex items-center gap-1 rounded-pill px-2 py-0.5 transition-colors ${
                  layoutMode === "masonry" ? "bg-active font-medium text-fg" : "text-muted hover:text-fg"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">{t.topbar.masonry}</span>
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode("grid")}
                title={t.topbar.grid}
                className={`flex items-center gap-1 rounded-pill px-2 py-0.5 transition-colors ${
                  layoutMode === "grid" ? "bg-active font-medium text-fg" : "text-muted hover:text-fg"
                }`}
              >
                <Grid2x2 className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">{t.topbar.grid}</span>
              </button>
            </div>

            {/* Column count stepper */}
            <div
              className="tnum flex items-center gap-1 rounded-ctl bg-canvas px-1.5 py-0.5 text-[11.5px] text-muted"
              title={t.topbar.columns}
            >
              <Columns3 className="h-3.5 w-3.5 text-faint" />
              <button
                type="button"
                onClick={() => setColumns(columns - 1)}
                disabled={columns <= (isMobileLayout ? 1 : 2)}
                className="rounded-xs px-1 text-muted hover:bg-raised hover:text-fg disabled:opacity-35"
              >
                −
              </button>
              <span className="w-3 text-center font-mono text-fg">{columns}</span>
              <button
                type="button"
                onClick={() => setColumns(columns + 1)}
                disabled={columns >= (isMobileLayout ? 4 : 8)}
                className="rounded-xs px-1 text-muted hover:bg-raised hover:text-fg disabled:opacity-35"
              >
                +
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
});
