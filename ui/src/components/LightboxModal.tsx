import {
  ArrowUp,
  Ban,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FolderPlus,
  Heart,
  ImageOff,
  Info,
  Loader2,
  Maximize2,
  MessageSquare,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ScrollText,
  SkipForward,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import { computeReaderInitialWidth, isLongStrip, pickVideoUrls } from "../lib/media";
import { useIsMobileLayout } from "../lib/platform";
import { mediaProxyUrl, parseSafeHttpsUrl } from "../lib/url";
import { useAppStore } from "../store";
import type { Post, PostComment, TagCategory } from "../types";
import { ModalDialog } from "./ModalDialog";
import { VideoPlayer } from "./VideoPlayer";

const AUTO_SCROLL_PX_PER_SEC: Record<0 | 1 | 2 | 3, number> = {
  0: 0,
  1: 95,
  2: 190,
  3: 340,
};

let lightboxHintShownOnce = false;

const CATEGORY_ORDER: TagCategory[] = [
  "artist",
  "character",
  "copyright",
  "meta",
  "general",
  "unknown",
];

function tagColorClass(cat: TagCategory): string {
  switch (cat) {
    case "artist":
      return "text-tag-artist";
    case "character":
      return "text-tag-character";
    case "copyright":
      return "text-tag-copyright";
    case "meta":
      return "text-tag-meta";
    default:
      return "text-tag-general";
  }
}

export function LightboxModal() {
  const {
    lightboxPostUid,
    lightboxSource,
    closeLightbox,
    openLightbox,
    posts,
    hasMore,
    feedLoading,
    loadMoreFeed,
    favPosts,
    favHasMore,
    favLoading,
    loadSiteFavorites,
    collectionPosts,
    settings,
    collections,
    siteFavoriteIds,
    toggleSiteFavorite,
    removeSiteFavorite,
    addPostsToCollection,
    removePostFromCollection,
    enqueueDownloads,
    runSearch,
    appendTagToSearch,
    addTagToBlacklist,
    showToast,
  } = useAppStore(
    useShallow((s) => ({
      lightboxPostUid: s.lightboxPostUid,
      lightboxSource: s.lightboxSource,
      closeLightbox: s.closeLightbox,
      openLightbox: s.openLightbox,
      posts: s.posts,
      hasMore: s.hasMore,
      feedLoading: s.feedLoading,
      loadMoreFeed: s.loadMoreFeed,
      favPosts: s.favPosts,
      favHasMore: s.favHasMore,
      favLoading: s.favLoading,
      loadSiteFavorites: s.loadSiteFavorites,
      collectionPosts: s.collectionPosts,
      settings: s.settings,
      collections: s.collections,
      siteFavoriteIds: s.siteFavoriteIds,
      toggleSiteFavorite: s.toggleSiteFavorite,
      removeSiteFavorite: s.removeSiteFavorite,
      addPostsToCollection: s.addPostsToCollection,
      removePostFromCollection: s.removePostFromCollection,
      enqueueDownloads: s.enqueueDownloads,
      runSearch: s.runSearch,
      appendTagToSearch: s.appendTagToSearch,
      addTagToBlacklist: s.addTagToBlacklist,
      showToast: s.showToast,
    }))
  );

  const t = getDict(settings.language);
  const isMobileLayout = useIsMobileLayout();
  const titleId = useId();
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const readerScrollRef = useRef<HTMLDivElement>(null);
  const readerProgressRafRef = useRef<number | null>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const progressLabelRef = useRef<HTMLSpanElement>(null);
  const showScrollTopRef = useRef(false);
  const manualReaderOverrideRef = useRef(false);
  const pendingAdvanceIndexRef = useRef<number | null>(null);

  const list: Post[] = useMemo(() => {
    if (lightboxSource === "site_favorites") return favPosts;
    if (lightboxSource === "collections") return collectionPosts;
    return posts;
  }, [lightboxSource, posts, favPosts, collectionPosts]);

  const canLoadMore =
    lightboxSource === "feed"
      ? hasMore
      : lightboxSource === "site_favorites"
        ? favHasMore
        : false;
  const sourceLoading =
    lightboxSource === "feed"
      ? feedLoading
      : lightboxSource === "site_favorites"
        ? favLoading
        : false;

  const currentIndex = useMemo(
    () => (lightboxPostUid ? list.findIndex((p) => p.uid === lightboxPostUid) : -1),
    [list, lightboxPostUid]
  );
  const post = currentIndex >= 0 ? list[currentIndex] : null;

  const [useOriginal, setUseOriginal] = useState(false);
  const [readerMode, setReaderMode] = useState(false);
  const [readerWidthPx, setReaderWidthPx] = useState<number | null>(null);
  const [stageWidth, setStageWidth] = useState(1000);
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number } | null>(null);
  const [imgLoading, setImgLoading] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [autoScrollSpeed, setAutoScrollSpeed] = useState<0 | 1 | 2 | 3>(0);
  const [hintAutoVisible, setHintAutoVisible] = useState(false);
  const [hintHovered, setHintHovered] = useState(false);
  const [showInfo, setShowInfo] = useState(() => !isMobileLayout);
  const [infoTab, setInfoTab] = useState<"details" | "comments">("details");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const touchStateRef = useRef<{
    mode: "none" | "swipe" | "pan" | "pinch";
    startX: number;
    startY: number;
    panX: number;
    panY: number;
    pinchDist: number;
    pinchZoom: number;
  }>({
    mode: "none",
    startX: 0,
    startY: 0,
    panX: 0,
    panY: 0,
    pinchDist: 0,
    pinchZoom: 1,
  });
  const lastTapAtRef = useRef<number>(0);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [postCollectionIds, setPostCollectionIds] = useState<number[]>([]);

  // Show bottom shortcut hint for 5s on first lightbox open, then fade out unless hovered at bottom edge
  useEffect(() => {
    if (!post) {
      setHintAutoVisible(false);
      setHintHovered(false);
      pendingAdvanceIndexRef.current = null;
      return;
    }
    if (!lightboxHintShownOnce) {
      lightboxHintShownOnce = true;
      setHintAutoVisible(true);
      const timer = window.setTimeout(() => setHintAutoVisible(false), 5000);
      return () => window.clearTimeout(timer);
    }
  }, [Boolean(post)]);

  // Advance automatically to the newly fetched post after loading the next page from Lightbox
  useEffect(() => {
    const targetIdx = pendingAdvanceIndexRef.current;
    if (targetIdx === null) return;
    if (list.length > targetIdx) {
      pendingAdvanceIndexRef.current = null;
      openLightbox(list[targetIdx].uid, lightboxSource);
    } else if (!sourceLoading) {
      pendingAdvanceIndexRef.current = null;
      showToast(t.lightbox.endOfResults, "warn");
    }
  }, [list, sourceLoading, lightboxSource, openLightbox, showToast, t.lightbox.endOfResults]);

  useEffect(() => {
    const autoStrip = Boolean(
      post && post.media_kind !== "video" && isLongStrip(post.width, post.height)
    );
    manualReaderOverrideRef.current = false;
    showScrollTopRef.current = false;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setReaderMode(autoStrip);
    setUseOriginal(autoStrip);
    setReaderWidthPx(null);
    setNaturalDims(null);
    setImgFailed(false);
    setImgLoading(Boolean(post && post.media_kind !== "video"));
    setRetryNonce(0);
    setShowScrollTop(false);
    setAutoScrollSpeed(0);
    setInfoTab("details");
    setComments([]);
    if (progressBarRef.current) {
      progressBarRef.current.style.transform = "scaleX(0)";
    }
    if (progressLabelRef.current) {
      progressLabelRef.current.textContent = "0%";
    }
    if (readerScrollRef.current) {
      readerScrollRef.current.scrollTop = 0;
    }
    if (post) {
      void api
        .getPostCollections(post.site, post.id)
        .then(setPostCollectionIds)
        .catch(() => setPostCollectionIds([]));
    }
  }, [post?.uid]);

  // Track stage width for crisp Reader Mode layout (including info sidebar toggles & window resizes)
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !post) return;
    const sync = () => {
      if (el.clientWidth > 0) setStageWidth(el.clientWidth);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [post?.uid, showInfo]);

  // Smooth rAF auto-scroll for reading very tall comic/webtoon strips hands-free
  useEffect(() => {
    if (!readerMode || autoScrollSpeed === 0) return;
    const speed = AUTO_SCROLL_PX_PER_SEC[autoScrollSpeed];
    let rafId = 0;
    let lastTs = performance.now();

    const step = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;
      const scroller = readerScrollRef.current;
      if (scroller) {
        const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        if (maxScroll > 0 && scroller.scrollTop < maxScroll - 1) {
          scroller.scrollTop = Math.min(maxScroll, scroller.scrollTop + (speed * dt) / 1000);
          rafId = window.requestAnimationFrame(step);
          return;
        }
      }
      setAutoScrollSpeed(0);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [readerMode, autoScrollSpeed]);

  useEffect(() => {
    return () => {
      if (readerProgressRafRef.current !== null) {
        window.cancelAnimationFrame(readerProgressRafRef.current);
      }
    };
  }, []);

  const toggleReaderMode = () => {
    if (!post || post.media_kind === "video") return;
    manualReaderOverrideRef.current = true;
    showScrollTopRef.current = false;
    setReaderMode((prev) => {
      const next = !prev;
      if (next) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
        setReaderWidthPx(null);
        setShowScrollTop(false);
        setAutoScrollSpeed(0);
        if (progressBarRef.current) progressBarRef.current.style.transform = "scaleX(0)";
        if (progressLabelRef.current) progressLabelRef.current.textContent = "0%";
        if (!useOriginal && post.file_url && post.file_url !== post.sample_url) {
          setUseOriginal(true);
          setImgLoading(true);
          setImgFailed(false);
        }
      } else {
        setAutoScrollSpeed(0);
      }
      return next;
    });
  };

  useEffect(() => {
    if (!post || infoTab !== "comments") return;
    let cancelled = false;
    setCommentsLoading(true);
    void api
      .getPostComments(post.site, post.id)
      .then((list) => {
        if (!cancelled) setComments(list);
      })
      .catch(() => {
        if (!cancelled) setComments([]);
      })
      .finally(() => {
        if (!cancelled) setCommentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [post, infoTab]);

  const triggerLoadMoreAndAdvance = () => {
    if (!canLoadMore || sourceLoading) return;
    pendingAdvanceIndexRef.current = list.length;
    if (lightboxSource === "feed") {
      void loadMoreFeed();
    } else if (lightboxSource === "site_favorites") {
      void loadSiteFavorites(true);
    }
  };

  const goPrev = () => {
    pendingAdvanceIndexRef.current = null;
    if (currentIndex > 0) openLightbox(list[currentIndex - 1].uid, lightboxSource);
  };
  const goNext = () => {
    if (currentIndex >= 0 && currentIndex < list.length - 1) {
      pendingAdvanceIndexRef.current = null;
      openLightbox(list[currentIndex + 1].uid, lightboxSource);
    } else if (currentIndex === list.length - 1 && canLoadMore) {
      triggerLoadMoreAndAdvance();
    }
  };

  const effectiveNaturalW = naturalDims?.w ?? post?.width ?? 0;
  const effectiveNaturalH = naturalDims?.h ?? post?.height ?? 0;
  const effectiveReaderWidth = useMemo(() => {
    if (!post) return 800;
    if (readerWidthPx !== null) return readerWidthPx;
    return computeReaderInitialWidth(effectiveNaturalW || post.width, stageWidth);
  }, [post, readerWidthPx, effectiveNaturalW, stageWidth]);

  const adjustReaderWidth = (factor: number) => {
    const baseW = effectiveNaturalW || post?.width || 800;
    const maxW = Math.max(Math.round(baseW * 2.5), Math.round(stageWidth * 2), 2400);
    setReaderWidthPx((prev) => {
      const current = prev ?? computeReaderInitialWidth(baseW, stageWidth);
      return Math.max(320, Math.min(maxW, Math.round(current * factor)));
    });
  };

  // Native non-passive wheel listener:
  // - Fit Screen mode: wheel zooms image cleanly without Chromium passive warnings
  // - Reader mode: plain wheel scrolls vertically naturally; Ctrl+Wheel adjusts strip width
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !post || post.media_kind === "video") return;
    const onWheel = (e: WheelEvent) => {
      if (readerMode) {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          adjustReaderWidth(e.deltaY < 0 ? 1.1 : 0.9);
        }
        return;
      }
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.2 : -0.2;
      setZoom((z) => {
        const next = Math.max(0.5, Math.min(5, +(z + delta).toFixed(2)));
        if (next <= 1) setPan({ x: 0, y: 0 });
        return next;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [post, readerMode, effectiveNaturalW, stageWidth]);

  // Keyboard shortcuts (images, long-strip reader & video scrubbing/intro skip)
  useEffect(() => {
    if (!post) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const appState = useAppStore.getState();
      if (appState.cmdkOpen || appState.authModalOpen || appState.onboardingOpen) return;
      if (document.querySelector('[role="menu"]')) return;

      // Ctrl+ArrowLeft / Ctrl+ArrowRight ALWAYS switches posts (including on videos!)
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          e.stopPropagation();
          goPrev();
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          e.stopPropagation();
          goNext();
          return;
        }
        return;
      }
      if (e.altKey) return;
      const isVideo = post.media_kind === "video";

      if (e.key === "Escape") {
        if (document.fullscreenElement) return;
        e.preventDefault();
        closeLightbox();
        return;
      }
      if (e.key === "i" || e.key === "I" || e.code === "KeyI") {
        setShowInfo((v) => !v);
        return;
      }
      if (!isVideo && e.code === "KeyR") {
        e.preventDefault();
        toggleReaderMode();
        return;
      }
      if (e.code === "KeyF") {
        void toggleSiteFavorite(post);
        return;
      }
      if (e.code === "KeyS") {
        void enqueueDownloads([post]);
        return;
      }
      if (!isVideo) {
        if (readerMode && readerScrollRef.current) {
          const scroller = readerScrollRef.current;
          const pageStep = Math.max(240, Math.round(scroller.clientHeight * 0.82));
          if (e.key === "ArrowDown") {
            e.preventDefault();
            scroller.scrollBy({ top: 180, behavior: "smooth" });
            return;
          }
          if (e.key === "ArrowUp") {
            e.preventDefault();
            scroller.scrollBy({ top: -180, behavior: "smooth" });
            return;
          }
          if (e.key === "PageDown" || (e.key === " " && !e.shiftKey)) {
            e.preventDefault();
            scroller.scrollBy({ top: pageStep, behavior: "smooth" });
            return;
          }
          if (e.key === "PageUp" || (e.key === " " && e.shiftKey)) {
            e.preventDefault();
            scroller.scrollBy({ top: -pageStep, behavior: "smooth" });
            return;
          }
          if (e.key === "Home") {
            e.preventDefault();
            scroller.scrollTo({ top: 0, behavior: "smooth" });
            return;
          }
          if (e.key === "End") {
            e.preventDefault();
            scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
            return;
          }
        }
        if (e.key === "ArrowLeft" || e.code === "KeyA") {
          e.preventDefault();
          goPrev();
          return;
        }
        if (e.key === "ArrowRight" || e.code === "KeyD") {
          e.preventDefault();
          goNext();
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [post, currentIndex, list, lightboxSource, readerMode, useOriginal, canLoadMore, sourceLoading]);

  const groupedTags = useMemo(() => {
    if (!post) return [];
    const map = new Map<TagCategory, string[]>();
    for (const tag of post.tags) {
      const arr = map.get(tag.category) ?? [];
      arr.push(tag.name);
      map.set(tag.category, arr);
    }
    return CATEGORY_ORDER.filter((c) => (map.get(c)?.length ?? 0) > 0).map((cat) => ({
      category: cat,
      tags: map.get(cat) ?? [],
    }));
  }, [post]);

  if (!post) return null;

  const isVideo = post.media_kind === "video";
  const imageRawUrl = useOriginal ? post.file_url : post.sample_url || post.file_url;
  const videoRawUrl = isVideo ? (pickVideoUrls(post)[0] ?? post.file_url ?? post.sample_url) : "";
  // Keep originals out of the thumbnail LRU disk cache so huge 15-35 MB strips never evict feed thumbnails
  const mediaSrc = isVideo
    ? mediaProxyUrl(videoRawUrl, false)
    : mediaProxyUrl(imageRawUrl, !useOriginal);

  const safeSource = post.source ? parseSafeHttpsUrl(post.source) : null;
  const readerScalePct =
    effectiveNaturalW > 0 ? Math.round((effectiveReaderWidth / effectiveNaturalW) * 100) : 100;

  // Zero-re-render DOM-ref scroll progress updates so scrolling 14000px-27700px strips stays rock-solid 60fps
  const handleReaderScroll = () => {
    if (readerProgressRafRef.current !== null) return;
    readerProgressRafRef.current = window.requestAnimationFrame(() => {
      readerProgressRafRef.current = null;
      const el = readerScrollRef.current;
      if (!el) return;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, el.scrollTop / maxScroll)) : 0;
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }
      if (progressLabelRef.current) {
        progressLabelRef.current.textContent = `${Math.round(ratio * 100)}%`;
      }
      const nextShowTop = el.scrollTop > 320;
      if (nextShowTop !== showScrollTopRef.current) {
        showScrollTopRef.current = nextShowTop;
        setShowScrollTop(nextShowTop);
      }
    });
  };

  const categoryTitle = (cat: TagCategory): string => {
    switch (cat) {
      case "artist":
        return t.lightbox.tagArtist;
      case "character":
        return t.lightbox.tagCharacter;
      case "copyright":
        return t.lightbox.tagCopyright;
      case "meta":
        return t.lightbox.tagMeta;
      default:
        return t.lightbox.tagGeneral;
    }
  };

  return (
    <ModalDialog
      open={Boolean(post)}
      onClose={closeLightbox}
      labelledBy={titleId}
      className={
        isMobileLayout
          ? "bp-lightbox-dialog h-[100dvh] w-[100vw] max-w-none max-h-none"
          : "bp-lightbox-dialog h-[calc(100dvh-24px)] w-[calc(100vw-24px)] max-w-none"
      }
    >
      <div
        className={`flex h-full w-full flex-col overflow-hidden bg-bg ${
          isMobileLayout ? "rounded-none border-0" : "rounded-card border border-line-strong"
        }`}
      >
        {/* Top Lightbox Chrome */}
        <div
          style={
            isMobileLayout
              ? {
                  paddingTop: "var(--safe-top)",
                  paddingLeft: "max(0.75rem, var(--safe-left))",
                  paddingRight: "max(0.75rem, var(--safe-right))",
                }
              : undefined
          }
          className={`relative flex shrink-0 items-center justify-between gap-2 border-b border-line bg-panel ${
            isMobileLayout ? "min-h-[48px] py-1" : "h-11 px-3"
          }`}
        >
          {!isVideo && readerMode && (
            <div
              ref={progressBarRef}
              style={{ transform: "scaleX(0)" }}
              className="pointer-events-none absolute bottom-0 left-0 h-[2px] w-full origin-left bg-fg/75"
            />
          )}
          <div className="flex min-w-0 items-center gap-2">
            <h2 id={titleId} className="tnum font-mono text-[13px] font-semibold text-fg">
              #{post.id}
            </h2>
            <span className="tnum rounded-badge bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted">
              {effectiveNaturalW || post.width}×{effectiveNaturalH || post.height} ·{" "}
              {post.file_ext.toUpperCase()}
            </span>
            <span className="tnum text-[11.5px] text-faint">
              {currentIndex + 1} / {list.length}
            </span>
            {!isVideo && readerMode && (
              <span
                ref={progressLabelRef}
                className="tnum rounded-badge bg-raised px-1.5 py-0.5 font-mono text-[11px] text-fg"
              >
                0%
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            {!isVideo && (
              <>
                <button
                  type="button"
                  onClick={toggleReaderMode}
                  title={t.lightbox.readerToggleTip}
                  className={`flex items-center gap-1 rounded-ctl px-2 py-1 text-[11.5px] font-medium transition-colors ${
                    readerMode ? "bg-accent text-accent-fg" : "bg-raised text-muted hover:text-fg"
                  }`}
                >
                  <ScrollText className="h-3.5 w-3.5" />
                  <span>{t.lightbox.readerMode}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUseOriginal((v) => !v);
                    setImgLoading(true);
                    setImgFailed(false);
                  }}
                  className={`rounded-ctl px-2 py-1 text-[11.5px] font-medium transition-colors ${
                    useOriginal ? "bg-active text-fg" : "bg-raised text-muted hover:text-fg"
                  }`}
                >
                  {useOriginal ? t.lightbox.original : t.lightbox.sample}
                </button>
                {readerMode ? (
                  <>
                    <button
                      type="button"
                      onClick={() => adjustReaderWidth(0.9)}
                      className="rounded-badge p-1.5 text-muted hover:bg-raised hover:text-fg"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <span className="tnum w-11 text-center font-mono text-[11.5px] text-muted">
                      {readerScalePct}%
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustReaderWidth(1.1)}
                      className="rounded-badge p-1.5 text-muted hover:bg-raised hover:text-fg"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setReaderWidthPx(effectiveNaturalW || post.width)}
                      title={t.lightbox.actualSize}
                      className="rounded-ctl bg-raised px-1.5 py-1 font-mono text-[11px] text-muted hover:bg-hover hover:text-fg"
                    >
                      1:1
                    </button>
                    <button
                      type="button"
                      onClick={() => setReaderWidthPx(Math.max(320, Math.floor(stageWidth - 36)))}
                      title={t.lightbox.fitWidth}
                      className="rounded-badge p-1.5 text-muted hover:bg-raised hover:text-fg"
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
                      className="rounded-badge p-1.5 text-muted hover:bg-raised hover:text-fg"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <span className="tnum w-10 text-center font-mono text-[11.5px] text-muted">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(5, +(z + 0.25).toFixed(2)))}
                      className="rounded-badge p-1.5 text-muted hover:bg-raised hover:text-fg"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setZoom(1);
                        setPan({ x: 0, y: 0 });
                      }}
                      title={t.lightbox.fit}
                      className="rounded-badge p-1.5 text-muted hover:bg-raised hover:text-fg"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </>
            )}

            {isVideo && (
              <button
                type="button"
                onClick={() => {
                  const vid = videoRef.current;
                  if (vid) vid.currentTime = Math.min(vid.duration || 999, vid.currentTime + 5);
                }}
                title="+5s"
                className="flex items-center gap-1 rounded-ctl bg-raised px-2 py-1 text-[11.5px] text-muted hover:bg-hover hover:text-fg"
              >
                <SkipForward className="h-3.5 w-3.5" />
                <span>+5s</span>
              </button>
            )}

            {lightboxSource === "site_favorites" ? (
              <button
                type="button"
                onClick={() => {
                  void removeSiteFavorite(post);
                  closeLightbox();
                }}
                title={t.lightbox.removeSiteFavorite}
                className="flex h-7 items-center gap-1 rounded-ctl bg-raised px-2 text-[11.5px] text-danger hover:bg-danger/15"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void toggleSiteFavorite(post)}
                title={
                  siteFavoriteIds[post.uid]
                    ? t.lightbox.removeSiteFavorite
                    : t.lightbox.siteFavorite
                }
                className={`flex h-7 items-center gap-1 rounded-ctl bg-raised px-2 text-[11.5px] hover:bg-hover ${
                  siteFavoriteIds[post.uid]
                    ? "text-danger"
                    : "text-muted hover:text-danger"
                }`}
              >
                <Heart
                  className={`h-3.5 w-3.5 ${siteFavoriteIds[post.uid] ? "fill-current" : ""}`}
                />
              </button>
            )}

            <button
              type="button"
              onClick={() => void enqueueDownloads([post])}
              title={t.lightbox.download}
              className="flex h-7 items-center gap-1 rounded-ctl bg-raised px-2.5 text-[11.5px] font-medium text-fg hover:bg-hover"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t.lightbox.download}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowInfo((v) => !v)}
              title={t.lightbox.infoPanel}
              className={`rounded-badge p-1.5 transition-colors ${
                showInfo ? "bg-active text-fg" : "text-muted hover:bg-raised hover:text-fg"
              }`}
            >
              <Info className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={closeLightbox}
              aria-label={t.topbar.close}
              className="rounded-badge p-1.5 text-muted hover:bg-danger/20 hover:text-danger"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main Viewer Body */}
        <div className="relative flex min-h-0 flex-1">
          {/* Media Stage */}
          <div
            ref={stageRef}
            className="bp-gpu-isolated relative flex min-w-0 flex-1 items-center justify-center overflow-hidden bg-bg"
            style={{ touchAction: readerMode ? "pan-y pinch-zoom" : "none" }}
            onTouchStart={(e) => {
              if (isVideo || readerMode) return;
              if (e.touches.length === 2) {
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                touchStateRef.current = {
                  mode: "pinch",
                  startX: (e.touches[0].clientX + e.touches[1].clientX) / 2,
                  startY: (e.touches[0].clientY + e.touches[1].clientY) / 2,
                  panX: pan.x,
                  panY: pan.y,
                  pinchDist: Math.max(1, Math.hypot(dx, dy)),
                  pinchZoom: zoom,
                };
              } else if (e.touches.length === 1) {
                const t0 = e.touches[0];
                const now = Date.now();
                if (now - lastTapAtRef.current < 280) {
                  lastTapAtRef.current = 0;
                  if (zoom > 1) {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  } else {
                    setZoom(2);
                  }
                  touchStateRef.current.mode = "none";
                  return;
                }
                lastTapAtRef.current = now;
                touchStateRef.current = {
                  mode: zoom > 1 ? "pan" : "swipe",
                  startX: t0.clientX,
                  startY: t0.clientY,
                  panX: pan.x,
                  panY: pan.y,
                  pinchDist: 0,
                  pinchZoom: zoom,
                };
              }
            }}
            onTouchMove={(e) => {
              if (isVideo || readerMode) return;
              const st = touchStateRef.current;
              if (st.mode === "pinch" && e.touches.length === 2) {
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                const dist = Math.max(1, Math.hypot(dx, dy));
                const nextZoom = Math.max(1, Math.min(5, +(st.pinchZoom * (dist / st.pinchDist)).toFixed(2)));
                setZoom(nextZoom);
                if (nextZoom <= 1.02) {
                  setPan({ x: 0, y: 0 });
                }
              } else if (st.mode === "pan" && e.touches.length === 1) {
                const t0 = e.touches[0];
                setPan({
                  x: st.panX + (t0.clientX - st.startX),
                  y: st.panY + (t0.clientY - st.startY),
                });
              }
            }}
            onTouchEnd={(e) => {
              if (isVideo || readerMode) return;
              const st = touchStateRef.current;
              if (st.mode === "swipe" && e.changedTouches.length === 1) {
                const t0 = e.changedTouches[0];
                const dx = t0.clientX - st.startX;
                const dy = t0.clientY - st.startY;
                if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.35) {
                  if (dx > 0 && currentIndex > 0) goPrev();
                  else if (dx < 0) goNext();
                }
              }
              touchStateRef.current.mode = "none";
            }}
            onMouseDown={(e) => {
              if (isVideo || readerMode || zoom <= 1 || e.button !== 0) return;
              setDragging(true);
              dragOrigin.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
            }}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const nearEdge = isVideo
                ? e.clientY <= rect.top + 44
                : e.clientY >= rect.bottom - 44;
              if (nearEdge !== hintHovered) {
                setHintHovered(nearEdge);
              }
              if (!dragging) return;
              setPan({
                x: dragOrigin.current.panX + (e.clientX - dragOrigin.current.x),
                y: dragOrigin.current.panY + (e.clientY - dragOrigin.current.y),
              });
            }}
            onMouseUp={() => setDragging(false)}
            onMouseLeave={() => {
              setDragging(false);
              setHintHovered(false);
            }}
          >
            {currentIndex > 0 && (
              <button
                type="button"
                onClick={goPrev}
                className="absolute left-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-panel/95 text-fg ring-1 ring-line-strong transition-colors hover:bg-hover"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
            )}
            {currentIndex < list.length - 1 ? (
              <button
                type="button"
                onClick={goNext}
                className="absolute right-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-panel/95 text-fg ring-1 ring-line-strong transition-colors hover:bg-hover"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            ) : canLoadMore ? (
              <button
                type="button"
                disabled={sourceLoading}
                onClick={triggerLoadMoreAndAdvance}
                title={t.lightbox.loadMoreNext}
                className="absolute right-3 top-1/2 z-10 flex h-10 -translate-y-1/2 items-center gap-1.5 rounded-full bg-accent px-3.5 text-[12px] font-semibold text-accent-fg ring-1 ring-line-strong transition-opacity hover:opacity-90 disabled:opacity-70"
              >
                {sourceLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{t.lightbox.loadingMore}</span>
                  </>
                ) : (
                  <>
                    <span>{t.lightbox.loadMoreNext}</span>
                    <ChevronRight className="h-4 w-4" />
                  </>
                )}
              </button>
            ) : null}

            {isVideo ? (
              <VideoPlayer
                key={post.uid}
                src={mediaSrc}
                rawVideoUrl={videoRawUrl}
                poster={mediaProxyUrl(post.preview_url, true)}
                defaultMuted={settings.video_muted_default}
                autoSkipSecs={settings.video_auto_skip_secs}
                videoRef={videoRef}
                language={settings.language}
                onPrevPost={goPrev}
                onNextPost={goNext}
                onDownload={() => void enqueueDownloads([post])}
              />
            ) : readerMode ? (
              <div
                ref={readerScrollRef}
                onScroll={handleReaderScroll}
                style={{ overflowAnchor: "none" }}
                className="h-full w-full overflow-y-auto overflow-x-auto px-4 pb-16 pt-4"
              >
                {imgFailed ? (
                  <div className="mx-auto mt-24 flex max-w-sm flex-col items-center gap-3 rounded-card border border-line-strong bg-panel p-6 text-center">
                    <ImageOff className="h-6 w-6 text-danger" />
                    <p className="text-[13px] font-medium text-fg">{t.lightbox.mediaLoadFailed}</p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setImgFailed(false);
                          setImgLoading(true);
                          setRetryNonce((n) => n + 1);
                        }}
                        className="rounded-ctl bg-accent px-3 py-1.5 text-[12px] font-semibold text-accent-fg hover:opacity-90"
                      >
                        {t.lightbox.retryLoad}
                      </button>
                      {useOriginal && post.sample_url && post.sample_url !== post.file_url && (
                        <button
                          type="button"
                          onClick={() => {
                            setUseOriginal(false);
                            setImgFailed(false);
                            setImgLoading(true);
                          }}
                          className="rounded-ctl bg-raised px-3 py-1.5 text-[12px] font-medium text-fg hover:bg-hover"
                        >
                          {t.lightbox.trySample}
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="mx-auto flex justify-center">
                    <img
                      key={`${post.uid}-${useOriginal ? "orig" : "samp"}-${retryNonce}`}
                      src={mediaSrc}
                      alt={`#${post.id}`}
                      decoding="async"
                      draggable={false}
                      style={{
                        width: `${effectiveReaderWidth}px`,
                        maxWidth: "none",
                        height: "auto",
                      }}
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        setImgLoading(false);
                        setImgFailed(false);
                        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                          setNaturalDims({ w: img.naturalWidth, h: img.naturalHeight });
                        }
                      }}
                      onError={() => {
                        setImgLoading(false);
                        setImgFailed(true);
                      }}
                      className="block select-none bg-panel ring-1 ring-line"
                    />
                  </div>
                )}
              </div>
            ) : imgFailed ? (
              <div className="flex max-w-sm flex-col items-center gap-3 rounded-card border border-line-strong bg-panel p-6 text-center">
                <ImageOff className="h-6 w-6 text-danger" />
                <p className="text-[13px] font-medium text-fg">{t.lightbox.mediaLoadFailed}</p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setImgFailed(false);
                      setImgLoading(true);
                      setRetryNonce((n) => n + 1);
                    }}
                    className="rounded-ctl bg-accent px-3 py-1.5 text-[12px] font-semibold text-accent-fg hover:opacity-90"
                  >
                    {t.lightbox.retryLoad}
                  </button>
                  {useOriginal && post.sample_url && post.sample_url !== post.file_url && (
                    <button
                      type="button"
                      onClick={() => {
                        setUseOriginal(false);
                        setImgFailed(false);
                        setImgLoading(true);
                      }}
                      className="rounded-ctl bg-raised px-3 py-1.5 text-[12px] font-medium text-fg hover:bg-hover"
                    >
                      {t.lightbox.trySample}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <img
                key={`${post.uid}-${useOriginal ? "orig" : "samp"}-${retryNonce}`}
                src={mediaSrc}
                alt={`#${post.id}`}
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  setImgLoading(false);
                  setImgFailed(false);
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setNaturalDims({ w: img.naturalWidth, h: img.naturalHeight });
                    if (
                      !manualReaderOverrideRef.current &&
                      isLongStrip(img.naturalWidth, img.naturalHeight)
                    ) {
                      setReaderMode(true);
                      if (!useOriginal && post.file_url && post.file_url !== post.sample_url) {
                        setUseOriginal(true);
                        setImgLoading(true);
                      }
                    }
                  }
                }}
                onError={() => {
                  setImgLoading(false);
                  setImgFailed(true);
                }}
                onDoubleClick={() => {
                  if (zoom > 1) {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  } else {
                    setZoom(2);
                  }
                }}
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                  cursor: zoom > 1 ? (dragging ? "grabbing" : "grab") : "zoom-in",
                }}
                className="max-h-full max-w-full select-none object-contain transition-transform duration-75"
              />
            )}

            {/* Loading badge for large images / multi-megabyte webtoon PNGs */}
            {!isVideo && imgLoading && !imgFailed && (
              <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-card border border-line-strong bg-panel/95 px-3.5 py-2 text-[12px] text-fg">
                <Loader2 className="h-4 w-4 animate-spin text-muted" />
                <span>{useOriginal ? t.lightbox.loadingOriginal : t.lightbox.loadingMedia}</span>
              </div>
            )}

            {/* Reader Mode floating controls (Auto-scroll + Back to Top) */}
            {!isVideo && readerMode && !imgFailed && (
              <div className="absolute bottom-9 right-4 z-10 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setAutoScrollSpeed((s) => (((s + 1) % 4) as 0 | 1 | 2 | 3))
                  }
                  title={
                    autoScrollSpeed > 0 ? t.lightbox.autoScrollStop : t.lightbox.autoScroll
                  }
                  className={`flex h-8 items-center gap-1.5 rounded-ctl border px-2.5 text-[11.5px] font-medium transition-colors ${
                    autoScrollSpeed > 0
                      ? "border-line-strong bg-accent text-accent-fg"
                      : "border-line-strong bg-panel/95 text-fg hover:bg-hover"
                  }`}
                >
                  {autoScrollSpeed > 0 ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  <span className="tnum font-mono">
                    {autoScrollSpeed > 0 ? `${autoScrollSpeed}×` : t.lightbox.autoScroll}
                  </span>
                </button>
                {showScrollTop && (
                  <button
                    type="button"
                    onClick={() => {
                      setAutoScrollSpeed(0);
                      readerScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    title={t.lightbox.scrollTop}
                    className="flex h-8 items-center gap-1 rounded-ctl border border-line-strong bg-panel/95 px-2.5 text-[11.5px] font-medium text-fg hover:bg-hover"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                    <span>{t.lightbox.scrollTop}</span>
                  </button>
                )}
              </div>
            )}

            {!isMobileLayout && (
              <div
                className={`pointer-events-none absolute ${
                  isVideo ? "top-2" : "bottom-2"
                } left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-pill border border-line bg-panel/95 px-3 py-1 text-[11px] text-muted transition-opacity duration-200 ${
                  hintAutoVisible || hintHovered ? "opacity-100" : "opacity-0"
                }`}
              >
                {isVideo
                  ? t.lightbox.skipHint
                  : readerMode
                    ? t.lightbox.readerHint
                    : t.lightbox.imgHint}
              </div>
            )}
          </div>

          {/* Collapsible Metadata & Tags Panel (right sidebar on desktop, bottom sheet on mobile) */}
          {showInfo && (
            <aside
              style={
                isMobileLayout
                  ? { paddingBottom: "max(0.5rem, var(--safe-bottom))" }
                  : undefined
              }
              className={
                isMobileLayout
                  ? "bp-gpu-isolated absolute inset-x-0 bottom-0 z-30 flex max-h-[68dvh] flex-col rounded-t-modal border-t border-line-strong bg-panel shadow-pop"
                  : "bp-gpu-isolated flex w-[320px] shrink-0 flex-col border-l border-line bg-panel"
              }
            >
              <div className="flex items-center gap-1 border-b border-line p-2">
                <button
                  type="button"
                  onClick={() => setInfoTab("details")}
                  className={`flex-1 rounded-ctl py-1 text-[12px] font-medium transition-colors ${
                    infoTab === "details" ? "bg-active text-fg" : "text-muted hover:text-fg"
                  }`}
                >
                  {t.lightbox.details}
                </button>
                <button
                  type="button"
                  onClick={() => setInfoTab("comments")}
                  className={`flex flex-1 items-center justify-center gap-1 rounded-ctl py-1 text-[12px] font-medium transition-colors ${
                    infoTab === "comments" ? "bg-active text-fg" : "text-muted hover:text-fg"
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>{t.lightbox.comments}</span>
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {infoTab === "details" ? (
                  <div className="space-y-4">
                    {/* Quick actions */}
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => void api.openExternalUrl(post.page_url)}
                        className="flex items-center justify-center gap-1.5 rounded-ctl bg-raised px-2 py-1.5 text-[11.5px] font-medium text-fg hover:bg-hover"
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-muted" />
                        <span>{t.lightbox.openOnSite}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(post.file_url)
                            .then(() => showToast(t.ctx.copied, "ok"))
                        }
                        className="flex items-center justify-center gap-1.5 rounded-ctl bg-raised px-2 py-1.5 text-[11.5px] font-medium text-fg hover:bg-hover"
                      >
                        <Copy className="h-3.5 w-3.5 text-muted" />
                        <span>{t.lightbox.copyUrl}</span>
                      </button>
                    </div>

                    {/* Local collections picker */}
                    {collections.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-medium uppercase tracking-wider text-faint">
                          {t.lightbox.localCollection}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {collections.map((col) => {
                            const inside = postCollectionIds.includes(col.id);
                            return (
                              <button
                                key={col.id}
                                type="button"
                                onClick={async () => {
                                  if (inside) {
                                    await removePostFromCollection(col.id, post);
                                    setPostCollectionIds((ids) => ids.filter((i) => i !== col.id));
                                  } else {
                                    await addPostsToCollection(col.id, [post]);
                                    setPostCollectionIds((ids) => [...ids, col.id]);
                                  }
                                }}
                                className={`flex items-center gap-1 rounded-pill px-2 py-0.5 text-[11.5px] transition-colors ${
                                  inside
                                    ? "bg-ok/15 text-ok ring-1 ring-ok/30"
                                    : "bg-raised text-muted hover:bg-hover hover:text-fg"
                                }`}
                              >
                                <FolderPlus className="h-3 w-3" />
                                <span>{col.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Metadata grid */}
                    <dl className="tnum grid grid-cols-2 gap-y-1.5 rounded-ctl bg-canvas p-2.5 text-[11.5px]">
                      <dt className="text-faint">{t.lightbox.score}</dt>
                      <dd className="text-right font-mono text-fg">{post.score}</dd>
                      <dt className="text-faint">{t.lightbox.rating}</dt>
                      <dd className="text-right font-mono uppercase text-fg">{post.rating}</dd>
                      <dt className="text-faint">{t.lightbox.dimensions}</dt>
                      <dd className="text-right font-mono text-fg">
                        {post.width}×{post.height}
                      </dd>
                      {post.owner && (
                        <>
                          <dt className="text-faint">{t.lightbox.owner}</dt>
                          <dd className="truncate text-right font-mono text-fg">{post.owner}</dd>
                        </>
                      )}
                      {post.parent_id && (
                        <>
                          <dt className="text-faint">{t.lightbox.parent}</dt>
                          <dd className="text-right">
                            <button
                              type="button"
                              onClick={() => {
                                closeLightbox();
                                void runSearch(`parent:${post.parent_id}`);
                              }}
                              className="font-mono text-ok hover:underline"
                            >
                              #{post.parent_id}
                            </button>
                          </dd>
                        </>
                      )}
                      {post.has_children && (
                        <>
                          <dt className="text-faint">{t.lightbox.children}</dt>
                          <dd className="text-right">
                            <button
                              type="button"
                              onClick={() => {
                                closeLightbox();
                                void runSearch(`parent:${post.id}`);
                              }}
                              className="font-mono text-ok hover:underline"
                            >
                              {t.lightbox.showChildren}
                            </button>
                          </dd>
                        </>
                      )}
                    </dl>

                    {safeSource && (
                      <button
                        type="button"
                        onClick={() => void api.openExternalUrl(safeSource.href)}
                        className="flex w-full items-center justify-between gap-2 rounded-ctl bg-canvas px-2.5 py-1.5 text-left text-[11.5px] text-muted hover:bg-raised hover:text-fg"
                      >
                        <span className="truncate font-mono">{safeSource.host}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </button>
                    )}

                    {/* Grouped colored tags */}
                    <div className="space-y-3">
                      {groupedTags.map((group) => (
                        <div key={group.category}>
                          <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-faint">
                            {categoryTitle(group.category)} ({group.tags.length})
                          </div>
                          <div className="space-y-0.5">
                            {group.tags.map((tagName) => (
                              <div
                                key={tagName}
                                data-tag-name={tagName}
                                className="group/tag flex items-center justify-between gap-1 rounded-badge px-1.5 py-0.5 hover:bg-raised"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    closeLightbox();
                                    void runSearch(tagName);
                                  }}
                                  className={`min-w-0 flex-1 truncate text-left font-mono text-[11.5px] hover:underline ${tagColorClass(
                                    group.category
                                  )}`}
                                >
                                  {tagName}
                                </button>
                                <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/tag:opacity-100">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      closeLightbox();
                                      void appendTagToSearch(tagName, false);
                                    }}
                                    title={t.lightbox.addTag}
                                    className="rounded-xs p-0.5 text-muted hover:bg-hover hover:text-ok"
                                  >
                                    <Plus className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      closeLightbox();
                                      void appendTagToSearch(tagName, true);
                                    }}
                                    title={t.lightbox.excludeTag}
                                    className="rounded-xs p-0.5 text-muted hover:bg-hover hover:text-warn"
                                  >
                                    <Minus className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void addTagToBlacklist(tagName)}
                                    title={t.lightbox.blacklistTag}
                                    className="rounded-xs p-0.5 text-muted hover:bg-hover hover:text-danger"
                                  >
                                    <Ban className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : commentsLoading ? (
                  <p className="py-8 text-center text-[12px] text-faint">
                    {t.lightbox.loadingComments}
                  </p>
                ) : comments.length === 0 ? (
                  <p className="py-8 text-center text-[12px] text-faint">
                    {t.lightbox.noComments}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {comments.map((c) => (
                      <div key={c.id} className="rounded-ctl bg-canvas p-2.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-mono font-medium text-fg">{c.creator}</span>
                          <span className="text-faint">{c.created_at}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap break-words text-[12px] text-muted">
                          {c.body}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
