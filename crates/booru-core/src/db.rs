use crate::models::{
    AppSettings, Collection, DownloadStatus, DownloadTask, Post, SavedSearch, SearchHistoryItem,
    SiteId,
};
use crate::util::now_rfc3339;
use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub struct Database {
    conn: Mutex<Connection>,
    path: PathBuf,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)
            .with_context(|| format!("failed opening SQLite database at {}", path.display()))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "temp_store", "MEMORY")?;
        conn.pragma_update(None, "cache_size", -16000i64)?;
        conn.pragma_update(None, "busy_timeout", 5000i64)?;
        conn.pragma_update(None, "foreign_keys", "ON")?;

        let db = Self {
            conn: Mutex::new(conn),
            path: path.to_path_buf(),
        };
        db.migrate()?;
        Ok(db)
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn migrate(&self) -> Result<()> {
        let conn = self.conn.lock().expect("db lock poisoned");
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS collections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                description TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS collection_items (
                collection_id INTEGER NOT NULL,
                site TEXT NOT NULL,
                post_id INTEGER NOT NULL,
                post_json TEXT NOT NULL,
                added_at TEXT NOT NULL,
                PRIMARY KEY (collection_id, site, post_id),
                FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS saved_searches (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                site TEXT NOT NULL,
                name TEXT NOT NULL,
                tags TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS search_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                site TEXT NOT NULL,
                tags TEXT NOT NULL,
                searched_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS download_history (
                id TEXT PRIMARY KEY,
                site TEXT NOT NULL,
                post_id INTEGER NOT NULL,
                md5 TEXT NOT NULL,
                url TEXT NOT NULL,
                preview_url TEXT,
                filename TEXT NOT NULL,
                target_path TEXT NOT NULL,
                total_bytes INTEGER,
                downloaded_bytes INTEGER NOT NULL,
                status TEXT NOT NULL,
                error TEXT,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_download_md5_status
                ON download_history(md5, status);
            CREATE INDEX IF NOT EXISTS idx_download_created_at
                ON download_history(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_download_status
                ON download_history(status);
            CREATE INDEX IF NOT EXISTS idx_search_history_time
                ON search_history(searched_at DESC);
            CREATE INDEX IF NOT EXISTS idx_search_history_site_tags
                ON search_history(site, tags);
            CREATE INDEX IF NOT EXISTS idx_collection_items_post
                ON collection_items(site, post_id);
            CREATE INDEX IF NOT EXISTS idx_collection_items_col_added
                ON collection_items(collection_id, added_at DESC);
            "#,
        )?;

        let count: i64 = conn.query_row("SELECT COUNT(*) FROM collections", [], |r| r.get(0))?;
        if count == 0 {
            conn.execute(
                "INSERT INTO collections (name, description, created_at) VALUES (?1, ?2, ?3)",
                params!["Избранное", "Локальная коллекция по умолчанию", now_rfc3339()],
            )?;
        }

        let mut has_preview_col = false;
        {
            let mut stmt = conn.prepare("PRAGMA table_info(download_history)")?;
            let cols = stmt.query_map([], |row| row.get::<_, String>(1))?;
            for name in cols.flatten() {
                if name == "preview_url" {
                    has_preview_col = true;
                    break;
                }
            }
        }
        if !has_preview_col {
            conn.execute("ALTER TABLE download_history ADD COLUMN preview_url TEXT", [])?;
        }

        // One-time upgrade so existing profiles created when hover_video_preview defaulted to false
        // receive out-of-the-box muted hover video previews; subsequent user toggles stay untouched.
        let migrated_hover: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'migration_hover_video_v2'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        if migrated_hover.is_none() {
            if let Some(raw_json) = conn
                .query_row(
                    "SELECT value FROM settings WHERE key = 'app_settings'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .optional()?
                && let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw_json)
                && !parsed.hover_video_preview
            {
                parsed.hover_video_preview = true;
                if let Ok(updated_json) = serde_json::to_string(&parsed) {
                    conn.execute(
                        "INSERT INTO settings (key, value) VALUES ('app_settings', ?1)
                         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                        params![updated_json],
                    )?;
                }
            }
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('migration_hover_video_v2', '1')
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [],
            )?;
        }

        Ok(())
    }

    pub fn load_settings(&self) -> Result<AppSettings> {
        let conn = self.conn.lock().expect("db lock poisoned");
        let raw: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'app_settings'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
            None => Ok(AppSettings::default()),
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<()> {
        let conn = self.conn.lock().expect("db lock poisoned");
        let json = serde_json::to_string(settings)?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('app_settings', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![json],
        )?;
        Ok(())
    }

    // --- Collections ---

    pub fn list_collections(&self) -> Result<Vec<Collection>> {
        let conn = self.conn.lock().expect("db lock poisoned");
        let mut stmt = conn.prepare(
            "SELECT c.id, c.name, c.description, c.created_at, COUNT(ci.post_id)
             FROM collections c
             LEFT JOIN collection_items ci ON ci.collection_id = c.id
             GROUP BY c.id
             ORDER BY c.id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Collection {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                created_at: row.get(3)?,
                item_count: row.get::<_, i64>(4)?.max(0) as u64,
            })
        })?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    pub fn create_collection(&self, name: &str, description: &str) -> Result<Collection> {
        let clean_name = name.trim();
        if clean_name.is_empty() {
            anyhow::bail!("Название коллекции не может быть пустым");
        }
        let now = now_rfc3339();
        let conn = self.conn.lock().expect("db lock poisoned");
        conn.execute(
            "INSERT INTO collections (name, description, created_at) VALUES (?1, ?2, ?3)",
            params![clean_name, description.trim(), now],
        )?;
        let id = conn.last_insert_rowid();
        Ok(Collection {
            id,
            name: clean_name.to_string(),
            description: description.trim().to_string(),
            created_at: now,
            item_count: 0,
        })
    }

    pub fn delete_collection(&self, collection_id: i64) -> Result<()> {
        let conn = self.conn.lock().expect("db lock poisoned");
        conn.execute("DELETE FROM collections WHERE id = ?1", params![collection_id])?;
        Ok(())
    }

    pub fn add_to_collection(&self, collection_id: i64, post: &Post) -> Result<()> {
        let conn = self.conn.lock().expect("db lock poisoned");
        let post_json = serde_json::to_string(post)?;
        let mut stmt = conn.prepare_cached(
            "INSERT INTO collection_items (collection_id, site, post_id, post_json, added_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(collection_id, site, post_id) DO UPDATE SET
               post_json = excluded.post_json,
               added_at = excluded.added_at",
        )?;
        stmt.execute(params![
            collection_id,
            post.site.as_str(),
            post.id as i64,
            post_json,
            now_rfc3339(),
        ])?;
        Ok(())
    }

    pub fn add_batch_to_collection(&self, collection_id: i64, posts: &[Post]) -> Result<()> {
        if posts.is_empty() {
            return Ok(());
        }
        let conn = self.conn.lock().expect("db lock poisoned");
        let tx = conn.unchecked_transaction()?;
        let now = now_rfc3339();
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO collection_items (collection_id, site, post_id, post_json, added_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(collection_id, site, post_id) DO UPDATE SET
                   post_json = excluded.post_json,
                   added_at = excluded.added_at",
            )?;
            for post in posts {
                let post_json = serde_json::to_string(post)?;
                stmt.execute(params![
                    collection_id,
                    post.site.as_str(),
                    post.id as i64,
                    post_json,
                    now,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn remove_from_collection(
        &self,
        collection_id: i64,
        site: SiteId,
        post_id: u64,
    ) -> Result<()> {
        let conn = self.conn.lock().expect("db lock poisoned");
        conn.execute(
            "DELETE FROM collection_items WHERE collection_id = ?1 AND site = ?2 AND post_id = ?3",
            params![collection_id, site.as_str(), post_id as i64],
        )?;
        Ok(())
    }

    pub fn list_collection_posts(&self, collection_id: i64) -> Result<Vec<Post>> {
        let conn = self.conn.lock().expect("db lock poisoned");
        let mut stmt = conn.prepare_cached(
            "SELECT post_json FROM collection_items
             WHERE collection_id = ?1
             ORDER BY added_at DESC",
        )?;
        let rows = stmt.query_map(params![collection_id], |row| row.get::<_, String>(0))?;
        let mut posts = Vec::new();
        for json in rows {
            if let Ok(post) = serde_json::from_str::<Post>(&json?) {
                posts.push(post);
            }
        }
        Ok(posts)
    }

    pub fn get_post_collections(&self, site: SiteId, post_id: u64) -> Result<Vec<i64>> {
        let conn = self.conn.lock().expect("db lock poisoned");
        let mut stmt = conn.prepare_cached(
            "SELECT collection_id FROM collection_items WHERE site = ?1 AND post_id = ?2",
        )?;
        let rows = stmt.query_map(params![site.as_str(), post_id as i64], |r| r.get(0))?;
        let mut ids = Vec::new();
        for id in rows {
            ids.push(id?);
        }
        Ok(ids)
    }

    // --- Saved Searches ---

    pub fn list_saved_searches(&self) -> Result<Vec<SavedSearch>> {
        let conn = self.conn.lock().expect("db lock poisoned");
        let mut stmt = conn.prepare(
            "SELECT id, site, name, tags, created_at FROM saved_searches ORDER BY id DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            let site_raw: String = row.get(1)?;
            Ok(SavedSearch {
                id: row.get(0)?,
                site: SiteId::from_slug(&site_raw).unwrap_or(SiteId::Rule34),
                name: row.get(2)?,
                tags: row.get(3)?,
                created_at: row.get(4)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn save_search(&self, site: SiteId, name: &str, tags: &str) -> Result<SavedSearch> {
        let clean_name = name.trim();
        let clean_tags = tags.trim();
        if clean_name.is_empty() {
            anyhow::bail!("Название сохранённого поиска не может быть пустым");
        }
        let now = now_rfc3339();
        let conn = self.conn.lock().expect("db lock poisoned");
        conn.execute(
            "INSERT INTO saved_searches (site, name, tags, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![site.as_str(), clean_name, clean_tags, now],
        )?;
        Ok(SavedSearch {
            id: conn.last_insert_rowid(),
            site,
            name: clean_name.to_string(),
            tags: clean_tags.to_string(),
            created_at: now,
        })
    }

    pub fn delete_saved_search(&self, id: i64) -> Result<()> {
        let conn = self.conn.lock().expect("db lock poisoned");
        conn.execute("DELETE FROM saved_searches WHERE id = ?1", params![id])?;
        Ok(())
    }

    // --- Search History ---

    pub fn record_search_history(&self, site: SiteId, tags: &str) -> Result<()> {
        let clean = tags.trim();
        if clean.is_empty() {
            return Ok(());
        }
        let now = now_rfc3339();
        let conn = self.conn.lock().expect("db lock poisoned");
        let tx = conn.unchecked_transaction()?;
        tx.prepare_cached("DELETE FROM search_history WHERE site = ?1 AND tags = ?2")?
            .execute(params![site.as_str(), clean])?;
        tx.prepare_cached(
            "INSERT INTO search_history (site, tags, searched_at) VALUES (?1, ?2, ?3)",
        )?
        .execute(params![site.as_str(), clean, now])?;
        tx.prepare_cached(
            "DELETE FROM search_history WHERE id NOT IN (
                SELECT id FROM search_history ORDER BY id DESC LIMIT 100
             )",
        )?
        .execute([])?;
        tx.commit()?;
        Ok(())
    }

    pub fn list_search_history(&self) -> Result<Vec<SearchHistoryItem>> {
        let conn = self.conn.lock().expect("db lock poisoned");
        let mut stmt = conn.prepare(
            "SELECT id, site, tags, searched_at FROM search_history ORDER BY id DESC LIMIT 100",
        )?;
        let rows = stmt.query_map([], |row| {
            let site_raw: String = row.get(1)?;
            Ok(SearchHistoryItem {
                id: row.get(0)?,
                site: SiteId::from_slug(&site_raw).unwrap_or(SiteId::Rule34),
                tags: row.get(2)?,
                searched_at: row.get(3)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn clear_search_history(&self) -> Result<()> {
        let conn = self.conn.lock().expect("db lock poisoned");
        conn.execute("DELETE FROM search_history", [])?;
        Ok(())
    }

    // --- Downloads ---

    pub fn upsert_download_task(&self, task: &DownloadTask) -> Result<()> {
        let conn = self.conn.lock().expect("db lock poisoned");
        let status_str = task.status.as_str();
        let preview_clean = task
            .preview_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let mut stmt = conn.prepare_cached(
            "INSERT INTO download_history (
                id, site, post_id, md5, url, preview_url, filename, target_path,
                total_bytes, downloaded_bytes, status, error, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT(id) DO UPDATE SET
                preview_url = COALESCE(excluded.preview_url, download_history.preview_url),
                total_bytes = excluded.total_bytes,
                downloaded_bytes = excluded.downloaded_bytes,
                status = excluded.status,
                error = excluded.error,
                target_path = excluded.target_path",
        )?;
        stmt.execute(params![
            task.id,
            task.site.as_str(),
            task.post_id as i64,
            task.md5,
            task.url,
            preview_clean,
            task.filename,
            task.target_path,
            task.total_bytes.map(|b| b as i64),
            task.downloaded_bytes as i64,
            status_str,
            task.error,
            task.created_at,
        ])?;
        Ok(())
    }

    pub fn list_download_history(&self) -> Result<Vec<DownloadTask>> {
        let conn = self.conn.lock().expect("db lock poisoned");
        let mut stmt = conn.prepare_cached(
            "SELECT id, site, post_id, md5, url, preview_url, filename, target_path,
                    total_bytes, downloaded_bytes, status, error, created_at
             FROM download_history
             ORDER BY created_at DESC
             LIMIT 300",
        )?;
        let rows = stmt.query_map([], |row| {
            let site_raw: String = row.get(1)?;
            let status_raw: String = row.get(10)?;
            let status = DownloadStatus::from_str_lossy(&status_raw);
            Ok(DownloadTask {
                id: row.get(0)?,
                site: SiteId::from_slug(&site_raw).unwrap_or(SiteId::Rule34),
                post_id: row.get::<_, i64>(2)?.max(0) as u64,
                md5: row.get(3)?,
                url: row.get(4)?,
                preview_url: row.get(5)?,
                filename: row.get(6)?,
                target_path: row.get(7)?,
                total_bytes: row.get::<_, Option<i64>>(8)?.map(|v| v.max(0) as u64),
                downloaded_bytes: row.get::<_, i64>(9)?.max(0) as u64,
                status,
                error: row.get(11)?,
                created_at: row.get(12)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn has_completed_md5(&self, md5: &str) -> Result<bool> {
        let clean = md5.trim();
        if clean.is_empty() {
            return Ok(false);
        }
        let conn = self.conn.lock().expect("db lock poisoned");
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM download_history WHERE md5 = ?1 AND status = 'completed'",
            params![clean],
            |r| r.get(0),
        )?;
        Ok(count > 0)
    }

    pub fn clear_finished_downloads(&self) -> Result<()> {
        let conn = self.conn.lock().expect("db lock poisoned");
        conn.execute(
            "DELETE FROM download_history WHERE status IN ('completed', 'failed', 'cancelled', 'skipped')",
            [],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{MediaKind, PostTag, Rating, TagCategory};
    use uuid::Uuid;

    fn temp_db(name: &str) -> (Database, PathBuf) {
        let dir = std::env::temp_dir().join(format!("booruplane_db_{name}_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test.db");
        let db = Database::open(&path).unwrap();
        (db, dir)
    }

    fn sample_post(id: u64) -> Post {
        Post {
            uid: format!("rule34:{id}"),
            site: SiteId::Rule34,
            id,
            md5: format!("md5_{id}"),
            width: 1200,
            height: 1600,
            score: 50,
            rating: Rating::Safe,
            preview_url: "https://wimg.rule34.xxx/t.jpg".to_string(),
            sample_url: "https://wimg.rule34.xxx/s.jpg".to_string(),
            file_url: "https://wimg.rule34.xxx/f.jpg".to_string(),
            media_kind: MediaKind::Image,
            file_ext: "jpg".to_string(),
            tags: vec![PostTag {
                name: "cat_ears".to_string(),
                category: TagCategory::General,
            }],
            source: None,
            owner: None,
            created_at: None,
            parent_id: None,
            has_children: false,
            has_notes: false,
            has_comments: false,
            page_url: format!("https://rule34.xxx/index.php?page=post&s=view&id={id}"),
        }
    }

    #[test]
    fn settings_collections_history_and_downloads_roundtrip() {
        let (db, dir) = temp_db("roundtrip");

        let mut s = db.load_settings().unwrap();
        s.columns = 6;
        s.proxy_url = "socks5h://127.0.0.1:1080".to_string();
        db.save_settings(&s).unwrap();
        let s2 = db.load_settings().unwrap();
        assert_eq!(s2.columns, 6);
        assert_eq!(s2.proxy_url, "socks5h://127.0.0.1:1080");

        let cols = db.list_collections().unwrap();
        assert_eq!(cols.len(), 1);
        let custom = db.create_collection("Wallpapers", "4K").unwrap();
        db.add_to_collection(custom.id, &sample_post(101)).unwrap();
        db.add_batch_to_collection(custom.id, &[sample_post(102), sample_post(103)])
            .unwrap();
        let posts = db.list_collection_posts(custom.id).unwrap();
        assert_eq!(posts.len(), 3);
        assert!(posts.iter().any(|p| p.id == 101));
        assert!(posts.iter().any(|p| p.id == 102));
        assert!(posts.iter().any(|p| p.id == 103));
        assert_eq!(db.get_post_collections(SiteId::Rule34, 101).unwrap(), vec![custom.id]);
        assert_eq!(db.get_post_collections(SiteId::Rule34, 103).unwrap(), vec![custom.id]);

        db.record_search_history(SiteId::Rule34, "cat_ears").unwrap();
        db.record_search_history(SiteId::Rule34, "landscape").unwrap();
        db.record_search_history(SiteId::Rule34, "cat_ears").unwrap();
        let hist = db.list_search_history().unwrap();
        assert_eq!(hist.len(), 2);
        assert_eq!(hist[0].tags, "cat_ears");

        let saved = db.save_search(SiteId::Rule34, "Cats", "cat_ears").unwrap();
        assert_eq!(db.list_saved_searches().unwrap().len(), 1);
        db.delete_saved_search(saved.id).unwrap();
        assert!(db.list_saved_searches().unwrap().is_empty());

        let task = DownloadTask {
            id: "dl-1".to_string(),
            site: SiteId::Rule34,
            post_id: 101,
            md5: "abc123md5".to_string(),
            url: "https://wimg.rule34.xxx/f.jpg".to_string(),
            preview_url: Some("https://wimg.rule34.xxx/thumbnails/1/thumbnail_abc123md5.jpg".to_string()),
            filename: "rule34_101_abc123md5.jpg".to_string(),
            target_path: "C:/tmp/rule34_101_abc123md5.jpg".to_string(),
            total_bytes: Some(1000),
            downloaded_bytes: 1000,
            status: DownloadStatus::Completed,
            error: None,
            created_at: now_rfc3339(),
        };
        db.upsert_download_task(&task).unwrap();
        assert!(db.has_completed_md5("abc123md5").unwrap());
        assert!(!db.has_completed_md5("other_md5").unwrap());
        let listed = db.list_download_history().unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(
            listed[0].preview_url.as_deref(),
            Some("https://wimg.rule34.xxx/thumbnails/1/thumbnail_abc123md5.jpg")
        );

        drop(db);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn download_history_preview_url_migrates_legacy_table() {
        let dir = std::env::temp_dir().join(format!("booruplane_dl_mig_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("legacy_dl.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                "CREATE TABLE download_history (
                    id TEXT PRIMARY KEY,
                    site TEXT NOT NULL,
                    post_id INTEGER NOT NULL,
                    md5 TEXT NOT NULL,
                    url TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    target_path TEXT NOT NULL,
                    total_bytes INTEGER,
                    downloaded_bytes INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    error TEXT,
                    created_at TEXT NOT NULL
                );
                INSERT INTO download_history
                    (id, site, post_id, md5, url, filename, target_path, total_bytes, downloaded_bytes, status, error, created_at)
                VALUES
                    ('old-1', 'rule34', 77, 'm77', 'https://wimg.rule34.xxx/old.jpg', 'old.jpg', 'C:/tmp/old.jpg', 50, 50, 'completed', NULL, '2026-01-01T00:00:00Z');",
            )
            .unwrap();
        }
        let db = Database::open(&path).unwrap();
        let history = db.list_download_history().unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].id, "old-1");
        assert_eq!(history[0].preview_url, None);
        drop(db);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn hover_video_migration_runs_once_and_respects_user_opt_out() {
        let dir = std::env::temp_dir().join(format!("booruplane_db_mig_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("legacy.db");

        // Simulate a legacy DB saved before hover_video_preview defaulted to true
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
            )
            .unwrap();
            let legacy = AppSettings {
                hover_video_preview: false,
                columns: 7,
                ..Default::default()
            };
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('app_settings', ?1)",
                params![serde_json::to_string(&legacy).unwrap()],
            )
            .unwrap();
        }

        {
            let db = Database::open(&path).unwrap();
            let loaded = db.load_settings().unwrap();
            assert!(loaded.hover_video_preview);
            assert_eq!(loaded.columns, 7);

            // User explicitly turns it back off -> must persist across subsequent reopens
            let mut opted_out = loaded;
            opted_out.hover_video_preview = false;
            db.save_settings(&opted_out).unwrap();
        }

        {
            let db2 = Database::open(&path).unwrap();
            let loaded2 = db2.load_settings().unwrap();
            assert!(!loaded2.hover_video_preview);
            assert_eq!(loaded2.columns, 7);
        }

        let _ = fs::remove_dir_all(&dir);
    }
}
