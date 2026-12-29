import { describe, expect, it } from 'vitest';
import {
  computeRadiusTokens,
  CORNER_RADIUS_DEFAULT,
  CORNER_RADIUS_MAX,
  CORNER_RADIUS_MIN,
  DEFAULT_APPEARANCE,
  getAccentPreset,
  getThemePreset,
  normalizeAppearance,
  RADIUS_PRESETS,
  resolveMonoFontStack,
  resolveUiFontStack,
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

  it('clamps font sizes, zoom levels, and adjustable corner radius to safe bounds', () => {
    const low = normalizeAppearance({
      uiFontSize: 4,
      editorFontSize: 2,
      zoomPct: 10,
      cornerRadiusPx: -12,
      terminalCursorBlink: false,
    });
    expect(low.uiFontSize).toBe(11);
    expect(low.editorFontSize).toBe(11);
    expect(low.zoomPct).toBe(ZOOM_MIN);
    expect(low.cornerRadiusPx).toBe(CORNER_RADIUS_MIN);
    expect(low.borderRadius).toBe('sharp');
    expect(low.terminalCursorBlink).toBe(false);

    const high = normalizeAppearance({
      uiFontSize: 40,
      editorFontSize: 60,
      zoomPct: 500,
      cornerRadiusPx: 99,
    });
    expect(high.uiFontSize).toBe(16);
    expect(high.editorFontSize).toBe(18);
    expect(high.zoomPct).toBe(ZOOM_MAX);
    expect(high.cornerRadiusPx).toBe(CORNER_RADIUS_MAX);
    expect(high.borderRadius).toBe('rounded');
  });

  it('computes 0px square edges and smooth scaled corner radii from slider', () => {
    expect(computeRadiusTokens(0)).toEqual({
      sm: '0px',
      md: '0px',
      lg: '0px',
      xl: '0px',
      xxl: '0px',
    });

    const modern = computeRadiusTokens(CORNER_RADIUS_DEFAULT);
    expect(modern.xl).toBe('5px');
    expect(modern.xxl).toBe('6px');

    const max = computeRadiusTokens(CORNER_RADIUS_MAX);
    expect(max.xl).toBe('24px');
    expect(max.xxl).toBe('30px');
  });

  it('resolves signature axon and champagne themes, legacy migration, accents, and mono fonts', () => {
    const signature = getThemePreset('axon');
    expect(signature.isLight).toBe(false);
    expect(signature.vars['--primary']).toBe('#2ec4f6');
    expect(signature.terminalTheme.background).toBe(signature.vars['--background']);

    const champagne = getThemePreset('champagne');
    expect(champagne.isLight).toBe(false);
    expect(champagne.vars['--primary']).toBe('#ddb975');

    const migrated = normalizeAppearance({ theme: 'obsidian', accentColor: 'default', uiFont: 'inter', monoFont: 'jetbrains' });
    expect(migrated.theme).toBe('axon');
    expect(migrated.uiFont).toBe('space-grotesk');
    expect(migrated.monoFont).toBe('space-grotesk');
    expect(resolveUiFontStack(migrated.uiFont)).toContain('Space Grotesk');
    expect(resolveMonoFontStack(migrated.monoFont)).toContain('Space Grotesk');

    const explicitObsidian = normalizeAppearance({
      theme: 'obsidian',
      accentColor: 'default',
      uiFont: 'inter',
      monoFont: 'jetbrains',
      themeVersion: 5,
    });
    expect(explicitObsidian.theme).toBe('obsidian');
    expect(explicitObsidian.uiFont).toBe('inter');
    expect(explicitObsidian.monoFont).toBe('jetbrains');

    const dark = getThemePreset('obsidian');
    expect(dark.isLight).toBe(false);
    expect(dark.terminalTheme.background).toBe(dark.vars['--background']);

    const light = getThemePreset('daylight');
    expect(light.isLight).toBe(true);
    expect(light.vars['--background']).toBe('#f5f6f8');

    const paper = getThemePreset('paper');
    expect(paper.isLight).toBe(true);

    const accent = getAccentPreset('cyan');
    expect(accent.id).toBe('cyan');
    expect(resolveMonoFontStack('cascadia')).toContain('Cascadia Code');

    for (const preset of RADIUS_PRESETS) {
      expect(preset.xxl).toMatch(/^\d+px$/);
    }
    expect(RADIUS_PRESETS.find((r) => r.id === 'sharp')?.xxl).toBe('3px');
  });
});
