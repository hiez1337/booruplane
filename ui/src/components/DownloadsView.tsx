import { Copy, Download, FolderOpen, RotateCw, Trash2, X } from "lucide-react";
import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import { formatBytes } from "../lib/url";
import { useAppStore } from "../store";
import type { DownloadStatus } from "../types";

export function DownloadsView() {
  const {
    downloads,
    refreshDownloads,
    cancelDownload,
    retryDownload,
    clearFinishedDownloads,
    showToast,
    language,
  } = useAppStore(
    useShallow((s) => ({
      downloads: s.downloads,
      refreshDownloads: s.refreshDownloads,
      cancelDownload: s.cancelDownload,
      retryDownload: s.retryDownload,
      clearFinishedDownloads: s.clearFinishedDownloads,
      showToast: s.showToast,
      language: s.settings.language,
    }))
  );

  const t = getDict(language);

  useEffect(() => {
    void refreshDownloads();
  }, [refreshDownloads]);

  const statusMeta = (status: DownloadStatus): { label: string; cls: string } => {
    switch (status) {
      case "queued":
        return { label: t.downloads.statusQueued, cls: "bg-raised text-muted" };
      case "downloading":
        return { label: t.downloads.statusDownloading, cls: "bg-warn/15 text-warn" };
      case "completed":
        return { label: t.downloads.statusCompleted, cls: "bg-ok/15 text-ok" };
      case "skipped":
        return { label: t.downloads.statusSkipped, cls: "bg-raised text-faint" };
      case "cancelled":
        return { label: t.downloads.statusCancelled, cls: "bg-raised text-faint" };
      case "failed":
        return { label: t.downloads.statusFailed, cls: "bg-danger/15 text-danger" };
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <Download className="h-4 w-4 text-muted" />
          <h1 className="text-[13.5px] font-semibold text-fg">{t.downloads.title}</h1>
          <span className="tnum font-mono text-[11.5px] text-faint">({downloads.length})</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void api.openDownloadFolder()}
            className="flex h-8 items-center gap-1.5 rounded-ctl bg-raised px-3 text-[12px] font-medium text-fg hover:bg-hover"
          >
            <FolderOpen className="h-3.5 w-3.5 text-muted" />
            <span>{t.downloads.openFolder}</span>
          </button>
          {downloads.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  const urls = downloads.map((d) => d.url).join("\n");
                  void navigator.clipboard
                    .writeText(urls)
                    .then(() => showToast(t.ctx.copied, "ok"))
                    .catch(() => {});
                }}
                className="flex h-8 items-center gap-1.5 rounded-ctl bg-raised px-3 text-[12px] font-medium text-muted hover:bg-hover hover:text-fg"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>{t.downloads.exportUrls}</span>
              </button>
              <button
                type="button"
                onClick={() => void clearFinishedDownloads()}
                className="flex h-8 items-center gap-1.5 rounded-ctl bg-raised px-3 text-[12px] font-medium text-muted hover:bg-hover hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t.downloads.clearFinished}</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {downloads.length === 0 ? (
          <p className="mt-16 text-center text-[13px] text-faint">{t.downloads.empty}</p>
        ) : (
          <div className="space-y-1.5">
            {downloads.map((task) => {
              const meta = statusMeta(task.status);
              const pct =
                task.total_bytes && task.total_bytes > 0
                  ? Math.min(100, Math.round((task.downloaded_bytes / task.total_bytes) * 100))
                  : task.status === "completed"
                  ? 100
                  : 0;
              return (
                <div
                  key={task.id}
                  className="rounded-ctl border border-line bg-panel px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-mono text-[12.5px] font-medium text-fg">
                          {task.filename}
                        </span>
                        <span className={`shrink-0 rounded-badge px-1.5 py-0.5 text-[11px] font-medium ${meta.cls}`}>
                          {meta.label}
                        </span>
                      </div>
                      <div className="tnum mt-0.5 flex items-center gap-2 font-mono text-[11px] text-faint">
                        <span>
                          {task.site} #{task.post_id}
                        </span>
                        <span>·</span>
                        <span>
                          {formatBytes(task.downloaded_bytes)}
                          {task.total_bytes ? ` / ${formatBytes(task.total_bytes)}` : ""}
                        </span>
                        {task.error && <span className="truncate text-danger">· {task.error}</span>}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {(task.status === "queued" || task.status === "downloading") && (
                        <button
                          type="button"
                          onClick={() => void cancelDownload(task.id)}
                          title={t.downloads.cancel}
                          className="rounded-badge p-1.5 text-muted hover:bg-danger/15 hover:text-danger"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {(task.status === "failed" || task.status === "cancelled") && (
                        <button
                          type="button"
                          onClick={() => void retryDownload(task.id)}
                          title={t.downloads.retry}
                          className="rounded-badge p-1.5 text-muted hover:bg-raised hover:text-fg"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {(task.status === "downloading" || task.status === "queued") && (
                    <div className="mt-2 h-1 overflow-hidden rounded-full bg-raised">
                      <div
                        className="h-full bg-ok transition-[width] duration-150"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
