use crate::db::Database;
use crate::models::{AppSettings, DownloadStatus, DownloadTask, Post, PreferredCdnLocation};
use crate::security::{rewrite_rule34_cdn_url, validate_media_url};
use crate::util::now_rfc3339;
use anyhow::{Context, Result};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::io::AsyncWriteExt;
use tokio::sync::{watch, RwLock, Semaphore};
use uuid::Uuid;

const RESERVED_WINDOWS_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

fn sanitize_filename_chars(input: &str, max_chars: usize) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let mut cleaned = out;
    while cleaned.contains("..") {
        cleaned = cleaned.replace("..", "_");
    }
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "unknown".to_string()
    } else {
        trimmed.chars().take(max_chars).collect()
    }
}

pub fn sanitize_filename_segment(input: &str) -> String {
    sanitize_filename_chars(input, 64)
}

pub fn render_filename(template: &str, post: &Post) -> String {
    let tpl = if template.trim().is_empty() {
        "{site}_{id}_{md5}.{ext}"
    } else {
        template.trim()
    };

    let artist = sanitize_filename_segment(post.artist_tag().unwrap_or("unknown"));
    let md5 = if post.md5.trim().is_empty() {
        format!("p{}", post.id)
    } else {
        sanitize_filename_segment(&post.md5)
    };
    let ext = sanitize_filename_chars(&post.file_ext, 10)
        .trim_matches('.')
        .to_ascii_lowercase();
    let ext = if ext.is_empty() {
        "bin".to_string()
    } else {
        ext
    };
    let rating = post.rating.as_str();

    let replaced = tpl
        .replace("{site}", post.site.as_str())
        .replace("{id}", &post.id.to_string())
        .replace("{md5}", &md5)
        .replace("{ext}", &ext)
        .replace("{rating}", rating)
        .replace("{artist}", &artist)
        .replace("{width}", &post.width.to_string())
        .replace("{height}", &post.height.to_string());

    let ext_suffix = format!(".{ext}");
    let sanitized_raw = sanitize_filename_chars(&replaced, 512);
    let stem_raw = if sanitized_raw
        .to_ascii_lowercase()
        .ends_with(&ext_suffix)
    {
        let cut = sanitized_raw.len() - ext_suffix.len();
        sanitized_raw[..cut].trim_end_matches('.').to_string()
    } else {
        sanitized_raw
    };

    let mut stem = if stem_raw.is_empty() {
        format!("{}_{}", post.site.as_str(), post.id)
    } else {
        stem_raw
    };

    let first_part = stem
        .split('.')
        .next()
        .unwrap_or("")
        .to_ascii_uppercase();
    if RESERVED_WINDOWS_NAMES.contains(&first_part.as_str()) {
        stem = format!("_{stem}");
    }

    let max_stem_chars = 160usize.saturating_sub(ext_suffix.chars().count()).max(16);
    if stem.chars().count() > max_stem_chars {
        stem = stem
            .chars()
            .take(max_stem_chars)
            .collect::<String>()
            .trim_end_matches('.')
            .to_string();
    }

    format!("{stem}.{ext}")
}

fn disambiguate_filename(
    base_filename: &str,
    post_id: u64,
    target_dir: &Path,
    reserved_keys: &HashSet<String>,
    avoid_existing_disk: bool,
) -> (String, PathBuf) {
    let key_of = |p: &Path| p.to_string_lossy().to_ascii_lowercase();
    let (stem, ext_opt) = match base_filename.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !e.is_empty() => (s.to_string(), Some(e.to_string())),
        _ => (base_filename.to_string(), None),
    };

    let candidate_is_free = |name: &str| {
        let full = target_dir.join(name);
        let k = key_of(&full);
        !reserved_keys.contains(&k) && (!avoid_existing_disk || !full.exists())
    };

    if candidate_is_free(base_filename) {
        return (base_filename.to_string(), target_dir.join(base_filename));
    }

    for n in 0u32..1000 {
        let suffix = if n == 0 {
            format!("_{post_id}")
        } else {
            format!("_{post_id}_{n}")
        };
        let name = match &ext_opt {
            Some(ext) => format!("{stem}{suffix}.{ext}"),
            None => format!("{stem}{suffix}"),
        };
        if candidate_is_free(&name) {
            return (name.clone(), target_dir.join(name));
        }
    }

    let fallback = match &ext_opt {
        Some(ext) => format!("{stem}_{}.{ext}", &Uuid::new_v4().to_string()[..8]),
        None => format!("{stem}_{}", &Uuid::new_v4().to_string()[..8]),
    };
    (fallback.clone(), target_dir.join(fallback))
}

fn pick_task_preview_url(post: &Post) -> Option<String> {
    let preview = post.preview_url.trim();
    if !preview.is_empty() && validate_media_url(preview).is_ok() {
        return Some(preview.to_string());
    }
    let sample = post.sample_url.trim();
    if !sample.is_empty() {
        let lower = sample.to_ascii_lowercase();
        let is_video = [".mp4", ".webm", ".mov", ".m4v"]
            .iter()
            .any(|ext| lower.contains(ext));
        if !is_video && validate_media_url(sample).is_ok() {
            return Some(sample.to_string());
        }
    }
    None
}

pub struct DownloadManager {
    tasks: Arc<RwLock<HashMap<String, DownloadTask>>>,
    cancellers: Arc<RwLock<HashMap<String, watch::Sender<bool>>>>,
    semaphore: Arc<RwLock<Arc<Semaphore>>>,
}

impl DownloadManager {
    pub fn new(initial_history: Vec<DownloadTask>, max_concurrency: u8) -> Self {
        let mut map = HashMap::new();
        for mut t in initial_history {
            if matches!(t.status, DownloadStatus::Queued | DownloadStatus::Downloading) {
                t.status = DownloadStatus::Cancelled;
                t.error = Some("Прервано при прошлом закрытии".to_string());
            }
            map.insert(t.id.clone(), t);
        }
        Self {
            tasks: Arc::new(RwLock::new(map)),
            cancellers: Arc::new(RwLock::new(HashMap::new())),
            semaphore: Arc::new(RwLock::new(Arc::new(Semaphore::new(
                max_concurrency.clamp(1, 8) as usize,
            )))),
        }
    }

    pub async fn set_concurrency(&self, max_concurrency: u8) {
        let next = Arc::new(Semaphore::new(max_concurrency.clamp(1, 8) as usize));
        *self.semaphore.write().await = next;
    }

    pub async fn list_tasks(&self) -> Vec<DownloadTask> {
        let guard = self.tasks.read().await;
        let mut list: Vec<DownloadTask> = guard.values().cloned().collect();
        list.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        list
    }

    pub async fn enqueue_posts(
        &self,
        posts: Vec<Post>,
        settings: &AppSettings,
        client: reqwest::Client,
        db: Arc<Database>,
    ) -> Result<Vec<DownloadTask>> {
        let target_dir = PathBuf::from(settings.download_dir.trim());
        tokio::fs::create_dir_all(&target_dir)
            .await
            .with_context(|| format!("failed creating download directory {}", target_dir.display()))?;

        // Reserve active in-flight paths & MD5s to prevent concurrent .part/file collisions
        let mut reserved_paths: HashSet<String> = HashSet::new();
        let mut reserved_md5s: HashSet<String> = HashSet::new();
        {
            let guard = self.tasks.read().await;
            for existing in guard.values() {
                if matches!(
                    existing.status,
                    DownloadStatus::Queued | DownloadStatus::Downloading
                ) {
                    reserved_paths.insert(existing.target_path.to_ascii_lowercase());
                    let m = existing.md5.trim().to_ascii_lowercase();
                    if !m.is_empty() {
                        reserved_md5s.insert(m);
                    }
                }
            }
        }

        let mut created = Vec::new();
        for post in posts {
            // Persist the validated canonical URL verbatim (with ?<id>); preferred_cdn routing
            // + transparent fallback to original URL happen dynamically in run_download_job.
            let valid_url = validate_media_url(&post.file_url)?;
            let base_filename = render_filename(&settings.filename_template, &post);
            let base_target_path = target_dir.join(&base_filename);
            let id = Uuid::new_v4().to_string();
            let now = now_rfc3339();
            let md5_lower = post.md5.trim().to_ascii_lowercase();

            let is_dup = settings.md5_dedup
                && ((!md5_lower.is_empty()
                    && (reserved_md5s.contains(&md5_lower)
                        || db.has_completed_md5(&post.md5).unwrap_or(false)))
                    || base_target_path.exists());

            let (filename, target_path) = if is_dup {
                (base_filename, base_target_path)
            } else {
                let (final_name, final_path) = disambiguate_filename(
                    &base_filename,
                    post.id,
                    &target_dir,
                    &reserved_paths,
                    !settings.md5_dedup,
                );
                reserved_paths.insert(final_path.to_string_lossy().to_ascii_lowercase());
                if !md5_lower.is_empty() {
                    reserved_md5s.insert(md5_lower);
                }
                (final_name, final_path)
            };

            let task = DownloadTask {
                id: id.clone(),
                site: post.site,
                post_id: post.id,
                md5: post.md5.clone(),
                url: valid_url.to_string(),
                preview_url: pick_task_preview_url(&post),
                filename,
                target_path: target_path.display().to_string(),
                total_bytes: None,
                downloaded_bytes: 0,
                status: if is_dup {
                    DownloadStatus::Skipped
                } else {
                    DownloadStatus::Queued
                },
                error: if is_dup {
                    Some("Пропущено (дубликат MD5 или файл уже существует)".to_string())
                } else {
                    None
                },
                created_at: now,
            };

            let _ = db.upsert_download_task(&task);
            self.tasks.write().await.insert(id.clone(), task.clone());
            created.push(task.clone());

            if !is_dup {
                self.spawn_worker(task, client.clone(), db.clone(), settings.preferred_cdn)
                    .await;
            }
        }

        Ok(created)
    }

    async fn spawn_worker(
        &self,
        task: DownloadTask,
        client: reqwest::Client,
        db: Arc<Database>,
        preferred_cdn: PreferredCdnLocation,
    ) {
        let (tx, rx) = watch::channel(false);
        self.cancellers.write().await.insert(task.id.clone(), tx);

        let tasks = self.tasks.clone();
        let cancellers = self.cancellers.clone();
        let sem = self.semaphore.read().await.clone();

        tokio::spawn(async move {
            let result =
                run_download_job(&task, &client, &tasks, &db, sem, rx, preferred_cdn).await;
            if let Err(err) = result {
                let mut guard = tasks.write().await;
                if let Some(t) = guard.get_mut(&task.id)
                    && t.status != DownloadStatus::Cancelled
                {
                    t.status = DownloadStatus::Failed;
                    t.error = Some(err.to_string());
                    let _ = db.upsert_download_task(t);
                }
            }
            cancellers.write().await.remove(&task.id);
        });
    }

    pub async fn cancel_task(&self, id: &str, db: &Database) -> Result<()> {
        if let Some(tx) = self.cancellers.read().await.get(id) {
            let _ = tx.send(true);
        }
        let mut guard = self.tasks.write().await;
        if let Some(task) = guard.get_mut(id)
            && matches!(task.status, DownloadStatus::Queued | DownloadStatus::Downloading)
        {
            task.status = DownloadStatus::Cancelled;
            task.error = Some("Отменено пользователем".to_string());
            let _ = db.upsert_download_task(task);
        }
        Ok(())
    }

    pub async fn retry_task(
        &self,
        id: &str,
        client: reqwest::Client,
        db: Arc<Database>,
        preferred_cdn: PreferredCdnLocation,
    ) -> Result<Option<DownloadTask>> {
        let cloned = {
            let mut guard = self.tasks.write().await;
            let Some(task) = guard.get_mut(id) else {
                return Ok(None);
            };
            if matches!(
                task.status,
                DownloadStatus::Queued | DownloadStatus::Downloading | DownloadStatus::Completed
            ) {
                return Ok(Some(task.clone()));
            }
            task.status = DownloadStatus::Queued;
            task.error = None;
            task.downloaded_bytes = 0;
            task.total_bytes = None;
            let _ = db.upsert_download_task(task);
            task.clone()
        };
        self.spawn_worker(cloned.clone(), client, db, preferred_cdn)
            .await;
        Ok(Some(cloned))
    }

    pub async fn clear_finished(&self, db: &Database) -> Result<()> {
        db.clear_finished_downloads()?;
        let mut guard = self.tasks.write().await;
        guard.retain(|_, t| matches!(t.status, DownloadStatus::Queued | DownloadStatus::Downloading));
        Ok(())
    }
}

/// Resolves the ordered download candidate URLs: `[preferred_cdn_url, original_url]`
/// (deduplicated when `preferred_cdn` does not change the host).
pub fn resolve_download_candidate_urls(
    raw_url: &str,
    preferred_cdn: PreferredCdnLocation,
) -> Result<Vec<url::Url>> {
    let original = validate_media_url(raw_url)?;
    let routed = rewrite_rule34_cdn_url(original.as_str(), preferred_cdn)
        .unwrap_or_else(|_| original.clone());
    if routed.as_str() != original.as_str() {
        Ok(vec![routed, original])
    } else {
        Ok(vec![original])
    }
}

async fn stream_response_to_part(
    resp: &mut reqwest::Response,
    part_path: &Path,
    task_id: &str,
    tasks: &Arc<RwLock<HashMap<String, DownloadTask>>>,
    cancel_rx: &watch::Receiver<bool>,
) -> Result<u64> {
    let mut file = tokio::fs::File::create(part_path).await?;
    let mut downloaded: u64 = 0;
    let mut last_update: u64 = 0;

    while let Some(bytes) = resp.chunk().await.context("error reading download stream")? {
        if *cancel_rx.borrow() {
            drop(file);
            let _ = tokio::fs::remove_file(part_path).await;
            return Ok(0);
        }
        file.write_all(&bytes).await?;
        downloaded = downloaded.saturating_add(bytes.len() as u64);

        if downloaded.saturating_sub(last_update) >= 64 * 1024 {
            last_update = downloaded;
            let mut guard = tasks.write().await;
            if let Some(t) = guard.get_mut(task_id) {
                t.downloaded_bytes = downloaded;
            }
        }
    }

    file.flush().await?;
    Ok(downloaded)
}

async fn run_download_job(
    task: &DownloadTask,
    client: &reqwest::Client,
    tasks: &Arc<RwLock<HashMap<String, DownloadTask>>>,
    db: &Arc<Database>,
    sem: Arc<Semaphore>,
    cancel_rx: watch::Receiver<bool>,
    preferred_cdn: PreferredCdnLocation,
) -> Result<()> {
    let _permit = sem.acquire_owned().await?;
    if *cancel_rx.borrow() {
        return Ok(());
    }

    {
        let mut guard = tasks.write().await;
        if let Some(t) = guard.get_mut(&task.id) {
            t.status = DownloadStatus::Downloading;
            let _ = db.upsert_download_task(t);
        }
    }

    let candidates = resolve_download_candidate_urls(&task.url, preferred_cdn)?;

    let final_path = Path::new(&task.target_path);
    if let Some(parent) = final_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let short_id: String = task.id.chars().take(8).collect();
    let part_path = match final_path.parent() {
        Some(parent) => parent.join(format!(".{}.{}.part", task.filename, short_id)),
        None => PathBuf::from(format!("{}.{}.part", task.target_path, short_id)),
    };

    let mut last_err: Option<anyhow::Error> = None;
    let mut downloaded_opt: Option<u64> = None;

    for candidate in candidates {
        if *cancel_rx.borrow() {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Ok(());
        }
        let mut resp = match client.get(candidate).send().await {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                last_err = Some(anyhow::anyhow!("HTTP {}", r.status()));
                continue;
            }
            Err(e) => {
                last_err = Some(anyhow::Error::new(e).context("download HTTP request failed"));
                continue;
            }
        };

        let total_bytes = resp.content_length();
        {
            let mut guard = tasks.write().await;
            if let Some(t) = guard.get_mut(&task.id) {
                t.total_bytes = total_bytes;
                t.downloaded_bytes = 0;
            }
        }

        match stream_response_to_part(&mut resp, &part_path, &task.id, tasks, &cancel_rx).await {
            Ok(bytes) => {
                if *cancel_rx.borrow() {
                    let _ = tokio::fs::remove_file(&part_path).await;
                    return Ok(());
                }
                tokio::fs::rename(&part_path, final_path).await?;
                downloaded_opt = Some(bytes);
                break;
            }
            Err(err) => {
                let _ = tokio::fs::remove_file(&part_path).await;
                last_err = Some(err);
            }
        }
    }

    let downloaded = match downloaded_opt {
        Some(bytes) => bytes,
        None => {
            return Err(last_err.unwrap_or_else(|| anyhow::anyhow!("download failed")));
        }
    };

    {
        let mut guard = tasks.write().await;
        if let Some(t) = guard.get_mut(&task.id) {
            t.downloaded_bytes = downloaded;
            if t.total_bytes.is_none() {
                t.total_bytes = Some(downloaded);
            }
            t.status = DownloadStatus::Completed;
            t.error = None;
            let _ = db.upsert_download_task(t);
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{MediaKind, PostTag, Rating, SiteId, TagCategory};

    fn test_post(artist: &str) -> Post {
        Post {
            uid: "rule34:42".to_string(),
            site: SiteId::Rule34,
            id: 42,
            md5: "aabbccdd".to_string(),
            width: 1920,
            height: 1080,
            score: 10,
            rating: Rating::Explicit,
            preview_url: "https://wimg.rule34.xxx/t.jpg".to_string(),
            sample_url: "https://wimg.rule34.xxx/s.jpg".to_string(),
            file_url: "https://wimg.rule34.xxx/f.mp4?42".to_string(),
            media_kind: MediaKind::Video,
            file_ext: "mp4".to_string(),
            tags: vec![PostTag {
                name: artist.to_string(),
                category: TagCategory::Artist,
            }],
            source: None,
            owner: None,
            created_at: None,
            parent_id: None,
            has_children: false,
            has_notes: false,
            has_comments: false,
            page_url: "https://rule34.xxx/index.php?page=post&s=view&id=42".to_string(),
        }
    }

    #[test]
    fn renders_safe_windows_filenames_and_blocks_traversal() {
        let p = test_post("../evil:artist*name");
        let name = render_filename("{site}_{artist}_{id}_{md5}.{ext}", &p);
        assert!(!name.contains(".."));
        assert!(!name.contains('/'));
        assert!(!name.contains('\\'));
        assert!(!name.contains(':'));
        assert!(!name.contains('*'));
        assert!(name.ends_with(".mp4"));

        let reserved = render_filename("CON.{ext}", &p);
        assert_eq!(reserved, "_CON.mp4");
    }

    #[test]
    fn builds_ordered_cdn_and_original_fallback_download_candidates() {
        let raw = "https://aws-mp4.rule34.xxx/images/10/v.mp4?999";
        let eu = resolve_download_candidate_urls(raw, PreferredCdnLocation::Eu).unwrap();
        assert_eq!(eu.len(), 2);
        assert_eq!(eu[0].as_str(), "https://ws-cdn-video.rule34.xxx/images/10/v.mp4?999");
        assert_eq!(eu[1].as_str(), raw);

        let def = resolve_download_candidate_urls(raw, PreferredCdnLocation::Default).unwrap();
        assert_eq!(def.len(), 1);
        assert_eq!(def[0].as_str(), raw);
    }
}
