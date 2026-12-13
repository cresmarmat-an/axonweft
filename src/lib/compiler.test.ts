import { describe, expect, it } from 'vitest';
import { computeTidyLayout, lintGraphClient, previewSpecClient } from './compiler';
import { appendPort, buildPortList, getNodeInputs, getNodeOutputs } from './nodePorts';
import type { FlowGraph, FlowNode } from '../types/domain';

describe('compiler helpers', () => {
  it('lints empty title and disconnected universal nodes without requiring rigid types', () => {
    const graph: FlowGraph = {
      schemaVersion: '1.0',
      nodes: [
        {
          id: 'n1',
          type: 'node',
          title: 'Auth Check',
          tag: 'AUTH',
          contract: 'Validate bearer session and branch on result',
          inputs: [{ id: 'in-1', label: 'Request' }],
          outputs: [
            { id: 'out-1', label: 'Allowed' },
            { id: 'out-2', label: 'Denied' },
          ],
          x: 0,
          y: 0,
          runState: 'idle',
        },
        {
          id: 'n2',
          type: 'node',
          title: '',
          tag: 'STEP',
          contract: 'Short',
          inputs: [],
          outputs: [],
          x: 200,
          y: 0,
          runState: 'idle',
        },
      ],
      edges: [],
    };
    const issues = lintGraphClient(graph);
    expect(issues.some((i) => i.code === 'EMPTY_TITLE')).toBe(true);
    expect(issues.some((i) => i.code === 'THIN_CONTRACT')).toBe(true);
    expect(issues.some((i) => i.code === 'DISCONNECTED_NODE')).toBe(true);
    expect(issues.some((i) => i.code === 'MISSING_TRIGGER')).toBe(false);
  });

  it('lays out layered columns on an 8px grid', () => {
    const graph: FlowGraph = {
      schemaVersion: '1.0',
      nodes: [
        {
          id: 'n1',
          type: 'node',
          title: 'Entry',
          tag: 'HTTP',
          contract: 'Accept request payload',
          inputs: [],
          outputs: [{ id: 'out', label: 'Payload' }],
          x: 500,
          y: 500,
          runState: 'idle',
        },
        {
          id: 'n2',
          type: 'node',
          title: 'Process',
          tag: 'STEP',
          contract: 'Transform input record',
          inputs: [{ id: 'in', label: 'Payload' }],
          outputs: [{ id: 'out', label: 'Result' }],
          x: 10,
          y: 10,
          runState: 'idle',
        },
      ],
      edges: [
        { id: 'e1', source: 'n1', sourcePort: 'out', target: 'n2', targetPort: 'in' },
      ],
    };

    const laidOut = computeTidyLayout(graph);
    const n1 = laidOut.nodes.find((n) => n.id === 'n1');
    const n2 = laidOut.nodes.find((n) => n.id === 'n2');
    expect(n1).toBeDefined();
    expect(n2).toBeDefined();
    expect((n2?.x ?? 0) > (n1?.x ?? 0)).toBe(true);
    expect((n1?.x ?? 0) % 8).toBe(0);
    expect((n2?.x ?? 0) % 8).toBe(0);
  });

  it('renders custom plugs, transitions, files, and notes in spec preview and migrates legacy nodes', () => {
    const legacyDecision: FlowNode = {
      id: 'leg-1',
      type: 'decision',
      title: 'Legacy Guard',
      tag: 'GUARD',
      contract: 'Legacy node without explicit inputs or outputs arrays',
      x: 0,
      y: 0,
      runState: 'idle',
    };
    expect(getNodeInputs(legacyDecision)).toHaveLength(1);
    expect(getNodeOutputs(legacyDecision).map((p) => p.label)).toEqual(['True', 'False']);

    const grown = appendPort('out', buildPortList('out', 2));
    expect(grown).toHaveLength(3);

    const graph: FlowGraph = {
      schemaVersion: '1.0',
      nodes: [
        {
          id: 'n1',
          type: 'node',
          title: 'Landing Page',
          tag: 'WEB',
          inputs: [],
          outputs: [{ id: 'out-1', label: 'Rendered HTML' }],
          file: 'index.html',
          files: ['index.html', 'styles.css', 'app.js'],
          notes: 'Mobile responsive hero section',
          contract: 'Render single page website entry',
          x: 72,
          y: 88,
          runState: 'idle',
        },
        {
          id: 'n2',
          type: 'node',
          title: 'Analytics Hook',
          tag: 'TRACK',
          inputs: [
            { id: 'in-1', label: 'HTML' },
            { id: 'in-2', label: 'Session' },
          ],
          outputs: [],
          contract: 'Attach privacy-safe page view analytics',
          x: 400,
          y: 88,
          runState: 'idle',
        },
      ],
      edges: [
        { id: 'e1', source: 'n1', sourcePort: 'out-1', target: 'n2', targetPort: 'in-1' },
      ],
    };

    const spec = previewSpecClient('site', graph);
    expect(spec.markdown).toContain('- Outputs: `Rendered HTML`');
    expect(spec.markdown).toContain('- Transitions: `Rendered HTML` -> `Analytics Hook` (`HTML`)');
    expect(spec.markdown).toContain('- Files: `index.html`, `styles.css`, `app.js`');
    expect(spec.markdown).toContain('- Notes: Mobile responsive hero section');
  });
});
