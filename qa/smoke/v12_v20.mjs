import { VIEWPORT } from "./cdp.mjs";

export async function runV12ToV20Smoke({
  cdp,
  url,
  sleep,
  evaluate,
  waitFor,
  check,
  selectAllCourses,
  enterCourseAll,
}) {
    // v1.2.0 EXE 单词本功能闭环：列表搜索过滤、练习台自动朗读开关持久化、点击「原文 P.N」直达阅读器对应页码。
    await evaluate(`(() => {
      const now = new Date().toISOString();
      window.__qaState.flashcards.push(
        {
          id: "fc-vocab-1",
          courseId: "c1",
          noteId: null,
          excerptId: null,
          frontMd: "eigenvalue",
          backMd: "释义：特征值\\n音标：/ˈaɪɡənˌvæljuː/\\n例句：Every square matrix has at least one complex eigenvalue.\\n回跳：[[doc:d1#2]]",
          sourceType: "manual",
          tags: ["vocab", "math"],
          state: 0,
          due: null,
          stability: 0,
          difficulty: 0,
          reps: 0,
          lapses: 0,
          lastReview: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "fc-vocab-2",
          courseId: "c1",
          noteId: null,
          excerptId: null,
          frontMd: "orthogonal",
          backMd: "释义：正交的\\n例句：Two vectors are orthogonal if their dot product is zero.",
          sourceType: "manual",
          tags: ["vocab"],
          state: 0,
          due: null,
          stability: 0,
          difficulty: 0,
          reps: 0,
          lapses: 0,
          lastReview: null,
          createdAt: now,
          updatedAt: now,
        },
      );
    })()`);
    await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "back to home before vocab");
    await evaluate(`document.querySelector('[data-testid="home-start-vocab"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-center"]')`, "vocab center open");
    const vocabChrome = await evaluate(`({
      backHome: Boolean(document.querySelector('[data-testid="vocab-back-home"]')),
      hasNav: Boolean(document.querySelector('nav[aria-label="主工作区切换"]')),
      sidebarToggle: Boolean(document.querySelector('[data-testid="sidebar-toggle"]')),
      tabs: [...document.querySelectorAll('[data-testid="vocab-center"] [role="tablist"][aria-label="单词本子页签"] button')].map((b) => b.textContent.trim()),
      trackSwitchHidden: !document.querySelector('[data-testid="flashcard-track"]'),
      headerTitle: (document.querySelector('[data-testid="vocab-center"] h2')?.textContent || "").trim(),
    })`);
    check(
      "v1.5 三层导航 · vocab 单词本中心：← 返回首页 + 单词本中心标题，子页签背单词/英文精读，隐藏课程 Tab 与侧栏",
      vocabChrome.backHome && !vocabChrome.hasNav && !vocabChrome.sidebarToggle
        && vocabChrome.tabs.join("|") === "背单词|英文精读"
        && vocabChrome.trackSwitchHidden && vocabChrome.headerTitle === "单词本中心",
      JSON.stringify(vocabChrome),
    );
    // v1.6 独立单词本新建表单去技术字段：隐藏「归属课程 / 来源类型」，改为「所属词书 / 标签」+ 已有词书快捷标签
    await evaluate(`document.querySelector('[data-testid="flashcard-form-toggle"]')?.click()`);
    await waitFor(`document.querySelector('#create-flashcard-form')`, "vocab create form open");
    const vocabFormFields = await evaluate(`(() => {
      const form = document.querySelector('#create-flashcard-form');
      const text = form?.innerText || "";
      const bookInput = form?.querySelector('[data-testid="vocab-book-input"]');
      return {
        hidesCourse: !text.includes("归属课程") && !text.includes("独立课程"),
        hidesSource: !text.includes("来源类型"),
        hasBookLabel: text.includes("所属词书 / 标签"),
        bookPlaceholder: bookInput?.getAttribute("placeholder") || "",
        hasMathChip: Boolean(form?.querySelector('[data-testid="vocab-book-chip-math"]')),
        selectCount: form?.querySelectorAll("select").length || 0,
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="vocab-book-chip-math"]')?.click()`);
    await sleep(60);
    const vocabBookChipFilled = await evaluate(`document.querySelector('[data-testid="vocab-book-input"]')?.value || ""`);
    check(
      "v1.6 独立单词本表单去耦合：隐藏归属课程/来源类型只读框，改为所属词书/标签输入框 + 已有词书快捷标签点击即填",
      vocabFormFields.hidesCourse && vocabFormFields.hidesSource && vocabFormFields.hasBookLabel
        && vocabFormFields.bookPlaceholder.includes("考研核心") && vocabFormFields.bookPlaceholder.includes("CET-6")
        && vocabFormFields.hasMathChip && vocabFormFields.selectCount === 0
        && vocabBookChipFilled === "math",
      JSON.stringify({ vocabFormFields, vocabBookChipFilled }),
    );
    await evaluate(`document.querySelector('[data-testid="flashcard-form-toggle"]')?.click()`);
    await waitFor(`!document.querySelector('#create-flashcard-form')`, "vocab create form closed");
    await waitFor(`document.querySelector('[data-testid="vocab-search-input"]')`, "vocab search input visible");
    const beforeAuto = await evaluate(`document.querySelector('[data-testid="wordbook-auto-speak"]')?.getAttribute("aria-pressed")`);
    await evaluate(`document.querySelector('[data-testid="wordbook-auto-speak"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="wordbook-auto-speak"]')?.getAttribute("aria-pressed") === "true"`, "auto-speak enabled");
    const vocabCheck = await evaluate(`(() => {
      const autoBtn = document.querySelector('[data-testid="wordbook-auto-speak"]');
      const afterAuto = autoBtn?.getAttribute("aria-pressed");
      const storedAuto = localStorage.getItem("noteforge:vocab-auto-speak");
      autoBtn?.click();
      return { beforeAuto: ${JSON.stringify("false")}, afterAuto, storedAuto, hasSourceBtn: Boolean(document.querySelector('[data-testid="vocab-card-source-fc-vocab-1"]')) };
    })()`);
    vocabCheck.beforeAuto = beforeAuto;
    // Filter by Chinese meaning
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="vocab-search-input"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(input, "正交");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await waitFor(`document.querySelector('[data-testid="vocab-search-count"]')?.textContent?.includes("1 / 2")`, "vocab search filtered to 1/2");
    const vocabFilteredIds = await evaluate(`[...document.querySelectorAll('article[data-card-id]')].map((el) => el.getAttribute("data-card-id"))`);
    // Clear search and click source link to jump back to document reader
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="vocab-search-input"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await waitFor(`document.querySelector('[data-testid="vocab-card-source-fc-vocab-1"]')`, "vocab source button restored");
    await evaluate(`document.querySelector('[data-testid="vocab-card-source-fc-vocab-1"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-back-btn"]')`, "jumped from vocab card back to reader");
    const readerJump = await evaluate(`({
      title: document.querySelector('h3')?.textContent?.trim() || "",
      pageInput: document.querySelector('input[aria-label="跳转页码"]')?.value || "",
      inCourseMode: Boolean(document.querySelector('[data-testid="course-back-home"]'))
        && Boolean(document.querySelector('nav[aria-label="主工作区切换"]')),
    })`);
    await evaluate(`document.querySelector('[data-testid="reader-back-btn"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="reader-back-btn"]')`, "closed reader after vocab jump");
    check(
      "v1.2.0 EXE 单词本增强：列表按释义/单词搜索过滤、练习台自动朗读开关持久化、生词「原文 P.2」一键回跳对应课程阅读器",
      vocabCheck.beforeAuto === "false"
        && vocabCheck.afterAuto === "true"
        && vocabCheck.storedAuto === "1"
        && vocabCheck.hasSourceBtn
        && vocabFilteredIds.length === 1
        && vocabFilteredIds[0] === "fc-vocab-2"
        && readerJump.title.includes("线代讲义")
        && readerJump.pageInput === "2"
        && readerJump.inCourseMode,
      JSON.stringify({ vocabCheck, vocabFilteredIds, readerJump }),
    );

    // v1.6 阅读器层级与分屏体验：功能面板独立悬浮（零页面跳动）+ 书内协同侧栏（笔记 | AI 助教 | 闪卡）
    // + 书外分屏 embedded 工具栏完整可见不裁切。
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await evaluate(`(() => {
      window.__qaState.tinyPdf = true;
      window.__qaState.annotations = [
        {
          id: "hl-rm-1",
          documentId: "d1",
          pageNumber: 1,
          annoType: "highlight",
          color: "#f59e0b",
          geometryJson: JSON.stringify({ rects: [{ x: 0.1, y: 0.12, w: 0.3, h: 0.06 }, { x: 0.12, y: 0.2, w: 0.24, h: 0.05 }] }),
          comment: "Page one",
          createdAt: "2026-12-29T10:00:00.000Z",
          updatedAt: "2026-12-29T10:00:00.000Z",
        },
      ];
      window.dispatchEvent(new Event("noteforge:refresh-docs"));
    })()`);
    await waitFor(`document.querySelector('[data-testid="doc-card-d1"]')`, "doc card visible before reader float check");
    await evaluate(`document.querySelector('[data-testid="doc-card-d1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]')) && Boolean(document.querySelector('[data-testid="reader-scroll"]'))`, "desktop reader opened for float check");
    await waitFor(`(document.getElementById("nf-pdf-page-1")?.textContent || "").includes("Page one text")`, "pdf text layer ready for float check");
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-highlight-remove-hl-rm-1"]'))`, "highlight remove badge rendered on pdf page");
    const highlightBeforeRemove = await evaluate(`(() => {
      const badge = document.querySelector('[data-testid="reader-highlight-remove-hl-rm-1"]');
      const page = document.getElementById("nf-pdf-page-1");
      return {
        hadBadge: Boolean(badge),
        rectCount: page ? page.querySelectorAll(".mix-blend-multiply").length : 0,
        badgeLabel: badge?.getAttribute("aria-label") || "",
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="reader-highlight-remove-hl-rm-1"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="reader-highlight-remove-hl-rm-1"]') && (window.__qaState.annotations || []).length === 0`, "highlight annotation removed after clicking badge");
    const highlightAfterRemove = await evaluate(`(() => {
      const page = document.getElementById("nf-pdf-page-1");
      return {
        remaining: (window.__qaState.annotations || []).filter((a) => a.annoType === "highlight").length,
        rectCount: page ? page.querySelectorAll(".mix-blend-multiply").length : 0,
      };
    })()`);
    check(
      "v1.6 文字高亮可移除：PDF 高亮批注右上角显示移除角标，点击后从本地状态与后端删除批注，页面高亮层同步消失",
      highlightBeforeRemove.hadBadge
        && highlightBeforeRemove.rectCount >= 2
        && highlightBeforeRemove.badgeLabel === "移除高亮批注"
        && highlightAfterRemove.remaining === 0
        && highlightAfterRemove.rectCount === 0,
      JSON.stringify({ highlightBeforeRemove, highlightAfterRemove }),
    );

    const readerTopBefore = await evaluate(`document.querySelector('[data-testid="reader-scroll"]').getBoundingClientRect().top`);
    await evaluate(`document.querySelector('[data-testid="reader-find-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-find-panel"]')`, "find floating panel opened");
    const findFloat = await evaluate(`(() => {
      const scroll = document.querySelector('[data-testid="reader-scroll"]');
      const panel = document.querySelector('[data-testid="reader-find-panel"]');
      const host = panel?.closest('[data-nf-reader-float]');
      return {
        top: scroll.getBoundingClientRect().top,
        floating: Boolean(host) && getComputedStyle(host).position === "absolute",
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="reader-bookmark-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-bookmark-panel"]') && !document.querySelector('[data-testid="reader-find-panel"]')`, "bookmark floating panel replaces find panel");
    const bookmarkFloat = await evaluate(`(() => {
      const scroll = document.querySelector('[data-testid="reader-scroll"]');
      const panel = document.querySelector('[data-testid="reader-bookmark-panel"]');
      const host = panel?.closest('[data-nf-reader-float]');
      const card = panel?.parentElement;
      return {
        top: scroll.getBoundingClientRect().top,
        floating: Boolean(host) && getComputedStyle(host).position === "absolute",
        maxHeight: card ? getComputedStyle(card).maxHeight : "",
        overflowY: card ? getComputedStyle(card).overflowY : "",
      };
    })()`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await waitFor(`!document.querySelector('[data-testid="reader-bookmark-panel"]')`, "Escape closes floating bookmark panel");
    const readerAliveAfterEsc = await evaluate(`Boolean(document.querySelector('[data-testid="reader-back-btn"]'))`);
    check(
      "v1.6 阅读器浮层：查找 / 书签面板位于独立绝对定位浮层，打开时阅读滚动区 top 不变（零页面跳动），查找/书签互斥，Esc 逐层收起不退出阅读器",
      findFloat.floating && bookmarkFloat.floating
        && Math.abs(findFloat.top - readerTopBefore) <= 1
        && Math.abs(bookmarkFloat.top - readerTopBefore) <= 1
        && bookmarkFloat.overflowY === "auto"
        && bookmarkFloat.maxHeight !== "none"
        && readerAliveAfterEsc,
      JSON.stringify({ readerTopBefore, findFloat, bookmarkFloat, readerAliveAfterEsc }),
    );

    // v2.4.0 阅读器收口：左侧笔栏改为绝对定位悬浮后，切「划词 ↔ 手写」不挤压阅读区（reader-scroll 宽度不变），
    // 悬浮笔栏不遮挡 PDF 页面、页面不超出滚动区、无横向溢出。
    const railWidthMetrics = await evaluate(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const modeGroup = [...document.querySelectorAll('[role="group"]')].find((g) => g.getAttribute('aria-label') === '阅读交互模式');
      const btn = (label) => [...(modeGroup?.querySelectorAll('button') || [])].find((b) => (b.getAttribute('aria-label') || b.textContent || '').trim() === label || (b.textContent || '').trim() === label);
      const snap = () => {
        const s = document.querySelector('[data-testid="reader-scroll"]');
        const p = document.getElementById('nf-pdf-page-1');
        const sr = s.getBoundingClientRect();
        const pr = p.getBoundingClientRect();
        const rail = document.querySelector('aside[aria-label="PDF 手写工具栏"]');
        const rr = rail ? rail.getBoundingClientRect() : null;
        return {
          width: Math.round(s.clientWidth),
          overflowX: Math.round(s.scrollWidth - s.clientWidth),
          rail: Boolean(rail),
          railRight: rr ? Math.round(rr.right) : 0,
          pageLeft: Math.round(pr.left),
          pageRight: Math.round(pr.right),
          pageInside: pr.left >= sr.left - 0.5 && pr.right <= sr.right + 0.5,
          pageWidth: Math.round(pr.width),
        };
      };
      btn('划词')?.click();
      await sleep(260);
      const selectSnap = snap();
      btn('手写')?.click();
      for (let i = 0; i < 30 && !document.querySelector('aside[aria-label="PDF 手写工具栏"]'); i += 1) await sleep(100);
      await sleep(420);
      const inkSnap = snap();
      btn('划词')?.click();
      await sleep(260);
      const backSnap = snap();
      return { hasGroup: Boolean(modeGroup), selectSnap, inkSnap, backSnap };
    })()`);
    check(
      "v2.4.0 阅读器笔栏悬浮：切「划词 ↔ 手写」reader-scroll 宽度不变，悬浮笔栏不遮挡页面且无横向溢出",
      railWidthMetrics.hasGroup
        && railWidthMetrics.selectSnap.rail === false
        && railWidthMetrics.inkSnap.rail === true
        && railWidthMetrics.backSnap.rail === false
        && railWidthMetrics.selectSnap.width === railWidthMetrics.inkSnap.width
        && railWidthMetrics.selectSnap.width === railWidthMetrics.backSnap.width
        && railWidthMetrics.inkSnap.railRight <= railWidthMetrics.inkSnap.pageLeft
        && railWidthMetrics.selectSnap.pageInside
        && railWidthMetrics.inkSnap.pageInside
        && railWidthMetrics.backSnap.pageInside
        && railWidthMetrics.selectSnap.overflowX <= 1
        && railWidthMetrics.inkSnap.overflowX <= 1
        && railWidthMetrics.backSnap.overflowX <= 1,
      JSON.stringify(railWidthMetrics),
    );

    // 书内协同侧栏：笔记 | AI 助教 | 闪卡
    await evaluate(`document.querySelector('[data-testid="reader-side-pane-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-pane"]')`, "collaborative side pane opened");
    const sideDefault = await evaluate(`(() => {
      const pane = document.querySelector('[data-testid="reader-side-pane"]');
      return {
        tabs: [...document.querySelectorAll('[data-testid="reader-side-pane"] [role="tab"]')].map((b) => b.textContent.trim()),
        notesSelected: document.querySelector('[data-testid="reader-side-tab-notes"]')?.getAttribute("aria-selected") === "true",
        notesEditor: Boolean(document.querySelector('[data-testid="reader-side-notes"]')),
        width: Math.round(pane.getBoundingClientRect().width),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="reader-side-tab-ai"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-ai"]') && document.getElementById("ai-heading")`, "AI tab rendered in side pane");
    const aiTab = await evaluate(`({
      selected: document.querySelector('[data-testid="reader-side-tab-ai"]')?.getAttribute("aria-selected") === "true",
      hasPanel: Boolean(document.querySelector('[data-testid="reader-side-ai"] #ai-heading')),
    })`);
    await evaluate(`document.querySelector('[data-testid="reader-side-tab-flashcards"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-flashcards"]')`, "flashcards tab rendered in side pane");
    const fcTab = await evaluate(`(() => {
      const pane = document.querySelector('[data-testid="reader-side-flashcards"]');
      const text = pane?.innerText || "";
      return {
        selected: document.querySelector('[data-testid="reader-side-tab-flashcards"]')?.getAttribute("aria-selected") === "true",
        hasCourseCards: text.includes("泰勒公式展开到三阶") && text.includes("导数的定义"),
        hasNewBtn: Boolean(document.querySelector('[data-testid="reader-side-flashcard-new"]')),
        hasReviewBtn: Boolean(document.querySelector('[data-testid="reader-side-flashcard-review"]')),
      };
    })()`);
    // 快捷新建闪卡：自动绑定当前文档页码 [[doc:d1#1]]
    await evaluate(`document.querySelector('[data-testid="reader-side-flashcard-new"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-flashcard-front"]')`, "quick flashcard form opened");
    await evaluate(`(() => {
      const setValue = (el, value) => {
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      };
      setValue(document.querySelector('[data-testid="reader-side-flashcard-front"]'), "协同侧栏测试卡");
      setValue(document.querySelector('[data-testid="reader-side-flashcard-back"]'), "答案内容");
    })()`);
    await evaluate(`document.querySelector('[data-testid="reader-side-flashcard-save"]')?.click()`);
    await waitFor(`(window.__qaState.flashcards || []).some((c) => c.frontMd === "协同侧栏测试卡")`, "quick flashcard created from side pane");
    const quickCard = await evaluate(`(() => {
      const card = window.__qaState.flashcards.find((c) => c.frontMd === "协同侧栏测试卡");
      return { back: card?.backMd || "", courseId: card?.courseId || "", sourceType: card?.sourceType || "" };
    })()`);
    // 一键沉浸复习进入侧栏复习台
    await evaluate(`document.querySelector('[data-testid="reader-side-flashcard-review"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-review-card"]')`, "immersive review opened in side pane");
    await evaluate(`document.querySelector('[data-testid="reader-side-review-exit"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-flashcard-list"]')`, "review exited back to card list");
    // 工具栏「问 AI」入口已移除（与协同分屏的 AI 助教重复），AI 助教统一从协同分屏进入
    await evaluate(`document.querySelector('[data-testid="reader-side-tab-ai"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-ai"] input[aria-label="向 AI 助教提问"]')`, "AI tab input ready");
    const aiTabAfter = await evaluate(`({
      selected: document.querySelector('[data-testid="reader-side-tab-ai"]')?.getAttribute("aria-selected") === "true",
      noToolbarAsk: !document.querySelector('[data-testid="reader-ask-ai-page"]'),
      hasInput: Boolean(document.querySelector('[data-testid="reader-side-ai"] input[aria-label="向 AI 助教提问"]')),
    })`);
    check(
      "v1.6 书内协同侧栏：笔记 | AI 助教 | 闪卡 三段切换正常；闪卡页签列出本课闪卡并支持快捷新建（自动绑定 [[doc:d1#1]]）与一键沉浸复习；工具栏不再重复出现「问 AI」按钮，AI 助教仅从协同分屏进入",
      sideDefault.tabs.join("|") === "笔记|AI 助教|闪卡"
        && sideDefault.notesSelected && sideDefault.notesEditor && sideDefault.width >= 400
        && aiTab.selected && aiTab.hasPanel
        && fcTab.selected && fcTab.hasCourseCards && fcTab.hasNewBtn && fcTab.hasReviewBtn
        && quickCard.courseId === "c1" && quickCard.sourceType === "manual"
        && quickCard.back.includes("[[doc:d1#1]]")
        && aiTabAfter.selected && aiTabAfter.noToolbarAsk && aiTabAfter.hasInput,
      JSON.stringify({ sideDefault, aiTab, fcTab, quickCard, aiTabAfter }),
    );

    await evaluate(`document.querySelector('[data-testid="reader-back-btn"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="reader-back-btn"]')`, "reader closed before split check");
    await evaluate(`(() => {
      window.__qaState.flashcards = window.__qaState.flashcards.filter((c) => c.frontMd !== "协同侧栏测试卡");
    })()`);

    // 书外分屏：开启时自动收起左侧课程栏；embedded 阅读器工具栏完整可见不被裁切
    // v2.1 Batch 1：竖屏转横屏会自动展开常驻侧栏，这里先归一化侧栏为展开态（不再盲目点击 toggle 反向收起）
    if (!(await evaluate(`Boolean(document.querySelector('aside[aria-label="课程侧边栏"]'))`))) {
      await evaluate(`document.querySelector('[data-testid="sidebar-toggle"]')?.click()`);
    }
    await waitFor(`Boolean(document.querySelector('aside[aria-label="课程侧边栏"]'))`, "sidebar opened before split check");
    await evaluate(`document.querySelector('button[aria-label="分屏"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('button[aria-label="退出分屏"]'))`, "split mode enabled");
    await sleep(150);
    const splitCollapsed = await evaluate(`({
      sidebarHidden: !document.querySelector('aside[aria-label="课程侧边栏"]'),
      rightPanel: document.body.innerText.includes("右侧协同面板"),
    })`);
    await evaluate(`document.querySelector('[data-testid="doc-card-d1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]')) && Boolean(document.querySelector('[data-testid="reader-scroll"]'))`, "embedded reader opened in split mode");
    await waitFor(`(document.getElementById("nf-pdf-page-1")?.textContent || "").includes("Page one text")`, "embedded pdf text layer ready");
    const embeddedToolbar = await evaluate(`(() => {
      const root = document.querySelector('[data-testid="reader-scroll"]')?.closest('.rounded-2xl');
      const rect = root?.getBoundingClientRect();
      const check = (name, sel) => {
        const el = document.querySelector(sel);
        if (!el) return { name, exists: false };
        const r = el.getBoundingClientRect();
        return {
          name,
          exists: true,
          width: Math.round(r.width),
          height: Math.round(r.height),
          inReader: Boolean(rect && r.left >= rect.left - 1 && r.right <= rect.right + 1 && r.top >= rect.top - 1 && r.bottom <= rect.bottom + 1),
          inViewport: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1,
          visible: r.width > 0 && r.height > 0,
        };
      };
      const bar = document.querySelector('[data-testid="reader-back-btn"]')?.closest('.border-b');
      return {
        readerRect: rect ? { left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom) } : null,
        viewport: innerWidth,
        buttons: [
          check("zoom", 'button[title="放大"]'),
          check("find", '[data-testid="reader-find-toggle"]'),
          check("bookmark", '[data-testid="reader-bookmark-toggle"]'),
          check("pageInput", 'input[aria-label="跳转页码"]'),
          check("prevPage", 'button[aria-label="上一页"]'),
          check("nextPage", 'button[aria-label="下一页"]'),
          check("modeGroup", '[role="group"][aria-label="阅读交互模式"]'),
          check("clip", 'button[aria-label="截图记笔记"]'),
          check("harness", '[data-testid="reader-send-harness"]'),
        ],
        sidePaneToggleHidden: !document.querySelector('[data-testid="reader-side-pane-toggle"]'),
        askAiToolbarRemoved: !document.querySelector('[data-testid="reader-ask-ai-page"]'),
        toolbarOverflow: bar ? bar.scrollWidth - bar.clientWidth : -1,
      };
    })()`);
    const allEmbeddedButtonsOk = embeddedToolbar.buttons.every(
      (b) => b.exists && b.visible && b.inReader && b.inViewport,
    );
    check(
      "v1.6 书外分屏：开启分屏自动收起左侧课程栏，宽度留给左书+右协同面板；embedded 阅读器隐藏书内分屏按钮与重复的「问 AI」，缩放/查找/书签/翻页/划词手写/截图/Harness 全部完整可见且不被裁切",
      splitCollapsed.sidebarHidden && splitCollapsed.rightPanel
        && embeddedToolbar.readerRect
        && embeddedToolbar.readerRect.right <= embeddedToolbar.viewport + 1
        && embeddedToolbar.sidePaneToggleHidden
        && embeddedToolbar.askAiToolbarRemoved
        && allEmbeddedButtonsOk
        && embeddedToolbar.toolbarOverflow <= 1,
      JSON.stringify({ splitCollapsed, embeddedToolbar }),
    );

    // 收尾：关闭分屏阅读器与分屏模式，恢复平板视口，避免影响后续首页 / 单词本用例。
    await evaluate(`document.querySelector('[data-testid="reader-back-btn"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="reader-back-btn"]')`, "embedded reader closed after split check");
    await evaluate(`document.querySelector('button[aria-label="退出分屏"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('button[aria-label="分屏"]'))`, "split mode exited after check");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: true });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });

    // v2.0 Batch 3：PDF 阅读器顶栏「本页精读」提取当前页并带 sourceDocId/sourcePage 跳入英文精读
    await evaluate(`document.querySelector('[data-testid="doc-card-d1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-scroll"]'))`, "reader reopened for intensive page");
    await waitFor(`(document.getElementById("nf-pdf-page-1")?.textContent || "").includes("Page one text")`, "pdf text layer ready for intensive page");
    const intensiveBtn = await evaluate(`(() => {
      const btn = document.querySelector('[data-testid="reader-intensive-page"]');
      const text = btn?.textContent?.trim() || "";
      const rect = btn?.getBoundingClientRect();
      return { exists: Boolean(btn), text, visible: Boolean(rect && rect.width > 0 && rect.height > 0) };
    })()`);
    await evaluate(`window.__qaReadingSnapshot = { articles: localStorage.getItem("noteforge:reading_articles:v1"), current: localStorage.getItem("noteforge:reading_current:v1") }; document.querySelector('[data-testid="reader-intensive-page"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="article-reader"]')) && (document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent || "").includes("线代讲义")`, "pdf page sent to intensive reading", 20000);
    const intensiveResult = await evaluate(`(() => {
      const title = document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent?.trim() || "";
      const text = document.querySelector('[data-testid="article-reader"]')?.innerText || "";
      const stored = JSON.parse(localStorage.getItem("noteforge:reading_articles:v1") || "[]");
      const latest = stored[0] || {};
      return {
        title,
        hasPageText: /Page (one|two|three) text/.test(text),
        hasAnchorText: /原文 P\\.\\d+/.test(text),
        sourceDocId: latest.sourceDocId || "",
        sourcePage: latest.sourcePage || 0,
        source: latest.source || "",
      };
    })()`);
    check(
      "v2.0 Batch 3 PDF 阅读器「本页精读」：顶栏紧凑入口提取当前页并带 sourceDocId/sourcePage 跳入英文精读",
      intensiveBtn.exists && intensiveBtn.visible && intensiveBtn.text.includes("本页精读")
        && intensiveResult.title.includes("线代讲义") && intensiveResult.title.includes("P." + intensiveResult.sourcePage)
        && intensiveResult.hasPageText && intensiveResult.hasAnchorText
        && intensiveResult.sourceDocId === "d1" && intensiveResult.sourcePage >= 1 && intensiveResult.sourcePage <= 3
        && intensiveResult.source.includes("原文 P." + intensiveResult.sourcePage),
      JSON.stringify({ intensiveBtn, intensiveResult }),
    );
    await evaluate(`(() => {
      const snap = window.__qaReadingSnapshot;
      if (snap) {
        if (snap.articles === null) localStorage.removeItem("noteforge:reading_articles:v1");
        else localStorage.setItem("noteforge:reading_articles:v1", snap.articles);
        if (snap.current === null) localStorage.removeItem("noteforge:reading_current:v1");
        else localStorage.setItem("noteforge:reading_current:v1", snap.current);
      }
    })()`);
    await evaluate(`(() => { window.__qaState.tinyPdf = false; })()`);

    // v1.2.0 词卡自由导入（粘贴词单 / 文章提词）+ Harness 按学习记录选易忘词做近义词/相近词例句对比。
    await evaluate(`document.querySelector('[data-testid="vocab-back-home"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "back to home before vocab import");
    await evaluate(`document.querySelector('[data-testid="home-start-vocab"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-center"]')`, "vocab center reopened for import");
    await waitFor(`document.querySelector('[data-testid="vocab-import-open"]')`, "vocab import button visible");
    await evaluate(`document.querySelector('[data-testid="vocab-import-open"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-import-tab-article"]')`, "article import tab visible");

    // v1.6 万词词库防卡顿 + 词书标签：粘贴 60 词预览默认只渲染 15 条样本；批量导入走 create_flashcards_batch 且整批自动带上词书标签；列表默认 50 条 + 加载更多
    await evaluate(`document.querySelector('[data-testid="vocab-import-tab-paste"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-paste-textarea"]')`, "paste textarea visible");
    await evaluate(`(() => {
      const area = document.querySelector('[data-testid="vocab-paste-textarea"]');
      const areaSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      areaSetter.call(area, Array.from({ length: 60 }, (_, i) => "batchword" + i + " - 批量词" + i).join("\\n"));
      area.dispatchEvent(new Event("input", { bubbles: true }));
      const book = document.querySelector('[data-testid="vocab-import-book-tag"]');
      const inputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      inputSetter.call(book, "考研核心");
      book.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(80);
    await evaluate(`document.querySelector('[data-testid="vocab-paste-parse"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-import-confirm"]')`, "vocab paste preview visible");
    const vocabImportPreviewCheck = await evaluate(`(() => {
      const confirm = document.querySelector('[data-testid="vocab-import-confirm"]');
      const preview = confirm?.closest("div.rounded-xl");
      return {
        renderedRows: preview ? preview.querySelectorAll("ul li").length : -1,
        statsText: preview?.innerText || "",
        hasMoreButton: Boolean(preview?.querySelector('[data-testid="vocab-import-more"]')),
        confirmText: confirm?.textContent?.trim() || "",
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="vocab-import-confirm"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="vocab-import-confirm"]')`, "vocab paste batch import finished");
    await waitFor(`document.querySelectorAll("article[data-card-id]").length === 50 && Boolean(document.querySelector('[data-testid="vocab-load-more"]'))`, "vocab list paginated to first 50 after batch import");
    const vocabBatchImport = await evaluate(`(() => {
      const created = window.__qaState.flashcards.filter((card) => String(card.frontMd || "").startsWith("batchword"));
      const vocabCourse = window.__qaState.courses.find((course) => course.name === "单词本");
      const loadMore = document.querySelector('[data-testid="vocab-load-more"]');
      const select = document.querySelector('[data-testid="vocab-book-filter"]');
      return {
        createdCount: created.length,
        allTagged: created.every((card) => (card.tags || []).includes("单词") && (card.tags || []).includes("考研核心")),
        allInVocabCourse: Boolean(vocabCourse) && created.every((card) => card.courseId === vocabCourse.id),
        usedBatchApi: (window.__qaCalls || []).includes("create_flashcards_batch"),
        listArticles: document.querySelectorAll("article[data-card-id]").length,
        loadMoreText: loadMore?.textContent?.trim() || "",
        hasBookFilter: Boolean(select) && [...(select?.options || [])].some((option) => option.value === "考研核心"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="vocab-load-more"]')?.click()`);
    await sleep(80);
    const vocabAfterLoadMore = await evaluate(`({
      listArticles: document.querySelectorAll("article[data-card-id]").length,
      remainingLoadMore: Boolean(document.querySelector('[data-testid="vocab-load-more"]')),
    })`);
    await evaluate(`(() => {
      const select = document.querySelector('[data-testid="vocab-book-filter"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set;
      setter.call(select, "考研核心");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await waitFor(`(document.querySelector('[data-testid="vocab-search-count"]')?.textContent || "").includes("命中 60 / 62")`, "book filter 考研核心 matches 60/62");
    const vocabBookFiltered = await evaluate(`({
      listArticles: document.querySelectorAll("article[data-card-id]").length,
      loadMoreText: document.querySelector('[data-testid="vocab-load-more"]')?.textContent?.trim() || "",
    })`);
    await evaluate(`(() => {
      const select = document.querySelector('[data-testid="vocab-book-filter"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set;
      setter.call(select, "");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await waitFor(`document.querySelectorAll("article[data-card-id]").length === 50`, "book filter cleared back to first 50");
    check(
      "v1.6 万词词库防卡顿 + 词书标签：导入预览默认只渲染前 15 条样本、导入走 create_flashcards_batch 整批打词书标签，列表默认 50 条 + 加载更多，词书筛选对全量生效",
      vocabImportPreviewCheck.renderedRows === 15
        && vocabImportPreviewCheck.statsText.includes("新增 60")
        && vocabImportPreviewCheck.hasMoreButton
        && vocabImportPreviewCheck.confirmText.includes("确认导入 60 个单词")
        && vocabBatchImport.createdCount === 60
        && vocabBatchImport.allTagged && vocabBatchImport.allInVocabCourse
        && vocabBatchImport.usedBatchApi && vocabBatchImport.hasBookFilter
        && vocabBatchImport.listArticles === 50
        && vocabBatchImport.loadMoreText.includes("加载更多（剩余 12 词）")
        && vocabAfterLoadMore.listArticles === 62 && !vocabAfterLoadMore.remainingLoadMore
        && vocabBookFiltered.listArticles === 50
        && vocabBookFiltered.loadMoreText.includes("加载更多（剩余 10 词）"),
      JSON.stringify({ vocabImportPreviewCheck, vocabBatchImport, vocabAfterLoadMore, vocabBookFiltered }),
    );

    await evaluate(`document.querySelector('[data-testid="vocab-import-open"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-import-tab-article"]')`, "article import panel reopened");
    await evaluate(`document.querySelector('[data-testid="vocab-import-tab-article"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-article-textarea"]')`, "article textarea visible");
    await evaluate(`(() => {
      const area = document.querySelector('[data-testid="vocab-article-textarea"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(area, "Quantum algorithms accelerate combinatorial optimization across logistics.");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="vocab-article-extract"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-article-preview"]')`, "article candidates extracted");
    const articleExtractCount = await evaluate(`document.querySelectorAll('[data-testid="vocab-article-preview"] li').length`);
    await evaluate(`document.querySelector('[data-testid="vocab-article-confirm"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="vocab-article-preview"]')`, "article vocab imported");
    // Open Harness → click "按学习记录选易忘词做近义词对比"
    await evaluate(`document.querySelector('[data-testid="flashcards-open-harness"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="harness-pick-weak-vocab"]')`, "harness weak vocab button visible");
    await evaluate(`document.querySelector('[data-testid="harness-pick-weak-vocab"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="harness-instruction"]')?.value || "").includes("近义词")`, "harness synonym preset filled");
    const harnessVocabCheck = await evaluate(`({
      checkedCount: [...document.querySelectorAll('[data-testid="harness-card-checkbox"]')].filter((el) => el.checked).length,
      renderedCheckboxes: document.querySelectorAll('[data-testid="harness-card-checkbox"]').length,
      loadMoreText: document.querySelector('[data-testid="harness-card-load-more"]')?.textContent || "",
      instruction: document.querySelector('[data-testid="harness-instruction"]')?.value || "",
    })`);
    await evaluate(`(() => {
      const close = [...document.querySelectorAll('button')].find((b) => b.getAttribute("aria-label") === "关闭" || (b.textContent || "").trim() === "关闭");
      close?.click();
    })()`);
    await waitFor(`!document.querySelector('[data-testid="harness-pick-weak-vocab"]')`, "harness closed after vocab check");
    check(
      "v1.2.0 文章提词入库 + Harness 按学习记录选易忘词做近义词/相近词例句对比（万词列表分批渲染不卡顿）",
      articleExtractCount >= 4
        && harnessVocabCheck.checkedCount >= 2
        && harnessVocabCheck.renderedCheckboxes > 0
        && harnessVocabCheck.renderedCheckboxes <= 50
        && harnessVocabCheck.loadMoreText.includes("加载更多（剩余")
        && harnessVocabCheck.instruction.includes("近义词")
        && harnessVocabCheck.instruction.includes("例句"),
      JSON.stringify({ articleExtractCount, harnessVocabCheck }),
    );

    // v1.5 扇贝式英文精读：点词查释义、TTS、自动带例句入生词本、AI 语境详解、段落/全文翻译与课程笔记导入。
    await evaluate(`document.querySelector('[data-testid="vocab-tab-reading"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-reader"]')`, "article reader open");
    const articleInit = await evaluate(`({
      paragraphs: document.querySelectorAll('[data-testid^="article-paragraph-"]').length,
      hasCuriosityWord: Boolean(document.querySelector('[data-testid="article-word-curiosity"]')),
      selectedTitle: document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent?.trim() || "",
      speakBtn: Boolean(document.querySelector('[data-testid="article-word-curiosity"]')),
      bilingualTab: Boolean(document.querySelector('[data-testid="article-mode-bilingual"]')),
      translateAll: Boolean(document.querySelector('[data-testid="article-translate-all"]')),
    })`);
    check(
      "v1.5 英文精读：内置示例文章渲染段落与可点击单词，提供纯英文/中英双语切换与一键翻译全文",
      articleInit.paragraphs === 4 && articleInit.hasCuriosityWord && articleInit.selectedTitle.includes("Deliberate Practice")
        && articleInit.bilingualTab && articleInit.translateAll,
      JSON.stringify(articleInit),
    );

    // 未配置 AI 模型时，段落翻译给出友好引导
    await evaluate(`document.querySelector('[data-testid="article-translate-para-0"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-translation-error"]')`, "friendly AI missing message");
    const noAiMessage = await evaluate(`document.querySelector('[data-testid="article-translation-error"]')?.textContent || ""`);
    check(
      "v1.5 英文精读：未配置 AI 模型时段落翻译给出友好引导提示",
      noAiMessage.includes("还没配置 AI 模型"),
      noAiMessage,
    );

    // 点词查释义（在线词典返回英文释义，未命中中文时提示可配置 AI 增强）
    await evaluate(`document.querySelector('[data-testid="article-word-curiosity"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-popover-def-0"]')`, "word popover online result");
    const onlineLookup = await evaluate(`({
      word: document.querySelector('[data-testid="article-popover-word"]')?.textContent?.trim() || "",
      phonetic: document.querySelector('[data-testid="article-popover-phonetic"]')?.textContent?.trim() || "",
      def: document.querySelector('[data-testid="article-popover-def-0"]')?.textContent || "",
      notice: document.querySelector('[data-testid="article-word-popover"]')?.textContent || "",
      addText: document.querySelector('[data-testid="article-add-vocab"]')?.textContent?.trim() || "",
      hasSpeak: Boolean(document.querySelector('[data-testid="article-word-popover"] button[aria-label^="朗读"]')),
    })`);
    check(
      "v1.5 英文精读点词：展示单词、音标、词性释义与朗读按钮，并提供加入生词本/AI 语境详解",
      onlineLookup.word === "curiosity" && onlineLookup.phonetic === "/ˈkjuːriəsəti/"
        && onlineLookup.def.includes("strong desire to know") && onlineLookup.notice.includes("配置 AI 模型")
        && onlineLookup.addText.includes("加入生词本") && onlineLookup.hasSpeak,
      JSON.stringify(onlineLookup),
    );

    // 一键加入生词本：自动带上所在原句例句
    await evaluate(`document.querySelector('[data-testid="article-add-vocab"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="article-add-vocab"]')?.textContent || "").includes("已在生词本")`, "word added to vocab");
    const addedVocabCard = await evaluate(`(() => {
      const list = window.__qaState.flashcards;
      const card = [...list].reverse().find((c) => String(c.frontMd || "").toLowerCase() === "curiosity");
      return card ? { frontMd: card.frontMd, backMd: card.backMd, tags: card.tags, courseName: window.__qaState.courses.find((c) => c.id === card.courseId)?.name || "" } : null;
    })()`);
    check(
      "v1.5 英文精读加入生词本：自动填入所在原句例句，并归入独立「单词本」占位课程",
      Boolean(addedVocabCard)
        && addedVocabCard.backMd.includes("Curiosity is the engine of durable memory.")
        && addedVocabCard.backMd.includes("例句：")
        && (addedVocabCard.tags || []).includes("vocab")
        && addedVocabCard.courseName === "单词本",
      JSON.stringify(addedVocabCard),
    );

    // 配置 AI 后：AI 语境详解 + 段落翻译 + 一键翻译全文（带本地缓存）
    await evaluate(`window.__qaState.aiProviders.push({ id: "p-qa", name: "QA 模型", isDefault: true })`);
    await evaluate(`document.querySelector('[data-testid="article-ai-context"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="article-popover-chinese"]')?.textContent || "").includes("语境释义")`, "AI context explanation shown");
    const aiContextText = await evaluate(`document.querySelector('[data-testid="article-word-popover"]')?.textContent || ""`);
    await evaluate(`document.querySelector('[data-testid="article-translate-para-0"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-translation-0"]')`, "paragraph translation shown");
    await evaluate(`document.querySelector('[data-testid="article-translate-all"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-translation-3"]')`, "full article translated");
    const translationCheck = await evaluate(`({
      count: document.querySelectorAll('[data-testid^="article-translation-"]').length,
      first: document.querySelector('[data-testid="article-translation-0"]')?.textContent || "",
      cached: Object.keys(JSON.parse(localStorage.getItem("noteforge:reading_translations:v1") || "{}")).length,
      cachedDict: Object.keys(JSON.parse(localStorage.getItem("noteforge:dict_cache:v1") || "{}")).length,
    })`);
    check(
      "v1.5 英文精读：AI 语境详解 + 段落翻译 + 一键翻译全文，译文/词典写入本地缓存",
      aiContextText.includes("语境释义：好奇心") && translationCheck.count === 4
        && translationCheck.first.includes("【QA译文】") && translationCheck.cached >= 4
        && translationCheck.cachedDict >= 1,
      JSON.stringify({ aiContextText: aiContextText.slice(0, 120), translationCheck }),
    );

    // 导入英文文章：生词本已有词自动淡琥珀色下划线高亮
    await evaluate(`document.querySelector('[data-testid="article-add-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-import-textarea"]')`, "article import panel");
    await evaluate(`(() => {
      const title = document.querySelector('input[aria-label="文章标题"]');
      const setInput = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setInput.call(title, "Linear Algebra Reading");
      title.dispatchEvent(new Event("input", { bubbles: true }));
      const area = document.querySelector('[data-testid="article-import-textarea"]');
      const setArea = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setArea.call(area, "Eigenvalue and orthogonal vectors are central to spectral theory.\\n\\nCuriosity drives memory.");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="article-import-save"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-word-eigenvalue"]')`, "imported article rendered");
    const importCheck = await evaluate(`({
      title: document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent?.trim() || "",
      paragraphs: document.querySelectorAll('[data-testid^="article-paragraph-"]').length,
      eigenvalueClass: document.querySelector('[data-testid="article-word-eigenvalue"]')?.className || "",
      curiosityClass: document.querySelector('[data-testid="article-word-curiosity"]')?.className || "",
      storedArticles: JSON.parse(localStorage.getItem("noteforge:reading_articles:v1") || "[]").length,
    })`);
    check(
      "v1.5 英文精读导入：粘贴文章保存并阅读，生词本已有词（eigenvalue/curiosity）自动高亮，文章列表持久化",
      importCheck.title === "Linear Algebra Reading" && importCheck.paragraphs === 2
        && importCheck.eigenvalueClass.includes("border-amber") && importCheck.curiosityClass.includes("border-amber")
        && importCheck.storedArticles >= 2,
      JSON.stringify(importCheck),
    );

    // 从课程空间选择已导入的笔记加载阅读
    await evaluate(`document.querySelector('[data-testid="article-picker-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid^="article-pick-note-"]')`, "course note picker options");
    const pickerCount = await evaluate(`document.querySelectorAll('[data-testid^="article-pick-note-"]').length`);
    await evaluate(`document.querySelector('[data-testid^="article-pick-note-"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="article-course-picker"]')`, "note loaded as article");
    const noteArticle = await evaluate(`({
      title: document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent?.trim() || "",
      paragraphs: document.querySelectorAll('[data-testid^="article-paragraph-"]').length,
    })`);
    check(
      "v1.5 英文精读课程联动：可从课程空间选择已导入的文本笔记加载为阅读文章",
      pickerCount >= 1 && noteArticle.title.length > 0 && noteArticle.paragraphs >= 1,
      JSON.stringify({ pickerCount, noteArticle }),
    );
    // 关闭查词浮窗，保持后续课表测试界面干净
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(120);

    // v2.0 Batch 3：离线词典状态与管理入口 + 免费词典导入后 0 联网秒出中文
    await evaluate(`document.querySelector('[data-testid="article-offline-dict-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="offline-dict-modal"]')`, "offline dictionary modal opened");
    const offlineDictEntry = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="offline-dict-modal"]');
      const text = modal?.innerText || "";
      return {
        toggleText: document.querySelector('[data-testid="article-offline-dict-toggle"]')?.textContent?.trim() || "",
        hasNotImported: text.includes("未导入"),
        hasCompliance: text.includes("不内置版权词库") && text.includes("开源 MIT 词典") && text.includes("ECDICT") && text.includes("CSV/TSV"),
        hasFileInput: Boolean(modal?.querySelector('[data-testid="offline-dict-file-input"]')),
        hasTextarea: Boolean(modal?.querySelector('[data-testid="offline-dict-textarea"]')),
        hasPathInput: Boolean(modal?.querySelector('[data-testid="offline-dict-path-input"]')),
        hasClear: Boolean(modal?.querySelector('[data-testid="offline-dict-clear"]')),
      };
    })()`);
    check(
      "v2.0 Batch 3 离线词典入口与合规说明：展示「未导入」状态，提示不内置版权词库、支持导入开源 MIT 词典 / 自备 CSV/TSV",
      offlineDictEntry.hasNotImported && offlineDictEntry.hasCompliance && offlineDictEntry.hasFileInput
        && offlineDictEntry.hasTextarea && offlineDictEntry.hasPathInput && offlineDictEntry.hasClear,
      JSON.stringify(offlineDictEntry),
    );
    await evaluate(`(() => {
      const area = document.querySelector('[data-testid="offline-dict-textarea"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(area, "word,phonetic,definition,translation\\ncuriosity,/ˌkjʊəriˈɒsəti/,n. strong desire,好奇心；求知欲\\nmemory,/ˈmeməri/,n. the faculty of recalling,记忆；记忆力\\nresilient,/rɪˈzɪliənt/,adj. strong,有韧性的\\nserendipity,/ˌserənˈdɪpəti/,n. luck,意外发现珍奇事物的能力");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="offline-dict-import-text"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="offline-dict-status"]')?.textContent || "").includes("已导入 4 条")`, "offline dictionary imported");
    const offlineDictAfterImport = await evaluate(`(() => ({
      status: document.querySelector('[data-testid="offline-dict-status"]')?.textContent?.trim() || "",
      toggleText: document.querySelector('[data-testid="article-offline-dict-toggle"]')?.textContent?.trim() || "",
      stats: window.__qaState.offlineDict ? Object.keys(window.__qaState.offlineDict.entries).length : 0,
      usedImportApi: (window.__qaCalls || []).includes("import_offline_dictionary_text"),
    }))()`);
    check(
      "v2.0 Batch 3 离线词典导入：粘贴 CSV 词表导入成功，顶栏状态按钮实时更新已导入词数",
      offlineDictAfterImport.status.includes("已导入 4 条") && offlineDictAfterImport.toggleText.includes("4 词")
        && offlineDictAfterImport.stats === 4 && offlineDictAfterImport.usedImportApi,
      JSON.stringify(offlineDictAfterImport),
    );
    await evaluate(`document.querySelector('[data-testid="offline-dict-close"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="offline-dict-modal"]')`, "offline dictionary modal closed");

    // 切到含 memory 的已导入精读文章，点词查 offline 词典：0 联网、秒出音标 + 中文释义
    await evaluate(`(() => {
      const select = document.querySelector('[data-testid="article-select"]');
      const option = [...(select?.options || [])].find((o) => o.textContent.includes("Linear Algebra Reading"));
      if (option) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set;
        setter.call(select, option.value);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="article-word-memory"]'))`, "linear algebra article rendered");
    await evaluate(`document.querySelector('[data-testid="article-word-memory"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-popover-chinese"]')`, "offline dictionary popover result");
    const offlineLookupResult = await evaluate(`(() => ({
      word: document.querySelector('[data-testid="article-popover-word"]')?.textContent?.trim() || "",
      phonetic: document.querySelector('[data-testid="article-popover-phonetic"]')?.textContent?.trim() || "",
      chinese: document.querySelector('[data-testid="article-popover-chinese"]')?.textContent?.trim() || "",
      popoverText: document.querySelector('[data-testid="article-word-popover"]')?.textContent || "",
      usedOfflineCall: (window.__qaCalls || []).includes("lookup_offline_dictionary"),
    }))()`);
    check(
      "v2.0 Batch 3 精读点词走本地离线词典：命中 memory 音标与中文释义，标注「离线词典」且不依赖联网或 AI",
      offlineLookupResult.word === "memory" && offlineLookupResult.phonetic === "/ˈmeməri/"
        && offlineLookupResult.chinese.includes("记忆") && offlineLookupResult.popoverText.includes("离线词典")
        && offlineLookupResult.usedOfflineCall,
      JSON.stringify(offlineLookupResult),
    );
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(80);

    // 统一「+ 添加文章」弹窗：4 Tab（粘贴 / PDF / RSS / URL 剪藏），阅读区顶部不并排堆导入大按钮
    await evaluate(`document.querySelector('[data-testid="article-add-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-add-modal"]')`, "add article modal opened");
    const addModalStructure = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="article-add-modal"]');
      const tabs = [...(modal?.querySelectorAll('[data-testid^="article-add-tab-"]') || [])].map((b) => b.textContent.trim());
      return {
        tabs,
        defaultPaste: Boolean(modal?.querySelector('[data-testid="article-import-panel"]')),
        legacyImportToggleGone: !document.querySelector('[data-testid="article-import-toggle"]'),
        legacyClipToggleGone: !document.querySelector('[data-testid="article-clip-toggle"]'),
        hasClose: Boolean(modal?.querySelector('[data-testid="article-add-close"]')),
      };
    })()`);
    check(
      "v2.0 Batch 3 统一点击「添加文章」弹窗：收纳粘贴文本 / 导入 PDF / 每日外刊 RSS / URL 一键剪藏 四个 Tab，不再并排堆导入按钮",
      addModalStructure.tabs.length === 4 && addModalStructure.tabs.includes("粘贴 / 导入文本")
        && addModalStructure.tabs.includes("导入 PDF") && addModalStructure.tabs.includes("每日外刊 RSS")
        && addModalStructure.tabs.includes("URL 一键剪藏") && addModalStructure.defaultPaste
        && addModalStructure.legacyImportToggleGone && addModalStructure.legacyClipToggleGone && addModalStructure.hasClose,
      JSON.stringify(addModalStructure),
    );

    // 导入 PDF 精读：选课程书架 PDF + 页码范围 1-2，提取进度与原文锚点 sourceDocId/sourcePage
    await evaluate(`(() => { window.__qaState.tinyPdf = true; })()`);
    await evaluate(`document.querySelector('[data-testid="article-add-tab-pdf"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-pdf-panel"]')`, "pdf import tab visible");
    const pdfTabUi = await evaluate(`(() => ({
      pickDoc: Boolean(document.querySelector('[data-testid="article-pick-pdf-d1"]')),
      fileInput: Boolean(document.querySelector('[data-testid="article-pdf-file-input"]')),
      range: document.querySelector('[data-testid="article-pdf-range-input"]')?.value || "",
      extractBtn: Boolean(document.querySelector('[data-testid="article-pdf-extract"]')),
      docText: document.querySelector('[data-testid="article-pick-pdf-d1"]')?.textContent || "",
    }))()`);
    await evaluate(`document.querySelector('[data-testid="article-pick-pdf-d1"]')?.click()`);
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="article-pdf-range-input"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(input, "1-2");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(60);
    await evaluate(`document.querySelector('[data-testid="article-pdf-extract"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="article-add-modal"]') && (document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent || "").includes("线代讲义 · P.1-2")`, "pdf pages imported to reading", 20000);
    const pdfImportResult = await evaluate(`(() => {
      const title = document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent?.trim() || "";
      const readerText = document.querySelector('[data-testid="article-reader"]')?.innerText || "";
      const stored = JSON.parse(localStorage.getItem("noteforge:reading_articles:v1") || "[]");
      const latest = stored[0] || {};
      return {
        title,
        hasPageOne: readerText.includes("Page one text"),
        hasPageTwo: readerText.includes("Page two text"),
        hasAnchor: readerText.includes("原文 P.1"),
        sourceDocId: latest.sourceDocId || "",
        sourcePage: latest.sourcePage || 0,
        source: latest.source || "",
      };
    })()`);
    check(
      "v2.0 Batch 3 PDF 精读导入：可从课程书架选 PDF + 页码范围，提取正文并保留 sourceDocId/sourcePage 原文锚点",
      pdfTabUi.pickDoc && pdfTabUi.fileInput && pdfTabUi.range === "1-3" && pdfTabUi.extractBtn
        && pdfTabUi.docText.includes("线代讲义") && pdfImportResult.title.includes("线代讲义 · P.1-2")
        && pdfImportResult.hasPageOne && pdfImportResult.hasPageTwo && pdfImportResult.hasAnchor
        && pdfImportResult.sourceDocId === "d1" && pdfImportResult.sourcePage === 1
        && pdfImportResult.source.includes("原文 P.1"),
      JSON.stringify({ pdfTabUi, pdfImportResult }),
    );

    // 带锚点文章加入生词本：自动写入 [[doc:d1#1]] 回跳链接
    await evaluate(`document.querySelector('[data-testid="article-word-page"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-add-vocab"]')`, "pdf page word popover");
    await evaluate(`document.querySelector('[data-testid="article-add-vocab"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="article-add-vocab"]')?.textContent || "").includes("已在生词本")`, "pdf page word added to vocab");
    const anchoredVocabCard = await evaluate(`(() => {
      const list = window.__qaState.flashcards || [];
      const card = [...list].reverse().find((c) => String(c.frontMd || "").toLowerCase() === "page");
      return card ? { backMd: card.backMd || "", tags: card.tags || [] } : null;
    })()`);
    check(
      "v2.0 Batch 3 精读锚点回跳：带 sourceDocId/sourcePage 的 PDF 文章加入生词本自动写入 [[doc:d1#1]]",
      Boolean(anchoredVocabCard) && anchoredVocabCard.backMd.includes("[[doc:d1#1]]") && anchoredVocabCard.tags.includes("vocab"),
      JSON.stringify(anchoredVocabCard),
    );
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await evaluate(`(() => { window.__qaState.tinyPdf = false; })()`);

    // 每日外刊 RSS：预置 4 源（v2.4.0 退役 phys-org）、刷新列表、点文章清洗正文进入精读
    await evaluate(`document.querySelector('[data-testid="article-add-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-add-modal"]')`, "add modal reopened for rss");
    await evaluate(`document.querySelector('[data-testid="article-add-tab-rss"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-rss-panel"]')`, "rss tab visible");
    const rssPanelUi = await evaluate(`(() => {
      const panel = document.querySelector('[data-testid="article-rss-panel"]');
      const text = panel?.innerText || "";
      return {
        sources: panel ? panel.querySelectorAll('[data-testid^="rss-source-toggle-"]').length : 0,
        scienceDailyChecked: Boolean(panel?.querySelector('[data-testid="rss-source-toggle-sciencedaily-top"]')?.checked),
        directInCnTag: text.includes("国内可直连"),
        hasCustomInputs: Boolean(panel?.querySelector('[data-testid="rss-custom-url"]')) && Boolean(panel?.querySelector('[data-testid="rss-add-source"]')),
        hasReset: Boolean(panel?.querySelector('[data-testid="rss-reset-sources"]')),
        hasRefresh: Boolean(panel?.querySelector('[data-testid="rss-refresh"]')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="rss-refresh"]')?.click()`);
    await waitFor(`document.querySelectorAll('[data-testid="rss-article-item"]').length > 0`, "rss articles loaded", 8000);
    const rssListUi = await evaluate(`(() => {
      const panel = document.querySelector('[data-testid="article-rss-panel"]');
      const items = [...(panel?.querySelectorAll('[data-testid="rss-article-item"]') || [])];
      return {
        count: items.length,
        firstText: items[0]?.textContent || "",
        message: panel?.querySelector('[data-testid="rss-message"]')?.textContent || "",
        feedFetched: (window.__qaState.fetchedUrls || []).some((u) => /sciencedaily|aeon|github\.blog|phys\.org|arxiv/.test(u)),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="rss-article-item"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="article-add-modal"]') && (document.querySelector('[data-testid="article-reader"]')?.innerText || "").includes("deliberate practice")`, "rss article opened in reading", 8000);
    const rssOpened = await evaluate(`(() => {
      const stored = JSON.parse(localStorage.getItem("noteforge:reading_articles:v1") || "[]");
      const latest = stored[0] || {};
      const text = document.querySelector('[data-testid="article-reader"]')?.innerText || "";
      return { source: latest.source || "", title: latest.title || "", hasCleanedText: text.includes("deliberate practice") && text.includes("Focus on weakness") && !text.includes("# Deliberate") && !text.includes("原文链接") };
    })()`);
    check(
      "v2.0 Batch 3 每日外刊 RSS：预置 4 个公开免费源、查看国内直连标记与自定义入口，刷新最新文章并点击清洗正文进入英文精读",
      rssPanelUi.sources >= 4 && rssPanelUi.scienceDailyChecked && rssPanelUi.directInCnTag
        && rssPanelUi.hasCustomInputs && rssPanelUi.hasReset && rssPanelUi.hasRefresh
        && rssListUi.count >= 4 && rssListUi.feedFetched && rssListUi.firstText.includes("QA Daily Reading")
        && rssOpened.source.includes("每日外刊：") && rssOpened.hasCleanedText,
      JSON.stringify({ rssPanelUi, rssListUi, rssOpened }),
    );

    // v1.3 学期课表中枢：打开课表弹窗 → 导入 CSV 课表并自动建课 → 周课表网格展示 + 首页「今日下节课」联动
    await evaluate(`document.querySelector('[data-testid="timetable-open-btn"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="timetable-modal"]')`, "timetable modal opened");
    await evaluate(`document.querySelector('[data-testid="timetable-import-btn"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="timetable-import-tabs"]') && document.querySelector('[data-testid="timetable-import-panel"]')`, "timetable import tabs");
    const timetableShellUi = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="timetable-modal"]');
      const header = modal?.querySelector("header");
      const headerButtons = header ? [...header.querySelectorAll("button")].map((b) => b.textContent.trim()).filter(Boolean) : [];
      const tabs = modal ? [...modal.querySelectorAll('[data-testid="timetable-import-tabs"] button')].map((b) => ({ text: b.textContent.trim(), pressed: b.getAttribute("aria-pressed") })) : [];
      return {
        headerButtons,
        oldMergedGone: !modal?.querySelector('[data-testid="timetable-ai-import-btn"], [data-testid="timetable-web-import-btn"]'),
        tabs,
        hasAdd: Boolean(modal?.querySelector('[data-testid="timetable-add-btn"]')),
        hasImport: Boolean(modal?.querySelector('[data-testid="timetable-import-btn"]')),
        hasPeriods: Boolean(modal?.querySelector('[data-testid="timetable-periods-btn"]')),
        hasExport: Boolean(modal?.querySelector('[data-testid="timetable-export-btn"]')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="timetable-import-tab-web"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="timetable-web-import-panel"]')`, "timetable web import tab panel");
    await evaluate(`document.querySelector('[data-testid="timetable-import-tab-ai"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="timetable-ai-image-panel"]')`, "timetable ai image tab panel");
    await evaluate(`document.querySelector('[data-testid="timetable-import-tab-file"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="timetable-import-panel"] textarea')`, "timetable import textarea");
    check(
      "v2.0 Batch 4 课表顶栏精简为 4 按钮（+ 添加课程 / 导入课表 / 作息时间 / 导出），「导入课表」内 3 个 Tab（网页导入 / 文件·文本 / AI 识图）",
      timetableShellUi.headerButtons.length === 4
        && timetableShellUi.headerButtons[0].includes("添加课程")
        && timetableShellUi.headerButtons[1] === "导入课表"
        && timetableShellUi.headerButtons[2] === "作息时间"
        && timetableShellUi.headerButtons[3] === "导出"
        && timetableShellUi.oldMergedGone && timetableShellUi.hasAdd && timetableShellUi.hasImport && timetableShellUi.hasPeriods && timetableShellUi.hasExport
        && timetableShellUi.tabs.length === 3
        && timetableShellUi.tabs[0].text === "网页导入" && timetableShellUi.tabs[1].text === "文件 · 文本" && timetableShellUi.tabs[2].text === "AI 识图"
        && timetableShellUi.tabs[1].pressed === "true",
      JSON.stringify(timetableShellUi),
    );
    await evaluate(`(() => {
      const area = document.querySelector('[data-testid="timetable-modal"] textarea');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      const jsDay = new Date().getDay();
      const todayWd = jsDay === 0 ? 7 : jsDay;
      setter.call(area, "课程名称,星期,开始节次,结束节次,起始周,结束周,单双周,教室,老师\\n离散数学," + todayWd + ",11,12,1,18,all,教三-401,王老师");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await waitFor(`[...document.querySelectorAll('[data-testid="timetable-modal"] button')].some((b) => b.textContent?.includes("确认导入"))`, "timetable import confirm button");
    await evaluate(`([...document.querySelectorAll('[data-testid="timetable-modal"] button')].find((b) => b.textContent?.includes("确认导入")))?.click()`);
    await waitFor(`document.querySelector('[data-testid^="timetable-slot-"]')`, "timetable slot rendered in grid");
    const gridSlotText = await evaluate(`document.querySelector('[data-testid^="timetable-slot-"]')?.innerText || ""`);
    // v2.0 Batch 4：作息时间 3 套高校模板一键套用
    await evaluate(`document.querySelector('[data-testid="timetable-periods-btn"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="timetable-periods-panel"]')`, "timetable periods panel");
    const periodPresetCount = await evaluate(`document.querySelectorAll('[data-testid^="timetable-period-preset-"]').length`);
    const readPeriodPreset = async () => evaluate(`(() => {
      const firstRow = document.querySelector('[data-testid="timetable-period-row-1"]');
      const inputs = firstRow ? [...firstRow.querySelectorAll('input[type="time"]')] : [];
      const rows = document.querySelectorAll('[data-testid^="timetable-period-row-"]').length;
      const notice = document.querySelector('[data-testid="timetable-modal"]')?.innerText || "";
      return { start: inputs[0]?.value || "", end: inputs[1]?.value || "", rows, notice: notice.includes("已套用") };
    })()`);
    await evaluate(`document.querySelector('[data-testid="timetable-period-preset-late_830"]')?.click()`);
    await sleep(90);
    const periodLate = await readPeriodPreset();
    await evaluate(`document.querySelector('[data-testid="timetable-period-preset-long_50"]')?.click()`);
    await sleep(90);
    const periodLong = await readPeriodPreset();
    await evaluate(`document.querySelector('[data-testid="timetable-period-preset-standard_45"]')?.click()`);
    await sleep(90);
    const periodStandard = await readPeriodPreset();
    check(
      "v2.0 Batch 4 课表作息时间预设：3 套高校模板（45 分钟早八 / 50 分钟长节 / 早八半）一键套用并填充全部 12 节",
      periodPresetCount === 3
        && periodLate.start === "08:30" && periodLate.end === "09:15" && periodLate.rows === 12 && periodLate.notice
        && periodLong.start === "08:00" && periodLong.end === "08:50" && periodLong.rows === 12 && periodLong.notice
        && periodStandard.start === "08:00" && periodStandard.end === "08:45" && periodStandard.rows === 12 && periodStandard.notice,
      JSON.stringify({ periodPresetCount, periodLate, periodLong, periodStandard }),
    );
    await evaluate(`document.querySelector('[aria-label="关闭课表"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="timetable-modal"]')`, "timetable modal closed");
    check(
      "v1.3 学期课表中枢：CSV 导入并自动建课、周课表网格展示与导出入口正常",
      gridSlotText.includes("离散数学") && gridSlotText.includes("教三-401"),
      JSON.stringify({ gridSlotText }),
    );

    // 返回首页，验证 v1.3 Batch 3 学习 Web 空间（首页入口 → web 极简顶栏 → 分类筛选 → 自定义书签增删 → 截图粘贴入库）
    for (let backStep = 0; backStep < 3; backStep += 1) {
      const atHome = await evaluate(`Boolean(document.querySelector('[data-testid="home-page"]'))`);
      if (atHome) break;
      await evaluate(`(() => {
        const back = document.querySelector('[data-testid="vocab-back-home"]')
          || document.querySelector('[data-testid="course-back-home"]')
          || document.querySelector('[data-testid="web-back-home"]');
        back?.click();
      })()`);
      await sleep(220);
    }
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "back to home before web hub checks");
    // v1.3 Batch 3: 学习 Web 空间（首页入口 → web 极简顶栏 → 分类筛选 → 自定义书签增删 → 截图粘贴入库）
    const homeWebCard = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="home-web-card"]');
      const text = (card?.innerText || "").replace(/\\s+/g, " ");
      return {
        exists: Boolean(card),
        hasOpen: Boolean(document.querySelector('[data-testid="home-web-open"]')),
        chips: card ? card.querySelectorAll('[data-testid^="home-web-chip-"]').length : 0,
        text,
      };
    })()`);
    check(
      "v1.3 学习 Web 首页入口：显眼卡片展示常用站点芯片并进入完整空间",
      homeWebCard.exists && homeWebCard.hasOpen && homeWebCard.chips >= 4
        && homeWebCard.text.includes("学习 Web") && homeWebCard.text.includes("B 站学习区"),
      JSON.stringify(homeWebCard),
    );
    await evaluate(`document.querySelector('[data-testid="home-web-open"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-hub-panel"]')`, "web hub panel");
    const webChrome = await evaluate(`(() => {
      const header = document.querySelector("header");
      return {
        back: Boolean(document.querySelector('[data-testid="web-back-home"]')),
        headerText: (header?.innerText || "").replace(/\\s+/g, " "),
        hasCourseNav: Boolean(document.querySelector('nav[aria-label="主工作区切换"]')),
        hasSidebarToggle: Boolean(document.querySelector('[data-testid="sidebar-toggle"]')),
        hasUrlInput: Boolean(document.querySelector('[data-testid="web-url-input"]')),
        hasTargetCourse: Boolean(document.querySelector('[data-testid="web-target-course"]')),
        targetValue: document.querySelector('[data-testid="web-target-course"]')?.value || "",
      };
    })()`);
    check(
      "v1.3 学习 Web 极简顶栏：← 首页 + 学习 Web，隐藏课程 4 Tab，地址栏与目标课程就绪",
      webChrome.back && webChrome.headerText.includes("学习 Web")
        && !webChrome.hasCourseNav && !webChrome.hasSidebarToggle
        && webChrome.hasUrlInput && webChrome.hasTargetCourse && webChrome.targetValue === "c1",
      JSON.stringify(webChrome),
    );

    await evaluate(`document.querySelector('[data-testid="web-category-drive"]')?.click()`);
    await sleep(120);
    const webDrive = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="web-bookmarks-card"]');
      const text = card?.innerText || "";
      return {
        pressed: document.querySelector('[data-testid="web-category-drive"]')?.getAttribute("aria-selected") || "",
        hasQuark: text.includes("夸克网盘"),
        hasBaidu: text.includes("百度网盘"),
        hasAlipan: text.includes("阿里云盘"),
        hasOneDrive: text.includes("OneDrive"),
        hidesBilibili: !text.includes("B 站学习区"),
      };
    })()`);
    check(
      "v1.3 学习 Web 分类筛选：常用网盘分类仅显示 4 个网盘书签",
      webDrive.pressed === "true" && webDrive.hasQuark && webDrive.hasBaidu
        && webDrive.hasAlipan && webDrive.hasOneDrive && webDrive.hidesBilibili,
      JSON.stringify(webDrive),
    );
    await evaluate(`document.querySelector('[data-testid="web-category-all"]')?.click()`);
    await sleep(100);

    // 自定义书签新增 / 编辑 / 删除 + 危险协议拦截
    await evaluate(`document.querySelector('[data-testid="web-add-bookmark-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-bookmark-form"]')`, "web bookmark form");
    await evaluate(`(() => {
      const setValue = (el, value) => {
        const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      setValue(document.querySelector('[data-testid="web-bookmark-name"]'), "学校教务系统");
      setValue(document.querySelector('[data-testid="web-bookmark-url"]'), "jw.example.edu.cn");
    })()`);
    await evaluate(`document.querySelector('[data-testid="web-bookmark-save"]')?.click()`);
    await waitFor(`[...document.querySelectorAll('[data-testid^="web-bookmark-"]')].some((el) => (el.innerText || "").includes("学校教务系统"))`, "custom bookmark added");
    const customAdded = await evaluate(`(() => {
      const list = JSON.parse(localStorage.getItem("noteforge:web-hub:v1") || "[]");
      const item = list.find((b) => b.name === "学校教务系统");
      return { id: item?.id || "", url: item?.url || "", category: item?.category || "", builtIn: item?.builtIn };
    })()`);
    check(
      "v1.3 学习 Web 自定义书签：自动补全 https:// 并写入 localStorage",
      customAdded.id.startsWith("web-") && customAdded.url === "https://jw.example.edu.cn/"
        && customAdded.category === "custom" && customAdded.builtIn === false,
      JSON.stringify(customAdded),
    );

    // 危险协议拦截提示
    await evaluate(`document.querySelector('[data-testid="web-add-bookmark-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-bookmark-form"]')`, "web bookmark form for invalid url");
    await evaluate(`(() => {
      const setValue = (el, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      };
      setValue(document.querySelector('[data-testid="web-bookmark-name"]'), "危险链接");
      setValue(document.querySelector('[data-testid="web-bookmark-url"]'), "javascript:alert(1)");
    })()`);
    await evaluate(`document.querySelector('[data-testid="web-bookmark-save"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-bookmark-error"]')`, "invalid url rejected");
    const invalidUrlBlocked = await evaluate(`({
      error: document.querySelector('[data-testid="web-bookmark-error"]')?.textContent?.trim() || "",
      stillOpen: Boolean(document.querySelector('[data-testid="web-bookmark-form"]')),
      count: JSON.parse(localStorage.getItem("noteforge:web-hub:v1") || "[]").length,
    })`);
    check(
      "v1.3 学习 Web 书签安全：拒绝 javascript: 等危险协议并保留表单提示",
      invalidUrlBlocked.error.includes("http") && invalidUrlBlocked.stillOpen && invalidUrlBlocked.count === 19,
      JSON.stringify(invalidUrlBlocked),
    );
    await evaluate(`document.querySelector('[data-testid="web-bookmark-form"] button[type="button"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="web-bookmark-form"]')`, "bookmark form closed");

    // 删除自定义书签
    await evaluate(`document.querySelector('[data-testid="web-bookmark-delete-${customAdded.id}"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="web-bookmark-${customAdded.id}"]')`, "custom bookmark deleted");
    const afterDelete = await evaluate(`JSON.parse(localStorage.getItem("noteforge:web-hub:v1") || "[]").length`);
    check("v1.3 学习 Web 自定义书签删除：从列表与 localStorage 同步移除", afterDelete === 18, `count=${afterDelete}`);

    // 地址栏打开：调用原生独立学习窗口命令并自动补全协议
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="web-url-input"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "www.icourse163.org");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="web-open-url"]')?.click()`);
    await waitFor(`(window.__qaState.openedStudyWeb || []).some((item) => item.url === "https://www.icourse163.org/")`, "study web window invoked");
    const openedWeb = await evaluate(`window.__qaState.openedStudyWeb || []`);
    check(
      "v1.3 学习 Web 打开网址：自动补全 https 并调用原生学习窗口（桌面 open_study_web_window / Android StudyWebActivity）",
      openedWeb.some((item) => item.url === "https://www.icourse163.org/"),
      JSON.stringify(openedWeb),
    );

    // 网课截图粘贴 / 选择图片 → 收入错题本（OCR + 错题笔记 + FSRS 闪卡）
    await evaluate(`(() => {
      const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==";
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], "web-course.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector('[data-testid="web-clip-file-input"]');
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await waitFor(`document.querySelector('[data-testid="web-clip-preview"]')`, "web clip preview after paste/select");
    const clipEntry = await evaluate(`(() => ({
      preview: Boolean(document.querySelector('[data-testid="web-clip-preview"]')),
      modeNote: Boolean(document.querySelector('[data-testid="web-clip-mode-note"]')),
      modeMistake: Boolean(document.querySelector('[data-testid="web-clip-mode-mistake"]')),
      modeHarness: Boolean(document.querySelector('[data-testid="web-clip-mode-harness"]')),
      importEnabled: !document.querySelector('[data-testid="web-clip-import-btn"]')?.disabled,
    }))()`);
    check(
      "v1.3 网课截图快速导入区：粘贴 / 选择截图即时预览，支持 笔记 / 错题本 / Harness 三种入库方式",
      clipEntry.preview && clipEntry.modeNote && clipEntry.modeMistake
        && clipEntry.modeHarness && clipEntry.importEnabled,
      JSON.stringify(clipEntry),
    );
    await evaluate(`document.querySelector('[data-testid="web-clip-mode-mistake"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-clip-reason"]')`, "web clip mistake reason selector");
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="web-clip-note"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "网课极限题");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="web-clip-import-btn"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="web-clip-status"]')?.textContent || "").includes("错题本")`, "web clip imported as mistake");
    const clipImported = await evaluate(`(() => {
      const note = window.__qaState.notes.find((n) => n.title === "网课极限题");
      const card = note ? window.__qaState.flashcards.find((c) => c.noteId === note.id) : null;
      return {
        noteId: note?.id || "",
        noteType: note?.noteType || "",
        tags: note?.tags || [],
        hasStem: (note?.contentMd || "").includes("## 题干"),
        hasSolution: (note?.contentMd || "").includes("## 解析"),
        hasClip: (note?.contentMd || "").includes("noteforge-clip://"),
        hasOcr: (note?.contentMd || "").includes("OCR"),
        cardLinked: card?.noteId === note?.id,
        cardFront: card?.frontMd || "",
        captures: (window.__qaState.harnessCaptures || []).length,
      };
    })()`);
    check(
      "v1.3 网课截图收入错题本：复用本地 OCR 生成结构化错题笔记 + 关联 FSRS 重刷闪卡",
      clipImported.noteType === "mistake" && clipImported.tags.includes("错因：概念不清")
        && clipImported.hasStem && clipImported.hasSolution && clipImported.hasClip
        && clipImported.hasOcr && clipImported.cardLinked && clipImported.cardFront.includes("noteforge-clip://")
        && clipImported.captures >= 1,
      JSON.stringify(clipImported),
    );

    // v1.3 Batch 4: 免费网页 AI 分组 + openExternal 标记 + URL 一键剪藏
    await evaluate(`document.querySelector('[data-testid="web-category-ai"]')?.click()`);
    await sleep(120);
    const aiCategory = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="web-bookmarks-card"]');
      const text = card?.innerText || "";
      return {
        pressed: document.querySelector('[data-testid="web-category-ai"]')?.getAttribute("aria-selected") || "",
        hasDeepSeek: text.includes("DeepSeek"),
        hasGemini: text.includes("Gemini"),
        hasChatGPT: text.includes("ChatGPT"),
        externalButtons: card ? card.querySelectorAll('[data-testid^="web-bookmark-external-"]').length : 0,
        hidesBilibili: !text.includes("B 站学习区"),
      };
    })()`);
    check(
      "v1.3 Batch 4 免费网页 AI 分组：内置 6 个 AI 书签并标记系统浏览器打开",
      aiCategory.pressed === "true" && aiCategory.hasDeepSeek && aiCategory.hasGemini
        && aiCategory.hasChatGPT && aiCategory.externalButtons >= 6 && aiCategory.hidesBilibili,
      JSON.stringify(aiCategory),
    );
    await evaluate(`document.querySelector('[data-testid="web-bookmark-external-builtin-ai-deepseek"]')?.click()`);
    await waitFor(`(window.__qaState.openedUrls || []).some((url) => url === "https://chat.deepseek.com/")`, "deepseek external browser opened");
    const openedUrls = await evaluate(`window.__qaState.openedUrls || []`);
    check(
      "v1.3 Batch 4 免费网页 AI 系统浏览器打开：调用 open_external_url 而非代理/注入",
      openedUrls.includes("https://chat.deepseek.com/"),
      JSON.stringify(openedUrls),
    );
    await evaluate(`document.querySelector('[data-testid="web-category-all"]')?.click()`);
    await sleep(80);

    // URL 一键剪藏：抓取 → 清洗 Markdown 预览 → 送入英文精读
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="web-url-clip-input"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "https://example.com/deliberate-practice");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="web-url-clip-fetch"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-url-clip-preview"]')`, "web url clip preview");
    const webClipPreview = await evaluate(`(() => {
      const preview = document.querySelector('[data-testid="web-url-clip-preview"]');
      const text = preview?.innerText || "";
      return {
        hasTitle: text.includes("Deliberate Practice Guide"),
        hasLink: text.includes("原文链接：https://example.com/deliberate-practice"),
        hasList: text.includes("- Focus on weakness"),
        hidesScript: !text.includes("alert(1)"),
        hasSaveNote: Boolean(document.querySelector('[data-testid="web-url-clip-save-note"]')),
        hasSendReading: Boolean(document.querySelector('[data-testid="web-url-clip-send-reading"]')),
        fetched: (window.__qaState.fetchedUrls || []).includes("https://example.com/deliberate-practice"),
      };
    })()`);
    check(
      "v1.3 Batch 4 URL 一键剪藏（学习 Web）：后端抓取清洗为干净 Markdown 并提供存笔记 / 送入精读入口",
      webClipPreview.hasTitle && webClipPreview.hasLink && webClipPreview.hasList
        && webClipPreview.hidesScript && webClipPreview.hasSaveNote
        && webClipPreview.hasSendReading && webClipPreview.fetched,
      JSON.stringify(webClipPreview),
    );
    await evaluate(`document.querySelector('[data-testid="web-url-clip-send-reading"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-reader"]')`, "clipped article sent to reading");
    const sentReading = await evaluate(`(() => ({
      title: document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent || "",
      hasClippedContent: (document.querySelector('[data-testid="article-reader"]')?.innerText || "").toLowerCase().includes("deliberate practice"),
    }))()`);
    check(
      "v1.3 Batch 4 网页剪藏送入英文精读：自动写入文章列表并切换到精读页面",
      sentReading.title.includes("Deliberate Practice Guide") && sentReading.hasClippedContent,
      JSON.stringify(sentReading),
    );

    // 精听 / 写作批改模式切换 + 阅读器 URL 剪藏入口
    await evaluate(`document.querySelector('[data-testid="article-study-listening"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-listening-panel"]')`, "listening panel");
    const listeningUi = await evaluate(`(() => ({
      panel: Boolean(document.querySelector('[data-testid="article-listening-panel"]')),
      sentences: document.querySelectorAll('[data-testid^="article-sentence-"]').length,
      play: Boolean(document.querySelector('[data-testid="article-listen-play-0"]')),
      speed075: Boolean(document.querySelector('[data-testid="article-listen-speed-0.75"]')),
      speed1: Boolean(document.querySelector('[data-testid="article-listen-speed-1"]')),
      speed125: Boolean(document.querySelector('[data-testid="article-listen-speed-1.25"]')),
      loop: Boolean(document.querySelector('[data-testid="article-listen-loop"]')),
      masked: (document.querySelector('[data-testid="article-sentence-text-0"]')?.innerText || "").includes("•"),
      input: Boolean(document.querySelector('[data-testid="article-dictation-input-0"]')),
      checkBtn: Boolean(document.querySelector('[data-testid="article-dictation-check-0"]')),
    }))()`);
    check(
      "v1.3 Batch 4 精听 / 听写模式：逐句切分、单句播放、循环、0.75x/1.0x/1.25x 倍速与默认遮盖原文",
      listeningUi.panel && listeningUi.sentences >= 2 && listeningUi.play
        && listeningUi.speed075 && listeningUi.speed1 && listeningUi.speed125
        && listeningUi.loop && listeningUi.masked && listeningUi.input && listeningUi.checkBtn,
      JSON.stringify(listeningUi),
    );
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="article-dictation-input-0"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(input, "Learning a language requires deliberate");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="article-dictation-check-0"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-dictation-diff-0"]')`, "dictation diff rendered");
    const dictationDiff = await evaluate(`(() => {
      const diff = document.querySelector('[data-testid="article-dictation-diff-0"]');
      const text = diff?.innerText || "";
      return {
        rendered: Boolean(diff),
        hasHint: text.includes("漏写") || text.includes("多写") || text.includes("拼写") || text.includes("未写完") || text.length > 10,
        hasWrongWords: Boolean(document.querySelector('[data-testid="article-dictation-wrong-0"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 听写核对：复用 spellDiff 逐字标错并支持错词加入单词本",
      dictationDiff.rendered && dictationDiff.hasHint && dictationDiff.hasWrongWords,
      JSON.stringify(dictationDiff),
    );

    await evaluate(`document.querySelector('[data-testid="article-study-writing"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-writing-panel"]')`, "writing panel");
    const writingUi = await evaluate(`(() => {
      const level = document.querySelector('[data-testid="article-writing-level"]');
      return {
        panel: Boolean(document.querySelector('[data-testid="article-writing-panel"]')),
        input: Boolean(document.querySelector('[data-testid="article-writing-input"]')),
        levels: level ? level.options.length : 0,
        hasAiCorrect: Boolean(document.querySelector('[data-testid="article-writing-ai-correct"]')),
        hasWebAiSelect: Boolean(document.querySelector('[data-testid="article-writing-webai-select"]')),
        hasCopyOpen: Boolean(document.querySelector('[data-testid="article-writing-copy-open"]')),
        hasPaste: Boolean(document.querySelector('[data-testid="article-writing-paste"]')),
        hasRender: Boolean(document.querySelector('[data-testid="article-writing-render"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 写作批改模式：四档目标 + 自带 AI 一键批改与免费网页 AI 复制/回填双通道",
      writingUi.panel && writingUi.input && writingUi.levels === 4 && writingUi.hasAiCorrect
        && writingUi.hasWebAiSelect && writingUi.hasCopyOpen && writingUi.hasPaste && writingUi.hasRender,
      JSON.stringify(writingUi),
    );
    await evaluate(`(() => {
      const paste = document.querySelector('[data-testid="article-writing-paste"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(paste, "## 总评\\n\\n整体不错\\n\\n## 地道表达\\n- **be fond of**：喜欢");
      paste.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="article-writing-render"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-writing-result"]')`, "writing result rendered");
    const writingRendered = await evaluate(`(() => {
      const result = document.querySelector('[data-testid="article-writing-result"]');
      const text = result?.innerText || "";
      return {
        rendered: text.includes("整体不错"),
        phraseChip: Boolean(document.querySelector('[data-testid="article-writing-add-phrase-be fond of"]')),
        saveNote: Boolean(document.querySelector('[data-testid="article-writing-save-note"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 写作批改回填：粘贴网页 AI 回复渲染 Markdown 并提取地道表达一键加词本",
      writingRendered.rendered && writingRendered.phraseChip && writingRendered.saveNote,
      JSON.stringify(writingRendered),
    );

    // 阅读器内 URL 一键剪藏入口
    await evaluate(`document.querySelector('[data-testid="article-study-reading"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-add-toggle"]')`, "add article button");
    await evaluate(`document.querySelector('[data-testid="article-add-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-add-modal"]')`, "add article modal");
    await evaluate(`document.querySelector('[data-testid="article-add-tab-clip"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-clip-panel"]')`, "article clip panel");
    const articleClipEntry = await evaluate(`(() => ({
      input: Boolean(document.querySelector('[data-testid="article-clip-url-input"]')),
      fetch: Boolean(document.querySelector('[data-testid="article-clip-fetch"]')),
      panel: Boolean(document.querySelector('[data-testid="article-clip-panel"]')),
    }))()`);
    check(
      "v1.3 Batch 4 阅读器 URL 一键剪藏入口：抓取预览后支持存为课程笔记 / 送入英文精读",
      articleClipEntry.panel && articleClipEntry.input && articleClipEntry.fetch,
      JSON.stringify(articleClipEntry),
    );

    // v2.0 Batch 3：单词本导入新增 URL 直链入口，拉取开源词表预览去重后一键批量建卡
    await evaluate(`document.querySelector('[data-testid="vocab-tab-practice"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-import-open"]')`, "wordbook tab opened for url import");
    if (!(await evaluate(`Boolean(document.querySelector('[data-testid="vocab-import-tab-url"]'))`))) {
      await evaluate(`document.querySelector('[data-testid="vocab-import-open"]')?.click()`);
      await waitFor(`document.querySelector('[data-testid="vocab-import-tab-url"]')`, "vocab import panel opened");
    }
    await evaluate(`document.querySelector('[data-testid="vocab-import-tab-url"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-url-input"]')`, "vocab url input visible");
    const vocabUrlUi = await evaluate(`(() => {
      const panel = document.querySelector('[data-testid="vocab-import-mode"]')?.closest("div.rounded-2xl");
      const text = panel?.innerText || "";
      return {
        hasInput: Boolean(panel?.querySelector('[data-testid="vocab-url-input"]')),
        hasFetch: Boolean(panel?.querySelector('[data-testid="vocab-url-fetch"]')),
        guide: text.includes("JSON") && text.includes("CSV") && text.includes("Anki") && text.includes("http/https") && text.includes("不内置任何版权词库"),
        hasBookTag: Boolean(panel?.querySelector('[data-testid="vocab-import-book-tag"]')),
      };
    })()`);
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="vocab-url-input"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(input, "https://example.com/open-words.csv");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(60);
    await evaluate(`document.querySelector('[data-testid="vocab-url-fetch"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-import-confirm"]')`, "vocab url preview visible", 8000);
    const vocabUrlPreview = await evaluate(`(() => {
      const confirm = document.querySelector('[data-testid="vocab-import-confirm"]');
      const panel = confirm?.closest("div.rounded-xl") || confirm?.parentElement;
      return { text: panel?.innerText || "", confirmText: confirm?.textContent?.trim() || "" };
    })()`);
    await evaluate(`document.querySelector('[data-testid="vocab-import-confirm"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="vocab-import-confirm"]')`, "vocab url import finished");
    await sleep(120);
    const vocabUrlCards = await evaluate(`(() => {
      const all = window.__qaState.flashcards || [];
      const created = all.filter((c) => String(c.frontMd || "").startsWith("ubiquitous") || String(c.frontMd || "").startsWith("meticulous"));
      return {
        created: created.length,
        hasChinese: created.some((c) => String(c.backMd || "").includes("无处不在的")),
        usedFetch: (window.__qaState.fetchedUrls || []).some((u) => u.includes("open-words.csv")),
      };
    })()`);
    check(
      "v2.0 Batch 3 单词本 URL 直链导入：新增 URL 直链入口与开源词表格式指引，拉取解析预览去重后一键批量建卡",
      vocabUrlUi.hasInput && vocabUrlUi.hasFetch && vocabUrlUi.guide && vocabUrlUi.hasBookTag
        && vocabUrlPreview.text.includes("ubiquitous") && vocabUrlPreview.text.includes("meticulous")
        && vocabUrlCards.created === 2 && vocabUrlCards.hasChinese && vocabUrlCards.usedFetch,
      JSON.stringify({ vocabUrlUi, vocabUrlPreview: vocabUrlPreview.text.slice(0, 160), vocabUrlCards }),
    );

    // 返回首页：0 元本地周报 + 免费网页 AI 通道
    await evaluate(`document.querySelector('[data-testid="vocab-back-home"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "back to home from vocab after clipping");

    const digestCard = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="home-digest-card"]');
      return {
        exists: Boolean(card),
        hasWeekly: Boolean(document.querySelector('[data-testid="home-digest-weekly"]')),
        hasSprint: Boolean(document.querySelector('[data-testid="home-digest-sprint"]')),
        hasAutoWeekly: Boolean(document.querySelector('[data-testid="home-digest-auto-weekly"]')),
        text: (card?.innerText || "").replace(/\\s+/g, " "),
      };
    })()`);
    check(
      "v1.3 Batch 4 首页学习周报 & 考前冲刺入口：0 元本地默认 + 每周自动刷新开关",
      digestCard.exists && digestCard.hasWeekly && digestCard.hasSprint && digestCard.hasAutoWeekly
        && digestCard.text.includes("学习周报") && digestCard.text.includes("0 元"),
      JSON.stringify(digestCard),
    );

    await evaluate(`document.querySelector('[data-testid="home-digest-weekly"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="digest-drawer"]')`, "digest drawer opened");
    const localWeekly = await evaluate(`(() => {
      const markdown = document.querySelector('[data-testid="digest-markdown"]');
      const text = markdown?.innerText || "";
      const title = document.querySelector('[data-testid="digest-title"]')?.textContent?.trim() || "";
      return {
        title,
        hasOverview: text.includes("本周概览"),
        hasFocusTable: text.includes("分科专注时长"),
        hasAction: text.includes("下周行动建议"),
        hasLocalNote: Boolean(document.querySelector('[data-testid="digest-local-note"]')),
        hasSaveNote: Boolean(document.querySelector('[data-testid="digest-save-note"]')),
        hasHarness: Boolean(document.querySelector('[data-testid="digest-send-harness"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 首页 0 元本地周报：纯本地算法秒出完整 Markdown 周报并可存笔记 / 交 Harness",
      localWeekly.title.includes("本周学习复盘") && localWeekly.hasOverview && localWeekly.hasFocusTable
        && localWeekly.hasAction && localWeekly.hasLocalNote && localWeekly.hasSaveNote && localWeekly.hasHarness,
      JSON.stringify(localWeekly),
    );

    await evaluate(`document.querySelector('[data-testid="digest-channel-webai"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="digest-webai-panel"]')`, "digest web ai panel");
    const webAiChannel = await evaluate(`(() => {
      const select = document.querySelector('[data-testid="digest-webai-select"]');
      const options = select ? Array.from(select.options).map((o) => o.textContent || "") : [];
      return {
        options: options.length,
        hasDeepSeek: options.some((o) => o.includes("DeepSeek")),
        hasGeminiExternal: options.some((o) => o.includes("Gemini") && o.includes("系统浏览器")),
        hasCopyOpen: Boolean(document.querySelector('[data-testid="digest-copy-open-webai"]')),
        hasPaste: Boolean(document.querySelector('[data-testid="digest-paste-reply"]')),
        hasApply: Boolean(document.querySelector('[data-testid="digest-apply-reply"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 首页免费网页 AI 通道：内置 DeepSeek / Gemini 选项，复制 Prompt 打开网页并粘贴写回（零风控）",
      webAiChannel.options >= 6 && webAiChannel.hasDeepSeek && webAiChannel.hasGeminiExternal
        && webAiChannel.hasCopyOpen && webAiChannel.hasPaste && webAiChannel.hasApply,
      JSON.stringify(webAiChannel),
    );
    await evaluate(`(() => {
      const paste = document.querySelector('[data-testid="digest-paste-reply"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(paste, "## AI 深度复盘\\n\\n- 本周保持节奏，优先重刷错题。");
      paste.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="digest-apply-reply"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="digest-markdown"]')?.innerText || "").includes("AI 深度复盘")`, "digest reply applied");
    const replyApplied = await evaluate(`({
      applied: (document.querySelector('[data-testid="digest-markdown"]')?.innerText || "").includes("AI 深度复盘"),
      stored: (localStorage.getItem("noteforge:latest-digest:v1") || "").includes("AI 深度复盘"),
    })`);
    check(
      "v1.3 Batch 4 复盘粘贴写回：网页 AI 回复渲染进复盘并持久化到 localStorage",
      replyApplied.applied && replyApplied.stored,
      JSON.stringify(replyApplied),
    );

    await evaluate(`document.querySelector('[data-testid="digest-channel-ai"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="digest-ai-panel"]')`, "digest ai panel");
    const aiChannel = await evaluate(`({
      hasGenerate: Boolean(document.querySelector('[data-testid="digest-ai-generate"]')),
      hasHarness: Boolean(document.querySelector('[data-testid="digest-send-harness"]')),
    })`);
    check(
      "v1.3 Batch 4 进阶 AI 通道：已配置模型 / Ollama 一键生成入口 + Harness 深度复盘入队",
      aiChannel.hasGenerate && aiChannel.hasHarness,
      JSON.stringify(aiChannel),
    );

    await evaluate(`document.querySelector('[data-testid="digest-save-note"]')?.click()`);
    await waitFor(`(window.__qaState.notes || []).some((n) => (n.tags || []).includes("学习复盘"))`, "digest saved as note");
    const digestSavedNote = await evaluate(`(() => {
      const note = window.__qaState.notes.find((n) => (n.tags || []).includes("学习复盘"));
      return { title: note?.title || "", content: (note?.contentMd || "").includes("AI 深度复盘") };
    })()`);
    check(
      "v1.3 Batch 4 复盘一键存为课程笔记：写入笔记库并附带学习复盘标签",
      digestSavedNote.title.includes("本周学习复盘") && digestSavedNote.content,
      JSON.stringify(digestSavedNote),
    );

    await evaluate(`document.querySelector('[data-testid="digest-close"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="digest-drawer"]')`, "digest drawer closed");
    await evaluate(`document.querySelector('[data-testid="home-digest-sprint"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="digest-drawer"]')`, "sprint digest opened");
    const sprintDigest = await evaluate(`(() => {
      const text = document.querySelector('[data-testid="digest-markdown"]')?.innerText || "";
      const title = document.querySelector('[data-testid="digest-title"]')?.textContent?.trim() || "";
      return {
        title,
        hasOverview: text.includes("冲刺总览"),
        hasDaily: text.includes("每日冲刺清单"),
        hasMistakeTask: text.includes("错题重刷"),
        hasFlashcardTask: text.includes("闪卡复习"),
        hasCourseSelect: Boolean(document.querySelector('[data-testid="digest-sprint-course"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 首页 0 元考前冲刺：本地算法按剩余天数（最多 7 天）拆出每日错题重刷 + 闪卡 + DDL 清单",
      sprintDigest.title.includes("考前冲刺计划") && sprintDigest.hasOverview && sprintDigest.hasDaily
        && sprintDigest.hasMistakeTask && sprintDigest.hasFlashcardTask && sprintDigest.hasCourseSelect,
      JSON.stringify(sprintDigest),
    );
    await evaluate(`document.querySelector('[data-testid="digest-close"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="digest-drawer"]')`, "sprint digest closed");

    // ── v2.0 Batch 1：课程知识地图（笔记列表 ↔ 知识地图 → 薄弱点筛选 → SVG 关系图谱 → 节点预览） ──
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await sleep(280);
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "home ready for knowledge map");
    // 注入一份「只有摘录、没有笔记 / 闪卡」的教材，稳定验证 ⚪ 只划未学盲区识别。
    await evaluate(`(() => {
      const now = new Date().toISOString();
      if (!window.__qaState.documents.some((d) => d.id === "d-map")) {
        window.__qaState.documents.push({ id: "d-map", courseId: "c1", title: "只划未学讲义", filePath: "/tmp/noteforge/library/map.pdf", localAvailable: true, fileType: "pdf", pageCount: 8, createdAt: now, updatedAt: now, deletedAt: null });
        window.__qaState.excerpts.push({ id: "e-map-1", documentId: "d-map", pageNumber: 3, excerptType: "text", contentText: "只划了重点，还没整理成笔记或闪卡。", imagePath: null, createdAt: now, updatedAt: now });
        window.dispatchEvent(new Event("noteforge:refresh-docs"));
      }
    })()`);
    await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('nav[aria-label="主工作区切换"]')) && Boolean(document.querySelector('[data-testid="doc-card-d-map"]'))`, "knowledge map: c1 documents loaded");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="note-view-map"]')) && Boolean(document.querySelector("#note-card-n1"))`, "knowledge map: notes list rendered");
    await sleep(150);
    const mapListEntry = await evaluate(`(() => {
      const listBtn = document.querySelector('[data-testid="note-view-list"]');
      const mapBtn = document.querySelector('[data-testid="note-view-map"]');
      return {
        hasList: Boolean(listBtn),
        hasMap: Boolean(mapBtn),
        listSelected: listBtn?.getAttribute("aria-selected") === "true",
        mapSelected: mapBtn?.getAttribute("aria-selected") === "true",
        hasMapPanel: Boolean(document.querySelector('[data-testid="knowledge-map-panel"]')),
        excerptsBefore: (window.__qaCalls || []).filter((c) => c === "list_excerpts").length,
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="note-view-map"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="knowledge-map-panel"]')?.getAttribute("data-ready") === "true"`, "knowledge map panel ready");
    await waitFor(`(() => { const card = document.querySelector('[data-testid="knowledge-map-card"][data-node-id="doc:d-map"]'); return Boolean(card) && (card.innerText || "").includes("摘录 1"); })()`, "knowledge map unlearned doc card ready");
    const mapTreeState = await evaluate(`(() => {
      const panel = document.querySelector('[data-testid="knowledge-map-panel"]');
      const cards = [...document.querySelectorAll('[data-testid="knowledge-map-card"]')];
      const sections = [...document.querySelectorAll('[data-testid^="knowledge-section-"]')].map((s) => s.getAttribute("data-testid"));
      const badgeText = (id) => document.querySelector('[data-testid="' + id + '"]')?.textContent?.trim() || "";
      const unlearnedCard = cards.find((c) => c.getAttribute("data-node-id") === "doc:d-map");
      const clipNote = window.__qaState.notes.find((n) => n.title === "网课极限题");
      const weakMistakeCard = clipNote ? cards.find((c) => c.getAttribute("data-node-id") === "note:" + clipNote.id) : null;
      const progress = panel?.querySelector('[role="progressbar"]');
      return {
        dataView: panel?.getAttribute("data-view"),
        hasTree: Boolean(document.querySelector('[data-testid="knowledge-tree-view"]')),
        hasGraph: Boolean(document.querySelector('[data-testid="knowledge-graph-view"]')),
        hasSearch: Boolean(document.querySelector('[data-testid="knowledge-search-input"]')),
        cards: cards.length,
        sections,
        badges: {
          all: badgeText("knowledge-filter-all"),
          weak: badgeText("knowledge-filter-weak"),
          unlearned: badgeText("knowledge-filter-unlearned"),
          learning: badgeText("knowledge-filter-learning"),
          mastered: badgeText("knowledge-filter-mastered"),
        },
        coverage: document.querySelector('[data-testid="knowledge-coverage-rate"]')?.textContent?.trim() || "",
        progressNow: progress?.getAttribute("aria-valuenow") || "",
        unlearned: unlearnedCard ? { mastery: unlearnedCard.getAttribute("data-mastery"), text: (unlearnedCard.innerText || "").replace(/\\s+/g, " ") } : null,
        weakMistake: weakMistakeCard ? {
          mastery: weakMistakeCard.getAttribute("data-mastery"),
          hasPractice: Boolean(weakMistakeCard.querySelector('[data-testid="knowledge-practice-btn"]')),
          hasFeynman: Boolean(weakMistakeCard.querySelector('[data-testid="knowledge-feynman-btn"]')),
        } : null,
        excerptsAfter: (window.__qaCalls || []).filter((c) => c === "list_excerpts").length,
        listHiddenWhileMap: !document.querySelector("#note-card-n1"),
      };
    })()`);
    check(
      "v2.0 Batch 1 课程知识地图：笔记区顶部「笔记列表 | 知识地图」切换按需拉取摘录，掌握度概览 + 知识树/盲区矩阵展示薄弱点与只划未学",
      mapListEntry.hasList && mapListEntry.hasMap && mapListEntry.listSelected && !mapListEntry.mapSelected
        && !mapListEntry.hasMapPanel
        && mapTreeState.dataView === "tree" && mapTreeState.hasTree && !mapTreeState.hasGraph && mapTreeState.hasSearch
        && mapTreeState.cards > 0 && mapTreeState.listHiddenWhileMap
        && mapTreeState.excerptsAfter > mapListEntry.excerptsBefore
        && mapTreeState.unlearned?.mastery === "unlearned"
        && mapTreeState.unlearned.text.includes("⚪ 只划未学")
        && mapTreeState.unlearned.text.includes("摘录 1 · 笔记 0 · 错题 0 · 闪卡 0/0")
        && mapTreeState.weakMistake?.mastery === "weak" && mapTreeState.weakMistake.hasPractice && mapTreeState.weakMistake.hasFeynman
        && mapTreeState.badges.all.startsWith("全部 (") && mapTreeState.badges.weak.includes("🔴 薄弱点 (")
        && mapTreeState.badges.unlearned.includes("⚪ 只划未学 (") && mapTreeState.badges.learning.includes("🟡 巩固中 (")
        && mapTreeState.badges.mastered.includes("🟢 已掌握 (")
        && mapTreeState.progressNow !== "" && mapTreeState.coverage.endsWith("%")
        && mapTreeState.sections[0] === "knowledge-section-weak"
        && mapTreeState.sections[1] === "knowledge-section-unlearned",
      JSON.stringify({ mapListEntry, mapTreeState }),
    );

    // 薄弱点筛选（🔴）→ 全部卡片均为 weak，且只保留 weak 分区
    await evaluate(`document.querySelector('[data-testid="knowledge-filter-weak"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="knowledge-filter-weak"]')?.getAttribute("aria-pressed") === "true" && document.querySelectorAll('[data-testid="knowledge-section-weak"] [data-testid="knowledge-map-card"]').length > 0`, "knowledge map weak filter applied");
    const mapWeakFilter = await evaluate(`(() => {
      const cards = [...document.querySelectorAll('[data-testid="knowledge-map-card"]')];
      const weakBtn = document.querySelector('[data-testid="knowledge-filter-weak"]');
      const badgeCount = Number((weakBtn?.textContent || "").split("(").pop()?.replace(")", "").trim() || "-1");
      const weakMistake = cards.find((c) => c.getAttribute("data-node-type") === "mistake" && (c.innerText || "").includes("网课极限题"));
      const sectionIds = [...document.querySelectorAll('[data-testid^="knowledge-section-"]')].map((s) => s.getAttribute("data-testid"));
      return {
        pressed: weakBtn?.getAttribute("aria-pressed"),
        cards: cards.length,
        badgeCount,
        allWeak: cards.length > 0 && cards.every((c) => c.getAttribute("data-mastery") === "weak"),
        sectionIds,
        hasWeakMistake: Boolean(weakMistake),
        hasPractice: Boolean(weakMistake?.querySelector('[data-testid="knowledge-practice-btn"]')),
      };
    })()`);
    check(
      "v2.0 Batch 1 知识地图 · 薄弱点筛选：徽章计数与卡片数一致、只渲染 🔴 薄弱点卡片，错题卡片带「去重刷 / 发起费曼抽查」",
      mapWeakFilter.pressed === "true" && mapWeakFilter.allWeak
        && mapWeakFilter.cards === mapWeakFilter.badgeCount && mapWeakFilter.cards >= 1
        && mapWeakFilter.sectionIds.join("|") === "knowledge-section-weak"
        && mapWeakFilter.hasWeakMistake && mapWeakFilter.hasPractice,
      JSON.stringify(mapWeakFilter),
    );

    // 错题一键「去重刷」→ 唤起既有 MistakePracticeModal，仅刷该节点关联错题
    await evaluate(`(() => {
      const card = [...document.querySelectorAll('[data-testid="knowledge-map-card"]')].find((c) => c.getAttribute("data-node-type") === "mistake" && (c.innerText || "").includes("网课极限题"));
      card?.querySelector('[data-testid="knowledge-practice-btn"]')?.click();
    })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="mistake-practice-modal"]'))`, "knowledge map practice modal opened from mistake card");
    const mapPractice = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="mistake-practice-modal"]');
      return {
        progress: document.querySelector('[data-testid="mistake-practice-progress"]')?.textContent?.trim() || "",
        reason: document.querySelector('[data-testid="mistake-practice-reason"]')?.textContent?.trim() || "",
        hasMastery: Boolean(document.querySelector('[data-testid="mistake-practice-mastery"]')),
        modalText: (modal?.innerText || "").slice(0, 80),
      };
    })()`);
    check(
      "v2.0 Batch 1 知识地图 · 错题一键「去重刷」：直接唤起既有 MistakePracticeModal，只刷该节点关联的 1 道错题",
      mapPractice.progress.includes("第 1 / 1 题") && mapPractice.reason.includes("错因：") && mapPractice.hasMastery,
      JSON.stringify(mapPractice),
    );
    await evaluate(`document.querySelector('[data-testid="mistake-practice-close"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="mistake-practice-modal"]')`, "knowledge map practice modal closed");

    // ⚪ 只划未学筛选 → 全部卡片均为 unlearned，包含注入的 d-map 教材
    await evaluate(`document.querySelector('[data-testid="knowledge-filter-unlearned"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="knowledge-filter-unlearned"]')?.getAttribute("aria-pressed") === "true" && document.querySelectorAll('[data-testid="knowledge-section-unlearned"] [data-testid="knowledge-map-card"]').length > 0`, "knowledge map unlearned filter applied");
    const mapUnlearnedFilter = await evaluate(`(() => {
      const cards = [...document.querySelectorAll('[data-testid="knowledge-map-card"]')];
      const dMap = cards.find((c) => c.getAttribute("data-node-id") === "doc:d-map");
      return {
        cards: cards.length,
        allUnlearned: cards.length > 0 && cards.every((c) => c.getAttribute("data-mastery") === "unlearned"),
        hasDMap: Boolean(dMap),
        dMapMastery: dMap?.getAttribute("data-mastery") || "",
        sectionIds: [...document.querySelectorAll('[data-testid^="knowledge-section-"]')].map((s) => s.getAttribute("data-testid")),
      };
    })()`);
    check(
      "v2.0 Batch 1 知识地图 · 只划未学筛选（⚪）：仅展示 unlearned 盲区卡片，教材只划重点未整理即入列",
      mapUnlearnedFilter.allUnlearned && mapUnlearnedFilter.hasDMap
        && mapUnlearnedFilter.dMapMastery === "unlearned"
        && mapUnlearnedFilter.sectionIds.join("|") === "knowledge-section-unlearned",
      JSON.stringify(mapUnlearnedFilter),
    );

    // 关键词搜索 → 仅保留命中节点（清零后切到 SVG 关系图谱）
    await evaluate(`document.querySelector('[data-testid="knowledge-filter-all"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="knowledge-filter-all"]')?.getAttribute("aria-pressed") === "true"`, "knowledge filter reset to all");
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="knowledge-search-input"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "泰勒公式");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(160);
    const mapSearch = await evaluate(`(() => {
      const cards = [...document.querySelectorAll('[data-testid="knowledge-map-card"]')];
      return {
        cards: cards.length,
        allTitleHit: cards.length > 0 && cards.every((c) => (c.innerText || "").includes("泰勒公式")),
        hasN1: cards.some((c) => c.getAttribute("data-node-id") === "note:n1"),
      };
    })()`);
    check(
      "v2.0 Batch 1 知识地图 · 关键词搜索：按标题 / 摘要 / 标签过滤知识卡片",
      mapSearch.allTitleHit && mapSearch.hasN1,
      JSON.stringify(mapSearch),
    );
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="knowledge-search-input"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(160);

    const totalFromBadge = Number((mapTreeState.badges.all.match(/\((\d+)\)/) || [])[1] ?? -1);
    await evaluate(`document.querySelector('[data-testid="knowledge-view-graph"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="knowledge-graph-svg"]')) && document.querySelectorAll('[data-testid="knowledge-graph-node"]').length > 0`, "knowledge graph svg rendered");
    const graphBeforePan = await evaluate(`(() => {
      const svg = document.querySelector('[data-testid="knowledge-graph-svg"]');
      const nodes = [...svg.querySelectorAll('[data-testid="knowledge-graph-node"]')];
      const edges = [...svg.querySelectorAll('[data-testid="knowledge-graph-edge"]')];
      const g = svg.querySelector("g");
      const allFinite = nodes.every((n) => {
        const m = (n.getAttribute("transform") || "").match(/translate\\(([-\\d.]+)[ ,]([-\\d.]+)\\)/);
        return Boolean(m) && Number.isFinite(Number(m[1])) && Number.isFinite(Number(m[2]));
      });
      return {
        panelView: document.querySelector('[data-testid="knowledge-map-panel"]')?.getAttribute("data-view"),
        nodes: nodes.length,
        edges: edges.length,
        allFinite,
        hasN1: nodes.some((n) => n.getAttribute("data-node-id") === "note:n1"),
        hasDMap: nodes.some((n) => n.getAttribute("data-node-id") === "doc:d-map" && n.getAttribute("data-node-type") === "doc"),
        zoomLabel: document.querySelector('[data-testid="knowledge-zoom-reset"]')?.textContent?.trim() || "",
        hasZoomOut: Boolean(document.querySelector('[data-testid="knowledge-zoom-out"]')),
        hasZoomIn: Boolean(document.querySelector('[data-testid="knowledge-zoom-in"]')),
        transform: g?.getAttribute("transform") || "",
        detailEmpty: Boolean(document.querySelector('[data-testid="knowledge-node-detail-empty"]')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="knowledge-zoom-in"]')?.click()`);
    await sleep(140);
    const zoomInLabel = await evaluate(`document.querySelector('[data-testid="knowledge-zoom-reset"]')?.textContent?.trim() || ""`);
    await evaluate(`document.querySelector('[data-testid="knowledge-zoom-reset"]')?.click()`);
    await sleep(140);
    const zoomResetLabel = await evaluate(`document.querySelector('[data-testid="knowledge-zoom-reset"]')?.textContent?.trim() || ""`);
    // 平板单指拖拽平移（PointerEvent touch）：平移后 <g> transform 应发生变化
    const panBefore = await evaluate(`document.querySelector('[data-testid="knowledge-graph-svg"] g')?.getAttribute("transform") || ""`);
    const panFired = await evaluate(`(() => {
      const svg = document.querySelector('[data-testid="knowledge-graph-svg"]');
      if (!svg) return false;
      const rect = svg.getBoundingClientRect();
      const fire = (type, x, y) => svg.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 77, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
      fire("pointerdown", rect.left + 24, rect.top + 24);
      fire("pointermove", rect.left + 92, rect.top + 70);
      fire("pointerup", rect.left + 92, rect.top + 70);
      return true;
    })()`);
    await sleep(160);
    const panAfter = await evaluate(`document.querySelector('[data-testid="knowledge-graph-svg"] g')?.getAttribute("transform") || ""`);
    await evaluate(`document.querySelector('[data-testid="knowledge-zoom-reset"]')?.click()`);
    await sleep(120);

    // 点击节点 → 高亮相邻边 + 右侧详情预览
    await evaluate(`(() => {
      const node = document.querySelector('[data-testid="knowledge-graph-node"][data-node-id="note:n1"]');
      node?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    })()`);
    await waitFor(`document.querySelector('[data-testid="knowledge-node-detail"]')?.getAttribute("data-node-id") === "note:n1"`, "knowledge graph node detail preview");
    const nodePreview = await evaluate(`(() => {
      const detail = document.querySelector('[data-testid="knowledge-node-detail"]');
      const node = document.querySelector('[data-testid="knowledge-graph-node"][data-node-id="note:n1"]');
      const activeEdges = document.querySelectorAll('[data-testid="knowledge-graph-edge"][data-active="true"]').length;
      const text = (detail?.innerText || "").replace(/\\s+/g, " ");
      return {
        nodeId: detail?.getAttribute("data-node-id") || "",
        hasTitle: text.includes("长笔记：泰勒公式"),
        hasStats: text.includes("摘录 ") && text.includes("笔记 ") && text.includes("闪卡 "),
        hasOpenNote: Boolean(detail?.querySelector('[data-testid="knowledge-open-note"]')),
        hasFeynman: Boolean(detail?.querySelector('[data-testid="knowledge-feynman-btn"]')),
        nodeActive: node?.getAttribute("data-active") === "true",
        activeEdges,
      };
    })()`);
    check(
      "v2.0 Batch 1 知识地图 · SVG 关系图谱：纯 SVG 节点/连线，按钮缩放（-/100%/+）+ 单指拖拽平移，点节点高亮相邻边并在详情卡片预览",
      graphBeforePan.panelView === "graph" && graphBeforePan.nodes === totalFromBadge && graphBeforePan.nodes > 0
        && graphBeforePan.edges > 0 && graphBeforePan.allFinite && graphBeforePan.hasN1 && graphBeforePan.hasDMap
        && graphBeforePan.zoomLabel === "100%" && graphBeforePan.hasZoomOut && graphBeforePan.hasZoomIn
        && graphBeforePan.detailEmpty && graphBeforePan.transform === "translate(0 0) scale(1)"
        && zoomInLabel === "118%" && zoomResetLabel === "100%"
        && panFired && panAfter !== panBefore && panAfter !== graphBeforePan.transform
        && nodePreview.nodeId === "note:n1" && nodePreview.hasTitle && nodePreview.hasStats
        && nodePreview.hasOpenNote && nodePreview.hasFeynman && nodePreview.nodeActive && nodePreview.activeEdges >= 1,
      JSON.stringify({ graphBeforePan, totalFromBadge, zoomInLabel, zoomResetLabel, panBefore, panAfter, nodePreview }),
    );

    // 详情卡「看笔记」→ 一键切回笔记列表并定位 / 展开 / 高亮 n1
    await evaluate(`document.querySelector('[data-testid="knowledge-node-detail"] [data-testid="knowledge-open-note"]')?.click()`);
    await waitFor(`Boolean(document.querySelector("#note-card-n1")) && document.querySelector('[data-testid="note-view-list"]')?.getAttribute("aria-selected") === "true" && document.querySelector("#note-card-n1")?.getAttribute("data-expanded") === "true"`, "knowledge map note jump back to list expanded");
    const mapOpenNote = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n1");
      const text = (card?.innerText || "").replace(/\\s+/g, " ");
      return {
        listSelected: document.querySelector('[data-testid="note-view-list"]')?.getAttribute("aria-selected") === "true",
        mapPanelGone: !document.querySelector('[data-testid="knowledge-map-panel"]'),
        expanded: card?.getAttribute("data-expanded"),
        highlighted: card?.getAttribute("data-highlighted"),
        hasCollapse: text.includes("收起全文"),
        hasTitle: text.includes("长笔记：泰勒公式"),
      };
    })()`);
    check(
      "v2.0 Batch 1 知识地图 · 打开关联笔记：切回「笔记列表」并定位、展开、高亮对应笔记卡片",
      mapOpenNote.listSelected && mapOpenNote.mapPanelGone && mapOpenNote.expanded === "true"
        && mapOpenNote.highlighted === "true" && mapOpenNote.hasCollapse && mapOpenNote.hasTitle,
      JSON.stringify(mapOpenNote),
    );

    // 关系图谱详情「发起费曼抽查」→ 切到 AI 标签页并通过 promptSeed 带入结构化草稿
    await evaluate(`document.querySelector('[data-testid="note-view-map"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="knowledge-map-panel"]')?.getAttribute("data-ready") === "true"`, "knowledge map reopened for feynman");
    await evaluate(`document.querySelector('[data-testid="knowledge-view-graph"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="knowledge-graph-node"][data-node-id="note:n1"]'))`, "knowledge graph n1 ready for feynman");
    await evaluate(`(() => {
      const node = document.querySelector('[data-testid="knowledge-graph-node"][data-node-id="note:n1"]');
      node?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    })()`);
    await waitFor(`document.querySelector('[data-testid="knowledge-node-detail"]')?.getAttribute("data-node-id") === "note:n1"`, "knowledge node detail for feynman");
    await evaluate(`document.querySelector('[data-testid="knowledge-node-detail"] [data-testid="knowledge-feynman-btn"]')?.click()`);
    await waitFor(`(() => { const ex = document.querySelector('[data-testid="feynman-examiner"]'); const input = document.querySelector('[data-testid="feynman-topic-input"]'); return Boolean(ex) && Boolean(input) && (input.value || "").includes("长笔记：泰勒公式") && document.querySelector('[data-testid="ai-mode-feynman"]')?.getAttribute("aria-selected") === "true"; })()`, "feynman seed opens Feynman examiner in AiPanel");
    const feynmanSeedUi = await evaluate(`(() => {
      const input = document.querySelector('[data-testid="feynman-topic-input"]');
      const ctx = document.querySelector('[data-testid="feynman-context-text"]');
      const examiner = document.querySelector('[data-testid="feynman-examiner"]');
      return {
        aiVisible: Boolean(document.querySelector("section[aria-labelledby='ai-heading']")),
        modeFeynmanSelected: document.querySelector('[data-testid="ai-mode-feynman"]')?.getAttribute("aria-selected") === "true",
        modeChatSelected: document.querySelector('[data-testid="ai-mode-chat"]')?.getAttribute("aria-selected") === "true",
        hasExaminer: Boolean(examiner),
        examinerMode: examiner?.getAttribute("data-mode") || "",
        topic: input?.value || "",
        hasContext: (ctx?.textContent || "").includes("【费曼抽查】"),
        chatInputGone: !document.querySelector('input[aria-label="向 AI 助教提问"]'),
      };
    })()`);
    check(
      "v2.0 Batch 1 知识地图 · 发起费曼抽查：一键切到 AI 标签页并自动进入「费曼考官」页签，预填主题 / 模式 / 上下文（Batch 2 接管）",
      feynmanSeedUi.aiVisible && feynmanSeedUi.modeFeynmanSelected && !feynmanSeedUi.modeChatSelected
        && feynmanSeedUi.hasExaminer && feynmanSeedUi.examinerMode === "feynman"
        && feynmanSeedUi.topic.includes("长笔记：泰勒公式") && feynmanSeedUi.hasContext && feynmanSeedUi.chatInputGone,
      JSON.stringify(feynmanSeedUi),
    );

    await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "back home after knowledge map checks");

    // ---------------------------------------------------------------------
    // v2.0 Batch 2：AI 费曼考官
    // 课程知识地图薄弱点 → 一键跳入 AI 费曼考官 → 自带 AI 流式通道 → 免 API 免费网页 AI 零风控通道
    // → 粘贴评价提取补漏卡 → 批量生成闪卡（FSRS） / 存复盘笔记 → 回流知识地图更新掌握度
    // ---------------------------------------------------------------------
    const feynmanPasteReply = [
      "你的复述抓住了主干，但两处边界条件还含糊。",
      "",
      "评分：82/100",
      "",
      "漏洞清单：",
      "- 漏洞：极限未定式判断",
      "  薄弱点：先代值再化简，忽略 0·∞ 型要先转换",
      "  问：遇到 0·∞ 型未定式，第一步应该怎么做？",
      "  答：先化为 0/0 或 ∞/∞ 型，再用等价无穷小或洛必达法则。",
      "- 漏洞：等价无穷小替换条件",
      "  薄弱点：在加减法中直接替换",
      "  问：等价无穷小替换在加减法中什么时候可以直接使用？",
      "  答：只有替换后同阶主项不抵消时才可以直接替换。",
    ].join("\n");

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await sleep(280);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-course-c1"]'))`, "home ready for feynman flow");

    // 进入高数课程 → 笔记 → 知识地图，找到 🔴 薄弱错题「网课极限题」卡片
    await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('nav[aria-label="主工作区切换"]')) && Boolean(document.querySelector('[data-testid="doc-card-d-map"]'))`, "course c1 reopened for feynman flow");
    await evaluate(`(() => { const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.trim() === "笔记"); tab?.click(); })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="note-view-map"]'))`, "notes tab ready for feynman flow");
    await evaluate(`document.querySelector('[data-testid="note-view-map"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="knowledge-map-panel"]')?.getAttribute("data-ready") === "true" && Boolean(document.querySelector('[data-testid="knowledge-map-card"][data-node-type="mistake"][data-mastery="weak"]'))`, "knowledge map ready for feynman chip");
    const feynmanBefore = await evaluate(`(() => {
      const clip = window.__qaState.notes.find((n) => n.title === "网课极限题");
      const card = clip ? document.querySelector('[data-testid="knowledge-map-card"][data-node-id="note:' + clip.id + '"]') : null;
      return {
        clipId: clip?.id || "",
        mastery: card?.getAttribute("data-mastery") || "",
        stats: card ? (card.querySelector('[data-testid="knowledge-card-stats"]')?.textContent || "") : "",
        hasFeynmanBtn: Boolean(card?.querySelector('[data-testid="knowledge-feynman-btn"]')),
        notesCount: window.__qaState.notes.length,
        cardsCount: window.__qaState.flashcards.length,
      };
    })()`);
    check(
      "v2.0 Batch 2 费曼考官 · 前置：知识地图里「网课极限题」为 🔴 薄弱错题（闪卡 0/1）并带「发起费曼抽查」按钮",
      Boolean(feynmanBefore.clipId) && feynmanBefore.mastery === "weak"
        && feynmanBefore.stats.includes("闪卡 0/1") && feynmanBefore.hasFeynmanBtn,
      JSON.stringify(feynmanBefore),
    );

    // 从薄弱错题卡片一键跳入 AI 费曼考官
    await evaluate(`(() => {
      const clip = window.__qaState.notes.find((n) => n.title === "网课极限题");
      const card = document.querySelector('[data-testid="knowledge-map-card"][data-node-id="note:' + (clip?.id || "") + '"]');
      card?.querySelector('[data-testid="knowledge-feynman-btn"]')?.click();
    })()`);
    await waitFor(`(() => {
      const ex = document.querySelector('[data-testid="feynman-examiner"]');
      const input = document.querySelector('[data-testid="feynman-topic-input"]');
      return Boolean(ex) && Boolean(input) && (input.value || "").includes("网课极限题")
        && document.querySelector('[data-testid="ai-mode-feynman"]')?.getAttribute("aria-selected") === "true";
    })()`, "knowledge map weak chip jumps into AI Feynman examiner");
    const feynmanEntry = await evaluate(`(() => {
      const ex = document.querySelector('[data-testid="feynman-examiner"]');
      const input = document.querySelector('[data-testid="feynman-topic-input"]');
      const ctx = document.querySelector('[data-testid="feynman-context-text"]');
      const chips = [...document.querySelectorAll('[data-testid="feynman-topic-chip"]')];
      return {
        navActive: [...document.querySelectorAll("nav button")].find((b) => b.getAttribute("aria-current") === "page" || b.className.includes("bg-ink-900"))?.textContent?.trim() || "",
        instructorNav: [...document.querySelectorAll("nav button")].some((b) => b.textContent.trim() === "AI 助教"),
        modeFeynmanSelected: document.querySelector('[data-testid="ai-mode-feynman"]')?.getAttribute("aria-selected") === "true",
        modeChatSelected: document.querySelector('[data-testid="ai-mode-chat"]')?.getAttribute("aria-selected") === "true",
        examinerMode: ex?.getAttribute("data-mode") || "",
        modeFeynmanPressed: document.querySelector('[data-testid="feynman-mode-feynman"]')?.getAttribute("aria-pressed") === "true",
        topic: input?.value || "",
        hasOptions: Boolean(document.querySelector('[data-testid="feynman-mode-variant"]')) && Boolean(document.querySelector('[data-testid="feynman-mode-quiz5"]')),
        hasStartAi: Boolean(document.querySelector('[data-testid="feynman-start-ai"]')),
        hasStartFreeWeb: Boolean(document.querySelector('[data-testid="feynman-start-freeweb"]')),
        chipCount: chips.length,
        chipTexts: chips.map((c) => c.textContent || ""),
        contextText: ctx?.textContent || "",
        noTopbarFeynmanTab: ![...document.querySelectorAll("nav button")].some((b) => b.textContent.trim() === "费曼考官"),
      };
    })()`);
    check(
      "v2.0 Batch 2 费曼考官 · 入口：知识地图薄弱点一键跳入 AI 标签页「费曼考官」（不新增顶栏主 Tab），自动预填主题与上下文并列出薄弱点芯片",
      feynmanEntry.instructorNav && feynmanEntry.noTopbarFeynmanTab && feynmanEntry.modeFeynmanSelected && !feynmanEntry.modeChatSelected
        && feynmanEntry.examinerMode === "feynman" && feynmanEntry.modeFeynmanPressed
        && feynmanEntry.topic.includes("网课极限题") && feynmanEntry.hasOptions && feynmanEntry.hasStartAi && feynmanEntry.hasStartFreeWeb
        && feynmanEntry.chipCount >= 1 && feynmanEntry.chipTexts.some((t) => t.includes("网课极限题"))
        && feynmanEntry.contextText.includes("【费曼抽查】") && feynmanEntry.contextText.includes("网课极限题"),
      JSON.stringify(feynmanEntry),
    );

    // 顶部两段切换：自由问答 | 费曼考官 可来回切换，切回费曼考官仍保留 seed 预填
    await evaluate(`document.querySelector('[data-testid="ai-mode-chat"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('input[aria-label="向 AI 助教提问"]')) && !document.querySelector('[data-testid="feynman-examiner"]')`, "switch back to free chat mode");
    await evaluate(`document.querySelector('[data-testid="ai-mode-feynman"]')?.click()`);
    await waitFor(`(() => { const input = document.querySelector('[data-testid="feynman-topic-input"]'); return Boolean(input) && (input.value || "").includes("网课极限题") && Boolean(document.querySelector('[data-testid="feynman-examiner"]')); })()`, "switch back to feynman mode keeps seed");

    // 自带 AI / Ollama 流式通道：开始 AI 抽查 → mock SSE 命令返回评分 90/100 + JSON 漏洞清单
    await evaluate(`document.querySelector('[data-testid="feynman-start-ai"]')?.click()`);
    await waitFor(`(() => { const badge = document.querySelector('[data-testid="feynman-score-badge"]'); const msgs = document.querySelectorAll('[data-testid="feynman-msg"][data-role="assistant"]'); const box = document.querySelector('[data-testid="feynman-gap-checkbox"]'); return Boolean(badge) && badge.textContent.includes("90/100") && msgs.length >= 1 && box?.getAttribute("data-checked") === "true"; })()`, "AI feynman streaming channel returns score and gap");
    const feynmanAiFlow = await evaluate(`(() => {
      const calls = window.__qaState.aiStreamCalls || [];
      const msgs = [...document.querySelectorAll('[data-testid="feynman-msg"]')];
      const badge = document.querySelector('[data-testid="feynman-score-badge"]');
      const gapItems = [...document.querySelectorAll('[data-testid="feynman-gap-item"]')];
      const createBtn = document.querySelector('[data-testid="feynman-create-cards"]');
      return {
        callCount: calls.length,
        providerId: calls[calls.length - 1]?.providerId || "",
        systemHasRole: (calls[calls.length - 1]?.system || "").includes("AI 费曼考官"),
        systemHasMode: (calls[calls.length - 1]?.system || "").includes("费曼复述追问"),
        systemHasScoreFormat: (calls[calls.length - 1]?.system || "").includes("评分：<0-100 的整数>/100"),
        systemHasContext: (calls[calls.length - 1]?.system || "").includes("网课极限题"),
        requestCount: calls[calls.length - 1]?.count || 0,
        lastUser: calls[calls.length - 1]?.lastUser || "",
        messageCount: msgs.length,
        assistantCount: msgs.filter((m) => m.getAttribute("data-role") === "assistant").length,
        assistantHasMarkdown: (document.querySelector('[data-testid="feynman-msg"][data-role="assistant"]')?.textContent || "").includes("极限未定式"),
        scoreBadge: badge?.textContent || "",
        gapCount: gapItems.length,
        gapConcept: gapItems[0]?.getAttribute("data-concept") || "",
        checked: document.querySelector('[data-testid="feynman-gap-checkbox"]')?.getAttribute("data-checked") || "",
        createText: createBtn?.textContent || "",
      };
    })()`);
    check(
      "v2.0 Batch 2 费曼考官 · 自带 AI 流式通道：开始 AI 抽查携带系统 Prompt（三模式 + 评分/漏洞格式 + 上下文）调 ai_chat_completion_stream，自动解析出评分徽章与补漏卡清单",
      feynmanAiFlow.callCount === 1 && Boolean(feynmanAiFlow.providerId) && feynmanAiFlow.systemHasRole && feynmanAiFlow.systemHasMode
        && feynmanAiFlow.systemHasScoreFormat && feynmanAiFlow.systemHasContext && feynmanAiFlow.requestCount === 2
        && feynmanAiFlow.lastUser.includes("第一轮") && feynmanAiFlow.assistantCount === 1 && feynmanAiFlow.assistantHasMarkdown
        && feynmanAiFlow.scoreBadge.includes("掌握评分 90/100") && feynmanAiFlow.gapCount === 1
        && feynmanAiFlow.gapConcept === "极限未定式" && feynmanAiFlow.checked === "true"
        && feynmanAiFlow.createText.includes("批量生成补漏闪卡（1 张"),
      JSON.stringify(feynmanAiFlow),
    );

    // 清空重来 → 进入 0 API 费免费网页 AI 零风控通道
    await evaluate(`document.querySelector('[data-testid="feynman-reset"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="feynman-result"]') && !document.querySelector('[data-testid="feynman-msg"]')`, "feynman reset clears AI session");
    await evaluate(`document.querySelector('[data-testid="feynman-start-freeweb"]')?.click()`);
    await waitFor(`(() => { const ta = document.querySelector('[data-testid="feynman-freeweb-prompt"]'); return Boolean(document.querySelector('[data-testid="feynman-freeweb-panel"]')) && Boolean(ta) && (ta.value || "").includes("AI 费曼考官"); })()`, "free web feynman prompt ready");
    const feynmanModes = {};
    for (const [modeId, marker, label] of [
      ["variant", "错题变式考官", "variant"],
      ["quiz5", "考前 5 题闯关", "quiz5"],
      ["feynman", "费曼复述追问", "feynman"],
    ]) {
      await evaluate(`document.querySelector('[data-testid="feynman-mode-${modeId}"]')?.click()`);
      await sleep(90);
      feynmanModes[label] = await evaluate(`(() => {
        const ta = document.querySelector('[data-testid="feynman-freeweb-prompt"]');
        const ex = document.querySelector('[data-testid="feynman-examiner"]');
        return {
          mode: ex?.getAttribute("data-mode") || "",
          promptHasMode: (ta?.value || "").includes("${marker}"),
          promptHasFormat: (ta?.value || "").includes("评分：X/100") && (ta?.value || "").includes("frontMd"),
          promptHasContext: (ta?.value || "").includes("网课极限题"),
          promptIsSingle: (ta?.value || "").includes("【给网页 AI 的使用说明】"),
          pressed: document.querySelector('[data-testid="feynman-mode-${modeId}"]')?.getAttribute("aria-pressed") === "true",
        };
      })()`);
    }
    check(
      "v2.0 Batch 2 费曼考官 · 三模式切换：费曼复述 / 错题变式 / 5 题闯关 均生成对应的单段免费网页 AI Prompt（含模式设定 + 评分/漏洞格式 + 上下文）",
      ["variant", "quiz5", "feynman"].every((k) => feynmanModes[k].mode === k && feynmanModes[k].promptHasMode && feynmanModes[k].promptHasFormat && feynmanModes[k].promptHasContext && feynmanModes[k].promptIsSingle && feynmanModes[k].pressed),
      JSON.stringify(feynmanModes),
    );

    // 零风控打开免费网页 AI 官方页面：只调用 open_external_url / open_study_web_window，不代理、不注入、不自动填表
    const feynmanWebBefore = await evaluate(`(() => ({
      calls: (window.__qaCalls || []).length,
      openedUrls: (window.__qaState.openedUrls || []).slice(),
      openedStudyWeb: (window.__qaState.openedStudyWeb || []).slice(),
      pasteValue: document.querySelector('[data-testid="feynman-paste-reply"]')?.value || "",
    }))()`);
    const feynmanWebUi = await evaluate(`(() => ({
      hasZeroRiskNote: (document.querySelector('[data-testid="feynman-zero-risk-note"]')?.textContent || "").includes("不会自动填表"),
      hasPrompt: (document.querySelector('[data-testid="feynman-freeweb-prompt"]')?.value || "").length > 120,
      hasCopyBtn: Boolean(document.querySelector('[data-testid="feynman-copy-prompt"]')),
      bookmarks: ["deepseek", "kimi", "doubao", "gemini"].map((k) => ({
        key: k,
        exists: Boolean(document.querySelector('[data-testid="feynman-webai-' + k + '"]')),
        text: document.querySelector('[data-testid="feynman-webai-' + k + '"]')?.textContent || "",
      })),
      hasPasteBox: Boolean(document.querySelector('[data-testid="feynman-paste-reply"]')),
      hasParseBtn: Boolean(document.querySelector('[data-testid="feynman-parse-paste"]')),
    }))()`);
    await evaluate(`document.querySelector('[data-testid="feynman-webai-gemini"]')?.click()`);
    await waitFor(`(window.__qaState.openedUrls || []).includes("https://gemini.google.com/")`, "gemini opened via open_external_url");
    await evaluate(`document.querySelector('[data-testid="feynman-webai-deepseek"]')?.click()`);
    await waitFor(`(window.__qaState.openedStudyWeb || []).some((item) => item.url === "https://chat.deepseek.com/")`, "deepseek opened via study web window");
    await sleep(120);
    const feynmanWebOpen = await evaluate(`(() => {
      const callsAfter = (window.__qaCalls || []).slice(${feynmanWebBefore.calls});
      const allowed = ["open_external_url", "open_study_web_window"];
      const background = ["list_harness_tasks"];
      const openCalls = callsAfter.filter((c) => allowed.includes(c));
      const unexpectedCalls = callsAfter.filter((c) => !allowed.includes(c) && !background.includes(c));
      return {
        newCalls: callsAfter,
        openCalls,
        unexpectedCalls,
        onlyAllowedOpenCalls: openCalls.includes("open_external_url") && openCalls.includes("open_study_web_window") && unexpectedCalls.length === 0,
        geminiExternal: (window.__qaState.openedUrls || []).includes("https://gemini.google.com/"),
        deepseekStudyWeb: (window.__qaState.openedStudyWeb || []).some((item) => item.url === "https://chat.deepseek.com/"),
        pasteStillEmpty: (document.querySelector('[data-testid="feynman-paste-reply"]')?.value || "") === "",
        promptStillSame: (document.querySelector('[data-testid="feynman-freeweb-prompt"]')?.value || "").includes("费曼复述追问"),
      };
    })()`);
    const feynmanWebLabels = { deepseek: "DeepSeek", kimi: "Kimi", doubao: "豆包", gemini: "Gemini" };
    check(
      "v2.0 Batch 2 费曼考官 · 免费网页 AI 零风控通道：复制 Prompt + 列出 DeepSeek / Kimi / 豆包 / Gemini 入口；打开页面只走 openExternal / 学习 Web 窗口，不自动填表不代理",
      feynmanWebUi.hasZeroRiskNote && feynmanWebUi.hasPrompt && feynmanWebUi.hasCopyBtn
        && feynmanWebUi.bookmarks.every((b) => b.exists && b.text.includes(feynmanWebLabels[b.key]))
        && feynmanWebUi.hasPasteBox && feynmanWebUi.hasParseBtn
        && feynmanWebOpen.onlyAllowedOpenCalls && feynmanWebOpen.geminiExternal && feynmanWebOpen.deepseekStudyWeb
        && feynmanWebOpen.pasteStillEmpty && feynmanWebOpen.promptStillSame,
      JSON.stringify({ ui: feynmanWebUi, open: feynmanWebOpen }),
    );

    // 手贴网页 AI 的 Markdown 评价 → 容错提取评分 82/100 与 2 个知识漏洞
    await evaluate(`(() => {
      const ta = document.querySelector('[data-testid="feynman-paste-reply"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(ta, ${JSON.stringify(feynmanPasteReply)});
      ta?.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="feynman-parse-paste"]')?.click()`);
    await waitFor(`(() => { const items = document.querySelectorAll('[data-testid="feynman-gap-item"]'); return items.length === 2 && Boolean(document.querySelector('[data-testid="feynman-score-badge"]')); })()`, "pasted feynman reply parsed into gaps");
    await sleep(80);
    const feynmanPaste = await evaluate(`(() => {
      const badge = document.querySelector('[data-testid="feynman-score-badge"]');
      const items = [...document.querySelectorAll('[data-testid="feynman-gap-item"]')];
      const createBtn = document.querySelector('[data-testid="feynman-create-cards"]');
      return {
        pasteStatus: document.querySelector('[data-testid="feynman-paste-status"]')?.textContent || "",
        pasteError: document.querySelector('[data-testid="feynman-paste-error"]')?.textContent || "",
        scoreBadge: badge?.textContent || "",
        gapCount: items.length,
        concepts: items.map((el) => el.getAttribute("data-concept") || ""),
        allChecked: items.every((el) => el.querySelector('[data-testid="feynman-gap-checkbox"]')?.getAttribute("data-checked") === "true"),
        firstFront: (items[0]?.textContent || "").includes("遇到 0·∞ 型未定式，第一步应该怎么做？"),
        firstBack: (items[0]?.textContent || "").includes("先化为 0/0 或 ∞/∞ 型，再用等价无穷小或洛必达法则。"),
        secondWeakness: (items[1]?.textContent || "").includes("在加减法中直接替换"),
        createText: createBtn?.textContent || "",
        hasSaveNote: Boolean(document.querySelector('[data-testid="feynman-save-note"]')),
        previewHasReply: Boolean(document.querySelector('[data-testid="feynman-web-reply-preview"]')),
      };
    })()`);
    check(
      "v2.0 Batch 2 费曼考官 · 粘贴网页 AI 评价：自动提取「掌握评分 82/100」与 2 张可勾选补漏卡（含正面/背面/薄弱点），默认全选并展示复盘按钮",
      feynmanPaste.pasteStatus.includes("82/100") && feynmanPaste.pasteStatus.includes("2 个知识漏洞") && !feynmanPaste.pasteError
        && feynmanPaste.scoreBadge.includes("掌握评分 82/100") && feynmanPaste.gapCount === 2
        && feynmanPaste.concepts[0] === "极限未定式判断" && feynmanPaste.concepts[1] === "等价无穷小替换条件"
        && feynmanPaste.allChecked && feynmanPaste.firstFront && feynmanPaste.firstBack && feynmanPaste.secondWeakness
        && feynmanPaste.createText.includes("批量生成补漏闪卡（2 张") && feynmanPaste.hasSaveNote && feynmanPaste.previewHasReply,
      JSON.stringify(feynmanPaste),
    );

    // 勾选联动：取消一张 → 按钮变 1 张；重新勾选 → 回到 2 张
    await evaluate(`document.querySelectorAll('[data-testid="feynman-gap-item"]')[0]?.querySelector('[data-testid="feynman-gap-checkbox"]')?.click()`);
    await sleep(80);
    const feynmanUncheck = await evaluate(`document.querySelector('[data-testid="feynman-create-cards"]')?.textContent || ""`);
    await evaluate(`document.querySelectorAll('[data-testid="feynman-gap-item"]')[0]?.querySelector('[data-testid="feynman-gap-checkbox"]')?.click()`);
    await sleep(80);
    const feynmanRecheck = await evaluate(`document.querySelector('[data-testid="feynman-create-cards"]')?.textContent || ""`);
    check(
      "v2.0 Batch 2 费曼考官 · 补漏卡勾选联动：取消一张按钮变「（1 张）」，重新勾选恢复「（2 张）」",
      feynmanUncheck.includes("（1 张") && feynmanRecheck.includes("（2 张"),
      JSON.stringify({ feynmanUncheck, feynmanRecheck }),
    );

    // 一键批量生成补漏闪卡 → 进入 FSRS + 绑定薄弱点笔记 + 写入历史记录
    await evaluate(`document.querySelector('[data-testid="feynman-create-cards"]')?.click()`);
    await waitFor(`(window.__qaState.flashcards || []).length === ${feynmanBefore.cardsCount + 2}`, "batch补漏 flashcard created");
    await waitFor(`(document.querySelector('[data-testid="feynman-action-status"]')?.textContent || "").includes("已生成 2 张补漏闪卡")`, "feynman cards action status");
    const feynmanCardsFlow = await evaluate(`(() => {
      const cards = window.__qaState.flashcards.slice(${feynmanBefore.cardsCount});
      const raw = localStorage.getItem("noteforge:feynman-history:v1");
      let history = [];
      try { history = JSON.parse(raw || "[]"); } catch { history = []; }
      const items = [...document.querySelectorAll('[data-testid="feynman-history-item"]')];
      return {
        newCards: cards.map((c) => ({ frontMd: c.frontMd, backMd: c.backMd, noteId: c.noteId, courseId: c.courseId, sourceType: c.sourceType, state: c.state })),
        status: document.querySelector('[data-testid="feynman-action-status"]')?.textContent || "",
        createBtnText: document.querySelector('[data-testid="feynman-create-cards"]')?.textContent || "",
        historyRaw: raw || "",
        historyLen: history.length,
        historyEntry: history[0] || null,
        historyItems: items.map((el) => el.textContent || ""),
        hasHistoryDetails: Boolean(document.querySelector('[data-testid="feynman-history"]')),
      };
    })()`);
    const feynmanCard0 = feynmanCardsFlow.newCards[0] || {};
    const feynmanCard1 = feynmanCardsFlow.newCards[1] || {};
    const feynmanHist = feynmanCardsFlow.historyEntry || {};
    check(
      "v2.0 Batch 2 费曼考官 · 批量生成补漏闪卡：2 张卡进入 FSRS（state 0, sourceType qa）、绑定薄弱错题笔记回流知识地图，并写入 noteforge:feynman-history:v1",
      feynmanCardsFlow.newCards.length === 2
        && feynmanCard0.frontMd === "遇到 0·∞ 型未定式，第一步应该怎么做？" && feynmanCard0.backMd.includes("0/0 或 ∞/∞ 型")
        && feynmanCard1.frontMd === "等价无穷小替换在加减法中什么时候可以直接使用？" && feynmanCard1.backMd.includes("主项不抵消")
        && feynmanCard0.noteId === feynmanBefore.clipId && feynmanCard1.noteId === feynmanBefore.clipId
        && feynmanCard0.courseId === "c1" && feynmanCard0.sourceType === "qa" && feynmanCard0.state === 0 && feynmanCard1.state === 0
        && feynmanCardsFlow.status.includes("已生成 2 张补漏闪卡") && feynmanCardsFlow.status.includes("FSRS") && feynmanCardsFlow.status.includes("知识地图")
        && feynmanCardsFlow.createBtnText.includes("已生成 2 张补漏闪卡")
        && feynmanCardsFlow.historyLen === 1 && feynmanHist.courseId === "c1" && feynmanHist.mode === "feynman"
        && String(feynmanHist.topic || "").includes("网课极限题") && feynmanHist.score === 82
        && Array.isArray(feynmanHist.gaps) && feynmanHist.gaps.length === 2 && typeof feynmanHist.createdAt === "string"
        && feynmanCardsFlow.hasHistoryDetails && feynmanCardsFlow.historyItems.length === 1
        && feynmanCardsFlow.historyItems[0].includes("费曼复述") && feynmanCardsFlow.historyItems[0].includes("82/100")
        && feynmanCardsFlow.historyItems[0].includes("网课极限题"),
      JSON.stringify(feynmanCardsFlow),
    );

    // 将本次复盘存为笔记 → 笔记落库（费曼复盘标签 + 评分 + 漏洞卡）→ 自动跳到笔记列表，历史同 id 更新不重复
    await evaluate(`document.querySelector('[data-testid="feynman-save-note"]')?.click()`);
    await waitFor(`(window.__qaState.notes || []).length === ${feynmanBefore.notesCount + 1}`, "feynman review note saved");
    await waitFor(`(() => {
      const btn = document.querySelector('[data-testid="note-view-list"]');
      const created = window.__qaState.notes[window.__qaState.notes.length - 1];
      return Boolean(btn) && btn.className.includes("bg-ink-900") && Boolean(created && document.getElementById("note-card-" + created.id));
    })()`, "jump to notes list after saving feynman review");
    await sleep(120);
    const feynmanNoteFlow = await evaluate(`(() => {
      const created = window.__qaState.notes[window.__qaState.notes.length - 1];
      let history = [];
      try { history = JSON.parse(localStorage.getItem("noteforge:feynman-history:v1") || "[]"); } catch { history = []; }
      const content = created?.contentMd || "";
      return {
        title: created?.title || "",
        courseId: created?.courseId || "",
        noteType: created?.noteType || "",
        tags: created?.tags || [],
        contentMd: content,
        historyLen: history.length,
        historyScore: history[0]?.score ?? null,
        historyGaps: Array.isArray(history[0]?.gaps) ? history[0].gaps.length : -1,
        listSelected: document.querySelector('[data-testid="note-view-list"]')?.className.includes("bg-ink-900") || false,
        cardVisible: Boolean(created && document.getElementById("note-card-" + created.id)),
      };
    })()`);
    check(
      "v2.0 Batch 2 费曼考官 · 将本次复盘存为笔记：落库为「费曼抽查复盘：网课极限题」（含掌握评分 82/100、2 张补漏卡、网页 AI 回复原文、费曼复盘标签），历史同 id 更新不重复",
      feynmanNoteFlow.title === "费曼抽查复盘：网课极限题" && feynmanNoteFlow.courseId === "c1" && feynmanNoteFlow.noteType === "summary"
        && feynmanNoteFlow.tags.includes("费曼复盘")
        && feynmanNoteFlow.contentMd.includes("掌握评分：82/100")
        && feynmanNoteFlow.contentMd.includes("### 1. 极限未定式判断")
        && feynmanNoteFlow.contentMd.includes("补漏卡正面：遇到 0·∞ 型未定式，第一步应该怎么做？")
        && feynmanNoteFlow.contentMd.includes("补漏卡背面：先化为 0/0 或 ∞/∞ 型，再用等价无穷小或洛必达法则。")
        && feynmanNoteFlow.contentMd.includes("## 网页 AI 考官回复（粘贴原文）")
        && feynmanNoteFlow.contentMd.includes("评分：82/100")
        && feynmanNoteFlow.historyLen === 1 && feynmanNoteFlow.historyScore === 82 && feynmanNoteFlow.historyGaps === 2
        && feynmanNoteFlow.listSelected && feynmanNoteFlow.cardVisible,
      JSON.stringify(feynmanNoteFlow),
    );

    // 回流验证：回到知识地图 → 薄弱错题闪卡计数 0/1 → 0/3（新增 2 张补漏卡），新增的复盘笔记成为新节点
    await evaluate(`document.querySelector('[data-testid="note-view-map"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="knowledge-map-panel"]')?.getAttribute("data-ready") === "true" && Boolean(document.querySelector('[data-testid="knowledge-map-card"][data-node-id="note:${feynmanBefore.clipId}"]'))`, "knowledge map reopened for feynman回流");
    await sleep(200);
    const feynmanBackflow = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="knowledge-map-card"][data-node-id="note:${feynmanBefore.clipId}"]');
      const created = window.__qaState.notes[window.__qaState.notes.length - 1];
      const newCard = created ? document.querySelector('[data-testid="knowledge-map-card"][data-node-id="note:' + created.id + '"]') : null;
      return {
        statsBefore: ${JSON.stringify(feynmanBefore.stats)},
        statsAfter: card ? (card.querySelector('[data-testid="knowledge-card-stats"]')?.textContent || "") : "",
        masteryAfter: card?.getAttribute("data-mastery") || "",
        newNoteCardExists: Boolean(newCard),
        newNoteCardText: newCard ? (newCard.textContent || "") : "",
        weakSectionExists: Boolean(document.querySelector('[data-testid="knowledge-section-weak"]')),
      };
    })()`);
    check(
      "v2.0 Batch 2 费曼考官 · 考后闭环回流：知识地图里「网课极限题」闪卡计数由 0/1 更新为 0/3（仍为 🔴 薄弱点待人攻克），复盘笔记作为新节点出现在地图中",
      feynmanBackflow.statsBefore.includes("闪卡 0/1") && feynmanBackflow.statsAfter.includes("闪卡 0/3")
        && feynmanBackflow.masteryAfter === "weak"
        && feynmanBackflow.newNoteCardExists && feynmanBackflow.newNoteCardText.includes("费曼抽查复盘"),
      JSON.stringify(feynmanBackflow),
    );

    await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "back home after feynman examiner checks");

    // v1.6.x 首页 Bento 重排（v2.1 Batch 1 起断点由 xl 下沉到 lg：≥1024 12 列等高三行，<1024 单列堆叠，无横向溢出）
    const homeLayoutProbe = async (label) =>
      evaluate(`(() => {
        const page = document.querySelector('[data-testid="home-page"]');
        if (!page) return { label: "${label}", missing: true };
        const rect = (sel) => {
          const el = document.querySelector('[data-testid="' + sel + '"]');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
        };
        const wrap = page.parentElement;
        const main = wrap ? wrap.parentElement : null;
        const tracks = (el) => (el ? getComputedStyle(el).gridTemplateColumns.split(" ").filter((t) => t && t !== "none").length : 0);
        const cardIds = ["home-hero", "home-timetable-card", "home-action-flow", "home-course-space", "home-focus-card", "home-wordbook", "home-quick-bar", "home-web-card", "home-digest-card"];
        const cardOverflow = {};
        for (const id of cardIds) {
          const card = document.querySelector('[data-testid="' + id + '"]');
          if (!card) { cardOverflow[id] = -1; continue; }
          const cr = card.getBoundingClientRect();
          let worst = 0;
          for (const el of card.querySelectorAll("*")) {
            const cs = getComputedStyle(el);
            if (cs.display === "none" || cs.visibility === "hidden") continue;
            const er = el.getBoundingClientRect();
            if (er.width === 0 || er.height === 0) continue;
            const d = Math.max(er.right - cr.right, cr.left - er.left);
            if (d > worst) worst = d;
          }
          cardOverflow[id] = Math.round(worst);
        }
        const primaries = {};
        for (const id of ["home-hero", "home-course-space", "home-focus-card", "home-wordbook", "home-quick-bar"]) {
          const sec = document.querySelector('[data-testid="' + id + '"]');
          primaries[id] = sec ? sec.querySelectorAll(".btn-primary").length : -1;
        }
        const tinyText = [];
        for (const el of page.querySelectorAll("p, span, a, button, li, b")) {
          if (!el.childNodes.length || !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          const cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden") continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const fs = parseFloat(cs.fontSize);
          if (el.getAttribute("aria-hidden") === "true" || el.closest('[aria-hidden="true"]')) continue;
          if (fs < 11.9) tinyText.push((el.textContent || "").trim().slice(0, 12) + "@" + fs);
        }
        return {
          label: "${label}",
          viewport: window.innerWidth,
          display: getComputedStyle(page).display,
          gridTracks: tracks(page),
          wrapWidth: wrap ? Math.round(wrap.getBoundingClientRect().width) : 0,
          cards: {
            hero: rect("home-hero"),
            timetable: rect("home-timetable-card"),
            timeline: rect("home-action-flow"),
            course: rect("home-course-space"),
            focus: rect("home-focus-card"),
            wordbook: rect("home-wordbook"),
            quick: rect("home-quick-bar"),
            web: rect("home-web-card"),
            digest: rect("home-digest-card"),
            heroCta: rect("home-hero-cta"),
            slot: rect("home-hero-slot"),
          },
          primaries,
          tinyText: tinyText.slice(0, 8),
          courseCols: (() => { const g = document.querySelector('[data-testid="home-course-space"] .grid-cols-2'); return g ? tracks(g) : 0; })(),
          cardOverflow,
          maxCardOverflow: Math.max(...Object.values(cardOverflow)),
          overflow: Math.max(
            document.documentElement.scrollWidth - window.innerWidth,
            document.body.scrollWidth - window.innerWidth,
            main ? main.scrollWidth - main.clientWidth : 0,
          ),
        };
      })()`);
    // 桌面 xl+：12 列等高网格 —— 第一行 Hero（span 12），第二行课程空间(8) + 右栏专注/单词书(4) 底部对齐，第三行细快捷条（span 12）
    const wideHomeOk = (probe, minWrap, maxWrap) => {
      if (probe.missing) return false;
      const k = probe.cards || {};
      if (!k.hero || !k.course || !k.focus || !k.wordbook || !k.quick || !k.web || !k.digest || !k.timeline) return false;
      return probe.display === "grid" && probe.gridTracks === 12
        && k.hero.left === k.quick.left && k.hero.right === k.quick.right
        && k.course.left === k.hero.left
        && k.focus.left >= k.course.right && k.focus.right === k.hero.right
        && k.focus.top === k.course.top
        && Math.abs(k.course.height - (k.focus.height + 16 + k.wordbook.height)) <= 3
        && Math.abs(k.wordbook.bottom - k.course.bottom) <= 3
        && k.quick.top >= k.course.bottom
        && k.timeline.left > k.hero.left + Math.round(k.hero.width * 0.5)
        && k.web.left >= k.quick.left && k.digest.left >= k.web.right
        && probe.courseCols >= 2
        && probe.primaries["home-hero"] <= 1 && probe.primaries["home-course-space"] === 0
        && probe.primaries["home-focus-card"] <= 1 && probe.primaries["home-wordbook"] <= 1
        && probe.primaries["home-quick-bar"] <= 1
        && probe.tinyText.length === 0
        && probe.wrapWidth >= minWrap && probe.wrapWidth <= maxWrap
        && probe.maxCardOverflow <= 1
        && probe.overflow <= 1;
    };
    // 平板/窄屏（<lg）：单列堆叠 —— Hero → 课程空间 → 专注 → 单词书 → 快捷条，无横向溢出
    const stackedHomeOk = (probe) => {
      if (probe.missing) return false;
      const k = probe.cards || {};
      if (!k.hero || !k.course || !k.focus || !k.wordbook || !k.quick) return false;
      const sameCol = (a, b) => Math.abs(a.left - b.left) <= 1 && Math.abs(a.width - b.width) <= 1;
      return probe.display === "grid" && probe.gridTracks === 1
        && sameCol(k.hero, k.course) && sameCol(k.course, k.focus) && sameCol(k.focus, k.wordbook) && sameCol(k.wordbook, k.quick)
        && k.hero.bottom <= k.course.top && k.course.bottom <= k.focus.top
        && k.focus.bottom <= k.wordbook.top && k.wordbook.bottom <= k.quick.top
        && probe.tinyText.length === 0
        && probe.maxCardOverflow <= 1
        && probe.overflow <= 1;
    };

    // v2.1 Batch 1：顶栏断点 / 单行 / 溢出 / 课程名胶囊截断探测
    const topbarProbe = async (label) =>
      evaluate(`(() => {
        const isVisible = (el) => {
          if (!el) return false;
          let node = el;
          while (node && node !== document.documentElement) {
            const cs = getComputedStyle(node);
            if (cs.display === "none" || cs.visibility === "hidden") return false;
            node = node.parentElement;
          }
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const firstVisible = (selectors) => {
          for (const sel of selectors) {
            for (const el of document.querySelectorAll(sel)) if (isVisible(el)) return el;
          }
          return null;
        };
        const header = document.querySelector("header");
        if (!header) return { label: "${label}", missing: true };
        const hr = header.getBoundingClientRect();
        const entries = {
          theme: Boolean(firstVisible(['[data-testid="theme-toggle"]'])),
          split: Boolean(firstVisible(['button[aria-label="分屏"]', 'button[aria-label="退出分屏"]'])),
          search: Boolean(firstVisible(['button[aria-label="快速检索笔记"]'])),
          web: Boolean(firstVisible(['[data-testid="topbar-web-open"]'])),
          timetable: Boolean(firstVisible(['[data-testid="timetable-open-btn"]'])),
          harness: Boolean(firstVisible(['[data-testid="harness-open-btn"]'])),
          settings: Boolean(firstVisible(['button[aria-label="设置"]'])),
          more: Boolean(firstVisible(['[data-testid="topbar-more"]'])),
        };
        const visibleButtons = [...header.querySelectorAll("button")].filter(isVisible);
        const clipped = [];
        for (const b of visibleButtons) {
          const r = b.getBoundingClientRect();
          if (r.left < -1 || r.right > window.innerWidth + 1 || r.top < hr.top - 1 || r.bottom > hr.bottom + 1) {
            clipped.push((b.getAttribute("data-testid") || b.getAttribute("aria-label") || (b.textContent || "").trim()).slice(0, 12));
          }
        }
        const centers = visibleButtons.map((b) => { const r = b.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); });
        const centerSpread = centers.length ? Math.max(...centers) - Math.min(...centers) : 0;
        const nameEl = document.querySelector('[data-testid="topbar-course-name"]');
        const courseName = nameEl ? {
          visible: isVisible(nameEl),
          text: (nameEl.textContent || "").trim(),
          clientWidth: nameEl.clientWidth,
          scrollWidth: nameEl.scrollWidth,
          truncated: nameEl.scrollWidth > nameEl.clientWidth + 1,
        } : null;
        return {
          label: "${label}",
          viewport: window.innerWidth + "x" + window.innerHeight,
          headerHeight: Math.round(hr.height),
          headerScrollOverflow: Math.round(header.scrollWidth - header.clientWidth),
          docOverflow: Math.max(document.documentElement.scrollWidth - window.innerWidth, document.body.scrollWidth - window.innerWidth),
          centerSpread,
          clipped,
          entries,
          courseName,
        };
      })()`);

    // v2.1 Batch 1：课程侧栏形态（静态常驻 vs 浮层抽屉）探测
    const sidebarProbe = async () =>
      evaluate(`(() => {
        const isVisible = (el) => {
          if (!el) return false;
          let node = el;
          while (node && node !== document.documentElement) {
            const cs = getComputedStyle(node);
            if (cs.display === "none" || cs.visibility === "hidden") return false;
            node = node.parentElement;
          }
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const aside = document.querySelector('aside[aria-label="课程侧边栏"]');
        const backdrop = document.querySelector('[data-testid="sidebar-backdrop"]');
        const main = document.querySelector("main");
        const ar = aside ? aside.getBoundingClientRect() : null;
        const mr = main ? main.getBoundingClientRect() : null;
        const cs = aside ? getComputedStyle(aside) : null;
        return {
          aside: Boolean(aside),
          asideVisible: Boolean(aside && isVisible(aside) && ar.width > 150 && ar.height > 200),
          asidePosition: cs ? cs.position : "",
          asideWidth: ar ? Math.round(ar.width) : 0,
          asideRight: ar ? Math.round(ar.right) : -1,
          mainLeft: mr ? Math.round(mr.left) : -1,
          mainWidth: mr ? Math.round(mr.width) : 0,
          mainOverflow: main ? Math.max(main.scrollWidth - main.clientWidth, 0) : -1,
          backdrop: Boolean(backdrop && isVisible(backdrop)),
          toggleExpanded: document.querySelector('[data-testid="sidebar-toggle"]')?.getAttribute("aria-expanded") || "",
        };
      })()`);

    // v2.1 Batch 1：矮屏横版纵向开销探测（顶栏 + 主区上边距 + TodayBar + DeadlineStrip）
    const compactOverheadProbe = async () =>
      evaluate(`(() => {
        const h = (sel) => {
          const el = document.querySelector(sel);
          return el ? Math.round(el.getBoundingClientRect().height) : 0;
        };
        const main = document.querySelector("main");
        const mainPadTop = main ? Math.round(parseFloat(getComputedStyle(main).paddingTop)) : -1;
        const headerH = h("header");
        const todayH = h('[data-testid="today-bar"]');
        const deadlineH = h('[data-testid="deadline-strip"]');
        const todayDate = document.querySelector(".nf-today-date");
        const deadlineSub = document.querySelector(".nf-deadline-sub");
        return {
          compactMedia: matchMedia("(min-width: 1024px) and (max-height: 900px)").matches,
          headerHeight: headerH,
          mainPadTop,
          todayHeight: todayH,
          deadlineHeight: deadlineH,
          overhead: headerH + mainPadTop + todayH + deadlineH,
          todayDateVisible: Boolean(todayDate && getComputedStyle(todayDate).display !== "none"),
          deadlineSubVisible: Boolean(deadlineSub && getComputedStyle(deadlineSub).display !== "none"),
        };
      })()`);

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await sleep(320);
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "home ready for widescreen layout probe 1440");
    const home1440 = await homeLayoutProbe("1440");
    check(
      "v1.6.x 宽屏 1440 首页 Bento 三行布局：Hero(12) → 课程空间(8)+专注/单词书(4) 底部对齐 → 细快捷条(12)，每区 ≤1 主按钮、无越界、无横向溢出",
      wideHomeOk(home1440, 1380, 1400),
      JSON.stringify(home1440),
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await sleep(320);
    const home1920 = await homeLayoutProbe("1920");
    check(
      "v1.6.x 宽屏 1920 首页 Bento 布局：内容容器 1640px 铺满，三行比例均衡、无越界、无横向溢出",
      wideHomeOk(home1920, 1632, 1640),
      JSON.stringify(home1920),
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(320);
    const home1280 = await homeLayoutProbe("1280");
    check(
      "v1.6.x 最窄宽屏 1280 首页 Bento 布局：xl 断点刚触发时三行仍等比落位、各行底部对齐、无横向溢出",
      wideHomeOk(home1280, 1228, 1234),
      JSON.stringify(home1280),
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
    await sleep(320);
    const home1024 = await homeLayoutProbe("1024");
    check(
      "v2.1 Batch 1 横屏 1024×768 首页：lg 断点触发 12 列 Bento 三行（Hero → 课程空间8+右栏4 → 快捷条），行底对齐、无越界无横向溢出",
      wideHomeOk(home1024, 970, 980),
      JSON.stringify(home1024),
    );

    // 1024×768 课程工作区：lg 断点顶栏右侧入口展开、绝对单行、无溢出、课程名胶囊不截断
    await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('nav[aria-label="主工作区切换"]'))`, "course workspace at 1024x768");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="today-bar"]'))`, "notes home ready at 1024x768");
    await sleep(200);
    const topbar1024 = await topbarProbe("1024x768-course");
    check(
      "v2.1 Batch 1 lg 断点顶栏（1024×768 课程工作区）：常用入口完整展开、绝对单行不折行、无溢出、课程名胶囊不截断",
      !topbar1024.missing && topbar1024.headerHeight <= 64 && topbar1024.centerSpread <= 4
        && topbar1024.clipped.length === 0 && topbar1024.headerScrollOverflow <= 1 && topbar1024.docOverflow <= 1
        && topbar1024.entries.theme && topbar1024.entries.split && topbar1024.entries.search
        && topbar1024.entries.timetable && topbar1024.entries.harness && topbar1024.entries.settings
        && !topbar1024.entries.more
        && Boolean(topbar1024.courseName && topbar1024.courseName.visible && !topbar1024.courseName.truncated),
      JSON.stringify(topbar1024),
    );
    await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "back home after 1024 topbar check");

    // v2.1 Batch 1：平板横屏 1238×826（模拟 PA2473，mobile + Touch / coarse pointer）专项断言
    // 重新加载一次，验证「横屏启动默认展开常驻左侧课程栏」（不依赖前一视口残留的侧栏开关状态）
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1238, height: 826, deviceScaleFactor: 1, mobile: true });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await cdp.send("Page.navigate", { url });
    await sleep(360);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "home ready for tablet landscape 1238x826");
    const homeTablet = await homeLayoutProbe("1238x826");
    const tabletCompactHome = await evaluate(`(() => {
      const hero = document.querySelector('[data-testid="home-hero"]');
      const header = document.querySelector("header");
      const first = header ? header.firstElementChild : null;
      return {
        compactMedia: matchMedia("(min-width: 1024px) and (max-height: 900px)").matches,
        coarse: matchMedia("(pointer: coarse)").matches,
        heroPaddingTop: hero ? Math.round(parseFloat(getComputedStyle(hero).paddingTop)) : -1,
        headerPaddingTop: first ? Math.round(parseFloat(getComputedStyle(first).paddingTop)) : -1,
        heroCtaHeight: (() => {
          const el = document.querySelector('[data-testid="focus-start"]') || document.querySelector('[data-testid="home-focus-card"] button') || document.querySelector('[data-testid="home-hero"] .btn-primary');
          return el ? Math.round(el.getBoundingClientRect().height) : -1;
        })(),
      };
    })()`);
    check(
      "v2.1 Batch 1 平板横屏 1238×826（PA2473）首页：lg 断点触发 12 列 Bento 三行布局、行底对齐、无越界无横向溢出；触屏按钮保持 44px 可点高度",
      wideHomeOk(homeTablet, 1184, 1196),
      JSON.stringify(homeTablet),
    );
    check(
      "v2.1 Batch 1 平板横屏 1238×826 矮屏紧凑 CSS：命中 (min-width:1024px) and (max-height:900px)，顶栏 / Bento 卡片内边距收紧，触屏主按钮仍 ≥ 44px",
      tabletCompactHome.compactMedia && tabletCompactHome.coarse
        && tabletCompactHome.heroPaddingTop <= 12 && tabletCompactHome.headerPaddingTop <= 2
        && tabletCompactHome.heroCtaHeight >= 44,
      JSON.stringify(tabletCompactHome),
    );

    const topbarTabletHome = await topbarProbe("1238x826-home");
    check(
      "v2.1 Batch 1 平板横屏 1238×826 首页顶栏：lg 断点入口完整露出（深浅色 / 检索 / 学习 Web / 课表 / 设置）、单行无溢出、不再出现「更多」折叠",
      !topbarTabletHome.missing && topbarTabletHome.headerHeight <= 64 && topbarTabletHome.centerSpread <= 4
        && topbarTabletHome.clipped.length === 0 && topbarTabletHome.headerScrollOverflow <= 1 && topbarTabletHome.docOverflow <= 1
        && topbarTabletHome.entries.theme && topbarTabletHome.entries.search && topbarTabletHome.entries.web
        && topbarTabletHome.entries.timetable && topbarTabletHome.entries.settings && !topbarTabletHome.entries.more,
      JSON.stringify(topbarTabletHome),
    );

    // 进入课程工作区：左侧课程栏静态常驻（无 sidebar-backdrop 遮罩），右侧主区无横向溢出
    await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('nav[aria-label="主工作区切换"]'))`, "course workspace at 1238x826");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="today-bar"]')) && Boolean(document.querySelector('[data-testid="deadline-strip"]'))`, "notes home ready at 1238x826");
    await sleep(240);
    const topbarTabletCourse = await topbarProbe("1238x826-course");
    const sidebarTablet = await sidebarProbe();
    check(
      "v2.1 Batch 1 平板横屏 1238×826 课程工作区：左侧课程栏静态常驻（240px、position static、无 sidebar-backdrop 遮罩），主区紧贴侧栏右侧、无横向溢出，顶栏单行且课程名胶囊不截断",
      !topbarTabletCourse.missing && topbarTabletCourse.headerHeight <= 64 && topbarTabletCourse.centerSpread <= 4
        && topbarTabletCourse.clipped.length === 0 && topbarTabletCourse.headerScrollOverflow <= 1 && topbarTabletCourse.docOverflow <= 1
        && topbarTabletCourse.entries.theme && topbarTabletCourse.entries.split && topbarTabletCourse.entries.search
        && topbarTabletCourse.entries.timetable && topbarTabletCourse.entries.harness && topbarTabletCourse.entries.settings
        && !topbarTabletCourse.entries.more
        && Boolean(topbarTabletCourse.courseName && topbarTabletCourse.courseName.visible && !topbarTabletCourse.courseName.truncated)
        && sidebarTablet.aside && sidebarTablet.asideVisible && sidebarTablet.asidePosition === "static"
        && sidebarTablet.asideWidth === 240 && sidebarTablet.toggleExpanded === "true"
        && !sidebarTablet.backdrop && Math.abs(sidebarTablet.mainLeft - sidebarTablet.asideRight) <= 1
        && Math.abs(sidebarTablet.mainWidth - (1238 - 240)) <= 2
        && sidebarTablet.mainOverflow <= 1,
      JSON.stringify({ topbarTabletCourse, sidebarTablet }),
    );

    // 矮屏横版纵向瘦身：对比同宽「高屏 1238×1000（不命中 compact）」与「矮屏 1238×826（命中 compact）」
    const overheadCompact = await compactOverheadProbe();
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1238, height: 1000, deviceScaleFactor: 1, mobile: true });
    await sleep(320);
    const overheadTall = await compactOverheadProbe();
    check(
      "v2.1 Batch 1 矮屏横版纵向瘦身（1238×826 vs 1238×1000）：顶栏 / 主区上边距 / TodayBar / DeadlineStrip 合计压缩 ≥ 60px，隐藏日期与截止条说明副标题，字号不缩",
      overheadCompact.compactMedia && !overheadTall.compactMedia
        && overheadCompact.todayDateVisible === false && overheadCompact.deadlineSubVisible === false
        && overheadTall.todayDateVisible === true && overheadTall.deadlineSubVisible === true
        && (overheadTall.overhead - overheadCompact.overhead) >= 60,
      JSON.stringify({ compact: overheadCompact, tall: overheadTall }),
    );
    await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "back home after tablet landscape checks");

    // v2.1 Batch 1：平板竖屏 768×1024 —— 单列堆叠 + 抽屉遮罩（对齐 smoke.mjs drawerLayer.overlay 判断）
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 768, height: 1024, deviceScaleFactor: 1, mobile: true });
    await sleep(360);
    const home768 = await homeLayoutProbe("768");
    check(
      "v2.1 Batch 1 平板竖屏 768×1024 首页：保持单列堆叠、卡片无越界、无横向溢出",
      stackedHomeOk(home768),
      JSON.stringify(home768),
    );
    await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('nav[aria-label="主工作区切换"]'))`, "course workspace at 768x1024");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="today-bar"]'))`, "notes home ready at 768x1024");
    await sleep(220);
    const drawer768Closed = await sidebarProbe();
    await evaluate(`document.querySelector('[data-testid="sidebar-toggle"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="sidebar-backdrop"]'))`, "768 portrait drawer backdrop opens");
    await sleep(140);
    const drawer768Open = await sidebarProbe();
    check(
      "v2.1 Batch 1 平板竖屏 768×1024 课程工作区：侧栏仍为浮层抽屉（收起时无静态占位，展开后出现 sidebar-backdrop 遮罩且不挤压主区）",
      drawer768Closed.aside === false && drawer768Closed.backdrop === false
        && drawer768Open.aside && drawer768Open.asideVisible && drawer768Open.asidePosition === "fixed" && drawer768Open.backdrop
        && drawer768Open.toggleExpanded === "true" && Math.abs(drawer768Open.mainLeft) <= 1
        && Math.abs(drawer768Open.mainWidth - 768) <= 2,
      JSON.stringify({ drawer768Closed, drawer768Open }),
    );
    await evaluate(`document.querySelector('[data-testid="sidebar-backdrop"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="sidebar-backdrop"]')`, "768 portrait drawer closed via backdrop");
    await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "back home after 768 drawer check");

    // v2.1 Batch 1：平板竖屏 826×1238（2064×3096 @400dpi 竖屏 CSS 视口）
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 826, height: 1238, deviceScaleFactor: 1, mobile: true });
    await sleep(320);
    const home826 = await homeLayoutProbe("826x1238");
    check(
      "v2.1 Batch 1 平板竖屏 826×1238 首页：保持单列堆叠、卡片无越界、无横向溢出",
      stackedHomeOk(home826),
      JSON.stringify(home826),
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await sleep(320);
    const home390 = await homeLayoutProbe("390");
    check(
      "v2.1 Batch 1 手机 390×844 首页：单列流式堆叠，卡片无越界、无横向溢出",
      stackedHomeOk(home390),
      JSON.stringify(home390),
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await sleep(320);
    // v2.0 Batch 4：空库首页「10 秒一键开局」三套场景模板（空课程 → 展示入口 → 一键批量建课 + toast）
    await evaluate(`window.localStorage.setItem("noteforge:qa-empty-courses", "1")`);
    await cdp.send("Page.navigate", { url });
    await waitFor(`document.querySelector('[data-testid="home-starter-profiles"]')`, "empty home starter profiles");
    await sleep(150);
    const starterEntryUi = await evaluate(`(() => {
      const box = document.querySelector('[data-testid="home-starter-profiles"]');
      const text = (box?.innerText || "").replace(/\\s+/g, " ");
      return {
        exists: Boolean(box),
        title: text.includes("10 秒一键开局"),
        cards: ["undergrad", "kaoyan", "research"].filter((id) => Boolean(box?.querySelector('[data-testid="home-starter-' + id + '"]'))),
        text,
        selfCreate: Boolean(document.querySelector('[data-testid="home-course-manage"]')),
        courses: (window.__qaState.courses || []).length,
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="home-starter-kaoyan"]')?.click()`);
    await waitFor(`(window.__qaState.courses || []).length === 4`, "starter profile courses created");
    await waitFor(`!document.querySelector('[data-testid="home-starter-profiles"]')`, "starter profiles hidden after creation");
    await sleep(220);
    const starterAppliedUi = await evaluate(`(() => {
      const names = (window.__qaState.courses || []).map((c) => c.name);
      const bodyText = document.body.innerText;
      return {
        names,
        toast: bodyText.includes("已创建 4 门考研课程空间，可以开始导入教材或课表了"),
        courseCards: document.querySelectorAll('[data-testid^="home-course-c-"]').length,
        starterGone: !document.querySelector('[data-testid="home-starter-profiles"]'),
      };
    })()`);
    check(
      "v2.0 Batch 4 空库首屏「10 秒一键开局」：空课程首页展示 3 套场景模板，点击考研冲刺一键批量建 4 门课程并 toast 提示",
      starterEntryUi.exists && starterEntryUi.title && starterEntryUi.cards.length === 3
        && starterEntryUi.selfCreate && starterEntryUi.courses === 0
        && starterAppliedUi.names.includes("考研数学") && starterAppliedUi.names.includes("考研英语")
        && starterAppliedUi.names.includes("考研政治") && starterAppliedUi.names.includes("专业课")
        && starterAppliedUi.toast && starterAppliedUi.courseCards === 4 && starterAppliedUi.starterGone,
      JSON.stringify({ starterEntryUi, starterAppliedUi }),
    );
    await evaluate(`window.localStorage.removeItem("noteforge:qa-empty-courses")`);

    // ---------------------------------------------------------------------
    // v2.1 Batch 2：平板横屏 1238×826（Touch / coarse）双栏 / 紧凑多列工作台
    // 笔记 Master-Detail、英文精读左文右词典侧栏、单词本主练词+右进度词单、费曼考官主区+右参考侧栏
    // ---------------------------------------------------------------------
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1238, height: 826, deviceScaleFactor: 1, mobile: true });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await cdp.send("Page.navigate", { url });
    await sleep(380);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "home ready for v2.1 Batch 2 1238x826");

    // 1) 笔记工作区 Master-Detail：左目录 17.5rem + 右详情，点左栏切换右栏
    await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('nav[aria-label="主工作区切换"]'))`, "course c1 ready for notes master-detail");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="note-master-detail"]')) && Boolean(document.querySelector("#note-card-n1"))`, "notes master-detail rendered at 1238x826");
    await sleep(200);
    const notesMaster = await evaluate(`(() => {
      const rect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
      };
      return {
        grid: Boolean(document.querySelector('[data-testid="note-master-detail"]')),
        list: rect('[data-testid="note-master-list-column"]'),
        detail: rect('[data-testid="note-detail-column"]'),
        detailCardId: document.querySelector('[data-testid="note-detail-column"] article')?.id || "",
        listItems: document.querySelectorAll('[data-testid^="note-list-item-"]').length,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        viewportW: window.innerWidth,
      };
    })()`);
    check(
      "v2.1 Batch 2 平板横屏 1238×826 笔记工作区：lg+ Master-Detail 左右双栏并排（左目录 17.5rem / 右详情），顶对齐、无横向溢出，默认展示第 1 篇完整正文",
      notesMaster.grid && notesMaster.list && notesMaster.detail
        && notesMaster.list.width >= 260 && notesMaster.list.width <= 300
        && notesMaster.detail.left >= notesMaster.list.right - 1
        && Math.abs(notesMaster.list.top - notesMaster.detail.top) <= 4
        && notesMaster.detail.right <= notesMaster.viewportW + 1
        && notesMaster.detailCardId === "note-card-n1"
        && notesMaster.listItems >= 2 && notesMaster.docOverflow <= 1,
      JSON.stringify(notesMaster),
    );
    await evaluate(`document.querySelector('[data-testid="note-list-item-n2"]')?.click()`);
    await waitFor(`Boolean(document.querySelector("#note-card-n2")) && (document.querySelector("#note-card-n2")?.innerText || "").includes("短笔记：导数定义")`, "notes master-detail switched to n2");
    const notesSwitched = await evaluate(`(() => ({
      activeItem: document.querySelector('[data-testid="note-list-item-n2"]')?.getAttribute("data-active") || "",
      n2Visible: Boolean(document.querySelector("#note-card-n2")),
      n1GoneFromDetail: !document.querySelector("#note-card-n1"),
      detailText: (document.querySelector("#note-card-n2")?.innerText || "").slice(0, 120),
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }))()`);
    check(
      "v2.1 Batch 2 平板横屏笔记 Master-Detail：点击左栏笔记卡片高亮切换，右栏内容同步替换为目标笔记且无横向溢出",
      notesSwitched.activeItem === "true" && notesSwitched.n2Visible && notesSwitched.n1GoneFromDetail
        && notesSwitched.detailText.includes("短笔记：导数定义") && notesSwitched.docOverflow <= 1,
      JSON.stringify(notesSwitched),
    );
    await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "back home after notes master-detail check");

    // 2) 单词本中心：主练词卡 + 右侧进度 / 词单速览双栏
    await evaluate(`(() => {
      const now = new Date().toISOString();
      window.__qaState.flashcards.push(
        { id: "fc-b2-1", courseId: "c1", noteId: null, excerptId: null, frontMd: "eigenvalue", backMd: "释义：特征值\\n音标：/ˈaɪɡənˌvæljuː/\\n例句：Every square matrix has at least one complex eigenvalue.", sourceType: "manual", tags: ["vocab", "math"], state: 0, due: null, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: null, createdAt: now, updatedAt: now },
        { id: "fc-b2-2", courseId: "c1", noteId: null, excerptId: null, frontMd: "orthogonal", backMd: "释义：正交的\\n例句：Two vectors are orthogonal if their dot product is zero.", sourceType: "manual", tags: ["vocab"], state: 0, due: null, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: null, createdAt: now, updatedAt: now }
      );
      // v2.4 P2-1 回归用：3 天后才到期的词——在词库（词单速览）里，但不在今日练习队列
      window.__qaState.flashcards.push({
        id: "fc-b2-future", courseId: "c1", noteId: null, excerptId: null, frontMd: "ubiquitous", backMd: "释义：无处不在的\\n例句：Smartphones are ubiquitous in daily life.",
        sourceType: "manual", tags: ["vocab"], state: 2, due: new Date(Date.now() + 3 * 86400000).toISOString(), stability: 5, difficulty: 4, reps: 2, lapses: 0, lastReview: now, createdAt: now, updatedAt: now,
      });
    })()`);
    await evaluate(`document.querySelector('[data-testid="home-start-vocab"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="vocab-center"]')) && Boolean(document.querySelector('[data-testid="wordbook-workbench"]'))`, "vocab workbench open at 1238x826");
    await sleep(220);
    const wordbookLg = await evaluate(`(() => {
      const rect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
      };
      const side = document.querySelector('[data-testid="wordbook-side"]');
      const sideText = side?.innerText || "";
      return {
        workbench: Boolean(document.querySelector('[data-testid="wordbook-workbench"]')),
        main: rect('[data-testid="wordbook-main"]'),
        side: rect('[data-testid="wordbook-side"]'),
        practice: Boolean(document.querySelector('[data-testid="wordbook-practice"]')),
        sideHasProgress: Boolean(side?.querySelector('[data-testid="wordbook-side-progress"]')) && sideText.includes("今日背词进度") && sideText.includes("待复习") && sideText.includes("新词"),
        sideHasSearch: Boolean(side?.querySelector('[data-testid="vocab-search-input"]')),
        sideHasQuickItem: Boolean(side?.querySelector('[data-testid^="wordbook-quick-item-"]')),
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        viewportW: window.innerWidth,
      };
    })()`);
    check(
      "v2.1 Batch 2 平板横屏 1238×826 单词本中心：左主练词卡 + 右进度/待复习/新词/搜索/词单速览侧栏并排，无横向溢出",
      wordbookLg.workbench && wordbookLg.main && wordbookLg.side && wordbookLg.practice
        && wordbookLg.main.width >= 500 && wordbookLg.side.width >= 280 && wordbookLg.side.width <= 330
        && wordbookLg.side.left >= wordbookLg.main.right - 1
        && Math.abs(wordbookLg.main.top - wordbookLg.side.top) <= 4
        && wordbookLg.side.right <= wordbookLg.viewportW + 1
        && wordbookLg.sideHasProgress && wordbookLg.sideHasSearch && wordbookLg.sideHasQuickItem
        && wordbookLg.docOverflow <= 1,
      JSON.stringify(wordbookLg),
    );

    // 2b) v2.4 P2-1 回归：词单速览点到不在今日队列的词（3 天后才到期）不再死胡同
    await evaluate(`(() => {
      const pressed = [...document.querySelectorAll('button[aria-pressed="true"]')].find((b) => (b.textContent || "").includes("仅看到期"));
      pressed?.click();
    })()`);
    await sleep(150);
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="wordbook-side"] [data-testid="vocab-search-input"]');
      if (!input) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "ubiquitous");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="wordbook-quick-item-fc-b2-future"]'))`, "wordbook quick list future item");
    await evaluate(`document.querySelector('[data-testid="wordbook-quick-item-fc-b2-future"]')?.click()`);
    await sleep(220);
    const quickJump = await evaluate(`(() => {
      const main = document.querySelector('[data-testid="wordbook-main"]');
      const text = (main?.innerText || "").replace(/\\s+/g, " ");
      return {
        word: document.querySelector('[data-testid="wordbook-word"]')?.textContent?.trim() || "",
        extraHint: Boolean(document.querySelector('[data-testid="wordbook-extra-hint"]')),
        hasRatings: text.includes("不认识") && text.includes("模糊") && text.includes("认识"),
        deadEnd: text.includes("不在当前列表里"),
      };
    })()`);
    check(
      "v2.4.0 修复 P2-1 单词本词单速览跳转：点到不在今日队列的词照常显示词卡与评分按钮并标注「不在今日队列」，不再出现无按钮死胡同",
      quickJump.word === "ubiquitous" && quickJump.extraHint && quickJump.hasRatings && !quickJump.deadEnd,
      JSON.stringify(quickJump),
    );
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="wordbook-side"] [data-testid="vocab-search-input"]');
      if (!input) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      window.__qaState.flashcards = window.__qaState.flashcards.filter((c) => c.id !== "fc-b2-future");
    })()`);
    await sleep(120);

    // 3) 英文精读：左正文 + 右常驻词典侧栏（点词直接在右栏出释义，不再弹遮挡正文的浮层）
    await evaluate(`document.querySelector('[data-testid="vocab-tab-reading"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="article-reader"]')) && Boolean(document.querySelector('[data-testid="article-side-inspector"]'))`, "article side inspector rendered at 1238x826");
    await sleep(200);
    const articleLgBefore = await evaluate(`(() => {
      const rect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
      };
      const inspector = document.querySelector('[data-testid="article-side-inspector"]');
      return {
        layout: rect('[data-testid="article-reading-layout"]'),
        paragraph: rect('[data-testid="article-paragraph-0"]'),
        inspector: rect('[data-testid="article-side-inspector"]'),
        hint: inspector?.querySelector('[data-testid="article-side-hint"]')?.textContent || "",
        hasPopover: Boolean(document.querySelector('[data-testid="article-word-popover"]')),
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        viewportW: window.innerWidth,
      };
    })()`);
    check(
      "v2.1 Batch 2 平板横屏 1238×826 英文精读：左栏正文 + 右栏常驻 article-side-inspector 并排（未点词显示引导与词典入口，不弹悬浮层），无横向溢出",
      articleLgBefore.layout && articleLgBefore.paragraph && articleLgBefore.inspector
        && articleLgBefore.paragraph.right <= articleLgBefore.inspector.left + 2
        && articleLgBefore.inspector.width >= 280 && articleLgBefore.inspector.width <= 360
        && articleLgBefore.inspector.right <= articleLgBefore.viewportW + 1
        && articleLgBefore.hint.includes("点击左侧任意英文单词")
        && articleLgBefore.hasPopover === false && articleLgBefore.docOverflow <= 1,
      JSON.stringify(articleLgBefore),
    );
    await evaluate(`document.querySelector('[data-testid="article-word-curiosity"]')?.click()`);
    await waitFor(`(() => { const box = document.querySelector('[data-testid="article-side-inspector"]'); return Boolean(box) && (box.querySelector('[data-testid="article-popover-word"]')?.textContent || "").trim() === "curiosity" && Boolean(box.querySelector('[data-testid="article-popover-def-0"]')); })()`, "side inspector shows word definition at 1238x826");
    const articleLgWord = await evaluate(`(() => {
      const box = document.querySelector('[data-testid="article-side-inspector"]');
      const r = box?.getBoundingClientRect();
      return {
        word: box?.querySelector('[data-testid="article-popover-word"]')?.textContent?.trim() || "",
        def: box?.querySelector('[data-testid="article-popover-def-0"]')?.textContent || "",
        hasAddVocab: Boolean(box?.querySelector('[data-testid="article-add-vocab"]')),
        hasAiContext: Boolean(box?.querySelector('[data-testid="article-ai-context"]')),
        hasSpeak: Boolean(box?.querySelector('button[aria-label^="朗读"]')),
        noOverlayPopover: !document.querySelector('[data-testid="article-word-popover"]'),
        inspectorRight: r ? Math.round(r.right) : 0,
        viewportW: window.innerWidth,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    })()`);
    check(
      "v2.1 Batch 2 平板横屏英文精读点词：释义直接显示在右侧 article-side-inspector（单词/释义/朗读/加生词本/AI 语境详解），不出现遮挡正文的 article-word-popover，无越界溢出",
      articleLgWord.word === "curiosity" && articleLgWord.def.trim().length > 4
        && (articleLgWord.def.includes("strong desire to know") || articleLgWord.def.includes("好奇心"))
        && articleLgWord.hasAddVocab && articleLgWord.hasAiContext && articleLgWord.hasSpeak
        && articleLgWord.noOverlayPopover && articleLgWord.inspectorRight <= articleLgWord.viewportW + 1
        && articleLgWord.docOverflow <= 1,
      JSON.stringify(articleLgWord),
    );
    await evaluate(`document.querySelector('[data-testid="vocab-back-home"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "back home after article lg check");

    // 4) 费曼考官：左主对话/开考区 + 右参考侧栏（薄弱点芯片 / 上下文 / 补漏清单 / 历史）
    await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('nav[aria-label="主工作区切换"]'))`, "course c1 ready for feynman lg");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().includes("AI 助教")); tab?.click(); })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="ai-mode-feynman"]'))`, "ai panel ready for feynman lg");
    await evaluate(`document.querySelector('[data-testid="ai-mode-feynman"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="feynman-main"]')) && Boolean(document.querySelector('[data-testid="feynman-side"]'))`, "feynman two-column rendered at 1238x826");
    await sleep(220);
    const feynmanLg = await evaluate(`(() => {
      const rect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
      };
      const side = document.querySelector('[data-testid="feynman-side"]');
      const main = document.querySelector('[data-testid="feynman-main"]');
      return {
        main: rect('[data-testid="feynman-main"]'),
        side: rect('[data-testid="feynman-side"]'),
        mainHasStart: Boolean(main?.querySelector('[data-testid="feynman-start-ai"]')) && Boolean(main?.querySelector('[data-testid="feynman-start-freeweb"]')),
        sideHasContext: Boolean(side?.querySelector('[data-testid="feynman-context-box"]')) && Boolean(side?.querySelector('[data-testid="feynman-context-text"]')),
        sideHasWeak: Boolean(side?.querySelector('[data-testid="feynman-topic-chip"]')),
        sideHasHistory: Boolean(side?.querySelector('[data-testid="feynman-history"]')),
        sideWidth: rect('[data-testid="feynman-side"]')?.width || 0,
        viewportW: window.innerWidth,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    })()`);
    check(
      "v2.1 Batch 2 平板横屏 1238×826 费曼考官：左主开考/对话区 + 右 19rem 参考侧栏（薄弱点芯片 / 参考上下文 / 历史记录）并排，无横向溢出",
      feynmanLg.main && feynmanLg.side
        && feynmanLg.side.left >= feynmanLg.main.right - 1
        && Math.abs(feynmanLg.main.top - feynmanLg.side.top) <= 4
        && feynmanLg.main.width > feynmanLg.side.width && feynmanLg.side.width >= 280 && feynmanLg.side.width <= 330
        && feynmanLg.side.right <= feynmanLg.viewportW + 1
        && feynmanLg.mainHasStart && feynmanLg.sideHasContext && feynmanLg.sideHasWeak && feynmanLg.sideHasHistory
        && feynmanLg.docOverflow <= 1,
      JSON.stringify(feynmanLg),
    );

    // 5) 切回 768×1024 竖屏：上述页面自动退回单列且零横向溢出
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 768, height: 1024, deviceScaleFactor: 1, mobile: true });
    await sleep(360);
    const feynmanPortrait = await evaluate(`(() => {
      const main = document.querySelector('[data-testid="feynman-main"]')?.getBoundingClientRect();
      const side = document.querySelector('[data-testid="feynman-side"]')?.getBoundingClientRect();
      return {
        mainBottom: main ? Math.round(main.bottom) : 0,
        sideTop: side ? Math.round(side.top) : 0,
        sideWidth: side ? Math.round(side.width) : 0,
        viewportW: window.innerWidth,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    })()`);
    check(
      "v2.1 Batch 2 竖屏 768×1024 费曼考官：双栏自动回落单列（右侧栏移到主区下方、占满宽度），无横向溢出",
      feynmanPortrait.mainBottom > 0 && feynmanPortrait.sideTop >= feynmanPortrait.mainBottom - 2
        && feynmanPortrait.sideWidth >= feynmanPortrait.viewportW - 120
        && feynmanPortrait.docOverflow <= 1,
      JSON.stringify(feynmanPortrait),
    );
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="note-view-list"]')) && Boolean(document.querySelector("#note-card-n1"))`, "notes list at 768 portrait");
    await sleep(180);
    const notesPortrait = await evaluate(`(() => {
      const n1 = document.querySelector("#note-card-n1")?.getBoundingClientRect();
      const n2 = document.querySelector("#note-card-n2")?.getBoundingClientRect();
      return {
        noMasterDetail: !document.querySelector('[data-testid="note-master-detail"]'),
        bothCards: Boolean(n1) && Boolean(n2),
        stacked: Boolean(n1 && n2) && n2.top >= n1.bottom - 2,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    })()`);
    check(
      "v2.1 Batch 2 竖屏 768×1024 笔记工作区：Master-Detail 关闭，退回单列卡片流（n1/n2 上下堆叠），无横向溢出",
      notesPortrait.noMasterDetail && notesPortrait.bothCards && notesPortrait.stacked && notesPortrait.docOverflow <= 1,
      JSON.stringify(notesPortrait),
    );
    await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "back home for portrait fallback checks");
    await evaluate(`document.querySelector('[data-testid="home-start-vocab"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="vocab-center"]')) && Boolean(document.querySelector('[data-testid="wordbook-practice"]'))`, "vocab center at 768 portrait");
    await sleep(180);
    const wordbookPortrait = await evaluate(`(() => ({
      noWorkbench: !document.querySelector('[data-testid="wordbook-workbench"]'),
      practice: Boolean(document.querySelector('[data-testid="wordbook-practice"]')),
      search: Boolean(document.querySelector('[data-testid="vocab-search-input"]')),
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }))()`);
    check(
      "v2.1 Batch 2 竖屏 768×1024 单词本中心：关闭横屏双栏工作台，退回单列练词台 + 下方搜索词单，无横向溢出",
      wordbookPortrait.noWorkbench && wordbookPortrait.practice && wordbookPortrait.search && wordbookPortrait.docOverflow <= 1,
      JSON.stringify(wordbookPortrait),
    );
    await evaluate(`document.querySelector('[data-testid="vocab-tab-reading"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="article-reader"]'))`, "article reader at 768 portrait");
    await sleep(180);
    await evaluate(`document.querySelector('[data-testid="article-word-curiosity"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="article-word-popover"]'))`, "article popover restored at 768 portrait");
    const articlePortrait = await evaluate(`(() => {
      const pop = document.querySelector('[data-testid="article-word-popover"]');
      const pr = pop?.getBoundingClientRect();
      return {
        noSideInspector: !document.querySelector('[data-testid="article-side-inspector"]'),
        popover: Boolean(pop),
        popoverVisible: Boolean(pr && pr.width > 0 && pr.height > 0 && getComputedStyle(pop).display !== "none"),
        popoverWord: pop?.querySelector('[data-testid="article-popover-word"]')?.textContent?.trim() || "",
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    })()`);
    check(
      "v2.1 Batch 2 竖屏 768×1024 英文精读：常驻侧栏关闭，点词恢复原 article-word-popover 悬浮查词层且无横向溢出",
      articlePortrait.noSideInspector && articlePortrait.popover && articlePortrait.popoverVisible
        && articlePortrait.popoverWord === "curiosity" && articlePortrait.docOverflow <= 1,
      JSON.stringify(articlePortrait),
    );
    await evaluate(`document.querySelector('[data-testid="vocab-back-home"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="home-page"]'))`, "back home after Batch 2 portrait fallback checks");

    await sleep(220);
}
