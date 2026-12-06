import type { ThemeMode } from "../types";

const THEME_STORAGE_KEY = "booruplane-theme";

export function applyThemeToDocument(theme: ThemeMode): void {
  const root = document.documentElement;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');

  try {
    if (theme === "system") {
      localStorage.setItem(THEME_STORAGE_KEY, "system");
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // ignore storage errors
  }

  if (theme === "system") {
    const isLight = window.matchMedia("(prefers-color-scheme: light)").matches;
    root.dataset.theme = isLight ? "light" : "dark";
    if (meta) meta.content = "light dark";
  } else {
    root.dataset.theme = theme;
    if (meta) meta.content = theme;
  }
}

export function subscribeSystemTheme(getTheme: () => ThemeMode): () => void {
  const mq = window.matchMedia("(prefers-color-scheme: light)");
  const handler = () => {
    if (getTheme() === "system") {
      applyThemeToDocument("system");
    }
  };
  mq.addEventListener("change", handler);
  return () => mq.removeEventListener("change", handler);
}
