// v2.3.0 手机版（同源 APK 口袋精简模式）冒烟用例：390×844 手机视口。
// B1 仅文字同步开关（Android 平台模拟）；B2 isPhoneLayout 底部单手 Tab 栏 + 精简；
// B3 拍题 → 离线 OCR → Harness 任务 → 直投云端 MCP 队列回执。
export async function runV23PhoneSmoke({ cdp, url, sleep, evaluate, waitFor, check }) {
  const setViewport = async (width, height, mobile) => {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
  };
  const navigatePhone = async () => {
    await cdp.send("Page.navigate", { url });
    await sleep(420);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "v2.3 phone home ready at 390x844");
  };
  const activeSubTab = () =>
    evaluate(
      `document.querySelector('nav[aria-label="主工作区切换"] button[aria-current="page"]')?.textContent?.trim() || ""`,
    );

  // ---------------------------------------------------------------------
  // B2 手机底部单手 Tab 栏：390×844（CSS 视口）首页
  // ---------------------------------------------------------------------
  await setViewport(390, 844, true);
  await navigatePhone();

  const phoneHome = await evaluate(`(() => {
    const bar = document.querySelector('[data-testid="phone-tab-bar"]');
    const tabs = ["today", "review", "vocab", "capture", "me"].map((id) => {
      const el = document.querySelector('[data-testid="phone-tab-' + id + '"]');
      const r = el?.getBoundingClientRect();
      return {
        id,
        label: (el?.innerText || "").replace(/\\s+/g, ""),
        w: r ? Math.round(r.width) : 0,
        h: r ? Math.round(r.height) : 0,
        active: el?.getAttribute("data-active") === "true",
      };
    });
    const r = bar?.getBoundingClientRect();
    return {
      bar: Boolean(bar),
      ariaLabel: bar?.getAttribute("aria-label") || "",
      tabs,
      barBottom: r ? Math.round(r.bottom) : 0,
      viewportH: window.innerHeight,
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      home: Boolean(document.querySelector('[data-testid="home-page"]')),
    };
  })()`);
  check(
    "v2.3.0 B2 手机 390×844 首页：自动出现底部单手 Tab 栏（今日/复习/单词/拍题/我的），每项触控高度 ≥ 44px 且贴底，默认高亮「今日」，无横向溢出",
    phoneHome.bar && phoneHome.ariaLabel === "手机底部导航" && phoneHome.home
      && phoneHome.tabs.map((t) => t.label).join("|") === "今日|复习|单词|拍题|我的"
      && phoneHome.tabs.every((t) => t.h >= 44 && t.w >= 44)
      && phoneHome.tabs[0].active && phoneHome.tabs.slice(1).every((t) => !t.active)
      && Math.abs(phoneHome.barBottom - phoneHome.viewportH) <= 1
      && phoneHome.docOverflow <= 1,
    JSON.stringify(phoneHome),
  );

  // 「复习」→ 全部课程到期闪卡队列；课程工作区保留二级子页签，顶栏「更多」不再出现分屏入口
  await evaluate(`document.querySelector('[data-testid="phone-tab-review"]')?.click()`);
  await waitFor(
    `document.querySelector('[data-testid="phone-tab-review"]')?.getAttribute("data-active") === "true" && document.querySelector('nav[aria-label="主工作区切换"] button[aria-current="page"]')?.textContent?.includes("闪卡")`,
    "phone review tab opens flashcards",
  );
  await waitFor(`Boolean(document.querySelector('[data-testid="flashcard-form-toggle"]'))`, "flashcard workspace visible on phone");
  const reviewSubTab = await activeSubTab();
  await evaluate(`document.querySelector('[data-testid="topbar-more"]')?.click()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="topbar-more-menu"]'))`, "phone topbar more menu open");
  const phoneMore = await evaluate(`(() => {
    const menu = document.querySelector('[data-testid="topbar-more-menu"]');
    return {
      menu: Boolean(menu),
      split: Boolean(document.querySelector('[data-testid="topbar-more-split"]')),
      subNavTabs: [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].map((b) => b.textContent.trim()),
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  })()`);
  await evaluate(`document.querySelector('[data-testid="topbar-more"]')?.click()`);
  await sleep(120);
  check(
    "v2.3.0 B2 手机「复习」Tab：进入全部课程到期闪卡页（子页签高亮闪卡），顶栏「更多」隐藏分屏入口，课程子页签仍可切换，无横向溢出",
    reviewSubTab.includes("闪卡") && phoneMore.menu && !phoneMore.split
      && phoneMore.subNavTabs.length === 4 && phoneMore.docOverflow <= 1,
    JSON.stringify({ reviewSubTab, phoneMore }),
  );

  // 「单词」→ 单词本学习中心
  await evaluate(`document.querySelector('[data-testid="phone-tab-vocab"]')?.click()`);
  await waitFor(
    `Boolean(document.querySelector('[data-testid="vocab-center"]')) && document.querySelector('[data-testid="phone-tab-vocab"]')?.getAttribute("data-active") === "true"`,
    "phone vocab tab opens vocab center",
  );
  const phoneVocab = await evaluate(`(() => ({
    vocab: Boolean(document.querySelector('[data-testid="vocab-center"]')),
    active: document.querySelector('[data-testid="phone-tab-vocab"]')?.getAttribute("data-active") === "true",
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))()`);
  check(
    "v2.3.0 B2 手机「单词」Tab：切换到单词本学习中心并高亮「单词」，无横向溢出",
    phoneVocab.vocab && phoneVocab.active && phoneVocab.docOverflow <= 1,
    JSON.stringify(phoneVocab),
  );

  // 「今日」→ 回首页
  await evaluate(`document.querySelector('[data-testid="phone-tab-today"]')?.click()`);
  await waitFor(
    `Boolean(document.querySelector('[data-testid="home-page"]')) && document.querySelector('[data-testid="phone-tab-today"]')?.getAttribute("data-active") === "true"`,
    "phone today tab returns home",
  );

  // 「我的」→ 打开设置（同步 / 备份 / 偏好都在里面），Esc 关闭后回「今日」高亮
  await evaluate(`document.querySelector('[data-testid="phone-tab-me"]')?.click()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="settings-modal"]'))`, "phone me tab opens settings");
  const meActive = await evaluate(
    `document.querySelector('[data-testid="phone-tab-me"]')?.getAttribute("data-active") === "true"`,
  );
  await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, "settings closed via Escape on phone");
  const todayActiveAfterMe = await evaluate(
    `document.querySelector('[data-testid="phone-tab-today"]')?.getAttribute("data-active") === "true"`,
  );
  check(
    "v2.3.0 B2 手机「今日 / 我的」Tab：今日一键回首页；我的打开设置弹层并高亮，关闭后回「今日」高亮",
    meActive && todayActiveAfterMe,
    JSON.stringify({ meActive, todayActiveAfterMe }),
  );

  // ---------------------------------------------------------------------
  // B3 拍题：拍照 → 离线 OCR → 选课程 → 建 Harness 任务 → 直投云端 MCP 队列
  // ---------------------------------------------------------------------
  await evaluate(`(() => {
    window.__qaCalls = window.__qaCalls || [];
    const prev = window.NoteForgeNative || {};
    window.NoteForgeNative = Object.assign({}, prev, {
      isOcrAvailable: () => true,
      ocrImageFile: (id, filePath) => {
        window.__qaCalls.push("ocr_question:" + filePath);
        setTimeout(() => {
          window.__onNativeOcrResult && window.__onNativeOcrResult(id, JSON.stringify({
            ok: true, width: 1200, height: 1600, text: "求极限 lim x→0 sinx/x", lines: [],
          }));
        }, 20);
      },
      pickQuestionImage: (source) => {
        window.__qaCalls.push("pick_question_image:" + source);
        setTimeout(() => {
          window.__onNativeQuestionCaptured && window.__onNativeQuestionCaptured(JSON.stringify({
            ok: true,
            fileName: "clip-question-qa.png",
            path: "/data/user/0/com.noteforge.zhishu/clips/clip-question-qa.png",
            width: 1200,
            height: 1600,
          }));
        }, 20);
      },
    });
  })()`);
  await evaluate(`document.querySelector('[data-testid="phone-tab-capture"]')?.click()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="phone-capture-panel"]'))`, "phone capture panel opened");
  const captureOpenState = await evaluate(`(() => ({
    active: document.querySelector('[data-testid="phone-tab-capture"]')?.getAttribute("data-active") === "true",
    cameraBtn: Boolean(document.querySelector('[data-testid="phone-capture-camera"]')),
    galleryBtn: Boolean(document.querySelector('[data-testid="phone-capture-gallery"]')),
    unavailable: Boolean(document.querySelector('[data-testid="phone-capture-unavailable"]')),
    submitDisabledBefore: document.querySelector('[data-testid="phone-capture-submit"]')?.disabled === true,
  }))()`);
  await evaluate(`document.querySelector('[data-testid="phone-capture-camera"]')?.click()`);
  await waitFor(
    `document.querySelector('[data-testid="phone-capture-text"]')?.value === "求极限 lim x→0 sinx/x"`,
    "phone capture OCR text filled",
  );
  await waitFor(
    `Boolean(document.querySelector('[data-testid="phone-capture-panel"] img'))`,
    "phone capture preview rendered",
  );
  const captureReady = await evaluate(`(() => ({
    text: document.querySelector('[data-testid="phone-capture-text"]')?.value || "",
    course: document.querySelector('[data-testid="phone-capture-course"]')?.value || "",
    preview: Boolean(document.querySelector('[data-testid="phone-capture-panel"] img')),
    submitEnabled: document.querySelector('[data-testid="phone-capture-submit"]')?.disabled === false,
    calls: (window.__qaCalls || []).filter((c) => c.startsWith("pick_question_image:") || c.startsWith("ocr_question:")),
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))()`);
  check(
    "v2.3.0 B3 手机「拍题」面板：调起拍照桥（pick_question_image:camera）→ 离线 OCR 自动回填题面 → 预览图渲染 → 默认归属首个课程，OCR 未完成前提交按钮禁用",
    captureOpenState.active && captureOpenState.cameraBtn && captureOpenState.galleryBtn
      && !captureOpenState.unavailable && captureOpenState.submitDisabledBefore
      && captureReady.text === "求极限 lim x→0 sinx/x" && captureReady.course === "c1"
      && captureReady.preview && captureReady.submitEnabled
      && captureReady.calls.includes("pick_question_image:camera")
      && captureReady.calls.includes("ocr_question:/data/user/0/com.noteforge.zhishu/clips/clip-question-qa.png")
      && captureReady.docOverflow <= 1,
    JSON.stringify({ captureOpenState, captureReady }),
  );
  await evaluate(`document.querySelector('[data-testid="phone-capture-submit"]')?.click()`);
  await waitFor(`!document.querySelector('[data-testid="phone-capture-panel"]')`, "phone capture panel closed after submit");
  await waitFor(
    `(document.body.innerText || "").includes("已加入待整理队列；还没有配置云端 / 局域网同步 Hub")`,
    "phone capture delivery toast shown",
  );
  const captureResult = await evaluate(`(() => {
    const task = (window.__qaState.harnessTasks || [])[0] || {};
    return {
      title: task.title || "",
      questionMd: task.questionMd || "",
      capturePath: task.capturePath || "",
      courseId: task.courseId || "",
      status: task.status || "",
      calledCreate: (window.__qaCalls || []).includes("create_harness_task"),
      toastNoChannel: (document.body.innerText || "").includes("已加入待整理队列；还没有配置云端 / 局域网同步 Hub"),
    };
  })()`);
  check(
    "v2.3.0 B3 拍题直投云端 MCP 队列：生成「拍题 · MM-DD HH:mm」Harness 任务（题面 + 截图路径 + 归属课程），立刻中继同步并在未配置通道时提示已入待整理队列",
    captureResult.calledCreate
      && /^拍题 · \d{2}-\d{2} \d{2}:\d{2}$/.test(captureResult.title)
      && captureResult.questionMd === "求极限 lim x→0 sinx/x"
      && captureResult.capturePath.endsWith("/clips/clip-question-qa.png")
      && captureResult.courseId === "c1" && captureResult.status === "pending"
      && captureResult.toastNoChannel,
    JSON.stringify(captureResult),
  );

  // ---------------------------------------------------------------------
  // B1 Android 平台模拟：「仅同步文字」开关（设置 → 同步 → 局域网客户端 / WebDAV 共用同一设置）
  // ---------------------------------------------------------------------
  await evaluate(`window.localStorage.setItem("noteforge:qa-platform", "android")`);
  await navigatePhone();
  await evaluate(`document.querySelector('[data-testid="phone-tab-me"]')?.click()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="settings-modal"]'))`, "android mock settings opened on phone");
  await waitFor(
    `Boolean(document.querySelector('[data-testid="lan-sync-attachments"]'))`,
    "lan sync attachments toggle rendered on android platform",
  );
  const attachBefore = await evaluate(`(() => {
    const box = document.querySelector('[data-testid="lan-sync-attachments"]');
    const label = box?.closest("label")?.innerText || "";
    return { checked: Boolean(box?.checked), label: label.replace(/\\s+/g, " ").trim(), settingsText: (document.querySelector('[data-testid="settings-modal"]')?.innerText || "").replace(/\\s+/g, " ") };
  })()`);
  await evaluate(`document.querySelector('[data-testid="lan-sync-attachments"]')?.click()`);
  await waitFor(`window.__qaState.syncAttachments === false`, "syncAttachments turned off from lan toggle");
  await waitFor(
    `(document.querySelector('[data-testid="lan-sync-attachments"]')?.closest("label")?.innerText || "").includes("仅文字同步")`,
    "lan toggle label switches to text-only",
  );
  const attachOff = await evaluate(`(() => {
    const box = document.querySelector('[data-testid="lan-sync-attachments"]');
    const label = box?.closest("label")?.innerText || "";
    return {
      checked: Boolean(box?.checked),
      state: window.__qaState.syncAttachments,
      label: label.replace(/\\s+/g, " ").trim(),
      called: (window.__qaCalls || []).includes("set_webdav_sync_attachments"),
      settingsText: (document.querySelector('[data-testid="settings-modal"]')?.innerText || "").replace(/\\s+/g, " "),
    };
  })()`);
  await evaluate(`document.querySelector('[data-testid="lan-sync-attachments"]')?.click()`);
  await waitFor(`window.__qaState.syncAttachments === true`, "syncAttachments turned back on");
  const attachOn = await evaluate(`(() => ({
    checked: Boolean(document.querySelector('[data-testid="lan-sync-attachments"]')?.checked),
    state: window.__qaState.syncAttachments,
    label: (document.querySelector('[data-testid="lan-sync-attachments"]')?.closest("label")?.innerText || "").replace(/\\s+/g, " ").trim(),
  }))()`);
  check(
    "v2.3.0 B1 Android 设置→同步「同步 PDF / 图片附件（仅文字同步）」开关：关闭后写入 syncAttachments=false，局域网客户端与 WebDAV 两处同步显示「仅文字同步」，再点恢复；两处共用同一设置",
    attachBefore.checked && attachBefore.label.includes("文字 + 附件")
      && !attachOff.checked && attachOff.state === false && attachOff.called && attachOff.label.includes("仅文字同步")
      && attachOff.settingsText.includes("WEBDAV 云存储同步（仅同步文字）")
      && attachOn.checked && attachOn.state === true && attachOn.label.includes("文字 + 附件"),
    JSON.stringify({ attachBefore, attachOff, attachOn }),
  );
  await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, "android mock settings closed");
  await evaluate(`window.localStorage.removeItem("noteforge:qa-platform")`);

  // ---------------------------------------------------------------------
  // B2 精简：知识地图隐藏复杂力导向图谱；阅读器手写工具栏默认收起，可点「笔栏」展开
  // ---------------------------------------------------------------------
  await navigatePhone();
  await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
  await waitFor(`Boolean(document.querySelector('nav[aria-label="主工作区切换"]'))`, "phone course workspace opened");
  await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="note-view-map"]'))`, "phone note view toggle ready");
  await evaluate(`document.querySelector('[data-testid="note-view-map"]')?.click()`);
  await waitFor(
    `document.querySelector('[data-testid="knowledge-map-panel"]')?.getAttribute("data-ready") === "true"`,
    "phone knowledge map panel ready",
  );
  const phoneMap = await evaluate(`(() => {
    const panel = document.querySelector('[data-testid="knowledge-map-panel"]');
    const placeholder = document.querySelector('[data-testid="knowledge-graph-phone-hidden"]');
    return {
      view: panel?.getAttribute("data-view") || "",
      treeRendered: Boolean(document.querySelector('[data-testid="knowledge-tree-view"]')),
      graphButton: Boolean(document.querySelector('[data-testid="knowledge-view-graph"]')),
      graphSvg: Boolean(document.querySelector('[data-testid="knowledge-graph-svg"]')),
      placeholder: Boolean(placeholder),
      placeholderText: (placeholder?.textContent || "").trim(),
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  })()`);
  check(
    "v2.3.0 B2 手机知识地图：默认隐藏复杂力导向关系图谱（无图谱 tab / 不渲染图谱），强制知识树视图并提示大屏可用，无横向溢出",
    phoneMap.view === "tree" && phoneMap.treeRendered && !phoneMap.graphButton && !phoneMap.graphSvg
      && phoneMap.placeholder && phoneMap.placeholderText.includes("关系图谱（大屏可用）")
      && phoneMap.docOverflow <= 1,
    JSON.stringify(phoneMap),
  );

  // 阅读器：手写工具栏默认收起，点「笔栏」展开 / 再点收起；底栏保持可见
  await evaluate(`(() => {
    const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("阅读"));
    tab?.click();
  })()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="doc-card-d1"]'))`, "phone documents tab ready");
  await evaluate(`window.__qaState.tinyPdf = true`);
  await evaluate(`document.querySelector('[data-testid="doc-card-d1"]')?.click()`);
  await waitFor(
    `Boolean(document.querySelector('[data-testid="reader-scroll"]')) && Boolean(document.getElementById("nf-pdf-page-1"))`,
    "phone pdf reader ready",
  );
  // 若阅读器不是默认手写模式，先切到「手写」以确保出现手写工具栏判定。
  await evaluate(`(() => {
    const g = document.querySelector('[role="group"][aria-label="阅读交互模式"]');
    const inkBtn = g && [...g.querySelectorAll("button")].find((b) => b.textContent.includes("手写"));
    if (inkBtn && inkBtn.getAttribute("aria-pressed") !== "true") inkBtn.click();
  })()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="reader-ink-rail-toggle"]'))`, "phone ink rail toggle visible");
  await sleep(200);
  const inkHiddenByDefault = await evaluate(`(() => ({
    toggle: Boolean(document.querySelector('[data-testid="reader-ink-rail-toggle"]')),
    pressed: document.querySelector('[data-testid="reader-ink-rail-toggle"]')?.getAttribute("aria-pressed"),
    rail: Boolean(document.querySelector('aside[aria-label="PDF 手写工具栏"]')),
    tabBar: Boolean(document.querySelector('[data-testid="phone-tab-bar"]')),
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))()`);
  await evaluate(`document.querySelector('[data-testid="reader-ink-rail-toggle"]')?.click()`);
  await waitFor(
    `Boolean(document.querySelector('aside[aria-label="PDF 手写工具栏"]')) && document.querySelector('[data-testid="reader-ink-rail-toggle"]')?.getAttribute("aria-pressed") === "true"`,
    "phone ink rail expanded via toggle",
  );
  const inkExpanded = await evaluate(`(() => {
    const rail = document.querySelector('aside[aria-label="PDF 手写工具栏"]');
    const r = rail?.getBoundingClientRect();
    return { rail: Boolean(rail), w: r ? Math.round(r.width) : 0, h: r ? Math.round(r.height) : 0 };
  })()`);
  await evaluate(`document.querySelector('[data-testid="reader-ink-rail-toggle"]')?.click()`);
  await waitFor(`!document.querySelector('aside[aria-label="PDF 手写工具栏"]')`, "phone ink rail collapsed again");
  check(
    "v2.3.0 B2 手机阅读器：手写工具栏默认收起（无 PDF 手写工具栏），点「笔栏」展开、再点收起；底部 Tab 栏保持可见，无横向溢出",
    inkHiddenByDefault.toggle && inkHiddenByDefault.pressed === "false" && !inkHiddenByDefault.rail
      && inkHiddenByDefault.tabBar && inkHiddenByDefault.docOverflow <= 1
      && inkExpanded.rail && inkExpanded.w > 0 && inkExpanded.h > 0,
    JSON.stringify({ inkHiddenByDefault, inkExpanded }),
  );

  // ---------------------------------------------------------------------
  // 边界：640 宽度不再属于手机（平板 / 桌面完全不受影响）；1440 桌面底栏与笔栏开关消失
  // ---------------------------------------------------------------------
  await setViewport(640, 900, true);
  await sleep(280);
  const at640 = await evaluate(`(() => ({
    phoneBar: Boolean(document.querySelector('[data-testid="phone-tab-bar"]')),
    inkToggle: Boolean(document.querySelector('[data-testid="reader-ink-rail-toggle"]')),
    rail: Boolean(document.querySelector('aside[aria-label="PDF 手写工具栏"]')),
  }))()`);
  await setViewport(639, 844, true);
  await sleep(280);
  const at639 = await evaluate(`(() => ({
    phoneBar: Boolean(document.querySelector('[data-testid="phone-tab-bar"]')),
    inkToggle: Boolean(document.querySelector('[data-testid="reader-ink-rail-toggle"]')),
    rail: Boolean(document.querySelector('aside[aria-label="PDF 手写工具栏"]')),
  }))()`);
  await setViewport(1440, 900, false);
  await sleep(280);
  const at1440 = await evaluate(`(() => ({
    phoneBar: Boolean(document.querySelector('[data-testid="phone-tab-bar"]')),
    inkToggle: Boolean(document.querySelector('[data-testid="reader-ink-rail-toggle"]')),
    rail: Boolean(document.querySelector('aside[aria-label="PDF 手写工具栏"]')),
  }))()`);
  check(
    "v2.3.0 B2 断点边界：640px 起（平板 / 桌面）不出现手机底栏且手写工具栏默认常显；639px 回到手机模式；1440 桌面完全恢复原行为",
    !at640.phoneBar && !at640.inkToggle && at640.rail
      && at639.phoneBar && at639.inkToggle && !at639.rail
      && !at1440.phoneBar && !at1440.inkToggle && at1440.rail,
    JSON.stringify({ at640, at639, at1440 }),
  );
  await evaluate(`window.__qaState.tinyPdf = false`);
  await sleep(200);
}
