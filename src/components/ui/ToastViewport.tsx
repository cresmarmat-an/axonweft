import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';

export function ToastViewport() {
  const toasts = useWorkspaceStore((s) => s.toasts);
  const dismissToast = useWorkspaceStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed top-[46px] right-3.5 z-[60] flex flex-col items-end gap-2 pointer-events-none max-w-sm"
    >
      {toasts.map((toast) => {
        const icon =
          toast.tone === 'success' ? (
            <CheckCircle2 size={14} strokeWidth={1.75} className="text-[var(--success)] shrink-0" />
          ) : toast.tone === 'error' ? (
            <AlertCircle size={14} strokeWidth={1.75} className="text-[var(--error)] shrink-0" />
          ) : (
            <Info size={14} strokeWidth={1.75} className="text-[var(--muted-foreground)] shrink-0" />
          );

        return (
          <div
            key={toast.id}
            className="toast-enter pointer-events-auto min-w-[220px] max-w-[340px] pl-3 pr-2 py-2 rounded-xl bg-[var(--card)] border border-[var(--card-border)] surface-popover-shadow flex items-center gap-2.5 text-xs text-[var(--foreground)]"
          >
            {icon}
            <span className="flex-1 leading-snug break-words">{toast.message}</span>
            <button
              type="button"
              title="Dismiss"
              onClick={() => dismissToast(toast.id)}
              className="h-5 w-5 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--sidebar)] shrink-0 transition-colors"
            >
              <X size={12} strokeWidth={1.75} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
