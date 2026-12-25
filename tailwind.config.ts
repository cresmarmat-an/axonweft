import type { Config } from 'tailwindcss';

const alphaColor = (cssVar: string) =>
  `color-mix(in srgb, var(${cssVar}) calc(<alpha-value> * 100%), transparent)`;

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)', 'Space Grotesk Variable', 'Space Grotesk', 'Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'JetBrains Mono', 'Cascadia Code', 'Consolas', 'monospace'],
      },
      borderRadius: {
        sm: 'var(--radius-sm, 4px)',
        DEFAULT: 'var(--radius-sm, 4px)',
        md: 'var(--radius-md, 6px)',
        lg: 'var(--radius-lg, 8px)',
        xl: 'var(--radius-xl, 10px)',
        '2xl': 'var(--radius-2xl, 12px)',
        '3xl': 'var(--radius-2xl, 14px)',
      },
      opacity: {
        '12': '0.12',
        '92': '0.92',
      },
      colors: {
        background: alphaColor('--background'),
        'surface-well': alphaColor('--surface-well'),
        sidebar: alphaColor('--sidebar'),
        content: alphaColor('--content'),
        card: alphaColor('--card'),
        border: alphaColor('--border'),
        'card-border': alphaColor('--card-border'),
        foreground: alphaColor('--foreground'),
        'muted-foreground': alphaColor('--muted-foreground'),
        primary: alphaColor('--primary'),
        'primary-foreground': alphaColor('--primary-foreground'),
        accent: alphaColor('--accent'),
        'accent-foreground': alphaColor('--accent-foreground'),
        success: alphaColor('--success'),
        warning: alphaColor('--warning'),
        error: alphaColor('--error'),
        link: alphaColor('--link'),
      },
    },
  },
  plugins: [],
};

export default config;
