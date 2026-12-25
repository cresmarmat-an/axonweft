use std::collections::HashMap;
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
    Direct API (BYOK) & Custom OpenAI/Anthropic/Gemini API provider streaming
    adapter. Supports unlimited user-configured cloud gateways (OpenRouter,
    Groq, DeepSeek, xAI, Mistral, Together, Fireworks, Perplexity, GitHub
    Models, Azure, LiteLLM, self-hosted endpoints) with optional custom HTTP
    headers, Windows Credential Manager secrets, reasoning deltas, and
    path-jailed file writes gated by inline approval cards.
*/
pub async fn run(
    req: BackendRequest,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    approvals: ApprovalBroker,
    cancel: CancellationToken,
) -> AxonResult<String> {
    let (provider_label, vendor, base_url, custom_headers, api_key) =
        if let Some(ref custom) = req.custom_api_provider {
            let stored = SecretVault::get_api_key(&custom.id)?;
            let key = match stored {
                Some(k) if !k.trim().is_empty() => Some(k),
                _ if !custom.requires_api_key => None,
                _ => {
                    return Err(AxonError::ProviderUnavailable(format!(
                        "No API key found in Windows Credential Manager for '{}'. Open Settings > Providers to add a key.",
                        custom.name
                    )));
                }
            };
            (
                custom.id.clone(),
                custom.protocol,
                Some(custom.base_url.clone()),
                custom.custom_headers.clone(),
                key,
            )
        } else {
            let vendor_key = match req.direct_api_vendor {
                DirectApiVendor::Anthropic => "anthropic",
                DirectApiVendor::Openai => "openai",
                DirectApiVendor::Gemini => "gemini",
            };
            let key = SecretVault::get_api_key(vendor_key)?.ok_or_else(|| {
                AxonError::ProviderUnavailable(format!(
                    "No {vendor_key} API key found in Windows Credential Manager"
                ))
            })?;
            (
                "direct_api".to_string(),
                req.direct_api_vendor,
                req.direct_api_base_url.clone(),
                HashMap::new(),
                Some(key),
            )
        };

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .map_err(|err| AxonError::Http(err.to_string()))?;

    let response_text = match vendor {
        DirectApiVendor::Anthropic => {
            stream_anthropic(
                &client,
                api_key.as_deref(),
                base_url.as_deref(),
                &custom_headers,
                &provider_label,
                &req,
                &events_tx,
                &cancel,
            )
            .await?
        }
        DirectApiVendor::Openai => {
            stream_openai(
                &client,
                api_key.as_deref(),
                base_url.as_deref(),
                &custom_headers,
                &provider_label,
                &req,
                &events_tx,
                &cancel,
            )
            .await?
        }
        DirectApiVendor::Gemini => {
            call_gemini(
                &client,
                api_key.as_deref(),
                base_url.as_deref(),
                &custom_headers,
                &provider_label,
                &req,
                &events_tx,
                &cancel,
            )
            .await?
        }
    };

    /*
        If the Direct API response includes explicit AXONWEFT_WRITE fenced blocks
        and the run is not read-only, validate canonical workspace containment and
        gate each write through the interactive ApprovalBroker.
    */
    if !req.plan_only && req.approval_mode != ApprovalMode::Plan {
        apply_gated_file_blocks(&provider_label, &response_text, &req, &events_tx, &approvals, &cancel).await?;
    }

    let _ = events_tx.send(AgentEvent::TurnComplete {
        provider: provider_label,
        usage: None,
        status: "success".to_string(),
    });
    Ok(response_text)
}

fn resolve_anthropic_messages_url(custom_base: Option<&str>) -> String {
    let Some(raw) = custom_base.map(str::trim).filter(|s| !s.is_empty()) else {
        return "https://api.anthropic.com/v1/messages".to_string();
    };
    let clean = raw.trim_end_matches('/');
    if clean.ends_with("/messages") {
        clean.to_string()
    } else if clean.ends_with("/v1") {
        format!("{clean}/messages")
    } else {
        format!("{clean}/v1/messages")
    }
}

fn resolve_openai_chat_url(custom_base: Option<&str>) -> String {
    let Some(raw) = custom_base.map(str::trim).filter(|s| !s.is_empty()) else {
        return "https://api.openai.com/v1/chat/completions".to_string();
    };
    let clean = raw.trim_end_matches('/');
    if clean.ends_with("/chat/completions") {
        clean.to_string()
    } else {
        format!("{clean}/chat/completions")
    }
}

fn apply_custom_headers(
    mut rb: reqwest::RequestBuilder,
    headers: &HashMap<String, String>,
) -> reqwest::RequestBuilder {
    for (k, v) in headers {
        let name = k.trim();
        let val = v.trim();
        if !name.is_empty() && !val.is_empty() {
            rb = rb.header(name, val);
        }
    }
    rb
}

#[allow(clippy::too_many_arguments)]
async fn stream_anthropic(
    client: &reqwest::Client,
    api_key: Option<&str>,
    base_url: Option<&str>,
    custom_headers: &HashMap<String, String>,
    provider_label: &str,
    req: &BackendRequest,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    cancel: &CancellationToken,
) -> AxonResult<String> {
    let url = resolve_anthropic_messages_url(base_url);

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
        "max_tokens": 8192,
        "temperature": 0.0,
        "stream": true,
        "messages": [{ "role": "user", "content": content }]
    });
    if let Some(sys) = req.system_prompt.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        body["system"] = serde_json::Value::String(sys.to_string());
    }

    let mut rb = client
        .post(&url)
        .header("anthropic-version", "2023-06-01");
    if let Some(key) = api_key {
        rb = rb.header("x-api-key", key);
    }
    rb = apply_custom_headers(rb, custom_headers);

    let resp = rb
        .json(&body)
        .send()
        .await
        .map_err(|err| AxonError::Http(err.to_string()))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(AxonError::Http(format!("Anthropic API error ({status}): {err_body}")));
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
                if let Some(thinking) = val.pointer("/delta/thinking").and_then(|v| v.as_str()) {
                    if !thinking.is_empty() {
                        let _ = events_tx.send(AgentEvent::ReasoningDelta {
                            provider: provider_label.to_string(),
                            text: thinking.to_string(),
                        });
                    }
                }
                if let Some(text) = val.pointer("/delta/text").and_then(|v| v.as_str()) {
                    accumulated.push_str(text);
                    let _ = events_tx.send(AgentEvent::TextDelta {
                        provider: provider_label.to_string(),
                        text: text.to_string(),
                    });
                }
            }
        }
    }

    Ok(accumulated)
}

#[allow(clippy::too_many_arguments)]
async fn stream_openai(
    client: &reqwest::Client,
    api_key: Option<&str>,
    base_url: Option<&str>,
    custom_headers: &HashMap<String, String>,
    provider_label: &str,
    req: &BackendRequest,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    cancel: &CancellationToken,
) -> AxonResult<String> {
    let url = resolve_openai_chat_url(base_url);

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
        "stream": true,
        "messages": messages
    });

    let mut rb = client.post(&url);
    if let Some(key) = api_key {
        rb = rb.bearer_auth(key);
    }
    if url.contains("openrouter.ai") && !custom_headers.keys().any(|k| k.eq_ignore_ascii_case("HTTP-Referer")) {
        rb = rb
            .header("HTTP-Referer", "https://github.com/cresmarmat-an/axonweft")
            .header("X-Title", "Axonweft");
    }
    rb = apply_custom_headers(rb, custom_headers);

    let resp = rb
        .json(&body)
        .send()
        .await
        .map_err(|err| AxonError::Http(err.to_string()))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(AxonError::Http(format!("API error ({status}): {err_body}")));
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
                if let Some(reasoning) = val
                    .pointer("/choices/0/delta/reasoning_content")
                    .or_else(|| val.pointer("/choices/0/delta/reasoning"))
                    .and_then(|v| v.as_str())
                {
                    if !reasoning.is_empty() {
                        let _ = events_tx.send(AgentEvent::ReasoningDelta {
                            provider: provider_label.to_string(),
                            text: reasoning.to_string(),
                        });
                    }
                }
                if let Some(text) = val
                    .pointer("/choices/0/delta/content")
                    .and_then(|v| v.as_str())
                {
                    accumulated.push_str(text);
                    let _ = events_tx.send(AgentEvent::TextDelta {
                        provider: provider_label.to_string(),
                        text: text.to_string(),
                    });
                }
            }
        }
    }

    Ok(accumulated)
}

#[allow(clippy::too_many_arguments)]
async fn call_gemini(
    client: &reqwest::Client,
    api_key: Option<&str>,
    base_url: Option<&str>,
    custom_headers: &HashMap<String, String>,
    provider_label: &str,
    req: &BackendRequest,
    events_tx: &mpsc::UnboundedSender<AgentEvent>,
    cancel: &CancellationToken,
) -> AxonResult<String> {
    let base = base_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|u| u.trim_end_matches('/'))
        .unwrap_or("https://generativelanguage.googleapis.com/v1beta");
    let url = if let Some(key) = api_key {
        format!("{base}/models/{}:generateContent?key={key}", req.model)
    } else {
        format!("{base}/models/{}:generateContent", req.model)
    };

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

    let rb = apply_custom_headers(client.post(&url), custom_headers);
    let resp = tokio::select! {
        _ = cancel.cancelled() => return Err(AxonError::Canceled),
        res = rb.json(&body).send() => res.map_err(|e| AxonError::Http(e.to_string()))?,
    };

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(AxonError::Http(format!("Gemini API error ({status}): {err_body}")));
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
            provider: provider_label.to_string(),
            text: text.clone(),
        });
    }
    Ok(text)
}

async fn apply_gated_file_blocks(
    provider_label: &str,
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
                provider: provider_label.to_string(),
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
