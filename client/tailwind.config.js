/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#F6F3EC',
        stone: {
          surface: '#EFEAE0',
          deep: '#E6DFD1',
          line: '#DDD6C7',
          strong: '#C9BFA9',
        },
        ink: {
          DEFAULT: '#1C1917',
          muted: '#57534E',
          subtle: '#78716C',
        },
        terracotta: {
          DEFAULT: '#D14D28',
          hover: '#BA411F',
          soft: '#F8E3DC',
        },
        sage: {
          DEFAULT: '#3D6B59',
          light: '#4F8A70',
          soft: '#E1ECE7',
        },
        ochre: {
          DEFAULT: '#C88A2B',
          soft: '#F5EBD8',
        },
        studio: {
          bg: '#141210',
          surface: '#1F1C19',
          border: '#2C2723',
          ivory: '#F4EFE6',
        },
      },
      fontFamily: {
        serif: ['Fraunces', 'Georgia', 'serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        tactile: '0 2px 0 0 #C9BFA9, 0 8px 24px -12px rgba(28, 25, 23, 0.14)',
        'tactile-sm': '0 2px 0 0 #C9BFA9',
        'tactile-ink': '0 3px 0 0 #0F0D0C, 0 10px 24px -12px rgba(28, 25, 23, 0.35)',
        'tactile-accent': '0 3px 0 0 #9E3417, 0 10px 24px -12px rgba(209, 77, 40, 0.38)',
        card: '0 1px 0 0 rgba(255,255,255,0.65) inset, 0 12px 32px -18px rgba(28, 25, 23, 0.18)',
      },
    },
  },
  plugins: [],
};
