import { AlertTriangle, Check, Info, Loader2 } from "lucide-react";
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ContextMenuHost } from "./components/ContextMenu";
import { LightboxModal } from "./components/LightboxModal";
import { MasonryFeed } from "./components/MasonryFeed";
import { MobileDrawer } from "./components/MobileDrawer";
import { MobileNavBar } from "./components/MobileNavBar";
import { OnboardingModal } from "./components/OnboardingModal";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { getDict } from "./i18n";
import { useIsMobileLayout } from "./lib/platform";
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
    }))
  );

  const isMobileLayout = useIsMobileLayout();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const feedResetKey = `${activeSite}|${activeTags}|${ratingFilter ?? "all"}|${sortOrder}|${excludeAi}|${antiPromo}`;

  const handleLoadMore = useCallback(() => {
    void useAppStore.getState().loadMoreFeed();
  }, []);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    return subscribeSystemTheme(() => useAppStore.getState().settings.theme);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
    <div className="flex h-full flex-col bg-bg text-fg">
      <DownloadPoller />
      <TopBar onOpenDrawer={() => setDrawerOpen(true)} />

      <div
        className={`flex min-h-0 flex-1 flex-col ${
          isMobileLayout ? "gap-0 p-0" : "gap-1.5 p-1.5"
        }`}
      >
        <div className="relative flex min-h-0 flex-1 gap-1.5">
          {!isMobileLayout && <Sidebar />}

          <main
            className={`min-w-0 flex-1 isolate overflow-hidden bg-canvas ${
              isMobileLayout ? "rounded-none" : "rounded-card"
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

        {!isMobileLayout && <StatusFooter />}
      </div>

      {isMobileLayout && (
        <>
          <MobileNavBar onOpenDrawer={() => setDrawerOpen(true)} drawerOpen={drawerOpen} />
          <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
        </>
      )}

      <ModalLayer />
      <ToastHost />
    </div>
  );
}
