import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Circle,
  Clock,
  FileCode2,
  Lightbulb,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { MarkdownView } from '../ui/MarkdownView';

export function MemoryPanel() {
  const memory = useWorkspaceStore((s) => s.projectMemory);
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

  const [overviewDraft, setOverviewDraft] = useState(memory?.overview ?? '');
  const [editingOverview, setEditingOverview] = useState(false);
  const [newRule, setNewRule] = useState('');
  const [newTask, setNewTask] = useState('');
  const [newDecision, setNewDecision] = useState('');
  const [newRationale, setNewRationale] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editingOverview) {
      setOverviewDraft(memory?.overview ?? '');
    }
  }, [memory?.overview, editingOverview]);

  if (!memory) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center p-6 text-xs text-[var(--muted-foreground)] bg-[var(--background)]">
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
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--background)] overflow-hidden">
      <div className="h-8 px-3 border-b border-[var(--border)] bg-sidebar/80 chrome-bar flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3 text-[11px] font-mono text-[var(--muted-foreground)] min-w-0 overflow-x-auto whitespace-nowrap hairline-scroll">
          <span>
            <strong className="text-[var(--foreground)] font-medium">{completedTasks}/{memory.tasks.length}</strong> tasks
          </span>
          <span>
            <strong className="text-[var(--foreground)] font-medium">{memory.conventions.length}</strong> rules
          </span>
          <span>
            <strong className="text-[var(--foreground)] font-medium">{memory.decisions.length}</strong> decisions
          </span>
          <span>
            <strong className="text-[var(--foreground)] font-medium">{memory.recentTurns.length}</strong> turns
          </span>
        </div>
        <button
          type="button"
          title="Reload shared memory from disk"
          onClick={() => void refreshProjectMemory()}
          className="h-6 px-2 rounded-md text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] inline-flex items-center gap-1 transition-colors shrink-0"
        >
          <RefreshCw size={11} strokeWidth={1.75} />
          <span>Sync</span>
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll p-4 space-y-4">
        <section className="rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-card-shadow p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-medium text-[var(--foreground)] flex items-center gap-1.5">
              <Sparkles size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
              <span>Project Overview &amp; Goals</span>
            </div>
            {editingOverview ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveOverview()}
                  className="h-6 px-2 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] text-[11px] font-medium inline-flex items-center gap-1"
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
                  className="h-6 px-2 rounded-md border border-[var(--card-border)] text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingOverview(true)}
                className="h-6 px-2 rounded-md border border-[var(--card-border)] bg-[var(--background)] hover:border-[var(--muted-foreground)] text-[11px] text-[var(--foreground)]"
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
              className="w-full p-2.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] font-mono text-xs text-[var(--foreground)] leading-relaxed focus:border-[var(--muted-foreground)] focus:outline-none resize-y"
            />
          ) : memory.overview.trim() ? (
            <div className="rounded-lg bg-[var(--background)] border border-[var(--border)] p-3 text-xs text-[var(--foreground)]">
              <MarkdownView content={memory.overview} />
            </div>
          ) : (
            <p className="text-xs text-[var(--muted-foreground)]">
              No overview recorded yet. Add one here or let any connected AI model populate it via{' '}
              <span className="font-mono text-[var(--foreground)]">axonweft_memory_update</span>.
            </p>
          )}
        </section>

        <section className="rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-card-shadow p-3.5 space-y-2.5">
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

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newTask}
              onChange={(ev) => setNewTask(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') void handleAddTask();
              }}
              placeholder="Add shared task (Enter)..."
              className="flex-1 h-7 px-2.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] surface-well text-xs text-[var(--foreground)] focus:border-[var(--muted-foreground)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleAddTask()}
              className="h-7 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] inline-flex items-center gap-1"
            >
              <Plus size={12} strokeWidth={1.75} />
              <span>Add</span>
            </button>
          </div>

          {memory.tasks.length === 0 ? (
            <p className="text-xs text-[var(--muted-foreground)]">No shared tasks tracked yet.</p>
          ) : (
            <div className="space-y-1">
              {memory.tasks.map((t) => (
                <div
                  key={t.id}
                  className="group px-2.5 py-1.5 rounded-lg bg-[var(--background)] border border-[var(--border)] flex items-center justify-between gap-2"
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
                      className="px-1.5 py-0.5 rounded bg-[var(--sidebar)] border border-[var(--border)] hover:border-[var(--muted-foreground)] font-mono text-[10px] text-[var(--muted-foreground)] transition-colors"
                    >
                      {t.status === 'in_progress' ? 'active' : t.status}
                    </button>
                    {t.ownerModel && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--sidebar)] border border-[var(--border)] font-mono text-[10px] text-[var(--muted-foreground)] max-w-[120px] truncate">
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

        <section className="rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-card-shadow p-3.5 space-y-2.5">
          <div className="text-xs font-medium text-[var(--foreground)]">
            Conventions &amp; Rules ({memory.conventions.length})
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newRule}
              onChange={(ev) => setNewRule(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') void handleAddRule();
              }}
              placeholder="Add project rule or invariant (Enter)..."
              className="flex-1 h-7 px-2.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] surface-well text-xs text-[var(--foreground)] focus:border-[var(--muted-foreground)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleAddRule()}
              className="h-7 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)]"
            >
              Add
            </button>
          </div>
          {memory.conventions.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {memory.conventions.map((rule, idx) => (
                <span
                  key={`${rule}-${idx}`}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[var(--background)] border border-[var(--border)] text-xs text-[var(--foreground)]"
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

        <section className="rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-card-shadow p-3.5 space-y-2.5">
          <div className="text-xs font-medium text-[var(--foreground)] flex items-center gap-1.5">
            <Lightbulb size={12} strokeWidth={1.75} className="text-[var(--warning)]" />
            <span>Technical Decisions &amp; Pitfalls ({memory.decisions.length})</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-1.5">
            <input
              type="text"
              value={newDecision}
              onChange={(ev) => setNewDecision(ev.target.value)}
              placeholder="Decision summary..."
              className="h-7 px-2.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:border-[var(--muted-foreground)] focus:outline-none"
            />
            <input
              type="text"
              value={newRationale}
              onChange={(ev) => setNewRationale(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') void handleAddDecision();
              }}
              placeholder="Rationale (optional)..."
              className="h-7 px-2.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:border-[var(--muted-foreground)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleAddDecision()}
              className="h-7 px-2.5 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)]"
            >
              Record
            </button>
          </div>
          {memory.decisions.length > 0 && (
            <div className="space-y-1.5">
              {[...memory.decisions].reverse().map((d) => (
                <div
                  key={d.id}
                  className="group rounded-lg bg-[var(--background)] border border-[var(--border)] px-3 py-2 flex items-start justify-between gap-2"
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

        <section className="rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] surface-card-shadow p-3.5 space-y-2.5">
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
                  className="rounded-lg bg-[var(--background)] border border-[var(--border)] p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--muted-foreground)]">
                    <span className="truncate text-[var(--foreground)]">
                      {turn.provider} / {turn.model}
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[var(--sidebar)] border border-[var(--border)] text-[10px] text-[var(--muted-foreground)]">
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
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--sidebar)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] font-mono text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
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
    </div>
  );
}
