import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus, Search } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';

export interface PopoverItem {
  id: string;
  label: string;
  description?: string;
  hint?: string;
  icon?: ReactNode;
  active?: boolean;
  disabled?: boolean;
  keepOpen?: boolean;
  statusDot?: 'ready' | 'warn' | 'muted';
  onSelect: () => void;
}

export interface PopoverSection {
  title?: string;
  items: PopoverItem[];
}

interface PopoverMenuProps {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  sections: PopoverSection[];
  searchable?: boolean;
  searchPlaceholder?: string;
  preferAbove?: boolean;
  minWidth?: number;
  customActionLabel?: string;
  onSelectCustom?: (value: string) => void;
}

export function PopoverMenu({
  open,
  anchorRef,
  onClose,
  sections,
  searchable = false,
  searchPlaceholder = 'Filter...',
  preferAbove = false,
  minWidth = 228,
  customActionLabel = 'Use custom model',
  onSelectCustom,
}: PopoverMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    useWorkspaceStore.getState().pushOverlayBlock();
    return () => {
      useWorkspaceStore.getState().popOverlayBlock();
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }

    const updatePosition = () => {
      const anchor = anchorRef.current;
      const menu = menuRef.current;
      if (!anchor || !menu) return;
      const rect = anchor.getBoundingClientRect();
      const menuRect = menu.getBoundingClientRect();
      const width = Math.max(menuRect.width, minWidth);
      const height = menuRect.height || 240;

      let left = Math.min(rect.left, window.innerWidth - width - 10);
      left = Math.max(8, left);

      let top = preferAbove ? rect.top - height - 6 : rect.bottom + 6;
      if (top < 10) top = rect.bottom + 6;
      if (top + height > window.innerHeight - 10) {
        top = Math.max(10, rect.top - height - 6);
      }
      setCoords({ left, top });
    };

    const raf = window.requestAnimationFrame(updatePosition);
    if (searchable) {
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }

    const handleClickOutside = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (menuRef.current?.contains(target) || anchorRef.current?.contains(target)) {
        return;
      }
      onClose();
    };
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', updatePosition);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', updatePosition);
    };
  }, [open, anchorRef, onClose, preferAbove, searchable, minWidth]);

  const trimmedQuery = query.trim();

  const filteredSections = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    if (!q) return sections;
    return sections
      .map((sec) => ({
        ...sec,
        items: sec.items.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            (item.description && item.description.toLowerCase().includes(q)) ||
            (item.hint && item.hint.toLowerCase().includes(q)) ||
            (sec.title && sec.title.toLowerCase().includes(q))
        ),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [sections, trimmedQuery]);

  const exactMatchExists = useMemo(() => {
    if (!trimmedQuery) return true;
    const lower = trimmedQuery.toLowerCase();
    return sections.some((s) => s.items.some((i) => i.label.toLowerCase() === lower));
  }, [sections, trimmedQuery]);

  if (!open) return null;

  /*
      Portal popovers to document.body so CSS transforms on ancestors such as
      React Flow's viewport never shift fixed viewport coordinates off the anchor.
  */
  return createPortal(
    <div
      ref={menuRef}
      style={{
        left: coords ? `${coords.left}px` : '-9999px',
        top: coords ? `${coords.top}px` : '-9999px',
        minWidth: `${minWidth}px`,
      }}
      className="fixed z-[110] max-w-[340px] rounded-2xl glass-popover overflow-hidden animate-popover-in"
    >
      {searchable && (
        <div className="px-3 py-2 flex items-center gap-2 bg-white/[0.03]">
          <Search size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' && trimmedQuery && onSelectCustom && !exactMatchExists) {
                ev.preventDefault();
                onClose();
                onSelectCustom(trimmedQuery);
              }
            }}
            placeholder={searchPlaceholder}
            className="w-full bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
          />
        </div>
      )}

      <div className="p-1.5 max-h-[min(420px,70vh)] overflow-y-auto hairline-scroll space-y-1">
        {filteredSections.map((sec, secIdx) => (
          <div key={sec.title ?? secIdx}>
            {secIdx > 0 && <div className="my-1 h-px bg-white/[0.04]" />}
            {sec.title && (
              <div className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-[var(--muted-foreground)]">
                {sec.title}
              </div>
            )}
            {sec.items.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={item.disabled}
                onClick={(ev) => {
                  ev.stopPropagation();
                  if (item.disabled) return;
                  if (!item.keepOpen) onClose();
                  item.onSelect();
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg text-xs text-left flex items-center justify-between gap-2 transition-colors disabled:opacity-40 disabled:pointer-events-none ${
                  item.active
                    ? 'bg-white/[0.09] text-[var(--foreground)] font-medium'
                    : 'text-foreground/85 hover:bg-white/[0.06] hover:text-[var(--foreground)]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0 flex-1">
                  {item.icon && (
                    <span className="shrink-0 flex items-center text-[var(--foreground)]">
                      {item.icon}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 flex flex-col">
                    <span className="truncate leading-tight">{item.label}</span>
                    {item.description && (
                      <span className="truncate font-mono text-[10.5px] text-[var(--muted-foreground)] leading-tight mt-0.5">
                        {item.description}
                      </span>
                    )}
                  </span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0 max-w-[120px]">
                  {item.statusDot && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                        item.statusDot === 'ready'
                          ? 'bg-[var(--success)]'
                          : item.statusDot === 'warn'
                            ? 'bg-[var(--warning)]'
                            : 'bg-muted-foreground/50'
                      }`}
                    />
                  )}
                  {item.hint && (
                    <span className="font-mono text-[11px] text-[var(--muted-foreground)] truncate">
                      {item.hint}
                    </span>
                  )}
                  {item.active && (
                    <Check size={12} strokeWidth={1.75} className="text-[var(--success)] shrink-0" />
                  )}
                </span>
              </button>
            ))}
          </div>
        ))}

        {trimmedQuery && onSelectCustom && !exactMatchExists && (
          <div className={filteredSections.length > 0 ? 'pt-1 mt-1' : ''}>
            <button
              type="button"
              onClick={(ev) => {
                ev.stopPropagation();
                onClose();
                onSelectCustom(trimmedQuery);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg text-xs text-left text-[var(--foreground)] hover:bg-white/[0.06] flex items-center gap-2 transition-colors"
            >
              <Plus size={12} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
              <span className="truncate">
                {customActionLabel}: <span className="font-mono">{trimmedQuery}</span>
              </span>
            </button>
          </div>
        )}

        {filteredSections.length === 0 && (!trimmedQuery || !onSelectCustom) && (
          <div className="px-3 py-2 text-xs text-[var(--muted-foreground)]">
            No matching options
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
