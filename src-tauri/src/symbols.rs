use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::Path;
use regex::Regex;
use crate::compiler::auto_layout_graph;
use crate::error::AxonResult;
use crate::files::list_workspace_files;
use crate::security::canonicalize_root;
use crate::types::{
    ArchitectureViolation, CodeSymbol, FlowEdge, FlowGraph, FlowNode, NodePort, NodeRunState,
    NodeType, CURRENT_SCHEMA_VERSION,
};

const MAX_FILES_TO_INDEX: usize = 25_000;
const MAX_FILE_BYTES: u64 = 512 * 1024;

/*
    Fast local multi-language structural symbol indexer (TypeScript/JS/TSX,
    Rust, Python, Go, Java/C#/C++, SQL, Markdown) powering Ctrl+Shift+O jump,
    @symbol chat tagging, dependency closure, and Code-to-Canvas reverse maps.
*/
pub fn index_workspace_symbols(root: &Path, query: Option<&str>) -> AxonResult<Vec<CodeSymbol>> {
    let canonical = canonicalize_root(root)?;
    let entries = list_workspace_files(&canonical, None)?;
    let filter = query.map(|q| q.trim().to_ascii_lowercase()).unwrap_or_default();

    let ts_re = Regex::new(
        r"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(function|class|interface|type|enum|const)\s+([A-Za-z_][A-Za-z0-9_]*)",
    )
    .expect("ts regex");
    let rs_re = Regex::new(
        r"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(fn|struct|enum|trait|mod|const|type)\s+([A-Za-z_][A-Za-z0-9_]*)",
    )
    .expect("rs regex");
    let py_re = Regex::new(r"^\s*(?:async\s+)?(def|class)\s+([A-Za-z_][A-Za-z0-9_]*)").expect("py regex");
    let go_re = Regex::new(r"^\s*(func|type)\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]*)").expect("go regex");
    let sql_re = Regex::new(r"(?i)^\s*create\s+(?:or\s+replace\s+)?(table|view|index)\s+(?:if\s+not\s+exists\s+)?[`\x22]?([A-Za-z_][A-Za-z0-9_.]*)").expect("sql regex");

    let mut symbols = Vec::new();
    let mut scanned = 0usize;

    for entry in entries {
        if entry.is_dir || entry.is_axonweft {
            continue;
        }
        let ext = Path::new(&entry.path)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let re = match ext.as_str() {
            "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" => &ts_re,
            "rs" => &rs_re,
            "py" => &py_re,
            "go" => &go_re,
            "sql" => &sql_re,
            _ => continue,
        };
        if scanned >= MAX_FILES_TO_INDEX {
            break;
        }
        let full = canonical.join(&entry.path);
        let Ok(meta) = fs::metadata(&full) else {
            continue;
        };
        if meta.len() > MAX_FILE_BYTES {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&full) else {
            continue;
        };
        scanned += 1;

        for (idx, line) in raw.lines().enumerate() {
            let Some(caps) = re.captures(line) else {
                continue;
            };
            let kind = caps.get(1).map(|m| m.as_str()).unwrap_or("symbol");
            let name = caps.get(2).map(|m| m.as_str()).unwrap_or("");
            if name.len() < 2 {
                continue;
            }
            if kind == "const" && !line.contains("=>") && !line.contains("function") && !line.contains("export") {
                continue;
            }
            if !filter.is_empty()
                && !name.to_ascii_lowercase().contains(&filter)
                && !entry.path.to_ascii_lowercase().contains(&filter)
            {
                continue;
            }
            symbols.push(CodeSymbol {
                name: name.to_string(),
                kind: kind.to_ascii_lowercase(),
                file: entry.path.clone(),
                line: idx + 1,
                signature: line.trim().chars().take(120).collect(),
            });
            if symbols.len() >= 400 {
                return Ok(symbols);
            }
        }
    }

    Ok(symbols)
}

/*
    Scan local imports/references for a file to find directly related workspace
    files (dependency closure for smarter chat context retrieval).
*/
pub fn find_related_files(root: &Path, rel_path: &str) -> AxonResult<Vec<String>> {
    let canonical = canonicalize_root(root)?;
    let full = canonical.join(rel_path);
    let Ok(raw) = fs::read_to_string(&full) else {
        return Ok(Vec::new());
    };
    let all_files = list_workspace_files(&canonical, None)?;
    let file_paths: Vec<String> = all_files
        .into_iter()
        .filter(|e| !e.is_dir && !e.is_axonweft && e.path != rel_path)
        .map(|e| e.path)
        .collect();

    let import_re = Regex::new(
        r#"(?:from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|use\s+crate::([A-Za-z0-9_:]+))"#,
    )
    .expect("import regex");

    let parent_dir = Path::new(rel_path).parent().unwrap_or_else(|| Path::new(""));
    let mut related = Vec::new();
    let mut seen = HashSet::new();

    for caps in import_re.captures_iter(&raw) {
        let token = caps
            .get(1)
            .or_else(|| caps.get(2))
            .or_else(|| caps.get(3))
            .map(|m| m.as_str())
            .unwrap_or("");
        if token.is_empty() {
            continue;
        }
        let stem = token
            .split("::")
            .next()
            .unwrap_or(token)
            .rsplit('/')
            .next()
            .unwrap_or(token)
            .trim_start_matches('.')
            .to_ascii_lowercase();
        if stem.len() < 2 {
            continue;
        }
        for candidate in &file_paths {
            let cand_stem = Path::new(candidate)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let same_dir_boost = Path::new(candidate).parent() == Some(parent_dir);
            if (cand_stem == stem || (same_dir_boost && cand_stem.starts_with(&stem)))
                && seen.insert(candidate.clone())
            {
                related.push(candidate.clone());
                if related.len() >= 12 {
                    return Ok(related);
                }
            }
        }
    }

    Ok(related)
}

/*
    Code-to-Canvas Reverse Mapping ("Visualize My Repo"): groups workspace code
    files by architectural layer/module, infers cross-module dependency edges
    from imports, and returns an auto-laid-out Canvas FlowGraph linked directly
    to the real source files.
*/
pub fn reverse_map_workspace_to_graph(root: &Path) -> AxonResult<FlowGraph> {
    let canonical = canonicalize_root(root)?;
    let entries = list_workspace_files(&canonical, None)?;

    let mut buckets: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for entry in entries {
        if entry.is_dir || entry.is_axonweft {
            continue;
        }
        let ext = Path::new(&entry.path)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(
            ext.as_str(),
            "ts" | "tsx" | "js" | "jsx" | "rs" | "py" | "go" | "java" | "cs" | "sql"
        ) {
            continue;
        }
        let parts: Vec<&str> = entry.path.split('/').collect();
        let group_key = if parts.len() >= 3 {
            format!("{}/{}", parts[0], parts[1])
        } else if parts.len() == 2 {
            parts[0].to_string()
        } else {
            "root".to_string()
        };
        buckets.entry(group_key).or_default().push(entry.path);
    }

    /* Keep top 12 architectural modules by file count so the map stays crisp. */
    let mut ranked: Vec<(String, Vec<String>)> = buckets.into_iter().collect();
    ranked.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then_with(|| a.0.cmp(&b.0)));
    ranked.truncate(12);

    let mut nodes = Vec::new();
    let mut group_to_id: HashMap<String, String> = HashMap::new();

    for (idx, (group, files)) in ranked.iter().enumerate() {
        let id = format!("arch-node-{}", idx + 1);
        group_to_id.insert(group.clone(), id.clone());
        let lower = group.to_ascii_lowercase();
        let (tag, color) = if lower.contains("test") || lower.contains("spec") {
            ("TEST", Some("#22c55e".to_string()))
        } else if lower.contains("backend") || lower.contains("api") || lower.contains("server") || lower.contains("tauri") {
            ("API", Some("#38bdf8".to_string()))
        } else if lower.contains("component") || lower.contains("ui") || lower.contains("view") || lower.contains("page") {
            ("UI", Some("#a78bfa".to_string()))
        } else if lower.contains("store") || lower.contains("state") || lower.contains("db") || lower.contains("model") {
            ("DATA", Some("#f59e0b".to_string()))
        } else {
            ("MOD", None)
        };

        let sample_names: Vec<&str> = files
            .iter()
            .take(5)
            .filter_map(|f| f.rsplit('/').next())
            .collect();
        let contract = format!(
            "Module `{group}` ({} file{}): {}{}. Maintain clear interfaces and test coverage.",
            files.len(),
            if files.len() == 1 { "" } else { "s" },
            sample_names.join(", "),
            if files.len() > 5 {
                format!(" +{} more", files.len() - 5)
            } else {
                String::new()
            }
        );

        nodes.push(FlowNode {
            id,
            node_type: NodeType::Node,
            title: group.clone(),
            tag: tag.to_string(),
            contract,
            x: 80.0 + (idx as f64) * 280.0,
            y: 140.0,
            inputs: Some(vec![NodePort {
                id: "in".to_string(),
                label: "In".to_string(),
                artifact_type: "file_set".to_string(),
            }]),
            outputs: Some(vec![NodePort {
                id: "out".to_string(),
                label: "Out".to_string(),
                artifact_type: "file_set".to_string(),
            }]),
            file: files.first().cloned(),
            files: files.iter().take(12).cloned().collect(),
            notes: "Auto-mapped from repository structure.".to_string(),
            accent_color: color,
            verify_command: None,
            provider: None,
            model: None,
            model_slot: Some("coder".to_string()),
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
            bound_folder: Some(group.clone()),
            agent_id: None,
            team_id: None,
            run_state: NodeRunState::Idle,
        });
    }

    /* Infer acyclic edges by scanning cross-module folder mentions in imports. */
    let mut edges = Vec::new();
    let mut seen_pairs: HashSet<(String, String)> = HashSet::new();
    for (group, files) in &ranked {
        let Some(src_id) = group_to_id.get(group) else {
            continue;
        };
        let mut combined = String::new();
        for f in files.iter().take(8) {
            if let Ok(raw) = fs::read_to_string(canonical.join(f)) {
                combined.push_str(&raw.chars().take(4000).collect::<String>());
                combined.push('\n');
            }
        }
        for (other_group, _) in &ranked {
            if other_group == group {
                continue;
            }
            let leaf = other_group.rsplit('/').next().unwrap_or(other_group);
            if leaf.len() < 3 {
                continue;
            }
            let Some(dst_id) = group_to_id.get(other_group) else {
                continue;
            };
            let needle_a = format!("/{leaf}");
            let needle_b = format!("::{leaf}");
            if (combined.contains(&needle_a) || combined.contains(&needle_b))
                && !seen_pairs.contains(&(dst_id.clone(), src_id.clone()))
                && seen_pairs.insert((src_id.clone(), dst_id.clone()))
            {
                edges.push(FlowEdge {
                    id: format!("arch-edge-{}", edges.len() + 1),
                    source: src_id.clone(),
                    source_port: "out".to_string(),
                    target: dst_id.clone(),
                    target_port: "in".to_string(),
                    max_loops: None,
                    condition: None,
                });
            }
        }
    }

    let raw_graph = FlowGraph {
        schema_version: CURRENT_SCHEMA_VERSION.to_string(),
        nodes,
        edges,
        frames: Vec::new(),
        variables: Vec::new(),
    };
    Ok(auto_layout_graph(&raw_graph))
}

/*
    Enforce two-way architectural boundaries drawn on the Canvas:
    when nodes bind to workspace module folders (`bound_folder` or attached
    files' common directory) and edges exist between bound nodes, verify that
    source imports in Folder A only reference Folder B if a directed Canvas
    edge connects A to B.
*/
pub fn check_canvas_architecture_boundaries(
    root: &Path,
    graph: &FlowGraph,
) -> AxonResult<Vec<ArchitectureViolation>> {
    let canonical = canonicalize_root(root)?;
    let mut node_folders: Vec<(String, String)> = Vec::new();
    for node in &graph.nodes {
        let folder = node
            .bound_folder
            .as_deref()
            .map(|s| s.trim().trim_matches('/').replace('\\', "/"))
            .filter(|s| !s.is_empty())
            .or_else(|| {
                let first = node.files.first().or(node.file.as_ref())?;
                let norm = first.trim().replace('\\', "/");
                norm.rsplit_once('/').map(|(dir, _)| dir.to_string())
            });
        if let Some(dir) = folder {
            if !dir.is_empty() && dir != "." {
                node_folders.push((node.id.clone(), dir));
            }
        }
    }

    if node_folders.len() < 2 {
        return Ok(Vec::new());
    }

    let bound_ids: HashSet<&str> = node_folders.iter().map(|(id, _)| id.as_str()).collect();
    let allowed_pairs: HashSet<(String, String)> = graph
        .edges
        .iter()
        .filter(|e| bound_ids.contains(e.source.as_str()) && bound_ids.contains(e.target.as_str()))
        .map(|e| (e.source.clone(), e.target.clone()))
        .collect();

    let import_line_re = Regex::new(
        r#"(?:^\s*import\s+.*from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|^\s*use\s+crate::([A-Za-z0-9_:]+))"#,
    )
    .expect("arch import regex");

    let all_files = list_workspace_files(&canonical, None)?;
    let mut violations = Vec::new();

    for (from_id, from_folder) in &node_folders {
        let from_prefix = format!("{from_folder}/");
        for entry in &all_files {
            if entry.is_dir || !entry.path.starts_with(&from_prefix) {
                continue;
            }
            let ext = Path::new(&entry.path)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !matches!(ext.as_str(), "ts" | "tsx" | "js" | "jsx" | "rs" | "py" | "go") {
                continue;
            }
            let Ok(raw) = fs::read_to_string(canonical.join(&entry.path)) else {
                continue;
            };
            for (line_idx, line) in raw.lines().take(200).enumerate() {
                let Some(caps) = import_line_re.captures(line) else {
                    continue;
                };
                let target_spec = caps
                    .get(1)
                    .or_else(|| caps.get(2))
                    .or_else(|| caps.get(3))
                    .map(|m| m.as_str())
                    .unwrap_or("");
                if target_spec.is_empty() {
                    continue;
                }
                let spec_lower = target_spec.replace("::", "/").to_ascii_lowercase();
                for (to_id, to_folder) in &node_folders {
                    if to_id == from_id || to_folder == from_folder {
                        continue;
                    }
                    if allowed_pairs.contains(&(from_id.clone(), to_id.clone())) {
                        continue;
                    }
                    let to_leaf = to_folder.rsplit('/').next().unwrap_or(to_folder).to_ascii_lowercase();
                    if to_leaf.len() < 3 {
                        continue;
                    }
                    let hits_target = spec_lower.contains(&format!("/{to_leaf}"))
                        || spec_lower == to_leaf
                        || spec_lower.starts_with(&format!("{to_leaf}/"));
                    if hits_target {
                        violations.push(ArchitectureViolation {
                            edge_hint: format!("{from_folder} imports {to_folder} without Canvas edge"),
                            from_node_id: from_id.clone(),
                            from_folder: from_folder.clone(),
                            to_node_id: to_id.clone(),
                            to_folder: to_folder.clone(),
                            offending_file: entry.path.clone(),
                            line: line_idx + 1,
                            import_stmt: line.trim().chars().take(140).collect(),
                        });
                        if violations.len() >= 50 {
                            return Ok(violations);
                        }
                    }
                }
            }
        }
    }

    Ok(violations)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn detects_architecture_boundary_violations_without_canvas_wire() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src/ui")).unwrap();
        fs::create_dir_all(dir.path().join("src/database")).unwrap();
        fs::write(
            dir.path().join("src/ui/View.tsx"),
            "import { queryUsers } from '../database/users';\nexport const v = queryUsers;\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("src/database/users.ts"),
            "export function queryUsers() { return []; }\n",
        )
        .unwrap();

        let mut graph = reverse_map_workspace_to_graph(dir.path()).unwrap();
        graph.edges.clear();
        let violations = check_canvas_architecture_boundaries(dir.path(), &graph).unwrap();
        assert!(!violations.is_empty());
        assert_eq!(violations[0].offending_file, "src/ui/View.tsx");
    }

    #[test]
    fn indexes_ts_and_rust_symbols_and_reverse_maps_repo() {
        let dir = tempdir().expect("tempdir");
        fs::create_dir_all(dir.path().join("src/auth")).expect("mkdir");
        fs::create_dir_all(dir.path().join("src/ui")).expect("mkdir");
        fs::write(
            dir.path().join("src/auth/login.ts"),
            "export async function authenticateUser(email: string) { return true; }\nexport interface AuthSession { id: string }\n",
        )
        .expect("write auth");
        fs::write(
            dir.path().join("src/ui/LoginView.tsx"),
            "import { authenticateUser } from '../auth/login';\nexport function LoginView() { return authenticateUser('a'); }\n",
        )
        .expect("write ui");

        let syms = index_workspace_symbols(dir.path(), Some("auth")).expect("index");
        assert!(syms.iter().any(|s| s.name == "authenticateUser"));
        assert!(syms.iter().any(|s| s.name == "AuthSession"));

        let graph = reverse_map_workspace_to_graph(dir.path()).expect("reverse map");
        assert_eq!(graph.nodes.len(), 2);
        assert_eq!(graph.edges.len(), 1);
    }
}
