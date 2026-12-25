use std::collections::HashMap;
use serde::{Deserialize, Serialize};

pub const CURRENT_SCHEMA_VERSION: &str = "1.0";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum NodeType {
    #[default]
    Node,
    Trigger,
    Decision,
    Action,
    Error,
    Constraint,
}

impl NodeType {
    pub fn default_tag(self) -> &'static str {
        match self {
            Self::Node => "NODE",
            Self::Trigger => "ENTRY",
            Self::Decision => "GUARD",
            Self::Action => "STEP",
            Self::Error => "ERR",
            Self::Constraint => "TEST",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NodePort {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum NodeRunState {
    #[default]
    Idle,
    Queued,
    Running,
    WaitingApproval,
    Verified,
    Failed,
    Canceled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowNode {
    pub id: String,
    #[serde(rename = "type", default)]
    pub node_type: NodeType,
    pub title: String,
    #[serde(default)]
    pub tag: String,
    #[serde(default)]
    pub contract: String,
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub inputs: Option<Vec<NodePort>>,
    #[serde(default)]
    pub outputs: Option<Vec<NodePort>>,
    #[serde(default)]
    pub file: Option<String>,
    #[serde(default)]
    pub files: Vec<String>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub accent_color: Option<String>,
    #[serde(default)]
    pub verify_command: Option<String>,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub run_state: NodeRunState,
}

impl FlowNode {
    pub fn resolved_inputs(&self) -> Vec<NodePort> {
        if let Some(ref custom) = self.inputs {
            return custom.clone();
        }
        match self.node_type {
            NodeType::Trigger => Vec::new(),
            _ => vec![NodePort {
                id: "in".to_string(),
                label: "In".to_string(),
            }],
        }
    }

    pub fn resolved_outputs(&self) -> Vec<NodePort> {
        if let Some(ref custom) = self.outputs {
            return custom.clone();
        }
        match self.node_type {
            NodeType::Decision => vec![
                NodePort {
                    id: "true".to_string(),
                    label: "True".to_string(),
                },
                NodePort {
                    id: "false".to_string(),
                    label: "False".to_string(),
                },
            ],
            NodeType::Error | NodeType::Constraint => Vec::new(),
            _ => vec![NodePort {
                id: "out".to_string(),
                label: "Out".to_string(),
            }],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowEdge {
    pub id: String,
    pub source: String,
    pub source_port: String,
    pub target: String,
    pub target_port: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowGraph {
    #[serde(default = "default_schema_version")]
    pub schema_version: String,
    pub nodes: Vec<FlowNode>,
    pub edges: Vec<FlowEdge>,
}

fn default_schema_version() -> String {
    CURRENT_SCHEMA_VERSION.to_string()
}

fn default_verify_max_iterations() -> u8 {
    3
}

/*
    New workspaces start with a clean empty canvas instead of dummy nodes.
*/
impl Default for FlowGraph {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION.to_string(),
            nodes: Vec::new(),
            edges: Vec::new(),
        }
    }
}

impl FlowGraph {
    pub fn starter_template() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION.to_string(),
            nodes: vec![
                FlowNode {
                    id: "node-trigger-1".to_string(),
                    node_type: NodeType::Node,
                    title: "Entry Request".to_string(),
                    tag: "HTTP".to_string(),
                    contract: "Accept authenticated JSON payload and validate schema fields.".to_string(),
                    x: 80.0,
                    y: 160.0,
                    inputs: Some(Vec::new()),
                    outputs: Some(vec![NodePort {
                        id: "out".to_string(),
                        label: "Payload".to_string(),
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
                FlowNode {
                    id: "node-guard-1".to_string(),
                    node_type: NodeType::Node,
                    title: "Verify Input".to_string(),
                    tag: "CHECK".to_string(),
                    contract: "Check required fields, bounds, and caller authorization before mutating state.".to_string(),
                    x: 380.0,
                    y: 160.0,
                    inputs: Some(vec![NodePort {
                        id: "in".to_string(),
                        label: "Payload".to_string(),
                    }]),
                    outputs: Some(vec![
                        NodePort {
                            id: "true".to_string(),
                            label: "Valid".to_string(),
                        },
                        NodePort {
                            id: "false".to_string(),
                            label: "Invalid".to_string(),
                        },
                    ]),
                    file: None,
                    files: Vec::new(),
                    notes: String::new(),
                    accent_color: Some("#d99b38".to_string()),
                    verify_command: None,
                    provider: None,
                    model: None,
                    run_state: NodeRunState::Idle,
                },
                FlowNode {
                    id: "node-action-1".to_string(),
                    node_type: NodeType::Node,
                    title: "Execute Core Logic".to_string(),
                    tag: "STEP".to_string(),
                    contract: "Run deterministic domain update and persist changes atomically.".to_string(),
                    x: 690.0,
                    y: 96.0,
                    inputs: Some(vec![NodePort {
                        id: "in".to_string(),
                        label: "In".to_string(),
                    }]),
                    outputs: Some(vec![NodePort {
                        id: "out".to_string(),
                        label: "Result".to_string(),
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
                FlowNode {
                    id: "node-error-1".to_string(),
                    node_type: NodeType::Node,
                    title: "Return Error".to_string(),
                    tag: "ERR".to_string(),
                    contract: "Return structured 4xx error with deterministic code and zero partial writes.".to_string(),
                    x: 690.0,
                    y: 264.0,
                    inputs: Some(vec![NodePort {
                        id: "in".to_string(),
                        label: "Error".to_string(),
                    }]),
                    outputs: Some(Vec::new()),
                    file: None,
                    files: Vec::new(),
                    notes: String::new(),
                    accent_color: Some("#dc5b5b".to_string()),
                    verify_command: None,
                    provider: None,
                    model: None,
                    run_state: NodeRunState::Idle,
                },
                FlowNode {
                    id: "node-test-1".to_string(),
                    node_type: NodeType::Node,
                    title: "Verify Invariants".to_string(),
                    tag: "TEST".to_string(),
                    contract: "Given invalid input, reject cleanly; given valid input, assert persisted output.".to_string(),
                    x: 990.0,
                    y: 96.0,
                    inputs: Some(vec![NodePort {
                        id: "in".to_string(),
                        label: "In".to_string(),
                    }]),
                    outputs: Some(Vec::new()),
                    file: None,
                    files: Vec::new(),
                    notes: String::new(),
                    accent_color: Some("#3fb97c".to_string()),
                    verify_command: None,
                    provider: None,
                    model: None,
                    run_state: NodeRunState::Idle,
                },
            ],
            edges: vec![
                FlowEdge {
                    id: "edge-1".to_string(),
                    source: "node-trigger-1".to_string(),
                    source_port: "out".to_string(),
                    target: "node-guard-1".to_string(),
                    target_port: "in".to_string(),
                },
                FlowEdge {
                    id: "edge-2".to_string(),
                    source: "node-guard-1".to_string(),
                    source_port: "true".to_string(),
                    target: "node-action-1".to_string(),
                    target_port: "in".to_string(),
                },
                FlowEdge {
                    id: "edge-3".to_string(),
                    source: "node-guard-1".to_string(),
                    source_port: "false".to_string(),
                    target: "node-error-1".to_string(),
                    target_port: "in".to_string(),
                },
                FlowEdge {
                    id: "edge-4".to_string(),
                    source: "node-action-1".to_string(),
                    source_port: "out".to_string(),
                    target: "node-test-1".to_string(),
                    target_port: "in".to_string(),
                },
            ],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ApprovalMode {
    #[default]
    Default,
    AcceptEdits,
    Plan,
    Auto,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum ExecutionMode {
    #[default]
    Dag,
    SingleShot,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum ReasoningEffort {
    Low,
    #[default]
    Medium,
    High,
    XHigh,
    Max,
}

impl ReasoningEffort {
    pub fn as_cli_flag(self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
            Self::XHigh => "xhigh",
            Self::Max => "max",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CustomCliProtocol {
    Acp,
    Ndjson,
    Plain,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum DirectApiVendor {
    #[default]
    Anthropic,
    Openai,
    Gemini,
}

fn default_true() -> bool {
    true
}

fn default_prompt_mode() -> String {
    "stdin".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomCliConfig {
    pub id: String,
    pub name: String,
    pub binary: String,
    pub args_template: Vec<String>,
    pub status_args: Vec<String>,
    #[serde(default)]
    pub models_args: Vec<String>,
    #[serde(default)]
    pub env_vars: HashMap<String, String>,
    #[serde(default = "default_prompt_mode")]
    pub prompt_mode: String,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
    pub protocol: CustomCliProtocol,
    pub models: Vec<String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomApiProviderConfig {
    pub id: String,
    pub name: String,
    pub protocol: DirectApiVendor,
    pub base_url: String,
    #[serde(default)]
    pub default_model: String,
    #[serde(default)]
    pub custom_models: Vec<String>,
    #[serde(default)]
    pub custom_headers: HashMap<String, String>,
    #[serde(default = "default_true")]
    pub requires_api_key: bool,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiProviderTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub models: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomCliTestResult {
    pub ok: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub models: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceRecordingResult {
    pub sample_rate: u32,
    pub duration_ms: u64,
    pub pcm_base64: String,
    pub wav_base64: String,
    pub peak_level: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum HookEvent {
    SessionStart,
    PreToolUse,
    PostToolUse,
    Stop,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookConfig {
    pub id: String,
    pub event: HookEvent,
    pub command: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub deferred: bool,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectConfig {
    #[serde(default = "default_schema_version")]
    pub schema_version: String,
    pub default_provider: String,
    pub default_model: String,
    pub effort: ReasoningEffort,
    pub approval_mode: ApprovalMode,
    pub execution_mode: ExecutionMode,
    pub per_node_routing: bool,
    pub antigravity_transport: String,
    pub strip_api_keys: bool,
    pub auto_load_repo_instructions: bool,
    pub sync_spec_file: bool,
    pub pre_run_checkpoint: bool,
    #[serde(default)]
    pub verify_loop_enabled: bool,
    #[serde(default)]
    pub verify_command: String,
    #[serde(default = "default_verify_max_iterations")]
    pub verify_max_iterations: u8,
    pub max_turns: u32,
    pub auto_compact_pct: u8,
    pub git_strategy: String,
    pub deny_rules: Vec<String>,
    pub allow_rules: Vec<String>,
    pub session_ids: HashMap<String, String>,
    pub hooks: Vec<HookConfig>,
    pub mcp_servers: Vec<McpServerConfig>,
    #[serde(default)]
    pub disabled_skills: Vec<String>,
    #[serde(default)]
    pub pinned_skills: Vec<String>,
}

impl Default for ProjectConfig {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION.to_string(),
            default_provider: "claude".to_string(),
            default_model: String::new(),
            effort: ReasoningEffort::High,
            approval_mode: ApprovalMode::Default,
            execution_mode: ExecutionMode::Dag,
            per_node_routing: true,
            antigravity_transport: "acp".to_string(),
            strip_api_keys: true,
            auto_load_repo_instructions: true,
            sync_spec_file: true,
            pre_run_checkpoint: true,
            verify_loop_enabled: false,
            verify_command: String::new(),
            verify_max_iterations: default_verify_max_iterations(),
            max_turns: 25,
            auto_compact_pct: 80,
            git_strategy: "commit-graph-and-spec".to_string(),
            deny_rules: vec![
                "rm -rf /".to_string(),
                "git push --force".to_string(),
                "Read(.env*)".to_string(),
            ],
            allow_rules: vec![
                "Read(**)".to_string(),
                "Grep(**)".to_string(),
                "Bash(git status)".to_string(),
            ],
            session_ids: HashMap::new(),
            hooks: Vec::new(),
            mcp_servers: Vec::new(),
            disabled_skills: Vec::new(),
            pinned_skills: Vec::new(),
        }
    }
}

fn default_corner_radius_px() -> u8 {
    14
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AppearanceConfig {
    pub theme: String,
    pub accent_color: String,
    pub ui_font: String,
    pub mono_font: String,
    pub ui_font_size: u8,
    pub editor_font_size: u8,
    pub zoom_pct: u16,
    pub border_radius: String,
    #[serde(default = "default_corner_radius_px")]
    pub corner_radius_px: u8,
    pub ui_density: String,
    pub terminal_cursor_blink: bool,
    #[serde(default)]
    pub theme_version: u8,
}

impl Default for AppearanceConfig {
    fn default() -> Self {
        Self {
            theme: "axon".to_string(),
            accent_color: "default".to_string(),
            ui_font: "space-grotesk".to_string(),
            mono_font: "jetbrains".to_string(),
            ui_font_size: 13,
            editor_font_size: 13,
            zoom_pct: 100,
            border_radius: "default".to_string(),
            corner_radius_px: default_corner_radius_px(),
            ui_density: "default".to_string(),
            terminal_cursor_blink: true,
            theme_version: 3,
        }
    }
}

fn default_auto_update() -> bool {
    true
}

fn default_local_ai_backend() -> String {
    "auto".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalConfig {
    #[serde(default = "default_schema_version")]
    pub schema_version: String,
    pub recent_folders: Vec<String>,
    pub enabled_providers: HashMap<String, bool>,
    pub custom_binary_paths: HashMap<String, String>,
    pub custom_clis: Vec<CustomCliConfig>,
    #[serde(default)]
    pub custom_api_providers: Vec<CustomApiProviderConfig>,
    pub direct_api_vendor: DirectApiVendor,
    pub direct_api_model: String,
    pub direct_api_base_url: Option<String>,
    #[serde(default = "default_local_ai_backend")]
    pub local_ai_backend: String,
    #[serde(default)]
    pub local_ai_base_url: Option<String>,
    #[serde(default)]
    pub local_ai_model: String,
    pub update_channel: String,
    #[serde(default = "default_auto_update")]
    pub auto_update: bool,
    pub layout_json: Option<serde_json::Value>,
    #[serde(default)]
    pub appearance: AppearanceConfig,
}

impl Default for GlobalConfig {
    fn default() -> Self {
        let mut enabled_providers = HashMap::new();
        enabled_providers.insert("claude".to_string(), true);
        enabled_providers.insert("antigravity".to_string(), true);
        enabled_providers.insert("codex".to_string(), true);
        enabled_providers.insert("local_ai".to_string(), true);
        enabled_providers.insert("direct_api".to_string(), false);

        Self {
            schema_version: CURRENT_SCHEMA_VERSION.to_string(),
            recent_folders: Vec::new(),
            enabled_providers,
            custom_binary_paths: HashMap::new(),
            custom_clis: Vec::new(),
            custom_api_providers: Vec::new(),
            direct_api_vendor: DirectApiVendor::Anthropic,
            direct_api_model: String::new(),
            direct_api_base_url: None,
            local_ai_backend: default_local_ai_backend(),
            local_ai_base_url: None,
            local_ai_model: String::new(),
            update_channel: "stable".to_string(),
            auto_update: true,
            layout_json: None,
            appearance: AppearanceConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiEndpointStatus {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub reachable: bool,
    pub cli_installed: bool,
    pub cli_path: Option<String>,
    pub running_models: Vec<String>,
    pub downloaded_models: Vec<String>,
    pub can_start: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiActionResult {
    pub ok: bool,
    pub backend: String,
    pub base_url: String,
    pub models: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderDetection {
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub kind: String,
    pub installed: bool,
    pub authenticated: bool,
    pub enabled: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub models: Vec<String>,
    pub status_detail: String,
    pub supports_native_approval: bool,
    pub login_command: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityStep {
    pub kind: String,
    pub label: String,
    #[serde(default)]
    pub call_id: Option<String>,
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    pub status: String,
    #[serde(default)]
    pub input_preview: Option<String>,
    #[serde(default)]
    pub line_count: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowCanvas {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub created_at: String,
    pub updated_at: String,
    pub graph: FlowGraph,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryTaskItem {
    pub id: String,
    pub title: String,
    pub status: String,
    #[serde(default)]
    pub owner_model: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryDecision {
    pub id: String,
    pub summary: String,
    #[serde(default)]
    pub rationale: String,
    #[serde(default)]
    pub author_model: Option<String>,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryTurnDigest {
    pub id: String,
    pub timestamp: String,
    #[serde(default)]
    pub session_title: String,
    pub provider: String,
    pub model: String,
    pub role: String,
    pub summary: String,
    #[serde(default)]
    pub touched_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMemory {
    #[serde(default = "default_schema_version")]
    pub schema_version: String,
    #[serde(default)]
    pub overview: String,
    #[serde(default)]
    pub conventions: Vec<String>,
    #[serde(default)]
    pub tasks: Vec<MemoryTaskItem>,
    #[serde(default)]
    pub decisions: Vec<MemoryDecision>,
    #[serde(default)]
    pub recent_turns: Vec<MemoryTurnDigest>,
    #[serde(default)]
    pub updated_at: String,
}

impl Default for ProjectMemory {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION.to_string(),
            overview: String::new(),
            conventions: Vec::new(),
            tasks: Vec::new(),
            decisions: Vec::new(),
            recent_turns: Vec::new(),
            updated_at: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentSpec {
    #[serde(default)]
    pub id: String,
    pub provider: String,
    pub model: String,
    #[serde(default = "default_subagent_role")]
    pub role: String,
    pub task: String,
    #[serde(default)]
    pub file_scope: Vec<String>,
}

fn default_subagent_role() -> String {
    "code".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentRunSummary {
    pub id: String,
    pub provider: String,
    pub model: String,
    pub role: String,
    pub task: String,
    pub status: String,
    pub summary: String,
    #[serde(default)]
    pub output_excerpt: String,
    #[serde(default)]
    pub touched_files: Vec<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaFileKind {
    Markdown,
    Pdf,
    Image,
    Video,
    Audio,
    Text,
    Binary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaFilePayload {
    pub path: String,
    pub name: String,
    pub is_external: bool,
    pub mime_type: String,
    pub kind: MediaFileKind,
    pub byte_size: u64,
    #[serde(default)]
    pub base64_data: Option<String>,
    #[serde(default)]
    pub text_content: Option<String>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum TurnSegment {
    Thought {
        id: String,
        text: String,
    },
    Tools {
        id: String,
        steps: Vec<ActivityStep>,
    },
    Subagent {
        id: String,
        agent: SubagentRunSummary,
    },
    Text {
        id: String,
        text: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnInterruption {
    pub kind: String,
    pub provider: String,
    pub model: String,
    pub detail: String,
    #[serde(default)]
    pub resets_at: Option<String>,
    #[serde(default)]
    pub had_partial_output: bool,
    #[serde(default)]
    pub is_flow_run: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowContinuationState {
    pub run_id: String,
    pub workflow_id: String,
    pub workflow_name: String,
    pub spec_hash: String,
    pub execution_mode: ExecutionMode,
    #[serde(default)]
    pub plan_only: bool,
    pub status: String,
    pub reason_kind: String,
    pub detail: String,
    pub provider: String,
    pub model: String,
    #[serde(default)]
    pub resets_at: Option<String>,
    pub total_nodes: usize,
    #[serde(default)]
    pub completed_node_ids: Vec<String>,
    #[serde(default)]
    pub interrupted_node_id: Option<String>,
    #[serde(default)]
    pub handoff_summaries: Vec<String>,
    #[serde(default)]
    pub verify_attempt: usize,
    #[serde(default)]
    pub checkpoint_id: Option<String>,
    pub started_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InFlightChatTurn {
    #[serde(default)]
    pub session_id: Option<String>,
    pub provider: String,
    pub model: String,
    pub user_prompt: String,
    #[serde(default)]
    pub partial_text: String,
    #[serde(default)]
    pub thinking_text: String,
    #[serde(default)]
    pub activity_steps: Vec<ActivityStep>,
    pub started_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceDictationEvent {
    pub status: String,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub detail: Option<String>,
    #[serde(default)]
    pub level: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffPayload {
    pub file_path: String,
    pub unified_diff: String,
    pub status: String,
    #[serde(default)]
    pub request_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatAttachment {
    pub id: String,
    pub name: String,
    pub path: String,
    pub mime_type: String,
    pub is_image: bool,
    pub byte_size: u64,
    #[serde(default)]
    pub base64_data: Option<String>,
    #[serde(default)]
    pub text_excerpt: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowPatch {
    pub summary: String,
    #[serde(default)]
    pub replace_all: bool,
    pub nodes_to_add: Vec<FlowNode>,
    pub edges_to_add: Vec<FlowEdge>,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub timestamp: String,
    pub role: String,
    pub text: String,
    #[serde(default)]
    pub meta: Option<String>,
    #[serde(default)]
    pub scope_node_title: Option<String>,
    #[serde(default)]
    pub attachments: Vec<ChatAttachment>,
    #[serde(default)]
    pub thinking_text: Option<String>,
    #[serde(default)]
    pub activity_summary: Option<String>,
    #[serde(default)]
    pub activity_steps: Vec<ActivityStep>,
    #[serde(default)]
    pub segments: Vec<TurnSegment>,
    #[serde(default)]
    pub checkpoint_id: Option<String>,
    #[serde(default)]
    pub interrupted: Option<TurnInterruption>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub diff: Option<DiffPayload>,
    #[serde(default)]
    pub flow_patch: Option<FlowPatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnRevertResult {
    pub checkpoint_id: String,
    pub graph: FlowGraph,
    #[serde(default)]
    pub workflows: Vec<WorkflowCanvas>,
    #[serde(default)]
    pub active_workflow_id: String,
    pub spec: CompiledSpec,
    pub restored_files: usize,
    pub deleted_files: usize,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRecord {
    pub id: String,
    pub timestamp: String,
    pub kind: String,
    pub status: String,
    pub spec_hash: String,
    pub backend_label: String,
    pub node_count: usize,
    #[serde(default)]
    pub checkpoint_id: Option<String>,
    #[serde(default)]
    pub git_ref: Option<String>,
    #[serde(default)]
    pub tool_traces: Vec<String>,
    #[serde(default)]
    pub error_message: Option<String>,
    #[serde(default)]
    pub failed_node_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotMeta {
    pub id: String,
    pub timestamp: String,
    pub label: String,
    pub spec_hash: String,
    pub node_count: usize,
    #[serde(default)]
    pub git_ref: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LintIssue {
    pub severity: String,
    pub code: String,
    pub message: String,
    #[serde(default)]
    pub node_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompiledSpec {
    pub markdown: String,
    pub hash: String,
    pub estimated_tokens: usize,
    pub lint_issues: Vec<LintIssue>,
    pub ordered_node_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub depth: usize,
    pub is_axonweft: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePreview {
    pub path: String,
    pub content: String,
    pub truncated: bool,
    pub byte_size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSession {
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub messages: Vec<ChatMessage>,
    #[serde(default)]
    pub session_ids: HashMap<String, String>,
    #[serde(default)]
    pub tagged_skills: Vec<String>,
    #[serde(default)]
    pub tagged_files: Vec<String>,
    #[serde(default)]
    pub tagged_node_ids: Vec<String>,
    #[serde(default)]
    pub tagged_workflows: Vec<String>,
    #[serde(default)]
    pub pinned_agents: Vec<String>,
    #[serde(default)]
    pub context_used: u64,
    #[serde(default)]
    pub context_size: u64,
    #[serde(default)]
    pub session_input_tokens: u64,
    #[serde(default)]
    pub session_output_tokens: u64,
    #[serde(default)]
    pub session_cost_usd: f64,
    #[serde(default)]
    pub turns: u32,
    #[serde(default)]
    pub rate_limit_status: Option<String>,
    #[serde(default)]
    pub rate_limit_utilization: Option<f64>,
    #[serde(default)]
    pub rate_limit_resets_at: Option<String>,
    #[serde(default)]
    pub rate_limit_type: Option<String>,
    #[serde(default)]
    pub five_hour_utilization: Option<f64>,
    #[serde(default)]
    pub five_hour_resets_at: Option<String>,
    #[serde(default)]
    pub weekly_utilization: Option<f64>,
    #[serde(default)]
    pub weekly_resets_at: Option<String>,
    #[serde(default)]
    pub last_provider: Option<String>,
    #[serde(default)]
    pub last_model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWindow {
    pub label: String,
    pub used_percent: f64,
    pub resets_at: Option<String>,
    pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProviderQuotaUsage {
    pub provider: String,
    pub model: String,
    pub plan_tier: Option<String>,
    pub five_hour: Option<QuotaWindow>,
    pub weekly: Option<QuotaWindow>,
    pub model_weekly: Option<QuotaWindow>,
    pub note: Option<String>,
    pub fetched_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub path: String,
    pub line: usize,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLoadResult {
    pub root_path: String,
    pub name: String,
    pub parent_path: String,
    pub trusted: bool,
    pub git_branch: Option<String>,
    pub graph: FlowGraph,
    #[serde(default)]
    pub workflows: Vec<WorkflowCanvas>,
    #[serde(default)]
    pub active_workflow_id: String,
    #[serde(default)]
    pub memory: ProjectMemory,
    pub config: ProjectConfig,
    pub chat: Vec<ChatMessage>,
    #[serde(default)]
    pub chat_sessions: Vec<ChatSession>,
    pub spec: CompiledSpec,
    pub runs: Vec<RunRecord>,
    pub snapshots: Vec<SnapshotMeta>,
    pub files: Vec<FileEntry>,
    #[serde(default)]
    pub flow_continuation: Option<FlowContinuationState>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanTaskEntry {
    pub title: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum AgentEvent {
    SessionInit {
        provider: String,
        session_id: String,
        model: String,
    },
    TextDelta {
        provider: String,
        text: String,
    },
    ReasoningDelta {
        provider: String,
        text: String,
    },
    ToolCall {
        provider: String,
        call_id: String,
        tool: String,
        target: Option<String>,
        input: serde_json::Value,
    },
    ApprovalRequest {
        provider: String,
        request_id: String,
        tool: String,
        file_path: String,
        diff: String,
    },
    ToolResult {
        provider: String,
        call_id: String,
        output: String,
        is_error: bool,
    },
    UsageUpdate {
        provider: String,
        used_tokens: u64,
        context_size: u64,
        #[serde(default)]
        input_tokens: u64,
        #[serde(default)]
        output_tokens: u64,
        #[serde(default)]
        cost_usd: Option<f64>,
        #[serde(default)]
        rate_limit_status: Option<String>,
        #[serde(default)]
        rate_limit_utilization: Option<f64>,
        #[serde(default)]
        rate_limit_resets_at: Option<String>,
        #[serde(default)]
        rate_limit_type: Option<String>,
        #[serde(default)]
        five_hour_utilization: Option<f64>,
        #[serde(default)]
        five_hour_resets_at: Option<String>,
        #[serde(default)]
        weekly_utilization: Option<f64>,
        #[serde(default)]
        weekly_resets_at: Option<String>,
    },
    FlowPatchProposed {
        provider: String,
        patch: FlowPatch,
    },
    SubagentUpdate {
        provider: String,
        agent: SubagentRunSummary,
    },
    PlanUpdate {
        provider: String,
        entries: Vec<PlanTaskEntry>,
    },
    TurnComplete {
        provider: String,
        usage: Option<TokenUsage>,
        status: String,
    },
    Error {
        provider: String,
        message: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub release_url: Option<String>,
    #[serde(default)]
    pub installer_url: Option<String>,
    #[serde(default)]
    pub installer_name: Option<String>,
    #[serde(default)]
    pub installer_size: Option<u64>,
    #[serde(default)]
    pub expected_sha256: Option<String>,
    #[serde(default)]
    pub sums_url: Option<String>,
    #[serde(default)]
    pub release_notes: Option<String>,
    #[serde(default)]
    pub published_at: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedUpdateInfo {
    pub version: String,
    pub installer_path: String,
    pub installer_name: String,
    pub sha256: String,
    pub release_url: Option<String>,
    pub release_notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub version: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<f64>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundTaskInfo {
    pub id: String,
    pub label: String,
    pub command: String,
    pub cwd: String,
    pub status: String,
    pub exit_code: Option<i32>,
    pub started_at: String,
    pub log_tail: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub scope: String,
    pub path: String,
    pub enabled: bool,
    pub removable: bool,
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserLink {
    pub label: String,
    pub href: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserFetchResult {
    pub url: String,
    pub final_url: String,
    pub status: u16,
    pub content_type: String,
    pub title: String,
    pub text_excerpt: String,
    pub links: Vec<BrowserLink>,
    pub frame_blocked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpProbeResult {
    pub name: String,
    pub available: bool,
    pub resolved_path: Option<String>,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub path: String,
    pub code: String,
    pub staged: bool,
    pub untracked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorkspaceStatus {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub changes: Vec<GitFileChange>,
}
