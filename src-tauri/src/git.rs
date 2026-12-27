use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};
use crate::error::{AxonError, AxonResult};
use crate::process::{configure_std_command, run_probe_command};
use crate::security::{canonicalize_inside_root, canonicalize_root};
use crate::types::{
    FlowGraph, GitBranchInfo, GitFileChange, GitPrInfo, GitWorkspaceStatus, NodeDriftBadge,
};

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
        &["status", "--porcelain=v1", "-unormal"],
        Some(&canonical),
        20,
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
        if changes.len() >= 20_000 {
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

/*
    Apply or reverse-apply a unified diff patch (used for per-hunk Accept /
    Revert inside the Editor without resetting the entire file).
*/
pub fn git_apply_patch_text(root: &Path, patch: &str, reverse: bool) -> AxonResult<()> {
    if patch.trim().is_empty() {
        return Err(AxonError::InvalidInput("Empty patch payload.".to_string()));
    }
    let canonical = canonicalize_root(root)?;
    let mut cmd = Command::new("git");
    cmd.arg("apply").arg("--unidiff-zero").arg("--recount");
    if reverse {
        cmd.arg("-R");
    }
    cmd.current_dir(&canonical)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_std_command(&mut cmd);

    let mut child = cmd.spawn()?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(patch.as_bytes())?;
        let _ = stdin.flush();
    }
    let out = child.wait_with_output()?;
    if !out.status.success() {
        return Err(AxonError::ProcessFailed(format!(
            "git apply failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        )));
    }
    Ok(())
}

pub fn git_list_branches(root: &Path) -> AxonResult<Vec<GitBranchInfo>> {
    let canonical = canonicalize_root(root)?;
    let out = run_probe_command(
        "git",
        &[
            "for-each-ref",
            "--format=%(HEAD)|%(refname:short)|%(upstream:short)",
            "refs/heads",
        ],
        Some(&canonical),
        8,
    )?;
    if !out.success {
        return Ok(Vec::new());
    }
    let mut branches = Vec::new();
    for line in out.stdout.lines() {
        let parts: Vec<&str> = line.split('|').collect();
        if parts.len() < 2 {
            continue;
        }
        let name = parts[1].trim();
        if name.is_empty() {
            continue;
        }
        let upstream = parts
            .get(2)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(String::from);
        branches.push(GitBranchInfo {
            name: name.to_string(),
            is_current: parts[0].trim() == "*",
            upstream,
        });
    }
    Ok(branches)
}

pub fn git_checkout_branch(root: &Path, branch: &str, create: bool) -> AxonResult<String> {
    let clean = branch.trim();
    if clean.is_empty()
        || clean.contains("..")
        || clean.starts_with('-')
        || clean.chars().any(char::is_whitespace)
    {
        return Err(AxonError::InvalidInput(format!(
            "Invalid branch name: '{clean}'"
        )));
    }
    let canonical = canonicalize_root(root)?;
    let args: Vec<&str> = if create {
        vec!["checkout", "-b", clean]
    } else {
        vec!["checkout", clean]
    };
    let out = run_probe_command("git", &args, Some(&canonical), 12)?;
    if !out.success {
        return Err(AxonError::ProcessFailed(format!(
            "git checkout failed: {}",
            out.stderr.trim()
        )));
    }
    Ok(clean.to_string())
}

pub fn git_create_pr(root: &Path, title: &str, body: &str, base: Option<&str>) -> AxonResult<String> {
    let canonical = canonicalize_root(root)?;
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return Err(AxonError::InvalidInput("PR title cannot be empty.".to_string()));
    }
    let mut args = vec!["pr", "create", "--title", clean_title, "--body", body];
    if let Some(b) = base.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("--base");
        args.push(b);
    }
    let out = run_probe_command("gh", &args, Some(&canonical), 25)?;
    if !out.success {
        return Err(AxonError::ProcessFailed(format!(
            "gh pr create failed: {}",
            if !out.stderr.trim().is_empty() {
                out.stderr.trim()
            } else {
                out.stdout.trim()
            }
        )));
    }
    Ok(out.stdout.trim().to_string())
}

pub fn git_fetch_pr_diff(root: &Path, pr_ref: &str) -> AxonResult<GitPrInfo> {
    let canonical = canonicalize_root(root)?;
    let clean = pr_ref.trim();
    if clean.is_empty() {
        return Err(AxonError::InvalidInput("Enter a PR number or URL.".to_string()));
    }
    let view = run_probe_command(
        "gh",
        &["pr", "view", clean, "--json", "number,title,author,state,url"],
        Some(&canonical),
        20,
    )?;
    if !view.success {
        return Err(AxonError::ProcessFailed(format!(
            "gh pr view failed: {}",
            view.stderr.trim()
        )));
    }
    let meta: serde_json::Value = serde_json::from_str(view.stdout.trim())
        .map_err(|e| AxonError::ProcessFailed(format!("Invalid gh pr metadata: {e}")))?;
    let diff_out = run_probe_command("gh", &["pr", "diff", clean], Some(&canonical), 25)?;
    let diff = diff_out.stdout.chars().take(120_000).collect();

    Ok(GitPrInfo {
        number: meta.get("number").and_then(|v| v.as_u64()).unwrap_or(0),
        title: meta
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Pull Request")
            .to_string(),
        author: meta
            .pointer("/author/login")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown")
            .to_string(),
        state: meta
            .get("state")
            .and_then(|v| v.as_str())
            .unwrap_or("OPEN")
            .to_string(),
        url: meta
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or(clean)
            .to_string(),
        diff,
    })
}

/*
    Detect Spec-vs-Code drift by checking which Canvas nodes reference files
    that have uncommitted Git changes in the working tree.
*/
pub fn detect_canvas_node_drift(root: &Path, graph: &FlowGraph) -> AxonResult<Vec<NodeDriftBadge>> {
    let status = git_workspace_status(root)?;
    if !status.is_repo || status.changes.is_empty() {
        return Ok(Vec::new());
    }
    let changed_set: HashSet<String> = status
        .changes
        .iter()
        .map(|c| c.path.replace('\\', "/").to_ascii_lowercase())
        .collect();

    let mut badges = Vec::new();
    for node in &graph.nodes {
        let ctx = crate::compiler::resolve_effective_node_context(node, &graph.frames);
        let mut matched = Vec::new();
        for f in ctx.files {
            let norm = f.replace('\\', "/").to_ascii_lowercase();
            if changed_set.contains(&norm)
                || changed_set
                    .iter()
                    .any(|c| c.ends_with(&format!("/{norm}")) || norm.ends_with(&format!("/{c}")))
            {
                matched.push(f);
            }
        }
        if !matched.is_empty() {
            badges.push(NodeDriftBadge {
                node_id: node.id.clone(),
                changed_files: matched,
            });
        }
    }
    Ok(badges)
}

pub fn git_load_graph_at_head(root: &Path, workflow_id: Option<&str>) -> Option<FlowGraph> {
    let canonical = canonicalize_root(root).ok()?;
    let candidates: Vec<String> = match workflow_id {
        Some(wid) if !wid.trim().is_empty() => vec![
            format!("HEAD:.axonweft/workflows/{}.json", wid.trim()),
            "HEAD:.axonweft/graph.json".to_string(),
        ],
        _ => vec!["HEAD:.axonweft/graph.json".to_string()],
    };
    for rev in candidates {
        if let Ok(out) = run_probe_command("git", &["show", &rev], Some(&canonical), 6) {
            if out.success {
                if let Ok(wf) = serde_json::from_str::<crate::types::WorkflowCanvas>(&out.stdout) {
                    return Some(wf.graph);
                }
                if let Ok(graph) = serde_json::from_str::<FlowGraph>(&out.stdout) {
                    return Some(graph);
                }
            }
        }
    }
    None
}

pub fn git_head_sha(root: &Path) -> Option<String> {
    let canonical = canonicalize_root(root).ok()?;
    run_probe_command("git", &["rev-parse", "--short", "HEAD"], Some(&canonical), 5)
        .ok()
        .filter(|o| o.success)
        .map(|o| o.stdout.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn git_blame_context(root: &Path, rel_path: &str, max_entries: usize) -> AxonResult<Vec<String>> {
    let canonical = canonicalize_root(root)?;
    let normalized = rel_path.trim().replace('\\', "/");
    let cap = max_entries.clamp(1, 12).to_string();
    let out = run_probe_command(
        "git",
        &["log", "-n", &cap, "--pretty=format:%h %ad %s", "--date=short", "--", &normalized],
        Some(&canonical),
        8,
    );
    let Ok(res) = out else {
        return Ok(Vec::new());
    };
    if !res.success {
        return Ok(Vec::new());
    }
    Ok(res
        .stdout
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect())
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
