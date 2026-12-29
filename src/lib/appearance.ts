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
export const CORNER_RADIUS_MIN = 0;
export const CORNER_RADIUS_MAX = 24;
export const CORNER_RADIUS_DEFAULT = 5;

const STORAGE_KEY = 'axonweft:appearance';
export const CURRENT_THEME_VERSION = 5;

export const DEFAULT_APPEARANCE: AppearanceConfig = {
  theme: 'axon',
  accentColor: 'default',
  uiFont: 'space-grotesk',
  monoFont: 'space-grotesk',
  uiFontSize: 13,
  editorFontSize: 13,
  zoomPct: 100,
  borderRadius: 'default',
  cornerRadiusPx: CORNER_RADIUS_DEFAULT,
  uiDensity: 'default',
  terminalCursorBlink: true,
  themeVersion: CURRENT_THEME_VERSION,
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
    id: 'axon',
    name: 'Axonweft',
    description: 'Smoked glass & cyan',
    isLight: false,
    vars: {
      '--background': '#0b0f17',
      '--surface-well': '#080b12',
      '--content': '#0d121c',
      '--sidebar': '#121826',
      '--card': '#182133',
      '--border': 'transparent',
      '--card-border': 'transparent',
      '--surface-highlight': 'rgba(255, 255, 255, 0.10)',
      '--bevel-top': 'rgba(255, 255, 255, 0.24)',
      '--bevel-bottom': 'rgba(2, 6, 16, 0.56)',
      '--surface-sheen': 'rgba(255, 255, 255, 0.065)',
      '--glass-panel-bg': 'rgba(18, 26, 42, 0.34)',
      '--glass-card-bg': 'rgba(26, 36, 56, 0.38)',
      '--glass-pill-bg': 'rgba(32, 44, 68, 0.44)',
      '--glass-modal-bg': 'rgba(15, 22, 36, 0.62)',
      '--glass-rim-1': 'rgba(255, 255, 255, 0.38)',
      '--glass-rim-2': 'rgba(255, 255, 255, 0.06)',
      '--glass-rim-3': 'rgba(82, 214, 255, 0.32)',
      '--ambient-1': 'rgba(36, 198, 255, 0.36)',
      '--ambient-2': 'rgba(116, 120, 255, 0.30)',
      '--ambient-3': 'rgba(32, 226, 194, 0.24)',
      '--foreground': '#f3f7ff',
      '--muted-foreground': '#90a0bc',
      '--primary': '#2ec4f6',
      '--primary-foreground': '#031524',
      '--accent': '#45d7ff',
      '--accent-foreground': '#031524',
      '--success': '#32d78d',
      '--warning': '#f2bc5a',
      '--error': '#f26979',
      '--link': '#74dcff',
      '--backdrop': 'rgba(4, 7, 14, 0.62)',
      '--shadow-panel': '0 10px 24px -8px rgba(0, 2, 10, 0.58), 0 2px 8px -2px rgba(0, 4, 16, 0.34)',
      '--shadow-card': '0 7px 18px -6px rgba(0, 3, 12, 0.52), 0 2px 6px -2px rgba(0, 3, 12, 0.30)',
      '--shadow-elevated': '0 12px 28px -8px rgba(0, 2, 12, 0.62), 0 3px 10px -3px rgba(0, 4, 18, 0.36)',
      '--shadow-popover': '0 16px 36px -10px rgba(0, 2, 10, 0.72), 0 5px 12px -4px rgba(0, 3, 14, 0.40)',
      '--shadow-inset': 'inset 0 2px 5px rgba(0, 3, 12, 0.42)',
      '--shadow-button': '0 3px 8px -3px rgba(0, 2, 12, 0.46)',
      '--syntax-keyword': '#62c0ff',
      '--syntax-string': '#6ee7b7',
      '--syntax-number': '#f5c76e',
      '--syntax-type': '#84ecff',
    },
    canvasDot: '#1b263d',
    minimapMask: 'rgba(11, 15, 23, 0.78)',
    terminalTheme: {
      background: '#0b0f17',
      foreground: '#f3f7ff',
      cursor: '#45d7ff',
      selectionBackground: 'rgba(46, 196, 246, 0.26)',
    },
  },
  {
    id: 'champagne',
    name: 'Champagne Noir',
    description: 'Smoked noir & gold',
    isLight: false,
    vars: {
      '--background': '#0e0d0c',
      '--surface-well': '#090807',
      '--content': '#12100e',
      '--sidebar': '#181613',
      '--card': '#211e1a',
      '--border': 'transparent',
      '--card-border': 'transparent',
      '--surface-highlight': 'rgba(255, 244, 224, 0.10)',
      '--bevel-top': 'rgba(255, 244, 222, 0.24)',
      '--bevel-bottom': 'rgba(0, 0, 0, 0.56)',
      '--surface-sheen': 'rgba(255, 240, 210, 0.06)',
      '--glass-panel-bg': 'rgba(26, 22, 18, 0.36)',
      '--glass-card-bg': 'rgba(38, 32, 26, 0.40)',
      '--glass-pill-bg': 'rgba(46, 39, 32, 0.46)',
      '--glass-modal-bg': 'rgba(22, 18, 15, 0.64)',
      '--glass-rim-1': 'rgba(255, 246, 226, 0.38)',
      '--glass-rim-2': 'rgba(255, 240, 210, 0.06)',
      '--glass-rim-3': 'rgba(235, 200, 132, 0.34)',
      '--ambient-1': 'rgba(236, 194, 114, 0.32)',
      '--ambient-2': 'rgba(190, 122, 74, 0.26)',
      '--ambient-3': 'rgba(108, 162, 228, 0.20)',
      '--foreground': '#f7f3eb',
      '--muted-foreground': '#9e9485',
      '--primary': '#ddb975',
      '--primary-foreground': '#141008',
      '--accent': '#ebd094',
      '--accent-foreground': '#141008',
      '--success': '#46c88a',
      '--warning': '#e5a849',
      '--error': '#e36868',
      '--link': '#ebd094',
      '--backdrop': 'rgba(5, 4, 3, 0.64)',
      '--shadow-panel': '0 10px 24px -8px rgba(0, 0, 0, 0.58)',
      '--shadow-card': '0 7px 18px -6px rgba(0, 0, 0, 0.50)',
      '--shadow-elevated': '0 12px 28px -8px rgba(0, 0, 0, 0.62)',
      '--shadow-popover': '0 16px 36px -10px rgba(0, 0, 0, 0.72)',
      '--shadow-inset': 'inset 0 2px 5px rgba(0, 0, 0, 0.44)',
      '--shadow-button': '0 3px 8px -3px rgba(0, 0, 0, 0.46)',
      '--syntax-keyword': '#ebd094',
      '--syntax-string': '#8fd6a5',
      '--syntax-number': '#f0b673',
      '--syntax-type': '#b5d6f5',
    },
    canvasDot: '#2a2620',
    minimapMask: 'rgba(14, 13, 12, 0.78)',
    terminalTheme: {
      background: '#0e0d0c',
      foreground: '#f7f3eb',
      cursor: '#ddb975',
      selectionBackground: 'rgba(221, 185, 117, 0.26)',
    },
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    description: 'Neutral liquid glass',
    isLight: false,
    vars: {
      '--background': '#0e1014',
      '--surface-well': '#090b0e',
      '--content': '#111419',
      '--sidebar': '#161a21',
      '--card': '#1e232c',
      '--border': 'transparent',
      '--card-border': 'transparent',
      '--surface-highlight': 'rgba(255, 255, 255, 0.09)',
      '--bevel-top': 'rgba(255, 255, 255, 0.24)',
      '--bevel-bottom': 'rgba(0, 0, 0, 0.54)',
      '--surface-sheen': 'rgba(255, 255, 255, 0.06)',
      '--glass-panel-bg': 'rgba(22, 26, 33, 0.66)',
      '--glass-card-bg': 'rgba(30, 35, 44, 0.56)',
      '--glass-pill-bg': 'rgba(36, 42, 53, 0.58)',
      '--glass-modal-bg': 'rgba(20, 24, 30, 0.80)',
      '--glass-rim-1': 'rgba(255, 255, 255, 0.34)',
      '--glass-rim-2': 'rgba(255, 255, 255, 0.06)',
      '--glass-rim-3': 'rgba(180, 204, 255, 0.22)',
      '--ambient-1': 'rgba(130, 170, 255, 0.12)',
      '--ambient-2': 'rgba(170, 130, 255, 0.10)',
      '--ambient-3': 'rgba(90, 210, 185, 0.07)',
      '--foreground': '#f3f5f8',
      '--muted-foreground': '#949ca9',
      '--primary': '#f3f5f8',
      '--primary-foreground': '#0b0d11',
      '--success': '#34d399',
      '--warning': '#e5a849',
      '--error': '#e56565',
      '--link': '#80b8ff',
      '--backdrop': 'rgba(4, 5, 8, 0.64)',
      '--shadow-panel': '0 10px 24px -8px rgba(0, 0, 0, 0.56)',
      '--shadow-card': '0 7px 18px -6px rgba(0, 0, 0, 0.48)',
      '--shadow-elevated': '0 12px 28px -8px rgba(0, 0, 0, 0.60)',
      '--shadow-popover': '0 16px 36px -10px rgba(0, 0, 0, 0.70)',
      '--shadow-inset': 'inset 0 2px 5px rgba(0, 0, 0, 0.42)',
      '--shadow-button': '0 3px 8px -3px rgba(0, 0, 0, 0.44)',
      '--syntax-keyword': '#89b4fa',
      '--syntax-string': '#7fd49c',
      '--syntax-number': '#e5b567',
      '--syntax-type': '#9cdcfe',
    },
    canvasDot: '#242934',
    minimapMask: 'rgba(14, 16, 20, 0.76)',
    terminalTheme: {
      background: '#0e1014',
      foreground: '#f3f5f8',
      cursor: '#f3f5f8',
      selectionBackground: 'rgba(243, 245, 248, 0.22)',
    },
  },
  {
    id: 'graphite',
    name: 'Graphite',
    description: 'Frosted zinc glass',
    isLight: false,
    vars: {
      '--background': '#131418',
      '--surface-well': '#0c0d10',
      '--content': '#16171c',
      '--sidebar': '#1c1e24',
      '--card': '#252730',
      '--border': 'transparent',
      '--card-border': 'transparent',
      '--surface-highlight': 'rgba(255, 255, 255, 0.09)',
      '--bevel-top': 'rgba(255, 255, 255, 0.24)',
      '--bevel-bottom': 'rgba(0, 0, 0, 0.52)',
      '--surface-sheen': 'rgba(255, 255, 255, 0.06)',
      '--glass-panel-bg': 'rgba(28, 30, 38, 0.66)',
      '--glass-card-bg': 'rgba(37, 40, 50, 0.56)',
      '--glass-pill-bg': 'rgba(44, 48, 60, 0.58)',
      '--glass-modal-bg': 'rgba(24, 26, 33, 0.80)',
      '--glass-rim-1': 'rgba(255, 255, 255, 0.34)',
      '--glass-rim-2': 'rgba(255, 255, 255, 0.06)',
      '--glass-rim-3': 'rgba(140, 190, 255, 0.24)',
      '--ambient-1': 'rgba(96, 165, 250, 0.14)',
      '--ambient-2': 'rgba(167, 139, 250, 0.12)',
      '--ambient-3': 'rgba(52, 211, 153, 0.08)',
      '--foreground': '#f5f5f7',
      '--muted-foreground': '#9c9ea9',
      '--primary': '#3b82f6',
      '--primary-foreground': '#ffffff',
      '--accent': '#60a5fa',
      '--accent-foreground': '#ffffff',
      '--success': '#34c759',
      '--warning': '#e5a849',
      '--error': '#ef4444',
      '--link': '#7ab8ff',
      '--backdrop': 'rgba(6, 7, 10, 0.62)',
      '--shadow-panel': '0 10px 24px -8px rgba(0, 0, 0, 0.54)',
      '--shadow-card': '0 7px 18px -6px rgba(0, 0, 0, 0.46)',
      '--shadow-elevated': '0 12px 28px -8px rgba(0, 0, 0, 0.58)',
      '--shadow-popover': '0 16px 36px -10px rgba(0, 0, 0, 0.68)',
      '--shadow-inset': 'inset 0 2px 5px rgba(0, 0, 0, 0.40)',
      '--shadow-button': '0 3px 8px -3px rgba(0, 0, 0, 0.42)',
      '--syntax-keyword': '#93baff',
      '--syntax-string': '#7ed6a3',
      '--syntax-number': '#ebbc70',
      '--syntax-type': '#a3dcff',
    },
    canvasDot: '#303038',
    minimapMask: 'rgba(19, 20, 24, 0.74)',
    terminalTheme: {
      background: '#131418',
      foreground: '#f5f5f7',
      cursor: '#60a5fa',
      selectionBackground: 'rgba(96, 165, 250, 0.24)',
    },
  },
  {
    id: 'midnight',
    name: 'Midnight',
    description: 'Deep sapphire glass',
    isLight: false,
    vars: {
      '--background': '#0a101a',
      '--surface-well': '#060a11',
      '--content': '#0d1522',
      '--sidebar': '#121d2e',
      '--card': '#19273d',
      '--border': 'transparent',
      '--card-border': 'transparent',
      '--surface-highlight': 'rgba(200, 232, 255, 0.10)',
      '--bevel-top': 'rgba(220, 240, 255, 0.24)',
      '--bevel-bottom': 'rgba(0, 5, 16, 0.56)',
      '--surface-sheen': 'rgba(190, 225, 255, 0.065)',
      '--glass-panel-bg': 'rgba(18, 29, 46, 0.66)',
      '--glass-card-bg': 'rgba(25, 39, 61, 0.56)',
      '--glass-pill-bg': 'rgba(30, 47, 74, 0.58)',
      '--glass-modal-bg': 'rgba(15, 25, 40, 0.80)',
      '--glass-rim-1': 'rgba(225, 242, 255, 0.34)',
      '--glass-rim-2': 'rgba(190, 225, 255, 0.06)',
      '--glass-rim-3': 'rgba(116, 185, 255, 0.28)',
      '--ambient-1': 'rgba(86, 164, 255, 0.16)',
      '--ambient-2': 'rgba(124, 112, 255, 0.14)',
      '--ambient-3': 'rgba(56, 204, 180, 0.09)',
      '--foreground': '#e9f0fa',
      '--muted-foreground': '#899db8',
      '--primary': '#74b9ff',
      '--primary-foreground': '#061120',
      '--accent': '#8ac7ff',
      '--accent-foreground': '#061120',
      '--success': '#3fc488',
      '--warning': '#e0a744',
      '--error': '#e56868',
      '--link': '#74b9ff',
      '--backdrop': 'rgba(4, 8, 16, 0.64)',
      '--shadow-panel': '0 10px 24px -8px rgba(0, 4, 16, 0.58)',
      '--shadow-card': '0 7px 18px -6px rgba(0, 4, 16, 0.50)',
      '--shadow-elevated': '0 12px 28px -8px rgba(0, 4, 16, 0.62)',
      '--shadow-popover': '0 16px 36px -10px rgba(0, 4, 16, 0.72)',
      '--shadow-inset': 'inset 0 2px 5px rgba(0, 4, 16, 0.42)',
      '--shadow-button': '0 3px 8px -3px rgba(0, 4, 16, 0.46)',
      '--syntax-keyword': '#7cc0ff',
      '--syntax-string': '#7ce0a8',
      '--syntax-number': '#f0be72',
      '--syntax-type': '#8ee3f5',
    },
    canvasDot: '#26364b',
    minimapMask: 'rgba(10, 16, 26, 0.76)',
    terminalTheme: {
      background: '#0a101a',
      foreground: '#e9f0fa',
      cursor: '#74b9ff',
      selectionBackground: 'rgba(116, 185, 255, 0.24)',
    },
  },
  {
    id: 'espresso',
    name: 'Warm Carbon',
    description: 'Smoked amber carbon',
    isLight: false,
    vars: {
      '--background': '#14110f',
      '--surface-well': '#0c0a09',
      '--content': '#181512',
      '--sidebar': '#1f1c18',
      '--card': '#292520',
      '--border': 'transparent',
      '--card-border': 'transparent',
      '--surface-highlight': 'rgba(255, 245, 232, 0.09)',
      '--bevel-top': 'rgba(255, 245, 232, 0.22)',
      '--bevel-bottom': 'rgba(0, 0, 0, 0.54)',
      '--surface-sheen': 'rgba(255, 245, 232, 0.055)',
      '--glass-panel-bg': 'rgba(31, 28, 24, 0.68)',
      '--glass-card-bg': 'rgba(41, 37, 32, 0.58)',
      '--glass-pill-bg': 'rgba(48, 43, 37, 0.60)',
      '--glass-modal-bg': 'rgba(28, 25, 21, 0.82)',
      '--glass-rim-1': 'rgba(255, 246, 232, 0.32)',
      '--glass-rim-2': 'rgba(255, 240, 220, 0.06)',
      '--glass-rim-3': 'rgba(235, 184, 112, 0.24)',
      '--ambient-1': 'rgba(227, 168, 74, 0.12)',
      '--ambient-2': 'rgba(196, 118, 86, 0.10)',
      '--ambient-3': 'rgba(140, 178, 224, 0.07)',
      '--foreground': '#f4efe9',
      '--muted-foreground': '#a49a8f',
      '--primary': '#f4efe9',
      '--primary-foreground': '#14110f',
      '--success': '#4ec285',
      '--warning': '#e3a84a',
      '--error': '#e26a63',
      '--link': '#8ec0f6',
      '--backdrop': 'rgba(8, 6, 5, 0.64)',
      '--shadow-panel': '0 10px 24px -8px rgba(0, 0, 0, 0.55)',
      '--shadow-card': '0 7px 18px -6px rgba(0, 0, 0, 0.48)',
      '--shadow-elevated': '0 12px 28px -8px rgba(0, 0, 0, 0.60)',
      '--shadow-popover': '0 16px 36px -10px rgba(0, 0, 0, 0.70)',
      '--shadow-inset': 'inset 0 2px 5px rgba(0, 0, 0, 0.42)',
      '--shadow-button': '0 3px 8px -3px rgba(0, 0, 0, 0.44)',
      '--syntax-keyword': '#9abdf5',
      '--syntax-string': '#8fd69f',
      '--syntax-number': '#ebb870',
      '--syntax-type': '#a8d5e5',
    },
    canvasDot: '#37322d',
    minimapMask: 'rgba(20, 17, 15, 0.76)',
    terminalTheme: {
      background: '#14110f',
      foreground: '#f4efe9',
      cursor: '#f4efe9',
      selectionBackground: 'rgba(244, 239, 233, 0.2)',
    },
  },
  {
    id: 'daylight',
    name: 'Daylight',
    description: 'Frosted crystal light',
    isLight: true,
    vars: {
      '--background': '#f5f6f8',
      '--surface-well': '#e2e8f2',
      '--content': '#eef2f8',
      '--sidebar': '#f9fbfe',
      '--card': '#ffffff',
      '--border': 'transparent',
      '--card-border': 'transparent',
      '--surface-highlight': 'rgba(255, 255, 255, 0.96)',
      '--bevel-top': 'rgba(255, 255, 255, 0.98)',
      '--bevel-bottom': 'rgba(15, 23, 42, 0.08)',
      '--surface-sheen': 'rgba(255, 255, 255, 0.78)',
      '--glass-panel-bg': 'rgba(255, 255, 255, 0.72)',
      '--glass-card-bg': 'rgba(255, 255, 255, 0.68)',
      '--glass-pill-bg': 'rgba(255, 255, 255, 0.78)',
      '--glass-modal-bg': 'rgba(252, 254, 255, 0.86)',
      '--glass-rim-1': 'rgba(255, 255, 255, 0.98)',
      '--glass-rim-2': 'rgba(15, 23, 42, 0.08)',
      '--glass-rim-3': 'rgba(14, 165, 233, 0.24)',
      '--ambient-1': 'rgba(56, 189, 248, 0.18)',
      '--ambient-2': 'rgba(99, 102, 241, 0.14)',
      '--ambient-3': 'rgba(52, 211, 153, 0.10)',
      '--foreground': '#14171f',
      '--muted-foreground': '#5a6374',
      '--primary': '#0284c7',
      '--primary-foreground': '#ffffff',
      '--accent': '#0284c7',
      '--accent-foreground': '#ffffff',
      '--success': '#15844e',
      '--warning': '#b26e0c',
      '--error': '#c63535',
      '--link': '#1d5fd6',
      '--backdrop': 'rgba(15, 23, 42, 0.28)',
      '--shadow-panel': '0 8px 20px -8px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.06)',
      '--shadow-card': '0 5px 14px -6px rgba(15, 23, 42, 0.10)',
      '--shadow-elevated': '0 10px 24px -8px rgba(15, 23, 42, 0.14)',
      '--shadow-popover': '0 14px 32px -8px rgba(15, 23, 42, 0.18)',
      '--shadow-inset': 'inset 0 1px 3px rgba(15, 23, 42, 0.08)',
      '--shadow-button': '0 2px 6px -2px rgba(15, 23, 42, 0.10)',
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
      cursor: '#0284c7',
      selectionBackground: 'rgba(2, 132, 199, 0.18)',
    },
  },
  {
    id: 'paper',
    name: 'Warm Paper',
    description: 'Warm frosted cream',
    isLight: true,
    vars: {
      '--background': '#f4f1ea',
      '--surface-well': '#e4ddd0',
      '--content': '#eee9df',
      '--sidebar': '#fbf9f5',
      '--card': '#ffffff',
      '--border': 'transparent',
      '--card-border': 'transparent',
      '--surface-highlight': 'rgba(255, 255, 255, 0.94)',
      '--bevel-top': 'rgba(255, 255, 255, 0.96)',
      '--bevel-bottom': 'rgba(28, 25, 23, 0.07)',
      '--surface-sheen': 'rgba(255, 255, 255, 0.72)',
      '--glass-panel-bg': 'rgba(253, 251, 247, 0.74)',
      '--glass-card-bg': 'rgba(255, 254, 252, 0.70)',
      '--glass-pill-bg': 'rgba(255, 254, 251, 0.80)',
      '--glass-modal-bg': 'rgba(252, 250, 245, 0.88)',
      '--glass-rim-1': 'rgba(255, 255, 255, 0.96)',
      '--glass-rim-2': 'rgba(28, 25, 23, 0.08)',
      '--glass-rim-3': 'rgba(180, 128, 48, 0.22)',
      '--ambient-1': 'rgba(217, 169, 92, 0.16)',
      '--ambient-2': 'rgba(168, 132, 102, 0.12)',
      '--ambient-3': 'rgba(92, 160, 180, 0.08)',
      '--foreground': '#1c1917',
      '--muted-foreground': '#686058',
      '--primary': '#1c1917',
      '--primary-foreground': '#faf8f3',
      '--success': '#187c4b',
      '--warning': '#aa680c',
      '--error': '#bd3636',
      '--link': '#2359bd',
      '--backdrop': 'rgba(28, 25, 23, 0.28)',
      '--shadow-panel': '0 8px 20px -8px rgba(28, 25, 23, 0.12)',
      '--shadow-card': '0 5px 14px -6px rgba(28, 25, 23, 0.10)',
      '--shadow-elevated': '0 10px 24px -8px rgba(28, 25, 23, 0.14)',
      '--shadow-popover': '0 14px 32px -8px rgba(28, 25, 23, 0.17)',
      '--shadow-inset': 'inset 0 1px 3px rgba(28, 25, 23, 0.08)',
      '--shadow-button': '0 2px 6px -2px rgba(28, 25, 23, 0.10)',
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
    label: 'Theme',
    swatch: '#2ec4f6',
    dark: '#eef0f4',
    light: '#14171f',
    darkForeground: '#0d0e11',
    lightForeground: '#ffffff',
  },
  {
    id: 'cyan',
    label: 'Axon Cyan',
    swatch: '#2ec4f6',
    dark: '#2ec4f6',
    light: '#0284c7',
    darkForeground: '#031524',
    lightForeground: '#ffffff',
  },
  {
    id: 'champagne',
    label: 'Champagne',
    swatch: '#ddb975',
    dark: '#ddb975',
    light: '#a47926',
    darkForeground: '#141008',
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

export const FONT_PRESETS: { id: UiFontId; label: string; stack: string }[] = [
  {
    id: 'space-grotesk',
    label: 'Space Grotesk (Default)',
    stack: "'Space Grotesk Variable', 'Space Grotesk', Inter, 'Segoe UI', system-ui, sans-serif",
  },
  {
    id: 'inter',
    label: 'Inter',
    stack: "Inter, 'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, sans-serif",
  },
  {
    id: 'segoe',
    label: 'Segoe UI Variable',
    stack: "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
  },
  {
    id: 'ibm-plex',
    label: 'IBM Plex Sans',
    stack: "'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif",
  },
  {
    id: 'jetbrains',
    label: 'JetBrains Mono',
    stack: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
  },
  {
    id: 'cascadia',
    label: 'Cascadia Code',
    stack: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace",
  },
  {
    id: 'fira',
    label: 'Fira Code',
    stack: "'Fira Code', 'Cascadia Code', Consolas, monospace",
  },
  {
    id: 'consolas',
    label: 'Consolas',
    stack: "Consolas, 'Lucida Console', monospace",
  },
  {
    id: 'system',
    label: 'System Default',
    stack: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  },
];

/* Both UI and Code & Terminal selectors share the exact same font preset list. */
export const UI_FONT_PRESETS = FONT_PRESETS;
export const MONO_FONT_PRESETS = FONT_PRESETS;

export const RADIUS_PRESETS: {
  id: RadiusPreset;
  label: string;
  px: number;
  sm: string;
  md: string;
  lg: string;
  xl: string;
  xxl: string;
}[] = [
  { id: 'sharp', label: 'Sharp', px: 2, sm: '1px', md: '1px', lg: '2px', xl: '2px', xxl: '3px' },
  { id: 'default', label: 'Default (5px)', px: 5, sm: '2px', md: '3px', lg: '4px', xl: '5px', xxl: '6px' },
  { id: 'rounded', label: 'Soft', px: 16, sm: '7px', md: '10px', lg: '14px', xl: '16px', xxl: '20px' },
];

export const DENSITY_PRESETS: {
  id: DensityPreset;
  label: string;
  dockPad: string;
  sashSize: string;
}[] = [
  { id: 'compact', label: 'Compact', dockPad: '6px', sashSize: '6px' },
  { id: 'default', label: 'Balanced', dockPad: '10px', sashSize: '8px' },
  { id: 'comfortable', label: 'Airy', dockPad: '14px', sashSize: '9px' },
];

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, Math.round(val)));
}

/*
    Compute proportional CSS corner-radius tokens from the continuous
    0..24px UI edge slider. At 0px, all corners flatten to crisp 90-degree edges.
*/
export function computeRadiusTokens(cornerRadiusPx: number): {
  sm: string;
  md: string;
  lg: string;
  xl: string;
  xxl: string;
} {
  const px = clampInt(cornerRadiusPx, CORNER_RADIUS_MIN, CORNER_RADIUS_MAX, CORNER_RADIUS_DEFAULT);
  if (px === 0) {
    return { sm: '0px', md: '0px', lg: '0px', xl: '0px', xxl: '0px' };
  }
  return {
    sm: `${Math.max(1, Math.round(px * 0.42))}px`,
    md: `${Math.max(2, Math.round(px * 0.65))}px`,
    lg: `${Math.max(3, Math.round(px * 0.85))}px`,
    xl: `${px}px`,
    xxl: `${Math.min(30, Math.round(px * 1.25))}px`,
  };
}

function presetToCornerPx(preset: RadiusPreset): number {
  if (preset === 'sharp') return 2;
  if (preset === 'rounded') return 16;
  return CORNER_RADIUS_DEFAULT;
}

function cornerPxToPreset(px: number): RadiusPreset {
  if (px <= 3) return 'sharp';
  if (px >= 14) return 'rounded';
  return 'default';
}

export function normalizeAppearance(raw?: Partial<AppearanceConfig> | null): AppearanceConfig {
  const themeValid = THEME_PRESETS.some((t) => t.id === raw?.theme);
  const accentValid = ACCENT_PRESETS.some((a) => a.id === raw?.accentColor);
  const uiFontValid = UI_FONT_PRESETS.some((f) => f.id === raw?.uiFont);
  const monoFontValid = MONO_FONT_PRESETS.some((f) => f.id === raw?.monoFont);
  const radiusValid = RADIUS_PRESETS.some((r) => r.id === raw?.borderRadius);
  const densityValid = DENSITY_PRESETS.some((d) => d.id === raw?.uiDensity);

  const rawVersion = typeof raw?.themeVersion === 'number' ? raw.themeVersion : 0;
  let resolvedTheme: ThemeId = themeValid
    ? (raw!.theme as ThemeId)
    : DEFAULT_APPEARANCE.theme;
  const resolvedAccent: AccentId = accentValid
    ? (raw!.accentColor as AccentId)
    : DEFAULT_APPEARANCE.accentColor;

  if (raw && rawVersion < 2 && resolvedTheme === 'obsidian' && resolvedAccent === 'default') {
    resolvedTheme = 'axon';
  }

  let resolvedUiFont: UiFontId =
    raw?.uiFont === 'mono-ui'
      ? 'jetbrains'
      : raw?.uiFont === 'system-mono'
        ? 'system'
        : uiFontValid
          ? (raw!.uiFont as UiFontId)
          : DEFAULT_APPEARANCE.uiFont;
  if (raw && rawVersion < 3 && resolvedUiFont === 'inter') {
    resolvedUiFont = 'space-grotesk';
  }

  let resolvedMonoFont: MonoFontId =
    raw?.monoFont === 'mono-ui'
      ? 'jetbrains'
      : raw?.monoFont === 'system-mono'
        ? 'system'
        : monoFontValid
          ? (raw!.monoFont as MonoFontId)
          : DEFAULT_APPEARANCE.monoFont;
  if (raw && rawVersion < 5 && resolvedMonoFont === 'jetbrains') {
    resolvedMonoFont = 'space-grotesk';
  }

  const fallbackPreset: RadiusPreset = radiusValid
    ? (raw!.borderRadius as RadiusPreset)
    : DEFAULT_APPEARANCE.borderRadius;
  const hasNumericCorner =
    typeof raw?.cornerRadiusPx === 'number' && Number.isFinite(raw.cornerRadiusPx);
  let resolvedCornerPx = hasNumericCorner
    ? clampInt(raw!.cornerRadiusPx, CORNER_RADIUS_MIN, CORNER_RADIUS_MAX, CORNER_RADIUS_DEFAULT)
    : presetToCornerPx(fallbackPreset);
  if (raw && rawVersion < 4 && resolvedCornerPx === 14) {
    resolvedCornerPx = CORNER_RADIUS_DEFAULT;
  }
  const resolvedBorderRadius: RadiusPreset = hasNumericCorner
    ? cornerPxToPreset(resolvedCornerPx)
    : fallbackPreset;

  return {
    theme: resolvedTheme,
    accentColor: resolvedAccent,
    uiFont: resolvedUiFont,
    monoFont: resolvedMonoFont,
    uiFontSize: clampInt(raw?.uiFontSize, UI_FONT_MIN, UI_FONT_MAX, DEFAULT_APPEARANCE.uiFontSize),
    editorFontSize: clampInt(
      raw?.editorFontSize,
      EDITOR_FONT_MIN,
      EDITOR_FONT_MAX,
      DEFAULT_APPEARANCE.editorFontSize
    ),
    zoomPct: clampInt(raw?.zoomPct, ZOOM_MIN, ZOOM_MAX, DEFAULT_APPEARANCE.zoomPct),
    borderRadius: resolvedBorderRadius,
    cornerRadiusPx: resolvedCornerPx,
    uiDensity: densityValid ? (raw!.uiDensity as DensityPreset) : DEFAULT_APPEARANCE.uiDensity,
    terminalCursorBlink:
      typeof raw?.terminalCursorBlink === 'boolean'
        ? raw.terminalCursorBlink
        : DEFAULT_APPEARANCE.terminalCursorBlink,
    themeVersion: CURRENT_THEME_VERSION,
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
  const radius = computeRadiusTokens(cfg.cornerRadiusPx ?? CORNER_RADIUS_DEFAULT);
  const density = DENSITY_PRESETS.find((d) => d.id === cfg.uiDensity) ?? DENSITY_PRESETS[1];

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(theme.vars)) {
      root.style.setProperty(k, v);
    }

    if (cfg.accentColor !== 'default') {
      const accentBg = theme.isLight ? accent.light : accent.dark;
      const accentFg = theme.isLight ? accent.lightForeground : accent.darkForeground;
      root.style.setProperty('--accent', accentBg);
      root.style.setProperty('--accent-foreground', accentFg);
      root.style.setProperty('--primary', accentBg);
      root.style.setProperty('--primary-foreground', accentFg);
    } else if (!theme.vars['--accent']) {
      const fallbackBg = theme.isLight ? accent.light : accent.dark;
      const fallbackFg = theme.isLight ? accent.lightForeground : accent.darkForeground;
      root.style.setProperty('--accent', fallbackBg);
      root.style.setProperty('--accent-foreground', fallbackFg);
    }

    root.style.setProperty('--font-sans', resolveUiFontStack(cfg.uiFont));
    root.style.setProperty('--font-mono', resolveMonoFontStack(cfg.monoFont));
    root.style.setProperty('--ui-font-size', `${cfg.uiFontSize}px`);
    root.style.setProperty('--editor-font-size', `${cfg.editorFontSize}px`);
    root.style.setProperty('--radius-sm', radius.sm);
    root.style.setProperty('--radius-md', radius.md);
    root.style.setProperty('--radius-lg', radius.lg);
    root.style.setProperty('--radius-xl', radius.xl);
    root.style.setProperty('--radius-2xl', radius.xxl);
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
