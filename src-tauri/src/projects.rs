use std::fs;
use std::path::{Path, PathBuf};
use chrono::Utc;
use uuid::Uuid;
use crate::error::{AxonError, AxonResult};
use crate::memory::{load_or_init_project_memory, save_project_memory};
use crate::security::app_config_dir;
use crate::storage::{atomic_write_bytes, ensure_axonweft_dir};
use crate::types::GeneralProject;

const PROJECTS_DIR: &str = "projects";
const PROJECTS_INDEX: &str = "projects.json";

fn projects_root_dir() -> AxonResult<PathBuf> {
    let dir = app_config_dir()?.join(PROJECTS_DIR);
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn projects_index_path() -> AxonResult<PathBuf> {
    Ok(app_config_dir()?.join(PROJECTS_INDEX))
}

fn slugify_name(name: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in name.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        format!("project-{}", &Uuid::new_v4().to_string()[..6])
    } else {
        trimmed.chars().take(42).collect()
    }
}

fn count_project_files(dir: &Path) -> usize {
    let mut count = 0usize;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if entry.file_name().to_string_lossy() == ".axonweft" {
                continue;
            }
            if p.is_file() {
                count += 1;
            } else if p.is_dir() {
                count += count_project_files(&p);
            }
        }
    }
    count
}

fn save_projects_index(items: &[GeneralProject]) -> AxonResult<()> {
    let bytes = serde_json::to_vec_pretty(items)?;
    atomic_write_bytes(&projects_index_path()?, &bytes)
}

pub fn list_general_projects() -> AxonResult<Vec<GeneralProject>> {
    let path = projects_index_path()?;
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(path)?;
    let mut list: Vec<GeneralProject> = serde_json::from_str(&raw).unwrap_or_default();
    list.retain(|p| Path::new(&p.path).is_dir());
    for item in &mut list {
        item.file_count = count_project_files(Path::new(&item.path));
    }
    list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(list)
}

pub fn create_general_project(
    name: &str,
    description: &str,
    instructions: &str,
    icon_color: Option<&str>,
) -> AxonResult<GeneralProject> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err(AxonError::InvalidInput("Project name cannot be empty.".to_string()));
    }
    let base_root = projects_root_dir()?;
    let base_slug = slugify_name(clean_name);
    let mut slug = base_slug.clone();
    let mut idx = 2usize;
    while base_root.join(&slug).exists() {
        slug = format!("{base_slug}-{idx}");
        idx += 1;
    }

    let project_dir = base_root.join(&slug);
    fs::create_dir_all(project_dir.join("files"))?;
    let _ = ensure_axonweft_dir(&project_dir)?;

    let mut mem = load_or_init_project_memory(&project_dir)?;
    mem.overview = if description.trim().is_empty() {
        format!("{clean_name} project workspace")
    } else {
        description.trim().to_string()
    };
    if !instructions.trim().is_empty() {
        mem.conventions = vec![instructions.trim().to_string()];
    }
    let _ = save_project_memory(&project_dir, &mem);

    let now = Utc::now().to_rfc3339();
    let project = GeneralProject {
        id: format!("proj-{}", &Uuid::new_v4().to_string()[..8]),
        name: clean_name.to_string(),
        slug,
        path: project_dir.display().to_string(),
        description: description.trim().to_string(),
        instructions: instructions.trim().to_string(),
        icon_color: icon_color
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("#4ad8ff")
            .to_string(),
        file_count: 0,
        pinned_urls: Vec::new(),
        created_at: now.clone(),
        updated_at: now,
    };

    let mut all = list_general_projects()?;
    all.insert(0, project.clone());
    save_projects_index(&all)?;
    Ok(project)
}

pub fn update_general_project(
    project_id: &str,
    name: Option<&str>,
    description: Option<&str>,
    instructions: Option<&str>,
    pinned_urls: Option<Vec<String>>,
) -> AxonResult<GeneralProject> {
    let mut all = list_general_projects()?;
    let item = all
        .iter_mut()
        .find(|p| p.id == project_id)
        .ok_or_else(|| AxonError::NotFound(format!("Project `{project_id}` not found")))?;

    if let Some(n) = name.map(str::trim).filter(|s| !s.is_empty()) {
        item.name = n.to_string();
    }
    if let Some(d) = description {
        item.description = d.trim().to_string();
    }
    if let Some(inst) = instructions {
        item.instructions = inst.trim().to_string();
        let dir = Path::new(&item.path);
        if dir.is_dir() {
            if let Ok(mut mem) = load_or_init_project_memory(dir) {
                if !item.description.is_empty() {
                    mem.overview = item.description.clone();
                }
                if !item.instructions.is_empty() {
                    mem.conventions = vec![item.instructions.clone()];
                }
                let _ = save_project_memory(dir, &mem);
            }
        }
    }
    if let Some(urls) = pinned_urls {
        item.pinned_urls = urls;
    }
    item.updated_at = Utc::now().to_rfc3339();
    item.file_count = count_project_files(Path::new(&item.path));

    let updated = item.clone();
    save_projects_index(&all)?;
    Ok(updated)
}

pub fn delete_general_project(project_id: &str) -> AxonResult<Vec<GeneralProject>> {
    let mut all = list_general_projects()?;
    if let Some(pos) = all.iter().position(|p| p.id == project_id) {
        let removed = all.remove(pos);
        let dir = PathBuf::from(&removed.path);
        if dir.is_dir() {
            let _ = fs::remove_dir_all(&dir);
        }
        save_projects_index(&all)?;
    }
    Ok(all)
}

pub fn import_file_to_project(project_id: &str, source_path: &str) -> AxonResult<GeneralProject> {
    let src = Path::new(source_path);
    if !src.is_file() {
        return Err(AxonError::NotFound(format!("Source file `{source_path}` not found")));
    }
    let mut all = list_general_projects()?;
    let item = all
        .iter_mut()
        .find(|p| p.id == project_id)
        .ok_or_else(|| AxonError::NotFound(format!("Project `{project_id}` not found")))?;

    let files_dir = PathBuf::from(&item.path).join("files");
    fs::create_dir_all(&files_dir)?;
    let fname = src
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("attachment.bin");
    let dest = files_dir.join(fname);
    fs::copy(src, &dest)?;
    item.updated_at = Utc::now().to_rfc3339();
    item.file_count = count_project_files(Path::new(&item.path));
    let updated = item.clone();
    save_projects_index(&all)?;
    Ok(updated)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugifies_names_cleanly() {
        assert_eq!(slugify_name("My Research Notes!"), "my-research-notes");
        assert_eq!(slugify_name("  AI   Plan 2026 "), "ai-plan-2026");
        assert!(slugify_name("!!!").starts_with("project-"));
    }
}
