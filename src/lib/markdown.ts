export type MdInline =
  | { type: 'text'; text: string }
  | { type: 'code'; code: string }
  | { type: 'strong'; children: MdInline[] }
  | { type: 'em'; children: MdInline[] }
  | { type: 'strike'; children: MdInline[] }
  | { type: 'link'; href: string; children: MdInline[] };

export interface MdListItem {
  checked?: boolean;
  content: MdInline[];
  children: MdBlock[];
}

export type MdBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; content: MdInline[] }
  | { type: 'code'; lang: string; code: string; closed: boolean }
  | { type: 'blockquote'; blocks: MdBlock[] }
  | {
      type: 'table';
      headers: MdInline[][];
      alignments: ('left' | 'center' | 'right')[];
      rows: MdInline[][][];
    }
  | { type: 'list'; ordered: boolean; start: number; items: MdListItem[] }
  | { type: 'hr' }
  | { type: 'paragraph'; content: MdInline[] };

export type CodeTokenKind =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'type'
  | 'add'
  | 'del'
  | 'meta';

export interface CodeToken {
  kind: CodeTokenKind;
  text: string;
}

const SAFE_URL_RE = /^(https?:\/\/|mailto:)/i;

export function isSafeHref(raw: string): boolean {
  const trimmed = raw.trim();
  return SAFE_URL_RE.test(trimmed);
}

/*
    Remove any leaked internal Axonweft harness context, `<axonweft_context>`
    envelopes, or echoed legacy host CLI skill catalogs so assistant messages
    never display internal system prompts in the chat feed.
*/
export function stripLeakedInternalPrompt(raw: string): string {
  if (!raw) return '';
  let out = raw;

  while (true) {
    const startIdx = out.indexOf('<axonweft_context>');
    if (startIdx < 0) break;
    const endIdx = out.indexOf('</axonweft_context>', startIdx);
    if (endIdx < 0) {
      out = out.slice(0, startIdx);
      break;
    }
    const afterTag = endIdx + '</axonweft_context>'.length;
    out = `${out.slice(0, startIdx)}${out.slice(afterTag)}`;
  }

  const trimmedStart = out.trimStart();
  const lowerStart = trimmedStart.toLowerCase();
  if (
    lowerStart.startsWith('you are operating inside axonweft') ||
    lowerStart.startsWith('you are operating in axonweft')
  ) {
    const reqMarker = 'User Request:\n';
    const markerIdx = trimmedStart.indexOf(reqMarker);
    if (markerIdx >= 0) {
      out = trimmedStart.slice(markerIdx + reqMarker.length);
    } else {
      out = '';
    }
  }

  const skillsHeader =
    'Available Host CLI Skills (read the SKILL.md path when relevant to the task):';
  while (true) {
    const headerIdx = out.indexOf(skillsHeader);
    if (headerIdx < 0) break;
    const before = out.slice(0, headerIdx).trimEnd();
    const afterLines = out.slice(headerIdx + skillsHeader.length).split(/\r?\n/);
    let skipCount = 0;
    for (let i = 0; i < afterLines.length; i++) {
      const line = afterLines[i].trim();
      if (line === '' || line.startsWith('- ')) {
        skipCount = i + 1;
      } else {
        break;
      }
    }
    const rest = afterLines.slice(skipCount).join('\n').trimStart();
    out = before && rest ? `${before}\n\n${rest}` : before || rest;
  }

  return out.replace(/^\s+/, '');
}

/*
    Parse inline Markdown spans without HTML interpolation. Inline code runs
    first so symbols inside backticks are preserved verbatim.
*/
export function parseInline(input: string, depth = 0): MdInline[] {
  if (!input) return [];
  if (depth > 6) return [{ type: 'text', text: input }];

  const out: MdInline[] = [];
  let buf = '';
  let i = 0;

  const flush = () => {
    if (buf.length > 0) {
      out.push({ type: 'text', text: buf });
      buf = '';
    }
  };

  while (i < input.length) {
    const ch = input[i];

    if (ch === '\\' && i + 1 < input.length && /[\\`*_{}[\]()#+\-.!~|]/.test(input[i + 1])) {
      buf += input[i + 1];
      i += 2;
      continue;
    }

    if (ch === '`') {
      let tickCount = 1;
      while (i + tickCount < input.length && input[i + tickCount] === '`') {
        tickCount++;
      }
      const delim = '`'.repeat(tickCount);
      const closeIdx = input.indexOf(delim, i + tickCount);
      if (closeIdx !== -1) {
        flush();
        let code = input.slice(i + tickCount, closeIdx);
        if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim().length > 0) {
          code = code.slice(1, -1);
        }
        out.push({ type: 'code', code });
        i = closeIdx + tickCount;
        continue;
      }
    }

    if (ch === '[') {
      const labelEnd = findMatchingBracket(input, i);
      if (labelEnd !== -1 && input[labelEnd + 1] === '(') {
        const hrefEnd = findMatchingParen(input, labelEnd + 1);
        if (hrefEnd !== -1) {
          const label = input.slice(i + 1, labelEnd);
          const rawHref = input.slice(labelEnd + 2, hrefEnd).trim();
          const href = rawHref.split(/\s+/)[0] ?? '';
          if (isSafeHref(href)) {
            flush();
            out.push({
              type: 'link',
              href,
              children: parseInline(label, depth + 1),
            });
            i = hrefEnd + 1;
            continue;
          }
        }
      }
    }

    if (
      (input.startsWith('https://', i) || input.startsWith('http://', i)) &&
      (i === 0 || /[\s([<]/.test(input[i - 1]))
    ) {
      const match = /^(https?:\/\/[^\s<>)"]+)/.exec(input.slice(i));
      if (match) {
        let url = match[1];
        while (/[.,;:!?]$/.test(url)) {
          url = url.slice(0, -1);
        }
        if (url.length > 8) {
          flush();
          out.push({
            type: 'link',
            href: url,
            children: [{ type: 'text', text: url }],
          });
          i += url.length;
          continue;
        }
      }
    }

    if (input.startsWith('***', i) || input.startsWith('___', i)) {
      const marker = input.slice(i, i + 3);
      const closeIdx = input.indexOf(marker, i + 3);
      if (closeIdx > i + 3) {
        flush();
        const inner = input.slice(i + 3, closeIdx);
        out.push({
          type: 'strong',
          children: [{ type: 'em', children: parseInline(inner, depth + 1) }],
        });
        i = closeIdx + 3;
        continue;
      }
    }

    if (input.startsWith('**', i) || input.startsWith('__', i)) {
      const marker = input.slice(i, i + 2);
      const closeIdx = input.indexOf(marker, i + 2);
      if (closeIdx > i + 2) {
        flush();
        out.push({
          type: 'strong',
          children: parseInline(input.slice(i + 2, closeIdx), depth + 1),
        });
        i = closeIdx + 2;
        continue;
      }
    }

    if (input.startsWith('~~', i)) {
      const closeIdx = input.indexOf('~~', i + 2);
      if (closeIdx > i + 2) {
        flush();
        out.push({
          type: 'strike',
          children: parseInline(input.slice(i + 2, closeIdx), depth + 1),
        });
        i = closeIdx + 2;
        continue;
      }
    }

    if (ch === '*' || ch === '_') {
      const prevChar = i > 0 ? input[i - 1] : ' ';
      const nextChar = i + 1 < input.length ? input[i + 1] : ' ';
      const validOpen =
        nextChar !== ' ' &&
        nextChar !== ch &&
        (ch === '*' || !/[a-zA-Z0-9]/.test(prevChar));
      if (validOpen) {
        const closeIdx = findSingleEmphasisClose(input, i + 1, ch);
        if (closeIdx !== -1) {
          flush();
          out.push({
            type: 'em',
            children: parseInline(input.slice(i + 1, closeIdx), depth + 1),
          });
          i = closeIdx + 1;
          continue;
        }
      }
    }

    buf += ch;
    i++;
  }

  flush();
  return out;
}

function findMatchingBracket(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '[') depth++;
    else if (text[i] === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingParen(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findSingleEmphasisClose(text: string, startIdx: number, marker: string): number {
  for (let i = startIdx; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end !== -1) {
        i = end;
        continue;
      }
    }
    if (text[i] === marker) {
      const prev = text[i - 1];
      const next = i + 1 < text.length ? text[i + 1] : ' ';
      if (prev !== ' ' && next !== marker && (marker === '*' || !/[a-zA-Z0-9]/.test(next))) {
        return i;
      }
    }
  }
  return -1;
}

function isFenceLine(line: string): { char: '`' | '~'; count: number; lang: string } | null {
  const m = /^\s{0,3}(`{3,}|~{3,})\s*([^\s`~]*)\s*$/.exec(line);
  if (!m) return null;
  return {
    char: m[1][0] as '`' | '~',
    count: m[1].length,
    lang: (m[2] ?? '').toLowerCase(),
  };
}

function isHrLine(line: string): boolean {
  return /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line);
}

function isHeadingLine(line: string): { level: 1 | 2 | 3 | 4 | 5 | 6; text: string } | null {
  const m = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
  if (!m) return null;
  return { level: m[1].length as 1 | 2 | 3 | 4 | 5 | 6, text: m[2] };
}

function parseTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

function parseTableSeparator(line: string): ('left' | 'center' | 'right')[] | null {
  if (!line.includes('|') && !/^\s*:?-{3,}:?\s*$/.test(line)) return null;
  const cells = parseTableRow(line);
  if (cells.length === 0) return null;
  const alignments: ('left' | 'center' | 'right')[] = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return null;
    if (cell.startsWith(':') && cell.endsWith(':')) alignments.push('center');
    else if (cell.endsWith(':')) alignments.push('right');
    else alignments.push('left');
  }
  return alignments;
}

interface ListMarker {
  indent: number;
  ordered: boolean;
  start: number;
  checked?: boolean;
  text: string;
}

function matchListItem(line: string): ListMarker | null {
  const ul = /^(\s*)([-*+])\s+(.*)$/.exec(line);
  if (ul) {
    let text = ul[3];
    let checked: boolean | undefined;
    const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
    if (task) {
      checked = task[1].toLowerCase() === 'x';
      text = task[2];
    }
    return { indent: ul[1].length, ordered: false, start: 1, checked, text };
  }
  const ol = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
  if (ol) {
    return {
      indent: ol[1].length,
      ordered: true,
      start: parseInt(ol[2], 10) || 1,
      text: ol[3],
    };
  }
  return null;
}

function startsSpecialBlock(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (!line.trim()) return true;
  if (isFenceLine(line)) return true;
  if (isHeadingLine(line)) return true;
  if (isHrLine(line)) return true;
  if (/^\s{0,3}>\s?/.test(line)) return true;
  if (matchListItem(line)) return true;
  if (idx + 1 < lines.length && line.includes('|') && parseTableSeparator(lines[idx + 1])) {
    return true;
  }
  return false;
}

/*
    Parse a Markdown document into structured blocks. Unclosed code fences
    during live model streaming are emitted cleanly with closed: false.
*/
export function parseMarkdown(source: string): MdBlock[] {
  const normalized = source.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = isFenceLine(line);
    if (fence) {
      const codeLines: string[] = [];
      let closed = false;
      i++;
      while (i < lines.length) {
        const closeRe = new RegExp(`^\\s{0,3}${fence.char}{${fence.count},}\\s*$`);
        if (closeRe.test(lines[i])) {
          closed = true;
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push({
        type: 'code',
        lang: fence.lang,
        code: codeLines.join('\n'),
        closed,
      });
      continue;
    }

    const heading = isHeadingLine(line);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading.level,
        content: parseInline(heading.text),
      });
      i++;
      continue;
    }

    if (isHrLine(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    if (/^\s{0,3}>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s{0,3}>\s?/, ''));
        i++;
      }
      blocks.push({
        type: 'blockquote',
        blocks: parseMarkdown(quoteLines.join('\n')),
      });
      continue;
    }

    if (i + 1 < lines.length && line.includes('|')) {
      const alignments = parseTableSeparator(lines[i + 1]);
      if (alignments) {
        const headerCells = parseTableRow(line);
        i += 2;
        const rows: MdInline[][][] = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const rowCells = parseTableRow(lines[i]);
          const padded = alignments.map((_, colIdx) => parseInline(rowCells[colIdx] ?? ''));
          rows.push(padded);
          i++;
        }
        blocks.push({
          type: 'table',
          headers: alignments.map((_, colIdx) => parseInline(headerCells[colIdx] ?? '')),
          alignments,
          rows,
        });
        continue;
      }
    }

    const listStart = matchListItem(line);
    if (listStart) {
      const baseIndent = listStart.indent;
      const ordered = listStart.ordered;
      const startNum = listStart.start;
      const items: MdListItem[] = [];

      while (i < lines.length) {
        const current = matchListItem(lines[i]);
        if (!current || current.indent !== baseIndent || current.ordered !== ordered) {
          break;
        }
        const contentLines: string[] = [current.text];
        const childLines: string[] = [];
        i++;

        while (i < lines.length) {
          const next = lines[i];
          if (!next.trim()) {
            if (i + 1 < lines.length) {
              const afterBlank = matchListItem(lines[i + 1]);
              if (afterBlank && afterBlank.indent === baseIndent && afterBlank.ordered === ordered) {
                i++;
                break;
              }
              if (/^\s+/.test(lines[i + 1])) {
                childLines.push('');
                i++;
                continue;
              }
            }
            break;
          }
          const nextMatch = matchListItem(next);
          if (nextMatch && nextMatch.indent <= baseIndent) {
            break;
          }
          if (nextMatch && nextMatch.indent > baseIndent) {
            childLines.push(next.slice(Math.min(next.length, baseIndent + 2)));
            i++;
            continue;
          }
          if (/^\s{2,}/.test(next)) {
            const stripped = next.slice(Math.min(next.length, baseIndent + 2));
            if (childLines.length > 0 || isFenceLine(stripped)) {
              childLines.push(stripped);
            } else {
              contentLines.push(next.trim());
            }
            i++;
            continue;
          }
          break;
        }

        items.push({
          checked: current.checked,
          content: parseInline(contentLines.join(' ')),
          children: childLines.length > 0 ? parseMarkdown(childLines.join('\n')) : [],
        });
      }

      blocks.push({
        type: 'list',
        ordered,
        start: startNum,
        items,
      });
      continue;
    }

    const paraLines: string[] = [line];
    i++;
    while (i < lines.length && !startsSpecialBlock(lines, i)) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({
      type: 'paragraph',
      content: parseInline(paraLines.join('\n')),
    });
  }

  return blocks;
}

const KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'crate',
  'default', 'def', 'del', 'do', 'elif', 'else', 'enum', 'export', 'extends', 'false',
  'finally', 'fn', 'for', 'from', 'function', 'if', 'impl', 'import', 'in', 'interface',
  'let', 'loop', 'match', 'mod', 'mut', 'new', 'none', 'null', 'or', 'and', 'not',
  'pass', 'pub', 'raise', 'ref', 'return', 'self', 'static', 'struct', 'super', 'switch',
  'this', 'throw', 'trait', 'true', 'try', 'type', 'typeof', 'undefined', 'unsafe',
  'use', 'var', 'void', 'where', 'while', 'with', 'yield', 'select', 'insert', 'update',
  'delete', 'create', 'table', 'into', 'values', 'join', 'order', 'group', 'by',
]);

/*
    Lightweight single-pass code highlighter for fenced blocks. Runs per-line
    so rendering stays fast even while tokens stream live.
*/
export function tokenizeCodeLine(line: string, lang: string): CodeToken[] {
  const normalizedLang = lang.toLowerCase();
  if (normalizedLang === 'diff') {
    if (line.startsWith('+') && !line.startsWith('+++')) {
      return [{ kind: 'add', text: line }];
    }
    if (line.startsWith('-') && !line.startsWith('---')) {
      return [{ kind: 'del', text: line }];
    }
    if (line.startsWith('@@') || line.startsWith('+++') || line.startsWith('---')) {
      return [{ kind: 'meta', text: line }];
    }
    return [{ kind: 'plain', text: line }];
  }

  const hashComments =
    normalizedLang === 'py' ||
    normalizedLang === 'python' ||
    normalizedLang === 'sh' ||
    normalizedLang === 'bash' ||
    normalizedLang === 'zsh' ||
    normalizedLang === 'ps1' ||
    normalizedLang === 'powershell' ||
    normalizedLang === 'yaml' ||
    normalizedLang === 'yml' ||
    normalizedLang === 'toml';

  const tokens: CodeToken[] = [];
  let i = 0;

  while (i < line.length) {
    const ch = line[i];

    if ((ch === '/' && line[i + 1] === '/') || (hashComments && ch === '#')) {
      tokens.push({ kind: 'comment', text: line.slice(i) });
      break;
    }

    if (ch === '"' || ch === '\'' || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      tokens.push({ kind: 'string', text: line.slice(i, j) });
      i = j;
      continue;
    }

    if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_]/.test(line[i - 1]))) {
      const m = /^(0x[0-9a-fA-F]+|\d+(\.\d+)?)/.exec(line.slice(i));
      if (m) {
        tokens.push({ kind: 'number', text: m[0] });
        i += m[0].length;
        continue;
      }
    }

    if (/[a-zA-Z_$]/.test(ch)) {
      const m = /^[a-zA-Z_$][a-zA-Z0-9_$]*/.exec(line.slice(i));
      if (m) {
        const word = m[0];
        let kind: CodeTokenKind = 'plain';
        if (KEYWORDS.has(word.toLowerCase())) {
          kind = 'keyword';
        } else if (/^[A-Z][a-zA-Z0-9_]*$/.test(word)) {
          kind = 'type';
        }
        tokens.push({ kind, text: word });
        i += word.length;
        continue;
      }
    }

    let j = i + 1;
    while (
      j < line.length &&
      !/[a-zA-Z0-9_$"'\`/]/.test(line[j]) &&
      !(hashComments && line[j] === '#')
    ) {
      j++;
    }
    tokens.push({ kind: 'plain', text: line.slice(i, j) });
    i = j;
  }

  return tokens;
}
