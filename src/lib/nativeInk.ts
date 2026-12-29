/**
 * Cross-device handwriting interop between Android native ink (`noteforge_ink/*.json`)
 * and Desktop WebView `HandwritingCanvas` (normalized per-page 0..1 coordinates).
 *
 * Android `InkCanvasView.kt` lays out PDF pages vertically in world coordinates:
 *   - pageWidthWorld = 1000
 *   - pageGapWorld   = 36
 *   - pageHeight[i]  = 1000 * max(0.2, aspect[i])
 *   - pageTop[0]     = 0, pageTop[i] = pageTop[i-1] + pageHeight[i-1] + 36
 *
 * Each stroke is stored as:
 *   { tool: "PEN" | "HIGHLIGHTER" | "ERASER", color: <signed 32-bit ARGB int>,
 *     width: <world px>, points: [[x, y, pressure], ...] }
 */

export const NATIVE_INK_PAGE_WIDTH = 1000;
export const NATIVE_INK_PAGE_GAP = 36;
export const NATIVE_INK_DEFAULT_ASPECT = 1.414;

export interface RawNativeInkStroke {
  tool: "PEN" | "HIGHLIGHTER" | "ERASER";
  color: number;
  width: number;
  points: [number, number, number][];
}

export interface MappedNativeStroke {
  key: string;
  /** Original 0-based index in `noteforge_ink/*.json`'s `strokes` array. */
  sourceIndex: number;
  annoType: "ink" | "highlight";
  color: string;
  /** Normalized (0..1) coordinates relative to a single page. */
  points: [number, number][];
  /** Relative stroke width scaled against a 1000px-wide reference page. */
  widthRatio: number;
}

/** Converts an Android signed 32-bit ARGB color integer to CSS `#rrggbb`. */
export function argbIntToCssColor(argb: number): string {
  const unsigned = argb >>> 0;
  const r = (unsigned >>> 16) & 0xff;
  const g = (unsigned >>> 8) & 0xff;
  const b = unsigned & 0xff;
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** Parses an Android `noteforge_ink/*.json` payload defensively. */
export function parseNativeInkPayload(rawJson: string): RawNativeInkStroke[] {
  if (!rawJson || !rawJson.trim()) return [];
  let root: unknown;
  try {
    root = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!root || typeof root !== "object") return [];
  const rawStrokes = (root as { strokes?: unknown }).strokes;
  if (!Array.isArray(rawStrokes)) return [];

  const out: RawNativeInkStroke[] = [];
  for (const item of rawStrokes) {
    if (!item || typeof item !== "object") continue;
    const obj = item as {
      tool?: unknown;
      color?: unknown;
      width?: unknown;
      points?: unknown;
    };
    const toolStr = typeof obj.tool === "string" ? obj.tool.toUpperCase() : "PEN";
    const tool: RawNativeInkStroke["tool"] =
      toolStr === "HIGHLIGHTER"
        ? "HIGHLIGHTER"
        : toolStr === "ERASER"
          ? "ERASER"
          : "PEN";
    if (tool === "ERASER") continue;
    const color =
      typeof obj.color === "number" && Number.isFinite(obj.color)
        ? obj.color
        : -15457736; // #FF142238
    const width =
      typeof obj.width === "number" && Number.isFinite(obj.width) && obj.width > 0
        ? obj.width
        : 4.5;
    if (!Array.isArray(obj.points) || obj.points.length === 0) continue;
    const points: [number, number, number][] = [];
    for (const pt of obj.points) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const x = Number(pt[0]);
      const y = Number(pt[1]);
      const p = pt.length >= 3 ? Number(pt[2]) : 0.5;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      points.push([x, y, Number.isFinite(p) ? p : 0.5]);
    }
    if (points.length > 0) {
      out.push({ tool, color, width, points });
    }
  }
  return out;
}

/**
 * Projects Android continuous-PDF world strokes onto per-page normalized `[0..1]`
 * strokes keyed by 1-based page number.
 */
export function mapContinuousNativeInkToPages(
  strokes: RawNativeInkStroke[],
  pageCount: number,
  pageAspects: Record<number, number>,
  fallbackAspect = NATIVE_INK_DEFAULT_ASPECT,
): Map<number, MappedNativeStroke[]> {
  const result = new Map<number, MappedNativeStroke[]>();
  if (strokes.length === 0 || pageCount <= 0) return result;

  const safeFallback =
    Number.isFinite(fallbackAspect) && fallbackAspect >= 0.2
      ? fallbackAspect
      : NATIVE_INK_DEFAULT_ASPECT;

  const tops: number[] = new Array(pageCount);
  const heights: number[] = new Array(pageCount);
  let cursorY = 0;
  for (let i = 0; i < pageCount; i += 1) {
    const rawAspect = pageAspects[i + 1];
    const aspect =
      typeof rawAspect === "number" && Number.isFinite(rawAspect) && rawAspect >= 0.2
        ? rawAspect
        : safeFallback;
    const h = NATIVE_INK_PAGE_WIDTH * aspect;
    tops[i] = cursorY;
    heights[i] = h;
    cursorY += h + NATIVE_INK_PAGE_GAP;
  }

  // Binary search for the page whose vertical span is closest to `y`.
  const findPageIndex = (y: number): number => {
    let lo = 0;
    let hi = pageCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (y > tops[mid] + heights[mid] + NATIVE_INK_PAGE_GAP / 2) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  };

  for (let sIdx = 0; sIdx < strokes.length; sIdx += 1) {
    const s = strokes[sIdx];
    const cssColor = argbIntToCssColor(s.color);
    const annoType: "ink" | "highlight" =
      s.tool === "HIGHLIGHTER" ? "highlight" : "ink";
    const widthRatio =
      (s.tool === "HIGHLIGHTER" ? s.width * 3.2 : s.width) / NATIVE_INK_PAGE_WIDTH;

    // Group contiguous points by page so a stroke spanning a page gap splits cleanly.
    let activePage = -1;
    let activePoints: [number, number][] = [];
    let segmentIdx = 0;

    const flush = () => {
      if (activePage < 0 || activePoints.length === 0) return;
      const pageNum = activePage + 1;
      let list = result.get(pageNum);
      if (!list) {
        list = [];
        result.set(pageNum, list);
      }
      list.push({
        key: `native-${sIdx}-${segmentIdx}`,
        sourceIndex: sIdx,
        annoType,
        color: cssColor,
        points: activePoints,
        widthRatio,
      });
      segmentIdx += 1;
      activePoints = [];
    };

    for (const [x, y] of s.points) {
      const pIdx = findPageIndex(y);
      const top = tops[pIdx];
      const h = heights[pIdx];
      if (y < top - NATIVE_INK_PAGE_GAP || y > top + h + NATIVE_INK_PAGE_GAP) {
        continue;
      }
      if (pIdx !== activePage) {
        flush();
        activePage = pIdx;
      }
      const nx = Math.min(1, Math.max(0, x / NATIVE_INK_PAGE_WIDTH));
      const ny = Math.min(1, Math.max(0, (y - top) / h));
      activePoints.push([nx, ny]);
    }
    flush();
  }

  return result;
}

/**
 * Maps an Android infinite-canvas scratchbook page (`<docId>_p<N>.json`) into
 * normalized `[0..1]` coordinates while preserving aspect ratio.
 */
export function mapScratchNativeInkToPage(
  strokes: RawNativeInkStroke[],
  targetAspect = NATIVE_INK_DEFAULT_ASPECT,
): MappedNativeStroke[] {
  if (strokes.length === 0) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    for (const [x, y] of s.points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return [];

  const pad = 40;
  const spanX = Math.max(NATIVE_INK_PAGE_WIDTH, maxX - minX + pad * 2);
  const safeAspect =
    Number.isFinite(targetAspect) && targetAspect >= 0.2
      ? targetAspect
      : NATIVE_INK_DEFAULT_ASPECT;
  const spanY = Math.max(spanX * safeAspect, maxY - minY + pad * 2);
  const effSpanX = Math.max(spanX, spanY / safeAspect);
  const effSpanY = effSpanX * safeAspect;
  const originX = minX - (effSpanX - (maxX - minX)) / 2;
  const originY = minY - (effSpanY - (maxY - minY)) / 2;

  return strokes.map((s, idx) => ({
    key: `native-scratch-${idx}`,
    sourceIndex: idx,
    annoType: s.tool === "HIGHLIGHTER" ? "highlight" : "ink",
    color: argbIntToCssColor(s.color),
    points: s.points.map(([x, y]) => [
      Math.min(1, Math.max(0, (x - originX) / effSpanX)),
      Math.min(1, Math.max(0, (y - originY) / effSpanY)),
    ]),
    widthRatio: (s.tool === "HIGHLIGHTER" ? s.width * 3.2 : s.width) / effSpanX,
  }));
}
