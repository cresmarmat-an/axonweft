import { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  ChevronDown,
  ChevronRight,
  Cpu,
  Database,
  Download,
  FileCheck2,
  HardDrive,
  Loader2,
  Lock,
  Mic,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Terminal as MacroIcon,
  Trash2,
  Zap,
} from 'lucide-react';
import { getConnectedProviders } from '../../lib/providers';
import {
  formatIpcError,
  pickSaveAuditBundleDialog,
  tauriApi,
} from '../../lib/tauriApi';
import { warmupWhisperModel } from '../../lib/voiceRecorder';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type {
  DependencyAuditIssue,
  RoleSlotBinding,
  SystemHardwareInfo,
  TelemetrySummary,
} from '../../types/domain';

const ROLE_SLOT_NAMES = [
  { key: 'architect', label: '@slot:architect', hint: 'Planning, system design & verify escalation' },
  { key: 'coder', label: '@slot:coder', hint: 'Primary implementation stages' },
  { key: 'fast', label: '@slot:fast', hint: 'Explore subagents & quick lookups' },
  { key: 'reviewer', label: '@slot:reviewer', hint: 'Code review & adversarial Breaker' },
  { key: 'local', label: '@slot:local', hint: 'Local-only frames & Air-Gapped lock' },
];

const CURATED_MCP_CATALOG = [
  { name: 'github', desc: 'Issues, PRs & repo API', cmd: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] },
  { name: 'filesystem', desc: 'Scoped local files', cmd: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'] },
  { name: 'sqlite', desc: 'SQLite database tools', cmd: 'uvx', args: ['mcp-server-sqlite', '--db-path', './app.db'] },
  { name: 'postgres', desc: 'Read-only Postgres', cmd: 'npx', args: ['-y', '@modelcontextprotocol/server-postgres'] },
  { name: 'playwright', desc: 'Browser automation', cmd: 'npx', args: ['-y', '@playwright/mcp@latest'] },
  { name: 'fetch', desc: 'Web fetch & markdown', cmd: 'uvx', args: ['mcp-server-fetch'] },
  { name: 'memory', desc: 'Knowledge graph', cmd: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
  { name: 'sequential-thinking', desc: 'Structured reasoning', cmd: 'npx', args: ['-y', '@modelcontextprotocol/server-sequential-thinking'] },
];

const WHISPER_MODELS = [
  { id: 'Xenova/whisper-tiny.en', label: 'Whisper Tiny (English, ~41 MB, Fastest)' },
  { id: 'Xenova/whisper-base.en', label: 'Whisper Base (English, ~77 MB, Balanced)' },
  { id: 'Xenova/whisper-base', label: 'Whisper Base (Multilingual, ~77 MB)' },
  { id: 'Xenova/whisper-small.en', label: 'Whisper Small (English, ~244 MB, High Accuracy)' },
];

export function RoutingAndHardwareSection() {
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const providers = useWorkspaceStore((s) => s.providers);
  const updateGlobalConfig = useWorkspaceStore((s) => s.updateGlobalConfig);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [hardware, setHardware] = useState<SystemHardwareInfo | null>(null);
  const [pullingModel, setPullingModel] = useState<string | null>(null);
  const [pullStatus, setPullStatus] = useState<string>('');
  const [failoverDraft, setFailoverDraft] = useState('');

  const connected = getConnectedProviders(providers);
  const modelOptions: { key: string; providerId: string; model: string; label: string }[] = [];
  for (const p of connected) {
    for (const m of p.models) {
      modelOptions.push({ key: `${p.id}::${m}`, providerId: p.id, model: m, label: `${p.shortName} / ${m}` });
    }
  }

  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
      setHardware({
        cpuName: 'Desktop CPU',
        cpuCores: 8,
        totalRamGb: 16,
        gpuName: 'Local GPU',
        gpuVramGb: 8,
        recommendations: [
          {
            name: 'Qwen2.5 Coder 7B',
            ollamaTag: 'qwen2.5-coder:7b',
            role: 'Coding & Autocomplete',
            minVramGb: 6,
            sizeLabel: '4.7 GB (Q4)',
            fitsHardware: true,
            reason: 'Fast local coding & tool calling',
          },
          {
            name: 'DeepSeek R1 8B',
            ollamaTag: 'deepseek-r1:8b',
            role: 'Reasoning',
            minVramGb: 6,
            sizeLabel: '4.9 GB (Q4)',
            fitsHardware: true,
            reason: 'Strong step-by-step planning',
          },
        ],
      });
      return;
    }
    void tauriApi.getSystemHardwareInfo().then(setHardware).catch(() => {});
    let unlisten: (() => void) | null = null;
    void tauriApi
      .onLocalModelPullProgress((ev) => {
        setPullStatus(`${ev.model}: ${ev.status}${ev.percent != null ? ` (${Math.round(ev.percent)}%)` : ''}`);
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, []);

  const routing = globalConfig?.routing ?? {
    roleSlots: {},
    failoverChain: [],
    autoFailoverOnQuota: false,
    autoRouteExploreToFast: false,
    smartVerifyEscalation: false,
  };

  const setRoleSlot = (slotKey: string, val: string) => {
    const nextSlots = { ...routing.roleSlots };
    if (!val) {
      delete nextSlots[slotKey];
    } else {
      const [providerId, ...rest] = val.split('::');
      nextSlots[slotKey] = { providerId, model: rest.join('::') };
    }
    void updateGlobalConfig({ routing: { ...routing, roleSlots: nextSlots } });
  };

  const addFailoverCandidate = () => {
    if (!failoverDraft) return;
    const [providerId, ...rest] = failoverDraft.split('::');
    const binding: RoleSlotBinding = { providerId, model: rest.join('::') };
    if (
      routing.failoverChain.some(
        (f) => f.providerId === binding.providerId && f.model === binding.model
      )
    ) {
      return;
    }
    void updateGlobalConfig({
      routing: { ...routing, failoverChain: [...routing.failoverChain, binding] },
    });
    setFailoverDraft('');
  };

  return (
    <div className="space-y-4 pt-2 text-xs">
      <div className="rounded-2xl glass-card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
              <Zap size={13} className="text-[var(--accent)]" />
              <span>Model-Agnostic Role Slots &amp; Quota Failover</span>
            </div>
            <div className="text-[11px] text-[var(--muted-foreground)]">
              Bind portable Canvas slots (@slot:architect, @slot:coder, etc.) and automatic quota fallback chains.
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          {ROLE_SLOT_NAMES.map((slot) => {
            const cur = routing.roleSlots[slot.key];
            const curVal = cur ? `${cur.providerId}::${cur.model}` : '';
            return (
              <div
                key={slot.key}
                className="grid grid-cols-1 sm:grid-cols-[170px_1fr] items-center gap-2 rounded-xl glass-neu-slot px-3 py-2"
              >
                <div>
                  <div className="font-mono text-[11px] text-[var(--accent)]">{slot.label}</div>
                  <div className="text-[10px] text-[var(--muted-foreground)]">{slot.hint}</div>
                </div>
                <select
                  value={curVal}
                  onChange={(ev) => setRoleSlot(slot.key, ev.target.value)}
                  className="h-7 px-2.5 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
                >
                  <option value="">Inherit Active Model</option>
                  {modelOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>

        <div className="space-y-2 pt-1">
          <div className="flex flex-wrap gap-3 text-[11px] text-[var(--muted-foreground)]">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={routing.autoFailoverOnQuota}
                onChange={(ev) =>
                  void updateGlobalConfig({
                    routing: { ...routing, autoFailoverOnQuota: ev.target.checked },
                  })
                }
              />
              <span>Auto-Failover on Quota/429</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={routing.autoRouteExploreToFast}
                onChange={(ev) =>
                  void updateGlobalConfig({
                    routing: { ...routing, autoRouteExploreToFast: ev.target.checked },
                  })
                }
              />
              <span>Route Explore subagents to @slot:fast</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={routing.smartVerifyEscalation}
                onChange={(ev) =>
                  void updateGlobalConfig({
                    routing: { ...routing, smartVerifyEscalation: ev.target.checked },
                  })
                }
              />
              <span>Escalate Verify retries to @slot:architect</span>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              value={failoverDraft}
              onChange={(ev) => setFailoverDraft(ev.target.value)}
              className="flex-1 h-7 px-2.5 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
            >
              <option value="">Add failover backup model...</option>
              {modelOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!failoverDraft}
              onClick={addFailoverCandidate}
              className="h-7 px-2.5 rounded-lg glass-pill text-[11px] disabled:opacity-40"
            >
              + Add Failover
            </button>
          </div>

          {routing.failoverChain.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {routing.failoverChain.map((item, idx) => (
                <span
                  key={`${item.providerId}-${item.model}-${idx}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg glass-well font-mono text-[11px]"
                >
                  <span>
                    {idx + 1}. {item.providerId}/{item.model}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void updateGlobalConfig({
                        routing: {
                          ...routing,
                          failoverChain: routing.failoverChain.filter((_, i) => i !== idx),
                        },
                      })
                    }
                    className="text-[var(--muted-foreground)] hover:text-[var(--error)]"
                  >
                    <Trash2 size={10} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-2xl glass-card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
              <HardDrive size={13} className="text-[var(--accent)]" />
              <span>Hardware-Aware Local AI Model Manager</span>
            </div>
            {hardware && (
              <div className="font-mono text-[11px] text-[var(--muted-foreground)] mt-0.5">
                {hardware.cpuName} ({hardware.cpuCores} cores) / {hardware.totalRamGb.toFixed(1)} GB RAM
                {hardware.gpuName
                  ? ` / ${hardware.gpuName}${hardware.gpuVramGb ? ` (${hardware.gpuVramGb.toFixed(1)} GB VRAM)` : ''}`
                  : ''}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => void tauriApi.getSystemHardwareInfo().then(setHardware).catch(() => {})}
            className="h-7 px-2.5 rounded-lg glass-pill text-[11px] flex items-center gap-1"
          >
            <RefreshCw size={11} /> Detect
          </button>
        </div>

        {pullStatus && (
          <div className="px-3 py-1.5 rounded-lg glass-well font-mono text-[11px] text-[var(--accent)]">
            {pullStatus}
          </div>
        )}

        {hardware && hardware.recommendations.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {hardware.recommendations.map((rec) => (
              <div key={rec.ollamaTag} className="rounded-xl glass-neu-slot p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--foreground)] truncate">{rec.name}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] shrink-0 ${
                      rec.fitsHardware
                        ? 'bg-success/15 text-[var(--success)]'
                        : 'bg-warning/15 text-[var(--warning)]'
                    }`}
                  >
                    {rec.fitsHardware ? 'Fits' : `Needs ${rec.minVramGb}GB`}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--muted-foreground)]">
                  {rec.role} / {rec.sizeLabel} / {rec.reason}
                </div>
                <div className="flex items-center justify-between pt-0.5">
                  <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                    {rec.ollamaTag}
                  </span>
                  <button
                    type="button"
                    disabled={pullingModel !== null}
                    onClick={async () => {
                      setPullingModel(rec.ollamaTag);
                      setPullStatus(`Pulling ${rec.ollamaTag}...`);
                      try {
                        const msg = await tauriApi.pullLocalAiModel(
                          globalConfig?.localAiBackend || 'ollama',
                          rec.ollamaTag,
                          globalConfig?.localAiBaseUrl
                        );
                        setPullStatus(msg);
                        showToast(`Local model ${rec.ollamaTag} ready`, 'success');
                      } catch (err) {
                        setPullStatus(formatIpcError(err));
                        showToast(formatIpcError(err), 'error');
                      } finally {
                        setPullingModel(null);
                      }
                    }}
                    className="h-6 px-2.5 rounded-lg glass-pill text-[11px] flex items-center gap-1 disabled:opacity-40"
                  >
                    {pullingModel === rec.ollamaTag ? (
                      <Loader2 size={10} className="animate-spin" />
                    ) : (
                      <Download size={10} />
                    )}
                    <span>Pull / Load</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="rounded-xl glass-well p-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
              <Cpu size={12} className="text-[var(--accent)]" />
              <span>Zero-Cost Local Ghost Autocomplete (Editor Tab-Complete)</span>
            </div>
            <div className="text-[11px] text-[var(--muted-foreground)]">
              Uses your local Ollama / LM Studio server for fast inline completions with zero API fees.
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={globalConfig?.localAutocompleteModel ?? ''}
              onChange={(ev) =>
                void updateGlobalConfig({ localAutocompleteModel: ev.target.value })
              }
              placeholder="qwen2.5-coder:1.5b"
              className="w-40 h-7 px-2.5 rounded-lg glass-card font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
            />
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={Boolean(globalConfig?.localAutocompleteEnabled)}
                onChange={(ev) =>
                  void updateGlobalConfig({ localAutocompleteEnabled: ev.target.checked })
                }
              />
              <span>Enabled</span>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PrivacyAuditTelemetrySection() {
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const updateGlobalConfig = useWorkspaceStore((s) => s.updateGlobalConfig);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [telemetry, setTelemetry] = useState<TelemetrySummary | null>(null);
  const [auditIssues, setAuditIssues] = useState<DependencyAuditIssue[] | null>(null);
  const [auditing, setAuditing] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
    void tauriApi.getUsageTelemetry().then(setTelemetry).catch(() => {});
  }, []);

  const privacy = globalConfig?.privacy ?? {
    scrubOutboundSecrets: false,
    customScrubPatterns: [],
    airGappedMode: false,
  };

  return (
    <div className="space-y-4 pt-2 text-xs">
      <div className="rounded-2xl glass-card p-4 space-y-3">
        <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
          <Lock size={13} className="text-[var(--accent)]" />
          <span>Privacy Scrubber &amp; Air-Gapped Offline Lock</span>
        </div>
        <label className="flex items-start justify-between gap-3 rounded-xl glass-well p-3 cursor-pointer">
          <div>
            <div className="font-medium text-[var(--foreground)]">Outbound Secret &amp; PII Scrubber Proxy</div>
            <div className="text-[11px] text-[var(--muted-foreground)]">
              Replaces API keys, AWS/GitHub/OpenAI tokens, JWTs, private keys, and emails with reversible placeholders before prompts leave your machine.
            </div>
          </div>
          <input
            type="checkbox"
            checked={privacy.scrubOutboundSecrets}
            onChange={(ev) =>
              void updateGlobalConfig({
                privacy: { ...privacy, scrubOutboundSecrets: ev.target.checked },
              })
            }
          />
        </label>

        <label className="flex items-start justify-between gap-3 rounded-xl glass-well p-3 cursor-pointer">
          <div>
            <div className="font-medium text-[var(--foreground)]">Air-Gapped Offline Lock (Local Models Only)</div>
            <div className="text-[11px] text-[var(--muted-foreground)]">
              Blocks all cloud providers (Claude, Codex, Direct API, external endpoints) and restricts execution strictly to Local AI.
            </div>
          </div>
          <input
            type="checkbox"
            checked={privacy.airGappedMode}
            onChange={(ev) =>
              void updateGlobalConfig({
                privacy: { ...privacy, airGappedMode: ev.target.checked },
              })
            }
          />
        </label>
      </div>

      <div className="rounded-2xl glass-card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
            <Activity size={13} className="text-[var(--accent)]" />
            <span>Spend &amp; Performance Telemetry</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={auditing || !rootPath}
              title={rootPath ? 'Audit Cargo.toml, package.json, and requirements.txt' : 'Open a project folder to audit dependencies'}
              onClick={async () => {
                if (!rootPath) return;
                setAuditing(true);
                try {
                  const res = await tauriApi.auditDependencies(rootPath);
                  setAuditIssues(res);
                  showToast(`Dependency audit found ${res.length} advisory note(s)`, 'info');
                } catch (err) {
                  showToast(formatIpcError(err), 'error');
                } finally {
                  setAuditing(false);
                }
              }}
              className="h-7 px-2.5 rounded-lg glass-pill text-[11px] flex items-center gap-1 disabled:opacity-45"
            >
              {auditing ? <Loader2 size={11} className="animate-spin" /> : <ShieldAlert size={11} />}
              <span>Audit Dependencies</span>
            </button>
            <button
              type="button"
              disabled={!rootPath}
              title={rootPath ? 'Export tamper-evident audit bundle JSON' : 'Open a project folder to export an audit bundle'}
              onClick={async () => {
                if (!rootPath) return;
                const dest = await pickSaveAuditBundleDialog();
                if (!dest) return;
                try {
                  const saved = await tauriApi.exportWorkspaceAuditBundle(rootPath, dest);
                  showToast(`Exported tamper-evident audit bundle to ${saved}`, 'success');
                } catch (err) {
                  showToast(formatIpcError(err), 'error');
                }
              }}
              className="h-7 px-2.5 rounded-lg glass-gem text-[11px] font-medium flex items-center gap-1 disabled:opacity-45"
            >
              <FileCheck2 size={11} />
              <span>Export Audit Bundle</span>
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-xl glass-well p-2.5">
              <div className="text-[10px] text-[var(--muted-foreground)]">Total Runs</div>
              <div className="font-mono text-sm font-semibold">{telemetry?.totalRuns ?? 0}</div>
            </div>
            <div className="rounded-xl glass-well p-2.5">
              <div className="text-[10px] text-[var(--muted-foreground)]">Total Tokens</div>
              <div className="font-mono text-sm font-semibold">
                {(telemetry?.totalTokens ?? 0).toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl glass-well p-2.5">
              <div className="text-[10px] text-[var(--muted-foreground)]">Est. Spend</div>
              <div className="font-mono text-sm font-semibold">
                ${(telemetry?.totalEstimatedCostUsd ?? 0).toFixed(4)}
              </div>
            </div>
            <div className="rounded-xl glass-well p-2.5">
              <div className="text-[10px] text-[var(--muted-foreground)]">Success Rate</div>
              <div className="font-mono text-sm font-semibold text-[var(--success)]">
                {(telemetry?.successRatePct ?? 100).toFixed(0)}%
              </div>
            </div>
          </div>
          {telemetry && telemetry.byProvider.length > 0 && (
            <div className="space-y-1">
              {telemetry.byProvider.map((p) => (
                <div
                  key={p.provider}
                  className="px-3 py-1.5 rounded-lg glass-neu-slot flex items-center justify-between font-mono text-[11px]"
                >
                  <span className="text-[var(--foreground)]">{p.provider}</span>
                  <span className="text-[var(--muted-foreground)]">
                    {p.runs} runs / {p.tokens.toLocaleString()} tok / {(p.avgDurationMs / 1000).toFixed(1)}s avg / ${p.estimatedCostUsd.toFixed(4)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {auditIssues && (
          <div className="space-y-1 pt-1">
            <div className="text-[11px] font-medium text-[var(--foreground)]">
              Supply-Chain Audit ({auditIssues.length} findings)
            </div>
            {auditIssues.length === 0 ? (
              <div className="text-[11px] text-[var(--success)] flex items-center gap-1">
                <ShieldCheck size={12} /> No suspicious wildcard or unpinned dependencies found.
              </div>
            ) : (
              auditIssues.slice(0, 12).map((iss, idx) => (
                <div
                  key={idx}
                  className="px-2.5 py-1.5 rounded-lg glass-well font-mono text-[11px] flex items-center justify-between gap-2"
                >
                  <span className="truncate">
                    [{iss.ecosystem}] {iss.package} ({iss.version}): {iss.message}
                  </span>
                  <span className="text-[var(--warning)] uppercase text-[10px] shrink-0">
                    {iss.severity}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function ExtensionsV2Section() {
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const config = useWorkspaceStore((s) => s.config);
  const updateGlobalConfig = useWorkspaceStore((s) => s.updateGlobalConfig);
  const updateProjectConfig = useWorkspaceStore((s) => s.updateProjectConfig);
  const requestComposerDraft = useWorkspaceStore((s) => s.requestComposerDraft);
  const queueTerminalCommand = useWorkspaceStore((s) => s.queueTerminalCommand);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const lspStatuses = useWorkspaceStore((s) => s.lspStatuses);
  const codeIndexStatus = useWorkspaceStore((s) => s.codeIndexStatus);
  const remoteStatus = useWorkspaceStore((s) => s.remoteStatus);
  const refreshLspStatus = useWorkspaceStore((s) => s.refreshLspStatus);
  const refreshCodeIndex = useWorkspaceStore((s) => s.refreshCodeIndex);
  const startRemoteCompanion = useWorkspaceStore((s) => s.startRemoteCompanion);
  const stopRemoteCompanion = useWorkspaceStore((s) => s.stopRemoteCompanion);

  const [showMorePro, setShowMorePro] = useState(false);
  const [remotePort, setRemotePort] = useState(
    String(globalConfig?.remoteCompanion?.port ?? 47821)
  );
  const [remoteLan, setRemoteLan] = useState(
    Boolean(globalConfig?.remoteCompanion?.allowLan)
  );
  const [indexing, setIndexing] = useState(false);
  const [warmingVoice, setWarmingVoice] = useState(false);
  const [voiceWarmStatus, setVoiceWarmStatus] = useState('');
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [tplSlash, setTplSlash] = useState('');
  const [tplTitle, setTplTitle] = useState('');
  const [tplBody, setTplBody] = useState('');
  const [macroName, setMacroName] = useState('');
  const [macroSteps, setMacroSteps] = useState('');

  const voice = globalConfig?.voice ?? {
    whisperModel: 'Xenova/whisper-tiny.en',
    pushToTalkAutoSend: false,
    readBackSummaries: false,
  };
  const webhook = globalConfig?.webhook ?? {
    enabled: false,
    url: '',
    notifyOnComplete: true,
    notifyOnQuota: true,
    notifyOnReviewGate: true,
  };
  const templates = globalConfig?.promptTemplates ?? [];
  const macros = globalConfig?.actionMacros ?? [];

  return (
    <div className="space-y-4 text-xs">
      <div className="rounded-2xl glass-card p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
            <Puzzle size={13} className="text-[var(--accent)]" />
            <span>One-Click MCP Server Catalog</span>
          </div>
          {!config && (
            <span className="text-[10px] text-[var(--muted-foreground)]">
              Open a project folder to install
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {CURATED_MCP_CATALOG.map((item) => {
            const installed = Boolean(config?.mcpServers.some((m) => m.name === item.name));
            return (
              <div
                key={item.name}
                className="px-3 py-2 rounded-xl glass-neu-slot flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="font-mono font-medium text-[var(--foreground)]">{item.name}</div>
                  <div className="text-[10px] text-[var(--muted-foreground)] truncate">
                    {item.desc}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!config || installed}
                  title={!config ? 'Open a project folder first' : `Install ${item.name} MCP server`}
                  onClick={() => {
                    if (!config) return;
                    void updateProjectConfig({
                      mcpServers: [
                        ...config.mcpServers,
                        {
                          id: `mcp-${item.name}-${Date.now().toString(36)}`,
                          name: item.name,
                          command: item.cmd,
                          args: item.args,
                          deferred: false,
                          enabled: true,
                        },
                      ],
                    });
                    showToast(`Added ${item.name} MCP server`, 'success');
                  }}
                  className="h-6 px-2.5 rounded-lg glass-pill text-[11px] shrink-0 disabled:opacity-45"
                >
                  {installed ? 'Added' : '+ Install'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="rounded-2xl glass-card p-4 space-y-3">
        <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
          <Mic size={13} className="text-[var(--accent)]" />
          <span>Voice Dictation &amp; Hands-Free Audio</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={voice.whisperModel}
            onChange={(ev) =>
              void updateGlobalConfig({ voice: { ...voice, whisperModel: ev.target.value } })
            }
            className="flex-1 min-w-[220px] h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
          >
            {WHISPER_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={warmingVoice}
            onClick={async () => {
              setWarmingVoice(true);
              try {
                await warmupWhisperModel(voice.whisperModel, (status) => setVoiceWarmStatus(status));
                setVoiceWarmStatus('Speech model cached offline and ready.');
                showToast('Whisper speech model cached offline', 'success');
              } catch (err) {
                setVoiceWarmStatus(formatIpcError(err));
              } finally {
                setWarmingVoice(false);
              }
            }}
            className="h-8 px-3 rounded-xl glass-pill text-xs flex items-center gap-1.5"
          >
            {warmingVoice ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
            <span>Pre-Download Model</span>
          </button>
        </div>
        {voiceWarmStatus && (
          <div className="font-mono text-[11px] text-[var(--accent)]">{voiceWarmStatus}</div>
        )}
        <div className="flex flex-wrap gap-4 text-[11px] text-[var(--muted-foreground)]">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={voice.pushToTalkAutoSend}
              onChange={(ev) =>
                void updateGlobalConfig({
                  voice: { ...voice, pushToTalkAutoSend: ev.target.checked },
                })
              }
            />
            <span>Auto-send voice transcript (Alt+Space / Ctrl+Shift+M)</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={voice.readBackSummaries}
              onChange={(ev) =>
                void updateGlobalConfig({
                  voice: { ...voice, readBackSummaries: ev.target.checked },
                })
              }
            />
            <span>Read back concise AI summaries aloud</span>
          </label>
        </div>
      </div>

      <div className="rounded-2xl glass-card p-4 space-y-2.5">
        <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
          <Bell size={13} className="text-[var(--accent)]" />
          <span>Away-From-Desk Webhook Alerts (Discord / Slack / JSON)</span>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="url"
            value={webhook.url}
            onChange={(ev) =>
              void updateGlobalConfig({ webhook: { ...webhook, url: ev.target.value } })
            }
            placeholder="https://discord.com/api/webhooks/... or https://hooks.slack.com/..."
            className="flex-1 h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
          />
          <button
            type="button"
            disabled={testingWebhook || !webhook.url.trim()}
            onClick={async () => {
              setTestingWebhook(true);
              try {
                await tauriApi.testWebhookConfig(webhook);
                showToast('Test webhook delivered!', 'success');
              } catch (err) {
                showToast(formatIpcError(err), 'error');
              } finally {
                setTestingWebhook(false);
              }
            }}
            className="h-8 px-3 rounded-xl glass-pill text-xs disabled:opacity-40"
          >
            {testingWebhook ? 'Sending...' : 'Test'}
          </button>
        </div>
        <div className="flex flex-wrap gap-4 text-[11px] text-[var(--muted-foreground)]">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={webhook.enabled}
              onChange={(ev) =>
                void updateGlobalConfig({ webhook: { ...webhook, enabled: ev.target.checked } })
              }
            />
            <span>Enabled</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={webhook.notifyOnComplete}
              onChange={(ev) =>
                void updateGlobalConfig({
                  webhook: { ...webhook, notifyOnComplete: ev.target.checked },
                })
              }
            />
            <span>On Complete</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={webhook.notifyOnQuota}
              onChange={(ev) =>
                void updateGlobalConfig({
                  webhook: { ...webhook, notifyOnQuota: ev.target.checked },
                })
              }
            />
            <span>On Quota Pause</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={webhook.notifyOnReviewGate}
              onChange={(ev) =>
                void updateGlobalConfig({
                  webhook: { ...webhook, notifyOnReviewGate: ev.target.checked },
                })
              }
            />
            <span>On Human Review Gate</span>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-2xl glass-card p-3.5 space-y-2">
          <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
            <MacroIcon size={12} className="text-[var(--accent)]" />
            <span>Custom Slash Prompt Templates</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              value={tplSlash}
              onChange={(ev) => setTplSlash(ev.target.value)}
              placeholder="/review-sec"
              className="h-7 px-2 rounded-lg glass-well font-mono text-[11px] focus:outline-none"
            />
            <input
              type="text"
              value={tplTitle}
              onChange={(ev) => setTplTitle(ev.target.value)}
              placeholder="Title"
              className="h-7 px-2 rounded-lg glass-well text-[11px] focus:outline-none"
            />
          </div>
          <textarea
            rows={2}
            value={tplBody}
            onChange={(ev) => setTplBody(ev.target.value)}
            placeholder="Reusable prompt template body..."
            className="w-full p-2 rounded-lg glass-well text-[11px] focus:outline-none"
          />
          <button
            type="button"
            disabled={!tplSlash.trim() || !tplBody.trim()}
            onClick={() => {
              const next = [
                ...templates,
                {
                  id: `tpl-${Date.now().toString(36)}`,
                  slashName: tplSlash.trim().replace(/^\//, ''),
                  title: tplTitle.trim() || tplSlash.trim(),
                  body: tplBody.trim(),
                },
              ];
              void updateGlobalConfig({ promptTemplates: next });
              setTplSlash('');
              setTplTitle('');
              setTplBody('');
            }}
            className="h-7 px-3 rounded-lg glass-pill text-[11px] flex items-center gap-1 disabled:opacity-40"
          >
            <Plus size={11} /> Save Template
          </button>
          <div className="space-y-1">
            {templates.map((t) => (
              <div key={t.id} className="px-2.5 py-1.5 rounded-lg glass-well flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] truncate">/{t.slashName} ({t.title})</span>
                <button
                  type="button"
                  onClick={() =>
                    void updateGlobalConfig({
                      promptTemplates: templates.filter((x) => x.id !== t.id),
                    })
                  }
                  className="text-[var(--error)]"
                >
                  <Trash2 size={10} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl glass-card p-3.5 space-y-2">
          <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
            <Play size={12} className="text-[var(--accent)]" />
            <span>Action Macros</span>
          </div>
          <input
            type="text"
            value={macroName}
            onChange={(ev) => setMacroName(ev.target.value)}
            placeholder="Macro name (e.g. Ship Check)"
            className="w-full h-7 px-2 rounded-lg glass-well text-[11px] focus:outline-none"
          />
          <textarea
            rows={2}
            value={macroSteps}
            onChange={(ev) => setMacroSteps(ev.target.value)}
            placeholder="One step per line (cmd: npm test, or chat: Review diff)"
            className="w-full p-2 rounded-lg glass-well font-mono text-[11px] focus:outline-none"
          />
          <button
            type="button"
            disabled={!macroName.trim() || !macroSteps.trim()}
            onClick={() => {
              const steps = macroSteps
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean);
              const next = [
                ...macros,
                {
                  id: `macro-${Date.now().toString(36)}`,
                  name: macroName.trim(),
                  description: `${steps.length} steps`,
                  steps,
                },
              ];
              void updateGlobalConfig({ actionMacros: next });
              setMacroName('');
              setMacroSteps('');
            }}
            className="h-7 px-3 rounded-lg glass-pill text-[11px] flex items-center gap-1 disabled:opacity-40"
          >
            <Plus size={11} /> Save Macro
          </button>
          <div className="space-y-1">
            {macros.map((m) => (
              <div key={m.id} className="px-2.5 py-1.5 rounded-lg glass-well flex items-center justify-between gap-2">
                <span className="text-[11px] truncate">{m.name} ({m.steps.length})</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      for (const st of m.steps) {
                        if (st.startsWith('cmd:')) queueTerminalCommand(st.slice(4).trim());
                        else if (st.startsWith('chat:')) requestComposerDraft(st.slice(5).trim());
                        else queueTerminalCommand(st);
                      }
                      showToast(`Ran macro "${m.name}"`, 'success');
                    }}
                    className="text-[var(--accent)] hover:underline text-[10px]"
                  >
                    Run
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void updateGlobalConfig({
                        actionMacros: macros.filter((x) => x.id !== m.id),
                      })
                    }
                    className="text-[var(--error)]"
                  >
                    <Trash2 size={10} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Collapsible Pro Desktop, Phone Control, LSP & Fast Index Section */}
      <div className="rounded-2xl glass-card p-4 space-y-3">
        <button
          type="button"
          onClick={() => setShowMorePro((v) => !v)}
          className="w-full flex items-center justify-between gap-2 text-left"
        >
          <div className="flex items-center gap-2">
            <Smartphone size={13} className="text-[var(--accent)]" />
            <div>
              <div className="font-medium text-[var(--foreground)]">
                Phone Control, Live Code Checks &amp; Smart Search
              </div>
              <div className="text-[11px] text-[var(--muted-foreground)]">
                Approve tasks from your phone, live LSP error checks, and instant local code index.
              </div>
            </div>
          </div>
          {showMorePro ? (
            <ChevronDown size={14} className="text-[var(--muted-foreground)]" />
          ) : (
            <ChevronRight size={14} className="text-[var(--muted-foreground)]" />
          )}
        </button>

        {showMorePro && (
          <div className="space-y-3 pt-1">
            {/* Remote Phone Companion */}
            <div className="rounded-xl glass-well p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <div className="font-medium text-[var(--foreground)]">
                    Phone / Remote Approval Page
                  </div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">
                    Approve edits or guide an Agent Team from your phone on the same Wi-Fi.
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    value={remotePort}
                    onChange={(ev) => setRemotePort(ev.target.value)}
                    className="w-20 h-7 px-2 rounded-lg glass-card font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
                  />
                  <label className="flex items-center gap-1 text-[11px] text-[var(--muted-foreground)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={remoteLan}
                      onChange={(ev) => setRemoteLan(ev.target.checked)}
                    />
                    <span>Wi-Fi</span>
                  </label>
                  {remoteStatus?.running ? (
                    <button
                      type="button"
                      onClick={() => void stopRemoteCompanion()}
                      className="h-7 px-3 rounded-lg bg-error/15 text-[var(--error)] text-[11px] font-medium"
                    >
                      Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        void startRemoteCompanion({
                          enabled: true,
                          port: Number(remotePort) || 47821,
                          allowLan: remoteLan,
                          token: globalConfig?.remoteCompanion?.token ?? '',
                        })
                      }
                      className="h-7 px-3 rounded-lg glass-gem text-[11px] font-medium"
                    >
                      Start
                    </button>
                  )}
                </div>
              </div>
              {remoteStatus?.running && (remoteStatus.lanUrl || remoteStatus.url) && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg glass-card font-mono text-[11px]">
                  <span className="truncate text-[var(--success)]">
                    {remoteStatus.lanUrl || remoteStatus.url}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const u = remoteStatus.lanUrl || remoteStatus.url || '';
                      void navigator.clipboard.writeText(u);
                      showToast('Copied phone control link', 'success');
                    }}
                    className="text-[var(--accent)] shrink-0"
                  >
                    Copy
                  </button>
                </div>
              )}
            </div>

            {/* Live LSP & Local Hybrid Code Index */}
            <div className="rounded-xl glass-well p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 font-medium text-[var(--foreground)]">
                  <Database size={12} className="text-[var(--accent)]" />
                  <span>Live Code Checks (LSP) &amp; Smart Search Index</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!rootPath}
                    onClick={() => void refreshLspStatus()}
                    className="h-6 px-2 rounded-lg glass-pill text-[11px] disabled:opacity-45"
                  >
                    Check LSP
                  </button>
                  <button
                    type="button"
                    disabled={!rootPath || indexing}
                    onClick={async () => {
                      setIndexing(true);
                      await refreshCodeIndex();
                      setIndexing(false);
                      showToast('Refreshed local code index', 'success');
                    }}
                    className="h-6 px-2.5 rounded-lg glass-pill text-[11px] flex items-center gap-1 disabled:opacity-45"
                  >
                    {indexing ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />}
                    <span>Index Now</span>
                  </button>
                </div>
              </div>
              {codeIndexStatus && (
                <div className="font-mono text-[11px] text-[var(--accent)]">
                  Indexed {codeIndexStatus.indexedFiles} files ({codeIndexStatus.totalChunks} code blocks)
                </div>
              )}
              <div className="flex flex-wrap gap-3 text-[11px] text-[var(--muted-foreground)]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={globalConfig?.desktop?.lspEnabled !== false}
                    onChange={(ev) =>
                      void updateGlobalConfig({
                        desktop: {
                          quickLauncherHotkey: globalConfig?.desktop?.quickLauncherHotkey ?? 'Alt+Shift+Space',
                          minimizeToTray: Boolean(globalConfig?.desktop?.minimizeToTray),
                          lspEnabled: ev.target.checked,
                          semanticIndexEnabled: globalConfig?.desktop?.semanticIndexEnabled !== false,
                          liveVoiceBargeIn: globalConfig?.desktop?.liveVoiceBargeIn !== false,
                        },
                      })
                    }
                  />
                  <span>Live LSP checks on save</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={globalConfig?.desktop?.semanticIndexEnabled !== false}
                    onChange={(ev) =>
                      void updateGlobalConfig({
                        desktop: {
                          quickLauncherHotkey: globalConfig?.desktop?.quickLauncherHotkey ?? 'Alt+Shift+Space',
                          minimizeToTray: Boolean(globalConfig?.desktop?.minimizeToTray),
                          lspEnabled: globalConfig?.desktop?.lspEnabled !== false,
                          semanticIndexEnabled: ev.target.checked,
                          liveVoiceBargeIn: globalConfig?.desktop?.liveVoiceBargeIn !== false,
                        },
                      })
                    }
                  />
                  <span>Auto smart-code context in Chat &amp; Team</span>
                </label>
              </div>
              {lspStatuses.length > 0 && (
                <div className="grid grid-cols-2 gap-1.5">
                  {lspStatuses.map((s) => (
                    <div
                      key={s.language}
                      className="px-2.5 py-1.5 rounded-lg glass-card flex items-center justify-between text-[11px]"
                    >
                      <span className="font-mono text-[var(--foreground)] capitalize">{s.language}</span>
                      <span
                        className={`font-mono text-[10px] ${
                          s.available ? 'text-[var(--success)]' : 'text-[var(--muted-foreground)]'
                        }`}
                      >
                        {s.running ? 'active' : s.available ? 'ready' : 'fallback'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
