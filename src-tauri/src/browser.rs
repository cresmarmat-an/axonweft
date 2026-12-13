use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use regex::Regex;
use reqwest::Client;
use serde::Serialize;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Url, WebviewUrl};
use crate::error::{AxonError, AxonResult};
use crate::security::app_config_dir;
use crate::types::{BrowserFetchResult, BrowserLink};

const MAX_BODY_BYTES: usize = 1024 * 1024;
const BROWSER_TAB_PREFIX: &str = "browser-tab-";
const DESKTOP_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

static BROWSER_SYNC_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTabUpdateEvent {
    pub tab_id: String,
    pub url: Option<String>,
    pub title: Option<String>,
    pub loading: Option<bool>,
}

/*
    Normalize raw omnibox text into a navigable http/https URL, automatically
    routing search queries (spaces or non-domain terms) to Google Search.
*/
pub fn normalize_browser_input(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "https://www.google.com".to_string();
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return trimmed.to_string();
    }
    if trimmed.starts_with("localhost")
        || trimmed.starts_with("127.0.0.1")
        || trimmed.starts_with("[::1]")
    {
        return format!("http://{trimmed}");
    }
    let has_whitespace = trimmed.chars().any(|c| c.is_whitespace());
    let looks_like_host = !has_whitespace && trimmed.contains('.');
    if looks_like_host {
        return format!("https://{trimmed}");
    }
    let encoded: String = trimmed
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            b' ' => "+".to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect();
    format!("https://www.google.com/search?q={encoded}")
}

fn tab_label(tab_id: &str) -> String {
    let safe: String = tab_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    format!("{BROWSER_TAB_PREFIX}{safe}")
}

fn validate_browser_url(raw: &str) -> AxonResult<Url> {
    let normalized = normalize_browser_input(raw);
    let parsed = Url::parse(&normalized)
        .map_err(|e| AxonError::InvalidInput(format!("Invalid URL '{normalized}': {e}")))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(AxonError::InvalidInput(
            "Only http:// and https:// URLs are allowed.".to_string(),
        ));
    }
    let req_parsed = reqwest::Url::parse(parsed.as_str())
        .map_err(|e| AxonError::InvalidInput(format!("Invalid URL '{normalized}': {e}")))?;
    if is_blocked_metadata_host(&req_parsed) {
        return Err(AxonError::InvalidInput(
            "Blocked link-local / cloud metadata host.".to_string(),
        ));
    }
    Ok(parsed)
}

/*
    Create, position, show, or hide a real native WebView2 child browser tab
    inside the main Axonweft window so full internet browsing works without
    iframe X-Frame-Options or CSP frame-ancestors restrictions.
*/
pub fn sync_browser_webview(
    app: &AppHandle,
    tab_id: &str,
    raw_url: &str,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
    zoom_factor: f64,
) -> AxonResult<()> {
    let _guard = BROWSER_SYNC_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let label = tab_label(tab_id);
    let clamped_zoom = zoom_factor.clamp(0.25, 3.0);
    let Some(main_window) = app.get_window("main") else {
        return Err(AxonError::ProcessFailed("Main window not found.".to_string()));
    };

    for wv in main_window.webviews() {
        let wv_label = wv.label();
        if wv_label.starts_with(BROWSER_TAB_PREFIX) && wv_label != label {
            let _ = wv.hide();
        }
    }

    if !visible || width < 24.0 || height < 24.0 {
        if let Some(existing) = app.get_webview(&label) {
            let _ = existing.hide();
        }
        return Ok(());
    }

    let bounds = Rect {
        position: LogicalPosition::new(x.max(0.0), y.max(0.0)).into(),
        size: LogicalSize::new(width.max(24.0), height.max(24.0)).into(),
    };

    if let Some(existing) = app.get_webview(&label) {
        let _ = existing.set_bounds(bounds);
        let _ = existing.set_zoom(clamped_zoom);
        let _ = existing.show();
        return Ok(());
    }

    let parsed = validate_browser_url(raw_url)?;
    let app_title = app.clone();
    let tid_title = tab_id.to_string();
    let app_load = app.clone();
    let tid_load = tab_id.to_string();
    let app_new = app.clone();

    let mut builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed))
        .user_agent(DESKTOP_USER_AGENT)
        .on_document_title_changed(move |_wv, title| {
            let _ = app_title.emit(
                "browser://tab-update",
                BrowserTabUpdateEvent {
                    tab_id: tid_title.clone(),
                    url: None,
                    title: Some(title),
                    loading: None,
                },
            );
        })
        .on_page_load(move |_wv, payload| {
            let loading = matches!(payload.event(), PageLoadEvent::Started);
            let _ = app_load.emit(
                "browser://tab-update",
                BrowserTabUpdateEvent {
                    tab_id: tid_load.clone(),
                    url: Some(payload.url().to_string()),
                    title: None,
                    loading: Some(loading),
                },
            );
        })
        .on_new_window(move |url, _features| {
            let url_str = url.to_string();
            if url_str.starts_with("http://") || url_str.starts_with("https://") {
                let _ = app_new.emit(
                    "browser://new-tab",
                    serde_json::json!({ "url": url_str }),
                );
            }
            NewWindowResponse::Deny
        });

    if let Ok(cfg_dir) = app_config_dir() {
        builder = builder.data_directory(cfg_dir.join("browser-profile"));
    }

    let wv = main_window
        .add_child(
            builder,
            LogicalPosition::new(x.max(0.0), y.max(0.0)),
            LogicalSize::new(width.max(24.0), height.max(24.0)),
        )
        .map_err(|e| AxonError::ProcessFailed(format!("Failed to create browser view: {e}")))?;
    let _ = wv.set_zoom(clamped_zoom);

    Ok(())
}

pub fn set_browser_webview_zoom(app: &AppHandle, tab_id: &str, zoom_factor: f64) -> AxonResult<()> {
    let label = tab_label(tab_id);
    if let Some(existing) = app.get_webview(&label) {
        let _ = existing.set_zoom(zoom_factor.clamp(0.25, 3.0));
    }
    Ok(())
}

pub fn navigate_browser_webview(app: &AppHandle, tab_id: &str, raw_url: &str) -> AxonResult<String> {
    let parsed = validate_browser_url(raw_url)?;
    let resolved = parsed.to_string();
    let label = tab_label(tab_id);
    if let Some(existing) = app.get_webview(&label) {
        existing
            .navigate(parsed)
            .map_err(|e| AxonError::ProcessFailed(format!("Navigation failed: {e}")))?;
    }
    Ok(resolved)
}

pub fn action_browser_webview(app: &AppHandle, tab_id: &str, action: &str) -> AxonResult<()> {
    let label = tab_label(tab_id);
    let Some(existing) = app.get_webview(&label) else {
        return Ok(());
    };
    match action {
        "back" => {
            let _ = existing.eval("window.history.back()");
        }
        "forward" => {
            let _ = existing.eval("window.history.forward()");
        }
        "reload" => {
            let _ = existing.reload();
        }
        _ => {}
    }
    Ok(())
}

pub fn close_browser_webview(app: &AppHandle, tab_id: &str) {
    let label = tab_label(tab_id);
    if let Some(existing) = app.get_webview(&label) {
        let _ = existing.close();
    }
}

pub fn hide_all_browser_webviews(app: &AppHandle) {
    if let Some(main_window) = app.get_window("main") {
        for wv in main_window.webviews() {
            if wv.label().starts_with(BROWSER_TAB_PREFIX) {
                let _ = wv.hide();
            }
        }
    }
}

pub fn close_all_browser_webviews(app: &AppHandle) {
    if let Some(main_window) = app.get_window("main") {
        for wv in main_window.webviews() {
            if wv.label().starts_with(BROWSER_TAB_PREFIX) {
                let _ = wv.close();
            }
        }
    }
}

/*
    Fetch an HTTP/HTTPS URL cleanly for the Built-in Browser Inspector fallback
    and for agent browser inspection tools. Detects X-Frame-Options / CSP
    frame-ancestors restrictions and extracts readable text + links.
*/
pub async fn fetch_url_preview(raw_url: &str) -> AxonResult<BrowserFetchResult> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err(AxonError::InvalidInput("URL cannot be empty.".to_string()));
    }
    let normalized = normalize_browser_input(trimmed);

    let parsed = reqwest::Url::parse(&normalized)
        .map_err(|e| AxonError::InvalidInput(format!("Invalid URL '{normalized}': {e}")))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(AxonError::InvalidInput(
            "Only http:// and https:// URLs are allowed.".to_string(),
        ));
    }
    if is_blocked_metadata_host(&parsed) {
        return Err(AxonError::InvalidInput(
            "Blocked link-local / cloud metadata host.".to_string(),
        ));
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent(concat!("Axonweft/", env!("CARGO_PKG_VERSION"), " (Desktop Harness Browser)"))
        .build()
        .map_err(|e| AxonError::ProcessFailed(format!("HTTP client error: {e}")))?;

    let resp = client
        .get(&normalized)
        .send()
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Failed to load {normalized}: {e}")))?;

    let status = resp.status().as_u16();
    let final_url = resp.url().to_string();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("text/plain")
        .to_string();

    let xfo = resp
        .headers()
        .get("x-frame-options")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let csp = resp
        .headers()
        .get("content-security-policy")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let frame_blocked = xfo.contains("deny")
        || xfo.contains("sameorigin")
        || (csp.contains("frame-ancestors") && !csp.contains("frame-ancestors *"));

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| AxonError::ProcessFailed(format!("Failed to read response body: {e}")))?;
    let slice = if bytes.len() > MAX_BODY_BYTES {
        &bytes[..MAX_BODY_BYTES]
    } else {
        bytes.as_ref()
    };
    let body = String::from_utf8_lossy(slice).into_owned();

    let (title, text_excerpt, links) = if content_type.contains("html") {
        extract_html_summary(&body, &final_url)
    } else {
        (
            final_url.clone(),
            body.chars().take(12_000).collect(),
            Vec::new(),
        )
    };

    Ok(BrowserFetchResult {
        url: normalized,
        final_url,
        status,
        content_type,
        title,
        text_excerpt,
        links,
        frame_blocked,
    })
}

pub fn extract_html_summary(html: &str, base_url: &str) -> (String, String, Vec<BrowserLink>) {
    let title_re = Regex::new(r"(?is)<title[^>]*>(.*?)</title>").ok();
    let title = title_re
        .and_then(|re| re.captures(html))
        .and_then(|c| c.get(1))
        .map(|m| decode_basic_entities(m.as_str()).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| base_url.to_string());

    let mut links = Vec::new();
    if let Ok(link_re) = Regex::new(r#"(?is)<a[^>]+href=["']([^"'#]+)["'][^>]*>(.*?)</a>"#) {
        let tag_re = Regex::new(r"(?is)<[^>]+>").ok();
        let mut seen = std::collections::HashSet::new();
        for cap in link_re.captures_iter(html).take(60) {
            let href_raw = cap.get(1).map(|m| m.as_str().trim()).unwrap_or("");
            if href_raw.starts_with("javascript:") || href_raw.starts_with("mailto:") {
                continue;
            }
            let resolved = resolve_href(base_url, href_raw);
            if !seen.insert(resolved.clone()) {
                continue;
            }
            let raw_label = cap.get(2).map(|m| m.as_str()).unwrap_or("");
            let stripped = tag_re
                .as_ref()
                .map(|r| r.replace_all(raw_label, " ").into_owned())
                .unwrap_or_else(|| raw_label.to_string());
            let label = decode_basic_entities(&stripped)
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ");
            if !label.is_empty() {
                links.push(BrowserLink {
                    label: label.chars().take(90).collect(),
                    href: resolved,
                });
            }
            if links.len() >= 30 {
                break;
            }
        }
    }

    let mut cleaned = html.to_string();
    for pattern in [
        r"(?is)<script[^>]*>.*?</script>",
        r"(?is)<style[^>]*>.*?</style>",
        r"(?is)<noscript[^>]*>.*?</noscript>",
        r"(?is)<svg[^>]*>.*?</svg>",
    ] {
        if let Ok(re) = Regex::new(pattern) {
            cleaned = re.replace_all(&cleaned, " ").into_owned();
        }
    }
    if let Ok(block_re) = Regex::new(r"(?is)</?(p|div|li|h[1-6]|tr|br|section|article|header|footer)[^>]*>") {
        cleaned = block_re.replace_all(&cleaned, "\n").into_owned();
    }
    if let Ok(tag_re) = Regex::new(r"(?is)<[^>]+>") {
        cleaned = tag_re.replace_all(&cleaned, " ").into_owned();
    }

    let decoded = decode_basic_entities(&cleaned);
    let mut lines = Vec::new();
    for line in decoded.lines() {
        let collapsed = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if !collapsed.is_empty() {
            lines.push(collapsed);
        }
    }
    let excerpt: String = lines.join("\n").chars().take(12_000).collect();

    (title, excerpt, links)
}

fn resolve_href(base_url: &str, href: &str) -> String {
    if href.starts_with("http://") || href.starts_with("https://") {
        return href.to_string();
    }
    if href.starts_with("//") {
        return format!("https:{href}");
    }
    if let Ok(base) = reqwest::Url::parse(base_url) {
        if let Ok(joined) = base.join(href) {
            return joined.to_string();
        }
    }
    href.to_string()
}

fn is_blocked_metadata_host(url: &reqwest::Url) -> bool {
    let Some(host) = url.host_str() else {
        return true;
    };
    let lower = host.trim_matches(['[', ']']).to_ascii_lowercase();
    lower.starts_with("169.254.")
        || lower == "metadata.google.internal"
        || lower.starts_with("fe80:")
        || lower.starts_with("fd00:")
}

fn decode_basic_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_title_text_and_links_from_html() {
        let html = r#"<html><head><title>Axonweft Demo</title><style>body{color:red}</style></head>
        <body><h1>Welcome</h1><p>Build &amp; verify flows.</p><a href="/docs">Read Docs</a></body></html>"#;
        let (title, text, links) = extract_html_summary(html, "http://localhost:5173/app");
        assert_eq!(title, "Axonweft Demo");
        assert!(text.contains("Welcome"));
        assert!(text.contains("Build & verify flows."));
        assert!(!text.contains("color:red"));
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].href, "http://localhost:5173/docs");
    }

    #[test]
    fn blocks_cloud_metadata_ssrf_hosts_while_allowing_localhost() {
        let meta = reqwest::Url::parse("http://169.254.169.254/latest/meta-data").unwrap();
        let local = reqwest::Url::parse("http://localhost:5173/").unwrap();
        assert!(is_blocked_metadata_host(&meta));
        assert!(!is_blocked_metadata_host(&local));
    }

    #[test]
    fn normalizes_urls_and_search_queries() {
        assert_eq!(normalize_browser_input("localhost:5173"), "http://localhost:5173");
        assert_eq!(normalize_browser_input("github.com/tauri-apps"), "https://github.com/tauri-apps");
        assert_eq!(
            normalize_browser_input("rust tokio select"),
            "https://www.google.com/search?q=rust+tokio+select"
        );
    }
}
