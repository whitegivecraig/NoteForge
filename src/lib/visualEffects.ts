/**
 * Visual-effect capability probe (backdrop-filter / frosted scrims).
 *
 * WebKitGTK always answers `CSS.supports("backdrop-filter", "blur(1px)")` with
 * true, but inside a real Tauri window the answer depends on the WebKitGTK
 * version, and the user agent never carries that version:
 *
 *   2.50.4 (Ubuntu 22.04) → paints nothing. A `bg-ink-900/40 backdrop-blur-sm`
 *          scrim measures exactly like `blur(0px)` (gradient sharpness 32.7 vs
 *          3.5 for blur(4px)); it only reads as a flat tint.
 *   2.52.6 (Ubuntu 26.04 / WSLg) → blurs for real (verified by pixel-gradient
 *          measurement plus a visual A/B on the same window).
 *
 * So the decision asks Rust for the engine version (`webview_engine_version`)
 * and only falls back when the engine is older than 2.52. macOS (WKWebView),
 * Windows (WebView2) and Android (System WebView) always keep the real blur.
 *
 * The fallback itself is CSS-only (see `html.nf-no-backdrop` in src/index.css):
 * drop the blur and deepen the scrim, so dialogs still read as a layer above
 * the page.
 *
 * Devtools override: `localStorage['noteforge:backdrop-blur'] = 'on' | 'off'`.
 */

export type BackdropBlurMode = "on" | "off";

export const BACKDROP_BLUR_STORAGE_KEY = "noteforge:backdrop-blur";
export const BACKDROP_BLUR_CLASS = "nf-no-backdrop";
/** First WebKitGTK that really composites backdrop-filter inside a Tauri window. */
export const WEBKIT_BLUR_FIXED_MIN = "2.52.0";

export interface BackdropBlurProbeInput {
  /** Raw localStorage value for BACKDROP_BLUR_STORAGE_KEY (may be null/garbage). */
  override: unknown;
  /** navigator.userAgent. */
  userAgent: string;
  /** CSS.supports("backdrop-filter", "blur(1px)") — engine claims support. */
  cssSupportsBackdropFilter: boolean;
  /** window.__TAURI_INTERNALS__ / window.__TAURI__ present. */
  isTauriRuntime: boolean;
  /** WebKitGTK version reported by Rust ("2.52.6"); null on other platforms. */
  webkitVersion?: string | null;
}

export function normalizeBackdropBlurOverride(value: unknown): BackdropBlurMode | null {
  if (value === "on" || value === "off") return value;
  return null;
}

/** "2.52.6" / "2.52" → [2, 52, 6] / [2, 52, 0]; anything else → null. */
export function parseVersionTuple(value: unknown): [number, number, number] | null {
  if (typeof value !== "string") return null;
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?(?:[-+].*)?$/.exec(value.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

/** True when `value` >= `min` by major/minor/patch comparison. */
export function isVersionAtLeast(value: unknown, min: string): boolean {
  const a = parseVersionTuple(value);
  const b = parseVersionTuple(min);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
}

/**
 * Decides whether frosted scrims can be trusted. Never guesses "on" for an
 * unknown Linux desktop webview: a flat scrim costs a little polish, a missing
 * dialog layer costs legibility.
 */
export function resolveBackdropBlurMode(input: BackdropBlurProbeInput): BackdropBlurMode {
  const forced = normalizeBackdropBlurOverride(input.override);
  if (forced) return forced;
  if (!input.cssSupportsBackdropFilter) return "off";
  const ua = (input.userAgent || "").toLowerCase();
  if (ua.includes("android")) return "on";
  const isLinuxDesktop = ua.includes("linux") || ua.includes("x11");
  if (!isLinuxDesktop) return "on";
  // Engine version is the only reliable signal on Linux; ask it first.
  if (parseVersionTuple(input.webkitVersion)) {
    return isVersionAtLeast(input.webkitVersion, WEBKIT_BLUR_FIXED_MIN) ? "on" : "off";
  }
  // No version available (early boot / non-Tauri webview): stay conservative.
  // A WebKitGTK-flavoured Linux browser outside Tauri keeps the blur.
  const isWebKitGtk =
    ua.includes("applewebkit") && !ua.includes("chrome") && !ua.includes("chromium") && !ua.includes("edg/");
  return input.isTauriRuntime || isWebKitGtk ? "off" : "on";
}

/** Applies the mode to <html> and returns the mode that took effect. */
export function applyBackdropBlurMode(webkitVersion?: string | null): BackdropBlurMode {
  const mode = resolveBackdropBlurMode({
    override: readBackdropBlurOverride(),
    userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent,
    cssSupportsBackdropFilter: supportsBackdropFilter(),
    isTauriRuntime: hasTauriRuntime(),
    webkitVersion,
  });
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.classList.toggle(BACKDROP_BLUR_CLASS, mode === "off");
    root.dataset.backdropBlur = mode;
  }
  return mode;
}

function readBackdropBlurOverride(): unknown {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(BACKDROP_BLUR_STORAGE_KEY);
  } catch {
    return null;
  }
}

function supportsBackdropFilter(): boolean {
  try {
    if (typeof CSS === "undefined" || typeof CSS.supports !== "function") return false;
    return CSS.supports("backdrop-filter", "blur(1px)") || CSS.supports("-webkit-backdrop-filter", "blur(1px)");
  } catch {
    return false;
  }
}

function hasTauriRuntime(): boolean {
  try {
    if (typeof window === "undefined") return false;
    const w = window as unknown as Record<string, unknown>;
    return "__TAURI_INTERNALS__" in w || "__TAURI__" in w;
  } catch {
    return false;
  }
}
