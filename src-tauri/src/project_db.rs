use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use crate::compiler::resolve_effective_node_context;
use crate::error::AxonResult;
use crate::memory::read_pinned_doc_text;
use crate::security::{canonicalize_inside_root, canonicalize_root};
use crate::storage::{atomic_write_bytes, axonweft_dir, ensure_axonweft_dir};
use crate::types::{FlowFrame, FlowNode, PinnedFact, WirePacket};

const DB_DIR: &str = "db";
const FACTS_FILE: &str = "facts.json";
const NODE_CACHE_FILE: &str = "node_cache.json";
const PACKETS_DIR: &str = "packets";
const HANDOFFS_DIR: &str = "handoffs";

fn db_dir(root: &Path) -> PathBuf {
    axonweft_dir(root).join(DB_DIR)
}

fn ensure_db_dir(root: &Path) -> AxonResult<PathBuf> {
    let canonical = canonicalize_root(root)?;
    let _ = ensure_axonweft_dir(&canonical)?;
    let dir = db_dir(&canonical);
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn sha256_bytes(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    hex::encode(h.finalize())
}

fn hash_workspace_rel_file(root: &Path, rel: &str) -> Option<String> {
    let clean = rel.trim().replace('\\', "/");
    if clean.is_empty() {
        return None;
    }
    let abs = canonicalize_inside_root(root, Path::new(&clean)).ok()?;
    let bytes = fs::read(abs).ok()?;
    Some(sha256_bytes(&bytes))
}

fn sanitize_slug(raw: &str) -> String {
    let clean: String = raw
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    if clean.is_empty() {
        "default".to_string()
    } else {
        clean
    }
}

/*
    Load all permanent architectural facts for the project and verify linked
    file SHA-256 hashes so stale invariants are automatically flagged.
*/
pub fn list_pinned_facts(root: &Path) -> AxonResult<Vec<PinnedFact>> {
    let canonical = canonicalize_root(root)?;
    let path = db_dir(&canonical).join(FACTS_FILE);
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path)?;
    let mut facts: Vec<PinnedFact> = serde_json::from_str(&raw).unwrap_or_default();

    for fact in &mut facts {
        let mut changed_files = Vec::new();
        for rel in &fact.linked_files {
            if let Some(expected) = fact.file_hashes.get(rel) {
                match hash_workspace_rel_file(&canonical, rel) {
                    Some(now_hash) if &now_hash == expected => {}
                    Some(_) => changed_files.push(format!("{rel} modified")),
                    None => changed_files.push(format!("{rel} missing")),
                }
            }
        }
        if changed_files.is_empty() {
            fact.stale = false;
            fact.stale_reason = None;
        } else {
            fact.stale = true;
            fact.stale_reason = Some(changed_files.join(", "));
        }
    }

    Ok(facts)
}

fn save_facts_list(root: &Path, facts: &[PinnedFact]) -> AxonResult<()> {
    let dir = ensure_db_dir(root)?;
    let bytes = serde_json::to_vec_pretty(facts)?;
    atomic_write_bytes(&dir.join(FACTS_FILE), &bytes)
}

pub fn upsert_pinned_fact(
    root: &Path,
    statement: &str,
    category: &str,
    linked_files: Vec<String>,
    author: &str,
) -> AxonResult<PinnedFact> {
    let canonical = canonicalize_root(root)?;
    let clean_stmt = statement.trim();
    if clean_stmt.is_empty() {
        return Err(crate::error::AxonError::InvalidInput(
            "Fact statement cannot be empty.".to_string(),
        ));
    }
    let clean_cat = if category.trim().is_empty() {
        "architecture".to_string()
    } else {
        category.trim().to_ascii_lowercase()
    };

    let normalized_files: Vec<String> = linked_files
        .into_iter()
        .map(|f| f.trim().replace('\\', "/"))
        .filter(|f| !f.is_empty())
        .collect();
    let mut file_hashes = HashMap::new();
    for f in &normalized_files {
        if let Some(h) = hash_workspace_rel_file(&canonical, f) {
            file_hashes.insert(f.clone(), h);
        }
    }

    let mut facts = list_pinned_facts(&canonical)?;
    let fact = PinnedFact {
        id: format!("fact-{}", &Uuid::new_v4().simple().to_string()[..8]),
        statement: clean_stmt.to_string(),
        category: clean_cat,
        linked_files: normalized_files,
        file_hashes,
        stale: false,
        stale_reason: None,
        created_at: Utc::now().to_rfc3339(),
        author: if author.trim().is_empty() {
            "user".to_string()
        } else {
            author.trim().to_string()
        },
    };
    facts.push(fact.clone());
    save_facts_list(&canonical, &facts)?;
    Ok(fact)
}

pub fn refresh_pinned_fact_hashes(root: &Path, fact_id: &str) -> AxonResult<Vec<PinnedFact>> {
    let canonical = canonicalize_root(root)?;
    let mut facts = list_pinned_facts(&canonical)?;
    for fact in &mut facts {
        if fact.id == fact_id {
            let mut next_hashes = HashMap::new();
            for f in &fact.linked_files {
                if let Some(h) = hash_workspace_rel_file(&canonical, f) {
                    next_hashes.insert(f.clone(), h);
                }
            }
            fact.file_hashes = next_hashes;
            fact.stale = false;
            fact.stale_reason = None;
        }
    }
    save_facts_list(&canonical, &facts)?;
    Ok(facts)
}

pub fn delete_pinned_fact(root: &Path, fact_id: &str) -> AxonResult<Vec<PinnedFact>> {
    let canonical = canonicalize_root(root)?;
    let mut facts = list_pinned_facts(&canonical)?;
    facts.retain(|f| f.id != fact_id);
    save_facts_list(&canonical, &facts)?;
    Ok(facts)
}

pub fn build_pinned_facts_prompt_block(root: &Path) -> String {
    let Ok(facts) = list_pinned_facts(root) else {
        return String::new();
    };
    if facts.is_empty() {
        return String::new();
    }
    let mut out = String::from("### Permanent Architectural Facts (Verified Invariants)\n");
    for fact in &facts {
        let stale_tag = if fact.stale {
            format!(
                " [STALE: {} - re-check before relying on this]",
                fact.stale_reason.as_deref().unwrap_or("linked file changed")
            )
        } else {
            String::new()
        };
        let files_note = if fact.linked_files.is_empty() {
            String::new()
        } else {
            format!(" (files: {})", fact.linked_files.join(", "))
        };
        out.push_str(&format!(
            "- [{}] {}{}{}\n",
            fact.category, fact.statement, files_note, stale_tag
        ));
    }
    out.push('\n');
    out
}

/*
    Typed Wire Packet store: persists the exact JSON/diff/error payloads
    passed along Canvas edges so users can inspect, edit, pin, and rerun from
    any node deterministically.
*/
fn packets_path(root: &Path, workflow_id: &str) -> PathBuf {
    db_dir(root)
        .join(PACKETS_DIR)
        .join(format!("{}.json", sanitize_slug(workflow_id)))
}

pub fn load_wire_packets(root: &Path, workflow_id: &str) -> AxonResult<Vec<WirePacket>> {
    let canonical = canonicalize_root(root)?;
    let path = packets_path(&canonical, workflow_id);
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path)?;
    Ok(serde_json::from_str::<Vec<WirePacket>>(&raw).unwrap_or_default())
}

fn save_wire_packets_all(root: &Path, workflow_id: &str, packets: &[WirePacket]) -> AxonResult<()> {
    let dir = ensure_db_dir(root)?.join(PACKETS_DIR);
    fs::create_dir_all(&dir)?;
    let bytes = serde_json::to_vec_pretty(packets)?;
    atomic_write_bytes(&dir.join(format!("{}.json", sanitize_slug(workflow_id))), &bytes)
}

pub fn save_wire_packet(root: &Path, packet: &WirePacket) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let mut packets = load_wire_packets(&canonical, &packet.workflow_id)?;
    if let Some(existing) = packets.iter_mut().find(|p| p.edge_id == packet.edge_id) {
        if existing.pinned && !packet.pinned {
            return Ok(());
        }
        *existing = packet.clone();
    } else {
        packets.push(packet.clone());
    }
    save_wire_packets_all(&canonical, &packet.workflow_id, &packets)
}

pub fn update_wire_packet(
    root: &Path,
    workflow_id: &str,
    edge_id: &str,
    payload_json: &str,
    pinned: bool,
) -> AxonResult<WirePacket> {
    let canonical = canonicalize_root(root)?;
    let mut packets = load_wire_packets(&canonical, workflow_id)?;
    let now = Utc::now().to_rfc3339();
    let updated = if let Some(existing) = packets.iter_mut().find(|p| p.edge_id == edge_id) {
        existing.payload_json = payload_json.to_string();
        existing.pinned = pinned;
        existing.timestamp = now;
        existing.clone()
    } else {
        let fresh = WirePacket {
            id: format!("pkt-{}", &Uuid::new_v4().simple().to_string()[..8]),
            workflow_id: workflow_id.to_string(),
            edge_id: edge_id.to_string(),
            source_node_id: String::new(),
            source_port: "out".to_string(),
            target_node_id: String::new(),
            target_port: "in".to_string(),
            artifact_type: "json".to_string(),
            summary: "Pinned manual packet".to_string(),
            payload_json: payload_json.to_string(),
            touched_files: Vec::new(),
            pinned,
            timestamp: now,
        };
        packets.push(fresh.clone());
        fresh
    };
    save_wire_packets_all(&canonical, workflow_id, &packets)?;
    Ok(updated)
}

pub fn clear_unpinned_wire_packets(root: &Path, workflow_id: &str) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let mut packets = load_wire_packets(&canonical, workflow_id)?;
    packets.retain(|p| p.pinned);
    save_wire_packets_all(&canonical, workflow_id, &packets)
}

/*
    Smart dirty-only node cache: hashes a node's contract, execution settings,
    incoming wire packets, and bound source files so unchanged verified stages
    can be skipped safely on incremental reruns.
*/
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct NodeCacheStore {
    entries: HashMap<String, String>,
}

fn load_node_cache(root: &Path) -> NodeCacheStore {
    let path = db_dir(root).join(NODE_CACHE_FILE);
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_node_cache(root: &Path, store: &NodeCacheStore) -> AxonResult<()> {
    let dir = ensure_db_dir(root)?;
    let bytes = serde_json::to_vec_pretty(store)?;
    atomic_write_bytes(&dir.join(NODE_CACHE_FILE), &bytes)
}

pub fn compute_node_cache_hash(
    root: &Path,
    node: &FlowNode,
    incoming_packets: &[WirePacket],
    frames: &[FlowFrame],
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(node.id.as_bytes());
    hasher.update(node.title.as_bytes());
    hasher.update(node.contract.as_bytes());
    hasher.update(node.execution_kind.as_bytes());
    hasher.update(node.verify_command.as_deref().unwrap_or("").as_bytes());
    hasher.update(node.gate_command.as_deref().unwrap_or("").as_bytes());
    hasher.update(node.gate_expect_regex.as_deref().unwrap_or("").as_bytes());
    hasher.update(node.foreach_glob.as_deref().unwrap_or("").as_bytes());
    hasher.update(node.bound_folder.as_deref().unwrap_or("").as_bytes());

    let mut pkt_pairs: Vec<(&str, &str)> = incoming_packets
        .iter()
        .map(|p| (p.edge_id.as_str(), p.payload_json.as_str()))
        .collect();
    pkt_pairs.sort_by_key(|(eid, _)| *eid);
    for (eid, payload) in pkt_pairs {
        hasher.update(eid.as_bytes());
        hasher.update(payload.as_bytes());
    }

    let ctx = resolve_effective_node_context(node, frames);
    let mut files = ctx.files;
    files.sort();
    files.dedup();
    for rel in &files {
        hasher.update(rel.as_bytes());
        if let Some(fh) = hash_workspace_rel_file(root, rel) {
            hasher.update(fh.as_bytes());
        }
    }

    hex::encode(hasher.finalize())
}

pub fn is_node_cache_hit(
    root: &Path,
    workflow_id: &str,
    node_id: &str,
    current_hash: &str,
) -> bool {
    let Ok(canonical) = canonicalize_root(root) else {
        return false;
    };
    let store = load_node_cache(&canonical);
    let key = format!("{workflow_id}::{node_id}");
    store.entries.get(&key).is_some_and(|h| h == current_hash)
}

pub fn record_node_cache_hit(
    root: &Path,
    workflow_id: &str,
    node_id: &str,
    current_hash: &str,
) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let mut store = load_node_cache(&canonical);
    store
        .entries
        .insert(format!("{workflow_id}::{node_id}"), current_hash.to_string());
    save_node_cache(&canonical, &store)
}

pub fn invalidate_node_cache(root: &Path, workflow_id: &str) -> AxonResult<()> {
    let canonical = canonicalize_root(root)?;
    let mut store = load_node_cache(&canonical);
    let prefix = format!("{workflow_id}::");
    store.entries.retain(|k, _| !k.starts_with(&prefix));
    save_node_cache(&canonical, &store)
}

/*
    Full untruncated handoff archive under .axonweft/db/handoffs/<run_id>.json
    so multi-agent teams and canvas stages never lose details to string caps.
*/
pub fn append_full_handoff_record(
    root: &Path,
    run_id: &str,
    entry: serde_json::Value,
) -> AxonResult<()> {
    let dir = ensure_db_dir(root)?.join(HANDOFFS_DIR);
    fs::create_dir_all(&dir)?;
    let path = dir.join(format!("{}.json", sanitize_slug(run_id)));
    let mut list: Vec<serde_json::Value> = fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    list.push(entry);
    let bytes = serde_json::to_vec_pretty(&list)?;
    atomic_write_bytes(&path, &bytes)
}

/*
    Chunked BM25 retrieval across pinned @docs so large specifications and API
    docs return the exact matching sections instead of blindly cutting off
    after 4,000 characters.
*/
fn tokenize_words(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| s.len() >= 2 && s.len() <= 48)
        .collect()
}

pub fn search_pinned_doc_chunks(
    root: &Path,
    doc_ids: &[String],
    query: &str,
    max_chars: usize,
) -> String {
    if doc_ids.is_empty() {
        return String::new();
    }
    let query_terms: HashSet<String> = tokenize_words(query).into_iter().collect();
    let mut scored_chunks: Vec<(f64, String, usize, String)> = Vec::new();

    for doc_id in doc_ids {
        let Some(full_text) = read_pinned_doc_text(root, doc_id) else {
            continue;
        };
        let lines: Vec<&str> = full_text.lines().collect();
        if lines.is_empty() {
            continue;
        }
        let chunk_size = 80usize;
        let mut idx = 0usize;
        while idx < lines.len() {
            let end = (idx + chunk_size).min(lines.len());
            let body = lines[idx..end].join("\n");
            let score = if query_terms.is_empty() {
                if idx == 0 { 10.0 } else { 1.0 }
            } else {
                let words = tokenize_words(&body);
                let mut hits = 0usize;
                for w in &words {
                    if query_terms.contains(w) {
                        hits += 1;
                    }
                }
                let base = hits as f64 / (words.len().max(1) as f64).sqrt();
                if idx == 0 { base + 0.25 } else { base }
            };
            scored_chunks.push((score, doc_id.clone(), idx + 1, body));
            idx = end;
        }
    }

    if scored_chunks.is_empty() {
        return String::new();
    }

    scored_chunks.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut out = String::from("## Relevant Sections from Pinned Docs (@docs)\n");
    for (_, doc_id, start_line, body) in scored_chunks {
        let snippet: String = body.chars().take(3000).collect();
        let section = format!("### Doc {doc_id} (line {start_line})\n{snippet}\n\n");
        if out.len() + section.len() > max_chars && out.len() > 80 {
            break;
        }
        out.push_str(&section);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{NodeRunState, NodeType};
    use tempfile::tempdir;

    #[test]
    fn detects_stale_pinned_facts_when_linked_file_changes() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(dir.path().join("src/auth.rs"), "pub fn verify() -> bool { true }\n").unwrap();

        let fact = upsert_pinned_fact(
            dir.path(),
            "All API routes must call verify() before writing state.",
            "security",
            vec!["src/auth.rs".to_string()],
            "architect",
        )
        .unwrap();
        assert!(!fact.stale);

        let listed = list_pinned_facts(dir.path()).unwrap();
        assert_eq!(listed.len(), 1);
        assert!(!listed[0].stale);

        fs::write(dir.path().join("src/auth.rs"), "pub fn verify() -> bool { false }\n").unwrap();
        let after_edit = list_pinned_facts(dir.path()).unwrap();
        assert!(after_edit[0].stale);
        assert!(after_edit[0].stale_reason.as_deref().unwrap_or("").contains("modified"));

        let refreshed = refresh_pinned_fact_hashes(dir.path(), &fact.id).unwrap();
        assert!(!refreshed[0].stale);
    }

    #[test]
    fn persists_wire_packets_and_tracks_dirty_node_cache() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("app.ts"), "export const x = 1;\n").unwrap();

        let pkt = WirePacket {
            id: "pkt-1".to_string(),
            workflow_id: "wf-main".to_string(),
            edge_id: "edge-1".to_string(),
            source_node_id: "n1".to_string(),
            source_port: "out".to_string(),
            target_node_id: "n2".to_string(),
            target_port: "in".to_string(),
            artifact_type: "diff".to_string(),
            summary: "Added auth".to_string(),
            payload_json: r#"{"files":["app.ts"]}"#.to_string(),
            touched_files: vec!["app.ts".to_string()],
            pinned: false,
            timestamp: Utc::now().to_rfc3339(),
        };
        save_wire_packet(dir.path(), &pkt).unwrap();
        let pinned = update_wire_packet(dir.path(), "wf-main", "edge-1", r#"{"pinned":true}"#, true).unwrap();
        assert!(pinned.pinned);

        clear_unpinned_wire_packets(dir.path(), "wf-main").unwrap();
        let remaining = load_wire_packets(dir.path(), "wf-main").unwrap();
        assert_eq!(remaining.len(), 1);
        assert!(remaining[0].pinned);

        let node = FlowNode {
            id: "n2".to_string(),
            node_type: NodeType::Node,
            title: "Build".to_string(),
            tag: "CODE".to_string(),
            contract: "Compile app".to_string(),
            x: 0.0,
            y: 0.0,
            inputs: None,
            outputs: None,
            file: Some("app.ts".to_string()),
            files: vec!["app.ts".to_string()],
            notes: String::new(),
            accent_color: None,
            verify_command: None,
            provider: None,
            model: None,
            model_slot: None,
            execution_kind: "ai".to_string(),
            gate_command: None,
            gate_expect_regex: None,
            subflow_id: None,
            guardrails: None,
            breakpoint: false,
            race_targets: Vec::new(),
            critic_provider: None,
            critic_model: None,
            foreach_glob: None,
            batch_size: None,
            bound_folder: None,
            agent_id: None,
            team_id: None,
            run_state: NodeRunState::Idle,
        };
        let hash1 = compute_node_cache_hash(dir.path(), &node, &remaining, &[]);
        record_node_cache_hit(dir.path(), "wf-main", "n2", &hash1).unwrap();
        assert!(is_node_cache_hit(dir.path(), "wf-main", "n2", &hash1));

        fs::write(dir.path().join("app.ts"), "export const x = 2;\n").unwrap();
        let hash2 = compute_node_cache_hash(dir.path(), &node, &remaining, &[]);
        assert_ne!(hash1, hash2);
        assert!(!is_node_cache_hit(dir.path(), "wf-main", "n2", &hash2));
    }
}
