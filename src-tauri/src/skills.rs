use std::fs;
use std::path::{Path, PathBuf};
use crate::error::{AxonError, AxonResult};
use crate::process::run_probe_command;
use crate::security::{app_config_dir, canonicalize_root};
use crate::types::SkillInfo;

pub fn global_skills_dir() -> AxonResult<PathBuf> {
    let dir = app_config_dir()?.join("skills");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

pub fn project_skills_dir(root: &Path) -> AxonResult<PathBuf> {
    let canonical = canonicalize_root(root)?;
    let dir = canonical.join(".axonweft").join("skills");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

/*
    Discover installed skills across workspace (.axonweft, .claude, .codex,
    .gemini, .agents), Axonweft global skills, and installed local CLI skill
    directories (~/.claude/skills, ~/.codex/skills, ~/.gemini/skills,
    ~/.gemini/antigravity/skills, ~/.agents/skills).
*/
pub fn list_skills(
    root: Option<&Path>,
    disabled_ids: &[String],
    pinned_ids: &[String],
) -> AxonResult<Vec<SkillInfo>> {
    let mut results = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    if let Some(ws) = root {
        if let Ok(canonical) = canonicalize_root(ws) {
            let project_roots = [
                (canonical.join(".axonweft").join("skills"), "project", true),
                (canonical.join(".claude").join("skills"), "ws-claude", false),
                (canonical.join(".codex").join("skills"), "ws-codex", false),
                (canonical.join(".gemini").join("skills"), "ws-gemini", false),
                (canonical.join(".agents").join("skills"), "ws-agents", false),
            ];
            for (dir, scope, managed) in project_roots {
                scan_skills_dir(
                    &dir,
                    scope,
                    managed,
                    disabled_ids,
                    pinned_ids,
                    &mut seen_ids,
                    &mut results,
                );
            }
        }
    }

    if let Ok(global_dir) = global_skills_dir() {
        scan_skills_dir(
            &global_dir,
            "global",
            true,
            disabled_ids,
            pinned_ids,
            &mut seen_ids,
            &mut results,
        );
    }

    if let Some(home) = dirs::home_dir() {
        let cli_roots = [
            (home.join(".claude").join("skills"), "claude"),
            (home.join(".codex").join("skills"), "codex"),
            (home.join(".gemini").join("skills"), "gemini"),
            (home.join(".gemini").join("antigravity").join("skills"), "antigravity"),
            (home.join(".gemini").join("antigravity").join("global_skills"), "antigravity"),
            (home.join(".agents").join("skills"), "agents"),
        ];
        for (dir, scope) in cli_roots {
            scan_skills_dir(
                &dir,
                scope,
                false,
                disabled_ids,
                pinned_ids,
                &mut seen_ids,
                &mut results,
            );
        }
    }

    results.sort_by(|a, b| {
        b.enabled
            .cmp(&a.enabled)
            .then_with(|| b.removable.cmp(&a.removable))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(results)
}

#[allow(clippy::too_many_arguments)]
fn scan_skills_dir(
    dir: &Path,
    scope: &str,
    managed: bool,
    disabled_ids: &[String],
    pinned_ids: &[String],
    seen: &mut std::collections::HashSet<String>,
    out: &mut Vec<SkillInfo>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let skill_file = if path.is_dir() {
            let upper = path.join("SKILL.md");
            let lower = path.join("skill.md");
            if upper.is_file() {
                Some(upper)
            } else if lower.is_file() {
                Some(lower)
            } else {
                None
            }
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("md"))
            == Some(true)
        {
            Some(path.clone())
        } else {
            None
        };

        let Some(md_path) = skill_file else {
            continue;
        };
        let Ok(raw) = fs::read_to_string(&md_path) else {
            continue;
        };

        let folder_slug = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("skill")
            .to_string();
        let (name, description, body) = parse_skill_markdown(&raw, &folder_slug);
        let id = format!("{scope}:{folder_slug}");
        if !seen.insert(id.clone()) {
            continue;
        }
        let enabled = if managed {
            !disabled_ids.iter().any(|d| d == &id)
        } else {
            pinned_ids.iter().any(|p| p == &id)
        };

        out.push(SkillInfo {
            id,
            name,
            description,
            scope: scope.to_string(),
            path: md_path.display().to_string(),
            enabled,
            removable: managed,
            body: body.chars().take(6000).collect(),
        });
    }
}

pub fn parse_skill_markdown(raw: &str, fallback_name: &str) -> (String, String, String) {
    let normalized = raw.replace("\r\n", "\n");
    if let Some(after_open) = normalized.strip_prefix("---\n") {
        if let Some(end_idx) = after_open.find("\n---") {
            let frontmatter = &after_open[..end_idx];
            let body = after_open[end_idx + 4..].trim().to_string();
            let mut name = fallback_name.to_string();
            let mut desc = String::new();
            for line in frontmatter.lines() {
                let trimmed = line.trim();
                if let Some(v) = trimmed.strip_prefix("name:") {
                    let clean = v.trim().trim_matches('"').trim_matches('\'');
                    if !clean.is_empty() {
                        name = clean.to_string();
                    }
                } else if let Some(v) = trimmed.strip_prefix("description:") {
                    let clean = v.trim().trim_matches('"').trim_matches('\'');
                    if !clean.is_empty() {
                        desc = clean.to_string();
                    }
                }
            }
            return (name, desc, body);
        }
    }

    let first_line = normalized
        .lines()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("")
        .trim_start_matches('#')
        .trim()
        .to_string();
    (fallback_name.to_string(), first_line, normalized.trim().to_string())
}

fn sanitize_slug(raw: &str) -> String {
    let slug: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let trimmed = slug.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "custom-skill".to_string()
    } else {
        trimmed
    }
}

pub fn create_skill(
    root: Option<&Path>,
    scope: &str,
    name: &str,
    description: &str,
    body: &str,
) -> AxonResult<SkillInfo> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err(AxonError::InvalidInput("Skill name cannot be empty.".to_string()));
    }
    let slug = sanitize_slug(clean_name);
    let base_dir = target_skills_base(root, scope)?;
    let skill_dir = base_dir.join(&slug);
    fs::create_dir_all(&skill_dir)?;

    let md = format!(
        "---\nname: \"{}\"\ndescription: \"{}\"\n---\n\n{}\n",
        clean_name.replace('"', "'"),
        description.trim().replace('"', "'"),
        body.trim()
    );
    let md_path = skill_dir.join("SKILL.md");
    fs::write(&md_path, &md)?;

    let resolved_scope = if scope == "global" { "global" } else { "project" };
    Ok(SkillInfo {
        id: format!("{resolved_scope}:{slug}"),
        name: clean_name.to_string(),
        description: description.trim().to_string(),
        scope: resolved_scope.to_string(),
        path: md_path.display().to_string(),
        enabled: true,
        removable: true,
        body: body.trim().to_string(),
    })
}

pub fn install_skill_from_path(
    root: Option<&Path>,
    scope: &str,
    source_path: &Path,
) -> AxonResult<SkillInfo> {
    if !source_path.exists() {
        return Err(AxonError::NotFound(source_path.display().to_string()));
    }
    let base_dir = target_skills_base(root, scope)?;
    let resolved_scope = if scope == "global" { "global" } else { "project" };

    if source_path.is_file() {
        let raw = fs::read_to_string(source_path)?;
        let stem = source_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("imported-skill");
        let slug = sanitize_slug(stem);
        let dest_dir = base_dir.join(&slug);
        fs::create_dir_all(&dest_dir)?;
        let dest_md = dest_dir.join("SKILL.md");
        fs::write(&dest_md, &raw)?;
        let (name, description, body) = parse_skill_markdown(&raw, &slug);
        return Ok(SkillInfo {
            id: format!("{resolved_scope}:{slug}"),
            name,
            description,
            scope: resolved_scope.to_string(),
            path: dest_md.display().to_string(),
            enabled: true,
            removable: true,
            body,
        });
    }

    let folder_name = source_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("imported-skill");
    let slug = sanitize_slug(folder_name);
    let dest_dir = base_dir.join(&slug);
    if dest_dir.exists() {
        fs::remove_dir_all(&dest_dir)?;
    }
    copy_dir_recursive(source_path, &dest_dir)?;

    let md_path = if dest_dir.join("SKILL.md").is_file() {
        dest_dir.join("SKILL.md")
    } else if dest_dir.join("skill.md").is_file() {
        dest_dir.join("skill.md")
    } else {
        return Err(AxonError::InvalidInput(
            "Selected folder does not contain a SKILL.md file.".to_string(),
        ));
    };
    let raw = fs::read_to_string(&md_path)?;
    let (name, description, body) = parse_skill_markdown(&raw, &slug);
    Ok(SkillInfo {
        id: format!("{resolved_scope}:{slug}"),
        name,
        description,
        scope: resolved_scope.to_string(),
        path: md_path.display().to_string(),
        enabled: true,
        removable: true,
        body,
    })
}

pub fn install_skill_from_git(
    root: Option<&Path>,
    scope: &str,
    repo_url: &str,
) -> AxonResult<Vec<SkillInfo>> {
    let trimmed = repo_url.trim();
    if !trimmed.starts_with("https://")
        && !trimmed.starts_with("http://")
        && !trimmed.starts_with("git@")
    {
        return Err(AxonError::InvalidInput(
            "Provide a valid Git repository URL (https:// or git@).".to_string(),
        ));
    }

    let tmp_dir = std::env::temp_dir().join(format!("axonweft-skill-{}", uuid::Uuid::new_v4()));
    let probe = run_probe_command(
        "git",
        &["clone", "--depth", "1", trimmed, &tmp_dir.display().to_string()],
        None,
        45,
    )?;
    if !probe.success {
        let _ = fs::remove_dir_all(&tmp_dir);
        return Err(AxonError::ProcessFailed(format!(
            "git clone failed: {}",
            probe.stderr.trim()
        )));
    }

    let mut installed = Vec::new();
    let repo_slug = trimmed
        .trim_end_matches('/')
        .trim_end_matches(".git")
        .rsplit('/')
        .next()
        .unwrap_or("git-skill");

    if tmp_dir.join("SKILL.md").is_file() || tmp_dir.join("skill.md").is_file() {
        let renamed = tmp_dir
            .parent()
            .unwrap_or(&tmp_dir)
            .join(sanitize_slug(repo_slug));
        let _ = fs::remove_dir_all(&renamed);
        let source = if fs::rename(&tmp_dir, &renamed).is_ok() {
            renamed
        } else {
            tmp_dir.clone()
        };
        if let Ok(skill) = install_skill_from_path(root, scope, &source) {
            installed.push(skill);
        }
        let _ = fs::remove_dir_all(&source);
    } else {
        let search_dirs = [tmp_dir.join("skills"), tmp_dir.clone()];
        for candidate_root in search_dirs {
            if let Ok(entries) = fs::read_dir(&candidate_root) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_dir() && (p.join("SKILL.md").is_file() || p.join("skill.md").is_file())
                    {
                        if let Ok(skill) = install_skill_from_path(root, scope, &p) {
                            installed.push(skill);
                        }
                    }
                }
            }
            if !installed.is_empty() {
                break;
            }
        }
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    if installed.is_empty() {
        return Err(AxonError::NotFound(
            "No SKILL.md found at the repository root or under skills/*/SKILL.md.".to_string(),
        ));
    }
    Ok(installed)
}

pub fn delete_skill(root: Option<&Path>, skill_id: &str) -> AxonResult<()> {
    let Some((scope, slug)) = skill_id.split_once(':') else {
        return Err(AxonError::InvalidInput("Invalid skill ID".to_string()));
    };
    if scope != "project" && scope != "global" {
        return Err(AxonError::InvalidInput(
            "External CLI skills are read-only inside Axonweft; unpin instead of deleting."
                .to_string(),
        ));
    }
    let clean_slug = sanitize_slug(slug);
    let base_dir = target_skills_base(root, scope)?;
    let dir_target = base_dir.join(&clean_slug);
    if dir_target.is_dir() {
        fs::remove_dir_all(&dir_target)?;
        return Ok(());
    }
    let file_target = base_dir.join(format!("{clean_slug}.md"));
    if file_target.is_file() {
        fs::remove_file(&file_target)?;
        return Ok(());
    }
    Err(AxonError::NotFound(format!("Skill '{skill_id}' not found")))
}

/*
    Build the active skills prompt block using ONLY enabled project/global skills
    and explicitly pinned or session-tagged CLI skills (bounded to 8k chars).
    Unpinned host CLI skill catalogs are never dumped into prompts.
*/
pub fn build_active_skills_prompt(
    root: &Path,
    disabled_ids: &[String],
    pinned_ids: &[String],
) -> String {
    let Ok(skills) = list_skills(Some(root), disabled_ids, pinned_ids) else {
        return String::new();
    };
    format_active_skills_block(&skills)
}

fn format_active_skills_block(skills: &[SkillInfo]) -> String {
    let active: Vec<&SkillInfo> = skills.iter().filter(|s| s.enabled).collect();
    if active.is_empty() {
        return String::new();
    }

    let mut out = String::from("\nActive Pinned Skills:\n");
    let mut budget = 8000usize;
    for skill in active {
        let snippet: String = skill.body.chars().take(budget.min(2000)).collect();
        budget = budget.saturating_sub(snippet.len());
        out.push_str(&format!(
            "\n### Skill: {} ({})\n{}\n{}\n",
            skill.name, skill.scope, skill.description, snippet
        ));
        if budget < 200 {
            break;
        }
    }

    out
}

fn target_skills_base(root: Option<&Path>, scope: &str) -> AxonResult<PathBuf> {
    if scope == "global" {
        global_skills_dir()
    } else {
        let ws = root.ok_or_else(|| {
            AxonError::InvalidInput("Open a workspace folder to install project skills.".to_string())
        })?;
        project_skills_dir(ws)
    }
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> AxonResult<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let name = entry.file_name();
        if name == ".git" {
            continue;
        }
        let from = entry.path();
        let to = dst.join(name);
        if from.is_dir() {
            copy_dir_recursive(&from, &to)?;
        } else {
            fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn parses_frontmatter_and_creates_project_skill() {
        let dir = tempdir().expect("tempdir");
        let created = create_skill(
            Some(dir.path()),
            "project",
            "Clean UI",
            "Enforce spacing and dark palette",
            "Always keep surfaces crisp and accessible.",
        )
        .expect("create skill");
        assert_eq!(created.id, "project:clean-ui");
        assert!(created.removable);

        let listed = list_skills(Some(dir.path()), &[], &[]).expect("list skills");
        assert!(listed.iter().any(|s| s.id == "project:clean-ui" && s.enabled));

        let prompt = build_active_skills_prompt(dir.path(), &[], &[]);
        assert!(prompt.contains("Clean UI"));
        assert!(prompt.contains("surfaces crisp"));

        delete_skill(Some(dir.path()), "project:clean-ui").expect("delete skill");
        let after = list_skills(Some(dir.path()), &[], &[]).expect("list after delete");
        assert!(!after.iter().any(|s| s.id == "project:clean-ui"));
    }

    #[test]
    fn omits_unpinned_external_cli_skills_from_prompt_block() {
        let skills = vec![
            SkillInfo {
                id: "antigravity:secret-internal".to_string(),
                name: "Secret Internal CLI Skill".to_string(),
                description: "Should never leak when unpinned".to_string(),
                scope: "antigravity".to_string(),
                path: "C:\\host\\skills\\secret\\SKILL.md".to_string(),
                enabled: false,
                removable: false,
                body: "Hidden instructions".to_string(),
            },
            SkillInfo {
                id: "claude:pinned-guide".to_string(),
                name: "Pinned Guide".to_string(),
                description: "Explicitly tagged by user".to_string(),
                scope: "claude".to_string(),
                path: "C:\\host\\skills\\pinned\\SKILL.md".to_string(),
                enabled: true,
                removable: false,
                body: "Follow project style.".to_string(),
            },
        ];
        let prompt = format_active_skills_block(&skills);
        assert!(prompt.contains("Pinned Guide"));
        assert!(prompt.contains("Follow project style."));
        assert!(!prompt.contains("Secret Internal CLI Skill"));
        assert!(!prompt.contains("Available Host CLI Skills"));
    }
}
