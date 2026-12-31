// v2.5.0 双模式（默认学习模式 / Developer 模式）纯函数用例：
// A 本机开关归一化与读写；B 双模式集中文案映射；C 拍题 / 阅读器 / AI 助教双模式对照。
import { pureEnv } from "./env.mjs";

const {
  assert,
  check,
  MAX_HARNESS_TASK_RETRIES,
  normalizeFailureCategory,
  failureCategoryLabel,
  failureCategoryAdvice,
  leaseRemainingSeconds,
  formatLeaseCountdown,
  describeLease,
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
  connectWizardTitle,
  connectWizardLead,
  connectStepInstallLabel,
  connectStepInjectLabel,
  connectStepVerifyLabel,
  connectRedetectLabel,
  connectTargetStatusLabel,
  connectInjectButtonLabel,
  connectInjectingLabel,
  connectSelfTestLabel,
  connectGreenLabel,
  connectGreenDetail,
  connectSelfTestFailedLabel,
  connectInjectSuccessToast,
  connectInjectFailToast,
  connectNoTargetHint,
  connectManualTargetHint,
  connectPromptTitle,
  connectPromptExample,
  connectWizardSkipHint,
  connectMobileGuideTitle,
  connectMobileGuideBody,
  connectTargetName,
  SETUP_CHOICES,
  SETUP_PROVIDER_PRESETS,
  buildQuickProviderInput,
  setupChoiceById,
  setupPresetById,
  summarizeAiProviders,
  validateQuickApiKey,
  buildNoteforgeMcpEntry,
  codexNoteforgeBlock,
  configHasNoteforge,
  mergeCodexTomlText,
  mergeMcpJsonText,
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

  // -----------------------------------------------------------------------
  // E：Batch 3 P1 上手兜底 — 连接向导文案 / 三选一 / MCP 配置无损合并
  // -----------------------------------------------------------------------
  check("v2.5.0 E 连接向导（默认学习模式）：文案与目标名称不含 Harness / MCP / Hub / worker_id，Developer 模式恢复原文", () => {
    const defaultTexts = [
      connectWizardTitle(false),
      connectWizardLead(false),
      connectStepInstallLabel(false),
      connectStepInjectLabel(false),
      connectStepVerifyLabel(false),
      connectRedetectLabel(false),
      connectTargetStatusLabel(false, { detected: false, configured: false, canInject: true }),
      connectTargetStatusLabel(false, { detected: true, configured: false, canInject: true }),
      connectTargetStatusLabel(false, { detected: true, configured: false, canInject: false }),
      connectTargetStatusLabel(false, { detected: true, configured: true, canInject: true }),
      connectInjectButtonLabel(false, false),
      connectInjectButtonLabel(false, true),
      connectInjectingLabel(false),
      connectSelfTestLabel(false),
      connectGreenLabel(false),
      connectGreenDetail(false, { toolCount: 8, latencyMs: 42 }),
      connectSelfTestFailedLabel(false),
      connectInjectSuccessToast(false, "WorkBuddy", "C:/x/.cursor/mcp.json.bak"),
      connectInjectFailToast(false, "WorkBuddy", "boom"),
      connectNoTargetHint(false),
      connectManualTargetHint(false, "DeepSeek 整理工具"),
      connectPromptTitle(false),
      connectPromptExample(false, "raw MCP prompt"),
      connectWizardSkipHint(false),
      connectMobileGuideTitle(false),
      connectMobileGuideBody(false),
      connectTargetName(false, "dsh", "DeepSeek Harness"),
      connectTargetName(false, "workbuddy", "WorkBuddy"),
      connectTargetName(false, "unknown", "Some Harness Tool"),
    ];
    for (const text of defaultTexts) {
      assert.ok(text.length > 0 && !TECH_WORD_RE.test(text), text);
    }
    assert.equal(connectPromptExample(false, "raw MCP prompt"), "把「待整理」里的题目和页面截图整理成错题笔记和闪卡，写回知枢。");
    assert.equal(connectTargetName(false, "dsh", "DeepSeek Harness"), "DeepSeek 整理工具");
    assert.equal(connectTargetName(false, "workbuddy", "WorkBuddy"), "WorkBuddy");

    assert.match(connectWizardTitle(true), /Harness/);
    assert.match(connectWizardLead(true), /MCP/);
    assert.equal(connectTargetName(true, "dsh", "DeepSeek Harness"), "DeepSeek Harness");
    assert.equal(connectPromptExample(true, "raw MCP prompt"), "raw MCP prompt");
    assert.equal(connectInjectButtonLabel(true, false), "一键注入");
    assert.equal(connectInjectButtonLabel(true, true), "重新注入");
    assert.match(connectGreenLabel(true), /MCP/);
    assert.equal(connectTargetStatusLabel(true, { detected: true, configured: false, canInject: true }), "已安装，待注入");
    assert.equal(connectTargetStatusLabel(false, { detected: true, configured: true, canInject: true }), "已连接");
    assert.equal(connectTargetStatusLabel(false, { detected: false, configured: false, canInject: true }), "电脑上没装");
    assert.equal(connectTargetStatusLabel(false, { detected: true, configured: false, canInject: false }), "需手动设置");
  });

  check("v2.5.0 E 上手三选一：三张卡片文案齐全且默认模式不含技术黑话；选择器/预设回落安全", () => {
    assert.deepEqual(SETUP_CHOICES.map((c) => c.id), ["harness", "api_key", "local"]);
    assert.equal(SETUP_CHOICES[0].title, "复用电脑上的订阅工具 · 0 额外 API 费");
    assert.equal(SETUP_CHOICES[1].title, "填一枚通用 API Key");
    assert.match(SETUP_CHOICES[2].title, /纯本地与免费网页 AI/);
    for (const choice of SETUP_CHOICES) {
      assert.ok(choice.badge && choice.description && choice.actionLabel && choice.developerNote);
      assert.ok(!TECH_WORD_RE.test(`${choice.badge} ${choice.title} ${choice.description} ${choice.actionLabel}`), choice.id);
    }
    assert.equal(setupChoiceById("api_key").id, "api_key");
    assert.equal(setupChoiceById("nope").id, "local");
    assert.ok(SETUP_PROVIDER_PRESETS.length >= 4);
    assert.deepEqual(
      SETUP_PROVIDER_PRESETS.map((p) => p.id),
      ["deepseek", "qwen_vl", "openrouter", "siliconflow", "ollama"],
    );
    assert.equal(setupPresetById("ollama").needsKey, false);
    assert.equal(setupPresetById("nope").id, "deepseek");
  });

  check("v2.5.0 E validateQuickApiKey / buildQuickProviderInput：校验 Key 并生成 ai_providers 输入", () => {
    assert.equal(validateQuickApiKey("deepseek", "").ok, false);
    assert.match(validateQuickApiKey("deepseek", "short").error, /API Key/);
    assert.equal(validateQuickApiKey("deepseek", "sk-abcdef1234567890").ok, true);
    assert.equal(validateQuickApiKey("deepseek", "sk-abc def1234567890").ok, false);
    assert.match(validateQuickApiKey("deepseek", "sk-abc def1234567890").error, /空格/);
    // 本机 Ollama 不需要 Key
    assert.equal(validateQuickApiKey("ollama", "").ok, true);

    const ds = buildQuickProviderInput("deepseek", "  sk-abcdef1234567890  ");
    assert.equal(ds.name, "DeepSeek");
    assert.equal(ds.providerType, "openai_compatible");
    assert.equal(ds.baseUrl, "https://api.deepseek.com/v1");
    assert.equal(ds.model, "deepseek-chat");
    assert.equal(ds.apiKey, "sk-abcdef1234567890");
    assert.equal(ds.isDefault, true);

    const qwen = buildQuickProviderInput("qwen_vl", "sk-qwen1234567890");
    assert.equal(qwen.providerType, "openai_compatible");
    assert.match(qwen.model, /vl/i);

    const ollama = buildQuickProviderInput("ollama", "ignored-key");
    assert.equal(ollama.providerType, "ollama");
    assert.equal(ollama.apiKey, "");
    assert.equal(ollama.baseUrl, "http://127.0.0.1:11434/v1");

    assert.match(summarizeAiProviders([]), /还没有填写 API Key/);
    assert.equal(summarizeAiProviders([{ name: "DeepSeek", isDefault: true, hasApiKey: true }]), "已配置：DeepSeek");
    assert.equal(summarizeAiProviders([{ name: "本机 Ollama", hasApiKey: false }]), "已配置：本机 Ollama（本机模型）");
  });

  check("v2.5.0 E MCP 配置无损合并：JSON 保留其它 MCP server 与顶层字段、仅替换 noteforge 节点且幂等", () => {
    const entry = buildNoteforgeMcpEntry("C:/nf/noteforge-mcp.exe", "C:/nf/data");
    assert.deepEqual(entry, {
      type: "stdio",
      command: "C:/nf/noteforge-mcp.exe",
      args: [],
      env: { NOTEFORGE_DATA_DIR: "C:/nf/data" },
    });

    const existing = JSON.stringify(
      {
        theme: "dark",
        mcpServers: {
          github: { command: "gh-mcp", args: ["serve"] },
          noteforge: { command: "old-exe", args: ["--stale"] },
        },
        other: [1, 2, 3],
      },
      null,
      2,
    );
    const merged = mergeMcpJsonText(existing, "C:/nf/noteforge-mcp.exe", "C:/nf/data");
    const parsed = JSON.parse(merged);
    assert.equal(parsed.theme, "dark");
    assert.deepEqual(parsed.other, [1, 2, 3]);
    assert.deepEqual(parsed.mcpServers.github, { command: "gh-mcp", args: ["serve"] });
    assert.equal(parsed.mcpServers.noteforge.command, "C:/nf/noteforge-mcp.exe");
    assert.equal(parsed.mcpServers.noteforge.env.NOTEFORGE_DATA_DIR, "C:/nf/data");
    assert.ok(merged.endsWith("\n"));
    // 幂等
    assert.equal(mergeMcpJsonText(merged, "C:/nf/noteforge-mcp.exe", "C:/nf/data"), merged);
    // 空文本 / null 也能新建
    const fresh = JSON.parse(mergeMcpJsonText(null, "/opt/nf-mcp", "/data"));
    assert.equal(fresh.mcpServers.noteforge.command, "/opt/nf-mcp");
    // 非法输入不静默吞掉
    assert.throws(() => mergeMcpJsonText("{ not json", "x", "y"));
    assert.throws(() => mergeMcpJsonText("[]", "x", "y"));
    assert.throws(() => mergeMcpJsonText('{"mcpServers": []}', "x", "y"));
    assert.equal(configHasNoteforge("json", merged), true);
    assert.equal(configHasNoteforge("json", existing), true);
    assert.equal(configHasNoteforge("json", '{"mcpServers":{"github":{}}}'), false);
    assert.equal(configHasNoteforge("json", "{bad"), false);
  });

  check("v2.5.0 E Codex CLI TOML 无损合并：仅替换 [mcp_servers.noteforge] 及子表，保留其它配置且幂等", () => {
    const existing = [
      'model = "o3"',
      "",
      "[mcp_servers.other]",
      'command = "other"',
      'args = ["--a"]',
      "",
      "[mcp_servers.noteforge]",
      'command = "old-exe"',
      'args = ["--stale"]',
      "",
      "[mcp_servers.noteforge.env]",
      'NOTEFORGE_DATA_DIR = "old-dir"',
      "",
      "[profiles.fast]",
      'model = "o4-mini"',
      "",
    ].join("\n");
    const merged = mergeCodexTomlText(existing, "C:/nf/noteforge-mcp.exe", "C:/nf/data");
    assert.ok(merged.includes('model = "o3"'));
    assert.ok(merged.includes("[mcp_servers.other]"));
    assert.ok(merged.includes("[profiles.fast]"));
    assert.equal(merged.split("[mcp_servers.noteforge]").length - 1, 1);
    assert.equal(merged.split("[mcp_servers.noteforge.env]").length - 1, 1);
    assert.ok(!merged.includes("old-exe") && !merged.includes("--stale") && !merged.includes("old-dir"));
    assert.ok(merged.includes('command = "C:/nf/noteforge-mcp.exe"'));
    assert.ok(merged.includes('NOTEFORGE_DATA_DIR = "C:/nf/data"'));
    assert.equal(merged, mergeCodexTomlText(merged, "C:/nf/noteforge-mcp.exe", "C:/nf/data"));
    assert.equal(configHasNoteforge("toml", merged), true);
    assert.equal(configHasNoteforge("toml", existing), true);
    assert.equal(configHasNoteforge("toml", 'model = "o3"\n'), false);
    // 空配置直接生成 block
    const block = mergeCodexTomlText(null, "/usr/bin/noteforge-mcp", "/home/u/nf");
    assert.ok(block.startsWith("[mcp_servers.noteforge]"));
    assert.equal(block, codexNoteforgeBlock("/usr/bin/noteforge-mcp", "/home/u/nf"));
    // YAML 只检测 noteforge 关键字
    assert.equal(configHasNoteforge("yaml", "- insert:\n    serverName: noteforge\n"), true);
    assert.equal(configHasNoteforge("yaml", "- insert:\n    serverName: other\n"), false);
  });

  // -------------------------------------------------------------------------
  // F v2.5.0 Batch 4：任务可靠性纯函数（失败分类白话 / 租约倒计时）
  // -------------------------------------------------------------------------
  check("v2.5.0 F1 失败类别归一化与双模式白话标签/下一步建议", () => {
    assert.equal(MAX_HARNESS_TASK_RETRIES, 3);
    for (const key of ["computer_off", "offline", "quota", "parse"]) {
      assert.equal(normalizeFailureCategory(key), key);
    }
    assert.equal(normalizeFailureCategory("random"), "other");
    assert.equal(normalizeFailureCategory(null), "other");
    assert.equal(normalizeFailureCategory(""), "other");

    assert.equal(failureCategoryLabel("computer_off", false), "电脑没开");
    assert.equal(failureCategoryLabel("offline", false), "网络不通");
    assert.equal(failureCategoryLabel("quota", false), "额度不足");
    assert.equal(failureCategoryLabel("parse", false), "题目没看清");
    assert.equal(failureCategoryLabel("other", false), "没整理成功");
    assert.equal(failureCategoryLabel("computer_off", true), "computer_off");
    assert.equal(failureCategoryLabel("weird", true), "other");

    assert.ok(failureCategoryAdvice("computer_off", false).includes("开机"));
    assert.ok(failureCategoryAdvice("parse", false).includes("重拍"));
    assert.ok(failureCategoryAdvice("quota", false).includes("额度"));
    assert.ok(failureCategoryAdvice("offline", false).includes("网络"));
    assert.ok(failureCategoryAdvice("other", false).includes("重试"));
    assert.ok(!/Harness|MCP|lease/.test(failureCategoryAdvice("computer_off", false)));
    assert.ok(failureCategoryAdvice("computer_off", true).includes("重试"));
  });

  check("v2.5.0 F2 租约倒计时：剩余秒数 / mm:ss / 超时提醒双模式文案", () => {
    const now = Date.parse("2027-01-01T10:00:00.000Z");
    assert.equal(leaseRemainingSeconds(null, now), null);
    assert.equal(leaseRemainingSeconds("not-a-date", now), null);
    assert.equal(leaseRemainingSeconds("2027-01-01T10:02:05.000Z", now), 125);
    assert.equal(leaseRemainingSeconds("2027-01-01T09:59:00.000Z", now), -60);
    assert.equal(formatLeaseCountdown(125), "02:05");
    assert.equal(formatLeaseCountdown(0), "00:00");
    assert.equal(formatLeaseCountdown(-5), "00:00");
    assert.equal(formatLeaseCountdown(3600), "60:00");

    const active = describeLease("2027-01-01T10:02:05.000Z", now, false);
    assert.equal(active.expired, false);
    assert.ok(active.text.includes("正在整理") && active.text.includes("02:05"));
    const activeDev = describeLease("2027-01-01T10:02:05.000Z", now, true);
    assert.ok(activeDev.text.includes("lease") && activeDev.text.includes("02:05"));

    const expired = describeLease("2027-01-01T09:59:00.000Z", now, false);
    assert.equal(expired.expired, true);
    assert.ok(expired.text.includes("超时") && expired.text.includes("重新领取"));
    const expiredDev = describeLease("2027-01-01T09:59:00.000Z", now, true);
    assert.ok(expiredDev.expired && expiredDev.text.includes("expired"));

    assert.equal(describeLease(null, now, false).text, "");
  });
}
