use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use chrono::{DateTime, Utc};
use reqwest::Client;
use crate::process::{resolve_executable, run_probe_resolved};
use crate::storage::load_global_config;
use crate::types::{ProviderQuotaUsage, QuotaWindow};

const CLAUDE_OAUTH_USAGE_URL: &str = "https://api.anthropic.com/api/oauth/usage";

/*
    Fetch model-aware 5-hour and weekly rate-limit usage for the active AI
    provider and model using official local CLI credentials/session telemetry.
    Never rotates or consumes OAuth refresh tokens outside the host CLI.
*/
pub async fn fetch_provider_quota_usage(provider_id: &str, model: &str) -> ProviderQuotaUsage {
    let fetched_at = Utc::now().to_rfc3339();
    match provider_id {
        "claude" => fetch_claude_quota(model, fetched_at).await,
        "codex" => fetch_codex_quota(model, fetched_at),
        "antigravity" => fetch_antigravity_quota(model, fetched_at).await,
        "gemini" => ProviderQuotaUsage {
            provider: provider_id.to_string(),
            model: model.to_string(),
            plan_tier: Some("Gemini CLI".to_string()),
            five_hour: None,
            weekly: None,
            model_weekly: None,
            note: Some(
                "Gemini CLI does not expose local 5h/weekly quota percentages; live turn limits are tracked during runs."
                    .to_string(),
            ),
            fetched_at,
        },
        "direct_api" => ProviderQuotaUsage {
            provider: provider_id.to_string(),
            model: model.to_string(),
            plan_tier: Some("Direct API (BYOK)".to_string()),
            five_hour: None,
            weekly: None,
            model_weekly: None,
            note: Some(
                "Direct API keys use pay-as-you-go token billing rather than 5h/weekly subscription windows."
                    .to_string(),
            ),
            fetched_at,
        },
        _ => ProviderQuotaUsage {
            provider: provider_id.to_string(),
            model: model.to_string(),
            plan_tier: Some("Custom CLI".to_string()),
            five_hour: None,
            weekly: None,
            model_weekly: None,
            note: Some(
                "Provider does not expose local 5h/weekly quota percentages; turn limits update live during runs."
                    .to_string(),
            ),
            fetched_at,
        },
    }
}

async fn fetch_claude_quota(model: &str, fetched_at: String) -> ProviderQuotaUsage {
    let Some(home) = dirs::home_dir() else {
        return ProviderQuotaUsage {
            provider: "claude".to_string(),
            model: model.to_string(),
            note: Some("Unable to resolve user home directory for Claude credentials.".to_string()),
            fetched_at,
            ..Default::default()
        };
    };

    let creds_path = home.join(".claude").join(".credentials.json");
    let mut plan_tier: Option<String> = None;
    let mut access_token: Option<String> = None;
    let mut token_valid = false;

    if let Ok(raw) = fs::read_to_string(&creds_path) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(sub) = val
                .pointer("/claudeAiOauth/subscriptionType")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
            {
                plan_tier = Some(format!("Claude {}", capitalize_word(sub)));
            }
            let expires_at = val
                .pointer("/claudeAiOauth/expiresAt")
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            let now_ms = Utc::now().timestamp_millis();
            if let Some(tok) = val
                .pointer("/claudeAiOauth/accessToken")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
            {
                access_token = Some(tok.to_string());
                token_valid = expires_at > now_ms + 5_000;
            }
        }
    }

    if token_valid {
        if let Some(tok) = access_token {
            if let Ok(client) = Client::builder().timeout(Duration::from_secs(6)).build() {
                if let Ok(resp) = client
                    .get(CLAUDE_OAUTH_USAGE_URL)
                    .header("Authorization", format!("Bearer {tok}"))
                    .header("anthropic-beta", "oauth-2025-04-20")
                    .header("User-Agent", "claude-code/2.0.0")
                    .header("Accept", "application/json")
                    .send()
                    .await
                {
                    if resp.status().is_success() {
                        if let Ok(json) = resp.json::<serde_json::Value>().await {
                            return parse_claude_oauth_usage_json(
                                &json,
                                model,
                                plan_tier,
                                fetched_at,
                            );
                        }
                    }
                }
            }
        }
    }

    let projects_dir = home.join(".claude").join("projects");
    let now_sec = Utc::now().timestamp();
    if let Some(cached) = scan_claude_projects_rate_limit(&projects_dir, model, plan_tier.clone(), now_sec, &fetched_at) {
        return cached;
    }

    ProviderQuotaUsage {
        provider: "claude".to_string(),
        model: model.to_string(),
        plan_tier,
        five_hour: None,
        weekly: None,
        model_weekly: None,
        note: Some(
            "Claude OAuth token is expired or unavailable; limits refresh automatically after your next Claude turn."
                .to_string(),
        ),
        fetched_at,
    }
}

pub fn parse_claude_oauth_usage_json(
    json: &serde_json::Value,
    model: &str,
    plan_tier: Option<String>,
    fetched_at: String,
) -> ProviderQuotaUsage {
    let parse_bucket = |ptr: &str, label: &str| -> Option<QuotaWindow> {
        let obj = json.pointer(ptr)?.as_object()?;
        let pct = obj
            .get("utilization_precise")
            .or_else(|| obj.get("utilization"))
            .and_then(|v| v.as_f64())?;
        let resets_at = obj
            .get("resets_at")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let clamped = pct.clamp(0.0, 100.0);
        let status = Some(status_for_percent(clamped).to_string());
        Some(QuotaWindow {
            label: label.to_string(),
            used_percent: (clamped * 10.0).round() / 10.0,
            resets_at,
            status,
        })
    };

    let five_hour = parse_bucket("/five_hour", "5-Hour Limit");
    let weekly = parse_bucket("/seven_day", "Weekly (All Models)");
    let model_lower = model.to_ascii_lowercase();
    let model_weekly = if model_lower.contains("opus") {
        parse_bucket("/seven_day_opus", "Weekly (Opus)")
    } else if model_lower.contains("sonnet") {
        parse_bucket("/seven_day_sonnet", "Weekly (Sonnet)")
    } else {
        None
    };

    ProviderQuotaUsage {
        provider: "claude".to_string(),
        model: model.to_string(),
        plan_tier,
        five_hour,
        weekly,
        model_weekly,
        note: None,
        fetched_at,
    }
}

fn scan_claude_projects_rate_limit(
    projects_dir: &Path,
    model: &str,
    plan_tier: Option<String>,
    now_sec: i64,
    fetched_at: &str,
) -> Option<ProviderQuotaUsage> {
    let files = collect_recent_jsonl_files(projects_dir, 4, 6);
    for path in files {
        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        for line in raw.lines().rev() {
            if !line.contains("rate_limit_event") || !line.contains("unifiedWindows") {
                continue;
            }
            let Ok(val) = serde_json::from_str::<serde_json::Value>(line) else {
                continue;
            };
            if let Some(windows) = val.pointer("/rate_limit_info/unifiedWindows") {
                let five_hour = parse_unified_window(
                    windows.get("five_hour"),
                    "5-Hour Limit",
                    now_sec,
                );
                let weekly = parse_unified_window(
                    windows.get("seven_day"),
                    "Weekly (All Models)",
                    now_sec,
                );
                if five_hour.is_some() || weekly.is_some() {
                    return Some(ProviderQuotaUsage {
                        provider: "claude".to_string(),
                        model: model.to_string(),
                        plan_tier,
                        five_hour,
                        weekly,
                        model_weekly: None,
                        note: Some(
                            "Cached from last Claude session; refreshes live on next turn."
                                .to_string(),
                        ),
                        fetched_at: fetched_at.to_string(),
                    });
                }
            }
        }
    }
    None
}

fn parse_unified_window(
    val: Option<&serde_json::Value>,
    label: &str,
    now_sec: i64,
) -> Option<QuotaWindow> {
    let obj = val?.as_object()?;
    let raw_util = obj.get("utilization").and_then(|v| v.as_f64())?;
    let resets_sec = obj.get("resetsAt").and_then(|v| v.as_i64());
    let resets_at = obj.get("resetsAt").and_then(|v| {
        v.as_i64()
            .map(|n| n.to_string())
            .or_else(|| v.as_str().map(|s| s.to_string()))
    });
    let expired = resets_sec.is_some_and(|ts| ts <= now_sec);
    let pct = if expired {
        0.0
    } else if raw_util <= 1.0 {
        (raw_util * 100.0).clamp(0.0, 100.0)
    } else {
        raw_util.clamp(0.0, 100.0)
    };
    let status = if expired {
        Some("reset".to_string())
    } else {
        obj.get("status")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .or_else(|| Some(status_for_percent(pct).to_string()))
    };
    Some(QuotaWindow {
        label: label.to_string(),
        used_percent: (pct * 10.0).round() / 10.0,
        resets_at,
        status,
    })
}

fn fetch_codex_quota(model: &str, fetched_at: String) -> ProviderQuotaUsage {
    let Some(home) = dirs::home_dir() else {
        return ProviderQuotaUsage {
            provider: "codex".to_string(),
            model: model.to_string(),
            plan_tier: Some("Codex CLI".to_string()),
            note: Some("Unable to locate Codex session directory.".to_string()),
            fetched_at,
            ..Default::default()
        };
    };

    let sessions_dir = home.join(".codex").join("sessions");
    let files = collect_recent_jsonl_files(&sessions_dir, 5, 6);
    let now_sec = Utc::now().timestamp();
    let model_lower = model.to_ascii_lowercase();
    let mut fallback: Option<ProviderQuotaUsage> = None;

    for path in files {
        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        for line in raw.lines().rev() {
            if !line.contains("\"token_count\"") || !line.contains("\"rate_limits\"") {
                continue;
            }
            let Ok(val) = serde_json::from_str::<serde_json::Value>(line) else {
                continue;
            };
            let Some(rl) = val
                .pointer("/payload/rate_limits")
                .or_else(|| val.get("rate_limits"))
            else {
                continue;
            };
            let limit_id = rl
                .get("limit_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if let Some(parsed) = parse_codex_rate_limits_json(rl, model, now_sec, &fetched_at) {
                if !model_lower.is_empty() && !limit_id.is_empty() && model_lower.contains(&limit_id) && limit_id != "codex" {
                    return parsed;
                }
                if fallback.is_none() || limit_id == "codex" {
                    fallback = Some(parsed);
                    if limit_id == "codex" {
                        return fallback.unwrap();
                    }
                }
            }
        }
    }

    fallback.unwrap_or(ProviderQuotaUsage {
        provider: "codex".to_string(),
        model: model.to_string(),
        plan_tier: Some("Codex CLI".to_string()),
        five_hour: None,
        weekly: None,
        model_weekly: None,
        note: Some("No Codex session telemetry found yet; limits appear after your next Codex turn.".to_string()),
        fetched_at,
    })
}

pub fn parse_codex_rate_limits_json(
    rl: &serde_json::Value,
    model: &str,
    now_sec: i64,
    fetched_at: &str,
) -> Option<ProviderQuotaUsage> {
    let mut five_hour: Option<QuotaWindow> = None;
    let mut weekly: Option<QuotaWindow> = None;

    for key in ["primary", "secondary"] {
        let Some(obj) = rl.get(key).and_then(|v| v.as_object()) else {
            continue;
        };
        let Some(used_raw) = obj.get("used_percent").and_then(|v| v.as_f64()) else {
            continue;
        };
        let window_minutes = obj
            .get("window_minutes")
            .and_then(|v| v.as_i64())
            .unwrap_or(if key == "primary" { 300 } else { 10080 });
        let resets_sec = obj.get("resets_at").and_then(|v| v.as_i64());
        let expired = resets_sec.is_some_and(|ts| ts <= now_sec);
        let pct = if expired {
            0.0
        } else {
            used_raw.clamp(0.0, 100.0)
        };
        let status = if expired {
            Some("reset".to_string())
        } else {
            Some(status_for_percent(pct).to_string())
        };
        let resets_at = resets_sec.map(|n| n.to_string());

        if window_minutes <= 360 {
            five_hour = Some(QuotaWindow {
                label: "5-Hour Limit".to_string(),
                used_percent: (pct * 10.0).round() / 10.0,
                resets_at,
                status,
            });
        } else if window_minutes >= 1440 {
            weekly = Some(QuotaWindow {
                label: "Weekly Limit".to_string(),
                used_percent: (pct * 10.0).round() / 10.0,
                resets_at,
                status,
            });
        }
    }

    if five_hour.is_none() && weekly.is_none() {
        return None;
    }

    let plan_tier = rl
        .get("plan_type")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("Codex {}", capitalize_word(s)))
        .or_else(|| Some("Codex CLI".to_string()));

    Some(ProviderQuotaUsage {
        provider: "codex".to_string(),
        model: model.to_string(),
        plan_tier,
        five_hour,
        weekly,
        model_weekly: None,
        note: None,
        fetched_at: fetched_at.to_string(),
    })
}

fn collect_recent_jsonl_files(root: &Path, max_depth: usize, limit: usize) -> Vec<PathBuf> {
    if !root.is_dir() {
        return Vec::new();
    }
    let mut found: Vec<(SystemTime, PathBuf)> = Vec::new();
    walk_jsonl(root, 0, max_depth, &mut found);
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().take(limit).map(|(_, p)| p).collect()
}

fn walk_jsonl(dir: &Path, depth: usize, max_depth: usize, out: &mut Vec<(SystemTime, PathBuf)>) {
    if depth > max_depth {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_dir() {
            walk_jsonl(&path, depth + 1, max_depth, out);
        } else if ft.is_file()
            && path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("jsonl"))
        {
            let mtime = entry
                .metadata()
                .and_then(|m| m.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            out.push((mtime, path));
        }
    }
}

fn status_for_percent(pct: f64) -> &'static str {
    if pct >= 100.0 {
        "rejected"
    } else if pct >= 75.0 {
        "warning"
    } else {
        "ok"
    }
}

fn capitalize_word(s: &str) -> String {
    let mut chars = s.trim().chars();
    match chars.next() {
        None => String::new(),
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
    }
}

/*
    Query Antigravity CLI (`agy`) for live 5-hour and weekly model-group quotas
    without consuming prompt tokens (`agy -p "/usage" --output-format json`,
    falling back to `agy usage --output-format json` and plain-text TSV).
*/
async fn fetch_antigravity_quota(model: &str, fetched_at: String) -> ProviderQuotaUsage {
    let model_owned = model.to_string();
    let fetched_clone = fetched_at.clone();
    let custom_override = load_global_config()
        .ok()
        .and_then(|g| g.custom_binary_paths.get("antigravity").cloned());

    let parsed = tokio::task::spawn_blocking(move || {
        let resolved = resolve_executable("agy", custom_override.as_deref())?;
        let probe_variants: &[&[&str]] = &[
            &["-p", "/usage", "--output-format", "json", "--print-timeout", "10s"],
            &["usage", "--output-format", "json"],
            &["-p", "/usage", "--print-timeout", "10s"],
        ];

        for args in probe_variants {
            if let Ok(out) = run_probe_resolved(&resolved, args, None, 12, &[]) {
                if out.success && !out.stdout.trim().is_empty() {
                    if let Some(usage) =
                        parse_antigravity_usage_output(&out.stdout, &model_owned, fetched_clone.clone())
                    {
                        return Some(usage);
                    }
                }
            }
        }
        None
    })
    .await
    .ok()
    .flatten();

    parsed.unwrap_or_else(|| ProviderQuotaUsage {
        provider: "antigravity".to_string(),
        model: model.to_string(),
        plan_tier: Some("Antigravity CLI".to_string()),
        five_hour: None,
        weekly: None,
        model_weekly: None,
        note: Some(
            "Antigravity CLI quota unavailable; verify sign-in via Terminal (`agy acp --login`)."
                .to_string(),
        ),
        fetched_at,
    })
}

#[derive(Debug, Clone)]
struct AgyQuotaBucket {
    used_percent: f64,
    resets_at: Option<String>,
    status: Option<String>,
    disabled: bool,
    description: Option<String>,
}

#[derive(Debug, Clone)]
struct AgyQuotaGroup {
    name: String,
    description: String,
    five_hour: Option<AgyQuotaBucket>,
    weekly: Option<AgyQuotaBucket>,
}

fn short_agy_group_label(name: &str) -> String {
    let lower = name.to_ascii_lowercase();
    if lower.contains("claude") || lower.contains("gpt") {
        "Claude/GPT".to_string()
    } else if lower.contains("gemini") {
        "Gemini".to_string()
    } else {
        name.trim().to_string()
    }
}

fn is_rfc3339_expired(ts: &str, now_utc: DateTime<Utc>) -> bool {
    DateTime::parse_from_rfc3339(ts.trim())
        .map(|dt| dt.with_timezone(&Utc) <= now_utc)
        .unwrap_or(false)
}

fn build_agy_bucket(
    remaining_fraction: f64,
    resets_at: Option<String>,
    disabled: bool,
    description: Option<String>,
    now_utc: DateTime<Utc>,
) -> AgyQuotaBucket {
    let expired = resets_at
        .as_deref()
        .is_some_and(|ts| is_rfc3339_expired(ts, now_utc));
    let used_pct = if expired {
        0.0
    } else {
        let raw = (1.0 - remaining_fraction.clamp(0.0, 1.0)) * 100.0;
        (raw * 10.0).round() / 10.0
    };
    let status = if disabled {
        Some("disabled".to_string())
    } else if expired {
        Some("reset".to_string())
    } else {
        Some(status_for_percent(used_pct).to_string())
    };
    AgyQuotaBucket {
        used_percent: used_pct,
        resets_at,
        status,
        disabled,
        description,
    }
}

/*
    Parse Antigravity CLI `/usage` output from either structured JSON
    (`command.data.groups`) or tab-separated plain-text rows, selecting the
    active model family's 5-hour and weekly pools cleanly.
*/
pub fn parse_antigravity_usage_output(
    raw: &str,
    model: &str,
    fetched_at: String,
) -> Option<ProviderQuotaUsage> {
    parse_antigravity_usage_at(raw, model, fetched_at, Utc::now())
}

pub fn parse_antigravity_usage_at(
    raw: &str,
    model: &str,
    fetched_at: String,
    now_utc: DateTime<Utc>,
) -> Option<ProviderQuotaUsage> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut groups = parse_agy_usage_json_groups(trimmed, now_utc);
    if groups.is_empty() {
        groups = parse_agy_usage_tsv_groups(trimmed, now_utc);
    }
    if groups.is_empty() {
        return None;
    }

    let model_lower = model.to_ascii_lowercase();
    let wants_third_party = model_lower.contains("claude")
        || model_lower.contains("opus")
        || model_lower.contains("sonnet")
        || model_lower.contains("haiku")
        || model_lower.contains("gpt")
        || model_lower.contains("codex")
        || model_lower.contains("o3")
        || model_lower.contains("o4");

    let primary_idx = groups
        .iter()
        .position(|g| {
            let n = g.name.to_ascii_lowercase();
            let d = g.description.to_ascii_lowercase();
            if wants_third_party {
                n.contains("claude") || n.contains("gpt") || d.contains("claude") || d.contains("gpt")
            } else {
                n.contains("gemini") || d.contains("gemini")
            }
        })
        .unwrap_or(0);

    let primary = &groups[primary_idx];
    let secondary = groups
        .iter()
        .enumerate()
        .find(|(idx, _)| *idx != primary_idx)
        .map(|(_, g)| g);

    let primary_short = short_agy_group_label(&primary.name);
    let five_hour = primary
        .five_hour
        .as_ref()
        .filter(|b| !b.disabled)
        .map(|b| QuotaWindow {
            label: format!("5-Hour ({primary_short})"),
            used_percent: b.used_percent,
            resets_at: b.resets_at.clone(),
            status: b.status.clone(),
        });

    let primary_weekly = primary.weekly.as_ref().map(|b| QuotaWindow {
        label: format!("Weekly ({primary_short})"),
        used_percent: b.used_percent,
        resets_at: b.resets_at.clone(),
        status: b.status.clone(),
    });

    let secondary_weekly = secondary.and_then(|sec| {
        let sec_short = short_agy_group_label(&sec.name);
        sec.weekly.as_ref().map(|b| QuotaWindow {
            label: format!("Weekly ({sec_short})"),
            used_percent: b.used_percent,
            resets_at: b.resets_at.clone(),
            status: b.status.clone(),
        })
    });

    let (weekly, model_weekly) = match (primary_weekly, secondary_weekly) {
        (Some(pw), Some(sw)) => (Some(sw), Some(pw)),
        (Some(pw), None) => (Some(pw), None),
        (None, Some(sw)) => (Some(sw), None),
        (None, None) => (None, None),
    };

    let mut note: Option<String> = None;
    if let Some(ref b) = primary.weekly {
        if b.used_percent >= 100.0 {
            note = b
                .description
                .clone()
                .map(|s| s.replace('\u{2014}', " - "));
        }
    }
    if note.is_none() {
        if let Some(ref b) = primary.five_hour {
            if b.disabled {
                note = b
                    .description
                    .clone()
                    .map(|s| s.replace('\u{2014}', " - "));
            }
        }
    }

    Some(ProviderQuotaUsage {
        provider: "antigravity".to_string(),
        model: model.to_string(),
        plan_tier: Some(format!("Antigravity · {}", primary.name)),
        five_hour,
        weekly,
        model_weekly,
        note,
        fetched_at,
    })
}

fn parse_agy_usage_json_groups(trimmed: &str, now_utc: DateTime<Utc>) -> Vec<AgyQuotaGroup> {
    let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        return Vec::new();
    };
    let groups_arr = val
        .pointer("/command/data/groups")
        .or_else(|| val.pointer("/data/groups"))
        .or_else(|| val.get("groups"))
        .and_then(|v| v.as_array());

    let Some(items) = groups_arr else {
        if let Some(resp_str) = val.get("response").and_then(|v| v.as_str()) {
            return parse_agy_usage_tsv_groups(resp_str, now_utc);
        }
        return Vec::new();
    };

    let mut out = Vec::new();
    for item in items {
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Antigravity")
            .trim()
            .to_string();
        let description = item
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let mut five_hour = None;
        let mut weekly = None;

        if let Some(buckets) = item.get("buckets").and_then(|v| v.as_array()) {
            for b in buckets {
                let win = b
                    .get("window")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let id_l = b
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let name_l = b
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let disabled = b.get("disabled").and_then(|v| v.as_bool()).unwrap_or(false);
                let rem = b
                    .get("remaining_fraction")
                    .or_else(|| b.get("remainingFraction"))
                    .and_then(|v| v.as_f64())
                    .unwrap_or(if disabled { 1.0 } else { 0.0 });
                let reset_time = b
                    .get("reset_time")
                    .or_else(|| b.get("resetTime"))
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .map(String::from);
                let desc = b
                    .get("description")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .map(String::from);

                if win == "5h" || id_l.contains("5h") || name_l.contains("five hour") {
                    five_hour = Some(build_agy_bucket(rem, reset_time, disabled, desc, now_utc));
                } else if win == "weekly" || id_l.contains("weekly") || name_l.contains("weekly") {
                    weekly = Some(build_agy_bucket(rem, reset_time, disabled, desc, now_utc));
                }
            }
        }

        if five_hour.is_some() || weekly.is_some() {
            out.push(AgyQuotaGroup {
                name,
                description,
                five_hour,
                weekly,
            });
        }
    }
    out
}

fn parse_agy_usage_tsv_groups(raw: &str, now_utc: DateTime<Utc>) -> Vec<AgyQuotaGroup> {
    let mut out: Vec<AgyQuotaGroup> = Vec::new();
    for line in raw.lines() {
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() < 3 {
            continue;
        }
        let group_name = cols[0].trim();
        let limit_label = cols[1].trim().to_ascii_lowercase();
        let value_col = cols[2].trim();
        let reset_col = cols
            .get(3)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(String::from);

        if group_name.is_empty() {
            continue;
        }
        let disabled = value_col.eq_ignore_ascii_case("disabled");
        let rem_fraction = if disabled {
            1.0
        } else if let Some(num_str) = value_col.strip_suffix('%') {
            match num_str.trim().parse::<f64>() {
                Ok(pct) => (pct / 100.0).clamp(0.0, 1.0),
                Err(_) => continue,
            }
        } else {
            continue;
        };

        let is_5h = limit_label.contains("five hour") || limit_label.contains("5h") || limit_label.contains("5-hour");
        let is_weekly = limit_label.contains("weekly") || limit_label.contains("7d");
        if !is_5h && !is_weekly {
            continue;
        }

        let bucket = build_agy_bucket(
            rem_fraction,
            reset_col,
            disabled,
            None,
            now_utc,
        );
        if let Some(existing) = out.iter_mut().find(|g| g.name.eq_ignore_ascii_case(group_name)) {
            if is_5h {
                existing.five_hour = Some(bucket);
            } else {
                existing.weekly = Some(bucket);
            }
        } else {
            out.push(AgyQuotaGroup {
                name: group_name.to_string(),
                description: String::new(),
                five_hour: if is_5h { Some(bucket.clone()) } else { None },
                weekly: if is_weekly { Some(bucket) } else { None },
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_claude_oauth_usage_with_model_weekly_buckets() {
        let json = serde_json::json!({
            "five_hour": {
                "utilization": 48.0,
                "utilization_precise": 48.4,
                "resets_at": "2026-12-07T08:00:00Z"
            },
            "seven_day": {
                "utilization": 93.0,
                "utilization_precise": 92.8,
                "resets_at": "2026-12-12T21:00:00Z"
            },
            "seven_day_opus": {
                "utilization": 65.0,
                "resets_at": "2026-12-12T21:00:00Z"
            },
            "seven_day_sonnet": {
                "utilization": 31.0,
                "resets_at": "2026-12-12T21:00:00Z"
            }
        });

        let opus = parse_claude_oauth_usage_json(
            &json,
            "claude-opus-4-6",
            Some("Claude Pro".to_string()),
            "2026-12-07T06:00:00Z".to_string(),
        );
        assert_eq!(opus.five_hour.as_ref().unwrap().used_percent, 48.4);
        assert_eq!(opus.weekly.as_ref().unwrap().used_percent, 92.8);
        assert_eq!(opus.model_weekly.as_ref().unwrap().label, "Weekly (Opus)");
        assert_eq!(opus.model_weekly.as_ref().unwrap().used_percent, 65.0);

        let sonnet = parse_claude_oauth_usage_json(
            &json,
            "claude-sonnet-4-6",
            Some("Claude Pro".to_string()),
            "2026-12-07T06:00:00Z".to_string(),
        );
        assert_eq!(sonnet.model_weekly.as_ref().unwrap().label, "Weekly (Sonnet)");
        assert_eq!(sonnet.model_weekly.as_ref().unwrap().used_percent, 31.0);
    }

    #[test]
    fn parses_codex_rate_limits_and_clamps_expired_windows() {
        let rl = serde_json::json!({
            "limit_id": "codex",
            "plan_type": "plus",
            "primary": {
                "used_percent": 33.0,
                "window_minutes": 300,
                "resets_at": 1000
            },
            "secondary": {
                "used_percent": 82.0,
                "window_minutes": 10080,
                "resets_at": 5000
            }
        });

        let active = parse_codex_rate_limits_json(&rl, "gpt-5.3-codex", 500, "2026-12-07T06:00:00Z")
            .expect("parsed");
        assert_eq!(active.plan_tier.as_deref(), Some("Codex Plus"));
        assert_eq!(active.five_hour.as_ref().unwrap().used_percent, 33.0);
        assert_eq!(active.weekly.as_ref().unwrap().used_percent, 82.0);

        let after_reset =
            parse_codex_rate_limits_json(&rl, "gpt-5.3-codex", 1500, "2026-12-07T06:00:00Z")
                .expect("parsed");
        assert_eq!(after_reset.five_hour.as_ref().unwrap().used_percent, 0.0);
        assert_eq!(
            after_reset.five_hour.as_ref().unwrap().status.as_deref(),
            Some("reset")
        );
        assert_eq!(after_reset.weekly.as_ref().unwrap().used_percent, 82.0);
    }

    #[test]
    fn parses_antigravity_usage_json_and_tsv_for_gemini_and_claude_models() {
        let now_utc = DateTime::parse_from_rfc3339("2026-12-13T18:00:00Z")
            .expect("now")
            .with_timezone(&Utc);
        let sample_json = r#"{
            "status": "SUCCESS",
            "command": {
                "name": "usage",
                "data": {
                    "groups": [
                        {
                            "name": "Gemini Models",
                            "description": "Models within this group: Gemini 4 Neon, Gemini 4 Carbon",
                            "buckets": [
                                {"id":"gemini-weekly","window":"weekly","remaining_fraction":0.5003,"reset_time":"2026-12-20T00:22:34Z"},
                                {"id":"gemini-5h","window":"5h","remaining_fraction":0.7958,"reset_time":"2026-12-13T23:03:12Z"}
                            ]
                        },
                        {
                            "name": "Claude and GPT models",
                            "description": "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
                            "buckets": [
                                {"id":"3p-weekly","window":"weekly","remaining_fraction":0,"reset_time":"2026-12-13T20:07:32Z","description":"You have hit your weekly limit."},
                                {"id":"3p-5h","window":"5h","disabled":true,"remaining_fraction":1}
                            ]
                        }
                    ]
                }
            }
        }"#;

        let gemini = parse_antigravity_usage_at(
            sample_json,
            "gemini-4-neon-high",
            "2026-12-13T18:00:00Z".to_string(),
            now_utc,
        )
        .expect("gemini usage");
        assert_eq!(gemini.five_hour.as_ref().unwrap().used_percent, 20.4);
        assert_eq!(gemini.model_weekly.as_ref().unwrap().label, "Weekly (Gemini)");
        assert_eq!(gemini.model_weekly.as_ref().unwrap().used_percent, 50.0);
        assert_eq!(gemini.weekly.as_ref().unwrap().label, "Weekly (Claude/GPT)");
        assert_eq!(gemini.weekly.as_ref().unwrap().used_percent, 100.0);

        let claude = parse_antigravity_usage_at(
            sample_json,
            "claude-opus-5-5-high",
            "2026-12-13T18:00:00Z".to_string(),
            now_utc,
        )
        .expect("claude usage");
        assert!(claude.five_hour.is_none());
        assert_eq!(claude.model_weekly.as_ref().unwrap().label, "Weekly (Claude/GPT)");
        assert_eq!(claude.model_weekly.as_ref().unwrap().used_percent, 100.0);
        assert_eq!(
            claude.model_weekly.as_ref().unwrap().status.as_deref(),
            Some("rejected")
        );

        let tsv = "Gemini Models\tWeekly Limit Remaining\t50%\t2026-12-20T00:22:34Z\nGemini Models\tFive Hour Limit Remaining\t80%\t2026-12-13T23:03:12Z\n";
        let from_tsv = parse_antigravity_usage_at(
            tsv,
            "gemini-4-carbon-high",
            "2026-12-13T18:00:00Z".to_string(),
            now_utc,
        )
        .expect("tsv usage");
        assert_eq!(from_tsv.five_hour.as_ref().unwrap().used_percent, 20.0);
        assert_eq!(from_tsv.weekly.as_ref().unwrap().used_percent, 50.0);
    }
}
