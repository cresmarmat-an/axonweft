import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Copy, RotateCcw } from 'lucide-react';
import { useLayoutStore } from '../../store/layoutStore';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  info: string;
}

/*
    Top-level React crash boundary so an unexpected render failure never leaves
    the desktop window blank without recovery controls or crash details.
*/
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, info: '' };

  static getDerivedStateFromError(error: Error): State {
    return { error, info: '' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.setState({
      error,
      info: info.componentStack ?? '',
    });
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    const details = `${this.state.error.name}: ${this.state.error.message}\n${
      this.state.error.stack ?? ''
    }\n${this.state.info}`.trim();

    return (
      <div className="h-screen w-screen bg-[var(--background)] text-[var(--foreground)] flex items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-xl bg-[var(--sidebar)] border border-[var(--card-border)] p-5 space-y-3.5 surface-card-shadow">
          <div className="flex items-center gap-2.5">
            <AlertTriangle size={18} strokeWidth={1.75} className="text-[var(--error)] shrink-0" />
            <div>
              <div className="text-sm font-semibold">Axonweft UI Recovery</div>
              <div className="text-xs text-[var(--muted-foreground)]">
                An unexpected render error occurred. Your files and .axonweft state on disk are safe.
              </div>
            </div>
          </div>

          <pre className="p-3 rounded-lg bg-[var(--background)] border border-[var(--card-border)] font-mono text-[11px] text-[var(--error)] max-h-44 overflow-auto hairline-scroll whitespace-pre-wrap m-0">
            {details}
          </pre>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(details)}
              className="h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs flex items-center gap-1.5"
            >
              <Copy size={12} strokeWidth={1.75} />
              <span>Copy Error</span>
            </button>
            <button
              type="button"
              onClick={() => {
                useLayoutStore.getState().applyPreset('default');
                this.setState({ error: null, info: '' });
              }}
              className="h-8 px-3 rounded-lg bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--muted-foreground)] text-xs"
            >
              Reset Layout
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="h-8 px-3 rounded-lg bg-[var(--foreground)] text-[var(--background)] text-xs font-medium flex items-center gap-1.5"
            >
              <RotateCcw size={12} strokeWidth={1.75} />
              <span>Reload UI</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
