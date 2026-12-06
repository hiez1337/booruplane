use booru_core::adapters::rule34::{
    build_rule34_tags_query, compute_has_more, parse_rule34_comments_xml,
    parse_rule34_favorites_html, parse_rule34_posts_json,
};
use booru_core::cache::{MediaCache, MAX_CACHEABLE_OBJECT_BYTES};
use booru_core::db::Database;
use booru_core::download::{render_filename, DownloadManager};
use booru_core::models::{
    AppSettings, DownloadStatus, MediaKind, Post, PostTag, Rating, SearchQuery, SiteId, SortOrder,
    TagCategory,
};
use booru_core::secrets::{extract_cookie_value, parse_rule34_credential_string, SecretStore};
use booru_core::security::{
    is_login_navigation_allowed, login_proxy_profile_tag, normalize_webview_proxy_url,
    validate_external_url, validate_media_url,
};
use booru_core::{adapter_for, build_http_client, build_streaming_client, list_sites};
use std::fs;
use std::sync::Arc;
use url::Url;
use uuid::Uuid;

fn sample_post(id: u64, md5: &str) -> Post {
    Post {
        uid: format!("rule34:{id}"),
        site: SiteId::Rule34,
        id,
        md5: md5.to_string(),
        width: 1280,
        height: 720,
        score: 12,
        rating: Rating::Safe,
        preview_url: format!("https://wimg.rule34.xxx/thumbnails/1/thumbnail_{md5}.jpg?{id}"),
        sample_url: format!("https://wimg.rule34.xxx/samples/1/sample_{md5}.jpg?{id}"),
        file_url: format!("https://wimg.rule34.xxx/images/1/{md5}.png?{id}"),
        media_kind: MediaKind::Image,
        file_ext: "png".to_string(),
        tags: vec![
            PostTag {
                name: "cat_ears".to_string(),
                category: TagCategory::General,
            },
            PostTag {
                name: "artist_alpha".to_string(),
                category: TagCategory::Artist,
            },
        ],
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
fn handles_rule34_json_error_shapes_and_zero_dimensions() {
    // Cloudflare HTML page instead of JSON -> clear error
    assert!(parse_rule34_posts_json("<!DOCTYPE html><html>Just a moment...</html>").is_err());

    // JSON null -> empty list
    assert!(parse_rule34_posts_json("null").unwrap().is_empty());

    // Object with auth message -> AUTH_REQUIRED
    let err = parse_rule34_posts_json(r#"{"message":"Missing authentication"}"#).unwrap_err();
    assert!(err.to_string().contains("AUTH_REQUIRED"));

    // Zero dimensions & missing sample_url fallbacks
    let raw = r#"[{
      "id": 77,
      "hash": "abc",
      "width": 0,
      "height": 0,
      "score": -5,
      "rating": "e",
      "preview_url": "",
      "sample_url": "",
      "file_url": "https://api-cdn.rule34.xxx/images/1/abc.gif?77",
      "tags": "animated_gif",
      "parent_id": 0
    }]"#;
    let posts = parse_rule34_posts_json(raw).unwrap();
    assert_eq!(posts.len(), 1);
    assert_eq!(posts[0].width, 1);
    assert_eq!(posts[0].height, 1);
    assert_eq!(posts[0].media_kind, MediaKind::Gif);
    assert_eq!(posts[0].sample_url, posts[0].file_url);
    assert_eq!(posts[0].preview_url, posts[0].file_url);
    assert_eq!(posts[0].rating, Rating::Explicit);
    assert_eq!(posts[0].parent_id, None);
}

#[test]
fn query_builder_avoids_duplicate_metatags_and_respects_tag_cap() {
    let q = SearchQuery {
        site: SiteId::Rule34,
        tags: "cat_ears rating:explicit sort:score:desc -ai_generated".to_string(),
        page: 0,
        limit: 42,
        rating: Some(Rating::Safe),
        sort: SortOrder::Random,
        exclude_ai: true,
        anti_promo: true,
        promo_tags: vec![],
        blacklist: vec![],
    };
    let built = build_rule34_tags_query(&q);
    assert_eq!(built.matches("rating:").count(), 1);
    assert_eq!(built.matches("sort:").count(), 1);
    assert_eq!(built.matches("-ai_generated").count(), 1);

    // >40 user tags shouldn't push extra -ai_generated into API query (client filter still handles it)
    let many_tags = (0..45)
        .map(|i| format!("tag_{i}"))
        .collect::<Vec<_>>()
        .join(" ");
    let q2 = SearchQuery {
        tags: many_tags,
        rating: None,
        sort: SortOrder::Newest,
        exclude_ai: true,
        ..q
    };
    assert!(!build_rule34_tags_query(&q2).contains("-ai_generated"));
}

#[test]
fn favorites_html_dedups_and_handles_empty_or_negative_scores() {
    let (empty, has_more) = parse_rule34_favorites_html("<html><body>No favorites</body></html>");
    assert!(empty.is_empty());
    assert!(!has_more);

    let html = r#"
      <div id="content"><div class="image-list">
        <span class="thumb"><a id="p500" href="?id=500"><img src="https://wimg.rule34.xxx/t1.jpg?500" title="foo score:-3 rating:e"/></a></span>
        <span class="thumb"><a id="p500" href="?id=500"><img src="https://wimg.rule34.xxx/t1.jpg?500" title="foo score:-3 rating:e"/></a></span>
      </div></div>
    "#;
    let (items, more) = parse_rule34_favorites_html(html);
    assert_eq!(items.len(), 1);
    assert!(!more);
    assert_eq!(items[0].score, -3);
    assert_eq!(items[0].rating, Rating::Explicit);
}

#[test]
fn comments_xml_handles_empty_and_entities() {
    assert!(parse_rule34_comments_xml("").unwrap().is_empty());
    let xml = r#"<comments><comment id="9" post_id="1" creator="bob" created_at="2026-01-01" body="&lt;hi&gt; &quot;ok&quot;"/></comments>"#;
    let parsed = parse_rule34_comments_xml(xml).unwrap();
    assert_eq!(parsed.len(), 1);
    assert_eq!(parsed[0].body, "<hi> \"ok\"");
}

#[test]
fn cache_respects_query_suffixes_and_size_limits() {
    let dir = std::env::temp_dir().join(format!("booruplane_inv_cache_{}", Uuid::new_v4()));
    let cache = MediaCache::new(dir.clone(), 64).unwrap();

    // Distinct ?<id> query params MUST map to distinct cache keys
    let u1 = "https://wimg.rule34.xxx/thumbnails/1/thumbnail_x.jpg?1001";
    let u2 = "https://wimg.rule34.xxx/thumbnails/1/thumbnail_x.jpg?1002";
    cache.put(u1, "image/jpeg", b"payload-one").unwrap();
    cache.put(u2, "image/jpeg", b"payload-two").unwrap();
    assert_eq!(cache.get(u1).unwrap().0, b"payload-one");
    assert_eq!(cache.get(u2).unwrap().0, b"payload-two");

    // Empty and oversized (>15 MB) payloads are ignored without error
    cache.put("https://wimg.rule34.xxx/empty.jpg", "image/jpeg", &[]).unwrap();
    assert!(cache.get("https://wimg.rule34.xxx/empty.jpg").is_none());

    let huge = vec![0u8; MAX_CACHEABLE_OBJECT_BYTES + 1];
    cache
        .put("https://wimg.rule34.xxx/huge.jpg", "image/jpeg", &huge)
        .unwrap();
    assert!(cache.get("https://wimg.rule34.xxx/huge.jpg").is_none());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn secret_store_preserves_corrupt_file_and_handles_credential_edge_cases() {
    let dir = std::env::temp_dir().join(format!("booruplane_inv_sec_{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let corrupt_path = dir.join("secrets.json");
    fs::write(&corrupt_path, "{broken-json").unwrap();
    assert!(SecretStore::load_from_path(&corrupt_path).is_err());
    assert_eq!(fs::read_to_string(&corrupt_path).unwrap(), "{broken-json");

    let (k, u) = parse_rule34_credential_string("   ");
    assert!(k.is_none() && u.is_none());

    let _ = fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn download_manager_dedups_by_md5_and_sanitizes_filenames() {
    let dir = std::env::temp_dir().join(format!("booruplane_inv_dl_{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let db = Arc::new(Database::open(&dir.join("dl.db")).unwrap());

    let p = sample_post(909, "md5_existing_hash");
    // Pre-record completed MD5
    db.upsert_download_task(&booru_core::models::DownloadTask {
        id: "prior-1".to_string(),
        site: SiteId::Rule34,
        post_id: 909,
        md5: "md5_existing_hash".to_string(),
        url: p.file_url.clone(),
        preview_url: Some(p.preview_url.clone()),
        filename: "rule34_909_md5_existing_hash.png".to_string(),
        target_path: dir.join("rule34_909_md5_existing_hash.png").display().to_string(),
        total_bytes: Some(123),
        downloaded_bytes: 123,
        status: DownloadStatus::Completed,
        error: None,
        created_at: "2026-01-01T00:00:00Z".to_string(),
    })
    .unwrap();

    let manager = DownloadManager::new(db.list_download_history().unwrap(), 2);
    let settings = AppSettings {
        download_dir: dir.join("out").display().to_string(),
        md5_dedup: true,
        ..AppSettings::default()
    };
    let client = build_http_client(None).unwrap();
    let created = manager
        .enqueue_posts(vec![p.clone()], &settings, client, db.clone())
        .await
        .unwrap();
    assert_eq!(created.len(), 1);
    assert_eq!(created[0].status, DownloadStatus::Skipped);

    // Filename edge cases
    assert_eq!(render_filename("NUL.{ext}", &p), "_NUL.png");
    let long_tpl = format!("{}_{{id}}.{{ext}}", "a".repeat(250));
    let rendered = render_filename(&long_tpl, &p);
    assert!(rendered.len() <= 165);
    assert!(rendered.ends_with(".png"));

    drop(db);
    let _ = fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn planned_adapters_and_security_guards_behave_safely() {
    let sites = list_sites();
    assert_eq!(sites.len(), 3);
    assert!(sites.iter().any(|s| s.id == SiteId::Rule34 && s.active));
    assert!(sites.iter().any(|s| s.id == SiteId::Gelbooru && !s.active));
    assert!(sites.iter().any(|s| s.id == SiteId::Danbooru && !s.active));

    let client = build_http_client(None).unwrap();
    let q = SearchQuery {
        site: SiteId::Gelbooru,
        tags: String::new(),
        page: 0,
        limit: 10,
        rating: None,
        sort: SortOrder::Newest,
        exclude_ai: false,
        anti_promo: true,
        promo_tags: vec![],
        blacklist: vec![],
    };
    assert!(adapter_for(SiteId::Gelbooru)
        .search_posts(&client, None, &q)
        .await
        .is_err());

    assert!(validate_media_url("https://ws-cdn-video.rule34.xxx/v.mp4?555").is_ok());
    assert!(validate_media_url("https://magsrv.com/banner.jpg").is_err());
    assert!(validate_external_url("https://rule34.xxx/").is_ok());
    assert!(validate_external_url("https://[::1]/").is_err());
    assert!(!is_login_navigation_allowed(
        &Url::parse("https://smartfloralab.com/pop").unwrap(),
        SiteId::Rule34
    ));
}

#[test]
fn rule34_parser_handles_lenient_php_json_types_and_has_more_bounds() {
    let messy = r#"[{
      "id": "555123",
      "hash": null,
      "width": "1920",
      "height": "1080",
      "score": "-12",
      "rating": "q",
      "preview_url": "https://wimg.rule34.xxx/thumbnails/1/thumbnail_x.jpg?555123",
      "sample_url": null,
      "file_url": "https://api-cdn-mp4.rule34.xxx/images/1/x.mp4?555123",
      "tags": "cat_ears",
      "source": null,
      "owner": null,
      "change": "1730000000",
      "parent_id": "",
      "has_children": "true",
      "has_notes": "false",
      "has_comments": 1,
      "comment_count": "3",
      "status": null
    }]"#;
    let posts = parse_rule34_posts_json(messy).unwrap();
    assert_eq!(posts.len(), 1);
    let p = &posts[0];
    assert_eq!(p.id, 555123);
    assert_eq!(p.width, 1920);
    assert_eq!(p.score, -12);
    assert_eq!(p.parent_id, None);
    assert!(p.has_children);
    assert!(!p.has_notes);
    assert!(p.has_comments);
    assert_eq!(p.source, None);
    assert_eq!(p.owner, None);

    // has_more boundary checks (must NEVER loop infinitely when raw_len == 0 or limit <= 2)
    assert!(!compute_has_more(0, 1));
    assert!(!compute_has_more(0, 2));
    assert!(!compute_has_more(0, 42));
    assert!(compute_has_more(1, 1));
    assert!(!compute_has_more(1, 2));
    assert!(compute_has_more(2, 2));
    assert!(compute_has_more(40, 42));
    assert!(!compute_has_more(39, 42));
}

#[test]
fn render_filename_preserves_long_names_dotted_artists_and_extensions() {
    let mut p = sample_post(12345678, "0123456789abcdef0123456789abcdef");
    p.file_ext = "mp4".to_string();
    p.tags[1].name = "cool_artist_v1.2_studio".to_string();

    let name = render_filename("{site}_{artist}_{id}_{md5}.{ext}", &p);
    assert!(name.len() > 64, "must not prematurely truncate at 64 chars: {name}");
    assert!(name.ends_with(".mp4"), "extension must be preserved: {name}");
    assert!(name.contains("12345678"), "post id must be preserved: {name}");
    assert!(
        name.contains("0123456789abcdef0123456789abcdef"),
        "md5 must be preserved: {name}"
    );
}

#[tokio::test]
async fn download_manager_disambiguates_batch_collisions_dedups_batch_md5_and_updates_concurrency() {
    let dir = std::env::temp_dir().join(format!("booruplane_inv_batch_{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let db = Arc::new(Database::open(&dir.join("dl.db")).unwrap());
    let manager = DownloadManager::new(vec![], 2);
    manager.set_concurrency(4).await;

    // Two distinct posts that render to the SAME base filename "{artist}.{ext}"
    let p1 = sample_post(101, "md5_one");
    let p2 = sample_post(102, "md5_two");
    // Third post shares MD5 with p1 in the same batch -> should be skipped when md5_dedup=true
    let p3 = sample_post(103, "md5_one");

    let settings = AppSettings {
        download_dir: dir.join("out").display().to_string(),
        filename_template: "{artist}.{ext}".to_string(),
        md5_dedup: true,
        ..AppSettings::default()
    };
    // Invalid proxy ensures worker won't hit external network; we only test enqueue disambiguation/dedup
    let client = build_streaming_client(Some("http://127.0.0.1:9")).unwrap();
    let created = manager
        .enqueue_posts(vec![p1, p2, p3], &settings, client, db.clone())
        .await
        .unwrap();
    assert_eq!(created.len(), 3);
    assert_ne!(
        created[0].target_path, created[1].target_path,
        "batch filename collisions must be disambiguated"
    );
    assert!(created[0].filename.ends_with(".png"));
    assert!(created[1].filename.ends_with(".png"));
    assert_eq!(created[2].status, DownloadStatus::Skipped);

    // Cancel spawned tasks cleanly
    for t in &created {
        let _ = manager.cancel_task(&t.id, &db).await;
    }

    drop(db);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn webview_proxy_normalization_and_cookie_extraction() {
    assert_eq!(
        normalize_webview_proxy_url("socks5h://127.0.0.1:1080")
            .unwrap()
            .as_str(),
        "socks5://127.0.0.1:1080"
    );
    assert_eq!(
        normalize_webview_proxy_url("http://127.0.0.1:8080")
            .unwrap()
            .as_str(),
        "http://127.0.0.1:8080/"
    );
    assert!(normalize_webview_proxy_url("ftp://127.0.0.1:21").is_none());
    assert!(normalize_webview_proxy_url("   ").is_none());

    assert_eq!(login_proxy_profile_tag(None), "direct");
    let p_url = normalize_webview_proxy_url("socks5h://127.0.0.1:1080").unwrap();
    assert!(login_proxy_profile_tag(Some(&p_url)).starts_with("proxy_"));

    assert_eq!(
        extract_cookie_value("foo=bar; user_id=998877; pass_hash=abc", "user_id").as_deref(),
        Some("998877")
    );
    assert_eq!(extract_cookie_value("foo=bar", "user_id"), None);
}
