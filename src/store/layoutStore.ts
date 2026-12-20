import { create } from 'zustand';
import type { PanelId, ZoneId, ZoneMode } from '../types/domain';

export const PANEL_ORDER: PanelId[] = [
  'canvas',
  'chat',
  'files',
  'editor',
  'memory',
  'inspector',
  'spec',
  'runs',
  'terminal',
  'browser',
];

export const PANEL_LABELS: Record<PanelId, string> = {
  canvas: 'Canvas',
  chat: 'Chats',
  files: 'Files',
  editor: 'Editor',
  memory: 'Memory',
  inspector: 'Inspector',
  spec: 'Spec',
  runs: 'Runs & Tasks',
  terminal: 'Terminal',
  browser: 'Browser',
};

export interface PanelPlacement {
  open: boolean;
  zone: ZoneId;
}

export const CURRENT_LAYOUT_VERSION = 2;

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
  | 'splitStudio'
  | 'architect'
  | 'build'
  | 'focus'
  | 'custom';

function buildPreset(key: Exclude<PresetKey, 'custom'>): DockLayoutSnapshot {
  if (key === 'splitStudio') {
    return {
      panels: {
        canvas: { open: true, zone: 'center' },
        chat: { open: true, zone: 'left' },
        files: { open: false, zone: 'right' },
        editor: { open: false, zone: 'center' },
        memory: { open: false, zone: 'center' },
        inspector: { open: false, zone: 'right' },
        spec: { open: false, zone: 'right' },
        runs: { open: false, zone: 'bottom' },
        terminal: { open: false, zone: 'bottom' },
        browser: { open: false, zone: 'center' },
      },
      activeTab: { left: 'chat', center: 'canvas', right: null, bottom: null },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
      leftWidth: 480,
      rightWidth: 380,
      bottomHeight: 220,
    };
  }
  if (key === 'architect') {
    return {
      panels: {
        canvas: { open: true, zone: 'center' },
        chat: { open: true, zone: 'right' },
        files: { open: true, zone: 'left' },
        editor: { open: false, zone: 'center' },
        memory: { open: true, zone: 'left' },
        inspector: { open: true, zone: 'left' },
        spec: { open: true, zone: 'right' },
        runs: { open: false, zone: 'bottom' },
        terminal: { open: false, zone: 'bottom' },
        browser: { open: false, zone: 'center' },
      },
      activeTab: { left: 'inspector', center: 'canvas', right: 'spec', bottom: null },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'split', bottom: 'tabs' },
      leftWidth: 280,
      rightWidth: 420,
      bottomHeight: 220,
    };
  }
  if (key === 'build') {
    return {
      panels: {
        canvas: { open: true, zone: 'center' },
        chat: { open: true, zone: 'left' },
        files: { open: true, zone: 'right' },
        editor: { open: true, zone: 'center' },
        memory: { open: false, zone: 'center' },
        inspector: { open: false, zone: 'right' },
        spec: { open: false, zone: 'right' },
        runs: { open: true, zone: 'bottom' },
        terminal: { open: true, zone: 'bottom' },
        browser: { open: false, zone: 'center' },
      },
      activeTab: { left: 'chat', center: 'editor', right: 'files', bottom: 'terminal' },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'split' },
      leftWidth: 440,
      rightWidth: 272,
      bottomHeight: 240,
    };
  }
  if (key === 'focus') {
    return {
      panels: {
        canvas: { open: false, zone: 'center' },
        chat: { open: true, zone: 'left' },
        files: { open: false, zone: 'right' },
        editor: { open: false, zone: 'center' },
        memory: { open: false, zone: 'center' },
        inspector: { open: false, zone: 'right' },
        spec: { open: false, zone: 'right' },
        runs: { open: false, zone: 'bottom' },
        terminal: { open: false, zone: 'bottom' },
        browser: { open: false, zone: 'center' },
      },
      activeTab: { left: 'chat', center: null, right: null, bottom: null },
      zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
      leftWidth: 480,
      rightWidth: 380,
      bottomHeight: 220,
    };
  }
  return {
    layoutVersion: CURRENT_LAYOUT_VERSION,
    panels: {
      canvas: { open: true, zone: 'center' },
      chat: { open: true, zone: 'left' },
      files: { open: false, zone: 'left' },
      editor: { open: false, zone: 'center' },
      memory: { open: false, zone: 'center' },
      inspector: { open: false, zone: 'right' },
      spec: { open: false, zone: 'right' },
      runs: { open: false, zone: 'bottom' },
      terminal: { open: false, zone: 'bottom' },
      browser: { open: false, zone: 'center' },
    },
    activeTab: { left: 'chat', center: 'canvas', right: null, bottom: null },
    zoneMode: { left: 'tabs', center: 'tabs', right: 'tabs', bottom: 'tabs' },
    leftWidth: 440,
    rightWidth: 360,
    bottomHeight: 220,
  };
}

interface LayoutState extends DockLayoutSnapshot {
  activePreset: PresetKey;
  customPreset: DockLayoutSnapshot | null;
  draggingPanel: PanelId | null;
  resizingSash: boolean;
  maximizedPanel: PanelId | null;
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
  applyPreset: (key: PresetKey) => void;
  saveCustomPreset: () => void;
  hydrateFromJson: (raw: unknown) => void;
  exportSnapshot: () => DockLayoutSnapshot;
}

function nextActiveForZone(
  panels: Record<PanelId, PanelPlacement>,
  zone: ZoneId,
  preferred: PanelId | null
): PanelId | null {
  const inZone = PANEL_ORDER.filter((id) => panels[id].open && panels[id].zone === zone);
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
  activePreset: 'default',
  customPreset: null,
  draggingPanel: null,
  resizingSash: false,
  maximizedPanel: null,

  togglePanel: (id) => {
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
    const state = get();
    const current = state.panels[id];
    const panels = { ...state.panels, [id]: { ...current, open: true } };
    set({
      panels,
      activeTab: { ...state.activeTab, [current.zone]: id },
      maximizedPanel: state.maximizedPanel && state.maximizedPanel !== id ? null : state.maximizedPanel,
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

  applyPreset: (key) => {
    const state = get();
    if (key === 'custom') {
      if (!state.customPreset) return;
      set({ ...state.customPreset, activePreset: 'custom', maximizedPanel: null });
      return;
    }
    set({ ...buildPreset(key), activePreset: key, maximizedPanel: null });
  },

  saveCustomPreset: () => {
    const snap = get().exportSnapshot();
    set({ customPreset: snap, activePreset: 'custom' });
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
    const mergedPanels = { ...defaults.panels, ...candidate.panels };
    const safeActiveTab: Record<ZoneId, PanelId | null> = {
      left: nextActiveForZone(mergedPanels, 'left', candidate.activeTab.left ?? defaults.activeTab.left),
      center: nextActiveForZone(mergedPanels, 'center', candidate.activeTab.center ?? defaults.activeTab.center),
      right: nextActiveForZone(mergedPanels, 'right', candidate.activeTab.right ?? defaults.activeTab.right),
      bottom: nextActiveForZone(mergedPanels, 'bottom', candidate.activeTab.bottom ?? defaults.activeTab.bottom),
    };
    set({
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: mergedPanels,
      activeTab: safeActiveTab,
      zoneMode: { ...defaults.zoneMode, ...candidate.zoneMode },
      leftWidth: typeof candidate.leftWidth === 'number' ? candidate.leftWidth : 440,
      rightWidth: typeof candidate.rightWidth === 'number' ? candidate.rightWidth : 360,
      bottomHeight: typeof candidate.bottomHeight === 'number' ? candidate.bottomHeight : 220,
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
