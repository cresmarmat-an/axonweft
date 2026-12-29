import { useEffect, useState } from 'react';
import {
  Database,
  Download,
  HardDrive,
  Loader2,
  Lock,
  Mic,
  Puzzle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { warmupWhisperModel } from '../../lib/voiceRecorder';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { DependencyAuditIssue, SystemHardwareInfo } from '../../types/domain';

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
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [hardware, setHardware] = useState<SystemHardwareInfo | null>(null);
  const [pullingModel, setPullingModel] = useState<string | null>(null);
  const [pullStatus, setPullStatus] = useState<string>('');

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
            role: 'Coding & Tools',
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
        setPullStatus(
          `${ev.model}: ${ev.status}${ev.percent != null ? ` (${Math.round(ev.percent)}%)` : ''}`
        );
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, []);

  return (
    <div className="space-y-4 pt-2 text-xs">
      <div className="rounded-2xl glass-card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
              <HardDrive size={13} className="text-[var(--accent)]" />
              <span>Hardware-Aware Local AI Models</span>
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
      </div>
    </div>
  );
}

export function PrivacySection() {
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const updateGlobalConfig = useWorkspaceStore((s) => s.updateGlobalConfig);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [auditIssues, setAuditIssues] = useState<DependencyAuditIssue[] | null>(null);
  const [auditing, setAuditing] = useState(false);

  const privacy = globalConfig?.privacy ?? {
    scrubOutboundSecrets: false,
    customScrubPatterns: [],
    airGappedMode: false,
  };

  return (
    <div className="space-y-4 pt-2 text-xs">
      <div className="rounded-2xl glass-card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
            <Lock size={13} className="text-[var(--accent)]" />
            <span>Privacy &amp; Dependency Safety</span>
          </div>
          <button
            type="button"
            disabled={auditing || !rootPath}
            onClick={async () => {
              if (!rootPath) return;
              setAuditing(true);
              try {
                const res = await tauriApi.auditDependencies(rootPath);
                setAuditIssues(res);
                showToast(`Dependency audit found ${res.length} note(s)`, 'info');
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
        </div>

        <label className="flex items-start justify-between gap-3 rounded-xl glass-well p-3 cursor-pointer">
          <div>
            <div className="font-medium text-[var(--foreground)]">
              Outbound Secret &amp; PII Scrubber
            </div>
            <div className="text-[11px] text-[var(--muted-foreground)]">
              Replaces API keys, tokens, JWTs, and private keys with reversible placeholders before
              prompts leave your machine.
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
            <div className="font-medium text-[var(--foreground)]">
              Air-Gapped Offline Lock (Local Models Only)
            </div>
            <div className="text-[11px] text-[var(--muted-foreground)]">
              Blocks all cloud providers and restricts execution strictly to Local AI endpoints.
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

        {auditIssues && (
          <div className="space-y-1 pt-1">
            <div className="text-[11px] font-medium text-[var(--foreground)]">
              Supply-Chain Audit ({auditIssues.length} findings)
            </div>
            {auditIssues.length === 0 ? (
              <div className="text-[11px] text-[var(--success)] flex items-center gap-1">
                <ShieldCheck size={12} /> No wildcard or unpinned dependencies found.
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

export function WorkspaceIndexSection() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const lspStatuses = useWorkspaceStore((s) => s.lspStatuses);
  const codeIndexStatus = useWorkspaceStore((s) => s.codeIndexStatus);
  const refreshLspStatus = useWorkspaceStore((s) => s.refreshLspStatus);
  const refreshCodeIndex = useWorkspaceStore((s) => s.refreshCodeIndex);
  const [indexing, setIndexing] = useState(false);

  return (
    <div className="rounded-2xl glass-card p-4 space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
          <Database size={13} className="text-[var(--accent)]" />
          <span>Local Code Index &amp; Language Servers</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!rootPath || indexing}
            onClick={async () => {
              setIndexing(true);
              await refreshCodeIndex();
              setIndexing(false);
            }}
            className="h-7 px-2.5 rounded-lg glass-pill text-[11px] flex items-center gap-1 disabled:opacity-45"
          >
            {indexing ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
            <span>Re-Index</span>
          </button>
          <button
            type="button"
            disabled={!rootPath}
            onClick={() => void refreshLspStatus()}
            className="h-7 px-2.5 rounded-lg glass-pill text-[11px] disabled:opacity-45"
          >
            Check LSP
          </button>
        </div>
      </div>

      {codeIndexStatus && (
        <div className="font-mono text-[11px] text-[var(--muted-foreground)]">
          Indexed {codeIndexStatus.indexedFiles} files ({codeIndexStatus.totalChunks} code chunks)
        </div>
      )}

      {lspStatuses.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {lspStatuses.map((s) => (
            <div
              key={s.language}
              className="px-2.5 py-1.5 rounded-lg glass-well flex items-center justify-between gap-2"
            >
              <span className="font-medium text-[var(--foreground)]">{s.language}</span>
              <span
                className={`font-mono text-[10px] ${
                  s.available ? 'text-[var(--success)]' : 'text-[var(--muted-foreground)]'
                }`}
              >
                {s.available ? s.binary : 'not installed'}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ExtensionsAndVoiceSection() {
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const config = useWorkspaceStore((s) => s.config);
  const updateGlobalConfig = useWorkspaceStore((s) => s.updateGlobalConfig);
  const updateProjectConfig = useWorkspaceStore((s) => s.updateProjectConfig);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [warmingVoice, setWarmingVoice] = useState(false);
  const [voiceWarmStatus, setVoiceWarmStatus] = useState('');

  const voice = globalConfig?.voice ?? {
    whisperModel: 'Xenova/whisper-tiny.en',
    pushToTalkAutoSend: false,
    readBackSummaries: false,
  };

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
              Open a folder to install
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
          <span>Voice Dictation Model (Offline Whisper)</span>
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
            <span>Pre-Download</span>
          </button>
        </div>
        {voiceWarmStatus && (
          <div className="font-mono text-[11px] text-[var(--accent)]">{voiceWarmStatus}</div>
        )}
        <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-[var(--muted-foreground)]">
          <input
            type="checkbox"
            checked={voice.pushToTalkAutoSend}
            onChange={(ev) =>
              void updateGlobalConfig({
                voice: { ...voice, pushToTalkAutoSend: ev.target.checked },
              })
            }
          />
          <span>Auto-send voice transcript after stopping recording</span>
        </label>
      </div>
    </div>
  );
}
