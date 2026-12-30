import { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import type { AnnotationItem, OcrPageResult } from "../../lib/api";
import { errorDetail } from "../../lib/format";
import { HandwritingCanvas, type DrawMode, type LineWidth } from "../HandwritingCanvas";
import { XIcon } from "../Icons";
import {
  applyPdfFindHighlight,
  clearPdfFindHighlight,
  type PdfFindFocus,
} from "../../lib/pdfText";
import type { MappedNativeStroke } from "../../lib/nativeInk";
import { ClipOverlay, type ClipRect } from "./ClipOverlay";

// 单页 PDF 渲染（双缓冲离屏渲染 + 文本层 + 页内查找高亮 + OCR 文字层 + 手写/原生笔迹）。

/**
 * Invisible text overlay for scanned / image-only PDF pages. Word boxes come
 * from Windows OCR in image pixel coordinates and are mapped to the page box,
 * so drag-selection, highlighter geometry and excerpts work like a text PDF.
 */
export function OcrTextLayer({ data, enabled }: { data: OcrPageResult | null; enabled: boolean }) {
  if (!data || data.width <= 0 || data.height <= 0 || !Array.isArray(data.lines)) return null;
  const pageW = data.width;
  const pageH = data.height;
  const words: Array<{
    key: string;
    text: string;
    x: number;
    y: number;
    w: number;
    h: number;
    fontCqh: number;
  }> = [];
  data.lines.forEach((line, lineIndex) => {
    const lineWords = line.words ?? [];
    lineWords.forEach((word, wordIndex) => {
      const text = word.text ?? "";
      if (!text) return;
      const next = lineWords[wordIndex + 1];
      let suffix = "";
      if (next) {
        const gapRatio = (next.x - (word.x + word.w)) / Math.max(1, word.h);
        const cjkAdjacent =
          /[\u3400-\u9fff]/.test(text.slice(-1)) &&
          /[\u3400-\u9fff]/.test(next.text.charAt(0));
        if (gapRatio > 0.28 || !cjkAdjacent) suffix = " ";
      }
      const cjkCount = (text.match(/[\u3400-\u9fff]/g) ?? []).length;
      const otherCount = Math.max(0, text.length - cjkCount);
      const estEm = Math.max(0.5, cjkCount * 0.98 + otherCount * 0.55);
      const boxHeightCqh = (word.h / pageH) * 100;
      const fontFromHeight = boxHeightCqh * 0.92;
      const fontFromWidth = ((word.w / pageH) * 100) / estEm;
      const fontCqh = Math.max(1.2, Math.min(fontFromHeight, fontFromWidth));
      words.push({
        key: `${lineIndex}-${wordIndex}`,
        text: text + suffix,
        x: (word.x / pageW) * 100,
        y: (word.y / pageH) * 100,
        w: (word.w / pageW) * 100,
        h: (word.h / pageH) * 100,
        fontCqh,
      });
    });
  });
  if (words.length === 0) return null;
  return (
    <div
      className="ocrTextLayer"
      data-selectable={enabled ? "true" : "false"}
      data-nf-ocr-layer="true"
    >
      {words.map((word) => (
        <span
          key={word.key}
          className="ocr-word"
          style={{
            left: `${word.x}%`,
            top: `${word.y}%`,
            width: `${word.w}%`,
            height: `${word.h}%`,
            fontSize: `${word.fontCqh}cqh`,
          }}
        >
          {word.text}
        </span>
      ))}
    </div>
  );
}

/**
 * Region-selection overlay shared by PDF pages and the non-PDF stage.
 * Pointer coordinates are normalized to the overlay box so the same
 * rectangle works for any zoom / page size.
 */

export function PdfPageItem({
  documentId,
  pdf,
  pageNumber,
  targetWidth,
  zoom,
  inkEnabled,
  clipMode,
  clipHint,
  estimatedHeight,
  annotations,
  externalTool,
  onStrokeSaved,
  onPageAnnotationsCleared,
  onUndoLast,
  onRemoveHighlight,
  onBecameVisible,
  onClipCaptured,
  onToggleEraser,
  ocrPage,
  onPageTextless,
  onPageAspectMeasured,
  findFocus = null,
  readonlyStrokes,
  onEraseNativeStroke,
  activePage,
}: {
  documentId: string;
  pdf: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  /** Current reader page; pages within ±2 of it always render, even before IntersectionObserver fires. */
  activePage: number;
  targetWidth: number;
  zoom: number;
  inkEnabled: boolean;
  clipMode: boolean;
  clipHint: string;
  estimatedHeight: number;
  annotations: AnnotationItem[];
  externalTool: { mode: DrawMode; color: string; lineWidth: LineWidth };
  onStrokeSaved: (item: AnnotationItem) => void;
  onPageAnnotationsCleared: (page: number) => void;
  onUndoLast: (id: string) => Promise<void>;
  /** 移除指定的文字高亮批注（点击高亮角标触发）。 */
  onRemoveHighlight?: (id: string) => void | Promise<void>;
  onBecameVisible: (page: number) => void;
  onClipCaptured: (pageNumber: number, rect: ClipRect) => void;
  onToggleEraser?: () => void;
  ocrPage: OcrPageResult | null;
  onPageTextless: (pageNumber: number) => void;
  /** Reports this page's true height/width ratio back to the reader's per-page table. */
  onPageAspectMeasured?: (pageNumber: number, aspect: number) => void;
  /** Active in-document find target (NF-062); set only while the find panel is open. */
  findFocus?: PdfFindFocus | null;
  /** Synced Android native ink strokes mapped to this page. */
  readonlyStrokes?: MappedNativeStroke[];
  /** Erases a synced Android native stroke by its original index. */
  onEraseNativeStroke?: (sourceIndex: number) => void;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const [inRange, setInRange] = useState(pageNumber <= 3);
  // Jumping/restoring to a page (e.g. page 9 of 173) must always paint it and its
  // neighbours even if the IntersectionObserver callback is delayed or missed.
  const shouldRender = inRange || Math.abs(pageNumber - activePage) <= 2;
  const [renderError, setRenderError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  // Bumped each time the pdf.js text layer finishes (re)rendering, so the
  // find-highlight effect can repaint against the fresh span nodes.
  const [textLayerVersion, setTextLayerVersion] = useState(0);
  const findScrolledTokenRef = useRef(0);
  const onPageTextlessRef = useRef(onPageTextless);
  onPageTextlessRef.current = onPageTextless;
  const onPageAspectMeasuredRef = useRef(onPageAspectMeasured);
  onPageAspectMeasuredRef.current = onPageAspectMeasured;
  // Rendered canvas size tied to the width it was rendered at: when the reader column
  // resizes (note pane toggle / window resize / zoom), the stale size is ignored and the
  // aspect-correct estimate is used immediately, so every page reflows in the same commit.
  const [renderedSize, setRenderedSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInRange(true);
            if (entry.intersectionRatio >= 0.25) {
              onBecameVisible(pageNumber);
            }
          }
        }
      },
      { rootMargin: "700px 0px", threshold: [0, 0.25, 0.6] },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [pageNumber, onBecameVisible]);

  useEffect(() => {
    if (!shouldRender || targetWidth <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let localTask: pdfjsLib.RenderTask | null = null;
    (async () => {
      let canvasRendered = false;
      try {
        // Ensure any previous render task on this canvas is cancelled first.
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {
            // ignore
          }
          renderTaskRef.current = null;
        }
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        onPageAspectMeasuredRef.current?.(
          pageNumber,
          Math.max(0.2, baseViewport.height / Math.max(1, baseViewport.width)),
        );
        const scale = (targetWidth / baseViewport.width) * zoom;
        const viewport = page.getViewport({ scale });
        const nextW = Math.floor(viewport.width);
        const nextH = Math.floor(viewport.height);
        // Render into an offscreen canvas first so re-renders / resizes never
        // flash the visible PDF page blank white while pdf.js is drawing.
        const offscreen = window.document.createElement("canvas");
        offscreen.width = nextW;
        offscreen.height = nextH;
        const offCtx = offscreen.getContext("2d");
        if (!offCtx || cancelled) return;
        const task = page.render({ canvasContext: offCtx, viewport, canvas: offscreen });
        localTask = task;
        renderTaskRef.current = task;
        await task.promise;
        if (renderTaskRef.current === task) renderTaskRef.current = null;
        if (cancelled) return;
        canvas.width = nextW;
        canvas.height = nextH;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, nextW, nextH);
        ctx.drawImage(offscreen, 0, 0);
        setRenderedSize({ w: nextW, h: nextH });
        canvasRendered = true;
        setRenderError(null);
        if (textLayerRef.current) {
          textLayerRef.current.innerHTML = "";
          // pdf.js v6 TextLayer requires --total-scale-factor, --scale-factor, and --scale-round-x/y
          // matching viewport.scale so text glyphs align 1:1 with the rendered PDF canvas.
          textLayerRef.current.style.setProperty("--total-scale-factor", String(viewport.scale));
          textLayerRef.current.style.setProperty("--scale-factor", String(viewport.scale));
          textLayerRef.current.style.setProperty("--scale-round-x", "1px");
          textLayerRef.current.style.setProperty("--scale-round-y", "1px");
          const textLayer = new pdfjsLib.TextLayer({
            textContentSource: page.streamTextContent(),
            container: textLayerRef.current,
            viewport,
          });
          await textLayer.render();
          if (cancelled && textLayerRef.current) {
            textLayerRef.current.innerHTML = "";
            setTextLayerVersion((v) => v + 1);
          } else if (textLayerRef.current) {
            const hasText = (textLayerRef.current.textContent ?? "").trim().length > 0;
            if (!hasText) onPageTextlessRef.current(pageNumber);
            setTextLayerVersion((v) => v + 1);
          }
        }
      } catch (err) {
        if (cancelled) return;
        const errName = (err as { name?: string } | null)?.name;
        if (errName === "RenderingCancelledException" || errName === "AbortException") {
          // Transient cancel on fast scroll / resize / document switch.
          return;
        }
        console.error(`[Noteforge] PDF 第 ${pageNumber} 页渲染失败：`, err);
        if (!canvasRendered) {
          setRenderError(errorDetail(err) || "未知渲染错误");
        }
      }
    })();
    return () => {
      cancelled = true;
      if (localTask) {
        try {
          localTask.cancel();
        } catch {
          // ignore
        }
      }
      if (renderTaskRef.current && renderTaskRef.current === localTask) {
        renderTaskRef.current = null;
      }
    };
  }, [
    shouldRender,
    retryTick,
    pdf,
    pageNumber,
    targetWidth,
    zoom,
  ]);

  // NF-062: paint every hit of the active find query on this page and scroll the
  // focused occurrence into view. Re-runs whenever the text layer is re-rendered
  // (lazy page mount, zoom, resize) or a new hit is requested.
  useEffect(() => {
    const container = textLayerRef.current;
    const focusHere = findFocus && findFocus.page === pageNumber;
    if (!container || !focusHere) {
      clearPdfFindHighlight(pageNumber);
      return;
    }
    if (textLayerVersion === 0) return;
    const target = applyPdfFindHighlight(
      container,
      findFocus.query,
      findFocus.occurrence,
      pageNumber,
    );
    if (!target) return;
    if (findScrolledTokenRef.current === findFocus.token) return;
    const token = findFocus.token;
    // Lazy-mounted pages above the target correct their estimated heights while
    // the jump is in flight, so one smooth scroll can land past the hit. Land
    // instantly on the hit, then keep re-centering while nearby pages settle;
    // any wheel / touch / key input from the user hands control back at once.
    let cancelled = false;
    const stop = () => {
      cancelled = true;
    };
    const opts = { passive: true, capture: true } as const;
    window.addEventListener("wheel", stop, opts);
    window.addEventListener("touchstart", stop, opts);
    window.addEventListener("keydown", stop, true);
    const delays = [140, 380, 700, 1100, 1600, 2200];
    const timers = delays.map((delay, idx) =>
      window.setTimeout(() => {
        if (cancelled) return;
        const layer = textLayerRef.current;
        if (!layer || !layer.isConnected) return;
        // The text layer may have re-rendered since the first paint.
        const ranged = applyPdfFindHighlight(layer, findFocus.query, findFocus.occurrence, pageNumber);
        if (!ranged) return;
        const el = ranged.startContainer.parentElement;
        if (!el || !el.isConnected) return;
        const rect = el.getBoundingClientRect();
        const inView = rect.top >= 88 && rect.bottom <= window.innerHeight - 64;
        if (!inView) el.scrollIntoView({ behavior: "auto", block: "center" });
        if (idx === delays.length - 1) findScrolledTokenRef.current = token;
      }, delay),
    );
    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
      window.removeEventListener("wheel", stop, opts);
      window.removeEventListener("touchstart", stop, opts);
      window.removeEventListener("keydown", stop, true);
    };
  }, [findFocus, pageNumber, textLayerVersion]);

  useEffect(() => () => clearPdfFindHighlight(pageNumber), [pageNumber]);

  const widthPx = Math.floor(targetWidth * zoom);
  // Once this page has been laid out, its own measured aspect is authoritative:
  // zoom / column-width changes scale by it rather than falling back to the
  // document-wide estimate (which collapsed mixed-orientation PDF pages).
  const heightPx =
    renderedSize && renderedSize.w > 0 && renderedSize.h > 0
      ? Math.abs(renderedSize.w - widthPx) <= 1
        ? renderedSize.h
        : Math.floor(widthPx * (renderedSize.h / renderedSize.w))
      : Math.floor(estimatedHeight * zoom);
  const pageHighlights = annotations
    .filter((a) => a.annoType === "highlight" && a.pageNumber === pageNumber)
    .flatMap((a) => {
      try {
        const parsed = JSON.parse(a.geometryJson) as {
          rects?: Array<{ x: number; y: number; w: number; h: number }>;
        };
        const valid = (parsed.rects ?? []).filter(
          (r) => r && [r.x, r.y, r.w, r.h].every((n) => Number.isFinite(n)) && r.w > 0 && r.h > 0,
        );
        if (valid.length === 0) return [];
        return [{
          id: a.id,
          color: a.color || "#f59e0b",
          // 角标锚点：取整条高亮最右侧 + 最上沿，方便一眼找到「移除」入口
          anchorX: Math.max(...valid.map((r) => r.x + r.w)),
          anchorY: Math.min(...valid.map((r) => r.y)),
          rects: valid.map((r, idx) => ({ key: `${a.id}-${idx}`, ...r })),
        }];
      } catch {
        return [];
      }
    });

  return (
    <div
      id={`nf-pdf-page-${pageNumber}`}
      ref={wrapperRef}
      style={{ width: `${widthPx}px`, minHeight: `${heightPx}px` }}
      className="relative mx-auto overflow-hidden rounded-sm bg-paper-50 shadow-card"
    >
      <canvas ref={canvasRef} className="block w-full" />
      <div
        ref={textLayerRef}
        data-selectable={inkEnabled ? "false" : "true"}
        className={`textLayer ${inkEnabled ? "pointer-events-none select-none" : "pointer-events-auto"}`}
      />
      {ocrPage && <OcrTextLayer data={ocrPage} enabled={!inkEnabled && !clipMode} />}
      {pageHighlights.length > 0 && (
        <div className="pointer-events-none absolute inset-0 z-[5]">
          {pageHighlights.map((hl) =>
            hl.rects.map((h) => (
              <div
                key={h.key}
                style={{
                  left: `${h.x * 100}%`,
                  top: `${h.y * 100}%`,
                  width: `${h.w * 100}%`,
                  height: `${h.h * 100}%`,
                  backgroundColor: hl.color,
                  opacity: 0.3,
                }}
                className="pointer-events-none absolute rounded-sm mix-blend-multiply"
              />
            )),
          )}
          {!inkEnabled && !clipMode && onRemoveHighlight && (
            <>
              {pageHighlights.map((hl) => (
                <button
                  key={`${hl.id}-remove`}
                  type="button"
                  data-testid={`reader-highlight-remove-${hl.id}`}
                  title="移除这条高亮批注"
                  aria-label="移除高亮批注"
                  onClick={(event) => {
                    event.stopPropagation();
                    void onRemoveHighlight(hl.id);
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  style={{
                    left: `${Math.min(0.985, Math.max(0.015, hl.anchorX)) * 100}%`,
                    top: `${Math.min(0.985, Math.max(0.015, hl.anchorY)) * 100}%`,
                  }}
                  className="pointer-events-auto absolute z-[6] inline-flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-amber-500/60 bg-paper-50 text-ink-500 shadow-sm transition hover:bg-amber-100 hover:text-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ocean-500/40"
                >
                  <XIcon className="h-3 w-3" />
                </button>
              ))}
            </>
          )}
        </div>
      )}
      {shouldRender && (
        <div
          className={`absolute inset-0 ${
            inkEnabled ? "pointer-events-auto z-20" : "pointer-events-none z-10"
          }`}
        >
          <HandwritingCanvas
            documentId={documentId}
            pageNumber={pageNumber}
            width={widthPx}
            height={heightPx}
            enabled={inkEnabled}
            annotations={annotations}
            onStrokeSaved={onStrokeSaved}
            onAnnotationsCleared={() => onPageAnnotationsCleared(pageNumber)}
            onUndoLast={onUndoLast}
            hideChrome={true}
            externalTool={externalTool}
            onToggleEraser={onToggleEraser}
            readonlyStrokes={readonlyStrokes}
            onEraseNativeStroke={onEraseNativeStroke}
          />
        </div>
      )}
      {clipMode && shouldRender && (
        <ClipOverlay hint={clipHint} onCaptured={(rect) => onClipCaptured(pageNumber, rect)} />
      )}
      {renderError && (
        <div
          data-testid={`pdf-page-error-${pageNumber}`}
          role="alert"
          className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-2 bg-paper-50/95 px-4 text-center"
        >
          <p className="text-xs font-semibold text-ink-700">第 {pageNumber} 页渲染失败</p>
          <p className="max-w-xs break-words text-meta leading-relaxed text-ink-400">
            {renderError}
          </p>
          <button
            type="button"
            data-testid={`pdf-page-retry-${pageNumber}`}
            onClick={() => {
              setInRange(true);
              setRenderError(null);
              setRetryTick((v) => v + 1);
            }}
            className="nf-compact-btn inline-flex h-9 items-center justify-center rounded-lg border border-ocean-500/40 bg-ocean-500/10 px-3 text-meta font-semibold text-ocean-800 transition hover:bg-ocean-500/20"
          >
            重试渲染
          </button>
        </div>
      )}
      <span className="pointer-events-none absolute bottom-1.5 right-2 z-30 rounded bg-ink-900/5 px-1.5 py-0.5 font-mono text-meta text-ink-400">
        {pageNumber}
      </span>
    </div>
  );
}

