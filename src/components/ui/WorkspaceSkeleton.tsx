import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  computeResponsiveDockLayout,
  type ResponsiveDockLayout,
  type ResponsiveDockSlot,
} from '../../lib/dockLayout';
import {
  SIDEBAR_PANEL_ORDER,
  useLayoutStore,
  type ColWeights3,
  type PanelPlacement,
  type RowWeights2,
} from '../../store/layoutStore';
import type { PanelId, ZoneId } from '../../types/domain';

export type DockSkeletonSlot = ResponsiveDockSlot;
export type DockSkeletonLayout = ResponsiveDockLayout;

export function computeDockSkeletonLayout(params: {
  panels: Record<PanelId, PanelPlacement>;
  activeZoneTab: Record<ZoneId, PanelId | null>;
  colWeights: ColWeights3;
  rowWeights: RowWeights2;
  maximizedPanel: PanelId | null;
  focusedPanel?: PanelId | null;
  stageWidth?: number;
  stageHeight?: number;
}): DockSkeletonLayout {
  return computeResponsiveDockLayout(params);
}

export function ShimmerBlock({
  className = '',
  subtle = false,
  style,
}: {
  className?: string;
  subtle?: boolean;
  style?: CSSProperties;
}) {
  return (
    <div
      aria-hidden="true"
      style={style}
      className={`skeleton-shimmer ${subtle ? 'skeleton-shimmer-subtle' : ''} rounded-[var(--radius-sm)] ${className}`}
    />
  );
}

const CODE_LINE_WIDTHS = [36, 58, 44, 76, 62, 28, 70, 84, 52, 66, 38, 74, 48, 60];

export function EditorContentSkeleton({ binary = false }: { binary?: boolean }) {
  if (binary) {
    return (
      <div
        data-skeleton="editor-media"
        aria-busy="true"
        className="flex-1 min-h-0 flex flex-col items-center justify-center p-6 gap-4 overflow-hidden"
      >
        <ShimmerBlock
          subtle
          className="w-full max-w-[440px] h-[220px] rounded-[var(--radius-md)] shadow-[var(--shadow-card)]"
        />
        <div className="flex items-center gap-2 max-w-full overflow-hidden">
          <ShimmerBlock className="h-3 w-32" />
          <ShimmerBlock className="h-3 w-16" />
        </div>
      </div>
    );
  }

  return (
    <div
      data-skeleton="editor-code"
      aria-busy="true"
      className="flex-1 min-h-0 flex overflow-hidden p-2.5 gap-3"
    >
      <div className="w-10 flex flex-col items-end gap-2.5 pt-0.5 shrink-0">
        {CODE_LINE_WIDTHS.map((_, idx) => (
          <ShimmerBlock key={idx} subtle className="h-3 w-5" />
        ))}
      </div>
      <div className="flex-1 min-w-0 flex flex-col gap-2.5 pt-0.5 overflow-hidden">
        {CODE_LINE_WIDTHS.map((pct, idx) => (
          <ShimmerBlock
            key={idx}
            className="h-3 max-w-full"
            style={{
              width: `${pct}%`,
              marginLeft: idx % 4 === 1 || idx % 4 === 2 ? '12px' : '0px',
            }}
          />
        ))}
      </div>
    </div>
  );
}

function CanvasPanelSkeleton() {
  return (
    <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Sub-toolbar */}
      <div className="h-9 px-3 flex items-center justify-between gap-2 shrink-0 overflow-hidden">
        <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
          <ShimmerBlock className="h-6 w-6 shrink-0" />
          <ShimmerBlock className="h-3.5 w-24 max-w-[60%]" />
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <ShimmerBlock className="cq-canvas-wide h-6 w-14" />
          <ShimmerBlock className="h-6 w-14" />
          <ShimmerBlock className="h-6 w-6" />
        </div>
      </div>

      {/* Container-responsive DAG node cards stage with clean spacing */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-black/[0.16]">
        <div className="relative flex-1 min-h-0 overflow-hidden flex items-center justify-center p-4">
          <div className="w-full max-w-[740px] cq-skeleton-cards">
            <div className="flex flex-col gap-4 min-w-0">
              <div
                data-skeleton-card="true"
                className="p-3 rounded-[var(--radius-md)] glass-card shadow-[var(--shadow-elevated)] space-y-2.5 min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <ShimmerBlock className="h-3.5 w-[55%]" />
                  <ShimmerBlock className="h-4 w-10 shrink-0" />
                </div>
                <ShimmerBlock subtle className="h-2.5 w-full" />
                <ShimmerBlock subtle className="h-2.5 w-4/5" />
                <div className="pt-1 flex items-center justify-between gap-2">
                  <ShimmerBlock className="h-4 w-[42%]" />
                  <ShimmerBlock className="h-2 w-2 rounded-full shrink-0" />
                </div>
              </div>

              <div
                data-skeleton-card="true"
                className="cq-skeleton-card-3 p-3 rounded-[var(--radius-md)] glass-card shadow-[var(--shadow-card)] space-y-2.5 min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <ShimmerBlock className="h-3.5 w-[50%]" />
                  <ShimmerBlock className="h-4 w-10 shrink-0" />
                </div>
                <ShimmerBlock subtle className="h-2.5 w-full" />
                <ShimmerBlock subtle className="h-2.5 w-3/4" />
                <div className="pt-1 flex items-center justify-between gap-2">
                  <ShimmerBlock className="h-4 w-[38%]" />
                  <ShimmerBlock className="h-2 w-2 rounded-full shrink-0" />
                </div>
              </div>
            </div>

            <div className="cq-skeleton-card-2 flex-col min-w-0">
              <div
                data-skeleton-card="true"
                className="p-3.5 rounded-[var(--radius-md)] glass-card shadow-[var(--shadow-card)] space-y-2.5 min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <ShimmerBlock className="h-3.5 w-[58%]" />
                  <ShimmerBlock className="h-4 w-10 shrink-0" />
                </div>
                <ShimmerBlock subtle className="h-2.5 w-full" />
                <ShimmerBlock subtle className="h-2.5 w-3/4" />
                <div className="pt-1 flex items-center justify-between gap-2">
                  <ShimmerBlock className="h-4 w-[38%]" />
                  <ShimmerBlock className="h-2 w-2 rounded-full shrink-0" />
                </div>
              </div>
            </div>

            <div
              data-skeleton-card="true"
              className="cq-skeleton-card-3 p-3 rounded-[var(--radius-md)] glass-card shadow-[var(--shadow-card)] space-y-2.5 min-w-0"
            >
              <div className="flex items-center justify-between gap-2">
                <ShimmerBlock className="h-3.5 w-[52%]" />
                <ShimmerBlock className="h-4 w-10 shrink-0" />
              </div>
              <ShimmerBlock subtle className="h-2.5 w-full" />
              <ShimmerBlock subtle className="h-2.5 w-2/3" />
              <div className="pt-1 flex items-center justify-between gap-2">
                <ShimmerBlock className="h-2 w-2 rounded-full shrink-0" />
                <ShimmerBlock className="h-4 w-[40%]" />
              </div>
            </div>
          </div>
        </div>

        {/* Dedicated bottom zoom bar row so controls never overlap DAG cards */}
        <div className="px-3 pb-2.5 pt-1 flex items-center justify-start shrink-0">
          <div className="p-1 rounded-[var(--radius-md)] glass-pill flex items-center gap-1">
            <ShimmerBlock className="h-5 w-5" />
            <ShimmerBlock className="h-4 w-8" />
            <ShimmerBlock className="h-5 w-5" />
          </div>
        </div>
      </div>
    </div>
  );
}

function ChatPanelSkeleton() {
  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Centered session title bar */}
      <div className="h-9 px-3 flex items-center justify-between gap-2 shrink-0 overflow-hidden">
        <ShimmerBlock className="h-6 w-6 shrink-0" />
        <ShimmerBlock className="h-3.5 w-28 max-w-[50%]" />
        <ShimmerBlock className="h-6 w-6 shrink-0" />
      </div>

      {/* Fluid conversation feed */}
      <div className="flex-1 min-h-0 px-3 py-3 space-y-3.5 overflow-hidden">
        <div className="flex justify-end">
          <div className="w-[72%] min-w-0 p-3 rounded-[var(--radius-md)] glass-well space-y-2">
            <ShimmerBlock className="h-3 w-full" />
            <ShimmerBlock className="h-3 w-3/4" />
          </div>
        </div>

        <div className="space-y-2.5 min-w-0">
          <div className="flex items-center gap-2 overflow-hidden">
            <ShimmerBlock className="h-4 w-[34%] max-w-[112px]" />
            <ShimmerBlock subtle className="h-4 w-[24%] max-w-[80px]" />
          </div>
          <div className="p-3 rounded-[var(--radius-md)] glass-card space-y-2">
            <ShimmerBlock className="h-3 w-5/6" />
            <ShimmerBlock subtle className="h-3 w-full" />
            <ShimmerBlock subtle className="h-3 w-2/3" />
          </div>
          <div className="flex items-center gap-1.5 overflow-hidden">
            <ShimmerBlock className="h-6 w-[36%] max-w-[96px]" />
            <ShimmerBlock className="h-6 w-[38%] max-w-[108px]" />
          </div>
        </div>

        <div className="p-3 rounded-[var(--radius-md)] glass-well space-y-2">
          <ShimmerBlock className="h-2.5 w-[35%] max-w-[96px]" />
          <ShimmerBlock subtle className="h-2.5 w-full" />
          <ShimmerBlock subtle className="h-2.5 w-4/5" />
        </div>
      </div>

      {/* Overflow-safe bottom composer dock */}
      <div className="p-3 pt-1 shrink-0">
        <div className="p-2.5 rounded-[var(--radius-md)] glass-well shadow-[var(--shadow-card)] space-y-3 overflow-hidden">
          <ShimmerBlock subtle className="h-3.5 w-2/3" />
          <div className="flex items-center justify-between gap-1.5 min-w-0 overflow-hidden">
            <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
              <ShimmerBlock className="h-6 w-7 shrink-0" />
              <ShimmerBlock className="h-6 flex-1 max-w-[96px] min-w-[36px]" />
              <ShimmerBlock className="cq-chat-label h-6 w-16 shrink-0" />
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <ShimmerBlock className="h-7 w-7 shrink-0" />
              <ShimmerBlock className="h-7 w-7 shrink-0" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const FILE_TREE_ROWS = [
  { indent: 0, w: 54 },
  { indent: 1, w: 68 },
  { indent: 1, w: 48 },
  { indent: 2, w: 72 },
  { indent: 2, w: 58 },
  { indent: 1, w: 62 },
  { indent: 0, w: 46 },
  { indent: 1, w: 76 },
  { indent: 1, w: 52 },
  { indent: 0, w: 60 },
];

function FilesPanelSkeleton() {
  return (
    <div className="flex-1 min-h-0 flex flex-col p-2.5 gap-2.5 overflow-hidden">
      <ShimmerBlock className="h-8 w-full rounded-[var(--radius-sm)]" />
      <div className="flex items-center gap-1.5 overflow-hidden">
        <ShimmerBlock className="h-6 w-14 shrink-0" />
        <ShimmerBlock subtle className="h-6 w-14 shrink-0" />
        <ShimmerBlock subtle className="h-6 w-14 shrink-0" />
      </div>
      <div className="flex-1 min-h-0 space-y-2 pt-1 overflow-hidden">
        {FILE_TREE_ROWS.map((row, idx) => (
          <div
            key={idx}
            style={{ paddingLeft: `${row.indent * 12 + 4}px` }}
            className="flex items-center gap-2 min-w-0 overflow-hidden"
          >
            <ShimmerBlock subtle className="h-3.5 w-3.5 shrink-0" />
            <ShimmerBlock className="h-3 min-w-0" style={{ width: `${row.w}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}

function MemoryPanelSkeleton() {
  return (
    <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
      <div className="h-9 px-3 flex items-center justify-between gap-2 shrink-0 overflow-hidden">
        <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
          <ShimmerBlock className="h-6 w-14 shrink-0" />
          <ShimmerBlock className="h-6 w-16 shrink-0" />
          <ShimmerBlock subtle className="cq-canvas-wide h-6 w-20 shrink-0" />
        </div>
        <ShimmerBlock className="h-6 w-14 shrink-0" />
      </div>
      <div className="relative flex-1 min-h-0 overflow-hidden bg-black/[0.2] flex items-center justify-center p-5">
        <div className="w-full max-w-[540px] cq-skeleton-cards">
          <div className="cq-skeleton-card-3 min-w-0 space-y-5">
            <ShimmerBlock subtle className="h-14 w-full rounded-[var(--radius-sm)]" />
            <ShimmerBlock subtle className="h-14 w-full rounded-[var(--radius-sm)]" />
          </div>
          <div
            data-skeleton-card="true"
            className="min-w-0 p-3 rounded-[var(--radius-md)] glass-card shadow-[var(--shadow-elevated)] space-y-2"
          >
            <ShimmerBlock className="h-4 w-24" />
            <ShimmerBlock subtle className="h-2.5 w-full" />
            <ShimmerBlock subtle className="h-2.5 w-2/3" />
          </div>
          <div className="cq-skeleton-card-2 min-w-0 flex-col gap-5">
            <ShimmerBlock subtle className="h-14 w-full rounded-[var(--radius-sm)]" />
            <ShimmerBlock subtle className="h-14 w-full rounded-[var(--radius-sm)]" />
          </div>
        </div>
      </div>
    </div>
  );
}

const TERMINAL_LINE_WIDTHS = [42, 68, 56, 78, 34, 62, 48];

function TerminalPanelSkeleton() {
  return (
    <div className="flex-1 min-h-0 flex flex-col p-2.5 gap-2.5 overflow-hidden bg-black/[0.22]">
      <div className="flex items-center justify-between gap-2 shrink-0 overflow-hidden">
        <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
          <ShimmerBlock className="h-6 w-20 shrink-0" />
          <ShimmerBlock subtle className="h-6 w-6 shrink-0" />
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <ShimmerBlock subtle className="cq-canvas-wide h-6 w-14" />
          <ShimmerBlock subtle className="h-6 w-16" />
        </div>
      </div>
      <div className="flex-1 min-h-0 space-y-2 pt-1 overflow-hidden">
        {TERMINAL_LINE_WIDTHS.map((pct, idx) => (
          <div key={idx} className="flex items-center gap-2 min-w-0 overflow-hidden">
            <ShimmerBlock className="h-2.5 w-3 shrink-0" />
            <ShimmerBlock subtle={idx % 2 === 1} className="h-2.5 min-w-0" style={{ width: `${pct}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}

function GenericPanelSkeleton() {
  return (
    <div className="flex-1 min-h-0 p-3.5 space-y-3 overflow-hidden">
      <div className="flex items-center justify-between gap-2 overflow-hidden">
        <ShimmerBlock className="h-4 w-28 max-w-[55%]" />
        <ShimmerBlock className="h-6 w-16 shrink-0" />
      </div>
      <div className="cq-two-col">
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className="p-3 rounded-[var(--radius-md)] glass-card space-y-2 min-w-0">
            <ShimmerBlock className="h-3.5 w-2/3" />
            <ShimmerBlock subtle className="h-2.5 w-full" />
            <ShimmerBlock subtle className="h-2.5 w-4/5" />
          </div>
        ))}
      </div>
    </div>
  );
}

function PanelBodySkeleton({ panelId }: { panelId: PanelId }) {
  switch (panelId) {
    case 'canvas':
      return <CanvasPanelSkeleton />;
    case 'chat':
      return <ChatPanelSkeleton />;
    case 'files':
      return <FilesPanelSkeleton />;
    case 'editor':
      return (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="h-8 px-2.5 flex items-center gap-1.5 shrink-0 overflow-hidden">
            <ShimmerBlock className="h-6 w-24 shrink-0" />
            <ShimmerBlock subtle className="h-6 w-20 shrink-0" />
          </div>
          <EditorContentSkeleton />
        </div>
      );
    case 'memory':
      return <MemoryPanelSkeleton />;
    case 'terminal':
      return <TerminalPanelSkeleton />;
    default:
      return <GenericPanelSkeleton />;
  }
}

export function StartScreenSkeleton() {
  return (
    <main
      data-skeleton="start"
      aria-busy="true"
      className="relative flex-1 min-h-0 flex flex-col items-center px-6 sm:px-10 py-6 overflow-hidden select-none"
    >
      <div className="relative z-10 w-full max-w-[820px] my-auto flex flex-col gap-7 animate-panel-in">
        {/* Centered floating emblem skeleton */}
        <div className="flex flex-col items-center gap-2.5">
          <div className="relative flex items-center justify-center">
            <span
              aria-hidden="true"
              style={{
                background:
                  'radial-gradient(circle, color-mix(in srgb, var(--accent) 34%, transparent) 0%, color-mix(in srgb, var(--ambient-2) 20%, transparent) 44%, transparent 74%)',
              }}
              className="absolute -inset-10 rounded-full blur-2xl pointer-events-none"
            />
            <ShimmerBlock className="h-14 w-14 rounded-2xl shadow-[var(--shadow-elevated)]" />
          </div>
          <div className="flex flex-col items-center gap-1.5">
            <ShimmerBlock className="h-5 w-24" />
            <ShimmerBlock subtle className="h-3.5 w-14" />
          </div>
        </div>

        {/* Balanced 2-column open-air skeleton */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5 items-start">
          <div className="space-y-6 min-w-0">
            <div className="space-y-1.5">
              <ShimmerBlock subtle className="h-3 w-12 ml-3 mb-2" />
              {[124, 172, 86].map((w, idx) => (
                <div
                  key={idx}
                  className="px-3 py-2.5 rounded-[var(--radius-md)] bg-white/[0.024] flex items-center justify-between gap-3 overflow-hidden"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1 overflow-hidden">
                    <ShimmerBlock className="h-4 w-4 shrink-0" />
                    <ShimmerBlock className="h-3.5 max-w-full" style={{ width: `${w}px` }} />
                  </div>
                  <ShimmerBlock subtle className="h-5 w-14 shrink-0" />
                </div>
              ))}
            </div>

            <div className="space-y-1.5">
              <ShimmerBlock subtle className="h-3 w-24 ml-3 mb-2" />
              {[118, 96, 134, 106].map((w, idx) => (
                <div
                  key={idx}
                  className="px-3 py-2 rounded-[var(--radius-md)] bg-white/[0.02] flex items-center justify-between gap-4 overflow-hidden"
                >
                  <ShimmerBlock className="h-3.5 max-w-[55%]" style={{ width: `${w}px` }} />
                  <ShimmerBlock subtle className="h-3 w-24 max-w-[38%]" />
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 min-w-0">
            <div className="px-3 mb-2 flex items-center justify-between">
              <ShimmerBlock subtle className="h-3 w-20" />
              <ShimmerBlock subtle className="h-3 w-14" />
            </div>
            {[108, 122, 92, 114].map((w, idx) => (
              <div
                key={idx}
                className="px-3 py-2 rounded-[var(--radius-md)] bg-white/[0.024] flex items-center justify-between gap-4 overflow-hidden"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1 overflow-hidden">
                  <ShimmerBlock className="h-4 w-4 shrink-0" />
                  <ShimmerBlock className="h-3.5 max-w-full" style={{ width: `${w}px` }} />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <ShimmerBlock subtle className="h-3 w-16" />
                  <ShimmerBlock className="h-2 w-2 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}

export function WorkspaceSkeleton() {
  const panels = useLayoutStore((s) => s.panels);
  const activeZoneTab = useLayoutStore((s) => s.activeZoneTab);
  const colWeights = useLayoutStore((s) => s.colWeights);
  const rowWeights = useLayoutStore((s) => s.rowWeights);
  const maximizedPanel = useLayoutStore((s) => s.maximizedPanel);
  const focusedPanel = useLayoutStore((s) => s.focusedPanel);

  const gridRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>(() =>
    typeof window !== 'undefined'
      ? {
          width: Math.max(200, window.innerWidth - 48),
          height: Math.max(240, window.innerHeight - 64),
        }
      : { width: 1280, height: 800 }
  );

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize((prev) =>
          Math.abs(prev.width - rect.width) < 2 && Math.abs(prev.height - rect.height) < 2
            ? prev
            : { width: Math.round(rect.width), height: Math.round(rect.height) }
        );
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout = computeResponsiveDockLayout({
    panels,
    activeZoneTab,
    colWeights,
    rowWeights,
    maximizedPanel,
    focusedPanel,
    stageWidth: stageSize.width,
    stageHeight: stageSize.height,
  });

  return (
    <div
      data-skeleton="workspace"
      data-dock-mode={layout.mode}
      aria-busy="true"
      className="flex-1 min-h-0 flex flex-col overflow-hidden select-none"
    >
      <div className="relative flex-1 min-h-0 flex flex-row overflow-hidden glass-stage">
        {/* 48px Left Activity Rail Skeleton */}
        <aside className="w-[48px] shrink-0 py-2 flex flex-col items-center justify-between gap-2 glass-dock-pane z-[5] shadow-[4px_0_14px_-6px_rgba(0,1,10,0.48)] overflow-hidden">
          <div className="flex flex-col items-center gap-1.5 w-full px-1.5 overflow-y-auto no-scrollbar">
            {SIDEBAR_PANEL_ORDER.map((pid) => (
              <ShimmerBlock key={pid} className="h-9 w-9 shrink-0" />
            ))}
          </div>
          <div className="flex flex-col items-center gap-1.5 w-full px-1.5 pt-1 shrink-0">
            <ShimmerBlock className="h-9 w-9 shrink-0" />
            <ShimmerBlock className="h-9 w-9 shrink-0" />
          </div>
        </aside>

        {/* Responsive H-Frame Dock Grid Skeleton */}
        <main
          ref={gridRef}
          style={{
            gridTemplateColumns: layout.gridTemplateColumns,
            gridTemplateRows: layout.gridTemplateRows,
          }}
          className="relative flex-1 min-w-0 min-h-0 grid gap-0 overflow-hidden bg-transparent"
        >
          {layout.slots.map((slot) => (
            <section
              key={slot.key}
              data-skeleton-zone={slot.zone}
              data-skeleton-panel={slot.activePanel}
              style={slot.style}
              className="panel-cq min-w-0 min-h-0 flex flex-col overflow-hidden glass-dock-pane"
            >
              {/* 34px Panel Header Bar Skeleton */}
              <div className="h-[34px] px-2.5 shrink-0 flex items-center justify-between gap-2 bg-white/[0.018] overflow-hidden">
                <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                  {slot.panelIds.slice(0, 3).map((pid, idx) => (
                    <div
                      key={pid}
                      className={`h-6 px-2 rounded-[var(--radius-sm)] flex items-center gap-1.5 shrink-0 ${
                        idx === 0 ? 'glass-pill' : 'cq-canvas-wide'
                      }`}
                    >
                      <ShimmerBlock className="h-3 w-3 shrink-0" />
                      <ShimmerBlock className="h-3 w-12" />
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <ShimmerBlock subtle className="h-5 w-5" />
                  <ShimmerBlock subtle className="h-5 w-5" />
                </div>
              </div>

              <PanelBodySkeleton panelId={slot.activePanel} />
            </section>
          ))}
        </main>
      </div>

      {/* 26px StatusBar Skeleton (pure shimmer, zero text) */}
      <footer className="relative z-10 h-[26px] shrink-0 px-3 glass-footer shadow-[0_-3px_10px_-6px_rgba(0,2,12,0.46)] flex items-center justify-between gap-3 overflow-hidden">
        <div className="flex items-center gap-2.5 min-w-0 overflow-hidden">
          <ShimmerBlock className="h-3.5 w-14 shrink-0" />
          <ShimmerBlock subtle className="h-3 w-20 shrink-0" />
        </div>
        <div className="flex items-center gap-2 shrink-0 overflow-hidden">
          <ShimmerBlock className="hidden sm:block h-3.5 w-16" />
          <ShimmerBlock className="h-3.5 w-16" />
          <ShimmerBlock subtle className="h-3.5 w-10" />
        </div>
      </footer>
    </div>
  );
}
