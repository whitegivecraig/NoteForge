/**
 * Aggregates the pages that carry handwriting (desktop annotations or Android
 * native `noteforge_ink` strokes) so the shelf excerpt dialog and the reader
 * bookmark panel can offer a lightweight 「手写页」 index without adding new
 * toolbar buttons.
 */
export interface HandwritingPageEntry {
  page: number;
  hasInk: boolean;
  hasAnnotation: boolean;
}

export function collectHandwritingPages(
  annotations: ReadonlyArray<{ pageNumber: number }>,
  inkPages: Iterable<number>,
  totalPages?: number,
): HandwritingPageEntry[] {
  const byPage = new Map<number, HandwritingPageEntry>();
  const ensure = (rawPage: number): HandwritingPageEntry | null => {
    const page = Math.floor(Number(rawPage));
    if (!Number.isFinite(page) || page < 1) return null;
    if (typeof totalPages === "number" && totalPages > 0 && page > totalPages) return null;
    let entry = byPage.get(page);
    if (!entry) {
      entry = { page, hasInk: false, hasAnnotation: false };
      byPage.set(page, entry);
    }
    return entry;
  };
  for (const anno of annotations) {
    const entry = ensure(anno.pageNumber);
    if (entry) entry.hasAnnotation = true;
  }
  for (const page of inkPages) {
    const entry = ensure(page);
    if (entry) entry.hasInk = true;
  }
  return Array.from(byPage.values()).sort((a, b) => a.page - b.page);
}

/**
 * Android APK ships no offline OCR; by default its WebView reader stays
 * pen/handwriting-only (native ink activity, or ink-only web reader when the
 * bridge is absent). Since v1.2.0 the native ink page's rail 「划词」 button can
 * still open the WebView reader explicitly with `initialTool="select"`.
 */
export function isAndroidPenOnlyEnv(input?: {
  hasNativeBridge?: boolean;
  userAgent?: string;
  platform?: string;
}): boolean {
  const hasNativeBridge =
    input?.hasNativeBridge ??
    (typeof window !== "undefined" &&
      Boolean((window as unknown as { NoteForgeNative?: unknown }).NoteForgeNative));
  if (hasNativeBridge) return true;
  const ua = input?.userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  if (/Android/i.test(ua)) return true;
  return input?.platform === "android";
}

/**
 * TXT / Markdown documents are rendered by the WebView reader as real,
 * selectable DOM text — no OCR is involved. Unlike PDF/EPUB (pen-only on
 * Android), they can safely offer the desktop 「划词」 mode on tablets/phones
 * so a long-press selection can be saved to 摘录 / 生词本.
 */
export function isSelectableTextDocument(doc: { fileType?: string; filePath?: string }): boolean {
  const type = (doc.fileType ?? "").toLowerCase();
  const path = (doc.filePath ?? "").toLowerCase();
  if (type === "epub" || path.endsWith(".epub")) return false;
  if (type === "markdown" || type === "txt") return true;
  return /\.(md|markdown|txt)$/.test(path) && !path.endsWith(".pdf");
}