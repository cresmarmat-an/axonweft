import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  FileCode2,
  Globe,
  Layers,
  Lightbulb,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { MarkdownView } from '../ui/MarkdownView';

export function MemoryPanel() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const memory = useWorkspaceStore((s) => s.projectMemory);
  const personalMemory = useWorkspaceStore((s) => s.personalMemory);
  const pinnedDocs = useWorkspaceStore((s) => s.pinnedDocs);
  const pinnedFacts = useWorkspaceStore((s) => s.pinnedFacts);
  const refreshPinnedFacts = useWorkspaceStore((s) => s.refreshPinnedFacts);
  const addPinnedFact = useWorkspaceStore((s) => s.addPinnedFact);
  const verifyPinnedFact = useWorkspaceStore((s) => s.verifyPinnedFact);
  const removePinnedFact = useWorkspaceStore((s) => s.removePinnedFact);
  const refreshPersonalMemory = useWorkspaceStore((s) => s.refreshPersonalMemory);
  const savePersonalMemory = useWorkspaceStore((s) => s.savePersonalMemory);
  const refreshPinnedDocs = useWorkspaceStore((s) => s.refreshPinnedDocs);
  const toggleSessionDocTag = useWorkspaceStore((s) => s.toggleSessionDocTag);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const saveProjectMemory = useWorkspaceStore((s) => s.saveProjectMemory);
  const refreshProjectMemory = useWorkspaceStore((s) => s.refreshProjectMemory);
  const addMemoryTask = useWorkspaceStore((s) => s.addMemoryTask);
  const toggleMemoryTaskDone = useWorkspaceStore((s) => s.toggleMemoryTaskDone);
  const cycleMemoryTaskStatus = useWorkspaceStore((s) => s.cycleMemoryTaskStatus);
  const markAllMemoryTasksDone = useWorkspaceStore((s) => s.markAllMemoryTasksDone);
  const clearCompletedMemoryTasks = useWorkspaceStore((s) => s.clearCompletedMemoryTasks);
  const deleteMemoryTask = useWorkspaceStore((s) => s.deleteMemoryTask);
  const addMemoryDecision = useWorkspaceStore((s) => s.addMemoryDecision);
  const openMediaOrFile = useWorkspaceStore((s) => s.openMediaOrFile);

  const [memTab, setMemTab] = useState<'project' | 'personal' | 'docs'>('project');
  const [overviewDraft, setOverviewDraft] = useState(memory?.overview ?? '');
  const [editingOverview, setEditingOverview] = useState(false);
  const [newRule, setNewRule] = useState('');
  const [newTask, setNewTask] = useState('');
  const [newDecision, setNewDecision] = useState('');
  const [newRationale, setNewRationale] = useState('');
  const [saving, setSaving] = useState(false);

  const [pmStyle, setPmStyle] = useState('');
  const [pmCommit, setPmCommit] = useState('');
  const [pmStack, setPmStack] = useState('');
  const [pmRules, setPmRules] = useState('');

  const [docUrlDraft, setDocUrlDraft] = useState('');
  const [docTitleDraft, setDocTitleDraft] = useState('');
  const [pinningDoc, setPinningDoc] = useState(false);
  const [factStatement, setFactStatement] = useState('');
  const [factFiles, setFactFiles] = useState('');

  useEffect(() => {
    void refreshPersonalMemory();
    void refreshPinnedDocs();
    void refreshPinnedFacts();
  }, [refreshPersonalMemory, refreshPinnedDocs, refreshPinnedFacts, rootPath]);

  useEffect(() => {
    if (!personalMemory) return;
    setPmStyle(personalMemory.codingStyle ?? '');
    setPmCommit(personalMemory.commitConventions ?? '');
    setPmStack((personalMemory.preferredStack ?? []).join(', '));
    setPmRules((personalMemory.globalRules ?? []).join('\n'));
  }, [personalMemory]);

  useEffect(() => {
    if (!editingOverview) {
      setOverviewDraft(memory?.overview ?? '');
    }
  }, [memory?.overview, editingOverview]);

  if (!memory) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-6 text-xs text-[var(--muted-foreground)] bg-transparent">
        Open a project folder to inspect and edit its shared Project Memory.
      </div>
    );
  }

  const handleSaveOverview = async () => {
    setSaving(true);
    await saveProjectMemory({ ...memory, overview: overviewDraft });
    setSaving(false);
    setEditingOverview(false);
  };

  const handleAddRule = async () => {
    const clean = newRule.trim();
    if (!clean) return;
    setNewRule('');
    await saveProjectMemory({
      ...memory,
      conventions: [...memory.conventions, clean],
    });
  };

  const handleRemoveRule = async (idx: number) => {
    await saveProjectMemory({
      ...memory,
      conventions: memory.conventions.filter((_, i) => i !== idx),
    });
  };

  const handleAddTask = async () => {
    const clean = newTask.trim();
    if (!clean) return;
    setNewTask('');
    await addMemoryTask(clean);
  };

  const handleAddDecision = async () => {
    const clean = newDecision.trim();
    if (!clean) return;
    setNewDecision('');
    setNewRationale('');
    await addMemoryDecision(clean, newRationale);
  };

  const handleRemoveDecision = async (id: string) => {
    await saveProjectMemory({
      ...memory,
      decisions: memory.decisions.filter((d) => d.id !== id),
    });
  };

  const completedTasks = memory.tasks.filter((t) => t.status === 'done').length;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-transparent overflow-hidden">
      <div className="h-10 px-3.5 bg-white/[0.02] shadow-[0_6px_16px_-10px_rgba(0,2,12,0.55)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 rounded-lg glass-well p-0.5">
          {(
            [
              { id: 'project', label: `Project (${completedTasks}/${memory.tasks.length})`, Icon: Layers },
              { id: 'personal', label: 'Personal', Icon: User },
              { id: 'docs', label: `@docs (${pinnedDocs.length})`, Icon: BookOpen },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setMemTab(id)}
              className={`h-6 px-2.5 rounded-md text-[11px] flex items-center gap-1.5 transition-all ${
                memTab === id
                  ? 'glass-pill text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Icon size={11} strokeWidth={1.75} />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          title="Reload memory from disk"
          onClick={() => {
            void refreshProjectMemory();
            void refreshPersonalMemory();
            void refreshPinnedDocs();
          }}
          className="h-6 px-2.5 rounded-lg glass-pill text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1 shrink-0"
        >
          <RefreshCw size={11} strokeWidth={1.75} />
          <span>Sync</span>
        </button>
      </div>

      {memTab === 'personal' ? (
        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-4 space-y-4 text-xs">
          <div className="rounded-2xl glass-card p-4 space-y-3">
            <div>
              <div className="font-medium text-[var(--foreground)]">Personal Memory (Cross-Project)</div>
              <div className="text-[11px] text-[var(--muted-foreground)]">
                Saved globally in ~/.axonweft/personal_memory.json and injected into every project you open.
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-[var(--muted-foreground)]">Coding Style &amp; Preferences</label>
              <textarea
                rows={3}
                value={pmStyle}
                onChange={(ev) => setPmStyle(ev.target.value)}
                placeholder="e.g. Prefer clean modular TypeScript, strict error handling, concise naming..."
                className="w-full p-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--muted-foreground)]">Preferred Stack (comma-separated)</label>
                <input
                  type="text"
                  value={pmStack}
                  onChange={(ev) => setPmStack(ev.target.value)}
                  placeholder="TypeScript, React, Rust, Tailwind"
                  className="w-full h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--muted-foreground)]">Commit Conventions</label>
                <input
                  type="text"
                  value={pmCommit}
                  onChange={(ev) => setPmCommit(ev.target.value)}
                  placeholder="Conventional Commits (feat:, fix:, chore:)"
                  className="w-full h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-[var(--muted-foreground)]">Global Rules (one per line)</label>
              <textarea
                rows={4}
                value={pmRules}
                onChange={(ev) => setPmRules(ev.target.value)}
                placeholder="Never commit secrets&#10;Always run tests before declaring done"
                className="w-full p-2.5 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  void savePersonalMemory({
                    codingStyle: pmStyle,
                    commitConventions: pmCommit,
                    preferredStack: pmStack
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                    globalRules: pmRules
                      .split('\n')
                      .map((s) => s.trim())
                      .filter(Boolean),
                    updatedAt: new Date().toISOString(),
                  })
                }
                className="h-8 px-4 rounded-xl glass-gem text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Save size={12} /> Save Personal Memory
              </button>
            </div>
          </div>
        </div>
      ) : memTab === 'docs' ? (
        <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-4 space-y-4 text-xs">
          <div className="rounded-2xl glass-card p-4 space-y-2.5">
            <div className="font-medium text-[var(--foreground)] flex items-center gap-1.5">
              <Globe size={13} className="text-[var(--accent)]" />
              <span>Pin Live Documentation URL (@docs)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px_auto] gap-2">
              <input
                type="text"
                value={docUrlDraft}
                onChange={(ev) => setDocUrlDraft(ev.target.value)}
                placeholder="https://docs.rs/... or https://react.dev/..."
                className="h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
              />
              <input
                type="text"
                value={docTitleDraft}
                onChange={(ev) => setDocTitleDraft(ev.target.value)}
                placeholder="Short title (optional)"
                className="h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
              />
              <button
                type="button"
                disabled={pinningDoc || !docUrlDraft.trim() || !rootPath}
                onClick={async () => {
                  if (!rootPath || !docUrlDraft.trim()) return;
                  setPinningDoc(true);
                  try {
                    await tauriApi.addPinnedDoc(rootPath, docUrlDraft.trim(), docTitleDraft.trim() || null);
                    setDocUrlDraft('');
                    setDocTitleDraft('');
                    await refreshPinnedDocs();
                    showToast('Fetched & pinned doc locally for @docs', 'success');
                  } catch (err) {
                    showToast(formatIpcError(err), 'error');
                  } finally {
                    setPinningDoc(false);
                  }
                }}
                className="h-8 px-3.5 rounded-xl glass-gem text-xs font-medium inline-flex items-center gap-1 disabled:opacity-40"
              >
                {pinningDoc ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                <span>Pin Doc</span>
              </button>
            </div>
          </div>
          <div className="space-y-2">
            {pinnedDocs.map((doc) => (
              <div key={doc.id} className="rounded-xl glass-card p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--foreground)] truncate">{doc.title}</div>
                    <div className="font-mono text-[10px] text-[var(--muted-foreground)] truncate">
                      {doc.url} ({(doc.byteSize / 1024).toFixed(1)} KB)
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        toggleSessionDocTag(doc.id);
                        showToast(`Toggled @${doc.title} in active Chat`, 'info');
                      }}
                      className="h-6 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--accent)]"
                    >
                      Tag in Chat
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!rootPath) return;
                        await tauriApi.removePinnedDoc(rootPath, doc.id);
                        await refreshPinnedDocs();
                      }}
                      className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)]"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
                <div className="text-[11px] text-[var(--muted-foreground)] line-clamp-2">
                  {doc.excerpt}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
      <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-4 space-y-4">
        <section className="rounded-2xl glass-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-medium text-[var(--foreground)] flex items-center gap-1.5">
              <Pin size={12} strokeWidth={1.75} className="text-[var(--accent)]" />
              <span>Pinned Facts &amp; Invariants ({pinnedFacts.length})</span>
            </div>
            <span className="text-[11px] text-[var(--muted-foreground)]">
              Never truncated, auto-checked against linked files
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px_auto] gap-2">
            <input
              type="text"
              value={factStatement}
              onChange={(ev) => setFactStatement(ev.target.value)}
              placeholder="e.g. All payment mutations must check idempotency key first"
              className="h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
            />
            <input
              type="text"
              value={factFiles}
              onChange={(ev) => setFactFiles(ev.target.value)}
              placeholder="Linked files (comma-separated)"
              className="h-8 px-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] focus:outline-none"
            />
            <button
              type="button"
              disabled={!factStatement.trim()}
              onClick={async () => {
                if (!factStatement.trim()) return;
                const linked = factFiles
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
                await addPinnedFact(factStatement.trim(), 'architecture', linked);
                setFactStatement('');
                setFactFiles('');
              }}
              className="h-8 px-3 rounded-xl glass-gem text-xs font-medium inline-flex items-center gap-1 disabled:opacity-40"
            >
              <Plus size={12} />
              <span>Pin</span>
            </button>
          </div>
          {pinnedFacts.length > 0 && (
            <div className="space-y-1.5">
              {pinnedFacts.map((fact) => (
                <div
                  key={fact.id}
                  className="rounded-xl glass-well px-3 py-2 flex items-start justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[var(--foreground)]">{fact.statement}</span>
                      {fact.stale && (
                        <span
                          title={fact.staleReason ?? 'Linked file modified'}
                          className="px-1.5 py-0.5 rounded bg-warning/20 text-[var(--warning)] font-mono text-[10px] inline-flex items-center gap-1"
                        >
                          <AlertTriangle size={10} />
                          <span>Stale</span>
                        </span>
                      )}
                    </div>
                    {fact.linkedFiles.length > 0 && (
                      <div className="font-mono text-[10.5px] text-[var(--muted-foreground)]">
                        {fact.linkedFiles.join(', ')}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {fact.stale && (
                      <button
                        type="button"
                        onClick={() => void verifyPinnedFact(fact.id)}
                        className="h-6 px-2 rounded-lg glass-pill text-[10.5px] text-[var(--success)]"
                      >
                        Verify
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void removePinnedFact(fact.id)}
                      className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)]"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl glass-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-medium text-[var(--foreground)] flex items-center gap-1.5">
              <Layers size={12} strokeWidth={1.75} className="text-[var(--accent)]" />
              <span>Project Overview &amp; Goals</span>
            </div>
            {editingOverview ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveOverview()}
                  className="h-6 px-2.5 rounded-lg glass-gem text-[11px] font-medium inline-flex items-center gap-1"
                >
                  <Save size={11} strokeWidth={1.75} />
                  <span>{saving ? 'Saving...' : 'Save'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOverviewDraft(memory.overview);
                    setEditingOverview(false);
                  }}
                  className="h-6 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingOverview(true)}
                className="h-6 px-2.5 rounded-lg glass-pill text-[11px] text-[var(--foreground)]"
              >
                Edit (.md)
              </button>
            )}
          </div>

          {editingOverview ? (
            <textarea
              rows={5}
              value={overviewDraft}
              onChange={(ev) => setOverviewDraft(ev.target.value)}
              placeholder="Summarize project architecture, key goals, stack, and invariants in Markdown. Injected into every connected CLI and subagent..."
              className="w-full p-3 rounded-xl glass-well font-mono text-xs text-[var(--foreground)] leading-relaxed focus:outline-none resize-y"
            />
          ) : memory.overview.trim() ? (
            <div className="rounded-xl glass-well p-3.5 text-xs text-[var(--foreground)]">
              <MarkdownView content={memory.overview} />
            </div>
          ) : (
            <p className="text-xs text-[var(--muted-foreground)]">
              No overview recorded yet. Add one here or let any connected AI model populate it via{' '}
              <span className="font-mono text-[var(--foreground)]">axonweft_memory_update</span>.
            </p>
          )}
        </section>

        <section className="rounded-2xl glass-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--foreground)]">
              Shared Project Tasks ({completedTasks}/{memory.tasks.length})
            </span>
            <div className="flex items-center gap-2">
              {completedTasks < memory.tasks.length && (
                <button
                  type="button"
                  onClick={() => void markAllMemoryTasksDone()}
                  className="text-[11px] font-mono text-[var(--muted-foreground)] hover:text-[var(--success)] transition-colors"
                >
                  Check all
                </button>
              )}
              {completedTasks > 0 && (
                <button
                  type="button"
                  onClick={() => void clearCompletedMemoryTasks()}
                  className="text-[11px] font-mono text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
                >
                  Clear done
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newTask}
              onChange={(ev) => setNewTask(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') void handleAddTask();
              }}
              placeholder="Add shared task (Enter)..."
              className="flex-1 h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleAddTask()}
              className="h-8 px-3 rounded-xl glass-pill text-xs text-[var(--foreground)] inline-flex items-center gap-1"
            >
              <Plus size={12} strokeWidth={1.75} />
              <span>Add</span>
            </button>
          </div>

          {memory.tasks.length === 0 ? (
            <p className="text-xs text-[var(--muted-foreground)]">No shared tasks tracked yet.</p>
          ) : (
            <div className="space-y-1.5">
              {memory.tasks.map((t) => (
                <div
                  key={t.id}
                  className="group px-3 py-2 rounded-xl glass-neu-slot flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    title={t.status === 'done' ? 'Click to uncheck' : 'Click to mark done'}
                    onClick={() => void toggleMemoryTaskDone(t.id)}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                  >
                    {t.status === 'done' ? (
                      <CheckCircle2 size={13} strokeWidth={1.75} className="text-[var(--success)] shrink-0" />
                    ) : t.status === 'in_progress' ? (
                      <Clock size={13} strokeWidth={1.75} className="text-[var(--warning)] shrink-0" />
                    ) : (
                      <Circle size={13} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
                    )}
                    <span
                      className={`text-xs truncate ${
                        t.status === 'done'
                          ? 'line-through text-[var(--muted-foreground)]'
                          : 'text-[var(--foreground)]'
                      }`}
                    >
                      {t.title}
                    </span>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      title="Cycle status (pending / in progress / done)"
                      onClick={() => void cycleMemoryTaskStatus(t.id)}
                      className="px-2 py-0.5 rounded-md glass-well font-mono text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
                    >
                      {t.status === 'in_progress' ? 'active' : t.status}
                    </button>
                    {t.ownerModel && (
                      <span className="px-2 py-0.5 rounded-md glass-well font-mono text-[10px] text-[var(--muted-foreground)] max-w-[120px] truncate">
                        {t.ownerModel}
                      </span>
                    )}
                    <button
                      type="button"
                      title="Delete task"
                      onClick={() => void deleteMemoryTask(t.id)}
                      className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] opacity-0 group-hover:opacity-100 hover:text-[var(--error)] transition-opacity"
                    >
                      <Trash2 size={11} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl glass-card p-4 space-y-3">
          <div className="text-xs font-medium text-[var(--foreground)]">
            Conventions &amp; Rules ({memory.conventions.length})
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newRule}
              onChange={(ev) => setNewRule(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') void handleAddRule();
              }}
              placeholder="Add project rule or invariant (Enter)..."
              className="flex-1 h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleAddRule()}
              className="h-8 px-3 rounded-xl glass-pill text-xs text-[var(--foreground)]"
            >
              Add
            </button>
          </div>
          {memory.conventions.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {memory.conventions.map((rule, idx) => (
                <span
                  key={`${rule}-${idx}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg glass-well text-xs text-[var(--foreground)]"
                >
                  <Check size={11} strokeWidth={1.75} className="text-[var(--success)] shrink-0" />
                  <span>{rule}</span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveRule(idx)}
                    className="text-[var(--muted-foreground)] hover:text-[var(--error)]"
                  >
                    <X size={10} strokeWidth={1.75} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl glass-card p-4 space-y-3">
          <div className="text-xs font-medium text-[var(--foreground)] flex items-center gap-1.5">
            <Lightbulb size={12} strokeWidth={1.75} className="text-[var(--warning)]" />
            <span>Technical Decisions &amp; Pitfalls ({memory.decisions.length})</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
            <input
              type="text"
              value={newDecision}
              onChange={(ev) => setNewDecision(ev.target.value)}
              placeholder="Decision summary..."
              className="h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            <input
              type="text"
              value={newRationale}
              onChange={(ev) => setNewRationale(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') void handleAddDecision();
              }}
              placeholder="Rationale (optional)..."
              className="h-8 px-3 rounded-xl glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleAddDecision()}
              className="h-8 px-3.5 rounded-xl glass-pill text-xs text-[var(--foreground)]"
            >
              Record
            </button>
          </div>
          {memory.decisions.length > 0 && (
            <div className="space-y-1.5">
              {[...memory.decisions].reverse().map((d) => (
                <div
                  key={d.id}
                  className="group rounded-xl glass-neu-slot px-3.5 py-2.5 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-medium text-[var(--foreground)]">{d.summary}</div>
                    {d.rationale && (
                      <div className="text-[11px] text-[var(--muted-foreground)]">{d.rationale}</div>
                    )}
                    {d.authorModel && (
                      <div className="font-mono text-[10px] text-muted-foreground/75">
                        {d.authorModel}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemoveDecision(d.id)}
                    className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] opacity-0 group-hover:opacity-100 hover:text-[var(--error)] shrink-0"
                  >
                    <X size={11} strokeWidth={1.75} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl glass-card p-4 space-y-3">
          <div className="text-xs font-medium text-[var(--foreground)]">
            Cross-Model Progress Ledger ({memory.recentTurns.length})
          </div>
          {memory.recentTurns.length === 0 ? (
            <p className="text-xs text-[var(--muted-foreground)]">
              Completed chat turns, subagent runs, and workflow executions appear here automatically
              so every model stays aware of what other models changed.
            </p>
          ) : (
            <div className="space-y-2">
              {[...memory.recentTurns].reverse().map((turn) => (
                <div
                  key={turn.id}
                  className="rounded-xl glass-well p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--muted-foreground)]">
                    <span className="truncate text-[var(--foreground)]">
                      {turn.provider} / {turn.model}
                      <span className="ml-1.5 px-1.5 py-0.5 rounded-md bg-white/[0.05] text-[10px] text-[var(--muted-foreground)]">
                        {turn.role}
                      </span>
                    </span>
                    <span className="shrink-0 opacity-75">
                      {new Date(turn.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div className="text-xs text-foreground/90 leading-relaxed">
                    {turn.summary}
                  </div>
                  {turn.touchedFiles.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {turn.touchedFiles.map((fp) => (
                        <button
                          key={fp}
                          type="button"
                          onClick={() => void openMediaOrFile(fp, true)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md glass-pill font-mono text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                        >
                          <FileCode2 size={10} strokeWidth={1.75} />
                          <span className="max-w-[200px] truncate">{fp}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      )}
    </div>
  );
}
