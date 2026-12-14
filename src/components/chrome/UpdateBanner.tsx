import { Download, ExternalLink, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';
import { useLayoutStore } from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

export function UpdateBanner() {
  const updateState = useWorkspaceStore((s) => s.updateState);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const downloadAndStageUpdate = useWorkspaceStore((s) => s.downloadAndStageUpdate);
  const applyStagedUpdate = useWorkspaceStore((s) => s.applyStagedUpdate);
  const deferAutoUpdate = useWorkspaceStore((s) => s.deferAutoUpdate);
  const navigateBrowser = useWorkspaceStore((s) => s.navigateBrowser);
  const openPanel = useLayoutStore((s) => s.openPanel);

  const { status, latestVersion, percent, autoRestartCountdownSec, releaseUrl, dismissedVersion } =
    updateState;

  if (
    status === 'idle' ||
    status === 'checking' ||
    status === 'up-to-date' ||
    status === 'error'
  ) {
    return null;
  }

  if (latestVersion && dismissedVersion === latestVersion && status !== 'installing') {
    return null;
  }

  const versionLabel = latestVersion ? `v${latestVersion}` : 'new version';
  const pct = percent !== null ? Math.min(100, Math.max(0, Math.round(percent))) : null;

  const openReleaseNotes = () => {
    if (!releaseUrl) return;
    if (rootPath) {
      openPanel('browser');
      void navigateBrowser(releaseUrl, true);
    } else {
      window.open(releaseUrl, '_blank', 'noopener,noreferrer');
    }
  };

  if (status === 'downloading' || status === 'verifying') {
    return (
      <div className="h-8 shrink-0 px-3 bg-[var(--card)] border-b border-[var(--border)] flex items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 min-w-0 text-[var(--foreground)]">
          <Loader2 size={12} strokeWidth={2} className="animate-spin text-[var(--accent)] shrink-0" />
          <span className="truncate">
            {status === 'verifying'
              ? `Verifying SHA-256 checksum for Axonweft ${versionLabel}...`
              : `Downloading Axonweft ${versionLabel}${pct !== null ? ` (${pct}%)` : '...'} `}
          </span>
          {pct !== null && (
            <span className="hidden sm:inline-block w-24 h-1.5 rounded-full bg-[var(--background)] border border-[var(--card-border)] overflow-hidden shrink-0">
              <span
                style={{ width: `${pct}%` }}
                className="block h-full bg-[var(--accent)] transition-all"
              />
            </span>
          )}
        </div>
        <button
          type="button"
          title="Hide update progress bar (continues in background)"
          onClick={deferAutoUpdate}
          className="h-5 w-5 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar)] shrink-0"
        >
          <X size={12} strokeWidth={1.75} />
        </button>
      </div>
    );
  }

  if (status === 'installing') {
    return (
      <div className="h-8 shrink-0 px-3 bg-[var(--success)]/12 border-b border-[var(--success)]/30 flex items-center gap-2 text-xs text-[var(--success)]">
        <Loader2 size={12} strokeWidth={2} className="animate-spin shrink-0" />
        <span className="truncate">
          Installing Axonweft {versionLabel} and restarting automatically...
        </span>
      </div>
    );
  }

  if (status === 'ready') {
    return (
      <div className="h-8 shrink-0 px-3 bg-[var(--success)]/12 border-b border-[var(--success)]/30 flex items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 min-w-0 text-[var(--foreground)]">
          <Sparkles size={13} strokeWidth={1.75} className="text-[var(--success)] shrink-0" />
          <span className="truncate">
            Axonweft <span className="font-mono font-medium">{versionLabel}</span> verified and ready.
            {autoRestartCountdownSec !== null
              ? ` Auto-updating and restarting in ${autoRestartCountdownSec}s...`
              : ' Ready to install when you finish your current work.'}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {releaseUrl && (
            <button
              type="button"
              onClick={openReleaseNotes}
              className="h-6 px-2 rounded-md border border-[var(--card-border)] bg-[var(--background)]/70 hover:border-[var(--muted-foreground)] text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1 transition-colors"
            >
              <span>Notes</span>
              <ExternalLink size={10} strokeWidth={1.75} />
            </button>
          )}
          <button
            type="button"
            onClick={() => void applyStagedUpdate()}
            className="h-6 px-2.5 rounded-md bg-[var(--success)] text-[var(--background)] font-medium text-[11px] inline-flex items-center gap-1 hover:opacity-90 transition-opacity"
          >
            <RefreshCw size={10} strokeWidth={2} />
            <span>Update &amp; Restart</span>
          </button>
          <button
            type="button"
            onClick={deferAutoUpdate}
            className="h-6 px-2 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]/70 transition-colors"
          >
            Later
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-8 shrink-0 px-3 bg-[var(--card)] border-b border-[var(--border)] flex items-center justify-between gap-3 text-xs">
      <div className="flex items-center gap-2 min-w-0 text-[var(--foreground)]">
        <Download size={12} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
        <span className="truncate">
          Axonweft <span className="font-mono font-medium">{versionLabel}</span> is available on
          GitHub Releases.
        </span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {releaseUrl && (
          <button
            type="button"
            onClick={openReleaseNotes}
            className="h-6 px-2 rounded-md border border-[var(--card-border)] bg-[var(--background)]/70 hover:border-[var(--muted-foreground)] text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] inline-flex items-center gap-1 transition-colors"
          >
            <span>Notes</span>
            <ExternalLink size={10} strokeWidth={1.75} />
          </button>
        )}
        <button
          type="button"
          onClick={() => void downloadAndStageUpdate()}
          className="h-6 px-2.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-medium text-[11px] inline-flex items-center gap-1 hover:opacity-90 transition-opacity"
        >
          <Download size={10} strokeWidth={2} />
          <span>Download &amp; Update</span>
        </button>
        <button
          type="button"
          onClick={deferAutoUpdate}
          className="h-6 px-2 rounded-md text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar)] transition-colors"
        >
          Later
        </button>
      </div>
    </div>
  );
}
