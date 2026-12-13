import { getCurrentWebview } from '@tauri-apps/api/webview';
import type {
  AccentId,
  AppearanceConfig,
  DensityPreset,
  MonoFontId,
  RadiusPreset,
  ThemeId,
  UiFontId,
} from '../types/domain';

export const ZOOM_MIN = 75;
export const ZOOM_MAX = 150;
export const ZOOM_STEP = 10;
export const UI_FONT_MIN = 11;
export const UI_FONT_MAX = 16;
export const EDITOR_FONT_MIN = 11;
export const EDITOR_FONT_MAX = 18;

const STORAGE_KEY = 'axonweft:appearance';

export const DEFAULT_APPEARANCE: AppearanceConfig = {
  theme: 'obsidian',
  accentColor: 'default',
  uiFont: 'inter',
  monoFont: 'jetbrains',
  uiFontSize: 13,
  editorFontSize: 13,
  zoomPct: 100,
  borderRadius: 'default',
  uiDensity: 'default',
  terminalCursorBlink: true,
};

export interface ThemePreset {
  id: ThemeId;
  name: string;
  description: string;
  isLight: boolean;
  vars: Record<string, string>;
  canvasDot: string;
  minimapMask: string;
  terminalTheme: {
    background: string;
    foreground: string;
    cursor: string;
    selectionBackground: string;
  };
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'obsidian',
    name: 'Obsidian',
    description: 'Calm neutral dark studio',
    isLight: false,
    vars: {
      '--background': '#0d0e11',
      '--surface-well': '#090a0d',
      '--content': '#101216',
      '--sidebar': '#14161b',
      '--card': '#1b1e25',
      '--border': '#22262f',
      '--card-border': '#2a303c',
      '--surface-highlight': 'rgba(255, 255, 255, 0.055)',
      '--foreground': '#eef0f4',
      '--muted-foreground': '#8b92a1',
      '--primary': '#eef0f4',
      '--primary-foreground': '#0d0e11',
      '--success': '#3fb97c',
      '--warning': '#d99b38',
      '--error': '#dc5b5b',
      '--link': '#7db4f8',
      '--backdrop': 'rgba(6, 7, 10, 0.6)',
      '--shadow-panel': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.055), 0 12px 30px -12px rgba(0, 0, 0, 0.68), 0 2px 6px rgba(0, 0, 0, 0.36)',
      '--shadow-card': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.05), 0 4px 14px -4px rgba(0, 0, 0, 0.45), 0 1px 3px rgba(0, 0, 0, 0.28)',
      '--shadow-elevated': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.075), 0 14px 32px -10px rgba(0, 0, 0, 0.62), 0 2px 8px rgba(0, 0, 0, 0.34)',
      '--shadow-popover': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.07), 0 16px 38px -8px rgba(0, 0, 0, 0.68), 0 3px 8px rgba(0, 0, 0, 0.34)',
      '--shadow-inset': 'inset 0 1px 2px rgba(0, 0, 0, 0.32)',
      '--shadow-button': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.06), 0 1px 2px rgba(0, 0, 0, 0.28)',
      '--syntax-keyword': '#89b4fa',
      '--syntax-string': '#7fd49c',
      '--syntax-number': '#e5b567',
      '--syntax-type': '#9cdcfe',
    },
    canvasDot: '#2a2f3a',
    minimapMask: 'rgba(13, 14, 17, 0.72)',
    terminalTheme: {
      background: '#0d0e11',
      foreground: '#eef0f4',
      cursor: '#eef0f4',
      selectionBackground: 'rgba(238, 240, 244, 0.2)',
    },
  },
  {
    id: 'graphite',
    name: 'Graphite',
    description: 'Crisp zinc architectural dark',
    isLight: false,
    vars: {
      '--background': '#111113',
      '--surface-well': '#0b0b0d',
      '--content': '#141417',
      '--sidebar': '#18181b',
      '--card': '#202025',
      '--border': '#26262b',
      '--card-border': '#303037',
      '--surface-highlight': 'rgba(255, 255, 255, 0.055)',
      '--foreground': '#f4f4f5',
      '--muted-foreground': '#9a9aa6',
      '--primary': '#f4f4f5',
      '--primary-foreground': '#111113',
      '--success': '#34c38f',
      '--warning': '#e0a542',
      '--error': '#e06060',
      '--link': '#82b6ff',
      '--backdrop': 'rgba(8, 8, 10, 0.62)',
      '--shadow-panel': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.055), 0 12px 30px -12px rgba(0, 0, 0, 0.68), 0 2px 6px rgba(0, 0, 0, 0.36)',
      '--shadow-card': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.05), 0 4px 14px -4px rgba(0, 0, 0, 0.46), 0 1px 3px rgba(0, 0, 0, 0.28)',
      '--shadow-elevated': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.075), 0 14px 32px -10px rgba(0, 0, 0, 0.64), 0 2px 8px rgba(0, 0, 0, 0.34)',
      '--shadow-popover': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.07), 0 16px 38px -8px rgba(0, 0, 0, 0.68), 0 3px 8px rgba(0, 0, 0, 0.34)',
      '--shadow-inset': 'inset 0 1px 2px rgba(0, 0, 0, 0.34)',
      '--shadow-button': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.06), 0 1px 2px rgba(0, 0, 0, 0.28)',
      '--syntax-keyword': '#93baff',
      '--syntax-string': '#7ed6a3',
      '--syntax-number': '#ebbc70',
      '--syntax-type': '#a3dcff',
    },
    canvasDot: '#303038',
    minimapMask: 'rgba(17, 17, 19, 0.72)',
    terminalTheme: {
      background: '#111113',
      foreground: '#f4f4f5',
      cursor: '#f4f4f5',
      selectionBackground: 'rgba(244, 244, 245, 0.2)',
    },
  },
  {
    id: 'midnight',
    name: 'Midnight',
    description: 'Deep slate-blue night workspace',
    isLight: false,
    vars: {
      '--background': '#0b1017',
      '--surface-well': '#070b10',
      '--content': '#0e141d',
      '--sidebar': '#121a24',
      '--card': '#182230',
      '--border': '#1f2c3d',
      '--card-border': '#293a50',
      '--surface-highlight': 'rgba(190, 220, 255, 0.06)',
      '--foreground': '#e6edf5',
      '--muted-foreground': '#8699b0',
      '--primary': '#e6edf5',
      '--primary-foreground': '#0b1017',
      '--success': '#3fc488',
      '--warning': '#e0a744',
      '--error': '#e56868',
      '--link': '#74b9ff',
      '--backdrop': 'rgba(5, 9, 14, 0.64)',
      '--shadow-panel': 'inset 0 1px 0 0 rgba(190, 220, 255, 0.06), 0 12px 32px -12px rgba(0, 4, 12, 0.72), 0 2px 6px rgba(0, 4, 12, 0.4)',
      '--shadow-card': 'inset 0 1px 0 0 rgba(190, 220, 255, 0.055), 0 4px 16px -4px rgba(0, 4, 12, 0.52), 0 1px 3px rgba(0, 4, 12, 0.32)',
      '--shadow-elevated': 'inset 0 1px 0 0 rgba(190, 220, 255, 0.085), 0 14px 34px -10px rgba(0, 4, 12, 0.68), 0 2px 8px rgba(0, 4, 12, 0.38)',
      '--shadow-popover': 'inset 0 1px 0 0 rgba(190, 220, 255, 0.08), 0 16px 40px -8px rgba(0, 4, 12, 0.74), 0 3px 8px rgba(0, 4, 12, 0.38)',
      '--shadow-inset': 'inset 0 1px 2px rgba(0, 4, 12, 0.38)',
      '--shadow-button': 'inset 0 1px 0 0 rgba(190, 220, 255, 0.07), 0 1px 2px rgba(0, 4, 12, 0.32)',
      '--syntax-keyword': '#7cc0ff',
      '--syntax-string': '#7ce0a8',
      '--syntax-number': '#f0be72',
      '--syntax-type': '#8ee3f5',
    },
    canvasDot: '#26364b',
    minimapMask: 'rgba(11, 16, 23, 0.74)',
    terminalTheme: {
      background: '#0b1017',
      foreground: '#e6edf5',
      cursor: '#e6edf5',
      selectionBackground: 'rgba(124, 192, 255, 0.22)',
    },
  },
  {
    id: 'espresso',
    name: 'Warm Carbon',
    description: 'Soft warm charcoal dark',
    isLight: false,
    vars: {
      '--background': '#131110',
      '--surface-well': '#0d0b0a',
      '--content': '#171513',
      '--sidebar': '#1c1a17',
      '--card': '#24211e',
      '--border': '#2f2b27',
      '--card-border': '#3b3631',
      '--surface-highlight': 'rgba(255, 245, 232, 0.055)',
      '--foreground': '#f2ede7',
      '--muted-foreground': '#9f968c',
      '--primary': '#f2ede7',
      '--primary-foreground': '#131110',
      '--success': '#4ec285',
      '--warning': '#e3a84a',
      '--error': '#e26a63',
      '--link': '#8ec0f6',
      '--backdrop': 'rgba(10, 8, 7, 0.62)',
      '--shadow-panel': 'inset 0 1px 0 0 rgba(255, 245, 232, 0.055), 0 12px 30px -12px rgba(0, 0, 0, 0.68), 0 2px 6px rgba(0, 0, 0, 0.36)',
      '--shadow-card': 'inset 0 1px 0 0 rgba(255, 245, 232, 0.05), 0 4px 14px -4px rgba(0, 0, 0, 0.46), 0 1px 3px rgba(0, 0, 0, 0.28)',
      '--shadow-elevated': 'inset 0 1px 0 0 rgba(255, 245, 232, 0.075), 0 14px 32px -10px rgba(0, 0, 0, 0.64), 0 2px 8px rgba(0, 0, 0, 0.34)',
      '--shadow-popover': 'inset 0 1px 0 0 rgba(255, 245, 232, 0.07), 0 16px 38px -8px rgba(0, 0, 0, 0.68), 0 3px 8px rgba(0, 0, 0, 0.34)',
      '--shadow-inset': 'inset 0 1px 2px rgba(0, 0, 0, 0.34)',
      '--shadow-button': 'inset 0 1px 0 0 rgba(255, 245, 232, 0.06), 0 1px 2px rgba(0, 0, 0, 0.28)',
      '--syntax-keyword': '#9abdf5',
      '--syntax-string': '#8fd69f',
      '--syntax-number': '#ebb870',
      '--syntax-type': '#a8d5e5',
    },
    canvasDot: '#37322d',
    minimapMask: 'rgba(19, 17, 16, 0.74)',
    terminalTheme: {
      background: '#131110',
      foreground: '#f2ede7',
      cursor: '#f2ede7',
      selectionBackground: 'rgba(242, 237, 231, 0.2)',
    },
  },
  {
    id: 'daylight',
    name: 'Daylight',
    description: 'Clean crisp studio light',
    isLight: true,
    vars: {
      '--background': '#f5f6f8',
      '--surface-well': '#e8ecf2',
      '--content': '#eef0f4',
      '--sidebar': '#fbfcfd',
      '--card': '#ffffff',
      '--border': '#e3e7ee',
      '--card-border': '#d4dbe5',
      '--surface-highlight': 'rgba(255, 255, 255, 0.9)',
      '--foreground': '#14171f',
      '--muted-foreground': '#5e6675',
      '--primary': '#14171f',
      '--primary-foreground': '#ffffff',
      '--success': '#15844e',
      '--warning': '#b26e0c',
      '--error': '#c63535',
      '--link': '#1d5fd6',
      '--backdrop': 'rgba(15, 23, 42, 0.28)',
      '--shadow-panel': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.9), 0 6px 20px -8px rgba(15, 23, 42, 0.14), 0 1px 3px rgba(15, 23, 42, 0.08)',
      '--shadow-card': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.9), 0 3px 10px -4px rgba(15, 23, 42, 0.11), 0 1px 2px rgba(15, 23, 42, 0.06)',
      '--shadow-elevated': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.95), 0 10px 26px -8px rgba(15, 23, 42, 0.16), 0 2px 5px rgba(15, 23, 42, 0.08)',
      '--shadow-popover': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.95), 0 14px 34px -8px rgba(15, 23, 42, 0.2), 0 3px 8px rgba(15, 23, 42, 0.1)',
      '--shadow-inset': 'inset 0 1px 2px rgba(15, 23, 42, 0.06)',
      '--shadow-button': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.85), 0 1px 2px rgba(15, 23, 42, 0.07)',
      '--syntax-keyword': '#1d5fd6',
      '--syntax-string': '#137949',
      '--syntax-number': '#a65d08',
      '--syntax-type': '#0b6d8a',
    },
    canvasDot: '#cbd2de',
    minimapMask: 'rgba(238, 240, 244, 0.72)',
    terminalTheme: {
      background: '#f5f6f8',
      foreground: '#14171f',
      cursor: '#14171f',
      selectionBackground: 'rgba(29, 95, 214, 0.18)',
    },
  },
  {
    id: 'paper',
    name: 'Warm Paper',
    description: 'Editorial low-glare light',
    isLight: true,
    vars: {
      '--background': '#f4f1ea',
      '--surface-well': '#e7e1d4',
      '--content': '#ece7dc',
      '--sidebar': '#faf8f3',
      '--card': '#ffffff',
      '--border': '#e4ded2',
      '--card-border': '#d5ccbc',
      '--surface-highlight': 'rgba(255, 255, 255, 0.88)',
      '--foreground': '#1c1917',
      '--muted-foreground': '#686058',
      '--primary': '#1c1917',
      '--primary-foreground': '#faf8f3',
      '--success': '#187c4b',
      '--warning': '#aa680c',
      '--error': '#bd3636',
      '--link': '#2359bd',
      '--backdrop': 'rgba(28, 25, 23, 0.26)',
      '--shadow-panel': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.88), 0 6px 20px -8px rgba(28, 25, 23, 0.14), 0 1px 3px rgba(28, 25, 23, 0.08)',
      '--shadow-card': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.88), 0 3px 10px -4px rgba(28, 25, 23, 0.1), 0 1px 2px rgba(28, 25, 23, 0.06)',
      '--shadow-elevated': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.94), 0 10px 26px -8px rgba(28, 25, 23, 0.16), 0 2px 5px rgba(28, 25, 23, 0.08)',
      '--shadow-popover': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.94), 0 14px 34px -8px rgba(28, 25, 23, 0.2), 0 3px 8px rgba(28, 25, 23, 0.1)',
      '--shadow-inset': 'inset 0 1px 2px rgba(28, 25, 23, 0.06)',
      '--shadow-button': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.82), 0 1px 2px rgba(28, 25, 23, 0.07)',
      '--syntax-keyword': '#2359bd',
      '--syntax-string': '#197546',
      '--syntax-number': '#9c5a0a',
      '--syntax-type': '#11697c',
    },
    canvasDot: '#cec6b6',
    minimapMask: 'rgba(236, 231, 220, 0.72)',
    terminalTheme: {
      background: '#f4f1ea',
      foreground: '#1c1917',
      cursor: '#1c1917',
      selectionBackground: 'rgba(35, 89, 189, 0.18)',
    },
  },
];

export interface AccentPreset {
  id: AccentId;
  label: string;
  swatch: string;
  dark: string;
  light: string;
  darkForeground: string;
  lightForeground: string;
}

export const ACCENT_PRESETS: AccentPreset[] = [
  {
    id: 'default',
    label: 'Ink',
    swatch: '#9ca3af',
    dark: '#eef0f4',
    light: '#14171f',
    darkForeground: '#0d0e11',
    lightForeground: '#ffffff',
  },
  {
    id: 'indigo',
    label: 'Indigo',
    swatch: '#6366f1',
    dark: '#7578f8',
    light: '#4f46e5',
    darkForeground: '#ffffff',
    lightForeground: '#ffffff',
  },
  {
    id: 'sky',
    label: 'Sky',
    swatch: '#38bdf8',
    dark: '#38bdf8',
    light: '#0284c7',
    darkForeground: '#082032',
    lightForeground: '#ffffff',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    swatch: '#34d399',
    dark: '#34d399',
    light: '#059669',
    darkForeground: '#06281e',
    lightForeground: '#ffffff',
  },
  {
    id: 'amber',
    label: 'Amber',
    swatch: '#f59e0b',
    dark: '#f5a623',
    light: '#d97706',
    darkForeground: '#1a1102',
    lightForeground: '#ffffff',
  },
  {
    id: 'rose',
    label: 'Rose',
    swatch: '#f43f5e',
    dark: '#fb5b75',
    light: '#e11d48',
    darkForeground: '#ffffff',
    lightForeground: '#ffffff',
  },
  {
    id: 'violet',
    label: 'Violet',
    swatch: '#a78bfa',
    dark: '#a78bfa',
    light: '#7c3aed',
    darkForeground: '#13092b',
    lightForeground: '#ffffff',
  },
];

export const UI_FONT_PRESETS: { id: UiFontId; label: string; stack: string }[] = [
  {
    id: 'inter',
    label: 'Inter (Default)',
    stack: "Inter, 'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, sans-serif",
  },
  {
    id: 'segoe',
    label: 'Segoe UI Variable',
    stack: "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
  },
  {
    id: 'system',
    label: 'System Sans',
    stack: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  },
  {
    id: 'ibm-plex',
    label: 'IBM Plex Sans',
    stack: "'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif",
  },
  {
    id: 'mono-ui',
    label: 'Monospace UI',
    stack: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
  },
];

export const MONO_FONT_PRESETS: { id: MonoFontId; label: string; stack: string }[] = [
  {
    id: 'jetbrains',
    label: 'JetBrains Mono (Default)',
    stack: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
  },
  {
    id: 'cascadia',
    label: 'Cascadia Code',
    stack: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace",
  },
  {
    id: 'consolas',
    label: 'Consolas',
    stack: "Consolas, 'Lucida Console', monospace",
  },
  {
    id: 'fira',
    label: 'Fira Code',
    stack: "'Fira Code', 'Cascadia Code', Consolas, monospace",
  },
  {
    id: 'system-mono',
    label: 'System Monospace',
    stack: 'ui-monospace, SFMono-Regular, Consolas, monospace',
  },
];

export const RADIUS_PRESETS: {
  id: RadiusPreset;
  label: string;
  sm: string;
  md: string;
  lg: string;
  xl: string;
}[] = [
  { id: 'sharp', label: 'Sharp', sm: '2px', md: '4px', lg: '5px', xl: '6px' },
  { id: 'default', label: 'Default', sm: '4px', md: '6px', lg: '8px', xl: '10px' },
  { id: 'rounded', label: 'Rounded', sm: '6px', md: '8px', lg: '11px', xl: '14px' },
];

export const DENSITY_PRESETS: {
  id: DensityPreset;
  label: string;
  dockPad: string;
  sashSize: string;
}[] = [
  { id: 'compact', label: 'Compact', dockPad: '4px', sashSize: '5px' },
  { id: 'default', label: 'Default', dockPad: '7px', sashSize: '7px' },
  { id: 'comfortable', label: 'Comfortable', dockPad: '10px', sashSize: '8px' },
];

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, Math.round(val)));
}

export function normalizeAppearance(raw?: Partial<AppearanceConfig> | null): AppearanceConfig {
  const themeValid = THEME_PRESETS.some((t) => t.id === raw?.theme);
  const accentValid = ACCENT_PRESETS.some((a) => a.id === raw?.accentColor);
  const uiFontValid = UI_FONT_PRESETS.some((f) => f.id === raw?.uiFont);
  const monoFontValid = MONO_FONT_PRESETS.some((f) => f.id === raw?.monoFont);
  const radiusValid = RADIUS_PRESETS.some((r) => r.id === raw?.borderRadius);
  const densityValid = DENSITY_PRESETS.some((d) => d.id === raw?.uiDensity);

  return {
    theme: themeValid ? (raw!.theme as ThemeId) : DEFAULT_APPEARANCE.theme,
    accentColor: accentValid ? (raw!.accentColor as AccentId) : DEFAULT_APPEARANCE.accentColor,
    uiFont: uiFontValid ? (raw!.uiFont as UiFontId) : DEFAULT_APPEARANCE.uiFont,
    monoFont: monoFontValid ? (raw!.monoFont as MonoFontId) : DEFAULT_APPEARANCE.monoFont,
    uiFontSize: clampInt(raw?.uiFontSize, UI_FONT_MIN, UI_FONT_MAX, DEFAULT_APPEARANCE.uiFontSize),
    editorFontSize: clampInt(
      raw?.editorFontSize,
      EDITOR_FONT_MIN,
      EDITOR_FONT_MAX,
      DEFAULT_APPEARANCE.editorFontSize
    ),
    zoomPct: clampInt(raw?.zoomPct, ZOOM_MIN, ZOOM_MAX, DEFAULT_APPEARANCE.zoomPct),
    borderRadius: radiusValid
      ? (raw!.borderRadius as RadiusPreset)
      : DEFAULT_APPEARANCE.borderRadius,
    uiDensity: densityValid ? (raw!.uiDensity as DensityPreset) : DEFAULT_APPEARANCE.uiDensity,
    terminalCursorBlink:
      typeof raw?.terminalCursorBlink === 'boolean'
        ? raw.terminalCursorBlink
        : DEFAULT_APPEARANCE.terminalCursorBlink,
  };
}

export function getThemePreset(themeId: ThemeId): ThemePreset {
  return THEME_PRESETS.find((t) => t.id === themeId) ?? THEME_PRESETS[0];
}

export function getAccentPreset(accentId: AccentId): AccentPreset {
  return ACCENT_PRESETS.find((a) => a.id === accentId) ?? ACCENT_PRESETS[0];
}

export function resolveUiFontStack(uiFont: UiFontId): string {
  return UI_FONT_PRESETS.find((f) => f.id === uiFont)?.stack ?? UI_FONT_PRESETS[0].stack;
}

export function resolveMonoFontStack(monoFont: MonoFontId): string {
  return MONO_FONT_PRESETS.find((f) => f.id === monoFont)?.stack ?? MONO_FONT_PRESETS[0].stack;
}

export function applyAppearanceToDom(raw?: Partial<AppearanceConfig> | null): AppearanceConfig {
  const cfg = normalizeAppearance(raw);
  const theme = getThemePreset(cfg.theme);
  const accent = getAccentPreset(cfg.accentColor);
  const radius = RADIUS_PRESETS.find((r) => r.id === cfg.borderRadius) ?? RADIUS_PRESETS[1];
  const density = DENSITY_PRESETS.find((d) => d.id === cfg.uiDensity) ?? DENSITY_PRESETS[1];

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(theme.vars)) {
      root.style.setProperty(k, v);
    }

    const accentBg = theme.isLight ? accent.light : accent.dark;
    const accentFg = theme.isLight ? accent.lightForeground : accent.darkForeground;
    root.style.setProperty('--accent', accentBg);
    root.style.setProperty('--accent-foreground', accentFg);

    if (cfg.accentColor !== 'default') {
      root.style.setProperty('--primary', accentBg);
      root.style.setProperty('--primary-foreground', accentFg);
    }

    root.style.setProperty('--font-sans', resolveUiFontStack(cfg.uiFont));
    root.style.setProperty('--font-mono', resolveMonoFontStack(cfg.monoFont));
    root.style.setProperty('--ui-font-size', `${cfg.uiFontSize}px`);
    root.style.setProperty('--editor-font-size', `${cfg.editorFontSize}px`);
    root.style.setProperty('--radius-sm', radius.sm);
    root.style.setProperty('--radius-md', radius.md);
    root.style.setProperty('--radius-lg', radius.lg);
    root.style.setProperty('--radius-xl', radius.xl);
    root.style.setProperty('--dock-pad', density.dockPad);
    root.style.setProperty('--sash-size', density.sashSize);

    root.style.fontSize = `${cfg.uiFontSize + 2}px`;
    root.style.colorScheme = theme.isLight ? 'light' : 'dark';
    root.dataset.themeMode = theme.isLight ? 'light' : 'dark';
    root.dataset.theme = theme.id;

    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      root.style.zoom = '';
      void getCurrentWebview()
        .setZoom(cfg.zoomPct / 100)
        .catch(() => {});
    } else {
      root.style.zoom = `${cfg.zoomPct}%`;
    }
  }

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {
      /* Ignore storage quota or private-mode errors. */
    }
  }

  return cfg;
}

export function hydrateCachedAppearance(): AppearanceConfig {
  if (typeof localStorage === 'undefined') {
    return applyAppearanceToDom(DEFAULT_APPEARANCE);
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppearanceConfig>;
      return applyAppearanceToDom(parsed);
    }
  } catch {
    /* Fall back cleanly to defaults if cached JSON is corrupt. */
  }
  return applyAppearanceToDom(DEFAULT_APPEARANCE);
}
