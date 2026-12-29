use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use chrono::Utc;
use uuid::Uuid;
use crate::error::AxonResult;
use crate::security::{app_config_dir, canonicalize_root};
use crate::storage::{atomic_write_bytes, axonweft_dir, ensure_axonweft_dir};
use crate::types::{
    MemoryDecision, MemoryNodePosition, MemoryTaskItem, MemoryTurnDigest, PersonalMemory,
    PinnedDoc, PlanTaskEntry, ProjectMemory, CURRENT_SCHEMA_VERSION,
};

const PERSONAL_MEMORY_FILE: &str = "personal_memory.json";
const DOCS_DIR: &str = "docs";

const MEMORY_DIR: &str = "memory";
const MEMORY_JSON_FILE: &str = "project_memory.json";
const MEMORY_MD_FILE: &str = "MEMORY.md";
const MEMORY_GRAPH_LAYOUT_FILE: &str = "graph_layout.json";
const MAX_MEMORY_LAYOUT_NODES: usize = 2000;
const MAX_RECENT_TURNS: usize = 150;
const MAX_DECISIONS: usize = 500;
const MAX_TASKS: usize = 500;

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

fn normalize_rel_paths(raw: Vec<String>, cap: usize) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for item in raw {
        let clean = item.trim().replace('\\', "/");
        if clean.is_empty() {
            continue;
        }
        let key = clean.to_ascii_lowercase();
        if seen.insert(key) {
            out.push(clean);
            if out.len() >= cap {
                break;
            }
        }
    }
    out
}

fn extract_json_string_vec(obj: &serde_json::Value, camel: &str, snake: &str) -> Vec<String> {
    obj.get(camel)
        .or_else(|| obj.get(snake))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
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
    clean.overview = clean.overview.trim().chars().take(24_000).collect();
    clean.conventions = clean
        .conventions
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(150)
        .collect();
    clean.tagged_files = normalize_rel_paths(clean.tagged_files, 120);
    for task in &mut clean.tasks {
        task.linked_files = normalize_rel_paths(std::mem::take(&mut task.linked_files), 24);
    }
    for dec in &mut clean.decisions {
        dec.linked_files = normalize_rel_paths(std::mem::take(&mut dec.linked_files), 24);
    }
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

pub fn normalize_task_key(raw: &str) -> String {
    let stripped: String = raw
        .chars()
        .filter(|c| !matches!(c, '`' | '*' | '_'))
        .collect();
    let mut s = stripped.trim();

    loop {
        let before = s;
        if let Some(rest) = s.strip_prefix('[') {
            if let Some(close) = rest.find(']') {
                let tag = rest[..close].trim();
                if !tag.is_empty() && tag.len() <= 16 {
                    s = rest[close + 1..].trim_start_matches([':', '-', ' ', '.']);
                }
            }
        }
        let lower = s.to_ascii_lowercase();
        if lower.starts_with("step ") {
            let after_step = s[5..].trim_start();
            let digit_len = after_step.bytes().take_while(|b| b.is_ascii_digit()).count();
            if digit_len > 0 {
                let tail = after_step[digit_len..].trim_start();
                if let Some(cleaned) = tail.strip_prefix(':').or_else(|| tail.strip_prefix('-')).or_else(|| tail.strip_prefix('.')) {
                    s = cleaned.trim_start();
                }
            }
        }
        let digit_len = s.bytes().take_while(|b| b.is_ascii_digit()).count();
        if digit_len > 0 && digit_len <= 3 {
            let tail = &s[digit_len..];
            if tail.starts_with(". ") || tail.starts_with(") ") || tail.starts_with(": ") {
                s = tail[2..].trim_start();
            }
        }
        if s.len() >= 3 {
            let bytes = s.as_bytes();
            if (bytes[0] == b'n' || bytes[0] == b'N') && bytes[1].is_ascii_digit() {
                let pref_len = 1 + s[1..]
                    .bytes()
                    .take_while(|b| b.is_ascii_alphanumeric() || *b == b'-' || *b == b'_')
                    .count();
                let tail = s[pref_len..].trim_start();
                if let Some(cleaned) = tail.strip_prefix(':').or_else(|| tail.strip_prefix('-')) {
                    if !cleaned.trim().is_empty() {
                        s = cleaned.trim_start();
                    }
                }
            }
        }
        if s == before {
            break;
        }
    }

    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase()
}

fn normalize_task_status(raw: &str, bool_done: Option<bool>) -> String {
    if bool_done == Some(true) {
        return "done".to_string();
    }
    match raw.trim().to_ascii_lowercase().as_str() {
        "done" | "completed" | "complete" | "checked" | "verified" | "finished" | "x" => "done",
        "in_progress" | "in-progress" | "active" | "running" | "working" | "started" | "~" | "-" => {
            "in_progress"
        }
        _ => "pending",
    }
    .to_string()
}

fn task_titles_match(a: &str, b: &str) -> bool {
    let na = normalize_task_key(a);
    let nb = normalize_task_key(b);
    if na.is_empty() || nb.is_empty() {
        return false;
    }
    if na == nb {
        return true;
    }
    let shorter = na.len().min(nb.len());
    shorter >= 12 && (na.contains(&nb) || nb.contains(&na))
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
            .or_else(|| args.get("replace_conventions"))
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

    if args
        .get("clearCompletedTasks")
        .or_else(|| args.get("clear_completed_tasks"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        mem.tasks.retain(|t| t.status != "done");
    }

    if let Some(rm_ids) = args
        .get("removeTaskIds")
        .or_else(|| args.get("remove_task_ids"))
        .and_then(|v| v.as_array())
    {
        let ids: Vec<String> = rm_ids
            .iter()
            .filter_map(|v| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from))
            .collect();
        if !ids.is_empty() {
            mem.tasks
                .retain(|t| !ids.iter().any(|id| t.id.eq_ignore_ascii_case(id)));
        }
    }

    if let Some(tasks_val) = args.get("tasks").and_then(|v| v.as_array()) {
        let replace_tasks = args
            .get("replaceTasks")
            .or_else(|| args.get("replace_tasks"))
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if replace_tasks {
            mem.tasks.clear();
        }
        for item in tasks_val {
            let id_opt = item
                .get("id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let title_opt = item
                .get("title")
                .or_else(|| item.get("content"))
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if title_opt.is_none() && id_opt.is_none() {
                continue;
            }
            let bool_done = item
                .get("done")
                .or_else(|| item.get("completed"))
                .or_else(|| item.get("checked"))
                .and_then(|v| v.as_bool());
            let raw_status = item
                .get("status")
                .and_then(|v| v.as_str())
                .unwrap_or("pending");
            let status = normalize_task_status(raw_status, bool_done);
            let owner = item
                .get("ownerModel")
                .or_else(|| item.get("owner_model"))
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .or_else(|| author_model.clone());

            let linked = normalize_rel_paths(
                extract_json_string_vec(item, "linkedFiles", "linked_files"),
                24,
            );
            let title_key = title_opt.map(normalize_task_key);
            if let Some(existing) = mem.tasks.iter_mut().find(|t| {
                id_opt.is_some_and(|id| t.id.eq_ignore_ascii_case(id))
                    || title_key
                        .as_deref()
                        .is_some_and(|k| !k.is_empty() && normalize_task_key(&t.title) == k)
            }) {
                if let Some(t) = title_opt {
                    existing.title = t.to_string();
                }
                existing.status = status;
                if owner.is_some() {
                    existing.owner_model = owner;
                }
                if !linked.is_empty() {
                    let mut merged = std::mem::take(&mut existing.linked_files);
                    merged.extend(linked);
                    existing.linked_files = normalize_rel_paths(merged, 24);
                }
                existing.updated_at = now.clone();
            } else if let Some(title) = title_opt {
                mem.tasks.push(MemoryTaskItem {
                    id: id_opt
                        .map(String::from)
                        .unwrap_or_else(|| format!("task-{}", &Uuid::new_v4().simple().to_string()[..8])),
                    title: title.to_string(),
                    status,
                    owner_model: owner,
                    linked_files: linked,
                    updated_at: now.clone(),
                });
            }
        }
    }

    let extra_tagged = normalize_rel_paths(
        extract_json_string_vec(args, "taggedFiles", "tagged_files"),
        120,
    );
    if !extra_tagged.is_empty() {
        let mut merged = std::mem::take(&mut mem.tagged_files);
        merged.extend(extra_tagged);
        mem.tagged_files = normalize_rel_paths(merged, 120);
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
            let dec_val = serde_json::Value::Object(dec.clone());
            let linked = normalize_rel_paths(
                extract_json_string_vec(&dec_val, "linkedFiles", "linked_files"),
                24,
            );
            mem.decisions.push(MemoryDecision {
                id: format!("dec-{}", &Uuid::new_v4().simple().to_string()[..8]),
                summary: summary.to_string(),
                rationale,
                author_model: author_model.clone(),
                linked_files: linked,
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
            linked_files: Vec::new(),
            timestamp: now,
        });
    }

    save_project_memory(root, &mem)
}

/*
    Synchronize live ACP plan entries emitted by an agent into shared project
    memory tasks so progress updates and checkmarks appear automatically in real time.
*/
pub fn sync_plan_entries_to_memory(
    root: &Path,
    entries: &[PlanTaskEntry],
    owner_model: Option<&str>,
) -> AxonResult<Option<ProjectMemory>> {
    if entries.is_empty() {
        return Ok(None);
    }
    let mut mem = load_or_init_project_memory(root)?;
    let now = Utc::now().to_rfc3339();
    let owner = owner_model
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let mut changed = false;

    for entry in entries {
        let title = entry.title.trim();
        if title.is_empty() {
            continue;
        }
        let next_status = normalize_task_status(&entry.status, None);
        if let Some(existing) = mem.tasks.iter_mut().find(|t| task_titles_match(&t.title, title)) {
            if existing.status != next_status {
                existing.status = next_status;
                existing.updated_at = now.clone();
                if owner.is_some() {
                    existing.owner_model = owner.clone();
                }
                changed = true;
            }
        } else {
            mem.tasks.push(MemoryTaskItem {
                id: format!("task-{}", &Uuid::new_v4().simple().to_string()[..8]),
                title: title.to_string(),
                status: next_status,
                owner_model: owner.clone(),
                linked_files: Vec::new(),
                updated_at: now.clone(),
            });
            changed = true;
        }
    }

    if !changed {
        return Ok(None);
    }
    save_project_memory(root, &mem).map(Some)
}

/*
    Synchronize Canvas workflow node execution status ("in_progress" or "done")
    back into matching Project Tasks in shared memory.
*/
pub fn sync_flow_node_task_status(
    root: &Path,
    node_id: &str,
    node_title: &str,
    target_status: &str,
    owner_model: Option<&str>,
) -> AxonResult<Option<ProjectMemory>> {
    let mut mem = load_or_init_project_memory(root)?;
    if mem.tasks.is_empty() {
        return Ok(None);
    }
    let now = Utc::now().to_rfc3339();
    let normalized_status = normalize_task_status(target_status, None);
    let node_id_lower = node_id.trim().to_ascii_lowercase();
    let node_id_prefix = if node_id_lower.is_empty() {
        String::new()
    } else {
        format!("{node_id_lower}-")
    };
    let owner = owner_model
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let mut changed = false;

    for task in &mut mem.tasks {
        let tid_lower = task.id.trim().to_ascii_lowercase();
        let id_matches = !node_id_lower.is_empty()
            && (tid_lower == node_id_lower
                || (!node_id_prefix.is_empty() && tid_lower.starts_with(&node_id_prefix)));
        let title_matches = task_titles_match(&task.title, node_title);
        if (id_matches || title_matches) && task.status != normalized_status {
            if task.status == "done" && normalized_status == "in_progress" {
                continue;
            }
            task.status = normalized_status.clone();
            task.updated_at = now.clone();
            if owner.is_some() {
                task.owner_model = owner.clone();
            }
            changed = true;
        }
    }

    if !changed {
        return Ok(None);
    }
    save_project_memory(root, &mem).map(Some)
}

fn extract_markdown_checklist_entries(response_text: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut in_fence = false;
    for raw_line in response_text.lines() {
        let trimmed = raw_line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        let after_bullet = if let Some(rest) = trimmed.strip_prefix("- ") {
            rest
        } else if let Some(rest) = trimmed.strip_prefix("* ") {
            rest
        } else if let Some(rest) = trimmed.strip_prefix("+ ") {
            rest
        } else {
            continue;
        };
        let rest = after_bullet.trim_start();
        let (status, label) = if let Some(lbl) = rest.strip_prefix("[x] ").or_else(|| rest.strip_prefix("[X] ")) {
            ("done", lbl)
        } else if let Some(lbl) = rest.strip_prefix("[~] ").or_else(|| rest.strip_prefix("[-] ")) {
            ("in_progress", lbl)
        } else if let Some(lbl) = rest.strip_prefix("[ ] ") {
            ("pending", lbl)
        } else {
            continue;
        };
        let clean_label = label.trim();
        if !clean_label.is_empty() {
            out.push((clean_label.to_string(), status.to_string()));
        }
    }
    out
}

fn task_mentions_touched_file(task_title: &str, touched_files: &[String]) -> bool {
    let lower_title = task_title.to_ascii_lowercase();
    for rel in touched_files {
        let norm = rel.replace('\\', "/").to_ascii_lowercase();
        if lower_title.contains(&norm) {
            return true;
        }
        if let Some(file_name) = Path::new(&norm).file_name().and_then(|n| n.to_str()) {
            if file_name.len() >= 5 && lower_title.contains(file_name) {
                return true;
            }
        }
        if let Some(stem) = Path::new(&norm).file_stem().and_then(|n| n.to_str()) {
            if stem.len() >= 5
                && !matches!(stem, "index" | "main" | "types" | "utils" | "config" | "tests")
                && lower_title.contains(stem)
            {
                return true;
            }
        }
    }
    false
}

/*
    Reconcile shared Project Tasks after a chat or subagent turn completes:
    syncs markdown checklist states from the response, checks off scoped-node
    or touched-file tasks, and completes in-progress tasks when file work finishes.
*/
pub fn reconcile_tasks_after_turn(
    root: &Path,
    response_text: &str,
    touched_files: &[String],
    scoped_node: Option<(&str, &str)>,
    turn_succeeded: bool,
    owner_model: Option<&str>,
) -> AxonResult<Option<ProjectMemory>> {
    let mut mem = load_or_init_project_memory(root)?;
    if mem.tasks.is_empty() {
        return Ok(None);
    }
    let now = Utc::now().to_rfc3339();
    let owner = owner_model
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let mut changed = false;

    let md_items = extract_markdown_checklist_entries(response_text);
    let mut explicitly_kept_open: Vec<String> = Vec::new();
    for (label, status) in &md_items {
        if status != "done" {
            explicitly_kept_open.push(label.clone());
        }
        for task in &mut mem.tasks {
            if task_titles_match(&task.title, label) && task.status != *status {
                task.status = status.clone();
                task.updated_at = now.clone();
                if owner.is_some() {
                    task.owner_model = owner.clone();
                }
                changed = true;
            }
        }
    }

    if turn_succeeded {
        if let Some((node_id, node_title)) = scoped_node {
            if !touched_files.is_empty() {
                let nid_lower = node_id.trim().to_ascii_lowercase();
                let nid_prefix = format!("{nid_lower}-");
                for task in &mut mem.tasks {
                    if task.status == "done" {
                        continue;
                    }
                    let tid_lower = task.id.trim().to_ascii_lowercase();
                    let matches = (!nid_lower.is_empty()
                        && (tid_lower == nid_lower || tid_lower.starts_with(&nid_prefix)))
                        || task_titles_match(&task.title, node_title);
                    if matches {
                        task.status = "done".to_string();
                        task.updated_at = now.clone();
                        if owner.is_some() {
                            task.owner_model = owner.clone();
                        }
                        changed = true;
                    }
                }
            }
        }

        if !touched_files.is_empty() {
            for task in &mut mem.tasks {
                if task.status == "done" {
                    continue;
                }
                let kept_open = explicitly_kept_open
                    .iter()
                    .any(|lbl| task_titles_match(&task.title, lbl));
                if kept_open {
                    continue;
                }
                if task.status == "in_progress"
                    || task_mentions_touched_file(&task.title, touched_files)
                {
                    task.status = "done".to_string();
                    task.updated_at = now.clone();
                    if owner.is_some() {
                        task.owner_model = owner.clone();
                    }
                    changed = true;
                }
            }
        }
    }

    if !changed {
        return Ok(None);
    }
    save_project_memory(root, &mem).map(Some)
}

/*
    Build a concise structured prompt briefing from shared project memory so
    every CLI, model, subagent, and session has full awareness of the project's
    goals, rules, task progress, decisions, and recent cross-model turns.
*/
pub fn build_project_memory_prompt_block_with_root(root: &Path, memory: &ProjectMemory) -> String {
    let mut base = build_project_memory_prompt_block(memory);
    let facts_block = crate::project_db::build_pinned_facts_prompt_block(root);
    if !facts_block.is_empty() {
        if base.is_empty() {
            base.push_str("## Shared Project Memory (.axonweft/memory/MEMORY.md)\n");
        }
        base.push_str(&facts_block);
    }
    base
}

pub fn build_project_memory_prompt_block(memory: &ProjectMemory) -> String {
    let has_content = !memory.overview.trim().is_empty()
        || !memory.conventions.is_empty()
        || !memory.tasks.is_empty()
        || !memory.decisions.is_empty()
        || !memory.recent_turns.is_empty()
        || !memory.tagged_files.is_empty();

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
        let has_open = memory.tasks.iter().any(|t| t.status != "done");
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
            let files = if task.linked_files.is_empty() {
                String::new()
            } else {
                format!(" [files: {}]", task.linked_files.join(", "))
            };
            out.push_str(&format!("- {mark} [id={}] {}{owner}{files}\n", task.id, task.title));
        }
        if has_open {
            out.push_str("Note: Call `axonweft_memory_update` to mark tasks `in_progress` when starting and `done` immediately upon completion.\n");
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
            let files = if dec.linked_files.is_empty() {
                String::new()
            } else {
                format!(" [files: {}]", dec.linked_files.join(", "))
            };
            if dec.rationale.trim().is_empty() {
                out.push_str(&format!("- {}{by}{files}\n", dec.summary));
            } else {
                out.push_str(&format!("- {}{by}{files}: {}\n", dec.summary, dec.rationale));
            }
        }
    }

    if !memory.tagged_files.is_empty() {
        out.push_str("\n### Tagged Workspace Files & Assets\n");
        for path in memory.tagged_files.iter().take(24) {
            out.push_str(&format!("- {path}\n"));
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
            let files = if t.linked_files.is_empty() {
                String::new()
            } else {
                format!(" (`{}`)", t.linked_files.join("`, `"))
            };
            md.push_str(&format!("- {mark} {}{owner}{files}\n", t.title));
        }
        md.push('\n');
    }

    md.push_str("## Decisions\n");
    if memory.decisions.is_empty() {
        md.push_str("_No decisions recorded._\n\n");
    } else {
        for d in &memory.decisions {
            let files = if d.linked_files.is_empty() {
                String::new()
            } else {
                format!(" (`{}`)", d.linked_files.join("`, `"))
            };
            if d.rationale.trim().is_empty() {
                md.push_str(&format!("- **{}**{files}\n", d.summary));
            } else {
                md.push_str(&format!("- **{}**{files}: {}\n", d.summary, d.rationale));
            }
        }
        md.push('\n');
    }

    if !memory.tagged_files.is_empty() {
        md.push_str("## Tagged Files & Assets\n");
        for path in &memory.tagged_files {
            md.push_str(&format!("- `{path}`\n"));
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

pub fn load_personal_memory() -> AxonResult<PersonalMemory> {
    let path = app_config_dir()?.join(PERSONAL_MEMORY_FILE);
    if !path.exists() {
        return Ok(PersonalMemory::default());
    }
    let raw = fs::read_to_string(path)?;
    Ok(serde_json::from_str::<PersonalMemory>(&raw).unwrap_or_default())
}

pub fn save_personal_memory(memory: &PersonalMemory) -> AxonResult<PersonalMemory> {
    let mut clean = memory.clone();
    clean.coding_style = clean.coding_style.trim().chars().take(2000).collect();
    clean.commit_conventions = clean.commit_conventions.trim().chars().take(1000).collect();
    clean.preferred_stack = clean
        .preferred_stack
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(30)
        .collect();
    clean.global_rules = clean
        .global_rules
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(30)
        .collect();
    clean.updated_at = Utc::now().to_rfc3339();
    let path = app_config_dir()?.join(PERSONAL_MEMORY_FILE);
    let bytes = serde_json::to_vec_pretty(&clean)?;
    atomic_write_bytes(&path, &bytes)?;
    Ok(clean)
}

pub fn build_personal_memory_prompt_block(mem: &PersonalMemory) -> String {
    let mut out = String::new();
    if !mem.coding_style.trim().is_empty() {
        out.push_str(&format!("- Coding style: {}\n", mem.coding_style.trim()));
    }
    if !mem.preferred_stack.is_empty() {
        out.push_str(&format!("- Preferred stack: {}\n", mem.preferred_stack.join(", ")));
    }
    if !mem.commit_conventions.trim().is_empty() {
        out.push_str(&format!("- Commit conventions: {}\n", mem.commit_conventions.trim()));
    }
    for rule in &mem.global_rules {
        out.push_str(&format!("- Personal rule: {rule}\n"));
    }
    out
}

pub fn list_pinned_docs(root: &Path) -> AxonResult<Vec<PinnedDoc>> {
    let canonical = canonicalize_root(root)?;
    let dir = axonweft_dir(&canonical).join(DOCS_DIR);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut docs = Vec::new();
    for entry in fs::read_dir(dir)?.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) == Some("json") {
            if let Ok(raw) = fs::read_to_string(&p) {
                if let Ok(meta) = serde_json::from_str::<PinnedDoc>(&raw) {
                    docs.push(meta);
                }
            }
        }
    }
    docs.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(docs)
}

pub async fn pin_doc_url(root: &Path, title: Option<&str>, url: &str) -> AxonResult<PinnedDoc> {
    let canonical = canonicalize_root(root)?;
    let _ = ensure_axonweft_dir(&canonical)?;
    let fetched = crate::browser::fetch_url_preview(url).await?;
    let dir = axonweft_dir(&canonical).join(DOCS_DIR);
    fs::create_dir_all(&dir)?;

    let id = format!("doc-{}", &Uuid::new_v4().simple().to_string()[..10]);
    let clean_title = title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            if fetched.title.trim().is_empty() {
                url.trim()
            } else {
                fetched.title.trim()
            }
        })
        .chars()
        .take(120)
        .collect::<String>();

    let body = format!(
        "# {clean_title}\nSource: {}\n\n{}\n",
        fetched.final_url, fetched.text_excerpt
    );
    atomic_write_bytes(&dir.join(format!("{id}.md")), body.as_bytes())?;

    let meta = PinnedDoc {
        id: id.clone(),
        title: clean_title,
        url: fetched.final_url,
        byte_size: body.len(),
        updated_at: Utc::now().to_rfc3339(),
        excerpt: fetched.text_excerpt.chars().take(220).collect(),
    };
    let meta_bytes = serde_json::to_vec_pretty(&meta)?;
    atomic_write_bytes(&dir.join(format!("{id}.json")), &meta_bytes)?;
    Ok(meta)
}

pub fn delete_pinned_doc(root: &Path, id: &str) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let dir = axonweft_dir(&canonical).join(DOCS_DIR);
    let safe_id: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if safe_id.is_empty() {
        return Ok(());
    }
    let _ = fs::remove_file(dir.join(format!("{safe_id}.json")));
    let _ = fs::remove_file(dir.join(format!("{safe_id}.md")));
    Ok(())
}

pub fn read_pinned_doc_text(root: &Path, id: &str) -> Option<String> {
    let canonical = canonicalize_root(root).ok()?;
    let safe_id: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    fs::read_to_string(axonweft_dir(&canonical).join(DOCS_DIR).join(format!("{safe_id}.md"))).ok()
}

/*
    Load custom Memory Graph node coordinates saved under
    .axonweft/memory/graph_layout.json, dropping any invalid non-finite entries.
*/
pub fn load_memory_graph_layout(root: &Path) -> AxonResult<BTreeMap<String, MemoryNodePosition>> {
    let canonical = canonicalize_root(root)?;
    let path = memory_dir(&canonical).join(MEMORY_GRAPH_LAYOUT_FILE);
    if !path.exists() {
        return Ok(BTreeMap::new());
    }
    let raw = fs::read_to_string(&path)?;
    let parsed = serde_json::from_str::<BTreeMap<String, MemoryNodePosition>>(&raw)
        .unwrap_or_default();
    let mut clean = BTreeMap::new();
    for (id, pos) in parsed {
        let trimmed = id.trim();
        if trimmed.is_empty() || !pos.x.is_finite() || !pos.y.is_finite() {
            continue;
        }
        clean.insert(trimmed.to_string(), pos);
        if clean.len() >= MAX_MEMORY_LAYOUT_NODES {
            break;
        }
    }
    Ok(clean)
}

/*
    Atomically persist custom Memory Graph node positions into
    .axonweft/memory/graph_layout.json.
*/
pub fn save_memory_graph_layout(
    root: &Path,
    positions: &BTreeMap<String, MemoryNodePosition>,
) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let _ = ensure_axonweft_dir(&canonical)?;
    let dir = memory_dir(&canonical);
    fs::create_dir_all(&dir)?;

    let mut clean = BTreeMap::new();
    for (id, pos) in positions {
        let trimmed = id.trim();
        if trimmed.is_empty() || !pos.x.is_finite() || !pos.y.is_finite() {
            continue;
        }
        clean.insert(
            trimmed.to_string(),
            MemoryNodePosition {
                x: (pos.x * 10.0).round() / 10.0,
                y: (pos.y * 10.0).round() / 10.0,
            },
        );
        if clean.len() >= MAX_MEMORY_LAYOUT_NODES {
            break;
        }
    }

    let bytes = serde_json::to_vec_pretty(&clean)?;
    atomic_write_bytes(&dir.join(MEMORY_GRAPH_LAYOUT_FILE), &bytes)?;
    Ok(())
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

    #[test]
    fn reconciles_tasks_from_markdown_flow_nodes_and_replace_tasks() {
        let dir = tempdir().expect("tempdir");
        let seeded = apply_mcp_memory_mutation(
            dir.path(),
            &serde_json::json!({
                "tasks": [
                    { "id": "n1-ingest", "title": "Historical 6/58 Ingestion", "status": "pending" },
                    { "id": "n2-dpp", "title": "Build dpp_tier_optimizer module", "status": "pending" },
                    { "id": "n3-tests", "title": "Verify walk-forward tests", "status": "in_progress" }
                ]
            }),
        )
        .expect("seed tasks");
        assert_eq!(seeded.tasks.len(), 3);

        let after_node = sync_flow_node_task_status(
            dir.path(),
            "n1",
            "Historical 6/58 Ingestion",
            "done",
            Some("claude"),
        )
        .expect("node sync")
        .expect("changed");
        assert_eq!(after_node.tasks[0].status, "done");

        let after_turn = reconcile_tasks_after_turn(
            dir.path(),
            "Completed:\n- [x] Verify walk-forward tests\n",
            &["src/tiers/dpp_tier_optimizer.mjs".to_string()],
            None,
            true,
            Some("antigravity"),
        )
        .expect("reconcile")
        .expect("changed");
        assert!(after_turn.tasks.iter().all(|t| t.status == "done"));

        let replaced = apply_mcp_memory_mutation(
            dir.path(),
            &serde_json::json!({
                "replaceTasks": true,
                "tasks": [
                    { "id": "v2-1", "title": "New Phase Task", "done": true }
                ]
            }),
        )
        .expect("replace");
        assert_eq!(replaced.tasks.len(), 1);
        assert_eq!(replaced.tasks[0].status, "done");
    }

    #[test]
    fn persists_and_loads_memory_graph_layout() {
        let dir = tempdir().expect("tempdir");
        let empty = load_memory_graph_layout(dir.path()).expect("empty layout");
        assert!(empty.is_empty());

        let mut layout = BTreeMap::new();
        layout.insert(
            "file:src/app.tsx".to_string(),
            MemoryNodePosition { x: 142.34, y: -88.76 },
        );
        layout.insert(
            "decision:d1".to_string(),
            MemoryNodePosition { x: -210.0, y: 64.5 },
        );
        layout.insert(
            "invalid-nan".to_string(),
            MemoryNodePosition { x: f64::NAN, y: 12.0 },
        );

        save_memory_graph_layout(dir.path(), &layout).expect("save layout");
        assert!(dir.path().join(".axonweft/memory/graph_layout.json").is_file());

        let loaded = load_memory_graph_layout(dir.path()).expect("load layout");
        assert_eq!(loaded.len(), 2);
        assert_eq!(
            loaded.get("file:src/app.tsx"),
            Some(&MemoryNodePosition { x: 142.3, y: -88.8 })
        );
        assert_eq!(
            loaded.get("decision:d1"),
            Some(&MemoryNodePosition { x: -210.0, y: 64.5 })
        );
    }
}
