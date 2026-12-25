import { ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';

export function TrustBanner() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const trusted = useWorkspaceStore((s) => s.trusted);
  const setTrustModalOpen = useWorkspaceStore((s) => s.setTrustModalOpen);

  if (!rootPath || trusted) return null;

  return (
    <div className="h-8 shrink-0 px-3.5 bg-warning/12 backdrop-blur-md shadow-[0_6px_18px_-8px_rgba(0,2,12,0.65)] flex items-center justify-between gap-3 text-xs">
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
        className="px-2.5 py-0.5 rounded-md bg-warning/20 hover:bg-warning/30 text-[var(--warning)] font-medium shrink-0 transition-colors"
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
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl glass-modal overflow-hidden">
        <div className="px-5 py-3.5 bg-white/[0.02] flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
            <ShieldAlert size={15} strokeWidth={1.75} className="text-[var(--warning)]" />
            <span>Workspace Trust Required</span>
          </div>
          <button
            type="button"
            onClick={() => setTrustModalOpen(false)}
            className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs text-[var(--muted-foreground)] leading-relaxed">
          <p>
            Trusting <span className="text-[var(--foreground)] font-medium">{folderName}</span>{' '}
            allows Axonweft to run local agent CLIs, hooks, snapshots, and the ConPTY terminal
            inside:
          </p>
          <div className="px-3.5 py-2.5 rounded-xl glass-well font-mono text-[var(--foreground)] break-all">
            {rootPath}
          </div>
          <p>
            If you do not trust the files in this repository, stay in Restricted Mode to safely
            inspect flows, specs, and files without running commands.
          </p>
        </div>

        <div className="px-5 py-3.5 bg-white/[0.02] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setTrustModalOpen(false)}
            className="h-8 px-3.5 rounded-xl glass-pill text-xs text-[var(--foreground)]"
          >
            Stay Restricted
          </button>
          <button
            type="button"
            onClick={() => void trustCurrentFolder()}
            className="h-8 px-4 rounded-xl glass-gem text-xs font-medium flex items-center gap-1.5"
          >
            <ShieldCheck size={14} strokeWidth={1.75} />
            <span>Trust Folder</span>
          </button>
        </div>
      </div>
    </div>
  );
}
