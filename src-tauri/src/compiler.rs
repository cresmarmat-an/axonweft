use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use sha2::{Digest, Sha256};
use crate::types::{
    CompiledNodeSection, CompiledSpec, FlowEdge, FlowFrame, FlowGraph, FlowNode,
    GraphDiffNodeChange, GraphDiffSummary, LintIssue, NodeGuardrails, NodePort, NodeRunState,
    NodeType, WorkflowVariable, CURRENT_SCHEMA_VERSION,
};

#[derive(Debug, Clone, Default)]
pub struct EffectiveNodeContext {
    pub files: Vec<String>,
    pub skills: Vec<String>,
    pub model_slot: Option<String>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub local_only: bool,
    pub guardrails: NodeGuardrails,
    pub frame_titles: Vec<String>,
}

/*
    Replace `{{key}}` workflow variable placeholders using active values
    (falling back to default values) so parameterized graphs compile and run
    deterministically across different features.
*/
pub fn interpolate_variables(text: &str, variables: &[WorkflowVariable]) -> String {
    if variables.is_empty() || !text.contains("{{") {
        return text.to_string();
    }
    let mut out = text.to_string();
    for var in variables {
        let key = var.key.trim();
        if key.is_empty() {
            continue;
        }
        let val = if !var.value.trim().is_empty() {
            var.value.trim()
        } else {
            var.default_value.trim()
        };
        if !val.is_empty() {
            out = out.replace(&format!("{{{{{key}}}}}"), val);
        }
    }
    out
}

/*
    Resolve all inherited files, skills, routing slots, local-only constraints,
    and guardrails from any visual Context Frames enclosing the given node.
*/
pub fn resolve_effective_node_context(node: &FlowNode, frames: &[FlowFrame]) -> EffectiveNodeContext {
    let mut ctx = EffectiveNodeContext::default();
    let cx = node.x + 134.0;
    let cy = node.y + 72.0;

    for frame in frames {
        let inside = cx >= frame.x
            && cx <= frame.x + frame.width
            && cy >= frame.y
            && cy <= frame.y + frame.height;
        if !inside {
            continue;
        }
        ctx.frame_titles.push(frame.title.clone());
        for f in &frame.files {
            let clean = f.trim();
            if !clean.is_empty() && !ctx.files.iter().any(|e| e == clean) {
                ctx.files.push(clean.to_string());
            }
        }
        for s in &frame.skills {
            let clean = s.trim();
            if !clean.is_empty() && !ctx.skills.iter().any(|e| e == clean) {
                ctx.skills.push(clean.to_string());
            }
        }
        if frame.local_only {
            ctx.local_only = true;
        }
        if ctx.model_slot.is_none() {
            ctx.model_slot = frame.model_slot.clone();
        }
        if ctx.provider.is_none() {
            ctx.provider = frame.provider.clone();
        }
        if ctx.model.is_none() {
            ctx.model = frame.model.clone();
        }
        if let Some(ref fg) = frame.guardrails {
            merge_guardrails(&mut ctx.guardrails, fg);
        }
    }

    if let Some(single) = node.file.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !ctx.files.iter().any(|e| e == single) {
            ctx.files.push(single.to_string());
        }
    }
    for f in &node.files {
        let clean = f.trim();
        if !clean.is_empty() && !ctx.files.iter().any(|e| e == clean) {
            ctx.files.push(clean.to_string());
        }
    }
    if node.model_slot.as_deref().is_some_and(|s| !s.trim().is_empty()) {
        ctx.model_slot = node.model_slot.clone();
    }
    if node.provider.as_deref().is_some_and(|s| !s.trim().is_empty()) {
        ctx.provider = node.provider.clone();
    }
    if node.model.as_deref().is_some_and(|s| !s.trim().is_empty()) {
        ctx.model = node.model.clone();
    }
    if let Some(ref ng) = node.guardrails {
        merge_guardrails(&mut ctx.guardrails, ng);
    }

    ctx
}

fn merge_guardrails(dst: &mut NodeGuardrails, src: &NodeGuardrails) {
    for p in &src.allowed_paths {
        let clean = p.trim();
        if !clean.is_empty() && !dst.allowed_paths.iter().any(|e| e == clean) {
            dst.allowed_paths.push(clean.to_string());
        }
    }
    if let Some(max_lines) = src.max_changed_lines {
        dst.max_changed_lines = Some(
            dst.max_changed_lines
                .map(|cur| cur.min(max_lines))
                .unwrap_or(max_lines),
        );
    }
    if src.forbid_new_dependencies {
        dst.forbid_new_dependencies = true;
    }
    if src.require_verify_pass {
        dst.require_verify_pass = true;
    }
    if let Some(loops) = src.max_loops {
        dst.max_loops = Some(loops);
    }
}

/*
    Run zero-LLM deterministic pre-flight linting, variable interpolation,
    frame scope inheritance, topological DAG ordering, live Node<->Spec X-Ray
    line mapping, canonical Markdown spec generation, and SHA-256 hashing.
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
        "Schema Version: `{}` | Nodes: {} | Edges: {} | Frames: {} | Variables: {}\n\n",
        graph.schema_version,
        graph.nodes.len(),
        graph.edges.len(),
        graph.frames.len(),
        graph.variables.len()
    ));

    if !graph.variables.is_empty() {
        markdown.push_str("## Workflow Parameters\n\n");
        for var in &graph.variables {
            let val = if !var.value.trim().is_empty() {
                var.value.trim()
            } else {
                var.default_value.trim()
            };
            markdown.push_str(&format!("- `{{{{{}}}}}` = `{}`", var.key.trim(), val));
            if !var.description.trim().is_empty() {
                markdown.push_str(&format!(" ({})", var.description.trim()));
            }
            markdown.push('\n');
        }
        markdown.push('\n');
    }

    markdown.push_str("## Execution Steps (Topological Order)\n\n");
    let mut node_sections = Vec::new();

    for (index, node_id) in ordered_node_ids.iter().enumerate() {
        let Some(node) = node_map.get(node_id.as_str()) else {
            continue;
        };
        let start_line = markdown.lines().count() + 1;
        let sec_start_byte = markdown.len();

        let step_num = index + 1;
        let tag_label = if node.tag.trim().is_empty() {
            "NODE"
        } else {
            node.tag.trim()
        };
        let title = interpolate_variables(node.title.trim(), &graph.variables);
        let heading = format!(
            "### {}. {} [`{}` / `{}`]",
            step_num, title, tag_label, node.id
        );
        markdown.push_str(&heading);
        markdown.push('\n');

        let eff = resolve_effective_node_context(node, &graph.frames);
        let exec_kind = if node.execution_kind.trim().is_empty() {
            "ai"
        } else {
            node.execution_kind.trim()
        };
        if exec_kind != "ai" {
            markdown.push_str(&format!("- Execution Kind: `{exec_kind}`\n"));
        }
        if !eff.frame_titles.is_empty() {
            markdown.push_str(&format!(
                "- Context Frames: {}\n",
                eff.frame_titles
                    .iter()
                    .map(|t| format!("`{t}`"))
                    .collect::<Vec<_>>()
                    .join(", ")
            ));
        }

        let inputs = node.resolved_inputs();
        if !inputs.is_empty() {
            let joined: Vec<String> = inputs
                .iter()
                .map(|p| {
                    if p.artifact_type.is_empty() || p.artifact_type == "any" {
                        format!("`{}`", p.label)
                    } else {
                        format!("`{}:{}`", p.label, p.artifact_type)
                    }
                })
                .collect();
            markdown.push_str(&format!("- Inputs: {}\n", joined.join(", ")));
        }

        let outputs = node.resolved_outputs();
        if !outputs.is_empty() {
            let joined: Vec<String> = outputs
                .iter()
                .map(|p| {
                    if p.artifact_type.is_empty() || p.artifact_type == "any" {
                        format!("`{}`", p.label)
                    } else {
                        format!("`{}:{}`", p.label, p.artifact_type)
                    }
                })
                .collect();
            markdown.push_str(&format!("- Outputs: {}\n", joined.join(", ")));
        }

        if !eff.files.is_empty() {
            let joined: Vec<String> = eff
                .files
                .iter()
                .map(|f| format!("`{}`", interpolate_variables(f, &graph.variables)))
                .collect();
            markdown.push_str(&format!("- Files: {}\n", joined.join(", ")));
        }
        if !eff.skills.is_empty() {
            let joined: Vec<String> = eff.skills.iter().map(|s| format!("`{s}`")).collect();
            markdown.push_str(&format!("- Inherited Skills: {}\n", joined.join(", ")));
        }
        if !node.notes.trim().is_empty() {
            markdown.push_str(&format!(
                "- Notes: {}\n",
                interpolate_variables(node.notes.trim(), &graph.variables)
            ));
        }
        if let Some(gate_cmd) = node
            .gate_command
            .as_deref()
            .map(str::trim)
            .filter(|c| !c.is_empty())
        {
            markdown.push_str(&format!(
                "- Deterministic Gate Command: `{}`\n",
                interpolate_variables(gate_cmd, &graph.variables)
            ));
        }
        if let Some(cmd) = node
            .verify_command
            .as_deref()
            .map(str::trim)
            .filter(|c| !c.is_empty())
        {
            markdown.push_str(&format!(
                "- Verify Command: `{}`\n",
                interpolate_variables(cmd, &graph.variables)
            ));
        }
        if let Some(ref slot) = eff.model_slot {
            if !slot.trim().is_empty() {
                markdown.push_str(&format!("- Model Slot: `@slot:{}`\n", slot.trim()));
            }
        }
        if let Some(provider) = eff.provider.as_deref().filter(|p| !p.trim().is_empty()) {
            let model_suffix = eff
                .model
                .as_deref()
                .filter(|m| !m.trim().is_empty())
                .map(|m| format!(" / `{m}`"))
                .unwrap_or_default();
            markdown.push_str(&format!("- Backend Route: `{provider}`{model_suffix}\n"));
        }
        if eff.local_only {
            markdown.push_str("- Privacy Policy: `local-only` (cloud providers blocked)\n");
        }
        if !eff.guardrails.allowed_paths.is_empty()
            || eff.guardrails.max_changed_lines.is_some()
            || eff.guardrails.forbid_new_dependencies
            || eff.guardrails.require_verify_pass
        {
            let mut rules = Vec::new();
            if !eff.guardrails.allowed_paths.is_empty() {
                rules.push(format!(
                    "allowed_paths=[{}]",
                    eff.guardrails.allowed_paths.join(", ")
                ));
            }
            if let Some(max_l) = eff.guardrails.max_changed_lines {
                rules.push(format!("max_changed_lines={max_l}"));
            }
            if eff.guardrails.forbid_new_dependencies {
                rules.push("forbid_new_dependencies".to_string());
            }
            if eff.guardrails.require_verify_pass {
                rules.push("require_verify_pass".to_string());
            }
            markdown.push_str(&format!("- Enforced Guardrails: {}\n", rules.join("; ")));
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
                    .map(|target| interpolate_variables(target.title.as_str(), &graph.variables))
                    .unwrap_or_else(|| edge.target.clone());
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

        let contract = interpolate_variables(node.contract.trim(), &graph.variables);
        markdown.push_str(&format!("\n{contract}\n\n"));

        let end_line = markdown.lines().count();
        let sec_len = markdown.len().saturating_sub(sec_start_byte);
        node_sections.push(CompiledNodeSection {
            node_id: node.id.clone(),
            heading,
            start_line,
            end_line,
            estimated_tokens: std::cmp::max(1, sec_len / 4),
        });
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
        node_sections,
    }
}

pub fn lint_graph(graph: &FlowGraph) -> Vec<LintIssue> {
    let mut issues = Vec::new();
    let node_map: HashMap<&str, &FlowNode> = graph
        .nodes
        .iter()
        .map(|n| (n.id.as_str(), n))
        .collect();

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
    let mut has_gate_or_test = false;

    for edge in &graph.edges {
        let (Some(src), Some(dst)) = (
            node_map.get(edge.source.as_str()),
            node_map.get(edge.target.as_str()),
        ) else {
            issues.push(LintIssue {
                severity: "error".to_string(),
                code: "DANGLING_EDGE".to_string(),
                message: format!("Edge {} references a deleted node.", edge.id),
                node_id: None,
            });
            continue;
        };
        connected.insert(edge.source.as_str());
        connected.insert(edge.target.as_str());

        /* Typed Artifact Plug Validation */
        let src_type = src
            .resolved_outputs()
            .into_iter()
            .find(|p| p.id == edge.source_port)
            .map(|p| p.artifact_type)
            .unwrap_or_default();
        let dst_type = dst
            .resolved_inputs()
            .into_iter()
            .find(|p| p.id == edge.target_port)
            .map(|p| p.artifact_type)
            .unwrap_or_default();
        if !src_type.is_empty()
            && src_type != "any"
            && !dst_type.is_empty()
            && dst_type != "any"
            && src_type != dst_type
        {
            issues.push(LintIssue {
                severity: "warning".to_string(),
                code: "ARTIFACT_TYPE_MISMATCH".to_string(),
                message: format!(
                    "Wire '{}' -> '{}' connects `{}` output to `{}` input.",
                    src.title, dst.title, src_type, dst_type
                ),
                node_id: Some(dst.id.clone()),
            });
        }
    }

    for node in &graph.nodes {
        let lower_tag = node.tag.trim().to_ascii_lowercase();
        let lower_title = node.title.trim().to_ascii_lowercase();
        if node.execution_kind == "gate"
            || node.verify_command.as_deref().is_some_and(|c| !c.trim().is_empty())
            || lower_tag.contains("test")
            || lower_tag.contains("verify")
            || lower_title.contains("test")
            || lower_title.contains("verify")
        {
            has_gate_or_test = true;
        }

        if node.title.trim().is_empty() {
            issues.push(LintIssue {
                severity: "error".to_string(),
                code: "EMPTY_TITLE".to_string(),
                message: format!("Node {} has an empty title.", node.id),
                node_id: Some(node.id.clone()),
            });
        }

        if node.execution_kind == "gate" {
            let has_cmd = node
                .gate_command
                .as_deref()
                .or(node.verify_command.as_deref())
                .is_some_and(|s| !s.trim().is_empty());
            if !has_cmd {
                issues.push(LintIssue {
                    severity: "error".to_string(),
                    code: "GATE_MISSING_COMMAND".to_string(),
                    message: format!(
                        "Deterministic Gate node '{}' requires a shell command to evaluate.",
                        node.title
                    ),
                    node_id: Some(node.id.clone()),
                });
            }
        }

        let trimmed_contract = node.contract.trim();
        let lower_contract = trimmed_contract.to_ascii_lowercase();
        if node.execution_kind == "ai" && trimmed_contract.len() < 8 {
            issues.push(LintIssue {
                severity: "warning".to_string(),
                code: "THIN_CONTRACT".to_string(),
                message: format!(
                    "Node '{}' has a very short description; add explicit details of what it does.",
                    node.title
                ),
                node_id: Some(node.id.clone()),
            });
        } else if node.execution_kind == "ai"
            && (lower_contract == "make it better"
                || lower_contract == "fix it"
                || lower_contract == "improve this"
                || lower_contract == "do it"
                || lower_contract == "update code")
        {
            issues.push(LintIssue {
                severity: "warning".to_string(),
                code: "VAGUE_CONTRACT".to_string(),
                message: format!(
                    "Node '{}' contract is ambiguous; add concrete acceptance criteria.",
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

    if graph.nodes.len() >= 2 && !has_gate_or_test {
        issues.push(LintIssue {
            severity: "warning".to_string(),
            code: "UNVERIFIED_FLOW".to_string(),
            message: "Flow has no verify command or deterministic Test/Gate node. Add a verify command or Gate node for deterministic validation.".to_string(),
            node_id: None,
        });
    }

    /* Static Parallel Branch File-Ownership Conflict Check */
    let reachability = compute_reachability(graph);
    let eff_files: HashMap<&str, HashSet<String>> = graph
        .nodes
        .iter()
        .map(|n| {
            let ctx = resolve_effective_node_context(n, &graph.frames);
            let set: HashSet<String> = ctx
                .files
                .into_iter()
                .map(|f| f.replace('\\', "/").to_ascii_lowercase())
                .collect();
            (n.id.as_str(), set)
        })
        .collect();

    for i in 0..graph.nodes.len() {
        for j in (i + 1)..graph.nodes.len() {
            let a = &graph.nodes[i];
            let b = &graph.nodes[j];
            if a.execution_kind != "ai" || b.execution_kind != "ai" {
                continue;
            }
            let a_reaches_b = reachability
                .get(a.id.as_str())
                .is_some_and(|set| set.contains(b.id.as_str()));
            let b_reaches_a = reachability
                .get(b.id.as_str())
                .is_some_and(|set| set.contains(a.id.as_str()));
            if !a_reaches_b && !b_reaches_a {
                if let (Some(fa), Some(fb)) = (eff_files.get(a.id.as_str()), eff_files.get(b.id.as_str())) {
                    if let Some(shared) = fa.intersection(fb).next() {
                        issues.push(LintIssue {
                            severity: "warning".to_string(),
                            code: "PARALLEL_FILE_CONFLICT".to_string(),
                            message: format!(
                                "Parallel nodes '{}' and '{}' both target '{}'. Connect them sequentially or separate file scopes.",
                                a.title, b.title, shared
                            ),
                            node_id: Some(b.id.clone()),
                        });
                    }
                }
            }
        }
    }

    if has_cycle(graph) {
        let has_bounded_gate_loop = graph.edges.iter().any(|e| {
            let port_lower = e.source_port.to_ascii_lowercase();
            let is_retry_port = port_lower == "fail" || port_lower == "false" || port_lower == "retry";
            let src_is_gate = node_map
                .get(e.source.as_str())
                .is_some_and(|n| n.execution_kind == "gate" || n.guardrails.as_ref().and_then(|g| g.max_loops).is_some());
            is_retry_port && src_is_gate
        });
        if has_bounded_gate_loop {
            issues.push(LintIssue {
                severity: "warning".to_string(),
                code: "BOUNDED_RETRY_LOOP".to_string(),
                message: "Conditional retry loop detected via Gate/Fail branch (bounded by maxLoops during execution).".to_string(),
                node_id: None,
            });
        } else {
            issues.push(LintIssue {
                severity: "error".to_string(),
                code: "GRAPH_CYCLE".to_string(),
                message: "Cycle detected in flow edges. DAG execution requires acyclic paths (or a bounded Gate fail-retry loop).".to_string(),
                node_id: None,
            });
        }
    }

    issues
}

fn compute_reachability(graph: &FlowGraph) -> HashMap<&str, HashSet<&str>> {
    let mut adj: HashMap<&str, Vec<&str>> = HashMap::new();
    for edge in &graph.edges {
        adj.entry(edge.source.as_str())
            .or_default()
            .push(edge.target.as_str());
    }
    let mut out = HashMap::new();
    for node in &graph.nodes {
        let mut visited = HashSet::new();
        let mut q = VecDeque::new();
        q.push_back(node.id.as_str());
        while let Some(curr) = q.pop_front() {
            if let Some(nexts) = adj.get(curr) {
                for &n in nexts {
                    if visited.insert(n) {
                        q.push_back(n);
                    }
                }
            }
        }
        out.insert(node.id.as_str(), visited);
    }
    out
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

/*
    Layered left-to-right Sugiyama-style auto-layout ("Tidy Flow") snapping
    all nodes into neat evenly spaced columns with zero overlap.
*/
pub fn auto_layout_graph(graph: &FlowGraph) -> FlowGraph {
    let mut next = graph.clone();
    if next.nodes.is_empty() {
        return next;
    }

    let order = topological_order(&next);
    let mut incoming: HashMap<&str, Vec<&str>> = HashMap::new();
    for e in &next.edges {
        incoming
            .entry(e.target.as_str())
            .or_default()
            .push(e.source.as_str());
    }

    let mut layer_of: HashMap<String, usize> = HashMap::new();
    for id in &order {
        let mut best = 0usize;
        if let Some(preds) = incoming.get(id.as_str()) {
            for &p in preds {
                if let Some(&pl) = layer_of.get(p) {
                    best = best.max(pl + 1);
                }
            }
        }
        layer_of.insert(id.clone(), best);
    }

    let mut columns: BTreeMap<usize, Vec<String>> = BTreeMap::new();
    for id in &order {
        let col = layer_of.get(id).copied().unwrap_or(0);
        columns.entry(col).or_default().push(id.clone());
    }

    let col_gap = 352.0;
    let row_gap = 224.0;
    let start_x = 80.0;
    let center_y = 260.0;

    let mut coords: HashMap<String, (f64, f64)> = HashMap::new();
    for (col_idx, ids) in &columns {
        let count = ids.len() as f64;
        let total_h = (count - 1.0).max(0.0) * row_gap;
        let top_y = (center_y - total_h / 2.0).max(64.0);
        let x = start_x + (*col_idx as f64) * col_gap;
        for (row_idx, id) in ids.iter().enumerate() {
            let y = (top_y + (row_idx as f64) * row_gap).round();
            coords.insert(id.clone(), (x.round(), y));
        }
    }

    for node in &mut next.nodes {
        if let Some(&(x, y)) = coords.get(&node.id) {
            node.x = x;
            node.y = y;
        }
    }
    next
}

/*
    Compute a clean visual diff summary between two FlowGraph revisions
    (snapshots or Git HEAD vs working copy).
*/
pub fn diff_flow_graphs(before: &FlowGraph, after: &FlowGraph) -> GraphDiffSummary {
    let b_nodes: HashMap<&str, &FlowNode> = before.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let a_nodes: HashMap<&str, &FlowNode> = after.nodes.iter().map(|n| (n.id.as_str(), n)).collect();

    let mut added_nodes = 0usize;
    let mut removed_nodes = 0usize;
    let mut modified_nodes = 0usize;
    let mut changes = Vec::new();

    for a in &after.nodes {
        match b_nodes.get(a.id.as_str()) {
            None => {
                added_nodes += 1;
                changes.push(GraphDiffNodeChange {
                    node_id: a.id.clone(),
                    title: a.title.clone(),
                    change: "added".to_string(),
                    details: vec![format!("New {} node", a.execution_kind)],
                });
            }
            Some(b) => {
                let mut diffs = Vec::new();
                if a.title != b.title {
                    diffs.push(format!("Title: '{}' -> '{}'", b.title, a.title));
                }
                if a.contract != b.contract {
                    diffs.push("Contract updated".to_string());
                }
                if a.execution_kind != b.execution_kind {
                    diffs.push(format!("Kind: {} -> {}", b.execution_kind, a.execution_kind));
                }
                if a.provider != b.provider || a.model != b.model || a.model_slot != b.model_slot {
                    diffs.push("Model / slot route changed".to_string());
                }
                if a.files != b.files || a.file != b.file {
                    diffs.push("Linked files changed".to_string());
                }
                if a.verify_command != b.verify_command || a.gate_command != b.gate_command {
                    diffs.push("Verify / gate command changed".to_string());
                }
                if a.guardrails != b.guardrails {
                    diffs.push("Guardrails updated".to_string());
                }
                if !diffs.is_empty() {
                    modified_nodes += 1;
                    changes.push(GraphDiffNodeChange {
                        node_id: a.id.clone(),
                        title: a.title.clone(),
                        change: "modified".to_string(),
                        details: diffs,
                    });
                }
            }
        }
    }

    for b in &before.nodes {
        if !a_nodes.contains_key(b.id.as_str()) {
            removed_nodes += 1;
            changes.push(GraphDiffNodeChange {
                node_id: b.id.clone(),
                title: b.title.clone(),
                change: "removed".to_string(),
                details: vec!["Node deleted".to_string()],
            });
        }
    }

    let edge_key = |e: &FlowEdge| format!("{}:{}->{}:{}", e.source, e.source_port, e.target, e.target_port);
    let b_edges: HashSet<String> = before.edges.iter().map(edge_key).collect();
    let a_edges: HashSet<String> = after.edges.iter().map(edge_key).collect();
    let added_edges = a_edges.difference(&b_edges).count();
    let removed_edges = b_edges.difference(&a_edges).count();

    GraphDiffSummary {
        added_nodes,
        removed_nodes,
        modified_nodes,
        added_edges,
        removed_edges,
        changes,
    }
}

/*
    Generate a clean, model-agnostic multi-node DAG blueprint directly from a
    plain-English goal, wired with Architect -> Coder -> Deterministic Gate ->
    Reviewer -> Fixer (bounded retry) and parameterized variables.
*/
pub fn generate_flow_from_prompt(goal: &str, verify_cmd: Option<&str>) -> FlowGraph {
    let clean_goal = goal.trim();
    let summary = if clean_goal.is_empty() {
        "Implement requested feature with full tests".to_string()
    } else {
        clean_goal.to_string()
    };
    let gate_cmd = verify_cmd
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("npm test")
        .to_string();

    let graph = FlowGraph {
        schema_version: CURRENT_SCHEMA_VERSION.to_string(),
        frames: Vec::new(),
        variables: vec![WorkflowVariable {
            key: "goal".to_string(),
            default_value: summary.clone(),
            value: summary,
            description: "Primary feature or bug-fix objective".to_string(),
        }],
        nodes: vec![
            FlowNode {
                id: "gen-arch".to_string(),
                node_type: NodeType::Node,
                title: "Design Plan & Scope".to_string(),
                tag: "PLAN".to_string(),
                contract: "Inspect the codebase for {{goal}}. Produce a concrete file-by-file plan, interfaces, and edge cases before editing code.".to_string(),
                x: 80.0,
                y: 180.0,
                inputs: Some(Vec::new()),
                outputs: Some(vec![NodePort {
                    id: "out".to_string(),
                    label: "Plan".to_string(),
                    artifact_type: "plan".to_string(),
                }]),
                file: None,
                files: Vec::new(),
                notes: String::new(),
                accent_color: Some("#38bdf8".to_string()),
                verify_command: None,
                provider: None,
                model: None,
                model_slot: Some("architect".to_string()),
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
            },
            FlowNode {
                id: "gen-review-plan".to_string(),
                node_type: NodeType::Node,
                title: "Approve Architecture".to_string(),
                tag: "REVIEW".to_string(),
                contract: "Pause for human confirmation of the plan before writing code.".to_string(),
                x: 420.0,
                y: 180.0,
                inputs: Some(vec![NodePort {
                    id: "in".to_string(),
                    label: "Plan".to_string(),
                    artifact_type: "plan".to_string(),
                }]),
                outputs: Some(vec![NodePort {
                    id: "out".to_string(),
                    label: "Approved".to_string(),
                    artifact_type: "plan".to_string(),
                }]),
                file: None,
                files: Vec::new(),
                notes: String::new(),
                accent_color: Some("#f59e0b".to_string()),
                verify_command: None,
                provider: None,
                model: None,
                model_slot: None,
                execution_kind: "review".to_string(),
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
            },
            FlowNode {
                id: "gen-code".to_string(),
                node_type: NodeType::Node,
                title: "Implement Changes".to_string(),
                tag: "CODE".to_string(),
                contract: "Implement {{goal}} strictly following the approved plan and add unit tests covering core behavior and edge cases.".to_string(),
                x: 760.0,
                y: 180.0,
                inputs: Some(vec![NodePort {
                    id: "in".to_string(),
                    label: "Plan".to_string(),
                    artifact_type: "plan".to_string(),
                }]),
                outputs: Some(vec![NodePort {
                    id: "out".to_string(),
                    label: "Diff".to_string(),
                    artifact_type: "diff".to_string(),
                }]),
                file: None,
                files: Vec::new(),
                notes: String::new(),
                accent_color: Some("#6366f1".to_string()),
                verify_command: None,
                provider: None,
                model: None,
                model_slot: Some("coder".to_string()),
                execution_kind: "ai".to_string(),
                gate_command: None,
                gate_expect_regex: None,
                subflow_id: None,
                guardrails: Some(NodeGuardrails {
                    allowed_paths: Vec::new(),
                    max_changed_lines: None,
                    forbid_new_dependencies: false,
                    require_verify_pass: false,
                    max_loops: Some(3),
                }),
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
            },
            FlowNode {
                id: "gen-gate".to_string(),
                node_type: NodeType::Node,
                title: "Deterministic Test Gate".to_string(),
                tag: "GATE".to_string(),
                contract: "Run automated test and build verification with zero LLM tokens.".to_string(),
                x: 1100.0,
                y: 180.0,
                inputs: Some(vec![NodePort {
                    id: "in".to_string(),
                    label: "Diff".to_string(),
                    artifact_type: "diff".to_string(),
                }]),
                outputs: Some(vec![
                    NodePort {
                        id: "pass".to_string(),
                        label: "Pass".to_string(),
                        artifact_type: "test_report".to_string(),
                    },
                    NodePort {
                        id: "fail".to_string(),
                        label: "Fail".to_string(),
                        artifact_type: "error_trace".to_string(),
                    },
                ]),
                file: None,
                files: Vec::new(),
                notes: String::new(),
                accent_color: Some("#22c55e".to_string()),
                verify_command: Some(gate_cmd.clone()),
                provider: None,
                model: None,
                model_slot: None,
                execution_kind: "gate".to_string(),
                gate_command: Some(gate_cmd),
                gate_expect_regex: None,
                subflow_id: None,
                guardrails: Some(NodeGuardrails {
                    allowed_paths: Vec::new(),
                    max_changed_lines: None,
                    forbid_new_dependencies: false,
                    require_verify_pass: true,
                    max_loops: Some(3),
                }),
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
            },
            FlowNode {
                id: "gen-review-final".to_string(),
                node_type: NodeType::Node,
                title: "Security & Quality Audit".to_string(),
                tag: "AUDIT".to_string(),
                contract: "Audit the verified diff for regressions, security flaws, and clean edge-case handling; summarize final changes.".to_string(),
                x: 1440.0,
                y: 100.0,
                inputs: Some(vec![NodePort {
                    id: "in".to_string(),
                    label: "Report".to_string(),
                    artifact_type: "test_report".to_string(),
                }]),
                outputs: Some(Vec::new()),
                file: None,
                files: Vec::new(),
                notes: String::new(),
                accent_color: Some("#10b981".to_string()),
                verify_command: None,
                provider: None,
                model: None,
                model_slot: Some("reviewer".to_string()),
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
            },
            FlowNode {
                id: "gen-fix".to_string(),
                node_type: NodeType::Node,
                title: "Diagnose & Repair".to_string(),
                tag: "FIX".to_string(),
                contract: "Inspect the exact failing test output from the gate, fix root causes cleanly without disabling assertions, and prepare for re-verification.".to_string(),
                x: 1440.0,
                y: 310.0,
                inputs: Some(vec![NodePort {
                    id: "in".to_string(),
                    label: "Errors".to_string(),
                    artifact_type: "error_trace".to_string(),
                }]),
                outputs: Some(Vec::new()),
                file: None,
                files: Vec::new(),
                notes: String::new(),
                accent_color: Some("#ef4444".to_string()),
                verify_command: None,
                provider: None,
                model: None,
                model_slot: Some("architect".to_string()),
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
            },
        ],
        edges: vec![
            FlowEdge {
                id: "ge-1".to_string(),
                source: "gen-arch".to_string(),
                source_port: "out".to_string(),
                target: "gen-review-plan".to_string(),
                target_port: "in".to_string(),
                max_loops: None,
                condition: None,
            },
            FlowEdge {
                id: "ge-2".to_string(),
                source: "gen-review-plan".to_string(),
                source_port: "out".to_string(),
                target: "gen-code".to_string(),
                target_port: "in".to_string(),
                max_loops: None,
                condition: None,
            },
            FlowEdge {
                id: "ge-3".to_string(),
                source: "gen-code".to_string(),
                source_port: "out".to_string(),
                target: "gen-gate".to_string(),
                target_port: "in".to_string(),
                max_loops: None,
                condition: None,
            },
            FlowEdge {
                id: "ge-4".to_string(),
                source: "gen-gate".to_string(),
                source_port: "pass".to_string(),
                target: "gen-review-final".to_string(),
                target_port: "in".to_string(),
                max_loops: None,
                condition: None,
            },
            FlowEdge {
                id: "ge-5".to_string(),
                source: "gen-gate".to_string(),
                source_port: "fail".to_string(),
                target: "gen-fix".to_string(),
                target_port: "in".to_string(),
                max_loops: Some(3),
                condition: Some("fail".to_string()),
            },
        ],
    };

    auto_layout_graph(&graph)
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
        assert_eq!(first.node_sections.len(), graph.nodes.len());
        assert!(first.lint_issues.iter().all(|i| i.severity != "error"));
        assert!(first.markdown.contains("`Valid:plan` -> `Execute Core Logic`") || first.markdown.contains("`Valid` -> `Execute Core Logic`"));
    }

    #[test]
    fn detects_cycle_and_empty_title_without_forcing_rigid_types() {
        let graph = FlowGraph {
            schema_version: CURRENT_SCHEMA_VERSION.to_string(),
            frames: Vec::new(),
            variables: Vec::new(),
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
                        artifact_type: String::new(),
                    }]),
                    outputs: Some(vec![
                        NodePort {
                            id: "out-1".to_string(),
                            label: "Allowed".to_string(),
                            artifact_type: String::new(),
                        },
                        NodePort {
                            id: "out-2".to_string(),
                            label: "Denied".to_string(),
                            artifact_type: String::new(),
                        },
                    ]),
                    file: None,
                    files: Vec::new(),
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
                        artifact_type: String::new(),
                    }]),
                    outputs: Some(vec![NodePort {
                        id: "out-1".to_string(),
                        label: "Out".to_string(),
                        artifact_type: String::new(),
                    }]),
                    file: None,
                    files: Vec::new(),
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
                },
            ],
            edges: vec![
                FlowEdge {
                    id: "e1".to_string(),
                    source: "a".to_string(),
                    source_port: "out-1".to_string(),
                    target: "b".to_string(),
                    target_port: "in-1".to_string(),
                    max_loops: None,
                    condition: None,
                },
                FlowEdge {
                    id: "e2".to_string(),
                    source: "b".to_string(),
                    source_port: "out-1".to_string(),
                    target: "a".to_string(),
                    target_port: "in-1".to_string(),
                    max_loops: None,
                    condition: None,
                },
            ],
        };

        let issues = lint_graph(&graph);
        assert!(issues.iter().any(|i| i.code == "EMPTY_TITLE"));
        assert!(issues.iter().any(|i| i.code == "GRAPH_CYCLE"));
        assert!(!issues.iter().any(|i| i.code == "MISSING_TRIGGER"));
    }

    #[test]
    fn interpolates_variables_inherits_frames_auto_layouts_and_diffs() {
        let mut graph = generate_flow_from_prompt("Add OAuth login", Some("cargo test"));
        graph.frames.push(FlowFrame {
            id: "f1".to_string(),
            title: "Auth Zone".to_string(),
            x: 0.0,
            y: 0.0,
            width: 2000.0,
            height: 800.0,
            color: Some("#38bdf8".to_string()),
            files: vec!["src/auth.rs".to_string()],
            skills: vec!["security".to_string()],
            model_slot: None,
            provider: None,
            model: None,
            local_only: true,
            guardrails: None,
        });

        let compiled = compile_graph("demo", &graph);
        assert!(compiled.markdown.contains("Add OAuth login"));
        assert!(compiled.markdown.contains("Auth Zone"));
        assert!(compiled.markdown.contains("src/auth.rs"));
        assert!(compiled.markdown.contains("local-only"));
        assert_eq!(compiled.node_sections.len(), 6);

        let mut modified = graph.clone();
        modified.nodes[0].title = "Updated Plan".to_string();
        let diff = diff_flow_graphs(&graph, &modified);
        assert_eq!(diff.modified_nodes, 1);
        assert_eq!(diff.added_nodes, 0);
    }
}
