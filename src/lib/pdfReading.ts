/**
 * v2.0 Batch 3：PDF 英文正文智能重构与扫描版 OCR 兜底（纯函数 + 提取器）。
 *
 * - 纯函数部分（reconstructPdfPageText / shouldFallbackToOcr / parsePageRange）只依赖
 *   pdfText.ts 与 pdfResources.ts，可直接在 Node 单测里 import；
 * - 提取器（extractPdfPagesForReading）内部动态加载 pdfjs-dist / api / worker，
 *   避免 Node 单测解析 `?worker&url` 或 Tauri 运行时模块。
 */

import { sanitizePdfText } from "./pdfText.ts";
import { pdfjsDocumentOptions } from "./pdfResources.ts";
import type { OcrPageResult } from "./api";

export const PDF_READING_MAX_PAGES = 20;
const HEADER_FOOTER_RATIO = 0.06;
const HEADER_FOOTER_SHORT_CHARS = 60;

export interface PdfPositionedText {
  str: string;
  x: number;
  /** 文本框顶部纵坐标（原点在页面左上角，y 向下增大）。 */
  y: number;
  width: number;
  height: number;
}

interface PreparedItem {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface TextLine {
  items: PreparedItem[];
  text: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
  height: number;
}

/** 保留连字符的常见复合词前缀：self-attention / well-known / non-linear 等。 */
const COMPOUND_PREFIXES = new Set([
  "self",
  "well",
  "long",
  "short",
  "high",
  "low",
  "non",
  "ex",
  "co",
  "multi",
  "cross",
  "half",
  "full",
  "part",
  "all",
  "anti",
  "semi",
  "micro",
  "macro",
  "mini",
  "mid",
  "pro",
  "vice",
  "fellow",
  "court",
  "mass",
  "world",
  "home",
  "built",
  "hand",
  "user",
  "real",
  "open",
  "end",
  "front",
  "back",
  "first",
  "second",
  "third",
  "one",
  "two",
  "three",
]);

const PAGE_NUMBER_RE =
  /^(?:[-–—[\]()（(]?\s*(?:(?:page|p\.?|第)\s*)?\d{1,4}\s*(?:页)?(?:\s*(?:of|\/)\s*\d{1,4})?\s*[-–—[\]()）)]?)$/i;
const ROMAN_PAGE_RE = /^[IVXLCDM]{1,7}$/;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function isPageNumberLine(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  return PAGE_NUMBER_RE.test(trimmed) || ROMAN_PAGE_RE.test(trimmed);
}

function joinLineItems(items: PreparedItem[]): string {
  let out = "";
  let prevRight: number | null = null;
  for (const item of items) {
    if (!item.text) continue;
    if (out.length > 0) {
      const gap = prevRight === null ? 0 : item.x - prevRight;
      const threshold = Math.max(0.8, item.height * 0.18);
      if (gap > threshold && !/\s$/.test(out) && !/^\s/.test(item.text)) out += " ";
    }
    out += item.text;
    prevRight = item.x + item.width;
  }
  return out.replace(/\s+/g, " ").trim();
}

function buildLine(items: PreparedItem[]): TextLine {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const top = Math.min(...sorted.map((item) => item.y));
  const bottom = Math.max(...sorted.map((item) => item.y + item.height));
  const left = Math.min(...sorted.map((item) => item.x));
  const right = Math.max(...sorted.map((item) => item.x + item.width));
  const height = sorted.reduce((sum, item) => sum + item.height, 0) / Math.max(1, sorted.length);
  return { items: sorted, text: joinLineItems(sorted), top, bottom, left, right, height };
}

/** 把散落的文本项按行聚合，并在同一行出现宽留白（如双栏）时拆成独立行段。 */
function buildLines(items: PreparedItem[], pageWidth: number): TextLine[] {
  const sorted = [...items].sort((a, b) => {
    const ay = a.y + a.height / 2;
    const by = b.y + b.height / 2;
    if (Math.abs(ay - by) > 0.1) return ay - by;
    return a.x - b.x;
  });
  const rows: Array<{ centerY: number; height: number; items: PreparedItem[] }> = [];
  for (const item of sorted) {
    const centerY = item.y + item.height / 2;
    const last = rows[rows.length - 1];
    if (last) {
      const tolerance = Math.max(2, 0.45 * Math.min(last.height, item.height));
      if (Math.abs(centerY - last.centerY) <= tolerance) {
        last.items.push(item);
        continue;
      }
    }
    rows.push({ centerY, height: item.height, items: [item] });
  }

  const lines: TextLine[] = [];
  for (const row of rows) {
    const rowItems = row.items.sort((a, b) => a.x - b.x);
    let segment: PreparedItem[] = [];
    let prevRight: number | null = null;
    for (const item of rowItems) {
      if (prevRight !== null) {
        const gap = item.x - prevRight;
        const splitThreshold = Math.max(12, pageWidth * 0.045, item.height * 2.2);
        if (gap > splitThreshold && segment.length > 0) {
          lines.push(buildLine(segment));
          segment = [];
        }
      }
      segment.push(item);
      prevRight = item.x + item.width;
    }
    if (segment.length > 0) lines.push(buildLine(segment));
  }
  return lines;
}

function filterHeaderFooter(lines: TextLine[], pageHeight: number): TextLine[] {
  if (!(pageHeight > 0)) return lines;
  const topZone = pageHeight * HEADER_FOOTER_RATIO;
  const bottomZone = pageHeight * (1 - HEADER_FOOTER_RATIO);
  return lines.filter((line) => {
    const centerY = (line.top + line.bottom) / 2;
    const inZone = centerY < topZone || centerY > bottomZone;
    if (!inZone) return true;
    const compact = line.text.replace(/\s+/g, " ").trim();
    if (!compact) return false;
    if (isPageNumberLine(compact)) return false;
    if (compact.length <= HEADER_FOOTER_SHORT_CHARS) return false;
    return true;
  });
}

function sortLinesTopDown(lines: TextLine[]): TextLine[] {
  return [...lines].sort((a, b) => {
    if (Math.abs(a.top - b.top) > 1) return a.top - b.top;
    return a.left - b.left;
  });
}

function detectTwoColumns(lines: TextLine[], pageWidth: number): {
  twoColumn: boolean;
  left: TextLine[];
  right: TextLine[];
  spanning: TextLine[];
} {
  const mid = pageWidth / 2;
  const tolerance = pageWidth * 0.02;
  const left: TextLine[] = [];
  const right: TextLine[] = [];
  const spanning: TextLine[] = [];
  for (const line of lines) {
    if (line.right <= mid + tolerance) left.push(line);
    else if (line.left >= mid - tolerance) right.push(line);
    else spanning.push(line);
  }
  if (left.length < 3 || right.length < 3) {
    return { twoColumn: false, left, right, spanning };
  }
  const leftMaxRight = Math.max(...left.map((line) => line.right));
  const rightMinLeft = Math.min(...right.map((line) => line.left));
  const gutter = rightMinLeft - leftMaxRight;
  const clearGutter = leftMaxRight < mid && rightMinLeft > mid && gutter >= pageWidth * 0.04;
  return { twoColumn: clearGutter, left, right, spanning };
}

function joinWrappedLine(previous: string, next: string): string {
  const prevTrimmed = previous.replace(/\s+$/, "");
  const nextTrimmed = next.replace(/^\s+/, "");
  if (!nextTrimmed) return prevTrimmed;
  const hyphenMatch = /([A-Za-z]+)-$/.exec(prevTrimmed);
  if (hyphenMatch && /^[A-Za-z]/.test(nextTrimmed)) {
    const prefix = hyphenMatch[1];
    const withoutHyphen = prevTrimmed.slice(0, -1);
    if (COMPOUND_PREFIXES.has(prefix.toLowerCase())) {
      return `${withoutHyphen}-${nextTrimmed}`;
    }
    return `${withoutHyphen}${nextTrimmed}`;
  }
  return `${prevTrimmed} ${nextTrimmed}`;
}

/** 按行距合并自然段，并还原行尾连字符断词。 */
function mergeLinesIntoParagraphs(lines: TextLine[]): string {
  if (lines.length === 0) return "";
  const sorted = sortLinesTopDown(lines);
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i += 1) {
    gaps.push(sorted[i].top - sorted[i - 1].bottom);
  }
  const medianGap = median(gaps);
  const avgHeight = median(sorted.map((line) => line.height)) || 12;
  const breakThreshold = Math.max(medianGap * 1.6, avgHeight * 0.6);

  const paragraphs: string[] = [];
  let current = "";
  for (let i = 0; i < sorted.length; i += 1) {
    const line = sorted[i];
    if (!line.text.trim()) continue;
    if (!current) {
      current = line.text.trim();
      continue;
    }
    const gap = line.top - sorted[i - 1].bottom;
    if (gap > breakThreshold) {
      paragraphs.push(current);
      current = line.text.trim();
    } else {
      current = joinWrappedLine(current, line.text.trim());
    }
  }
  if (current) paragraphs.push(current);
  return paragraphs.join("\n\n");
}

/**
 * 把 pdfjs 文本项重构为可读正文：
 * 1. sanitizePdfText 清洗 PUA / 控制字符；
 * 2. 过滤顶部 6% / 底部 6% 区域的孤立页码与短页眉页脚；
 * 3. 轻量双栏检测：存在清晰垂直留白且左右栏均有足够文本行时，先左栏后右栏；
 * 4. 按行距合并自然段，还原行尾连字符断词（algo- + rithm → algorithm，保留 self-attention）。
 */
export function reconstructPdfPageText(
  items: PdfPositionedText[],
  pageWidth: number,
  pageHeight: number,
): string {
  if (!Array.isArray(items) || items.length === 0) return "";
  const width = Number.isFinite(pageWidth) && pageWidth > 0 ? pageWidth : 0;
  const height = Number.isFinite(pageHeight) && pageHeight > 0 ? pageHeight : 0;
  if (width <= 0) return "";

  const prepared: PreparedItem[] = [];
  for (const raw of items) {
    if (!raw) continue;
    const text = sanitizePdfText(String(raw.str ?? ""));
    if (!text) continue;
    const itemHeight =
      Number.isFinite(raw.height) && raw.height > 0 ? raw.height : itemHeightFallback(text);
    const itemWidth =
      Number.isFinite(raw.width) && raw.width > 0
        ? raw.width
        : Math.max(text.length * itemHeight * 0.5, 1);
    const x = Number.isFinite(raw.x) ? raw.x : 0;
    const y = Number.isFinite(raw.y) ? raw.y : 0;
    prepared.push({ text, x, y, width: itemWidth, height: itemHeight });
  }
  if (prepared.length === 0) return "";

  const lines = filterHeaderFooter(buildLines(prepared, width), height || 0);
  if (lines.length === 0) return "";

  const columns = detectTwoColumns(lines, width);
  if (columns.twoColumn) {
    const colTop = Math.min(...[...columns.left, ...columns.right].map((line) => line.top));
    const leading: TextLine[] = [];
    const trailing: TextLine[] = [];
    for (const line of columns.spanning) {
      if (line.top < colTop - 0.5) leading.push(line);
      else trailing.push(line);
    }
    const blocks = [
      mergeLinesIntoParagraphs(leading),
      mergeLinesIntoParagraphs(columns.left),
      mergeLinesIntoParagraphs(columns.right),
      mergeLinesIntoParagraphs(trailing),
    ].filter((block) => block.trim().length > 0);
    return blocks.join("\n\n");
  }

  return mergeLinesIntoParagraphs(lines);
}

function itemHeightFallback(text: string): number {
  return text.length > 0 ? 12 : 10;
}

/** 去掉空白与标点后有效字符 < 30 → 视为无文字层 / 扫描版，触发离线 OCR 兜底。 */
export function shouldFallbackToOcr(extractedText: string): boolean {
  if (typeof extractedText !== "string") return true;
  const effective = extractedText.replace(/[^\p{L}\p{N}]+/gu, "");
  return effective.length < 30;
}

/**
 * 解析页码输入：支持 "3"、"1-5"、"1,3,5-7"（中英文逗号/顿号/空格分隔）；
 * 去重升序、越界裁剪，默认单次最多 20 页。
 */
export function parsePageRange(
  input: string,
  totalPages: number,
  maxPages: number = PDF_READING_MAX_PAGES,
): number[] {
  const total = Number.isFinite(totalPages) ? Math.floor(totalPages) : 0;
  if (total <= 0) return [];
  const limit =
    Number.isFinite(maxPages) && maxPages > 0 ? Math.floor(maxPages) : PDF_READING_MAX_PAGES;
  const text = String(input ?? "").trim();
  if (!text) return [];

  const picked = new Set<number>();
  for (const rawToken of text.split(/[,，、;；\s]+/)) {
    const token = rawToken.trim();
    if (!token) continue;
    const rangeMatch = /^(\d+)\s*[-–—~～]\s*(\d+)$/.exec(token);
    if (rangeMatch) {
      let start = Number.parseInt(rangeMatch[1], 10);
      let end = Number.parseInt(rangeMatch[2], 10);
      if (start > end) [start, end] = [end, start];
      start = Math.max(1, start);
      end = Math.min(total, end, start + 100000);
      for (let page = start; page <= end; page += 1) picked.add(page);
      continue;
    }
    if (/^\d+$/.test(token)) {
      const page = Number.parseInt(token, 10);
      if (page >= 1 && page <= total) picked.add(page);
    }
  }
  return [...picked].sort((a, b) => a - b).slice(0, limit);
}

// ---------------------------------------------------------------------------
// 提取器：pdfjs 文本层 + 扫描页离线 OCR 兜底（缓存优先）
// ---------------------------------------------------------------------------

interface OcrBridge {
  readPageOcrCache(documentId: string, pageNumber: number): Promise<string | null>;
  writePageOcrCache(documentId: string, pageNumber: number, payloadJson: string): Promise<void>;
  ocrReaderPage(pngBase64: string): Promise<OcrPageResult>;
}

let ocrApiPromise: Promise<OcrBridge | null> | null = null;

function loadOcrApi(): Promise<OcrBridge | null> {
  if (!ocrApiPromise) {
    ocrApiPromise = import("./api")
      .then((mod) => mod.api as unknown as OcrBridge)
      .catch(() => null);
  }
  return ocrApiPromise;
}

/** 与 pdfjs-dist PDFPageProxy 兼容的最小页面接口（避免纯函数模块静态依赖 pdfjs 类型）。 */
export interface PdfReadablePage {
  getViewport(options: { scale: number }): { width: number; height: number };
  getTextContent(): Promise<{ items: unknown[] }>;
  render(options: {
    canvasContext: CanvasRenderingContext2D;
    viewport: never;
    canvas: HTMLCanvasElement;
  }): { promise: Promise<void> };
}

function positionedItemsFromPdfjs(items: unknown[], pageHeight: number): PdfPositionedText[] {
  const out: PdfPositionedText[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as {
      str?: unknown;
      transform?: unknown;
      width?: unknown;
      height?: unknown;
    };
    if (typeof item.str !== "string" || !item.str.trim()) continue;
    const transform = Array.isArray(item.transform) ? item.transform : [];
    const x = Number(transform[4]);
    const baselineFromBottom = Number(transform[5]);
    if (!Number.isFinite(x) || !Number.isFinite(baselineFromBottom)) continue;
    let height = Number(item.height);
    if (!Number.isFinite(height) || height <= 0) {
      const c = Number(transform[2]);
      const d = Number(transform[3]);
      height = Math.hypot(Number.isFinite(c) ? c : 0, Number.isFinite(d) ? d : 0) || 12;
    }
    const width = Number(item.width);
    const baselineFromTop = pageHeight - baselineFromBottom;
    out.push({
      str: item.str,
      x,
      y: baselineFromTop - height,
      width: Number.isFinite(width) && width > 0 ? width : Math.max(item.str.length * height * 0.5, 1),
      height,
    });
  }
  return out;
}

function ocrPageResultToText(ocr: OcrPageResult | null | undefined): string {
  if (!ocr) return "";
  if (typeof ocr.text === "string" && ocr.text.trim()) return ocr.text.trim();
  const lines = (Array.isArray(ocr.lines) ? ocr.lines : []).filter(
    (line) => line && typeof line.text === "string" && line.text.trim(),
  );
  if (lines.length === 0) return "";
  // 行本身已按版面从上到下排列；再按首词纵坐标做稳定排序兜底。
  const ordered = [...lines].sort((a, b) => {
    const ay = a.words?.[0]?.y ?? 0;
    const by = b.words?.[0]?.y ?? 0;
    return ay - by;
  });
  return ordered.map((line) => line.text.trim()).join("\n");
}

function parseOcrCachePayload(raw: string | null | undefined): string {
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw) as Partial<OcrPageResult>;
    if (parsed && typeof parsed === "object") {
      return ocrPageResultToText(parsed as OcrPageResult);
    }
  } catch {
    // 兼容纯文本缓存
  }
  return typeof raw === "string" ? raw.trim() : "";
}

async function ocrFallbackText(
  page: PdfReadablePage,
  docId: string,
  pageNumber: number,
): Promise<string> {
  // 1. 先读 SQLite OCR 缓存（api.readPageOcrCache）
  try {
    const api = await loadOcrApi();
    if (api) {
      const raw = await api.readPageOcrCache(docId, pageNumber);
      const cached = parseOcrCachePayload(raw);
      if (cached) return cached;
    }
  } catch {
    // 缓存读取失败则继续
  }
  // 2. 旧版 localStorage 缓存兜底
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(`nf_ocr_v1_${docId}_${pageNumber}`);
      const cached = parseOcrCachePayload(raw);
      if (cached) return cached;
    }
  } catch {
    // ignore
  }
  // 3. 离屏渲染该页 PNG → 本地离线 OCR → 写回缓存
  const api = await loadOcrApi();
  if (!api || typeof document === "undefined") return "";
  const base = page.getViewport({ scale: 1 });
  const scale = Math.max(
    0.5,
    Math.min(2, 1600 / Math.max(1, base.width), 2200 / Math.max(1, base.height)),
  );
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext("2d");
  if (!context) return "";
  await page.render({
    canvasContext: context,
    viewport: viewport as never,
    canvas,
  }).promise;
  const pngDataUrl = canvas.toDataURL("image/png");
  const ocr = await api.ocrReaderPage(pngDataUrl);
  const text = ocrPageResultToText(ocr);
  if (!text) return "";
  try {
    await api.writePageOcrCache(docId, pageNumber, JSON.stringify(ocr));
  } catch {
    // ignore cache write failure
  }
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`nf_ocr_v1_${docId}_${pageNumber}`, JSON.stringify(ocr));
    }
  } catch {
    // ignore quota errors
  }
  return text;
}

/** 提取单页正文：文字层重构 → 有效字符不足 30 时走离线 OCR 兜底。 */
export async function extractPdfPageText(
  page: PdfReadablePage,
  docId: string,
  pageNumber: number,
): Promise<{ text: string; usedOcr: boolean }> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = positionedItemsFromPdfjs(
    Array.isArray(content?.items) ? content.items : [],
    viewport.height,
  );
  let text = reconstructPdfPageText(items, viewport.width, viewport.height);
  let usedOcr = false;
  if (shouldFallbackToOcr(text)) {
    try {
      const ocrText = await ocrFallbackText(page, docId, pageNumber);
      if (ocrText && (!shouldFallbackToOcr(ocrText) || ocrText.length > text.length)) {
        text = ocrText;
        usedOcr = true;
      }
    } catch {
      // 离线 OCR 不可用时保留原有文字层结果
    }
  }
  return { text, usedOcr };
}

export interface ExtractPdfPagesOptions {
  docId: string;
  bytes: Uint8Array;
  pages: number[];
  onProgress?: (progress: {
    done: number;
    total: number;
    page: number;
    usedOcr: boolean;
  }) => void;
}

export interface ExtractPdfPagesResult {
  text: string;
  usedOcrPages: number[];
  totalExtractedPages: number;
}

/**
 * 从 PDF 字节中提取指定页正文（最多 20 页）：
 * 逐页用 pdfjs 取文字层 → reconstructPdfPageText 清洗 → 扫描页自动离线 OCR 兜底。
 */
export async function extractPdfPagesForReading({
  docId,
  bytes,
  pages,
  onProgress,
}: ExtractPdfPagesOptions): Promise<ExtractPdfPagesResult> {
  const wanted = [...new Set(
    (Array.isArray(pages) ? pages : []).filter((page) => Number.isInteger(page) && page > 0),
  )]
    .sort((a, b) => a - b)
    .slice(0, PDF_READING_MAX_PAGES);
  if (wanted.length === 0) {
    return { text: "", usedOcrPages: [], totalExtractedPages: 0 };
  }

  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    try {
      const workerModule = await import("./pdfWorker?worker&url");
      pdfjs.GlobalWorkerOptions.workerSrc = (workerModule as { default: string }).default;
    } catch {
      // 无法加载 worker URL 时交给 pdfjs 默认 fake worker
    }
  }
  const task = pdfjs.getDocument(pdfjsDocumentOptions(bytes));
  const pdf = await task.promise;
  const usedOcrPages: number[] = [];
  const chunks: string[] = [];
  let totalExtractedPages = 0;

  try {
    for (let index = 0; index < wanted.length; index += 1) {
      const pageNumber = wanted[index];
      if (pageNumber > pdf.numPages) break;
      const page = await pdf.getPage(pageNumber);
      const { text, usedOcr } = await extractPdfPageText(
        page as unknown as PdfReadablePage,
        docId,
        pageNumber,
      );
      if (usedOcr) usedOcrPages.push(pageNumber);
      totalExtractedPages += 1;
      if (text.trim()) chunks.push(`[原文 P.${pageNumber}]\n${text.trim()}`);
      onProgress?.({
        done: index + 1,
        total: wanted.length,
        page: pageNumber,
        usedOcr,
      });
    }
  } finally {
    try {
      await task.destroy();
    } catch {
      // ignore cleanup failure
    }
  }

  return {
    text: chunks.join("\n\n"),
    usedOcrPages,
    totalExtractedPages,
  };
}