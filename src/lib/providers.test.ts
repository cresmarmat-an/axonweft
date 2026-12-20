import { describe, expect, it } from 'vitest';
import type { ProjectConfig, ProviderDetection } from '../types/domain';
import {
  computeConfigModelReconciliation,
  getConnectedProviders,
  resolveActiveModelSelection,
} from './providers';

function makeProvider(overrides: Partial<ProviderDetection>): ProviderDetection {
  return {
    id: 'claude',
    name: 'Claude Code CLI',
    shortName: 'Claude',
    kind: 'cli',
    installed: true,
    authenticated: true,
    enabled: true,
    binaryPath: 'claude.exe',
    version: '2.1.0',
    models: ['claude-opus-5-5', 'claude-sonnet-5-5'],
    statusDetail: 'Ready',
    supportsNativeApproval: true,
    loginCommand: 'claude auth login',
    ...overrides,
  };
}

function makeConfig(defaultProvider: string, defaultModel: string): ProjectConfig {
  return {
    schemaVersion: '1.0',
    defaultProvider,
    defaultModel,
    effort: 'High',
    approvalMode: 'default',
    executionMode: 'dag',
    perNodeRouting: true,
    antigravityTransport: 'acp',
    stripApiKeys: true,
    autoLoadRepoInstructions: true,
    syncSpecFile: true,
    preRunCheckpoint: true,
    verifyLoopEnabled: false,
    verifyCommand: '',
    verifyMaxIterations: 3,
    maxTurns: 25,
    autoCompactPct: 80,
    gitStrategy: 'commit-graph-and-spec',
    denyRules: [],
    allowRules: [],
    sessionIds: {},
    hooks: [],
    mcpServers: [],
    disabledSkills: [],
    pinnedSkills: [],
  };
}

describe('connected CLI provider model selection', () => {
  it('excludes uninstalled, unauthenticated, disabled, and model-less providers', () => {
    const list = [
      makeProvider({ id: 'claude', models: ['claude-opus-5-5'] }),
      makeProvider({ id: 'codex', authenticated: false, models: ['gpt-6.3-astra'] }),
      makeProvider({ id: 'antigravity', enabled: false, models: ['gemini-4-neon-high'] }),
      makeProvider({ id: 'custom-1', installed: false, models: ['local-model'] }),
      makeProvider({ id: 'direct_api', models: [] }),
    ];

    expect(getConnectedProviders(list).map((p) => p.id)).toEqual(['claude']);
  });

  it('reconciles legacy removed provider configs to connected antigravity', () => {
    const providers = [
      makeProvider({
        id: 'antigravity',
        name: 'Antigravity CLI',
        shortName: 'Antigravity',
        models: ['gemini-4-neon-high'],
      }),
    ];
    const legacyConfig = makeConfig('gemini', 'gemini-2.5-pro');
    expect(computeConfigModelReconciliation(providers, legacyConfig)).toEqual({
      defaultProvider: 'antigravity',
      defaultModel: 'gemini-4-neon-high',
    });
  });

  it('reconciles stale or empty models to a live model offered by a connected CLI', () => {
    const providers = [
      makeProvider({ id: 'claude', installed: false, authenticated: false, models: [] }),
      makeProvider({ id: 'codex', name: 'OpenAI Codex CLI', models: ['gpt-6.3-astra', 'gpt-6.2-sol'] }),
    ];

    const config = makeConfig('claude', '');
    expect(computeConfigModelReconciliation(providers, config)).toEqual({
      defaultProvider: 'codex',
      defaultModel: 'gpt-6.3-astra',
    });

    const staleModelConfig = makeConfig('codex', 'nonexistent-hardcoded-model');
    expect(computeConfigModelReconciliation(providers, staleModelConfig)).toEqual({
      defaultProvider: 'codex',
      defaultModel: 'gpt-6.3-astra',
    });

    const validConfig = makeConfig('codex', 'gpt-6.2-sol');
    expect(computeConfigModelReconciliation(providers, validConfig)).toBeNull();
  });

  it('returns disconnected empty selection when no CLI is connected', () => {
    const providers = [
      makeProvider({ id: 'claude', authenticated: false, models: [] }),
    ];
    const resolved = resolveActiveModelSelection(providers, makeConfig('claude', ''));
    expect(resolved.connected).toBe(false);
    expect(resolved.model).toBe('');
  });
});
