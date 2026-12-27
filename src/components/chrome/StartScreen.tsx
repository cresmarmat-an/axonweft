import { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  FolderOpen,
  Loader2,
  MessageSquarePlus,
  Mic,
  Plus,
  SlidersHorizontal,
  Cpu as SetupIcon,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { tauriApi } from '../../lib/tauriApi';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { WslDistroInfo } from '../../types/domain';
import { ProviderIcon } from '../ui/ProviderIcon';
import { AxonweftLogoMark } from '../ui/StudioArtwork';

function formatParentPath(folderPath: string): string {
  const normalized = folderPath.replace(/[\\/]+$/, '');
  const lastSep = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'));
  if (lastSep <= 0) return '';
  const parent = normalized.slice(0, lastSep);
  return parent.replace(/^[A-Za-z]:\\Users\\[^\\]+/i, '~').replace(/^\/(?:Users|home)\/[^/]+/, '~');
}

export function StartScreen() {
  const globalConfig = useWorkspaceStore((s) => s.globalConfig);
  const providers = useWorkspaceStore((s) => s.providers);
  const appVersion = useWorkspaceStore((s) => s.appVersion);
  const updateState = useWorkspaceStore((s) => s.updateState);
  const generalProjects = useWorkspaceStore((s) => s.generalProjects);
  const createGeneralProject = useWorkspaceStore((s) => s.createGeneralProject);
  const deleteGeneralProject = useWorkspaceStore((s) => s.deleteGeneralProject);
  const openGeneralProject = useWorkspaceStore((s) => s.openGeneralProject);
  const setQuickLauncherOpen = useWorkspaceStore((s) => s.setQuickLauncherOpen);
  const setLiveVoiceOpen = useWorkspaceStore((s) => s.setLiveVoiceOpen);
  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const openWorkspaceFolder = useWorkspaceStore((s) => s.openWorkspaceFolder);
  const removeRecentFolder = useWorkspaceStore((s) => s.removeRecentFolder);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const updateGlobalConfig = useWorkspaceStore((s) => s.updateGlobalConfig);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);
  const downloadAndInstallUpdate = useWorkspaceStore((s) => s.downloadAndInstallUpdate);
  const applyStagedUpdate = useWorkspaceStore((s) => s.applyStagedUpdate);

  const [wslDistros, setWslDistros] = useState<WslDistroInfo[]>([]);
  const [creatingProject, setCreatingProject] = useState(false);
  const [projName, setProjName] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projInst, setProjInst] = useState('');

  const handleQuickChat = async () => {
    const existing = generalProjects.find((p) => p.slug === 'quick-chat');
    if (existing) {
      await openGeneralProject(existing);
      return;
    }
    const created = await createGeneralProject(
      'Quick Chat',
      'Everyday chat, notes, and docs (no Git needed)',
      ''
    );
    if (created) await openGeneralProject(created);
  };

  const handleCreateProject = async () => {
    if (!projName.trim()) return;
    const created = await createGeneralProject(projName.trim(), projDesc.trim(), projInst.trim());
    setProjName('');
    setProjDesc('');
    setProjInst('');
    setCreatingProject(false);
    if (created) await openGeneralProject(created);
  };

  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
    void tauriApi.getWslDistros().then(setWslDistros).catch(() => {});
  }, []);

  const recent = globalConfig?.recentFolders ?? [];
  const enabledProviders = providers.filter((p) => p.enabled);
  const readyCount = enabledProviders.filter(
    (p) => p.installed && p.authenticated && p.models.length > 0
  ).length;

  const isUpdateAvailable = updateState.status === 'available';
  const isUpdateReady = updateState.status === 'ready';
  const isUpdateBusy =
    updateState.status === 'checking' ||
    updateState.status === 'downloading' ||
    updateState.status === 'verifying' ||
    updateState.status === 'installing';

  const handleUpdateClick = () => {
    if (isUpdateBusy) return;
    if (isUpdateReady) {
      void applyStagedUpdate();
    } else if (isUpdateAvailable) {
      void downloadAndInstallUpdate();
    } else {
      void checkForUpdates({ silent: false });
    }
  };

  return (
    <main className="relative flex-1 min-h-0 flex flex-col items-center px-6 sm:px-10 py-6 overflow-y-auto overflow-x-hidden hairline-scroll select-none">
      {/* Velvety studio backdrop veil: calms corner glare and frames the open-air center column */}
      <div
        aria-hidden="true"
        style={{
          background:
            'radial-gradient(ellipse 46% 38% at 46% 36%, rgba(255, 255, 255, 0.045) 0%, transparent 72%), radial-gradient(ellipse 44% 34% at 62% 24%, color-mix(in srgb, var(--ambient-2) 38%, transparent) 0%, transparent 74%), radial-gradient(ellipse 46% 32% at 44% 82%, color-mix(in srgb, var(--ambient-3) 36%, transparent) 0%, transparent 74%), radial-gradient(ellipse 80% 80% at 50% 50%, color-mix(in srgb, var(--surface-well) 68%, transparent) 0%, color-mix(in srgb, var(--surface-well) 92%, transparent) 100%)',
        }}
        className="pointer-events-none fixed inset-0"
      />

      <div className="relative z-10 w-full max-w-[520px] my-auto flex flex-col gap-7">
        {/* Floating emblem in pure open space */}
        <div className="flex flex-col items-center pb-1">
          <div className="relative flex items-center justify-center">
            <span
              aria-hidden="true"
              style={{
                background:
                  'radial-gradient(circle, color-mix(in srgb, var(--accent) 44%, transparent) 0%, color-mix(in srgb, var(--ambient-2) 26%, transparent) 44%, transparent 74%)',
              }}
              className="absolute -inset-10 rounded-full blur-2xl pointer-events-none"
            />
            <AxonweftLogoMark size={58} glow />
          </div>
        </div>

        {/* 30-second first-run onboarding nudge when no provider is ready yet */}
        {readyCount === 0 && globalConfig && !globalConfig.onboardingCompleted && (
          <div className="px-3.5 py-2.5 rounded-xl bg-accent/10 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <SetupIcon size={14} className="text-[var(--accent)] shrink-0" />
              <span className="text-foreground/90 truncate">
                Quick start: connect a local CLI, Ollama/LM Studio, or API key in 30 seconds.
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => openSettings('providers')}
                className="h-6 px-2.5 rounded-lg glass-gem text-[11px] font-medium"
              >
                Setup AI
              </button>
              <button
                type="button"
                title="Dismiss quick start"
                onClick={() => void updateGlobalConfig({ onboardingCompleted: true })}
                className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                <X size={11} />
              </button>
            </div>
          </div>
        )}

        {/* Open-air primary actions */}
        <nav aria-label="Start actions" className="space-y-1">
          <button
            type="button"
            onClick={() => void handleQuickChat()}
            className="group w-full px-3.5 py-2.5 rounded-xl hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.45)] flex items-center justify-between gap-4 transition-all duration-150"
          >
            <span className="flex items-center gap-3 text-[14px] font-medium text-[var(--foreground)]">
              <MessageSquarePlus
                size={15}
                strokeWidth={1.8}
                className="text-[var(--accent)] opacity-90 group-hover:opacity-100 transition-opacity shrink-0"
              />
              <span>Start Chatting</span>
            </span>
            <span className="text-[11px] text-muted-foreground/75">No folder needed</span>
          </button>

          <button
            type="button"
            onClick={() => void openFolderPicker()}
            className="group w-full px-3.5 py-2.5 rounded-xl hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.45)] flex items-center justify-between gap-4 transition-all duration-150"
          >
            <span className="flex items-center gap-3 text-[14px] font-medium text-[var(--foreground)]">
              <FolderOpen
                size={15}
                strokeWidth={1.8}
                className="text-[var(--accent)] opacity-85 group-hover:opacity-100 transition-opacity shrink-0"
              />
              <span>Open Code Folder</span>
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              <kbd className="glass-keycap min-w-[38px] h-[24px] px-2 text-[10.5px]">CTRL</kbd>
              <kbd className="glass-keycap min-w-[24px] h-[24px] px-2 text-[10.5px]">O</kbd>
            </span>
          </button>

          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => setQuickLauncherOpen(true)}
              className="group px-3.5 py-2 rounded-xl hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.45)] flex items-center justify-between gap-2 transition-all duration-150"
            >
              <span className="flex items-center gap-2.5 text-[13px] font-medium text-[var(--foreground)]">
                <SetupIcon size={14} className="text-[var(--accent)] shrink-0" />
                <span>Quick Ask</span>
              </span>
              <span className="font-mono text-[10px] text-muted-foreground/70">Alt+Shift+Space</span>
            </button>

            <button
              type="button"
              onClick={() => setLiveVoiceOpen(true)}
              className="group px-3.5 py-2 rounded-xl hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.45)] flex items-center justify-between gap-2 transition-all duration-150"
            >
              <span className="flex items-center gap-2.5 text-[13px] font-medium text-[var(--foreground)]">
                <Mic size={14} className="text-[var(--accent)] shrink-0" />
                <span>Live Voice</span>
              </span>
              <span className="font-mono text-[10px] text-muted-foreground/70">Hands-free</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => openSettings('appearance')}
            className="group w-full px-3.5 py-2.5 rounded-xl hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.45)] flex items-center justify-between gap-4 transition-all duration-150"
          >
            <span className="flex items-center gap-3 text-[14px] font-medium text-[var(--foreground)]">
              <SlidersHorizontal
                size={15}
                strokeWidth={1.8}
                className="text-[var(--muted-foreground)] group-hover:text-[var(--accent)] transition-colors shrink-0"
              />
              <span>Settings</span>
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              <kbd className="glass-keycap min-w-[38px] h-[24px] px-2 text-[10.5px]">CTRL</kbd>
              <kbd className="glass-keycap min-w-[24px] h-[24px] px-2 text-[10.5px]">,</kbd>
            </span>
          </button>
        </nav>

        {/* Repo-Free Projects (Docs, Notes, Research & Chats) */}
        <section aria-label="Projects" className="space-y-1.5">
          <div className="px-3.5 flex items-center justify-between gap-2 text-[12.5px]">
            <span className="text-muted-foreground/80">Projects (Docs &amp; Chats)</span>
            <button
              type="button"
              onClick={() => setCreatingProject((v) => !v)}
              className="font-mono text-[11.5px] text-muted-foreground/75 hover:text-[var(--accent)] inline-flex items-center gap-1 transition-colors"
            >
              <Plus size={11} />
              <span>New Project</span>
            </button>
          </div>

          {creatingProject && (
            <div className="mx-2 rounded-2xl glass-card p-3 space-y-2 text-xs">
              <input
                value={projName}
                onChange={(ev) => setProjName(ev.target.value)}
                placeholder="Project name (e.g. Study Notes, Business Plan)"
                className="w-full h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
              />
              <input
                value={projDesc}
                onChange={(ev) => setProjDesc(ev.target.value)}
                placeholder="Short description (optional)"
                className="w-full h-8 px-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none"
              />
              <textarea
                rows={2}
                value={projInst}
                onChange={(ev) => setProjInst(ev.target.value)}
                placeholder="Custom AI rules for this project (optional)"
                className="w-full p-2.5 rounded-xl glass-well text-xs text-[var(--foreground)] focus:outline-none resize-none"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setCreatingProject(false)}
                  className="h-7 px-3 rounded-lg glass-pill text-xs text-[var(--muted-foreground)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!projName.trim()}
                  onClick={() => void handleCreateProject()}
                  className="h-7 px-3.5 rounded-lg glass-gem text-xs font-medium disabled:opacity-40"
                >
                  Create &amp; Open
                </button>
              </div>
            </div>
          )}

          {generalProjects.length > 0 && (
            <div className="space-y-0.5">
              {generalProjects.slice(0, 6).map((p) => (
                <div
                  key={p.id}
                  className="group relative flex items-center px-3.5 py-2 rounded-xl hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.42)] transition-all duration-150"
                >
                  <button
                    type="button"
                    onClick={() => void openGeneralProject(p)}
                    className="flex-1 min-w-0 flex items-center justify-between gap-4 text-left group-hover:pr-6"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: p.iconColor || '#4ad8ff' }}
                      />
                      <span className="text-[13.5px] font-medium text-[var(--foreground)] group-hover:text-[var(--accent)] truncate">
                        {p.name}
                      </span>
                    </span>
                    <span className="font-mono text-[11.5px] text-muted-foreground/70 truncate">
                      {p.description || `${p.fileCount} file(s)`}
                    </span>
                  </button>
                  <button
                    type="button"
                    title="Delete project"
                    onClick={() => void deleteGeneralProject(p.id)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 h-5 w-5 rounded-md flex items-center justify-center text-[var(--muted-foreground)] opacity-0 group-hover:opacity-100 hover:text-[var(--error)]"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Open-air Providers list */}
        {enabledProviders.length > 0 && (
          <section aria-label="Providers" className="space-y-1.5">
            <div className="px-3.5 flex items-center justify-between gap-2 text-[12.5px]">
              <span className="text-muted-foreground/80">Providers</span>
              <button
                type="button"
                onClick={() => openSettings('providers')}
                className="font-mono text-[11.5px] text-muted-foreground/75 hover:text-[var(--accent)] transition-colors tabular-nums"
              >
                {readyCount > 0
                  ? `${readyCount}/${enabledProviders.length} ready / Setup`
                  : 'Setup AI Models & Local AI'}
              </button>
            </div>
            <div className="space-y-0.5">
              {enabledProviders.map((p) => {
                const ready = p.installed && p.authenticated && p.models.length > 0;
                const needsSetup = p.installed && !ready;
                const statusLabel = ready
                  ? `${p.models.length} model${p.models.length === 1 ? '' : 's'}`
                  : needsSetup
                    ? 'Sign in'
                    : 'Not connected';
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openSettings('providers')}
                    title={p.statusDetail}
                    className="group w-full flex items-center justify-between gap-4 px-3.5 py-2 rounded-xl hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.42)] transition-all duration-150 text-left"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <span className="shrink-0 flex items-center">
                        <ProviderIcon providerId={p.id} size={14} />
                      </span>
                      <span className="text-[13.5px] font-medium text-[var(--foreground)] group-hover:text-[var(--accent)] transition-colors truncate">
                        {p.shortName}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-2 font-mono text-[12px] shrink-0">
                      <span
                        className={
                          ready
                            ? 'text-muted-foreground/75'
                            : needsSetup
                              ? 'text-[var(--warning)]'
                              : 'text-muted-foreground/55'
                        }
                      >
                        {statusLabel}
                      </span>
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          ready
                            ? 'bg-[var(--success)] shadow-[0_0_8px_var(--success)]'
                            : needsSetup
                              ? 'bg-[var(--warning)] shadow-[0_0_8px_var(--warning)]'
                              : 'bg-muted-foreground/40'
                        }`}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Open-air Recent folders */}
        {recent.length > 0 && (
          <section aria-label="Recent folders" className="space-y-2">
            <div className="px-3.5 text-[12.5px] text-muted-foreground/80">Recent folders</div>
            <div className="space-y-0.5 max-h-[256px] overflow-y-auto hairline-scroll">
              {recent.map((folderPath) => {
                const segments = folderPath.split(/[\\/]/).filter(Boolean);
                const name = segments[segments.length - 1] || folderPath;
                const parentDir = formatParentPath(folderPath);
                return (
                  <div
                    key={folderPath}
                    className="group relative flex items-center px-3.5 py-2 rounded-xl hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.42)] transition-all duration-150"
                  >
                    <button
                      type="button"
                      title={folderPath}
                      onClick={() => void openWorkspaceFolder(folderPath)}
                      className="flex-1 min-w-0 flex items-center justify-between gap-6 text-left group-hover:pr-6 transition-[padding] duration-150"
                    >
                      <span className="text-[13.5px] font-semibold text-[var(--foreground)] group-hover:text-[var(--accent)] transition-colors shrink-0">
                        {name}
                      </span>
                      <span className="font-mono text-[12px] text-muted-foreground/75 truncate">
                        {parentDir || folderPath}
                      </span>
                    </button>
                    <button
                      type="button"
                      title="Remove from recent folders"
                      onClick={() => void removeRecentFolder(folderPath)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 h-5 w-5 rounded-md flex items-center justify-center text-[var(--muted-foreground)] opacity-0 group-hover:opacity-100 hover:text-[var(--error)] hover:bg-white/[0.08] transition-all shrink-0"
                    >
                      <X size={11} strokeWidth={1.85} />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Open-air WSL2 distros quick-open when installed on Windows */}
        {wslDistros.length > 0 && (
          <section aria-label="WSL2 Environments" className="space-y-1.5">
            <div className="px-3.5 text-[12.5px] text-muted-foreground/80">WSL2 Environments</div>
            <div className="space-y-0.5">
              {wslDistros.slice(0, 4).map((d) => (
                <button
                  key={d.name}
                  type="button"
                  onClick={() => void openWorkspaceFolder(d.uncRoot)}
                  className="group w-full flex items-center justify-between gap-4 px-3.5 py-2 rounded-xl hover:bg-white/[0.045] hover:shadow-[0_4px_12px_-4px_rgba(0,1,10,0.42)] transition-all duration-150 text-left"
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Terminal size={13} className="text-[var(--accent)] opacity-80 shrink-0" />
                    <span className="text-[13.5px] font-medium text-[var(--foreground)] group-hover:text-[var(--accent)] truncate">
                      {d.name}
                    </span>
                  </span>
                  <span className="font-mono text-[11.5px] text-muted-foreground/75 truncate">
                    {d.uncRoot}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Quiet floating version / update control */}
        <div className="pt-1 flex justify-center">
          <button
            type="button"
            disabled={isUpdateBusy}
            onClick={handleUpdateClick}
            title={
              isUpdateReady
                ? `Install v${updateState.latestVersion ?? ''} and restart`
                : isUpdateAvailable
                  ? `Download and install v${updateState.latestVersion ?? ''}`
                  : 'Check for updates'
            }
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-[11px] font-mono transition-all disabled:opacity-70 ${
              isUpdateReady
                ? 'glass-pill text-[var(--success)]'
                : isUpdateAvailable
                  ? 'glass-pill text-[var(--accent)]'
                  : 'text-muted-foreground/65 hover:text-[var(--foreground)] hover:bg-white/[0.045]'
            }`}
          >
            {isUpdateBusy ? (
              <Loader2 size={11} strokeWidth={2} className="animate-spin text-[var(--accent)]" />
            ) : isUpdateAvailable || isUpdateReady ? (
              <ArrowDownToLine size={11} strokeWidth={2} />
            ) : null}
            <span>
              {isUpdateReady
                ? `Restart to Install v${updateState.latestVersion}`
                : isUpdateAvailable
                  ? `Download & Install v${updateState.latestVersion}`
                  : updateState.status === 'checking'
                    ? 'Checking updates...'
                    : `v${appVersion}`}
            </span>
          </button>
        </div>
      </div>
    </main>
  );
}
