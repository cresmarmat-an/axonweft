use futures_util::StreamExt;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;
use crate::backends::{ApprovalBroker, BackendRequest};
use crate::error::{AxonError, AxonResult};
use crate::security::{canonicalize_inside_root, SecretVault};
use crate::storage::atomic_write_bytes;
use crate::types::{AgentEvent, ApprovalMode, DirectApiVendor};

/*
    Optional Direct API (BYOK) streaming adapter using keys stored strictly in
    Windows Credential Manager. Supports Anthropic, OpenAI, and Gemini HTTPS SSE
    endpoints plus path-jailed file writes gated by inline approval cards.
*/
pub async fn run(
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    approvals: ApprovalBroker,
    cancel: CancellationToken,
) -> AxonResult<String> {
    let vendor_key = match req.direct_api_vendor {
        DirectApiVendor::Anthropic => "anthropic",
        DirectApiVendor::Openai => "openai",
        DirectApiVendor::Gemini => "gemini",
    };

    let api_key = SecretVault::get_api_key(vendor_key)?.ok_or_else(|| {
        AxonError::ProviderUnavailable(format!(
            "No {vendor_key} API key found in Windows Credential Manager"
        ))
    })?;

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|err| AxonError::Http(err.to_string()))?;

    let response_text = match req.direct_api_vendor {
        DirectApiVendor::Anthropic => {
            stream_anthropic(&client, &api_key, &req, &events_tx, &cancel).await?
        }
        DirectApiVendor::Openai => {
            stream_openai(&client, &api_key, &req, &events_tx, &cancel).await?
        }
        DirectApiVendor::Gemini => {
            call_gemini(&client, &api_key, &req, &events_tx, &cancel).await?
        }
    };

    /*
        If the Direct API response includes explicit AXONWEFT_WRITE fenced blocks
        and the run is not read-only, validate canonical workspace containment and
        gate each write through the interactive ApprovalBroker.
    */
    if !req.plan_only && req.approval_mode != ApprovalMode::Plan {
        apply_gated_file_blocks(&response_text, &req, &events_tx, &approvals, &cancel).await?;
    }

    let _ = events_tx.send(AgentEvent::TurnComplete {
        provider: "direct_api".to_string(),
        usage: None,
        status: "success".to_string(),
    });
    Ok(response_text)
}

async fn stream_anthropic(
    client: &reqwest::Client,
    api_key: &str,
    req: &BackendRequest,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    cancel: &CancellationToken,
) -> AxonResult<String> {
    let url = req
        .direct_api_base_url
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("https://api.anthropic.com/v1/messages");

    let mut content: Vec<serde_json::Value> = Vec::new();
    for att in &req.attachments {
        if att.is_image {
            if let Some(ref b64) = att.base64_data {
                content.push(serde_json::json!({
                    "type": "image",
                    "source": { "type": "base64", "media_type": att.mime_type, "data": b64 }
                }));
            }
        }
    }
    content.push(serde_json::json!({ "type": "text", "text": req.prompt }));

    let mut body = serde_json::json!({
        "model": req.model,
        "max_tokens": 4096,
        "temperature": 0.0,
        "stream": true,
        "messages": [{ "role": "user", "content": content }]
    });
    if let Some(sys) = req.system_prompt.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        body["system"] = serde_json::Value::String(sys.to_string());
    }

    let resp = client
        .post(url)
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .await
        .map_err(|err| AxonError::Http(err.to_string()))?;

    if !resp.status().is_success() {
        let err_body = resp.text().await.unwrap_or_default();
        return Err(AxonError::Http(format!("Anthropic API error: {err_body}")));
    }

    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();
    let mut accumulated = String::new();

    while let Some(chunk_res) = tokio::select! {
        _ = cancel.cancelled() => return Err(AxonError::Canceled),
        item = stream.next() => item,
    } {
        let chunk = chunk_res.map_err(|err| AxonError::Http(err.to_string()))?;
        buffer.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(pos) = buffer.find('\n') {
            let line = buffer[..pos].trim().to_string();
            buffer.drain(..=pos);
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let trimmed = data.trim();
            if trimmed == "[DONE]" || trimmed.is_empty() {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
                if let Some(text) = val.pointer("/delta/text").and_then(|v| v.as_str()) {
                    accumulated.push_str(text);
                    let _ = events_tx.send(AgentEvent::TextDelta {
                        provider: "direct_api".to_string(),
                        text: text.to_string(),
                    });
                }
            }
        }
    }

    Ok(accumulated)
}

async fn stream_openai(
    client: &reqwest::Client,
    api_key: &str,
    req: &BackendRequest,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    cancel: &CancellationToken,
) -> AxonResult<String> {
    let url = req
        .direct_api_base_url
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("https://api.openai.com/v1/chat/completions");

    let mut content: Vec<serde_json::Value> = Vec::new();
    for att in &req.attachments {
        if att.is_image {
            if let Some(ref b64) = att.base64_data {
                content.push(serde_json::json!({
                    "type": "image_url",
                    "image_url": { "url": format!("data:{};base64,{b64}", att.mime_type) }
                }));
            }
        }
    }
    content.push(serde_json::json!({ "type": "text", "text": req.prompt }));

    let mut messages = Vec::new();
    if let Some(sys) = req.system_prompt.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        messages.push(serde_json::json!({ "role": "system", "content": sys }));
    }
    messages.push(serde_json::json!({ "role": "user", "content": content }));

    let body = serde_json::json!({
        "model": req.model,
        "temperature": 0.0,
        "stream": true,
        "messages": messages
    });

    let resp = client
        .post(url)
        .bearer_auth(api_key)
        .json(&body)
        .send()
        .await
        .map_err(|err| AxonError::Http(err.to_string()))?;

    if !resp.status().is_success() {
        let err_body = resp.text().await.unwrap_or_default();
        return Err(AxonError::Http(format!("OpenAI API error: {err_body}")));
    }

    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();
    let mut accumulated = String::new();

    while let Some(chunk_res) = tokio::select! {
        _ = cancel.cancelled() => return Err(AxonError::Canceled),
        item = stream.next() => item,
    } {
        let chunk = chunk_res.map_err(|err| AxonError::Http(err.to_string()))?;
        buffer.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(pos) = buffer.find('\n') {
            let line = buffer[..pos].trim().to_string();
            buffer.drain(..=pos);
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let trimmed = data.trim();
            if trimmed == "[DONE]" || trimmed.is_empty() {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
                if let Some(text) = val
                    .pointer("/choices/0/delta/content")
                    .and_then(|v| v.as_str())
                {
                    accumulated.push_str(text);
                    let _ = events_tx.send(AgentEvent::TextDelta {
                        provider: "direct_api".to_string(),
                        text: text.to_string(),
                    });
                }
            }
        }
    }

    Ok(accumulated)
}

async fn call_gemini(
    client: &reqwest::Client,
    api_key: &str,
    req: &BackendRequest,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    cancel: &CancellationToken,
) -> AxonResult<String> {
    let base = req
        .direct_api_base_url
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("https://generativelanguage.googleapis.com/v1beta");
    let url = format!("{base}/models/{}:generateContent?key={api_key}", req.model);

    let mut parts: Vec<serde_json::Value> = Vec::new();
    for att in &req.attachments {
        if att.is_image {
            if let Some(ref b64) = att.base64_data {
                parts.push(serde_json::json!({
                    "inline_data": { "mime_type": att.mime_type, "data": b64 }
                }));
            }
        }
    }
    parts.push(serde_json::json!({ "text": req.prompt }));

    let mut body = serde_json::json!({
        "contents": [{ "parts": parts }],
        "generationConfig": { "temperature": 0.0 }
    });
    if let Some(sys) = req.system_prompt.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        body["systemInstruction"] = serde_json::json!({
            "parts": [{ "text": sys }]
        });
    }

    let resp = tokio::select! {
        _ = cancel.cancelled() => return Err(AxonError::Canceled),
        res = client.post(&url).json(&body).send() => res.map_err(|e| AxonError::Http(e.to_string()))?,
    };

    if !resp.status().is_success() {
        let err_body = resp.text().await.unwrap_or_default();
        return Err(AxonError::Http(format!("Gemini API error: {err_body}")));
    }

    let val: serde_json::Value = resp
        .json()
        .await
        .map_err(|err| AxonError::Http(err.to_string()))?;
    let text = val
        .pointer("/candidates/0/content/parts/0/text")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    if !text.is_empty() {
        let _ = events_tx.send(AgentEvent::TextDelta {
            provider: "direct_api".to_string(),
            text: text.clone(),
        });
    }
    Ok(text)
}

async fn apply_gated_file_blocks(
    response_text: &str,
    req: &BackendRequest,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    approvals: &ApprovalBroker,
    cancel: &CancellationToken,
) -> AxonResult<()> {
    let marker = "```axonweft-write:";
    let mut cursor = response_text;

    while let Some(start_idx) = cursor.find(marker) {
        let after_marker = &cursor[start_idx + marker.len()..];
        let Some(nl_idx) = after_marker.find('\n') else {
            break;
        };
        let rel_path = after_marker[..nl_idx].trim();
        let body_start = &after_marker[nl_idx + 1..];
        let Some(end_idx) = body_start.find("\n```") else {
            break;
        };
        let new_content = &body_start[..end_idx];
        cursor = &body_start[end_idx + 4..];

        let target = canonicalize_inside_root(&req.workspace_root, std::path::Path::new(rel_path))?;
        let old_content = std::fs::read_to_string(&target).unwrap_or_default();
        let unified_diff = build_simple_diff(rel_path, &old_content, new_content);

        let approved = if req.approval_mode == ApprovalMode::AcceptEdits
            || req.approval_mode == ApprovalMode::Auto
        {
            true
        } else {
            let req_id = format!("direct-write-{}", Uuid::new_v4());
            let rx = approvals.register(req_id.clone());
            let _ = events_tx.send(AgentEvent::ApprovalRequest {
                provider: "direct_api".to_string(),
                request_id: req_id,
                tool: "WriteFile".to_string(),
                file_path: rel_path.to_string(),
                diff: unified_diff,
            });
            tokio::select! {
                _ = cancel.cancelled() => return Err(AxonError::Canceled),
                res = rx => res.unwrap_or(false),
            }
        };

        if approved {
            atomic_write_bytes(&target, new_content.as_bytes())?;
        }
    }

    Ok(())
}

fn build_simple_diff(rel_path: &str, old_text: &str, new_text: &str) -> String {
    let mut out = format!("--- a/{rel_path}\n+++ b/{rel_path}\n@@ -1 +1 @@\n");
    for line in old_text.lines().take(20) {
        out.push_str(&format!("-{line}\n"));
    }
    for line in new_text.lines().take(40) {
        out.push_str(&format!("+{line}\n"));
    }
    out
}
