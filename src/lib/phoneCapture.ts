/**
 * v2.3.0 手机版「拍题 / 剪藏直投云端 MCP 队列」：
 * - 原生桥接：Android `NoteForgeNative.pickQuestionImage(source)`（相机 / 相册）→
 *   原生把图片缩放成 PNG 存进 clips/clip-question-*.png，再回调
 *   `window.__onNativeQuestionCaptured(json)`。
 * - 其余是纯函数（任务标题 / 题面文本 / 投递回执文案），可被 qa/pure 直接 import 测试。
 */

export type QuestionCaptureSource = "camera" | "gallery";

export interface CapturedQuestionImage {
  fileName: string;
  path: string;
  width: number;
  height: number;
}

interface NativeQuestionBridge {
  pickQuestionImage?: (source: string) => void;
  cropQuestionImage?: (
    fileName: string,
    left: number,
    top: number,
    right: number,
    bottom: number,
  ) => void;
}

function questionBridge(): NativeQuestionBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as unknown as { NoteForgeNative?: NativeQuestionBridge }).NoteForgeNative;
  return bridge && typeof bridge.pickQuestionImage === "function" ? bridge : null;
}

/** 当前运行环境是否支持系统相机 / 相册拍题（仅 Android APK）。 */
export function canCaptureQuestionImage(): boolean {
  return Boolean(questionBridge());
}

/** 相机 / 相册是系统界面，用户可能停留较久；最多等待 3 分钟。 */
const CAPTURE_TIMEOUT_MS = 180_000;

/**
 * 调起系统相机（source = "camera"）或相册（"gallery"）。
 * 返回 null 表示用户取消；失败抛错（带原生侧的可读中文原因）。
 */
export function captureQuestionImage(source: QuestionCaptureSource): Promise<CapturedQuestionImage | null> {
  const bridge = questionBridge();
  if (!bridge?.pickQuestionImage) {
    return Promise.reject(new Error("当前环境不支持拍题（仅 Android APK 可用）"));
  }
  return new Promise((resolve, reject) => {
    const win = window as unknown as { __onNativeQuestionCaptured?: (rawJson: string) => void };
    const prev = win.__onNativeQuestionCaptured;
    let settled = false;
    const cleanup = () => {
      if (prev) win.__onNativeQuestionCaptured = prev;
      else delete win.__onNativeQuestionCaptured;
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("打开相机 / 相册超时，请重试"));
    }, CAPTURE_TIMEOUT_MS);
    win.__onNativeQuestionCaptured = (rawJson: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      try {
        const parsed = JSON.parse(rawJson) as {
          ok?: boolean;
          cancelled?: boolean;
          error?: string;
          fileName?: string;
          path?: string;
          width?: number;
          height?: number;
        };
        if (parsed.cancelled) {
          resolve(null);
          return;
        }
        if (!parsed.ok || !parsed.fileName) {
          reject(new Error(parsed.error || "拍题失败，请重试"));
          return;
        }
        resolve({
          fileName: parsed.fileName,
          path: parsed.path ?? "",
          width: parsed.width ?? 0,
          height: parsed.height ?? 0,
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error("解析拍题结果失败"));
      }
    };
    try {
      bridge.pickQuestionImage?.(source);
    } catch (err) {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        cleanup();
        reject(err instanceof Error ? err : new Error("打开相机 / 相册失败"));
      }
    }
  });
}

/** 拍题任务标题：`拍题 · MM-DD HH:mm`。 */
export function buildQuestionTaskTitle(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `拍题 · ${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// v2.5.0 极速框选裁剪：归一化裁剪矩形（0..1）纯函数 + 原生裁剪桥
// ---------------------------------------------------------------------------

export interface QuestionCropRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type QuestionCropHandle = "left" | "right" | "top" | "bottom" | "nw" | "ne" | "sw" | "se";

/** 裁剪框任一边的最小占比（防止拖成零宽 / 零高）。 */
export const QUESTION_CROP_MIN_SPAN = 0.12;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function round4(value: number): number {
  return Math.round(clamp01(value) * 10000) / 10000;
}

/** 进入裁剪界面时的默认裁剪框：几乎整张图，留 4% 边方便手指直接拖四角。 */
export function defaultQuestionCropRect(): QuestionCropRect {
  return { left: 0.04, top: 0.04, right: 0.96, bottom: 0.96 };
}

/** 把任意输入夹回 [0,1] 并保证宽 / 高都不小于 QUESTION_CROP_MIN_SPAN。 */
export function clampQuestionCropRect(rect: QuestionCropRect): QuestionCropRect {
  let left = clamp01(rect.left);
  let right = clamp01(rect.right);
  let top = clamp01(rect.top);
  let bottom = clamp01(rect.bottom);
  if (right - left < QUESTION_CROP_MIN_SPAN) {
    if (left + QUESTION_CROP_MIN_SPAN <= 1) right = left + QUESTION_CROP_MIN_SPAN;
    else {
      right = 1;
      left = 1 - QUESTION_CROP_MIN_SPAN;
    }
  }
  if (bottom - top < QUESTION_CROP_MIN_SPAN) {
    if (top + QUESTION_CROP_MIN_SPAN <= 1) bottom = top + QUESTION_CROP_MIN_SPAN;
    else {
      bottom = 1;
      top = 1 - QUESTION_CROP_MIN_SPAN;
    }
  }
  return {
    left: round4(left),
    top: round4(top),
    right: round4(right),
    bottom: round4(bottom),
  };
}

/**
 * 单指拖动裁剪手柄：x / y 为指针在图片显示区域内的归一化坐标（0..1）。
 * 四边手柄只移动对应边；四角手柄同时移动相邻两边；结果始终夹在图片内且不小于最小宽高。
 */
export function applyQuestionCropHandle(
  rect: QuestionCropRect,
  handle: QuestionCropHandle,
  x: number,
  y: number,
): QuestionCropRect {
  const base = clampQuestionCropRect(rect);
  const px = clamp01(x);
  const py = clamp01(y);
  let { left, top, right, bottom } = base;
  if (handle === "left" || handle === "nw" || handle === "sw") {
    left = Math.min(px, right - QUESTION_CROP_MIN_SPAN);
  }
  if (handle === "right" || handle === "ne" || handle === "se") {
    right = Math.max(px, left + QUESTION_CROP_MIN_SPAN);
  }
  if (handle === "top" || handle === "nw" || handle === "ne") {
    top = Math.min(py, bottom - QUESTION_CROP_MIN_SPAN);
  }
  if (handle === "bottom" || handle === "sw" || handle === "se") {
    bottom = Math.max(py, top + QUESTION_CROP_MIN_SPAN);
  }
  return clampQuestionCropRect({ left, top, right, bottom });
}

/** 归一化裁剪矩形 → 原图像素矩形（四舍五入，保证至少 1×1 且不越界）。 */
export function cropRectToPixels(
  rect: QuestionCropRect,
  sourceWidth: number,
  sourceHeight: number,
): { x: number; y: number; width: number; height: number } {
  const w = Math.max(1, Math.floor(sourceWidth));
  const h = Math.max(1, Math.floor(sourceHeight));
  const clean = clampQuestionCropRect(rect);
  const x = Math.min(w - 1, Math.max(0, Math.round(clean.left * w)));
  const y = Math.min(h - 1, Math.max(0, Math.round(clean.top * h)));
  const x2 = Math.min(w, Math.max(x + 1, Math.round(clean.right * w)));
  const y2 = Math.min(h, Math.max(y + 1, Math.round(clean.bottom * h)));
  return { x, y, width: x2 - x, height: y2 - y };
}

const CROP_TIMEOUT_MS = 60_000;

/**
 * 调原生按归一化裁剪矩形裁剪刚拍的图片，重新缩放落盘为新的 `clip-question-*.png`。
 * 返回裁剪后的新图片信息（原生成功后原临时图会被删除）。
 */
export function cropQuestionImage(
  fileName: string,
  rect: QuestionCropRect,
): Promise<CapturedQuestionImage> {
  const bridge = questionBridge();
  if (!bridge?.cropQuestionImage) {
    return Promise.reject(new Error("当前环境不支持裁剪（仅 Android APK 可用）"));
  }
  const clean = clampQuestionCropRect(rect);
  return new Promise((resolve, reject) => {
    const win = window as unknown as { __onNativeQuestionCropped?: (rawJson: string) => void };
    const prev = win.__onNativeQuestionCropped;
    let settled = false;
    const cleanup = () => {
      if (prev) win.__onNativeQuestionCropped = prev;
      else delete win.__onNativeQuestionCropped;
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("裁剪超时，请重试"));
    }, CROP_TIMEOUT_MS);
    win.__onNativeQuestionCropped = (rawJson: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      try {
        const parsed = JSON.parse(rawJson) as {
          ok?: boolean;
          error?: string;
          fileName?: string;
          path?: string;
          width?: number;
          height?: number;
        };
        if (!parsed.ok || !parsed.fileName) {
          reject(new Error(parsed.error || "裁剪失败，请重试"));
          return;
        }
        resolve({
          fileName: parsed.fileName,
          path: parsed.path ?? "",
          width: parsed.width ?? 0,
          height: parsed.height ?? 0,
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error("解析裁剪结果失败"));
      }
    };
    try {
      bridge.cropQuestionImage?.(
        fileName,
        clean.left,
        clean.top,
        clean.right,
        clean.bottom,
      );
    } catch (err) {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        cleanup();
        reject(err instanceof Error ? err : new Error("裁剪失败，请重试"));
      }
    }
  });
}

/** 题面文字（离线 OCR 结果，可手动改）：去首尾空白并截到 4000 字；没识别到字时给 Harness 一句明确说明。 */
export function buildQuestionMarkdown(text: string): string {
  const trimmed = text.trim().slice(0, 4000);
  return trimmed || "（图片拍题：离线 OCR 未识别到文字，请看任务截图里的题目。）";
}

/**
 * 投递回执文案：
 * - developer = false（默认学习模式）：白话提示「已发给电脑 / 暂存在本机」，不暴露 MCP / Hub / 同步通道等术语；
 * - developer = true（Developer 模式）：保留原有的直投云端 MCP 队列回执原文。
 */
export function describeQuestionDelivery(
  result: { ok: boolean; message?: string },
  developer = false,
): { ok: boolean; text: string } {
  if (developer) {
    if (result.ok) {
      return { ok: true, text: `已直投云端 MCP 队列：${result.message || "同步完成"}` };
    }
    const reason = (result.message || "").trim();
    if (reason.includes("未配置同步通道")) {
      return { ok: false, text: "已加入待整理队列；还没有配置云端 / 局域网同步 Hub，配置后会自动投递" };
    }
    return {
      ok: false,
      text: `已加入待整理队列，但暂未投递成功${reason ? `（${reason}）` : ""}；稍后自动同步会重试`,
    };
  }
  if (result.ok) {
    return { ok: true, text: "已发给电脑，整理好后会把笔记和闪卡写回知枢" };
  }
  const reason = (result.message || "").trim();
  if (reason.includes("未配置同步通道")) {
    return { ok: false, text: "电脑暂未连接，题目已暂存在本机，连上电脑后会自动整理" };
  }
  return { ok: false, text: "电脑暂时连不上，题目已暂存在本机，稍后会自动重试" };
}
