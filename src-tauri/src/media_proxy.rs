use crate::AppState;
use booru_core::cache::{FastCacheLookup, MAX_CACHEABLE_OBJECT_BYTES};
use booru_core::models::PreferredCdnLocation;
use booru_core::security::{rewrite_rule34_cdn_url, validate_media_url};
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{ImageReader, Rgb, RgbImage};
use std::io::Cursor;
use tauri::http::{header, Method, Request, Response, StatusCode};
use tauri::{AppHandle, Manager, UriSchemeResponder};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use url::Url;
use uuid::Uuid;

const INITIAL_VIDEO_CHUNK_BYTES: u64 = 768 * 1024;
const VIDEO_CHUNK_BYTES: u64 = 2 * 1024 * 1024;
const MAX_STRIP_SOURCE_BYTES: usize = 48 * 1024 * 1024;
const MAX_STRIP_SOURCE_PIXELS: u64 = 90_000_000;
const MIN_CRISP_STRIP_WIDTH: u32 = 280;
const MAX_STRIP_OUTPUT_HEIGHT: u32 = 4800;
const STRIP_JPEG_QUALITY: u8 = 84;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProxyRequestParams {
    pub target: String,
    pub fallback: Option<String>,
    pub cache: bool,
    pub strip_width: Option<u32>,
}

fn error_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(msg.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn ok_media_response(
    bytes: Vec<u8>,
    content_type: &str,
    cacheable: bool,
    is_head: bool,
) -> Response<Vec<u8>> {
    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, bytes.len().to_string())
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Content-Length, Accept-Ranges",
        );
    if cacheable {
        builder = builder.header(header::CACHE_CONTROL, "public, max-age=86400");
    }
    builder
        .body(if is_head { Vec::new() } else { bytes })
        .unwrap_or_else(|_| error_response(StatusCode::INTERNAL_SERVER_ERROR, "build err"))
}

pub fn extract_proxy_params(uri_str: &str) -> Option<ProxyRequestParams> {
    let parsed = Url::parse(uri_str).ok()?;
    let mut target: Option<String> = None;
    let mut fallback: Option<String> = None;
    let mut cache = true;
    let mut strip_width: Option<u32> = None;
    for (k, v) in parsed.query_pairs() {
        match k.as_ref() {
            "u" => {
                let s = v.into_owned();
                if !s.is_empty() {
                    target = Some(s);
                }
            }
            "fb" => {
                let s = v.into_owned();
                if !s.is_empty() {
                    fallback = Some(s);
                }
            }
            "cache" => cache = v != "0" && v != "false",
            "strip" => {
                if let Ok(w) = v.trim().parse::<u32>()
                    && w > 0
                {
                    strip_width = Some(w.clamp(240, 480));
                }
            }
            _ => {}
        }
    }
    target.map(|u| ProxyRequestParams {
        target: u,
        fallback,
        cache,
        strip_width,
    })
}

fn read_image_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .into_dimensions()
        .ok()
}

fn flatten_rgba_to_white(rgba: &image::RgbaImage) -> RgbImage {
    let (w, h) = rgba.dimensions();
    let mut rgb = RgbImage::new(w, h);
    for (x, y, px) in rgba.enumerate_pixels() {
        let [r, g, b, a] = px.0;
        if a == 255 {
            rgb.put_pixel(x, y, Rgb([r, g, b]));
        } else if a == 0 {
            rgb.put_pixel(x, y, Rgb([255, 255, 255]));
        } else {
            let alpha = a as u16;
            let inv = 255 - alpha;
            let blend = |c: u8| -> u8 { ((c as u16 * alpha + 255 * inv + 127) / 255) as u8 };
            rgb.put_pixel(x, y, Rgb([blend(r), blend(g), blend(b)]));
        }
    }
    rgb
}

/// Downscales (and top-crops ultra-long comics) to a crisp, GPU-safe JPEG strip preview
/// capped at `target_width` wide and `MAX_STRIP_OUTPUT_HEIGHT` tall.
pub fn render_strip_jpeg(bytes: &[u8], target_width: u32) -> Option<Vec<u8>> {
    let (w, h) = read_image_dimensions(bytes)?;
    if w == 0 || h == 0 || (w as u64).saturating_mul(h as u64) > MAX_STRIP_SOURCE_PIXELS {
        return None;
    }

    let decoded = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .decode()
        .ok()?;

    let out_w = w.min(target_width.clamp(240, 480)).max(1);
    let max_crop_h = ((MAX_STRIP_OUTPUT_HEIGHT as u64) * (w as u64)) / (out_w as u64);
    let crop_h = (max_crop_h.min(h as u64).max(1)) as u32;
    let cropped = if crop_h < h {
        decoded.crop_imm(0, 0, w, crop_h)
    } else {
        decoded
    };

    let out_h = (((crop_h as u64) * (out_w as u64) + (w as u64 / 2)) / (w as u64))
        .clamp(1, MAX_STRIP_OUTPUT_HEIGHT as u64) as u32;

    let final_rgb = if cropped.color().has_alpha() {
        let rgba = cropped.to_rgba8();
        let resized = if out_w != w || out_h != crop_h {
            image::imageops::resize(&rgba, out_w, out_h, FilterType::Triangle)
        } else {
            rgba
        };
        flatten_rgba_to_white(&resized)
    } else {
        let rgb = cropped.to_rgb8();
        if out_w != w || out_h != crop_h {
            image::imageops::resize(&rgb, out_w, out_h, FilterType::Triangle)
        } else {
            rgb
        }
    };

    let mut out = Vec::with_capacity(64 * 1024);
    final_rgb
        .write_with_encoder(JpegEncoder::new_with_quality(&mut out, STRIP_JPEG_QUALITY))
        .ok()?;
    Some(out)
}

async fn fetch_capped_bytes(
    client: &reqwest::Client,
    url: Url,
    max_bytes: usize,
) -> Result<(Vec<u8>, String), (StatusCode, String)> {
    let mut upstream = client
        .get(url)
        .send()
        .await
        .map_err(|e| (StatusCode::BAD_GATEWAY, format!("Media proxy fetch failed: {e}")))?;

    let status = StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    if !status.is_success() {
        return Err((status, format!("Upstream returned HTTP {status}")));
    }

    if let Some(len) = upstream.content_length()
        && len > max_bytes as u64
    {
        return Err((
            StatusCode::PAYLOAD_TOO_LARGE,
            format!("Media object exceeds strip preview cap ({len} bytes)"),
        ));
    }

    let content_type = upstream
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();

    let init_cap = upstream
        .content_length()
        .map(|l| (l as usize).min(max_bytes))
        .unwrap_or(128 * 1024);
    let mut buf = Vec::with_capacity(init_cap);
    while let Some(chunk) = upstream
        .chunk()
        .await
        .map_err(|e| (StatusCode::BAD_GATEWAY, format!("Media proxy read error: {e}")))?
    {
        if buf.len().saturating_add(chunk.len()) > max_bytes {
            return Err((
                StatusCode::PAYLOAD_TOO_LARGE,
                "Media object exceeded strip preview cap".to_string(),
            ));
        }
        buf.extend_from_slice(&chunk);
    }

    Ok((buf, content_type))
}

/// Caps open-ended `bytes=START-` ranges for streaming video so WebView2 starts playback immediately
/// without buffering an entire large MP4/WebM into memory.
pub fn normalize_range_header(raw_range: &str, allow_cache: bool) -> String {
    let trimmed = raw_range.trim();
    if allow_cache {
        return trimmed.to_string();
    }
    if let Some(spec) = trimmed.strip_prefix("bytes=")
        && let Some((start_s, end_s)) = spec.split_once('-')
        && end_s.trim().is_empty()
        && let Ok(start) = start_s.trim().parse::<u64>()
    {
        let chunk = if start == 0 {
            INITIAL_VIDEO_CHUNK_BYTES
        } else {
            VIDEO_CHUNK_BYTES
        };
        let end = start.saturating_add(chunk.saturating_sub(1));
        return format!("bytes={start}-{end}");
    }
    trimmed.to_string()
}

pub fn handle_media_protocol(
    app: AppHandle,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    if request.method() == Method::OPTIONS {
        let resp = Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range, Content-Type")
            .header(
                header::ACCESS_CONTROL_EXPOSE_HEADERS,
                "Content-Range, Content-Length, Accept-Ranges",
            )
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
        responder.respond(resp);
        return;
    }

    let is_head = request.method() == Method::HEAD;
    let uri_str = request.uri().to_string();
    let range_header = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);

    tauri::async_runtime::spawn(async move {
        let resp = serve_media(&app, &uri_str, range_header.as_deref(), is_head).await;
        responder.respond(resp);
    });
}

async fn fetch_capped_with_cdn_fallback(
    client: &reqwest::Client,
    original_url: &Url,
    cdn: PreferredCdnLocation,
    max_bytes: usize,
) -> Result<(Vec<u8>, String), (StatusCode, String)> {
    let routed = rewrite_rule34_cdn_url(original_url.as_str(), cdn)
        .unwrap_or_else(|_| original_url.clone());
    match fetch_capped_bytes(client, routed.clone(), max_bytes).await {
        Ok(res) => Ok(res),
        Err(err) if routed.as_str() != original_url.as_str() => {
            fetch_capped_bytes(client, original_url.clone(), max_bytes)
                .await
                .or(Err(err))
        }
        Err(err) => Err(err),
    }
}

async fn cache_get_async(
    cache: &std::sync::Arc<booru_core::cache::MediaCache>,
    key: &str,
) -> Option<(Vec<u8>, String)> {
    match cache.get_fast_memory(key) {
        FastCacheLookup::Hit(bytes, ct) => Some((bytes, ct)),
        FastCacheLookup::Miss => None,
        FastCacheLookup::OnDisk => {
            let cache_c = cache.clone();
            let key_c = key.to_string();
            tokio::task::spawn_blocking(move || cache_c.get(&key_c))
                .await
                .ok()
                .flatten()
        }
    }
}

async fn serve_strip_preview(
    app: &AppHandle,
    target_url: Url,
    fallback_url: Option<Url>,
    strip_w: u32,
    allow_cache: bool,
    is_head: bool,
) -> Response<Vec<u8>> {
    let state = app.state::<AppState>();
    let target_key = target_url.as_str().to_string();
    let fallback_key = fallback_url
        .as_ref()
        .map(|u| u.as_str().to_string())
        .filter(|s| s != &target_key);
    let cache_key = match &fallback_key {
        Some(fb) => format!("strip:v1:w{strip_w}:{target_key}|{fb}"),
        None => format!("strip:v1:w{strip_w}:{target_key}"),
    };

    if allow_cache
        && let Some((bytes, content_type)) = cache_get_async(&state.cache, &cache_key).await
    {
        return ok_media_response(bytes, &content_type, true, is_head);
    }

    let Ok(_permit) = state.strip_semaphore.clone().acquire_owned().await else {
        return error_response(StatusCode::SERVICE_UNAVAILABLE, "strip worker closed");
    };

    if allow_cache
        && let Some((bytes, content_type)) = cache_get_async(&state.cache, &cache_key).await
    {
        return ok_media_response(bytes, &content_type, true, is_head);
    }

    let client = state.stream_client.read().await.clone();
    let preferred_cdn = state.settings.read().await.preferred_cdn;

    let primary_res = match cache_get_async(&state.cache, &target_key).await {
        Some(hit) => Ok(hit),
        None => {
            fetch_capped_with_cdn_fallback(&client, &target_url, preferred_cdn, MAX_STRIP_SOURCE_BYTES)
                .await
        }
    };

    let mut chosen: Option<(Vec<u8>, String, u32)> = match primary_res {
        Ok((bytes, ct)) => {
            let w = read_image_dimensions(&bytes).map(|(w, _)| w).unwrap_or(0);
            Some((bytes, ct, w))
        }
        Err(_) => None,
    };

    let needs_fallback = chosen
        .as_ref()
        .map(|(_, _, w)| *w < MIN_CRISP_STRIP_WIDTH)
        .unwrap_or(true);

    if needs_fallback && let Some(fb_url) = fallback_url.filter(|u| u.as_str() != target_key) {
        let fb_key = fb_url.as_str().to_string();
        let fb_res = match cache_get_async(&state.cache, &fb_key).await {
            Some(hit) => Ok(hit),
            None => {
                fetch_capped_with_cdn_fallback(&client, &fb_url, preferred_cdn, MAX_STRIP_SOURCE_BYTES)
                    .await
            }
        };
        if let Ok((fb_bytes, fb_ct)) = fb_res {
            let fb_w = read_image_dimensions(&fb_bytes)
                .map(|(w, _)| w)
                .unwrap_or(0);
            let cur_w = chosen.as_ref().map(|(_, _, w)| *w).unwrap_or(0);
            if chosen.is_none() || fb_w > cur_w {
                chosen = Some((fb_bytes, fb_ct, fb_w));
            }
        }
    }

    let Some((src_bytes, src_ct, _)) = chosen else {
        return error_response(StatusCode::BAD_GATEWAY, "Failed to load strip preview source");
    };

    let rendered = tokio::task::spawn_blocking(move || match render_strip_jpeg(&src_bytes, strip_w) {
        Some(jpeg) => Ok(jpeg),
        None => Err(src_bytes),
    })
    .await;

    let (out_bytes, out_ct) = match rendered {
        Ok(Ok(jpeg)) => (jpeg, "image/jpeg".to_string()),
        Ok(Err(raw)) => (raw, src_ct),
        Err(_) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, "strip render failed"),
    };

    if allow_cache && out_bytes.len() <= MAX_CACHEABLE_OBJECT_BYTES {
        let cache = state.cache.clone();
        let key_clone = cache_key.clone();
        let ct_clone = out_ct.clone();
        let bytes_clone = out_bytes.clone();
        tokio::task::spawn_blocking(move || {
            let _ = cache.put(&key_clone, &ct_clone, &bytes_clone);
        });
    }

    ok_media_response(out_bytes, &out_ct, allow_cache, is_head)
}

struct UpstreamMediaPayload {
    status: StatusCode,
    content_type: String,
    content_range: Option<String>,
    upstream_content_length: Option<String>,
    accept_ranges: String,
    bytes: Vec<u8>,
}

async fn read_upstream_payload(
    upstream: reqwest::Response,
    is_head: bool,
) -> Result<UpstreamMediaPayload, String> {
    let status = StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = upstream
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let content_range = upstream
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);
    let upstream_content_length = upstream
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);
    let accept_ranges = upstream
        .headers()
        .get(reqwest::header::ACCEPT_RANGES)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("bytes")
        .to_string();
    let bytes = if is_head {
        Vec::new()
    } else {
        upstream
            .bytes()
            .await
            .map(|b| b.to_vec())
            .map_err(|e| format!("Media proxy read error: {e}"))?
    };
    Ok(UpstreamMediaPayload {
        status,
        content_type,
        content_range,
        upstream_content_length,
        accept_ranges,
        bytes,
    })
}

async fn serve_media(
    app: &AppHandle,
    uri_str: &str,
    range_header: Option<&str>,
    is_head: bool,
) -> Response<Vec<u8>> {
    let Some(params) = extract_proxy_params(uri_str) else {
        return error_response(StatusCode::BAD_REQUEST, "Missing media target parameter 'u'");
    };

    let target_url = match validate_media_url(&params.target) {
        Ok(u) => u,
        Err(e) => return error_response(StatusCode::FORBIDDEN, &e.to_string()),
    };

    if let Some(strip_w) = params.strip_width
        && range_header.is_none()
    {
        let fallback_url = match params.fallback.as_deref() {
            Some(raw_fb) => match validate_media_url(raw_fb) {
                Ok(u) => Some(u),
                Err(e) => return error_response(StatusCode::FORBIDDEN, &e.to_string()),
            },
            None => None,
        };
        return serve_strip_preview(
            app,
            target_url,
            fallback_url,
            strip_w,
            params.cache,
            is_head,
        )
        .await;
    }

    let allow_cache = params.cache;
    let state = app.state::<AppState>();
    let target_key = target_url.as_str().to_string();

    // Serve from hot RAM or managed on-disk LRU cache when non-range cacheable request hits
    if allow_cache
        && range_header.is_none()
        && let Some((bytes, content_type)) = cache_get_async(&state.cache, &target_key).await
    {
        return ok_media_response(bytes, &content_type, true, is_head);
    }

    let client = state.stream_client.read().await.clone();
    let preferred_cdn = state.settings.read().await.preferred_cdn;
    let routed_url = rewrite_rule34_cdn_url(target_url.as_str(), preferred_cdn)
        .unwrap_or_else(|_| target_url.clone());

    let send_upstream = |url: Url| {
        let mut req = if is_head {
            client.head(url)
        } else {
            client.get(url)
        };
        if let Some(range) = range_header {
            let effective = normalize_range_header(range, allow_cache);
            req = req.header(reqwest::header::RANGE, effective);
        }
        req.send()
    };

    let (upstream, used_fallback) = match send_upstream(routed_url.clone()).await {
        Ok(r) if r.status().is_success() || r.status().is_redirection() || routed_url == target_url => {
            (r, routed_url == target_url)
        }
        Ok(r) => match send_upstream(target_url.clone()).await {
            Ok(fb) => (fb, true),
            Err(_) => (r, true),
        },
        Err(e) => {
            if routed_url != target_url {
                match send_upstream(target_url.clone()).await {
                    Ok(fb) => (fb, true),
                    Err(_) => {
                        return error_response(
                            StatusCode::BAD_GATEWAY,
                            &format!("Media proxy fetch failed: {e}"),
                        );
                    }
                }
            } else {
                return error_response(
                    StatusCode::BAD_GATEWAY,
                    &format!("Media proxy fetch failed: {e}"),
                );
            }
        }
    };

    let payload = match read_upstream_payload(upstream, is_head).await {
        Ok(p) => p,
        Err(e) if !used_fallback => match send_upstream(target_url.clone()).await {
            Ok(fb_resp) => match read_upstream_payload(fb_resp, is_head).await {
                Ok(p) => p,
                Err(e2) => return error_response(StatusCode::BAD_GATEWAY, &e2),
            },
            Err(_) => return error_response(StatusCode::BAD_GATEWAY, &e),
        },
        Err(e) => return error_response(StatusCode::BAD_GATEWAY, &e),
    };

    let UpstreamMediaPayload {
        status,
        content_type,
        content_range,
        upstream_content_length,
        accept_ranges,
        bytes,
    } = payload;

    if !is_head
        && allow_cache
        && status == StatusCode::OK
        && range_header.is_none()
        && content_type.starts_with("image/")
        && bytes.len() <= MAX_CACHEABLE_OBJECT_BYTES
    {
        let cache = state.cache.clone();
        let ct_clone = content_type.clone();
        let bytes_clone = bytes.clone();
        tokio::task::spawn_blocking(move || {
            let _ = cache.put(&target_key, &ct_clone, &bytes_clone);
        });
    }

    let content_len = if is_head {
        upstream_content_length.unwrap_or_else(|| "0".to_string())
    } else {
        bytes.len().to_string()
    };

    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, content_len)
        .header(header::ACCEPT_RANGES, accept_ranges)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Content-Length, Accept-Ranges",
        );

    if let Some(cr) = content_range {
        builder = builder.header(header::CONTENT_RANGE, cr);
    }
    if allow_cache && status == StatusCode::OK {
        builder = builder.header(header::CACHE_CONTROL, "public, max-age=86400");
    }

    builder
        .body(bytes)
        .unwrap_or_else(|_| error_response(StatusCode::INTERNAL_SERVER_ERROR, "response error"))
}

const MAX_LOOPBACK_HEAD_BYTES: usize = 16 * 1024;

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn verify_loopback_token(uri_str: &str, expected_token: &str) -> bool {
    let Ok(parsed) = Url::parse(uri_str) else {
        return false;
    };
    parsed
        .query_pairs()
        .find(|(k, _)| k == "t")
        .is_some_and(|(_, v)| constant_time_eq(v.as_bytes(), expected_token.as_bytes()))
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedLoopbackHead {
    method: String,
    target: String,
    range: Option<String>,
}

fn parse_loopback_head(raw: &[u8]) -> Option<ParsedLoopbackHead> {
    let text = std::str::from_utf8(raw).ok()?;
    let mut lines = text.split("\r\n");
    let req_line = lines.next()?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next()?.to_ascii_uppercase();
    let target = parts.next()?.to_string();
    let mut range = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((name, val)) = line.split_once(':')
            && name.trim().eq_ignore_ascii_case("range")
        {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                range = Some(trimmed.to_string());
            }
        }
    }
    Some(ParsedLoopbackHead {
        method,
        target,
        range,
    })
}

fn serialize_http_response(resp: &Response<Vec<u8>>) -> Vec<u8> {
    let status = resp.status();
    let reason = status.canonical_reason().unwrap_or("OK");
    let mut head = format!("HTTP/1.1 {} {}\r\n", status.as_u16(), reason);
    let mut has_content_len = false;
    for (name, val) in resp.headers() {
        if name == header::CONTENT_LENGTH {
            has_content_len = true;
        }
        if let Ok(v) = val.to_str() {
            head.push_str(name.as_str());
            head.push_str(": ");
            head.push_str(v);
            head.push_str("\r\n");
        }
    }
    if !has_content_len {
        head.push_str(&format!("content-length: {}\r\n", resp.body().len()));
    }
    head.push_str("connection: close\r\n\r\n");

    let mut wire = Vec::with_capacity(head.len() + resp.body().len());
    wire.extend_from_slice(head.as_bytes());
    wire.extend_from_slice(resp.body());
    wire
}

#[cfg_attr(not(mobile), allow(dead_code))]
async fn handle_loopback_connection(
    mut stream: TcpStream,
    app: AppHandle,
    port: u16,
    token: String,
) {
    let mut buf = Vec::with_capacity(2048);
    let mut tmp = [0u8; 2048];
    let head_end = loop {
        match tokio::time::timeout(std::time::Duration::from_secs(5), stream.read(&mut tmp)).await {
            Ok(Ok(0)) | Err(_) => return,
            Ok(Ok(n)) => {
                if buf.len().saturating_add(n) > MAX_LOOPBACK_HEAD_BYTES {
                    let resp = error_response(StatusCode::REQUEST_HEADER_FIELDS_TOO_LARGE, "headers too large");
                    let _ = stream.write_all(&serialize_http_response(&resp)).await;
                    return;
                }
                buf.extend_from_slice(&tmp[..n]);
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    break pos + 4;
                }
            }
            Ok(Err(_)) => return,
        }
    };

    let Some(parsed) = parse_loopback_head(&buf[..head_end]) else {
        let resp = error_response(StatusCode::BAD_REQUEST, "malformed HTTP request");
        let _ = stream.write_all(&serialize_http_response(&resp)).await;
        return;
    };

    if parsed.method == "OPTIONS" {
        let resp = Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range, Content-Type")
            .header(
                header::ACCESS_CONTROL_EXPOSE_HEADERS,
                "Content-Range, Content-Length, Accept-Ranges",
            )
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
        let _ = stream.write_all(&serialize_http_response(&resp)).await;
        return;
    }

    if parsed.method != "GET" && parsed.method != "HEAD" {
        let resp = error_response(StatusCode::METHOD_NOT_ALLOWED, "method not allowed");
        let _ = stream.write_all(&serialize_http_response(&resp)).await;
        return;
    }

    let full_uri = format!("http://127.0.0.1:{port}{}", parsed.target);
    if !verify_loopback_token(&full_uri, &token) {
        let resp = error_response(StatusCode::FORBIDDEN, "missing or invalid proxy token");
        let _ = stream.write_all(&serialize_http_response(&resp)).await;
        return;
    }

    let is_head = parsed.method == "HEAD";
    let resp = serve_media(&app, &full_uri, parsed.range.as_deref(), is_head).await;
    let _ = stream.write_all(&serialize_http_response(&resp)).await;
}

/// Starts a per-launch authenticated loopback HTTP/1.1 media proxy (`127.0.0.1:<port>/proxy`)
/// used on mobile WebViews (especially iOS `WKWebView`) for reliable `206 Partial Content` Range streaming.
#[cfg_attr(not(mobile), allow(dead_code))]
pub async fn start_loopback_proxy(app: AppHandle) -> Result<(u16, String), String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("failed binding mobile media proxy: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("failed reading mobile media proxy addr: {e}"))?
        .port();
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let token_bg = token.clone();

    tauri::async_runtime::spawn(async move {
        loop {
            match listener.accept().await {
                Ok((stream, _peer)) => {
                    let app_c = app.clone();
                    let tok_c = token_bg.clone();
                    tauri::async_runtime::spawn(async move {
                        handle_loopback_connection(stream, app_c, port, tok_c).await;
                    });
                }
                Err(_) => {
                    tokio::time::sleep(std::time::Duration::from_millis(25)).await;
                }
            }
        }
    });

    Ok((port, token))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_encoded_media_url_with_query_suffix() {
        let encoded = "http://booru-media.localhost/proxy?u=https%3A%2F%2Fwimg.rule34.xxx%2Fthumbnails%2F12%2Fthumbnail_abc.jpg%3F998877&cache=1";
        let params = extract_proxy_params(encoded).unwrap();
        assert_eq!(
            params.target,
            "https://wimg.rule34.xxx/thumbnails/12/thumbnail_abc.jpg?998877"
        );
        assert_eq!(params.fallback, None);
        assert!(params.cache);
        assert_eq!(params.strip_width, None);
    }

    #[test]
    fn extracts_strip_preview_params_with_fallback_and_clamping() {
        let encoded = "http://booru-media.localhost/proxy?u=https%3A%2F%2Fwimg.rule34.xxx%2Fsamples%2F1%2Fsample_a.jpg%3F11&fb=https%3A%2F%2Fapi-cdn.rule34.xxx%2Fimages%2F1%2Fa.png%3F11&strip=999&cache=1";
        let params = extract_proxy_params(encoded).unwrap();
        assert_eq!(
            params.target,
            "https://wimg.rule34.xxx/samples/1/sample_a.jpg?11"
        );
        assert_eq!(
            params.fallback.as_deref(),
            Some("https://api-cdn.rule34.xxx/images/1/a.png?11")
        );
        assert_eq!(params.strip_width, Some(480));
        assert!(params.cache);
    }

    #[test]
    fn renders_tall_strip_to_crisp_bounded_jpeg() {
        let img = RgbImage::from_fn(600, 12000, |_, y| {
            if y < 6000 {
                Rgb([40, 120, 220])
            } else {
                Rgb([220, 80, 40])
            }
        });
        let mut png_bytes = Vec::new();
        img.write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .unwrap();

        let jpeg = render_strip_jpeg(&png_bytes, 360).expect("strip jpeg rendered");
        let (out_w, out_h) = read_image_dimensions(&jpeg).unwrap();
        assert_eq!(out_w, 360);
        assert_eq!(out_h, MAX_STRIP_OUTPUT_HEIGHT);
    }

    #[test]
    fn flattens_transparent_png_to_white_background() {
        let img = image::RgbaImage::from_fn(400, 1000, |_, y| {
            if y < 500 {
                image::Rgba([0, 0, 0, 0])
            } else {
                image::Rgba([10, 10, 10, 255])
            }
        });
        let mut png_bytes = Vec::new();
        img.write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .unwrap();

        let jpeg = render_strip_jpeg(&png_bytes, 360).expect("transparent strip rendered");
        let decoded = ImageReader::new(Cursor::new(&jpeg))
            .with_guessed_format()
            .unwrap()
            .decode()
            .unwrap()
            .to_rgb8();
        let top_px = decoded.get_pixel(10, 10);
        assert!(
            top_px[0] > 240 && top_px[1] > 240 && top_px[2] > 240,
            "transparent region should flatten onto white, got {:?}",
            top_px
        );
        let bottom_px = decoded.get_pixel(10, decoded.height() - 10);
        assert!(
            bottom_px[0] < 30 && bottom_px[1] < 30 && bottom_px[2] < 30,
            "opaque dark lineart should remain dark, got {:?}",
            bottom_px
        );
    }

    #[test]
    fn caps_open_ended_video_range_headers() {
        assert_eq!(
            normalize_range_header("bytes=0-", false),
            "bytes=0-786431"
        );
        assert_eq!(
            normalize_range_header("bytes=786432-", false),
            "bytes=786432-2883583"
        );
        assert_eq!(
            normalize_range_header("bytes=1000-2000", false),
            "bytes=1000-2000"
        );
        assert_eq!(
            normalize_range_header("bytes=0-", true),
            "bytes=0-"
        );
    }

    #[test]
    fn parses_loopback_http_head_and_enforces_token() {
        let raw = b"GET /proxy?t=secret123&u=https%3A%2F%2Fwimg.rule34.xxx%2Fimages%2F1%2Fa.mp4%3F9&cache=0 HTTP/1.1\r\nHost: 127.0.0.1:45123\r\nRange: bytes=0-65535\r\n\r\n";
        let parsed = parse_loopback_head(raw).unwrap();
        assert_eq!(parsed.method, "GET");
        assert_eq!(parsed.range.as_deref(), Some("bytes=0-65535"));

        let full_uri = format!("http://127.0.0.1:45123{}", parsed.target);
        assert!(verify_loopback_token(&full_uri, "secret123"));
        assert!(!verify_loopback_token(&full_uri, "wrong"));
        assert!(!verify_loopback_token(
            "http://127.0.0.1:45123/proxy?u=https%3A%2F%2Fwimg.rule34.xxx%2Fa.jpg",
            "secret123"
        ));

        let params = extract_proxy_params(&full_uri).unwrap();
        assert_eq!(params.target, "https://wimg.rule34.xxx/images/1/a.mp4?9");
        assert!(!params.cache);

        let resp = ok_media_response(b"hello".to_vec(), "image/jpeg", true, false);
        let wire = serialize_http_response(&resp);
        let text = String::from_utf8(wire).unwrap();
        assert!(text.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(text.contains("content-type: image/jpeg\r\n"));
        assert!(text.contains("accept-ranges: bytes\r\n"));
        assert!(text.ends_with("\r\n\r\nhello"));
    }
}
