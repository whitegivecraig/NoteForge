import { api } from "./api";

type ExternalLinkBridge = {
  NoteForgeNative?: { openExternalUrl?: (target: string) => void };
};

/**
 * 用系统能力打开外部链接：Android 原生桥 → Tauri 系统浏览器 → 浏览器新窗口。
 * 设置 → 诊断的「检查更新」和启动后的更新提醒弹窗共用同一套打开逻辑。
 */
export async function openExternalLink(url: string): Promise<"bridge" | "tauri" | "window"> {
  if (typeof window === "undefined") {
    throw new Error("当前环境不支持打开外部链接");
  }
  const bridge = (window as unknown as ExternalLinkBridge).NoteForgeNative;
  if (bridge?.openExternalUrl) {
    bridge.openExternalUrl(url);
    return "bridge";
  }
  if ("__TAURI_INTERNALS__" in window) {
    await api.openExternalUrl(url);
    return "tauri";
  }
  window.open(url, "_blank", "noopener,noreferrer");
  return "window";
}
