import type { CodeTokenKind } from './markdown';

export interface CodeLanguageInfo {
  id: string;
  label: string;
}

const EXT_LANG_MAP: Record<string, CodeLanguageInfo> = {
  ts: { id: 'ts', label: 'TypeScript' },
  tsx: { id: 'tsx', label: 'TypeScript JSX' },
  js: { id: 'js', label: 'JavaScript' },
  jsx: { id: 'jsx', label: 'JavaScript JSX' },
  mjs: { id: 'js', label: 'JavaScript' },
  cjs: { id: 'js', label: 'JavaScript' },
  rs: { id: 'rust', label: 'Rust' },
  py: { id: 'python', label: 'Python' },
  go: { id: 'go', label: 'Go' },
  json: { id: 'json', label: 'JSON' },
  toml: { id: 'toml', label: 'TOML' },
  yaml: { id: 'yaml', label: 'YAML' },
  yml: { id: 'yaml', label: 'YAML' },
  css: { id: 'css', label: 'CSS' },
  scss: { id: 'css', label: 'SCSS' },
  html: { id: 'html', label: 'HTML' },
  xml: { id: 'xml', label: 'XML' },
  svg: { id: 'xml', label: 'SVG' },
  sql: { id: 'sql', label: 'SQL' },
  sh: { id: 'bash', label: 'Shell' },
  bash: { id: 'bash', label: 'Bash' },
  zsh: { id: 'zsh', label: 'Zsh' },
  ps1: { id: 'powershell', label: 'PowerShell' },
  md: { id: 'markdown', label: 'Markdown' },
  mdx: { id: 'markdown', label: 'MDX' },
  c: { id: 'c', label: 'C' },
  h: { id: 'c', label: 'C Header' },
  cpp: { id: 'cpp', label: 'C++' },
  hpp: { id: 'cpp', label: 'C++ Header' },
  java: { id: 'java', label: 'Java' },
  cs: { id: 'csharp', label: 'C#' },
  diff: { id: 'diff', label: 'Diff' },
  patch: { id: 'diff', label: 'Patch' },
};

export function detectCodeLanguage(filePath: string): CodeLanguageInfo {
  const clean = filePath.replace(/\\/g, '/');
  const base = clean.slice(clean.lastIndexOf('/') + 1).toLowerCase();
  if (base === 'dockerfile') return { id: 'bash', label: 'Dockerfile' };
  if (base === 'makefile') return { id: 'bash', label: 'Makefile' };
  const dot = base.lastIndexOf('.');
  if (dot < 0) return { id: 'text', label: 'Plain Text' };
  const ext = base.slice(dot + 1);
  return EXT_LANG_MAP[ext] ?? { id: ext, label: ext.toUpperCase() };
}

export function tokenClassForKind(kind: CodeTokenKind): string {
  switch (kind) {
    case 'keyword':
      return 'text-[var(--syntax-keyword)]';
    case 'string':
      return 'text-[var(--syntax-string)]';
    case 'number':
      return 'text-[var(--syntax-number)]';
    case 'type':
      return 'text-[var(--syntax-type)]';
    case 'comment':
      return 'text-muted-foreground/70 italic';
    case 'add':
      return 'text-[var(--success)]';
    case 'del':
      return 'text-[var(--error)]';
    case 'meta':
      return 'text-[var(--accent)]';
    default:
      return 'text-[var(--foreground)]';
  }
}

export interface TextMatchSpan {
  start: number;
  end: number;
  line: number;
}

export function findAllMatches(
  content: string,
  query: string,
  matchCase: boolean
): TextMatchSpan[] {
  if (!query) return [];
  const haystack = matchCase ? content : content.toLowerCase();
  const needle = matchCase ? query : query.toLowerCase();
  const out: TextMatchSpan[] = [];
  let line = 1;
  let lastScanned = 0;
  let idx = haystack.indexOf(needle, 0);
  while (idx >= 0 && out.length < 2000) {
    for (let i = lastScanned; i < idx; i++) {
      if (content.charCodeAt(i) === 10) line += 1;
    }
    lastScanned = idx;
    out.push({ start: idx, end: idx + query.length, line });
    idx = haystack.indexOf(needle, idx + Math.max(1, needle.length));
  }
  return out;
}

export function computeCursorLineCol(
  content: string,
  offset: number
): { line: number; col: number } {
  const safeOffset = Math.max(0, Math.min(content.length, offset));
  let line = 1;
  let lastNl = -1;
  for (let i = 0; i < safeOffset; i++) {
    if (content.charCodeAt(i) === 10) {
      line += 1;
      lastNl = i;
    }
  }
  return { line, col: safeOffset - lastNl };
}

export interface DiffStats {
  additions: number;
  deletions: number;
}

export function parseUnifiedDiffStats(unifiedDiff: string): DiffStats {
  let additions = 0;
  let deletions = 0;
  for (const line of unifiedDiff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) deletions += 1;
  }
  return { additions, deletions };
}

export interface SplitDiffRow {
  leftNum: number | null;
  leftText: string;
  leftKind: 'ctx' | 'del' | 'empty' | 'hunk';
  rightNum: number | null;
  rightText: string;
  rightKind: 'ctx' | 'add' | 'empty' | 'hunk';
}

/*
    Convert a standard unified diff into aligned left/right rows for
    side-by-side code review while preserving hunk headers and line numbers.
*/
export function buildSideBySideDiffRows(unifiedDiff: string): SplitDiffRow[] {
  const lines = unifiedDiff.split('\n');
  const rows: SplitDiffRow[] = [];
  let leftLine = 1;
  let rightLine = 1;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('diff --git') || line.startsWith('index ') || line.startsWith('---') || line.startsWith('+++')) {
      i += 1;
      continue;
    }
    if (line.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        leftLine = Number(m[1]);
        rightLine = Number(m[2]);
      }
      rows.push({
        leftNum: null,
        leftText: line,
        leftKind: 'hunk',
        rightNum: null,
        rightText: line,
        rightKind: 'hunk',
      });
      i += 1;
      continue;
    }

    if (line.startsWith('-') || line.startsWith('+')) {
      const dels: { num: number; text: string }[] = [];
      const adds: { num: number; text: string }[] = [];
      while (i < lines.length && lines[i].startsWith('-') && !lines[i].startsWith('---')) {
        dels.push({ num: leftLine++, text: lines[i].slice(1) });
        i += 1;
      }
      while (i < lines.length && lines[i].startsWith('+') && !lines[i].startsWith('+++')) {
        adds.push({ num: rightLine++, text: lines[i].slice(1) });
        i += 1;
      }
      const pairCount = Math.max(dels.length, adds.length);
      for (let p = 0; p < pairCount; p++) {
        const d = dels[p];
        const a = adds[p];
        rows.push({
          leftNum: d ? d.num : null,
          leftText: d ? d.text : '',
          leftKind: d ? 'del' : 'empty',
          rightNum: a ? a.num : null,
          rightText: a ? a.text : '',
          rightKind: a ? 'add' : 'empty',
        });
      }
      continue;
    }

    const text = line.startsWith(' ') ? line.slice(1) : line;
    rows.push({
      leftNum: leftLine++,
      leftText: text,
      leftKind: 'ctx',
      rightNum: rightLine++,
      rightText: text,
      rightKind: 'ctx',
    });
    i += 1;
  }

  return rows;
}
