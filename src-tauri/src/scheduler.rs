use std::path::{Path, PathBuf};
use std::time::Duration;
use chrono::{Datelike, Duration as ChronoDuration, NaiveTime, Utc, Weekday};
use tauri::{AppHandle, Emitter};
use crate::engine::ExecutionEngine;
use crate::orchestrator::run_autonomous_mission;
use crate::storage::load_global_config;
use crate::timeline::{list_missions, upsert_mission};
use crate::types::MissionRecord;

/*
    Compute the next UTC timestamp string for a simple human schedule string:
    - "manual" or "" -> None
    - "every:15m" / "every:30m" / "every:2h" -> now + interval
    - "hourly" -> now + 1 hour
    - "daily:09:00" -> next occurrence of HH:MM UTC
    - "weekdays:09:00" -> next weekday occurrence of HH:MM UTC
*/
pub fn compute_next_run_at(schedule: &str, from: chrono::DateTime<Utc>) -> Option<String> {
    let s = schedule.trim().to_ascii_lowercase();
    if s.is_empty() || s == "manual" {
        return None;
    }
    if s == "hourly" {
        return Some((from + ChronoDuration::hours(1)).to_rfc3339());
    }
    if let Some(rest) = s.strip_prefix("every:") {
        if let Some(mins) = rest.strip_suffix('m').and_then(|v| v.parse::<i64>().ok()) {
            return Some((from + ChronoDuration::minutes(mins.clamp(5, 1440))).to_rfc3339());
        }
        if let Some(hrs) = rest.strip_suffix('h').and_then(|v| v.parse::<i64>().ok()) {
            return Some((from + ChronoDuration::hours(hrs.clamp(1, 168))).to_rfc3339());
        }
    }
    if let Some(time_str) = s.strip_prefix("daily:").or_else(|| s.strip_prefix("weekdays:")) {
        let weekdays_only = s.starts_with("weekdays:");
        let target_time = NaiveTime::parse_from_str(time_str.trim(), "%H:%M")
            .unwrap_or_else(|_| NaiveTime::from_hms_opt(9, 0, 0).unwrap());
        let mut candidate_date = from.date_naive();
        for offset in 0..=8 {
            let d = candidate_date + ChronoDuration::days(offset);
            if weekdays_only && matches!(d.weekday(), Weekday::Sat | Weekday::Sun) {
                continue;
            }
            let dt = d.and_time(target_time).and_utc();
            if dt > from {
                return Some(dt.to_rfc3339());
            }
        }
        candidate_date += ChronoDuration::days(1);
        return Some(candidate_date.and_time(target_time).and_utc().to_rfc3339());
    }
    None
}

pub fn is_mission_due(mission: &MissionRecord, now: chrono::DateTime<Utc>) -> bool {
    if !mission.enabled {
        return false;
    }
    if mission.status == "running" {
        return false;
    }
    let sched = mission.schedule.trim();
    if sched.is_empty() || sched.eq_ignore_ascii_case("manual") {
        return false;
    }
    let Some(next_str) = mission.next_run_at.as_deref() else {
        return true;
    };
    chrono::DateTime::parse_from_rfc3339(next_str)
        .map(|dt| dt.with_timezone(&Utc) <= now)
        .unwrap_or(false)
}

/*
    Background mission scheduler loop: checks enabled scheduled automations
    every 45 seconds across recent workspaces, runs due tasks cleanly, and
    pushes completion summaries to the Inbox.
*/
pub fn start_mission_scheduler(app: AppHandle, engine: ExecutionEngine) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(45));
        loop {
            interval.tick().await;
            let Ok(global) = load_global_config() else {
                continue;
            };
            let now = Utc::now();
            for folder in global.recent_folders.iter().take(12) {
                let root = Path::new(folder);
                if !root.is_dir() {
                    continue;
                }
                let Ok(missions) = list_missions(root) else {
                    continue;
                };
                for mut m in missions {
                    if !is_mission_due(&m, now) {
                        continue;
                    }
                    m.last_run_at = Some(now.to_rfc3339());
                    m.next_run_at = compute_next_run_at(&m.schedule, now);
                    m.status = "running".to_string();
                    m.updated_at = now.to_rfc3339();
                    let _ = upsert_mission(root, m.clone());
                    let _ = app.emit("axonweft:mission-updated", &m);

                    let app_c = app.clone();
                    let engine_c = engine.clone();
                    let root_c = PathBuf::from(folder);
                    let mission_c = m.clone();
                    let mission_id = m.id.clone();
                    let title = m.title.clone();
                    tokio::spawn(async move {
                        let res = run_autonomous_mission(
                            &engine_c,
                            Some(app_c.clone()),
                            root_c,
                            mission_c,
                        )
                        .await;
                        let summary = match res {
                            Ok(done) => format!("Scheduled task `{title}` finished ({}).", done.status),
                            Err(err) => format!("Scheduled task `{title}` failed: {err}"),
                        };
                        let _ = app_c.emit(
                            "axonweft:inbox-alert",
                            serde_json::json!({
                                "kind": "automation",
                                "title": summary,
                                "missionId": mission_id,
                            }),
                        );
                    });
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_schedule_intervals_and_due_checks() {
        let base = chrono::DateTime::parse_from_rfc3339("2026-12-26T08:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let next_30 = compute_next_run_at("every:30m", base).unwrap();
        assert!(next_30.starts_with("2026-12-26T08:30:00"));

        let next_daily = compute_next_run_at("daily:09:00", base).unwrap();
        assert!(next_daily.starts_with("2026-12-26T09:00:00"));

        assert!(compute_next_run_at("manual", base).is_none());
    }
}
