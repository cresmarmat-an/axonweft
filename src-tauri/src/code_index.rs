use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use chrono::Utc;
use ignore::WalkBuilder;
use regex::Regex;
use serde::{Deserialize, Serialize};
use crate::error::AxonResult;
use crate::security::canonicalize_root;
use crate::storage::{atomic_write_bytes, axonweft_dir, ensure_axonweft_dir};
use crate::types::{CodeIndexStatus, SemanticCodeChunk};

const INDEX_FILE: &str = "code-index.json";
const MAX_INDEXED_FILES: usize = 25_000;
const MAX_FILE_BYTES: u64 = 524_288;
const CHUNK_LINES: usize = 55;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredChunk {
    file: String,
    symbol: String,
    kind: String,
    start_line: usize,
    end_line: usize,
    snippet: String,
    term_freqs: HashMap<String, u32>,
    token_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredFileEntry {
    modified_secs: u64,
    chunks: Vec<StoredChunk>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct StoredCodeIndex {
    updated_at: String,
    files: HashMap<String, StoredFileEntry>,
}

fn is_indexable_ext(ext: &str) -> bool {
    matches!(
        ext,
        "rs" | "ts"
            | "tsx"
            | "js"
            | "jsx"
            | "mjs"
            | "py"
            | "go"
            | "java"
            | "kt"
            | "cs"
            | "cpp"
            | "cc"
            | "c"
            | "h"
            | "hpp"
            | "rb"
            | "php"
            | "swift"
            | "sql"
            | "md"
            | "toml"
            | "json"
            | "yaml"
            | "yml"
            | "css"
            | "html"
    )
}

fn tokenize(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            cur.push(ch);
        } else if !cur.is_empty() {
            push_split_tokens(&cur, &mut out);
            cur.clear();
        }
    }
    if !cur.is_empty() {
        push_split_tokens(&cur, &mut out);
    }
    out
}

fn push_split_tokens(raw: &str, out: &mut Vec<String>) {
    let lower = raw.to_ascii_lowercase();
    if lower.len() >= 2 && lower.len() <= 48 {
        out.push(lower.clone());
    }
    /* Split camelCase and snake_case identifiers so semantic queries match sub-words. */
    for part in raw.split('_') {
        if part.is_empty() {
            continue;
        }
        let mut word = String::new();
        let mut prev_lower = false;
        for ch in part.chars() {
            if ch.is_ascii_uppercase() && prev_lower && !word.is_empty() {
                let w = word.to_ascii_lowercase();
                if w.len() >= 2 && w != lower {
                    out.push(w);
                }
                word.clear();
            }
            word.push(ch);
            prev_lower = ch.is_ascii_lowercase();
        }
        if !word.is_empty() {
            let w = word.to_ascii_lowercase();
            if w.len() >= 2 && w != lower {
                out.push(w);
            }
        }
    }
}

fn extract_chunks_from_file(rel_path: &str, content: &str) -> Vec<StoredChunk> {
    let lines: Vec<&str> = content.lines().collect();
    if lines.is_empty() {
        return Vec::new();
    }

    let sym_re = Regex::new(
        r"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:export\s+)?(?:default\s+)?(?:async\s+)?(fn|struct|enum|trait|impl|function|class|interface|type|const|def|func)\s+([A-Za-z_][A-Za-z0-9_]*)",
    )
    .ok();

    let mut boundaries: Vec<(usize, String, String)> = Vec::new();
    for (idx, line) in lines.iter().enumerate() {
        if let Some(re) = sym_re.as_ref() {
            if let Some(caps) = re.captures(line) {
                let kind = caps.get(1).map(|m| m.as_str()).unwrap_or("symbol").to_string();
                let name = caps.get(2).map(|m| m.as_str()).unwrap_or("block").to_string();
                boundaries.push((idx, name, kind));
            }
        }
    }

    let mut chunks = Vec::new();
    if boundaries.is_empty() {
        let mut start = 0usize;
        while start < lines.len() {
            let end = (start + CHUNK_LINES).min(lines.len());
            chunks.push(build_chunk(rel_path, "section", "file", start, end, &lines));
            start = end;
        }
        return chunks;
    }

    for i in 0..boundaries.len() {
        let (start, ref symbol, ref kind) = boundaries[i];
        let next_start = if i + 1 < boundaries.len() {
            boundaries[i + 1].0
        } else {
            lines.len()
        };
        let end = next_start.min(start + CHUNK_LINES);
        if end > start {
            chunks.push(build_chunk(rel_path, symbol, kind, start, end, &lines));
        }
    }
    chunks
}

fn build_chunk(
    rel_path: &str,
    symbol: &str,
    kind: &str,
    start_idx: usize,
    end_idx: usize,
    lines: &[&str],
) -> StoredChunk {
    let raw_snippet: String = lines[start_idx..end_idx].join("\n");
    let snippet: String = raw_snippet.chars().take(1200).collect();

    let mut term_freqs: HashMap<String, u32> = HashMap::new();
    let mut token_count = 0usize;

    /* Boost file path and symbol name tokens for high-precision retrieval. */
    for tok in tokenize(rel_path) {
        *term_freqs.entry(tok).or_insert(0) += 3;
        token_count += 3;
    }
    for tok in tokenize(symbol) {
        *term_freqs.entry(tok).or_insert(0) += 4;
        token_count += 4;
    }
    for tok in tokenize(&raw_snippet) {
        *term_freqs.entry(tok).or_insert(0) += 1;
        token_count += 1;
    }

    StoredChunk {
        file: rel_path.to_string(),
        symbol: symbol.to_string(),
        kind: kind.to_string(),
        start_line: start_idx + 1,
        end_line: end_idx,
        snippet,
        term_freqs,
        token_count: token_count.max(1),
    }
}

fn load_stored_index(root: &Path) -> StoredCodeIndex {
    let path = axonweft_dir(root).join(INDEX_FILE);
    if !path.is_file() {
        return StoredCodeIndex::default();
    }
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<StoredCodeIndex>(&raw).ok())
        .unwrap_or_default()
}

pub fn build_or_refresh_code_index(root: &Path) -> AxonResult<CodeIndexStatus> {
    let canonical = canonicalize_root(root)?;
    let _ = ensure_axonweft_dir(&canonical)?;
    let mut index = load_stored_index(&canonical);
    let mut seen_files: HashSet<String> = HashSet::new();

    let walker = WalkBuilder::new(&canonical)
        .hidden(false)
        .git_ignore(true)
        .git_exclude(true)
        .max_depth(Some(24))
        .build();

    let mut visited = 0usize;
    for entry in walker.flatten() {
        if visited >= MAX_INDEXED_FILES {
            break;
        }
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Ok(rel) = path.strip_prefix(&canonical) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if rel_str.starts_with(".axonweft/")
            || rel_str.starts_with(".git/")
            || rel_str.starts_with("node_modules/")
            || rel_str.contains("/node_modules/")
            || rel_str.starts_with("target/")
            || rel_str.contains("/target/")
            || rel_str.starts_with("dist/")
        {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !is_indexable_ext(&ext) {
            continue;
        }
        let Ok(meta) = fs::metadata(path) else {
            continue;
        };
        if meta.len() > MAX_FILE_BYTES {
            continue;
        }

        visited += 1;
        seen_files.insert(rel_str.clone());
        let modified_secs = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let needs_update = index
            .files
            .get(&rel_str)
            .map(|e| e.modified_secs != modified_secs)
            .unwrap_or(true);

        if needs_update {
            if let Ok(content) = fs::read_to_string(path) {
                let chunks = extract_chunks_from_file(&rel_str, &content);
                index.files.insert(
                    rel_str,
                    StoredFileEntry {
                        modified_secs,
                        chunks,
                    },
                );
            }
        }
    }

    index.files.retain(|k, _| seen_files.contains(k));
    index.updated_at = Utc::now().to_rfc3339();

    let total_chunks: usize = index.files.values().map(|f| f.chunks.len()).sum();
    let indexed_files = index.files.len();
    let bytes = serde_json::to_vec(&index)?;
    let _ = atomic_write_bytes(&axonweft_dir(&canonical).join(INDEX_FILE), &bytes);

    Ok(CodeIndexStatus {
        indexed_files,
        total_chunks,
        updated_at: index.updated_at,
    })
}

pub fn search_semantic_codebase(
    root: &Path,
    query: &str,
    limit: usize,
) -> AxonResult<Vec<SemanticCodeChunk>> {
    let canonical = canonicalize_root(root)?;
    let mut index = load_stored_index(&canonical);
    if index.files.is_empty() {
        let _ = build_or_refresh_code_index(&canonical);
        index = load_stored_index(&canonical);
    }

    let query_tokens: Vec<String> = tokenize(query);
    if query_tokens.is_empty() {
        return Ok(Vec::new());
    }

    let all_chunks: Vec<&StoredChunk> = index
        .files
        .values()
        .flat_map(|f| f.chunks.iter())
        .collect();
    let total_docs = all_chunks.len().max(1) as f64;
    let avg_len = (all_chunks.iter().map(|c| c.token_count).sum::<usize>() as f64 / total_docs)
        .max(1.0);

    let unique_query: HashSet<&String> = query_tokens.iter().collect();
    let mut doc_freq: HashMap<&String, usize> = HashMap::new();
    for term in &unique_query {
        let df = all_chunks
            .iter()
            .filter(|c| c.term_freqs.contains_key(*term))
            .count();
        doc_freq.insert(*term, df);
    }

    /* Classic BM25 scoring over code chunks with exact-symbol bonus. */
    let k1 = 1.5_f64;
    let b = 0.75_f64;
    let query_lower = query.trim().to_ascii_lowercase();
    let mut scored: Vec<(f64, &StoredChunk)> = Vec::new();

    for chunk in &all_chunks {
        let mut score = 0.0_f64;
        for term in &unique_query {
            let tf = *chunk.term_freqs.get(*term).unwrap_or(&0) as f64;
            if tf <= 0.0 {
                continue;
            }
            let df = *doc_freq.get(term).unwrap_or(&0) as f64;
            let idf = ((total_docs - df + 0.5) / (df + 0.5) + 1.0).ln();
            let norm = tf * (k1 + 1.0)
                / (tf + k1 * (1.0 - b + b * (chunk.token_count as f64 / avg_len)));
            score += idf * norm;
        }
        if !query_lower.is_empty() && chunk.symbol.to_ascii_lowercase().contains(&query_lower) {
            score += 4.0;
        }
        if score > 0.1 {
            scored.push((score, chunk));
        }
    }

    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let cap = limit.clamp(1, 30);
    Ok(scored
        .into_iter()
        .take(cap)
        .map(|(score, c)| SemanticCodeChunk {
            file: c.file.clone(),
            symbol: c.symbol.clone(),
            kind: c.kind.clone(),
            start_line: c.start_line,
            end_line: c.end_line,
            score: (score * 100.0).round() / 100.0,
            snippet: c.snippet.clone(),
        })
        .collect())
}

pub fn build_semantic_context_block(root: &Path, query: &str, max_chars: usize) -> Option<String> {
    let hits = search_semantic_codebase(root, query, 5).ok()?;
    if hits.is_empty() {
        return None;
    }
    let mut out = String::from("## Relevant Codebase Context (Local Hybrid Index)\n");
    for hit in hits {
        let section = format!(
            "### {}:{}..{} ({} `{}`)\n```\n{}\n```\n\n",
            hit.file,
            hit.start_line,
            hit.end_line,
            hit.kind,
            hit.symbol,
            hit.snippet.chars().take(500).collect::<String>()
        );
        if out.len() + section.len() > max_chars {
            break;
        }
        out.push_str(&section);
    }
    if out.len() <= 60 {
        None
    } else {
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn indexes_and_retrieves_matching_symbols_with_bm25() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(
            dir.path().join("src/auth.rs"),
            "pub fn verifyJwtSignature(token: &str) -> bool {\n    token.starts_with(\"eyJ\")\n}\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("src/math.rs"),
            "pub fn add_numbers(a: i32, b: i32) -> i32 { a + b }\n",
        )
        .unwrap();

        let status = build_or_refresh_code_index(dir.path()).unwrap();
        assert_eq!(status.indexed_files, 2);
        assert!(status.total_chunks >= 2);

        let hits = search_semantic_codebase(dir.path(), "jwt signature verify", 5).unwrap();
        assert!(!hits.is_empty());
        assert_eq!(hits[0].file, "src/auth.rs");
        assert_eq!(hits[0].symbol, "verifyJwtSignature");
    }
}
