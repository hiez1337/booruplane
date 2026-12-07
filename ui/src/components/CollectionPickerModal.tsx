import { Check, FolderPlus, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import { useIsMobileLayout } from "../lib/platform";
import { useAppStore } from "../store";
import type { Post } from "../types";

export function CollectionPickerModal({
  posts,
  onClose,
}: {
  posts: Post[] | null;
  onClose: () => void;
}) {
  const {
    collections,
    language,
    createCollection,
    addPostsToCollection,
    removePostFromCollection,
  } = useAppStore(
    useShallow((s) => ({
      collections: s.collections,
      language: s.settings.language,
      createCollection: s.createCollection,
      addPostsToCollection: s.addPostsToCollection,
      removePostFromCollection: s.removePostFromCollection,
    }))
  );

  const isMobileLayout = useIsMobileLayout();
  const [memberIds, setMemberIds] = useState<number[]>([]);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);

  const singlePost = posts && posts.length === 1 ? posts[0] : null;
  const open = Boolean(posts && posts.length > 0);

  useEffect(() => {
    if (!singlePost) {
      setMemberIds([]);
      return;
    }
    let cancelled = false;
    void api
      .getPostCollections(singlePost.site, singlePost.id)
      .then((ids) => {
        if (!cancelled) setMemberIds(ids);
      })
      .catch(() => {
        if (!cancelled) setMemberIds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [singlePost?.uid]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    const onBack = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("bp:close-context-menu", onBack);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("bp:close-context-menu", onBack);
    };
  }, [open, onClose]);

  if (!open || !posts) return null;
  const t = getDict(language);

  const handleToggleCollection = async (colId: number) => {
    if (busy) return;
    setBusy(true);
    try {
      if (singlePost) {
        const inside = memberIds.includes(colId);
        if (inside) {
          await removePostFromCollection(colId, singlePost);
          setMemberIds((ids) => ids.filter((id) => id !== colId));
        } else {
          await addPostsToCollection(colId, [singlePost]);
          setMemberIds((ids) => [...ids, colId]);
        }
      } else {
        await addPostsToCollection(colId, posts);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAndAdd = async () => {
    const trimmed = newName.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const beforeIds = new Set(useAppStore.getState().collections.map((c) => c.id));
      await createCollection(trimmed);
      setNewName("");
      const created = useAppStore.getState().collections.find((c) => !beforeIds.has(c.id));
      if (created) {
        await addPostsToCollection(created.id, posts);
        if (singlePost) {
          setMemberIds((ids) => [...ids, created.id]);
        } else {
          onClose();
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={t.lightbox.collectionPickerTitle}
        onClick={(e) => e.stopPropagation()}
        style={
          isMobileLayout
            ? { paddingBottom: "max(0.75rem, var(--safe-bottom))" }
            : undefined
        }
        className={
          isMobileLayout
            ? "flex max-h-[75dvh] w-full flex-col rounded-t-modal border-t border-line-strong bg-panel shadow-pop"
            : "flex max-h-[75dvh] w-[360px] flex-col rounded-modal border border-line-strong bg-panel shadow-pop"
        }
      >
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-fg">
            <FolderPlus className="h-4 w-4 text-muted" />
            <span>
              {t.lightbox.collectionPickerTitle}
              {posts.length > 1 ? ` (${posts.length})` : ""}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.topbar.close}
            className="flex h-8 w-8 items-center justify-center rounded-ctl text-muted hover:bg-raised hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
          {collections.length === 0 ? (
            <p className="py-5 text-center text-[12px] text-faint">
              {t.lightbox.collectionEmptyHint}
            </p>
          ) : (
            collections.map((col) => {
              const inside = Boolean(singlePost && memberIds.includes(col.id));
              return (
                <button
                  key={col.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleCollection(col.id)}
                  className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-ctl px-3 py-2 text-left text-[12.5px] transition-colors ${
                    inside
                      ? "bg-ok/15 text-ok ring-1 ring-ok/35"
                      : "bg-canvas text-fg hover:bg-raised"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate font-medium">{col.name}</span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="tnum font-mono text-[11px] text-faint">
                      {col.item_count}
                    </span>
                    {inside ? (
                      <Check className="h-4 w-4 shrink-0" />
                    ) : (
                      <Plus className="h-3.5 w-3.5 shrink-0 text-muted" />
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center gap-1.5 border-t border-line p-3">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleCreateAndAdd();
              }
            }}
            placeholder={t.lightbox.collectionNewPlaceholder}
            className="h-9 min-w-0 flex-1 rounded-ctl border border-line bg-canvas px-3 text-[12.5px] text-fg placeholder:text-faint focus:border-line-strong"
          />
          <button
            type="button"
            disabled={busy || !newName.trim()}
            onClick={() => void handleCreateAndAdd()}
            className="flex h-9 shrink-0 items-center gap-1 rounded-ctl bg-accent px-3 text-[12px] font-semibold text-accent-fg hover:opacity-90 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t.collections.create}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
