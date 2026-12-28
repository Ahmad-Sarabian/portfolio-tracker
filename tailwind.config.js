/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Vazirmatn Variable"', 'Vazirmatn', 'Tahoma', 'system-ui', 'sans-serif'],
        mono: ['"Vazirmatn Variable"', 'monospace'],
      },
      colors: {
        ink: {
          50: '#f4f7f8',
          100: '#e3ebee',
          200: '#c7d6db',
          300: '#9db5bf',
          400: '#4f7080',
          500: '#4c6e7e',
          600: '#3a5867',
          700: '#314753',
          800: '#25343d',
          900: '#16242c',
          950: '#0b171d',
        },
        paper: {
          DEFAULT: '#f5f2ea',
          soft: '#faf8f3',
          deep: '#ece7da',
          line: '#ddd6c4',
        },
        brass: {
          50: '#fbf7ec',
          100: '#f5ebd0',
          200: '#ead39d',
          300: '#ddb768',
          400: '#d29f43',
          500: '#c08630',
          600: '#a16926',
          700: '#7e4f22',
          800: '#5c3a1e',
          900: '#3d2716',
        },
        gain: {
          DEFAULT: '#0d7a5f',
          soft: '#dcf2ea',
          strong: '#0a5e49',
          bright: '#1fa27e',
        },
        loss: {
          DEFAULT: '#b9372e',
          soft: '#fbe6e2',
          strong: '#8f2a23',
          bright: '#d9534a',
        },
      },
      boxShadow: {
        card: '0 1px 0 0 rgba(22,36,44,0.04), 0 8px 24px -18px rgba(22,36,44,0.35)',
        lift: '0 18px 48px -20px rgba(11,23,29,0.45)',
        pop: '0 12px 40px -8px rgba(11,23,29,0.28)',
      },
      borderRadius: {
        '2xl': '1.125rem',
        '3xl': '1.5rem',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'slide-up': { from: { opacity: '0', transform: 'translateY(14px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        'sheet-in': { from: { transform: 'translateY(100%)' }, to: { transform: 'translateY(0)' } },
        'pop-in': { from: { opacity: '0', transform: 'scale(.97) translateY(6px)' }, to: { opacity: '1', transform: 'scale(1) translateY(0)' } },
        shimmer: { '100%': { transform: 'translateX(-100%)' } },
      },
      animation: {
        'fade-in': 'fade-in .18s ease-out both',
        'slide-up': 'slide-up .22s ease-out both',
        'sheet-in': 'sheet-in .26s cubic-bezier(.2,.8,.2,1) both',
        'pop-in': 'pop-in .16s ease-out both',
      },
    },
  },
  plugins: [],
};
