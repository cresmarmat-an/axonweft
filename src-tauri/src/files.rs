use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use ignore::WalkBuilder;
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;
use crate::error::{AxonError, AxonResult};
use crate::security::{canonicalize_inside_root, canonicalize_root};
use crate::storage::atomic_write_bytes;
use crate::types::{ChatAttachment, FileEntry, FilePreview, SearchMatch};

const MAX_LISTED_FILES: usize = 1500;
const MAX_PREVIEW_BYTES: usize = 512 * 1024;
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
        .max_depth(Some(8))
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

pub fn read_workspace_file_preview(root: &Path, rel_path: &str) -> AxonResult<FilePreview> {
    let target = canonicalize_inside_root(root, Path::new(rel_path))?;
    let meta = fs::metadata(&target)?;
    let byte_size = meta.len();

    let raw_bytes = fs::read(&target)?;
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
        .max_depth(Some(8))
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
        if matches.len() >= 150 {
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
        if bytes.iter().take(4096).any(|&b| b == 0) {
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
                if matches.len() >= 150 {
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

impl WorkspaceWatcher {
    pub fn watch(&self, app: AppHandle, root: &Path) -> AxonResult<()> {
        let canonical = canonicalize_root(root)?;
        let last_emit = Mutex::new(Instant::now() - Duration::from_secs(10));
        let root_str = canonical.to_string_lossy().to_string();

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            let Ok(event) = res else {
                return;
            };
            let is_git_internal = event.paths.iter().any(|p| {
                p.components()
                    .any(|c| c.as_os_str() == ".git" || c.as_os_str() == "target")
            });
            if is_git_internal {
                return;
            }
            if let Ok(mut guard) = last_emit.lock() {
                if guard.elapsed() >= Duration::from_millis(WATCH_DEBOUNCE_MS) {
                    *guard = Instant::now();
                    let _ = app.emit("workspace://files-changed", &root_str);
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
}
