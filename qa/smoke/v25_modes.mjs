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
}
