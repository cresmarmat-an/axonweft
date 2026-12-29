import { describe, expect, it } from 'vitest';
import { buildArtifactSrcDoc, extractArtifactsFromMessage } from '../artifacts';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { ChatMessage } from '../../types/domain';

describe('Axonweft v0.3.0 features', () => {
  it('extracts HTML, Mermaid, and explicit artifact blocks from messages', () => {
    const msg: ChatMessage = {
      id: 'm-art-1',
      timestamp: new Date().toISOString(),
      role: 'assistant',
      text: [
        'Here is your interactive dashboard:',
        '```html',
        '<h1>Sales Overview</h1><div class="grid"><div>$12,400 revenue today</div></div>',
        '```',
        'And the architecture flow:',
        '```mermaid',
        'graph TD',
        '  A[User Prompt] --> B[Coordinator]',
        '  B --> C[UI Builder]',
        '  B --> D[QA Tester]',
        '```',
      ].join('\n'),
      attachments: [],
      activitySteps: [],
      segments: [],
    };

    const artifacts = extractArtifactsFromMessage(msg);
    expect(artifacts.length).toBe(2);
    expect(artifacts[0].kind).toBe('html');
    expect(artifacts[0].title).toBe('Sales Overview');
    expect(artifacts[1].kind).toBe('mermaid');

    const mermaidDoc = buildArtifactSrcDoc(artifacts[1]);
    expect(mermaidDoc).toContain('<svg');
    expect(mermaidDoc).toContain('Coordinator');
  });

  it('switches workspace modes cleanly across chat, build, swarm, and canvas', () => {
    const layout = useLayoutStore.getState();

    layout.setWorkspaceMode('swarm');
    expect(useLayoutStore.getState().activeMode).toBe('swarm');
    expect(useLayoutStore.getState().panels.swarm.open).toBe(true);
    expect(useLayoutStore.getState().panels.canvas.open).toBe(true);

    layout.setWorkspaceMode('build');
    expect(useLayoutStore.getState().activeMode).toBe('build');
    expect(useLayoutStore.getState().panels.files.open).toBe(true);
    expect(useLayoutStore.getState().panels.editor.open).toBe(true);
    expect(useLayoutStore.getState().panels.terminal.open).toBe(true);
    expect(useLayoutStore.getState().panels.canvas.open).toBe(true);

    layout.setWorkspaceMode('chat');
    expect(useLayoutStore.getState().activeMode).toBe('chat');
    expect(useLayoutStore.getState().panels.chat.open).toBe(true);
    expect(useLayoutStore.getState().panels.canvas.open).toBe(true);
  });

  it('manages artifacts, inbox alerts, quick launcher, and projects in workspaceStore', async () => {
    const store = useWorkspaceStore.getState();
    store.setQuickLauncherOpen(true);
    expect(useWorkspaceStore.getState().quickLauncherOpen).toBe(true);
    store.setQuickLauncherOpen(false);

    store.pushInboxAlert({ kind: 'swarm', title: 'Team finished billing page' });
    expect(useWorkspaceStore.getState().inboxAlerts.length).toBeGreaterThan(0);

    const created = await store.createGeneralProject('Study Notes', 'Biology summary', 'Keep simple');
    expect(created?.name).toBe('Study Notes');
    expect(useWorkspaceStore.getState().generalProjects.some((p) => p.name === 'Study Notes')).toBe(
      true
    );

    store.openArtifact({
      id: 'a-1',
      messageId: 'm-1',
      title: 'Architecture Diagram',
      kind: 'mermaid',
      language: 'mermaid',
      content: 'graph TD\n  A[Start] --> B[End]',
      version: 1,
      createdAt: new Date().toISOString(),
    });
    expect(useWorkspaceStore.getState().activeArtifact?.title).toBe('Architecture Diagram');
    store.closeArtifact();
    expect(useWorkspaceStore.getState().activeArtifact).toBeNull();
  });
});
