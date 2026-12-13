use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use sha2::{Digest, Sha256};
use crate::types::{CompiledSpec, FlowGraph, FlowNode, LintIssue};

/*
    Run zero-LLM deterministic pre-flight linting, topological DAG ordering,
    canonical spec generation, and SHA-256 hashing over the active FlowGraph.
*/
pub fn compile_graph(folder_name: &str, graph: &FlowGraph) -> CompiledSpec {
    let lint_issues = lint_graph(graph);
    let ordered_node_ids = topological_order(graph);

    let node_map: HashMap<&str, &FlowNode> = graph
        .nodes
        .iter()
        .map(|node| (node.id.as_str(), node))
        .collect();

    let mut markdown = String::new();
    markdown.push_str(&format!("# Axonweft Specification: {folder_name}\n\n"));
    markdown.push_str(&format!(
        "Schema Version: `{}` | Nodes: {} | Edges: {}\n\n",
        graph.schema_version,
        graph.nodes.len(),
        graph.edges.len()
    ));

    markdown.push_str("## Execution Steps (Topological Order)\n\n");
    for (index, node_id) in ordered_node_ids.iter().enumerate() {
        let Some(node) = node_map.get(node_id.as_str()) else {
            continue;
        };
        let step_num = index + 1;
        let tag_label = if node.tag.trim().is_empty() {
            "NODE"
        } else {
            node.tag.trim()
        };
        markdown.push_str(&format!(
            "### {}. {} [`{}` / `{}`]\n",
            step_num,
            node.title.trim(),
            tag_label,
            node.id
        ));

        let inputs = node.resolved_inputs();
        if !inputs.is_empty() {
            let joined: Vec<String> = inputs.iter().map(|p| format!("`{}`", p.label)).collect();
            markdown.push_str(&format!("- Inputs: {}\n", joined.join(", ")));
        }

        let outputs = node.resolved_outputs();
        if !outputs.is_empty() {
            let joined: Vec<String> = outputs.iter().map(|p| format!("`{}`", p.label)).collect();
            markdown.push_str(&format!("- Outputs: {}\n", joined.join(", ")));
        }

        let mut all_files: Vec<&str> = Vec::new();
        if let Some(single) = node.file.as_deref().filter(|f| !f.trim().is_empty()) {
            all_files.push(single);
        }
        for f in &node.files {
            let trimmed = f.trim();
            if !trimmed.is_empty() && !all_files.contains(&trimmed) {
                all_files.push(trimmed);
            }
        }
        if !all_files.is_empty() {
            let joined: Vec<String> = all_files.iter().map(|f| format!("`{f}`")).collect();
            markdown.push_str(&format!("- Files: {}\n", joined.join(", ")));
        }
        if !node.notes.trim().is_empty() {
            markdown.push_str(&format!("- Notes: {}\n", node.notes.trim()));
        }
        if let Some(cmd) = node
            .verify_command
            .as_deref()
            .map(str::trim)
            .filter(|c| !c.is_empty())
        {
            markdown.push_str(&format!("- Verify Command: `{cmd}`\n"));
        }
        if let Some(provider) = node.provider.as_deref().filter(|p| !p.trim().is_empty()) {
            let model_suffix = node
                .model
                .as_deref()
                .filter(|m| !m.trim().is_empty())
                .map(|m| format!(" / `{m}`"))
                .unwrap_or_default();
            markdown.push_str(&format!("- Backend Route: `{provider}`{model_suffix}\n"));
        }

        let outgoing: Vec<String> = graph
            .edges
            .iter()
            .filter(|edge| edge.source == node.id)
            .map(|edge| {
                let src_label = outputs
                    .iter()
                    .find(|p| p.id == edge.source_port)
                    .map(|p| p.label.as_str())
                    .unwrap_or(edge.source_port.as_str());
                let target_node = node_map.get(edge.target.as_str()).copied();
                let target_title = target_node
                    .map(|target| target.title.as_str())
                    .unwrap_or(edge.target.as_str());
                let target_port_suffix = target_node
                    .and_then(|t| {
                        let t_ins = t.resolved_inputs();
                        if t_ins.len() > 1 {
                            t_ins
                                .into_iter()
                                .find(|p| p.id == edge.target_port)
                                .map(|p| format!(" (`{}`)", p.label))
                        } else {
                            None
                        }
                    })
                    .unwrap_or_default();
                format!("`{src_label}` -> `{target_title}`{target_port_suffix}")
            })
            .collect();

        if !outgoing.is_empty() {
            markdown.push_str(&format!("- Transitions: {}\n", outgoing.join(", ")));
        }

        markdown.push_str(&format!("\n{}\n\n", node.contract.trim()));
    }

    if !lint_issues.is_empty() {
        markdown.push_str("## Pre-Flight Lint Notes\n\n");
        for issue in &lint_issues {
            markdown.push_str(&format!(
                "- [{}] `{}`: {}\n",
                issue.severity.to_uppercase(),
                issue.code,
                issue.message
            ));
        }
        markdown.push('\n');
    }

    let hash = compute_sha256_short(&markdown);
    let estimated_tokens = std::cmp::max(1, markdown.len() / 4);

    CompiledSpec {
        markdown,
        hash,
        estimated_tokens,
        lint_issues,
        ordered_node_ids,
    }
}

pub fn lint_graph(graph: &FlowGraph) -> Vec<LintIssue> {
    let mut issues = Vec::new();
    let node_ids: HashSet<&str> = graph.nodes.iter().map(|n| n.id.as_str()).collect();

    if graph.nodes.is_empty() {
        issues.push(LintIssue {
            severity: "error".to_string(),
            code: "EMPTY_GRAPH".to_string(),
            message: "Flow has zero nodes. Add at least one node.".to_string(),
            node_id: None,
        });
        return issues;
    }

    let mut connected: HashSet<&str> = HashSet::new();

    for edge in &graph.edges {
        if !node_ids.contains(edge.source.as_str()) || !node_ids.contains(edge.target.as_str()) {
            issues.push(LintIssue {
                severity: "error".to_string(),
                code: "DANGLING_EDGE".to_string(),
                message: format!("Edge {} references a deleted node.", edge.id),
                node_id: None,
            });
            continue;
        }
        connected.insert(edge.source.as_str());
        connected.insert(edge.target.as_str());
    }

    for node in &graph.nodes {
        if node.title.trim().is_empty() {
            issues.push(LintIssue {
                severity: "error".to_string(),
                code: "EMPTY_TITLE".to_string(),
                message: format!("Node {} has an empty title.", node.id),
                node_id: Some(node.id.clone()),
            });
        }

        if node.contract.trim().len() < 8 {
            issues.push(LintIssue {
                severity: "warning".to_string(),
                code: "THIN_CONTRACT".to_string(),
                message: format!(
                    "Node '{}' has a very short description; add explicit details of what it does.",
                    node.title
                ),
                node_id: Some(node.id.clone()),
            });
        }

        if graph.nodes.len() > 1 && !connected.contains(node.id.as_str()) {
            issues.push(LintIssue {
                severity: "warning".to_string(),
                code: "DISCONNECTED_NODE".to_string(),
                message: format!("Node '{}' is disconnected from the flow.", node.title),
                node_id: Some(node.id.clone()),
            });
        }
    }

    if has_cycle(graph) {
        issues.push(LintIssue {
            severity: "error".to_string(),
            code: "GRAPH_CYCLE".to_string(),
            message: "Cycle detected in flow edges. DAG execution requires acyclic paths.".to_string(),
            node_id: None,
        });
    }

    issues
}

/*
    Compute a deterministic topological order using Kahn's algorithm with stable
    sorting by (x, y, id) so identical graphs hash identically.
*/
pub fn topological_order(graph: &FlowGraph) -> Vec<String> {
    let mut in_degree: HashMap<&str, usize> = HashMap::new();
    let mut adjacency: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut priority_key: BTreeMap<(i64, i64, String), String> = BTreeMap::new();

    for node in &graph.nodes {
        in_degree.insert(node.id.as_str(), 0);
        adjacency.entry(node.id.as_str()).or_default();
        priority_key.insert(node_sort_key(node), node.id.clone());
    }

    for edge in &graph.edges {
        if in_degree.contains_key(edge.source.as_str()) && in_degree.contains_key(edge.target.as_str()) {
            adjacency
                .entry(edge.source.as_str())
                .or_default()
                .push(edge.target.as_str());
            if let Some(deg) = in_degree.get_mut(edge.target.as_str()) {
                *deg += 1;
            }
        }
    }

    let mut ready = VecDeque::new();
    for id in priority_key.values() {
        if in_degree.get(id.as_str()).copied().unwrap_or(0) == 0 {
            ready.push_back(id.clone());
        }
    }

    let mut ordered = Vec::with_capacity(graph.nodes.len());
    while let Some(current) = ready.pop_front() {
        ordered.push(current.clone());
        if let Some(neighbors) = adjacency.get(current.as_str()) {
            let mut unlocked: Vec<&FlowNode> = Vec::new();
            for next in neighbors {
                if let Some(deg) = in_degree.get_mut(next) {
                    *deg = deg.saturating_sub(1);
                    if *deg == 0 {
                        if let Some(node) = graph.nodes.iter().find(|n| n.id == *next) {
                            unlocked.push(node);
                        }
                    }
                }
            }
            unlocked.sort_by_key(|node| node_sort_key(node));
            for node in unlocked {
                ready.push_back(node.id.clone());
            }
        }
    }

    /*
        Append any cyclic remainder in deterministic order so spec compilation
        never drops nodes while the linter still flags GRAPH_CYCLE.
    */
    if ordered.len() < graph.nodes.len() {
        let seen: HashSet<String> = ordered.iter().cloned().collect();
        for id in priority_key.values() {
            if !seen.contains(id) {
                ordered.push(id.clone());
            }
        }
    }

    ordered
}

fn has_cycle(graph: &FlowGraph) -> bool {
    let mut in_degree: HashMap<&str, usize> = graph
        .nodes
        .iter()
        .map(|n| (n.id.as_str(), 0usize))
        .collect();
    let mut adj: HashMap<&str, Vec<&str>> = HashMap::new();

    for edge in &graph.edges {
        if in_degree.contains_key(edge.source.as_str()) && in_degree.contains_key(edge.target.as_str()) {
            adj.entry(edge.source.as_str())
                .or_default()
                .push(edge.target.as_str());
            if let Some(deg) = in_degree.get_mut(edge.target.as_str()) {
                *deg += 1;
            }
        }
    }

    let mut queue: VecDeque<&str> = in_degree
        .iter()
        .filter_map(|(id, deg)| if *deg == 0 { Some(*id) } else { None })
        .collect();
    let mut visited = 0usize;

    while let Some(curr) = queue.pop_front() {
        visited += 1;
        if let Some(neighbors) = adj.get(curr) {
            for next in neighbors {
                if let Some(deg) = in_degree.get_mut(next) {
                    *deg = deg.saturating_sub(1);
                    if *deg == 0 {
                        queue.push_back(next);
                    }
                }
            }
        }
    }

    visited != graph.nodes.len()
}

fn node_sort_key(node: &FlowNode) -> (i64, i64, String) {
    (node.x.round() as i64, node.y.round() as i64, node.id.clone())
}

pub fn compute_sha256_short(content: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    let digest = hex::encode(hasher.finalize());
    format!("sha256:{}", &digest[..12])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{FlowEdge, NodePort, NodeRunState, NodeType, CURRENT_SCHEMA_VERSION};

    #[test]
    fn default_graph_compiles_deterministically_with_zero_errors() {
        let graph = FlowGraph::starter_template();
        let first = compile_graph("demo-api", &graph);
        let second = compile_graph("demo-api", &graph);

        assert_eq!(first.hash, second.hash);
        assert_eq!(first.ordered_node_ids.len(), graph.nodes.len());
        assert_eq!(first.ordered_node_ids[0], "node-trigger-1");
        assert!(first.lint_issues.iter().all(|i| i.severity != "error"));
        assert!(first.markdown.contains("- Outputs: `Valid`, `Invalid`"));
        assert!(first.markdown.contains("`Valid` -> `Execute Core Logic`"));
    }

    #[test]
    fn detects_cycle_and_empty_title_without_forcing_rigid_types() {
        let graph = FlowGraph {
            schema_version: CURRENT_SCHEMA_VERSION.to_string(),
            nodes: vec![
                FlowNode {
                    id: "a".to_string(),
                    node_type: NodeType::Node,
                    title: "Auth Check".to_string(),
                    tag: "AUTH".to_string(),
                    contract: "Check token validity".to_string(),
                    x: 0.0,
                    y: 0.0,
                    inputs: Some(vec![NodePort {
                        id: "in-1".to_string(),
                        label: "Token".to_string(),
                    }]),
                    outputs: Some(vec![
                        NodePort {
                            id: "out-1".to_string(),
                            label: "Allowed".to_string(),
                        },
                        NodePort {
                            id: "out-2".to_string(),
                            label: "Denied".to_string(),
                        },
                    ]),
                    file: None,
                    files: Vec::new(),
                    notes: String::new(),
                    accent_color: None,
                    verify_command: None,
                    provider: None,
                    model: None,
                    run_state: NodeRunState::Idle,
                },
                FlowNode {
                    id: "b".to_string(),
                    node_type: NodeType::Node,
                    title: "".to_string(),
                    tag: "STEP".to_string(),
                    contract: "Do work deterministically".to_string(),
                    x: 200.0,
                    y: 0.0,
                    inputs: Some(vec![NodePort {
                        id: "in-1".to_string(),
                        label: "In".to_string(),
                    }]),
                    outputs: Some(vec![NodePort {
                        id: "out-1".to_string(),
                        label: "Out".to_string(),
                    }]),
                    file: None,
                    files: Vec::new(),
                    notes: String::new(),
                    accent_color: None,
                    verify_command: None,
                    provider: None,
                    model: None,
                    run_state: NodeRunState::Idle,
                },
            ],
            edges: vec![
                FlowEdge {
                    id: "e1".to_string(),
                    source: "a".to_string(),
                    source_port: "out-1".to_string(),
                    target: "b".to_string(),
                    target_port: "in-1".to_string(),
                },
                FlowEdge {
                    id: "e2".to_string(),
                    source: "b".to_string(),
                    source_port: "out-1".to_string(),
                    target: "a".to_string(),
                    target_port: "in-1".to_string(),
                },
            ],
        };

        let issues = lint_graph(&graph);
        assert!(issues.iter().any(|i| i.code == "EMPTY_TITLE"));
        assert!(issues.iter().any(|i| i.code == "GRAPH_CYCLE"));
        assert!(!issues.iter().any(|i| i.code == "MISSING_TRIGGER"));
    }
}
