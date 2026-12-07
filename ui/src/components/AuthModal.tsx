import {
  CheckCircle2,
  Cookie,
  ExternalLink,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useId, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import { useAppStore } from "../store";
import { ModalDialog } from "./ModalDialog";

export function AuthModal() {
  const {
    authModalOpen,
    setAuthModalOpen,
    activeSite,
    authStatus,
    secretsPath,
    refreshAuthStatus,
    runSearch,
    showToast,
    language,
  } = useAppStore(
    useShallow((s) => ({
      authModalOpen: s.authModalOpen,
      setAuthModalOpen: s.setAuthModalOpen,
      activeSite: s.activeSite,
      authStatus: s.authStatus,
      secretsPath: s.secretsPath,
      refreshAuthStatus: s.refreshAuthStatus,
      runSearch: s.runSearch,
      showToast: s.showToast,
      language: s.settings.language,
    }))
  );

  const t = getDict(language);
  const titleId = useId();
  const [tab, setTab] = useState<"browser" | "manual">("browser");
  const [credString, setCredString] = useState("");
  const [userId, setUserId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [cookies, setCookies] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSaveManual = async () => {
    const trimmedCred = credString.trim();
    const trimmedKey = apiKey.trim();
    const trimmedUid = userId.trim();
    const trimmedCookies = cookies.trim();

    if (!trimmedCred && !trimmedKey && !trimmedUid && !trimmedCookies) {
      showToast(t.auth.emptyInputWarn, "warn");
      return;
    }

    const hasEmptyApiKeyParam =
      /(?:^|[?&])api_key=(?:&|$)/i.test(trimmedCred) && !trimmedKey;

    setBusy(true);
    try {
      await api.saveManualCredentials({
        site: activeSite,
        credentialString: trimmedCred || undefined,
        apiKey: trimmedKey || undefined,
        userId: trimmedUid || undefined,
        cookies: trimmedCookies || undefined,
      });
      setCredString("");
      setApiKey("");
      setUserId("");
      setCookies("");
      await refreshAuthStatus();
      showToast(hasEmptyApiKeyParam ? t.auth.emptyKeyWarn : t.auth.savedToast, hasEmptyApiKeyParam ? "warn" : "ok");
      if (!hasEmptyApiKeyParam) {
        void runSearch();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    setBusy(true);
    try {
      await api.clearCredentials(activeSite);
      await refreshAuthStatus();
      showToast(t.auth.clearedToast, "warn");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSyncCookies = async () => {
    setBusy(true);
    try {
      await api.syncLoginWindowCookies();
      await refreshAuthStatus();
      showToast(t.auth.savedToast, "ok");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "warn");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      open={authModalOpen}
      onClose={() => setAuthModalOpen(false)}
      labelledBy={titleId}
      className="w-full max-w-[560px]"
    >
      <div className="max-h-[90dvh] overflow-y-auto rounded-modal border border-line-strong bg-panel shadow-pop">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-ctl bg-raised text-fg">
              <ShieldCheck className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 id={titleId} className="text-[14.5px] font-semibold text-fg">
                {t.auth.title}
              </h2>
              <p className="text-[12px] text-faint">{t.auth.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAuthModalOpen(false)}
            className="rounded-badge p-1 text-muted hover:bg-raised hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Current Auth Status Strip */}
        <div className="grid grid-cols-1 gap-2 border-b border-line bg-canvas/60 px-5 py-3 text-[12px] sm:grid-cols-3">
          <div className="rounded-ctl bg-panel p-2">
            <div className="text-[11px] text-faint">{t.auth.statusApiKey}</div>
            <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[12px]">
              <CheckCircle2
                className={`h-3.5 w-3.5 shrink-0 ${
                  authStatus?.has_api_key ? "text-ok" : "text-faint/40"
                }`}
              />
              <span className="truncate text-fg">
                {authStatus?.masked_api_key ?? t.auth.missing}
              </span>
            </div>
          </div>
          <div className="rounded-ctl bg-panel p-2">
            <div className="text-[11px] text-faint">{t.auth.statusUserId}</div>
            <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[12px]">
              <CheckCircle2
                className={`h-3.5 w-3.5 shrink-0 ${
                  authStatus?.user_id ? "text-ok" : "text-faint/40"
                }`}
              />
              <span className="truncate text-fg">{authStatus?.user_id ?? t.auth.missing}</span>
            </div>
          </div>
          <div className="rounded-ctl bg-panel p-2">
            <div className="text-[11px] text-faint">{t.auth.statusCookies}</div>
            <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[12px]">
              <Cookie
                className={`h-3.5 w-3.5 shrink-0 ${
                  authStatus?.has_cookies ? "text-ok" : "text-faint/40"
                }`}
              />
              <span className="truncate text-fg">
                {authStatus?.has_cookies
                  ? `${authStatus.cookie_names.length} cookies`
                  : t.auth.missing}
              </span>
            </div>
          </div>
        </div>

        {/* Mode Tabs */}
        <div className="flex gap-1 border-b border-line px-5 py-2">
          <button
            type="button"
            onClick={() => setTab("browser")}
            className={`rounded-ctl px-3 py-1.5 text-[12px] font-medium transition-colors ${
              tab === "browser" ? "bg-active text-fg" : "text-muted hover:bg-raised hover:text-fg"
            }`}
          >
            {t.auth.tabBrowser}
          </button>
          <button
            type="button"
            onClick={() => setTab("manual")}
            className={`rounded-ctl px-3 py-1.5 text-[12px] font-medium transition-colors ${
              tab === "manual" ? "bg-active text-fg" : "text-muted hover:bg-raised hover:text-fg"
            }`}
          >
            {t.auth.tabManual}
          </button>
        </div>

        <div className="space-y-4 p-5">
          {tab === "browser" ? (
            <>
              <p className="text-[12.5px] leading-relaxed text-muted">{t.auth.browserInfo}</p>
              <div className="rounded-ctl border border-warn/25 bg-warn/10 px-3 py-2 text-[12px] text-warn">
                {t.auth.browserKeyHint}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void api.openLoginWindow(false)}
                  className="flex items-center gap-1.5 rounded-ctl bg-accent px-3.5 py-2 text-[12.5px] font-semibold text-accent-fg hover:opacity-90"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {t.auth.openLogin}
                </button>
                <button
                  type="button"
                  onClick={() => void api.openLoginWindow(true)}
                  className="flex items-center gap-1.5 rounded-ctl bg-raised px-3 py-2 text-[12.5px] font-medium text-fg hover:bg-hover"
                >
                  <KeyRound className="h-3.5 w-3.5 text-muted" />
                  {t.auth.openOptions}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSyncCookies()}
                  className="flex items-center gap-1.5 rounded-ctl bg-raised px-3 py-2 text-[12.5px] font-medium text-muted hover:bg-hover hover:text-fg disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                  {t.auth.syncCookies}
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[11.5px] font-medium text-muted">
                  {t.auth.pasteCredsLabel}
                </label>
                <input
                  value={credString}
                  onChange={(e) => setCredString(e.target.value)}
                  placeholder={t.auth.pasteCredsPlaceholder}
                  className="w-full rounded-ctl border border-line bg-canvas px-3 py-2 font-mono text-[12px] text-fg placeholder:text-faint focus:border-line-strong"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11.5px] font-medium text-muted">
                    {t.auth.userIdLabel}
                  </label>
                  <input
                    value={userId}
                    onChange={(e) => setUserId(e.target.value)}
                    placeholder={authStatus?.user_id ?? "123456"}
                    className="w-full rounded-ctl border border-line bg-canvas px-3 py-2 font-mono text-[12px] text-fg placeholder:text-faint focus:border-line-strong"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11.5px] font-medium text-muted">
                    {t.auth.apiKeyLabel}
                  </label>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={authStatus?.masked_api_key ?? "••••••••"}
                    className="w-full rounded-ctl border border-line bg-canvas px-3 py-2 font-mono text-[12px] text-fg placeholder:text-faint focus:border-line-strong"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11.5px] font-medium text-muted">
                  {t.auth.cookiesLabel}
                </label>
                <textarea
                  rows={2}
                  value={cookies}
                  onChange={(e) => setCookies(e.target.value)}
                  placeholder={t.auth.cookiesPlaceholder}
                  className="w-full resize-none rounded-ctl border border-line bg-canvas px-3 py-2 font-mono text-[11.5px] text-fg placeholder:text-faint focus:border-line-strong"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveManual()}
                  className="rounded-ctl bg-accent px-4 py-1.5 text-[12.5px] font-semibold text-accent-fg hover:opacity-90 disabled:opacity-50"
                >
                  {t.auth.save}
                </button>
              </div>
            </div>
          )}

          {/* Footer: DPAPI path + Clear */}
          <div className="flex items-center justify-between gap-2 border-t border-line pt-3 text-[11px] text-faint">
            <span className="truncate font-mono" title={secretsPath}>
              {t.auth.storagePath}: {secretsPath}
            </span>
            {(authStatus?.has_api_key || authStatus?.has_cookies) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleClear()}
                className="flex shrink-0 items-center gap-1 rounded-badge px-2 py-1 text-danger hover:bg-danger/12"
              >
                <Trash2 className="h-3 w-3" />
                <span>{t.auth.clear}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
