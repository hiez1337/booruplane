import {
  Check,
  Copy,
  Download,
  Film,
  FolderPlus,
  Heart,
  ImageOff,
  KeyRound,
  Loader2,
  Play,
  ScrollText,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import {
  computeIncrementalMasonryLayout,
  findVisibleMasonryCards,
  MASONRY_OVERSCAN,
  type MasonryLayoutState,
  type PositionedCard,
} from "../lib/masonry";
import { computeStripPanTiming, isLongStrip, pickVideoUrls } from "../lib/media";
import { useIsMobileLayout } from "../lib/platform";
import { mediaProxyStripUrl, mediaProxyUrl } from "../lib/url";
import { useAppStore, type LightboxSource } from "../store";
import type { LanguageCode, Post } from "../types";

const SCROLL_BUCKET_PX = 120;
const STRIP_MIN_PAN_OFFSET = 12;
const EMPTY_SELECTED_SET = new Set<string>();
const EMPTY_POSTS: Post[] = [];
const EMPTY_STRINGS: string[] = [];

const PostCard = memo(function PostCard({
  item,
  source,
  selected,
  highlighted,
  selectMode,
  hoverVideoPreview,
  isSiteFav,
  firstCollectionId,
  firstCollectionName,
  language,
  onRemoveFromCollection,
  onRemoveSiteFavorite,
}: {
  item: PositionedCard;
  source: LightboxSource;
  selected: boolean;
  highlighted?: boolean;
  selectMode: boolean;
  hoverVideoPreview: boolean;
  isSiteFav: boolean;
  firstCollectionId: number | null;
  firstCollectionName: string | null;
  language: LanguageCode;
  onRemoveFromCollection?: (post: Post) => void;
  onRemoveSiteFavorite?: (post: Post) => void;
}) {
  const { post } = item;
  const t = getDict(language);

  const [hovered, setHovered] = useState(false);
  const [playHoverVideo, setPlayHoverVideo] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFallbackIdx, setVideoFallbackIdx] = useState(0);
  const [videoFailed, setVideoFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [baseAspect, setBaseAspect] = useState<number | null>(null);
  const [stripActivated, setStripActivated] = useState(false);
  const [stripLoaded, setStripLoaded] = useState(false);
  const [stripError, setStripError] = useState(false);
  const [stripAspect, setStripAspect] = useState<number | null>(null);
  const [stripPanning, setStripPanning] = useState(false);

  const hoverTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);
  const hoverVideoRef = useRef<HTMLVideoElement | null>(null);
  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const stripImgRef = useRef<HTMLImageElement | null>(null);
  const stripProgressRef = useRef<HTMLDivElement | null>(null);
  const stripAnimRef = useRef<Animation | null>(null);
  const stripProgressAnimRef = useRef<Animation | null>(null);
  const stripPanTimerRef = useRef<number | null>(null);
  const activeAnimElRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (hovered && hoverVideoPreview && post.media_kind === "video") {
      setVideoFallbackIdx(0);
      setVideoFailed(false);
      hoverTimerRef.current = window.setTimeout(() => setPlayHoverVideo(true), 200);
    } else {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
      setPlayHoverVideo(false);
      setVideoReady(false);
    }
    return () => {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    };
  }, [hovered, hoverVideoPreview, post.media_kind]);

  const previewSrc = mediaProxyUrl(post.preview_url, true);
  const videoCandidates = useMemo(
    () => (post.media_kind === "video" ? pickVideoUrls(post) : EMPTY_STRINGS),
    [post]
  );
  const rawHoverVideoUrl =
    playHoverVideo && !videoFailed ? (videoCandidates[videoFallbackIdx] ?? "") : "";
  const videoSrc = rawHoverVideoUrl ? mediaProxyUrl(rawHoverVideoUrl, false) : "";
  const extBadge =
    post.media_kind === "video" || post.media_kind === "gif" ? post.file_ext.toUpperCase() : null;

  // Explicitly start muted playback & abort any open video Range stream immediately on unhover/unmount
  useEffect(() => {
    const vid = hoverVideoRef.current;
    if (!vid || !videoSrc) return;
    vid.muted = true;
    vid.defaultMuted = true;
    vid.playsInline = true;
    void vid.play().catch(() => {});
    return () => {
      vid.pause();
      vid.removeAttribute("src");
      vid.load();
    };
  }, [videoSrc]);
  const longStrip = post.media_kind !== "video" && isLongStrip(post.width, post.height);
  const stripPrimary = post.sample_url || post.file_url;
  const stripFallback =
    post.file_url && post.file_url !== stripPrimary ? post.file_url : undefined;
  const canCrispStrip =
    longStrip &&
    post.media_kind === "image" &&
    Boolean(stripPrimary) &&
    (stripPrimary !== post.preview_url ||
      Boolean(stripFallback && stripFallback !== post.preview_url));
  // Preserve full crisp 360px strip preview resolution via backend resize endpoint
  const stripSrc =
    canCrispStrip && stripActivated ? mediaProxyStripUrl(stripPrimary, stripFallback, 360) : "";

  // Defer crisp strip fetches briefly so rapid feed scrolling doesn't queue offscreen resizes
  useEffect(() => {
    if (!canCrispStrip || stripActivated) return;
    if (hovered) {
      setStripActivated(true);
      return;
    }
    const timer = window.setTimeout(() => setStripActivated(true), 120);
    return () => window.clearTimeout(timer);
  }, [canCrispStrip, stripActivated, hovered]);

  // Recover cached images that finished decoding before React attached onLoad
  useEffect(() => {
    if (!stripSrc) return;
    const img = stripImgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setStripAspect(img.naturalHeight / img.naturalWidth);
      setStripLoaded(true);
    }
  }, [stripSrc]);

  useEffect(() => {
    const img = baseImgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      if (longStrip) {
        setBaseAspect(img.naturalHeight / img.naturalWidth);
      }
      setImgLoaded(true);
    }
  }, [longStrip, previewSrc]);

  const useCrispPan = canCrispStrip && stripLoaded && !stripError;
  const useFallbackPan = longStrip && (!canCrispStrip || stripError) && imgLoaded && !imgError;
  const stripPanMode: "crisp" | "fallback" | "none" = useCrispPan
    ? "crisp"
    : useFallbackPan
    ? "fallback"
    : "none";

  const activeAspect =
    stripPanMode === "crisp"
      ? stripAspect ?? (post.width > 0 ? post.height / post.width : 0)
      : stripPanMode === "fallback"
      ? baseAspect ?? (post.width > 0 ? post.height / post.width : 0)
      : 0;

  const estimatedStripOffset =
    stripPanMode !== "none"
      ? Math.max(0, Math.round(item.width * activeAspect - item.height))
      : 0;

  // GPU-composited smooth downward pan on hover for tall strips.
  // Explicitly user-initiated hover preview: must not be frozen by Windows client-area animation flags.
  useEffect(() => {
    const clearTimer = () => {
      if (stripPanTimerRef.current !== null) {
        window.clearTimeout(stripPanTimerRef.current);
        stripPanTimerRef.current = null;
      }
    };

    const target =
      stripPanMode === "crisp"
        ? stripImgRef.current
        : stripPanMode === "fallback"
        ? baseImgRef.current
        : null;
    const bar = stripProgressRef.current;

    if (!target || estimatedStripOffset <= STRIP_MIN_PAN_OFFSET) {
      clearTimer();
      setStripPanning(false);
      stripAnimRef.current?.cancel();
      stripAnimRef.current = null;
      stripProgressAnimRef.current?.cancel();
      stripProgressAnimRef.current = null;
      return;
    }

    if (hovered) {
      stripPanTimerRef.current = window.setTimeout(() => {
        stripPanTimerRef.current = null;
        const el =
          stripPanMode === "crisp"
            ? stripImgRef.current
            : stripPanMode === "fallback"
            ? baseImgRef.current
            : null;
        if (!el) return;

        const measuredOffset =
          el.offsetHeight > 0
            ? Math.max(0, Math.round(el.offsetHeight - item.height))
            : estimatedStripOffset;
        const panOffset = measuredOffset > STRIP_MIN_PAN_OFFSET ? measuredOffset : estimatedStripOffset;
        if (panOffset <= STRIP_MIN_PAN_OFFSET) return;

        stripAnimRef.current?.cancel();
        stripProgressAnimRef.current?.cancel();

        const timing = computeStripPanTiming(panOffset);
        activeAnimElRef.current = el;
        setStripPanning(true);

        stripAnimRef.current = el.animate(
          [
            { transform: "translate3d(0, 0, 0)", offset: 0, easing: "linear" },
            {
              transform: "translate3d(0, 0, 0)",
              offset: timing.holdStartOffset,
              easing: "cubic-bezier(0.12, 0, 0.88, 1)",
            },
            {
              transform: `translate3d(0, -${panOffset}px, 0)`,
              offset: timing.panEndOffset,
              easing: "linear",
            },
            {
              transform: `translate3d(0, -${panOffset}px, 0)`,
              offset: timing.holdEndOffset,
              easing: "cubic-bezier(0.4, 0, 0.2, 1)",
            },
            { transform: "translate3d(0, 0, 0)", offset: 1 },
          ],
          {
            duration: timing.totalMs,
            iterations: Infinity,
          }
        );

        if (bar) {
          stripProgressAnimRef.current = bar.animate(
            [
              { transform: "scaleY(0)", offset: 0, easing: "linear" },
              {
                transform: "scaleY(0)",
                offset: timing.holdStartOffset,
                easing: "cubic-bezier(0.12, 0, 0.88, 1)",
              },
              {
                transform: "scaleY(1)",
                offset: timing.panEndOffset,
                easing: "linear",
              },
              {
                transform: "scaleY(1)",
                offset: timing.holdEndOffset,
                easing: "cubic-bezier(0.4, 0, 0.2, 1)",
              },
              { transform: "scaleY(0)", offset: 1 },
            ],
            {
              duration: timing.totalMs,
              iterations: Infinity,
            }
          );
        }
      }, 120);

      return clearTimer;
    }

    clearTimer();
    setStripPanning(false);
    const animTarget = activeAnimElRef.current ?? target;
    if (stripAnimRef.current && animTarget) {
      let currentY = 0;
      try {
        const tf = window.getComputedStyle(animTarget).transform;
        if (tf && tf !== "none") {
          const matrix = new DOMMatrixReadOnly(tf);
          if (Number.isFinite(matrix.m42)) currentY = matrix.m42;
        }
      } catch {
        currentY = 0;
      }
      stripAnimRef.current.cancel();
      stripAnimRef.current = null;
      if (Math.abs(currentY) > 1) {
        const returnAnim = animTarget.animate(
          [
            { transform: `translate3d(0, ${currentY}px, 0)` },
            { transform: "translate3d(0, 0, 0)" },
          ],
          {
            duration: 260,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          }
        );
        stripAnimRef.current = returnAnim;
        returnAnim.onfinish = () => {
          if (stripAnimRef.current === returnAnim) stripAnimRef.current = null;
        };
      }
    }
    if (stripProgressAnimRef.current) {
      stripProgressAnimRef.current.cancel();
      stripProgressAnimRef.current = null;
    }
  }, [hovered, stripPanMode, estimatedStripOffset, item.height]);

  useEffect(() => {
    return () => {
      if (stripPanTimerRef.current !== null) window.clearTimeout(stripPanTimerRef.current);
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      stripAnimRef.current?.cancel();
      stripProgressAnimRef.current?.cancel();
    };
  }, []);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  };

  const showFallbackStripLayout = longStrip && (!canCrispStrip || stripError);

  return (
    <article
      data-post-uid={post.uid}
      data-post-source={source}
      data-strip-card={longStrip ? "true" : undefined}
      data-strip-panning={longStrip ? (stripPanning ? "true" : "false") : undefined}
      style={{
        position: "absolute",
        left: item.left,
        top: item.top,
        width: item.width,
        height: item.height,
        contain: "layout style",
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== "touch") return;
        cancelLongPress();
        const targetEl = e.currentTarget;
        const startX = e.clientX;
        const startY = e.clientY;
        longPressStartRef.current = { x: startX, y: startY };
        longPressTimerRef.current = window.setTimeout(() => {
          longPressTimerRef.current = null;
          longPressStartRef.current = null;
          suppressNextClickRef.current = true;
          targetEl.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: startX,
              clientY: startY,
            })
          );
        }, 450);
      }}
      onPointerEnter={(e) => {
        if (e.pointerType !== "touch") setHovered(true);
      }}
      onPointerMove={(e) => {
        if (e.pointerType === "touch") {
          const start = longPressStartRef.current;
          if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
            cancelLongPress();
          }
          return;
        }
        if (!hovered) setHovered(true);
      }}
      onPointerUp={() => cancelLongPress()}
      onPointerLeave={(e) => {
        cancelLongPress();
        if (e.pointerType !== "touch") setHovered(false);
      }}
      onPointerCancel={() => {
        cancelLongPress();
        setHovered(false);
      }}
      onClick={(e) => {
        if (suppressNextClickRef.current) {
          suppressNextClickRef.current = false;
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const store = useAppStore.getState();
        if (selectMode || e.ctrlKey || e.metaKey) {
          e.preventDefault();
          store.toggleSelectPost(post.uid);
        } else {
          store.openLightbox(post.uid, source);
        }
      }}
      className={`group cursor-pointer overflow-hidden rounded-ctl bg-raised ${
        selected
          ? "ring-2 ring-fg"
          : highlighted
          ? "ring-2 ring-ok"
          : "ring-1 ring-line hover:ring-line-strong"
      }`}
    >
      {imgError && !stripLoaded ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-raised px-3 text-center text-faint">
          <ImageOff className="h-5 w-5 opacity-60" />
          <span className="font-mono text-[10.5px]">#{post.id}</span>
          <span className="text-[10.5px]">{t.feed.imageLoadError}</span>
        </div>
      ) : (
        <img
          ref={baseImgRef}
          src={previewSrc}
          alt={`#${post.id}`}
          loading="eager"
          decoding="async"
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setBaseAspect(img.naturalHeight / img.naturalWidth);
            }
            setImgLoaded(true);
          }}
          onError={() => setImgError(true)}
          style={
            showFallbackStripLayout
              ? {
                  willChange: hovered || stripPanning ? "transform" : "auto",
                }
              : undefined
          }
          className={
            showFallbackStripLayout
              ? `pointer-events-none block h-auto min-h-full w-full max-w-none object-cover object-top transition-opacity duration-200 ${
                  imgLoaded ? "opacity-100" : "opacity-0"
                }`
              : `h-full w-full object-cover ${
                  longStrip ? "object-top" : "object-center"
                } transition-opacity duration-200 ${imgLoaded ? "opacity-100" : "opacity-0"}`
          }
        />
      )}

      {stripSrc && !stripError && (
        <img
          ref={stripImgRef}
          src={stripSrc}
          alt={`#${post.id}`}
          data-strip-img="crisp"
          loading="eager"
          decoding="async"
          fetchPriority={hovered ? "high" : "low"}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setStripAspect(img.naturalHeight / img.naturalWidth);
            }
            setStripLoaded(true);
          }}
          onError={() => setStripError(true)}
          style={{
            willChange: hovered || stripPanning ? "transform" : "auto",
          }}
          className={`pointer-events-none absolute left-0 top-0 block h-auto min-h-full w-full max-w-none object-cover object-top transition-opacity duration-200 ${
            stripLoaded ? "opacity-100" : "opacity-0"
          }`}
        />
      )}

      {stripPanMode !== "none" && estimatedStripOffset > STRIP_MIN_PAN_OFFSET && (
        <div
          className={`pointer-events-none absolute bottom-12 right-1.5 top-2.5 z-10 w-[3px] overflow-hidden rounded-full bg-black/45 transition-opacity duration-150 ${
            stripPanning ? "opacity-100" : "opacity-0"
          }`}
        >
          <div
            ref={stripProgressRef}
            style={{ transform: "scaleY(0)" }}
            className="h-full w-full origin-top rounded-full bg-white/85"
          />
        </div>
      )}

      {playHoverVideo && videoSrc && !videoFailed && (
        <video
          key={videoSrc}
          ref={hoverVideoRef}
          src={videoSrc}
          muted
          loop
          autoPlay
          playsInline
          preload="auto"
          onLoadedData={(e) => {
            const vid = e.currentTarget;
            vid.muted = true;
            vid.defaultMuted = true;
            setVideoReady(true);
            if (vid.paused) {
              void vid.play().catch(() => {});
            }
          }}
          onPlaying={() => setVideoReady(true)}
          onError={() => {
            if (videoFallbackIdx + 1 < videoCandidates.length) {
              setVideoReady(false);
              setVideoFallbackIdx((i) => i + 1);
            } else {
              setVideoReady(false);
              setVideoFailed(true);
            }
          }}
          className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-150 ${
            videoReady ? "opacity-100" : "opacity-0"
          }`}
        />
      )}

      {/* Top-left badges: Video/GIF + Select */}
      <div className="pointer-events-none absolute left-2 top-2 z-10 flex items-center gap-1">
        {(selectMode || selected) && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              useAppStore.getState().toggleSelectPost(post.uid);
            }}
            className={`pointer-events-auto flex h-5 w-5 items-center justify-center rounded-xs border transition-colors ${
              selected
                ? "border-fg bg-fg text-accent-fg"
                : "border-white/40 bg-black/60 text-white"
            }`}
          >
            {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
          </button>
        )}
        {extBadge && (
          <span className="flex items-center gap-1 rounded-badge bg-black/80 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-white">
            {post.media_kind === "video" ? (
              hovered && hoverVideoPreview && !videoReady && !videoFailed ? (
                <Loader2 className="h-2.5 w-2.5 animate-spin" />
              ) : (
                <Play className="h-2.5 w-2.5 fill-current" />
              )
            ) : (
              <Film className="h-2.5 w-2.5" />
            )}
            {extBadge}
          </span>
        )}
        {longStrip && (
          <span className="flex items-center gap-1 rounded-badge bg-black/80 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-white">
            {hovered && canCrispStrip && !stripLoaded && !stripError ? (
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
            ) : (
              <ScrollText className="h-2.5 w-2.5" />
            )}
            {t.feed.stripBadge}
          </span>
        )}
      </div>

      {/* Hover quick overlay */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-1 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
        <div className="tnum min-w-0 font-mono text-[11px] text-white/90">
          <div className="truncate">#{post.id}</div>
          <div className="text-[10px] text-white/70">
            {post.width}×{post.height} · ★{post.score}
          </div>
        </div>

        <div className="pointer-events-auto flex shrink-0 items-center gap-1">
          {onRemoveSiteFavorite ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemoveSiteFavorite(post);
              }}
              title={t.feed.removeSiteFav}
              className="flex h-6 w-6 items-center justify-center rounded-badge bg-black/70 text-danger transition-colors hover:bg-danger hover:text-white"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void useAppStore.getState().toggleSiteFavorite(post);
              }}
              title={isSiteFav ? t.lightbox.removeSiteFavorite : t.lightbox.siteFavorite}
              className={`flex h-6 w-6 items-center justify-center rounded-badge bg-black/70 transition-colors hover:bg-black ${
                isSiteFav ? "text-danger" : "text-white/90 hover:text-danger"
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${isSiteFav ? "fill-current" : ""}`} />
            </button>
          )}
          {firstCollectionId !== null && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void useAppStore.getState().addPostsToCollection(firstCollectionId, [post]);
              }}
              title={firstCollectionName ?? undefined}
              className="flex h-6 w-6 items-center justify-center rounded-badge bg-black/70 text-white/90 transition-colors hover:bg-black hover:text-ok"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void useAppStore.getState().enqueueDownloads([post]);
            }}
            title={t.lightbox.download}
            className="flex h-6 w-6 items-center justify-center rounded-badge bg-black/70 text-white/90 transition-colors hover:bg-black hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          {onRemoveFromCollection && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemoveFromCollection(post);
              }}
              title={t.collections.removePost}
              className="flex h-6 w-6 items-center justify-center rounded-badge bg-black/70 text-white/90 transition-colors hover:bg-danger hover:text-white"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </article>
  );
});

export const MasonryFeed = memo(function MasonryFeed({
  posts,
  source,
  resetKey,
  loading,
  hasMore,
  onLoadMore,
  authRequired = false,
  error = null,
  warning = null,
  filteredCount = 0,
  emptyTitle,
  emptyHint,
  onRemoveFromCollection,
  onRemoveSiteFavorite,
}: {
  posts: Post[];
  source: LightboxSource;
  resetKey?: string | number;
  loading: boolean;
  hasMore: boolean;
  onLoadMore?: () => void;
  authRequired?: boolean;
  error?: string | null;
  warning?: string | null;
  filteredCount?: number;
  emptyTitle?: string;
  emptyHint?: string;
  onRemoveFromCollection?: (post: Post) => void;
  onRemoveSiteFavorite?: (post: Post) => void;
}) {
  const {
    layoutMode,
    columns,
    selectMode,
    selectedUids,
    clearSelection,
    enqueueDownloads,
    firstCollectionId,
    firstCollectionName,
    addPostsToCollection,
    hoverVideoPreview,
    setAuthModalOpen,
    showToast,
    language,
    reportScrollPosition,
    scrollRestoreRequest,
    highlightedPostUid,
    highlightedSource,
    siteFavoriteIds,
    feedZenMode,
    mobileFeedAutoHideBars,
    setMobileChromeHidden,
  } = useAppStore(
    useShallow((s) => ({
      layoutMode: s.layoutMode,
      columns: s.columns,
      selectMode: s.selectMode,
      selectedUids: s.selectedUids,
      clearSelection: s.clearSelection,
      enqueueDownloads: s.enqueueDownloads,
      firstCollectionId: s.collections[0]?.id ?? null,
      firstCollectionName: s.collections[0]?.name ?? null,
      addPostsToCollection: s.addPostsToCollection,
      hoverVideoPreview: s.settings.hover_video_preview,
      setAuthModalOpen: s.setAuthModalOpen,
      showToast: s.showToast,
      language: s.settings.language,
      reportScrollPosition: s.reportScrollPosition,
      scrollRestoreRequest: s.scrollRestoreRequest,
      highlightedPostUid: s.highlightedPostUid,
      highlightedSource: s.highlightedSource,
      siteFavoriteIds: s.siteFavoriteIds,
      feedZenMode: s.feedZenMode,
      mobileFeedAutoHideBars: s.readerPrefs.mobileFeedAutoHideBars,
      setMobileChromeHidden: s.setMobileChromeHidden,
    }))
  );

  const t = getDict(language);
  const isMobileLayout = useIsMobileLayout();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastScrollYRef = useRef(0);
  const scrollDeltaAccumRef = useRef(0);
  const appliedRestoreNonceRef = useRef<number>(0);
  const prevResetKeyRef = useRef<string | number>(resetKey);
  const layoutRef = useRef<MasonryLayoutState | null>(null);
  const [containerWidth, setContainerWidth] = useState(1000);
  const [layoutReady, setLayoutReady] = useState(false);
  const [scrollBucket, setScrollBucket] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(800);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const updateSize = () => {
      const nextW = Math.max(320, el.clientWidth - 20);
      const nextH = Math.max(300, el.clientHeight);
      setContainerWidth((prev) => (prev === nextW ? prev : nextW));
      setViewportHeight((prev) => (prev === nextH ? prev : nextH));
      if (el.clientWidth > 0) {
        setLayoutReady(true);
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const effectiveColumns = useMemo(() => {
    if (containerWidth < 520) return Math.min(columns, 2);
    if (containerWidth < 768) return Math.min(columns, 3);
    return columns;
  }, [columns, containerWidth]);

  // Incremental layout engine: preserves existing card object references on infinite-scroll appends
  const layout = useMemo(() => {
    const next = computeIncrementalMasonryLayout(
      layoutRef.current,
      posts,
      effectiveColumns,
      containerWidth,
      layoutMode
    );
    layoutRef.current = next;
    return next;
  }, [posts, effectiveColumns, containerWidth, layoutMode]);

  // Reset scroll to 0 on new searches, OR restore saved scrollTop on Back/Forward history navigation
  useEffect(() => {
    const resetChanged = prevResetKeyRef.current !== resetKey;
    prevResetKeyRef.current = resetKey;

    if (
      scrollRestoreRequest &&
      scrollRestoreRequest.source === source &&
      scrollRestoreRequest.nonce !== appliedRestoreNonceRef.current
    ) {
      if (scrollRestoreRequest.focusUid) {
        return;
      }
      appliedRestoreNonceRef.current = scrollRestoreRequest.nonce;
      const top = scrollRestoreRequest.top;
      window.requestAnimationFrame(() => {
        if (scrollerRef.current) {
          scrollerRef.current.scrollTop = top;
        }
        setScrollBucket(Math.floor(top / SCROLL_BUCKET_PX) * SCROLL_BUCKET_PX);
        reportScrollPosition(source, top);
      });
      return;
    }

    if (resetChanged || !scrollRestoreRequest || scrollRestoreRequest.source !== source) {
      if (scrollerRef.current) {
        scrollerRef.current.scrollTop = 0;
      }
      setScrollBucket(0);
      reportScrollPosition(source, 0);
    }
  }, [resetKey, source, scrollRestoreRequest, reportScrollPosition]);

  // Scroll cleanly to a jumped post once the real measured column layout is available
  useEffect(() => {
    if (
      !layoutReady ||
      !scrollRestoreRequest ||
      scrollRestoreRequest.source !== source ||
      !scrollRestoreRequest.focusUid ||
      scrollRestoreRequest.nonce === appliedRestoreNonceRef.current
    ) {
      return;
    }
    const focusCard = layout.items.find((c) => c.post.uid === scrollRestoreRequest.focusUid);
    if (!focusCard && layout.items.length === 0) {
      return;
    }
    appliedRestoreNonceRef.current = scrollRestoreRequest.nonce;
    const vh = scrollerRef.current?.clientHeight || viewportHeight;
    const targetTop = focusCard
      ? Math.max(0, Math.round(focusCard.top - Math.max(40, (vh - focusCard.height) / 2)))
      : scrollRestoreRequest.top;
    window.requestAnimationFrame(() => {
      if (scrollerRef.current) {
        scrollerRef.current.scrollTop = targetTop;
      }
      setScrollBucket(Math.floor(targetTop / SCROLL_BUCKET_PX) * SCROLL_BUCKET_PX);
      reportScrollPosition(source, targetTop);
    });
  }, [layoutReady, layout, source, scrollRestoreRequest, viewportHeight, reportScrollPosition]);

  // O(C log(N/C) + K) column-bucketed binary search for visible virtualized cards
  const visibleItems = useMemo(
    () => findVisibleMasonryCards(layout, scrollBucket, viewportHeight, MASONRY_OVERSCAN),
    [layout, scrollBucket, viewportHeight]
  );

  // rAF-throttled quantized scroll update (zero redundant reconciles within 120px of 900px overscan)
  const handleScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    if (scrollRafRef.current === null) {
      scrollRafRef.current = window.requestAnimationFrame(() => {
        scrollRafRef.current = null;
        const cur = scrollerRef.current;
        if (cur) {
          const maxScroll = Math.max(0, cur.scrollHeight - cur.clientHeight);
          const exactTop = Math.max(0, Math.min(cur.scrollTop, maxScroll));
          const bucket = Math.floor(exactTop / SCROLL_BUCKET_PX) * SCROLL_BUCKET_PX;
          setScrollBucket((prev) => (prev === bucket ? prev : bucket));
          reportScrollPosition(source, exactTop);

          if (source === "feed" && isMobileLayout && mobileFeedAutoHideBars && !feedZenMode) {
            const dy = exactTop - lastScrollYRef.current;
            if (exactTop <= 44) {
              scrollDeltaAccumRef.current = 0;
              setMobileChromeHidden(false);
            } else if (dy !== 0) {
              if ((dy > 0 && scrollDeltaAccumRef.current < 0) || (dy < 0 && scrollDeltaAccumRef.current > 0)) {
                scrollDeltaAccumRef.current = 0;
              }
              scrollDeltaAccumRef.current += dy;
              if (scrollDeltaAccumRef.current > 36) {
                setMobileChromeHidden(true);
                scrollDeltaAccumRef.current = 0;
              } else if (scrollDeltaAccumRef.current < -24) {
                setMobileChromeHidden(false);
                scrollDeltaAccumRef.current = 0;
              }
            }
            lastScrollYRef.current = exactTop;
          }
        }
      });
    }
    if (
      onLoadMore &&
      hasMore &&
      !loading &&
      el.scrollHeight - (el.scrollTop + el.clientHeight) < 700
    ) {
      onLoadMore();
    }
  };

  const selectedSet = useMemo(
    () => (selectedUids.length === 0 ? EMPTY_SELECTED_SET : new Set(selectedUids)),
    [selectedUids]
  );
  const selectedPosts = useMemo(
    () => (selectedSet.size === 0 ? EMPTY_POSTS : posts.filter((p) => selectedSet.has(p.uid))),
    [posts, selectedSet]
  );

  return (
    <div className="relative flex h-full flex-col">
      {(error || warning || filteredCount > 0) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-1.5 text-[12px]">
          {error && <span className="text-danger">{error}</span>}
          {warning && <span className="text-warn">{warning}</span>}
          {filteredCount > 0 && (
            <span className="tnum text-faint">
              {t.feed.filteredNotice}: <strong className="text-muted">{filteredCount}</strong>
            </span>
          )}
        </div>
      )}

      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        style={
          source === "feed" && isMobileLayout && !feedZenMode
            ? {
                paddingTop: "calc(56px + var(--safe-top))",
                paddingBottom: "calc(66px + var(--safe-bottom))",
              }
            : undefined
        }
        className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5"
      >
        {authRequired ? (
          <div className="mx-auto mt-16 max-w-lg rounded-card border border-line-strong bg-panel p-6 text-center">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-ctl bg-raised text-warn">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h2 className="text-[15px] font-semibold text-fg">{t.feed.authBannerTitle}</h2>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
              {t.feed.authBannerBody}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void api.openLoginWindow(false)}
                className="flex items-center gap-1.5 rounded-ctl bg-accent px-3.5 py-2 text-[12.5px] font-semibold text-accent-fg transition-opacity hover:opacity-90"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {t.feed.openLoginWindow}
              </button>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="rounded-ctl bg-raised px-3.5 py-2 text-[12.5px] font-medium text-fg transition-colors hover:bg-hover"
              >
                {t.feed.enterManually}
              </button>
            </div>
          </div>
        ) : posts.length === 0 && !loading ? (
          <div className="mx-auto mt-20 max-w-md text-center">
            <p className="text-[14px] font-medium text-fg">{emptyTitle ?? t.feed.emptyTitle}</p>
            <p className="mt-1 text-[12.5px] text-faint">{emptyHint ?? t.feed.emptyHint}</p>
          </div>
        ) : (
          <>
            <div style={{ position: "relative", height: layout.totalHeight, width: "100%" }}>
              {visibleItems.map((item) => (
                <PostCard
                  key={item.post.uid}
                  item={item}
                  source={source}
                  selected={selectedSet.has(item.post.uid)}
                  highlighted={highlightedPostUid === item.post.uid && highlightedSource === source}
                  selectMode={selectMode}
                  hoverVideoPreview={hoverVideoPreview}
                  isSiteFav={Boolean(siteFavoriteIds[item.post.uid])}
                  firstCollectionId={firstCollectionId}
                  firstCollectionName={firstCollectionName}
                  language={language}
                  onRemoveFromCollection={onRemoveFromCollection}
                  onRemoveSiteFavorite={onRemoveSiteFavorite}
                />
              ))}
            </div>

            <div className="flex items-center justify-center py-6">
              {loading ? (
                <div className="flex items-center gap-2 text-[12.5px] text-muted">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{t.feed.loading}</span>
                </div>
              ) : hasMore && onLoadMore ? (
                <button
                  type="button"
                  onClick={onLoadMore}
                  className="rounded-ctl bg-raised px-4 py-1.5 text-[12.5px] font-medium text-fg transition-colors hover:bg-hover"
                >
                  {t.feed.loadMore}
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>

      {/* Multi-select batch action bar */}
      {selectedPosts.length > 0 && (
        <div className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-card border border-line-strong bg-panel px-3.5 py-2 shadow-pop">
          <span className="tnum text-[12.5px] font-semibold text-fg">
            {t.feed.selectedCount}: {selectedPosts.length}
          </span>
          <div className="h-4 w-px bg-line-strong" />
          <button
            type="button"
            onClick={() => void enqueueDownloads(selectedPosts)}
            className="flex items-center gap-1.5 rounded-ctl bg-accent px-2.5 py-1 text-[12px] font-semibold text-accent-fg hover:opacity-90"
          >
            <Download className="h-3.5 w-3.5" />
            {t.feed.downloadSelected}
          </button>
          {firstCollectionId !== null && (
            <button
              type="button"
              onClick={() => void addPostsToCollection(firstCollectionId, selectedPosts)}
              className="flex items-center gap-1.5 rounded-ctl bg-raised px-2.5 py-1 text-[12px] font-medium text-fg hover:bg-hover"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              {t.feed.addToCollection}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const urls = selectedPosts.map((p) => p.file_url).join("\n");
              void navigator.clipboard
                .writeText(urls)
                .then(() => showToast(t.ctx.copied, "ok"))
                .catch(() => {});
            }}
            className="flex items-center gap-1.5 rounded-ctl bg-raised px-2.5 py-1 text-[12px] font-medium text-fg hover:bg-hover"
          >
            <Copy className="h-3.5 w-3.5" />
            {t.feed.exportUrls}
          </button>
          <button
            type="button"
            onClick={clearSelection}
            title={t.feed.clearSelection}
            className="rounded-badge p-1 text-muted hover:bg-hover hover:text-fg"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
});
