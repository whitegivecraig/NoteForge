/**
 * v2.1 Batch 1 布局模式纯函数：供 App.tsx 与 qa/pure 测试共同复用。
 *
 * 目标设备：主流安卓平板竖屏 CSS 视口约 826×1238、横屏约 1238×826。
 * 触屏平板横屏（width >= 1024 且 width >= height）启用常驻左课程栏，
 * 只有竖屏 / 窄屏才退化为浮层抽屉，避免横屏把主区挤成「竖版拉宽套壳」。
 */

/** 侧栏是否以浮层抽屉呈现（true = 浮层抽屉；false = 静态常驻左课程栏）。 */
export function shouldOverlaySidebar(
  width: number,
  height: number,
  isCoarsePointer: boolean,
): boolean {
  if (!(width >= 1024)) return true;
  if (!isCoarsePointer) return false;
  // 触屏仅在竖屏（width < height）使用浮层抽屉；横屏（含正方形）启用常驻侧栏。
  return width < height;
}

/** 是否为矮屏横版（平板横屏等）：width >= 1024 且 0 < height <= 900。 */
export function isCompactLandscapeHeight(width: number, height: number): boolean {
  return width >= 1024 && height > 0 && height <= 900;
}

/**
 * v2.3.0 手机版（同源 APK 口袋精简模式）：
 * CSS 视口宽度 < 640px 视为手机布局 —— 自动切到底部单手 Tab 栏（今日 / 复习 / 单词 / 拍题 / 我的），
 * 并默认隐藏手写工具栏、分屏与复杂力导向图谱。平板（≥ 640）与桌面完全不受影响。
 */
export const PHONE_LAYOUT_MAX_WIDTH = 640;

export function isPhoneLayout(width: number): boolean {
  return width > 0 && width < PHONE_LAYOUT_MAX_WIDTH;
}

export type PhoneTabId = "today" | "review" | "vocab" | "capture" | "me";

export interface PhoneTabInput {
  viewMode: string;
  activeTab: string;
  /** 拍题面板是否打开。 */
  captureOpen?: boolean;
  /** 设置（「我的」）弹层是否打开。 */
  toolsOpen?: boolean;
}

/**
 * 手机底部单手 Tab 栏当前高亮项：
 * 今日 = 首页；复习 = 课程工作区闪卡页（到期复习队列）；单词 = 单词本；
 * 拍题 = 拍题面板；我的 = 设置弹层。深页（笔记 / 阅读 / AI / 学习 Web）不高亮任何主 Tab。
 */
export function phoneTabActive(input: PhoneTabInput): PhoneTabId | null {
  if (input.captureOpen) return "capture";
  if (input.toolsOpen) return "me";
  if (input.viewMode === "home") return "today";
  if (input.viewMode === "vocab") return "vocab";
  if (input.viewMode === "course" && input.activeTab === "flashcards") return "review";
  return null;
}