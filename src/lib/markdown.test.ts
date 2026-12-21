import { describe, expect, it } from 'vitest';
import {
  isSafeHref,
  parseInline,
  parseMarkdown,
  stripLeakedInternalPrompt,
  tokenizeCodeLine,
} from './markdown';

describe('markdown parser', () => {
  it('parses headings, lists, task items, blockquotes, and GFM tables', () => {
    const doc = [
      '# Title',
      '',
      '> Quoted note with **bold** and `code`.',
      '',
      '- [x] Done task',
      '- [ ] Open task',
      '  - Nested child',
      '',
      '| File | Status |',
      '| :--- | ---: |',
      '| `index.html` | Ready |',
    ].join('\n');

    const blocks = parseMarkdown(doc);
    expect(blocks[0]).toMatchObject({ type: 'heading', level: 1 });
    expect(blocks[1]).toMatchObject({ type: 'blockquote' });

    const list = blocks[2];
    expect(list.type).toBe('list');
    if (list.type === 'list') {
      expect(list.items).toHaveLength(2);
      expect(list.items[0].checked).toBe(true);
      expect(list.items[1].checked).toBe(false);
      expect(list.items[1].children).toHaveLength(1);
    }

    const table = blocks[3];
    expect(table.type).toBe('table');
    if (table.type === 'table') {
      expect(table.alignments).toEqual(['left', 'right']);
      expect(table.headers).toHaveLength(2);
      expect(table.rows).toHaveLength(1);
    }
  });

  it('handles closed and unclosed streaming fenced code blocks', () => {
    const streaming = 'Summary:\n\n```axonweft-flow-patch\n{"summary": "Site"';
    const blocks = parseMarkdown(streaming);
    expect(blocks).toHaveLength(2);
    expect(blocks[1]).toEqual({
      type: 'code',
      lang: 'axonweft-flow-patch',
      code: '{"summary": "Site"',
      closed: false,
    });
  });

  it('rejects unsafe javascript URLs in markdown links', () => {
    expect(isSafeHref('https://example.com')).toBe(true);
    expect(isSafeHref('mailto:test@example.com')).toBe(true);
    expect(isSafeHref('javascript:alert(1)')).toBe(false);

    const nodes = parseInline('[click](javascript:alert(1)) and [ok](https://example.com)');
    const links = nodes.filter((n) => n.type === 'link');
    expect(links).toHaveLength(1);
    if (links[0].type === 'link') {
      expect(links[0].href).toBe('https://example.com');
    }
  });

  it('tokenizes diff lines and language keywords', () => {
    expect(tokenizeCodeLine('+const ok = true;', 'diff')).toEqual([
      { kind: 'add', text: '+const ok = true;' },
    ]);
    const tsTokens = tokenizeCodeLine('const count = 42; // total', 'ts');
    expect(tsTokens.some((t) => t.kind === 'keyword' && t.text === 'const')).toBe(true);
    expect(tsTokens.some((t) => t.kind === 'number' && t.text === '42')).toBe(true);
    expect(tsTokens.some((t) => t.kind === 'comment')).toBe(true);
  });

  it('strips leaked internal Axonweft context envelopes and host skill dumps', () => {
    const wrapped =
      '<axonweft_context>\nYou are operating inside Axonweft...\n</axonweft_context>\n\nImplemented the fix cleanly.';
    expect(stripLeakedInternalPrompt(wrapped)).toBe('Implemented the fix cleanly.');

    const streamingUnclosed =
      '<axonweft_context>\nYou are operating inside Axonweft, a multi-CLI coding studio...';
    expect(stripLeakedInternalPrompt(streamingUnclosed)).toBe('');

    const legacyLeak = [
      'You are operating inside Axonweft, a multi-CLI coding studio and visual workflow harness.',
      '',
      'Available Host CLI Skills (read the SKILL.md path when relevant to the task):',
      '- agy-customizations [antigravity]: Internal docs (C:\\skills\\SKILL.md)',
      '',
      'User Request:',
      'All checks now pass.',
    ].join('\n');
    expect(stripLeakedInternalPrompt(legacyLeak)).toBe('All checks now pass.');
  });
});
