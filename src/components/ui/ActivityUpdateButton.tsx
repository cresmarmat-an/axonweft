import { ArrowDownToLine, Loader2, RefreshCw } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';

/*
    Smart Activity Bar update button placed directly above Settings:
    - Idle / Up-to-date: Check for Updates icon
    - Checking: spinning refresh indicator
    - Available / Ready: transforms into a highlighted Download & Install icon
    - Downloading / Verifying / Installing: progress spinner
*/
export function ActivityUpdateButton() {
  const updateState = useWorkspaceStore((s) => s.updateState);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);
  const downloadAndInstallUpdate = useWorkspaceStore((s) => s.downloadAndInstallUpdate);
  const applyStagedUpdate = useWorkspaceStore((s) => s.applyStagedUpdate);

  const isAvailable = updateState.status === 'available';
  const isReady = updateState.status === 'ready';
  const isChecking = updateState.status === 'checking';
  const isInstalling =
    updateState.status === 'downloading' ||
    updateState.status === 'verifying' ||
    updateState.status === 'installing';

  const title = isReady
    ? `Install Axonweft v${updateState.latestVersion ?? ''} and restart`
    : updateState.status === 'installing'
      ? `Installing Axonweft v${updateState.latestVersion ?? ''}...`
      : updateState.status === 'verifying'
        ? `Verifying checksum for v${updateState.latestVersion ?? ''}...`
        : updateState.status === 'downloading'
          ? `Downloading v${updateState.latestVersion ?? ''}${
              updateState.percent !== null ? ` (${Math.round(updateState.percent)}%)` : '...'
            }`
          : isAvailable
            ? `Download and install Axonweft v${updateState.latestVersion ?? ''}`
            : isChecking
              ? 'Checking for updates...'
              : 'Check for Updates';

  const handleClick = () => {
    if (isChecking || isInstalling) return;
    if (isReady) {
      void applyStagedUpdate();
    } else if (isAvailable) {
      void downloadAndInstallUpdate();
    } else {
      void checkForUpdates({ silent: false });
    }
  };

  return (
    <button
      type="button"
      title={title}
      disabled={isChecking || isInstalling}
      onClick={handleClick}
      className={`relative h-7 w-7 rounded-lg flex items-center justify-center transition-all disabled:opacity-75 shrink-0 ${
        isReady
          ? 'glass-neu-tile-active text-[var(--success)] shadow-[0_0_10px_-3px_var(--success)]'
          : isAvailable
            ? 'glass-neu-tile-active text-[var(--accent)]'
            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08]'
      }`}
    >
      {isInstalling ? (
        <Loader2 size={13} strokeWidth={1.9} className="animate-spin text-[var(--accent)]" />
      ) : isAvailable || isReady ? (
        <ArrowDownToLine size={13} strokeWidth={2} />
      ) : (
        <RefreshCw
          size={13}
          strokeWidth={1.75}
          className={isChecking ? 'animate-spin text-[var(--accent)]' : ''}
        />
      )}

      {(isAvailable || isReady) && (
        <span
          className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${
            isReady ? 'bg-[var(--success)]' : 'bg-[var(--accent)]'
          }`}
        />
      )}
    </button>
  );
}
