import type { GitFileChange } from '../types/domain';

export type RiskTier = 'high' | 'core' | 'low';

export function classifyChangeRisk(filePath: string): RiskTier {
  const lower = filePath.toLowerCase();
  if (
    /(\.test\.|\.spec\.|_test\.|^tests\/|\/tests\/|\/__tests__\/|\.md$|\.txt$|assets\/|screenshots\/)/.test(
      lower
    )
  ) {
    return 'low';
  }
  if (
    /(auth|security|token|password|secret|crypto|payment|billing|stripe|migration|schema|database|cargo\.toml|package\.json|\.env|permission|rbac)/.test(
      lower
    )
  ) {
    return 'high';
  }
  return 'core';
}

export function sortChangesRiskFirst(changes: GitFileChange[]): {
  tier: RiskTier;
  title: string;
  items: GitFileChange[];
}[] {
  const high: GitFileChange[] = [];
  const core: GitFileChange[] = [];
  const low: GitFileChange[] = [];
  for (const c of changes) {
    const tier = classifyChangeRisk(c.path);
    if (tier === 'high') high.push(c);
    else if (tier === 'low') low.push(c);
    else core.push(c);
  }
  const groups: { tier: RiskTier; title: string; items: GitFileChange[] }[] = [];
  if (high.length > 0) {
    groups.push({ tier: 'high', title: 'High Risk (Auth / Schema / Config)', items: high });
  }
  if (core.length > 0) {
    groups.push({ tier: 'core', title: 'Core Logic', items: core });
  }
  if (low.length > 0) {
    groups.push({ tier: 'low', title: 'Tests & Docs', items: low });
  }
  return groups;
}
