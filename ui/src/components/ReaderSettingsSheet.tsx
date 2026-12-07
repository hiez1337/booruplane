import { BookOpen, ScrollText, X } from "lucide-react";
import type { CSSProperties } from "react";
import { getDict } from "../i18n";
import { isMobilePlatform } from "../lib/platform";
import type {
  LanguageCode,
  ReaderBgMode,
  ReaderDirection,
  ReaderFitMode,
  ReaderPreloadCount,
  ReaderPrefs,
  ReaderViewMode,
  ReaderWebGap,
} from "../types";

function ToggleRow({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label
      className={`flex min-h-[40px] cursor-pointer items-center justify-between gap-3 rounded-ctl bg-canvas px-3 py-2 text-[12.5px] ${
        disabled ? "pointer-events-none opacity-45" : "text-fg hover:bg-raised"
      }`}
    >
      <span className="leading-snug">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 shrink-0 accent-accent"
      />
    </label>
  );
}

export function ReaderSettingsSheet({
  open,
  onClose,
  prefs,
  onUpdate,
  language,
  isMobileLayout,
}: {
  open: boolean;
  onClose: () => void;
  prefs: ReaderPrefs;
  onUpdate: (patch: Partial<ReaderPrefs>) => void;
  language: LanguageCode;
  isMobileLayout: boolean;
}) {
  if (!open) return null;
  const t = getDict(language);
  const showMobileHardwareOptions = isMobileLayout || isMobilePlatform();

  const modes: { id: ReaderViewMode; label: string; icon: typeof BookOpen }[] = [
    { id: "paged", label: t.lightbox.modePaged, icon: BookOpen },
    { id: "web", label: t.lightbox.modeWeb, icon: ScrollText },
  ];

  const directions: { id: ReaderDirection; label: string }[] = [
    { id: "ltr", label: t.lightbox.dirLtr },
    { id: "rtl", label: t.lightbox.dirRtl },
  ];

  const fits: { id: ReaderFitMode; label: string }[] = [
    { id: "contain", label: t.lightbox.fitContain },
    { id: "width", label: t.lightbox.fitWidth },
    { id: "height", label: t.lightbox.fitHeight },
    { id: "original", label: t.lightbox.fitOriginal },
  ];

  const gaps: { id: ReaderWebGap; label: string }[] = [
    { id: "none", label: t.lightbox.webGapNone },
    { id: "compact", label: t.lightbox.webGapCompact },
  ];

  const bgs: { id: ReaderBgMode; label: string; swatch: string }[] = [
    { id: "amoled", label: t.lightbox.bgAmoled, swatch: "bg-black border-white/25" },
    { id: "theme", label: t.lightbox.bgTheme, swatch: "bg-bg border-line-strong" },
    { id: "gray", label: t.lightbox.bgGray, swatch: "bg-[#1c1d21] border-white/20" },
  ];

  const preloadOptions: { value: ReaderPreloadCount; label: string }[] = [
    { value: 0, label: t.lightbox.preloadOff },
    { value: 3, label: "3" },
    { value: 5, label: "5" },
    { value: 10, label: "10" },
  ];

  const widthMin = isMobileLayout ? 75 : 35;
  const widthMax = 100;
  const widthVal = isMobileLayout ? prefs.webWidthPctMobile : prefs.webWidthPctDesktop;
  const widthSliderStyle = {
    "--attr-min": widthMin,
    "--attr-max": widthMax,
    "--control-value": widthVal,
  } as CSSProperties;

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center sm:justify-end sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={t.lightbox.readerSettings}
        onClick={(e) => e.stopPropagation()}
        style={
          isMobileLayout
            ? {
                paddingBottom: "max(0.75rem, var(--safe-bottom))",
                paddingLeft: "var(--safe-left)",
                paddingRight: "var(--safe-right)",
              }
            : undefined
        }
        className={
          isMobileLayout
            ? "flex max-h-[82dvh] w-full flex-col rounded-t-modal border-t border-line-strong bg-panel shadow-pop"
            : "flex max-h-[84dvh] w-[360px] flex-col rounded-modal border border-line-strong bg-panel shadow-pop"
        }
      >
        {isMobileLayout && (
          <div className="flex justify-center pt-2">
            <span className="h-1 w-10 rounded-full bg-line-strong" />
          </div>
        )}

        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <h3 className="text-[13.5px] font-semibold text-fg">{t.lightbox.readerSettings}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.topbar.close}
            className="flex h-8 w-8 items-center justify-center rounded-ctl text-muted hover:bg-raised hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {/* Reading Mode */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-faint">
              {t.lightbox.readingMode}
            </div>
            <div className="grid grid-cols-2 gap-1.5 rounded-ctl bg-canvas p-1">
              {modes.map((m) => {
                const Icon = m.icon;
                const active = prefs.mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onUpdate({ mode: m.id })}
                    className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-pill px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                      active ? "bg-accent text-accent-fg" : "text-muted hover:text-fg"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {prefs.mode === "paged" ? (
            <>
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium uppercase tracking-wider text-faint">
                  {t.lightbox.direction}
                </div>
                <div className="grid grid-cols-2 gap-1.5 rounded-ctl bg-canvas p-1">
                  {directions.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => onUpdate({ direction: d.id })}
                      className={`min-h-[36px] rounded-pill px-2 py-1 text-[12px] font-medium transition-colors ${
                        prefs.direction === d.id
                          ? "bg-active text-fg"
                          : "text-muted hover:text-fg"
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-medium uppercase tracking-wider text-faint">
                  {t.lightbox.fitMode}
                </div>
                <div className="grid grid-cols-2 gap-1.5 rounded-ctl bg-canvas p-1">
                  {fits.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onUpdate({ fit: f.id })}
                      className={`min-h-[34px] rounded-pill px-2 py-1 text-[12px] font-medium transition-colors ${
                        prefs.fit === f.id ? "bg-active text-fg" : "text-muted hover:text-fg"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-faint">
                {t.lightbox.webGapLabel}
              </div>
              <div className="grid grid-cols-2 gap-1.5 rounded-ctl bg-canvas p-1">
                {gaps.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => onUpdate({ webGap: g.id })}
                    className={`min-h-[36px] rounded-pill px-2 py-1 text-[12px] font-medium transition-colors ${
                      prefs.webGap === g.id ? "bg-active text-fg" : "text-muted hover:text-fg"
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Smooth Webtoon & Tall Strip Column Width Slider (separate PC & Mobile ranges) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-faint">
              <span>{t.lightbox.webWidthLabel}</span>
              <span className="tnum font-mono text-[12px] text-fg">{widthVal}%</span>
            </div>
            <div className="rounded-ctl bg-canvas px-3 py-1">
              <input
                type="range"
                min={widthMin}
                max={widthMax}
                step={5}
                value={widthVal}
                aria-label={t.lightbox.webWidthLabel}
                aria-valuetext={`${widthVal}%`}
                style={widthSliderStyle}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (!Number.isFinite(v)) return;
                  if (isMobileLayout) onUpdate({ webWidthPctMobile: v });
                  else onUpdate({ webWidthPctDesktop: v });
                }}
                className="bp-reader-slider"
              />
            </div>
          </div>

          {/* Preload Ahead Count (0 / 3 / 5 / 10) */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-faint">
              {t.lightbox.preloadLabel}
            </div>
            <div className="grid grid-cols-4 gap-1 rounded-ctl bg-canvas p-1">
              {preloadOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onUpdate({ preloadAhead: opt.value })}
                  className={`tnum min-h-[34px] rounded-pill px-2 py-1 font-mono text-[12px] font-medium transition-colors ${
                    prefs.preloadAhead === opt.value
                      ? "bg-active text-fg"
                      : "text-muted hover:text-fg"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Default Quality */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-faint">
              {t.lightbox.qualityLabel}
            </div>
            <div className="grid grid-cols-2 gap-1.5 rounded-ctl bg-canvas p-1">
              <button
                type="button"
                onClick={() => onUpdate({ defaultOriginal: false })}
                className={`min-h-[36px] rounded-pill px-2 py-1 text-[12px] font-medium transition-colors ${
                  !prefs.defaultOriginal ? "bg-active text-fg" : "text-muted hover:text-fg"
                }`}
              >
                {t.lightbox.sample}
              </button>
              <button
                type="button"
                onClick={() => onUpdate({ defaultOriginal: true })}
                className={`min-h-[36px] rounded-pill px-2 py-1 text-[12px] font-medium transition-colors ${
                  prefs.defaultOriginal ? "bg-active text-fg" : "text-muted hover:text-fg"
                }`}
              >
                {t.lightbox.original}
              </button>
            </div>
          </div>

          {/* Background */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-faint">
              {t.lightbox.bgLabel}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {bgs.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onUpdate({ bg: b.id })}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-ctl px-2 py-1.5 text-[11.5px] font-medium transition-colors ${
                    prefs.bg === b.id
                      ? "bg-active text-fg ring-1 ring-line-strong"
                      : "bg-canvas text-muted hover:bg-raised hover:text-fg"
                  }`}
                >
                  <span className={`h-3 w-3 shrink-0 rounded-full border ${b.swatch}`} />
                  <span className="truncate">{b.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Behavior & Hardware Toggles */}
          <div className="space-y-1.5">
            {prefs.mode === "paged" && (
              <ToggleRow
                label={t.lightbox.tapZonesLabel}
                checked={prefs.tapZones}
                onChange={(tapZones) => onUpdate({ tapZones })}
              />
            )}
            <ToggleRow
              label={t.lightbox.autoHideChromeLabel}
              checked={prefs.autoHideChromeOnTurn}
              onChange={(autoHideChromeOnTurn) => onUpdate({ autoHideChromeOnTurn })}
            />
            {showMobileHardwareOptions && (
              <>
                <ToggleRow
                  label={t.lightbox.hideSystemBarsLabel}
                  checked={prefs.hideSystemBars}
                  onChange={(hideSystemBars) => onUpdate({ hideSystemBars })}
                />
                <ToggleRow
                  label={t.lightbox.volumeKeysLabel}
                  checked={prefs.volumeKeys}
                  onChange={(volumeKeys) => onUpdate({ volumeKeys })}
                />
                {prefs.volumeKeys && (
                  <ToggleRow
                    label={t.lightbox.volumeKeysReverseLabel}
                    checked={prefs.volumeKeysReverse}
                    onChange={(volumeKeysReverse) => onUpdate({ volumeKeysReverse })}
                  />
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
