use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use serde_json::json;
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;
use crate::engine::ExecutionEngine;
use crate::error::{AxonError, AxonResult};
use crate::storage::load_global_config;
use crate::swarm::{list_swarm_runs, steer_swarm_worker, SwarmManager};
use crate::types::{RemoteCompanionConfig, RemoteCompanionStatus};

pub struct RemoteCompanionManager {
    state: Arc<Mutex<Option<RunningServer>>>,
    active_workspace: Arc<Mutex<Option<PathBuf>>>,
}

struct RunningServer {
    cancel: CancellationToken,
    port: u16,
    allow_lan: bool,
    token: String,
}

impl Default for RemoteCompanionManager {
    fn default() -> Self {
        Self::new()
    }
}

impl RemoteCompanionManager {
    pub fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(None)),
            active_workspace: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_active_workspace(&self, path: PathBuf) {
        if let Ok(mut guard) = self.active_workspace.lock() {
            *guard = Some(path);
        }
    }

    pub fn stop(&self) {
        if let Ok(mut guard) = self.state.lock() {
            if let Some(srv) = guard.take() {
                srv.cancel.cancel();
            }
        }
    }

    pub fn status(&self, swarm_mgr: &SwarmManager) -> RemoteCompanionStatus {
        let ws = self
            .active_workspace
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|p| p.display().to_string()));
        if let Ok(guard) = self.state.lock() {
            if let Some(srv) = guard.as_ref() {
                let local_url = format!("http://127.0.0.1:{}/?token={}", srv.port, srv.token);
                let lan_url = if srv.allow_lan {
                    detect_local_ipv4().map(|ip| format!("http://{ip}:{}/?token={}", srv.port, srv.token))
                } else {
                    None
                };
                return RemoteCompanionStatus {
                    running: true,
                    url: Some(local_url),
                    lan_url,
                    token: srv.token.clone(),
                    active_workspace: ws,
                    pending_approvals: 0,
                    active_swarms: swarm_mgr.active_count(),
                };
            }
        }
        RemoteCompanionStatus {
            running: false,
            url: None,
            lan_url: None,
            token: String::new(),
            active_workspace: ws,
            pending_approvals: 0,
            active_swarms: swarm_mgr.active_count(),
        }
    }

    pub async fn start(
        &self,
        app: AppHandle,
        engine: ExecutionEngine,
        swarm_mgr: Arc<SwarmManager>,
        cfg: RemoteCompanionConfig,
    ) -> AxonResult<RemoteCompanionStatus> {
        let global = load_global_config().unwrap_or_default();
        if global.privacy.air_gapped_mode {
            return Err(AxonError::InvalidInput(
                "Phone / Remote Companion is disabled while Local-Only Air-Gapped Lock is on."
                    .to_string(),
            ));
        }

        self.stop();

        let token = if cfg.token.trim().is_empty() {
            Uuid::new_v4().simple().to_string()
        } else {
            cfg.token.trim().to_string()
        };
        let port = if cfg.port < 1024 { 47821 } else { cfg.port };
        let bind_addr = if cfg.allow_lan {
            format!("0.0.0.0:{port}")
        } else {
            format!("127.0.0.1:{port}")
        };

        let listener = TcpListener::bind(&bind_addr)
            .await
            .map_err(|e| AxonError::ProcessFailed(format!("Failed to bind remote server on {bind_addr}: {e}")))?;

        let cancel = CancellationToken::new();
        {
            if let Ok(mut guard) = self.state.lock() {
                *guard = Some(RunningServer {
                    cancel: cancel.clone(),
                    port,
                    allow_lan: cfg.allow_lan,
                    token: token.clone(),
                });
            }
        }

        let ws_arc = self.active_workspace.clone();
        let token_c = token.clone();
        let swarm_c = swarm_mgr.clone();

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    accepted = listener.accept() => {
                        let Ok((mut stream, _)) = accepted else { continue };
                        let app_r = app.clone();
                        let engine_r = engine.clone();
                        let swarm_r = swarm_c.clone();
                        let ws_r = ws_arc.clone();
                        let expected_tok = token_c.clone();
                        tokio::spawn(async move {
                            let mut buf = vec![0u8; 32 * 1024];
                            let Ok(n) = stream.read(&mut buf).await else { return };
                            if n == 0 { return; }
                            let req_str = String::from_utf8_lossy(&buf[..n]);
                            let (status_line, content_type, body) = handle_http_request(
                                &req_str,
                                &expected_tok,
                                &app_r,
                                &engine_r,
                                &swarm_r,
                                &ws_r,
                            );
                            let resp = format!(
                                "HTTP/1.1 {status_line}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                                body.len()
                            );
                            let _ = stream.write_all(resp.as_bytes()).await;
                        });
                    }
                }
            }
        });

        Ok(self.status(&swarm_mgr))
    }
}

fn parse_query_params(raw_path: &str) -> (&str, HashMap<String, String>) {
    let mut map = HashMap::new();
    let Some((path, qs)) = raw_path.split_once('?') else {
        return (raw_path, map);
    };
    for pair in qs.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            map.insert(k.to_string(), v.to_string());
        }
    }
    (path, map)
}

fn extract_bearer_or_query_token(req: &str, params: &HashMap<String, String>) -> Option<String> {
    if let Some(t) = params.get("token") {
        return Some(t.clone());
    }
    for line in req.lines() {
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("authorization:") {
            let val = line.split_once(':').map(|(_, v)| v.trim()).unwrap_or("");
            if let Some(tok) = val.strip_prefix("Bearer ").or_else(|| val.strip_prefix("bearer ")) {
                return Some(tok.trim().to_string());
            }
        }
    }
    None
}

fn handle_http_request(
    req: &str,
    expected_token: &str,
    app: &AppHandle,
    engine: &ExecutionEngine,
    swarm_mgr: &SwarmManager,
    ws_arc: &Arc<Mutex<Option<PathBuf>>>,
) -> (&'static str, &'static str, String) {
    let first_line = req.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let raw_target = parts.next().unwrap_or("/");
    let (path, params) = parse_query_params(raw_target);

    let provided = extract_bearer_or_query_token(req, &params);
    if provided.as_deref() != Some(expected_token) {
        return (
            "401 Unauthorized",
            "application/json",
            json!({ "error": "Invalid or missing pairing token" }).to_string(),
        );
    }

    let body_str = req.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
    let ws = ws_arc.lock().ok().and_then(|g| g.clone());

    match (method, path) {
        ("GET", "/") => ("200 OK", "text/html; charset=utf-8", render_companion_html(expected_token)),
        ("GET", "/api/status") => {
            let swarms = ws
                .as_deref()
                .and_then(|p| list_swarm_runs(p).ok())
                .unwrap_or_default();
            let payload = json!({
                "workspace": ws.as_ref().map(|p| p.display().to_string()),
                "activeSwarms": swarm_mgr.active_count(),
                "swarms": swarms.into_iter().take(6).collect::<Vec<_>>(),
            });
            ("200 OK", "application/json", payload.to_string())
        }
        ("POST", "/api/approve") | ("POST", "/api/reject") => {
            let approved = path == "/api/approve";
            let v: serde_json::Value = serde_json::from_str(body_str).unwrap_or_default();
            let req_id = v.get("requestId").and_then(|x| x.as_str()).unwrap_or("");
            if req_id.is_empty() {
                return (
                    "400 Bad Request",
                    "application/json",
                    json!({ "error": "requestId is required" }).to_string(),
                );
            }
            let ok = engine.resolve_approval(req_id, approved);
            ("200 OK", "application/json", json!({ "ok": ok, "approved": approved }).to_string())
        }
        ("POST", "/api/steer") => {
            let v: serde_json::Value = serde_json::from_str(body_str).unwrap_or_default();
            let swarm_id = v.get("swarmId").and_then(|x| x.as_str()).unwrap_or("");
            let task_id = v.get("taskId").and_then(|x| x.as_str()).unwrap_or("");
            let note = v.get("instruction").and_then(|x| x.as_str()).unwrap_or("");
            let Some(ws_path) = ws else {
                return (
                    "400 Bad Request",
                    "application/json",
                    json!({ "error": "No active workspace open" }).to_string(),
                );
            };
            match steer_swarm_worker(
                app,
                swarm_mgr,
                &ws_path.display().to_string(),
                swarm_id,
                task_id,
                note,
            ) {
                Ok(run) => ("200 OK", "application/json", json!({ "ok": true, "swarm": run }).to_string()),
                Err(e) => ("400 Bad Request", "application/json", json!({ "error": e.to_string() }).to_string()),
            }
        }
        _ => ("404 Not Found", "application/json", json!({ "error": "Not found" }).to_string()),
    }
}

fn detect_local_ipv4() -> Option<String> {
    let sock = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.connect("8.8.8.8:80").ok()?;
    Some(sock.local_addr().ok()?.ip().to_string())
}

fn render_companion_html(token: &str) -> String {
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Axonweft Remote Companion</title>
<style>
  body {{ margin:0; font-family: system-ui, sans-serif; background:#0b1019; color:#eef5ff; padding:18px; }}
  .card {{ background:rgba(26,36,56,0.72); border-radius:16px; padding:16px; margin-bottom:14px; box-shadow:0 10px 26px rgba(0,0,0,0.45); }}
  h1 {{ font-size:18px; margin:0 0 8px; color:#4ad8ff; }}
  h2 {{ font-size:14px; margin:0 0 8px; }}
  .muted {{ font-size:12px; color:#95a5c2; }}
  input, button {{ border:none; border-radius:10px; padding:9px 12px; font-size:13px; }}
  input {{ background:#0d1320; color:#fff; width:100%; box-sizing:border-box; margin-bottom:8px; }}
  button {{ background:#2ec4f6; color:#031524; font-weight:600; cursor:pointer; }}
  button.sec {{ background:rgba(255,255,255,0.1); color:#fff; }}
  .row {{ display:flex; gap:8px; flex-wrap:wrap; margin-top:8px; }}
</style>
</head>
<body>
  <div class="card">
    <h1>Axonweft Remote Control</h1>
    <div id="ws" class="muted">Loading workspace...</div>
  </div>
  <div class="card">
    <h2>Quick Approval Gate</h2>
    <input id="reqId" placeholder="Approval Request ID (from alert)" />
    <div class="row">
      <button onclick="decide(true)">Approve</button>
      <button class="sec" onclick="decide(false)">Reject</button>
    </div>
  </div>
  <div id="swarms"></div>
<script>
const TOKEN = {token_json};
async function load() {{
  const r = await fetch('/api/status?token=' + encodeURIComponent(TOKEN));
  const d = await r.json();
  document.getElementById('ws').textContent = d.workspace || 'No project open';
  const wrap = document.getElementById('swarms');
  wrap.innerHTML = '';
  for (const s of (d.swarms || [])) {{
    const el = document.createElement('div');
    el.className = 'card';
    el.innerHTML = '<h2>' + s.title + ' (' + s.status + ')</h2>' +
      (s.tasks || []).map(t => '<div class="muted" style="margin:6px 0"><b>' + t.workerName + '</b>: ' + t.status + ' (' + t.provider + '/' + t.model + ')</div>').join('');
    wrap.appendChild(el);
  }}
}}
async function decide(ok) {{
  const id = document.getElementById('reqId').value.trim();
  if (!id) return;
  await fetch(ok ? '/api/approve?token=' + encodeURIComponent(TOKEN) : '/api/reject?token=' + encodeURIComponent(TOKEN), {{
    method:'POST', headers:{{'Content-Type':'application/json'}}, body: JSON.stringify({{ requestId: id }})
  }});
  document.getElementById('reqId').value = '';
  load();
}}
load();
setInterval(load, 5000);
</script>
</body>
</html>"#,
        token_json = serde_json::to_string(token).unwrap_or_else(|_| "\"\"".to_string())
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_query_and_bearer_tokens() {
        let (path, params) = parse_query_params("/api/status?token=abc123&x=1");
        assert_eq!(path, "/api/status");
        assert_eq!(params.get("token").map(String::as_str), Some("abc123"));

        let req = "GET /api/status HTTP/1.1\r\nAuthorization: Bearer secret99\r\n\r\n";
        let tok = extract_bearer_or_query_token(req, &HashMap::new());
        assert_eq!(tok.as_deref(), Some("secret99"));
    }
}
