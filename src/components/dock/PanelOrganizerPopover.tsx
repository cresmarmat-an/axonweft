import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookmarkPlus, RotateCcw, X } from 'lucide-react';
import {
  PANEL_LABELS,
  PANEL_ORDER,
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
  { key: 'default', label: 'Default' },
  { key: 'splitStudio', label: 'Studio Split' },
  { key: 'architect', label: 'Architect' },
  { key: 'build', label: 'Build & Verify' },
  { key: 'focus', label: 'Focus Canvas' },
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
      className="fixed z-[85] w-80 rounded-xl bg-[var(--card)] border border-[var(--card-border)] surface-popover-shadow overflow-hidden"
    >
      <div className="px-3 py-2 border-b border-[var(--card-border)] bg-[var(--sidebar)] flex items-center justify-between">
        <span className="text-xs font-medium text-[var(--foreground)]">Organize Panels</span>
        <button
          type="button"
          onClick={onClose}
          className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
        >
          <X size={13} strokeWidth={1.75} />
        </button>
      </div>

      <div className="p-3 space-y-3">
        <div className="space-y-1.5">
          <div className="text-xs text-[var(--muted-foreground)] font-medium">Presets</div>
          <div className="grid grid-cols-2 gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => applyPreset(p.key)}
                className={`h-7 px-2.5 rounded-md text-xs border transition-colors ${
                  activePreset === p.key
                    ? 'bg-[var(--primary)] text-[var(--primary-foreground)] border-transparent font-medium'
                    : 'bg-[var(--sidebar)] text-[var(--foreground)] border-[var(--card-border)] hover:border-[var(--muted-foreground)]'
                }`}
              >
                {p.label}
              </button>
            ))}
            {customPreset && (
              <button
                type="button"
                onClick={() => applyPreset('custom')}
                className={`col-span-2 h-7 px-2.5 rounded-md text-xs border transition-colors ${
                  activePreset === 'custom'
                    ? 'bg-[var(--primary)] text-[var(--primary-foreground)] border-transparent font-medium'
                    : 'bg-[var(--sidebar)] text-[var(--foreground)] border-[var(--card-border)]'
                }`}
              >
                Saved Custom Layout
              </button>
            )}
          </div>
        </div>

        <div className="space-y-1.5 pt-2 border-t border-[var(--card-border)]">
          <div className="text-xs text-[var(--muted-foreground)] font-medium">
            Panels & Dock Zones
          </div>
          <div className="space-y-1">
            {PANEL_ORDER.map((id) => {
              const p = panels[id];
              return (
                <div
                  key={id}
                  className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-[var(--sidebar)]/60"
                >
                  <label className="flex items-center gap-2 text-xs text-[var(--foreground)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={p.open}
                      onChange={() => togglePanel(id)}
                      className="accent-[var(--foreground)]"
                    />
                    <span>{PANEL_LABELS[id]}</span>
                  </label>
                  <div className="flex items-center gap-0.5">
                    {ZONES.map((z) => (
                      <button
                        key={z.id}
                        type="button"
                        onClick={() => movePanelToZone(id, z.id)}
                        className={`h-5 w-5 rounded text-xs font-mono transition-colors ${
                          p.zone === z.id
                            ? 'bg-[var(--card)] text-[var(--foreground)] border border-[var(--card-border)]'
                            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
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

        <div className="pt-2 border-t border-[var(--card-border)] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={saveCustomPreset}
            className="h-7 px-2.5 rounded-md bg-[var(--sidebar)] border border-[var(--card-border)] text-xs text-[var(--foreground)] flex items-center gap-1.5 hover:border-[var(--muted-foreground)]"
          >
            <BookmarkPlus size={12} strokeWidth={1.75} />
            <span>Save Custom</span>
          </button>
          <button
            type="button"
            onClick={() => applyPreset('default')}
            className="h-7 px-2.5 rounded-md text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] flex items-center gap-1"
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
