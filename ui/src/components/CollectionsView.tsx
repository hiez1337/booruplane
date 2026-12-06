import { FolderHeart, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { getDict } from "../i18n";
import { useAppStore } from "../store";
import { MasonryFeed } from "./MasonryFeed";

export function CollectionsView() {
  const {
    collections,
    activeCollectionId,
    collectionPosts,
    selectCollection,
    createCollection,
    deleteCollection,
    removePostFromCollection,
    language,
  } = useAppStore(
    useShallow((s) => ({
      collections: s.collections,
      activeCollectionId: s.activeCollectionId,
      collectionPosts: s.collectionPosts,
      selectCollection: s.selectCollection,
      createCollection: s.createCollection,
      deleteCollection: s.deleteCollection,
      removePostFromCollection: s.removePostFromCollection,
      language: s.settings.language,
    }))
  );

  const t = getDict(language);
  const [newName, setNewName] = useState("");

  const activeCol = collections.find((c) => c.id === activeCollectionId) ?? null;

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <FolderHeart className="h-4 w-4 text-muted" />
          <h1 className="mr-2 text-[13.5px] font-semibold text-fg">{t.collections.title}</h1>
          {collections.map((col) => {
            const active = col.id === activeCollectionId;
            return (
              <button
                key={col.id}
                type="button"
                onClick={() => void selectCollection(col.id)}
                className={`tnum flex items-center gap-1.5 rounded-pill px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  active ? "bg-active text-fg" : "bg-panel text-muted hover:bg-raised hover:text-fg"
                }`}
              >
                <span>{col.name}</span>
                <span className="font-mono text-[11px] text-faint">{col.item_count}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const clean = newName.trim();
              if (!clean) return;
              setNewName("");
              void createCollection(clean);
            }}
          >
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t.collections.newNamePlaceholder}
              className="h-8 w-48 rounded-ctl border border-line bg-panel px-2.5 text-[12px] text-fg placeholder:text-faint focus:border-line-strong"
            />
            <button
              type="submit"
              className="flex h-8 items-center gap-1 rounded-ctl bg-raised px-2.5 text-[12px] font-medium text-fg hover:bg-hover"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t.collections.create}</span>
            </button>
          </form>

          {activeCol && collections.length > 1 && (
            <button
              type="button"
              onClick={() => void deleteCollection(activeCol.id)}
              title={t.collections.delete}
              className="flex h-8 w-8 items-center justify-center rounded-ctl bg-raised text-muted hover:bg-danger/15 hover:text-danger"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1">
        <MasonryFeed
          posts={collectionPosts}
          source="collections"
          resetKey={activeCollectionId ?? "none"}
          loading={false}
          hasMore={false}
          emptyTitle={activeCol?.name ?? t.collections.title}
          emptyHint={t.collections.empty}
          onRemoveFromCollection={
            activeCol
              ? (post) => {
                  void removePostFromCollection(activeCol.id, post);
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
