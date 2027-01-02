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
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  Upload,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { extractArtifactsFromMessage } from '../../lib/artifacts';
import { getNodeInputs, getNodeOutputs } from '../../lib/nodePorts';
import {
  getConnectedProviders,
  resolveActiveModelSelection,
} from '../../lib/providers';
import {
  loadCachedWorkspaceActivity,
  saveWorkspaceActivity,
} from '../../lib/sessionPersistence';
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
  FlowRunCardSummary,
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
  { cmd: '/worktree', label: 'Start Isolated Git Worktree for this Chat', hint: 'Sandbox' },
  { cmd: '/snip', label: 'Capture & Annotate Screen Screenshot to Chat', hint: 'Vision' },
  { cmd: '/agent', label: 'Run a focused side task on any AI model or Custom Agent', hint: 'Side Task' },
  { cmd: '/memory', label: 'Open Shared Project Memory Panel', hint: 'Ctrl+7' },
  { cmd: '/canvas', label: 'Open Multi-Canvas Workflows Panel', hint: 'Ctrl+1' },
  { cmd: '/continue', label: 'Continue Paused or Quota-Limited Turn', hint: 'Resume' },
  { cmd: '/undo', label: 'Undo Last Turn (Files + Prompt)', hint: 'Revert' },
  { cmd: '/plan', label: 'Audit & Plan Workflow Canvas', hint: 'Read-only' },
  { cmd: '/run', label: 'Compile & Execute Workflow Canvas', hint: 'Run' },
  { cmd: '/compact', label: 'Compact Chat Context & Reset Provider Session', hint: 'Context' },
  { cmd: '/clear', label: 'Clear Active Chat Session Tab', hint: 'Reset' },
  { cmd: '/new', label: 'Open Fresh Chat Session Tab', hint: 'New Tab' },
  { cmd: '/browser', label: 'Open Built-in Browser Panel', hint: 'Ctrl+Shift+B' },
  { cmd: '/terminal', label: 'Toggle Integrated Terminal Drawer', hint: 'Ctrl+`' },
  { cmd: '/check-updates', label: 'Check for Axonweft Updates', hint: 'Updater' },
  { cmd: '/export', label: 'Export Chat Transcript (.md)', hint: 'Markdown' },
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

function parseMetaProviderModel(
  meta?: string | null
): { provider: string; model: string } | null {
  if (!meta) return null;
  const slashIdx = meta.indexOf('/');
  if (slashIdx <= 0) return null;
  const provider = meta.slice(0, slashIdx).trim();
  const model = meta.slice(slashIdx + 1).trim();
  if (!provider || !model) return null;
  return { provider, model };
}

function formatFlowStageStatus(status: string): {
  label: string;
  toneClass: string;
} {
  const s = (status || '').toLowerCase();
  if (s === 'verified' || s === 'done' || s === 'completed' || s === 'ok') {
    return { label: 'Verified', toneClass: 'bg-success/15 text-[var(--success)]' };
  }
  if (s === 'running') {
    return { label: 'Running', toneClass: 'bg-accent/15 text-[var(--accent)]' };
  }
  if (s === 'failed' || s === 'error') {
    return { label: 'Failed', toneClass: 'bg-error/15 text-[var(--error)]' };
  }
  if (s === 'waiting_approval') {
    return { label: 'Awaiting approval', toneClass: 'bg-warning/15 text-[var(--warning)]' };
  }
  if (s === 'canceled' || s === 'paused') {
    return { label: 'Paused', toneClass: 'glass-well text-[var(--muted-foreground)]' };
  }
  return { label: 'Queued', toneClass: 'glass-well text-[var(--muted-foreground)]' };
}

function FlowRunCardView({
  card,
  isRunning,
  onFocusStage,
  onRetryStage,
}: {
  card: FlowRunCardSummary;
  isRunning: boolean;
  onFocusStage: (workflowId: string, nodeId: string) => void;
  onRetryStage: (workflowId: string, nodeId: string) => void;
}) {
  const overall = formatFlowStageStatus(card.status);
  const totalDur = formatDurationMs(card.totalDurationMs);

  return (
    <div className="rounded-[var(--radius-md)] glass-card p-3 space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <Network size={13} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
          <span className="font-semibold text-[var(--foreground)] truncate">
            {card.workflowName}
          </span>
          <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] shrink-0 ${overall.toneClass}`}>
            {overall.label}
          </span>
        </div>
        {totalDur && (
          <span className="font-mono text-[10.5px] text-[var(--muted-foreground)] tabular-nums shrink-0">
            {totalDur}
          </span>
        )}
      </div>

      {card.stages.length > 0 && (
        <div className="space-y-1">
          {card.stages.map((stage) => {
            const st = formatFlowStageStatus(stage.status);
            const dur = formatDurationMs(stage.durationMs);
            const isFailed = stage.status === 'failed' || stage.nodeId === card.failedNodeId;
            return (
              <div
                key={stage.nodeId}
                className="px-2 py-1.5 rounded-[var(--radius-sm)] glass-well flex flex-wrap items-center justify-between gap-x-2 gap-y-1"
              >
                <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                  <span className="font-mono text-[10px] uppercase text-[var(--muted-foreground)] shrink-0">
                    [{stage.tag}]
                  </span>
                  <span className="font-medium text-[var(--foreground)] truncate min-w-0">
                    {stage.title}
                  </span>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded glass-card font-mono text-[10px] text-[var(--muted-foreground)] truncate max-w-[140px] shrink">
                    <ProviderIcon providerId={stage.provider} size={10} />
                    <span className="truncate">{stage.model || stage.provider}</span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {dur && (
                    <span className="font-mono text-[10px] text-[var(--muted-foreground)] tabular-nums">
                      {dur}
                    </span>
                  )}
                  <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${st.toneClass}`}>
                    {st.label}
                  </span>
                  <button
                    type="button"
                    title="Inspect stage on Canvas"
                    onClick={() => onFocusStage(card.workflowId, stage.nodeId)}
                    className="h-5 px-1.5 rounded glass-pill text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    Focus
                  </button>
                  {!isRunning && (isFailed || card.failedNodeId === stage.nodeId) && (
                    <button
                      type="button"
                      title="Retry workflow from this stage"
                      onClick={() => onRetryStage(card.workflowId, stage.nodeId)}
                      className="h-5 px-1.5 rounded glass-gem text-[10px] font-medium inline-flex items-center gap-1"
                    >
                      <RotateCcw size={9} strokeWidth={2} />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ToolStepRow({
  step,
  parentModel,
}: {
  step: ActivityStep;
  parentModel?: string | null;
}) {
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
  const showStepModel = Boolean(step.model && step.model !== parentModel);
  const statusTooltip =
    step.status === 'error'
      ? 'Failed'
      : step.status === 'pending'
        ? 'Queued'
        : step.status === 'running'
          ? 'Running'
          : 'Completed';

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 text-xs min-w-0">
        {step.status === 'running' ? (
          <Loader2 size={11} strokeWidth={2} className="animate-spin text-[var(--warning)] shrink-0" />
        ) : (
          <span
            title={statusTooltip}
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
        {step.status === 'pending' && (
          <span className="px-1.5 py-0.5 rounded glass-well font-mono text-[9.5px] text-[var(--warning)] shrink-0">
            Queued
          </span>
        )}
        {showStepModel && (
          <span
            title={`Executed by ${step.provider ? `${step.provider} / ` : ''}${step.model}`}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded glass-pill font-mono text-[10px] text-[var(--muted-foreground)] shrink-0 max-w-[150px]"
          >
            {step.provider && <ProviderIcon providerId={step.provider} size={10} />}
            <span className="truncate">{step.model}</span>
          </span>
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
  provider,
  model,
}: {
  text: string;
  isActive: boolean;
  isLive: boolean;
  elapsedLabel?: string | null;
  provider?: string | null;
  model?: string | null;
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
        {model && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded glass-well font-mono text-[10px] text-[var(--muted-foreground)] shrink-0 max-w-[155px]">
            {provider && <ProviderIcon providerId={provider} size={10} />}
            <span className="truncate">{model}</span>
          </span>
        )}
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
  provider,
  model,
}: {
  steps: ActivityStep[];
  isActive: boolean;
  isLive: boolean;
  elapsedLabel?: string | null;
  provider?: string | null;
  model?: string | null;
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
        {model && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded glass-well font-mono text-[10px] text-[var(--muted-foreground)] shrink-0 max-w-[155px]">
            {provider && <ProviderIcon providerId={provider} size={10} />}
            <span className="truncate">{model}</span>
          </span>
        )}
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
            <ToolStepRow
              key={step.callId ?? `${step.label}-${idx}`}
              step={step}
              parentModel={model}
            />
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
    <div className="rounded-[var(--radius-md)] glass-card overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-white/[0.04] transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {running ? (
            <Loader2 size={12} strokeWidth={2} className="animate-spin text-[var(--success)] shrink-0" />
          ) : (
            <Bot
              size={12}
              strokeWidth={1.75}
              className={failed ? 'text-[var(--error)] shrink-0' : 'text-[var(--accent)] shrink-0'}
            />
          )}
          <span className="px-1.5 py-0.5 rounded-[var(--radius-xs)] glass-well font-mono text-[10px] uppercase text-[var(--muted-foreground)] shrink-0">
            {agent.role}
          </span>
          {agent.agentName && (
            <span className="px-1.5 py-0.5 rounded-[var(--radius-xs)] glass-pill text-[10.5px] font-medium text-[var(--foreground)] shrink-0">
              {agent.agentName}
            </span>
          )}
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
            {formatFlowStageStatus(agent.status).label}
          </span>
          {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        </div>
      </button>

      {open && (
        <div className="px-3 pb-2.5 pt-2 bg-black/[0.14] space-y-2">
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
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-xs)] glass-pill font-mono text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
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
  model,
  completedTaskKeys,
  onToggleTask,
}: {
  segments: TurnSegment[];
  isLive?: boolean;
  startedAtMs?: number;
  statusLabel?: string;
  provider?: string;
  model?: string | null;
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
              provider={seg.provider ?? provider}
              model={seg.model ?? model}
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
              provider={seg.provider ?? provider}
              model={seg.model ?? model}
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
            ? `Ready to continue with ${activeProviderName} / ${activeModel}. Completed stages, tool results, and shared memory are preserved.`
            : isPowerLoss
              ? 'Workspace progress and shared memory are preserved. Click Continue to pick up where it stopped, or switch to another model.'
              : 'Progress and provider session state are preserved. Continue here after reset, or switch to another model now.'}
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
            className="h-7 px-2.5 rounded-lg glass-pill text-xs text-[var(--foreground)] transition-colors btn-tactile"
          >
            Switch Model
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
  provider,
  model,
}: {
  summary: string;
  thinkingText?: string | null;
  steps: ActivityStep[];
  durationMs?: number | null;
  startedAtMs?: number;
  isLive?: boolean;
  hasResponseText?: boolean;
  provider?: string | null;
  model?: string | null;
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
            {model && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded glass-well font-mono text-[10px] text-[var(--muted-foreground)] max-w-[155px]">
                {provider && <ProviderIcon providerId={provider} size={10} />}
                <span className="truncate">{model}</span>
              </span>
            )}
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
                <ToolStepRow key={`${step.label}-${idx}`} step={step} parentModel={model} />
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
                diff.status === 'approved'
                  ? 'text-[var(--success)]'
                  : diff.status === 'pending'
                    ? 'text-[var(--warning)]'
                    : 'text-[var(--error)]'
              }`}
            >
              {diff.status === 'pending' ? 'Awaiting approval' : diff.status}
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

export function ChatPanel() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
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
  const agentPersonas = useWorkspaceStore((s) => s.agentPersonas);
  const customTeams = useWorkspaceStore((s) => s.customTeams);

  const sendChat = useWorkspaceStore((s) => s.sendChat);
  const draftOnCanvas = useWorkspaceStore((s) => s.draftOnCanvas);
  const setDraftOnCanvas = useWorkspaceStore((s) => s.setDraftOnCanvas);
  const openArtifact = useWorkspaceStore((s) => s.openArtifact);
  const setActiveSessionAgent = useWorkspaceStore((s) => s.setActiveSessionAgent);
  const setActiveSessionTeam = useWorkspaceStore((s) => s.setActiveSessionTeam);
  const clearSessionAgentsAndTeams = useWorkspaceStore((s) => s.clearSessionAgentsAndTeams);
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
  const selectNode = useWorkspaceStore((s) => s.selectNode);
  const switchWorkflow = useWorkspaceStore((s) => s.switchWorkflow);
  const setActiveModel = useWorkspaceStore((s) => s.setActiveModel);
  const setEffort = useWorkspaceStore((s) => s.setEffort);
  const setApprovalMode = useWorkspaceStore((s) => s.setApprovalMode);
  const applyFlowPatch = useWorkspaceStore((s) => s.applyFlowPatch);
  const openSettings = useWorkspaceStore((s) => s.openSettings);

  const openPanel = useLayoutStore((s) => s.openPanel);

  const [input, setInput] = useState(() =>
    rootPath
      ? loadCachedWorkspaceActivity(rootPath)?.chatDraftsBySession?.[activeChatSessionId] ?? ''
      : ''
  );
  const lastDraftKeyRef = useRef<string>(`${rootPath ?? ''}|${activeChatSessionId}`);

  useEffect(() => {
    const nextKey = `${rootPath ?? ''}|${activeChatSessionId}`;
    if (lastDraftKeyRef.current === nextKey) return;
    lastDraftKeyRef.current = nextKey;
    const restored = rootPath
      ? loadCachedWorkspaceActivity(rootPath)?.chatDraftsBySession?.[activeChatSessionId] ?? ''
      : '';
    setInput(restored);
  }, [rootPath, activeChatSessionId]);

  useEffect(() => {
    if (!rootPath) return;
    const curKey = `${rootPath}|${activeChatSessionId}`;
    if (lastDraftKeyRef.current !== curKey) return;
    const prevMap = loadCachedWorkspaceActivity(rootPath)?.chatDraftsBySession ?? {};
    const prevVal = prevMap[activeChatSessionId] ?? '';
    if (prevVal === input) return;
    const nextMap = { ...prevMap };
    if (input) {
      nextMap[activeChatSessionId] = input;
    } else {
      delete nextMap[activeChatSessionId];
    }
    saveWorkspaceActivity(rootPath, { chatDraftsBySession: nextMap });
  }, [rootPath, activeChatSessionId, input]);
  const [composerMode, setComposerMode] = useState<'write' | 'preview'>('write');
  const [showMdBar, setShowMdBar] = useState(false);
  const [sessionsDrawerOpen, setSessionsDrawerOpen] = useState(false);

  useEffect(() => {
    if (!sessionsDrawerOpen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setSessionsDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sessionsDrawerOpen]);
  const [historySearch, setHistorySearch] = useState('');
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
  const [voiceWaveNorm, setVoiceWaveNorm] = useState(0);
  const voiceRawLevelRef = useRef(0);
  const voiceWantedRef = useRef(false);
  const browserRecorderRef = useRef<BrowserMicRecorder | null>(null);

  const [queuedPrompt, setQueuedPrompt] = useState<string | null>(null);
  const prevRunningRef = useRef(isRunning);
  const [subagentModalOpen, setSubagentModalOpen] = useState(false);
  const [sideTaskTargetOpen, setSideTaskTargetOpen] = useState(false);
  const [sideTaskTarget, setSideTaskTarget] = useState<
    { kind: 'agent'; agentId: string } | { kind: 'model'; provider: string; model: string } | null
  >(null);
  const [subagentRole, setSubagentRole] = useState<'explore' | 'plan' | 'code' | 'review'>('explore');
  const [subagentTask, setSubagentTask] = useState('');
  const [changesExpanded, setChangesExpanded] = useState(false);

  const modelRef = useRef<HTMLButtonElement>(null);
  const sideTaskTargetRef = useRef<HTMLButtonElement>(null);
  const optionsRef = useRef<HTMLButtonElement>(null);
  const chatActionsRef = useRef<HTMLButtonElement>(null);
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
        setInput('');
        setSubagentModalOpen(true);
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
      if (cmd === '/worktree') {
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
      composer while preserving cursor focus during .md authoring.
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
      return;
    }
    let rafId = 0;
    let smoothed = 0.08;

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
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(180, Math.max(44, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [input]);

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
  const activeTeam = useMemo(() => {
    const id = activeSession?.activeTeamId ?? activeSession?.selectedTeamIds?.[0] ?? null;
    return id ? customTeams.find((t) => t.id === id) ?? null : null;
  }, [activeSession?.activeTeamId, activeSession?.selectedTeamIds, customTeams]);
  const activeAgent = useMemo(() => {
    if (activeTeam) return null;
    const id = activeSession?.activeAgentId ?? activeSession?.selectedAgentIds?.[0] ?? null;
    return id ? agentPersonas.find((a) => a.id === id) ?? null : null;
  }, [activeTeam, activeSession?.activeAgentId, activeSession?.selectedAgentIds, agentPersonas]);

  const modelSections: PopoverSection[] = [
    ...(connectedProviders.length > 0
      ? connectedProviders.map((p) => ({
          title: `${p.name} (${p.models.length})`,
          items: p.models.map((m) => ({
            id: `${p.id}:${m}`,
            label: m,
            icon: <ProviderIcon providerId={p.id} size={12} />,
            statusDot: 'ready' as const,
            active: !activeTeam && !activeAgent && activeProviderId === p.id && activeModel === m,
            onSelect: () => {
              clearSessionAgentsAndTeams();
              void setActiveModel(p.id, m);
            },
          })),
        }))
      : [
          {
            items: [
              {
                id: 'no-connected-cli',
                label: 'No AI models connected - click to set up CLI, Local AI, or API',
                statusDot: 'warn' as const,
                onSelect: () => openSettings('providers'),
              },
            ],
          },
        ]),
    ...(agentPersonas.length > 0
      ? [
          {
            title: 'Custom Agents',
            items: agentPersonas.map((ap) => {
              const resolvedModel = ap.model || activeModel || 'active model';
              const modelLabel = ap.providerId
                ? `${ap.providerId} / ${resolvedModel}`
                : ap.model
                  ? ap.model
                  : `Inherits ${resolvedModel}`;
              return {
                id: `agent:${ap.id}`,
                label: ap.name,
                hint: ap.role,
                description: modelLabel,
                icon: (
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: ap.color || '#38bdf8' }}
                  />
                ),
                active: activeAgent?.id === ap.id,
                onSelect: () => setActiveSessionAgent(ap.id),
              };
            }),
          },
        ]
      : []),
    ...(customTeams.length > 0
      ? [
          {
            title: 'Custom Teams',
            items: customTeams.map((tm) => {
              const members = tm.agentIds
                .map((id) => agentPersonas.find((p) => p.id === id))
                .filter((p): p is NonNullable<typeof p> => Boolean(p));
              const memberSummary = members
                .slice(0, 3)
                .map((m) => `${m.name}: ${m.model || tm.defaultModel || activeModel || 'default'}`)
                .join(', ');
              const extraCount = members.length > 3 ? ` +${members.length - 3}` : '';
              return {
                id: `team:${tm.id}`,
                label: tm.name,
                hint: `${tm.agentIds.length} agents`,
                description: memberSummary
                  ? `${memberSummary}${extraCount}`
                  : tm.description || 'Parallel multi-agent team',
                icon: (
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: tm.color || '#4ad8ff' }}
                  />
                ),
                active: activeTeam?.id === tm.id,
                onSelect: () => setActiveSessionTeam(tm.id),
              };
            }),
          },
        ]
      : []),
    {
      items: [
        {
          id: 'open-teams-studio',
          label: 'Build Custom Teams & Agents...',
          icon: <Users size={12} strokeWidth={1.75} />,
          onSelect: () => openPanel('swarm'),
        },
        {
          id: 'manage-providers',
          label: 'Manage AI Providers & Local Models...',
          icon: <Settings size={12} strokeWidth={1.75} />,
          onSelect: () => openSettings('providers'),
        },
      ],
    },
  ];

  const resolvedSideTaskTarget = useMemo(() => {
    const providerBadgeFor = (providerId: string): string => {
      if (providerId === 'local_ai') return 'Local AI';
      if (providerId === 'direct_api' || providerId.startsWith('api-')) return 'API Key';
      if (providerId.startsWith('custom-')) return 'Custom CLI';
      return 'CLI';
    };

    if (sideTaskTarget?.kind === 'agent') {
      const persona = agentPersonas.find((a) => a.id === sideTaskTarget.agentId);
      if (persona) {
        const prov = persona.providerId || activeProviderId;
        const mod = persona.model || activeModel || '';
        return {
          kind: 'agent' as const,
          agentId: persona.id,
          label: persona.name,
          badge: 'Custom Agent',
          provider: prov,
          model: mod,
          color: persona.color || '#38bdf8',
          ready: Boolean(prov && mod),
        };
      }
    }

    if (sideTaskTarget?.kind === 'model') {
      const provObj = connectedProviders.find((p) => p.id === sideTaskTarget.provider);
      if (provObj) {
        return {
          kind: 'model' as const,
          agentId: null,
          label: `${provObj.shortName} / ${sideTaskTarget.model}`,
          badge: providerBadgeFor(provObj.id),
          provider: provObj.id,
          model: sideTaskTarget.model,
          color: null,
          ready: true,
        };
      }
    }

    if (activeProviderId && activeModel) {
      return {
        kind: 'model' as const,
        agentId: null,
        label: `${activeProviderName} / ${activeModel}`,
        badge: providerBadgeFor(activeProviderId),
        provider: activeProviderId,
        model: activeModel,
        color: null,
        ready: true,
      };
    }

    const first = availableAgentsList[0];
    if (first) {
      return {
        kind: 'model' as const,
        agentId: null,
        label: `${first.providerName} / ${first.model}`,
        badge: providerBadgeFor(first.provider),
        provider: first.provider,
        model: first.model,
        color: null,
        ready: true,
      };
    }

    return null;
  }, [
    sideTaskTarget,
    agentPersonas,
    connectedProviders,
    activeProviderId,
    activeProviderName,
    activeModel,
    availableAgentsList,
  ]);

  const sideTaskTargetSections: PopoverSection[] = useMemo(
    () => [
      ...(agentPersonas.length > 0
        ? [
            {
              title: 'Custom Agents',
              items: agentPersonas.map((ap) => {
                const effModel = ap.model || activeModel || 'active model';
                return {
                  id: `side-agent:${ap.id}`,
                  label: ap.name,
                  hint: ap.role,
                  description: ap.providerId ? `${ap.providerId} / ${effModel}` : effModel,
                  icon: (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: ap.color || '#38bdf8' }}
                    />
                  ),
                  active:
                    resolvedSideTaskTarget?.kind === 'agent' &&
                    resolvedSideTaskTarget.agentId === ap.id,
                  onSelect: () => setSideTaskTarget({ kind: 'agent', agentId: ap.id }),
                };
              }),
            },
          ]
        : []),
      ...connectedProviders.map((p) => ({
        title: `${p.name} (${p.models.length})`,
        items: p.models.map((m) => ({
          id: `side-model:${p.id}:${m}`,
          label: m,
          icon: <ProviderIcon providerId={p.id} size={12} />,
          statusDot: 'ready' as const,
          active:
            resolvedSideTaskTarget?.kind === 'model' &&
            resolvedSideTaskTarget.provider === p.id &&
            resolvedSideTaskTarget.model === m,
          onSelect: () => setSideTaskTarget({ kind: 'model', provider: p.id, model: m }),
        })),
      })),
      {
        items: [
          {
            id: 'side-connect-provider',
            label: 'Connect AI Provider or Local Model...',
            icon: <Settings size={12} strokeWidth={1.75} />,
            onSelect: () => {
              setSideTaskTargetOpen(false);
              openSettings('providers');
            },
          },
        ],
      },
    ],
    [agentPersonas, connectedProviders, activeModel, resolvedSideTaskTarget, openSettings]
  );

  const sideTaskModeMeta: Record<
    'explore' | 'plan' | 'review' | 'code',
    { label: string; writeAccess: boolean; scopeText: string; placeholder: string }
  > = {
    explore: {
      label: 'Explore',
      writeAccess: false,
      scopeText: 'Read-only: inspects files and reports findings without editing code',
      placeholder: 'What should this side agent find or explain in the codebase?',
    },
    plan: {
      label: 'Plan',
      writeAccess: false,
      scopeText: 'Read-only: designs an architecture or refactor plan without editing code',
      placeholder: 'What feature or refactor should this side agent plan?',
    },
    review: {
      label: 'Review',
      writeAccess: false,
      scopeText: 'Read-only: audits files or diffs for bugs and risks without editing code',
      placeholder: 'What files or changes should this side agent audit for bugs?',
    },
    code: {
      label: 'Code',
      writeAccess: true,
      scopeText: 'Write access: edits workspace files and verifies its own changes',
      placeholder: 'What focused edit or fix should this side agent implement?',
    },
  };

  const launchCurrentSideTask = () => {
    const taskBody = subagentTask.trim();
    if (!taskBody || !resolvedSideTaskTarget || !resolvedSideTaskTarget.ready) return;
    setSubagentTask('');
    setSubagentModalOpen(false);
    void launchSubagentDirect(
      resolvedSideTaskTarget.provider,
      resolvedSideTaskTarget.model,
      subagentRole,
      taskBody,
      [],
      resolvedSideTaskTarget.agentId
    );
  };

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
      const [, rawTarget, mdl, roleFlag, taskBody] = agentMatch;
      const matchedPersona = agentPersonas.find(
        (a) =>
          a.id.toLowerCase() === rawTarget.toLowerCase() ||
          a.name.toLowerCase() === rawTarget.toLowerCase()
      );
      const targetProv = providers.find((p) => p.id.toLowerCase() === rawTarget.toLowerCase());
      const resolvedProv = matchedPersona?.providerId || targetProv?.id || activeProviderId || rawTarget;
      const resolvedModel =
        mdl || matchedPersona?.model || targetProv?.models[0] || activeModel || '';
      setInput('');
      setComposerMode('write');
      stickToBottomRef.current = true;
      setIsNearBottom(true);
      void launchSubagentDirect(
        resolvedProv,
        resolvedModel,
        roleFlag || 'code',
        taskBody,
        [],
        matchedPersona?.id ?? null
      );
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
  const showStreamingHere = Boolean(
    streamingTurn && (!runningChatSessionId || runningChatSessionId === activeChatSessionId)
  );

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

  const handleChatDrop = (ev: React.DragEvent) => {
    const raw = ev.dataTransfer.getData('application/x-axonweft-item');
    if (!raw) return;
    ev.preventDefault();
    try {
      const item = JSON.parse(raw) as {
        kind: 'agent' | 'team' | 'file';
        id?: string;
        path?: string;
        name?: string;
      };
      if (item.kind === 'agent' && item.id) {
        setActiveSessionAgent(item.id);
        useWorkspaceStore.getState().showToast(`Active Chat agent: ${item.name ?? item.id}`, 'info');
      } else if (item.kind === 'team' && item.id) {
        setActiveSessionTeam(item.id);
        useWorkspaceStore.getState().showToast(`Active Chat team: ${item.name ?? item.id}`, 'info');
      } else if (item.kind === 'file' && item.path) {
        toggleSessionFileTag(item.path);
        useWorkspaceStore.getState().showToast(`Tagged ${item.name ?? item.path} in Chat`, 'info');
      }
    } catch {
      /* ignore invalid drop payload */
    }
  };

  return (
    <div
      ref={panelRootRef}
      onDragOver={(ev) => {
        if (ev.dataTransfer.types.includes('application/x-axonweft-item')) {
          ev.preventDefault();
          ev.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={handleChatDrop}
      className="relative flex-1 min-h-0 flex flex-row bg-transparent overflow-hidden"
    >
      <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-transparent overflow-hidden">
        {/* Clean 3-Part Top Bar: Left Drawer Toggle | Centered Session Title | Right More */}
        <div className="h-9 px-2.5 shadow-[0_6px_18px_-10px_rgba(0,2,12,0.58)] bg-white/[0.018] grid grid-cols-[minmax(max-content,1fr)_minmax(0,260px)_minmax(max-content,1fr)] items-center gap-2 shrink-0 overflow-hidden">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              title={sessionsDrawerOpen ? 'Close Sessions Drawer' : 'Open Sessions Drawer'}
              aria-label="Sessions"
              onClick={() => setSessionsDrawerOpen((o) => !o)}
              className={`h-7 w-7 rounded-[var(--radius-xs)] flex items-center justify-center transition-colors shrink-0 ${
                sessionsDrawerOpen
                  ? 'glass-neu-tile-active text-[var(--accent)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.07]'
              }`}
            >
              {sessionsDrawerOpen ? (
                <PanelLeftClose size={14} strokeWidth={1.75} />
              ) : (
                <PanelLeft size={14} strokeWidth={1.75} />
              )}
            </button>
          </div>

          <div className="flex items-center justify-center min-w-0 max-w-[260px]">
            {activeSession && renamingSessionId === activeSession.id ? (
              <input
                autoFocus
                value={renameSessionDraft}
                onFocus={(ev) => ev.currentTarget.select()}
                onChange={(ev) => setRenameSessionDraft(ev.target.value)}
                onBlur={commitHistoryRename}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter') {
                    ev.preventDefault();
                    commitHistoryRename();
                  } else if (ev.key === 'Escape') {
                    ev.preventDefault();
                    cancelRenameSessionRef.current = true;
                    setRenamingSessionId(null);
                  }
                }}
                className="w-44 h-6 px-2 rounded glass-well text-xs text-center text-[var(--foreground)] focus:outline-none"
              />
            ) : (
              <span
                onDoubleClick={() => {
                  if (activeSession) startHistoryRename(activeSession.id, activeSession.title);
                }}
                title="Double-click to rename session"
                className="text-xs font-medium text-[var(--foreground)] truncate text-center cursor-text px-2"
              >
                {activeSession?.title ?? 'New Chat'}
              </span>
            )}
          </div>

          <div className="flex items-center justify-end gap-1 shrink-0">
            <button
              ref={chatActionsRef}
              type="button"
              title="Session Actions"
              onClick={() => setChatActionsOpen((o) => !o)}
              className={`h-7 w-7 rounded-[var(--radius-xs)] flex items-center justify-center transition-colors ${
                chatActionsOpen || subagentModalOpen
                  ? 'glass-neu-tile-open text-[var(--accent)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.07]'
              }`}
            >
              <MoreHorizontal size={15} strokeWidth={1.85} />
            </button>
          </div>
        </div>

        {/* Non-Space-Taking Floating Sessions Drawer over Full-Width Chat Area */}
        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          {sessionsDrawerOpen && (
            <>
              <div
                aria-hidden="true"
                onClick={() => setSessionsDrawerOpen(false)}
                className="absolute inset-0 z-[28] bg-black/12"
              />
              <aside className="absolute top-0 bottom-0 left-0 z-[30] w-[228px] max-w-[84%] glass-floating-drawer flex flex-col overflow-hidden animate-drawer-in">
              <div className="px-2.5 pt-2.5 pb-2 flex items-center justify-between gap-2 shrink-0">
                <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted-foreground)] px-1">
                  Sessions
                </span>
                <button
                  type="button"
                  title="New Chat Session"
                  onClick={() => createChatSession()}
                  className="h-6 px-2 rounded-[var(--radius-xs)] glass-pill text-[11px] font-medium text-[var(--foreground)] inline-flex items-center gap-1 shrink-0"
                >
                  <Plus size={11} strokeWidth={2} />
                  <span>New</span>
                </button>
              </div>

              <div className="px-2.5 pb-2 shrink-0">
                <div className="relative">
                  <Search
                    size={12}
                    strokeWidth={1.75}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)] pointer-events-none"
                  />
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(ev) => setHistorySearch(ev.target.value)}
                    placeholder="Search sessions..."
                    className="w-full h-7 pl-7 pr-2.5 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto hairline-scroll px-2 pb-3 space-y-3">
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
                    No matching sessions.
                  </div>
                )}
              </div>
            </aside>
            </>
          )}

          <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-transparent overflow-hidden">

      {subagentModalOpen && (
        <div
          data-side-task-card="true"
          className="mx-3 mt-2.5 p-3.5 rounded-[var(--radius-lg)] glass-card space-y-2.5 text-xs shrink-0 animate-popover-in"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <Bot size={13} strokeWidth={1.85} className="text-[var(--accent)] shrink-0" />
                <span className="font-semibold text-[var(--foreground)]">
                  Run Focused Side Task
                </span>
                <span className="px-1.5 py-0.5 rounded-[var(--radius-xs)] glass-well font-mono text-[9.5px] text-[var(--muted-foreground)]">
                  Shared Memory
                </span>
              </div>
              <p className="text-[11px] text-[var(--muted-foreground)] leading-snug">
                Run a one-off task on any connected AI model, Local AI, API key, or Custom Agent without changing your main chat.
              </p>
            </div>
            <button
              type="button"
              aria-label="Close side task panel"
              onClick={() => setSubagentModalOpen(false)}
              className="h-6 w-6 rounded-[var(--radius-xs)] flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] shrink-0"
            >
              <X size={12} strokeWidth={1.75} />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              ref={sideTaskTargetRef}
              type="button"
              onClick={() => setSideTaskTargetOpen((o) => !o)}
              className="h-8 px-2.5 rounded-[var(--radius-sm)] glass-pill flex items-center gap-2 text-xs text-[var(--foreground)] min-w-0 flex-1 sm:max-w-[320px]"
            >
              <span className="shrink-0 flex items-center">
                {resolvedSideTaskTarget?.kind === 'agent' ? (
                  <Bot
                    size={12}
                    style={{ color: resolvedSideTaskTarget.color || 'var(--accent)' }}
                  />
                ) : resolvedSideTaskTarget ? (
                  <ProviderIcon providerId={resolvedSideTaskTarget.provider} size={12} />
                ) : (
                  <Settings size={12} className="text-[var(--muted-foreground)]" />
                )}
              </span>
              <span className="font-medium truncate">
                {resolvedSideTaskTarget?.label ?? 'Select Model or Agent'}
              </span>
              {resolvedSideTaskTarget && (
                <span className="px-1.5 py-0.5 rounded-[var(--radius-xs)] glass-well font-mono text-[9.5px] text-[var(--muted-foreground)] shrink-0">
                  {resolvedSideTaskTarget.badge}
                </span>
              )}
              <ChevronDown
                size={11}
                strokeWidth={1.75}
                className="text-[var(--muted-foreground)] ml-auto shrink-0"
              />
            </button>

            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-[var(--radius-sm)] glass-well shrink-0">
              {(['explore', 'plan', 'review', 'code'] as const).map((mode) => {
                const active = subagentRole === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setSubagentRole(mode)}
                    className={`h-7 px-2.5 rounded-[var(--radius-xs)] text-[11px] transition-all ${
                      active
                        ? 'glass-pill text-[var(--foreground)] font-medium'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {sideTaskModeMeta[mode].label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--muted-foreground)]">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                sideTaskModeMeta[subagentRole].writeAccess
                  ? 'bg-[var(--warning)]'
                  : 'bg-[var(--success)]'
              }`}
            />
            <span>{sideTaskModeMeta[subagentRole].scopeText}</span>
          </div>

          <div className="flex items-center gap-2">
            <input
              autoFocus
              type="text"
              value={subagentTask}
              onChange={(ev) => setSubagentTask(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' && subagentTask.trim()) {
                  ev.preventDefault();
                  launchCurrentSideTask();
                } else if (ev.key === 'Escape') {
                  ev.preventDefault();
                  setSubagentModalOpen(false);
                }
              }}
              placeholder={sideTaskModeMeta[subagentRole].placeholder}
              className="flex-1 min-w-0 h-8 px-3 rounded-[var(--radius-sm)] glass-well text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none focus:outline-none"
            />
            <button
              type="button"
              disabled={!subagentTask.trim() || !resolvedSideTaskTarget?.ready}
              onClick={launchCurrentSideTask}
              className="h-8 px-3 rounded-[var(--radius-sm)] glass-gem text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-35 shrink-0"
            >
              <Play size={11} strokeWidth={2} />
              <span>Run Task</span>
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
              <div className="py-8 flex flex-col items-center text-center space-y-3">
                <AxonweftLogoMark size={42} glow />
                <h2 className="text-xl font-semibold tracking-[-0.02em] text-[var(--foreground)] m-0">
                  Start building with Axonweft
                </h2>
                <p className="text-xs text-[var(--muted-foreground)] max-w-sm leading-relaxed">
                  Ask a question, tag files with @, or select one or more Custom Teams and Agents in the model bar below to collaborate together.
                </p>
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
                  ) : (() => {
                    const metaProv = parseMetaProviderModel(msg.meta);
                    const firstStepProv = msg.activitySteps.find((s) => s.provider || s.model);
                    const turnProvider = metaProv?.provider ?? firstStepProv?.provider ?? null;
                    const turnModel = metaProv?.model ?? firstStepProv?.model ?? null;
                    const pickerDiffers = Boolean(
                      isLastMessage &&
                        !activeTeam &&
                        !activeAgent &&
                        turnModel &&
                        activeModel &&
                        (turnModel !== activeModel ||
                          (turnProvider && activeProviderId && turnProvider !== activeProviderId))
                    );

                    return (
                    <div className="group relative space-y-2.5 px-0.5">
                      {turnModel && (
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="inline-flex items-center gap-1.5 min-w-0">
                            {turnProvider && <ProviderIcon providerId={turnProvider} size={11} />}
                            <span className="font-mono text-[11px] font-medium text-foreground/85 truncate">
                              {turnModel}
                            </span>
                            {turnProvider && (
                              <span className="font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
                                {turnProvider}
                              </span>
                            )}
                          </div>
                          {pickerDiffers && (
                            <span
                              title="Your bottom model picker is currently set to a different model for the next turn."
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded glass-pill font-mono text-[10px] text-[var(--muted-foreground)] shrink-0"
                            >
                              <span>Picker: {activeModel}</span>
                            </span>
                          )}
                        </div>
                      )}

                      {msg.flowRunCard && (
                        <FlowRunCardView
                          card={msg.flowRunCard}
                          isRunning={isRunning}
                          onFocusStage={(wfId, nid) => {
                            switchWorkflow(wfId);
                            selectNode(nid);
                            openPanel('inspector');
                          }}
                          onRetryStage={(wfId, nid) => {
                            switchWorkflow(wfId);
                            void runFlow(false, nid);
                          }}
                        />
                      )}

                      {msg.segments && msg.segments.length > 0 ? (
                        <>
                          <SegmentedTurnView
                            segments={msg.segments}
                            provider={turnProvider ?? undefined}
                            model={turnModel}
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
                              provider={turnProvider}
                              model={turnModel}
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
                          fallbackResetsAt={msg.interrupted.resetsAt ?? null}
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
                              onClick={() => {
                                openPanel('files');
                                window.setTimeout(
                                  () =>
                                    window.dispatchEvent(
                                      new CustomEvent('axonweft-focus-git-changes')
                                    ),
                                  30
                                );
                              }}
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
                    );
                  })()}
                </div>
              );
            })}

            {showStreamingHere && streamingTurn && (
              <div className="space-y-2.5 px-0.5">
                <div className="inline-flex items-center gap-1.5 min-w-0">
                  <ProviderIcon providerId={streamingTurn.provider} size={11} />
                  <span className="font-mono text-[11px] font-medium text-foreground/85 truncate">
                    {streamingTurn.model || activeModel || streamingTurn.provider}
                  </span>
                  <span className="font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
                    {streamingTurn.provider}
                  </span>
                </div>
                <SegmentedTurnView
                  isLive
                  startedAtMs={streamingTurn.startedAtMs}
                  provider={streamingTurn.provider}
                  model={streamingTurn.model ?? activeModel}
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

          {scopedNode && (() => {
            const stageIn = getNodeInputs(scopedNode).length;
            const stageOut = getNodeOutputs(scopedNode).length;
            const stageProv = scopedNode.provider || activeProviderId;
            const stageModel = scopedNode.model || activeModel || 'Inherit model';
            return (
              <div className="px-2.5 py-2 rounded-[var(--radius-md)] glass-card flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <Network size={12} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
                  <span className="font-mono text-[10px] uppercase text-[var(--muted-foreground)] shrink-0">
                    [{scopedNode.tag}]
                  </span>
                  <span className="text-xs font-medium text-[var(--foreground)] truncate">
                    {scopedNode.title}
                  </span>
                  <span className="font-mono text-[10px] text-[var(--muted-foreground)] shrink-0">
                    {stageIn} in -&gt; {stageOut} out
                  </span>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded glass-well font-mono text-[10px] text-[var(--muted-foreground)] truncate max-w-[155px]">
                    <ProviderIcon providerId={stageProv} size={10} />
                    <span className="truncate">{stageModel}</span>
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={isRunning}
                    title="Execute Canvas workflow from this stage onward"
                    onClick={() => void runFlow(false, scopedNode.id)}
                    className="h-6 px-2 rounded-[var(--radius-sm)] glass-gem text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-45"
                  >
                    <Play size={10} strokeWidth={2} />
                    <span>Run From Stage</span>
                  </button>
                  <button
                    type="button"
                    title="Open stage details in Canvas Inspector"
                    onClick={() => {
                      selectNode(scopedNode.id);
                      openPanel('inspector');
                    }}
                    className="h-6 px-2 rounded-[var(--radius-sm)] glass-pill text-[11px] text-[var(--foreground)]"
                  >
                    Inspect
                  </button>
                  <button
                    type="button"
                    title="Clear Scoped Canvas Stage"
                    onClick={() => setScopedNode(null)}
                    className="h-6 w-6 rounded-[var(--radius-sm)] hover:bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center justify-center"
                  >
                    <X size={11} strokeWidth={1.75} />
                  </button>
                </div>
              </div>
            );
          })()}

          {totalTags > 0 && (
            <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar">
              {taggedSkillIds.map((sid) => {
                const sk = skills.find((item) => item.id === sid);
                const label = sk ? `${sk.name} (${sk.scope})` : sid;
                return (
                  <span
                    key={`sk-${sid}`}
                    title="Pinned skill active for every turn in this chat tab"
                    className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-lg bg-warning/15 shadow-[0_4px_12px_-4px_rgba(0,1,10,0.65)] text-[11px] text-[var(--foreground)] shrink-0"
                  >
                    <Wrench size={10} strokeWidth={1.75} className="text-[var(--warning)] shrink-0" />
                    <span className="truncate max-w-[150px] font-mono">{label}</span>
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
                  className="group/ftag inline-flex items-center gap-0.5 h-6 pl-2 pr-1 rounded-lg glass-pill text-[11px] text-[var(--foreground)] shrink-0"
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
                    <span className="truncate max-w-[150px] font-mono">{fp}</span>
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
                    className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-lg bg-success/15 shadow-[0_4px_12px_-4px_rgba(0,1,10,0.65)] text-[11px] text-[var(--foreground)] shrink-0"
                  >
                    <Network size={10} strokeWidth={1.75} className="text-[var(--success)] shrink-0" />
                    <span className="truncate max-w-[140px] font-mono">{nd.title}</span>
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
                    className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-md glass-pill text-[11px] text-[var(--foreground)] shrink-0"
                  >
                    <Network size={10} strokeWidth={1.75} className="text-sky-400 shrink-0" />
                    <span className="truncate max-w-[140px] font-mono">{wf.name}</span>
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
                    className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-md glass-pill text-[11px] text-[var(--foreground)] shrink-0"
                  >
                    <ProviderIcon providerId={prov} size={10} />
                    <span className="truncate max-w-[155px] font-mono">{agentKey}</span>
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
                  className="h-6 px-1.5 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--error)] whitespace-nowrap shrink-0"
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
                      className="cq-chat-label text-[10px] font-mono text-[var(--muted-foreground)] hover:text-[var(--success)] transition-colors"
                    >
                      Check all
                    </button>
                  )}
                  {memoryTasks.length > openMemoryTasks && (
                    <button
                      type="button"
                      title="Remove completed tasks"
                      onClick={() => void clearCompletedMemoryTasks()}
                      className="cq-chat-label text-[10px] font-mono text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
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
            <div className="rounded-[var(--radius-md)] glass-well overflow-hidden">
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
            className="rounded-[var(--radius-lg)] glass-composer overflow-visible"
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

            <div className="px-2.5 sm:px-3 pb-2.5 pt-1 flex items-center justify-between gap-1.5 flex-nowrap min-w-0">
              <div className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
                <button
                  ref={plusBtnRef}
                  type="button"
                  title="Attach files/images or tag skills, workspace files, workflows & models"
                  onClick={() => setPlusMenuOpen((o) => !o)}
                  className={`h-8 rounded-[var(--radius-sm)] flex items-center justify-center gap-1 text-xs shrink-0 ${
                    totalTags > 0
                      ? 'px-2 glass-gem font-medium'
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
                  title="Select AI Model, Custom Agent, or Custom Team"
                  onClick={() => setModelOpen((o) => !o)}
                  className="h-8 px-2 rounded-[var(--radius-sm)] glass-pill flex items-center gap-1.5 text-xs text-[var(--foreground)] min-w-0 shrink max-w-[260px]"
                >
                  <span className="shrink-0 flex items-center">
                    {activeTeam ? (
                      <Users size={12} style={{ color: activeTeam.color || 'var(--accent)' }} />
                    ) : activeAgent ? (
                      <Bot size={12} style={{ color: activeAgent.color || 'var(--accent)' }} />
                    ) : (
                      <ProviderIcon providerId={activeProviderId} size={12} />
                    )}
                  </span>
                  <span className="font-medium truncate">
                    {activeTeam
                      ? `${activeTeam.name} (${activeTeam.agentIds.length} agents)`
                      : activeAgent
                        ? `${activeAgent.name} (${activeAgent.model || activeModel || 'default'})`
                        : activeModel || 'Connect Model'}
                  </span>
                  <ChevronDown size={11} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
                </button>

                <button
                  ref={optionsRef}
                  type="button"
                  title={`Approval Mode & Effort (${modeLabel} / ${activeEffort})`}
                  onClick={() => setOptionsOpen((o) => !o)}
                  className={`h-8 px-2 rounded-[var(--radius-sm)] flex items-center gap-1.5 text-xs transition-colors shrink-0 ${
                    optionsOpen || showMdBar
                      ? 'glass-neu-tile-open text-[var(--accent)]'
                      : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <SlidersHorizontal size={12} strokeWidth={1.75} className="shrink-0" />
                  <span className="cq-chat-label whitespace-nowrap">
                    {modeLabel} / {activeEffort}
                  </span>
                </button>

                <button
                  type="button"
                  title="Draft or update the visual workflow on Canvas before editing code"
                  onClick={() => setDraftOnCanvas(!draftOnCanvas)}
                  className={`h-8 px-2 rounded-[var(--radius-sm)] flex items-center gap-1.5 text-xs transition-all shrink-0 ${
                    draftOnCanvas
                      ? 'glass-gem font-medium'
                      : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <Network size={12} strokeWidth={1.75} className="shrink-0" />
                  <span className="cq-chat-label whitespace-nowrap">Draft on Canvas</span>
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
                  {(voiceStarting || voiceTranscribing) && (() => {
                    const radius = 17;
                    const circumference = 2 * Math.PI * radius;
                    const hasPct = voiceProgressPct !== null;
                    const pct = hasPct ? Math.max(4, Math.min(100, voiceProgressPct)) : 28;
                    const dashOffset = circumference * (1 - pct / 100);
                    return (
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 38 38"
                        className={`pointer-events-none absolute -inset-[3px] w-[38px] h-[38px] z-20 ${
                          hasPct ? '-rotate-90' : 'animate-mic-spin'
                        }`}
                      >
                        <circle
                          cx="19"
                          cy="19"
                          r={radius}
                          fill="none"
                          stroke="currentColor"
                          strokeOpacity="0.16"
                          strokeWidth="2"
                          className="text-[var(--accent)]"
                        />
                        <circle
                          cx="19"
                          cy="19"
                          r={radius}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeDasharray={circumference}
                          strokeDashoffset={dashOffset}
                          className="text-[var(--accent)] transition-[stroke-dashoffset] duration-150"
                        />
                      </svg>
                    );
                  })()}
                  <button
                    type="button"
                    disabled={voiceTranscribing}
                    title={
                      voiceTranscribing
                        ? voiceStatusText || 'Converting voice to text...'
                        : voiceActive || voiceStarting
                          ? 'Stop recording and convert to words (Ctrl+Shift+M)'
                          : 'Record voice input (Ctrl+Shift+M)'
                    }
                    onClick={() => void toggleVoiceDictation()}
                    className={`relative z-10 h-8 w-8 flex items-center justify-center transition-all duration-150 disabled:opacity-80 ${
                      voiceActive
                        ? 'rounded-full bg-[#ef4444] hover:bg-[#dc2626] text-white shadow-[0_0_12px_rgba(239,68,68,0.55)]'
                        : voiceStarting || voiceTranscribing
                          ? 'rounded-full glass-pill text-[var(--accent)]'
                          : 'rounded-[var(--radius-sm)] glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <Mic size={14} strokeWidth={voiceActive ? 2.15 : 1.75} />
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
          </div>
        </div>

      <PopoverMenu
        open={modelOpen}
        anchorRef={modelRef}
        onClose={() => setModelOpen(false)}
        searchable
        searchPlaceholder="Filter models, Local AI, APIs & agents..."
        preferAbove
        minWidth={264}
        sections={modelSections}
      />

      <PopoverMenu
        open={sideTaskTargetOpen}
        anchorRef={sideTaskTargetRef}
        onClose={() => setSideTaskTargetOpen(false)}
        searchable
        searchPlaceholder="Search Custom Agents, CLIs, Local AI & API keys..."
        minWidth={286}
        sections={sideTaskTargetSections}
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
            title: 'Session & Sandbox',
            items: [
              {
                id: 'new-chat-session',
                label: 'New Chat Session',
                icon: <Plus size={12} />,
                onSelect: () => createChatSession(),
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
              {
                id: 'launch-subagent',
                label: 'Run Side Task...',
                hint: 'Any Model',
                disabled: isRunning,
                onSelect: () => {
                  setSubagentModalOpen((o) => !o);
                },
              },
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
                              ? 'Pin Helper Models'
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
                      openPanel('swarm');
                    }}
                    className="px-2.5 py-2 rounded-[var(--radius-sm)] glass-neu-slot text-left flex items-center gap-2 text-[var(--foreground)]"
                  >
                    <Users size={13} className="text-[var(--accent)] shrink-0" />
                    <span className="truncate font-medium">Custom Teams</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void attachSessionWorktree();
                    }}
                    className="px-2.5 py-2 rounded-[var(--radius-sm)] glass-neu-slot text-left flex items-center gap-2 text-[var(--foreground)]"
                  >
                    <GitBranch size={13} className="text-[var(--success)] shrink-0" />
                    <span className="truncate font-medium">Safe Branch</span>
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
                    <span>Pin Helper Models</span>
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
                      Connected Collaborator Models (CLI, Local &amp; API)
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
