import { describe, expect, it } from 'vitest';
import {
  buildSideBySideDiffRows,
  computeCursorLineCol,
  detectCodeLanguage,
  findAllMatches,
  parseUnifiedDiffStats,
} from './codeSyntax';

describe('codeSyntax helpers', () => {
  it('detects common source languages cleanly', () => {
    expect(detectCodeLanguage('src/App.tsx')).toEqual({ id: 'tsx', label: 'TypeScript JSX' });
    expect(detectCodeLanguage('src-tauri/src/voice.rs')).toEqual({ id: 'rust', label: 'Rust' });
    expect(detectCodeLanguage('Dockerfile')).toEqual({ id: 'bash', label: 'Dockerfile' });
  });

  it('finds case-insensitive and case-sensitive matches with line numbers', () => {
    const src = 'alpha\nBeta alpha\nALPHA';
    const insens = findAllMatches(src, 'alpha', false);
    expect(insens.map((m) => m.line)).toEqual([1, 2, 3]);

    const sens = findAllMatches(src, 'alpha', true);
    expect(sens.map((m) => m.line)).toEqual([1, 2]);
  });

  it('computes 1-based cursor line and column', () => {
    const src = 'abc\ndefg\nhi';
    expect(computeCursorLineCol(src, 0)).toEqual({ line: 1, col: 1 });
    expect(computeCursorLineCol(src, 4)).toEqual({ line: 2, col: 1 });
    expect(computeCursorLineCol(src, 6)).toEqual({ line: 2, col: 3 });
  });

  it('parses unified diff stats and aligns split diff rows', () => {
    const diff = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,3 +1,4 @@',
      ' const x = 1;',
      '-const oldVal = 2;',
      '+const newVal = 3;',
      '+const extra = 4;',
      ' export { x };',
    ].join('\n');

    expect(parseUnifiedDiffStats(diff)).toEqual({ additions: 2, deletions: 1 });
    const rows = buildSideBySideDiffRows(diff);
    expect(rows[0].leftKind).toBe('hunk');
    expect(rows[1]).toMatchObject({ leftNum: 1, rightNum: 1, leftKind: 'ctx', rightKind: 'ctx' });
    expect(rows[2]).toMatchObject({ leftKind: 'del', rightKind: 'add' });
    expect(rows[3]).toMatchObject({ leftKind: 'empty', rightKind: 'add' });
  });
});
