import { useRef, useState } from "react";

// 框选截图覆盖层：矩形类型、指针框选交互与可视框（从 DocumentReader.tsx 原样抽离）。

export type ClipRect = { x: number; y: number; w: number; h: number };

// Screenshot notes are image-only, so their words never reach full-text search.
// Cache the platform OCR capability once: when the local engine is unavailable
// we skip OCR entirely instead of logging a failure on every screenshot.

export function ClipOverlay({
  onCaptured,
  hint = "拖拽框选要记入笔记的区域",
}: {
  onCaptured: (rect: ClipRect) => void;
  hint?: string;
}) {
  const [draft, setDraft] = useState<ClipRect | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const pointerRef = useRef<number | null>(null);

  const pointFromEvent = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: bounds.width > 0 ? Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)) : 0,
      y: bounds.height > 0 ? Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)) : 0,
    };
  };

  const handleDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = pointFromEvent(event);
    startRef.current = start;
    pointerRef.current = event.pointerId;
    setDraft({ x: start.x, y: start.y, w: 0, h: 0 });
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // pointer capture is best-effort
    }
  };

  const handleMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start || pointerRef.current !== event.pointerId) return;
    event.preventDefault();
    const next = pointFromEvent(event);
    setDraft({
      x: Math.min(start.x, next.x),
      y: Math.min(start.y, next.y),
      w: Math.abs(next.x - start.x),
      h: Math.abs(next.y - start.y),
    });
  };

  const handleUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start || pointerRef.current !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    startRef.current = null;
    pointerRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const end = pointFromEvent(event);
    const rect: ClipRect = {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      w: Math.abs(end.x - start.x),
      h: Math.abs(end.y - start.y),
    };
    setDraft(null);
    // Ignore accidental clicks / hairline drags (< 8 CSS px either direction).
    if (bounds.width > 0 && bounds.height > 0 && rect.w * bounds.width >= 8 && rect.h * bounds.height >= 8) {
      onCaptured(rect);
    }
  };

  const handleCancel = () => {
    startRef.current = null;
    pointerRef.current = null;
    setDraft(null);
  };

  return (
    <div
      data-nf-clip-overlay="true"
      className="absolute inset-0 z-50 cursor-crosshair touch-none select-none"
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleCancel}
      onContextMenu={(event) => event.preventDefault()}
    >
      {draft && draft.w > 0.004 && draft.h > 0.004 ? (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="absolute rounded-[2px] border-2 border-amber-500 bg-amber-400/15"
            style={{
              left: `${draft.x * 100}%`,
              top: `${draft.y * 100}%`,
              width: `${draft.w * 100}%`,
              height: `${draft.h * 100}%`,
              boxShadow: "0 0 0 9999px rgba(20, 34, 56, 0.22)",
            }}
          />
        </div>
      ) : (
        <span className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-ink-900/85 px-3 py-1 text-meta font-semibold text-paper-50 shadow-sm">
          {hint}
        </span>
      )}
    </div>
  );
}

