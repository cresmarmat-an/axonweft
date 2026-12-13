use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use crate::compiler::compile_graph;
use crate::error::{AxonError, AxonResult};
use crate::process::run_probe_command;
use crate::security::{app_config_dir, canonicalize_inside_root, canonicalize_root};
use crate::types::{
    ChatMessage, ChatSession, FlowGraph, GlobalConfig, ProjectConfig, RunRecord, SnapshotMeta,
    CURRENT_SCHEMA_VERSION,
};

const AXONWEFT_DIR: &str = ".axonweft";
const GRAPH_FILE: &str = "graph.json";
const PROJECT_FILE: &str = "project.json";
const CHAT_FILE: &str = "chat.jsonl";
const SESSIONS_FILE: &str = "sessions.json";
const SPEC_FILE: &str = "spec.md";
const RUNS_FILE: &str = "runs.jsonl";
const LOCK_FILE: &str = ".lock";
const SNAPSHOTS_DIR: &str = "snapshots";
const GLOBAL_CONFIG_FILE: &str = "config.json";

/*
    Atomically write bytes via a sibling temporary file, fsync to disk, and rename
    so crashes or power loss never produce truncated JSON or spec files.
*/
pub fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> AxonResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }

    let tmp_name = format!(
        ".{}.{}.tmp",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("axonweft"),
        Uuid::new_v4()
    );
    let tmp_path = path.with_file_name(tmp_name);

    let write_res = (|| -> AxonResult<()> {
        let mut file = File::create(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    #[cfg(windows)]
    {
        if path.exists() {
            let backup = path.with_file_name(format!(
                ".{}.{}.bak",
                path.file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("axonweft"),
                Uuid::new_v4()
            ));
            fs::rename(path, &backup)?;
            if let Err(err) = fs::rename(&tmp_path, path) {
                let _ = fs::rename(&backup, path);
                let _ = fs::remove_file(&tmp_path);
                return Err(err.into());
            }
            let _ = fs::remove_file(&backup);
            return Ok(());
        }
    }

    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }
    Ok(())
}

pub fn axonweft_dir(root: &Path) -> PathBuf {
    root.join(AXONWEFT_DIR)
}

pub fn ensure_axonweft_dir(root: &Path) -> AxonResult<PathBuf> {
    let canonical = canonicalize_root(root)?;
    let dir = axonweft_dir(&canonical);
    fs::create_dir_all(dir.join(SNAPSHOTS_DIR))?;
    Ok(dir)
}

pub fn load_global_config() -> AxonResult<GlobalConfig> {
    let path = app_config_dir()?.join(GLOBAL_CONFIG_FILE);
    if !path.exists() {
        return Ok(GlobalConfig::default());
    }
    let raw = fs::read_to_string(&path)?;
    let mut parsed: GlobalConfig = serde_json::from_str(&raw).unwrap_or_default();
    if parsed.schema_version != CURRENT_SCHEMA_VERSION {
        parsed.schema_version = CURRENT_SCHEMA_VERSION.to_string();
        let _ = save_global_config(&parsed);
    }
    Ok(parsed)
}

pub fn save_global_config(config: &GlobalConfig) -> AxonResult<()> {
    let path = app_config_dir()?.join(GLOBAL_CONFIG_FILE);
    let bytes = serde_json::to_vec_pretty(config)?;
    atomic_write_bytes(&path, &bytes)
}

pub fn record_recent_folder(root: &Path) -> AxonResult<GlobalConfig> {
    let canonical = canonicalize_root(root)?;
    let key = canonical.to_string_lossy().to_string();
    let mut config = load_global_config()?;
    config.recent_folders.retain(|existing| existing != &key);
    config.recent_folders.insert(0, key);
    config.recent_folders.truncate(10);
    save_global_config(&config)?;
    Ok(config)
}

pub fn load_graph(root: &Path) -> AxonResult<FlowGraph> {
    let dir = axonweft_dir(&canonicalize_root(root)?);
    let path = dir.join(GRAPH_FILE);
    if !path.exists() {
        return Ok(FlowGraph::default());
    }

    let raw = fs::read_to_string(&path)?;
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&raw) else {
        quarantine_corrupt_file(&dir, GRAPH_FILE, &raw);
        return Ok(FlowGraph::default());
    };
    let _ = migrate_json_if_needed(&dir, GRAPH_FILE, &mut value);
    match serde_json::from_value::<FlowGraph>(value) {
        Ok(graph) => Ok(graph),
        Err(_) => {
            quarantine_corrupt_file(&dir, GRAPH_FILE, &raw);
            Ok(FlowGraph::default())
        }
    }
}

pub fn save_graph(root: &Path, graph: &FlowGraph) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let bytes = serde_json::to_vec_pretty(graph)?;
    atomic_write_bytes(&dir.join(GRAPH_FILE), &bytes)?;

    let folder_name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace");
    let compiled = compile_graph(folder_name, graph);
    atomic_write_bytes(&dir.join(SPEC_FILE), compiled.markdown.as_bytes())?;
    Ok(())
}

pub fn load_project_config(root: &Path) -> AxonResult<ProjectConfig> {
    let dir = axonweft_dir(&canonicalize_root(root)?);
    let path = dir.join(PROJECT_FILE);
    if !path.exists() {
        return Ok(ProjectConfig::default());
    }

    let raw = fs::read_to_string(&path)?;
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&raw) else {
        quarantine_corrupt_file(&dir, PROJECT_FILE, &raw);
        return Ok(ProjectConfig::default());
    };
    let _ = migrate_json_if_needed(&dir, PROJECT_FILE, &mut value);
    match serde_json::from_value::<ProjectConfig>(value) {
        Ok(config) => Ok(config),
        Err(_) => {
            quarantine_corrupt_file(&dir, PROJECT_FILE, &raw);
            Ok(ProjectConfig::default())
        }
    }
}

fn quarantine_corrupt_file(axon_dir: &Path, filename: &str, raw: &str) {
    let backup_dir = axon_dir.join(SNAPSHOTS_DIR);
    let _ = fs::create_dir_all(&backup_dir);
    let backup_name = format!("corrupt-{}-{filename}.bak", Utc::now().timestamp());
    let _ = atomic_write_bytes(&backup_dir.join(backup_name), raw.as_bytes());
}

pub fn save_project_config(root: &Path, config: &ProjectConfig) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let bytes = serde_json::to_vec_pretty(config)?;
    atomic_write_bytes(&dir.join(PROJECT_FILE), &bytes)
}

fn migrate_json_if_needed(
    axon_dir: &Path,
    filename: &str,
    value: &mut serde_json::Value,
) -> AxonResult<()> {
    let existing_version = value
        .get("schemaVersion")
        .and_then(|v| v.as_str())
        .unwrap_or("0.0");

    if existing_version == CURRENT_SCHEMA_VERSION {
        return Ok(());
    }

    let backup_dir = axon_dir.join(SNAPSHOTS_DIR);
    fs::create_dir_all(&backup_dir)?;
    let backup_name = format!(
        "pre-migration-{}-{}-{filename}",
        existing_version.replace('.', "_"),
        Utc::now().timestamp()
    );
    let backup_bytes = serde_json::to_vec_pretty(value)?;
    let _ = atomic_write_bytes(&backup_dir.join(backup_name), &backup_bytes);

    if let Some(map) = value.as_object_mut() {
        map.insert(
            "schemaVersion".to_string(),
            serde_json::Value::String(CURRENT_SCHEMA_VERSION.to_string()),
        );
    }
    Ok(())
}

pub fn load_chat_messages(root: &Path) -> AxonResult<Vec<ChatMessage>> {
    let path = axonweft_dir(&canonicalize_root(root)?).join(CHAT_FILE);
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path)?;
    let mut messages = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(msg) = serde_json::from_str::<ChatMessage>(trimmed) {
            messages.push(msg);
        }
    }
    Ok(messages)
}

pub fn append_chat_message(root: &Path, message: &ChatMessage) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let path = dir.join(CHAT_FILE);
    let mut line = serde_json::to_string(message)?;
    line.push('\n');

    let mut file = OpenOptions::new().create(true).append(true).open(&path)?;
    file.write_all(line.as_bytes())?;
    file.flush()?;
    Ok(())
}

pub fn rewrite_chat_messages(root: &Path, messages: &[ChatMessage]) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let mut buf = String::new();
    for message in messages {
        buf.push_str(&serde_json::to_string(message)?);
        buf.push('\n');
    }
    atomic_write_bytes(&dir.join(CHAT_FILE), buf.as_bytes())
}

fn default_chat_session(
    messages: Vec<ChatMessage>,
    session_ids: std::collections::HashMap<String, String>,
) -> ChatSession {
    let now = Utc::now().to_rfc3339();
    ChatSession {
        id: format!("chat-{}", Uuid::new_v4()),
        title: "Chat 1".to_string(),
        created_at: now.clone(),
        updated_at: now,
        messages,
        session_ids,
        tagged_skills: Vec::new(),
        tagged_files: Vec::new(),
        tagged_node_ids: Vec::new(),
        context_used: 0,
        context_size: 0,
        session_input_tokens: 0,
        session_output_tokens: 0,
        session_cost_usd: 0.0,
        turns: 0,
        rate_limit_status: None,
        rate_limit_utilization: None,
        rate_limit_resets_at: None,
        rate_limit_type: None,
        five_hour_utilization: None,
        five_hour_resets_at: None,
        weekly_utilization: None,
        weekly_resets_at: None,
        last_provider: None,
        last_model: None,
    }
}

/*
    Load persisted multi-tab chat sessions from .axonweft/sessions.json,
    migrating any legacy chat.jsonl history into the first session cleanly.
*/
pub fn load_chat_sessions(root: &Path) -> AxonResult<Vec<ChatSession>> {
    let dir = axonweft_dir(&canonicalize_root(root)?);
    let path = dir.join(SESSIONS_FILE);
    if path.exists() {
        let raw = fs::read_to_string(&path)?;
        match serde_json::from_str::<Vec<ChatSession>>(&raw) {
            Ok(sessions) if !sessions.is_empty() => return Ok(sessions),
            Ok(_) => {}
            Err(_) => {
                quarantine_corrupt_file(&dir, SESSIONS_FILE, &raw);
            }
        }
    }

    let legacy_messages = load_chat_messages(root).unwrap_or_default();
    let legacy_ids = load_project_config(root)
        .map(|c| c.session_ids)
        .unwrap_or_default();
    Ok(vec![default_chat_session(legacy_messages, legacy_ids)])
}

pub fn save_chat_sessions(root: &Path, sessions: &[ChatSession]) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let bytes = serde_json::to_vec_pretty(sessions)?;
    atomic_write_bytes(&dir.join(SESSIONS_FILE), &bytes)?;
    if let Some(first) = sessions.first() {
        let _ = rewrite_chat_messages(root, &first.messages);
    }
    Ok(())
}

/*
    Reset the workspace to a clean empty graph and empty chat sessions while
    preserving snapshots and project provider settings.
*/
pub fn reset_workspace_clean(root: &Path) -> AxonResult<FlowGraph> {
    let empty = FlowGraph::default();
    save_graph(root, &empty)?;
    rewrite_chat_messages(root, &[])?;
    let fresh = vec![default_chat_session(Vec::new(), std::collections::HashMap::new())];
    save_chat_sessions(root, &fresh)?;
    let mut config = load_project_config(root)?;
    config.session_ids.clear();
    save_project_config(root, &config)?;
    Ok(empty)
}

pub fn load_run_records(root: &Path) -> AxonResult<Vec<RunRecord>> {
    let path = axonweft_dir(&canonicalize_root(root)?).join(RUNS_FILE);
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path)?;
    let mut runs = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(record) = serde_json::from_str::<RunRecord>(trimmed) {
            runs.push(record);
        }
    }
    runs.reverse();
    Ok(runs)
}

pub fn append_run_record(root: &Path, record: &RunRecord) -> AxonResult<()> {
    let dir = ensure_axonweft_dir(root)?;
    let path = dir.join(RUNS_FILE);
    let mut line = serde_json::to_string(record)?;
    line.push('\n');

    let mut file = OpenOptions::new().create(true).append(true).open(&path)?;
    file.write_all(line.as_bytes())?;
    file.flush()?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotPayload {
    meta: SnapshotMeta,
    graph: FlowGraph,
    #[serde(default)]
    backup_files: Vec<(String, String)>,
}

pub fn create_snapshot(root: &Path, label: &str, graph: &FlowGraph) -> AxonResult<SnapshotMeta> {
    let dir = ensure_axonweft_dir(root)?;
    let folder_name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace");
    let spec = compile_graph(folder_name, graph);
    let git_ref = capture_git_checkpoint(root);
    let backup_files = if git_ref.is_none() {
        capture_attached_file_backups(root, graph)
    } else {
        Vec::new()
    };

    let id = format!("snap-{}", Utc::now().format("%Y%m%d-%H%M%S-%3f"));
    let meta = SnapshotMeta {
        id: id.clone(),
        timestamp: Utc::now().to_rfc3339(),
        label: label.to_string(),
        spec_hash: spec.hash,
        node_count: graph.nodes.len(),
        git_ref,
    };

    let payload = SnapshotPayload {
        meta: meta.clone(),
        graph: graph.clone(),
        backup_files,
    };
    let bytes = serde_json::to_vec_pretty(&payload)?;
    atomic_write_bytes(&dir.join(SNAPSHOTS_DIR).join(format!("{id}.json")), &bytes)?;
    Ok(meta)
}

pub fn list_snapshots(root: &Path) -> AxonResult<Vec<SnapshotMeta>> {
    let snap_dir = axonweft_dir(&canonicalize_root(root)?).join(SNAPSHOTS_DIR);
    if !snap_dir.exists() {
        return Ok(Vec::new());
    }

    let mut items = Vec::new();
    for entry in fs::read_dir(snap_dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(payload) = serde_json::from_str::<SnapshotPayload>(&raw) {
                items.push(payload.meta);
            }
        }
    }
    items.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));
    Ok(items)
}

pub fn restore_snapshot(root: &Path, snapshot_id: &str) -> AxonResult<(FlowGraph, String)> {
    let snap_path = axonweft_dir(&canonicalize_root(root)?)
        .join(SNAPSHOTS_DIR)
        .join(format!("{snapshot_id}.json"));
    let safe_path = canonicalize_inside_root(root, &snap_path)?;
    if !safe_path.exists() {
        return Err(AxonError::NotFound(format!("Snapshot {snapshot_id}")));
    }

    let raw = fs::read_to_string(&safe_path)?;
    let payload: SnapshotPayload = serde_json::from_str(&raw)?;
    save_graph(root, &payload.graph)?;

    let mut note = format!("Restored graph checkpoint {}", payload.meta.id);
    if let Some(git_ref) = payload.meta.git_ref.as_deref() {
        let checkout = run_probe_command("git", &["checkout", git_ref, "--", "."], Some(root), 8);
        if checkout.is_ok_and(|out| out.success) {
            note.push_str(&format!(" and git working tree ({})", &git_ref[..git_ref.len().min(8)]));
        }
    } else if !payload.backup_files.is_empty() {
        let mut restored_files = 0usize;
        for (rel_path, content) in &payload.backup_files {
            if let Ok(target) = canonicalize_inside_root(root, Path::new(rel_path)) {
                if atomic_write_bytes(&target, content.as_bytes()).is_ok() {
                    restored_files += 1;
                }
            }
        }
        if restored_files > 0 {
            note.push_str(&format!(" and {restored_files} backed-up files"));
        }
    }

    Ok((payload.graph, note))
}

fn capture_git_checkpoint(root: &Path) -> Option<String> {
    let is_repo = run_probe_command("git", &["rev-parse", "--is-inside-work-tree"], Some(root), 4)
        .ok()
        .is_some_and(|out| out.success && out.stdout.trim() == "true");
    if !is_repo {
        return None;
    }

    if let Ok(stash_out) = run_probe_command("git", &["stash", "create"], Some(root), 5) {
        let trimmed = stash_out.stdout.trim();
        if stash_out.success && !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }

    run_probe_command("git", &["rev-parse", "HEAD"], Some(root), 4)
        .ok()
        .filter(|out| out.success && !out.stdout.trim().is_empty())
        .map(|out| out.stdout.trim().to_string())
}

fn capture_attached_file_backups(root: &Path, graph: &FlowGraph) -> Vec<(String, String)> {
    let mut backups = Vec::new();
    let mut seen = HashSet::new();
    for node in &graph.nodes {
        let Some(rel) = node.file.as_deref().filter(|s| !s.trim().is_empty()) else {
            continue;
        };
        if !seen.insert(rel.to_string()) {
            continue;
        }
        if let Ok(abs) = canonicalize_inside_root(root, Path::new(rel)) {
            if let Ok(meta) = fs::metadata(&abs) {
                if meta.len() <= 256 * 1024 {
                    if let Ok(content) = fs::read_to_string(&abs) {
                        backups.push((rel.to_string(), content));
                    }
                }
            }
        }
    }
    backups
}

pub fn detect_git_branch(root: &Path) -> Option<String> {
    let out = run_probe_command("git", &["rev-parse", "--abbrev-ref", "HEAD"], Some(root), 4).ok()?;
    if !out.success {
        return None;
    }
    let branch = out.stdout.trim();
    if branch.is_empty() {
        None
    } else {
        Some(branch.to_string())
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct LockMetadata {
    pid: u32,
    acquired_at: String,
}

/*
    Per-workspace run lock combining an in-process mutex set with an on-disk
    .axonweft/.lock PID file so concurrent runs cannot collide across windows.
*/
pub struct RunLockManager {
    active_roots: Mutex<HashSet<PathBuf>>,
}

impl Default for RunLockManager {
    fn default() -> Self {
        Self {
            active_roots: Mutex::new(HashSet::new()),
        }
    }
}

pub struct RunLockGuard<'a> {
    manager: &'a RunLockManager,
    root: PathBuf,
    lock_file: PathBuf,
}

impl Drop for RunLockGuard<'_> {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.lock_file);
        if let Ok(mut guard) = self.manager.active_roots.lock() {
            guard.remove(&self.root);
        }
    }
}

impl RunLockManager {
    pub fn acquire<'a>(&'a self, root: &Path) -> AxonResult<RunLockGuard<'a>> {
        let canonical = canonicalize_root(root)?;
        let dir = ensure_axonweft_dir(&canonical)?;
        let lock_file = dir.join(LOCK_FILE);

        let mut active = self
            .active_roots
            .lock()
            .map_err(|_| AxonError::RunLocked("Lock manager poisoned".to_string()))?;

        if active.contains(&canonical) {
            return Err(AxonError::RunLocked(canonical.display().to_string()));
        }

        if lock_file.exists() {
            let stale = is_lock_file_stale(&lock_file);
            if !stale {
                return Err(AxonError::RunLocked(canonical.display().to_string()));
            }
            let _ = fs::remove_file(&lock_file);
        }

        let meta = LockMetadata {
            pid: std::process::id(),
            acquired_at: Utc::now().to_rfc3339(),
        };
        let bytes = serde_json::to_vec(&meta)?;
        atomic_write_bytes(&lock_file, &bytes)?;

        active.insert(canonical.clone());
        Ok(RunLockGuard {
            manager: self,
            root: canonical,
            lock_file,
        })
    }
}

fn is_lock_file_stale(lock_file: &Path) -> bool {
    let Ok(raw) = fs::read_to_string(lock_file) else {
        return true;
    };
    let Ok(meta) = serde_json::from_str::<LockMetadata>(&raw) else {
        return true;
    };
    if meta.pid == std::process::id() {
        return false;
    }
    !is_process_alive(meta.pid)
}

#[cfg(windows)]
fn is_process_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, STILL_ACTIVE};
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return false;
        }
        let mut exit_code: u32 = 0;
        let ok = GetExitCodeProcess(handle, &mut exit_code);
        CloseHandle(handle);
        ok != 0 && exit_code == STILL_ACTIVE as u32
    }
}

#[cfg(not(windows))]
fn is_process_alive(_pid: u32) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn atomic_write_and_graph_roundtrip() {
        let dir = tempdir().expect("tempdir");
        let graph = FlowGraph::starter_template();
        save_graph(dir.path(), &graph).expect("save graph");

        let loaded = load_graph(dir.path()).expect("load graph");
        assert_eq!(loaded.nodes.len(), graph.nodes.len());
        assert!(dir.path().join(".axonweft/spec.md").exists());
    }

    #[test]
    fn migrates_legacy_schema_version_with_backup() {
        let dir = tempdir().expect("tempdir");
        let axon = ensure_axonweft_dir(dir.path()).expect("dir");
        let legacy = serde_json::json!({
            "schemaVersion": "0.9",
            "nodes": [],
            "edges": []
        });
        atomic_write_bytes(
            &axon.join(GRAPH_FILE),
            serde_json::to_vec(&legacy).expect("json").as_slice(),
        )
        .expect("write legacy");

        let migrated = load_graph(dir.path()).expect("load migrated");
        assert_eq!(migrated.schema_version, CURRENT_SCHEMA_VERSION);
        let backups: Vec<_> = fs::read_dir(axon.join(SNAPSHOTS_DIR))
            .expect("snapshots")
            .collect();
        assert!(!backups.is_empty());
    }

    #[test]
    fn run_lock_prevents_concurrent_runs_and_releases_on_drop() {
        let dir = tempdir().expect("tempdir");
        let manager = RunLockManager::default();

        let guard = manager.acquire(dir.path()).expect("acquire first lock");
        let second = manager.acquire(dir.path());
        assert!(matches!(second, Err(AxonError::RunLocked(_))));
        drop(guard);

        let third = manager.acquire(dir.path());
        assert!(third.is_ok());
    }

    #[test]
    fn snapshot_create_and_restore_roundtrip() {
        let dir = tempdir().expect("tempdir");
        let graph = FlowGraph::starter_template();
        let meta = create_snapshot(dir.path(), "pre-run", &graph).expect("snapshot");
        let listed = list_snapshots(dir.path()).expect("list");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, meta.id);

        let (restored, _) = restore_snapshot(dir.path(), &meta.id).expect("restore");
        assert_eq!(restored.nodes.len(), graph.nodes.len());
    }

    #[test]
    fn migrates_legacy_chat_and_roundtrips_multi_sessions() {
        let dir = tempdir().expect("tempdir");
        let msg = ChatMessage {
            id: "m1".to_string(),
            timestamp: "2026-01-01T00:00:00Z".to_string(),
            role: "user".to_string(),
            text: "legacy hello".to_string(),
            meta: None,
            scope_node_title: None,
            attachments: Vec::new(),
            thinking_text: None,
            activity_summary: None,
            activity_steps: Vec::new(),
            duration_ms: None,
            diff: None,
            flow_patch: None,
        };
        append_chat_message(dir.path(), &msg).expect("append");

        let migrated = load_chat_sessions(dir.path()).expect("migrate");
        assert_eq!(migrated.len(), 1);
        assert_eq!(migrated[0].messages.len(), 1);
        assert_eq!(migrated[0].messages[0].text, "legacy hello");

        let mut second = default_chat_session(Vec::new(), std::collections::HashMap::new());
        second.title = "Refactor Auth".to_string();
        second.tagged_skills.push("claude:clean-ui".to_string());
        let both = vec![migrated[0].clone(), second];
        save_chat_sessions(dir.path(), &both).expect("save sessions");

        let reloaded = load_chat_sessions(dir.path()).expect("reload");
        assert_eq!(reloaded.len(), 2);
        assert_eq!(reloaded[1].title, "Refactor Auth");
        assert_eq!(reloaded[1].tagged_skills, vec!["claude:clean-ui"]);
    }

    #[test]
    fn global_config_deserializes_legacy_json_with_default_appearance_and_roundtrips() {
        let legacy_json = serde_json::json!({
            "schemaVersion": CURRENT_SCHEMA_VERSION,
            "recentFolders": ["C:\\demo"],
            "enabledProviders": { "claude": true },
            "customBinaryPaths": {},
            "customClis": [],
            "directApiVendor": "anthropic",
            "directApiModel": "claude-sonnet-5-5",
            "directApiBaseUrl": null,
            "updateChannel": "stable",
            "layoutJson": null
        });
        let mut parsed: GlobalConfig =
            serde_json::from_value(legacy_json).expect("legacy global config should deserialize");
        assert_eq!(parsed.recent_folders, vec!["C:\\demo"]);
        assert_eq!(parsed.appearance, crate::types::AppearanceConfig::default());

        parsed.appearance.theme = "daylight".to_string();
        parsed.appearance.accent_color = "indigo".to_string();
        parsed.appearance.zoom_pct = 120;
        parsed.appearance.ui_font_size = 14;
        parsed.appearance.editor_font_size = 15;
        parsed.appearance.terminal_cursor_blink = false;

        let encoded = serde_json::to_string(&parsed).expect("serialize global config");
        let roundtrip: GlobalConfig =
            serde_json::from_str(&encoded).expect("deserialize roundtrip global config");
        assert_eq!(roundtrip.appearance, parsed.appearance);
    }
}
