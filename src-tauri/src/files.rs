use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use ignore::WalkBuilder;
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;
use crate::error::{AxonError, AxonResult};
use crate::security::{canonicalize_inside_root, canonicalize_root, check_path_denied};
use crate::storage::{atomic_write_bytes, load_project_config};
use crate::types::{
    ChatAttachment, FileEntry, FilePreview, MediaFileKind, MediaFilePayload, SearchMatch,
};

const MAX_LISTED_FILES: usize = 100_000;
const MAX_SEARCH_MATCHES: usize = 500;
const MAX_PREVIEW_BYTES: usize = 512 * 1024;
const MAX_MEDIA_TEXT_BYTES: usize = 1024 * 1024;
const MAX_MEDIA_BINARY_BYTES: u64 = 64 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES: u64 = 10 * 1024 * 1024;
const MAX_TEXT_EXCERPT_CHARS: usize = 16_000;
const WATCH_DEBOUNCE_MS: u64 = 250;

/*
    Scan workspace files respecting .gitignore via the ignore crate while
    hiding internal .axonweft/ metadata and heavy build artifacts.
*/
pub fn list_workspace_files(root: &Path, filter: Option<&str>) -> AxonResult<Vec<FileEntry>> {
    let canonical = canonicalize_root(root)?;
    let filter_lower = filter
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());

    let mut entries = Vec::new();

    let walker = WalkBuilder::new(&canonical)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .max_depth(Some(24))
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            name != ".git"
                && name != "node_modules"
                && name != "target"
                && name != ".axonweft"
                && name != "dist"
        })
        .build();

    for result in walker {
        if entries.len() >= MAX_LISTED_FILES {
            break;
        }
        let Ok(dir_entry) = result else {
            continue;
        };
        let path = dir_entry.path();
        if path == canonical {
            continue;
        }
        let Ok(rel) = path.strip_prefix(&canonical) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if let Some(q) = filter_lower.as_deref() {
            if !rel_str.to_lowercase().contains(q) {
                continue;
            }
        }
        let is_dir = dir_entry.file_type().is_some_and(|ft| ft.is_dir());
        let depth = rel.components().count().saturating_sub(1);
        entries.push(FileEntry {
            path: rel_str,
            name: dir_entry.file_name().to_string_lossy().to_string(),
            is_dir,
            depth,
            is_axonweft: false,
        });
    }

    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(entries)
}

pub fn is_git_lfs_pointer(bytes: &[u8]) -> bool {
    if bytes.len() > 512 {
        return false;
    }
    let text = String::from_utf8_lossy(bytes);
    text.starts_with("version https://git-lfs.github.com/spec/v1") && text.contains("oid sha256:")
}

pub fn list_workspace_dir_children(root: &Path, rel_dir: Option<&str>) -> AxonResult<Vec<FileEntry>> {
    let canonical = canonicalize_root(root)?;
    let clean_rel = rel_dir
        .map(|s| s.trim().trim_matches('/').replace('\\', "/"))
        .unwrap_or_default();
    let target_dir = if clean_rel.is_empty() || clean_rel == "." {
        canonical.clone()
    } else {
        canonicalize_inside_root(&canonical, Path::new(&clean_rel))?
    };
    if !target_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut entries = Vec::new();
    for entry in fs::read_dir(&target_dir)?.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if matches!(name.as_str(), ".git" | "node_modules" | "target" | ".axonweft" | "dist") {
            continue;
        }
        let path = entry.path();
        let Ok(rel) = path.strip_prefix(&canonical) else {
            continue;
        };
        let is_dir = entry.file_type().map(|ft| ft.is_dir()).unwrap_or(false);
        let depth = rel.components().count().saturating_sub(1);
        entries.push(FileEntry {
            path: rel.to_string_lossy().replace('\\', "/"),
            name,
            is_dir,
            depth,
            is_axonweft: false,
        });
    }
    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(entries)
}

pub fn read_workspace_file_preview(root: &Path, rel_path: &str) -> AxonResult<FilePreview> {
    let target = canonicalize_inside_root(root, Path::new(rel_path))?;
    let meta = fs::metadata(&target)?;
    let byte_size = meta.len();

    let raw_bytes = fs::read(&target)?;
    if is_git_lfs_pointer(&raw_bytes) {
        let pointer_text = String::from_utf8_lossy(&raw_bytes).into_owned();
        return Ok(FilePreview {
            path: rel_path.replace('\\', "/"),
            content: format!("[Git LFS pointer file - do not overwrite directly]\n{pointer_text}"),
            truncated: false,
            byte_size,
        });
    }
    let truncated = raw_bytes.len() > MAX_PREVIEW_BYTES;
    let slice = if truncated {
        &raw_bytes[..MAX_PREVIEW_BYTES]
    } else {
        raw_bytes.as_slice()
    };
    let content = String::from_utf8_lossy(slice).into_owned();

    Ok(FilePreview {
        path: rel_path.replace('\\', "/"),
        content,
        truncated,
        byte_size,
    })
}

/*
    Atomically save edited code to an existing or new workspace file while
    strictly enforcing the workspace root path jail.
*/
pub fn write_workspace_file(root: &Path, rel_path: &str, content: &str) -> AxonResult<FilePreview> {
    let trimmed = rel_path.trim().replace('\\', "/");
    if trimmed.is_empty() {
        return Err(AxonError::InvalidInput("File path cannot be empty.".to_string()));
    }
    let target = canonicalize_inside_root(root, Path::new(&trimmed))?;
    atomic_write_bytes(&target, content.as_bytes())?;
    read_workspace_file_preview(root, &trimmed)
}

pub fn create_workspace_file(root: &Path, rel_path: &str) -> AxonResult<FilePreview> {
    let trimmed = rel_path.trim().trim_start_matches('/').replace('\\', "/");
    if trimmed.is_empty() {
        return Err(AxonError::InvalidInput("File path cannot be empty.".to_string()));
    }
    let target = canonicalize_inside_root(root, Path::new(&trimmed))?;
    if target.exists() {
        return Err(AxonError::InvalidInput(format!("File already exists: {trimmed}")));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    atomic_write_bytes(&target, b"")?;
    read_workspace_file_preview(root, &trimmed)
}

pub fn delete_workspace_file(root: &Path, rel_path: &str) -> AxonResult<()> {
    let trimmed = rel_path.trim().replace('\\', "/");
    let target = canonicalize_inside_root(root, Path::new(&trimmed))?;
    if !target.is_file() {
        return Err(AxonError::NotFound(trimmed));
    }
    fs::remove_file(&target)?;
    Ok(())
}

/*
    Recursively delete a folder inside the workspace while protecting the
    workspace root itself, .git, and .axonweft state directories.
*/
pub fn delete_workspace_dir(root: &Path, rel_path: &str) -> AxonResult<()> {
    let trimmed = rel_path.trim().trim_matches('/').replace('\\', "/");
    if trimmed.is_empty() || trimmed == "." {
        return Err(AxonError::InvalidInput(
            "Cannot delete the workspace root folder.".to_string(),
        ));
    }
    let first = trimmed.split('/').next().unwrap_or("");
    if first.eq_ignore_ascii_case(".git") || first.eq_ignore_ascii_case(".axonweft") {
        return Err(AxonError::InvalidInput(format!(
            "Deleting protected folder '{first}' is not allowed."
        )));
    }
    let canonical_root = canonicalize_root(root)?;
    let target = canonicalize_inside_root(&canonical_root, Path::new(&trimmed))?;
    if target == canonical_root {
        return Err(AxonError::InvalidInput(
            "Cannot delete the workspace root folder.".to_string(),
        ));
    }
    if !target.is_dir() {
        return Err(AxonError::NotFound(trimmed));
    }
    fs::remove_dir_all(&target)?;
    Ok(())
}

/*
    Fast case-insensitive text search across workspace source files respecting
    .gitignore and skipping binary files, .git, .axonweft, and build folders.
*/
pub fn search_workspace_files(root: &Path, query: &str) -> AxonResult<Vec<SearchMatch>> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let q_lower = q.to_lowercase();
    let canonical = canonicalize_root(root)?;
    let mut matches = Vec::new();

    let walker = WalkBuilder::new(&canonical)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .max_depth(Some(24))
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            name != ".git"
                && name != "node_modules"
                && name != "target"
                && name != ".axonweft"
                && name != "dist"
        })
        .build();

    for result in walker {
        if matches.len() >= MAX_SEARCH_MATCHES {
            break;
        }
        let Ok(entry) = result else {
            continue;
        };
        if !entry.file_type().is_some_and(|ft| ft.is_file()) {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = fs::metadata(path) else {
            continue;
        };
        if meta.len() > MAX_PREVIEW_BYTES as u64 {
            continue;
        }
        let Ok(bytes) = fs::read(path) else {
            continue;
        };
        if bytes.iter().take(4096).any(|&b| b == 0) || is_git_lfs_pointer(&bytes) {
            continue;
        }
        let Ok(rel) = path.strip_prefix(&canonical) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        let text = String::from_utf8_lossy(&bytes);
        for (idx, line) in text.lines().enumerate() {
            if line.to_lowercase().contains(&q_lower) {
                matches.push(SearchMatch {
                    path: rel_str.clone(),
                    line: idx + 1,
                    preview: line.trim().chars().take(180).collect(),
                });
                if matches.len() >= MAX_SEARCH_MATCHES {
                    break;
                }
            }
        }
    }

    Ok(matches)
}

pub fn create_workspace_dir(root: &Path, rel_path: &str) -> AxonResult<String> {
    let trimmed = rel_path.trim().replace('\\', "/");
    if trimmed.is_empty() {
        return Err(AxonError::InvalidInput("Folder path cannot be empty.".to_string()));
    }
    let target = canonicalize_inside_root(root, Path::new(&trimmed))?;
    fs::create_dir_all(&target)?;
    Ok(trimmed)
}

pub fn rename_workspace_file(
    root: &Path,
    old_rel_path: &str,
    new_rel_path: &str,
) -> AxonResult<FilePreview> {
    let old_clean = old_rel_path.trim().replace('\\', "/");
    let new_clean = new_rel_path.trim().replace('\\', "/");
    if old_clean.is_empty() || new_clean.is_empty() {
        return Err(AxonError::InvalidInput("File paths cannot be empty.".to_string()));
    }
    let src = canonicalize_inside_root(root, Path::new(&old_clean))?;
    let dst = canonicalize_inside_root(root, Path::new(&new_clean))?;
    if !src.is_file() {
        return Err(AxonError::NotFound(old_clean));
    }
    if dst.exists() {
        return Err(AxonError::InvalidInput(format!("Target already exists: {new_clean}")));
    }
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(&src, &dst)?;
    read_workspace_file_preview(root, &new_clean)
}

/*
    Rename or move a workspace directory while protecting root, .git, .axonweft,
    and preventing a directory from being moved inside itself.
*/
pub fn rename_workspace_dir(
    root: &Path,
    old_rel_path: &str,
    new_rel_path: &str,
) -> AxonResult<String> {
    let old_clean = old_rel_path.trim().trim_matches('/').replace('\\', "/");
    let new_clean = new_rel_path.trim().trim_matches('/').replace('\\', "/");
    if old_clean.is_empty() || new_clean.is_empty() || old_clean == "." || new_clean == "." {
        return Err(AxonError::InvalidInput("Folder paths cannot be empty.".to_string()));
    }
    for candidate in [&old_clean, &new_clean] {
        let first = candidate.split('/').next().unwrap_or("");
        if first.eq_ignore_ascii_case(".git") || first.eq_ignore_ascii_case(".axonweft") {
            return Err(AxonError::InvalidInput(format!(
                "Renaming protected folder '{first}' is not allowed."
            )));
        }
    }
    if new_clean == old_clean || new_clean.starts_with(&format!("{old_clean}/")) {
        return Err(AxonError::InvalidInput(
            "Cannot move a folder inside itself.".to_string(),
        ));
    }
    let canonical_root = canonicalize_root(root)?;
    let src = canonicalize_inside_root(&canonical_root, Path::new(&old_clean))?;
    let dst = canonicalize_inside_root(&canonical_root, Path::new(&new_clean))?;
    if src == canonical_root || !src.is_dir() {
        return Err(AxonError::NotFound(old_clean));
    }
    if dst.exists() {
        return Err(AxonError::InvalidInput(format!(
            "Target already exists: {new_clean}"
        )));
    }
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(&src, &dst)?;
    Ok(new_clean)
}

/*
    Create a non-colliding sibling copy of a workspace file inside the same
    directory (e.g. app.ts -> app.copy.ts, app.copy-2.ts).
*/
pub fn duplicate_workspace_file(root: &Path, rel_path: &str) -> AxonResult<FilePreview> {
    let clean = rel_path.trim().trim_start_matches('/').replace('\\', "/");
    if clean.is_empty() {
        return Err(AxonError::InvalidInput("File path cannot be empty.".to_string()));
    }
    let src = canonicalize_inside_root(root, Path::new(&clean))?;
    if !src.is_file() {
        return Err(AxonError::NotFound(clean));
    }
    let bytes = fs::read(&src)?;
    let parent_rel = clean.rsplit_once('/').map(|(p, _)| p).unwrap_or("");
    let file_name = clean.rsplit_once('/').map(|(_, n)| n).unwrap_or(&clean);
    let (stem, ext) = match file_name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, Some(e)),
        _ => (file_name, None),
    };

    let mut attempt: usize = 1;
    let new_rel = loop {
        let suffix = if attempt == 1 {
            "copy".to_string()
        } else {
            format!("copy-{attempt}")
        };
        let candidate_name = match ext {
            Some(e) => format!("{stem}.{suffix}.{e}"),
            None => format!("{stem}.{suffix}"),
        };
        let candidate_rel = if parent_rel.is_empty() {
            candidate_name
        } else {
            format!("{parent_rel}/{candidate_name}")
        };
        let candidate_abs = canonicalize_inside_root(root, Path::new(&candidate_rel))?;
        if !candidate_abs.exists() {
            atomic_write_bytes(&candidate_abs, &bytes)?;
            break candidate_rel;
        }
        attempt += 1;
        if attempt > 999 {
            return Err(AxonError::InvalidInput(
                "Could not find a free filename for duplicate.".to_string(),
            ));
        }
    };

    read_workspace_file_preview(root, &new_rel)
}

/*
    Read a user-selected external file or image attachment (bounded to 10 MiB).
    Images are base64-encoded for multimodal CLIs/APIs; text files include a bounded
    UTF-8 excerpt alongside the absolute file path.
*/
pub fn read_external_attachment(abs_path: &Path) -> AxonResult<ChatAttachment> {
    if !abs_path.is_file() {
        return Err(AxonError::NotFound(abs_path.display().to_string()));
    }
    let meta = fs::metadata(abs_path)?;
    if meta.len() > MAX_ATTACHMENT_BYTES {
        return Err(AxonError::InvalidInput(format!(
            "Attachment exceeds 10 MiB limit ({} bytes)",
            meta.len()
        )));
    }

    let ext = abs_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let (mime_type, is_image) = match ext.as_str() {
        "png" => ("image/png", true),
        "jpg" | "jpeg" => ("image/jpeg", true),
        "webp" => ("image/webp", true),
        "gif" => ("image/gif", true),
        "svg" => ("image/svg+xml", false),
        "pdf" => ("application/pdf", false),
        "json" => ("application/json", false),
        "md" => ("text/markdown", false),
        _ => ("text/plain", false),
    };

    let bytes = fs::read(abs_path)?;
    let (base64_data, text_excerpt) = if is_image {
        (Some(BASE64.encode(&bytes)), None)
    } else if ext == "pdf" {
        (None, Some(format!("[PDF file at {} ({} bytes)]", abs_path.display(), meta.len())))
    } else {
        let lossy = String::from_utf8_lossy(&bytes);
        let excerpt: String = lossy.chars().take(MAX_TEXT_EXCERPT_CHARS).collect();
        (None, Some(excerpt))
    };

    let name = abs_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("attachment")
        .to_string();

    Ok(ChatAttachment {
        id: format!("att-{}", Uuid::new_v4()),
        name,
        path: abs_path.display().to_string(),
        mime_type: mime_type.to_string(),
        is_image,
        byte_size: meta.len(),
        base64_data,
        text_excerpt,
    })
}

pub fn classify_media_extension(ext: &str) -> (MediaFileKind, &'static str) {
    match ext.to_ascii_lowercase().as_str() {
        "md" | "mdx" | "markdown" => (MediaFileKind::Markdown, "text/markdown"),
        "pdf" => (MediaFileKind::Pdf, "application/pdf"),
        "png" => (MediaFileKind::Image, "image/png"),
        "jpg" | "jpeg" => (MediaFileKind::Image, "image/jpeg"),
        "gif" => (MediaFileKind::Image, "image/gif"),
        "webp" => (MediaFileKind::Image, "image/webp"),
        "svg" => (MediaFileKind::Image, "image/svg+xml"),
        "bmp" => (MediaFileKind::Image, "image/bmp"),
        "ico" => (MediaFileKind::Image, "image/x-icon"),
        "avif" => (MediaFileKind::Image, "image/avif"),
        "mp4" | "m4v" => (MediaFileKind::Video, "video/mp4"),
        "webm" => (MediaFileKind::Video, "video/webm"),
        "mov" => (MediaFileKind::Video, "video/quicktime"),
        "ogv" => (MediaFileKind::Video, "video/ogg"),
        "mp3" => (MediaFileKind::Audio, "audio/mpeg"),
        "wav" => (MediaFileKind::Audio, "audio/wav"),
        "ogg" => (MediaFileKind::Audio, "audio/ogg"),
        "flac" => (MediaFileKind::Audio, "audio/flac"),
        "m4a" => (MediaFileKind::Audio, "audio/mp4"),
        "aac" => (MediaFileKind::Audio, "audio/aac"),
        "json" => (MediaFileKind::Text, "application/json"),
        "html" | "htm" => (MediaFileKind::Text, "text/html"),
        "css" => (MediaFileKind::Text, "text/css"),
        "xml" => (MediaFileKind::Text, "application/xml"),
        "yaml" | "yml" => (MediaFileKind::Text, "text/yaml"),
        "toml" | "txt" | "log" | "csv" | "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "rs"
        | "py" | "go" | "java" | "kt" | "c" | "h" | "cpp" | "hpp" | "cs" | "rb" | "php" | "sh"
        | "ps1" | "bat" | "cmd" | "sql" | "ini" | "cfg" | "env" | "gitignore" | "luau" | "lua"
        | "svelte" | "vue" | "astro" | "scss" | "sass" | "less" | "graphql" | "gql" | "prisma"
        | "proto" | "swift" | "dart" | "zig" | "r" | "ex" | "exs" | "scala" | "gradle" | "cmake"
        | "nsh" | "nsi" | "wxs" | "lock" | "dockerfile" | "makefile" => {
            (MediaFileKind::Text, "text/plain")
        }
        _ => (MediaFileKind::Binary, "application/octet-stream"),
    }
}

/*
    Read a workspace or externally attached file as a typed MediaFilePayload for
    rich in-app previewing (.md, .pdf, images, videos, audio, and source text).
*/
pub fn read_media_file_payload(
    root: Option<&Path>,
    file_path: &str,
) -> AxonResult<MediaFilePayload> {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        return Err(AxonError::InvalidInput("File path cannot be empty.".to_string()));
    }

    let raw_path = Path::new(trimmed);
    let (target, display_path, is_external) = if raw_path.is_absolute() {
        let canonical_target = dunce::canonicalize(raw_path).map_err(|_| {
            AxonError::NotFound(trimmed.to_string())
        })?;
        if !canonical_target.is_file() {
            return Err(AxonError::NotFound(trimmed.to_string()));
        }
        if let Some(root_dir) = root {
            if let Ok(canonical_root) = canonicalize_root(root_dir) {
                if let Ok(rel) = canonical_target.strip_prefix(&canonical_root) {
                    let rel_str = rel.to_string_lossy().replace('\\', "/");
                    if let Ok(cfg) = load_project_config(&canonical_root) {
                        if let Some(rule) = check_path_denied(&rel_str, "read", &cfg.deny_rules) {
                            return Err(AxonError::InvalidInput(format!(
                                "Blocked by workspace deny rule: {rule}"
                            )));
                        }
                    }
                    (canonical_target, rel_str, false)
                } else {
                    (canonical_target, trimmed.to_string(), true)
                }
            } else {
                (canonical_target, trimmed.to_string(), true)
            }
        } else {
            (canonical_target, trimmed.to_string(), true)
        }
    } else {
        let Some(root_dir) = root else {
            return Err(AxonError::InvalidInput(
                "Workspace root is required to read relative file paths.".to_string(),
            ));
        };
        let canonical_root = canonicalize_root(root_dir)?;
        let normalized_rel = trimmed.replace('\\', "/");
        if let Ok(cfg) = load_project_config(&canonical_root) {
            if let Some(rule) = check_path_denied(&normalized_rel, "read", &cfg.deny_rules) {
                return Err(AxonError::InvalidInput(format!(
                    "Blocked by workspace deny rule: {rule}"
                )));
            }
        }
        let target = canonicalize_inside_root(&canonical_root, Path::new(&normalized_rel))?;
        if !target.is_file() {
            return Err(AxonError::NotFound(normalized_rel));
        }
        (target, normalized_rel, false)
    };

    let meta = fs::metadata(&target)?;
    let byte_size = meta.len();
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file")
        .to_string();
    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    let (mut kind, mime_type) = classify_media_extension(ext);

    let mut base64_data = None;
    let mut text_content = None;
    let mut truncated = false;

    if kind == MediaFileKind::Binary {
        let file = fs::File::open(&target)?;
        let mut buf = Vec::new();
        file.take((MAX_MEDIA_TEXT_BYTES + 1) as u64)
            .read_to_end(&mut buf)?;
        let has_nul = buf.iter().take(4096).any(|&b| b == 0);
        if !has_nul {
            kind = MediaFileKind::Text;
            if buf.len() > MAX_MEDIA_TEXT_BYTES {
                truncated = true;
                text_content = Some(String::from_utf8_lossy(&buf[..MAX_MEDIA_TEXT_BYTES]).into_owned());
            } else {
                text_content = Some(String::from_utf8_lossy(&buf).into_owned());
            }
        }
    } else if matches!(kind, MediaFileKind::Markdown | MediaFileKind::Text) {
        let bytes = fs::read(&target)?;
        if bytes.len() > MAX_MEDIA_TEXT_BYTES {
            truncated = true;
            text_content = Some(String::from_utf8_lossy(&bytes[..MAX_MEDIA_TEXT_BYTES]).into_owned());
        } else {
            text_content = Some(String::from_utf8_lossy(&bytes).into_owned());
        }
    } else if byte_size > MAX_MEDIA_BINARY_BYTES {
        truncated = true;
    } else {
        let bytes = fs::read(&target)?;
        base64_data = Some(BASE64.encode(&bytes));
    }

    Ok(MediaFilePayload {
        path: display_path,
        name,
        is_external,
        mime_type: mime_type.to_string(),
        kind,
        byte_size,
        base64_data,
        text_content,
        truncated,
    })
}

pub struct WorkspaceWatcher {
    watcher: Mutex<Option<RecommendedWatcher>>,
    watched_root: Mutex<Option<PathBuf>>,
}

impl Default for WorkspaceWatcher {
    fn default() -> Self {
        Self {
            watcher: Mutex::new(None),
            watched_root: Mutex::new(None),
        }
    }
}

fn classify_watched_path(path: &Path) -> (bool, bool) {
    let parts: Vec<&str> = path
        .components()
        .filter_map(|c| c.as_os_str().to_str())
        .collect();
    if parts.is_empty() {
        return (false, false);
    }

    if let Some(last) = parts.last() {
        if last.ends_with(".tmp") || last.ends_with(".lock") {
            return (false, false);
        }
    }

    if parts
        .iter()
        .any(|p| matches!(*p, "node_modules" | "target" | "dist"))
    {
        return (false, false);
    }

    if let Some(idx) = parts.iter().position(|p| *p == ".axonweft") {
        // Ignore high-churn SQLite WAL/journal temp files while syncing JSON/MD state live.
        let tail = parts.get(idx + 1).copied().unwrap_or("");
        if tail.ends_with("-wal") || tail.ends_with("-shm") || tail.ends_with("-journal") {
            return (false, false);
        }
        return (false, true);
    }

    if let Some(idx) = parts.iter().position(|p| *p == ".git") {
        let next = parts.get(idx + 1).copied().unwrap_or("");
        if matches!(next, "objects" | "logs" | "hooks" | "info") {
            return (false, false);
        }
        let is_git_state = matches!(
            next,
            "HEAD"
                | "index"
                | "packed-refs"
                | "MERGE_HEAD"
                | "REBASE_HEAD"
                | "CHERRY_PICK_HEAD"
                | "COMMIT_EDITMSG"
                | "refs"
        );
        return (is_git_state, false);
    }

    (true, false)
}

impl WorkspaceWatcher {
    pub fn watch(&self, app: AppHandle, root: &Path) -> AxonResult<()> {
        let canonical = canonicalize_root(root)?;
        let last_files_emit = Mutex::new(Instant::now() - Duration::from_secs(10));
        let last_state_emit = Mutex::new(Instant::now() - Duration::from_secs(10));
        let root_str = canonical.to_string_lossy().to_string();

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            let Ok(event) = res else {
                return;
            };
            let mut has_workspace_or_git = false;
            let mut has_axonweft_state = false;
            for p in &event.paths {
                let (fs_hit, state_hit) = classify_watched_path(p);
                if fs_hit {
                    has_workspace_or_git = true;
                }
                if state_hit {
                    has_axonweft_state = true;
                }
            }
            if has_workspace_or_git {
                if let Ok(mut guard) = last_files_emit.lock() {
                    if guard.elapsed() >= Duration::from_millis(WATCH_DEBOUNCE_MS) {
                        *guard = Instant::now();
                        let _ = app.emit("workspace://files-changed", &root_str);
                    }
                }
            }
            if has_axonweft_state {
                if let Ok(mut guard) = last_state_emit.lock() {
                    if guard.elapsed() >= Duration::from_millis(WATCH_DEBOUNCE_MS) {
                        *guard = Instant::now();
                        let _ = app.emit("workspace://state-changed", &root_str);
                    }
                }
            }
        })
        .map_err(|err| crate::error::AxonError::ProcessFailed(err.to_string()))?;

        watcher
            .watch(&canonical, RecursiveMode::Recursive)
            .map_err(|err| crate::error::AxonError::ProcessFailed(err.to_string()))?;

        if let Ok(mut w) = self.watcher.lock() {
            *w = Some(watcher);
        }
        if let Ok(mut r) = self.watched_root.lock() {
            *r = Some(canonical);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn hides_axonweft_dir_supports_folder_delete_and_search() {
        let dir = tempdir().expect("tempdir");
        fs::create_dir_all(dir.path().join(".axonweft")).unwrap();
        fs::write(dir.path().join(".axonweft/graph.json"), "{}").unwrap();
        fs::create_dir_all(dir.path().join("src/nested")).unwrap();
        fs::write(dir.path().join("src/nested/app.ts"), "export const token = 'axon_find_me';\n")
            .unwrap();

        let entries = list_workspace_files(dir.path(), None).expect("list");
        assert!(!entries.iter().any(|e| e.path.contains(".axonweft")));
        assert!(entries.iter().any(|e| e.path == "src/nested/app.ts"));

        let found = search_workspace_files(dir.path(), "axon_find_me").expect("search");
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, "src/nested/app.ts");
        assert_eq!(found[0].line, 1);

        assert!(delete_workspace_dir(dir.path(), ".axonweft").is_err());
        assert!(delete_workspace_dir(dir.path(), ".git").is_err());
        delete_workspace_dir(dir.path(), "src/nested").expect("delete folder");
        assert!(!dir.path().join("src/nested").exists());
    }

    #[test]
    fn supports_nested_file_create_folder_rename_and_file_duplicate() {
        let dir = tempdir().expect("tempdir");
        let created =
            create_workspace_file(dir.path(), "src/features/auth/login.ts").expect("create nested");
        assert_eq!(created.path, "src/features/auth/login.ts");
        write_workspace_file(dir.path(), "src/features/auth/login.ts", "export const ok = 1;\n")
            .expect("write");

        let dup1 =
            duplicate_workspace_file(dir.path(), "src/features/auth/login.ts").expect("dup1");
        assert_eq!(dup1.path, "src/features/auth/login.copy.ts");
        assert_eq!(dup1.content, "export const ok = 1;\n");

        let dup2 =
            duplicate_workspace_file(dir.path(), "src/features/auth/login.ts").expect("dup2");
        assert_eq!(dup2.path, "src/features/auth/login.copy-2.ts");

        assert!(rename_workspace_dir(dir.path(), "src/features", "src/features/sub").is_err());
        let renamed = rename_workspace_dir(dir.path(), "src/features/auth", "src/features/identity")
            .expect("rename dir");
        assert_eq!(renamed, "src/features/identity");
        assert!(dir.path().join("src/features/identity/login.ts").is_file());
        assert!(!dir.path().join("src/features/auth").exists());
    }

    #[test]
    fn reads_rich_media_payloads_for_markdown_pdf_image_and_video() {
        let dir = tempdir().expect("tempdir");
        fs::write(dir.path().join("README.md"), "# Hello\n\nMarkdown body").unwrap();
        fs::write(dir.path().join("spec.pdf"), b"%PDF-1.4\n%fake").unwrap();
        fs::write(dir.path().join("diagram.png"), [137u8, 80, 78, 71, 13, 10, 26, 10]).unwrap();
        fs::write(dir.path().join("demo.mp4"), b"ftypisom0000").unwrap();

        let md = read_media_file_payload(Some(dir.path()), "README.md").expect("md");
        assert_eq!(md.kind, MediaFileKind::Markdown);
        assert_eq!(md.mime_type, "text/markdown");
        assert!(md.text_content.unwrap_or_default().contains("# Hello"));
        assert!(!md.is_external);

        let pdf = read_media_file_payload(Some(dir.path()), "spec.pdf").expect("pdf");
        assert_eq!(pdf.kind, MediaFileKind::Pdf);
        assert_eq!(pdf.mime_type, "application/pdf");
        assert!(pdf.base64_data.is_some());

        let img = read_media_file_payload(Some(dir.path()), "diagram.png").expect("png");
        assert_eq!(img.kind, MediaFileKind::Image);
        assert_eq!(img.mime_type, "image/png");
        assert!(img.base64_data.is_some());

        let vid = read_media_file_payload(Some(dir.path()), "demo.mp4").expect("mp4");
        assert_eq!(vid.kind, MediaFileKind::Video);
        assert_eq!(vid.mime_type, "video/mp4");
        assert!(vid.base64_data.is_some());

        fs::write(dir.path().join("init.server.luau"), "local x = 1\nreturn x\n").unwrap();
        fs::write(dir.path().join("LICENSE"), "Apache-2.0 License\n").unwrap();

        let luau = read_media_file_payload(Some(dir.path()), "init.server.luau").expect("luau");
        assert_eq!(luau.kind, MediaFileKind::Text);
        assert!(luau.text_content.unwrap_or_default().contains("local x = 1"));

        let license = read_media_file_payload(Some(dir.path()), "LICENSE").expect("license");
        assert_eq!(license.kind, MediaFileKind::Text);
        assert!(license.text_content.unwrap_or_default().contains("Apache-2.0"));
    }
}
