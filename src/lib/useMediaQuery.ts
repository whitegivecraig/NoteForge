import { useEffect, useState } from "react";

/** 订阅 CSS 媒体查询，窗口尺寸 / 旋转 / 设备模拟变化时实时更新。 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", update);
    }
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      if (typeof media.removeEventListener === "function") {
        media.removeEventListener("change", update);
      }
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, [query]);

  return matches;
}

/** lg 断点（>= 1024px）是否生效：平板横屏 / 桌面的双栏工作台只在这里启用。 */
export function useIsLgViewport(): boolean {
  return useMediaQuery("(min-width: 1024px)");
}

/** 是否为触屏粗指针（Android 平板 / 手机）：决定笔记 Master-Detail 是否启用，桌面细指针保持原卡片流。 */
export function useIsCoarsePointer(): boolean {
  return useMediaQuery("(pointer: coarse)");
}