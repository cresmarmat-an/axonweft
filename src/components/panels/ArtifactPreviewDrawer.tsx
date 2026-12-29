import { useEffect, useMemo, useState } from 'react';
import { Check, Code2, Copy, Download, Eye, MousePointerClick, Send, X } from 'lucide-react';
import { buildArtifactSrcDoc } from '../../lib/artifacts';
import { useWorkspaceStore } from '../../store/workspaceStore';

export function ArtifactPreviewDrawer() {
  const activeArtifact = useWorkspaceStore((s) => s.activeArtifact);
  const artifactHistory = useWorkspaceStore((s) => s.artifactHistory);
  const openArtifact = useWorkspaceStore((s) => s.openArtifact);
  const closeArtifact = useWorkspaceStore((s) => s.closeArtifact);
  const sendChat = useWorkspaceStore((s) => s.sendChat);
  const requestComposerDraft = useWorkspaceStore((s) => s.requestComposerDraft);
  const saveWorkspaceFile = useWorkspaceStore((s) => s.saveWorkspaceFile);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [inspectMode, setInspectMode] = useState(false);
  const [editPrompt, setEditPrompt] = useState('');
  const [copied, setCopied] = useState(false);

  const srcDoc = useMemo(
    () => (activeArtifact ? buildArtifactSrcDoc(activeArtifact, inspectMode) : ''),
    [activeArtifact, inspectMode]
  );

  useEffect(() => {
    if (!inspectMode) return;
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as {
        type?: string;
        tag?: string;
        id?: string;
        className?: string;
        text?: string;
      } | null;
      if (!data || data.type !== 'axonweft-inspect-element') return;
      const selector = `<${data.tag || 'div'}${data.id ? `#${data.id}` : ''}${data.className ? ` class="${data.className}"` : ''}>`;
      const textHint = data.text ? ` "${data.text}"` : '';
      const snippet = `Selected UI element ${selector}${textHint} in "${activeArtifact?.title ?? 'preview'}": `;
      setEditPrompt(snippet);
      requestComposerDraft(snippet);
      setInspectMode(false);
      showToast('Attached clicked UI element to prompt', 'info');
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [inspectMode, activeArtifact?.title, requestComposerDraft, showToast]);

  if (!activeArtifact) return null;

  const sameTitleVersions = artifactHistory
    .filter((a) => a.title === activeArtifact.title)
    .sort((a, b) => a.version - b.version);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeArtifact.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      showToast('Copy failed', 'error');
    }
  };

  const handleSaveToProject = async () => {
    if (!rootPath) {
      showToast('Open a folder or project first', 'error');
      return;
    }
    const ext =
      activeArtifact.kind === 'html'
        ? 'html'
        : activeArtifact.kind === 'svg'
          ? 'svg'
          : activeArtifact.kind === 'mermaid'
            ? 'mmd'
            : activeArtifact.kind === 'markdown'
              ? 'md'
              : activeArtifact.language || 'txt';
    const slug = activeArtifact.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'preview';
    const relPath = `artifacts/${slug}-v${activeArtifact.version}.${ext}`;
    const ok = await saveWorkspaceFile(relPath, activeArtifact.content);
    if (ok) {
      showToast(`Saved to ${relPath}`, 'success');
    }
  };

  const handleQuickRefine = async () => {
    const req = editPrompt.trim();
    if (!req) return;
    setEditPrompt('');
    await sendChat(
      `Update the "${activeArtifact.title}" (${activeArtifact.language}) preview with this change: ${req}\n\nReturn the complete updated code block so Preview refreshes automatically.`
    );
  };

  return (
    <>
      <div
        aria-hidden="true"
        onClick={closeArtifact}
        className="absolute inset-0 z-[32] bg-black/18"
      />
      <aside className="absolute top-0 bottom-0 right-0 z-[34] w-[min(92%,560px)] min-w-[280px] h-full flex flex-col glass-floating-drawer-right overflow-hidden animate-drawer-right-in">
      <div className="h-11 px-3.5 flex items-center justify-between gap-2 shrink-0 bg-white/[0.02]">
        <div className="flex items-center gap-2 min-w-0">
          <Eye size={13} className="text-[var(--accent)] shrink-0" />
          <span className="text-xs font-semibold text-[var(--foreground)] truncate">
            {activeArtifact.title}
          </span>
          {sameTitleVersions.length > 1 && (
            <div className="flex items-center gap-1">
              {sameTitleVersions.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => openArtifact(v)}
                  className={`h-5 px-1.5 rounded-md font-mono text-[10px] transition-colors ${
                    v.id === activeArtifact.id
                      ? 'glass-gem font-semibold'
                      : 'glass-well text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  v{v.version}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="p-0.5 rounded-lg glass-well flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`h-6 px-2 rounded-md text-[11px] flex items-center gap-1 transition-colors ${
                viewMode === 'preview'
                  ? 'glass-pill text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Eye size={11} />
              <span>Preview</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('code')}
              className={`h-6 px-2 rounded-md text-[11px] flex items-center gap-1 transition-colors ${
                viewMode === 'code'
                  ? 'glass-pill text-[var(--foreground)] font-medium'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <Code2 size={11} />
              <span>Code</span>
            </button>
          </div>

          {viewMode === 'preview' && activeArtifact.kind !== 'code' && (
            <button
              type="button"
              title="Inspect Element: click any rendered UI element to attach it to Chat"
              onClick={() => setInspectMode((v) => !v)}
              className={`h-7 px-2 rounded-lg text-[11px] flex items-center gap-1 transition-all ${
                inspectMode
                  ? 'glass-gem font-medium'
                  : 'glass-pill text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <MousePointerClick size={12} />
              <span>Inspect</span>
            </button>
          )}

          <button
            type="button"
            title="Copy code"
            onClick={() => void handleCopy()}
            className="h-7 w-7 rounded-lg glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            {copied ? <Check size={12} className="text-[var(--success)]" /> : <Copy size={12} />}
          </button>

          <button
            type="button"
            title="Save to project"
            onClick={() => void handleSaveToProject()}
            className="h-7 w-7 rounded-lg glass-pill flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <Download size={12} />
          </button>

          <button
            type="button"
            title="Close preview"
            onClick={closeArtifact}
            className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden bg-[#0b1019]">
        {viewMode === 'preview' && activeArtifact.kind !== 'code' ? (
          <iframe
            title={activeArtifact.title}
            sandbox="allow-scripts"
            srcDoc={srcDoc}
            className="w-full h-full border-0 bg-[#0b1019]"
          />
        ) : (
          <pre className="w-full h-full overflow-auto hairline-scroll p-4 font-mono text-xs text-foreground/90 leading-relaxed whitespace-pre-wrap break-words">
            {activeArtifact.content}
          </pre>
        )}
      </div>

      <div className="p-2.5 bg-white/[0.02] shrink-0">
        <div className="flex items-center gap-2 rounded-xl glass-well px-2.5 py-1.5">
          <input
            value={editPrompt}
            onChange={(ev) => setEditPrompt(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' && !ev.shiftKey) {
                ev.preventDefault();
                void handleQuickRefine();
              }
            }}
            placeholder="Ask AI to tweak this preview (e.g. make buttons larger)..."
            className="flex-1 bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
          <button
            type="button"
            disabled={!editPrompt.trim()}
            onClick={() => void handleQuickRefine()}
            className="h-7 px-2.5 rounded-lg glass-gem text-[11px] font-medium flex items-center gap-1 disabled:opacity-40"
          >
            <Send size={11} />
            <span>Update</span>
          </button>
        </div>
      </div>
      </aside>
    </>
  );
}
