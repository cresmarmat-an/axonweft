import { ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';

export function TrustBanner() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const trusted = useWorkspaceStore((s) => s.trusted);
  const setTrustModalOpen = useWorkspaceStore((s) => s.setTrustModalOpen);

  if (!rootPath || trusted) return null;

  return (
    <div className="h-8 shrink-0 px-3 bg-[var(--warning)]/12 border-b border-[var(--warning)]/30 flex items-center justify-between gap-3 text-xs">
      <div className="flex items-center gap-2 text-[var(--warning)] truncate">
        <ShieldAlert size={13} strokeWidth={1.75} className="shrink-0" />
        <span className="truncate">
          Restricted Mode (Read-Only): CLIs, hooks, MCP tools, and Terminal execution are disabled
          until this folder is trusted.
        </span>
      </div>
      <button
        type="button"
        onClick={() => setTrustModalOpen(true)}
        className="px-2.5 py-0.5 rounded-md bg-[var(--warning)]/20 hover:bg-[var(--warning)]/30 text-[var(--warning)] font-medium shrink-0 transition-colors"
      >
        Review Trust
      </button>
    </div>
  );
}

export function TrustModal() {
  const open = useWorkspaceStore((s) => s.trustModalOpen);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const folderName = useWorkspaceStore((s) => s.folderName);
  const setTrustModalOpen = useWorkspaceStore((s) => s.setTrustModalOpen);
  const trustCurrentFolder = useWorkspaceStore((s) => s.trustCurrentFolder);

  if (!open || !rootPath) return null;

  return (
    <div
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) setTrustModalOpen(false);
      }}
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-xl bg-[var(--card)] border border-[var(--card-border)] shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--card-border)] flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
            <ShieldAlert size={15} strokeWidth={1.75} className="text-[var(--warning)]" />
            <span>Workspace Trust Required</span>
          </div>
          <button
            type="button"
            onClick={() => setTrustModalOpen(false)}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar)]"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs text-[var(--muted-foreground)] leading-relaxed">
          <p>
            Trusting <span className="text-[var(--foreground)] font-medium">{folderName}</span>{' '}
            allows Axonweft to run local agent CLIs, hooks, snapshots, and the ConPTY terminal
            inside:
          </p>
          <div className="px-3 py-2 rounded-lg bg-[var(--sidebar)] border border-[var(--card-border)] font-mono text-[var(--foreground)] break-all">
            {rootPath}
          </div>
          <p>
            If you do not trust the files in this repository, stay in Restricted Mode to safely
            inspect flows, specs, and files without running commands.
          </p>
        </div>

        <div className="px-4 py-3 bg-[var(--sidebar)] border-t border-[var(--card-border)] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setTrustModalOpen(false)}
            className="h-8 px-3 rounded-lg border border-[var(--card-border)] text-xs text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
          >
            Stay Restricted
          </button>
          <button
            type="button"
            onClick={() => void trustCurrentFolder()}
            className="h-8 px-3.5 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium flex items-center gap-1.5 hover:opacity-90 transition-opacity"
          >
            <ShieldCheck size={14} strokeWidth={1.75} />
            <span>Trust Folder</span>
          </button>
        </div>
      </div>
    </div>
  );
}
