import { getMobileMediaProxy, isAndroidPlatform } from "./platform";

export function parseSafeHttpsUrl(raw: string): { href: string; host: string } | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.replace(/\.+$/, "").toLowerCase();
    if (
      !host ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".lan") ||
      host.endsWith(".home") ||
      !host.includes(".") ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
      /^(?:0x[0-9a-f]+|\d+)$/.test(host) ||
      host.startsWith("[") ||
      host.includes(":")
    ) {
      return null;
    }
    return { href: parsed.toString(), host };
  } catch {
    return null;
  }
}

export const isTauriEnv = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * Routes media URLs through BooruPlane's Rust `booru-media://` custom protocol
 * (supporting HTTP Range requests, CDN allowlist, proxy, and LRU disk cache).
 * Preserves the FULL original URL verbatim (including `?<id>` query suffixes).
 */
export function mediaProxyUrl(rawUrl: string, cacheable = true): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (!isTauriEnv()) {
    return trimmed;
  }
  const mobileProxy = getMobileMediaProxy();
  if (mobileProxy) {
    return `${mobileProxy.base}?t=${encodeURIComponent(mobileProxy.token)}&u=${encodeURIComponent(
      trimmed
    )}&cache=${cacheable ? "1" : "0"}`;
  }
  const usesHttpScheme =
    (typeof navigator !== "undefined" && /windows|android/i.test(navigator.userAgent)) ||
    isAndroidPlatform();
  const base = usesHttpScheme
    ? "http://booru-media.localhost/proxy"
    : "booru-media://localhost/proxy";
  return `${base}?u=${encodeURIComponent(trimmed)}&cache=${cacheable ? "1" : "0"}`;
}

/**
 * Builds a downscaled, GPU-safe, disk-cached strip preview URL for tall comics/webtoons.
 * Passes both `sample_url` (primary) and `file_url` (fallback when sample is too narrow)
 * while preserving full CDN query suffixes (`?<id>`).
 */
export function mediaProxyStripUrl(
  primaryUrl: string,
  fallbackUrl?: string,
  stripWidth = 360
): string {
  const primary = primaryUrl.trim();
  if (!primary) return "";
  if (!isTauriEnv()) {
    return primary;
  }
  const mobileProxy = getMobileMediaProxy();
  const params = new URLSearchParams();
  let base: string;
  if (mobileProxy) {
    base = mobileProxy.base;
    params.set("t", mobileProxy.token);
  } else {
    const usesHttpScheme =
      (typeof navigator !== "undefined" && /windows|android/i.test(navigator.userAgent)) ||
      isAndroidPlatform();
    base = usesHttpScheme
      ? "http://booru-media.localhost/proxy"
      : "booru-media://localhost/proxy";
  }
  params.set("u", primary);
  const fb = fallbackUrl?.trim();
  if (fb && fb !== primary) {
    params.set("fb", fb);
  }
  params.set("strip", String(Math.round(stripWidth)));
  params.set("cache", "1");
  return `${base}?${params.toString()}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}
