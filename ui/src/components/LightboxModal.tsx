import {
  ArrowLeft,
  Ban,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  FolderPlus,
  Heart,
  ImageOff,
  Info,
  Loader2,
  MessageSquare,
  Minus,
  Plus,
  RotateCcw,
  ScrollText,
  Settings2,
  SkipForward,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import { computeReaderInitialWidth, isLongStrip, pickVideoUrls } from "../lib/media";
import { useIsMobileLayout } from "../lib/platform";
import { mediaProxyUrl, parseSafeHttpsUrl } from "../lib/url";
import { useAppStore } from "../store";
import type { Post, PostComment, ReaderBgMode, TagCategory } from "../types";
import { CollectionPickerModal } from "./CollectionPickerModal";
import { ModalDialog } from "./ModalDialog";
import { ReaderSettingsSheet } from "./ReaderSettingsSheet";
import { ReaderWebStream, type ReaderWebStreamHandle } from "./ReaderWebStream";
import { VideoPlayer } from "./VideoPlayer";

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

function readerBgClass(bg: ReaderBgMode): string {
  if (bg === "amoled") return "bg-black";
  if (bg === "gray") return "bg-[#1c1d21]";
  return "bg-bg";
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
    readerPrefs,
    updateReaderPrefs,
    setReaderImmersive,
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
      readerPrefs: s.readerPrefs,
      updateReaderPrefs: s.updateReaderPrefs,
      setReaderImmersive: s.setReaderImmersive,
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
  const pagedScrollRef = useRef<HTMLDivElement>(null);
  const webStreamRef = useRef<ReaderWebStreamHandle>(null);
  const pendingAdvanceIndexRef = useRef<number | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const manualQualityOverrideRef = useRef(false);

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
  const isOpen = Boolean(post);
  const isWebMode = readerPrefs.mode === "web";
  const isVideo = post?.media_kind === "video";

  const [useOriginal, setUseOriginal] = useState(readerPrefs.defaultOriginal);
  const [chromeVisible, setChromeVisible] = useState(!isMobileLayout);
  const [topEdgePeek, setTopEdgePeek] = useState(false);
  const [sideEdgePeek, setSideEdgePeek] = useState<"left" | "right" | null>(null);
  const [hintHovered, setHintHovered] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [showReaderSettings, setShowReaderSettings] = useState(false);
  const [collectionPickerOpen, setCollectionPickerOpen] = useState(false);
  const [infoTab, setInfoTab] = useState<"details" | "comments">("details");
  const [stageWidth, setStageWidth] = useState(1100);
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number } | null>(null);
  const [imgLoading, setImgLoading] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [hintAutoVisible, setHintAutoVisible] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [swipeDragX, setSwipeDragX] = useState(0);
  const dragOrigin = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const lastTapAtRef = useRef(0);
  const touchStateRef = useRef<{
    mode: "none" | "tap_or_swipe" | "swipe_h" | "pan" | "pinch" | "edge_back";
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    panX: number;
    panY: number;
    pinchDist: number;
    pinchZoom: number;
    moved: boolean;
  }>({
    mode: "none",
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    panX: 0,
    panY: 0,
    pinchDist: 0,
    pinchZoom: 1,
    moved: false,
  });

  const [comments, setComments] = useState<PostComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [postCollectionIds, setPostCollectionIds] = useState<number[]>([]);

  // Capture initial index whenever opening reader or toggling into web mode
  const webMountKeyRef = useRef(0);
  const webInitialIndexRef = useRef(0);
  const prevWasOpenRef = useRef(false);
  const prevModeRef = useRef(readerPrefs.mode);
  if (isOpen && (!prevWasOpenRef.current || prevModeRef.current !== readerPrefs.mode)) {
    webInitialIndexRef.current = Math.max(0, currentIndex);
    webMountKeyRef.current += 1;
  }
  prevWasOpenRef.current = isOpen;
  prevModeRef.current = readerPrefs.mode;

  // Reset chrome state cleanly whenever reader opens/closes
  useEffect(() => {
    if (!isOpen) {
      setShowInfo(false);
      setShowReaderSettings(false);
      setCollectionPickerOpen(false);
      setTopEdgePeek(false);
      setSideEdgePeek(null);
      setHintHovered(false);
      setHintAutoVisible(false);
      pendingAdvanceIndexRef.current = null;
      setReaderImmersive(false);
      return;
    }
    setChromeVisible(!isMobileLayout);
    setTopEdgePeek(false);
    setSideEdgePeek(null);
    setShowInfo(false);
    setShowReaderSettings(false);
    setCollectionPickerOpen(false);
    if (!isMobileLayout && !lightboxHintShownOnce) {
      lightboxHintShownOnce = true;
      setHintAutoVisible(true);
      const timer = window.setTimeout(() => setHintAutoVisible(false), 4500);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen, isMobileLayout, setReaderImmersive]);

  // Track stage width for crisp tall-strip smart width calculations
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !isOpen) return;
    const sync = () => {
      if (el.clientWidth > 0) setStageWidth(el.clientWidth);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isOpen, showInfo, isWebMode]);

  // Sync native mobile immersive status-bar state with reader chrome visibility
  useEffect(() => {
    const immersive = Boolean(
      isOpen && !chromeVisible && !showInfo && !showReaderSettings && !collectionPickerOpen
    );
    setReaderImmersive(immersive);
    return () => setReaderImmersive(false);
  }, [isOpen, chromeVisible, showInfo, showReaderSettings, collectionPickerOpen, setReaderImmersive]);

  // Sync native hardware volume-key paging (disabled on video so OS volume controls audio)
  useEffect(() => {
    const wantVolumeKeys = Boolean(isOpen && readerPrefs.volumeKeys && (isWebMode || !isVideo));
    void api.setVolumeKeyPaging(wantVolumeKeys);
    return () => {
      void api.setVolumeKeyPaging(false);
    };
  }, [isOpen, readerPrefs.volumeKeys, isWebMode, isVideo]);

  // Reset per-post paged zoom / image state when post changes (auto-original for tall strips!)
  useEffect(() => {
    const autoStrip = Boolean(
      post && post.media_kind !== "video" && isLongStrip(post.width, post.height)
    );
    manualQualityOverrideRef.current = false;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSwipeDragX(0);
    setNaturalDims(null);
    setUseOriginal(readerPrefs.defaultOriginal || autoStrip);
    setImgFailed(false);
    setImgLoading(Boolean(post && post.media_kind !== "video" && !isWebMode));
    setRetryNonce(0);
    setInfoTab("details");
    setComments([]);
    if (pagedScrollRef.current) {
      pagedScrollRef.current.scrollTop = 0;
    }
    if (post) {
      void api
        .getPostCollections(post.site, post.id)
        .then(setPostCollectionIds)
        .catch(() => setPostCollectionIds([]));
    }
  }, [post?.uid, isWebMode, readerPrefs.defaultOriginal]);

  const triggerLoadMore = useCallback(() => {
    if (!canLoadMore || sourceLoading) return;
    if (lightboxSource === "feed") {
      void loadMoreFeed();
    } else if (lightboxSource === "site_favorites") {
      void loadSiteFavorites(true);
    }
  }, [canLoadMore, sourceLoading, lightboxSource, loadMoreFeed, loadSiteFavorites]);

  // Smart asymmetric preload queue: N ahead (3 / 5 / 10) + 1 behind, max 2 concurrent, yields 120ms to active post
  useEffect(() => {
    if (!post || currentIndex < 0) return;

    // Auto-fetch next page before reaching the end of preloaded buffer
    if (
      canLoadMore &&
      !sourceLoading &&
      readerPrefs.preloadAhead > 0 &&
      list.length - 1 - currentIndex <= Math.max(2, readerPrefs.preloadAhead)
    ) {
      triggerLoadMore();
    }

    if (readerPrefs.preloadAhead === 0) return;

    const urls: string[] = [];
    const seen = new Set<string>();
    const enqueuePost = (idx: number) => {
      const item = list[idx];
      if (!item || item.media_kind === "video") return;
      const orig = readerPrefs.defaultOriginal || isLongStrip(item.width, item.height);
      const raw = orig ? item.file_url : item.sample_url || item.file_url;
      if (!raw) return;
      const proxied = mediaProxyUrl(raw, !orig);
      if (!seen.has(proxied)) {
        seen.add(proxied);
        urls.push(proxied);
      }
    };

    for (let step = 1; step <= readerPrefs.preloadAhead; step++) {
      enqueuePost(currentIndex + step);
    }
    enqueuePost(currentIndex - 1);

    if (urls.length === 0) return;

    let cancelled = false;
    const activeImages: HTMLImageElement[] = [];
    let cursor = 0;
    const CONCURRENCY = 2;

    const pump = () => {
      if (cancelled || cursor >= urls.length) return;
      const nextUrl = urls[cursor++];
      const img = new Image();
      img.decoding = "async";
      activeImages.push(img);
      const done = () => {
        if (!cancelled) pump();
      };
      img.onload = done;
      img.onerror = done;
      img.src = nextUrl;
    };

    const startTimer = window.setTimeout(() => {
      if (cancelled) return;
      for (let i = 0; i < Math.min(CONCURRENCY, urls.length); i++) {
        pump();
      }
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      for (const img of activeImages) {
        img.onload = null;
        img.onerror = null;
        img.src = "";
      }
    };
  }, [
    post?.uid,
    currentIndex,
    list,
    readerPrefs.preloadAhead,
    readerPrefs.defaultOriginal,
    canLoadMore,
    sourceLoading,
    triggerLoadMore,
  ]);

  // Advance automatically after loading the next page at the end of list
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

  // Load comments lazily when switching to Comments tab
  useEffect(() => {
    if (!post || !showInfo || infoTab !== "comments") return;
    let cancelled = false;
    setCommentsLoading(true);
    void api
      .getPostComments(post.site, post.id)
      .then((items) => {
        if (!cancelled) setComments(items);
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
  }, [post, showInfo, infoTab]);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
    };
  }, []);

  const triggerLoadMoreAndAdvance = useCallback(() => {
    if (!canLoadMore || sourceLoading) return;
    pendingAdvanceIndexRef.current = list.length;
    triggerLoadMore();
  }, [canLoadMore, sourceLoading, list.length, triggerLoadMore]);

  const goToIndex = useCallback(
    (nextIndex: number, opts?: { hideChrome?: boolean; scrollWeb?: boolean }) => {
      const clamped = Math.max(0, Math.min(list.length - 1, nextIndex));
      const target = list[clamped];
      if (!target) return;
      pendingAdvanceIndexRef.current = null;
      openLightbox(target.uid, lightboxSource);
      if (opts?.scrollWeb && isWebMode) {
        webStreamRef.current?.scrollToIndex(clamped, "instant");
      }
      if (opts?.hideChrome && readerPrefs.autoHideChromeOnTurn) {
        setChromeVisible(false);
      }
    },
    [list, openLightbox, lightboxSource, isWebMode, readerPrefs.autoHideChromeOnTurn]
  );

  const goPrev = useCallback(() => {
    pendingAdvanceIndexRef.current = null;
    if (currentIndex > 0) {
      openLightbox(list[currentIndex - 1].uid, lightboxSource);
      if (isMobileLayout && readerPrefs.autoHideChromeOnTurn) setChromeVisible(false);
    }
  }, [
    currentIndex,
    list,
    openLightbox,
    lightboxSource,
    isMobileLayout,
    readerPrefs.autoHideChromeOnTurn,
  ]);

  const goNext = useCallback(() => {
    if (currentIndex >= 0 && currentIndex < list.length - 1) {
      pendingAdvanceIndexRef.current = null;
      openLightbox(list[currentIndex + 1].uid, lightboxSource);
      if (isMobileLayout && readerPrefs.autoHideChromeOnTurn) setChromeVisible(false);
    } else if (currentIndex === list.length - 1 && canLoadMore) {
      triggerLoadMoreAndAdvance();
    }
  }, [
    currentIndex,
    list,
    openLightbox,
    lightboxSource,
    canLoadMore,
    triggerLoadMoreAndAdvance,
    isMobileLayout,
    readerPrefs.autoHideChromeOnTurn,
  ]);

  const adjustWebWidthDesktop = useCallback(
    (deltaPct: number) => {
      const cur = useAppStore.getState().readerPrefs.webWidthPctDesktop;
      const next = Math.max(35, Math.min(100, Math.round((cur + deltaPct) / 5) * 5));
      if (next !== cur) updateReaderPrefs({ webWidthPctDesktop: next });
    },
    [updateReaderPrefs]
  );

  // Unified mobile back-button / iOS edge-back priority inside the Reader
  useEffect(() => {
    if (!isOpen) return;
    const onReaderBack = (e: Event) => {
      e.preventDefault();
      if (collectionPickerOpen) {
        setCollectionPickerOpen(false);
      } else if (showReaderSettings) {
        setShowReaderSettings(false);
      } else if (showInfo) {
        setShowInfo(false);
      } else {
        closeLightbox();
      }
    };
    window.addEventListener("bp:reader-back", onReaderBack);
    return () => window.removeEventListener("bp:reader-back", onReaderBack);
  }, [isOpen, collectionPickerOpen, showReaderSettings, showInfo, closeLightbox]);

  // Native hardware volume-key paging listener (Android Window.Callback + iOS AVAudioSession)
  useEffect(() => {
    if (!isOpen || !readerPrefs.volumeKeys) return;
    const onVolumeKey = (e: Event) => {
      const detail = (e as CustomEvent<{ direction?: "up" | "down" }>).detail;
      const dir = detail?.direction;
      if (dir !== "up" && dir !== "down") return;
      const forward = readerPrefs.volumeKeysReverse ? dir === "up" : dir === "down";
      if (isWebMode) {
        webStreamRef.current?.scrollByStep(forward ? 1 : -1);
        if (readerPrefs.autoHideChromeOnTurn) setChromeVisible(false);
      } else if (!isVideo) {
        if (forward) goNext();
        else goPrev();
      }
    };
    window.addEventListener("bp:volume-key", onVolumeKey);
    return () => window.removeEventListener("bp:volume-key", onVolumeKey);
  }, [
    isOpen,
    readerPrefs.volumeKeys,
    readerPrefs.volumeKeysReverse,
    readerPrefs.autoHideChromeOnTurn,
    isWebMode,
    isVideo,
    goNext,
    goPrev,
  ]);

  const effectiveNaturalW = naturalDims?.w ?? post?.width ?? 0;
  const effectiveNaturalH = naturalDims?.h ?? post?.height ?? 0;
  const postIsStrip = Boolean(
    post && !isVideo && isLongStrip(effectiveNaturalW || post.width, effectiveNaturalH || post.height)
  );
  // Smart Strip: when fit === "contain" and a tall comic strip appears, scroll vertically at crisp readable width.
  // Any explicit fit ("height", "width", "original") is strictly honored even for tall strips!
  const isSmartStrip = !isWebMode && !isVideo && postIsStrip && readerPrefs.fit === "contain";
  const pagedScrollsVertically =
    !isWebMode &&
    !isVideo &&
    (isSmartStrip || readerPrefs.fit === "width" || readerPrefs.fit === "original");

  const activeWebWidthPct = isMobileLayout
    ? readerPrefs.webWidthPctMobile
    : readerPrefs.webWidthPctDesktop;

  const smartStripWidthPx = useMemo(() => {
    if (!post) return 800;
    const naturalBased = computeReaderInitialWidth(effectiveNaturalW || post.width, stageWidth);
    const maxBySlider = Math.max(320, Math.round(stageWidth * (activeWebWidthPct / 100)));
    return Math.min(naturalBased, maxBySlider);
  }, [post, effectiveNaturalW, stageWidth, activeWebWidthPct]);

  // Desktop non-passive wheel zoom (in fit-screen/fit-height) & Ctrl+Wheel width in smart strip
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !post || isWebMode || isVideo) return;
    const onWheel = (e: WheelEvent) => {
      if (pagedScrollsVertically) {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          adjustWebWidthDesktop(e.deltaY < 0 ? 5 : -5);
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
  }, [post, isWebMode, isVideo, pagedScrollsVertically, adjustWebWidthDesktop]);

  // Keyboard shortcuts (Windows & external keyboards)
  useEffect(() => {
    if (!post) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const appState = useAppStore.getState();
      if (appState.cmdkOpen || appState.authModalOpen || appState.onboardingOpen) return;
      if (document.querySelector('[role="menu"]')) return;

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

      if (e.key === "Escape") {
        if (document.fullscreenElement) return;
        e.preventDefault();
        e.stopPropagation();
        if (collectionPickerOpen) setCollectionPickerOpen(false);
        else if (showReaderSettings) setShowReaderSettings(false);
        else if (showInfo) setShowInfo(false);
        else closeLightbox();
        return;
      }
      if (e.code === "KeyH") {
        e.preventDefault();
        setChromeVisible((v) => !v);
        setTopEdgePeek(false);
        return;
      }
      if (e.code === "KeyI") {
        e.preventDefault();
        setShowReaderSettings(false);
        setShowInfo((v) => !v);
        return;
      }
      if (e.code === "KeyR") {
        e.preventDefault();
        updateReaderPrefs({ mode: isWebMode ? "paged" : "web" });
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

      if (isWebMode) {
        if (e.key === "ArrowDown" || e.key === "PageDown" || (e.key === " " && !e.shiftKey)) {
          e.preventDefault();
          webStreamRef.current?.scrollByStep(1);
          return;
        }
        if (e.key === "ArrowUp" || e.key === "PageUp" || (e.key === " " && e.shiftKey)) {
          e.preventDefault();
          webStreamRef.current?.scrollByStep(-1);
          return;
        }
        return;
      }

      if (!isVideo) {
        const isRtl = readerPrefs.direction === "rtl";
        if (e.key === "ArrowLeft" || e.code === "KeyA") {
          e.preventDefault();
          if (isRtl) goNext();
          else goPrev();
          return;
        }
        if (e.key === "ArrowRight" || e.code === "KeyD") {
          e.preventDefault();
          if (isRtl) goPrev();
          else goNext();
          return;
        }
        if (pagedScrollsVertically && pagedScrollRef.current) {
          const scroller = pagedScrollRef.current;
          const pageStep = Math.max(240, Math.round(scroller.clientHeight * 0.8));
          if (e.key === "ArrowDown" || e.key === "PageDown" || (e.key === " " && !e.shiftKey)) {
            e.preventDefault();
            scroller.scrollBy({ top: e.key === "ArrowDown" ? 180 : pageStep, behavior: "smooth" });
          } else if (e.key === "ArrowUp" || e.key === "PageUp" || (e.key === " " && e.shiftKey)) {
            e.preventDefault();
            scroller.scrollBy({ top: e.key === "ArrowUp" ? -180 : -pageStep, behavior: "smooth" });
          }
        }
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [
    post,
    isWebMode,
    isVideo,
    pagedScrollsVertically,
    readerPrefs.direction,
    collectionPickerOpen,
    showInfo,
    showReaderSettings,
    closeLightbox,
    updateReaderPrefs,
    toggleSiteFavorite,
    enqueueDownloads,
    goPrev,
    goNext,
  ]);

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

  const handleStageTapAt = useCallback(
    (clientX: number) => {
      if (isWebMode || isVideo) {
        setChromeVisible((v) => !v);
        return;
      }
      if (!readerPrefs.tapZones || zoom > 1.02) {
        setChromeVisible((v) => !v);
        return;
      }
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) {
        setChromeVisible((v) => !v);
        return;
      }
      const rel = (clientX - rect.left) / rect.width;
      const isRtl = readerPrefs.direction === "rtl";
      if (rel < 0.3) {
        if (isRtl) goNext();
        else goPrev();
      } else if (rel > 0.7) {
        if (isRtl) goPrev();
        else goNext();
      } else {
        setChromeVisible((v) => !v);
      }
    },
    [isWebMode, isVideo, readerPrefs.tapZones, readerPrefs.direction, zoom, goNext, goPrev]
  );

  if (!post) return null;

  const imageRawUrl = useOriginal ? post.file_url : post.sample_url || post.file_url;
  const videoRawUrl = isVideo ? (pickVideoUrls(post)[0] ?? post.file_url ?? post.sample_url) : "";
  const mediaSrc = isVideo
    ? mediaProxyUrl(videoRawUrl, false)
    : mediaProxyUrl(imageRawUrl, !useOriginal);
  const safeSource = post.source ? parseSafeHttpsUrl(post.source) : null;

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

  const sliderMax = Math.max(0, list.length - 1);
  const sliderStyle = {
    "--attr-min": 0,
    "--attr-max": Math.max(1, sliderMax),
    "--control-value": Math.max(0, currentIndex),
  } as CSSProperties;

  const handleDialogClose = () => {
    if (collectionPickerOpen) setCollectionPickerOpen(false);
    else if (showReaderSettings) setShowReaderSettings(false);
    else if (showInfo) setShowInfo(false);
    else closeLightbox();
  };

  const isRtlPaged = !isWebMode && readerPrefs.direction === "rtl";
  const desktopDockedHeader = !isMobileLayout && chromeVisible;
  const headerVisible = isMobileLayout ? chromeVisible : chromeVisible || topEdgePeek;
  const showDesktopLeftArrow =
    !isMobileLayout && !isWebMode && (chromeVisible || sideEdgePeek === "left");
  const showDesktopRightArrow =
    !isMobileLayout && !isWebMode && (chromeVisible || sideEdgePeek === "right");
  // Mobile bottom bar hides when viewing a video in paged mode so VideoPlayer controls stay 100% accessible
  const showMobileBottomBar = isMobileLayout && chromeVisible && !showInfo && (isWebMode || !isVideo);

  return (
    <ModalDialog
      open={isOpen}
      onClose={handleDialogClose}
      labelledBy={titleId}
      className="bp-lightbox-dialog h-[100dvh] w-[100vw] max-w-none max-h-none"
    >
      <div
        className={`relative flex h-full w-full flex-col overflow-hidden ${readerBgClass(readerPrefs.bg)}`}
        onMouseMove={(e) => {
          if (isMobileLayout) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relY = e.clientY - rect.top;
          const fromBottom = rect.bottom - e.clientY;
          const relX = e.clientX - rect.left;
          const fromRight = rect.right - e.clientX;

          // Edge-peek top header on PC when chrome is hidden
          if (!chromeVisible) {
            if (relY <= 44) {
              if (!topEdgePeek) setTopEdgePeek(true);
            } else if (topEdgePeek && relY > 64) {
              setTopEdgePeek(false);
            }
            if (!isWebMode) {
              const nextSide: "left" | "right" | null =
                relX <= 72 ? "left" : fromRight <= 72 ? "right" : null;
              if (nextSide !== sideEdgePeek) setSideEdgePeek(nextSide);
            } else if (sideEdgePeek !== null) {
              setSideEdgePeek(null);
            }
          }

          // Original BooruPlane edge shortcut hint: bottom edge on images/web, top edge on video
          const stageTopOffset = desktopDockedHeader ? 44 : 0;
          const nearHintEdge = isVideo
            ? relY >= stageTopOffset && relY <= stageTopOffset + 48
            : fromBottom <= 52;
          if (nearHintEdge !== hintHovered) {
            setHintHovered(nearHintEdge);
          }
        }}
        onMouseLeave={() => {
          if (!isMobileLayout) {
            setTopEdgePeek(false);
            setSideEdgePeek(null);
            setHintHovered(false);
          }
        }}
      >
        {/* Top Header:
            - Desktop (visible): docked in clean flex flow (original BooruPlane look, ZERO overlap with Info sidebar!)
            - Desktop (hidden) & Mobile: smooth floating overlay */}
        <header
          onMouseEnter={() => {
            if (!isMobileLayout && !chromeVisible) setTopEdgePeek(true);
          }}
          style={
            isMobileLayout
              ? {
                  paddingTop: "var(--safe-top)",
                  paddingLeft: "max(0.5rem, var(--safe-left))",
                  paddingRight: "max(0.5rem, var(--safe-right))",
                }
              : undefined
          }
          className={`bp-reader-bar-top z-30 flex shrink-0 items-center justify-between gap-2 border-b border-line bg-panel/95 ${
            desktopDockedHeader
              ? "relative h-11 px-3"
              : "absolute inset-x-0 top-0 min-h-[48px] px-2.5 py-1.5"
          } ${headerVisible ? "" : "bp-reader-bar-hidden"}`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {isMobileLayout && (
              <button
                type="button"
                onClick={closeLightbox}
                aria-label={t.lightbox.backToFeed}
                title={t.lightbox.backToFeed}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-fg hover:bg-raised"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="flex min-w-0 items-center gap-2 overflow-hidden">
              <h2
                id={titleId}
                className="tnum truncate font-mono text-[13px] font-semibold text-fg"
              >
                #{post.id}
              </h2>
              {!isMobileLayout && (
                <span className="tnum hidden shrink-0 rounded-badge bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted sm:inline">
                  {effectiveNaturalW || post.width}×{effectiveNaturalH || post.height} ·{" "}
                  {post.file_ext.toUpperCase()}
                </span>
              )}
              <span className="tnum shrink-0 rounded-badge bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted">
                {currentIndex + 1}/{list.length}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {/* Quick Paged <-> Webtoon mode switch */}
            <button
              type="button"
              onClick={() => updateReaderPrefs({ mode: isWebMode ? "paged" : "web" })}
              title={`${t.lightbox.readingMode} (R)`}
              className={`flex shrink-0 items-center gap-1.5 rounded-ctl font-medium transition-colors ${
                isMobileLayout ? "h-9 px-2.5 text-[12px]" : "h-7 px-2 text-[11.5px]"
              } ${isWebMode ? "bg-accent text-accent-fg" : "bg-raised text-fg hover:bg-hover"}`}
            >
              {isWebMode ? (
                <ScrollText className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <BookOpen className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="whitespace-nowrap">
                {isWebMode ? t.lightbox.modeWeb : t.lightbox.modePaged}
              </span>
            </button>

            {/* Desktop inline original controls (no bottom bar needed on PC!) */}
            {!isMobileLayout && (
              <>
                {!isVideo && (
                  <button
                    type="button"
                    onClick={() => {
                      manualQualityOverrideRef.current = true;
                      setUseOriginal((v) => !v);
                      setImgLoading(!isWebMode);
                      setImgFailed(false);
                    }}
                    className={`h-7 rounded-ctl px-2 text-[11.5px] font-medium transition-colors ${
                      useOriginal
                        ? "bg-active text-fg"
                        : "bg-raised text-muted hover:bg-hover hover:text-fg"
                    }`}
                  >
                    {useOriginal ? t.lightbox.original : t.lightbox.sample}
                  </button>
                )}

                {isWebMode || isSmartStrip ? (
                  <div
                    className="hidden items-center gap-0.5 rounded-ctl bg-canvas px-1 py-0.5 md:flex"
                    title={t.lightbox.webWidthLabel}
                  >
                    <button
                      type="button"
                      onClick={() => adjustWebWidthDesktop(-5)}
                      disabled={readerPrefs.webWidthPctDesktop <= 35}
                      className="rounded-badge p-1 text-muted hover:bg-raised hover:text-fg disabled:opacity-35"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <span className="tnum w-10 text-center font-mono text-[11px] text-muted">
                      {readerPrefs.webWidthPctDesktop}%
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustWebWidthDesktop(5)}
                      disabled={readerPrefs.webWidthPctDesktop >= 100}
                      className="rounded-badge p-1 text-muted hover:bg-raised hover:text-fg disabled:opacity-35"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : !isVideo ? (
                  <div className="hidden items-center gap-0.5 rounded-ctl bg-canvas px-1 py-0.5 md:flex">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
                      className="rounded-badge p-1 text-muted hover:bg-raised hover:text-fg"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <span className="tnum w-10 text-center font-mono text-[11px] text-muted">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(5, +(z + 0.25).toFixed(2)))}
                      className="rounded-badge p-1 text-muted hover:bg-raised hover:text-fg"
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
                      className="rounded-badge p-1 text-muted hover:bg-raised hover:text-fg"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const vid = videoRef.current;
                      if (vid) vid.currentTime = Math.min(vid.duration || 999, vid.currentTime + 5);
                    }}
                    title="+5s"
                    className="flex h-7 items-center gap-1 rounded-ctl bg-raised px-2 text-[11.5px] text-muted hover:bg-hover hover:text-fg"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    <span>+5s</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setCollectionPickerOpen(true)}
                  aria-label={t.lightbox.collectionPickerTitle}
                  title={t.lightbox.collectionPickerTitle}
                  className={`flex h-7 items-center gap-1 rounded-ctl bg-raised px-2 text-[11.5px] transition-colors hover:bg-hover ${
                    postCollectionIds.length > 0 ? "text-ok" : "text-muted hover:text-fg"
                  }`}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </button>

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
                  <span className="hidden lg:inline">{t.lightbox.download}</span>
                </button>
              </>
            )}

            {/* Reader Settings (gear) */}
            <button
              type="button"
              onClick={() => {
                setShowInfo(false);
                setShowReaderSettings((v) => !v);
              }}
              aria-label={t.lightbox.readerSettings}
              title={t.lightbox.readerSettings}
              className={`flex shrink-0 items-center justify-center rounded-ctl transition-colors ${
                isMobileLayout ? "h-9 w-9" : "h-7 w-7"
              } ${
                showReaderSettings
                  ? "bg-active text-fg"
                  : "bg-raised text-muted hover:bg-hover hover:text-fg"
              }`}
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>

            {!isMobileLayout && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setShowReaderSettings(false);
                    setShowInfo((v) => !v);
                  }}
                  aria-label={t.lightbox.infoPanel}
                  title={t.lightbox.infoPanel}
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-ctl transition-colors ${
                    showInfo
                      ? "bg-active text-fg"
                      : "text-muted hover:bg-raised hover:text-fg"
                  }`}
                >
                  <Info className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChromeVisible((v) => !v);
                    setTopEdgePeek(false);
                  }}
                  aria-label={chromeVisible ? t.lightbox.hideUi : t.lightbox.showUi}
                  title={chromeVisible ? t.lightbox.hideUi : t.lightbox.showUi}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-ctl text-muted hover:bg-raised hover:text-fg"
                >
                  <EyeOff className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={closeLightbox}
                  aria-label={t.topbar.close}
                  title={t.topbar.close}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-ctl text-muted hover:bg-danger/20 hover:text-danger"
                >
                  <X className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        </header>

        {/* Main Viewer Body */}
        <div className="relative flex min-h-0 flex-1">
          <div
            ref={stageRef}
            className="bp-gpu-isolated relative flex min-w-0 flex-1 items-center justify-center overflow-hidden"
            style={{
              touchAction: isWebMode || pagedScrollsVertically ? "pan-y pinch-zoom" : "none",
            }}
            onTouchStart={(e) => {
              if (isWebMode || isVideo) return;
              if ((e.target as HTMLElement).closest("button, input, a")) return;
              if (e.touches.length === 2) {
                if (singleTapTimerRef.current !== null) {
                  window.clearTimeout(singleTapTimerRef.current);
                  singleTapTimerRef.current = null;
                }
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                touchStateRef.current = {
                  mode: "pinch",
                  startX: (e.touches[0].clientX + e.touches[1].clientX) / 2,
                  startY: (e.touches[0].clientY + e.touches[1].clientY) / 2,
                  lastX: (e.touches[0].clientX + e.touches[1].clientX) / 2,
                  lastY: (e.touches[0].clientY + e.touches[1].clientY) / 2,
                  panX: pan.x,
                  panY: pan.y,
                  pinchDist: Math.max(1, Math.hypot(dx, dy)),
                  pinchZoom: zoom,
                  moved: true,
                };
              } else if (e.touches.length === 1) {
                const t0 = e.touches[0];
                const now = Date.now();
                if (now - lastTapAtRef.current < 260) {
                  if (singleTapTimerRef.current !== null) {
                    window.clearTimeout(singleTapTimerRef.current);
                    singleTapTimerRef.current = null;
                  }
                  lastTapAtRef.current = 0;
                  if (zoom > 1.05) {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  } else {
                    setZoom(2.2);
                  }
                  touchStateRef.current.mode = "none";
                  return;
                }
                lastTapAtRef.current = now;
                const isLeftEdge = t0.clientX <= 22 && zoom <= 1.02 && currentIndex === 0;
                touchStateRef.current = {
                  mode: zoom > 1.02 ? "pan" : isLeftEdge ? "edge_back" : "tap_or_swipe",
                  startX: t0.clientX,
                  startY: t0.clientY,
                  lastX: t0.clientX,
                  lastY: t0.clientY,
                  panX: pan.x,
                  panY: pan.y,
                  pinchDist: 0,
                  pinchZoom: zoom,
                  moved: false,
                };
              }
            }}
            onTouchMove={(e) => {
              if (isWebMode || isVideo) return;
              const st = touchStateRef.current;
              if (st.mode === "pinch" && e.touches.length === 2) {
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                const dist = Math.max(1, Math.hypot(dx, dy));
                const nextZoom = Math.max(
                  1,
                  Math.min(5, +(st.pinchZoom * (dist / st.pinchDist)).toFixed(2))
                );
                setZoom(nextZoom);
                if (nextZoom <= 1.02) setPan({ x: 0, y: 0 });
              } else if (st.mode === "pan" && e.touches.length === 1) {
                const t0 = e.touches[0];
                st.moved = true;
                setPan({
                  x: st.panX + (t0.clientX - st.startX),
                  y: st.panY + (t0.clientY - st.startY),
                });
              } else if (
                (st.mode === "tap_or_swipe" || st.mode === "swipe_h" || st.mode === "edge_back") &&
                e.touches.length === 1
              ) {
                const t0 = e.touches[0];
                const dx = t0.clientX - st.startX;
                const dy = t0.clientY - st.startY;
                st.lastX = t0.clientX;
                st.lastY = t0.clientY;
                if (Math.hypot(dx, dy) > 10) {
                  st.moved = true;
                }
                if (st.mode === "tap_or_swipe" && Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.25) {
                  st.mode = "swipe_h";
                }
                if (st.mode === "swipe_h") {
                  setSwipeDragX(Math.max(-140, Math.min(140, dx * 0.55)));
                }
              }
            }}
            onTouchEnd={(e) => {
              if (isWebMode || isVideo) return;
              const st = touchStateRef.current;
              setSwipeDragX(0);
              if (e.changedTouches.length === 1) {
                const t0 = e.changedTouches[0];
                const dx = t0.clientX - st.startX;
                const dy = t0.clientY - st.startY;
                if (st.mode === "edge_back" && dx > 72 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                  closeLightbox();
                } else if (
                  (st.mode === "swipe_h" || st.mode === "tap_or_swipe") &&
                  Math.abs(dx) > 54 &&
                  Math.abs(dx) > Math.abs(dy) * 1.25
                ) {
                  if (dx > 0) {
                    if (isRtlPaged) goNext();
                    else goPrev();
                  } else {
                    if (isRtlPaged) goPrev();
                    else goNext();
                  }
                } else if (
                  !st.moved &&
                  (st.mode === "tap_or_swipe" || st.mode === "edge_back" || st.mode === "pan")
                ) {
                  const tapX = t0.clientX;
                  if (singleTapTimerRef.current !== null) {
                    window.clearTimeout(singleTapTimerRef.current);
                  }
                  singleTapTimerRef.current = window.setTimeout(() => {
                    singleTapTimerRef.current = null;
                    handleStageTapAt(tapX);
                  }, 190);
                }
              }
              touchStateRef.current.mode = "none";
            }}
            onMouseDown={(e) => {
              if (isWebMode || isVideo || zoom <= 1 || e.button !== 0) return;
              setDragging(true);
              dragOrigin.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
            }}
            onMouseMove={(e) => {
              if (!dragging) return;
              setPan({
                x: dragOrigin.current.panX + (e.clientX - dragOrigin.current.x),
                y: dragOrigin.current.panY + (e.clientY - dragOrigin.current.y),
              });
            }}
            onMouseUp={() => setDragging(false)}
            onMouseLeave={() => setDragging(false)}
            onClick={(e) => {
              if (isMobileLayout || isWebMode || isVideo) return;
              if ((e.target as HTMLElement).closest("button, input, a, video")) return;
              if (zoom > 1.02) return;
              handleStageTapAt(e.clientX);
            }}
          >
            {/* Desktop navigation arrows: shown when chrome visible OR peeking on side-edge hover */}
            {showDesktopLeftArrow &&
              (isRtlPaged ? currentIndex < list.length - 1 : currentIndex > 0) && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isRtlPaged) goNext();
                    else goPrev();
                  }}
                  aria-label={t.onboarding.back}
                  className="absolute left-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-panel/90 text-fg ring-1 ring-line-strong transition-colors hover:bg-hover"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              )}
            {showDesktopRightArrow &&
              ((isRtlPaged ? currentIndex > 0 : currentIndex < list.length - 1) ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isRtlPaged) goPrev();
                    else goNext();
                  }}
                  aria-label={t.onboarding.next}
                  className="absolute right-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-panel/90 text-fg ring-1 ring-line-strong transition-colors hover:bg-hover"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              ) : !isRtlPaged && canLoadMore ? (
                <button
                  type="button"
                  disabled={sourceLoading}
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerLoadMoreAndAdvance();
                  }}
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
              ) : null)}

            {/* Content Area: Continuous Web Stream OR Paged Viewer */}
            {isWebMode ? (
              <ReaderWebStream
                key={`web-${lightboxSource}-${webMountKeyRef.current}`}
                ref={webStreamRef}
                list={list}
                initialIndex={webInitialIndexRef.current}
                activeIndex={currentIndex}
                useOriginal={useOriginal}
                prefs={readerPrefs}
                canLoadMore={canLoadMore}
                sourceLoading={sourceLoading}
                onLoadMore={triggerLoadMore}
                onActiveIndexChange={(idx) => {
                  const nextPost = list[idx];
                  if (nextPost && nextPost.uid !== lightboxPostUid) {
                    openLightbox(nextPost.uid, lightboxSource);
                  }
                }}
                onToggleChrome={() => setChromeVisible((v) => !v)}
                onAutoHideChrome={() => {
                  if (isMobileLayout) setChromeVisible(false);
                }}
                onAdjustWidthPct={adjustWebWidthDesktop}
                defaultMuted={settings.video_muted_default}
                autoSkipSecs={settings.video_auto_skip_secs}
                language={settings.language}
                isMobileLayout={isMobileLayout}
                onDownload={(p) => void enqueueDownloads([p])}
              />
            ) : isVideo ? (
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
            ) : imgFailed ? (
              <div
                onClick={(e) => e.stopPropagation()}
                className="flex max-w-sm flex-col items-center gap-3 rounded-card border border-line-strong bg-panel p-6 text-center"
              >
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
                        manualQualityOverrideRef.current = true;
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
            ) : pagedScrollsVertically ? (
              /* Vertical scroll container for smart tall strips, fit=width, and fit=original:
                 MANDATORY items-start so images NEVER stretch vertically or squash aspect ratio! */
              <div
                ref={pagedScrollRef}
                style={{ overflowAnchor: "none" }}
                className="flex h-full w-full items-start justify-center overflow-y-auto overflow-x-auto"
              >
                <img
                  key={`${post.uid}-${useOriginal ? "orig" : "samp"}-${retryNonce}`}
                  src={mediaSrc}
                  alt={`#${post.id}`}
                  decoding="async"
                  draggable={false}
                  style={{
                    width: isSmartStrip
                      ? `${smartStripWidthPx}px`
                      : readerPrefs.fit === "width"
                        ? "100%"
                        : undefined,
                    maxWidth: readerPrefs.fit === "original" ? "none" : "100%",
                    height: "auto",
                    transform:
                      swipeDragX !== 0
                        ? `translate3d(${swipeDragX}px, 0, 0)`
                        : zoom !== 1
                          ? `scale(${zoom})`
                          : undefined,
                    transformOrigin: "top center",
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
                  className="block shrink-0 self-start select-none"
                />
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
                      !manualQualityOverrideRef.current &&
                      readerPrefs.fit === "contain" &&
                      isLongStrip(img.naturalWidth, img.naturalHeight) &&
                      !useOriginal &&
                      post.file_url &&
                      post.file_url !== post.sample_url
                    ) {
                      setUseOriginal(true);
                      setImgLoading(true);
                    }
                  }
                }}
                onError={() => {
                  setImgLoading(false);
                  setImgFailed(true);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (zoom > 1) {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  } else {
                    setZoom(2.2);
                  }
                }}
                style={{
                  transform: `translate3d(${pan.x + swipeDragX}px, ${pan.y}px, 0) scale(${zoom})`,
                  cursor: zoom > 1 ? (dragging ? "grabbing" : "grab") : "default",
                }}
                className={`${
                  readerPrefs.fit === "height"
                    ? "h-full max-h-full w-auto max-w-none select-none object-contain"
                    : "max-h-full max-w-full select-none object-contain"
                } transition-transform duration-75`}
              />
            )}

            {/* Loading spinner for high-res images */}
            {!isWebMode && !isVideo && imgLoading && !imgFailed && (
              <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-card border border-line-strong bg-panel/95 px-3.5 py-2 text-[12px] text-fg">
                <Loader2 className="h-4 w-4 animate-spin text-muted" />
                <span>{useOriginal ? t.lightbox.loadingOriginal : t.lightbox.loadingMedia}</span>
              </div>
            )}

            {/* Restored original BooruPlane desktop edge-hover shortcut hint */}
            {!isMobileLayout && (
              <div
                className={`pointer-events-none absolute ${
                  isVideo ? "top-2" : "bottom-2"
                } left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-pill border border-line bg-panel/95 px-3 py-1 text-[11px] text-muted transition-opacity duration-200 ${
                  hintAutoVisible || hintHovered ? "opacity-100" : "opacity-0"
                }`}
              >
                {isVideo
                  ? t.lightbox.skipHint
                  : isWebMode || isSmartStrip
                    ? `${t.lightbox.readerHint} · H UI`
                    : `${t.lightbox.imgHint} · H UI`}
              </div>
            )}
          </div>

          {/* Collapsible Metadata & Tags Panel:
              - Desktop: clean side column with ZERO empty top padding and ZERO header overlap
              - Mobile: bottom sheet */}
          {showInfo && (
            <aside
              style={
                isMobileLayout
                  ? { paddingBottom: "max(0.5rem, var(--safe-bottom))" }
                  : undefined
              }
              className={
                isMobileLayout
                  ? "bp-gpu-isolated absolute inset-x-0 bottom-0 z-30 flex max-h-[72dvh] flex-col rounded-t-modal border-t border-line-strong bg-panel shadow-pop"
                  : "bp-gpu-isolated flex w-[320px] shrink-0 flex-col border-l border-line bg-panel"
              }
            >
              {isMobileLayout && (
                <div className="flex justify-center pt-2">
                  <span className="h-1 w-10 rounded-full bg-line-strong" />
                </div>
              )}
              <div className="flex items-center gap-1 border-b border-line p-2">
                <button
                  type="button"
                  onClick={() => setInfoTab("details")}
                  className={`flex-1 rounded-ctl py-1.5 text-[12px] font-medium transition-colors ${
                    infoTab === "details" ? "bg-active text-fg" : "text-muted hover:text-fg"
                  }`}
                >
                  {t.lightbox.details}
                </button>
                <button
                  type="button"
                  onClick={() => setInfoTab("comments")}
                  className={`flex flex-1 items-center justify-center gap-1 rounded-ctl py-1.5 text-[12px] font-medium transition-colors ${
                    infoTab === "comments" ? "bg-active text-fg" : "text-muted hover:text-fg"
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>{t.lightbox.comments}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowInfo(false)}
                  aria-label={t.topbar.close}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl text-muted hover:bg-raised hover:text-fg"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {infoTab === "details" ? (
                  <div className="space-y-4">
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

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-faint">
                          {t.lightbox.localCollection}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCollectionPickerOpen(true)}
                          className="flex items-center gap-1 rounded-pill bg-raised px-2 py-0.5 text-[11px] font-medium text-fg hover:bg-hover"
                        >
                          <Plus className="h-3 w-3" />
                          <span>{t.collections.create}</span>
                        </button>
                      </div>
                      {collections.length > 0 && (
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
                      )}
                    </div>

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
                                <div className="flex shrink-0 items-center gap-0.5 opacity-100 sm:opacity-0 sm:transition-opacity sm:group-hover/tag:opacity-100">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      closeLightbox();
                                      void appendTagToSearch(tagName, false);
                                    }}
                                    title={t.lightbox.addTag}
                                    className="rounded-xs p-1 text-muted hover:bg-hover hover:text-ok"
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
                                    className="rounded-xs p-1 text-muted hover:bg-hover hover:text-warn"
                                  >
                                    <Minus className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void addTagToBlacklist(tagName)}
                                    title={t.lightbox.blacklistTag}
                                    className="rounded-xs p-1 text-muted hover:bg-hover hover:text-danger"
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

        {/* Mobile-only Bottom MangaLib Scrubber & Action Bar (never blocks VideoPlayer!) */}
        {isMobileLayout && (
          <footer
            style={{
              paddingBottom: "max(0.5rem, var(--safe-bottom))",
              paddingLeft: "max(0.75rem, var(--safe-left))",
              paddingRight: "max(0.75rem, var(--safe-right))",
            }}
            className={`bp-reader-bar-bottom absolute inset-x-0 bottom-0 z-20 flex flex-col gap-1.5 border-t border-line bg-panel/95 px-3 py-2 ${
              showMobileBottomBar ? "" : "bp-reader-bar-hidden"
            }`}
          >
            {list.length > 1 && (
              <div className="flex items-center gap-2.5">
                <span className="tnum min-w-[2.2rem] text-right font-mono text-[11.5px] text-fg">
                  {currentIndex + 1}
                </span>
                <input
                  type="range"
                  min={0}
                  max={sliderMax}
                  step={1}
                  value={Math.max(0, currentIndex)}
                  dir={isRtlPaged ? "rtl" : "ltr"}
                  aria-label={t.lightbox.pageSliderLabel}
                  aria-valuetext={`${currentIndex + 1} / ${list.length}`}
                  style={sliderStyle}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    if (Number.isFinite(idx)) {
                      goToIndex(idx, { scrollWeb: true });
                    }
                  }}
                  className="bp-reader-slider flex-1"
                />
                <span className="tnum min-w-[2.2rem] font-mono text-[11.5px] text-muted">
                  {list.length}
                </span>
                {canLoadMore && (
                  <button
                    type="button"
                    disabled={sourceLoading}
                    onClick={triggerLoadMore}
                    title={t.lightbox.loadMoreNext}
                    className="flex h-7 shrink-0 items-center gap-1 rounded-pill bg-raised px-2 font-mono text-[11px] font-medium text-fg hover:bg-hover disabled:opacity-50"
                  >
                    {sourceLoading ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Plus className="h-3 w-3" />
                    )}
                  </button>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {lightboxSource === "site_favorites" ? (
                  <button
                    type="button"
                    onClick={() => {
                      void removeSiteFavorite(post);
                      closeLightbox();
                    }}
                    aria-label={t.lightbox.removeSiteFavorite}
                    title={t.lightbox.removeSiteFavorite}
                    className="flex h-9 w-9 items-center justify-center rounded-ctl bg-raised text-danger hover:bg-danger/15"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void toggleSiteFavorite(post)}
                    aria-label={
                      siteFavoriteIds[post.uid]
                        ? t.lightbox.removeSiteFavorite
                        : t.lightbox.siteFavorite
                    }
                    title={
                      siteFavoriteIds[post.uid]
                        ? t.lightbox.removeSiteFavorite
                        : t.lightbox.siteFavorite
                    }
                    className={`flex h-9 w-9 items-center justify-center rounded-ctl bg-raised hover:bg-hover ${
                      siteFavoriteIds[post.uid]
                        ? "text-danger"
                        : "text-muted hover:text-danger"
                    }`}
                  >
                    <Heart
                      className={`h-4 w-4 ${siteFavoriteIds[post.uid] ? "fill-current" : ""}`}
                    />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setCollectionPickerOpen(true)}
                  aria-label={t.lightbox.collectionPickerTitle}
                  title={t.lightbox.collectionPickerTitle}
                  className={`flex h-9 w-9 items-center justify-center rounded-ctl bg-raised hover:bg-hover ${
                    postCollectionIds.length > 0 ? "text-ok" : "text-muted hover:text-fg"
                  }`}
                >
                  <FolderPlus className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => void enqueueDownloads([post])}
                  aria-label={t.lightbox.download}
                  title={t.lightbox.download}
                  className="flex h-9 w-9 items-center justify-center rounded-ctl bg-raised text-fg hover:bg-hover"
                >
                  <Download className="h-4 w-4" />
                </button>

                {!isVideo && (
                  <button
                    type="button"
                    onClick={() => {
                      manualQualityOverrideRef.current = true;
                      setUseOriginal((v) => !v);
                      setImgLoading(!isWebMode);
                      setImgFailed(false);
                    }}
                    className={`flex h-9 items-center rounded-ctl px-2.5 text-[12px] font-medium transition-colors ${
                      useOriginal
                        ? "bg-active text-fg"
                        : "bg-raised text-muted hover:bg-hover hover:text-fg"
                    }`}
                  >
                    {useOriginal ? t.lightbox.original : t.lightbox.sample}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowReaderSettings(false);
                  setShowInfo((v) => !v);
                }}
                aria-label={t.lightbox.infoPanel}
                title={t.lightbox.infoPanel}
                className={`flex h-9 w-9 items-center justify-center rounded-ctl transition-colors ${
                  showInfo
                    ? "bg-active text-fg"
                    : "bg-raised text-muted hover:bg-hover hover:text-fg"
                }`}
              >
                <Info className="h-4 w-4" />
              </button>
            </div>
          </footer>
        )}

        {/* Reader Settings Bottom Sheet / Popover */}
        <ReaderSettingsSheet
          open={showReaderSettings}
          onClose={() => setShowReaderSettings(false)}
          prefs={readerPrefs}
          onUpdate={updateReaderPrefs}
          language={settings.language}
          isMobileLayout={isMobileLayout}
        />

        {/* Quick Collection Picker (add/remove/create directly inside Reader) */}
        <CollectionPickerModal
          posts={collectionPickerOpen ? [post] : null}
          onClose={() => {
            setCollectionPickerOpen(false);
            if (post) {
              void api
                .getPostCollections(post.site, post.id)
                .then(setPostCollectionIds)
                .catch(() => {});
            }
          }}
        />
      </div>
    </ModalDialog>
  );
}
