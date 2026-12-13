import type { FlowNode, NodePort } from '../types/domain';

export const MAX_NODE_PORTS = 8;

/*
    Resolve input plugs for any node, preserving explicit empty arrays while
    hydrating sensible defaults for legacy saved graphs that lack `inputs`.
*/
export function getNodeInputs(node: FlowNode): NodePort[] {
  if (Array.isArray(node.inputs)) {
    return node.inputs;
  }
  if (node.type === 'trigger') {
    return [];
  }
  return [{ id: 'in', label: 'In' }];
}

/*
    Resolve output plugs for any node, preserving explicit empty arrays while
    hydrating sensible defaults for legacy saved graphs that lack `outputs`.
*/
export function getNodeOutputs(node: FlowNode): NodePort[] {
  if (Array.isArray(node.outputs)) {
    return node.outputs;
  }
  if (node.type === 'decision') {
    return [
      { id: 'true', label: 'True' },
      { id: 'false', label: 'False' },
    ];
  }
  if (node.type === 'error' || node.type === 'constraint') {
    return [];
  }
  return [{ id: 'out', label: 'Out' }];
}

export function buildPortList(
  direction: 'in' | 'out',
  count: number,
  existing: NodePort[] = []
): NodePort[] {
  const safeCount = Math.max(0, Math.min(MAX_NODE_PORTS, Math.round(count)));
  const prefix = direction === 'in' ? 'In' : 'Out';
  const result: NodePort[] = [];
  const usedIds = new Set<string>();

  for (let i = 0; i < safeCount; i += 1) {
    const prev = existing[i];
    if (prev) {
      usedIds.add(prev.id);
      result.push({ ...prev });
    } else {
      let idx = i + 1;
      let id = safeCount === 1 && i === 0 ? direction : `${direction}-${idx}`;
      while (usedIds.has(id)) {
        idx += 1;
        id = `${direction}-${idx}`;
      }
      usedIds.add(id);
      const label = safeCount === 1 && i === 0 ? prefix : `${prefix} ${idx}`;
      result.push({ id, label });
    }
  }
  return result;
}

export function appendPort(direction: 'in' | 'out', existing: NodePort[]): NodePort[] {
  if (existing.length >= MAX_NODE_PORTS) return existing;
  const prefix = direction === 'in' ? 'In' : 'Out';
  const usedIds = new Set(existing.map((p) => p.id));
  let idx = existing.length + 1;
  let id = existing.length === 0 ? direction : `${direction}-${idx}`;
  while (usedIds.has(id)) {
    idx += 1;
    id = `${direction}-${idx}`;
  }
  const label = existing.length === 0 ? prefix : `${prefix} ${idx}`;
  return [...existing, { id, label }];
}

export function portSemanticColor(label: string, fallback?: string | null): string {
  const norm = label.trim().toLowerCase();
  if (/^(false|err|error|fail|failed|invalid|deny|denied|reject|rejected)$/.test(norm)) {
    return 'var(--error)';
  }
  if (/^(true|ok|pass|passed|valid|success|allow|allowed|done)$/.test(norm)) {
    return 'var(--success)';
  }
  if (/^(warn|warning|retry|fallback|timeout)$/.test(norm)) {
    return 'var(--warning)';
  }
  return fallback || 'var(--muted-foreground)';
}
