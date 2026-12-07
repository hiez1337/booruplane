import {
  Ban,
  Bookmark,
  Clock,
  Download,
  FolderHeart,
  Heart,
  LayoutGrid,
  Settings,
  ShieldCheck,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { getDict } from "../i18n";
import { useAppStore } from "../store";
import type { NavSection } from "../types";

export const MobileDrawer = memo(function MobileDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const {
    sites,
    activeSite,
    setActiveSite,
    section,
    setSection,
    language,
    activeDownloads,
    totalCollectionItems,
    savedSearchesCount,
    blacklistCount,
    authStatus,
    setAuthModalOpen,
  } = useAppStore(
    useShallow((s) => ({
      sites: s.sites,
      activeSite: s.activeSite,
      setActiveSite: s.setActiveSite,
      section: s.section,
      setSection: s.setSection,
      language: s.settings.language,
      activeDownloads: s.downloads.reduce(
        (acc, d) => acc + (d.status === "queued" || d.status === "downloading" ? 1 : 0),
        0
      ),
      totalCollectionItems: s.collections.reduce((acc, c) => acc + c.item_count, 0),
      savedSearchesCount: s.savedSearches.length,
      blacklistCount: s.settings.blacklist_tags.length,
      authStatus: s.authStatus,
      setAuthModalOpen: s.setAuthModalOpen,
    }))
  );

  const t = getDict(language);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const closingRef = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;

  const finalizeClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    closingRef.current = false;
    const dialog = dialogRef.current;
    if (dialog && dialog.open) {
      dialog.close();
    }
    if (openRef.current) {
      onClose();
    }
  }, [onClose]);

  const animateClose = useCallback(() => {
    const dialog = dialogRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !dialog.open) {
      finalizeClose();
      return;
    }
    if (!scroller) {
      finalizeClose();
      return;
    }
    closingRef.current = true;
    scroller.scrollTo({ left: scroller.scrollWidth, behavior: "auto" });
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(finalizeClose, 320);
  }, [finalizeClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const scroller = scrollerRef.current;
    const sheet = sheetRef.current;
    if (!dialog || !scroller || !sheet) return;

    const visibleThreshold = 0.02;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        if (entry.intersectionRatio < visibleThreshold && dialog.open && closingRef.current) {
          finalizeClose();
        } else if (entry.intersectionRatio >= 0.98 && dialog.open) {
          closingRef.current = false;
        }
      },
      { root: scroller, threshold: [visibleThreshold, 0.98] }
    );
    observer.observe(sheet);

    const onScrollEnd = () => {
      if (!dialog.open) return;
      const w = Math.max(1, sheet.offsetWidth);
      if (scroller.scrollLeft >= w * 0.85) {
        finalizeClose();
      }
    };
    scroller.addEventListener("scrollend", onScrollEnd);

    const supportsScrollTimeline =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("animation-timeline: scroll()");

    const onScroll = () => {
      if (supportsScrollTimeline) return;
      const w = Math.max(1, sheet.offsetWidth);
      const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / w));
      dialog.style.setProperty("--drawer-backdrop", String(ratio));
    };
    if (!supportsScrollTimeline) {
      scroller.addEventListener("scroll", onScroll, { passive: true });
    }

    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      observer.disconnect();
      scroller.removeEventListener("scrollend", onScrollEnd);
      if (!supportsScrollTimeline) {
        scroller.removeEventListener("scroll", onScroll);
      }
    };
  }, [finalizeClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !scroller) return;

    let cancelled = false;
    if (open && !dialog.open) {
      closingRef.current = false;
      dialog.showModal();
      const supportsInitialTarget =
        typeof CSS !== "undefined" &&
        typeof CSS.supports === "function" &&
        CSS.supports("scroll-initial-target", "nearest");
      if (!supportsInitialTarget) {
        scroller.scrollTo({ left: scroller.scrollWidth, behavior: "instant" as ScrollBehavior });
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (!cancelled && dialog.open) {
              scroller.scrollTo({ left: 0, behavior: "auto" });
            }
          });
        });
      } else {
        scroller.scrollTo({ left: 0, behavior: "auto" });
      }
    } else if (!open && dialog.open) {
      animateClose();
    }

    return () => {
      cancelled = true;
    };
  }, [open, animateClose]);

  const navItems: {
    id: NavSection;
    label: string;
    icon: typeof LayoutGrid;
    badge?: number;
  }[] = [
    { id: "feed", label: t.nav.feed, icon: LayoutGrid },
    { id: "site_favorites", label: t.nav.siteFavorites, icon: Heart },
    {
      id: "collections",
      label: t.nav.collections,
      icon: FolderHeart,
      badge: totalCollectionItems > 0 ? totalCollectionItems : undefined,
    },
    {
      id: "blacklist",
      label: t.nav.blacklist,
      icon: Ban,
      badge: blacklistCount > 0 ? blacklistCount : undefined,
    },
    {
      id: "downloads",
      label: t.nav.downloads,
      icon: Download,
      badge: activeDownloads > 0 ? activeDownloads : undefined,
    },
    { id: "history", label: t.nav.history, icon: Clock },
    {
      id: "saved_searches",
      label: t.nav.savedSearches,
      icon: Bookmark,
      badge: savedSearchesCount > 0 ? savedSearchesCount : undefined,
    },
    { id: "settings", label: t.nav.settings, icon: Settings },
  ];

  return (
    <dialog
      id="bp-mobile-drawer"
      ref={dialogRef}
      aria-label={t.nav.menu}
      className="bp-drawer"
      onClick={(e) => {
        if (sheetRef.current && !sheetRef.current.contains(e.target as Node)) {
          animateClose();
        }
      }}
      onCancel={(e) => {
        if (e.cancelable) {
          e.preventDefault();
          animateClose();
        }
      }}
    >
      <div ref={scrollerRef} className="bp-drawer-scroller">
        <nav ref={sheetRef} className="bp-drawer-sheet">
          <div className="flex items-center justify-between border-b border-line px-3.5 py-3">
            <div className="flex items-center gap-2">
              <img
                src="/icons/app-icon.png"
                alt=""
                draggable={false}
                className="h-6 w-6 rounded-badge object-contain"
              />
              <span className="text-[14px] font-semibold text-fg">{t.appName}</span>
            </div>
            <button
              type="button"
              autoFocus
              onClick={animateClose}
              aria-label={t.topbar.close}
              className="bp-touch-target flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-raised hover:text-fg"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
            <div>
              <div className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">
                {t.nav.sites}
              </div>
              <div className="space-y-1">
                {sites.map((site) => {
                  const selected = activeSite === site.id;
                  return (
                    <button
                      key={site.id}
                      type="button"
                      onClick={() => {
                        setActiveSite(site.id);
                        animateClose();
                      }}
                      className={`flex min-h-[42px] w-full items-center justify-between gap-2 rounded-ctl px-2.5 py-2 text-left text-[13px] font-medium transition-colors ${
                        selected
                          ? "bg-active text-fg"
                          : site.active
                          ? "text-muted hover:bg-raised hover:text-fg"
                          : "text-faint hover:bg-raised/60"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            site.active
                              ? authStatus?.has_api_key
                                ? "bg-ok"
                                : "bg-warn"
                              : "bg-faint/40"
                          }`}
                        />
                        <span className="truncate">{site.name}</span>
                      </span>
                      {!site.active && (
                        <span className="shrink-0 rounded-xs bg-raised px-1.5 py-0.5 text-[10px] text-faint">
                          {t.nav.planned}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="h-px bg-line" />

            <div>
              <div className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">
                {t.nav.sections}
              </div>
              <div className="space-y-0.5">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSection(item.id);
                        animateClose();
                      }}
                      className={`flex min-h-[42px] w-full items-center justify-between gap-2 rounded-ctl px-2.5 py-2 text-left text-[13px] font-medium transition-colors ${
                        active ? "bg-active text-fg" : "text-muted hover:bg-raised hover:text-fg"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon className={`h-4 w-4 shrink-0 ${active ? "text-fg" : "text-muted"}`} />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge !== undefined && (
                        <span className="tnum shrink-0 rounded-badge bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="border-t border-line p-3">
            <button
              type="button"
              onClick={() => {
                animateClose();
                setAuthModalOpen(true);
              }}
              className="flex min-h-[44px] w-full items-center gap-2.5 rounded-ctl bg-raised px-3 py-2 text-left text-[13px] font-medium text-fg hover:bg-hover"
            >
              <ShieldCheck
                className={`h-4 w-4 shrink-0 ${
                  authStatus?.has_api_key && authStatus?.has_cookies
                    ? "text-ok"
                    : authStatus?.has_api_key
                    ? "text-warn"
                    : "text-faint"
                }`}
              />
              <span className="truncate">
                {authStatus?.has_api_key && authStatus?.user_id
                  ? `Rule34 · ID ${authStatus.user_id}`
                  : t.topbar.authNeeded}
              </span>
            </button>
          </div>
        </nav>
      </div>
    </dialog>
  );
});
