import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';

const SHORTCUT_GROUPS: { title: string; items: { keys: string; desc: string }[] }[] = [
  {
    title: 'Navigation & Workspace',
    items: [
      { keys: 'Ctrl + P', desc: 'Quick Open Workspace File (Shift+Enter tags in Chat)' },
      { keys: 'Ctrl + K / Ctrl + Shift + P', desc: 'Open Command Palette' },
      { keys: 'Ctrl + O', desc: 'Open Project Folder' },
      { keys: 'Ctrl + `', desc: 'Toggle Bottom Terminal Drawer' },
      { keys: 'Ctrl + Shift + F', desc: 'Search Text Across Workspace Files' },
      { keys: 'Ctrl + 1 .. 8', desc: 'Toggle Workbench Panels (Chats, Files, Editor, Terminal, Browser, Workflows, Memory, Runs)' },
      { keys: 'Ctrl + Shift + B', desc: 'Toggle Built-In Browser Panel' },
      { keys: 'Ctrl + + / Ctrl + - / Ctrl + 0', desc: 'Zoom In / Zoom Out / Reset Interface Zoom' },
      { keys: 'Ctrl + /', desc: 'Show Keyboard Shortcuts' },
    ],
  },
  {
    title: 'Code Editor & Diff Review',
    items: [
      { keys: 'Ctrl + S', desc: 'Save Active File' },
      { keys: 'Ctrl + L', desc: 'Send Selected Lines or Active File to AI Chat' },
      { keys: 'Ctrl + F / Ctrl + H', desc: 'Find / Find & Replace in Active File' },
      { keys: 'Ctrl + G', desc: 'Go to Line Number' },
    ],
  },
  {
    title: 'AI Chats & Voice Input',
    items: [
      { keys: 'Ctrl + Shift + M', desc: 'Start / Stop Native Voice Dictation' },
      { keys: 'Shift + Tab (Composer)', desc: 'Cycle Approval Mode (Ask, Build, Plan, Auto)' },
      { keys: 'Enter (While Agent Runs)', desc: 'Queue Follow-Up Prompt Automatically' },
      { keys: 'Ctrl + B / Ctrl + I / Ctrl + E', desc: 'Format Markdown (.md) Bold, Italic, or Inline Code' },
      { keys: '+, /, or @ (Composer)', desc: 'Run Commands, Upload Files, or Tag Skills/Files/Workflows/Agents' },
      { keys: 'Ctrl + V (Image)', desc: 'Paste Screenshot into Chat Composer' },
    ],
  },
  {
    title: 'Workflows Canvas',
    items: [
      { keys: 'Double-Click Canvas', desc: 'Create Customizable Workflow Node' },
      { keys: 'Shift / Drag Box', desc: 'Multi-Select Nodes' },
      { keys: 'Ctrl + A / Ctrl + D / Delete', desc: 'Select All / Duplicate / Delete Nodes' },
      { keys: 'Ctrl + Z / Ctrl + Y', desc: 'Undo / Redo Graph Edits' },
      { keys: 'Hold Space + Drag', desc: 'Pan Canvas' },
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
      <div className="w-full max-w-xl rounded-xl bg-[var(--card)] border border-[var(--card-border)] surface-popover-shadow overflow-hidden">
        <div className="h-11 px-4 border-b border-[var(--card-border)] bg-[var(--sidebar)] flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--foreground)]">
            <Keyboard size={14} strokeWidth={1.75} className="text-[var(--accent)]" />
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

        <div className="p-4 max-h-[72vh] overflow-y-auto hairline-scroll space-y-4">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1.5">
              <div className="text-[11px] font-mono uppercase tracking-wider text-[var(--muted-foreground)]">
                {group.title}
              </div>
              <div className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] divide-y divide-card-border/70">
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="text-foreground/90">{item.desc}</span>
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
