/**
 * v2.5.0 渐进式披露：默认学习模式 / Developer 模式。
 * - 仅按设备生效的 localStorage 偏好（`noteforge:developer-mode`），默认关闭；
 * - 不写数据库、不参与任何跨端同步；
 * - 纯模块（不依赖 React / Tauri），可被 qa/pure 直接 import 测试。
 */
export const DEVELOPER_MODE_STORAGE_KEY = "noteforge:developer-mode";
export const DEVELOPER_MODE_EVENT = "noteforge:developer-mode-change";

/** 归一化任意存储值：仅 "1" / "true" / "on"（忽略大小写与空白）视为开启。 */
export function normalizeDeveloperMode(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "on";
}

/** 读取本机 Developer 模式开关；存储不可用时按关闭（默认学习模式）处理。 */
export function readDeveloperMode(
  storage?: { getItem(key: string): string | null } | null,
): boolean {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof localStorage !== "undefined"
          ? localStorage
          : null;
    if (!store) return false;
    return normalizeDeveloperMode(store.getItem(DEVELOPER_MODE_STORAGE_KEY));
  } catch {
    return false;
  }
}

/** 保存开关并广播变更事件，让所有 `useDeveloperMode()` 组件立即重渲染。 */
export function saveDeveloperMode(enabled: boolean): boolean {
  const next = normalizeDeveloperMode(enabled);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(DEVELOPER_MODE_STORAGE_KEY, next ? "1" : "0");
    }
  } catch {
    // storage unavailable: the mode still applies for this session
  }
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new Event(DEVELOPER_MODE_EVENT));
    }
  } catch {
    // non-browser test environment
  }
  return next;
}
