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
