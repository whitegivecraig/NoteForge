/**
 * SG-09 theme preference (local-only, never synced): light / dark / follow system.
 * Applied by toggling the `dark` class on <html>; every palette colour is a CSS
 * variable (see src/index.css) so no component needs per-theme variants.
 */
export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "noteforge:theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

export function normalizeThemeMode(value: unknown): ThemeMode {
  return value === "dark" || value === "system" || value === "light" ? value : "light";
}

export function readThemeMode(): ThemeMode {
  try {
    if (typeof localStorage === "undefined") return "light";
    return normalizeThemeMode(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "light";
  }
}

export function resolveThemeMode(
  mode: ThemeMode,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (mode === "dark") return "dark";
  if (mode === "light") return "light";
  return systemPrefersDark ? "dark" : "light";
}

function systemPrefersDark(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(DARK_QUERY).matches
      : false;
  } catch {
    return false;
  }
}

/** Applies the mode to <html> and returns the concrete theme that took effect. */
export function applyThemeMode(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveThemeMode(mode, systemPrefersDark());
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.classList.toggle("dark", resolved === "dark");
    root.style.colorScheme = resolved;
    root.dataset.theme = resolved;
  }
  try {
    const nativeBridge = (
      window as unknown as {
        NoteForgeNative?: { setSystemTheme?: (isDark: boolean) => void };
      }
    )?.NoteForgeNative;
    nativeBridge?.setSystemTheme?.(resolved === "dark");
  } catch {
    // non-Android or bridge not yet injected
  }
  return resolved;
}

export function saveThemeMode(mode: ThemeMode): ResolvedTheme {
  const normalized = normalizeThemeMode(mode);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(THEME_STORAGE_KEY, normalized);
    }
  } catch {
    // storage unavailable: the mode still applies for this session
  }
  return applyThemeMode(normalized);
}

/** Subscribes to OS colour-scheme changes; returns an unsubscribe function. */
export function subscribeSystemTheme(onChange: () => void): () => void {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return () => {};
    }
    const media = window.matchMedia(DARK_QUERY);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  } catch {
    return () => {};
  }
}
