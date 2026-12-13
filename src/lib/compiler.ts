import type { CompiledSpec, FlowGraph, FlowNode, LintIssue } from '../types/domain';
import { getNodeInputs, getNodeOutputs } from './nodePorts';

export function lintGraphClient(graph: FlowGraph): LintIssue[] {
  const issues: LintIssue[] = [];
  const nodeSet = new Set(graph.nodes.map((n) => n.id));

  if (graph.nodes.length === 0) {
    issues.push({
      severity: 'error',
      code: 'EMPTY_GRAPH',
      message: 'Flow has zero nodes. Add at least one node.',
      nodeId: null,
    });
    return issues;
  }

  const connected = new Set<string>();

  for (const edge of graph.edges) {
    if (!nodeSet.has(edge.source) || !nodeSet.has(edge.target)) {
      issues.push({
        severity: 'error',
        code: 'DANGLING_EDGE',
        message: `Edge ${edge.id} references a deleted node.`,
        nodeId: null,
      });
      continue;
    }
    connected.add(edge.source);
    connected.add(edge.target);
  }

  for (const node of graph.nodes) {
    if (!node.title.trim()) {
      issues.push({
        severity: 'error',
        code: 'EMPTY_TITLE',
        message: `Node ${node.id} has an empty title.`,
        nodeId: node.id,
      });
    }
    if (node.contract.trim().length < 8) {
      issues.push({
        severity: 'warning',
        code: 'THIN_CONTRACT',
        message: `Node '${node.title}' has a very short description.`,
        nodeId: node.id,
      });
    }
    if (graph.nodes.length > 1 && !connected.has(node.id)) {
      issues.push({
        severity: 'warning',
        code: 'DISCONNECTED_NODE',
        message: `Node '${node.title}' is disconnected from the flow.`,
        nodeId: node.id,
      });
    }
  }

  return issues;
}

/*
    Assign layered left-to-right coordinates based on topological depth so
    clicking Tidy produces a readable, grid-aligned flow diagram.
*/
export function computeTidyLayout(graph: FlowGraph): FlowGraph {
  const depth = new Map<string, number>();
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const node of graph.nodes) {
    depth.set(node.id, 0);
    inDegree.set(node.id, 0);
    adj.set(node.id, []);
  }

  for (const edge of graph.edges) {
    if (inDegree.has(edge.source) && inDegree.has(edge.target)) {
      adj.get(edge.source)?.push(edge.target);
      inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const node of graph.nodes) {
    if ((inDegree.get(node.id) ?? 0) === 0) {
      queue.push(node.id);
    }
  }

  while (queue.length > 0) {
    const curr = queue.shift() as string;
    const currDepth = depth.get(curr) ?? 0;
    for (const next of adj.get(curr) ?? []) {
      depth.set(next, Math.max(depth.get(next) ?? 0, currDepth + 1));
      const deg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) {
        queue.push(next);
      }
    }
  }

  const columns = new Map<number, FlowNode[]>();
  for (const node of graph.nodes) {
    const col = depth.get(node.id) ?? 0;
    const list = columns.get(col) ?? [];
    list.push(node);
    columns.set(col, list);
  }

  const posMap = new Map<string, { x: number; y: number }>();
  for (const [col, nodes] of columns.entries()) {
    nodes.sort((a, b) => a.y - b.y || a.id.localeCompare(b.id));
    nodes.forEach((node, rowIdx) => {
      posMap.set(node.id, {
        x: Math.round((72 + col * 328) / 8) * 8,
        y: Math.round((88 + rowIdx * 224) / 8) * 8,
      });
    });
  }

  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const nextPos = posMap.get(node.id);
      return nextPos ? { ...node, x: nextPos.x, y: nextPos.y } : node;
    }),
  };
}

export function previewSpecClient(folderName: string, graph: FlowGraph, prevHash?: string): CompiledSpec {
  const lintIssues = lintGraphClient(graph);
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const lines = [
    `# Axonweft Specification: ${folderName}`,
    '',
    `Schema Version: \`${graph.schemaVersion}\` | Nodes: ${graph.nodes.length} | Edges: ${graph.edges.length}`,
    '',
    '## Execution Steps',
    '',
  ];
  graph.nodes.forEach((node, idx) => {
    const tagLabel = node.tag.trim() || 'NODE';
    lines.push(`### ${idx + 1}. ${node.title} [\`${tagLabel}\` / \`${node.id}\`]`);
    const inputs = getNodeInputs(node);
    const outputs = getNodeOutputs(node);
    if (inputs.length > 0) {
      lines.push(`- Inputs: ${inputs.map((p) => `\`${p.label}\``).join(', ')}`);
    }
    if (outputs.length > 0) {
      lines.push(`- Outputs: ${outputs.map((p) => `\`${p.label}\``).join(', ')}`);
    }
    const allFiles: string[] = [];
    if (node.file && node.file.trim()) allFiles.push(node.file.trim());
    for (const file of node.files ?? []) {
      const trimmed = file.trim();
      if (trimmed && !allFiles.includes(trimmed)) allFiles.push(trimmed);
    }
    if (allFiles.length > 0) {
      lines.push(`- Files: ${allFiles.map((f) => `\`${f}\``).join(', ')}`);
    }
    if (node.notes && node.notes.trim()) {
      lines.push(`- Notes: ${node.notes.trim()}`);
    }
    if (node.verifyCommand && node.verifyCommand.trim()) {
      lines.push(`- Verify Command: \`${node.verifyCommand.trim()}\``);
    }
    if (node.provider) lines.push(`- Backend Route: \`${node.provider}\`${node.model ? ` / \`${node.model}\`` : ''}`);

    const outgoing = graph.edges
      .filter((e) => e.source === node.id)
      .map((e) => {
        const srcLabel = outputs.find((p) => p.id === e.sourcePort)?.label ?? e.sourcePort;
        const target = nodeMap.get(e.target);
        const targetTitle = target?.title ?? e.target;
        const targetIns = target ? getNodeInputs(target) : [];
        const targetSuffix =
          targetIns.length > 1
            ? ` (\`${targetIns.find((p) => p.id === e.targetPort)?.label ?? e.targetPort}\`)`
            : '';
        return `\`${srcLabel}\` -> \`${targetTitle}\`${targetSuffix}`;
      });
    if (outgoing.length > 0) {
      lines.push(`- Transitions: ${outgoing.join(', ')}`);
    }

    lines.push('', node.contract.trim(), '');
  });
  const markdown = lines.join('\n');
  return {
    markdown,
    hash: prevHash ?? 'sha256:pending',
    estimatedTokens: Math.max(1, Math.round(markdown.length / 4)),
    lintIssues,
    orderedNodeIds: graph.nodes.map((n) => n.id),
  };
}
