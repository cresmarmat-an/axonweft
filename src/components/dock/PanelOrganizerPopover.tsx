import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookmarkPlus, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  CORE_PANEL_ORDER,
  PANEL_LABELS,
  useLayoutStore,
  type PresetKey,
} from '../../store/layoutStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { ZoneId } from '../../types/domain';

interface PanelOrganizerPopoverProps {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}

const PRESETS: { key: Exclude<PresetKey, 'custom'>; label: string }[] = [
  { key: 'default', label: 'Coding Studio' },
  { key: 'grid2x2', label: '4-Zone Layout' },
  { key: 'build', label: 'Full IDE' },
  { key: 'swarm', label: 'Teams Studio' },
  { key: 'splitStudio', label: 'Web Preview' },
  { key: 'focus', label: 'Canvas Focus' },
];

const ZONES: { id: ZoneId; short: string; title: string }[] = [
  { id: 'left', short: 'L', title: 'Left column' },
  { id: 'center', short: 'C', title: 'Center main' },
  { id: 'bottom', short: 'B', title: 'Center bottom' },
  { id: 'right', short: 'R', title: 'Right column' },
];

export function PanelOrganizerPopover({
  open,
  anchorRef,
  onClose,
}: PanelOrganizerPopoverProps) {
  const popRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 44, left: 12 });
  const panels = useLayoutStore((s) => s.panels);
  const activePreset = useLayoutStore((s) => s.activePreset);
  const customPreset = useLayoutStore((s) => s.customPreset);
  const togglePanel = useLayoutStore((s) => s.togglePanel);
  const movePanelToZone = useLayoutStore((s) => s.movePanelToZone);
  const applyPreset = useLayoutStore((s) => s.applyPreset);
  const resetGridWeights = useLayoutStore((s) => s.resetGridWeights);
  const saveCustomPreset = useLayoutStore((s) => s.saveCustomPreset);

  useEffect(() => {
    if (!open) return;
    useWorkspaceStore.getState().pushOverlayBlock();
    return () => {
      useWorkspaceStore.getState().popOverlayBlock();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const updateCoords = () => {
      const anchor = anchorRef.current;
      const width = 336;
      if (anchor) {
        const rect = anchor.getBoundingClientRect();
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
        const top = Math.min(rect.bottom + 6, Math.max(44, window.innerHeight - 460));
        setCoords({ top, left });
      }
    };
    updateCoords();
    const onDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (popRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updateCoords);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updateCoords);
    };
  }, [open, anchorRef, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      ref={popRef}
      style={{ top: coords.top, left: coords.left }}
      className="fixed z-[90] w-[336px] max-w-[92vw] rounded-2xl glass-popover overflow-hidden animate-popover-in"
    >
      <div className="px-4 py-3 bg-white/[0.025] flex items-center justify-between">
        <span className="text-xs font-medium text-[var(--foreground)]">
          Workspace Layouts &amp; Zones
        </span>
        <button
          type="button"
          onClick={onClose}
          className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors"
        >
          <X size={13} strokeWidth={1.75} />
        </button>
      </div>

      <div className="p-4 space-y-4">
        <div className="space-y-2">
          <div className="text-[11px] text-[var(--muted-foreground)] font-medium">Layout Presets</div>
          <div className="grid grid-cols-2 gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => applyPreset(p.key)}
                className={`h-8 px-2.5 rounded-lg text-xs transition-all ${
                  activePreset === p.key
                    ? 'glass-gem font-medium'
                    : 'glass-pill text-[var(--foreground)]'
                }`}
              >
                {p.label}
              </button>
            ))}
            {customPreset && (
              <button
                type="button"
                onClick={() => applyPreset('custom')}
                className={`col-span-2 h-8 px-2.5 rounded-lg text-xs transition-all ${
                  activePreset === 'custom'
                    ? 'glass-gem font-medium'
                    : 'glass-pill text-[var(--foreground)]'
                }`}
              >
                Saved Custom Layout
              </button>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] text-[var(--muted-foreground)] font-medium">
            Panels &amp; H-Frame Zones
          </div>
          <div className="rounded-xl glass-well p-2 space-y-1">
            {CORE_PANEL_ORDER.map((id) => {
              const p = panels[id];
              const isPermanent = id === 'canvas';
              return (
                <div
                  key={id}
                  className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-white/[0.05] transition-colors"
                >
                  <label
                    className={`flex items-center gap-2 text-xs text-[var(--foreground)] ${
                      isPermanent ? 'opacity-80 cursor-default' : 'cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={p.open}
                      disabled={isPermanent}
                      onChange={() => togglePanel(id)}
                      className="accent-[var(--accent)]"
                    />
                    <span>{PANEL_LABELS[id]}</span>
                  </label>
                  <div className="flex items-center gap-0.5">
                    {ZONES.map((z) => (
                      <button
                        key={z.id}
                        type="button"
                        title={`Move ${PANEL_LABELS[id]} to ${z.title}`}
                        onClick={() => movePanelToZone(id, z.id)}
                        className={`h-5 w-5 rounded text-[11px] font-mono transition-all ${
                          p.zone === z.id
                            ? 'glass-neu-tile-active text-[var(--accent)]'
                            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.06]'
                        }`}
                      >
                        {z.short}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="pt-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={saveCustomPreset}
              className="h-7 px-2.5 rounded-lg glass-pill text-xs text-[var(--foreground)] flex items-center gap-1.5"
            >
              <BookmarkPlus size={12} strokeWidth={1.75} />
              <span>Save</span>
            </button>
            <button
              type="button"
              onClick={() => resetGridWeights()}
              className="h-7 px-2.5 rounded-lg glass-pill text-xs text-[var(--foreground)] flex items-center gap-1.5"
            >
              <SlidersHorizontal size={11} strokeWidth={1.75} />
              <span>Even Zones</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => applyPreset('default')}
            className="h-7 px-2 rounded-lg text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.06] flex items-center gap-1 transition-colors"
          >
            <RotateCcw size={12} strokeWidth={1.75} />
            <span>Reset</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
