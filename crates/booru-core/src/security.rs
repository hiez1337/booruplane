use crate::models::{PreferredCdnLocation, SiteId};
use anyhow::{bail, Result};
use url::{Host, Url};

pub const ALLOWED_MEDIA_HOSTS: &[&str] = &[
    // Rule34.xxx verified direct CDN allowlist
    "rule34.xxx",
    "api.rule34.xxx",
    "ac.rule34.xxx",
    "wimg.rule34.xxx",
    "us.rule34.xxx",
    "aws-mp4.rule34.xxx",
    "uswebm.rule34.xxx",
    "nymp4.rule34.xxx",
    "ahrimp4.rule34.xxx",
    "ws-cdn-video.rule34.xxx",
    "api-cdn.rule34.xxx",
    "api-cdn-mp4.rule34.xxx",
    // Planned official CDNs (strictly enumerated)
    "gelbooru.com",
    "img3.gelbooru.com",
    "img4.gelbooru.com",
    "video-cdn1.gelbooru.com",
    "danbooru.donmai.us",
    "cdn.donmai.us",
];

pub const BLOCKED_AD_DOMAINS: &[&str] = &[
    "magsrv.com",
    "tsyndicate.com",
    "tybacogytygogi.com",
    "rokavitynagejy.com",
    "smartfloralab.com",
    "bkcdn.net",
    "gamingadlt.com",
    "moneygrubbingwhore.com",
];

fn normalize_domain(url: &Url) -> Result<String> {
    if !url.username().is_empty() || url.password().is_some() {
        bail!("URL must not contain credentials");
    }
    let Some(host) = url.host() else {
        bail!("URL missing host");
    };
    match host {
        Host::Domain(domain) => {
            let lower = domain.trim_end_matches('.').to_ascii_lowercase();
            if lower.is_empty()
                || lower == "localhost"
                || lower.ends_with(".localhost")
                || lower.ends_with(".local")
                || lower.ends_with(".internal")
                || lower.ends_with(".lan")
                || lower.ends_with(".home")
                || !lower.contains('.')
                || lower.parse::<std::net::IpAddr>().is_ok()
            {
                bail!("local or internal host is not allowed");
            }
            Ok(lower)
        }
        Host::Ipv4(_) | Host::Ipv6(_) => bail!("direct IP hosts are not allowed"),
    }
}

/// Validates a media URL for `booru-media://` and downloads.
/// Preserves the FULL original URL verbatim (including `?<id>` query suffixes).
pub fn validate_media_url(raw: &str) -> Result<Url> {
    let trimmed = raw.trim();
    let parsed = Url::parse(trimmed).map_err(|e| anyhow::anyhow!("Invalid media URL: {e}"))?;
    if parsed.scheme() != "https" {
        bail!("Only https:// media URLs are allowed");
    }
    let domain = normalize_domain(&parsed)?;
    if !ALLOWED_MEDIA_HOSTS.contains(&domain.as_str()) {
        bail!("Media host '{domain}' is not in the CDN allowlist");
    }
    Ok(parsed)
}

const RULE34_VIDEO_HOSTS: &[&str] = &[
    "aws-mp4.rule34.xxx",
    "uswebm.rule34.xxx",
    "nymp4.rule34.xxx",
    "ahrimp4.rule34.xxx",
    "ws-cdn-video.rule34.xxx",
    "api-cdn-mp4.rule34.xxx",
];

/// Rewrites a validated Rule34.xxx media URL to the user's preferred CDN node while
/// preserving path and `?<id>` query parameters verbatim and re-enforcing the strict CDN allowlist.
pub fn rewrite_rule34_cdn_url(raw: &str, cdn: PreferredCdnLocation) -> Result<Url> {
    let mut parsed = validate_media_url(raw)?;
    let Some((vid_host, img_host, thumb_host)) = cdn.rule34_hosts() else {
        return Ok(parsed);
    };

    let domain = normalize_domain(&parsed)?;
    if domain == "api.rule34.xxx"
        || domain == "ac.rule34.xxx"
        || (domain != "rule34.xxx" && !domain.ends_with(".rule34.xxx"))
    {
        return Ok(parsed);
    }

    let path_lower = parsed.path().to_ascii_lowercase();
    let is_thumb = path_lower.starts_with("/thumbnails/") || path_lower.contains("/thumbnail_");
    let is_video = RULE34_VIDEO_HOSTS.contains(&domain.as_str())
        || path_lower.ends_with(".mp4")
        || path_lower.ends_with(".webm")
        || path_lower.ends_with(".mov")
        || path_lower.ends_with(".m4v");

    let target_host = if is_thumb {
        thumb_host
    } else if is_video {
        vid_host
    } else {
        img_host
    };

    if domain != target_host {
        parsed
            .set_host(Some(target_host))
            .map_err(|_| anyhow::anyhow!("Failed setting preferred CDN host '{target_host}'"))?;
    }

    validate_media_url(parsed.as_str())
}

/// Updates or removes Rule34.xxx CDN override cookies (`vid_domain_override`, `img_domain_override`,
/// `thumb_domain_override`, `domain_override_location`) inside a `Cookie` header string while
/// preserving all authentication and Cloudflare cookies verbatim.
pub fn merge_rule34_cdn_cookies(existing: Option<&str>, cdn: PreferredCdnLocation) -> String {
    const CDN_COOKIE_NAMES: &[&str] = &[
        "vid_domain_override",
        "img_domain_override",
        "thumb_domain_override",
        "domain_override_location",
    ];
    let mut kept: Vec<String> = Vec::new();
    if let Some(raw) = existing {
        for part in raw.split(';') {
            let trimmed = part.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some((k, _)) = trimmed.split_once('=')
                && CDN_COOKIE_NAMES
                    .iter()
                    .any(|n| k.trim().eq_ignore_ascii_case(n))
            {
                continue;
            }
            kept.push(trimmed.to_string());
        }
    }
    if let (Some((vid, img, thumb)), Some(loc)) = (cdn.rule34_hosts(), cdn.as_rule34_cookie_label())
    {
        kept.push(format!("vid_domain_override=https://{vid}/"));
        kept.push(format!("img_domain_override=https://{img}/"));
        kept.push(format!("thumb_domain_override=https://{thumb}/"));
        kept.push(format!("domain_override_location={loc}"));
    }
    kept.join("; ")
}

/// Validates external URLs opened in the system default browser.
pub fn validate_external_url(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    let parsed = Url::parse(trimmed).map_err(|e| anyhow::anyhow!("Invalid external URL: {e}"))?;
    if parsed.scheme() != "https" {
        bail!("Only https:// URLs are allowed");
    }
    let _domain = normalize_domain(&parsed)?;
    Ok(parsed.to_string())
}

/// Validates navigation inside the isolated WebView2 login window.
/// Enforces strict domain allowlist + Cloudflare Turnstile while blocking ad/redirect domains.
pub fn is_login_navigation_allowed(url: &Url, site: SiteId) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let Ok(domain) = normalize_domain(url) else {
        return false;
    };
    if BLOCKED_AD_DOMAINS
        .iter()
        .any(|ad| domain == *ad || domain.ends_with(&format!(".{ad}")))
    {
        return false;
    }
    if domain == "challenges.cloudflare.com" {
        return true;
    }
    match site {
        SiteId::Rule34 => domain == "rule34.xxx" || domain.ends_with(".rule34.xxx"),
        SiteId::Gelbooru => domain == "gelbooru.com" || domain.ends_with(".gelbooru.com"),
        SiteId::Danbooru => domain == "danbooru.donmai.us",
    }
}

/// Normalizes an HTTP or SOCKS5 proxy string for Tauri/WebView2 `WebviewWindowBuilder::proxy_url`.
/// WebView2 / Tauri accepts only `http://` and `socks5://` (converting `socks5h://` -> `socks5://`).
pub fn normalize_webview_proxy_url(raw: &str) -> Option<Url> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let rewritten = if let Some(rest) = trimmed.strip_prefix("socks5h://") {
        format!("socks5://{rest}")
    } else if let Some(rest) = trimmed.strip_prefix("SOCKS5H://") {
        format!("socks5://{rest}")
    } else {
        trimmed.to_string()
    };
    let parsed = Url::parse(&rewritten).ok()?;
    match parsed.scheme() {
        "http" | "socks5" if parsed.host_str().is_some() => Some(parsed),
        _ => None,
    }
}

/// Deterministic filesystem-safe profile tag for WebView2 login `data_directory` isolation.
pub fn login_proxy_profile_tag(proxy: Option<&Url>) -> String {
    let Some(url) = proxy else {
        return "direct".to_string();
    };
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in url.as_str().as_bytes() {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("proxy_{hash:016x}")
}

/// Layer 2 WebView2 anti-ad + popup blocker + Account Options credential auto-extractor script.
pub const RULE34_LOGIN_INIT_SCRIPT: &str = r#"(function () {
  'use strict';

  // Windows WebView2 injects initialization_script into subframes too.
  // Never touch Cloudflare Turnstile or third-party subframes.
  if (window.top !== window.self) return;
  const host = String(location.hostname || '').toLowerCase();
  if (host !== 'rule34.xxx' && !host.endsWith('.rule34.xxx')) return;
  const isRule34Site = host === 'rule34.xxx' || host === 'www.rule34.xxx';

  // 1. Block popups & click-hijackers
  try {
    Object.defineProperty(window, 'open', {
      configurable: true,
      writable: true,
      value: function () { return null; }
    });
  } catch (_) {}

  const BLOCKED_HOSTS = [
    'magsrv.com',
    'tsyndicate.com',
    'tybacogytygogi.com',
    'rokavitynagejy.com',
    'smartfloralab.com',
    'bkcdn.net',
    'gamingadlt.com',
    'moneygrubbingwhore.com'
  ];

  const AD_SELECTORS = [
    'span[data-nosnippet]',
    '#pv_leaderboard',
    '.postListSidebarRight',
    '.horizontalFlexWithMargins',
    'ins',
    '[id^="msg-native-widget"]',
    '.msg-native-widget',
    '.exo-native-widget',
    'div[data-uid]',
    'a[rel="sponsored"]'
  ];
  const COMBINED_AD_SELECTOR = AD_SELECTORS.join(', ');

  function isBlockedUrl(raw) {
    if (!raw) return false;
    const lower = String(raw).toLowerCase();
    return BLOCKED_HOSTS.some((h) => lower.includes(h));
  }

  function isTurnstileIframe(el) {
    if (!el || el.tagName !== 'IFRAME') return false;
    const src = String(el.getAttribute('src') || el.src || '').toLowerCase();
    const id = String(el.id || '').toLowerCase();
    const name = String(el.name || '').toLowerCase();
    const title = String(el.getAttribute('title') || '').toLowerCase();
    if (
      src.includes('challenges.cloudflare.com') ||
      id.startsWith('cf-chl-widget') ||
      name.startsWith('cf-chl-widget') ||
      title.includes('cloudflare')
    ) {
      return true;
    }
    try {
      if (el.closest('.cf-turnstile, #turnstile-wrapper, [data-sitekey]')) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function maybeRemoveIframe(el) {
    if (!el || el.tagName !== 'IFRAME') return;
    if (isTurnstileIframe(el)) return;
    const src = String(el.getAttribute('src') || '').trim();
    // Avoid deleting a freshly created blank iframe that Turnstile may still be configuring;
    // remove immediately if it has any non-Turnstile src or lives inside an ad container.
    if (src.length > 0 || isBlockedUrl(src) || el.closest(COMBINED_AD_SELECTOR)) {
      el.remove();
    }
  }

  function injectAdblockCss() {
    if (document.getElementById('booruplane-adblock-css')) return;
    const target = document.head || document.documentElement;
    if (!target) return;
    const style = document.createElement('style');
    style.id = 'booruplane-adblock-css';
    style.textContent =
      // Layer-2 ad hiding (Cloudflare Turnstile iframes explicitly exempted)
      COMBINED_AD_SELECTOR +
      ', iframe:not([src*="challenges.cloudflare.com"]):not([id^="cf-chl-widget"]):not([title*="Cloudflare" i]):not(.cf-turnstile iframe) { display: none !important; visibility: hidden !important; pointer-events: none !important; width: 0 !important; height: 0 !important; }' +
      // Hide green Rule34 chrome, navbar, mascot banner, mobile menus
      '#header, ul#navbar, ul#subnavbar, #rmainmenu, #rnomenu1, #rsubmenu, #rnomenu2, #rlmainmenu, #rlnomenu1, #rlsubmenu, #rlnomenu2, #long-notice, #user-index > h1, .bp-hidden-item { display: none !important; }' +
      // BooruPlane Obsidian Dark skin
      'html, body { background: #040405 !important; color: #ededf0 !important; font-family: "Inter", "Segoe UI", system-ui, sans-serif !important; font-size: 13px !important; line-height: 1.5 !important; margin: 0 !important; padding: 54px 0 32px 0 !important; min-height: 100vh !important; box-sizing: border-box !important; color-scheme: dark !important; }' +
      'a { color: #ededf0 !important; text-decoration: none !important; }' +
      'a:hover { color: #ffffff !important; }' +
      '#content { max-width: 780px !important; margin: 18px auto !important; padding: 0 20px !important; background: transparent !important; border: 0 !important; float: none !important; width: auto !important; }' +
      // Top BooruPlane control bar (non-clipping responsive flex)
      '#booruplane-bar { position: fixed; top: 0; left: 0; right: 0; z-index: 2147483647; height: 46px; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 0 14px; background: #0f0f12; color: #ededf0; border-bottom: 1px solid rgba(255,255,255,0.08); font-family: "Inter", "Segoe UI", system-ui, sans-serif; font-size: 12.5px; box-sizing: border-box; }' +
      '#booruplane-bar .bp-left { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; overflow: hidden; }' +
      '#booruplane-bar .bp-brand { font-weight: 600; color: #ededf0; white-space: nowrap; flex-shrink: 0; }' +
      '#booruplane-bar .bp-msg { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #a1a1aa; }' +
      '#booruplane-bar .bp-right { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }' +
      '#booruplane-bar button { background: #17171b; color: #ededf0; border: 1px solid rgba(255,255,255,0.1); border-radius: 10px; padding: 5px 10px; font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap; transition: background 0.15s; }' +
      '#booruplane-bar button:hover { background: #27272e; }' +
      '#booruplane-bar button.bp-btn-primary { background: #e4e4e9; color: #070709; border-color: transparent; font-weight: 600; }' +
      '#booruplane-bar button.bp-btn-primary:hover { opacity: 0.9; }' +
      '#booruplane-bar button.bp-btn-danger:hover { background: rgba(248,113,113,0.18); color: #f87171; border-color: rgba(248,113,113,0.35); }' +
      '#booruplane-bar .bp-ok { color: #34d399 !important; font-weight: 600; }' +
      '#booruplane-bar .bp-warn { color: #fbbf24 !important; font-weight: 600; }' +
      // Account Home (#user-index) & Login card
      '#user-index, #user-edit, #content > form, #content > div.bp-auth-card { background: #0f0f12 !important; border: 1px solid rgba(255,255,255,0.08) !important; border-radius: 18px !important; padding: 22px 24px !important; }' +
      '#user-index { max-width: 540px !important; margin: 12px auto !important; }' +
      '#user-index .bp-home-title { font-size: 16px; font-weight: 600; margin: 0 0 4px 0; color: #ededf0; }' +
      '#user-index .bp-home-sub { font-size: 12.5px; color: #a1a1aa; margin: 0 0 18px 0; }' +
      '#user-index h4 { margin: 0 !important; }' +
      '#user-index .bp-home-card { display: block; background: #17171b; border: 1px solid rgba(255,255,255,0.07); border-radius: 13px; padding: 12px 14px; margin-bottom: 8px; transition: background 0.15s, border-color 0.15s; }' +
      '#user-index .bp-home-card:hover { background: #1f1f25; border-color: rgba(255,255,255,0.14); }' +
      '#user-index .bp-home-card.bp-home-primary { border-color: rgba(52,211,153,0.35); background: rgba(52,211,153,0.06); }' +
      '#user-index .bp-home-card a, #user-index .bp-home-card button { display: block; width: 100%; text-align: left; background: transparent !important; border: 0 !important; padding: 0 !important; color: #ededf0 !important; font-size: 13.5px !important; font-weight: 600 !important; cursor: pointer !important; }' +
      '#user-index .bp-home-card p { margin: 3px 0 0 0 !important; font-size: 12px !important; color: #a1a1aa !important; }' +
      '#user-index .bp-home-card.bp-home-logout button { color: #f87171 !important; }' +
      // Options form & tables
      '#user-edit > p { color: #a1a1aa !important; margin: 0 0 14px 0 !important; font-size: 12.5px !important; }' +
      'table.form, table.highlightable { width: 100% !important; border-collapse: separate !important; border-spacing: 0 10px !important; background: transparent !important; }' +
      'table.form td, table.form th, table.highlightable td { border: 0 !important; background: transparent !important; color: #ededf0 !important; padding: 8px 10px !important; vertical-align: top !important; }' +
      'table.form tr { background: #17171b !important; }' +
      'table.form tr.bp-api-row td { background: #17171b !important; border-top: 1px solid rgba(52,211,153,0.35) !important; border-bottom: 1px solid rgba(52,211,153,0.35) !important; padding: 14px !important; }' +
      'table.form tr.bp-api-row td:first-child { border-left: 1px solid rgba(52,211,153,0.35) !important; border-radius: 13px 0 0 13px !important; width: 32% !important; }' +
      'table.form tr.bp-api-row td:last-child { border-right: 1px solid rgba(52,211,153,0.35) !important; border-radius: 0 13px 13px 0 !important; }' +
      'table.form tr.bp-api-row.bp-api-missing td { border-color: rgba(251,191,36,0.5) !important; }' +
      'table.form tr.bp-extra-opt-row { display: none !important; }' +
      'table.form.bp-show-extra tr.bp-extra-opt-row { display: table-row !important; }' +
      'table.form tr.bp-extra-opt-row td { background: #121216 !important; border-top: 1px solid rgba(255,255,255,0.05) !important; border-bottom: 1px solid rgba(255,255,255,0.05) !important; }' +
      'table.form tr.bp-toggle-row td { background: transparent !important; padding: 4px 0 !important; }' +
      'table.form tfoot tr, table.form tfoot td { background: transparent !important; padding: 12px 0 0 0 !important; }' +
      'label.block { display: block !important; font-weight: 600 !important; color: #ededf0 !important; margin-bottom: 4px !important; }' +
      'td p, small { color: #a1a1aa !important; font-size: 11.5px !important; }' +
      // Form inputs, textareas, selects, buttons
      'input[type="text"], input[type="password"], input[type="email"], textarea, select { background: #08080a !important; color: #ededf0 !important; border: 1px solid rgba(255,255,255,0.12) !important; border-radius: 10px !important; padding: 8px 11px !important; font-family: "Inter", "Segoe UI", system-ui, sans-serif !important; font-size: 13px !important; box-sizing: border-box !important; outline: none !important; }' +
      'textarea { font-family: "JetBrains Mono", "Cascadia Code", Consolas, monospace !important; font-size: 12px !important; width: 100% !important; }' +
      'input[type="text"]:focus, input[type="password"]:focus, input[type="email"]:focus, textarea:focus, select:focus { border-color: rgba(255,255,255,0.32) !important; }' +
      'input[type="submit"], button[type="submit"] { background: #e4e4e9 !important; color: #070709 !important; border: 0 !important; border-radius: 11px !important; padding: 9px 18px !important; font-size: 13px !important; font-weight: 600 !important; cursor: pointer !important; }' +
      'input[type="submit"]:hover, button[type="submit"]:hover { opacity: 0.9 !important; }' +
      '.bp-extra-toggle-btn { width: 100%; background: #17171b !important; color: #a1a1aa !important; border: 1px solid rgba(255,255,255,0.08) !important; border-radius: 11px !important; padding: 8px 14px !important; font-size: 12px !important; font-weight: 500 !important; cursor: pointer !important; text-align: left !important; }' +
      '.bp-extra-toggle-btn:hover { background: #1f1f25 !important; color: #ededf0 !important; }' +
      '#notice { background: #17171b !important; color: #34d399 !important; border: 1px solid rgba(52,211,153,0.35) !important; border-radius: 11px !important; padding: 10px 14px !important; margin: 0 auto 14px auto !important; max-width: 740px !important; }';
    target.appendChild(style);
  }

  function scrubElement(el) {
    if (!el || el.nodeType !== 1 || el.id === 'booruplane-bar') return false;
    if (el.tagName === 'SCRIPT') {
      if (isBlockedUrl(el.getAttribute('src'))) {
        el.remove();
        return true;
      }
      return false;
    }
    if (el.tagName === 'IFRAME') {
      maybeRemoveIframe(el);
      return !el.isConnected;
    }
    try {
      if (el.matches && el.matches(COMBINED_AD_SELECTOR)) {
        el.remove();
        return true;
      }
    } catch (_) {}
    return false;
  }

  function scrubAds(root) {
    if (root && root.nodeType === 1 && scrubElement(root)) {
      return;
    }
    const scope = root && root.querySelectorAll ? root : document;
    scope.querySelectorAll(COMBINED_AD_SELECTOR).forEach((el) => {
      if (el.id !== 'booruplane-bar') el.remove();
    });
    scope.querySelectorAll('iframe').forEach(maybeRemoveIframe);
    scope.querySelectorAll('script[src]').forEach((el) => {
      if (isBlockedUrl(el.getAttribute('src'))) {
        el.remove();
      }
    });
  }

  function sendBridge(path) {
    try {
      // Standard https:// sentinel path on the same origin: always triggers WebView2 NavigationStarting
      // without OS external-protocol prompts, and Rust on_navigation cancels it before any network I/O.
      window.location.href = 'https://rule34.xxx/__booruplane_auth__/' + path;
    } catch (_) {}
  }

  let extractedOnce = false;

  function submitRealLogout() {
    const existingForm = document.querySelector('form[action*="code=01"]');
    if (existingForm) {
      existingForm.submit();
      return;
    }
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = 'https://rule34.xxx/index.php?page=account&s=login&code=01';
    document.body.appendChild(form);
    form.submit();
  }

  function renderHelperBar(statusText, statusClass) {
    if (!document.body || !isRule34Site) return;
    let bar = document.getElementById('booruplane-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'booruplane-bar';
      document.body.prepend(bar);
    }
    bar.replaceChildren();

    const left = document.createElement('div');
    left.className = 'bp-left';
    const title = document.createElement('span');
    title.className = 'bp-brand';
    title.textContent = 'BooruPlane ·';
    const msg = document.createElement('span');
    msg.className = 'bp-msg ' + (statusClass || '');
    msg.textContent = statusText;
    msg.title = statusText;
    left.appendChild(title);
    left.appendChild(msg);

    const right = document.createElement('div');
    right.className = 'bp-right';

    const btnHome = document.createElement('button');
    btnHome.type = 'button';
    btnHome.textContent = 'Аккаунт';
    btnHome.onclick = function () {
      window.location.href = 'https://rule34.xxx/index.php?page=account&s=home';
    };

    const btnOptions = document.createElement('button');
    btnOptions.type = 'button';
    btnOptions.className = 'bp-btn-primary';
    btnOptions.textContent = 'API-ключ';
    btnOptions.onclick = function () {
      window.location.href = 'https://rule34.xxx/index.php?page=account&s=options';
    };

    const btnSync = document.createElement('button');
    btnSync.type = 'button';
    btnSync.textContent = 'Cookies';
    btnSync.onclick = function () {
      sendBridge('sync-cookies');
      msg.className = 'bp-msg bp-ok';
      msg.textContent = 'Cookies синхронизированы с BooruPlane.';
    };

    const btnLogout = document.createElement('button');
    btnLogout.type = 'button';
    btnLogout.className = 'bp-btn-danger';
    btnLogout.textContent = 'Выйти';
    btnLogout.onclick = submitRealLogout;

    right.appendChild(btnHome);
    right.appendChild(btnOptions);
    right.appendChild(btnSync);
    right.appendChild(btnLogout);
    bar.appendChild(left);
    bar.appendChild(right);
  }

  function skinAccountHome() {
    const root = document.getElementById('user-index');
    if (!root || root.dataset.bpSkinned === '1') return;
    root.dataset.bpSkinned = '1';

    const keepPatterns = [
      { match: 's=options', title: 'API-ключ и настройки аккаунта', desc: 'Получить или обновить API Access Credentials и параметры аккаунта Rule34.xxx', primary: true },
      { match: 's=change_password', title: 'Смена пароля', desc: 'Изменить пароль от аккаунта Rule34.xxx', primary: false },
      { match: 's=security', title: 'Двухфакторная защита (2FA)', desc: 'Настройка TOTP-кодов для защиты аккаунта', primary: false },
      { match: 's=change_email', title: 'Смена E-Mail', desc: 'Обновить привязанный адрес электронной почты', primary: false }
    ];

    const header = document.createElement('div');
    header.innerHTML = '';
    const h = document.createElement('div');
    h.className = 'bp-home-title';
    h.textContent = 'Аккаунт Rule34.xxx';
    const sub = document.createElement('div');
    sub.className = 'bp-home-sub';
    sub.textContent = 'Вы вошли в аккаунт. Откройте «API-ключ и настройки аккаунта», чтобы ключи подтянулись сами.';
    header.appendChild(h);
    header.appendChild(sub);

    const cardsWrap = document.createElement('div');
    const nodes = Array.from(root.children);
    let logoutCard = null;
    const matchedCards = [];

    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const nextEl = nodes[i + 1];
      const nextIsP = nextEl && nextEl.tagName === 'P';

      if (el.tagName === 'FORM' && String(el.getAttribute('action') || '').includes('code=01')) {
        const card = document.createElement('div');
        card.className = 'bp-home-card bp-home-logout';
        const btn = el.querySelector('button[type="submit"], input[type="submit"]');
        if (btn && btn.tagName === 'BUTTON') btn.textContent = 'Выйти из аккаунта';
        card.appendChild(el);
        const p = document.createElement('p');
        p.textContent = 'Выйти из этого аккаунта и войти под другим';
        card.appendChild(p);
        if (nextIsP) nextEl.classList.add('bp-hidden-item');
        logoutCard = card;
        continue;
      }

      if (el.tagName === 'H4') {
        const a = el.querySelector('a');
        const href = a ? String(a.getAttribute('href') || '') : '';
        const spec = keepPatterns.find((k) => href.includes(k.match));
        if (spec && a) {
          const card = document.createElement('div');
          card.className = 'bp-home-card' + (spec.primary ? ' bp-home-primary' : '');
          a.textContent = spec.title;
          card.appendChild(el);
          const p = document.createElement('p');
          p.textContent = spec.desc;
          card.appendChild(p);
          if (nextIsP) nextEl.classList.add('bp-hidden-item');
          matchedCards.push({ primary: spec.primary, card });
        } else {
          el.classList.add('bp-hidden-item');
          if (nextIsP) nextEl.classList.add('bp-hidden-item');
        }
        continue;
      }

      if (el.tagName === 'H1' || el.tagName === 'P') {
        el.classList.add('bp-hidden-item');
      }
    }

    matchedCards.sort((a, b) => Number(b.primary) - Number(a.primary));
    for (const item of matchedCards) cardsWrap.appendChild(item.card);
    if (logoutCard) cardsWrap.appendChild(logoutCard);
    root.prepend(cardsWrap);
    root.prepend(header);
  }

  function skinAccountOptions(hasKey, hasUid) {
    const editRoot = document.getElementById('user-edit');
    if (!editRoot || editRoot.dataset.bpSkinned === '1') return;
    const table = editRoot.querySelector('table.form, table.highlightable');
    const tbody = table ? table.querySelector('tbody') : null;
    if (!table || !tbody) return;
    editRoot.dataset.bpSkinned = '1';

    const rows = Array.from(tbody.querySelectorAll(':scope > tr'));
    let apiRow = null;
    const extraRows = [];

    for (const tr of rows) {
      if (tr.querySelector('input[name="generate_api_key"]')) {
        apiRow = tr;
      } else if (tr.querySelector('input[name="csrf"]')) {
        tr.style.display = 'none';
      } else {
        extraRows.push(tr);
      }
    }

    if (apiRow) {
      apiRow.classList.add('bp-api-row');
      if (!hasKey || !hasUid) apiRow.classList.add('bp-api-missing');
      tbody.prepend(apiRow);
    }

    for (const tr of extraRows) {
      tr.classList.add('bp-extra-opt-row');
    }

    if (extraRows.length > 0) {
      const toggleTr = document.createElement('tr');
      toggleTr.className = 'bp-toggle-row';
      const td = document.createElement('td');
      td.colSpan = 2;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bp-extra-toggle-btn';
      const collapsedLabel = '▸ Показать остальные настройки сайта Rule34 (' + extraRows.length + ')';
      const expandedLabel = '▾ Скрыть остальные настройки сайта';
      btn.textContent = collapsedLabel;
      btn.onclick = function () {
        const opened = table.classList.toggle('bp-show-extra');
        btn.textContent = opened ? expandedLabel : collapsedLabel;
      };
      td.appendChild(btn);
      toggleTr.appendChild(td);
      if (apiRow && apiRow.nextSibling) {
        tbody.insertBefore(toggleTr, apiRow.nextSibling);
      } else {
        tbody.appendChild(toggleTr);
      }
    }
  }

  function inspectOptionsPage() {
    if (!isRule34Site) return;
    const params = new URLSearchParams(location.search);
    const page = params.get('page');
    const sub = params.get('s');

    // Rule34 returns an empty white <body></body> on s=login when the WebView2 profile is already logged in.
    if (page === 'account' && sub === 'login') {
      const hasForm = Boolean(document.querySelector('form'));
      const nonBarText = Array.from(document.body ? document.body.children : [])
        .filter((el) => el.id !== 'booruplane-bar')
        .map((el) => String(el.textContent || '').trim())
        .join('');
      if (!hasForm && nonBarText.length < 16) {
        renderHelperBar('Вы уже вошли в аккаунт. Переходим в настройки...', 'bp-ok');
        window.location.replace('https://rule34.xxx/index.php?page=account&s=home');
        return;
      }
      renderHelperBar('Введите логин и пароль (и при необходимости пройдите Turnstile).', '');
      return;
    }

    if (page === 'account' && sub === 'home') {
      skinAccountHome();
      renderHelperBar('Сессия активна. Нажмите «API-ключ», чтобы ключи подтянулись сами, или закройте окно.', 'bp-ok');
      return;
    }

    if (page === 'favorites' && sub === 'view') {
      renderHelperBar('Проверка Cloudflare пройдена! Закройте окно, и избранное обновится само.', 'bp-ok');
      sendBridge('sync-cookies');
      return;
    }

    const isOptions = page === 'account' && sub === 'options';
    if (!isOptions) {
      renderHelperBar(
        'Войдите в аккаунт или пройдите проверку Cloudflare, затем откройте «API-ключ».',
        ''
      );
      return;
    }

    const genInput = document.querySelector('input[name="generate_api_key"]');
    const textarea = genInput && genInput.closest('td') ? genInput.closest('td').querySelector('textarea') : null;
    const rawVal = textarea ? String(textarea.value || '').trim() : '';

    const keyMatch = rawVal.match(/api_key=([^&\s]+)/i);
    const uidMatch = rawVal.match(/user_id=([^&\s]+)/i);
    const hasKey = Boolean(keyMatch && keyMatch[1] && keyMatch[1].trim().length > 0);
    const hasUid = Boolean(uidMatch && uidMatch[1] && uidMatch[1].trim().length > 0);

    skinAccountOptions(hasKey, hasUid);

    if (hasKey && hasUid) {
      renderHelperBar('API-ключ и cookies сохранены в BooruPlane! Окно можно закрыть.', 'bp-ok');
      if (!extractedOnce) {
        extractedOnce = true;
        sendBridge('extract?raw=' + encodeURIComponent(rawVal));
      }
    } else if (genInput) {
      renderHelperBar(
        'Ключ ещё не создан: поставьте галочку «Generate New Key?» и нажмите «Save».',
        'bp-warn'
      );
    } else {
      renderHelperBar('Войдите в аккаунт на Rule34.xxx, чтобы увидеть секцию API Access Credentials.', 'bp-warn');
    }
  }

  // Inject obsidian dark CSS immediately at document_start to eliminate lime-green flash
  injectAdblockCss();

  function boot() {
    injectAdblockCss();
    scrubAds(document);
    inspectOptionsPage();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  const obs = new MutationObserver((mutations) => {
    injectAdblockCss();
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node && node.nodeType === 1) {
          scrubAds(node);
        }
      }
    }
  });
  obs.observe(document, { childList: true, subtree: true });
})();
"#;

/// Direct top-level navigation WebView2 session worker script for Rule34 HTML/cookie operations
/// (favorites page, addfav.php, favorites delete). Runs 1 real document navigation (Sec-Fetch-Mode: navigate)
/// so Cloudflare challenge precursor passes cleanly without hitting cors-fetch 403 or 2-req/10s rate limits.
pub const RULE34_SESSION_WORKER_INIT_SCRIPT: &str = r#"(function () {
  'use strict';
  if (window.top !== window.self) return;
  const host = String(location.hostname || '').toLowerCase();
  if (host !== 'rule34.xxx' && host !== 'www.rule34.xxx') return;

  try {
    Object.defineProperty(window, 'open', {
      configurable: true,
      writable: true,
      value: function () { return null; }
    });
  } catch (_) {}

  let sent = false;
  function sendResult(payload) {
    if (sent) return;
    sent = true;
    try {
      window.location.href =
        'https://rule34.xxx/__booruplane_rpc__/result?data=' +
        encodeURIComponent(JSON.stringify(payload));
    } catch (_) {}
  }

  function isCloudflarePage() {
    const title = String(document.title || '').toLowerCase();
    const bodyText = document.body ? String(document.body.innerText || '').toLowerCase() : '';
    return (
      title.includes('just a moment') ||
      bodyText.includes('verify you are human') ||
      bodyText.includes('checking if the site connection is secure') ||
      Boolean(document.querySelector('.cf-turnstile, #challenge-running, #challenge-stage'))
    );
  }

  function extractAndReport() {
    if (isCloudflarePage()) {
      sendResult({ ok: false, mode: 'cf', status: 403, cfBlocked: true, url: location.href });
      return;
    }

    const pathname = String(location.pathname || '').toLowerCase();
    const params = new URLSearchParams(location.search);
    const page = params.get('page');
    const sub = params.get('s');

    if (pathname.includes('/public/addfav.php')) {
      const rawText = document.body ? String(document.body.innerText || '').trim() : '';
      sendResult({
        ok: true,
        mode: 'addfav',
        status: 200,
        cfBlocked: false,
        url: location.href,
        text: rawText.slice(0, 160)
      });
      return;
    }

    if (page === 'favorites' && sub === 'view') {
      const thumbs = document.querySelectorAll('#content div.image-list span.thumb, #content .image-list .thumb');
      const seen = new Set();
      const items = [];
      for (const el of thumbs) {
        const a = el.querySelector('a');
        const img = el.querySelector('img');
        if (!a || !img) continue;
        let id = 0;
        const aid = String(a.id || '');
        if (aid.startsWith('p') && /^\d+$/.test(aid.slice(1))) {
          id = Number(aid.slice(1));
        } else {
          const href = String(a.getAttribute('href') || '');
          const m = /[?&]id=(\d+)/.exec(href);
          if (m) id = Number(m[1]);
        }
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const src = String(img.getAttribute('src') || img.getAttribute('data-original') || '').trim();
        if (!src) continue;
        const title = String(img.getAttribute('title') || '').trim().split(/\s+/).slice(0, 14).join(' ');
        items.push({ id, preview: src, title });
      }
      const hasNext = Boolean(document.querySelector('#paginator a[alt="next"], #paginator a[name="next"]'));
      const bodyText = document.body ? String(document.body.innerText || '').slice(0, 300) : '';
      sendResult({
        ok: true,
        mode: 'favorites',
        status: 200,
        cfBlocked: false,
        url: location.href,
        hasMore: hasNext || items.length >= 50,
        items,
        text: bodyText
      });
      return;
    }

    if (page === 'account' && sub === 'options') {
      const form = document.querySelector('#user-edit form');
      const tagsEl = document.querySelector('#tags, textarea[name="tags"]');
      const hasCsrf = Boolean(form && form.querySelector('input[name="csrf"]'));
      const readCookie = (name) => {
        const needle = name + '=';
        for (const part of String(document.cookie || '').split(';')) {
          const p = part.trim();
          if (p.startsWith(needle)) {
            try { return decodeURIComponent(p.slice(needle.length)); } catch (_) { return p.slice(needle.length); }
          }
        }
        return '';
      };
      const checkedCdn = document.querySelector('input[type="radio"][name="domain"]:checked');
      let cdnLabel = readCookie('domain_override_location');
      if (!cdnLabel && checkedCdn && checkedCdn.id && checkedCdn.id.startsWith('dom')) {
        cdnLabel = checkedCdn.id.slice(3);
      }

      window.__bpSaveAccountOptions = async function (req) {
        try {
          const setCdnCookie = (name, val) => {
            if (val) {
              document.cookie = name + '=' + val + '; path=/; max-age=630720000; SameSite=Lax';
            } else {
              document.cookie = name + '=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
              document.cookie = name + '=; domain=.rule34.xxx; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
            }
          };
          let effectiveCdnLabel = cdnLabel;
          if (req && req.cdnCookies) {
            setCdnCookie('vid_domain_override', req.cdnCookies.vid || '');
            setCdnCookie('img_domain_override', req.cdnCookies.img || '');
            setCdnCookie('thumb_domain_override', req.cdnCookies.thumb || '');
            setCdnCookie('domain_override_location', req.cdnCookies.loc || '');
            effectiveCdnLabel = req.cdnCookies.loc || 'Default';
            cdnLabel = effectiveCdnLabel;
          }
          let savedServer = false;
          if (req && typeof req.blacklistText === 'string') {
            const f = document.querySelector('#user-edit form');
            const ta = document.querySelector('#tags, textarea[name="tags"]');
            if (!f || !ta) {
              sent = false;
              sendResult({ ok: false, mode: 'options_save', status: 401, cfBlocked: false, url: location.href, text: 'not logged in' });
              return;
            }
            ta.value = req.blacklistText;
            const genKey = f.querySelector('input[name="generate_api_key"]');
            if (genKey) genKey.checked = false;
            const fd = new FormData(f);
            fd.set('tags', req.blacklistText);
            fd.delete('generate_api_key');
            fd.set('submit', 'Save');
            const body = new URLSearchParams();
            for (const [k, v] of fd.entries()) {
              body.append(k, String(v));
            }
            const actionUrl = new URL(f.getAttribute('action') || 'index.php?page=account&s=options', location.origin).href;
            const resp = await fetch(actionUrl, {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: body.toString(),
            });
            const respText = await resp.text();
            const lowerResp = respText.toLowerCase();
            if (resp.status === 403 || lowerResp.includes('just a moment') || lowerResp.includes('cf-turnstile')) {
              sent = false;
              sendResult({ ok: false, mode: 'cf', status: 403, cfBlocked: true, url: resp.url || location.href, text: 'cf' });
              return;
            }
            if (!resp.ok || lowerResp.includes('you must be logged in') || (resp.url && resp.url.includes('s=login'))) {
              sent = false;
              sendResult({ ok: false, mode: 'login', status: resp.status, cfBlocked: false, url: resp.url || location.href, text: 'not logged in' });
              return;
            }
            if (lowerResp.includes('invalid csrf') || lowerResp.includes('csrf token') || lowerResp.includes('invalid token')) {
              sent = false;
              sendResult({ ok: false, mode: 'options_save', status: 400, cfBlocked: false, url: resp.url || location.href, text: 'invalid csrf token' });
              return;
            }
            savedServer = true;
          }
          const finalCdn = (req && req.cdnCookies)
            ? (readCookie('domain_override_location') || effectiveCdnLabel || 'Default')
            : (readCookie('domain_override_location') || cdnLabel || 'Default');
          sent = false;
          sendResult({
            ok: true,
            mode: 'options_save',
            status: 200,
            cfBlocked: false,
            url: location.href,
            blacklistText: tagsEl ? String(tagsEl.value || '') : '',
            cdnLocation: finalCdn,
            text: savedServer ? 'saved' : 'cdn_saved',
          });
        } catch (err) {
          sent = false;
          sendResult({
            ok: false,
            mode: 'options_save',
            status: 500,
            cfBlocked: false,
            url: location.href,
            text: String(err && err.message ? err.message : err),
          });
        }
      };

      sendResult({
        ok: Boolean(form && tagsEl),
        mode: hasCsrf ? 'options' : 'options_anon',
        status: 200,
        cfBlocked: false,
        url: location.href,
        blacklistText: tagsEl ? String(tagsEl.value || '') : '',
        cdnLocation: cdnLabel || 'Default',
        text: hasCsrf ? 'authenticated' : 'anonymous',
      });
      return;
    }

    if (page === 'account' && sub === 'login') {
      sendResult({
        ok: false,
        mode: 'login',
        status: 200,
        cfBlocked: false,
        url: location.href,
        text: 'not logged in'
      });
      return;
    }

    const fallbackText = document.body ? String(document.body.innerText || '').slice(0, 300) : '';
    sendResult({
      ok: true,
      mode: 'other',
      status: 200,
      cfBlocked: false,
      url: location.href,
      text: fallbackText
    });
  }

  function boot() {
    if (isCloudflarePage()) {
      // Give Cloudflare automatic JS challenge 4s to solve & reload before failing
      window.setTimeout(extractAndReport, 4000);
      return;
    }
    extractAndReport();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_rule34_media_urls_and_preserves_query_suffix() {
        let with_query =
            "https://wimg.rule34.xxx/thumbnails/1234/thumbnail_abc123.jpg?98765432";
        let parsed = validate_media_url(with_query).unwrap();
        assert_eq!(parsed.as_str(), with_query);
        assert_eq!(parsed.query(), Some("98765432"));

        let mp4 = "https://api-cdn-mp4.rule34.xxx/images/55/deadbeef.mp4?42";
        assert_eq!(validate_media_url(mp4).unwrap().as_str(), mp4);

        for bad in [
            "http://wimg.rule34.xxx/a.jpg",
            "https://evil.example.com/a.jpg",
            "https://wimg.rule34.xxx.evil.com/a.jpg",
            "https://localhost/a.jpg",
            "https://127.0.0.1/a.jpg",
            "https://user:pass@wimg.rule34.xxx/a.jpg",
            "file:///C:/Windows/win.ini",
        ] {
            assert!(validate_media_url(bad).is_err(), "expected reject for {bad}");
        }
    }

    #[test]
    fn enforces_strict_login_navigation_allowlist() {
        for ok in [
            "https://rule34.xxx/index.php?page=account&s=login",
            "https://rule34.xxx/index.php?page=account&s=options",
            "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b",
        ] {
            let u = Url::parse(ok).unwrap();
            assert!(is_login_navigation_allowed(&u, SiteId::Rule34), "should allow {ok}");
        }

        for blocked in [
            "http://rule34.xxx/",
            "https://magsrv.com/click",
            "https://a.tsyndicate.com/banner",
            "https://bkcdn.net/ad.js",
            "https://moneygrubbingwhore.com/pop",
            "https://google.com/",
            "https://127.0.0.1:1420/",
        ] {
            let u = Url::parse(blocked).unwrap();
            assert!(!is_login_navigation_allowed(&u, SiteId::Rule34), "should block {blocked}");
        }
    }

    #[test]
    fn validates_external_urls_strictly() {
        assert!(validate_external_url("https://rule34.xxx/index.php?page=post&s=view&id=1").is_ok());
        for bad in [
            "http://rule34.xxx/",
            "javascript:alert(1)",
            "https://localhost:1420/",
            "https://127.0.0.1/",
            "https://user:pass@rule34.xxx/",
            "https://svc.local/",
        ] {
            assert!(validate_external_url(bad).is_err(), "expected reject for {bad}");
        }
    }

    #[test]
    fn rewrites_rule34_cdn_urls_preserving_query_and_enforcing_allowlist() {
        let vid = "https://aws-mp4.rule34.xxx/images/10/video.mp4?98765";
        let img = "https://wimg.rule34.xxx/samples/10/sample_abc.jpg?98765";
        let thumb = "https://wimg.rule34.xxx/thumbnails/10/thumbnail_abc.jpg?98765";

        // Default leaves URLs untouched
        assert_eq!(
            rewrite_rule34_cdn_url(vid, PreferredCdnLocation::Default).unwrap().as_str(),
            vid
        );

        // Central USA
        assert_eq!(
            rewrite_rule34_cdn_url(vid, PreferredCdnLocation::CentralUsa).unwrap().as_str(),
            "https://uswebm.rule34.xxx/images/10/video.mp4?98765"
        );
        assert_eq!(
            rewrite_rule34_cdn_url(thumb, PreferredCdnLocation::CentralUsa).unwrap().as_str(),
            "https://us.rule34.xxx/thumbnails/10/thumbnail_abc.jpg?98765"
        );
        assert_eq!(
            rewrite_rule34_cdn_url(img, PreferredCdnLocation::CentralUsa).unwrap().as_str(),
            "https://wimg.rule34.xxx/samples/10/sample_abc.jpg?98765"
        );

        // East USA / West USA / EU / API-CDN
        assert_eq!(
            rewrite_rule34_cdn_url(vid, PreferredCdnLocation::EastUsa).unwrap().as_str(),
            "https://nymp4.rule34.xxx/images/10/video.mp4?98765"
        );
        assert_eq!(
            rewrite_rule34_cdn_url(vid, PreferredCdnLocation::WestUsa).unwrap().as_str(),
            "https://ahrimp4.rule34.xxx/images/10/video.mp4?98765"
        );
        assert_eq!(
            rewrite_rule34_cdn_url(vid, PreferredCdnLocation::Eu).unwrap().as_str(),
            "https://ws-cdn-video.rule34.xxx/images/10/video.mp4?98765"
        );
        assert_eq!(
            rewrite_rule34_cdn_url(vid, PreferredCdnLocation::ApiCdn).unwrap().as_str(),
            "https://api-cdn-mp4.rule34.xxx/images/10/video.mp4?98765"
        );
        assert_eq!(
            rewrite_rule34_cdn_url(img, PreferredCdnLocation::ApiCdn).unwrap().as_str(),
            "https://api-cdn.rule34.xxx/samples/10/sample_abc.jpg?98765"
        );
        assert_eq!(
            rewrite_rule34_cdn_url(thumb, PreferredCdnLocation::ApiCdn).unwrap().as_str(),
            "https://api-cdn.rule34.xxx/thumbnails/10/thumbnail_abc.jpg?98765"
        );

        // Non-Rule34 allowlisted CDN is never rewritten
        let gel = "https://img3.gelbooru.com/images/1/a.jpg?1";
        assert_eq!(
            rewrite_rule34_cdn_url(gel, PreferredCdnLocation::Eu).unwrap().as_str(),
            gel
        );
        // Non-allowlisted host is still rejected
        assert!(rewrite_rule34_cdn_url("https://evil.example.com/a.mp4?1", PreferredCdnLocation::Eu).is_err());
    }

    #[test]
    fn merges_rule34_cdn_cookies_preserving_session() {
        let base = "user_id=42; pass_hash=secret; domain_override_location=EU; vid_domain_override=https://ws-cdn-video.rule34.xxx/";
        let east = merge_rule34_cdn_cookies(Some(base), PreferredCdnLocation::EastUsa);
        assert!(east.contains("user_id=42"));
        assert!(east.contains("pass_hash=secret"));
        assert!(east.contains("domain_override_location=East USA"));
        assert!(east.contains("vid_domain_override=https://nymp4.rule34.xxx/"));
        assert!(!east.contains("ws-cdn-video"));

        let cleared = merge_rule34_cdn_cookies(Some(&east), PreferredCdnLocation::Default);
        assert_eq!(cleared, "user_id=42; pass_hash=secret");
    }
}
