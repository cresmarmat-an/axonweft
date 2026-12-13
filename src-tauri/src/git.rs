use std::fs;
use std::path::Path;
use crate::error::{AxonError, AxonResult};
use crate::process::run_probe_command;
use crate::security::{canonicalize_inside_root, canonicalize_root};
use crate::types::{GitFileChange, GitWorkspaceStatus};

/*
    Inspect working-tree Git state for the active workspace folder using
    non-interactive git probes (short wall-clock timeout, CREATE_NO_WINDOW).
*/
pub fn git_workspace_status(root: &Path) -> AxonResult<GitWorkspaceStatus> {
    let canonical = canonicalize_root(root)?;
    let branch_probe = run_probe_command(
        "git",
        &["rev-parse", "--abbrev-ref", "HEAD"],
        Some(&canonical),
        5,
    );

    let Ok(bp) = branch_probe else {
        return Ok(GitWorkspaceStatus {
            is_repo: false,
            branch: None,
            changes: Vec::new(),
        });
    };
    if !bp.success {
        return Ok(GitWorkspaceStatus {
            is_repo: false,
            branch: None,
            changes: Vec::new(),
        });
    }

    let branch = {
        let b = bp.stdout.trim();
        if b.is_empty() {
            None
        } else {
            Some(b.to_string())
        }
    };

    let status_probe = run_probe_command(
        "git",
        &["status", "--porcelain=v1", "-uall"],
        Some(&canonical),
        8,
    )?;

    let mut changes = Vec::new();
    for line in status_probe.stdout.lines() {
        if line.len() < 4 {
            continue;
        }
        let xy = &line[..2];
        let raw_path = line[3..].trim().trim_matches('"');
        let path = raw_path
            .rsplit(" -> ")
            .next()
            .unwrap_or(raw_path)
            .replace('\\', "/");
        if path.is_empty() {
            continue;
        }
        let untracked = xy == "??";
        let staged = !untracked && xy.as_bytes()[0] != b' ';
        let code = if untracked {
            "??".to_string()
        } else {
            xy.trim().to_string()
        };
        changes.push(GitFileChange {
            path,
            code,
            staged,
            untracked,
        });
        if changes.len() >= 250 {
            break;
        }
    }

    Ok(GitWorkspaceStatus {
        is_repo: true,
        branch,
        changes,
    })
}

/*
    Return a unified diff for a tracked modified file or a synthetic added-file
    diff for an untracked workspace file.
*/
pub fn git_file_diff(root: &Path, rel_path: &str) -> AxonResult<String> {
    let canonical = canonicalize_root(root)?;
    let normalized = rel_path.trim().replace('\\', "/");
    let target = canonicalize_inside_root(&canonical, Path::new(&normalized))?;

    let diff_probe = run_probe_command(
        "git",
        &["diff", "HEAD", "--", &normalized],
        Some(&canonical),
        8,
    )?;

    if !diff_probe.stdout.trim().is_empty() {
        return Ok(diff_probe.stdout.chars().take(120_000).collect());
    }

    let unstaged = run_probe_command("git", &["diff", "--", &normalized], Some(&canonical), 8)?;
    if !unstaged.stdout.trim().is_empty() {
        return Ok(unstaged.stdout.chars().take(120_000).collect());
    }

    if target.is_file() {
        let bytes = fs::read(&target)?;
        let text = String::from_utf8_lossy(&bytes[..bytes.len().min(64 * 1024)]);
        let mut out = format!("--- /dev/null\n+++ b/{normalized}\n");
        for line in text.lines().take(500) {
            out.push('+');
            out.push_str(line);
            out.push('\n');
        }
        return Ok(out);
    }

    Ok(format!("No diff available for {normalized}."))
}

pub fn git_discard_file(root: &Path, rel_path: &str) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let normalized = rel_path.trim().replace('\\', "/");
    let target = canonicalize_inside_root(&canonical, Path::new(&normalized))?;

    let tracked = run_probe_command(
        "git",
        &["ls-files", "--error-unmatch", "--", &normalized],
        Some(&canonical),
        5,
    );
    if tracked.map(|p| p.success).unwrap_or(false) {
        let out = run_probe_command(
            "git",
            &["checkout", "--", &normalized],
            Some(&canonical),
            8,
        )?;
        if !out.success {
            return Err(AxonError::ProcessFailed(format!(
                "git checkout failed: {}",
                out.stderr.trim()
            )));
        }
    } else if target.is_file() {
        fs::remove_file(&target)?;
    }
    Ok(())
}

pub fn git_stage_file(root: &Path, rel_path: &str) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let normalized = rel_path.trim().replace('\\', "/");
    let _ = canonicalize_inside_root(&canonical, Path::new(&normalized))?;
    let out = run_probe_command("git", &["add", "--", &normalized], Some(&canonical), 8)?;
    if !out.success {
        return Err(AxonError::ProcessFailed(format!(
            "git add failed: {}",
            out.stderr.trim()
        )));
    }
    Ok(())
}

pub fn git_unstage_file(root: &Path, rel_path: &str) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let normalized = rel_path.trim().replace('\\', "/");
    let _ = canonicalize_inside_root(&canonical, Path::new(&normalized))?;
    let out = run_probe_command(
        "git",
        &["reset", "HEAD", "--", &normalized],
        Some(&canonical),
        8,
    )?;
    if !out.success {
        return Err(AxonError::ProcessFailed(format!(
            "git reset failed: {}",
            out.stderr.trim()
        )));
    }
    Ok(())
}

pub fn git_stage_all(root: &Path) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let out = run_probe_command("git", &["add", "-A"], Some(&canonical), 10)?;
    if !out.success {
        return Err(AxonError::ProcessFailed(format!(
            "git add -A failed: {}",
            out.stderr.trim()
        )));
    }
    Ok(())
}

pub fn git_commit(root: &Path, message: &str) -> AxonResult<String> {
    let clean = message.trim();
    if clean.is_empty() {
        return Err(AxonError::InvalidInput(
            "Commit message cannot be empty.".to_string(),
        ));
    }
    let canonical = canonicalize_root(root)?;
    let out = run_probe_command("git", &["commit", "-m", clean], Some(&canonical), 15)?;
    if !out.success {
        let detail = if !out.stderr.trim().is_empty() {
            out.stderr.trim()
        } else {
            out.stdout.trim()
        };
        return Err(AxonError::ProcessFailed(format!("git commit failed: {detail}")));
    }
    Ok(out
        .stdout
        .lines()
        .next()
        .unwrap_or("Committed changes")
        .trim()
        .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn reports_non_git_folder_cleanly() {
        let dir = tempdir().expect("tempdir");
        let status = git_workspace_status(dir.path()).expect("status");
        assert!(!status.is_repo);
        assert!(status.changes.is_empty());
    }
}
