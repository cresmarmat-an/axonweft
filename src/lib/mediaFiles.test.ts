import { describe, expect, it } from 'vitest';
import {
  classifyFileKind,
  fileBasename,
  formatFileBytes,
  isBinaryMediaKind,
  mediaKindBadge,
} from './mediaFiles';

describe('media file classification and helpers', () => {
  it('classifies markdown, pdf, image, video, audio, and code extensions accurately', () => {
    expect(classifyFileKind('docs/architecture.md')).toBe('markdown');
    expect(classifyFileKind('C:\\Users\\demo\\manual.PDF')).toBe('pdf');
    expect(classifyFileKind('assets/diagram.webp')).toBe('image');
    expect(classifyFileKind('recordings/walkthrough.mp4')).toBe('video');
    expect(classifyFileKind('audio/voice-note.mp3')).toBe('audio');
    expect(classifyFileKind('src/App.tsx')).toBe('text');
  });

  it('distinguishes binary preview formats from editable text formats', () => {
    expect(isBinaryMediaKind('pdf')).toBe(true);
    expect(isBinaryMediaKind('image')).toBe(true);
    expect(isBinaryMediaKind('video')).toBe(true);
    expect(isBinaryMediaKind('audio')).toBe(true);
    expect(isBinaryMediaKind('markdown')).toBe(false);
    expect(isBinaryMediaKind('text')).toBe(false);
  });

  it('formats basenames, badges, and file sizes cleanly', () => {
    expect(fileBasename('C:\\docs\\spec\\design.pdf')).toBe('design.pdf');
    expect(fileBasename('src/panels/ChatPanel.tsx')).toBe('ChatPanel.tsx');
    expect(mediaKindBadge('markdown')).toBe('MD');
    expect(mediaKindBadge('pdf')).toBe('PDF');
    expect(formatFileBytes(512)).toBe('512 B');
    expect(formatFileBytes(2048)).toBe('2.0 KB');
  });
});
