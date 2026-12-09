/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: '#E3262E',
          hover: '#C81E25',
          soft: '#FDF2F2',
        },
        ink: {
          DEFAULT: '#1F2328',
          muted: '#57606A',
          subtle: '#6E7781',
        },
        canvas: '#F4F5F7',
        line: '#E4E6EA',
        semantic: {
          success: '#1E9E63',
          warning: '#F5A524',
          danger: '#D92D20',
          info: '#2563EB',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      borderRadius: {
        card: '12px',
      },
      boxShadow: {
        card: '0 1px 3px rgba(16, 24, 40, 0.06), 0 1px 2px rgba(16, 24, 40, 0.04)',
        drawer: '-8px 0 28px rgba(16, 24, 40, 0.12)',
      },
    },
  },
  plugins: [],
};
