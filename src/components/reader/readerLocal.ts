import { isSelectableTextDocument } from "../../lib/handwritingIndex";
import { api, type DocumentItem } from "../../lib/api";
import { reportUserStateWrite } from "../../lib/userStateBus";
import { applyBookmarkList } from "../../lib/userStateMerge";

// 阅读器本地小工具：平台能力探测 + 页码/书签本地存储 + 侧栏评分样式。

let clipOcrCapability: Promise<boolean> | null = null;
export function canOcrLocally(): Promise<boolean> {
  if (!clipOcrCapability) {
    clipOcrCapability = api.ocrCapability().catch(() => false);
  }
  return clipOcrCapability;
}

export function defaultInkModeForDocument(document: DocumentItem): boolean {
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

export function loadSavedPage(docId: string): number {
  try {
    const raw = localStorage.getItem(`noteforge:reader-page:${docId}`);
    const parsed = raw ? Number.parseInt(raw, 10) : 1;
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
  } catch {
    return 1;
  }
}

/** 写入阅读页码并登记同步（值未变化时不重复打时间戳/上传）。 */
export function saveSavedPage(docId: string, page: number): void {
  const normalized = Math.max(1, Math.floor(Number.isFinite(page) ? page : 1));
  const raw = String(normalized);
  const key = `noteforge:reader-page:${docId}`;
  try {
    if (localStorage.getItem(key) === raw) return;
    localStorage.setItem(key, raw);
  } catch {
    return;
  }
  reportUserStateWrite(`reader-page:${docId}`, { debounceMs: 800 });
}

export interface ReaderBookmark {
  page: number;
  createdAt: string;
}

export interface ReaderFindHit {
  page: number;
  /** 0-based occurrence of the query within that page (for in-page highlight). */
  occurrence: number;
  snippet: string;
}

function bookmarkStorageKey(docId: string): string {
  return `noteforge:bookmarks:${docId}`;
}

export function loadBookmarks(docId: string): ReaderBookmark[] {
  try {
    const raw = localStorage.getItem(bookmarkStorageKey(docId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is { page: number; createdAt?: string } => {
        if (!item || typeof item !== "object") return false;
        if (typeof (item as { page?: unknown }).page !== "number") return false;
        // 带 deletedAt 墓碑的是已删书签，不参与展示，只用于同步合并时压住对端旧值。
        const deletedAt = Number((item as { deletedAt?: unknown }).deletedAt);
        return !(Number.isFinite(deletedAt) && deletedAt > 0);
      })
      .map((item) => ({ page: Math.max(1, Math.floor(item.page)), createdAt: item.createdAt ?? "" }))
      .sort((a, b) => a.page - b.page);
  } catch {
    return [];
  }
}

export function saveBookmarks(docId: string, list: ReaderBookmark[]): void {
  let raw = JSON.stringify(list);
  try {
    const prevRaw = localStorage.getItem(bookmarkStorageKey(docId));
    // 删除的页码写成墓碑（deletedAt）而不是直接消失，否则同步按页码合并时会被对端旧值「复活」。
    raw = applyBookmarkList(prevRaw, list, Date.now());
    if (prevRaw === raw) return;
    localStorage.setItem(bookmarkStorageKey(docId), raw);
  } catch {
    // localStorage 不可用时书签只在本次会话内有效
    return;
  }
  reportUserStateWrite(`bookmarks:${docId}`);
}

/** 协同侧栏「闪卡」页签的沉浸复习评分按钮样式（与 FlashcardPanel 同一套 FSRS 四档配色）。 */
export const SIDE_REVIEW_RATINGS: Array<{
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
