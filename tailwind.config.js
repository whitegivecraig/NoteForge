/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Every palette entry resolves to a CSS variable defined in src/index.css
      // (:root = light, html.dark = dark), so existing `bg-paper-*` / `text-ink-*`
      // utilities theme automatically without per-component `dark:` variants.
      colors: {
        paper: {
          50: "rgb(var(--c-paper-50) / <alpha-value>)",
          100: "rgb(var(--c-paper-100) / <alpha-value>)",
          200: "rgb(var(--c-paper-200) / <alpha-value>)",
          300: "rgb(var(--c-paper-300) / <alpha-value>)",
          400: "rgb(var(--c-paper-400) / <alpha-value>)",
        },
        ink: {
          50: "rgb(var(--c-ink-50) / <alpha-value>)",
          100: "rgb(var(--c-ink-100) / <alpha-value>)",
          200: "rgb(var(--c-ink-200) / <alpha-value>)",
          300: "rgb(var(--c-ink-300) / <alpha-value>)",
          400: "rgb(var(--c-ink-400) / <alpha-value>)",
          500: "rgb(var(--c-ink-500) / <alpha-value>)",
          600: "rgb(var(--c-ink-600) / <alpha-value>)",
          700: "rgb(var(--c-ink-700) / <alpha-value>)",
          800: "rgb(var(--c-ink-800) / <alpha-value>)",
          900: "rgb(var(--c-ink-900) / <alpha-value>)",
          950: "rgb(var(--c-ink-950) / <alpha-value>)",
        },
        amber: {
          50: "rgb(var(--c-amber-50) / <alpha-value>)",
          400: "rgb(var(--c-amber-400) / <alpha-value>)",
          500: "rgb(var(--c-amber-500) / <alpha-value>)",
          600: "rgb(var(--c-amber-600) / <alpha-value>)",
          700: "rgb(var(--c-amber-700) / <alpha-value>)",
          800: "rgb(var(--c-amber-800) / <alpha-value>)",
          900: "rgb(var(--c-amber-900) / <alpha-value>)",
        },
        vermilion: {
          500: "rgb(var(--c-vermilion-500) / <alpha-value>)",
          600: "rgb(var(--c-vermilion-600) / <alpha-value>)",
        },
        emerald: {
          500: "rgb(var(--c-emerald-500) / <alpha-value>)",
          600: "rgb(var(--c-emerald-600) / <alpha-value>)",
          700: "rgb(var(--c-emerald-700) / <alpha-value>)",
          800: "rgb(var(--c-emerald-800) / <alpha-value>)",
          900: "rgb(var(--c-emerald-900) / <alpha-value>)",
        },
        violet: {
          500: "rgb(var(--c-violet-500) / <alpha-value>)",
          600: "rgb(var(--c-violet-600) / <alpha-value>)",
          700: "rgb(var(--c-violet-700) / <alpha-value>)",
          800: "rgb(var(--c-violet-800) / <alpha-value>)",
        },
        sky: {
          500: "rgb(var(--c-sky-500) / <alpha-value>)",
          600: "rgb(var(--c-sky-600) / <alpha-value>)",
          700: "rgb(var(--c-sky-700) / <alpha-value>)",
        },
        ocean: {
          500: "rgb(var(--c-ocean-500) / <alpha-value>)",
          600: "rgb(var(--c-ocean-600) / <alpha-value>)",
          700: "rgb(var(--c-ocean-700) / <alpha-value>)",
          800: "rgb(var(--c-ocean-800) / <alpha-value>)",
          900: "rgb(var(--c-ocean-900) / <alpha-value>)",
        },
        red: {
          600: "rgb(var(--c-red-600) / <alpha-value>)",
        },
      },
      fontFamily: {
        sans: [
          '"Segoe UI"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          '"Noto Sans SC"',
          "system-ui",
          '"Segoe UI Emoji"',
          '"Noto Color Emoji"',
          '"Apple Color Emoji"',
          "sans-serif",
        ],
        display: [
          "Georgia",
          '"Songti SC"',
          '"STSong"',
          '"Noto Serif SC"',
          '"SimSun"',
          "serif",
        ],
        mono: [
          '"Cascadia Code"',
          '"SFMono-Regular"',
          "Consolas",
          '"Liberation Mono"',
          "monospace",
        ],
      },
      // Type scale tokens (values live in src/index.css :root). Nothing in the
      // UI may render below --text-meta (12px); no more arbitrary text-[10px]
      // / text-[11px] utilities, so the coarse-pointer override is gone too.
      fontSize: {
        meta: ["var(--text-meta)", { lineHeight: "1.5" }],
        label: ["var(--text-label)", { lineHeight: "1.5" }],
        body: ["var(--text-body)", { lineHeight: "1.65" }],
        lead: ["var(--text-lead)", { lineHeight: "1.55" }],
        "card-title": ["var(--text-card-title)", { lineHeight: "1.35" }],
      },
      boxShadow: {
        soft: "0 1px 2px rgba(20, 34, 56, 0.03), 0 4px 14px -10px rgba(20, 34, 56, 0.16)",
        card: "0 1px 2px rgba(20, 34, 56, 0.04), 0 10px 30px -18px rgba(20, 34, 56, 0.28)",
        lift: "0 2px 4px rgba(20, 34, 56, 0.05), 0 18px 40px -20px rgba(20, 34, 56, 0.35)",
      },
      keyframes: {
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(6px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "pulse-soft": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.45" },
        },
      },
      animation: {
        "fade-up": "fade-up 0.35s ease-out both",
        "pulse-soft": "pulse-soft 1.6s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};
