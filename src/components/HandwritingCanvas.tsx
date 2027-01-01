import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { api, type AnnotationItem, type AnnotationType } from "../lib/api";
import { errorMessage } from "../lib/format";
import type { MappedNativeStroke } from "../lib/nativeInk";
import { EraserIcon, LoaderIcon, PenLineIcon, TrashIcon } from "./Icons";

// ---------------------------------------------------------------------------
// Geometry helpers — strokes are stored as normalized (0..1) coordinates so a
// page can be re-rendered at any zoom level / device pixel ratio.
// ---------------------------------------------------------------------------

interface StrokeGeometry {
  points: [number, number][];
  width: number;
}

interface DrawableStroke {
  key: string;
  annoType: AnnotationType;
  color: string;
  geometry: StrokeGeometry;
}

const PEN_COLORS = [
  { value: "#142238", label: "墨黑" },
  { value: "#a8422d", label: "朱红" },
  { value: "#3d5d82", label: "海蓝" },
  { value: "#f59e0b", label: "荧光黄" },
] as const;

const LINE_WIDTHS = [2, 4, 8] as const;

export type DrawMode = "pen" | "highlighter" | "eraser";
export type LineWidth = number;

const HIGHLIGHTER_SCALE = 2.5;
const MIN_POINT_DISTANCE = 0.0022;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function parseGeometry(raw: string): StrokeGeometry | null {
  try {
    const parsed = JSON.parse(raw) as { points?: unknown; width?: unknown };
    if (!parsed || !Array.isArray(parsed.points)) return null;
    const points: [number, number][] = [];
    for (const entry of parsed.points) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const x = Number(entry[0]);
      const y = Number(entry[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      points.push([clamp01(x), clamp01(y)]);
    }
    if (points.length === 0) return null;
    const width = Number(parsed.width);
    return { points, width: Number.isFinite(width) && width > 0 ? width : 2 };
  } catch {
    return null;
  }
}

function strokeAlpha(annoType: AnnotationType): number {
  switch (annoType) {
    case "highlight":
      return 0.35;
    case "underline":
      return 0.9;
    default:
      return 1;
  }
}

function appendPoint(points: [number, number][], next: [number, number]): void {
  const last = points[points.length - 1];
  if (
    last &&
    Math.abs(last[0] - next[0]) < MIN_POINT_DISTANCE &&
    Math.abs(last[1] - next[1]) < MIN_POINT_DISTANCE
  ) {
    return;
  }
  points.push(next);
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  geometry: StrokeGeometry,
  color: string,
  alpha: number,
  cssWidth: number,
  cssHeight: number,
): void {
  const { points, width } = geometry;
  if (points.length === 0) return;
  const scaled = points.map(
    ([x, y]) => [x * cssWidth, y * cssHeight] as [number, number],
  );

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (scaled.length === 1) {
    const [x, y] = scaled[0];
    ctx.beginPath();
    ctx.arc(x, y, Math.max(width / 2, 0.8), 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(scaled[0][0], scaled[0][1]);
    for (let i = 1; i < scaled.length - 1; i += 1) {
      const [cx, cy] = scaled[i];
      const [nx, ny] = scaled[i + 1];
      ctx.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
    }
    const last = scaled[scaled.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export interface HandwritingCanvasProps {
  documentId: string;
  pageNumber: number;
  width: number;
  height: number;
  enabled: boolean;
  annotations: AnnotationItem[];
  onStrokeSaved: (item: AnnotationItem) => void;
  onAnnotationsCleared: () => void;
  onUndoLast: (id: string) => Promise<void>;
  /** When true, renders a slim left vertical pen rail (TouchNotes style) while enabled. */
  railMode?: boolean;
  /** Optional flex-row host element in the parent reader so the rail sits cleanly below the top bar without overlapping content. */
  railContainer?: HTMLElement | null;
  /** v2.3.0 手机版：手写工具栏默认收起时为 true —— 仍渲染画布，但不渲染左侧笔栏（由阅读器的「笔栏」按钮展开）。 */
  railHidden?: boolean;
  /**
   * Unified reader rail (parity with the Android native ink page's left rail):
   * adds a top 「划词」 entry and, while 划词 mode is active, lets tapping any
   * pen tool / width / color switch the reader back to 手写 mode.
   */
  selectMode?: {
    active: boolean;
    onSelect: () => void;
    onEnterInk: () => void;
  };
  /** When true, renders only the raw <canvas> without its own toolbar or rail (for multi-page PDF stacks). */
  hideChrome?: boolean;
  /** Optional shared tool state controlled by parent when hideChrome is true. */
  externalTool?: {
    mode: DrawMode;
    color: string;
    lineWidth: LineWidth;
  };
  /** Double-tap pen/eraser toggle; when omitted the canvas toggles its local mode. */
  onToggleEraser?: () => void;
  /** Strokes projected from Android native ink (`noteforge_ink/*.json`). */
  readonlyStrokes?: MappedNativeStroke[];
  /** Optional handler to erase a synced Android native stroke by its source index. */
  onEraseNativeStroke?: (sourceIndex: number) => void;
}

export function HandwritingCanvas({
  documentId,
  pageNumber,
  width,
  height,
  enabled,
  annotations,
  onStrokeSaved,
  onAnnotationsCleared,
  onUndoLast,
  railMode = false,
  railContainer = null,
  railHidden = false,
  selectMode,
  hideChrome = false,
  externalTool,
  onToggleEraser,
  readonlyStrokes,
  onEraseNativeStroke,
}: HandwritingCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveStrokeRef = useRef<DrawableStroke | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const pointerRectRef = useRef<DOMRect | null>(null);
  const hasPenRef = useRef(false);
  const localKeyRef = useRef(0);
  /** True while the current stylus stroke is an eraser-end / side-button erase. */
  const penEraserRef = useRef(false);
  /** Client position of the active pointer down (used for tap / micro-dot detection). */
  const downClientRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  /** Previous pointerdown, for double-tap pen/eraser toggling. */
  const lastTapRef = useRef<{ time: number; x: number; y: number; moved: boolean } | null>(null);
  /** Last tiny dot created by a single tap so a double tap can undo it. */
  const microStrokeRef = useRef<{ item: AnnotationItem | null; canceled: boolean } | null>(null);

  const [localMode, setMode] = useState<DrawMode>("pen");
  const [localColor, setColor] = useState<string>(PEN_COLORS[0].value);
  const [localLineWidth, setLineWidth] = useState<LineWidth>(4);
  const mode = externalTool?.mode ?? localMode;
  const color = externalTool?.color ?? localColor;
  const lineWidth = externalTool?.lineWidth ?? localLineWidth;

  /** Strokes saved in this session that the parent has not echoed back yet. */
  const [pending, setPending] = useState<AnnotationItem[]>([]);
  /** Strokes currently being persisted (kept on screen to avoid flicker). */
  const [localStrokes, setLocalStrokes] = useState<DrawableStroke[]>([]);
  const [savingCount, setSavingCount] = useState(0);
  const [undoing, setUndoing] = useState(false);
  const [redoing, setRedoing] = useState(false);
  const [undoStack, setUndoStack] = useState<
    Array<
      | { kind: "create"; item: AnnotationItem }
      | { kind: "erase"; items: AnnotationItem[] }
    >
  >([]);
  const [redoStack, setRedoStack] = useState<
    Array<
      | { kind: "create"; item: AnnotationItem }
      | { kind: "erase"; items: AnnotationItem[] }
    >
  >([]);
  const [clearing, setClearing] = useState(false);
  const erasedIdsRef = useRef<Set<string>>(new Set());
  const currentEraseBatchRef = useRef<AnnotationItem[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cssWidth = Math.max(1, Math.round(width));
  const cssHeight = Math.max(1, Math.round(height));

  const pageAnnotations = useMemo(
    () => annotations.filter((item) => item.pageNumber === pageNumber),
    [annotations, pageNumber],
  );

  /** Annotations for this page, de-duplicated against locally pending ones. */
  const savedStrokes = useMemo(() => {
    const seen = new Set<string>();
    const list: AnnotationItem[] = [];
    for (const item of [...pageAnnotations, ...pending]) {
      if (item.pageNumber !== pageNumber || seen.has(item.id)) continue;
      seen.add(item.id);
      list.push(item);
    }
    return list;
  }, [pageAnnotations, pending, pageNumber]);

  const drawables = useMemo<DrawableStroke[]>(() => {
    const list: DrawableStroke[] = [];
    for (const item of savedStrokes) {
      const geometry = parseGeometry(item.geometryJson);
      if (!geometry) continue;
      list.push({
        key: item.id,
        annoType: item.annoType,
        color: item.color,
        geometry,
      });
    }
    for (const stroke of localStrokes) list.push(stroke);
    return list;
  }, [savedStrokes, localStrokes]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Draw synced Android native ink first so desktop strokes layer cleanly on top
    // and both are captured together by composePagePng (clips & Harness).
    if (readonlyStrokes && readonlyStrokes.length > 0) {
      for (const ns of readonlyStrokes) {
        drawStroke(
          ctx,
          {
            points: ns.points,
            width: Math.max(1, ns.widthRatio * cssWidth),
          },
          ns.color,
          strokeAlpha(ns.annoType),
          cssWidth,
          cssHeight,
        );
      }
    }

    for (const stroke of drawables) {
      drawStroke(
        ctx,
        stroke.geometry,
        stroke.color,
        strokeAlpha(stroke.annoType),
        cssWidth,
        cssHeight,
      );
    }

    const live = liveStrokeRef.current;
    if (live) {
      drawStroke(
        ctx,
        live.geometry,
        live.color,
        strokeAlpha(live.annoType),
        cssWidth,
        cssHeight,
      );
    }
  }, [readonlyStrokes, drawables, cssWidth, cssHeight]);

  // Keep the backing store in sync with the CSS size / device pixel ratio.
  // 当页面非手写模式且没有任何笔迹时，释放 backing store（0×0），避免窗口缩放/分屏时
  // 为 7 个空白驻留页反复分配超大透明 2D canvas 显存。
  const hasAnyStrokes =
    drawables.length > 0 || (readonlyStrokes !== undefined && readonlyStrokes.length > 0);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!enabled && !hasAnyStrokes) {
      if (canvas.width !== 0) canvas.width = 0;
      if (canvas.height !== 0) canvas.height = 0;
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const targetWidth = Math.max(1, Math.round(cssWidth * dpr));
    const targetHeight = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width !== targetWidth) canvas.width = targetWidth;
    if (canvas.height !== targetHeight) canvas.height = targetHeight;
    redraw();
  }, [cssWidth, cssHeight, enabled, hasAnyStrokes, redraw]);

  // Drop locally pending strokes once the parent echoes them back.
  useEffect(() => {
    setPending((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.filter((item) => !annotations.some((a) => a.id === item.id));
      return next.length === prev.length ? prev : next;
    });
  }, [annotations]);

  // Reset transient state when switching document / page.
  useEffect(() => {
    liveStrokeRef.current = null;
    activePointerRef.current = null;
    penEraserRef.current = false;
    downClientRef.current = null;
    lastTapRef.current = null;
    microStrokeRef.current = null;
    setPending([]);
    setLocalStrokes([]);
    setUndoStack([]);
    setRedoStack([]);
    erasedIdsRef.current.clear();
    currentEraseBatchRef.current = [];
    setConfirmClear(false);
    setError(null);
  }, [documentId, pageNumber]);

  // Auto-dismiss the "clear page" confirmation.
  useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  const pointFromClient = useCallback(
    (clientX: number, clientY: number): [number, number] => {
      const rect = pointerRectRef.current ?? canvasRef.current?.getBoundingClientRect();
      if (!rect) return [0, 0];
      const x = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
      const y = rect.height > 0 ? (clientY - rect.top) / rect.height : 0;
      return [clamp01(x), clamp01(y)];
    },
    [],
  );

  const drawLiveSegment = useCallback(
    (stroke: DrawableStroke, from: [number, number], to: [number, number]) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const dpr = window.devicePixelRatio || 1;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = strokeAlpha(stroke.annoType);
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.geometry.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(from[0] * cssWidth, from[1] * cssHeight);
      ctx.lineTo(to[0] * cssWidth, to[1] * cssHeight);
      ctx.stroke();
      ctx.restore();
    },
    [cssWidth, cssHeight],
  );

  const eraseAtPoint = useCallback(
    (pt: [number, number]) => {
      const hitRadiusSq = 0.024 * 0.024;
      for (const stroke of savedStrokes) {
        if (erasedIdsRef.current.has(stroke.id)) continue;
        const geom = parseGeometry(stroke.geometryJson);
        if (!geom) continue;
        const hit = geom.points.some(([px, py]) => {
          const dx = px - pt[0];
          const dy = py - pt[1];
          return dx * dx + dy * dy <= hitRadiusSq;
        });
        if (hit) {
          erasedIdsRef.current.add(stroke.id);
          currentEraseBatchRef.current.push(stroke);
          void onUndoLast(stroke.id)
            .then(() => {
              setPending((prev) => prev.filter((item) => item.id !== stroke.id));
            })
            .catch((err) => {
              erasedIdsRef.current.delete(stroke.id);
              currentEraseBatchRef.current = currentEraseBatchRef.current.filter(
                (item) => item.id !== stroke.id,
              );
              setError(errorMessage(err));
            });
        }
      }
      if (onEraseNativeStroke && readonlyStrokes && readonlyStrokes.length > 0) {
        const hitIndices = new Set<number>();
        for (const ns of readonlyStrokes) {
          if (hitIndices.has(ns.sourceIndex)) continue;
          const hit = ns.points.some(([px, py]) => {
            const dx = px - pt[0];
            const dy = py - pt[1];
            return dx * dx + dy * dy <= hitRadiusSq;
          });
          if (hit) {
            hitIndices.add(ns.sourceIndex);
            onEraseNativeStroke(ns.sourceIndex);
          }
        }
      }
    },
    [savedStrokes, onUndoLast, onEraseNativeStroke, readonlyStrokes],
  );

  const isPenEraserEvent = (event: ReactPointerEvent<HTMLCanvasElement>) =>
    event.pointerType === "pen" &&
    (event.buttons === 32 || (event.buttons & 2) !== 0 || event.button === 5);

  /** Removes the tiny dot left by a tap right before toggling tools on double tap. */
  const removeMicroStroke = async (item: AnnotationItem) => {
    try {
      await onUndoLast(item.id);
      setPending((prev) => prev.filter((pendingItem) => pendingItem.id !== item.id));
      setUndoStack((prev) =>
        prev.filter((action) => !(action.kind === "create" && action.item.id === item.id)),
      );
      setRedoStack((prev) =>
        prev.filter((action) => !(action.kind === "create" && action.item.id === item.id)),
      );
    } catch {
      // Best-effort: the tiny dot simply stays if deletion fails.
    }
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!enabled) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // Basic palm rejection: once a stylus is detected, ignore bare touch strokes.
    if (event.pointerType === "pen") {
      hasPenRef.current = true;
    } else if (event.pointerType === "touch" && hasPenRef.current) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;

    const penEraser = isPenEraserEvent(event);
    const now = performance.now();
    const prevTap = lastTapRef.current;
    if (
      !penEraser &&
      prevTap &&
      now - prevTap.time < 320 &&
      !prevTap.moved &&
      Math.hypot(event.clientX - prevTap.x, event.clientY - prevTap.y) < 28
    ) {
      event.preventDefault();
      lastTapRef.current = null;
      downClientRef.current = null;
      // Undo the first tap's micro dot, then switch between pen and eraser.
      const micro = microStrokeRef.current;
      microStrokeRef.current = null;
      if (micro) {
        if (micro.item) {
          void removeMicroStroke(micro.item);
        } else {
          micro.canceled = true;
        }
      }
      if (onToggleEraser) onToggleEraser();
      else setMode(mode === "eraser" ? "pen" : "eraser");
      return;
    }

    event.preventDefault();
    pointerRectRef.current = canvas.getBoundingClientRect();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture is best-effort */
    }

    lastTapRef.current = penEraser
      ? null
      : { time: now, x: event.clientX, y: event.clientY, moved: false };
    downClientRef.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    penEraserRef.current = penEraser;

    activePointerRef.current = event.pointerId;
    if (mode === "eraser" || penEraser) {
      currentEraseBatchRef.current = [];
      eraseAtPoint(pointFromClient(event.clientX, event.clientY));
      return;
    }

    setRedoStack([]);
    const annoType: AnnotationType = mode === "highlighter" ? "highlight" : "ink";
    const strokeWidth = mode === "highlighter" ? lineWidth * HIGHLIGHTER_SCALE : lineWidth;
    const startPt = pointFromClient(event.clientX, event.clientY);
    liveStrokeRef.current = {
      key: "live",
      annoType,
      color,
      geometry: {
        points: [startPt],
        width: strokeWidth,
      },
    };
    drawLiveSegment(liveStrokeRef.current, startPt, startPt);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const tap = lastTapRef.current;
    if (tap && downClientRef.current?.pointerId === event.pointerId) {
      if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 10) {
        tap.moved = true;
      }
    }
    if (mode === "eraser" || penEraserRef.current) {
      if (activePointerRef.current !== event.pointerId) return;
      event.preventDefault();
      eraseAtPoint(pointFromClient(event.clientX, event.clientY));
      return;
    }
    const live = liveStrokeRef.current;
    if (!live || activePointerRef.current !== event.pointerId) return;
    event.preventDefault();

    const pts = live.geometry.points;
    const prev = pts[pts.length - 1];
    const next = pointFromClient(event.clientX, event.clientY);
    if (
      Math.abs(prev[0] - next[0]) < MIN_POINT_DISTANCE &&
      Math.abs(prev[1] - next[1]) < MIN_POINT_DISTANCE
    ) {
      return;
    }
    pts.push(next);
    drawLiveSegment(live, prev, next);
  };

  const cancelStroke = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (activePointerRef.current !== event.pointerId) return;
    const canvas = canvasRef.current;
    if (canvas) {
      try {
        canvas.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    }
    if (
      (mode === "eraser" || penEraserRef.current) &&
      currentEraseBatchRef.current.length > 0
    ) {
      const batch = currentEraseBatchRef.current;
      currentEraseBatchRef.current = [];
      setUndoStack((prev) => [...prev, { kind: "erase", items: batch }]);
      setRedoStack([]);
    }
    penEraserRef.current = false;
    downClientRef.current = null;
    activePointerRef.current = null;
    liveStrokeRef.current = null;
    pointerRectRef.current = null;
    redraw();
  };

  const finishStroke = async (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (
      (mode === "eraser" || penEraserRef.current) &&
      activePointerRef.current === event.pointerId
    ) {
      penEraserRef.current = false;
      downClientRef.current = null;
      activePointerRef.current = null;
      pointerRectRef.current = null;
      const canvas = canvasRef.current;
      if (canvas) {
        try {
          canvas.releasePointerCapture(event.pointerId);
        } catch {
          /* ignore */
        }
      }
      if (currentEraseBatchRef.current.length > 0) {
        const batch = currentEraseBatchRef.current;
        currentEraseBatchRef.current = [];
        setUndoStack((prev) => [...prev, { kind: "erase", items: batch }]);
        setRedoStack([]);
      }
      return;
    }
    const live = liveStrokeRef.current;
    if (!live || activePointerRef.current !== event.pointerId) return;

    const endPt = pointFromClient(event.clientX, event.clientY);
    const down = downClientRef.current;
    const movedFar = down
      ? Math.hypot(event.clientX - down.x, event.clientY - down.y) >= 10
      : true;
    if (movedFar && lastTapRef.current) lastTapRef.current.moved = true;
    downClientRef.current = null;
    activePointerRef.current = null;
    liveStrokeRef.current = null;
    pointerRectRef.current = null;
    const canvas = canvasRef.current;
    if (canvas) {
      try {
        canvas.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    }

    appendPoint(live.geometry.points, endPt);
    const points = live.geometry.points.map(
      ([x, y]) => [round4(x), round4(y)] as [number, number],
    );
    if (points.length === 0) {
      redraw();
      return;
    }

    // A tap (no real movement) leaves a tiny dot; remember it so a following
    // double tap can undo it when switching to eraser.
    const microRecord = movedFar ? null : { item: null as AnnotationItem | null, canceled: false };
    if (microRecord) microStrokeRef.current = microRecord;

    const localKey = `local-${(localKeyRef.current += 1)}`;
    const localStroke: DrawableStroke = {
      key: localKey,
      annoType: live.annoType,
      color: live.color,
      geometry: { points, width: live.geometry.width },
    };
    setLocalStrokes((prev) => [...prev, localStroke]);
    setSavingCount((count) => count + 1);
    setError(null);

    try {
      const item = await api.createAnnotation({
        documentId,
        pageNumber,
        annoType: live.annoType,
        color: live.color,
        geometryJson: JSON.stringify({ points, width: live.geometry.width }),
        comment: null,
      });
      if (microRecord?.canceled) {
        try {
          await onUndoLast(item.id);
        } catch {
          // Ignore: the dot is harmless if deletion fails.
        }
        return;
      }
      if (microRecord) microRecord.item = item;
      setPending((prev) => [...prev, item]);
      setUndoStack((prev) => [...prev, { kind: "create", item }]);
      onStrokeSaved(item);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLocalStrokes((prev) => prev.filter((stroke) => stroke.key !== localKey));
      setSavingCount((count) => Math.max(0, count - 1));
    }
  };

  const lastSavedItem =
    savedStrokes.length > 0 ? savedStrokes[savedStrokes.length - 1] : null;
  const lastSavedId = lastSavedItem?.id ?? null;
  const canUndo = undoStack.length > 0 || Boolean(lastSavedId);

  const handleUndo = async () => {
    if (undoing) return;
    if (undoStack.length === 0) {
      if (!lastSavedItem) return;
      setUndoing(true);
      setError(null);
      try {
        await onUndoLast(lastSavedItem.id);
        setPending((prev) => prev.filter((item) => item.id !== lastSavedItem.id));
        setRedoStack((prev) => [...prev, { kind: "create", item: lastSavedItem }]);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setUndoing(false);
      }
      return;
    }

    const action = undoStack[undoStack.length - 1];
    setUndoing(true);
    setError(null);
    try {
      if (action.kind === "create") {
        await onUndoLast(action.item.id);
        setPending((prev) => prev.filter((item) => item.id !== action.item.id));
        setUndoStack((prev) => prev.slice(0, -1));
        setRedoStack((prev) => [...prev, action]);
      } else {
        // Undo an eraser drag transaction: recreate every erased stroke in the batch.
        const recreatedItems: AnnotationItem[] = [];
        for (const item of action.items) {
          const recreated = await api.createAnnotation({
            documentId,
            pageNumber,
            annoType: item.annoType,
            color: item.color,
            geometryJson: item.geometryJson,
            comment: item.comment ?? null,
          });
          erasedIdsRef.current.delete(item.id);
          recreatedItems.push(recreated);
          setPending((prev) => [...prev, recreated]);
          onStrokeSaved(recreated);
        }
        setUndoStack((prev) => prev.slice(0, -1));
        setRedoStack((prev) => [...prev, { kind: "erase", items: recreatedItems }]);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUndoing(false);
    }
  };

  const handleRedo = async () => {
    if (redoStack.length === 0 || redoing) return;
    const action = redoStack[redoStack.length - 1];
    setRedoing(true);
    setError(null);
    try {
      if (action.kind === "create") {
        const item = action.item;
        const recreated = await api.createAnnotation({
          documentId,
          pageNumber,
          annoType: item.annoType,
          color: item.color,
          geometryJson: item.geometryJson,
          comment: item.comment ?? null,
        });
        setRedoStack((prev) => prev.slice(0, -1));
        setUndoStack((prev) => [...prev, { kind: "create", item: recreated }]);
        setPending((prev) => [...prev, recreated]);
        onStrokeSaved(recreated);
      } else {
        // Redo an eraser drag transaction: delete all strokes in the batch again.
        for (const item of action.items) {
          await onUndoLast(item.id);
          erasedIdsRef.current.add(item.id);
          setPending((prev) => prev.filter((p) => p.id !== item.id));
        }
        setRedoStack((prev) => prev.slice(0, -1));
        setUndoStack((prev) => [...prev, action]);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRedoing(false);
    }
  };

  const handleClear = async () => {
    if (clearing) return;
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    setClearing(true);
    setError(null);
    try {
      await api.clearPageAnnotations(documentId, pageNumber);
      setPending([]);
      setLocalStrokes([]);
      setUndoStack([]);
      setRedoStack([]);
      onAnnotationsCleared();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setClearing(false);
    }
  };

  // Keyboard shortcuts: Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redo.
  const undoFnRef = useRef(handleUndo);
  const redoFnRef = useRef(handleRedo);
  undoFnRef.current = handleUndo;
  redoFnRef.current = handleRedo;
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        void undoFnRef.current();
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        void redoFnRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);

  const modeButtonClass = (active: boolean) =>
    `inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-meta font-semibold transition ${
      active ? "bg-paper-50 text-ink-800 shadow-sm" : "text-ink-400 hover:text-ink-700"
    }`;

  const widthButtonClass = (active: boolean) =>
    `grid h-7 w-7 place-items-center rounded-lg transition ${
      active ? "bg-paper-50 shadow-sm" : "hover:bg-paper-50/70"
    }`;

  const busy = savingCount > 0;

  if (hideChrome) {
    return (
      <canvas
        ref={canvasRef}
        aria-label={`第 ${pageNumber} 页手写批注画布`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => void finishStroke(event)}
        onPointerCancel={cancelStroke}
        onLostPointerCapture={(event) => void finishStroke(event)}
        className={`block ${enabled ? "cursor-crosshair" : "pointer-events-none"}`}
        style={{
          touchAction: "none",
          width: `${cssWidth}px`,
          height: `${cssHeight}px`,
        }}
      />
    );
  }

  if (railMode) {
    // 与 PDF 阅读器保持一致：仅在手写模式（enabled=true）下显示左侧笔栏；
    // 划词模式下只保留只读笔迹画布，不残留笔栏也不遮挡正文/顶栏。
    const inSelectMode = Boolean(selectMode?.active);
    const toolEnabled = enabled || inSelectMode;
    const ensureInkMode = () => {
      if (inSelectMode) selectMode?.onEnterInk();
    };
    const railEl = enabled && !railHidden ? (
      <aside
        aria-label="手写工具栏"
        className={
          railContainer
            ? "pointer-events-auto flex w-12 shrink-0 flex-col items-center overflow-y-auto border-r border-ink-900/10 bg-paper-50 py-2.5"
            : "pointer-events-auto fixed bottom-0 left-0 top-12 z-50 flex w-12 flex-col items-center overflow-y-auto border-r border-ink-900/10 bg-paper-50 py-2.5"
        }
      >
          {selectMode && (
            <>
              <button
                type="button"
                onClick={() => selectMode.onSelect()}
                aria-pressed={inSelectMode}
                title="划词"
                aria-label="划词"
                className={`nf-compact-btn grid h-9 w-[38px] shrink-0 place-items-center rounded-lg text-[10.5px] font-bold transition ${
                  inSelectMode
                    ? "bg-ink-600 text-paper-50 shadow-sm"
                    : "bg-ink-500/10 text-ink-600 ring-1 ring-ink-500/20 hover:bg-ink-500/15"
                }`}
              >
                划词
              </button>
              <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-ink-900/10" aria-hidden="true" />
            </>
          )}

          {(
            [
              { id: "pen", short: "笔", label: "钢笔" },
              { id: "highlighter", short: "荧", label: "荧光笔" },
              { id: "eraser", short: "擦", label: "橡皮擦" },
            ] as const
          ).map((tool) => {
            const active = !inSelectMode && mode === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => {
                  ensureInkMode();
                  setMode(tool.id);
                }}
                aria-pressed={active}
                disabled={!toolEnabled}
                title={tool.label}
                aria-label={tool.label}
                className={`nf-compact-btn mb-1.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[13px] font-bold transition ${
                  active ? "bg-ink-900 text-paper-50 shadow-sm" : "text-ink-500 hover:bg-ink-900/[0.06]"
                } disabled:opacity-40`}
              >
                {tool.short}
              </button>
            );
          })}

          <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-ink-900/10" aria-hidden="true" />

          {LINE_WIDTHS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => {
                ensureInkMode();
                setLineWidth(option);
              }}
              disabled={!toolEnabled}
              title={`线宽 ${option}`}
              aria-label={`线宽 ${option}`}
              aria-pressed={lineWidth === option}
              className={`nf-compact-btn mb-1 grid h-[34px] w-[34px] shrink-0 place-items-center rounded-lg transition ${
                lineWidth === option ? "bg-paper-50 shadow-sm ring-1 ring-ink-900/20" : "hover:bg-ink-900/[0.04]"
              } disabled:opacity-40`}
            >
              <span
                className="block rounded-full bg-ink-900"
                style={{ width: option * 1.8 + 3, height: option * 1.8 + 3 }}
              />
            </button>
          ))}

          <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-ink-900/10" aria-hidden="true" />

          {PEN_COLORS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => {
                ensureInkMode();
                setColor(option.value);
              }}
              disabled={!toolEnabled}
              title={option.label}
              aria-label={`${option.label} ${option.value}`}
              aria-pressed={color === option.value}
              className={`nf-compact-btn mb-2.5 h-[26px] w-[26px] shrink-0 rounded-full transition disabled:opacity-40 ${
                color === option.value
                  ? "border-[3px] border-ink-900"
                  : "border border-black/15 hover:border-ink-900/35"
              }`}
              style={{ backgroundColor: option.value }}
            />
          ))}

          <div className="mb-2.5 mt-1.5 h-px w-6 shrink-0 bg-ink-900/10" aria-hidden="true" />
          <div className="flex shrink-0 flex-col items-center gap-1.5 pt-1">
            {busy && <LoaderIcon className="h-3.5 w-3.5 animate-spin text-ink-400" />}
            <button
              type="button"
              onClick={() => void handleUndo()}
              disabled={!enabled || !canUndo || undoing}
              title="撤销"
              aria-label="撤销"
              className="nf-compact-btn grid h-8 w-8 place-items-center rounded-lg text-sm font-bold text-ink-600 hover:bg-ink-900/[0.06] disabled:opacity-35"
            >
              ↶
            </button>
            <button
              type="button"
              onClick={() => void handleRedo()}
              disabled={!enabled || redoStack.length === 0 || redoing}
              title="重做"
              aria-label="重做"
              className="nf-compact-btn grid h-8 w-8 place-items-center rounded-lg text-sm font-bold text-ink-600 hover:bg-ink-900/[0.06] disabled:opacity-35"
            >
              ↷
            </button>
            <button
              type="button"
              onClick={() => void handleClear()}
              disabled={!enabled || clearing || savedStrokes.length === 0}
              title={confirmClear ? "再次点击确认清空本页" : "清空本页"}
              aria-label={confirmClear ? "确认清空本页" : "清空本页"}
              className={`nf-compact-btn grid h-8 w-8 place-items-center rounded-lg transition hover:bg-vermilion-500/10 disabled:opacity-35 ${
                confirmClear ? "bg-vermilion-500/15 text-vermilion-600" : "text-ink-500"
              }`}
            >
              <TrashIcon className="h-3.5 w-3.5" />
            </button>
          </div>
      </aside>
    ) : null;

    return (
      <>
        {railEl && (railContainer ? createPortal(railEl, railContainer) : railEl)}

        <canvas
          ref={canvasRef}
          aria-label={`第 ${pageNumber} 页手写批注画布`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(event) => void finishStroke(event)}
          onPointerCancel={cancelStroke}
          onLostPointerCapture={(event) => void finishStroke(event)}
          className={`block ${enabled ? "cursor-crosshair" : "pointer-events-none"}`}
          style={{
            touchAction: "none",
            width: `${cssWidth}px`,
            height: `${cssHeight}px`,
          }}
        />
      </>
    );
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-2xl border border-ink-900/12 bg-paper-50 px-2.5 py-2 shadow-sm">
        <div className="flex items-center gap-1 rounded-xl bg-ink-900/[0.05] p-1">
          <button
            type="button"
            onClick={() => setMode("pen")}
            aria-pressed={mode === "pen"}
            disabled={!enabled}
            className={modeButtonClass(mode === "pen")}
          >
            <PenLineIcon className="h-3.5 w-3.5" />
            笔
          </button>
          <button
            type="button"
            onClick={() => setMode("highlighter")}
            aria-pressed={mode === "highlighter"}
            disabled={!enabled}
            className={modeButtonClass(mode === "highlighter")}
          >
            <span className="h-1.5 w-3.5 rounded-full bg-amber-500/70" />
            荧光笔
          </button>
          <button
            type="button"
            onClick={() => setMode("eraser")}
            aria-pressed={mode === "eraser"}
            disabled={!enabled}
            className={modeButtonClass(mode === "eraser")}
          >
            <EraserIcon className="h-3.5 w-3.5" />
            橡皮擦
          </button>
        </div>

        <div className="flex items-center gap-1">
          {PEN_COLORS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setColor(option.value)}
              disabled={!enabled}
              title={option.label}
              aria-label={`${option.label} ${option.value}`}
              aria-pressed={color === option.value}
              className={`grid h-7 w-7 place-items-center rounded-full border-2 transition ${
                color === option.value
                  ? "border-ink-800"
                  : "border-transparent hover:border-ink-900/20"
              }`}
            >
              <span
                className="h-4 w-4 rounded-full"
                style={{ backgroundColor: option.value }}
              />
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-ink-900/[0.05] p-1">
          {LINE_WIDTHS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setLineWidth(option)}
              disabled={!enabled}
              title={`线宽 ${option}`}
              aria-label={`线宽 ${option}`}
              aria-pressed={lineWidth === option}
              className={widthButtonClass(lineWidth === option)}
            >
              <span
                className="block rounded-full bg-ink-700"
                style={{ width: option * 2, height: option * 2 }}
              />
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1">
          {busy && (
            <span className="inline-flex items-center gap-1 text-meta font-medium text-ink-400">
              <LoaderIcon className="h-3 w-3 animate-spin" />
              保存中…
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleUndo()}
            disabled={!enabled || !canUndo || undoing}
            className="btn-ghost !px-2.5 !py-1.5 text-meta"
          >
            {undoing ? (
              <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PenLineIcon className="h-3.5 w-3.5" />
            )}
            撤销
          </button>
          <button
            type="button"
            onClick={() => void handleRedo()}
            disabled={!enabled || redoStack.length === 0 || redoing}
            className="btn-ghost !px-2.5 !py-1.5 text-meta"
          >
            {redoing ? <LoaderIcon className="h-3.5 w-3.5 animate-spin" /> : null}
            重做
          </button>
          <button
            type="button"
            onClick={() => void handleClear()}
            disabled={!enabled || clearing || savedStrokes.length === 0}
            className={`btn-ghost !px-2.5 !py-1.5 text-meta ${
              confirmClear ? "!text-vermilion-600" : ""
            }`}
          >
            {clearing ? (
              <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <TrashIcon className="h-3.5 w-3.5" />
            )}
            {confirmClear ? "确认清空？" : "清空本页"}
          </button>
        </div>
      </div>

      <div className="relative overflow-hidden rounded-2xl bg-transparent">
        <canvas
          ref={canvasRef}
          aria-label={`第 ${pageNumber} 页手写批注画布`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(event) => void finishStroke(event)}
          onPointerCancel={cancelStroke}
          onLostPointerCapture={(event) => void finishStroke(event)}
          className={`block ${enabled ? "cursor-crosshair" : "cursor-not-allowed"}`}
          style={{
            touchAction: "none",
            width: `${cssWidth}px`,
            height: `${cssHeight}px`,
          }}
        />
        {!enabled && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center bg-paper-50/70">
            <span className="chip border-ink-900/10 bg-paper-50/90 text-ink-500">
              手写批注已关闭
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 px-1 text-meta text-ink-400">
        <span>本页 {savedStrokes.length} 笔</span>
        <span className="text-ink-300">·</span>
        <span>{mode === "highlighter" ? "荧光笔" : mode === "eraser" ? "橡皮擦" : "笔"}</span>
        <span className="text-ink-300">·</span>
        <span>线宽 {lineWidth}</span>
        {error && (
          <span className="font-medium text-vermilion-600" role="alert">
            {error}
          </span>
        )}
      </div>
    </div>
  );
}

export default HandwritingCanvas;
