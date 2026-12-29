import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  Brain,
  Columns2,
  FileCode2,
  FilePenLine,
  FolderTree,
  Globe,
  GripVertical,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Minimize2,
  Network,
  Settings,
  SlidersHorizontal,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import { handleHorizontalWheel } from '../../lib/horizontalScroll';
import {
  CORE_PANEL_ORDER,
  DOCK_ZONES,
  PANEL_LABELS,
  SIDEBAR_PANEL_ORDER,
  useLayoutStore,
  ZONE_LABELS,
  type ColWeights3,
} from '../../store/layoutStore';
import type { PanelId, ZoneId } from '../../types/domain';
import { WorkspaceDrawer } from '../chrome/WorkspaceDrawer';
import { ActivityUpdateButton } from '../ui/ActivityUpdateButton';

interface DockWorkspaceProps {
  renderPanel: (id: PanelId) => ReactNode;
  onOpenSettings?: () => void;
}

const PANEL_ICON_MAP: Record<PanelId, typeof Network> = {
  canvas: Network,
  chat: MessageSquare,
  swarm: Users,
  files: FolderTree,
  editor: FilePenLine,
  memory: Brain,
  inspector: SlidersHorizontal,
  spec: FileCode2,
  terminal: Terminal,
  browser: Globe,
};

type ColTrackKey = 'left' | 'middle' | 'right';

function colWeightIndex(key: ColTrackKey): 0 | 1 | 2 {
  if (key === 'left') return 0;
  if (key === 'middle') return 1;
  return 2;
}

const H_FRAME_DROP_CLASSES: Record<ZoneId, string> = {
  left: 'col-start-1 row-start-1 row-span-2',
  center: 'col-start-2 row-start-1',
  bottom: 'col-start-2 row-start-2',
  right: 'col-start-3 row-start-1 row-span-2',
};

/*
    Pointer-driven drag-and-drop docking (immune to Tauri/WebView2 native file
    drag interception). Engages only after 6px of pointer movement so clicks on
    panel tabs and header buttons stay instantaneous.
*/
export function startPanelPointerDrag(ev: React.PointerEvent, panelId: PanelId) {
  if (ev.button !== 0) return;
  const target = ev.target as HTMLElement | null;
  if (target?.closest('button, input, textarea, select, a')) return;

  const startX = ev.clientX;
  const startY = ev.clientY;
  let engaged = false;

  const dispatchDragState = (
    active: boolean,
    x: number,
    y: number,
    commit: boolean
  ) => {
    window.dispatchEvent(
      new CustomEvent('axonweft-panel-drag', {
        detail: { active, panelId, x, y, commit },
      })
    );
  };

  const onMove = (moveEv: PointerEvent) => {
    const dx = moveEv.clientX - startX;
    const dy = moveEv.clientY - startY;
    if (!engaged) {
      if (Math.hypot(dx, dy) < 6) return;
      engaged = true;
      useLayoutStore.getState().setDraggingPanel(panelId);
      document.body.style.userSelect = 'none';
    }
    dispatchDragState(true, moveEv.clientX, moveEv.clientY, false);
  };

  const cleanup = (upEv: PointerEvent, commit: boolean) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    if (engaged) {
      document.body.style.userSelect = '';
      dispatchDragState(false, upEv.clientX, upEv.clientY, commit);
      useLayoutStore.getState().setDraggingPanel(null);
    }
  };

  const onUp = (upEv: PointerEvent) => cleanup(upEv, true);
  const onCancel = (cancelEv: PointerEvent) => cleanup(cancelEv, false);

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
}

function ZonePickerPopover({
  open,
  anchorRef,
  currentZone,
  panelId,
  onClose,
  onSelect,
}: {
  open: boolean;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  currentZone: ZoneId;
  panelId: PanelId;
  onClose: () => void;
  onSelect: (zone: ZoneId) => void;
}) {
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !anchorRef.current) return;
    const rect = anchorRef.current.getBoundingClientRect();
    const width = 208;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width));
    const top = Math.min(window.innerHeight - 170, rect.bottom + 6);
    setCoords({ top, left });
  }, [open, anchorRef]);

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent) => {
      if (
        menuRef.current?.contains(ev.target as Node) ||
        anchorRef.current?.contains(ev.target as Node)
      ) {
        return;
      }
      onClose();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, anchorRef, onClose]);

  if (!open || !coords) return null;

  return createPortal(
    <div
      ref={menuRef}
      style={{ top: coords.top, left: coords.left }}
      className="fixed z-[92] w-[208px] rounded-xl glass-popover p-2.5 animate-popover-in"
    >
      <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--muted-foreground)] mb-2 px-0.5">
        Move {PANEL_LABELS[panelId]} to Zone
      </div>
      <div className="grid grid-cols-[44px_1fr_44px] grid-rows-[42px_28px] gap-1.5">
        {DOCK_ZONES.map((zone) => {
          const isCurrent = zone === currentZone;
          return (
            <button
              key={zone}
              type="button"
              onClick={() => {
                onSelect(zone);
                onClose();
              }}
              className={`${H_FRAME_DROP_CLASSES[zone]} rounded-lg text-[10.5px] font-medium flex items-center justify-center transition-all ${
                isCurrent
                  ? 'glass-neu-tile-active text-[var(--foreground)]'
                  : 'glass-tile text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              {ZONE_LABELS[zone]}
            </button>
          );
        })}
      </div>
    </div>,
    document.body
  );
}

function PanelHeader({
  zone,
  panelIds,
  activeId,
  singlePanelId,
}: {
  zone: ZoneId;
  panelIds: PanelId[];
  activeId: PanelId;
  singlePanelId?: PanelId;
}) {
  const mode = useLayoutStore((s) => s.zoneMode[zone] ?? 'tabs');
  const maximizedPanel = useLayoutStore((s) => s.maximizedPanel);
  const setActiveZoneTab = useLayoutStore((s) => s.setActiveZoneTab);
  const toggleZoneMode = useLayoutStore((s) => s.toggleZoneMode);
  const toggleMaximizePanel = useLayoutStore((s) => s.toggleMaximizePanel);
  const closePanel = useLayoutStore((s) => s.closePanel);
  const movePanelToZone = useLayoutStore((s) => s.movePanelToZone);

  const [moveOpen, setMoveOpen] = useState(false);
  const moveBtnRef = useRef<HTMLButtonElement>(null);

  const isMultiTabs =
    !singlePanelId && panelIds.length > 1 && mode === 'tabs' && maximizedPanel === null;
  const targetId = singlePanelId ?? activeId;
  const SingleIcon = PANEL_ICON_MAP[targetId];
  const isPermanentCanvas = targetId === 'canvas';

  return (
    <div
      onPointerDown={(ev) => {
        if (!isMultiTabs) startPanelPointerDrag(ev, targetId);
      }}
      className={`group/pheader h-[34px] shrink-0 px-2.5 bg-white/[0.024] shadow-[0_2px_8px_-4px_rgba(0,1,10,0.45)] flex items-center justify-between gap-2 select-none ${
        !isMultiTabs ? 'cursor-grab active:cursor-grabbing' : ''
      }`}
    >
      {isMultiTabs ? (
        <div
          onWheel={handleHorizontalWheel}
          className="flex items-center gap-1 min-w-0 overflow-x-auto whitespace-nowrap no-scrollbar"
        >
          {panelIds.map((pid) => {
            const Icon = PANEL_ICON_MAP[pid];
            const selected = pid === activeId;
            const closable = pid !== 'canvas';
            return (
              <div
                key={pid}
                onPointerDown={(ev) => startPanelPointerDrag(ev, pid)}
                onClick={() => setActiveZoneTab(zone, pid)}
                title={`Click to focus, drag to dock ${PANEL_LABELS[pid]}`}
                className={`group/ptab h-6 pl-2 ${closable ? 'pr-1' : 'pr-2'} rounded-md text-[11px] flex items-center gap-1.5 cursor-grab active:cursor-grabbing transition-all shrink-0 ${
                  selected
                    ? 'glass-pill text-[var(--foreground)] font-medium'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.05]'
                }`}
              >
                <Icon
                  size={12}
                  strokeWidth={1.75}
                  className={selected ? 'text-[var(--accent)] shrink-0' : 'opacity-70 shrink-0'}
                />
                <span>{PANEL_LABELS[pid]}</span>
                {closable && (
                  <button
                    type="button"
                    title={`Close ${PANEL_LABELS[pid]}`}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      closePanel(pid);
                    }}
                    className={`h-4 w-4 rounded flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar)] transition-opacity ${
                      selected ? 'opacity-65 hover:opacity-100' : 'opacity-0 group-hover/ptab:opacity-100'
                    }`}
                  >
                    <X size={10} strokeWidth={1.75} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex items-center gap-1.5 min-w-0 text-xs font-medium text-[var(--foreground)]">
          <GripVertical
            size={11}
            strokeWidth={1.75}
            className="text-[var(--muted-foreground)] opacity-0 group-hover/pheader:opacity-60 transition-opacity shrink-0 -ml-0.5"
          />
          <SingleIcon size={13} strokeWidth={1.75} className="text-[var(--accent)] opacity-85 shrink-0" />
          <span className="tracking-[-0.01em] truncate">{PANEL_LABELS[targetId]}</span>
        </div>
      )}

      <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover/pheader:opacity-100 transition-opacity">
        {panelIds.length > 1 && maximizedPanel === null && (
          <button
            type="button"
            title={mode === 'tabs' ? 'Split Zone Panels' : 'Group Zone as Tabs'}
            onClick={(ev) => {
              ev.stopPropagation();
              toggleZoneMode(zone);
            }}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
          >
            <Columns2 size={12} strokeWidth={1.75} />
          </button>
        )}

        <button
          type="button"
          title={
            maximizedPanel === targetId
              ? `Restore ${PANEL_LABELS[targetId]}`
              : `Expand ${PANEL_LABELS[targetId]}`
          }
          onClick={(ev) => {
            ev.stopPropagation();
            toggleMaximizePanel(targetId);
          }}
          className={`h-6 w-6 rounded-md flex items-center justify-center transition-colors ${
            maximizedPanel === targetId
              ? 'bg-[var(--card)] text-[var(--accent)]'
              : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]'
          }`}
        >
          {maximizedPanel === targetId ? (
            <Minimize2 size={12} strokeWidth={1.75} />
          ) : (
            <Maximize2 size={12} strokeWidth={1.75} />
          )}
        </button>

        <button
          ref={moveBtnRef}
          type="button"
          title={`Move ${PANEL_LABELS[targetId]} to Zone`}
          onClick={(ev) => {
            ev.stopPropagation();
            setMoveOpen((o) => !o);
          }}
          className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
        >
          <LayoutGrid size={12} strokeWidth={1.75} />
        </button>

        {!isMultiTabs && !isPermanentCanvas && (
          <button
            type="button"
            title={`Close ${PANEL_LABELS[targetId]}`}
            onClick={(ev) => {
              ev.stopPropagation();
              closePanel(targetId);
            }}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
          >
            <X size={12} strokeWidth={1.75} />
          </button>
        )}
      </div>

      <ZonePickerPopover
        open={moveOpen}
        anchorRef={moveBtnRef}
        currentZone={zone}
        panelId={targetId}
        onClose={() => setMoveOpen(false)}
        onSelect={(nextZone) => movePanelToZone(targetId, nextZone)}
      />
    </div>
  );
}

function DockSlot({
  zone,
  panelIds,
  renderPanel,
  maximizedPanel,
  style,
}: {
  zone: ZoneId;
  panelIds: PanelId[];
  renderPanel: (id: PanelId) => ReactNode;
  maximizedPanel: PanelId | null;
  style?: CSSProperties;
}) {
  const activeTab = useLayoutStore((s) => s.activeZoneTab[zone]);
  const mode = useLayoutStore((s) => s.zoneMode[zone] ?? 'tabs');

  if (panelIds.length === 0) return null;
  const maxHere = maximizedPanel && panelIds.includes(maximizedPanel) ? maximizedPanel : null;
  const activeId =
    maxHere ?? (activeTab && panelIds.includes(activeTab) ? activeTab : panelIds[0]);

  const depthClass =
    zone === 'right'
      ? 'shadow-[-6px_0_18px_-6px_rgba(0,1,10,0.52)] z-[2]'
      : zone === 'left'
        ? 'shadow-[6px_0_18px_-6px_rgba(0,1,10,0.52)] z-[2]'
        : zone === 'bottom'
          ? 'shadow-[0_-6px_18px_-6px_rgba(0,1,10,0.52)] z-[1]'
          : '';

  if (mode === 'split' && panelIds.length > 1 && !maxHere) {
    return (
      <section
        data-dock-zone={zone}
        style={style}
        className={`panel-cq flex flex-col min-w-0 min-h-0 overflow-hidden animate-panel-in ${depthClass}`}
      >
        {panelIds.map((pid) => (
          <div
            key={pid}
            className="flex-1 min-h-0 min-w-0 flex flex-col glass-dock-pane overflow-hidden"
          >
            <PanelHeader
              zone={zone}
              panelIds={panelIds}
              activeId={pid}
              singlePanelId={pid}
            />
            <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
              {renderPanel(pid)}
            </div>
          </div>
        ))}
      </section>
    );
  }

  return (
    <section
      data-dock-zone={zone}
      style={style}
      className={`panel-cq relative flex flex-col min-w-0 min-h-0 glass-dock-pane overflow-hidden animate-panel-in ${depthClass}`}
    >
      <PanelHeader
        zone={zone}
        panelIds={panelIds}
        activeId={activeId}
        singlePanelId={maxHere ?? undefined}
      />
      {panelIds.map((pid) => (
        <div
          key={pid}
          className={
            pid === activeId
              ? 'flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden'
              : 'hidden'
          }
        >
          {renderPanel(pid)}
        </div>
      ))}
    </section>
  );
}

export function DockWorkspace({ renderPanel, onOpenSettings }: DockWorkspaceProps) {
  const panels = useLayoutStore((s) => s.panels);
  const colWeights = useLayoutStore((s) => s.colWeights);
  const rowWeights = useLayoutStore((s) => s.rowWeights);
  const setColWeights = useLayoutStore((s) => s.setColWeights);
  const setRowWeights = useLayoutStore((s) => s.setRowWeights);
  const resetGridWeights = useLayoutStore((s) => s.resetGridWeights);
  const draggingPanel = useLayoutStore((s) => s.draggingPanel);
  const resizingSash = useLayoutStore((s) => s.resizingSash);
  const maximizedPanel = useLayoutStore((s) => s.maximizedPanel);
  const workspaceDrawerOpen = useLayoutStore((s) => s.workspaceDrawerOpen);
  const togglePanel = useLayoutStore((s) => s.togglePanel);
  const movePanelToZone = useLayoutStore((s) => s.movePanelToZone);

  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [hoverZone, setHoverZone] = useState<ZoneId | null>(null);
  const zoneDropRefs = useRef<Partial<Record<ZoneId, HTMLDivElement | null>>>({});
  const gridContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const resolveZoneAt = (x: number, y: number): ZoneId | null => {
      for (const zone of DOCK_ZONES) {
        const el = zoneDropRefs.current[zone];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          return zone;
        }
      }
      return null;
    };

    const onDragEvent = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          active: boolean;
          panelId: PanelId;
          x: number;
          y: number;
          commit: boolean;
        }>
      ).detail;
      if (!detail) return;
      if (detail.active) {
        setDragPos({ x: detail.x, y: detail.y });
        setHoverZone(resolveZoneAt(detail.x, detail.y));
      } else {
        const hit = detail.commit ? resolveZoneAt(detail.x, detail.y) : null;
        if (hit) {
          movePanelToZone(detail.panelId, hit);
        }
        setDragPos(null);
        setHoverZone(null);
      }
    };

    window.addEventListener('axonweft-panel-drag', onDragEvent);
    return () => window.removeEventListener('axonweft-panel-drag', onDragEvent);
  }, [movePanelToZone]);

  const zonePanels: Record<ZoneId, PanelId[]> = {
    left: [],
    center: [],
    bottom: [],
    right: [],
  };

  for (const id of CORE_PANEL_ORDER) {
    const p = panels[id];
    if (!p?.open) continue;
    zonePanels[p.zone].push(id);
  }
  /* Guarantee Canvas always renders even if external state attempted to close it. */
  if (
    !zonePanels.left.includes('canvas') &&
    !zonePanels.center.includes('canvas') &&
    !zonePanels.bottom.includes('canvas') &&
    !zonePanels.right.includes('canvas')
  ) {
    zonePanels[panels.canvas.zone].unshift('canvas');
  }

  const activeMaximized =
    maximizedPanel && panels[maximizedPanel]?.open ? maximizedPanel : null;

  const hasLeft = zonePanels.left.length > 0;
  const hasCenter = zonePanels.center.length > 0;
  const hasBottom = zonePanels.bottom.length > 0;
  const hasMiddle = hasCenter || hasBottom;
  const hasRight = zonePanels.right.length > 0;
  const hasMiddleSplit = hasCenter && hasBottom && !activeMaximized;

  const activeColKeys: ColTrackKey[] = [];
  if (hasLeft) activeColKeys.push('left');
  if (hasMiddle) activeColKeys.push('middle');
  if (hasRight) activeColKeys.push('right');

  const activeColWeightSum =
    activeColKeys.reduce((acc, k) => acc + colWeights[colWeightIndex(k)], 0) || 1;
  const colPcts = activeColKeys.map(
    (k) => (colWeights[colWeightIndex(k)] / activeColWeightSum) * 100
  );

  /*
      Normalize CSS Grid tracks so single-column/row states always receive 1fr
      (100%) and multi-track H-frame splits always fill 100% with minmax(0, ...).
  */
  const gridTemplateColumns =
    activeMaximized || activeColKeys.length <= 1
      ? '1fr'
      : activeColKeys
          .map((k) => {
            const fr = (colWeights[colWeightIndex(k)] / activeColWeightSum) * activeColKeys.length;
            return `minmax(0, ${fr.toFixed(4)}fr)`;
          })
          .join(' ');

  const rowSum = rowWeights[0] + rowWeights[1] || 2;
  const centerRowPct = (rowWeights[0] / rowSum) * 100;
  const gridTemplateRows =
    activeMaximized || !hasMiddleSplit
      ? '1fr'
      : `minmax(0, ${((rowWeights[0] / rowSum) * 2).toFixed(4)}fr) minmax(0, ${((rowWeights[1] / rowSum) * 2).toFixed(4)}fr)`;

  const startColBoundaryResize = (boundaryIdx: number, startX: number) => {
    const container = gridContainerRef.current;
    if (!container) return;
    const width = container.getBoundingClientRect().width;
    if (width <= 0) return;
    const keyA = activeColKeys[boundaryIdx];
    const keyB = activeColKeys[boundaryIdx + 1];
    if (!keyA || !keyB) return;

    const idxA = colWeightIndex(keyA);
    const idxB = colWeightIndex(keyB);
    const startWeights: ColWeights3 = [...colWeights];
    const pairSum = startWeights[idxA] + startWeights[idxB];
    const minW = Math.min(pairSum * 0.45, activeColWeightSum * 0.14);

    useLayoutStore.getState().setResizingSash(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (ev: MouseEvent) => {
      const deltaWeight = ((ev.clientX - startX) / width) * activeColWeightSum;
      const nextA = Math.max(minW, Math.min(pairSum - minW, startWeights[idxA] + deltaWeight));
      const nextCols: ColWeights3 = [...startWeights];
      nextCols[idxA] = nextA;
      nextCols[idxB] = pairSum - nextA;
      setColWeights(nextCols);
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      useLayoutStore.getState().setResizingSash(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const startMiddleRowResize = (startY: number) => {
    const container = gridContainerRef.current;
    if (!container) return;
    const height = container.getBoundingClientRect().height;
    if (height <= 0) return;
    const total = rowWeights[0] + rowWeights[1];
    const startW0 = rowWeights[0];
    useLayoutStore.getState().setResizingSash(true);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    const onMove = (ev: MouseEvent) => {
      const deltaWeight = ((ev.clientY - startY) / height) * total;
      const next0 = Math.max(total * 0.2, Math.min(total * 0.82, startW0 + deltaWeight));
      setRowWeights([next0, total - next0]);
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      useLayoutStore.getState().setResizingSash(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const renderedSlots: { zone: ZoneId; panelIds: PanelId[]; style: CSSProperties }[] = [];
  if (activeMaximized) {
    const mz = panels[activeMaximized].zone;
    renderedSlots.push({
      zone: mz,
      panelIds: zonePanels[mz],
      style: { gridColumn: '1 / -1', gridRow: '1 / -1' },
    });
  } else {
    if (hasLeft) {
      renderedSlots.push({
        zone: 'left',
        panelIds: zonePanels.left,
        style: { gridColumn: '1 / 2', gridRow: '1 / -1' },
      });
    }
    if (hasMiddle) {
      const midCol = activeColKeys.indexOf('middle') + 1;
      if (hasCenter) {
        renderedSlots.push({
          zone: 'center',
          panelIds: zonePanels.center,
          style: {
            gridColumn: `${midCol} / ${midCol + 1}`,
            gridRow: hasMiddleSplit ? '1 / 2' : '1 / -1',
          },
        });
      }
      if (hasBottom) {
        renderedSlots.push({
          zone: 'bottom',
          panelIds: zonePanels.bottom,
          style: {
            gridColumn: `${midCol} / ${midCol + 1}`,
            gridRow: hasMiddleSplit ? '2 / 3' : '1 / -1',
          },
        });
      }
    }
    if (hasRight) {
      const rightCol = activeColKeys.indexOf('right') + 1;
      renderedSlots.push({
        zone: 'right',
        panelIds: zonePanels.right,
        style: { gridColumn: `${rightCol} / ${rightCol + 1}`, gridRow: '1 / -1' },
      });
    }
  }

  const verticalSashPcts: { boundaryIdx: number; leftPct: number }[] = [];
  if (!activeMaximized && activeColKeys.length > 1) {
    let runningPct = 0;
    for (let i = 0; i < activeColKeys.length - 1; i++) {
      runningPct += colPcts[i];
      verticalSashPcts.push({ boundaryIdx: i, leftPct: runningPct });
    }
  }

  const midTrackIdx = activeColKeys.indexOf('middle');
  const middleLeftPct =
    midTrackIdx > 0 ? colPcts.slice(0, midTrackIdx).reduce((a, b) => a + b, 0) : 0;
  const middleWidthPct =
    midTrackIdx >= 0 ? (activeColKeys.length === 1 ? 100 : colPcts[midTrackIdx]) : 100;

  const DragIcon = draggingPanel ? PANEL_ICON_MAP[draggingPanel] : null;

  return (
    <div className="relative flex-1 min-h-0 flex flex-row overflow-hidden glass-stage">
      {/* 48px Left Activity Rail (Canvas is permanent and omitted from toggle rail) */}
      <aside className="w-[48px] shrink-0 py-2 flex flex-col items-center justify-between gap-2 glass-dock-pane z-[5] shadow-[4px_0_14px_-6px_rgba(0,1,10,0.48)] select-none">
        <div className="flex flex-col items-center gap-1.5 w-full px-1.5 overflow-y-auto hairline-scroll">
          {SIDEBAR_PANEL_ORDER.map((pid) => {
            const Icon = PANEL_ICON_MAP[pid];
            const isOpen = Boolean(panels[pid]?.open);
            return (
              <button
                key={pid}
                type="button"
                title={`${isOpen ? 'Hide' : 'Open'} ${PANEL_LABELS[pid]}`}
                aria-label={PANEL_LABELS[pid]}
                onClick={() => togglePanel(pid)}
                className={`rail-tile-motion h-9 w-9 rounded-[var(--radius-sm)] flex items-center justify-center transition-all ${
                  isOpen
                    ? 'glass-neu-tile-active text-[var(--accent)]'
                    : 'glass-tile text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                <Icon size={16} strokeWidth={1.75} />
              </button>
            );
          })}
        </div>

        <div className="flex flex-col items-center gap-1.5 w-full px-1.5 pt-1 shrink-0">
          <ActivityUpdateButton />
          <button
            type="button"
            title="Settings (Ctrl+,)"
            aria-label="Settings"
            onClick={() => onOpenSettings?.()}
            className="rail-tile-motion h-9 w-9 rounded-[var(--radius-sm)] glass-tile flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-all"
          >
            <Settings size={16} strokeWidth={1.75} />
          </button>
        </div>
      </aside>

      {/* Portaled Full-Height Floating Workspace Drawer Overlay */}
      {workspaceDrawerOpen && <WorkspaceDrawer />}

      {/* 4-Zone H-Frame Dock Stage: Full-Height Left | Center over Bottom | Full-Height Right */}
      <main
        ref={gridContainerRef}
        style={{
          gridTemplateColumns,
          gridTemplateRows,
        }}
        className={`relative flex-1 min-w-0 min-h-0 grid gap-0 overflow-hidden bg-transparent ${
          resizingSash ? '' : 'dock-track-glide'
        }`}
      >
        {renderedSlots.map((slot) => (
          <DockSlot
            key={slot.zone}
            zone={slot.zone}
            panelIds={slot.panelIds}
            renderPanel={renderPanel}
            maximizedPanel={activeMaximized}
            style={slot.style}
          />
        ))}

        {/* Full-Height Vertical Column Sashes */}
        {verticalSashPcts.map(({ boundaryIdx, leftPct }) => (
          <div
            key={`v-sash-${boundaryIdx}`}
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize column width (double-click to reset proportions)"
            style={{ left: `calc(${leftPct}% - 4px)`, top: 0, height: '100%' }}
            onMouseDown={(ev) => {
              ev.preventDefault();
              startColBoundaryResize(boundaryIdx, ev.clientX);
            }}
            onDoubleClick={resetGridWeights}
            className="grid-sash-v"
          />
        ))}

        {/* Middle-Column-Only Horizontal Sash (strictly between Left and Right columns) */}
        {hasMiddleSplit && (
          <div
            role="separator"
            aria-orientation="horizontal"
            title="Drag to resize center and bottom height (double-click to reset proportions)"
            style={{
              top: `calc(${centerRowPct}% - 4px)`,
              left: `${middleLeftPct}%`,
              width: `${middleWidthPct}%`,
            }}
            onMouseDown={(ev) => {
              ev.preventDefault();
              startMiddleRowResize(ev.clientY);
            }}
            onDoubleClick={resetGridWeights}
            className="grid-sash-h"
          />
        )}

        {/* H-Frame 4-Zone Drag-and-Drop Overlay (matches Left | Center/Bottom | Right) */}
        {draggingPanel && (
          <div className="absolute inset-0 z-40 bg-[var(--backdrop)] backdrop-blur-md p-3 grid grid-cols-[22%_1fr_24%] grid-rows-[66%_34%] gap-3 animate-backdrop-in">
            {DOCK_ZONES.map((zone) => {
              const active = hoverZone === zone;
              return (
                <div
                  key={zone}
                  ref={(el) => {
                    zoneDropRefs.current[zone] = el;
                  }}
                  className={`${H_FRAME_DROP_CLASSES[zone]} rounded-xl flex flex-col items-center justify-center gap-1 text-xs font-medium transition-all ${
                    active
                      ? 'glass-neu-tile-active text-[var(--foreground)] scale-[1.005]'
                      : 'glass-panel text-[var(--muted-foreground)]'
                  }`}
                >
                  <span>{ZONE_LABELS[zone]}</span>
                  {active && (
                    <span className="text-[11px] text-[var(--accent)]">
                      Drop {PANEL_LABELS[draggingPanel]} here
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {draggingPanel &&
          dragPos &&
          DragIcon &&
          createPortal(
            <div
              style={{ top: dragPos.y + 12, left: dragPos.x + 12 }}
              className="fixed z-[95] pointer-events-none px-3 py-1.5 rounded-lg glass-popover shadow-[0_0_24px_-6px_var(--accent)] flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]"
            >
              <DragIcon size={12} strokeWidth={1.75} className="text-[var(--accent)]" />
              <span>{PANEL_LABELS[draggingPanel]}</span>
            </div>,
            document.body
          )}
      </main>
    </div>
  );
}
