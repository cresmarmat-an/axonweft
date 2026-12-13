use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;
use regex::Regex;
use serde::{Deserialize, Serialize};
use crate::error::{AxonError, AxonResult};
use crate::storage::atomic_write_bytes;

const KEYRING_SERVICE: &str = "dev.cresmarmatan.axonweft";
const TRUSTED_FOLDERS_FILE: &str = "trusted_folders.json";

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrustedFoldersPayload {
    folders: BTreeSet<String>,
}

/*
    Canonicalize a workspace root path using dunce so Windows paths avoid
    verbatim \\?\ prefixes while still resolving symlinks and relative segments.
*/
pub fn canonicalize_root(root: &Path) -> AxonResult<PathBuf> {
    if !root.exists() {
        return Err(AxonError::NotFound(root.display().to_string()));
    }
    let canonical = dunce::canonicalize(root)?;
    if !canonical.is_dir() {
        return Err(AxonError::InvalidInput(format!(
            "Expected directory path, got {}",
            canonical.display()
        )));
    }
    Ok(canonical)
}

/*
    Resolve a relative or absolute target path and guarantee that its canonical
    location stays strictly inside the canonical workspace root.
*/
pub fn canonicalize_inside_root(root: &Path, target: &Path) -> AxonResult<PathBuf> {
    let canonical_root = canonicalize_root(root)?;
    let joined = if target.is_absolute() {
        target.to_path_buf()
    } else {
        canonical_root.join(target)
    };

    if joined.exists() {
        let resolved = dunce::canonicalize(&joined)?;
        if !resolved.starts_with(&canonical_root) {
            return Err(AxonError::PathEscape(target.display().to_string()));
        }
        return Ok(resolved);
    }

    /*
        For files that do not exist yet (such as write targets), normalize lexical
        components and verify the deepest existing ancestor stays inside root.
    */
    let normalized = normalize_lexical_path(&joined);
    if !normalized.starts_with(&canonical_root) {
        return Err(AxonError::PathEscape(target.display().to_string()));
    }

    let mut ancestor = normalized.parent();
    while let Some(dir) = ancestor {
        if dir.exists() {
            let resolved_ancestor = dunce::canonicalize(dir)?;
            if !resolved_ancestor.starts_with(&canonical_root) {
                return Err(AxonError::PathEscape(target.display().to_string()));
            }
            return Ok(normalized);
        }
        ancestor = dir.parent();
    }

    Err(AxonError::PathEscape(target.display().to_string()))
}

fn normalize_lexical_path(path: &Path) -> PathBuf {
    let mut stack = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                stack.pop();
            }
            other => stack.push(other.as_os_str()),
        }
    }
    stack
}

pub fn app_config_dir() -> AxonResult<PathBuf> {
    let base = dirs::config_dir()
        .ok_or_else(|| AxonError::NotFound("System config directory unavailable".to_string()))?;
    let dir = base.join("axonweft");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

pub fn app_logs_dir() -> AxonResult<PathBuf> {
    let base = dirs::data_local_dir()
        .ok_or_else(|| AxonError::NotFound("Local app data directory unavailable".to_string()))?;
    let dir = base.join("axonweft").join("logs");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

#[derive(Clone)]
pub struct TrustStore {
    store_path: PathBuf,
}

impl TrustStore {
    pub fn open_default() -> AxonResult<Self> {
        let dir = app_config_dir()?;
        Ok(Self {
            store_path: dir.join(TRUSTED_FOLDERS_FILE),
        })
    }

    pub fn with_path(store_path: PathBuf) -> Self {
        Self { store_path }
    }

    fn load_set(&self) -> AxonResult<BTreeSet<String>> {
        if !self.store_path.exists() {
            return Ok(BTreeSet::new());
        }
        let raw = std::fs::read_to_string(&self.store_path)?;
        let parsed: TrustedFoldersPayload = serde_json::from_str(&raw)?;
        Ok(parsed.folders)
    }

    fn save_set(&self, folders: &BTreeSet<String>) -> AxonResult<()> {
        let payload = TrustedFoldersPayload {
            folders: folders.clone(),
        };
        let bytes = serde_json::to_vec_pretty(&payload)?;
        atomic_write_bytes(&self.store_path, &bytes)
    }

    pub fn is_trusted(&self, folder: &Path) -> AxonResult<bool> {
        let key = canonical_folder_key(folder)?;
        let set = self.load_set()?;
        Ok(set.contains(&key))
    }

    pub fn trust_folder(&self, folder: &Path) -> AxonResult<Vec<String>> {
        let key = canonical_folder_key(folder)?;
        let mut set = self.load_set()?;
        set.insert(key);
        self.save_set(&set)?;
        Ok(set.into_iter().collect())
    }

    pub fn revoke_folder(&self, folder: &Path) -> AxonResult<Vec<String>> {
        let mut set = self.load_set()?;
        if let Ok(key) = canonical_folder_key(folder) {
            set.remove(&key);
        }
        set.remove(&normalize_key_string(&folder.to_string_lossy()));
        self.save_set(&set)?;
        Ok(set.into_iter().collect())
    }

    pub fn list_trusted(&self) -> AxonResult<Vec<String>> {
        let set = self.load_set()?;
        Ok(set.into_iter().collect())
    }
}

fn canonical_folder_key(folder: &Path) -> AxonResult<String> {
    let canonical = canonicalize_root(folder)?;
    Ok(normalize_key_string(&canonical.to_string_lossy()))
}

fn normalize_key_string(raw: &str) -> String {
    #[cfg(windows)]
    {
        raw.trim_end_matches('\\').to_lowercase()
    }
    #[cfg(not(windows))]
    {
        raw.trim_end_matches('/').to_string()
    }
}

pub struct SecretVault;

impl SecretVault {
    fn entry(account: &str) -> AxonResult<keyring::Entry> {
        keyring::Entry::new(KEYRING_SERVICE, account)
            .map_err(|err| AxonError::Keyring(err.to_string()))
    }

    pub fn set_api_key(vendor: &str, secret: &str) -> AxonResult<()> {
        let trimmed = secret.trim();
        if trimmed.is_empty() {
            return Err(AxonError::InvalidInput("API key cannot be empty".to_string()));
        }
        let entry = Self::entry(&format!("direct_api_{vendor}"))?;
        entry
            .set_password(trimmed)
            .map_err(|err| AxonError::Keyring(err.to_string()))
    }

    pub fn get_api_key(vendor: &str) -> AxonResult<Option<String>> {
        let entry = Self::entry(&format!("direct_api_{vendor}"))?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(AxonError::Keyring(err.to_string())),
        }
    }

    pub fn has_api_key(vendor: &str) -> bool {
        Self::get_api_key(vendor).ok().flatten().is_some()
    }

    pub fn delete_api_key(vendor: &str) -> AxonResult<()> {
        let entry = Self::entry(&format!("direct_api_{vendor}"))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(AxonError::Keyring(err.to_string())),
        }
    }
}

fn redaction_patterns() -> &'static [Regex] {
    static PATTERNS: OnceLock<Vec<Regex>> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        vec![
            Regex::new(r"(?i)(bearer\s+)[A-Za-z0-9._\-+/=]{12,}").expect("valid bearer regex"),
            Regex::new(r"\bsk-[A-Za-z0-9_\-]{16,}\b").expect("valid sk key regex"),
            Regex::new(r"\bAIza[0-9A-Za-z\-_]{20,}\b").expect("valid google api key regex"),
            Regex::new(r"\bgh[pousr]_[A-Za-z0-9]{20,}\b").expect("valid github token regex"),
            Regex::new(r"(?i)((?:api[_-]?key|token|secret|password)\s*[:=]\s*)([^\s,;'\x22]+)")
                .expect("valid kv secret regex"),
        ]
    })
}

/*
    Strip API keys, bearer tokens, and inline secret assignments before writing
    diagnostic logs or exporting support bundles.
*/
pub fn redact_sensitive_text(input: &str) -> String {
    let mut output = input.to_string();
    for (idx, pattern) in redaction_patterns().iter().enumerate() {
        output = match idx {
            0 | 4 => pattern.replace_all(&output, "${1}[REDACTED]").into_owned(),
            _ => pattern.replace_all(&output, "[REDACTED]").into_owned(),
        };
    }
    output
}

/*
    Evaluate a shell command against project deny_rules (supporting both plain
    substrings like `rm -rf /` and `Bash(pattern)` globs). Returns the matching
    rule string when execution must be blocked.
*/
pub fn check_command_denied(command: &str, deny_rules: &[String]) -> Option<String> {
    let normalized = command.trim().to_ascii_lowercase();
    if normalized.is_empty() {
        return None;
    }
    for rule in deny_rules {
        let trimmed = rule.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("read(") || lower.starts_with("write(") || lower.starts_with("edit(") {
            continue;
        }
        let pattern = if let Some(inner) = lower
            .strip_prefix("bash(")
            .or_else(|| lower.strip_prefix("shell("))
            .and_then(|s| s.strip_suffix(')'))
        {
            inner.trim()
        } else {
            lower.as_str()
        };
        if !pattern.is_empty() && wildcard_contains(&normalized, pattern) {
            return Some(trimmed.to_string());
        }
    }
    None
}

/*
    Evaluate a relative workspace path against Read(...)/Write(...)/Edit(...)
    deny rules (such as `Read(.env*)`). Always blocks writes into `.git/`.
*/
pub fn check_path_denied(rel_path: &str, mode: &str, deny_rules: &[String]) -> Option<String> {
    let norm = rel_path.trim().replace('\\', "/").to_ascii_lowercase();
    let trimmed_norm = norm.trim_start_matches("./");
    if mode != "read" && (trimmed_norm == ".git" || trimmed_norm.starts_with(".git/")) {
        return Some("Write(.git/*)".to_string());
    }
    let file_name = trimmed_norm.rsplit('/').next().unwrap_or(trimmed_norm);

    for rule in deny_rules {
        let trimmed = rule.trim();
        let lower = trimmed.to_ascii_lowercase();
        let inner_opt = if mode == "read" {
            lower.strip_prefix("read(").and_then(|s| s.strip_suffix(')'))
        } else {
            lower
                .strip_prefix("write(")
                .or_else(|| lower.strip_prefix("edit("))
                .or_else(|| lower.strip_prefix("read("))
                .and_then(|s| s.strip_suffix(')'))
        };
        let Some(pat) = inner_opt.map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        if wildcard_matches(trimmed_norm, pat) || wildcard_matches(file_name, pat) {
            return Some(trimmed.to_string());
        }
    }
    None
}

fn wildcard_contains(haystack: &str, pattern: &str) -> bool {
    if !pattern.contains('*') {
        return haystack.contains(pattern);
    }
    let parts: Vec<&str> = pattern.split('*').filter(|p| !p.is_empty()).collect();
    if parts.is_empty() {
        return true;
    }
    let mut offset = 0;
    for part in parts {
        let Some(found) = haystack[offset..].find(part) else {
            return false;
        };
        offset += found + part.len();
    }
    true
}

fn wildcard_matches(text: &str, pattern: &str) -> bool {
    let mut regex_str = String::from("^");
    for ch in pattern.chars() {
        match ch {
            '*' => regex_str.push_str(".*"),
            '?' => regex_str.push('.'),
            c => regex_str.push_str(&regex::escape(&c.to_string())),
        }
    }
    regex_str.push('$');
    Regex::new(&regex_str)
        .map(|re| re.is_match(text))
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn blocks_parent_directory_escape() {
        let root = tempdir().expect("create tempdir");
        let err = canonicalize_inside_root(root.path(), Path::new("../outside.txt"));
        assert!(matches!(err, Err(AxonError::PathEscape(_))));
    }

    #[test]
    fn allows_nested_nonexistent_target_inside_root() {
        let root = tempdir().expect("create tempdir");
        let resolved = canonicalize_inside_root(root.path(), Path::new("src/new_file.ts"))
            .expect("nested path inside root should resolve");
        assert!(resolved.ends_with(Path::new("src").join("new_file.ts")));
    }

    #[test]
    fn trust_store_roundtrip_trust_and_revoke() {
        let base = tempdir().expect("create base");
        let project = tempdir().expect("create project");
        let store = TrustStore::with_path(base.path().join("trusted.json"));

        assert!(!store.is_trusted(project.path()).expect("initial check"));
        store.trust_folder(project.path()).expect("trust folder");
        assert!(store.is_trusted(project.path()).expect("trusted check"));
        store.revoke_folder(project.path()).expect("revoke folder");
        assert!(!store.is_trusted(project.path()).expect("revoked check"));
    }

    #[test]
    fn redacts_tokens_and_keys() {
        let raw = "Authorization: Bearer abcdef1234567890 key=sk-ant-1234567890abcdef123456 AIzaSyD1234567890123456789012";
        let redacted = redact_sensitive_text(raw);
        assert!(!redacted.contains("abcdef1234567890"));
        assert!(!redacted.contains("sk-ant-1234567890abcdef123456"));
        assert!(!redacted.contains("AIzaSyD1234567890123456789012"));
        assert!(redacted.contains("[REDACTED]"));
    }

    #[test]
    fn enforces_command_and_path_deny_rules() {
        let rules = vec![
            "rm -rf /".to_string(),
            "git push --force".to_string(),
            "Read(.env*)".to_string(),
            "Bash(drop table*)".to_string(),
        ];
        assert!(check_command_denied("rm -rf /tmp", &rules).is_some());
        assert!(check_command_denied("git push --force origin main", &rules).is_some());
        assert!(check_command_denied("DROP TABLE users;", &rules).is_some());
        assert!(check_command_denied("npm test", &rules).is_none());

        assert!(check_path_denied(".env.local", "read", &rules).is_some());
        assert!(check_path_denied("config/.env", "read", &rules).is_some());
        assert!(check_path_denied(".git/config", "write", &rules).is_some());
        assert!(check_path_denied("src/App.tsx", "read", &rules).is_none());
    }
}
