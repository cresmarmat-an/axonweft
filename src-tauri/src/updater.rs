use std::cmp::Ordering;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use crate::diagnostics::DiagnosticsLogger;
use crate::error::{AxonError, AxonResult};
use crate::types::{StagedUpdateInfo, UpdateCheckResult, UpdateProgressEvent};

const REPO_SLUG: &str = "cresmarmat-an/axonweft";
const RELEASES_PAGE_URL: &str = "https://github.com/cresmarmat-an/axonweft/releases";
const MIN_INSTALLER_BYTES: u64 = 1_048_576;

static DOWNLOAD_GUARD: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

#[derive(Debug, Clone, PartialEq, Eq)]
enum PreSegment {
    Num(u64),
    Alpha(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedSemver {
    major: u64,
    minor: u64,
    patch: u64,
    pre: Vec<PreSegment>,
}

impl Ord for PreSegment {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (Self::Num(a), Self::Num(b)) => a.cmp(b),
            (Self::Num(_), Self::Alpha(_)) => Ordering::Less,
            (Self::Alpha(_), Self::Num(_)) => Ordering::Greater,
            (Self::Alpha(a), Self::Alpha(b)) => a.cmp(b),
        }
    }
}

impl PartialOrd for PreSegment {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for ParsedSemver {
    fn cmp(&self, other: &Self) -> Ordering {
        let core = (self.major, self.minor, self.patch).cmp(&(
            other.major,
            other.minor,
            other.patch,
        ));
        if core != Ordering::Equal {
            return core;
        }
        match (self.pre.is_empty(), other.pre.is_empty()) {
            (true, true) => Ordering::Equal,
            (true, false) => Ordering::Greater,
            (false, true) => Ordering::Less,
            (false, false) => self.pre.cmp(&other.pre),
        }
    }
}

impl PartialOrd for ParsedSemver {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn parse_semver(raw: &str) -> Option<ParsedSemver> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    if trimmed.is_empty() {
        return None;
    }
    let without_build = trimmed.split('+').next().unwrap_or(trimmed);
    let (core, pre_str) = match without_build.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (without_build, None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    let pre = pre_str
        .map(|s| {
            s.split('.')
                .filter(|seg| !seg.is_empty())
                .map(|seg| match seg.parse::<u64>() {
                    Ok(n) => PreSegment::Num(n),
                    Err(_) => PreSegment::Alpha(seg.to_ascii_lowercase()),
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    Some(ParsedSemver {
        major,
        minor,
        patch,
        pre,
    })
}

/*
    Compare two semantic versions and return true only when candidate is
    strictly newer than current, preventing accidental downgrades on dev builds.
*/
pub fn is_newer_version(candidate: &str, current: &str) -> bool {
    match (parse_semver(candidate), parse_semver(current)) {
        (Some(c), Some(cur)) => c > cur,
        _ => false,
    }
}

pub fn is_allowed_github_release_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    if !lower.starts_with("https://") {
        return false;
    }
    lower.starts_with(&format!("https://github.com/{REPO_SLUG}/"))
        || lower.starts_with(&format!("https://api.github.com/repos/{REPO_SLUG}/"))
        || lower.starts_with("https://objects.githubusercontent.com/")
        || lower.starts_with("https://release-assets.githubusercontent.com/")
}

fn build_github_client(timeout_secs: u64) -> AxonResult<reqwest::Client> {
    let current = env!("CARGO_PKG_VERSION");
    let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("Too many redirects while downloading update");
        }
        let target = attempt.url().as_str();
        if !is_allowed_github_release_url(target) {
            return attempt.error("Blocked redirect to untrusted update host");
        }
        attempt.follow()
    });

    reqwest::Client::builder()
        .user_agent(format!("axonweft/{current}"))
        .timeout(Duration::from_secs(timeout_secs))
        .redirect(redirect_policy)
        .build()
        .map_err(|err| AxonError::Http(err.to_string()))
}

fn is_valid_sha256_hex(raw: &str) -> bool {
    raw.len() == 64 && raw.bytes().all(|b| b.is_ascii_hexdigit())
}

fn extract_asset_digest_sha256(asset: &serde_json::Value) -> Option<String> {
    let raw = asset.get("digest").and_then(|v| v.as_str())?.trim();
    let hex_part = raw
        .strip_prefix("sha256:")
        .or_else(|| raw.strip_prefix("SHA256:"))
        .unwrap_or(raw)
        .trim();
    if is_valid_sha256_hex(hex_part) {
        Some(hex_part.to_ascii_lowercase())
    } else {
        None
    }
}

/*
    Parse a GitHub Release JSON payload (object for /releases/latest or array
    for /releases) into a structured UpdateCheckResult with NSIS setup metadata.
*/
pub fn parse_github_release_payload(
    body: &serde_json::Value,
    current_version: &str,
    channel: &str,
) -> UpdateCheckResult {
    let release_obj = if let Some(arr) = body.as_array() {
        arr.iter()
            .find(|item| !item.get("draft").and_then(|v| v.as_bool()).unwrap_or(false))
            .cloned()
    } else if !body.get("draft").and_then(|v| v.as_bool()).unwrap_or(false) {
        Some(body.clone())
    } else {
        None
    };

    let Some(release) = release_obj else {
        return UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version: None,
            update_available: false,
            release_url: Some(RELEASES_PAGE_URL.to_string()),
            installer_url: None,
            installer_name: None,
            installer_size: None,
            expected_sha256: None,
            sums_url: None,
            release_notes: None,
            published_at: None,
            message: "No published GitHub release available yet.".to_string(),
        };
    };

    let tag = release
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let html_url = release
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(String::from);
    let release_notes = release
        .get("body")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let published_at = release
        .get("published_at")
        .and_then(|v| v.as_str())
        .map(String::from);

    let mut installer_url: Option<String> = None;
    let mut installer_name: Option<String> = None;
    let mut installer_size: Option<u64> = None;
    let mut expected_sha256: Option<String> = None;
    let mut sums_url: Option<String> = None;

    if let Some(assets) = release.get("assets").and_then(|v| v.as_array()) {
        for asset in assets {
            let name = asset
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let dl_url = asset
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if name.is_empty() || dl_url.is_empty() {
                continue;
            }
            let lower = name.to_ascii_lowercase();
            if installer_url.is_none() && lower.ends_with("_x64-setup.exe") {
                installer_url = Some(dl_url.to_string());
                installer_name = Some(name.to_string());
                installer_size = asset.get("size").and_then(|v| v.as_u64());
                expected_sha256 = extract_asset_digest_sha256(asset);
            } else if sums_url.is_none() && name.eq_ignore_ascii_case("SHA256SUMS.txt") {
                sums_url = Some(dl_url.to_string());
            }
        }
    }

    let newer = !tag.is_empty() && is_newer_version(&tag, current_version);
    let update_available = newer && installer_url.is_some();

    let message = if update_available {
        format!("Version {tag} is available on the {channel} channel.")
    } else if newer {
        format!(
            "Version {tag} was found on GitHub, but its Windows x64 setup installer is not uploaded yet."
        )
    } else {
        format!("Axonweft v{current_version} is up to date ({channel}).")
    };

    UpdateCheckResult {
        current_version: current_version.to_string(),
        latest_version: if tag.is_empty() { None } else { Some(tag) },
        update_available,
        release_url: html_url,
        installer_url,
        installer_name,
        installer_size,
        expected_sha256,
        sums_url,
        release_notes,
        published_at,
        message,
    }
}

pub fn parse_sha256sums_for_asset(sums_text: &str, asset_name: &str) -> Option<String> {
    let cleaned = sums_text.trim_start_matches('\u{feff}');
    for line in cleaned.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        let hash = parts.next()?.trim();
        let rest = parts.next()?.trim().trim_start_matches('*');
        if !is_valid_sha256_hex(hash) {
            continue;
        }
        let file_base = Path::new(rest)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(rest);
        if file_base.eq_ignore_ascii_case(asset_name) {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

pub fn updates_cache_dir() -> AxonResult<PathBuf> {
    let dir = std::env::temp_dir().join("axonweft-updates");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn is_safe_setup_filename(name: &str) -> bool {
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
        || name.contains(':')
    {
        return false;
    }
    name.to_ascii_lowercase().ends_with("_x64-setup.exe")
}

fn version_from_setup_filename(name: &str) -> Option<&str> {
    let lower = name.to_ascii_lowercase();
    if !lower.starts_with("axonweft_") || !lower.ends_with("_x64-setup.exe") {
        return None;
    }
    let start = "axonweft_".len();
    let end = name.len().checked_sub("_x64-setup.exe".len())?;
    (end > start).then(|| &name[start..end])
}

fn prune_installed_or_older_cache(current_version: &str) {
    let Ok(dir) = updates_cache_dir() else {
        return;
    };
    let Ok(entries) = fs::read_dir(&dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.ends_with(".part") {
            let _ = fs::remove_file(&path);
            continue;
        }
        if let Some(ver) = version_from_setup_filename(name) {
            if !is_newer_version(ver, current_version) {
                let _ = fs::remove_file(&path);
            }
        }
    }
}

fn prune_other_cached_installers(dir: &Path, keep_name: &str) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.eq_ignore_ascii_case(keep_name) {
            let _ = fs::remove_file(&path);
        }
    }
}

fn compute_file_sha256_and_verify_mz(path: &Path, min_bytes: u64) -> AxonResult<String> {
    let meta = fs::metadata(path)?;
    if meta.len() < min_bytes {
        return Err(AxonError::InvalidInput(format!(
            "Downloaded installer is unexpectedly small ({} bytes).",
            meta.len()
        )));
    }
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    let mut checked_header = false;
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        if !checked_header {
            if n < 2 || &buf[..2] != b"MZ" {
                return Err(AxonError::InvalidInput(
                    "Downloaded update file is not a valid Windows executable.".to_string(),
                ));
            }
            checked_header = true;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

pub fn validate_staged_installer_path(
    cache_dir: &Path,
    candidate: &Path,
    min_bytes: u64,
) -> AxonResult<PathBuf> {
    let canonical_cache = dunce::canonicalize(cache_dir)?;
    if !candidate.exists() {
        return Err(AxonError::NotFound(candidate.display().to_string()));
    }
    let resolved = dunce::canonicalize(candidate)?;
    if !resolved.is_file() || resolved.parent() != Some(canonical_cache.as_path()) {
        return Err(AxonError::PathEscape(candidate.display().to_string()));
    }
    let file_name = resolved
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    if !is_safe_setup_filename(file_name) {
        return Err(AxonError::InvalidInput(
            "Staged update must be a valid Windows x64 setup executable.".to_string(),
        ));
    }
    let _ = compute_file_sha256_and_verify_mz(&resolved, min_bytes)?;
    Ok(resolved)
}

fn emit_progress(
    app: Option<&AppHandle>,
    stage: &str,
    version: &str,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    percent: Option<f64>,
    message: String,
) {
    if let Some(handle) = app {
        let _ = handle.emit(
            "updater://progress",
            &UpdateProgressEvent {
                stage: stage.to_string(),
                version: version.to_string(),
                downloaded_bytes,
                total_bytes,
                percent,
                message,
            },
        );
    }
}

pub async fn check_github_updates(channel: &str) -> AxonResult<UpdateCheckResult> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = build_github_client(12)?;

    let url = if channel == "beta" {
        format!("https://api.github.com/repos/{REPO_SLUG}/releases")
    } else {
        format!("https://api.github.com/repos/{REPO_SLUG}/releases/latest")
    };

    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|err| AxonError::Http(err.to_string()))?;

    if resp.status().as_u16() == 404 {
        prune_installed_or_older_cache(&current);
        return Ok(UpdateCheckResult {
            current_version: current,
            latest_version: None,
            update_available: false,
            release_url: Some(RELEASES_PAGE_URL.to_string()),
            installer_url: None,
            installer_name: None,
            installer_size: None,
            expected_sha256: None,
            sums_url: None,
            release_notes: None,
            published_at: None,
            message: "No published GitHub release found yet for this channel.".to_string(),
        });
    }

    if !resp.status().is_success() {
        return Ok(UpdateCheckResult {
            current_version: current,
            latest_version: None,
            update_available: false,
            release_url: None,
            installer_url: None,
            installer_name: None,
            installer_size: None,
            expected_sha256: None,
            sums_url: None,
            release_notes: None,
            published_at: None,
            message: format!(
                "Update server responded with HTTP {}.",
                resp.status().as_u16()
            ),
        });
    }

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|err| AxonError::Http(err.to_string()))?;

    let result = parse_github_release_payload(&body, &current, channel);
    if !result.update_available {
        prune_installed_or_older_cache(&current);
    }
    Ok(result)
}

/*
    Download the latest Windows NSIS installer from GitHub Releases into the
    isolated temp staging directory, stream progress events to the UI, and
    enforce cryptographic SHA-256 verification before marking the update ready.
*/
pub async fn download_github_update(
    app: Option<&AppHandle>,
    diag: &DiagnosticsLogger,
    channel: &str,
) -> AxonResult<StagedUpdateInfo> {
    let lock = DOWNLOAD_GUARD.get_or_init(|| tokio::sync::Mutex::new(()));
    let _guard = lock.lock().await;

    let check = check_github_updates(channel).await?;
    if !check.update_available {
        return Err(AxonError::InvalidInput(check.message));
    }

    let version = check
        .latest_version
        .clone()
        .ok_or_else(|| AxonError::InvalidInput("Missing release version tag.".to_string()))?;
    let installer_url = check
        .installer_url
        .clone()
        .ok_or_else(|| AxonError::NotFound("Release has no Windows x64 setup installer.".to_string()))?;
    let installer_name = check
        .installer_name
        .clone()
        .ok_or_else(|| AxonError::NotFound("Release installer filename missing.".to_string()))?;

    if !is_safe_setup_filename(&installer_name) {
        return Err(AxonError::InvalidInput(format!(
            "Unsafe update installer filename: {installer_name}"
        )));
    }
    if !is_allowed_github_release_url(&installer_url) {
        return Err(AxonError::InvalidInput(
            "Blocked update download from untrusted host.".to_string(),
        ));
    }

    let client = build_github_client(180)?;

    let mut sums_sha: Option<String> = None;
    if let Some(ref sums_url) = check.sums_url {
        if !is_allowed_github_release_url(sums_url) {
            return Err(AxonError::InvalidInput(
                "Blocked SHA256SUMS.txt download from untrusted host.".to_string(),
            ));
        }
        let sums_resp = client
            .get(sums_url)
            .send()
            .await
            .map_err(|err| AxonError::Http(format!("Failed to download SHA256SUMS.txt: {err}")))?;
        if !sums_resp.status().is_success() {
            return Err(AxonError::Http(format!(
                "SHA256SUMS.txt download returned HTTP {}.",
                sums_resp.status().as_u16()
            )));
        }
        let sums_text = sums_resp
            .text()
            .await
            .map_err(|err| AxonError::Http(err.to_string()))?;
        sums_sha = parse_sha256sums_for_asset(&sums_text, &installer_name);
    }

    if let (Some(ref from_sums), Some(ref from_digest)) = (&sums_sha, &check.expected_sha256) {
        if !from_sums.eq_ignore_ascii_case(from_digest) {
            return Err(AxonError::InvalidInput(
                "Release checksum mismatch between SHA256SUMS.txt and GitHub asset digest."
                    .to_string(),
            ));
        }
    }

    let expected_sha = sums_sha
        .or_else(|| check.expected_sha256.clone())
        .ok_or_else(|| {
            AxonError::InvalidInput(
                "Release is missing a SHA-256 checksum; refusing unverified auto-update."
                    .to_string(),
            )
        })?;

    let cache_dir = updates_cache_dir()?;
    let final_path = cache_dir.join(&installer_name);

    if final_path.exists() {
        if let Ok(existing_sha) = compute_file_sha256_and_verify_mz(&final_path, MIN_INSTALLER_BYTES)
        {
            if existing_sha.eq_ignore_ascii_case(&expected_sha) {
                let sz = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
                emit_progress(
                    app,
                    "ready",
                    &version,
                    sz,
                    Some(sz),
                    Some(100.0),
                    format!("Axonweft v{version} is verified and ready to install."),
                );
                return Ok(StagedUpdateInfo {
                    version,
                    installer_path: final_path.display().to_string(),
                    installer_name,
                    sha256: existing_sha,
                    release_url: check.release_url,
                    release_notes: check.release_notes,
                });
            }
        }
        let _ = fs::remove_file(&final_path);
    }

    let part_path = cache_dir.join(format!("{installer_name}.part"));
    let _ = fs::remove_file(&part_path);

    diag.log(
        "info",
        "updater",
        &format!("Downloading Axonweft v{version} ({installer_name})"),
    );
    emit_progress(
        app,
        "downloading",
        &version,
        0,
        check.installer_size,
        Some(0.0),
        format!("Downloading Axonweft v{version}..."),
    );

    let resp = client
        .get(&installer_url)
        .send()
        .await
        .map_err(|err| AxonError::Http(format!("Failed to download update installer: {err}")))?;
    if !resp.status().is_success() {
        return Err(AxonError::Http(format!(
            "Installer download returned HTTP {}.",
            resp.status().as_u16()
        )));
    }

    let total_bytes = resp.content_length().or(check.installer_size);
    let mut out = File::create(&part_path)?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut first_two = [0u8; 2];
    let mut first_two_len = 0usize;
    let mut last_emit = Instant::now();
    let mut stream = resp.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(err) => {
                drop(out);
                let _ = fs::remove_file(&part_path);
                return Err(AxonError::Http(format!("Update stream interrupted: {err}")));
            }
        };
        if first_two_len < 2 {
            let need = (2 - first_two_len).min(chunk.len());
            first_two[first_two_len..first_two_len + need].copy_from_slice(&chunk[..need]);
            first_two_len += need;
        }
        if let Err(err) = out.write_all(&chunk) {
            drop(out);
            let _ = fs::remove_file(&part_path);
            return Err(AxonError::Io(err));
        }
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(120) {
            let pct = total_bytes
                .filter(|&t| t > 0)
                .map(|t| ((downloaded as f64 / t as f64) * 100.0).min(99.9));
            emit_progress(
                app,
                "downloading",
                &version,
                downloaded,
                total_bytes,
                pct,
                match pct {
                    Some(p) => format!("Downloading Axonweft v{version}... {}%", p.round() as u64),
                    None => format!("Downloading Axonweft v{version}..."),
                },
            );
            last_emit = Instant::now();
        }
    }

    out.flush()?;
    drop(out);

    emit_progress(
        app,
        "verifying",
        &version,
        downloaded,
        total_bytes.or(Some(downloaded)),
        Some(100.0),
        format!("Verifying SHA-256 signature for Axonweft v{version}..."),
    );

    if downloaded < MIN_INSTALLER_BYTES || first_two_len < 2 || &first_two != b"MZ" {
        let _ = fs::remove_file(&part_path);
        return Err(AxonError::InvalidInput(
            "Downloaded update failed Windows executable integrity validation.".to_string(),
        ));
    }

    let actual_sha = hex::encode(hasher.finalize());
    if !actual_sha.eq_ignore_ascii_case(&expected_sha) {
        let _ = fs::remove_file(&part_path);
        diag.log(
            "error",
            "updater",
            &format!("SHA-256 mismatch for v{version}: expected {expected_sha}, got {actual_sha}"),
        );
        return Err(AxonError::InvalidInput(
            "Downloaded installer SHA-256 checksum did not match GitHub release SHA256SUMS.txt."
                .to_string(),
        ));
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&part_path, &final_path)?;
    prune_other_cached_installers(&cache_dir, &installer_name);

    diag.log(
        "info",
        "updater",
        &format!("Staged and verified Axonweft v{version} (sha256:{actual_sha})"),
    );
    emit_progress(
        app,
        "ready",
        &version,
        downloaded,
        total_bytes.or(Some(downloaded)),
        Some(100.0),
        format!("Axonweft v{version} is verified and ready to install."),
    );

    Ok(StagedUpdateInfo {
        version,
        installer_path: final_path.display().to_string(),
        installer_name,
        sha256: actual_sha,
        release_url: check.release_url,
        release_notes: check.release_notes,
    })
}

/*
    Launch the verified staged NSIS installer in passive update mode with
    automatic relaunch (/P /UPDATE /R) and exit Axonweft cleanly so the
    executable lock is released before file replacement.
*/
pub fn install_staged_update(
    app: AppHandle,
    diag: &DiagnosticsLogger,
    installer_path: &str,
) -> AxonResult<()> {
    let cache_dir = updates_cache_dir()?;
    let resolved =
        validate_staged_installer_path(&cache_dir, Path::new(installer_path), MIN_INSTALLER_BYTES)?;

    diag.log(
        "info",
        "updater",
        &format!("Applying staged update via {}", resolved.display()),
    );

    #[cfg(windows)]
    {
        std::process::Command::new(&resolved)
            .args(["/P", "/UPDATE", "/R"])
            .spawn()
            .map_err(|err| {
                AxonError::ProcessFailed(format!("Failed to launch update installer: {err}"))
            })?;

        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(200)).await;
            app.exit(0);
        });
        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = app;
        Err(AxonError::InvalidInput(
            "Automatic NSIS installer updates are only supported on Windows.".to_string(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn semver_comparison_handles_upgrades_downgrades_and_prereleases() {
        assert!(is_newer_version("0.1.2", "0.1.1"));
        assert!(is_newer_version("v0.2.0", "0.1.9"));
        assert!(is_newer_version("1.0.0", "0.9.9"));
        assert!(!is_newer_version("0.1.1", "0.1.1"));
        assert!(!is_newer_version("0.1.0", "0.1.1"));
        assert!(!is_newer_version("0.1.1", "0.1.2"));
        assert!(is_newer_version("0.1.2", "0.1.2-beta.1"));
        assert!(is_newer_version("0.1.2-beta.2", "0.1.2-beta.1"));
        assert!(is_newer_version("0.1.2-beta.1", "0.1.1"));
        assert!(!is_newer_version("0.1.2-beta.1", "0.1.2"));
    }

    #[test]
    fn parses_github_release_payload_for_stable_and_beta_channels() {
        let sha = "dc4b98e260a79896988cf6785e251b1df998cc418ea28ec33d433d14acf0ef43";
        let stable_json = serde_json::json!({
            "tag_name": "v0.1.2",
            "draft": false,
            "html_url": "https://github.com/cresmarmat-an/axonweft/releases/tag/v0.1.2",
            "body": "Auto-update release",
            "published_at": "2026-12-15T00:00:00Z",
            "assets": [
                {
                    "name": "Axonweft_0.1.2_x64-setup.exe",
                    "size": 5200000,
                    "digest": format!("sha256:{sha}"),
                    "browser_download_url": "https://github.com/cresmarmat-an/axonweft/releases/download/v0.1.2/Axonweft_0.1.2_x64-setup.exe"
                },
                {
                    "name": "SHA256SUMS.txt",
                    "size": 190,
                    "browser_download_url": "https://github.com/cresmarmat-an/axonweft/releases/download/v0.1.2/SHA256SUMS.txt"
                }
            ]
        });

        let upgrade = parse_github_release_payload(&stable_json, "0.1.1", "stable");
        assert!(upgrade.update_available);
        assert_eq!(upgrade.latest_version.as_deref(), Some("0.1.2"));
        assert_eq!(
            upgrade.installer_name.as_deref(),
            Some("Axonweft_0.1.2_x64-setup.exe")
        );
        assert_eq!(upgrade.expected_sha256.as_deref(), Some(sha));
        assert!(upgrade.sums_url.is_some());

        let same = parse_github_release_payload(&stable_json, "0.1.2", "stable");
        assert!(!same.update_available);

        let beta_list = serde_json::json!([
            { "tag_name": "v0.2.0-draft", "draft": true, "assets": [] },
            stable_json
        ]);
        let beta = parse_github_release_payload(&beta_list, "0.1.1", "beta");
        assert!(beta.update_available);
        assert_eq!(beta.latest_version.as_deref(), Some("0.1.2"));
    }

    #[test]
    fn parses_sha256sums_with_and_without_bom() {
        let sha = "dc4b98e260a79896988cf6785e251b1df998cc418ea28ec33d433d14acf0ef43";
        let msi_sha = "ace3c080fb1b27560ba7b2d1069bb62be57f2d291bd74efd8a16c71c3e37ba9e";
        let body = format!(
            "\u{feff}{sha}  Axonweft_0.1.2_x64-setup.exe\r\n{msi_sha} *Axonweft_0.1.2_x64_en-US.msi\r\n"
        );
        assert_eq!(
            parse_sha256sums_for_asset(&body, "Axonweft_0.1.2_x64-setup.exe").as_deref(),
            Some(sha)
        );
        assert_eq!(
            parse_sha256sums_for_asset(&body, "Axonweft_0.1.2_x64_en-US.msi").as_deref(),
            Some(msi_sha)
        );
        assert_eq!(parse_sha256sums_for_asset("notahash  Axonweft_0.1.2_x64-setup.exe", "Axonweft_0.1.2_x64-setup.exe"), None);
    }

    #[test]
    fn validates_allowed_github_urls_and_staged_installer_containment() {
        assert!(is_allowed_github_release_url(
            "https://github.com/cresmarmat-an/axonweft/releases/download/v0.1.2/Axonweft_0.1.2_x64-setup.exe"
        ));
        assert!(is_allowed_github_release_url(
            "https://objects.githubusercontent.com/github-production-release-asset-123/setup.exe"
        ));
        assert!(!is_allowed_github_release_url(
            "http://github.com/cresmarmat-an/axonweft/releases/download/v0.1.2/setup.exe"
        ));
        assert!(!is_allowed_github_release_url(
            "https://evil.example.com/Axonweft_0.1.2_x64-setup.exe"
        ));

        let root = tempdir().expect("tempdir");
        let cache_dir = root.path().join("updates");
        fs::create_dir_all(&cache_dir).expect("mkdir cache");

        let outside = root.path().join("Axonweft_0.1.2_x64-setup.exe");
        fs::write(&outside, b"MZ0000").expect("write outside");
        assert!(matches!(
            validate_staged_installer_path(&cache_dir, &outside, 4),
            Err(AxonError::PathEscape(_))
        ));

        let bad_ext = cache_dir.join("malicious.bat");
        fs::write(&bad_ext, b"MZ0000").expect("write bad ext");
        assert!(matches!(
            validate_staged_installer_path(&cache_dir, &bad_ext, 4),
            Err(AxonError::InvalidInput(_))
        ));

        let bad_magic = cache_dir.join("Axonweft_0.1.2_x64-setup.exe");
        fs::write(&bad_magic, b"NOTAPE").expect("write bad magic");
        assert!(matches!(
            validate_staged_installer_path(&cache_dir, &bad_magic, 4),
            Err(AxonError::InvalidInput(_))
        ));

        fs::write(&bad_magic, b"MZ_VALID_HEADER").expect("write valid pe header");
        let ok = validate_staged_installer_path(&cache_dir, &bad_magic, 4);
        assert!(ok.is_ok());
    }
}
