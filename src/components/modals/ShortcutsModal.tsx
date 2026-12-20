import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';

const SHORTCUT_GROUPS: { title: string; items: { keys: string; desc: string }[] }[] = [
  {
    title: 'Navigation & Workspace',
    items: [
      { keys: 'Ctrl + K', desc: 'Open Command Palette' },
      { keys: 'Ctrl + O', desc: 'Open Project Folder' },
      { keys: 'Ctrl + Shift + F', desc: 'Search Text Across Workspace Files' },
      { keys: 'Ctrl + 1 .. 9', desc: 'Toggle Dock Panels (Canvas, Chats, Files, Editor, Memory, etc.)' },
      { keys: 'Ctrl + Shift + B', desc: 'Toggle Built-In Browser Panel' },
      { keys: 'Maximize Button on Panel Header', desc: 'Expand Any Panel Full-Width or Restore Layout' },
      { keys: 'Ctrl + + / Ctrl + - / Ctrl + 0', desc: 'Zoom In / Zoom Out / Reset Interface Zoom' },
      { keys: 'Browser - / 100% / + or Ctrl + Wheel', desc: 'Zoom Built-In Browser Page (25% to 300%)' },
      { keys: 'Ctrl + /', desc: 'Show Keyboard Shortcuts' },
    ],
  },
  {
    title: 'Canvas Graph',
    items: [
      { keys: 'Double-Click Canvas', desc: 'Create Customizable Node' },
      { keys: 'Shift / Drag Box', desc: 'Multi-Select Nodes' },
      { keys: 'Ctrl + A', desc: 'Select All Nodes' },
      { keys: 'Ctrl + D', desc: 'Duplicate Selected Nodes' },
      { keys: 'Delete / Backspace', desc: 'Delete Selected Nodes' },
      { keys: 'Ctrl + Z / Ctrl + Y', desc: 'Undo / Redo Graph Edits' },
      { keys: 'Hold Space + Drag', desc: 'Pan Canvas' },
      { keys: 'Escape', desc: 'Clear Selection & Close Menus' },
    ],
  },
  {
    title: 'Chats & Code Editor',
    items: [
      { keys: 'Shift + Tab (Chat Composer)', desc: 'Cycle Approval Mode (Ask, Build, Plan, Auto)' },
      { keys: 'Ctrl + B / Ctrl + I / Ctrl + E', desc: 'Format Markdown (.md) Bold, Italic, or Inline Code in Chat' },
      { keys: '+, /, or @ in Chat Composer', desc: 'Run Slash Commands, Upload Files, or Tag Skills/Files/Nodes/Workflows/Subagents' },
      { keys: 'Pencil / Right-Click / Double-Click Tab', desc: 'Rename Chat Session or Terminal Tab' },
      { keys: 'Ctrl + V (Image)', desc: 'Paste Screenshot into Chat Composer' },
      { keys: 'Ctrl + S (Editor Panel)', desc: 'Save Active File' },
    ],
  },
];

export function ShortcutsModal() {
  const open = useWorkspaceStore((s) => s.shortcutsOpen);
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setShortcutsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setShortcutsOpen]);

  if (!open) return null;

  return (
    <div
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) setShortcutsOpen(false);
      }}
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-xl rounded-xl bg-[var(--card)] border border-[var(--card-border)] shadow-2xl overflow-hidden">
        <div className="h-11 px-4 border-b border-[var(--card-border)] bg-[var(--sidebar)] flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--foreground)]">
            <Keyboard size={14} strokeWidth={1.75} className="text-[var(--muted-foreground)]" />
            <span>Keyboard Shortcuts</span>
          </div>
          <button
            type="button"
            onClick={() => setShortcutsOpen(false)}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--card)]"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>

        <div className="p-4 max-h-[70vh] overflow-y-auto hairline-scroll space-y-4">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1.5">
              <div className="text-[11px] font-mono uppercase tracking-wider text-[var(--muted-foreground)]">
                {group.title}
              </div>
              <div className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] divide-y divide-[var(--card-border)]/70">
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="text-[var(--foreground)]/90">{item.desc}</span>
                    <kbd className="px-2 py-0.5 rounded bg-[var(--card)] border border-[var(--card-border)] font-mono text-[11px] text-[var(--foreground)] shrink-0">
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
