import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  DIST,
  VIEWPORT,
  connectCdp,
  findBrowser,
  freePort,
  sleep,
  startStaticServer,
  waitForHttp,
} from "./smoke/cdp.mjs";
import { MOCK_BACKEND } from "./smoke/mockBackend.mjs";
import { runV12ToV20Smoke } from "./smoke/v12_v20.mjs";
import { runV23PhoneSmoke } from "./smoke/v23_phone.mjs";
import { runV24AndroidBackupSmoke } from "./smoke/v24_android_backup.mjs";
import { runV25ModesSmoke } from "./smoke/v25_modes.mjs";

const results = [];

function check(name, condition, detail = "") {
  if (condition) {
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } else {
    results.push({ name, ok: false, detail });
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function run() {
  if (!fs.existsSync(path.join(DIST, "index.html"))) {
    throw new Error("dist/index.html not found — run `npm run build` first.");
  }
  const browserPath = findBrowser();
  const { server, url } = await startStaticServer();
  const debugPort = await freePort();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "nf-qa-"));
  const browser = spawn(
    browserPath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--hide-scrollbars",
      "--mute-audio",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let cdp;
  try {
    await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`);
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === "page");
    if (!pageTarget) throw new Error("No page target in headless browser");
    cdp = await connectCdp(pageTarget.webSocketDebuggerUrl);

    const evaluate = async (expression) => {
      const res = await cdp.send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      }
      return res.result?.value;
    };
    const waitFor = async (expression, label, timeoutMs = 6000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (await evaluate(`Boolean(${expression})`)) return;
        await sleep(80);
      }
      const diag = await evaluate(`JSON.stringify({
        text: (document.body?.innerText || "").replace(/\\s+/g, " ").slice(0, 400),
        errors: (window.__qaErrors || []).slice(-5),
      })`).catch(() => "");
      throw new Error(`Timed out waiting for: ${label} | ${diag}`);
    };
    // v1.5 三层导航：进入 course 工作区后切到「全部课程」范围，保持既有跨课程测试数据口径。
    const selectAllCourses = async (label) => {
      if (!(await evaluate(`Boolean(document.querySelector("aside"))`))) {
        await evaluate(`document.querySelector('[data-testid="sidebar-toggle"]')?.click()`);
        await waitFor(`document.querySelector("aside")`, `${label}: sidebar open`);
      }
      await evaluate(`(() => {
        const btn = [...document.querySelectorAll("aside button")].find((b) => (b.textContent || "").includes("全部课程"));
        btn?.click();
      })()`);
      await sleep(180);
      if (await evaluate(`Boolean(document.querySelector('[data-testid="sidebar-backdrop"]'))`)) {
        await evaluate(`document.querySelector('[data-testid="sidebar-backdrop"]')?.click()`);
        await waitFor(`!document.querySelector('[data-testid="sidebar-backdrop"]')`, `${label}: sidebar closed`);
      }
    };
    const enterCourseAll = async (label) => {
      await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
      await waitFor(`document.querySelector('nav[aria-label="主工作区切换"]')`, `${label}: course nav`);
      await selectAllCourses(label);
    };

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: MOCK_BACKEND });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: VIEWPORT.width,
      height: VIEWPORT.height,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await cdp.send("Page.navigate", { url });
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "home page to render");
    const homeBoot = await evaluate(`({
      timetableCard: Boolean(document.querySelector('[data-testid="home-timetable-card"]')),
      courseSpace: Boolean(document.querySelector('[data-testid="home-course-space"]')),
      wordbook: Boolean(document.querySelector('[data-testid="home-wordbook"]')),
      text: (document.querySelector('[data-testid="home-page"]')?.innerText || "").replace(/\\s+/g, " ").slice(0, 160),
    })`);
    check(
      "v1.4 默认首屏为首页：今日课表 / 课程空间快捷选课 / 单词书入口",
      homeBoot.timetableCard && homeBoot.courseSpace && homeBoot.wordbook,
      JSON.stringify(homeBoot),
    );
    const homeChrome = await evaluate(`({
      hasNav: Boolean(document.querySelector('nav[aria-label="主工作区切换"]')),
      sidebarToggle: Boolean(document.querySelector('[data-testid="sidebar-toggle"]')),
      logo: (document.querySelector("header")?.innerText || "").includes("NoteForge"),
      theme: Boolean(document.querySelector('[data-testid="theme-toggle"]')),
      search: Boolean(document.querySelector('button[aria-label="快速检索笔记"]')),
      timetable: Boolean(document.querySelector('[data-testid="timetable-open-btn"]')),
      settings: Boolean(document.querySelector('button[aria-label="设置"]')),
    })`);
    check(
      "v1.5 三层导航 · home 干净首页：顶栏仅保留 Logo + 全局工具，隐藏 4 个课程 Tab 与课程侧栏开关",
      !homeChrome.hasNav && !homeChrome.sidebarToggle && homeChrome.logo && homeChrome.theme
        && homeChrome.search && homeChrome.timetable && homeChrome.settings,
      JSON.stringify(homeChrome),
    );
    const homeCompactTopbar = await evaluate(`(() => {
      const header = document.querySelector("header");
      const visible = (el) => {
        if (!el) return false;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const buttons = [...header.querySelectorAll("button")].filter(visible);
      return {
        moreVisible: visible(document.querySelector('[data-testid="topbar-more"]')),
        searchVisible: buttons.some((b) => b.getAttribute("aria-label") === "快速检索笔记"),
        visibleLabels: buttons.map((b) => (b.getAttribute("aria-label") || b.textContent || "").replace(/\\s+/g, " ").trim()),
        overflow: Math.max(document.documentElement.scrollWidth - window.innerWidth, document.body.scrollWidth - window.innerWidth),
      };
    })()`);
    check(
      "v1.3 顶栏瘦身 · 平板/窄屏只露出 检索 + 更多，顶栏不溢出",
      homeCompactTopbar.moreVisible && homeCompactTopbar.searchVisible
        && homeCompactTopbar.visibleLabels.length === 2
        && homeCompactTopbar.overflow <= 1,
      JSON.stringify(homeCompactTopbar),
    );
    await evaluate(`document.querySelector('[data-testid="topbar-more"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="topbar-more-menu"]')`, "home topbar more menu");
    const homeMoreMenu = await evaluate(`(() => {
      const menu = document.querySelector('[data-testid="topbar-more-menu"]');
      const items = [...(menu?.querySelectorAll("button") || [])];
      return {
        count: items.length,
        web: Boolean(menu?.querySelector('[data-testid="topbar-more-web"]')),
        timetable: Boolean(menu?.querySelector('[data-testid="timetable-open-btn"]')),
        harness: Boolean(menu?.querySelector('[data-testid="harness-open-btn"]')),
        harnessBadge: menu?.querySelector('[data-testid="harness-badge"]')?.textContent?.trim() || "",
        theme: Boolean(menu?.querySelector('[data-testid="theme-toggle"]')),
        settings: items.some((b) => b.getAttribute("aria-label") === "设置"),
        text: (menu?.innerText || "").replace(/\\s+/g, " ").trim(),
      };
    })()`);
    check(
      "v1.3 顶栏更多菜单（home）：收纳 学习 Web / 课表 / Harness 队列（带徽章，不只在课程内才能管理）/ 深色浅色模式 / 设置",
      homeMoreMenu.count === 5 && homeMoreMenu.web && homeMoreMenu.harness && homeMoreMenu.harnessBadge === "1"
        && homeMoreMenu.timetable && homeMoreMenu.theme && homeMoreMenu.settings,
      JSON.stringify(homeMoreMenu),
    );
    await evaluate(`document.querySelector('[data-testid="topbar-more"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="topbar-more-menu"]')`, "home topbar more menu closed");

    // v1.1.1 首屏新手引导：仅首次启动展示，4 步可前进 / 后退 / 跳步，随时可跳过。
    await waitFor(`document.querySelector('[data-testid="onboarding-modal"]')`, "first-run onboarding");
    const onboardingStep1 = await evaluate(`(() => {
      const m = document.querySelector('[data-testid="onboarding-modal"]');
      const norm = (v) => (v || "").replace(/\\s+/g, " ").trim();
      return {
        isDialog: m?.getAttribute("role") === "dialog" && m?.getAttribute("aria-modal") === "true",
        indicator: norm(m?.querySelector('[data-testid="onboarding-step-indicator"]')?.innerText),
        title: norm(m?.querySelector('[data-testid="onboarding-title"]')?.innerText),
        hasSkip: Boolean(m?.querySelector('[data-testid="onboarding-skip"]')),
        hasNext: Boolean(m?.querySelector('[data-testid="onboarding-next"]')),
        hasPrev: Boolean(m?.querySelector('[data-testid="onboarding-prev"]')),
        dots: m?.querySelectorAll('[data-testid^="onboarding-dot-"]').length || 0,
        fontSmall: (() => {
          const r = m?.querySelector('[data-testid="onboarding-step-indicator"]');
          return r ? parseFloat(getComputedStyle(r).fontSize) : 0;
        })(),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-next"]')?.click()`);
    await sleep(120);
    const onboardingStep2 = await evaluate(`(() => {
      const m = document.querySelector('[data-testid="onboarding-modal"]');
      const norm = (v) => (v || "").replace(/\\s+/g, " ").trim();
      return {
        indicator: norm(m?.querySelector('[data-testid="onboarding-step-indicator"]')?.innerText),
        title: norm(m?.querySelector('[data-testid="onboarding-title"]')?.innerText),
        hasPrev: Boolean(m?.querySelector('[data-testid="onboarding-prev"]')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-prev"]')?.click()`);
    await sleep(120);
    const onboardingBackTitle = await evaluate(`(document.querySelector('[data-testid="onboarding-title"]')?.innerText || "").replace(/\\s+/g, " ").trim()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-dot-3"]')?.click()`);
    await sleep(120);
    const onboardingLast = await evaluate(`(() => {
      const m = document.querySelector('[data-testid="onboarding-modal"]');
      const norm = (v) => (v || "").replace(/\\s+/g, " ").trim();
      return {
        indicator: norm(m?.querySelector('[data-testid="onboarding-step-indicator"]')?.innerText),
        title: norm(m?.querySelector('[data-testid="onboarding-title"]')?.innerText),
        nextText: norm(m?.querySelector('[data-testid="onboarding-next"]')?.innerText),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-skip"]')?.click()`);
    await sleep(180);
    const onboardingClosed = await evaluate(`({
      gone: !document.querySelector('[data-testid="onboarding-modal"]'),
      stored: localStorage.getItem("noteforge:onboarding:v1"),
    })`);
    check(
      "v1.1.1 首屏新手引导：首次启动展示 4 步卡片（30 秒拍题结果 → 划词截图手写 → 闪卡 FSRS → AI 助教三选一），可前进/后退/跳步/跳过",
      onboardingStep1.isDialog && onboardingStep1.indicator === "第 1 / 4 步"
        && onboardingStep1.title === "30 秒上手：手机一拍，变成带原题跳链的错题与闪卡" && onboardingStep1.hasSkip && onboardingStep1.hasNext
        && !onboardingStep1.hasPrev && onboardingStep1.dots === 4 && onboardingStep1.fontSmall >= 12
        && onboardingStep2.indicator === "第 2 / 4 步" && onboardingStep2.title === "读 PDF、划词、手写与截图记笔记" && onboardingStep2.hasPrev
        && onboardingBackTitle === onboardingStep1.title
        && onboardingLast.indicator === "第 4 / 4 步" && onboardingLast.title === "0 API 费也能用的 AI 助教（三种上手方式任选其一）" && onboardingLast.nextText === "开始使用"
        && onboardingClosed.gone && onboardingClosed.stored === "1",
      JSON.stringify({ onboardingStep1, onboardingStep2, onboardingBackTitle, onboardingLast, onboardingClosed }),
    );

    // v1.3 首页学习驾驶舱：今日行动流 + 专注计时器 + 本周学习统计
    const homeCockpit = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="home-focus-card"]');
      const flow = document.querySelector('[data-testid="home-action-flow"]');
      return {
        flow: Boolean(flow),
        flowItems: flow ? flow.querySelectorAll('[data-testid^="home-action-go-"]').length : 0,
        flowText: (flow?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 160),
        focusCard: Boolean(card),
        clock: document.querySelector('[data-testid="focus-clock"]')?.textContent?.trim() || "",
        start: Boolean(document.querySelector('[data-testid="focus-start"]')),
        modePomodoro: Boolean(document.querySelector('[data-testid="focus-mode-pomodoro"]')),
        modeStopwatch: Boolean(document.querySelector('[data-testid="focus-mode-stopwatch"]')),
        preset25: Boolean(document.querySelector('[data-testid="focus-preset-25"]')),
        courseSelect: Boolean(document.querySelector('[data-testid="focus-course-select"]')),
        todayTotal: document.querySelector('[data-testid="focus-today-total"]')?.textContent?.trim() || "",
        weekTotal: document.querySelector('[data-testid="focus-week-total"]')?.textContent?.trim() || "",
      };
    })()`);
    check(
      "v1.3 首页学习驾驶舱：今日行动流（DDL / 到期复习）+ 专注计时器（番茄钟/正计时/课程绑定）+ 本周统计",
      homeCockpit.flow && homeCockpit.flowItems >= 2 && homeCockpit.flowText.includes("DDL")
        && homeCockpit.focusCard && homeCockpit.clock === "25:00" && homeCockpit.start
        && homeCockpit.modePomodoro && homeCockpit.modeStopwatch && homeCockpit.preset25
        && homeCockpit.courseSelect && homeCockpit.todayTotal === "0m" && homeCockpit.weekTotal === "0m",
      JSON.stringify(homeCockpit),
    );
    await evaluate(`document.querySelector('[data-testid="focus-mode-stopwatch"]')?.click()`);
    await evaluate(`document.querySelector('[data-testid="focus-start"]')?.click()`);
    await sleep(1250);
    const focusRunning = await evaluate(`(() => ({
      clock: document.querySelector('[data-testid="focus-clock"]')?.textContent?.trim() || "",
      pause: Boolean(document.querySelector('[data-testid="focus-pause"]')),
      runningText: (document.querySelector('[data-testid="home-focus-card"]')?.innerText || "").includes("专注中"),
      modePressed: document.querySelector('[data-testid="focus-mode-stopwatch"]')?.getAttribute("aria-pressed") || "",
    }))()`);
    await evaluate(`document.querySelector('[data-testid="focus-pause"]')?.click()`);
    await sleep(120);
    const focusPaused = await evaluate(`(() => ({
      resume: Boolean(document.querySelector('[data-testid="focus-resume"]')),
      pausedText: (document.querySelector('[data-testid="home-focus-card"]')?.innerText || "").includes("已暂停"),
      saveEarly: Boolean(document.querySelector('[data-testid="focus-save-early"]')),
      finish: Boolean(document.querySelector('[data-testid="focus-finish"]')),
    }))()`);
    await evaluate(`document.querySelector('[data-testid="focus-finish"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="focus-start"]')`, "focus timer reset after finish");
    check(
      "v1.3 专注计时器交互：正计时开始 / 暂停 / 结束，运行期间大号计时醒目显示",
      focusRunning.pause && focusRunning.runningText && focusRunning.modePressed === "true"
        && focusRunning.clock !== "00:00"
        && focusPaused.resume && focusPaused.pausedText && focusPaused.saveEarly && focusPaused.finish,
      JSON.stringify({ focusRunning, focusPaused }),
    );

    // 状态锁：番茄钟在切到课程视图后继续走，全局浮窗实时走秒，可一键回首页且仍专注中
    await evaluate(`document.querySelector('[data-testid="focus-mode-pomodoro"]')?.click()`);
    await evaluate(`document.querySelector('[data-testid="focus-start"]')?.click()`);
    await sleep(1250);
    await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
    await waitFor(`document.querySelector('nav[aria-label="主工作区切换"]')`, "course workspace nav to render");
    const focusDockCourse = await evaluate(`(() => ({
      dock: Boolean(document.querySelector('[data-testid="focus-dock"]')),
      clock: document.querySelector('[data-testid="focus-dock-clock"]')?.textContent?.trim() || "",
      text: (document.querySelector('[data-testid="focus-dock"]')?.innerText || "").replace(/\\s+/g, " ").trim(),
    }))()`);
    await sleep(1100);
    const focusDockTicked = await evaluate(
      `document.querySelector('[data-testid="focus-dock-clock"]')?.textContent?.trim() || ""`,
    );
    await evaluate(`document.querySelector('[data-testid="focus-dock-home"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="home-focus-card"]')`, "back to home focus card");
    const focusAfterReturn = await evaluate(`(() => ({
      running: Boolean(document.querySelector('[data-testid="focus-pause"]')),
      clock: document.querySelector('[data-testid="focus-clock"]')?.textContent?.trim() || "",
      runningText: (document.querySelector('[data-testid="home-focus-card"]')?.innerText || "").includes("专注中"),
    }))()`);
    check(
      "v1.3 专注计时状态锁：切到课程视图番茄钟不中断（浮窗继续走秒），回首页仍是专注中",
      focusDockCourse.dock && focusDockCourse.clock !== "" && focusDockCourse.clock !== "25:00"
        && focusDockCourse.text.includes("专注中")
        && focusDockTicked !== focusDockCourse.clock
        && focusAfterReturn.running && focusAfterReturn.runningText
        && focusAfterReturn.clock !== "25:00",
      JSON.stringify({ focusDockCourse, focusDockTicked, focusAfterReturn }),
    );
    await evaluate(`document.querySelector('[data-testid="focus-finish"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="focus-start"]')`, "focus timer reset after state-lock check");

    // 1. 从首页点课程卡片进入 course 工作区，再切到笔记验证列表与三层导航。
    await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
    await waitFor(`document.querySelector('nav[aria-label="主工作区切换"]')`, "course workspace nav to render");
    const courseChrome = await evaluate(`({
      backHome: Boolean(document.querySelector('[data-testid="course-back-home"]')),
      sidebarToggle: Boolean(document.querySelector('[data-testid="sidebar-toggle"]')),
      courseName: document.querySelector('[data-testid="topbar-course-name"]')?.textContent?.trim() || "",
      tabs: [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].map((b) => b.textContent.trim().split(" (")[0]),
      split: Boolean(document.querySelector('button[aria-label="分屏"], button[aria-label="退出分屏"]')),
    })`);
    check(
      "v1.5 / v1.3 三层导航 · course 课程工作区：← 首页 + 课程名下拉胶囊（合并课程侧栏开关），中间 4 个课程 Tab（阅读精简）",
      courseChrome.backHome && courseChrome.sidebarToggle && courseChrome.courseName === "高等数学"
        && courseChrome.tabs.join("|") === "笔记|阅读|闪卡|AI 助教" && courseChrome.split,
      JSON.stringify(courseChrome),
    );
    await evaluate(`document.querySelector('[data-testid="topbar-more"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="topbar-more-menu"]')`, "course topbar more menu");
    const courseMoreMenu = await evaluate(`(() => {
      const menu = document.querySelector('[data-testid="topbar-more-menu"]');
      const items = [...(menu?.querySelectorAll("button") || [])];
      return {
        count: items.length,
        split: Boolean(menu?.querySelector('[data-testid="topbar-more-split"]')),
        timetable: Boolean(menu?.querySelector('[data-testid="timetable-open-btn"]')),
        harness: Boolean(menu?.querySelector('[data-testid="harness-open-btn"]')),
        harnessBadge: menu?.querySelector('[data-testid="harness-badge"]')?.textContent?.trim() || "",
        theme: Boolean(menu?.querySelector('[data-testid="theme-toggle"]')),
        settings: items.some((b) => b.getAttribute("aria-label") === "设置"),
      };
    })()`);
    check(
      "v1.3 顶栏更多菜单（course）：收纳 分屏 / 课表 / Harness 队列（带徽章）/ 主题 / 设置",
      courseMoreMenu.count === 5 && courseMoreMenu.split && courseMoreMenu.timetable
        && courseMoreMenu.harness && courseMoreMenu.harnessBadge === "1"
        && courseMoreMenu.theme && courseMoreMenu.settings,
      JSON.stringify(courseMoreMenu),
    );
    await evaluate(`document.querySelector('[data-testid="topbar-more"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="topbar-more-menu"]')`, "course topbar more menu closed");
    await selectAllCourses("boot");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(
      `document.body && document.body.innerText.includes("长笔记：泰勒公式")`,
      "notes list to render",
    );
    const boot = await evaluate(`({
      coarse: matchMedia("(pointer: coarse)").matches,
      hasLong: document.body.innerText.includes("长笔记：泰勒公式"),
      hasShort: document.body.innerText.includes("短笔记：导数定义"),
      errors: window.__qaErrors.slice(),
      called: Array.from(new Set(window.__qaCalls)),
    })`);
    check("1. 启动加载笔记列表且无运行时报错", boot.hasLong && boot.hasShort && boot.errors.length === 0 && boot.coarse, JSON.stringify(boot));

    // 1b. P1-2（第③条）: 首页「今日」反馈条 — 今天到期 / 今日已复习 / 连续天数 /
    // 最弱课程，纯前端聚合 FSRS 字段；点按钮直达沉浸复习，评一张后回首页数字即时更新。
    await waitFor(`document.querySelector('[data-testid="today-due"]')`, "today bar");
    const todayBar = await evaluate(`(() => {
      const bar = document.querySelector('[data-testid="today-bar"]');
      const text = (id) => (bar?.querySelector('[data-testid="' + id + '"]')?.innerText || "").replace(/\\s+/g, " ").trim();
      return {
        due: text("today-due"),
        reviewed: text("today-reviewed"),
        streak: text("today-streak"),
        weakest: text("today-weakest"),
        cta: (bar?.querySelector('[data-testid="today-start-review"]')?.innerText || "").replace(/\\s+/g, " ").trim(),
        goal: text("today-goal"),
        progress: Number(bar?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow") ?? -1),
      };
    })()`);
    check(
      "1b-1. 首页「今日」条：今天到期 5 张 · 今日已复习 1 张 · 连续 3 天 · 高等数学最弱，按钮直达复习",
      todayBar.due.includes("今天到期 5 张") && todayBar.reviewed.includes("今日已复习 1 张")
        && todayBar.streak.includes("连续 3 天") && todayBar.weakest.includes("高等数学 最弱")
        && todayBar.cta.includes("复习今日 5 张")
        && todayBar.goal.includes("今日计划 6 张") && todayBar.goal.includes("已完成 1 张")
        && todayBar.progress === 17,
      JSON.stringify(todayBar),
    );
    await waitFor(`document.querySelector('[data-testid="today-heatmap"]')`, "today heatmap");
    const heat = await evaluate(`(() => {
      const el = document.querySelector('[data-testid="today-heatmap"]');
      return { text: (el?.innerText || "").replace(/\\s+/g, " ").trim(), cells: el ? el.querySelectorAll('[role="img"] > span').length : 0 };
    })()`);
    check(
      "1b-4. 今日条「近 4 周」热力图：28 格 + 汇总（28 天复习 14 张 · 良好率 71%）",
      heat.cells === 28 && heat.text.includes("28 天复习 14 张") && heat.text.includes("良好率 71%"),
      JSON.stringify(heat),
    );
    await evaluate(`document.querySelector('[data-testid="today-start-review"]')?.click()`);
    await waitFor(`document.querySelector('[aria-label="沉浸复习"]')`, "immersive review from today bar");
    const immersive = await evaluate(`(() => {
      const dlg = document.querySelector('[aria-label="沉浸复习"]');
      return { text: (dlg?.innerText || "").replace(/\\s+/g, " ").slice(0, 90), hasFive: /第 1 \\/ 5 张/.test(dlg?.innerText || "") };
    })()`);
    check(
      "1b-2. 点「复习今日 5 张」切到闪卡页并直接进入沉浸复习队列（第 1 / 5 张）",
      immersive.hasFive,
      JSON.stringify(immersive),
    );
    // 显示答案 → 评「良好」→ 退出沉浸复习 → 回笔记首页，今日条应即时更新。
    await evaluate(`(() => { const b = [...document.querySelectorAll('[aria-label="沉浸复习"] button')].find((x) => x.innerText.includes("显示答案")); b?.click(); })()`);
    await sleep(180);
    await evaluate(`(() => { const b = [...document.querySelectorAll('[aria-label="沉浸复习"] button')].find((x) => x.innerText.includes("良好")); b?.click(); })()`);
    await sleep(400);
    await evaluate(`(() => { const b = [...document.querySelectorAll('[aria-label="沉浸复习"] button')].find((x) => x.innerText.includes("退出沉浸复习")); b?.click(); })()`);
    await sleep(250);
    await evaluate(`(() => { const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="today-bar"]')`, "today bar after review");
    await waitFor(`document.querySelector("#note-card-n1")`, "notes list after returning home");
    await sleep(450);
    const todayAfter = await evaluate(`(() => {
      const bar = document.querySelector('[data-testid="today-bar"]');
      const text = (id) => (bar?.querySelector('[data-testid="' + id + '"]')?.innerText || "").replace(/\\s+/g, " ").trim();
      return {
        due: text("today-due"),
        reviewed: text("today-reviewed"),
        cta: (bar?.querySelector('[data-testid="today-start-review"]')?.innerText || "").replace(/\\s+/g, " ").trim(),
        goal: text("today-goal"),
        progress: Number(bar?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow") ?? -1),
      };
    })()`);
    check(
      "1b-3. 复习 1 张后回首页：今日已复习 2 张、今天到期 4 张，计划 6 张进度 33%（不再提前 100%）",
      todayAfter.reviewed.includes("今日已复习 2 张") && todayAfter.due.includes("今天到期 4 张") && todayAfter.cta.includes("复习今日 4 张")
        && todayAfter.goal.includes("今日计划 6 张") && todayAfter.goal.includes("已完成 2 张")
        && todayAfter.progress === 33,
      JSON.stringify(todayAfter),
    );

    // 2. NF-019: "展开全文" only appears for the note whose preview truly overflows.
    const expandBefore = await evaluate(`(() => {
      const btns = [...document.querySelectorAll("button")].filter((b) => b.textContent.trim() === "展开全文");
      const shortCard = document.querySelector("#note-card-n2");
      const longCard = document.querySelector("#note-card-n1");
      return {
        count: btns.length,
        longHasButton: longCard ? longCard.innerText.includes("展开全文") : null,
        shortHasButton: shortCard ? shortCard.innerText.includes("展开全文") : null,
      };
    })()`);
    check(
      "2a. 展开全文仅出现在真正溢出的长笔记（1/2）",
      expandBefore.count === 1 && expandBefore.shortHasButton === false && expandBefore.longHasButton === true,
      JSON.stringify(expandBefore),
    );
    const expanded = await evaluate(`(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "展开全文");
      if (!btn) return { ok: false, reason: "button missing" };
      btn.click();
      return { ok: true };
    })()`);
    await sleep(120);
    const expandAfter = await evaluate(`(() => {
      const collapse = [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "收起全文");
      const card = document.querySelector("#note-card-n1");
      const full = card ? card.innerText.includes("易错点：把等价无穷小替换") : false;
      return { collapse, full };
    })()`);
    check("2b. 点击展开后显示全文并提供收起全文", expanded.ok && expandAfter.collapse && expandAfter.full, JSON.stringify({ expanded, expandAfter }));

    // 2b2. PC 截图记笔记插入的 noteforge-clip:// 图片在 Markdown 中可正常加载。
    await waitFor(`document.querySelector('#note-card-n1 img[alt="插图"]')`, "clip image in expanded note", 4000);
    const clipRender = await evaluate(`(() => {
      const img = document.querySelector('#note-card-n1 img[alt="插图"]');
      return { hasImg: Boolean(img), loaded: Boolean(img && img.complete && img.naturalWidth > 0), called: window.__qaCalls.includes("read_clip_image") };
    })()`);
    check("2b2. 截图记笔记的图片在 Markdown 笔记中渲染", clipRender.hasImg && clipRender.loaded && clipRender.called, JSON.stringify(clipRender));

    // 2c. v0.2.0: version history opens from the note card, shows a diff and asks to confirm restore.
    await evaluate(`(() => {
      const btn = document.querySelector('[aria-label="版本历史 长笔记：泰勒公式"]');
      btn?.click();
    })()`);
    await waitFor(`document.querySelector('[role="dialog"][aria-label="版本历史 长笔记：泰勒公式"]')`, "history modal");
    await sleep(150);
    const historyUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-label="版本历史 长笔记：泰勒公式"]');
      const text = dialog ? dialog.innerText : "";
      const hasOldLine = text.includes("旧版正文");
      const diffAdded = [...dialog.querySelectorAll("pre div")].some((el) => el.textContent.includes("旧版正文") && el.textContent.trim().startsWith("+"));
      const restoreBtn = [...dialog.querySelectorAll("button")].find((b) => b.textContent.trim() === "恢复此版本");
      restoreBtn?.click();
      return { hasOldLine, diffAdded, hadRestoreBtn: Boolean(restoreBtn) };
    })()`);
    await sleep(100);
    const historyConfirm = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-label="版本历史 长笔记：泰勒公式"]');
      const confirmBtn = dialog ? [...dialog.querySelectorAll("button")].find((b) => b.textContent.includes("确认恢复")) : null;
      const closeBtn = dialog ? [...dialog.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "关闭版本历史") : null;
      const hasConfirm = Boolean(confirmBtn);
      closeBtn?.click();
      return { hasConfirm };
    })()`);
    await sleep(120);
    check(
      "2c. 版本历史弹窗：展示与当前版本的差异，恢复需二次确认",
      historyUi.hasOldLine && historyUi.diffAdded && historyUi.hadRestoreBtn && historyConfirm.hasConfirm,
      JSON.stringify({ historyUi, historyConfirm }),
    );

    // 3. NF-023 + P0-2: entry renamed to 设置, modal title is 设置, grouped into
    // 4 tabs (同步 / 备份与导出 / 数据与回收站 / 诊断); diagnostics button is
    // visible on its group's first screen, outside any <details>.
    await evaluate(`(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置"));
      btn?.click();
    })()`);
    await waitFor(`document.querySelector('[role="dialog"][aria-modal="true"]')`, "tools modal");
    const settingsUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const entry = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置"));
      const h2 = dialog?.querySelector("h2")?.textContent.trim() || "";
      const labels = ["sync", "backup", "data", "preferences", "diagnostics"].map((id) => dialog?.querySelector('[data-testid="settings-tab-' + id + '"] span')?.textContent.trim() || "");
      const visiblePanels = [...(dialog?.querySelectorAll('[role="tabpanel"]') || [])].filter((p) => p.getBoundingClientRect().height > 0).map((p) => p.id);
      const bodyText = dialog?.innerText || "";
      return {
        h2,
        entryText: entry ? entry.innerText.trim() : "",
        entryAria: entry ? entry.getAttribute("aria-label") : "",
        labels,
        visiblePanels,
        hasOldTitle: bodyText.includes("数据同步、备份与存储诊断"),
        hasOldEntry: bodyText.includes("备份与迁移"),
      };
    })()`);
    check(
      "3a-1. 入口与弹窗都叫「设置」，按 同步 / 备份与导出 / 数据与回收站 / 偏好 / 诊断 五个分组展示，同时只显示一组",
      settingsUi.h2 === "设置" && settingsUi.entryText === "设置" && settingsUi.entryAria === "设置"
        && JSON.stringify(settingsUi.labels) === JSON.stringify(["同步", "备份与导出", "数据与回收站", "偏好", "诊断"])
        && settingsUi.visiblePanels.length === 1 && settingsUi.visiblePanels[0] === "settings-panel-sync"
        && !settingsUi.hasOldTitle && !settingsUi.hasOldEntry,
      JSON.stringify(settingsUi),
    );

    const firstScreen = {};
    const groups = [
      ["sync", "sync", '[data-testid="lan-start-button"]'],
      ["backup", "backup", null],
      ["data", "data", null],
      ["preferences", "preferences", null],
      ["diagnostics", "diagnostics", null],
    ];
    for (const [id] of groups) {
      await evaluate(`document.querySelector('[data-testid="settings-tab-${id}"]')?.click()`);
      await sleep(150);
      firstScreen[id] = await evaluate(`(() => {
        const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
        const panel = dialog?.querySelector('#settings-panel-${id}');
        if (!panel) return { visible: false, reason: "missing panel" };
        const pr = panel.getBoundingClientRect();
        let target = null;
        if ("${id}" === "sync") target = panel.querySelector('[data-testid="lan-start-button"]');
        else if ("${id}" === "backup") target = [...panel.querySelectorAll("button")].find((b) => b.textContent.trim() === "完整备份");
        else if ("${id}" === "data") target = [...panel.querySelectorAll("li")].find((li) => li.innerText.includes("回收站里的旧笔记"));
        else if ("${id}" === "preferences") target = panel.querySelector('[data-testid="theme-mode-light"]');
        else target = [...panel.querySelectorAll("button")].find((b) => b.textContent.trim() === "复制诊断信息");
        if (!target) return { visible: false, reason: "missing target" };
        const r = target.getBoundingClientRect();
        return { visible: r.height > 0 && r.top >= pr.top - 1 && r.bottom <= pr.bottom + 1, top: Math.round(r.top), bottom: Math.round(r.bottom), panelBottom: Math.round(pr.bottom) };
      })()`);
    }
    check(
      "3a-2. 五个分组首屏都能直接看到主操作（开启同步 / 完整备份 / 回收站条目 / 主题选项 / 复制诊断信息），无需滚动",
      Object.values(firstScreen).every((item) => item.visible),
      JSON.stringify(firstScreen),
    );

    const usagePanel = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const panel = dialog?.querySelector('#settings-panel-diagnostics');
      const card = panel?.querySelector('[data-testid="usage-counters"]');
      return { exists: Boolean(card), text: card ? card.innerText.replace(/\\s+/g, " ").trim().slice(0, 120) : "" };
    })()`);
    check(
      "3a-2b. 诊断分组内有「本地使用计数」卡片（只存本机、可清空）",
      usagePanel.exists && /本地使用计数/.test(usagePanel.text),
      JSON.stringify(usagePanel),
    );

    const modalInfo = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const overlay = dialog;
      const h2 = dialog.querySelector("h2");
      const sub = h2 && h2.parentElement ? h2.parentElement.querySelector("p")?.textContent || "" : "";
      const copyBtn = [...dialog.querySelectorAll("button")].find((b) => b.textContent.trim() === "复制诊断信息");
      const visible = copyBtn ? copyBtn.getBoundingClientRect().height > 0 && getComputedStyle(copyBtn).visibility !== "hidden" : false;
      const insideDetails = copyBtn ? Boolean(copyBtn.closest("details")) : null;
      copyBtn?.click();
      return { sub, visible, insideDetails, overlayZ: getComputedStyle(overlay).zIndex };
    })()`);
    await sleep(350);
    const diagFeedback = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      return dialog ? /已复制诊断信息|复制失败/.test(dialog.innerText) : false;
    })()`);
    check(
      "3. 诊断信息：副标题白话、入口常驻可见、点击后就地反馈",
      !/SQLite|Schema|WAL|sqlite/i.test(modalInfo.sub) && modalInfo.visible && modalInfo.insideDetails === false && diagFeedback,
      JSON.stringify({ ...modalInfo, diagFeedback }),
    );

    // 3b. P0: LAN sync is off by default, shows a risk notice before starting,
    // requires the pairing code while running, and can be stopped again.
    await evaluate(`document.querySelector('[data-testid="settings-tab-sync"]')?.click()`);
    await sleep(150);
    const lanDefault = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const chip = dialog?.querySelector('[data-testid="lan-status-chip"]');
      const startBtn = dialog?.querySelector('[data-testid="lan-start-button"]');
      return {
        chip: chip ? chip.textContent.trim() : "",
        hasStart: Boolean(startBtn),
        riskVisibleBefore: Boolean(dialog?.querySelector('[data-testid="lan-risk-notice"]')),
      };
    })()`);
    check(
      "3b-1. 局域网同步默认关闭，不自动监听端口",
      lanDefault.chip.includes("已关闭") && lanDefault.hasStart && !lanDefault.riskVisibleBefore,
      JSON.stringify(lanDefault),
    );
    await evaluate(`document.querySelector('[data-testid="lan-start-button"]')?.click()`);
    await sleep(120);
    const lanRisk = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const notice = dialog?.querySelector('[data-testid="lan-risk-notice"]');
      return {
        riskVisible: Boolean(notice),
        mentionsWifi: /同一 Wi-Fi|同一网段/.test(notice?.textContent || ""),
        mentionsCode: /配对码/.test(notice?.textContent || ""),
        mentionsPlainHttp: /明文/.test(notice?.textContent || ""),
        startedBeforeConfirm: window.__qaCalls.includes("start_lan_sync"),
      };
    })()`);
    check(
      "3b-2. 开启前先展示风险提示（同网段 / 配对码 / 明文），确认前不启动服务",
      lanRisk.riskVisible && lanRisk.mentionsWifi && lanRisk.mentionsCode && lanRisk.mentionsPlainHttp && !lanRisk.startedBeforeConfirm,
      JSON.stringify(lanRisk),
    );
    await evaluate(`document.querySelector('[data-testid="lan-confirm-start-button"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="lan-pairing-code"]')`, "lan pairing code");
    const lanRunning = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const chip = dialog?.querySelector('[data-testid="lan-status-chip"]');
      const code = dialog?.querySelector('[data-testid="lan-pairing-code"]');
      return {
        chip: chip ? chip.textContent.trim() : "",
        code: code ? code.textContent.trim() : "",
        hasStop: Boolean(dialog?.querySelector('[data-testid="lan-stop-button"]')),
        hasCopyUrl: Boolean(dialog?.querySelector('[data-testid="lan-copy-url"]')),
        hasCopyCode: Boolean(dialog?.querySelector('[data-testid="lan-copy-code"]')),
        riskGone: !dialog?.querySelector('[data-testid="lan-risk-notice"]'),
      };
    })()`);
    check(
      "3b-3. 确认后显示「已开启 · 仅限同一 Wi-Fi · 需配对码」、6 位配对码、复制按钮与停止按钮",
      lanRunning.chip.includes("需配对码") && lanRunning.chip.includes("已开启") && /^\d{6}$/.test(lanRunning.code) && lanRunning.hasStop && lanRunning.hasCopyUrl && lanRunning.hasCopyCode && lanRunning.riskGone,
      JSON.stringify(lanRunning),
    );
    // 3b-3b v2.5.0 NF-037：配对二维码与「连不上？一键自检」
    const lanQr = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const card = dialog?.querySelector('[data-testid="lan-pairing-qr-card"]');
      const svg = card?.querySelector('[data-testid="lan-pairing-qr"] svg');
      const payload = card?.querySelector('[data-testid="lan-pairing-qr-payload"]')?.textContent?.trim() || "";
      return {
        hasCard: Boolean(card),
        hasSvg: Boolean(svg),
        viewBox: svg?.getAttribute("viewBox") || "",
        darkRects: svg ? (svg.querySelector("path")?.getAttribute("d") || "").split("z").length - 1 : 0,
        payload,
        qrSize: svg?.getBoundingClientRect().width || 0,
      };
    })()`);
    check(
      "v2.5.0 NF-037 局域网配对二维码：显示含电脑地址与 6 位配对码的 QR 码与可读配对内容",
      lanQr.hasCard && lanQr.hasSvg && lanQr.viewBox === "0 0 33 33" && lanQr.darkRects > 100 && lanQr.qrSize >= 100
        && lanQr.payload.startsWith("noteforge://lan?u=192.168.1.20") && lanQr.payload.includes("c=482913"),
      JSON.stringify(lanQr),
    );
    await evaluate(`document.querySelector('[data-testid="lan-desktop-self-check-button"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="lan-self-check-result"]')`, "lan self check result");
    const lanSelfCheck = await evaluate(`(() => {
      const box = document.querySelector('[data-testid="lan-self-check-result"]');
      const text = (box?.innerText || "").replace(/\\s+/g, " ");
      return {
        summary: text.slice(0, 80),
        steps: [...(box?.querySelectorAll("[data-self-check-step]") || [])].map((el) => el.getAttribute("data-self-check-step")),
        passed: text.includes("自检通过"),
        mentionsAddress: text.includes("http://192.168.1.20:8765"),
      };
    })()`);
    check(
      "v2.5.0 NF-037 局域网「连不上？一键自检」：逐项检查运行状态 / 同 Wi-Fi 地址 / 配对码 / 防火墙并给出通过结论",
      lanSelfCheck.passed && lanSelfCheck.mentionsAddress
        && lanSelfCheck.steps.join(",") === "running,lan-address,pairing-code,firewall",
      JSON.stringify(lanSelfCheck),
    );
    await evaluate(`document.querySelector('[data-testid="lan-stop-button"]')?.click()`);
    await waitFor(
      `document.querySelector('[data-testid="lan-start-button"]')`,
      "lan stopped state",
    );
    const lanStopped = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const chip = dialog?.querySelector('[data-testid="lan-status-chip"]');
      return {
        chip: chip ? chip.textContent.trim() : "",
        stopCalled: window.__qaCalls.includes("stop_lan_sync"),
        codeGone: !dialog?.querySelector('[data-testid="lan-pairing-code"]'),
      };
    })()`);
    check(
      "3b-4. 停止服务后回到已关闭状态，配对码不再显示",
      lanStopped.chip.includes("已关闭") && lanStopped.stopCalled && lanStopped.codeGone,
      JSON.stringify(lanStopped),
    );

    // 4. NF-024: on coarse pointers no visible text is rendered below 12px.
    const smallText = await evaluate(`(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const small = [];
      let node;
      while ((node = walker.nextNode())) {
        const text = (node.textContent || "").trim();
        if (!text) continue;
        const el = node.parentElement;
        if (!el) continue;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue;
        if (el.closest('[aria-hidden="true"]')) continue;
        const fs = parseFloat(cs.fontSize);
        if (fs < 11.95) small.push({ text: text.slice(0, 18), fs, cls: typeof el.className === "string" ? el.className.slice(0, 60) : "" });
      }
      return { count: small.length, sample: small.slice(0, 6) };
    })()`);
    check("4. 粗指针 768 视口无小于 12px 的可见文字", smallText.count === 0, JSON.stringify(smallText));

    // 4a (NF-020 / review core assertion): on coarse 768 pointers every visible
    // enabled button is >= 44x44 and form controls are >= 44px tall.
    const touchTargets = await evaluate(`(() => {
      const isVisible = (el) => {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false;
        return true;
      };
      const small = [];
      for (const el of document.querySelectorAll("button, select, textarea, input:not([type=checkbox]):not([type=radio]):not([type=range])")) {
        if (!isVisible(el) || el.disabled) continue;
        const r = el.getBoundingClientRect();
        const isButton = el.tagName === "BUTTON";
        const w = Math.round(r.width), h = Math.round(r.height);
        if (h < 43.5 || (isButton && w < 43.5)) {
          small.push({ tag: el.tagName, text: (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || "").trim().slice(0, 16), w, h });
        }
      }
      return { count: small.length, sample: small.slice(0, 8) };
    })()`);
    check(
      "4a. 768 粗指针：可见可点按钮宽高 ≥44px，输入/下拉高 ≥44px",
      touchTargets.count === 0,
      JSON.stringify(touchTargets),
    );

    // 4c (review core assertion): the settings modal closes on Escape and neither
    // the modal nor the notes home introduces horizontal overflow at 768.
    const beforeEsc = await evaluate(`({
      hasModal: Boolean(document.querySelector('[role="dialog"][aria-modal="true"]')),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    })`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(150);
    const afterEsc = await evaluate(`({
      modalGone: !document.querySelector('[role="dialog"][aria-modal="true"]'),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      bodyOverflow: document.body.scrollWidth - window.innerWidth,
    })`);
    check(
      "4c. 设置弹窗可按 Esc 关闭；768 首页与弹窗均无横向溢出",
      beforeEsc.hasModal && beforeEsc.overflow <= 1 && afterEsc.modalGone && afterEsc.overflow <= 1 && afterEsc.bodyOverflow <= 1,
      JSON.stringify({ beforeEsc, afterEsc }),
    );

    // 5. NF-026: while a modal is open, the toast sits below the modal backdrop.
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(120);
    await evaluate(`(() => {
      const del = document.querySelector('[aria-label="删除笔记 短笔记：导数定义"]');
      del?.click();
    })()`);
    await waitFor(
      `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "确认删除")`,
      "delete confirm",
    );
    await evaluate(`(() => {
      const confirmBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "确认删除");
      confirmBtn?.click();
    })()`);
    await waitFor(
      `[...document.querySelectorAll('[role="status"]')].some((el) => el.textContent.includes("已删除笔记"))`,
      "delete toast",
    );
    await evaluate(`(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置"));
      btn?.click();
    })()`);
    await waitFor(`document.querySelector('[role="dialog"][aria-modal="true"]')`, "tools modal after delete");
    const zOrder = await evaluate(`(() => {
      const toast = [...document.querySelectorAll('[role="status"]')].find((el) => el.textContent.includes("已删除笔记"));
      const fixedToast = toast ? toast.closest(".fixed") : null;
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      return {
        toastZ: fixedToast ? Number(getComputedStyle(fixedToast).zIndex) : null,
        modalZ: dialog ? Number(getComputedStyle(dialog).zIndex) : null,
      };
    })()`);
    check(
      "5. 弹窗打开时 Toast 层级低于弹窗遮罩（不压住弹窗内容）",
      zOrder.toastZ !== null && zOrder.modalZ !== null && zOrder.toastZ < zOrder.modalZ,
      JSON.stringify(zOrder),
    );
    // 5b. v0.2.0 + P0-2: 备份与导出 group hosts open-format import/export;
    // 数据与回收站 group hosts the recycle bin and restores single items in place.
    await evaluate(`document.querySelector('[data-testid="settings-tab-backup"]')?.click()`);
    await sleep(200);
    const backupUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const panel = dialog?.querySelector("#settings-panel-backup");
      const text = panel ? panel.innerText : "";
      return {
        hasBackupActions: text.includes("完整备份") && text.includes("导出 Markdown"),
        hasTransfer: text.includes("开放格式导入 / 导出"),
        hasRecycleInBackup: text.includes("回收站里的旧笔记"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="settings-tab-data"]')?.click()`);
    await sleep(200);
    const transferUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const panel = dialog?.querySelector("#settings-panel-data");
      const text = panel ? panel.innerText : "";
      const hasRecycleSection = text.includes("回收站");
      const hasRecycleItem = text.includes("回收站里的旧笔记");
      const restoreBtn = panel
        ? [...panel.querySelectorAll("li")].find((li) => li.innerText.includes("回收站里的旧笔记"))?.querySelector("button")
        : null;
      restoreBtn?.click();
      return { hasRecycleSection, hasRecycleItem, clickedRestore: Boolean(restoreBtn) };
    })()`);
    await sleep(350);
    const recycleAfter = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const text = dialog ? dialog.innerText : "";
      const restoredNotice = text.includes("已恢复") && text.includes("回收站里的旧笔记");
      const remainingItems = [...dialog.querySelectorAll("li")].filter((li) => li.innerText.includes("回收站里的旧笔记")).length;
      return { restoredNotice, itemGone: remainingItems === 0 };
    })()`);
    check(
      "5b. 备份与导出组含完整备份/开放格式，数据与回收站组可单项恢复并即时刷新（互不串组）",
      backupUi.hasBackupActions && backupUi.hasTransfer && !backupUi.hasRecycleInBackup
        && transferUi.hasRecycleSection && transferUi.hasRecycleItem && transferUi.clickedRestore
        && recycleAfter.restoredNotice && recycleAfter.itemGone,
      JSON.stringify({ backupUi, transferUi, recycleAfter }),
    );
    // 5b-2. v0.4.7 加固存档：备份列表显示截图/手写分类，可单项校验，可预览并清理旧备份。
    await evaluate(`document.querySelector('[data-testid="settings-tab-backup"]')?.click()`);
    await sleep(200);
    await evaluate(`(() => {
      const panel = document.querySelector("#settings-panel-backup");
      const btn = [...(panel?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "恢复完整备份");
      btn?.click();
    })()`);
    await waitFor(`document.querySelector('[data-testid="backup-list"]')`, "backup list");
    const backupListUi = await evaluate(`(() => {
      const list = document.querySelector('[data-testid="backup-list"]');
      const text = list ? list.innerText : "";
      return {
        rows: list ? list.querySelectorAll("li").length : 0,
        hasClipInk: text.includes("含 25 个附件（附件 19 · 截图 2 · 手写 4）"),
        hasLegacy: text.includes("旧版仅数据库"),
        hasPremigrate: text.includes("迁移前快照"),
        hasVerifyBtn: Boolean(document.querySelector('[data-testid="backup-verify-noteforge-backup-2026-12-26T10-00-00-000Z"]')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="backup-verify-noteforge-backup-2026-12-26T10-00-00-000Z"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="backup-verify-result-noteforge-backup-2026-12-26T10-00-00-000Z"]')?.innerText.includes("校验通过")`, "verify result");
    const verifyUi = await evaluate(`(() => {
      const el = document.querySelector('[data-testid="backup-verify-result-noteforge-backup-2026-12-26T10-00-00-000Z"]');
      const toast = document.body.innerText;
      return { result: el ? el.innerText : "", hasToast: toast.includes("备份校验通过") };
    })()`);
    await evaluate(`(() => {
      const select = document.querySelector('[data-testid="backup-keep-n"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "2");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await sleep(100);
    await evaluate(`document.querySelector('[data-testid="backup-prune-button"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="backup-prune-preview"]')`, "prune preview");
    const prunePreviewUi = await evaluate(`(() => {
      const box = document.querySelector('[data-testid="backup-prune-preview"]');
      const text = box ? box.innerText : "";
      return {
        text,
        hasConfirm: Boolean(document.querySelector('[data-testid="backup-prune-confirm"]')),
        rowsBefore: document.querySelectorAll('[data-testid="backup-list"] li').length,
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="backup-prune-cancel"]')?.click()`);
    await sleep(100);
    const pruneCancelled = await evaluate(`!document.querySelector('[data-testid="backup-prune-preview"]') && document.querySelectorAll('[data-testid="backup-list"] li').length === 5`);
    await evaluate(`document.querySelector('[data-testid="backup-prune-button"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="backup-prune-confirm"]')`, "prune confirm");
    await evaluate(`document.querySelector('[data-testid="backup-prune-confirm"]')?.click()`);
    await waitFor(`document.querySelectorAll('[data-testid="backup-list"] li').length === 3`, "backup list after prune");
    const pruneDoneUi = await evaluate(`(() => {
      const list = document.querySelector('[data-testid="backup-list"]');
      const text = list ? list.innerText : "";
      return {
        rows: list ? list.querySelectorAll("li").length : 0,
        legacyGone: !text.includes("noteforge-backup-2026-12-20T10-00-00-000Z.db"),
        premigrateKept: text.includes("迁移前快照"),
        toast: document.body.innerText.includes("已清理 2 份旧备份"),
      };
    })()`);
    check(
      "5b-2. 备份列表展示附件分类并可单项校验；清理旧备份先预览再确认（保留最近 N 份与迁移前快照）",
      backupListUi.rows === 5 && backupListUi.hasClipInk && backupListUi.hasLegacy && backupListUi.hasPremigrate && backupListUi.hasVerifyBtn
        && verifyUi.result.includes("校验通过") && verifyUi.result.includes("26 个文件") && verifyUi.hasToast
        && prunePreviewUi.hasConfirm && prunePreviewUi.text.includes("将删除 2 份较旧备份") && prunePreviewUi.text.includes("保留最近 2 份") && prunePreviewUi.text.includes("1 份迁移前快照")
        && pruneCancelled && pruneDoneUi.rows === 3 && pruneDoneUi.legacyGone && pruneDoneUi.premigrateKept && pruneDoneUi.toast,
      JSON.stringify({ backupListUi, verifyUi, prunePreviewUi, pruneCancelled, pruneDoneUi }),
    );
    // v2.0 Batch 4：WebDAV 常用服务商一键预设（设置 → 同步；只填 URL，不覆盖账号 / 密码）
    await evaluate(`document.querySelector('[data-testid="settings-tab-sync"]')?.click()`);
    await waitFor(`document.querySelector('#settings-panel-sync') && !document.querySelector('#settings-panel-sync').hasAttribute("hidden")`, "sync settings panel visible");
    await evaluate(`document.querySelector('[data-testid="webdav-preset-jianguoyun"]')?.click()`);
    await sleep(80);
    const webdavJianguo = await evaluate(`(() => {
      const url = document.querySelector('input[aria-label="WebDAV 地址"]');
      const hint = document.querySelector('[data-testid="webdav-preset-hint"]');
      return {
        value: url?.value || "",
        hint: hint?.innerText || "",
        alist: Boolean(document.querySelector('[data-testid="webdav-preset-alist"]')),
        nextcloud: Boolean(document.querySelector('[data-testid="webdav-preset-nextcloud"]')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="webdav-preset-alist"]')?.click()`);
    await sleep(80);
    const webdavAlist = await evaluate(`(() => ({
      value: document.querySelector('input[aria-label="WebDAV 地址"]')?.value || "",
      hint: document.querySelector('[data-testid="webdav-preset-hint"]')?.innerText || "",
    }))()`);
    await evaluate(`document.querySelector('[data-testid="webdav-preset-nextcloud"]')?.click()`);
    await sleep(260);
    const webdavNextcloud = await evaluate(`(() => ({
      value: document.querySelector('input[aria-label="WebDAV 地址"]')?.value || "",
      hint: document.querySelector('[data-testid="webdav-preset-hint"]')?.innerText || "",
      focused: document.activeElement?.getAttribute("aria-label") || "",
      activeInfo: (document.activeElement?.tagName || "") + ":" + (document.activeElement?.getAttribute("aria-label") || document.activeElement?.getAttribute("data-testid") || ""),
      userKept: document.querySelector('input[aria-label="账号"]')?.value || "",
    }))()`);
    await evaluate(`document.querySelector('[data-testid="webdav-preset-jianguoyun"]')?.click()`);
    await sleep(50);
    check(
      "v2.0 Batch 4 WebDAV 常用服务商预设：坚果云 / Alist / Nextcloud 一键填入 URL 与提示，且不覆盖账号密码",
      webdavJianguo.value === "https://dav.jianguoyun.com/dav/"
        && webdavJianguo.hint.includes("应用密码") && webdavJianguo.hint.includes("安全选项")
        && webdavJianguo.alist && webdavJianguo.nextcloud
        && webdavAlist.value === "http://127.0.0.1:5244/dav/"
        && webdavAlist.hint.includes("127.0.0.1") && webdavAlist.hint.includes("电脑局域网 IP")
        && webdavNextcloud.value === "https://你的域名/remote.php/dav/files/用户名/"
        && webdavNextcloud.hint.includes("Nextcloud")
        && webdavNextcloud.focused === "WebDAV 地址"
        && webdavNextcloud.userKept === "",
      JSON.stringify({ webdavJianguo, webdavAlist, webdavNextcloud }),
    );

    // 5b-3. v0.4.8: 仅文字同步开关 + 单本附件按需上传/下载；书架对仅云端文档显示下载提示。
    await evaluate(`document.querySelector('[data-testid="settings-tab-sync"]')?.click()`);
    await sleep(250);
    const attachToggleUi = await evaluate(`(() => {
      const toggle = document.querySelector('[data-testid="webdav-sync-attachments"]');
      const panel = document.querySelector('#settings-panel-sync');
      const text = panel ? panel.innerText : "";
      return {
        hasToggle: Boolean(toggle),
        checked: Boolean(toggle && toggle.checked),
        hasCopy: text.includes("关闭后只同步笔记、闪卡、摘录、批注等文字") && text.includes("坚果云免费版"),
        hasUpload: Boolean(document.querySelector('[data-testid="webdav-doc-upload-d1"]')),
        hasDocRow: text.includes("线代讲义") && text.includes("本机已有"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="webdav-sync-attachments"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="webdav-attach-notice"]')?.innerText.includes("仅同步文字")`, "text-only notice");
    const attachOffUi = await evaluate(`(() => {
      const toggle = document.querySelector('[data-testid="webdav-sync-attachments"]');
      const notice = document.querySelector('[data-testid="webdav-attach-notice"]');
      const panel = document.querySelector('#settings-panel-sync');
      return {
        checked: Boolean(toggle && toggle.checked),
        notice: notice ? notice.innerText : "",
        called: window.__qaCalls.includes("set_webdav_sync_attachments"),
        header: panel ? panel.innerText.includes("仅同步文字") : false,
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="webdav-doc-upload-d1"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="webdav-attach-notice"]')?.innerText.includes("已上传")`, "doc upload notice");
    const docUploadUi = await evaluate(`(() => {
      const notice = document.querySelector('[data-testid="webdav-attach-notice"]');
      return { notice: notice ? notice.innerText : "", called: window.__qaCalls.includes("webdav_upload_document") };
    })()`);
    // 另一台设备只同步文字后，本机出现「仅云端」文档：重开设置让列表重新加载
    await evaluate(`window.__qaState.documents.push({ id: "d2", courseId: "c1", title: "仅云端教材", filePath: "/tmp/noteforge/library/book-b.pdf", localAvailable: false, fileType: "pdf", pageCount: 30, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null })`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(200);
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-tab-sync"]')`, "settings reopened");
    await evaluate(`document.querySelector('[data-testid="settings-tab-sync"]')?.click()`);
    await sleep(350);
    const cloudOnlyRow = await evaluate(`(() => {
      const list = document.querySelector('[data-testid="webdav-doc-list"]');
      const text = list ? list.innerText : "";
      const panelText = document.querySelector('#settings-panel-sync')?.innerText || "";
      const toggle = document.querySelector('[data-testid="webdav-sync-attachments"]');
      return {
        hasCloudRow: text.includes("仅云端教材") && text.includes("仅云端 · 本机未下载"),
        hasDownload: Boolean(document.querySelector('[data-testid="webdav-doc-download-d2"]')),
        toggleStillOff: Boolean(toggle && !toggle.checked),
        summary: panelText.includes("本机 1 本 / 仅云端 1 本"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="webdav-doc-download-d2"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="webdav-attach-notice"]')?.innerText.includes("已从云端下载")`, "doc download notice");
    const docDownloadUi = await evaluate(`(() => {
      const notice = document.querySelector('[data-testid="webdav-attach-notice"]');
      const list = document.querySelector('[data-testid="webdav-doc-list"]');
      return {
        notice: notice ? notice.innerText : "",
        called: window.__qaCalls.includes("webdav_download_document"),
        rowNowLocal: Boolean(list && list.innerText.includes("仅云端教材") && !list.innerText.includes("仅云端 · 本机未下载")),
      };
    })()`);
    // 书架：另一台设备只同步文字带来的文档（本机没有 PDF）显示「仅云端」与下载提示
    await evaluate(`window.__qaState.documents.push({ id: "d3", courseId: "c1", title: "仅云端高数", filePath: "/tmp/noteforge/library/book-c.pdf", localAvailable: false, fileType: "pdf", pageCount: 20, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null })`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(150);
    await evaluate(`(() => { const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.includes("阅读")); tab?.click(); })()`);
    await sleep(200);
    await evaluate(`window.dispatchEvent(new Event("noteforge:refresh-docs"))`);
    await sleep(350);
    const shelfCloudUi = await evaluate(`(() => {
      const badge = document.querySelector('[data-testid="cloud-only-d3"]');
      const card = badge ? badge.closest("button") : null;
      const text = card ? card.innerText : "";
      return {
        hasBadge: Boolean(badge),
        badgeText: badge ? badge.innerText.trim() : "",
        hasHint: text.includes("点击从云端下载"),
        titleShown: document.body.innerText.includes("仅云端高数"),
      };
    })()`);
    check(
      "5b-3. 仅文字同步：关闭「同步 PDF/图片附件」后单本可「传云」/「下载」，书架对仅云端文档显示下载提示",
      attachToggleUi.hasToggle && attachToggleUi.checked && attachToggleUi.hasCopy && attachToggleUi.hasUpload && attachToggleUi.hasDocRow
        && !attachOffUi.checked && attachOffUi.called && attachOffUi.notice.includes("仅同步文字") && attachOffUi.header
        && docUploadUi.called && docUploadUi.notice.includes("已上传「线代讲义」")
        && cloudOnlyRow.hasCloudRow && cloudOnlyRow.hasDownload && cloudOnlyRow.toggleStillOff && cloudOnlyRow.summary
        && docDownloadUi.called && docDownloadUi.notice.includes("已从云端下载「仅云端教材」") && docDownloadUi.rowNowLocal
        && shelfCloudUi.hasBadge && shelfCloudUi.badgeText === "仅云端" && shelfCloudUi.hasHint && shelfCloudUi.titleShown,
      JSON.stringify({ attachToggleUi, attachOffUi, docUploadUi, cloudOnlyRow, docDownloadUi, shelfCloudUi }),
    );
    // 回到设置弹窗，供 5c 检查同步中心。
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-tab-sync"]')`, "settings reopened for sync center");
    // 5c. v0.3.0: sync center lives in the 同步 group and resolves conflicts in place.
    await evaluate(`document.querySelector('[data-testid="settings-tab-sync"]')?.click()`);
    await sleep(250);
    const syncCenterUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const text = dialog ? dialog.innerText : "";
      const hasSection = text.includes("同步中心 2.0") && text.includes("待同步变更") && text.includes("已同步设备");
      const hasConflict = text.includes("待决冲突笔记") && text.includes("本机版本") && text.includes("远端版本")
        && text.includes("差异字段") && text.includes("正文")
        && text.includes("本机版本内容") && text.includes("远端版本内容");
      const hasLineDiff = Boolean(dialog && dialog.querySelector('[data-nf-conflict-diff]'))
        && text.includes("本机改动行") && text.includes("远端改动行");
      const btn = dialog
        ? [...dialog.querySelectorAll("button")].find((b) => b.innerText.trim() === "采用本机")
        : null;
      if (btn) btn.click();
      return { hasSection, hasConflict, hasLineDiff, clicked: Boolean(btn) };
    })()`);
    await sleep(250);
    const syncCenterAfter = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const text = dialog ? dialog.innerText : "";
      return {
        resolvedNotice: text.includes("已采用本机版本：待决冲突笔记"),
        conflictGone: text.includes("没有待处理的冲突") && !text.includes("1 个待处理"),
      };
    })()`);
    check(
      "5c. 同步中心展示设备/变更/冲突，处理冲突后即时刷新",
      syncCenterUi.hasSection && syncCenterUi.hasConflict && syncCenterUi.hasLineDiff && syncCenterUi.clicked && syncCenterAfter.resolvedNotice && syncCenterAfter.conflictGone,
      JSON.stringify({ syncCenterUi, syncCenterAfter }),
    );
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(120);

    // 6. NF-025 + NF-027: plain-language import button and rename dialog for new scratchpad.
    await evaluate(`(() => {
      const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.includes("阅读"));
      tab?.click();
    })()`);
    await waitFor(`document.querySelector('[data-testid="documents-header"]')`, "documents tab");
    // v1.3 书架页头瘦身：本地路径入口收进「导入」下拉菜单
    await evaluate(`document.querySelector('[data-testid="docs-import-more"]')?.click()`);
    await waitFor(
      `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "输入本地路径")`,
      "local path menu item",
    );
    const docsUi = await evaluate(`(() => {
      const texts = [...document.querySelectorAll("button")].map((b) => b.textContent.trim());
      const hasOldLabel = texts.some((t) => t === "填路径");
      const newBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "输入本地路径");
      newBtn?.click();
      return { hasOldLabel, clicked: Boolean(newBtn) };
    })()`);
    await sleep(150);
    const placeholder = await evaluate(`(() => {
      const labels = [...document.querySelectorAll("label")].filter((l) => l.textContent.includes("本地文件路径"));
      const input = labels[0]?.parentElement?.querySelector("input");
      return input ? input.getAttribute("placeholder") || "" : "";
    })()`);
    check(
      "6a. 文档页使用「输入本地路径」且示例路径按平台显示",
      docsUi.clicked && !docsUi.hasOldLabel && placeholder.includes("D:\\study"),
      JSON.stringify({ docsUi, placeholder }),
    );
    const scratchQuick = await evaluate(`(() => {
      const btns = [...document.querySelectorAll("button")].filter((b) => b.textContent.trim() === "新建手写本");
      // click the first enabled one
      const btn = btns.find((b) => !b.disabled);
      const before = (window.__qaCalls || []).filter((c) => c === "create_document").length;
      btn?.click();
      return { found: Boolean(btn), before };
    })()`);
    await waitFor(`(window.__qaCalls || []).filter((c) => c === "create_document").length > ${scratchQuick.before}`, "quick scratchpad created");
    await sleep(150);
    const scratchInfo = await evaluate(`(() => {
      const created = window.__qaState.lastCreateDocument || {};
      const dialogs = document.querySelectorAll('[role="dialog"][aria-label="新建手写本"]').length;
      const fab = document.querySelector('button[aria-label="新建手写本或导入文档"]');
      return {
        title: String(created.title || ""),
        courseId: String(created.courseId || ""),
        filePath: String(created.filePath || ""),
        dialogs,
        hasFab: Boolean(fab),
      };
    })()`);
    check(
      "v2.0 Batch 4 冗余 UI 清理：新建手写本一键极速创建（自动命名并直接打开，无命名弹窗），书架黑色悬浮 + 按钮已移除",
      scratchQuick.found && scratchInfo.dialogs === 0 && !scratchInfo.hasFab
        && scratchInfo.filePath.startsWith("scratch://")
        && scratchInfo.courseId.length > 0
        && / · \d{2}-\d{2} 手写本$/.test(scratchInfo.title),
      JSON.stringify({ scratchQuick, scratchInfo }),
    );

    // 4b (P1-3 / 第④条): PC 1440×900 — no rendered text below 12px on the notes
    // home or the flashcards page; font sizes come from tokens (--text-meta), and
    // the coarse-pointer font override hack is gone from index.css.
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await cdp.send("Page.navigate", { url });
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "home at 1440");
    await enterCourseAll("1440");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(
      `document.body && document.body.innerText.includes("长笔记：泰勒公式") && document.querySelector('[data-testid="today-bar"]')`,
      "notes home at 1440",
    );
    await sleep(350);
    const smallTextAt1440 = async (label) =>
      evaluate(`(() => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const small = [];
        let node;
        while ((node = walker.nextNode())) {
          const text = (node.textContent || "").trim();
          if (!text) continue;
          const el = node.parentElement;
          if (!el) continue;
          const cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden") continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (el.closest('[aria-hidden="true"]')) continue;
          const fs = parseFloat(cs.fontSize);
          if (fs < 11.95) small.push({ text: text.slice(0, 18), fs, cls: typeof el.className === "string" ? el.className.slice(0, 60) : "" });
        }
        const chip = document.querySelector(".chip");
        return {
          label: "${label}",
          count: small.length,
          sample: small.slice(0, 6),
          coarse: matchMedia("(pointer: coarse)").matches,
          metaVar: getComputedStyle(document.documentElement).getPropertyValue("--text-meta").trim(),
          chipPx: chip ? parseFloat(getComputedStyle(chip).fontSize) : null,
          metaPx: (() => { const el = document.querySelector(".text-meta"); return el ? parseFloat(getComputedStyle(el).fontSize) : null; })(),
          overflow: Math.max(document.documentElement.scrollWidth - window.innerWidth, document.body.scrollWidth - window.innerWidth),
        };
      })()`);
    const pcNotesSmall = await smallTextAt1440("notes");
    await evaluate(`(() => { localStorage.setItem("noteforge:flashcard-track", "vocab"); const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.includes("闪卡")); tab?.click(); })()`);
    await waitFor(`document.body.innerText.includes("闪卡工作区")`, "flashcards tab at 1440");
    await sleep(350);
    const pcCardsSmall = await smallTextAt1440("flashcards");
    check(
      "4b. PC 1440×900：笔记首页与闪卡页无小于 12px 的文字、无横向溢出，字号来自 --text-meta token（无粗指针兜底）",
      pcNotesSmall.count === 0 && pcCardsSmall.count === 0
        && pcNotesSmall.overflow <= 1 && pcCardsSmall.overflow <= 1
        && pcNotesSmall.coarse === false && pcNotesSmall.metaVar === "12px"
        && pcNotesSmall.metaPx === 12 && pcNotesSmall.chipPx === 12,
      JSON.stringify({ pcNotesSmall, pcCardsSmall }),
    );
    const pcFlashCardDecoupled = await evaluate(`(() => {
      const text = document.body.innerText;
      return {
        heading: text.includes("闪卡工作区"),
        hasTrackSwitch: Boolean(document.querySelector('[data-testid="flashcard-track"]')),
        hasVocabTrack: Boolean(document.querySelector('[data-testid="flashcard-track-vocab"]')),
        hasVocabImport: Boolean(document.querySelector('[data-testid="vocab-import-open"]')),
        subjectCardCount: document.querySelectorAll('article[data-card-id]').length,
        storedTrack: localStorage.getItem("noteforge:flashcard-track"),
      };
    })()`);
    check(
      "v1.2 课程工作区闪卡去耦合：彻底移除「学科闪卡 | 单词本」切换栏，忽略旧 localStorage 单词本轨道残留，只渲染学科闪卡",
      pcFlashCardDecoupled.heading && !pcFlashCardDecoupled.hasTrackSwitch && !pcFlashCardDecoupled.hasVocabTrack
        && !pcFlashCardDecoupled.hasVocabImport && pcFlashCardDecoupled.subjectCardCount > 0
        && pcFlashCardDecoupled.storedTrack === "vocab",
      JSON.stringify(pcFlashCardDecoupled),
    );
    await evaluate(`localStorage.removeItem("noteforge:flashcard-track")`);

    // NF-033：闪卡页「薄弱标签 Top3」——c1 的四张卡带「泰勒 / 中值定理 / 导数」标签，
    // 判断它是按 difficulty + 逾期 + lapses 聚合，而不是简单按卡片数排名。
    const weakTag = await evaluate(`(() => {
      const block = document.querySelector('[data-testid="flashcards-weak-tags"]');
      if (!block) return { present: false };
      const chips = Array.from(block.querySelectorAll('[data-testid^="flashcards-weak-tag-"]'))
        .filter((el) => el.dataset.testid !== "flashcards-weak-tag-clear");
      const before = document.querySelectorAll("article[data-card-id]").length;
      chips[0]?.click();
      return {
        present: true,
        chipCount: chips.length,
        labels: chips.map((el) => el.innerText.replace(/\\s+/g, " ")),
        before,
        pressed: chips[0]?.getAttribute("aria-pressed"),
        clearVisible: Boolean(document.querySelector('[data-testid="flashcards-weak-tag-clear"]')),
      };
    })()`);
    await sleep(350);
    const weakTagAfter = await evaluate(`(() => ({
      cards: document.querySelectorAll("article[data-card-id]").length,
      clearVisible: Boolean(document.querySelector('[data-testid="flashcards-weak-tag-clear"]')),
      pressed: document.querySelector('[data-testid="flashcards-weak-tag-1"]')?.getAttribute("aria-pressed")
    }))()`);
    await evaluate(`document.querySelector('[data-testid="flashcards-weak-tag-clear"]')?.click()`);
    await sleep(250);
    const weakTagReset = await evaluate(`document.querySelectorAll("article[data-card-id]").length`);
    check(
      "v2.2 闪卡「薄弱标签 Top3」（NF-033）：按 difficulty + 逾期 + lapses 聚合，chip ≤3 且点击后只看该标签、可一键清除",
      weakTag.present && weakTag.chipCount > 0 && weakTag.chipCount <= 3
        && weakTag.labels.some((t) => t.includes("中值定理")) && weakTag.labels.some((t) => t.includes("泰勒"))
        && weakTagAfter.clearVisible && weakTagAfter.pressed === "true"
        && weakTagAfter.cards > 0 && weakTagAfter.cards < weakTag.before
        && weakTagReset === weakTag.before,
      JSON.stringify({ weakTag, weakTagAfter, weakTagReset }),
    );

    // 5a (P2-1 / 第⑤条): clicking anywhere on a note card opens the inline editor,
    // while icon buttons, tag chips and the delete confirm stay independent.
    await evaluate(`(() => { const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`document.querySelector("#note-card-n2")`, "notes tab for card click");
    await sleep(200);
    const cardTitleClick = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      if (!card) return { ok: false };
      const cursor = getComputedStyle(card).cursor;
      card.querySelector("h3")?.click();
      return { ok: true, cursor };
    })()`);
    await sleep(150);
    const cardEditing = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const titleInput = card?.querySelector("form input");
      const submit = card ? [...card.querySelectorAll('button[type="submit"]')].find((b) => b.textContent.includes("保存修改")) : null;
      const cancel = card ? [...card.querySelectorAll("button")].find((b) => b.textContent.trim() === "取消") : null;
      const info = {
        hasForm: Boolean(titleInput && submit),
        title: titleInput?.value || "",
        cursorWhileEditing: card ? getComputedStyle(card).cursor : "",
      };
      cancel?.click();
      return info;
    })()`);
    await sleep(150);
    const cardTagClick = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const tagBtn = card ? [...card.querySelectorAll("button")].find((b) => b.textContent.trim() === "#高数") : null;
      tagBtn?.click();
      return { clicked: Boolean(tagBtn) };
    })()`);
    await sleep(150);
    const cardTagResult = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const filterBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "#高数" && !b.closest("#note-card-n2"));
      const active = filterBtn ? filterBtn.className.includes("bg-amber-400/25") : false;
      const tagBtn = card ? [...card.querySelectorAll("button")].find((b) => b.textContent.trim() === "#高数") : null;
      tagBtn?.click();
      return { hasForm: Boolean(card?.querySelector("form input")), filterActive: active };
    })()`);
    await sleep(150);
    const cardIconClick = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const editBtn = card?.querySelector('[aria-label="编辑笔记 短笔记：导数定义"]');
      editBtn?.click();
      return { clicked: Boolean(editBtn) };
    })()`);
    await sleep(150);
    const cardIconOpen = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const hasForm = Boolean(card?.querySelector("form input"));
      card?.querySelector('[aria-label="编辑笔记 短笔记：导数定义"]')?.click();
      return { hasForm };
    })()`);
    await sleep(150);
    const cardIconClosed = await evaluate(`!document.querySelector("#note-card-n2 form input")`);
    const cardDeleteClick = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const delBtn = card?.querySelector('[aria-label="删除笔记 短笔记：导数定义"]');
      delBtn?.click();
      return { clicked: Boolean(delBtn) };
    })()`);
    await sleep(150);
    const cardDeleteResult = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const confirmVisible = Boolean(card && card.innerText.includes("确认删除"));
      const hasForm = Boolean(card?.querySelector("form input"));
      card?.querySelector('[aria-label="删除笔记 短笔记：导数定义"]')?.click();
      return { confirmVisible, hasForm };
    })()`);
    check(
      "5a. 笔记卡片整卡可点：点标题进入编辑，图标/标签/删除确认互不误触",
      cardTitleClick.ok && cardTitleClick.cursor === "pointer"
        && cardEditing.hasForm && cardEditing.title === "短笔记：导数定义"
        && cardEditing.cursorWhileEditing !== "pointer"
        && cardTagClick.clicked && cardTagResult.filterActive && !cardTagResult.hasForm
        && cardIconClick.clicked && cardIconOpen.hasForm && cardIconClosed
        && cardDeleteClick.clicked && cardDeleteResult.confirmVisible && !cardDeleteResult.hasForm,
      JSON.stringify({ cardTitleClick, cardEditing, cardTagClick, cardTagResult, cardIconClick, cardIconOpen, cardIconClosed, cardDeleteClick, cardDeleteResult }),
    );

    // 5b (P1-1 / 第⑤条): AI assistant tab before any model is configured — input is
    // disabled, only two setup CTAs, example Q&A instead of a setup wall, and no
    // raw `==` cloze syntax exposed on quick-prompt labels.
    await evaluate(`(() => { const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.trim() === "AI 助教"); tab?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="ai-unconfigured"]')`, "ai unconfigured state");
    await sleep(200);
    const aiUnconfigured = await evaluate(`(() => {
      const section = document.querySelector("section[aria-labelledby='ai-heading']");
      const hero = document.querySelector('[data-testid="ai-unconfigured"]');
      const input = document.querySelector('input[aria-label="向 AI 助教提问"]');
      const sendBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "发送");
      const quick = [...document.querySelectorAll("button")].filter((b) => ["出 3 道自测题", "提炼挖空要点", "总结易错点"].includes(b.textContent.trim()));
      const text = section ? section.innerText : "";
      return {
        hero: Boolean(hero),
        heroText: hero ? hero.innerText.replace(/\\s+/g, " ") : "",
        examples: hero ? hero.querySelectorAll("li").length : 0,
        inputDisabled: Boolean(input && input.disabled),
        inputPlaceholder: input?.getAttribute("placeholder") || "",
        sendDisabled: Boolean(sendBtn && sendBtn.disabled),
        quickCount: quick.length,
        quickAllDisabled: quick.length === 3 && quick.every((b) => b.disabled),
        quickLabels: quick.map((b) => b.textContent.trim()),
        hasSetupWall: text.includes("三步开始使用") || text.includes("先完成上方配置") || text.includes("当前模型："),
        exposesClozeSyntax: text.includes("=="),
        hasNewConversation: [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "新对话"),
      };
    })()`);
    check(
      "5b. AI 未配置态：输入框禁用、只留两个配置 CTA、3 条示例问答，快捷标签不暴露 == 语法",
      aiUnconfigured.hero && aiUnconfigured.examples === 3
        && aiUnconfigured.heroText.includes("一键配置本地 Ollama") && aiUnconfigured.heroText.includes("我有网关地址")
        && aiUnconfigured.inputDisabled && aiUnconfigured.inputPlaceholder.includes("配置模型后")
        && aiUnconfigured.sendDisabled && aiUnconfigured.quickCount === 3 && aiUnconfigured.quickAllDisabled
        && aiUnconfigured.quickLabels.includes("提炼挖空要点")
        && !aiUnconfigured.hasSetupWall && !aiUnconfigured.exposesClozeSyntax
        && !aiUnconfigured.hasNewConversation,
      JSON.stringify(aiUnconfigured),
    );

    // v2.0 Batch 4：AI 配置页「3 秒选方案」三选一卡片 + Ollama 一键探测
    const aiQuickstartUi = await evaluate(`(() => {
      const cards = document.querySelector('[data-testid="ai-quickstart-cards"]');
      const text = (cards?.innerText || "").replace(/\\s+/g, " ");
      return {
        exists: Boolean(cards),
        title: text.includes("3 秒选择适合你的 AI 方案"),
        free: Boolean(cards?.querySelector('[data-testid="ai-quickstart-free"]')),
        ollama: Boolean(cards?.querySelector('[data-testid="ai-quickstart-ollama"]')),
        api: Boolean(cards?.querySelector('[data-testid="ai-quickstart-api"]')),
        freeHint: text.includes("无需申请 Key，零费用可用"),
        presets: ["deepseek", "siliconflow", "bailian", "openrouter"].filter((id) => Boolean(cards?.querySelector('[data-testid="ai-quickstart-preset-' + id + '"]'))),
        probeBtn: Boolean(cards?.querySelector('[data-testid="ai-ollama-probe"]')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="ai-ollama-probe"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="ai-ollama-models"]')`, "ollama models detected");
    await sleep(120);
    const aiOllamaProbeUi = await evaluate(`(() => {
      const section = document.querySelector("section[aria-labelledby='ai-heading']");
      const inputs = [...section.querySelectorAll("form input")];
      const byPlaceholder = (p) => inputs.find((i) => (i.getAttribute("placeholder") || "").includes(p));
      const models = section.querySelector('[data-testid="ai-ollama-models"]');
      const status = section.querySelector('[data-testid="ai-ollama-probe-status"]');
      return {
        status: status?.innerText || "",
        modelOptions: models ? models.querySelectorAll("option").length : 0,
        selectedModel: models?.value || "",
        formBaseUrl: byPlaceholder("Base URL")?.value || "",
        formModel: byPlaceholder("模型名")?.value || "",
        saveQuick: Boolean(section.querySelector('[data-testid="ai-ollama-save-default"]')),
        fetched: (window.__qaState.fetchedUrls || []).includes("http://127.0.0.1:11434/api/tags"),
      };
    })()`);
    check(
      "v2.0 Batch 4 AI 配置页「3 秒选方案」：三选一卡片（免费网页 / Ollama 离线 / API 直连）与 Ollama 一键探测并预填模型",
      aiQuickstartUi.exists && aiQuickstartUi.title && aiQuickstartUi.free && aiQuickstartUi.ollama && aiQuickstartUi.api
        && aiQuickstartUi.freeHint && aiQuickstartUi.probeBtn && aiQuickstartUi.presets.length === 4
        && aiOllamaProbeUi.status.includes("已检测到 Ollama")
        && aiOllamaProbeUi.modelOptions === 2 && aiOllamaProbeUi.selectedModel === "qwen2.5:7b"
        && aiOllamaProbeUi.formBaseUrl === "http://127.0.0.1:11434/v1"
        && aiOllamaProbeUi.formModel === "qwen2.5:7b"
        && aiOllamaProbeUi.saveQuick && aiOllamaProbeUi.fetched,
      JSON.stringify({ aiQuickstartUi, aiOllamaProbeUi }),
    );

    // 5c: the two CTAs prefill the form; saving switches to the normal ready state.
    await evaluate(`document.querySelector('[data-testid="ai-setup-ollama"]')?.click()`);
    await sleep(200);
    const aiPresetOllama = await evaluate(`(() => {
      const section = document.querySelector("section[aria-labelledby='ai-heading']");
      const inputs = [...section.querySelectorAll("form input")];
      const byPlaceholder = (p) => inputs.find((i) => (i.getAttribute("placeholder") || "").includes(p));
      return {
        name: byPlaceholder("配置名称")?.value || "",
        model: byPlaceholder("模型名")?.value || "",
        baseUrl: byPlaceholder("Base URL")?.value || "",
        hint: section.innerText.includes("已填入本地 Ollama 默认配置"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="ai-setup-gateway"]')?.click()`);
    await sleep(150);
    const aiPresetGateway = await evaluate(`(() => {
      const section = document.querySelector("section[aria-labelledby='ai-heading']");
      const inputs = [...section.querySelectorAll("form input")];
      const byPlaceholder = (p) => inputs.find((i) => (i.getAttribute("placeholder") || "").includes(p));
      return {
        name: byPlaceholder("配置名称")?.value || "",
        baseUrl: byPlaceholder("Base URL")?.value || "",
        hint: section.innerText.includes("已填入网关示例"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="ai-setup-ollama"]')?.click()`);
    await sleep(150);
    const aiSaveClick = await evaluate(`(() => {
      const section = document.querySelector("section[aria-labelledby='ai-heading']");
      const saveBtn = [...section.querySelectorAll("form button")].find((b) => b.textContent.trim() === "保存配置");
      saveBtn?.click();
      return { clicked: Boolean(saveBtn) };
    })()`);
    await waitFor(`!document.querySelector('[data-testid="ai-unconfigured"]')`, "ai configured state");
    await sleep(250);
    const aiConfigured = await evaluate(`(() => {
      const section = document.querySelector("section[aria-labelledby='ai-heading']");
      const input = document.querySelector('input[aria-label="向 AI 助教提问"]');
      const sendBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "发送");
      const quick = [...document.querySelectorAll("button")].filter((b) => ["出 3 道自测题", "提炼挖空要点", "总结易错点"].includes(b.textContent.trim()));
      const select = section?.querySelector("select");
      const text = section ? section.innerText : "";
      return {
        inputDisabled: Boolean(input && input.disabled),
        inputPlaceholder: input?.getAttribute("placeholder") || "",
        sendDisabledWhenEmpty: Boolean(sendBtn && sendBtn.disabled),
        quickEnabled: quick.length === 3 && quick.every((b) => !b.disabled),
        modelText: select ? select.options[select.selectedIndex]?.textContent || "" : "",
        hasConfigBtn: [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "配置模型 / 网关"),
        hasNewConversation: [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "新对话"),
        hasModelBar: text.includes("当前模型：") && text.includes("测试连通性"),
        callsSaved: window.__qaCalls.includes("save_ai_provider"),
      };
    })()`);
    check(
      "5c. AI 配置流程：两个 CTA 预填表单，保存后输入框恢复可用并显示当前模型",
      aiPresetOllama.name === "本地 Ollama" && aiPresetOllama.model === "qwen2.5:7b"
        && aiPresetOllama.baseUrl === "http://localhost:11434/v1" && aiPresetOllama.hint
        && aiPresetGateway.name === "订阅兼容网关" && aiPresetGateway.baseUrl === "http://localhost:8080/v1" && aiPresetGateway.hint
        && aiSaveClick.clicked
        && !aiConfigured.inputDisabled && aiConfigured.inputPlaceholder.includes("例如")
        && aiConfigured.sendDisabledWhenEmpty && aiConfigured.quickEnabled
        && aiConfigured.modelText.includes("本地 Ollama") && aiConfigured.modelText.includes("qwen2.5:7b")
        && aiConfigured.hasConfigBtn && aiConfigured.hasNewConversation && aiConfigured.hasModelBar
        && aiConfigured.callsSaved,
      JSON.stringify({ aiPresetOllama, aiPresetGateway, aiSaveClick, aiConfigured }),
    );

    // SG-04: Ctrl+K 检索的「其他命中」——闪卡 / 摘录 / 文档 / 批注，点击跳到对应工作区。
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`document.querySelector('#note-search-input')`, "note search input");
    await evaluate(`(() => {
      const input = document.querySelector('#note-search-input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '泰勒');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(`document.querySelector('[data-testid="search-extra-hits"]')`, "workspace extra hits");
    const extra = await evaluate(`(() => {
      const box = document.querySelector('[data-testid="search-extra-hits"]');
      return {
        text: (box?.innerText || "").replace(/\\s+/g, " ").trim(),
        hasFlashcard: Boolean(box?.querySelector('[data-testid="search-extra-flashcard"]')),
      };
    })()`);
    check(
      "8a. 全库检索「其他命中」：闪卡 / 摘录 / 文档 / 批注，带类型与课程标签",
      extra.hasFlashcard && extra.text.includes("其他命中") && extra.text.includes("闪卡")
        && extra.text.includes("高等数学") && extra.text.includes("泰勒公式的展开点"),
      JSON.stringify(extra),
    );
    await evaluate(`document.querySelector('[data-testid="search-extra-flashcard"]')?.click()`);
    await sleep(450);
    const jumped = await evaluate(`(() => {
      const nav = document.querySelector('nav[aria-label="主工作区切换"]');
      const active = nav ? [...nav.querySelectorAll('button')].find((b) => b.getAttribute("aria-current") === "page") : null;
      return { active: active ? active.textContent.trim() : "", query: document.querySelector('#note-search-input')?.value ?? "gone" };
    })()`);
    check(
      "8b. 点「其他命中」里的闪卡：切到闪卡工作区并清空搜索框",
      jumped.active.startsWith("闪卡") && (jumped.query === "gone" || jumped.query === ""),
      JSON.stringify(jumped),
    );
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await sleep(300);

    // SG-06: deadline checklist on the notes home (mock has one overdue + one due in 2 days).
    await waitFor(`document.querySelector('[data-testid="deadline-strip"]')`, "deadline strip");
    await waitFor(`document.querySelectorAll('[data-testid="deadline-item"]').length === 2`, "deadline rows");
    const deadlineBoot = await evaluate(`(() => {
      const strip = document.querySelector('[data-testid="deadline-strip"]');
      const items = [...strip.querySelectorAll('[data-testid="deadline-item"]')];
      return {
        count: items.length,
        text: strip.innerText.replace(/\\s+/g, " ").trim(),
        firstBadge: items[0]?.querySelector('[data-testid="deadline-badge"]')?.textContent.trim() || "",
        secondBadge: items[1]?.querySelector('[data-testid="deadline-badge"]')?.textContent.trim() || "",
      };
    })()`);
    check(
      "SG-06 首页截止事项条：逾期标红、3 天内标黄并显示相对文案",
      deadlineBoot.count === 2 && deadlineBoot.text.includes("课程设计") && deadlineBoot.text.includes("第三章习题")
        && deadlineBoot.firstBadge === "已逾期 1 天" && deadlineBoot.secondBadge === "2 天后截止",
      JSON.stringify(deadlineBoot),
    );

    await evaluate(`document.querySelector('[data-testid="deadline-add-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="deadline-form"]')`, "deadline form");
    const futureDate = await evaluate(`(() => { const d = new Date(); d.setDate(d.getDate() + 5); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); })()`);
    await evaluate(`(() => {
      const setValue = (el, value) => {
        const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      setValue(document.querySelector('[data-testid="deadline-title-input"]'), "期中考试");
      setValue(document.querySelector('[data-testid="deadline-date-input"]'), ${JSON.stringify(futureDate)});
      setValue(document.querySelector('[data-testid="deadline-course-select"]'), "c1");
    })()`);
    await sleep(80);
    await evaluate(`document.querySelector('[data-testid="deadline-submit"]')?.click()`);
    await waitFor(`[...document.querySelectorAll('[data-testid="deadline-item"]')].some((el) => el.innerText.includes("期中考试"))`, "new deadline row");
    const deadlineAdded = await evaluate(`(() => {
      const item = window.__qaState.deadlines.find((d) => d.title === "期中考试");
      const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("期中考试"));
      return { saved: Boolean(item), courseId: item?.courseId || "", dueDate: item?.dueDate || "", badge: row?.querySelector('[data-testid="deadline-badge"]')?.textContent.trim() || "" };
    })()`);
    check(
      "SG-06 新增截止事项：标题 / 课程 / 日期落库并显示「5 天后」",
      deadlineAdded.saved && deadlineAdded.courseId === "c1" && deadlineAdded.dueDate === futureDate && deadlineAdded.badge === "5 天后",
      JSON.stringify(deadlineAdded),
    );

    await evaluate(`(() => { const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("第三章习题")); row?.querySelector('[data-testid="deadline-toggle"]')?.click(); })()`);
    await waitFor(`![...document.querySelectorAll('[data-testid="deadline-item"]')].some((el) => el.innerText.includes("第三章习题"))`, "done deadline hidden from open list");
    const deadlineDone = await evaluate(`(() => {
      const strip = document.querySelector('[data-testid="deadline-strip"]');
      const item = window.__qaState.deadlines.find((d) => d.id === "dl1");
      return { done: Boolean(item?.done), text: strip.innerText.replace(/\\s+/g, " ") };
    })()`);
    check(
      "SG-06 勾选完成后从未完成列表移除并出现「已完成」入口",
      deadlineDone.done && deadlineDone.text.includes("已完成 (1)"),
      JSON.stringify(deadlineDone),
    );

    await evaluate(`(() => { const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("期中考试")); row?.querySelector('[data-testid="deadline-delete"]')?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="deadline-delete-confirm"]')`, "deadline delete confirm");
    await evaluate(`document.querySelector('[data-testid="deadline-delete-confirm"]')?.click()`);
    await waitFor(`![...document.querySelectorAll('[data-testid="deadline-item"]')].some((el) => el.innerText.includes("期中考试"))`, "deadline removed");
    const deadlineDeleted = await evaluate(`window.__qaState.deadlines.some((d) => d.title === "期中考试")`);
    check("SG-06 二次确认后删除截止事项", deadlineDeleted === false, String(deadlineDeleted));

    // v1.1.1 双击删除键快捷删除：第一次点击点亮确认态，2 秒内再点同一个删除按钮直接删除。
    await evaluate(`document.querySelector('[data-testid="deadline-add-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="deadline-form"]')`, "deadline form for double delete");
    await evaluate(`(() => {
      const setValue = (el, value) => {
        const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      setValue(document.querySelector('[data-testid="deadline-title-input"]'), "双击删除测试");
      setValue(document.querySelector('[data-testid="deadline-date-input"]'), ${JSON.stringify(futureDate)});
    })()`);
    await sleep(80);
    await evaluate(`document.querySelector('[data-testid="deadline-submit"]')?.click()`);
    await waitFor(`[...document.querySelectorAll('[data-testid="deadline-item"]')].some((el) => el.innerText.includes("双击删除测试"))`, "double-click deadline row");
    await evaluate(`(() => { const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("双击删除测试")); row?.querySelector('[data-testid="deadline-delete"]')?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="deadline-delete-confirm"]')`, "first click arms deadline delete");
    const doubleClickArmed = await evaluate(`(() => {
      const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("双击删除测试"));
      const del = row?.querySelector('[data-testid="deadline-delete"]');
      return {
        stillThere: Boolean(row),
        hasConfirm: Boolean(row?.querySelector('[data-testid="deadline-delete-confirm"]')),
        expanded: del?.getAttribute("aria-expanded") || "",
        title: del?.getAttribute("title") || "",
      };
    })()`);
    await evaluate(`(() => { const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("双击删除测试")); row?.querySelector('[data-testid="deadline-delete"]')?.click(); })()`);
    await waitFor(`![...document.querySelectorAll('[data-testid="deadline-item"]')].some((el) => el.innerText.includes("双击删除测试"))`, "deadline removed by second click");
    const doubleClickDone = await evaluate(`({
      removed: !window.__qaState.deadlines.some((d) => d.title === "双击删除测试"),
      confirmGone: !document.querySelector('[data-testid="deadline-delete-confirm"]'),
      toast: [...document.querySelectorAll('[role="status"]')].some((el) => el.textContent.includes("截止事项")),
    })`);
    check(
      "v1.1.1 双击删除键：首击点亮确认态（不删除），2 秒内再点同一按钮直接删除并保留提示",
      doubleClickArmed.stillThere && doubleClickArmed.hasConfirm && doubleClickArmed.expanded === "true"
        && doubleClickArmed.title.includes("再点一次直接删除")
        && doubleClickDone.removed && doubleClickDone.confirmGone,
      JSON.stringify({ doubleClickArmed, doubleClickDone }),
    );

    // SG-05 + SG-07: mistake note with 错因 tag → 只看未掌握 → 生成闪卡.
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "写笔记"); btn?.click(); })()`);
    await waitFor(`document.querySelector('#create-note-form')`, "create note form");
    await evaluate(`(() => {
      const form = document.querySelector('#create-note-form');
      const setValue = (el, value) => {
        const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      const inputs = [...form.querySelectorAll("input")];
      setValue(inputs[0], "错题：矩阵的秩求错");
      setValue(form.querySelector("textarea"), "把行阶梯形的非零行数数错了，正确做法是先做初等行变换再数非零行。");
      const selects = [...form.querySelectorAll("select")];
      setValue(selects[selects.length - 1], "mistake");
    })()`);
    await waitFor(`document.querySelector('[data-testid="mistake-reason-picker"]')`, "mistake reason picker");
    await evaluate(`document.querySelector('[data-testid="mistake-reason-计算失误"]')?.click()`);
    await sleep(80);
    await evaluate(`document.querySelector('#create-note-form button[type="submit"]')?.click()`);
    await waitFor(`[...document.querySelectorAll('article')].some((el) => el.innerText.includes("错题：矩阵的秩求错"))`, "mistake note card");
    const mistakeCard = await evaluate(`(() => {
      const note = window.__qaState.notes.find((n) => n.title === "错题：矩阵的秩求错");
      const card = [...document.querySelectorAll("article")].find((el) => el.innerText.includes("错题：矩阵的秩求错"));
      const mastery = card?.querySelector('[data-testid="mistake-mastery"]');
      return { id: note?.id || "", tags: note?.tags || [], text: (card?.innerText || "").replace(/\\s+/g, " "), mastery: mastery?.textContent.trim() || "", state: mastery?.getAttribute("data-state") || "" };
    })()`);
    check(
      "SG-05 错题笔记：保存错因标签，卡片显示「错因：计算失误」与「未掌握 · 尚无闪卡」",
      mistakeCard.id && mistakeCard.tags.includes("错因：计算失误") && mistakeCard.text.includes("错因：计算失误")
        && mistakeCard.mastery.includes("未掌握 · 尚无闪卡") && mistakeCard.state === "none",
      JSON.stringify(mistakeCard),
    );

    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith("错题 (")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="mistake-unmastered-toggle"]')`, "unmastered toggle");
    await evaluate(`document.querySelector('[data-testid="mistake-unmastered-toggle"]')?.click()`);
    await sleep(120);
    const mistakeFilter = await evaluate(`(() => {
      const toggle = document.querySelector('[data-testid="mistake-unmastered-toggle"]');
      return {
        pressed: toggle?.getAttribute("aria-pressed") || "",
        label: toggle?.textContent.trim() || "",
        visible: [...document.querySelectorAll('article')].some((el) => el.innerText.includes("错题：矩阵的秩求错")),
      };
    })()`);
    check(
      "SG-05 「错题」筛选下可切「只看未掌握 (1)」，未掌握错题保持可见",
      mistakeFilter.pressed === "true" && mistakeFilter.label.includes("只看未掌握 (1)") && mistakeFilter.visible,
      JSON.stringify(mistakeFilter),
    );

    await evaluate(`document.querySelector('[data-testid="note-to-flashcard-${mistakeCard.id}"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="flashcard-draft-dialog"]')`, "flashcard draft dialog");
    const noteDraft = await evaluate(`(() => ({
      front: document.querySelector('[data-testid="flashcard-draft-front"]')?.value || "",
      back: document.querySelector('[data-testid="flashcard-draft-back"]')?.value || "",
      source: document.querySelector('[data-testid="flashcard-draft-dialog"]')?.innerText.includes("笔记《错题：矩阵的秩求错》") || false,
    }))()`);
    check(
      "SG-07 笔记生成闪卡：预览弹窗默认正面为标题、背面为正文",
      noteDraft.front === "错题：矩阵的秩求错" && noteDraft.back.includes("正确做法是先做初等行变换") && noteDraft.source,
      JSON.stringify(noteDraft),
    );
    await evaluate(`document.querySelector('[data-testid="flashcard-draft-save"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="flashcard-draft-dialog"]')`, "draft dialog closed");
    await waitFor(`(() => { const card = [...document.querySelectorAll("article")].find((el) => el.innerText.includes("错题：矩阵的秩求错")); return card?.querySelector('[data-testid="mistake-mastery"]')?.getAttribute("data-state") === "learning"; })()`, "mistake mastery refreshed");
    const noteToCard = await evaluate(`(() => {
      const note = window.__qaState.notes.find((n) => n.title === "错题：矩阵的秩求错");
      const card = window.__qaState.flashcards.find((c) => c.noteId === note?.id);
      const mastery = [...document.querySelectorAll("article")].find((el) => el.innerText.includes("错题：矩阵的秩求错"))?.querySelector('[data-testid="mistake-mastery"]');
      return { cardExists: Boolean(card), sourceType: card?.sourceType || "", front: card?.frontMd || "", mastery: mastery?.textContent.trim() || "" };
    })()`);
    check(
      "SG-07 笔记生成闪卡：保存后落库（noteId 关联、manual），错题掌握状态变为「复习中 1 张」",
      noteToCard.cardExists && noteToCard.sourceType === "manual" && noteToCard.front === "错题：矩阵的秩求错"
        && noteToCard.mastery.includes("未掌握 · 复习中 1 张"),
      JSON.stringify(noteToCard),
    );

    // v1.3 Batch 2: structured mistake note → cover solution → reveal → FSRS rating.
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "写笔记"); btn?.click(); })()`);
    await waitFor(`document.querySelector('#create-note-form')`, "create note form for structured mistake");
    await evaluate(`(() => {
      const form = document.querySelector('#create-note-form');
      const setValue = (el, value) => {
        const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      const inputs = [...form.querySelectorAll("input")];
      setValue(inputs[0], "错题：极限未定式");
      setValue(form.querySelector("textarea"), "## 题干\\n\\n求极限：当 x 趋近 0 时，sin x / x 的极限是多少？\\n\\n## 解析\\n\\n用等价无穷小：sin x ~ x，所以极限为 1。");
      const selects = [...form.querySelectorAll("select")];
      setValue(selects[selects.length - 1], "mistake");
    })()`);
    await waitFor(`document.querySelector('[data-testid="mistake-reason-picker"]')`, "mistake reason picker for structured note");
    await evaluate(`document.querySelector('[data-testid="mistake-reason-概念不清"]')?.click()`);
    await sleep(80);
    await evaluate(`document.querySelector('#create-note-form button[type="submit"]')?.click()`);
    await waitFor(`[...document.querySelectorAll('article')].some((el) => el.innerText.includes("错题：极限未定式"))`, "structured mistake note card");
    const structuredMistake = await evaluate(`(() => {
      const note = window.__qaState.notes.find((n) => n.title === "错题：极限未定式");
      return { id: note?.id || "", contentMd: note?.contentMd || "", tags: note?.tags || [] };
    })()`);

    const practiceEntry = await evaluate(`(() => {
      const practice = document.querySelector('[data-testid="mistake-practice-open"]');
      const print = document.querySelector('[data-testid="mistake-print-open"]');
      return { practiceText: practice?.textContent?.trim() || "", hasPrint: Boolean(print) };
    })()`);
    check(
      "v1.3 错题重刷入口：存在错题时顶部显示「错题重刷 (N)」与「导出错题卷」",
      practiceEntry.practiceText.includes("错题重刷 (2)") && practiceEntry.hasPrint,
      JSON.stringify(practiceEntry),
    );

    await evaluate(`document.querySelector('[data-testid="mistake-practice-open"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="mistake-practice-modal"]')`, "mistake practice modal");
    const practiceStage1 = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="mistake-practice-modal"]');
      const text = modal?.innerText || "";
      return {
        progress: document.querySelector('[data-testid="mistake-practice-progress"]')?.textContent?.trim() || "",
        course: document.querySelector('[data-testid="mistake-practice-course"]')?.textContent?.trim() || "",
        reason: modal?.querySelector('[data-testid="mistake-practice-reason"]')?.textContent?.trim() || "",
        mastery: document.querySelector('[data-testid="mistake-practice-mastery"]')?.textContent?.trim() || "",
        hasStem: text.includes("求极限：当 x 趋近 0 时"),
        hidesSolution: !text.includes("等价无穷小：sin x ~ x"),
        hasReveal: Boolean(document.querySelector('[data-testid="mistake-reveal-btn"]')),
      };
    })()`);
    check(
      "v1.3 错题重刷阶段 1：遮盖解析只渲染题干，顶部展示进度 / 课程 / 错因 / 掌握状态",
      practiceStage1.progress.includes("第 1 / 2 题") && practiceStage1.course === "高等数学"
        && practiceStage1.reason.includes("错因：概念不清") && practiceStage1.mastery.includes("尚无闪卡")
        && practiceStage1.hasStem && practiceStage1.hidesSolution && practiceStage1.hasReveal,
      JSON.stringify(practiceStage1),
    );

    await evaluate(`document.querySelector('[data-testid="mistake-draft-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="mistake-draft-input"]')`, "mistake draft textarea");
    await evaluate(`(() => {
      const area = document.querySelector('[data-testid="mistake-draft-input"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(area, "用重要极限或等价无穷小");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }))`);
    await waitFor(`document.querySelector('[data-testid="mistake-practice-solution"]')`, "solution revealed by Space");
    const practiceStage2 = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="mistake-practice-modal"]');
      return {
        solution: document.querySelector('[data-testid="mistake-solution-body"]')?.innerText || "",
        ratingButtons: modal?.querySelectorAll('[data-testid^="mistake-rate-"]').length || 0,
        draftKept: modal?.querySelector('[data-testid="mistake-draft-input"]')?.value || "",
      };
    })()`);
    check(
      "v1.3 错题重刷阶段 2：Space 揭晓解析，展示 1–4 评分按钮且保留自测草稿",
      practiceStage2.solution.includes("等价无穷小") && practiceStage2.ratingButtons === 4
        && practiceStage2.draftKept === "用重要极限或等价无穷小",
      JSON.stringify(practiceStage2),
    );

    await evaluate(`document.querySelector('[data-testid="mistake-rate-3"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="mistake-practice-progress"]')?.textContent || "").includes("第 2 / 2 题")`, "advance to second mistake after rating");
    const autoCard = await evaluate(`(() => {
      const cards = window.__qaState.flashcards.filter((c) => c.noteId === ${JSON.stringify(structuredMistake.id)});
      return { count: cards.length, state: cards[0]?.state ?? -1, reps: cards[0]?.reps ?? 0, back: cards[0]?.backMd || "" };
    })()`);
    check(
      "v1.3 错题重刷评分：无关联闪卡时自动建卡（noteId 关联）并立即写入 FSRS 调度",
      autoCard.count === 1 && autoCard.state === 2 && autoCard.reps >= 1 && autoCard.back.includes("等价无穷小"),
      JSON.stringify(autoCard),
    );

    await evaluate(`document.querySelector('[data-testid="mistake-reveal-btn"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="mistake-supplement-input"]')`, "supplement input for empty solution");
    const emptySolutionUi = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="mistake-practice-modal"]');
      return {
        hasInput: Boolean(modal?.querySelector('[data-testid="mistake-supplement-input"]')),
        hasSave: Boolean(modal?.querySelector('[data-testid="mistake-supplement-save"]')),
      };
    })()`);
    check(
      "v1.3 错题重刷：解析为空时提供行内「补充解析」输入框与保存按钮",
      emptySolutionUi.hasInput && emptySolutionUi.hasSave,
      JSON.stringify(emptySolutionUi),
    );
    await evaluate(`document.querySelector('[data-testid="mistake-rate-4"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="mistake-practice-summary"]')`, "mistake practice summary");
    const practiceSummary = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="mistake-practice-modal"]');
      return {
        count: document.querySelector('[data-testid="mistake-practice-count"]')?.textContent?.trim() || "",
        improved: document.querySelector('[data-testid="mistake-practice-improved"]')?.textContent?.replace(/\\s+/g, " ").trim() || "",
        text: modal?.innerText || "",
      };
    })()`);
    check(
      "v1.3 错题重刷总结：展示刷题数 / 掌握提升与返回按钮",
      practiceSummary.count === "2 / 2" && practiceSummary.improved.includes("+")
        && practiceSummary.improved.includes("已掌握") && practiceSummary.text.includes("返回错题本"),
      JSON.stringify(practiceSummary),
    );
    await evaluate(`document.querySelector('[data-testid="mistake-practice-done"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="mistake-practice-modal"]')`, "practice modal closed");

    // v1.3 Batch 2: print mode tabs — 纯题干卷（带答题留白） / 答案解析卷 / 完整笔记.
    await evaluate(`document.querySelector('[data-testid="mistake-unmastered-toggle"]')?.click()`);
    await sleep(120);
    await evaluate(`document.querySelector('[data-testid="mistake-print-open"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="note-print-modal"]')`, "mistake print modal");
    const printStem = await evaluate(`(() => {
      const sheet = document.querySelector('.nf-print-sheet');
      const text = sheet?.innerText || "";
      const boxes = [...document.querySelectorAll('[data-testid^="print-answer-box-"]')];
      return {
        hasTabs: Boolean(document.querySelector('[data-testid="print-mode-tabs"]')),
        stemPressed: document.querySelector('[data-testid="print-mode-stem"]')?.getAttribute("aria-pressed") || "",
        boxes: boxes.length,
        boxClass: boxes[0]?.className || "",
        hasStem: text.includes("求极限：当 x 趋近 0 时"),
        hidesSolution: !text.includes("等价无穷小：sin x ~ x"),
      };
    })()`);
    check(
      "v1.3 错题卷打印：纯题干卷仅输出题干并附带 min-h-[140px] 答题留白框",
      printStem.hasTabs && printStem.stemPressed === "true" && printStem.boxes >= 2
        && printStem.boxClass.includes("min-h-[140px]") && printStem.hasStem && printStem.hidesSolution,
      JSON.stringify(printStem),
    );
    await evaluate(`document.querySelector('[data-testid="print-mode-solution"]')?.click()`);
    await waitFor(`(document.querySelector('.nf-print-sheet')?.innerText || "").includes("等价无穷小：sin x ~ x")`, "solution print mode rendered");
    const printSolution = await evaluate(`(() => {
      const text = document.querySelector('.nf-print-sheet')?.innerText || "";
      return {
        pressed: document.querySelector('[data-testid="print-mode-solution"]')?.getAttribute("aria-pressed") || "",
        hasSolution: text.includes("等价无穷小：sin x ~ x"),
        hasNoSolution: text.includes("暂无解析"),
        hidesStem: !text.includes("求极限：当 x 趋近 0 时"),
      };
    })()`);
    check(
      "v1.3 错题卷打印：答案解析卷按题号输出解析，无解析显示「暂无解析」",
      printSolution.pressed === "true" && printSolution.hasSolution && printSolution.hasNoSolution && printSolution.hidesStem,
      JSON.stringify(printSolution),
    );
    await evaluate(`document.querySelector('[data-testid="print-mode-full"]')?.click()`);
    await sleep(120);
    const printFull = await evaluate(`(() => {
      const text = document.querySelector('.nf-print-sheet')?.innerText || "";
      return {
        pressed: document.querySelector('[data-testid="print-mode-full"]')?.getAttribute("aria-pressed") || "",
        hasStem: text.includes("求极限：当 x 趋近 0 时"),
        hasSolution: text.includes("等价无穷小：sin x ~ x"),
      };
    })()`);
    check(
      "v1.3 错题卷打印：可切回「完整笔记」模式恢复题干 + 解析同页输出",
      printFull.pressed === "true" && printFull.hasStem && printFull.hasSolution,
      JSON.stringify(printFull),
    );
    await evaluate(`document.querySelector('button[aria-label="关闭打印预览"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="note-print-modal"]')`, "mistake print modal closed");

    // SG-07: excerpt → flashcard from the document excerpt dialog.
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("阅读")); tab?.click(); })()`);
    await waitFor(`document.querySelector('button[aria-label="查看摘录 线代讲义"]')`, "document excerpt button");
    await evaluate(`document.querySelector('button[aria-label="查看摘录 线代讲义"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="excerpt-to-flashcard-e1"]')`, "excerpt flashcard button");
    await evaluate(`document.querySelector('[data-testid="excerpt-to-flashcard-e1"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="flashcard-draft-dialog"]')`, "excerpt draft dialog");
    const excerptDraft = await evaluate(`(() => ({
      front: document.querySelector('[data-testid="flashcard-draft-front"]')?.value || "",
      back: document.querySelector('[data-testid="flashcard-draft-back"]')?.value || "",
      source: document.querySelector('[data-testid="flashcard-draft-dialog"]')?.innerText.includes("摘录 · 线代讲义 · 第 9 页") || false,
    }))()`);
    check(
      "SG-07 摘录生成闪卡：默认正面取首句、背面为完整摘录并标注来源",
      excerptDraft.front === "由复合映射的定义可知，线性变换是特殊的线性映射。"
        && excerptDraft.back.includes("后面还有更多说明。") && excerptDraft.source,
      JSON.stringify(excerptDraft),
    );
    await evaluate(`document.querySelector('[data-testid="flashcard-draft-save"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="flashcard-draft-dialog"]')`, "excerpt draft closed");
    const excerptToCard = await evaluate(`(() => {
      const card = window.__qaState.flashcards.find((c) => c.excerptId === "e1");
      return { exists: Boolean(card), sourceType: card?.sourceType || "", back: card?.backMd || "" };
    })()`);
    check(
      "SG-07 摘录生成闪卡：保存后落库（excerptId 关联、source_type=excerpt）",
      excerptToCard.exists && excerptToCard.sourceType === "excerpt" && excerptToCard.back.includes("线性变换是特殊的线性映射"),
      JSON.stringify(excerptToCard),
    );
    await evaluate(`document.querySelector('[data-testid="excerpt-dialog-close"]')?.click()`);
    await sleep(150);

    // SG-09: dark mode toggle (top bar + settings preference), persisted to localStorage.
    await evaluate(`document.querySelector('[data-testid="theme-toggle"]')?.click()`);
    await sleep(150);
    const darkOn = await evaluate(`({
      dark: document.documentElement.classList.contains("dark"),
      stored: localStorage.getItem("noteforge:theme"),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      textColor: getComputedStyle(document.body).color,
    })`);
    check(
      "SG-09 顶栏主题按钮切到深色：html.dark 生效、配色翻转并写入本地偏好",
      darkOn.dark && darkOn.stored === "dark" && darkOn.bodyBg === "rgb(20, 28, 43)" && darkOn.textColor === "rgb(242, 246, 251)",
      JSON.stringify(darkOn),
    );

    // SG-08: enable reminder in 设置 → 偏好, set 00:00 so it is already due, banner appears; dismiss hides it.
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置"); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-tab-preferences"]')`, "preferences tab");
    await evaluate(`document.querySelector('[data-testid="settings-tab-preferences"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="theme-panel"]')`, "theme panel");
    const prefUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      return {
        darkPressed: dialog?.querySelector('[data-testid="theme-mode-dark"]')?.getAttribute("aria-pressed") || "",
        hasReminder: Boolean(dialog?.querySelector('[data-testid="reminder-panel"]')),
        reminderChecked: dialog?.querySelector('[data-testid="reminder-enabled"]')?.checked ?? null,
      };
    })()`);
    check(
      "SG-09/SG-08 设置 → 偏好：深色选项处于选中态，含每日复习提醒面板",
      prefUi.darkPressed === "true" && prefUi.hasReminder && prefUi.reminderChecked === false,
      JSON.stringify(prefUi),
    );

    // v1.1.1 全局字号：设置 → 偏好 三档切换，写入 localStorage 与 html[data-font-scale]，
    // 切换后仍满足 ≥12px 与无横向溢出。
    const fontScaleUi = await evaluate(`(() => {
      const panel = document.querySelector("#settings-panel-preferences");
      const btns = ["standard", "large", "xlarge"].map((key) => panel?.querySelector('[data-testid="font-scale-' + key + '"]'));
      const labels = btns.map((b) => (b?.innerText || "").trim());
      const snapshot = () => {
        const root = document.documentElement;
        const meta = document.querySelector("#settings-panel-preferences .text-meta") || document.querySelector(".text-meta");
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let small = 0;
        let node;
        while ((node = walker.nextNode())) {
          const text = (node.textContent || "").trim();
          if (!text) continue;
          const el = node.parentElement;
          if (!el) continue;
          const cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden") continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (el.closest('[aria-hidden="true"]')) continue;
          if (parseFloat(cs.fontSize) < 11.95) small += 1;
        }
        return {
          attr: root.dataset.fontScale || "",
          stored: localStorage.getItem("noteforge:font-scale"),
          metaVar: getComputedStyle(root).getPropertyValue("--text-meta").trim(),
          metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : null,
          overflow: Math.max(root.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          small,
        };
      };
      const result = {
        labels,
        hasGroup: Boolean(panel?.querySelector('[role="group"][aria-labelledby="settings-font-scale-heading"]')),
        initialPressed: btns[0]?.getAttribute("aria-pressed") || "",
        initial: snapshot(),
      };
      btns[1]?.click();
      return result;
    })()`);
    await sleep(180);
    const fontLarge = await evaluate(`(() => {
      const root = document.documentElement;
      const meta = document.querySelector("#settings-panel-preferences .text-meta") || document.querySelector(".text-meta");
      return {
        attr: root.dataset.fontScale || "",
        stored: localStorage.getItem("noteforge:font-scale"),
        metaVar: getComputedStyle(root).getPropertyValue("--text-meta").trim(),
        metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : null,
        pressed: document.querySelector('[data-testid="font-scale-large"]')?.getAttribute("aria-pressed") || "",
        overflow: Math.max(root.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="font-scale-xlarge"]')?.click()`);
    await sleep(180);
    const fontXlarge = await evaluate(`(() => {
      const root = document.documentElement;
      const meta = document.querySelector("#settings-panel-preferences .text-meta") || document.querySelector(".text-meta");
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let small = 0;
      let node;
      while ((node = walker.nextNode())) {
        const text = (node.textContent || "").trim();
        if (!text) continue;
        const el = node.parentElement;
        if (!el) continue;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (el.closest('[aria-hidden="true"]')) continue;
        if (parseFloat(cs.fontSize) < 11.95) small += 1;
      }
      return {
        attr: root.dataset.fontScale || "",
        stored: localStorage.getItem("noteforge:font-scale"),
        metaVar: getComputedStyle(root).getPropertyValue("--text-meta").trim(),
        metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : null,
        overflow: Math.max(root.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
        small,
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="font-scale-standard"]')?.click()`);
    await sleep(180);
    const fontBack = await evaluate(`(() => {
      const root = document.documentElement;
      const meta = document.querySelector("#settings-panel-preferences .text-meta") || document.querySelector(".text-meta");
      return {
        attr: root.dataset.fontScale || "",
        stored: localStorage.getItem("noteforge:font-scale"),
        metaVar: getComputedStyle(root).getPropertyValue("--text-meta").trim(),
        metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : null,
      };
    })()`);
    check(
      "v1.1.1 全局字号：设置 → 偏好 标准 / 偏大 / 超大切换生效并持久化，768 无横向溢出且文字仍 ≥12px",
      JSON.stringify(fontScaleUi.labels) === JSON.stringify(["标准", "偏大", "超大"])
        && fontScaleUi.hasGroup && fontScaleUi.initialPressed === "true"
        && fontScaleUi.initial.attr === "standard" && fontScaleUi.initial.metaVar === "12px" && fontScaleUi.initial.metaPx === 12
        && fontLarge.attr === "large" && fontLarge.stored === "large" && fontLarge.metaVar === "13px" && fontLarge.metaPx === 13
        && fontLarge.pressed === "true" && fontLarge.overflow <= 1
        && fontXlarge.attr === "xlarge" && fontXlarge.stored === "xlarge" && fontXlarge.metaVar === "15px"
        && fontXlarge.metaPx === 15 && fontXlarge.overflow <= 1 && fontXlarge.small === 0
        && fontBack.attr === "standard" && fontBack.stored === "standard" && fontBack.metaVar === "12px" && fontBack.metaPx === 12,
      JSON.stringify({ fontScaleUi, fontLarge, fontXlarge, fontBack }),
    );
    await evaluate(`(() => {
      const box = document.querySelector('[data-testid="reminder-enabled"]');
      box?.click();
      const time = document.querySelector('[data-testid="reminder-time"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(time, "00:00");
      time.dispatchEvent(new Event("input", { bubbles: true }));
      time.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await sleep(200);
    const reminderStored = await evaluate(`localStorage.getItem("noteforge:reminder")`);
    await evaluate(`(() => { const dialog = document.querySelector('[role="dialog"][aria-modal="true"]'); const close = [...(dialog?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "关闭"); close?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="reminder-banner"]')`, "reminder banner");
    const reminderUi = await evaluate(`(() => {
      const banner = document.querySelector('[data-testid="reminder-banner"]');
      return { text: (banner?.innerText || "").replace(/\\s+/g, " ").trim(), hasStart: Boolean(banner?.querySelector('[data-testid="reminder-start"]')), hasDismiss: Boolean(banner?.querySelector('[data-testid="reminder-dismiss"]')) };
    })()`);
    check(
      "SG-08 到点且今日计划未完成：顶部出现提醒条（剩余张数 + 去复习 / 今天不再提醒）",
      Boolean(reminderStored && reminderStored.includes("00:00")) && reminderUi.text.includes("到复习时间了") && reminderUi.text.includes("没完成")
        && reminderUi.hasStart && reminderUi.hasDismiss,
      JSON.stringify({ reminderStored, reminderUi }),
    );
    await evaluate(`document.querySelector('[data-testid="reminder-dismiss"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="reminder-banner"]')`, "reminder banner dismissed");
    const dismissed = await evaluate(`(() => { const d = new Date(); const key = "noteforge:reminder-dismissed:" + d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); return localStorage.getItem(key); })()`);
    check("SG-08 点「今天不再提醒」后提醒条消失并只忽略当天", dismissed === "1", String(dismissed));

    // Back to light theme via settings preference.
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置"); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-tab-preferences"]')`, "preferences tab reopen");
    await evaluate(`document.querySelector('[data-testid="settings-tab-preferences"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="theme-mode-light"]')`, "light option");
    await evaluate(`document.querySelector('[data-testid="theme-mode-light"]')?.click()`);
    await sleep(150);
    const lightBack = await evaluate(`({ dark: document.documentElement.classList.contains("dark"), stored: localStorage.getItem("noteforge:theme") })`);
    check("SG-09 设置里切回浅色：html.dark 移除并持久化 light", lightBack.dark === false && lightBack.stored === "light", JSON.stringify(lightBack));

    // v1.1.1 新手引导可从 设置 → 偏好 重新打开，并在完成（开始使用）后再次关闭。
    const replayEntry = await evaluate(`(() => {
      const panel = document.querySelector("#settings-panel-preferences");
      return {
        hasPanel: Boolean(panel?.querySelector('[data-testid="onboarding-panel"]')),
        hasReplay: Boolean(panel?.querySelector('[data-testid="replay-onboarding"]')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="replay-onboarding"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="onboarding-modal"]')`, "onboarding reopened from preferences");
    const replayOpened = await evaluate(`(() => {
      const m = document.querySelector('[data-testid="onboarding-modal"]');
      return {
        settingsClosed: !document.querySelector('[data-testid="settings-modal"]'),
        indicator: (m?.querySelector('[data-testid="onboarding-step-indicator"]')?.innerText || "").replace(/\\s+/g, " ").trim(),
        title: (m?.querySelector('[data-testid="onboarding-title"]')?.innerText || "").replace(/\\s+/g, " ").trim(),
        storedBeforeFinish: localStorage.getItem("noteforge:onboarding:v1"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-dot-3"]')?.click()`);
    await sleep(120);
    const replayLastNext = await evaluate(`(document.querySelector('[data-testid="onboarding-next"]')?.innerText || "").trim()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-next"]')?.click()`);
    await sleep(180);
    const replayFinished = await evaluate(`({
      gone: !document.querySelector('[data-testid="onboarding-modal"]'),
      stored: localStorage.getItem("noteforge:onboarding:v1"),
    })`);
    check(
      "v1.1.1 新手引导可重新打开：设置 → 偏好入口关闭设置并回到第 1 步，「开始使用」完成并保持已读标记",
      replayEntry.hasPanel && replayEntry.hasReplay
        && replayOpened.settingsClosed && replayOpened.indicator === "第 1 / 4 步" && replayOpened.title === "30 秒上手：手机一拍，变成带原题跳链的错题与闪卡"
        && replayOpened.storedBeforeFinish === "1" && replayLastNext === "开始使用"
        && replayFinished.gone && replayFinished.stored === "1",
      JSON.stringify({ replayEntry, replayOpened, replayLastNext, replayFinished }),
    );
    await evaluate(`(() => { const dialog = document.querySelector('[role="dialog"][aria-modal="true"]'); const close = [...(dialog?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "关闭"); close?.click(); })()`);
    await sleep(200);

    // Harness bridge: queue panel, sending flashcards, MCP connect info, cancel.
    await evaluate(`document.querySelector('[data-testid="harness-open-btn"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="harness-panel"]')`, "harness panel");
    await sleep(250);
    const harnessUi = await evaluate(`(() => {
      const panel = document.querySelector('[data-testid="harness-panel"]');
      const rows = [...(panel?.querySelectorAll('[data-testid="harness-task-row"]') || [])];
      const doneRow = rows.find((row) => row.getAttribute("data-status") === "done");
      const pendingRow = rows.find((row) => row.getAttribute("data-status") === "pending");
      return {
        badge: document.querySelector('[data-testid="harness-badge"]')?.textContent || "",
        rows: rows.map((row) => row.getAttribute("data-status")),
        doneText: doneRow?.innerText || "",
        hasOpenNote: Boolean(doneRow?.querySelector('[data-testid="harness-open-note"]')),
        pendingHasCancel: Boolean(pendingRow?.querySelector('[data-testid="harness-task-cancel"]')),
      };
    })()`);
    check(
      "H1 Harness 面板：顶栏徽标显示等待数，队列区分已完成/等待中并展示写回结果",
      harnessUi.badge === "1" && harnessUi.rows.length === 2 && harnessUi.rows.includes("done") && harnessUi.rows.includes("pending")
        && harnessUi.hasOpenNote && harnessUi.doneText.includes("矩阵的秩：解答") && harnessUi.doneText.includes("新增 2 张闪卡") && harnessUi.pendingHasCancel,
      JSON.stringify(harnessUi),
    );
    await evaluate(`document.querySelector('[data-testid="harness-tab-flashcards"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="harness-card-checkbox"]')`, "harness flashcard list");
    const cardCount = await evaluate(`document.querySelectorAll('[data-testid="harness-card-checkbox"]').length`);
    await evaluate(`(() => {
      document.querySelector('[data-testid="harness-card-checkbox"]')?.click();
      const area = document.querySelector('[data-testid="harness-instruction"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(area, "补全背面推导");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(150);
    await evaluate(`document.querySelector('[data-testid="harness-send-cards"]')?.click()`);
    await waitFor(`window.__qaState.harnessTasks.length === 3`, "harness task created");
    await waitFor(`document.querySelector('[data-testid="harness-task-list"]')`, "queue after send");
    const createdTask = await evaluate(`(() => { const t = window.__qaState.harnessTasks[0]; return { title: t.title, questionMd: t.questionMd, flashcardCount: t.flashcardCount, status: t.status }; })()`);
    check(
      "H2 发送闪卡到待整理队列：勾选闪卡 + 补充要求生成任务并回到队列",
      cardCount >= 6 && createdTask.status === "pending" && createdTask.flashcardCount === 1 && createdTask.questionMd === "补全背面推导" && createdTask.title.includes("整理 1 张闪卡"),
      JSON.stringify({ cardCount, createdTask }),
    );
    // v2.5.0 Batch 3：默认学习模式的「连接电脑」页签改为图形化向导，旧的 MCP 配置块 / 自检 / HTTP 卡片
    // 只在 Developer 模式展示；这里切到 Developer 模式验证原有 MCP 接入细节完整保留（v25_modes 覆盖默认模式）。
    await evaluate(`(() => { localStorage.setItem("noteforge:developer-mode", "1"); window.dispatchEvent(new Event("noteforge:developer-mode-change")); })()`);
    await sleep(150);
    await evaluate(`document.querySelector('[data-testid="harness-tab-connect"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="harness-copy-workbuddy"]')`, "harness connect tab");
    const connectUi = await evaluate(`(() => {
      const panel = document.querySelector('[data-testid="harness-panel"]');
      const text = panel?.innerText || "";
      return {
        hasWorkbuddy: Boolean(panel?.querySelector('[data-testid="harness-copy-workbuddy"]')),
        hasDsh: Boolean(panel?.querySelector('[data-testid="harness-copy-dsh"]')),
        hasPrompt: Boolean(panel?.querySelector('[data-testid="harness-copy-prompt"]')),
        hasExe: text.includes("noteforge-mcp.exe"),
        hasTools: text.includes("save_markdown_note") && text.includes("create_flashcards") && text.includes("render_pdf_page"),
        hasSelfTest: Boolean(panel?.querySelector('[data-testid="harness-self-test"]')),
        hasHttpCard: Boolean(panel?.querySelector('[data-testid="harness-http-card"]')),
      };
    })()`);
    check(
      "H3 接入 Harness 页：展示 MCP 可执行文件、核心工具与 WorkBuddy / DeepSeek Harness 可复制配置",
      connectUi.hasWorkbuddy && connectUi.hasDsh && connectUi.hasPrompt && connectUi.hasExe && connectUi.hasTools && connectUi.hasSelfTest && connectUi.hasHttpCard,
      JSON.stringify(connectUi),
    );
    await evaluate(`document.querySelector('[data-testid="harness-http-toggle"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="harness-copy-http-gemini"]'))`, "http mcp configs after start");
    await evaluate(`document.querySelector('[data-testid="harness-self-test"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="harness-self-test-result"]')?.innerText || "").length > 0`, "mcp self test result");
    const httpUi = await evaluate(`(() => ({
      selfTestText: document.querySelector('[data-testid="harness-self-test-result"]')?.innerText || "",
      hasWb: Boolean(document.querySelector('[data-testid="harness-copy-http-workbuddy"]')),
      hasGemini: Boolean(document.querySelector('[data-testid="harness-copy-http-gemini"]')),
      hasClaude: Boolean(document.querySelector('[data-testid="harness-copy-http-claude"]')),
    }))()`);
    check(
      "H3b MCP 自检与 Streamable HTTP：自检结果渲染，启动 HTTP 后展示 WorkBuddy / Gemini CLI / Claude Code 配置",
      httpUi.selfTestText.includes("通过") && httpUi.hasWb && httpUi.hasGemini && httpUi.hasClaude,
      JSON.stringify(httpUi),
    );
    await evaluate(`document.querySelector('[data-testid="harness-tab-queue"]')?.click()`);
    await sleep(150);
    await evaluate(`(() => { const buttons = [...document.querySelectorAll('[data-testid="harness-task-row"][data-status="pending"] [data-testid="harness-task-cancel"]')]; buttons[buttons.length - 1]?.click(); })()`);
    await waitFor(`window.__qaState.harnessTasks.find((t) => t.id === "ht-pending")?.status === "canceled"`, "harness task canceled");
    await sleep(300);
    const canceledUi = await evaluate(`(() => {
      const row = document.querySelector('[data-testid="harness-task-row"][data-status="canceled"]');
      return { exists: Boolean(row), badge: document.querySelector('[data-testid="harness-badge"]')?.textContent || "" };
    })()`);
    check(
      "H4 取消等待中的任务：状态变为已取消且顶栏等待数随之减少",
      canceledUi.exists && canceledUi.badge === "1",
      JSON.stringify(canceledUi),
    );
    await evaluate(`document.querySelector('[data-testid="harness-close"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="harness-panel"]')`, "harness panel closed");
    await evaluate(`(() => { localStorage.setItem("noteforge:developer-mode", "0"); window.dispatchEvent(new Event("noteforge:developer-mode-change")); })()`);

    // v1.1.1 字号持久化：设置 → 偏好 切到超大后刷新页面，首帧前即以超大档渲染，无溢出且 ≥12px。
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-modal"]')`, "settings for font persistence");
    await evaluate(`document.querySelector('[data-testid="settings-tab-preferences"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="font-scale-xlarge"]')`, "font scale option for persistence");
    await evaluate(`document.querySelector('[data-testid="font-scale-xlarge"]')?.click()`);
    await sleep(150);
    await evaluate(`(() => { const dialog = document.querySelector('[data-testid="settings-modal"]'); const close = [...(dialog?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "关闭"); close?.click(); })()`);
    await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, "settings closed before reload");
    await cdp.send("Page.navigate", { url });
    await waitFor(
      `document.querySelector('[data-testid="home-page"]') && document.documentElement.dataset.fontScale === "xlarge"`,
      "reload with persisted xlarge font scale",
    );
    await enterCourseAll("xlarge-reload");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(
      `document.body && document.body.innerText.includes("长笔记：泰勒公式")`,
      "notes home after reload with xlarge font scale",
    );
    await sleep(300);
    const fontReloaded = await evaluate(`(() => {
      const root = document.documentElement;
      const meta = document.querySelector(".text-meta");
      const chip = document.querySelector(".chip");
      return {
        attr: root.dataset.fontScale || "",
        stored: localStorage.getItem("noteforge:font-scale"),
        metaVar: getComputedStyle(root).getPropertyValue("--text-meta").trim(),
        metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : null,
        chipPx: chip ? parseFloat(getComputedStyle(chip).fontSize) : null,
        overflow: Math.max(root.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
        onboardingStaysClosed: !document.querySelector('[data-testid="onboarding-modal"]'),
      };
    })()`);
    // Restore standard scale so the test profile is left on defaults.
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-modal"]')`, "settings to reset font scale");
    await evaluate(`document.querySelector('[data-testid="settings-tab-preferences"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="font-scale-standard"]')`, "standard font option");
    await evaluate(`document.querySelector('[data-testid="font-scale-standard"]')?.click()`);
    await sleep(120);
    const fontReset = await evaluate(`({ attr: document.documentElement.dataset.fontScale || "", stored: localStorage.getItem("noteforge:font-scale") })`);
    await evaluate(`(() => { const dialog = document.querySelector('[data-testid="settings-modal"]'); const close = [...(dialog?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "关闭"); close?.click(); })()`);
    await sleep(150);
    check(
      "v1.1.1 字号持久化：刷新后首帧即按超大档应用（无需再点设置），已读引导不重复弹出，可切回标准",
      fontReloaded.attr === "xlarge" && fontReloaded.stored === "xlarge"
        && fontReloaded.metaVar === "15px" && fontReloaded.metaPx === 15 && fontReloaded.chipPx === 15
        && fontReloaded.overflow <= 1 && fontReloaded.onboardingStaysClosed
        && fontReset.attr === "standard" && fontReset.stored === "standard",
      JSON.stringify({ fontReloaded, fontReset }),
    );

    // 平板反馈修复：顶栏「课程空间」入口 + 抽屉遮罩必须盖住内容区（含卡片上的「查找/划词模式」按钮）。
    // Switch back to the emulated tablet viewport (768 coarse → overlay sidebar).
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: true });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await cdp.send("Page.navigate", { url });
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "tablet reload before drawer check");
    await sleep(250);
    await enterCourseAll("tablet-drawer");
    await evaluate(`(() => {
      window.NoteForgeNative = window.NoteForgeNative || { openInkWithPdf: () => {} };
      const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.includes("阅读"));
      tab?.click();
    })()`);
    await waitFor(`document.querySelector('[data-testid="doc-card-d1"]')`, "documents tab with doc card");
    // Normalise drawer state first: earlier tests may have left the overlay open.
    if (await evaluate(`Boolean(document.querySelector('[data-testid="sidebar-backdrop"]'))`)) {
      await evaluate(`document.querySelector('[data-testid="sidebar-backdrop"]')?.click()`);
      await waitFor(`!document.querySelector('[data-testid="sidebar-backdrop"]')`, "drawer closed before layer check");
    }
    const sidebarClosedBefore = await evaluate(`!document.querySelector('[data-testid="sidebar-backdrop"]')`);
    await evaluate(`document.querySelector('[data-testid="sidebar-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="sidebar-backdrop"]')`, "course drawer backdrop");
    await sleep(120);
    const drawerLayer = await evaluate(`(() => {
      const header = document.querySelector("header");
      const toggle = document.querySelector('[data-testid="sidebar-toggle"]');
      const entry = document.querySelector('[data-testid="doc-card-d1"]');
      const er = entry.getBoundingClientRect();
      const cx = er.left + er.width / 2;
      const cy = er.top + er.height / 2;
      const topEl = document.elementFromPoint(cx, cy);
      const entryCovered = !topEl || !entry.contains(topEl);
      const topElLabel = topEl ? (topEl.getAttribute("data-testid") || topEl.tagName) : "";
      const hitIsOverlay = Boolean(topEl && (topEl.closest('[data-testid="sidebar-backdrop"]') || topEl.closest("aside")));
      const toggleText = (toggle?.textContent || "").trim();
      const headerText = (header?.innerText || "").replace(/\\s+/g, " ").trim();
      const aside = document.querySelector("aside");
      const ar = aside?.getBoundingClientRect();
      return {
        // 对齐 src/lib/layoutMode.ts shouldOverlaySidebar：<1024 一律抽屉；≥1024 触屏仅竖屏为抽屉。
        overlay: (() => { const coarse = matchMedia("(pointer: coarse)").matches; return innerWidth < 1024 || (coarse && innerWidth < innerHeight); })(),
        toggleText,
        headerHasWordmark: headerText.includes("NoteForge"),
        entryCovered,
        hitIsOverlay,
        topElLabel,
        asideOnTop: Boolean(ar && ar.left === 0 && ar.width > 200 && ar.height > 200),
        docTitle: document.body.innerText.includes("线代讲义"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="sidebar-backdrop"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="sidebar-backdrop"]')`, "drawer closed via backdrop");
    await evaluate(`(() => {
      delete window.NoteForgeNative;
      const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.includes("笔记"));
      tab?.click();
    })()`);
    await sleep(120);
    check(
      "v1.1.1 / v1.3 平板修正：顶栏显示可点击课程名胶囊（去掉 NoteForge 字样），抽屉遮罩盖住卡片「查找/划词模式」按钮，点遮罩关闭",
      sidebarClosedBefore
        && drawerLayer.overlay
        && drawerLayer.toggleText.includes("▾")
        && drawerLayer.toggleText.length > 1
        && !drawerLayer.toggleText.includes("课程空间")
        && drawerLayer.headerHasWordmark === false
        && drawerLayer.entryCovered
        && drawerLayer.hitIsOverlay
        && drawerLayer.asideOnTop
        && drawerLayer.docTitle,
      JSON.stringify({ sidebarClosedBefore, drawerLayer }),
    );

    // v1.1.4：Android 端移除「划词 · 查找」入口，点击 PDF 直接进手写/阅读（原生手写页）。
    await evaluate(`(() => {
      window.__qaInkOpens = [];
      window.NoteForgeNative = { openInkWithPdf: (...a) => window.__qaInkOpens.push(a) };
      const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.includes("阅读"));
      tab?.click();
    })()`);
    await waitFor(`document.querySelector('[data-testid="doc-card-d1"]')`, "documents tab for Android shelf check");
    const androidShelf = await evaluate(`(() => {
      const corner = document.querySelector('[data-testid="open-reader-d1"]');
      const hasSelectWord = [...document.querySelectorAll("button")].some((b) => (b.textContent || "").includes("划词 · 查找"));
      document.querySelector('[data-testid="doc-card-d1"]')?.click();
      return { hasCorner: Boolean(corner), hasSelectWord };
    })()`);
    await sleep(150);
    const androidTap = await evaluate(`({ opens: window.__qaInkOpens || [], readerOpen: Boolean(document.querySelector('[data-testid="reader-back-btn"]')) })`);
    check(
      "v1.1.4 Android 书架：卡片右下角「划词 · 查找」已移除；点击 PDF 直接进入原生手写/阅读（带页型/颜色/粗细/橡皮擦）",
      androidShelf.hasCorner === false
        && androidShelf.hasSelectWord === false
        && androidTap.opens.length === 1
        && androidTap.opens[0][0] === "d1"
        && androidTap.opens[0][2] === 1
        && androidTap.readerOpen === false,
      JSON.stringify({ androidShelf, androidTap }),
    );

    // v1.1.4：Android（无原生桥时降级到 WebView 阅读器）隐藏划词切换，直接进入手写模式并显示笔/荧光笔/橡皮擦/粗细/颜色工具栏；
    // 同时验证 pdf.js 用离线本地 CMap/字体渲染出真实 PDF 文字层、书签面板「手写页」Tab 与返回键逐层收起。
    await evaluate(`(() => {
      delete window.NoteForgeNative;
      window.__qaState.tinyPdf = true;
      window.__qaState.annotations = [
        { id: "a-ink-2", documentId: "d1", pageNumber: 2, annoType: "ink", color: "#142238", geometryJson: "{}", comment: "", createdAt: "2026-12-21T10:00:00.000Z", updatedAt: "2026-12-21T10:00:00.000Z" },
      ];
    })()`);
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
    });
    await evaluate(`document.querySelector('[data-testid="doc-card-d1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]'))`, "Android WebView reader opened");
    await waitFor(`Boolean(document.getElementById("nf-pdf-page-1")) && Boolean(document.querySelector('#nf-pdf-page-1 canvas'))`, "pdf page 1 mounted");
    await waitFor(`(document.getElementById("nf-pdf-page-1")?.textContent || "").includes("Page one text")`, "pdf page 1 text layer rendered");
    await waitFor(`Boolean(document.querySelector('aside[aria-label="PDF 手写工具栏"]'))`, "Android pen toolbar visible");
    const penOnlyState = await evaluate(`(() => {
      const modeGroup = [...document.querySelectorAll('[role="group"]')].find((g) => g.getAttribute("aria-label") === "阅读交互模式");
      const rail = document.querySelector('aside[aria-label="PDF 手写工具栏"]');
      const railTitles = [...(rail?.querySelectorAll("button") || [])].map((b) => b.title || "");
      const canvas = document.querySelector("#nf-pdf-page-1 canvas");
      return {
        hasModeGroup: Boolean(modeGroup),
        hasSelectHint: Boolean(document.querySelector('[data-testid="reader-select-hint"]')),
        hasSelectButton: [...document.querySelectorAll("button")].some((b) => (b.textContent || "").trim() === "划词"),
        railTitles,
        canvasWidth: canvas ? canvas.width : 0,
      };
    })()`);
    check(
      "v1.1.4 Android 阅读器：隐藏无 OCR 的「划词」切换与提示，默认手写并提供笔型/颜色/粗细/橡皮擦工具栏；pdf.js 离线资源正常渲染文字层",
      penOnlyState.hasModeGroup === false
        && penOnlyState.hasSelectHint === false
        && penOnlyState.hasSelectButton === false
        && penOnlyState.canvasWidth > 100
        && ["钢笔", "荧光笔", "橡皮擦", "线宽 2", "线宽 4", "线宽 8", "#142238"].every((t) => penOnlyState.railTitles.includes(t)),
      JSON.stringify(penOnlyState),
    );

    // 书签面板新增「书签 | 手写页」Tab：汇总有 annotations 的页码，点击直达第 2 页并必渲染；返回键先收面板再退阅读器。
    const openBookmarkPanel = async () => {
      await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => (b.title || "").includes("书签 / 手写页索引")); btn?.click(); })()`);
      await waitFor(`document.querySelector('[data-testid="reader-bookmark-panel"]')`, "bookmark panel opened");
    };
    await openBookmarkPanel();
    await evaluate(`document.querySelector('[data-testid="reader-bookmark-tab-ink"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-ink-page-2"]')`, "handwriting page index lists page 2");
    await evaluate(`document.querySelector('[data-testid="reader-ink-page-2"]')?.click()`);
    await waitFor(`document.querySelector('input[aria-label="跳转页码"]')?.value === "2"`, "jump to handwriting page 2");
    await waitFor(`Boolean(document.querySelector("#nf-pdf-page-2 canvas")) && (document.getElementById("nf-pdf-page-2")?.textContent || "").includes("Page two text")`, "jump target page 2 rendered");
    await openBookmarkPanel();
    const backClosePanel = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`!document.querySelector('[data-testid="reader-bookmark-panel"]')`, "back closes bookmark panel");
    const readerStillOpenAfterPanel = await evaluate(`Boolean(document.querySelector('[data-testid="reader-back-btn"]'))`);
    const backCloseReader = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="doc-card-d1"]')) && !document.querySelector('[data-testid="reader-back-btn"]')`, "back closes reader to shelf");
    const backToHome = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`document.body && document.body.innerText.includes("长笔记：泰勒公式")`, "back from documents tab lands on notes home");
    const notesHomeVisible = await evaluate(`!document.querySelector('[data-testid="doc-card-d1"]')`);
    check(
      "v1.1.4 书签面板「手写页」Tab：汇总批注/手写页码并直达渲染；返回键逐层（面板 → 阅读器 → 首页）不会直接退出",
      backClosePanel === true
        && readerStillOpenAfterPanel
        && backCloseReader === true
        && backToHome === true
        && notesHomeVisible,
      JSON.stringify({ backClosePanel, readerStillOpenAfterPanel, backCloseReader, backToHome, notesHomeVisible }),
    );

    // 摘录弹窗新增「摘录 | 手写页」Tab；旧版 Harness 任务截图不再混入用户摘录。
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    });
    await evaluate(`(() => {
      const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.includes("阅读"));
      tab?.click();
      window.__qaState.excerpts.push({ id: "e-h", documentId: "d1", pageNumber: 9, excerptType: "image_crop", contentText: "交给 Harness 整理 · 第 9 页", imagePath: "/tmp/x.png", createdAt: "2026-12-21T10:00:00.000Z", updatedAt: "2026-12-21T10:00:00.000Z" });
    })()`);
    await waitFor(`document.querySelector('[data-testid="doc-card-d1"]')`, "docs tab for excerpt dialog");
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "").startsWith("查看摘录")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="excerpt-tab-ink"]')`, "excerpt dialog with tabs");
    const excerptDialogState = await evaluate(`(() => {
      const dialogText = document.body.innerText;
      return {
        hasHiddenNote: dialogText.includes("已隐藏 1 条旧版 Harness 任务截图"),
        countsExcerptOnly: dialogText.includes("共 1 条摘录"),
        leakedHarnessRow: dialogText.includes("交给 Harness 整理 · 第 9 页"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="excerpt-tab-ink"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="doc-ink-page-2"]')`, "excerpt dialog handwriting page 2");
    await evaluate(`document.querySelector('[data-testid="doc-ink-page-2"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]')) && document.querySelector('input[aria-label="跳转页码"]')?.value === "2"`, "handwriting page opens reader directly at page 2");
    const backFromInkJump = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="doc-card-d1"]')) && !document.querySelector('[data-testid="reader-back-btn"]')`, "reader closed back to shelf after ink jump");
    await evaluate(`(() => { window.__qaState.tinyPdf = false; window.__qaState.annotations = []; })()`);
    check(
      "v1.1.4 摘录弹窗「摘录 | 手写页」Tab：旧版 Harness 任务截图自动隐藏并提示，不混入摘录；点击手写页直达阅读器第 2 页",
      excerptDialogState.hasHiddenNote
        && excerptDialogState.countsExcerptOnly
        && excerptDialogState.leakedHarnessRow === false
        && backFromInkJump === true,
      JSON.stringify({ excerptDialogState, backFromInkJump }),
    );

    // 单独摘录页面「摘录汇总」与原文页码直达：不用点进书架卡片下方，也能看全部摘录并一键跳到 PDF 对应页。
    await evaluate(`document.querySelector('[data-testid="docs-subtab-excerpts"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="excerpt-page-jump-e1"]')`, "dedicated excerpts page with jump button");
    const excerptsPageText = await evaluate(`document.querySelector('[data-testid="excerpts-page"]')?.innerText || ""`);
    await evaluate(`document.querySelector('[data-testid="excerpt-page-jump-e1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]')) && document.querySelector('input[aria-label="跳转页码"]')?.value === "9"`, "excerpt jump opens reader directly at page 9");
    const backFromExcerptJump = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="excerpts-page"]'))`, "back to excerpts page after closing reader");
    await evaluate(`document.querySelector('[data-testid="docs-subtab-shelf"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="doc-card-d1"]'))`, "back to shelf subtab");
    check(
      "单独摘录页面「摘录汇总」：汇总摘录且点击「原文 P.9」直达对应 PDF 页",
      excerptsPageText.includes("线代讲义") && excerptsPageText.includes("由复合映射的定义可知") && backFromExcerptJump === true,
      JSON.stringify({ hasTitle: excerptsPageText.includes("线代讲义"), backFromExcerptJump }),
    );

    // v1.2.0 APK 左侧笔列表「划词」：原生手写页把 {docId, page} 交给前端（MainActivity.onResume →
    // window.__noteforgeNativeOpenSelect），前端切到资料页并以划词模式打开同一 PDF 的 WebView 阅读器。
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
    });
    await evaluate(`(() => {
      window.__qaState.tinyPdf = true;
      // v2.4.0 接缝 B 契约：挂上真实形状的原生桥（openInkWithPdf / openInkWithPdfAtPage / ackSelectReader），
      // 验证 select 回调不会被误弹回原生手写页，且点「原生手写」严格按「落盘页码 → AtPage → 关阅读器」回跳。
      window.__qaNativeCalls = [];
      window.__qaNativeAcks = 0;
      window.__qaPenBoxJson = "";
      window.NoteForgeNative = {
        openInkWithPdf: (...args) => { window.__qaNativeCalls.push(["open", ...args]); },
        openInkWithPdfAtPage: (...args) => { window.__qaNativeCalls.push(["atPage", ...args]); },
        openInkWithPdfAtPagePreset: (...args) => { window.__qaNativeCalls.push(["preset", ...args]); },
        ackSelectReader: () => { window.__qaNativeAcks += 1; },
        getInkPenBox: () => window.__qaPenBoxJson || "",
        saveInkPenBox: (json) => { window.__qaPenBoxJson = json; return true; },
      };
      try { window.localStorage.removeItem("noteforge:reader-page:d1"); window.localStorage.removeItem("noteforge:pen-box:last:v1"); } catch {}
    })()`);
    await evaluate(`window.__noteforgeNativeOpenSelect(JSON.stringify({ docId: "d1", page: 1 }))`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]'))`, "Android 划词 reader opened from native rail handoff");
    await waitFor(`(document.getElementById("nf-pdf-page-1")?.textContent || "").includes("Page one text")`, "Android 划词 reader loads PDF text layer");
    const androidSelectState = await evaluate(`(() => {
      const selectRail = document.querySelector('aside[aria-label="划词工具栏"]');
      const railSelectBtn = selectRail
        ? [...selectRail.querySelectorAll("button")].find((b) => (b.textContent || "").trim() === "划词")
        : null;
      const inkBtn = document.querySelector('button[aria-label="原生手写"]');
      const toggleBtn = document.querySelector('[data-testid="reader-page-bookmark-toggle"]');
      return {
        hasSelectRail: Boolean(selectRail),
        selectActive: Boolean(railSelectBtn && railSelectBtn.getAttribute("aria-pressed") === "true"),
        hasSelectHint: Boolean(document.querySelector('[data-testid="reader-select-hint"]')),
        hasPenToolbar: Boolean(document.querySelector('aside[aria-label="PDF 手写工具栏"]')),
        hasNativeInkBtn: Boolean(inkBtn),
        nativeCallsBeforeClick: (window.__qaNativeCalls || []).length,
        acksAfterOpen: window.__qaNativeAcks,
        hasZoomPercent: Boolean(document.querySelector('button[title="重置缩放"], button[title="放大"], button[title="缩小"]')),
        toggleCollapsed: Boolean(toggleBtn && toggleBtn.getAttribute("aria-expanded") === "false"),
        pageBeforeExpand: document.querySelector('input[aria-label="跳转页码"]')?.value || "",
        iconTools: (() => {
          if (!selectRail) return [];
          return ["钢笔", "荧光笔", "橡皮擦"].map((name) => {
            const b = [...selectRail.querySelectorAll("button")].find((x) => (x.title || "") === name);
            const img = b?.querySelector("img");
            return {
              name,
              found: Boolean(b),
              label: (b?.textContent || "").trim(),
              hasIcon: Boolean(img && img.getAttribute("src")),
            };
          });
        })(),
        hasPenBoxBtn: Boolean(selectRail?.querySelector('[data-testid="pen-box-open"] img')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="reader-page-bookmark-toggle"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('input[aria-label="跳转页码"]'))`, "Android 划词 左下角折叠按钮展开页码与书签");
    const androidTrayState = await evaluate(`(() => ({
      expanded: document.querySelector('[data-testid="reader-page-bookmark-toggle"]')?.getAttribute("aria-expanded") || "",
      page: document.querySelector('input[aria-label="跳转页码"]')?.value || "",
      hasBookmark: Boolean(document.querySelector('[data-testid="reader-bookmark-toggle"]')),
    }))()`);
    await evaluate(`document.querySelector('[data-testid="pen-box-open"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="pen-box-panel"]'))`, "Android 划词 笔盒面板打开");
    const androidPenBoxBase = await evaluate(`(() => {
      const panel = document.querySelector('[data-testid="pen-box-panel"]');
      const items = [...(panel?.querySelectorAll('[data-testid="pen-box-item"]') || [])];
      return {
        openExpanded: document.querySelector('[data-testid="pen-box-open"]')?.getAttribute("aria-expanded") || "",
        count: items.length,
        names: items.map((el) => (el.textContent || "").trim()),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="pen-box-new"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="pen-box-editor"]'))`, "笔盒新建编辑表单打开");
    await evaluate(`document.querySelector('[data-testid="pen-box-editor"] button[aria-label="颜色 #16a34a"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="pen-box-editor"] button[aria-label="颜色 #16a34a"]')?.getAttribute("aria-pressed") === "true"`, "笔盒编辑选择自定义颜色");
    await evaluate(`document.querySelector('[data-testid="pen-box-editor"] button[title="线宽 6"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="pen-box-editor"] button[title="线宽 6"]')?.getAttribute("aria-pressed") === "true"`, "笔盒编辑选择自定义线宽");
    await evaluate(`(() => {
      const ed = document.querySelector('[data-testid="pen-box-editor"]');
      [...(ed?.querySelectorAll("button") || [])].find((b) => (b.textContent || "").trim() === "保存")?.click();
    })()`);
    await waitFor(`document.querySelectorAll('[data-testid="pen-box-item"]').length === 7`, "笔盒新建自定义笔后列表 7 支");
    const androidPenBoxCustom = await evaluate(`(() => {
      let saved = [];
      try { saved = JSON.parse(window.__qaPenBoxJson || "[]"); } catch {}
      const custom = saved.find((p) => p && p.color === "#16a34a" && Number(p.width) === 6);
      return { savedCount: saved.length, custom: Boolean(custom && custom.tool === "pen") };
    })()`);
    await evaluate(`(() => {
      const items = [...document.querySelectorAll('[data-testid="pen-box-item"]')];
      const red = items.find((el) => (el.textContent || "").includes("红笔批改"));
      red?.querySelector('button[aria-label="使用 红笔批改"]')?.click();
    })()`);
    await waitFor(`(window.__qaNativeCalls || []).some((c) => c[0] === "preset")`, "笔盒选笔带预置回跳原生手写页");
    const androidPenBoxPreset = await evaluate(`(() => {
      const call = (window.__qaNativeCalls || []).find((c) => c[0] === "preset") || [];
      return { panelClosed: !document.querySelector('[data-testid="pen-box-panel"]'), call };
    })()`);
    await evaluate(`(() => { window.__qaNativeCalls = []; })()`);
    await evaluate(`document.querySelector('button[aria-label="原生手写"]')?.click()`);
    await waitFor(`(window.__qaNativeCalls || []).length === 1`, "Android 原生手写 bridge invoked");
    const androidReturnState = await evaluate(`(() => ({
      calls: window.__qaNativeCalls || [],
      acks: window.__qaNativeAcks,
      savedPage: (() => { try { return window.localStorage.getItem("noteforge:reader-page:d1"); } catch { return null; } })(),
      readerStayedWarm: Boolean(document.querySelector('[data-testid="reader-back-btn"]')),
    }))()`);
    // 点返回按钮退出热驻留的划词阅读器，回到书架继续后续冒烟步骤
    await evaluate(`document.querySelector('[data-testid="reader-back-btn"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="reader-back-btn"]')`, "Android 划词 reader closed via back button");
    const backFromSelect = await evaluate(`Boolean(document.querySelector('[data-testid="doc-card-d1"]'))`);
    await evaluate(`(() => { window.__qaState.tinyPdf = false; delete window.NoteForgeNative; })()`);
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    });
    const returnAt = androidReturnState.calls[0] || [];
    check(
      "v2.4.x APK 划词：原生手写页左侧「划词」回调 → WebView 阅读器以划词模式打开同一 PDF（Kotlin 同款左侧笔栏 + 顶栏不显示缩放百分比、页码/书签收进左下角默认折叠按钮，点开展开页码与书签）",
      androidSelectState.hasSelectRail
        && androidSelectState.selectActive
        && androidSelectState.hasSelectHint
        && androidSelectState.hasPenToolbar === false
        && androidSelectState.hasZoomPercent === false
        && androidSelectState.toggleCollapsed === true
        && androidSelectState.pageBeforeExpand === ""
        && androidTrayState.expanded === "true"
        && androidTrayState.page === "1"
        && androidTrayState.hasBookmark === true
        && backFromSelect === true,
      JSON.stringify({ androidSelectState, androidTrayState, backFromSelect }),
    );
    check(
      "v2.4.x 笔盒：APK 划词与原生手写对齐——左栏钢笔/荧光笔/橡皮擦改为 AI 图标 + 释义文字、新增「笔盒」入口；笔盒 6 支默认笔、可新建自定义（工具/颜色/线宽/名称）、点选带预置回跳原生手写页并写回同一份 JSON",
      androidSelectState.iconTools.length === 3
        && androidSelectState.iconTools.every((t) => t.found && t.hasIcon && t.label === t.name)
        && androidSelectState.hasPenBoxBtn === true
        && androidPenBoxBase.openExpanded === "true"
        && androidPenBoxBase.count === 6
        && androidPenBoxBase.names.some((n) => n.includes("红笔批改"))
        && androidPenBoxCustom.savedCount === 7
        && androidPenBoxCustom.custom === true
        && androidPenBoxPreset.panelClosed === true
        && androidPenBoxPreset.call[0] === "preset"
        && androidPenBoxPreset.call[1] === "d1"
        && androidPenBoxPreset.call[3] === 1
        && androidPenBoxPreset.call[4] === "/tmp/noteforge/library/linear.pdf"
        && androidPenBoxPreset.call[5] === "pen"
        && androidPenBoxPreset.call[6] === "#a8422d"
        && androidPenBoxPreset.call[7] === 4,
      JSON.stringify({ iconTools: androidSelectState.iconTools, hasPenBoxBtn: androidSelectState.hasPenBoxBtn, androidPenBoxBase, androidPenBoxCustom, androidPenBoxPreset }),
    );
    check(
      "v2.4.0 APK 划词 ↔ 原生手写无闪屏交接：select 回调不误调 openInkWithPdf / openInkWithPdfAtPage 并 ack 清除待处理请求；点「原生手写」落盘页码并直调 openInkWithPdfAtPage，同时保持划词阅读器热驻留免二次重载",
      androidSelectState.hasNativeInkBtn
        && androidSelectState.nativeCallsBeforeClick === 0
        && androidSelectState.acksAfterOpen === 1
        && androidReturnState.calls.length === 1
        && returnAt[0] === "atPage"
        && returnAt[1] === "d1"
        && returnAt[3] === 1
        && returnAt[4] === "/tmp/noteforge/library/linear.pdf"
        && androidReturnState.savedPage === "1"
        && androidReturnState.readerStayedWarm === true
        && backFromSelect === true,
      JSON.stringify({ androidSelectState, androidReturnState, backFromSelect }),
    );

    // v1.2.0 统一笔栏：APK 文本（TXT / Markdown）阅读器与原生手写页使用同一套左侧笔栏
    // （划词 → 笔 / 荧 / 擦 → 线宽 → 颜色 → 撤销 / 重做 / 清空），划词模式下点笔工具自动切回手写。
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
    });
    await evaluate(`(() => {
      window.__qaState.textDocs = { "d-txt": "A Chip Only Atoms Thick\\n\\nFor the first time, scientists have created a fully functional memory chip.\\n" };
      window.__qaState.documents.push({ id: "d-txt", courseId: "c1", title: "英文泛读", filePath: "/tmp/noteforge/library/reading.txt", localAvailable: true, fileType: "txt", pageCount: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null });
      window.dispatchEvent(new Event("noteforge:refresh-docs"));
    })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="doc-card-d-txt"]'))`, "TXT doc card visible");
    await evaluate(`document.querySelector('[data-testid="doc-card-d-txt"]')?.click()`);
    await waitFor(`document.body.innerText.includes("fully functional memory chip")`, "TXT reader rendered text");
    // 划词模式下不渲染左侧笔栏（避免遮挡划词条与正文）；点顶栏「手写」后出现统一笔栏，点笔栏「划词」切回划词并隐藏笔栏。
    const txtSelectInitial = await evaluate(`(() => {
      const modeGroup = [...document.querySelectorAll('[role="group"]')].find((g) => g.getAttribute("aria-label") === "阅读交互模式");
      const selectBtn = [...(modeGroup?.querySelectorAll("button") || [])].find((b) => (b.textContent || "").includes("划词"));
      return {
        noRailInSelect: !document.querySelector('aside[aria-label="手写工具栏"]'),
        topSelectActive: Boolean(selectBtn && selectBtn.getAttribute("aria-pressed") === "true"),
      };
    })()`);
    await evaluate(`(() => {
      const modeGroup = [...document.querySelectorAll('[role="group"]')].find((g) => g.getAttribute("aria-label") === "阅读交互模式");
      [...(modeGroup?.querySelectorAll("button") || [])].find((b) => (b.textContent || "").includes("手写"))?.click();
    })()`);
    await waitFor(`Boolean(document.querySelector('aside[aria-label="手写工具栏"]'))`, "TXT reader unified pen rail visible in hand mode");
    const txtRailState = await evaluate(`(() => {
      const rail = document.querySelector('aside[aria-label="手写工具栏"]');
      const buttons = [...(rail?.querySelectorAll("button") || [])];
      const label = (b) => (b.textContent || "").trim() || b.title || "";
      const find = (text) => buttons.find((b) => (b.title || "") === text || label(b) === text);
      const selectBtn = find("划词");
      const penBtn = find("钢笔");
      return {
        hasRail: Boolean(rail),
        hasSelect: Boolean(selectBtn),
        selectInactive: Boolean(selectBtn && selectBtn.getAttribute("aria-pressed") === "false"),
        order: buttons.map((b) => label(b)),
        hasTools: Boolean(find("钢笔")) && Boolean(find("荧光笔")) && Boolean(find("橡皮擦")),
        hasWidths: ["线宽 2", "线宽 4", "线宽 8"].every((t) => Boolean(buttons.find((b) => (b.title || "") === t))),
        hasColors: buttons.filter((b) => (b.getAttribute("aria-label") || "").includes("#")).length >= 4,
        hasHistory: ["撤销", "重做", "清空本页"].every((t) => Boolean(buttons.find((b) => (b.title || "") === t))),
        penActive: Boolean(penBtn && penBtn.getAttribute("aria-pressed") === "true"),
      };
    })()`);
    await evaluate(`(() => { const rail = document.querySelector('aside[aria-label="手写工具栏"]'); [...(rail?.querySelectorAll("button") || [])].find((b) => (b.textContent || "").trim() === "划词")?.click(); })()`);
    await waitFor(`!document.querySelector('aside[aria-label="手写工具栏"]')`, "rail 划词 switches TXT reader back to 划词 mode and hides rail");
    const backFromTxt = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`!document.querySelector('[data-testid="reader-back-btn"]')`, "TXT reader closed after rail check");
    await evaluate(`(() => { window.__qaState.textDocs = {}; window.__qaState.documents = window.__qaState.documents.filter((d) => d.id !== "d-txt"); window.dispatchEvent(new Event("noteforge:refresh-docs")); })()`);
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    });
    check(
      "v1.2.0 统一笔栏：APK 文本阅读器默认划词不残留笔栏，切手写后显示与原生同款左侧笔栏（划词 → 笔/荧/擦 → 线宽 → 颜色 → 撤销/重做/清空），点「划词」切回划词并隐藏笔栏",
      txtSelectInitial.noRailInSelect
        && txtSelectInitial.topSelectActive
        && txtRailState.hasRail
        && txtRailState.hasSelect
        && txtRailState.selectInactive
        && txtRailState.hasTools
        && txtRailState.hasWidths
        && txtRailState.hasColors
        && txtRailState.hasHistory
        && txtRailState.penActive
        && txtRailState.order[0] === "划词"
        && txtRailState.order.slice(1, 4).join("/") === "笔/荧/擦"
        && backFromTxt === true,
      JSON.stringify({ txtSelectInitial, txtRailState, backFromTxt }),
    );

    // v1.1.5 设置 → 诊断 → 检查更新（v2.3.5 起启动后延迟 2 秒静默检查一次，mock 默认 silent 不弹窗）：
    // 可展开更新说明、打开下载链接、忽略 / 取消忽略版本，并展示发布方声明的推送策略。
    await evaluate(`(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置"));
      btn?.click();
    })()`);
    await waitFor(`document.querySelector('[data-testid="settings-tab-diagnostics"]')`, "settings open for update check");
    await evaluate(`document.querySelector('[data-testid="settings-tab-diagnostics"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="app-update-panel"]')`, "update panel in diagnostics tab");
    // 启动后延迟 2 秒的静默检查可能刚好还在计时中：等它发生一次后再断言，避免偶发竞态。
    await waitFor(
      `window.__qaCalls.filter((c) => c === "check_app_update").length >= 1`,
      "startup silent update check before manual check",
      6000,
    );
    await sleep(120);
    const updateIdle = await evaluate(`(() => {
      const p = document.querySelector('[data-testid="app-update-panel"]');
      return {
        current: (p?.innerText || "").includes("当前版本 v0.3.0"),
        idle: Boolean(p?.querySelector('[data-testid="update-idle-hint"]')),
        startupChecked: window.__qaCalls.filter((c) => c === "check_app_update").length === 1,
        noNotice: !document.querySelector('[data-testid="update-notice-modal"]'),
        noTopTab: ![...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].some((b) => (b.textContent || "").includes("更新")),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="check-update-button"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="update-available"]')`, "update available card");
    const updateCard = await evaluate(`(() => {
      const p = document.querySelector('[data-testid="app-update-panel"]');
      const toggle = p?.querySelector('[data-testid="update-notes-toggle"]');
      const initiallyOpen = Boolean(p?.querySelector('[data-testid="update-notes"]'));
      if (!initiallyOpen) toggle?.click();
      const download = p?.querySelector('[data-testid="update-download-button"]');
      return {
        hasNotesToggle: Boolean(toggle),
        notesInitiallyOpen: initiallyOpen,
        downloadText: (download?.textContent || "").trim(),
        url: p?.querySelector('[data-testid="update-download-url"]')?.textContent || "",
        policyLine: p?.querySelector('[data-testid="update-policy-line"]')?.textContent || "",
      };
    })()`);
    await sleep(150);
    const updateNotesShown = await evaluate(`Boolean(document.querySelector('[data-testid="update-notes"]'))`);
    await evaluate(`document.querySelector('[data-testid="update-download-button"]')?.click()`);
    await sleep(200);
    const updateOpened = await evaluate(`window.__qaState.openedUrls || []`);
    await evaluate(`document.querySelector('[data-testid="update-ignore-button"]')?.click()`);
    await sleep(150);
    const updateIgnored = await evaluate(`({ stored: localStorage.getItem("noteforge:ignored-update-version"), shown: Boolean(document.querySelector('[data-testid="update-ignored"]')) })`);
    await evaluate(`document.querySelector('[data-testid="update-unignore-button"]')?.click()`);
    await sleep(150);
    const updateUnignored = await evaluate(`({ stored: localStorage.getItem("noteforge:ignored-update-version"), back: Boolean(document.querySelector('[data-testid="update-available"]')) })`);
    check(
      "v1.1.5 设置 → 诊断「检查更新」：启动静默检查 silent 新版本不弹窗、手动检查可展开说明、前往下载调用系统浏览器、可忽略 / 取消忽略版本（不新增主 Tab）",
      updateIdle.current && updateIdle.idle && updateIdle.startupChecked && updateIdle.noNotice && updateIdle.noTopTab
        && updateCard.hasNotesToggle && updateCard.downloadText.includes("前往下载") && updateCard.url.endsWith(".msi")
        && updateCard.policyLine.includes("silent（静默")
        && updateNotesShown && updateOpened.length === 1 && updateOpened[0].endsWith(".msi")
        && updateIgnored.stored === "1.1.5" && updateIgnored.shown
        && updateUnignored.stored === null && updateUnignored.back,
      JSON.stringify({ updateIdle, updateCard, updateNotesShown, updateOpened, updateIgnored, updateUnignored }),
    );
    await evaluate(`(() => {
      const dialog = document.querySelector('[data-testid="settings-modal"]');
      const close = [...(dialog?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "关闭");
      close?.click();
    })()`);
    await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, "settings closed after update check");

    await runV12ToV20Smoke({
      cdp,
      url,
      sleep,
      evaluate,
      waitFor,
      check,
      selectAllCourses,
      enterCourseAll,
    });

    await runV23PhoneSmoke({
      cdp,
      url,
      sleep,
      evaluate,
      waitFor,
      check,
    });

    await runV24AndroidBackupSmoke({
      cdp,
      url,
      sleep,
      evaluate,
      waitFor,
      check,
    });

    await runV25ModesSmoke({
      cdp,
      url,
      sleep,
      evaluate,
      waitFor,
      check,
      enterCourseAll,
    });

    // v2.3.5 更新推送策略（silent / notice，同 Starlore）：
    // notice 策略的新版本 → 启动后 2 秒后台检查命中，自动弹一次「发现新版本」提醒；
    // 「前往下载」打开系统浏览器并记住该版本（noteforge:seen-update-version），下次启动不再重复弹。
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: VIEWPORT.width,
      height: VIEWPORT.height,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await evaluate(`(() => {
      localStorage.setItem("noteforge:qa-update-policy", "notice");
      localStorage.removeItem("noteforge:seen-update-version");
      localStorage.removeItem("noteforge:ignored-update-version");
    })()`);
    await cdp.send("Page.navigate", { url });
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "home ready for notice update");
    await waitFor(
      `document.querySelector('[data-testid="update-notice-modal"]')`,
      "update notice modal for notice policy",
      9000,
    );
    const updateNotice = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="update-notice-modal"]');
      const text = (modal?.innerText || "").replace(/\\s+/g, " ");
      const download = modal?.querySelector('[data-testid="update-notice-download"]');
      return {
        title: text.includes("发现新版本 v1.1.5"),
        current: text.includes("当前版本 v0.3.0"),
        notes: (modal?.querySelector('[data-testid="update-notice-notes"]')?.textContent || "").includes("设置 → 诊断 新增「检查更新」"),
        downloadLabel: (download?.textContent || "").trim(),
        hasDismiss: Boolean(modal?.querySelector('[data-testid="update-notice-dismiss"]')),
        hasIgnore: Boolean(modal?.querySelector('[data-testid="update-notice-ignore"]')),
        calls: window.__qaCalls.filter((c) => c === "check_app_update").length,
        seenBeforeClose: localStorage.getItem("noteforge:seen-update-version"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="update-notice-download"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="update-notice-modal"]')`, "update notice closed after download");
    await sleep(200);
    const noticeAfterDownload = await evaluate(`({
      seen: localStorage.getItem("noteforge:seen-update-version"),
      opened: window.__qaState.openedUrls || [],
      modal: Boolean(document.querySelector('[data-testid="update-notice-modal"]')),
    })`);
    // 再启动一次：同一版本已提醒过，启动后台检查依旧执行但不再弹窗。
    await cdp.send("Page.navigate", { url });
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "home ready after seen update version");
    await waitFor(
      `window.__qaCalls.filter((c) => c === "check_app_update").length === 1`,
      "startup auto update check on second launch",
      9000,
    );
    await sleep(350);
    const noticeSecondLaunch = await evaluate(`({
      modal: Boolean(document.querySelector('[data-testid="update-notice-modal"]')),
      calls: window.__qaCalls.filter((c) => c === "check_app_update").length,
    })`);
    check(
      "v2.3.5 更新推送：notice 策略下启动 2 秒后台检查命中新版本自动弹一次提醒（展示更新说明/前往下载/忽略），下载后记住版本、再次启动不重复弹",
      updateNotice.title && updateNotice.current && updateNotice.notes
        && updateNotice.downloadLabel.includes("前往下载") && updateNotice.hasDismiss && updateNotice.hasIgnore
        && updateNotice.calls === 1 && updateNotice.seenBeforeClose === null
        && noticeAfterDownload.seen === "1.1.5" && noticeAfterDownload.opened.length === 1
        && noticeAfterDownload.opened[0].endsWith(".msi") && noticeAfterDownload.modal === false
        && noticeSecondLaunch.calls === 1 && noticeSecondLaunch.modal === false,
      JSON.stringify({ updateNotice, noticeAfterDownload, noticeSecondLaunch }),
    );

    // Final: no runtime errors accumulated during the whole flow.
    const finalErrors = await evaluate(`window.__qaErrors.slice()`);
    check("7. 全流程无未捕获运行时报错", finalErrors.length === 0, JSON.stringify(finalErrors));

    const invoked = await evaluate(`Array.from(new Set(window.__qaCalls))`);
    console.log(`\nMocked IPC commands used: ${invoked.join(", ")}`);
  } finally {
    try {
      cdp?.close();
    } catch {
      // ignore
    }
    browser.kill();
    server.close();
    await sleep(250);
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }

  const failures = results.filter((r) => !r.ok);
  console.log(`\nQA smoke: ${results.length - failures.length}/${results.length} passed`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("QA smoke crashed:", err);
  process.exitCode = 1;
});
