/**
 * v2.4.x 笔盒（Pen Box）：跨端（APK 划词 WebView 与 Kotlin 原生手写页）共用的一套
 * 可自定义笔收藏。每支笔 = 工具 + 颜色 + 线宽 + 名称；Android 端存进原生
 * SharedPreferences（noteforge_ink_prefs / pen_box_v1），由 NoteForgeNative 桥读写；
 * 桌面 / 浏览器回退到 localStorage，方便在桌面端预览与测试。
 *
 * 这里只放纯数据与规范化逻辑，不改动任何笔迹格式 / 数据库 schema。
 */

export type PenBoxTool = "pen" | "highlighter" | "eraser";

import { reportUserStateWrite } from "./userStateBus.ts";

export interface PenBoxPen {
  id: string;
  name: string;
  tool: PenBoxTool;
  /** 小写 #rrggbb */
  color: string;
  /** 线宽（1–16，浮点也保留） */
  width: number;
}

export interface PenBoxCurrent {
  tool: PenBoxTool;
  color: string;
  width: number;
}

export const PEN_BOX_MAX = 12;
export const PEN_BOX_TOOLS: readonly PenBoxTool[] = ["pen", "highlighter", "eraser"] as const;
export const PEN_BOX_TOOL_LABELS: Record<PenBoxTool, string> = {
  pen: "钢笔",
  highlighter: "荧光笔",
  eraser: "橡皮擦",
};
/** 与原生页取色板一致的 4 个常用色 + 4 个扩展色。 */
export const PEN_BOX_COLORS: readonly string[] = [
  "#142238",
  "#a8422d",
  "#3d5d82",
  "#f59e0b",
  "#16a34a",
  "#7c3aed",
  "#db2777",
  "#0f766e",
] as const;
export const PEN_BOX_WIDTHS: readonly number[] = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16] as const;

const PEN_BOX_LOCAL_KEY = "noteforge:pen-box:v1";
const PEN_BOX_LAST_KEY = "noteforge:pen-box:last:v1";

interface NativePenBoxBridge {
  getInkPenBox?: () => string;
  saveInkPenBox?: (json: string) => boolean;
}

function nativePenBoxBridge(): NativePenBoxBridge | null {
  if (typeof window === "undefined") return null;
  const native = (window as unknown as { NoteForgeNative?: NativePenBoxBridge }).NoteForgeNative;
  if (!native) return null;
  if (
    typeof native.getInkPenBox === "function" ||
    typeof native.saveInkPenBox === "function"
  ) {
    return native;
  }
  return null;
}

export function defaultPenBox(): PenBoxPen[] {
  return [
    { id: "preset-black-2", name: "黑笔 · 细", tool: "pen", color: "#142238", width: 2 },
    { id: "preset-black-4", name: "黑笔 · 中", tool: "pen", color: "#142238", width: 4 },
    { id: "preset-red-4", name: "红笔批改", tool: "pen", color: "#a8422d", width: 4 },
    { id: "preset-blue-4", name: "蓝笔标注", tool: "pen", color: "#3d5d82", width: 4 },
    { id: "preset-yellow-8", name: "黄荧光", tool: "highlighter", color: "#f59e0b", width: 8 },
    { id: "preset-green-8", name: "绿荧光", tool: "highlighter", color: "#16a34a", width: 8 },
  ];
}

export function normalizeHexColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  const m = /^#?([0-9a-f]{6})$/.exec(trimmed);
  if (!m) return null;
  return `#${m[1]}`;
}

export function normalizePenTool(raw: unknown): PenBoxTool | null {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return value === "pen" || value === "highlighter" || value === "eraser" ? value : null;
}

export function normalizePenWidth(raw: unknown): number | null {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(16, Math.max(1, Math.round(n * 10) / 10));
}

/** 解析并校验笔盒 JSON（数组）。不合法返回 null；空数组合法但由调用方决定是否回退默认。 */
export function parsePenBoxJson(raw: unknown): PenBoxPen[] | null {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(data)) return null;
  const result: PenBoxPen[] = [];
  const seenIds = new Set<string>();
  for (const entry of data) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const tool = normalizePenTool(rec.tool);
    const color = normalizeHexColor(rec.color);
    const width = normalizePenWidth(rec.width);
    if (!tool || !color || width == null) continue;
    let id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `pen-${result.length + 1}`;
    while (seenIds.has(id)) id = `${id}-${result.length + 1}`;
    seenIds.add(id);
    const fallbackName = `${PEN_BOX_TOOL_LABELS[tool]} ${width}`;
    const name =
      typeof rec.name === "string" && rec.name.trim()
        ? rec.name.trim().slice(0, 16)
        : fallbackName;
    result.push({ id, name, tool, color, width });
    if (result.length >= PEN_BOX_MAX) break;
  }
  return result;
}

export function loadPenBox(): PenBoxPen[] {
  const bridge = nativePenBoxBridge();
  if (bridge && typeof bridge.getInkPenBox === "function") {
    try {
      const parsed = parsePenBoxJson(bridge.getInkPenBox());
      if (parsed && parsed.length > 0) return parsed;
    } catch {
      // 原生桥异常时回退到本地存储
    }
  }
  try {
    const raw = window.localStorage.getItem(PEN_BOX_LOCAL_KEY);
    const parsed = parsePenBoxJson(raw);
    if (parsed && parsed.length > 0) return parsed;
  } catch {
    // ignore
  }
  return defaultPenBox();
}

export function savePenBox(pens: PenBoxPen[]): void {
  const normalized = parsePenBoxJson(pens) ?? defaultPenBox();
  const json = JSON.stringify(normalized);
  let changed = false;
  try {
    changed = window.localStorage.getItem(PEN_BOX_LOCAL_KEY) !== json;
    window.localStorage.setItem(PEN_BOX_LOCAL_KEY, json);
  } catch {
    // ignore
  }
  const bridge = nativePenBoxBridge();
  if (bridge && typeof bridge.saveInkPenBox === "function") {
    try {
      bridge.saveInkPenBox(json);
    } catch {
      // ignore
    }
  }
  if (changed) reportUserStateWrite("pen-box");
}

export function loadLastPen(): PenBoxCurrent | null {
  try {
    const raw = window.localStorage.getItem(PEN_BOX_LAST_KEY);
    if (!raw) return null;
    const rec = JSON.parse(raw) as Record<string, unknown>;
    const tool = normalizePenTool(rec.tool);
    const color = normalizeHexColor(rec.color);
    const width = normalizePenWidth(rec.width);
    if (!tool || !color || width == null) return null;
    return { tool, color, width };
  } catch {
    return null;
  }
}

export function saveLastPen(current: PenBoxCurrent): void {
  try {
    window.localStorage.setItem(PEN_BOX_LAST_KEY, JSON.stringify(current));
  } catch {
    // ignore
  }
}

/** 判断当前工具状态是否正好对应某支收藏笔。 */
export function findMatchingPen(
  pens: PenBoxPen[],
  tool: PenBoxTool,
  color: string,
  width: number,
): PenBoxPen | undefined {
  const hex = normalizeHexColor(color);
  return pens.find(
    (p) => p.tool === tool && p.color === hex && Math.abs(p.width - width) < 0.01,
  );
}

export function newPenId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `pen-${crypto.randomUUID()}`;
    }
  } catch {
    // ignore
  }
  return `pen-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}
