import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookmarkPlus, RotateCcw, X } from 'lucide-react';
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
  { key: 'build', label: 'Full IDE' },
  { key: 'architect', label: 'Workflows' },
  { key: 'splitStudio', label: 'Web Preview' },
  { key: 'focus', label: 'Agent Focus' },
];

const ZONES: { id: ZoneId; short: string }[] = [
  { id: 'left', short: 'L' },
  { id: 'center', short: 'C' },
  { id: 'right', short: 'R' },
  { id: 'bottom', short: 'B' },
];

export function PanelOrganizerPopover({
  open,
  anchorRef,
  onClose,
}: PanelOrganizerPopoverProps) {
  const popRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 42, left: 16 });
  const panels = useLayoutStore((s) => s.panels);
  const activePreset = useLayoutStore((s) => s.activePreset);
  const customPreset = useLayoutStore((s) => s.customPreset);
  const togglePanel = useLayoutStore((s) => s.togglePanel);
  const movePanelToZone = useLayoutStore((s) => s.movePanelToZone);
  const applyPreset = useLayoutStore((s) => s.applyPreset);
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
      const width = 320;
      if (anchor) {
        const rect = anchor.getBoundingClientRect();
        const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
        const top = Math.min(rect.bottom + 6, Math.max(42, window.innerHeight - 440));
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
      className="fixed z-[85] w-80 rounded-2xl glass-popover overflow-hidden"
    >
      <div className="px-3.5 py-2.5 bg-white/[0.025] flex items-center justify-between">
        <span className="text-xs font-medium text-[var(--foreground)]">Organize Panels</span>
        <button
          type="button"
          onClick={onClose}
          className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors"
        >
          <X size={13} strokeWidth={1.75} />
        </button>
      </div>

      <div className="p-3.5 space-y-3.5">
        <div className="space-y-1.5">
          <div className="text-xs text-[var(--muted-foreground)] font-medium">Presets</div>
          <div className="grid grid-cols-2 gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => applyPreset(p.key)}
                className={`h-7 px-2.5 rounded-lg text-xs transition-all ${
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
                className={`col-span-2 h-7 px-2.5 rounded-lg text-xs transition-all ${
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

        <div className="space-y-1.5 pt-1">
          <div className="text-xs text-[var(--muted-foreground)] font-medium">
            Panels &amp; Dock Zones
          </div>
          <div className="rounded-xl glass-well p-1.5 space-y-1">
            {CORE_PANEL_ORDER.map((id) => {
              const p = panels[id];
              return (
                <div
                  key={id}
                  className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-white/[0.05] transition-colors"
                >
                  <label className="flex items-center gap-2 text-xs text-[var(--foreground)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={p.open}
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
                        onClick={() => movePanelToZone(id, z.id)}
                        className={`h-5 w-5 rounded text-xs font-mono transition-all ${
                          p.zone === z.id
                            ? 'glass-neu-tile-active'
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
          <button
            type="button"
            onClick={saveCustomPreset}
            className="h-7 px-3 rounded-lg glass-pill text-xs text-[var(--foreground)] flex items-center gap-1.5"
          >
            <BookmarkPlus size={12} strokeWidth={1.75} />
            <span>Save Custom</span>
          </button>
          <button
            type="button"
            onClick={() => applyPreset('default')}
            className="h-7 px-2.5 rounded-lg text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.06] flex items-center gap-1 transition-colors"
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
