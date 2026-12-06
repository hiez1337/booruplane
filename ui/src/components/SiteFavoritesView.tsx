import { Heart, RefreshCw, ShieldAlert } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import { useAppStore } from "../store";
import { MasonryFeed } from "./MasonryFeed";

export function SiteFavoritesView() {
  const {
    favUserIdInput,
    authUserId,
    setFavUserIdInput,
    favPosts,
    favLoading,
    favHasMore,
    favError,
    favWarning,
    favNeedsCloudflare,
    loadSiteFavorites,
    removeSiteFavorite,
    language,
  } = useAppStore(
    useShallow((s) => ({
      favUserIdInput: s.favUserIdInput,
      authUserId: s.authStatus?.user_id ?? "",
      setFavUserIdInput: s.setFavUserIdInput,
      favPosts: s.favPosts,
      favLoading: s.favLoading,
      favHasMore: s.favHasMore,
      favError: s.favError,
      favWarning: s.favWarning,
      favNeedsCloudflare: s.favNeedsCloudflare,
      loadSiteFavorites: s.loadSiteFavorites,
      removeSiteFavorite: s.removeSiteFavorite,
      language: s.settings.language,
    }))
  );

  const t = getDict(language);
  const effectiveUid = favUserIdInput.trim() || authUserId;

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Heart className="h-4 w-4 text-danger" />
          <h1 className="text-[13.5px] font-semibold text-fg">{t.nav.siteFavorites}</h1>
          <span className="tnum font-mono text-[11.5px] text-faint">({favPosts.length})</span>
        </div>

        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void loadSiteFavorites(false);
          }}
        >
          <input
            value={favUserIdInput}
            onChange={(e) => setFavUserIdInput(e.target.value)}
            placeholder={t.feed.siteFavUidPlaceholder}
            className="h-8 w-56 rounded-ctl border border-line bg-panel px-2.5 font-mono text-[12px] text-fg placeholder:font-sans placeholder:text-faint focus:border-line-strong"
          />
          <button
            type="submit"
            disabled={favLoading}
            className="flex h-8 items-center gap-1.5 rounded-ctl bg-raised px-3 text-[12px] font-medium text-fg hover:bg-hover disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${favLoading ? "animate-spin" : ""}`} />
            <span>{t.feed.loadFavorites}</span>
          </button>
        </form>
      </div>

      {favNeedsCloudflare && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line bg-panel px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-[12px] text-warn">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span className="truncate">{t.feed.verifyCloudflareHint}</span>
          </div>
          <button
            type="button"
            onClick={() => void api.openLoginWindow(false, effectiveUid || undefined)}
            className="shrink-0 rounded-ctl bg-accent px-3 py-1.5 text-[12px] font-semibold text-accent-fg hover:opacity-90"
          >
            {t.feed.verifyCloudflare}
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1">
        <MasonryFeed
          posts={favPosts}
          source="site_favorites"
          resetKey={favUserIdInput}
          loading={favLoading}
          hasMore={favHasMore}
          onLoadMore={() => void loadSiteFavorites(true)}
          error={favError}
          warning={favWarning}
          emptyTitle={t.nav.siteFavorites}
          emptyHint={t.feed.siteFavEmpty}
          onRemoveSiteFavorite={(post) => void removeSiteFavorite(post)}
        />
      </div>
    </div>
  );
}
