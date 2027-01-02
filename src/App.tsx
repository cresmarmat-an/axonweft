import { useCallback, useEffect } from 'react';
import { StartScreen } from './components/chrome/StartScreen';
import { StatusBar } from './components/chrome/StatusBar';
import { TitleBar } from './components/chrome/TitleBar';
import { TrustBanner, TrustModal } from './components/chrome/TrustModal';
import { UpdateBanner } from './components/chrome/UpdateBanner';
import { DockWorkspace } from './components/dock/DockWorkspace';
import { CommandPaletteModal } from './components/modals/CommandPaletteModal';
import { FullDiffModal } from './components/modals/FullDiffModal';
import { QuotaLimitModal } from './components/modals/QuotaLimitModal';
import { SettingsModal } from './components/modals/SettingsModal';
import { ShortcutsModal } from './components/modals/ShortcutsModal';
import { BrowserPanel } from './components/panels/BrowserPanel';
import { CanvasPanel } from './components/panels/CanvasPanel';
import { ChatPanel } from './components/panels/ChatPanel';
import { EditorPanel } from './components/panels/EditorPanel';
import { FilesPanel } from './components/panels/FilesPanel';
import { InspectorPanel } from './components/panels/InspectorPanel';
import { MemoryPanel } from './components/panels/MemoryPanel';
import { SpecPanel } from './components/panels/SpecPanel';
import { SwarmPanel } from './components/panels/SwarmPanel';
import { TerminalPanel } from './components/panels/TerminalPanel';
import { ToastViewport } from './components/ui/ToastViewport';
import { StartScreenSkeleton, WorkspaceSkeleton } from './components/ui/WorkspaceSkeleton';
import {
  flushPendingWorkspaceActivity,
  saveWorkspaceActivity,
  setCachedLayoutSnapshot,
} from './lib/sessionPersistence';
import { tauriApi } from './lib/tauriApi';
import { SIDEBAR_PANEL_ORDER, useLayoutStore } from './store/layoutStore';
import { useWorkspaceStore } from './store/workspaceStore';
import type { PanelId } from './types/domain';

export function App() {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const initialized = useWorkspaceStore((s) => s.initialized);
  const loadingWorkspace = useWorkspaceStore((s) => s.loadingWorkspace);
  const updateState = useWorkspaceStore((s) => s.updateState);
  const settingsOpen = useWorkspaceStore((s) => s.settingsOpen);
  const trustModalOpen = useWorkspaceStore((s) => s.trustModalOpen);
  const quotaLimitPrompt = useWorkspaceStore((s) => s.quotaLimitPrompt);
  const shortcutsOpen = useWorkspaceStore((s) => s.shortcutsOpen);
  const fullDiffPayload = useWorkspaceStore((s) => s.fullDiffPayload);
  const initializeApp = useWorkspaceStore((s) => s.initializeApp);
  const checkForUpdates = useWorkspaceStore((s) => s.checkForUpdates);
  const tickAutoUpdateCountdown = useWorkspaceStore((s) => s.tickAutoUpdateCountdown);
  const handleUpdateProgress = useWorkspaceStore((s) => s.handleUpdateProgress);
  const handleAgentEvent = useWorkspaceStore((s) => s.handleAgentEvent);
  const handleNodeStateEvent = useWorkspaceStore((s) => s.handleNodeStateEvent);
  const handleRunComplete = useWorkspaceStore((s) => s.handleRunComplete);
  const handleChatMessage = useWorkspaceStore((s) => s.handleChatMessage);
  const handleTaskOutput = useWorkspaceStore((s) => s.handleTaskOutput);
  const handleTaskStatus = useWorkspaceStore((s) => s.handleTaskStatus);
  const navigateBrowser = useWorkspaceStore((s) => s.navigateBrowser);
  const createBrowserTab = useWorkspaceStore((s) => s.createBrowserTab);
  const handleBrowserTabUpdate = useWorkspaceStore((s) => s.handleBrowserTabUpdate);
  const queueTerminalCommand = useWorkspaceStore((s) => s.queueTerminalCommand);
  const refreshFiles = useWorkspaceStore((s) => s.refreshFiles);
  const refreshGitStatus = useWorkspaceStore((s) => s.refreshGitStatus);
  const refreshProjectMemory = useWorkspaceStore((s) => s.refreshProjectMemory);
  const refreshRunManifests = useWorkspaceStore((s) => s.refreshRunManifests);
  const refreshPinnedFacts = useWorkspaceStore((s) => s.refreshPinnedFacts);
  const refreshPinnedDocs = useWorkspaceStore((s) => s.refreshPinnedDocs);
  const refreshAgentPersonas = useWorkspaceStore((s) => s.refreshAgentPersonas);
  const refreshCustomTeams = useWorkspaceStore((s) => s.refreshCustomTeams);
  const refreshSkills = useWorkspaceStore((s) => s.refreshSkills);
  const refreshProviders = useWorkspaceStore((s) => s.refreshProviders);
  const refreshCodeIndex = useWorkspaceStore((s) => s.refreshCodeIndex);
  const setProjectMemory = useWorkspaceStore((s) => s.setProjectMemory);
  const setFlowContinuation = useWorkspaceStore((s) => s.setFlowContinuation);
  const addRunManifest = useWorkspaceStore((s) => s.addRunManifest);
  const upsertMissionState = useWorkspaceStore((s) => s.upsertMissionState);
  const handleSwarmUpdated = useWorkspaceStore((s) => s.handleSwarmUpdated);
  const handleWirePacketEvent = useWorkspaceStore((s) => s.handleWirePacketEvent);
  const handleFlowDebugStateEvent = useWorkspaceStore((s) => s.handleFlowDebugStateEvent);
  const setQuotaLimitPrompt = useWorkspaceStore((s) => s.setQuotaLimitPrompt);
  const pushInboxAlert = useWorkspaceStore((s) => s.pushInboxAlert);
  const openFolderPicker = useWorkspaceStore((s) => s.openFolderPicker);
  const openSettings = useWorkspaceStore((s) => s.openSettings);
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen);
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen);
  const zoomInApp = useWorkspaceStore((s) => s.zoomInApp);
  const zoomOutApp = useWorkspaceStore((s) => s.zoomOutApp);
  const resetAppZoom = useWorkspaceStore((s) => s.resetAppZoom);
  const undo = useWorkspaceStore((s) => s.undo);
  const redo = useWorkspaceStore((s) => s.redo);
  const refreshAllProviderQuotas = useWorkspaceStore((s) => s.refreshAllProviderQuotas);

  const togglePanel = useLayoutStore((s) => s.togglePanel);
  const openPanel = useLayoutStore((s) => s.openPanel);

  useEffect(() => {
    void initializeApp();
  }, [initializeApp]);

  useEffect(() => {
    let active = true;
    const unlisteners: (() => void)[] = [];

    const bind = (promise: Promise<() => void>) => {
      void promise.then((fn) => {
        if (active) {
          unlisteners.push(fn);
        } else {
          fn();
        }
      });
    };

    bind(tauriApi.onAgentEvent(handleAgentEvent));
    bind(
      tauriApi.onNodeState((ev) => handleNodeStateEvent(ev.nodeId, ev.state, ev.progressLabel))
    );
    bind(tauriApi.onRunComplete(handleRunComplete));
    bind(tauriApi.onChatMessage(handleChatMessage));
    bind(tauriApi.onTaskOutput((p) => handleTaskOutput(p.id, p.line)));
    bind(tauriApi.onTaskStatus((p) => handleTaskStatus(p.task)));
    bind(
      tauriApi.onBrowserNavigate((p) => {
        void navigateBrowser(p.url, p.openPanel !== false);
      })
    );
    bind(
      tauriApi.onBrowserTabUpdate((p) => {
        handleBrowserTabUpdate(p);
      })
    );
    bind(
      tauriApi.onBrowserNewTab((p) => {
        createBrowserTab(p.url, true);
      })
    );
    bind(
      tauriApi.onTerminalAgentCommand((p) => {
        openPanel('terminal');
        queueTerminalCommand(p.command);
      })
    );
    let codeIndexTimer: number | null = null;
    bind(
      tauriApi.onFilesChanged(() => {
        void refreshFiles();
        void refreshGitStatus();
        void refreshPinnedFacts();
        if (codeIndexTimer !== null) window.clearTimeout(codeIndexTimer);
        codeIndexTimer = window.setTimeout(() => {
          codeIndexTimer = null;
          void refreshCodeIndex();
        }, 1200);
      })
    );
    bind(
      tauriApi.onWorkspaceStateChanged(() => {
        void refreshProjectMemory();
        void refreshRunManifests();
        void refreshPinnedFacts();
        void refreshPinnedDocs();
        void refreshAgentPersonas();
        void refreshCustomTeams();
        void refreshSkills();
        window.dispatchEvent(new CustomEvent('axonweft-memory-layout-changed'));
      })
    );
    bind(
      tauriApi.onMemoryUpdated((mem) => {
        setProjectMemory(mem);
      })
    );
    bind(
      tauriApi.onFlowContinuation((cont) => {
        setFlowContinuation(cont);
      })
    );
    bind(tauriApi.onRunManifest(addRunManifest));
    bind(tauriApi.onMissionUpdated(upsertMissionState));
    bind(tauriApi.onSwarmUpdated(handleSwarmUpdated));
    bind(tauriApi.onQuotaLimitPrompt(setQuotaLimitPrompt));
    bind(tauriApi.onWirePacket(handleWirePacketEvent));
    bind(tauriApi.onFlowDebugState(handleFlowDebugStateEvent));
    bind(
      tauriApi.onInboxAlert((ev) => {
        pushInboxAlert({
          kind:
            ev.kind === 'swarm' || ev.kind === 'automation' || ev.kind === 'approval'
              ? ev.kind
              : 'info',
          title: ev.title,
          swarmId: ev.swarmId,
          missionId: ev.missionId,
        });
      })
    );
    bind(tauriApi.onUpdateProgress(handleUpdateProgress));

    return () => {
      active = false;
      if (codeIndexTimer !== null) window.clearTimeout(codeIndexTimer);
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, [
    handleAgentEvent,
    handleNodeStateEvent,
    handleRunComplete,
    handleChatMessage,
    handleTaskOutput,
    handleTaskStatus,
    navigateBrowser,
    createBrowserTab,
    handleBrowserTabUpdate,
    queueTerminalCommand,
    openPanel,
    refreshFiles,
    refreshGitStatus,
    refreshProjectMemory,
    refreshRunManifests,
    refreshPinnedFacts,
    refreshPinnedDocs,
    refreshAgentPersonas,
    refreshCustomTeams,
    refreshSkills,
    refreshCodeIndex,
    setProjectMemory,
    setFlowContinuation,
    addRunManifest,
    upsertMissionState,
    handleSwarmUpdated,
    setQuotaLimitPrompt,
    handleWirePacketEvent,
    handleFlowDebugStateEvent,
    pushInboxAlert,
    handleUpdateProgress,
  ]);

  useEffect(() => {
    if (updateState.autoRestartCountdownSec === null) return;
    const timer = window.setInterval(() => {
      tickAutoUpdateCountdown();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [updateState.autoRestartCountdownSec !== null, tickAutoUpdateCountdown]);

  useEffect(() => {
    if (!initialized) return;
    const timer = window.setInterval(() => {
      const cur = useWorkspaceStore.getState().updateState.status;
      if (cur === 'idle' || cur === 'up-to-date' || cur === 'error') {
        void checkForUpdates({ silent: true });
      }
    }, 30 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [initialized, checkForUpdates]);

  /* Automatically sync quotas, files, git, providers, and skills on focus and interval. */
  useEffect(() => {
    if (!rootPath) return;
    let lastFocusSyncAt = 0;
    const syncLiveWorkspace = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastFocusSyncAt < 15_000) return;
      lastFocusSyncAt = now;
      void refreshFiles();
      void refreshGitStatus();
      void refreshAllProviderQuotas();
      void refreshSkills();
      void refreshProviders();
    };
    const poll = () => {
      if (document.visibilityState === 'visible') {
        void refreshAllProviderQuotas();
      }
    };
    const timer = window.setInterval(poll, 60 * 1000);
    window.addEventListener('focus', syncLiveWorkspace);
    document.addEventListener('visibilitychange', syncLiveWorkspace);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', syncLiveWorkspace);
      document.removeEventListener('visibilitychange', syncLiveWorkspace);
    };
  }, [
    rootPath,
    refreshFiles,
    refreshGitStatus,
    refreshAllProviderQuotas,
    refreshSkills,
    refreshProviders,
  ]);

  useEffect(() => {
    let timer: number | null = null;
    let lastPersistedJson = JSON.stringify(useLayoutStore.getState().exportSnapshot());

    const flushLayoutNow = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      const latest = useWorkspaceStore.getState();
      if (!latest.globalConfig) return;
      const freshSnap = useLayoutStore.getState().exportSnapshot();
      const freshJson = JSON.stringify(freshSnap);
      setCachedLayoutSnapshot(freshSnap);
      if (freshJson === lastPersistedJson) return;
      lastPersistedJson = freshJson;
      void latest.updateGlobalConfig({ layoutJson: freshSnap });
    };

    const unsub = useLayoutStore.subscribe((state) => {
      if (state.resizingSash || state.draggingPanel !== null) return;
      const snapshot = state.exportSnapshot();
      setCachedLayoutSnapshot(snapshot);
      const store = useWorkspaceStore.getState();
      if (!store.globalConfig) return;
      const serialized = JSON.stringify(snapshot);
      if (serialized === lastPersistedJson) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        flushLayoutNow();
      }, 280);
    });

    const onUnload = () => {
      flushLayoutNow();
      flushPendingWorkspaceActivity();
    };
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
      unsub();
    };
  }, []);

  // Persist last workspace activity (tabs, active file, unsaved drafts, chat session, canvas selection)
  useEffect(() => {
    let lastSignature = '';
    const unsub = useWorkspaceStore.subscribe((state) => {
      if (!state.rootPath || state.loadingWorkspace) return;
      const dirtyDrafts: Record<string, string> = {};
      for (const fp of state.openFilePaths) {
        const draft = state.editorDrafts[fp];
        if (draft === undefined) continue;
        if (state.filePreview?.path === fp && draft === state.filePreview.content) continue;
        dirtyDrafts[fp] = draft;
      }
      const payload = {
        activeWorkflowId: state.activeWorkflowId,
        selectedNodeId: state.selectedNodeId,
        selectedNodeIds: state.selectedNodeIds,
        scopedNodeId: state.scopedNodeId,
        showMinimap: state.showMinimap,
        canvasSubView: state.canvasSubView,
        activeChatSessionId: state.activeChatSessionId,
        openFilePaths: state.openFilePaths,
        selectedFilePath: state.selectedFilePath,
        unsavedEditorDrafts: dirtyDrafts,
        fileFilter: state.fileFilter,
        browserTabs: state.browserTabs,
        activeBrowserTabId: state.activeBrowserTabId,
      };
      const sig = `${state.rootPath}|${JSON.stringify(payload)}`;
      if (sig === lastSignature) return;
      lastSignature = sig;
      saveWorkspaceActivity(state.rootPath, payload);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const mod = ev.ctrlKey || ev.metaKey;
      const tag = (document.activeElement?.tagName ?? '').toUpperCase();
      const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (
        mod &&
        (ev.key === '=' || ev.key === '+' || ev.code === 'Equal' || ev.code === 'NumpadAdd')
      ) {
        ev.preventDefault();
        void zoomInApp();
      } else if (
        mod &&
        (ev.key === '-' || ev.key === '_' || ev.code === 'Minus' || ev.code === 'NumpadSubtract')
      ) {
        ev.preventDefault();
        void zoomOutApp();
      } else if (
        mod &&
        !ev.shiftKey &&
        !ev.altKey &&
        (ev.key === '0' || ev.code === 'Digit0' || ev.code === 'Numpad0')
      ) {
        ev.preventDefault();
        void resetAppZoom();
      } else if (mod && ev.shiftKey && ev.key.toLowerCase() === 'o' && rootPath) {
        ev.preventDefault();
        setPaletteOpen(true, 'symbols');
      } else if (mod && !ev.shiftKey && ev.key.toLowerCase() === 'p' && rootPath) {
        ev.preventDefault();
        setPaletteOpen(true, 'files');
      } else if (
        mod &&
        (ev.key.toLowerCase() === 'k' || (ev.shiftKey && ev.key.toLowerCase() === 'p'))
      ) {
        ev.preventDefault();
        setPaletteOpen(true, 'commands');
      } else if (mod && (ev.key === '`' || ev.code === 'Backquote') && rootPath) {
        ev.preventDefault();
        togglePanel('terminal');
      } else if (mod && ev.key === '/') {
        ev.preventDefault();
        setShortcutsOpen(!useWorkspaceStore.getState().shortcutsOpen);
      } else if (mod && ev.shiftKey && ev.key.toLowerCase() === 'f' && rootPath) {
        ev.preventDefault();
        openPanel('files');
        window.setTimeout(() => {
          window.dispatchEvent(new CustomEvent('axonweft-focus-file-search'));
        }, 40);
      } else if (mod && ev.shiftKey && ev.key.toLowerCase() === 'b' && rootPath) {
        ev.preventDefault();
        togglePanel('browser');
      } else if (mod && ev.key === ',') {
        ev.preventDefault();
        openSettings('providers');
      } else if (mod && ev.key.toLowerCase() === 'o') {
        ev.preventDefault();
        void openFolderPicker();
      } else if (
        mod &&
        rootPath &&
        ['1', '2', '3', '4', '5', '6', '7'].includes(ev.key)
      ) {
        ev.preventDefault();
        const targetPanel = SIDEBAR_PANEL_ORDER[Number(ev.key) - 1];
        if (targetPanel) togglePanel(targetPanel);
      } else if (mod && !inField && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        undo();
      } else if (mod && !inField && ev.key.toLowerCase() === 'y') {
        ev.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    rootPath,
    zoomInApp,
    zoomOutApp,
    resetAppZoom,
    setPaletteOpen,
    setShortcutsOpen,
    openFolderPicker,
    openSettings,
    togglePanel,
    openPanel,
    undo,
    redo,
  ]);

  const renderPanel = useCallback((id: PanelId) => {
    switch (id) {
      case 'canvas':
        return <CanvasPanel />;
      case 'chat':
        return <ChatPanel />;
      case 'swarm':
        return <SwarmPanel />;
      case 'files':
        return <FilesPanel />;
      case 'editor':
        return <EditorPanel />;
      case 'memory':
        return <MemoryPanel />;
      case 'inspector':
        return <InspectorPanel />;
      case 'spec':
        return <SpecPanel />;
      case 'terminal':
        return <TerminalPanel />;
      case 'browser':
        return <BrowserPanel />;
    }
  }, []);

  const hasFullScreenModal =
    !loadingWorkspace &&
    Boolean(
      settingsOpen ||
        (trustModalOpen && rootPath) ||
        quotaLimitPrompt !== null ||
        shortcutsOpen ||
        fullDiffPayload !== null
    );

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden glass-stage text-[var(--foreground)]">
      <div
        data-axonweft-shell="true"
        data-modal-blurred={hasFullScreenModal ? 'true' : 'false'}
        className={`w-full max-w-full min-w-0 flex-1 min-h-0 flex flex-col overflow-hidden transition-[filter] duration-300 ease-out ${
          hasFullScreenModal
            ? 'blur-[16px] brightness-[0.68] saturate-[1.12] pointer-events-none select-none'
            : ''
        }`}
      >
        <TitleBar />
        {!loadingWorkspace && <UpdateBanner />}
        {!loadingWorkspace && <TrustBanner />}
        {loadingWorkspace ? (
          <WorkspaceSkeleton />
        ) : !initialized ? (
          <StartScreenSkeleton />
        ) : rootPath ? (
          <DockWorkspace
            renderPanel={renderPanel}
            onOpenSettings={() => openSettings('providers')}
          />
        ) : (
          <StartScreen />
        )}
        {rootPath && !loadingWorkspace && <StatusBar />}
      </div>

      <TrustModal />
      <SettingsModal />
      <QuotaLimitModal />
      <CommandPaletteModal />
      <ShortcutsModal />
      <FullDiffModal />
      <ToastViewport />
    </div>
  );
}
