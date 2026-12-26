use std::collections::HashMap;
use std::fs;
use std::path::Path;
use regex::Regex;
use crate::error::{AxonError, AxonResult};
use crate::security::canonicalize_root;
use crate::types::{DependencyAuditIssue, GlobalConfig, PrivacyConfig};

/*
    Outbound Privacy Scrubber Proxy: replaces secrets, private keys, JWTs,
    emails, and user-defined patterns with deterministic reversible tokens
    before prompts leave the machine to cloud providers, then restores tokens
    locally if needed.
*/
#[derive(Debug, Clone, Default)]
pub struct ScrubContext {
    token_to_original: HashMap<String, String>,
    original_to_token: HashMap<String, String>,
    counter: usize,
}

impl ScrubContext {
    pub fn scrub(&mut self, input: &str, cfg: &PrivacyConfig) -> String {
        if !cfg.scrub_outbound_secrets || input.is_empty() {
            return input.to_string();
        }

        let builtin = [
            ("PRIVKEY", r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----"),
            ("JWT", r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"),
            ("APIKEY", r"\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{14,}|AKIA[0-9A-Z]{16})\b"),
            ("EMAIL", r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"),
        ];

        let mut text = input.to_string();
        for (tag, pat) in builtin {
            if let Ok(re) = Regex::new(pat) {
                text = self.apply_regex(&text, &re, tag);
            }
        }
        for (idx, custom) in cfg.custom_scrub_patterns.iter().enumerate() {
            let trimmed = custom.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(re) = Regex::new(trimmed) {
                text = self.apply_regex(&text, &re, &format!("CUSTOM{}", idx + 1));
            }
        }
        text
    }

    fn apply_regex(&mut self, input: &str, re: &Regex, tag: &str) -> String {
        re.replace_all(input, |caps: &regex::Captures| {
            let matched = caps.get(0).map(|m| m.as_str()).unwrap_or("");
            if matched.is_empty() || matched.starts_with("__AXON_") {
                return matched.to_string();
            }
            if let Some(existing) = self.original_to_token.get(matched) {
                return existing.clone();
            }
            self.counter += 1;
            let token = format!("__AXON_{}_{}__", tag, self.counter);
            self.original_to_token.insert(matched.to_string(), token.clone());
            self.token_to_original.insert(token.clone(), matched.to_string());
            token
        })
        .into_owned()
    }

    pub fn restore(&self, output: &str) -> String {
        if self.token_to_original.is_empty() {
            return output.to_string();
        }
        let mut restored = output.to_string();
        for (token, orig) in &self.token_to_original {
            restored = restored.replace(token, orig);
        }
        restored
    }

    pub fn redacted_count(&self) -> usize {
        self.token_to_original.len()
    }
}

/*
    Enforce Strict Air-Gapped / Offline Lock mode: when enabled, only local
    providers (local_ai or custom API endpoints pointing to loopback) are
    permitted to execute; all cloud CLIs, cloud APIs, and web fetches are blocked.
*/
pub fn ensure_provider_allowed_by_privacy(global: &GlobalConfig, provider_id: &str) -> AxonResult<()> {
    if !global.privacy.air_gapped_mode {
        return Ok(());
    }
    if provider_id == "local_ai" {
        return Ok(());
    }
    if let Some(api) = global.custom_api_providers.iter().find(|p| p.id == provider_id) {
        let lower = api.base_url.to_ascii_lowercase();
        if lower.starts_with("http://127.0.0.1")
            || lower.starts_with("http://localhost")
            || lower.starts_with("http://[::1]")
        {
            return Ok(());
        }
    }
    Err(AxonError::InvalidInput(format!(
        "Air-Gapped Offline Lock is enabled. Cloud provider '{provider_id}' is blocked; switch to Local AI or disable Air-Gapped mode in Settings > Safety."
    )))
}

/*
    Deterministic local Dependency & Supply-Chain Auditor scanning package.json,
    Cargo.toml, and requirements.txt for unpinned wildcards, insecure URLs,
    deprecated/risky packages, and missing lockfiles.
*/
pub fn audit_workspace_dependencies(root: &Path) -> AxonResult<Vec<DependencyAuditIssue>> {
    let canonical = canonicalize_root(root)?;
    let mut issues = Vec::new();

    let pkg_path = canonical.join("package.json");
    if pkg_path.is_file() {
        if !canonical.join("package-lock.json").is_file()
            && !canonical.join("pnpm-lock.yaml").is_file()
            && !canonical.join("yarn.lock").is_file()
            && !canonical.join("bun.lockb").is_file()
        {
            issues.push(DependencyAuditIssue {
                ecosystem: "npm".to_string(),
                package: "package.json".to_string(),
                version: "-".to_string(),
                severity: "warning".to_string(),
                message: "No lockfile (package-lock.json / pnpm-lock.yaml / yarn.lock) found for reproducible installs.".to_string(),
            });
        }
        if let Ok(raw) = fs::read_to_string(&pkg_path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                for section in ["dependencies", "devDependencies"] {
                    if let Some(map) = val.get(section).and_then(|v| v.as_object()) {
                        for (pkg, ver_val) in map {
                            let ver = ver_val.as_str().unwrap_or("");
                            if ver == "*" || ver.eq_ignore_ascii_case("latest") {
                                issues.push(DependencyAuditIssue {
                                    ecosystem: "npm".to_string(),
                                    package: pkg.clone(),
                                    version: ver.to_string(),
                                    severity: "high".to_string(),
                                    message: "Unpinned wildcard or `latest` version risks supply-chain drift.".to_string(),
                                });
                            } else if ver.starts_with("http://") {
                                issues.push(DependencyAuditIssue {
                                    ecosystem: "npm".to_string(),
                                    package: pkg.clone(),
                                    version: ver.to_string(),
                                    severity: "high".to_string(),
                                    message: "Insecure plaintext HTTP dependency URL detected.".to_string(),
                                });
                            }
                            if matches!(pkg.as_str(), "request" | "node-uuid" | "event-stream" | "left-pad") {
                                issues.push(DependencyAuditIssue {
                                    ecosystem: "npm".to_string(),
                                    package: pkg.clone(),
                                    version: ver.to_string(),
                                    severity: "warning".to_string(),
                                    message: "Deprecated or historically risky package; consider a maintained alternative.".to_string(),
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    for cargo_rel in ["Cargo.toml", "src-tauri/Cargo.toml"] {
        let cargo_path = canonical.join(cargo_rel);
        if cargo_path.is_file() {
            if let Ok(raw) = fs::read_to_string(&cargo_path) {
                for line in raw.lines() {
                    let trimmed = line.trim();
                    if trimmed.contains("= \"*\"") {
                        let name = trimmed.split('=').next().unwrap_or("crate").trim();
                        issues.push(DependencyAuditIssue {
                            ecosystem: "cargo".to_string(),
                            package: name.to_string(),
                            version: "*".to_string(),
                            severity: "high".to_string(),
                            message: format!("Unpinned wildcard version in {cargo_rel}."),
                        });
                    }
                    if trimmed.contains("git = \"http://") {
                        let name = trimmed.split('=').next().unwrap_or("crate").trim();
                        issues.push(DependencyAuditIssue {
                            ecosystem: "cargo".to_string(),
                            package: name.to_string(),
                            version: "git".to_string(),
                            severity: "high".to_string(),
                            message: format!("Insecure plaintext HTTP git dependency in {cargo_rel}."),
                        });
                    }
                }
            }
        }
    }

    let req_path = canonical.join("requirements.txt");
    if req_path.is_file() {
        if let Ok(raw) = fs::read_to_string(&req_path) {
            for line in raw.lines() {
                let t = line.trim();
                if t.is_empty() || t.starts_with('#') || t.starts_with('-') {
                    continue;
                }
                if !t.contains("==") && !t.contains(">=") && !t.contains("~=") {
                    issues.push(DependencyAuditIssue {
                        ecosystem: "pip".to_string(),
                        package: t.to_string(),
                        version: "unpinned".to_string(),
                        severity: "warning".to_string(),
                        message: "Unpinned Python dependency in requirements.txt; pin with `==` for reproducible builds.".to_string(),
                    });
                }
            }
        }
    }

    Ok(issues)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn scrubs_and_restores_secrets_and_pii_deterministically() {
        let mut ctx = ScrubContext::default();
        let cfg = PrivacyConfig {
            scrub_outbound_secrets: true,
            custom_scrub_patterns: vec![r"CORP-[0-9]{4}".to_string()],
            air_gapped_mode: false,
        };
        let input = "Contact alice@example.com with sk-ant-1234567890abcdef123456 and CORP-9912";
        let scrubbed = ctx.scrub(input, &cfg);
        assert!(!scrubbed.contains("alice@example.com"));
        assert!(!scrubbed.contains("sk-ant-1234567890abcdef123456"));
        assert!(!scrubbed.contains("CORP-9912"));
        assert_eq!(ctx.redacted_count(), 3);
        assert_eq!(ctx.restore(&scrubbed), input);
    }

    #[test]
    fn enforces_air_gapped_mode_and_audits_wildcards() {
        let mut g = GlobalConfig::default();
        g.privacy.air_gapped_mode = true;
        assert!(ensure_provider_allowed_by_privacy(&g, "local_ai").is_ok());
        assert!(ensure_provider_allowed_by_privacy(&g, "claude").is_err());

        let dir = tempdir().expect("tempdir");
        fs::write(
            dir.path().join("package.json"),
            r#"{"dependencies":{"badpkg":"*","request":"2.88.0"}}"#,
        )
        .expect("write pkg");
        let issues = audit_workspace_dependencies(dir.path()).expect("audit");
        assert!(issues.iter().any(|i| i.package == "badpkg"));
        assert!(issues.iter().any(|i| i.package == "request"));
    }
}
