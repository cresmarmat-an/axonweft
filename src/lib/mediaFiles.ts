import type { MediaFileKind } from '../types/domain';

export function fileBasename(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] ?? filePath;
}

export function fileExtension(filePath: string): string {
  const name = fileBasename(filePath);
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

export function classifyFileKind(filePath: string): MediaFileKind {
  const ext = fileExtension(filePath);
  if (ext === 'md' || ext === 'mdx' || ext === 'markdown') return 'markdown';
  if (ext === 'pdf') return 'pdf';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'].includes(ext)) {
    return 'image';
  }
  if (['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'].includes(ext)) return 'audio';
  return 'text';
}

export function isBinaryMediaKind(kind: MediaFileKind): boolean {
  return kind === 'pdf' || kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'binary';
}

export function mediaKindBadge(kind: MediaFileKind): string {
  switch (kind) {
    case 'markdown':
      return 'MD';
    case 'pdf':
      return 'PDF';
    case 'image':
      return 'IMG';
    case 'video':
      return 'VID';
    case 'audio':
      return 'AUD';
    case 'binary':
      return 'BIN';
    default:
      return 'TXT';
  }
}

export function formatFileBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binaryString = window.atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'application/octet-stream' });
  return URL.createObjectURL(blob);
}
