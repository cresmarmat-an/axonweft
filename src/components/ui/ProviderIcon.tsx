import {
  AlertTriangle,
  Box,
  CheckCircle2,
  GitBranch,
  Play,
  Terminal,
  Zap,
} from 'lucide-react';
import type { NodeType } from '../../types/domain';

interface ProviderIconProps {
  providerId: string;
  size?: number;
}

export function ProviderIcon({ providerId, size = 14 }: ProviderIconProps) {
  if (providerId === 'claude') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9" />
      </svg>
    );
  }
  if (providerId === 'antigravity') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 3L4 20h4.5l3.5-8 3.5 8H20L12 3z" />
      </svg>
    );
  }
  if (providerId === 'codex') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <polygon points="12 2 21 7 21 17 12 22 3 17 3 7 12 2" />
        <circle cx="12" cy="12" r="2.5" />
      </svg>
    );
  }
  if (providerId === 'gemini') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 2.5C13.5 8 16 10.5 21.5 12C16 13.5 13.5 16 12 21.5C10.5 16 8 13.5 2.5 12C8 10.5 10.5 8 12 2.5Z" />
      </svg>
    );
  }
  if (providerId === 'direct_api') {
    return <Zap size={size} strokeWidth={1.75} />;
  }
  return <Terminal size={size} strokeWidth={1.75} />;
}

export function NodeTypeIcon({
  type,
  size = 14,
  tint,
}: {
  type: NodeType;
  size?: number;
  tint?: string | null;
}) {
  const tintStyle = tint ? { color: tint } : undefined;
  switch (type) {
    case 'node':
      return (
        <Box
          size={size}
          strokeWidth={1.75}
          style={tintStyle}
          className={tint ? undefined : 'text-[var(--muted-foreground)]'}
        />
      );
    case 'trigger':
      return (
        <Play
          size={size}
          strokeWidth={1.75}
          style={tintStyle}
          className={tint ? undefined : 'text-[var(--muted-foreground)]'}
        />
      );
    case 'decision':
      return (
        <GitBranch
          size={size}
          strokeWidth={1.75}
          style={tintStyle}
          className={tint ? undefined : 'text-[var(--warning)]'}
        />
      );
    case 'action':
      return (
        <Zap
          size={size}
          strokeWidth={1.75}
          style={tintStyle}
          className={tint ? undefined : 'text-[var(--foreground)]'}
        />
      );
    case 'error':
      return (
        <AlertTriangle
          size={size}
          strokeWidth={1.75}
          style={tintStyle}
          className={tint ? undefined : 'text-[var(--error)]'}
        />
      );
    case 'constraint':
      return (
        <CheckCircle2
          size={size}
          strokeWidth={1.75}
          style={tintStyle}
          className={tint ? undefined : 'text-[var(--success)]'}
        />
      );
  }
}

export function nodeAccentColor(type: NodeType): string {
  switch (type) {
    case 'node':
      return 'var(--accent)';
    case 'trigger':
      return 'var(--muted-foreground)';
    case 'decision':
      return 'var(--warning)';
    case 'action':
      return 'var(--foreground)';
    case 'error':
      return 'var(--error)';
    case 'constraint':
      return 'var(--success)';
  }
}
