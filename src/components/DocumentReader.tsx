import { ReaderSidePane } from "./reader/ReaderSidePane";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import JSZip from "jszip";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "../lib/pdfWorker?worker&url";
import {
  api,
  type AnnotationItem,
  type Course,
  type CreateFlashcardInput,
  type DocumentItem,
  type Flashcard,
  type Note,
  type OcrPageResult,
  type ReviewFlashcardInput,
} from "../lib/api";
import { errorDetail } from "../lib/format";
import { useDeveloperMode } from "../lib/useDeveloperMode";
import {
  readerClipNoteTitle,
  readerDragHarnessPrompt,
  readerQueuedNotice,
  readerQueuedToast,
  readerSendFailedPrefix,
  readerSendLabel,
  readerSendTitle,
} from "../lib/uiLabels";
import { hasVocabTag, serializeVocabEntry } from "../lib/vocab";
import { vocabKeyFromFront } from "../lib/vocabImport";
import {
  isSingleEnglishWord,
  looksEnglishText,
  lookupWord,
  normalizeLookupWord,
  translateWithAi,
  type LookupProviders,
  type WordLookupResult,
} from "../lib/wordLookup";
import {
  clearPdfFindHighlight,
  sanitizePdfText,
  type PdfFindFocus,
} from "../lib/pdfText";
import { HandwritingCanvas, type DrawMode, type LineWidth } from "./HandwritingCanvas";
import { PenBoxPanel, PEN_BOX_ICON, PEN_BOX_TOOL_ICONS } from "./PenBoxPanel";
import { loadLastPen, saveLastPen, type PenBoxPen } from "../lib/penBox";
import {
  mapContinuousNativeInkToPages,
  mapScratchNativeInkToPage,
  parseNativeInkPayload,
  type RawNativeInkStroke,
} from "../lib/nativeInk";
import {
  BookOpenIcon,
  CameraIcon,
  ChevronDownIcon,
  LayersIcon,
  LoaderIcon,
  PenLineIcon,
  SearchIcon,
  SparkleIcon,
  XIcon,
} from "./Icons";
import { MarkdownBody } from "./NotePanel";
import { clipMarkdownSrc } from "./ClipImage";
import { pdfjsDocumentOptions } from "../lib/pdfResources";
import { extractPdfPageText, type PdfReadablePage } from "../lib/pdfReading";
import {
  collectHandwritingPages,
  isAndroidPenOnlyEnv,
  isSelectableTextDocument,
} from "../lib/handwritingIndex";
import { pushBackHandler } from "../lib/backStack";
import { MISTAKE_REASONS, buildMistakeNoteDraft, normalizeMistakeReason } from "../lib/mistake";
import { useIsPhoneLayout } from "../lib/useMediaQuery";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

import { ClipOverlay, type ClipRect } from "./reader/ClipOverlay";
import { PdfInkModeContext, PdfPageItem, RENDER_WINDOW_RADIUS } from "./reader/PdfPageItem";
import { isPageInRenderWindow } from "./reader/pdfRenderQueue";
import { useSideWorkbench } from "./reader/useSideWorkbench";
import { ReaderOverlays, ReaderSelectionPanels } from "./reader/ReaderOverlays";
import {
  buildEpubChapterHtml,
  getEpubSpinePaths,
  isImagePath,
  MAX_TEXT_DECODE_BYTES,
  paginateText,
  parseVocabAiReply,
  READER_H_PAN_DEADZONE_PX,
  READER_V_LOCK_PX,
  selectionContextBlock,
  sliceSentenceAt,
} from "./reader/epubEngine";
import {
  canOcrLocally,
  defaultInkModeForDocument,
  loadBookmarks,
  loadSavedPage,
  saveBookmarks,
  saveSavedPage,
  type ReaderBookmark,
  type ReaderFindHit,
} from "./reader/readerLocal";

export interface DocumentReaderProps {
  document: DocumentItem;
  onClose: () => void;
  /** When true, renders inline inside a split-screen column instead of covering the viewport. */
  embedded?: boolean;
  /** Requested landing page (e.g. from a workspace search hit); falls back to the saved page. */
  initialPage?: number;
  /** Forced starting tool. Omit to keep the platform default (pen on touch, text selection on desktop). */
  initialTool?: "select" | "ink";
  /** Fired after the reader creates/updates notes or excerpts, so App can refresh counts. */
  onDataChanged?: () => void;
  /** Toast bridge for saves made inside the reader (side notes, excerpts, screenshots). */
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
  /** Fired after a page is queued for an external MCP harness. */
  onHarnessChanged?: () => void;
  /** 生词本独立成课：确保「单词本」课程存在，划词入库统一收在这里。 */
  onEnsureVocabCourse?: () => Promise<{ id: string } | null>;
  /** 协同侧栏：AI 助教 / 闪卡所需的课程、笔记、闪卡与回调（由 App 经 DocumentPanel 透传）。 */
  courses?: Course[];
  notes?: Note[];
  flashcards?: Flashcard[];
  platform?: string;
  aiRefreshKey?: number;
  onCreateFlashcard?: (input: CreateFlashcardInput) => Promise<boolean>;
  onSaveAsNote?: (courseId: string, title: string, contentMd: string) => Promise<boolean>;
  onSaveAsFlashcard?: (courseId: string, frontMd: string, backMd: string) => Promise<boolean>;
  onSendToHarness?: (payload: {
    courseId: string | null;
    title: string;
    questionMd: string;
    targetWorker?: string;
  }) => Promise<boolean>;
  onReviewFlashcard?: (input: ReviewFlashcardInput) => Promise<boolean>;
  onOpenHarness?: () => void;
  /** v2.0 Batch 3：把当前 PDF 页正文送入「英文精读」，并带上 原文 P.N 回跳锚点。 */
  onSendPageToReading?: (payload: {
    documentId: string;
    title: string;
    content: string;
    pageNumber: number;
  }) => void;
}

export function DocumentReader({
  document,
  onClose,
  embedded = false,
  initialPage,
  initialTool,
  onDataChanged,
  onToast,
  onHarnessChanged,
  onEnsureVocabCourse,
  courses = [],
  notes: notesProp,
  flashcards = [],
  platform,
  aiRefreshKey = 0,
  onCreateFlashcard,
  onSaveAsNote,
  onSaveAsFlashcard,
  onSendToHarness,
  onReviewFlashcard,
  onOpenHarness,
  onSendPageToReading,
}: DocumentReaderProps) {
  const [pageNumber, setPageNumber] = useState(() => initialPage ?? loadSavedPage(document.id));
  // SG-03：页内查找 + 书签
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findBusy, setFindBusy] = useState(false);
  // NF-067: first scan of a long PDF extracts page text in batches (~4 s on 185 pages);
  // show scanned/total so the wait is visibly moving instead of a silent spinner.
  const [findProgress, setFindProgress] = useState<{ scanned: number; total: number } | null>(null);
  const [findDone, setFindDone] = useState(false);
  const [findResults, setFindResults] = useState<ReaderFindHit[]>([]);
  const [findIndex, setFindIndex] = useState(0);
  // NF-062: the query the current hit list was produced with, plus the in-page
  // highlight target. Null while the find panel is closed.
  const [findActiveQuery, setFindActiveQuery] = useState("");
  const [findFocus, setFindFocus] = useState<PdfFindFocus | null>(null);
  const findTokenRef = useRef(0);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [bookmarkTab, setBookmarkTab] = useState<"bookmarks" | "ink">("bookmarks");
  const [bookmarks, setBookmarks] = useState<ReaderBookmark[]>(() => loadBookmarks(document.id));
  const [totalPages, setTotalPages] = useState(Math.max(1, document.pageCount));
  const [zoom, setZoom] = useState(1);
  // Android APK ships no offline OCR: PDFs always open in pen/handwriting mode
  // without the desktop 「划词」 toggle. TXT / Markdown are real DOM text, so
  // they keep 划词 (long-press selection → 摘录 / 加入生词本) on Android too.
  // v1.2.0: the native ink page's left rail 「划词」 button explicitly reopens
  // this reader with initialTool="select" — the one Android PDF path allowed
  // to use text selection (高亮 / 摘录 / 生词本 / 问 AI).
  const [androidEnv] = useState(() => isAndroidPenOnlyEnv());
  // v2.4.x：APK 的划词 WebView 改用与原生 Kotlin 手写页（NativeInkActivity）同一套界面——
  // 48px 单行顶栏 + 48px 左侧笔栏（#FAF7F0 暖纸底、#142238 墨色、紧凑文字按钮）。
  // 桌面端与内嵌分屏保持原有宽屏工具栏不变。
  const androidKotlinChrome = androidEnv && !embedded;
  const [textSelectable] = useState(() => isSelectableTextDocument(document));
  const [penOnly] = useState(() => androidEnv && !textSelectable && initialTool !== "select");
  const [inkEnabled, setInkEnabled] = useState(() =>
    penOnly ? true : initialTool ? initialTool === "ink" : defaultInkModeForDocument(document),
  );
  // v2.4.x：APK 划词模式（非手写）的顶栏不再放缩放百分比 / 页码 / 书签，
  // 页码与书签统一收进左下角「页码 · 书签」折叠按钮，平时折叠、点开才展开。
  const androidSelectChrome = androidKotlinChrome && !inkEnabled;
  const [pageBookmarkOpen, setPageBookmarkOpen] = useState(false);
  // v2.4.x 笔盒：划词页与 PDF 手写工具栏左栏的收藏笔面板（与原生 Kotlin 手写页共用同一份数据）。
  const [penBoxOpen, setPenBoxOpen] = useState(false);
  // One-time usage hint shown when the reader was opened from the shelf's
  // 「划词 · 查找」 corner button, or when an Android text document starts in 划词.
  const [selectHintOpen, setSelectHintOpen] = useState(
    !penOnly && (initialTool === "select" || (androidEnv && textSelectable)),
  );
  // Region screenshot -> image_crop excerpt + insert into the side note.
  const developer = useDeveloperMode();
  const [clipMode, setClipMode] = useState(false);
  const [clipTarget, setClipTarget] = useState<"note" | "harness" | "mistake">("note");
  const [clipMistakeReason, setClipMistakeReason] = useState<string>(MISTAKE_REASONS[0]);
  const [clipSaving, setClipSaving] = useState(false);
  const [harnessSending, setHarnessSending] = useState(false);
  // 划词「收错题」：轻量错因快选面板 + 保存状态
  const [selectionMistakeOpen, setSelectionMistakeOpen] = useState(false);
  const [selectionMistakeReason, setSelectionMistakeReason] = useState<string>(MISTAKE_REASONS[0]);
  const [selectionMistakeSaving, setSelectionMistakeSaving] = useState(false);

  // 阅读交互模式切换：划词 ↔ 手写（顶部切换与左侧笔栏的「划词」/ 笔工具共用同一套逻辑）。
  const enterSelectMode = () => {
    setInkEnabled(false);
    setClipMode(false);
    setPenBoxOpen(false);
    setSelectedText("");
    selectionSnapshotRef.current = null;
  };
  const enterInkMode = () => {
    setInkEnabled(true);
    setClipMode(false);
    setPenBoxOpen(false);
    setSelectedText("");
    selectionSnapshotRef.current = null;
    setPageBookmarkOpen(false);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
  };

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [textPages, setTextPages] = useState<string[]>([]);
  const [epubChapters, setEpubChapters] = useState<string[]>([]);
  const [epubHtml, setEpubHtml] = useState<string>("");
  const epubZipRef = useRef<JSZip | null>(null);
  const epubAssetCacheRef = useRef<Map<string, string>>(new Map());
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  // Shared pen tool state for continuous multi-page PDF handwriting.
  // 初始值读取上次用笔（与原生手写页同一套笔盒记忆）；没有记录时为 钢笔 / 墨黑 / 4。
  const [pdfToolMode, setPdfToolMode] = useState<DrawMode>(() => loadLastPen()?.tool ?? "pen");
  const [inkRailHost, setInkRailHost] = useState<HTMLDivElement | null>(null);
  // v2.3.0 手机版：手写工具栏默认收起（避免窄屏被左笔栏占掉宽度），点「笔栏」按钮再展开；平板 / 桌面保持常显。
  const isPhoneLayout = useIsPhoneLayout();
  const [inkRailOpen, setInkRailOpen] = useState<boolean>(() => !isPhoneLayout);
  const inkRailVisible = !isPhoneLayout || inkRailOpen;
  const [pdfToolColor, setPdfToolColor] = useState<string>(() => loadLastPen()?.color ?? "#142238");
  const [pdfToolWidth, setPdfToolWidth] = useState<LineWidth>(() => loadLastPen()?.width ?? 4);
  // Real measured scroll-container width so PDFs never fall back to a stale 820px guess.
  const [containerWidth, setContainerWidth] = useState(0);
  const containerWidthRef = useRef(0);

  // Side-by-side live typing note pane inside the reader (升级为「协同侧栏」：笔记 | AI 助教 | 闪卡).
  const [selectedText, setSelectedText] = useState("");
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const [savingSelection, setSavingSelection] = useState(false);
  const [vocabOpen, setVocabOpen] = useState(false);
  const [quickLookupOpen, setQuickLookupOpen] = useState(false);
  const selectionSnapshotRef = useRef<{
    text: string;
    pageNumber: number;
    rects: ClipRect[];
    /** Sentence that wraps the selection — the 生词本 example sentence. */
    context: string;
  } | null>(null);
  const { handleNewSideNote, handleSelectSideNote, handleSaveSideNote, persistSideNote, courseFlashcards, docSourceLink, fcReviewCard, openSidePaneTab, askAiAboutSelection, handleSideAiSaveNote, handleSideAiSaveFlashcard, handleSaveQuickFlashcard, startSideFlashcardReview, rateSideFlashcard, notePaneOpen, setNotePaneOpen, sidePaneTab, setSidePaneTab, courseNotes, activeNoteId, noteTitle, setNoteTitle, noteContent, setNoteContent, noteSaving, setNoteSaving, noteStatus, setNoteStatus, notePreview, setNotePreview, aiPromptSeed, fcFormOpen, setFcFormOpen, fcFront, setFcFront, fcBack, setFcBack, fcSaving, fcNotice, setFcNotice, fcReviewOpen, setFcReviewOpen, fcReviewQueue, setFcReviewQueue, fcReviewIndex, setFcReviewIndex, fcReviewFlipped, setFcReviewFlipped, fcReviewBusy } = useSideWorkbench({ document, notesProp, pageNumber, onDataChanged, flashcards, selectedText, selectionSnapshotRef, setSelectedText, setQuickLookupOpen, setSelectionMistakeOpen, setVocabOpen, onSaveAsNote, onToast, onSaveAsFlashcard, onCreateFlashcard, onReviewFlashcard });
  const [pdfAspect, setPdfAspect] = useState(1.414);
  // Per-page true height/width ratios so mixed landscape/portrait PDFs get exact
  // placeholder heights; pdfAspect is only the median fallback for unsampled pages.
  const [pageAspects, setPageAspects] = useState<Record<number, number>>({});
  const pageAspectsRef = useRef<Record<number, number>>({});
  const lastProgrammaticJumpRef = useRef<number | null>(null);
  // Reading anchor (page + fractional offset inside that page). Captured on every scroll and
  // restored whenever page heights change (note pane toggle, window resize, zoom) so the
  // reader keeps the same page instead of drifting several pages with the raw scrollTop.
  const anchorRef = useRef<{ page: number; ratio: number } | null>(null);
  const suppressVisibleUntilRef = useRef(0);

  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  // NF-067: per-document page-text cache for in-document find. Extracting text for every page on
  // every query cost 1.5–5 s on a 185-page textbook; cache the sanitized page text instead so
  // repeated queries are instant and the first query can extract missing pages in parallel.
  const pdfFindTextRef = useRef<{ docId: string; pages: Map<number, string> }>({
    docId: document.id,
    pages: new Map(),
  });
  const findRunRef = useRef(0);
  const pdfLoadingTaskRef = useRef<ReturnType<typeof pdfjsLib.getDocument> | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const wheelCooldownRef = useRef(0);
  const [canvasSize, setCanvasSize] = useState({ width: 760, height: 560 });

  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [rawNativeInk, setRawNativeInk] = useState<RawNativeInkStroke[]>([]);
  // Offline OCR overlay for scanned / image-only PDF pages (keyed by page number).
  const [ocrPages, setOcrPages] = useState<Record<number, OcrPageResult>>({});
  const [ocrCacheChecked, setOcrCacheChecked] = useState<Record<number, boolean>>({});
  const [textlessPages, setTextlessPages] = useState<Record<number, boolean>>({});
  const [ocrLoadingPage, setOcrLoadingPage] = useState<number | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const ocrBusyRef = useRef(false);
  const ocrRunTokenRef = useRef(0);
  // Snapshot of the dragged text selection (normalized rects + page) captured at
  // selection time. Clicking a toolbar button must not lose the geometry if the
  // browser collapses the live DOM selection on mousedown.
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  const isScratch = document.filePath.startsWith("scratch://");
  const isPdf =
    document.fileType === "pdf" || /\.pdf$/i.test(document.filePath);
  const isEpub =
    document.fileType === "epub" || /\.epub$/i.test(document.filePath);
  // v2.4.0：Android WebView 以「划词」模式打开 PDF 时，顶栏「手写」直接回跳原生压感手写页，
  // 避免误进无压感的 WebView canvas 手写层造成两套手写割裂。
  const canReturnToNativeInk =
    androidEnv &&
    isPdf &&
    initialTool === "select" &&
    typeof window !== "undefined" &&
    (typeof (window as unknown as { NoteForgeNative?: { openInkWithPdf?: unknown } }).NoteForgeNative
      ?.openInkWithPdf === "function" ||
      typeof (
        window as unknown as { NoteForgeNative?: { openInkWithPdfAtPage?: unknown } }
      ).NoteForgeNative?.openInkWithPdfAtPage === "function");
  // 回原生手写页前先落盘当前页码，再把原生手写页盖在上面；
  // 刻意不调用 onClose()，让已加载好的 DocumentReader / pdf.js 实例热驻留，
  // 下次从原生手写再点「划词」时底层直接就是已就绪的阅读器，0 闪回书架、0 重新读大 PDF。
  // v2.4.x：划词页左侧笔栏（对齐原生 Kotlin 手写页 UI）点笔 / 线宽 / 颜色时，
  // 通过 openInkWithPdfAtPagePreset 把预置一次性带给原生手写页（旧壳无此入口时退回普通回跳）。
  const returnToNativeInk = useCallback(
    (preset?: { tool?: "pen" | "highlighter" | "eraser"; color?: string; width?: number }) => {
      try {
        saveSavedPage(document.id, pageNumber);
      } catch {
        // localStorage 不可用时仍继续回跳原生手写页
      }
      try {
        const native = (
          window as unknown as {
            NoteForgeNative?: {
              openInkWithPdfAtPagePreset?: (
                docId: string,
                title: string,
                pageNumber: number,
                pdfPath: string,
                tool: string,
                color: string,
                width: number,
              ) => void;
              openInkWithPdfAtPage?: (
                docId: string,
                title: string,
                pageNumber: number,
                pdfPath: string,
              ) => void;
              openInkWithPdf?: (
                docId: string,
                title: string,
                pageNumber: number,
                pdfPath: string,
              ) => void;
            };
          }
        ).NoteForgeNative;
        if (
          preset &&
          typeof native?.openInkWithPdfAtPagePreset === "function"
        ) {
          native.openInkWithPdfAtPagePreset(
            document.id,
            document.title,
            pageNumber,
            document.filePath,
            preset.tool ?? "",
            preset.color ?? "",
            preset.width ?? -1,
          );
          return;
        }
        // 优先走强制落页入口：写入一次性 pending_force_page_* 契约，Book 与书签位置不同也精准回到当前页。
        if (typeof native?.openInkWithPdfAtPage === "function") {
          native.openInkWithPdfAtPage(document.id, document.title, pageNumber, document.filePath);
        } else {
          native?.openInkWithPdf?.(document.id, document.title, pageNumber, document.filePath);
        }
      } catch {
        // 原生桥不可用时退回关闭
        onClose();
      }
    },
    [document.id, document.title, document.filePath, pageNumber, onClose],
  );

  // Load synced Android native ink (`noteforge_ink/*.json`) so tablet handwriting
  // renders on top of desktop PDF / scratchbook pages (and enters clips & Harness).
  useEffect(() => {
    let active = true;
    const targetPage = isPdf ? null : pageNumber;
    api
      .readNativeInkStrokes(document.id, targetPage)
      .then((raw) => {
        if (!active) return;
        setRawNativeInk(raw ? parseNativeInkPayload(raw) : []);
      })
      .catch(() => {
        if (active) setRawNativeInk([]);
      });
    return () => {
      active = false;
    };
  }, [document.id, isPdf, pageNumber]);

  const nativeInkByPage = useMemo(
    () =>
      isPdf && rawNativeInk.length > 0 && totalPages > 0
        ? mapContinuousNativeInkToPages(rawNativeInk, totalPages, pageAspects, pdfAspect)
        : null,
    [isPdf, rawNativeInk, totalPages, pageAspects, pdfAspect],
  );

  const handleEraseNativeStroke = useCallback(
    (sourceIndex: number) => {
      setRawNativeInk((prev) => prev.filter((_, idx) => idx !== sourceIndex));
      const targetPage = isPdf ? null : pageNumber;
      void api
        .deleteNativeInkStrokes(document.id, targetPage, [sourceIndex])
        .catch(() => {
          // Best-effort persistence; local state already reflects erasure.
        });
    },
    [document.id, isPdf, pageNumber],
  );

  const scratchNativeInk = useMemo(
    () =>
      !isPdf && rawNativeInk.length > 0
        ? mapScratchNativeInkToPage(
            rawNativeInk,
            canvasSize.width > 0 ? canvasSize.height / canvasSize.width : 1.414,
          )
        : undefined,
    [isPdf, rawNativeInk, canvasSize.width, canvasSize.height],
  );
  const isMarkdown =
    document.fileType === "markdown" || /\.(md|markdown)$/i.test(document.filePath);
  const canClip =
    (isPdf && !loading && Boolean(pdfDocRef.current)) ||
    Boolean(imageUrl) ||
    isScratch;

  const handlePageTextless = useCallback((page: number) => {
    setTextlessPages((prev) => (prev[page] ? prev : { ...prev, [page]: true }));
  }, []);

  const runOcrForPage = useCallback(
    async (pageToOcr: number, force = false) => {
      const pdf = pdfDocRef.current;
      if (!pdf || ocrBusyRef.current || (!force && ocrPages[pageToOcr])) return;
      const token = ocrRunTokenRef.current;
      ocrBusyRef.current = true;
      setOcrLoadingPage(pageToOcr);
      setOcrError(null);
      try {
        const pdfPage = await pdf.getPage(pageToOcr);
        if (token !== ocrRunTokenRef.current) return;
        const base = pdfPage.getViewport({ scale: 1 });
        const scale = Math.max(
          0.5,
          Math.min(
            1600 / Math.max(1, base.width),
            2200 / Math.max(1, base.height),
          ),
        );
        const viewport = pdfPage.getViewport({ scale });
        const canvas = window.document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("当前环境不支持 Canvas OCR");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await pdfPage.render({ canvasContext: ctx, viewport, canvas }).promise;
        if (token !== ocrRunTokenRef.current) return;
        const result = await api.ocrReaderPage(canvas.toDataURL("image/png"));
        if (token !== ocrRunTokenRef.current) return;
        if (result.width <= 0 || result.height <= 0) {
          throw new Error("OCR 返回的页面尺寸无效");
        }
        const serialized = JSON.stringify(result);
        // Persist to unlimited disk cache (<data_dir>/ocr_cache/) + localStorage fallback.
        void api.writePageOcrCache(document.id, pageToOcr, serialized).catch(() => {});
        try {
          window.localStorage.setItem(`nf_ocr_v1_${document.id}_${pageToOcr}`, serialized);
        } catch {
          // localStorage 5MB quota may be full; disk cache above is authoritative.
        }
        setOcrPages((prev) => ({ ...prev, [pageToOcr]: result }));
        setOcrCacheChecked((prev) => ({ ...prev, [pageToOcr]: true }));
        if (result.lines.length > 0) {
          setOcrError(null);
          setSelectionNotice(
            `已为第 ${pageToOcr} 页叠加 OCR 文字层，可拖选划词或高亮`,
          );
        } else {
          setOcrError(`第 ${pageToOcr} 页未识别到文字`);
        }
      } catch (err) {
        if (token === ocrRunTokenRef.current) {
          setOcrError(`OCR 识别失败：${errorDetail(err)}`);
        }
      } finally {
        if (token === ocrRunTokenRef.current) {
          ocrBusyRef.current = false;
          setOcrLoadingPage((current) => (current === pageToOcr ? null : current));
        }
      }
    },
    [document.id, ocrPages],
  );

  // Restore cached OCR for the active page from disk cache (or legacy localStorage),
  // then mark the page as cache-checked before auto-OCR can fire.
  useEffect(() => {
    if (!isPdf || loading) return;
    const page = pageNumber;
    if (ocrPages[page] || ocrCacheChecked[page]) return;
    let cancelled = false;
    (async () => {
      let raw: string | null = null;
      try {
        raw = await api.readPageOcrCache(document.id, page);
      } catch {
        // ignore and fall back to localStorage
      }
      if (!raw) {
        try {
          raw = window.localStorage.getItem(`nf_ocr_v1_${document.id}_${page}`);
        } catch {
          raw = null;
        }
      }
      if (cancelled) return;
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as OcrPageResult;
          if (
            parsed &&
            parsed.width > 0 &&
            parsed.height > 0 &&
            Array.isArray(parsed.lines)
          ) {
            setOcrPages((prev) => (prev[page] ? prev : { ...prev, [page]: parsed }));
          }
        } catch {
          // ignore malformed cache entries
        }
      }
      setOcrCacheChecked((prev) => (prev[page] ? prev : { ...prev, [page]: true }));
    })();
    return () => {
      cancelled = true;
    };
  }, [document.id, isPdf, loading, ocrCacheChecked, ocrPages, pageNumber]);

  useEffect(() => {
    if (
      !isPdf ||
      loading ||
      inkEnabled ||
      clipMode ||
      !textlessPages[pageNumber] ||
      !ocrCacheChecked[pageNumber] ||
      ocrPages[pageNumber] ||
      ocrBusyRef.current
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void runOcrForPage(pageNumber);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [
    isPdf,
    loading,
    inkEnabled,
    clipMode,
    textlessPages,
    ocrCacheChecked,
    pageNumber,
    ocrPages,
    runOcrForPage,
  ]);

  // Load document bytes once per document.id
  useEffect(() => {
    let cancelled = false;
    let createdBlobUrl: string | null = null;
    ocrRunTokenRef.current += 1;
    ocrBusyRef.current = false;
    setOcrPages({});
    setOcrCacheChecked({});
    setTextlessPages({});
    setOcrLoadingPage(null);
    setOcrError(null);
    setPageNumber(initialPage ?? loadSavedPage(document.id));
    setBookmarks(loadBookmarks(document.id));
    setBookmarkTab("bookmarks");
    setFindResults([]);
    setFindDone(false);
    setFindQuery("");
    setFindOpen(false);
    setFindActiveQuery("");
    setFindFocus(null);
    findTokenRef.current += 1;
    clearPdfFindHighlight();
    setBookmarksOpen(false);

    setError(null);
    setPdfAspect(1.414);
    setPageAspects({});
    pageAspectsRef.current = {};
    setTextPages([]);
    setEpubChapters([]);
    setEpubHtml("");
    epubZipRef.current = null;
    epubAssetCacheRef.current = new Map();
    setImageUrl(null);
    pdfDocRef.current = null;
    // NF-067: a (re)loaded PDF gets a fresh find-text cache; cancel any in-flight scan.
    pdfFindTextRef.current = { docId: document.id, pages: new Map() };
    findRunRef.current += 1;
    anchorRef.current = null;

    if (isScratch) {
      setTotalPages(20);
      setLoading(false);
      return;
    }

    setLoading(true);
    (async () => {
      try {
        const raw = await api.readDocumentBytes(document.id);
        if (cancelled) return;
        const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : new Uint8Array(raw);

        if (document.fileType === "pdf" || /\.pdf$/i.test(document.filePath)) {
          const task = pdfjsLib.getDocument(pdfjsDocumentOptions(bytes));
          pdfLoadingTaskRef.current = task;
          const pdf = await task.promise;
          if (cancelled) {
            void task.destroy();
            return;
          }
          pdfDocRef.current = pdf;
          setTotalPages(pdf.numPages);
          // Sample the first 5 pages plus the initial landing page in parallel:
          // a 2-page landscape cover must not define the ratio of 200 portrait pages.
          const initialTarget = Math.min(
            pdf.numPages,
            Math.max(1, initialPage ?? loadSavedPage(document.id)),
          );
          const samplePages = Array.from(
            new Set([
              ...Array.from({ length: Math.min(5, pdf.numPages) }, (_, i) => i + 1),
              initialTarget,
            ]),
          );
          const sampled: Record<number, number> = {};
          await Promise.all(
            samplePages.map(async (p) => {
              try {
                const page = await pdf.getPage(p);
                const vp = page.getViewport({ scale: 1 });
                if (vp.width > 0) {
                  sampled[p] = Math.max(0.2, vp.height / Math.max(1, vp.width));
                }
              } catch {
                // ignore transient page failures; background scan / lazy render retries
              }
            }),
          );
          if (cancelled) return;
          const sampledValues = Object.values(sampled).sort((a, b) => a - b);
          if (sampledValues.length > 0) {
            const mid = Math.floor(sampledValues.length / 2);
            const median =
              sampledValues.length % 2 === 0
                ? (sampledValues[mid - 1] + sampledValues[mid]) / 2
                : sampledValues[mid];
            setPdfAspect(median);
          }
          pageAspectsRef.current = sampled;
          setPageAspects(sampled);
        } else if (document.fileType === "epub" || /\.epub$/i.test(document.filePath)) {
          const zip = await JSZip.loadAsync(bytes);
          const spineFiles = await getEpubSpinePaths(zip);
          const htmlFiles = (
            spineFiles.length > 0
              ? spineFiles
              : Object.keys(zip.files)
                  .filter((name) => /\.(xhtml|html|htm)$/i.test(name) && !zip.files[name].dir)
                  .sort()
          ).slice(0, 300);
          if (cancelled) return;
          epubZipRef.current = zip;
          setEpubChapters(htmlFiles);
          setTotalPages(Math.max(1, htmlFiles.length));
        } else if (isImagePath(document.filePath)) {
          const blob = new Blob([bytes]);
          createdBlobUrl = URL.createObjectURL(blob);
          setImageUrl(createdBlobUrl);
          setTotalPages(1);
        } else {
          const slice =
            bytes.byteLength > MAX_TEXT_DECODE_BYTES
              ? bytes.subarray(0, MAX_TEXT_DECODE_BYTES)
              : bytes;
          const decoded = new TextDecoder("utf-8").decode(slice);
          const suffix =
            bytes.byteLength > MAX_TEXT_DECODE_BYTES
              ? "\n\n……（文件超过 8MB，已仅展示前 8MB 内容以避免卡顿）"
              : "";
          const pages = paginateText(decoded + suffix);
          setTextPages(pages);
          setTotalPages(Math.max(1, pages.length));
        }
      } catch (err) {
        if (!cancelled) setError(errorDetail(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
      // Destroy the loading task/document so the pdf.js worker and page caches are released
      // (cleanup() alone only drops render caches).
      if (pdfLoadingTaskRef.current) {
        void pdfLoadingTaskRef.current.destroy();
        pdfLoadingTaskRef.current = null;
      }
      // Destroying the loading task terminates the pdf.js worker and releases page caches
      // (cleanup() alone only dropped render caches).
      pdfDocRef.current = null;
    };
  }, [document.id, document.filePath, document.fileType, isScratch]);

  useEffect(() => {
    // Wait until document metadata (real pdf.numPages / chapter count) finishes loading
    // so we never clamp a saved page (e.g. page 42) back to 1 and overwrite localStorage.
    if (loading) return;
    if (pageNumber > totalPages) {
      setPageNumber(totalPages);
      return;
    }
    try {
      saveSavedPage(document.id, pageNumber);
    } catch {
      // ignore storage quota errors
    }
  }, [document.id, pageNumber, totalPages, loading]);

  // 跨端同步拉到新的文档书签时刷新当前阅读器里的书签栏状态。
  useEffect(() => {
    const onUserStateChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ ids?: string[] }>).detail;
      const ids = detail?.ids;
      if (!Array.isArray(ids)) return;
      if (ids.includes(`bookmarks:${document.id}`)) {
        setBookmarks(loadBookmarks(document.id));
      }
    };
    window.addEventListener("nf-user-state-changed", onUserStateChanged);
    return () => window.removeEventListener("nf-user-state-changed", onUserStateChanged);
  }, [document.id]);

  // Horizontal position is intentionally NOT re-centered when the PDF fits the viewport
  // width (zoom <= 1.01). The old effect that forced scrollLeft back to 0 on every zoom /
  // resize / pane toggle snapped the page to center after the user parked it sideways.
  // Re-centering now only happens through the explicit "重置缩放 / 适应宽度" action.

  // Paginated PDF pages are a flat, vertically ordered list that stays mounted for as long as
  // the document is open, so cache the node list once instead of running querySelectorAll on
  // every scroll event (deep in a 185-page book that meant thousands of DOM lookups per second).
  const pdfPageElsRef = useRef<{ key: string; els: HTMLElement[] }>({ key: "", els: [] });
  const anchorRafRef = useRef<number | null>(null);

  // Record which page (and how far into it) sits at the top of the viewport right now.
  // The pages are stacked in reading order, so binary search the first/last page crossing the
  // viewport top: O(log n) rect reads per call instead of walking all pages from page 1.
  const capturePdfAnchor = useCallback(() => {
    const el = containerRef.current;
    if (!el || !pdfDocRef.current) return;
    const key = `${document.id}:${totalPages}`;
    if (
      pdfPageElsRef.current.key !== key ||
      pdfPageElsRef.current.els.length === 0 ||
      !pdfPageElsRef.current.els[0].isConnected
    ) {
      pdfPageElsRef.current = {
        key,
        els: Array.from(el.querySelectorAll<HTMLElement>('[id^="nf-pdf-page-"]')),
      };
    }
    const pages = pdfPageElsRef.current.els;
    if (pages.length === 0) return;
    const scRect = el.getBoundingClientRect();
    const viewportTop = el.scrollTop;
    let lo = 0;
    let hi = pages.length - 1;
    let bestIdx = -1;
    let bestTop = 0;
    let bestHeight = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const rect = pages[mid].getBoundingClientRect();
      const top = rect.top - scRect.top + viewportTop;
      if (top <= viewportTop + 4) {
        if (rect.height > 0) {
          bestIdx = mid;
          bestTop = top;
          bestHeight = rect.height;
        }
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (bestIdx < 0) {
      anchorRef.current = { page: 1, ratio: 0 };
      return;
    }
    const pageEl = pages[bestIdx];
    const bestPage = Number(pageEl.id.replace("nf-pdf-page-", "")) || 1;
    anchorRef.current = { page: bestPage, ratio: (viewportTop - bestTop) / bestHeight };
  }, [document.id, totalPages]);

  // Scroll events can fire several times per frame; coalesce anchor capture to one rAF per
  // frame so smooth scrolling never pays synchronous layout reads on every event tick.
  const scheduleCapturePdfAnchor = useCallback(() => {
    if (anchorRafRef.current !== null) return;
    anchorRafRef.current = window.requestAnimationFrame(() => {
      anchorRafRef.current = null;
      capturePdfAnchor();
    });
  }, [capturePdfAnchor]);

  useEffect(
    () => () => {
      if (anchorRafRef.current !== null) {
        window.cancelAnimationFrame(anchorRafRef.current);
        anchorRafRef.current = null;
      }
    },
    [],
  );

  // Re-apply the captured anchor after page heights changed (runs before paint, so the
  // reader never flashes at a shifted position).
  const restorePdfAnchor = useCallback(() => {
    const el = containerRef.current;
    const anchor = anchorRef.current;
    if (!el || !anchor || !pdfDocRef.current) return;
    const pageEl = el.querySelector<HTMLElement>(`#nf-pdf-page-${anchor.page}`);
    if (!pageEl) return;
    const scRect = el.getBoundingClientRect();
    const rect = pageEl.getBoundingClientRect();
    if (rect.height <= 0) return;
    const top = rect.top - scRect.top + el.scrollTop;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const target = Math.min(maxScroll, Math.max(0, top + anchor.ratio * rect.height));
    suppressVisibleUntilRef.current = performance.now() + 600;
    el.scrollTop = target;
    setPageNumber((prev) => (prev === anchor.page ? prev : anchor.page));
  }, []);

  useLayoutEffect(() => {
    restorePdfAnchor();
  }, [containerWidth, zoom, pageAspects, restorePdfAnchor]);

  // Merge freshly measured page ratios while keeping the reading anchor stable:
  // the anchor is captured against the old DOM before the state update, then
  // restored in the layout effect above once the new heights are committed.
  const updatePageAspects = useCallback(
    (measured: Record<number, number>) => {
      const next = { ...pageAspectsRef.current };
      let changed = false;
      for (const [key, value] of Object.entries(measured)) {
        const p = Number(key);
        if (pageAspectsRef.current[p] === undefined || Math.abs(pageAspectsRef.current[p] - value) > 0.001) {
          next[p] = value;
          changed = true;
        }
      }
      if (!changed) return;
      pageAspectsRef.current = next;
      const pendingTarget = lastProgrammaticJumpRef.current ?? initialScrollTargetRef.current;
      if (pendingTarget !== null) {
        anchorRef.current = { page: pendingTarget, ratio: 0 };
      } else {
        capturePdfAnchor();
      }
      setPageAspects(next);
    },
    [capturePdfAnchor],
  );

  const handlePageAspectMeasured = useCallback(
    (page: number, aspect: number) => {
      updatePageAspects({ [page]: aspect });
    },
    [updatePageAspects],
  );

  // Background scan of all page ratios in 24-page batches (cancelled on document
  // switch / unmount). Yields between batches so UI stays responsive and any
  // landscape foldout / table buried deep in the PDF gets an exact placeholder.
  useEffect(() => {
    if (loading || !isPdf) return;
    const pdf = pdfDocRef.current;
    if (!pdf) return;
    let cancelled = false;
    const BATCH_SIZE = 24;
    (async () => {
      for (let start = 1; start <= pdf.numPages && !cancelled; start += BATCH_SIZE) {
        const end = Math.min(pdf.numPages, start + BATCH_SIZE - 1);
        const batch: Record<number, number> = {};
        const tasks: Array<Promise<void>> = [];
        for (let p = start; p <= end; p += 1) {
          if (pageAspectsRef.current[p] !== undefined) continue;
          tasks.push(
            (async () => {
              try {
                const page = await pdf.getPage(p);
                const vp = page.getViewport({ scale: 1 });
                if (vp.width > 0) {
                  batch[p] = Math.max(0.2, vp.height / Math.max(1, vp.width));
                }
              } catch {
                // page destroyed on document switch; ignore
              }
            })(),
          );
        }
        if (tasks.length > 0) {
          await Promise.all(tasks);
          if (cancelled) return;
          if (Object.keys(batch).length > 0) updatePageAspects(batch);
        }
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [document.id, loading, isPdf, updatePageAspects]);

  const handleWheelPaging = (event: React.WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) return; // handled by the non-passive native listener below
    // NOTE: wheel paging never resets scrollLeft — a sideways-parked page stays where it is.
    // PDFs use native continuous vertical scrolling (no jerky snap-to-next-page).
    if (pdfDocRef.current || isEpub) return;
    if (totalPages <= 1) return;
    const el = containerRef.current;
    if (!el) return;
    const now = Date.now();
    if (now - wheelCooldownRef.current < 280) return;
    if (Math.abs(event.deltaY) < 20) return;

    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
    const atTop = el.scrollTop <= 4;
    if (event.deltaY > 0 && atBottom && pageNumber < totalPages) {
      wheelCooldownRef.current = now;
      setPageNumber((p) => Math.min(totalPages, p + 1));
      el.scrollTop = 0;
    } else if (event.deltaY < 0 && atTop && pageNumber > 1) {
      wheelCooldownRef.current = now;
      setPageNumber((p) => Math.max(1, p - 1));
      window.setTimeout(() => {
        if (containerRef.current) {
          containerRef.current.scrollTop = containerRef.current.scrollHeight;
        }
      }, 60);
    }
  };

  // React registers `wheel` as a passive root listener, so preventDefault() inside onWheel is
  // ignored and Ctrl+wheel triggered WebView zoom as well. Attach a non-passive native listener
  // for zoom only.
  useEffect(() => {
    if (loading) return;
    const el = containerRef.current;
    if (!el) return;
    const onNativeWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.15 : -0.15;
      setZoom((z) => Math.min(2.5, Math.max(0.5, Number((z + delta).toFixed(2)))));
    };
    el.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => el.removeEventListener("wheel", onNativeWheel);
  }, [loading]);

  // Horizontal pan deadzone for the reader scroll container (PDF / EPUB / image).
  // A sideways drag only starts scrolling the container after it travels past
  // READER_H_PAN_DEADZONE_PX AND clearly dominates the vertical axis, so a vertical
  // page-turn swipe with slight sideways jitter never drifts horizontally. Once past
  // the threshold the container scrolls sideways freely, and scrollLeft is never
  // snapped back to center on release / next touch.
  useEffect(() => {
    if (loading) return;
    const el = containerRef.current;
    if (!el) return;
    let active = false;
    let unlocked = false;
    let lockedVertical = false;
    let startX = 0;
    let startY = 0;
    let lastX = 0;

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        active = false;
        return;
      }
      active = true;
      unlocked = false;
      lockedVertical = false;
      startX = lastX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!active || event.touches.length !== 1) return;
      // Only intercept when the container can actually scroll sideways
      // (zoomed in / content wider than the viewport); otherwise native vertical
      // scrolling (incl. EPUB iframe reading) is left completely untouched.
      if (el.scrollWidth <= el.clientWidth + 1) return;
      const x = event.touches[0].clientX;
      const y = event.touches[0].clientY;
      const adx = Math.abs(x - startX);
      const ady = Math.abs(y - startY);
      if (!unlocked) {
        if (lockedVertical) return;
        if (ady > READER_V_LOCK_PX && ady >= adx * 1.4) {
          lockedVertical = true;
          return;
        }
        if (adx >= READER_H_PAN_DEADZONE_PX && adx > ady * 1.15) {
          unlocked = true;
          lastX = x;
          event.preventDefault();
          return;
        }
        if (adx > ady) {
          // Horizontal intent but still inside the deadzone: swallow the drift.
          event.preventDefault();
        }
        return;
      }
      event.preventDefault();
      el.scrollLeft -= x - lastX;
      lastX = x;
    };

    const onTouchEnd = () => {
      active = false;
      unlocked = false;
      lockedVertical = false;
      // scrollLeft is intentionally left where the user parked it.
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd);
    el.addEventListener("touchcancel", onTouchEnd);
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [loading, document.id]);

  // Stable callback so PdfPageItem's IntersectionObserver effect is not torn down and
  // rebuilt on every parent render (each page change / stroke / selection change).
  const handlePageBecameVisible = useCallback((visiblePage: number) => {
    if (
      performance.now() < suppressVisibleUntilRef.current ||
      lastProgrammaticJumpRef.current !== null ||
      initialScrollTargetRef.current !== null
    ) {
      return;
    }
    setPageNumber((prev) => (prev === visiblePage ? prev : visiblePage));
  }, []);

  const onPdfStrokeSaved = useCallback((item: AnnotationItem) => {
    setAnnotations((prev) => [...prev, item]);
  }, []);

  const onPdfPageAnnotationsCleared = useCallback((page: number) => {
    setAnnotations((prev) => prev.filter((a) => a.pageNumber !== page));
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (totalPages <= 1) return;
      // PDFs are paged by continuous scroll + IntersectionObserver; arrow keys only flipped
      // pageNumber without moving the viewport, so ink could be saved onto the wrong page.
      if (pdfDocRef.current) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setPageNumber((p) => Math.max(1, p - 1));
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setPageNumber((p) => Math.min(totalPages, p + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [totalPages]);

  // Lazily render the active EPUB chapter with native XHTML/CSS/images.
  useEffect(() => {
    const zip = epubZipRef.current;
    if (!zip || epubChapters.length === 0) return;
    const chapterPath = epubChapters[pageNumber - 1];
    if (!chapterPath) return;
    let cancelled = false;
    void buildEpubChapterHtml(zip, chapterPath, zoom, epubAssetCacheRef.current)
      .then((html) => {
        if (!cancelled) setEpubHtml(html);
      })
      .catch((err) => {
        if (cancelled) return;
        const message = String(errorDetail(err))
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        setEpubHtml(
          `<p style="padding:24px;color:#b91c1c">本章排版失败：${message}</p>`,
        );
      });
    return () => {
      cancelled = true;
    };
  }, [epubChapters, pageNumber, zoom]);

  const initialPdfScrollDoneRef = useRef(false);
  const initialScrollTargetRef = useRef<number | null>(null);

  // Measure real scroll container width reliably (including window resize, split/note pane toggle).
  // 首次测量立即生效（首屏不能等）；之后窗口拖动 / 侧栏切换统一走 160ms 防抖，
  // 避免拖动 Windows 窗口时 1 秒几十次 setContainerWidth 引发全量页面重绘雪崩。
  // 左侧笔栏已改为绝对定位悬浮，不再挤压阅读区宽度，因此依赖里不再需要 inkEnabled。
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let debounceTimer = 0;
    const measure = () => {
      const w = containerRef.current?.clientWidth ?? 0;
      if (w <= 0) return;
      if (Math.abs(containerWidthRef.current - w) <= 2) return;
      containerWidthRef.current = w;
      setContainerWidth(w);
    };
    const scheduleMeasure = () => {
      if (containerWidthRef.current === 0) {
        measure();
        return;
      }
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = 0;
        measure();
      }, 220);
    };
    if (containerWidthRef.current === 0) measure();
    const raf = window.requestAnimationFrame(scheduleMeasure);
    window.addEventListener("resize", scheduleMeasure);
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleMeasure) : null;
    ro?.observe(el);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", scheduleMeasure);
      if (debounceTimer) window.clearTimeout(debounceTimer);
      ro?.disconnect();
    };
  }, [loading, embedded]);
  useEffect(() => {
    if (!loading && pdfDocRef.current && initialPdfScrollDoneRef.current) {
      // 热驻留复用场景（如 Android 从原生手写再次切回划词）：PDF 已就绪，直接跳到新页码，无需重载。
      if (typeof initialPage === "number" && initialPage > 0) {
        const clamped = Math.min(totalPages, Math.max(1, initialPage));
        const el = window.document.getElementById(`nf-pdf-page-${clamped}`);
        if (el) {
          lastProgrammaticJumpRef.current = clamped;
          suppressVisibleUntilRef.current = performance.now() + 700;
          el.scrollIntoView({ behavior: "auto", block: "start" });
          setPageNumber(clamped);
          window.setTimeout(() => {
            lastProgrammaticJumpRef.current = null;
          }, 600);
        } else {
          setPageNumber(clamped);
        }
      }
      // 顺带刷新原生手写笔迹，让刚刚在原生页画的新笔迹立刻可见。
      void api
        .readNativeInkStrokes(document.id, isPdf ? null : initialPage ?? pageNumber)
        .then((raw) => setRawNativeInk(raw ? parseNativeInkPayload(raw) : []))
        .catch(() => {});
      return;
    }
    initialPdfScrollDoneRef.current = false;
    const saved = initialPage ?? loadSavedPage(document.id);
    initialScrollTargetRef.current = saved > 1 ? saved : null;
  }, [document.id, initialPage]);

  // Once PDF finishes loading AND the page placeholders are laid out, scroll
  // straight to the restored saved page (e.g. page 9 of 173) WITHOUT letting
  // page 1's IntersectionObserver overwrite pageNumber / localStorage. The
  // rAF retry makes this deterministic when containerWidth is still 0 at the
  // first commit after loading flips to false.
  useEffect(() => {
    if (loading || !pdfDocRef.current || initialPdfScrollDoneRef.current) return;
    if (containerWidth <= 0) return;
    const target = initialScrollTargetRef.current ?? pageNumber;
    if (target <= 1) {
      initialScrollTargetRef.current = null;
      initialPdfScrollDoneRef.current = true;
      return;
    }
    let attempts = 0;
    let raf = 0;
    let cancelled = false;
    const run = () => {
      if (cancelled || initialPdfScrollDoneRef.current) return;
      const el = window.document.getElementById(`nf-pdf-page-${target}`);
      if (!el) {
        // Pages are not mounted yet (width measurement / paint still pending).
        if (attempts++ < 120) {
          raf = window.requestAnimationFrame(run);
        }
        return;
      }
      initialPdfScrollDoneRef.current = true;
      lastProgrammaticJumpRef.current = target;
      suppressVisibleUntilRef.current = performance.now() + 700;
      el.scrollIntoView({ behavior: "auto", block: "start" });
      setPageNumber(target);
      window.setTimeout(() => {
        initialScrollTargetRef.current = null;
        lastProgrammaticJumpRef.current = null;
      }, 600);
    };
    raf = window.requestAnimationFrame(run);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [loading, containerWidth, pageNumber]);

  const jumpToPage = useCallback(
    (target: number) => {
      const clamped = Math.min(totalPages, Math.max(1, target));
      setPageNumber(clamped);
      if (pdfDocRef.current) {
        lastProgrammaticJumpRef.current = clamped;
        const el = window.document.getElementById(`nf-pdf-page-${clamped}`);
        if (el) {
          // Long jumps (find hits / global-search hits far from the current page) land
          // instantly: a smooth crawl past dozens of lazily rendered pages both takes
          // seconds and shifts the target as heights get corrected.
          const far = Math.abs(el.getBoundingClientRect().top) > window.innerHeight * 2;
          el.scrollIntoView({ behavior: far ? "auto" : "smooth", block: "start" });
        }
        window.setTimeout(() => {
          lastProgrammaticJumpRef.current = null;
        }, 450);
      }
    },
    [totalPages],
  );

  // Skip single-page render effect for PDFs (PdfPageItem handles lazy continuous rendering).
  useEffect(() => {
    const pdf = pdfDocRef.current;
    const canvas = pdfCanvasRef.current;
    if (!pdf || !canvas || loading || totalPages > 0) return;

    let cancelled = false;
    (async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const rawWidth = containerRef.current?.clientWidth ?? 760;
        const targetWidth = Math.max(300, embedded ? rawWidth : rawWidth - 48);
        const scale = (targetWidth / baseViewport.width) * zoom;
        const viewport = page.getViewport({ scale });

        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        setCanvasSize({ width: canvas.width, height: canvas.height });

        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        if (cancelled) return;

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
        }
      } catch (err) {
        if (!cancelled) setError(errorDetail(err));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pageNumber, loading, zoom]);

  // Keep overlay canvas size synced to viewport (window resize only — avoids ResizeObserver/scrollbar loops).
  useEffect(() => {
    if (pdfDocRef.current) return;
    const updateSize = () => {
      const vw = Math.max(320, window.innerWidth - 48);
      const vh = Math.max(640, window.innerHeight - 48);
      const nextW = Math.round(vw * zoom);
      const nextH = Math.round((isScratch ? Math.max(vh, 1100) : vh) * zoom);
      setCanvasSize((prev) =>
        prev.width === nextW && prev.height === nextH
          ? prev
          : { width: nextW, height: nextH },
      );
    };
    updateSize();
    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, [loading, textPages, epubChapters, imageUrl, pageNumber, zoom, isScratch]);

  const loadAnnotations = useCallback(async () => {
    try {
      // Load ALL annotations of the document once. Loading only the "current" page made
      // strokes/highlights on other visible PDF pages vanish on every page change and
      // raced with the visibility observer while scrolling.
      const list = await api.listAnnotations(document.id, null);
      setAnnotations(list);
    } catch (err) {
      setError(errorDetail(err));
    }
  }, [document.id]);

  useEffect(() => {
    void loadAnnotations();
  }, [loadAnnotations]);

  // Auto-dismiss selection confirmation notices after 3s.
  useEffect(() => {
    if (!selectionNotice) return;
    const timer = window.setTimeout(() => setSelectionNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [selectionNotice]);

  const handleUndoLast = useCallback(async (id: string) => {
    await api.deleteAnnotation(id);
    setAnnotations((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // 文字高亮批注：点击高亮角标即可移除，不再「划上去就删不掉」。
  const handleRemoveHighlight = useCallback(
    async (id: string) => {
      try {
        await api.deleteAnnotation(id);
        setAnnotations((prev) => prev.filter((item) => item.id !== id));
        onToast?.("success", "已移除高亮批注");
      } catch (err) {
        setError(errorDetail(err));
        onToast?.("error", `移除高亮失败：${errorDetail(err)}`);
      }
    },
    [onToast],
  );

  /**
 * Read the live DOM selection, snapshot its page + normalized rectangles, and
 * show the action bar. Listening to `selectionchange` (not just mouseup) makes
 * drag-selection reliable even when the pointer is released outside the page.
 */
  const readDomSelection = useCallback(() => {
    if (inkEnabled || clipMode || penOnly) return;
    const active = window.document.activeElement as HTMLElement | null;
    const sel = window.getSelection();
    const container = containerRef.current;
    if (!container) return;
    const clearIfUnrelated = () => {
      if (active?.closest("[data-nf-selection-bar]")) return;
      selectionSnapshotRef.current = null;
      setSelectedText("");
    };
    if (!sel || sel.rangeCount === 0) {
      clearIfUnrelated();
      return;
    }
    const range = sel.getRangeAt(0);
    const rawSelection = sel.toString();
    // PDF 文字层里内嵌子集字体的私有区字形（如 MathType 的 PMExtra 括号）
    // 没有可显示的字形，直接当选中文字存进错题/摘录会变成「□□」；统一走清洗。
    const text = sanitizePdfText(rawSelection);
    const anchorNode = range.commonAncestorContainer;
    const anchorEl =
      anchorNode.nodeType === Node.ELEMENT_NODE
        ? (anchorNode as Element)
        : anchorNode.parentElement;
    // Selecting or typing inside the reader's own action bar (e.g. the 生词本
    // draft fields) must never overwrite the page selection it was built from.
    if (anchorEl?.closest("[data-nf-selection-bar]")) return;
    // Ignore selections inside the side-note inputs / search boxes; clear the
    // reading selection bar when focus moves elsewhere.
    if (!anchorEl || !container.contains(anchorEl)) {
      clearIfUnrelated();
      return;
    }
    if (!text) {
      clearIfUnrelated();
      return;
    }

    let targetPage = pageNumber;
    let targetEl: HTMLElement | null = null;
    if (pdfDocRef.current) {
      const pageEl = anchorEl.closest<HTMLElement>('[id^="nf-pdf-page-"]');
      if (pageEl) {
        targetEl = pageEl;
        const parsedPage = Number.parseInt(pageEl.id.replace("nf-pdf-page-", ""), 10);
        if (Number.isFinite(parsedPage)) targetPage = parsedPage;
      } else {
        targetEl = window.document.getElementById(`nf-pdf-page-${pageNumber}`);
      }
    } else {
      targetEl = stageRef.current;
    }
    const bounds = (targetEl ?? stageRef.current ?? container).getBoundingClientRect();
    const rects: ClipRect[] = [];
    if (bounds.width > 0 && bounds.height > 0) {
      for (const r of Array.from(range.getClientRects())) {
        if (r.width <= 1 || r.height <= 1) continue;
        const left = Math.max(r.left, bounds.left);
        const right = Math.min(r.right, bounds.right);
        const top = Math.max(r.top, bounds.top);
        const bottom = Math.min(r.bottom, bounds.bottom);
        if (right - left <= 1 || bottom - top <= 1) continue;
        rects.push({
          x: (left - bounds.left) / bounds.width,
          y: (top - bounds.top) / bounds.height,
          w: (right - left) / bounds.width,
          h: (bottom - top) / bounds.height,
        });
      }
    }
    // Capture the sentence that wraps the word while the DOM range is still
    // live: the 生词本 card stores it as the 语境例句 (context example).
    let context = "";
    try {
      // 偏移量按原始选区长度算（DOM 文本里还带着私有区字形），落在清洗前的 block 文本上。
      const rawLen = rawSelection.trim().length;
      const block = selectionContextBlock(anchorEl, rawLen + 40);
      if (block.contains(range.startContainer) && block.contains(range.endContainer)) {
        const pre = window.document.createRange();
        pre.selectNodeContents(block);
        pre.setEnd(range.startContainer, range.startOffset);
        const start = pre.toString().length;
        context = sliceSentenceAt(block.textContent ?? "", start, start + rawLen);
      }
    } catch {
      context = "";
    }
    selectionSnapshotRef.current = { text, pageNumber: targetPage, rects, context };
    setSelectedText(text);
    setSelectionNotice(null);
  }, [clipMode, inkEnabled, pageNumber, penOnly]);

  useEffect(() => {
    if (inkEnabled || clipMode || penOnly) return;
    let raf = 0;
    const onSelectionChange = () => {
      window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(() => readDomSelection());
    };
    window.document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      window.cancelAnimationFrame(raf);
      window.document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, [clipMode, inkEnabled, penOnly, readDomSelection]);

  const handleMouseUpSelection = () => {
    if (inkEnabled || clipMode || penOnly) return;
    readDomSelection();
  };

  const handleSaveHighlight = async () => {
    if (penOnly || !selectedText || savingSelection) return;
    setSavingSelection(true);
    try {
      const snap = selectionSnapshotRef.current;
      const matches = snap && snap.text === selectedText;
      const targetPage = matches ? snap.pageNumber : pageNumber;
      const rects = matches ? snap.rects : [];
      const created = await api.createAnnotation({
        documentId: document.id,
        pageNumber: targetPage,
        annoType: "highlight",
        color: "#f59e0b",
        geometryJson: JSON.stringify({ rects, text: selectedText }),
        comment: selectedText.slice(0, 120),
      });
      setAnnotations((prev) => [...prev, created]);
      window.getSelection()?.removeAllRanges();
      selectionSnapshotRef.current = null;
      setSelectedText("");
      setSelectionNotice(
        rects.length > 0
          ? "已添加高亮批注"
          : "已添加高亮批注（未捕获到选区位置，已保存为文字批注）",
      );
    } catch (err) {
      setError(errorDetail(err));
    } finally {
      setSavingSelection(false);
    }
  };

  const handleSaveExcerpt = async () => {
    if (penOnly || !selectedText || savingSelection) return;
    setSavingSelection(true);
    try {
      const snap = selectionSnapshotRef.current;
      const matches = snap && snap.text === selectedText;
      await api.createExcerpt({
        documentId: document.id,
        pageNumber: matches ? snap.pageNumber : pageNumber,
        excerptType: "text",
        contentText: selectedText,
      });
      window.getSelection()?.removeAllRanges();
      selectionSnapshotRef.current = null;
      setSelectedText("");
      setSelectionNotice("已保存为文字摘录");
      onDataChanged?.();
      onToast?.("success", "已保存摘录");
    } catch (err) {
      setError(errorDetail(err));
    } finally {
      setSavingSelection(false);
    }
  };

  /** 划词「收错题」：选中文字 → 结构化错题笔记（附原页码回跳与错因标签）。 */
  const handleSaveSelectionMistake = async () => {
    if (penOnly || !selectedText.trim() || selectionMistakeSaving) return;
    setSelectionMistakeSaving(true);
    try {
      const snap = selectionSnapshotRef.current;
      const matches = snap && snap.text === selectedText;
      const targetPage = matches ? snap.pageNumber : pageNumber;
      const reason = normalizeMistakeReason(selectionMistakeReason);
      const draft = buildMistakeNoteDraft({
        stemMd: selectedText.trim(),
        docLink: `doc:${document.id}#${targetPage}`,
        reason,
      });
      await api.createNote({
        courseId: document.courseId,
        title: draft.title,
        contentMd: draft.contentMd,
        noteType: draft.noteType,
        tags: draft.tags,
        documentId: document.id,
      });
      window.getSelection()?.removeAllRanges();
      selectionSnapshotRef.current = null;
      setSelectedText("");
      setSelectionMistakeOpen(false);
      setSelectionNotice(
        reason
          ? `已收入错题本（错因：${reason}，原文 P.${targetPage}）`
          : `已收入错题本（原文 P.${targetPage}）`,
      );
      onDataChanged?.();
      onToast?.("success", reason ? `已收入错题本（错因：${reason}）` : "已收入错题本");
    } catch (err) {
      const message = errorDetail(err);
      setError(`收入错题本失败：${message}`);
      onToast?.("error", `收入错题本失败：${message}`);
    } finally {
      setSelectionMistakeSaving(false);
    }
  };

  // ---- 生词本: selected word → SRS card (front = word, back = 音标/语境释义/例句) ----
  const [vocabWord, setVocabWord] = useState("");
  const [vocabPhonetic, setVocabPhonetic] = useState("");
  const [vocabMeaning, setVocabMeaning] = useState("");
  const [vocabRoots, setVocabRoots] = useState("");
  const [vocabSentence, setVocabSentence] = useState("");
  const [vocabPage, setVocabPage] = useState(pageNumber);
  const [vocabAiBusy, setVocabAiBusy] = useState(false);
  const [vocabSaving, setVocabSaving] = useState(false);
  const [vocabNotice, setVocabNotice] = useState<string | null>(null);
  const [vocabDuplicate, setVocabDuplicate] = useState(false);
  // v1.5 英文精读联动：划词快速查词 / 翻译（单英文单词查词，英文段落翻译）
  const [quickLookupLoading, setQuickLookupLoading] = useState(false);
  const [quickLookupError, setQuickLookupError] = useState<string | null>(null);
  const [quickLookupResult, setQuickLookupResult] = useState<WordLookupResult | null>(null);
  const [quickTranslation, setQuickTranslation] = useState("");
  // v2.0 Batch 3：双击查词跨 `selectedText` 重置 effect 的待查词 + 本页精读提取中标记
  const pendingDoubleClickLookupRef = useRef<{ word: string; raw: string } | null>(null);
  const [sendingToReading, setSendingToReading] = useState(false);

  // A brand-new page selection invalidates the previous draft (stale word/例句).
  useEffect(() => {
    setVocabOpen(false);
    setVocabNotice(null);
    setVocabDuplicate(false);
    setQuickLookupOpen(false);
    setQuickLookupLoading(false);
    setQuickLookupError(null);
    setQuickLookupResult(null);
    setQuickTranslation("");
    setSelectionMistakeOpen(false);
  }, [selectedText]);

  // v2.0 Batch 3：双击 PDF 英文单词后，等上面的重置 effect 跑完再自动发起查词。
  useEffect(() => {
    const pending = pendingDoubleClickLookupRef.current;
    if (!pending) return;
    const current = selectedText.trim();
    if (!current) return;
    const matchesPending = current === pending.raw || normalizeLookupWord(current) === pending.word;
    if (!matchesPending) return;
    pendingDoubleClickLookupRef.current = null;
    void runQuickLookupText(current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedText]);

  const quickLookupMode = isSingleEnglishWord(selectedText)
    ? "word"
    : looksEnglishText(selectedText)
      ? "translate"
      : null;

  const closeQuickLookup = () => {
    setQuickLookupOpen(false);
    setQuickLookupError(null);
  };

  const runQuickLookupText = async (rawText: string) => {
    const text = rawText.trim();
    if (!text) return;
    const mode = isSingleEnglishWord(text)
      ? "word"
      : looksEnglishText(text)
        ? "translate"
        : null;
    if (!mode) return;
    setQuickLookupOpen(true);
    setQuickLookupLoading(true);
    setQuickLookupError(null);
    setQuickLookupResult(null);
    setQuickTranslation("");
    const providers: LookupProviders = {
      lookupOnline: (word) => api.lookupWordOnline(word),
      lookupOfflineDict: (word) => api.lookupOfflineDictionary(word),
      listAiProviders: () => api.listAiProviders(),
      aiChat: (providerId, messages, temperature) =>
        api.aiChatCompletion(providerId, messages, temperature),
    };
    try {
      if (mode === "word") {
        const snap = selectionSnapshotRef.current;
        const context = snap && snap.text === text ? snap.context : "";
        let cards: Awaited<ReturnType<typeof api.listFlashcards>> = [];
        try {
          cards = await api.listFlashcards(null, false, 20000);
        } catch {
          cards = [];
        }
        const result = await lookupWord(text, context, Array.isArray(cards) ? cards : [], providers);
        setQuickLookupResult(result);
      } else {
        const translated = await translateWithAi(text, providers);
        setQuickTranslation(translated || "AI 未返回译文");
      }
    } catch (err) {
      setQuickLookupError(errorDetail(err));
    } finally {
      setQuickLookupLoading(false);
    }
  };

  const runQuickLookup = async () => {
    const text = selectedText.trim();
    if (!text || !quickLookupMode || quickLookupLoading) return;
    await runQuickLookupText(text);
  };

  /** 通过坐标取词（双击未形成选区时的兜底）。 */
  const wordAtPoint = (clientX: number, clientY: number): string => {
    try {
      const doc = window.document as Document & {
        caretRangeFromPoint?: (x: number, y: number) => Range | null;
        caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
      };
      let node: Node | null = null;
      let offset = 0;
      if (typeof doc.caretRangeFromPoint === "function") {
        const range = doc.caretRangeFromPoint(clientX, clientY);
        if (range) {
          node = range.startContainer;
          offset = range.startOffset;
        }
      } else if (typeof doc.caretPositionFromPoint === "function") {
        const pos = doc.caretPositionFromPoint(clientX, clientY);
        if (pos) {
          node = pos.offsetNode;
          offset = pos.offset;
        }
      }
      if (!node || node.nodeType !== Node.TEXT_NODE) return "";
      const raw = node.textContent ?? "";
      const isWordChar = (ch: string) => /[A-Za-z'’-]/.test(ch);
      let start = Math.min(Math.max(0, offset), raw.length);
      let end = start;
      while (start > 0 && isWordChar(raw[start - 1])) start -= 1;
      while (end < raw.length && isWordChar(raw[end])) end += 1;
      return raw.slice(start, end).replace(/^['’-]+|['’-]+$/g, "");
    } catch {
      return "";
    }
  };

  /**
   * v2.0 Batch 3：PDF 划词模式下双击单个英文单词直接弹出快捷查词气泡，
   * 无需辛苦拖选精准首尾；查词走 5 级回退（含本地离线词典）。
   */
  const handleDoubleClickWord = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (inkEnabled || clipMode || penOnly) return;
    const cleanWord = (raw: string) =>
      String(raw ?? "")
        .replace(/^[^A-Za-z]+|[^A-Za-z'-]+$/g, "")
        .replace(/^['’-]+|['’-]+$/g, "");
    const domSelection = sanitizePdfText(window.getSelection()?.toString() ?? "");
    let word = cleanWord(domSelection);
    if (!word || !isSingleEnglishWord(word)) {
      word = cleanWord(wordAtPoint(event.clientX, event.clientY));
    }
    if (!word || !isSingleEnglishWord(word)) return;
    const normalized = normalizeLookupWord(word);
    if (!normalized) return;

    const currentSelected = selectedText.trim();
    if (currentSelected === word || normalizeLookupWord(currentSelected) === normalized) {
      // 重复双击同一个词时 selectedText 不变，直接查词
      pendingDoubleClickLookupRef.current = null;
      void runQuickLookupText(currentSelected || word);
      return;
    }
    pendingDoubleClickLookupRef.current = { word: normalized, raw: word };
    // 浏览器双击未形成选区（或选区停在旧词）时，手动设置目标词让面板可见。
    if (domSelection !== word) {
      setSelectedText(word);
    }
  };

  /** v2.0 Batch 3：提取当前 PDF 页正文（含扫描页 OCR 兜底）并送入英文精读。 */
  const handleSendCurrentPageToReading = async () => {
    if (sendingToReading) return;
    const pdf = pdfDocRef.current;
    if (!isPdf || !pdf) {
      onToast?.("info", "仅 PDF 文档支持「本页精读」");
      return;
    }
    if (!onSendPageToReading) {
      onToast?.("info", "当前环境未接入英文精读入口");
      return;
    }
    setSendingToReading(true);
    try {
      const page = await pdf.getPage(pageNumber);
      const { text } = await extractPdfPageText(
        page as unknown as PdfReadablePage,
        document.id,
        pageNumber,
      );
      const trimmed = text.trim();
      if (!trimmed) {
        onToast?.("info", "当前页没有提取到文字（可能是纯图片页且本机离线 OCR 不可用）");
        return;
      }
      onSendPageToReading({
        documentId: document.id,
        title: document.title || "PDF 文档",
        content: trimmed,
        pageNumber,
      });
    } catch (err) {
      onToast?.("error", `提取当前页失败：${errorDetail(err)}`);
    } finally {
      setSendingToReading(false);
    }
  };

  const openVocabDraft = () => {
    const word = selectedText.trim();
    if (!word || penOnly) return;
    const snap = selectionSnapshotRef.current;
    const same = snap && snap.text === word;
    setVocabWord(word);
    setVocabPhonetic("");
    setVocabMeaning("");
    setVocabRoots("");
    setVocabSentence(same ? snap.context : "");
    setVocabPage(same ? snap.pageNumber : pageNumber);
    setVocabNotice(null);
    setVocabDuplicate(false);
    setVocabOpen(true);
    const key = vocabKeyFromFront(word);
    if (key) {
      void api
        .listFlashcards(null, false, 20000)
        .then((all) => {
          const exists = Array.isArray(all)
            ? all.some((card) => hasVocabTag(card.tags) && vocabKeyFromFront(card.frontMd) === key)
            : false;
          setVocabDuplicate(exists);
        })
        .catch(() => {});
    }
  };

  const closeVocabDraft = () => {
    setVocabOpen(false);
    setVocabNotice(null);
    setVocabDuplicate(false);
  };

  /** Optional: fill 音标 / 语境释义 / 词根词缀 from the configured AI provider. */
  const runVocabAiComplete = async () => {
    if (vocabAiBusy) return;
    const word = vocabWord.trim();
    if (!word) return;
    setVocabAiBusy(true);
    setVocabNotice(null);
    try {
      const raw = await api.listAiProviders();
      const providers = Array.isArray(raw) ? raw : [];
      const provider = providers.find((item) => item.isDefault) ?? providers[0];
      if (!provider) {
        setVocabNotice("还没配置 AI 模型：可到「AI」面板填本地 Ollama 或兼容网关；不补全也能直接入库。");
        return;
      }
      const prompt = [
        "你是英语学习词典。根据词与语境例句，只输出一个 JSON 对象，不要代码块与解释：",
        '{"phonetic":"含斜杠的国际音标","meaning":"该语境下的中文释义，20 字内","roots":"词根词缀拆解，如 pre-(前)+dict(说)，没有则空串"}',
        `词：${word}`,
        `语境例句：${vocabSentence.trim() || "（无，按通用义项处理）"}`,
      ].join("\n");
      const reply = await api.aiChatCompletion(
        provider.id,
        [
          { role: "system", content: "你只输出合法 JSON。" },
          { role: "user", content: prompt },
        ],
        0.2,
      );
      const parsed = parseVocabAiReply(reply);
      if (parsed.phonetic) setVocabPhonetic(parsed.phonetic);
      if (parsed.meaning) setVocabMeaning(parsed.meaning);
      if (parsed.roots) setVocabRoots(parsed.roots);
      setVocabNotice(
        parsed.phonetic || parsed.meaning || parsed.roots
          ? `已用「${provider.name}」补全，可改完再入库`
          : "AI 回复无法解析，请手动填写或直接入库",
      );
    } catch (err) {
      // AI is a bonus step: a failure must never block the plain 入库 path.
      setVocabNotice(`AI 补全失败：${errorDetail(err)}；直接入库不受影响`);
    } finally {
      setVocabAiBusy(false);
    }
  };

  // 词条 → 闪卡正反面走 lib/vocab 的约定：正面只放单词，背面是「释义/音标/例句/词根/回跳」
  // 字段行，标签带 `vocab`，这样阅读器里收集的词会直接落进单词本模式、跟手填卡片同一种格式。
  const buildVocabDraft = () =>
    serializeVocabEntry({
      word: vocabWord.trim(),
      phonetic: vocabPhonetic.trim(),
      partOfSpeech: "",
      meanings: vocabMeaning.trim() ? [vocabMeaning.trim()] : [],
      example: vocabSentence.trim(),
      exampleTranslation: "",
      roots: vocabRoots.trim(),
      source: { docId: document.id, page: vocabPage > 0 ? vocabPage : null },
    });

  const handleSaveVocab = async () => {
    if (penOnly || vocabSaving) return;
    const word = vocabWord.trim();
    if (!word) return;
    if (word.length > 64) {
      setVocabNotice("单词太长了，最多 64 个字符");
      return;
    }
    setVocabSaving(true);
    setVocabNotice(null);
    try {
      // 单词表独立成课：划词来的生词也统一收进独立课程「单词本」，
      // 不再跟着正在读的资料落到线性代数等学科课程。
      let targetCourseId = document.courseId;
      if (onEnsureVocabCourse) {
        const vocabCourse = await onEnsureVocabCourse();
        if (vocabCourse?.id) targetCourseId = vocabCourse.id;
      }
      const draft = buildVocabDraft();
      await api.createFlashcard({
        courseId: targetCourseId,
        frontMd: draft.frontMd,
        backMd: draft.backMd,
        sourceType: draft.sourceType,
        tags: draft.tags,
      });
      setVocabOpen(false);
      window.getSelection()?.removeAllRanges();
      selectionSnapshotRef.current = null;
      setSelectedText("");
      setSelectionNotice("已加入生词本：到「闪卡」面板切「单词本」就能复习");
      onDataChanged?.();
      onToast?.("success", "已加入生词本（独立课程「单词本」）");
    } catch (err) {
      setVocabNotice(`入库失败：${errorDetail(err)}`);
    } finally {
      setVocabSaving(false);
    }
  };

  const insertClipIntoNote = async (
    fileName: string,
    pageNum: number,
    ocrText?: string | null,
  ) => {
    const baseTitle = activeNoteId
      ? noteTitle
      : noteTitle.trim() || `${document.title.slice(0, 28)} · p.${pageNum} 截图笔记`;
    const markdown = `![${document.title} 第 ${pageNum} 页截图](${clipMarkdownSrc(fileName)})`;
    // Screenshot-only notes carry no text, so full-text search can never find
    // them. When the local OCR pass succeeds we append the recognized words as a
    // searchable (and editable / deletable) quote block under the image.
    const condensed = (ocrText ?? "").split(/\s+/).filter(Boolean).join(" ");
    const ocrBlock = condensed
      ? `> 图内文字（OCR）：${condensed.length > 1200 ? `${condensed.slice(0, 1200)}…` : condensed}`
      : "";
    const baseContent = noteContent.trimEnd();
    const inserted = ocrBlock ? `${markdown}\n\n${ocrBlock}` : markdown;
    const nextContent = baseContent ? `${baseContent}\n\n${inserted}` : inserted;
    setNotePaneOpen(true);
    setNoteTitle(baseTitle);
    setNoteContent(nextContent);
    setNotePreview(true);
    setNoteSaving(true);
    try {
      const status = await persistSideNote(baseTitle, nextContent, activeNoteId, pageNum);
      setNoteStatus(`截图已插入笔记（${status}）`);
    } catch (err) {
      setNoteStatus(`截图已插入草稿，但保存失败：${errorDetail(err)}`);
    } finally {
      setNoteSaving(false);
    }
  };

  /** Composites the PDF bitmap + highlight marks + handwriting ink of a page region into one PNG. */
  const composePagePng = async (
    pageNum: number,
    rect: ClipRect,
  ): Promise<{ dataUrl: string; width: number; height: number }> => {
      const targetEl = pdfDocRef.current
        ? window.document.getElementById(`nf-pdf-page-${pageNum}`)
        : stageRef.current;
      if (!targetEl) throw new Error("找不到可截图的页面");
      const bounds = targetEl.getBoundingClientRect();
      const cssW = rect.w * bounds.width;
      const cssH = rect.h * bounds.height;
      if (cssW < 4 || cssH < 4) throw new Error("框选区域太小，请重新拖拽");
      const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      const out = window.document.createElement("canvas");
      out.width = Math.max(1, Math.round(cssW * scale));
      out.height = Math.max(1, Math.round(cssH * scale));
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("当前环境不支持 Canvas 截图");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, out.width, out.height);

      const cropLeft = bounds.left + rect.x * bounds.width;
      const cropTop = bounds.top + rect.y * bounds.height;
      const cropRight = cropLeft + cssW;
      const cropBottom = cropTop + cssH;

      const drawCroppedSource = (
        source: CanvasImageSource,
        sourceWidth: number,
        sourceHeight: number,
        box: DOMRect,
      ): boolean => {
        if (box.width <= 0 || box.height <= 0 || sourceWidth <= 0 || sourceHeight <= 0) return false;
        const left = Math.max(cropLeft, box.left);
        const top = Math.max(cropTop, box.top);
        const right = Math.min(cropRight, box.right);
        const bottom = Math.min(cropBottom, box.bottom);
        if (right - left <= 0 || bottom - top <= 0) return false;
        const sx = ((left - box.left) / box.width) * sourceWidth;
        const sy = ((top - box.top) / box.height) * sourceHeight;
        const sw = ((right - left) / box.width) * sourceWidth;
        const sh = ((bottom - top) / box.height) * sourceHeight;
        ctx.drawImage(
          source,
          sx,
          sy,
          sw,
          sh,
          (left - cropLeft) * scale,
          (top - cropTop) * scale,
          (right - left) * scale,
          (bottom - top) * scale,
        );
        return true;
      };

      const pageCanvases = Array.from(targetEl.querySelectorAll<HTMLCanvasElement>("canvas"));
      let drew = false;
      if (pageCanvases[0]) {
        drew =
          drawCroppedSource(
            pageCanvases[0],
            pageCanvases[0].width,
            pageCanvases[0].height,
            pageCanvases[0].getBoundingClientRect(),
          ) || drew;
      }
      // Composite saved text highlights between the PDF bitmap and ink layer.
      if (pdfDocRef.current) {
        for (const annotation of annotations) {
          if (annotation.annoType !== "highlight" || annotation.pageNumber !== pageNum) continue;
          let parsed: { rects?: ClipRect[] } = {};
          try {
            parsed = JSON.parse(annotation.geometryJson) as { rects?: ClipRect[] };
          } catch {
            continue;
          }
          ctx.save();
          ctx.globalAlpha = 0.32;
          ctx.fillStyle = annotation.color || "#f59e0b";
          for (const hr of parsed.rects ?? []) {
            const left = Math.max(bounds.left + hr.x * bounds.width, cropLeft);
            const top = Math.max(bounds.top + hr.y * bounds.height, cropTop);
            const right = Math.min(
              bounds.left + (hr.x + hr.w) * bounds.width,
              cropRight,
            );
            const bottom = Math.min(
              bounds.top + (hr.y + hr.h) * bounds.height,
              cropBottom,
            );
            if (right > left && bottom > top) {
              ctx.fillRect(
                (left - cropLeft) * scale,
                (top - cropTop) * scale,
                (right - left) * scale,
                (bottom - top) * scale,
              );
            }
          }
          ctx.restore();
        }
      }
      const imgEl = targetEl.querySelector<HTMLImageElement>("img");
      if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
        drew =
          drawCroppedSource(
            imgEl,
            imgEl.naturalWidth,
            imgEl.naturalHeight,
            imgEl.getBoundingClientRect(),
          ) || drew;
      }
      // Remaining canvases are handwriting/ink overlays drawn above the page.
      for (const canvas of pageCanvases.slice(1)) {
        drew =
          drawCroppedSource(
            canvas,
            canvas.width,
            canvas.height,
            canvas.getBoundingClientRect(),
          ) || drew;
      }
      if (!drew) throw new Error("当前页面暂不支持截图，请打开 PDF、图片或手写本");
    return { dataUrl: out.toDataURL("image/png"), width: out.width, height: out.height };
  };

  const captureClipRegion = async (pageNum: number, rect: ClipRect) => {
    if (clipSaving) return;
    setClipSaving(true);
    setClipMode(false);
    try {
      const shot = await composePagePng(pageNum, rect);
      const saved = await api.saveReaderClip({
        documentId: document.id,
        pageNumber: pageNum,
        pngBase64: shot.dataUrl,
        width: shot.width,
        height: shot.height,
      });
      // Recognize the text inside the clip so the note / excerpt stays findable
      // in 全库检索. Best-effort: any OCR failure must not block the screenshot.
      let ocrText: string | null = null;
      try {
        if (await canOcrLocally()) {
          ocrText = (await api.ocrClipText(saved.imagePath)).trim() || null;
        }
      } catch {
        ocrText = null;
      }
      await insertClipIntoNote(saved.fileName, pageNum, ocrText);
      if (ocrText) {
        try {
          await api.setExcerptText(saved.excerpt.id, ocrText);
        } catch {
          // The excerpt text is a search convenience; the note already has it.
        }
      }
      setSelectionNotice(
        `已截取第 ${pageNum} 页截图，并保存为图片摘录与笔记${ocrText ? "（已识别图内文字，可被检索）" : ""}`,
      );
      onDataChanged?.();
      onToast?.(
        "success",
        ocrText
          ? "已截取截图，保存为图片摘录与笔记（已识别图内文字）"
          : "已截取截图，保存为图片摘录与笔记",
      );
    } catch (err) {
      setError(`截图失败：${errorDetail(err)}`);
    } finally {
      setClipSaving(false);
    }
  };

  /** 截图「收入错题本」：错题笔记（截图 + OCR + 原页锚点）并自动建 1 张关联 FSRS 闪卡。 */
  const captureClipAsMistake = async (pageNum: number, rect: ClipRect) => {
    if (clipSaving) return;
    setClipSaving(true);
    setClipMode(false);
    try {
      const shot = await composePagePng(pageNum, rect);
      const saved = await api.saveReaderClip({
        documentId: document.id,
        pageNumber: pageNum,
        pngBase64: shot.dataUrl,
        width: shot.width,
        height: shot.height,
      });
      let ocrText: string | null = null;
      try {
        if (await canOcrLocally()) {
          ocrText = (await api.ocrClipText(saved.imagePath)).trim() || null;
        }
      } catch {
        ocrText = null;
      }
      const condensed = (ocrText ?? "").split(/\s+/).filter(Boolean).join(" ");
      const imageMd = `![${document.title} 第 ${pageNum} 页错题截图](${clipMarkdownSrc(saved.fileName)})`;
      const ocrBlock = condensed
        ? `> 图内文字（OCR）：${condensed.length > 1200 ? `${condensed.slice(0, 1200)}…` : condensed}`
        : "";
      const stemMd = ocrBlock ? `${imageMd}\n\n${ocrBlock}` : imageMd;
      const reason = normalizeMistakeReason(clipMistakeReason);
      const draft = buildMistakeNoteDraft({
        title: `${document.title.slice(0, 24)} · p.${pageNum} 错题`,
        stemMd,
        docLink: `doc:${document.id}#${pageNum}`,
        reason,
      });
      const note = await api.createNote({
        courseId: document.courseId,
        title: draft.title,
        contentMd: draft.contentMd,
        noteType: draft.noteType,
        tags: draft.tags,
        documentId: document.id,
      });
      await api.createFlashcard({
        courseId: document.courseId,
        noteId: note.id,
        frontMd: stemMd,
        backMd: condensed || "（待补充解析）",
        sourceType: "manual",
        tags: draft.tags,
      });
      if (ocrText) {
        try {
          await api.setExcerptText(saved.excerpt.id, ocrText);
        } catch {
          // The excerpt text is a search convenience; the note already has it.
        }
      }
      const reasonSuffix = reason ? `（错因：${reason}）` : "";
      setSelectionNotice(
        `已收入错题本：第 ${pageNum} 页截图 + 1 张重刷闪卡${reasonSuffix}`,
      );
      onDataChanged?.();
      onToast?.(
        "success",
        `已收入错题本${reasonSuffix}，并生成 1 张重刷闪卡`,
      );
    } catch (err) {
      const message = errorDetail(err);
      setError(`收入错题本失败：${message}`);
      onToast?.("error", `收入错题本失败：${message}`);
    } finally {
      setClipSaving(false);
    }
  };

  /** Queues the current page (full-page composite screenshot + OCR text) for an external MCP harness. */
  const sendPageToHarness = async (pageNum: number) => {
    if (harnessSending) return;
    setHarnessSending(true);
    try {
      const shot = await composePagePng(pageNum, { x: 0, y: 0, w: 1, h: 1 });
      // Harness task captures are NOT excerpts: keep user-saved excerpts clean.
      const saved = await api.saveHarnessCapture({
        documentId: document.id,
        pageNumber: pageNum,
        pngBase64: shot.dataUrl,
        width: shot.width,
        height: shot.height,
      });
      let ocrText = "";
      try {
        if (await canOcrLocally()) {
          ocrText = (await api.ocrClipText(saved.imagePath)).trim();
        }
      } catch {
        ocrText = "";
      }
      await api.createHarnessTask({
        courseId: document.courseId,
        title: `${document.title} · 第 ${pageNum} 页`,
        questionMd: ocrText.slice(0, 4000),
        sourceDocId: document.id,
        sourcePage: pageNum,
        capturePath: saved.imagePath,
        flashcardIds: [],
      });
      setSelectionNotice(readerQueuedNotice(developer, pageNum, "page"));
      onDataChanged?.();
      onHarnessChanged?.();
      onToast?.("success", readerQueuedToast(developer, "page"));
    } catch (err) {
      const message = errorDetail(err);
      setError(`${readerSendFailedPrefix(developer)}：${message}`);
      onToast?.("error", `${readerSendFailedPrefix(developer)}：${message}`);
    } finally {
      setHarnessSending(false);
    }
  };

  /** Clips a dragged region (composite screenshot + OCR text) and queues it for an external MCP harness. */
  const sendClipRegionToHarness = async (pageNum: number, rect: ClipRect) => {
    if (harnessSending) return;
    setHarnessSending(true);
    setClipMode(false);
    try {
      const shot = await composePagePng(pageNum, rect);
      // Harness task captures are NOT excerpts: keep user-saved excerpts clean.
      const saved = await api.saveHarnessCapture({
        documentId: document.id,
        pageNumber: pageNum,
        pngBase64: shot.dataUrl,
        width: shot.width,
        height: shot.height,
      });
      let ocrText = "";
      try {
        if (await canOcrLocally()) {
          ocrText = (await api.ocrClipText(saved.imagePath)).trim();
        }
      } catch {
        ocrText = "";
      }
      await api.createHarnessTask({
        courseId: document.courseId,
        title: `${document.title} · 第 ${pageNum} 页（区域截图）`,
        questionMd: ocrText.slice(0, 4000),
        sourceDocId: document.id,
        sourcePage: pageNum,
        capturePath: saved.imagePath,
        flashcardIds: [],
      });
      setSelectionNotice(readerQueuedNotice(developer, pageNum, "clip"));
      onDataChanged?.();
      onHarnessChanged?.();
      onToast?.("success", readerQueuedToast(developer, "clip"));
    } catch (err) {
      const message = errorDetail(err);
      setError(`${readerSendFailedPrefix(developer)}：${message}`);
      onToast?.("error", `${readerSendFailedPrefix(developer)}：${message}`);
    } finally {
      setHarnessSending(false);
    }
  };

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  useEffect(() => () => clearLongPressTimer(), [clearLongPressTimer]);

  const enterClipMode = useCallback(() => {
    if (clipSaving) return;
    setClipMode(true);
    setSelectedText("");
    selectionSnapshotRef.current = null;
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
  }, [clipSaving]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "s"
      ) {
        if (!canClip) return;
        event.preventDefault();
        if (clipMode) setClipMode(false);
        else enterClipMode();
        return;
      }
      if (event.key !== "Escape") return;
      // 逐层收起当前浮层（不改动 backStack 返回栈）：
      // 截图框选 → 查找/书签 → 划词子面板 → 划词条 → 协同侧栏。
      if (clipMode) {
        event.preventDefault();
        setClipMode(false);
        return;
      }
      if (findOpen || bookmarksOpen) {
        event.preventDefault();
        setFindOpen(false);
        setBookmarksOpen(false);
        setFindFocus(null);
        return;
      }
      if (quickLookupOpen) {
        event.preventDefault();
        setQuickLookupOpen(false);
        setQuickLookupError(null);
        return;
      }
      if (selectionMistakeOpen) {
        event.preventDefault();
        setSelectionMistakeOpen(false);
        return;
      }
      if (vocabOpen) {
        event.preventDefault();
        setVocabOpen(false);
        setVocabNotice(null);
        setVocabDuplicate(false);
        return;
      }
      if (selectedText) {
        event.preventDefault();
        setSelectedText("");
        selectionSnapshotRef.current = null;
        try {
          window.getSelection()?.removeAllRanges();
        } catch {
          // ignore
        }
        return;
      }
      if (notePaneOpen) {
        event.preventDefault();
        setNotePaneOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    canClip,
    clipMode,
    enterClipMode,
    findOpen,
    bookmarksOpen,
    quickLookupOpen,
    selectionMistakeOpen,
    vocabOpen,
    selectedText,
    notePaneOpen,
  ]);

  useEffect(() => {
    setInkEnabled(penOnly ? true : initialTool ? initialTool === "ink" : defaultInkModeForDocument(document));
    if (penOnly) setSelectHintOpen(false);
    setClipMode(false);
    setSelectedText("");
    selectionSnapshotRef.current = null;
  }, [document.id, initialTool, penOnly]);

  const handleReaderPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    // 点击正文空白处优先收起悬浮浮层（查找 / 书签 / 划词子面板），不影响页面滚动与选区。
    if (findOpen || bookmarksOpen) {
      setFindOpen(false);
      setBookmarksOpen(false);
      setFindFocus(null);
    }
    if (quickLookupOpen) {
      setQuickLookupOpen(false);
      setQuickLookupError(null);
    }
    if (selectionMistakeOpen) setSelectionMistakeOpen(false);
    if (vocabOpen) {
      setVocabOpen(false);
      setVocabNotice(null);
      setVocabDuplicate(false);
    }
    // Touch keeps long-press clipping available even when handwriting is the default
    // tool on tablets/phones; mouse / pen only long-press clip in 划词 mode.
    if (!canClip || clipMode || clipSaving || (inkEnabled && event.pointerType !== "touch")) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, input, textarea, select, a, [data-nf-selection-bar]")) return;
    if (event.pointerType === "mouse" && event.button !== 0 && event.button !== 2) return;
    clearLongPressTimer();
    longPressStartRef.current = {
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
    };
    // Android WebView fires native contextmenu / pointercancel around ~500ms on touch;
    // keep touch threshold at 420ms so long-press clip triggers reliably before cancellation.
    const delayMs = event.pointerType === "touch" ? 420 : 600;
    longPressTimerRef.current = window.setTimeout(() => {
      longPressStartRef.current = null;
      longPressTimerRef.current = null;
      enterClipMode();
    }, delayMs);
  };

  const handleReaderPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = longPressStartRef.current;
    if (!start) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) {
      clearLongPressTimer();
    }
  };

  const handleReaderPointerUp = () => {
    clearLongPressTimer();
  };

  const handleReaderContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    // Right-button / touch long-press is one way to enter screenshot mode; suppress the
    // native WebView menu while a clip-capable document is open.
    if (canClip) {
      event.preventDefault();
      if (!clipMode && !clipSaving && window.matchMedia("(pointer: coarse)").matches) {
        clearLongPressTimer();
        enterClipMode();
      }
    }
  };

  const jumpToFindHit = (index: number) => {
    const hit = findResults[index];
    if (!hit) return;
    setFindIndex(index);
    if (pdfDocRef.current && findActiveQuery) {
      findTokenRef.current += 1;
      setFindFocus({
        page: hit.page,
        query: findActiveQuery,
        occurrence: hit.occurrence,
        token: findTokenRef.current,
      });
    } else {
      setFindFocus(null);
    }
    jumpToPage(hit.page);
  };

  const stepFind = (delta: number) => {
    if (findResults.length === 0) return;
    jumpToFindHit((findIndex + delta + findResults.length) % findResults.length);
  };

  const runFind = async () => {
    const query = findQuery.trim();
    if (!query) return;
    // The document (and pdfDocRef) is not ready yet: never report a false "没有找到".
    if (loading) return;
    // NF-062: sanitize both sides (PUA glyphs / mis-mapped punctuation / whitespace).
    const needle = sanitizePdfText(query).toLowerCase();
    // NF-067: a newer search supersedes this scan; stale scans stop touching the UI.
    const runId = findRunRef.current + 1;
    findRunRef.current = runId;
    setFindBusy(true);
    setFindDone(false);
    if (!needle) {
      setFindResults([]);
      setFindActiveQuery("");
      setFindFocus(null);
      setFindDone(true);
      setFindBusy(false);
      setFindProgress(null);
      return;
    }
    const hits: ReaderFindHit[] = [];
    const pushHits = (page: number, text: string) => {
      const lower = text.toLowerCase();
      let from = 0;
      let occurrence = 0;
      while (hits.length < 200) {
        const at = lower.indexOf(needle, from);
        if (at < 0) break;
        const start = Math.max(0, at - 24);
        const end = Math.min(text.length, at + needle.length + 36);
        hits.push({
          page,
          occurrence,
          snippet: `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`,
        });
        occurrence += 1;
        from = at + needle.length;
      }
    };
    try {
      const pdf = pdfDocRef.current;
      if (pdf) {
        const maxPages = Math.min(pdf.numPages, 600);
        // NF-067: reuse cached page text; only missing pages are extracted, in small parallel
        // batches so the first query on a long textbook finishes much sooner than serial scans.
        const cache =
          pdfFindTextRef.current.docId === document.id
            ? pdfFindTextRef.current
            : { docId: document.id, pages: new Map<number, string>() };
        pdfFindTextRef.current = cache;
        setFindProgress({ scanned: 0, total: maxPages });
        const BATCH = 12;
        for (let start = 1; start <= maxPages && hits.length < 200; start += BATCH) {
          const end = Math.min(maxPages, start + BATCH - 1);
          const missing: number[] = [];
          for (let p = start; p <= end; p += 1) {
            if (!cache.pages.has(p)) missing.push(p);
          }
          if (missing.length > 0) {
            const extracted = await Promise.all(
              missing.map(async (p) => {
                const page = await pdf.getPage(p);
                const content = await page.getTextContent();
                const raw = content.items
                  .map((item) => (item as { str?: string }).str ?? "")
                  .join(" ");
                return [p, sanitizePdfText(raw)] as const;
              }),
            );
            if (findRunRef.current !== runId) return;
            for (const [p, text] of extracted) cache.pages.set(p, text);
          }
          for (let p = start; p <= end && hits.length < 200; p += 1) {
            pushHits(p, cache.pages.get(p) ?? "");
          }
          if (findRunRef.current === runId) setFindProgress({ scanned: end, total: maxPages });
        }
      } else {
        textPages.forEach((text, idx) => pushHits(idx + 1, sanitizePdfText(text)));
      }
      if (findRunRef.current !== runId) return;
      setFindResults(hits);
      setFindActiveQuery(query);
      setFindDone(true);
      if (hits.length > 0) {
        setFindIndex(0);
        if (pdf) {
          findTokenRef.current += 1;
          setFindFocus({
            page: hits[0].page,
            query,
            occurrence: hits[0].occurrence,
            token: findTokenRef.current,
          });
        } else {
          setFindFocus(null);
        }
        jumpToPage(hits[0].page);
      } else {
        setFindFocus(null);
      }
    } catch {
      if (findRunRef.current !== runId) return;
      setFindResults([]);
      setFindFocus(null);
      setFindDone(true);
    } finally {
      if (findRunRef.current === runId) {
        setFindBusy(false);
        setFindProgress(null);
      }
    }
  };

  const toggleBookmarkHere = () => {
    setBookmarks((prev) => {
      const exists = prev.some((item) => item.page === pageNumber);
      const next = exists
        ? prev.filter((item) => item.page !== pageNumber)
        : [...prev, { page: pageNumber, createdAt: new Date().toISOString() }].sort((a, b) => a.page - b.page);
      saveBookmarks(document.id, next);
      return next;
    });
  };

  const removeBookmark = (page: number) => {
    setBookmarks((prev) => {
      const next = prev.filter((item) => item.page !== page);
      saveBookmarks(document.id, next);
      return next;
    });
  };

  // 「手写页」索引：汇总带 annotations 或 noteforge_ink 笔画的页码（书签面板内 Tab）。
  const handwritingPages = useMemo(() => {
    const inkPages: number[] = [];
    if (nativeInkByPage) {
      for (const [page, strokes] of nativeInkByPage.entries()) {
        if (strokes.length > 0) inkPages.push(page);
      }
    } else if (!isPdf && scratchNativeInk && scratchNativeInk.length > 0) {
      inkPages.push(pageNumber);
    }
    return collectHandwritingPages(annotations, inkPages, totalPages);
  }, [annotations, nativeInkByPage, isPdf, scratchNativeInk, pageNumber, totalPages]);

  // Android 返回键：阅读器内部浮层（截图框选 / 查找 / 书签 / 侧边笔记）先逐层收起，
  // 全部收完后再由 DocumentPanel 的返回处理器关闭阅读器回到书架。
  useEffect(() => {
    return pushBackHandler(() => {
      if (clipMode) {
        setClipMode(false);
        return true;
      }
      if (findOpen || bookmarksOpen) {
        setFindOpen(false);
        setBookmarksOpen(false);
        setFindFocus(null);
        return true;
      }
      if (quickLookupOpen) {
        setQuickLookupOpen(false);
        setQuickLookupError(null);
        return true;
      }
      if (selectionMistakeOpen) {
        setSelectionMistakeOpen(false);
        return true;
      }
      if (vocabOpen) {
        setVocabOpen(false);
        setVocabNotice(null);
        setVocabDuplicate(false);
        return true;
      }
      if (selectedText) {
        setSelectedText("");
        selectionSnapshotRef.current = null;
        try {
          window.getSelection()?.removeAllRanges();
        } catch {
          // ignore
        }
        return true;
      }
      if (notePaneOpen) {
        setNotePaneOpen(false);
        return true;
      }
      return false;
    });
  }, [
    clipMode,
    findOpen,
    bookmarksOpen,
    quickLookupOpen,
    selectionMistakeOpen,
    vocabOpen,
    notePaneOpen,
    selectedText,
  ]);


  const highlightRects = annotations
    .filter((a) => a.annoType === "highlight")
    .flatMap((a) => {
      try {
        const parsed = JSON.parse(a.geometryJson) as {
          rects?: Array<{ x: number; y: number; w: number; h: number }>;
        };
        return (parsed.rects ?? []).map((r, idx) => ({
          key: `${a.id}-${idx}`,
          ...r,
          color: a.color || "#f59e0b",
        }));
      } catch {
        return [];
      }
    });

  // 非 PDF 页面的高亮也提供角标移除入口：按批注聚合出右上角锚点。
  const highlightRemoveBadges = annotations
    .filter((a) => a.annoType === "highlight")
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
          anchorX: Math.max(...valid.map((r) => r.x + r.w)),
          anchorY: Math.min(...valid.map((r) => r.y)),
        }];
      } catch {
        return [];
      }
    });

  // 稳定传给 PdfPageItem 的 props（React.memo 依赖浅比较）：外部工具对象与两个回调不随每次
  // 父组件重渲染产生新引用；截图目标 / 处理函数通过 ref 读取最新值，回调本身保持恒定。
  const pdfExternalTool = useMemo(
    () => ({ mode: pdfToolMode, color: pdfToolColor, lineWidth: pdfToolWidth }),
    [pdfToolMode, pdfToolColor, pdfToolWidth],
  );
  const handlePdfToggleEraser = useCallback(() => {
    setPdfToolMode((prev) => (prev === "eraser" ? "pen" : "eraser"));
  }, []);
  const pdfClipHandlersRef = useRef({
    clipTarget,
    sendClipRegionToHarness,
    captureClipAsMistake,
    captureClipRegion,
  });
  pdfClipHandlersRef.current = {
    clipTarget,
    sendClipRegionToHarness,
    captureClipAsMistake,
    captureClipRegion,
  };
  const handlePdfClipCaptured = useCallback((page: number, rect: ClipRect) => {
    const handlers = pdfClipHandlersRef.current;
    if (handlers.clipTarget === "harness") {
      void handlers.sendClipRegionToHarness(page, rect);
    } else if (handlers.clipTarget === "mistake") {
      void handlers.captureClipAsMistake(page, rect);
    } else {
      void handlers.captureClipRegion(page, rect);
    }
  }, []);
  // 桌面与平板端固定为左侧悬浮笔栏预留对称边距（96px = 左 48 + 右 48），
  // 使 pdfPageTargetWidth 完全不依赖 inkEnabled / pdfInkRailVisible：
  // 切换「划词 ↔ 手写」时页面宽度 0 变化，0 次 PDF canvas / TextLayer / 手写层重建，真正毫秒级切换。
  // v2.4.x：Android 划词页在左侧显示与原生手写页同款的 48px 笔栏（划词高亮 + 笔 / 荧 / 擦 /
  // 线宽 / 颜色），手机端同样为它预留左右对称边距，避免笔栏盖住 PDF 正文。
  const showAndroidSelectRail =
    androidKotlinChrome && isPdf && !inkEnabled && canReturnToNativeInk;
  // v2.4.x 笔盒：选中收藏笔后同步选中态；Android 划词页再带工具 / 颜色 / 线宽预置回跳原生手写页。
  const handlePenBoxPick = (pen: PenBoxPen) => {
    setPdfToolMode(pen.tool);
    setPdfToolColor(pen.color);
    setPdfToolWidth(pen.width);
    setPenBoxOpen(false);
    if (showAndroidSelectRail) {
      returnToNativeInk({ tool: pen.tool, color: pen.color, width: pen.width });
    }
  };
  const pdfPageTargetWidth = useMemo(
    () =>
      Math.max(
        260,
        containerWidth -
          (embedded ? 28 : isPhoneLayout && !showAndroidSelectRail ? 32 : 96),
      ),
    [containerWidth, embedded, isPhoneLayout, showAndroidSelectRail],
  );
  // 当前阅读页的 ref：传给 PdfPageItem 只用于渲染队列优先级与延迟回收判定；
  // 引用恒定，翻页时不会让 180+ 个 memo 页面全部重渲染（布尔窗口状态才参与 props 比较）。
  const pdfActivePageRef = useRef(pageNumber);
  pdfActivePageRef.current = pageNumber;

  return (
    <div
      className={
        embedded
          ? "flex min-h-[560px] max-h-[calc(100dvh-140px)] flex-col overflow-hidden rounded-2xl border border-ink-900/15 bg-paper-100 shadow-card"
          : "fixed inset-0 z-40 flex flex-col bg-paper-100"
      }
    >
      <div
        className={
          androidKotlinChrome
            ? "flex h-12 shrink-0 items-center border-b border-[rgba(20,34,56,0.094)] bg-[#FAF7F0] pl-2 pr-2.5"
            : "flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-ink-900/10 bg-paper-50 px-2.5 py-0.5 sm:px-3"
        }
      >
        <div
          className={
            androidKotlinChrome
              ? "flex min-w-0 flex-1 items-center"
              : "flex min-w-0 flex-1 items-center gap-2"
          }
        >
          <button
            type="button"
            data-testid="reader-back-btn"
            onClick={onClose}
            aria-label="返回书架"
            title="返回书架"
            className={
              androidKotlinChrome
                ? "nf-compact-btn inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg text-[26px] leading-none text-ink-900 active:bg-ink-900/[0.06]"
                : "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-ink-700 transition hover:bg-ink-900/[0.06]"
            }
          >
            {androidKotlinChrome ? (
              <span aria-hidden="true">‹</span>
            ) : (
              <ChevronDownIcon className="h-4 w-4 rotate-90" />
            )}
          </button>
          <h3
            className={
              androidKotlinChrome
                ? "ml-1 mr-2 min-w-14 flex-1 truncate text-[14px] font-bold text-ink-900"
                : "truncate font-display text-sm font-bold text-ink-900"
            }
          >
            {document.title}
          </h3>
        </div>

        <div
          className={
            androidKotlinChrome
              ? "flex min-w-0 items-center gap-0.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              : embedded
                ? "flex min-w-0 flex-wrap items-center justify-end gap-1.5"
                : "flex min-w-0 shrink-0 basis-full flex-wrap items-center gap-1.5 lg:basis-auto"
          }
        >
          {!androidSelectChrome && (
          <div
            className={
              androidKotlinChrome
                ? "inline-flex h-[30px] shrink-0 items-center rounded-lg border border-[rgba(20,34,56,0.10)] bg-white px-0.5 font-mono text-meta text-[#334155]"
                : "inline-flex h-10 items-center gap-0.5 rounded-xl border border-ink-900/15 bg-paper-50 px-1 text-xs"
            }
          >
            <button
              type="button"
              disabled={zoom <= 0.5}
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              className={
                androidKotlinChrome
                  ? "nf-compact-btn inline-flex h-[28px] w-[26px] items-center justify-center text-[14px] font-semibold text-[#334155] disabled:opacity-40"
                  : "nf-compact-btn inline-flex h-9 min-w-[32px] items-center justify-center px-1.5 font-semibold text-ink-700 disabled:opacity-40"
              }
              title="缩小"
            >
              -
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                // Explicit fit-width action is the only place that re-centers horizontally.
                requestAnimationFrame(() => {
                  if (containerRef.current) containerRef.current.scrollLeft = 0;
                });
              }}
              className={
                androidKotlinChrome
                  ? "nf-compact-btn inline-flex h-[28px] min-w-[42px] items-center justify-center px-1 text-meta font-bold text-[#334155]"
                  : "nf-compact-btn inline-flex h-9 items-center justify-center px-1.5 font-mono text-meta text-ink-600"
              }
              title="重置缩放"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              disabled={zoom >= 2.5}
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
              className={
                androidKotlinChrome
                  ? "nf-compact-btn inline-flex h-[28px] w-[26px] items-center justify-center text-[14px] font-semibold text-[#334155] disabled:opacity-40"
                  : "nf-compact-btn inline-flex h-9 min-w-[32px] items-center justify-center px-1.5 font-semibold text-ink-700 disabled:opacity-40"
              }
              title="放大"
            >
              +
            </button>
          </div>
          )}
          <button
            type="button"
            data-testid="reader-find-toggle"
            aria-pressed={findOpen}
            onClick={() => {
              if (findOpen) {
                setFindOpen(false);
                setFindFocus(null);
              } else {
                setFindOpen(true);
              }
              setBookmarksOpen(false);
            }}
            title="在文档里查找文字"
            aria-label="查找"
            className={
              androidKotlinChrome
                ? `nf-compact-btn inline-flex h-[30px] shrink-0 items-center justify-center rounded-lg px-1.5 text-meta font-bold transition ${
                    findOpen ? "text-[#B45309]" : "text-[#334155] active:bg-ink-900/[0.06]"
                  }`
                : `inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-meta font-semibold transition ${
                    findOpen
                      ? "border-amber-500/40 bg-amber-400/25 text-amber-900"
                      : "border-ink-900/15 bg-paper-50 text-ink-700 hover:bg-ink-900/[0.04]"
                  }`
            }
          >
            {!androidKotlinChrome && <SearchIcon className="h-4 w-4" />}
            <span className={androidKotlinChrome ? "" : embedded ? "hidden" : "hidden md:inline"}>查找</span>
          </button>
          {!androidSelectChrome && (
          <button
            type="button"
            data-testid="reader-bookmark-toggle"
            aria-pressed={bookmarksOpen}
            onClick={() => {
              setBookmarksOpen((open) => !open);
              setFindOpen(false);
              setFindFocus(null);
            }}
            title="书签 / 手写页索引"
            aria-label={`书签${bookmarks.length > 0 ? ` ${bookmarks.length}` : ""}`}
            className={
              androidKotlinChrome
                ? `nf-compact-btn inline-flex h-[30px] shrink-0 items-center justify-center rounded-lg px-1.5 text-meta font-bold transition ${
                    bookmarksOpen ? "text-[#B45309]" : "text-[#334155] active:bg-ink-900/[0.06]"
                  }`
                : `inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-meta font-semibold transition ${
                    bookmarksOpen
                      ? "border-amber-500/40 bg-amber-400/25 text-amber-900"
                      : "border-ink-900/15 bg-paper-50 text-ink-700 hover:bg-ink-900/[0.04]"
                  }`
            }
          >
            {!androidKotlinChrome && <LayersIcon className="h-4 w-4" />}
            <span className={androidKotlinChrome ? "" : embedded ? "hidden" : "hidden md:inline"}>
              书签{bookmarks.length > 0 ? ` ${bookmarks.length}` : ""}
            </span>
          </button>
          )}

          {!androidSelectChrome && totalPages > 1 && (
            <div
              className={
                androidKotlinChrome
                  ? "inline-flex h-[30px] shrink-0 items-center rounded-lg border border-[rgba(20,34,56,0.10)] bg-white px-0.5 font-mono text-meta text-[#334155]"
                  : "inline-flex h-10 items-center gap-1 rounded-xl border border-ink-900/15 bg-paper-50 px-2 text-xs"
              }
            >
              <button
                type="button"
                disabled={pageNumber <= 1}
                onClick={() => jumpToPage(pageNumber - 1)}
                className={
                  androidKotlinChrome
                    ? "nf-compact-btn inline-flex h-[28px] w-[26px] items-center justify-center text-[18px] leading-none text-[#334155] disabled:opacity-40"
                    : "nf-compact-btn inline-flex h-9 items-center justify-center px-2 font-semibold text-ink-700 disabled:opacity-40"
                }
                title="上一页 (←)"
                aria-label="上一页"
              >
                {androidKotlinChrome ? (
                  <span aria-hidden="true">‹</span>
                ) : (
                  <>
                    <span className={embedded ? "hidden" : "hidden text-xs lg:inline"}>上一页</span>
                    <ChevronDownIcon className={`h-4 w-4 rotate-90 ${embedded ? "inline" : "lg:hidden"}`} />
                  </>
                )}
              </button>
              <input
                type="number"
                min={1}
                max={totalPages}
                value={pageNumber}
                onChange={(e) => {
                  const val = Number.parseInt(e.target.value, 10);
                  if (Number.isFinite(val)) {
                    jumpToPage(val);
                  }
                }}
                aria-label="跳转页码"
                className={
                  androidKotlinChrome
                    ? "nf-compact-input h-[26px] w-8 rounded-md border-0 bg-transparent px-0 py-0 text-center font-mono text-meta font-bold text-[#334155] focus:bg-paper-100"
                    : "nf-compact-input h-9 w-11 rounded-lg border border-ink-900/10 bg-paper-50 px-1 py-0 text-center font-mono text-meta text-ink-800"
                }
              />
              <span
                className={
                  androidKotlinChrome
                    ? "px-0.5 text-meta font-bold text-[#334155]"
                    : "font-mono text-meta text-ink-400"
                }
              >
                / {totalPages}
              </span>
              <button
                type="button"
                disabled={pageNumber >= totalPages}
                onClick={() => jumpToPage(pageNumber + 1)}
                className={
                  androidKotlinChrome
                    ? "nf-compact-btn inline-flex h-[28px] w-[26px] items-center justify-center text-[18px] leading-none text-[#334155] disabled:opacity-40"
                    : "nf-compact-btn inline-flex h-9 items-center justify-center px-2 font-semibold text-ink-700 disabled:opacity-40"
                }
                title="下一页 (→)"
                aria-label="下一页"
              >
                {androidKotlinChrome ? (
                  <span aria-hidden="true">›</span>
                ) : (
                  <>
                    <span className={embedded ? "hidden" : "hidden text-xs lg:inline"}>下一页</span>
                    <ChevronDownIcon className={`h-4 w-4 -rotate-90 ${embedded ? "inline" : "lg:hidden"}`} />
                  </>
                )}
              </button>
            </div>
          )}

          {!isEpub && !penOnly && (
            androidKotlinChrome && canReturnToNativeInk ? (
              // v2.4.x：APK 划词页顶部与原生 Kotlin 手写页同款——「划词」已在左侧笔栏高亮，
              // 这里只留一个和「框选截图 / 交给 Harness」同样式的紧凑文字按钮「原生手写」回跳手写页。
              <button
                type="button"
                data-testid="reader-native-ink-btn"
                aria-label="原生手写"
                onClick={() => returnToNativeInk()}
                title="回到原生压感手写页继续批注（自动保留当前页码）"
                className="nf-compact-btn inline-flex h-[30px] shrink-0 items-center justify-center rounded-lg px-1.5 text-meta font-bold text-[#334155] transition active:bg-ink-900/[0.06]"
              >
                原生手写
              </button>
            ) : (
            <div
              role="group"
              aria-label="阅读交互模式"
              className={
                androidKotlinChrome
                  ? "inline-flex h-[30px] shrink-0 items-center rounded-lg border border-[rgba(20,34,56,0.10)] bg-white p-0.5 text-meta"
                  : "inline-flex min-h-10 items-center rounded-xl border border-ink-900/15 bg-paper-50 p-0.5 text-xs"
              }
            >
              <button
                type="button"
                aria-pressed={!inkEnabled}
                onClick={() => enterSelectMode()}
                className={
                  androidKotlinChrome
                    ? `nf-compact-btn inline-flex h-[26px] items-center justify-center rounded-md px-2 font-bold transition ${
                        !inkEnabled
                          ? "bg-[rgba(61,93,130,0.10)] text-[#2F4F78] ring-1 ring-[rgba(61,93,130,0.20)]"
                          : "text-[#475569]"
                      }`
                    : `inline-flex h-9 items-center justify-center gap-1 rounded-[10px] px-3 font-semibold transition ${
                        !inkEnabled
                          ? "bg-ocean-500/15 text-ocean-700 shadow-sm"
                          : "text-ink-500 hover:text-ink-800"
                      }`
                }
                title="拖拽选中 PDF 文字，然后高亮或存为摘录"
              >
                划词
              </button>
              <button
                type="button"
                aria-pressed={inkEnabled}
                aria-label={canReturnToNativeInk ? "原生手写" : "手写"}
                onClick={() => (canReturnToNativeInk ? returnToNativeInk() : enterInkMode())}
                className={
                  androidKotlinChrome
                    ? `nf-compact-btn inline-flex h-[26px] items-center justify-center gap-1 rounded-md px-2 font-bold transition ${
                        inkEnabled ? "bg-ink-900 text-white" : "text-[#475569]"
                      }`
                    : `inline-flex h-9 items-center justify-center gap-1 rounded-[10px] px-3 font-semibold transition ${
                        inkEnabled
                          ? "bg-amber-400/25 text-amber-800 shadow-sm"
                          : "text-ink-500 hover:text-ink-800"
                      }`
                }
                title={
                  canReturnToNativeInk
                    ? "回到原生压感手写页继续批注（自动保留当前页码）"
                    : "在页面上用鼠标或触控笔手写批注"
                }
              >
                {!androidKotlinChrome && <PenLineIcon className="h-4 w-4" />}
                {canReturnToNativeInk ? "原生手写" : "手写"}
              </button>
            </div>
            )
          )}

          {isPdf && (
            <button
              type="button"
              data-testid="reader-intensive-page"
              disabled={sendingToReading}
              onClick={() => void handleSendCurrentPageToReading()}
              title="本页精读：提取当前 PDF 页正文并带 原文 P.N 回跳送入英文精读"
              aria-label={sendingToReading ? "提取中…" : "本页精读"}
              className={
                androidKotlinChrome
                  ? "nf-compact-btn inline-flex h-[30px] shrink-0 items-center justify-center gap-1 rounded-lg px-1.5 text-meta font-bold text-[#334155] transition active:bg-ink-900/[0.06] disabled:opacity-50"
                  : `inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-ocean-500/35 bg-ocean-500/10 text-xs font-semibold text-ocean-800 transition hover:bg-ocean-500/20 disabled:opacity-50 ${
                      embedded ? "w-10 px-0" : "w-10 px-0 md:w-auto md:px-2.5"
                    }`
              }
            >
              {!androidKotlinChrome &&
                (sendingToReading ? (
                  <LoaderIcon className="h-4 w-4 animate-spin" />
                ) : (
                  <BookOpenIcon className="h-4 w-4" />
                ))}
              <span className={androidKotlinChrome ? "" : embedded ? "hidden" : "hidden md:inline"}>
                {sendingToReading ? "提取中…" : "本页精读"}
              </span>
            </button>
          )}

          {canClip && (
            <button
              type="button"
              disabled={clipSaving}
              onClick={() => {
                if (clipMode) setClipMode(false);
                else enterClipMode();
              }}
              title={readerClipNoteTitle(developer)}
              aria-label={clipSaving ? "保存截图…" : clipMode ? "退出截图" : "截图记笔记"}
              className={
                androidKotlinChrome
                  ? `nf-compact-btn inline-flex h-[30px] shrink-0 items-center justify-center rounded-lg px-1.5 text-meta font-bold transition disabled:opacity-50 ${
                      clipMode ? "text-[#B45309]" : "text-[#334155] active:bg-ink-900/[0.06]"
                    }`
                  : `inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition disabled:opacity-50 ${
                      embedded ? "w-10 px-0" : "w-10 px-0 md:w-auto md:px-2.5"
                    } ${
                      clipMode
                        ? "border-amber-500/60 bg-amber-400/30 text-amber-900"
                        : "border-ink-900/15 bg-paper-50 text-ink-700 hover:bg-ink-900/[0.04]"
                    }`
              }
            >
              {!androidKotlinChrome &&
                (clipSaving ? (
                  <LoaderIcon className="h-4 w-4 animate-spin" />
                ) : (
                  <CameraIcon className="h-4 w-4" />
                ))}
              <span className={androidKotlinChrome ? "" : embedded ? "hidden" : "hidden md:inline"}>
                {clipSaving
                  ? "保存截图…"
                  : clipMode
                    ? androidKotlinChrome
                      ? "取消框选"
                      : "退出截图"
                    : androidKotlinChrome
                      ? "框选截图"
                      : "截图记笔记"}
              </span>
            </button>
          )}

          <button
            type="button"
            data-testid="reader-send-harness"
            disabled={harnessSending}
            onClick={() => void sendPageToHarness(pageNumber)}
            title={readerSendTitle(developer)}
            aria-label={harnessSending ? "发送中…" : readerSendLabel(developer)}
            className={
              androidKotlinChrome
                ? "nf-compact-btn inline-flex h-[30px] shrink-0 items-center justify-center rounded-lg px-1.5 text-meta font-bold text-[#334155] transition active:bg-ink-900/[0.06] disabled:opacity-50"
                : `inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-emerald-600/30 bg-emerald-500/10 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-500/20 disabled:opacity-50 ${
                    embedded ? "w-10 px-0" : "w-10 px-0 md:w-auto md:px-2.5"
                  }`
            }
          >
            {!androidKotlinChrome &&
              (harnessSending ? (
                <LoaderIcon className="h-4 w-4 animate-spin" />
              ) : (
                <SparkleIcon className="h-4 w-4" />
              ))}
            <span className={androidKotlinChrome ? "" : embedded ? "hidden" : "hidden md:inline"}>
              {harnessSending ? "发送中…" : readerSendLabel(developer)}
            </span>
          </button>

          {!embedded && (
            <button
              type="button"
              data-testid="reader-side-pane-toggle"
              onClick={() => {
                if (notePaneOpen) {
                  setNotePaneOpen(false);
                  return;
                }
                openSidePaneTab(sidePaneTab);
              }}
              className={
                androidKotlinChrome
                  ? `nf-compact-btn inline-flex h-[30px] shrink-0 items-center justify-center gap-1 rounded-lg px-1.5 text-meta font-bold transition ${
                      notePaneOpen ? "text-ink-900" : "text-[#334155] active:bg-ink-900/[0.06]"
                    }`
                  : `inline-flex h-10 w-10 items-center justify-center gap-1.5 rounded-xl border px-0 text-xs font-semibold transition md:w-auto md:px-2.5 ${
                      notePaneOpen
                        ? "border-ink-900 bg-ink-900 text-paper-50"
                        : "border-ink-900/15 bg-paper-50 text-ink-700 hover:bg-ink-900/[0.04]"
                    }`
              }
              title="在右侧打开协同侧栏：笔记 / AI 助教 / 闪卡"
              aria-label={notePaneOpen ? "收起分屏" : "协同分屏"}
              aria-pressed={notePaneOpen}
            >
              {!androidKotlinChrome && <LayersIcon className="h-4 w-4" />}
              <span className={androidKotlinChrome ? "" : "hidden md:inline"}>
                {notePaneOpen ? "收起分屏" : androidKotlinChrome ? "分屏" : "协同分屏"}
              </span>
            </button>
          )}
        </div>
      </div>

      {selectHintOpen && !inkEnabled && !isEpub && (
        <div
          data-testid="reader-select-hint"
          className={
            androidKotlinChrome
              ? "mx-2 mt-2 flex items-center justify-between gap-2 rounded-lg border border-[rgba(20,34,56,0.10)] bg-[#FAF7F0] px-2.5 py-1.5 text-meta text-[#334155]"
              : "mx-2 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ocean-500/30 bg-ocean-500/10 px-3 py-2 text-xs text-ocean-900"
          }
        >
          <span className="min-w-0 flex-1">
            划词模式：长按或拖选页面里的文字，就能「高亮标注」「存为摘录」「加入生词本」「收错题」或「问 AI」；「查找」搜全书关键词，
            {androidKotlinChrome && canReturnToNativeInk ? "「原生手写」切到笔迹批注。" : "「手写」切到笔迹批注。"}
          </span>
          <button
            type="button"
            onClick={() => setSelectHintOpen(false)}
            className={
              androidKotlinChrome
                ? "nf-compact-btn inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[rgba(20,34,56,0.10)] bg-white px-2 text-meta font-bold text-[#334155]"
                : "inline-flex shrink-0 items-center gap-1 rounded-lg border border-ocean-500/30 bg-paper-50/80 px-2 py-1 text-meta font-semibold text-ocean-800 hover:bg-paper-50"
            }
          >
            {!androidKotlinChrome && <XIcon className="h-3.5 w-3.5" />}
            知道了
          </button>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 阅读器功能面板统一改为独立悬浮层：绝对定位盖在阅读区上方，绝不挤压/推下 PDF 页面。 */}
        <div
          data-nf-reader-float="true"
          className={`pointer-events-none absolute left-3 top-2 z-30 flex flex-col items-center gap-2 ${
            notePaneOpen && !embedded ? "right-3 lg:right-[432px] xl:right-[472px]" : "right-3"
          }`}
        >
          <ReaderOverlays {...{ clipMode, clipTarget, setClipTarget, clipMistakeReason, setClipMistakeReason, clipSaving, harnessSending, sendClipRegionToHarness, pageNumber, captureClipAsMistake, captureClipRegion, setClipMode, error, findOpen, bookmarksOpen, runFind, findQuery, setFindQuery, findBusy, loading, findProgress, findResults, findIndex, stepFind, findDone, setFindOpen, setFindFocus, jumpToFindHit, bookmarkTab, setBookmarkTab, bookmarks, handwritingPages, toggleBookmarkHere, setBookmarksOpen, jumpToPage, removeBookmark }} />
        </div>

        {/* v2.3.0 手机版：手写工具栏默认隐藏，仅露一个「笔栏 / 收起笔栏」开关，需要换笔 / 颜色 / 线宽时再展开 */}
        {isPhoneLayout && inkEnabled && (
          <button
            type="button"
            data-testid="reader-ink-rail-toggle"
            aria-pressed={inkRailOpen}
            onClick={() => setInkRailOpen((open) => !open)}
            title="手写工具栏默认收起，点击展开或收起笔 / 荧光笔 / 橡皮 / 颜色 / 线宽"
            className={`absolute bottom-3 left-2 z-40 inline-flex h-10 items-center gap-1 rounded-full border px-3 text-xs font-semibold shadow-lift backdrop-blur transition ${
              inkRailOpen
                ? "border-ink-900/20 bg-ink-900 text-paper-50"
                : "border-ink-900/15 bg-paper-50/95 text-ink-700"
            }`}
          >
            <PenLineIcon className="h-4 w-4" />
            {inkRailOpen ? "收起笔栏" : "笔栏"}
          </button>
        )}


      {loading ? (
        <div className="flex min-h-[360px] items-center justify-center gap-2 text-xs text-ink-400">
          <LoaderIcon className="h-4 w-4 animate-spin" />
          正在解析文档…
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-row overflow-hidden">
          {/* 独立浮层承载划词操作栏与提示，避免增减 DOM 高度导致阅读器滚动区抖动。 */}
          <ReaderSelectionPanels {...{ selectedText, selectionNotice, savingSelection, handleSaveHighlight, handleSaveExcerpt, penOnly, askAiAboutSelection, vocabOpen, openVocabDraft, selectionMistakeSaving, selectionMistakeOpen, setSelectionMistakeOpen, setVocabOpen, closeQuickLookup, quickLookupMode, quickLookupLoading, runQuickLookup, quickLookupOpen, quickLookupResult, quickLookupError, quickTranslation, selectionMistakeReason, setSelectionMistakeReason, pageNumber, handleSaveSelectionMistake, vocabWord, closeVocabDraft, vocabDuplicate, setVocabWord, vocabPhonetic, setVocabPhonetic, vocabMeaning, setVocabMeaning, vocabRoots, setVocabRoots, vocabSentence, setVocabSentence, vocabPage, vocabAiBusy, vocabSaving, runVocabAiComplete, handleSaveVocab, vocabNotice }} />
          <div ref={setInkRailHost} className="contents" />
          {/* v2.4.x：Android 划词页左侧笔栏——与原生 Kotlin 手写页（NativeInkActivity.buildToolRail）
              同一套顺序与视觉：划词（蓝灰胶囊）→ 笔 / 荧 / 擦 → 线宽 → 颜色 → 撤销 / 重做 / 清空。
              点笔 / 荧 / 擦 / 线宽 / 颜色直接经原生桥回跳手写页并带上所选预置（同页精准落页）。 */}
          {pdfDocRef.current && showAndroidSelectRail && (
            <aside
              aria-label="划词工具栏"
              className="absolute bottom-0 left-0 top-0 z-20 flex w-12 flex-col items-center overflow-y-auto border-r border-[rgba(20,34,56,0.094)] bg-[#FAF7F0] py-2.5"
            >
              <button
                type="button"
                title="划词"
                aria-label="划词"
                aria-pressed={true}
                className="nf-compact-btn grid h-9 w-[38px] shrink-0 place-items-center rounded-lg bg-[rgba(61,93,130,0.10)] text-meta font-bold text-[#2F4F78] ring-1 ring-[rgba(61,93,130,0.20)]"
              >
                划词
              </button>
              <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-[rgba(20,34,56,0.094)]" aria-hidden="true" />
              {(
                [
                  { id: "pen", label: "钢笔" },
                  { id: "highlighter", label: "荧光笔" },
                  { id: "eraser", label: "橡皮擦" },
                ] as const
              ).map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  title={tool.label}
                  aria-label={tool.label}
                  aria-pressed={pdfToolMode === tool.id}
                  onClick={() => {
                    setPdfToolMode(tool.id);
                    setPenBoxOpen(false);
                    saveLastPen({ tool: tool.id, color: pdfToolColor, width: pdfToolWidth });
                    returnToNativeInk({ tool: tool.id });
                  }}
                  className={`nf-compact-btn mb-1.5 flex h-11 w-10 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg font-bold transition ${
                    pdfToolMode === tool.id
                      ? "bg-ink-900 text-white shadow-sm"
                      : "text-[#475569] hover:bg-ink-900/[0.06]"
                  }`}
                >
                  <img
                    src={PEN_BOX_TOOL_ICONS[tool.id]}
                    alt=""
                    draggable={false}
                    className={`h-[22px] w-[22px] object-contain ${
                      pdfToolMode === tool.id ? "brightness-0 invert" : ""
                    }`}
                  />
                  <span className="text-[9px] leading-none">{tool.label}</span>
                </button>
              ))}
              <button
                type="button"
                data-testid="pen-box-open"
                title="笔盒：收藏与自定义常用笔"
                aria-label="笔盒"
                aria-expanded={penBoxOpen}
                onClick={() => setPenBoxOpen((open) => !open)}
                className={`nf-compact-btn mb-1.5 flex h-11 w-10 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg font-bold transition ${
                  penBoxOpen
                    ? "bg-ink-900 text-white shadow-sm"
                    : "text-[#475569] hover:bg-ink-900/[0.06]"
                }`}
              >
                <img
                  src={PEN_BOX_ICON}
                  alt=""
                  draggable={false}
                  className={`h-[22px] w-[22px] object-contain ${penBoxOpen ? "brightness-0 invert" : ""}`}
                />
                <span className="text-[9px] leading-none">笔盒</span>
              </button>
              <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-[rgba(20,34,56,0.094)]" aria-hidden="true" />
              {([2, 4, 8] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  title={`线宽 ${w}`}
                  aria-label={`线宽 ${w}`}
                  aria-pressed={pdfToolWidth === w}
                  onClick={() => {
                    setPdfToolWidth(w);
                    saveLastPen({ tool: pdfToolMode, color: pdfToolColor, width: w });
                    returnToNativeInk({ width: w });
                  }}
                  className={`nf-compact-btn mb-1 grid h-[34px] w-[34px] shrink-0 place-items-center rounded-lg transition ${
                    pdfToolWidth === w ? "bg-white shadow-sm ring-1 ring-ink-900/20" : "hover:bg-ink-900/[0.04]"
                  }`}
                >
                  <span
                    className="block rounded-full bg-ink-900"
                    style={{ width: w * 1.8 + 3, height: w * 1.8 + 3 }}
                  />
                </button>
              ))}
              <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-[rgba(20,34,56,0.094)]" aria-hidden="true" />
              {["#142238", "#a8422d", "#3d5d82", "#f59e0b"].map((c) => (
                <button
                  key={c}
                  type="button"
                  title={c}
                  aria-label={c}
                  aria-pressed={pdfToolColor === c}
                  onClick={() => {
                    setPdfToolColor(c);
                    saveLastPen({ tool: pdfToolMode, color: c, width: pdfToolWidth });
                    returnToNativeInk({ color: c });
                  }}
                  className={`nf-compact-btn mb-2.5 h-[26px] w-[26px] shrink-0 rounded-full transition ${
                    pdfToolColor === c ? "border-[3px] border-ink-900" : "border border-black/15 hover:border-ink-900/35"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
              <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-[rgba(20,34,56,0.094)]" aria-hidden="true" />
              <button
                type="button"
                disabled
                title="撤销（回到原生手写后可用）"
                aria-label="撤销"
                className="nf-compact-btn mb-1.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[14px] font-bold text-[#475569] opacity-35"
              >
                ↶
              </button>
              <button
                type="button"
                disabled
                title="重做（回到原生手写后可用）"
                aria-label="重做"
                className="nf-compact-btn mb-1.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[14px] font-bold text-[#475569] opacity-35"
              >
                ↷
              </button>
              <button
                type="button"
                disabled
                title="清空（回到原生手写后可用）"
                aria-label="清空本页"
                className="nf-compact-btn grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[14px] font-bold text-[#475569] opacity-35"
              >
                清
              </button>
            </aside>
          )}
          {pdfDocRef.current && inkEnabled && inkRailVisible && (
            <aside
              aria-label="PDF 手写工具栏"
              className={
                androidKotlinChrome
                  ? "absolute bottom-0 left-0 top-0 z-20 flex w-12 flex-col items-center overflow-y-auto border-r border-[rgba(20,34,56,0.094)] bg-[#FAF7F0] py-2.5"
                  : "absolute bottom-0 left-0 top-0 z-20 flex w-12 flex-col items-center overflow-y-auto border-r border-ink-900/10 bg-paper-50 py-2.5 shadow-sm"
              }
            >
              {/* 与 Android 原生手写页 / 文本阅读器的左侧笔栏同一套顺序与样式：
                  划词（仅非 Android 纯手写环境）→ 笔 / 荧 / 擦 → 线宽 → 颜色。 */}
              {!penOnly && (
                <>
                  <button
                    type="button"
                    title="划词"
                    aria-label="划词"
                    aria-pressed={false}
                    onClick={() => enterSelectMode()}
                    className={
                      androidKotlinChrome
                        ? "nf-compact-btn grid h-9 w-[38px] shrink-0 place-items-center rounded-lg bg-[rgba(61,93,130,0.10)] text-meta font-bold text-[#2F4F78] ring-1 ring-[rgba(61,93,130,0.20)] transition hover:bg-[rgba(61,93,130,0.16)]"
                        : "nf-compact-btn grid h-9 w-[38px] shrink-0 place-items-center rounded-lg bg-ink-500/10 text-[10.5px] font-bold text-ink-600 ring-1 ring-ink-500/20 transition hover:bg-ink-500/15"
                    }
                  >
                    划词
                  </button>
                  <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-ink-900/10" aria-hidden="true" />
                </>
              )}
              {(
                [
                  { id: "pen", label: "钢笔" },
                  { id: "highlighter", label: "荧光笔" },
                  { id: "eraser", label: "橡皮擦" },
                ] as const
              ).map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  title={tool.label}
                  aria-label={tool.label}
                  aria-pressed={pdfToolMode === tool.id}
                  onClick={() => {
                    setPdfToolMode(tool.id);
                    setPenBoxOpen(false);
                    saveLastPen({ tool: tool.id, color: pdfToolColor, width: pdfToolWidth });
                  }}
                  className={`nf-compact-btn mb-1.5 flex h-11 w-10 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg font-bold transition ${
                    pdfToolMode === tool.id
                      ? "bg-ink-900 text-paper-50 shadow-sm"
                      : "text-ink-500 hover:bg-ink-900/[0.06]"
                  }`}
                >
                  <img
                    src={PEN_BOX_TOOL_ICONS[tool.id]}
                    alt=""
                    draggable={false}
                    className={`h-[22px] w-[22px] object-contain ${
                      pdfToolMode === tool.id ? "brightness-0 invert" : ""
                    }`}
                  />
                  <span className="text-[9px] leading-none">{tool.label}</span>
                </button>
              ))}
              <button
                type="button"
                data-testid="pen-box-open"
                title="笔盒：收藏与自定义常用笔"
                aria-label="笔盒"
                aria-expanded={penBoxOpen}
                onClick={() => setPenBoxOpen((open) => !open)}
                className={`nf-compact-btn mb-1.5 flex h-11 w-10 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg font-bold transition ${
                  penBoxOpen
                    ? "bg-ink-900 text-paper-50 shadow-sm"
                    : "text-ink-500 hover:bg-ink-900/[0.06]"
                }`}
              >
                <img
                  src={PEN_BOX_ICON}
                  alt=""
                  draggable={false}
                  className={`h-[22px] w-[22px] object-contain ${penBoxOpen ? "brightness-0 invert" : ""}`}
                />
                <span className="text-[9px] leading-none">笔盒</span>
              </button>
              <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-ink-900/10" aria-hidden="true" />
              {([2, 4, 8] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  title={`线宽 ${w}`}
                  aria-label={`线宽 ${w}`}
                  aria-pressed={pdfToolWidth === w}
                  onClick={() => {
                    setPdfToolWidth(w);
                    saveLastPen({ tool: pdfToolMode, color: pdfToolColor, width: w });
                  }}
                  className={`nf-compact-btn mb-1 grid h-[34px] w-[34px] shrink-0 place-items-center rounded-lg transition ${
                    pdfToolWidth === w ? "bg-paper-50 shadow-sm ring-1 ring-ink-900/20" : "hover:bg-ink-900/[0.04]"
                  }`}
                >
                  <span
                    className="block rounded-full bg-ink-900"
                    style={{ width: w * 1.8 + 3, height: w * 1.8 + 3 }}
                  />
                </button>
              ))}
              <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-ink-900/10" aria-hidden="true" />
              {["#142238", "#a8422d", "#3d5d82", "#f59e0b"].map((c) => (
                <button
                  key={c}
                  type="button"
                  title={c}
                  aria-label={c}
                  aria-pressed={pdfToolColor === c}
                  onClick={() => {
                    setPdfToolColor(c);
                    saveLastPen({ tool: pdfToolMode, color: c, width: pdfToolWidth });
                  }}
                  className={`nf-compact-btn mb-2.5 h-[26px] w-[26px] shrink-0 rounded-full transition ${
                    pdfToolColor === c ? "border-[3px] border-ink-900" : "border border-black/15 hover:border-ink-900/35"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </aside>
          )}

          {/* v2.4.x 笔盒面板：划词页 / 手写工具栏共用的收藏笔浮层（与原生 Kotlin 手写页共用同一份数据）。 */}
          <PenBoxPanel
            open={penBoxOpen}
            current={{ tool: pdfToolMode, color: pdfToolColor, width: pdfToolWidth }}
            onPick={handlePenBoxPick}
            onClose={() => setPenBoxOpen(false)}
          />

          {/* v2.4.x：APK 划词模式左下角「页码 · 书签」折叠按钮——平时折叠不占顶栏，
              点开后在按钮上方展开页码跳转与书签入口（书签仍打开原有书签 / 手写页索引面板）。 */}
          {androidSelectChrome && (
            <div
              className={`absolute bottom-3 z-30 ${
                showAndroidSelectRail ? "left-14" : "left-2"
              }`}
            >
              {pageBookmarkOpen && (
                <div className="mb-2 flex w-max flex-col gap-1.5 rounded-xl border border-[rgba(20,34,56,0.10)] bg-[#FAF7F0] p-2 shadow-lift">
                  {totalPages > 1 && (
                    <div className="inline-flex h-[32px] items-center rounded-lg border border-[rgba(20,34,56,0.10)] bg-white px-0.5 font-mono text-meta text-[#334155]">
                      <button
                        type="button"
                        disabled={pageNumber <= 1}
                        onClick={() => jumpToPage(pageNumber - 1)}
                        className="nf-compact-btn inline-flex h-[28px] w-[28px] items-center justify-center text-[18px] leading-none text-[#334155] disabled:opacity-40"
                        title="上一页 (←)"
                        aria-label="上一页"
                      >
                        <span aria-hidden="true">‹</span>
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={totalPages}
                        value={pageNumber}
                        onChange={(e) => {
                          const val = Number.parseInt(e.target.value, 10);
                          if (Number.isFinite(val)) {
                            jumpToPage(val);
                          }
                        }}
                        aria-label="跳转页码"
                        className="nf-compact-input h-[26px] w-9 rounded-md border-0 bg-transparent px-0 py-0 text-center font-mono text-meta font-bold text-[#334155] focus:bg-paper-100"
                      />
                      <span className="px-0.5 text-meta font-bold text-[#334155]">/ {totalPages}</span>
                      <button
                        type="button"
                        disabled={pageNumber >= totalPages}
                        onClick={() => jumpToPage(pageNumber + 1)}
                        className="nf-compact-btn inline-flex h-[28px] w-[28px] items-center justify-center text-[18px] leading-none text-[#334155] disabled:opacity-40"
                        title="下一页 (→)"
                        aria-label="下一页"
                      >
                        <span aria-hidden="true">›</span>
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    data-testid="reader-bookmark-toggle"
                    aria-pressed={bookmarksOpen}
                    onClick={() => {
                      setBookmarksOpen((open) => !open);
                      setFindOpen(false);
                      setFindFocus(null);
                      setPageBookmarkOpen(false);
                    }}
                    title="书签 / 手写页索引"
                    aria-label={`书签${bookmarks.length > 0 ? ` ${bookmarks.length}` : ""}`}
                    className={`nf-compact-btn inline-flex h-[32px] items-center justify-center gap-1 rounded-lg border border-[rgba(20,34,56,0.10)] bg-white px-2 text-meta font-bold transition ${
                      bookmarksOpen ? "text-[#B45309]" : "text-[#334155] active:bg-ink-900/[0.06]"
                    }`}
                  >
                    <LayersIcon className="h-3.5 w-3.5" />
                    书签{bookmarks.length > 0 ? ` ${bookmarks.length}` : ""}
                  </button>
                </div>
              )}
              <button
                type="button"
                data-testid="reader-page-bookmark-toggle"
                aria-expanded={pageBookmarkOpen}
                aria-label="页码与书签"
                onClick={() => setPageBookmarkOpen((open) => !open)}
                className={`inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-meta font-bold shadow-lift backdrop-blur transition ${
                  pageBookmarkOpen
                    ? "border-ink-900 bg-ink-900 text-white"
                    : "border-[rgba(20,34,56,0.12)] bg-white/95 text-[#334155]"
                }`}
              >
                <span>页码 · 书签</span>
                <span
                  aria-hidden="true"
                  className={`text-[12px] leading-none transition-transform ${pageBookmarkOpen ? "rotate-180" : ""}`}
                >
                  ▴
                </span>
              </button>
            </div>
          )}

          {/* 独立悬浮底栏展示 OCR 进度/重试提示，避免改变滚动区高度引发页面闪烁。 */}
          {isPdf &&
            !loading &&
            !inkEnabled &&
            textlessPages[pageNumber] &&
            (!ocrPages[pageNumber] || ocrError) && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center px-3">
                <div className="pointer-events-auto flex max-w-xl flex-wrap items-center justify-between gap-2 rounded-xl border border-ocean-500/35 bg-paper-50/95 px-3 py-2 text-xs text-ocean-900 shadow-lift backdrop-blur-md">
                  <p className="min-w-0 flex-1">
                    {ocrLoadingPage === pageNumber
                      ? `扫描版 PDF：正在 OCR 识别第 ${pageNumber} 页文字（识别后自动保存，请稍候）…`
                      : ocrError
                        ? ocrError
                        : `扫描版 PDF：第 ${pageNumber} 页没有内嵌文字层，准备 OCR 识别…`}
                  </p>
                  {ocrError && ocrLoadingPage !== pageNumber && (
                    <button
                      type="button"
                      onClick={() => {
                        setOcrError(null);
                        void runOcrForPage(pageNumber, true);
                      }}
                      className="shrink-0 rounded-lg border border-ocean-500/40 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ocean-800 hover:bg-ocean-500/10"
                    >
                      重试 OCR
                    </button>
                  )}
                </div>
              </div>
            )}

          <div
            ref={containerRef}
            data-testid="reader-scroll"
            onScroll={scheduleCapturePdfAnchor}
            onPointerDown={handleReaderPointerDown}
            onPointerMove={handleReaderPointerMove}
            onPointerUp={handleReaderPointerUp}
            onPointerCancel={handleReaderPointerUp}
            onContextMenu={handleReaderContextMenu}
            onMouseUp={handleMouseUpSelection}
            onTouchEnd={handleMouseUpSelection}
            onDoubleClick={handleDoubleClickWord}
            onWheel={handleWheelPaging}
            className={`relative min-h-0 min-w-0 flex-1 bg-paper-50 ${
              pdfDocRef.current && zoom <= 1.01
                ? "overflow-y-auto overflow-x-hidden overscroll-x-none touch-pan-y"
                : "overflow-auto overscroll-x-contain"
            } ${embedded || isEpub || pdfDocRef.current ? "" : "pl-12"}`}
          >
            <div
              ref={stageRef}
              className={`relative ${pdfDocRef.current && zoom <= 1.01 ? "w-full max-w-full overflow-x-hidden" : ""}`}
              style={{
                width: pdfDocRef.current ? undefined : `${canvasSize.width}px`,
                height: isScratch ? `${canvasSize.height}px` : undefined,
                minHeight: isScratch ? `${canvasSize.height}px` : "100%",
                ...(isScratch
                  ? {
                      backgroundImage:
                        "linear-gradient(to right, var(--canvas-dot) 1px, transparent 1px), linear-gradient(to bottom, var(--canvas-dot) 1px, transparent 1px)",
                      backgroundSize: `${Math.round(24 * zoom)}px ${Math.round(24 * zoom)}px`,
                    }
                  : {}),
              }}
            >
            {pdfDocRef.current ? (
              <PdfInkModeContext.Provider value={inkEnabled}>
              <div
                data-pdf-ink-mode={inkEnabled ? "true" : "false"}
                className="flex flex-col items-center gap-4 px-2 py-4"
              >
                {containerWidth > 0 &&
                  Array.from({ length: totalPages }, (_, i) => i + 1).map((pNum) => (
                    <PdfPageItem
                      key={`${document.id}-${pNum}`}
                      documentId={document.id}
                      pdf={pdfDocRef.current!}
                      pageNumber={pNum}
                      nearActive={Math.abs(pNum - pageNumber) <= 2}
                      inRenderWindow={isPageInRenderWindow(
                        pNum,
                        pageNumber,
                        totalPages,
                        RENDER_WINDOW_RADIUS,
                      )}
                      activePageRef={pdfActivePageRef}
                      targetWidth={pdfPageTargetWidth}
                      zoom={zoom}
                      clipMode={clipMode}
                      clipHint={
                        clipTarget === "harness"
                          ? readerDragHarnessPrompt(developer, "page")
                          : clipTarget === "mistake"
                            ? "拖拽框选要收入错题本的区域"
                            : "拖拽框选要记入笔记的区域"
                      }
                      estimatedHeight={Math.round(
                        pdfPageTargetWidth * (pageAspects[pNum] ?? pdfAspect),
                      )}
                      annotations={annotations}
                      readonlyStrokes={nativeInkByPage?.get(pNum)}
                      onEraseNativeStroke={handleEraseNativeStroke}
                      externalTool={pdfExternalTool}
                      onStrokeSaved={onPdfStrokeSaved}
                      onPageAnnotationsCleared={onPdfPageAnnotationsCleared}
                      onUndoLast={handleUndoLast}
                      onRemoveHighlight={handleRemoveHighlight}
                      onBecameVisible={handlePageBecameVisible}
                      onClipCaptured={handlePdfClipCaptured}
                      onToggleEraser={handlePdfToggleEraser}
                      ocrPage={ocrPages[pNum] ?? null}
                      onPageTextless={handlePageTextless}
                      onPageAspectMeasured={handlePageAspectMeasured}
                      findFocus={findOpen ? findFocus : null}
                    />
                  ))}
              </div>
              </PdfInkModeContext.Provider>
            ) : imageUrl ? (
              <img
                src={imageUrl}
                alt={document.title}
                className="mx-auto block w-full select-none object-contain p-2"
              />
            ) : epubChapters.length > 0 ? (
              <iframe
                title={`EPUB 第 ${pageNumber} 章`}
                srcDoc={epubHtml || "<p style='padding:24px;color:#64748b'>正在排版章节…</p>"}
                sandbox=""
                className="block w-full border-0 bg-paper-50"
                style={{ minHeight: embedded ? "500px" : "calc(100dvh - 56px)" }}
              />
            ) : textPages.length > 0 && isMarkdown ? (
              <div className="p-5 text-ink-800">
                <MarkdownBody markdown={textPages[pageNumber - 1] ?? ""} expanded={true} />
              </div>
            ) : textPages.length > 0 ? (
              <div
                className="p-5 font-mono leading-6 text-ink-800 whitespace-pre-wrap"
                style={{ fontSize: `${Math.round(12 * zoom)}px` }}
              >
                {textPages[pageNumber - 1] ?? ""}
              </div>
            ) : (
              <div className="p-4 text-meta text-ink-300 select-none">
                第 {pageNumber} 页 · 自由手写与公式推导区（缩放 {Math.round(zoom * 100)}%）
              </div>
            )}

            {!isEpub && !pdfDocRef.current && (
            <div className="pointer-events-none absolute inset-0">
              {highlightRects.map((h) => (
                <div
                  key={h.key}
                  style={{
                    left: `${h.x * 100}%`,
                    top: `${h.y * 100}%`,
                    width: `${h.w * 100}%`,
                    height: `${h.h * 100}%`,
                    backgroundColor: h.color,
                    opacity: 0.28,
                  }}
                  className="pointer-events-none absolute rounded-sm mix-blend-multiply"
                />
              ))}
              {!inkEnabled && !clipMode && highlightRemoveBadges.map((b) => (
                <button
                  key={`${b.id}-remove`}
                  type="button"
                  data-testid={`reader-highlight-remove-${b.id}`}
                  title="移除这条高亮批注"
                  aria-label="移除高亮批注"
                  onClick={(event) => {
                    event.stopPropagation();
                    void handleRemoveHighlight(b.id);
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  style={{
                    left: `${Math.min(0.985, Math.max(0.015, b.anchorX)) * 100}%`,
                    top: `${Math.min(0.985, Math.max(0.015, b.anchorY)) * 100}%`,
                  }}
                  className="pointer-events-auto absolute z-[6] inline-flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-amber-500/60 bg-paper-50 text-ink-500 shadow-sm transition hover:bg-amber-100 hover:text-amber-900"
                >
                  <XIcon className="h-3 w-3" />
                </button>
              ))}
              <div className={inkEnabled ? "pointer-events-auto h-full w-full" : "pointer-events-none h-full w-full"}>
                <HandwritingCanvas
                  documentId={document.id}
                  pageNumber={pageNumber}
                  width={canvasSize.width}
                  height={canvasSize.height}
                  enabled={inkEnabled}
                  annotations={annotations}
                  onStrokeSaved={(item) => setAnnotations((prev) => [...prev, item])}
                  onAnnotationsCleared={() => setAnnotations([])}
                  onUndoLast={handleUndoLast}
                  railMode={!embedded}
                  railContainer={inkRailHost}
                  railHidden={!inkRailVisible}
                  selectMode={
                    !penOnly && !isScratch
                      ? {
                          active: !inkEnabled,
                          onSelect: enterSelectMode,
                          onEnterInk: enterInkMode,
                        }
                      : undefined
                  }
                  readonlyStrokes={scratchNativeInk}
                  onEraseNativeStroke={handleEraseNativeStroke}
                />
              </div>
            </div>
            )}
            {clipMode && !pdfDocRef.current && canClip && (
              <ClipOverlay
                hint={
                  clipTarget === "harness"
                    ? isScratch
                      ? readerDragHarnessPrompt(developer, "ink")
                      : readerDragHarnessPrompt(developer, "image")
                    : clipTarget === "mistake"
                      ? isScratch
                        ? "拖拽框选要收入错题本的手写区域"
                        : "拖拽框选要收入错题本的图片区域"
                      : isScratch
                        ? "拖拽框选要记入笔记的手写区域"
                        : "拖拽框选要记入笔记的图片区域"
                }
                onCaptured={(rect) => {
                  if (clipTarget === "harness") {
                    void sendClipRegionToHarness(pageNumber, rect);
                  } else if (clipTarget === "mistake") {
                    void captureClipAsMistake(pageNumber, rect);
                  } else {
                    void captureClipRegion(pageNumber, rect);
                  }
                }}
              />
            )}
            </div>
          </div>
          </div>

          {/* @extract:sidepane:start */}
          <ReaderSidePane {...{ document, notePaneOpen, embedded, sidePaneTab, setSidePaneTab, setNotePaneOpen, notePreview, setNotePreview, handleNewSideNote, handleSaveSideNote, noteSaving, courseNotes, activeNoteId, handleSelectSideNote, noteTitle, setNoteTitle, noteContent, pageNumber, setNoteContent, noteStatus, setNoteStatus, courses, platform, aiRefreshKey, aiPromptSeed, courseFlashcards, handleSideAiSaveNote, onSaveAsFlashcard, onCreateFlashcard, handleSideAiSaveFlashcard, onSendToHarness, fcReviewOpen, fcReviewIndex, fcReviewQueue, setFcReviewOpen, setFcReviewQueue, setFcReviewIndex, setFcReviewFlipped, fcReviewCard, fcReviewFlipped, fcReviewBusy, onReviewFlashcard, rateSideFlashcard, startSideFlashcardReview, onOpenHarness, setFcFormOpen, setFcNotice, fcFormOpen, fcFront, setFcFront, fcNotice, fcBack, setFcBack, docSourceLink, fcSaving, handleSaveQuickFlashcard }} />
          {/* @extract:sidepane:end */}
        </div>
      )}
      </div>
    </div>
  );
}

