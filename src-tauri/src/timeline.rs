use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;
use chrono::Utc;
use sha2::{Digest, Sha256};
use uuid::Uuid;
use crate::error::{AxonError, AxonResult};
use crate::security::{app_config_dir, canonicalize_root};
use crate::storage::{
    atomic_write_bytes, axonweft_dir, create_turn_checkpoint, ensure_axonweft_dir, load_graph,
    load_run_records, restore_turn_checkpoint,
};
use crate::types::{
    GlobalConfig, MissionRecord, RunManifest, TelemetryProviderRollup, TelemetryRecord,
    TelemetrySummary, TimelineEntry, TurnRevertResult, WebhookConfig,
};

const TIMELINE_FILE: &str = "timeline.json";
const MANIFESTS_DIR: &str = "manifests";
const MISSIONS_FILE: &str = "missions.json";
const TELEMETRY_FILE: &str = "telemetry.jsonl";
const MAX_TIMELINE_ENTRIES: usize = 40;

/*
    Non-Git Workspace Timeline ("Time Machine"): records lightweight content-
    deduplicated workspace snapshots so even folders outside Git can rewind to
    any previous point cleanly.
*/
pub fn create_timeline_entry(root: &Path, label: &str) -> AxonResult<TimelineEntry> {
    let canonical = canonicalize_root(root)?;
    let _ = ensure_axonweft_dir(&canonical)?;
    let graph = load_graph(&canonical).unwrap_or_default();
    let cp_id = create_turn_checkpoint(&canonical, &graph)?;

    let files = crate::files::list_workspace_files(&canonical, None).unwrap_or_default();
    let file_count = files.iter().filter(|f| !f.is_dir && !f.is_axonweft).count();

    let entry = TimelineEntry {
        id: cp_id,
        timestamp: Utc::now().to_rfc3339(),
        label: if label.trim().is_empty() {
            "Workspace Checkpoint".to_string()
        } else {
            label.trim().chars().take(80).collect()
        },
        file_count,
        total_bytes: 0,
    };

    let mut list = list_timeline_entries(&canonical)?;
    list.insert(0, entry.clone());
    if list.len() > MAX_TIMELINE_ENTRIES {
        list.truncate(MAX_TIMELINE_ENTRIES);
    }
    let bytes = serde_json::to_vec_pretty(&list)?;
    atomic_write_bytes(&axonweft_dir(&canonical).join(TIMELINE_FILE), &bytes)?;
    Ok(entry)
}

pub fn list_timeline_entries(root: &Path) -> AxonResult<Vec<TimelineEntry>> {
    let canonical = canonicalize_root(root)?;
    let path = axonweft_dir(&canonical).join(TIMELINE_FILE);
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(path)?;
    Ok(serde_json::from_str::<Vec<TimelineEntry>>(&raw).unwrap_or_default())
}

pub fn restore_timeline_entry(root: &Path, entry_id: &str) -> AxonResult<TurnRevertResult> {
    let canonical = canonicalize_root(root)?;
    restore_turn_checkpoint(&canonical, entry_id)
}

/*
    Cryptographic Run Manifests: write and load `.axonweft/manifests/<runId>.json`
    with SHA-256 tamper-evident hash over node steps, git refs, and outputs.
*/
pub fn save_run_manifest(root: &Path, mut manifest: RunManifest) -> AxonResult<RunManifest> {
    let canonical = canonicalize_root(root)?;
    let _ = ensure_axonweft_dir(&canonical)?;
    let dir = axonweft_dir(&canonical).join(MANIFESTS_DIR);
    fs::create_dir_all(&dir)?;

    manifest.manifest_sha256.clear();
    let payload_for_hash = serde_json::to_vec(&manifest)?;
    let mut hasher = Sha256::new();
    hasher.update(&payload_for_hash);
    manifest.manifest_sha256 = hex::encode(hasher.finalize());

    let safe_id: String = manifest
        .run_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let bytes = serde_json::to_vec_pretty(&manifest)?;
    atomic_write_bytes(&dir.join(format!("{safe_id}.json")), &bytes)?;
    Ok(manifest)
}

pub fn list_run_manifests(root: &Path) -> AxonResult<Vec<RunManifest>> {
    let canonical = canonicalize_root(root)?;
    let dir = axonweft_dir(&canonical).join(MANIFESTS_DIR);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in fs::read_dir(dir)?.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) == Some("json") {
            if let Ok(raw) = fs::read_to_string(&p) {
                if let Ok(m) = serde_json::from_str::<RunManifest>(&raw) {
                    out.push(m);
                }
            }
        }
    }
    out.sort_by(|a, b| b.started_at.cmp(&a.started_at));
    out.truncate(50);
    Ok(out)
}

/*
    Estimate USD cost per turn from model family pricing heuristics (local_ai
    always estimates $0.00).
*/
pub fn estimate_turn_cost_usd(provider: &str, model: &str, input_tokens: u64, output_tokens: u64) -> f64 {
    if provider == "local_ai" {
        return 0.0;
    }
    let lower = model.to_ascii_lowercase();
    let (in_per_m, out_per_m) = if lower.contains("opus") {
        (15.0, 75.0)
    } else if lower.contains("sonnet") {
        (3.0, 15.0)
    } else if lower.contains("haiku") || lower.contains("mini") || lower.contains("flash") {
        (0.25, 1.25)
    } else if lower.contains("deepseek") {
        (0.27, 1.10)
    } else if lower.contains("gpt-5") || lower.contains("gpt-4") || lower.contains("codex") || lower.contains("o3") {
        (2.50, 10.0)
    } else if lower.contains("gemini") {
        (1.25, 5.0)
    } else {
        (1.0, 4.0)
    };
    let cost = ((input_tokens as f64) / 1_000_000.0) * in_per_m
        + ((output_tokens as f64) / 1_000_000.0) * out_per_m;
    (cost * 10_000.0).round() / 10_000.0
}

pub fn record_telemetry(rec: TelemetryRecord) {
    let Ok(dir) = app_config_dir() else {
        return;
    };
    let path = dir.join(TELEMETRY_FILE);
    if let Ok(line) = serde_json::to_string(&rec) {
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
            let _ = writeln!(f, "{line}");
        }
    }
}

pub fn get_telemetry_summary() -> AxonResult<TelemetrySummary> {
    let path = app_config_dir()?.join(TELEMETRY_FILE);
    if !path.is_file() {
        return Ok(TelemetrySummary {
            total_runs: 0,
            total_tokens: 0,
            total_estimated_cost_usd: 0.0,
            success_rate_pct: 100.0,
            by_provider: Vec::new(),
            recent: Vec::new(),
        });
    }
    let raw = fs::read_to_string(path)?;
    let mut all = Vec::new();
    for line in raw.lines() {
        if let Ok(rec) = serde_json::from_str::<TelemetryRecord>(line.trim()) {
            all.push(rec);
        }
    }

    let total_runs = all.len();
    let mut total_tokens = 0u64;
    let mut total_cost = 0.0_f64;
    let mut successes = 0usize;
    let mut map: HashMap<String, (usize, u64, f64, u64)> = HashMap::new();

    for r in &all {
        let tok = r.input_tokens.saturating_add(r.output_tokens);
        total_tokens = total_tokens.saturating_add(tok);
        total_cost += r.estimated_cost_usd;
        if r.success {
            successes += 1;
        }
        let e = map.entry(r.provider.clone()).or_insert((0, 0, 0.0, 0));
        e.0 += 1;
        e.1 = e.1.saturating_add(tok);
        e.2 += r.estimated_cost_usd;
        e.3 = e.3.saturating_add(r.duration_ms);
    }

    let mut by_provider: Vec<TelemetryProviderRollup> = map
        .into_iter()
        .map(|(provider, (runs, tokens, cost, dur))| TelemetryProviderRollup {
            provider,
            runs,
            tokens,
            estimated_cost_usd: (cost * 10_000.0).round() / 10_000.0,
            avg_duration_ms: if runs > 0 { dur / (runs as u64) } else { 0 },
        })
        .collect();
    by_provider.sort_by(|a, b| b.tokens.cmp(&a.tokens));

    let success_rate_pct = if total_runs > 0 {
        ((successes as f64) / (total_runs as f64) * 1000.0).round() / 10.0
    } else {
        100.0
    };

    all.reverse();
    all.truncate(40);

    Ok(TelemetrySummary {
        total_runs,
        total_tokens,
        total_estimated_cost_usd: (total_cost * 10_000.0).round() / 10_000.0,
        success_rate_pct,
        by_provider,
        recent: all,
    })
}

/*
    Tamper-Evident Audit Bundle Export: writes a complete Markdown + JSON
    report of runs, cryptographic manifests, git status, and timeline entries.
*/
pub fn export_audit_bundle(root: &Path, destination: &Path) -> AxonResult<String> {
    let canonical = canonicalize_root(root)?;
    let runs = load_run_records(&canonical).unwrap_or_default();
    let manifests = list_run_manifests(&canonical).unwrap_or_default();
    let timeline = list_timeline_entries(&canonical).unwrap_or_default();
    let git = crate::git::git_workspace_status(&canonical).ok();
    let telemetry = get_telemetry_summary().ok();

    let mut report = String::new();
    report.push_str(&format!("# Axonweft Compliance & Audit Bundle\n\n"));
    report.push_str(&format!("- Workspace: `{}`\n", canonical.display()));
    report.push_str(&format!("- Exported At: `{}`\n", Utc::now().to_rfc3339()));
    if let Some(ref g) = git {
        report.push_str(&format!(
            "- Git Branch: `{}` ({} uncommitted changes)\n",
            g.branch.as_deref().unwrap_or("none"),
            g.changes.len()
        ));
    }
    if let Some(ref t) = telemetry {
        report.push_str(&format!(
            "- Telemetry Totals: {} runs, {} tokens, est. ${:.4}\n",
            t.total_runs, t.total_tokens, t.total_estimated_cost_usd
        ));
    }
    report.push_str("\n## Cryptographic Run Manifests\n\n");
    for m in manifests.iter().take(25) {
        report.push_str(&format!(
            "- **{}** (`{}`) | status={} | spec=`{}` | sha256=`{}` | {} nodes | ${:.4}\n",
            m.workflow_name,
            m.run_id,
            m.status,
            m.spec_hash,
            &m.manifest_sha256[..m.manifest_sha256.len().min(16)],
            m.nodes.len(),
            m.total_estimated_cost_usd
        ));
    }
    report.push_str("\n## Recent Run Records\n\n");
    for r in runs.iter().rev().take(30) {
        report.push_str(&format!(
            "- [{}] `{}` `{}` status={} backend=`{}` spec=`{}`\n",
            r.timestamp, r.id, r.kind, r.status, r.backend_label, r.spec_hash
        ));
    }
    report.push_str("\n## Workspace Timeline Checkpoints\n\n");
    for item in timeline.iter().take(20) {
        report.push_str(&format!(
            "- [{}] `{}` {} ({} files)\n",
            item.timestamp, item.id, item.label, item.file_count
        ));
    }

    let mut hasher = Sha256::new();
    hasher.update(report.as_bytes());
    let bundle_hash = hex::encode(hasher.finalize());
    report.push_str(&format!("\n---\nBundle SHA-256: `{bundle_hash}`\n"));

    atomic_write_bytes(destination, report.as_bytes())?;
    Ok(destination.display().to_string())
}

/*
    Away-From-Desk Webhook Alerts: posts cleanly formatted notifications to
    Discord, Slack, or generic JSON webhook URLs when enabled and allowed.
*/
pub async fn send_webhook_notification(
    global: &GlobalConfig,
    title: &str,
    message: &str,
) -> AxonResult<()> {
    let cfg: &WebhookConfig = &global.webhook;
    if !cfg.enabled || cfg.url.trim().is_empty() {
        return Ok(());
    }
    if global.privacy.air_gapped_mode {
        return Err(AxonError::InvalidInput(
            "Webhook blocked while Air-Gapped mode is enabled.".to_string(),
        ));
    }
    let url = cfg.url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://127.0.0.1") || url.starts_with("http://localhost")) {
        return Err(AxonError::InvalidInput(
            "Webhook URL must use https:// (or localhost).".to_string(),
        ));
    }

    let formatted = format!("**Axonweft · {title}**\n{message}");
    let payload = if url.contains("discord.com/api/webhooks") || url.contains("discordapp.com/api/webhooks") {
        serde_json::json!({ "content": formatted })
    } else if url.contains("hooks.slack.com") {
        serde_json::json!({ "text": format!("*Axonweft · {title}*\n{message}") })
    } else {
        serde_json::json!({
            "source": "axonweft",
            "title": title,
            "message": message,
            "timestamp": Utc::now().to_rfc3339()
        })
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| AxonError::Http(e.to_string()))?;
    let resp = client
        .post(url)
        .json(&payload)
        .send()
        .await
        .map_err(|e| AxonError::Http(e.to_string()))?;
    if !resp.status().is_success() {
        return Err(AxonError::Http(format!("Webhook returned HTTP {}", resp.status())));
    }
    Ok(())
}

/*
    Persistent Autonomous Missions store (`.axonweft/missions.json`).
*/
fn missions_path(root: &Path) -> PathBuf {
    axonweft_dir(root).join(MISSIONS_FILE)
}

pub fn list_missions(root: &Path) -> AxonResult<Vec<MissionRecord>> {
    let canonical = canonicalize_root(root)?;
    let path = missions_path(&canonical);
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(path)?;
    Ok(serde_json::from_str::<Vec<MissionRecord>>(&raw).unwrap_or_default())
}

pub fn upsert_mission(root: &Path, mut mission: MissionRecord) -> AxonResult<MissionRecord> {
    let canonical = canonicalize_root(root)?;
    let _ = ensure_axonweft_dir(&canonical)?;
    if mission.id.trim().is_empty() {
        mission.id = format!("msn-{}", &Uuid::new_v4().simple().to_string()[..8]);
    }
    let now = Utc::now().to_rfc3339();
    if mission.created_at.is_empty() {
        mission.created_at = now.clone();
    }
    mission.updated_at = now;

    let mut list = list_missions(&canonical)?;
    if let Some(pos) = list.iter().position(|m| m.id == mission.id) {
        list[pos] = mission.clone();
    } else {
        list.insert(0, mission.clone());
    }
    list.truncate(40);
    let bytes = serde_json::to_vec_pretty(&list)?;
    atomic_write_bytes(&missions_path(&canonical), &bytes)?;
    Ok(mission)
}

pub fn delete_mission(root: &Path, mission_id: &str) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let mut list = list_missions(&canonical)?;
    list.retain(|m| m.id != mission_id);
    let bytes = serde_json::to_vec_pretty(&list)?;
    atomic_write_bytes(&missions_path(&canonical), &bytes)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn saves_manifest_with_sha256_and_exports_audit_bundle() {
        let dir = tempdir().expect("tempdir");
        let m = RunManifest {
            run_id: "run-01".to_string(),
            workflow_id: "wf-1".to_string(),
            workflow_name: "Main Flow".to_string(),
            started_at: Utc::now().to_rfc3339(),
            completed_at: Utc::now().to_rfc3339(),
            spec_hash: "sha256:abcdef123456".to_string(),
            git_head_before: Some("1234abc".to_string()),
            git_head_after: Some("5678def".to_string()),
            status: "success".to_string(),
            total_duration_ms: 1200,
            total_estimated_tokens: 450,
            total_estimated_cost_usd: 0.002,
            nodes: Vec::new(),
            manifest_sha256: String::new(),
        };
        let saved = save_run_manifest(dir.path(), m).expect("save manifest");
        assert_eq!(saved.manifest_sha256.len(), 64);

        let bundle_path = dir.path().join("audit.md");
        export_audit_bundle(dir.path(), &bundle_path).expect("export");
        let content = fs::read_to_string(bundle_path).expect("read");
        assert!(content.contains("Main Flow"));
        assert!(content.contains("Bundle SHA-256"));
    }
}
