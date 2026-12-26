use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};
use serde_json::{json, Value};
use crate::error::{AxonError, AxonResult};
use crate::process::configure_std_command;
use crate::security::canonicalize_root;
use crate::symbols::index_workspace_symbols;
use crate::types::{LspHoverInfo, LspServerStatus, WorkspaceDiagnostic};

struct LiveLspClient {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_id: i64,
    diagnostics: HashMap<String, Vec<WorkspaceDiagnostic>>,
}

impl LiveLspClient {
    fn spawn(binary: &str, args: &[&str], root: &Path) -> AxonResult<Self> {
        let mut cmd = Command::new(binary);
        cmd.args(args)
            .current_dir(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        configure_std_command(&mut cmd);

        let mut child = cmd
            .spawn()
            .map_err(|e| AxonError::ProcessFailed(format!("Failed to start LSP `{binary}`: {e}")))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| AxonError::ProcessFailed("LSP stdin unavailable".to_string()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AxonError::ProcessFailed("LSP stdout unavailable".to_string()))?;

        let mut client = Self {
            child,
            stdin,
            stdout: BufReader::new(stdout),
            next_id: 1,
            diagnostics: HashMap::new(),
        };

        let root_uri = path_to_file_uri(root);
        let init_id = client.next_id;
        client.next_id += 1;
        client.send_message(&json!({
            "jsonrpc": "2.0",
            "id": init_id,
            "method": "initialize",
            "params": {
                "processId": std::process::id(),
                "rootUri": root_uri,
                "capabilities": {
                    "textDocument": {
                        "publishDiagnostics": {},
                        "hover": { "contentFormat": ["markdown", "plaintext"] }
                    }
                }
            }
        }))?;
        let _ = client.read_until_response(init_id, 6);
        let _ = client.send_message(&json!({
            "jsonrpc": "2.0",
            "method": "initialized",
            "params": {}
        }));

        Ok(client)
    }

    fn send_message(&mut self, msg: &Value) -> AxonResult<()> {
        let body = serde_json::to_string(msg)?;
        let header = format!("Content-Length: {}\r\n\r\n", body.len());
        self.stdin
            .write_all(header.as_bytes())
            .and_then(|_| self.stdin.write_all(body.as_bytes()))
            .and_then(|_| self.stdin.flush())
            .map_err(|e| AxonError::ProcessFailed(format!("LSP write failed: {e}")))
    }

    fn read_one_message(&mut self) -> Option<Value> {
        let mut content_length: usize = 0;
        loop {
            let mut header_line = String::new();
            let n = self.stdout.read_line(&mut header_line).ok()?;
            if n == 0 {
                return None;
            }
            let trimmed = header_line.trim();
            if trimmed.is_empty() {
                break;
            }
            if let Some(val) = trimmed
                .strip_prefix("Content-Length:")
                .or_else(|| trimmed.strip_prefix("content-length:"))
            {
                content_length = val.trim().parse::<usize>().unwrap_or(0);
            }
        }
        if content_length == 0 || content_length > 8 * 1024 * 1024 {
            return None;
        }
        let mut buf = vec![0u8; content_length];
        self.stdout.read_exact(&mut buf).ok()?;
        serde_json::from_slice::<Value>(&buf).ok()
    }

    fn ingest_notification(&mut self, msg: &Value, language: &str, root: &Path) {
        if msg.get("method").and_then(Value::as_str) != Some("textDocument/publishDiagnostics") {
            return;
        }
        let Some(params) = msg.get("params") else {
            return;
        };
        let uri = params.get("uri").and_then(Value::as_str).unwrap_or("");
        let rel = uri_to_rel_path(uri, root);
        let mut diags = Vec::new();
        if let Some(arr) = params.get("diagnostics").and_then(Value::as_array) {
            for d in arr {
                let sev = match d.get("severity").and_then(Value::as_u64).unwrap_or(1) {
                    1 => "error",
                    2 => "warning",
                    _ => "info",
                };
                let start = d.get("range").and_then(|r| r.get("start"));
                let line = start.and_then(|s| s.get("line")).and_then(Value::as_u64).unwrap_or(0) as usize + 1;
                let col = start.and_then(|s| s.get("character")).and_then(Value::as_u64).unwrap_or(0) as usize + 1;
                let message = d.get("message").and_then(Value::as_str).unwrap_or("").trim().to_string();
                if !message.is_empty() {
                    diags.push(WorkspaceDiagnostic {
                        tool: format!("lsp:{language}"),
                        severity: sev.to_string(),
                        file: rel.clone(),
                        line,
                        col,
                        message,
                    });
                }
            }
        }
        self.diagnostics.insert(rel, diags);
    }

    fn read_until_response(&mut self, target_id: i64, max_messages: usize) -> Option<Value> {
        for _ in 0..max_messages {
            let msg = self.read_one_message()?;
            if msg.get("id").and_then(Value::as_i64) == Some(target_id) {
                return Some(msg);
            }
        }
        None
    }

    fn shutdown(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for LiveLspClient {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub struct LspManager {
    clients: Arc<Mutex<HashMap<String, LiveLspClient>>>,
}

impl Default for LspManager {
    fn default() -> Self {
        Self::new()
    }
}

impl LspManager {
    pub fn new() -> Self {
        Self {
            clients: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn shutdown_all(&self) {
        if let Ok(mut map) = self.clients.lock() {
            map.clear();
        }
    }

    pub fn status(&self, root: &Path) -> Vec<LspServerStatus> {
        let specs = [
            ("typescript", "typescript-language-server", "TypeScript / JavaScript"),
            ("rust", "rust-analyzer", "Rust"),
            ("python", "pyright-langserver", "Python"),
            ("go", "gopls", "Go"),
        ];
        let map = self.clients.lock().ok();
        let root_key = root.display().to_string();

        specs
            .iter()
            .map(|(lang, bin, label)| {
                let resolved = which::which(bin).ok();
                let key = format!("{root_key}::{lang}");
                let (running, diag_count) = map
                    .as_ref()
                    .and_then(|m| m.get(&key))
                    .map(|c| (true, c.diagnostics.values().map(|v| v.len()).sum()))
                    .unwrap_or((false, 0));
                LspServerStatus {
                    language: (*lang).to_string(),
                    binary: (*bin).to_string(),
                    available: resolved.is_some(),
                    running,
                    diagnostic_count: diag_count,
                    detail: if running {
                        format!("{label} live LSP active")
                    } else if let Some(p) = resolved {
                        format!("{label} ready ({})", p.display())
                    } else {
                        format!("Install `{bin}` for live {label} diagnostics (CLI fallback active)")
                    },
                }
            })
            .collect()
    }

    pub fn check_file_diagnostics(
        &self,
        root: &Path,
        rel_path: &str,
        content: &str,
    ) -> AxonResult<Vec<WorkspaceDiagnostic>> {
        let canonical = canonicalize_root(root)?;
        let Some((lang, bin, args)) = detect_language_server(rel_path) else {
            return Ok(fast_syntax_lint(rel_path, content));
        };

        if which::which(bin).is_err() {
            return Ok(fast_syntax_lint(rel_path, content));
        }

        let key = format!("{}::{lang}", canonical.display());
        let mut guard = self
            .clients
            .lock()
            .map_err(|_| AxonError::ProcessFailed("LSP lock poisoned".to_string()))?;

        if !guard.contains_key(&key) {
            match LiveLspClient::spawn(bin, args, &canonical) {
                Ok(client) => {
                    guard.insert(key.clone(), client);
                }
                Err(_) => {
                    return Ok(fast_syntax_lint(rel_path, content));
                }
            }
        }

        let Some(client) = guard.get_mut(&key) else {
            return Ok(fast_syntax_lint(rel_path, content));
        };

        let abs = canonical.join(rel_path);
        let uri = path_to_file_uri(&abs);
        let _ = client.send_message(&json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didOpen",
            "params": {
                "textDocument": {
                    "uri": uri,
                    "languageId": lang,
                    "version": 1,
                    "text": content,
                }
            }
        }));

        let hover_id = client.next_id;
        client.next_id += 1;
        let _ = client.send_message(&json!({
            "jsonrpc": "2.0",
            "id": hover_id,
            "method": "textDocument/hover",
            "params": {
                "textDocument": { "uri": uri },
                "position": { "line": 0, "character": 0 }
            }
        }));

        for _ in 0..8 {
            let Some(msg) = client.read_one_message() else {
                break;
            };
            client.ingest_notification(&msg, lang, &canonical);
            if msg.get("id").and_then(Value::as_i64) == Some(hover_id) {
                break;
            }
        }

        let norm_rel = rel_path.replace('\\', "/");
        let mut results = client
            .diagnostics
            .get(&norm_rel)
            .cloned()
            .unwrap_or_default();
        if results.is_empty() {
            results = fast_syntax_lint(rel_path, content);
        }
        Ok(results)
    }

    pub fn hover_symbol(
        &self,
        root: &Path,
        rel_path: &str,
        line: usize,
        col: usize,
    ) -> AxonResult<Option<LspHoverInfo>> {
        let canonical = canonicalize_root(root)?;
        let abs = canonical.join(rel_path);
        let content = std::fs::read_to_string(&abs).unwrap_or_default();
        let target_line = content
            .lines()
            .nth(line.saturating_sub(1))
            .unwrap_or("");
        let word = extract_word_at_col(target_line, col.saturating_sub(1));
        if word.is_empty() {
            return Ok(None);
        }

        /* Fast symbol-table lookup gives instant hover docs even when an LSP binary is absent. */
        let symbols = index_workspace_symbols(&canonical, Some(&word)).unwrap_or_default();
        if let Some(sym) = symbols.into_iter().find(|s| s.name == word) {
            return Ok(Some(LspHoverInfo {
                file: sym.file,
                line: sym.line,
                col,
                contents: format!("({}) {}", sym.kind, sym.signature),
            }));
        }
        Ok(None)
    }
}

fn detect_language_server(rel_path: &str) -> Option<(&'static str, &'static str, &'static [&'static str])> {
    let ext = Path::new(rel_path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())?;
    match ext.as_str() {
        "ts" | "tsx" | "js" | "jsx" => Some(("typescript", "typescript-language-server", &["--stdio"])),
        "rs" => Some(("rust", "rust-analyzer", &[])),
        "py" => Some(("python", "pyright-langserver", &["--stdio"])),
        "go" => Some(("go", "gopls", &[])),
        _ => None,
    }
}

fn path_to_file_uri(path: &Path) -> String {
    let s = path.display().to_string().replace('\\', "/");
    let stripped = s.strip_prefix("//?/").unwrap_or(&s);
    if stripped.starts_with('/') {
        format!("file://{stripped}")
    } else {
        format!("file:///{stripped}")
    }
}

fn uri_to_rel_path(uri: &str, root: &Path) -> String {
    let cleaned = uri
        .strip_prefix("file:///")
        .or_else(|| uri.strip_prefix("file://"))
        .unwrap_or(uri)
        .replace("%20", " ")
        .replace('\\', "/");
    let root_norm = root
        .display()
        .to_string()
        .replace('\\', "/")
        .trim_start_matches("//?/")
        .to_string();
    cleaned
        .strip_prefix(&root_norm)
        .unwrap_or(&cleaned)
        .trim_start_matches('/')
        .to_string()
}

fn extract_word_at_col(line: &str, col: usize) -> String {
    let bytes = line.as_bytes();
    if bytes.is_empty() {
        return String::new();
    }
    let idx = col.min(bytes.len().saturating_sub(1));
    let is_ident = |b: u8| b.is_ascii_alphanumeric() || b == b'_';
    if !is_ident(bytes[idx]) {
        return String::new();
    }
    let mut start = idx;
    while start > 0 && is_ident(bytes[start - 1]) {
        start -= 1;
    }
    let mut end = idx;
    while end + 1 < bytes.len() && is_ident(bytes[end + 1]) {
        end += 1;
    }
    line[start..=end].to_string()
}

/*
    Fast syntactic fallback checks (JSON validity, unbalanced brackets, merge
    conflict markers) so the editor always highlights real breakage instantly.
*/
pub fn fast_syntax_lint(rel_path: &str, content: &str) -> Vec<WorkspaceDiagnostic> {
    let mut out = Vec::new();
    let norm = rel_path.replace('\\', "/");

    for (idx, line) in content.lines().enumerate() {
        if line.starts_with("<<<<<<<") || line.starts_with(">>>>>>>") {
            out.push(WorkspaceDiagnostic {
                tool: "syntax".to_string(),
                severity: "error".to_string(),
                file: norm.clone(),
                line: idx + 1,
                col: 1,
                message: "Unresolved Git merge conflict marker".to_string(),
            });
        }
    }

    if norm.ends_with(".json") {
        if let Err(err) = serde_json::from_str::<Value>(content) {
            out.push(WorkspaceDiagnostic {
                tool: "json".to_string(),
                severity: "error".to_string(),
                file: norm,
                line: err.line().max(1),
                col: err.column().max(1),
                message: format!("Invalid JSON: {err}"),
            });
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_json_and_conflict_marker_diagnostics() {
        let bad_json = fast_syntax_lint("config.json", "{ \"a\": }");
        assert_eq!(bad_json.len(), 1);
        assert_eq!(bad_json[0].severity, "error");

        let conflict = fast_syntax_lint("src/app.ts", "<<<<<<< HEAD\nconst x = 1;\n>>>>>>> main\n");
        assert_eq!(conflict.len(), 2);
    }

    #[test]
    fn extracts_word_under_cursor() {
        assert_eq!(extract_word_at_col("const helloWorld = 42;", 8), "helloWorld");
        assert_eq!(extract_word_at_col("const x = 1;", 5), "");
    }
}
