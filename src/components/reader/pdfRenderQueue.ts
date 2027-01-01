// PDF 页面渲染调度、渲染窗口判定与高分屏 backing store 计算的纯模块。
// 不依赖 React / DOM，可被 qa/pure 直接导入做单元测试。

export type PdfRenderTask = () => Promise<void> | void;

export interface PdfRenderQueue {
  /**
   * 把渲染任务排入队列。priority 越小越先执行（通常传 Math.abs(pageNumber - activePage)）。
   * - signal 已取消：直接跳过，不执行 task；
   * - 排队期间取消：立即移出队列并 resolve，不占用并发槽位；
   * - 运行期间取消：立刻让出并发槽位并 resolve（底层 renderTask.cancel() 由调用方负责）。
   */
  enqueue(
    priority: number,
    signal: AbortSignal | null | undefined,
    task: PdfRenderTask,
  ): Promise<void>;
  /** 丢弃所有尚未开始的任务（进行中的任务不受影响）。 */
  clear(): void;
  /** 当前正在执行的任务数（≤ maxConcurrent）。 */
  readonly activeCount: number;
  /** 当前仍在排队等待执行的任务数。 */
  readonly pendingCount: number;
}

interface QueuedEntry {
  priority: number;
  seq: number;
  signal: AbortSignal | null;
  task: PdfRenderTask;
  resolve: () => void;
  reject: (err: unknown) => void;
  abortListener: (() => void) | null;
  started: boolean;
  settled: boolean;
}

/**
 * 并发限流的 PDF 渲染队列：同一时刻最多 `maxConcurrent` 页在跑 `page.render`，
 * 其余页面按 priority（离当前页越近越小）挑最近的一页先渲染，避免一次性重建
 * 几十上百页 offscreen canvas / 文本层 / 手写层显存把 WebView2 GPU 进程打死。
 */
export function createPdfRenderQueue(maxConcurrent = 2): PdfRenderQueue {
  const limit = Math.max(
    1,
    Math.floor(Number.isFinite(maxConcurrent) ? maxConcurrent : 2),
  );
  let active = 0;
  let seq = 0;
  const pending: QueuedEntry[] = [];

  const detachAbort = (entry: QueuedEntry) => {
    if (entry.signal && entry.abortListener) {
      entry.signal.removeEventListener("abort", entry.abortListener);
      entry.abortListener = null;
    }
  };

  const settleSkip = (entry: QueuedEntry) => {
    if (entry.settled) return;
    entry.settled = true;
    detachAbort(entry);
    entry.resolve();
  };

  const startEntry = (entry: QueuedEntry) => {
    entry.started = true;
    // 移除排队阶段的取消监听，换成运行阶段的槽位释放监听。
    if (entry.signal && entry.abortListener) {
      entry.signal.removeEventListener("abort", entry.abortListener);
      entry.abortListener = null;
    }
    active += 1;
    let slotReleased = false;
    const release = () => {
      if (slotReleased) return;
      slotReleased = true;
      active -= 1;
      detachAbort(entry);
      pump();
    };
    const onAbort = () => {
      if (entry.settled) return;
      entry.settled = true;
      release();
      entry.resolve();
    };
    if (entry.signal) {
      entry.abortListener = onAbort;
      entry.signal.addEventListener("abort", onAbort, { once: true });
    }

    let result: Promise<void>;
    try {
      result = Promise.resolve(entry.task());
    } catch (err) {
      result = Promise.reject(err);
    }
    result.then(
      () => {
        if (entry.settled) return;
        entry.settled = true;
        release();
        entry.resolve();
      },
      (err) => {
        if (entry.settled) return;
        entry.settled = true;
        release();
        entry.reject(err);
      },
    );
  };

  function pump() {
    while (active < limit && pending.length > 0) {
      // 挑选 priority 最小（离当前页最近）的任务；同优先级按入队顺序 FIFO。
      let bestIdx = 0;
      for (let i = 1; i < pending.length; i += 1) {
        const candidate = pending[i];
        const best = pending[bestIdx];
        if (
          candidate.priority < best.priority ||
          (candidate.priority === best.priority && candidate.seq < best.seq)
        ) {
          bestIdx = i;
        }
      }
      const entry = pending.splice(bestIdx, 1)[0];
      if (entry.settled) continue;
      if (entry.signal?.aborted) {
        settleSkip(entry);
        continue;
      }
      startEntry(entry);
    }
  }

  return {
    enqueue(priority, signal, task) {
      return new Promise<void>((resolve, reject) => {
        const entry: QueuedEntry = {
          priority: Number.isFinite(priority) ? priority : Number.MAX_SAFE_INTEGER,
          seq: seq++,
          signal: signal ?? null,
          task,
          resolve,
          reject,
          abortListener: null,
          started: false,
          settled: false,
        };
        if (entry.signal?.aborted) {
          entry.settled = true;
          resolve();
          return;
        }
        if (entry.signal) {
          const onAbort = () => {
            if (entry.started || entry.settled) return;
            const idx = pending.indexOf(entry);
            if (idx >= 0) pending.splice(idx, 1);
            settleSkip(entry);
          };
          entry.abortListener = onAbort;
          entry.signal.addEventListener("abort", onAbort, { once: true });
        }
        pending.push(entry);
        pump();
      });
    },
    clear() {
      for (const entry of pending.splice(0, pending.length)) settleSkip(entry);
    },
    get activeCount() {
      return active;
    },
    get pendingCount() {
      return pending.length;
    },
  };
}

/**
 * 页面是否处于当前阅读页的保留渲染窗口内（默认前后各 `radius` 页）。
 * 超出总页数或非法页码一律返回 false，避免给坏数据分配渲染资源。
 */
export function isPageInRenderWindow(
  pageNumber: number,
  activePage: number,
  totalPages: number,
  radius = 3,
): boolean {
  if (!Number.isFinite(pageNumber) || !Number.isFinite(activePage)) return false;
  if (!Number.isFinite(totalPages) || totalPages < 1) return false;
  const page = Math.floor(pageNumber);
  if (page < 1 || page > totalPages) return false;
  const safeRadius = Number.isFinite(radius) && radius > 0 ? Math.floor(radius) : 0;
  return Math.abs(page - activePage) <= safeRadius;
}

export interface PdfBackingSize {
  /** Canvas backing store 像素宽（赋给 canvas.width）。 */
  width: number;
  /** Canvas backing store 像素高（赋给 canvas.height）。 */
  height: number;
  /** 实际采用的清晰度倍率（≤ 2，并受最长边 / 总像素上限约束）。 */
  scale: number;
}

/**
 * 按设备像素比计算 PDF 页 canvas 的 backing store 尺寸：
 * - 清晰度倍率 = Math.min(dpr || 1, 2)，高分屏最多 2× 避免显存翻倍；
 * - 最长边不超过 maxEdge（默认 4096），总像素不超过 maxPixels（默认 1000 万），
 *   防止大页/高缩放下一次性分配超大 canvas 导致 OOM；
 * - CSS 逻辑尺寸不变，pdf.js 渲染时用 transform=[scale,0,0,scale,0,0] 铺满 backing store。
 */
export function computePdfBackingSize(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  maxEdge = 4096,
  maxPixels = 10_000_000,
): PdfBackingSize {
  const w = Math.max(1, Math.floor(Number.isFinite(cssWidth) && cssWidth > 0 ? cssWidth : 1));
  const h = Math.max(1, Math.floor(Number.isFinite(cssHeight) && cssHeight > 0 ? cssHeight : 1));
  const rawDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  let scale = Math.min(rawDpr, 2);
  if (Number.isFinite(maxEdge) && maxEdge > 0) {
    scale = Math.min(scale, maxEdge / Math.max(w, h));
  }
  if (Number.isFinite(maxPixels) && maxPixels > 0) {
    scale = Math.min(scale, Math.sqrt(maxPixels / (w * h)));
  }
  if (!Number.isFinite(scale) || scale <= 0) scale = 1;
  return {
    width: Math.max(1, Math.floor(w * scale)),
    height: Math.max(1, Math.floor(h * scale)),
    scale,
  };
}

export interface RenderedBackingMeta {
  backingW: number;
  backingH: number;
}

/**
 * 判断已渲染的 PDF canvas backing store 是否真的需要重新跑 pdf.js 光栅化与 TextLayer 重建：
 * - 首次渲染 / 已回收（rendered === null）→ 需要渲染；
 * - 清晰度不足（现有像素 < 目标像素的 85%，如放大窗口或点击「+」放大）→ 需要重绘；
 * - 显存过度冗余（现有像素 > 目标像素的 220%，如 250% 缩放大幅缩回 50%）→ 需要重绘释放显存；
 * - 其余情况（如点「分屏 / 收起分屏」、缩小窗口、微调窗口宽度）→ 直接复用现有高清位图，
 *   配合 CSS 缩放 canvas 与 TextLayer，实现 0ms、0 重绘的瞬间响应。
 */
export function shouldRerenderPdfCanvas(
  rendered: RenderedBackingMeta | null,
  targetBackingW: number,
  targetBackingH: number,
): boolean {
  if (!rendered || rendered.backingW <= 0 || rendered.backingH <= 0) return true;
  if (targetBackingW <= 0 || targetBackingH <= 0) return false;
  if (
    rendered.backingW < targetBackingW * 0.85 ||
    rendered.backingH < targetBackingH * 0.85
  ) {
    return true;
  }
  if (
    rendered.backingW > targetBackingW * 2.2 ||
    rendered.backingH > targetBackingH * 2.2
  ) {
    return true;
  }
  return false;
}
