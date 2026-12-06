use crate::models::CacheStats;
use crate::util::sha256_hex;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

pub const MAX_CACHEABLE_OBJECT_BYTES: usize = 15 * 1024 * 1024;
const MAX_HOT_RAM_BYTES: u64 = 24 * 1024 * 1024;
const MAX_HOT_RAM_ITEM_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CacheMeta {
    content_type: String,
    size_bytes: u64,
    last_accessed_ms: u64,
}

#[derive(Debug)]
struct IndexEntry {
    content_type: Arc<str>,
    size_bytes: u64,
    last_accessed_ms: AtomicU64,
    last_persisted_ms: u64,
}

#[derive(Debug)]
struct HotRamEntry {
    bytes: Vec<u8>,
    content_type: Arc<str>,
    last_accessed_ms: AtomicU64,
}

#[derive(Default)]
struct CacheIndex {
    entries: HashMap<String, IndexEntry>,
    total_bytes: u64,
    hot_ram: HashMap<String, HotRamEntry>,
    hot_ram_bytes: u64,
}

impl CacheIndex {
    fn insert_hot(&mut self, hash: String, content_type: Arc<str>, bytes: Vec<u8>, now: u64) {
        if bytes.len() > MAX_HOT_RAM_ITEM_BYTES {
            return;
        }
        let len = bytes.len() as u64;
        if let Some(old) = self.hot_ram.remove(&hash) {
            self.hot_ram_bytes = self.hot_ram_bytes.saturating_sub(old.bytes.len() as u64);
        }
        if self.hot_ram_bytes.saturating_add(len) > MAX_HOT_RAM_BYTES {
            let target = (MAX_HOT_RAM_BYTES * 75) / 100;
            let mut order: Vec<(u64, String)> = self
                .hot_ram
                .iter()
                .map(|(k, v)| (v.last_accessed_ms.load(Ordering::Relaxed), k.clone()))
                .collect();
            order.sort_by_key(|(ts, _)| *ts);
            for (_, k) in order {
                if self.hot_ram_bytes.saturating_add(len) <= target {
                    break;
                }
                if let Some(removed) = self.hot_ram.remove(&k) {
                    self.hot_ram_bytes = self
                        .hot_ram_bytes
                        .saturating_sub(removed.bytes.len() as u64);
                }
            }
        }
        self.hot_ram_bytes = self.hot_ram_bytes.saturating_add(len);
        self.hot_ram.insert(
            hash,
            HotRamEntry {
                bytes,
                content_type,
                last_accessed_ms: AtomicU64::new(now),
            },
        );
    }

    fn remove_hot(&mut self, hash: &str) {
        if let Some(removed) = self.hot_ram.remove(hash) {
            self.hot_ram_bytes = self
                .hot_ram_bytes
                .saturating_sub(removed.bytes.len() as u64);
        }
    }
}

pub enum FastCacheLookup {
    Hit(Vec<u8>, String),
    Miss,
    OnDisk,
}

pub struct MediaCache {
    dir: PathBuf,
    max_bytes: AtomicU64,
    index: RwLock<CacheIndex>,
    write_lock: Mutex<()>,
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn key_hash(url: &str) -> String {
    sha256_hex(url.as_bytes())
}

fn scan_initial_index(dir: &Path) -> CacheIndex {
    let mut idx = CacheIndex::default();
    let Ok(read_dir) = fs::read_dir(dir) else {
        return idx;
    };
    let mut bin_paths: Vec<PathBuf> = Vec::new();
    for item in read_dir.flatten() {
        let path = item.path();
        match path.extension().and_then(|e| e.to_str()) {
            Some("tmp") => {
                let _ = fs::remove_file(&path);
                continue;
            }
            Some("bin") => {
                bin_paths.push(path);
                continue;
            }
            Some("meta") => {}
            _ => continue,
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let bin_path = path.with_extension("bin");
        let Ok(bin_md) = fs::metadata(&bin_path) else {
            let _ = fs::remove_file(&path);
            continue;
        };
        let Ok(meta_raw) = fs::read_to_string(&path) else {
            let _ = fs::remove_file(&path);
            let _ = fs::remove_file(&bin_path);
            continue;
        };
        let Ok(meta) = serde_json::from_str::<CacheMeta>(&meta_raw) else {
            let _ = fs::remove_file(&path);
            let _ = fs::remove_file(&bin_path);
            continue;
        };
        let size = bin_md.len();
        idx.total_bytes = idx.total_bytes.saturating_add(size);
        idx.entries.insert(
            stem.to_string(),
            IndexEntry {
                content_type: Arc::from(meta.content_type),
                size_bytes: size,
                last_accessed_ms: AtomicU64::new(meta.last_accessed_ms),
                last_persisted_ms: meta.last_accessed_ms,
            },
        );
    }
    // Reclaim orphaned .bin files whose .meta was lost on crash
    for bin_path in bin_paths {
        let has_entry = bin_path
            .file_stem()
            .and_then(|s| s.to_str())
            .is_some_and(|stem| idx.entries.contains_key(stem));
        if !has_entry {
            let _ = fs::remove_file(&bin_path);
        }
    }
    idx
}

impl MediaCache {
    pub fn new(dir: PathBuf, max_mb: u32) -> Result<Self> {
        fs::create_dir_all(&dir)?;
        let cap = (max_mb.max(32) as u64) * 1024 * 1024;
        let initial = scan_initial_index(&dir);
        Ok(Self {
            dir,
            max_bytes: AtomicU64::new(cap),
            index: RwLock::new(initial),
            write_lock: Mutex::new(()),
        })
    }

    pub fn set_max_mb(&self, max_mb: u32) {
        let cap = (max_mb.max(32) as u64) * 1024 * 1024;
        self.max_bytes.store(cap, Ordering::Relaxed);
        let current = self.index.read().expect("cache index lock").total_bytes;
        if current > cap {
            let _ = self.evict_if_needed();
        }
    }

    pub fn max_bytes(&self) -> u64 {
        self.max_bytes.load(Ordering::Relaxed)
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn paths_for_hash(&self, h: &str) -> (PathBuf, PathBuf) {
        (self.dir.join(format!("{h}.bin")), self.dir.join(format!("{h}.meta")))
    }

    /// Synchronous zero-disk check for async handlers: resolves hot-RAM hits and guaranteed misses
    /// immediately without spawning a blocking thread, while updating LRU timestamps lock-free.
    pub fn get_fast_memory(&self, url: &str) -> FastCacheLookup {
        let h = key_hash(url);
        let guard = self.index.read().expect("cache index lock");
        if let Some(hot) = guard.hot_ram.get(&h) {
            let now = now_unix_ms();
            hot.last_accessed_ms.store(now, Ordering::Relaxed);
            if let Some(entry) = guard.entries.get(&h) {
                entry.last_accessed_ms.store(now, Ordering::Relaxed);
            }
            return FastCacheLookup::Hit(hot.bytes.clone(), hot.content_type.to_string());
        }
        if guard.entries.contains_key(&h) {
            FastCacheLookup::OnDisk
        } else {
            FastCacheLookup::Miss
        }
    }

    pub fn get(&self, url: &str) -> Option<(Vec<u8>, String)> {
        let h = key_hash(url);
        let (ct, last_persisted, size_bytes) = {
            let guard = self.index.read().expect("cache index lock");
            if let Some(hot) = guard.hot_ram.get(&h) {
                let now = now_unix_ms();
                hot.last_accessed_ms.store(now, Ordering::Relaxed);
                if let Some(entry) = guard.entries.get(&h) {
                    entry.last_accessed_ms.store(now, Ordering::Relaxed);
                }
                return Some((hot.bytes.clone(), hot.content_type.to_string()));
            }
            let entry = guard.entries.get(&h)?;
            (
                entry.content_type.clone(),
                entry.last_persisted_ms,
                entry.size_bytes,
            )
        };

        let (bin_path, meta_path) = self.paths_for_hash(&h);
        let Ok(bytes) = fs::read(&bin_path) else {
            let mut guard = self.index.write().expect("cache index lock");
            if let Some(old) = guard.entries.remove(&h) {
                guard.total_bytes = guard.total_bytes.saturating_sub(old.size_bytes);
            }
            guard.remove_hot(&h);
            return None;
        };

        let now = now_unix_ms();
        let should_persist = now.saturating_sub(last_persisted) > 30_000;
        {
            let mut guard = self.index.write().expect("cache index lock");
            if let Some(entry) = guard.entries.get_mut(&h) {
                entry.last_accessed_ms.store(now, Ordering::Relaxed);
                if should_persist {
                    entry.last_persisted_ms = now;
                }
            }
            if bytes.len() <= MAX_HOT_RAM_ITEM_BYTES {
                guard.insert_hot(h.clone(), ct.clone(), bytes.clone(), now);
            }
        }

        if should_persist && let Ok(_guard) = self.write_lock.try_lock() {
            let meta = CacheMeta {
                content_type: ct.to_string(),
                size_bytes,
                last_accessed_ms: now,
            };
            if let Ok(updated) = serde_json::to_vec(&meta) {
                let tmp_meta = meta_path.with_extension(format!("meta.{}.tmp", uuid::Uuid::new_v4()));
                if fs::write(&tmp_meta, updated).is_ok() {
                    let _ = fs::rename(&tmp_meta, &meta_path);
                } else {
                    let _ = fs::remove_file(&tmp_meta);
                }
            }
        }

        Some((bytes, ct.to_string()))
    }

    pub fn put(&self, url: &str, content_type: &str, bytes: &[u8]) -> Result<()> {
        if bytes.is_empty() || bytes.len() > MAX_CACHEABLE_OBJECT_BYTES {
            return Ok(());
        }
        let h = key_hash(url);
        let now = now_unix_ms();
        let new_size = bytes.len() as u64;

        let need_evict = {
            let _guard = self.write_lock.lock().expect("cache lock poisoned");
            fs::create_dir_all(&self.dir)?;
            let (bin_path, meta_path) = self.paths_for_hash(&h);

            let suffix = uuid::Uuid::new_v4();
            let tmp_bin = bin_path.with_extension(format!("bin.{suffix}.tmp"));
            if let Err(e) = fs::write(&tmp_bin, bytes).and_then(|()| fs::rename(&tmp_bin, &bin_path)) {
                let _ = fs::remove_file(&tmp_bin);
                return Err(e.into());
            }

            let meta = CacheMeta {
                content_type: content_type.to_string(),
                size_bytes: new_size,
                last_accessed_ms: now,
            };
            let tmp_meta = meta_path.with_extension(format!("meta.{suffix}.tmp"));
            let meta_bytes = serde_json::to_vec(&meta)?;
            if let Err(e) =
                fs::write(&tmp_meta, meta_bytes).and_then(|()| fs::rename(&tmp_meta, &meta_path))
            {
                let _ = fs::remove_file(&tmp_meta);
                return Err(e.into());
            }

            let ct_arc: Arc<str> = Arc::from(content_type);
            let mut idx = self.index.write().expect("cache index lock");
            let old_size = idx.entries.get(&h).map(|e| e.size_bytes).unwrap_or(0);
            idx.total_bytes = idx.total_bytes.saturating_sub(old_size).saturating_add(new_size);
            idx.entries.insert(
                h.clone(),
                IndexEntry {
                    content_type: ct_arc.clone(),
                    size_bytes: new_size,
                    last_accessed_ms: AtomicU64::new(now),
                    last_persisted_ms: now,
                },
            );
            if bytes.len() <= MAX_HOT_RAM_ITEM_BYTES {
                idx.insert_hot(h, ct_arc, bytes.to_vec(), now);
            } else {
                idx.remove_hot(&h);
            }
            idx.total_bytes > self.max_bytes.load(Ordering::Relaxed)
        };

        if need_evict {
            let _ = self.evict_if_needed();
        }
        Ok(())
    }

    pub fn evict_if_needed(&self) -> Result<()> {
        let _guard = self.write_lock.lock().expect("cache lock poisoned");
        let max = self.max_bytes.load(Ordering::Relaxed);

        let to_remove: Vec<String> = {
            let mut idx = self.index.write().expect("cache index lock");
            if idx.total_bytes <= max {
                return Ok(());
            }

            let mut order: Vec<(u64, u64, String)> = idx
                .entries
                .iter()
                .map(|(k, v)| (v.last_accessed_ms.load(Ordering::Relaxed), v.size_bytes, k.clone()))
                .collect();
            order.sort_by_key(|(ts, _, _)| *ts);

            let target = (max * 85) / 100;
            let mut total = idx.total_bytes;
            let mut removed = Vec::new();
            for (_, size, key) in order {
                if total <= target {
                    break;
                }
                idx.entries.remove(&key);
                idx.remove_hot(&key);
                total = total.saturating_sub(size);
                removed.push(key);
            }
            idx.total_bytes = total;
            removed
        };

        for key in to_remove {
            let (bin_path, meta_path) = self.paths_for_hash(&key);
            let _ = fs::remove_file(&bin_path);
            let _ = fs::remove_file(&meta_path);
        }
        Ok(())
    }

    pub fn stats(&self) -> CacheStats {
        let idx = self.index.read().expect("cache index lock");
        CacheStats {
            entry_count: idx.entries.len() as u64,
            total_bytes: idx.total_bytes,
            max_bytes: self.max_bytes.load(Ordering::Relaxed),
            cache_dir: self.dir.display().to_string(),
        }
    }

    pub fn clear(&self) -> Result<CacheStats> {
        let _guard = self.write_lock.lock().expect("cache lock poisoned");
        if let Ok(read_dir) = fs::read_dir(&self.dir) {
            for item in read_dir.flatten() {
                let _ = fs::remove_file(item.path());
            }
        }
        {
            let mut idx = self.index.write().expect("cache index lock");
            idx.entries.clear();
            idx.total_bytes = 0;
            idx.hot_ram.clear();
            idx.hot_ram_bytes = 0;
        }
        drop(_guard);
        Ok(self.stats())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn cache_put_get_lru_evict_and_clear() {
        let dir = std::env::temp_dir().join(format!("booruplane_cache_{}", Uuid::new_v4()));
        let cache = MediaCache::new(dir.clone(), 32).unwrap();
        cache.max_bytes.store(250, Ordering::Relaxed);

        let url1 = "https://wimg.rule34.xxx/thumb/1.jpg?111";
        let url2 = "https://wimg.rule34.xxx/thumb/2.jpg?222";
        let url3 = "https://wimg.rule34.xxx/thumb/3.jpg?333";

        cache.put(url1, "image/jpeg", &[1u8; 100]).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        cache.put(url2, "image/jpeg", &[2u8; 100]).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        cache.put(url3, "image/jpeg", &[3u8; 100]).unwrap();

        assert!(cache.get(url1).is_none(), "oldest item should be evicted");
        let (bytes2, ct2) = cache.get(url2).unwrap();
        assert_eq!(bytes2.len(), 100);
        assert_eq!(ct2, "image/jpeg");
        assert!(cache.get(url3).is_some());

        let st = cache.stats();
        assert_eq!(st.entry_count, 2);
        assert_eq!(st.total_bytes, 200);

        let cleared = cache.clear().unwrap();
        assert_eq!(cleared.entry_count, 0);
        assert_eq!(cleared.total_bytes, 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn hot_ram_hits_refresh_lru_order_and_startup_cleans_orphans() {
        let dir = std::env::temp_dir().join(format!("booruplane_cache_lru_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("orphan.bin"), b"stale").unwrap();
        fs::write(dir.join("partial.bin.123.tmp"), b"stale").unwrap();

        let cache = MediaCache::new(dir.clone(), 32).unwrap();
        assert!(!dir.join("orphan.bin").exists(), "orphan .bin must be reclaimed");
        assert!(!dir.join("partial.bin.123.tmp").exists(), "orphan .tmp must be reclaimed");

        cache.max_bytes.store(250, Ordering::Relaxed);
        let url1 = "https://wimg.rule34.xxx/thumb/lru1.jpg?1";
        let url2 = "https://wimg.rule34.xxx/thumb/lru2.jpg?2";
        let url3 = "https://wimg.rule34.xxx/thumb/lru3.jpg?3";

        cache.put(url1, "image/jpeg", &[1u8; 100]).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(8));
        cache.put(url2, "image/jpeg", &[2u8; 100]).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(8));
        // Touch url1 via hot-RAM lookup -> url2 becomes oldest!
        assert!(matches!(cache.get_fast_memory(url1), FastCacheLookup::Hit(_, _)));
        std::thread::sleep(std::time::Duration::from_millis(8));
        cache.put(url3, "image/jpeg", &[3u8; 100]).unwrap();

        assert!(cache.get(url1).is_some(), "recently touched hot-RAM item must stay");
        assert!(cache.get(url2).is_none(), "untouched older item must be evicted");
        assert!(cache.get(url3).is_some());

        let _ = fs::remove_dir_all(&dir);
    }
}
