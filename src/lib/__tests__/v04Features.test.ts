import { describe, expect, it } from 'vitest';
import { buildArtifactSrcDoc } from '../artifacts';
import { CURRENT_LAYOUT_VERSION, useLayoutStore } from '../../store/layoutStore';
import { computeVirtualWindow } from '../../components/panels/FilesPanel';
import { classifyChangeRisk, sortChangesRiskFirst } from '../../components/panels/ReviewPanel';

describe('Axonweft v0.4.0 engineering upgrades', () => {
  it('uses layout version 7 with 4 clean primary workspace views', () => {
    expect(CURRENT_LAYOUT_VERSION).toBe(7);
    const store = useLayoutStore.getState();

    store.setWorkspaceMode('canvas');
    expect(useLayoutStore.getState().activeMode).toBe('canvas');
    expect(useLayoutStore.getState().panels.canvas.open).toBe(true);

    store.setWorkspaceMode('chat');
    expect(useLayoutStore.getState().activeMode).toBe('chat');
    expect(useLayoutStore.getState().panels.chat.open).toBe(true);

    store.setWorkspaceMode('build');
    expect(useLayoutStore.getState().activeMode).toBe('build');
    expect(useLayoutStore.getState().panels.files.open).toBe(true);
    expect(useLayoutStore.getState().panels.editor.open).toBe(true);
    expect(useLayoutStore.getState().panels.terminal.open).toBe(true);

    store.setWorkspaceMode('review');
    expect(useLayoutStore.getState().activeMode).toBe('review');
    expect(useLayoutStore.getState().panels.review.open).toBe(true);

    /* Legacy 'swarm' mode routes seamlessly into the unified Canvas view. */
    store.setWorkspaceMode('swarm');
    expect(useLayoutStore.getState().activeMode).toBe('canvas');
    expect(useLayoutStore.getState().panels.canvas.open).toBe(true);
  });

  it('sorts modified files risk-first with auth, schema, and config at the top', () => {
    expect(classifyChangeRisk('src/auth/token.ts')).toBe('high');
    expect(classifyChangeRisk('migrations/004_users.sql')).toBe('high');
    expect(classifyChangeRisk('src/components/Button.tsx')).toBe('core');
    expect(classifyChangeRisk('src/lib/compiler.test.ts')).toBe('low');
    expect(classifyChangeRisk('src/test/billing.test.ts')).toBe('low');

    const grouped = sortChangesRiskFirst([
      { path: 'README.md', code: 'M', staged: false, untracked: false },
      { path: 'src/pages/Home.tsx', code: 'M', staged: false, untracked: false },
      { path: 'src/auth/login.ts', code: 'M', staged: true, untracked: false },
    ]);
    expect(grouped.map((g) => g.tier)).toEqual(['high', 'core', 'low']);
    expect(grouped[0].items[0].path).toBe('src/auth/login.ts');
  });

  it('computes bounded virtualized scroll windows for massive 50k+ file trees', () => {
    const win = computeVirtualWindow(50_000, 26_000, 520, 26, 16);
    expect(win.start).toBe(984);
    expect(win.end - win.start).toBeLessThan(80);
    expect(win.topPad).toBe(984 * 26);
    expect(win.bottomPad).toBe((50_000 - win.end) * 26);
  });

  it('injects point-and-click inspect script into Live Preview only when inspectMode is enabled', () => {
    const artifact = {
      id: 'a1',
      messageId: 'm1',
      title: 'Card',
      kind: 'html' as const,
      language: 'html',
      content: '<div><button class="cta">Save</button></div>',
      version: 1,
      createdAt: '2026-12-27T00:00:00Z',
    };
    const normalDoc = buildArtifactSrcDoc(artifact, false);
    const inspectDoc = buildArtifactSrcDoc(artifact, true);
    expect(normalDoc).not.toContain('axonweft-inspect-element');
    expect(inspectDoc).toContain('axonweft-inspect-element');
  });
});
