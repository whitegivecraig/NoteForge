import pdfWorkerUrl from "./pdfWorker?worker&url";
import "./pdfPolyfills";
import { api, type DocumentItem } from "./api";
import { pdfjsAssetPaths } from "./pdfResources";

/**
 * Shelf covers for PDF documents.
 *
 * Rendering a cover means "open page 1 of a PDF". Textbooks in a real library
 * are often 50–500 MB, so nothing here may read a whole file through IPC or run
 * on the render path:
 *  - rendered covers are mirrored into `localStorage` so the shelf can paint
 *    them synchronously on the very first frame of every launch (no skeleton
 *    flash, no IPC round-trip on the shelf-entry path);
 *  - rendered covers are also cached on disk (`read_document_covers` /
 *    `write_document_cover`), read in one batched IPC call, so a cleared
 *    `localStorage` still repopulates without parsing PDFs;
 *  - missing covers are rendered from on-demand byte ranges
 *    (`read_document_range`, fed to pdf.js `PDFDataRangeTransport`) — usually a
 *    few hundred KB — by one background worker between idle slices, which
 *    notifies subscribed panels once per batch.
 */

const thumbCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 64;

// --- synchronous mirror in localStorage -------------------------------------

const STORAGE_KEY = "noteforge:covers:v3";
const MAX_PERSISTED_ENTRIES = 80;
// Keep the mirror well below the ~5 MB localStorage budget.
const MAX_PERSISTED_CHARS = 1_500_000;

type PersistedCover = { u: string; d: string };

const persisted = new Map<string, PersistedCover>();
let persistTimer: number | null = null;
let persistLoaded = false;

function isCoverUrl(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("data:image/");
}

function ensurePersistedLoaded() {
  if (persistLoaded) return;
  persistLoaded = true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, { u?: unknown; d?: unknown }>;
    for (const [documentId, rec] of Object.entries(parsed || {})) {
      if (!rec || typeof rec.u !== "string" || !isCoverUrl(rec.d)) continue;
      persisted.set(documentId, { u: rec.u, d: rec.d });
    }
  } catch {
    // Corrupt or unavailable storage: behave like an empty mirror.
  }
}

function schedulePersist() {
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      const entries = [...persisted.entries()];
      let total = 0;
      const out: Record<string, PersistedCover> = {};
      // Newest first; drop the oldest once either budget is exceeded.
      for (let i = entries.length - 1; i >= 0 && Object.keys(out).length < MAX_PERSISTED_ENTRIES; i -= 1) {
        const [documentId, rec] = entries[i];
        const size = rec.d.length + rec.u.length + documentId.length + 24;
        if (Object.keys(out).length > 0 && total + size > MAX_PERSISTED_CHARS) break;
        total += size;
        out[documentId] = rec;
      }
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(out));
    } catch {
      // Quota exceeded / storage disabled: the disk cache remains the source of truth.
    }
  }, 250);
}

export function isPdfDocument(doc: DocumentItem): boolean {
  return doc.fileType === "pdf" || /\.pdf$/i.test(doc.filePath);
}

function cacheKey(doc: DocumentItem): string {
  return `${doc.id}:${doc.updatedAt}`;
}

function remember(doc: DocumentItem, url: string) {
  ensurePersistedLoaded();
  const key = cacheKey(doc);
  if (thumbCache.has(key)) thumbCache.delete(key);
  while (thumbCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = thumbCache.keys().next().value;
    if (!oldest) break;
    thumbCache.delete(oldest);
  }
  thumbCache.set(key, url);
  // Mirror for the next launch: first paint gets covers without any await.
  persisted.delete(doc.id);
  persisted.set(doc.id, { u: doc.updatedAt, d: url });
  schedulePersist();
}

export function getCachedDocThumbnail(doc: DocumentItem): string | null {
  ensurePersistedLoaded();
  const key = cacheKey(doc);
  const hit = thumbCache.get(key);
  if (hit) {
    // Touch for LRU order.
    thumbCache.delete(key);
    thumbCache.set(key, hit);
    return hit;
  }
  const rec = persisted.get(doc.id);
  if (rec && rec.u === doc.updatedAt && isCoverUrl(rec.d)) {
    // Rehydrate the memory LRU from the synchronous mirror.
    const url = rec.d;
    if (thumbCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = thumbCache.keys().next().value;
      if (oldest) thumbCache.delete(oldest);
    }
    thumbCache.set(key, url);
    return url;
  }
  return null;
}

/** Collects every cover already known synchronously (memory or localStorage mirror). */
export function collectCachedDocThumbnails(docs: DocumentItem[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const doc of docs) {
    if (!isPdfDocument(doc)) continue;
    const hit = getCachedDocThumbnail(doc);
    if (hit) out[doc.id] = hit;
  }
  return out;
}

// --- background cover queue -------------------------------------------------

type CoverListener = (covers: Record<string, string>) => void;

const coverListeners = new Set<CoverListener>();
const coverQueue: DocumentItem[] = [];
const queuedKeys = new Set<string>();
const failedKeys = new Set<string>();
let coverWorkerRunning = false;

/** Subscribes to covers arriving from the background worker (one call per batch). */
export function subscribeDocCovers(listener: CoverListener): () => void {
  coverListeners.add(listener);
  return () => {
    coverListeners.delete(listener);
  };
}

function emitCovers(covers: Record<string, string>) {
  if (Object.keys(covers).length === 0) return;
  for (const listener of coverListeners) {
    try {
      listener(covers);
    } catch {
      // A broken subscriber must never stop the queue.
    }
  }
}

function idleSlice(): Promise<void> {
  return new Promise((resolve) => {
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof w.requestIdleCallback === "function") {
      w.requestIdleCallback(() => resolve(), { timeout: 150 });
    } else {
      window.setTimeout(resolve, 16);
    }
  });
}

/**
 * Asks for covers of the given documents. Documents already in memory, in the
 * localStorage mirror, queued, or failed for this revision are skipped, so this
 * is cheap to call whenever the document list changes.
 */
export function requestDocCovers(docs: DocumentItem[]): void {
  ensurePersistedLoaded();
  let added = 0;
  for (const doc of docs) {
    if (!isPdfDocument(doc)) continue;
    const key = cacheKey(doc);
    if (thumbCache.has(key) || queuedKeys.has(key) || failedKeys.has(key)) continue;
    const rec = persisted.get(doc.id);
    if (rec && rec.u === doc.updatedAt && isCoverUrl(rec.d)) continue;
    queuedKeys.add(key);
    coverQueue.push(doc);
    added += 1;
  }
  if (added > 0) void runCoverWorker();
}

async function runCoverWorker() {
  if (coverWorkerRunning) return;
  coverWorkerRunning = true;
  try {
    while (coverQueue.length > 0) {
      // Everything queued right now goes to the disk cache in ONE round-trip, so a
      // warm shelf is filled by a single state update and a single paint.
      const batch = coverQueue.splice(0, coverQueue.length);
      for (const doc of batch) queuedKeys.delete(cacheKey(doc));
      const fromDisk: Record<string, string> = {};
      try {
        const entries = await api.readDocumentCovers(
          batch.map((doc) => doc.id),
          batch.map((doc) => doc.updatedAt)
        );
        for (const entry of entries) {
          if (entry && typeof entry.documentId === "string" && isCoverUrl(entry.dataUrl)) {
            fromDisk[entry.documentId] = entry.dataUrl;
          }
        }
      } catch {
        // Older backend or unreadable cache dir: fall through to rendering.
      }
      const hits: Record<string, string> = {};
      const misses: DocumentItem[] = [];
      for (const doc of batch) {
        const url = fromDisk[doc.id];
        if (url) {
          remember(doc, url);
          hits[doc.id] = url;
        } else {
          misses.push(doc);
        }
      }
      emitCovers(hits);
      if (misses.length > 0) {
        // Let the UI paint the cached covers before the first PDF parse starts.
        await idleSlice();
      }
      for (const doc of misses) {
        let url: string | null = null;
        try {
          url = await renderPdfThumbnail(doc);
        } catch {
          url = null;
        }
        if (url) {
          emitCovers({ [doc.id]: url });
        } else {
          failedKeys.add(cacheKey(doc));
        }
        // Yield to the UI between real renders so a cold shelf fills in calmly.
        await idleSlice();
      }
    }
  } finally {
    coverWorkerRunning = false;
    if (coverQueue.length > 0) void runCoverWorker();
  }
}

// --- rendering --------------------------------------------------------------

/** Fraction of non-white pixels on a rendered page (cheap blank-page detector). */
function inkRatio(ctx: CanvasRenderingContext2D, width: number, height: number): number {
  try {
    const { data } = ctx.getImageData(0, 0, width, height);
    let ink = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 240 || data[i + 1] < 240 || data[i + 2] < 240) ink += 1;
    }
    return ink / Math.max(1, data.length / 4);
  } catch {
    // Treat unreadable pixels as content so a cover is still produced.
    return 1;
  }
}

// Scanned workbooks often start with a near-blank page (a lone heading or
// stamp); look a few pages ahead for real ink so the shelf shows something
// recognisable instead of a card that looks like it never loaded.
const MAX_COVER_PAGES = 4;
// ~3% of the padded 240x320 canvas: a normal text page lands around 10-18%,
// a sparse title page around 1-3%.
const MIN_INK_RATIO = 0.03;
// Covers are rendered on a fixed 3:4 (portrait, same as the shelf card) canvas
// and the page is fitted inside, so landscape / odd-sized pages are never
// cropped to a blank strip by `object-cover`.
const COVER_WIDTH = 240;
const COVER_HEIGHT = 320;

/**
 * Renders a small first-page cover for a PDF on desktop. Bytes are fetched on
 * demand through pdf.js range transport, so only the parts of the file needed
 * for the cover cross the IPC boundary. Tablets get covers from
 * `NoteForgeNative.getPdfThumbnail` instead.
 */
export async function renderPdfThumbnail(doc: DocumentItem): Promise<string | null> {
  if (!isPdfDocument(doc)) return null;
  const key = cacheKey(doc);
  const cached = thumbCache.get(key);
  if (cached) return cached;

  const total = await api.documentFileSize(doc.id).catch(() => 0);
  if (!total) return null;

  const pdfjsLib = await import("pdfjs-dist");
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  const transport = new pdfjsLib.PDFDataRangeTransport(total, null);
  transport.requestDataRange = (begin: number, end: number) => {
    api
      .readDocumentRange(doc.id, begin, Math.max(0, end - begin))
      .then((buf) => {
        const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        transport.onDataRange(begin, bytes);
      })
      .catch(() => {
        transport.abort();
      });
  };

  const task = pdfjsLib.getDocument({
    range: transport,
    rangeChunkSize: 256 * 1024,
    disableAutoFetch: true,
    disableStream: true,
    cMapPacked: true,
    ...pdfjsAssetPaths(),
  });
  try {
    const pdf = await task.promise;
    const lastPage = Math.min(pdf.numPages, MAX_COVER_PAGES);
    let bestUrl: string | null = null;
    let bestRatio = -1;
    for (let pageNumber = 1; pageNumber <= lastPage; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      const fit = Math.min(COVER_WIDTH / Math.max(1, base.width), COVER_HEIGHT / Math.max(1, base.height));
      const viewport = page.getViewport({ scale: fit });
      const canvas = document.createElement("canvas");
      canvas.width = COVER_WIDTH;
      canvas.height = COVER_HEIGHT;
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const offsetX = Math.max(0, (COVER_WIDTH - viewport.width) / 2);
      await page.render({
        canvasContext: ctx,
        viewport,
        canvas,
        transform: [1, 0, 0, 1, offsetX, 0],
      }).promise;
      const ratio = inkRatio(ctx, canvas.width, canvas.height);
      if (ratio > bestRatio) {
        bestRatio = ratio;
        bestUrl = canvas.toDataURL("image/jpeg", 0.72);
      }
      if (ratio >= MIN_INK_RATIO) break;
      if (pageNumber < lastPage) {
        // Let the UI breathe between look-ahead pages.
        await idleSlice();
      }
    }
    if (!bestUrl) return null;
    remember(doc, bestUrl);
    // Persist so the next launch shows the cover without parsing the PDF again.
    void api.writeDocumentCover(doc.id, doc.updatedAt, bestUrl).catch(() => undefined);
    return bestUrl;
  } catch {
    return null;
  } finally {
    await task.destroy().catch(() => undefined);
  }
}