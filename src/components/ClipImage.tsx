import { useEffect, useState } from "react";
import { api } from "../lib/api";

export const CLIP_SCHEME = "noteforge-clip://";

/** Extract the basename from a clip path stored in an excerpt or markdown URL. */
export function clipFileNameFromPath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  if (normalized.startsWith(CLIP_SCHEME)) {
    return normalized.slice(CLIP_SCHEME.length).split(/[?#]/)[0] ?? "";
  }
  const parts = normalized.split("/");
  return parts[parts.length - 1] ?? "";
}

export function clipMarkdownSrc(fileName: string): string {
  return `${CLIP_SCHEME}${fileName}`;
}

interface ClipImageProps {
  src?: string;
  fileName?: string;
  alt?: string;
  className?: string;
}

/**
 * Renders a reader screenshot saved under the app data `clips/` directory.
 * Files live outside the web root, so they are loaded through `read_clip_image`
 * and cached per filename for the lifetime of the page.
 */
export function ClipImage({ src = "", fileName, alt = "截图", className }: ClipImageProps) {
  const resolvedName = fileName || clipFileNameFromPath(src);
  const isClip = Boolean(resolvedName);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isClip) {
      setDataUrl(null);
      setFailed(false);
      return;
    }
    let cancelled = false;
    setDataUrl(null);
    setFailed(false);
    api
      .readClipImage(resolvedName)
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [isClip, resolvedName]);

  if (isClip) {
    if (failed) {
      return (
        <span className="inline-flex items-center rounded-lg border border-dashed border-ink-900/15 bg-paper-50/60 px-2 py-1 text-meta text-ink-400">
          截图文件不在此设备：{resolvedName}
        </span>
      );
    }
    if (!dataUrl) {
      return (
        <span className="inline-flex items-center rounded-lg border border-ink-900/10 bg-paper-50/60 px-2 py-1 text-meta text-ink-400">
          正在加载截图…
        </span>
      );
    }
    return (
      <img
        src={dataUrl}
        alt={alt}
        className={className ?? "my-2 max-h-80 max-w-full rounded-lg border border-ink-900/10 bg-paper-50 object-contain"}
      />
    );
  }

  if (/^(https?:|data:|blob:)/i.test(src)) {
    return (
      <img
        src={src}
        alt={alt}
        className={className ?? "my-2 max-h-80 max-w-full rounded-lg border border-ink-900/10 bg-paper-50 object-contain"}
      />
    );
  }

  return (
    <span className="inline-flex items-center rounded-lg border border-dashed border-ink-900/15 bg-paper-50/60 px-2 py-1 text-meta text-ink-400">
      {alt || "图片"}（外部路径：{src || "未知"}）
    </span>
  );
}