import {
  ArrowUpRight,
  Copy,
  Download,
  Film,
  FolderOpen,
  Image as ImageIcon,
  ImageDown,
  Loader2,
  Maximize2,
  RotateCw,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "../api";
import { getDict } from "../i18n";
import { isVideoUrl } from "../lib/media";
import { isMobilePlatform } from "../lib/platform";
import { formatBytes, mediaProxyStripUrl, mediaProxyUrl } from "../lib/url";
import { useAppStore } from "../store";
import type { DownloadStatus, DownloadTask, Post } from "../types";

const GIF_EXT_RE = /\.gif(?:$|\?)/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)(?:$|\?)/i;

function resolveDownloadThumbnailSrc(task: DownloadTask, memPost?: Post): string {
  const directPreview = task.preview_url?.trim() || memPost?.preview_url?.trim() || "";
  if (directPreview) {
    return mediaProxyUrl(directPreview, true);
  }
  const url = task.url.trim();
  if (!url || isVideoUrl(url)) {
    return "";
  }
  if (GIF_EXT_RE.test(url)) {
    return mediaProxyUrl(url, true);
  }
  return mediaProxyStripUrl(url, undefined, 240);
}

function DownloadThumbnail({
  task,
  memPost,
  busy,
  title,
  onClick,
}: {
  task: DownloadTask;
  memPost?: Post;
  busy: boolean;
  title: string;
  onClick: () => void;
}) {
  const [imgError, setImgError] = useState(false);
  const isVideo = isVideoUrl(task.url) || VIDEO_EXT_RE.test(task.filename);
  const isGif = GIF_EXT_RE.test(task.url) || GIF_EXT_RE.test(task.filename);
  const thumbSrc = resolveDownloadThumbnailSrc(task, memPost);
  const extMatch = task.filename.match(/\.([a-z0-9]+)$/i);
  const badge = isVideo ? (extMatch ? extMatch[1].toUpperCase() : "VIDEO") : isGif ? "GIF" : null;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      title={title}
      className="group relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-[6px] border border-line bg-raised transition-colors hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fg disabled:opacity-60"
    >
      {thumbSrc && !imgError ? (
        <img
          src={thumbSrc}
          alt={`#${task.post_id}`}
          loading="lazy"
          decoding="async"
          onError={() => setImgError(true)}
          className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-105"
        />
      ) : isVideo ? (
        <Film className="h-4 w-4 text-faint" />
      ) : (
        <ImageIcon className="h-4 w-4 text-faint" />
      )}

      <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-white" />
        ) : (
          <Maximize2 className="h-3.5 w-3.5 text-white" />
        )}
      </span>

      {badge && (
        <span className="pointer-events-none absolute bottom-0.5 right-0.5 rounded px-1 py-px font-mono text-[8.5px] font-semibold leading-none tracking-tight text-white bg-black/75">
          {badge}
        </span>
      )}
    </button>
  );
}

export function DownloadsView() {
  const {
    downloads,
    posts,
    favPosts,
    collectionPosts,
    refreshDownloads,
    cancelDownload,
    retryDownload,
    clearFinishedDownloads,
    jumpToDownloadPost,
    showToast,
    language,
  } = useAppStore(
    useShallow((s) => ({
      downloads: s.downloads,
      posts: s.posts,
      favPosts: s.favPosts,
      collectionPosts: s.collectionPosts,
      refreshDownloads: s.refreshDownloads,
      cancelDownload: s.cancelDownload,
      retryDownload: s.retryDownload,
      clearFinishedDownloads: s.clearFinishedDownloads,
      jumpToDownloadPost: s.jumpToDownloadPost,
      showToast: s.showToast,
      language: s.settings.language,
    }))
  );

  const [jumpingId, setJumpingId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const mobileNative = isMobilePlatform();
  const t = getDict(language);

  const knownPostsMap = useMemo(() => {
    const map = new Map<string, Post>();
    for (const list of [posts, favPosts, collectionPosts]) {
      for (const p of list) {
        const key = `${p.site}:${p.id}`;
        if (!map.has(key)) map.set(key, p);
      }
    }
    return map;
  }, [posts, favPosts, collectionPosts]);

  const handleJump = async (task: DownloadTask, openLightbox: boolean) => {
    if (jumpingId) return;
    setJumpingId(task.id);
    try {
      await jumpToDownloadPost(task, { openLightbox });
    } finally {
      setJumpingId((prev) => (prev === task.id ? null : prev));
    }
  };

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
          {!mobileNative && (
            <button
              type="button"
              onClick={() => void api.openDownloadFolder()}
              className="flex h-8 items-center gap-1.5 rounded-ctl bg-raised px-3 text-[12px] font-medium text-fg hover:bg-hover"
            >
              <FolderOpen className="h-3.5 w-3.5 text-muted" />
              <span>{t.downloads.openFolder}</span>
            </button>
          )}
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
              const isJumping = jumpingId === task.id;
              const memPost = knownPostsMap.get(`${task.site}:${task.post_id}`);
              return (
                <div
                  key={task.id}
                  className="rounded-ctl border border-line bg-panel px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <DownloadThumbnail
                        task={task}
                        memPost={memPost}
                        busy={isJumping}
                        title={t.downloads.openPreview}
                        onClick={() => void handleJump(task, true)}
                      />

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
                          <button
                            type="button"
                            disabled={jumpingId !== null}
                            onClick={() => void handleJump(task, false)}
                            title={t.downloads.openInFeed}
                            className="inline-flex items-center gap-1 rounded px-1 -mx-1 text-faint transition-colors hover:bg-raised hover:text-fg disabled:opacity-60"
                          >
                            <span>
                              {task.site} #{task.post_id}
                            </span>
                          </button>
                          <span>·</span>
                          <span>
                            {formatBytes(task.downloaded_bytes)}
                            {task.total_bytes ? ` / ${formatBytes(task.total_bytes)}` : ""}
                          </span>
                          {task.error && <span className="truncate text-danger">· {task.error}</span>}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {mobileNative && task.status === "completed" && (
                        <>
                          <button
                            type="button"
                            disabled={exportingId !== null}
                            onClick={async () => {
                              setExportingId(task.id);
                              try {
                                await api.saveDownloadToGallery(task.id);
                                showToast(t.downloads.savedToGalleryToast, "ok");
                              } catch (err) {
                                showToast(
                                  err instanceof Error ? err.message : String(err),
                                  "error"
                                );
                              } finally {
                                setExportingId(null);
                              }
                            }}
                            title={t.downloads.saveToGallery}
                            className="flex h-8 items-center gap-1 rounded-badge bg-raised px-2 text-[11.5px] font-medium text-fg hover:bg-hover disabled:opacity-50"
                          >
                            <ImageDown className="h-3.5 w-3.5 text-ok" />
                            <span className="hidden sm:inline">{t.downloads.saveToGallery}</span>
                          </button>
                          <button
                            type="button"
                            disabled={exportingId !== null}
                            onClick={async () => {
                              setExportingId(task.id);
                              try {
                                await api.shareDownload(task.id);
                              } catch (err) {
                                showToast(
                                  err instanceof Error ? err.message : String(err),
                                  "error"
                                );
                              } finally {
                                setExportingId(null);
                              }
                            }}
                            title={t.downloads.share}
                            className="flex h-8 items-center gap-1 rounded-badge bg-raised px-2 text-[11.5px] font-medium text-muted hover:bg-hover hover:text-fg disabled:opacity-50"
                          >
                            <Share2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={jumpingId !== null}
                        onClick={() => void handleJump(task, false)}
                        title={t.downloads.openInFeed}
                        className="flex h-7 items-center gap-1 rounded-badge bg-raised px-2 text-[11.5px] font-medium text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-60"
                      >
                        {isJumping ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        )}
                        <span className="hidden sm:inline">{t.downloads.openInFeed}</span>
                      </button>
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
