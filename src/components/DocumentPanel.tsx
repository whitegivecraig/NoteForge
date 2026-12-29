import { lazy, Suspense, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { api } from "../lib/api";
import type {
  Course,
  CreateDocumentInput,
  CreateExcerptInput,
  CreateFlashcardInput,
  DocumentItem,
  ExcerptItem,
  Flashcard,
  Note,
  ReviewFlashcardInput,
} from "../lib/api";
import { errorMessage, formatRelativeTime } from "../lib/format";
import {
  collectCachedDocThumbnails,
  getCachedDocThumbnail,
  isPdfDocument,
  requestDocCovers,
  subscribeDocCovers,
} from "../lib/pdfThumb";
import { ClipImage, clipFileNameFromPath, clipMarkdownSrc } from "./ClipImage";
import { FlashcardDraftModal } from "./FlashcardDraftModal";
import { draftFlashcardFromExcerpt } from "../lib/flashcardDrafts";
import { useDoubleConfirmDelete } from "../lib/useDoubleConfirmDelete";
import { pushBackHandler } from "../lib/backStack";
import {
  collectHandwritingPages,
  type HandwritingPageEntry,
} from "../lib/handwritingIndex";
import {
  NATIVE_INK_DEFAULT_ASPECT,
  mapContinuousNativeInkToPages,
  parseNativeInkPayload,
} from "../lib/nativeInk";
import { isLegacyHarnessCaptureText } from "../lib/excerptOrigin";
// The reader (pdf.js ≈ 500 kB) is only needed once a document is opened.
const DocumentReader = lazy(() =>
  import("./DocumentReader").then((module) => ({ default: module.DocumentReader })),
);
import {
  BookOpenIcon,
  ChevronDownIcon,
  LayersIcon,
  LoaderIcon,
  PlusIcon,
  TrashIcon,
} from "./Icons";

interface NativeInkBridge {
  isAvailable?: () => boolean;
  openInk?: (docId: string, title: string, pageNumber: number) => void;
  openInkWithPdf?: (docId: string, title: string, pageNumber: number, pdfPath: string) => void;
  pickAndImportFile?: (courseId: string) => void;
  getPdfThumbnail?: (filePath: string) => string;
}

function getNativeBridge(): NativeInkBridge | undefined {
  return (window as unknown as { NoteForgeNative?: NativeInkBridge }).NoteForgeNative;
}

function openNativeInkIfAvailable(doc: DocumentItem, pageNumber = 1): boolean {
  const bridge = getNativeBridge();
  const isPdf = doc.fileType === "pdf" || /\.pdf$/i.test(doc.filePath);
  if (isPdf && bridge?.openInkWithPdf) {
    bridge.openInkWithPdf(doc.id, doc.title, pageNumber, doc.filePath);
    return true;
  }
  if (!isPdf && bridge?.openInk) {
    bridge.openInk(doc.id, doc.title, pageNumber);
    return true;
  }
  return false;
}

/** Page numbers that carry Android native ink (`noteforge_ink/*.json`). */
async function collectNativeInkPageNumbers(doc: DocumentItem): Promise<number[]> {
  const isPdf = doc.fileType === "pdf" || /\.pdf$/i.test(doc.filePath);
  if (isPdf) {
    try {
      const raw = await api.readNativeInkStrokes(doc.id, null);
      const strokes = raw ? parseNativeInkPayload(raw) : [];
      if (strokes.length === 0) return [];
      const total = Math.max(1, doc.pageCount || 1);
      const mapped = mapContinuousNativeInkToPages(strokes, total, {}, NATIVE_INK_DEFAULT_ASPECT);
      return Array.from(mapped.entries())
        .filter(([, list]) => list.length > 0)
        .map(([page]) => page);
    } catch {
      return [];
    }
  }
  if (doc.filePath.startsWith("scratch://")) {
    const total = Math.max(1, Math.min(doc.pageCount || 20, 50));
    const pages = await Promise.all(
      Array.from({ length: total }, async (_, index) => {
        try {
          const raw = await api.readNativeInkStrokes(doc.id, index + 1);
          return raw && parseNativeInkPayload(raw).length > 0 ? index + 1 : null;
        } catch {
          return null;
        }
      }),
    );
    return pages.filter((page): page is number => page !== null);
  }
  return [];
}

export interface ReaderRequest {
  docId: string;
  page?: number | null;
  /** "select"：绕过原生手写，直接以划词模式打开 WebView 阅读器（APK 左侧笔列表「划词」）。 */
  tool?: "select" | "ink";
  nonce: number;
}

interface DocumentPanelProps {
  courses: Course[];
  selectedCourseId: string | null;
  documents: DocumentItem[];
  loading: boolean;
  platform?: string;
  splitMode?: boolean;
  onOpenCourses?: () => void;
  onCreateDocument: (input: CreateDocumentInput) => Promise<boolean>;
  onImportFile?: (courseId: string, file: File) => Promise<boolean>;
  onCreateScratchpad?: (courseId: string, title: string) => Promise<boolean>;
  onDeleteDocument: (doc: DocumentItem) => Promise<boolean>;
  onCreateExcerpt: (input: CreateExcerptInput) => Promise<boolean>;
  onOcrImage: (imagePath: string) => Promise<string | null>;
  onExcerptToNote: (
    courseId: string,
    title: string,
    contentMd: string,
    documentId: string,
  ) => Promise<boolean>;
  onLoadExcerpts: (documentId: string) => Promise<ExcerptItem[]>;
  onDeleteExcerpt: (id: string) => Promise<boolean>;
  /** SG-07: excerpt → flashcard (source_type = excerpt, linked via excerpt_id). */
  onCreateFlashcard?: (input: CreateFlashcardInput) => Promise<boolean>;
  /** 仅云端模式：文档元数据已同步但本机还没有 PDF，点击后从云端按需下载。 */
  onDownloadDocument?: (doc: DocumentItem) => Promise<boolean>;
  /** Workspace search hit inside a document: open the reader at the requested page. */
  readerRequest?: ReaderRequest | null;
  /** Fullscreen reader opened/closed — lets App restore the course sidebar to its prior state. */
  onReaderOpenChange?: (open: boolean) => void;
  /** Reader persisted notes / excerpts — lets App refresh note counts and lists. */
  onDataChanged?: () => void;
  /** Toast bridge so reader-side saves give the same feedback as panel-side ones. */
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
  /** Fired after the reader queues a page for an external MCP harness. */
  onHarnessChanged?: () => void;
  /** 生词本独立成课：确保「单词本」课程存在，划词入库统一收在这里。 */
  onEnsureVocabCourse?: () => Promise<{ id: string } | null>;
  /** 书内「协同侧栏」：AI 助教 / 闪卡所需的数据与回调，由 App 透传。 */
  notes?: Note[];
  flashcards?: Flashcard[];
  aiRefreshKey?: number;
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
}

export function DocumentPanel({
  courses,
  selectedCourseId,
  documents,
  loading,
  platform,
  splitMode = false,
  onOpenCourses,
  onCreateDocument,
  onImportFile,
  onCreateScratchpad,
  onDeleteDocument,
  onCreateExcerpt: _onCreateExcerpt,
  onOcrImage: _onOcrImage,
  onExcerptToNote,
  onLoadExcerpts,
  onDeleteExcerpt,
  onCreateFlashcard,
  onDownloadDocument,
  readerRequest = null,
  onReaderOpenChange,
  onDataChanged,
  onToast,
  onHarnessChanged,
  onEnsureVocabCourse,
  notes,
  flashcards,
  aiRefreshKey,
  onSaveAsNote,
  onSaveAsFlashcard,
  onSendToHarness,
  onReviewFlashcard,
  onOpenHarness,
}: DocumentPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingOpenScratchRef = useRef(false);
  const [fabOpen, setFabOpen] = useState(false);
  const [importingFile, setImportingFile] = useState(false);
  const [activeReaderDoc, setActiveReaderDoc] = useState<DocumentItem | null>(null);
  const activeReaderDocRef = useRef<DocumentItem | null>(null);
  activeReaderDocRef.current = activeReaderDoc;
  const [readerInitialPage, setReaderInitialPage] = useState<number | undefined>(undefined);
  const [readerInitialTool, setReaderInitialTool] = useState<"select" | "ink" | undefined>(undefined);
  const [readerInstanceKey, setReaderInstanceKey] = useState(0);
  const handledReaderNonceRef = useRef(0);
  const readerWasOpenRef = useRef(false);

  // Split mode keeps the reader inline so the sidebar stays visible; only a
  // fullscreen reader hides the shelf and needs the sidebar state restored.
  useEffect(() => {
    const open = Boolean(activeReaderDoc) && !splitMode;
    if (open === readerWasOpenRef.current) return;
    readerWasOpenRef.current = open;
    onReaderOpenChange?.(open);
  }, [activeReaderDoc, splitMode, onReaderOpenChange]);

  const openReader = (doc: DocumentItem, initialPage?: number, initialTool?: "select" | "ink") => {
    setReaderInitialPage(initialPage);
    setReaderInitialTool(initialTool);
    setReaderInstanceKey((key) => key + 1);
    setActiveReaderDoc(doc);
  };

  // 仅云端模式（文字同步）下，同步来的文档只有元数据；本机磁盘上还没有 PDF 时，
  // 点击卡片先按需下载，成功后再打开。
  const isCloudOnlyDoc = (doc: DocumentItem) =>
    doc.localAvailable === false && !doc.filePath.startsWith("scratch://");

  const openDoc = (doc: DocumentItem, initialPage?: number) => {
    const isPdf = doc.fileType === "pdf" || /\.pdf$/i.test(doc.filePath);
    const isScratch = doc.filePath.startsWith("scratch://");
    if ((isScratch || isPdf) && openNativeInkIfAvailable(doc, initialPage ?? 1)) return;
    openReader(doc, initialPage);
  };

  const handleOpenDoc = async (doc: DocumentItem, initialPage?: number) => {
    if (!isCloudOnlyDoc(doc)) {
      openDoc(doc, initialPage);
      return;
    }
    if (!onDownloadDocument || downloadingId) return;
    setDownloadingId(doc.id);
    try {
      const ok = await onDownloadDocument(doc);
      if (ok) openDoc(doc, initialPage);
    } finally {
      setDownloadingId(null);
    }
  };

  // Workspace search → "其他命中" lands in the documents tab before this
  // course's documents finish loading, so wait until the target doc is present.
  useEffect(() => {
    const req = readerRequest;
    if (!req || handledReaderNonceRef.current === req.nonce) return;
    const doc = documents.find((item) => item.id === req.docId);
    if (!doc) {
      if (req.tool === "select") {
        // Android 划词请求可能来自其他课程筛选：当前列表里找不到时全量查一次。
        handledReaderNonceRef.current = req.nonce;
        void api
          .listDocuments(null)
          .then((list) => {
            const found = list.find((item) => item.id === req.docId);
            if (found) openReader(found, req.page ?? undefined, "select");
          })
          .catch(() => {
            // 文档已被删除或加载失败：保持书架不动。
          });
      }
      return;
    }
    handledReaderNonceRef.current = req.nonce;
    if (req.tool === "select") {
      // APK 原生手写页左侧「划词」：直接进 WebView 阅读器的划词模式（不跳回原生手写）。
      openReader(doc, req.page ?? undefined, "select");
      return;
    }
    void handleOpenDoc(doc, req.page ?? undefined);
  }, [readerRequest, documents]);
  const [formOpen, setFormOpen] = useState(false);
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [courseId, setCourseId] = useState(selectedCourseId ?? courses[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [filePath, setFilePath] = useState("");
  const [fileType, setFileType] = useState("other");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [scratchOpen, setScratchOpen] = useState(false);
  const [scratchTitle, setScratchTitle] = useState("");
  const [creatingScratch, setCreatingScratch] = useState(false);
  const [excerptDoc, setExcerptDoc] = useState<DocumentItem | null>(null);
  const [excerptItems, setExcerptItems] = useState<ExcerptItem[]>([]);
  const [excerptLoading, setExcerptLoading] = useState(false);
  const [excerptDeletingId, setExcerptDeletingId] = useState<string | null>(null);
  const [flashcardExcerpt, setFlashcardExcerpt] = useState<{
    excerpt: ExcerptItem;
    doc: DocumentItem;
  } | null>(null);
  const [excerptTab, setExcerptTab] = useState<"excerpts" | "ink">("excerpts");
  const [inkPages, setInkPages] = useState<HandwritingPageEntry[]>([]);
  const [inkPagesLoading, setInkPagesLoading] = useState(false);
  const [inkPagesDocId, setInkPagesDocId] = useState<string | null>(null);

  // Dedicated Excerpts page ("书架 | 摘录汇总")
  const [docView, setDocView] = useState<"shelf" | "excerpts">("shelf");
  const [allExcerpts, setAllExcerpts] = useState<
    Array<{ excerpt: ExcerptItem; doc: DocumentItem }>
  >([]);
  const [allExcerptsLoading, setAllExcerptsLoading] = useState(false);
  const [excerptSearch, setExcerptSearch] = useState("");
  const [excerptFilterDocId, setExcerptFilterDocId] = useState<string>("all");
  const [excerptFilterType, setExcerptFilterType] = useState<"all" | "text" | "image_crop">("all");

  const handleDeleteExcerptItem = async (id: string) => {
    if (excerptDeletingId) return;
    setExcerptDeletingId(id);
    const ok = await onDeleteExcerpt(id);
    setExcerptDeletingId(null);
    if (ok) {
      setExcerptItems((prev) => prev.filter((item) => item.id !== id));
      setAllExcerpts((prev) => prev.filter((item) => item.excerpt.id !== id));
      setExcerptConfirmId(null);
    }
  };

  useEffect(() => {
    if (docView !== "excerpts") return;
    let cancelled = false;
    setAllExcerptsLoading(true);
    Promise.all(
      documents.map((doc) =>
        onLoadExcerpts(doc.id)
          .then((list) => list.map((excerpt) => ({ excerpt, doc })))
          .catch(() => [] as Array<{ excerpt: ExcerptItem; doc: DocumentItem }>),
      ),
    )
      .then((groups) => {
        if (cancelled) return;
        const flat = groups
          .flat()
          .filter((entry) => !isLegacyHarnessCaptureText(entry.excerpt.contentText))
          .sort((a, b) => b.excerpt.updatedAt.localeCompare(a.excerpt.updatedAt));
        setAllExcerpts(flat);
      })
      .finally(() => {
        if (!cancelled) setAllExcerptsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docView, documents, onLoadExcerpts]);

  // v1.1.1: clicking the same delete button twice within 2 s deletes directly.
  const {
    confirmingId: excerptConfirmId,
    setConfirmingId: setExcerptConfirmId,
    requestDelete: requestDeleteExcerpt,
  } = useDoubleConfirmDelete((id) => void handleDeleteExcerptItem(id));

  const openExcerptsFor = async (doc: DocumentItem) => {
    setExcerptDoc(doc);
    setExcerptConfirmId(null);
    setExcerptTab("excerpts");
    setInkPages([]);
    setInkPagesDocId(null);
    setInkPagesLoading(false);
    setExcerptLoading(true);
    try {
      const list = await onLoadExcerpts(doc.id);
      setExcerptItems(list);
    } finally {
      setExcerptLoading(false);
    }
  };

  const loadInkPagesFor = async (doc: DocumentItem) => {
    if (inkPagesLoading) return;
    setInkPagesLoading(true);
    try {
      const [annoList, nativePages] = await Promise.all([
        api.listAnnotations(doc.id, null).catch(() => []),
        collectNativeInkPageNumbers(doc),
      ]);
      setInkPages(
        collectHandwritingPages(annoList, nativePages, doc.pageCount || undefined),
      );
      setInkPagesDocId(doc.id);
    } finally {
      setInkPagesLoading(false);
    }
  };

  const switchExcerptTab = (doc: DocumentItem, tab: "excerpts" | "ink") => {
    setExcerptTab(tab);
    if (tab === "ink" && inkPagesDocId !== doc.id && !inkPagesLoading) {
      void loadInkPagesFor(doc);
    }
  };
  // Seed from the synchronous cover mirror (memory + localStorage) so a warm
  // shelf paints with its covers on the very first frame, no skeleton flash.
  const [pdfThumbs, setPdfThumbs] = useState<Record<string, string>>(() =>
    collectCachedDocThumbnails(documents)
  );

  // PDF cover thumbnails: tablets get them from the Android native bridge; on
  // desktop covers are mirrored in localStorage / cached on disk and missing
  // ones are rendered in the background over on-demand byte ranges
  // (lib/pdfThumb.ts), so huge textbooks never block the UI.
  useEffect(() => {
    const bridge = getNativeBridge();
    if (documents.length === 0) return;
    if (bridge?.getPdfThumbnail) {
      let cancelled = false;
      const timer = window.setTimeout(() => {
        const next: Record<string, string> = {};
        for (const doc of documents) {
          const isPdf = isPdfDocument(doc);
          if (!isPdf || pdfThumbs[doc.id]) continue;
          try {
            const url = bridge.getPdfThumbnail?.(doc.filePath) ?? "";
            if (url) next[doc.id] = url;
          } catch {
            // ignore individual thumbnail failures
          }
        }
        if (!cancelled && Object.keys(next).length > 0) {
          setPdfThumbs((prev) => ({ ...prev, ...next }));
        }
      }, 60);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }
    if (platform === "android" || platform === "ios") return;

    const pdfDocs = documents.filter(isPdfDocument);
    if (pdfDocs.length === 0) return;
    const cached: Record<string, string> = {};
    for (const doc of pdfDocs) {
      const hit = getCachedDocThumbnail(doc);
      if (hit) cached[doc.id] = hit;
    }
    if (Object.keys(cached).length > 0) {
      setPdfThumbs((prev) => ({ ...prev, ...cached }));
    }
    const unsubscribe = subscribeDocCovers((covers) => {
      setPdfThumbs((prev) => {
        let changed = false;
        for (const [documentId, url] of Object.entries(covers)) {
          if (prev[documentId] !== url) {
            changed = true;
            break;
          }
        }
        return changed ? { ...prev, ...covers } : prev;
      });
    });
    requestDocCovers(pdfDocs);
    return unsubscribe;
  }, [documents, platform]);

  // Listen for native Android SAF large-file imports (no 32MB WebView IPC cap).
  useEffect(() => {
    const win = window as unknown as {
      __onNativeFileImported?: (rawJson: string) => void;
    };
    win.__onNativeFileImported = (rawJson: string) => {
      void (async () => {
        try {
          const data = JSON.parse(rawJson) as {
            error?: string;
            courseId?: string;
            title?: string;
            filePath?: string;
            fileType?: string;
          };
          if (data.error) {
            setFormError(`导入失败：${data.error}`);
            return;
          }
          if (data.courseId && data.title && data.filePath) {
            setImportingFile(true);
            await onCreateDocument({
              courseId: data.courseId,
              title: data.title,
              filePath: data.filePath,
              fileType: data.fileType ?? "pdf",
            });
          }
        } catch (err) {
          setFormError(`导入回调解析失败：${errorMessage(err)}`);
        } finally {
          setImportingFile(false);
        }
      })();
    };
    return () => {
      delete win.__onNativeFileImported;
    };
  }, [onCreateDocument]);

  // Auto-open a newly created scratchpad straight into fullscreen handwriting.
  useEffect(() => {
    if (loading || documents.length === 0 || !pendingOpenScratchRef.current) return;
    pendingOpenScratchRef.current = false;
    const latestScratch = [...documents]
      .filter((d) => d.filePath.startsWith("scratch://"))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (latestScratch) {
      if (!openNativeInkIfAvailable(latestScratch, 1)) {
        openReader(latestScratch);
      }
    }
  }, [loading, documents]);

  useEffect(() => {
    if (selectedCourseId) {
      setCourseId(selectedCourseId);
    } else if (!courses.some((c) => c.id === courseId)) {
      setCourseId(courses[0]?.id ?? "");
    }
  }, [selectedCourseId, courses, courseId]);

  const courseName = (id: string) =>
    courses.find((c) => c.id === id)?.name ?? "未知课程";

  const handleSubmitDoc = async (event: FormEvent) => {
    event.preventDefault();
    if (!courseId) {
      setFormError("请先创建并选择一门课程");
      return;
    }
    if (!title.trim()) {
      setFormError("请填写文档或图片标题");
      return;
    }
    if (!filePath.trim()) {
      setFormError("请填写本地文件路径");
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      const ok = await onCreateDocument({
        courseId,
        title: title.trim(),
        filePath: filePath.trim(),
        fileType,
      });
      if (ok) {
        setTitle("");
        setFilePath("");
        setFormOpen(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (doc: DocumentItem) => {
    setDeletingId(doc.id);
    try {
      const ok = await onDeleteDocument(doc);
      if (ok) {
        setConfirmingId(null);
        if (activeReaderDoc?.id === doc.id) setActiveReaderDoc(null);
      }
    } finally {
      setDeletingId(null);
    }
  };

  // v1.1.1: clicking the same trash button twice within 2 s deletes directly.
  const { confirmingId, setConfirmingId, requestDelete } = useDoubleConfirmDelete((id) => {
    const doc = documents.find((item) => item.id === id);
    if (doc) void handleDelete(doc);
  });

  // Android 返回键：先逐层收起模态浮层，再退出阅读器回到书架，最后才交给 App 切回首页/退后台。
  useEffect(() => {
    return pushBackHandler(() => {
      if (flashcardExcerpt) {
        setFlashcardExcerpt(null);
        return true;
      }
      if (excerptDoc) {
        setExcerptDoc(null);
        return true;
      }
      if (scratchOpen) {
        if (!creatingScratch) setScratchOpen(false);
        return true;
      }
      if (fabOpen) {
        setFabOpen(false);
        return true;
      }
      if (confirmingId) {
        setConfirmingId(null);
        return true;
      }
      if (activeReaderDocRef.current) {
        setActiveReaderDoc(null);
        return true;
      }
      if (docView === "excerpts") {
        setDocView("shelf");
        return true;
      }
      return false;
    });
  }, [
    flashcardExcerpt,
    excerptDoc,
    scratchOpen,
    creatingScratch,
    fabOpen,
    confirmingId,
    setConfirmingId,
    docView,
  ]);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !onImportFile || !courseId) return;
    setImportingFile(true);
    try {
      await onImportFile(courseId, file);
    } finally {
      setImportingFile(false);
    }
  };

  const defaultScratchpadTitle = () => {
    const now = new Date();
    const date = now.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
    const time = now.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
    return `手写演算本 ${date} ${time}`;
  };

  const openScratchpadDialog = () => {
    if (!onCreateScratchpad || !courseId) return;
    setScratchTitle(defaultScratchpadTitle());
    setFabOpen(false);
    setScratchOpen(true);
  };

  const handleNewScratchpad = async () => {
    if (!onCreateScratchpad || !courseId || creatingScratch) return;
    setCreatingScratch(true);
    try {
      pendingOpenScratchRef.current = true;
      const ok = await onCreateScratchpad(
        courseId,
        scratchTitle.trim() || defaultScratchpadTitle(),
      );
      if (ok) setScratchOpen(false);
      else pendingOpenScratchRef.current = false;
    } finally {
      setCreatingScratch(false);
    }
  };

  const triggerImportPicker = async () => {
    const bridge = getNativeBridge();
    if (bridge?.pickAndImportFile && courseId) {
      bridge.pickAndImportFile(courseId);
      return;
    }
    if (courseId && platform !== "android" && platform !== "ios") {
      setImportingFile(true);
      try {
        const { api } = await import("../lib/api");
        const doc = await api.pickAndImportDocument(courseId);
        if (doc) {
          window.dispatchEvent(new CustomEvent("noteforge:refresh-docs"));
        }
      } catch (err) {
        setFormError(`导入大文件失败：${errorMessage(err)}`);
      } finally {
        setImportingFile(false);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  // 旧版把 Harness 任务截图也写成了摘录：这里自动隐藏并提示，避免混入用户主动保存的摘录。
  const visibleExcerpts = excerptItems.filter(
    (exc) => !isLegacyHarnessCaptureText(exc.contentText),
  );
  const hiddenHarnessCount = excerptItems.length - visibleExcerpts.length;

  if (activeReaderDoc) {
    return (
      <Suspense
        fallback={
          <div className="card flex min-h-[240px] items-center justify-center gap-2 p-6 text-xs text-ink-400">
            <LoaderIcon className="h-4 w-4 animate-spin" />
            正在打开阅读器…
          </div>
        }
      >
        <DocumentReader
          key={`${activeReaderDoc.id}:${readerInstanceKey}`}
          document={activeReaderDoc}
          embedded={splitMode}
          initialPage={readerInitialPage}
          initialTool={readerInitialTool}
          onClose={() => setActiveReaderDoc(null)}
          onDataChanged={onDataChanged}
          onToast={onToast}
          onHarnessChanged={onHarnessChanged}
          onEnsureVocabCourse={onEnsureVocabCourse}
          courses={courses}
          notes={notes}
          flashcards={flashcards}
          platform={platform}
          aiRefreshKey={aiRefreshKey}
          onCreateFlashcard={onCreateFlashcard}
          onSaveAsNote={onSaveAsNote}
          onSaveAsFlashcard={onSaveAsFlashcard}
          onSendToHarness={onSendToHarness}
          onReviewFlashcard={onReviewFlashcard}
          onOpenHarness={onOpenHarness}
        />
      </Suspense>
    );
  }

  return (
    <section className="card p-4 sm:p-5" aria-label="电子书、文档阅读与手写批注">
      <div className="flex flex-wrap items-center justify-between gap-2" data-testid="documents-header">
        <div
          role="tablist"
          aria-label="阅读与摘录视图切换"
          className="inline-flex items-center rounded-xl border border-ink-900/10 bg-paper-50 p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={docView === "shelf"}
            data-testid="docs-subtab-shelf"
            onClick={() => setDocView("shelf")}
            className={`nf-compact-btn inline-flex h-8 items-center justify-center rounded-lg px-3 text-xs font-semibold transition ${
              docView === "shelf"
                ? "bg-ink-900 text-paper-50 shadow-sm"
                : "text-ink-600 hover:text-ink-900"
            }`}
          >
            书架（{documents.length}）
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={docView === "excerpts"}
            data-testid="docs-subtab-excerpts"
            onClick={() => setDocView("excerpts")}
            className={`nf-compact-btn inline-flex h-8 items-center justify-center rounded-lg px-3 text-xs font-semibold transition ${
              docView === "excerpts"
                ? "bg-ink-900 text-paper-50 shadow-sm"
                : "text-ink-600 hover:text-ink-900"
            }`}
          >
            摘录汇总{allExcerpts.length > 0 ? `（${allExcerpts.length}）` : ""}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.epub,.md,.txt,.png,.jpg,.jpeg,.webp"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
          {onImportFile && (
            <div className="relative inline-flex">
              <button
                type="button"
                data-testid="docs-import-btn"
                disabled={courses.length === 0 || importingFile}
                onClick={() => {
                  setImportMenuOpen(false);
                  void triggerImportPicker();
                }}
                className="btn-primary shrink-0 !min-h-[36px] !rounded-r-none !px-3 !py-1.5 text-xs"
              >
                {importingFile ? (
                  <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <PlusIcon className="h-3.5 w-3.5" />
                )}
                导入
              </button>
              <button
                type="button"
                data-testid="docs-import-more"
                aria-label="更多导入方式"
                aria-expanded={importMenuOpen}
                disabled={courses.length === 0}
                onClick={() => setImportMenuOpen((open) => !open)}
                className="inline-flex h-9 shrink-0 items-center justify-center rounded-r-xl border-l border-paper-50/25 bg-ink-800 px-1.5 text-paper-50 transition hover:bg-ink-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ChevronDownIcon className="h-3.5 w-3.5" />
              </button>
              {importMenuOpen && (
                <div className="absolute right-0 top-[calc(100%+6px)] z-40 w-48 rounded-2xl border border-ink-900/12 bg-paper-50 p-1.5 shadow-lift">
                  {platform !== "android" && platform !== "ios" ? (
                    <button
                      type="button"
                      onClick={() => {
                        setImportMenuOpen(false);
                        setFormOpen(true);
                      }}
                      className="flex w-full items-center rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-ink-700 transition hover:bg-ink-900/[0.06]"
                    >
                      输入本地路径
                    </button>
                  ) : (
                    <p className="px-2.5 py-2 text-meta text-ink-400">
                      移动端请直接点「导入」选择文件
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
          {onCreateScratchpad && (
            <button
              type="button"
              disabled={courses.length === 0 || importingFile || creatingScratch}
              onClick={openScratchpadDialog}
              className="rounded-xl border border-amber-500/35 bg-amber-400/15 px-3 py-2 text-xs font-semibold text-amber-800 transition hover:bg-amber-400/25 disabled:cursor-not-allowed disabled:opacity-50"
            >
              新建手写本
            </button>
          )}
        </div>
      </div>

      {!selectedCourseId && courses.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-400/10 px-3 py-2 text-meta text-amber-800">
          <span className="font-medium">
            当前处于「全部课程」视图，导入资料或新建手写本将归属到：
          </span>
          <select
            value={courseId}
            onChange={(e) => setCourseId(e.target.value)}
            aria-label="选择归属课程"
            className="rounded-lg border border-amber-500/35 bg-paper-50 px-2.5 py-1 text-xs font-semibold text-ink-800"
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {formOpen && (
        <form
          onSubmit={(e) => void handleSubmitDoc(e)}
          className="mt-4 animate-fade-up space-y-3 rounded-2xl border border-ink-900/10 bg-paper-50/65 p-3.5"
        >
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-meta font-semibold text-ink-500">所属课程</label>
              <div className="relative">
                <select
                  value={courseId}
                  onChange={(e) => setCourseId(e.target.value)}
                  className="field w-full appearance-none pr-8 text-xs"
                >
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-meta font-semibold text-ink-500">资料类型</label>
              <div className="relative">
                <select
                  value={fileType}
                  onChange={(e) => setFileType(e.target.value)}
                  className="field w-full appearance-none pr-8 text-xs"
                >
                  <option value="other">板书/拍照图片/其他</option>
                  <option value="pdf">PDF 讲义</option>
                  <option value="epub">EPUB 电子书</option>
                  <option value="markdown">Markdown 文档</option>
                </select>
                <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-meta font-semibold text-ink-500">标题</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：第 4 讲 线性变换板书拍照"
              className="field w-full text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-meta font-semibold text-ink-500">本地文件路径</label>
            <input
              type="text"
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              placeholder={
                platform === "android"
                  ? "例如：/storage/emulated/0/Download/linear-algebra-board.png"
                  : platform === "ios"
                    ? "例如：文件 App 里的本机路径（如 /var/mobile/.../板书.png）"
                    : platform === "windows"
                      ? "例如：D:\\study\\linear-algebra-board.png"
                      : "例如：~/Documents/linear-algebra-board.png"
              }
              className="field w-full font-mono text-xs"
            />
            <p className="mt-1 text-meta text-ink-400">
              只登记文件在本机的位置，不会复制或改动原文件。
            </p>
          </div>

          {formError && <p className="text-xs font-medium text-vermilion-600">{formError}</p>}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="btn-ghost !px-3 !py-1.5 text-xs"
            >
              取消
            </button>
            <button type="submit" disabled={submitting} className="btn-primary !px-3.5 !py-1.5 text-xs">
              {submitting && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
              保存资料
            </button>
          </div>
        </form>
      )}

      {docView === "excerpts" && (
        <p className="mt-2 text-meta text-ink-400">
          点击任意摘录的「原文 P.N」即可直接跳到对应 PDF / 文档页码
        </p>
      )}

      {docView === "excerpts" ? (
        <div className="mt-3 space-y-3" data-testid="excerpts-page">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={excerptSearch}
              onChange={(e) => setExcerptSearch(e.target.value)}
              placeholder="搜索摘录内容、OCR 识别文字或文档名…"
              aria-label="搜索摘录"
              className="field min-w-[200px] flex-1 text-xs"
            />
            <select
              value={excerptFilterDocId}
              onChange={(e) => setExcerptFilterDocId(e.target.value)}
              aria-label="按文档筛选摘录"
              className="field text-xs"
            >
              <option value="all">全部文档（{documents.length}）</option>
              {documents.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
            <div className="inline-flex items-center rounded-lg border border-ink-900/10 bg-paper-50 p-0.5">
              {(
                [
                  { id: "all", label: "全部" },
                  { id: "text", label: "文字" },
                  { id: "image_crop", label: "截图" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setExcerptFilterType(opt.id)}
                  className={`rounded-md px-2.5 py-1 text-meta font-semibold transition ${
                    excerptFilterType === opt.id
                      ? "bg-ink-900 text-paper-50"
                      : "text-ink-500 hover:text-ink-800"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {allExcerptsLoading ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-ink-900/10 bg-paper-50/50 py-10 text-xs text-ink-400">
              <LoaderIcon className="h-4 w-4 animate-spin" />
              正在汇总各文档摘录…
            </div>
          ) : (() => {
            const q = excerptSearch.trim().toLowerCase();
            const filtered = allExcerpts.filter(({ excerpt, doc }) => {
              if (excerptFilterDocId !== "all" && doc.id !== excerptFilterDocId) return false;
              if (excerptFilterType !== "all" && excerpt.excerptType !== excerptFilterType) return false;
              if (!q) return true;
              return (
                excerpt.contentText.toLowerCase().includes(q) ||
                doc.title.toLowerCase().includes(q)
              );
            });
            if (filtered.length === 0) {
              return (
                <div className="rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-4 py-10 text-center">
                  <p className="text-sm font-semibold text-ink-800">
                    {allExcerpts.length === 0 ? "暂无摘录" : "没有匹配的摘录"}
                  </p>
                  <p className="mx-auto mt-1 max-w-md text-body text-ink-400">
                    {allExcerpts.length === 0
                      ? "打开任意 PDF 或文档，通过「划词 → 存为摘录」或「截图记笔记」保存的内容都会自动汇总到这里。"
                      : "可以清空搜索关键词或切换文档筛选条件后再看。"}
                  </p>
                </div>
              );
            }
            return (
              <ul className="space-y-2.5">
                {filtered.map(({ excerpt: exc, doc }) => (
                  <li
                    key={exc.id}
                    data-testid={`excerpts-page-item-${exc.id}`}
                    className="rounded-2xl border border-ink-900/10 bg-paper-50/90 p-3.5 text-xs shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-testid={`excerpt-page-jump-${exc.id}`}
                          onClick={() => void handleOpenDoc(doc, exc.pageNumber)}
                          title={`直接跳转到《${doc.title}》第 ${exc.pageNumber} 页`}
                          className="inline-flex max-w-full items-center gap-1 rounded-lg border border-ocean-500/30 bg-ocean-500/10 px-2 py-1 text-meta font-semibold text-ocean-800 transition hover:bg-ocean-500/20"
                        >
                          <BookOpenIcon className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{doc.title}</span>
                          <span className="shrink-0 font-mono">· 原文 P.{exc.pageNumber}</span>
                        </button>
                        <span className="rounded-md bg-ink-900/[0.06] px-1.5 py-0.5 text-meta font-medium text-ink-500">
                          {exc.excerptType === "image_crop" ? "截图" : "文字"}
                        </span>
                        <span className="text-meta text-ink-400">
                          {formatRelativeTime(exc.updatedAt)}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        {onCreateFlashcard &&
                          (exc.contentText.trim() ||
                            (exc.excerptType === "image_crop" && exc.imagePath)) && (
                            <button
                              type="button"
                              onClick={() => setFlashcardExcerpt({ excerpt: exc, doc })}
                              className="font-semibold text-violet-700 hover:underline"
                            >
                              生成闪卡
                            </button>
                          )}
                        {(exc.contentText.trim() ||
                          (exc.excerptType === "image_crop" && exc.imagePath)) && (
                          <button
                            type="button"
                            onClick={() => {
                              const parts: string[] = [];
                              if (exc.excerptType === "image_crop" && exc.imagePath) {
                                const clipName = clipFileNameFromPath(exc.imagePath);
                                if (clipName) {
                                  parts.push(
                                    `![第 ${exc.pageNumber} 页截图](${clipMarkdownSrc(clipName)})`,
                                  );
                                }
                              }
                              if (exc.contentText.trim()) parts.push(exc.contentText.trim());
                              void onExcerptToNote(
                                doc.courseId,
                                `${doc.title} · P${exc.pageNumber} 摘录`,
                                parts.join("\n\n"),
                                doc.id,
                              );
                            }}
                            className="font-semibold text-ocean-600 hover:underline"
                          >
                            转为笔记
                          </button>
                        )}
                        {excerptConfirmId === exc.id ? (
                          <span className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={excerptDeletingId === exc.id}
                              onClick={() => setExcerptConfirmId(null)}
                              className="text-ink-400 hover:text-ink-600 disabled:opacity-50"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              aria-expanded={true}
                              title="2 秒内再点一次直接删除"
                              disabled={excerptDeletingId === exc.id}
                              onClick={() => void handleDeleteExcerptItem(exc.id)}
                              className="font-semibold text-red-600 hover:underline disabled:opacity-50"
                            >
                              {excerptDeletingId === exc.id ? "删除中…" : "确认删除"}
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            aria-expanded={false}
                            title="删除摘录"
                            disabled={excerptDeletingId === exc.id}
                            onClick={() => requestDeleteExcerpt(exc.id)}
                            className="font-semibold text-ink-400 hover:text-red-600 disabled:opacity-50"
                          >
                            删除
                          </button>
                        )}
                      </div>
                    </div>

                    {exc.excerptType === "image_crop" && exc.imagePath && (
                      <div className="mt-2.5">
                        <ClipImage
                          fileName={clipFileNameFromPath(exc.imagePath)}
                          alt={`第 ${exc.pageNumber} 页截图`}
                          className="max-h-56 max-w-full rounded-lg border border-ink-900/10 bg-paper-50 object-contain"
                        />
                      </div>
                    )}
                    {exc.contentText && (
                      <p className="mt-2 whitespace-pre-wrap leading-relaxed text-ink-700">
                        {exc.contentText}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            );
          })()}
        </div>
      ) : (
      <div className="mt-3">
        {loading ? (
          <div className="rounded-2xl border border-ink-900/10 bg-paper-50/50 px-4 py-8 text-center text-xs text-ink-400">
            正在加载资料…
          </div>
        ) : courses.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-4 py-8 text-center">
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-amber-400/20 text-amber-700">
              <LayersIcon className="h-5 w-5" />
            </span>
            <p className="mt-3 text-sm font-semibold text-ink-800">请先创建一门课程</p>
            <p className="mx-auto mt-1 max-w-md text-body leading-relaxed text-ink-400">
              导入 PDF、电子书或新建手写本前，需要先在课程栏创建课程空间。
            </p>
            {onOpenCourses && (
              <button
                type="button"
                onClick={onOpenCourses}
                className="btn-primary mx-auto mt-4 !px-4 !py-2 text-xs"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                打开课程栏创建课程
              </button>
            )}
          </div>
        ) : documents.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-4 py-8 text-center">
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-amber-400/20 text-amber-700">
              <LayersIcon className="h-5 w-5" />
            </span>
            <p className="mt-3 text-sm font-semibold text-ink-800">暂无登记文档或板书图片</p>
            <p className="mx-auto mt-1 max-w-md text-body leading-relaxed text-ink-400">
              点击上方按钮导入 PDF、EPUB、Markdown、TXT、图片，或新建空白手写本开始批注。
            </p>
          </div>
        ) : (
          <div
            className={
              splitMode
                ? "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-2"
                : "grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"
            }
          >
            {documents.map((doc) => {
              const isScratch = doc.filePath.startsWith("scratch://");
              const cloudOnly = isCloudOnlyDoc(doc);
              const downloading = downloadingId === doc.id;
              const confirming = confirmingId === doc.id;
              const deleting = deletingId === doc.id;
              const ext = doc.filePath.split(".").pop()?.toUpperCase() ?? "";
              // Android（原生桥可用）点击 PDF 直接进手写/阅读：不再暴露无 OCR 支持的「划词」入口。
              const typeBadge = isScratch
                ? "手写本"
                : doc.fileType === "pdf" || ext === "PDF"
                  ? "PDF"
                  : doc.fileType === "epub" || ext === "EPUB"
                    ? "EPUB"
                    : doc.fileType === "markdown" || ext === "MD"
                      ? "MD"
                      : ext === "TXT"
                        ? "TXT"
                        : "资料";
              // Read the synchronous mirror at render time as well, so a panel that
              // mounted before its documents arrived still paints covers on frame one.
              const coverSrc = isScratch ? "" : pdfThumbs[doc.id] || getCachedDocThumbnail(doc) || "";

              return (
                <article key={doc.id} className="group flex flex-col">
                  <div className="relative">
                  <button
                    type="button"
                    data-testid={`doc-card-${doc.id}`}
                    onClick={() => void handleOpenDoc(doc)}
                    className={`relative aspect-[3/4] w-full overflow-hidden rounded-2xl border border-ink-900/10 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-ink-900/25 hover:shadow-card active:scale-[0.98] ${
                      isScratch ? "bg-paper-50" : "bg-paper-50"
                    }`}
                    style={
                      isScratch
                        ? {
                            backgroundImage:
                              "linear-gradient(to right, var(--canvas-dot) 1px, transparent 1px), linear-gradient(to bottom, var(--canvas-dot) 1px, transparent 1px)",
                            backgroundSize: "16px 16px",
                          }
                        : undefined
                    }
                  >
                    <span
                      className={`absolute left-2.5 top-2.5 rounded-md px-1.5 py-0.5 text-meta font-bold tracking-wide ${
                        isScratch
                          ? "bg-amber-400/25 text-amber-800"
                          : typeBadge === "PDF"
                            ? "bg-vermilion-500/15 text-vermilion-600"
                            : "bg-ink-900/[0.06] text-ink-600"
                      }`}
                    >
                      {typeBadge}
                    </span>

                    {cloudOnly && (
                      <span
                        data-testid={`cloud-only-${doc.id}`}
                        className="absolute right-2.5 top-2.5 rounded-md bg-ink-900/80 px-1.5 py-0.5 text-meta font-bold tracking-wide text-paper-50"
                      >
                        仅云端
                      </span>
                    )}

                    {isScratch ? (
                      <div className="grid h-full place-items-center">
                        <span className="grid h-10 w-10 place-items-center rounded-2xl bg-amber-400/20 text-amber-700">
                          <BookOpenIcon className="h-5 w-5" />
                        </span>
                      </div>
                    ) : coverSrc ? (
                      <img
                        src={coverSrc}
                        alt={doc.title}
                        className="h-full w-full object-cover object-top"
                      />
                    ) : (
                      <div className="flex h-full flex-col justify-between p-4 pt-10">
                        <div className="space-y-2">
                          <div className="h-2 w-4/5 rounded-full bg-ink-900/[0.08]" />
                          <div className="h-1.5 w-full rounded-full bg-ink-900/[0.05]" />
                          <div className="h-1.5 w-5/6 rounded-full bg-ink-900/[0.05]" />
                          <div className="h-1.5 w-3/5 rounded-full bg-ink-900/[0.05]" />
                        </div>
                        <p className="line-clamp-2 text-meta leading-snug text-ink-400">
                          {courseName(doc.courseId)}
                        </p>
                      </div>
                    )}

                    {cloudOnly && (
                      <span className="absolute inset-x-0 bottom-0 flex items-center justify-center bg-ink-900/75 px-2 py-1.5 text-meta font-semibold text-paper-50">
                        {downloading ? "正在从云端下载…" : "点击从云端下载"}
                      </span>
                    )}
                  </button>
                  </div>

                  <div className="mt-2 flex items-start justify-between gap-1 px-0.5">
                    <button
                      type="button"
                      onClick={() => void handleOpenDoc(doc)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <h3 className="line-clamp-2 text-xs font-semibold leading-snug text-ink-900">
                        {doc.title}
                      </h3>
                      <p className="mt-0.5 text-meta text-ink-400">
                        {formatRelativeTime(doc.updatedAt)}
                      </p>
                    </button>
                    <button
                      type="button"
                      aria-label={`查看摘录 ${doc.title}`}
                      title="查看摘录并转存为笔记"
                      onClick={() => void openExcerptsFor(doc)}
                      className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg px-2 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/10"
                    >
                      摘录
                    </button>
                    <button
                      type="button"
                      aria-label={`删除资料 ${doc.title}`}
                      aria-expanded={confirming}
                      title={confirming ? "2 秒内再点一次直接删除" : "删除资料"}
                      disabled={deleting}
                      onClick={() => requestDelete(doc.id)}
                      className={`inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg p-2 transition hover:bg-vermilion-500/10 hover:text-vermilion-600 ${
                        confirming ? "bg-vermilion-500/10 text-vermilion-600" : "text-ink-400"
                      }`}
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>

                  {confirming && (
                    <div className="mt-1.5 flex items-center justify-between gap-1 rounded-xl border border-vermilion-500/20 bg-vermilion-500/[0.08] px-2 py-1.5 text-meta">
                      <button
                        type="button"
                        onClick={() => setConfirmingId(null)}
                        className="font-medium text-ink-600"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void handleDelete(doc)}
                        className="rounded-md bg-vermilion-600 px-2 py-0.5 font-semibold text-white"
                      >
                        {deleting ? "删除中…" : "确认删除"}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
      )}

      {/* TouchNotes-style bottom-right floating action button (hidden in splitMode so it never floats over notes) */}
      {!splitMode && (
      <div className="fixed bottom-6 right-5 z-30 flex flex-col items-end gap-2">
        {fabOpen && (
          <div className="flex flex-col gap-2 rounded-2xl border border-ink-900/10 bg-paper-50 p-2 shadow-lift">
            {onCreateScratchpad && (
              <button
                type="button"
                disabled={courses.length === 0 || importingFile || creatingScratch}
                onClick={openScratchpadDialog}
                className="flex items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold text-ink-800 hover:bg-amber-400/15 disabled:opacity-40"
              >
                <BookOpenIcon className="h-4 w-4 text-amber-600" />
                新建手写本
              </button>
            )}
            {onImportFile && (
              <button
                type="button"
                disabled={courses.length === 0 || importingFile}
                onClick={() => {
                  setFabOpen(false);
                  void triggerImportPicker();
                }}
                className="flex items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold text-ink-800 hover:bg-ink-900/[0.05] disabled:opacity-40"
              >
                <PlusIcon className="h-4 w-4 text-ocean-600" />
                导入 PDF / 文档
              </button>
            )}
          </div>
        )}
        <button
          type="button"
          aria-label="新建手写本或导入文档"
          onClick={() => setFabOpen((v) => !v)}
          className="grid h-14 w-14 place-items-center rounded-full bg-ink-900 text-paper-50 shadow-lift transition hover:bg-ink-800 active:scale-95"
        >
          <span
            className={`text-2xl font-light leading-none transition-transform ${
              fabOpen ? "rotate-45" : ""
            }`}
          >
            +
          </span>
        </button>
      </div>
      )}

      {excerptDoc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`摘录：${excerptDoc.title}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-sm"
          onClick={() => {
            setExcerptDoc(null);
            setFlashcardExcerpt(null);
          }}
        >
          <div
            className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-ink-900/15 bg-paper-50 p-4 shadow-lift"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate font-display text-base font-bold text-ink-900">
                  {excerptDoc.title} · {excerptTab === "excerpts" ? "摘录" : "手写页"}
                </h3>
                <p className="text-meta text-ink-400">
                  {excerptTab === "excerpts"
                    ? `共 ${visibleExcerpts.length} 条摘录${hiddenHarnessCount > 0 ? `（已隐藏 ${hiddenHarnessCount} 条旧版 Harness 任务截图）` : ""}`
                    : inkPagesLoading
                      ? "正在汇总手写页…"
                      : `共 ${inkPages.length} 页有手写 / 批注`}
                </p>
              </div>
              <button
                type="button"
                data-testid="excerpt-dialog-close"
                onClick={() => setExcerptDoc(null)}
                className="btn-ghost shrink-0 whitespace-nowrap !px-2.5 !py-1 text-xs"
              >
                关闭
              </button>
            </div>
            <div
              role="tablist"
              aria-label="摘录与手写页"
              className="mb-3 inline-flex items-center rounded-lg border border-ink-900/10 bg-paper-50 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={excerptTab === "excerpts"}
                data-testid="excerpt-tab-excerpts"
                onClick={() => switchExcerptTab(excerptDoc, "excerpts")}
                className={`nf-compact-btn inline-flex h-8 items-center justify-center rounded-md px-3 text-meta font-semibold transition ${
                  excerptTab === "excerpts"
                    ? "bg-ink-900 text-paper-50 shadow-sm"
                    : "text-ink-500 hover:text-ink-800"
                }`}
              >
                摘录
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={excerptTab === "ink"}
                data-testid="excerpt-tab-ink"
                onClick={() => switchExcerptTab(excerptDoc, "ink")}
                className={`nf-compact-btn inline-flex h-8 items-center justify-center rounded-md px-3 text-meta font-semibold transition ${
                  excerptTab === "ink"
                    ? "bg-ink-900 text-paper-50 shadow-sm"
                    : "text-ink-500 hover:text-ink-800"
                }`}
              >
                手写页
              </button>
            </div>
            {excerptTab === "excerpts" ? (
            excerptLoading ? (
              <p className="py-6 text-center text-xs text-ink-400">正在加载摘录…</p>
            ) : visibleExcerpts.length === 0 ? (
              <p className="py-6 text-center text-body text-ink-400">
                该资料暂无摘录。打开文档用「截图记笔记」或划词保存摘录。
              </p>
            ) : (
              <ul className="space-y-2">
                {visibleExcerpts.map((exc) => (
                  <li
                    key={exc.id}
                    className="rounded-xl border border-ink-900/10 bg-paper-50 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        data-testid={`excerpt-jump-${exc.id}`}
                        onClick={() => {
                          const doc = excerptDoc;
                          setExcerptDoc(null);
                          void handleOpenDoc(doc, exc.pageNumber);
                        }}
                        title={`跳转到第 ${exc.pageNumber} 页`}
                        className="inline-flex items-center gap-1 rounded-md border border-ocean-500/30 bg-ocean-500/10 px-2 py-0.5 font-mono text-meta font-semibold text-ocean-800 transition hover:bg-ocean-500/20"
                      >
                        <span>原文 P.{exc.pageNumber}</span>
                        <span className="font-sans font-normal text-ocean-600">
                          · {formatRelativeTime(exc.updatedAt)}
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-3">
                      {onCreateFlashcard &&
                        (exc.contentText.trim() ||
                          (exc.excerptType === "image_crop" && exc.imagePath)) && (
                          <button
                            type="button"
                            data-testid={`excerpt-to-flashcard-${exc.id}`}
                            onClick={() => setFlashcardExcerpt({ excerpt: exc, doc: excerptDoc })}
                            className="font-semibold text-violet-700 hover:underline"
                          >
                            生成闪卡
                          </button>
                        )}
                      {(exc.contentText.trim() ||
                        (exc.excerptType === "image_crop" && exc.imagePath)) && (
                        <button
                          type="button"
                          onClick={() => {
                            const parts: string[] = [];
                            if (exc.excerptType === "image_crop" && exc.imagePath) {
                              const clipName = clipFileNameFromPath(exc.imagePath);
                              if (clipName) {
                                parts.push(
                                  `![第 ${exc.pageNumber} 页截图](${clipMarkdownSrc(clipName)})`,
                                );
                              }
                            }
                            if (exc.contentText.trim()) parts.push(exc.contentText.trim());
                            void onExcerptToNote(
                              excerptDoc.courseId,
                              `${excerptDoc.title} · P${exc.pageNumber} 摘录`,
                              parts.join("\n\n"),
                              excerptDoc.id,
                            );
                            setExcerptDoc(null);
                          }}
                          className="font-semibold text-ocean-600 hover:underline"
                        >
                          转为笔记
                        </button>
                      )}
                      {excerptConfirmId === exc.id ? (
                        <span className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={excerptDeletingId === exc.id}
                            onClick={() => setExcerptConfirmId(null)}
                            className="text-ink-400 hover:text-ink-600 disabled:opacity-50"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            aria-expanded={true}
                            title="2 秒内再点一次直接删除"
                            disabled={excerptDeletingId === exc.id}
                            onClick={() => void handleDeleteExcerptItem(exc.id)}
                            className="font-semibold text-red-600 hover:underline disabled:opacity-50"
                          >
                            {excerptDeletingId === exc.id ? "删除中…" : "确认删除"}
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          aria-expanded={false}
                          title="删除摘录"
                          disabled={excerptDeletingId === exc.id}
                          onClick={() => requestDeleteExcerpt(exc.id)}
                          className="font-semibold text-ink-400 hover:text-red-600 disabled:opacity-50"
                        >
                          删除
                        </button>
                      )}
                      </div>
                    </div>
                    {exc.excerptType === "image_crop" && exc.imagePath && (
                      <div className="mt-2">
                        <ClipImage
                          fileName={clipFileNameFromPath(exc.imagePath)}
                          alt={`第 ${exc.pageNumber} 页截图`}
                          className="max-h-56 max-w-full rounded-lg border border-ink-900/10 bg-paper-50 object-contain"
                        />
                      </div>
                    )}
                    {exc.contentText && (
                      <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-ink-700">
                        {exc.contentText}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )
            ) : inkPagesLoading ? (
              <p className="py-6 text-center text-xs text-ink-400">正在汇总手写页…</p>
            ) : inkPages.length === 0 ? (
              <p className="py-6 text-center text-body text-ink-400" data-testid="excerpt-ink-empty">
                该资料暂无手写页。在文档里用手写 / 荧光笔批注，或平板上用原生手写后，会按页码汇总到这里。
              </p>
            ) : (
              <ul className="space-y-1.5" data-testid="excerpt-ink-list">
                {inkPages.map((entry) => (
                  <li key={entry.page}>
                    <button
                      type="button"
                      data-testid={`doc-ink-page-${entry.page}`}
                      onClick={() => {
                        const doc = excerptDoc;
                        setExcerptDoc(null);
                        void handleOpenDoc(doc, entry.page);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-xl border border-ink-900/10 bg-paper-50 px-3 py-2 text-left text-xs text-ink-700 transition hover:border-amber-500/40 hover:bg-amber-400/10"
                    >
                      <span className="font-mono font-semibold">第 {entry.page} 页</span>
                      <span className="text-meta text-ink-400">
                        {[entry.hasInk ? "手写笔画" : "", entry.hasAnnotation ? "批注 / 高亮" : ""]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {flashcardExcerpt && onCreateFlashcard && (() => {
        const { excerpt: exc, doc } = flashcardExcerpt;
        const draft = draftFlashcardFromExcerpt({
          title: doc.title,
          pageNumber: exc.pageNumber,
          contentText: exc.contentText,
        });
        return (
          <FlashcardDraftModal
            sourceLabel={`摘录 · ${doc.title} · 第 ${exc.pageNumber} 页`}
            initialFront={draft.frontMd}
            initialBack={draft.backMd}
            onSave={(frontMd, backMd) =>
              onCreateFlashcard({
                courseId: doc.courseId,
                excerptId: exc.id,
                frontMd,
                backMd,
                sourceType: "excerpt",
              })
            }
            onClose={() => setFlashcardExcerpt(null)}
          />
        );
      })()}

      {scratchOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="新建手写本"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!creatingScratch) setScratchOpen(false);
          }}
        >
          <form
            className="w-full max-w-sm rounded-2xl border border-ink-900/15 bg-paper-50 p-4 shadow-lift"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void handleNewScratchpad();
            }}
          >
            <h3 className="font-display text-base font-bold text-ink-900">新建手写本</h3>
            <p className="mt-1 text-meta leading-relaxed text-ink-400">
              归属课程：{courseName(courseId)}
            </p>
            <label className="mb-1 mt-3 block text-meta font-semibold text-ink-500" htmlFor="nf-scratch-title">
              手写本名称
            </label>
            <input
              id="nf-scratch-title"
              type="text"
              autoFocus
              value={scratchTitle}
              onChange={(e) => setScratchTitle(e.target.value)}
              placeholder="例如：线代第 4 章演算"
              className="field w-full text-xs"
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                disabled={creatingScratch}
                onClick={() => setScratchOpen(false)}
                className="btn-ghost !px-3 !py-1.5 text-xs"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={creatingScratch || !scratchTitle.trim()}
                className="btn-primary !px-3.5 !py-1.5 text-xs"
              >
                {creatingScratch && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
                {creatingScratch ? "创建中…" : "创建并打开"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

// Keep unused errorMessage import referenced if needed cleanly
export { errorMessage };
