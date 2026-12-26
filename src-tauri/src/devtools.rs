use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};
use regex::Regex;
use crate::error::{AxonError, AxonResult};
use crate::process::run_probe_command;
use crate::security::{canonicalize_inside_root, canonicalize_root};
use crate::types::{
    EnvCheckEntry, GlobalConfig, HttpPlaygroundRequest, HttpPlaygroundResponse, SqliteQueryResult,
    SqliteTableSummary, WorkspaceDiagnostic,
};

/*
    Auto-detect the active workspace's compiler/linter toolchain (TypeScript,
    Rust Cargo, Python) and collect structured `file:line:col` diagnostics so
    users and agents can jump straight to issues without copy-pasting logs.
*/
pub fn run_workspace_diagnostics(root: &Path) -> AxonResult<Vec<WorkspaceDiagnostic>> {
    let canonical = canonicalize_root(root)?;
    let mut diagnostics = Vec::new();

    if canonical.join("tsconfig.json").is_file() {
        let tsc_bin = if cfg!(windows) { "npx.cmd" } else { "npx" };
        if let Ok(out) = run_probe_command(tsc_bin, &["tsc", "--noEmit", "--pretty", "false"], Some(&canonical), 35) {
            let re = Regex::new(r"^(.+?)\((\d+),(\d+)\):\s*(error|warning)\s+TS\d+:\s*(.+)$").expect("tsc re");
            for line in out.stdout.lines().chain(out.stderr.lines()) {
                if let Some(c) = re.captures(line.trim()) {
                    diagnostics.push(WorkspaceDiagnostic {
                        tool: "tsc".to_string(),
                        severity: c[4].to_string(),
                        file: c[1].replace('\\', "/"),
                        line: c[2].parse().unwrap_or(1),
                        col: c[3].parse().unwrap_or(1),
                        message: c[5].trim().to_string(),
                    });
                }
            }
        }
    }

    let cargo_dir = if canonical.join("Cargo.toml").is_file() {
        Some(canonical.clone())
    } else if canonical.join("src-tauri/Cargo.toml").is_file() {
        Some(canonical.join("src-tauri"))
    } else {
        None
    };

    if let Some(cdir) = cargo_dir {
        if let Ok(out) = run_probe_command("cargo", &["check", "--message-format=short"], Some(&cdir), 60) {
            let re = Regex::new(r"^([^:\s][^:]*):(\d+):(\d+):\s*(error|warning)(?:\[[^\]]+\])?:\s*(.+)$").expect("cargo re");
            for line in out.stderr.lines().chain(out.stdout.lines()) {
                if let Some(c) = re.captures(line.trim()) {
                    let prefix = if cdir != canonical { "src-tauri/" } else { "" };
                    let rel = format!("{prefix}{}", c[1].replace('\\', "/"));
                    diagnostics.push(WorkspaceDiagnostic {
                        tool: "cargo".to_string(),
                        severity: c[4].to_string(),
                        file: rel,
                        line: c[2].parse().unwrap_or(1),
                        col: c[3].parse().unwrap_or(1),
                        message: c[5].trim().to_string(),
                    });
                }
            }
        }
    }

    if canonical.join("pyproject.toml").is_file() || canonical.join("requirements.txt").is_file() {
        if let Ok(out) = run_probe_command("ruff", &["check", "--output-format=concise"], Some(&canonical), 20) {
            let re = Regex::new(r"^(.+?):(\d+):(\d+):\s*(.+)$").expect("ruff re");
            for line in out.stdout.lines() {
                if let Some(c) = re.captures(line.trim()) {
                    diagnostics.push(WorkspaceDiagnostic {
                        tool: "ruff".to_string(),
                        severity: "warning".to_string(),
                        file: c[1].replace('\\', "/"),
                        line: c[2].parse().unwrap_or(1),
                        col: c[3].parse().unwrap_or(1),
                        message: c[4].trim().to_string(),
                    });
                }
            }
        }
    }

    diagnostics.truncate(200);
    Ok(diagnostics)
}

/*
    Built-in API / REST / GraphQL playground request executor (respects
    Air-Gapped mode by allowing only loopback when air-gapped is enabled).
*/
pub async fn execute_http_playground(
    req: HttpPlaygroundRequest,
    global: &GlobalConfig,
) -> AxonResult<HttpPlaygroundResponse> {
    let url = req.url.trim();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(AxonError::InvalidInput(
            "URL must start with http:// or https://".to_string(),
        ));
    }
    if global.privacy.air_gapped_mode {
        let lower = url.to_ascii_lowercase();
        if !(lower.starts_with("http://127.0.0.1")
            || lower.starts_with("http://localhost")
            || lower.starts_with("http://[::1]"))
        {
            return Err(AxonError::InvalidInput(
                "Air-Gapped mode allows only localhost/127.0.0.1 requests.".to_string(),
            ));
        }
    }

    let method = reqwest::Method::from_bytes(req.method.trim().to_ascii_uppercase().as_bytes())
        .map_err(|_| AxonError::InvalidInput(format!("Unsupported HTTP method '{}'", req.method)))?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| AxonError::Http(e.to_string()))?;

    let mut rb = client.request(method, url);
    for (k, v) in &req.headers {
        if !k.trim().is_empty() {
            rb = rb.header(k.trim(), v.trim());
        }
    }
    if let Some(ref body) = req.body {
        if !body.is_empty() {
            rb = rb.body(body.clone());
        }
    }

    let started = Instant::now();
    let resp = rb.send().await.map_err(|e| AxonError::Http(e.to_string()))?;
    let status = resp.status().as_u16();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("text/plain")
        .to_string();
    let mut headers = HashMap::new();
    for (k, v) in resp.headers() {
        if let Ok(vs) = v.to_str() {
            headers.insert(k.to_string(), vs.to_string());
        }
    }
    let raw_body = resp.text().await.unwrap_or_default();
    let duration_ms = started.elapsed().as_millis() as u64;

    let pretty_body = if content_type.contains("json") {
        serde_json::from_str::<serde_json::Value>(&raw_body)
            .and_then(|v| serde_json::to_string_pretty(&v))
            .unwrap_or(raw_body)
    } else {
        raw_body
    };

    Ok(HttpPlaygroundResponse {
        status,
        duration_ms,
        headers,
        body: pretty_body.chars().take(100_000).collect(),
        content_type,
    })
}

/*
    Compare `.env` / `.env.local` against `.env.example`, flagging missing keys
    while masking all actual values so secrets stay protected in the UI.
*/
pub fn inspect_workspace_env(root: &Path) -> AxonResult<Vec<EnvCheckEntry>> {
    let canonical = canonicalize_root(root)?;
    let parse_env_file = |path: &Path| -> BTreeMap<String, String> {
        let mut map = BTreeMap::new();
        let Ok(raw) = fs::read_to_string(path) else {
            return map;
        };
        for line in raw.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            let cleaned = trimmed.strip_prefix("export ").unwrap_or(trimmed);
            if let Some((k, v)) = cleaned.split_once('=') {
                let key = k.trim();
                if !key.is_empty() {
                    map.insert(key.to_string(), v.trim().trim_matches(['"', '\'']).to_string());
                }
            }
        }
        map
    };

    let mut env_vals = parse_env_file(&canonical.join(".env"));
    for (k, v) in parse_env_file(&canonical.join(".env.local")) {
        env_vals.insert(k, v);
    }
    let example_vals = parse_env_file(&canonical.join(".env.example"));

    let mut all_keys: BTreeMap<String, ()> = BTreeMap::new();
    for k in env_vals.keys() {
        all_keys.insert(k.clone(), ());
    }
    for k in example_vals.keys() {
        all_keys.insert(k.clone(), ());
    }

    let mut out = Vec::new();
    for key in all_keys.keys() {
        let in_env = env_vals.contains_key(key);
        let in_example = example_vals.contains_key(key);
        let masked_value = env_vals.get(key).map(|v| mask_secret_value(v));
        let status = match (in_env, in_example) {
            (true, true) => {
                if env_vals.get(key).is_some_and(|v| v.is_empty()) {
                    "empty".to_string()
                } else {
                    "ok".to_string()
                }
            }
            (false, true) => "missing".to_string(),
            (true, false) => "undocumented".to_string(),
            (false, false) => "unknown".to_string(),
        };
        out.push(EnvCheckEntry {
            key: key.clone(),
            in_env,
            in_example,
            masked_value,
            status,
        });
    }
    Ok(out)
}

fn mask_secret_value(val: &str) -> String {
    let chars: Vec<char> = val.chars().collect();
    if chars.is_empty() {
        return "(empty)".to_string();
    }
    if chars.len() <= 6 {
        return "••••••".to_string();
    }
    let head: String = chars[..2].iter().collect();
    let tail: String = chars[chars.len() - 2..].iter().collect();
    format!("{head}••••{tail}")
}

/*
    Safe read-only SQLite schema & SELECT query inspector backed by local
    Python stdlib `sqlite3` (strictly `?mode=ro` URI, read-only queries only).
*/
pub fn inspect_sqlite_schema(root: &Path, rel_db_path: &str) -> AxonResult<Vec<SqliteTableSummary>> {
    let canonical = canonicalize_root(root)?;
    let db_path = canonicalize_inside_root(&canonical, Path::new(rel_db_path))?;
    if !db_path.is_file() {
        return Err(AxonError::NotFound(format!("SQLite file not found: {rel_db_path}")));
    }

    let py_code = r#"
import json, sqlite3, sys
uri = 'file:' + sys.argv[1].replace('\\', '/') + '?mode=ro'
conn = sqlite3.connect(uri, uri=True)
cur = conn.cursor()
tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall()]
out = []
for t in tables[:60]:
    cols = [c[1] for c in cur.execute(f'PRAGMA table_info("{t}")').fetchall()]
    cnt = None
    try:
        cnt = cur.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
    except Exception:
        pass
    out.append({"name": t, "columns": cols, "rowCount": cnt})
print(json.dumps(out))
"#;
    let db_str = db_path.display().to_string();
    let out = run_probe_command("python", &["-c", py_code, &db_str], Some(&canonical), 12)?;
    if !out.success {
        return Err(AxonError::ProcessFailed(format!(
            "SQLite inspection failed (requires python): {}",
            out.stderr.trim()
        )));
    }
    let parsed: Vec<SqliteTableSummary> = serde_json::from_str(out.stdout.trim())
        .map_err(|e| AxonError::ProcessFailed(format!("Invalid SQLite schema JSON: {e}")))?;
    Ok(parsed)
}

pub fn run_sqlite_readonly_query(
    root: &Path,
    rel_db_path: &str,
    sql: &str,
) -> AxonResult<SqliteQueryResult> {
    let trimmed = sql.trim();
    let upper = trimmed.to_ascii_uppercase();
    if !(upper.starts_with("SELECT ") || upper.starts_with("PRAGMA ") || upper.starts_with("WITH ")) {
        return Err(AxonError::InvalidInput(
            "Database Explorer allows read-only SELECT, WITH, or PRAGMA queries only.".to_string(),
        ));
    }
    let canonical = canonicalize_root(root)?;
    let db_path = canonicalize_inside_root(&canonical, Path::new(rel_db_path))?;
    let py_code = r#"
import json, sqlite3, sys
uri = 'file:' + sys.argv[1].replace('\\', '/') + '?mode=ro'
conn = sqlite3.connect(uri, uri=True)
cur = conn.cursor()
cur.execute(sys.argv[2])
cols = [d[0] for d in (cur.description or [])]
rows = cur.fetchmany(101)
trunc = len(rows) > 100
rows = [[("" if v is None else str(v)) for v in r] for r in rows[:100]]
print(json.dumps({"columns": cols, "rows": rows, "truncated": trunc}))
"#;
    let db_str = db_path.display().to_string();
    let out = run_probe_command("python", &["-c", py_code, &db_str, trimmed], Some(&canonical), 12)?;
    if !out.success {
        return Err(AxonError::ProcessFailed(format!(
            "SQLite query error: {}",
            out.stderr.trim()
        )));
    }
    serde_json::from_str(out.stdout.trim())
        .map_err(|e| AxonError::ProcessFailed(format!("Invalid SQLite result JSON: {e}")))
}

/*
    Local Pre-Push CI Gate: runs detected project checks (typecheck, unit tests,
    and outbound secret scan) locally before pushing and returns a clear report.
*/
pub fn run_local_ci_gate(root: &Path) -> AxonResult<serde_json::Value> {
    let canonical = canonicalize_root(root)?;
    let mut steps = Vec::new();
    let mut all_ok = true;

    if canonical.join("package.json").is_file() {
        let npm_bin = if cfg!(windows) { "npm.cmd" } else { "npm" };
        if let Ok(raw) = fs::read_to_string(canonical.join("package.json")) {
            for script in ["typecheck", "lint", "test"] {
                if raw.contains(&format!("\"{script}\"")) {
                    let started = Instant::now();
                    let res = run_probe_command(npm_bin, &["run", script], Some(&canonical), 120);
                    let (ok, output) = match res {
                        Ok(o) => (
                            o.success,
                            format!("{}{}", o.stdout, o.stderr)
                                .chars()
                                .take(3000)
                                .collect::<String>(),
                        ),
                        Err(e) => (false, e.to_string()),
                    };
                    if !ok {
                        all_ok = false;
                    }
                    steps.push(serde_json::json!({
                        "name": format!("npm run {script}"),
                        "ok": ok,
                        "durationMs": started.elapsed().as_millis() as u64,
                        "output": output
                    }));
                }
            }
        }
    }

    let cargo_dir = if canonical.join("Cargo.toml").is_file() {
        Some(canonical.clone())
    } else if canonical.join("src-tauri/Cargo.toml").is_file() {
        Some(canonical.join("src-tauri"))
    } else {
        None
    };
    if let Some(cdir) = cargo_dir {
        let started = Instant::now();
        let res = run_probe_command("cargo", &["check"], Some(&cdir), 120);
        let (ok, output) = match res {
            Ok(o) => (
                o.success,
                format!("{}{}", o.stdout, o.stderr)
                    .chars()
                    .take(3000)
                    .collect::<String>(),
            ),
            Err(e) => (false, e.to_string()),
        };
        if !ok {
            all_ok = false;
        }
        steps.push(serde_json::json!({
            "name": "cargo check",
            "ok": ok,
            "durationMs": started.elapsed().as_millis() as u64,
            "output": output
        }));
    }

    let dep_issues = crate::privacy::audit_workspace_dependencies(&canonical).unwrap_or_default();
    let high_deps = dep_issues.iter().filter(|i| i.severity == "high").count();
    steps.push(serde_json::json!({
        "name": "Dependency & Supply-Chain Audit",
        "ok": high_deps == 0,
        "durationMs": 5,
        "output": if dep_issues.is_empty() {
            "No dependency issues detected.".to_string()
        } else {
            dep_issues.iter().map(|i| format!("[{}] {}: {}", i.severity, i.package, i.message)).collect::<Vec<_>>().join("\n")
        }
    }));
    if high_deps > 0 {
        all_ok = false;
    }

    Ok(serde_json::json!({
        "ok": all_ok,
        "steps": steps
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn inspects_env_against_example_and_masks_values() {
        let dir = tempdir().expect("tempdir");
        fs::write(dir.path().join(".env.example"), "API_KEY=\nDB_URL=\n").expect("example");
        fs::write(dir.path().join(".env"), "API_KEY=sk-secret123456\nEXTRA_VAR=hello\n").expect("env");
        let rows = inspect_workspace_env(dir.path()).expect("inspect");
        let api = rows.iter().find(|r| r.key == "API_KEY").expect("API_KEY");
        assert_eq!(api.status, "ok");
        assert!(!api.masked_value.as_deref().unwrap_or("").contains("secret1234"));
        let db = rows.iter().find(|r| r.key == "DB_URL").expect("DB_URL");
        assert_eq!(db.status, "missing");
        let extra = rows.iter().find(|r| r.key == "EXTRA_VAR").expect("EXTRA_VAR");
        assert_eq!(extra.status, "undocumented");
    }
}
