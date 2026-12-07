import { Download, FolderHeart, Heart, LayoutGrid, Menu } from "lucide-react";
import { memo } from "react";
import { useShallow } from "zustand/react/shallow";
import { getDict } from "../i18n";
import { useAppStore } from "../store";
import type { NavSection } from "../types";

export const MobileNavBar = memo(function MobileNavBar({
  onOpenDrawer,
  drawerOpen,
  overlayMode = false,
  hidden = false,
}: {
  onOpenDrawer: () => void;
  drawerOpen: boolean;
  overlayMode?: boolean;
  hidden?: boolean;
}) {
  const { section, setSection, language, activeDownloads } = useAppStore(
    useShallow((s) => ({
      section: s.section,
      setSection: s.setSection,
      language: s.settings.language,
      activeDownloads: s.downloads.reduce(
        (acc, d) => acc + (d.status === "queued" || d.status === "downloading" ? 1 : 0),
        0
      ),
    }))
  );

  const t = getDict(language);

  const items: {
    id: NavSection;
    label: string;
    icon: typeof LayoutGrid;
    badge?: number;
  }[] = [
    { id: "feed", label: t.nav.feed, icon: LayoutGrid },
    { id: "site_favorites", label: t.nav.siteFavorites, icon: Heart },
    { id: "collections", label: t.nav.collections, icon: FolderHeart },
    {
      id: "downloads",
      label: t.nav.downloads,
      icon: Download,
      badge: activeDownloads > 0 ? activeDownloads : undefined,
    },
  ];

  const isDrawerSection =
    section === "blacklist" ||
    section === "history" ||
    section === "saved_searches" ||
    section === "settings";

  return (
    <nav
      aria-label={t.nav.sections}
      style={{
        paddingBottom: "max(0.35rem, var(--safe-bottom))",
        paddingLeft: "max(0.5rem, var(--safe-left))",
        paddingRight: "max(0.5rem, var(--safe-right))",
      }}
      className={`bp-feed-bottombar z-30 flex shrink-0 items-center justify-around border-t border-line bg-panel pt-1.5 ${
        overlayMode ? "fixed inset-x-0 bottom-0" : ""
      } ${hidden ? "bp-bar-hidden" : ""}`}
    >
      {items.map((item) => {
        const Icon = item.icon;
        const active = section === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setSection(item.id)}
            aria-current={active ? "page" : undefined}
            className={`relative flex min-h-[44px] min-w-[54px] flex-1 flex-col items-center justify-center gap-0.5 rounded-ctl px-1 py-1 text-[10.5px] font-medium transition-colors ${
              active ? "text-fg" : "text-muted"
            }`}
          >
            <span
              className={`relative flex h-7 w-11 items-center justify-center rounded-pill transition-colors ${
                active ? "bg-active text-fg" : ""
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {item.badge !== undefined && (
                <span className="tnum absolute -right-0.5 -top-0.5 min-w-[16px] rounded-full bg-ok px-1 text-center font-mono text-[9.5px] font-bold leading-4 text-accent-fg">
                  {item.badge}
                </span>
              )}
            </span>
            <span className="max-w-[72px] truncate">{item.label}</span>
          </button>
        );
      })}

      <button
        type="button"
        onClick={onOpenDrawer}
        aria-expanded={drawerOpen}
        aria-controls="bp-mobile-drawer"
        className={`flex min-h-[44px] min-w-[54px] flex-1 flex-col items-center justify-center gap-0.5 rounded-ctl px-1 py-1 text-[10.5px] font-medium transition-colors ${
          isDrawerSection || drawerOpen ? "text-fg" : "text-muted"
        }`}
      >
        <span
          className={`flex h-7 w-11 items-center justify-center rounded-pill transition-colors ${
            isDrawerSection || drawerOpen ? "bg-active text-fg" : ""
          }`}
        >
          <Menu className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="max-w-[72px] truncate">{t.nav.menu}</span>
      </button>
    </nav>
  );
});
