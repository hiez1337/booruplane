import { Bookmark, Clock, Plus, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { getDict } from "../i18n";
import { useAppStore } from "../store";

export function HistoryView({ mode }: { mode: "history" | "saved" }) {
  const {
    searchHistory,
    savedSearches,
    runSearch,
    clearSearchHistory,
    saveCurrentSearch,
    deleteSavedSearch,
    language,
  } = useAppStore(
    useShallow((s) => ({
      searchHistory: s.searchHistory,
      savedSearches: s.savedSearches,
      runSearch: s.runSearch,
      clearSearchHistory: s.clearSearchHistory,
      saveCurrentSearch: s.saveCurrentSearch,
      deleteSavedSearch: s.deleteSavedSearch,
      language: s.settings.language,
    }))
  );

  const t = getDict(language);
  const [name, setName] = useState("");
  const [tags, setTags] = useState("");

  if (mode === "history") {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-muted" />
            <h1 className="text-[13.5px] font-semibold text-fg">{t.history.historyTitle}</h1>
          </div>
          {searchHistory.length > 0 && (
            <button
              type="button"
              onClick={() => void clearSearchHistory()}
              className="flex h-8 items-center gap-1.5 rounded-ctl bg-raised px-3 text-[12px] font-medium text-muted hover:bg-hover hover:text-danger"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t.history.clearHistory}</span>
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {searchHistory.length === 0 ? (
            <p className="mt-16 text-center text-[13px] text-faint">{t.history.emptyHistory}</p>
          ) : (
            <div className="space-y-1">
              {searchHistory.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void runSearch(item.tags)}
                  className="flex w-full items-center justify-between gap-3 rounded-ctl bg-panel px-3.5 py-2 text-left transition-colors hover:bg-raised"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Search className="h-3.5 w-3.5 shrink-0 text-faint" />
                    <span className="truncate font-mono text-[12.5px] text-fg">{item.tags}</span>
                  </span>
                  <span className="tnum shrink-0 font-mono text-[11px] text-faint">
                    {new Date(item.searched_at).toLocaleString()}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <Bookmark className="h-4 w-4 text-muted" />
          <h1 className="text-[13.5px] font-semibold text-fg">{t.history.savedTitle}</h1>
        </div>

        <form
          className="flex flex-wrap items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            void saveCurrentSearch(name.trim(), tags.trim());
            setName("");
            setTags("");
          }}
        >
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t.history.saveCurrentName}
            className="h-8 w-40 rounded-ctl border border-line bg-panel px-2.5 text-[12px] text-fg placeholder:text-faint focus:border-line-strong"
          />
          <input
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder={t.history.saveCurrentTags}
            className="h-8 w-56 rounded-ctl border border-line bg-panel px-2.5 font-mono text-[12px] text-fg placeholder:font-sans placeholder:text-faint focus:border-line-strong"
          />
          <button
            type="submit"
            className="flex h-8 items-center gap-1 rounded-ctl bg-raised px-3 text-[12px] font-medium text-fg hover:bg-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t.history.addSaved}</span>
          </button>
        </form>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {savedSearches.length === 0 ? (
          <p className="mt-16 text-center text-[13px] text-faint">{t.history.emptySaved}</p>
        ) : (
          <div className="space-y-1.5">
            {savedSearches.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-ctl border border-line bg-panel px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-fg">{item.name}</div>
                  <div className="truncate font-mono text-[11.5px] text-faint">
                    {item.tags || "(all)"}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void runSearch(item.tags)}
                    className="rounded-ctl bg-raised px-2.5 py-1 text-[12px] font-medium text-fg hover:bg-hover"
                  >
                    {t.history.runSearch}
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteSavedSearch(item.id)}
                    title={t.history.delete}
                    className="rounded-badge p-1.5 text-muted hover:bg-danger/15 hover:text-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
