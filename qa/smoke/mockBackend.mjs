export const MOCK_BACKEND = `
(() => {
  const now = "2026-12-21T10:00:00.000Z";
  const localDate = (offsetDays) => { const d = new Date(); d.setDate(d.getDate() + offsetDays); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const longBody = [
    "## 泰勒公式",
    "函数在某一点附近可以用多项式逼近，这就是泰勒展开的核心思想。",
    "一阶导数的几何意义是切线斜率，二阶导数刻画凹凸性，三阶及以上反映更精细的局部形状。",
    "带拉格朗日余项的泰勒公式：f(x)=f(a)+f'(a)(x-a)+f''(a)/2!(x-a)^2+…+R_n(x)。",
    "常见麦克劳林展开要背熟：e^x、sin x、cos x、ln(1+x)、(1+x)^α。",
    "做题时先判断展开点与阶数，再选择直接展开还是间接代入，最后检查余项符号。",
    "易错点：把等价无穷小替换用在加减法中，或者在非零展开点套用 0 点展开。",
    "复习建议：把常用展开式抄成一张表，每天默写一遍，并配两道求极限题巩固。",
    "![插图](noteforge-clip://clip-qa.png)",
  ].join("\\n\\n");
  // Minimal valid 3-page PDF used only when a test sets __qaState.tinyPdf = true
  // (exercises real pdf.js canvas + text-layer rendering in the reader).
  const buildQaPdf = () => {
    const contents = [
      "BT /F1 24 Tf 72 700 Td (Page one text) Tj ET",
      "BT /F1 24 Tf 72 700 Td (Page two text) Tj ET",
      "BT /F1 24 Tf 72 700 Td (Page three text) Tj ET",
    ];
    const streamObj = (s) => "<< /Length " + s.length + " >>\\nstream\\n" + s + "\\nendstream";
    const objs = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R 5 0 R 7 0 R] /Count 3 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 9 0 R >> >> /Contents 4 0 R >>",
      streamObj(contents[0]),
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 9 0 R >> >> /Contents 6 0 R >>",
      streamObj(contents[1]),
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 9 0 R >> >> /Contents 8 0 R >>",
      streamObj(contents[2]),
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];
    let out = "%PDF-1.4\\n";
    const offsets = [0];
    for (let i = 0; i < objs.length; i++) {
      offsets.push(out.length);
      out += (i + 1) + " 0 obj\\n" + objs[i] + "\\nendobj\\n";
    }
    const xrefPos = out.length;
    out += "xref\\n0 " + (objs.length + 1) + "\\n0000000000 65535 f \\n";
    for (let i = 1; i <= objs.length; i++) out += String(offsets[i]).padStart(10, "0") + " 00000 n \\n";
    out += "trailer\\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\\nstartxref\\n" + xrefPos + "\\n%%EOF";
    return new TextEncoder().encode(out);
  };
  const qaEmptyCourses = (() => {
    try { return window.localStorage.getItem("noteforge:qa-empty-courses") === "1"; } catch { return false; }
  })();
  const state = {
    lanRunning: false,
    webdavUrl: "",
    webdavUser: "",
    syncAttachments: true,
    aiProviders: [],
    readingArticles: [],
    readingTranslations: [],
    studyGoals: [],
    syncedKv: [],
    backups: [
      { fileName: "noteforge-backup-2026-12-26T10-00-00-000Z", path: "/mock/backups/noteforge-backup-2026-12-26T10-00-00-000Z", kind: "bundle", bytes: 2900000000, createdAt: "2026-12-26T10:00:00.000Z", schemaVersion: 6, attachmentCount: 25, clipCount: 2, inkCount: 4 },
      { fileName: "noteforge-backup-2026-12-25T10-00-00-000Z", path: "/mock/backups/noteforge-backup-2026-12-25T10-00-00-000Z", kind: "bundle", bytes: 2800000000, createdAt: "2026-12-25T10:00:00.000Z", schemaVersion: 6, attachmentCount: 25, clipCount: 1, inkCount: 4 },
      { fileName: "noteforge-backup-2026-12-24T10-00-00-000Z", path: "/mock/backups/noteforge-backup-2026-12-24T10-00-00-000Z", kind: "bundle", bytes: 2800000000, createdAt: "2026-12-24T10:00:00.000Z", schemaVersion: 6, attachmentCount: 24, clipCount: 0, inkCount: 0 },
      { fileName: "noteforge-backup-2026-12-20T10-00-00-000Z.db", path: "/mock/backups/noteforge-backup-2026-12-20T10-00-00-000Z.db", kind: "legacy", bytes: 640000, createdAt: "2026-12-20T10:00:00.000Z", schemaVersion: 5, attachmentCount: 0, clipCount: 0, inkCount: 0 },
      { fileName: "noteforge-backup-premigrate-v5-to-v6-2026-12-19T00-00-00-000Z.db", path: "/mock/backups/noteforge-backup-premigrate-v5-to-v6-2026-12-19T00-00-00-000Z.db", kind: "premigrate", bytes: 749568, createdAt: "2026-12-19T00:00:00.000Z", schemaVersion: 5, attachmentCount: 0, clipCount: 0, inkCount: 0 },
    ],
    courses: qaEmptyCourses ? [] : [
      { id: "c1", name: "高等数学", semester: "2026 秋", color: "#3d5d82", status: "active", examDate: null, sortOrder: 0, noteCount: 2, createdAt: now, updatedAt: now, deletedAt: null },
      { id: "c2", name: "数据结构与算法", semester: "2026 秋", color: "#4a7c59", status: "active", examDate: null, sortOrder: 1, noteCount: 0, createdAt: now, updatedAt: now, deletedAt: null },
    ],
    // Today-bar fixture: dates are relative to the real clock so "today" matches
    // the browser's local day. Due now: f1 f2 f3 f5 f6 (5). Reviewed today: f4.
    // Review days: today, -1, -2, -4 → streak 3. Weakest: 高等数学 (high difficulty).
    reviewDays: [0, 1, 2, 4].map((n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }),
    // Heatmap fixture: 3+5+2+4 = 14 reviews, 2+4+1+3 = 10 rated good → 71%.
    reviewDayStats: [0, 1, 2, 4].map((n, i) => { const d = new Date(); d.setDate(d.getDate() - n); return { day: d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"), reviews: [3, 5, 2, 4][i], good: [2, 4, 1, 3][i] }; }),
    flashcards: (() => {
      const DAY = 86400000;
      const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();
      // 标签用于 NF-033「薄弱标签 Top3」：c1 的高难度卡集中在「泰勒」「中值定理」。
      const card = (id, courseId, frontMd, due, difficulty, reps, lapses, lastReview, stability, tags = []) => ({
        id, courseId, noteId: null, excerptId: null, frontMd, backMd: "答案：" + frontMd,
        sourceType: "manual", tags, state: reps > 0 ? 2 : 0, due, stability, difficulty, reps, lapses,
        lastReview, createdAt: iso(-20 * DAY), updatedAt: iso(-DAY),
      });
      return [
        card("f1", "c1", "泰勒公式展开到三阶", iso(-2 * DAY), 7.5, 4, 2, iso(-3 * DAY), 3.2, ["泰勒", "中值定理"]),
        card("f2", "c1", "导数的定义", iso(-1 * DAY), 6.5, 2, 1, iso(-2 * DAY), 2.1, ["导数"]),
        card("f3", "c1", "拉格朗日中值定理", iso(-1000), 5.5, 1, 0, iso(-1 * DAY), 1.4, ["中值定理"]),
        card("f4", "c1", "麦克劳林展开", iso(2 * DAY), 4.0, 3, 0, iso(-60 * 1000), 4.8, ["泰勒"]),
        card("f5", "c2", "二叉树中序遍历", iso(-1 * DAY), 3.0, 2, 0, iso(-2 * DAY), 2.6),
        card("f6", "c2", "堆排序的稳定性", iso(-1 * DAY), 3.5, 1, 0, iso(-1 * DAY), 1.8),
      ];
    })(),
    notes: [
      { id: "n1", courseId: "c1", documentId: null, parentId: null, title: "长笔记：泰勒公式", contentMd: longBody, contentJson: null, noteType: "note", tags: ["高数"], createdAt: now, updatedAt: now, deletedAt: null },
      { id: "n2", courseId: "c1", documentId: null, parentId: null, title: "短笔记：导数定义", contentMd: "导数表示函数在某点的瞬时变化率。", contentJson: null, noteType: "note", tags: ["高数"], createdAt: now, updatedAt: now, deletedAt: null },
    ],
    documents: [{ id: "d1", courseId: "c1", title: "线代讲义", filePath: "/tmp/noteforge/library/linear.pdf", localAvailable: true, fileType: "pdf", pageCount: 12, createdAt: now, updatedAt: now, deletedAt: null }],
    /** Optional plain-text document contents keyed by document id (for TXT / Markdown reader checks). */
    textDocs: {},
    excerpts: [
      { id: "e1", documentId: "d1", pageNumber: 9, excerptType: "text", contentText: "由复合映射的定义可知，线性变换是特殊的线性映射。后面还有更多说明。", imagePath: null, createdAt: now, updatedAt: now },
    ],
    deadlines: [
      { id: "dl1", courseId: "c1", title: "第三章习题", dueDate: localDate(2), done: false, createdAt: now, updatedAt: now },
      { id: "dl2", courseId: "c2", title: "课程设计", dueDate: localDate(-1), done: false, createdAt: now, updatedAt: now },
    ],
    revisions: [
      { id: "r1", noteId: "n1", title: "长笔记：泰勒公式", contentMd: "## 泰勒公式\\n旧版正文：只写到一阶展开。", noteType: "note", tags: ["高数"], source: "update", createdAt: "2026-12-20T10:00:00.000Z" },
    ],
    harnessTasks: [
      { id: "ht-done", courseId: "c1", title: "线代讲义 · 第 9 页", questionMd: "求矩阵的秩", sourceDocId: "d1", sourcePage: 9, capturePath: "C:/mock/clips/clip-1.png", status: "done", flashcardCount: 0, error: null, noteId: "n-h1", result: { noteId: "n-h1", noteTitle: "矩阵的秩：解答", cardsCreated: 2, cardIds: ["f-h1", "f-h2"], summary: "已整理" }, createdAt: "2026-12-27T09:00:00.000Z", updatedAt: "2026-12-27T09:01:00.000Z", completedAt: "2026-12-27T09:01:00.000Z" },
      { id: "ht-pending", courseId: "c2", title: "整理 2 张闪卡", questionMd: "补全背面推导", sourceDocId: null, sourcePage: null, capturePath: null, status: "pending", flashcardCount: 2, error: null, noteId: null, result: null, createdAt: "2026-12-27T09:05:00.000Z", updatedAt: "2026-12-27T09:05:00.000Z", completedAt: null },
    ],
    recycled: [
      { kind: "note", id: "n-old", title: "回收站里的旧笔记", subtitle: "高等数学", deletedAt: now },
    ],
    conflicts: [
      {
        id: "conf-1", entityType: "note", entityId: "n1", entityLabel: "待决冲突笔记",
        fields: ["contentMd"],
        localSnapshot: { title: "待决冲突笔记", contentMd: "本机版本内容" },
        remoteSnapshot: { title: "待决冲突笔记", contentMd: "远端版本内容" },
        localHlc: "00000000000000000001-0000000001-device-a",
        remoteHlc: "00000000000000000002-0000000002-device-b",
        localDevice: "device-a-123456", remoteDevice: "device-b-654321",
        status: "open", createdAt: now, resolvedAt: null,
      },
    ],
  };
  window.__qaState = state;
  // v2.3.0 手机版：允许用例在 localStorage 里预置 noteforge:qa-platform=android，
  // 让设置面板渲染 Android 专属的局域网客户端 / 「仅文字同步」开关。
  const qaPlatform = (() => {
    try { return window.localStorage.getItem("noteforge:qa-platform") || ""; } catch { return ""; }
  })();
  // v2.3.5 更新推送策略：默认 silent（启动自动检查不会弹窗，不干扰其余用例）；
  // 用例可在 localStorage 预置 noteforge:qa-update-policy=notice 验证启动提醒流程。
  const qaUpdatePolicy = (() => {
    try { return window.localStorage.getItem("noteforge:qa-update-policy") || ""; } catch { return ""; }
  })();
  const info = {
    appVersion: "0.3.0", platform: qaPlatform || "windows", arch: "x86_64", dbPath: "/tmp/noteforge.db",
    sqliteVersion: "3.53.1", journalMode: "wal", walEnabled: true, foreignKeys: true,
    schemaVersion: 5, migrationCount: 5, tableCount: 21, fts5Enabled: true,
    courseCount: 1, noteCount: 2, dbSizeBytes: 131072,
  };
  const mockHttpStatus = (s, running, allowLanOverride) => ({
    supported: true,
    running,
    bind: running ? (allowLanOverride ? "0.0.0.0" : "127.0.0.1") : "",
    port: s.mcpHttpPort || 8766,
    allowLan: Boolean(allowLanOverride),
    url: "http://127.0.0.1:" + (s.mcpHttpPort || 8766) + "/mcp",
    token: "mock-token-123",
    readonlyToken: "mock-ro-token-456",
    rateLimitPerMin: 240,
    portSetting: s.mcpHttpPort || 8766,
  });
  const mockPromptDefaults = {
    mistakeAnalysis: "默认错题解析模板：按看题抓信号 → 关键破局 → 严谨推导整理。",
    review: "默认复盘模板：汇总近 7 天薄弱点、错因与到期闪卡，给出 3 天计划。",
    variation: "默认变式题模板：生成 2 道变式题并各配 1 张闪卡。",
  };
  const mockPromptPayload = (s) => {
    const custom = s.promptTemplatesCustom;
    if (!custom) return { defaults: mockPromptDefaults, current: { ...mockPromptDefaults }, isCustom: false };
    const pick = (value, fallback) => (String(value || "").trim() ? String(value).trim() : fallback);
    return {
      defaults: mockPromptDefaults,
      current: {
        mistakeAnalysis: pick(custom.mistakeAnalysis, mockPromptDefaults.mistakeAnalysis),
        review: pick(custom.review, mockPromptDefaults.review),
        variation: pick(custom.variation, mockPromptDefaults.variation),
      },
      isCustom: true,
    };
  };
  const mockWatcherStatus = (s) => {
    const cfg = s.watcher || { enabled: false, command: "", cooldownSeconds: 60 };
    return {
      enabled: Boolean(cfg.enabled),
      running: Boolean(s.watcherRunning),
      command: cfg.command || "",
      cooldownSeconds: cfg.cooldownSeconds || 60,
      workerRunning: Boolean(s.watcherWorkerRunning),
      pendingCount: (s.harnessTasks || []).filter((t) => t.status === "pending").length,
      triggerCount: s.watcherTriggerCount || 0,
      lastTriggeredAt: s.watcherLastTriggeredAt || null,
      lastExitCode: null,
      lastError: null,
    };
  };
  const ensureHarnessTargets = () => {    state.harnessTargets = state.harnessTargets || [
      { id: "workbuddy", name: "WorkBuddy", configPath: "C:/mock/home/.workbuddy-ai/mcp.json", format: "json", detected: true, configured: false, canInject: true },
      { id: "claude_code", name: "Claude Code", configPath: "C:/mock/home/.claude.json", format: "json", detected: true, configured: false, canInject: true },
      { id: "cursor", name: "Cursor", configPath: "C:/mock/home/.cursor/mcp.json", format: "json", detected: false, configured: false, canInject: true },
      { id: "gemini_cli", name: "Gemini CLI", configPath: "C:/mock/home/.gemini/settings.json", format: "json", detected: false, configured: false, canInject: true },
      { id: "codex_cli", name: "Codex CLI", configPath: "C:/mock/home/.codex/config.toml", format: "toml", detected: true, configured: false, canInject: true },
      { id: "dsh", name: "DeepSeek Harness", configPath: "C:/mock/home/.dsh/profiles/default/cordis.patch.yml", format: "yaml", detected: true, configured: false, canInject: false },
    ];
    return state.harnessTargets;
  };
  window.__qaCalls = [];
  window.__qaErrors = [];
  window.addEventListener("error", (e) => window.__qaErrors.push(String(e.message || e.error)));
  window.addEventListener("unhandledrejection", (e) => window.__qaErrors.push("unhandledrejection: " + String(e.reason)));
  const invoke = async (cmd, args) => {
    window.__qaCalls.push(cmd);
    switch (cmd) {
      case "get_system_info": return info;
      case "check_app_update": return {
        currentVersion: info.appVersion, latestVersion: "1.1.5", updateAvailable: true,
        releaseName: "v1.1.5 — 应用内更新",
        releaseNotes: "## v1.1.5\\n- 设置 → 诊断 新增「检查更新」\\n- 支持 Windows .msi / Android .apk",
        releaseUrl: "https://github.com/whitegivecraig/NoteForge/releases/tag/v1.1.5",
        assetName: "NoteForge_1.1.5_x64_en-US.msi",
        assetUrl: "https://github.com/whitegivecraig/NoteForge/releases/download/v1.1.5/NoteForge_1.1.5_x64_en-US.msi",
        assetSize: 11000000, publishedAt: "2026-12-28T08:00:00Z", platform: "windows",
        policy: qaUpdatePolicy === "notice" ? "notice" : "silent",
      };
      case "open_external_url": {
        state.openedUrls = (state.openedUrls || []).concat([String(args?.url || "")]);
        return null;
      }
      case "open_study_web_window": {
        state.openedStudyWeb = (state.openedStudyWeb || []).concat([{ url: String(args?.url || ""), title: String(args?.title || "") }]);
        return null;
      }
      case "fetch_timetable_url": {
        const url = String(args?.url || "");
        state.fetchedUrls = (state.fetchedUrls || []).concat([url]);
        if (url.includes("11434/api/tags")) {
          return JSON.stringify({ models: [{ name: "qwen2.5:7b" }, { name: "llama3.1:8b" }] });
        }
        if (/open-words|\\.csv/i.test(url)) {
          return "word,phonetic,meaning\\nubiquitous,/juːˈbɪkwɪtəs/,无处不在的\\nmeticulous,/məˈtɪkjələs/,一丝不苟的";
        }
        if (/rss|\\/feed\\/?$|\\.xml|feeds\\.|arxiv|voanews|guardian|sciencedaily|aeon|phys\\.org/i.test(url)) {
          let hash = 0;
          for (let i = 0; i < url.length; i++) hash = (hash * 31 + url.charCodeAt(i)) % 100000;
          const slug = "feed" + hash;
          return '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>QA Wire ' + slug + '</title>'
            + '<item><title><![CDATA[QA Daily Reading A &amp; More]]></title><link>https://daily.example.com/article-' + slug + '-a</link>'
            + '<description><![CDATA[<p>First <b>daily</b> reading passage for learners.</p>]]></description>'
            + '<pubDate>Mon, 05 Jan 2026 08:00:00 GMT</pubDate></item>'
            + '<item><title>QA Daily Reading B</title><link>https://daily.example.com/article-' + slug + '-b</link>'
            + '<description>Second daily passage &amp; notes.</description>'
            + '<pubDate>Tue, 06 Jan 2026 08:00:00 GMT</pubDate></item>'
            + '</channel></rss>';
        }
        return '<!doctype html><html><head><title>Deliberate Practice Guide</title></head><body><nav>Nav</nav><article><h1>Deliberate Practice Guide</h1><p>Learning a language requires deliberate practice and curiosity. See <a href="https://example.com/more">more</a>.</p><ul><li>Focus on weakness</li><li>Get feedback</li></ul><script>alert(1)</script></article><footer>Footer</footer></body></html>';
      }
      case "offline_dictionary_stats": {
        const dict = state.offlineDict || { entries: {}, bytes: 0 };
        return { count: Object.keys(dict.entries).length, bytes: dict.bytes || 0 };
      }
      case "lookup_offline_dictionary": {
        const dict = state.offlineDict || { entries: {}, bytes: 0 };
        const word = String(args?.word || "").trim().toLowerCase();
        return dict.entries[word] || null;
      }
      case "import_offline_dictionary_text":
      case "import_offline_dictionary_path": {
        const dict = state.offlineDict || (state.offlineDict = { entries: {}, bytes: 0 });
        const content = cmd === "import_offline_dictionary_text"
          ? String(args?.content || "")
          : "word,phonetic,definition,translation\\nserendipity,/ˌserənˈdɪpəti/,n. luck,意外发现珍奇事物的能力\\nresilient,/rɪˈzɪliənt/,adj. strong,有韧性的";
        let imported = 0;
        let skipped = 0;
        for (const rawLine of content.split(/\\r?\\n/)) {
          const line = rawLine.trim();
          if (!line || /^word\\s*[,\\t]/i.test(line)) continue;
          const parts = line.includes("\\t") ? line.split("\\t") : line.split(",");
          const word = String(parts[0] || "").trim().toLowerCase();
          const phonetic = String(parts.length >= 4 ? parts[1] : parts.length === 3 ? parts[1] : "").trim();
          const definition = String(parts.length >= 4 ? parts[2] : "").trim();
          const translation = String(parts.length >= 4 ? parts[3] : parts.slice(1).join(",")).trim();
          if (!word || (!translation && !definition && !phonetic)) { skipped += 1; continue; }
          dict.entries[word] = { word, phonetic, definition, translation, tag: "" };
          imported += 1;
        }
        dict.bytes = Object.keys(dict.entries).length * 120;
        return { imported, skipped, total: Object.keys(dict.entries).length };
      }
      case "clear_offline_dictionary": {
        state.offlineDict = { entries: {}, bytes: 0 };
        return { count: 0, bytes: 0 };
      }
      case "ocr_clip_text": return "网课截图 OCR 文本";
      case "list_courses": return state.courses.map((c) => ({ ...c }));
      case "list_notes": return state.notes.filter((n) => !n.deletedAt);
      case "list_flashcards": {
        const list = state.flashcards.filter((c) => !args?.courseId || c.courseId === args.courseId);
        return args?.dueOnly ? list.filter((c) => !c.due || new Date(c.due).getTime() <= Date.now()) : list;
      }
      case "list_review_days": return state.reviewDays;
      case "review_day_stats": return state.reviewDayStats;
      case "review_flashcard": {
        const c = state.flashcards.find((x) => x.id === args?.input?.id);
        if (c) {
          const shortMinutes = Number(args?.input?.shortIntervalMinutes || 0);
          const rating = Number(args?.input?.rating || 3);
          c.reps += 1;
          c.state = shortMinutes > 0 ? 1 : 2;
          c.scheduledDays = shortMinutes > 0 ? 0 : 1;
          c.lastReview = new Date().toISOString();
          c.due = new Date(
            Date.now() + (shortMinutes > 0 ? shortMinutes * 60000 : 86400000),
          ).toISOString();
          if (rating === 1 && shortMinutes <= 0) {
            c.state = 1;
            c.due = new Date(Date.now() + 10 * 60000).toISOString();
          }
        }
        return c || null;
      }
      case "list_documents": return state.documents.filter((d) => !d.deletedAt).map((d) => ({ ...d, localAvailable: d.localAvailable !== false }));
      case "search_notes": return [];
      case "search_workspace": {
        const q = String(args?.query || "");
        return q.includes("泰勒")
          ? [{ kind: "flashcard", id: "f1", title: "泰勒公式的展开点？", snippet: "在 x0 处展开", courseId: "c1", courseName: "高等数学", documentId: null, pageNumber: null, updatedAt: now }]
          : [];
      }
      case "delete_note": { const n = state.notes.find((x) => x.id === args?.id); if (n) n.deletedAt = now; return null; }
      case "restore_note": { const n = state.notes.find((x) => x.id === args?.id); if (n) n.deletedAt = null; return n; }
      case "get_webdav_config": return { url: state.webdavUrl || "", username: state.webdavUser || "", hasPassword: false, syncAttachments: state.syncAttachments !== false };
      case "save_webdav_config": {
        state.webdavUrl = args?.url || "";
        state.webdavUser = args?.username || "";
        return { url: state.webdavUrl, username: state.webdavUser, hasPassword: Boolean(args?.password), syncAttachments: state.syncAttachments !== false };
      }
      case "set_webdav_sync_attachments": {
        state.syncAttachments = Boolean(args?.enabled);
        return { url: state.webdavUrl || "", username: state.webdavUser || "", hasPassword: false, syncAttachments: state.syncAttachments };
      }
      case "webdav_upload_document": {
        const d = state.documents.find((x) => x.id === args?.documentId);
        if (!d) throw new Error("文档不存在");
        return { documentId: d.id, fileName: "book.pdf", bytes: 1024, message: "已上传「" + d.title + "」到云端（1.0 KB）" };
      }
      case "webdav_download_document": {
        const d = state.documents.find((x) => x.id === args?.documentId);
        if (!d) throw new Error("文档不存在");
        d.localAvailable = true;
        return { documentId: d.id, fileName: "book.pdf", bytes: 1024, message: "已从云端下载「" + d.title + "」（1.0 KB）" };
      }
      case "list_reading_library": return { articles: state.readingArticles || [], translations: state.readingTranslations || [] };
      case "save_reading_articles": {
        state.readingArticles = state.readingArticles || [];
        for (const row of args?.rows || []) {
          const idx = state.readingArticles.findIndex((r) => r.id === row.id);
          const next = { ...row, deletedAt: null };
          if (idx >= 0) {
            if ((row.updatedAt ?? 0) >= (state.readingArticles[idx].updatedAt ?? 0)) state.readingArticles[idx] = next;
          } else {
            state.readingArticles.push(next);
          }
        }
        return (args?.rows || []).length;
      }
      case "delete_reading_article": {
        state.readingArticles = state.readingArticles || [];
        const nowMs = Date.now();
        const row = state.readingArticles.find((r) => r.id === args?.id && r.deletedAt == null);
        if (!row) return 0;
        row.deletedAt = nowMs;
        row.updatedAt = Math.max(row.updatedAt || 0, nowMs);
        return 1;
      }
      case "save_reading_translations": {
        state.readingTranslations = state.readingTranslations || [];
        for (const row of args?.rows || []) {
          const idx = state.readingTranslations.findIndex((r) => r.id === row.id);
          const next = { ...row, deletedAt: null };
          if (idx >= 0) state.readingTranslations[idx] = next;
          else state.readingTranslations.push(next);
        }
        return (args?.rows || []).length;
      }
      case "list_study_goals": return (state.studyGoals || []).map((g) => ({ ...g }));
      case "save_study_goal": {
        state.studyGoals = state.studyGoals || [];
        const row = args?.row || {};
        const id = typeof row.id === "string" ? row.id.trim() : "";
        if (!id) return 0;
        const rawValue = Number(row.value);
        const value = Math.min(200, Math.max(5, Math.round(Number.isFinite(rawValue) ? rawValue : 20)));
        const rawUpdated = Number(row.updatedAt);
        const updatedAt = Math.floor(Number.isFinite(rawUpdated) && rawUpdated > 0 ? rawUpdated : Date.now());
        const idx = state.studyGoals.findIndex((g) => g.id === id);
        const next = { id, value, updatedAt };
        if (idx >= 0) {
          const prev = state.studyGoals[idx];
          if (updatedAt > prev.updatedAt || (updatedAt === prev.updatedAt && value !== prev.value)) {
            state.studyGoals[idx] = next;
            return 1;
          }
          return 0;
        }
        state.studyGoals.push(next);
        return 1;
      }
      case "list_synced_kv": return (state.syncedKv || []).map((r) => ({ ...r }));
      case "save_synced_kv": {
        state.syncedKv = state.syncedKv || [];
        const row = args?.row || {};
        const id = typeof row.id === "string" ? row.id.trim() : "";
        if (!id || id.length > 200) return 0;
        const value = typeof row.value === "string" ? row.value : String(row.value ?? "");
        const rawUpdated = Number(row.updatedAt);
        const updatedAt = Math.floor(Number.isFinite(rawUpdated) && rawUpdated > 0 ? rawUpdated : Date.now());
        const idx = state.syncedKv.findIndex((r) => r.id === id);
        const next = { id, value, updatedAt };
        if (idx >= 0) {
          const prev = state.syncedKv[idx];
          if (updatedAt > prev.updatedAt || (updatedAt === prev.updatedAt && value !== prev.value)) {
            state.syncedKv[idx] = next;
            return 1;
          }
          return 0;
        }
        state.syncedKv.push(next);
        return 1;
      }
      case "webdav_sync_now": return {
        merge: { coursesInserted: 0, coursesUpdated: 0, notesInserted: 0, notesUpdated: 0, flashcardsInserted: 0, flashcardsUpdated: 0, reviewLogsInserted: 0, skippedOlder: 0, changedRows: 0 },
        uploadedFiles: 0, downloadedFiles: 0, syncedAt: now, conflictsDetected: 0, peersSynced: 0, warnings: [], autoMergedFields: 0,
        syncAttachments: state.syncAttachments !== false, skippedUploads: state.syncAttachments === false ? 1 : 0, skippedDownloads: 0,
      };
      case "get_lan_sync_info": return { running: state.lanRunning, port: 8765, urls: state.lanRunning ? ["http://192.168.1.20:8765"] : [], error: null, requirePairing: state.lanRunning, pairingCode: state.lanRunning ? "482913" : null };
      case "start_lan_sync": state.lanRunning = true; return { running: true, port: 8765, urls: ["http://192.168.1.20:8765"], error: null, requirePairing: true, pairingCode: "482913" };
      case "stop_lan_sync": state.lanRunning = false; return { running: false, port: 8765, urls: [], error: null, requirePairing: false, pairingCode: null };
      case "get_lan_client_config": return { url: state.lanClientUrl || "", hasPassword: Boolean(state.lanClientHasPass) };
      case "save_lan_client_config": {
        if (typeof args?.url === "string") state.lanClientUrl = args.url;
        if (typeof args?.password === "string" && args.password) state.lanClientHasPass = true;
        return { url: state.lanClientUrl || "", hasPassword: Boolean(state.lanClientHasPass) };
      }
      case "list_backups": return state.backups.slice();
      case "backup_database": {
        const stamp = "noteforge-backup-2027-01-01T05-00-00-000Z";
        if (!state.backups.some((b) => b.fileName === stamp)) {
          state.backups.unshift({
            fileName: stamp, path: "/mock/backups/" + stamp, kind: "bundle", bytes: 1024000,
            createdAt: "2027-01-01T05:00:00.000Z", schemaVersion: 16, attachmentCount: 2, clipCount: 1, inkCount: 0,
          });
        }
        return {
          path: "/mock/backups/" + stamp, bytes: 1024000, createdAt: "2027-01-01T05:00:00.000Z",
          attachmentCount: 2, clipCount: 1, inkCount: 0, reusedCount: 1, reusedBytes: 512000,
        };
      }
      case "restore_backup": {
        const b = state.backups.find((x) => x.fileName === args?.fileName);
        if (!b) throw new Error("备份不存在");
        return {
          restoredFrom: b.fileName, safetyBackupPath: "/mock/backups/noteforge-backup-safety",
          schemaVersion: b.schemaVersion, attachmentCount: b.attachmentCount,
        };
      }
      case "verify_backup": {
        const b = state.backups.find((x) => x.fileName === args?.fileName);
        if (!b) throw new Error("备份文件不存在");
        if (String(b.fileName).includes("broken")) {
          return { ok: false, fileName: b.fileName, kind: b.kind, checkedFiles: b.attachmentCount + 1, checkedBytes: b.bytes, schemaVersion: b.schemaVersion, problems: ["附件校验值不匹配：clips/clip-1.png"] };
        }
        return { ok: true, fileName: b.fileName, kind: b.kind, checkedFiles: b.attachmentCount + 1, checkedBytes: b.bytes, schemaVersion: b.schemaVersion, problems: [] };
      }
      case "prune_backups": {
        const keepN = Math.max(1, Number(args?.keepN) || 3);
        const dryRun = Boolean(args?.dryRun);
        const ordered = state.backups.filter((b) => b.kind !== "premigrate").slice().sort((a, b) => b.fileName.localeCompare(a.fileName));
        const keep = ordered.slice(0, keepN);
        const removed = ordered.slice(keepN);
        const freedOf = (b) => (b.kind === "bundle" ? 700000 : b.bytes);
        const report = {
          dryRun, keepN, kept: keep.length,
          skippedPremigrate: state.backups.filter((b) => b.kind === "premigrate").length,
          removed: removed.map((b) => ({ fileName: b.fileName, kind: b.kind, bytes: b.bytes, freedBytes: freedOf(b) })),
          freedBytes: removed.reduce((sum, b) => sum + freedOf(b), 0),
          problems: [],
        };
        if (!dryRun) {
          const gone = new Set(removed.map((b) => b.fileName));
          state.backups = state.backups.filter((b) => !gone.has(b.fileName));
        }
        return report;
      }
      case "list_ai_providers": return state.aiProviders;
      case "lookup_word_online": {
        const w = String(args?.word || "word");
        return JSON.stringify([{ word: w, phonetic: "/ˈkjuːriəsəti/", meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "a strong desire to know or learn something", example: "Curiosity drives memory." }] }] }]);
      }
      case "ai_chat_completion": {
        const msgs = Array.isArray(args?.messages) ? args.messages : [];
        const all = msgs.map((m) => String(m.content || "")).join("\\n");
        if (all.includes("英译中")) {
          const user = msgs.find((m) => m.role === "user");
          return "【QA译文】" + String(user?.content || "").slice(0, 18) + "…";
        }
        return JSON.stringify({ phonetic: "/ˈkjuːriəsəti/", partOfSpeech: "n.", meaning: "语境释义：好奇心", exampleTranslation: "好奇心是持久记忆的引擎。" });
      }
      case "ai_chat_completion_stream": {
        const msgs = Array.isArray(args?.messages) ? args.messages : [];
        state.aiStreamCalls = (state.aiStreamCalls || []).concat([{
          providerId: String(args?.providerId || ""),
          streamId: String(args?.streamId || ""),
          system: String((msgs.find((m) => m.role === "system") || {}).content || ""),
          lastUser: String([...msgs].reverse().find((m) => m.role === "user")?.content || ""),
          count: msgs.length,
        }]);
        const joined = msgs.map((m) => String(m.content || "")).join("\\n");
        const fence = String.fromCharCode(96, 96, 96);
        if (joined.includes("AI 费曼考官")) {
          if (joined.includes("请现在总结本次抽查")) {
            return "评分：90/100\\n\\n漏洞清单：\\n" + fence + "json\\n[]\\n" + fence;
          }
          const gaps = [{ concept: "极限未定式", weakness: "0·∞ 型转化不熟", frontMd: "0·∞ 型未定式的标准处理步骤？", backMd: "先化为 0/0 或 ∞/∞ 型，再等价替换或洛必达。" }];
          return "评分：90/100\\n\\n漏洞清单：\\n" + fence + "json\\n" + JSON.stringify(gaps) + "\\n" + fence;
        }
        return "（mock）收到你的问题。";
      }
      case "list_ai_conversations": return [];
      case "list_ai_messages": return [];
      case "save_ai_provider": {
        const input = args?.input || {};
        const saved = {
          id: input.id || "p1", name: input.name || "", providerType: input.providerType || "ollama",
          baseUrl: input.baseUrl || "", model: input.model || "", hasApiKey: Boolean(input.apiKey),
          apiKeyMasked: input.apiKey ? "••••" : "", isDefault: input.isDefault !== false,
          createdAt: now, updatedAt: now,
        };
        state.aiProviders = [...state.aiProviders.filter((p) => p.id !== saved.id), saved];
        return saved;
      }
      case "delete_ai_provider": { state.aiProviders = state.aiProviders.filter((p) => p.id !== args?.id); return null; }
      case "list_note_revisions": return state.revisions;
      case "restore_note_revision": return state.notes.find((n) => !n.deletedAt) || state.notes[0];
      case "list_recycle_bin": return { retentionDays: 30, items: state.recycled };
      case "restore_recycle_item": { state.recycled = state.recycled.filter((i) => !(i.id === args?.id && i.kind === args?.kind)); return null; }
      case "purge_recycle_item": { state.recycled = state.recycled.filter((i) => !(i.id === args?.id && i.kind === args?.kind)); return null; }
      case "empty_recycle_bin": { const n = state.recycled.length; state.recycled = []; return n; }
      case "set_recycle_retention_days": return args?.days ?? 30;
      case "export_workspace_obsidian": return { files: [], courseCount: 1, noteCount: 2 };
      case "export_flashcards_anki_csv": return { content: "#separator:Comma\\n", cardCount: 0 };
      case "get_sync_status": return {
        deviceId: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4", pendingChanges: 3, latestSeq: 12, changesTotal: 12,
        lastFeedSeq: 9, lastSyncAt: "2026-12-21T09:00:00.000Z", openConflicts: state.conflicts.length,
        peers: [{ peerDeviceId: "peer-device-abcdef12", lastSeq: 5, lastHlc: "00000000000000000001-0000000001-peer", lastSyncedAt: "2026-12-21T09:00:00.000Z" }],
      };
      case "list_sync_conflicts": return state.conflicts;
      case "resolve_sync_conflict": {
        state.conflicts = state.conflicts.filter((c) => c.id !== args?.conflictId);
        return { conflictId: args?.conflictId, status: args?.resolution ?? "local", copyNoteId: null, message: "已采用本机版本：待决冲突笔记" };
      }
      case "verify_sync_integrity": return {
        integrityOk: true, ftsOk: true, attachmentsChecked: 1, attachmentsMissing: 0, attachmentsCorrupted: 0,
        changesTotal: 12, conflictsOpen: state.conflicts.length, detail: "数据库、全文索引与附件校验均通过",
      };
      case "rebuild_search_index": return 2;
      case "read_clip_image": return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==";
      case "read_document_bytes": {
        const textDoc = state.textDocs && args?.documentId ? state.textDocs[args.documentId] : null;
        if (typeof textDoc === "string") return new TextEncoder().encode(textDoc);
        return state.tinyPdf === true ? buildQaPdf() : new Uint8Array(0);
      }
      case "list_deadlines": {
        let list = state.deadlines.filter((d) => !args?.courseId || d.courseId === args.courseId);
        if (!args?.includeDone) list = list.filter((d) => !d.done);
        return list.slice().sort((a, b) => (a.done === b.done ? a.dueDate.localeCompare(b.dueDate) : (a.done ? 1 : -1)));
      }
      case "create_deadline": {
        const input = args?.input || {};
        const item = { id: "dl-" + (state.deadlines.length + 1), courseId: input.courseId || null, title: input.title || "", dueDate: input.dueDate || "", done: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        state.deadlines.push(item);
        return item;
      }
      case "update_deadline": {
        const input = args?.input || {};
        const item = state.deadlines.find((d) => d.id === input.id);
        if (!item) return null;
        if (typeof input.title === "string") item.title = input.title;
        if (typeof input.dueDate === "string") item.dueDate = input.dueDate;
        if (typeof input.done === "boolean") item.done = input.done;
        item.updatedAt = new Date().toISOString();
        return item;
      }
      case "delete_deadline": { state.deadlines = state.deadlines.filter((d) => d.id !== args?.id); return null; }
      case "create_note": {
        const input = args?.input || {};
        const note = { id: "n-" + (state.notes.length + 1), courseId: input.courseId || "c1", documentId: input.documentId || null, parentId: input.parentId || null, title: input.title || "未命名笔记", contentMd: input.contentMd || "", contentJson: null, noteType: input.noteType || "note", tags: input.tags || [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null };
        state.notes.push(note);
        return note;
      }
      case "create_course": {
        const input = args?.input || {};
        const course = { id: "c-" + (state.courses.length + 1), name: input.name || "新课程", semester: input.semester || "长期", color: input.color || "#3a6e7c", status: "active", examDate: null, noteCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null };
        state.courses.push(course);
        return course;
      }
      case "create_document": {
        const input = args?.input || {};
        state.lastCreateDocument = input;
        return { id: "d-created-" + (state.documents.length + 1), courseId: input.courseId || "c1", title: input.title || "", filePath: input.filePath || "", localAvailable: true, fileType: input.fileType || "other", pageCount: input.pageCount || 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null };
      }
      case "create_flashcard": {
        const input = args?.input || {};
        const card = { id: "f-" + (state.flashcards.length + 1), courseId: input.courseId || "c1", noteId: input.noteId || null, excerptId: input.excerptId || null, frontMd: input.frontMd || "", backMd: input.backMd || "", sourceType: input.sourceType || "manual", tags: input.tags || [], state: 0, due: null, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        state.flashcards.push(card);
        return card;
      }
      case "create_flashcards_batch": {
        const inputs = Array.isArray(args?.inputs) ? args.inputs : [];
        const created = inputs.map((input) => {
          const card = { id: "f-" + (state.flashcards.length + 1), courseId: input.courseId || "c1", noteId: input.noteId || null, excerptId: input.excerptId || null, frontMd: input.frontMd || "", backMd: input.backMd || "", sourceType: input.sourceType || "manual", tags: input.tags || [], state: 0, due: null, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
          state.flashcards.push(card);
          return card;
        });
        return created;
      }
      case "list_excerpts": return state.excerpts.filter((e) => e.documentId === args?.documentId);
      case "list_harness_tasks": return state.harnessTasks;
      case "harness_mcp_info": return {
        mcpExe: "C:/mock/noteforge-mcp.exe", mcpExeExists: true, dataDir: "C:/mock/data", dbPath: "C:/mock/data/noteforge.db",
        tools: ["list_bookshelf", "get_pending_study_tasks", "claim_study_task", "render_pdf_page", "save_markdown_note", "create_flashcards", "complete_study_task", "fail_study_task"],
        workbuddyConfig: JSON.stringify({ mcpServers: { noteforge: { type: "stdio", command: "C:/mock/noteforge-mcp.exe", args: [], env: { NOTEFORGE_DATA_DIR: "C:/mock/data" } } } }, null, 2),
        dshConfig: "- insert:\\n    - id: mcp-noteforge\\n      name: dsh-mcp-client",
        promptExample: "请用 noteforge 的 MCP 工具查看待整理任务",
      };
      case "get_harness_mcp_http_status": {
        const running = Boolean(state.mcpHttpRunning);
        return { ...mockHttpStatus(state, running) };
      }
      case "start_harness_mcp_http_server": {
        state.mcpHttpRunning = true;
        if (args?.port) state.mcpHttpPort = args.port;
        return { ...mockHttpStatus(state, true, Boolean(args?.allowLan)) };
      }
      case "stop_harness_mcp_http_server": {
        state.mcpHttpRunning = false;
        return { ...mockHttpStatus(state, false) };
      }
      case "get_harness_mcp_audit_log": {
        const log = state.mcpAuditLog || [
          { at: "2027-01-01T09:00:00Z", remote: "192.168.1.20", role: "read_only", method: "tools/call", tool: "save_markdown_note", status: "denied" },
          { at: "2027-01-01T08:59:30Z", remote: "192.168.1.20", role: "read_only", method: "tools/call", tool: "list_bookshelf", status: "ok" },
        ];
        const limit = Number(args?.limit || 50);
        return log.slice(-limit);
      }
      case "get_prompt_templates": {
        return mockPromptPayload(state);
      }
      case "save_prompt_templates": {
        const input = args?.input || {};
        state.promptTemplatesCustom = {
          mistakeAnalysis: String(input.mistakeAnalysis ?? "").trim(),
          review: String(input.review ?? "").trim(),
          variation: String(input.variation ?? "").trim(),
        };
        return mockPromptPayload(state);
      }
      case "reset_prompt_templates": {
        state.promptTemplatesCustom = null;
        return mockPromptPayload(state);
      }
      case "get_harness_watcher_status": {
        return mockWatcherStatus(state);
      }
      case "save_harness_watcher_config": {
        const input = args?.input || {};
        if (input.enabled && !String(input.command || "").trim()) {
          throw new Error("请先填写要自动运行的 Worker 命令");
        }
        state.watcher = {
          enabled: Boolean(input.enabled),
          command: String(input.command || "").trim(),
          cooldownSeconds: Math.min(3600, Math.max(5, Number(input.cooldownSeconds) || 60)),
        };
        state.watcherRunning = Boolean(state.watcher.enabled);
        if (!state.watcher.enabled) state.watcherWorkerRunning = false;
        return mockWatcherStatus(state);
      }
      case "start_harness_watcher": {
        state.watcher = { ...(state.watcher || { command: "mock-worker", cooldownSeconds: 60 }), enabled: true };
        state.watcherRunning = true;
        return mockWatcherStatus(state);
      }
      case "stop_harness_watcher": {
        state.watcher = { ...(state.watcher || { command: "", cooldownSeconds: 60 }), enabled: false };
        state.watcherRunning = false;
        state.watcherWorkerRunning = false;
        return mockWatcherStatus(state);
      }
      case "trigger_harness_watcher_now": {
        if (!state.watcher?.command) throw new Error("请先填写并保存 Worker 命令");
        if (!state.watcherRunning) throw new Error("请先开启队列自动整理");
        state.watcherTriggerCount = (state.watcherTriggerCount || 0) + 1;
        state.watcherLastTriggeredAt = "2027-01-01T10:00:00Z";
        state.watcherWorkerRunning = true;
        return mockWatcherStatus(state);
      }
      case "run_harness_mcp_self_test": {
        return {
          ok: true, mcpExe: "C:/mock/noteforge-mcp.exe", mcpExeExists: true, stdioOk: true, latencyMs: 42,
          serverName: "noteforge", protocolVersion: "2024-11-05", toolCount: 8,
          toolNames: ["list_bookshelf", "get_pending_study_tasks", "claim_study_task", "render_pdf_page", "save_markdown_note", "create_flashcards", "complete_study_task", "fail_study_task"],
          bookshelfCount: 2, httpChecked: Boolean(state.mcpHttpRunning), httpOk: Boolean(state.mcpHttpRunning), httpDetail: state.mcpHttpRunning ? "ok" : "not running", error: null,
        };
      }
      case "detect_harness_targets": {
        return ensureHarnessTargets().map((t) => ({ ...t }));
      }
      case "inject_harness_mcp_config": {
        const id = String(args?.id || "");
        const target = ensureHarnessTargets().find((t) => t.id === id);
        if (!target) throw new Error("未知的接入目标：" + id);
        if (!target.canInject) throw new Error(target.name + " 的配置文件需要手动粘贴（暂不支持自动写入）");
        if (!target.detected) throw new Error(target.name + " 未检测到，请先安装");
        const changed = !target.configured;
        target.configured = true;
        state.harnessInjections = state.harnessInjections || [];
        state.harnessInjections.push({ id });
        return {
          id: target.id, name: target.name, configPath: target.configPath,
          backupPath: target.format === "json" ? target.configPath + ".bak" : target.configPath + ".bak",
          changed, configured: true, message: target.name + " 已写入 " + target.configPath,
        };
      }
      case "create_harness_task": {
        const input = args?.input || {};
        const task = { id: "ht-" + (state.harnessTasks.length + 1), courseId: input.courseId || "c1", title: input.title || "新任务", questionMd: input.questionMd || "", sourceDocId: input.sourceDocId || null, sourcePage: input.sourcePage ?? null, capturePath: input.capturePath || null, status: "pending", flashcardCount: (input.flashcardIds || []).length, error: null, failureCategory: null, retryCount: 0, noteId: null, result: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), completedAt: null };
        state.harnessTasks.unshift(task);
        return task;
      }
      case "retry_harness_task": {
        const task = state.harnessTasks.find((t) => t.id === args?.id);
        if (!task) throw new Error("任务不存在");
        if (task.status !== "failed" && task.status !== "canceled") throw new Error("只有失败或已取消的任务可以重试");
        if ((task.retryCount || 0) >= 3) throw new Error("该任务已重试 3 次，仍未成功");
        task.status = "pending";
        task.error = null;
        task.failureCategory = null;
        task.retryCount = (task.retryCount || 0) + 1;
        task.updatedAt = new Date().toISOString();
        return task;
      }
      case "cancel_harness_task": {
        const task = state.harnessTasks.find((t) => t.id === args?.id);
        if (task) task.status = "canceled";
        return task || null;
      }
      case "update_harness_task_question": {
        const task = state.harnessTasks.find((t) => t.id === args?.id);
        if (!task) throw new Error("任务不存在");
        if (task.status === "pending") {
          task.questionMd = String(args?.questionMd ?? "");
          task.updatedAt = new Date().toISOString();
        }
        return task;
      }
      case "delete_harness_task": {
        state.harnessTasks = state.harnessTasks.filter((t) => t.id !== args?.id);
        return null;
      }
      case "plugin:event|listen": return 1;
      case "plugin:event|unlisten": return null;
      case "list_annotations": return state.annotations || [];
case "delete_annotation": {
  state.annotations = (state.annotations || []).filter((a) => a.id !== args?.id);
  return null;
}
      case "ocr_capability": return false;
      case "read_document_range": return new Uint8Array(0);
      case "read_native_ink_strokes": return state.nativeInk ?? null;
      case "save_harness_capture": {
        const input = args?.input || {};
        state.harnessCaptures = state.harnessCaptures || [];
        const cap = { fileName: "clip-qa-harness.png", imagePath: "/tmp/noteforge/clips/clip-qa-harness.png", pageNumber: input.pageNumber ?? 1 };
        state.harnessCaptures.push(cap);
        return { fileName: cap.fileName, imagePath: cap.imagePath };
      }
      case "document_file_size": return 0;
      default: return null;
    }
  };
  let callbackId = 1;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback: () => callbackId++,
    unregisterCallback: () => {},
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
  };
})();
`;

const failures = [];
