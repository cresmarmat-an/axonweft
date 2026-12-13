import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  Columns2,
  FileCode2,
  FilePenLine,
  FolderTree,
  Globe,
  GripVertical,
  History,
  LayoutPanelLeft,
  Maximize2,
  MessageSquare,
  Minimize2,
  Move,
  Network,
  SlidersHorizontal,
  Terminal,
  X,
} from 'lucide-react';
import {
  PANEL_LABELS,
  PANEL_ORDER,
  useLayoutStore,
} from '../../store/layoutStore';
import type { PanelId, ZoneId } from '../../types/domain';
import { PopoverMenu } from '../ui/PopoverMenu';

interface DockWorkspaceProps {
  renderPanel: (id: PanelId) => ReactNode;
}

const PANEL_ICON_MAP: Record<PanelId, typeof Network> = {
  canvas: Network,
  chat: MessageSquare,
  files: FolderTree,
  editor: FilePenLine,
  inspector: SlidersHorizontal,
  spec: FileCode2,
  runs: History,
  terminal: Terminal,
  browser: Globe,
};

const PANEL_SUB_BADGE: Partial<Record<PanelId, string>> = {
  canvas: 'graph.json',
  chat: 'chat.jsonl',
};

/*
    Pointer-driven drag-and-drop docking (immune to Tauri/WebView2 native file
    drag interception). Engages only after 6px of pointer movement so clicks on
    panel tabs and header buttons stay instantaneous.
*/
export function startPanelPointerDrag(
  ev: React.PointerEvent,
  panelId: PanelId
) {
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
  const zoneMode = useLayoutStore((s) => s.zoneMode[zone]);
  const maximizedPanel = useLayoutStore((s) => s.maximizedPanel);
  const setActiveTab = useLayoutStore((s) => s.setActiveTab);
  const toggleZoneMode = useLayoutStore((s) => s.toggleZoneMode);
  const toggleMaximizePanel = useLayoutStore((s) => s.toggleMaximizePanel);
  const closePanel = useLayoutStore((s) => s.closePanel);
  const movePanelToZone = useLayoutStore((s) => s.movePanelToZone);

  const [moveOpen, setMoveOpen] = useState(false);
  const moveBtnRef = useRef<HTMLButtonElement>(null);

  const isMultiTabs = !singlePanelId && panelIds.length > 1 && zoneMode === 'tabs';
  const targetId = singlePanelId ?? activeId;
  const SingleIcon = PANEL_ICON_MAP[targetId];
  const subBadge = PANEL_SUB_BADGE[targetId];

  return (
    <div
      onPointerDown={(ev) => {
        if (!isMultiTabs) startPanelPointerDrag(ev, targetId);
      }}
      className={`group/pheader h-[36px] shrink-0 px-2 bg-[var(--sidebar)] border-b border-[var(--border)] flex items-center justify-between gap-2 select-none ${
        !isMultiTabs ? 'cursor-grab active:cursor-grabbing' : ''
      }`}
    >
      {isMultiTabs ? (
        <div className="flex items-center gap-0.5 min-w-0 overflow-x-auto whitespace-nowrap hairline-scroll">
          {panelIds.map((pid) => {
            const Icon = PANEL_ICON_MAP[pid];
            const selected = pid === activeId;
            return (
              <div
                key={pid}
                onPointerDown={(ev) => startPanelPointerDrag(ev, pid)}
                onClick={() => setActiveTab(zone, pid)}
                title={`Click to focus, drag to dock ${PANEL_LABELS[pid]}`}
                className={`group/ptab h-7 pl-2 pr-1 rounded-md text-xs flex items-center gap-1.5 cursor-grab active:cursor-grabbing transition-colors shrink-0 ${
                  selected
                    ? 'bg-[var(--card)] text-[var(--foreground)] font-medium border border-[var(--border)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--background)]/70 border border-transparent'
                }`}
              >
                <Icon size={13} strokeWidth={1.75} className="opacity-85 shrink-0" />
                <span>{PANEL_LABELS[pid]}</span>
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
                  <X size={11} strokeWidth={1.75} />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex items-center gap-1.5 min-w-0 text-xs font-medium text-[var(--foreground)]">
          <GripVertical
            size={12}
            strokeWidth={1.75}
            className="text-[var(--muted-foreground)] opacity-20 group-hover/pheader:opacity-65 transition-opacity shrink-0"
          />
          <SingleIcon size={13} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
          <span className="tracking-[-0.01em] truncate">{PANEL_LABELS[targetId]}</span>
          {subBadge && (
            <span className="hidden xl:inline font-mono font-normal text-[var(--muted-foreground)] opacity-70 truncate">
              {subBadge}
            </span>
          )}
        </div>
      )}

      <div className="flex items-center gap-0.5 shrink-0">
        {panelIds.length > 1 && maximizedPanel === null && (
          <button
            type="button"
            title={zoneMode === 'tabs' ? 'Split Panels' : 'Group Zone as Tabs'}
            onClick={(ev) => {
              ev.stopPropagation();
              toggleZoneMode(zone);
            }}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
          >
            <Columns2 size={13} strokeWidth={1.75} />
          </button>
        )}

        <button
          type="button"
          title={
            maximizedPanel === targetId
              ? `Restore ${PANEL_LABELS[targetId]} Layout`
              : `Expand ${PANEL_LABELS[targetId]} Full-Width`
          }
          onClick={(ev) => {
            ev.stopPropagation();
            toggleMaximizePanel(targetId);
          }}
          className={`h-6 w-6 rounded-md flex items-center justify-center transition-colors ${
            maximizedPanel === targetId
              ? 'bg-[var(--card)] text-[var(--foreground)]'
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
          <Move size={13} strokeWidth={1.75} />
        </button>

        {!isMultiTabs && (
          <button
            type="button"
            title={`Close ${PANEL_LABELS[targetId]}`}
            onClick={(ev) => {
              ev.stopPropagation();
              closePanel(targetId);
            }}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)] transition-colors"
          >
            <X size={13} strokeWidth={1.75} />
          </button>
        )}
      </div>

      <PopoverMenu
        open={moveOpen}
        anchorRef={moveBtnRef}
        onClose={() => setMoveOpen(false)}
        minWidth={176}
        sections={[
          {
            title: 'Dock Panel To',
            items: (['left', 'center', 'right', 'bottom'] as ZoneId[]).map((z) => ({
              id: z,
              label:
                z === 'left'
                  ? 'Left Pane'
                  : z === 'center'
                    ? 'Center Stage'
                    : z === 'right'
                      ? 'Right Pane'
                      : 'Bottom Drawer',
              hint: z[0].toUpperCase(),
              active: zone === z,
              onSelect: () => movePanelToZone(targetId, z),
            })),
          },
        ]}
      />
    </div>
  );
}

function DockZone({
  zone,
  panelIds,
  renderPanel,
  style,
  className,
}: {
  zone: ZoneId;
  panelIds: PanelId[];
  renderPanel: (id: PanelId) => ReactNode;
  style?: React.CSSProperties;
  className?: string;
}) {
  const activeTab = useLayoutStore((s) => s.activeTab[zone]);
  const zoneMode = useLayoutStore((s) => s.zoneMode[zone]);

  if (panelIds.length === 0) return null;
  const activeId = activeTab && panelIds.includes(activeTab) ? activeTab : panelIds[0];

  if (zoneMode === 'split' && panelIds.length > 1) {
    return (
      <section
        style={style}
        className={`flex min-w-0 min-h-0 gap-1.5 ${
          zone === 'bottom' ? 'flex-row' : 'flex-col'
        } ${className ?? ''}`}
      >
        {panelIds.map((pid) => {
          const surfaceBg = pid === 'canvas' ? 'bg-[var(--content)]' : 'bg-[var(--sidebar)]';
          const usesOwnHeader = pid === 'canvas';
          return (
            <div
              key={pid}
              className={`flex-1 min-h-0 min-w-0 flex flex-col rounded-xl border border-[var(--card-border)] surface-panel overflow-hidden ${surfaceBg}`}
            >
              {!usesOwnHeader && (
                <PanelHeader
                  zone={zone}
                  panelIds={panelIds}
                  activeId={pid}
                  singlePanelId={pid}
                />
              )}
              <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
                {renderPanel(pid)}
              </div>
            </div>
          );
        })}
      </section>
    );
  }

  const hideChromeHeader = panelIds.length === 1 && activeId === 'canvas';
  const surfaceBg = activeId === 'canvas' ? 'bg-[var(--content)]' : 'bg-[var(--sidebar)]';

  return (
    <section
      style={style}
      className={`relative flex flex-col min-w-0 min-h-0 rounded-xl border border-[var(--card-border)] surface-panel overflow-hidden ${surfaceBg} ${
        className ?? ''
      }`}
    >
      {!hideChromeHeader && <PanelHeader zone={zone} panelIds={panelIds} activeId={activeId} />}
      <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
        {renderPanel(activeId)}
      </div>
    </section>
  );
}

export function DockWorkspace({ renderPanel }: DockWorkspaceProps) {
  const panels = useLayoutStore((s) => s.panels);
  const leftWidth = useLayoutStore((s) => s.leftWidth);
  const rightWidth = useLayoutStore((s) => s.rightWidth);
  const bottomHeight = useLayoutStore((s) => s.bottomHeight);
  const setLeftWidth = useLayoutStore((s) => s.setLeftWidth);
  const setRightWidth = useLayoutStore((s) => s.setRightWidth);
  const setBottomHeight = useLayoutStore((s) => s.setBottomHeight);
  const draggingPanel = useLayoutStore((s) => s.draggingPanel);
  const maximizedPanel = useLayoutStore((s) => s.maximizedPanel);
  const movePanelToZone = useLayoutStore((s) => s.movePanelToZone);
  const openPanel = useLayoutStore((s) => s.openPanel);
  const applyPreset = useLayoutStore((s) => s.applyPreset);

  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [hoverDropZone, setHoverDropZone] = useState<ZoneId | null>(null);
  const zoneRefs = useRef<Partial<Record<ZoneId, HTMLDivElement | null>>>({});

  useEffect(() => {
    const resolveZoneAt = (x: number, y: number): ZoneId | null => {
      const order: ZoneId[] = ['left', 'center', 'right', 'bottom'];
      for (const z of order) {
        const el = zoneRefs.current[z];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          return z;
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
        setHoverDropZone(resolveZoneAt(detail.x, detail.y));
      } else {
        const hit = detail.commit ? resolveZoneAt(detail.x, detail.y) : null;
        if (hit) {
          movePanelToZone(detail.panelId, hit);
        }
        setDragPos(null);
        setHoverDropZone(null);
      }
    };

    window.addEventListener('axonweft-panel-drag', onDragEvent);
    return () => window.removeEventListener('axonweft-panel-drag', onDragEvent);
  }, [movePanelToZone]);

  const leftPanels = PANEL_ORDER.filter((id) => panels[id]?.open && panels[id].zone === 'left');
  const centerPanels = PANEL_ORDER.filter((id) => panels[id]?.open && panels[id].zone === 'center');
  const rightPanels = PANEL_ORDER.filter((id) => panels[id]?.open && panels[id].zone === 'right');
  const bottomPanels = PANEL_ORDER.filter((id) => panels[id]?.open && panels[id].zone === 'bottom');

  const totalOpen =
    leftPanels.length + centerPanels.length + rightPanels.length + bottomPanels.length;

  const startHorizontalResize = (side: 'left' | 'right', startX: number) => {
    const startVal = side === 'left' ? leftWidth : rightWidth;
    useLayoutStore.getState().setResizingSash(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      if (side === 'left') setLeftWidth(startVal + dx);
      else setRightWidth(startVal - dx);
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

  const startBottomResize = (startY: number) => {
    const startVal = bottomHeight;
    useLayoutStore.getState().setResizingSash(true);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    const onMove = (ev: MouseEvent) => {
      setBottomHeight(startVal - (ev.clientY - startY));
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

  if (totalOpen === 0) {
    return (
      <div className="flex-1 min-h-0 flex items-center justify-center bg-[var(--background)] p-6">
        <div className="w-full max-w-sm rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] p-6 text-center space-y-3 surface-card-shadow">
          <LayoutPanelLeft size={20} strokeWidth={1.75} className="mx-auto text-[var(--muted-foreground)]" />
          <div className="text-xs font-medium text-[var(--foreground)]">All panels are closed</div>
          <p className="text-xs text-[var(--muted-foreground)]">
            Toggle any panel from the top bar or restore your default 3-column workspace.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => openPanel('canvas')}
              className="h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)]"
            >
              Open Canvas
            </button>
            <button
              type="button"
              onClick={() => openPanel('chat')}
              className="h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs text-[var(--foreground)]"
            >
              Open Chats
            </button>
            <button
              type="button"
              onClick={() => applyPreset('default')}
              className="h-8 px-3 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium hover:opacity-90"
            >
              Restore Default
            </button>
          </div>
        </div>
      </div>
    );
  }

  const DragIcon = draggingPanel ? PANEL_ICON_MAP[draggingPanel] : null;
  const activeMaximized =
    maximizedPanel && panels[maximizedPanel]?.open ? maximizedPanel : null;

  return (
    <main
      style={{ padding: 'var(--dock-pad, 6px)' }}
      className="relative flex-1 min-h-0 flex flex-row overflow-hidden bg-[var(--surface-well)]"
    >
      {activeMaximized ? (
        <DockZone
          zone={panels[activeMaximized].zone}
          panelIds={[activeMaximized]}
          renderPanel={renderPanel}
          className="flex-1"
        />
      ) : (
        <>
          {leftPanels.length > 0 && (
            <>
              <DockZone
                zone="left"
                panelIds={leftPanels}
                renderPanel={renderPanel}
                style={{ width: `${leftWidth}px` }}
                className="shrink-0"
              />
              <div
                className="sash-v"
                onMouseDown={(ev) => startHorizontalResize('left', ev.clientX)}
              />
            </>
          )}

          <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
            {centerPanels.length > 0 && (
              <DockZone
                zone="center"
                panelIds={centerPanels}
                renderPanel={renderPanel}
                className="flex-1"
              />
            )}

            {centerPanels.length > 0 && bottomPanels.length > 0 && (
              <div
                className="sash-h"
                onMouseDown={(ev) => startBottomResize(ev.clientY)}
              />
            )}

            {bottomPanels.length > 0 && (
              <DockZone
                zone="bottom"
                panelIds={bottomPanels}
                renderPanel={renderPanel}
                style={centerPanels.length > 0 ? { height: `${bottomHeight}px` } : undefined}
                className={centerPanels.length > 0 ? 'shrink-0' : 'flex-1'}
              />
            )}
          </div>

          {rightPanels.length > 0 && (
            <>
              <div
                className="sash-v"
                onMouseDown={(ev) => startHorizontalResize('right', ev.clientX)}
              />
              <DockZone
                zone="right"
                panelIds={rightPanels}
                renderPanel={renderPanel}
                style={{ width: `${rightWidth}px` }}
                className="shrink-0"
              />
            </>
          )}
        </>
      )}

      {draggingPanel && (
        <div className="absolute inset-0 z-40 bg-[var(--background)]/75 backdrop-blur-[1px] p-3 grid grid-cols-[220px_1fr_220px] grid-rows-[1fr_160px] gap-2.5">
          {(
            [
              { z: 'left', label: 'Dock Left Pane', cls: 'row-span-2' },
              { z: 'center', label: 'Dock Center Stage', cls: '' },
              { z: 'right', label: 'Dock Right Pane', cls: 'row-span-2' },
              { z: 'bottom', label: 'Dock Bottom Drawer', cls: '' },
            ] as { z: ZoneId; label: string; cls: string }[]
          ).map((target) => {
            const active = hoverDropZone === target.z;
            return (
              <div
                key={target.z}
                ref={(el) => {
                  zoneRefs.current[target.z] = el;
                }}
                className={`rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 text-xs font-medium transition-colors ${target.cls} ${
                  active
                    ? 'border-[var(--foreground)] bg-[var(--card)]/90 text-[var(--foreground)]'
                    : 'border-[var(--muted-foreground)]/50 bg-[var(--sidebar)]/80 text-[var(--muted-foreground)]'
                }`}
              >
                <span>{target.label}</span>
                {active && (
                  <span className="text-[11px] text-[var(--success)]">
                    Release to dock {PANEL_LABELS[draggingPanel]}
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
            className="fixed z-[95] pointer-events-none px-2.5 py-1.5 rounded-lg bg-[var(--card)] border border-[var(--foreground)]/60 surface-popover-shadow flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]"
          >
            <DragIcon size={12} strokeWidth={1.75} />
            <span>{PANEL_LABELS[draggingPanel]}</span>
          </div>,
          document.body
        )}
    </main>
  );
}
