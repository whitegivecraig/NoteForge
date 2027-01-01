// v2.4.0 阅读器收口 #1 纯函数用例：
// pdfRenderQueue 并发限流 / 优先级 / 取消 + isPageInRenderWindow 渲染窗口 + computePdfBackingSize 高分屏 DPR。
import assert from "node:assert/strict";
import { check, checkAsync } from "./env.mjs";
import {
  computePdfBackingSize,
  createPdfRenderQueue,
  isPageInRenderWindow,
  shouldRerenderPdfCanvas,
} from "../../src/components/reader/pdfRenderQueue.ts";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

export async function runV24ReaderPerf() {
  await checkAsync(
    "v2.4.0 pdfRenderQueue：最多 2 页并发，按离当前页距离（priority 小）优先调度，同优先级 FIFO",
    async () => {
      const queue = createPdfRenderQueue(2);
      let running = 0;
      let maxRunning = 0;
      const started = [];
      const gates = new Map();
      const makeTask = (id) => async () => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        started.push(id);
        const gate = deferred();
        gates.set(id, gate);
        try {
          await gate.promise;
        } finally {
          running -= 1;
        }
      };

      const all = [
        queue.enqueue(5, undefined, makeTask("p5")),
        queue.enqueue(1, undefined, makeTask("p1")),
        queue.enqueue(3, undefined, makeTask("p3")),
        queue.enqueue(0, undefined, makeTask("p0")),
        queue.enqueue(1, undefined, makeTask("p1-b")),
      ];

      // 前两个任务先占满 2 个并发槽位，其余留在 pending 里。
      assert.deepEqual(started, ["p5", "p1"]);
      assert.equal(queue.activeCount, 2);
      assert.equal(queue.pendingCount, 3);
      assert.equal(maxRunning, 2);

      // 槽位释放后先挑 priority 最小的 p0，再按 priority / FIFO 依次拿 p1-b、p3。
      gates.get("p5").resolve();
      await flush();
      assert.deepEqual(started, ["p5", "p1", "p0"]);
      assert.equal(queue.activeCount, 2);
      assert.equal(queue.pendingCount, 2);

      gates.get("p1").resolve();
      await flush();
      assert.deepEqual(started, ["p5", "p1", "p0", "p1-b"]);

      gates.get("p0").resolve();
      await flush();
      assert.deepEqual(started, ["p5", "p1", "p0", "p1-b", "p3"]);

      gates.get("p1-b").resolve();
      gates.get("p3").resolve();
      await Promise.all(all);

      assert.equal(maxRunning <= 2, true);
      assert.equal(queue.activeCount, 0);
      assert.equal(queue.pendingCount, 0);
    },
  );

  await checkAsync(
    "v2.4.0 pdfRenderQueue：已取消 / 排队中取消的任务被跳过，运行中取消立即让出并发槽位",
    async () => {
      const queue = createPdfRenderQueue(1);
      const ran = [];

      // 1) 入队前已取消：直接跳过不执行。
      const pre = new AbortController();
      pre.abort();
      await queue.enqueue(0, pre.signal, () => {
        ran.push("pre-aborted");
      });
      assert.deepEqual(ran, []);
      assert.equal(queue.activeCount, 0);

      // 2) 运行中的任务占用唯一槽位；排队中的任务取消后被跳过，后续任务照常运行。
      const c1 = new AbortController();
      const c2 = new AbortController();
      const gate1 = deferred();
      const p1 = queue.enqueue(0, c1.signal, async () => {
        ran.push("run1");
        await gate1.promise;
      });
      const p2 = queue.enqueue(1, c2.signal, () => {
        ran.push("skipped-while-pending");
      });
      const p3 = queue.enqueue(2, undefined, () => {
        ran.push("run3");
      });
      assert.deepEqual(ran, ["run1"]);
      assert.equal(queue.activeCount, 1);
      assert.equal(queue.pendingCount, 2);

      c2.abort();
      await p2;
      assert.deepEqual(ran, ["run1"]);
      assert.equal(queue.pendingCount, 1);

      gate1.resolve();
      await p1;
      await p3;
      assert.deepEqual(ran, ["run1", "run3"]);
      assert.equal(queue.activeCount, 0);

      // 3) 运行中取消：任务本身永不 settle，队列仍应在 abort 时立刻释放槽位。
      const c4 = new AbortController();
      const p4 = queue.enqueue(0, c4.signal, () => new Promise(() => {}));
      assert.equal(queue.activeCount, 1);
      const p5 = queue.enqueue(0, undefined, () => {
        ran.push("after-running-abort");
      });
      assert.equal(ran.includes("after-running-abort"), false);
      c4.abort();
      await p4;
      await p5;
      assert.deepEqual(ran, ["run1", "run3", "after-running-abort"]);
      assert.equal(queue.activeCount, 0);
    },
  );

  await checkAsync(
    "v2.4.0 pdfRenderQueue：单页抛错只拒绝自身 Promise，不阻塞后续页面；clear() 丢弃 pending 保留进行中任务",
    async () => {
      const queue = createPdfRenderQueue(1);
      const ran = [];
      const bad = queue.enqueue(0, undefined, () => {
        ran.push("bad-sync");
        throw new Error("boom-sync");
      });
      const good = queue.enqueue(1, undefined, async () => {
        ran.push("good");
      });
      await assert.rejects(bad, /boom-sync/);
      await good;
      assert.deepEqual(ran, ["bad-sync", "good"]);
      assert.equal(queue.activeCount, 0);

      const gate = deferred();
      const running = queue.enqueue(0, undefined, () => {
        ran.push("kept-running");
        return gate.promise;
      });
      const droppedA = queue.enqueue(1, undefined, () => {
        ran.push("dropped-a");
      });
      const droppedB = queue.enqueue(2, undefined, () => {
        ran.push("dropped-b");
      });
      assert.equal(queue.pendingCount, 2);
      queue.clear();
      assert.equal(queue.pendingCount, 0);
      await Promise.all([droppedA, droppedB]);
      assert.deepEqual(ran, ["bad-sync", "good", "kept-running"]);
      gate.resolve();
      await running;
      assert.equal(queue.activeCount, 0);
    },
  );

  check(
    "v2.4.0 isPageInRenderWindow：距当前页 ±3 内保留，边界 / 越界 / 非法参数安全返回 false",
    () => {
      assert.equal(isPageInRenderWindow(1, 1, 173), true);
      assert.equal(isPageInRenderWindow(4, 1, 173), true);
      assert.equal(isPageInRenderWindow(5, 1, 173), false);
      assert.equal(isPageInRenderWindow(50, 50, 173), true);
      assert.equal(isPageInRenderWindow(47, 50, 173), true);
      assert.equal(isPageInRenderWindow(46, 50, 173), false);
      assert.equal(isPageInRenderWindow(53, 50, 173), true);
      assert.equal(isPageInRenderWindow(54, 50, 173), false);
      // 超出总页数 / 小于 1 页
      assert.equal(isPageInRenderWindow(1, 10, 5), false);
      assert.equal(isPageInRenderWindow(0, 1, 10), false);
      assert.equal(isPageInRenderWindow(11, 10, 10), false);
      // 自定义半径
      assert.equal(isPageInRenderWindow(2, 1, 10, 0), false);
      assert.equal(isPageInRenderWindow(1, 1, 10, 0), true);
      assert.equal(isPageInRenderWindow(10, 1, 10, 9), true);
      assert.equal(isPageInRenderWindow(10, 1, 10, 8), false);
      // 非法输入
      assert.equal(isPageInRenderWindow(Number.NaN, 1, 10), false);
      assert.equal(isPageInRenderWindow(1, 1, 0), false);
      assert.equal(isPageInRenderWindow(1, 1, Number.NaN), false);
    },
  );

  check(
    "v2.4.0 computePdfBackingSize：1x / 1.5x / 2x 清晰度倍率，>2x 封顶 2 倍，非法 DPR 回落 1x",
    () => {
      assert.deepEqual(computePdfBackingSize(800, 600, 1), { width: 800, height: 600, scale: 1 });
      assert.deepEqual(computePdfBackingSize(800, 600, 1.5), { width: 1200, height: 900, scale: 1.5 });
      assert.deepEqual(computePdfBackingSize(800, 600, 2), { width: 1600, height: 1200, scale: 2 });
      assert.deepEqual(computePdfBackingSize(800, 600, 2.5), { width: 1600, height: 1200, scale: 2 });
      assert.deepEqual(computePdfBackingSize(800, 600, 3), { width: 1600, height: 1200, scale: 2 });
      assert.deepEqual(computePdfBackingSize(800, 600, 0), { width: 800, height: 600, scale: 1 });
      assert.deepEqual(computePdfBackingSize(800, 600, Number.NaN), { width: 800, height: 600, scale: 1 });
      assert.deepEqual(computePdfBackingSize(800, 600, -2), { width: 800, height: 600, scale: 1 });
    },
  );

  check(
    "v2.4.0 computePdfBackingSize：最长边 4096 与总像素 1000 万上限防止高缩放 OOM",
    () => {
      const tall = computePdfBackingSize(2000, 4000, 2);
      assert.equal(tall.scale, 1.024);
      assert.equal(tall.height, 4096);
      assert.equal(tall.width, 2048);
      assert.equal(Math.max(tall.width, tall.height) <= 4096, true);

      const huge = computePdfBackingSize(4000, 4000, 2);
      assert.equal(huge.width, 3162);
      assert.equal(huge.height, 3162);
      assert.equal(huge.width * huge.height <= 10_000_000, true);
      assert.equal(Math.abs(huge.scale - Math.sqrt(10_000_000 / 16_000_000)) < 1e-12, true);

      // 自定义上限（总像素上限放宽时以最长边为准）
      const capped = computePdfBackingSize(1000, 500, 2, 1500, 10_000_000);
      assert.equal(capped.scale, 1.5);
      assert.equal(capped.width, 1500);
      assert.equal(capped.height, 750);

      // 非法宽高保底 1px，不产生 0 尺寸 canvas
      const empty = computePdfBackingSize(0, -5, 1);
      assert.deepEqual(empty, { width: 1, height: 1, scale: 1 });
    },
  );

  check(
    "v2.4.0 shouldRerenderPdfCanvas：分屏/缩窗复用现有高清位图，放大不足 85% 或冗余 >220% 才重绘",
    () => {
      // 首次渲染 / 已回收必须渲染
      assert.equal(shouldRerenderPdfCanvas(null, 1800, 2500), true);
      assert.equal(shouldRerenderPdfCanvas({ backingW: 0, backingH: 0 }, 1800, 2500), true);

      // 全屏 2736×3800 → 点分屏缩成 2046×2840（复用现有更高清位图，0 重绘）
      const fullScreen = { backingW: 2736, backingH: 3800 };
      assert.equal(shouldRerenderPdfCanvas(fullScreen, 2046, 2840), false);
      // 收起分屏回到 2736×3800（同样 0 重绘）
      assert.equal(shouldRerenderPdfCanvas(fullScreen, 2736, 3800), false);
      // 半屏窗口 1440×2000（2736 / 1440 = 1.9 <= 2.2，0 重绘）
      assert.equal(shouldRerenderPdfCanvas(fullScreen, 1440, 2000), false);

      // 放大窗口或点「+」放大，现有像素 < 目标 85% → 触发重绘保证清晰
      assert.equal(shouldRerenderPdfCanvas({ backingW: 1400, backingH: 1900 }, 2200, 3000), true);

      // 大幅缩小（>2.2× 显存冗余，如 250% 缩回 50%）→ 触发重绘释放显存
      assert.equal(shouldRerenderPdfCanvas({ backingW: 3600, backingH: 4096 }, 1200, 1600), true);
    },
  );
}
