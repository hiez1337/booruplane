import {
  AlertTriangle,
  Ban,
  Check,
  Cloud,
  CloudDownload,
  CloudOff,
  CloudUpload,
  Copy,
  KeyRound,
  Layers,
  Loader2,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import {
  classifyBlacklistRule,
  isComboRule,
  normalizeBlacklistRule,
  parseBulkBlacklistInput,
  splitBlacklistRuleTokens,
} from "../lib/blacklist";
import { useAppStore } from "../store";
import type { TagCategory, TagSuggestion } from "../types";

type FilterKind = "all" | "tag" | "combo" | "meta";

function tagCategoryColor(cat: TagCategory): string {
  switch (cat) {
    case "artist":
      return "text-tag-artist";
    case "character":
      return "text-tag-character";
    case "copyright":
      return "text-tag-copyright";
    case "meta":
      return "text-tag-meta";
    default:
      return "text-tag-general";
  }
}

export function BlacklistView() {
  const {
    activeSite,
    blacklistTags,
    language,
    authStatus,
    syncState,
    syncMessage,
    syncedAt,
    unsynced,
    updateBlacklistTags,
    pullAccountOptions,
    pushBlacklistToAccount,
    setAuthModalOpen,
    showToast,
  } = useAppStore(
    useShallow((s) => ({
      activeSite: s.activeSite,
      blacklistTags: s.settings.blacklist_tags,
      language: s.settings.language,
      authStatus: s.authStatus,
      syncState: s.blacklistSyncState,
      syncMessage: s.blacklistSyncMessage,
      syncedAt: s.blacklistSyncedAt,
      unsynced: s.blacklistUnsynced,
      updateBlacklistTags: s.updateBlacklistTags,
      pullAccountOptions: s.pullAccountOptions,
      pushBlacklistToAccount: s.pushBlacklistToAccount,
      setAuthModalOpen: s.setAuthModalOpen,
      showToast: s.showToast,
    }))
  );

  const t = getDict(language);
  const tb = t.blacklist;

  const [addInput, setAddInput] = useState("");
  const [addMode, setAddMode] = useState<"single" | "combo">("single");
  const [searchQuery, setSearchQuery] = useState("");
  const [filterKind, setFilterKind] = useState<FilterKind>("all");

  const [editingRule, setEditingRule] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const [suggestions, setSuggestions] = useState<TagSuggestion[]>([]);
  const [acOpen, setAcOpen] = useState(false);
  const [acIndex, setAcIndex] = useState(0);
  const addInputRef = useRef<HTMLInputElement>(null);
  const acRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const match = /(?:^|\s)([^\s]+)$/.exec(addInput);
    const token = match?.[1] ?? "";
    const bare = token.replace(/^-+/, "");
    if (!acOpen || token === "+" || bare.length < 2 || bare.includes(":")) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api
        .autocompleteTags(activeSite, token)
        .then((list) => {
          if (!cancelled) {
            setSuggestions(list.slice(0, 10));
            setAcIndex(0);
          }
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [addInput, activeSite, acOpen]);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (
        acRef.current &&
        !acRef.current.contains(e.target as Node) &&
        e.target !== addInputRef.current
      ) {
        setAcOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, []);

  const { stats, singleRankMap } = useMemo(() => {
    let singleCount = 0;
    let comboCount = 0;
    let metaCount = 0;
    const ranks = new Map<string, number>();
    for (const r of blacklistTags) {
      const k = classifyBlacklistRule(r);
      if (k === "combo") comboCount++;
      else if (k === "rating" || k === "user") {
        metaCount++;
        singleCount++;
        ranks.set(r, singleCount);
      } else {
        singleCount++;
        ranks.set(r, singleCount);
      }
    }
    return {
      stats: { total: blacklistTags.length, singleCount, comboCount, metaCount },
      singleRankMap: ranks,
    };
  }, [blacklistTags]);

  const visibleRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return blacklistTags.filter((rule) => {
      if (filterKind !== "all") {
        const k = classifyBlacklistRule(rule);
        if (filterKind === "tag" && k !== "tag") return false;
        if (filterKind === "combo" && k !== "combo") return false;
        if (filterKind === "meta" && k !== "rating" && k !== "user") return false;
      }
      if (q && !rule.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [blacklistTags, searchQuery, filterKind]);

  const applySuggestion = (sug: TagSuggestion) => {
    const replaced = addInput.replace(/([^\s]+)$/, () =>
      addMode === "combo" ? `${sug.value} + ` : `${sug.value} `
    );
    setAddInput(replaced);
    setSuggestions([]);
    setAcOpen(false);
    addInputRef.current?.focus();
  };

  const handleAdd = async () => {
    const raw = addInput.trim();
    if (!raw) return;
    const parsed = parseBulkBlacklistInput(raw, addMode === "combo");
    if (parsed.length === 0) return;

    const existingSet = new Set(blacklistTags.map((r) => normalizeBlacklistRule(r)));
    const fresh = parsed.filter((r) => !existingSet.has(r));
    if (fresh.length === 0) {
      showToast(tb.ruleDuplicate, "warn");
      return;
    }
    setAddInput("");
    setSuggestions([]);
    setAcOpen(false);
    await updateBlacklistTags([...blacklistTags, ...fresh], { syncRemote: true });
    showToast(
      fresh.length === 1 ? `${tb.ruleAdded}: ${fresh[0]}` : `${tb.rulesAdded}: ${fresh.length}`,
      "ok"
    );
  };

  const handleQuickAddRating = async (rule: string) => {
    const norm = normalizeBlacklistRule(rule);
    if (blacklistTags.some((r) => normalizeBlacklistRule(r) === norm)) {
      showToast(tb.ruleDuplicate, "warn");
      return;
    }
    await updateBlacklistTags([...blacklistTags, norm], { syncRemote: true });
    showToast(`${tb.ruleAdded}: ${norm}`, "ok");
  };

  const handleBulkImport = async () => {
    const parsed = parseBulkBlacklistInput(bulkText, false);
    if (parsed.length === 0) return;
    const existingSet = new Set(blacklistTags.map((r) => normalizeBlacklistRule(r)));
    const fresh = parsed.filter((r) => !existingSet.has(r));
    if (fresh.length === 0) {
      showToast(tb.ruleDuplicate, "warn");
      return;
    }
    setBulkText("");
    setBulkOpen(false);
    await updateBlacklistTags([...blacklistTags, ...fresh], { syncRemote: true });
    showToast(`${tb.rulesAdded}: ${fresh.length}`, "ok");
  };

  const startEdit = (rule: string) => {
    setEditingRule(rule);
    setEditDraft(rule);
  };

  const commitEdit = async () => {
    if (editingRule === null) return;
    const nextNorm = normalizeBlacklistRule(editDraft);
    const oldNorm = normalizeBlacklistRule(editingRule);
    if (!nextNorm || nextNorm === oldNorm) {
      setEditingRule(null);
      setEditDraft("");
      return;
    }
    if (
      nextNorm !== oldNorm &&
      blacklistTags.some((r) => normalizeBlacklistRule(r) === nextNorm)
    ) {
      showToast(tb.ruleDuplicate, "warn");
      return;
    }
    const nextList = blacklistTags.map((r) => (r === editingRule ? nextNorm : r));
    setEditingRule(null);
    setEditDraft("");
    await updateBlacklistTags(nextList, { syncRemote: true });
    showToast(tb.ruleUpdated, "ok");
  };

  const handleDelete = async (rule: string) => {
    const nextList = blacklistTags.filter((r) => r !== rule);
    if (editingRule === rule) setEditingRule(null);
    await updateBlacklistTags(nextList, { syncRemote: true });
    showToast(tb.ruleRemoved, "ok");
  };

  const handleClearAll = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 3500);
      return;
    }
    setConfirmClear(false);
    setEditingRule(null);
    await updateBlacklistTags([], { syncRemote: true });
    showToast(tb.clearedToast, "warn");
  };

  const isConnected = Boolean(authStatus?.has_cookies);
  const isSyncing = syncState === "syncing";

  const syncBadge = (() => {
    if (isSyncing) {
      return {
        label: tb.syncStatusSyncing,
        cls: "border-line-strong bg-raised text-muted",
        icon: <Loader2 className="h-3.5 w-3.5 animate-spin" />,
      };
    }
    if (!isConnected || syncState === "local_only") {
      return {
        label: tb.syncStatusLocal,
        cls: "border-line bg-raised text-muted",
        icon: <CloudOff className="h-3.5 w-3.5 text-faint" />,
      };
    }
    if (syncState === "cloudflare_required") {
      return {
        label: tb.syncStatusCloudflare,
        cls: "border-warn/35 bg-warn/10 text-warn",
        icon: <ShieldAlert className="h-3.5 w-3.5" />,
      };
    }
    if (syncState === "needs_auth") {
      return {
        label: tb.syncStatusNeedsAuth,
        cls: "border-warn/35 bg-warn/10 text-warn",
        icon: <KeyRound className="h-3.5 w-3.5" />,
      };
    }
    if (syncState === "failed") {
      return {
        label: tb.syncStatusFailed,
        cls: "border-danger/35 bg-danger/10 text-danger",
        icon: <AlertTriangle className="h-3.5 w-3.5" />,
      };
    }
    if (unsynced) {
      return {
        label: tb.syncStatusUnsynced,
        cls: "border-warn/35 bg-warn/10 text-warn",
        icon: <CloudUpload className="h-3.5 w-3.5" />,
      };
    }
    return {
      label: tb.syncStatusSynced,
      cls: "border-ok/30 bg-ok/10 text-ok",
      icon: <Cloud className="h-3.5 w-3.5" />,
    };
  })();

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl bg-raised text-danger">
            <Ban className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-[14px] font-semibold text-fg">{tb.title}</h1>
              <span className="tnum rounded-badge bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted">
                {stats.total}
              </span>
            </div>
            <p className="truncate text-[11.5px] text-faint">{tb.subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span
            title={syncMessage || syncBadge.label}
            className={`inline-flex h-8 items-center gap-1.5 rounded-ctl border px-2.5 text-[11.5px] font-medium ${syncBadge.cls}`}
          >
            {syncBadge.icon}
            <span>{syncBadge.label}</span>
            {syncedAt && syncState === "synced" && !unsynced && (
              <span className="tnum hidden font-mono text-[10.5px] opacity-75 sm:inline">
                · {new Date(syncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
            )}
          </span>

          {isConnected ? (
            <>
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void pullAccountOptions({ silent: false, mergeLocalCombos: true })}
                className="flex h-8 items-center gap-1.5 rounded-ctl bg-raised px-2.5 text-[12px] font-medium text-fg hover:bg-hover disabled:opacity-50"
              >
                <CloudDownload className="h-3.5 w-3.5 text-muted" />
                <span>{tb.pullFromAccount}</span>
              </button>
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void pushBlacklistToAccount()}
                className="flex h-8 items-center gap-1.5 rounded-ctl bg-accent px-3 text-[12px] font-semibold text-accent-fg hover:opacity-90 disabled:opacity-50"
              >
                <CloudUpload className="h-3.5 w-3.5" />
                <span>{tb.pushToAccount}</span>
              </button>
              {(syncState === "cloudflare_required" || syncState === "needs_auth") && (
                <button
                  type="button"
                  onClick={() => void api.openLoginWindow(true)}
                  className="flex h-8 items-center gap-1.5 rounded-ctl border border-warn/40 bg-warn/15 px-2.5 text-[12px] font-medium text-warn hover:bg-warn/25"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>{tb.verifyCloudflare}</span>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="flex h-8 items-center gap-1.5 rounded-ctl bg-accent px-3 text-[12px] font-semibold text-accent-fg hover:opacity-90"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{tb.connectAccount}</span>
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-4xl space-y-3.5 pb-8">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-panel px-3.5 py-2.5 text-[12px]">
            <div className="tnum flex flex-wrap items-center gap-3">
              <span className="text-muted">
                {tb.accountLimitLabel}:{" "}
                <strong
                  className={`font-mono ${stats.singleCount > 100 ? "text-warn" : "text-fg"}`}
                >
                  {stats.singleCount} / 100
                </strong>
              </span>
              <span className="h-3.5 w-px bg-line-strong" />
              <span className="text-muted">
                {tb.localCombosLabel}:{" "}
                <strong className="font-mono text-fg">{stats.comboCount}</strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-faint">{tb.quickRatings}:</span>
              {(["rating:safe", "rating:questionable", "rating:explicit"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => void handleQuickAddRating(r)}
                  className="rounded-pill bg-raised px-2 py-0.5 font-mono text-[11px] text-muted transition-colors hover:bg-hover hover:text-fg"
                >
                  + {r}
                </button>
              ))}
            </div>
          </div>

          {stats.singleCount > 100 && (
            <div className="flex items-center gap-2 rounded-ctl border border-warn/30 bg-warn/10 px-3 py-2 text-[12px] text-warn">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{tb.overLimitWarn}</span>
            </div>
          )}

          <section className="rounded-card border border-line bg-panel p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-ctl bg-canvas p-0.5 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setAddMode("single")}
                  className={`rounded-pill px-2.5 py-1 font-medium transition-colors ${
                    addMode === "single" ? "bg-active text-fg" : "text-muted hover:text-fg"
                  }`}
                >
                  {tb.modeSingle}
                </button>
                <button
                  type="button"
                  onClick={() => setAddMode("combo")}
                  className={`flex items-center gap-1 rounded-pill px-2.5 py-1 font-medium transition-colors ${
                    addMode === "combo" ? "bg-active text-fg" : "text-muted hover:text-fg"
                  }`}
                >
                  <Layers className="h-3 w-3" />
                  <span>{tb.modeCombo}</span>
                </button>
              </div>

              <div className="relative min-w-[240px] flex-1">
                <input
                  ref={addInputRef}
                  value={addInput}
                  onFocus={() => setAcOpen(true)}
                  onChange={(e) => {
                    setAddInput(e.target.value);
                    setAcOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (acOpen && suggestions.length > 0) {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setAcIndex((i) => (i + 1) % suggestions.length);
                        return;
                      }
                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setAcIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
                        return;
                      }
                      if (e.key === "Tab") {
                        e.preventDefault();
                        applySuggestion(suggestions[acIndex] ?? suggestions[0]);
                        return;
                      }
                    }
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleAdd();
                    } else if (e.key === "Escape") {
                      setAcOpen(false);
                    }
                  }}
                  placeholder={
                    addMode === "combo" ? tb.addComboPlaceholder : tb.addSinglePlaceholder
                  }
                  className="h-9 w-full rounded-ctl border border-line bg-canvas px-3 font-mono text-[12px] text-fg placeholder:font-sans placeholder:text-faint focus:border-line-strong"
                />

                {acOpen && suggestions.length > 0 && (
                  <div
                    ref={acRef}
                    role="listbox"
                    className="absolute left-0 right-0 top-[40px] z-40 max-h-[260px] overflow-y-auto rounded-card border border-line-strong bg-panel p-1.5 shadow-pop"
                  >
                    {suggestions.map((sug, idx) => (
                      <button
                        key={sug.value}
                        type="button"
                        role="option"
                        aria-selected={idx === acIndex}
                        onMouseEnter={() => setAcIndex(idx)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          applySuggestion(sug);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-ctl px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                          idx === acIndex ? "bg-hover text-fg" : "text-fg/90 hover:bg-hover/60"
                        }`}
                      >
                        <span className={`truncate font-mono ${tagCategoryColor(sug.category)}`}>
                          {sug.value}
                        </span>
                        <span className="tnum shrink-0 font-mono text-[11px] text-faint">
                          {sug.count !== null ? sug.count.toLocaleString() : sug.category}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleAdd()}
                disabled={!addInput.trim()}
                className="flex h-9 items-center gap-1.5 rounded-ctl bg-accent px-3.5 text-[12px] font-semibold text-accent-fg hover:opacity-90 disabled:opacity-45"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{tb.addBtn}</span>
              </button>

              <button
                type="button"
                onClick={() => setBulkOpen((v) => !v)}
                className={`flex h-9 items-center gap-1.5 rounded-ctl px-3 text-[12px] font-medium transition-colors ${
                  bulkOpen ? "bg-active text-fg" : "bg-raised text-muted hover:bg-hover hover:text-fg"
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{tb.bulkToggle}</span>
              </button>
            </div>

            {addMode === "combo" && (
              <p className="mt-2 text-[11.5px] text-faint">{tb.comboHint}</p>
            )}

            {bulkOpen && (
              <div className="mt-3 space-y-2 border-t border-line pt-3">
                <textarea
                  rows={4}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={tb.bulkPlaceholder}
                  className="w-full rounded-ctl border border-line bg-canvas p-2.5 font-mono text-[12px] text-fg placeholder:font-sans placeholder:text-faint focus:border-line-strong"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkOpen(false)}
                    className="h-8 rounded-ctl bg-raised px-3 text-[12px] text-muted hover:bg-hover hover:text-fg"
                  >
                    {tb.cancel}
                  </button>
                  <button
                    type="button"
                    disabled={!bulkText.trim()}
                    onClick={() => void handleBulkImport()}
                    className="h-8 rounded-ctl bg-accent px-3.5 text-[12px] font-semibold text-accent-fg hover:opacity-90 disabled:opacity-45"
                  >
                    {tb.bulkApply}
                  </button>
                </div>
              </div>
            )}
          </section>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex h-8 w-64 items-center gap-1.5 rounded-ctl border border-line bg-panel px-2.5 focus-within:border-line-strong">
                <Search className="h-3.5 w-3.5 shrink-0 text-faint" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={tb.searchPlaceholder}
                  className="min-w-0 flex-1 bg-transparent text-[12px] text-fg placeholder:text-faint focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="rounded-xs text-faint hover:text-fg"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex rounded-ctl bg-panel p-0.5 text-[11.5px]">
                {(
                  [
                    { id: "all", label: tb.filterAll, count: stats.total },
                    {
                      id: "tag",
                      label: tb.filterSingle,
                      count: stats.singleCount - stats.metaCount,
                    },
                    { id: "combo", label: tb.filterCombo, count: stats.comboCount },
                    { id: "meta", label: tb.filterMeta, count: stats.metaCount },
                  ] as { id: FilterKind; label: string; count: number }[]
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterKind(tab.id)}
                    className={`tnum flex items-center gap-1 rounded-pill px-2.5 py-1 font-medium transition-colors ${
                      filterKind === tab.id ? "bg-active text-fg" : "text-muted hover:text-fg"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="font-mono text-[10.5px] text-faint">{tab.count}</span>
                  </button>
                ))}
              </div>
            </div>

            {blacklistTags.length > 0 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(blacklistTags.join("\n"))
                      .then(() => showToast(t.ctx.copied, "ok"))
                      .catch(() => {});
                  }}
                  className="flex h-8 items-center gap-1.5 rounded-ctl bg-raised px-2.5 text-[12px] text-muted hover:bg-hover hover:text-fg"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{tb.copyAll}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  className={`flex h-8 items-center gap-1.5 rounded-ctl px-2.5 text-[12px] font-medium transition-colors ${
                    confirmClear
                      ? "bg-danger text-white"
                      : "bg-raised text-muted hover:bg-danger/15 hover:text-danger"
                  }`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{confirmClear ? tb.clearConfirm : tb.clearAll}</span>
                </button>
              </div>
            )}
          </div>

          {blacklistTags.length === 0 ? (
            <div className="rounded-card border border-line bg-panel px-6 py-12 text-center">
              <Ban className="mx-auto mb-2.5 h-7 w-7 text-faint/60" />
              <p className="text-[13px] text-muted">{tb.empty}</p>
            </div>
          ) : visibleRules.length === 0 ? (
            <div className="rounded-card border border-line bg-panel px-6 py-10 text-center text-[13px] text-faint">
              {tb.emptyFiltered}
            </div>
          ) : (
            <div className="space-y-1.5">
              {visibleRules.map((rule) => {
                const kind = classifyBlacklistRule(rule);
                const combo = isComboRule(rule);
                const singleRank = singleRankMap.get(rule) ?? 0;
                const isLocalOnlyScope = combo || !isConnected || singleRank > 100;
                const tokens = splitBlacklistRuleTokens(rule);
                const isEditing = editingRule === rule;
                const kindLabel =
                  kind === "combo"
                    ? tb.kindCombo
                    : kind === "rating"
                    ? tb.kindRating
                    : kind === "user"
                    ? tb.kindUser
                    : tb.kindTag;

                return (
                  <div
                    key={rule}
                    style={{
                      contentVisibility: "auto",
                      containIntrinsicSize: "auto 46px",
                    }}
                    className="flex items-center justify-between gap-3 rounded-ctl border border-line bg-panel px-3 py-2 transition-colors hover:border-line-strong"
                  >
                    {isEditing ? (
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <input
                          autoFocus
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void commitEdit();
                            } else if (e.key === "Escape") {
                              setEditingRule(null);
                            }
                          }}
                          className="h-8 min-w-0 flex-1 rounded-ctl border border-line-strong bg-canvas px-2.5 font-mono text-[12px] text-fg"
                        />
                        <button
                          type="button"
                          onClick={() => void commitEdit()}
                          title={tb.save}
                          className="flex h-8 items-center gap-1 rounded-ctl bg-accent px-2.5 text-[12px] font-semibold text-accent-fg hover:opacity-90"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>{tb.save}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingRule(null)}
                          title={tb.cancel}
                          className="flex h-8 items-center rounded-ctl bg-raised px-2.5 text-[12px] text-muted hover:bg-hover hover:text-fg"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div
                          onDoubleClick={() => startEdit(rule)}
                          className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5"
                        >
                          {combo ? (
                            tokens.map((tok, idx) => (
                              <span key={`${rule}-${tok}`} className="inline-flex items-center gap-1.5">
                                {idx > 0 && (
                                  <span className="font-mono text-[10.5px] font-semibold text-faint">
                                    +
                                  </span>
                                )}
                                <span
                                  className={`rounded-badge px-2 py-0.5 font-mono text-[12px] ${
                                    tok.startsWith("-")
                                      ? "bg-ok/12 text-ok"
                                      : "bg-raised text-fg"
                                  }`}
                                >
                                  {tok}
                                </span>
                              </span>
                            ))
                          ) : (
                            <span
                              className={`truncate font-mono text-[12.5px] font-medium ${
                                kind === "rating"
                                  ? "text-tag-meta"
                                  : kind === "user"
                                  ? "text-tag-artist"
                                  : "text-fg"
                              }`}
                            >
                              {rule}
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded-badge bg-raised px-1.5 py-0.5 text-[10.5px] font-medium text-muted">
                            {kindLabel}
                          </span>
                          <span
                            className={`rounded-badge px-1.5 py-0.5 text-[10.5px] font-medium ${
                              isLocalOnlyScope
                                ? "bg-canvas text-faint"
                                : "bg-ok/10 text-ok"
                            }`}
                          >
                            {isLocalOnlyScope ? tb.scopeLocal : tb.scopeAccount}
                          </span>
                          <button
                            type="button"
                            onClick={() => startEdit(rule)}
                            title={tb.edit}
                            className="rounded-badge p-1.5 text-muted transition-colors hover:bg-raised hover:text-fg"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(rule)}
                            title={tb.delete}
                            className="rounded-badge p-1.5 text-muted transition-colors hover:bg-danger/15 hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
