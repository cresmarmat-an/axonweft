import type { CSSProperties } from 'react';
import {
  CORE_PANEL_ORDER,
  type ColWeights3,
  type PanelPlacement,
  type RowWeights2,
} from '../store/layoutStore';
import type { PanelId, ZoneId } from '../types/domain';

export type ResponsiveDockMode = 'full' | 'medium' | 'compact';

export interface ResponsiveDockSlot {
  key: string;
  zone: ZoneId;
  panelIds: PanelId[];
  activePanel: PanelId;
  forceTabs: boolean;
  style: CSSProperties;
}

export interface ResponsiveDockLayout {
  mode: ResponsiveDockMode;
  gridTemplateColumns: string;
  gridTemplateRows: string;
  slots: ResponsiveDockSlot[];
  verticalSashPcts: { boundaryIdx: number; leftPct: number }[];
  activeColKeys: ('left' | 'middle' | 'right')[];
  hasMiddleSplit: boolean;
  centerRowPct: number;
  middleLeftPct: number;
  middleWidthPct: number;
  visibleActivePanels: PanelId[];
}

type ColTrackKey = 'left' | 'middle' | 'right';

const COMPACT_STAGE_WIDTH = 560;
const MEDIUM_STAGE_WIDTH = 880;
const SHORT_STAGE_HEIGHT_FULL = 440;
const SHORT_STAGE_HEIGHT_MEDIUM = 460;

function colWeightIndex(key: ColTrackKey): 0 | 1 | 2 {
  if (key === 'left') return 0;
  if (key === 'middle') return 1;
  return 2;
}

function pickActiveFromList(
  ids: PanelId[],
  preferred: (PanelId | null | undefined)[]
): PanelId {
  for (const cand of preferred) {
    if (cand && ids.includes(cand)) return cand;
  }
  return ids[0] ?? 'canvas';
}

/*
    Normalize column shares while enforcing a minimum readable share per active
    column so dragging sashes or shrinking the window never crushes any panel
    into an unreadable narrow sliver.
*/
function computeSafeColumnFractions(
  weights: number[],
  stageWidth: number
): number[] {
  const n = weights.length;
  if (n <= 1) return [1];
  const rawSum = weights.reduce((a, b) => a + b, 0) || n;
  const shares = weights.map((w) => w / rawSum);
  if (stageWidth <= 0) return shares;

  const minShare = Math.min(1 / n - 0.02, Math.min(0.24, 190 / stageWidth));
  if (minShare <= 0) return shares;

  const clamped = shares.map((s) => Math.max(minShare, s));
  const clampedSum = clamped.reduce((a, b) => a + b, 0) || 1;
  return clamped.map((s) => s / clampedSum);
}

/*
    Single source of truth for responsive 4-zone H-frame dock layout shared by
    DockWorkspace and WorkspaceSkeleton. Adapts gracefully across full desktop
    (3 columns), medium split (2 columns), compact portrait (1 tabbed column),
    and vertically short windows without mutating the user's saved layout.
*/
export function computeResponsiveDockLayout(params: {
  panels: Record<PanelId, PanelPlacement>;
  activeZoneTab: Record<ZoneId, PanelId | null>;
  colWeights: ColWeights3;
  rowWeights: RowWeights2;
  maximizedPanel: PanelId | null;
  focusedPanel?: PanelId | null;
  stageWidth?: number;
  stageHeight?: number;
}): ResponsiveDockLayout {
  const {
    panels,
    activeZoneTab,
    colWeights,
    rowWeights,
    maximizedPanel,
    focusedPanel = null,
    stageWidth = 1280,
    stageHeight = 800,
  } = params;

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

  // Guarantee Canvas always renders even if external state attempted to close it
  if (
    !zonePanels.left.includes('canvas') &&
    !zonePanels.center.includes('canvas') &&
    !zonePanels.bottom.includes('canvas') &&
    !zonePanels.right.includes('canvas')
  ) {
    const canvasZone = panels.canvas?.zone ?? 'center';
    zonePanels[canvasZone].unshift('canvas');
  }

  const activeMaximized =
    maximizedPanel && panels[maximizedPanel]?.open ? maximizedPanel : null;

  if (activeMaximized) {
    const mz = panels[activeMaximized].zone;
    const ids = zonePanels[mz].length > 0 ? zonePanels[mz] : [activeMaximized];
    return {
      mode: 'full',
      gridTemplateColumns: 'minmax(0, 1fr)',
      gridTemplateRows: 'minmax(0, 1fr)',
      slots: [
        {
          key: `max:${mz}`,
          zone: mz,
          panelIds: ids,
          activePanel: activeMaximized,
          forceTabs: true,
          style: { gridColumn: '1 / -1', gridRow: '1 / -1' },
        },
      ],
      verticalSashPcts: [],
      activeColKeys: [],
      hasMiddleSplit: false,
      centerRowPct: 100,
      middleLeftPct: 0,
      middleWidthPct: 100,
      visibleActivePanels: [activeMaximized],
    };
  }

  const allOpenPanels: PanelId[] = [];
  for (const id of CORE_PANEL_ORDER) {
    if (id === 'canvas' || panels[id]?.open) {
      allOpenPanels.push(id);
    }
  }

  // Compact mode: narrow portrait / side-docked window -> single full-width tabbed stage
  if (stageWidth > 0 && stageWidth < COMPACT_STAGE_WIDTH) {
    const activePanel = pickActiveFromList(allOpenPanels, [
      focusedPanel,
      activeZoneTab.center,
      activeZoneTab.right,
      activeZoneTab.left,
      activeZoneTab.bottom,
      'canvas',
    ]);
    const activeZone = panels[activePanel]?.zone ?? 'center';
    return {
      mode: 'compact',
      gridTemplateColumns: 'minmax(0, 1fr)',
      gridTemplateRows: 'minmax(0, 1fr)',
      slots: [
        {
          key: 'compact:all',
          zone: activeZone,
          panelIds: allOpenPanels,
          activePanel,
          forceTabs: true,
          style: { gridColumn: '1 / -1', gridRow: '1 / -1' },
        },
      ],
      verticalSashPcts: [],
      activeColKeys: [],
      hasMiddleSplit: false,
      centerRowPct: 100,
      middleLeftPct: 0,
      middleWidthPct: 100,
      visibleActivePanels: [activePanel],
    };
  }

  const hasLeft = zonePanels.left.length > 0;
  const hasCenter = zonePanels.center.length > 0;
  const hasBottom = zonePanels.bottom.length > 0;
  const hasMiddle = hasCenter || hasBottom;
  const hasRight = zonePanels.right.length > 0;

  // Medium mode: fold 3 side-by-side columns into 2 spacious columns without mutating saved layout
  if (
    stageWidth > 0 &&
    stageWidth < MEDIUM_STAGE_WIDTH &&
    hasLeft &&
    hasMiddle &&
    hasRight
  ) {
    const mergeBottomIntoCenter =
      hasCenter && hasBottom && stageHeight > 0 && stageHeight < SHORT_STAGE_HEIGHT_MEDIUM;
    const hasSplit = hasCenter && hasBottom && !mergeBottomIntoCenter;

    const mainWeight = colWeights[1];
    const sideWeight = Math.max(0.5, (colWeights[0] + colWeights[2]) * 0.68);
    const totalW = mainWeight + sideWeight || 2;
    const mainShare = Math.max(0.42, Math.min(0.62, mainWeight / totalW));
    const sideShare = 1 - mainShare;
    const gridTemplateColumns = `minmax(0, ${(mainShare * 2).toFixed(4)}fr) minmax(0, ${(sideShare * 2).toFixed(4)}fr)`;

    const rowSum = rowWeights[0] + rowWeights[1] || 2;
    const centerRowPct = (rowWeights[0] / rowSum) * 100;
    const gridTemplateRows = !hasSplit
      ? 'minmax(0, 1fr)'
      : `minmax(0, ${((rowWeights[0] / rowSum) * 2).toFixed(4)}fr) minmax(0, ${((rowWeights[1] / rowSum) * 2).toFixed(4)}fr)`;

    const slots: ResponsiveDockSlot[] = [];
    if (mergeBottomIntoCenter) {
      const mergedMain = [...zonePanels.center, ...zonePanels.bottom];
      const activeMain = pickActiveFromList(mergedMain, [
        focusedPanel,
        activeZoneTab.center,
        activeZoneTab.bottom,
      ]);
      slots.push({
        key: 'medium:center-merged',
        zone: 'center',
        panelIds: mergedMain,
        activePanel: activeMain,
        forceTabs: true,
        style: { gridColumn: '1 / 2', gridRow: '1 / -1' },
      });
    } else {
      if (hasCenter) {
        const activeCenter = pickActiveFromList(zonePanels.center, [
          activeZoneTab.center,
          focusedPanel,
        ]);
        slots.push({
          key: 'medium:center',
          zone: 'center',
          panelIds: zonePanels.center,
          activePanel: activeCenter,
          forceTabs: false,
          style: {
            gridColumn: '1 / 2',
            gridRow: hasSplit ? '1 / 2' : '1 / -1',
          },
        });
      }
      if (hasBottom) {
        const activeBottom = pickActiveFromList(zonePanels.bottom, [
          activeZoneTab.bottom,
          focusedPanel,
        ]);
        slots.push({
          key: 'medium:bottom',
          zone: 'bottom',
          panelIds: zonePanels.bottom,
          activePanel: activeBottom,
          forceTabs: false,
          style: {
            gridColumn: '1 / 2',
            gridRow: hasSplit ? '2 / 3' : '1 / -1',
          },
        });
      }
    }

    const mergedSide = [...zonePanels.right, ...zonePanels.left];
    const activeSide = pickActiveFromList(mergedSide, [
      focusedPanel,
      activeZoneTab.right,
      activeZoneTab.left,
    ]);
    slots.push({
      key: 'medium:side',
      zone: 'right',
      panelIds: mergedSide,
      activePanel: activeSide,
      forceTabs: true,
      style: { gridColumn: '2 / 3', gridRow: '1 / -1' },
    });

    return {
      mode: 'medium',
      gridTemplateColumns,
      gridTemplateRows,
      slots,
      verticalSashPcts: [],
      activeColKeys: ['middle', 'right'],
      hasMiddleSplit: hasSplit,
      centerRowPct,
      middleLeftPct: 0,
      middleWidthPct: mainShare * 100,
      visibleActivePanels: slots.map((s) => s.activePanel),
    };
  }

  // Full H-frame mode (3 columns on wide viewports, or 1-2 active columns on medium+ viewports)
  const mergeBottomIntoCenter =
    hasCenter && hasBottom && stageHeight > 0 && stageHeight < SHORT_STAGE_HEIGHT_FULL;
  const hasMiddleSplit = hasCenter && hasBottom && !mergeBottomIntoCenter;

  const activeColKeys: ColTrackKey[] = [];
  if (hasLeft) activeColKeys.push('left');
  if (hasMiddle) activeColKeys.push('middle');
  if (hasRight) activeColKeys.push('right');

  const rawColWeights = activeColKeys.map((k) => colWeights[colWeightIndex(k)]);
  const colShares = computeSafeColumnFractions(rawColWeights, stageWidth);
  const colPcts = colShares.map((s) => s * 100);

  const gridTemplateColumns =
    activeColKeys.length <= 1
      ? 'minmax(0, 1fr)'
      : colShares
          .map((share) => `minmax(0, ${(share * activeColKeys.length).toFixed(4)}fr)`)
          .join(' ');

  const rowSum = rowWeights[0] + rowWeights[1] || 2;
  const centerRowPct = (rowWeights[0] / rowSum) * 100;
  const gridTemplateRows = !hasMiddleSplit
    ? 'minmax(0, 1fr)'
    : `minmax(0, ${((rowWeights[0] / rowSum) * 2).toFixed(4)}fr) minmax(0, ${((rowWeights[1] / rowSum) * 2).toFixed(4)}fr)`;

  const slots: ResponsiveDockSlot[] = [];
  if (hasLeft) {
    const activeLeft = pickActiveFromList(zonePanels.left, [
      activeZoneTab.left,
      focusedPanel,
    ]);
    slots.push({
      key: 'full:left',
      zone: 'left',
      panelIds: zonePanels.left,
      activePanel: activeLeft,
      forceTabs: false,
      style: { gridColumn: '1 / 2', gridRow: '1 / -1' },
    });
  }

  if (hasMiddle) {
    const midCol = activeColKeys.indexOf('middle') + 1;
    if (mergeBottomIntoCenter) {
      const mergedMid = [...zonePanels.center, ...zonePanels.bottom];
      const activeMid = pickActiveFromList(mergedMid, [
        focusedPanel,
        activeZoneTab.center,
        activeZoneTab.bottom,
      ]);
      slots.push({
        key: 'full:center-merged',
        zone: 'center',
        panelIds: mergedMid,
        activePanel: activeMid,
        forceTabs: true,
        style: { gridColumn: `${midCol} / ${midCol + 1}`, gridRow: '1 / -1' },
      });
    } else {
      if (hasCenter) {
        const activeCenter = pickActiveFromList(zonePanels.center, [
          activeZoneTab.center,
          focusedPanel,
        ]);
        slots.push({
          key: 'full:center',
          zone: 'center',
          panelIds: zonePanels.center,
          activePanel: activeCenter,
          forceTabs: false,
          style: {
            gridColumn: `${midCol} / ${midCol + 1}`,
            gridRow: hasMiddleSplit ? '1 / 2' : '1 / -1',
          },
        });
      }
      if (hasBottom) {
        const activeBottom = pickActiveFromList(zonePanels.bottom, [
          activeZoneTab.bottom,
          focusedPanel,
        ]);
        slots.push({
          key: 'full:bottom',
          zone: 'bottom',
          panelIds: zonePanels.bottom,
          activePanel: activeBottom,
          forceTabs: false,
          style: {
            gridColumn: `${midCol} / ${midCol + 1}`,
            gridRow: hasMiddleSplit ? '2 / 3' : '1 / -1',
          },
        });
      }
    }
  }

  if (hasRight) {
    const rightCol = activeColKeys.indexOf('right') + 1;
    const activeRight = pickActiveFromList(zonePanels.right, [
      activeZoneTab.right,
      focusedPanel,
    ]);
    slots.push({
      key: 'full:right',
      zone: 'right',
      panelIds: zonePanels.right,
      activePanel: activeRight,
      forceTabs: false,
      style: { gridColumn: `${rightCol} / ${rightCol + 1}`, gridRow: '1 / -1' },
    });
  }

  const verticalSashPcts: { boundaryIdx: number; leftPct: number }[] = [];
  if (activeColKeys.length > 1) {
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

  return {
    mode: 'full',
    gridTemplateColumns,
    gridTemplateRows,
    slots,
    verticalSashPcts,
    activeColKeys,
    hasMiddleSplit,
    centerRowPct,
    middleLeftPct,
    middleWidthPct,
    visibleActivePanels: slots.map((s) => s.activePanel),
  };
}
