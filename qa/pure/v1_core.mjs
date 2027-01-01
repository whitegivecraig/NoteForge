import { pureEnv } from "./env.mjs";

export async function runV1Core() {
  const { assert, readFileSync, existsSync, stripTypeScriptTypes, buildPreviewMarkdown, previewMarkdown, unescapeMarkdownInline, RICH_TEXT_INLINE_TOKENS, checks, check, checkAsync, aiAnswerNoteTitle, distillAiFlashcardAnswer, isLocalModelEndpoint, sanitizePdfText, cleanTextForSpeech, isTtsAvailable, normalizeSpeechLang, pickVoice, resolveSpeechLang, speakText, splitSpeechChunks, stopSpeaking, daysUntilDue, describeDeadline, formatDeadlineDate, localDateKey, sortDeadlines, FOCUS_ACTIVE_TIMER_STORAGE_KEY, FOCUS_SESSION_MAX_RECORDS, FOCUS_SESSIONS_STORAGE_KEY, POMODORO_PRESET_MINUTES, appendFocusSession, buildFocusRecord, buildTodayActionItems, computeFocusSummary, focusElapsedSec, focusRemainingSec, formatFocusClock, formatFocusDuration, idleFocusTimer, isPomodoroComplete, loadFocusActiveTimer, loadFocusSessions, normalizeFocusActiveTimer, saveFocusActiveTimer, saveFocusSessions, dismissReminderForDay, normalizeReminderSettings, normalizeReminderTime, shouldShowReminder, buildMistakeNoteDraft, filterMistakeNotes, mistakeMastery, mistakeReasonOf, mistakeReasonTag, normalizeMistakeReason, splitMistakeContent, splitMistakeTags, toggleMistakeReason, DEFAULT_WEB_BOOKMARKS, WEB_CATEGORY_META, WEB_HUB_STORAGE_KEY, deleteWebBookmark, filterWebBookmarks, loadWebBookmarks, normalizeWebUrl, parseWebCapturePayload, resetDefaultBookmarks, saveWebBookmarks, upsertWebBookmark, extractReadableMarkdownFromHtml, LAST_AUTO_WEEK_STORAGE_KEY, LATEST_DIGEST_STORAGE_KEY, WEEKLY_AUTO_REFRESH_STORAGE_KEY, buildExamSprintPrompt, buildLearningDigest, buildWeeklyReportPrompt, generateLocalExamSprintPlan, generateLocalWeeklyReport, getLastAutoWeekKey, isWeeklyAutoRefreshEnabled, loadLatestDigest, saveLatestDigest, setLastAutoWeekKey, setWeeklyAutoRefreshEnabled, shouldAutoRefreshWeeklyDigest, weekKeyOf, cleanDraftBody, draftFlashcardFromExcerpt, draftFlashcardFromNote, firstSentence, normalizeThemeMode, resolveThemeMode, installPdfRuntimePolyfills, backHandlerCount, pushBackHandler, resetBackHandlers, runBackHandlers, DEFAULT_PERIODS, PERIOD_PRESETS, applyPeriodPreset, createDefaultTimetableConfig, exportTimetableToIcs, getCurrentSemesterWeek, getNextClassToday, getTodaySlots, hhmmToMinutes, isSlotActiveInWeek, isValidPeriodSequence, minutesToHhmm, normalizeHhmm, normalizePeriods, parseAiTimetableJson, parseHtmlTimetable, parseIcsTimetable, parseWakeUpOrCsvTimetable, computeStudyStats, buildMcpHttpBlocks, countOpenHarnessTasks, describeHarnessCompletion, harnessTaskSignature, parseDocWikilink, KNOWLEDGE_MASTERY_META, buildCourseKnowledgeGraph, buildFeynmanSeedFromNode, extractWikilinks, filterKnowledgeNodes, layoutKnowledgeGraph, FEYNMAN_HISTORY_LIMIT, FEYNMAN_HISTORY_STORAGE_KEY, FEYNMAN_MODE_META, appendFeynmanHistory, buildFeynmanReviewNote, buildFeynmanSystemPrompt, buildFeynmanTopicContext, buildFreeWebFeynmanPrompt, loadFeynmanHistory, normalizeFeynmanHistory, parseFeynmanGapsFromReply, pickCourseWeakTopics, saveFeynmanHistory, argbIntToCssColor, mapContinuousNativeInkToPages, mapScratchNativeInkToPage, parseNativeInkPayload, collectHandwritingPages, isAndroidPenOnlyEnv, isSelectableTextDocument, pdfjsAssetPaths, pdfjsDocumentOptions, isLegacyHarnessCaptureText, LEGACY_HARNESS_CAPTION_PREFIX, NOTE_TEMPLATES, getNoteTemplate, DOUBLE_CONFIRM_WINDOW_MS, nextConfirmState, FONT_SCALE_OPTIONS, FONT_SCALE_STORAGE_KEY, applyFontScale, normalizeFontScale, readFontScale, saveFontScale, ONBOARDING_STEPS, ONBOARDING_STORAGE_KEY, clampOnboardingStep, isOnboardingDone, markOnboardingDone, resetOnboarding, IGNORED_UPDATE_KEY, RELEASES_PAGE_URL, clearIgnoredUpdateVersion, describeUpdateResult, formatReleaseDate, formatReleaseNotes, hasInstallerAsset, ignoreUpdateVersion, isUpdateIgnored, normalizeVersionLabel, readIgnoredUpdateVersion, resolveDownloadUrl, SEEN_UPDATE_KEY, compareVersionLabels, markUpdateSeen, normalizeUpdatePolicy, readSeenUpdateVersion, shouldAutoShowUpdate, shouldPushUpdateNotice, VOCAB_IMPORT_LIMIT, articleCandidateToEntry, buildPastedVocabPreview, buildVocabPreview, describeVocabFormat, describeVocabPreview, extractArticleVocab, hasVocabTag, normalizeVocabWord, splitDelimitedRows, vocabDraft, vocabKeyFromFront, DEFAULT_VOCAB_DAILY_GOAL, MAX_VOCAB_DAILY_GOAL, MIN_VOCAB_DAILY_GOAL, VOCAB_DAILY_GOAL_STORAGE_KEY, VOCAB_TAG, buildVocabCloze, buildVocabQueue, checkSpelling, clampVocabDailyGoal, computeVocabToday, filterVocabCards, vocabHasVocabTag, isSpellingCorrect, isVocabCard, maskVocabWord, maskWordInSentence, normalizeSpellingAnswer, parseVocabCard, parseVocabEntry, readVocabDailyGoal, saveVocabDailyGoal, serializeVocabEntry, spellingHint, validateVocabEntry, vocabDocLink, vocabTags, DICT_CACHE_KEY, WORD_ENCOUNTERS_STORAGE_KEY, WRITING_LEVELS, buildWritingCorrectionPrompt, extractCorrectionPhrases, findLocalVocabCard, getHighFreqWords, getWordEncounter, isSingleEnglishWord, looksEnglishText, lookupWord, lookupWordWithAiContext, offlineEntryToLookupResult, parseAiWordJson, parseDictionaryApiJson, recordWordEncounter, splitArticleSentences, tokenizeArticleParagraphs, translateWithAi, wordMatchesVocab, PDF_READING_MAX_PAGES, parsePageRange, reconstructPdfPageText, shouldFallbackToOcr, DEFAULT_RSS_FEEDS, RSS_FEEDS_STORAGE_KEY, RSS_MAX_ITEMS_PER_FEED, appendCustomRssFeed, loadRssFeeds, mergeRssFeedItems, parseRssOrAtomXml, resetRssFeeds, saveRssFeeds, STARTER_PROFILES, normalizeStarterCourseKey, planStarterCourses } = pureEnv;
// NF-056: AI answer → note title
check("NF-056 取首个标题，去掉 ## 标记", () => {
  const title = aiAnswerNoteTitle("## 一句话解释\n矩阵的秩是矩阵中线性无关的行（或列）的最大数量。");
  assert.equal(title, "AI 解答：一句话解释");
  assert.ok(!title.includes("#"));
});

check("NF-056 无标题时取首句纯文本并去掉加粗 / 列表 / 公式标记", () => {
  const md = "**矩阵的秩**是矩阵中线性无关的行（或列）的最大数量。求法如下：\n- 行化简\n- 数非零行";
  assert.equal(aiAnswerNoteTitle(md), "AI 解答：矩阵的秩是矩阵中线性无关的行（或列）的最大数量。");
});

check("NF-056 超长首句在逗号处断开并带省略号，不保留 ## 或裸截断", () => {
  const md = "## 矩阵的秩\n\n矩阵的秩是矩阵中线性无关的行（或列）的最大数量，也就是非零子式的最高阶数。";
  const title = aiAnswerNoteTitle(md);
  assert.equal(title, "AI 解答：矩阵的秩");
  const bodyTitle = aiAnswerNoteTitle(md.split("\n\n")[1]);
  assert.ok(bodyTitle.endsWith("…"), bodyTitle);
  assert.ok(!bodyTitle.includes("##"));
  assert.ok(bodyTitle.includes("最大数量"), bodyTitle);
});

check("NF-056 空回答兜底", () => {
  assert.equal(aiAnswerNoteTitle("   \n##   \n"), "AI 解答：回答");
  assert.equal(aiAnswerNoteTitle("```\ncode only\n```"), "AI 解答：code only");
});

check("NF-074 通用标题「题目」不作为笔记标题，改用正文首句", () => {
  const md = "## 题目\n\n求矩阵 A = [[2,1,0],[0,2,0],[0,0,3]] 的特征值与特征向量，并判断 A 是否可对角化。请给出完整解题步骤。\n\n### 1. 求特征值\n略";
  const title = aiAnswerNoteTitle(md, "AI 解答：", 48);
  assert.ok(!title.includes("题目"), title);
  assert.ok(title.includes("求矩阵"), title);
  assert.ok(title.endsWith("…"), title);
  assert.ok(!title.includes("##"), title);
  // Real headings keep working as titles.
  assert.equal(aiAnswerNoteTitle("## 一句话解释\n矩阵的秩是线性无关的行（或列）的最大数量。"), "AI 解答：一句话解释");
});

check("NF-074 题干被独立公式块拆成多行时跳过公式块并拼成完整标题", () => {
  const md =
    "## 题目\n\n求矩阵  \n\\[\nA=\\begin{pmatrix}\n2&1&0\\\\\n0&2&0\\\\\n0&0&3\n\\end{pmatrix}\n\\]\n的特征值与特征向量，并判断 \\(A\\) 是否可对角化。\n\n## 1. 求特征值\n略";
  const title = aiAnswerNoteTitle(md, "AI 解答：", 48);
  assert.equal(title, "AI 解答：求矩阵的特征值与特征向量，并判断 A 是否可对角化。");
  assert.ok(!title.includes("\\"), title);
  assert.ok(!title.includes("题目"), title);
  // A real heading followed by a formula block is still the title.
  assert.equal(aiAnswerNoteTitle("## 解题思路\n\n\\[\nx=2\n\\]\n\n所以 x=2 是唯一解。"), "AI 解答：解题思路");
});

// NF-058: AI answer → flashcard draft
check("NF-058 默认背面提炼「一句话解释 / 要点」小节", () => {
  const md = "## 一句话解释\n矩阵的秩是线性无关的行向量的最大个数。\n\n## 求法\n1. 行化简\n2. 数非零行\n\n## 参考答案\n略";
  const back = distillAiFlashcardAnswer(md);
  assert.equal(back, "矩阵的秩是线性无关的行向量的最大个数。");
  assert.ok(!back.includes("##"));
});

check("NF-058 无关键小节时取首段正文，跳过标题与代码块", () => {
  const md = "### 方法\n\n行化简后数非零行，就是矩阵的秩。\n\n## 例子\n继续说明。";
  assert.equal(distillAiFlashcardAnswer(md), "行化简后数非零行，就是矩阵的秩。");
});

check("NF-058 默认背面不带上小节末尾的分隔线 ---", () => {
  const md = "## 一句话理解矩阵的秩\n矩阵的秩是线性无关行向量的最大个数。\n\n---\n\n## 自测题\n求 r(A)。";
  assert.equal(distillAiFlashcardAnswer(md), "矩阵的秩是线性无关行向量的最大个数。");
});

check("NF-058 超长小节在句末截断", () => {
  const sentence = "矩阵的秩等于行阶梯形中非零行的个数。".repeat(20);
  const back = distillAiFlashcardAnswer(`## 要点\n${sentence}`);
  assert.ok(back.length <= 220, String(back.length));
  assert.ok(back.endsWith("。"), back.slice(-8));
});

check("NF-075 提炼闪卡背面不截断公式块：结论为整段公式时保留完整公式", () => {
  const md =
    "## 题目\n略\n\n## 结论\n\n\\[\n\\boxed{\n\\begin{aligned}\n&\\text{特征值： } \\lambda=2 \\text{（代数重数 }2\\text{）},\\quad \\lambda=3 \\text{（代数重数 }1\\text{）};\\\\[4pt]\n&\\lambda=2 \\text{ 的特征向量： } c\\begin{pmatrix}1\\\\0\\\\0\\end{pmatrix},\\quad c\\neq 0;\\\\[4pt]\n&\\lambda=3 \\text{ 的特征向量： } c\\begin{pmatrix}0\\\\0\\\\1\\end{pmatrix},\\quad c\\neq 0;\\\\[4pt]\n&\\text{因为 } \\lambda=2 \\text{ 的几何重数 }1<2=\\text{代数重数，所以 }A\\text{ 不可对角化。}\n\\end{aligned}\n}\n\\]\n\n事实上，\\(A\\) 中含有一个 Jordan 块。";
  const back = distillAiFlashcardAnswer(md);
  assert.ok(back.startsWith("\\["), back.slice(0, 12));
  assert.ok(back.endsWith("\\]"), back.slice(-12));
  assert.ok(back.includes("\\end{aligned}"), back.slice(-40));
  assert.ok(back.includes("不可对角化"), back.slice(-40));
  assert.ok(!back.includes("Jordan"), back.slice(-30));
  // Prose followed by a formula: the cut lands before the formula, never inside it.
  const mixed = "## 结论\n" + "这是一段很长的结论文字。".repeat(30) + "\n\\[\nx=1\n\\]";
  const m = distillAiFlashcardAnswer(mixed);
  assert.ok(!m.includes("\\["), m.slice(-20));
  assert.ok(m.endsWith("。"), m.slice(-8));
});

check("NF-076 无关键小节时闪卡背面优先取结论/boxed 总结，而非开头的「设 A=…」", () => {
  const md =
    "设 \\(A=\\begin{pmatrix}2&1&0\\\\0&2&0\\\\0&0&3\\end{pmatrix}\\).\n\n## 1. 求特征值\n\n计算得特征值为 2,2,3。\n\n## 3. 判断是否可对角化\n\n因此矩阵 \\(A\\) **不可对角化**。\n\n\\[\n\\boxed{\n\\begin{aligned}\n&\\text{特征值： }2,2,3;\\\\\n&A\\text{ 不可对角化。}\n\\end{aligned}\n}\n\\]\n\n补充：含有 2 阶若尔当块。";
  const back = distillAiFlashcardAnswer(md);
  assert.ok(back.startsWith("\\["), back.slice(0, 12));
  assert.ok(back.endsWith("\\]"), back.slice(-12));
  assert.ok(back.includes("不可对角化"), back.slice(-30));
  assert.ok(!back.includes("若尔当"), back.slice(-30));
  // Without a boxed summary the last concluding paragraph wins.
  const noBox = "设 \\(x=1\\)。\n\n## 步骤\n\n代入计算。\n\n因此 \\(x=2\\) 是唯一解。\n\n补充：另一种方法略。";
  assert.equal(distillAiFlashcardAnswer(noBox), "因此 \\(x=2\\) 是唯一解。");
});

check("NF-077 隐私提示按实际 Base URL 判断是否本机模型", () => {
  assert.equal(isLocalModelEndpoint("ollama", "http://localhost:11434/v1"), true);
  assert.equal(isLocalModelEndpoint("ollama", "http://127.0.0.1:11434/v1"), true);
  assert.equal(isLocalModelEndpoint("ollama", "http://[::1]:11434/v1"), true);
  assert.equal(isLocalModelEndpoint("ollama", "https://api.deepseek.com"), false);
  assert.equal(isLocalModelEndpoint("openai_compatible", "http://localhost:8080/v1"), false);
  assert.equal(isLocalModelEndpoint("ollama", "not a url"), false);
});

// NF-062: PDF text sanitisation
check("NF-062 摘要清洗 PUA（BMP 与补充平面）、控制字符与零宽字符", () => {
  const raw = "矩阵的秩\u{A3AC}线性无关 \u{E000}\u{100000}\u{100000}第三节 向量组的秩 ８１ \u{100000}\u{200B}\u{0007}\u{FFFD}";
  assert.equal(sanitizePdfText(raw), "矩阵的秩，线性无关 第三节 向量组的秩 ８１");
});

check("NF-062 折叠连续空白与换行", () => {
  assert.equal(sanitizePdfText("  矩阵的秩  \n\n  线性无关\t个数  "), "矩阵的秩 线性无关 个数");
});

check("v2.4.1 PDF 文本清洗：私有区省略号与逗号在丢弃前归一化", () => {
  assert.equal(
    sanitizePdfText("记为ｄｉａｇ(ａ１\u{A3AC}ａ２\u{1001BA}"),
    "记为ｄｉａｇ(ａ１，ａ２…",
  );
  assert.equal(sanitizePdfText("前\u{1001BA}\u{E000}后"), "前…后");
});


// SG-06: deadline relative labels and ordering
check("SG-06 截止日相对文案：逾期 / 今天 / 明天 / 3 天内 / 以后 / 已完成", () => {
  const now = new Date(2026, 11, 26, 21, 0, 0);
  assert.deepEqual(describeDeadline({ dueDate: "2026-12-25", done: false }, now), { relative: "已逾期 1 天", tone: "overdue", days: -1 });
  assert.deepEqual(describeDeadline({ dueDate: "2026-12-26", done: false }, now), { relative: "今天截止", tone: "today", days: 0 });
  assert.deepEqual(describeDeadline({ dueDate: "2026-12-27", done: false }, now), { relative: "明天截止", tone: "soon", days: 1 });
  assert.deepEqual(describeDeadline({ dueDate: "2026-12-29", done: false }, now), { relative: "3 天后截止", tone: "soon", days: 3 });
  assert.equal(describeDeadline({ dueDate: "2026-12-30", done: false }, now).tone, "normal");
  assert.equal(describeDeadline({ dueDate: "2026-12-25", done: true }, now).tone, "done");
  assert.equal(daysUntilDue("2026-02-30", now), null);
  assert.equal(formatDeadlineDate("2026-12-28"), "12月28日");
});

check("SG-06 截止事项排序：未完成按日期升序在前，已完成在后", () => {
  const sorted = sortDeadlines([
    { id: "done", done: true, dueDate: "2026-12-01", createdAt: "2026-12-01T00:00:00Z" },
    { id: "late", done: false, dueDate: "2027-01-10", createdAt: "2026-12-01T00:00:00Z" },
    { id: "soon", done: false, dueDate: "2026-12-28", createdAt: "2026-12-02T00:00:00Z" },
  ]);
  assert.deepEqual(sorted.map((d) => d.id), ["soon", "late", "done"]);
});

// SG-08: reminder decision table
check("SG-08 复习提醒：未开启 / 已忽略 / 计划完成 / 未到点都不提醒，到点且有余量才提醒", () => {
  const now = new Date(2026, 11, 26, 20, 30, 0);
  const base = { settings: { enabled: true, time: "20:00" }, now, todayPlan: 10, todayRemaining: 4, dismissed: false };
  assert.deepEqual(shouldShowReminder(base), { show: true, remaining: 4, reason: "due" });
  assert.equal(shouldShowReminder({ ...base, settings: { enabled: false, time: "20:00" } }).reason, "disabled");
  assert.equal(shouldShowReminder({ ...base, dismissed: true }).reason, "dismissed");
  assert.equal(shouldShowReminder({ ...base, todayRemaining: 0 }).reason, "done");
  assert.equal(shouldShowReminder({ ...base, now: new Date(2026, 11, 26, 19, 59, 0) }).reason, "early");
  assert.equal(shouldShowReminder({ ...base, settings: { enabled: true, time: "21:00" } }).reason, "early");
});

check("SG-08 提醒设置规范化：非法时间回退 20:00，enabled 仅显式 true 生效", () => {
  assert.equal(normalizeReminderTime("7:00"), "20:00");
  assert.equal(normalizeReminderTime("24:00"), "20:00");
  assert.equal(normalizeReminderTime(" 07:05 "), "07:05");
  assert.deepEqual(normalizeReminderSettings({ enabled: "yes", time: "99:99" }), { enabled: false, time: "20:00" });
  assert.deepEqual(normalizeReminderSettings(null), { enabled: false, time: "20:00" });
  assert.equal(typeof dismissReminderForDay, "function");
});

// SG-05: mistake reasons stored as prefixed tags
check("SG-05 错因标签：错因：前缀解析、拆分与切换，不影响普通标签", () => {
  assert.equal(mistakeReasonTag("概念不清"), "错因：概念不清");
  assert.equal(mistakeReasonOf("错因：计算失误"), "计算失误");
  assert.equal(mistakeReasonOf("错因："), null);
  assert.equal(mistakeReasonOf("高数"), null);
  const split = splitMistakeTags(["高数", "错因：概念不清", "期末", "错因：审题偏差"]);
  assert.deepEqual(split.reasons, ["概念不清", "审题偏差"]);
  assert.deepEqual(split.other, ["高数", "期末"]);
  const toggled = toggleMistakeReason(["高数", "错因：概念不清"], "计算失误");
  assert.deepEqual(toggled, ["高数", "错因：概念不清", "错因：计算失误"]);
  assert.deepEqual(toggleMistakeReason(toggled, "概念不清"), ["高数", "错因：计算失误"]);
});

check("SG-05 错题掌握状态：无闪卡 / 复习中 / 全部进入复习为已掌握", () => {
  const cards = [
    { id: "c1", noteId: "m1", state: 0 },
    { id: "c2", noteId: "m1", state: 2 },
    { id: "c3", noteId: "m2", state: 2 },
    { id: "c4", noteId: null, state: 0 },
  ];
  assert.deepEqual(mistakeMastery("m1", cards), { state: "learning", cardCount: 2 });
  assert.deepEqual(mistakeMastery("m2", cards), { state: "mastered", cardCount: 1 });
  assert.deepEqual(mistakeMastery("m3", cards), { state: "none", cardCount: 0 });
});

// v1.3 Batch 2: splitMistakeContent / buildMistakeNoteDraft / filterMistakeNotes
check("v1.3 错题拆分：识别 ## 解析 / ### 解答 / --- 分隔与旧错题段落回退", () => {
  const structured = splitMistakeContent(
    "## 题干\n\n求极限 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$\n\n## 解析\n\n用等价无穷小，结果为 1。",
  );
  assert.equal(structured.stemMd, "求极限 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$");
  assert.equal(structured.solutionMd, "用等价无穷小，结果为 1。");

  const altHeading = splitMistakeContent("题目：判断收敛性\n\n### 解答\n\n由比较判别法可知发散。");
  assert.equal(altHeading.stemMd, "题目：判断收敛性");
  assert.equal(altHeading.solutionMd, "由比较判别法可知发散。");

  const dashed = splitMistakeContent("求矩阵的秩\n\n---\n\n先做初等行变换再数非零行。");
  assert.equal(dashed.stemMd, "求矩阵的秩");
  assert.equal(dashed.solutionMd, "先做初等行变换再数非零行。");

  const legacyOne = splitMistakeContent("把行阶梯形的非零行数数错了。");
  assert.equal(legacyOne.stemMd, "把行阶梯形的非零行数数错了。");
  assert.equal(legacyOne.solutionMd, "");

  const legacyImage = splitMistakeContent(
    "![第 3 页错题](noteforge-clip://a.png)\n\n![第 3 页补充](noteforge-clip://b.png)\n\n正确做法是先做初等行变换。",
  );
  assert.ok(legacyImage.stemMd.includes("noteforge-clip://a.png"));
  assert.ok(legacyImage.stemMd.includes("noteforge-clip://b.png"));
  assert.equal(legacyImage.solutionMd, "正确做法是先做初等行变换。");

  const legacyParagraph = splitMistakeContent(
    "求下列极限。\n\n![配图](noteforge-clip://c.png)\n\n由洛必达法则可得结果。",
  );
  assert.ok(legacyParagraph.stemMd.includes("求下列极限。"));
  assert.ok(legacyParagraph.stemMd.includes("noteforge-clip://c.png"));
  assert.equal(legacyParagraph.solutionMd, "由洛必达法则可得结果。");
});

check("v1.3 错题草稿：生成 ## 题干 / ## 解析 / 来源锚点与错因标签，且可被重新拆分", () => {
  const draft = buildMistakeNoteDraft({
    stemMd: "求极限 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$",
    solutionMd: "等价无穷小替换后为 1。",
    docLink: "doc:d1#9",
    reason: "计算失误",
    extraTags: ["高数", "错因：概念不清"],
  });
  assert.equal(draft.noteType, "mistake");
  assert.equal(draft.title, "求极限 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$");
  assert.ok(draft.contentMd.includes("## 题干"));
  assert.ok(draft.contentMd.includes("## 解析"));
  assert.ok(draft.contentMd.includes("[[doc:d1#9]]"));
  assert.ok(draft.tags.includes("高数"));
  assert.ok(draft.tags.includes("错因：计算失误"));
  assert.ok(!draft.tags.includes("错因：概念不清"));
  const reparsed = splitMistakeContent(draft.contentMd);
  assert.ok(reparsed.stemMd.includes("求极限"));
  assert.ok(reparsed.stemMd.includes("[[doc:d1#9]]"));
  assert.equal(reparsed.solutionMd, "等价无穷小替换后为 1。");

  const noSolution = buildMistakeNoteDraft({
    stemMd: "![截图](noteforge-clip://shot.png)",
    docLink: "[[doc:d2#4]]",
  });
  assert.equal(noSolution.title, "错题整理");
  assert.ok(noSolution.contentMd.includes("[[doc:d2#4]]"));
  assert.equal(splitMistakeContent(noSolution.contentMd).solutionMd, "");
  assert.equal(noSolution.tags.length, 0);
});

check("v2.4.1 错题错因规范化：暂不选 / 空白不生成错因标签", () => {
  assert.equal(normalizeMistakeReason(""), "");
  assert.equal(normalizeMistakeReason("  暂不选 "), "");
  assert.equal(normalizeMistakeReason("计算失误"), "计算失误");
  const skipped = buildMistakeNoteDraft({ stemMd: "求极限", reason: "暂不选" });
  assert.equal(skipped.tags.length, 0);
  assert.ok(!skipped.contentMd.includes("错因"));
  const blank = buildMistakeNoteDraft({ stemMd: "求极限", reason: "   " });
  assert.equal(blank.tags.length, 0);
});

check("v1.3 错题筛选：仅保留 mistake 笔记，支持课程 / 错因 / 掌握状态，未掌握优先", () => {
  const notes = [
    { id: "m2", courseId: "c1", noteType: "mistake", tags: ["错因：概念不清"], updatedAt: "2026-12-20T10:00:00Z" },
    { id: "m1", courseId: "c1", noteType: "mistake", tags: ["高数", "错因：计算失误"], updatedAt: "2026-12-19T10:00:00Z" },
    { id: "m3", courseId: "c2", noteType: "mistake", tags: ["错因：计算失误"], updatedAt: "2026-12-18T10:00:00Z" },
    { id: "n1", courseId: "c1", noteType: "note", tags: ["错因：计算失误"], updatedAt: "2026-12-21T10:00:00Z" },
  ];
  const cards = [
    { id: "c1", noteId: "m1", state: 0 },
    { id: "c2", noteId: "m2", state: 2 },
  ];
  assert.deepEqual(
    filterMistakeNotes(notes, cards, {}).map((n) => n.id),
    ["m3", "m1", "m2"],
  );
  assert.deepEqual(
    filterMistakeNotes(notes, cards, { courseId: "c1" }).map((n) => n.id),
    ["m1", "m2"],
  );
  assert.deepEqual(
    filterMistakeNotes(notes, cards, { reason: "计算失误" }).map((n) => n.id),
    ["m3", "m1"],
  );
  assert.deepEqual(
    filterMistakeNotes(notes, cards, { mastery: "unmastered" }).map((n) => n.id),
    ["m3", "m1"],
  );
  assert.deepEqual(
    filterMistakeNotes(notes, cards, { mastery: "none" }).map((n) => n.id),
    ["m3"],
  );
  assert.deepEqual(
    filterMistakeNotes(notes, cards, { mastery: "learning" }).map((n) => n.id),
    ["m1"],
  );
  assert.deepEqual(
    filterMistakeNotes(notes, cards, { mastery: "mastered" }).map((n) => n.id),
    ["m2"],
  );
});

// v1.3 Batch 3: Web Hub URL safety, bookmarks, capture payloads
check("v1.3 学习 Web URL 规范化：自动补 https，仅允许 http/https 并拦截危险协议", () => {
  assert.equal(normalizeWebUrl("www.bilibili.com"), "https://www.bilibili.com/");
  assert.equal(normalizeWebUrl("  https://www.icourse163.org/  "), "https://www.icourse163.org/");
  assert.equal(normalizeWebUrl("http://example.com/a?b=1"), "http://example.com/a?b=1");
  assert.equal(normalizeWebUrl("example.com:8080/path"), "https://example.com:8080/path");
  assert.equal(normalizeWebUrl("javascript:alert(1)"), null);
  assert.equal(normalizeWebUrl("JavaScript:alert(1)"), null);
  assert.equal(normalizeWebUrl("file:///C:/secret.txt"), null);
  assert.equal(normalizeWebUrl("data:text/html,<h1>x</h1>"), null);
  assert.equal(normalizeWebUrl("vbscript:msgbox(1)"), null);
  assert.equal(normalizeWebUrl("ftp://example.com/file.pdf"), null);
  assert.equal(normalizeWebUrl(""), null);
  assert.equal(normalizeWebUrl("not a url"), null);
});

check("v1.3 学习 Web 内置书签：网课 5 / 网盘 4 / 学术 3 / 免费网页 AI 6，且不含账号凭据", () => {
  assert.equal(DEFAULT_WEB_BOOKMARKS.length, 18);
  assert.equal(DEFAULT_WEB_BOOKMARKS.filter((b) => b.category === "course").length, 5);
  assert.equal(DEFAULT_WEB_BOOKMARKS.filter((b) => b.category === "drive").length, 4);
  assert.equal(DEFAULT_WEB_BOOKMARKS.filter((b) => b.category === "academic").length, 3);
  assert.equal(DEFAULT_WEB_BOOKMARKS.filter((b) => b.category === "ai").length, 6);
  const urls = DEFAULT_WEB_BOOKMARKS.map((b) => b.url);
  assert.ok(urls.includes("https://www.bilibili.com/v/knowledge/"));
  assert.ok(urls.includes("https://www.icourse163.org/"));
  assert.ok(urls.includes("https://www.xuetangx.com/"));
  assert.ok(urls.includes("https://i.chaoxing.com/"));
  assert.ok(urls.includes("https://ocw.mit.edu/"));
  assert.ok(urls.includes("https://pan.quark.cn/"));
  assert.ok(urls.includes("https://pan.baidu.com/"));
  assert.ok(urls.includes("https://www.alipan.com/"));
  assert.ok(urls.includes("https://onedrive.live.com/"));
  assert.ok(urls.includes("https://arxiv.org/"));
  assert.ok(urls.includes("https://scholar.google.com/"));
  assert.ok(urls.includes("https://www.cnki.net/"));
  assert.ok(DEFAULT_WEB_BOOKMARKS.every((b) => b.builtIn === true));
  assert.ok(DEFAULT_WEB_BOOKMARKS.every((b) => !b.url.includes("@")));
  assert.ok(DEFAULT_WEB_BOOKMARKS.every((b) => !/token=|password|passwd/i.test(b.url)));
});

check("v1.3 学习 Web 书签：增删改 / 分类与关键词过滤 / 恢复默认 / localStorage 持久化", () => {
  const defaults = loadWebBookmarks();
  assert.equal(defaults.length, 18);
  assert.notEqual(defaults, DEFAULT_WEB_BOOKMARKS);

  const added = upsertWebBookmark(defaults, {
    id: "custom-jw",
    name: "",
    url: "jw.example.edu.cn",
  });
  assert.equal(added.length, 19);
  const custom = added.find((b) => b.id === "custom-jw");
  assert.equal(custom.url, "https://jw.example.edu.cn/");
  assert.equal(custom.name, "jw.example.edu.cn");
  assert.equal(custom.category, "custom");
  assert.equal(custom.builtIn, false);

  const edited = upsertWebBookmark(added, {
    id: "custom-jw",
    name: "学校教务系统",
    url: "https://jw.example.edu.cn/",
    category: "academic",
    description: "选课与成绩查询",
    defaultCourseId: "c1",
  });
  const editedItem = edited.find((b) => b.id === "custom-jw");
  assert.equal(editedItem.name, "学校教务系统");
  assert.equal(editedItem.category, "academic");
  assert.equal(editedItem.defaultCourseId, "c1");

  // Invalid URL leaves the list unchanged.
  const unchanged = upsertWebBookmark(edited, { id: "bad", name: "坏链接", url: "javascript:alert(1)" });
  assert.equal(unchanged.length, edited.length);

  assert.equal(filterWebBookmarks(edited, "drive", "").length, 4);
  assert.ok(filterWebBookmarks(edited, "all", "网盘").some((b) => b.name === "夸克网盘"));
  assert.equal(filterWebBookmarks(edited, "all", "arxiv").length, 1);
  assert.equal(filterWebBookmarks(edited, "academic", "教务").length, 1);

  const removed = deleteWebBookmark(edited, "custom-jw");
  assert.equal(removed.length, 18);
  assert.ok(!removed.some((b) => b.id === "custom-jw"));

  // Stub localStorage to verify persistence, corrupted JSON fallback and reset defaults.
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
  };
  try {
    assert.equal(loadWebBookmarks().length, 18);
    const saved = saveWebBookmarks(removed);
    assert.equal(saved.length, 18);
    assert.ok(store.has(WEB_HUB_STORAGE_KEY));
    assert.equal(loadWebBookmarks().length, 18);
    const hidden = saveWebBookmarks(deleteWebBookmark(loadWebBookmarks(), "builtin-bilibili"));
    assert.equal(hidden.length, 17);
    assert.equal(loadWebBookmarks().length, 17);
    const restored = resetDefaultBookmarks();
    assert.equal(restored.length, 18);
    assert.ok(restored.some((b) => b.id === "builtin-bilibili"));
    assert.equal(loadWebBookmarks().length, 18);
    store.set(WEB_HUB_STORAGE_KEY, "{broken-json");
    assert.equal(loadWebBookmarks().length, 18);
  } finally {
    delete globalThis.window;
  }
});

check("v1.3 学习 Web 原生回传 payload：校验截屏 / 抓取文字 / 下载三类 JSON", () => {
  const shot = parseWebCapturePayload(
    JSON.stringify({
      kind: "screenshot",
      action: "mistake",
      courseId: "c1",
      courseName: "高等数学",
      fileName: "web_1.png",
      imagePath: "/data/clips/web_1.png",
      pageUrl: "https://www.bilibili.com/video/BV1",
      pageTitle: "网课",
      note: "计算失误",
      reason: "计算失误",
    }),
  );
  assert.equal(shot.kind, "screenshot");
  assert.equal(shot.action, "mistake");
  assert.equal(shot.fileName, "web_1.png");
  assert.equal(shot.courseId, "c1");
  assert.equal(shot.pageUrl, "https://www.bilibili.com/video/BV1");
  assert.equal(shot.reason, "计算失误");

  const shotBadAction = parseWebCapturePayload(
    JSON.stringify({ kind: "screenshot", action: "delete-everything", imagePath: "/x.png" }),
  );
  assert.equal(shotBadAction.action, "note");
  assert.equal(parseWebCapturePayload(JSON.stringify({ kind: "screenshot", action: "note" })), null);
  assert.equal(parseWebCapturePayload("not-json"), null);
  assert.equal(parseWebCapturePayload(JSON.stringify({ kind: "unknown" })), null);
  assert.equal(parseWebCapturePayload("null"), null);

  const shotDangerUrl = parseWebCapturePayload(
    JSON.stringify({ kind: "screenshot", imagePath: "/x.png", pageUrl: "javascript:alert(1)" }),
  );
  assert.equal(shotDangerUrl.pageUrl, null);

  const longText = "正".repeat(60000);
  const text = parseWebCapturePayload(
    JSON.stringify({ kind: "text", courseId: "c1", pageTitle: "课表", pageUrl: "jw.example.edu.cn", text: longText }),
  );
  assert.equal(text.kind, "text");
  assert.equal(text.text.length, 50000);
  assert.equal(text.pageUrl, "https://jw.example.edu.cn/");
  assert.equal(parseWebCapturePayload(JSON.stringify({ kind: "text", text: "   " })), null);

  const download = parseWebCapturePayload(
    JSON.stringify({
      kind: "download",
      courseId: "c1",
      courseName: "高等数学",
      localPath: "/data/cache/web_downloads/book.pdf",
      fileName: "book.pdf",
      pageUrl: "https://pan.baidu.com/s/1",
    }),
  );
  assert.equal(download.kind, "download");
  assert.equal(download.localPath, "/data/cache/web_downloads/book.pdf");
  assert.equal(download.fileName, "book.pdf");
  assert.equal(parseWebCapturePayload(JSON.stringify({ kind: "download", fileName: "book.pdf" })), null);
});

// SG-07: default flashcard drafts
check("SG-07 摘录转闪卡默认草稿：正面取首句，背面保留全文并清掉截图与 OCR 前缀", () => {
  const draft = draftFlashcardFromExcerpt({
    title: "线性代数",
    pageNumber: 9,
    contentText: "> 图内文字（OCR）：由复合映射的定义可知，线性变换是特殊的线性映射。后面还有更多说明。\n![第 9 页](noteforge-clip://clip-1.png)",
  });
  assert.equal(draft.frontMd, "由复合映射的定义可知，线性变换是特殊的线性映射。");
  assert.ok(draft.backMd.startsWith("由复合映射的定义可知"));
  assert.ok(!draft.backMd.includes("noteforge-clip"));
  assert.ok(!draft.backMd.includes("图内文字"));
  const empty = draftFlashcardFromExcerpt({ title: "线代", pageNumber: 3, contentText: "![x](noteforge-clip://a.png)" });
  assert.equal(empty.frontMd, "线代 · 第 3 页");
  assert.equal(empty.backMd, "");
});

check("SG-07 笔记转闪卡默认草稿：正面取标题、背面取清理后的正文", () => {
  const draft = draftFlashcardFromNote({ title: "矩阵的秩", contentMd: "## 定义\n\n矩阵的秩是线性无关行向量的最大个数。\n\n![截图](noteforge-clip://x.png)" });
  assert.equal(draft.frontMd, "矩阵的秩");
  assert.ok(draft.backMd.includes("矩阵的秩是线性无关行向量的最大个数。"));
  assert.ok(!draft.backMd.includes("noteforge-clip"));
  assert.equal(draftFlashcardFromNote({ title: "未命名笔记", contentMd: "第一句话说明问题。第二句。" }).frontMd, "第一句话说明问题。");
  assert.equal(firstSentence("短句没有句号"), "短句没有句号");
  assert.equal(cleanDraftBody("a\n\n\n\nb"), "a\n\nb");
});

// SG-09: theme mode resolution
check("SG-09 主题模式：未知值回退 light，system 跟随系统", () => {
  assert.equal(normalizeThemeMode("dark"), "dark");
  assert.equal(normalizeThemeMode("sepia"), "light");
  assert.equal(resolveThemeMode("system", true), "dark");
  assert.equal(resolveThemeMode("system", false), "light");
  assert.equal(resolveThemeMode("light", true), "light");
  assert.equal(resolveThemeMode("dark", false), "dark");
});

// Harness bridge: doc page wikilinks + queue helpers
check("H-01 parseDocWikilink 解析 doc:<id>#<page>|<label> 并回退默认标签", () => {
  assert.deepEqual(parseDocWikilink("doc:d1#12|高数讲义 · 第 12 页"), {
    docId: "d1",
    page: 12,
    label: "高数讲义 · 第 12 页",
  });
  assert.deepEqual(parseDocWikilink("doc:d1#12"), { docId: "d1", page: 12, label: "原题 · 第 12 页" });
  assert.deepEqual(parseDocWikilink("doc:d1"), { docId: "d1", page: null, label: "原题" });
  assert.equal(parseDocWikilink("doc:#3|第 3 页"), null);
  assert.equal(parseDocWikilink("矩阵的秩"), null);
});

check("H-02 harnessTaskSignature 对状态 / 笔记 / 闪卡 / 错误变化敏感", () => {
  const base = { id: "t1", status: "running", noteId: null, result: null, error: null };
  const done = { id: "t1", status: "done", noteId: "n1", result: { noteTitle: "解答", cardsCreated: 2 }, error: null };
  assert.notEqual(harnessTaskSignature(base), harnessTaskSignature(done));
  assert.notEqual(
    harnessTaskSignature(done),
    harnessTaskSignature({ ...done, result: { noteTitle: "解答", cardsCreated: 3 } }),
  );
  assert.notEqual(harnessTaskSignature(done), harnessTaskSignature({ ...done, error: "超时" }));
  assert.equal(harnessTaskSignature(done), harnessTaskSignature({ ...done }));
});

check("H-03 countOpenHarnessTasks 只统计等待中 / 处理中", () => {
  assert.equal(
    countOpenHarnessTasks([{ status: "pending" }, { status: "running" }, { status: "done" }, { status: "failed" }, { status: "canceled" }]),
    2,
  );
  assert.equal(countOpenHarnessTasks([]), 0);
});

check("H-04 describeHarnessCompletion 汇总写回的笔记与闪卡（默认学习模式白话；Developer 模式保留原文案）", () => {
  assert.equal(
    describeHarnessCompletion({ title: "第 9 页", result: { noteTitle: "矩阵的秩：解答", cardsCreated: 2 } }),
    "已整理好「第 9 页」：笔记「矩阵的秩：解答」、2 张闪卡已写回",
  );
  assert.equal(describeHarnessCompletion({ title: "第 9 页", result: { cardsCreated: 1 } }), "已整理好「第 9 页」：1 张闪卡已写回");
  assert.equal(describeHarnessCompletion({ title: "第 9 页", result: null }), "已整理好「第 9 页」");
  assert.equal(
    describeHarnessCompletion(
      { title: "第 9 页", result: { noteTitle: "矩阵的秩：解答", cardsCreated: 2 } },
      true,
    ),
    "Harness 已完成「第 9 页」：笔记「矩阵的秩：解答」、2 张闪卡已写回",
  );
  assert.equal(
    describeHarnessCompletion({ title: "第 9 页", result: null }, true),
    "Harness 已完成「第 9 页」",
  );
});

check("H-05 buildMcpHttpBlocks 生成带 Bearer 鉴权的 WorkBuddy / Gemini CLI / Claude Code 配置", () => {
  const blocks = buildMcpHttpBlocks({ running: true, url: "http://192.168.1.20:8766/mcp", token: "tok-abc" });
  const wb = JSON.parse(blocks.workbuddyHttp);
  assert.equal(wb.mcpServers.noteforge.type, "http");
  assert.equal(wb.mcpServers.noteforge.url, "http://192.168.1.20:8766/mcp");
  assert.equal(wb.mcpServers.noteforge.headers.Authorization, "Bearer tok-abc");
  const gem = JSON.parse(blocks.geminiCli);
  assert.equal(gem.mcpServers.noteforge.httpUrl, "http://192.168.1.20:8766/mcp");
  assert.equal(gem.mcpServers.noteforge.headers.Authorization, "Bearer tok-abc");
  assert.equal(gem.mcpServers.noteforge.url, undefined);
  assert.ok(blocks.claudeCodeCommand.includes("--transport http noteforge http://192.168.1.20:8766/mcp"));
  assert.ok(blocks.claudeCodeCommand.includes('Authorization: Bearer tok-abc'));
});

check("今日看板单课范围：未设 examDate 的课程不串入其他课程考试，dueNow 仅计该课卡片", () => {
  const now = new Date(2026, 11, 28, 12, 0, 0);
  const math = { id: "c-math", name: "高等数学", status: "active", examDate: null };
  const algebra = { id: "c-algebra", name: "线性代数", status: "active", examDate: "2026-12-30" };
  const card = (id, courseId, due, extra = {}) => ({
    id,
    courseId,
    due,
    reps: 0,
    lapses: 0,
    difficulty: 0,
    lastReview: null,
    ...extra,
  });
  const scopedCards = [
    card("a1", "c-math", null),
    card("a2", "c-math", "2026-12-27T00:00:00"),
    card("a3", "c-math", "2027-01-10T00:00:00"),
  ];
  const otherCards = [card("b1", "c-algebra", null), card("b2", "c-algebra", null)];

  const scoped = computeStudyStats(scopedCards, [math], null, now, 30);
  assert.equal(scoped.nextExam, null);
  assert.equal(scoped.dueNow, 2);
  assert.equal(scoped.totalCards, 3);
  assert.equal(scoped.weakestCourse, null);

  const all = computeStudyStats([...scopedCards, ...otherCards], [math, algebra], null, now, 30);
  assert.equal(all.nextExam?.courseId, "c-algebra");
  assert.equal(all.dueNow, 4);
});

check("预览截断不切断表格单元格内的行内公式（$ 成对闭合）", () => {
  const head = "线性代数讲义整理：行列式展开与根的判定需要逐项核对。".repeat(6);
  const tableHead = "\n| 题号 | 结论 | 说明 |\n| --- | --- | --- |\n| P2 例1.1 | ";
  const formula = "$x=-\\tfrac{1}{4}$";
  // 让默认 280 字切点落在单元格公式内部
  const pad = "补".repeat(Math.max(0, 280 - (head.length + tableHead.length) - 3));
  const markdown = `${head}${tableHead}${pad}${formula} | 对照 $x=2$ |\n| P3 | 续行内容 | 后续 |\n`;
  assert.ok(280 > head.length + tableHead.length + pad.length);
  assert.ok(280 < head.length + tableHead.length + pad.length + formula.length);
  const result = buildPreviewMarkdown(markdown);
  assert.equal(result.truncated, true);
  for (const line of result.text.split("\n")) {
    assert.equal((line.match(/(?<!\\)\$/g) ?? []).length % 2, 0, `行内公式未闭合：${line}`);
  }
  assert.ok(!/x=-\\tfrac14/.test(result.text));
  assert.ok(result.text.includes("| --- | --- | --- |"));
  assert.ok(result.text.endsWith("\n…"));
});

check("预览截断不切断块级矩阵公式（$$ 成对闭合）", () => {
  const base = "矩阵求逆与行列式推导，按第一行展开并合并同类项。";
  const head = base.repeat(5) + "字".repeat(Math.max(0, 250 - base.repeat(5).length));
  const matrix =
    "\n$$\nA = \\begin{pmatrix}\n1 & 2 & 3 \\\\\n4 & 5 & 6 \\\\\n7 & 8 & 9\n\\end{pmatrix},\\quad |A| = 0\n$$\n";
  const markdown = `${head}${matrix}后续推导与结论说明。其余行继续展开。`;
  assert.ok(280 >= head.length && 280 < head.length + matrix.length);
  const result = buildPreviewMarkdown(markdown);
  assert.equal(result.truncated, true);
  assert.equal((result.text.match(/\$\$/g) ?? []).length % 2, 0, `$$ 未闭合：${result.text}`);
  assert.equal(result.text.includes("\\begin{pmatrix}"), result.text.includes("\\end{pmatrix}"));
  assert.ok(result.text.includes("\\end{pmatrix}"));
});

check("buildPreviewMarkdown / previewMarkdown 正确回报 truncated 与省略号", () => {
  const short = "短笔记：$x=1$ 与 [[练习]]。";
  assert.deepEqual(buildPreviewMarkdown(short), { text: short, truncated: false });
  assert.equal(previewMarkdown(short), short);
  const long = "完整内容。".repeat(80);
  const result = buildPreviewMarkdown(long);
  assert.equal(result.truncated, true);
  assert.ok(result.text.endsWith("…"));
  assert.equal(previewMarkdown(long), result.text);
});

check("预览截断兜底：超大首个公式块不返回空串且围栏自动补闭合", () => {
  const hugeFormula = `$$\nM = \\begin{pmatrix}\n${"1 & 2 & 3 \\\\\n".repeat(90)}\\end{pmatrix}\n$$\n后续正文。`;
  const fallback = buildPreviewMarkdown(hugeFormula);
  assert.equal(fallback.truncated, true);
  assert.ok(fallback.text.length > 0);
  assert.equal((fallback.text.match(/\$\$/g) ?? []).length % 2, 0);
  const fenced = `${"段落说明文字。".repeat(25)}\n\`\`\`ts\n${"const value = 42;\n".repeat(30)}\`\`\`\n结尾`;
  const fencedPreview = buildPreviewMarkdown(fenced);
  assert.equal(fencedPreview.text.split("\n").filter((l) => /^\s*```/.test(l)).length % 2, 0);
  assert.ok(fencedPreview.text.endsWith("\n…"));
});

check("预览截断不在 wikilink / 挖空 / 图片内部硬切", () => {
  const head = "知识点整理：".repeat(40);
  const wiki = "[[线性代数/第二章：行列式与矩阵求逆]]";
  const cloze = "==行列式为零当且仅当矩阵不可逆==";
  const image = "![题图](data:image/png;base64,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA)";
  for (const token of [wiki, cloze, image]) {
    const result = buildPreviewMarkdown(`${head}${token}\n后续内容。`, 255);
    assert.equal(result.truncated, true);
    assert.ok(result.text.includes(token), `${token} 被硬切：${result.text}`);
  }
});

check("MathRichText 纯文本反转义 CommonMark 标点，不影响普通中文与 a_1", () => {
  assert.equal(unescapeMarkdownInline("\\_\\_①\\_\\_"), "__①__");
  assert.equal(unescapeMarkdownInline("\\$100"), "$100");
  assert.equal(unescapeMarkdownInline("\\*重点\\* \\#标题 \\|列\\|"), "*重点* #标题 |列|");
  assert.equal(unescapeMarkdownInline("普通中文与 a_1、b_2 不变"), "普通中文与 a_1、b_2 不变");
  assert.equal(
    "普通中文与 a_1、b_2 不变".split(RICH_TEXT_INLINE_TOKENS).filter(Boolean).join(""),
    "普通中文与 a_1、b_2 不变",
  );
});

check("MathRichText 公式正则不被转义 \\$ 误触发，且不破坏公式/行内代码内部反斜杠", () => {
  assert.deepEqual("\\$100".split(RICH_TEXT_INLINE_TOKENS).filter(Boolean), ["\\$", "100"]);
  const inlineMath = String.raw`$x=\frac{1}{2}$`;
  const displayMath = String.raw`\[\tfrac{1}{2}\\]`;
  const inlineParenMath = String.raw`\(a_1 + b_2\)`;
  const formulaBlock = String.raw`$$\begin{pmatrix}1 & 2 \\ 3 & 4\end{pmatrix}$$`;
  const code = "`\\_\\_`";
  const tokens = `\\$100 与 ${inlineMath} 及 ${displayMath}、${inlineParenMath}、${formulaBlock} 和 ${code}`
    .split(RICH_TEXT_INLINE_TOKENS)
    .filter(Boolean);
  assert.ok(tokens.includes("\\$"), "转义的 $ 应留在纯文本 token 中");
  assert.ok(tokens.includes(inlineMath), "行内公式应完整保留");
  assert.ok(tokens.includes(displayMath), "块级公式应完整保留");
  assert.ok(tokens.includes(inlineParenMath), "\\(...\\) 公式应完整保留");
  assert.ok(tokens.includes(formulaBlock), "$$...$$ 公式应完整保留");
  assert.ok(tokens.includes(code), "行内代码应完整保留");
});

check("v1.1 nativeInk：Android ARGB 颜色解析与多页连续 PDF 笔迹坐标投影", () => {
  assert.equal(argbIntToCssColor(-15457736), "#142238"); // 0xFF142238
  assert.equal(argbIntToCssColor(-5750227), "#a8422d");  // 0xFFA8422D
  const payload = JSON.stringify({
    version: 1,
    strokes: [
      { tool: "PEN", color: -15457736, width: 4.5, points: [[500, 700, 0.6], [600, 750, 0.7]] },
      // Page 1 aspect 1.4 => height 1400, gap 36 => Page 2 starts at y=1436, aspect 0.75 => height 750
      { tool: "HIGHLIGHTER", color: -680437, width: 8, points: [[250, 1436 + 375, 0.5]] },
      { tool: "ERASER", color: 0, width: 10, points: [[10, 10, 0.5]] },
    ],
  });
  const parsed = parseNativeInkPayload(payload);
  assert.equal(parsed.length, 2, "ERASER 笔迹不应进入只读叠加层");
  const mapped = mapContinuousNativeInkToPages(parsed, 2, { 1: 1.4, 2: 0.75 }, 1.414);
  const p1 = mapped.get(1);
  const p2 = mapped.get(2);
  assert.equal(p1?.length, 1);
  assert.equal(p1[0].annoType, "ink");
  assert.equal(p1[0].color, "#142238");
  assert.ok(Math.abs(p1[0].points[0][0] - 0.5) < 1e-4);
  assert.ok(Math.abs(p1[0].points[0][1] - 0.5) < 1e-4);
  assert.equal(p2?.length, 1);
  assert.equal(p2[0].annoType, "highlight");
  assert.ok(Math.abs(p2[0].points[0][0] - 0.25) < 1e-4);
  assert.ok(Math.abs(p2[0].points[0][1] - 0.5) < 1e-4);

  const scratch = mapScratchNativeInkToPage(parsed, 1.4);
  assert.equal(scratch.length, 2);
  assert.ok(scratch[0].points[0][0] >= 0 && scratch[0].points[0][0] <= 1);
  assert.ok(scratch[0].points[0][1] >= 0 && scratch[0].points[0][1] <= 1);
});

check("v1.1 noteTemplates：内置 4 套学习模板结构完整", () => {
  assert.equal(NOTE_TEMPLATES.length, 4);
  for (const id of ["cornell", "mistake", "lab", "paper"]) {
    const tpl = getNoteTemplate(id);
    assert.ok(tpl, `缺少模板 ${id}`);
    assert.ok(tpl.contentMd.includes("## "), `模板 ${id} 应含 Markdown 小节`);
  }
});

// v1.1.1: double-click delete (same trash button, 2 s window)
check("v1.1.1 双击删除：2 秒内同项二次点击确认，首次点击点亮确认态", () => {
  assert.equal(DOUBLE_CONFIRM_WINDOW_MS, 2000);
  const first = nextConfirmState(null, "note-1", 10_000);
  assert.equal(first.action, "arm");
  assert.deepEqual(first.state, { id: "note-1", at: 10_000 });
  const second = nextConfirmState(first.state, "note-1", 11_200);
  assert.equal(second.action, "confirm");
  assert.equal(second.state, null);
  // Exactly at the window boundary still confirms.
  assert.equal(nextConfirmState(first.state, "note-1", 12_000).action, "confirm");
});

check("v1.1.1 双击删除：超时 / 换一项 / 先取消后需重新点亮，不会误删", () => {
  const first = nextConfirmState(null, "note-1", 10_000);
  const late = nextConfirmState(first.state, "note-1", 12_001);
  assert.equal(late.action, "arm");
  assert.deepEqual(late.state, { id: "note-1", at: 12_001 });
  const other = nextConfirmState(first.state, "note-2", 10_400);
  assert.equal(other.action, "arm");
  assert.deepEqual(other.state, { id: "note-2", at: 10_400 });
  // A clock that jumps backwards never confirms immediately.
  assert.equal(nextConfirmState(first.state, "note-1", 9_999).action, "arm");
});

// v1.1.1: global font scale (standard / large / xlarge)
check("v1.1.1 字号档位：标准 / 偏大 / 超大，未知值回退标准，CSS token 全部 >= 12px", () => {
  assert.deepEqual(FONT_SCALE_OPTIONS.map((o) => o.label), ["标准", "偏大", "超大"]);
  assert.deepEqual(FONT_SCALE_OPTIONS.map((o) => o.value), ["standard", "large", "xlarge"]);
  assert.equal(normalizeFontScale("xlarge"), "xlarge");
  assert.equal(normalizeFontScale("huge"), "standard");
  assert.equal(normalizeFontScale(null), "standard");
  const css = readFileSync(new URL("../../src/index.css", import.meta.url), "utf8");
  for (const scale of ["large", "xlarge"]) {
    const block = css.match(new RegExp(`html\\[data-font-scale="${scale}"\\]\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    assert.ok(block.length > 0, `缺少 ${scale} 字号档位`);
    for (const token of ["--text-meta", "--text-label", "--text-body", "--text-lead", "--text-card-title"]) {
      const value = block.match(new RegExp(`${token}:\\s*(\\d+)px`))?.[1];
      assert.ok(value !== undefined, `${scale} 缺少 ${token}`);
      assert.ok(Number(value) >= 12, `${scale} ${token} 不得小于 12px：${value}`);
    }
  }
  const main = readFileSync(new URL("../../src/main.tsx", import.meta.url), "utf8");
  assert.ok(main.includes("applyFontScale(readFontScale())"), "main.tsx 首帧前应用字号档位");
});

check("v1.1.1 字号档位读写：localStorage 持久化 + html data-font-scale", () => {
  const store = new Map();
  const prevStorage = globalThis.localStorage;
  const prevDocument = globalThis.document;
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  globalThis.document = { documentElement: { dataset: {} } };
  try {
    assert.equal(readFontScale(), "standard");
    assert.equal(saveFontScale("large"), "large");
    assert.equal(store.get(FONT_SCALE_STORAGE_KEY), "large");
    assert.equal(readFontScale(), "large");
    assert.equal(applyFontScale("xlarge"), "xlarge");
    assert.equal(globalThis.document.documentElement.dataset.fontScale, "xlarge");
    saveFontScale("bogus");
    assert.equal(store.get(FONT_SCALE_STORAGE_KEY), "standard");
    assert.equal(readFontScale(), "standard");
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDocument;
  }
});

// v1.1.1: first-run onboarding steps + flag
check("v1.1.1 新手引导：4 步覆盖建课导入 / 划词截图手写 / 转闪卡复习 / AI 与整理方式（v2.5.0 起默认文案去技术黑话）", () => {
  assert.equal(ONBOARDING_STEPS.length, 4);
  assert.deepEqual(ONBOARDING_STEPS.map((s) => s.id), ["course", "note", "review", "ai"]);
  const all = ONBOARDING_STEPS.map((s) => `${s.title} ${s.body} ${s.tips.join(" ")}`).join("\n");
  for (const keyword of ["PDF", "划词", "截图", "手写", "闪卡", "FSRS", "AI 助教", "电脑整理"]) {
    assert.ok(all.includes(keyword), `引导缺少关键词：${keyword}`);
  }
  assert.ok(!/Harness|MCP|worker_id/.test(all), "新手引导默认文案不应出现 Harness / MCP / worker_id");
  // 平板反馈修正：第 1 步必须点明「课程空间」入口在哪里（平板在顶栏左上角）。
  assert.ok(ONBOARDING_STEPS[0].body.includes("课程空间"), "首步应说明课程列表入口");
  assert.ok(ONBOARDING_STEPS[0].body.includes("顶栏左上角"), "首步应说明平板入口位置");
  assert.ok(ONBOARDING_STEPS[0].tips.some((t) => t.includes("课程空间")));
  for (const step of ONBOARDING_STEPS) {
    assert.ok(step.title.length > 0 && step.body.length > 0 && step.tips.length > 0);
  }
  assert.equal(clampOnboardingStep(-3), 0);
  assert.equal(clampOnboardingStep(99), 3);
  assert.equal(clampOnboardingStep(Number.NaN), 0);
});

check("v1.1.1 新手引导首次启动标记：未标记 → 展示；完成后不再展示；可重置重开", () => {
  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  try {
    assert.equal(isOnboardingDone(), false);
    markOnboardingDone();
    assert.equal(store.get(ONBOARDING_STORAGE_KEY), "1");
    assert.equal(isOnboardingDone(), true);
    resetOnboarding();
    assert.equal(isOnboardingDone(), false);
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

check("v1.1.1 修复：pdf.js 在 Chromium<140 上的运行时 polyfill（Uint8Array toHex/toBase64/fromBase64/Math.sumPrecise）", () => {
  installPdfRuntimePolyfills();
  assert.equal(typeof Uint8Array.prototype.toHex, "function");
  assert.equal(typeof Uint8Array.prototype.toBase64, "function");
  assert.equal(typeof Uint8Array.fromBase64, "function");
  assert.equal(typeof Math.sumPrecise, "function");
  const bytes = Uint8Array.from([0xab, 0x0c, 0x00, 0xff]);
  assert.equal(bytes.toHex(), "ab0c00ff");
  assert.equal(bytes.toBase64(), "qwwA/w==");
  assert.deepEqual(Array.from(Uint8Array.fromBase64("qwwA/w==")), [0xab, 0x0c, 0x00, 0xff]);
  assert.equal(Math.sumPrecise([1, 2, 3.5]), 6.5);
  assert.equal(Math.sumPrecise([1e20, 1, -1e20]), 1);
  // TC39 Map/WeakMap upsert helpers are also required by pdf.js 6.5's render path.
  assert.equal(typeof Map.prototype.getOrInsertComputed, "function");
  assert.equal(typeof WeakMap.prototype.getOrInsertComputed, "function");
  const m = new Map();
  assert.equal(m.getOrInsertComputed("a", () => 7), 7);
  assert.equal(m.getOrInsertComputed("a", () => 99), 7);
  assert.equal(m.getOrInsert("b", 3), 3);
  assert.equal(m.getOrInsert("b", 4), 3);
  const wm = new WeakMap();
  const key = {};
  assert.equal(wm.getOrInsertComputed(key, () => "w"), "w");
  assert.equal(wm.getOrInsert(key, "x"), "w");
});

check("v1.1.2 返回栈：后注册的浮层先消费返回键，注销后回退到上一层，异常不影响其余处理器", () => {
  resetBackHandlers();
  assert.equal(runBackHandlers(), false);
  const calls = [];
  const offBase = pushBackHandler(() => {
    calls.push("base");
    return true;
  });
  const offTop = pushBackHandler(() => {
    calls.push("top");
    throw new Error("boom");
  });
  assert.equal(backHandlerCount(), 2);
  assert.equal(runBackHandlers(), true);
  assert.deepEqual(calls, ["top", "base"]);
  offTop();
  calls.length = 0;
  assert.equal(runBackHandlers(), true);
  assert.deepEqual(calls, ["base"]);
  offBase();
  assert.equal(backHandlerCount(), 0);
  assert.equal(runBackHandlers(), false);
});

// v1.1.5: in-app update helpers (ignore version + download target + notes)
check("v1.1.5 检查更新：忽略版本读写（v 前缀归一、等价判断、可取消忽略）", () => {
  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  try {
    assert.equal(normalizeVersionLabel(" v1.1.5 "), "1.1.5");
    assert.equal(normalizeVersionLabel("V2.0.0-rc.1"), "2.0.0-rc.1");
    assert.equal(readIgnoredUpdateVersion(), null);
    assert.equal(isUpdateIgnored("v1.1.5"), false);
    assert.equal(ignoreUpdateVersion("v1.2.0"), "1.2.0");
    assert.equal(store.get(IGNORED_UPDATE_KEY), "1.2.0");
    assert.equal(readIgnoredUpdateVersion(), "1.2.0");
    assert.equal(isUpdateIgnored("1.2.0"), true);
    assert.equal(isUpdateIgnored("v1.2.0"), true);
    assert.equal(isUpdateIgnored("1.2.1"), false);
    assert.equal(isUpdateIgnored("", "1.2.0"), false);
    clearIgnoredUpdateVersion();
    assert.equal(store.has(IGNORED_UPDATE_KEY), false);
    assert.equal(readIgnoredUpdateVersion(), null);
    assert.equal(isUpdateIgnored("1.2.0"), false);
    // Bad / missing storage must never throw.
    globalThis.localStorage = undefined;
    assert.equal(readIgnoredUpdateVersion(), null);
    assert.equal(ignoreUpdateVersion("1.3.0"), "1.3.0");
    assert.equal(isUpdateIgnored("1.3.0"), false);
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

check("v1.1.5 检查更新：下载地址优先当前平台安装包，其次 Release 页，非法链接回退仓库发布页", () => {
  const asset = "https://github.com/whitegivecraig/NoteForge/releases/download/v1.1.5/NoteForge_1.1.5_x64_en-US.msi";
  const release = "https://github.com/whitegivecraig/NoteForge/releases/tag/v1.1.5";
  assert.equal(resolveDownloadUrl({ assetUrl: asset, releaseUrl: release }), asset);
  assert.equal(hasInstallerAsset({ assetUrl: asset, releaseUrl: release }), true);
  assert.equal(resolveDownloadUrl({ assetUrl: null, releaseUrl: release }), release);
  assert.equal(hasInstallerAsset({ assetUrl: null, releaseUrl: release }), false);
  assert.equal(resolveDownloadUrl({ assetUrl: "javascript:alert(1)", releaseUrl: release }), release);
  assert.equal(resolveDownloadUrl({ assetUrl: "", releaseUrl: "" }), RELEASES_PAGE_URL);
  assert.equal(resolveDownloadUrl({ assetUrl: "file:///tmp/a.msi", releaseUrl: "ftp://x" }), RELEASES_PAGE_URL);
  assert.equal(hasInstallerAsset({ assetUrl: "javascript:alert(1)" }), false);
});

check("v1.1.5 检查更新：更新说明整理与结论文案", () => {
  assert.equal(formatReleaseNotes("  ## 新增\r\n- 检查更新\r\n  "), "## 新增\n- 检查更新");
  assert.equal(formatReleaseNotes("   "), "");
  assert.equal(formatReleaseNotes("", 10), "");
  const long = "更".repeat(20);
  const capped = formatReleaseNotes(long, 10);
  assert.equal(Array.from(capped).length, 11);
  assert.ok(capped.endsWith("…"));
  assert.equal(formatReleaseNotes("短说明", 10), "短说明");
  assert.equal(formatReleaseDate("2026-12-28T08:00:00Z"), "2026-12-28");
  assert.equal(formatReleaseDate("not-a-date"), "");
  assert.equal(formatReleaseDate(null), "");
  assert.equal(
    describeUpdateResult({ currentVersion: "1.1.3", latestVersion: "v1.1.5", updateAvailable: true }),
    "发现新版本 v1.1.5（当前 v1.1.3）",
  );
  assert.equal(
    describeUpdateResult({ currentVersion: "v1.1.5", latestVersion: "1.1.5", updateAvailable: false }),
    "已是最新版本（v1.1.5）",
  );
});

// v2.3.5: silent / notice push policy (same convention as the Starlore repo)
check("v2.3.5 更新推送策略：silent/notice 归一（缺省与未知值按 notice），已提醒版本只弹一次", () => {
  assert.equal(normalizeUpdatePolicy("silent"), "silent");
  assert.equal(normalizeUpdatePolicy(" SILENT "), "silent");
  assert.equal(normalizeUpdatePolicy("notice"), "notice");
  assert.equal(normalizeUpdatePolicy("Notice"), "notice");
  assert.equal(normalizeUpdatePolicy("force"), "notice");
  assert.equal(normalizeUpdatePolicy(""), "notice");
  assert.equal(normalizeUpdatePolicy(undefined), "notice");
  assert.equal(normalizeUpdatePolicy(null), "notice");

  assert.equal(compareVersionLabels("v2.4.0", "2.3.5"), 1);
  assert.equal(compareVersionLabels("2.3.5", "2.3.5"), 0);
  assert.equal(compareVersionLabels("2.3.4", "2.3.5"), -1);
  assert.equal(compareVersionLabels("2.10.0", "2.9.9"), 1);
  assert.equal(compareVersionLabels("2.4", "2.4.0"), 0);

  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  try {
    assert.equal(SEEN_UPDATE_KEY, "noteforge:seen-update-version");
    assert.equal(readSeenUpdateVersion(), null);
    assert.equal(shouldAutoShowUpdate("2.3.5"), true);
    assert.equal(markUpdateSeen("v2.3.5"), "2.3.5");
    assert.equal(store.get(SEEN_UPDATE_KEY), "2.3.5");
    assert.equal(readSeenUpdateVersion(), "2.3.5");
    assert.equal(shouldAutoShowUpdate("2.3.5"), false);
    assert.equal(shouldAutoShowUpdate("2.3.6"), true);
    assert.equal(shouldAutoShowUpdate("2.3.4"), false);
    assert.equal(shouldAutoShowUpdate("2.3.5", null), true);

    const notice = { latestVersion: "2.4.0", updateAvailable: true, policy: "notice" };
    assert.equal(shouldPushUpdateNotice(notice, { seenVersion: null, ignoredVersion: null }), true);
    assert.equal(
      shouldPushUpdateNotice({ ...notice, policy: "silent" }, { seenVersion: null, ignoredVersion: null }),
      false,
    );
    assert.equal(
      shouldPushUpdateNotice({ ...notice, policy: undefined }, { seenVersion: null, ignoredVersion: null }),
      true,
    );
    assert.equal(
      shouldPushUpdateNotice({ ...notice, policy: "weird" }, { seenVersion: null, ignoredVersion: null }),
      true,
    );
    assert.equal(
      shouldPushUpdateNotice({ ...notice, updateAvailable: false }, { seenVersion: null, ignoredVersion: null }),
      false,
    );
    assert.equal(shouldPushUpdateNotice(notice, { seenVersion: "2.4.0", ignoredVersion: null }), false);
    assert.equal(shouldPushUpdateNotice(notice, { seenVersion: "2.3.5", ignoredVersion: null }), true);
    assert.equal(shouldPushUpdateNotice(notice, { seenVersion: null, ignoredVersion: "2.4.0" }), false);
    assert.equal(shouldPushUpdateNotice(notice, { seenVersion: null, ignoredVersion: "v2.4.0" }), false);

    // 默认从存储读取：已提醒过（2.3.5 < 2.4.0 仍会提醒；记住 2.4.0 后不再提醒）
    assert.equal(shouldPushUpdateNotice(notice), true);
    ignoreUpdateVersion("2.4.0");
    assert.equal(shouldPushUpdateNotice(notice), false);
    clearIgnoredUpdateVersion();
    assert.equal(shouldPushUpdateNotice(notice), true);
    markUpdateSeen("2.4.0");
    assert.equal(shouldPushUpdateNotice(notice), false);
    assert.equal(shouldPushUpdateNotice({ ...notice, latestVersion: "2.4.1" }), true);
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

check("v2.3.5 更新推送策略：更新说明剔除 noteforge:policy 标记但保留其他 HTML 注释", () => {
  assert.equal(
    formatReleaseNotes("<!-- noteforge:policy=notice -->\n## 新增\n- 启动提醒"),
    "## 新增\n- 启动提醒",
  );
  assert.equal(
    formatReleaseNotes("## 说明\r\n<!--noteforge:policy=silent-->\r\n- 静默更新"),
    "## 说明\n- 静默更新",
  );
  assert.equal(
    formatReleaseNotes("<!-- noteforge:policy=notice -->\n<!-- 其他注释 -->\n正文"),
    "<!-- 其他注释 -->\n正文",
  );
  assert.equal(formatReleaseNotes("<!-- noteforge:policy=notice -->"), "");
});

check("v1.1.4 手写页索引：汇总 annotations 与 noteforge_ink 页码，去重升序并过滤非法页", () => {
  const pages = collectHandwritingPages(
    [{ pageNumber: 9 }, { pageNumber: 2 }, { pageNumber: 2 }, { pageNumber: 0 }, { pageNumber: 99 }],
    [2, 5, 9, 7],
    12,
  );
  assert.deepEqual(pages, [
    { page: 2, hasInk: true, hasAnnotation: true },
    { page: 5, hasInk: true, hasAnnotation: false },
    { page: 7, hasInk: true, hasAnnotation: false },
    { page: 9, hasInk: true, hasAnnotation: true },
  ]);
  assert.deepEqual(collectHandwritingPages([], []), []);
});

check("v1.1.4 Android 判定：有原生桥或 Android UA/平台时进入纯手写模式", () => {
  assert.equal(isAndroidPenOnlyEnv({ hasNativeBridge: true, userAgent: "", platform: "windows" }), true);
  assert.equal(isAndroidPenOnlyEnv({ hasNativeBridge: false, userAgent: "Mozilla/5.0 (Linux; Android 14)", platform: "windows" }), true);
  assert.equal(isAndroidPenOnlyEnv({ hasNativeBridge: false, userAgent: "Mozilla/5.0 (Windows NT 10.0)", platform: "android" }), true);
  assert.equal(isAndroidPenOnlyEnv({ hasNativeBridge: false, userAgent: "Mozilla/5.0 (Windows NT 10.0)", platform: "windows" }), false);
});

check("v1.2 Android 文本资料划词：TXT/Markdown 可选词，PDF/EPUB/图片仍纯手写", () => {
  assert.equal(isSelectableTextDocument({ fileType: "txt", filePath: "/data/read.txt" }), true);
  assert.equal(isSelectableTextDocument({ fileType: "markdown", filePath: "/data/note.md" }), true);
  assert.equal(isSelectableTextDocument({ fileType: "other", filePath: "C:\\docs\\READ.MD" }), true);
  assert.equal(isSelectableTextDocument({ fileType: "other", filePath: "/data/paper.markdown" }), true);
  assert.equal(isSelectableTextDocument({ fileType: "pdf", filePath: "/data/paper.pdf" }), false);
  assert.equal(isSelectableTextDocument({ fileType: "other", filePath: "/data/fake.txt.pdf" }), false);
  assert.equal(isSelectableTextDocument({ fileType: "epub", filePath: "/data/book.epub" }), false);
  assert.equal(isSelectableTextDocument({ fileType: "other", filePath: "/data/img.png" }), false);
});

check("v1.1.4 pdf.js 离线资源：getDocument 带 cMap/standardFont/wasm/icc 本地路径且文件已随包提供", () => {
  const paths = pdfjsAssetPaths("/");
  assert.equal(paths.cMapUrl, "/pdfjs/cmaps/");
  assert.equal(paths.standardFontDataUrl, "/pdfjs/standard_fonts/");
  assert.equal(paths.wasmUrl, "/pdfjs/wasm/");
  assert.equal(paths.iccUrl, "/pdfjs/iccs/");
  const branded = pdfjsAssetPaths("https://tauri.localhost/app");
  assert.equal(branded.cMapUrl, "https://tauri.localhost/app/pdfjs/cmaps/");
  const options = pdfjsDocumentOptions(new Uint8Array([1, 2, 3]), "https://tauri.localhost/");
  assert.equal(options.cMapPacked, true);
  assert.equal(options.cMapUrl, "https://tauri.localhost/pdfjs/cmaps/");
  assert.equal(options.standardFontDataUrl, "https://tauri.localhost/pdfjs/standard_fonts/");
  assert.equal(options.wasmUrl, "https://tauri.localhost/pdfjs/wasm/");
  assert.equal(options.iccUrl, "https://tauri.localhost/pdfjs/iccs/");
  assert.equal(options.data.length, 3);
  for (const file of [
    "public/pdfjs/cmaps/UniGB-UCS2-H.bcmap",
    "public/pdfjs/standard_fonts/FoxitSerif.pfb",
    "public/pdfjs/wasm/openjpeg.wasm",
    "public/pdfjs/wasm/qcms_bg.wasm",
    "public/pdfjs/iccs/CGATS001Compat-v2-micro.icc",
  ]) {
    assert.equal(existsSync(new URL(`../../${file}`, import.meta.url)), true, `missing ${file}`);
  }
});

check("v1.1.4 截图记笔记 vs Harness 任务截图：旧版 Harness 截图标识别并隐藏，新路径走独立命令不建摘录", () => {
  assert.equal(isLegacyHarnessCaptureText(`${LEGACY_HARNESS_CAPTION_PREFIX} · 第 9 页`), true);
  assert.equal(isLegacyHarnessCaptureText("  " + LEGACY_HARNESS_CAPTION_PREFIX + " · 第 9 页（区域截图）"), true);
  assert.equal(isLegacyHarnessCaptureText("用户主动保存的摘录"), false);
  assert.equal(isLegacyHarnessCaptureText(null), false);

  const rustCommands = readFileSync(new URL("../../src-tauri/src/commands/documents.rs", import.meta.url), "utf8");
  const rustLib = readFileSync(new URL("../../src-tauri/src/lib.rs", import.meta.url), "utf8");
  assert.ok(rustCommands.includes("pub fn save_reader_clip"));
  assert.ok(rustCommands.includes("pub fn save_harness_capture"));
  assert.ok(rustCommands.includes("pub struct SavedHarnessCapture"));
  assert.ok(rustLib.includes("commands::documents::save_harness_capture"));
  // save_harness_capture must not insert an excerpt row.
  const harnessFn = rustCommands.slice(rustCommands.indexOf("pub fn save_harness_capture"));
  assert.equal(harnessFn.slice(0, 700).includes("create_excerpt"), false);

  const readerSrc =
    readFileSync(new URL("../../src/components/DocumentReader.tsx", import.meta.url), "utf8") +
    "\n" +
    readFileSync(new URL("../../src/components/reader/PdfPageItem.tsx", import.meta.url), "utf8");
  assert.equal(readerSrc.includes("api.saveHarnessCapture("), true);
  assert.equal(readerSrc.includes("pdfjsLib.getDocument(pdfjsDocumentOptions(bytes))"), true);
  assert.equal(readerSrc.includes("Math.abs(pNum - pageNumber) <= 2"), true);
  assert.equal(readerSrc.includes("重试渲染"), true);
  assert.equal(readerSrc.includes("pdf-page-error-"), true);
  assert.equal(readerSrc.includes("// ignore transient render cancel on fast scroll or resize"), false);
  assert.ok(readerSrc.includes("console.error(`[Noteforge] PDF 第 ${pageNumber} 页渲染失败：`, err)"));
});

check("v1.1.4 Windows OCR 隐藏黑窗：ocrimage/ocr_reader_page 的 powershell 调用均带 CREATE_NO_WINDOW", () => {
  const dbSrc = readFileSync(new URL("../../src-tauri/src/db/documents.rs", import.meta.url), "utf8");
  const flags = dbSrc.match(/creation_flags\(CREATE_NO_WINDOW\)/g) ?? [];
  assert.ok(flags.length >= 2, `expected >=2 creation_flags usages, got ${flags.length}`);
  const constants = dbSrc.match(/const CREATE_NO_WINDOW: u32 = 0x0800_0000;/g) ?? [];
  assert.ok(constants.length >= 2);
  assert.ok(dbSrc.includes("use std::os::windows::process::CommandExt;"));
});

}
