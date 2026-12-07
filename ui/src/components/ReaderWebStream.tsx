import { ArrowUp, Film, ImageOff, Loader2, Pause, Play } from "lucide-react";
import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { getDict } from "../i18n";
import { isLongStrip, pickVideoUrls } from "../lib/media";
import { mediaProxyUrl } from "../lib/url";
import type { LanguageCode, Post, ReaderPrefs } from "../types";
import { VideoPlayer } from "./VideoPlayer";

const AUTO_SCROLL_PX_PER_SEC: Record<0 | 1 | 2 | 3, number> = {
  0: 0,
  1: 100,
  2: 200,
  3: 360,
};

export interface ReaderWebStreamHandle {
  scrollToIndex: (index: number, behavior?: ScrollBehavior) => void;
  scrollByStep: (direction: 1 | -1) => void;
}

const WebStreamVideoItem = memo(function WebStreamVideoItem({
  post,
  defaultMuted,
  autoSkipSecs,
  language,
  onPrev,
  onNext,
  onDownload,
}: {
  post: Post;
  defaultMuted: boolean;
  autoSkipSecs: number;
  language: LanguageCode;
  onPrev: () => void;
  onNext: () => void;
  onDownload: (post: Post) => void;
}) {
  const t = getDict(language);
  const hostRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  const videoRawUrl = useMemo(
    () => pickVideoUrls(post)[0] ?? post.file_url ?? post.sample_url,
    [post]
  );
  const videoSrc = playing ? mediaProxyUrl(videoRawUrl, false) : "";
  const posterSrc = mediaProxyUrl(post.preview_url, true);
  const aspectW = Math.max(1, post.width || 16);
  const aspectH = Math.max(1, post.height || 9);

  // Auto-pause & release video stream as soon as the card leaves the viewport
  useEffect(() => {
    if (!playing) return;
    const el = hostRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) {
            videoRef.current?.pause();
            setPlaying(false);
          }
        }
      },
      { threshold: 0.05 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [playing]);

  return (
    <div
      ref={hostRef}
      onClick={(e) => e.stopPropagation()}
      style={{ aspectRatio: `${aspectW} / ${aspectH}` }}
      className="relative flex w-full max-h-[82dvh] items-center justify-center overflow-hidden bg-black"
    >
      {playing ? (
        <VideoPlayer
          key={post.uid}
          src={videoSrc}
          rawVideoUrl={videoRawUrl}
          poster={posterSrc}
          defaultMuted={defaultMuted}
          autoSkipSecs={autoSkipSecs}
          videoRef={videoRef}
          language={language}
          onPrevPost={onPrev}
          onNextPost={onNext}
          onDownload={() => onDownload(post)}
        />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          aria-label={t.lightbox.tapToPlayVideo}
          className="group relative flex h-full w-full items-center justify-center overflow-hidden bg-black text-white"
        >
          <img
            src={posterSrc}
            alt={`#${post.id}`}
            width={aspectW}
            height={aspectH}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-contain opacity-85 transition-opacity group-hover:opacity-100"
          />
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/25">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/75 text-white ring-1 ring-white/25 transition-transform group-hover:scale-105">
              <Play className="ml-0.5 h-6 w-6 fill-current" />
            </span>
            <span className="flex items-center gap-1.5 rounded-pill bg-black/75 px-2.5 py-1 font-mono text-[11px] font-medium text-white/90">
              <Film className="h-3 w-3" />
              {post.file_ext.toUpperCase()} · {t.lightbox.tapToPlayVideo}
            </span>
          </div>
        </button>
      )}
    </div>
  );
});

const WebStreamImageItem = memo(function WebStreamImageItem({
  post,
  useOriginal,
  nearViewport,
  language,
}: {
  post: Post;
  useOriginal: boolean;
  nearViewport: boolean;
  language: LanguageCode;
}) {
  const t = getDict(language);
  const [failed, setFailed] = useState(false);
  const [fallbackSample, setFallbackSample] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  const effectiveOrig = (useOriginal || isLongStrip(post.width, post.height)) && !fallbackSample;
  const rawUrl = effectiveOrig ? post.file_url : post.sample_url || post.file_url;
  const src = nearViewport ? mediaProxyUrl(rawUrl, !effectiveOrig) : "";
  const aspectW = Math.max(1, post.width || 1000);
  const aspectH = Math.max(1, post.height || 1400);

  useEffect(() => {
    setFailed(false);
    setFallbackSample(false);
  }, [post.uid, useOriginal]);

  return (
    <div
      style={{ aspectRatio: `${aspectW} / ${aspectH}` }}
      className="relative flex w-full items-center justify-center overflow-hidden bg-black/20"
    >
      {failed ? (
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex flex-col items-center gap-2.5 rounded-card border border-line-strong bg-panel/95 p-5 text-center"
        >
          <ImageOff className="h-5 w-5 text-danger" />
          <span className="text-[12px] text-fg">
            #{post.id} · {t.lightbox.mediaLoadFailed}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setRetryNonce((n) => n + 1);
              }}
              className="rounded-ctl bg-accent px-3 py-1.5 text-[11.5px] font-semibold text-accent-fg"
            >
              {t.lightbox.retryLoad}
            </button>
            {effectiveOrig && post.sample_url && post.sample_url !== post.file_url && (
              <button
                type="button"
                onClick={() => {
                  setFallbackSample(true);
                  setFailed(false);
                }}
                className="rounded-ctl bg-raised px-3 py-1.5 text-[11.5px] font-medium text-fg"
              >
                {t.lightbox.trySample}
              </button>
            )}
          </div>
        </div>
      ) : nearViewport ? (
        <img
          key={`${post.uid}-${effectiveOrig ? "orig" : "samp"}-${retryNonce}`}
          src={src}
          alt={`#${post.id}`}
          width={aspectW}
          height={aspectH}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
          className="block h-full w-full select-none object-contain"
        />
      ) : (
        <div className="h-full w-full" aria-hidden="true" />
      )}
    </div>
  );
});

export const ReaderWebStream = forwardRef<
  ReaderWebStreamHandle,
  {
    list: Post[];
    initialIndex: number;
    activeIndex: number;
    useOriginal: boolean;
    prefs: ReaderPrefs;
    canLoadMore: boolean;
    sourceLoading: boolean;
    onLoadMore: () => void;
    onActiveIndexChange: (index: number) => void;
    onToggleChrome: () => void;
    onAutoHideChrome: () => void;
    onAdjustWidthPct?: (deltaPct: number) => void;
    defaultMuted: boolean;
    autoSkipSecs: number;
    language: LanguageCode;
    isMobileLayout: boolean;
    onDownload: (post: Post) => void;
  }
>(function ReaderWebStream(
  {
    list,
    initialIndex,
    activeIndex,
    useOriginal,
    prefs,
    canLoadMore,
    sourceLoading,
    onLoadMore,
    onActiveIndexChange,
    onToggleChrome,
    onAutoHideChrome,
    onAdjustWidthPct,
    defaultMuted,
    autoSkipSecs,
    language,
    isMobileLayout,
    onDownload,
  },
  ref
) {
  const t = getDict(language);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const lastScrollTopRef = useRef(0);
  const scrollRafRef = useRef<number | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const [autoScrollSpeed, setAutoScrollSpeed] = useState<0 | 1 | 2 | 3>(0);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [widthHudVisible, setWidthHudVisible] = useState(false);
  const widthHudTimerRef = useRef<number | null>(null);

  const widthPct = isMobileLayout ? prefs.webWidthPctMobile : prefs.webWidthPctDesktop;

  // Desktop Ctrl+Wheel adjusts Webtoon width percentage smoothly
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || isMobileLayout || !onAdjustWidthPct) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        onAdjustWidthPct(e.deltaY < 0 ? 5 : -5);
        setWidthHudVisible(true);
        if (widthHudTimerRef.current !== null) window.clearTimeout(widthHudTimerRef.current);
        widthHudTimerRef.current = window.setTimeout(() => setWidthHudVisible(false), 1100);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (widthHudTimerRef.current !== null) window.clearTimeout(widthHudTimerRef.current);
    };
  }, [isMobileLayout, onAdjustWidthPct]);

  // Jump immediately to the opened post on mount
  const didInitialScrollRef = useRef(false);
  useEffect(() => {
    if (didInitialScrollRef.current) return;
    didInitialScrollRef.current = true;
    const targetEl = itemRefs.current[initialIndex];
    const scroller = scrollerRef.current;
    if (targetEl && scroller) {
      scroller.scrollTop = targetEl.offsetTop;
      lastScrollTopRef.current = targetEl.offsetTop;
    }
  }, [initialIndex]);

  useImperativeHandle(
    ref,
    () => ({
      scrollToIndex: (index: number, behavior: ScrollBehavior = "instant") => {
        const clamped = Math.max(0, Math.min(list.length - 1, index));
        const targetEl = itemRefs.current[clamped];
        const scroller = scrollerRef.current;
        if (targetEl && scroller) {
          scroller.scrollTo({ top: targetEl.offsetTop, behavior });
          lastScrollTopRef.current = targetEl.offsetTop;
        }
      },
      scrollByStep: (direction: 1 | -1) => {
        const scroller = scrollerRef.current;
        if (!scroller) return;
        const step = Math.max(240, Math.round(scroller.clientHeight * 0.8));
        scroller.scrollBy({ top: direction * step, behavior: "smooth" });
      },
    }),
    [list.length]
  );

  // Hands-free smooth rAF auto-scroll
  useEffect(() => {
    if (autoScrollSpeed === 0) return;
    const speed = AUTO_SCROLL_PX_PER_SEC[autoScrollSpeed];
    let rafId = 0;
    let lastTs = performance.now();

    const step = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;
      const scroller = scrollerRef.current;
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
  }, [autoScrollSpeed]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  const handleScroll = () => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const scroller = scrollerRef.current;
      if (!scroller) return;
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const y = Math.max(0, Math.min(scroller.scrollTop, maxScroll));
      const delta = y - lastScrollTopRef.current;
      if (prefs.autoHideChromeOnTurn && delta > 28) {
        onAutoHideChrome();
      }
      lastScrollTopRef.current = y;

      const nextShowTop = y > 500;
      setShowScrollTop((prev) => (prev === nextShowTop ? prev : nextShowTop));

      // Locate post intersecting the upper-middle reading line
      const probeY = y + scroller.clientHeight * 0.35;
      let lo = 0;
      let hi = list.length - 1;
      let found = activeIndex;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const el = itemRefs.current[mid];
        if (!el) break;
        const top = el.offsetTop;
        const bottom = top + el.offsetHeight;
        if (probeY < top) {
          hi = mid - 1;
        } else if (probeY > bottom) {
          lo = mid + 1;
        } else {
          found = mid;
          break;
        }
      }
      if (found !== activeIndex && found >= 0 && found < list.length) {
        onActiveIndexChange(found);
      }

      if (
        canLoadMore &&
        !sourceLoading &&
        (maxScroll - y < 1600 || list.length - 1 - found <= Math.max(3, prefs.preloadAhead))
      ) {
        onLoadMore();
      }
    });
  };

  // Asymmetric decode window: generous ahead per preloadAhead, light behind to conserve RAM
  const behindRadius = isMobileLayout ? 3 : 4;
  const aheadRadius = Math.max(isMobileLayout ? 5 : 8, prefs.preloadAhead + 2);

  return (
    <div
      ref={scrollerRef}
      onScroll={handleScroll}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button, input, a, video")) return;
        pointerDownRef.current = { x: e.clientX, y: e.clientY, time: Date.now() };
      }}
      onPointerUp={(e) => {
        const start = pointerDownRef.current;
        pointerDownRef.current = null;
        if (!start) return;
        if ((e.target as HTMLElement).closest("button, input, a, video")) return;
        const dx = Math.abs(e.clientX - start.x);
        const dy = Math.abs(e.clientY - start.y);
        if (dx < 10 && dy < 10 && Date.now() - start.time < 320) {
          onToggleChrome();
        }
      }}
      style={{ overflowAnchor: "none", touchAction: "pan-y pinch-zoom" }}
      className="relative h-full w-full overflow-y-auto overflow-x-hidden"
    >
      <div
        style={{ width: `${widthPct}%` }}
        className={`mx-auto flex flex-col ${
          prefs.webGap === "compact" ? "gap-3 py-3" : "gap-0"
        }`}
      >
        {list.map((item, idx) => {
          const near = idx >= activeIndex - behindRadius && idx <= activeIndex + aheadRadius;
          return (
            <div
              key={item.uid}
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              data-web-index={idx}
              className="w-full"
            >
              {item.media_kind === "video" ? (
                <WebStreamVideoItem
                  post={item}
                  defaultMuted={defaultMuted}
                  autoSkipSecs={autoSkipSecs}
                  language={language}
                  onPrev={() => {
                    const prevEl = itemRefs.current[Math.max(0, idx - 1)];
                    if (prevEl && scrollerRef.current) {
                      scrollerRef.current.scrollTo({ top: prevEl.offsetTop, behavior: "smooth" });
                    }
                  }}
                  onNext={() => {
                    const nextEl = itemRefs.current[Math.min(list.length - 1, idx + 1)];
                    if (nextEl && scrollerRef.current) {
                      scrollerRef.current.scrollTo({ top: nextEl.offsetTop, behavior: "smooth" });
                    }
                  }}
                  onDownload={onDownload}
                />
              ) : (
                <WebStreamImageItem
                  post={item}
                  useOriginal={useOriginal}
                  nearViewport={near}
                  language={language}
                />
              )}
            </div>
          );
        })}

        {/* Bottom infinite-scroll / end indicator */}
        <div className="flex items-center justify-center py-8 text-[12px] text-muted">
          {sourceLoading ? (
            <span className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t.lightbox.loadingMore}
            </span>
          ) : canLoadMore ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onLoadMore();
              }}
              className="rounded-pill bg-raised px-4 py-2 text-[12px] font-medium text-fg hover:bg-hover"
            >
              {t.lightbox.loadMoreNext}
            </button>
          ) : (
            <span className="text-faint">{t.lightbox.endOfResults}</span>
          )}
        </div>
      </div>

      {/* Brief Ctrl+Wheel width percentage badge on desktop */}
      {widthHudVisible && !isMobileLayout && (
        <div className="pointer-events-none fixed left-1/2 top-14 z-30 -translate-x-1/2 rounded-pill border border-line-strong bg-panel/95 px-3 py-1 font-mono text-[12px] font-medium text-fg shadow-pop">
          {t.lightbox.webWidthLabel}: {widthPct}%
        </div>
      )}

      {/* Subtle floating Auto-Scroll & Top pills (only when scrolling or active) */}
      {(autoScrollSpeed > 0 || (!isMobileLayout && showScrollTop)) && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-16 right-4 z-10 flex items-center gap-1.5"
        >
          <button
            type="button"
            onClick={() => setAutoScrollSpeed((s) => (((s + 1) % 4) as 0 | 1 | 2 | 3))}
            title={autoScrollSpeed > 0 ? t.lightbox.autoScrollStop : t.lightbox.autoScroll}
            className={`flex h-9 items-center gap-1.5 rounded-pill border border-line-strong px-3 text-[11.5px] font-medium shadow-pop ${
              autoScrollSpeed > 0
                ? "bg-accent text-accent-fg"
                : "bg-panel/90 text-fg hover:bg-hover"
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
                scrollerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
              }}
              title={t.lightbox.scrollTop}
              className="flex h-9 items-center gap-1 rounded-pill border border-line-strong bg-panel/90 px-3 text-[11.5px] font-medium text-fg shadow-pop hover:bg-hover"
            >
              <ArrowUp className="h-3.5 w-3.5" />
              <span>{t.lightbox.scrollTop}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});
