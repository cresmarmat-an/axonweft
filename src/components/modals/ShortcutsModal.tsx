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
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="w-full max-w-xl rounded-2xl glass-modal overflow-hidden">
        <div className="h-12 px-5 bg-white/[0.02] flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
            <Keyboard size={14} strokeWidth={1.75} className="text-[var(--accent)]" />
            <span>Keyboard Shortcuts</span>
          </div>
          <button
            type="button"
            onClick={() => setShortcutsOpen(false)}
            className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-white/[0.08] transition-colors"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>

        <div className="p-5 max-h-[72vh] overflow-y-auto hairline-scroll space-y-4">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-2">
              <div className="px-1 text-[11px] font-mono uppercase tracking-wider text-muted-foreground/80">
                {group.title}
              </div>
              <div className="rounded-xl glass-well p-1.5 space-y-1">
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="px-3 py-2 rounded-lg hover:bg-white/[0.04] flex items-center justify-between gap-3 text-xs transition-colors"
                  >
                    <span className="text-foreground/90">{item.desc}</span>
                    <kbd className="glass-keycap shrink-0">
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
