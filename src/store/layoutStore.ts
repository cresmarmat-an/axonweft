import { create } from 'zustand';
import { getCachedLayoutSnapshot } from '../lib/sessionPersistence';
import type { PanelId, WorkspaceMode, ZoneId, ZoneMode } from '../types/domain';

export const DOCK_ZONES: ZoneId[] = ['left', 'center', 'bottom', 'right'];

export const ZONE_LABELS: Record<ZoneId, string> = {
  left: 'Left',
  center: 'Center',
  bottom: 'Bottom',
  right: 'Right',
};

export const CORE_PANEL_ORDER: PanelId[] = [
  'canvas',
  'chat',
  'swarm',
  'files',
  'editor',
  'terminal',
  'browser',
  'memory',
];

export const SIDEBAR_PANEL_ORDER: PanelId[] = CORE_PANEL_ORDER.filter(
  (id) => id !== 'canvas'
);

export const PANEL_ORDER: PanelId[] = [
  ...CORE_PANEL_ORDER,
  'inspector',
  'spec',
];

export const PANEL_LABELS: Record<PanelId, string> = {
  canvas: 'Canvas',
  chat: 'Chat',
  swarm: 'Teams',
  files: 'Files',
  editor: 'Code',
  terminal: 'Terminal',
  browser: 'Browser',
  memory: 'Memory',
  inspector: 'Inspector',
  spec: 'Spec',
};

export interface PanelPlacement {
  open: boolean;
  zone: ZoneId;
}

export const CURRENT_LAYOUT_VERSION = 12;

/*
    Column weights map to [left, middle(center/bottom), right].
    Row weights map to [center, bottom] inside the middle column.
*/
export type ColWeights3 = [number, number, number];
export type RowWeights2 = [number, number];

export const DEFAULT_COL_WEIGHTS: ColWeights3 = [0.62, 1.43, 0.95];
export const DEFAULT_ROW_WEIGHTS: RowWeights2 = [1.35, 0.65];

export interface DockLayoutSnapshot {
  layoutVersion?: number;
  panels: Record<PanelId, PanelPlacement>;
  activeZoneTab: Record<ZoneId, PanelId | null>;
  zoneMode: Partial<Record<ZoneId, ZoneMode>>;
  colWeights: ColWeights3;
  rowWeights: RowWeights2;
  maximizedPanel?: PanelId | null;
  canvasDrawerTab?: CanvasDrawerTab;
}

export type PresetKey =
  | 'default'
  | 'grid2x2'
  | 'build'
  | 'swarm'
  | 'canvas'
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

function isZoneId(v: unknown): v is ZoneId {
  return v === 'left' || v === 'center' || v === 'bottom' || v === 'right';
}

function makePlacement(open: boolean, zone: ZoneId): PanelPlacement {
  return { open, zone };
}

function clampWeight(v: unknown, fallback = 1): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(0.2, Math.min(4, Number(v.toFixed(3))));
}

function basePanels(): Record<PanelId, PanelPlacement> {
  return {
    canvas: makePlacement(true, 'center'),
    chat: makePlacement(false, 'right'),
    swarm: makePlacement(false, 'right'),
    files: makePlacement(false, 'left'),
    editor: makePlacement(false, 'center'),
    terminal: makePlacement(false, 'bottom'),
    browser: makePlacement(false, 'right'),
    memory: makePlacement(false, 'center'),
    inspector: makePlacement(false, 'right'),
    spec: makePlacement(false, 'right'),
  };
}

function buildActiveTabs(
  panels: Record<PanelId, PanelPlacement>,
  preferred?: Partial<Record<ZoneId, PanelId | null>>
): Record<ZoneId, PanelId | null> {
  const activeZoneTab: Record<ZoneId, PanelId | null> = {
    left: null,
    center: null,
    bottom: null,
    right: null,
  };
  for (const zone of DOCK_ZONES) {
    activeZoneTab[zone] = nextActiveForZone(panels, zone, preferred?.[zone] ?? null);
  }
  return activeZoneTab;
}

function nextActiveForZone(
  panels: Record<PanelId, PanelPlacement>,
  zone: ZoneId,
  preferred: PanelId | null
): PanelId | null {
  const inZone = CORE_PANEL_ORDER.filter(
    (id) => panels[id]?.open && panels[id].zone === zone
  );
  if (inZone.length === 0) return null;
  if (preferred && inZone.includes(preferred)) return preferred;
  return inZone[0];
}

/*
    Every preset keeps Canvas open in its H-frame dock zone because visual
    agent orchestration is the permanent core of Axonweft.
*/
function buildPreset(key: Exclude<PresetKey, 'custom'>): DockLayoutSnapshot {
  const panels = basePanels();
  const preferred: Partial<Record<ZoneId, PanelId | null>> = {};

  if (key === 'grid2x2') {
    panels.files = makePlacement(true, 'left');
    panels.canvas = makePlacement(true, 'center');
    panels.terminal = makePlacement(true, 'bottom');
    panels.chat = makePlacement(true, 'right');
  } else if (key === 'build') {
    panels.files = makePlacement(true, 'left');
    panels.canvas = makePlacement(true, 'center');
    panels.terminal = makePlacement(true, 'bottom');
    panels.editor = makePlacement(true, 'right');
  } else if (key === 'swarm') {
    panels.canvas = makePlacement(true, 'center');
    panels.swarm = makePlacement(true, 'right');
  } else if (key === 'canvas' || key === 'focus') {
    panels.canvas = makePlacement(true, 'center');
  } else if (key === 'prReview') {
    panels.files = makePlacement(true, 'left');
    panels.canvas = makePlacement(true, 'center');
    panels.editor = makePlacement(true, 'center');
    panels.chat = makePlacement(true, 'right');
    preferred.center = 'editor';
  } else if (key === 'architect') {
    panels.memory = makePlacement(true, 'left');
    panels.canvas = makePlacement(true, 'center');
    panels.chat = makePlacement(true, 'right');
  } else if (key === 'splitStudio') {
    panels.chat = makePlacement(true, 'left');
    panels.canvas = makePlacement(true, 'center');
    panels.editor = makePlacement(true, 'bottom');
    panels.browser = makePlacement(true, 'right');
  } else {
    /* Default calm studio: Canvas in center and Chat on the full-height right column. */
    panels.canvas = makePlacement(true, 'center');
    panels.chat = makePlacement(true, 'right');
  }

  return {
    layoutVersion: CURRENT_LAYOUT_VERSION,
    panels,
    activeZoneTab: buildActiveTabs(panels, preferred),
    zoneMode: {},
    colWeights: [...DEFAULT_COL_WEIGHTS],
    rowWeights: [...DEFAULT_ROW_WEIGHTS],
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
  focusedPanel: PanelId;
  canvasDrawerTab: CanvasDrawerTab;
  workspaceDrawerOpen: boolean;
  setWorkspaceMode: (mode: WorkspaceMode) => void;
  toggleWorkspaceDrawer: () => void;
  setWorkspaceDrawerOpen: (open: boolean) => void;
  togglePanel: (id: PanelId) => void;
  openPanel: (id: PanelId) => void;
  focusPanel: (id: PanelId) => void;
  closePanel: (id: PanelId) => void;
  movePanelToZone: (id: PanelId, zone: ZoneId) => void;
  setActiveZoneTab: (zone: ZoneId, id: PanelId) => void;
  toggleZoneMode: (zone: ZoneId) => void;
  setColWeights: (weights: ColWeights3) => void;
  setRowWeights: (weights: RowWeights2) => void;
  resetGridWeights: () => void;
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

export const useLayoutStore = create<LayoutState>((set, get) => ({
  ...buildPreset('default'),
  activeMode: 'canvas',
  activePreset: 'default',
  customPreset: null,
  savedProfiles: (() => {
    try {
      const raw =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem('axonweft.layoutProfiles')
          : null;
      return raw ? (JSON.parse(raw) as NamedLayoutProfile[]) : [];
    } catch {
      return [];
    }
  })(),
  draggingPanel: null,
  resizingSash: false,
  maximizedPanel: null,
  focusedPanel: 'canvas',
  canvasDrawerTab: null,
  workspaceDrawerOpen: false,

  toggleWorkspaceDrawer: () =>
    set((state) => ({ workspaceDrawerOpen: !state.workspaceDrawerOpen })),

  setWorkspaceDrawerOpen: (workspaceDrawerOpen) => set({ workspaceDrawerOpen }),

  setWorkspaceMode: (mode) => {
    const preset: Exclude<PresetKey, 'custom'> =
      mode === 'chat'
        ? 'default'
        : mode === 'build'
          ? 'build'
          : mode === 'swarm'
            ? 'swarm'
            : 'canvas';
    set({
      ...buildPreset(preset),
      activeMode: mode,
      activePreset: preset,
      maximizedPanel: null,
    });
  },

  togglePanel: (id) => {
    if (id === 'inspector' || id === 'spec') {
      const state = get();
      const targetTab: CanvasDrawerTab = id;
      if (state.canvasDrawerTab === targetTab) {
        set({ canvasDrawerTab: null });
        return;
      }
      const canvasZone = state.panels.canvas.zone;
      set({
        panels: {
          ...state.panels,
          canvas: { ...state.panels.canvas, open: true },
          inspector: { ...state.panels.inspector, open: false },
          spec: { ...state.panels.spec, open: false },
        },
        activeZoneTab: { ...state.activeZoneTab, [canvasZone]: 'canvas' },
        canvasDrawerTab: targetTab,
      });
      return;
    }

    /* Canvas is permanent: clicking its tile focuses it instead of closing it. */
    if (id === 'canvas') {
      const state = get();
      const cur = state.panels.canvas;
      set({
        panels: { ...state.panels, canvas: { ...cur, open: true } },
        activeZoneTab: { ...state.activeZoneTab, [cur.zone]: 'canvas' },
        focusedPanel: 'canvas',
        maximizedPanel:
          state.maximizedPanel && state.maximizedPanel !== 'canvas'
            ? null
            : state.maximizedPanel,
      });
      return;
    }

    const state = get();
    const current = state.panels[id];
    const nextOpen = !current.open;
    const panels = {
      ...state.panels,
      [id]: { ...current, open: nextOpen },
      canvas: { ...state.panels.canvas, open: true },
    };
    const nextZoneActive = nextOpen
      ? id
      : nextActiveForZone(panels, current.zone, state.activeZoneTab[current.zone] ?? null);
    const activeZoneTab = {
      ...state.activeZoneTab,
      [current.zone]: nextZoneActive,
    };
    const maximizedPanel =
      state.maximizedPanel && (state.maximizedPanel === id || nextOpen)
        ? null
        : state.maximizedPanel;
    const focusedPanel = nextOpen
      ? id
      : state.focusedPanel === id
        ? nextZoneActive ?? 'canvas'
        : state.focusedPanel;
    set({ panels, activeZoneTab, maximizedPanel, focusedPanel });
  },

  openPanel: (id) => {
    if (id === 'inspector' || id === 'spec') {
      const state = get();
      const canvasZone = state.panels.canvas.zone;
      set({
        panels: {
          ...state.panels,
          canvas: { ...state.panels.canvas, open: true },
          inspector: { ...state.panels.inspector, open: false },
          spec: { ...state.panels.spec, open: false },
        },
        activeZoneTab: { ...state.activeZoneTab, [canvasZone]: 'canvas' },
        focusedPanel: 'canvas',
        canvasDrawerTab: id,
        maximizedPanel:
          state.maximizedPanel && state.maximizedPanel !== 'canvas'
            ? null
            : state.maximizedPanel,
      });
      return;
    }

    const state = get();
    const current = state.panels[id];
    set({
      panels: { ...state.panels, [id]: { ...current, open: true } },
      activeZoneTab: { ...state.activeZoneTab, [current.zone]: id },
      focusedPanel: id,
      maximizedPanel:
        state.maximizedPanel && state.maximizedPanel !== id ? null : state.maximizedPanel,
    });
  },

  focusPanel: (id) => {
    get().openPanel(id);
  },

  closePanel: (id) => {
    /* Canvas can never be closed. */
    if (id === 'canvas') return;
    const state = get();
    const current = state.panels[id];
    if (!current.open) return;
    const panels = {
      ...state.panels,
      [id]: { ...current, open: false },
      canvas: { ...state.panels.canvas, open: true },
    };
    const nextZoneActive = nextActiveForZone(
      panels,
      current.zone,
      state.activeZoneTab[current.zone] ?? null
    );
    set({
      panels,
      activeZoneTab: {
        ...state.activeZoneTab,
        [current.zone]: nextZoneActive,
      },
      focusedPanel:
        state.focusedPanel === id ? nextZoneActive ?? 'canvas' : state.focusedPanel,
      maximizedPanel: state.maximizedPanel === id ? null : state.maximizedPanel,
    });
  },

  movePanelToZone: (id, zone) => {
    const state = get();
    const prev = state.panels[id];
    const panels: Record<PanelId, PanelPlacement> = {
      ...state.panels,
      [id]: makePlacement(true, zone),
    };
    set({
      panels,
      activeZoneTab: {
        ...state.activeZoneTab,
        [prev.zone]: nextActiveForZone(panels, prev.zone, state.activeZoneTab[prev.zone] ?? null),
        [zone]: id,
      },
      focusedPanel: id,
      maximizedPanel: null,
    });
  },

  setActiveZoneTab: (zone, id) => {
    set((state) => ({
      activeZoneTab: { ...state.activeZoneTab, [zone]: id },
      focusedPanel: id,
    }));
  },

  toggleZoneMode: (zone) => {
    set((state) => ({
      zoneMode: {
        ...state.zoneMode,
        [zone]: state.zoneMode[zone] === 'split' ? 'tabs' : 'split',
      },
    }));
  },

  setColWeights: (weights) =>
    set({
      colWeights: [
        clampWeight(weights[0], DEFAULT_COL_WEIGHTS[0]),
        clampWeight(weights[1], DEFAULT_COL_WEIGHTS[1]),
        clampWeight(weights[2], DEFAULT_COL_WEIGHTS[2]),
      ],
    }),

  setRowWeights: (weights) =>
    set({
      rowWeights: [
        clampWeight(weights[0], DEFAULT_ROW_WEIGHTS[0]),
        clampWeight(weights[1], DEFAULT_ROW_WEIGHTS[1]),
      ],
    }),

  resetGridWeights: () =>
    set({
      colWeights: [...DEFAULT_COL_WEIGHTS],
      rowWeights: [...DEFAULT_ROW_WEIGHTS],
    }),

  setDraggingPanel: (draggingPanel) => set({ draggingPanel }),
  setResizingSash: (resizingSash) => set({ resizingSash }),

  toggleMaximizePanel: (id) => {
    const state = get();
    if (state.maximizedPanel === id) {
      set({ maximizedPanel: null });
      return;
    }
    const cur = state.panels[id];
    set({
      panels: cur.open ? state.panels : { ...state.panels, [id]: { ...cur, open: true } },
      activeZoneTab: { ...state.activeZoneTab, [cur.zone]: id },
      maximizedPanel: id,
    });
  },

  setMaximizedPanel: (maximizedPanel) => set({ maximizedPanel }),
  setCanvasDrawerTab: (canvasDrawerTab) => set({ canvasDrawerTab }),

  applyPreset: (key) => {
    const state = get();
    if (key === 'custom') {
      if (!state.customPreset) return;
      const snap = {
        ...state.customPreset,
        panels: {
          ...state.customPreset.panels,
          canvas: { ...state.customPreset.panels.canvas, open: true },
        },
      };
      set({ ...snap, activePreset: 'custom', maximizedPanel: null });
      return;
    }
    const modeMap: Partial<Record<Exclude<PresetKey, 'custom'>, WorkspaceMode>> = {
      default: 'canvas',
      grid2x2: 'canvas',
      focus: 'canvas',
      build: 'build',
      splitStudio: 'build',
      swarm: 'swarm',
      canvas: 'canvas',
      architect: 'canvas',
      prReview: 'build',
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
    const snap = found.snapshot;
    if (snap.layoutVersion !== CURRENT_LAYOUT_VERSION) {
      set({ ...buildPreset('default'), activePreset: 'default', maximizedPanel: null });
      return;
    }
    set({
      ...snap,
      panels: { ...snap.panels, canvas: { ...snap.panels.canvas, open: true } },
      activePreset: 'custom',
      maximizedPanel: null,
    });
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
    const defaults = buildPreset('default');
    if (candidate.layoutVersion !== CURRENT_LAYOUT_VERSION || !candidate.panels) {
      set({
        ...defaults,
        activePreset: 'default',
        maximizedPanel: null,
      });
      return;
    }

    const mergedPanels = { ...defaults.panels };
    for (const id of CORE_PANEL_ORDER) {
      const saved = candidate.panels[id];
      if (!saved) continue;
      const zone = isZoneId(saved.zone) ? saved.zone : defaults.panels[id].zone;
      mergedPanels[id] = makePlacement(id === 'canvas' ? true : Boolean(saved.open), zone);
    }
    mergedPanels.canvas.open = true;
    mergedPanels.inspector = makePlacement(false, 'right');
    mergedPanels.spec = makePlacement(false, 'right');

    const savedCol =
      Array.isArray(candidate.colWeights) && candidate.colWeights.length === 3
        ? candidate.colWeights
        : DEFAULT_COL_WEIGHTS;
    const savedRow =
      Array.isArray(candidate.rowWeights) && candidate.rowWeights.length === 2
        ? candidate.rowWeights
        : DEFAULT_ROW_WEIGHTS;

    const savedMax =
      candidate.maximizedPanel &&
      CORE_PANEL_ORDER.includes(candidate.maximizedPanel) &&
      mergedPanels[candidate.maximizedPanel]?.open
        ? candidate.maximizedPanel
        : null;
    const savedDrawerTab: CanvasDrawerTab =
      candidate.canvasDrawerTab === 'inspector' || candidate.canvasDrawerTab === 'spec'
        ? candidate.canvasDrawerTab
        : null;

    set({
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: mergedPanels,
      activeZoneTab: buildActiveTabs(mergedPanels, candidate.activeZoneTab),
      zoneMode: candidate.zoneMode ?? {},
      colWeights: [
        clampWeight(savedCol[0], DEFAULT_COL_WEIGHTS[0]),
        clampWeight(savedCol[1], DEFAULT_COL_WEIGHTS[1]),
        clampWeight(savedCol[2], DEFAULT_COL_WEIGHTS[2]),
      ],
      rowWeights: [
        clampWeight(savedRow[0], DEFAULT_ROW_WEIGHTS[0]),
        clampWeight(savedRow[1], DEFAULT_ROW_WEIGHTS[1]),
      ],
      maximizedPanel: savedMax,
      canvasDrawerTab: savedDrawerTab,
    });
  },

  exportSnapshot: () => {
    const s = get();
    return {
      layoutVersion: CURRENT_LAYOUT_VERSION,
      panels: s.panels,
      activeZoneTab: s.activeZoneTab,
      zoneMode: s.zoneMode,
      colWeights: s.colWeights,
      rowWeights: s.rowWeights,
      maximizedPanel: s.maximizedPanel,
      canvasDrawerTab: s.canvasDrawerTab,
    };
  },
}));

const initialCachedLayout = getCachedLayoutSnapshot();
if (initialCachedLayout) {
  useLayoutStore.getState().hydrateFromJson(initialCachedLayout);
}
