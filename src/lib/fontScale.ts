/**
 * v1.1.1 global font scale (local-only, never synced): 标准 / 偏大 / 超大.
 * Scales the shared type tokens (--text-meta / label / body / lead / card-title)
 * by setting `data-font-scale` on <html>; the concrete px values live in
 * src/index.css and every tier keeps the smallest token >= 12px.
 */
export type FontScale = "standard" | "large" | "xlarge";

export const FONT_SCALE_STORAGE_KEY = "noteforge:font-scale";

export const FONT_SCALE_OPTIONS: Array<{ value: FontScale; label: string; hint: string }> = [
  { value: "standard", label: "标准", hint: "默认字号" },
  { value: "large", label: "偏大", hint: "约 +12%" },
  { value: "xlarge", label: "超大", hint: "约 +25%" },
];

export function normalizeFontScale(value: unknown): FontScale {
  return value === "large" || value === "xlarge" || value === "standard" ? value : "standard";
}

export function readFontScale(): FontScale {
  try {
    if (typeof localStorage === "undefined") return "standard";
    return normalizeFontScale(localStorage.getItem(FONT_SCALE_STORAGE_KEY));
  } catch {
    return "standard";
  }
}

/** Applies the scale to <html data-font-scale="..."> and returns the normalized value. */
export function applyFontScale(scale: FontScale): FontScale {
  const normalized = normalizeFontScale(scale);
  if (typeof document !== "undefined") {
    document.documentElement.dataset.fontScale = normalized;
  }
  return normalized;
}

export function saveFontScale(scale: FontScale): FontScale {
  const normalized = normalizeFontScale(scale);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(FONT_SCALE_STORAGE_KEY, normalized);
    }
  } catch {
    // storage unavailable: the scale still applies for this session
  }
  return applyFontScale(normalized);
}