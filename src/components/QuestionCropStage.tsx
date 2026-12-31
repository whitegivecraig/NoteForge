import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { api } from "../lib/api";
import {
  applyQuestionCropHandle,
  type QuestionCropHandle,
  type QuestionCropRect,
} from "../lib/phoneCapture";
import { LoaderIcon } from "./Icons";

interface QuestionCropStageProps {
  fileName: string;
  rect: QuestionCropRect;
  onChange: (next: QuestionCropRect) => void;
}

const CORNER_HANDLES: Array<{ id: QuestionCropHandle; label: string; x: "left" | "right"; y: "top" | "bottom" }> = [
  { id: "nw", label: "左上角", x: "left", y: "top" },
  { id: "ne", label: "右上角", x: "right", y: "top" },
  { id: "sw", label: "左下角", x: "left", y: "bottom" },
  { id: "se", label: "右下角", x: "right", y: "bottom" },
];

const EDGE_HANDLES: Array<{ id: QuestionCropHandle; label: string }> = [
  { id: "top", label: "上边" },
  { id: "bottom", label: "下边" },
  { id: "left", label: "左边" },
  { id: "right", label: "右边" },
];

/**
 * v2.5.0 手机拍题「极速框选裁剪」舞台（纯 Web 交互）：
 * - 直接铺一张原图 + 半透明遮罩标出裁剪框；
 * - 单指拖动四角（同时挪两条边）或四边（只挪一条边）；
 * - 坐标换算交给 `applyQuestionCropHandle` 纯函数（qa/pure 覆盖），
 *   确认后由父组件调原生裁剪并重新落盘。
 */
export function QuestionCropStage({ fileName, rect, onChange }: QuestionCropStageProps) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const rectRef = useRef(rect);
  rectRef.current = rect;
  const dragRef = useRef<{ handle: QuestionCropHandle; pointerId: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSrc(null);
    setFailed(false);
    api
      .readClipImage(fileName)
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [fileName]);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const drag = dragRef.current;
    const box = boxRef.current;
    if (!drag || !box) return;
    const bounds = box.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const x = (clientX - bounds.left) / bounds.width;
    const y = (clientY - bounds.top) / bounds.height;
    onChange(applyQuestionCropHandle(rectRef.current, drag.handle, x, y));
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current) return;
    const target = (event.target as HTMLElement | null)?.closest?.("[data-crop-handle]") as HTMLElement | null;
    const handle = target?.dataset.cropHandle as QuestionCropHandle | undefined;
    if (!handle) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* 合成事件里没有真实指针时忽略捕获 */
    }
    dragRef.current = { handle, pointerId: event.pointerId };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    updateFromPointer(event.clientX, event.clientY);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };

  if (failed) {
    return (
      <p
        data-testid="phone-capture-crop-failed"
        className="rounded-xl border border-dashed border-ink-900/15 bg-paper-100 px-3 py-6 text-center text-meta text-ink-500"
      >
        题目截图加载失败：{fileName}
      </p>
    );
  }
  if (!src) {
    return (
      <p className="flex items-center justify-center gap-2 rounded-xl bg-paper-100 px-3 py-10 text-meta text-ink-500">
        <LoaderIcon className="h-4 w-4 animate-spin" />
        正在加载题目截图…
      </p>
    );
  }

  const midX = ((rect.left + rect.right) / 2) * 100;
  const midY = ((rect.top + rect.bottom) / 2) * 100;

  const edgeStyle = (id: QuestionCropHandle): CSSProperties => {
    switch (id) {
      case "top":
        return { left: `${midX}%`, top: `${rect.top * 100}%`, width: 56, height: 30, transform: "translate(-50%, -50%)" };
      case "bottom":
        return { left: `${midX}%`, top: `${rect.bottom * 100}%`, width: 56, height: 30, transform: "translate(-50%, -50%)" };
      case "left":
        return { left: `${rect.left * 100}%`, top: `${midY}%`, width: 30, height: 56, transform: "translate(-50%, -50%)" };
      default:
        return { left: `${rect.right * 100}%`, top: `${midY}%`, width: 30, height: 56, transform: "translate(-50%, -50%)" };
    }
  };

  return (
    <div className="flex justify-center">
      <div
        ref={boxRef}
        className="relative max-w-full touch-none select-none overflow-hidden rounded-xl bg-ink-900 leading-none"
      >
        <img
          src={src}
          alt="拍题裁剪"
          draggable={false}
          className="pointer-events-none block max-h-[46vh] max-w-full select-none object-contain"
        />
        {/* 裁剪框外的压暗遮罩 */}
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute inset-x-0 top-0 bg-ink-900/55" style={{ height: `${rect.top * 100}%` }} />
          <div className="absolute inset-x-0 bottom-0 bg-ink-900/55" style={{ height: `${(1 - rect.bottom) * 100}%` }} />
          <div
            className="absolute left-0 bg-ink-900/55"
            style={{
              top: `${rect.top * 100}%`,
              height: `${(rect.bottom - rect.top) * 100}%`,
              width: `${rect.left * 100}%`,
            }}
          />
          <div
            className="absolute right-0 bg-ink-900/55"
            style={{
              top: `${rect.top * 100}%`,
              height: `${(rect.bottom - rect.top) * 100}%`,
              width: `${(1 - rect.right) * 100}%`,
            }}
          />
        </div>
        {/* 裁剪框描边 */}
        <div
          className="pointer-events-none absolute rounded-md border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.35)]"
          style={{
            left: `${rect.left * 100}%`,
            top: `${rect.top * 100}%`,
            width: `${(rect.right - rect.left) * 100}%`,
            height: `${(rect.bottom - rect.top) * 100}%`,
          }}
        />
        {/* 手势层：四角 + 四边手柄 */}
        <div
          data-testid="phone-capture-crop-stage"
          className="absolute inset-0 touch-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          {EDGE_HANDLES.map(({ id, label }) => (
            <div
              key={id}
              data-crop-handle={id}
              aria-label={`拖动${label}`}
              className="absolute flex cursor-grab touch-none items-center justify-center"
              style={edgeStyle(id)}
            >
              {id === "top" || id === "bottom" ? (
                <span className="pointer-events-none block h-1.5 w-10 rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.25)]" />
              ) : (
                <span className="pointer-events-none block h-10 w-1.5 rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.25)]" />
              )}
            </div>
          ))}
          {CORNER_HANDLES.map(({ id, label, x, y }) => (
            <div
              key={id}
              data-crop-handle={id}
              aria-label={`拖动${label}`}
              className="absolute flex h-10 w-10 cursor-grab touch-none items-center justify-center"
              style={{
                left: `${(x === "left" ? rect.left : rect.right) * 100}%`,
                top: `${(y === "top" ? rect.top : rect.bottom) * 100}%`,
                transform: "translate(-50%, -50%)",
              }}
            >
              <span className="pointer-events-none block h-5 w-5 rounded-md border-2 border-white bg-ocean-600/85 shadow-[0_0_0_1px_rgba(0,0,0,0.3)]" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
