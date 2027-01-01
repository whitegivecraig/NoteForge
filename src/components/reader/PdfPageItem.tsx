import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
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
import {
  computePdfBackingSize,
  createPdfRenderQueue,
  isPageInRenderWindow,
  shouldRerenderPdfCanvas,
  type RenderedBackingMeta,
} from "./pdfRenderQueue";

// 单页 PDF 渲染（双缓冲离屏渲染 + 文本层 + 页内查找高亮 + OCR 文字层 + 手写/原生笔迹）。

/** 离开视口且超出渲染窗口后的回收宽限期：避免快速滚动时刚释放又重新渲染。 */
const RELEASE_GRACE_MS = 300;
/** 当前页前后各保留 3 页作为渲染窗口，更远的页面释放显存只保留占位。 */
export const RENDER_WINDOW_RADIUS = 3;
/**
 * 所有页共享同一个单并发优先级队列：同一时刻最多 1 页在跑 pdf.js 的 page.render + TextLayer。
 * pdf.js worker 本身是单线程的，单并发 + 按离当前页距离优先调度，
 * 能让当前可见页最快出图，且避免多页同时在主线程重建 TextLayer / 离屏 canvas 导致鼠标卡顿。
 */
const sharedPdfRenderQueue = createPdfRenderQueue(1);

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

/**
 * PDF 交互模式（划词 vs 手写）Context：
 * 只有当前驻留的 ~7 页内部交互叶子组件订阅它，非驻留页的 PdfPageItem 自身不接收 inkEnabled prop，
 * 切换「划词 ↔ 手写」时 0/N 个 PdfPageItem 重渲染，避免大 PDF 全列表 memo 失效。
 */
export const PdfInkModeContext = createContext<boolean>(false);

function PdfPageHighlightRemoveButtons({
  highlights,
  clipMode,
  onRemoveHighlight,
}: {
  highlights: Array<{ id: string; anchorX: number; anchorY: number }>;
  clipMode: boolean;
  onRemoveHighlight: (id: string) => void | Promise<void>;
}) {
  const inkEnabled = useContext(PdfInkModeContext);
  if (inkEnabled || clipMode) return null;
  return (
    <>
      {highlights.map((hl) => (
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
  );
}

function PdfPageResidentInkLayer({
  documentId,
  pageNumber,
  widthPx,
  heightPx,
  clipMode,
  ocrPage,
  annotations,
  externalTool,
  onStrokeSaved,
  onPageAnnotationsCleared,
  onUndoLast,
  onToggleEraser,
  readonlyStrokes,
  onEraseNativeStroke,
}: {
  documentId: string;
  pageNumber: number;
  widthPx: number;
  heightPx: number;
  clipMode: boolean;
  ocrPage: OcrPageResult | null;
  annotations: AnnotationItem[];
  externalTool: { mode: DrawMode; color: string; lineWidth: LineWidth };
  onStrokeSaved: (item: AnnotationItem) => void;
  onPageAnnotationsCleared: (page: number) => void;
  onUndoLast: (id: string) => Promise<void>;
  onToggleEraser?: () => void;
  readonlyStrokes?: MappedNativeStroke[];
  onEraseNativeStroke?: (sourceIndex: number) => void;
}) {
  const inkEnabled = useContext(PdfInkModeContext);
  return (
    <>
      {ocrPage && <OcrTextLayer data={ocrPage} enabled={!inkEnabled && !clipMode} />}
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
    </>
  );
}

export interface PdfPageItemProps {
  documentId: string;
  pdf: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  /**
   * 是否处于当前页 ±2 之内（始终保留渲染）。由父组件按当前页算好传布尔值，
   * 翻页时只有跨过窗口边界的少数几页 props 变化，其余页面继续命中 React.memo。
   */
  nearActive: boolean;
  /** 是否处于当前页 ±RENDER_WINDOW_RADIUS 的保留渲染窗口内（同上，传布尔值保住 memo）。 */
  inRenderWindow: boolean;
  /** 当前阅读页的 ref：仅用于给渲染队列排优先级 / 延迟回收判定，不参与 memo 比较。 */
  activePageRef: RefObject<number>;
  targetWidth: number;
  zoom: number;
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
}

export const PdfPageItem = memo(function PdfPageItem({
  documentId,
  pdf,
  pageNumber,
  targetWidth,
  zoom,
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
  nearActive,
  inRenderWindow,
  activePageRef,
}: PdfPageItemProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);

  const totalPages = Math.max(1, pdf.numPages || 1);
  // 保留渲染窗口：当前页前后 ±3 页；当前页附近 ±2 页与页内查找目标强制常驻。
  const pinnedByFocus = findFocus?.page === pageNumber;
  const forcedKeep = nearActive || pinnedByFocus;
  // 双向窗口：resident=true 时挂载 canvas 渲染 / 文本层 / 手写层与 ClipOverlay；
  // 离开视口且超出渲染窗口后置 false，释放显存但保留 renderedSize 作为占位高度。
  const [resident, setResident] = useState(
    () => inRenderWindow || findFocus?.page === pageNumber,
  );
  const intersectingRef = useRef(false);
  const releaseTimerRef = useRef<number | null>(null);
  const findPageRef = useRef<number | null>(findFocus?.page ?? null);
  findPageRef.current = findFocus?.page ?? null;
  const totalPagesRef = useRef(totalPages);
  totalPagesRef.current = totalPages;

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
  // This is intentionally kept when the page is released so it still pins the exact height.
  const [renderedSize, setRenderedSize] = useState<{ w: number; h: number } | null>(null);
  // 记录当前 canvas 实际持有的物理像素尺寸（回收或切文档/重试时置 null）。
  // 分屏开关或缩小窗口时若现有像素已足够清晰，直接 CSS 复用 canvas 与 TextLayer，0 次 pdf.js 重绘。
  const renderedMetaRef = useRef<RenderedBackingMeta | null>(null);
  const renderedPdfRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const renderedRetryRef = useRef(0);

  const clearReleaseTimer = useCallback(() => {
    if (releaseTimerRef.current !== null) {
      window.clearTimeout(releaseTimerRef.current);
      releaseTimerRef.current = null;
    }
  }, []);

  const scheduleRelease = useCallback(() => {
    if (releaseTimerRef.current !== null) return;
    releaseTimerRef.current = window.setTimeout(() => {
      releaseTimerRef.current = null;
      if (intersectingRef.current) return;
      const active = activePageRef.current ?? pageNumber;
      const focusPage = findPageRef.current;
      // 当前页附近 ±2 页 / 页内查找目标强制保留；±3 内属于保留渲染窗口。
      const pinned = focusPage === pageNumber || Math.abs(pageNumber - active) <= 2;
      if (
        pinned ||
        isPageInRenderWindow(pageNumber, active, totalPagesRef.current, RENDER_WINDOW_RADIUS)
      ) {
        return;
      }
      setResident(false);
    }, RELEASE_GRACE_MS);
  }, [pageNumber]);

  useEffect(() => clearReleaseTimer, [clearReleaseTimer]);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            intersectingRef.current = true;
            clearReleaseTimer();
            setResident(true);
            if (entry.intersectionRatio >= 0.25) {
              onBecameVisible(pageNumber);
            }
          } else {
            intersectingRef.current = false;
            scheduleRelease();
          }
        }
      },
      { rootMargin: "700px 0px", threshold: [0, 0.25, 0.6] },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [pageNumber, onBecameVisible, scheduleRelease, clearReleaseTimer]);

  // 当前页变化 / 查找目标变化时维护渲染窗口：进入窗口立即常驻，离开窗口且不在视口内则延迟回收。
  useEffect(() => {
    if (forcedKeep || inRenderWindow) {
      clearReleaseTimer();
      setResident(true);
      return;
    }
    if (!intersectingRef.current) scheduleRelease();
  }, [forcedKeep, inRenderWindow, clearReleaseTimer, scheduleRelease]);

  // 回收页面渲染资源：取消渲染任务、清空 canvas backing store 与文本层 DOM，卸载手写层。
  // renderedSize 保留原值，占位高度不变，不会引起滚动条跳动。
  useEffect(() => {
    if (resident) return;
    renderedMetaRef.current = null;
    if (renderTaskRef.current) {
      try {
        renderTaskRef.current.cancel();
      } catch {
        // ignore
      }
      renderTaskRef.current = null;
    }
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    if (textLayerRef.current) {
      textLayerRef.current.innerHTML = "";
    }
  }, [resident]);

  useEffect(() => {
    if (!resident || targetWidth <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (renderedPdfRef.current !== pdf || renderedRetryRef.current !== retryTick) {
      renderedMetaRef.current = null;
      renderedPdfRef.current = pdf;
      renderedRetryRef.current = retryTick;
    }
    const nextCssW = Math.max(1, Math.floor(targetWidth * zoom));
    const nextCssH =
      renderedSize && renderedSize.w > 0 && renderedSize.h > 0
        ? Math.max(1, Math.floor(nextCssW * (renderedSize.h / renderedSize.w)))
        : Math.max(1, Math.floor(estimatedHeight * zoom));
    const dprNow = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const targetBacking = computePdfBackingSize(nextCssW, nextCssH, dprNow);
    if (
      canvas.width > 0 &&
      canvas.height > 0 &&
      !shouldRerenderPdfCanvas(renderedMetaRef.current, targetBacking.width, targetBacking.height)
    ) {
      return;
    }
    const controller = new AbortController();
    let localTask: pdfjsLib.RenderTask | null = null;
    const priority = Math.abs(pageNumber - (activePageRef.current ?? pageNumber));

    const run = async () => {
      if (controller.signal.aborted) return;
      // 非当前页渲染前让出一帧，避免连续重绘相邻页时阻塞鼠标/滚轮输入。
      if (priority > 0) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 16));
        if (controller.signal.aborted) return;
      }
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
        if (controller.signal.aborted) return;
        const baseViewport = page.getViewport({ scale: 1 });
        onPageAspectMeasuredRef.current?.(
          pageNumber,
          Math.max(0.2, baseViewport.height / Math.max(1, baseViewport.width)),
        );
        const scale = (targetWidth / baseViewport.width) * zoom;
        const viewport = page.getViewport({ scale });
        const nextW = Math.max(1, Math.floor(viewport.width));
        const nextH = Math.max(1, Math.floor(viewport.height));
        // 高分屏按 DPR 放大 backing store（最多 2×，并受最长边 / 总像素上限约束），
        // CSS 逻辑尺寸仍用 nextW×nextH，TextLayer 继续使用逻辑 viewport 保证划词坐标 1:1。
        const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
        const {
          width: backingW,
          height: backingH,
          scale: dprScale,
        } = computePdfBackingSize(nextW, nextH, dpr);
        // Render into an offscreen canvas first so re-renders / resizes never
        // flash the visible PDF page blank white while pdf.js is drawing.
        const offscreen = window.document.createElement("canvas");
        offscreen.width = backingW;
        offscreen.height = backingH;
        const offCtx = offscreen.getContext("2d");
        if (!offCtx || controller.signal.aborted) return;
        const task = page.render({
          canvasContext: offCtx,
          viewport,
          canvas: offscreen,
          transform: dprScale !== 1 ? [dprScale, 0, 0, dprScale, 0, 0] : undefined,
        });
        localTask = task;
        renderTaskRef.current = task;
        await task.promise;
        if (renderTaskRef.current === task) renderTaskRef.current = null;
        if (controller.signal.aborted) return;
        canvas.width = backingW;
        canvas.height = backingH;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, backingW, backingH);
        ctx.drawImage(offscreen, 0, 0);
        renderedMetaRef.current = { backingW, backingH };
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
          if (controller.signal.aborted) {
            if (textLayerRef.current) textLayerRef.current.innerHTML = "";
            setTextLayerVersion((v) => v + 1);
          } else if (textLayerRef.current) {
            const hasText = (textLayerRef.current.textContent ?? "").trim().length > 0;
            if (!hasText) onPageTextlessRef.current(pageNumber);
            setTextLayerVersion((v) => v + 1);
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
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
    };

    void sharedPdfRenderQueue
      .enqueue(priority, controller.signal, run)
      .catch(() => {
        // 队列任务内部已统一 catch / 记日志，这里只兜底吞掉意外拒绝。
      });

    return () => {
      controller.abort();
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
    resident,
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

  const widthPx = Math.max(1, Math.floor(targetWidth * zoom));
  // Once this page has been laid out, its own measured aspect is authoritative:
  // zoom / column-width changes scale by it rather than falling back to the
  // document-wide estimate (which collapsed mixed-orientation PDF pages).
  const heightPx =
    renderedSize && renderedSize.w > 0 && renderedSize.h > 0
      ? Math.abs(renderedSize.w - widthPx) <= 1
        ? renderedSize.h
        : Math.floor(widthPx * (renderedSize.h / renderedSize.w))
      : Math.floor(estimatedHeight * zoom);
  const pageHighlights = useMemo(
    () =>
      annotations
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
        }),
    [annotations, pageNumber],
  );

  const textLayerScale =
    renderedSize && renderedSize.w > 0 && Math.abs(renderedSize.w - widthPx) > 1
      ? widthPx / renderedSize.w
      : 1;
  const textLayerStyle =
    textLayerScale !== 1 && renderedSize
      ? {
          width: `${renderedSize.w}px`,
          height: `${renderedSize.h}px`,
          transform: `scale(${textLayerScale})`,
          transformOrigin: "0 0",
        }
      : undefined;

  return (
    <div
      id={`nf-pdf-page-${pageNumber}`}
      ref={wrapperRef}
      style={{ width: `${widthPx}px`, minHeight: `${heightPx}px` }}
      className="relative mx-auto overflow-hidden rounded-sm bg-paper-50 shadow-card"
    >
      <canvas
        ref={canvasRef}
        className="block"
        style={{ width: `${widthPx}px`, height: `${heightPx}px` }}
      />
      <div ref={textLayerRef} className="textLayer" style={textLayerStyle} />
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
          {onRemoveHighlight && (
            <PdfPageHighlightRemoveButtons
              highlights={pageHighlights}
              clipMode={clipMode}
              onRemoveHighlight={onRemoveHighlight}
            />
          )}
        </div>
      )}
      {resident && (
        <PdfPageResidentInkLayer
          documentId={documentId}
          pageNumber={pageNumber}
          widthPx={widthPx}
          heightPx={heightPx}
          clipMode={clipMode}
          ocrPage={ocrPage}
          annotations={annotations}
          externalTool={externalTool}
          onStrokeSaved={onStrokeSaved}
          onPageAnnotationsCleared={onPageAnnotationsCleared}
          onUndoLast={onUndoLast}
          onToggleEraser={onToggleEraser}
          readonlyStrokes={readonlyStrokes}
          onEraseNativeStroke={onEraseNativeStroke}
        />
      )}
      {clipMode && resident && (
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
              setResident(true);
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
});
