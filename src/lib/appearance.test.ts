import { describe, expect, it } from 'vitest';
import {
  DEFAULT_APPEARANCE,
  getAccentPreset,
  getThemePreset,
  normalizeAppearance,
  RADIUS_PRESETS,
  resolveMonoFontStack,
  ZOOM_MAX,
  ZOOM_MIN,
} from './appearance';

describe('appearance configuration', () => {
  it('returns defaults for null or unknown inputs', () => {
    const cfg = normalizeAppearance(null);
    expect(cfg).toEqual(DEFAULT_APPEARANCE);

    const invalid = normalizeAppearance({
      theme: 'nonexistent' as never,
      accentColor: 'neon-unknown' as never,
      uiFont: 'comic' as never,
      monoFont: 'unknown' as never,
      borderRadius: 'huge' as never,
      uiDensity: 'dense' as never,
    });
    expect(invalid).toEqual(DEFAULT_APPEARANCE);
  });

  it('clamps font sizes and zoom levels to safe bounds', () => {
    const low = normalizeAppearance({
      uiFontSize: 4,
      editorFontSize: 2,
      zoomPct: 10,
      terminalCursorBlink: false,
    });
    expect(low.uiFontSize).toBe(11);
    expect(low.editorFontSize).toBe(11);
    expect(low.zoomPct).toBe(ZOOM_MIN);
    expect(low.terminalCursorBlink).toBe(false);

    const high = normalizeAppearance({
      uiFontSize: 40,
      editorFontSize: 60,
      zoomPct: 500,
    });
    expect(high.uiFontSize).toBe(16);
    expect(high.editorFontSize).toBe(18);
    expect(high.zoomPct).toBe(ZOOM_MAX);
  });

  it('resolves dark and light theme presets, accents, and mono fonts', () => {
    const dark = getThemePreset('obsidian');
    expect(dark.isLight).toBe(false);
    expect(dark.terminalTheme.background).toBe(dark.vars['--background']);

    const light = getThemePreset('daylight');
    expect(light.isLight).toBe(true);
    expect(light.vars['--background']).toBe('#f5f6f8');

    const paper = getThemePreset('paper');
    expect(paper.isLight).toBe(true);

    const accent = getAccentPreset('indigo');
    expect(accent.id).toBe('indigo');
    expect(resolveMonoFontStack('cascadia')).toContain('Cascadia Code');

    for (const preset of RADIUS_PRESETS) {
      expect(preset.xxl).toMatch(/^\d+px$/);
    }
    expect(RADIUS_PRESETS.find((r) => r.id === 'sharp')?.xxl).toBe('6px');
  });
});
