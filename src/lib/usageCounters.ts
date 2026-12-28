/**
 * SG-13 本地使用计数：只存在这台设备的 localStorage，不上传、不参与同步。
 * 用来回答「我到底用没用起来 / 哪块功能是摆设」，也方便做本地体检。
 */

export const USAGE_STORAGE_KEY = "noteforge:usage-counters";
export const USAGE_CHANGED_EVENT = "noteforge:usage-changed";

export type UsageKey =
  | "search"
  | "review"
  | "note-create"
  | "flashcard-create"
  | "document-import"
  | "excerpt-create"
  | "export";

export const USAGE_META: { key: UsageKey; label: string }[] = [
  { key: "review", label: "复习闪卡（次）" },
  { key: "search", label: "全库检索（次）" },
  { key: "note-create", label: "新建笔记（篇）" },
  { key: "flashcard-create", label: "新建闪卡（张）" },
  { key: "document-import", label: "导入文档（份）" },
  { key: "excerpt-create", label: "新建摘录（条）" },
  { key: "export", label: "导出 / 备份（次）" },
];

const MAX_COUNT = 999999;

function notifyChanged(): void {
  try {
    window.dispatchEvent(new Event(USAGE_CHANGED_EVENT));
  } catch {
    // 非浏览器环境（单测 / SSR）直接忽略
  }
}

export function readUsageCounters(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(USAGE_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        out[key] = Math.floor(value);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function bumpUsage(key: UsageKey, delta = 1): void {
  try {
    const counters = readUsageCounters();
    const next = Math.min(MAX_COUNT, (counters[key] ?? 0) + Math.max(1, Math.floor(delta)));
    counters[key] = next;
    window.localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify(counters));
    notifyChanged();
  } catch {
    // localStorage 不可用（隐私模式 / 配额满）：计数失败不影响主流程
  }
}

export function clearUsageCounters(): void {
  try {
    window.localStorage.removeItem(USAGE_STORAGE_KEY);
    notifyChanged();
  } catch {
    // ignore
  }
}

export function usageTotal(counters: Record<string, number>): number {
  return USAGE_META.reduce((sum, item) => sum + (counters[item.key] ?? 0), 0);
}
