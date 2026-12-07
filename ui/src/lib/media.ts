import { isIosPlatform } from "./platform";

export const LONG_STRIP_RATIO = 2.2;

const VIDEO_URL_RE = /\.(mp4|webm|mov|m4v)(?:$|\?)/i;
const IOS_FRIENDLY_VIDEO_RE = /\.(mp4|mov|m4v)(?:$|\?)/i;

/**
 * Returns true when `url` points directly to a video container stream (MP4/WebM/MOV/M4V),
 * filtering out static `.jpg`/`.png` sample images sometimes supplied in `sample_url`.
 */
export function isVideoUrl(url: string | null | undefined): boolean {
  return Boolean(url && VIDEO_URL_RE.test(url.trim()));
}

export function isWebmUrl(url: string | null | undefined): boolean {
  return Boolean(url && /\.webm(?:$|\?)/i.test(url.trim()));
}

/**
 * Returns ordered unique playable video URL candidates for hover preview & lightbox.
 * On iOS WKWebView, prioritizes MP4/MOV/M4V ahead of WebM.
 */
export function pickVideoUrls(post: {
  sample_url?: string;
  file_url?: string;
}): string[] {
  const candidates: string[] = [];
  const sample = post.sample_url?.trim() ?? "";
  const file = post.file_url?.trim() ?? "";

  if (sample && isVideoUrl(sample)) {
    candidates.push(sample);
  }
  if (file && !candidates.includes(file) && (isVideoUrl(file) || candidates.length === 0)) {
    candidates.push(file);
  }
  if (sample && !candidates.includes(sample) && candidates.length === 0) {
    candidates.push(sample);
  }
  if (isIosPlatform() && candidates.length > 1) {
    candidates.sort((a, b) => {
      const aOk = IOS_FRIENDLY_VIDEO_RE.test(a) ? 0 : 1;
      const bOk = IOS_FRIENDLY_VIDEO_RE.test(b) ? 0 : 1;
      return aOk - bOk;
    });
  }
  return candidates;
}

/**
 * Returns true for tall vertical webtoons / comic strips (e.g. 780x27700)
 * that become unreadable when shrunk into a single viewport ("fit screen").
 */
export function isLongStrip(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return false;
  }
  return height / width >= LONG_STRIP_RATIO;
}

/**
 * Computes a comfortable default display width in Strip Reader mode:
 * - Preserves crisp 1:1 native pixels for typical webtoon widths (e.g. 780px)
 * - Caps very wide strips to the available viewport width with breathing room
 * - Lifts tiny narrow strips up to a readable minimum without exceeding stage width
 */
export function computeReaderInitialWidth(naturalWidth: number, stageWidth: number): number {
  const safeStage = Math.max(320, Math.floor(stageWidth - 36));
  if (!Number.isFinite(naturalWidth) || naturalWidth <= 0) {
    return Math.min(safeStage, 900);
  }
  if (naturalWidth > safeStage) {
    return safeStage;
  }
  if (naturalWidth < 600) {
    return Math.min(safeStage, 680);
  }
  return Math.round(naturalWidth);
}

export interface StripPanTiming {
  totalMs: number;
  holdStartOffset: number;
  panEndOffset: number;
  holdEndOffset: number;
}

/**
 * Computes steady, readable downward-pan timing for tall-strip previews in the feed.
 * Brief pause at top -> smooth downward scroll -> brief pause at end -> smooth return.
 */
export function computeStripPanTiming(maxOffsetPx: number): StripPanTiming {
  const safeOffset = Math.max(0, maxOffsetPx);
  const panMs = Math.max(2400, Math.min(15000, Math.round((safeOffset / 135) * 1000)));
  const holdStartMs = 300;
  const holdEndMs = 950;
  const rewindMs = Math.max(550, Math.min(1100, Math.round(panMs * 0.14)));
  const totalMs = holdStartMs + panMs + holdEndMs + rewindMs;
  return {
    totalMs,
    holdStartOffset: holdStartMs / totalMs,
    panEndOffset: (holdStartMs + panMs) / totalMs,
    holdEndOffset: (holdStartMs + panMs + holdEndMs) / totalMs,
  };
}
