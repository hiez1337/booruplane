import {
  ArrowRight,
  Ban,
  BookOpen,
  Check,
  FolderOpen,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  Network,
  Palette,
  Play,
  Save,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import { isMobilePlatform } from "../lib/platform";
import { formatBytes } from "../lib/url";
import { useAppStore } from "../store";
import type {
  AppSettings,
  LanguageCode,
  LayoutMode,
  PreferredCdnLocation,
  ThemeMode,
} from "../types";

function TagChipEditor({
  tags,
  onChange,
  placeholder,
}: {
  tags: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
}) {
  const [draft, setDraft] = useState("");

  const add = () => {
    const clean = draft.trim().toLowerCase();
    if (!clean) return;
    if (!tags.some((t) => t.toLowerCase() === clean)) {
      onChange([...tags, clean]);
    }
    setDraft("");
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-pill bg-raised px-2 py-0.5 font-mono text-[11.5px] text-fg"
          >
            <span>{tag}</span>
            <button
              type="button"
              onClick={() => onChange(tags.filter((t) => t !== tag))}
              className="rounded-xs text-faint hover:text-danger"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        placeholder={placeholder}
        className="h-8 w-full rounded-ctl border border-line bg-canvas px-3 font-mono text-[12px] text-fg placeholder:font-sans placeholder:text-faint focus:border-line-strong"
      />
    </div>
  );
}

export function SettingsView() {
  const {
    settings,
    saveSettings,
    setPreferredCdn,
    cdnSyncing,
    blacklistSyncState,
    setSection,
    cacheStats,
    refreshCacheStats,
    clearCache,
    setAuthModalOpen,
    setOnboardingOpen,
    showToast,
    readerPrefs,
    updateReaderPrefs,
  } = useAppStore(
    useShallow((s) => ({
      settings: s.settings,
      saveSettings: s.saveSettings,
      setPreferredCdn: s.setPreferredCdn,
      cdnSyncing: s.cdnSyncing,
      blacklistSyncState: s.blacklistSyncState,
      setSection: s.setSection,
      cacheStats: s.cacheStats,
      refreshCacheStats: s.refreshCacheStats,
      clearCache: s.clearCache,
      setAuthModalOpen: s.setAuthModalOpen,
      setOnboardingOpen: s.setOnboardingOpen,
      showToast: s.showToast,
      readerPrefs: s.readerPrefs,
      updateReaderPrefs: s.updateReaderPrefs,
    }))
  );

  const prevSettingsRef = useRef<AppSettings>(settings);
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [cacheMaxInput, setCacheMaxInput] = useState<string>(String(settings.cache_max_mb));
  const [videoSkipInput, setVideoSkipInput] = useState<string>(String(settings.video_auto_skip_secs));
  const [saving, setSaving] = useState(false);

  // Merge ONLY fields that changed externally in `settings` so inline CDN saves or background
  // blacklist pulls never wipe unsaved draft edits in other sections (e.g. proxy_url).
  useEffect(() => {
    const prev = prevSettingsRef.current;
    prevSettingsRef.current = settings;
    if (prev === settings) return;

    setDraft((cur) => {
      const next: AppSettings = { ...cur };
      if (prev.language !== settings.language) next.language = settings.language;
      if (prev.theme !== settings.theme) next.theme = settings.theme;
      if (prev.columns !== settings.columns) next.columns = settings.columns;
      if (prev.layout_mode !== settings.layout_mode) next.layout_mode = settings.layout_mode;
      if (prev.download_dir !== settings.download_dir) next.download_dir = settings.download_dir;
      if (prev.filename_template !== settings.filename_template) {
        next.filename_template = settings.filename_template;
      }
      if (prev.download_concurrency !== settings.download_concurrency) {
        next.download_concurrency = settings.download_concurrency;
      }
      if (prev.md5_dedup !== settings.md5_dedup) next.md5_dedup = settings.md5_dedup;
      if (prev.proxy_url !== settings.proxy_url) next.proxy_url = settings.proxy_url;
      if (prev.preferred_cdn !== settings.preferred_cdn) next.preferred_cdn = settings.preferred_cdn;
      if (prev.cache_max_mb !== settings.cache_max_mb) next.cache_max_mb = settings.cache_max_mb;
      if (prev.video_muted_default !== settings.video_muted_default) {
        next.video_muted_default = settings.video_muted_default;
      }
      if (prev.video_auto_skip_secs !== settings.video_auto_skip_secs) {
        next.video_auto_skip_secs = settings.video_auto_skip_secs;
      }
      if (prev.hover_video_preview !== settings.hover_video_preview) {
        next.hover_video_preview = settings.hover_video_preview;
      }
      if (prev.anti_promo_enabled !== settings.anti_promo_enabled) {
        next.anti_promo_enabled = settings.anti_promo_enabled;
      }
      if (prev.exclude_ai_default !== settings.exclude_ai_default) {
        next.exclude_ai_default = settings.exclude_ai_default;
      }
      if (prev.promo_tags !== settings.promo_tags) next.promo_tags = settings.promo_tags;
      if (prev.blacklist_tags !== settings.blacklist_tags) {
        next.blacklist_tags = settings.blacklist_tags;
      }
      return next;
    });

    if (prev.cache_max_mb !== settings.cache_max_mb) {
      setCacheMaxInput(String(settings.cache_max_mb));
    }
    if (prev.video_auto_skip_secs !== settings.video_auto_skip_secs) {
      setVideoSkipInput(String(settings.video_auto_skip_secs));
    }
  }, [settings]);

  useEffect(() => {
    void refreshCacheStats();
  }, [refreshCacheStats]);

  const t = getDict(draft.language);
  const mobileNative = isMobilePlatform();

  const normalizeCacheMb = (raw: string): number => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return settings.cache_max_mb;
    return Math.max(64, Math.min(16384, parsed));
  };

  const normalizeVideoSkip = (raw: string): number => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return 0;
    return Math.max(0, Math.min(60, parsed));
  };

  const handleSave = async () => {
    const normalized: AppSettings = {
      ...draft,
      cache_max_mb: normalizeCacheMb(cacheMaxInput),
      video_auto_skip_secs: normalizeVideoSkip(videoSkipInput),
    };
    setDraft(normalized);
    setCacheMaxInput(String(normalized.cache_max_mb));
    setVideoSkipInput(String(normalized.video_auto_skip_secs));
    setSaving(true);
    try {
      const cdnChanged = normalized.preferred_cdn !== settings.preferred_cdn;
      await saveSettings(normalized);
      if (cdnChanged) {
        await setPreferredCdn(normalized.preferred_cdn);
      } else {
        showToast(t.settings.saved, "ok");
      }
      await refreshCacheStats();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h1 className="text-[14px] font-semibold text-fg">{t.settings.title}</h1>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="flex h-8 items-center gap-1.5 rounded-ctl bg-accent px-3.5 text-[12px] font-semibold text-accent-fg hover:opacity-90 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          <span>{t.settings.saveSettings}</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-3xl space-y-4 pb-8">
          {/* Account & Auth */}
          <section className="rounded-card border border-line bg-panel p-4">
            <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-fg">
              <KeyRound className="h-4 w-4 text-muted" />
              <span>{t.settings.authSection}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="rounded-ctl bg-raised px-3.5 py-2 text-[12.5px] font-medium text-fg hover:bg-hover"
              >
                {t.settings.manageAuth}
              </button>
              <button
                type="button"
                onClick={() => setOnboardingOpen(true)}
                className="flex items-center gap-1.5 rounded-ctl bg-raised px-3.5 py-2 text-[12.5px] font-medium text-fg hover:bg-hover"
              >
                <BookOpen className="h-3.5 w-3.5 text-muted" />
                <span>{t.settings.showOnboarding}</span>
              </button>
            </div>
          </section>

          {/* Appearance & Language */}
          <section className="rounded-card border border-line bg-panel p-4">
            <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-fg">
              <Palette className="h-4 w-4 text-muted" />
              <span>{t.settings.appearance}</span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11.5px] text-muted">
                  {t.settings.themeLabel}
                </label>
                <div className="flex rounded-ctl bg-canvas p-0.5 text-[12px]">
                  {(
                    [
                      { id: "dark", label: t.settings.themeDark },
                      { id: "light", label: t.settings.themeLight },
                      { id: "system", label: t.settings.themeSystem },
                    ] as { id: ThemeMode; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft({ ...draft, theme: opt.id })}
                      className={`flex-1 rounded-pill py-1 font-medium transition-colors ${
                        draft.theme === opt.id ? "bg-active text-fg" : "text-muted hover:text-fg"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11.5px] text-muted">
                  {t.settings.languageLabel}
                </label>
                <div className="flex rounded-ctl bg-canvas p-0.5 text-[12px]">
                  {(
                    [
                      { id: "ru", label: "Русский" },
                      { id: "en", label: "English" },
                    ] as { id: LanguageCode; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft({ ...draft, language: opt.id })}
                      className={`flex-1 rounded-pill py-1 font-medium transition-colors ${
                        draft.language === opt.id
                          ? "bg-active text-fg"
                          : "text-muted hover:text-fg"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11.5px] text-muted">
                  {t.settings.defaultLayout}
                </label>
                <div className="flex rounded-ctl bg-canvas p-0.5 text-[12px]">
                  {(
                    [
                      { id: "masonry", label: t.topbar.masonry },
                      { id: "grid", label: t.topbar.grid },
                    ] as { id: LayoutMode; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft({ ...draft, layout_mode: opt.id })}
                      className={`flex-1 rounded-pill py-1 font-medium transition-colors ${
                        draft.layout_mode === opt.id
                          ? "bg-active text-fg"
                          : "text-muted hover:text-fg"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11.5px] text-muted">
                  {t.settings.defaultColumns}: <strong className="tnum text-fg">{draft.columns}</strong>
                </label>
                <input
                  type="range"
                  min={mobileNative ? 1 : 2}
                  max={mobileNative ? 4 : 8}
                  value={draft.columns}
                  onChange={(e) => setDraft({ ...draft, columns: Number(e.target.value) })}
                  className="mt-1.5 w-full accent-fg"
                />
              </div>
            </div>

            <div className="mt-3 space-y-1.5 border-t border-line/70 pt-3">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-ctl bg-canvas px-3 py-2 text-[12px] text-fg hover:bg-raised">
                <span>{t.settings.mobileAutoHideBars}</span>
                <input
                  type="checkbox"
                  checked={readerPrefs.mobileFeedAutoHideBars}
                  onChange={(e) =>
                    updateReaderPrefs({ mobileFeedAutoHideBars: e.target.checked })
                  }
                  className="h-4 w-4 shrink-0 accent-accent"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-ctl bg-canvas px-3 py-2 text-[12px] text-fg hover:bg-raised">
                <span>{t.settings.readerHideSystemBars}</span>
                <input
                  type="checkbox"
                  checked={readerPrefs.hideSystemBars}
                  onChange={(e) => updateReaderPrefs({ hideSystemBars: e.target.checked })}
                  className="h-4 w-4 shrink-0 accent-accent"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-ctl bg-canvas px-3 py-2 text-[12px] text-fg hover:bg-raised">
                <span>{t.settings.readerVolumeKeys}</span>
                <input
                  type="checkbox"
                  checked={readerPrefs.volumeKeys}
                  onChange={(e) => updateReaderPrefs({ volumeKeys: e.target.checked })}
                  className="h-4 w-4 shrink-0 accent-accent"
                />
              </label>
              {readerPrefs.volumeKeys && (
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-ctl bg-canvas px-3 py-2 text-[12px] text-fg hover:bg-raised">
                  <span>{t.settings.readerVolumeReverse}</span>
                  <input
                    type="checkbox"
                    checked={readerPrefs.volumeKeysReverse}
                    onChange={(e) =>
                      updateReaderPrefs({ volumeKeysReverse: e.target.checked })
                    }
                    className="h-4 w-4 shrink-0 accent-accent"
                  />
                </label>
              )}
            </div>
          </section>

          {/* Preferred CDN Location (General Settings) */}
          <section className="rounded-card border border-line bg-panel p-4">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                <Globe className="h-4 w-4 text-muted" />
                <span>{t.settings.preferredCdnTitle}</span>
              </div>
              <button
                type="button"
                disabled={cdnSyncing}
                onClick={() => void setPreferredCdn(draft.preferred_cdn)}
                className="flex h-7 items-center gap-1.5 rounded-ctl bg-raised px-2.5 text-[11.5px] font-medium text-fg transition-colors hover:bg-hover disabled:opacity-50"
              >
                {cdnSyncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" />
                ) : (
                  <Save className="h-3.5 w-3.5 text-muted" />
                )}
                <span>{t.blacklist.save}</span>
              </button>
            </div>
            <p className="mb-3 text-[11.5px] leading-relaxed text-faint">
              {t.settings.preferredCdnHint}
            </p>
            <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <legend className="sr-only">{t.settings.preferredCdnTitle}</legend>
              {(
                [
                  {
                    id: "default",
                    label: t.settings.cdnDefault,
                    meta: t.settings.cdnDefaultDesc,
                  },
                  {
                    id: "central_usa",
                    label: t.settings.cdnCentralUsa,
                    meta: "uswebm · wimg · us",
                  },
                  {
                    id: "east_usa",
                    label: t.settings.cdnEastUsa,
                    meta: "nymp4 · wimg · us",
                  },
                  {
                    id: "west_usa",
                    label: t.settings.cdnWestUsa,
                    meta: "ahrimp4 · wimg · us",
                  },
                  {
                    id: "eu",
                    label: t.settings.cdnEu,
                    meta: "ws-cdn-video · wimg",
                  },
                  {
                    id: "api_cdn",
                    label: t.settings.cdnApiCdn,
                    meta: "api-cdn-mp4 · api-cdn",
                  },
                ] as { id: PreferredCdnLocation; label: string; meta: string }[]
              ).map((opt) => {
                const checked = draft.preferred_cdn === opt.id;
                return (
                  <label
                    key={opt.id}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-ctl border px-3 py-2.5 transition-colors ${
                      checked
                        ? "border-line-strong bg-active text-fg"
                        : "border-line bg-canvas text-muted hover:bg-raised hover:text-fg"
                    }`}
                  >
                    <input
                      type="radio"
                      name="preferred-cdn-location"
                      value={opt.id}
                      checked={checked}
                      onChange={() => setDraft({ ...draft, preferred_cdn: opt.id })}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-fg"
                    />
                    <span className="min-w-0">
                      <span className="block text-[12.5px] font-medium text-fg">{opt.label}</span>
                      <span className="block truncate font-mono text-[10.5px] text-faint">
                        {opt.meta}
                      </span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          </section>

          {/* Network & Proxy */}
          <section className="rounded-card border border-line bg-panel p-4">
            <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-fg">
              <Network className="h-4 w-4 text-muted" />
              <span>{t.settings.network}</span>
            </div>
            <label className="mb-1 block text-[11.5px] text-muted">{t.settings.proxyLabel}</label>
            <input
              value={draft.proxy_url}
              onChange={(e) => setDraft({ ...draft, proxy_url: e.target.value })}
              placeholder={t.settings.proxyPlaceholder}
              className="h-9 w-full rounded-ctl border border-line bg-canvas px-3 font-mono text-[12px] text-fg placeholder:font-sans placeholder:text-faint focus:border-line-strong"
            />
            <p className="mt-1 text-[11.5px] text-faint">{t.settings.proxyHint}</p>
          </section>

          {/* Media LRU Disk Cache */}
          <section className="rounded-card border border-line bg-panel p-4">
            <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-fg">
              <HardDrive className="h-4 w-4 text-muted" />
              <span>{t.settings.cache}</span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11.5px] text-muted">
                  {t.settings.cacheMaxLabel}
                </label>
                <input
                  type="number"
                  min={64}
                  max={16384}
                  step={64}
                  value={cacheMaxInput}
                  onChange={(e) => setCacheMaxInput(e.target.value)}
                  onBlur={() => {
                    const clamped = normalizeCacheMb(cacheMaxInput);
                    setCacheMaxInput(String(clamped));
                    setDraft((d) => ({ ...d, cache_max_mb: clamped }));
                  }}
                  className="tnum h-9 w-full rounded-ctl border border-line bg-canvas px-3 font-mono text-[12px] text-fg focus:border-line-strong"
                />
              </div>

              <div className="flex items-end justify-between gap-2 rounded-ctl bg-canvas px-3 py-2">
                <div className="tnum text-[12px]">
                  <div className="text-muted">
                    {t.settings.cacheUsed}:{" "}
                    <strong className="font-mono text-fg">
                      {formatBytes(cacheStats?.total_bytes ?? 0)}
                    </strong>
                  </div>
                  <div className="text-[11px] text-faint">
                    {t.settings.cacheFiles}: {cacheStats?.entry_count ?? 0}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void clearCache()}
                  className="flex h-8 items-center gap-1 rounded-ctl bg-raised px-2.5 text-[12px] text-muted hover:bg-danger/15 hover:text-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t.settings.clearCache}</span>
                </button>
              </div>
            </div>
          </section>

          {/* Anti-Promo & Blacklist (Layer 3) */}
          <section className="rounded-card border border-line bg-panel p-4">
            <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-fg">
              <ShieldAlert className="h-4 w-4 text-muted" />
              <span>{t.settings.antiPromo}</span>
            </div>
            <div className="space-y-3">
              <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px] text-fg">
                <input
                  type="checkbox"
                  checked={draft.anti_promo_enabled}
                  onChange={(e) => setDraft({ ...draft, anti_promo_enabled: e.target.checked })}
                  className="h-4 w-4 accent-fg"
                />
                <span>{t.settings.antiPromoToggle}</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px] text-fg">
                <input
                  type="checkbox"
                  checked={draft.exclude_ai_default}
                  onChange={(e) => setDraft({ ...draft, exclude_ai_default: e.target.checked })}
                  className="h-4 w-4 accent-fg"
                />
                <span>{t.settings.excludeAiToggle}</span>
              </label>

              <div>
                <div className="mb-1.5 text-[11.5px] font-medium text-muted">
                  {t.settings.promoTagsLabel}
                </div>
                <TagChipEditor
                  tags={draft.promo_tags}
                  onChange={(promo_tags) => setDraft({ ...draft, promo_tags })}
                  placeholder={t.settings.addTagPlaceholder}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-ctl border border-line bg-canvas px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[12px] font-medium text-fg">
                    <Ban className="h-3.5 w-3.5 text-muted" />
                    <span>{t.settings.blacklistLabel}</span>
                    <span className="tnum rounded-badge bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted">
                      {settings.blacklist_tags.length}
                    </span>
                    {blacklistSyncState === "synced" && (
                      <span className="rounded-badge bg-ok/15 px-1.5 py-0.5 text-[10.5px] font-medium text-ok">
                        {t.blacklist.scopeAccount}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-faint">
                    {t.settings.blacklistManageHint}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSection("blacklist")}
                  className="flex h-8 shrink-0 items-center gap-1.5 rounded-ctl bg-raised px-3 text-[12px] font-medium text-fg transition-colors hover:bg-hover"
                >
                  <span>{t.settings.openBlacklist}</span>
                  <ArrowRight className="h-3.5 w-3.5 text-muted" />
                </button>
              </div>
            </div>
          </section>

          {/* Video Player */}
          <section className="rounded-card border border-line bg-panel p-4">
            <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-fg">
              <Play className="h-4 w-4 text-muted" />
              <span>{t.settings.video}</span>
            </div>
            <div className="space-y-3">
              <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px] text-fg">
                <input
                  type="checkbox"
                  checked={draft.video_muted_default}
                  onChange={(e) => setDraft({ ...draft, video_muted_default: e.target.checked })}
                  className="h-4 w-4 accent-fg"
                />
                <span>{t.settings.videoMuted}</span>
              </label>

              {!mobileNative && (
                <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px] text-fg">
                  <input
                    type="checkbox"
                    checked={draft.hover_video_preview}
                    onChange={(e) => setDraft({ ...draft, hover_video_preview: e.target.checked })}
                    className="h-4 w-4 accent-fg"
                  />
                  <span>{t.settings.hoverPreview}</span>
                </label>
              )}

              <div className="max-w-xs">
                <label className="mb-1 block text-[11.5px] text-muted">
                  {t.settings.videoAutoSkip}
                </label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={videoSkipInput}
                  onChange={(e) => setVideoSkipInput(e.target.value)}
                  onBlur={() => {
                    const clamped = normalizeVideoSkip(videoSkipInput);
                    setVideoSkipInput(String(clamped));
                    setDraft((d) => ({ ...d, video_auto_skip_secs: clamped }));
                  }}
                  className="tnum h-8 w-28 rounded-ctl border border-line bg-canvas px-3 font-mono text-[12px] text-fg focus:border-line-strong"
                />
              </div>
            </div>
          </section>

          {/* Downloads */}
          <section className="rounded-card border border-line bg-panel p-4">
            <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-fg">
              <Check className="h-4 w-4 text-muted" />
              <span>{t.settings.downloads}</span>
            </div>
            <div className="space-y-3">
              {mobileNative ? (
                <p className="rounded-ctl border border-line bg-canvas px-3 py-2.5 text-[12px] leading-relaxed text-muted">
                  {t.settings.mobileDownloadsHint}
                </p>
              ) : (
                <div>
                  <label className="mb-1 block text-[11.5px] text-muted">
                    {t.settings.downloadDir}
                  </label>
                  <div className="flex gap-2">
                    <input
                      value={draft.download_dir}
                      onChange={(e) => setDraft({ ...draft, download_dir: e.target.value })}
                      className="h-9 flex-1 rounded-ctl border border-line bg-canvas px-3 font-mono text-[12px] text-fg focus:border-line-strong"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const picked = await api.pickFolder(draft.download_dir || undefined);
                        if (picked) setDraft({ ...draft, download_dir: picked });
                      }}
                      className="flex h-9 items-center gap-1.5 rounded-ctl bg-raised px-3 text-[12px] font-medium text-fg hover:bg-hover"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-muted" />
                      <span>{t.settings.chooseFolder}</span>
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block text-[11.5px] text-muted">
                  {t.settings.filenameTemplate}
                </label>
                <input
                  value={draft.filename_template}
                  onChange={(e) => setDraft({ ...draft, filename_template: e.target.value })}
                  className="h-9 w-full rounded-ctl border border-line bg-canvas px-3 font-mono text-[12px] text-fg focus:border-line-strong"
                />
                <p className="mt-1 font-mono text-[11px] text-faint">{t.settings.filenameVars}</p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11.5px] text-muted">
                    {t.settings.concurrency}:{" "}
                    <strong className="tnum text-fg">{draft.download_concurrency}</strong>
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={6}
                    value={draft.download_concurrency}
                    onChange={(e) =>
                      setDraft({ ...draft, download_concurrency: Number(e.target.value) })
                    }
                    className="mt-1.5 w-full accent-fg"
                  />
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px] text-fg">
                  <input
                    type="checkbox"
                    checked={draft.md5_dedup}
                    onChange={(e) => setDraft({ ...draft, md5_dedup: e.target.checked })}
                    className="h-4 w-4 accent-fg"
                  />
                  <span>{t.settings.md5Dedup}</span>
                </label>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
