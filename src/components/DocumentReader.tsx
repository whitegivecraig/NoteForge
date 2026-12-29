import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { hasVocabTag, serializeVocabEntry } from "../lib/vocab";
import { vocabKeyFromFront } from "../lib/vocabImport";
import {
  isSingleEnglishWord,
  looksEnglishText,
  lookupWord,
  translateWithAi,
  type LookupProviders,
  type WordLookupResult,
} from "../lib/wordLookup";
import { SpeakButton } from "./SpeakButton";
import {
  applyPdfFindHighlight,
  clearPdfFindHighlight,
  sanitizePdfText,
  type PdfFindFocus,
} from "../lib/pdfText";
import { HandwritingCanvas, type DrawMode, type LineWidth } from "./HandwritingCanvas";
import {
  mapContinuousNativeInkToPages,
  mapScratchNativeInkToPage,
  parseNativeInkPayload,
  type MappedNativeStroke,
  type RawNativeInkStroke,
} from "../lib/nativeInk";
import {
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
import { AiPanel } from "./AiPanel";
import { clipMarkdownSrc } from "./ClipImage";
import { pdfjsDocumentOptions } from "../lib/pdfResources";
import {
  collectHandwritingPages,
  isAndroidPenOnlyEnv,
  isSelectableTextDocument,
} from "../lib/handwritingIndex";
import { pushBackHandler } from "../lib/backStack";
import { MISTAKE_REASONS, buildMistakeNoteDraft } from "../lib/mistake";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type ClipRect = { x: number; y: number; w: number; h: number };

// Screenshot notes are image-only, so their words never reach full-text search.
// Cache the platform OCR capability once: when the local engine is unavailable
// we skip OCR entirely instead of logging a failure on every screenshot.
let clipOcrCapability: Promise<boolean> | null = null;
function canOcrLocally(): Promise<boolean> {
  if (!clipOcrCapability) {
    clipOcrCapability = api.ocrCapability().catch(() => false);
  }
  return clipOcrCapability;
}

function defaultInkModeForDocument(document: DocumentItem): boolean {
  if (document.fileType === "epub" || /\.epub$/i.test(document.filePath)) return false;
  // TXT / Markdown: the page is plain selectable text, so open in 划词 mode on
  // every platform (including Android tablets) — 手写 is one tap away.
  if (isSelectableTextDocument(document)) return false;
  try {
    // PC (fine pointer) opens documents in 划词 mode so drag-select works immediately.
    // Tablets / phones (coarse pointer) keep handwriting as their default tool.
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(pointer: coarse)").matches
    );
  } catch {
    return false;
  }
}

/**
 * Invisible text overlay for scanned / image-only PDF pages. Word boxes come
 * from Windows OCR in image pixel coordinates and are mapped to the page box,
 * so drag-selection, highlighter geometry and excerpts work like a text PDF.
 */
function OcrTextLayer({ data, enabled }: { data: OcrPageResult | null; enabled: boolean }) {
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
function ClipOverlay({
  onCaptured,
  hint = "拖拽框选要记入笔记的区域",
}: {
  onCaptured: (rect: ClipRect) => void;
  hint?: string;
}) {
  const [draft, setDraft] = useState<ClipRect | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const pointerRef = useRef<number | null>(null);

  const pointFromEvent = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: bounds.width > 0 ? Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)) : 0,
      y: bounds.height > 0 ? Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)) : 0,
    };
  };

  const handleDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = pointFromEvent(event);
    startRef.current = start;
    pointerRef.current = event.pointerId;
    setDraft({ x: start.x, y: start.y, w: 0, h: 0 });
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // pointer capture is best-effort
    }
  };

  const handleMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start || pointerRef.current !== event.pointerId) return;
    event.preventDefault();
    const next = pointFromEvent(event);
    setDraft({
      x: Math.min(start.x, next.x),
      y: Math.min(start.y, next.y),
      w: Math.abs(next.x - start.x),
      h: Math.abs(next.y - start.y),
    });
  };

  const handleUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start || pointerRef.current !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    startRef.current = null;
    pointerRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const end = pointFromEvent(event);
    const rect: ClipRect = {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      w: Math.abs(end.x - start.x),
      h: Math.abs(end.y - start.y),
    };
    setDraft(null);
    // Ignore accidental clicks / hairline drags (< 8 CSS px either direction).
    if (bounds.width > 0 && bounds.height > 0 && rect.w * bounds.width >= 8 && rect.h * bounds.height >= 8) {
      onCaptured(rect);
    }
  };

  const handleCancel = () => {
    startRef.current = null;
    pointerRef.current = null;
    setDraft(null);
  };

  return (
    <div
      data-nf-clip-overlay="true"
      className="absolute inset-0 z-50 cursor-crosshair touch-none select-none"
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleCancel}
      onContextMenu={(event) => event.preventDefault()}
    >
      {draft && draft.w > 0.004 && draft.h > 0.004 ? (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="absolute rounded-[2px] border-2 border-amber-500 bg-amber-400/15"
            style={{
              left: `${draft.x * 100}%`,
              top: `${draft.y * 100}%`,
              width: `${draft.w * 100}%`,
              height: `${draft.h * 100}%`,
              boxShadow: "0 0 0 9999px rgba(20, 34, 56, 0.22)",
            }}
          />
        </div>
      ) : (
        <span className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-ink-900/85 px-3 py-1 text-meta font-semibold text-paper-50 shadow-sm">
          {hint}
        </span>
      )}
    </div>
  );
}

interface DocumentReaderProps {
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
}

// ---- 生词本 (vocabulary book) helpers --------------------------------------
/** Hard sentence terminators: CJK / Latin punctuation and line breaks (no period). */
const HARD_SENTENCE_BREAK = /[。！？!?；;\n\r]/;

/**
 * A "." only closes a sentence when a space, a capital or CJK text follows, so
 * numbers like "0.45 μm" or "99.9999%" never get sliced in the middle.
 */
function isSentenceEndAt(text: string, index: number): boolean {
  const ch = text[index];
  if (!ch) return false;
  if (HARD_SENTENCE_BREAK.test(ch)) return true;
  if (ch !== ".") return false;
  const next = text[index + 1];
  return !next || /\s/.test(next) || /[A-Z\u4e00-\u9fa5]/.test(next);
}

/**
 * Climb from the selected node to the nearest block that already holds enough
 * surrounding text, so a single PDF text-layer span (one word) still yields the
 * whole sentence instead of just the word itself.
 */
function selectionContextBlock(anchorEl: Element, minChars: number): Element {
  let best: Element = anchorEl;
  let node: Element | null = anchorEl;
  for (let depth = 0; node && depth < 8; depth += 1) {
    const len = (node.textContent ?? "").length;
    // Never drag a whole chapter / scroll container in: measuring a selection
    // offset against 50k characters would make every drag feel laggy.
    if (len > 20000) break;
    best = node;
    if (len >= minChars && len >= 40) return node;
    node = node.parentElement;
  }
  return best;
}

/** Slice the sentence that wraps [start, end) in `text`; keeps terminal punctuation. */
function sliceSentenceAt(text: string, start: number, end: number): string {
  if (!text) return "";
  const from0 = Math.max(0, Math.min(start, text.length));
  const to0 = Math.max(from0, Math.min(end, text.length));
  let from = from0;
  while (from > 0 && !isSentenceEndAt(text, from - 1)) from -= 1;
  let to = to0;
  while (to < text.length && !isSentenceEndAt(text, to)) to += 1;
  if (to < text.length) to += 1;
  const raw = text.slice(from, to).replace(/\s+/g, " ").trim();
  return raw.length > 240 ? `${raw.slice(0, 240)}…` : raw;
}

/** Best-effort JSON reader for the AI completion reply (models like to wrap it). */
function parseVocabAiReply(raw: string): { phonetic: string; meaning: string; roots: string } {
  const trimmed = (raw ?? "").trim();
  const empty = { phonetic: "", meaning: "", roots: "" };
  if (!trimmed) return empty;
  const match = /\{[\s\S]*\}/.exec(trimmed);
  if (!match) return { ...empty, meaning: trimmed.slice(0, 120) };
  try {
    const obj = JSON.parse(match[0]) as Record<string, unknown>;
    const pick = (key: string) =>
      typeof obj[key] === "string" ? (obj[key] as string).trim() : "";
    return { phonetic: pick("phonetic"), meaning: pick("meaning"), roots: pick("roots") };
  } catch {
    return { ...empty, meaning: trimmed.slice(0, 120) };
  }
}

const MAX_TEXT_DECODE_BYTES = 8 * 1024 * 1024;
const TEXT_PAGE_CHARS = 12000;
// Reader horizontal pan gesture tuning (must match InkCanvasView.kt on Android):
// sideways drag must exceed the deadzone (px) and clearly beat the vertical axis
// before the scroll container is allowed to move horizontally.
const READER_H_PAN_DEADZONE_PX = 28;
const READER_V_LOCK_PX = 14;

function paginateText(raw: string, charsPerPage = TEXT_PAGE_CHARS): string[] {
  const normalized = raw.replace(/\r\n?/g, "\n");
  if (normalized.length <= charsPerPage) return [normalized];
  const pages: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    let end = Math.min(normalized.length, start + charsPerPage);
    if (end < normalized.length) {
      const nl = normalized.lastIndexOf("\n", end);
      if (nl > start + Math.floor(charsPerPage * 0.5)) {
        end = nl + 1;
      }
    }
    pages.push(normalized.slice(start, end));
    start = end;
  }
  return pages;
}

function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|webp|gif|bmp)$/i.test(path);
}

function resolveZipPath(baseFile: string, href: string): string {
  const rawHref = href.split("#")[0].trim();
  let cleanHref = rawHref;
  try {
    cleanHref = decodeURIComponent(rawHref);
  } catch {
    // Malformed percent-encoding in a book href: keep the raw path instead of throwing.
  }
  const slashIdx = baseFile.lastIndexOf("/");
  const baseParts = slashIdx >= 0 ? baseFile.slice(0, slashIdx).split("/") : [];
  for (const part of cleanHref.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") baseParts.pop();
    else baseParts.push(part);
  }
  return baseParts.join("/");
}

async function getEpubSpinePaths(zip: JSZip): Promise<string[]> {
  try {
    const containerEntry = zip.file("META-INF/container.xml");
    if (!containerEntry) return [];
    const containerXml = await containerEntry.async("string");
    const containerDoc = new DOMParser().parseFromString(containerXml, "application/xml");
    const opfPath = containerDoc.querySelector("rootfile")?.getAttribute("full-path");
    if (!opfPath) return [];
    const opfEntry = zip.file(opfPath);
    if (!opfEntry) return [];
    const opfXml = await opfEntry.async("string");
    const opfDoc = new DOMParser().parseFromString(opfXml, "application/xml");

    const manifest = new Map<string, string>();
    opfDoc.querySelectorAll("manifest > item").forEach((item) => {
      const id = item.getAttribute("id");
      const href = item.getAttribute("href");
      const mediaType = item.getAttribute("media-type") ?? "";
      if (id && href && (/html|xhtml|xml/i.test(mediaType) || /\.(xhtml|html|htm)$/i.test(href))) {
        manifest.set(id, resolveZipPath(opfPath, href));
      }
    });

    const ordered: string[] = [];
    opfDoc.querySelectorAll("spine > itemref").forEach((ref) => {
      const idref = ref.getAttribute("idref");
      if (!idref) return;
      const target = manifest.get(idref);
      if (target && zip.files[target] && !zip.files[target].dir) {
        ordered.push(target);
      }
    });
    return ordered;
  } catch {
    return [];
  }
}

function guessMimeType(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "svg":
      return "image/svg+xml";
    case "bmp":
      return "image/bmp";
    default:
      return "application/octet-stream";
  }
}

async function buildEpubChapterHtml(
  zip: JSZip,
  chapterPath: string,
  zoom: number,
  assetCache: Map<string, string>,
): Promise<string> {
  const entry = zip.file(chapterPath);
  if (!entry) return "<p style='padding:24px;color:#64748b'>无法读取该章节内容。</p>";
  const rawHtml = await entry.async("string");
  const parser = new DOMParser();
  const parsed = parser.parseFromString(rawHtml, "text/html");
  if (!parsed.body) return "";

  // Strip scripts and event handlers for safe sandboxed rendering.
  parsed.querySelectorAll("script").forEach((el) => el.remove());

  const lookupZipEntry = (path: string) => {
    const direct = zip.file(path);
    if (direct) return direct;
    const lower = path.toLowerCase();
    const matchedKey = Object.keys(zip.files).find(
      (k) => !zip.files[k].dir && k.toLowerCase() === lower,
    );
    return matchedKey ? zip.file(matchedKey) : null;
  };

  const inlineAssetDataUrl = async (rawRef: string): Promise<string | null> => {
    if (!rawRef || /^(https?:|data:|blob:)/i.test(rawRef)) return null;
    const assetPath = resolveZipPath(chapterPath, rawRef);
    let dataUrl = assetCache.get(assetPath);
    if (!dataUrl) {
      const assetEntry = lookupZipEntry(assetPath);
      if (assetEntry) {
        const b64 = await assetEntry.async("base64");
        dataUrl = `data:${guessMimeType(assetPath)};base64,${b64}`;
        assetCache.set(assetPath, dataUrl);
      }
    }
    return dataUrl ?? null;
  };

  // Inline stylesheets from the EPUB archive.
  const cssParts: string[] = [];
  const links = Array.from(parsed.querySelectorAll('link[rel~="stylesheet"][href]'));
  for (const link of links) {
    const href = link.getAttribute("href");
    link.remove();
    if (!href || /^(https?:|data:)/i.test(href)) continue;
    const cssPath = resolveZipPath(chapterPath, href);
    const cssEntry = lookupZipEntry(cssPath);
    if (cssEntry) {
      cssParts.push(await cssEntry.async("string"));
    }
  }

  // Inline <img> images as base64 data URIs with per-book caching.
  const imgs = Array.from(parsed.querySelectorAll("img[src]"));
  for (const img of imgs) {
    const src = img.getAttribute("src");
    if (!src) continue;
    const dataUrl = await inlineAssetDataUrl(src);
    if (dataUrl) img.setAttribute("src", dataUrl);
  }

  // Inline SVG <image xlink:href="..."> / <image href="..."> (used by EPUB covers!).
  const svgImages = Array.from(parsed.querySelectorAll("image"));
  for (const svgImg of svgImages) {
    const rawHref =
      svgImg.getAttribute("xlink:href") ?? svgImg.getAttribute("href");
    if (!rawHref) continue;
    const dataUrl = await inlineAssetDataUrl(rawHref);
    if (dataUrl) {
      svgImg.setAttribute("href", dataUrl);
      svgImg.setAttribute("xlink:href", dataUrl);
    }
  }

  // Rewrite same-chapter TOC links (e.g. "part0000.xhtml#nav_point_1") to "#nav_point_1"
  // so clicking Table of Contents items jumps smoothly inside the sandboxed srcDoc iframe.
  const chapterFileName = chapterPath.split("/").pop() ?? "";
  parsed.querySelectorAll("a[href]").forEach((anchor) => {
    const href = anchor.getAttribute("href");
    if (!href || /^(https?:|mailto:|#)/i.test(href)) return;
    const [filePart, hash] = href.split("#");
    if (
      hash &&
      (filePart === "" ||
        filePart === chapterFileName ||
        resolveZipPath(chapterPath, filePart) === chapterPath)
    ) {
      anchor.setAttribute("href", `#${hash}`);
    }
  });

  const baseFontPx = Math.round(15 * zoom);
  const readerCss = `
    :root { color-scheme: light; }
    html, body {
      margin: 0;
      padding: 0;
      background: #fcfaf5;
      color: #1e293b;
      font-family: "Noto Serif SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
      font-size: ${baseFontPx}px;
      line-height: 1.78;
      -webkit-font-smoothing: antialiased;
    }
    body {
      max-width: 780px;
      margin: 0 auto;
      padding: 28px 28px 64px;
      box-sizing: border-box;
      overflow-wrap: break-word;
    }
    h1, h2, h3, h4, h5, h6 {
      color: #0f172a;
      line-height: 1.35;
      margin-top: 1.4em;
      margin-bottom: 0.6em;
    }
    p { margin: 0.7em 0; }
    img, svg {
      max-width: 100% !important;
      max-height: 86vh;
      height: auto !important;
      border-radius: 6px;
      display: block;
      margin: 1em auto;
    }
    pre {
      background: #1e293b;
      color: #e2e8f0;
      padding: 14px 16px;
      border-radius: 10px;
      overflow-x: auto;
      font-family: "JetBrains Mono", "Cascadia Code", Consolas, monospace;
      font-size: 0.86em;
      line-height: 1.6;
      margin: 1em 0;
    }
    code {
      font-family: "JetBrains Mono", "Cascadia Code", Consolas, monospace;
      font-size: 0.88em;
      background: rgba(15, 23, 42, 0.06);
      padding: 0.12em 0.35em;
      border-radius: 4px;
    }
    pre code {
      background: transparent;
      padding: 0;
      color: inherit;
    }
    blockquote {
      margin: 1em 0;
      padding: 0.6em 1em;
      border-left: 3px solid #d97706;
      background: rgba(245, 158, 11, 0.08);
      border-radius: 0 8px 8px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 1em 0;
      font-size: 0.92em;
    }
    th, td {
      border: 1px solid rgba(15, 23, 42, 0.14);
      padding: 6px 10px;
      text-align: left;
    }
    th { background: rgba(15, 23, 42, 0.05); font-weight: 600; }
  `;

  const bookStyles = cssParts.map((c) => `<style>${c}</style>`).join("\n");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" />${bookStyles}<style>${readerCss}</style></head><body>${parsed.body.innerHTML}</body></html>`;
}

function PdfPageItem({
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

function loadSavedPage(docId: string): number {
  try {
    const raw = localStorage.getItem(`noteforge:reader-page:${docId}`);
    const parsed = raw ? Number.parseInt(raw, 10) : 1;
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
  } catch {
    return 1;
  }
}

export interface ReaderBookmark {
  page: number;
  createdAt: string;
}

interface ReaderFindHit {
  page: number;
  /** 0-based occurrence of the query within that page (for in-page highlight). */
  occurrence: number;
  snippet: string;
}

function bookmarkStorageKey(docId: string): string {
  return `noteforge:bookmarks:${docId}`;
}

function loadBookmarks(docId: string): ReaderBookmark[] {
  try {
    const raw = localStorage.getItem(bookmarkStorageKey(docId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is { page: number; createdAt?: string } => {
        return Boolean(item) && typeof (item as { page?: unknown }).page === "number";
      })
      .map((item) => ({ page: Math.max(1, Math.floor(item.page)), createdAt: item.createdAt ?? "" }))
      .sort((a, b) => a.page - b.page);
  } catch {
    return [];
  }
}

function saveBookmarks(docId: string, list: ReaderBookmark[]): void {
  try {
    localStorage.setItem(bookmarkStorageKey(docId), JSON.stringify(list));
  } catch {
    // localStorage 不可用时书签只在本次会话内有效
  }
}

/** 协同侧栏「闪卡」页签的沉浸复习评分按钮样式（与 FlashcardPanel 同一套 FSRS 四档配色）。 */
const SIDE_REVIEW_RATINGS: Array<{
  rating: 1 | 2 | 3 | 4;
  label: string;
  className: string;
}> = [
  {
    rating: 1,
    label: "重来",
    className:
      "border-vermilion-500/30 bg-vermilion-500/[0.08] text-vermilion-600 hover:bg-vermilion-500/[0.16]",
  },
  {
    rating: 2,
    label: "困难",
    className:
      "border-amber-500/30 bg-amber-400/[0.12] text-amber-600 hover:bg-amber-400/[0.22]",
  },
  {
    rating: 3,
    label: "良好",
    className:
      "border-sky-600/20 bg-sky-500/[0.08] text-sky-700 hover:bg-sky-500/[0.16]",
  },
  {
    rating: 4,
    label: "简单",
    className:
      "border-emerald-600/20 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.16]",
  },
];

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
  const [textSelectable] = useState(() => isSelectableTextDocument(document));
  const [penOnly] = useState(() => androidEnv && !textSelectable && initialTool !== "select");
  const [inkEnabled, setInkEnabled] = useState(() =>
    penOnly ? true : initialTool ? initialTool === "ink" : defaultInkModeForDocument(document),
  );
  // One-time usage hint shown when the reader was opened from the shelf's
  // 「划词 · 查找」 corner button, or when an Android text document starts in 划词.
  const [selectHintOpen, setSelectHintOpen] = useState(
    !penOnly && (initialTool === "select" || (androidEnv && textSelectable)),
  );
  // Region screenshot -> image_crop excerpt + insert into the side note.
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
    setSelectedText("");
    selectionSnapshotRef.current = null;
  };
  const enterInkMode = () => {
    setInkEnabled(true);
    setClipMode(false);
    setSelectedText("");
    selectionSnapshotRef.current = null;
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
  const [pdfToolMode, setPdfToolMode] = useState<DrawMode>("pen");
  const [inkRailHost, setInkRailHost] = useState<HTMLDivElement | null>(null);
  const [pdfToolColor, setPdfToolColor] = useState<string>("#142238");
  const [pdfToolWidth, setPdfToolWidth] = useState<LineWidth>(4);
  // Real measured scroll-container width so PDFs never fall back to a stale 820px guess.
  const [containerWidth, setContainerWidth] = useState(0);

  // Side-by-side live typing note pane inside the reader (升级为「协同侧栏」：笔记 | AI 助教 | 闪卡).
  const [notePaneOpen, setNotePaneOpen] = useState(false);
  const [sidePaneTab, setSidePaneTab] = useState<"notes" | "ai" | "flashcards">("notes");
  const [courseNotes, setCourseNotes] = useState<Note[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteStatus, setNoteStatus] = useState<string | null>(null);
  const [notePreview, setNotePreview] = useState(false);
  // AI 助教：从划词条 / 当前页带入提问，自动切到 AI 页签
  const [aiPromptSeed, setAiPromptSeed] = useState<{ text: string; nonce: number } | null>(null);
  // 闪卡页签：快捷新建（自动绑定当前文档页码）+ 侧栏内沉浸复习
  const [fcFormOpen, setFcFormOpen] = useState(false);
  const [fcFront, setFcFront] = useState("");
  const [fcBack, setFcBack] = useState("");
  const [fcSaving, setFcSaving] = useState(false);
  const [fcNotice, setFcNotice] = useState<string | null>(null);
  const [fcReviewOpen, setFcReviewOpen] = useState(false);
  const [fcReviewQueue, setFcReviewQueue] = useState<string[]>([]);
  const [fcReviewIndex, setFcReviewIndex] = useState(0);
  const [fcReviewFlipped, setFcReviewFlipped] = useState(false);
  const [fcReviewBusy, setFcReviewBusy] = useState(false);

  useEffect(() => {
    if (!notePaneOpen) return;
    let cancelled = false;
    api
      .listNotes(document.courseId)
      .then((list) => {
        if (cancelled) return;
        setCourseNotes(list);
      })
      .catch(() => {
        // 接口不可用时退回 App 透传的笔记列表
        if (cancelled) return;
        if (notesProp) {
          setCourseNotes(notesProp.filter((note) => note.courseId === document.courseId));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [notePaneOpen, document.courseId, notesProp]);

  const handleNewSideNote = () => {
    setActiveNoteId(null);
    setNoteTitle(`${document.title.slice(0, 28)} · p.${pageNumber} 笔记`);
    setNoteContent("");
    setNoteStatus(null);
    setNotePreview(false);
  };

  const handleSelectSideNote = (noteId: string) => {
    if (!noteId) {
      handleNewSideNote();
      return;
    }
    const found = courseNotes.find((n) => n.id === noteId);
    if (!found) return;
    setActiveNoteId(found.id);
    setNoteTitle(found.title);
    setNoteContent(found.contentMd);
    setNoteStatus(null);
    // Notes that already contain images open straight in rendered preview so the
    // screenshot is visible instead of raw `![...](noteforge-clip://...)` text.
    setNotePreview(/!\[[^\]]*\]\([^)]+\)/.test(found.contentMd));
  };

  const handleSaveSideNote = async () => {
    if (noteSaving) return;
    setNoteSaving(true);
    setNoteStatus(null);
    try {
      const status = await persistSideNote(noteTitle, noteContent, activeNoteId, pageNumber);
      setNoteStatus(status);
    } catch (err) {
      setNoteStatus(`保存失败：${errorDetail(err)}`);
    } finally {
      setNoteSaving(false);
    }
  };

  const persistSideNote = async (
    titleInput: string,
    contentInput: string,
    activeId: string | null,
    fallbackPage: number,
  ): Promise<string> => {
    const title =
      titleInput.trim() || `${document.title.slice(0, 28)} · p.${fallbackPage} 笔记`;
    if (activeId) {
      const updated = await api.updateNote({
        id: activeId,
        title,
        contentMd: contentInput,
      });
      setCourseNotes((prev) =>
        prev.some((n) => n.id === updated.id)
          ? prev.map((n) => (n.id === updated.id ? updated : n))
          : [updated, ...prev],
      );
      setActiveNoteId(updated.id);
      setNoteTitle(updated.title);
      setNoteContent(updated.contentMd);
      onDataChanged?.();
      return "已保存";
    }
    const created = await api.createNote({
      courseId: document.courseId,
      title,
      contentMd: contentInput,
      noteType: "note",
      documentId: document.id,
    });
    setActiveNoteId(created.id);
    setNoteTitle(created.title);
    setNoteContent(created.contentMd);
    setCourseNotes((prev) => [created, ...prev]);
    onDataChanged?.();
    return "已新建并保存";
  };

  // ---- 协同侧栏：AI 助教 / 闪卡 -------------------------------------------
  const courseFlashcards = useMemo(
    () => flashcards.filter((card) => card.courseId === document.courseId),
    [flashcards, document.courseId],
  );
  const docSourceLink = `[[doc:${document.id}#${pageNumber}]]`;
  const fcReviewCard =
    fcReviewOpen && fcReviewIndex < fcReviewQueue.length
      ? courseFlashcards.find((card) => card.id === fcReviewQueue[fcReviewIndex]) ?? null
      : null;

  const openSidePaneTab = (tab: "notes" | "ai" | "flashcards") => {
    setSidePaneTab(tab);
    setNotePaneOpen(true);
    if (tab === "notes" && !activeNoteId && !noteTitle.trim()) {
      setNoteTitle(`${document.title.slice(0, 28)} · p.${pageNumber} 笔记`);
    }
  };

  const openAiWithPrompt = (text: string) => {
    setAiPromptSeed((prev) => ({ text, nonce: (prev?.nonce ?? 0) + 1 }));
    openSidePaneTab("ai");
  };

  const askAiAboutSelection = () => {
    const text = selectedText.trim();
    if (!text) return;
    const snap = selectionSnapshotRef.current;
    const page = snap && snap.text === text ? snap.pageNumber : pageNumber;
    openAiWithPrompt(
      `我在阅读《${document.title}》第 ${page} 页时选中了下面这段内容，请结合上下文帮我讲解：\n「${text}」`,
    );
    setSelectedText("");
    selectionSnapshotRef.current = null;
    setQuickLookupOpen(false);
    setSelectionMistakeOpen(false);
    setVocabOpen(false);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
  };

  const handleSideAiSaveNote = async (courseId: string, title: string, contentMd: string) => {
    try {
      const ok = onSaveAsNote
        ? await onSaveAsNote(courseId, title, contentMd)
        : Boolean(await api.createNote({ courseId, title, contentMd, noteType: "summary" }));
      if (ok) {
        void api
          .listNotes(document.courseId)
          .then((list) => setCourseNotes(list))
          .catch(() => {});
        onDataChanged?.();
      }
      return ok;
    } catch (err) {
      onToast?.("error", `保存笔记失败：${errorDetail(err)}`);
      return false;
    }
  };

  const handleSideAiSaveFlashcard = async (courseId: string, frontMd: string, backMd: string) => {
    if (onSaveAsFlashcard) {
      const ok = await onSaveAsFlashcard(courseId, frontMd, backMd);
      if (ok) onDataChanged?.();
      return ok;
    }
    if (onCreateFlashcard) {
      const ok = await onCreateFlashcard({ courseId, frontMd, backMd, sourceType: "qa" });
      if (ok) onDataChanged?.();
      return ok;
    }
    return false;
  };

  const handleSaveQuickFlashcard = async () => {
    const front = fcFront.trim();
    const backRaw = fcBack.trim();
    if (!front || !backRaw || fcSaving) return;
    if (!onCreateFlashcard) {
      setFcNotice("当前环境不支持新建闪卡");
      return;
    }
    setFcSaving(true);
    setFcNotice(null);
    try {
      const backMd = backRaw.includes(docSourceLink) ? backRaw : `${backRaw}\n\n${docSourceLink}`;
      const ok = await onCreateFlashcard({
        courseId: document.courseId,
        frontMd: front,
        backMd,
        sourceType: "manual",
      });
      if (ok) {
        setFcFront("");
        setFcBack("");
        setFcFormOpen(false);
        setFcNotice("已新建闪卡，并绑定当前文档页码");
        onDataChanged?.();
      } else {
        setFcNotice("新建闪卡失败");
      }
    } catch (err) {
      setFcNotice(`新建闪卡失败：${errorDetail(err)}`);
    } finally {
      setFcSaving(false);
    }
  };

  const startSideFlashcardReview = () => {
    const due = courseFlashcards.filter(
      (card) => !card.due || new Date(card.due).getTime() <= Date.now(),
    );
    const pool = due.length > 0 ? due : courseFlashcards;
    if (pool.length === 0) return;
    setFcReviewQueue(pool.map((card) => card.id));
    setFcReviewIndex(0);
    setFcReviewFlipped(false);
    setFcReviewOpen(true);
  };

  const rateSideFlashcard = async (rating: 1 | 2 | 3 | 4) => {
    if (!fcReviewCard || fcReviewBusy || !onReviewFlashcard) return;
    setFcReviewBusy(true);
    try {
      const ok = await onReviewFlashcard({ id: fcReviewCard.id, rating });
      if (ok) {
        setFcReviewIndex((idx) => idx + 1);
        setFcReviewFlipped(false);
        onDataChanged?.();
      }
    } finally {
      setFcReviewBusy(false);
    }
  };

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
  const [selectedText, setSelectedText] = useState("");
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const [savingSelection, setSavingSelection] = useState(false);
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
  const selectionSnapshotRef = useRef<{
    text: string;
    pageNumber: number;
    rects: ClipRect[];
    /** Sentence that wraps the selection — the 生词本 example sentence. */
    context: string;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  const isScratch = document.filePath.startsWith("scratch://");
  const isPdf =
    document.fileType === "pdf" || /\.pdf$/i.test(document.filePath);
  const isEpub =
    document.fileType === "epub" || /\.epub$/i.test(document.filePath);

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
      localStorage.setItem(`noteforge:reader-page:${document.id}`, String(pageNumber));
    } catch {
      // ignore storage quota errors
    }
  }, [document.id, pageNumber, totalPages, loading]);

  // Horizontal position is intentionally NOT re-centered when the PDF fits the viewport
  // width (zoom <= 1.01). The old effect that forced scrollLeft back to 0 on every zoom /
  // resize / pane toggle snapped the page to center after the user parked it sideways.
  // Re-centering now only happens through the explicit "重置缩放 / 适应宽度" action.

  // Record which page (and how far into it) sits at the top of the viewport right now.
  const capturePdfAnchor = useCallback(() => {
    const el = containerRef.current;
    if (!el || !pdfDocRef.current) return;
    const scRect = el.getBoundingClientRect();
    const pages = el.querySelectorAll<HTMLElement>('[id^="nf-pdf-page-"]');
    if (pages.length === 0) return;
    const viewportTop = el.scrollTop;
    let bestPage = 1;
    let bestRatio = 0;
    for (const pageEl of pages) {
      const rect = pageEl.getBoundingClientRect();
      if (rect.height <= 0) continue;
      const top = rect.top - scRect.top + el.scrollTop;
      if (top <= viewportTop + 4) {
        bestPage = Number(pageEl.id.replace("nf-pdf-page-", "")) || 1;
        bestRatio = (viewportTop - top) / rect.height;
      } else {
        break;
      }
    }
    anchorRef.current = { page: bestPage, ratio: bestRatio };
  }, []);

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
  useEffect(() => {
    const measure = () => {
      const w = containerRef.current?.clientWidth ?? 0;
      if (w > 0) {
        setContainerWidth((prev) => (Math.abs(prev - w) > 2 ? w : prev));
      }
    };
    measure();
    const raf = window.requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    const el = containerRef.current;
    const ro =
      typeof ResizeObserver !== "undefined" && el
        ? new ResizeObserver(() => measure())
        : null;
    if (ro && el) ro.observe(el);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", measure);
      ro?.disconnect();
    };
  }, [loading, notePaneOpen, inkEnabled, embedded]);
  useEffect(() => {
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

  const handleUndoLast = async (id: string) => {
    await api.deleteAnnotation(id);
    setAnnotations((prev) => prev.filter((item) => item.id !== id));
  };

  // 文字高亮批注：点击高亮角标即可移除，不再「划上去就删不掉」。
  const handleRemoveHighlight = async (id: string) => {
    try {
      await api.deleteAnnotation(id);
      setAnnotations((prev) => prev.filter((item) => item.id !== id));
      onToast?.("success", "已移除高亮批注");
    } catch (err) {
      setError(errorDetail(err));
      onToast?.("error", `移除高亮失败：${errorDetail(err)}`);
    }
  };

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
    const text = sel.toString().trim();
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
      const block = selectionContextBlock(anchorEl, text.length + 40);
      if (block.contains(range.startContainer) && block.contains(range.endContainer)) {
        const pre = window.document.createRange();
        pre.selectNodeContents(block);
        pre.setEnd(range.startContainer, range.startOffset);
        const start = pre.toString().length;
        context = sliceSentenceAt(block.textContent ?? "", start, start + text.length);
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
      const draft = buildMistakeNoteDraft({
        stemMd: selectedText.trim(),
        docLink: `doc:${document.id}#${targetPage}`,
        reason: selectionMistakeReason,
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
        `已收入错题本（错因：${selectionMistakeReason}，原文 P.${targetPage}）`,
      );
      onDataChanged?.();
      onToast?.("success", `已收入错题本（错因：${selectionMistakeReason}）`);
    } catch (err) {
      const message = errorDetail(err);
      setError(`收入错题本失败：${message}`);
      onToast?.("error", `收入错题本失败：${message}`);
    } finally {
      setSelectionMistakeSaving(false);
    }
  };

  // ---- 生词本: selected word → SRS card (front = word, back = 音标/语境释义/例句) ----
  const [vocabOpen, setVocabOpen] = useState(false);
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
  const [quickLookupOpen, setQuickLookupOpen] = useState(false);
  const [quickLookupLoading, setQuickLookupLoading] = useState(false);
  const [quickLookupError, setQuickLookupError] = useState<string | null>(null);
  const [quickLookupResult, setQuickLookupResult] = useState<WordLookupResult | null>(null);
  const [quickTranslation, setQuickTranslation] = useState("");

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

  const quickLookupMode = isSingleEnglishWord(selectedText)
    ? "word"
    : looksEnglishText(selectedText)
      ? "translate"
      : null;

  const closeQuickLookup = () => {
    setQuickLookupOpen(false);
    setQuickLookupError(null);
  };

  const runQuickLookup = async () => {
    const text = selectedText.trim();
    if (!text || !quickLookupMode || quickLookupLoading) return;
    setQuickLookupOpen(true);
    setQuickLookupLoading(true);
    setQuickLookupError(null);
    setQuickLookupResult(null);
    setQuickTranslation("");
    const providers: LookupProviders = {
      lookupOnline: (word) => api.lookupWordOnline(word),
      listAiProviders: () => api.listAiProviders(),
      aiChat: (providerId, messages, temperature) =>
        api.aiChatCompletion(providerId, messages, temperature),
    };
    try {
      if (quickLookupMode === "word") {
        const snap = selectionSnapshotRef.current;
        const context = snap && snap.text === text ? snap.context : "";
        let cards: Awaited<ReturnType<typeof api.listFlashcards>> = [];
        try {
          cards = await api.listFlashcards(null, false);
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
        .listFlashcards(null, false)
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
      const reason = clipMistakeReason || MISTAKE_REASONS[0];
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
      setSelectionNotice(
        `已收入错题本：第 ${pageNum} 页截图 + 1 张重刷闪卡（错因：${reason}）`,
      );
      onDataChanged?.();
      onToast?.(
        "success",
        `已收入错题本（错因：${reason}），并生成 1 张重刷闪卡`,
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
      setSelectionNotice(`已把第 ${pageNum} 页（含手写批注的整页截图）交给 Harness，待整理队列 +1（不写入摘录）`);
      onDataChanged?.();
      onHarnessChanged?.();
      onToast?.(
        "success",
        "已交给 Harness：页面截图进入待整理队列（不写入摘录），在 Harness 里说「帮我整理待整理任务」即可",
      );
    } catch (err) {
      const message = errorDetail(err);
      setError(`交给 Harness 失败：${message}`);
      onToast?.("error", `交给 Harness 失败：${message}`);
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
      setSelectionNotice(`已把第 ${pageNum} 页的区域截图交给 Harness，待整理队列 +1（不写入摘录）`);
      onDataChanged?.();
      onHarnessChanged?.();
      onToast?.(
        "success",
        "已交给 Harness：区域截图进入待整理队列（不写入摘录），在 Harness 里说「帮我整理待整理任务」即可",
      );
    } catch (err) {
      const message = errorDetail(err);
      setError(`交给 Harness 失败：${message}`);
      onToast?.("error", `交给 Harness 失败：${message}`);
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

  return (
    <div
      className={
        embedded
          ? "flex min-h-[560px] max-h-[calc(100dvh-140px)] flex-col overflow-hidden rounded-2xl border border-ink-900/15 bg-paper-100 shadow-card"
          : "fixed inset-0 z-40 flex flex-col bg-paper-100"
      }
    >
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-ink-900/10 bg-paper-50 px-2.5 py-0.5 sm:px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            data-testid="reader-back-btn"
            onClick={onClose}
            aria-label="返回书架"
            title="返回书架"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-ink-700 transition hover:bg-ink-900/[0.06]"
          >
            <ChevronDownIcon className="h-4 w-4 rotate-90" />
          </button>
          <h3 className="truncate font-display text-sm font-bold text-ink-900">
            {document.title}
          </h3>
        </div>

        <div
          className={
            embedded
              ? "flex min-w-0 flex-wrap items-center justify-end gap-1.5"
              : "flex min-w-0 shrink-0 basis-full flex-wrap items-center gap-1.5 lg:basis-auto"
          }
        >
          <div className="inline-flex h-10 items-center gap-0.5 rounded-xl border border-ink-900/15 bg-paper-50 px-1 text-xs">
            <button
              type="button"
              disabled={zoom <= 0.5}
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              className="nf-compact-btn inline-flex h-9 min-w-[32px] items-center justify-center px-1.5 font-semibold text-ink-700 disabled:opacity-40"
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
              className="nf-compact-btn inline-flex h-9 items-center justify-center px-1.5 font-mono text-meta text-ink-600"
              title="重置缩放"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              disabled={zoom >= 2.5}
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
              className="nf-compact-btn inline-flex h-9 min-w-[32px] items-center justify-center px-1.5 font-semibold text-ink-700 disabled:opacity-40"
              title="放大"
            >
              +
            </button>
          </div>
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
            className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-meta font-semibold transition ${
              findOpen
                ? "border-amber-500/40 bg-amber-400/25 text-amber-900"
                : "border-ink-900/15 bg-paper-50 text-ink-700 hover:bg-ink-900/[0.04]"
            }`}
          >
            <SearchIcon className="h-4 w-4" />
            <span className={embedded ? "hidden" : "hidden lg:inline"}>查找</span>
          </button>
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
            className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-meta font-semibold transition ${
              bookmarksOpen
                ? "border-amber-500/40 bg-amber-400/25 text-amber-900"
                : "border-ink-900/15 bg-paper-50 text-ink-700 hover:bg-ink-900/[0.04]"
            }`}
          >
            <LayersIcon className="h-4 w-4" />
            <span className={embedded ? "hidden" : "hidden lg:inline"}>
              书签{bookmarks.length > 0 ? ` ${bookmarks.length}` : ""}
            </span>
          </button>

          {totalPages > 1 && (
            <div className="inline-flex h-10 items-center gap-1 rounded-xl border border-ink-900/15 bg-paper-50 px-2 text-xs">
              <button
                type="button"
                disabled={pageNumber <= 1}
                onClick={() => jumpToPage(pageNumber - 1)}
                className="nf-compact-btn inline-flex h-9 items-center justify-center px-2 font-semibold text-ink-700 disabled:opacity-40"
                title="上一页 (←)"
                aria-label="上一页"
              >
                <span className={embedded ? "hidden" : "hidden text-xs lg:inline"}>上一页</span>
                <ChevronDownIcon className={`h-4 w-4 rotate-90 ${embedded ? "inline" : "lg:hidden"}`} />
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
                className="nf-compact-input h-9 w-11 rounded-lg border border-ink-900/10 bg-paper-50 px-1 py-0 text-center font-mono text-meta text-ink-800"
              />
              <span className="font-mono text-meta text-ink-400">/ {totalPages}</span>
              <button
                type="button"
                disabled={pageNumber >= totalPages}
                onClick={() => jumpToPage(pageNumber + 1)}
                className="nf-compact-btn inline-flex h-9 items-center justify-center px-2 font-semibold text-ink-700 disabled:opacity-40"
                title="下一页 (→)"
                aria-label="下一页"
              >
                <span className={embedded ? "hidden" : "hidden text-xs lg:inline"}>下一页</span>
                <ChevronDownIcon className={`h-4 w-4 -rotate-90 ${embedded ? "inline" : "lg:hidden"}`} />
              </button>
            </div>
          )}

          {!isEpub && !penOnly && (
            <div
              role="group"
              aria-label="阅读交互模式"
              className="inline-flex min-h-10 items-center rounded-xl border border-ink-900/15 bg-paper-50 p-0.5 text-xs"
            >
              <button
                type="button"
                aria-pressed={!inkEnabled}
                onClick={() => enterSelectMode()}
                className={`inline-flex h-9 items-center justify-center gap-1 rounded-[10px] px-3 font-semibold transition ${
                  !inkEnabled
                    ? "bg-ocean-500/15 text-ocean-700 shadow-sm"
                    : "text-ink-500 hover:text-ink-800"
                }`}
                title="拖拽选中 PDF 文字，然后高亮或存为摘录"
              >
                划词
              </button>
              <button
                type="button"
                aria-pressed={inkEnabled}
                onClick={() => enterInkMode()}
                className={`inline-flex h-9 items-center justify-center gap-1 rounded-[10px] px-3 font-semibold transition ${
                  inkEnabled
                    ? "bg-amber-400/25 text-amber-800 shadow-sm"
                    : "text-ink-500 hover:text-ink-800"
                }`}
                title="在页面上用鼠标或触控笔手写批注"
              >
                <PenLineIcon className="h-4 w-4" />
                手写
              </button>
            </div>
          )}

          {canClip && (
            <button
              type="button"
              disabled={clipSaving}
              onClick={() => {
                if (clipMode) setClipMode(false);
                else enterClipMode();
              }}
              title="截图记笔记：点此拖拽框选（存为图片摘录 + 插入笔记），或长按页面 / Ctrl+Shift+S 进入；只存档为摘录，不会发给 Harness"
              aria-label={clipSaving ? "保存截图…" : clipMode ? "退出截图" : "截图记笔记"}
              className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition disabled:opacity-50 ${
                embedded ? "w-10 px-0" : "w-10 px-0 lg:w-auto lg:px-3"
              } ${
                clipMode
                  ? "border-amber-500/60 bg-amber-400/30 text-amber-900"
                  : "border-ink-900/15 bg-paper-50 text-ink-700 hover:bg-ink-900/[0.04]"
              }`}
            >
              {clipSaving ? (
                <LoaderIcon className="h-4 w-4 animate-spin" />
              ) : (
                <CameraIcon className="h-4 w-4" />
              )}
              <span className={embedded ? "hidden" : "hidden lg:inline"}>{clipSaving ? "保存截图…" : clipMode ? "退出截图" : "截图记笔记"}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="reader-send-harness"
            disabled={harnessSending}
            onClick={() => void sendPageToHarness(pageNumber)}
            title="交给 Harness 整理：把当前页（含手写批注的整页截图与文字）放进待整理队列，由电脑上的 WorkBuddy / DeepSeek Harness 解题并写回笔记与闪卡；仅作为 Harness 任务截图，不写入你的摘录"
            aria-label={harnessSending ? "发送中…" : "交给 Harness"}
            className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-emerald-600/30 bg-emerald-500/10 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-500/20 disabled:opacity-50 ${
              embedded ? "w-10 px-0" : "w-10 px-0 lg:w-auto lg:px-3"
            }`}
          >
            {harnessSending ? (
              <LoaderIcon className="h-4 w-4 animate-spin" />
            ) : (
              <SparkleIcon className="h-4 w-4" />
            )}
            <span className={embedded ? "hidden" : "hidden lg:inline"}>{harnessSending ? "发送中…" : "交给 Harness"}</span>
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
              className={`inline-flex h-10 w-10 items-center justify-center gap-1.5 rounded-xl border px-0 text-xs font-semibold transition lg:w-auto lg:px-3 ${
                notePaneOpen
                  ? "border-ink-900 bg-ink-900 text-paper-50"
                  : "border-ink-900/15 bg-paper-50 text-ink-700 hover:bg-ink-900/[0.04]"
              }`}
              title="在右侧打开协同侧栏：笔记 / AI 助教 / 闪卡"
              aria-label={notePaneOpen ? "收起分屏" : "协同分屏"}
              aria-pressed={notePaneOpen}
            >
              <LayersIcon className="h-4 w-4" />
              <span className="hidden lg:inline">{notePaneOpen ? "收起分屏" : "协同分屏"}</span>
            </button>
          )}
        </div>
      </div>

      {selectHintOpen && !inkEnabled && !isEpub && (
        <div
          data-testid="reader-select-hint"
          className="mx-2 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ocean-500/30 bg-ocean-500/10 px-3 py-2 text-xs text-ocean-900"
        >
          <span className="min-w-0 flex-1">
            划词模式：长按或拖选页面里的文字，就能「高亮标注」「存为摘录」「加入生词本」「收错题」或「问 AI」；「查找」搜全书关键词，「手写」切到笔迹批注。
          </span>
          <button
            type="button"
            onClick={() => setSelectHintOpen(false)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-ocean-500/30 bg-paper-50/80 px-2 py-1 text-meta font-semibold text-ocean-800 hover:bg-paper-50"
          >
            <XIcon className="h-3.5 w-3.5" />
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
          {clipMode && (
            <div className="pointer-events-auto flex max-h-[45vh] w-full max-w-4xl flex-wrap items-center justify-between gap-2 overflow-y-auto rounded-xl border border-amber-500/30 bg-paper-50/95 px-3 py-2 text-xs text-amber-900 shadow-lg backdrop-blur-md">
              <span className="min-w-0 flex-1">
                {clipTarget === "harness"
                  ? "框选发给 Harness：拖拽框选区域（只作为 Harness 任务截图，不写入摘录；长按页面或 Ctrl+Shift+S 也可进入；按 Esc 取消）"
                  : clipTarget === "mistake"
                    ? "收入错题本：拖拽框选题目区域（自动创建错题笔记 + 1 张重刷闪卡，并附原文页码回跳；按 Esc 取消）"
                    : "截图记笔记：拖拽框选区域（存为图片摘录并插入笔记；长按页面或 Ctrl+Shift+S 也可进入；按 Esc 取消）"}
              </span>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <div
                  role="group"
                  aria-label="截图去向"
                  className="inline-flex items-center rounded-lg border border-amber-600/30 bg-paper-50/70 p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={clipTarget === "note"}
                    data-testid="clip-target-note"
                    onClick={() => setClipTarget("note")}
                    title="截图记笔记：保存为图片摘录 + 插入笔记"
                    className={`nf-compact-btn rounded-md px-2 py-1 text-meta font-semibold transition ${
                      clipTarget === "note"
                        ? "bg-amber-500/35 text-amber-900"
                        : "text-amber-800/70 hover:text-amber-900"
                    }`}
                  >
                    截图记笔记
                  </button>
                  <button
                    type="button"
                    aria-pressed={clipTarget === "harness"}
                    data-testid="clip-target-harness"
                    onClick={() => setClipTarget("harness")}
                    title="交给 Harness：只创建待整理任务截图，不写入摘录"
                    className={`nf-compact-btn rounded-md px-2 py-1 text-meta font-semibold transition ${
                      clipTarget === "harness"
                        ? "bg-emerald-500/30 text-emerald-900"
                        : "text-amber-800/70 hover:text-amber-900"
                    }`}
                  >
                    交给 Harness
                  </button>
                  <button
                    type="button"
                    aria-pressed={clipTarget === "mistake"}
                    data-testid="clip-target-mistake"
                    onClick={() => setClipTarget("mistake")}
                    title="收入错题本：创建错题笔记（截图 + OCR + 原文回跳）并自动建 1 张重刷闪卡"
                    className={`nf-compact-btn rounded-md px-2 py-1 text-meta font-semibold transition ${
                      clipTarget === "mistake"
                        ? "bg-vermilion-500/25 text-vermilion-700"
                        : "text-amber-800/70 hover:text-amber-900"
                    }`}
                  >
                    收入错题本
                  </button>
                </div>
                {clipTarget === "mistake" && (
                  <label className="inline-flex items-center gap-1 text-meta font-semibold text-amber-900">
                    <span className="hidden sm:inline">错因</span>
                    <select
                      data-testid="clip-mistake-reason"
                      aria-label="错题错因"
                      value={clipMistakeReason}
                      onChange={(event) => setClipMistakeReason(event.target.value)}
                      className="min-h-[28px] rounded-md border border-amber-600/30 bg-paper-50/80 px-1.5 py-0.5 text-meta font-semibold text-amber-900"
                    >
                      {MISTAKE_REASONS.map((reason) => (
                        <option key={reason} value={reason}>
                          {reason}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button
                  type="button"
                  disabled={clipSaving || (clipTarget === "harness" && harnessSending)}
                  onClick={() => {
                    if (clipTarget === "harness") {
                      void sendClipRegionToHarness(pageNumber, { x: 0, y: 0, w: 1, h: 1 });
                    } else if (clipTarget === "mistake") {
                      void captureClipAsMistake(pageNumber, { x: 0, y: 0, w: 1, h: 1 });
                    } else {
                      void captureClipRegion(pageNumber, { x: 0, y: 0, w: 1, h: 1 });
                    }
                  }}
                  className="nf-compact-btn inline-flex items-center gap-1 rounded-lg border border-amber-600/35 bg-paper-50/70 px-2.5 py-1 text-meta font-semibold text-amber-900 hover:bg-paper-50 disabled:opacity-50"
                >
                  {clipTarget === "harness" ? (
                    <SparkleIcon className="h-4 w-4" />
                  ) : (
                    <CameraIcon className="h-4 w-4" />
                  )}
                  {clipTarget === "harness"
                    ? "整页交给 Harness"
                    : clipTarget === "mistake"
                      ? "整页收入错题本"
                      : "整页截图"}
                </button>
                <button
                  type="button"
                  onClick={() => setClipMode(false)}
                  className="nf-compact-btn inline-flex items-center gap-1 rounded-lg border border-amber-600/25 bg-amber-400/20 px-2.5 py-1 text-meta font-semibold text-amber-900 hover:bg-amber-400/35"
                >
                  <XIcon className="h-4 w-4" />
                  取消
                </button>
              </div>
            </div>
          )}

          {error && (
            <p className="pointer-events-auto w-full max-w-4xl rounded-xl border border-vermilion-500/25 bg-paper-50/95 px-3 py-2 text-xs text-vermilion-700 shadow-lg backdrop-blur-md">
              {error}
            </p>
          )}

          {(findOpen || bookmarksOpen) && (
            <div
              className={`pointer-events-auto max-h-[45vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-ink-900/15 bg-paper-50/95 p-3 text-xs shadow-lg backdrop-blur-md ${
                findOpen ? "max-w-3xl" : ""
              }`}
            >
          {findOpen && (
            <div data-testid="reader-find-panel">
              <form
                className="flex flex-wrap items-center gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void runFind();
                }}
              >
                <input
                  value={findQuery}
                  onChange={(event) => setFindQuery(event.target.value)}
                  placeholder="在本文档里查找…"
                  aria-label="页内查找"
                  data-testid="reader-find-input"
                  className="min-h-[32px] w-44 rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                />
                <button
                  type="submit"
                  disabled={findBusy || loading || findQuery.trim().length === 0}
                  data-testid="reader-find-submit"
                  className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-50"
                >
                  {findBusy ? "查找中…" : "查找"}
                </button>
                {findBusy && findProgress && findProgress.total > 0 && (
                  <span data-testid="reader-find-progress" className="text-meta text-ink-500">
                    已扫描 {findProgress.scanned}/{findProgress.total} 页
                  </span>
                )}
                {findResults.length > 0 && (
                  <>
                    <span data-testid="reader-find-count" className="text-meta text-ink-500">
                      共 {findResults.length} 处 · 第 {findIndex + 1} 处
                    </span>
                    <button
                      type="button"
                      data-testid="reader-find-prev"
                      onClick={() => stepFind(-1)}
                      className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                    >
                      上一处
                    </button>
                    <button
                      type="button"
                      data-testid="reader-find-next"
                      onClick={() => stepFind(1)}
                      className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                    >
                      下一处
                    </button>
                  </>
                )}
                {findDone && findResults.length === 0 && (
                  <span data-testid="reader-find-empty" className="text-meta text-ink-400">
                    没有找到「{findQuery.trim()}」
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setFindOpen(false);
                    setFindFocus(null);
                  }}
                  className="ml-auto text-meta text-ink-400 hover:text-ink-700"
                >
                  收起
                </button>
              </form>
              {findResults.length > 0 && (
                <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto" data-testid="reader-find-list">
                  {findResults.slice(0, 60).map((hit, idx) => (
                    <li key={`${hit.page}-${idx}`}>
                      <button
                        type="button"
                        data-testid={`reader-find-hit-${hit.page}`}
                        onClick={() => jumpToFindHit(idx)}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left transition ${
                          idx === findIndex
                            ? "bg-amber-400/25 text-amber-900"
                            : "text-ink-600 hover:bg-ink-900/[0.04]"
                        }`}
                      >
                        <span className="shrink-0 font-mono text-meta text-ink-500">第 {hit.page} 页</span>
                        <span className="min-w-0 flex-1 truncate text-meta">{hit.snippet}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {bookmarksOpen && (
            <div data-testid="reader-bookmark-panel">
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <div
                  role="tablist"
                  aria-label="书签与手写页"
                  className="inline-flex items-center rounded-lg border border-ink-900/10 bg-paper-50 p-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bookmarkTab === "bookmarks"}
                    data-testid="reader-bookmark-tab-bookmarks"
                    onClick={() => setBookmarkTab("bookmarks")}
                    className={`nf-compact-btn inline-flex h-7 items-center justify-center rounded-md px-2.5 text-meta font-semibold transition ${
                      bookmarkTab === "bookmarks"
                        ? "bg-ink-900 text-paper-50 shadow-sm"
                        : "text-ink-500 hover:text-ink-800"
                    }`}
                  >
                    书签{bookmarks.length > 0 ? ` ${bookmarks.length}` : ""}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bookmarkTab === "ink"}
                    data-testid="reader-bookmark-tab-ink"
                    onClick={() => setBookmarkTab("ink")}
                    className={`nf-compact-btn inline-flex h-7 items-center justify-center rounded-md px-2.5 text-meta font-semibold transition ${
                      bookmarkTab === "ink"
                        ? "bg-ink-900 text-paper-50 shadow-sm"
                        : "text-ink-500 hover:text-ink-800"
                    }`}
                  >
                    手写页{handwritingPages.length > 0 ? ` ${handwritingPages.length}` : ""}
                  </button>
                </div>
                {bookmarkTab === "bookmarks" && (
                  <>
                    <button
                      type="button"
                      data-testid="reader-bookmark-current"
                      onClick={toggleBookmarkHere}
                      className="nf-compact-btn rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04]"
                    >
                      {bookmarks.some((item) => item.page === pageNumber)
                        ? `取消第 ${pageNumber} 页书签`
                        : `给第 ${pageNumber} 页加书签`}
                    </button>
                    <span className="text-meta text-ink-400">
                      {bookmarks.length > 0 ? `共 ${bookmarks.length} 个书签` : "还没有书签"}
                    </span>
                  </>
                )}
                {bookmarkTab === "ink" && (
                  <span className="text-meta text-ink-400">
                    {handwritingPages.length > 0
                      ? `共 ${handwritingPages.length} 页有手写 / 批注`
                      : "还没有手写页"}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setBookmarksOpen(false)}
                  className="nf-compact-btn ml-auto text-meta text-ink-400 hover:text-ink-700"
                >
                  收起
                </button>
              </div>
              {bookmarkTab === "bookmarks" && bookmarks.length > 0 && (
                <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto" data-testid="reader-bookmark-list">
                  {bookmarks.map((item) => (
                    <li key={item.page} className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`reader-bookmark-${item.page}`}
                        onClick={() => jumpToPage(item.page)}
                        className="nf-compact-btn min-h-[28px] flex-1 rounded-lg px-2 py-1 text-left text-meta text-ink-700 transition hover:bg-ink-900/[0.04]"
                      >
                        第 {item.page} 页
                      </button>
                      <button
                        type="button"
                        aria-label={`删除第 ${item.page} 页书签`}
                        onClick={() => removeBookmark(item.page)}
                        className="nf-compact-btn rounded-lg px-2 py-1 text-meta text-ink-400 hover:text-vermilion-600"
                      >
                        删除
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {bookmarkTab === "ink" && (
                handwritingPages.length > 0 ? (
                  <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto" data-testid="reader-ink-page-list">
                    {handwritingPages.map((entry) => (
                      <li key={entry.page}>
                        <button
                          type="button"
                          data-testid={`reader-ink-page-${entry.page}`}
                          onClick={() => {
                            jumpToPage(entry.page);
                            setBookmarksOpen(false);
                          }}
                          className={`nf-compact-btn flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-meta transition ${
                            entry.page === pageNumber
                              ? "bg-amber-400/25 text-amber-900"
                              : "text-ink-700 hover:bg-ink-900/[0.04]"
                          }`}
                        >
                          <span className="font-mono">第 {entry.page} 页</span>
                          <span className="text-meta text-ink-400">
                            {[entry.hasInk ? "手写笔画" : "", entry.hasAnnotation ? "批注 / 高亮" : ""]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="py-3 text-center text-meta text-ink-400" data-testid="reader-ink-page-empty">
                    还没有手写页面：切到「手写」用笔或荧光笔在页面上批注后，会在这里按页码汇总。
                  </p>
                )
              )}
            </div>
          )}
        </div>
      )}
        </div>


      {loading ? (
        <div className="flex min-h-[360px] items-center justify-center gap-2 text-xs text-ink-400">
          <LoaderIcon className="h-4 w-4 animate-spin" />
          正在解析文档…
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-row overflow-hidden">
          {/* 独立浮层承载划词操作栏与提示，避免增减 DOM 高度导致阅读器滚动区抖动。 */}
          {(selectedText || selectionNotice) && (
            <div className="pointer-events-none absolute inset-x-0 top-2 z-30 flex justify-center px-2">
              <div
                data-nf-selection-bar="true"
                className="pointer-events-auto flex max-h-[65vh] w-full max-w-4xl flex-wrap items-center justify-between gap-2 overflow-y-auto rounded-xl border border-amber-500/40 bg-paper-50/95 px-3 py-2 text-xs shadow-lift backdrop-blur-md"
              >
                <p className="min-w-0 flex-1 truncate text-ink-700">
                  {selectedText
                    ? `已选中：「${selectedText.slice(0, 60)}${selectedText.length > 60 ? "…" : ""}」`
                    : selectionNotice}
                </p>
                {selectedText && (
                  <div
                    className="flex shrink-0 items-center gap-1.5"
                    onMouseDown={(event) => event.preventDefault()}
                  >
                    <button
                      type="button"
                      disabled={savingSelection}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => void handleSaveHighlight()}
                      className="rounded-lg border border-amber-500/40 bg-amber-400/25 px-2.5 py-1 text-meta font-semibold text-amber-900 hover:bg-amber-400/35 disabled:opacity-50"
                    >
                      高亮标注
                    </button>
                    <button
                      type="button"
                      disabled={savingSelection}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => void handleSaveExcerpt()}
                      className="rounded-lg border border-ocean-500/35 bg-ocean-500/15 px-2.5 py-1 text-meta font-semibold text-ocean-800 hover:bg-ocean-500/25 disabled:opacity-50"
                    >
                      存为摘录
                    </button>
                    {!penOnly && (
                      <button
                        type="button"
                        data-testid="reader-ask-ai"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => askAiAboutSelection()}
                        title="把选中文字带入右侧协同侧栏的 AI 助教提问，无需退出阅读器"
                        className="rounded-lg border border-violet-500/35 bg-violet-600/10 px-2.5 py-1 text-meta font-semibold text-violet-700 hover:bg-violet-600/20"
                      >
                        问 AI
                      </button>
                    )}
                    {!penOnly && (
                      <button
                        type="button"
                        data-testid="reader-vocab-add"
                        disabled={vocabOpen}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => openVocabDraft()}
                        className="rounded-lg border border-ocean-700/30 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ocean-800 hover:bg-ocean-500/15 disabled:opacity-50"
                      >
                        加入生词本
                      </button>
                    )}
                    {!penOnly && (
                      <button
                        type="button"
                        data-testid="reader-selection-mistake"
                        disabled={savingSelection || selectionMistakeSaving}
                        aria-expanded={selectionMistakeOpen}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setSelectionMistakeOpen((open) => !open);
                          setVocabOpen(false);
                          closeQuickLookup();
                        }}
                        title="把选中文字收入错题本（附原文页码回跳与错因标签）"
                        className={`rounded-lg border px-2.5 py-1 text-meta font-semibold transition disabled:opacity-50 ${
                          selectionMistakeOpen
                            ? "border-vermilion-500/45 bg-vermilion-500/20 text-vermilion-700"
                            : "border-vermilion-500/30 bg-vermilion-500/10 text-vermilion-600 hover:bg-vermilion-500/20"
                        }`}
                      >
                        收错题
                      </button>
                    )}
                    {!penOnly && quickLookupMode && (
                      <button
                        type="button"
                        data-testid="reader-quick-lookup"
                        disabled={quickLookupLoading}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => void runQuickLookup()}
                        className="rounded-lg border border-ocean-700/30 bg-ocean-500/10 px-2.5 py-1 text-meta font-semibold text-ocean-800 hover:bg-ocean-500/20 disabled:opacity-50"
                      >
                        {quickLookupLoading
                          ? quickLookupMode === "word"
                            ? "查词中…"
                            : "翻译中…"
                          : quickLookupMode === "word"
                            ? "查词"
                            : "翻译"}
                      </button>
                    )}
                  </div>
                )}
                {selectedText && quickLookupOpen && !penOnly && (
                  <div
                    data-testid="reader-quick-lookup-panel"
                    className="w-full basis-full rounded-xl border border-ocean-500/25 bg-paper-50/90 p-2.5 text-meta text-ink-700"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="font-semibold text-ink-800">
                          {quickLookupMode === "word" ? "查词" : "翻译"}
                        </span>
                        {quickLookupMode === "word" && (
                          <SpeakButton
                            text={quickLookupResult?.word || selectedText.trim()}
                            lang="en-US"
                            label={`朗读单词 ${quickLookupResult?.word || selectedText.trim()}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-ink-900/10 bg-paper-50 text-ocean-700 transition hover:bg-ocean-500/10"
                          />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={closeQuickLookup}
                        className="text-meta text-ink-400 hover:text-ink-700"
                      >
                        收起
                      </button>
                    </div>
                    {quickLookupLoading && (
                      <p className="flex items-center gap-1.5 text-meta text-ink-400">
                        <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                        {quickLookupMode === "word" ? "正在查询释义…" : "正在翻译…"}
                      </p>
                    )}
                    {quickLookupError && (
                      <p className="text-meta text-vermilion-600" data-testid="reader-quick-lookup-error">
                        {quickLookupError}
                      </p>
                    )}
                    {quickLookupMode === "word" && quickLookupResult && (
                      <div data-testid="reader-quick-lookup-result">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="font-display text-base font-bold text-ink-900">
                            {quickLookupResult.word}
                          </span>
                          {quickLookupResult.phonetic && (
                            <span className="font-mono text-meta text-ink-500">
                              {quickLookupResult.phonetic}
                            </span>
                          )}
                        </div>
                        {quickLookupResult.chineseMeaning && (
                          <p className="mt-1 text-xs font-semibold text-ink-900">
                            {quickLookupResult.chineseMeaning}
                          </p>
                        )}
                        {quickLookupResult.definitions.slice(0, 3).map((def, idx) => (
                          <p key={`${def.partOfSpeech}-${idx}`} className="mt-0.5 text-meta leading-relaxed text-ink-600">
                            {def.partOfSpeech && (
                              <span className="mr-1 rounded bg-ocean-500/10 px-1 font-mono text-meta font-semibold text-ocean-700">
                                {def.partOfSpeech}
                              </span>
                            )}
                            {def.meanings.filter(Boolean).join("; ")}
                          </p>
                        ))}
                        {quickLookupResult.notice && (
                          <p className="mt-1 rounded-lg bg-amber-400/15 px-2 py-1 text-meta text-amber-900">
                            {quickLookupResult.notice}
                          </p>
                        )}
                      </div>
                    )}
                    {quickLookupMode === "translate" && quickTranslation && (
                      <p
                        className="rounded-lg border border-slate-400/20 bg-slate-400/[0.08] px-2.5 py-1.5 text-xs leading-relaxed text-slate-600"
                        data-testid="reader-quick-translation"
                      >
                        {quickTranslation}
                      </p>
                    )}
                  </div>
                )}
                {selectedText && selectionMistakeOpen && !penOnly && (
                  <div
                    data-testid="reader-mistake-panel"
                    onMouseDown={(event) => event.preventDefault()}
                    className="w-full basis-full rounded-xl border border-vermilion-500/25 bg-paper-50/90 p-2.5 text-meta text-ink-700"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink-800">
                        收入错题本 · 选择错因
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectionMistakeOpen(false)}
                        className="text-meta text-ink-400 hover:text-ink-700"
                      >
                        收起
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {MISTAKE_REASONS.map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          aria-pressed={selectionMistakeReason === reason}
                          data-testid={`reader-mistake-reason-${reason}`}
                          onClick={() => setSelectionMistakeReason(reason)}
                          className={`rounded-lg border px-2 py-1 text-meta font-semibold transition ${
                            selectionMistakeReason === reason
                              ? "border-vermilion-500/45 bg-vermilion-500/20 text-vermilion-700"
                              : "border-ink-900/10 bg-paper-50 text-ink-600 hover:bg-vermilion-500/10"
                          }`}
                        >
                          {reason}
                        </button>
                      ))}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-meta text-ink-400">
                        将附原文 P.{pageNumber} 回跳，可在「错题重刷」里遮盖解析重做
                      </span>
                      <button
                        type="button"
                        data-testid="reader-mistake-save"
                        disabled={selectionMistakeSaving}
                        onClick={() => void handleSaveSelectionMistake()}
                        className="btn-primary !px-3 !py-1.5 text-meta"
                      >
                        {selectionMistakeSaving ? "保存中…" : "收入错题本"}
                      </button>
                    </div>
                  </div>
                )}
                {selectedText && vocabOpen && !penOnly && (
                  <div
                    data-testid="reader-vocab-panel"
                    className="w-full basis-full rounded-xl border border-ocean-500/25 bg-paper-50/90 p-2.5 text-meta text-ink-700"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-ink-800">加入生词本</span>
                        {vocabWord.trim() && (
                          <SpeakButton
                            text={vocabWord.trim()}
                            label={`朗读单词 ${vocabWord.trim()}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-ink-900/10 bg-paper-50 text-ink-600 transition hover:bg-ink-900/[0.06]"
                          />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={closeVocabDraft}
                        className="text-meta text-ink-400 hover:text-ink-700"
                      >
                        收起
                      </button>
                    </div>
                    {vocabDuplicate && (
                      <p
                        data-testid="reader-vocab-duplicate"
                        className="mb-1.5 rounded-lg border border-amber-500/30 bg-amber-400/15 px-2 py-1 text-meta text-amber-900"
                      >
                        单词本里已有「{vocabWord.trim()}」，仍可再次入库补充新语境。
                      </p>
                    )}
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-0.5 block text-ink-500">词条</span>
                        <input
                          value={vocabWord}
                          onChange={(event) => setVocabWord(event.target.value)}
                          placeholder="要记的生词"
                          className="min-h-[32px] w-full rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-0.5 block text-ink-500">音标（可选）</span>
                        <input
                          value={vocabPhonetic}
                          onChange={(event) => setVocabPhonetic(event.target.value)}
                          placeholder="/ˈsɪlɪkən/"
                          className="min-h-[32px] w-full rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                        />
                      </label>
                    </div>
                    <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-0.5 block text-ink-500">语境释义（可选）</span>
                        <input
                          value={vocabMeaning}
                          onChange={(event) => setVocabMeaning(event.target.value)}
                          placeholder="只写这句话里的意思"
                          className="min-h-[32px] w-full rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-0.5 block text-ink-500">词根词缀（可选）</span>
                        <input
                          value={vocabRoots}
                          onChange={(event) => setVocabRoots(event.target.value)}
                          placeholder="sil-（硅）+ -con（含）"
                          className="min-h-[32px] w-full rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                        />
                      </label>
                    </div>
                    <label className="mt-1.5 block">
                      <span className="mb-0.5 block text-ink-500">语境例句（可编辑）</span>
                      <textarea
                        rows={2}
                        data-testid="reader-vocab-sentence"
                        value={vocabSentence}
                        onChange={(event) => setVocabSentence(event.target.value)}
                        placeholder="没抓到整句时可手填，或裁剪保留关键语境"
                        className="w-full resize-y rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta leading-relaxed text-ink-800"
                      />
                    </label>
                    <p className="mt-1 text-meta text-ink-500">
                      回跳原页：原文 · 第 {vocabPage} 页（卡片背面带 [[doc:…]] 来源链接）
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="reader-vocab-ai"
                        disabled={vocabAiBusy || vocabSaving}
                        onClick={() => void runVocabAiComplete()}
                        className="inline-flex items-center gap-1 rounded-lg border border-ocean-500/35 bg-ocean-500/15 px-2.5 py-1 text-meta font-semibold text-ocean-800 hover:bg-ocean-500/25 disabled:opacity-50"
                      >
                        <SparkleIcon className="h-3.5 w-3.5" />
                        {vocabAiBusy ? "AI 补全中…" : "AI 补全"}
                      </button>
                      <button
                        type="button"
                        data-testid="reader-vocab-save"
                        disabled={vocabSaving || vocabWord.trim().length === 0}
                        onClick={() => void handleSaveVocab()}
                        className="rounded-lg border border-amber-500/40 bg-amber-400/25 px-2.5 py-1 text-meta font-semibold text-amber-900 hover:bg-amber-400/35 disabled:opacity-50"
                      >
                        {vocabSaving ? "入库中…" : "入库"}
                      </button>
                      {vocabNotice && (
                        <span className="text-meta text-ink-500" data-testid="reader-vocab-notice">
                          {vocabNotice}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
          <div ref={setInkRailHost} className="contents" />
          {pdfDocRef.current && inkEnabled && (
            <aside
              aria-label="PDF 手写工具栏"
              className="flex w-12 shrink-0 flex-col items-center overflow-y-auto border-r border-ink-900/10 bg-paper-50 py-2.5"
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
                    className="nf-compact-btn grid h-9 w-[38px] shrink-0 place-items-center rounded-lg bg-ink-500/10 text-[10.5px] font-bold text-ink-600 ring-1 ring-ink-500/20 transition hover:bg-ink-500/15"
                  >
                    划词
                  </button>
                  <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-ink-900/10" aria-hidden="true" />
                </>
              )}
              {(
                [
                  { id: "pen", label: "钢笔", short: "笔" },
                  { id: "highlighter", label: "荧光笔", short: "荧" },
                  { id: "eraser", label: "橡皮擦", short: "擦" },
                ] as const
              ).map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  title={tool.label}
                  aria-label={tool.label}
                  aria-pressed={pdfToolMode === tool.id}
                  onClick={() => setPdfToolMode(tool.id)}
                  className={`nf-compact-btn mb-1.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[13px] font-bold transition ${
                    pdfToolMode === tool.id
                      ? "bg-ink-900 text-paper-50 shadow-sm"
                      : "text-ink-500 hover:bg-ink-900/[0.06]"
                  }`}
                >
                  {tool.short}
                </button>
              ))}
              <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-ink-900/10" aria-hidden="true" />
              {([2, 4, 8] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  title={`线宽 ${w}`}
                  aria-label={`线宽 ${w}`}
                  aria-pressed={pdfToolWidth === w}
                  onClick={() => setPdfToolWidth(w)}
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
                  onClick={() => setPdfToolColor(c)}
                  className={`nf-compact-btn mb-2.5 h-[26px] w-[26px] shrink-0 rounded-full transition ${
                    pdfToolColor === c ? "border-[3px] border-ink-900" : "border border-black/15 hover:border-ink-900/35"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </aside>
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
            onScroll={capturePdfAnchor}
            onPointerDown={handleReaderPointerDown}
            onPointerMove={handleReaderPointerMove}
            onPointerUp={handleReaderPointerUp}
            onPointerCancel={handleReaderPointerUp}
            onContextMenu={handleReaderContextMenu}
            onMouseUp={handleMouseUpSelection}
            onTouchEnd={handleMouseUpSelection}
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
              <div className="flex flex-col items-center gap-4 px-2 py-4">
                {containerWidth > 0 &&
                  Array.from({ length: totalPages }, (_, i) => i + 1).map((pNum) => {
                    const baseW = Math.max(
                      260,
                      containerWidth - (embedded ? 28 : 48),
                    );
                    return (
                      <PdfPageItem
                        key={`${document.id}-${pNum}`}
                        documentId={document.id}
                        pdf={pdfDocRef.current!}
                        pageNumber={pNum}
                        activePage={pageNumber}
                        targetWidth={baseW}
                        zoom={zoom}
                        inkEnabled={inkEnabled}
                        clipMode={clipMode}
                        clipHint={
                          clipTarget === "harness"
                            ? "拖拽框选要发给 Harness 的区域"
                            : clipTarget === "mistake"
                              ? "拖拽框选要收入错题本的区域"
                              : "拖拽框选要记入笔记的区域"
                        }
                        estimatedHeight={Math.round(baseW * (pageAspects[pNum] ?? pdfAspect))}
                        annotations={annotations}
                        readonlyStrokes={nativeInkByPage?.get(pNum)}
                        onEraseNativeStroke={handleEraseNativeStroke}
                        externalTool={{
                          mode: pdfToolMode,
                          color: pdfToolColor,
                          lineWidth: pdfToolWidth,
                        }}
                        onStrokeSaved={onPdfStrokeSaved}
                        onPageAnnotationsCleared={onPdfPageAnnotationsCleared}
                        onUndoLast={handleUndoLast}
                        onRemoveHighlight={handleRemoveHighlight}
                        onBecameVisible={handlePageBecameVisible}
                        onClipCaptured={(page, rect) => {
                          if (clipTarget === "harness") {
                            void sendClipRegionToHarness(page, rect);
                          } else if (clipTarget === "mistake") {
                            void captureClipAsMistake(page, rect);
                          } else {
                            void captureClipRegion(page, rect);
                          }
                        }}
                        onToggleEraser={() =>
                          setPdfToolMode((prev) => (prev === "eraser" ? "pen" : "eraser"))
                        }
                        ocrPage={ocrPages[pNum] ?? null}
                        onPageTextless={handlePageTextless}
                        onPageAspectMeasured={handlePageAspectMeasured}
                        findFocus={findOpen ? findFocus : null}
                      />
                    );
                  })}
              </div>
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
                      ? "拖拽框选要发给 Harness 的手写区域"
                      : "拖拽框选要发给 Harness 的图片区域"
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

          {notePaneOpen && (
            <aside
              aria-label="协同侧栏"
              data-testid="reader-side-pane"
              className={
                embedded
                  ? "absolute inset-y-0 right-0 z-30 flex w-full max-w-[420px] flex-col border-l border-ink-900/12 bg-paper-50 shadow-2xl"
                  : "absolute inset-y-0 right-0 z-30 flex w-full max-w-[420px] flex-col border-l border-ink-900/12 bg-paper-50 shadow-2xl lg:static lg:z-auto lg:max-w-none lg:shrink-0 lg:w-[420px] lg:shadow-none xl:w-[460px]"
              }
            >
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-900/10 px-3 py-2">
                <div
                  role="tablist"
                  aria-label="协同侧栏页签"
                  className="inline-flex items-center rounded-xl border border-ink-900/12 bg-paper-50 p-0.5"
                >
                  {(
                    [
                      { id: "notes", label: "笔记" },
                      { id: "ai", label: "AI 助教" },
                      { id: "flashcards", label: "闪卡" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={sidePaneTab === tab.id}
                      data-testid={`reader-side-tab-${tab.id}`}
                      onClick={() => setSidePaneTab(tab.id)}
                      className={`rounded-lg px-2.5 py-1 text-meta font-semibold transition ${
                        sidePaneTab === tab.id
                          ? "bg-ink-900 text-paper-50 shadow-sm"
                          : "text-ink-500 hover:text-ink-800"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  data-testid="reader-side-pane-close"
                  onClick={() => setNotePaneOpen(false)}
                  aria-label="收起协同侧栏"
                  title="收起协同侧栏"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-500 transition hover:bg-ink-900/[0.06] hover:text-ink-800"
                >
                  <XIcon className="h-4 w-4" />
                </button>
              </div>

              {sidePaneTab === "notes" && (
                <div className="flex min-h-0 flex-1 flex-col p-3" data-testid="reader-side-notes">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2">
                    <span className="text-xs font-bold text-ink-800">边读边记 · Markdown</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div
                        role="group"
                        aria-label="侧边笔记显示模式"
                        className="flex items-center rounded-lg border border-ink-900/12 bg-paper-50 p-0.5"
                      >
                        <button
                          type="button"
                          aria-pressed={!notePreview}
                          onClick={() => setNotePreview(false)}
                          className={`rounded-md px-2 py-0.5 text-meta font-semibold transition ${
                            !notePreview ? "bg-ink-900 text-paper-50" : "text-ink-500 hover:text-ink-800"
                          }`}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          aria-pressed={notePreview}
                          onClick={() => setNotePreview(true)}
                          className={`rounded-md px-2 py-0.5 text-meta font-semibold transition ${
                            notePreview ? "bg-ink-900 text-paper-50" : "text-ink-500 hover:text-ink-800"
                          }`}
                        >
                          预览
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={handleNewSideNote}
                        className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                      >
                        + 新笔记
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveSideNote()}
                        disabled={noteSaving}
                        className="rounded-lg bg-ink-900 px-2.5 py-1 text-meta font-semibold text-paper-50 hover:bg-ink-800 disabled:opacity-50"
                      >
                        {noteSaving ? "保存中…" : "保存"}
                      </button>
                    </div>
                  </div>

                  {courseNotes.length > 0 && (
                    <select
                      value={activeNoteId ?? ""}
                      onChange={(e) => handleSelectSideNote(e.target.value)}
                      className="mb-2 rounded-lg border border-ink-900/12 bg-paper-50 px-2.5 py-1.5 text-xs text-ink-700"
                    >
                      <option value="">— 新建笔记 —</option>
                      {courseNotes.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title}
                        </option>
                      ))}
                    </select>
                  )}

                  <input
                    type="text"
                    value={noteTitle}
                    onChange={(e) => setNoteTitle(e.target.value)}
                    placeholder="笔记标题"
                    className="mb-2 rounded-lg border border-ink-900/12 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-900"
                  />

                  {notePreview ? (
                    <div
                      data-nf-side-preview
                      className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-ink-900/12 bg-paper-50 p-3"
                    >
                      {noteContent.trim() ? (
                        <MarkdownBody markdown={noteContent} expanded />
                      ) : (
                        <p className="text-body leading-relaxed text-ink-400">
                          还没有内容，切到「编辑」开始记录第 {pageNumber} 页的笔记…
                        </p>
                      )}
                    </div>
                  ) : (
                    <textarea
                      value={noteContent}
                      onChange={(e) => {
                        setNoteContent(e.target.value);
                        if (noteStatus) setNoteStatus(null);
                      }}
                      onKeyDown={(e) => {
                        if (
                          (e.ctrlKey || e.metaKey) &&
                          !e.shiftKey &&
                          e.key.toLowerCase() === "s"
                        ) {
                          e.preventDefault();
                          void handleSaveSideNote();
                        }
                      }}
                      placeholder={`在此记录第 ${pageNumber} 页的推导、重点或疑问（支持 Markdown / $公式$，Ctrl+S 快速保存）…`}
                      className="min-h-0 flex-1 resize-none rounded-xl border border-ink-900/12 bg-paper-50 p-3 text-xs leading-relaxed text-ink-800 focus:border-ocean-500/50 focus:outline-none"
                    />
                  )}

                  <div className="mt-1.5 flex items-center justify-between text-meta text-ink-400">
                    <span>{noteStatus ?? "Ctrl+S 快速保存"}</span>
                    <span>当前第 {pageNumber} 页</span>
                  </div>
                </div>
              )}

              {sidePaneTab === "ai" && (
                <div
                  data-testid="reader-side-ai"
                  className="min-h-0 flex-1 overflow-y-auto p-2"
                >
                  <AiPanel
                    courses={courses}
                    selectedCourseId={document.courseId}
                    platform={platform}
                    refreshKey={aiRefreshKey}
                    promptSeed={aiPromptSeed}
                    onSaveAsNote={handleSideAiSaveNote}
                    onSaveAsFlashcard={
                      onSaveAsFlashcard || onCreateFlashcard ? handleSideAiSaveFlashcard : undefined
                    }
                    onSendToHarness={onSendToHarness}
                  />
                </div>
              )}

              {sidePaneTab === "flashcards" && (
                <div
                  data-testid="reader-side-flashcards"
                  className="min-h-0 flex-1 overflow-y-auto p-3"
                >
                  {fcReviewOpen ? (
                    <div className="space-y-3" data-testid="reader-side-review">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-ink-800">
                          沉浸复习 · 第 {Math.min(fcReviewIndex + 1, fcReviewQueue.length)} /{" "}
                          {fcReviewQueue.length} 张
                        </span>
                        <button
                          type="button"
                          data-testid="reader-side-review-exit"
                          onClick={() => {
                            setFcReviewOpen(false);
                            setFcReviewQueue([]);
                            setFcReviewIndex(0);
                            setFcReviewFlipped(false);
                          }}
                          className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600 hover:bg-ink-900/[0.04]"
                        >
                          退出复习
                        </button>
                      </div>
                      {fcReviewCard ? (
                        <>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-900/[0.07]">
                            <div
                              className="h-full rounded-full bg-ocean-600 transition-all"
                              style={{
                                width: `${Math.round(
                                  (fcReviewIndex / Math.max(1, fcReviewQueue.length)) * 100,
                                )}%`,
                              }}
                            />
                          </div>
                          <button
                            type="button"
                            data-testid="reader-side-review-card"
                            onClick={() => setFcReviewFlipped((flipped) => !flipped)}
                            className="w-full rounded-2xl border border-ink-900/10 bg-paper-50/80 p-3 text-left transition hover:border-ink-900/20"
                          >
                            <p className="text-meta font-bold uppercase tracking-wider text-ink-400">
                              正面 · 问题 {fcReviewFlipped ? "" : "（点击翻面）"}
                            </p>
                            <p className="mt-1.5 whitespace-pre-wrap break-words text-sm font-semibold leading-relaxed text-ink-900">
                              {fcReviewCard.frontMd}
                            </p>
                            {fcReviewFlipped && (
                              <div className="mt-3 border-t border-ink-900/10 pt-2.5">
                                <p className="text-meta font-bold uppercase tracking-wider text-ink-400">
                                  背面 · 答案
                                </p>
                                <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-700">
                                  {fcReviewCard.backMd}
                                </p>
                              </div>
                            )}
                          </button>
                          {!fcReviewFlipped ? (
                            <button
                              type="button"
                              data-testid="reader-side-review-flip"
                              onClick={() => setFcReviewFlipped(true)}
                              className="btn-primary w-full justify-center !py-2 text-xs"
                            >
                              显示答案
                            </button>
                          ) : (
                            <div className="grid grid-cols-4 gap-1.5">
                              {SIDE_REVIEW_RATINGS.map((item) => (
                                <button
                                  key={item.rating}
                                  type="button"
                                  data-testid={`reader-side-review-rate-${item.rating}`}
                                  disabled={fcReviewBusy || !onReviewFlashcard}
                                  onClick={() => void rateSideFlashcard(item.rating)}
                                  className={`rounded-xl border px-1 py-2 text-meta font-semibold transition disabled:opacity-50 ${item.className}`}
                                >
                                  {item.label}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="rounded-2xl border border-ink-900/10 bg-paper-50 p-4 text-center">
                          <p className="text-sm font-semibold text-ink-800">本轮复习完成</p>
                          <p className="mt-1 text-meta text-ink-400">
                            共复习 {fcReviewQueue.length} 张闪卡
                          </p>
                          <div className="mt-3 flex justify-center gap-2">
                            <button
                              type="button"
                              onClick={startSideFlashcardReview}
                              className="rounded-lg bg-ink-900 px-2.5 py-1 text-meta font-semibold text-paper-50 hover:bg-ink-800"
                            >
                              再来一轮
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setFcReviewOpen(false);
                                setFcReviewQueue([]);
                                setFcReviewIndex(0);
                                setFcReviewFlipped(false);
                              }}
                              className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                            >
                              返回列表
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                        <span className="text-xs font-bold text-ink-800">
                          本课闪卡（{courseFlashcards.length}）
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {onOpenHarness && (
                            <button
                              type="button"
                              data-testid="reader-side-open-harness"
                              onClick={onOpenHarness}
                              className="rounded-lg border border-emerald-600/25 bg-emerald-500/10 px-2 py-1 text-meta font-semibold text-emerald-800 hover:bg-emerald-500/20"
                            >
                              Harness
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid="reader-side-flashcard-new"
                            onClick={() => {
                              setFcFormOpen((open) => !open);
                              setFcNotice(null);
                            }}
                            className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                          >
                            {fcFormOpen ? "收起" : "+ 新建闪卡"}
                          </button>
                          <button
                            type="button"
                            data-testid="reader-side-flashcard-review"
                            disabled={courseFlashcards.length === 0 || !onReviewFlashcard}
                            onClick={startSideFlashcardReview}
                            className="rounded-lg bg-ink-900 px-2.5 py-1 text-meta font-semibold text-paper-50 hover:bg-ink-800 disabled:opacity-40"
                          >
                            一键沉浸复习
                          </button>
                        </div>
                      </div>

                      {fcFormOpen && (
                        <div className="mb-2 space-y-1.5 rounded-xl border border-ink-900/12 bg-paper-50/70 p-2.5">
                          <input
                            value={fcFront}
                            onChange={(e) => {
                              setFcFront(e.target.value);
                              if (fcNotice) setFcNotice(null);
                            }}
                            placeholder="正面 · 问题"
                            data-testid="reader-side-flashcard-front"
                            className="w-full rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1.5 text-xs text-ink-800"
                          />
                          <textarea
                            rows={3}
                            value={fcBack}
                            onChange={(e) => {
                              setFcBack(e.target.value);
                              if (fcNotice) setFcNotice(null);
                            }}
                            placeholder="背面 · 答案"
                            data-testid="reader-side-flashcard-back"
                            className="w-full resize-y rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1.5 text-xs leading-relaxed text-ink-800"
                          />
                          <p className="text-meta text-ink-400">
                            保存时自动绑定原文来源 {docSourceLink}
                          </p>
                          <div className="flex items-center justify-between gap-2">
                            <span className="min-w-0 flex-1 truncate text-meta text-ink-500">
                              {fcNotice ?? ""}
                            </span>
                            <button
                              type="button"
                              data-testid="reader-side-flashcard-save"
                              disabled={fcSaving || !fcFront.trim() || !fcBack.trim()}
                              onClick={() => void handleSaveQuickFlashcard()}
                              className="rounded-lg bg-ink-900 px-2.5 py-1 text-meta font-semibold text-paper-50 hover:bg-ink-800 disabled:opacity-40"
                            >
                              {fcSaving ? "保存中…" : "保存闪卡"}
                            </button>
                          </div>
                        </div>
                      )}

                      {fcNotice && !fcFormOpen && (
                        <p className="mb-2 text-meta text-ink-500" data-testid="reader-side-flashcard-notice">
                          {fcNotice}
                        </p>
                      )}

                      {courseFlashcards.length === 0 ? (
                        <p className="py-4 text-center text-meta text-ink-400">
                          当前课程还没有闪卡，点「+ 新建闪卡」直接绑定第 {pageNumber} 页。
                        </p>
                      ) : (
                        <ul className="space-y-1.5" data-testid="reader-side-flashcard-list">
                          {courseFlashcards.map((card) => (
                            <li
                              key={card.id}
                              className="rounded-xl border border-ink-900/10 bg-paper-50 px-2.5 py-2"
                            >
                              <p className="line-clamp-2 text-xs font-semibold text-ink-800">
                                {card.frontMd.replace(/\s+/g, " ")}
                              </p>
                              <p className="mt-0.5 line-clamp-2 text-meta text-ink-500">
                                {card.backMd.replace(/\s+/g, " ")}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </div>
              )}
            </aside>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
