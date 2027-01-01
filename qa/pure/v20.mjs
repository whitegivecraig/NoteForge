import { pureEnv } from "./env.mjs";

export async function runV20() {
  const { VOCAB_NOW, vocabIso, DAY, vocabCard, vocabFakeStore, assert, readFileSync, existsSync, stripTypeScriptTypes, buildPreviewMarkdown, previewMarkdown, unescapeMarkdownInline, RICH_TEXT_INLINE_TOKENS, checks, check, checkAsync, aiAnswerNoteTitle, distillAiFlashcardAnswer, isLocalModelEndpoint, sanitizePdfText, cleanTextForSpeech, isTtsAvailable, normalizeSpeechLang, pickVoice, resolveSpeechLang, speakText, splitSpeechChunks, stopSpeaking, daysUntilDue, describeDeadline, formatDeadlineDate, localDateKey, sortDeadlines, FOCUS_ACTIVE_TIMER_STORAGE_KEY, FOCUS_SESSION_MAX_RECORDS, FOCUS_SESSIONS_STORAGE_KEY, POMODORO_PRESET_MINUTES, appendFocusSession, buildFocusRecord, buildTodayActionItems, computeFocusSummary, focusElapsedSec, focusRemainingSec, formatFocusClock, formatFocusDuration, idleFocusTimer, isPomodoroComplete, loadFocusActiveTimer, loadFocusSessions, normalizeFocusActiveTimer, saveFocusActiveTimer, saveFocusSessions, dismissReminderForDay, normalizeReminderSettings, normalizeReminderTime, shouldShowReminder, buildMistakeNoteDraft, filterMistakeNotes, mistakeMastery, mistakeReasonOf, mistakeReasonTag, splitMistakeContent, splitMistakeTags, toggleMistakeReason, DEFAULT_WEB_BOOKMARKS, WEB_CATEGORY_META, WEB_HUB_STORAGE_KEY, deleteWebBookmark, filterWebBookmarks, loadWebBookmarks, normalizeWebUrl, parseWebCapturePayload, resetDefaultBookmarks, saveWebBookmarks, upsertWebBookmark, cleanMarkdownForIntensiveReading, extractReadableMarkdownFromHtml, LAST_AUTO_WEEK_STORAGE_KEY, LATEST_DIGEST_STORAGE_KEY, WEEKLY_AUTO_REFRESH_STORAGE_KEY, buildExamSprintPrompt, buildLearningDigest, buildWeeklyReportPrompt, generateLocalExamSprintPlan, generateLocalWeeklyReport, getLastAutoWeekKey, isWeeklyAutoRefreshEnabled, loadLatestDigest, saveLatestDigest, setLastAutoWeekKey, setWeeklyAutoRefreshEnabled, shouldAutoRefreshWeeklyDigest, weekKeyOf, cleanDraftBody, draftFlashcardFromExcerpt, draftFlashcardFromNote, firstSentence, buildLinkedCardSyncDrafts, describeCardProgress, findLinkedFlashcards, hasNoteContentChanged, normalizeThemeMode, resolveThemeMode, installPdfRuntimePolyfills, backHandlerCount, pushBackHandler, resetBackHandlers, runBackHandlers, DEFAULT_PERIODS, PERIOD_PRESETS, applyPeriodPreset, createDefaultTimetableConfig, exportTimetableToIcs, getCurrentSemesterWeek, getNextClassToday, getTodaySlots, hhmmToMinutes, isSlotActiveInWeek, isValidPeriodSequence, minutesToHhmm, normalizeHhmm, normalizePeriods, parseAiTimetableJson, parseHtmlTimetable, parseIcsTimetable, parseWakeUpOrCsvTimetable, computeStudyStats, buildMcpHttpBlocks, countOpenHarnessTasks, describeHarnessCompletion, harnessTaskSignature, parseDocWikilink, KNOWLEDGE_MASTERY_META, buildCourseKnowledgeGraph, buildFeynmanSeedFromNode, extractWikilinks, filterKnowledgeNodes, layoutKnowledgeGraph, FEYNMAN_HISTORY_LIMIT, FEYNMAN_HISTORY_STORAGE_KEY, FEYNMAN_MODE_META, appendFeynmanHistory, buildFeynmanReviewNote, buildFeynmanSystemPrompt, buildFeynmanTopicContext, buildFreeWebFeynmanPrompt, loadFeynmanHistory, normalizeFeynmanHistory, parseFeynmanGapsFromReply, pickCourseWeakTopics, saveFeynmanHistory, argbIntToCssColor, mapContinuousNativeInkToPages, mapScratchNativeInkToPage, parseNativeInkPayload, collectHandwritingPages, isAndroidPenOnlyEnv, isSelectableTextDocument, pdfjsAssetPaths, pdfjsDocumentOptions, isLegacyHarnessCaptureText, LEGACY_HARNESS_CAPTION_PREFIX, NOTE_TEMPLATES, getNoteTemplate, DOUBLE_CONFIRM_WINDOW_MS, nextConfirmState, FONT_SCALE_OPTIONS, FONT_SCALE_STORAGE_KEY, applyFontScale, normalizeFontScale, readFontScale, saveFontScale, ONBOARDING_STEPS, ONBOARDING_STORAGE_KEY, clampOnboardingStep, isOnboardingDone, markOnboardingDone, resetOnboarding, IGNORED_UPDATE_KEY, RELEASES_PAGE_URL, clearIgnoredUpdateVersion, describeUpdateResult, formatReleaseDate, formatReleaseNotes, hasInstallerAsset, ignoreUpdateVersion, isUpdateIgnored, normalizeVersionLabel, readIgnoredUpdateVersion, resolveDownloadUrl, VOCAB_IMPORT_LIMIT, articleCandidateToEntry, buildPastedVocabPreview, buildVocabPreview, describeVocabFormat, describeVocabPreview, extractArticleVocab, hasVocabTag, normalizeVocabWord, splitDelimitedRows, vocabDraft, vocabKeyFromFront, DEFAULT_VOCAB_DAILY_GOAL, MAX_VOCAB_DAILY_GOAL, MIN_VOCAB_DAILY_GOAL, VOCAB_DAILY_GOAL_STORAGE_KEY, VOCAB_TAG, buildVocabCloze, buildVocabQueue, checkSpelling, clampVocabDailyGoal, computeVocabToday, filterVocabCards, vocabHasVocabTag, isSpellingCorrect, isVocabCard, maskVocabWord, maskWordInSentence, normalizeSpellingAnswer, parseVocabCard, parseVocabEntry, readVocabDailyGoal, saveVocabDailyGoal, serializeVocabEntry, spellingHint, validateVocabEntry, vocabDocLink, vocabTags, DICT_CACHE_KEY, WORD_ENCOUNTERS_STORAGE_KEY, WRITING_LEVELS, buildWritingCorrectionPrompt, extractCorrectionPhrases, findLocalVocabCard, getHighFreqWords, getWordEncounter, isSingleEnglishWord, looksEnglishText, lookupWord, lookupWordWithAiContext, offlineEntryToLookupResult, parseAiWordJson, parseDictionaryApiJson, recordWordEncounter, splitArticleSentences, tokenizeArticleParagraphs, translateWithAi, wordMatchesVocab, PDF_READING_MAX_PAGES, parsePageRange, reconstructPdfPageText, shouldFallbackToOcr, DEFAULT_RSS_FEEDS, RSS_FEEDS_STORAGE_KEY, RSS_MAX_ITEMS_PER_FEED, appendCustomRssFeed, formatRssFetchError, loadRssFeeds, mergeRssFeedItems, parseRssOrAtomXml, resetRssFeeds, saveRssFeeds, STARTER_PROFILES, normalizeStarterCourseKey, planStarterCourses, isCompactLandscapeHeight, shouldOverlaySidebar, lastReadDocKey, rememberLastReadDoc, loadLastReadDocId, forgetLastReadDoc, rankWeakTags, cardHasTag, WEAK_TAG_LIMIT } = pureEnv;
function makeKnowledgeMapFixture() {
  const documents = [
    { id: "d1", courseId: "c1", title: "只划未学教材", filePath: "", fileType: "pdf", pageCount: 20 },
    { id: "d2", courseId: "c1", title: "已掌握教材", filePath: "", fileType: "pdf", pageCount: 12 },
    { id: "d3", courseId: "c1", title: "巩固教材", filePath: "", fileType: "pdf", pageCount: 8 },
    { id: "d4", courseId: "c1", title: "薄弱教材", filePath: "", fileType: "pdf", pageCount: 6 },
    { id: "d9", courseId: "c2", title: "其他课程教材", filePath: "", fileType: "pdf", pageCount: 3 },
  ];
  const excerpts = [
    { id: "e1", documentId: "d1", pageNumber: 2, excerptType: "text", contentText: "只划了重点" },
    { id: "e2", documentId: "d2", pageNumber: 1, excerptType: "text", contentText: "线代" },
    { id: "e3", documentId: "d3", pageNumber: 1, excerptType: "text", contentText: "矩阵" },
    { id: "e4", documentId: "d4", pageNumber: 4, excerptType: "text", contentText: "错题来源" },
    { id: "e9", documentId: "d9", pageNumber: 1, excerptType: "text", contentText: "其他课程" },
  ];
  const note = (id, title, extra = {}) => ({
    id,
    courseId: "c1",
    documentId: null,
    parentId: null,
    title,
    contentMd: "",
    contentJson: null,
    noteType: "note",
    tags: [],
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    deletedAt: null,
    ...extra,
  });
  const card = (id, extra = {}) => ({
    id,
    courseId: "c1",
    noteId: null,
    excerptId: null,
    frontMd: "",
    backMd: "",
    sourceType: "manual",
    tags: [],
    state: 0,
    due: null,
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    lastReview: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...extra,
  });
  const notes = [
    note("n_master", "矩阵已掌握", {
      documentId: "d2",
      contentMd: "先复习 [[线代巩固笔记]] 再看 [[doc:d1#3|只划教材]]",
      tags: ["线代", "矩阵"],
    }),
    note("n_learning", "线代巩固笔记", {
      documentId: "d3",
      contentMd: "课后再看 [[doc:d1#3]]",
      tags: ["线代"],
    }),
    note("n_lapse", "高遗忘闪卡笔记", { tags: ["矩阵", "孤例", "vocab"] }),
    note("n_weak_mistake", "错题：矩阵的秩求错", {
      documentId: "d4",
      noteType: "mistake",
      contentMd: "把秩看成行数",
      tags: ["线代", "错因：概念不清"],
    }),
    note("n_weak_mistake2", "错题：伴随矩阵漏转置", {
      noteType: "mistake",
      contentMd: "算出代数余子式后忘了转置",
      tags: ["线代", "错因：概念不清"],
    }),
    note("n_vocab", "vocab word", { tags: ["vocab"] }),
  ];
  const flashcards = [
    card("f_master", { noteId: "n_master", state: 2, lapses: 0 }),
    card("f_lapse", { noteId: "n_lapse", state: 2, lapses: 2 }),
    card("f_docref", { noteId: "n_learning", frontMd: "看原文 [[doc:d2#5]]", state: 0 }),
    card("f_other", { courseId: "c2", noteId: "n_other", state: 0 }),
  ];
  return { documents, excerpts, notes, flashcards };
}

check("v2.0 Batch 1 知识地图：extractWikilinks 解析 [[笔记标题]] 与 [[doc:<id>#<page>]]", () => {
  const links = extractWikilinks(
    "先看 [[泰勒公式]]，再看 [[泰勒公式|带别名]]、[[doc:d1#9]] 与 [[doc:d2|整本]]，最后 [[无页码#x]] 不算文档引用",
  );
  assert.deepEqual(links.noteTitles, ["泰勒公式", "无页码#x"]);
  assert.deepEqual(links.docRefs, [{ docId: "d1", page: 9 }, { docId: "d2" }]);

  const empty = extractWikilinks("没有双链，只有 [普通链接](https://example.com) 和 [[]]");
  assert.deepEqual(empty, { noteTitles: [], docRefs: [] });
  assert.deepEqual(extractWikilinks("").noteTitles, []);
  // 非法页码不当作 doc 引用
  assert.deepEqual(extractWikilinks("[[doc:d1#abc]]").docRefs, []);
});

check("v2.0 Batch 1 知识地图：四色掌握度判定（weak / learning / mastered）与只划未学 unlearned", () => {
  const fixture = makeKnowledgeMapFixture();
  const graph = buildCourseKnowledgeGraph({ courseId: "c1", ...fixture });
  const node = (id) => graph.nodes.find((item) => item.id === id);

  // 四色色标符合契约
  assert.equal(KNOWLEDGE_MASTERY_META.weak.color, "#dc2626");
  assert.equal(KNOWLEDGE_MASTERY_META.learning.color, "#d97706");
  assert.equal(KNOWLEDGE_MASTERY_META.mastered.color, "#16a34a");
  assert.equal(KNOWLEDGE_MASTERY_META.unlearned.color, "#94a3b8");

  // 笔记：闪卡全部进入 Review 态且无未掌握错题 → mastered
  assert.equal(node("note:n_master").mastery, "mastered");
  // 笔记：有关联闪卡但尚未全部进入 Review 态 → learning
  assert.equal(node("note:n_learning").mastery, "learning");
  // 笔记：高遗忘闪卡 lapses >= 2 → weak
  assert.equal(node("note:n_lapse").mastery, "weak");
  // 错题：未掌握 → weak
  assert.equal(node("note:n_weak_mistake").mastery, "weak");
  assert.equal(node("note:n_weak_mistake2").mastery, "weak");
  assert.equal(node("note:n_weak_mistake").unmasteredMistakeCount, 1);
  // 普通无闪卡笔记 → learning
  assert.equal(node("note:n_vocab").mastery, "learning");

  // 教材：只有摘录（excerptCount > 0）却没有关联笔记与闪卡 → unlearned（⚪ 只划未学）
  const d1 = node("doc:d1");
  assert.equal(d1.mastery, "unlearned");
  assert.equal(d1.excerptCount, 1);
  assert.equal(d1.noteCount, 0);
  assert.equal(d1.mistakeCount, 0);
  assert.equal(d1.flashcardCount, 0);
  // 归并子节点闪卡状态的教材
  assert.equal(node("doc:d2").mastery, "mastered");
  assert.equal(node("doc:d2").flashcardCount, 1);
  assert.equal(node("doc:d2").masteredFlashcardCount, 1);
  assert.equal(node("doc:d3").mastery, "learning");
  assert.equal(node("doc:d4").mastery, "weak");
  assert.equal(node("doc:d4").mistakeCount, 1);
  assert.equal(node("doc:d4").unmasteredMistakeCount, 1);

  // 其他课程 / 全部课程口径
  assert.equal(node("doc:d9"), undefined);
  const all = buildCourseKnowledgeGraph({ courseId: null, ...fixture });
  assert.ok(all.nodes.some((item) => item.id === "doc:d9"));
  const c2 = buildCourseKnowledgeGraph({ courseId: "c2", ...fixture });
  assert.equal(c2.nodes.length, 1);
  assert.equal(c2.nodes[0].id, "doc:d9");
  assert.equal(c2.nodes[0].mastery, "unlearned");
  assert.equal(c2.stats.coverageRate, 0);
  // 空教材（无摘录、无关联笔记/错题、无闪卡）不进入知识地图
  const emptyDocGraph = buildCourseKnowledgeGraph({
    courseId: "c3",
    documents: [{ id: "d10", courseId: "c3", title: "空教材", filePath: "", fileType: "pdf", pageCount: 5 }],
    excerpts: [],
    notes: [],
    flashcards: [],
  });
  assert.equal(emptyDocGraph.nodes.length, 0);
  assert.equal(emptyDocGraph.edges.length, 0);
});

check("v2.0 Batch 1 知识地图：主题聚合（≥2 次普通标签，排除 错因：/vocab）与自动建边", () => {
  const fixture = makeKnowledgeMapFixture();
  const graph = buildCourseKnowledgeGraph({ courseId: "c1", ...fixture });
  const node = (id) => graph.nodes.find((item) => item.id === id);
  const edge = (kind, from, to) =>
    graph.edges.find((item) => item.kind === kind && item.from === from && item.to === to);

  // 主题节点：普通标签出现 ≥ 2 次
  const topic = node("topic:线代");
  assert.ok(topic, "应聚合出「线代」主题节点");
  assert.equal(topic.type, "topic");
  assert.equal(topic.mastery, "weak");
  assert.equal(topic.noteCount, 2);
  assert.equal(topic.mistakeCount, 2);
  assert.equal(topic.unmasteredMistakeCount, 2);
  assert.equal(topic.flashcardCount, 2);
  assert.equal(topic.masteredFlashcardCount, 1);
  assert.equal(topic.excerptCount, 3);
  assert.equal(node("topic:矩阵").mastery, "weak");
  assert.equal(node("topic:矩阵").noteCount, 2);
  // 错因：/ vocab 即使出现多次也不聚合为主题；只出现一次（孤例）不聚合
  assert.equal(node("topic:vocab"), undefined);
  assert.ok(!graph.nodes.some((item) => item.type === "topic" && item.title.startsWith("错因：")));
  assert.equal(node("topic:孤例"), undefined);

  // [[wikilink]] → 同名笔记
  const wikilink = edge("wikilink", "note:n_master", "note:n_learning");
  assert.ok(wikilink, "笔记双链应指向同名笔记节点");
  assert.equal(wikilink.label, "线代巩固笔记");
  assert.ok(!graph.edges.some((item) => item.kind === "wikilink" && item.from === item.to));

  // 笔记 / 闪卡内 [[doc:id#page]] → 文档节点
  const noteDocRef = edge("doc-ref", "note:n_master", "doc:d1");
  assert.ok(noteDocRef, "笔记里的 doc 双链应连到文档节点");
  assert.equal(noteDocRef.label, "P.3");
  const cardDocRef = edge("doc-ref", "note:n_learning", "doc:d2");
  assert.ok(cardDocRef, "闪卡正文里的 doc 双链应连到文档节点");
  assert.equal(cardDocRef.label, "P.5");

  // 归属边与标签边
  assert.ok(edge("belongs", "note:n_master", "doc:d2"));
  assert.ok(edge("tag", "note:n_master", "topic:线代"));
  assert.ok(edge("tag", "note:n_weak_mistake2", "topic:线代"));
  assert.ok(edge("tag", "note:n_lapse", "topic:矩阵"));
  assert.ok(!edge("tag", "note:n_vocab", "topic:vocab"));

  // 边 id 唯一
  assert.equal(new Set(graph.edges.map((item) => item.id)).size, graph.edges.length);

  // 统计：覆盖率 = 非盲区（mastered + learning + weak）/ total
  const { stats } = graph;
  assert.equal(stats.total, graph.nodes.length);
  assert.equal(stats.weak, 6);
  assert.equal(stats.learning, 3);
  assert.equal(stats.mastered, 2);
  assert.equal(stats.unlearned, 1);
  assert.equal(stats.total, 12);
  assert.ok(Math.abs(stats.coverageRate - 11 / 12) < 1e-9);
});

check("v2.0 Batch 1 知识地图：filterKnowledgeNodes 掌握度 + 关键词过滤只保留两端都在的子图", () => {
  const graph = buildCourseKnowledgeGraph({ courseId: "c1", ...makeKnowledgeMapFixture() });
  const weak = filterKnowledgeNodes(graph, { mastery: "weak" });
  assert.equal(weak.nodes.length, 6);
  assert.ok(weak.nodes.every((item) => item.mastery === "weak"));
  assert.equal(weak.stats.weak, 6);
  assert.equal(weak.stats.total, 6);
  assert.equal(weak.stats.coverageRate, 1);
  const weakIds = new Set(weak.nodes.map((item) => item.id));
  assert.ok(weak.edges.length > 0);
  assert.ok(weak.edges.every((item) => weakIds.has(item.from) && weakIds.has(item.to)));

  const unlearned = filterKnowledgeNodes(graph, { mastery: "unlearned" });
  assert.deepEqual(unlearned.nodes.map((item) => item.id), ["doc:d1"]);
  assert.equal(unlearned.edges.length, 0);

  const mastered = filterKnowledgeNodes(graph, { mastery: "mastered" });
  assert.deepEqual(mastered.nodes.map((item) => item.id).sort(), ["doc:d2", "note:n_master"]);

  const byKeyword = filterKnowledgeNodes(graph, { mastery: "all", query: "矩阵" });
  assert.ok(byKeyword.nodes.some((item) => item.id === "topic:矩阵"));
  assert.ok(byKeyword.nodes.some((item) => item.id === "note:n_weak_mistake"));
  assert.ok(!byKeyword.nodes.some((item) => item.id === "doc:d1"));
  // 空白关键词等价于不过滤
  assert.equal(filterKnowledgeNodes(graph, { mastery: "all", query: "   " }).nodes.length, graph.nodes.length);
  assert.equal(filterKnowledgeNodes(graph, { query: "不存在的知识点" }).nodes.length, 0);
});

check("v2.0 Batch 1 知识地图：layoutKnowledgeGraph 确定性、不 NaN、锚点居中辐射且节点互不重叠", () => {
  const graph = buildCourseKnowledgeGraph({ courseId: "c1", ...makeKnowledgeMapFixture() });
  const layout = layoutKnowledgeGraph(graph, 800, 600);
  assert.equal(layout.length, graph.nodes.length);
  assert.equal(new Set(layout.map((item) => item.id)).size, graph.nodes.length);

  for (const point of layout) {
    assert.ok(Number.isFinite(point.x), `${point.id} x 非有限数`);
    assert.ok(Number.isFinite(point.y), `${point.id} y 非有限数`);
    assert.ok(point.x >= 0 && point.x <= 800, `${point.id} x 越界`);
    assert.ok(point.y >= 0 && point.y <= 600, `${point.id} y 越界`);
  }

  // 确定性：同一输入重复调用、打乱节点与边顺序，结果完全一致
  const again = layoutKnowledgeGraph(graph, 800, 600);
  assert.deepEqual(again, layout);
  const shuffled = layoutKnowledgeGraph(
    { ...graph, nodes: [...graph.nodes].reverse(), edges: [...graph.edges].reverse() },
    800,
    600,
  );
  assert.deepEqual(shuffled, layout);

  // 节点不重叠：圆心距 >= 两圆半径和 + 间距（16） - 舍入容差
  for (let i = 0; i < layout.length; i += 1) {
    for (let j = i + 1; j < layout.length; j += 1) {
      const a = layout[i];
      const b = layout[j];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(
        dist >= a.radius + b.radius + 16 - 0.05,
        `${a.id} 与 ${b.id} 重叠（dist=${dist.toFixed(2)}）`,
      );
    }
  }

  // 教材 / 主题锚点位于画布中部，笔记 / 错题在其外侧辐射
  const hubs = layout.filter((item) => item.layer === "hub");
  const leaves = layout.filter((item) => item.layer === "leaf");
  assert.equal(hubs.length, 6);
  assert.equal(leaves.length, 6);
  const center = { x: 400, y: 300 };
  const avg = (items) =>
    items.reduce((sum, item) => sum + Math.hypot(item.x - center.x, item.y - center.y), 0) /
    Math.max(items.length, 1);
  assert.ok(avg(hubs) < avg(leaves), "锚点应比叶子更靠中心");

  // 空图 / 极端尺寸：返回安全值而不是 NaN
  assert.deepEqual(layoutKnowledgeGraph({ nodes: [], edges: [], stats: graph.stats }, 800, 600), []);
  const onlyNotes = {
    nodes: graph.nodes.filter((item) => item.type === "note" || item.type === "mistake"),
    edges: [],
    stats: graph.stats,
  };
  const ring = layoutKnowledgeGraph(onlyNotes, 640, 480);
  assert.equal(ring.length, onlyNotes.nodes.length);
  assert.ok(ring.every((item) => Number.isFinite(item.x) && Number.isFinite(item.y)));
  const weird = layoutKnowledgeGraph(graph, 0, Number.NaN);
  assert.equal(weird.length, graph.nodes.length);
  assert.ok(weird.every((item) => Number.isFinite(item.x) && Number.isFinite(item.y)));

  // 压力：更多节点仍保持确定性且全部落在画布内
  const manyNotes = [];
  for (let i = 0; i < 36; i += 1) {
    manyNotes.push({
      id: `n_${String(i).padStart(2, "0")}`,
      courseId: "c1",
      documentId: i % 2 === 0 ? "d2" : "d4",
      parentId: null,
      title: `批量笔记 ${i}`,
      contentMd: i % 3 === 0 ? "[[批量笔记 01]]" : "",
      contentJson: null,
      noteType: i % 5 === 0 ? "mistake" : "note",
      tags: i % 2 === 0 ? ["线代"] : ["矩阵"],
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      deletedAt: null,
    });
  }
  const manyDocs = [
    { id: "d2", courseId: "c1", title: "已掌握教材", filePath: "", fileType: "pdf", pageCount: 12 },
    { id: "d4", courseId: "c1", title: "薄弱教材", filePath: "", fileType: "pdf", pageCount: 6 },
  ];
  const manyGraph = buildCourseKnowledgeGraph({
    courseId: "c1",
    documents: manyDocs,
    excerpts: [],
    notes: manyNotes,
    flashcards: [],
  });
  const manyLayout = layoutKnowledgeGraph(manyGraph, 800, 600);
  assert.equal(manyLayout.length, manyGraph.nodes.length);
  assert.ok(manyLayout.every((item) => Number.isFinite(item.x) && Number.isFinite(item.y)));
  assert.deepEqual(layoutKnowledgeGraph(manyGraph, 800, 600), manyLayout);
  for (const point of manyLayout) {
    assert.ok(point.x >= 0 && point.x <= 800 && point.y >= 0 && point.y <= 600);
  }
});

check("v2.0 Batch 1 知识地图：buildFeynmanSeedFromNode 打包结构化费曼抽查上下文", () => {
  const fixture = makeKnowledgeMapFixture();
  const graph = buildCourseKnowledgeGraph({ courseId: "c1", ...fixture });
  const weakMistake = graph.nodes.find((item) => item.id === "note:n_weak_mistake");
  const seed = buildFeynmanSeedFromNode(weakMistake, fixture.notes, 20261229);

  assert.equal(seed.courseId, "c1");
  assert.equal(seed.topic, "错题：矩阵的秩求错");
  assert.equal(seed.mode, "feynman");
  assert.equal(seed.nonce, 20261229);
  assert.deepEqual(seed.sourceNoteIds, ["n_weak_mistake"]);
  assert.ok(seed.contextSummary.includes("【费曼抽查】"));
  assert.ok(seed.contextSummary.includes("错题：矩阵的秩求错"));
  assert.ok(seed.contextSummary.includes("🔴 薄弱点"));
  assert.ok(seed.contextSummary.includes("参考笔记：《错题：矩阵的秩求错》"));
  assert.ok(seed.contextSummary.includes("原文定位：第 1 页"));

  // 主题 / 教材节点也能发起：汇总多篇关联笔记（最多 5 篇）
  const topicSeed = buildFeynmanSeedFromNode(graph.nodes.find((item) => item.id === "topic:线代"), fixture.notes);
  assert.equal(topicSeed.topic, "线代");
  assert.equal(topicSeed.mode, "feynman");
  assert.equal(topicSeed.nonce, 0);
  assert.ok(topicSeed.sourceNoteIds.length > 1);
  assert.ok(topicSeed.sourceNoteIds.length <= 5);
  assert.ok(topicSeed.contextSummary.includes("主题"));

  // 没有关联笔记时给出兜底提示，不产生 undefined 文本
  const docSeed = buildFeynmanSeedFromNode(graph.nodes.find((item) => item.id === "doc:d1"), []);
  assert.deepEqual(docSeed.sourceNoteIds, []);
  assert.ok(docSeed.contextSummary.includes("参考笔记：暂无"));
  assert.ok(!docSeed.contextSummary.includes("undefined"));
  assert.ok(!docSeed.contextSummary.includes("NaN"));
});

check("v2.0 Batch 2 费曼考官：pickCourseWeakTopics 复用知识地图自动挑出本课 Top 5 薄弱点与错题", () => {
  const fixture = makeKnowledgeMapFixture();
  const picked = pickCourseWeakTopics({ courseId: "c1", ...fixture });
  // 候选超过 5 个时严格截断为 Top 5
  assert.equal(picked.length, 5);
  const byTopic = (topic) => picked.find((item) => item.topic === topic);

  // 最高优先级：2 道未掌握错题
  const mistake1 = byTopic("错题：矩阵的秩求错");
  const mistake2 = byTopic("错题：伴随矩阵漏转置");
  assert.ok(mistake1 && mistake2, "未掌握错题应排在 Top 5 最前");
  assert.deepEqual(mistake1.noteIds, ["n_weak_mistake"]);
  assert.deepEqual(mistake2.noteIds, ["n_weak_mistake2"]);
  assert.equal(picked[0].topic.includes("错题："), true);
  assert.equal(picked[1].topic.includes("错题："), true);
  assert.ok(mistake1.reason.includes("🔴 薄弱点"));
  assert.ok(mistake1.reason.includes("未掌握错题 1 道"));
  assert.ok(mistake1.reason.includes("错因：概念不清"));
  assert.ok(mistake1.contextSummary.includes("错题《错题：矩阵的秩求错》"));
  assert.ok(mistake1.contextSummary.includes("把秩看成行数"));
  assert.ok(mistake1.contextSummary.includes("错因：概念不清"));
  assert.ok(mistake1.contextSummary.includes("未掌握 1"));

  // 其次：薄弱主题集群（线代 / 矩阵）
  const topicLine = byTopic("线代");
  assert.ok(topicLine, "应挑出薄弱主题「线代」");
  assert.ok(topicLine.reason.includes("🔴 薄弱点"));
  assert.ok(topicLine.reason.includes("未掌握错题 2 道"));
  assert.ok(topicLine.contextSummary.includes("主题：线代"));
  assert.ok(Array.isArray(topicLine.noteIds) && topicLine.noteIds.length > 0 && topicLine.noteIds.length <= 5);
  assert.ok(byTopic("矩阵"), "应挑出薄弱主题「矩阵」");

  // 第 5 名：高遗忘闪卡笔记（lapses >= 2）；已掌握 / vocab 笔记不进候选，unlearned 教材被 Top 5 挤出
  const lapse = byTopic("高遗忘闪卡笔记");
  assert.ok(lapse, "高遗忘闪卡笔记应进入 Top 5");
  assert.ok(lapse.reason.includes("高遗忘闪卡 1 张"));
  assert.ok(lapse.reason.includes("lapses ≥ 2"));
  assert.ok(lapse.contextSummary.includes("笔记《高遗忘闪卡笔记》"));
  assert.equal(byTopic("矩阵已掌握"), undefined, "已掌握节点不作薄弱点");
  assert.equal(byTopic("vocab word"), undefined);
  assert.equal(byTopic("只划未学教材"), undefined, "Top 5 已满，只划未学教材被挤出");
  assert.equal(byTopic("线代巩固笔记"), undefined);
  for (const item of picked) {
    assert.ok(item.topic && item.reason && item.contextSummary, "每项都要有 topic / reason / contextSummary");
    assert.ok(!item.contextSummary.includes("undefined"));
    assert.ok(!item.contextSummary.includes("NaN"));
  }

  // 其他课程：唯一教材无摘录 / 笔记 / 闪卡 → 知识地图过滤空教材后不再产出可抽查建议（与知识地图同口径）
  const c2 = pickCourseWeakTopics({ courseId: "c2", ...fixture, excerpts: [] });
  assert.equal(c2.length, 0);

  // 全部课程（courseId = null）也能稳定给出 Top 5；空输入不报错
  const all = pickCourseWeakTopics({ courseId: null, ...fixture });
  assert.equal(all.length, 5);
  assert.deepEqual(pickCourseWeakTopics({ courseId: "c1", notes: [], flashcards: [], documents: [] }), []);
});

check("v2.0 Batch 2 费曼考官：buildFeynmanTopicContext 自定义主题捞取相关资料与兜底", () => {
  const fixture = makeKnowledgeMapFixture();
  const related = buildFeynmanTopicContext({
    courseId: "c1",
    topic: "矩阵",
    notes: fixture.notes,
    flashcards: fixture.flashcards,
  });
  assert.ok(related.includes("主题：矩阵（学生自定义抽查主题）"));
  assert.ok(related.includes("矩阵已掌握"), "标题/标签命中「矩阵」的笔记应被捞入上下文");
  assert.ok(!related.includes("现有笔记中没有直接命中该主题的内容"));

  const fallback = buildFeynmanTopicContext({
    courseId: "c1",
    topic: "量子隧穿效应",
    notes: fixture.notes,
    flashcards: fixture.flashcards,
  });
  assert.ok(fallback.includes("主题：量子隧穿效应（学生自定义抽查主题）"));
  assert.ok(fallback.includes("现有笔记中没有直接命中该主题的内容"));
  assert.ok(fallback.includes("笔记《") || fallback.includes("错题《"), "找不到直接关联时退回最近笔记");

  assert.equal(buildFeynmanTopicContext({ courseId: "c1", topic: "   ", notes: fixture.notes }), "");
  const noNotes = buildFeynmanTopicContext({ courseId: "c1", topic: "极限", notes: [], flashcards: [] });
  assert.ok(noNotes.includes("暂无可参考的课程笔记"));
});

check("v2.0 Batch 2 费曼考官：三模式系统 Prompt 与免费网页单段 Prompt 完整覆盖关键约束", () => {
  const context = "主题：泰勒公式\n笔记《长笔记：泰勒公式》：带皮亚诺余项的展开式";
  const feynman = buildFeynmanSystemPrompt("feynman", "高等数学", "泰勒公式", context);
  for (const keyword of [
    "AI 费曼考官",
    "费曼复述追问",
    "用自己的话",
    "边界条件",
    "反例",
    "2~3",
    "评分：<0-100 的整数>/100",
    "漏洞清单：",
    '"concept"',
    '"weakness"',
    '"frontMd"',
    '"backMd"',
    "【课程】高等数学",
    "【本次抽查主题】泰勒公式",
    context,
  ]) {
    assert.ok(feynman.includes(keyword), `feynman prompt 缺少关键词：${keyword}`);
  }
  assert.ok(!feynman.includes("给你答案"));

  const variant = buildFeynmanSystemPrompt("variant", "高等数学", "矩阵的秩", "错题《错题：矩阵的秩求错》（错因：概念不清）");
  for (const keyword of ["错题变式考官", "同源变式题", "改换条件", "禁止直接给答案", "对比原错因", "补漏建议", "评分：<0-100 的整数>/100"]) {
    assert.ok(variant.includes(keyword), `variant prompt 缺少关键词：${keyword}`);
  }
  assert.ok(variant.includes("错题《错题：矩阵的秩求错》"));

  const quiz5 = buildFeynmanSystemPrompt("quiz5", "数据结构与算法", "二叉树遍历", "");
  for (const keyword of ["考前 5 题闯关", "5 道快问快答", "第 k/5 题", "每次只出 1 题", "答对题数", "评分：X/100", "暂无额外上下文"]) {
    assert.ok(quiz5.includes(keyword), `quiz5 prompt 缺少关键词：${keyword}`);
  }
  // 空主题 / 空课程名也有安全兜底
  const blank = buildFeynmanSystemPrompt("feynman", "", "", "");
  assert.ok(blank.includes("未指定课程"));
  assert.ok(blank.includes("未指定主题"));

  // 免费网页单段 Prompt：包含系统设定 + 使用说明 + 输出格式提醒
  for (const mode of ["feynman", "variant", "quiz5"]) {
    const free = buildFreeWebFeynmanPrompt(mode, "高等数学", "泰勒公式", context);
    assert.ok(free.startsWith("你是 NoteForge 知枢的「AI 费曼考官」"));
    assert.ok(free.includes(FEYNMAN_MODE_META[mode].label), `免费 Prompt 应包含模式 ${mode} 的名称`);
    assert.ok(free.includes("【给网页 AI 的使用说明】"));
    assert.ok(free.includes("不要复述以上规则"));
    assert.ok(free.includes("评分：X/100"));
    assert.ok(free.includes("```json"));
    assert.ok(free.includes(context));
    assert.ok(free.length > feynman.length, "免费 Prompt 应在系统 Prompt 基础上追加使用说明");
  }
});

check("v2.0 Batch 2 费曼考官：parseFeynmanGapsFromReply 容错解析 JSON 代码块形式的评分与漏洞清单", () => {
  const jsonReply = [
    "你讲清楚了大方向，但余项部分含糊。",
    "",
    "评分：82/100",
    "",
    "漏洞清单：",
    "```json",
    "[",
    '  {"concept":"泰勒公式余项","weakness":"只会展开不会估计误差","frontMd":"带皮亚诺余项的泰勒公式是什么？","backMd":"f(x)=Σ f^(k)(x0)/k!·(x-x0)^k + o((x-x0)^n)"},',
    '  {"concept":"导数定义","weakness":"混淆左右导数","frontMd":"左右导数与可导的关系？","backMd":"左右导数存在且相等才可导"}',
    "]",
    "```",
  ].join("\n");
  const parsedJson = parseFeynmanGapsFromReply(jsonReply);
  assert.equal(parsedJson.score, 82);
  assert.equal(parsedJson.gaps.length, 2);
  assert.deepEqual(parsedJson.gaps[0], {
    concept: "泰勒公式余项",
    weakness: "只会展开不会估计误差",
    frontMd: "带皮亚诺余项的泰勒公式是什么？",
    backMd: "f(x)=Σ f^(k)(x0)/k!·(x-x0)^k + o((x-x0)^n)",
  });
  assert.equal(parsedJson.gaps[1].concept, "导数定义");

  // 对象形态 + 中英文键别名 + 尾随逗号容错 + 缺省 front/back 自动补全
  const aliasReply = [
    "得分： 91 分",
    "```JSON",
    '{"gaps":[{"point":"洛必达法则","problem":"忽略 0/0 型前提","question":"洛必达法则的使用条件？","answer":"0/0 或 ∞/∞ 型且导数比值极限存在",},],}',
    "```",
  ].join("\n");
  const parsedAlias = parseFeynmanGapsFromReply(aliasReply);
  assert.equal(parsedAlias.score, 91);
  assert.equal(parsedAlias.gaps.length, 1);
  assert.equal(parsedAlias.gaps[0].concept, "洛必达法则");
  assert.equal(parsedAlias.gaps[0].weakness, "忽略 0/0 型前提");
  assert.equal(parsedAlias.gaps[0].frontMd, "洛必达法则的使用条件？");
  assert.equal(parsedAlias.gaps[0].backMd, "0/0 或 ∞/∞ 型且导数比值极限存在");

  // 仅给出 concept/weakness 时自动补出可建卡的正面与背面
  const minimal = parseFeynmanGapsFromReply('评分：60/100\n```json\n{"score": 60, "gaps": [{"concept": "可导与连续", "weakness": "混淆两者关系"}]}\n```');
  assert.equal(minimal.score, 60);
  assert.equal(minimal.gaps.length, 1);
  assert.ok(minimal.gaps[0].frontMd.includes("可导与连续"));
  assert.ok(minimal.gaps[0].backMd.includes("混淆两者关系"));

  // 空数组：已给结构化清单就不再从正文误抓
  const empty = parseFeynmanGapsFromReply("评分：100/100\n```json\n[]\n```\n答得很好！");
  assert.equal(empty.score, 100);
  assert.deepEqual(empty.gaps, []);

  // 坏 JSON 不崩溃：忽略坏块、仍能解析评分
  const broken = parseFeynmanGapsFromReply("评分：76/100\n```json\n[broken, {not json\n```");
  assert.equal(broken.score, 76);
  assert.deepEqual(broken.gaps, []);
});

check("v2.0 Batch 2 费曼考官：parseFeynmanGapsFromReply 容错解析 Markdown 列表（漏洞 / 薄弱点 / 问 / 答）", () => {
  const mdReply = [
    "你的复述整体不错，但有两个含糊点。",
    "",
    "评分：74/100",
    "",
    "漏洞清单：",
    "- 漏洞：可导与连续的关系",
    "  薄弱点：误以为连续一定可导",
    "  问：连续一定可导吗？请举反例。",
    "  答：不一定，例如 y=|x| 在 x=0 处连续但不可导。",
    "- 漏洞：拉格朗日中值定理的条件",
    "  薄弱点：漏写开区间可导",
    "  问：拉格朗日中值定理需要哪些条件？",
    "  答：闭区间连续、开区间可导。",
  ].join("\n");
  const parsed = parseFeynmanGapsFromReply(mdReply);
  assert.equal(parsed.score, 74);
  assert.equal(parsed.gaps.length, 2);
  assert.deepEqual(parsed.gaps[0], {
    concept: "可导与连续的关系",
    weakness: "误以为连续一定可导",
    frontMd: "连续一定可导吗？请举反例。",
    backMd: "不一定，例如 y=|x| 在 x=0 处连续但不可导。",
  });
  assert.deepEqual(parsed.gaps[1], {
    concept: "拉格朗日中值定理的条件",
    weakness: "漏写开区间可导",
    frontMd: "拉格朗日中值定理需要哪些条件？",
    backMd: "闭区间连续、开区间可导。",
  });

  // 行内 `；` 分隔写法（不切断含分号 / 绝对值的答案）
  const inline = parseFeynmanGapsFromReply(
    "- 漏洞：等价无穷小替换；薄弱点：在加减法中直接替换；问：加减法什么时候能直接替换？；答：主项不抵消时；例如 y=|x| 类反例不受影响。\n评分：88 / 100",
  );
  assert.equal(inline.score, 88);
  assert.equal(inline.gaps.length, 1);
  assert.equal(inline.gaps[0].concept, "等价无穷小替换");
  assert.equal(inline.gaps[0].weakness, "在加减法中直接替换");
  assert.equal(inline.gaps[0].frontMd, "加减法什么时候能直接替换？");
  assert.ok(inline.gaps[0].backMd.includes("y=|x|"), "答案中的 | 不应被当作分隔符");

  // 只有问答对、没有「漏洞：」前缀：由问句推导 concept
  const qaOnly = parseFeynmanGapsFromReply("得分：65 分\n1. 问：矩阵可逆的充要条件是什么？\n   答：行列式不为 0。");
  assert.equal(qaOnly.score, 65);
  assert.equal(qaOnly.gaps.length, 1);
  assert.equal(qaOnly.gaps[0].frontMd, "矩阵可逆的充要条件是什么？");
  assert.equal(qaOnly.gaps[0].backMd, "行列式不为 0。");
  assert.equal(qaOnly.gaps[0].concept, "矩阵可逆的充要条件是什么");

  // 无评分 / 无清单 / 空文本：安全返回 null 与空数组，不抛错
  assert.deepEqual(parseFeynmanGapsFromReply(""), { score: null, gaps: [] });
  assert.deepEqual(parseFeynmanGapsFromReply("我觉得你讲得还行，继续加油。"), { score: null, gaps: [] });
  assert.deepEqual(parseFeynmanGapsFromReply("本题满分 100 分，你的作答超出 120 字。"), { score: null, gaps: [] });
  // 最终得分 > 无主语境的普通数字：明确「评分：x/100」优先
  const twoScores = parseFeynmanGapsFromReply("按 0-100 分制，评分： 93 / 100。");
  assert.equal(twoScores.score, 93);
});

check("v2.0 Batch 2 费曼考官：抽查历史持久化 noteforge:feynman-history:v1（最近 50 条、同 id 去重更新、损坏容错）", () => {
  const store = new Map();
  const fakeStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      store.set(String(key), String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = fakeStorage;
  try {
    const makeSummary = (overrides = {}) => ({
      id: `s-${Math.random().toString(36).slice(2, 8)}`,
      courseId: "c1",
      courseName: "高等数学",
      topic: "泰勒公式",
      mode: "feynman",
      score: 82,
      gaps: [{ concept: "余项", weakness: "不会估计误差", frontMd: "余项是什么？", backMd: "高阶无穷小" }],
      createdAt: "2026-12-29T12:00:00.000Z",
      ...overrides,
    });

    assert.equal(FEYNMAN_HISTORY_STORAGE_KEY, "noteforge:feynman-history:v1");
    assert.equal(FEYNMAN_HISTORY_LIMIT, 50);
    assert.deepEqual(loadFeynmanHistory(), []);

    // 连续写入 55 条：仅保留最近 50 条，新记录置顶
    for (let i = 0; i < 55; i += 1) {
      appendFeynmanHistory(makeSummary({ id: `s${i}`, topic: `主题${i}`, score: 60 + (i % 40) }));
    }
    assert.ok(store.has("noteforge:feynman-history:v1"), "必须写入 localStorage: noteforge:feynman-history:v1");
    const loaded = loadFeynmanHistory();
    assert.equal(loaded.length, 50);
    assert.equal(loaded[0].id, "s54");
    assert.equal(loaded[0].topic, "主题54");
    assert.equal(loaded[49].id, "s5");
    assert.equal(loaded.some((item) => item.id === "s4"), false);

    // 同 id 再次写入（先生成闪卡、再存复盘笔记）视为更新，不产生重复历史
    const updated = appendFeynmanHistory(makeSummary({ id: "s54", topic: "更新后的主题", score: 95 }));
    assert.equal(updated.length, 50);
    assert.equal(updated[0].id, "s54");
    assert.equal(updated[0].topic, "更新后的主题");
    assert.equal(updated[0].score, 95);
    assert.equal(updated.filter((item) => item.id === "s54").length, 1);

    // 损坏的 JSON 不抛错，返回空数组
    fakeStorage.setItem("noteforge:feynman-history:v1", "{not valid json");
    assert.deepEqual(loadFeynmanHistory(), []);

    // 脏数据规整：缺 id / 重复 id 丢弃、模式非法回退 feynman、分数越界归零、topic 兜底、漏洞规整
    const normalized = normalizeFeynmanHistory([
      null,
      "junk",
      { id: "" },
      {
        id: "ok",
        courseId: 123,
        courseName: null,
        topic: "   ",
        mode: "unknown-mode",
        score: 150,
        gaps: [{ concept: "概念", weakness: "薄弱", frontMd: "Q", backMd: "A" }, null, { concept: "" }],
        createdAt: 999,
      },
      { id: "ok", topic: "重复 id 应被丢弃" },
    ]);
    assert.equal(normalized.length, 1);
    assert.equal(normalized[0].id, "ok");
    assert.equal(normalized[0].mode, "feynman");
    assert.equal(normalized[0].score, null);
    assert.equal(normalized[0].topic, "未指定主题");
    assert.equal(normalized[0].courseId, "");
    assert.equal(normalized[0].courseName, "");
    assert.equal(normalized[0].gaps.length, 1);
    assert.equal(normalized[0].gaps[0].frontMd, "Q");
    assert.equal(typeof normalized[0].createdAt, "string");

    // 保存超过 50 条时截断
    const many = Array.from({ length: 60 }, (_, i) => makeSummary({ id: `m${i}` }));
    saveFeynmanHistory(many);
    const trimmed = loadFeynmanHistory();
    assert.equal(trimmed.length, 50);
    assert.equal(trimmed[0].id, "m0");
    assert.equal(trimmed[49].id, "m49");

    // 无 localStorage 环境：不抛错
    delete globalThis.localStorage;
    assert.deepEqual(loadFeynmanHistory(), []);
    const memoryOnly = appendFeynmanHistory(makeSummary({ id: "mem-1", topic: "离线" }));
    assert.equal(memoryOnly.length, 1);
    assert.equal(memoryOnly[0].id, "mem-1");
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

check("v2.0 Batch 2 费曼考官：buildFeynmanReviewNote 生成可直接落库的复盘笔记 Markdown", () => {
  const gaps = [
    { concept: "余项估计", weakness: "不会估计误差", frontMd: "带皮亚诺余项的泰勒公式？", backMd: "o((x-x0)^n)" },
  ];
  const note = buildFeynmanReviewNote({
    courseName: "高等数学",
    topic: "泰勒公式",
    mode: "feynman",
    score: 82,
    gaps,
    transcript: [
      { role: "assistant", content: "请先用自己的话讲一遍泰勒公式。" },
      { role: "user", content: "就是把函数写成多项式加余项。" },
    ],
    pastedReply: "评分：82/100\n漏洞：余项估计",
    createdAt: "2026-12-29",
  });
  assert.equal(note.title, "费曼抽查复盘：泰勒公式");
  for (const keyword of [
    "# 费曼抽查复盘：泰勒公式",
    "- 课程：高等数学",
    "费曼复述追问",
    "- 掌握评分：82/100",
    "- 日期：2026-12-29",
    "### 1. 余项估计",
    "薄弱点：不会估计误差",
    "补漏卡正面：带皮亚诺余项的泰勒公式？",
    "补漏卡背面：o((x-x0)^n)",
    "## 网页 AI 考官回复（粘贴原文）",
    "## 抽查对话",
    "**我：**",
    "**费曼考官：**",
  ]) {
    assert.ok(note.contentMd.includes(keyword), `复盘笔记缺少：${keyword}`);
  }

  const noGaps = buildFeynmanReviewNote({
    courseName: "数据结构与算法",
    topic: "二叉树",
    mode: "quiz5",
    score: null,
    gaps: [],
  });
  assert.ok(noGaps.contentMd.includes("- 掌握评分：未评分"));
  assert.ok(noGaps.contentMd.includes("考前 5 题闯关"));
  assert.ok(noGaps.contentMd.includes("本次抽查未提取到知识漏洞"));
  assert.ok(!noGaps.contentMd.includes("undefined"));
  assert.ok(!noGaps.contentMd.includes("NaN"));

  // 空主题有兜底标题
  const blank = buildFeynmanReviewNote({ courseName: "", topic: "  ", mode: "variant", score: 50, gaps: [] });
  assert.equal(blank.title, "费曼抽查复盘：未指定主题");
  assert.ok(blank.contentMd.includes("未指定课程"));
});

// v2.0 Batch 3：PDF 英文精读文本重构纯函数
check("v2.0 Batch 3 PDF 精读：双栏先左后右、过滤页眉页码、清洗 PUA 字符", () => {
  const items = [
    { str: "Journal of Testing", x: 40, y: 6, width: 110, height: 8 },
    { str: "12", x: 300, y: 786, width: 12, height: 8 },
    // 双栏：故意交错输入顺序
    { str: "Left one", x: 40, y: 80, width: 60, height: 12 },
    { str: "Right one", x: 330, y: 80, width: 64, height: 12 },
    { str: "Left two", x: 40, y: 96, width: 60, height: 12 },
    { str: "Right two", x: 330, y: 96, width: 64, height: 12 },
    { str: "Left three", x: 40, y: 112, width: 68, height: 12 },
    { str: "Right three", x: 330, y: 112, width: 74, height: 12 },
    { str: "Left four\uE000", x: 40, y: 128, width: 66, height: 12 },
    { str: "Right four", x: 330, y: 128, width: 68, height: 12 },
  ];
  const text = reconstructPdfPageText(items, 600, 800);
  assert.ok(!text.includes("Journal of Testing"), "页眉应被过滤");
  assert.ok(!/\b12\b/.test(text), "页码应被过滤");
  assert.ok(!text.includes("\uE000"), "PUA 字符应被清洗");
  const leftEnd = text.indexOf("Left four");
  const rightStart = text.indexOf("Right one");
  assert.ok(leftEnd >= 0 && rightStart >= 0, "左右栏正文都应保留");
  assert.ok(leftEnd < rightStart, "应先完整输出左栏再输出右栏");
  assert.ok(text.indexOf("Left one") < text.indexOf("Left two"));
  assert.ok(text.indexOf("Left two") < text.indexOf("Left three"));
  assert.ok(text.indexOf("Right two") < text.indexOf("Right three"));

  assert.equal(reconstructPdfPageText([], 600, 800), "");
  assert.equal(reconstructPdfPageText(items, 0, 800), "");
});

check("v2.0 Batch 3 PDF 精读：行尾连字符还原（algo-+rithm）与复合词保留（self-attention）", () => {
  const items = [
    { str: "The algo-", x: 40, y: 100, width: 70, height: 12 },
    { str: "rithm runs fast", x: 40, y: 116, width: 110, height: 12 },
    { str: "with self-", x: 40, y: 132, width: 80, height: 12 },
    { str: "attention layers", x: 40, y: 148, width: 118, height: 12 },
  ];
  const text = reconstructPdfPageText(items, 600, 800);
  assert.ok(text.includes("algorithm"), `应还原 algorithm，实际：${text}`);
  assert.ok(!text.includes("algo- rithm"), "不应保留断词连字符");
  assert.ok(text.includes("self-attention"), `应保留复合词 self-attention，实际：${text}`);
});

check("v2.0 Batch 3 PDF 精读：扫描版判定与页码范围解析限流", () => {
  assert.equal(shouldFallbackToOcr(""), true);
  assert.equal(shouldFallbackToOcr("12 —— !!"), true);
  assert.equal(shouldFallbackToOcr("Page one text"), true);
  assert.equal(
    shouldFallbackToOcr("Machine learning models learn useful representations from large corpora."),
    false,
  );

  assert.deepEqual(parsePageRange("3", 12), [3]);
  assert.deepEqual(parsePageRange("1-5", 12), [1, 2, 3, 4, 5]);
  assert.deepEqual(parsePageRange("1,3,5-7", 12), [1, 3, 5, 6, 7]);
  assert.deepEqual(parsePageRange("5-3, 2, 2", 12), [2, 3, 4, 5]);
  assert.deepEqual(parsePageRange("1，3；5", 12), [1, 3, 5]);
  assert.deepEqual(parsePageRange("0,10-15,99", 12), [10, 11, 12]);
  const limited = parsePageRange("1-50", 100);
  assert.equal(limited.length, PDF_READING_MAX_PAGES);
  assert.equal(limited[0], 1);
  assert.equal(limited[limited.length - 1], 20);
  assert.deepEqual(parsePageRange("1-50", 100, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(parsePageRange("", 12), []);
  assert.deepEqual(parsePageRange("1-3", 0), []);
  assert.deepEqual(parsePageRange("abc", 12), []);
});

// v2.0 Batch 3：每日外刊 RSS / Atom 纯解析
check("v2.0 Batch 3 每日外刊 RSS：兼容 RSS 2.0、CDATA、HTML 清洗、实体解码与安全链接过滤", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel>
    <title>Example World News</title>
    <item>
      <title><![CDATA[AI <b>Breakthrough</b> &amp; More]]></title>
      <link>https://example.com/older</link>
      <description><![CDATA[<p>Hello <strong>world</strong></p><script>bad()</script><style>.x{}</style>]]></description>
      <pubDate>Mon, 01 Jan 2026 08:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Newer &amp; Better</title>
      <link>https://example.com/newer?utm_source=rss&amp;a=1</link>
      <description>Plain &lt;em&gt;summary&lt;/em&gt; &quot;quoted&quot;</description>
      <pubDate>Tue, 02 Jan 2026 09:30:00 GMT</pubDate>
    </item>
    <item>
      <title>Unsafe link item</title>
      <link>javascript:alert(1)</link>
      <pubDate>Wed, 03 Jan 2026 09:30:00 GMT</pubDate>
    </item>
    <item>
      <title>No link item</title>
      <description>ignored</description>
    </item>
  </channel></rss>`;
  const items = parseRssOrAtomXml(xml);
  assert.equal(items.length, 2, "只保留安全 http/https 且带标题链接的条目");
  assert.equal(items[0].feedName, "Example World News");
  assert.equal(items[0].title, "Newer & Better");
  assert.ok(items[0].link.startsWith("https://example.com/newer"));
  assert.ok(items[0].summary.includes('summary') && items[0].summary.includes('"quoted"'));
  assert.ok(items[0].publishedAt.startsWith("2026-01-02"));
  assert.equal(items[1].title, "AI Breakthrough & More");
  assert.equal(items[1].summary, "Hello world");
  assert.ok(items[1].publishedAt.startsWith("2026-01-01"));
  assert.ok(!items.some((item) => /javascript:/i.test(item.link)));

  // 显式 feedName 覆盖 + 每源最多 25 条限流
  const many = Array.from({ length: 30 }, (_, index) => {
    const day = String((index % 28) + 1).padStart(2, "0");
    return `<item><title>Item ${index}</title><link>https://example.com/p/${index}</link><pubDate>2026-01-${day}T00:00:00Z</pubDate></item>`;
  }).join("");
  const limited = parseRssOrAtomXml(`<rss><channel>${many}</channel></rss>`, "自定义源");
  assert.equal(limited.length, RSS_MAX_ITEMS_PER_FEED);
  assert.ok(limited.every((item) => item.feedName === "自定义源"));
  assert.equal(parseRssOrAtomXml("").length, 0);
  assert.equal(parseRssOrAtomXml("<html>not a feed</html>").length, 0);
});

check("v2.0 Batch 3 每日外刊 RSS：兼容 Atom（entry / link alternate / updated）", () => {
  const atom = `<?xml version="1.0" encoding="utf-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <title>Atom Science Feed</title>
    <entry>
      <title>First Atom Entry</title>
      <link rel="self" href="https://example.org/self/1"/>
      <link rel="alternate" type="text/html" href="https://example.org/posts/1"/>
      <updated>2026-02-01T10:00:00Z</updated>
      <summary type="html">&lt;p&gt;Atom &amp;amp; summary&lt;/p&gt;</summary>
    </entry>
    <entry>
      <title>Second Entry</title>
      <link href="https://example.org/posts/2"/>
      <published>2026-02-03T12:30:00Z</published>
      <content>Second content &lt;b&gt;bold&lt;/b&gt;</content>
    </entry>
    <entry>
      <title>Bad Entry</title>
      <link rel="alternate" href="ftp://example.org/file"/>
    </entry>
  </feed>`;
  const items = parseRssOrAtomXml(atom);
  assert.equal(items.length, 2);
  assert.equal(items[0].feedName, "Atom Science Feed");
  assert.equal(items[0].title, "Second Entry");
  assert.equal(items[0].link, "https://example.org/posts/2");
  assert.equal(items[0].summary, "Second content bold");
  assert.ok(items[0].publishedAt.startsWith("2026-02-03"));
  assert.equal(items[1].title, "First Atom Entry");
  assert.equal(items[1].link, "https://example.org/posts/1");
  assert.ok(items[1].summary.includes("Atom & summary"));
  assert.ok(!items.some((item) => item.link.startsWith("ftp:")));
});

check("v2.0 Batch 3 每日外刊 RSS：默认源无付费墙预置、旧内置源自动迁移、持久化、自定义校验与合并去重", () => {
  assert.equal(DEFAULT_RSS_FEEDS.length, 4);
  assert.ok(DEFAULT_RSS_FEEDS.every((feed) => feed.directInCn === true));
  assert.ok(DEFAULT_RSS_FEEDS.every((feed) => /^https?:\/\//.test(feed.url)));
  assert.ok(DEFAULT_RSS_FEEDS.every((feed) => feed.enabled && feed.builtIn));
  assert.ok(!DEFAULT_RSS_FEEDS.some((feed) => feed.id === "phys-org"));
  assert.ok(DEFAULT_RSS_FEEDS.some((feed) => feed.id === "sciencedaily-top"));
  assert.ok(DEFAULT_RSS_FEEDS.some((feed) => feed.id === "aeon-essays" && feed.category === "learning"));
  assert.ok(DEFAULT_RSS_FEEDS.some((feed) => feed.id === "github-blog" && feed.category === "tech"));
  assert.ok(DEFAULT_RSS_FEEDS.some((feed) => feed.id === "arxiv-cs-ai" && feed.category === "tech" && feed.url.includes("export.arxiv.org/api/query")));

  const storeData = new Map();
  const store = {
    getItem: (key) => (storeData.has(key) ? storeData.get(key) : null),
    setItem: (key, value) => storeData.set(key, String(value)),
  };
  const initial = loadRssFeeds(store);
  assert.equal(initial.length, DEFAULT_RSS_FEEDS.length);
  const disabled = initial.map((feed) => (feed.id === "aeon-essays" ? { ...feed, enabled: false } : feed));
  assert.equal(saveRssFeeds(disabled, store), true);
  const loaded = loadRssFeeds(store);
  assert.equal(loaded.find((feed) => feed.id === "aeon-essays").enabled, false);
  assert.ok(store.getItem(RSS_FEEDS_STORAGE_KEY).includes("aeon-essays"));

  // 历史存储自动迁移：移除失效旧 builtIn 源、升级 arXiv 地址并保留用户开关与自定义源
  store.setItem(
    RSS_FEEDS_STORAGE_KEY,
    JSON.stringify([
      { id: "china-daily-world", name: "China Daily", url: "https://www.chinadaily.com.cn/rss/world_rss.xml", category: "news", enabled: true, builtIn: true },
      { id: "voa-learning-english", name: "VOA", url: "https://learningenglish.voanews.com/api/zmgqoe$yyoi", category: "learning", enabled: true, builtIn: true },
      { id: "phys-org", name: "Phys.org", url: "https://phys.org/rss-feed/", category: "news", enabled: true, builtIn: true },
      { id: "arxiv-cs-ai", name: "arXiv", url: "https://export.arxiv.org/rss/cs.AI", category: "tech", enabled: false, builtIn: true },
      { id: "custom-mine", name: "My Feed", url: "https://my.example.org/rss.xml", category: "tech", enabled: true, builtIn: false },
    ]),
  );
  const migrated = loadRssFeeds(store);
  assert.equal(migrated.length, DEFAULT_RSS_FEEDS.length + 1);
  assert.ok(!migrated.some((feed) => feed.id === "china-daily-world" || feed.id === "voa-learning-english" || feed.id === "phys-org"));
  const migratedArxiv = migrated.find((feed) => feed.id === "arxiv-cs-ai");
  assert.ok(migratedArxiv && migratedArxiv.url.includes("export.arxiv.org/api/query") && migratedArxiv.enabled === false);
  assert.ok(migrated.some((feed) => feed.id === "custom-mine"));

  // 历史存储缺少新预置源时自动补齐
  store.setItem(RSS_FEEDS_STORAGE_KEY, JSON.stringify([initial[0]]));
  assert.equal(loadRssFeeds(store).length, DEFAULT_RSS_FEEDS.length);

  const bad = appendCustomRssFeed(initial, "Bad", "javascript:alert(1)");
  assert.ok(bad.error && bad.feeds.length === initial.length);
  const dup = appendCustomRssFeed(initial, "Dup", DEFAULT_RSS_FEEDS[0].url);
  assert.ok(dup.error);
  const added = appendCustomRssFeed(initial, "  ", "https://example.com/feed.xml");
  assert.equal(added.source.name, "example.com");
  assert.equal(added.source.category, "news");
  assert.equal(added.feeds.length, initial.length + 1);
  assert.equal(resetRssFeeds().length, DEFAULT_RSS_FEEDS.length);
  assert.ok(resetRssFeeds().every((feed) => feed.enabled));

  const merged = mergeRssFeedItems([
    {
      items: [
        { title: "A", link: "https://example.com/a", summary: "", publishedAt: "2026-01-01T00:00:00Z", feedName: "F1" },
        { title: "B", link: "https://example.com/b", summary: "", publishedAt: "2026-01-03T00:00:00Z", feedName: "F1" },
      ],
    },
    {
      items: [
        { title: "B dup", link: "https://example.com/b", summary: "", publishedAt: "2026-01-03T00:00:00Z", feedName: "F2" },
        { title: "C", link: "https://example.com/c", summary: "", publishedAt: "2026-01-02T00:00:00Z", feedName: "F2" },
      ],
    },
  ]);
  assert.deepEqual(merged.map((item) => item.title), ["B", "C", "A"]);
});

check("v2.0 RSS 报错文案去课表化 & 英文精读正文清洗去 Markdown 与样板行", () => {
  const err404 = formatRssFetchError(
    new Error("课表网页返回异常状态（HTTP 404），可能需要先在浏览器中登录教务系统"),
    "feed",
  );
  assert.ok(err404.includes("订阅源") && err404.includes("404"));
  assert.ok(!err404.includes("课表") && !err404.includes("教务系统"));

  const errTimeout = formatRssFetchError(new Error("课表网页请求超时（15 秒），请检查网络或稍后重试"), "article");
  assert.ok(errTimeout.includes("文章网页") && errTimeout.includes("超时"));
  assert.ok(!errTimeout.includes("课表"));

  const errSize = formatRssFetchError(new Error("课表网页内容超过 4 MB 上限，请改用 .ics 订阅链接或粘贴课表文本"), "clip");
  assert.ok(errSize.includes("目标网页") && !errSize.includes("课表") && !errSize.includes(".ics"));

  const dirtyMd = [
    "# How AI Agents Work",
    "",
    "December 29, 2026| 10 minutes",
    "",
    "- Share:",
    "Share on X | LinkedIn",
    "",
    "Modern systems rely on [deliberate practice](https://example.com/dp) and **clear feedback**.",
    "",
    "![hero](https://example.com/hero.png)",
    "",
    "- Focus on *weakness* first",
    "- Read `src/main.ts` carefully",
    "",
    "Tags:",
    "",
    "> 原文链接：https://example.com/post",
  ].join("\n");
  const cleaned = cleanMarkdownForIntensiveReading(dirtyMd);
  assert.ok(cleaned.includes("How AI Agents Work"));
  assert.ok(!cleaned.includes("# "));
  assert.ok(!cleaned.includes("December 29, 2026"));
  assert.ok(!cleaned.includes("Share:"));
  assert.ok(!cleaned.includes("Share on X"));
  assert.ok(!cleaned.includes("https://example.com"));
  assert.ok(!cleaned.includes("**"));
  assert.ok(!cleaned.includes("原文链接"));
  assert.ok(!cleaned.includes("Tags:"));
  assert.ok(cleaned.includes("Modern systems rely on deliberate practice and clear feedback."));
  assert.ok(cleaned.includes("Focus on weakness first"));
  assert.ok(cleaned.includes("Read src/main.ts carefully"));
});

// v2.0 Batch 3：5 级查词（local → offline → cache → online → ai）
await checkAsync("v2.0 Batch 3 离线词典查词：offline 命中中文释义与音标，0 联网、不写缓存", async () => {
  const store = vocabFakeStore();
  let onlineCalls = 0;
  let offlineCalls = 0;
  const providers = {
    lookupOfflineDict: async (word) => {
      offlineCalls += 1;
      assert.equal(word, "curiosity");
      return {
        word: "curiosity",
        phonetic: "/ˌkjʊəriˈɒsəti/",
        definition: "n. a strong desire to know\\n",
        translation: "n. 好奇心；求知欲\\n",
        tag: "cet4 zk gk",
      };
    },
    lookupOnline: async () => {
      onlineCalls += 1;
      throw new Error("不应联网");
    },
    listAiProviders: async () => [{ id: "p1", name: "测试模型", isDefault: true }],
    aiChat: async () => {
      throw new Error("不应调用 AI");
    },
  };
  const result = await lookupWord("Curiosity", "Curiosity drives memory.", [], providers, store);
  assert.equal(result.source, "offline");
  assert.equal(result.word, "curiosity");
  assert.equal(result.phonetic, "/ˌkjʊəriˈɒsəti/");
  assert.ok(result.chineseMeaning.includes("好奇心"));
  assert.ok(result.chineseMeaning.includes("求知欲"));
  assert.equal(result.definitions[0].partOfSpeech, "n.");
  assert.ok(result.definitions[0].meanings.some((meaning) => meaning.includes("好奇心")));
  assert.equal(result.examples[0], "Curiosity drives memory.");
  assert.equal(offlineCalls, 1);
  assert.equal(onlineCalls, 0);
  // 离线词典命中不写 localStorage 词典缓存
  assert.equal(store.getItem("noteforge:dict_cache:v1"), null);
});

await checkAsync("v2.0 Batch 3 5 级查词优先级：生词本 > 离线词典 > 缓存 > 在线 > AI 兜底", async () => {
  // 1) local 优先于 offline
  const localCard = vocabCard({ frontMd: "curiosity", backMd: "释义：好奇心\n音标：/curiosity/" });
  let offlineCalled = 0;
  const local = await lookupWord("curiosity", "context", [localCard], {
    lookupOfflineDict: async () => {
      offlineCalled += 1;
      return { word: "curiosity", phonetic: "/x/", definition: "", translation: "n. 离线释义", tag: "" };
    },
    lookupOnline: async () => {
      throw new Error("不应联网");
    },
  }, vocabFakeStore());
  assert.equal(local.source, "local");
  assert.equal(offlineCalled, 0);

  // 2) offline 优先于 cache 与 online
  const store = vocabFakeStore();
  const dictJson = JSON.stringify([
    { word: "resilience", phonetic: "/rɪˈzɪliəns/", meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "the ability to recover" }] }] },
  ]);
  await lookupWord("resilience", "context", [], {
    lookupOnline: async () => dictJson,
  }, store);
  assert.ok(store.getItem("noteforge:dict_cache:v1").includes("resilience"));
  let onlineCalls = 0;
  const offlineWins = await lookupWord("resilience", "Resilience helps learners recover.", [], {
    lookupOfflineDict: async () => ({
      word: "resilience",
      phonetic: "/rɪˈzɪliəns/",
      definition: "n. ability to recover quickly",
      translation: "n. 韧性；恢复力",
      tag: "",
    }),
    lookupOnline: async () => {
      onlineCalls += 1;
      return dictJson;
    },
  }, store);
  assert.equal(offlineWins.source, "offline");
  assert.equal(offlineWins.chineseMeaning, "韧性；恢复力");
  assert.equal(onlineCalls, 0);

  // 3) offline 返回 null / 抛错 → 回退在线词典
  let fallbackOnline = 0;
  const fallback = await lookupWord("serendipity", "context", [], {
    lookupOfflineDict: async () => null,
    lookupOnline: async () => {
      fallbackOnline += 1;
      return JSON.stringify([
        { word: "serendipity", phonetic: "/ˌserənˈdɪpəti/", meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "unexpected good fortune" }] }] },
      ]);
    },
  }, vocabFakeStore());
  assert.equal(fallback.source, "online");
  assert.equal(fallbackOnline, 1);

  let throwOnline = 0;
  const fallbackAfterThrow = await lookupWord("ephemeral", "context", [], {
    lookupOfflineDict: async () => {
      throw new Error("离线词典未导入");
    },
    lookupOnline: async () => {
      throwOnline += 1;
      return JSON.stringify([
        { word: "ephemeral", phonetic: "/ɪˈfemərəl/", definitions: [{ definition: "lasting a very short time" }] },
      ]);
    },
  }, vocabFakeStore());
  assert.equal(fallbackAfterThrow.source, "online");
  assert.equal(throwOnline, 1);

  // 4) AI 兜底仍可用
  const aiFallback = await lookupWord("liminal", "context", [], {
    lookupOfflineDict: async () => null,
    lookupOnline: async () => {
      throw new Error("网络不可用");
    },
    listAiProviders: async () => [{ id: "p1", name: "测试模型", isDefault: true }],
    aiChat: async () => JSON.stringify({ phonetic: "/ˈlɪmɪnl/", partOfSpeech: "adj.", meaning: "阈限的", exampleTranslation: "阈限空间。" }),
  }, vocabFakeStore());
  assert.equal(aiFallback.source, "ai");
  assert.equal(aiFallback.chineseMeaning, "阈限的");

  // 5) offlineEntryToLookupResult 边界
  assert.equal(offlineEntryToLookupResult("x", null), null);
  assert.equal(offlineEntryToLookupResult("x", { word: "x", phonetic: "", definition: "", translation: "", tag: "" }), null);
  const literalNewline = offlineEntryToLookupResult("resilient", {
    word: "resilient",
    phonetic: "/rɪˈzɪliənt/",
    definition: "adj. able to recover\\n",
    translation: "adj. 有韧性的\\n",
    tag: "",
  });
  assert.equal(literalNewline.source, "offline");
  assert.ok(literalNewline.chineseMeaning.includes("有韧性的"));
});

// v2.0 Batch 4：课表作息时间 3 套高校一键模板
check("v2.0 Batch 4 课表作息预设：3 套高校模板结构完整、12 节且起止时间严格递增", () => {
  assert.equal(PERIOD_PRESETS.length, 3);
  assert.deepEqual(
    PERIOD_PRESETS.map((p) => p.id),
    ["standard_45", "long_50", "late_830"],
  );
  for (const preset of PERIOD_PRESETS) {
    assert.equal(preset.periods.length, 12);
    assert.equal(isValidPeriodSequence(preset.periods), true);
    for (let i = 0; i < preset.periods.length; i += 1) {
      const p = preset.periods[i];
      assert.equal(p.index, i + 1);
      assert.ok(/^\d{2}:\d{2}$/.test(p.start) && /^\d{2}:\d{2}$/.test(p.end));
      const start = hhmmToMinutes(p.start);
      const end = hhmmToMinutes(p.end);
      assert.ok(end > start, `${preset.id} #${i + 1} 应满足 end > start`);
      if (i > 0) {
        const prev = preset.periods[i - 1];
        assert.ok(start >= hhmmToMinutes(prev.end), `${preset.id} #${i + 1} 不应与前节重叠`);
      }
    }
  }
  const standard = PERIOD_PRESETS.find((p) => p.id === "standard_45");
  const long50 = PERIOD_PRESETS.find((p) => p.id === "long_50");
  const late830 = PERIOD_PRESETS.find((p) => p.id === "late_830");
  assert.equal(standard.periods[0].start, "08:00");
  assert.equal(standard.periods[4].start, "14:00");
  assert.equal(standard.periods[8].start, "19:00");
  assert.equal(hhmmToMinutes(long50.periods[0].end) - hhmmToMinutes(long50.periods[0].start), 50);
  assert.equal(long50.periods[0].start, "08:00");
  assert.equal(long50.periods[4].start, "14:00");
  assert.equal(long50.periods[8].start, "18:30");
  assert.equal(late830.periods[0].start, "08:30");
  assert.equal(late830.periods[4].start, "14:00");
  assert.equal(late830.periods[8].start, "19:00");

  // applyPeriodPreset：按 id 返回可独立修改的 12 节副本；未知 id 回退标准 45 分钟
  const applied = applyPeriodPreset("long_50");
  assert.equal(applied.length, 12);
  assert.equal(applied[0].start, "08:00");
  assert.equal(applied[0].end, "08:50");
  applied[0].end = "23:59";
  assert.equal(applyPeriodPreset("long_50")[0].end, "08:50");
  assert.deepEqual(applyPeriodPreset("unknown"), applyPeriodPreset("standard_45"));
});

// v2.0 Batch 4：空库首屏「10 秒一键开局」场景模板
check("v2.0 Batch 4 一键开局模板：空库全建、已有同名跳过、忽略大小写与空白", () => {
  assert.equal(STARTER_PROFILES.length, 3);
  const byId = Object.fromEntries(STARTER_PROFILES.map((p) => [p.id, p]));
  assert.deepEqual(byId.undergrad.courseNames, ["高等数学", "线性代数", "大学英语", "专业核心课"]);
  assert.deepEqual(byId.kaoyan.courseNames, ["考研数学", "考研英语", "考研政治", "专业课"]);
  assert.deepEqual(byId.research.courseNames, ["英文论文精读", "编程与算法", "读书与通识"]);

  // 空库全建
  assert.deepEqual(planStarterCourses("undergrad", []), [
    "高等数学",
    "线性代数",
    "大学英语",
    "专业核心课",
  ]);
  assert.deepEqual(planStarterCourses("kaoyan", null), [
    "考研数学",
    "考研英语",
    "考研政治",
    "专业课",
  ]);
  // 已有同名跳过
  assert.deepEqual(
    planStarterCourses("undergrad", [{ name: "高等数学" }, { name: "大学英语" }]),
    ["线性代数", "专业核心课"],
  );
  // 全部已存在 → 不建任何课程
  assert.deepEqual(
    planStarterCourses("research", [
      { name: "英文论文精读" },
      { name: "编程与算法" },
      { name: "读书与通识" },
    ]),
    [],
  );
  // 忽略空白差异（含中文词间空格）
  assert.deepEqual(
    planStarterCourses("undergrad", [
      { name: "  高等 数学  " },
      " 大学英语 ",
      { name: "线性 代数" },
    ]),
    ["专业核心课"],
  );
  // 去重键忽略大小写和全部空白
  assert.equal(normalizeStarterCourseKey("  Linear  ALGEBRA \t"), "linearalgebra");
  assert.equal(
    normalizeStarterCourseKey("  COMPUTER   vision "),
    normalizeStarterCourseKey("computer vision"),
  );
  // 未知场景返回空数组
  assert.deepEqual(planStarterCourses("unknown", []), []);
});

  // ---- v2.1 Batch 1：布局模式纯函数（平板横屏常驻侧栏 / 矮屏横版紧凑阈值） ----
  check("v2.1 B1 shouldOverlaySidebar：手机 / 平板竖屏抽屉，平板横屏与桌面宽屏常驻左课程栏", () => {
    // 手机（触屏 / 非触屏都 < 1024）
    assert.equal(shouldOverlaySidebar(390, 844, true), true);
    assert.equal(shouldOverlaySidebar(390, 844, false), true);
    // 平板竖屏 826×1238（约 2064×3096 @400dpi）：触屏仍用浮层抽屉
    assert.equal(shouldOverlaySidebar(826, 1238, true), true);
    // 平板横屏 1024×768 / 1238×826 / 1280×800：触屏也启用常驻侧栏
    assert.equal(shouldOverlaySidebar(1024, 768, true), false);
    assert.equal(shouldOverlaySidebar(1238, 826, true), false);
    assert.equal(shouldOverlaySidebar(1280, 800, true), false);
    // 桌面宽屏（非触屏）：≥1024 一律常驻
    assert.equal(shouldOverlaySidebar(1024, 768, false), false);
    assert.equal(shouldOverlaySidebar(1440, 900, false), false);
    assert.equal(shouldOverlaySidebar(1920, 1080, false), false);
    // 窄桌面窗口 / 1023 边界：仍为抽屉
    assert.equal(shouldOverlaySidebar(900, 700, false), true);
    assert.equal(shouldOverlaySidebar(1023, 1024, true), true);
    // 正方形触屏视口（width === height）按横屏处理 → 常驻
    assert.equal(shouldOverlaySidebar(1024, 1024, true), false);
    // 高度缺失 / 非法时，触屏宽屏不误判为竖屏
    assert.equal(shouldOverlaySidebar(1238, 0, true), false);
    assert.equal(shouldOverlaySidebar(1238, Number.NaN, true), false);
  });

  check("v2.1 B1 isCompactLandscapeHeight：仅命中 width≥1024 且 0<height≤900 的矮屏横版", () => {
    assert.equal(isCompactLandscapeHeight(1024, 768), true);
    assert.equal(isCompactLandscapeHeight(1238, 826), true);
    assert.equal(isCompactLandscapeHeight(1280, 800), true);
    assert.equal(isCompactLandscapeHeight(1024, 900), true);
    assert.equal(isCompactLandscapeHeight(1440, 900), true);
    assert.equal(isCompactLandscapeHeight(1024, 901), false);
    assert.equal(isCompactLandscapeHeight(1920, 1080), false);
    assert.equal(isCompactLandscapeHeight(826, 1238), false);
    assert.equal(isCompactLandscapeHeight(768, 1024), false);
    assert.equal(isCompactLandscapeHeight(1023, 700), false);
    assert.equal(isCompactLandscapeHeight(1238, 0), false);
    assert.equal(isCompactLandscapeHeight(1238, -10), false);
    assert.equal(isCompactLandscapeHeight(Number.NaN, 800), false);
    assert.equal(isCompactLandscapeHeight(1238, Number.NaN), false);
  });

  check("错题卡联动：原笔记勘误检测关联闪卡、保留原正面与 FSRS 进度摘要", () => {
    const cards = [
      { id: "c-a", noteId: "n-err", frontMd: "自定义提问正面", backMd: "旧答案：2/5", state: 2, reps: 4, lapses: 1, stability: 3.24 },
      { id: "c-b", noteId: "n-err", frontMd: "  ", backMd: "新答案：2/3", state: 0, reps: 0, lapses: 0, stability: 0 },
      { id: "c-c", noteId: "n-other", frontMd: "其他笔记卡", backMd: "其他", state: 2, reps: 1, lapses: 0, stability: 1.5 },
    ];
    const linked = findLinkedFlashcards("n-err", cards);
    assert.deepEqual(linked.map((c) => c.id), ["c-a", "c-b"]);
    assert.equal(hasNoteContentChanged({ title: "错题1", contentMd: "旧答案" }, { title: "错题1", contentMd: "  旧答案 \r\n" }), false);
    assert.equal(hasNoteContentChanged({ title: "错题1", contentMd: "旧答案" }, { title: "错题1", contentMd: "新答案：2/3" }), true);
    assert.equal(hasNoteContentChanged(null, { title: "错题1", contentMd: "新答案" }), false);

    const drafts = buildLinkedCardSyncDrafts(
      { title: "错题1（勘误）", contentMd: "![图](noteforge-clip://a.png)\n新答案：2/3" },
      linked,
    );
    assert.equal(drafts.length, 2);
    // 默认保留用户原正面、仅替换清洗后的背面，且因背面有差异默认勾选
    assert.equal(drafts[0].frontMd, "自定义提问正面");
    assert.equal(drafts[0].backMd, "新答案：2/3");
    assert.equal(drafts[0].changed, true);
    assert.equal(drafts[0].checked, true);
    assert.equal(drafts[0].progressLabel, "已复习 4 次 · 遗忘 1 次 · 稳定性 3.2 天");
    // 原正面为空时回填笔记标题，并提示新卡状态
    assert.equal(drafts[1].frontMd, "错题1（勘误）");
    assert.equal(drafts[1].progressLabel, "新卡 · 尚未复习");
  });

  check("v2.2 「今日下节课 / 课表上课」回到上次阅读教材：按课程记忆、容错与清除", () => {
    const store = new Map();
    const prev = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    };
    try {
      rememberLastReadDoc("c1", "d9a");
      rememberLastReadDoc("c2", "d9b");
      assert.equal(loadLastReadDocId("c1"), "d9a");
      assert.equal(loadLastReadDocId("c2"), "d9b");
      // 同课程再打开另一本：覆盖为最新
      rememberLastReadDoc("c1", "d10");
      assert.equal(loadLastReadDocId("c1"), "d10");
      // 缺参数 / 空值不写入
      rememberLastReadDoc("c3", "");
      rememberLastReadDoc(null, "d11");
      assert.equal(loadLastReadDocId("c3"), null);
      assert.equal(loadLastReadDocId(null), null);
      // 空白串视为没有记录（旧数据 / 手工写入畸形值）
      store.set(lastReadDocKey("c4"), "   ");
      assert.equal(loadLastReadDocId("c4"), null);
      forgetLastReadDoc("c1");
      assert.equal(loadLastReadDocId("c1"), null);
    } finally {
      if (prev === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = prev;
    }
  });

  check("v2.2 闪卡「薄弱标签 Top3」：难度 + 逾期 + 遗忘聚合，单词本标签不混入", () => {
    const now = Date.parse("2026-12-31T12:00:00Z");
    const day = 24 * 60 * 60 * 1000;
    const iso = (offsetDays) => new Date(now + offsetDays * day).toISOString();
    const cards = [
      // 线性代数：难度高 + 逾期 40 天（封顶 30）+ 遗忘 2 次 → 分数最高
      { tags: ["线代", "矩阵"], difficulty: 9, due: iso(-40), lapses: 2 },
      // 线代第二张：普通难度但很逾期
      { tags: ["线代"], difficulty: 6, due: iso(-20) },
      // 概率论：新卡、未到期
      { tags: ["概率"], difficulty: 4, due: iso(5) },
      // 高数：中等难度、刚逾期
      { tags: ["高数"], difficulty: 7, due: iso(-1) },
      // 单词本标签必须被排除（几万张卡会淹没学科闪卡）
      { tags: ["vocab", "线代"], difficulty: 10, due: iso(-30), lapses: 5 },
    ];
    const ranked = rankWeakTags(cards, { now });
    assert.equal(ranked.length, WEAK_TAG_LIMIT);
    // 同一张卡上的多个标签都算：难度最高的那张同时把「线代」「矩阵」顶上去
    assert.deepEqual(ranked.map((item) => item.tag), ["线代", "矩阵", "高数"]);
    assert.equal(ranked[0].cardCount, 2);
    assert.equal(ranked[0].overdueCount, 2);
    assert.equal(ranked[1].cardCount, 1);
    assert.equal(ranked[2].overdueCount, 1);
    // 单词本标签 score 再高也不进榜（卡 5 的 vocab 被排除）
    assert.equal(ranked.some((item) => item.tag === "vocab"), false);
    // 上限可调，0 直接返回空数组
    assert.equal(rankWeakTags(cards, { now, limit: 1 }).length, 1);
    assert.deepEqual(rankWeakTags(cards, { now, limit: 0 }), []);
    // 无标签 / 空标签不参与排序，也不产生 "#" 空 chip
    assert.deepEqual(rankWeakTags([{ tags: [], difficulty: 10 }, { tags: ["  "], difficulty: 10 }], { now }), []);
    // chip 过滤用的标签比较忽略首尾空白
    assert.equal(cardHasTag({ tags: [" 线代 "] }, "线代"), true);
    assert.equal(cardHasTag({ tags: ["线代"] }, "概率"), false);
    assert.equal(cardHasTag({}, "线代"), false);
  });
}
