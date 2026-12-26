use std::path::PathBuf;
use std::process::ExitCode;
use axonweft_lib::backends::{execute_backend_request, ApprovalBroker, BackendRequest};
use axonweft_lib::compiler::{
    auto_layout_graph, compile_graph, interpolate_variables, lint_graph,
    resolve_effective_node_context,
};
use axonweft_lib::orchestrator::{
    evaluate_node_guardrails, execute_deterministic_gate, resolve_effective_provider_and_model,
};
use axonweft_lib::privacy::{audit_workspace_dependencies, ensure_provider_allowed_by_privacy};
use axonweft_lib::process::JobProcessHandle;
use axonweft_lib::storage::{load_global_config, load_project_config};
use axonweft_lib::symbols::reverse_map_workspace_to_graph;
use axonweft_lib::types::{AgentEvent, ApprovalMode, FlowGraph, WorkflowVariable};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

fn print_help() {
    println!(
        "axonweft-cli v{}\n\
         Headless CI/CD & CLI runner for Axonweft visual workflows.\n\n\
         USAGE:\n\
           axonweft-cli compile <flow.json> [--var key=value]\n\
           axonweft-cli lint <flow.json>\n\
           axonweft-cli auto-layout <flow.json> [--out <out.json>]\n\
           axonweft-cli reverse-map <workspace_dir> [--out <flow.json>]\n\
           axonweft-cli search <workspace_dir> <query>\n\
           axonweft-cli audit <workspace_dir>\n\
           axonweft-cli run <flow.json> --workspace <dir> [--var key=value] [--plan]\n",
        env!("CARGO_PKG_VERSION")
    );
}

fn load_flow_file(path: &PathBuf) -> Result<FlowGraph, String> {
    let raw = std::fs::read_to_string(path)
        .map_err(|e| format!("Failed to read flow file '{}': {e}", path.display()))?;
    serde_json::from_str::<FlowGraph>(&raw)
        .map_err(|e| format!("Invalid Axonweft flow JSON '{}': {e}", path.display()))
}

fn apply_var_overrides(graph: &mut FlowGraph, overrides: &[(String, String)]) {
    for (k, v) in overrides {
        if let Some(existing) = graph.variables.iter_mut().find(|var| var.key == *k) {
            existing.value = v.clone();
        } else {
            graph.variables.push(WorkflowVariable {
                key: k.clone(),
                description: k.clone(),
                default_value: String::new(),
                value: v.clone(),
            });
        }
    }
}

fn parse_var_flags(args: &[String]) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < args.len() {
        if args[i] == "--var" && i + 1 < args.len() {
            if let Some((k, v)) = args[i + 1].split_once('=') {
                out.push((k.trim().to_string(), v.trim().to_string()));
            }
            i += 2;
            continue;
        }
        i += 1;
    }
    out
}

fn find_flag_value(args: &[String], flag: &str) -> Option<String> {
    for i in 0..args.len() {
        if args[i] == flag && i + 1 < args.len() {
            return Some(args[i + 1].clone());
        }
    }
    None
}

async fn run_headless_flow(
    mut graph: FlowGraph,
    workspace: PathBuf,
    plan_only: bool,
) -> Result<(), String> {
    let folder_name = workspace
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace");
    let spec = compile_graph(folder_name, &graph);
    if let Some(err) = spec.lint_issues.iter().find(|i| i.severity == "error") {
        return Err(format!("Pre-flight lint error [{}]: {}", err.code, err.message));
    }

    let global = load_global_config().unwrap_or_default();
    let config = load_project_config(&workspace).unwrap_or_default();

    println!(
        "[axonweft-cli] Running {} nodes (spec hash {}, plan={plan_only})",
        spec.ordered_node_ids.len(),
        spec.hash
    );

    if plan_only {
        println!("{}", spec.markdown);
        return Ok(());
    }

    let ordered_nodes: Vec<_> = spec
        .ordered_node_ids
        .iter()
        .filter_map(|id| graph.nodes.iter().find(|n| &n.id == id).cloned())
        .collect();
    let mut summaries: Vec<String> = Vec::new();

    for (idx, node) in ordered_nodes.iter().enumerate() {
        let eff_ctx = resolve_effective_node_context(node, &graph.frames);
        let kind = node.execution_kind.trim().to_ascii_lowercase();
        println!(
            "[axonweft-cli] Stage {}/{}: {} [{}]",
            idx + 1,
            ordered_nodes.len(),
            node.title,
            kind
        );

        if kind == "gate" {
            let cmd = node
                .gate_command
                .as_deref()
                .or(node.verify_command.as_deref())
                .unwrap_or("");
            let resolved_cmd = interpolate_variables(cmd, &graph.variables);
            let (passed, code, output) = execute_deterministic_gate(
                &workspace,
                &resolved_cmd,
                node.gate_expect_regex.as_deref(),
                &config.deny_rules,
                180,
            )
            .await
            .map_err(|e| e.to_string())?;
            println!(
                "  Gate `{resolved_cmd}` -> {} (exit {})",
                if passed { "PASS" } else { "FAIL" },
                code.unwrap_or(-1)
            );
            if !passed {
                return Err(format!("Gate '{}' failed:\n{}", node.title, output));
            }
            summaries.push(format!("[Gate: {}] PASS", node.title));
            continue;
        }

        if kind == "review" {
            println!("  [Headless] Auto-passing human review gate '{}'", node.title);
            continue;
        }

        let (provider_id, model) =
            resolve_effective_provider_and_model(&global, &config, Some(node), Some(&eff_ctx), None);
        ensure_provider_allowed_by_privacy(&global, &provider_id).map_err(|e| e.to_string())?;

        let contract = interpolate_variables(&node.contract, &graph.variables);
        let prompt = format!(
            "Axonweft Headless Stage: {} [{}]\nContract:\n{contract}\nUpstream:\n{}\n",
            node.title,
            node.tag,
            summaries.join("\n")
        );

        let req = BackendRequest {
            workspace_root: workspace.clone(),
            provider_id: provider_id.clone(),
            model: model.clone(),
            system_prompt: None,
            prompt,
            attachments: Vec::new(),
            effort: config.effort,
            approval_mode: ApprovalMode::AcceptEdits,
            session_id: None,
            plan_only: false,
            strip_api_keys: config.strip_api_keys,
            antigravity_transport: config.antigravity_transport.clone(),
            custom_binary_override: global.custom_binary_paths.get(&provider_id).cloned(),
            custom_cli: global.custom_clis.iter().find(|c| c.id == provider_id).cloned(),
            custom_api_provider: global
                .custom_api_providers
                .iter()
                .find(|p| p.id == provider_id)
                .cloned(),
            direct_api_vendor: global.direct_api_vendor,
            direct_api_base_url: global.direct_api_base_url.clone(),
            local_ai_backend: global.local_ai_backend.clone(),
            local_ai_base_url: global.local_ai_base_url.clone(),
            mcp_servers: Vec::new(),
        };

        let (tx, mut rx) = mpsc::unbounded_channel::<AgentEvent>();
        let drain = tokio::spawn(async move {
            while rx.recv().await.is_some() {}
        });
        let res = execute_backend_request(
            req,
            tx,
            ApprovalBroker::default(),
            JobProcessHandle::new_kill_on_close(),
            CancellationToken::new(),
        )
        .await
        .map_err(|e| format!("Node '{}' failed on {provider_id}: {e}", node.title))?;
        let _ = drain.await;

        let empty_before = std::collections::BTreeMap::new();
        let _ = evaluate_node_guardrails(&workspace, &empty_before, &empty_before, &eff_ctx.guardrails);
        let first_line = res.lines().find(|l| !l.trim().is_empty()).unwrap_or("Done");
        summaries.push(format!("[{}] {first_line}", node.title));
    }

    graph.variables.clear();
    println!("[axonweft-cli] Completed all stages successfully.");
    Ok(())
}

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || matches!(args[0].as_str(), "-h" | "--help" | "help") {
        print_help();
        return ExitCode::SUCCESS;
    }

    match args[0].as_str() {
        "compile" => {
            let Some(path) = args.get(1) else {
                eprintln!("Missing <flow.json> argument.");
                return ExitCode::from(2);
            };
            match load_flow_file(&PathBuf::from(path)) {
                Ok(mut graph) => {
                    apply_var_overrides(&mut graph, &parse_var_flags(&args[2..]));
                    let spec = compile_graph("headless", &graph);
                    println!("{}", spec.markdown);
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("{e}");
                    ExitCode::from(1)
                }
            }
        }
        "lint" => {
            let Some(path) = args.get(1) else {
                eprintln!("Missing <flow.json> argument.");
                return ExitCode::from(2);
            };
            match load_flow_file(&PathBuf::from(path)) {
                Ok(graph) => {
                    let issues = lint_graph(&graph);
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&issues).unwrap_or_else(|_| "[]".to_string())
                    );
                    if issues.iter().any(|i| i.severity == "error") {
                        ExitCode::from(1)
                    } else {
                        ExitCode::SUCCESS
                    }
                }
                Err(e) => {
                    eprintln!("{e}");
                    ExitCode::from(1)
                }
            }
        }
        "auto-layout" => {
            let Some(path) = args.get(1) else {
                eprintln!("Missing <flow.json> argument.");
                return ExitCode::from(2);
            };
            match load_flow_file(&PathBuf::from(path)) {
                Ok(graph) => {
                    let laid = auto_layout_graph(&graph);
                    let json = serde_json::to_string_pretty(&laid).unwrap_or_default();
                    if let Some(out) = find_flag_value(&args[2..], "--out") {
                        if let Err(e) = std::fs::write(&out, &json) {
                            eprintln!("Failed to write '{out}': {e}");
                            return ExitCode::from(1);
                        }
                        println!("Wrote laid-out flow to {out}");
                    } else {
                        println!("{json}");
                    }
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("{e}");
                    ExitCode::from(1)
                }
            }
        }
        "reverse-map" => {
            let dir = args
                .get(1)
                .map(PathBuf::from)
                .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
            match reverse_map_workspace_to_graph(&dir) {
                Ok(graph) => {
                    let json = serde_json::to_string_pretty(&graph).unwrap_or_default();
                    if let Some(out) = find_flag_value(&args[2..], "--out") {
                        if let Err(e) = std::fs::write(&out, &json) {
                            eprintln!("Failed to write '{out}': {e}");
                            return ExitCode::from(1);
                        }
                        println!("Wrote reverse-mapped flow to {out}");
                    } else {
                        println!("{json}");
                    }
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("{e}");
                    ExitCode::from(1)
                }
            }
        }
        "search" => {
            let dir = args
                .get(1)
                .map(PathBuf::from)
                .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
            let query = args.iter().skip(2).cloned().collect::<Vec<_>>().join(" ");
            if query.trim().is_empty() {
                eprintln!("Usage: axonweft-cli search <workspace_dir> <query>");
                return ExitCode::from(2);
            }
            match axonweft_lib::code_index::search_semantic_codebase(&dir, &query, 10) {
                Ok(hits) => {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&hits).unwrap_or_else(|_| "[]".to_string())
                    );
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("{e}");
                    ExitCode::from(1)
                }
            }
        }
        "audit" => {
            let dir = args
                .get(1)
                .map(PathBuf::from)
                .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
            match audit_workspace_dependencies(&dir) {
                Ok(issues) => {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&issues).unwrap_or_else(|_| "[]".to_string())
                    );
                    if issues.iter().any(|i| i.severity == "high") {
                        ExitCode::from(1)
                    } else {
                        ExitCode::SUCCESS
                    }
                }
                Err(e) => {
                    eprintln!("{e}");
                    ExitCode::from(1)
                }
            }
        }
        "run" => {
            let Some(path) = args.get(1) else {
                eprintln!("Missing <flow.json> argument.");
                return ExitCode::from(2);
            };
            let ws = find_flag_value(&args[2..], "--workspace")
                .map(PathBuf::from)
                .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
            let plan_only = args.iter().any(|a| a == "--plan");
            match load_flow_file(&PathBuf::from(path)) {
                Ok(mut graph) => {
                    apply_var_overrides(&mut graph, &parse_var_flags(&args[2..]));
                    match run_headless_flow(graph, ws, plan_only).await {
                        Ok(()) => ExitCode::SUCCESS,
                        Err(e) => {
                            eprintln!("Error: {e}");
                            ExitCode::from(1)
                        }
                    }
                }
                Err(e) => {
                    eprintln!("{e}");
                    ExitCode::from(1)
                }
            }
        }
        other => {
            eprintln!("Unknown command: {other}");
            print_help();
            ExitCode::from(2)
        }
    }
}
