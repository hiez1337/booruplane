import { useEffect, useState } from "react";
import type { RuntimeInfo } from "../types";

const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
const UA_IS_ANDROID = /android/i.test(ua);
const UA_IS_IOS =
  /iphone|ipad|ipod/i.test(ua) ||
  (typeof navigator !== "undefined" &&
    navigator.platform === "MacIntel" &&
    navigator.maxTouchPoints > 1);

let runtimeInfo: RuntimeInfo = {
  platform: UA_IS_ANDROID ? "android" : UA_IS_IOS ? "ios" : "windows",
  is_mobile: UA_IS_ANDROID || UA_IS_IOS,
  media_proxy_base: null,
  media_proxy_token: null,
};

const listeners = new Set<() => void>();

export function setRuntimeInfo(info: RuntimeInfo): void {
  runtimeInfo = info;
  for (const fn of listeners) fn();
}

export function getRuntimeInfoSnapshot(): RuntimeInfo {
  return runtimeInfo;
}

export function isMobilePlatform(): boolean {
  return runtimeInfo.is_mobile || UA_IS_ANDROID || UA_IS_IOS;
}

export function isIosPlatform(): boolean {
  return runtimeInfo.platform === "ios" || UA_IS_IOS;
}

export function isAndroidPlatform(): boolean {
  return runtimeInfo.platform === "android" || UA_IS_ANDROID;
}

export function isTouchDevice(): boolean {
  if (isMobilePlatform()) return true;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(pointer: coarse)").matches;
  }
  return false;
}

export function getMobileMediaProxy(): { base: string; token: string } | null {
  if (runtimeInfo.media_proxy_base && runtimeInfo.media_proxy_token) {
    return {
      base: runtimeInfo.media_proxy_base,
      token: runtimeInfo.media_proxy_token,
    };
  }
  return null;
}

export function useRuntimeInfo(): RuntimeInfo {
  const [snap, setSnap] = useState<RuntimeInfo>(runtimeInfo);
  useEffect(() => {
    const update = () => setSnap(runtimeInfo);
    listeners.add(update);
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);
  return snap;
}

export function useIsCompactViewport(): boolean {
  const [compact, setCompact] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia("(max-width: 767px)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const onChange = () => setCompact(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  return compact;
}

export function useIsMobileLayout(): boolean {
  const info = useRuntimeInfo();
  const compact = useIsCompactViewport();
  return info.is_mobile || compact;
}
