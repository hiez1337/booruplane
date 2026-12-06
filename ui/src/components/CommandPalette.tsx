import {
  Ban,
  Bookmark,
  BookOpen,
  BotOff,
  Clock,
  Download,
  FolderHeart,
  Heart,
  KeyRound,
  Languages,
  LayoutGrid,
  Moon,
  Play,
  Settings,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import { useAppStore } from "../store";
import { ModalDialog } from "./ModalDialog";

interface PaletteItem {
  id: string;
  group: string;
  keywords: string;
  left: ReactNode;
  right?: ReactNode;
  onSelect: () => void;
}

export function CommandPalette() {
  const {
    cmdkOpen,
    setCmdkOpen,
    setSection,
    setAuthModalOpen,
    setOnboardingOpen,
    layoutMode,
    setLayoutMode,
    settings,
    saveSettings,
    antiPromo,
    setAntiPromo,
    excludeAi,
    setExcludeAi,
    clearCache,
    savedSearches,
    searchHistory,
    runSearch,
  } = useAppStore(
    useShallow((s) => ({
      cmdkOpen: s.cmdkOpen,
      setCmdkOpen: s.setCmdkOpen,
      setSection: s.setSection,
      setAuthModalOpen: s.setAuthModalOpen,
      setOnboardingOpen: s.setOnboardingOpen,
      layoutMode: s.layoutMode,
      setLayoutMode: s.setLayoutMode,
      settings: s.settings,
      saveSettings: s.saveSettings,
      antiPromo: s.antiPromo,
      setAntiPromo: s.setAntiPromo,
      excludeAi: s.excludeAi,
      setExcludeAi: s.setExcludeAi,
      clearCache: s.clearCache,
      savedSearches: s.savedSearches,
      searchHistory: s.searchHistory,
      runSearch: s.runSearch,
    }))
  );

  const t = getDict(settings.language);
  const titleId = useId();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const close = () => setCmdkOpen(false);

  useEffect(() => {
    if (cmdkOpen) {
      setQuery("");
      setActiveIndex(0);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [cmdkOpen]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];

    const navEntries = [
      { id: "feed", label: t.nav.feed, icon: LayoutGrid },
      { id: "site_favorites", label: t.nav.siteFavorites, icon: Heart },
      { id: "collections", label: t.nav.collections, icon: FolderHeart },
      { id: "blacklist", label: t.nav.blacklist, icon: Ban },
      { id: "downloads", label: t.nav.downloads, icon: Download },
      { id: "history", label: t.nav.history, icon: Clock },
      { id: "saved_searches", label: t.nav.savedSearches, icon: Bookmark },
      { id: "settings", label: t.nav.settings, icon: Settings },
    ] as const;

    for (const nav of navEntries) {
      const Icon = nav.icon;
      items.push({
        id: `nav-${nav.id}`,
        group: t.cmdk.groupNavigation,
        keywords: `nav ${nav.id} ${nav.label}`,
        left: (
          <span className="flex items-center gap-2 text-[12.5px]">
            <Icon className="h-3.5 w-3.5 text-muted" />
            <span>{nav.label}</span>
          </span>
        ),
        onSelect: () => {
          setSection(nav.id);
          close();
        },
      });
    }

    items.push(
      {
        id: "act-login",
        group: t.cmdk.groupActions,
        keywords: t.cmdk.actionLogin,
        left: (
          <span className="flex items-center gap-2 text-[12.5px]">
            <KeyRound className="h-3.5 w-3.5 text-ok" />
            <span>{t.cmdk.actionLogin}</span>
          </span>
        ),
        onSelect: () => {
          void api.openLoginWindow(false);
          close();
        },
      },
      {
        id: "act-auth-modal",
        group: t.cmdk.groupActions,
        keywords: t.cmdk.actionAuthModal,
        left: (
          <span className="flex items-center gap-2 text-[12.5px]">
            <KeyRound className="h-3.5 w-3.5 text-muted" />
            <span>{t.cmdk.actionAuthModal}</span>
          </span>
        ),
        onSelect: () => {
          setAuthModalOpen(true);
          close();
        },
      },
      {
        id: "act-layout",
        group: t.cmdk.groupActions,
        keywords: `${t.cmdk.actionToggleLayout} ${layoutMode}`,
        left: (
          <span className="flex items-center gap-2 text-[12.5px]">
            <LayoutGrid className="h-3.5 w-3.5 text-muted" />
            <span>{t.cmdk.actionToggleLayout}</span>
          </span>
        ),
        right: <span className="font-mono text-[11px] text-faint">{layoutMode}</span>,
        onSelect: () => {
          setLayoutMode(layoutMode === "masonry" ? "grid" : "masonry");
          close();
        },
      },
      {
        id: "act-theme",
        group: t.cmdk.groupActions,
        keywords: `${t.cmdk.actionToggleTheme} ${settings.theme}`,
        left: (
          <span className="flex items-center gap-2 text-[12.5px]">
            <Moon className="h-3.5 w-3.5 text-muted" />
            <span>{t.cmdk.actionToggleTheme}</span>
          </span>
        ),
        right: <span className="font-mono text-[11px] text-faint">{settings.theme}</span>,
        onSelect: () => {
          const nextTheme = settings.theme === "dark" ? "light" : "dark";
          void saveSettings({ ...settings, theme: nextTheme });
          close();
        },
      },
      {
        id: "act-lang",
        group: t.cmdk.groupActions,
        keywords: `${t.cmdk.actionToggleLang} ${settings.language}`,
        left: (
          <span className="flex items-center gap-2 text-[12.5px]">
            <Languages className="h-3.5 w-3.5 text-muted" />
            <span>{t.cmdk.actionToggleLang}</span>
          </span>
        ),
        right: (
          <span className="font-mono text-[11px] uppercase text-faint">{settings.language}</span>
        ),
        onSelect: () => {
          const nextLang = settings.language === "ru" ? "en" : "ru";
          void saveSettings({ ...settings, language: nextLang });
          close();
        },
      },
      {
        id: "act-antipromo",
        group: t.cmdk.groupActions,
        keywords: t.cmdk.actionToggleAntiPromo,
        left: (
          <span className="flex items-center gap-2 text-[12.5px]">
            <ShieldAlert className="h-3.5 w-3.5 text-muted" />
            <span>{t.cmdk.actionToggleAntiPromo}</span>
          </span>
        ),
        right: (
          <span className="font-mono text-[11px] text-faint">{antiPromo ? "ON" : "OFF"}</span>
        ),
        onSelect: () => {
          setAntiPromo(!antiPromo);
          close();
        },
      },
      {
        id: "act-ai",
        group: t.cmdk.groupActions,
        keywords: t.cmdk.actionToggleAi,
        left: (
          <span className="flex items-center gap-2 text-[12.5px]">
            <BotOff className="h-3.5 w-3.5 text-muted" />
            <span>{t.cmdk.actionToggleAi}</span>
          </span>
        ),
        right: (
          <span className="font-mono text-[11px] text-faint">{excludeAi ? "ON" : "OFF"}</span>
        ),
        onSelect: () => {
          setExcludeAi(!excludeAi);
          close();
        },
      },
      {
        id: "act-hover-video",
        group: t.cmdk.groupActions,
        keywords: `${t.cmdk.actionToggleHoverVideo} hover video mp4`,
        left: (
          <span className="flex items-center gap-2 text-[12.5px]">
            <Play className="h-3.5 w-3.5 text-muted" />
            <span>{t.cmdk.actionToggleHoverVideo}</span>
          </span>
        ),
        right: (
          <span className="font-mono text-[11px] text-faint">
            {settings.hover_video_preview ? "ON" : "OFF"}
          </span>
        ),
        onSelect: () => {
          void saveSettings({
            ...settings,
            hover_video_preview: !settings.hover_video_preview,
          });
          close();
        },
      },
      {
        id: "act-onboarding",
        group: t.cmdk.groupActions,
        keywords: t.cmdk.actionShowOnboarding,
        left: (
          <span className="flex items-center gap-2 text-[12.5px]">
            <BookOpen className="h-3.5 w-3.5 text-muted" />
            <span>{t.cmdk.actionShowOnboarding}</span>
          </span>
        ),
        onSelect: () => {
          close();
          setOnboardingOpen(true);
        },
      },
      {
        id: "act-clear-cache",
        group: t.cmdk.groupActions,
        keywords: t.cmdk.actionClearCache,
        left: (
          <span className="flex items-center gap-2 text-[12.5px]">
            <Trash2 className="h-3.5 w-3.5 text-danger" />
            <span>{t.cmdk.actionClearCache}</span>
          </span>
        ),
        onSelect: () => {
          void clearCache();
          close();
        },
      }
    );

    for (const item of savedSearches) {
      items.push({
        id: `saved-${item.id}`,
        group: t.cmdk.groupSaved,
        keywords: `saved ${item.name} ${item.tags}`,
        left: <span className="truncate text-[12.5px]">{item.name}</span>,
        right: (
          <span className="max-w-[240px] truncate font-mono text-[11px] text-faint">
            {item.tags}
          </span>
        ),
        onSelect: () => {
          void runSearch(item.tags);
          close();
        },
      });
    }

    for (const item of searchHistory.slice(0, 8)) {
      items.push({
        id: `hist-${item.id}`,
        group: t.cmdk.groupRecent,
        keywords: `history ${item.tags}`,
        left: <span className="truncate font-mono text-[12px] text-fg">{item.tags}</span>,
        onSelect: () => {
          void runSearch(item.tags);
          close();
        },
      });
    }

    return items;
  }, [
    t,
    layoutMode,
    settings,
    antiPromo,
    excludeAi,
    savedSearches,
    searchHistory,
    setSection,
    setAuthModalOpen,
    setLayoutMode,
    saveSettings,
    setAntiPromo,
    setExcludeAi,
    setOnboardingOpen,
    clearCache,
    runSearch,
  ]);

  const filteredItems = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return allItems;
    return allItems.filter((item) => {
      const hay = item.keywords.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [allItems, query]);

  const clampedIndex =
    filteredItems.length === 0 ? -1 : Math.min(activeIndex, filteredItems.length - 1);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (clampedIndex >= 0) {
      itemRefs.current[clampedIndex]?.scrollIntoView({ block: "nearest" });
    }
  }, [clampedIndex]);

  const grouped = useMemo(() => {
    const groups: { name: string; items: { item: PaletteItem; flatIndex: number }[] }[] = [];
    const byName = new Map<string, { item: PaletteItem; flatIndex: number }[]>();
    filteredItems.forEach((item, flatIndex) => {
      let bucket = byName.get(item.group);
      if (!bucket) {
        bucket = [];
        byName.set(item.group, bucket);
        groups.push({ name: item.group, items: bucket });
      }
      bucket.push({ item, flatIndex });
    });
    return groups;
  }, [filteredItems]);

  const activeDescendant =
    clampedIndex >= 0 && filteredItems[clampedIndex]
      ? `${listId}-${filteredItems[clampedIndex].id}`
      : undefined;

  return (
    <ModalDialog
      open={cmdkOpen}
      onClose={close}
      labelledBy={titleId}
      className="mt-16 mb-auto w-[600px]"
    >
      <h1 id={titleId} className="sr-only">
        {t.ctx.commandPalette}
      </h1>
      <div data-cmd-root="">
        <input
          ref={inputRef}
          autoFocus
          role="combobox"
          aria-expanded={true}
          aria-controls={listId}
          aria-activedescendant={activeDescendant}
          aria-label={t.ctx.commandPalette}
          data-cmd-input=""
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (filteredItems.length === 0) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((idx) => (idx + 1) % filteredItems.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((idx) => (idx <= 0 ? filteredItems.length - 1 : idx - 1));
            } else if (e.key === "Home") {
              e.preventDefault();
              setActiveIndex(0);
            } else if (e.key === "End") {
              e.preventDefault();
              setActiveIndex(filteredItems.length - 1);
            } else if (e.key === "Enter" && clampedIndex >= 0) {
              e.preventDefault();
              filteredItems[clampedIndex]?.onSelect();
            }
          }}
          placeholder={t.cmdk.placeholder}
        />

        <div id={listId} role="listbox" data-cmd-list="">
          {grouped.length === 0 ? (
            <div data-cmd-empty="">{t.cmdk.empty}</div>
          ) : (
            grouped.map((grp) => (
              <div key={grp.name} role="group" aria-label={grp.name}>
                <div data-cmd-group-heading="">{grp.name}</div>
                {grp.items.map(({ item, flatIndex }) => {
                  const selected = flatIndex === clampedIndex;
                  return (
                    <button
                      key={item.id}
                      id={`${listId}-${item.id}`}
                      ref={(el) => {
                        itemRefs.current[flatIndex] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-cmd-item=""
                      data-selected={selected ? "true" : "false"}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => item.onSelect()}
                    >
                      {item.left}
                      {item.right}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
