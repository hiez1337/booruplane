import { AlertTriangle, Check, Eye, Info, Loader2 } from "lucide-react";
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "./api";
import { ContextMenuHost } from "./components/ContextMenu";
import { LightboxModal } from "./components/LightboxModal";
import { MasonryFeed } from "./components/MasonryFeed";
import { MobileDrawer } from "./components/MobileDrawer";
import { MobileNavBar } from "./components/MobileNavBar";
import { OnboardingModal } from "./components/OnboardingModal";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { getDict } from "./i18n";
import { useIsMobileLayout, useRuntimeInfo } from "./lib/platform";
import { subscribeSystemTheme } from "./lib/theme";
import { useAppStore } from "./store";

const AuthModal = lazy(() =>
  import("./components/AuthModal").then((m) => ({ default: m.AuthModal }))
);
const BlacklistView = lazy(() =>
  import("./components/BlacklistView").then((m) => ({ default: m.BlacklistView }))
);
const CollectionsView = lazy(() =>
  import("./components/CollectionsView").then((m) => ({ default: m.CollectionsView }))
);
const CommandPalette = lazy(() =>
  import("./components/CommandPalette").then((m) => ({ default: m.CommandPalette }))
);
const DownloadsView = lazy(() =>
  import("./components/DownloadsView").then((m) => ({ default: m.DownloadsView }))
);
const HistoryView = lazy(() =>
  import("./components/HistoryView").then((m) => ({ default: m.HistoryView }))
);
const SettingsView = lazy(() =>
  import("./components/SettingsView").then((m) => ({ default: m.SettingsView }))
);
const SiteFavoritesView = lazy(() =>
  import("./components/SiteFavoritesView").then((m) => ({ default: m.SiteFavoritesView }))
);

function ViewFallback() {
  return (
    <div className="flex h-full items-center justify-center text-muted">
      <Loader2 className="h-5 w-5 animate-spin" />
    </div>
  );
}

/** Isolated download progress poller: prevents 650ms download ticks from re-rendering App or MasonryFeed. */
const DownloadPoller = memo(function DownloadPoller() {
  const hasActiveDownloads = useAppStore((s) =>
    s.downloads.some((d) => d.status === "queued" || d.status === "downloading")
  );
  const refreshDownloads = useAppStore((s) => s.refreshDownloads);

  useEffect(() => {
    if (!hasActiveDownloads) return;
    const id = window.setInterval(() => {
      void refreshDownloads();
    }, 650);
    return () => window.clearInterval(id);
  }, [hasActiveDownloads, refreshDownloads]);

  return null;
});

/** Isolated Popover Top-Layer toast host: prevents toast toggles from re-rendering the feed. */
const ToastHost = memo(function ToastHost() {
  const toast = useAppStore((s) => s.toast);
  const toastRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = toastRef.current;
    if (!toast || !el || typeof el.showPopover !== "function") return;
    try {
      if (el.matches(":popover-open")) el.hidePopover();
      el.showPopover();
    } catch {
      // ignore if unsupported or already transitioning
    }
    return () => {
      try {
        if (el.matches(":popover-open")) el.hidePopover();
      } catch {
        // ignore
      }
    };
  }, [toast]);

  if (!toast) return null;

  return (
    <div
      ref={toastRef}
      {...({ popover: "manual" } as Record<string, string>)}
      role="status"
      aria-live="polite"
      className="bp-popover-toast pointer-events-none fixed bottom-7 right-4 z-[240]"
    >
      <div
        className={`flex items-center gap-2 rounded-pill bg-raised px-3.5 py-2 text-[12px] font-medium text-fg shadow-pop ring-1 ${
          toast.tone === "error"
            ? "ring-danger/40"
            : toast.tone === "warn"
            ? "ring-warn/40"
            : "ring-ok/30"
        }`}
      >
        {toast.tone === "error" ? (
          <AlertTriangle className="h-3.5 w-3.5 text-danger" />
        ) : toast.tone === "warn" ? (
          <Info className="h-3.5 w-3.5 text-warn" />
        ) : (
          <Check className="h-3.5 w-3.5 text-ok" />
        )}
        <span>{toast.text}</span>
      </div>
    </div>
  );
});

const StatusFooter = memo(function StatusFooter() {
  const { activeSite, postsCount, page, language } = useAppStore(
    useShallow((s) => ({
      activeSite: s.activeSite,
      postsCount: s.posts.length,
      page: s.page,
      language: s.settings.language,
    }))
  );
  const t = getDict(language);

  return (
    <footer className="tnum flex h-5 shrink-0 items-center justify-between px-2.5 text-[11px] text-faint">
      <div className="flex items-center gap-3">
        <span className="font-mono uppercase text-muted">{activeSite}</span>
        <span>
          {t.feed.postsLoaded}: <strong className="font-medium text-muted">{postsCount}</strong>
        </span>
        <span>
          {t.feed.pageLabel}: <strong className="font-medium text-muted">{page + 1}</strong>
        </span>
      </div>
      <span>Ctrl+K · Ctrl+F · [ Sidebar</span>
    </footer>
  );
});

const ModalLayer = memo(function ModalLayer() {
  const { authModalOpen, cmdkOpen, onboardingOpen } = useAppStore(
    useShallow((s) => ({
      authModalOpen: s.authModalOpen,
      cmdkOpen: s.cmdkOpen,
      onboardingOpen: s.onboardingOpen,
    }))
  );

  return (
    <>
      <LightboxModal />
      {onboardingOpen && <OnboardingModal />}
      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal />
        </Suspense>
      )}
      {cmdkOpen && (
        <Suspense fallback={null}>
          <CommandPalette />
        </Suspense>
      )}
      <ContextMenuHost />
    </>
  );
});

export default function App() {
  const {
    init,
    section,
    activeSite,
    activeTags,
    ratingFilter,
    sortOrder,
    excludeAi,
    antiPromo,
    posts,
    hasMore,
    feedLoading,
    feedError,
    authRequired,
    filteredCount,
    toggleSidebar,
    feedZenMode,
    setFeedZenMode,
    mobileChromeHidden,
    setMobileChromeHidden,
    lightboxPostUid,
    readerImmersive,
    hideSystemBars,
    language,
  } = useAppStore(
    useShallow((s) => ({
      init: s.init,
      section: s.section,
      activeSite: s.activeSite,
      activeTags: s.activeTags,
      ratingFilter: s.ratingFilter,
      sortOrder: s.sortOrder,
      excludeAi: s.excludeAi,
      antiPromo: s.antiPromo,
      posts: s.posts,
      hasMore: s.hasMore,
      feedLoading: s.feedLoading,
      feedError: s.feedError,
      authRequired: s.authRequired,
      filteredCount: s.filteredCount,
      toggleSidebar: s.toggleSidebar,
      feedZenMode: s.feedZenMode,
      setFeedZenMode: s.setFeedZenMode,
      mobileChromeHidden: s.mobileChromeHidden,
      setMobileChromeHidden: s.setMobileChromeHidden,
      lightboxPostUid: s.lightboxPostUid,
      readerImmersive: s.readerImmersive,
      hideSystemBars: s.readerPrefs.hideSystemBars,
      language: s.settings.language,
    }))
  );

  const t = getDict(language);
  const runtimeInfo = useRuntimeInfo();
  const isMobileLayout = useIsMobileLayout();
  const isMobileLayoutRef = useRef(isMobileLayout);
  isMobileLayoutRef.current = isMobileLayout;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [zenTopPeek, setZenTopPeek] = useState(false);
  const [zenTopFocused, setZenTopFocused] = useState(false);
  const [zenLeftPeek, setZenLeftPeek] = useState(false);
  const zenTopHoveredRef = useRef(false);
  const zenTopRef = useRef<HTMLDivElement>(null);
  const zenLeftRef = useRef<HTMLDivElement>(null);
  const lastBackExitAtRef = useRef(0);
  const edgeSwipeRef = useRef<{ active: boolean; startX: number; startY: number }>({
    active: false,
    startX: 0,
    startY: 0,
  });
  const zenToastShownRef = useRef(false);

  const feedOverlayMobile = isMobileLayout && !feedZenMode && section === "feed";
  const desktopZen = feedZenMode && !isMobileLayout && lightboxPostUid === null;
  const showZenTop = desktopZen && (zenTopPeek || zenTopFocused);
  const showZenLeft = desktopZen && zenLeftPeek;

  useEffect(() => {
    if (!desktopZen) {
      setZenTopPeek(false);
      setZenTopFocused(false);
      setZenLeftPeek(false);
      zenTopHoveredRef.current = false;
    }
  }, [desktopZen]);

  const feedResetKey = `${activeSite}|${activeTags}|${ratingFilter ?? "all"}|${sortOrder}|${excludeAi}|${antiPromo}`;

  const handleLoadMore = useCallback(() => {
    void useAppStore.getState().loadMoreFeed();
  }, []);

  useEffect(() => {
    void init();
  }, [init]);

  // Reset mobile scroll-hidden bars when leaving the feed section
  useEffect(() => {
    if (section !== "feed" && !feedZenMode) {
      setMobileChromeHidden(false);
    }
  }, [section, feedZenMode, setMobileChromeHidden]);

  // Show subtle first-time hint when entering Zen mode so user knows how to exit
  useEffect(() => {
    if (feedZenMode && !zenToastShownRef.current) {
      zenToastShownRef.current = true;
      useAppStore.getState().showToast(t.toast.zenModeHint, "ok");
    }
  }, [feedZenMode, t.toast.zenModeHint]);

  // Unified native mobile immersive status/navigation bar control
  useEffect(() => {
    if (!runtimeInfo.is_mobile) return;
    const wantImmersive =
      hideSystemBars &&
      (lightboxPostUid !== null ? readerImmersive : feedZenMode);
    void api.setMobileImmersiveMode(wantImmersive);
  }, [runtimeInfo.is_mobile, hideSystemBars, lightboxPostUid, readerImmersive, feedZenMode]);

  // Unified Android hardware/gesture Back interceptor (strict overlay -> reader -> history -> double-back exit)
  useEffect(() => {
    if (runtimeInfo.is_mobile) {
      void api.setMobileBackInterceptor(true);
    }
    const onMobileBack = () => {
      const ctxEv = new CustomEvent("bp:close-context-menu", { cancelable: true });
      window.dispatchEvent(ctxEv);
      if (ctxEv.defaultPrevented) return;

      const s = useAppStore.getState();
      if (s.cmdkOpen) {
        s.setCmdkOpen(false);
        return;
      }
      if (s.authModalOpen) {
        s.setAuthModalOpen(false);
        return;
      }
      if (s.onboardingOpen) {
        s.setOnboardingOpen(false);
        return;
      }
      if (drawerOpen) {
        setDrawerOpen(false);
        return;
      }
      if (s.lightboxPostUid !== null) {
        const readerEv = new CustomEvent("bp:reader-back", { cancelable: true });
        window.dispatchEvent(readerEv);
        if (!readerEv.defaultPrevented) {
          s.closeLightbox();
        }
        return;
      }
      if (s.feedZenMode) {
        s.setFeedZenMode(false);
        return;
      }
      if (s.selectMode) {
        s.clearSelection();
        s.toggleSelectMode();
        return;
      }
      if (s.navIndex > 0) {
        s.navigateBack();
        return;
      }
      if (s.section !== "feed") {
        s.setSection("feed");
        return;
      }

      const now = Date.now();
      if (now - lastBackExitAtRef.current < 2000) {
        void api.exitMobileApp();
      } else {
        lastBackExitAtRef.current = now;
        const dict = getDict(s.settings.language);
        s.showToast(dict.toast.backAgainToExit, "warn");
      }
    };

    window.addEventListener("bp:mobile-back", onMobileBack);
    return () => {
      window.removeEventListener("bp:mobile-back", onMobileBack);
    };
  }, [runtimeInfo.is_mobile, drawerOpen]);

  useEffect(() => {
    return subscribeSystemTheme(() => useAppStore.getState().settings.theme);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyF") {
        const s = useAppStore.getState();
        if (s.feedZenMode && !isMobileLayoutRef.current && s.lightboxPostUid === null) {
          e.preventDefault();
          setZenTopPeek(true);
          setZenTopFocused(true);
          requestAnimationFrame(() => {
            const input = zenTopRef.current?.querySelector<HTMLInputElement>("input");
            input?.focus();
            input?.select();
          });
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyK") {
        e.preventDefault();
        const s = useAppStore.getState();
        s.setCmdkOpen(!s.cmdkOpen);
        return;
      }
      if (e.key === "BrowserBack" || (e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowLeft")) {
        e.preventDefault();
        useAppStore.getState().navigateBack();
        return;
      }
      if (e.key === "BrowserForward" || (e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowRight")) {
        e.preventDefault();
        useAppStore.getState().navigateForward();
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const appState = useAppStore.getState();
      if (
        e.code === "KeyH" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        appState.lightboxPostUid === null &&
        !appState.cmdkOpen &&
        !appState.authModalOpen &&
        !appState.onboardingOpen
      ) {
        e.preventDefault();
        appState.toggleFeedZenMode();
        return;
      }
      if (
        e.key === "Escape" &&
        appState.feedZenMode &&
        appState.lightboxPostUid === null &&
        !appState.cmdkOpen &&
        !appState.authModalOpen &&
        !appState.onboardingOpen
      ) {
        e.preventDefault();
        appState.setFeedZenMode(false);
        return;
      }
      if (e.key === "[") {
        toggleSidebar();
      }
    };

    let lastMouseNavAt = 0;
    const triggerMouseNav = (dir: "back" | "forward") => {
      const now = performance.now();
      if (now - lastMouseNavAt < 140) return;
      lastMouseNavAt = now;
      if (dir === "back") useAppStore.getState().navigateBack();
      else useAppStore.getState().navigateForward();
    };

    // Intercept Mouse4 / Mouse5 (XBUTTON1 / XBUTTON2) across WebView2 + Windows drivers
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        e.stopPropagation();
        triggerMouseNav("back");
      } else if (e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
        triggerMouseNav("forward");
      }
    };

    // Fallback sentinel for Windows WM_APPCOMMAND browser back/forward macro bindings
    try {
      window.history.replaceState({ bpGuard: "base" }, "");
      window.history.pushState({ bpGuard: "active" }, "");
    } catch {
      // ignore if restricted
    }
    const onPopState = () => {
      try {
        window.history.pushState({ bpGuard: "active" }, "");
      } catch {
        // ignore
      }
      triggerMouseNav("back");
    };

    window.addEventListener("keydown", onKey, { capture: true });
    window.addEventListener("mousedown", onMouseDown, { capture: true });
    window.addEventListener("mouseup", onMouseUp, { capture: true });
    window.addEventListener("auxclick", onMouseUp, { capture: true });
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("keydown", onKey, { capture: true });
      window.removeEventListener("mousedown", onMouseDown, { capture: true });
      window.removeEventListener("mouseup", onMouseUp, { capture: true });
      window.removeEventListener("auxclick", onMouseUp, { capture: true });
      window.removeEventListener("popstate", onPopState);
    };
  }, [toggleSidebar]);

  return (
    <div
      className="relative flex h-full flex-col bg-bg text-fg"
      onMouseMove={(e) => {
        if (!desktopZen) return;
        if (e.clientY <= 14) {
          if (!zenTopPeek) setZenTopPeek(true);
        } else if (
          zenTopPeek &&
          !zenTopFocused &&
          !zenTopHoveredRef.current &&
          e.clientY > 110 &&
          !zenTopRef.current?.contains(e.target as Node)
        ) {
          setZenTopPeek(false);
        }
        if (e.clientX <= 12 && e.clientY > 44) {
          if (!zenLeftPeek) setZenLeftPeek(true);
        } else if (
          zenLeftPeek &&
          e.clientX > 224 &&
          !zenLeftRef.current?.contains(e.target as Node)
        ) {
          setZenLeftPeek(false);
        }
      }}
      onMouseLeave={() => {
        if (!desktopZen) return;
        zenTopHoveredRef.current = false;
        if (!zenTopFocused) setZenTopPeek(false);
        setZenLeftPeek(false);
      }}
      onTouchStart={(e) => {
        if (!isMobileLayout || drawerOpen || lightboxPostUid !== null || e.touches.length !== 1) {
          edgeSwipeRef.current.active = false;
          return;
        }
        const t0 = e.touches[0];
        edgeSwipeRef.current = {
          active: t0.clientX <= 24,
          startX: t0.clientX,
          startY: t0.clientY,
        };
      }}
      onTouchEnd={(e) => {
        const st = edgeSwipeRef.current;
        edgeSwipeRef.current.active = false;
        if (!st.active || e.changedTouches.length !== 1) return;
        const t0 = e.changedTouches[0];
        const dx = t0.clientX - st.startX;
        const dy = t0.clientY - st.startY;
        if (dx > 72 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          const s = useAppStore.getState();
          if (s.feedZenMode) {
            s.setFeedZenMode(false);
          } else if (s.navIndex > 0) {
            s.navigateBack();
          } else if (s.section !== "feed") {
            s.setSection("feed");
          } else {
            setDrawerOpen(true);
          }
        }
      }}
    >
      <DownloadPoller />
      {!feedZenMode && (
        <TopBar
          onOpenDrawer={() => setDrawerOpen(true)}
          overlayMode={feedOverlayMobile}
          hidden={feedOverlayMobile && mobileChromeHidden}
        />
      )}

      <div
        className={`flex min-h-0 flex-1 flex-col ${
          isMobileLayout || feedZenMode ? "gap-0 p-0" : "gap-1.5 p-1.5"
        }`}
      >
        <div className="relative flex min-h-0 flex-1 gap-1.5">
          {!isMobileLayout && !feedZenMode && <Sidebar />}

          <main
            className={`min-w-0 flex-1 isolate overflow-hidden bg-canvas ${
              isMobileLayout || feedZenMode ? "rounded-none" : "rounded-card"
            }`}
          >
            {section === "feed" && (
              <MasonryFeed
                posts={posts}
                source="feed"
                resetKey={feedResetKey}
                loading={feedLoading}
                hasMore={hasMore}
                onLoadMore={handleLoadMore}
                authRequired={authRequired}
                error={feedError}
                filteredCount={filteredCount}
              />
            )}
            {section !== "feed" && (
              <Suspense fallback={<ViewFallback />}>
                {section === "site_favorites" && <SiteFavoritesView />}
                {section === "collections" && <CollectionsView />}
                {section === "blacklist" && <BlacklistView />}
                {section === "downloads" && <DownloadsView />}
                {section === "history" && <HistoryView mode="history" />}
                {section === "saved_searches" && <HistoryView mode="saved" />}
                {section === "settings" && <SettingsView />}
              </Suspense>
            )}
          </main>
        </div>

        {!isMobileLayout && !feedZenMode && <StatusFooter />}
      </div>

      {isMobileLayout && !feedZenMode && (
        <MobileNavBar
          onOpenDrawer={() => setDrawerOpen(true)}
          drawerOpen={drawerOpen}
          overlayMode={feedOverlayMobile}
          hidden={feedOverlayMobile && mobileChromeHidden}
        />
      )}

      {isMobileLayout && (
        <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
      )}

      {/* Desktop Feed Zen Mode: edge-hover peek overlays for TopBar and Sidebar */}
      {desktopZen && !showZenTop && (
        <div
          aria-hidden="true"
          data-zen-trigger="top"
          onMouseEnter={() => setZenTopPeek(true)}
          className="fixed inset-x-0 top-0 z-30 h-3"
        />
      )}
      {desktopZen && !showZenLeft && (
        <div
          aria-hidden="true"
          data-zen-trigger="left"
          onMouseEnter={() => setZenLeftPeek(true)}
          className="fixed bottom-0 left-0 top-12 z-30 w-3"
        />
      )}
      {showZenTop && (
        <div
          ref={zenTopRef}
          data-zen-peek="top"
          onMouseEnter={() => {
            zenTopHoveredRef.current = true;
            setZenTopPeek(true);
          }}
          onMouseLeave={() => {
            zenTopHoveredRef.current = false;
            if (!zenTopFocused) setZenTopPeek(false);
          }}
          onFocusCapture={(e) => {
            if (
              e.target instanceof HTMLInputElement ||
              e.target instanceof HTMLTextAreaElement ||
              e.target instanceof HTMLSelectElement
            ) {
              setZenTopFocused(true);
            }
          }}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setZenTopFocused(false);
              if (!zenTopHoveredRef.current) setZenTopPeek(false);
            }
          }}
          className="fixed inset-x-0 top-0 z-40 shadow-pop"
        >
          <TopBar onOpenDrawer={() => setDrawerOpen(true)} />
        </div>
      )}
      {showZenLeft && (
        <div
          ref={zenLeftRef}
          data-zen-peek="left"
          style={{ top: showZenTop ? "94px" : "6px" }}
          onMouseEnter={() => setZenLeftPeek(true)}
          onMouseLeave={() => setZenLeftPeek(false)}
          className="fixed bottom-1.5 left-1.5 z-[35] flex shadow-pop"
        >
          <Sidebar />
        </div>
      )}

      {/* Subtle corner restore button when Feed Zen Mode hides all UI */}
      {feedZenMode && (
        <button
          type="button"
          onClick={() => setFeedZenMode(false)}
          aria-label={t.topbar.exitZenMode}
          title={`${t.topbar.exitZenMode} (H / Esc)`}
          style={
            isMobileLayout
              ? {
                  bottom: "max(1rem, var(--safe-bottom))",
                  right: "max(1rem, var(--safe-right))",
                }
              : undefined
          }
          className="fixed bottom-4 right-4 z-40 flex h-10 w-10 items-center justify-center rounded-full border border-line-strong bg-panel/75 text-fg opacity-45 shadow-pop transition-opacity hover:opacity-100 focus-visible:opacity-100"
        >
          <Eye className="h-4 w-4" />
        </button>
      )}

      <ModalLayer />
      <ToastHost />
    </div>
  );
}
