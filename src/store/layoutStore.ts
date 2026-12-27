import { create } from 'zustand';
import type { PanelId, WorkspaceMode, ZoneId, ZoneMode } from '../types/domain';

export const CORE_PANEL_ORDER: PanelId[] = [
  'chat',
  'files',
  'editor',
  'swarm',
  'review',
  'terminal',
  'browser',
  'canvas',
  'memory',
  'runs',
];

export const PANEL_ORDER: PanelId[] = [
  'chat',
  'files',
  'editor',
  'swarm',
  'review',
  'terminal',
  'browser',
  'canvas',
  'memory',
  'runs',
  'inspector',
  'spec',
];

export const PANEL_LABELS: Record<PanelId, string> = {
  chat: 'Chat',
  files: 'Files',
  editor: 'Code',
  swarm: 'Team',
  review: 'Review',
  terminal: 'Terminal',
  browser: 'Browser',
  canvas: 'Canvas',
  memory: 'Memory',
  runs: 'Runs',
  inspector: 'Inspector',
  spec: 'Spec',
};

export interface PanelPlacement {
  open: boolean;
  zone: ZoneId;
}

export const CURRENT_LAYOUT_VERSION = 7;

export interface DockLayoutSnapshot {
  layoutVersion?: number;
  panels: Record<PanelId, PanelPlacement>;
  activeTab: Record<ZoneId, PanelId | null>;
  zoneMode: Record<ZoneId, ZoneMode>;
  leftWidth: number;
  rightWidth: number;
  bottomHeight: number;
}

export type PresetKey =
  | 'default'
  | 'build'
  | 'swarm'
  | 'canvas'
  | 'review'
  | 'architect'
  | 'splitStudio'
  | 'prReview'
  | 'focus'
  | 'custom';

export interface NamedLayoutProfile {
  id: string;
  name: string;
  snapshot: DockLayoutSnapshot;
}

export type CanvasDrawerTab = 'inspector' | 'spec' | null;

function buildPreset(key: Exclude<PresetKey, 'custom'>): DockLayoutSnapshot {
  if (key === 'build') {
    return {
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: {
        chat: { open: true, zone: 'right' },
        files: { open: true, zone: 'left' },
        editor: { open: true, zone: 'center' },
        swarm: { open: false, zone: 'center' },
        review: { open: false, zone: 'center' },
        terminal: { open: true, zone: 'bottom' },
        runs: { open: false, zone: 'bottom' },
        browser: { open: false, zone: 'center' },
        canvas: { open: false, zone: 'center' },
        memory: { open: false, zone: 'right' },
        inspector: { open: false, zone: 'right' },
        spec: { open: false, zone: 'right' },
      },
      activeTab: { left: 'files', center: 'editor', right: 'chat', bottom: 'terminal' },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
      leftWidth: 256,
      rightWidth: 440,
      bottomHeight: 220,
    };
  }
  if (key === 'swarm') {
    return {
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: {
        chat: { open: false, zone: 'left' },
        files: { open: false, zone: 'left' },
        editor: { open: false, zone: 'right' },
        swarm: { open: true, zone: 'center' },
        review: { open: false, zone: 'right' },
        terminal: { open: false, zone: 'bottom' },
        runs: { open: false, zone: 'bottom' },
        browser: { open: false, zone: 'right' },
        canvas: { open: false, zone: 'center' },
        memory: { open: false, zone: 'right' },
        inspector: { open: false, zone: 'right' },
        spec: { open: false, zone: 'right' },
      },
      activeTab: { left: null, center: 'swarm', right: null, bottom: null },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
      leftWidth: 268,
      rightWidth: 460,
      bottomHeight: 220,
    };
  }
  if (key === 'canvas') {
    return {
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: {
        chat: { open: false, zone: 'left' },
        files: { open: false, zone: 'left' },
        editor: { open: false, zone: 'right' },
        swarm: { open: false, zone: 'center' },
        review: { open: false, zone: 'right' },
        terminal: { open: false, zone: 'bottom' },
        runs: { open: false, zone: 'bottom' },
        browser: { open: false, zone: 'right' },
        canvas: { open: true, zone: 'center' },
        memory: { open: false, zone: 'right' },
        inspector: { open: false, zone: 'right' },
        spec: { open: false, zone: 'right' },
      },
      activeTab: { left: null, center: 'canvas', right: null, bottom: null },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
      leftWidth: 380,
      rightWidth: 360,
      bottomHeight: 220,
    };
  }
  if (key === 'review') {
    return {
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: {
        chat: { open: false, zone: 'right' },
        files: { open: false, zone: 'left' },
        editor: { open: false, zone: 'right' },
        swarm: { open: false, zone: 'center' },
        review: { open: true, zone: 'center' },
        terminal: { open: false, zone: 'bottom' },
        runs: { open: false, zone: 'bottom' },
        browser: { open: false, zone: 'right' },
        canvas: { open: false, zone: 'center' },
        memory: { open: false, zone: 'right' },
        inspector: { open: false, zone: 'right' },
        spec: { open: false, zone: 'right' },
      },
      activeTab: { left: null, center: 'review', right: null, bottom: null },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
      leftWidth: 268,
      rightWidth: 460,
      bottomHeight: 220,
    };
  }
  if (key === 'architect') {
    return {
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: {
        chat: { open: true, zone: 'left' },
        files: { open: false, zone: 'left' },
        editor: { open: false, zone: 'center' },
        swarm: { open: false, zone: 'center' },
        review: { open: false, zone: 'right' },
        terminal: { open: false, zone: 'bottom' },
        runs: { open: false, zone: 'bottom' },
        browser: { open: false, zone: 'center' },
        canvas: { open: true, zone: 'center' },
        memory: { open: true, zone: 'right' },
        inspector: { open: false, zone: 'right' },
        spec: { open: false, zone: 'right' },
      },
      activeTab: { left: 'chat', center: 'canvas', right: 'memory', bottom: null },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
      leftWidth: 430,
      rightWidth: 340,
      bottomHeight: 220,
    };
  }
  if (key === 'splitStudio') {
    return {
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: {
        chat: { open: true, zone: 'left' },
        files: { open: false, zone: 'left' },
        editor: { open: true, zone: 'center' },
        swarm: { open: false, zone: 'center' },
        review: { open: false, zone: 'right' },
        terminal: { open: false, zone: 'bottom' },
        runs: { open: false, zone: 'bottom' },
        browser: { open: true, zone: 'right' },
        canvas: { open: false, zone: 'center' },
        memory: { open: false, zone: 'right' },
        inspector: { open: false, zone: 'right' },
        spec: { open: false, zone: 'right' },
      },
      activeTab: { left: 'chat', center: 'editor', right: 'browser', bottom: null },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
      leftWidth: 420,
      rightWidth: 520,
      bottomHeight: 220,
    };
  }
  if (key === 'prReview') {
    return {
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: {
        chat: { open: true, zone: 'right' },
        files: { open: true, zone: 'left' },
        editor: { open: true, zone: 'center' },
        swarm: { open: false, zone: 'center' },
        review: { open: false, zone: 'center' },
        terminal: { open: false, zone: 'bottom' },
        runs: { open: false, zone: 'bottom' },
        browser: { open: false, zone: 'right' },
        canvas: { open: false, zone: 'center' },
        memory: { open: false, zone: 'right' },
        inspector: { open: false, zone: 'right' },
        spec: { open: false, zone: 'right' },
      },
      activeTab: { left: 'files', center: 'editor', right: 'chat', bottom: null },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
      leftWidth: 280,
      rightWidth: 460,
      bottomHeight: 220,
    };
  }
  if (key === 'focus') {
    return {
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: {
        chat: { open: true, zone: 'center' },
        files: { open: false, zone: 'left' },
        editor: { open: false, zone: 'center' },
        swarm: { open: false, zone: 'center' },
        review: { open: false, zone: 'center' },
        terminal: { open: false, zone: 'bottom' },
        runs: { open: false, zone: 'bottom' },
        browser: { open: false, zone: 'right' },
        canvas: { open: false, zone: 'center' },
        memory: { open: false, zone: 'right' },
        inspector: { open: false, zone: 'right' },
        spec: { open: false, zone: 'right' },
      },
      activeTab: { left: null, center: 'chat', right: null, bottom: null },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
      leftWidth: 268,
      rightWidth: 460,
      bottomHeight: 220,
    };
  }
  /*
      Default calm Chat workspace: clean centered AI Chat with Work Inbox and
      optional side-by-side Live Preview. Switch to Code, Team, Flows, or Review
      in one click from the top mode switcher.
  */
  return {
    layoutVersion: CURRENT_LAYOUT_VERSION,
    panels: {
      chat: { open: true, zone: 'center' },
      files: { open: false, zone: 'left' },
      editor: { open: false, zone: 'right' },
      swarm: { open: false, zone: 'center' },
      review: { open: false, zone: 'center' },
      terminal: { open: false, zone: 'bottom' },
      runs: { open: false, zone: 'bottom' },
      browser: { open: false, zone: 'right' },
      canvas: { open: false, zone: 'center' },
      memory: { open: false, zone: 'right' },
      inspector: { open: false, zone: 'right' },
      spec: { open: false, zone: 'right' },
    },
    activeTab: { left: null, center: 'chat', right: null, bottom: null },
    zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
    leftWidth: 256,
    rightWidth: 540,
    bottomHeight: 230,
  };
}

interface LayoutState extends DockLayoutSnapshot {
  activeMode: WorkspaceMode;
  activePreset: PresetKey;
  customPreset: DockLayoutSnapshot | null;
  savedProfiles: NamedLayoutProfile[];
  draggingPanel: PanelId | null;
  resizingSash: boolean;
  maximizedPanel: PanelId | null;
  canvasDrawerTab: CanvasDrawerTab;
  setWorkspaceMode: (mode: WorkspaceMode) => void;
  togglePanel: (id: PanelId) => void;
  openPanel: (id: PanelId) => void;
  closePanel: (id: PanelId) => void;
  movePanelToZone: (id: PanelId, zone: ZoneId) => void;
  setActiveTab: (zone: ZoneId, id: PanelId) => void;
  toggleZoneMode: (zone: ZoneId) => void;
  setLeftWidth: (width: number) => void;
  setRightWidth: (width: number) => void;
  setBottomHeight: (height: number) => void;
  setDraggingPanel: (id: PanelId | null) => void;
  setResizingSash: (active: boolean) => void;
  toggleMaximizePanel: (id: PanelId) => void;
  setMaximizedPanel: (id: PanelId | null) => void;
  setCanvasDrawerTab: (tab: CanvasDrawerTab) => void;
  applyPreset: (key: PresetKey) => void;
  saveCustomPreset: () => void;
  saveNamedProfile: (name: string) => void;
  applyNamedProfile: (id: string) => void;
  deleteNamedProfile: (id: string) => void;
  hydrateFromJson: (raw: unknown) => void;
  exportSnapshot: () => DockLayoutSnapshot;
}

function nextActiveForZone(
  panels: Record<PanelId, PanelPlacement>,
  zone: ZoneId,
  preferred: PanelId | null
): PanelId | null {
  const inZone = CORE_PANEL_ORDER.filter((id) => panels[id]?.open && panels[id].zone === zone);
  if (inZone.length === 0) return null;
  if (preferred && inZone.includes(preferred)) return preferred;
  return inZone[0];
}

function maxSidePaneWidth(): number {
  if (typeof window === 'undefined') return 960;
  return Math.max(680, Math.round(window.innerWidth * 0.72));
}

function maxBottomPaneHeight(): number {
  if (typeof window === 'undefined') return 680;
  return Math.max(500, Math.round(window.innerHeight * 0.72));
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
  ...buildPreset('default'),
  activeMode: 'chat',
  activePreset: 'default',
  customPreset: null,
  savedProfiles: (() => {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('axonweft.layoutProfiles') : null;
      return raw ? (JSON.parse(raw) as NamedLayoutProfile[]) : [];
    } catch {
      return [];
    }
  })(),
  draggingPanel: null,
  resizingSash: false,
  maximizedPanel: null,
  canvasDrawerTab: null,

  setWorkspaceMode: (mode) => {
    const normalized: WorkspaceMode = mode === 'swarm' ? 'canvas' : mode;
    const preset: Exclude<PresetKey, 'custom'> = normalized === 'chat' ? 'default' : normalized;
    set({
      ...buildPreset(preset),
      activeMode: normalized,
      activePreset: preset,
      maximizedPanel: null,
    });
  },

  togglePanel: (id) => {
    /*
        Inspector and Spec live inside the Workflows Canvas side drawer so the
        main Activity Rail stays focused on primary engineering views.
    */
    if (id === 'inspector' || id === 'spec') {
      const state = get();
      const targetTab: CanvasDrawerTab = id;
      const canvasOpen = state.panels.canvas.open;
      if (canvasOpen && state.canvasDrawerTab === targetTab) {
        set({ canvasDrawerTab: null });
        return;
      }
      const panels = {
        ...state.panels,
        canvas: { ...state.panels.canvas, open: true },
        inspector: { ...state.panels.inspector, open: false },
        spec: { ...state.panels.spec, open: false },
      };
      set({
        panels,
        activeTab: { ...state.activeTab, [state.panels.canvas.zone]: 'canvas' },
        canvasDrawerTab: targetTab,
      });
      return;
    }

    const state = get();
    const current = state.panels[id];
    const nextOpen = !current.open;
    const panels = { ...state.panels, [id]: { ...current, open: nextOpen } };
    const activeTab = {
      ...state.activeTab,
      [current.zone]: nextOpen
        ? id
        : nextActiveForZone(panels, current.zone, state.activeTab[current.zone]),
    };
    const maximizedPanel =
      state.maximizedPanel && (state.maximizedPanel === id || nextOpen)
        ? null
        : state.maximizedPanel;
    set({ panels, activeTab, maximizedPanel });
  },

  openPanel: (id) => {
    if (id === 'inspector' || id === 'spec') {
      const state = get();
      const panels = {
        ...state.panels,
        canvas: { ...state.panels.canvas, open: true },
        inspector: { ...state.panels.inspector, open: false },
        spec: { ...state.panels.spec, open: false },
      };
      set({
        panels,
        activeTab: { ...state.activeTab, [state.panels.canvas.zone]: 'canvas' },
        canvasDrawerTab: id,
        maximizedPanel:
          state.maximizedPanel && state.maximizedPanel !== 'canvas' ? null : state.maximizedPanel,
      });
      return;
    }

    const state = get();
    const current = state.panels[id];
    const panels = { ...state.panels, [id]: { ...current, open: true } };
    set({
      panels,
      activeTab: { ...state.activeTab, [current.zone]: id },
      maximizedPanel:
        state.maximizedPanel && state.maximizedPanel !== id ? null : state.maximizedPanel,
    });
  },

  closePanel: (id) => {
    const state = get();
    const current = state.panels[id];
    if (!current.open) return;
    const panels = { ...state.panels, [id]: { ...current, open: false } };
    set({
      panels,
      activeTab: {
        ...state.activeTab,
        [current.zone]: nextActiveForZone(panels, current.zone, state.activeTab[current.zone]),
      },
      maximizedPanel: state.maximizedPanel === id ? null : state.maximizedPanel,
    });
  },

  movePanelToZone: (id, zone) => {
    const state = get();
    const prevZone = state.panels[id].zone;
    const panels = { ...state.panels, [id]: { open: true, zone } };
    set({
      panels,
      activeTab: {
        ...state.activeTab,
        [prevZone]: nextActiveForZone(panels, prevZone, state.activeTab[prevZone]),
        [zone]: id,
      },
      maximizedPanel: null,
    });
  },

  setActiveTab: (zone, id) => {
    set((state) => ({ activeTab: { ...state.activeTab, [zone]: id } }));
  },

  toggleZoneMode: (zone) => {
    set((state) => ({
      zoneMode: {
        ...state.zoneMode,
        [zone]: state.zoneMode[zone] === 'tabs' ? 'split' : 'tabs',
      },
    }));
  },

  setLeftWidth: (width) =>
    set({ leftWidth: Math.min(maxSidePaneWidth(), Math.max(200, Math.round(width))) }),
  setRightWidth: (width) =>
    set({ rightWidth: Math.min(maxSidePaneWidth(), Math.max(260, Math.round(width))) }),
  setBottomHeight: (height) =>
    set({ bottomHeight: Math.min(maxBottomPaneHeight(), Math.max(140, Math.round(height))) }),
  setDraggingPanel: (draggingPanel) => set({ draggingPanel }),
  setResizingSash: (resizingSash) => set({ resizingSash }),

  toggleMaximizePanel: (id) => {
    const state = get();
    if (state.maximizedPanel === id) {
      set({ maximizedPanel: null });
      return;
    }
    const current = state.panels[id];
    const panels = current.open
      ? state.panels
      : { ...state.panels, [id]: { ...current, open: true } };
    set({
      panels,
      activeTab: { ...state.activeTab, [current.zone]: id },
      maximizedPanel: id,
    });
  },

  setMaximizedPanel: (maximizedPanel) => set({ maximizedPanel }),
  setCanvasDrawerTab: (canvasDrawerTab) => set({ canvasDrawerTab }),

  applyPreset: (key) => {
    const state = get();
    if (key === 'custom') {
      if (!state.customPreset) return;
      set({ ...state.customPreset, activePreset: 'custom', maximizedPanel: null });
      return;
    }
    const modeMap: Partial<Record<Exclude<PresetKey, 'custom'>, WorkspaceMode>> = {
      default: 'chat',
      focus: 'chat',
      build: 'build',
      splitStudio: 'build',
      swarm: 'swarm',
      canvas: 'canvas',
      architect: 'canvas',
      review: 'review',
      prReview: 'review',
    };
    set({
      ...buildPreset(key),
      activeMode: modeMap[key] ?? state.activeMode,
      activePreset: key,
      maximizedPanel: null,
    });
  },

  saveCustomPreset: () => {
    const snap = get().exportSnapshot();
    set({ customPreset: snap, activePreset: 'custom' });
  },

  saveNamedProfile: (name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const snap = get().exportSnapshot();
    const profile: NamedLayoutProfile = {
      id: `prof-${Date.now().toString(36)}`,
      name: trimmed,
      snapshot: snap,
    };
    const next = [...get().savedProfiles.filter((p) => p.name !== trimmed), profile];
    try {
      localStorage.setItem('axonweft.layoutProfiles', JSON.stringify(next));
    } catch {
      /* ignore storage quota */
    }
    set({ savedProfiles: next, activePreset: 'custom' });
  },

  applyNamedProfile: (id) => {
    const found = get().savedProfiles.find((p) => p.id === id);
    if (!found) return;
    set({ ...found.snapshot, activePreset: 'custom', maximizedPanel: null });
  },

  deleteNamedProfile: (id) => {
    const next = get().savedProfiles.filter((p) => p.id !== id);
    try {
      localStorage.setItem('axonweft.layoutProfiles', JSON.stringify(next));
    } catch {
      /* ignore storage quota */
    }
    set({ savedProfiles: next });
  },

  hydrateFromJson: (raw) => {
    if (!raw || typeof raw !== 'object') return;
    const candidate = raw as Partial<DockLayoutSnapshot>;
    if (!candidate.panels || !candidate.activeTab || !candidate.zoneMode) return;
    const defaults = buildPreset('default');
    if (candidate.layoutVersion !== CURRENT_LAYOUT_VERSION) {
      set({
        ...defaults,
        activePreset: 'default',
        maximizedPanel: null,
      });
      return;
    }
    const mergedPanels = {
      ...defaults.panels,
      ...candidate.panels,
      inspector: { open: false, zone: 'right' as ZoneId },
      spec: { open: false, zone: 'right' as ZoneId },
    };
    const safeActiveTab: Record<ZoneId, PanelId | null> = {
      left: nextActiveForZone(
        mergedPanels,
        'left',
        candidate.activeTab.left ?? defaults.activeTab.left
      ),
      center: nextActiveForZone(
        mergedPanels,
        'center',
        candidate.activeTab.center ?? defaults.activeTab.center
      ),
      right: nextActiveForZone(
        mergedPanels,
        'right',
        candidate.activeTab.right ?? defaults.activeTab.right
      ),
      bottom: nextActiveForZone(
        mergedPanels,
        'bottom',
        candidate.activeTab.bottom ?? defaults.activeTab.bottom
      ),
    };
    set({
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: mergedPanels,
      activeTab: safeActiveTab,
      zoneMode: { ...defaults.zoneMode, ...candidate.zoneMode },
      leftWidth: typeof candidate.leftWidth === 'number' ? candidate.leftWidth : 264,
      rightWidth: typeof candidate.rightWidth === 'number' ? candidate.rightWidth : 460,
      bottomHeight: typeof candidate.bottomHeight === 'number' ? candidate.bottomHeight : 230,
      maximizedPanel: null,
    });
  },

  exportSnapshot: () => {
    const s = get();
    return {
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: s.panels,
      activeTab: s.activeTab,
      zoneMode: s.zoneMode,
      leftWidth: s.leftWidth,
      rightWidth: s.rightWidth,
      bottomHeight: s.bottomHeight,
    };
  },
}));
