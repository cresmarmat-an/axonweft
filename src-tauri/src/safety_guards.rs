use std::collections::HashSet;
use std::fs;
use std::path::Path;
use regex::Regex;
use crate::error::AxonResult;
use crate::files::list_workspace_files;
use crate::git::git_blame_context;
use crate::process::run_probe_command;
use crate::security::canonicalize_root;
use crate::types::{ImpactReport, SchemaSafetyIssue};

const HIGH_RISK_KEYWORDS: &[&str] = &[
    "auth",
    "security",
    "token",
    "password",
    "secret",
    "crypto",
    "payment",
    "billing",
    "stripe",
    "migration",
    "schema",
    "database",
    "cargo.toml",
    "package.json",
    ".env",
    "permission",
    "rbac",
];

fn is_test_path(rel: &str) -> bool {
    let lower = rel.to_ascii_lowercase();
    lower.contains(".test.")
        || lower.contains(".spec.")
        || lower.contains("_test.")
        || lower.starts_with("tests/")
        || lower.contains("/tests/")
        || lower.contains("/__tests__/")
}

fn is_high_risk_path(rel: &str) -> bool {
    let lower = rel.to_ascii_lowercase();
    HIGH_RISK_KEYWORDS.iter().any(|kw| lower.contains(kw))
}

/*
    Build a pre-edit structural impact report for a set of workspace files:
    finds direct importing dependents, matching test files, exported symbols,
    and recent git history so models understand blast radius before editing.
*/
pub fn analyze_change_impact(root: &Path, target_files: &[String]) -> AxonResult<ImpactReport> {
    let canonical = canonicalize_root(root)?;
    let normalized_targets: Vec<String> = target_files
        .iter()
        .map(|f| f.trim().replace('\\', "/").trim_start_matches("./").to_string())
        .filter(|f| !f.is_empty())
        .collect();
    if normalized_targets.is_empty() {
        return Ok(ImpactReport {
            risk_level: "low".to_string(),
            ..ImpactReport::default()
        });
    }

    let target_set: HashSet<String> = normalized_targets
        .iter()
        .map(|s| s.to_ascii_lowercase())
        .collect();
    let target_stems: Vec<String> = normalized_targets
        .iter()
        .filter_map(|p| {
            Path::new(p)
                .file_stem()
                .and_then(|s| s.to_str())
                .map(|s| s.to_ascii_lowercase())
        })
        .filter(|s| s.len() >= 3 && !matches!(s.as_str(), "index" | "mod" | "lib" | "main" | "types"))
        .collect();

    let export_re = Regex::new(
        r"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:fn|struct|enum|trait|function|class|interface|type|const|def|func)\s+([A-Za-z_][A-Za-z0-9_]*)",
    )
    .expect("export regex");

    let mut exported_symbols = Vec::new();
    let mut recent_blame = Vec::new();
    let mut high_risk_hit = false;

    for rel in &normalized_targets {
        if is_high_risk_path(rel) {
            high_risk_hit = true;
        }
        let full = canonical.join(rel);
        if let Ok(raw) = fs::read_to_string(&full) {
            for line in raw.lines().take(600) {
                if let Some(caps) = export_re.captures(line) {
                    if let Some(name) = caps.get(1).map(|m| m.as_str()) {
                        if name.len() >= 2 && !exported_symbols.iter().any(|s| s == name) {
                            exported_symbols.push(name.to_string());
                        }
                    }
                }
            }
        }
        if recent_blame.len() < 8 {
            if let Ok(commits) = git_blame_context(&canonical, rel, 3) {
                for line in commits {
                    recent_blame.push(format!("{rel}: {line}"));
                }
            }
        }
    }

    let all_entries = list_workspace_files(&canonical, None).unwrap_or_default();
    let mut direct_dependents = Vec::new();
    let mut related_tests = Vec::new();
    let mut scanned = 0usize;

    for entry in all_entries {
        if entry.is_dir || entry.is_axonweft {
            continue;
        }
        if target_set.contains(&entry.path.to_ascii_lowercase()) {
            continue;
        }
        let ext = Path::new(&entry.path)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(
            ext.as_str(),
            "rs" | "ts" | "tsx" | "js" | "jsx" | "mjs" | "py" | "go" | "java" | "cs"
        ) {
            continue;
        }
        scanned += 1;
        if scanned > 6000 {
            break;
        }

        let lower_path = entry.path.to_ascii_lowercase();
        let is_test = is_test_path(&entry.path);
        if is_test
            && target_stems
                .iter()
                .any(|stem| lower_path.contains(stem))
        {
            if !related_tests.contains(&entry.path) {
                related_tests.push(entry.path.clone());
            }
        }

        let full = canonical.join(&entry.path);
        let Ok(meta) = fs::metadata(&full) else {
            continue;
        };
        if meta.len() > 300_000 {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&full) else {
            continue;
        };
        let header: String = raw.lines().take(80).collect::<Vec<_>>().join("\n");
        let lower_header = header.to_ascii_lowercase();

        let imports_target = target_stems.iter().any(|stem| {
            lower_header.contains(&format!("/{stem}"))
                || lower_header.contains(&format!("::{stem}"))
                || lower_header.contains(&format!("import {stem}"))
                || lower_header.contains(&format!("from {stem}"))
                || lower_header.contains(&format!("'{stem}'"))
                || lower_header.contains(&format!("\"{stem}\""))
        });

        if imports_target {
            if is_test {
                if !related_tests.contains(&entry.path) {
                    related_tests.push(entry.path);
                }
            } else if direct_dependents.len() < 40 {
                direct_dependents.push(entry.path);
            }
        }
    }

    let risk_level = if high_risk_hit || direct_dependents.len() >= 10 {
        "high"
    } else if direct_dependents.len() >= 3 {
        "medium"
    } else {
        "low"
    }
    .to_string();

    Ok(ImpactReport {
        target_files: normalized_targets,
        direct_dependents,
        related_tests,
        exported_symbols: exported_symbols.into_iter().take(24).collect(),
        recent_blame: recent_blame.into_iter().take(10).collect(),
        risk_level,
    })
}

pub fn format_impact_prompt_block(report: &ImpactReport) -> String {
    if report.target_files.is_empty() {
        return String::new();
    }
    let mut out = format!(
        "## Pre-Edit Change Impact Analysis (risk: {})\nTarget files: {}\n",
        report.risk_level,
        report.target_files.join(", ")
    );
    if !report.direct_dependents.is_empty() {
        out.push_str(&format!(
            "Direct callers/importers ({}): {}\n",
            report.direct_dependents.len(),
            report
                .direct_dependents
                .iter()
                .take(15)
                .cloned()
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    if !report.related_tests.is_empty() {
        out.push_str(&format!(
            "Related tests to keep green: {}\n",
            report
                .related_tests
                .iter()
                .take(10)
                .cloned()
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    if !report.recent_blame.is_empty() {
        out.push_str("Recent git history for these files:\n");
        for b in report.recent_blame.iter().take(6) {
            out.push_str(&format!("- {b}\n"));
        }
    }
    out.push('\n');
    out
}

/*
    Database and API Breaking-Change Guard: inspects uncommitted Git diffs for
    destructive SQL operations, dropped Prisma/GraphQL/Protobuf fields, and
    removed exported public API symbols.
*/
pub fn detect_schema_breaking_changes(root: &Path) -> AxonResult<Vec<SchemaSafetyIssue>> {
    let canonical = canonicalize_root(root)?;
    let diff = run_probe_command("git", &["diff", "HEAD", "-U0"], Some(&canonical), 15);
    let Ok(out) = diff else {
        return Ok(Vec::new());
    };
    if !out.success || out.stdout.trim().is_empty() {
        return Ok(Vec::new());
    }
    Ok(scan_unified_diff_for_breaking_changes(&out.stdout))
}

pub fn scan_unified_diff_for_breaking_changes(diff_text: &str) -> Vec<SchemaSafetyIssue> {
    let sql_destructive_re = Regex::new(
        r"(?i)\b(DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE\s+TABLE|ALTER\s+TABLE\s+\S+\s+DROP|DELETE\s+FROM\s+\S+\s*;)",
    )
    .expect("sql regex");
    let removed_api_re = Regex::new(
        r"^\s*(?:pub\s+(?:fn|struct|enum|trait)|export\s+(?:interface|type|function|class))\s+([A-Za-z_][A-Za-z0-9_]*)",
    )
    .expect("api regex");
    let removed_proto_re = Regex::new(r"^\s*(?:optional|required|repeated)?\s*[A-Za-z0-9_.]+\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\d+")
        .expect("proto regex");

    let mut current_file = String::new();
    let mut issues = Vec::new();
    let mut added_lines_in_file: HashSet<String> = HashSet::new();
    let mut candidate_removed: Vec<(String, String, String)> = Vec::new();

    for line in diff_text.lines() {
        if let Some(rest) = line.strip_prefix("+++ b/") {
            flush_removed_candidates(&current_file, &candidate_removed, &added_lines_in_file, &mut issues);
            candidate_removed.clear();
            added_lines_in_file.clear();
            current_file = rest.trim().to_string();
            continue;
        }
        if current_file.is_empty() {
            continue;
        }
        let ext = Path::new(&current_file)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();

        if let Some(added) = line.strip_prefix('+') {
            if added.starts_with("++") {
                continue;
            }
            added_lines_in_file.insert(added.trim().to_string());
            if ext == "sql" || current_file.to_ascii_lowercase().contains("migration") {
                if let Some(m) = sql_destructive_re.find(added) {
                    issues.push(SchemaSafetyIssue {
                        file: current_file.clone(),
                        severity: "high".to_string(),
                        kind: "destructive_sql".to_string(),
                        detail: format!(
                            "Destructive SQL operation added ({}). Verify rollback and data preservation.",
                            m.as_str().trim()
                        ),
                        line: None,
                    });
                }
            }
        } else if let Some(removed) = line.strip_prefix('-') {
            if removed.starts_with("--") {
                continue;
            }
            let trimmed = removed.trim();
            if trimmed.is_empty() {
                continue;
            }
            if matches!(ext.as_str(), "proto" | "prisma" | "graphql" | "gql") {
                if let Some(caps) = removed_proto_re.captures(trimmed) {
                    let field = caps.get(1).map(|m| m.as_str()).unwrap_or(trimmed);
                    candidate_removed.push((
                        "schema_field_removed".to_string(),
                        field.to_string(),
                        format!("Removed schema field '{field}' in {current_file}."),
                    ));
                } else if !trimmed.starts_with("//") && !trimmed.starts_with('#') && trimmed.contains(':') {
                    let key = trimmed.split(':').next().unwrap_or(trimmed).trim();
                    if key.len() >= 2 {
                        candidate_removed.push((
                            "schema_field_removed".to_string(),
                            key.to_string(),
                            format!("Removed contract field '{key}' in {current_file}."),
                        ));
                    }
                }
            } else if matches!(ext.as_str(), "ts" | "tsx" | "rs") {
                if let Some(caps) = removed_api_re.captures(trimmed) {
                    let sym = caps.get(1).map(|m| m.as_str()).unwrap_or("");
                    if sym.len() >= 3 {
                        candidate_removed.push((
                            "public_symbol_removed".to_string(),
                            sym.to_string(),
                            format!("Exported symbol '{sym}' was removed or renamed in {current_file}."),
                        ));
                    }
                }
            }
        }
    }
    flush_removed_candidates(&current_file, &candidate_removed, &added_lines_in_file, &mut issues);

    issues.truncate(30);
    issues
}

fn flush_removed_candidates(
    file: &str,
    candidates: &[(String, String, String)],
    added_lines: &HashSet<String>,
    issues: &mut Vec<SchemaSafetyIssue>,
) {
    for (kind, token, detail) in candidates {
        let still_present = added_lines.iter().any(|l| l.contains(token));
        if !still_present {
            issues.push(SchemaSafetyIssue {
                file: file.to_string(),
                severity: if kind == "schema_field_removed" {
                    "high".to_string()
                } else {
                    "medium".to_string()
                },
                kind: kind.clone(),
                detail: detail.clone(),
                line: None,
            });
        }
    }
}

/*
    Death-Spiral Regression Detector: tracks compiler/test error counts across
    repair retries and triggers an automatic halt and checkpoint rewind when
    errors increase twice consecutively.
*/
#[derive(Debug, Default, Clone)]
pub struct DeathSpiralDetector {
    counts: Vec<usize>,
}

impl DeathSpiralDetector {
    pub fn record_output(&mut self, output: &str) -> usize {
        let count = count_error_lines(output);
        self.counts.push(count);
        count
    }

    pub fn is_regressing(&self) -> bool {
        let n = self.counts.len();
        if n < 3 {
            return false;
        }
        self.counts[n - 1] > self.counts[n - 2] && self.counts[n - 2] > self.counts[n - 3]
    }

    pub fn history(&self) -> &[usize] {
        &self.counts
    }
}

pub fn count_error_lines(output: &str) -> usize {
    let mut count = 0usize;
    for line in output.lines() {
        let l = line.trim().to_ascii_lowercase();
        if l.starts_with("error[")
            || l.starts_with("error:")
            || l.contains(": error ts")
            || l.starts_with("fail ")
            || l.starts_with("failed ")
            || l.contains("assertion failed")
            || l.contains("syntaxerror")
            || l.contains("typeerror")
        {
            count += 1;
        }
    }
    count.max(if output.trim().is_empty() { 0 } else { 1 })
}

/*
    Touch-Only Formatter: formats strictly the files modified during a turn so
    diffs stay focused without reformatting unrelated code across the repo.
*/
pub fn format_touched_files_only(root: &Path, touched_files: &[String]) {
    if touched_files.is_empty() {
        return;
    }
    let Ok(canonical) = canonicalize_root(root) else {
        return;
    };

    let rs_files: Vec<String> = touched_files
        .iter()
        .filter(|f| f.ends_with(".rs"))
        .take(30)
        .cloned()
        .collect();
    if !rs_files.is_empty() {
        let args: Vec<&str> = rs_files.iter().map(String::as_str).collect();
        let _ = run_probe_command("rustfmt", &args, Some(&canonical), 15);
    }

    let js_files: Vec<String> = touched_files
        .iter()
        .filter(|f| {
            f.ends_with(".ts")
                || f.ends_with(".tsx")
                || f.ends_with(".js")
                || f.ends_with(".jsx")
                || f.ends_with(".css")
                || f.ends_with(".json")
        })
        .take(30)
        .cloned()
        .collect();
    if !js_files.is_empty() && canonical.join("node_modules/.bin/prettier").exists()
        || canonical.join("node_modules/.bin/prettier.cmd").exists()
    {
        let mut args = vec!["prettier", "--write"];
        for f in &js_files {
            args.push(f.as_str());
        }
        let _ = run_probe_command("npx", &args, Some(&canonical), 20);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn analyzes_file_impact_and_finds_dependents_and_tests() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src/auth")).unwrap();
        fs::create_dir_all(dir.path().join("src/routes")).unwrap();
        fs::create_dir_all(dir.path().join("src/test")).unwrap();

        fs::write(
            dir.path().join("src/auth/tokenGuard.ts"),
            "export function verifySessionToken(t: string) { return t.length > 0; }\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("src/routes/checkout.ts"),
            "import { verifySessionToken } from '../auth/tokenGuard';\nexport const ok = verifySessionToken('a');\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("src/test/tokenGuard.test.ts"),
            "import { verifySessionToken } from '../auth/tokenGuard';\n",
        )
        .unwrap();

        let report = analyze_change_impact(dir.path(), &["src/auth/tokenGuard.ts".to_string()]).unwrap();
        assert_eq!(report.risk_level, "high");
        assert!(report.direct_dependents.contains(&"src/routes/checkout.ts".to_string()));
        assert!(report.related_tests.contains(&"src/test/tokenGuard.test.ts".to_string()));
        assert!(report.exported_symbols.contains(&"verifySessionToken".to_string()));
    }

    #[test]
    fn detects_destructive_sql_and_removed_exported_symbols() {
        let diff = r#"diff --git a/migrations/002.sql b/migrations/002.sql
+++ b/migrations/002.sql
@@ -1,0 +1,2 @@
+ALTER TABLE users DROP COLUMN legacy_token;
diff --git a/src/api.ts b/src/api.ts
+++ b/src/api.ts
@@ -1,2 +1,1 @@
-export interface LegacyInvoice { id: string }
+export const keep = 1;
"#;
        let issues = scan_unified_diff_for_breaking_changes(diff);
        assert!(issues.iter().any(|i| i.kind == "destructive_sql"));
        assert!(issues.iter().any(|i| i.kind == "public_symbol_removed"));
    }

    #[test]
    fn death_spiral_detector_trips_on_two_consecutive_increases() {
        let mut det = DeathSpiralDetector::default();
        assert_eq!(det.record_output("error[E01]: a\nerror[E02]: b"), 2);
        assert!(!det.is_regressing());
        assert_eq!(det.record_output("error[E01]: a\nerror[E02]: b\nerror[E03]: c"), 3);
        assert!(!det.is_regressing());
        assert_eq!(
            det.record_output("error[E01]: a\nerror[E02]: b\nerror[E03]: c\nerror[E04]: d\nerror[E05]: e"),
            5
        );
        assert!(det.is_regressing());
    }
}
