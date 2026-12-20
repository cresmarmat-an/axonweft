use std::fs;
use std::path::{Path, PathBuf};
use chrono::Utc;
use uuid::Uuid;
use crate::error::AxonResult;
use crate::security::canonicalize_root;
use crate::storage::{atomic_write_bytes, axonweft_dir, ensure_axonweft_dir};
use crate::types::{
    MemoryDecision, MemoryTaskItem, MemoryTurnDigest, ProjectMemory, CURRENT_SCHEMA_VERSION,
};

const MEMORY_DIR: &str = "memory";
const MEMORY_JSON_FILE: &str = "project_memory.json";
const MEMORY_MD_FILE: &str = "MEMORY.md";
const MAX_RECENT_TURNS: usize = 30;
const MAX_DECISIONS: usize = 40;
const MAX_TASKS: usize = 80;

fn memory_dir(root: &Path) -> PathBuf {
    axonweft_dir(root).join(MEMORY_DIR)
}

/*
    Load the workspace's persistent one-project memory store from
    .axonweft/memory/project_memory.json, initializing an empty structured
    memory record when the project does not have one yet.
*/
pub fn load_or_init_project_memory(root: &Path) -> AxonResult<ProjectMemory> {
    let canonical = canonicalize_root(root)?;
    let path = memory_dir(&canonical).join(MEMORY_JSON_FILE);
    if !path.exists() {
        let mut init = ProjectMemory::default();
        init.updated_at = Utc::now().to_rfc3339();
        return Ok(init);
    }

    let raw = fs::read_to_string(&path)?;
    match serde_json::from_str::<ProjectMemory>(&raw) {
        Ok(mut parsed) => {
            if parsed.schema_version.is_empty() {
                parsed.schema_version = CURRENT_SCHEMA_VERSION.to_string();
            }
            Ok(parsed)
        }
        Err(_) => {
            let mut init = ProjectMemory::default();
            init.updated_at = Utc::now().to_rfc3339();
            Ok(init)
        }
    }
}

/*
    Atomically persist project memory to both .axonweft/memory/project_memory.json
    and human-readable .axonweft/memory/MEMORY.md so every CLI, model, and session
    shares consistent project state and progress.
*/
pub fn save_project_memory(root: &Path, memory: &ProjectMemory) -> AxonResult<ProjectMemory> {
    let canonical = canonicalize_root(root)?;
    let _ = ensure_axonweft_dir(&canonical)?;
    let dir = memory_dir(&canonical);
    fs::create_dir_all(&dir)?;

    let mut clean = memory.clone();
    clean.schema_version = CURRENT_SCHEMA_VERSION.to_string();
    clean.updated_at = Utc::now().to_rfc3339();
    clean.overview = clean.overview.trim().chars().take(4000).collect();
    clean.conventions = clean
        .conventions
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(40)
        .collect();
    if clean.tasks.len() > MAX_TASKS {
        clean.tasks.truncate(MAX_TASKS);
    }
    if clean.decisions.len() > MAX_DECISIONS {
        let keep_from = clean.decisions.len().saturating_sub(MAX_DECISIONS);
        clean.decisions = clean.decisions.split_off(keep_from);
    }
    if clean.recent_turns.len() > MAX_RECENT_TURNS {
        let keep_from = clean.recent_turns.len().saturating_sub(MAX_RECENT_TURNS);
        clean.recent_turns = clean.recent_turns.split_off(keep_from);
    }

    let json_bytes = serde_json::to_vec_pretty(&clean)?;
    atomic_write_bytes(&dir.join(MEMORY_JSON_FILE), &json_bytes)?;

    let md = render_memory_markdown(&clean);
    atomic_write_bytes(&dir.join(MEMORY_MD_FILE), md.as_bytes())?;

    Ok(clean)
}

pub fn record_turn_in_memory(root: &Path, mut digest: MemoryTurnDigest) -> AxonResult<ProjectMemory> {
    let mut mem = load_or_init_project_memory(root)?;
    if digest.id.trim().is_empty() {
        digest.id = format!("turn-{}", Uuid::new_v4().simple());
    }
    if digest.timestamp.trim().is_empty() {
        digest.timestamp = Utc::now().to_rfc3339();
    }
    digest.summary = digest
        .summary
        .trim()
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(360)
        .collect();
    digest.touched_files.truncate(16);

    mem.recent_turns.push(digest);
    save_project_memory(root, &mem)
}

/*
    Apply a structured mutation from the axonweft_memory_update MCP tool so any
    connected agent CLI can keep project overview, conventions, shared tasks,
    and technical decisions synchronized in real time.
*/
pub fn apply_mcp_memory_mutation(
    root: &Path,
    args: &serde_json::Value,
) -> AxonResult<ProjectMemory> {
    let mut mem = load_or_init_project_memory(root)?;
    let now = Utc::now().to_rfc3339();
    let author_model = args
        .get("authorModel")
        .or_else(|| args.get("author_model"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);

    if let Some(overview) = args.get("overview").and_then(|v| v.as_str()) {
        mem.overview = overview.trim().to_string();
    }

    if let Some(arr) = args.get("conventions").and_then(|v| v.as_array()) {
        let replace = args
            .get("replaceConventions")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if replace {
            mem.conventions.clear();
        }
        for item in arr {
            if let Some(text) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                if !mem.conventions.iter().any(|c| c.eq_ignore_ascii_case(text)) {
                    mem.conventions.push(text.to_string());
                }
            }
        }
    }

    if let Some(add_conv) = args.get("addConvention").and_then(|v| v.as_str()) {
        let trimmed = add_conv.trim();
        if !trimmed.is_empty() && !mem.conventions.iter().any(|c| c.eq_ignore_ascii_case(trimmed)) {
            mem.conventions.push(trimmed.to_string());
        }
    }

    if let Some(tasks_val) = args.get("tasks").and_then(|v| v.as_array()) {
        for item in tasks_val {
            let Some(title) = item
                .get("title")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let raw_status = item
                .get("status")
                .and_then(|v| v.as_str())
                .unwrap_or("pending")
                .trim()
                .to_ascii_lowercase();
            let status = match raw_status.as_str() {
                "done" | "completed" => "done",
                "in_progress" | "in-progress" | "active" => "in_progress",
                _ => "pending",
            }
            .to_string();
            let id_opt = item
                .get("id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let owner = item
                .get("ownerModel")
                .or_else(|| item.get("owner_model"))
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .or_else(|| author_model.clone());

            if let Some(existing) = mem.tasks.iter_mut().find(|t| {
                id_opt.is_some_and(|id| t.id == id) || t.title.eq_ignore_ascii_case(title)
            }) {
                existing.title = title.to_string();
                existing.status = status;
                if owner.is_some() {
                    existing.owner_model = owner;
                }
                existing.updated_at = now.clone();
            } else {
                mem.tasks.push(MemoryTaskItem {
                    id: id_opt
                        .map(String::from)
                        .unwrap_or_else(|| format!("task-{}", &Uuid::new_v4().simple().to_string()[..8])),
                    title: title.to_string(),
                    status,
                    owner_model: owner,
                    updated_at: now.clone(),
                });
            }
        }
    }

    if let Some(dec) = args.get("decision").and_then(|v| v.as_object()) {
        if let Some(summary) = dec
            .get("summary")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let rationale = dec
                .get("rationale")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            mem.decisions.push(MemoryDecision {
                id: format!("dec-{}", &Uuid::new_v4().simple().to_string()[..8]),
                summary: summary.to_string(),
                rationale,
                author_model: author_model.clone(),
                timestamp: now.clone(),
            });
        }
    }

    if let Some(note) = args
        .get("note")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        mem.decisions.push(MemoryDecision {
            id: format!("dec-{}", &Uuid::new_v4().simple().to_string()[..8]),
            summary: note.to_string(),
            rationale: String::new(),
            author_model,
            timestamp: now,
        });
    }

    save_project_memory(root, &mem)
}

/*
    Build a concise structured prompt briefing from shared project memory so
    every CLI, model, subagent, and session has full awareness of the project's
    goals, rules, task progress, decisions, and recent cross-model turns.
*/
pub fn build_project_memory_prompt_block(memory: &ProjectMemory) -> String {
    let has_content = !memory.overview.trim().is_empty()
        || !memory.conventions.is_empty()
        || !memory.tasks.is_empty()
        || !memory.decisions.is_empty()
        || !memory.recent_turns.is_empty();

    if !has_content {
        return String::new();
    }

    let mut out = String::from(
        "## Shared Project Memory (.axonweft/memory/MEMORY.md)\nAll sessions, CLIs, and subagents in this workspace share this living memory:\n",
    );

    if !memory.overview.trim().is_empty() {
        out.push_str("\n### Project Overview\n");
        out.push_str(memory.overview.trim());
        out.push('\n');
    }

    if !memory.conventions.is_empty() {
        out.push_str("\n### Conventions & Rules\n");
        for rule in memory.conventions.iter().take(15) {
            out.push_str(&format!("- {rule}\n"));
        }
    }

    if !memory.tasks.is_empty() {
        out.push_str("\n### Shared Project Tasks\n");
        for task in memory.tasks.iter().take(20) {
            let mark = match task.status.as_str() {
                "done" => "[x]",
                "in_progress" => "[~]",
                _ => "[ ]",
            };
            let owner = task
                .owner_model
                .as_deref()
                .map(|m| format!(" ({m})"))
                .unwrap_or_default();
            out.push_str(&format!("- {mark} {}{owner}\n", task.title));
        }
    }

    if !memory.decisions.is_empty() {
        out.push_str("\n### Technical Decisions\n");
        let start = memory.decisions.len().saturating_sub(10);
        for dec in &memory.decisions[start..] {
            let by = dec
                .author_model
                .as_deref()
                .map(|m| format!(" [{m}]"))
                .unwrap_or_default();
            if dec.rationale.trim().is_empty() {
                out.push_str(&format!("- {}{by}\n", dec.summary));
            } else {
                out.push_str(&format!("- {}{by}: {}\n", dec.summary, dec.rationale));
            }
        }
    }

    if !memory.recent_turns.is_empty() {
        out.push_str("\n### Recent Cross-Model Progress\n");
        let start = memory.recent_turns.len().saturating_sub(10);
        for turn in &memory.recent_turns[start..] {
            let files = if turn.touched_files.is_empty() {
                String::new()
            } else {
                format!(" | files: {}", turn.touched_files.join(", "))
            };
            out.push_str(&format!(
                "- [{} / {} | {}] {}{}\n",
                turn.provider, turn.model, turn.role, turn.summary, files
            ));
        }
    }

    out.push('\n');
    out
}

pub fn render_memory_markdown(memory: &ProjectMemory) -> String {
    let mut md = String::from("# Axonweft Project Memory\n\n");
    if !memory.updated_at.is_empty() {
        md.push_str(&format!("_Updated: {}_\n\n", memory.updated_at));
    }

    md.push_str("## Overview\n");
    if memory.overview.trim().is_empty() {
        md.push_str("_No overview recorded yet._\n\n");
    } else {
        md.push_str(memory.overview.trim());
        md.push_str("\n\n");
    }

    md.push_str("## Conventions\n");
    if memory.conventions.is_empty() {
        md.push_str("_None recorded._\n\n");
    } else {
        for c in &memory.conventions {
            md.push_str(&format!("- {c}\n"));
        }
        md.push('\n');
    }

    md.push_str("## Shared Tasks\n");
    if memory.tasks.is_empty() {
        md.push_str("_No tasks tracked._\n\n");
    } else {
        for t in &memory.tasks {
            let mark = match t.status.as_str() {
                "done" => "[x]",
                "in_progress" => "[-]",
                _ => "[ ]",
            };
            let owner = t
                .owner_model
                .as_deref()
                .map(|m| format!(" ({m})"))
                .unwrap_or_default();
            md.push_str(&format!("- {mark} {}{owner}\n", t.title));
        }
        md.push('\n');
    }

    md.push_str("## Decisions\n");
    if memory.decisions.is_empty() {
        md.push_str("_No decisions recorded._\n\n");
    } else {
        for d in &memory.decisions {
            if d.rationale.trim().is_empty() {
                md.push_str(&format!("- **{}**\n", d.summary));
            } else {
                md.push_str(&format!("- **{}**: {}\n", d.summary, d.rationale));
            }
        }
        md.push('\n');
    }

    md.push_str("## Recent Cross-Model Progress\n");
    if memory.recent_turns.is_empty() {
        md.push_str("_No completed turns recorded yet._\n");
    } else {
        for turn in memory.recent_turns.iter().rev() {
            let files = if turn.touched_files.is_empty() {
                String::new()
            } else {
                format!(" (`{}`)", turn.touched_files.join("`, `"))
            };
            md.push_str(&format!(
                "- `{}` [{} / {} | {}]: {}{}\n",
                turn.timestamp, turn.provider, turn.model, turn.role, turn.summary, files
            ));
        }
    }

    md
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn initializes_mutates_and_renders_shared_project_memory() {
        let dir = tempdir().expect("tempdir");
        let init = load_or_init_project_memory(dir.path()).expect("init");
        assert!(init.overview.is_empty());

        let updated = apply_mcp_memory_mutation(
            dir.path(),
            &serde_json::json!({
                "overview": "Desktop AI workflow studio built with Tauri and React.",
                "conventions": ["Keep comments concise", "Never use em dashes"],
                "authorModel": "claude/claude-opus-5-5",
                "tasks": [
                    { "title": "Implement multi-canvas storage", "status": "in_progress" }
                ],
                "decision": {
                    "summary": "Store workflows under .axonweft/workflows/",
                    "rationale": "Keeps legacy graph.json synced for active canvas"
                }
            }),
        )
        .expect("apply mutation");

        assert_eq!(updated.conventions.len(), 2);
        assert_eq!(updated.tasks.len(), 1);
        assert_eq!(updated.tasks[0].status, "in_progress");
        assert_eq!(updated.decisions.len(), 1);
        assert!(dir.path().join(".axonweft/memory/MEMORY.md").is_file());

        let with_turn = record_turn_in_memory(
            dir.path(),
            MemoryTurnDigest {
                id: String::new(),
                timestamp: String::new(),
                session_title: "Chat 1".to_string(),
                provider: "codex".to_string(),
                model: "gpt-6.3-astra".to_string(),
                role: "subagent:review".to_string(),
                summary: "Audited workflow migration edge cases.".to_string(),
                touched_files: vec!["src-tauri/src/storage.rs".to_string()],
            },
        )
        .expect("record turn");
        assert_eq!(with_turn.recent_turns.len(), 1);

        let block = build_project_memory_prompt_block(&with_turn);
        assert!(block.contains("Desktop AI workflow studio"));
        assert!(block.contains("Implement multi-canvas storage"));
        assert!(block.contains("gpt-6.3-astra"));
    }
}
