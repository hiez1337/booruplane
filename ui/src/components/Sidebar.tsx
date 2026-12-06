import {
  Ban,
  Bookmark,
  Clock,
  Download,
  FolderHeart,
  Heart,
  LayoutGrid,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { memo } from "react";
import { useShallow } from "zustand/react/shallow";
import { getDict } from "../i18n";
import { useAppStore } from "../store";
import type { NavSection } from "../types";

export const Sidebar = memo(function Sidebar() {
  const {
    sites,
    activeSite,
    setActiveSite,
    section,
    setSection,
    sidebarCollapsed,
    toggleSidebar,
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
      sidebarCollapsed: s.sidebarCollapsed,
      toggleSidebar: s.toggleSidebar,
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
    <aside
      className={`flex shrink-0 flex-col justify-between isolate overflow-hidden rounded-card bg-panel p-2 transition-[width] duration-150 ${
        sidebarCollapsed ? "w-[56px]" : "w-[208px]"
      }`}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        <div>
          {!sidebarCollapsed && (
            <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-faint">
              {t.nav.sites}
            </div>
          )}
          <div className="space-y-0.5">
            {sites.map((site) => {
              const selected = activeSite === site.id;
              return (
                <button
                  key={site.id}
                  type="button"
                  onClick={() => setActiveSite(site.id)}
                  title={`${site.name} — ${site.status_note}`}
                  className={`flex w-full items-center justify-between gap-2 rounded-ctl px-2 py-1.5 text-left text-[12.5px] font-medium transition-colors ${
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
                    {!sidebarCollapsed && <span className="truncate">{site.name}</span>}
                  </span>
                  {!sidebarCollapsed && !site.active && (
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
          {!sidebarCollapsed && (
            <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-faint">
              {t.nav.sections}
            </div>
          )}
          <nav className="space-y-0.5" aria-label={t.nav.sections}>
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={`flex w-full items-center justify-between gap-2 rounded-ctl px-2 py-1.5 text-left text-[12.5px] font-medium transition-colors ${
                    active
                      ? "bg-active text-fg"
                      : "text-muted hover:bg-raised hover:text-fg"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${active ? "text-fg" : "text-muted"}`}
                    />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!sidebarCollapsed && item.badge !== undefined && (
                    <span className="tnum shrink-0 rounded-badge bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      <div className="mt-2 space-y-1 border-t border-line pt-2">
        <button
          type="button"
          onClick={() => setAuthModalOpen(true)}
          title={t.auth.title}
          className="flex w-full items-center gap-2 rounded-ctl px-2 py-1.5 text-left text-[12px] font-medium text-muted transition-colors hover:bg-raised hover:text-fg"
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
          {!sidebarCollapsed && (
            <span className="truncate">
              {authStatus?.has_api_key && authStatus?.has_cookies
                ? t.topbar.authConnected
                : authStatus?.has_api_key
                ? t.topbar.authPartial
                : t.topbar.authNeeded}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={toggleSidebar}
          title={sidebarCollapsed ? t.nav.expandSidebar : t.nav.collapseSidebar}
          aria-label={sidebarCollapsed ? t.nav.expandSidebar : t.nav.collapseSidebar}
          className="flex w-full items-center gap-2 rounded-ctl px-2 py-1.5 text-left text-[12px] text-faint transition-colors hover:bg-raised hover:text-fg"
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="h-4 w-4 shrink-0" />
          ) : (
            <>
              <PanelLeftClose className="h-4 w-4 shrink-0" />
              <span className="truncate">{t.nav.collapseSidebar}</span>
            </>
          )}
        </button>
      </div>
    </aside>
  );
});
