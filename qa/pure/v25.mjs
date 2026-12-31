// v2.5.0 双模式（默认学习模式 / Developer 模式）纯函数用例：
// A 本机开关归一化与读写；B 双模式集中文案映射；C 拍题 / 阅读器 / AI 助教双模式对照。
import { pureEnv } from "./env.mjs";

const {
  assert,
  check,
  vocabFakeStore,
  DEVELOPER_MODE_STORAGE_KEY,
  normalizeDeveloperMode,
  readDeveloperMode,
  saveDeveloperMode,
  harnessEntryLabel,
  harnessEntryMenuLabel,
  harnessEntryAria,
  harnessEntryTitle,
  harnessPanelTitle,
  harnessPanelSubtitle,
  harnessQueueTabLabel,
  harnessFlashcardsTabLabel,
  harnessConnectTabLabel,
  harnessWorkerAnyLabel,
  harnessQueueEmptyHint,
  harnessQueueEmptyConnectLabel,
  harnessFlashcardsEmptyHint,
  harnessFlashcardsLead,
  harnessPickCardsHint,
  harnessCardsQueuedToast,
  harnessQuestionQueuedToast,
  taskStatusLabel,
  captureTitle,
  captureSubtitle,
  captureSubmitLabel,
  captureSubmittingLabel,
  captureFootnote,
  readerSendLabel,
  readerSendTitle,
  readerClipPrompt,
  readerClipTargetTitle,
  readerClipTargetLabel,
  readerClipWholePageLabel,
  readerClipNoteTitle,
  readerQueuedNotice,
  readerQueuedToast,
  readerSendFailedPrefix,
  readerDragHarnessPrompt,
  aiSendLabel,
  aiSendTitle,
  aiModeToggleLabel,
  aiQueueOptionLabel,
  aiHarnessHint,
  aiSendFailedMessage,
  aiStatusText,
  QUESTION_CROP_MIN_SPAN,
  applyQuestionCropHandle,
  clampQuestionCropRect,
  cropRectToPixels,
  defaultQuestionCropRect,
} = pureEnv;

const TECH_WORD_RE = /Harness|MCP|Hub|worker_id/;

export function runV25() {
  check("v2.5.0 A normalizeDeveloperMode：仅 1 / true / on 视为开启，默认关闭", () => {
    assert.equal(normalizeDeveloperMode(true), true);
    assert.equal(normalizeDeveloperMode(false), false);
    assert.equal(normalizeDeveloperMode("1"), true);
    assert.equal(normalizeDeveloperMode("true"), true);
    assert.equal(normalizeDeveloperMode(" ON "), true);
    assert.equal(normalizeDeveloperMode("0"), false);
    assert.equal(normalizeDeveloperMode(""), false);
    assert.equal(normalizeDeveloperMode(null), false);
    assert.equal(normalizeDeveloperMode(undefined), false);
    assert.equal(normalizeDeveloperMode({}), false);
  });

  check("v2.5.0 A readDeveloperMode / saveDeveloperMode：读写本机键 noteforge:developer-mode，异常时回落关闭且不抛出", () => {
    const store = vocabFakeStore();
    assert.equal(readDeveloperMode(store), false);
    assert.equal(readDeveloperMode(null), false);
    store.setItem(DEVELOPER_MODE_STORAGE_KEY, "1");
    assert.equal(readDeveloperMode(store), true);

    const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const fake = vocabFakeStore();
    Object.defineProperty(globalThis, "localStorage", { value: fake, configurable: true, writable: true });
    try {
      assert.equal(saveDeveloperMode(true), true);
      assert.equal(fake.getItem(DEVELOPER_MODE_STORAGE_KEY), "1");
      assert.equal(readDeveloperMode(), true);
      assert.equal(saveDeveloperMode(false), false);
      assert.equal(fake.getItem(DEVELOPER_MODE_STORAGE_KEY), "0");
      assert.equal(readDeveloperMode(), false);
    } finally {
      if (prev) Object.defineProperty(globalThis, "localStorage", prev);
      else delete globalThis.localStorage;
    }

    const broken = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    assert.equal(readDeveloperMode(broken), false);
    assert.equal(saveDeveloperMode(true), true);
  });

  check("v2.5.0 B 顶栏入口与电脑整理队列双模式文案对照", () => {
    assert.equal(harnessEntryLabel(false), "待整理");
    assert.equal(harnessEntryLabel(true), "Harness");
    assert.equal(harnessEntryMenuLabel(false), "待整理");
    assert.equal(harnessEntryMenuLabel(true), "Harness 队列");
    assert.equal(harnessEntryAria(false), "待整理");
    assert.equal(harnessEntryAria(true), "交给 Harness 整理");
    assert.match(harnessEntryTitle(false), /^待整理/);
    assert.match(harnessEntryTitle(true), /Harness/);
    assert.equal(harnessPanelTitle(false), "电脑整理队列");
    assert.equal(harnessPanelTitle(true), "交给 Harness 整理");
    assert.equal(harnessQueueTabLabel(0), "待整理队列");
    assert.equal(harnessQueueTabLabel(3), "待整理队列 (3)");
    assert.equal(harnessFlashcardsTabLabel(false), "闪卡整理");
    assert.equal(harnessFlashcardsTabLabel(true), "发送闪卡");
    assert.equal(harnessConnectTabLabel(false), "连接电脑");
    assert.equal(harnessConnectTabLabel(true), "接入 Harness");
    assert.equal(harnessWorkerAnyLabel(false), "任意（不指定）");
    assert.equal(harnessWorkerAnyLabel(true), "任意 Harness（不指定）");
  });

  check("v2.5.0 B 任务状态标签：默认学习模式白话（等待处理 / 整理中 / 已整理好 / 整理失败），Developer 模式保留原文", () => {
    assert.equal(taskStatusLabel("pending", false), "等待处理");
    assert.equal(taskStatusLabel("running", false), "整理中");
    assert.equal(taskStatusLabel("done", false), "已整理好");
    assert.equal(taskStatusLabel("failed", false), "整理失败");
    assert.equal(taskStatusLabel("canceled", false), "已取消");
    assert.equal(taskStatusLabel("pending", true), "等待 Harness");
    assert.equal(taskStatusLabel("running", true), "Harness 处理中");
    assert.equal(taskStatusLabel("done", true), "已完成");
    assert.equal(taskStatusLabel("failed", true), "失败");
    assert.equal(taskStatusLabel("canceled", true), "已取消");
    for (const status of ["pending", "running", "done", "failed", "canceled"]) {
      assert.ok(!TECH_WORD_RE.test(taskStatusLabel(status, false)), status);
    }
  });

  check("v2.5.0 B 默认学习模式全部用户可见文案不含 Harness / MCP / Hub / worker_id 技术词", () => {
    const texts = [
      harnessEntryTitle(false),
      harnessPanelSubtitle(false),
      harnessQueueEmptyHint(false),
      harnessQueueEmptyConnectLabel(false),
      harnessFlashcardsEmptyHint(false),
      harnessFlashcardsLead(false),
      harnessPickCardsHint(false),
      harnessCardsQueuedToast(false, 2),
      harnessQuestionQueuedToast(false),
      captureTitle(false),
      captureSubtitle(false),
      captureSubmitLabel(false),
      captureSubmittingLabel(false),
      captureFootnote(false),
      readerSendLabel(false),
      readerSendTitle(false),
      readerClipPrompt(false),
      readerClipTargetTitle(false),
      readerClipTargetLabel(false),
      readerClipWholePageLabel(false),
      readerClipNoteTitle(false),
      readerQueuedNotice(false, 3, "page"),
      readerQueuedNotice(false, 3, "clip"),
      readerQueuedToast(false, "page"),
      readerQueuedToast(false, "clip"),
      readerSendFailedPrefix(false),
      readerDragHarnessPrompt(false, "page"),
      readerDragHarnessPrompt(false, "ink"),
      readerDragHarnessPrompt(false, "image"),
      aiSendLabel(false),
      aiSendTitle(false),
      aiModeToggleLabel(false),
      aiQueueOptionLabel(false),
      aiHarnessHint(false),
      aiSendFailedMessage(false),
    ];
    for (const text of texts) {
      assert.ok(text.length > 0 && !TECH_WORD_RE.test(text), text);
    }
  });

  check("v2.5.0 C 拍题 / 阅读器 / AI 助教：Developer 模式完整保留原技术文案", () => {
    assert.equal(captureTitle(true), "拍题 · 直投 MCP 队列");
    assert.equal(captureSubtitle(true), "拍照或选图 → 离线 OCR → 立刻推给云端 / 局域网 Hub");
    assert.equal(captureSubmitLabel(true), "直投云端 MCP 队列");
    assert.equal(captureSubmittingLabel(true), "正在直投云端 MCP 队列…");
    assert.match(captureFootnote(true), /Harness 待整理任务/);
    assert.equal(readerSendLabel(true), "交给 Harness");
    assert.match(readerClipPrompt(true), /^框选发给 Harness/);
    assert.equal(readerClipTargetLabel(true), "交给 Harness");
    assert.equal(readerClipWholePageLabel(true), "整页交给 Harness");
    assert.match(readerQueuedNotice(true, 3, "page"), /交给 Harness，待整理队列 \+1/);
    assert.match(readerQueuedToast(true, "clip"), /已交给 Harness/);
    assert.equal(readerSendFailedPrefix(true), "交给 Harness 失败");
    assert.equal(aiSendLabel(true), "交给 Harness 整理");
    assert.match(aiSendTitle(true), /Harness/);
    assert.equal(aiModeToggleLabel(true), "切到 Harness 引擎");
    assert.match(aiQueueOptionLabel(true), /外部 Harness 队列/);
    assert.equal(aiSendFailedMessage(true), "提交 Harness 队列失败，请检查本地服务或目标 Worker 设置");
    assert.match(aiStatusText(true, "workbuddy"), /已放入 Harness 待整理队列（目标：workbuddy）/);
  });

  check("v2.5.0 C 默认学习模式对照文案：拍题 / 阅读器 / AI 助教 / 闪卡队列", () => {
    assert.equal(captureTitle(false), "拍题存错题");
    assert.equal(captureSubtitle(false), "框选题目发送，电脑自动整理成错题笔记与闪卡");
    assert.equal(captureSubmitLabel(false), "发给电脑整理");
    assert.equal(captureSubmittingLabel(false), "正在发送…");
    assert.equal(readerSendLabel(false), "发给电脑整理");
    assert.equal(harnessCardsQueuedToast(false, 3), "已把 3 张闪卡加入待整理队列");
    assert.equal(harnessCardsQueuedToast(true, 3, "worker-x"), "已把 3 张闪卡指派给「worker-x」");
    assert.equal(harnessQuestionQueuedToast(false), "已加入待整理队列，电脑开机后会自动整理");
    assert.match(harnessQuestionQueuedToast(true, "worker-x"), /目标：worker-x/);
    assert.match(readerQueuedNotice(false, 3, "page"), /^已把第 3 页/);
    assert.match(readerQueuedNotice(false, 3, "page"), /发给电脑/);
    assert.equal(readerSendFailedPrefix(false), "发送失败");
    assert.equal(aiSendLabel(false), "发给电脑整理");
    assert.match(aiStatusText(false, "workbuddy"), /已加入待整理队列/);
  });

  check("v2.5.0 D defaultQuestionCropRect / clampQuestionCropRect：默认近整图、夹回 [0,1] 且宽高不小于最小占比", () => {
    const def = defaultQuestionCropRect();
    assert.deepEqual(def, { left: 0.04, top: 0.04, right: 0.96, bottom: 0.96 });
    assert.ok(def.left < def.right && def.top < def.bottom);

    // 越界 / 反向 / NaN 输入都能收敛到合法范围与最小宽高。
    assert.deepEqual(clampQuestionCropRect({ left: -2, top: 3, right: 99, bottom: -1 }), {
      left: 0,
      top: 1 - QUESTION_CROP_MIN_SPAN,
      right: 1,
      bottom: 1,
    });
    const inverted = clampQuestionCropRect({ left: 0.8, top: 0.9, right: 0.2, bottom: 0.5 });
    assert.ok(inverted.right - inverted.left >= QUESTION_CROP_MIN_SPAN - 1e-9);
    assert.ok(inverted.bottom - inverted.top >= QUESTION_CROP_MIN_SPAN - 1e-9);
    assert.ok(inverted.left >= 0 && inverted.right <= 1 && inverted.top >= 0 && inverted.bottom <= 1);
    const nan = clampQuestionCropRect({ left: Number.NaN, top: 0.5, right: 0.5, bottom: Number.NaN });
    assert.equal(nan.left, 0);
    assert.ok(nan.right >= QUESTION_CROP_MIN_SPAN);
    assert.ok(nan.bottom - nan.top >= QUESTION_CROP_MIN_SPAN - 1e-9);
  });

  check("v2.5.0 D applyQuestionCropHandle：四边只移对应边、四角同时移两条边，且不能拖到反向或越界", () => {
    const base = { left: 0.1, top: 0.1, right: 0.9, bottom: 0.9 };
    // 拖左边到 0.3：只有 left 变
    assert.deepEqual(applyQuestionCropHandle(base, "left", 0.3, 0.5), {
      left: 0.3,
      top: 0.1,
      right: 0.9,
      bottom: 0.9,
    });
    // 拖底边到 0.6：只有 bottom 变
    assert.deepEqual(applyQuestionCropHandle(base, "bottom", 0.2, 0.6), {
      left: 0.1,
      top: 0.1,
      right: 0.9,
      bottom: 0.6,
    });
    // 拖左上角到 (0.25, 0.2)：left / top 同时变
    assert.deepEqual(applyQuestionCropHandle(base, "nw", 0.25, 0.2), {
      left: 0.25,
      top: 0.2,
      right: 0.9,
      bottom: 0.9,
    });
    // 拖右下角到 (0.95, 0.85)：right / bottom 同时变
    assert.deepEqual(applyQuestionCropHandle(base, "se", 0.95, 0.85), {
      left: 0.1,
      top: 0.1,
      right: 0.95,
      bottom: 0.85,
    });
    // 左边想拖到右边以右：被夹到 right - MIN_SPAN；超出图片的坐标被夹到 0 / 1。
    const crossed = applyQuestionCropHandle(base, "left", 5, 0.5);
    assert.equal(crossed.right, 0.9);
    assert.ok(Math.abs(crossed.left - (0.9 - QUESTION_CROP_MIN_SPAN)) < 1e-3);
    const clamped = applyQuestionCropHandle(base, "se", -1, 99);
    assert.equal(clamped.left, 0.1);
    assert.ok(Math.abs(clamped.right - (0.1 + QUESTION_CROP_MIN_SPAN)) < 1e-6);
    assert.equal(clamped.bottom, 1);
    // 原始 rect 不被就地修改
    assert.deepEqual(base, { left: 0.1, top: 0.1, right: 0.9, bottom: 0.9 });
  });

  check("v2.5.0 D cropRectToPixels：归一化裁剪框换算像素并夹在图片范围内", () => {
    assert.deepEqual(cropRectToPixels({ left: 0.25, top: 0.5, right: 0.75, bottom: 0.75 }, 1200, 1600), {
      x: 300,
      y: 800,
      width: 600,
      height: 400,
    });
    // 全图
    assert.deepEqual(cropRectToPixels({ left: 0, top: 0, right: 1, bottom: 1 }, 640, 480), {
      x: 0,
      y: 0,
      width: 640,
      height: 480,
    });
    // 过小区域先被撑到最小占比，换算成像素后不越界且至少 1×1
    const edge = cropRectToPixels({ left: 0.9999, top: 0.9999, right: 1, bottom: 1 }, 100, 80);
    assert.equal(edge.x, 88);
    assert.equal(edge.width, 12);
    assert.ok(edge.y >= 0 && edge.y + edge.height <= 80 && edge.height >= 1);
    const tiny = cropRectToPixels({ left: 600, top: -5, right: -3, bottom: 900 }, 100, 50);
    assert.ok(tiny.x >= 0 && tiny.y >= 0 && tiny.x + tiny.width <= 100 && tiny.y + tiny.height <= 50);
    assert.ok(tiny.width >= 1 && tiny.height >= 1);
  });
}
