import { pureEnv } from "./env.mjs";

export async function runV13V15() {
  const { VOCAB_NOW, vocabIso, DAY, vocabCard, vocabFakeStore, assert, readFileSync, existsSync, stripTypeScriptTypes, buildPreviewMarkdown, previewMarkdown, unescapeMarkdownInline, RICH_TEXT_INLINE_TOKENS, checks, check, checkAsync, aiAnswerNoteTitle, distillAiFlashcardAnswer, isLocalModelEndpoint, sanitizePdfText, cleanTextForSpeech, isTtsAvailable, normalizeSpeechLang, pickVoice, resolveSpeechLang, speakText, splitSpeechChunks, stopSpeaking, daysUntilDue, describeDeadline, formatDeadlineDate, localDateKey, sortDeadlines, FOCUS_ACTIVE_TIMER_STORAGE_KEY, FOCUS_SESSION_MAX_RECORDS, FOCUS_SESSIONS_STORAGE_KEY, POMODORO_PRESET_MINUTES, appendFocusSession, buildFocusRecord, buildTodayActionItems, computeFocusSummary, focusElapsedSec, focusRemainingSec, formatFocusClock, formatFocusDuration, idleFocusTimer, isPomodoroComplete, loadFocusActiveTimer, loadFocusSessions, normalizeFocusActiveTimer, saveFocusActiveTimer, saveFocusSessions, dismissReminderForDay, normalizeReminderSettings, normalizeReminderTime, shouldShowReminder, buildMistakeNoteDraft, filterMistakeNotes, mistakeMastery, mistakeReasonOf, mistakeReasonTag, splitMistakeContent, splitMistakeTags, toggleMistakeReason, DEFAULT_WEB_BOOKMARKS, WEB_CATEGORY_META, WEB_HUB_STORAGE_KEY, deleteWebBookmark, filterWebBookmarks, loadWebBookmarks, normalizeWebUrl, parseWebCapturePayload, resetDefaultBookmarks, saveWebBookmarks, upsertWebBookmark, extractReadableMarkdownFromHtml, LAST_AUTO_WEEK_STORAGE_KEY, LATEST_DIGEST_STORAGE_KEY, WEEKLY_AUTO_REFRESH_STORAGE_KEY, buildExamSprintPrompt, buildLearningDigest, buildWeeklyReportPrompt, generateLocalExamSprintPlan, generateLocalWeeklyReport, getLastAutoWeekKey, isWeeklyAutoRefreshEnabled, loadLatestDigest, saveLatestDigest, setLastAutoWeekKey, setWeeklyAutoRefreshEnabled, shouldAutoRefreshWeeklyDigest, weekKeyOf, cleanDraftBody, draftFlashcardFromExcerpt, draftFlashcardFromNote, firstSentence, normalizeThemeMode, resolveThemeMode, installPdfRuntimePolyfills, backHandlerCount, pushBackHandler, resetBackHandlers, runBackHandlers, DEFAULT_PERIODS, PERIOD_PRESETS, applyPeriodPreset, createDefaultTimetableConfig, exportTimetableToIcs, getCurrentSemesterWeek, getNextClassToday, getTodaySlots, hhmmToMinutes, isSlotActiveInWeek, isValidPeriodSequence, minutesToHhmm, normalizeHhmm, normalizePeriods, parseAiTimetableJson, parseHtmlTimetable, parseIcsTimetable, parseWakeUpOrCsvTimetable, computeStudyStats, buildMcpHttpBlocks, countOpenHarnessTasks, describeHarnessCompletion, harnessTaskSignature, parseDocWikilink, KNOWLEDGE_MASTERY_META, buildCourseKnowledgeGraph, buildFeynmanSeedFromNode, extractWikilinks, filterKnowledgeNodes, layoutKnowledgeGraph, FEYNMAN_HISTORY_LIMIT, FEYNMAN_HISTORY_STORAGE_KEY, FEYNMAN_MODE_META, appendFeynmanHistory, buildFeynmanReviewNote, buildFeynmanSystemPrompt, buildFeynmanTopicContext, buildFreeWebFeynmanPrompt, loadFeynmanHistory, normalizeFeynmanHistory, parseFeynmanGapsFromReply, pickCourseWeakTopics, saveFeynmanHistory, argbIntToCssColor, mapContinuousNativeInkToPages, mapScratchNativeInkToPage, parseNativeInkPayload, collectHandwritingPages, isAndroidPenOnlyEnv, isSelectableTextDocument, pdfjsAssetPaths, pdfjsDocumentOptions, isLegacyHarnessCaptureText, LEGACY_HARNESS_CAPTION_PREFIX, NOTE_TEMPLATES, getNoteTemplate, DOUBLE_CONFIRM_WINDOW_MS, nextConfirmState, FONT_SCALE_OPTIONS, FONT_SCALE_STORAGE_KEY, applyFontScale, normalizeFontScale, readFontScale, saveFontScale, ONBOARDING_STEPS, ONBOARDING_STORAGE_KEY, clampOnboardingStep, isOnboardingDone, markOnboardingDone, resetOnboarding, IGNORED_UPDATE_KEY, RELEASES_PAGE_URL, clearIgnoredUpdateVersion, describeUpdateResult, formatReleaseDate, formatReleaseNotes, hasInstallerAsset, ignoreUpdateVersion, isUpdateIgnored, normalizeVersionLabel, readIgnoredUpdateVersion, resolveDownloadUrl, VOCAB_IMPORT_LIMIT, articleCandidateToEntry, buildPastedVocabPreview, buildVocabPreview, describeVocabFormat, describeVocabPreview, extractArticleVocab, hasVocabTag, normalizeVocabWord, splitDelimitedRows, vocabDraft, vocabKeyFromFront, DEFAULT_VOCAB_DAILY_GOAL, MAX_VOCAB_DAILY_GOAL, MIN_VOCAB_DAILY_GOAL, VOCAB_DAILY_GOAL_STORAGE_KEY, VOCAB_TAG, buildVocabCloze, buildVocabQueue, checkSpelling, clampVocabDailyGoal, computeVocabToday, filterVocabCards, vocabHasVocabTag, isSpellingCorrect, isVocabCard, maskVocabWord, maskWordInSentence, normalizeSpellingAnswer, parseVocabCard, parseVocabEntry, readVocabDailyGoal, saveVocabDailyGoal, serializeVocabEntry, spellingHint, validateVocabEntry, vocabDocLink, vocabTags, DICT_CACHE_KEY, WORD_ENCOUNTERS_STORAGE_KEY, WRITING_LEVELS, buildWritingCorrectionPrompt, extractCorrectionPhrases, findLocalVocabCard, getHighFreqWords, getWordEncounter, isSingleEnglishWord, looksEnglishText, lookupWord, lookupWordWithAiContext, offlineEntryToLookupResult, parseAiWordJson, parseDictionaryApiJson, recordWordEncounter, splitArticleSentences, tokenizeArticleParagraphs, translateWithAi, buildVocabLookupIndex, vocabIndexMatches, wordMatchesVocab, PDF_READING_MAX_PAGES, parsePageRange, reconstructPdfPageText, shouldFallbackToOcr, DEFAULT_RSS_FEEDS, RSS_FEEDS_STORAGE_KEY, RSS_MAX_ITEMS_PER_FEED, appendCustomRssFeed, loadRssFeeds, mergeRssFeedItems, parseRssOrAtomXml, resetRssFeeds, saveRssFeeds, STARTER_PROFILES, normalizeStarterCourseKey, planStarterCourses } = pureEnv;
// v1.5 英文精读：查词回退 / 文章切分 / 翻译（src/lib/wordLookup.ts）
// ---------------------------------------------------------------------------

check("v1.5 英文精读：文章切分为段落 + 可点击单词 token，保留标点与句子边界", () => {
  const text = "Deliberate practice matters.\n\nCuriosity drives memory! Is it enough?";
  const paragraphs = tokenizeArticleParagraphs(text);
  assert.equal(paragraphs.length, 2);
  assert.equal(paragraphs[0].tokens.map((t) => t.text).join(""), paragraphs[0].text);
  assert.equal(paragraphs[1].tokens.map((t) => t.text).join(""), paragraphs[1].text);
  const words = paragraphs[0].tokens.filter((t) => t.type === "word");
  assert.deepEqual(words.map((w) => w.word), ["deliberate", "practice", "matters"]);
  assert.equal(words[0].sentence, "Deliberate practice matters.");
  const words2 = paragraphs[1].tokens.filter((t) => t.type === "word");
  assert.deepEqual(words2.map((w) => w.word), ["curiosity", "drives", "memory", "is", "it", "enough"]);
  assert.equal(words2[2].sentence, "Curiosity drives memory!");
  assert.equal(words2[3].sentence, "Is it enough?");
  assert.deepEqual(tokenizeArticleParagraphs("   \n\n  "), []);
});

check("v1.5 英文精读：词形匹配忽略大小写与简单词形，单英文词/英文段落判定", () => {
  assert.equal(wordMatchesVocab("deliberate", "Deliberate"), true);
  assert.equal(wordMatchesVocab("practice", "practices"), true);
  assert.equal(wordMatchesVocab("practice", "practiced"), true);
  assert.equal(wordMatchesVocab("study", "studies"), true);
  assert.equal(wordMatchesVocab("curiosity", "cat"), false);
  assert.equal(wordMatchesVocab("memory", "memorize"), false);
  assert.equal(isSingleEnglishWord("resilience"), true);
  assert.equal(isSingleEnglishWord("well-being"), true);
  assert.equal(isSingleEnglishWord("two words"), false);
  assert.equal(isSingleEnglishWord("高等数学"), false);
  assert.equal(looksEnglishText("This is a complete English sentence."), true);
  assert.equal(looksEnglishText("这是一段中文"), false);
  assert.equal(looksEnglishText("English 中文中文"), false);
});

check("v2.4 英文精读词形索引：高亮判定与逐词 wordMatchesVocab 完全一致，空索引/空词安全", () => {
  const vocab = ["deliberate", "practice", "study", "memory", "run", "creation", "abandon"];
  const index = buildVocabLookupIndex(vocab);
  const tokens = [
    "Deliberate",
    "practices",
    "practiced",
    "studies",
    "study",
    "studied",
    "running",
    "runner",
    "runners",
    "creation",
    "create",
    "abandoned",
    "curiosity",
    "cat",
    "memorize",
    "",
    "  ",
  ];
  for (const token of tokens) {
    assert.equal(
      vocabIndexMatches(index, token),
      vocab.some((word) => wordMatchesVocab(word, token)),
      `token=${token}`,
    );
  }
  assert.equal(vocabIndexMatches(index, "abandoned"), true);
  assert.equal(vocabIndexMatches(index, "runner"), true);
  assert.equal(vocabIndexMatches(index, "runners"), false);
  assert.equal(vocabIndexMatches(index, "curiosity"), false);
  const empty = buildVocabLookupIndex([]);
  assert.equal(empty.bases.size, 0);
  assert.equal(empty.forms.size, 0);
  assert.equal(empty.stems.size, 0);
  assert.equal(vocabIndexMatches(empty, "abandon"), false);
  assert.equal(vocabIndexMatches(buildVocabLookupIndex(["", "   ", "123"]), "word"), false);
});

check("v2.4 英文精读本地生词本查词索引：findLocalVocabCard 结果与逐卡扫描完全一致（顺序 / 跳过非单词卡 / 跳过无释义无音标卡）", () => {
  const cards = [
    vocabCard({ id: "c1", frontMd: "abandon", backMd: "释义：放弃；抛弃", tags: [VOCAB_TAG] }),
    vocabCard({ id: "c2", frontMd: "study", backMd: "释义：学习", tags: [VOCAB_TAG] }),
    vocabCard({ id: "c3", frontMd: "studied", backMd: "释义：研究（过去式）", tags: [VOCAB_TAG] }),
    vocabCard({ id: "c4", frontMd: "practice", backMd: "", tags: [VOCAB_TAG] }),
    vocabCard({ id: "c5", frontMd: "practices", backMd: "释义：练习", tags: [VOCAB_TAG] }),
    { ...vocabCard({ id: "c6", frontMd: "curiosity", backMd: "释义：好奇心" }), tags: ["CET6"] },
    vocabCard({ id: "c7", frontMd: "run", backMd: "释义：跑", tags: [VOCAB_TAG] }),
  ];
  const brute = (word) => {
    for (const card of cards) {
      if (!isVocabCard(card)) continue;
      const entry = parseVocabEntry(card.frontMd, card.backMd);
      const cardWord = entry.word || card.frontMd;
      if (!wordMatchesVocab(cardWord, word)) continue;
      const meanings = entry.meanings.filter(Boolean);
      const result = {
        word: cardWord,
        phonetic: entry.phonetic,
        chineseMeaning: meanings.join("；"),
      };
      if (!result.chineseMeaning && !result.phonetic) continue;
      return result;
    }
    return null;
  };
  const words = ["abandon", "abandoned", "studies", "study", "studied", "practices", "practiced", "practice", "curiosity", "runner", "runners", "running", "cat", "", "  "];
  for (const word of words) {
    const fast = findLocalVocabCard(word, cards);
    const slow = brute(word);
    assert.equal(Boolean(fast), Boolean(slow), `hit word=${word}`);
    if (fast && slow) {
      assert.equal(fast.word, slow.word, `word word=${word}`);
      assert.equal(fast.chineseMeaning, slow.chineseMeaning, `meaning word=${word}`);
      assert.equal(fast.phonetic, slow.phonetic, `phonetic word=${word}`);
      assert.equal(fast.source, "local");
    }
  }
  // 原卡片顺序优先：studies 同时命中 study（词干）与 studied（屈折）时返回排前的 study；practice 无释义被跳过，回退到 practices。
  assert.equal(findLocalVocabCard("studies", cards)?.word, "study");
  assert.equal(findLocalVocabCard("practiced", cards)?.word, "practices");
  // 同数组引用命中弱引用缓存；6 张有效单词卡入索引，非单词卡不入索引。
  const index = pureEnv.getVocabCardIndex(cards);
  assert.equal(pureEnv.getVocabCardIndex(cards), index);
  assert.equal(index.cards.length, 6);
  assert.equal(pureEnv.buildVocabCardIndex(cards).cards.length, 6);
});

check("v1.5 英文精读：解析 Free Dictionary API JSON 与 AI 语境 JSON", () => {
  const raw = JSON.stringify([
    {
      word: "curiosity",
      phonetic: "/ˌkjʊəriˈɒsəti/",
      meanings: [
        {
          partOfSpeech: "noun",
          definitions: [
            { definition: "a strong desire to know or learn something", example: "Her curiosity led her to ask questions." },
            { definition: "an unusual or interesting object" },
          ],
        },
      ],
    },
  ]);
  const parsed = parseDictionaryApiJson(raw);
  assert.equal(parsed.phonetic, "/ˌkjʊəriˈɒsəti/");
  assert.equal(parsed.definitions[0].partOfSpeech, "noun");
  assert.equal(parsed.definitions[0].meanings.length, 2);
  assert.ok(parsed.englishMeaning.includes("strong desire"));
  assert.equal(parsed.chineseMeaning, "");
  assert.equal(parsed.examples[0], "Her curiosity led her to ask questions.");
  const zh = parseDictionaryApiJson(JSON.stringify([{ meanings: [{ partOfSpeech: "n.", definitions: [{ definition: "好奇心" }] }] }]));
  assert.equal(zh.chineseMeaning, "好奇心");
  assert.equal(parseDictionaryApiJson("not json"), null);
  assert.equal(parseDictionaryApiJson("[]"), null);

  const ai = parseAiWordJson('```json\n{"phonetic":"/ˈkjʊəriəsəti/","partOfSpeech":"n.","meaning":"好奇心","exampleTranslation":"好奇心是记忆的引擎。"}\n```');
  assert.equal(ai.phonetic, "/ˈkjʊəriəsəti/");
  assert.equal(ai.partOfSpeech, "n.");
  assert.equal(ai.meaning, "好奇心");
  assert.equal(ai.exampleTranslation, "好奇心是记忆的引擎。");
  assert.equal(parseAiWordJson("纯文本释义").meaning, "纯文本释义");
});

// ---------------------------------------------------------------------------
// v1.3 首页学习驾驶舱：专注计时记录 / 周统计 / 今日行动流
// ---------------------------------------------------------------------------

function focusRecord(overrides = {}) {
  const base = {
    id: "focus-1",
    courseId: "c1",
    courseName: "高等数学",
    mode: "pomodoro",
    durationSec: 1500,
    startedAt: new Date(2026, 11, 29, 8, 35, 0).toISOString(),
    endedAt: new Date(2026, 11, 29, 9, 0, 0).toISOString(),
  };
  return { ...base, ...overrides };
}

function actionSlot(overrides = {}) {
  return {
    startTime: "10:00",
    endTime: "10:45",
    status: "ongoing",
    ...overrides,
    slot: {
      id: "s1",
      courseName: "高等数学",
      courseId: "c1",
      weekday: 2,
      startPeriod: 3,
      endPeriod: 4,
      startWeek: 1,
      endWeek: 18,
      weekType: "all",
      location: "教一-101",
      teacher: "张老师",
      color: "#3d5d82",
      ...(overrides.slot || {}),
    },
  };
}

check("v1.3 专注统计：今日 / 本周分钟数、连续天数与按课程周排行", () => {
  const now = new Date(2026, 11, 29, 10, 0, 0); // 周二，本周一为 12-28
  const records = [
    focusRecord({ id: "r1", endedAt: new Date(2026, 11, 29, 9, 0, 0).toISOString(), durationSec: 1500 }),
    focusRecord({ id: "r2", courseId: "c2", courseName: "数据结构", endedAt: new Date(2026, 11, 29, 8, 0, 0).toISOString(), durationSec: 900 }),
    focusRecord({ id: "r3", endedAt: new Date(2026, 11, 28, 20, 0, 0).toISOString(), durationSec: 1800 }),
    // 上周日 / 周六：不计入本周，但用于连续专注天数
    focusRecord({ id: "r4", endedAt: new Date(2026, 11, 27, 20, 0, 0).toISOString(), durationSec: 600 }),
    focusRecord({ id: "r5", courseId: "c2", courseName: "数据结构", endedAt: new Date(2026, 11, 26, 20, 0, 0).toISOString(), durationSec: 1200 }),
  ];
  const summary = computeFocusSummary(records, now);
  assert.equal(summary.todaySec, 2400);
  assert.equal(summary.todayMinutes, 40);
  assert.equal(summary.weekSec, 4200);
  assert.equal(summary.weekMinutes, 70);
  assert.equal(summary.streakDays, 4);
  assert.deepEqual(
    summary.courses.map((c) => [c.courseName, c.durationSec, c.minutes]),
    [
      ["高等数学", 3300, 55],
      ["数据结构", 900, 15],
    ],
  );

  // 今天还没开始专注：连续天数仍从昨天延续，今日为 0
  const nextDay = computeFocusSummary(records, new Date(2026, 11, 30, 10, 0, 0));
  assert.equal(nextDay.todaySec, 0);
  assert.equal(nextDay.streakDays, 4);
  assert.equal(nextDay.weekSec, 4200);

  // 断签后连续天数为 0；0 秒与损坏记录不计入
  const broken = computeFocusSummary(
    [
      focusRecord({ id: "old", endedAt: new Date(2026, 11, 20, 9, 0, 0).toISOString() }),
      focusRecord({ id: "zero", endedAt: new Date(2026, 11, 29, 9, 0, 0).toISOString(), durationSec: 0 }),
      focusRecord({ id: "bad", endedAt: "not-a-date" }),
    ],
    now,
  );
  assert.equal(broken.todaySec, 0);
  assert.equal(broken.weekSec, 0);
  assert.equal(broken.streakDays, 0);
  assert.equal(broken.courses.length, 0);
});

check("v1.3 专注计时格式化：MM:SS 与 Xh Ym 展示", () => {
  assert.equal(formatFocusClock(0), "00:00");
  assert.equal(formatFocusClock(65), "01:05");
  assert.equal(formatFocusClock(3600), "60:00");
  assert.equal(formatFocusClock(-5), "00:00");
  assert.equal(formatFocusDuration(0), "0m");
  assert.equal(formatFocusDuration(59), "0m");
  assert.equal(formatFocusDuration(65), "1m");
  assert.equal(formatFocusDuration(3600), "1h 0m");
  assert.equal(formatFocusDuration(5400), "1h 30m");
});

check("v1.3 专注记录持久化：localStorage 键名、容错解析与最近 500 条上限", () => {
  const store = vocabFakeStore();
  const many = Array.from({ length: FOCUS_SESSION_MAX_RECORDS + 5 }, (_, i) =>
    focusRecord({
      id: `r-${i}`,
      startedAt: new Date(2026, 11, 29, 8, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 29, 8, 25, 0).toISOString(),
    }),
  );
  const saved = saveFocusSessions(many, store);
  assert.equal(saved.length, FOCUS_SESSION_MAX_RECORDS);
  const raw = store.getItem(FOCUS_SESSIONS_STORAGE_KEY);
  assert.ok(raw && JSON.parse(raw).length === FOCUS_SESSION_MAX_RECORDS);
  const loaded = loadFocusSessions(store);
  assert.equal(loaded.length, FOCUS_SESSION_MAX_RECORDS);
  assert.equal(loaded[0].id, "r-5");
  assert.equal(loaded[loaded.length - 1].id, `r-${FOCUS_SESSION_MAX_RECORDS + 4}`);

  const appended = appendFocusSession(loaded, focusRecord({ id: "r-new" }));
  assert.equal(appended.length, FOCUS_SESSION_MAX_RECORDS);
  assert.equal(appended[appended.length - 1].id, "r-new");
  assert.equal(appended[0].id, "r-6");

  const malformed = vocabFakeStore();
  malformed.setItem(FOCUS_SESSIONS_STORAGE_KEY, "{not json");
  assert.deepEqual(loadFocusSessions(malformed), []);
  malformed.setItem(
    FOCUS_SESSIONS_STORAGE_KEY,
    JSON.stringify([{ id: "ok", mode: "stopwatch", durationSec: 120, startedAt: "2026-12-29T08:00:00.000Z", endedAt: "2026-12-29T08:02:00.000Z", courseId: null, courseName: "" }, { id: "bad", mode: "x" }]),
  );
  const normalized = loadFocusSessions(malformed);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].courseName, "自由专注");
});

check("v1.3 专注计时状态锁：运行中计时器可序列化续走、暂停累计、番茄钟到点判定", () => {
  assert.deepEqual(POMODORO_PRESET_MINUTES, [25, 45, 60]);
  const idle = idleFocusTimer();
  assert.equal(idle.status, "idle");
  assert.equal(idle.mode, "pomodoro");
  assert.equal(idle.accumulatedSec, 0);
  assert.equal(focusElapsedSec(idle, 5000), 0);

  // 运行中：按真实时间差计算，暂停后冻结在已累计秒数
  const running = {
    ...idle,
    status: "running",
    courseId: "c1",
    courseName: "高等数学",
    pomodoroMinutes: 25,
    accumulatedSec: 30,
    runStartedAt: 1_000_000,
  };
  assert.equal(focusElapsedSec(running, 1_000_000 + 45_999), 75);
  assert.equal(focusRemainingSec(running, 1_000_000 + 45_000), 1500 - 75);
  assert.equal(isPomodoroComplete(running, 1_000_000 + 45_000), false);
  assert.equal(isPomodoroComplete(running, 1_000_000 + 1500 * 1000), true);
  const paused = { ...running, status: "paused", accumulatedSec: 75, runStartedAt: null };
  assert.equal(focusElapsedSec(paused, 9_999_999), 75);
  assert.equal(isPomodoroComplete(paused, 9_999_999), false);

  // 正计时不会"到点"
  const stopwatch = { ...running, mode: "stopwatch" };
  assert.equal(isPomodoroComplete(stopwatch, 1_000_000 + 9999 * 1000), false);
  assert.equal(focusRemainingSec(stopwatch, 1_000_000 + 10_000), 40);

  // 落盘 → 读取：running/paused 可恢复，idle 清空键，损坏回退 idle
  const data = new Map();
  const kv = {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
  assert.equal(loadFocusActiveTimer(kv).status, "idle");
  saveFocusActiveTimer(running, kv);
  assert.ok(data.has(FOCUS_ACTIVE_TIMER_STORAGE_KEY));
  const restored = loadFocusActiveTimer(kv);
  assert.equal(restored.status, "running");
  assert.equal(restored.courseId, "c1");
  assert.equal(restored.courseName, "高等数学");
  assert.equal(restored.runStartedAt, 1_000_000);
  saveFocusActiveTimer(paused, kv);
  assert.equal(loadFocusActiveTimer(kv).status, "paused");
  assert.equal(loadFocusActiveTimer(kv).accumulatedSec, 75);
  saveFocusActiveTimer(idle, kv);
  assert.equal(data.has(FOCUS_ACTIVE_TIMER_STORAGE_KEY), false);

  data.set(FOCUS_ACTIVE_TIMER_STORAGE_KEY, "{broken");
  assert.equal(loadFocusActiveTimer(kv).status, "idle");
  assert.equal(normalizeFocusActiveTimer(null), null);
  // 非预设时长 / running 但缺 runStartedAt → 纠正
  const repaired = normalizeFocusActiveTimer({
    mode: "stopwatch",
    pomodoroMinutes: 99,
    status: "running",
    accumulatedSec: -5,
    runStartedAt: null,
    courseId: 123,
  });
  assert.equal(repaired.mode, "stopwatch");
  assert.equal(repaired.pomodoroMinutes, 25);
  assert.equal(repaired.status, "paused");
  assert.equal(repaired.accumulatedSec, 0);
  assert.equal(repaired.courseId, "");

  // 结束记录：startedAt 由 endedAt 倒推，课程名空则记「自由专注」
  const endedAtMs = Date.parse("2026-12-29T10:25:00.000Z");
  const rec = buildFocusRecord({ mode: "pomodoro", courseId: "c1", courseName: " ", durationSec: 1500, endedAtMs });
  assert.equal(rec.courseName, "自由专注");
  assert.equal(rec.durationSec, 1500);
  assert.equal(rec.startedAt, "2026-12-29T10:00:00.000Z");
  assert.equal(rec.endedAt, "2026-12-29T10:25:00.000Z");
});

check("v1.3 今日行动流：DDL / 上课 / 到期复习合并并按优先级排序（单词本卡不计入到期闪卡）", () => {
  const now = new Date(2026, 11, 29, 10, 0, 0);
  const todaySlots = [
    actionSlot({ slot: { id: "s0", courseName: "早八" }, startTime: "08:00", endTime: "08:45", status: "done" }),
    actionSlot({ slot: { id: "s1", courseName: "高等数学" }, startTime: "10:00", endTime: "10:45", status: "ongoing" }),
    actionSlot({ slot: { id: "s2", courseName: "线性代数", courseId: "c3" }, startTime: "14:00", endTime: "14:45", status: "later" }),
  ];
  const deadlines = [
    { id: "d-overdue", courseId: "c1", title: "已逾期作业", dueDate: "2026-12-28", done: false, createdAt: "2026-12-20T00:00:00.000Z", updatedAt: "2026-12-20T00:00:00.000Z" },
    { id: "d-today", courseId: "c1", title: "今天交报告", dueDate: "2026-12-29", done: false, createdAt: "2026-12-21T00:00:00.000Z", updatedAt: "2026-12-21T00:00:00.000Z" },
    { id: "d-soon", courseId: "c2", title: "两天后小测", dueDate: "2026-12-31", done: false, createdAt: "2026-12-22T00:00:00.000Z", updatedAt: "2026-12-22T00:00:00.000Z" },
    { id: "d-far", courseId: "c2", title: "五天后截止", dueDate: "2027-01-05", done: false, createdAt: "2026-12-23T00:00:00.000Z", updatedAt: "2026-12-23T00:00:00.000Z" },
    { id: "d-done", courseId: "c2", title: "已完成事项", dueDate: "2026-12-29", done: true, createdAt: "2026-12-24T00:00:00.000Z", updatedAt: "2026-12-24T00:00:00.000Z" },
  ];
  const flashcards = [
    { id: "f1", courseId: "c1", noteId: null, excerptId: null, frontMd: "a", backMd: "b", sourceType: "manual", tags: [], state: 0, due: "2026-12-29T08:00:00.000Z", stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
    { id: "f2", courseId: "c2", noteId: null, excerptId: null, frontMd: "c", backMd: "d", sourceType: "manual", tags: ["vocab"], state: 0, due: null, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
    { id: "f3", courseId: "c2", noteId: null, excerptId: null, frontMd: "e", backMd: "f", sourceType: "manual", tags: [], state: 2, due: "2027-01-05T08:00:00.000Z", stability: 0, difficulty: 0, reps: 2, lapses: 0, lastReview: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
  ];

  const items = buildTodayActionItems({ todaySlots, deadlines, flashcards, now });
  assert.deepEqual(
    items.map((item) => item.id),
    ["deadline:d-overdue", "deadline:d-today", "class:s1", "review:due", "class:s2", "deadline:d-soon"],
  );
  assert.ok(items.every((item, index) => index === 0 || items[index - 1].priority <= item.priority));
  assert.equal(items[0].tone, "urgent");
  assert.equal(items[2].actionLabel, "去上课");
  assert.equal(items[2].subtitle, "10:00 - 10:45 · 教一-101");
  assert.equal(items[3].title, "复习 1 张到期卡片");
  assert.equal(items[3].actionLabel, "去复习");
  assert.equal(items[5].actionLabel, "去处理 DDL");
  assert.ok(!items.some((item) => item.id.includes("s0") || item.id.includes("d-far") || item.id.includes("d-done")));

  // 只有单词本卡到期时不产生「到期闪卡」条目：单词本走首页「单词书 · 每日背词」入口。
  const vocabOnly = buildTodayActionItems({
    todaySlots: [],
    deadlines: [],
    flashcards: [flashcards[1]],
    now,
  });
  assert.deepEqual(vocabOnly, []);

  assert.deepEqual(buildTodayActionItems({ todaySlots: [], deadlines: [], flashcards: [], now }), []);
});


await checkAsync("v1.5 英文精读查词：本地生词本 0ms 命中，不触发在线/AI", async () => {
  const store = vocabFakeStore();
  const cards = [vocabCard({ frontMd: "resilience", backMd: "释义：韧性\n音标：/rɪˈzɪliəns/\n例句：Resilience helps learners recover." })];
  let onlineCalled = 0;
  const result = await lookupWord("Resilience", "Resilience helps learners recover.", cards, {
    lookupOnline: async () => {
      onlineCalled += 1;
      return "[]";
    },
  }, store);
  assert.equal(result.source, "local");
  assert.equal(result.chineseMeaning, "韧性");
  assert.equal(result.phonetic, "/rɪˈzɪliəns/");
  assert.equal(result.examples[0], "Resilience helps learners recover.");
  assert.equal(onlineCalled, 0);
});

await checkAsync("v1.5 英文精读查词：在线词典 → 本地缓存 → AI 兜底的多级回退", async () => {
  const store = vocabFakeStore();
  const dictJson = JSON.stringify([
    { word: "curiosity", phonetic: "/ˌkjʊəriˈɒsəti/", meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "a strong desire to know", example: "Curiosity drives memory." }] }] },
  ]);
  let onlineCalls = 0;
  const onlineOnly = {
    lookupOnline: async () => {
      onlineCalls += 1;
      return dictJson;
    },
    listAiProviders: async () => [],
  };
  const online = await lookupWord("curiosity", "Curiosity drives memory.", [], onlineOnly, store);
  assert.equal(online.source, "online");
  assert.equal(online.phonetic, "/ˌkjʊəriˈɒsəti/");
  assert.ok(online.englishMeaning.includes("strong desire"));
  assert.ok(online.notice.includes("配置 AI 模型"));
  assert.equal(online.examples[0], "Curiosity drives memory.");
  assert.equal(onlineCalls, 1);
  assert.ok(store.getItem("noteforge:dict_cache:v1").includes("curiosity"));

  // 第二次直接命中缓存，不再请求在线词典
  const cached = await lookupWord("curiosity", "Curiosity drives memory.", [], {
    lookupOnline: async () => {
      onlineCalls += 1;
      throw new Error("should not call");
    },
  }, store);
  assert.equal(cached.source, "cache");
  assert.equal(onlineCalls, 1);

  // 在线失败 → AI 语境释义兜底
  const aiProviders = {
    lookupOnline: async () => {
      throw new Error("网络不可用");
    },
    listAiProviders: async () => [{ id: "p1", name: "测试模型", isDefault: true }],
    aiChat: async (_id, messages) => {
      assert.ok(messages.some((m) => m.content.includes("curiosity")));
      return JSON.stringify({ phonetic: "/ˌkjʊəriˈɒsəti/", partOfSpeech: "n.", meaning: "好奇心", exampleTranslation: "好奇心驱动记忆。" });
    },
  };
  const aiResult = await lookupWord("curiosity", "Curiosity drives memory.", [], aiProviders, vocabFakeStore());
  assert.equal(aiResult.source, "ai");
  assert.equal(aiResult.chineseMeaning, "好奇心");
  assert.equal(aiResult.aiEnhanced, true);
  assert.ok(aiResult.notice.includes("好奇心驱动记忆"));
});

await checkAsync("v1.5 英文精读：AI 语境详解与段落翻译，未配置模型给出友好提示", async () => {
  const store = vocabFakeStore();
  const providers = {
    listAiProviders: async () => [{ id: "p1", name: "测试模型", isDefault: true }],
    aiChat: async (_id, messages) => {
      if (messages.some((m) => m.content.includes("英译中"))) {
        return "刻意练习塑造了持久的记忆。";
      }
      return JSON.stringify({ phonetic: "/ˈkjʊəriəsəti/", partOfSpeech: "n.", meaning: "语境中的好奇心", exampleTranslation: "好奇心是记忆的引擎。" });
    },
  };
  const context = await lookupWordWithAiContext(
    "curiosity",
    "Curiosity is the engine of durable memory.",
    providers,
    { word: "curiosity", phonetic: "", definitions: [], chineseMeaning: "", englishMeaning: "a strong desire", examples: [], source: "online" },
    store,
  );
  assert.equal(context.source, "ai");
  assert.equal(context.chineseMeaning, "语境中的好奇心");
  assert.equal(context.englishMeaning, "a strong desire");
  assert.ok(store.getItem("noteforge:dict_cache:v1").includes("语境中的好奇心"));

  const translated = await translateWithAi("Curiosity is the engine of durable memory.", providers);
  assert.equal(translated, "刻意练习塑造了持久的记忆。");
  await assert.rejects(
    () => translateWithAi("Hello world", { listAiProviders: async () => [] }),
    /还没配置 AI 模型/,
  );
  await assert.rejects(
    () => lookupWord("curiosity", "context", [], { lookupOnline: async () => { throw new Error("网络不可用"); } }, vocabFakeStore()),
    /AI 语境释义|未配置/,
  );
});

// v1.3 Batch 4: high-frequency words, dictation sentences, web clipper, learning digest, AI bookmarks

check("v2.6 高频生词：按不同文章篇数累加，同一篇内重复点击不累加，按篇数降序筛选", () => {
  const store = new Map();
  const fake = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  assert.equal(recordWordEncounter("Curiosity", "Article A", fake).count, 1);
  // 同一篇文章内反复点击同一个词：篇数不增加
  assert.equal(recordWordEncounter("curiosity", "Article A", fake).count, 1);
  assert.equal(recordWordEncounter("curiosity", "Article A", fake).count, 1);
  assert.equal(recordWordEncounter("curiosity", "Article B", fake).count, 2);
  assert.equal(recordWordEncounter("Deliberate", "Article A", fake).count, 1);
  assert.equal(recordWordEncounter("deliberate", "Article B", fake).count, 2);
  assert.equal(recordWordEncounter("curiosity!", "Article C", fake).count, 3);
  const freq = getHighFreqWords(2, fake);
  assert.deepEqual(freq.map((item) => item.word), ["curiosity", "deliberate"]);
  assert.equal(freq[0].count, 3);
  assert.ok(freq[0].sources.includes("Article A"));
  assert.ok(freq[0].sources.includes("Article C"));
  assert.equal(getWordEncounter("curiosity", fake).count, 3);
  assert.deepEqual(getWordEncounter("curiosity", fake).sources, ["Article A", "Article B", "Article C"]);
  assert.equal(getHighFreqWords(3, fake).length, 1);
  assert.ok(store.get(WORD_ENCOUNTERS_STORAGE_KEY).includes("curiosity"));
  assert.ok(WORD_ENCOUNTERS_STORAGE_KEY.endsWith(":v2"));
  assert.equal(recordWordEncounter("   ", "x", fake), null);
});

check("v1.3 Batch 4 精听逐句切分：splitArticleSentences 保留句末标点与引号", () => {
  const sentences = splitArticleSentences(
    "Curiosity is the engine. It drives memory!\n\nIs it enough?  \n\nYes.",
  );
  assert.deepEqual(sentences, [
    "Curiosity is the engine.",
    "It drives memory!",
    "Is it enough?",
    "Yes.",
  ]);
  assert.deepEqual(splitArticleSentences("   "), []);
  assert.deepEqual(splitArticleSentences(""), []);
  assert.deepEqual(splitArticleSentences('He said "Go." Then he left.'), [
    'He said "Go."',
    "Then he left.",
  ]);
  assert.equal(splitArticleSentences("Pi is 3.14 roughly. Done.").length, 2);
});

check("v1.3 Batch 4 写作批改：Prompt 档位与地道表达提取", () => {
  const prompt = buildWritingCorrectionPrompt("I very like it.", "ielts");
  assert.ok(prompt.includes("雅思"));
  assert.ok(prompt.includes("I very like it."));
  assert.ok(prompt.includes("逐句修改对照"));
  assert.equal(WRITING_LEVELS.length, 4);
  const phrases = extractCorrectionPhrases(
    "## 地道表达\n- **be fond of**：喜欢\n- **a sense of achievement**：成就感\n| **take delight in** | 乐于 |",
  );
  assert.ok(phrases.includes("be fond of"));
  assert.ok(phrases.includes("a sense of achievement"));
  assert.ok(phrases.includes("take delight in"));
});

check("v1.3 Batch 4 网页剪藏：清洗脚本/导航/页脚并保留标题、列表、代码、引用、链接与英文判定", () => {
  const html = `<!doctype html><html><head><title>Deliberate Practice &amp; Memory</title><style>.x{color:red}</style></head><body>
    <nav><a href="/home">Home</a></nav>
    <article>
      <h1>Deliberate Practice</h1>
      <p>Learning a language requires <strong>deliberate</strong> practice. See <a href="https://example.com/guide">the guide</a>.</p>
      <h2>Key Steps</h2>
      <ul><li>Focus on weakness</li><li>Get feedback</li></ul>
      <blockquote>Small moments compound.</blockquote>
      <pre><code>const x = 1 &lt; 2;</code></pre>
      <!-- hidden comment -->
      <script>alert("evil")</script>
    </article>
    <footer>Copyright 2026</footer>
    <aside>Ad</aside>
  </body></html>`;
  const page = extractReadableMarkdownFromHtml(html, "https://example.com/article");
  assert.equal(page.title, "Deliberate Practice & Memory");
  assert.ok(page.markdown.includes("# Deliberate Practice"));
  assert.ok(page.markdown.includes("**deliberate**"));
  assert.ok(page.markdown.includes("[the guide](https://example.com/guide)"));
  assert.ok(page.markdown.includes("## Key Steps"));
  assert.ok(page.markdown.includes("- Focus on weakness"));
  assert.ok(page.markdown.includes("- Get feedback"));
  assert.ok(page.markdown.includes("> Small moments compound."));
  assert.ok(page.markdown.includes("```\nconst x = 1 < 2;\n```"));
  assert.ok(page.markdown.endsWith("> 原文链接：https://example.com/article"));
  assert.ok(!page.markdown.includes("alert"));
  assert.ok(!page.markdown.includes("Copyright"));
  assert.ok(!page.markdown.includes("Home"));
  assert.equal(page.isMostlyEnglish, true);

  const zh = extractReadableMarkdownFromHtml(
    "<html><body><h1>高等数学笔记</h1><p>这是一段中文内容，包含极限与导数。</p></body></html>",
    "https://example.cn/note",
  );
  assert.equal(zh.isMostlyEnglish, false);
  assert.ok(zh.markdown.includes("# 高等数学笔记"));
  assert.ok(zh.markdown.endsWith("> 原文链接：https://example.cn/note"));
});

check("v1.3 Batch 4 学习摘要：buildLearningDigest 聚合专注/DDL/考试/错题错因/闪卡生词", () => {
  const fmt = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const now = new Date(2026, 11, 29, 12, 0, 0);
  const nowMs = now.getTime();
  const digest = buildLearningDigest({
    courses: [
      {
        id: "c1",
        name: "高等数学",
        semester: "2026 秋",
        color: "#000",
        status: "active",
        examDate: fmt(2026, 12, 31),
        sortOrder: 0,
        noteCount: 0,
        createdAt: "",
        updatedAt: "",
      },
      {
        id: "c2",
        name: "大学英语",
        semester: "2026 秋",
        color: "#111",
        status: "active",
        sortOrder: 1,
        noteCount: 0,
        createdAt: "",
        updatedAt: "",
      },
    ],
    deadlines: [
      { id: "d1", courseId: "c1", title: "高数期中", dueDate: fmt(2026, 12, 30), done: false, createdAt: "", updatedAt: "" },
      { id: "d2", courseId: "c1", title: "已完成作业", dueDate: fmt(2026, 12, 30), done: true, createdAt: "", updatedAt: "" },
      { id: "d3", courseId: "c1", title: "远期 DDL", dueDate: fmt(2027, 2, 1), done: false, createdAt: "", updatedAt: "" },
    ],
    notes: [
      {
        id: "n1",
        courseId: "c1",
        title: "极限错题",
        contentMd: "## 题干\n\n求极限\n\n## 解析\n\n等价无穷小",
        noteType: "mistake",
        tags: ["错因：概念不清"],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
      {
        id: "n2",
        courseId: "c1",
        title: "积分错题",
        contentMd: "## 题干\n\n求积分\n\n## 解析\n\n分部积分",
        noteType: "mistake",
        tags: ["错因：计算失误"],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
      {
        id: "n3",
        courseId: "c2",
        title: "阅读错题",
        contentMd: "## 题干\n\n主旨题\n\n## 解析\n\n定位首段",
        noteType: "mistake",
        tags: ["错因：概念不清"],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
    ],
    flashcards: [
      {
        id: "f1",
        courseId: "c1",
        noteId: "n2",
        frontMd: "求积分",
        backMd: "分部积分",
        sourceType: "manual",
        tags: [],
        state: 2,
        due: "2027-01-05T00:00:00.000Z",
        stability: 5,
        difficulty: 4,
        reps: 3,
        lapses: 0,
        createdAt: "",
        updatedAt: "",
      },
      {
        id: "f2",
        courseId: "c1",
        noteId: "n1",
        frontMd: "求极限",
        backMd: "等价无穷小",
        sourceType: "manual",
        tags: [],
        state: 1,
        due: "2026-12-01T00:00:00.000Z",
        stability: 1,
        difficulty: 7.5,
        reps: 2,
        lapses: 3,
        createdAt: "",
        updatedAt: "",
      },
      {
        id: "f3",
        courseId: "c2",
        noteId: null,
        frontMd: "curiosity",
        backMd: "好奇心",
        sourceType: "vocab",
        tags: ["vocab"],
        state: 0,
        due: "2026-12-20T00:00:00.000Z",
        stability: 0,
        difficulty: 5,
        reps: 0,
        lapses: 0,
        createdAt: "",
        updatedAt: "",
      },
    ],
    focusRecords: [
      {
        id: "r1",
        courseId: "c1",
        courseName: "高等数学",
        mode: "pomodoro",
        durationSec: 1800,
        startedAt: new Date(nowMs - 5400_000).toISOString(),
        endedAt: new Date(nowMs - 3600_000).toISOString(),
      },
      {
        id: "r2",
        courseId: "c2",
        courseName: "大学英语",
        mode: "pomodoro",
        durationSec: 900,
        startedAt: new Date(nowMs - 9000_000).toISOString(),
        endedAt: new Date(nowMs - 7200_000).toISOString(),
      },
      {
        id: "r3",
        courseId: "c1",
        courseName: "高等数学",
        mode: "pomodoro",
        durationSec: 3600,
        startedAt: new Date(nowMs - 9 * 86400_000).toISOString(),
        endedAt: new Date(nowMs - 9 * 86400_000 + 3600_000).toISOString(),
      },
    ],
    timetableConfig: {
      semesterStart: "2026-09-01",
      periods: [],
      slots: [
        { id: "s1", weekday: 2, startPeriod: 1, endPeriod: 2, courseName: "高等数学", color: "#000" },
      ],
    },
    now,
  });

  assert.equal(digest.windowDays, 7);
  assert.equal(digest.focus.totalMinutes, 45);
  assert.equal(digest.focus.activeDays, 1);
  assert.equal(digest.focus.streakDays, 1);
  assert.equal(digest.focus.courses[0].courseName, "高等数学");
  assert.equal(digest.focus.courses[0].minutes, 30);
  assert.equal(digest.focus.courses[0].sharePct, 67);
  assert.equal(digest.focus.courses[1].sharePct, 33);

  assert.equal(digest.deadlines.length, 1);
  assert.equal(digest.deadlines[0].title, "高数期中");
  assert.equal(digest.deadlines[0].daysLeft, 1);
  assert.equal(digest.exams.length, 1);
  assert.equal(digest.exams[0].courseName, "高等数学");
  assert.equal(digest.exams[0].daysLeft, 2);

  assert.equal(digest.mistakes.total, 3);
  assert.equal(digest.mistakes.unmastered, 2);
  assert.equal(digest.mistakes.topReasons[0].reason, "概念不清");
  assert.equal(digest.mistakes.topReasons[0].count, 2);
  const mathMistakes = digest.mistakes.byCourse.find((item) => item.courseId === "c1");
  assert.equal(mathMistakes.unmastered, 1);
  assert.ok(mathMistakes.unmasteredTitles.includes("极限错题"));

  assert.equal(digest.flashcards.total, 3);
  assert.equal(digest.flashcards.due, 2);
  assert.equal(digest.flashcards.highLapse, 1);
  assert.equal(digest.flashcards.vocabTotal, 1);
  assert.equal(digest.flashcards.vocabDue, 1);
  assert.equal(digest.notes.total, 3);
  assert.equal(digest.notes.recentCount, 3);
  assert.equal(digest.todayClassCount, 1);

  const weekly = generateLocalWeeklyReport(digest);
  assert.ok(weekly.title.includes("本周学习复盘"));
  assert.ok(weekly.markdown.includes("分科专注时长"));
  assert.ok(weekly.markdown.includes("| 高等数学 | 30 分钟 | 67% |"));
  assert.ok(weekly.markdown.includes("错因 Top 3"));
  assert.ok(weekly.markdown.includes("概念不清"));
  assert.ok(weekly.markdown.includes("高数期中"));
  assert.ok(weekly.markdown.includes("下周行动建议"));

  const sprint = generateLocalExamSprintPlan(digest, "c1");
  assert.equal(sprint.days, 2);
  assert.equal(sprint.dailyTasks.length, 2);
  assert.equal(sprint.courseId, "c1");
  assert.ok(sprint.title.includes("高等数学"));
  assert.ok(sprint.title.includes("剩余 2 天"));
  assert.ok(sprint.markdown.includes("每日冲刺清单"));
  assert.ok(sprint.markdown.includes("第 1 天"));
  assert.ok(sprint.markdown.includes("错题重刷"));
  assert.ok(sprint.markdown.includes("闪卡复习"));
  assert.ok(sprint.dailyTasks[0].mistakes.some((title) => title.includes("极限错题")));
  assert.ok(sprint.dailyTasks[0].deadlines.some((title) => title.includes("高数期中")));
  assert.ok(sprint.dailyTasks.every((task) => task.focusMinutes > 0));

  const farDigest = {
    ...digest,
    exams: [{ ...digest.exams[0], daysLeft: 30, dueDate: "2027-01-28" }],
  };
  const farPlan = generateLocalExamSprintPlan(farDigest, "c1");
  assert.equal(farPlan.days, 7);
  assert.equal(farPlan.dailyTasks.length, 7);

  const weeklyPrompt = buildWeeklyReportPrompt(digest);
  assert.ok(weeklyPrompt.includes("近 7 天"));
  assert.ok(weeklyPrompt.includes("高等数学"));
  assert.ok(weeklyPrompt.includes("概念不清"));
  const sprintPrompt = buildExamSprintPrompt(digest, "c1");
  assert.ok(sprintPrompt.includes("高等数学"));
  assert.ok(sprintPrompt.includes("每日任务清单"));
});

check("v1.3 Batch 4 学习摘要持久化：latest digest / 每周自动刷新开关与周 key", () => {
  const store = new Map();
  const fake = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  const saved = saveLatestDigest(
    { kind: "weekly", title: "本周学习复盘", markdown: "## 测试复盘", savedAt: 123 },
    fake,
  );
  assert.equal(saved.title, "本周学习复盘");
  assert.ok(store.has(LATEST_DIGEST_STORAGE_KEY));
  const loaded = loadLatestDigest(fake);
  assert.equal(loaded.kind, "weekly");
  assert.equal(loaded.markdown, "## 测试复盘");
  store.set(LATEST_DIGEST_STORAGE_KEY, "{broken");
  assert.equal(loadLatestDigest(fake), null);

  assert.equal(isWeeklyAutoRefreshEnabled(fake), false);
  setWeeklyAutoRefreshEnabled(true, fake);
  assert.equal(isWeeklyAutoRefreshEnabled(fake), true);
  assert.ok(store.has(WEEKLY_AUTO_REFRESH_STORAGE_KEY));

  const weekKey = weekKeyOf(new Date(2026, 11, 29));
  assert.equal(weekKey, "2026-12-28");
  assert.equal(shouldAutoRefreshWeeklyDigest("", new Date(2026, 11, 29)), true);
  assert.equal(shouldAutoRefreshWeeklyDigest(weekKey, new Date(2026, 11, 30)), false);
  assert.equal(shouldAutoRefreshWeeklyDigest(weekKey, new Date(2027, 0, 4)), true);
  setLastAutoWeekKey(weekKey, fake);
  assert.equal(getLastAutoWeekKey(fake), weekKey);
  assert.ok(store.has(LAST_AUTO_WEEK_STORAGE_KEY));
});

check("v1.3 Batch 4 免费网页 AI 书签：ai 分类、openExternal 标记与系统浏览器外链", () => {
  const ai = DEFAULT_WEB_BOOKMARKS.filter((b) => b.category === "ai");
  assert.equal(ai.length, 6);
  const names = ai.map((b) => b.name);
  for (const name of ["DeepSeek", "Kimi", "豆包", "通义千问", "Gemini", "ChatGPT"]) {
    assert.ok(names.includes(name), `missing AI bookmark ${name}`);
  }
  const byName = (name) => ai.find((b) => b.name === name);
  assert.equal(byName("DeepSeek").url, "https://chat.deepseek.com/");
  assert.equal(byName("Kimi").url, "https://kimi.moonshot.cn/");
  assert.equal(byName("豆包").url, "https://www.doubao.com/chat/");
  assert.equal(byName("通义千问").url, "https://tongyi.aliyun.com/qianwen/");
  assert.equal(byName("Gemini").url, "https://gemini.google.com/");
  assert.equal(byName("ChatGPT").url, "https://chatgpt.com/");
  assert.equal(byName("Gemini").openExternal, true);
  assert.equal(byName("ChatGPT").openExternal, true);
  assert.ok(!byName("DeepSeek").openExternal);
  assert.ok(!byName("Kimi").openExternal);
  assert.ok(WEB_CATEGORY_META.some((item) => item.value === "ai"));
  assert.equal(filterWebBookmarks(DEFAULT_WEB_BOOKMARKS, "ai", "").length, 6);

  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
  };
  try {
    saveWebBookmarks(loadWebBookmarks());
    const loaded = loadWebBookmarks();
    assert.equal(loaded.find((b) => b.name === "Gemini").openExternal, true);
    assert.equal(loaded.find((b) => b.name === "ChatGPT").openExternal, true);
    assert.ok(!loaded.find((b) => b.name === "DeepSeek").openExternal);
  } finally {
    delete globalThis.window;
  }
});

check("v2.4 课表 HTML 解析：剥离 style/script 且识别教务登录墙，不再把 font-size / color 误当课程", () => {
  const loginHtml = `<!doctype html><html><head><title>统一身份认证</title>
    <style>
      body { font-size: 12px; color: #333; margin: 0; }
      .box { background-color: #fff; line-height: 24px; }
    </style>
    <script>var fontSize = "12px";</script>
  </head><body>
    <form action="/cas/login">
      <input type="text" name="username" />
      <input type="password" name="password" />
    </form>
  </body></html>`;
  const res = parseHtmlTimetable(loginHtml);
  assert.equal(res.slots.length, 0);
  assert.ok(res.message.includes("登录"));

  const styleLeakHtml = `<html><style>
    font-size: 14px;
    color: #142238;
  </style><body><div>暂无课表数据</div></body></html>`;
  const res2 = parseHtmlTimetable(styleLeakHtml);
  assert.equal(res2.slots.length, 0);
});

// ── v2.0 Batch 1：课程知识地图纯算法引擎 ───────────────────────────────

}
