use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use chrono::Utc;
use uuid::Uuid;
use crate::error::{AxonError, AxonResult};
use crate::git::git_workspace_status;
use crate::process::run_probe_command;
use crate::security::{canonicalize_inside_root, canonicalize_root};
use crate::storage::{atomic_write_bytes, axonweft_dir, ensure_axonweft_dir};
use crate::types::WorktreeInfo;

const WORKTREES_DIR: &str = "worktrees";
const WORKTREES_META_FILE: &str = "index.json";

fn worktrees_root(root: &Path) -> PathBuf {
    axonweft_dir(root).join(WORKTREES_DIR)
}

fn load_meta(root: &Path) -> Vec<WorktreeInfo> {
    let path = worktrees_root(root).join(WORKTREES_META_FILE);
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<WorktreeInfo>>(&raw).unwrap_or_default()
}

fn save_meta(root: &Path, list: &[WorktreeInfo]) -> AxonResult<()> {
    let dir = worktrees_root(root);
    fs::create_dir_all(&dir)?;
    let bytes = serde_json::to_vec_pretty(list)?;
    atomic_write_bytes(&dir.join(WORKTREES_META_FILE), &bytes)
}

/*
    Create an isolated Git worktree under `.axonweft/worktrees/<id>` on a
    detached/ephemeral branch so parallel AI agents or Compare Arena models
    can edit files and run tests simultaneously without touching the user's
    working tree.
*/
pub fn create_worktree(root: &Path, label: &str) -> AxonResult<WorktreeInfo> {
    let canonical = canonicalize_root(root)?;
    let _ = ensure_axonweft_dir(&canonical)?;
    let status = git_workspace_status(&canonical)?;
    if !status.is_repo {
        return Err(AxonError::InvalidInput(
            "Isolated Git Worktrees require a Git repository (run `git init` first).".to_string(),
        ));
    }

    let id = format!("wt-{}", &Uuid::new_v4().simple().to_string()[..8]);
    let clean_label = if label.trim().is_empty() {
        id.clone()
    } else {
        label.trim().chars().take(48).collect()
    };
    let slug: String = clean_label
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect::<String>()
        .trim_matches('-')
        .chars()
        .take(20)
        .collect();
    let branch = format!("axonweft/{}-{}", if slug.is_empty() { "agent" } else { &slug }, &id[3..]);
    let wt_dir = worktrees_root(&canonical).join(&id);
    if let Some(parent) = wt_dir.parent() {
        fs::create_dir_all(parent)?;
    }

    let wt_str = wt_dir.display().to_string();
    let out = run_probe_command(
        "git",
        &["worktree", "add", "-b", &branch, &wt_str, "HEAD"],
        Some(&canonical),
        25,
    )?;
    if !out.success {
        return Err(AxonError::ProcessFailed(format!(
            "git worktree add failed: {}",
            out.stderr.trim()
        )));
    }

    let info = WorktreeInfo {
        id: id.clone(),
        label: clean_label,
        path: wt_str,
        branch,
        created_at: Utc::now().to_rfc3339(),
        changed_files: Vec::new(),
    };
    let mut list = load_meta(&canonical);
    list.push(info.clone());
    save_meta(&canonical, &list)?;
    Ok(info)
}

pub fn list_worktrees(root: &Path) -> AxonResult<Vec<WorktreeInfo>> {
    let canonical = canonicalize_root(root)?;
    let mut list = load_meta(&canonical);
    let mut alive = Vec::new();
    for mut item in list.drain(..) {
        let p = PathBuf::from(&item.path);
        if !p.is_dir() {
            continue;
        }
        if let Ok(st) = git_workspace_status(&p) {
            item.changed_files = st.changes.into_iter().map(|c| c.path).collect();
        }
        alive.push(item);
    }
    let _ = save_meta(&canonical, &alive);
    Ok(alive)
}

pub fn get_worktree_diff(root: &Path, worktree_id: &str) -> AxonResult<(String, Vec<String>)> {
    let canonical = canonicalize_root(root)?;
    let list = load_meta(&canonical);
    let wt = list
        .into_iter()
        .find(|w| w.id == worktree_id)
        .ok_or_else(|| AxonError::NotFound(format!("Worktree '{worktree_id}' not found")))?;
    let wt_path = PathBuf::from(&wt.path);
    if !wt_path.is_dir() {
        return Err(AxonError::NotFound("Worktree directory missing".to_string()));
    }

    let st = git_workspace_status(&wt_path)?;
    let changed: Vec<String> = st.changes.iter().map(|c| c.path.clone()).collect();
    let diff_out = run_probe_command("git", &["diff", "HEAD"], Some(&wt_path), 15)?;
    let mut diff_text = diff_out.stdout;

    for ch in st.changes.iter().filter(|c| c.untracked) {
        if let Ok(full) = canonicalize_inside_root(&wt_path, Path::new(&ch.path)) {
            if let Ok(raw) = fs::read_to_string(&full) {
                diff_text.push_str(&format!("\n--- /dev/null\n+++ b/{}\n", ch.path));
                for line in raw.lines().take(120) {
                    diff_text.push('+');
                    diff_text.push_str(line);
                    diff_text.push('\n');
                }
            }
        }
    }

    Ok((diff_text.chars().take(120_000).collect(), changed))
}

/*
    Merge a winning isolated worktree's modified and newly created files back
    into the active workspace root, then cleanly tear down the worktree.
*/
pub fn merge_worktree_into_workspace(root: &Path, worktree_id: &str) -> AxonResult<usize> {
    let canonical = canonicalize_root(root)?;
    let list = load_meta(&canonical);
    let wt = list
        .into_iter()
        .find(|w| w.id == worktree_id)
        .ok_or_else(|| AxonError::NotFound(format!("Worktree '{worktree_id}' not found")))?;
    let wt_path = PathBuf::from(&wt.path);
    if !wt_path.is_dir() {
        return Err(AxonError::NotFound("Worktree directory missing".to_string()));
    }

    let st = git_workspace_status(&wt_path)?;
    let mut merged = 0usize;
    for ch in &st.changes {
        if ch.path.starts_with(".axonweft/") || ch.path == ".axonweft" {
            continue;
        }
        let src = wt_path.join(&ch.path);
        let dst = canonicalize_inside_root(&canonical, Path::new(&ch.path))?;
        if ch.code.contains('D') && !src.exists() {
            if dst.is_file() {
                let _ = fs::remove_file(&dst);
                merged += 1;
            }
        } else if src.is_file() {
            let bytes = fs::read(&src)?;
            atomic_write_bytes(&dst, &bytes)?;
            merged += 1;
        }
    }

    let _ = remove_worktree(&canonical, worktree_id);
    Ok(merged)
}

pub fn remove_worktree(root: &Path, worktree_id: &str) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let mut list = load_meta(&canonical);
    let Some(pos) = list.iter().position(|w| w.id == worktree_id) else {
        return Ok(());
    };
    let wt = list.remove(pos);
    let _ = run_probe_command(
        "git",
        &["worktree", "remove", "--force", &wt.path],
        Some(&canonical),
        15,
    );
    let wt_path = PathBuf::from(&wt.path);
    if wt_path.exists() {
        let _ = fs::remove_dir_all(&wt_path);
    }
    let _ = run_probe_command("git", &["branch", "-D", &wt.branch], Some(&canonical), 8);
    let _ = run_probe_command("git", &["worktree", "prune"], Some(&canonical), 8);
    save_meta(&canonical, &list)?;
    Ok(())
}

pub fn isolated_worktree_env(root: &Path, worktree_id: &str) -> HashMap<String, String> {
    let mut env = HashMap::new();
    let wt_cache = axonweft_dir(root).join("worktree_cache").join(worktree_id);
    let cargo_target = wt_cache.join("cargo-target");
    let _ = fs::create_dir_all(&cargo_target);
    env.insert(
        "CARGO_TARGET_DIR".to_string(),
        cargo_target.display().to_string(),
    );
    env.insert("AXONWEFT_WORKTREE_ID".to_string(), worktree_id.to_string());
    let port_offset: u16 = worktree_id
        .bytes()
        .fold(0u16, |acc, b| acc.wrapping_add(u16::from(b)))
        % 200
        + 10;
    env.insert("AXONWEFT_PORT_OFFSET".to_string(), port_offset.to_string());
    env
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn rejects_worktree_on_non_git_folder_cleanly() {
        let dir = tempdir().expect("tempdir");
        let err = create_worktree(dir.path(), "test");
        assert!(err.is_err());
    }
}
