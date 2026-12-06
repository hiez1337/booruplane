import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Download,
  Film,
  KeyRound,
  Search,
  X,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import { useAppStore } from "../store";
import { ModalDialog } from "./ModalDialog";

export const ONBOARDING_DISMISSED_KEY = "bp:onboarding-dismissed";

export function isOnboardingDismissed(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDING_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setOnboardingDismissed(dismissed: boolean) {
  try {
    if (dismissed) {
      window.localStorage.setItem(ONBOARDING_DISMISSED_KEY, "1");
    } else {
      window.localStorage.removeItem(ONBOARDING_DISMISSED_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function OnboardingModal() {
  const { open, setOnboardingOpen, setAuthModalOpen, language } = useAppStore(
    useShallow((s) => ({
      open: s.onboardingOpen,
      setOnboardingOpen: s.setOnboardingOpen,
      setAuthModalOpen: s.setAuthModalOpen,
      language: s.settings.language,
    }))
  );

  const t = getDict(language);
  const titleId = useId();
  const [step, setStep] = useState(0);
  const [dontShowAgain, setDontShowAgain] = useState(false);
  const [checkboxTouched, setCheckboxTouched] = useState(false);

  const steps = [
    {
      icon: KeyRound,
      title: t.onboarding.step1Title,
      body: t.onboarding.step1Body,
      items: t.onboarding.step1Items,
      showAuthActions: true,
    },
    {
      icon: Search,
      title: t.onboarding.step2Title,
      body: t.onboarding.step2Body,
      items: t.onboarding.step2Items,
      showAuthActions: false,
    },
    {
      icon: Film,
      title: t.onboarding.step3Title,
      body: t.onboarding.step3Body,
      items: t.onboarding.step3Items,
      showAuthActions: false,
    },
    {
      icon: Download,
      title: t.onboarding.step4Title,
      body: t.onboarding.step4Body,
      items: t.onboarding.step4Items,
      showAuthActions: false,
    },
  ];

  const isLast = step === steps.length - 1;
  const current = steps[step];
  const StepIcon = current.icon;

  useEffect(() => {
    if (open) {
      setStep(0);
      setDontShowAgain(isOnboardingDismissed());
      setCheckboxTouched(false);
    }
  }, [open]);

  const finish = (forceDismiss?: boolean) => {
    const shouldDismiss = forceDismiss ?? dontShowAgain;
    setOnboardingDismissed(shouldDismiss);
    setOnboardingOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        if (step < steps.length - 1) setStep((s) => s + 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (step > 0) setStep((s) => s - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, step, steps.length]);

  return (
    <ModalDialog
      open={open}
      onClose={() => finish(dontShowAgain)}
      labelledBy={titleId}
      className="w-[560px]"
    >
      <div className="overflow-hidden rounded-modal border border-line-strong bg-panel shadow-pop">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-ctl bg-raised text-fg">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <h2 id={titleId} className="text-[13.5px] font-semibold text-fg">
                {t.onboarding.title}
              </h2>
              <p className="tnum font-mono text-[11px] text-faint">
                {t.onboarding.stepCounter
                  .replace("{cur}", String(step + 1))
                  .replace("{total}", String(steps.length))}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => finish(dontShowAgain)}
            aria-label={t.topbar.close}
            className="rounded-badge p-1 text-muted hover:bg-hover hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step progress bar */}
        <div className="grid grid-cols-4 gap-1.5 px-5 pt-4">
          {steps.map((s, idx) => (
            <button
              key={s.title}
              type="button"
              onClick={() => setStep(idx)}
              aria-label={s.title}
              className={`h-1 rounded-full transition-colors ${
                idx <= step ? "bg-fg" : "bg-active hover:bg-faint"
              }`}
            />
          ))}
        </div>

        {/* Step content */}
        <div className="space-y-4 px-5 py-5">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl bg-raised text-fg">
              <StepIcon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[14.5px] font-semibold text-fg">{current.title}</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{current.body}</p>
            </div>
          </div>

          <ul className="space-y-2 rounded-card border border-line bg-canvas p-3.5">
            {current.items.map((item) => (
              <li key={item.keyLabel + item.text} className="flex items-start gap-2.5 text-[12px]">
                <span className="mt-0.5 shrink-0 rounded-badge bg-raised px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-fg">
                  {item.keyLabel}
                </span>
                <span className="leading-relaxed text-muted">{item.text}</span>
              </li>
            ))}
          </ul>

          {current.showAuthActions && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => void api.openLoginWindow(false)}
                className="flex h-8 items-center gap-1.5 rounded-ctl bg-accent px-3 text-[12px] font-semibold text-accent-fg hover:opacity-90"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{t.onboarding.openLoginNow}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOnboardingOpen(false);
                  setAuthModalOpen(true);
                }}
                className="h-8 rounded-ctl bg-raised px-3 text-[12px] font-medium text-fg hover:bg-hover"
              >
                {t.feed.enterManually}
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-canvas/60 px-5 py-3">
          <label className="flex cursor-pointer items-center gap-2 text-[12px] text-muted hover:text-fg">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => {
                setCheckboxTouched(true);
                setDontShowAgain(e.target.checked);
              }}
              className="h-3.5 w-3.5 accent-fg"
            />
            <span>{t.onboarding.dontShowAgain}</span>
          </label>

          <div className="flex items-center gap-1.5">
            {step > 0 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                className="flex h-8 items-center gap-1 rounded-ctl bg-raised px-3 text-[12px] font-medium text-fg hover:bg-hover"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{t.onboarding.back}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => finish(dontShowAgain)}
                className="h-8 rounded-ctl px-2.5 text-[12px] text-muted hover:bg-hover hover:text-fg"
              >
                {t.onboarding.skip}
              </button>
            )}

            {isLast ? (
              <button
                type="button"
                onClick={() => finish(checkboxTouched ? dontShowAgain : true)}
                className="flex h-8 items-center gap-1 rounded-ctl bg-accent px-3.5 text-[12px] font-semibold text-accent-fg hover:opacity-90"
              >
                <span>{t.onboarding.finish}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(steps.length - 1, s + 1))}
                className="flex h-8 items-center gap-1 rounded-ctl bg-accent px-3.5 text-[12px] font-semibold text-accent-fg hover:opacity-90"
              >
                <span>{t.onboarding.next}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
