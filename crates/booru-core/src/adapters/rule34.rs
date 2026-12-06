use crate::adapters::{apply_post_filters, parse_rule34_blacklist_text, BooruAdapter};
use crate::models::{
    AccountOptionsSnapshot, AccountSyncState, FavoriteActionStatus, FavoriteResult, MediaKind,
    Post, PostComment, PostTag, PreferredCdnLocation, Rating, SearchQuery, SearchResult,
    SiteCredentials, SiteId, SiteInfo, SortOrder, TagCategory, TagSuggestion,
};
use crate::secrets::extract_cookie_value;
use crate::util::{now_rfc3339, unescape_xml_entities, unix_secs_to_rfc3339};
use anyhow::{bail, Context, Result};
use serde::de::{self, Deserializer, Visitor};
use serde::Deserialize;
use std::collections::HashSet;
use std::fmt;
use std::sync::Arc;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use url::Url;

const API_BASE: &str = "https://api.rule34.xxx/index.php";
const SITE_BASE: &str = "https://rule34.xxx";
const AC_PRIMARY: &str = "https://ac.rule34.xxx/public/autocomplete.php";
const AC_FALLBACK: &str = "https://api.rule34.xxx/autocomplete.php";

pub struct Rule34Adapter;

impl Rule34Adapter {
    pub fn new() -> Self {
        Self
    }
}

impl Default for Rule34Adapter {
    fn default() -> Self {
        Self::new()
    }
}

// --- Zero-allocation lenient serde Visitors for PHP/Rule34 JSON payloads ---

fn de_string_or_null<'de, D>(deserializer: D) -> std::result::Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    struct V;
    impl<'de> Visitor<'de> for V {
        type Value = String;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("string, number, bool, or null")
        }
        fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<Self::Value, E> {
            Ok(v.to_string())
        }
        fn visit_string<E: de::Error>(self, v: String) -> std::result::Result<Self::Value, E> {
            Ok(v)
        }
        fn visit_i64<E: de::Error>(self, v: i64) -> std::result::Result<Self::Value, E> {
            Ok(v.to_string())
        }
        fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<Self::Value, E> {
            Ok(v.to_string())
        }
        fn visit_f64<E: de::Error>(self, v: f64) -> std::result::Result<Self::Value, E> {
            Ok(v.to_string())
        }
        fn visit_bool<E: de::Error>(self, v: bool) -> std::result::Result<Self::Value, E> {
            Ok(v.to_string())
        }
        fn visit_none<E: de::Error>(self) -> std::result::Result<Self::Value, E> {
            Ok(String::new())
        }
        fn visit_unit<E: de::Error>(self) -> std::result::Result<Self::Value, E> {
            Ok(String::new())
        }
        fn visit_some<D2: Deserializer<'de>>(self, d: D2) -> std::result::Result<Self::Value, D2::Error> {
            d.deserialize_any(self)
        }
    }
    deserializer.deserialize_any(V)
}

fn de_u64_lenient<'de, D>(deserializer: D) -> std::result::Result<u64, D::Error>
where
    D: Deserializer<'de>,
{
    struct V;
    impl<'de> Visitor<'de> for V {
        type Value = u64;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("u64 or numeric string")
        }
        fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<u64, E> {
            Ok(v)
        }
        fn visit_i64<E: de::Error>(self, v: i64) -> std::result::Result<u64, E> {
            u64::try_from(v).map_err(|_| E::custom("negative u64"))
        }
        fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<u64, E> {
            v.trim()
                .parse::<u64>()
                .map_err(|_| E::custom("invalid u64 string"))
        }
    }
    deserializer.deserialize_any(V)
}

fn de_opt_u64_lenient<'de, D>(deserializer: D) -> std::result::Result<Option<u64>, D::Error>
where
    D: Deserializer<'de>,
{
    struct V;
    impl<'de> Visitor<'de> for V {
        type Value = Option<u64>;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("optional u64 or numeric string")
        }
        fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<Option<u64>, E> {
            Ok(Some(v))
        }
        fn visit_i64<E: de::Error>(self, v: i64) -> std::result::Result<Option<u64>, E> {
            Ok(u64::try_from(v).ok())
        }
        fn visit_f64<E: de::Error>(self, v: f64) -> std::result::Result<Option<u64>, E> {
            Ok(if v.is_finite() && v >= 0.0 { Some(v as u64) } else { None })
        }
        fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<Option<u64>, E> {
            let t = v.trim();
            Ok(if t.is_empty() { None } else { t.parse::<u64>().ok() })
        }
        fn visit_none<E: de::Error>(self) -> std::result::Result<Option<u64>, E> {
            Ok(None)
        }
        fn visit_unit<E: de::Error>(self) -> std::result::Result<Option<u64>, E> {
            Ok(None)
        }
        fn visit_some<D2: Deserializer<'de>>(self, d: D2) -> std::result::Result<Option<u64>, D2::Error> {
            d.deserialize_any(self)
        }
    }
    deserializer.deserialize_any(V)
}

fn de_u32_lenient<'de, D>(deserializer: D) -> std::result::Result<u32, D::Error>
where
    D: Deserializer<'de>,
{
    struct V;
    impl<'de> Visitor<'de> for V {
        type Value = u32;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("u32, numeric string, or null")
        }
        fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<u32, E> {
            Ok(u32::try_from(v).unwrap_or(0))
        }
        fn visit_i64<E: de::Error>(self, v: i64) -> std::result::Result<u32, E> {
            Ok(u32::try_from(v).unwrap_or(0))
        }
        fn visit_f64<E: de::Error>(self, v: f64) -> std::result::Result<u32, E> {
            Ok(if v.is_finite() && v >= 0.0 && v <= u32::MAX as f64 { v as u32 } else { 0 })
        }
        fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<u32, E> {
            Ok(v.trim().parse::<u32>().unwrap_or(0))
        }
        fn visit_none<E: de::Error>(self) -> std::result::Result<u32, E> {
            Ok(0)
        }
        fn visit_unit<E: de::Error>(self) -> std::result::Result<u32, E> {
            Ok(0)
        }
        fn visit_some<D2: Deserializer<'de>>(self, d: D2) -> std::result::Result<u32, D2::Error> {
            d.deserialize_any(self)
        }
    }
    deserializer.deserialize_any(V)
}

fn de_i64_lenient<'de, D>(deserializer: D) -> std::result::Result<i64, D::Error>
where
    D: Deserializer<'de>,
{
    struct V;
    impl<'de> Visitor<'de> for V {
        type Value = i64;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("i64, numeric string, or null")
        }
        fn visit_i64<E: de::Error>(self, v: i64) -> std::result::Result<i64, E> {
            Ok(v)
        }
        fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<i64, E> {
            Ok(i64::try_from(v).unwrap_or(i64::MAX))
        }
        fn visit_f64<E: de::Error>(self, v: f64) -> std::result::Result<i64, E> {
            Ok(if v.is_finite() { v as i64 } else { 0 })
        }
        fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<i64, E> {
            Ok(v.trim().parse::<i64>().unwrap_or(0))
        }
        fn visit_none<E: de::Error>(self) -> std::result::Result<i64, E> {
            Ok(0)
        }
        fn visit_unit<E: de::Error>(self) -> std::result::Result<i64, E> {
            Ok(0)
        }
        fn visit_some<D2: Deserializer<'de>>(self, d: D2) -> std::result::Result<i64, D2::Error> {
            d.deserialize_any(self)
        }
    }
    deserializer.deserialize_any(V)
}

fn de_opt_i64_lenient<'de, D>(deserializer: D) -> std::result::Result<Option<i64>, D::Error>
where
    D: Deserializer<'de>,
{
    struct V;
    impl<'de> Visitor<'de> for V {
        type Value = Option<i64>;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("optional i64 or numeric string")
        }
        fn visit_i64<E: de::Error>(self, v: i64) -> std::result::Result<Option<i64>, E> {
            Ok(Some(v))
        }
        fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<Option<i64>, E> {
            Ok(i64::try_from(v).ok())
        }
        fn visit_f64<E: de::Error>(self, v: f64) -> std::result::Result<Option<i64>, E> {
            Ok(if v.is_finite() { Some(v as i64) } else { None })
        }
        fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<Option<i64>, E> {
            let t = v.trim();
            Ok(if t.is_empty() { None } else { t.parse::<i64>().ok() })
        }
        fn visit_none<E: de::Error>(self) -> std::result::Result<Option<i64>, E> {
            Ok(None)
        }
        fn visit_unit<E: de::Error>(self) -> std::result::Result<Option<i64>, E> {
            Ok(None)
        }
        fn visit_some<D2: Deserializer<'de>>(self, d: D2) -> std::result::Result<Option<i64>, D2::Error> {
            d.deserialize_any(self)
        }
    }
    deserializer.deserialize_any(V)
}

fn de_opt_bool_lenient<'de, D>(deserializer: D) -> std::result::Result<Option<bool>, D::Error>
where
    D: Deserializer<'de>,
{
    struct V;
    impl<'de> Visitor<'de> for V {
        type Value = Option<bool>;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("optional bool, number, or boolean string")
        }
        fn visit_bool<E: de::Error>(self, v: bool) -> std::result::Result<Option<bool>, E> {
            Ok(Some(v))
        }
        fn visit_i64<E: de::Error>(self, v: i64) -> std::result::Result<Option<bool>, E> {
            Ok(Some(v != 0))
        }
        fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<Option<bool>, E> {
            Ok(Some(v != 0))
        }
        fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<Option<bool>, E> {
            let t = v.trim();
            if t.eq_ignore_ascii_case("true") || t == "1" || t.eq_ignore_ascii_case("yes") {
                Ok(Some(true))
            } else if t.eq_ignore_ascii_case("false")
                || t == "0"
                || t.eq_ignore_ascii_case("no")
                || t.is_empty()
            {
                Ok(Some(false))
            } else {
                Ok(None)
            }
        }
        fn visit_none<E: de::Error>(self) -> std::result::Result<Option<bool>, E> {
            Ok(None)
        }
        fn visit_unit<E: de::Error>(self) -> std::result::Result<Option<bool>, E> {
            Ok(None)
        }
        fn visit_some<D2: Deserializer<'de>>(self, d: D2) -> std::result::Result<Option<bool>, D2::Error> {
            d.deserialize_any(self)
        }
    }
    deserializer.deserialize_any(V)
}

#[derive(Debug, Deserialize)]
struct RawRule34TagInfo {
    #[serde(default, deserialize_with = "de_string_or_null")]
    tag: String,
    #[serde(default, rename = "type", deserialize_with = "de_string_or_null")]
    tag_type: String,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum RawTagInfoField {
    Array(Vec<RawRule34TagInfo>),
    JsonString(String),
    Other(de::IgnoredAny),
}

#[derive(Debug, Deserialize)]
struct RawRule34Post {
    #[serde(deserialize_with = "de_u64_lenient")]
    id: u64,
    #[serde(default, deserialize_with = "de_string_or_null")]
    hash: String,
    #[serde(default, deserialize_with = "de_u32_lenient")]
    width: u32,
    #[serde(default, deserialize_with = "de_u32_lenient")]
    height: u32,
    #[serde(default, deserialize_with = "de_i64_lenient")]
    score: i64,
    #[serde(default, deserialize_with = "de_string_or_null")]
    rating: String,
    #[serde(default, deserialize_with = "de_string_or_null")]
    preview_url: String,
    #[serde(default, deserialize_with = "de_string_or_null")]
    sample_url: String,
    #[serde(default, deserialize_with = "de_string_or_null")]
    file_url: String,
    #[serde(default, deserialize_with = "de_string_or_null")]
    tags: String,
    #[serde(default)]
    tag_info: Option<RawTagInfoField>,
    #[serde(default, deserialize_with = "de_string_or_null")]
    source: String,
    #[serde(default, deserialize_with = "de_string_or_null")]
    owner: String,
    #[serde(default, deserialize_with = "de_opt_i64_lenient")]
    change: Option<i64>,
    #[serde(default, deserialize_with = "de_opt_u64_lenient")]
    parent_id: Option<u64>,
    #[serde(default, deserialize_with = "de_opt_bool_lenient")]
    has_children: Option<bool>,
    #[serde(default, deserialize_with = "de_opt_bool_lenient")]
    has_notes: Option<bool>,
    #[serde(default, deserialize_with = "de_opt_bool_lenient")]
    has_comments: Option<bool>,
    #[serde(default, deserialize_with = "de_opt_u64_lenient")]
    comment_count: Option<u64>,
    #[serde(default, deserialize_with = "de_string_or_null")]
    status: String,
}

#[derive(Debug, Deserialize)]
struct RawAutocompleteItem {
    #[serde(default)]
    label: String,
    #[serde(default)]
    value: String,
    #[serde(default, rename = "type")]
    tag_type: Option<String>,
}

fn extract_ext_from_url(raw_url: &str) -> String {
    let without_query = raw_url.split('?').next().unwrap_or(raw_url);
    let file_part = without_query.rsplit('/').next().unwrap_or("");
    if let Some((_, ext)) = file_part.rsplit_once('.') {
        let lower = ext.trim().to_ascii_lowercase();
        if !lower.is_empty() && lower.len() <= 5 && lower.chars().all(|c| c.is_ascii_alphanumeric())
        {
            return lower;
        }
    }
    "jpg".to_string()
}

fn parse_tag_info(raw_info: Option<RawTagInfoField>, fallback_tags: &str) -> Vec<PostTag> {
    let parsed: Option<Vec<RawRule34TagInfo>> = match raw_info {
        Some(RawTagInfoField::Array(arr)) => Some(arr),
        Some(RawTagInfoField::JsonString(s)) if !s.trim().is_empty() => {
            serde_json::from_str(&s).ok()
        }
        _ => None,
    };
    if let Some(list) = parsed
        && !list.is_empty()
    {
        return list
            .into_iter()
            .filter(|t| !t.tag.trim().is_empty())
            .map(|t| PostTag {
                name: t.tag.trim().to_string(),
                category: TagCategory::from_raw(&t.tag_type),
            })
            .collect();
    }

    fallback_tags
        .split_whitespace()
        .filter(|s| !s.is_empty())
        .map(|s| PostTag {
            name: s.to_string(),
            category: TagCategory::General,
        })
        .collect()
}

fn raw_to_post(raw: RawRule34Post) -> Post {
    let _ = raw.status;
    let file_url = if !raw.file_url.trim().is_empty() {
        raw.file_url.trim().to_string()
    } else if !raw.sample_url.trim().is_empty() {
        raw.sample_url.trim().to_string()
    } else {
        raw.preview_url.trim().to_string()
    };

    let sample_url = if !raw.sample_url.trim().is_empty() {
        raw.sample_url.trim().to_string()
    } else {
        file_url.clone()
    };

    let preview_url = if !raw.preview_url.trim().is_empty() {
        raw.preview_url.trim().to_string()
    } else {
        sample_url.clone()
    };

    let file_ext = extract_ext_from_url(&file_url);
    let media_kind = MediaKind::from_ext(&file_ext);
    let tags = parse_tag_info(raw.tag_info, &raw.tags);
    let created_at = raw.change.map(unix_secs_to_rfc3339);

    let parent_id = raw.parent_id.filter(|&id| id > 0);
    let source = {
        let s = raw.source.trim();
        if s.is_empty() {
            None
        } else {
            Some(s.to_string())
        }
    };
    let owner = {
        let o = raw.owner.trim();
        if o.is_empty() {
            None
        } else {
            Some(o.to_string())
        }
    };

    Post {
        uid: format!("rule34:{}", raw.id),
        site: SiteId::Rule34,
        id: raw.id,
        md5: raw.hash,
        width: raw.width.max(1),
        height: raw.height.max(1),
        score: raw.score,
        rating: Rating::from_raw(&raw.rating),
        preview_url,
        sample_url,
        file_url,
        media_kind,
        file_ext,
        tags,
        source,
        owner,
        created_at,
        parent_id,
        has_children: raw.has_children.unwrap_or(false),
        has_notes: raw.has_notes.unwrap_or(false),
        has_comments: raw.has_comments.unwrap_or(false) || raw.comment_count.unwrap_or(0) > 0,
        page_url: format!("{SITE_BASE}/index.php?page=post&s=view&id={}", raw.id),
    }
}

pub fn build_rule34_tags_query(query: &SearchQuery) -> String {
    let mut tokens: Vec<String> = query
        .tags
        .split_whitespace()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .collect();

    if let Some(rating) = query.rating
        && let Some(rt) = rating.as_rule34_query_tag()
        && !tokens
            .iter()
            .any(|t| t.to_ascii_lowercase().starts_with("rating:"))
    {
        tokens.push(rt.to_string());
    }

    if !tokens
        .iter()
        .any(|t| t.to_ascii_lowercase().starts_with("sort:"))
    {
        match query.sort {
            SortOrder::Newest => {}
            SortOrder::Score => tokens.push("sort:score:desc".to_string()),
            SortOrder::Updated => tokens.push("sort:updated:desc".to_string()),
            SortOrder::Random => tokens.push("sort:random".to_string()),
        }
    }

    if query.exclude_ai
        && tokens.len() < 40
        && !tokens
            .iter()
            .any(|t| t.eq_ignore_ascii_case("-ai_generated"))
    {
        tokens.push("-ai_generated".to_string());
    }

    tokens.join(" ")
}

/// Parses a Rule34 JSON post response directly without intermediate `serde_json::Value` trees
/// on the hot array path, while still detecting empty bodies, `null`, object wrappers, and string auth errors.
pub fn parse_rule34_posts_json(body: &str) -> Result<Vec<Post>> {
    let trimmed = body.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(Vec::new());
    }

    // Fast path: direct streaming deserialize of JSON array (99% of API responses)
    if trimmed.starts_with('[') {
        let raw_posts: Vec<RawRule34Post> = serde_json::from_str(trimmed)
            .context("failed decoding Rule34 posts array")?;
        return Ok(raw_posts.into_iter().map(raw_to_post).collect());
    }

    let val: serde_json::Value = serde_json::from_str(trimmed).with_context(|| {
        let preview: String = trimmed.chars().take(160).collect();
        format!("Rule34 API returned unexpected non-JSON payload: {preview}")
    })?;

    match val {
        serde_json::Value::String(msg) => {
            if msg.to_ascii_lowercase().contains("missing authentication") {
                bail!(
                    "AUTH_REQUIRED: Rule34.xxx API требует авторизацию (&user_id + &api_key). Откройте окно входа или введите API-ключ в настройках."
                );
            }
            bail!("Rule34 API error: {msg}");
        }
        serde_json::Value::Object(map) => {
            if let Some(msg) = map.get("message").and_then(|m| m.as_str()) {
                if msg.to_ascii_lowercase().contains("auth") {
                    bail!("AUTH_REQUIRED: {msg}");
                }
                bail!("Rule34 API error: {msg}");
            }
            if let Some(posts_val) = map.get("post") {
                let raw_posts: Vec<RawRule34Post> = serde_json::from_value(posts_val.clone())
                    .context("failed decoding Rule34 posts object")?;
                return Ok(raw_posts.into_iter().map(raw_to_post).collect());
            }
            Ok(Vec::new())
        }
        serde_json::Value::Array(_) => {
            let raw_posts: Vec<RawRule34Post> =
                serde_json::from_value(val).context("failed decoding Rule34 posts array")?;
            Ok(raw_posts.into_iter().map(raw_to_post).collect())
        }
        serde_json::Value::Null => Ok(Vec::new()),
        other => bail!("Rule34 API returned unexpected JSON value: {other}"),
    }
}

// --- Zero-dep lightweight XML/HTML tag & attribute helpers ---

fn parse_tag_attrs(tag_body: &str) -> Vec<(String, String)> {
    let bytes = tag_body.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;
    let mut out = Vec::new();

    // Skip tag name
    while i < len && !bytes[i].is_ascii_whitespace() && bytes[i] != b'/' && bytes[i] != b'>' {
        i += 1;
    }

    while i < len {
        while i < len && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        if i >= len || bytes[i] == b'>' {
            break;
        }
        let name_start = i;
        while i < len
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'='
            && bytes[i] != b'>'
            && bytes[i] != b'/'
        {
            i += 1;
        }
        let name = tag_body[name_start..i].to_ascii_lowercase();
        if name.is_empty() {
            i += 1;
            continue;
        }

        while i < len && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i < len && bytes[i] == b'=' {
            i += 1;
            while i < len && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            let val = if i < len && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let quote = bytes[i];
                i += 1;
                let val_start = i;
                while i < len && bytes[i] != quote {
                    i += 1;
                }
                let raw = &tag_body[val_start..i];
                if i < len {
                    i += 1;
                }
                unescape_xml_entities(raw)
            } else {
                let val_start = i;
                while i < len && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                    i += 1;
                }
                unescape_xml_entities(&tag_body[val_start..i])
            };
            out.push((name, val));
        } else {
            out.push((name, String::new()));
        }
    }
    out
}

fn find_ascii_ci(haystack: &str, needle: &str) -> Option<usize> {
    let h = haystack.as_bytes();
    let n = needle.as_bytes();
    if n.is_empty() || n.len() > h.len() {
        return None;
    }
    h.windows(n.len())
        .position(|w| w.eq_ignore_ascii_case(n))
}

fn find_tag_end(s: &str, start: usize) -> Option<usize> {
    let bytes = s.as_bytes();
    let mut i = start;
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        match quote {
            Some(q) => {
                if b == q {
                    quote = None;
                }
            }
            None => {
                if b == b'"' || b == b'\'' {
                    quote = Some(b);
                } else if b == b'>' {
                    return Some(i);
                }
            }
        }
        i += 1;
    }
    None
}

/// If `s[lt..]` starts an HTML/XML comment (`<!--`) or CDATA section (`<![CDATA[`),
/// returns the byte index immediately following its closing delimiter so stray `<` or `'`
/// inside comments/CDATA never confuse tag scanning.
fn skip_markup_special(s: &str, lt: usize) -> Option<usize> {
    let rest = &s[lt..];
    if let Some(after) = rest.strip_prefix("<!--") {
        return Some(
            after
                .find("-->")
                .map(|r| lt + 4 + r + 3)
                .unwrap_or(s.len()),
        );
    }
    if let Some(after) = rest.strip_prefix("<![CDATA[") {
        return Some(
            after
                .find("]]>")
                .map(|r| lt + 9 + r + 3)
                .unwrap_or(s.len()),
        );
    }
    None
}

/// Advances past raw-text HTML elements (`<script>` / `<style>`) so JavaScript `<` comparisons
/// or quotes never confuse the lightweight HTML scanner.
fn skip_raw_text_element(html: &str, pos_after_open: usize, tag_name: &str) -> usize {
    let close_needle = if tag_name.eq_ignore_ascii_case("script") {
        "</script"
    } else {
        "</style"
    };
    if let Some(rel) = find_ascii_ci(&html[pos_after_open..], close_needle) {
        let close_start = pos_after_open + rel;
        if let Some(gt) = html[close_start..].find('>') {
            return close_start + gt + 1;
        }
    }
    html.len()
}

fn attr_val<'a>(attrs: &'a [(String, String)], key: &str) -> Option<&'a str> {
    attrs
        .iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.as_str())
}

fn has_css_class(attrs: &[(String, String)], cls: &str) -> bool {
    attr_val(attrs, "class")
        .is_some_and(|c| c.split_whitespace().any(|tok| tok.eq_ignore_ascii_case(cls)))
}

fn parse_id_in_href(href: &str) -> Option<u64> {
    for sep in ["?id=", "&id="] {
        if let Some(pos) = href.find(sep) {
            let rest = &href[pos + sep.len()..];
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(id) = digits.parse::<u64>() {
                return Some(id);
            }
        }
    }
    None
}

fn parse_trailing_paren_count(label: &str) -> Option<u64> {
    let trimmed = label.trim_end();
    let inner = trimmed.strip_suffix(')')?;
    let open = inner.rfind('(')?;
    let num = &inner[open + 1..];
    if !num.is_empty() && num.bytes().all(|b| b.is_ascii_digit()) {
        num.parse::<u64>().ok()
    } else {
        None
    }
}

fn parse_title_score_rating_tags(title: &str) -> (i64, Rating, Vec<PostTag>, bool) {
    let mut score = 0i64;
    let mut rating = Rating::Unknown;
    let mut tags = Vec::new();
    let mut is_video = false;

    for tok in title.split_whitespace() {
        if let Some(rest) = tok.strip_prefix("score:") {
            if let Ok(v) = rest.parse::<i64>() {
                score = v;
            }
            continue;
        }
        if let Some(rest) = tok.strip_prefix("rating:") {
            rating = Rating::from_raw(rest);
            continue;
        }
        if matches!(tok, "video" | "mp4" | "webm" | "animated_video" | "sound") {
            is_video = true;
        }
        tags.push(PostTag {
            name: tok.to_string(),
            category: TagCategory::General,
        });
    }
    (score, rating, tags, is_video)
}

pub fn parse_rule34_comments_xml(xml: &str) -> Result<Vec<PostComment>> {
    let trimmed = xml.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let mut comments = Vec::new();
    let mut pos = 0usize;

    while let Some(rel_lt) = trimmed[pos..].find('<') {
        let lt = pos + rel_lt;
        if let Some(next_pos) = skip_markup_special(trimmed, lt) {
            pos = next_pos;
            continue;
        }
        let Some(gt) = find_tag_end(trimmed, lt + 1) else {
            bail!("Failed parsing Rule34 comments XML: unclosed tag");
        };
        let inside = trimmed[lt + 1..gt].trim();
        pos = gt + 1;

        if inside.starts_with("comment")
            && inside
                .as_bytes()
                .get("comment".len())
                .is_none_or(|b| b.is_ascii_whitespace() || *b == b'/')
        {
            let attrs = parse_tag_attrs(inside);
            let id = attr_val(&attrs, "id")
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0);
            let post_id = attr_val(&attrs, "post_id")
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0);
            let creator = attr_val(&attrs, "creator").unwrap_or("").to_string();
            let body = attr_val(&attrs, "body").unwrap_or("").to_string();
            let created_at = attr_val(&attrs, "created_at").unwrap_or("").to_string();

            if id > 0 || !body.is_empty() {
                comments.push(PostComment {
                    id,
                    post_id,
                    creator,
                    body,
                    created_at,
                });
            }
        }
    }

    Ok(comments)
}

#[derive(Debug, Clone)]
pub struct ParsedFavoriteThumb {
    pub id: u64,
    pub preview_url: String,
    pub tags: Vec<PostTag>,
    pub score: i64,
    pub rating: Rating,
    pub is_video: bool,
}

impl ParsedFavoriteThumb {
    pub fn from_raw(id: u64, preview_url: String, title: &str) -> Self {
        let normalized_preview = if preview_url.starts_with("//") {
            format!("https:{preview_url}")
        } else {
            preview_url
        };
        let (score, rating, tags, is_video) = parse_title_score_rating_tags(title);
        Self {
            id,
            preview_url: normalized_preview,
            tags,
            score,
            rating,
            is_video,
        }
    }
}

/// Zero-dependency HTML parser for Rule34.xxx favorites pages.
pub fn parse_rule34_favorites_html(html: &str) -> (Vec<ParsedFavoriteThumb>, bool) {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut has_next_link = false;

    let mut pos = 0usize;
    let mut in_thumb = false;
    let mut thumb_depth = 0usize;
    let mut thumb_tag_name = "";
    let mut cur_id: Option<u64> = None;
    let mut cur_src: Option<String> = None;
    let mut cur_title = String::new();
    let mut in_paginator = false;
    let mut paginator_depth = 0usize;

    while let Some(rel_lt) = html[pos..].find('<') {
        let lt = pos + rel_lt;
        if let Some(next_pos) = skip_markup_special(html, lt) {
            pos = next_pos;
            continue;
        }
        let Some(gt) = find_tag_end(html, lt + 1) else {
            break;
        };
        let raw_inside = html[lt + 1..gt].trim();
        pos = gt + 1;
        if raw_inside.is_empty() || raw_inside.starts_with('!') || raw_inside.starts_with('?') {
            continue;
        }

        let is_closing = raw_inside.starts_with('/');
        let tag_body = if is_closing {
            raw_inside[1..].trim_start()
        } else {
            raw_inside
        };
        let is_self_closing = raw_inside.ends_with('/');
        let tag_name_end = tag_body
            .find(|c: char| c.is_ascii_whitespace() || c == '/')
            .unwrap_or(tag_body.len());
        let tag_name = &tag_body[..tag_name_end];

        if !is_closing
            && !is_self_closing
            && (tag_name.eq_ignore_ascii_case("script") || tag_name.eq_ignore_ascii_case("style"))
        {
            pos = skip_raw_text_element(html, pos, tag_name);
            continue;
        }

        if is_closing {
            if in_thumb && tag_name.eq_ignore_ascii_case(thumb_tag_name) {
                thumb_depth = thumb_depth.saturating_sub(1);
                if thumb_depth == 0 {
                    if let (Some(id), Some(src)) = (cur_id.take(), cur_src.take())
                        && seen.insert(id)
                    {
                        out.push(ParsedFavoriteThumb::from_raw(id, src, &cur_title));
                    }
                    cur_title.clear();
                    in_thumb = false;
                }
            }
            if in_paginator && tag_name.eq_ignore_ascii_case("div") {
                paginator_depth = paginator_depth.saturating_sub(1);
                if paginator_depth == 0 {
                    in_paginator = false;
                }
            }
            continue;
        }

        if tag_name.eq_ignore_ascii_case("div") {
            let attrs = parse_tag_attrs(tag_body);
            if in_paginator {
                if !is_self_closing {
                    paginator_depth += 1;
                }
            } else if attr_val(&attrs, "id") == Some("paginator") && !is_self_closing {
                in_paginator = true;
                paginator_depth = 1;
            }
            if !in_thumb && has_css_class(&attrs, "thumb") && !is_self_closing {
                in_thumb = true;
                thumb_depth = 1;
                thumb_tag_name = "div";
                cur_id = None;
                cur_src = None;
                cur_title.clear();
            } else if in_thumb && thumb_tag_name == "div" && !is_self_closing {
                thumb_depth += 1;
            }
            continue;
        }

        if tag_name.eq_ignore_ascii_case("span") {
            let attrs = parse_tag_attrs(tag_body);
            if !in_thumb && has_css_class(&attrs, "thumb") && !is_self_closing {
                in_thumb = true;
                thumb_depth = 1;
                thumb_tag_name = "span";
                cur_id = None;
                cur_src = None;
                cur_title.clear();
            } else if in_thumb && thumb_tag_name == "span" && !is_self_closing {
                thumb_depth += 1;
            }
            continue;
        }

        if in_thumb && tag_name.eq_ignore_ascii_case("a") && cur_id.is_none() {
            let attrs = parse_tag_attrs(tag_body);
            let id_from_attr = attr_val(&attrs, "id")
                .and_then(|s| s.strip_prefix('p'))
                .and_then(|s| s.parse::<u64>().ok());
            let id_from_href = attr_val(&attrs, "href").and_then(parse_id_in_href);
            cur_id = id_from_attr.or(id_from_href);
            continue;
        }

        if in_thumb && tag_name.eq_ignore_ascii_case("img") && cur_src.is_none() {
            let attrs = parse_tag_attrs(tag_body);
            let raw_src = attr_val(&attrs, "src")
                .or_else(|| attr_val(&attrs, "data-original"))
                .unwrap_or("")
                .trim();
            if !raw_src.is_empty() {
                cur_src = Some(raw_src.to_string());
                cur_title = attr_val(&attrs, "title").unwrap_or("").to_string();
            }
            continue;
        }

        if in_paginator && tag_name.eq_ignore_ascii_case("a") {
            let attrs = parse_tag_attrs(tag_body);
            let is_next = attr_val(&attrs, "alt")
                .is_some_and(|v| v.eq_ignore_ascii_case("next"))
                || attr_val(&attrs, "name").is_some_and(|v| v.eq_ignore_ascii_case("next"));
            if is_next {
                has_next_link = true;
            }
        }
    }

    let has_more = has_next_link || out.len() >= 50;
    (out, has_more)
}

#[derive(Debug, Clone, Default)]
pub struct ParsedAccountOptionsForm {
    pub logged_in: bool,
    pub action: String,
    pub csrf: Option<String>,
    pub blacklist_raw: String,
    pub fields: Vec<(String, String)>,
}

fn is_anonymous_rule34_options_html(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    if lower.contains("you are not logged in") || lower.contains("id=\"user-login\"") {
        return true;
    }
    // Live Rule34 anonymous `s=options` still emits a `<input name="csrf">` field alongside
    // `&api_key=&user_id=2` in the API credentials textarea and empty rate-limit numbers.
    let has_guest_uid = lower.contains("&amp;api_key=&amp;user_id=2<")
        || lower.contains("&api_key=&user_id=2<")
        || lower.contains("&amp;api_key=&amp;user_id=2&")
        || lower.contains("&api_key=&user_id=2&");
    let has_empty_rate_limit = lower.contains("limit of <b></b> requests every <b></b> second");
    has_guest_uid || has_empty_rate_limit
}

/// Extracts form fields (including `csrf`, `tags`, `cthreshold`, `pthreshold`, `my_tags`,
/// `mobile_layout`, `patreon_email`) from Rule34.xxx `index.php?page=account&s=options` HTML.
pub fn parse_rule34_account_options_html(html: &str) -> ParsedAccountOptionsForm {
    let mut res = ParsedAccountOptionsForm {
        action: "index.php?page=account&s=options".to_string(),
        ..Default::default()
    };
    let Some(edit_idx) = find_ascii_ci(html, "id=\"user-edit\"")
        .or_else(|| find_ascii_ci(html, "id='user-edit'"))
    else {
        return res;
    };
    let slice = &html[edit_idx..];
    let Some(form_rel) = find_ascii_ci(slice, "<form") else {
        return res;
    };
    let form_slice = &slice[form_rel..];
    let form_end = find_ascii_ci(form_slice, "</form>").unwrap_or(form_slice.len());
    let form_html = &form_slice[..form_end];

    let mut pos = 0usize;
    let mut in_select_name: Option<String> = None;
    let mut select_chosen: Option<String> = None;

    while let Some(rel_lt) = form_html[pos..].find('<') {
        let lt = pos + rel_lt;
        if let Some(next_pos) = skip_markup_special(form_html, lt) {
            pos = next_pos;
            continue;
        }
        let Some(gt) = find_tag_end(form_html, lt + 1) else {
            break;
        };
        let raw_inside = form_html[lt + 1..gt].trim();
        pos = gt + 1;
        if raw_inside.is_empty() || raw_inside.starts_with('!') {
            continue;
        }
        if let Some(rest) = raw_inside.strip_prefix('/') {
            let close_name = rest.trim();
            if close_name.eq_ignore_ascii_case("select") {
                if let (Some(sel_name), Some(val)) = (in_select_name.take(), select_chosen.take()) {
                    res.fields.push((sel_name, val));
                }
                in_select_name = None;
            }
            continue;
        }

        let is_self_closing = raw_inside.ends_with('/');
        let tag_end = raw_inside
            .find(|c: char| c.is_ascii_whitespace() || c == '/')
            .unwrap_or(raw_inside.len());
        let tag_name = &raw_inside[..tag_end];
        if !is_self_closing
            && (tag_name.eq_ignore_ascii_case("script") || tag_name.eq_ignore_ascii_case("style"))
        {
            pos = skip_raw_text_element(form_html, pos, tag_name);
            continue;
        }
        let attrs = parse_tag_attrs(raw_inside);

        if tag_name.eq_ignore_ascii_case("form") {
            if let Some(act) = attr_val(&attrs, "action")
                && !act.trim().is_empty()
            {
                res.action = act.trim().to_string();
            }
        } else if tag_name.eq_ignore_ascii_case("textarea") {
            let name = attr_val(&attrs, "name").unwrap_or("").to_string();
            let close_pos = find_ascii_ci(&form_html[pos..], "</textarea")
                .map(|r| pos + r)
                .unwrap_or(form_html.len());
            let inner = unescape_xml_entities(&form_html[pos..close_pos]);
            pos = if close_pos < form_html.len() {
                form_html[close_pos..]
                    .find('>')
                    .map(|g| close_pos + g + 1)
                    .unwrap_or(form_html.len())
            } else {
                form_html.len()
            };
            if name == "tags" {
                res.blacklist_raw = inner;
            } else if !name.is_empty() {
                res.fields.push((name, inner));
            }
        } else if tag_name.eq_ignore_ascii_case("input") {
            let ty = attr_val(&attrs, "type").unwrap_or("text").to_ascii_lowercase();
            let name = attr_val(&attrs, "name").unwrap_or("");
            if name.is_empty() || name == "generate_api_key" || name == "submit" || ty == "radio" {
                continue;
            }
            if ty == "checkbox" && attr_val(&attrs, "checked").is_none() {
                continue;
            }
            let val = attr_val(&attrs, "value").unwrap_or("").to_string();
            if name == "csrf" {
                res.csrf = Some(val.clone());
                res.logged_in = true;
            }
            res.fields.push((name.to_string(), val));
        } else if tag_name.eq_ignore_ascii_case("select") {
            if let Some(name) = attr_val(&attrs, "name")
                && !name.is_empty()
            {
                in_select_name = Some(name.to_string());
                select_chosen = None;
            }
        } else if tag_name.eq_ignore_ascii_case("option") && in_select_name.is_some() {
            let val = attr_val(&attrs, "value").unwrap_or("").to_string();
            if attr_val(&attrs, "selected").is_some() || select_chosen.is_none() {
                select_chosen = Some(val);
            }
        }
    }

    if is_anonymous_rule34_options_html(html) {
        res.logged_in = false;
    }

    res
}

pub fn compute_has_more(raw_len: usize, limit: u32) -> bool {
    if raw_len == 0 {
        return false;
    }
    let lim = limit as usize;
    if lim <= 2 {
        raw_len >= lim
    } else {
        raw_len >= lim.saturating_sub(2)
    }
}

fn fallback_post_from_thumb(t: ParsedFavoriteThumb) -> Post {
    let ext = extract_ext_from_url(&t.preview_url);
    let media_kind = MediaKind::from_ext(&ext);
    Post {
        uid: format!("rule34:{}", t.id),
        site: SiteId::Rule34,
        id: t.id,
        md5: String::new(),
        width: 800,
        height: 1000,
        score: t.score,
        rating: t.rating,
        sample_url: t.preview_url.clone(),
        file_url: t.preview_url.clone(),
        preview_url: t.preview_url,
        media_kind,
        file_ext: ext,
        tags: t.tags,
        source: None,
        owner: None,
        created_at: None,
        parent_id: None,
        has_children: false,
        has_notes: false,
        has_comments: false,
        page_url: format!("{SITE_BASE}/index.php?page=post&s=view&id={}", t.id),
    }
}

fn append_auth(url: &mut Url, creds: Option<&SiteCredentials>) {
    if let Some(c) = creds
        && let (Some(api_key), Some(user_id)) = (c.api_key.as_deref(), c.user_id.as_deref())
    {
        let k = api_key.trim();
        let u = user_id.trim();
        if !k.is_empty() && !u.is_empty() {
            url.query_pairs_mut()
                .append_pair("user_id", u)
                .append_pair("api_key", k);
        }
    }
}

fn parse_autocomplete_response(body: &str) -> Result<Vec<TagSuggestion>> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let items: Vec<RawAutocompleteItem> =
        serde_json::from_str(trimmed).context("failed parsing autocomplete JSON")?;
    Ok(items
        .into_iter()
        .filter(|i| !i.value.trim().is_empty())
        .map(|i| {
            let count = parse_trailing_paren_count(&i.label);
            let category = i
                .tag_type
                .as_deref()
                .map(TagCategory::from_raw)
                .unwrap_or(TagCategory::General);
            TagSuggestion {
                value: i.value.trim().to_string(),
                label: if i.label.trim().is_empty() {
                    i.value.trim().to_string()
                } else {
                    i.label.trim().to_string()
                },
                count,
                category,
            }
        })
        .collect())
}

impl Rule34Adapter {
    pub async fn hydrate_favorite_thumbs(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        thumbs: Vec<ParsedFavoriteThumb>,
        has_more: bool,
        page: u32,
    ) -> Result<SearchResult> {
        if thumbs.is_empty() {
            return Ok(SearchResult {
                site: SiteId::Rule34,
                posts: Vec::new(),
                page,
                has_more: false,
                filtered_count: 0,
                warning: None,
            });
        }

        let has_api = creds.is_some_and(SiteCredentials::has_api_pair);
        if !has_api {
            let posts = thumbs.into_iter().map(fallback_post_from_thumb).collect();
            return Ok(SearchResult {
                site: SiteId::Rule34,
                posts,
                page,
                has_more,
                filtered_count: 0,
                warning: Some(
                    "API-ключ не задан: показаны только превью. Добавьте API-ключ, чтобы загружались оригиналы и видео."
                        .to_string(),
                ),
            });
        }

        // Bounded concurrency (6 in-flight) using tokio Semaphore + JoinSet while preserving order
        let sem = Arc::new(Semaphore::new(6));
        let total = thumbs.len();
        let creds_owned = creds.cloned();
        let mut join_set = JoinSet::new();

        for (idx, thumb) in thumbs.into_iter().enumerate() {
            let permit = sem.clone().acquire_owned().await?;
            let client_c = client.clone();
            let creds_c = creds_owned.clone();
            join_set.spawn(async move {
                let _permit = permit;
                let adapter = Rule34Adapter::new();
                let post = match adapter.get_post(&client_c, creds_c.as_ref(), thumb.id).await {
                    Ok(Some(full)) => full,
                    _ => fallback_post_from_thumb(thumb),
                };
                (idx, post)
            });
        }

        let mut ordered: Vec<Option<Post>> = vec![None; total];
        while let Some(joined) = join_set.join_next().await {
            if let Ok((idx, post)) = joined
                && idx < ordered.len()
            {
                ordered[idx] = Some(post);
            }
        }
        let hydrated: Vec<Post> = ordered.into_iter().flatten().collect();

        Ok(SearchResult {
            site: SiteId::Rule34,
            posts: hydrated,
            page,
            has_more,
            filtered_count: 0,
            warning: None,
        })
    }

    pub fn parse_add_favorite_response(http_status: u16, raw_text: &str) -> FavoriteResult {
        let text = raw_text.trim();
        let lower = text.to_ascii_lowercase();
        if http_status == 403 || lower.contains("just a moment") || lower.contains("cf-turnstile") {
            return FavoriteResult {
                status: FavoriteActionStatus::NotLoggedIn,
                message:
                    "HTTP 403 (Cloudflare). Откройте окно входа Rule34.xxx и пройдите проверку."
                        .to_string(),
            };
        }
        if !(200..300).contains(&http_status) {
            return FavoriteResult {
                status: FavoriteActionStatus::Failed,
                message: format!("HTTP {http_status}"),
            };
        }
        let (status, message) = match text {
            "3" => (
                FavoriteActionStatus::Added,
                "Добавлено в избранное Rule34.xxx".to_string(),
            ),
            "1" => (
                FavoriteActionStatus::AlreadyExists,
                "Уже есть в избранном Rule34.xxx".to_string(),
            ),
            "2" => (
                FavoriteActionStatus::NotLoggedIn,
                "Сессия истекла. Войдите заново в окне входа.".to_string(),
            ),
            other => {
                let preview: String = other.chars().take(120).collect();
                (
                    FavoriteActionStatus::Failed,
                    format!("Неожиданный ответ addfav.php: {preview}"),
                )
            }
        };
        FavoriteResult { status, message }
    }

    pub fn parse_remove_favorite_response(
        http_status: u16,
        final_url: &str,
        body: &str,
    ) -> FavoriteResult {
        let final_lower = final_url.to_ascii_lowercase();
        let body_lower = body.to_ascii_lowercase();
        if http_status == 403
            || body_lower.contains("just a moment")
            || body_lower.contains("cf-turnstile")
        {
            return FavoriteResult {
                status: FavoriteActionStatus::NotLoggedIn,
                message:
                    "HTTP 403 (Cloudflare). Откройте окно входа Rule34.xxx и пройдите проверку."
                        .to_string(),
            };
        }
        if !(200..300).contains(&http_status) {
            return FavoriteResult {
                status: FavoriteActionStatus::Failed,
                message: format!("HTTP {http_status}"),
            };
        }
        if final_lower.contains("s=login")
            || body_lower.contains("you must be logged in")
            || body_lower.contains("not logged in")
            || body_lower.contains("access denied")
        {
            return FavoriteResult {
                status: FavoriteActionStatus::NotLoggedIn,
                message: "Сессия истекла. Войдите заново в окне входа.".to_string(),
            };
        }
        FavoriteResult {
            status: FavoriteActionStatus::Removed,
            message: "Удалено из избранного Rule34.xxx".to_string(),
        }
    }

    /// Pure-reqwest fallback to fetch Rule34.xxx Account Options (Tag Blacklist + CDN cookie).
    pub async fn fetch_account_options_http(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
    ) -> Result<AccountOptionsSnapshot> {
        let Some(cookie) = creds
            .and_then(|c| c.cookies.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            return Ok(AccountOptionsSnapshot {
                status: AccountSyncState::LocalOnly,
                blacklist_tags: Vec::new(),
                preferred_cdn: None,
                message: "Аккаунт не подключён (локальный режим)".to_string(),
                synced_at: None,
            });
        };

        let url = format!("{SITE_BASE}/index.php?page=account&s=options");
        let resp = client
            .get(&url)
            .header(reqwest::header::COOKIE, cookie)
            .send()
            .await
            .context("Rule34 account options request failed")?;
        let status = resp.status();
        let final_url = resp.url().as_str().to_string();
        let html = resp.text().await.unwrap_or_default();
        let lower = html.to_ascii_lowercase();

        if status == reqwest::StatusCode::FORBIDDEN
            || lower.contains("just a moment")
            || lower.contains("cf-turnstile")
        {
            return Ok(AccountOptionsSnapshot {
                status: AccountSyncState::CloudflareRequired,
                blacklist_tags: Vec::new(),
                preferred_cdn: None,
                message: "Требуется проверка Cloudflare (откройте окно входа Rule34.xxx)"
                    .to_string(),
                synced_at: None,
            });
        }
        if !status.is_success() {
            return Ok(AccountOptionsSnapshot {
                status: AccountSyncState::Failed,
                blacklist_tags: Vec::new(),
                preferred_cdn: None,
                message: format!("Rule34 options HTTP {status}"),
                synced_at: None,
            });
        }
        let parsed = parse_rule34_account_options_html(&html);
        if final_url.contains("s=login") || !parsed.logged_in {
            return Ok(AccountOptionsSnapshot {
                status: AccountSyncState::NeedsAuth,
                blacklist_tags: Vec::new(),
                preferred_cdn: None,
                message: "Сессия аккаунта неактивна. Войдите в Rule34.xxx.".to_string(),
                synced_at: None,
            });
        }

        let preferred_cdn = extract_cookie_value(cookie, "domain_override_location")
            .and_then(|v| PreferredCdnLocation::from_rule34_label(&v))
            .or(Some(PreferredCdnLocation::Default));

        Ok(AccountOptionsSnapshot {
            status: AccountSyncState::Synced,
            blacklist_tags: parse_rule34_blacklist_text(&parsed.blacklist_raw),
            preferred_cdn,
            message: "Загружено из аккаунта Rule34.xxx".to_string(),
            synced_at: Some(now_rfc3339()),
        })
    }

    /// Pure-reqwest fallback to save Tag Blacklist to Rule34.xxx Account Options while preserving
    /// all other fields (`csrf`, thresholds, `my_tags`, `mobile_layout`, `patreon_email`).
    pub async fn save_account_blacklist_http(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        blacklist_text: &str,
    ) -> Result<AccountOptionsSnapshot> {
        let Some(cookie) = creds
            .and_then(|c| c.cookies.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            return Ok(AccountOptionsSnapshot {
                status: AccountSyncState::LocalOnly,
                blacklist_tags: parse_rule34_blacklist_text(blacklist_text),
                preferred_cdn: None,
                message: "Сохранено локально (аккаунт не подключён)".to_string(),
                synced_at: None,
            });
        };

        let url = format!("{SITE_BASE}/index.php?page=account&s=options");
        let get_resp = client
            .get(&url)
            .header(reqwest::header::COOKIE, cookie)
            .send()
            .await
            .context("Rule34 options GET failed")?;
        let get_status = get_resp.status();
        let html = get_resp.text().await.unwrap_or_default();
        let lower = html.to_ascii_lowercase();
        if get_status == reqwest::StatusCode::FORBIDDEN
            || lower.contains("just a moment")
            || lower.contains("cf-turnstile")
        {
            return Ok(AccountOptionsSnapshot {
                status: AccountSyncState::CloudflareRequired,
                blacklist_tags: parse_rule34_blacklist_text(blacklist_text),
                preferred_cdn: None,
                message: "Требуется проверка Cloudflare (откройте окно входа Rule34.xxx)"
                    .to_string(),
                synced_at: None,
            });
        }

        let parsed = parse_rule34_account_options_html(&html);
        if !parsed.logged_in || parsed.csrf.is_none() {
            return Ok(AccountOptionsSnapshot {
                status: AccountSyncState::NeedsAuth,
                blacklist_tags: parse_rule34_blacklist_text(blacklist_text),
                preferred_cdn: None,
                message: "Сессия аккаунта истекла. Войдите заново.".to_string(),
                synced_at: None,
            });
        }

        let mut form_pairs: Vec<(String, String)> = parsed.fields;
        form_pairs.push(("tags".to_string(), blacklist_text.to_string()));
        form_pairs.push(("submit".to_string(), "Save".to_string()));

        let encoded = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(form_pairs.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .finish();

        let post_url = Url::parse(SITE_BASE)?.join(&parsed.action)?;
        let post_resp = client
            .post(post_url)
            .header(reqwest::header::COOKIE, cookie)
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body(encoded)
            .send()
            .await
            .context("Rule34 options POST failed")?;
        let post_status = post_resp.status();
        let post_final = post_resp.url().as_str().to_string();
        let post_body = post_resp.text().await.unwrap_or_default();
        let post_lower = post_body.to_ascii_lowercase();

        if post_status == reqwest::StatusCode::FORBIDDEN
            || post_lower.contains("just a moment")
            || post_lower.contains("cf-turnstile")
        {
            return Ok(AccountOptionsSnapshot {
                status: AccountSyncState::CloudflareRequired,
                blacklist_tags: parse_rule34_blacklist_text(blacklist_text),
                preferred_cdn: None,
                message: "Требуется проверка Cloudflare".to_string(),
                synced_at: None,
            });
        }
        if !post_status.is_success() || post_final.contains("s=login") {
            return Ok(AccountOptionsSnapshot {
                status: AccountSyncState::Failed,
                blacklist_tags: parse_rule34_blacklist_text(blacklist_text),
                preferred_cdn: None,
                message: format!("Ошибка сохранения в аккаунт (HTTP {post_status})"),
                synced_at: None,
            });
        }

        Ok(AccountOptionsSnapshot {
            status: AccountSyncState::Synced,
            blacklist_tags: parse_rule34_blacklist_text(blacklist_text),
            preferred_cdn: None,
            message: "Чёрный список синхронизирован с аккаунтом Rule34.xxx".to_string(),
            synced_at: Some(now_rfc3339()),
        })
    }
}

impl BooruAdapter for Rule34Adapter {
    fn site_id(&self) -> SiteId {
        SiteId::Rule34
    }

    fn info(&self) -> SiteInfo {
        SiteInfo {
            id: SiteId::Rule34,
            name: "Rule34.xxx".to_string(),
            base_url: SITE_BASE.to_string(),
            active: true,
            requires_api_key: true,
            supports_favorites: true,
            supports_autocomplete: true,
            supports_comments: true,
            status_note: "Активен".to_string(),
        }
    }

    async fn search_posts(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        query: &SearchQuery,
    ) -> Result<SearchResult> {
        let limit = query.limit.clamp(1, 1000);
        let tags_str = build_rule34_tags_query(query);

        let mut url = Url::parse(API_BASE)?;
        {
            let mut qp = url.query_pairs_mut();
            qp.append_pair("page", "dapi")
                .append_pair("s", "post")
                .append_pair("q", "index")
                .append_pair("json", "1")
                .append_pair("fields", "tag_info")
                .append_pair("limit", &limit.to_string())
                .append_pair("pid", &query.page.to_string());
            if !tags_str.is_empty() {
                qp.append_pair("tags", &tags_str);
            }
        }
        append_auth(&mut url, creds);

        let resp = client
            .get(url)
            .send()
            .await
            .context("Rule34 API request failed")?;
        let status = resp.status();
        let body = resp.text().await.context("failed reading Rule34 API body")?;
        if !status.is_success() {
            bail!("Rule34 API HTTP {status}");
        }

        let raw_posts = parse_rule34_posts_json(&body)?;
        let raw_len = raw_posts.len();
        let (posts, filtered_count) = apply_post_filters(raw_posts, query);

        Ok(SearchResult {
            site: SiteId::Rule34,
            posts,
            page: query.page,
            has_more: compute_has_more(raw_len, limit),
            filtered_count,
            warning: None,
        })
    }

    async fn get_post(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<Option<Post>> {
        let mut url = Url::parse(API_BASE)?;
        url.query_pairs_mut()
            .append_pair("page", "dapi")
            .append_pair("s", "post")
            .append_pair("q", "index")
            .append_pair("json", "1")
            .append_pair("fields", "tag_info")
            .append_pair("id", &post_id.to_string());
        append_auth(&mut url, creds);

        let resp = client
            .get(url)
            .send()
            .await
            .context("Rule34 post lookup failed")?;
        if !resp.status().is_success() {
            bail!("Rule34 API HTTP {}", resp.status());
        }
        let body = resp.text().await?;
        let posts = parse_rule34_posts_json(&body)?;
        Ok(posts.into_iter().next())
    }

    async fn autocomplete(
        &self,
        client: &reqwest::Client,
        prefix: &str,
    ) -> Result<Vec<TagSuggestion>> {
        let trimmed = prefix.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let (negated, bare) = if let Some(rest) = trimmed.strip_prefix('-') {
            (true, rest.trim())
        } else {
            (false, trimmed)
        };
        if bare.is_empty() {
            return Ok(Vec::new());
        }

        let mut primary = Url::parse(AC_PRIMARY)?;
        primary.query_pairs_mut().append_pair("q", bare);

        let mut suggestions = match client.get(primary).send().await {
            Ok(resp) if resp.status().is_success() => {
                let text = resp.text().await.unwrap_or_default();
                parse_autocomplete_response(&text).unwrap_or_default()
            }
            _ => Vec::new(),
        };

        if suggestions.is_empty() {
            let mut fallback = Url::parse(AC_FALLBACK)?;
            fallback.query_pairs_mut().append_pair("q", bare);
            if let Ok(resp) = client.get(fallback).send().await
                && resp.status().is_success()
            {
                let text = resp.text().await.unwrap_or_default();
                suggestions = parse_autocomplete_response(&text).unwrap_or_default();
            }
        }

        if negated {
            for item in &mut suggestions {
                item.value = format!("-{}", item.value);
            }
        }

        Ok(suggestions)
    }

    async fn get_comments(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<Vec<PostComment>> {
        let mut url = Url::parse(API_BASE)?;
        url.query_pairs_mut()
            .append_pair("page", "dapi")
            .append_pair("s", "comment")
            .append_pair("q", "index")
            .append_pair("post_id", &post_id.to_string());
        append_auth(&mut url, creds);

        let resp = client
            .get(url)
            .send()
            .await
            .context("Rule34 comments request failed")?;
        if !resp.status().is_success() {
            bail!("Rule34 comments HTTP {}", resp.status());
        }
        let body = resp.text().await?;
        parse_rule34_comments_xml(&body)
    }

    async fn get_favorites(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        user_id: &str,
        page: u32,
    ) -> Result<SearchResult> {
        let uid = user_id.trim();
        if uid.is_empty() || !uid.chars().all(|c| c.is_ascii_digit()) {
            bail!("Введите числовой User ID для загрузки избранного Rule34.xxx");
        }

        let offset = page.saturating_mul(50);
        let mut url = Url::parse(&format!("{SITE_BASE}/index.php"))?;
        url.query_pairs_mut()
            .append_pair("page", "favorites")
            .append_pair("s", "view")
            .append_pair("id", uid)
            .append_pair("pid", &offset.to_string());

        let mut req = client.get(url);
        if let Some(cookie) = creds.and_then(|c| c.cookies.as_deref())
            && !cookie.trim().is_empty()
        {
            req = req.header(reqwest::header::COOKIE, cookie.trim());
        }

        let resp = req
            .send()
            .await
            .context("Rule34 favorites page request failed")?;
        if resp.status() == reqwest::StatusCode::FORBIDDEN {
            bail!(
                "Rule34 favorites HTTP 403 (Cloudflare). Откройте окно входа, пройдите проверку и нажмите «Cookies»."
            );
        }
        if !resp.status().is_success() {
            bail!("Rule34 favorites HTTP {}", resp.status());
        }
        let html = resp.text().await?;
        let (thumbs, has_more) = parse_rule34_favorites_html(&html);
        self.hydrate_favorite_thumbs(client, creds, thumbs, has_more, page)
            .await
    }

    async fn add_favorite(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<FavoriteResult> {
        let Some(cookie) = creds
            .and_then(|c| c.cookies.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            return Ok(FavoriteResult {
                status: FavoriteActionStatus::NotLoggedIn,
                message: "Нужны cookies сессии Rule34.xxx (войдите через встроенное окно)."
                    .to_string(),
            });
        };

        let url = format!("{SITE_BASE}/public/addfav.php?id={post_id}");
        let resp = client
            .get(url)
            .header(reqwest::header::COOKIE, cookie)
            .send()
            .await
            .context("addfav.php request failed")?;
        let http_status = resp.status().as_u16();
        let raw_text = resp.text().await.unwrap_or_default();
        Ok(Self::parse_add_favorite_response(http_status, &raw_text))
    }

    async fn remove_favorite(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<FavoriteResult> {
        let Some(cookie) = creds
            .and_then(|c| c.cookies.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            return Ok(FavoriteResult {
                status: FavoriteActionStatus::NotLoggedIn,
                message: "Нужны cookies сессии Rule34.xxx".to_string(),
            });
        };

        let url = format!("{SITE_BASE}/index.php?page=favorites&s=delete&id={post_id}");
        let resp = client
            .get(url)
            .header(reqwest::header::COOKIE, cookie)
            .send()
            .await
            .context("favorites delete request failed")?;
        let http_status = resp.status().as_u16();
        let final_url = resp.url().as_str().to_string();
        let body = resp.text().await.unwrap_or_default();
        Ok(Self::parse_remove_favorite_response(
            http_status,
            &final_url,
            &body,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_missing_auth_string_response_and_empty_body() {
        assert!(parse_rule34_posts_json("").unwrap().is_empty());
        assert!(parse_rule34_posts_json("   \n ").unwrap().is_empty());

        let err = parse_rule34_posts_json(
            r#""Missing authentication. Go to api.rule34.xxx for more information""#,
        )
        .unwrap_err();
        assert!(err.to_string().contains("AUTH_REQUIRED"));
    }

    #[test]
    fn parses_posts_with_tag_info_and_preserves_query_suffixes() {
        let sample = r#"[
          {
            "id": 1234567,
            "hash": "deadbeef12345678",
            "width": 1920,
            "height": 1080,
            "score": 88,
            "rating": "safe",
            "preview_url": "https://wimg.rule34.xxx/thumbnails/12/thumbnail_deadbeef.jpg?1234567",
            "sample_url": "https://api-cdn-mp4.rule34.xxx/images/12/deadbeef.mp4?1234567",
            "file_url": "https://api-cdn-mp4.rule34.xxx/images/12/deadbeef.mp4?1234567",
            "tags": "artist_one cat_ears mp4",
            "tag_info": [
              {"tag": "artist_one", "count": 42, "type": "artist"},
              {"tag": "cat_ears", "count": 213290, "type": "general"},
              {"tag": "mp4", "count": 9000, "type": "metadata"}
            ],
            "source": "https://example.org/art",
            "owner": "uploader",
            "change": 1730000000,
            "parent_id": 0
          }
        ]"#;

        let posts = parse_rule34_posts_json(sample).unwrap();
        assert_eq!(posts.len(), 1);
        let p = &posts[0];
        assert_eq!(p.id, 1234567);
        assert_eq!(p.media_kind, MediaKind::Video);
        assert_eq!(p.file_ext, "mp4");
        assert!(p.file_url.ends_with(".mp4?1234567"));
        assert!(p.preview_url.ends_with(".jpg?1234567"));
        assert_eq!(p.artist_tag(), Some("artist_one"));
        assert_eq!(p.tags[2].category, TagCategory::Meta);
        assert_eq!(p.parent_id, None);
    }

    #[test]
    fn parses_favorites_html_and_pagination() {
        let html = r#"
        <div id="content">
          <div class="image-list">
            <span class="thumb">
              <a id="p999001" href="index.php?page=post&amp;s=view&amp;id=999001">
                <img src="https://wimg.rule34.xxx/thumbnails/10/thumbnail_aaa.jpg?999001" title="cat_ears video score:42 rating:questionable" />
              </a>
            </span>
            <span class="thumb">
              <a href="index.php?page=post&amp;s=view&amp;id=999002">
                <img src="//wimg.rule34.xxx/thumbnails/10/thumbnail_bbb.jpg?999002" title="landscape score:15 rating:safe" />
              </a>
            </span>
          </div>
          <div id="paginator"><a alt="next" href="?pid=50">&gt;</a></div>
        </div>
        "#;

        let (thumbs, has_more) = parse_rule34_favorites_html(html);
        assert!(has_more);
        assert_eq!(thumbs.len(), 2);
        assert_eq!(thumbs[0].id, 999001);
        assert!(thumbs[0].is_video);
        assert_eq!(thumbs[0].score, 42);
        assert_eq!(thumbs[0].rating, Rating::Questionable);
        assert_eq!(
            thumbs[1].preview_url,
            "https://wimg.rule34.xxx/thumbnails/10/thumbnail_bbb.jpg?999002"
        );
    }

    #[test]
    fn parses_autocomplete_and_comments_xml() {
        let ac = r#"[{"label":"cat_ears (213290)","value":"cat_ears","type":"general"},{"label":"some_artist (120)","value":"some_artist","type":"artist"}]"#;
        let items = parse_autocomplete_response(ac).unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].count, Some(213290));
        assert_eq!(items[1].category, TagCategory::Artist);

        let xml = r#"<comments type="array"><comment created_at="2026-01-01" post_id="123" body="Great art &amp; colors!" creator="alice" id="55"/></comments>"#;
        let comments = parse_rule34_comments_xml(xml).unwrap();
        assert_eq!(comments.len(), 1);
        assert_eq!(comments[0].id, 55);
        assert_eq!(comments[0].body, "Great art & colors!");
    }

    #[test]
    fn filters_promo_ai_and_blacklist_tags_combos_ratings_and_users() {
        let sample = r#"[
          {"id":1,"hash":"a","width":100,"height":100,"score":1,"rating":"s","owner":"alice","preview_url":"https://wimg.rule34.xxx/1.jpg","sample_url":"","file_url":"https://wimg.rule34.xxx/1.jpg","tags":"cat_ears advertisement"},
          {"id":2,"hash":"b","width":100,"height":100,"score":1,"rating":"s","owner":"bob","preview_url":"https://wimg.rule34.xxx/2.jpg","sample_url":"","file_url":"https://wimg.rule34.xxx/2.jpg","tags":"cat_ears ai_generated"},
          {"id":3,"hash":"c","width":100,"height":100,"score":1,"rating":"s","owner":"charlie","preview_url":"https://wimg.rule34.xxx/3.jpg","sample_url":"","file_url":"https://wimg.rule34.xxx/3.jpg","tags":"cat_ears clean_tag"},
          {"id":4,"hash":"d","width":100,"height":100,"score":1,"rating":"e","owner":"dave","preview_url":"https://wimg.rule34.xxx/4.jpg","sample_url":"","file_url":"https://wimg.rule34.xxx/4.jpg","tags":"tag_a tag_b"},
          {"id":5,"hash":"e","width":100,"height":100,"score":1,"rating":"s","owner":"banned_uploader","preview_url":"https://wimg.rule34.xxx/5.jpg","sample_url":"","file_url":"https://wimg.rule34.xxx/5.jpg","tags":"tag_a"}
        ]"#;
        let posts = parse_rule34_posts_json(sample).unwrap();
        let query = SearchQuery {
            site: SiteId::Rule34,
            tags: "cat_ears".to_string(),
            page: 0,
            limit: 42,
            rating: None,
            sort: SortOrder::Newest,
            exclude_ai: true,
            anti_promo: true,
            promo_tags: vec!["advertisement".to_string()],
            blacklist: vec![
                "tag_a + tag_b".to_string(),
                "user:banned_uploader".to_string(),
            ],
        };
        let (kept, filtered) = apply_post_filters(posts, &query);
        assert_eq!(filtered, 4);
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].id, 3);
    }

    #[test]
    fn parses_rule34_account_options_form_safely() {
        let html = r#"
        <div id="user-edit">
          <form action="index.php?page=account&amp;s=options" method="post">
            <textarea id="tags" name="tags">-futanari solo_male rating:explicit</textarea>
            <input type="text" name="cthreshold" value="0" />
            <input type="text" name="pthreshold" value="-2" />
            <textarea name="my_tags">cat_ears</textarea>
            <select name="mobile_layout">
              <option value="default" selected="selected">Default</option>
              <option value="force-on">Force on</option>
            </select>
            <input type="checkbox" name="generate_api_key" />
            <input type="hidden" name="csrf" value="token_xyz" />
            <input type="submit" name="submit" value="Save" />
          </form>
        </div>
        "#;
        let parsed = parse_rule34_account_options_html(html);
        assert!(parsed.logged_in);
        assert_eq!(parsed.csrf.as_deref(), Some("token_xyz"));
        assert_eq!(parsed.blacklist_raw, "-futanari solo_male rating:explicit");
        assert!(parsed.fields.iter().all(|(k, _)| k != "generate_api_key"));
        assert!(parsed.fields.iter().any(|(k, v)| k == "pthreshold" && v == "-2"));
        assert!(parsed.fields.iter().any(|(k, v)| k == "mobile_layout" && v == "default"));

        // Anonymous `s=options` also emits a CSRF token, but carries guest `user_id=2` and empty api_key
        let anon_html = r#"
        <div id="user-edit">
          <form action="index.php?page=account&amp;s=options" method="post">
            <textarea id="tags" name="tags"></textarea>
            <textarea>&amp;api_key=&amp;user_id=2</textarea>
            <input type="checkbox" name="generate_api_key" />
            <input type="hidden" name="csrf" value="anon_csrf" />
          </form>
        </div>
        "#;
        let anon_parsed = parse_rule34_account_options_html(anon_html);
        assert!(!anon_parsed.logged_in);
    }

    #[test]
    fn maps_addfav_response_codes_accurately() {
        assert_eq!(
            Rule34Adapter::parse_add_favorite_response(200, "3").status,
            FavoriteActionStatus::Added
        );
        assert_eq!(
            Rule34Adapter::parse_add_favorite_response(200, "1").status,
            FavoriteActionStatus::AlreadyExists
        );
        assert_eq!(
            Rule34Adapter::parse_add_favorite_response(200, "2").status,
            FavoriteActionStatus::NotLoggedIn
        );
        assert_eq!(
            Rule34Adapter::parse_add_favorite_response(403, "Just a moment").status,
            FavoriteActionStatus::NotLoggedIn
        );
        assert_eq!(
            Rule34Adapter::parse_add_favorite_response(200, "").status,
            FavoriteActionStatus::Failed
        );
    }

    #[test]
    fn scanners_ignore_comments_and_scripts_and_preserve_plus_tags() {
        // Comments with apostrophes & fake tags must not break XML/HTML scanning
        let xml = r#"<comments><!-- don't parse <comment id="999" body="fake"/> --><comment id="77" post_id="1" creator="alice" created_at="2026-01-01" body="real"/></comments>"#;
        let comments = parse_rule34_comments_xml(xml).unwrap();
        assert_eq!(comments.len(), 1);
        assert_eq!(comments[0].id, 77);
        assert_eq!(comments[0].body, "real");

        // Inline <script> with `<` comparisons and apostrophes inside favorites HTML
        let fav_html = r#"
        <div id="content">
          <script>if (a < b && s !== 'don\'t') { console.log("<span class='thumb'>"); }</script>
          <!-- user's favorites -->
          <div class="image-list">
            <span class="thumb"><a id="p700" href="?id=700"><img src="https://wimg.rule34.xxx/t.jpg?700" title="c++ score:10 rating:s" /></a></span>
          </div>
        </div>
        "#;
        let (thumbs, _) = parse_rule34_favorites_html(fav_html);
        assert_eq!(thumbs.len(), 1);
        assert_eq!(thumbs[0].id, 700);

        // Account options HTML with inline <script>, comments, and uppercase </TEXTAREA>
        let opts_html = r#"
        <div id="user-edit">
          <FORM action="index.php?page=account&amp;s=options" method="post">
            <script>if (x < 10) { /* user's cdn script */ }</script>
            <!-- account's blacklist -->
            <TEXTAREA id="tags" name="tags">-futanari c++ new_game+</TEXTAREA>
            <input type="hidden" name="csrf" value="tok123" />
          </FORM>
        </div>
        "#;
        let parsed = parse_rule34_account_options_html(opts_html);
        assert!(parsed.logged_in);
        assert_eq!(parsed.csrf.as_deref(), Some("tok123"));
        assert_eq!(
            parse_rule34_blacklist_text(&parsed.blacklist_raw),
            vec!["-futanari", "c++", "new_game+"]
        );

        // Combo normalization preserves embedded `+` inside tags while splitting standalone `+`
        assert_eq!(crate::adapters::normalize_blacklist_rule("c++"), "c++");
        assert_eq!(crate::adapters::normalize_blacklist_rule("new_game+"), "new_game+");
        assert_eq!(crate::adapters::normalize_blacklist_rule("1+1"), "1+1");
        assert_eq!(
            crate::adapters::normalize_blacklist_rule("  cat_ears  +  new_game+  "),
            "cat_ears + new_game+"
        );
    }

    #[test]
    fn parses_url_encoded_and_id_suffix_cdn_labels() {
        assert_eq!(
            PreferredCdnLocation::from_rule34_label("Central%20USA"),
            Some(PreferredCdnLocation::CentralUsa)
        );
        assert_eq!(
            PreferredCdnLocation::from_rule34_label("East+USA"),
            Some(PreferredCdnLocation::EastUsa)
        );
        assert_eq!(
            PreferredCdnLocation::from_rule34_label("WestUSA"),
            Some(PreferredCdnLocation::WestUsa)
        );
        assert_eq!(
            PreferredCdnLocation::from_rule34_label("APICDN"),
            Some(PreferredCdnLocation::ApiCdn)
        );
    }
}
