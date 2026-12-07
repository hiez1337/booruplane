import {
  ImageOff,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { getDict } from "../i18n";
import { isWebmUrl } from "../lib/media";
import { isIosPlatform } from "../lib/platform";
import { useAppStore } from "../store";
import type { LanguageCode } from "../types";

const VOLUME_STORAGE_KEY = "bp:video-volume";
const SPEED_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const FRAME_STEP_SECS = 1 / 30;

function readSavedVolume(): number {
  try {
    const raw = window.localStorage.getItem(VOLUME_STORAGE_KEY);
    if (raw !== null) {
      const parsed = Number.parseFloat(raw);
      if (Number.isFinite(parsed) && parsed > 0 && parsed <= 1) {
        return Math.round(parsed * 100) / 100;
      }
    }
  } catch {
    // ignore storage errors
  }
  return 0.75;
}

function writeSavedVolume(vol: number) {
  try {
    window.localStorage.setItem(VOLUME_STORAGE_KEY, String(Math.round(vol * 100) / 100));
  } catch {
    // ignore storage errors
  }
}

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "0:00";
  const total = Math.floor(secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function VideoPlayer({
  src,
  rawVideoUrl,
  poster,
  defaultMuted,
  autoSkipSecs,
  videoRef,
  language,
  onPrevPost,
  onNextPost,
  onDownload,
}: {
  src: string;
  rawVideoUrl?: string;
  poster: string;
  defaultMuted: boolean;
  autoSkipSecs: number;
  videoRef: RefObject<HTMLVideoElement | null>;
  language: LanguageCode;
  onPrevPost: () => void;
  onNextPost: () => void;
  onDownload?: () => void;
}) {
  const t = getDict(language);

  const containerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const playedBarRef = useRef<HTMLDivElement>(null);
  const bufferedBarRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const timeTextRef = useRef<HTMLSpanElement>(null);
  const hoverTipRef = useRef<HTMLDivElement>(null);

  const hideTimerRef = useRef<number | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const controlsHoveredRef = useRef(false);
  const scrubbingRef = useRef(false);
  const volumeRef = useRef<number>(readSavedVolume());
  const mutedRef = useRef<boolean>(defaultMuted);
  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  const durationRef = useRef<number>(0);

  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(defaultMuted);
  const [volume, setVolume] = useState<number>(volumeRef.current);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState<number>(1);
  const [duration, setDuration] = useState<number>(0);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [buffering, setBuffering] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [hudText, setHudText] = useState<string | null>(null);

  const flashHud = useCallback((text: string) => {
    setHudText(text);
    if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => setHudText(null), 950);
  }, []);

  const revealControls = useCallback((keepOpen = false) => {
    setControlsVisible(true);
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    if (keepOpen || controlsHoveredRef.current) return;
    hideTimerRef.current = window.setTimeout(() => {
      const vid = videoRef.current;
      if (vid && !vid.paused && !controlsHoveredRef.current && !scrubbingRef.current) {
        setControlsVisible(false);
      }
    }, 2200);
  }, [videoRef]);

  const syncTimelineDom = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0;
    const cur = Number.isFinite(vid.currentTime) ? vid.currentTime : 0;

    // Enforce A-B loop bounds smoothly
    const a = loopARef.current;
    const b = loopBRef.current;
    if (a !== null && b !== null && b > a + 0.15 && cur >= b) {
      vid.currentTime = a;
    }

    const ratio = dur > 0 ? Math.min(1, Math.max(0, cur / dur)) : 0;
    if (playedBarRef.current) {
      playedBarRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
    if (thumbRef.current) {
      thumbRef.current.style.left = `${(ratio * 100).toFixed(3)}%`;
    }
    if (bufferedBarRef.current) {
      let bufEnd = 0;
      try {
        if (vid.buffered.length > 0 && dur > 0) {
          bufEnd = vid.buffered.end(vid.buffered.length - 1);
        }
      } catch {
        // ignore buffered range read races
      }
      const bufRatio = dur > 0 ? Math.min(1, Math.max(0, bufEnd / dur)) : 0;
      bufferedBarRef.current.style.transform = `scaleX(${bufRatio.toFixed(4)})`;
    }
    if (timeTextRef.current) {
      timeTextRef.current.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
    }
  }, [videoRef]);

  // Reset per-video playback state when src changes
  useEffect(() => {
    loopARef.current = null;
    loopBRef.current = null;
    durationRef.current = 0;
    setLoopA(null);
    setLoopB(null);
    setDuration(0);
    setBuffering(true);
    setFailed(false);
    setSpeed(1);
    setControlsVisible(true);
    if (playedBarRef.current) playedBarRef.current.style.transform = "scaleX(0)";
    if (bufferedBarRef.current) bufferedBarRef.current.style.transform = "scaleX(0)";
    if (thumbRef.current) thumbRef.current.style.left = "0%";
    if (timeTextRef.current) timeTextRef.current.textContent = "0:00 / 0:00";
  }, [src, retryNonce]);

  // Smooth rAF timeline updates ONLY while playing (zero React re-renders)
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    const tick = () => {
      syncTimelineDom();
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, syncTimelineDom]);

  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
    };
  }, []);

  const applyVolume = useCallback(
    (nextVol: number, showHud = true) => {
      const clamped = Math.max(0, Math.min(1, Math.round(nextVol * 100) / 100));
      const vid = videoRef.current;
      if (clamped <= 0.001) {
        mutedRef.current = true;
        setMuted(true);
        if (vid) vid.muted = true;
        if (showHud) flashHud(`${t.player.volume}: 0%`);
        return;
      }
      volumeRef.current = clamped;
      mutedRef.current = false;
      setVolume(clamped);
      setMuted(false);
      writeSavedVolume(clamped);
      if (vid) {
        vid.muted = false;
        vid.volume = clamped;
      }
      if (showHud) flashHud(`${t.player.volume}: ${Math.round(clamped * 100)}%`);
    },
    [videoRef, flashHud, t.player.volume]
  );

  const adjustVolume = useCallback(
    (delta: number) => {
      const base = mutedRef.current ? 0 : volumeRef.current;
      applyVolume(base + delta, true);
    },
    [applyVolume]
  );

  const toggleMute = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    setMuted(nextMuted);
    vid.muted = nextMuted;
    if (!nextMuted) {
      const vol = volumeRef.current > 0.01 ? volumeRef.current : 0.5;
      volumeRef.current = vol;
      setVolume(vol);
      vid.volume = vol;
      flashHud(`${t.player.volume}: ${Math.round(vol * 100)}%`);
    } else {
      flashHud(t.player.muted);
    }
  }, [videoRef, flashHud, t.player.volume, t.player.muted]);

  const togglePlay = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
    revealControls();
  }, [videoRef, revealControls]);

  const seekBy = useCallback(
    (deltaSecs: number) => {
      const vid = videoRef.current;
      if (!vid) return;
      const dur = Number.isFinite(vid.duration) ? vid.duration : vid.currentTime + Math.max(0, deltaSecs);
      vid.currentTime = Math.max(0, Math.min(dur, vid.currentTime + deltaSecs));
      syncTimelineDom();
      flashHud(`${deltaSecs > 0 ? "+" : ""}${deltaSecs}s`);
    },
    [videoRef, syncTimelineDom, flashHud]
  );

  const stepFrame = useCallback(
    (dir: -1 | 1) => {
      const vid = videoRef.current;
      if (!vid) return;
      if (!vid.paused) vid.pause();
      const dur = Number.isFinite(vid.duration) ? vid.duration : vid.currentTime + 1;
      vid.currentTime = Math.max(0, Math.min(dur, vid.currentTime + dir * FRAME_STEP_SECS));
      syncTimelineDom();
      flashHud(dir > 0 ? "+1f" : "-1f");
    },
    [videoRef, syncTimelineDom, flashHud]
  );

  const changeSpeed = useCallback(
    (nextSpeed: number) => {
      const vid = videoRef.current;
      setSpeed(nextSpeed);
      if (vid) vid.playbackRate = nextSpeed;
      flashHud(`${nextSpeed}×`);
    },
    [videoRef, flashHud]
  );

  const cycleSpeed = useCallback(
    (dir: -1 | 1 = 1) => {
      const idx = SPEED_STEPS.findIndex((s) => Math.abs(s - speed) < 0.01);
      const cur = idx >= 0 ? idx : 3;
      const next =
        dir > 0
          ? SPEED_STEPS[(cur + 1) % SPEED_STEPS.length]
          : SPEED_STEPS[(cur - 1 + SPEED_STEPS.length) % SPEED_STEPS.length];
      changeSpeed(next);
    },
    [speed, changeSpeed]
  );

  const cycleAbLoop = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const cur = vid.currentTime;
    if (loopARef.current === null) {
      loopARef.current = cur;
      loopBRef.current = null;
      setLoopA(cur);
      setLoopB(null);
      flashHud(`A: ${formatTime(cur)}`);
    } else if (loopBRef.current === null) {
      const a = loopARef.current;
      const start = Math.min(a, cur);
      const end = Math.max(a, cur);
      if (end - start < 0.2) {
        loopARef.current = null;
        loopBRef.current = null;
        setLoopA(null);
        setLoopB(null);
        flashHud(t.player.abOff);
      } else {
        loopARef.current = start;
        loopBRef.current = end;
        setLoopA(start);
        setLoopB(end);
        vid.currentTime = start;
        flashHud(`A–B: ${formatTime(start)}–${formatTime(end)}`);
      }
    } else {
      loopARef.current = null;
      loopBRef.current = null;
      setLoopA(null);
      setLoopB(null);
      flashHud(t.player.abOff);
    }
  }, [videoRef, flashHud, t.player.abOff]);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen().catch(() => {});
    }
  }, []);

  const togglePip = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (document.pictureInPictureElement) {
      void document.exitPictureInPicture().catch(() => {});
    } else if (typeof vid.requestPictureInPicture === "function") {
      void vid.requestPictureInPicture().catch(() => {});
    }
  }, [videoRef]);

  // Native non-passive wheel listener for smooth mouse-wheel volume control
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      adjustVolume(e.deltaY < 0 ? 0.05 : -0.05);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [adjustVolume]);

  // Dedicated video keyboard shortcuts (leaves Ctrl+ArrowLeft/Right to LightboxModal for switching posts)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.target instanceof HTMLInputElement && e.target.type !== "range") ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const appState = useAppStore.getState();
      if (appState.cmdkOpen || appState.authModalOpen || appState.onboardingOpen) return;
      if (document.querySelector('[role="menu"]')) return;

      if (e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        togglePlay();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        adjustVolume(0.05);
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        adjustVolume(-0.05);
        return;
      }
      if (e.code === "KeyM") {
        e.preventDefault();
        e.stopPropagation();
        toggleMute();
        return;
      }
      if (e.key === "ArrowLeft" || e.code === "KeyJ") {
        e.preventDefault();
        e.stopPropagation();
        seekBy(e.shiftKey ? -3 : -5);
        return;
      }
      if (e.key === "ArrowRight" || e.code === "KeyL") {
        e.preventDefault();
        e.stopPropagation();
        seekBy(e.shiftKey ? 3 : 5);
        return;
      }
      if (e.code === "Comma") {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) cycleSpeed(-1);
        else stepFrame(-1);
        return;
      }
      if (e.code === "Period") {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) cycleSpeed(1);
        else stepFrame(1);
        return;
      }
      if (e.code === "KeyB") {
        e.preventDefault();
        e.stopPropagation();
        cycleAbLoop();
        return;
      }
      if (e.code === "KeyA") {
        e.preventDefault();
        onPrevPost();
        return;
      }
      if (e.code === "KeyD") {
        e.preventDefault();
        onNextPost();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [
    togglePlay,
    adjustVolume,
    toggleMute,
    seekBy,
    stepFrame,
    cycleSpeed,
    cycleAbLoop,
    onPrevPost,
    onNextPost,
  ]);

  const seekFromClientX = (clientX: number) => {
    const track = trackRef.current;
    const vid = videoRef.current;
    if (!track || !vid || !Number.isFinite(vid.duration) || vid.duration <= 0) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    vid.currentTime = ratio * vid.duration;
    syncTimelineDom();
  };

  const updateHoverTip = (clientX: number) => {
    const track = trackRef.current;
    const tip = hoverTipRef.current;
    const dur = durationRef.current;
    if (!track || !tip || dur <= 0) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    tip.textContent = formatTime(ratio * dur);
    tip.style.left = `${(ratio * 100).toFixed(2)}%`;
    tip.style.opacity = "1";
  };

  const hideHoverTip = () => {
    if (hoverTipRef.current) hoverTipRef.current.style.opacity = "0";
  };

  const abLeftPct =
    duration > 0 && loopA !== null ? Math.min(100, Math.max(0, (loopA / duration) * 100)) : null;
  const abWidthPct =
    duration > 0 && loopA !== null && loopB !== null && loopB > loopA
      ? Math.min(100 - (abLeftPct ?? 0), ((loopB - loopA) / duration) * 100)
      : null;

  const effectiveVolPct = muted ? 0 : Math.round(volume * 100);
  const canPip = typeof document !== "undefined" && "pictureInPictureEnabled" in document;

  return (
    <div
      ref={containerRef}
      onMouseMove={() => revealControls()}
      onMouseLeave={() => {
        if (playing && !scrubbingRef.current) setControlsVisible(false);
      }}
      className="relative flex h-full w-full items-center justify-center bg-black select-none"
    >
      {failed ? (
        <div className="flex max-w-sm flex-col items-center gap-3 rounded-card border border-line-strong bg-panel p-6 text-center">
          <ImageOff className="h-6 w-6 text-danger" />
          <p className="text-[13px] font-medium text-fg">
            {isIosPlatform() && isWebmUrl(rawVideoUrl ?? src)
              ? t.player.iosWebmUnsupported
              : t.player.loadFailed}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {onDownload && isIosPlatform() && isWebmUrl(rawVideoUrl ?? src) && (
              <button
                type="button"
                onClick={onDownload}
                className="rounded-ctl bg-accent px-3 py-1.5 text-[12px] font-semibold text-accent-fg hover:opacity-90"
              >
                {t.player.downloadVideo}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setBuffering(true);
                setRetryNonce((n) => n + 1);
              }}
              className="rounded-ctl bg-raised px-3 py-1.5 text-[12px] font-semibold text-fg hover:bg-hover"
            >
              {t.lightbox.retryLoad}
            </button>
          </div>
        </div>
      ) : (
        <video
          key={`${src}-${retryNonce}`}
          ref={videoRef}
          src={src}
          poster={poster}
          autoPlay
          loop={loop}
          muted={defaultMuted}
          playsInline
          {...({ "webkit-playsinline": "true" } as Record<string, string>)}
          onClick={togglePlay}
          onDoubleClick={toggleFullscreen}
          onLoadStart={() => setBuffering(true)}
          onWaiting={() => setBuffering(true)}
          onCanPlay={() => setBuffering(false)}
          onPlaying={() => {
            setBuffering(false);
            setPlaying(true);
            revealControls();
          }}
          onPause={() => {
            setPlaying(false);
            revealControls(true);
          }}
          onLoadedMetadata={(e) => {
            const vid = e.currentTarget;
            vid.volume = volumeRef.current;
            vid.muted = mutedRef.current;
            vid.playbackRate = speed;
            const dur = Number.isFinite(vid.duration) ? vid.duration : 0;
            durationRef.current = dur;
            setDuration(dur);
            if (autoSkipSecs > 0 && dur > autoSkipSecs + 2) {
              vid.currentTime = autoSkipSecs;
            }
            syncTimelineDom();
          }}
          onProgress={syncTimelineDom}
          onTimeUpdate={syncTimelineDom}
          onSeeked={syncTimelineDom}
          onError={() => {
            setBuffering(false);
            setFailed(true);
          }}
          className="max-h-full max-w-full cursor-pointer outline-none"
        />
      )}

      {/* Buffering spinner */}
      {buffering && !failed && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/75 text-white">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      )}

      {/* Transient Volume / Seek / Speed HUD badge */}
      {hudText && (
        <div className="tnum pointer-events-none absolute right-4 top-4 z-20 rounded-pill bg-black/75 px-2.5 py-1 font-mono text-[12px] font-medium text-white">
          {hudText}
        </div>
      )}

      {/* Borderless cinematic control overlay (zero outer box/borders, zero backdrop-blur) */}
      {!failed && (
        <div
          onMouseEnter={() => {
            controlsHoveredRef.current = true;
            setControlsVisible(true);
            if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
          }}
          onMouseLeave={() => {
            controlsHoveredRef.current = false;
            revealControls();
          }}
          className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 pb-2.5 pt-12 transition-opacity duration-150 ${
            controlsVisible ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          {/* Slim Timeline Scrubber */}
          <div
            ref={trackRef}
            onPointerDown={(e) => {
              e.stopPropagation();
              scrubbingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              seekFromClientX(e.clientX);
              updateHoverTip(e.clientX);
            }}
            onPointerMove={(e) => {
              updateHoverTip(e.clientX);
              if (scrubbingRef.current) seekFromClientX(e.clientX);
            }}
            onPointerUp={(e) => {
              if (!scrubbingRef.current) return;
              scrubbingRef.current = false;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
            onPointerLeave={() => {
              if (!scrubbingRef.current) hideHoverTip();
            }}
            className="group/track relative mb-1.5 flex h-4 cursor-pointer items-center"
          >
            <div
              ref={hoverTipRef}
              style={{ opacity: 0 }}
              className="tnum pointer-events-none absolute -top-6 -translate-x-1/2 rounded-badge bg-black/85 px-1.5 py-0.5 font-mono text-[10.5px] text-white transition-opacity duration-75"
            >
              0:00
            </div>

            <div className="relative h-[3px] w-full overflow-hidden rounded-full bg-white/20 transition-[height] duration-100 group-hover/track:h-[5px]">
              <div
                ref={bufferedBarRef}
                style={{ transform: "scaleX(0)" }}
                className="absolute inset-0 origin-left bg-white/35"
              />
              {abLeftPct !== null && abWidthPct !== null && (
                <div
                  style={{ left: `${abLeftPct}%`, width: `${abWidthPct}%` }}
                  className="absolute inset-y-0 bg-ok/70"
                />
              )}
              <div
                ref={playedBarRef}
                style={{ transform: "scaleX(0)" }}
                className="absolute inset-0 origin-left bg-white"
              />
            </div>

            <div
              ref={thumbRef}
              style={{ left: "0%" }}
              className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 transition-opacity duration-100 group-hover/track:opacity-100"
            />
          </div>

          {/* Minimalist Borderless Controls Row */}
          <div className="flex items-center justify-between gap-2 text-white/85">
            {/* Left: Play, Volume, Time */}
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={togglePlay}
                title={playing ? t.player.pause : t.player.play}
                className="flex h-7 w-7 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15"
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
              </button>

              <div className="group/vol flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  title={muted ? t.player.unmute : t.player.mute}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white"
                >
                  {effectiveVolPct === 0 ? (
                    <VolumeX className="h-4 w-4 text-warn" />
                  ) : effectiveVolPct < 50 ? (
                    <Volume1 className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={effectiveVolPct}
                  aria-label={t.player.volume}
                  onChange={(e) => applyVolume(Number(e.target.value) / 100, false)}
                  onPointerUp={(e) => e.currentTarget.blur()}
                  className="h-1 w-16 cursor-pointer accent-white opacity-80 transition-opacity hover:opacity-100"
                />
              </div>

              <span
                ref={timeTextRef}
                className="tnum ml-1 whitespace-nowrap font-mono text-[11.5px] text-white/80"
              >
                0:00 / 0:00
              </span>
            </div>

            {/* Right: Speed, A-B, Loop, PiP, Fullscreen */}
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => cycleSpeed(1)}
                title={t.player.speed}
                className={`tnum h-7 rounded-full px-2 font-mono text-[11px] transition-colors hover:bg-white/15 ${
                  speed !== 1 ? "font-semibold text-white" : "text-white/75 hover:text-white"
                }`}
              >
                {speed}×
              </button>

              <button
                type="button"
                onClick={cycleAbLoop}
                title={t.player.abLoop}
                className={`h-7 rounded-full px-2 font-mono text-[11px] transition-colors hover:bg-white/15 ${
                  loopA !== null && loopB !== null
                    ? "font-semibold text-ok"
                    : loopA !== null
                      ? "font-semibold text-warn"
                      : "text-white/65 hover:text-white"
                }`}
              >
                {loopA !== null && loopB !== null ? "A–B" : loopA !== null ? "A…" : "A–B"}
              </button>

              <button
                type="button"
                onClick={() => setLoop((v) => !v)}
                title={t.player.loop}
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-white/15 ${
                  loop ? "text-white" : "text-white/45 hover:text-white"
                }`}
              >
                <Repeat className="h-3.5 w-3.5" />
              </button>

              {canPip && (
                <button
                  type="button"
                  onClick={togglePip}
                  title={t.player.pip}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
                >
                  <PictureInPicture2 className="h-3.5 w-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                title={fullscreen ? t.player.exitFullscreen : t.player.fullscreen}
                className="flex h-7 w-7 items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/15 hover:text-white"
              >
                {fullscreen ? (
                  <Minimize className="h-4 w-4" />
                ) : (
                  <Maximize className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
