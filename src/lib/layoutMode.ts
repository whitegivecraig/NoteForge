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