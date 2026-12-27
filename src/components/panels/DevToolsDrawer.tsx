import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Database,
  FileWarning,
  Globe,
  History,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Send,
  ShieldCheck,
  Wrench as FixIcon,
  Trash2,
  XCircle,
} from 'lucide-react';
import { getConnectedProviders } from '../../lib/providers';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type {
  EnvCheckEntry,
  HttpPlaygroundResponse,
  MissionRecord,
  SqliteQueryResult,
  SqliteTableSummary,
  TimelineEntry,
} from '../../types/domain';

type DevTab = 'problems' | 'api' | 'sqlite' | 'env' | 'ci' | 'timeline' | 'missions';

export function DevToolsDrawer() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const files = useWorkspaceStore((s) => s.files);
  const providers = useWorkspaceStore((s) => s.providers);
  const config = useWorkspaceStore((s) => s.config);
  const diagnostics = useWorkspaceStore((s) => s.diagnostics);
  const missions = useWorkspaceStore((s) => s.missions);
  const refreshDiagnostics = useWorkspaceStore((s) => s.refreshDiagnostics);
  const refreshMissions = useWorkspaceStore((s) => s.refreshMissions);
  const openMediaOrFile = useWorkspaceStore((s) => s.openMediaOrFile);
  const requestComposerDraft = useWorkspaceStore((s) => s.requestComposerDraft);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const [tab, setTab] = useState<DevTab>('problems');
  const [loadingDiag, setLoadingDiag] = useState(false);

  /* API Playground */
  const [httpMethod, setHttpMethod] = useState('GET');
  const [httpUrl, setHttpUrl] = useState('http://127.0.0.1:5173/');
  const [httpHeaders, setHttpHeaders] = useState('Accept: application/json');
  const [httpBody, setHttpBody] = useState('');
  const [httpSending, setHttpSending] = useState(false);
  const [httpRes, setHttpRes] = useState<HttpPlaygroundResponse | null>(null);

  /* SQLite */
  const [dbPath, setDbPath] = useState('');
  const [tables, setTables] = useState<SqliteTableSummary[]>([]);
  const [sqlDraft, setSqlDraft] = useState('SELECT name FROM sqlite_master WHERE type="table";');
  const [sqlRes, setSqlRes] = useState<SqliteQueryResult | null>(null);

  /* .env Hygiene */
  const [envEntries, setEnvEntries] = useState<EnvCheckEntry[]>([]);

  /* Pre-Push CI Gate */
  const [ciRunning, setCiRunning] = useState(false);
  const [ciResult, setCiResult] = useState<{
    ok: boolean;
    steps: { label: string; command: string; ok: boolean; exitCode: number | null; output: string }[];
  } | null>(null);

  /* Non-Git Timeline */
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [timelineLabel, setTimelineLabel] = useState('');

  /* Autonomous Missions */
  const [missionTitle, setMissionTitle] = useState('');
  const [missionPrompt, setMissionPrompt] = useState('');
  const [missionVerify, setMissionVerify] = useState(config?.verifyCommand ?? '');
  const [missionWorktree, setMissionWorktree] = useState(true);
  const [missionSchedule, setMissionSchedule] = useState('manual');
  const [missionRunningId, setMissionRunningId] = useState<string | null>(null);

  const dbCandidates = files
    .filter((f) => !f.isDir && /\.(db|sqlite|sqlite3)$/i.test(f.path))
    .map((f) => f.path);

  useEffect(() => {
    if (!dbPath && dbCandidates.length > 0) setDbPath(dbCandidates[0]);
  }, [dbCandidates.length, dbPath]);

  useEffect(() => {
    if (!rootPath) return;
    if (tab === 'env') {
      void tauriApi.checkWorkspaceEnv(rootPath).then(setEnvEntries).catch(() => {});
    } else if (tab === 'timeline') {
      void tauriApi.listWorkspaceTimelineEntries(rootPath).then(setTimeline).catch(() => {});
    } else if (tab === 'missions') {
      void refreshMissions();
    }
  }, [tab, rootPath, refreshMissions]);

  const handleScanProblems = async () => {
    setLoadingDiag(true);
    await refreshDiagnostics();
    setLoadingDiag(false);
  };

  const handleSendHttp = async () => {
    if (!httpUrl.trim()) return;
    setHttpSending(true);
    try {
      const headers: Record<string, string> = {};
      for (const line of httpHeaders.split('\n')) {
        const idx = line.indexOf(':');
        if (idx > 0) headers[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
      }
      const res = await tauriApi.httpPlaygroundSend({
        method: httpMethod,
        url: httpUrl.trim(),
        headers,
        body: httpMethod !== 'GET' && httpMethod !== 'HEAD' ? httpBody : null,
      });
      setHttpRes(res);
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    } finally {
      setHttpSending(false);
    }
  };

  const handleInspectSqlite = async () => {
    if (!rootPath || !dbPath.trim()) return;
    try {
      const list = await tauriApi.sqliteInspectSchema(rootPath, dbPath.trim());
      setTables(list);
      if (list.length > 0) {
        setSqlDraft(`SELECT * FROM ${list[0].name} LIMIT 50;`);
      }
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    }
  };

  const handleRunSql = async () => {
    if (!rootPath || !dbPath.trim() || !sqlDraft.trim()) return;
    try {
      const res = await tauriApi.sqliteRunQuery(rootPath, dbPath.trim(), sqlDraft.trim());
      setSqlRes(res);
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    }
  };

  const handleRunCiGate = async () => {
    if (!rootPath) return;
    setCiRunning(true);
    try {
      const res = await tauriApi.runPrePushCiGate(rootPath);
      setCiResult(res);
      showToast(res.ok ? 'Pre-Push CI Gate passed' : 'Pre-Push CI Gate reported failures', res.ok ? 'success' : 'error');
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    } finally {
      setCiRunning(false);
    }
  };

  const handleCreateTimeline = async () => {
    if (!rootPath) return;
    try {
      const entry = await tauriApi.createWorkspaceTimelineEntry(
        rootPath,
        timelineLabel.trim() || 'Manual Checkpoint'
      );
      setTimeline((prev) => [entry, ...prev]);
      setTimelineLabel('');
      showToast(`Saved timeline checkpoint (${entry.fileCount} files)`, 'success');
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    }
  };

  const handleRestoreTimeline = async (entryId: string) => {
    if (!rootPath) return;
    try {
      const res = await tauriApi.restoreWorkspaceTimelineEntry(rootPath, entryId);
      showToast(res.summary, 'success');
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    }
  };

  const handleLaunchMission = async () => {
    if (!rootPath || !missionPrompt.trim()) return;
    const connected = getConnectedProviders(providers);
    const provider = config?.defaultProvider || connected[0]?.id || 'claude';
    const model = config?.defaultModel || connected[0]?.models[0] || '';
    const mission: MissionRecord = {
      id: `mission-${Date.now().toString(36)}`,
      title: missionTitle.trim() || missionPrompt.trim().slice(0, 36),
      prompt: missionPrompt.trim(),
      provider,
      model,
      useWorktree: missionWorktree,
      worktreeId: null,
      verifyCommand: missionVerify.trim() || null,
      maxTurns: 20,
      maxMinutes: 30,
      status: 'queued',
      summary: missionSchedule === 'manual' ? 'Launching...' : `Scheduled (${missionSchedule})`,
      schedule: missionSchedule,
      enabled: missionSchedule !== 'manual',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setMissionRunningId(mission.id);
    setMissionTitle('');
    setMissionPrompt('');
    try {
      if (missionSchedule !== 'manual') {
        await tauriApi.saveWorkspaceMission(rootPath, mission);
        await refreshMissions();
        showToast(`Saved scheduled task "${mission.title}" (${missionSchedule})`, 'success');
      } else {
        await tauriApi.launchWorkspaceMission(rootPath, mission);
        await refreshMissions();
        showToast(`Mission "${mission.title}" finished`, 'success');
      }
    } catch (err) {
      showToast(formatIpcError(err), 'error');
    } finally {
      setMissionRunningId(null);
    }
  };

  if (!rootPath) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 text-xs text-[var(--muted-foreground)]">
        Open a workspace folder to use built-in Developer Tools.
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-transparent">
      <div className="px-3 py-2 bg-white/[0.02] flex items-center gap-1 overflow-x-auto whitespace-nowrap hairline-scroll shrink-0">
        {(
          [
            { id: 'problems', label: `Problems (${diagnostics.length})`, Icon: AlertCircle },
            { id: 'api', label: 'API Client', Icon: Globe },
            { id: 'sqlite', label: 'SQLite', Icon: Database },
            { id: 'env', label: '.env Check', Icon: KeyRound },
            { id: 'ci', label: 'CI Gate', Icon: ShieldCheck },
            { id: 'timeline', label: 'Timeline', Icon: History },
            { id: 'missions', label: `Missions (${missions.length})`, Icon: Rocket },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`h-7 px-2.5 rounded-lg text-[11px] flex items-center gap-1.5 transition-all shrink-0 ${
              tab === id
                ? 'tab-pill-active font-medium'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.05]'
            }`}
          >
            <Icon size={11} strokeWidth={1.75} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-3.5 space-y-3 text-xs">
        {tab === 'problems' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--muted-foreground)]">
                Live compiler &amp; linter diagnostics (tsc, cargo check, ruff)
              </span>
              <div className="flex items-center gap-1.5">
                {diagnostics.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const summary = diagnostics
                        .slice(0, 20)
                        .map((d) => `- [${d.tool}] ${d.file}:${d.line}:${d.col} ${d.message}`)
                        .join('\n');
                      requestComposerDraft(`Fix these compiler/linter diagnostics cleanly:\n${summary}\n`);
                      openPanel('chat');
                    }}
                    className="h-7 px-2.5 rounded-lg glass-gem text-[11px] flex items-center gap-1"
                  >
                    <FixIcon size={11} /> Fix All in Chat
                  </button>
                )}
                <button
                  type="button"
                  disabled={loadingDiag}
                  onClick={() => void handleScanProblems()}
                  className="h-7 px-2.5 rounded-lg glass-pill text-[11px] flex items-center gap-1"
                >
                  {loadingDiag ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
                  <span>Scan Now</span>
                </button>
              </div>
            </div>
            {diagnostics.length === 0 ? (
              <div className="rounded-xl glass-card p-4 text-[var(--muted-foreground)]">
                No diagnostics loaded yet. Click Scan Now to run live typecheck/lint probes.
              </div>
            ) : (
              <div className="space-y-1.5">
                {diagnostics.map((d, i) => (
                  <button
                    key={`${d.file}-${d.line}-${i}`}
                    type="button"
                    onClick={() => void openMediaOrFile(d.file, true)}
                    className="w-full text-left rounded-xl glass-neu-slot p-2.5 hover:bg-white/[0.06] transition-colors flex items-start gap-2"
                  >
                    <FileWarning
                      size={13}
                      className={
                        d.severity === 'error'
                          ? 'text-[var(--error)] mt-0.5 shrink-0'
                          : 'text-[var(--warning)] mt-0.5 shrink-0'
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-[11px] text-[var(--foreground)] truncate">
                        {d.file}:{d.line}:{d.col}{' '}
                        <span className="text-[var(--muted-foreground)]">[{d.tool}]</span>
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground)] break-words">
                        {d.message}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'api' && (
          <div className="space-y-3">
            <div className="flex items-center gap-1.5">
              <select
                value={httpMethod}
                onChange={(ev) => setHttpMethod(ev.target.value)}
                className="h-8 px-2 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
              >
                {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={httpUrl}
                onChange={(ev) => setHttpUrl(ev.target.value)}
                placeholder="http://127.0.0.1:3000/api/health"
                className="flex-1 h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
              />
              <button
                type="button"
                disabled={httpSending}
                onClick={() => void handleSendHttp()}
                className="h-8 px-3.5 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5"
              >
                {httpSending ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                <span>Send</span>
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <textarea
                rows={3}
                value={httpHeaders}
                onChange={(ev) => setHttpHeaders(ev.target.value)}
                placeholder="Header: Value (one per line)"
                className="p-2.5 rounded-xl glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
              />
              <textarea
                rows={3}
                value={httpBody}
                onChange={(ev) => setHttpBody(ev.target.value)}
                placeholder='{"query": "{ health }"}'
                className="p-2.5 rounded-xl glass-well font-mono text-[11px] text-[var(--foreground)] focus:outline-none"
              />
            </div>
            {httpRes && (
              <div className="rounded-xl glass-card p-3 space-y-2">
                <div className="flex items-center justify-between font-mono text-[11px]">
                  <span
                    className={
                      httpRes.status >= 200 && httpRes.status < 400
                        ? 'text-[var(--success)] font-semibold'
                        : 'text-[var(--error)] font-semibold'
                    }
                  >
                    HTTP {httpRes.status} / {httpRes.durationMs}ms / {httpRes.contentType}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      requestComposerDraft(
                        `Analyze this HTTP ${httpMethod} ${httpUrl} response (status ${httpRes.status}):\n\`\`\`json\n${httpRes.body.slice(0, 3000)}\n\`\`\`\n`
                      );
                      openPanel('chat');
                    }}
                    className="h-6 px-2 rounded-lg glass-pill text-[11px] text-[var(--accent)]"
                  >
                    Analyze in Chat
                  </button>
                </div>
                <pre className="max-h-60 overflow-auto hairline-scroll rounded-xl glass-well p-2.5 font-mono text-[11px] whitespace-pre-wrap break-all">
                  {httpRes.body}
                </pre>
              </div>
            )}
          </div>
        )}

        {tab === 'sqlite' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={dbPath}
                onChange={(ev) => setDbPath(ev.target.value)}
                placeholder="Relative path to .db or .sqlite file..."
                className="flex-1 h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleInspectSqlite()}
                className="h-8 px-3 rounded-xl glass-pill text-xs"
              >
                Load Schema
              </button>
            </div>
            {tables.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tables.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => setSqlDraft(`SELECT * FROM ${t.name} LIMIT 50;`)}
                    className="px-2.5 py-1 rounded-lg glass-well font-mono text-[11px] text-[var(--foreground)] hover:bg-white/[0.08]"
                  >
                    {t.name} ({t.rowCount ?? '?'})
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={sqlDraft}
                onChange={(ev) => setSqlDraft(ev.target.value)}
                placeholder="Read-only SELECT / PRAGMA query..."
                className="flex-1 h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleRunSql()}
                className="h-8 px-3.5 rounded-xl glass-gem text-xs font-medium flex items-center gap-1"
              >
                <Play size={11} /> Query
              </button>
            </div>
            {sqlRes && (
              <div className="rounded-xl glass-well overflow-auto max-h-60">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="bg-white/[0.04]">
                    <tr>
                      {sqlRes.columns.map((c) => (
                        <th key={c} className="px-2.5 py-1.5 text-[var(--accent)] font-medium">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sqlRes.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-white/[0.03]">
                        {row.map((cell, ci) => (
                          <td key={ci} className="px-2.5 py-1 text-foreground/85 truncate max-w-[200px]">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === 'env' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[var(--muted-foreground)]">
                Masked `.env` vs `.env.example` hygiene check (secrets stay masked)
              </span>
              <button
                type="button"
                onClick={() =>
                  void tauriApi.checkWorkspaceEnv(rootPath).then(setEnvEntries).catch(() => {})
                }
                className="h-7 px-2.5 rounded-lg glass-pill text-[11px] flex items-center gap-1"
              >
                <RefreshCw size={11} /> Refresh
              </button>
            </div>
            {envEntries.length === 0 ? (
              <div className="rounded-xl glass-card p-4 text-[var(--muted-foreground)]">
                No `.env` or `.env.example` files found in this workspace root.
              </div>
            ) : (
              <div className="space-y-1">
                {envEntries.map((e) => (
                  <div
                    key={e.key}
                    className="px-3 py-2 rounded-xl glass-neu-slot flex items-center justify-between gap-2 font-mono text-[11px]"
                  >
                    <span className="text-[var(--foreground)]">{e.key}</span>
                    <div className="flex items-center gap-2">
                      {e.maskedValue && (
                        <span className="text-[var(--muted-foreground)]">{e.maskedValue}</span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] ${
                          e.status === 'ok'
                            ? 'bg-success/15 text-[var(--success)]'
                            : e.status === 'missing_in_env'
                              ? 'bg-error/15 text-[var(--error)]'
                              : 'bg-warning/15 text-[var(--warning)]'
                        }`}
                      >
                        {e.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'ci' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[var(--muted-foreground)]">
                Run your repo's lint, typecheck, and test suite locally before pushing.
              </span>
              <button
                type="button"
                disabled={ciRunning}
                onClick={() => void handleRunCiGate()}
                className="h-8 px-3.5 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5"
              >
                {ciRunning ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />}
                <span>Run Pre-Push CI Gate</span>
              </button>
            </div>
            {ciResult && (
              <div className="space-y-2">
                {ciResult.steps.map((s, idx) => (
                  <div key={idx} className="rounded-xl glass-card p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
                        {s.ok ? (
                          <CheckCircle2 size={13} className="text-[var(--success)]" />
                        ) : (
                          <XCircle size={13} className="text-[var(--error)]" />
                        )}
                        {s.label}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                        {s.command} (exit {s.exitCode ?? -1})
                      </span>
                    </div>
                    {!s.ok && s.output && (
                      <pre className="max-h-36 overflow-auto hairline-scroll rounded-lg glass-well p-2 font-mono text-[10px] whitespace-pre-wrap">
                        {s.output.slice(-2000)}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'timeline' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={timelineLabel}
                onChange={(ev) => setTimelineLabel(ev.target.value)}
                placeholder="Checkpoint label (works even without Git)..."
                className="flex-1 h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleCreateTimeline()}
                className="h-8 px-3.5 rounded-xl glass-gem text-xs font-medium flex items-center gap-1"
              >
                <Plus size={12} /> Snapshot Now
              </button>
            </div>
            <div className="space-y-1.5">
              {timeline.map((entry) => (
                <div
                  key={entry.id}
                  className="px-3 py-2.5 rounded-xl glass-card flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-medium text-[var(--foreground)]">{entry.label}</div>
                    <div className="font-mono text-[10px] text-[var(--muted-foreground)]">
                      {new Date(entry.timestamp).toLocaleString()} ({entry.fileCount} files)
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRestoreTimeline(entry.id)}
                    className="h-7 px-2.5 rounded-lg glass-pill text-xs flex items-center gap-1"
                  >
                    <RotateCcw size={11} /> Restore
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'missions' && (
          <div className="space-y-3">
            <div className="rounded-2xl glass-card p-3.5 space-y-2.5">
              <div className="font-medium text-[var(--foreground)]">Launch Autonomous Mission</div>
              <input
                type="text"
                value={missionTitle}
                onChange={(ev) => setMissionTitle(ev.target.value)}
                placeholder="Mission title (e.g. Migrate auth module to JWT)"
                className="w-full h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
              />
              <textarea
                rows={2}
                value={missionPrompt}
                onChange={(ev) => setMissionPrompt(ev.target.value)}
                placeholder="Describe the end-to-end goal for the agent to complete autonomously..."
                className="w-full p-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <input
                  type="text"
                  value={missionVerify}
                  onChange={(ev) => setMissionVerify(ev.target.value)}
                  placeholder="Verify command (optional)"
                  className="flex-1 min-w-[180px] h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
                />
                <select
                  value={missionSchedule}
                  onChange={(ev) => setMissionSchedule(ev.target.value)}
                  className="h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                >
                  <option value="manual">Run Now</option>
                  <option value="every:30m">Every 30m</option>
                  <option value="hourly">Every Hour</option>
                  <option value="daily:09:00">Daily 09:00</option>
                  <option value="weekdays:09:00">Weekdays 09:00</option>
                </select>
                <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={missionWorktree}
                    onChange={(ev) => setMissionWorktree(ev.target.checked)}
                  />
                  <span>Safe branch</span>
                </label>
                <button
                  type="button"
                  disabled={!missionPrompt.trim() || missionRunningId !== null}
                  onClick={() => void handleLaunchMission()}
                  className="h-8 px-3.5 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
                >
                  {missionRunningId ? <Loader2 size={12} className="animate-spin" /> : <Rocket size={12} />}
                  <span>{missionSchedule === 'manual' ? 'Run Now' : 'Save Schedule'}</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {missions.map((m) => (
                <div key={m.id} className="rounded-xl glass-card p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
                      <Clock size={12} className="text-[var(--accent)]" />
                      {m.title}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-md glass-well font-mono text-[10px]">
                        {m.status}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await tauriApi.removeWorkspaceMission(rootPath, m.id);
                          await refreshMissions();
                        }}
                        className="text-[var(--muted-foreground)] hover:text-[var(--error)]"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">{m.summary}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
