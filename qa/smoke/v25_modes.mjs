// v2.5.0 双模式（默认学习模式 / Developer 模式）冒烟用例：1280×900 桌面视口。
// A 默认学习模式：顶栏 / 电脑整理队列 / 闪卡整理全面去技术化；
// B 设置 → 偏好开关切到 Developer 模式后完整恢复技术细节，且刷新后保持；
// C 关回默认学习模式后恢复白话文案。
export async function runV25ModesSmoke({ cdp, url, sleep, evaluate, waitFor, check, enterCourseAll }) {
  const setViewport = async (width, height, mobile) => {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
  };
  const navigate = async () => {
    await cdp.send("Page.navigate", { url });
    await sleep(420);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "v2.5 home ready at 1280x900");
  };
  const openSettingsPreferences = async () => {
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-modal"]')`, "v2.5 settings opened");
    await evaluate(`document.querySelector('[data-testid="settings-tab-preferences"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="developer-mode-toggle"]')`, "v2.5 developer toggle rendered");
  };
  const closeSettings = async () => {
    await evaluate(`(() => { const dialog = document.querySelector('[data-testid="settings-modal"]'); const close = [...(dialog?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "关闭"); close?.click(); })()`);
    await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, "v2.5 settings closed");
  };
  const topbarLabel = () =>
    evaluate(`(() => {
      const btn = document.querySelector('[data-testid="harness-open-btn"]');
      return { aria: btn?.getAttribute("aria-label") || "", title: btn?.getAttribute("title") || "" };
    })()`);
  const readPanel = () =>
    evaluate(`(() => {
      const panel = document.querySelector('[data-testid="harness-panel"]');
      const text = (panel?.innerText || "").replace(/\\s+/g, " ");
      const tabs = [...(panel?.querySelectorAll('[role="tab"]') || [])].map((t) => (t.textContent || "").replace(/\\s+/g, " ").trim());
      const statuses = [...(panel?.querySelectorAll('[data-testid="harness-task-status"]') || [])].map((s) => (s.textContent || "").trim());
      return {
        title: document.querySelector("#harness-panel-title")?.textContent?.trim() || "",
        tabs,
        statuses,
        text,
        hasTechWords: /Harness|MCP|Hub|worker_id/.test(text),
        hasTargetWorker: Boolean(panel?.querySelector('[data-testid="harness-target-worker"]')),
      };
    })()`);

  await setViewport(1280, 900, false);
  await navigate();
  await evaluate(`localStorage.removeItem("noteforge:developer-mode")`);
  await navigate();
  await enterCourseAll("v2.5");

  // ---------------------------------------------------------------------
  // A 默认学习模式：入口与「电脑整理队列」全面白话
  // ---------------------------------------------------------------------
  const defaultTopbar = await topbarLabel();
  await evaluate(`document.querySelector('[data-testid="harness-open-btn"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="harness-panel"]')`, "v2.5 panel default mode");
  await sleep(250);
  const defaultQueue = await readPanel();
  check(
    "v2.5.0 A1 默认学习模式：顶栏入口「待整理」，队列面板标题「电脑整理队列」，页签「待整理队列 / 闪卡整理 / 连接电脑」且不出现 Harness / MCP / Hub / worker_id",
    defaultTopbar.aria === "待整理" && defaultTopbar.title.includes("待整理")
      && defaultQueue.title === "电脑整理队列"
      && defaultQueue.tabs.length === 3
      && defaultQueue.tabs[0].startsWith("待整理队列")
      && defaultQueue.tabs[1] === "闪卡整理"
      && defaultQueue.tabs[2] === "连接电脑"
      && defaultQueue.statuses.includes("已整理好")
      && defaultQueue.statuses.every((s) => !/Harness|MCP|Hub/.test(s))
      && !defaultQueue.hasTechWords
      && !defaultQueue.hasTargetWorker,
    JSON.stringify({ defaultTopbar, defaultQueue }),
  );
  await evaluate(`document.querySelector('[data-testid="harness-tab-flashcards"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="harness-flashcard-list"]')`, "v2.5 flashcard tab default mode");
  await sleep(150);
  const defaultFlash = await readPanel();
  check(
    "v2.5.0 A2 默认学习模式「闪卡整理」：隐藏「指定处理 Harness / worker_id」选择器，说明文案无 Harness 字样",
    !defaultFlash.hasTargetWorker && !/Harness|worker_id/.test(defaultFlash.text)
      && defaultFlash.text.includes("闪卡"),
    JSON.stringify({ defaultFlash }),
  );

  // v2.5.0 Batch 3：默认学习模式「连接电脑」页签改为 3 步图形化向导（检测 → 一键连接 → 自动自检绿灯）
  await evaluate(`document.querySelector('[data-testid="harness-tab-connect"]')?.click()`);
  await waitFor(
    `document.querySelector('[data-testid="harness-connect-wizard"]') && document.querySelector('[data-testid="harness-inject-claude_code"]')`,
    "v2.5 connect wizard rendered (default mode)",
  );
  await sleep(180);
  const defaultConnect = await evaluate(`(() => {
    const panel = document.querySelector('[data-testid="harness-panel"]');
    const text = (panel?.innerText || "").replace(/\\s+/g, " ");
    const targetIds = ["workbuddy", "claude_code", "cursor", "gemini_cli", "codex_cli", "dsh"];
    const statusOf = (id) => (document.querySelector('[data-testid="harness-target-status-' + id + '"]')?.textContent || "").trim();
    return {
      hasWizard: Boolean(panel?.querySelector('[data-testid="harness-connect-wizard"]')),
      hasDefaultWrap: Boolean(panel?.querySelector('[data-testid="harness-connect-default"]')),
      targetCount: targetIds.filter((id) => Boolean(panel?.querySelector('[data-testid="harness-target-' + id + '"]'))).length,
      statuses: Object.fromEntries(targetIds.map((id) => [id, statusOf(id)])),
      hasLegacyBlocks: Boolean(panel?.querySelector('[data-testid="harness-copy-workbuddy"]'))
        || Boolean(panel?.querySelector('[data-testid="harness-copy-dsh"]'))
        || Boolean(panel?.querySelector('[data-testid="harness-self-test"]'))
        || Boolean(panel?.querySelector('[data-testid="harness-http-card"]')),
      hasPrompt: Boolean(panel?.querySelector('[data-testid="harness-copy-prompt"]')),
      hasDevExtras: Boolean(panel?.querySelector('[data-testid="harness-prompt-templates"]'))
        || Boolean(panel?.querySelector('[data-testid="harness-audit-card"]'))
        || Boolean(panel?.querySelector('[data-testid="harness-watcher-card"]')),
      hasTechWords: /Harness|MCP|Hub|worker_id/.test(text),
      text: text.slice(0, 600),
    };
  })()`);
  await evaluate(`document.querySelector('[data-testid="harness-inject-claude_code"]')?.click()`);
  await waitFor(
    `(document.querySelector('[data-testid="harness-wizard-green"]')?.innerText || "").includes("连接成功")`,
    "v2.5 connect wizard green after inject",
  );
  await sleep(200);
  const injectResult = await evaluate(`(() => {
    const panel = document.querySelector('[data-testid="harness-panel"]');
    const text = (panel?.innerText || "").replace(/\\s+/g, " ");
    return {
      greenText: (document.querySelector('[data-testid="harness-wizard-green"]')?.innerText || "").replace(/\\s+/g, " ").trim(),
      status: (document.querySelector('[data-testid="harness-target-status-claude_code"]')?.textContent || "").trim(),
      injectLabel: (document.querySelector('[data-testid="harness-inject-claude_code"]')?.textContent || "").trim(),
      calledInject: (window.__qaCalls || []).includes("inject_harness_mcp_config"),
      calledSelfTest: (window.__qaCalls || []).includes("run_harness_mcp_self_test"),
      hasTechWords: /Harness|MCP|Hub|worker_id/.test(text),
    };
  })()`);
  check(
    "v2.5.0 A3 默认学习模式「连接电脑」：显示 3 步图形化向导与 6 个检测目标（无 MCP 配置块 / 自检 / HTTP 卡片，无 Harness / MCP 字样）；点「一键连接」后自动自检出绿灯并标记「已连接」",
    defaultConnect.hasWizard && defaultConnect.hasDefaultWrap
      && defaultConnect.targetCount === 6
      && defaultConnect.statuses.workbuddy === "已安装，待连接"
      && defaultConnect.statuses.cursor === "电脑上没装"
      && defaultConnect.statuses.dsh === "需手动设置"
      && !defaultConnect.hasLegacyBlocks
      && !defaultConnect.hasDevExtras
      && defaultConnect.hasPrompt
      && !defaultConnect.hasTechWords
      && injectResult.calledInject && injectResult.calledSelfTest
      && injectResult.greenText.includes("连接成功")
      && injectResult.status === "已连接"
      && injectResult.injectLabel === "重新连接"
      && !injectResult.hasTechWords,
    JSON.stringify({ defaultConnect, injectResult }),
  );
  await evaluate(`document.querySelector('[data-testid="harness-close"]')?.click()`);
  await waitFor(`!document.querySelector('[data-testid="harness-panel"]')`, "v2.5 panel closed (default)");

  // ---------------------------------------------------------------------
  // B 设置 → 偏好切到 Developer 模式：技术细节完整恢复并跨刷新保持
  // ---------------------------------------------------------------------
  await openSettingsPreferences();
  const toggleBefore = await evaluate(`(() => {
    const box = document.querySelector('[data-testid="developer-mode-toggle"]');
    const panel = document.querySelector('[data-testid="developer-mode-panel"]');
    return { exists: Boolean(box), checked: Boolean(box?.checked), text: (panel?.innerText || "").replace(/\\s+/g, " ") };
  })()`);

  // v2.5.0 Batch 3：设置 → 偏好「上手方式（三选一）」卡片 + 填 API Key 极简退路
  const setupBefore = await evaluate(`(() => {
    const panel = document.querySelector('[data-testid="setup-choices-panel"]');
    return {
      exists: Boolean(panel),
      cards: [...(panel?.querySelectorAll('[data-testid^="setup-choice-"]') || [])].map((el) => el.getAttribute("data-testid")),
      text: (panel?.innerText || "").replace(/\\s+/g, " "),
      status: (panel?.querySelector('[data-testid="setup-ai-status"]')?.textContent || "").trim(),
    };
  })()`);
  await evaluate(`document.querySelector('[data-testid="setup-choice-api_key"]')?.click()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="setup-api-key-form"]'))`, "v2.5 setup api key form");
  await evaluate(`(() => {
    const input = document.querySelector('[data-testid="setup-api-key-input"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, "short");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await sleep(80);
  await evaluate(`document.querySelector('[data-testid="setup-api-key-save"]')?.click()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="setup-api-key-error"]'))`, "v2.5 setup api key invalid error");
  const keyError = await evaluate(`(document.querySelector('[data-testid="setup-api-key-error"]')?.textContent || "").trim()`);
  await evaluate(`(() => {
    const input = document.querySelector('[data-testid="setup-api-key-input"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, "sk-qa-deepseek-1234567890");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await sleep(80);
  await evaluate(`document.querySelector('[data-testid="setup-api-key-save"]')?.click()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="setup-api-key-saved"]'))`, "v2.5 setup api key saved");
  const setupAfter = await evaluate(`(() => {
    const panel = document.querySelector('[data-testid="setup-choices-panel"]');
    return {
      saved: (panel?.querySelector('[data-testid="setup-api-key-saved"]')?.textContent || "").trim(),
      status: (panel?.querySelector('[data-testid="setup-ai-status"]')?.textContent || "").trim(),
      calledSave: (window.__qaCalls || []).includes("save_ai_provider"),
      provider: (window.__qaState?.aiProviders || []).find((p) => p.name === "DeepSeek") || null,
    };
  })()`);
  check(
    "v2.5.0 B0 设置 → 偏好「上手方式（三选一）」：三张卡片齐全且无技术黑话；选「填一枚通用 API Key」→ 校验拦截过短 Key → 填有效 Key 保存并设为默认",
    setupBefore.exists
      && setupBefore.cards.join(",") === "setup-choice-harness,setup-choice-api_key,setup-choice-local"
      && setupBefore.text.includes("复用电脑上的订阅工具 · 0 额外 API 费")
      && setupBefore.text.includes("填一枚通用 API Key")
      && setupBefore.text.includes("纯本地与免费网页 AI")
      && !/Harness|MCP|Hub|worker_id/.test(setupBefore.text)
      && keyError.includes("API Key")
      && setupAfter.calledSave
      && setupAfter.saved.includes("DeepSeek")
      && setupAfter.status.includes("已配置：DeepSeek")
      && setupAfter.provider && setupAfter.provider.isDefault === true
      && setupAfter.provider.baseUrl === "https://api.deepseek.com/v1"
      && setupAfter.provider.model === "deepseek-chat",
    JSON.stringify({ setupBefore, keyError, setupAfter }),
  );

  await evaluate(`document.querySelector('[data-testid="developer-mode-toggle"]')?.click()`);
  await waitFor(`localStorage.getItem("noteforge:developer-mode") === "1"`, "developer mode persisted");
  await closeSettings();
  const devTopbar = await topbarLabel();
  check(
    "v2.5.0 B1 设置 → 偏好提供「开发者视图（Developer 模式）」开关：默认未开启，开启后写入 noteforge:developer-mode 且顶栏恢复「交给 Harness 整理」",
    toggleBefore.exists && !toggleBefore.checked
      && toggleBefore.text.includes("开发者视图") && toggleBefore.text.includes("仅保存在本机")
      && devTopbar.aria === "交给 Harness 整理" && devTopbar.title.includes("Harness"),
    JSON.stringify({ toggleBefore, devTopbar }),
  );
  await evaluate(`document.querySelector('[data-testid="harness-open-btn"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="harness-panel"]')`, "v2.5 panel developer mode");
  await sleep(250);
  const devQueue = await readPanel();
  await evaluate(`document.querySelector('[data-testid="harness-tab-flashcards"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="harness-flashcard-list"]')`, "v2.5 flashcard tab developer mode");
  await sleep(150);
  const devFlash = await readPanel();
  check(
    "v2.5.0 B2 Developer 模式：队列面板恢复「交给 Harness 整理」「接入 Harness」「等待 Harness / 已完成」与「指定处理 Harness（可选）」技术细节",
    devQueue.title === "交给 Harness 整理"
      && devQueue.tabs[1] === "发送闪卡" && devQueue.tabs[2] === "接入 Harness"
      && devQueue.statuses.includes("已完成")
      && devQueue.statuses.some((s) => /Harness/.test(s))
      && devFlash.hasTargetWorker && devFlash.text.includes("指定处理 Harness"),
    JSON.stringify({ devQueue, devFlash }),
  );
  await evaluate(`document.querySelector('[data-testid="harness-close"]')?.click()`);
  await waitFor(`!document.querySelector('[data-testid="harness-panel"]')`, "v2.5 panel closed (developer)");

  // v2.5.0 Batch 3：Developer 模式下「接入 Harness」保留向导 + 全部原始 MCP 配置块 / 自检 / HTTP 卡片
  await evaluate(`document.querySelector('[data-testid="harness-open-btn"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="harness-panel"]')`, "v2.5 panel reopened (developer)");
  await evaluate(`document.querySelector('[data-testid="harness-tab-connect"]')?.click()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="harness-copy-workbuddy"]'))`, "v2.5 developer connect blocks");
  await sleep(200);
  const devConnect = await evaluate(`(() => {
    const panel = document.querySelector('[data-testid="harness-panel"]');
    return {
      hasWizard: Boolean(panel?.querySelector('[data-testid="harness-connect-wizard"]')),
      hasWorkbuddy: Boolean(panel?.querySelector('[data-testid="harness-copy-workbuddy"]')),
      hasDsh: Boolean(panel?.querySelector('[data-testid="harness-copy-dsh"]')),
      hasSelfTest: Boolean(panel?.querySelector('[data-testid="harness-self-test"]')),
      hasHttpCard: Boolean(panel?.querySelector('[data-testid="harness-http-card"]')),
      hasPrompt: Boolean(panel?.querySelector('[data-testid="harness-copy-prompt"]')),
      hasPromptTemplates: Boolean(panel?.querySelector('[data-testid="harness-prompt-templates"]')),
      hasAuditCard: Boolean(panel?.querySelector('[data-testid="harness-audit-card"]')),
      hasWatcherCard: Boolean(panel?.querySelector('[data-testid="harness-watcher-card"]')),
      watcherStatus: (panel?.querySelector('[data-testid="watcher-status"]')?.textContent || "").trim(),
      promptStatus: (document.querySelector('[data-testid="prompt-templates-status"]')?.textContent || "").trim(),
      auditRows: panel?.querySelectorAll('[data-testid="harness-audit-row"]').length || 0,
      readonlyTokenText: (panel?.querySelector('[data-testid="harness-http-readonly-token"]')?.textContent || "").replace(/\\s+/g, " ").trim(),
      wizardText: (panel?.querySelector('[data-testid="harness-connect-wizard"]')?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 200),
    };
  })()`);
  check(
    "v2.5.0 B2b Developer 模式「接入 Harness」：图形化向导 + 原始 MCP 配置块 / 自检 / HTTP / 提示词完整恢复",
    devConnect.hasWizard && devConnect.hasWorkbuddy && devConnect.hasDsh
      && devConnect.hasSelfTest && devConnect.hasHttpCard && devConnect.hasPrompt
      && devConnect.wizardText.includes("Harness") && devConnect.wizardText.includes("MCP"),
    JSON.stringify(devConnect),
  );
  // v2.5.0 Batch 5：Developer 模式可见自定义提示词模板与 HTTP 审计日志；模板保存 → 自定义 → 恢复默认
  await evaluate(`(() => {
    const el = document.querySelector('[data-testid="prompt-template-variation"]');
    if (!el) return;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
    setter.call(el, "生成 3 道变式题并各配 1 张闪卡");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await sleep(100);
  await evaluate(`document.querySelector('[data-testid="prompt-templates-save"]')?.click()`);
  await waitFor(
    `(document.querySelector('[data-testid="prompt-templates-status"]')?.textContent || "").includes("已自定义")`,
    "v2.5 prompt templates saved",
  );
  const promptSaved = await evaluate(`(() => ({
    status: (document.querySelector('[data-testid="prompt-templates-status"]')?.textContent || "").trim(),
    message: (document.querySelector('[data-testid="prompt-templates-message"]')?.textContent || "").trim(),
    variation: (window.__qaState.promptTemplatesCustom || {}).variation || "",
    calledSave: (window.__qaCalls || []).includes("save_prompt_templates"),
  }))()`);
  await evaluate(`document.querySelector('[data-testid="prompt-templates-reset"]')?.click()`);
  await waitFor(
    `(document.querySelector('[data-testid="prompt-templates-status"]')?.textContent || "").includes("使用默认")`,
    "v2.5 prompt templates reset",
  );
  const promptReset = await evaluate(`(() => ({
    status: (document.querySelector('[data-testid="prompt-templates-status"]')?.textContent || "").trim(),
    message: (document.querySelector('[data-testid="prompt-templates-message"]')?.textContent || "").trim(),
    custom: window.__qaState.promptTemplatesCustom || null,
    calledReset: (window.__qaCalls || []).includes("reset_prompt_templates"),
  }))()`);
  check(
    "v2.5.0 B2c Developer 模式：提示词模板外置可定制（错题解析/复盘/变式题）保存后标记「已自定义」并写入本机，恢复默认后清空；并展示接入审计日志",
    devConnect.hasPromptTemplates && devConnect.hasAuditCard
      && devConnect.promptStatus === "使用默认"
      && devConnect.auditRows === 2
      && promptSaved.status === "已自定义"
      && promptSaved.message.includes("已保存")
      && promptSaved.variation === "生成 3 道变式题并各配 1 张闪卡"
      && promptSaved.calledSave
      && promptReset.status === "使用默认"
      && promptReset.message.includes("恢复默认")
      && promptReset.custom === null
      && promptReset.calledReset,
    JSON.stringify({ devConnect, promptSaved, promptReset }),
  );
  await evaluate(`document.querySelector('[data-testid="harness-http-toggle"]')?.click()`);
  await waitFor(
    `Boolean(document.querySelector('[data-testid="harness-http-readonly-token"]'))`,
    "v2.5 http readonly token rendered after start",
  );
  const httpStarted = await evaluate(`(() => ({
    readonlyText: (document.querySelector('[data-testid="harness-http-readonly-token"]')?.textContent || "").replace(/\\s+/g, " ").trim(),
    calledStart: (window.__qaCalls || []).includes("start_harness_mcp_http_server"),
  }))()`);
  check(
    "v2.5.0 B2d Developer 模式：启动 HTTP 服务后展示读写 Token、只读 Token（仅查询不可写回）与每 IP 每分钟限流上限",
    httpStarted.calledStart
      && httpStarted.readonlyText.includes("只读 Token")
      && httpStarted.readonlyText.includes("mock-ro-token-456")
      && httpStarted.readonlyText.includes("每分钟上限 240"),
    JSON.stringify(httpStarted),
  );
  // v2.5.0 Batch 6：队列自动触发器（Watcher）配置保存 → 运行中 → 立即触发一次
  await evaluate(`(() => {
    const toggle = document.querySelector('[data-testid="watcher-enabled"]');
    if (toggle && !toggle.checked) toggle.click();
    const cmd = document.querySelector('[data-testid="watcher-command"]');
    if (cmd) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(cmd, "claude -p 整理待处理任务");
      cmd.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const cd = document.querySelector('[data-testid="watcher-cooldown"]');
    if (cd) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(cd, "30");
      cd.dispatchEvent(new Event("input", { bubbles: true }));
    }
  })()`);
  await sleep(100);
  await evaluate(`document.querySelector('[data-testid="watcher-save"]')?.click()`);
  await waitFor(
    `(document.querySelector('[data-testid="watcher-status"]')?.textContent || "").includes("运行中")`,
    "v2.5 watcher started after save",
  );
  await evaluate(`document.querySelector('[data-testid="watcher-trigger-now"]')?.click()`);
  await waitFor(
    `(document.querySelector('[data-testid="watcher-stats"]')?.textContent || "").includes("已触发 1 次")`,
    "v2.5 watcher manual trigger counted",
  );
  const watcherResult = await evaluate(`(() => ({
    card: Boolean(document.querySelector('[data-testid="harness-watcher-card"]')),
    statusText: (document.querySelector('[data-testid="watcher-status"]')?.textContent || "").trim(),
    stats: (document.querySelector('[data-testid="watcher-stats"]')?.textContent || "").trim(),
    message: (document.querySelector('[data-testid="watcher-message"]')?.textContent || "").trim(),
    saved: window.__qaState.watcher || null,
    triggerCount: window.__qaState.watcherTriggerCount || 0,
    calledSave: (window.__qaCalls || []).includes("save_harness_watcher_config"),
    calledTrigger: (window.__qaCalls || []).includes("trigger_harness_watcher_now"),
  }))()`);
  check(
    "v2.5.0 B2e Developer 模式：队列自动触发器（Watcher）可配置 Worker 命令与冷却间隔并保存生效，运行中显示待整理数，支持「立即触发一次」计入触发次数",
    devConnect.hasWatcherCard
      && devConnect.watcherStatus === "未开启"
      && watcherResult.card
      && watcherResult.statusText.includes("运行中")
      && watcherResult.stats.includes("已触发 1 次")
      && watcherResult.message.includes("触发请求")
      && watcherResult.saved?.enabled === true
      && watcherResult.saved?.command === "claude -p 整理待处理任务"
      && watcherResult.saved?.cooldownSeconds === 30
      && watcherResult.triggerCount === 1
      && watcherResult.calledSave
      && watcherResult.calledTrigger,
    JSON.stringify({ devConnect, watcherResult }),
  );
  await evaluate(`document.querySelector('[data-testid="harness-close"]')?.click()`);
  await waitFor(`!document.querySelector('[data-testid="harness-panel"]')`, "v2.5 panel closed after developer connect");

  await navigate();
  await enterCourseAll("v2.5 reload");
  const persistedTopbar = await topbarLabel();
  check(
    "v2.5.0 B3 Developer 模式仅存本机并在刷新后保持（刷新后顶栏仍为「交给 Harness 整理」）",
    persistedTopbar.aria === "交给 Harness 整理",
    JSON.stringify({ persistedTopbar }),
  );

  // ---------------------------------------------------------------------
  // C 关回默认学习模式
  // ---------------------------------------------------------------------
  await openSettingsPreferences();
  await evaluate(`document.querySelector('[data-testid="developer-mode-toggle"]')?.click()`);
  await waitFor(`localStorage.getItem("noteforge:developer-mode") === "0"`, "developer mode turned off");
  await closeSettings();
  const restoredTopbar = await topbarLabel();
  check(
    "v2.5.0 C 关闭开发者视图后恢复默认学习模式文案（顶栏回到「待整理」）",
    restoredTopbar.aria === "待整理",
    JSON.stringify({ restoredTopbar }),
  );

  // ---------------------------------------------------------------------
  // D v2.5.0 Batch 4：任务可靠性（结构化失败原因 / 重试上限 / 租约倒计时）
  // ---------------------------------------------------------------------
  await evaluate(`(() => {
    const now = Date.now();
    const lease = new Date(now + 125000).toISOString();
    const created = new Date(now - 60000).toISOString();
    window.__qaState.harnessTasks.unshift(
      { id: "ht-running", courseId: "c1", title: "正在整理的长题", questionMd: "求特征值", sourceDocId: null, sourcePage: null, capturePath: null, status: "running", flashcardCount: 0, error: null, failureCategory: null, retryCount: 0, noteId: null, result: null, claimedBy: "claude_code", leaseExpiresAt: lease, createdAt: created, updatedAt: created, completedAt: null },
      { id: "ht-failed", courseId: "c1", title: "电脑没开时发的题", questionMd: "求导数", sourceDocId: null, sourcePage: null, capturePath: null, status: "failed", flashcardCount: 0, error: "电脑未开机，连接失败", failureCategory: "computer_off", retryCount: 0, noteId: null, result: null, createdAt: created, updatedAt: created, completedAt: null },
    );
  })()`);
  await evaluate(`document.querySelector('[data-testid="harness-open-btn"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="harness-panel"]') && document.querySelector('[data-testid="harness-task-failure"]')`, "v2.5 reliability rows rendered");
  await sleep(250);
  const reliabilityBefore = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-testid="harness-task-row"]')];
    const failedRow = rows.find((r) => r.getAttribute("data-status") === "failed");
    const runningRow = rows.find((r) => r.getAttribute("data-status") === "running");
    const btn = failedRow?.querySelector('[data-testid="harness-task-retry"]');
    return {
      category: failedRow?.querySelector('[data-testid="harness-task-failure-category"]')?.textContent?.trim() || "",
      advice: failedRow?.querySelector('[data-testid="harness-task-failure-advice"]')?.textContent?.trim() || "",
      error: failedRow?.querySelector('[data-testid="harness-task-error"]')?.textContent?.trim() || "",
      retryLabel: btn?.textContent?.trim() || "",
      retryDisabled: Boolean(btn?.disabled),
      lease: runningRow?.querySelector('[data-testid="harness-task-lease"]')?.textContent?.trim() || "",
      leaseExpired: runningRow?.querySelector('[data-testid="harness-task-lease"]')?.getAttribute("data-expired") || "",
      panelText: (document.querySelector('[data-testid="harness-panel"]')?.innerText || "").replace(/\\s+/g, " "),
    };
  })()`);
  await evaluate(`document.querySelector('[data-testid="harness-task-retry"]')?.click()`);
  await waitFor(`Boolean([...document.querySelectorAll('[data-testid="harness-task-row"]')].find((r) => (r.innerText || "").includes("电脑没开时发的题") && r.getAttribute("data-status") === "pending"))`, "v2.5 retried task back to pending");
  const reliabilityAfter = await evaluate(`(() => {
    const row = [...document.querySelectorAll('[data-testid="harness-task-row"]')].find((r) => (r.innerText || "").includes("电脑没开时发的题"));
    return {
      status: row?.getAttribute("data-status") || "",
      retryCountText: row?.querySelector('[data-testid="harness-task-retry-count"]')?.textContent?.trim() || "",
      calledRetry: (window.__qaCalls || []).includes("retry_harness_task"),
      hasFailureBlock: Boolean(row?.querySelector('[data-testid="harness-task-failure"]')),
    };
  })()`);
  check(
    "v2.5.0 D 任务可靠性：失败任务显示白话类别「电脑没开」与下一步建议，运行中任务显示租约倒计时；点「重试」后回到待整理并计数 1/3",
    reliabilityBefore.category === "电脑没开"
      && reliabilityBefore.advice.includes("开机")
      && reliabilityBefore.error.includes("电脑未开机")
      && reliabilityBefore.retryLabel === "重试"
      && !reliabilityBefore.retryDisabled
      && /正在整理/.test(reliabilityBefore.lease)
      && reliabilityBefore.leaseExpired === "false"
      && !/Harness|MCP|lease/.test(reliabilityBefore.panelText)
      && reliabilityAfter.status === "pending"
      && reliabilityAfter.retryCountText === "已重试 1 / 3 次"
      && reliabilityAfter.calledRetry
      && !reliabilityAfter.hasFailureBlock,
    JSON.stringify({ reliabilityBefore, reliabilityAfter }),
  );
  await evaluate(`document.querySelector('[data-testid="harness-close"]')?.click()`);
  await waitFor(`!document.querySelector('[data-testid="harness-panel"]')`, "v2.5 panel closed after reliability");

  // ---------------------------------------------------------------------
  // E v2.5.0 Batch 7：「英语学习」泛化为「外语学习」——切语种后入口/文案/朗读 lang 生效，切回 en 完全还原
  // ---------------------------------------------------------------------
  const pickLearningLanguage = async (lang) => {
    await evaluate(`(() => {
      const sel = document.querySelector('[data-testid="learning-language-select"]');
      if (!sel) return;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set;
      setter.call(sel, ${JSON.stringify(lang)});
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await waitFor(`localStorage.getItem("noteforge:learning-language") === ${JSON.stringify(lang)}`, `v2.5 learning language -> ${lang}`);
  };
  await openSettingsPreferences();
  const langInitial = await evaluate(`(() => {
    const panel = document.querySelector('[data-testid="learning-language-panel"]');
    const sel = document.querySelector('[data-testid="learning-language-select"]');
    return {
      exists: Boolean(panel),
      value: sel?.value || "",
      options: [...(sel?.querySelectorAll("option") || [])].map((o) => o.textContent.trim()),
      hint: (document.querySelector('[data-testid="learning-language-hint"]')?.textContent || "").trim(),
    };
  })()`);
  // 切日语
  await pickLearningLanguage("ja");
  const langJaHint = await evaluate(`(document.querySelector('[data-testid="learning-language-hint"]')?.textContent || "").trim()`);
  await closeSettings();
  await navigate();
  await enterCourseAll("v2.5 ja");
  await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="home-page"]')`, "v2.5 home before ja vocab");
  await evaluate(`document.querySelector('[data-testid="home-start-vocab"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="vocab-center"]')`, "v2.5 vocab center ja");
  await sleep(150);
  const jaVocab = await evaluate(`(() => {
    const center = document.querySelector('[data-testid="vocab-center"]');
    const text = (center?.innerText || "").replace(/\\s+/g, " ");
    return {
      title: (document.querySelector('[data-testid="vocab-center-title"]')?.textContent || "").trim(),
      tabs: [...(center?.querySelectorAll('[role="tab"]') || [])].map((b) => (b.textContent || "").trim()),
      aria: center?.querySelector('[role="tablist"]')?.getAttribute("aria-label") || "",
      text: text.slice(0, 400),
      hasEnglishResidue: /英语|英文/.test(text),
    };
  })()`);
  await evaluate(`document.querySelector('[data-testid="vocab-tab-reading"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="article-reader-title"]')`, "v2.5 ja reading title");
  await sleep(120);
  // 导入一段日文并点词，触发查词层的朗读按钮，断言朗读 lang=ja-JP
  await evaluate(`document.querySelector('[data-testid="article-add-toggle"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="article-import-textarea"]')`, "v2.5 ja article import panel");
  await evaluate(`(() => {
    const title = document.querySelector('input[aria-label="文章标题"]');
    const setInput = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setInput.call(title, "日本語の読解");
    title.dispatchEvent(new Event("input", { bubbles: true }));
    const area = document.querySelector('[data-testid="article-import-textarea"]');
    const setArea = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
    setArea.call(area, "好奇心は学習の原動力です。\\n\\n記憶の仕組みを理解しましょう。");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await evaluate(`document.querySelector('[data-testid="article-import-save"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="article-paragraph-0"] [data-testid^="article-word-"]')`, "v2.5 ja article tokens");
  await evaluate(`document.querySelector('[data-testid="article-paragraph-0"] [data-testid^="article-word-"]')?.click()`);
  await waitFor(`document.querySelector('[data-tts-lang]')`, "v2.5 ja speak button");
  await sleep(120);
  const jaReading = await evaluate(`(() => {
    const reader = document.querySelector('[data-testid="article-reader"]');
    const text = (reader?.innerText || "").replace(/\\s+/g, " ");
    return {
      title: (document.querySelector('[data-testid="article-reader-title"]')?.textContent || "").trim(),
      speakLangs: [...new Set([...document.querySelectorAll('[data-tts-lang]')].map((b) => b.getAttribute("data-tts-lang")).filter(Boolean))],
      text: text.slice(0, 400),
      hasEnglishResidue: /英语|英文/.test(text),
    };
  })()`);
  check(
    "v2.5.0 E1 设置 → 偏好「学习语种」默认英语；切到日语后单词本中心入口标题/页签/aria-label 变为外语学习与日文精读，页面无「英语/英文」残留，朗读按钮 lang=ja-JP",
    langInitial.exists
      && langInitial.value === "en"
      && langInitial.options.join(",") === "英语,日语,俄语,德语"
      && langInitial.hint.includes("英语") && langInitial.hint.includes("en-US")
      && langJaHint.includes("日语") && langJaHint.includes("ja-JP") && langJaHint.includes("暂无本地词典")
      && jaVocab.title === "外语学习中心"
      && jaVocab.tabs.join("|") === "背单词|日文精读"
      && jaVocab.aria === "外语学习子页签"
      && !jaVocab.hasEnglishResidue
      && jaReading.title === "日文精读"
      && jaReading.speakLangs.includes("ja-JP")
      && !jaReading.hasEnglishResidue,
    JSON.stringify({ langInitial, langJaHint, jaVocab, jaReading }),
  );

  // 切德语
  await navigate();
  await openSettingsPreferences();
  await pickLearningLanguage("de");
  await closeSettings();
  await enterCourseAll("v2.5 de");
  await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="home-page"]')`, "v2.5 home before de vocab");
  await evaluate(`document.querySelector('[data-testid="home-start-vocab"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="vocab-center"]')`, "v2.5 vocab center de");
  await sleep(120);
  const deVocab = await evaluate(`(() => {
    const center = document.querySelector('[data-testid="vocab-center"]');
    return {
      title: (document.querySelector('[data-testid="vocab-center-title"]')?.textContent || "").trim(),
      tabs: [...(center?.querySelectorAll('[role="tab"]') || [])].map((b) => (b.textContent || "").trim()),
      hasEnglishResidue: /英语|英文/.test((center?.innerText || "").replace(/\\s+/g, " ")),
    };
  })()`);
  await evaluate(`document.querySelector('[data-testid="vocab-tab-reading"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="article-reader-title"]')`, "v2.5 de reading title");
  await sleep(120);
  await evaluate(`document.querySelector('[data-testid="article-add-toggle"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="article-import-textarea"]')`, "v2.5 de article import panel");
  await evaluate(`(() => {
    const title = document.querySelector('input[aria-label="文章标题"]');
    const setInput = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setInput.call(title, "Deutsche Übung");
    title.dispatchEvent(new Event("input", { bubbles: true }));
    const area = document.querySelector('[data-testid="article-import-textarea"]');
    const setArea = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
    setArea.call(area, "Lernen erfordert Aufmerksamkeit und Übung.\\n\\nÜbung macht den Meister.");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await evaluate(`document.querySelector('[data-testid="article-import-save"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="article-paragraph-0"] [data-testid^="article-word-"]')`, "v2.5 de article tokens");
  await evaluate(`document.querySelector('[data-testid="article-paragraph-0"] [data-testid^="article-word-"]')?.click()`);
  await waitFor(`document.querySelector('[data-tts-lang]')`, "v2.5 de speak button");
  await sleep(120);
  const deReading = await evaluate(`(() => {
    const reader = document.querySelector('[data-testid="article-reader"]');
    return {
      title: (document.querySelector('[data-testid="article-reader-title"]')?.textContent || "").trim(),
      speakLangs: [...new Set([...document.querySelectorAll('[data-tts-lang]')].map((b) => b.getAttribute("data-tts-lang")).filter(Boolean))],
      hasEnglishResidue: /英语|英文/.test((reader?.innerText || "").replace(/\\s+/g, " ")),
    };
  })()`);
  check(
    "v2.5.0 E2 切到德语后入口标题「外语学习中心」/页签「德文精读」、朗读 lang=de-DE，且无「英语/英文」残留",
    deVocab.title === "外语学习中心"
      && deVocab.tabs.join("|") === "背单词|德文精读"
      && !deVocab.hasEnglishResidue
      && deReading.title === "德文精读"
      && deReading.speakLangs.includes("de-DE")
      && !deReading.hasEnglishResidue,
    JSON.stringify({ deVocab, deReading }),
  );

  // 切回英语：完全还原默认文案
  await navigate();
  await openSettingsPreferences();
  await pickLearningLanguage("en");
  await closeSettings();
  await enterCourseAll("v2.5 en");
  await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="home-page"]')`, "v2.5 home before en vocab");
  await evaluate(`document.querySelector('[data-testid="home-start-vocab"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="vocab-center"]')`, "v2.5 vocab center en restored");
  await sleep(120);
  const enVocab = await evaluate(`(() => {
    const center = document.querySelector('[data-testid="vocab-center"]');
    return {
      title: (document.querySelector('[data-testid="vocab-center-title"]')?.textContent || "").trim(),
      tabs: [...(center?.querySelectorAll('[role="tab"]') || [])].map((b) => (b.textContent || "").trim()),
      aria: center?.querySelector('[role="tablist"]')?.getAttribute("aria-label") || "",
      subtitle: (center?.querySelector("h2 + p")?.textContent || "").trim(),
    };
  })()`);
  await evaluate(`document.querySelector('[data-testid="vocab-tab-reading"]')?.click()`);
  await waitFor(`document.querySelector('[data-testid="article-reader-title"]')`, "v2.5 en reading title restored");
  await sleep(120);
  await evaluate(`document.querySelector('[data-testid="article-paragraph-0"] [data-testid^="article-word-"]')?.click()`);
  await waitFor(`document.querySelector('[data-tts-lang]')`, "v2.5 en speak button restored");
  await sleep(120);
  const enReading = await evaluate(`(() => ({
    title: (document.querySelector('[data-testid="article-reader-title"]')?.textContent || "").trim(),
    speakLangs: [...new Set([...document.querySelectorAll('[data-tts-lang]')].map((b) => b.getAttribute("data-tts-lang")).filter(Boolean))],
  }))()`);
  check(
    "v2.5.0 E3 切回英语后完全还原：单词本中心 / 背单词|英文精读 / 单词本子页签 / 英文精读 / 朗读 lang=en-US",
    enVocab.title === "单词本中心"
      && enVocab.tabs.join("|") === "背单词|英文精读"
      && enVocab.aria === "单词本子页签"
      && enVocab.subtitle === "背单词与英文精读都在这里，和课程空间互不干扰"
      && enReading.title === "英文精读"
      && enReading.speakLangs.includes("en-US"),
    JSON.stringify({ enVocab, enReading }),
  );
}
