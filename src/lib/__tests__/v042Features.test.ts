import { describe, expect, it } from 'vitest';
import {
  buildMemoryKnowledgeGraph,
  computeCardAttachedPopoverPosition,
} from '../memoryGraph';
import type { ProjectMemory } from '../../types/domain';

describe('Axonweft v0.4.2 dynamic memory graph and asset support', () => {
  it('attaches the selected node inspector to the right by default and flips left near the right edge', () => {
    const rightPos = computeCardAttachedPopoverPosition({
      nodeX: 0,
      nodeY: 0,
      nodeWidth: 174,
      nodeHeight: 58,
      zoom: 1,
      panX: 0,
      panY: 0,
      viewportWidth: 1000,
      viewportHeight: 640,
      popoverWidth: 336,
      popoverHeight: 260,
    });
    expect(rightPos.placement).toBe('right');
    expect(rightPos.left).toBe(500 + 87 + 14);
    expect(rightPos.top).toBeGreaterThanOrEqual(12);

    const leftFlip = computeCardAttachedPopoverPosition({
      nodeX: 360,
      nodeY: 0,
      nodeWidth: 174,
      nodeHeight: 58,
      zoom: 1,
      panX: 0,
      panY: 0,
      viewportWidth: 1000,
      viewportHeight: 640,
      popoverWidth: 336,
      popoverHeight: 260,
    });
    expect(leftFlip.placement).toBe('left');
    expect(leftFlip.left).toBe(500 + 360 - 87 - 14 - 336);
  });

  it('keeps the card-attached inspector clear of an open left list drawer and clamps to viewport', () => {
    const pos = computeCardAttachedPopoverPosition({
      nodeX: -240,
      nodeY: -240,
      nodeWidth: 174,
      nodeHeight: 58,
      zoom: 1,
      panX: 0,
      panY: 0,
      viewportWidth: 820,
      viewportHeight: 500,
      popoverWidth: 336,
      popoverHeight: 280,
      leftObstruction: 324,
    });
    expect(pos.left).toBeGreaterThanOrEqual(336);
    expect(pos.top).toBeGreaterThanOrEqual(12);
    expect(pos.left + 336).toBeLessThanOrEqual(820 - 12);
    expect(pos.top + 280).toBeLessThanOrEqual(500 - 12);
  });

  it('builds graph cards for arbitrary file types including pdf, video, csv, archive, image, and code', () => {
    const memory: ProjectMemory = {
      schemaVersion: '2',
      overview: 'Multi-modal engineering repo',
      conventions: [],
      tasks: [],
      decisions: [
        {
          id: 'd-assets',
          summary: 'Track design spec PDF and benchmark CSV in Memory',
          rationale: 'Keep non-code artifacts searchable alongside source files',
          authorModel: 'gpt-6.3-astra',
          linkedFiles: ['docs/spec.pdf', 'data/benchmarks.csv'],
          timestamp: '2026-12-30T00:00:00Z',
        },
      ],
      recentTurns: [],
      taggedFiles: [
        'media/walkthrough.mp4',
        'assets/bundle.zip',
        'assets/banner.png',
        'src/main.rs',
      ],
      updatedAt: '2026-12-30T00:00:00Z',
    };

    const g = buildMemoryKnowledgeGraph({
      folderName: 'demo-repo',
      memory,
      pinnedFacts: [],
      pinnedDocs: [],
    });

    const filePaths = g.nodes
      .filter((n) => n.kind === 'file')
      .map((n) => n.meta?.filePath);

    expect(filePaths).toEqual(
      expect.arrayContaining([
        'docs/spec.pdf',
        'data/benchmarks.csv',
        'media/walkthrough.mp4',
        'assets/bundle.zip',
        'assets/banner.png',
        'src/main.rs',
      ])
    );

    const pdfNode = g.nodes.find((n) => n.meta?.filePath === 'docs/spec.pdf');
    expect(pdfNode?.meta?.fileKind).toBe('pdf');
    expect(pdfNode?.meta?.fileExt).toBe('pdf');

    const videoNode = g.nodes.find((n) => n.meta?.filePath === 'media/walkthrough.mp4');
    expect(videoNode?.meta?.fileKind).toBe('video');

    const imgNode = g.nodes.find((n) => n.meta?.filePath === 'assets/banner.png');
    expect(imgNode?.meta?.fileKind).toBe('image');
    expect(imgNode?.height).toBeGreaterThan(80);
  });
});
