import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  AppWindow,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bold,
  BookOpen,
  Bot,
  Brain,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Code2,
  Copy,
  Cpu,
  Eye,
  FileCode2,
  FilePenLine,
  GitBranch,
  GitMerge,
  Globe,
  Heading2,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  Loader2,
  Maximize2,
  MessageSquare,
  Mic,
  MoreHorizontal,
  Network,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Settings,
  SlidersHorizontal,
  Square,
  Swords,
  Terminal,
  Trash2,
  Trophy,
  Upload,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { extractArtifactsFromMessage } from '../../lib/artifacts';
import {
  getConnectedProviders,
  resolveActiveModelSelection,
} from '../../lib/providers';
import { formatIpcError, tauriApi } from '../../lib/tauriApi';
import { extractVideoKeyFrames } from '../../lib/videoFrames';
import {
  BrowserMicRecorder,
  transcribeFloat32WithWhisper,
  transcribeRecordingPayload,
} from '../../lib/voiceRecorder';
import { ScreenAnnotateModal } from '../modals/ScreenAnnotateModal';
import { ArtifactPreviewDrawer } from './ArtifactPreviewDrawer';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type {
  ActivityStep,
  ApprovalMode,
  ChatAttachment,
  DiffPayload,
  QuotaWindow,
  ReasoningEffort,
  SubagentRunSummary,
  TurnInterruption,
  TurnSegment,
} from '../../types/domain';
import { MarkdownView, normalizeTaskTitleKey } from '../ui/MarkdownView';
import { PopoverMenu, type PopoverSection } from '../ui/PopoverMenu';
import { ProviderIcon } from '../ui/ProviderIcon';
import { AxonweftLogoMark } from '../ui/StudioArtwork';

const EFFORT_ITEMS: { id: ReasoningEffort; hint: string }[] = [
  { id: 'Low', hint: 'Fast' },
  { id: 'Medium', hint: 'Balanced' },
  { id: 'High', hint: 'Thorough' },
  { id: 'XHigh', hint: 'Extended' },
  { id: 'Max', hint: 'Deep' },
];

const MODE_ITEMS: { id: ApprovalMode; label: string; hint: string }[] = [
  { id: 'default', label: 'Ask', hint: 'Prompt' },
  { id: 'acceptEdits', label: 'Build', hint: 'Writes' },
  { id: 'plan', label: 'Plan', hint: 'Read-only' },
  { id: 'auto', label: 'Auto', hint: 'Sandbox' },
];

interface SlashCommandItem {
  cmd: string;
  label: string;
  hint: string;
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  { cmd: '/compare', label: 'Open Multi-Model Compare Arena (Parallel Worktrees)', hint: 'Arena' },
  { cmd: '/jury', label: 'Convene Consensus Jury (Multi-Model Review)', hint: 'Jury' },
  { cmd: '/adversarial', label: 'Start Builder vs Breaker Adversarial Loop', hint: 'Swords' },
  { cmd: '/worktree', label: 'Start Isolated Git Worktree for this Chat', hint: 'Sandbox' },
  { cmd: '/snip', label: 'Capture & Annotate Screen Screenshot to Chat', hint: 'Vision' },
  { cmd: '/agent', label: 'Launch Cross-CLI Subagent (/agent cli:model task)', hint: 'Subagent' },
  { cmd: '/memory', label: 'Open Shared Project Memory Panel', hint: 'Ctrl+7' },
  { cmd: '/canvas', label: 'Open Multi-Canvas Workflows Panel', hint: 'Ctrl+6' },
  { cmd: '/continue', label: 'Continue Paused or Quota-Limited Turn', hint: 'Resume' },
  { cmd: '/undo', label: 'Undo Last Turn (Files + Prompt)', hint: 'Revert' },
  { cmd: '/plan', label: 'Audit & Plan Workflow Canvas', hint: 'Read-only' },
  { cmd: '/run', label: 'Compile & Execute Workflow Canvas', hint: 'Run' },
  { cmd: '/compact', label: 'Compact Chat Context & Reset Provider Session', hint: 'Context' },
  { cmd: '/clear', label: 'Clear Active Chat Session Tab', hint: 'Reset' },
  { cmd: '/new', label: 'Open Fresh Chat Session Tab', hint: 'New Tab' },
  { cmd: '/browser', label: 'Open Built-in Browser Panel', hint: 'Ctrl+5' },
  { cmd: '/terminal', label: 'Toggle Integrated Terminal Drawer', hint: 'Ctrl+`' },
  { cmd: '/check-updates', label: 'Check for Axonweft Updates', hint: 'Updater' },
  { cmd: '/export', label: 'Export Chat Transcript (.md)', hint: 'Markdown' },
];

const HERO_CAPABILITY_CARDS: {
  id: string;
  title: string;
  subtitle: string;
  gradient: string;
  accentText: string;
  icon: 'code' | 'swarm' | 'local' | 'audit';
  prompt?: string;
}[] = [
  {
    id: 'code',
    title: 'Code & Architect',
    subtitle: 'Plan, build, and verify features end-to-end',
    gradient:
      'linear-gradient(135deg, rgba(46, 196, 246, 0.22) 0%, rgba(16, 48, 92, 0.28) 55%, rgba(12, 16, 26, 0.1) 100%)',
    accentText: 'text-[#5cd6ff]',
    icon: 'code',
    prompt:
      'Explore this repository architecture, map the key entry points, and help me design and build a new feature cleanly with passing tests.',
  },
  {
    id: 'swarm',
    title: 'Multi-Agent Swarm',
    subtitle: 'Delegate across Claude, Antigravity & Codex',
    gradient:
      'linear-gradient(135deg, rgba(52, 211, 153, 0.2) 0%, rgba(12, 64, 52, 0.26) 55%, rgba(12, 16, 26, 0.1) 100%)',
    accentText: 'text-[#52e2ac]',
    icon: 'swarm',
    prompt:
      'Analyze this project using cross-CLI collaboration, split the work cleanly, and record architectural decisions in shared Project Memory.',
  },
  {
    id: 'local',
    title: 'Local AI Studio',
    subtitle: 'Connect LM Studio, Ollama & offline models',
    gradient:
      'linear-gradient(135deg, rgba(167, 139, 250, 0.22) 0%, rgba(44, 24, 92, 0.28) 55%, rgba(12, 16, 26, 0.1) 100%)',
    accentText: 'text-[#b79eff]',
    icon: 'local',
  },
  {
    id: 'audit',
    title: 'Audit & Fix Bugs',
    subtitle: 'Review diffs, run tests, trace root causes',
    gradient:
      'linear-gradient(135deg, rgba(240, 184, 87, 0.22) 0%, rgba(84, 52, 14, 0.26) 55%, rgba(12, 16, 26, 0.1) 100%)',
    accentText: 'text-[#f4c56a]',
    icon: 'audit',
    prompt:
      'Inspect my current workspace and git changes, run the build and test suite, and fix any bugs, edge cases, or type errors cleanly.',
  },
];

function extractTouchedFilesFromSteps(steps?: ActivityStep[] | null): string[] {
  if (!steps || steps.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const step of steps) {
    if (classifyTool(step.label) !== 'edit') continue;
    const raw = (step.target || '').trim();
    if (!raw || raw.includes('\n') || raw.length > 180) continue;
    const cleaned = raw.replace(/^["']|["']$/g, '').replace(/\\/g, '/');
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out.slice(0, 8);
}

function formatDurationMs(ms?: number | null): string | null {
  if (!ms || ms <= 0) return null;
  if (ms < 1000) return `${ms}ms`;
  const secs = ms / 1000;
  if (secs < 60) return `${secs < 10 ? secs.toFixed(1) : Math.round(secs)}s`;
  const mins = Math.floor(secs / 60);
  const rem = Math.round(secs % 60);
  return `${mins}m ${rem}s`;
}

type ToolCategory = 'search' | 'execute' | 'edit' | 'browser' | 'tool';

function classifyTool(label: string): ToolCategory {
  const l = label.toLowerCase();
  if (/search|grep|glob|find|read|list|inspect|fetch/.test(l)) return 'search';
  if (/bash|exec|shell|term|run|verify|cmd|command/.test(l)) return 'execute';
  if (/edit|write|patch|create|delete|rename|save/.test(l)) return 'edit';
  if (/browser|web|url|http|navigate/.test(l)) return 'browser';
  return 'tool';
}

function summarizeActivitySteps(steps: ActivityStep[], fallback: string): string {
  if (steps.length === 0) return fallback;
  const counts: Record<ToolCategory, number> = {
    search: 0,
    execute: 0,
    edit: 0,
    browser: 0,
    tool: 0,
  };
  for (const s of steps) {
    counts[classifyTool(s.label)] += 1;
  }
  const parts: string[] = [];
  if (counts.search > 0) {
    parts.push(`${counts.search} ${counts.search === 1 ? 'search' : 'searches'}`);
  }
  if (counts.execute > 0) {
    parts.push(`${counts.execute} ${counts.execute === 1 ? 'command' : 'commands'}`);
  }
  if (counts.edit > 0) {
    parts.push(`${counts.edit} ${counts.edit === 1 ? 'edit' : 'edits'}`);
  }
  if (counts.browser > 0) {
    parts.push(`${counts.browser} browser`);
  }
  if (counts.tool > 0) {
    parts.push(`${counts.tool} ${counts.tool === 1 ? 'tool' : 'tools'}`);
  }
  return parts.length > 0 ? `Used ${parts.join(', ')}` : fallback;
}

function ToolStepIcon({ label }: { label: string }) {
  const cat = classifyTool(label);
  const cls = 'text-[var(--muted-foreground)] shrink-0';
  if (cat === 'search') return <Search size={11} strokeWidth={1.75} className={cls} />;
  if (cat === 'execute') return <Terminal size={11} strokeWidth={1.75} className={cls} />;
  if (cat === 'edit') return <FilePenLine size={11} strokeWidth={1.75} className={cls} />;
  if (cat === 'browser') return <Globe size={11} strokeWidth={1.75} className={cls} />;
  return <Wrench size={11} strokeWidth={1.75} className={cls} />;
}

function ToolStepRow({ step }: { step: ActivityStep }) {
  const [cmdOpen, setCmdOpen] = useState(false);
  const [outputOpen, setOutputOpen] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedOut, setCopiedOut] = useState(false);

  const isExecute = classifyTool(step.label) === 'execute';
  const rawPreview = step.inputPreview || step.target || null;
  const cleanFullCommand = rawPreview
    ? isExecute
      ? rawPreview.replace(/^(?:command|CommandLine|command_line|cmd|script)=/, '')
      : rawPreview
    : null;
  const singleLinePreview = cleanFullCommand
    ? cleanFullCommand.replace(/\s+/g, ' ').trim()
    : null;
  const isExpandableInput = Boolean(
    cleanFullCommand &&
      (cleanFullCommand.includes('\n') ||
        (singleLinePreview?.length ?? 0) > 68 ||
        isExecute)
  );
  const lineCount =
    step.lineCount ??
    (step.text && step.text.trim() ? Math.max(1, step.text.split('\n').length) : null);

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 text-xs min-w-0">
        {step.status === 'running' ? (
          <Loader2 size={11} strokeWidth={2} className="animate-spin text-[var(--warning)] shrink-0" />
        ) : (
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              step.status === 'error'
                ? 'bg-[var(--error)]'
                : step.status === 'pending'
                  ? 'bg-[var(--warning)]'
                  : 'bg-[var(--success)]'
            }`}
          />
        )}
        <ToolStepIcon label={step.label} />
        {isExpandableInput ? (
          <button
            type="button"
            title={cmdOpen ? 'Hide full command' : 'Click to view full command'}
            onClick={() => setCmdOpen((o) => !o)}
            className="flex-1 min-w-0 flex items-center gap-1.5 text-left group/cmd hover:text-[var(--foreground)] transition-colors"
          >
            <span className="font-mono font-medium text-[var(--foreground)] shrink-0">
              {step.label}
            </span>
            {singleLinePreview && (
              <span className="font-mono text-[11px] text-[var(--muted-foreground)] group-hover/cmd:text-foreground/85 truncate min-w-0">
                [{singleLinePreview}]
              </span>
            )}
            <span className="inline-flex items-center gap-0.5 text-[10px] font-mono text-[var(--muted-foreground)] group-hover/cmd:text-[var(--foreground)] shrink-0">
              {cmdOpen ? (
                <ChevronDown size={11} strokeWidth={1.75} />
              ) : (
                <ChevronRight size={11} strokeWidth={1.75} />
              )}
            </span>
          </button>
        ) : (
          <>
            <span className="font-mono font-medium text-[var(--foreground)] shrink-0">
              {step.label}
            </span>
            {singleLinePreview && (
              <span
                title={cleanFullCommand ?? undefined}
                className="font-mono text-[11px] text-[var(--muted-foreground)] truncate"
              >
                [{singleLinePreview}]
              </span>
            )}
          </>
        )}
      </div>

      {isExpandableInput && cmdOpen && cleanFullCommand && (
        <div className="pl-4">
          <div className="relative rounded-lg border border-[var(--card-border)] bg-[var(--surface-well)] surface-well p-2">
            <button
              type="button"
              title="Copy full command"
              onClick={() => {
                void navigator.clipboard.writeText(cleanFullCommand);
                setCopiedCmd(true);
                window.setTimeout(() => setCopiedCmd(false), 1200);
              }}
              className="absolute top-1.5 right-1.5 h-5 px-1.5 rounded bg-[var(--card)] border border-[var(--card-border)] text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center gap-1"
            >
              {copiedCmd ? (
                <Check size={10} strokeWidth={2} className="text-[var(--success)]" />
              ) : (
                <Copy size={10} strokeWidth={1.75} />
              )}
              <span>{copiedCmd ? 'Copied' : 'Copy'}</span>
            </button>
            <pre className="m-0 pr-16 max-h-56 overflow-auto hairline-scroll font-mono text-[11px] text-[var(--foreground)] whitespace-pre-wrap break-all leading-relaxed select-text">
              {cleanFullCommand}
            </pre>
          </div>
        </div>
      )}

      {step.text && step.text.trim().length > 0 && (
        <div className="pl-4 space-y-1">
          <button
            type="button"
            onClick={() => setOutputOpen((o) => !o)}
            className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
          >
            {outputOpen ? (
              <ChevronDown size={11} strokeWidth={1.75} />
            ) : (
              <ChevronRight size={11} strokeWidth={1.75} />
            )}
            <span>Output</span>
            {lineCount !== null && (
              <span className="opacity-70">
                {lineCount} {lineCount === 1 ? 'line' : 'lines'}
              </span>
            )}
          </button>

          {outputOpen && (
            <div className="relative rounded-lg border border-[var(--card-border)] bg-[var(--surface-well)] surface-well p-2">
              <button
                type="button"
                title="Copy tool output"
                onClick={() => {
                  void navigator.clipboard.writeText(step.text ?? '');
                  setCopiedOut(true);
                  window.setTimeout(() => setCopiedOut(false), 1200);
                }}
                className="absolute top-1.5 right-1.5 h-5 px-1.5 rounded bg-[var(--card)] border border-[var(--card-border)] text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center gap-1"
              >
                {copiedOut ? (
                  <Check size={10} strokeWidth={2} className="text-[var(--success)]" />
                ) : (
                  <Copy size={10} strokeWidth={1.75} />
                )}
              </button>
              <pre className="m-0 pr-8 max-h-56 overflow-auto hairline-scroll font-mono text-[11px] text-foreground/85 whitespace-pre-wrap break-words leading-relaxed select-text">
                {step.text}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function thoughtPreviewLine(text: string): string {
  const line = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s#>*`-]+/, '').trim())
    .find((l) => l.length > 0);
  if (!line) return '';
  return line.length > 84 ? `${line.slice(0, 81)}...` : line;
}

function ThoughtSegmentBlock({
  text,
  isActive,
  isLive,
  elapsedLabel,
}: {
  text: string;
  isActive: boolean;
  isLive: boolean;
  elapsedLabel?: string | null;
}) {
  const activeLive = Boolean(isActive && isLive);
  const userToggledRef = useRef(false);
  const [open, setOpen] = useState(activeLive);

  useEffect(() => {
    if (!userToggledRef.current) {
      setOpen(activeLive);
    }
  }, [activeLive]);

  const preview = useMemo(() => thoughtPreviewLine(text), [text]);

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={() => {
          userToggledRef.current = true;
          setOpen((o) => !o);
        }}
        className="w-full max-w-full inline-flex items-center gap-1.5 text-left text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors min-w-0"
      >
        {activeLive ? (
          <Loader2 size={12} strokeWidth={2} className="animate-spin text-[var(--accent)] shrink-0" />
        ) : (
          <Brain size={12} strokeWidth={1.75} className="shrink-0 opacity-80" />
        )}
        <span className="font-medium text-foreground/85 shrink-0">
          {activeLive ? 'Thinking...' : 'Thought'}
        </span>
        {!open && preview && (
          <span className="text-[11px] text-muted-foreground/80 truncate min-w-0">
            / {preview}
          </span>
        )}
        {elapsedLabel && (
          <span className="font-mono text-[11px] text-[var(--muted-foreground)] tabular-nums shrink-0">
            {elapsedLabel}
          </span>
        )}
        {open ? (
          <ChevronDown size={12} strokeWidth={1.75} className="shrink-0 opacity-75" />
        ) : (
          <ChevronRight size={12} strokeWidth={1.75} className="shrink-0 opacity-75" />
        )}
      </button>

      {open && (
        <div className="ml-1.5 pl-3.5 border-l border-[var(--card-border)] max-h-56 overflow-y-auto hairline-scroll text-xs text-[var(--muted-foreground)] leading-relaxed">
          <MarkdownView content={text} compact isStreaming={activeLive} />
        </div>
      )}
    </div>
  );
}

function ToolsSegmentBlock({
  steps,
  isActive,
  isLive,
  elapsedLabel,
}: {
  steps: ActivityStep[];
  isActive: boolean;
  isLive: boolean;
  elapsedLabel?: string | null;
}) {
  const runningStep = [...steps].reverse().find((s) => s.status === 'running') ?? null;
  const shouldAutoOpen = Boolean(isLive && (isActive || runningStep));
  const userToggledRef = useRef(false);
  const [open, setOpen] = useState(shouldAutoOpen);

  useEffect(() => {
    if (!userToggledRef.current) {
      setOpen(shouldAutoOpen);
    }
  }, [shouldAutoOpen]);

  const summary = summarizeActivitySteps(steps, 'Used tools');

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={() => {
          userToggledRef.current = true;
          setOpen((o) => !o);
        }}
        className="w-full max-w-full inline-flex items-center gap-1.5 text-left text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors min-w-0"
      >
        {isLive && runningStep ? (
          <Loader2 size={12} strokeWidth={2} className="animate-spin text-[var(--success)] shrink-0" />
        ) : (
          <Activity size={12} strokeWidth={1.75} className="shrink-0 opacity-80" />
        )}
        <span className="font-medium text-foreground/85 shrink-0">{summary}</span>
        {isLive && runningStep && (
          <span className="font-mono text-[11px] text-[var(--muted-foreground)] truncate min-w-0">
            / {runningStep.label}
          </span>
        )}
        {elapsedLabel && (
          <span className="font-mono text-[11px] text-[var(--muted-foreground)] tabular-nums shrink-0">
            {elapsedLabel}
          </span>
        )}
        {open ? (
          <ChevronDown size={12} strokeWidth={1.75} className="shrink-0 opacity-75" />
        ) : (
          <ChevronRight size={12} strokeWidth={1.75} className="shrink-0 opacity-75" />
        )}
      </button>

      {open && (
        <div className="ml-1.5 pl-3.5 border-l border-[var(--card-border)] space-y-2 py-0.5">
          {steps.map((step, idx) => (
            <ToolStepRow key={step.callId ?? `${step.label}-${idx}`} step={step} />
          ))}
        </div>
      )}
    </div>
  );
}

function SubagentSegmentCard({ agent }: { agent: SubagentRunSummary }) {
  const [open, setOpen] = useState(agent.status === 'running');
  const openMediaOrFile = useWorkspaceStore((s) => s.openMediaOrFile);
  const running = agent.status === 'running';
  const failed = agent.status === 'failed';
  const dur = formatDurationMs(agent.durationMs);

  return (
    <div className="rounded-xl bg-[var(--background)] border border-[var(--card-border)] overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-card/50 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {running ? (
            <Loader2 size={12} strokeWidth={2} className="animate-spin text-[var(--success)] shrink-0" />
          ) : (
            <Bot
              size={12}
              strokeWidth={1.75}
              className={failed ? 'text-[var(--error)] shrink-0' : 'text-[var(--foreground)] shrink-0'}
            />
          )}
          <span className="px-1.5 py-0.5 rounded bg-[var(--card)] border border-[var(--border)] font-mono text-[10px] uppercase text-[var(--muted-foreground)] shrink-0">
            {agent.role}
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--foreground)] truncate">
            <ProviderIcon providerId={agent.provider} size={11} />
            <span className="truncate">
              {agent.provider} / {agent.model}
            </span>
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px] text-[var(--muted-foreground)]">
          {dur && <span className="tabular-nums">{dur}</span>}
          <span
            className={
              running
                ? 'text-[var(--warning)]'
                : failed
                  ? 'text-[var(--error)]'
                  : 'text-[var(--success)]'
            }
          >
            {agent.status}
          </span>
          {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        </div>
      </button>

      {open && (
        <div className="px-3 pb-2.5 pt-1.5 border-t border-[var(--border)] space-y-2">
          <div className="text-[11px] text-[var(--muted-foreground)]">
            <span className="font-mono text-foreground/80">Task:</span> {agent.task}
          </div>
          {agent.summary && (
            <div className="text-xs text-foreground/90 leading-relaxed">
              {agent.summary}
            </div>
          )}
          {agent.touchedFiles.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {agent.touchedFiles.map((fp) => (
                <button
                  key={fp}
                  type="button"
                  onClick={() => void openMediaOrFile(fp, true)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] font-mono text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  <FileCode2 size={10} strokeWidth={1.75} />
                  <span className="truncate max-w-[180px]">{fp}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SegmentedTurnView({
  segments,
  isLive = false,
  startedAtMs,
  statusLabel,
  provider,
  completedTaskKeys,
  onToggleTask,
}: {
  segments: TurnSegment[];
  isLive?: boolean;
  startedAtMs?: number;
  statusLabel?: string;
  provider?: string;
  completedTaskKeys?: ReadonlySet<string>;
  onToggleTask?: (
    segmentId: string,
    itemOrdinal: number,
    plainText: string,
    nextChecked: boolean
  ) => void;
}) {
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);

  useEffect(() => {
    if (!isLive || !startedAtMs) return;
    setLiveElapsedMs(Math.max(0, Date.now() - startedAtMs));
    const timer = window.setInterval(() => {
      setLiveElapsedMs(Math.max(0, Date.now() - startedAtMs));
    }, 300);
    return () => window.clearInterval(timer);
  }, [isLive, startedAtMs]);

  const displayDuration = formatDurationMs(isLive ? liveElapsedMs : null);
  const lastIdx = segments.length - 1;
  const lastSeg = lastIdx >= 0 ? segments[lastIdx] : null;
  const lastSegShowingLiveSpinner = Boolean(
    isLive &&
      lastSeg &&
      (lastSeg.kind === 'thought' ||
        (lastSeg.kind === 'tools' && lastSeg.steps.some((s) => s.status === 'running')))
  );

  if (segments.length === 0) {
    if (!isLive) return null;
    return (
      <div className="inline-flex items-center gap-1.5 text-xs text-[var(--muted-foreground)]">
        <Loader2 size={12} strokeWidth={2} className="animate-spin text-[var(--success)] shrink-0" />
        <span className="font-medium text-foreground/85">
          {statusLabel || `${provider ?? 'Agent'} / Working...`}
        </span>
        {displayDuration && (
          <span className="font-mono text-[11px] text-[var(--muted-foreground)] tabular-nums">
            {displayDuration}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {segments.map((seg, idx) => {
        const isLast = idx === lastIdx;
        if (seg.kind === 'thought') {
          return (
            <ThoughtSegmentBlock
              key={seg.id}
              text={seg.text}
              isActive={isLast}
              isLive={isLive}
              elapsedLabel={isLast && isLive ? displayDuration : null}
            />
          );
        }
        if (seg.kind === 'tools') {
          return (
            <ToolsSegmentBlock
              key={seg.id}
              steps={seg.steps}
              isActive={isLast}
              isLive={isLive}
              elapsedLabel={isLast && isLive ? displayDuration : null}
            />
          );
        }
        if (seg.kind === 'subagent') {
          return <SubagentSegmentCard key={seg.id} agent={seg.agent} />;
        }
        return (
          <MarkdownView
            key={seg.id}
            content={seg.text}
            isStreaming={isLive && isLast}
            completedTaskKeys={completedTaskKeys}
            onToggleTask={
              onToggleTask && !isLive
                ? (ord, text, next) => onToggleTask(seg.id, ord, text, next)
                : undefined
            }
          />
        );
      })}
      {isLive && !lastSegShowingLiveSpinner && (
        <div className="inline-flex items-center gap-1.5 text-xs text-[var(--muted-foreground)]">
          <Loader2 size={11} strokeWidth={2} className="animate-spin text-[var(--success)] shrink-0" />
          <span className="truncate">{statusLabel || `${provider ?? 'Agent'} / Continuing...`}</span>
          {displayDuration && (
            <span className="font-mono text-[11px] tabular-nums shrink-0">{displayDuration}</span>
          )}
        </div>
      )}
    </div>
  );
}

function TurnContinuationCard({
  interruption,
  isLastMessage,
  isRunning,
  activeProviderId,
  activeProviderName,
  activeModel,
  fallbackResetsAt,
  canUndo,
  onContinue,
  onSwitchModel,
  onUndo,
}: {
  interruption: TurnInterruption;
  isLastMessage: boolean;
  isRunning: boolean;
  activeProviderId: string;
  activeProviderName: string;
  activeModel: string;
  fallbackResetsAt?: string | null;
  canUndo: boolean;
  onContinue: () => void;
  onSwitchModel: () => void;
  onUndo: () => void;
}) {
  const isQuota = interruption.kind === 'quota';
  const isPowerLoss = interruption.kind === 'power_loss';
  const isCanceled = interruption.kind === 'canceled';
  const isFlow = Boolean(interruption.isFlowRun);
  const resetText = formatLimitReset(interruption.resetsAt || fallbackResetsAt, true);
  const switchedSelection = Boolean(
    activeModel &&
      (activeProviderId !== interruption.provider || activeModel !== interruption.model)
  );

  const toneContainer = isQuota
    ? 'bg-warning/12 shadow-[0_12px_30px_-8px_rgba(0,1,10,0.82),0_0_22px_-10px_var(--warning)]'
    : isPowerLoss
      ? 'bg-accent/12 shadow-[0_12px_30px_-8px_rgba(0,1,10,0.82),0_0_22px_-10px_var(--accent)]'
      : isCanceled
        ? 'glass-card'
        : 'bg-error/12 shadow-[0_12px_30px_-8px_rgba(0,1,10,0.82),0_0_22px_-10px_var(--error)]';

  const titleTone = isQuota
    ? 'text-[var(--warning)]'
    : isPowerLoss
      ? 'text-[var(--foreground)]'
      : isCanceled
        ? 'text-[var(--foreground)]'
        : 'text-[var(--error)]';

  return (
    <div className={`rounded-2xl p-3.5 space-y-2 ${toneContainer}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={`flex items-center gap-1.5 text-xs font-medium min-w-0 ${titleTone}`}>
          {isCanceled ? (
            <Clock size={13} strokeWidth={1.75} className="shrink-0" />
          ) : (
            <AlertTriangle size={13} strokeWidth={1.75} className="shrink-0" />
          )}
          <span className="truncate">
            {isQuota
              ? `${isFlow ? 'Workflow paused: quota' : 'Quota limit'} reached on ${interruption.provider} / ${interruption.model}`
              : isPowerLoss
                ? `Interrupted by power loss or app exit (${interruption.provider} / ${interruption.model})`
                : isCanceled
                  ? `${isFlow ? 'Workflow' : 'Turn'} paused on ${interruption.provider} / ${interruption.model}`
                  : `${isFlow ? 'Workflow' : 'Turn'} interrupted on ${interruption.provider} / ${interruption.model}`}
          </span>
        </div>
        {isQuota && resetText && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-background/85 border border-[var(--card-border)] font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
            <Clock size={10} strokeWidth={1.75} />
            <span>Resets {resetText}</span>
          </span>
        )}
      </div>

      {interruption.detail && (
        <div className="text-[11px] text-[var(--muted-foreground)] leading-relaxed break-words">
          {interruption.detail}
        </div>
      )}

      {(isQuota || isPowerLoss) && isLastMessage && (
        <div className="text-[11px] text-foreground/85 leading-relaxed">
          {switchedSelection
            ? `Ready to continue seamlessly with ${activeProviderName} / ${activeModel}. Completed stages, tool results, and shared memory are preserved.`
            : isPowerLoss
              ? 'Workspace progress and shared memory are preserved. Click Continue to pick up seamlessly where it stopped, or switch CLI/model.'
              : 'Progress and provider session state are preserved. Continue here after reset, or switch CLI/model now to keep going seamlessly.'}
        </div>
      )}

      {isLastMessage && !isRunning && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={onContinue}
            className="h-7 px-2.5 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 text-xs font-medium inline-flex items-center gap-1.5 transition-opacity btn-tactile"
          >
            <Play size={11} strokeWidth={2} />
            <span>
              {switchedSelection
                ? `Continue with ${activeProviderName} / ${activeModel}`
                : isFlow
                  ? 'Continue Workflow'
                  : 'Continue from here'}
            </span>
          </button>
          <button
            type="button"
            onClick={onSwitchModel}
            className="h-7 px-2.5 rounded-lg bg-[var(--background)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)] transition-colors btn-tactile"
          >
            Switch CLI / Model
          </button>
          {canUndo && (
            <button
              type="button"
              title="Undo file & Canvas changes from this turn and move prompt back to chat box"
              onClick={onUndo}
              className="h-7 px-2.5 rounded-lg glass-pill text-xs text-[var(--muted-foreground)] hover:text-[var(--error)] inline-flex items-center gap-1"
            >
              <RotateCcw size={11} strokeWidth={1.75} />
              <span>Undo &amp; Edit</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ActivityTimeline({
  summary,
  thinkingText,
  steps,
  durationMs,
  startedAtMs,
  isLive = false,
  hasResponseText = false,
}: {
  summary: string;
  thinkingText?: string | null;
  steps: ActivityStep[];
  durationMs?: number | null;
  startedAtMs?: number;
  isLive?: boolean;
  hasResponseText?: boolean;
}) {
  const [toolsOpen, setToolsOpen] = useState(isLive);
  const [thoughtOpen, setThoughtOpen] = useState(Boolean(isLive && thinkingText && !hasResponseText));
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);

  useEffect(() => {
    if (!isLive || !startedAtMs) return;
    setLiveElapsedMs(Math.max(0, Date.now() - startedAtMs));
    const timer = window.setInterval(() => {
      setLiveElapsedMs(Math.max(0, Date.now() - startedAtMs));
    }, 300);
    return () => window.clearInterval(timer);
  }, [isLive, startedAtMs]);

  useEffect(() => {
    if (isLive && thinkingText && !hasResponseText) {
      setThoughtOpen(true);
    }
  }, [isLive, Boolean(thinkingText), hasResponseText]);

  const hasSteps = steps.length > 0;
  const hasThinking = Boolean(thinkingText && thinkingText.trim().length > 0);
  const displayDuration = formatDurationMs(isLive ? liveElapsedMs : durationMs);
  const categorizedSummary = hasSteps ? summarizeActivitySteps(steps, summary) : summary;

  return (
    <div className="space-y-2">
      {(hasSteps || isLive) && (
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setToolsOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
          >
            {isLive ? (
              <Loader2 size={12} strokeWidth={2} className="animate-spin text-[var(--success)] shrink-0" />
            ) : (
              <Activity size={12} strokeWidth={1.75} className="shrink-0 opacity-80" />
            )}
            <span className="font-medium text-foreground/85">{categorizedSummary}</span>
            {displayDuration && (
              <span className="font-mono text-[11px] text-[var(--muted-foreground)] tabular-nums">
                {displayDuration}
              </span>
            )}
            {hasSteps &&
              (toolsOpen ? (
                <ChevronDown size={12} strokeWidth={1.75} className="shrink-0 opacity-75" />
              ) : (
                <ChevronRight size={12} strokeWidth={1.75} className="shrink-0 opacity-75" />
              ))}
          </button>

          {hasSteps && toolsOpen && (
            <div className="ml-1.5 pl-3.5 border-l border-[var(--card-border)] space-y-2 py-0.5">
              {steps.map((step, idx) => (
                <ToolStepRow key={`${step.label}-${idx}`} step={step} />
              ))}
            </div>
          )}
        </div>
      )}

      {hasThinking && (
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setThoughtOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
          >
            <Brain size={12} strokeWidth={1.75} className="shrink-0 opacity-80" />
            <span className="font-medium text-foreground/85">Thought</span>
            {displayDuration && (
              <span className="font-mono text-[11px] text-[var(--muted-foreground)] tabular-nums">
                {displayDuration}
              </span>
            )}
            {thoughtOpen ? (
              <ChevronDown size={12} strokeWidth={1.75} className="shrink-0 opacity-75" />
            ) : (
              <ChevronRight size={12} strokeWidth={1.75} className="shrink-0 opacity-75" />
            )}
          </button>

          {thoughtOpen && (
            <div className="ml-1.5 pl-3.5 border-l border-[var(--card-border)] max-h-64 overflow-y-auto hairline-scroll text-xs text-[var(--muted-foreground)] leading-relaxed">
              <MarkdownView content={thinkingText!} compact isStreaming={isLive} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function InlineDiffCard({
  diff,
  messageId,
}: {
  diff: DiffPayload;
  messageId?: string;
}) {
  const resolveDiffApproval = useWorkspaceStore((s) => s.resolveDiffApproval);
  const setFullDiffPayload = useWorkspaceStore((s) => s.setFullDiffPayload);
  const [expanded, setExpanded] = useState(true);
  const previewLines = diff.unifiedDiff.split('\n').slice(0, 12);

  return (
    <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] surface-card-shadow p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs min-w-0">
          <FileCode2 size={13} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
          <span className="font-mono text-[var(--foreground)] truncate">{diff.filePath}</span>
        </div>

        {diff.status === 'pending' && diff.requestId ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="h-6 px-2 rounded-md text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] border border-[var(--card-border)] transition-colors"
            >
              {expanded ? 'Hide' : 'Details'}
            </button>
            <button
              type="button"
              title="Expand Full View"
              onClick={() => setFullDiffPayload({ messageId, diff })}
              className="h-6 w-6 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] border border-[var(--card-border)] flex items-center justify-center transition-colors"
            >
              <Maximize2 size={11} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => void resolveDiffApproval(diff.requestId!, true, messageId)}
              className="h-6 px-2 rounded-md text-xs font-medium bg-[var(--card)] border border-[var(--card-border)] text-[var(--foreground)] hover:border-[var(--success)] flex items-center gap-1 transition-colors"
            >
              <Check size={11} strokeWidth={2} className="text-[var(--success)]" />
              <span>Approve</span>
            </button>
            <button
              type="button"
              onClick={() => void resolveDiffApproval(diff.requestId!, false, messageId)}
              className="h-6 px-2 rounded-md text-xs text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-error/15 flex items-center gap-1 transition-colors"
            >
              <X size={11} strokeWidth={1.75} />
              <span>Deny</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              title="View Full Diff"
              onClick={() => setFullDiffPayload({ messageId, diff })}
              className="h-6 w-6 rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] flex items-center justify-center"
            >
              <Maximize2 size={11} strokeWidth={1.75} />
            </button>
            <span
              className={`text-xs font-mono capitalize ${
                diff.status === 'approved' ? 'text-[var(--success)]' : 'text-[var(--error)]'
              }`}
            >
              {diff.status}
            </span>
          </div>
        )}
      </div>

      {expanded && (
        <div className="border-t border-[var(--card-border)] pt-2 mt-2 font-mono text-xs space-y-0.5 overflow-x-auto hairline-scroll">
          {previewLines.map((line, i) => {
            const cls =
              line.startsWith('+') && !line.startsWith('+++')
                ? 'diff-add'
                : line.startsWith('-') && !line.startsWith('---')
                  ? 'diff-del'
                  : 'text-[var(--muted-foreground)]';
            return (
              <div key={i} className={`${cls} px-1.5 py-0.5 rounded whitespace-pre`}>
                {line}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function AttachmentBadge({
  att,
  onPreview,
  onRemove,
}: {
  att: ChatAttachment;
  onPreview?: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-xl glass-pill text-xs text-[var(--foreground)] max-w-[210px]">
      <button
        type="button"
        onClick={onPreview}
        title={`Click to view ${att.name}`}
        className="inline-flex items-center gap-1.5 min-w-0 text-left hover:text-[var(--accent)] transition-colors"
      >
        {att.isImage && att.base64Data ? (
          <img
            src={`data:${att.mimeType};base64,${att.base64Data}`}
            alt={att.name}
            className="w-5 h-5 rounded object-cover shrink-0 border border-[var(--card-border)]"
          />
        ) : att.isImage ? (
          <ImageIcon size={12} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
        ) : (
          <FileCode2 size={12} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
        )}
        <span className="truncate font-mono">{att.name}</span>
      </button>
      {onRemove && (
        <button
          type="button"
          title="Remove attachment"
          onClick={onRemove}
          className="h-4 w-4 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--card)] shrink-0"
        >
          <X size={11} strokeWidth={1.75} />
        </button>
      )}
    </div>
  );
}

function formatTokensShort(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatLimitReset(raw: string | null | undefined, includeDate = false): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let dt: Date;
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    dt = new Date(n > 1e12 ? n : n * 1000);
  } else {
    dt = new Date(trimmed);
  }
  if (Number.isNaN(dt.getTime())) return trimmed;
  const diffMs = dt.getTime() - Date.now();
  if (includeDate || diffMs > 20 * 3600 * 1000) {
    return dt.toLocaleString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function quotaToneClass(pct: number, status?: string | null): { text: string; bar: string } {
  if ((status && /limit|reject/i.test(status)) || pct >= 95) {
    return { text: 'text-[var(--error)]', bar: 'bg-[var(--error)]' };
  }
  if (pct >= 75) {
    return { text: 'text-[var(--warning)]', bar: 'bg-[var(--warning)]' };
  }
  return { text: 'text-[var(--success)]', bar: 'bg-[var(--success)]' };
}

export function ChatPanel() {
  const chat = useWorkspaceStore((s) => s.chat);
  const chatSessions = useWorkspaceStore((s) => s.chatSessions);
  const activeChatSessionId = useWorkspaceStore((s) => s.activeChatSessionId);
  const runningChatSessionId = useWorkspaceStore((s) => s.runningChatSessionId);
  const pendingAttachments = useWorkspaceStore((s) => s.pendingAttachments);
  const graph = useWorkspaceStore((s) => s.graph);
  const workflows = useWorkspaceStore((s) => s.workflows);
  const projectMemory = useWorkspaceStore((s) => s.projectMemory);
  const files = useWorkspaceStore((s) => s.files);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const skills = useWorkspaceStore((s) => s.skills);
  const openMediaOrFile = useWorkspaceStore((s) => s.openMediaOrFile);
  const config = useWorkspaceStore((s) => s.config);
  const providers = useWorkspaceStore((s) => s.providers);
  const scopedNodeId = useWorkspaceStore((s) => s.scopedNodeId);
  const isRunning = useWorkspaceStore((s) => s.isRunning);
  const streamingTurn = useWorkspaceStore((s) => s.streamingTurn);
  const modelUsage = useWorkspaceStore((s) => s.modelUsage);
  const quotaUsage = useWorkspaceStore((s) => s.quotaUsage);
  const loadingQuota = useWorkspaceStore((s) => s.loadingQuota);
  const refreshQuotaUsage = useWorkspaceStore((s) => s.refreshQuotaUsage);

  const sendChat = useWorkspaceStore((s) => s.sendChat);
  const draftOnCanvas = useWorkspaceStore((s) => s.draftOnCanvas);
  const setDraftOnCanvas = useWorkspaceStore((s) => s.setDraftOnCanvas);
  const openArtifact = useWorkspaceStore((s) => s.openArtifact);
  const setLiveVoiceOpen = useWorkspaceStore((s) => s.setLiveVoiceOpen);
  const inboxAlerts = useWorkspaceStore((s) => s.inboxAlerts);
  const dismissInboxAlert = useWorkspaceStore((s) => s.dismissInboxAlert);
  const swarmRuns = useWorkspaceStore((s) => s.swarmRuns);
  const setWorkspaceMode = useLayoutStore((s) => s.setWorkspaceMode);
  const continueInterruptedChat = useWorkspaceStore((s) => s.continueInterruptedChat);
  const composerDraftRequest = useWorkspaceStore((s) => s.composerDraftRequest);
  const consumeComposerDraftRequest = useWorkspaceStore((s) => s.consumeComposerDraftRequest);
  const runFlow = useWorkspaceStore((s) => s.runFlow);
  const editAndResendMessage = useWorkspaceStore((s) => s.editAndResendMessage);
  const revertToBeforeMessage = useWorkspaceStore((s) => s.revertToBeforeMessage);
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const pinnedDocs = useWorkspaceStore((s) => s.pinnedDocs);
  const refreshPinnedDocs = useWorkspaceStore((s) => s.refreshPinnedDocs);
  const forkChatSessionFromMessage = useWorkspaceStore((s) => s.forkChatSessionFromMessage);
  const toggleSessionDocTag = useWorkspaceStore((s) => s.toggleSessionDocTag);
  const attachSessionWorktree = useWorkspaceStore((s) => s.attachSessionWorktree);
  const mergeActiveSessionWorktree = useWorkspaceStore((s) => s.mergeActiveSessionWorktree);
  const discardActiveSessionWorktree = useWorkspaceStore((s) => s.discardActiveSessionWorktree);
  const setArenaOpen = useWorkspaceStore((s) => s.setArenaOpen);
  const [snipModalOpen, setSnipModalOpen] = useState(false);
  const createChatSession = useWorkspaceStore((s) => s.createChatSession);
  const selectChatSession = useWorkspaceStore((s) => s.selectChatSession);
  const closeChatSession = useWorkspaceStore((s) => s.closeChatSession);
  const renameChatSession = useWorkspaceStore((s) => s.renameChatSession);
  const toggleSessionSkillTag = useWorkspaceStore((s) => s.toggleSessionSkillTag);
  const toggleSessionFileTag = useWorkspaceStore((s) => s.toggleSessionFileTag);
  const toggleSessionNodeTag = useWorkspaceStore((s) => s.toggleSessionNodeTag);
  const toggleSessionWorkflowTag = useWorkspaceStore((s) => s.toggleSessionWorkflowTag);
  const toggleSessionPinnedAgent = useWorkspaceStore((s) => s.toggleSessionPinnedAgent);
  const clearSessionTags = useWorkspaceStore((s) => s.clearSessionTags);
  const launchSubagentDirect = useWorkspaceStore((s) => s.launchSubagentDirect);
  const addMemoryTask = useWorkspaceStore((s) => s.addMemoryTask);
  const toggleMemoryTaskDone = useWorkspaceStore((s) => s.toggleMemoryTaskDone);
  const markAllMemoryTasksDone = useWorkspaceStore((s) => s.markAllMemoryTasksDone);
  const clearCompletedMemoryTasks = useWorkspaceStore((s) => s.clearCompletedMemoryTasks);
  const deleteMemoryTask = useWorkspaceStore((s) => s.deleteMemoryTask);
  const toggleChatMessageChecklistItem = useWorkspaceStore(
    (s) => s.toggleChatMessageChecklistItem
  );
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);
  const clearChatSession = useWorkspaceStore((s) => s.clearChatSession);
  const compactChatSession = useWorkspaceStore((s) => s.compactChatSession);
  const exportChatMarkdown = useWorkspaceStore((s) => s.exportChatMarkdown);
  const pickChatAttachments = useWorkspaceStore((s) => s.pickChatAttachments);
  const addInlineAttachment = useWorkspaceStore((s) => s.addInlineAttachment);
  const removePendingAttachment = useWorkspaceStore((s) => s.removePendingAttachment);
  const stopRun = useWorkspaceStore((s) => s.stopRun);
  const setScopedNode = useWorkspaceStore((s) => s.setScopedNode);
  const setActiveModel = useWorkspaceStore((s) => s.setActiveModel);
  const setEffort = useWorkspaceStore((s) => s.setEffort);
  const setApprovalMode = useWorkspaceStore((s) => s.setApprovalMode);
  const applyFlowPatch = useWorkspaceStore((s) => s.applyFlowPatch);
  const openSettings = useWorkspaceStore((s) => s.openSettings);

  const openPanel = useLayoutStore((s) => s.openPanel);

  const [input, setInput] = useState('');
  const [composerMode, setComposerMode] = useState<'write' | 'preview'>('write');
  const [showMdBar, setShowMdBar] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [narrowHistoryOverlay, setNarrowHistoryOverlay] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [panelWidth, setPanelWidth] = useState(960);
  const panelRootRef = useRef<HTMLDivElement>(null);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameSessionDraft, setRenameSessionDraft] = useState('');
  const cancelRenameSessionRef = useRef(false);
  const [previewAttachment, setPreviewAttachment] = useState<ChatAttachment | null>(null);
  const [tasksExpanded, setTasksExpanded] = useState(false);
  const [quickTaskDraft, setQuickTaskDraft] = useState('');
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [modelOpen, setModelOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [chatActionsOpen, setChatActionsOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [usagePos, setUsagePos] = useState<{ top: number; left: number }>({ top: 76, left: 16 });
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [plusMenuView, setPlusMenuView] = useState<
    'root' | 'skills' | 'files' | 'nodes' | 'workflows' | 'agents'
  >('root');
  const [plusSearch, setPlusSearch] = useState('');
  const [plusPos, setPlusPos] = useState<{ bottom: number; left: number }>({ bottom: 108, left: 16 });
  const [suggestionIdx, setSuggestionIdx] = useState(0);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceStarting, setVoiceStarting] = useState(false);
  const [voiceTranscribing, setVoiceTranscribing] = useState(false);
  const [voiceStatusText, setVoiceStatusText] = useState('');
  const [voiceProgressPct, setVoiceProgressPct] = useState<number | null>(null);
  const [voiceElapsedSec, setVoiceElapsedSec] = useState(0);
  const [voiceWaveNorm, setVoiceWaveNorm] = useState(0);
  const voiceRawLevelRef = useRef(0);
  const voiceWantedRef = useRef(false);
  const browserRecorderRef = useRef<BrowserMicRecorder | null>(null);

  const [queuedPrompt, setQueuedPrompt] = useState<string | null>(null);
  const prevRunningRef = useRef(isRunning);
  const [subagentModalOpen, setSubagentModalOpen] = useState(false);
  const [subagentAgentKey, setSubagentAgentKey] = useState('');
  const [subagentRole, setSubagentRole] = useState<'explore' | 'plan' | 'code' | 'review'>('explore');
  const [subagentTask, setSubagentTask] = useState('');
  const [changesExpanded, setChangesExpanded] = useState(false);

  const modelRef = useRef<HTMLButtonElement>(null);
  const optionsRef = useRef<HTMLButtonElement>(null);
  const chatActionsRef = useRef<HTMLButtonElement>(null);
  const usageBtnRef = useRef<HTMLButtonElement>(null);
  const usagePopRef = useRef<HTMLDivElement>(null);
  const plusBtnRef = useRef<HTMLButtonElement>(null);
  const plusPopRef = useRef<HTMLDivElement>(null);
  const plusSearchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const programmaticRafRef = useRef<number | null>(null);

  const activeSession = useMemo(
    () => chatSessions.find((s) => s.id === activeChatSessionId) ?? chatSessions[0],
    [chatSessions, activeChatSessionId]
  );
  const taggedSkillIds = activeSession?.taggedSkills ?? [];
  const taggedFilePaths = activeSession?.taggedFiles ?? [];
  const taggedNodeIds = activeSession?.taggedNodeIds ?? [];
  const taggedWorkflowIds = activeSession?.taggedWorkflows ?? [];
  const pinnedAgents = activeSession?.pinnedAgents ?? [];
  const totalTags =
    taggedSkillIds.length +
    taggedFilePaths.length +
    taggedNodeIds.length +
    taggedWorkflowIds.length +
    pinnedAgents.length;

  const availableAgentsList = useMemo(() => {
    const out: { key: string; provider: string; providerName: string; model: string }[] = [];
    for (const p of getConnectedProviders(providers)) {
      for (const m of p.models) {
        out.push({ key: `${p.id}:${m}`, provider: p.id, providerName: p.shortName, model: m });
      }
    }
    return out;
  }, [providers]);

  const workspaceFiles = useMemo(
    () => files.filter((f) => !f.isDir && !f.isAxonweft),
    [files]
  );

  const slashMatch = useMemo(() => {
    if (!input.startsWith('/') || input.includes('\n') || input.includes(' ')) return null;
    return input.toLowerCase();
  }, [input]);

  const slashSuggestions = useMemo(() => {
    if (slashMatch === null) return [];
    return SLASH_COMMANDS.filter(
      (item) =>
        item.cmd.startsWith(slashMatch) ||
        item.label.toLowerCase().includes(slashMatch.slice(1))
    );
  }, [slashMatch]);

  const inlineMentionMatch = useMemo(() => {
    if (slashMatch !== null) return null;
    const match = input.match(/(?:^|\s)@([^\s]*)$/);
    return match ? match[1].toLowerCase() : null;
  }, [input, slashMatch]);

  const inlineSuggestions = useMemo(() => {
    if (inlineMentionMatch === null) return [];
    const q = inlineMentionMatch;
    const out: {
      kind: 'skill' | 'file' | 'node' | 'workflow' | 'agent';
      id: string;
      label: string;
      hint: string;
      tagged: boolean;
    }[] = [];
    for (const ag of availableAgentsList) {
      if (out.length >= 4) break;
      if (!q || ag.key.toLowerCase().includes(q) || ag.providerName.toLowerCase().includes(q)) {
        out.push({
          kind: 'agent',
          id: ag.key,
          label: ag.key,
          hint: 'subagent',
          tagged: pinnedAgents.includes(ag.key),
        });
      }
    }
    for (const wf of workflows) {
      if (out.length >= 8) break;
      if (!q || wf.name.toLowerCase().includes(q)) {
        out.push({
          kind: 'workflow',
          id: wf.id,
          label: wf.name,
          hint: `workflow (${wf.graph.nodes.length}n)`,
          tagged: taggedWorkflowIds.includes(wf.id),
        });
      }
    }
    for (const sk of skills) {
      if (!q || sk.name.toLowerCase().includes(q) || sk.scope.toLowerCase().includes(q)) {
        out.push({
          kind: 'skill',
          id: sk.id,
          label: sk.name,
          hint: `skill (${sk.scope})`,
          tagged: taggedSkillIds.includes(sk.id),
        });
      }
      if (out.length >= 14) break;
    }
    for (const f of workspaceFiles) {
      if (out.length >= 20) break;
      if (!q || f.path.toLowerCase().includes(q)) {
        out.push({
          kind: 'file',
          id: f.path,
          label: f.path,
          hint: 'file',
          tagged: taggedFilePaths.includes(f.path),
        });
      }
    }
    for (const n of graph?.nodes ?? []) {
      if (out.length >= 24) break;
      if (!q || n.title.toLowerCase().includes(q) || n.tag.toLowerCase().includes(q)) {
        out.push({
          kind: 'node',
          id: n.id,
          label: n.title,
          hint: `node (${n.tag})`,
          tagged: taggedNodeIds.includes(n.id),
        });
      }
    }
    return out.slice(0, 10);
  }, [
    inlineMentionMatch,
    availableAgentsList,
    workflows,
    skills,
    workspaceFiles,
    graph,
    pinnedAgents,
    taggedWorkflowIds,
    taggedSkillIds,
    taggedFilePaths,
    taggedNodeIds,
  ]);

  useEffect(() => {
    setSuggestionIdx(0);
  }, [slashMatch, inlineMentionMatch]);

  const runSlashCommand = useCallback(
    (cmd: string) => {
      if (cmd === '/agent') {
        const first = availableAgentsList[0];
        setInput(first ? `/agent ${first.key} ` : '/agent claude:model ');
        composerRef.current?.focus();
        return;
      }
      const customTpl = (globalConfig?.promptTemplates ?? []).find(
        (t) => `/${t.slashName.replace(/^\//, '').toLowerCase()}` === cmd.toLowerCase()
      );
      if (customTpl) {
        setInput(customTpl.body);
        composerRef.current?.focus();
        return;
      }
      setInput('');
      if (cmd === '/compare') {
        setArenaOpen(true, 'compare');
      } else if (cmd === '/jury') {
        setArenaOpen(true, 'jury');
      } else if (cmd === '/adversarial') {
        setArenaOpen(true, 'adversarial');
      } else if (cmd === '/worktree') {
        void attachSessionWorktree();
      } else if (cmd === '/snip') {
        setSnipModalOpen(true);
      } else if (cmd === '/memory') {
        openPanel('memory');
      } else if (cmd === '/canvas') {
        openPanel('canvas');
      } else if (cmd === '/check-updates') {
        void checkForUpdates({ silent: false });
      } else if (cmd === '/continue') {
        void continueInterruptedChat();
      } else if (cmd === '/undo') {
        const lastUser = [...chat].reverse().find((m) => m.role === 'user');
        if (lastUser) {
          void revertToBeforeMessage(lastUser.id);
        } else {
          useWorkspaceStore.getState().showToast('No user turn to undo', 'info');
        }
      } else if (cmd === '/plan') {
        void runFlow(true);
      } else if (cmd === '/run') {
        void runFlow(false);
      } else if (cmd === '/compact') {
        void compactChatSession();
      } else if (cmd === '/clear') {
        void clearChatSession();
      } else if (cmd === '/new') {
        createChatSession();
      } else if (cmd === '/browser') {
        openPanel('browser');
      } else if (cmd === '/terminal') {
        openPanel('terminal');
      } else if (cmd === '/export') {
        void exportChatMarkdown();
      }
    },
    [
      availableAgentsList,
      chat,
      checkForUpdates,
      continueInterruptedChat,
      revertToBeforeMessage,
      runFlow,
      compactChatSession,
      clearChatSession,
      createChatSession,
      openPanel,
      exportChatMarkdown,
    ]
  );

  const applyInlineTag = (item: {
    kind: 'skill' | 'file' | 'node' | 'workflow' | 'agent';
    id: string;
  }) => {
    if (item.kind === 'skill') toggleSessionSkillTag(item.id);
    else if (item.kind === 'file') toggleSessionFileTag(item.id);
    else if (item.kind === 'workflow') toggleSessionWorkflowTag(item.id);
    else if (item.kind === 'agent') toggleSessionPinnedAgent(item.id);
    else toggleSessionNodeTag(item.id);
    setInput((prev) => prev.replace(/(?:^|\s)@[^\s]*$/, (m) => (m.startsWith(' ') ? ' ' : '')));
  };

  /*
      Wrap or insert Markdown syntax around the current selection in the chat
      composer while preserving cursor focus for seamless .md authoring.
  */
  const applyMarkdownFormat = (
    prefix: string,
    suffix = '',
    placeholder = 'text'
  ) => {
    const el = composerRef.current;
    if (!el) {
      setInput((prev) => `${prev}${prefix}${placeholder}${suffix}`);
      return;
    }
    const start = el.selectionStart ?? input.length;
    const end = el.selectionEnd ?? input.length;
    const selected = input.slice(start, end) || placeholder;
    const next = `${input.slice(0, start)}${prefix}${selected}${suffix}${input.slice(end)}`;
    setComposerMode('write');
    setInput(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const selStart = start + prefix.length;
      const selEnd = selStart + selected.length;
      el.setSelectionRange(selStart, selEnd);
    });
  };

  const cycleApprovalMode = () => {
    const order: ApprovalMode[] = ['default', 'acceptEdits', 'plan', 'auto'];
    const curIdx = order.indexOf(config?.approvalMode ?? 'default');
    const nextMode = order[(curIdx + 1) % order.length];
    void setApprovalMode(nextMode);
  };

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setIsNearBottom(true);
    programmaticScrollRef.current = true;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
    lastScrollTopRef.current = el.scrollTop;
    if (programmaticRafRef.current !== null) {
      window.cancelAnimationFrame(programmaticRafRef.current);
    }
    programmaticRafRef.current = window.requestAnimationFrame(() => {
      programmaticRafRef.current = null;
      if (scrollRef.current) {
        lastScrollTopRef.current = scrollRef.current.scrollTop;
      }
      programmaticScrollRef.current = false;
    });
  }, []);

  const handleTranscriptWheel = (ev: React.WheelEvent<HTMLDivElement>) => {
    if (ev.deltaY < 0) {
      stickToBottomRef.current = false;
      setIsNearBottom(false);
    }
  };

  const handleTranscriptScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const curTop = el.scrollTop;
    const dist = el.scrollHeight - curTop - el.clientHeight;
    if (programmaticScrollRef.current) {
      lastScrollTopRef.current = curTop;
      return;
    }
    if (curTop < lastScrollTopRef.current - 2) {
      stickToBottomRef.current = false;
      setIsNearBottom(false);
    } else if (dist <= 24) {
      stickToBottomRef.current = true;
      setIsNearBottom(true);
    } else if (!stickToBottomRef.current) {
      setIsNearBottom(false);
    }
    lastScrollTopRef.current = curTop;
  };

  useEffect(() => {
    const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    if (!inTauri) return;
    let active = true;
    let unlisten: (() => void) | null = null;
    void tauriApi.onVoiceEvent((ev) => {
      if (!active) return;
      if (ev.status === 'recording' || ev.status === 'listening') {
        if (!voiceWantedRef.current) return;
        setVoiceStarting(false);
        setVoiceActive(true);
        voiceRawLevelRef.current = typeof ev.level === 'number' ? ev.level : 0;
        setComposerMode('write');
      } else if (ev.status === 'level') {
        if (!voiceWantedRef.current) return;
        if (typeof ev.level === 'number') {
          voiceRawLevelRef.current = ev.level;
        }
      } else if (ev.status === 'stopped') {
        voiceRawLevelRef.current = 0;
      } else if (ev.status === 'error') {
        voiceWantedRef.current = false;
        voiceRawLevelRef.current = 0;
        setVoiceStarting(false);
        setVoiceActive(false);
        setVoiceTranscribing(false);
        setVoiceStatusText('');
        setVoiceProgressPct(null);
        useWorkspaceStore
          .getState()
          .showToast(ev.detail || 'Microphone recording failed to start.', 'error');
      }
    }).then((fn) => {
      if (active) unlisten = fn;
      else fn();
    });
    return () => {
      active = false;
      voiceWantedRef.current = false;
      voiceRawLevelRef.current = 0;
      if (unlisten) unlisten();
      void tauriApi.voiceStopDictation().catch(() => {});
    };
  }, []);

  /*
      Smooth 60fps voice loudness envelope + live recording timer while the
      red mic is active so the concentric wave rings swell immediately when
      the user speaks louder and breathe gently between words.
  */
  useEffect(() => {
    if (!voiceActive) {
      setVoiceWaveNorm(0);
      setVoiceElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    let rafId = 0;
    let smoothed = 0.08;
    const timerId = window.setInterval(() => {
      setVoiceElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 250);

    const tick = (now: number) => {
      const rawNorm = Math.max(0, Math.min(1, voiceRawLevelRef.current / 100));
      const idleBreath = 0.06 + 0.04 * (0.5 + 0.5 * Math.sin(now * 0.0055));
      const target = Math.max(idleBreath, rawNorm);
      const alpha = target > smoothed ? 0.34 : 0.14;
      smoothed += (target - smoothed) * alpha;
      setVoiceWaveNorm(smoothed);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearInterval(timerId);
    };
  }, [voiceActive]);

  const appendTranscribedText = useCallback((phrase: string) => {
    const clean = phrase.trim();
    if (!clean) return;
    setComposerMode('write');
    setInput((prev) => {
      if (!prev) return clean;
      return /\s$/.test(prev) ? `${prev}${clean}` : `${prev} ${clean}`;
    });
    window.setTimeout(() => composerRef.current?.focus(), 20);
  }, []);

  const stopVoiceDictation = useCallback(
    async (discard = false) => {
      voiceWantedRef.current = false;
      voiceRawLevelRef.current = 0;
      setVoiceStarting(false);
      setVoiceActive(false);

      const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
      if (inTauri) {
        try {
          const payload = await tauriApi.voiceStopDictation();
          if (discard || !payload) {
            return;
          }
          if (payload.durationMs < 150) {
            useWorkspaceStore
              .getState()
              .showToast('Recording was too short. Click the mic, speak, then click the red mic to convert.', 'info');
            return;
          }
          setVoiceTranscribing(true);
          setVoiceStatusText('Converting voice to text...');
          setVoiceProgressPct(null);
          const text = await transcribeRecordingPayload(
            payload,
            navigator.language || 'en-US',
            (status, pct) => {
              setVoiceStatusText(status);
              setVoiceProgressPct(pct);
            },
            useWorkspaceStore.getState().globalConfig?.voice?.whisperModel
          );
          if (text) {
            if (useWorkspaceStore.getState().globalConfig?.voice?.pushToTalkAutoSend) {
              void sendChat(text);
            } else {
              appendTranscribedText(text);
            }
          } else {
            useWorkspaceStore
              .getState()
              .showToast('No speech detected in recording. Check your microphone level and try again.', 'info');
          }
        } catch (err) {
          useWorkspaceStore
            .getState()
            .showToast(`Voice transcription failed: ${formatIpcError(err)}`, 'error');
        } finally {
          setVoiceTranscribing(false);
          setVoiceStatusText('');
          setVoiceProgressPct(null);
        }
        return;
      }

      const recorder = browserRecorderRef.current;
      browserRecorderRef.current = null;
      if (!recorder) return;

      const samples = recorder.stop();
      if (discard || samples.length < 1600) {
        return;
      }
      setVoiceTranscribing(true);
      setVoiceStatusText('Converting voice to text...');
      setVoiceProgressPct(null);
      try {
        const text = await transcribeFloat32WithWhisper(
          samples,
          (status, pct) => {
            setVoiceStatusText(status);
            setVoiceProgressPct(pct);
          },
          useWorkspaceStore.getState().globalConfig?.voice?.whisperModel
        );
        if (text) {
          if (useWorkspaceStore.getState().globalConfig?.voice?.pushToTalkAutoSend) {
            void sendChat(text);
          } else {
            appendTranscribedText(text);
          }
        } else {
          useWorkspaceStore
            .getState()
            .showToast('No speech detected in recording.', 'info');
        }
      } catch (err) {
        useWorkspaceStore
          .getState()
          .showToast(`Voice transcription failed: ${formatIpcError(err)}`, 'error');
      } finally {
        setVoiceTranscribing(false);
        setVoiceStatusText('');
        setVoiceProgressPct(null);
      }
    },
    [appendTranscribedText]
  );

  const toggleVoiceDictation = useCallback(async () => {
    if (voiceTranscribing) return;
    if (voiceActive || voiceStarting) {
      await stopVoiceDictation(false);
      return;
    }
    const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    setComposerMode('write');
    if (inTauri) {
      voiceWantedRef.current = true;
      voiceRawLevelRef.current = 0;
      setVoiceStarting(true);
      try {
        await tauriApi.voiceStartDictation(navigator.language || null);
      } catch (err) {
        voiceWantedRef.current = false;
        setVoiceStarting(false);
        setVoiceActive(false);
        useWorkspaceStore.getState().showToast(formatIpcError(err), 'error');
      }
      return;
    }

    try {
      setVoiceStarting(true);
      const recorder = new BrowserMicRecorder();
      await recorder.start((lvl) => {
        voiceRawLevelRef.current = lvl;
      });
      browserRecorderRef.current = recorder;
      setVoiceStarting(false);
      setVoiceActive(true);
    } catch (err) {
      setVoiceStarting(false);
      setVoiceActive(false);
      useWorkspaceStore.getState().showToast(formatIpcError(err), 'error');
    }
  }, [voiceActive, voiceStarting, voiceTranscribing, stopVoiceDictation]);

  useEffect(() => {
    const onGlobalKey = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'm') {
        ev.preventDefault();
        void toggleVoiceDictation();
      } else if (ev.altKey && ev.code === 'Space' && !ev.repeat) {
        ev.preventDefault();
        void toggleVoiceDictation();
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [toggleVoiceDictation]);

  useEffect(() => {
    return () => {
      if (programmaticRafRef.current !== null) {
        window.cancelAnimationFrame(programmaticRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    stickToBottomRef.current = true;
    setIsNearBottom(true);
    const raf = window.requestAnimationFrame(() => scrollToBottom(false));
    return () => window.cancelAnimationFrame(raf);
  }, [activeChatSessionId, scrollToBottom]);

  useEffect(() => {
    if (stickToBottomRef.current) {
      scrollToBottom(false);
    }
  }, [
    chat.length,
    streamingTurn?.segments.length,
    streamingTurn?.text.length,
    streamingTurn?.thinkingText.length,
    streamingTurn?.steps.length,
    scrollToBottom,
  ]);

  useEffect(() => {
    if (!composerDraftRequest) return;
    setInput(composerDraftRequest.text);
    consumeComposerDraftRequest(composerDraftRequest.nonce);
    window.requestAnimationFrame(() => {
      const el = composerRef.current;
      if (el) {
        el.focus();
        const len = composerDraftRequest.text.length;
        el.setSelectionRange(len, len);
      }
    });
  }, [composerDraftRequest, consumeComposerDraftRequest]);

  useEffect(() => {
    const el = panelRootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => setPanelWidth(el.clientWidth || 960);
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(180, Math.max(44, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [input]);

  useEffect(() => {
    if (!usageOpen) return;
    useWorkspaceStore.getState().pushOverlayBlock();
    const anchor = usageBtnRef.current;
    if (anchor) {
      const rect = anchor.getBoundingClientRect();
      const width = 316;
      setUsagePos({
        top: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 380)),
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      });
    }
    const onDown = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (
        usagePopRef.current &&
        !usagePopRef.current.contains(t) &&
        usageBtnRef.current &&
        !usageBtnRef.current.contains(t)
      ) {
        setUsageOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setUsageOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      useWorkspaceStore.getState().popOverlayBlock();
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [usageOpen]);

  useEffect(() => {
    if (!plusMenuOpen) {
      setPlusSearch('');
      setPlusMenuView('root');
      return;
    }
    useWorkspaceStore.getState().pushOverlayBlock();
    const anchor = plusBtnRef.current;
    if (anchor) {
      const rect = anchor.getBoundingClientRect();
      const width = 328;
      setPlusPos({
        bottom: Math.max(48, window.innerHeight - rect.top + 6),
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      });
    }
    window.setTimeout(() => plusSearchRef.current?.focus(), 0);
    const onDown = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (
        plusPopRef.current &&
        !plusPopRef.current.contains(t) &&
        plusBtnRef.current &&
        !plusBtnRef.current.contains(t)
      ) {
        setPlusMenuOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setPlusMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      useWorkspaceStore.getState().popOverlayBlock();
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [plusMenuOpen]);

  const scopedNode = graph?.nodes.find((n) => n.id === scopedNodeId) ?? null;
  const connectedProviders = getConnectedProviders(providers);
  const resolvedSelection = resolveActiveModelSelection(providers, config);
  const activeProviderId = resolvedSelection.providerId;
  const activeProviderName =
    resolvedSelection.provider?.shortName ??
    providers.find((p) => p.id === activeProviderId)?.shortName ??
    activeProviderId;
  const activeModel = resolvedSelection.model;
  const activeEffort = config?.effort ?? 'High';
  const activeMode = config?.approvalMode ?? 'default';
  const providerReady = resolvedSelection.connected;

  const modelSections: PopoverSection[] = [
    ...(connectedProviders.length > 0
      ? connectedProviders.map((p) => ({
          title: `${p.name} (${p.models.length})`,
          items: p.models.map((m) => ({
            id: `${p.id}:${m}`,
            label: m,
            icon: <ProviderIcon providerId={p.id} size={12} />,
            statusDot: 'ready' as const,
            active: activeProviderId === p.id && activeModel === m,
            onSelect: () => void setActiveModel(p.id, m),
          })),
        }))
      : [
          {
            items: [
              {
                id: 'no-connected-cli',
                label: 'No connected CLI models - click to configure',
                statusDot: 'warn' as const,
                onSelect: () => openSettings('providers'),
              },
            ],
          },
        ]),
    {
      items: [
        {
          id: 'manage-providers',
          label: 'Manage Connected CLIs...',
          icon: <Settings size={12} strokeWidth={1.75} />,
          onSelect: () => openSettings('providers'),
        },
      ],
    },
  ];

  useEffect(() => {
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = isRunning;
    if (wasRunning && !isRunning && queuedPrompt) {
      const next = queuedPrompt;
      setQueuedPrompt(null);
      stickToBottomRef.current = true;
      setIsNearBottom(true);
      void sendChat(next);
    }
  }, [isRunning, queuedPrompt, sendChat]);

  const handleSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (voiceActive || voiceStarting) {
      void stopVoiceDictation(true);
    }
    const trimmed = input.trim();
    if (!trimmed && pendingAttachments.length === 0) return;
    if (isRunning) {
      if (trimmed) {
        setQueuedPrompt((prev) => (prev ? `${prev}\n${trimmed}` : trimmed));
        setInput('');
        useWorkspaceStore.getState().showToast('Queued follow-up for when current turn finishes', 'info');
      }
      return;
    }
    const agentMatch = trimmed.match(
      /^\/agent\s+([^\s:]+)(?::([^\s]+))?(?:\s+--role\s+(explore|plan|code|review))?\s+([\s\S]+)$/i
    );
    if (agentMatch) {
      const [, prov, mdl, roleFlag, taskBody] = agentMatch;
      const targetProv = providers.find((p) => p.id.toLowerCase() === prov.toLowerCase());
      const resolvedProv = targetProv?.id ?? prov;
      const resolvedModel = mdl || targetProv?.models[0] || '';
      setInput('');
      setComposerMode('write');
      stickToBottomRef.current = true;
      setIsNearBottom(true);
      void launchSubagentDirect(resolvedProv, resolvedModel, roleFlag || 'code', taskBody);
      return;
    }
    const exactSlash = SLASH_COMMANDS.find((item) => item.cmd === trimmed.toLowerCase());
    if (exactSlash && pendingAttachments.length === 0) {
      runSlashCommand(exactSlash.cmd);
      return;
    }
    const prompt = input;
    setInput('');
    setComposerMode('write');
    stickToBottomRef.current = true;
    setIsNearBottom(true);
    void sendChat(prompt);
  };

  const handlePaste = (ev: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = ev.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (!file) continue;
        ev.preventDefault();
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          const commaIdx = result.indexOf(',');
          const b64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : '';
          if (!b64) return;
          const ext = item.type.split('/')[1] || 'png';
          addInlineAttachment({
            id: `paste-${Date.now().toString(36)}`,
            name: `pasted-image.${ext}`,
            path: `clipboard://pasted-image.${ext}`,
            mimeType: item.type,
            isImage: true,
            byteSize: file.size,
            base64Data: b64,
            textExcerpt: null,
          });
        };
        reader.readAsDataURL(file);
      } else if (item.type.startsWith('video/')) {
        const file = item.getAsFile();
        if (!file) continue;
        ev.preventDefault();
        void extractVideoKeyFrames(file, 4)
          .then((frames) => {
            for (const f of frames) addInlineAttachment(f);
            useWorkspaceStore
              .getState()
              .showToast(`Extracted ${frames.length} vision key-frames from ${file.name}`, 'success');
          })
          .catch(() => {
            useWorkspaceStore.getState().showToast('Could not extract frames from video', 'error');
          });
      }
    }
  };

  const modeLabel = MODE_ITEMS.find((m) => m.id === activeMode)?.label ?? 'Ask';
  const compactThreshold = config?.autoCompactPct ?? 85;
  const shouldSuggestCompact = modelUsage.contextPct >= compactThreshold && chat.length > 0;
  const hasLiveSession = Boolean(activeSession?.sessionIds?.[activeProviderId]);
  const isRateLimited = Boolean(
    modelUsage.rateLimitStatus && /limit|reject/i.test(modelUsage.rateLimitStatus)
  );
  const highCtx = modelUsage.contextPct >= 75;
  const totalSessionTok = modelUsage.sessionInputTokens + modelUsage.sessionOutputTokens;
  const showStreamingHere = Boolean(
    streamingTurn && (!runningChatSessionId || runningChatSessionId === activeChatSessionId)
  );

  const quotaMatchesProvider = quotaUsage?.provider === activeProviderId;
  const liveMatchesProvider = modelUsage.lastProvider === activeProviderId;

  const effectiveFiveHour: QuotaWindow | null =
    isRunning && liveMatchesProvider && modelUsage.fiveHourUtilization !== null
      ? {
          label: '5-hour limit',
          usedPercent: modelUsage.fiveHourUtilization,
          resetsAt: modelUsage.fiveHourResetsAt ?? (quotaMatchesProvider ? quotaUsage?.fiveHour?.resetsAt : null),
          status: modelUsage.rateLimitStatus,
        }
      : quotaMatchesProvider && quotaUsage?.fiveHour
        ? quotaUsage.fiveHour
        : liveMatchesProvider && modelUsage.fiveHourUtilization !== null
          ? {
              label: '5-hour limit',
              usedPercent: modelUsage.fiveHourUtilization,
              resetsAt: modelUsage.fiveHourResetsAt,
              status: modelUsage.rateLimitStatus,
            }
          : null;

  const effectiveWeekly: QuotaWindow | null =
    isRunning && liveMatchesProvider && modelUsage.weeklyUtilization !== null
      ? {
          label: 'Weekly limit',
          usedPercent: modelUsage.weeklyUtilization,
          resetsAt: modelUsage.weeklyResetsAt ?? (quotaMatchesProvider ? quotaUsage?.weekly?.resetsAt : null),
          status: modelUsage.rateLimitStatus,
        }
      : quotaMatchesProvider && quotaUsage?.weekly
        ? quotaUsage.weekly
        : liveMatchesProvider && modelUsage.weeklyUtilization !== null
          ? {
              label: 'Weekly limit',
              usedPercent: modelUsage.weeklyUtilization,
              resetsAt: modelUsage.weeklyResetsAt,
              status: modelUsage.rateLimitStatus,
            }
          : null;

  const effectiveModelWeekly: QuotaWindow | null =
    quotaMatchesProvider && quotaUsage?.modelWeekly ? quotaUsage.modelWeekly : null;

  const primaryWeeklyForPill = effectiveModelWeekly ?? effectiveWeekly;

  const tagQ = plusSearch.trim().toLowerCase();
  const filteredSkills = skills.filter(
    (sk) =>
      !tagQ ||
      sk.name.toLowerCase().includes(tagQ) ||
      sk.scope.toLowerCase().includes(tagQ) ||
      sk.description.toLowerCase().includes(tagQ)
  );
  const filteredFiles = workspaceFiles.filter(
    (f) => !tagQ || f.path.toLowerCase().includes(tagQ)
  );
  const filteredNodes = (graph?.nodes ?? []).filter(
    (n) => !tagQ || n.title.toLowerCase().includes(tagQ) || n.tag.toLowerCase().includes(tagQ)
  );
  const filteredWorkflows = workflows.filter(
    (w) => !tagQ || w.name.toLowerCase().includes(tagQ)
  );
  const filteredAgents = availableAgentsList.filter(
    (a) =>
      !tagQ ||
      a.key.toLowerCase().includes(tagQ) ||
      a.providerName.toLowerCase().includes(tagQ)
  );

  const showSearchResults = tagQ.length > 0;
  const showSkillsList = showSearchResults || plusMenuView === 'skills';
  const showFilesList = showSearchResults || plusMenuView === 'files';
  const showNodesList = showSearchResults || plusMenuView === 'nodes';
  const showWorkflowsList = showSearchResults || plusMenuView === 'workflows';
  const showAgentsList = showSearchResults || plusMenuView === 'agents';
  const memoryTasks = projectMemory?.tasks ?? [];
  const openMemoryTasks = memoryTasks.filter((t) => t.status !== 'done').length;
  const completedTaskKeys = useMemo(
    () =>
      new Set(
        memoryTasks
          .filter((t) => t.status === 'done')
          .map((t) => normalizeTaskTitleKey(t.title))
          .filter(Boolean)
      ),
    [memoryTasks]
  );

  const handlePreviewAttachment = useCallback(
    (att: ChatAttachment) => {
      if (att.path && !att.path.startsWith('clipboard://')) {
        void openMediaOrFile(att.path, true);
        return;
      }
      if (att.isImage && att.base64Data) {
        setPreviewAttachment(att);
        return;
      }
      if (att.textExcerpt) {
        setPreviewAttachment(att);
      }
    },
    [openMediaOrFile]
  );

  const startHistoryRename = (sessionId: string, currentTitle: string) => {
    cancelRenameSessionRef.current = false;
    setRenamingSessionId(sessionId);
    setRenameSessionDraft(currentTitle);
  };

  const commitHistoryRename = () => {
    if (cancelRenameSessionRef.current) {
      cancelRenameSessionRef.current = false;
      setRenamingSessionId(null);
      return;
    }
    if (renamingSessionId && renameSessionDraft.trim()) {
      renameChatSession(renamingSessionId, renameSessionDraft.trim());
    }
    setRenamingSessionId(null);
  };

  const { todaySessions, earlierSessions } = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    const filtered = chatSessions.filter(
      (s) =>
        !q ||
        s.title.toLowerCase().includes(q) ||
        s.messages.some((m) => m.text.toLowerCase().includes(q))
    );
    const todayKey = new Date().toDateString();
    const today: typeof filtered = [];
    const earlier: typeof filtered = [];
    for (const s of filtered) {
      const dt = new Date(s.updatedAt || s.createdAt);
      if (!Number.isNaN(dt.getTime()) && dt.toDateString() === todayKey) {
        today.push(s);
      } else {
        earlier.push(s);
      }
    }
    return { todaySessions: today, earlierSessions: earlier };
  }, [chatSessions, historySearch]);

  const renderSessionRow = (sess: (typeof chatSessions)[number]) => {
    const active = sess.id === activeChatSessionId;
    const running = isRunning && runningChatSessionId === sess.id;
    const isRenaming = renamingSessionId === sess.id;
    return (
      <div
        key={sess.id}
        onClick={() => selectChatSession(sess.id)}
        onDoubleClick={(ev) => {
          ev.stopPropagation();
          startHistoryRename(sess.id, sess.title);
        }}
        title={`${sess.title} (double-click to rename)`}
        className={`group/hrow h-9 px-2.5 rounded-xl flex items-center justify-between gap-2 cursor-pointer transition-all ${
          active
            ? 'glass-pill text-[var(--foreground)] font-medium'
            : 'border border-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.045]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {running ? (
            <Loader2 size={12} strokeWidth={2} className="animate-spin text-[var(--accent)] shrink-0" />
          ) : (
            <MessageSquare
              size={12}
              strokeWidth={1.75}
              className={active ? 'text-[var(--accent)] shrink-0' : 'opacity-60 shrink-0'}
            />
          )}
          {isRenaming ? (
            <input
              autoFocus
              value={renameSessionDraft}
              onFocus={(ev) => ev.currentTarget.select()}
              onClick={(ev) => ev.stopPropagation()}
              onDoubleClick={(ev) => ev.stopPropagation()}
              onChange={(ev) => setRenameSessionDraft(ev.target.value)}
              onBlur={commitHistoryRename}
              onKeyDown={(ev) => {
                ev.stopPropagation();
                if (ev.key === 'Enter') {
                  ev.preventDefault();
                  commitHistoryRename();
                } else if (ev.key === 'Escape') {
                  ev.preventDefault();
                  cancelRenameSessionRef.current = true;
                  setRenamingSessionId(null);
                }
              }}
              className="w-full h-6 px-2 rounded-md glass-well shadow-[0_0_12px_-3px_var(--accent)] text-xs text-[var(--foreground)] focus:outline-none"
            />
          ) : (
            <span className="text-xs truncate">{sess.title}</span>
          )}
        </div>
        {!isRenaming && (
          <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover/hrow:opacity-100 transition-opacity">
            <button
              type="button"
              title="Rename chat"
              onClick={(ev) => {
                ev.stopPropagation();
                startHistoryRename(sess.id, sess.title);
              }}
              className="h-5 w-5 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)]"
            >
              <Pencil size={10} strokeWidth={1.75} />
            </button>
            {chatSessions.length > 1 && (
              <button
                type="button"
                title={`Delete ${sess.title}`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  closeChatSession(sess.id);
                }}
                className="h-5 w-5 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--background)]"
              >
                <X size={10} strokeWidth={1.75} />
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const showHistoryInline = historyOpen && panelWidth >= 880;
  const showHistoryDrawer = showHistoryInline || (narrowHistoryOverlay && panelWidth < 880);
  const stageWidth = showHistoryInline ? Math.max(280, panelWidth - 228) : panelWidth;
  const heroGridColsClass =
    stageWidth >= 680 ? 'grid-cols-4' : stageWidth >= 380 ? 'grid-cols-2' : 'grid-cols-1';

  return (
    <div
      ref={panelRootRef}
      className="relative flex-1 min-h-0 flex flex-row bg-transparent overflow-hidden"
    >
      {showHistoryDrawer && (
        <aside
          className={
            showHistoryInline
              ? 'w-[228px] shrink-0 bg-black/[0.10] shadow-[8px_0_24px_-8px_rgba(0,2,12,0.68)] flex flex-col overflow-hidden'
              : 'absolute left-0 top-0 bottom-0 z-30 w-[236px] glass-modal flex flex-col overflow-hidden'
          }
        >
          <div className="h-11 px-3 flex items-center justify-between gap-2 shrink-0">
            <span className="text-xs font-medium text-[var(--foreground)] tracking-[-0.01em]">
              Work Inbox
            </span>
            <button
              type="button"
              title="New Chat"
              onClick={() => createChatSession()}
              className="h-7 w-7 rounded-lg glass-gem flex items-center justify-center shrink-0"
            >
              <Plus size={13} strokeWidth={2.2} />
            </button>
          </div>

          {(inboxAlerts.length > 0 || swarmRuns.some((r) => r.status === 'running')) && (
            <div className="px-2.5 pb-2 space-y-1 shrink-0">
              {swarmRuns
                .filter((r) => r.status === 'running')
                .slice(0, 2)
                .map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setWorkspaceMode('swarm')}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-accent/15 text-left flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="flex items-center gap-1.5 min-w-0 text-[var(--foreground)]">
                      <Loader2 size={11} className="animate-spin text-[var(--accent)] shrink-0" />
                      <span className="truncate">{r.title}</span>
                    </span>
                    <span className="font-mono text-[9.5px] text-[var(--accent)] shrink-0">Team</span>
                  </button>
                ))}
              {inboxAlerts.slice(0, 2).map((al) => (
                <div
                  key={al.id}
                  className="px-2.5 py-1.5 rounded-xl glass-well flex items-center justify-between gap-1.5 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => setWorkspaceMode(al.swarmId ? 'swarm' : 'review')}
                    className="truncate text-left text-[var(--foreground)] hover:text-[var(--accent)]"
                  >
                    {al.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissInboxAlert(al.id)}
                    className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] shrink-0"
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="px-3 pb-2.5 shrink-0">
            <div className="relative">
              <Search
                size={12}
                strokeWidth={1.75}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)] pointer-events-none"
              />
              <input
                type="text"
                value={historySearch}
                onChange={(ev) => setHistorySearch(ev.target.value)}
                placeholder="Search chats..."
                className="w-full h-8 pl-8 pr-3 rounded-lg glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none transition-colors"
              />
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll px-2.5 pb-3 space-y-3">
            {todaySessions.length > 0 && (
              <div className="space-y-1">
                <div className="px-2 text-[10px] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
                  Today
                </div>
                {todaySessions.map(renderSessionRow)}
              </div>
            )}
            {earlierSessions.length > 0 && (
              <div className="space-y-1">
                <div className="px-2 text-[10px] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
                  Earlier
                </div>
                {earlierSessions.map(renderSessionRow)}
              </div>
            )}
            {todaySessions.length === 0 && earlierSessions.length === 0 && (
              <div className="px-2 py-6 text-center text-[11px] text-[var(--muted-foreground)]">
                No matching chats.
              </div>
            )}
          </div>
        </aside>
      )}

      <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-transparent overflow-hidden">
        <div className="h-10 px-3.5 shadow-[0_6px_18px_-10px_rgba(0,2,12,0.62)] bg-white/[0.015] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              title={showHistoryDrawer ? 'Hide Chat History' : 'Show Chat History'}
              onClick={() => {
                if (panelWidth >= 880) {
                  setHistoryOpen((o) => !o);
                } else {
                  setNarrowHistoryOverlay((o) => !o);
                }
              }}
              className={`h-7 w-7 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
                showHistoryDrawer
                  ? 'text-[var(--accent)] bg-card/70'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]'
              }`}
            >
              {showHistoryDrawer ? (
                <PanelLeftClose size={14} strokeWidth={1.75} />
              ) : (
                <PanelLeft size={14} strokeWidth={1.75} />
              )}
            </button>

            {!showHistoryInline && (
              <button
                type="button"
                title="New Chat Session"
                onClick={() => createChatSession()}
                className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors shrink-0"
              >
                <Plus size={14} strokeWidth={1.75} />
              </button>
            )}

            <span
              onDoubleClick={() => {
                if (activeSession) startHistoryRename(activeSession.id, activeSession.title);
              }}
              title="Double-click to rename active chat"
              className="text-xs font-medium text-[var(--foreground)] truncate max-w-[180px] cursor-text"
            >
              {activeSession?.title ?? 'New Chat'}
            </span>

            <button
              ref={usageBtnRef}
              type="button"
              onClick={() => setUsageOpen((o) => !o)}
              title="Inspect Context Window, 5-Hour Limit, Weekly Limit & Token Usage"
              className="flex items-center gap-1.5 min-w-0 h-6 px-2.5 rounded-lg glass-pill text-[11px] font-mono overflow-hidden"
            >
              <Cpu
                size={11}
                strokeWidth={1.75}
                className={
                  isRateLimited
                    ? 'text-[var(--error)] shrink-0'
                    : highCtx
                      ? 'text-[var(--warning)] shrink-0'
                      : 'text-[var(--accent)] shrink-0'
                }
              />
              <span
                className={
                  highCtx
                    ? 'text-[var(--warning)] tabular-nums'
                    : 'text-[var(--muted-foreground)] tabular-nums'
                }
              >
                {modelUsage.contextPct}%
              </span>
              {isRateLimited ? (
                <span className="text-[var(--error)] truncate">Limited</span>
              ) : totalSessionTok > 0 ? (
                <span className="text-[var(--muted-foreground)] truncate tabular-nums">
                  / {formatTokensShort(totalSessionTok)}
                </span>
              ) : hasLiveSession ? (
                <span className="text-[var(--success)] truncate">linked</span>
              ) : null}
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              ref={chatActionsRef}
              type="button"
              title="Session Actions (Subagent, Compact, Export, Clear)"
              onClick={() => setChatActionsOpen((o) => !o)}
              className={`h-7 w-7 rounded-lg flex items-center justify-center transition-colors ${
                chatActionsOpen || subagentModalOpen
                  ? 'glass-neu-tile-open text-[var(--accent)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.07]'
              }`}
            >
              <MoreHorizontal size={15} strokeWidth={1.85} />
            </button>
          </div>
        </div>

      {subagentModalOpen && (
        <div className="mx-3 mt-2 px-3.5 py-3 rounded-2xl glass-card space-y-2 text-xs shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--foreground)] inline-flex items-center gap-1.5">
              <Bot size={12} strokeWidth={1.75} className="text-[var(--accent)]" />
              <span>Launch Cross-CLI Subagent</span>
            </span>
            <button
              type="button"
              onClick={() => setSubagentModalOpen(false)}
              className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              <X size={11} strokeWidth={1.75} />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_110px] gap-1.5">
            <select
              value={subagentAgentKey || availableAgentsList[0]?.key || ''}
              onChange={(ev) => setSubagentAgentKey(ev.target.value)}
              className="h-7 px-2 rounded-md bg-[var(--background)] border border-[var(--card-border)] font-mono text-[11px] text-[var(--foreground)] focus:outline-none focus:border-[var(--accent)]"
            >
              {availableAgentsList.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.providerName} / {a.model}
                </option>
              ))}
            </select>
            <select
              value={subagentRole}
              onChange={(ev) =>
                setSubagentRole(ev.target.value as 'explore' | 'plan' | 'code' | 'review')
              }
              className="h-7 px-2 rounded-md bg-[var(--background)] border border-[var(--card-border)] text-[11px] text-[var(--foreground)] focus:outline-none focus:border-[var(--accent)] capitalize"
            >
              <option value="explore">Explore</option>
              <option value="plan">Plan</option>
              <option value="code">Code</option>
              <option value="review">Review</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              autoFocus
              type="text"
              value={subagentTask}
              onChange={(ev) => setSubagentTask(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' && subagentTask.trim()) {
                  ev.preventDefault();
                  const chosen =
                    availableAgentsList.find((a) => a.key === subagentAgentKey) ??
                    availableAgentsList[0];
                  if (!chosen) return;
                  const taskBody = subagentTask.trim();
                  setSubagentTask('');
                  setSubagentModalOpen(false);
                  void launchSubagentDirect(chosen.provider, chosen.model, subagentRole, taskBody);
                }
              }}
              placeholder="Delegate focused task (shared memory stays synced)..."
              className="flex-1 h-7 px-2.5 rounded-md bg-[var(--background)] border border-[var(--card-border)] text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              disabled={!subagentTask.trim() || availableAgentsList.length === 0}
              onClick={() => {
                const chosen =
                  availableAgentsList.find((a) => a.key === subagentAgentKey) ??
                  availableAgentsList[0];
                if (!chosen || !subagentTask.trim()) return;
                const taskBody = subagentTask.trim();
                setSubagentTask('');
                setSubagentModalOpen(false);
                void launchSubagentDirect(chosen.provider, chosen.model, subagentRole, taskBody);
              }}
              className="h-7 px-2.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium disabled:opacity-35 shrink-0"
            >
              Run
            </button>
          </div>
        </div>
      )}

      {shouldSuggestCompact && (
        <div className="mx-3 mt-2 px-3.5 py-2 rounded-xl bg-warning/12 shadow-[0_6px_18px_-6px_rgba(0,1,10,0.7)] flex items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-1.5 text-[var(--warning)] min-w-0">
            <AlertTriangle size={12} strokeWidth={1.75} className="shrink-0" />
            <span className="truncate">
              Context at {modelUsage.contextPct}% (auto-compact threshold {compactThreshold}%)
            </span>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={() => void compactChatSession()}
            className="h-6 px-2 rounded-md bg-[var(--warning)] text-[var(--background)] text-[11px] font-medium shrink-0 disabled:opacity-40"
          >
            Compact Now
          </button>
        </div>
      )}

      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        <div
          ref={scrollRef}
          onWheel={handleTranscriptWheel}
          onScroll={handleTranscriptScroll}
          className="flex-1 min-h-0 overflow-y-auto hairline-scroll select-text flex flex-col"
        >
          <div
            className={`w-full max-w-[880px] mx-auto px-4 sm:px-8 py-6 space-y-6 ${
              chat.length === 0 && !showStreamingHere
                ? 'flex-1 flex flex-col justify-center'
                : ''
            }`}
          >
            {chat.length === 0 && !showStreamingHere && (
              <div className="py-4 space-y-8">
                <div className="flex flex-col items-center text-center space-y-4">
                  <div className="relative flex items-center justify-center">
                    <span
                      aria-hidden="true"
                      style={{
                        background:
                          'radial-gradient(circle, color-mix(in srgb, var(--accent) 42%, transparent) 0%, transparent 70%)',
                      }}
                      className="absolute -inset-6 rounded-full blur-xl pointer-events-none"
                    />
                    <AxonweftLogoMark size={52} glow />
                  </div>

                  <h2 className="text-3xl sm:text-[36px] font-semibold tracking-[-0.04em] text-[var(--foreground)] leading-[1.15] m-0">
                    What would you like to{' '}
                    <span
                      style={{
                        backgroundImage:
                          'linear-gradient(110deg, var(--accent) 0%, color-mix(in srgb, var(--accent) 60%, white 40%) 52%, var(--primary) 100%)',
                      }}
                      className="bg-clip-text text-transparent"
                    >
                      build
                    </span>
                    ?
                  </h2>
                </div>

                <div className={`grid ${heroGridColsClass} gap-3`}>
                  {HERO_CAPABILITY_CARDS.map((card) => (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => {
                        if (card.id === 'local') {
                          openSettings('providers');
                          return;
                        }
                        if (card.prompt) {
                          setInput(card.prompt);
                          composerRef.current?.focus();
                        }
                      }}
                      className="group relative rounded-2xl glass-card glass-card-interactive p-4 text-left flex flex-col justify-between gap-4 overflow-hidden"
                    >
                      <span
                        style={{ background: card.gradient }}
                        className={`w-9 h-9 rounded-xl glass-well flex items-center justify-center ${card.accentText}`}
                      >
                        {card.icon === 'code' ? (
                          <Code2 size={16} strokeWidth={1.85} />
                        ) : card.icon === 'swarm' ? (
                          <Bot size={16} strokeWidth={1.85} />
                        ) : card.icon === 'local' ? (
                          <Cpu size={16} strokeWidth={1.85} />
                        ) : (
                          <Cpu size={16} strokeWidth={1.85} />
                        )}
                      </span>

                      <div className="space-y-1">
                        <div className="text-xs font-semibold text-[var(--foreground)] group-hover:text-[var(--accent)] transition-colors">
                          {card.title}
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground)] leading-snug">
                          {card.subtitle}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {chat.map((msg, msgIndex) => {
              const isLastMessage = msgIndex === chat.length - 1;
              const prevUserMsg =
                msg.role === 'assistant' && msgIndex > 0 && chat[msgIndex - 1].role === 'user'
                  ? chat[msgIndex - 1]
                  : null;
              const durationLabel = formatDurationMs(msg.durationMs);

              return (
                <div key={msg.id} className="space-y-2">
                  {msg.role === 'user' ? (
                    <div className="flex justify-end">
                      <div className="group relative max-w-[92%] sm:max-w-[78%] rounded-2xl bg-[var(--card)] border border-[var(--card-border)] surface-elevated px-3.5 py-2.5 space-y-2">
                        {editingMsgId === msg.id ? (
                          <div className="space-y-2 min-w-[240px]">
                            <textarea
                              autoFocus
                              rows={3}
                              value={editDraft}
                              onChange={(ev) => setEditDraft(ev.target.value)}
                              className="w-full p-2 rounded-lg bg-[var(--background)] border border-[var(--muted-foreground)] text-xs text-[var(--foreground)] focus:outline-none resize-none"
                            />
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingMsgId(null)}
                                className="h-6 px-2.5 rounded-md border border-[var(--card-border)] text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = editDraft;
                                  setEditingMsgId(null);
                                  void editAndResendMessage(msg.id, next);
                                }}
                                className="h-6 px-2.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium"
                              >
                                Save &amp; Resend
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="text-xs leading-relaxed text-[var(--foreground)] space-y-1.5">
                              {msg.scopeNodeTitle && (
                                <div>
                                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--background)] border border-[var(--card-border)] text-[var(--muted-foreground)]">
                                    {msg.scopeNodeTitle}
                                  </span>
                                </div>
                              )}
                              <MarkdownView content={msg.text} />
                            </div>

                            {msg.attachments && msg.attachments.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {msg.attachments.map((att) => (
                                  <AttachmentBadge
                                    key={att.id}
                                    att={att}
                                    onPreview={() => handlePreviewAttachment(att)}
                                  />
                                ))}
                              </div>
                            )}

                            <div className="opacity-0 group-hover:opacity-100 absolute -top-3 right-2 flex items-center gap-0.5 bg-[var(--sidebar)] border border-[var(--card-border)] surface-popover-shadow rounded-md p-0.5 transition-opacity">
                              <button
                                type="button"
                                title="Copy message"
                                onClick={() => {
                                  void navigator.clipboard.writeText(msg.text);
                                  useWorkspaceStore.getState().showToast('Copied message');
                                }}
                                className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                              >
                                <Copy size={10} strokeWidth={1.75} />
                              </button>
                              {!isRunning && (
                                <>
                                  <button
                                    type="button"
                                    title="Edit & Resend"
                                    onClick={() => {
                                      setEditingMsgId(msg.id);
                                      setEditDraft(msg.text);
                                    }}
                                    className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                                  >
                                    <Pencil size={10} strokeWidth={1.75} />
                                  </button>
                                  <button
                                    type="button"
                                    title="Fork new chat branch from here"
                                    onClick={() => forkChatSessionFromMessage(msg.id)}
                                    className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--accent)] hover:bg-[var(--card)]"
                                  >
                                    <GitBranch size={10} strokeWidth={1.75} />
                                  </button>
                                  <button
                                    type="button"
                                    title="Undo file & Canvas changes from this turn and move prompt back to chat box"
                                    onClick={() => void revertToBeforeMessage(msg.id)}
                                    className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--card)]"
                                  >
                                    <RotateCcw size={10} strokeWidth={1.75} />
                                  </button>
                                </>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="group relative space-y-2.5 px-0.5">
                      {msg.segments && msg.segments.length > 0 ? (
                        <>
                          <SegmentedTurnView
                            segments={msg.segments}
                            completedTaskKeys={completedTaskKeys}
                            onToggleTask={(segId, ord, text, next) =>
                              void toggleChatMessageChecklistItem(msg.id, text, ord, next, segId)
                            }
                          />
                          {!msg.segments.some(
                            (s) => s.kind === 'text' && s.text.trim().length > 0
                          ) &&
                            msg.text.trim().length > 0 && (
                              <MarkdownView
                                content={msg.text}
                                completedTaskKeys={completedTaskKeys}
                                onToggleTask={(ord, text, next) =>
                                  void toggleChatMessageChecklistItem(msg.id, text, ord, next)
                                }
                              />
                            )}
                        </>
                      ) : (
                        <>
                          {(msg.activitySteps.length > 0 || msg.thinkingText) && (
                            <ActivityTimeline
                              summary={msg.activitySummary ?? 'Tool & reasoning trace'}
                              thinkingText={msg.thinkingText}
                              steps={msg.activitySteps}
                              durationMs={msg.durationMs}
                              hasResponseText={Boolean(msg.text.trim())}
                            />
                          )}

                          {msg.text.trim().length > 0 && (
                            <MarkdownView
                              content={msg.text}
                              completedTaskKeys={completedTaskKeys}
                              onToggleTask={(ord, text, next) =>
                                void toggleChatMessageChecklistItem(msg.id, text, ord, next)
                              }
                            />
                          )}
                        </>
                      )}

                      {msg.diff && <InlineDiffCard diff={msg.diff} messageId={msg.id} />}

                      {msg.interrupted && (
                        <TurnContinuationCard
                          interruption={msg.interrupted}
                          isLastMessage={isLastMessage}
                          isRunning={isRunning}
                          activeProviderId={activeProviderId}
                          activeProviderName={activeProviderName}
                          activeModel={activeModel}
                          fallbackResetsAt={
                            quotaMatchesProvider && activeProviderId === msg.interrupted.provider
                              ? effectiveFiveHour?.resetsAt ?? primaryWeeklyForPill?.resetsAt ?? null
                              : null
                          }
                          canUndo={Boolean(prevUserMsg)}
                          onContinue={() => {
                            stickToBottomRef.current = true;
                            setIsNearBottom(true);
                            void continueInterruptedChat(msg.id);
                          }}
                          onSwitchModel={() => setModelOpen(true)}
                          onUndo={() => {
                            if (prevUserMsg) {
                              void revertToBeforeMessage(prevUserMsg.id);
                            }
                          }}
                        />
                      )}

                      {msg.flowPatch && (
                        <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] surface-card-shadow p-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs min-w-0">
                              <span className="font-medium text-[var(--foreground)]">
                                Proposed Flow Patch:
                              </span>
                              <span className="text-[var(--muted-foreground)] ml-1">
                                {msg.flowPatch.summary} ({msg.flowPatch.nodesToAdd.length} nodes,{' '}
                                {msg.flowPatch.edgesToAdd.length} edges)
                              </span>
                              {msg.flowPatch.replaceAll && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-warning/15 text-[var(--warning)] font-mono text-[10px]">
                                  replaces canvas
                                </span>
                              )}
                            </div>
                            {msg.flowPatch.status === 'pending' ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => void applyFlowPatch(msg.id, true)}
                                  className="h-6 px-2.5 rounded-md text-xs font-medium bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90"
                                >
                                  Apply to Flow
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void applyFlowPatch(msg.id, false)}
                                  className="h-6 px-2 rounded-md text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                                >
                                  Discard
                                </button>
                              </div>
                            ) : (
                              <span className="text-xs font-mono text-[var(--muted-foreground)] capitalize">
                                {msg.flowPatch.status}
                              </span>
                            )}
                          </div>
                          {msg.flowPatch.nodesToAdd.length > 0 && (
                            <div className="pt-1.5 border-t border-card-border/70 flex flex-wrap gap-1.5">
                              {msg.flowPatch.nodesToAdd.map((node) => (
                                <span
                                  key={node.id}
                                  title={node.contract || node.title}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--sidebar)] border border-[var(--card-border)] text-[11px] text-[var(--foreground)]"
                                >
                                  <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                                    [{node.tag}]
                                  </span>
                                  <span className="truncate max-w-[160px]">{node.title}</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {(() => {
                        const artifacts = extractArtifactsFromMessage(msg);
                        if (artifacts.length === 0) return null;
                        return (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {artifacts.map((art) => (
                              <button
                                key={art.id}
                                type="button"
                                onClick={() => openArtifact(art)}
                                className="h-8 px-3 rounded-xl glass-card glass-card-interactive text-xs text-[var(--foreground)] inline-flex items-center gap-2"
                              >
                                <Eye size={12} className="text-[var(--accent)] shrink-0" />
                                <span className="font-medium truncate max-w-[200px]">
                                  {art.title}
                                </span>
                                <span className="font-mono text-[10px] text-[var(--muted-foreground)] uppercase">
                                  {art.kind}
                                </span>
                              </button>
                            ))}
                          </div>
                        );
                      })()}

                      {(() => {
                        const touched = extractTouchedFilesFromSteps(msg.activitySteps);
                        if (touched.length === 0) return null;
                        return (
                          <div className="flex flex-wrap items-center gap-1 pt-0.5">
                            <span className="text-[10px] font-mono text-[var(--muted-foreground)] mr-0.5">
                              Edited:
                            </span>
                            {touched.map((filePath) => (
                              <button
                                key={filePath}
                                type="button"
                                title={`Open ${filePath} in Code`}
                                onClick={() => {
                                  openPanel('editor');
                                  void openMediaOrFile(filePath, false);
                                }}
                                className="px-2 py-0.5 rounded-md glass-pill font-mono text-[10px] text-[var(--foreground)] inline-flex items-center gap-1 max-w-[200px]"
                              >
                                <FileCode2
                                  size={10}
                                  strokeWidth={1.75}
                                  className="text-[var(--accent)] shrink-0"
                                />
                                <span className="truncate">
                                  {filePath.split('/').pop() ?? filePath}
                                </span>
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => setWorkspaceMode('review')}
                              className="px-2 py-0.5 rounded-md bg-accent/15 text-[10px] font-medium text-[var(--accent)] hover:bg-accent/25 transition-colors"
                            >
                              Review Diff
                            </button>
                          </div>
                        );
                      })()}

                      {msg.clarifyPrompt && (
                        <div className="rounded-2xl glass-card p-3.5 space-y-2 text-xs">
                          <div className="font-medium text-[var(--foreground)]">
                            {msg.clarifyPrompt.question}
                          </div>
                          {msg.clarifyPrompt.options.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {msg.clarifyPrompt.options.map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={isRunning}
                                  onClick={() => void sendChat(opt.label)}
                                  className="px-3 py-1.5 rounded-xl glass-pill hover:text-[var(--accent)] text-left text-xs transition-colors disabled:opacity-45"
                                >
                                  <div className="font-medium text-[var(--foreground)]">{opt.label}</div>
                                  {opt.description && (
                                    <div className="text-[10.5px] text-[var(--muted-foreground)]">
                                      {opt.description}
                                    </div>
                                  )}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {(msg.verificationBadge || msg.impactReport) && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10.5px] font-mono">
                          {msg.verificationBadge && (
                            <span
                              className={`px-2 py-0.5 rounded-md ${
                                msg.verificationBadge.startsWith('Verified')
                                  ? 'bg-success/15 text-[var(--success)]'
                                  : msg.verificationBadge.includes('failed') ||
                                      msg.verificationBadge.includes('Rewound')
                                    ? 'bg-error/15 text-[var(--error)]'
                                    : 'glass-well text-[var(--muted-foreground)]'
                              }`}
                            >
                              {msg.verificationBadge}
                            </span>
                          )}
                          {msg.impactReport && (
                            <span
                              title={
                                msg.impactReport.directDependents.length > 0
                                  ? `Dependents: ${msg.impactReport.directDependents.join(', ')}`
                                  : 'No direct dependents'
                              }
                              className={`px-2 py-0.5 rounded-md ${
                                msg.impactReport.riskLevel === 'high'
                                  ? 'bg-warning/20 text-[var(--warning)]'
                                  : 'glass-well text-[var(--muted-foreground)]'
                              }`}
                            >
                              Impact ({msg.impactReport.riskLevel}): {msg.impactReport.directDependents.length} callers, {msg.impactReport.relatedTests.length} tests
                            </span>
                          )}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-2 min-w-0 font-mono text-[11px] text-muted-foreground/75 truncate">
                          {msg.meta && <span className="truncate">{msg.meta}</span>}
                          {durationLabel && (
                            <span className="tabular-nums shrink-0">{durationLabel}</span>
                          )}
                        </div>
                        <div className="opacity-0 group-hover:opacity-100 flex items-center gap-1 transition-opacity shrink-0">
                          {isLastMessage && prevUserMsg && !isRunning && (
                            <button
                              type="button"
                              title="Retry last prompt"
                              onClick={() =>
                                void editAndResendMessage(prevUserMsg.id, prevUserMsg.text)
                              }
                              className="h-5 px-1.5 rounded bg-[var(--card)] border border-[var(--card-border)] text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center gap-1"
                            >
                              <RotateCcw size={10} strokeWidth={1.75} />
                              <span>Retry</span>
                            </button>
                          )}
                          <button
                            type="button"
                            title="Copy Markdown Response"
                            onClick={() => {
                              void navigator.clipboard.writeText(msg.text);
                              useWorkspaceStore.getState().showToast('Copied response Markdown');
                            }}
                            className="h-5 px-1.5 rounded bg-[var(--card)] border border-[var(--card-border)] text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center gap-1"
                          >
                            <Copy size={10} strokeWidth={1.75} />
                            <span>Copy</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {showStreamingHere && streamingTurn && (
              <div className="space-y-2.5 px-0.5">
                <SegmentedTurnView
                  isLive
                  startedAtMs={streamingTurn.startedAtMs}
                  provider={streamingTurn.provider}
                  statusLabel={
                    streamingTurn.steps.some((s) => s.status === 'running')
                      ? `${streamingTurn.provider} / Running ${
                          streamingTurn.steps.filter((s) => s.status === 'running').pop()?.label ??
                          'tool'
                        }...`
                      : streamingTurn.statusLabel ||
                        `${streamingTurn.provider} / Working (${streamingTurn.steps.length} tool calls)...`
                  }
                  segments={streamingTurn.segments}
                />
                {streamingTurn.segments.length === 0 && streamingTurn.text && (
                  <MarkdownView content={streamingTurn.text} isStreaming />
                )}
                {streamingTurn.pendingDiff && <InlineDiffCard diff={streamingTurn.pendingDiff} />}
              </div>
            )}
          </div>
        </div>

        {!isNearBottom && (chat.length > 0 || showStreamingHere) && (
          <button
            type="button"
            title="Scroll to latest message"
            onClick={() => scrollToBottom(true)}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 h-8 w-8 rounded-full bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] surface-popover-shadow text-[var(--foreground)] flex items-center justify-center transition-colors"
          >
            <ArrowDown size={14} strokeWidth={2} />
          </button>
        )}
      </div>

      <div className="relative shrink-0 bg-transparent px-3 sm:px-6 pt-1.5 pb-3">
        <div className="w-full max-w-[820px] mx-auto space-y-2">
          {slashSuggestions.length > 0 && (
            <div className="rounded-xl bg-[var(--card)] border border-[var(--card-border)] surface-popover-shadow p-1.5 space-y-0.5 max-h-52 overflow-y-auto hairline-scroll">
              <div className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-[var(--muted-foreground)]">
                Slash Commands (Enter or click)
              </div>
              {slashSuggestions.map((item, idx) => (
                <button
                  key={item.cmd}
                  type="button"
                  onClick={() => runSlashCommand(item.cmd)}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-xs text-left flex items-center justify-between gap-2 transition-colors ${
                    idx === suggestionIdx
                      ? 'bg-[var(--sidebar)] text-[var(--foreground)] font-medium'
                      : 'text-foreground/85 hover:bg-[var(--sidebar)]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Play size={10} strokeWidth={2} className="text-[var(--accent)] shrink-0" />
                    <span className="font-mono text-[var(--foreground)] shrink-0">{item.cmd}</span>
                    <span className="text-[var(--muted-foreground)] truncate">{item.label}</span>
                  </span>
                  <span className="font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
                    {item.hint}
                  </span>
                </button>
              ))}
            </div>
          )}

          {inlineSuggestions.length > 0 && (
            <div className="rounded-xl bg-[var(--card)] border border-[var(--card-border)] surface-popover-shadow p-1.5 space-y-0.5 max-h-48 overflow-y-auto hairline-scroll">
              <div className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-[var(--muted-foreground)]">
                Tag for entire session (Enter or click)
              </div>
              {inlineSuggestions.map((item, idx) => (
                <button
                  key={`${item.kind}:${item.id}`}
                  type="button"
                  onClick={() => applyInlineTag(item)}
                  className={`w-full px-2 py-1.5 rounded-lg text-xs text-left flex items-center justify-between gap-2 transition-colors ${
                    idx === suggestionIdx
                      ? 'bg-[var(--sidebar)] text-[var(--foreground)]'
                      : 'hover:bg-[var(--sidebar)] text-foreground/85'
                  }`}
                >
                  <span className="flex items-center gap-1.5 min-w-0 text-[var(--foreground)]">
                    {item.kind === 'skill' ? (
                      <Wrench size={11} strokeWidth={1.75} className="text-[var(--warning)] shrink-0" />
                    ) : item.kind === 'file' ? (
                      <FileCode2 size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
                    ) : (
                      <Network size={11} strokeWidth={1.75} className="text-[var(--success)] shrink-0" />
                    )}
                    <span className="truncate font-mono">{item.label}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0 text-[11px] font-mono text-[var(--muted-foreground)]">
                    <span>{item.hint}</span>
                    {item.tagged && <Check size={11} strokeWidth={2} className="text-[var(--success)]" />}
                  </span>
                </button>
              ))}
            </div>
          )}

          {(scopedNode || totalTags > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {scopedNode && (
                <span className="inline-flex items-center gap-1.5 h-6 pl-2 pr-1 rounded-md bg-[var(--card)] border border-[var(--card-border)] text-xs text-[var(--foreground)]">
                  <span className="truncate max-w-[180px]">Scope: {scopedNode.title}</span>
                  <button
                    type="button"
                    title="Clear Scope"
                    onClick={() => setScopedNode(null)}
                    className="h-4 w-4 rounded hover:bg-[var(--sidebar)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center justify-center"
                  >
                    <X size={11} strokeWidth={1.75} />
                  </button>
                </span>
              )}
              {taggedSkillIds.map((sid) => {
                const sk = skills.find((item) => item.id === sid);
                const label = sk ? `${sk.name} (${sk.scope})` : sid;
                return (
                  <span
                    key={`sk-${sid}`}
                    title="Pinned skill active for every turn in this chat tab"
                    className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-lg bg-warning/15 shadow-[0_4px_12px_-4px_rgba(0,1,10,0.65)] text-[11px] text-[var(--foreground)]"
                  >
                    <Wrench size={10} strokeWidth={1.75} className="text-[var(--warning)] shrink-0" />
                    <span className="truncate max-w-[170px] font-mono">{label}</span>
                    <button
                      type="button"
                      title="Untag skill from session"
                      onClick={() => toggleSessionSkillTag(sid)}
                      className="h-4 w-4 rounded hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center justify-center"
                    >
                      <X size={10} strokeWidth={1.75} />
                    </button>
                  </span>
                );
              })}
              {taggedFilePaths.map((fp) => (
                <span
                  key={`file-${fp}`}
                  className="group/ftag inline-flex items-center gap-0.5 h-7 pl-2.5 pr-1 rounded-lg glass-pill text-[11px] text-[var(--foreground)]"
                >
                  <button
                    type="button"
                    title={`Click to open & preview ${fp}`}
                    onClick={() => {
                      openPanel('editor');
                      void openMediaOrFile(fp, true);
                    }}
                    className="inline-flex items-center gap-1.5 min-w-0 hover:text-[var(--accent)] transition-colors"
                  >
                    <FileCode2 size={11} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
                    <span className="truncate max-w-[170px] font-mono">{fp}</span>
                    <Eye
                      size={10}
                      strokeWidth={1.75}
                      className="text-[var(--muted-foreground)] opacity-0 group-hover/ftag:opacity-100 transition-opacity shrink-0"
                    />
                  </button>
                  <button
                    type="button"
                    title="Untag file from session"
                    onClick={() => toggleSessionFileTag(fp)}
                    className="h-4 w-4 rounded-md hover:bg-[var(--sidebar)] text-[var(--muted-foreground)] hover:text-[var(--error)] flex items-center justify-center shrink-0"
                  >
                    <X size={10} strokeWidth={1.75} />
                  </button>
                </span>
              ))}
              {taggedNodeIds.map((nid) => {
                const nd = graph?.nodes.find((item) => item.id === nid);
                if (!nd) return null;
                return (
                  <span
                    key={`node-${nid}`}
                    title="Pinned Canvas node active for every turn in this chat tab"
                    className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-lg bg-success/15 shadow-[0_4px_12px_-4px_rgba(0,1,10,0.65)] text-[11px] text-[var(--foreground)]"
                  >
                    <Network size={10} strokeWidth={1.75} className="text-[var(--success)] shrink-0" />
                    <span className="truncate max-w-[150px] font-mono">{nd.title}</span>
                    <button
                      type="button"
                      title="Untag node from session"
                      onClick={() => toggleSessionNodeTag(nid)}
                      className="h-4 w-4 rounded hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center justify-center"
                    >
                      <X size={10} strokeWidth={1.75} />
                    </button>
                  </span>
                );
              })}
              {taggedWorkflowIds.map((wid) => {
                const wf = workflows.find((w) => w.id === wid);
                if (!wf) return null;
                return (
                  <span
                    key={`wf-${wid}`}
                    title="Pinned workflow canvas active for every turn in this session"
                    className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-md bg-[var(--card)] border border-[var(--card-border)] text-[11px] text-[var(--foreground)]"
                  >
                    <Network size={10} strokeWidth={1.75} className="text-sky-400 shrink-0" />
                    <span className="truncate max-w-[150px] font-mono">{wf.name}</span>
                    <button
                      type="button"
                      title="Untag workflow from session"
                      onClick={() => toggleSessionWorkflowTag(wid)}
                      className="h-4 w-4 rounded hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center justify-center"
                    >
                      <X size={10} strokeWidth={1.75} />
                    </button>
                  </span>
                );
              })}
              {pinnedAgents.map((agentKey) => {
                const [prov] = agentKey.split(':');
                return (
                  <span
                    key={`agent-${agentKey}`}
                    title="Pinned cross-CLI subagent collaborator available to lead model"
                    className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-md bg-[var(--card)] border border-[var(--card-border)] text-[11px] text-[var(--foreground)]"
                  >
                    <ProviderIcon providerId={prov} size={10} />
                    <span className="truncate max-w-[165px] font-mono">{agentKey}</span>
                    <button
                      type="button"
                      title="Unpin subagent"
                      onClick={() => toggleSessionPinnedAgent(agentKey)}
                      className="h-4 w-4 rounded hover:bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center justify-center"
                    >
                      <X size={10} strokeWidth={1.75} />
                    </button>
                  </span>
                );
              })}
              {totalTags > 1 && (
                <button
                  type="button"
                  onClick={clearSessionTags}
                  className="h-6 px-1.5 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--error)]"
                >
                  Clear tags
                </button>
              )}
            </div>
          )}

          {pendingAttachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {pendingAttachments.map((att) => (
                <AttachmentBadge
                  key={att.id}
                  att={att}
                  onPreview={() => handlePreviewAttachment(att)}
                  onRemove={() => removePendingAttachment(att.id)}
                />
              ))}
            </div>
          )}

          {memoryTasks.length > 0 && (
            <div className="rounded-xl bg-[var(--background)] border border-[var(--border)] overflow-hidden text-xs">
              <div className="h-7 px-2.5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setTasksExpanded((o) => !o)}
                  className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--foreground)] hover:opacity-85 min-w-0"
                >
                  {tasksExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  <Brain size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
                  <span className="truncate">
                    Project Tasks ({memoryTasks.length - openMemoryTasks}/{memoryTasks.length} done)
                  </span>
                </button>
                <div className="flex items-center gap-2 shrink-0">
                  {openMemoryTasks > 0 && (
                    <button
                      type="button"
                      title="Mark all tasks done"
                      onClick={() => void markAllMemoryTasksDone()}
                      className="text-[10px] font-mono text-[var(--muted-foreground)] hover:text-[var(--success)] transition-colors"
                    >
                      Check all
                    </button>
                  )}
                  {memoryTasks.length > openMemoryTasks && (
                    <button
                      type="button"
                      title="Remove completed tasks"
                      onClick={() => void clearCompletedMemoryTasks()}
                      className="text-[10px] font-mono text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
                    >
                      Clear done
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openPanel('memory')}
                    className="text-[10px] font-mono text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
                  >
                    Memory
                  </button>
                </div>
              </div>
              {tasksExpanded && (
                <div className="px-2.5 pb-2 pt-1 border-t border-[var(--border)] space-y-1 max-h-36 overflow-y-auto hairline-scroll">
                  {memoryTasks.map((t) => (
                    <div
                      key={t.id}
                      className="group/task flex items-center justify-between gap-1.5"
                    >
                      <button
                        type="button"
                        title={t.status === 'done' ? 'Click to uncheck' : 'Click to mark done'}
                        onClick={() => void toggleMemoryTaskDone(t.id)}
                        className="flex-1 min-w-0 flex items-center gap-1.5 text-left py-0.5 hover:text-[var(--foreground)] transition-colors"
                      >
                        {t.status === 'done' ? (
                          <CheckCircle2 size={11} className="text-[var(--success)] shrink-0" />
                        ) : t.status === 'in_progress' ? (
                          <Clock size={11} className="text-[var(--warning)] shrink-0" />
                        ) : (
                          <Circle size={11} className="text-[var(--muted-foreground)] shrink-0" />
                        )}
                        <span
                          className={`text-[11px] truncate ${
                            t.status === 'done'
                              ? 'line-through text-[var(--muted-foreground)]'
                              : 'text-[var(--foreground)]'
                          }`}
                        >
                          {t.title}
                        </span>
                      </button>
                      <button
                        type="button"
                        title="Remove task"
                        onClick={() => void deleteMemoryTask(t.id)}
                        className="h-4 w-4 rounded flex items-center justify-center text-[var(--muted-foreground)] opacity-0 group-hover/task:opacity-100 hover:text-[var(--error)] transition-opacity shrink-0"
                      >
                        <X size={10} strokeWidth={1.75} />
                      </button>
                    </div>
                  ))}
                  <div className="flex items-center gap-1 pt-1">
                    <input
                      type="text"
                      value={quickTaskDraft}
                      onChange={(ev) => setQuickTaskDraft(ev.target.value)}
                      onKeyDown={(ev) => {
                        if (ev.key === 'Enter' && quickTaskDraft.trim()) {
                          ev.preventDefault();
                          const nextTitle = quickTaskDraft.trim();
                          setQuickTaskDraft('');
                          void addMemoryTask(nextTitle);
                        }
                      }}
                      placeholder="Add shared task..."
                      className="flex-1 h-6 px-2 rounded bg-[var(--sidebar)] border border-[var(--card-border)] text-[11px] text-[var(--foreground)] focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {gitStatus && gitStatus.changes.length > 0 && (
            <div className="rounded-xl bg-[var(--background)] border border-[var(--border)] overflow-hidden">
              <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setChangesExpanded((e) => !e)}
                  className="flex items-center gap-1.5 text-[var(--foreground)] font-medium min-w-0"
                >
                  {changesExpanded ? (
                    <ChevronDown size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  ) : (
                    <ChevronRight size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
                  )}
                  <FilePenLine size={11} strokeWidth={1.75} className="text-[var(--warning)] shrink-0" />
                  <span className="truncate">
                    {gitStatus.changes.length} modified{' '}
                    {gitStatus.changes.length === 1 ? 'file' : 'files'}
                  </span>
                </button>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const summary = gitStatus.changes
                        .slice(0, 18)
                        .map((c) => `- [${c.code}] \`${c.path}\``)
                        .join('\n');
                      setInput(
                        `Review my current git changes for bugs, edge cases, and regressions:\n${summary}\n`
                      );
                      composerRef.current?.focus();
                    }}
                    className="text-[10px] font-mono text-[var(--accent)] hover:underline"
                  >
                    AI Review
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      openPanel('files');
                      window.setTimeout(
                        () => window.dispatchEvent(new CustomEvent('axonweft-focus-git-changes')),
                        30
                      );
                    }}
                    className="text-[10px] font-mono text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    Review Diffs
                  </button>
                </div>
              </div>
              {changesExpanded && (
                <div className="px-2.5 pb-2 pt-1 border-t border-[var(--border)] flex flex-wrap gap-1 max-h-24 overflow-y-auto hairline-scroll">
                  {gitStatus.changes.slice(0, 20).map((c) => (
                    <button
                      key={c.path}
                      type="button"
                      title={`Open ${c.path} in Editor`}
                      onClick={() => {
                        openPanel('editor');
                        void openMediaOrFile(c.path, false);
                      }}
                      className="px-2 py-0.5 rounded-md glass-pill font-mono text-[10px] text-[var(--foreground)] inline-flex items-center gap-1 max-w-[200px]"
                    >
                      <span className="text-[var(--warning)]">{c.code}</span>
                      <span className="truncate">{c.path.split('/').pop() ?? c.path}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {queuedPrompt && (
            <div className="px-3 py-2 rounded-xl bg-accent/12 shadow-[0_6px_18px_-6px_rgba(0,1,10,0.72)] flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <Clock size={11} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
                <span className="font-medium text-[var(--accent)] shrink-0">Queued:</span>
                <span className="text-[var(--foreground)] truncate">{queuedPrompt}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setInput((prev) => (prev ? `${queuedPrompt}\n${prev}` : queuedPrompt));
                    setQueuedPrompt(null);
                    composerRef.current?.focus();
                  }}
                  className="text-[10px] font-mono text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  Edit
                </button>
                <button
                  type="button"
                  title="Discard queued follow-up"
                  onClick={() => setQueuedPrompt(null)}
                  className="text-[var(--muted-foreground)] hover:text-[var(--error)]"
                >
                  <X size={11} strokeWidth={1.75} />
                </button>
              </div>
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="rounded-2xl glass-composer overflow-visible"
          >
            {showMdBar && (
              <div className="px-3.5 pt-2.5 pb-1 border-b border-[var(--border)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    title="Bold (**text**) - Ctrl+B"
                    onClick={() => applyMarkdownFormat('**', '**', 'bold')}
                    className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                  >
                    <Bold size={11} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    title="Italic (*text*) - Ctrl+I"
                    onClick={() => applyMarkdownFormat('*', '*', 'italic')}
                    className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                  >
                    <Italic size={11} strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    title="Inline Code (`code`) - Ctrl+E"
                    onClick={() => applyMarkdownFormat('`', '`', 'code')}
                    className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                  >
                    <Code2 size={11} strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    title="Heading (## Title)"
                    onClick={() => applyMarkdownFormat('## ', '', 'Heading')}
                    className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                  >
                    <Heading2 size={11} strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    title="Bullet List (- item)"
                    onClick={() => applyMarkdownFormat('- ', '', 'item')}
                    className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                  >
                    <List size={11} strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    title="Markdown Link ([label](url))"
                    onClick={() => applyMarkdownFormat('[', '](https://)', 'label')}
                    className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                  >
                    <Link2 size={11} strokeWidth={1.75} />
                  </button>
                </div>
                <div className="flex items-center gap-0.5 rounded-lg bg-[var(--background)] border border-[var(--border)] p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setComposerMode('write')}
                    className={`px-2 py-0.5 rounded-md transition-all ${
                      composerMode === 'write'
                        ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    Write .md
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerMode('preview')}
                    className={`px-2 py-0.5 rounded-md inline-flex items-center gap-1 transition-all ${
                      composerMode === 'preview'
                        ? 'bg-[var(--card)] text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <Eye size={10} strokeWidth={1.75} />
                    <span>Preview</span>
                  </button>
                </div>
              </div>
            )}

            <div className="px-4 pt-3 pb-2">
              {(voiceActive || voiceStarting || voiceTranscribing) && (
                <div className="mb-2 px-3 py-2 rounded-xl bg-white/[0.04] shadow-[0_2px_8px_-3px_rgba(0,1,10,0.42)] flex items-center justify-between gap-2.5 text-[11px]">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {voiceTranscribing ? (
                      <>
                        <Loader2
                          size={12}
                          strokeWidth={2}
                          className="animate-spin text-[var(--accent)] shrink-0"
                        />
                        <span className="font-medium text-[var(--foreground)] truncate">
                          {voiceStatusText || 'Converting voice to text...'}
                        </span>
                        {voiceProgressPct !== null && (
                          <span className="hidden sm:inline-block w-20 h-1.5 rounded-full glass-well overflow-hidden shrink-0">
                            <span
                              style={{ width: `${voiceProgressPct}%` }}
                              className="block h-full glass-slider-fill transition-all"
                            />
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="w-2 h-2 rounded-full bg-[#ef4444] animate-pulse shrink-0" />
                        <span className="font-medium text-[#f87171] shrink-0">
                          {voiceStarting
                            ? 'Starting mic...'
                            : `Recording ${Math.floor(voiceElapsedSec / 60)}:${String(
                                voiceElapsedSec % 60
                              ).padStart(2, '0')}`}
                        </span>
                        <span className="text-[var(--muted-foreground)] truncate">
                          Speak now, then press the red mic to convert to text
                        </span>
                      </>
                    )}
                  </div>
                  {(voiceActive || voiceStarting) && !voiceTranscribing && (
                    <button
                      type="button"
                      title="Cancel recording without transcribing"
                      onClick={() => void stopVoiceDictation(true)}
                      className="h-5 w-5 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] shrink-0 transition-colors"
                    >
                      <X size={11} strokeWidth={1.85} />
                    </button>
                  )}
                </div>
              )}
              {composerMode === 'preview' ? (
                <div className="min-h-[48px] max-h-44 overflow-y-auto hairline-scroll text-xs">
                  {input.trim() ? (
                    <MarkdownView content={input} />
                  ) : (
                    <span className="text-[var(--muted-foreground)]">
                      Nothing to preview yet. Switch to Write .md to type Markdown.
                    </span>
                  )}
                </div>
              ) : (
                <textarea
                  ref={composerRef}
                  rows={2}
                  value={input}
                  onPaste={handlePaste}
                  onChange={(ev) => setInput(ev.target.value)}
                  onKeyDown={(ev) => {
                    const mod = ev.ctrlKey || ev.metaKey;
                    if (mod && ev.key.toLowerCase() === 'b') {
                      ev.preventDefault();
                      applyMarkdownFormat('**', '**', 'bold');
                      return;
                    }
                    if (mod && ev.key.toLowerCase() === 'i') {
                      ev.preventDefault();
                      applyMarkdownFormat('*', '*', 'italic');
                      return;
                    }
                    if (mod && ev.key.toLowerCase() === 'e') {
                      ev.preventDefault();
                      applyMarkdownFormat('`', '`', 'code');
                      return;
                    }
                    if (mod && ev.shiftKey && ev.key.toLowerCase() === 'c') {
                      ev.preventDefault();
                      applyMarkdownFormat('\n```\n', '\n```\n', 'code');
                      return;
                    }
                    if (ev.key === 'Tab' && (ev.shiftKey || input.length === 0)) {
                      ev.preventDefault();
                      cycleApprovalMode();
                      return;
                    }
                    if (ev.key === 'Escape' && (voiceActive || voiceStarting)) {
                      ev.preventDefault();
                      void stopVoiceDictation(true);
                      return;
                    }
                    const activeListLen =
                      slashSuggestions.length > 0
                        ? slashSuggestions.length
                        : inlineSuggestions.length;
                    if (activeListLen > 0) {
                      if (ev.key === 'ArrowDown') {
                        ev.preventDefault();
                        setSuggestionIdx((i) => Math.min(activeListLen - 1, i + 1));
                        return;
                      }
                      if (ev.key === 'ArrowUp') {
                        ev.preventDefault();
                        setSuggestionIdx((i) => Math.max(0, i - 1));
                        return;
                      }
                      if (ev.key === 'Escape') {
                        ev.preventDefault();
                        setInput('');
                        return;
                      }
                    }
                    if (ev.key === 'Enter' && !ev.shiftKey) {
                      if (slashSuggestions.length > 0) {
                        ev.preventDefault();
                        const chosen = slashSuggestions[suggestionIdx] ?? slashSuggestions[0];
                        runSlashCommand(chosen.cmd);
                        return;
                      }
                      if (inlineSuggestions.length > 0) {
                        ev.preventDefault();
                        const chosen = inlineSuggestions[suggestionIdx] ?? inlineSuggestions[0];
                        applyInlineTag(chosen);
                        return;
                      }
                      ev.preventDefault();
                      handleSubmit(ev);
                    }
                  }}
                  placeholder="Write a message... (/ for commands, @ to tag files, skills & models)"
                  className="w-full bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none leading-relaxed resize-none overflow-y-auto hairline-scroll"
                />
              )}
            </div>

            <div className="px-3.5 pb-3 pt-1 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <button
                  ref={plusBtnRef}
                  type="button"
                  title="Attach files/images or tag skills, workspace files, workflows & models"
                  onClick={() => setPlusMenuOpen((o) => !o)}
                  className={`h-8 rounded-lg flex items-center justify-center gap-1 text-xs shrink-0 ${
                    totalTags > 0
                      ? 'px-2.5 glass-gem font-medium'
                      : plusMenuOpen
                        ? 'w-8 glass-neu-tile-open text-[var(--accent)]'
                        : 'w-8 glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <Plus size={14} strokeWidth={2} />
                  {totalTags > 0 && <span className="font-mono text-[11px]">{totalTags}</span>}
                </button>

                <button
                  ref={modelRef}
                  type="button"
                  title="Select Cloud CLI or Local AI Model"
                  onClick={() => setModelOpen((o) => !o)}
                  className="h-8 px-3 rounded-lg glass-pill flex items-center gap-1.5 text-xs text-[var(--foreground)] max-w-[192px]"
                >
                  <span className="shrink-0 flex items-center">
                    <ProviderIcon providerId={activeProviderId} size={12} />
                  </span>
                  <span className="font-medium truncate">{activeModel || 'Connect Model'}</span>
                  <ChevronDown size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
                </button>

                <button
                  ref={optionsRef}
                  type="button"
                  title="Approval Mode, Reasoning Effort & Markdown Bar"
                  onClick={() => setOptionsOpen((o) => !o)}
                  className={`h-8 px-3 rounded-lg flex items-center gap-1.5 text-xs transition-colors ${
                    optionsOpen || showMdBar
                      ? 'glass-neu-tile-open text-[var(--accent)]'
                      : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <SlidersHorizontal size={12} strokeWidth={1.75} className="shrink-0" />
                  <span>
                    {modeLabel} / {activeEffort}
                  </span>
                </button>

                <button
                  type="button"
                  title="Draft or update the visual workflow on Canvas before editing code"
                  onClick={() => setDraftOnCanvas(!draftOnCanvas)}
                  className={`h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs transition-all ${
                    draftOnCanvas
                      ? 'glass-gem font-medium'
                      : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <Network size={12} strokeWidth={1.75} className="shrink-0" />
                  <span className="hidden sm:inline">Draft on Canvas</span>
                </button>
              </div>

              <div className="flex items-center gap-2 shrink-0 overflow-visible">
                <div className="relative flex items-center justify-center w-8 h-8 overflow-visible shrink-0">
                  {voiceActive && (
                    <>
                      <span
                        aria-hidden="true"
                        style={{
                          transform: `scale(${(1.22 + voiceWaveNorm * 1.18).toFixed(3)})`,
                          opacity: Number((0.16 + voiceWaveNorm * 0.24).toFixed(3)),
                        }}
                        className="pointer-events-none absolute inset-0 rounded-full bg-[#ef4444] will-change-transform"
                      />
                      <span
                        aria-hidden="true"
                        style={{
                          transform: `scale(${(1.12 + voiceWaveNorm * 0.76).toFixed(3)})`,
                          opacity: Number((0.24 + voiceWaveNorm * 0.30).toFixed(3)),
                        }}
                        className="pointer-events-none absolute inset-0 rounded-full bg-[#ef4444] will-change-transform"
                      />
                      <span
                        aria-hidden="true"
                        style={{
                          transform: `scale(${(1.04 + voiceWaveNorm * 0.38).toFixed(3)})`,
                          opacity: Number((0.36 + voiceWaveNorm * 0.32).toFixed(3)),
                        }}
                        className="pointer-events-none absolute inset-0 rounded-full bg-[#f87171] will-change-transform"
                      />
                    </>
                  )}
                  <button
                    type="button"
                    disabled={voiceTranscribing}
                    title={
                      voiceTranscribing
                        ? 'Converting voice to text...'
                        : voiceActive || voiceStarting
                          ? 'Stop recording and convert to words (Ctrl+Shift+M)'
                          : 'Record voice input (Ctrl+Shift+M)'
                    }
                    onClick={() => void toggleVoiceDictation()}
                    className={`relative z-10 h-8 w-8 flex items-center justify-center transition-all duration-150 disabled:opacity-75 ${
                      voiceActive
                        ? 'rounded-full bg-[#ef4444] hover:bg-[#dc2626] text-white shadow-[0_0_12px_rgba(239,68,68,0.55)]'
                        : voiceStarting || voiceTranscribing
                          ? 'rounded-full glass-pill text-[var(--accent)]'
                          : 'rounded-lg glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {voiceStarting || voiceTranscribing ? (
                      <Loader2 size={14} strokeWidth={2} className="animate-spin" />
                    ) : (
                      <Mic size={14} strokeWidth={voiceActive ? 2.15 : 1.75} />
                    )}
                  </button>
                </div>
                {isRunning ? (
                  <>
                    {input.trim().length > 0 && (
                      <button
                        type="submit"
                        title="Queue follow-up prompt (Enter)"
                        className="h-8 px-3 rounded-lg glass-pill text-xs font-medium text-[var(--accent)] flex items-center gap-1 shrink-0"
                      >
                        <span>Queue</span>
                      </button>
                    )}
                    <button
                      type="button"
                      title="Stop Active Turn"
                      onClick={() => void stopRun()}
                      className="h-8 w-8 rounded-lg bg-[var(--error)] text-white flex items-center justify-center shrink-0 shadow-[0_3px_10px_-3px_var(--error)]"
                    >
                      <Square size={11} strokeWidth={2} />
                    </button>
                  </>
                ) : (
                  <button
                    type="submit"
                    disabled={!input.trim() && pendingAttachments.length === 0}
                    title="Send (Enter)"
                    className="h-8 w-8 rounded-lg glass-gem flex items-center justify-center shrink-0 disabled:opacity-35"
                  >
                    <ArrowUp size={15} strokeWidth={2.2} />
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>

      <PopoverMenu
        open={modelOpen}
        anchorRef={modelRef}
        onClose={() => setModelOpen(false)}
        searchable
        searchPlaceholder="Filter connected CLI models..."
        preferAbove
        minWidth={264}
        sections={modelSections}
      />

      <PopoverMenu
        open={optionsOpen}
        anchorRef={optionsRef}
        onClose={() => setOptionsOpen(false)}
        preferAbove
        minWidth={210}
        sections={[
          {
            title: 'Tool Approval Mode',
            items: MODE_ITEMS.map((item) => ({
              id: `mode-${item.id}`,
              label: item.label,
              hint: item.hint,
              active: activeMode === item.id,
              onSelect: () => void setApprovalMode(item.id),
            })),
          },
          {
            title: 'Reasoning Effort',
            items: EFFORT_ITEMS.map((item) => ({
              id: `effort-${item.id}`,
              label: item.id,
              hint: item.hint,
              active: activeEffort === item.id,
              onSelect: () => void setEffort(item.id),
            })),
          },
          {
            title: 'Composer',
            items: [
              {
                id: 'toggle-md-bar',
                label: showMdBar ? 'Hide Markdown Bar' : 'Show Markdown Bar',
                active: showMdBar,
                onSelect: () => {
                  setShowMdBar((v) => {
                    const next = !v;
                    if (!next) setComposerMode('write');
                    return next;
                  });
                },
              },
            ],
          },
        ]}
      />

      <PopoverMenu
        open={chatActionsOpen}
        anchorRef={chatActionsRef}
        onClose={() => setChatActionsOpen(false)}
        minWidth={204}
        sections={[
          {
            title: 'Multi-Model Studio & Sandbox',
            items: [
              {
                id: 'open-compare-arena',
                label: 'Compare Arena (Parallel Worktrees)',
                icon: <Trophy size={12} />,
                onSelect: () => setArenaOpen(true, 'compare'),
              },
              {
                id: 'open-consensus-jury',
                label: 'Consensus Jury (Multi-Model Review)',
                icon: <Scale size={12} />,
                onSelect: () => setArenaOpen(true, 'jury'),
              },
              {
                id: 'open-adversarial',
                label: 'Adversarial Builder vs Breaker',
                icon: <Swords size={12} />,
                onSelect: () => setArenaOpen(true, 'adversarial'),
              },
              {
                id: 'toggle-worktree',
                label: activeSession?.worktreeId ? 'Merge Isolated Worktree' : 'Isolate Chat in Git Worktree',
                icon: activeSession?.worktreeId ? <GitMerge size={12} /> : <GitBranch size={12} />,
                onSelect: () =>
                  activeSession?.worktreeId
                    ? void mergeActiveSessionWorktree()
                    : void attachSessionWorktree(),
              },
              ...(activeSession?.worktreeId
                ? [
                    {
                      id: 'discard-worktree',
                      label: 'Discard Isolated Worktree',
                      icon: <Trash2 size={12} />,
                      onSelect: () => void discardActiveSessionWorktree(),
                    },
                  ]
                : []),
            ],
          },
          {
            title: 'Session Actions',
            items: [
              ...(availableAgentsList.length > 0
                ? [
                    {
                      id: 'launch-subagent',
                      label: 'Launch Subagent',
                      hint: 'Parallel',
                      disabled: isRunning,
                      onSelect: () => {
                        if (!subagentAgentKey && availableAgentsList[0]) {
                          setSubagentAgentKey(availableAgentsList[0].key);
                        }
                        setSubagentModalOpen((o) => !o);
                      },
                    },
                  ]
                : []),
              {
                id: 'compact-session',
                label: 'Compact Context',
                disabled: isRunning || chat.length === 0,
                onSelect: () => void compactChatSession(),
              },
              {
                id: 'export-markdown',
                label: 'Export Markdown',
                disabled: chat.length === 0,
                onSelect: () => void exportChatMarkdown(),
              },
              {
                id: 'clear-chat',
                label: 'Clear Chat',
                disabled: isRunning || chat.length === 0,
                onSelect: () => void clearChatSession(),
              },
            ],
          },
        ]}
      />

      {usageOpen &&
        createPortal(
          <div
            ref={usagePopRef}
            style={{ top: usagePos.top, left: usagePos.left, width: 316 }}
            className="fixed z-[85] rounded-2xl glass-popover p-3.5 space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-medium text-[var(--foreground)] truncate">
                  Usage &amp; Model Limits
                </span>
                {quotaMatchesProvider && quotaUsage?.planTier && (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--background)] border border-[var(--card-border)] font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
                    {quotaUsage.planTier}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  title={activeModel || 'No CLI connected'}
                  className="font-mono text-[11px] text-[var(--muted-foreground)] truncate max-w-[116px]"
                >
                  {activeModel || 'No CLI'}
                </span>
                <button
                  type="button"
                  title="Refresh 5-hour & weekly limits"
                  disabled={loadingQuota}
                  onClick={() => void refreshQuotaUsage()}
                  className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar)] disabled:opacity-40"
                >
                  <RefreshCw
                    size={11}
                    strokeWidth={1.75}
                    className={loadingQuota ? 'animate-spin' : ''}
                  />
                </button>
              </div>
            </div>

            <div className="space-y-2 pt-1 border-t border-[var(--card-border)]">
              {effectiveFiveHour || effectiveWeekly || effectiveModelWeekly ? (
                <>
                  {effectiveFiveHour && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--muted-foreground)]">
                          {effectiveFiveHour.label}
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            quotaToneClass(effectiveFiveHour.usedPercent, effectiveFiveHour.status).text
                          }`}
                        >
                          {Math.round(effectiveFiveHour.usedPercent)}% used
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[var(--background)] overflow-hidden border border-[var(--card-border)]">
                        <div
                          style={{ width: `${Math.min(100, Math.max(0, effectiveFiveHour.usedPercent))}%` }}
                          className={`h-full transition-all ${
                            quotaToneClass(effectiveFiveHour.usedPercent, effectiveFiveHour.status).bar
                          }`}
                        />
                      </div>
                      {formatLimitReset(effectiveFiveHour.resetsAt, false) && (
                        <div className="text-[10px] font-mono text-[var(--muted-foreground)]">
                          Resets {formatLimitReset(effectiveFiveHour.resetsAt, false)}
                        </div>
                      )}
                    </div>
                  )}

                  {effectiveModelWeekly && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--muted-foreground)]">
                          {effectiveModelWeekly.label}
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            quotaToneClass(
                              effectiveModelWeekly.usedPercent,
                              effectiveModelWeekly.status
                            ).text
                          }`}
                        >
                          {Math.round(effectiveModelWeekly.usedPercent)}% used
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[var(--background)] overflow-hidden border border-[var(--card-border)]">
                        <div
                          style={{
                            width: `${Math.min(100, Math.max(0, effectiveModelWeekly.usedPercent))}%`,
                          }}
                          className={`h-full transition-all ${
                            quotaToneClass(
                              effectiveModelWeekly.usedPercent,
                              effectiveModelWeekly.status
                            ).bar
                          }`}
                        />
                      </div>
                      {formatLimitReset(effectiveModelWeekly.resetsAt, true) && (
                        <div className="text-[10px] font-mono text-[var(--muted-foreground)]">
                          Resets {formatLimitReset(effectiveModelWeekly.resetsAt, true)}
                        </div>
                      )}
                    </div>
                  )}

                  {effectiveWeekly && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--muted-foreground)]">
                          {effectiveWeekly.label}
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            quotaToneClass(effectiveWeekly.usedPercent, effectiveWeekly.status).text
                          }`}
                        >
                          {Math.round(effectiveWeekly.usedPercent)}% used
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[var(--background)] overflow-hidden border border-[var(--card-border)]">
                        <div
                          style={{ width: `${Math.min(100, Math.max(0, effectiveWeekly.usedPercent))}%` }}
                          className={`h-full transition-all ${
                            quotaToneClass(effectiveWeekly.usedPercent, effectiveWeekly.status).bar
                          }`}
                        />
                      </div>
                      {formatLimitReset(effectiveWeekly.resetsAt, true) && (
                        <div className="text-[10px] font-mono text-[var(--muted-foreground)]">
                          Resets {formatLimitReset(effectiveWeekly.resetsAt, true)}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="rounded-lg bg-[var(--background)] border border-[var(--card-border)] px-2.5 py-2 text-[11px] text-[var(--muted-foreground)] leading-relaxed">
                  {loadingQuota
                    ? `Checking 5-hour & weekly limits for ${activeModel}...`
                    : (quotaMatchesProvider && quotaUsage?.note) ||
                      (providerReady
                        ? '5-hour and weekly quota windows are not reported for this provider yet.'
                        : 'Sign in to this provider CLI to inspect 5-hour and weekly quota limits.')}
                </div>
              )}
              {quotaMatchesProvider &&
                quotaUsage?.note &&
                (effectiveFiveHour || effectiveWeekly || effectiveModelWeekly) && (
                <div className="text-[10px] text-[var(--muted-foreground)] leading-snug">
                  {quotaUsage.note}
                </div>
              )}
            </div>

            <div className="space-y-1 pt-1 border-t border-[var(--card-border)]">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--muted-foreground)]">Context Window</span>
                <span className="font-mono tabular-nums text-[var(--foreground)]">
                  {modelUsage.contextSize > 0
                    ? `${formatTokensShort(modelUsage.contextUsed)} / ${formatTokensShort(modelUsage.contextSize)} (${modelUsage.contextPct}%)`
                    : `${modelUsage.contextPct}%`}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--background)] overflow-hidden border border-[var(--card-border)]">
                <div
                  style={{ width: `${Math.min(100, modelUsage.contextPct)}%` }}
                  className={`h-full transition-all ${
                    highCtx ? 'bg-[var(--warning)]' : 'bg-[var(--success)]'
                  }`}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono text-[var(--muted-foreground)]">
                <span>Auto-compact warning: {compactThreshold}%</span>
                <span>{hasLiveSession ? 'Provider session active' : 'New session'}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[var(--card-border)]">
              <div className="rounded-lg bg-[var(--background)] border border-[var(--card-border)] p-2">
                <div className="text-[10px] text-[var(--muted-foreground)]">Session Tokens</div>
                <div className="font-mono tabular-nums text-[var(--foreground)] mt-0.5">
                  {formatTokensShort(modelUsage.sessionInputTokens)} in / {formatTokensShort(modelUsage.sessionOutputTokens)} out
                </div>
              </div>
              <div className="rounded-lg bg-[var(--background)] border border-[var(--card-border)] p-2">
                <div className="text-[10px] text-[var(--muted-foreground)]">Cost &amp; Turns</div>
                <div className="font-mono tabular-nums text-[var(--foreground)] mt-0.5">
                  ${modelUsage.sessionCostUsd.toFixed(4)} ({modelUsage.turns}t)
                </div>
              </div>
            </div>

            <div className="space-y-1.5 pt-1 border-t border-[var(--card-border)]">
              <div className="text-[10px] font-mono uppercase text-[var(--muted-foreground)]">
                Context X-Ray (Active Payload)
              </div>
              <div className="flex flex-wrap gap-1">
                <span className="px-1.5 py-0.5 rounded bg-[var(--background)] font-mono text-[10px] text-[var(--muted-foreground)]">
                  {chat.length} msgs
                </span>
                {taggedFilePaths.map((fp) => (
                  <button
                    key={fp}
                    type="button"
                    title={`Drop ${fp} from context`}
                    onClick={() => toggleSessionFileTag(fp)}
                    className="px-1.5 py-0.5 rounded bg-accent/15 font-mono text-[10px] text-[var(--foreground)] inline-flex items-center gap-1 hover:bg-error/20"
                  >
                    <span className="truncate max-w-[110px]">{fp.split('/').pop()}</span>
                    <X size={9} />
                  </button>
                ))}
                {taggedSkillIds.map((sid) => (
                  <button
                    key={sid}
                    type="button"
                    title={`Drop skill ${sid}`}
                    onClick={() => toggleSessionSkillTag(sid)}
                    className="px-1.5 py-0.5 rounded bg-warning/15 font-mono text-[10px] text-[var(--foreground)] inline-flex items-center gap-1 hover:bg-error/20"
                  >
                    <span>skill:{sid}</span>
                    <X size={9} />
                  </button>
                ))}
                {(activeSession?.taggedDocIds ?? []).map((docId) => (
                  <button
                    key={docId}
                    type="button"
                    title={`Drop doc ${docId}`}
                    onClick={() => toggleSessionDocTag(docId)}
                    className="px-1.5 py-0.5 rounded bg-success/15 font-mono text-[10px] text-[var(--foreground)] inline-flex items-center gap-1 hover:bg-error/20"
                  >
                    <span>doc:{docId.slice(0, 10)}</span>
                    <X size={9} />
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-1.5 pt-1">
              <button
                type="button"
                disabled={isRunning || chat.length === 0}
                onClick={() => {
                  setUsageOpen(false);
                  void compactChatSession();
                }}
                className="h-6 px-2.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] text-[11px] font-medium disabled:opacity-35"
              >
                Compact Context
              </button>
              <button
                type="button"
                onClick={() => {
                  setUsageOpen(false);
                  openSettings('providers');
                }}
                className="h-6 px-2.5 rounded-md bg-[var(--background)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-[11px] text-[var(--foreground)]"
              >
                Switch CLI / Model
              </button>
            </div>
          </div>,
          document.body
        )}

      {plusMenuOpen &&
        createPortal(
          <div
            ref={plusPopRef}
            style={{ bottom: plusPos.bottom, left: plusPos.left, width: 328 }}
            className="fixed z-[85] rounded-2xl glass-popover overflow-hidden text-xs"
          >
            <div className="px-2.5 py-2 border-b border-[var(--card-border)] bg-[var(--sidebar)] space-y-2">
              <div className="flex items-center justify-between gap-2">
                {!showSearchResults && plusMenuView !== 'root' ? (
                  <button
                    type="button"
                    onClick={() => setPlusMenuView('root')}
                    className="flex items-center gap-1.5 font-medium text-[var(--foreground)] hover:opacity-80"
                  >
                    <ArrowLeft size={12} strokeWidth={1.75} />
                    <span>
                      {plusMenuView === 'skills'
                        ? 'Tag Skills for Session'
                        : plusMenuView === 'files'
                          ? 'Tag Workspace Files'
                          : plusMenuView === 'workflows'
                            ? 'Tag Workflow Canvases'
                            : plusMenuView === 'agents'
                              ? 'Pin Cross-CLI Subagents'
                              : 'Tag Canvas Nodes'}
                    </span>
                  </button>
                ) : (
                  <span className="font-medium text-[var(--foreground)]">
                    Add to Chat Session
                  </span>
                )}
                <span className="text-[10px] text-[var(--muted-foreground)]">
                  {totalTags > 0 ? `${totalTags} pinned` : 'Upload or tag'}
                </span>
              </div>
              <div className="flex items-center gap-1.5 h-7 px-2 rounded-lg bg-[var(--background)] border border-[var(--card-border)]">
                <Search size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
                <input
                  ref={plusSearchRef}
                  type="text"
                  value={plusSearch}
                  onChange={(ev) => setPlusSearch(ev.target.value)}
                  placeholder="Search skills, files, or nodes..."
                  className="w-full bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                />
                {plusSearch && (
                  <button
                    type="button"
                    onClick={() => setPlusSearch('')}
                    className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    <X size={11} strokeWidth={1.75} />
                  </button>
                )}
              </div>
            </div>

            {!showSearchResults && plusMenuView === 'root' ? (
              <div className="p-1.5 space-y-0.5">
                <div className="grid grid-cols-2 gap-1 pb-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      setWorkspaceMode('swarm');
                    }}
                    className="px-2.5 py-2 rounded-xl glass-neu-slot text-left flex items-center gap-2 text-[var(--foreground)]"
                  >
                    <Users size={13} className="text-[var(--accent)] shrink-0" />
                    <span className="truncate font-medium">Agent Team</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      setArenaOpen(true, 'compare');
                    }}
                    className="px-2.5 py-2 rounded-xl glass-neu-slot text-left flex items-center gap-2 text-[var(--foreground)]"
                  >
                    <Trophy size={13} className="text-[var(--warning)] shrink-0" />
                    <span className="truncate font-medium">Compare AI</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void attachSessionWorktree();
                    }}
                    className="px-2.5 py-2 rounded-xl glass-neu-slot text-left flex items-center gap-2 text-[var(--foreground)]"
                  >
                    <GitBranch size={13} className="text-[var(--success)] shrink-0" />
                    <span className="truncate font-medium">Safe Branch</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      setLiveVoiceOpen(true);
                    }}
                    className="px-2.5 py-2 rounded-xl glass-neu-slot text-left flex items-center gap-2 text-[var(--foreground)]"
                  >
                    <Mic size={13} className="text-[var(--accent)] shrink-0" />
                    <span className="truncate font-medium">Live Voice</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setPlusMenuOpen(false);
                    setSnipModalOpen(true);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--sidebar)] flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="flex items-center gap-2 text-[var(--foreground)]">
                    <Camera size={13} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
                    <span>Capture &amp; Draw on Screen</span>
                  </span>
                  <span className="font-mono text-[10px] text-[var(--muted-foreground)]">Vision</span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    setPlusMenuOpen(false);
                    try {
                      const ctx = await tauriApi.captureDesktopContext({
                        includeClipboard: true,
                        includeScreenshot: false,
                      });
                      if (ctx.clipboardText) {
                        addInlineAttachment({
                          id: `clip-${Date.now().toString(36)}`,
                          name: 'clipboard-context.txt',
                          path: 'clipboard://desktop-context',
                          mimeType: 'text/plain',
                          isImage: false,
                          byteSize: ctx.clipboardText.length,
                          base64Data: null,
                          textExcerpt: ctx.clipboardText.slice(0, 6000),
                        });
                        useWorkspaceStore.getState().showToast('Attached clipboard context', 'success');
                      } else {
                        useWorkspaceStore.getState().showToast('Clipboard is empty', 'info');
                      }
                    } catch {
                      useWorkspaceStore.getState().showToast('Could not read desktop clipboard', 'error');
                    }
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--sidebar)] flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="flex items-center gap-2 text-[var(--foreground)]">
                    <AppWindow size={13} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
                    <span>Attach Clipboard / Open App</span>
                  </span>
                  <span className="font-mono text-[10px] text-[var(--muted-foreground)]">Desktop</span>
                </button>

                {pinnedDocs.length > 0 && (
                  <div className="px-2.5 py-1.5 space-y-1">
                    <div className="text-[10px] font-mono uppercase text-[var(--muted-foreground)] flex items-center gap-1">
                      <BookOpen size={10} /> Pinned @docs
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {pinnedDocs.map((doc) => {
                        const active = (activeSession?.taggedDocIds ?? []).includes(doc.id);
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            onClick={() => toggleSessionDocTag(doc.id)}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-mono transition-colors ${
                              active
                                ? 'bg-success/20 text-[var(--success)]'
                                : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                            }`}
                          >
                            @{doc.title.slice(0, 20)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setPlusMenuOpen(false);
                    void refreshPinnedDocs();
                    void pickChatAttachments();
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--sidebar)] flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="flex items-center gap-2 text-[var(--foreground)]">
                    <Upload size={13} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
                    <span>Upload Files or Images...</span>
                  </span>
                  <span className="font-mono text-[10px] text-[var(--muted-foreground)]">Disk</span>
                </button>

                <div className="my-1 border-t border-card-border/70" />

                <button
                  type="button"
                  onClick={() => setPlusMenuView('skills')}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--sidebar)] flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="flex items-center gap-2 text-[var(--foreground)]">
                    <Wrench size={13} strokeWidth={1.75} className="text-[var(--warning)] shrink-0" />
                    <span>Tag Skills for Session</span>
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[10px] text-[var(--muted-foreground)]">
                    <span>
                      {taggedSkillIds.length > 0 ? `${taggedSkillIds.length} / ` : ''}
                      {skills.length}
                    </span>
                    <ChevronRight size={12} strokeWidth={1.75} />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setPlusMenuView('files')}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--sidebar)] flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="flex items-center gap-2 text-[var(--foreground)]">
                    <FileCode2 size={13} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
                    <span>Tag Workspace Files</span>
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[10px] text-[var(--muted-foreground)]">
                    <span>
                      {taggedFilePaths.length > 0 ? `${taggedFilePaths.length} / ` : ''}
                      {workspaceFiles.length}
                    </span>
                    <ChevronRight size={12} strokeWidth={1.75} />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setPlusMenuView('nodes')}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--sidebar)] flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="flex items-center gap-2 text-[var(--foreground)]">
                    <Network size={13} strokeWidth={1.75} className="text-[var(--success)] shrink-0" />
                    <span>Tag Canvas Nodes</span>
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[10px] text-[var(--muted-foreground)]">
                    <span>
                      {taggedNodeIds.length > 0 ? `${taggedNodeIds.length} / ` : ''}
                      {graph?.nodes.length ?? 0}
                    </span>
                    <ChevronRight size={12} strokeWidth={1.75} />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setPlusMenuView('workflows')}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--sidebar)] flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="flex items-center gap-2 text-[var(--foreground)]">
                    <Network size={13} strokeWidth={1.75} className="text-sky-400 shrink-0" />
                    <span>Tag Workflow Canvases</span>
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[10px] text-[var(--muted-foreground)]">
                    <span>
                      {taggedWorkflowIds.length > 0 ? `${taggedWorkflowIds.length} / ` : ''}
                      {workflows.length}
                    </span>
                    <ChevronRight size={12} strokeWidth={1.75} />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setPlusMenuView('agents')}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--sidebar)] flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="flex items-center gap-2 text-[var(--foreground)]">
                    <Bot size={13} strokeWidth={1.75} className="text-violet-400 shrink-0" />
                    <span>Pin Cross-CLI Subagents</span>
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[10px] text-[var(--muted-foreground)]">
                    <span>
                      {pinnedAgents.length > 0 ? `${pinnedAgents.length} / ` : ''}
                      {availableAgentsList.length}
                    </span>
                    <ChevronRight size={12} strokeWidth={1.75} />
                  </span>
                </button>

                {totalTags > 0 && (
                  <>
                    <div className="my-1 border-t border-card-border/70" />
                    <button
                      type="button"
                      onClick={() => {
                        clearSessionTags();
                        setPlusMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-error/10 text-[var(--error)] flex items-center gap-2 transition-colors"
                    >
                      <Trash2 size={12} strokeWidth={1.75} />
                      <span>Clear All Session Tags ({totalTags})</span>
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto hairline-scroll p-1.5 space-y-1">
                {showSkillsList && filteredSkills.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 py-0.5 text-[10px] font-mono uppercase text-[var(--muted-foreground)]">
                      Skills (Axonweft + Host CLIs)
                    </div>
                    {filteredSkills.slice(0, 40).map((sk) => {
                      const checked = taggedSkillIds.includes(sk.id);
                      return (
                        <button
                          key={sk.id}
                          type="button"
                          onClick={() => toggleSessionSkillTag(sk.id)}
                          className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
                            checked
                              ? 'bg-[var(--sidebar)] text-[var(--foreground)]'
                              : 'hover:bg-[var(--sidebar)] text-foreground/85'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <Wrench size={11} strokeWidth={1.75} className="text-[var(--warning)] shrink-0" />
                            <span className="truncate font-medium">{sk.name}</span>
                          </span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                              {sk.scope}
                            </span>
                            {checked && <Check size={12} strokeWidth={2} className="text-[var(--success)]" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {showFilesList && filteredFiles.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 py-0.5 text-[10px] font-mono uppercase text-[var(--muted-foreground)]">
                      Workspace Files
                    </div>
                    {filteredFiles.slice(0, 35).map((f) => {
                      const checked = taggedFilePaths.includes(f.path);
                      return (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => toggleSessionFileTag(f.path)}
                          className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
                            checked
                              ? 'bg-[var(--sidebar)] text-[var(--foreground)]'
                              : 'hover:bg-[var(--sidebar)] text-foreground/85'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <FileCode2 size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
                            <span className="truncate font-mono">{f.path}</span>
                          </span>
                          {checked && <Check size={12} strokeWidth={2} className="text-[var(--success)] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {showNodesList && filteredNodes.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 py-0.5 text-[10px] font-mono uppercase text-[var(--muted-foreground)]">
                      Canvas Nodes
                    </div>
                    {filteredNodes.map((n) => {
                      const checked = taggedNodeIds.includes(n.id);
                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => toggleSessionNodeTag(n.id)}
                          className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
                            checked
                              ? 'bg-[var(--sidebar)] text-[var(--foreground)]'
                              : 'hover:bg-[var(--sidebar)] text-foreground/85'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <Network size={11} strokeWidth={1.75} className="text-[var(--success)] shrink-0" />
                            <span className="truncate">{n.title}</span>
                          </span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                              {n.tag}
                            </span>
                            {checked && <Check size={12} strokeWidth={2} className="text-[var(--success)]" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {showWorkflowsList && filteredWorkflows.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 py-0.5 text-[10px] font-mono uppercase text-[var(--muted-foreground)]">
                      Workflow Canvases
                    </div>
                    {filteredWorkflows.map((wf) => {
                      const checked = taggedWorkflowIds.includes(wf.id);
                      return (
                        <button
                          key={wf.id}
                          type="button"
                          onClick={() => toggleSessionWorkflowTag(wf.id)}
                          className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
                            checked
                              ? 'bg-[var(--sidebar)] text-[var(--foreground)]'
                              : 'hover:bg-[var(--sidebar)] text-foreground/85'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <Network size={11} strokeWidth={1.75} className="text-sky-400 shrink-0" />
                            <span className="truncate">{wf.name}</span>
                          </span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                              {wf.graph.nodes.length} nodes
                            </span>
                            {checked && <Check size={12} strokeWidth={2} className="text-[var(--success)]" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {showAgentsList && filteredAgents.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 py-0.5 text-[10px] font-mono uppercase text-[var(--muted-foreground)]">
                      Cross-CLI Collaborator Models
                    </div>
                    {filteredAgents.map((ag) => {
                      const checked = pinnedAgents.includes(ag.key);
                      return (
                        <button
                          key={ag.key}
                          type="button"
                          onClick={() => toggleSessionPinnedAgent(ag.key)}
                          className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
                            checked
                              ? 'bg-[var(--sidebar)] text-[var(--foreground)]'
                              : 'hover:bg-[var(--sidebar)] text-foreground/85'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <ProviderIcon providerId={ag.provider} size={11} />
                            <span className="truncate font-mono">{ag.model}</span>
                          </span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                              {ag.providerName}
                            </span>
                            {checked && <Check size={12} strokeWidth={2} className="text-[var(--success)]" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {((showSkillsList && filteredSkills.length === 0 && !showSearchResults) ||
                  (showFilesList && filteredFiles.length === 0 && !showSearchResults) ||
                  (showNodesList && filteredNodes.length === 0 && !showSearchResults) ||
                  (showWorkflowsList && filteredWorkflows.length === 0 && !showSearchResults) ||
                  (showAgentsList && filteredAgents.length === 0 && !showSearchResults) ||
                  (showSearchResults &&
                    filteredSkills.length === 0 &&
                    filteredFiles.length === 0 &&
                    filteredNodes.length === 0 &&
                    filteredWorkflows.length === 0 &&
                    filteredAgents.length === 0)) && (
                  <div className="px-3 py-4 text-center text-[var(--muted-foreground)]">
                    No matching items found.
                  </div>
                )}
              </div>
            )}
          </div>,
          document.body
        )}

      {previewAttachment &&
        createPortal(
          <div
            onClick={(ev) => {
              if (ev.target === ev.currentTarget) setPreviewAttachment(null);
            }}
            className="fixed inset-0 z-[95] bg-[var(--backdrop)] backdrop-blur-[4px] flex items-center justify-center p-6"
          >
            <div className="max-w-3xl max-h-[85vh] w-full rounded-2xl glass-modal flex flex-col overflow-hidden">
              <div className="h-11 px-4 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
                <span className="text-xs font-mono text-[var(--foreground)] truncate">
                  {previewAttachment.name}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewAttachment(null)}
                  className="h-7 w-7 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
                >
                  <X size={14} strokeWidth={1.75} />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-auto hairline-scroll p-4 flex items-center justify-center bg-[var(--background)]">
                {previewAttachment.isImage && previewAttachment.base64Data ? (
                  <img
                    src={`data:${previewAttachment.mimeType};base64,${previewAttachment.base64Data}`}
                    alt={previewAttachment.name}
                    className="max-w-full max-h-[72vh] rounded-xl object-contain"
                  />
                ) : (
                  <pre className="w-full text-xs font-mono text-[var(--foreground)] whitespace-pre-wrap break-words">
                    {previewAttachment.textExcerpt || 'No preview available for this attachment.'}
                  </pre>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
      </div>
      <ArtifactPreviewDrawer />
      <ScreenAnnotateModal
        open={snipModalOpen}
        onClose={() => setSnipModalOpen(false)}
      />
    </div>
  );
}
