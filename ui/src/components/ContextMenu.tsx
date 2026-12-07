import {
  Ban,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  FolderPlus,
  Heart,
  Link2,
  Maximize2,
  Minus,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { getDict } from "../i18n";
import { useIsMobileLayout } from "../lib/platform";
import { parseSafeHttpsUrl } from "../lib/url";
import { useAppStore, type LightboxSource } from "../store";
import type { Post } from "../types";

interface MenuItem {
  id: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  tone?: "default" | "accent" | "danger";
  disabled?: boolean;
  onSelect: () => void | Promise<void>;
}

interface MenuGroup {
  id: string;
  header?: string;
  items: MenuItem[];
}

interface MenuState {
  x: number;
  y: number;
  groups: MenuGroup[];
  portalTarget: HTMLElement;
}

function setNativeInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function isEditableElement(el: HTMLElement | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    const blocked = new Set([
      "button",
      "checkbox",
      "color",
      "file",
      "hidden",
      "image",
      "radio",
      "range",
      "reset",
      "submit",
    ]);
    return !blocked.has(el.type.toLowerCase()) && !el.readOnly && !el.disabled;
  }
  return false;
}

export function ContextMenuHost() {
  const isMobileLayout = useIsMobileLayout();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [activeIndex, setActiveIndex] = useState(-1);
  const menuRef = useRef<HTMLDivElement>(null);

  const copyText = useCallback(async (text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      const t = getDict(useAppStore.getState().settings.language);
      useAppStore.getState().showToast(t.ctx.copied, "ok");
    } catch {
      // ignore clipboard denial
    }
  }, []);

  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const target = e.target instanceof HTMLElement ? e.target : null;
      const store = useAppStore.getState();
      const t = getDict(store.settings.language);
      const groups: MenuGroup[] = [];

      // 1. Tag chip under cursor
      const tagEl = target?.closest<HTMLElement>("[data-tag-name]");
      const tagName = tagEl?.dataset.tagName;
      if (tagName) {
        groups.push({
          id: "tag",
          header: tagName,
          items: [
            {
              id: "tag-search",
              label: t.ctx.searchTag,
              icon: Search,
              tone: "accent",
              onSelect: () => {
                store.closeLightbox();
                void store.runSearch(tagName);
              },
            },
            {
              id: "tag-append",
              label: t.ctx.appendTag,
              icon: Plus,
              onSelect: () => {
                store.closeLightbox();
                void store.appendTagToSearch(tagName, false);
              },
            },
            {
              id: "tag-exclude",
              label: t.ctx.excludeTag,
              icon: Minus,
              onSelect: () => {
                store.closeLightbox();
                void store.appendTagToSearch(tagName, true);
              },
            },
            {
              id: "tag-blacklist",
              label: t.ctx.blacklistTag,
              icon: Ban,
              tone: "danger",
              onSelect: () => void store.addTagToBlacklist(tagName),
            },
            {
              id: "tag-copy",
              label: t.ctx.copyTag,
              icon: Copy,
              onSelect: () => copyText(tagName),
            },
          ],
        });
      }

      // 2. Post card under cursor
      const cardEl = target?.closest<HTMLElement>("[data-post-uid]");
      const postUid = cardEl?.dataset.postUid;
      const postSource = (cardEl?.dataset.postSource as LightboxSource | undefined) ?? "feed";
      if (postUid) {
        const list =
          postSource === "site_favorites"
            ? store.favPosts
            : postSource === "collections"
            ? store.collectionPosts
            : store.posts;
        const post: Post | undefined = list.find((p) => p.uid === postUid);
        if (post) {
          const artist = post.tags.find((tg) => tg.category === "artist")?.name;
          const items: MenuItem[] = [
            {
              id: "post-open",
              label: t.ctx.openLightbox,
              icon: Maximize2,
              tone: "accent",
              onSelect: () => store.openLightbox(post.uid, postSource),
            },
            {
              id: "post-dl",
              label: t.ctx.downloadOriginal,
              icon: Download,
              onSelect: () => void store.enqueueDownloads([post]),
            },
            {
              id: "post-site-fav",
              label: postSource === "site_favorites" ? t.ctx.removeSiteFav : t.ctx.addSiteFav,
              icon: postSource === "site_favorites" ? Trash2 : Heart,
              tone: postSource === "site_favorites" ? "danger" : "default",
              onSelect: () =>
                postSource === "site_favorites"
                  ? void store.removeSiteFavorite(post)
                  : void store.addSiteFavorite(post),
            },
          ];

          if (store.collections[0]) {
            const firstCol = store.collections[0];
            items.push({
              id: "post-local-col",
              label: `${t.ctx.addToCollection}: ${firstCol.name}`,
              icon: FolderPlus,
              onSelect: () => void store.addPostsToCollection(firstCol.id, [post]),
            });
          }

          items.push(
            {
              id: "post-copy-page",
              label: t.ctx.copyPostUrl,
              icon: Link2,
              onSelect: () => copyText(post.page_url),
            },
            {
              id: "post-copy-media",
              label: t.ctx.copyMediaUrl,
              icon: Copy,
              onSelect: () => copyText(post.file_url),
            },
            {
              id: "post-browser",
              label: t.ctx.openInBrowser,
              icon: ExternalLink,
              onSelect: () => void api.openExternalUrl(post.page_url),
            }
          );

          if (artist) {
            items.push({
              id: "post-ban-artist",
              label: `${t.ctx.blacklistArtist}: ${artist}`,
              icon: Ban,
              tone: "danger",
              onSelect: () => void store.addTagToBlacklist(artist),
            });
          }

          groups.push({
            id: "post",
            header: `#${post.id} · ${post.width}×${post.height} (${post.file_ext.toUpperCase()})`,
            items,
          });
        }
      }

      // 3. Editable input / textarea
      const editable = target?.closest("input, textarea") as HTMLElement | null;
      if (isEditableElement(editable)) {
        const isPw = editable instanceof HTMLInputElement && editable.type === "password";
        const start = editable.selectionStart ?? 0;
        const end = editable.selectionEnd ?? 0;
        const hasSel = end > start;
        const selText = hasSel ? editable.value.slice(start, end) : "";
        groups.push({
          id: "edit",
          items: [
            ...(!isPw && hasSel
              ? [
                  {
                    id: "cut",
                    label: t.ctx.cut,
                    hint: "Ctrl+X",
                    icon: Scissors,
                    onSelect: async () => {
                      await copyText(selText);
                      const next = editable.value.slice(0, start) + editable.value.slice(end);
                      setNativeInputValue(editable, next);
                      editable.focus();
                      editable.setSelectionRange(start, start);
                    },
                  },
                  {
                    id: "copy-in",
                    label: t.ctx.copy,
                    hint: "Ctrl+C",
                    icon: Copy,
                    onSelect: () => copyText(selText),
                  },
                ]
              : []),
            {
              id: "paste",
              label: t.ctx.paste,
              hint: "Ctrl+V",
              icon: ClipboardPaste,
              onSelect: async () => {
                try {
                  const clip = await navigator.clipboard.readText();
                  if (!clip) return;
                  const next = editable.value.slice(0, start) + clip + editable.value.slice(end);
                  setNativeInputValue(editable, next);
                  editable.focus();
                  const caret = start + clip.length;
                  editable.setSelectionRange(caret, caret);
                } catch {
                  // ignore
                }
              },
            },
            ...(editable.value.length > 0
              ? [
                  {
                    id: "select-all",
                    label: t.ctx.selectAll,
                    hint: "Ctrl+A",
                    icon: Copy,
                    onSelect: () => {
                      editable.focus();
                      editable.select();
                    },
                  },
                ]
              : []),
          ],
        });
      } else {
        const sel = window.getSelection()?.toString().trim() ?? "";
        if (sel) {
          groups.push({
            id: "sel",
            items: [
              {
                id: "copy-sel",
                label: t.ctx.copy,
                hint: "Ctrl+C",
                icon: Copy,
                onSelect: () => copyText(sel),
              },
            ],
          });
        }
      }

      // 4. Link under cursor
      const anchor = target?.closest<HTMLAnchorElement>("a[href]");
      const safeLink = anchor?.href ? parseSafeHttpsUrl(anchor.href)?.href : null;
      if (safeLink) {
        groups.push({
          id: "link",
          items: [
            {
              id: "copy-href",
              label: t.ctx.copyPostUrl,
              icon: Link2,
              onSelect: () => copyText(safeLink),
            },
            {
              id: "open-href",
              label: t.ctx.openInBrowser,
              icon: ExternalLink,
              onSelect: () => void api.openExternalUrl(safeLink),
            },
          ],
        });
      }

      // 5. App global commands
      groups.push({
        id: "app",
        items: [
          {
            id: "app-cmdk",
            label: t.ctx.commandPalette,
            hint: "Ctrl+K",
            icon: Search,
            onSelect: () => store.setCmdkOpen(true),
          },
          {
            id: "app-refresh",
            label: t.ctx.refreshFeed,
            icon: RefreshCw,
            disabled: store.feedLoading,
            onSelect: () => void store.runSearch(),
          },
        ],
      });

      // Mount inside the active modal <dialog> when one is open so showModal() inertness never blocks clicks
      const openModals = document.querySelectorAll<HTMLDialogElement>("dialog:modal");
      const portalTarget = openModals.length > 0 ? openModals[openModals.length - 1] : document.body;

      setPos({ left: e.clientX, top: e.clientY });
      setActiveIndex(-1);
      setMenu({ x: e.clientX, y: e.clientY, groups, portalTarget });
    };

    window.addEventListener("contextmenu", onContextMenu, { capture: true });
    return () => window.removeEventListener("contextmenu", onContextMenu, { capture: true });
  }, [copyText]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    // Promote context menu into the browser Top Layer above any open <dialog> modal
    if (typeof el.showPopover === "function") {
      try {
        if (el.matches(":popover-open")) el.hidePopover();
        el.showPopover();
      } catch {
        // ignore if unsupported
      }
    }
    if (!isMobileLayout) {
      const rect = el.getBoundingClientRect();
      const pad = 8;
      setPos({
        left: Math.min(Math.max(pad, menu.x), Math.max(pad, window.innerWidth - rect.width - pad)),
        top: Math.min(Math.max(pad, menu.y), Math.max(pad, window.innerHeight - rect.height - pad)),
      });
    }
    return () => {
      if (typeof el.hidePopover === "function") {
        try {
          if (el.matches(":popover-open")) el.hidePopover();
        } catch {
          // ignore
        }
      }
    };
  }, [menu, isMobileLayout]);

  const flatItems = menu ? menu.groups.flatMap((g) => g.items).filter((i) => !i.disabled) : [];

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        close();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        close();
        return;
      }
      if (flatItems.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % flatItems.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (i <= 0 ? flatItems.length - 1 : i - 1));
      } else if (e.key === "Enter" && activeIndex >= 0 && activeIndex < flatItems.length) {
        e.preventDefault();
        const chosen = flatItems[activeIndex];
        close();
        void chosen.onSelect();
      }
    };
    const onBackClose = (e: Event) => {
      e.preventDefault();
      close();
    };
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("blur", close);
    window.addEventListener("bp:close-context-menu", onBackClose);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("bp:close-context-menu", onBackClose);
    };
  }, [menu, flatItems, activeIndex]);

  if (!menu) return null;
  let enabledCursor = -1;

  const menuNode = (
    <div
      ref={menuRef}
      {...({ popover: "manual" } as Record<string, string>)}
      role="menu"
      style={
        isMobileLayout
          ? {
              left: 8,
              right: 8,
              bottom: "max(8px, var(--safe-bottom))",
              top: "auto",
            }
          : { left: pos.left, top: pos.top }
      }
      className={
        isMobileLayout
          ? "bp-popover-layer fixed z-[220] max-h-[72dvh] overflow-y-auto select-none rounded-modal border border-line-strong bg-panel p-2 shadow-pop"
          : "bp-popover-layer fixed z-[220] min-w-[230px] max-w-[310px] select-none rounded-card border border-line-strong bg-panel p-1.5 shadow-pop"
      }
    >
      {menu.groups.map((group, gIdx) => (
        <div key={group.id}>
          {gIdx > 0 && <div className="my-1 h-px bg-line" />}
          {group.header && (
            <div className="truncate px-2.5 pb-1 pt-0.5 font-mono text-[11px] text-faint">
              {group.header}
            </div>
          )}
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const itemIdx = item.disabled ? -1 : ++enabledCursor;
              const isFocused = itemIdx >= 0 && itemIdx === activeIndex;
              const toneCls = item.disabled
                ? "cursor-not-allowed text-faint opacity-50"
                : item.tone === "danger"
                ? "text-danger hover:bg-danger/12"
                : "text-fg/90 hover:bg-hover hover:text-fg";
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onMouseEnter={() => {
                    if (itemIdx >= 0) setActiveIndex(itemIdx);
                  }}
                  onClick={() => {
                    setMenu(null);
                    void item.onSelect();
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-ctl px-2.5 text-left font-medium transition-colors ${
                    isMobileLayout ? "min-h-[42px] py-2 text-[13px]" : "py-1.5 text-[12px]"
                  } ${toneCls} ${
                    isFocused ? "bg-hover text-fg" : ""
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Icon
                      className={`h-3.5 w-3.5 shrink-0 ${
                        item.tone === "accent"
                          ? "text-ok"
                          : item.tone === "danger"
                          ? "text-danger"
                          : "text-muted"
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.hint && (
                    <span className="shrink-0 font-mono text-[11px] text-faint">{item.hint}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  return createPortal(menuNode, menu.portalTarget.isConnected ? menu.portalTarget : document.body);
}
