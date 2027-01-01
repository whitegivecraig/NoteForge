import { pureEnv } from "./env.mjs";

export async function runV1Vocab() {
  const { VOCAB_NOW, vocabIso, DAY, vocabCard, vocabFakeStore, assert, readFileSync, existsSync, stripTypeScriptTypes, buildPreviewMarkdown, previewMarkdown, unescapeMarkdownInline, RICH_TEXT_INLINE_TOKENS, checks, check, checkAsync, aiAnswerNoteTitle, distillAiFlashcardAnswer, isLocalModelEndpoint, sanitizePdfText, cleanTextForSpeech, isTtsAvailable, normalizeSpeechLang, pickVoice, resolveSpeechLang, speakText, splitSpeechChunks, stopSpeaking, daysUntilDue, describeDeadline, formatDeadlineDate, localDateKey, sortDeadlines, FOCUS_ACTIVE_TIMER_STORAGE_KEY, FOCUS_SESSION_MAX_RECORDS, FOCUS_SESSIONS_STORAGE_KEY, POMODORO_PRESET_MINUTES, appendFocusSession, buildFocusRecord, buildTodayActionItems, computeFocusSummary, focusElapsedSec, focusRemainingSec, formatFocusClock, formatFocusDuration, idleFocusTimer, isPomodoroComplete, loadFocusActiveTimer, loadFocusSessions, normalizeFocusActiveTimer, saveFocusActiveTimer, saveFocusSessions, dismissReminderForDay, normalizeReminderSettings, normalizeReminderTime, shouldShowReminder, buildMistakeNoteDraft, filterMistakeNotes, mistakeMastery, mistakeReasonOf, mistakeReasonTag, splitMistakeContent, splitMistakeTags, toggleMistakeReason, DEFAULT_WEB_BOOKMARKS, WEB_CATEGORY_META, WEB_HUB_STORAGE_KEY, deleteWebBookmark, filterWebBookmarks, loadWebBookmarks, normalizeWebUrl, parseWebCapturePayload, resetDefaultBookmarks, saveWebBookmarks, upsertWebBookmark, extractReadableMarkdownFromHtml, LAST_AUTO_WEEK_STORAGE_KEY, LATEST_DIGEST_STORAGE_KEY, WEEKLY_AUTO_REFRESH_STORAGE_KEY, buildExamSprintPrompt, buildLearningDigest, buildWeeklyReportPrompt, generateLocalExamSprintPlan, generateLocalWeeklyReport, getLastAutoWeekKey, isWeeklyAutoRefreshEnabled, loadLatestDigest, saveLatestDigest, setLastAutoWeekKey, setWeeklyAutoRefreshEnabled, shouldAutoRefreshWeeklyDigest, weekKeyOf, cleanDraftBody, draftFlashcardFromExcerpt, draftFlashcardFromNote, firstSentence, normalizeThemeMode, resolveThemeMode, installPdfRuntimePolyfills, backHandlerCount, pushBackHandler, resetBackHandlers, runBackHandlers, DEFAULT_PERIODS, PERIOD_PRESETS, applyPeriodPreset, createDefaultTimetableConfig, exportTimetableToIcs, getCurrentSemesterWeek, getNextClassToday, getTodaySlots, hhmmToMinutes, isSlotActiveInWeek, isValidPeriodSequence, minutesToHhmm, normalizeHhmm, normalizePeriods, parseAiTimetableJson, parseHtmlTimetable, parseIcsTimetable, parseWakeUpOrCsvTimetable, computeStudyStats, buildMcpHttpBlocks, countOpenHarnessTasks, describeHarnessCompletion, harnessTaskSignature, parseDocWikilink, KNOWLEDGE_MASTERY_META, buildCourseKnowledgeGraph, buildFeynmanSeedFromNode, extractWikilinks, filterKnowledgeNodes, layoutKnowledgeGraph, FEYNMAN_HISTORY_LIMIT, FEYNMAN_HISTORY_STORAGE_KEY, FEYNMAN_MODE_META, appendFeynmanHistory, buildFeynmanReviewNote, buildFeynmanSystemPrompt, buildFeynmanTopicContext, buildFreeWebFeynmanPrompt, loadFeynmanHistory, normalizeFeynmanHistory, parseFeynmanGapsFromReply, pickCourseWeakTopics, saveFeynmanHistory, argbIntToCssColor, mapContinuousNativeInkToPages, mapScratchNativeInkToPage, parseNativeInkPayload, collectHandwritingPages, isAndroidPenOnlyEnv, isSelectableTextDocument, pdfjsAssetPaths, pdfjsDocumentOptions, isLegacyHarnessCaptureText, LEGACY_HARNESS_CAPTION_PREFIX, NOTE_TEMPLATES, getNoteTemplate, DOUBLE_CONFIRM_WINDOW_MS, nextConfirmState, FONT_SCALE_OPTIONS, FONT_SCALE_STORAGE_KEY, applyFontScale, normalizeFontScale, readFontScale, saveFontScale, ONBOARDING_STEPS, ONBOARDING_STORAGE_KEY, clampOnboardingStep, isOnboardingDone, markOnboardingDone, resetOnboarding, IGNORED_UPDATE_KEY, RELEASES_PAGE_URL, clearIgnoredUpdateVersion, describeUpdateResult, formatReleaseDate, formatReleaseNotes, hasInstallerAsset, ignoreUpdateVersion, isUpdateIgnored, normalizeVersionLabel, readIgnoredUpdateVersion, resolveDownloadUrl, VOCAB_IMPORT_LIMIT, articleCandidateToEntry, buildPastedVocabPreview, buildVocabPreview, describeVocabFormat, describeVocabPreview, extractArticleVocab, hasVocabTag, normalizeVocabWord, splitDelimitedRows, vocabDraft, vocabKeyFromFront, DEFAULT_VOCAB_DAILY_GOAL, MAX_VOCAB_DAILY_GOAL, MIN_VOCAB_DAILY_GOAL, VOCAB_DAILY_GOAL_STORAGE_KEY, VOCAB_TAG, VOCAB_KILLED_TAG, VOCAB_KILL_LINE_OPTIONS, buildVocabCloze, buildVocabQueue, checkSpelling, clampVocabDailyGoal, computeVocabToday, filterVocabCards, groupVocabMeanings, isVocabKilled, isVocabKilledTag, pickVocabKillLine, vocabLetterCount, withVocabKilled, vocabHasVocabTag, isSpellingCorrect, isVocabCard, maskVocabWord, maskWordInSentence, normalizeSpellingAnswer, parseVocabCard, parseVocabEntry, readVocabDailyGoal, saveVocabDailyGoal, serializeVocabEntry, spellingHint, validateVocabEntry, vocabDocLink, vocabPhoneticFromFront, vocabTags, DICT_CACHE_KEY, WORD_ENCOUNTERS_STORAGE_KEY, WRITING_LEVELS, buildWritingCorrectionPrompt, extractCorrectionPhrases, findLocalVocabCard, getHighFreqWords, getWordEncounter, isSingleEnglishWord, looksEnglishText, lookupWord, lookupWordWithAiContext, offlineEntryToLookupResult, parseAiWordJson, parseDictionaryApiJson, recordWordEncounter, splitArticleSentences, tokenizeArticleParagraphs, translateWithAi, wordMatchesVocab, PDF_READING_MAX_PAGES, parsePageRange, reconstructPdfPageText, shouldFallbackToOcr, DEFAULT_RSS_FEEDS, RSS_FEEDS_STORAGE_KEY, RSS_MAX_ITEMS_PER_FEED, appendCustomRssFeed, loadRssFeeds, mergeRssFeedItems, parseRssOrAtomXml, resetRssFeeds, saveRssFeeds, STARTER_PROFILES, normalizeStarterCourseKey, planStarterCourses } = pureEnv;
// v1.2 单词本：开源词表导入（JSON / CSV / Anki 文本 → 去重预览 → 批量建卡）
check("v1.2 词表导入：JSON 对象数组 / words 包裹 / 字段别名 / JSONL，缺字段判无效", () => {
  const json = JSON.stringify([
    { word: "apple", meaning: "苹果", phonetic: "/ˈæpl/", example: "an apple a day", tags: ["CET4", "水果"] },
    { term: "give up", definition: "放弃", tags: "短语" },
    { word: "", meaning: "缺单词" },
    { headword: "serendipity" },
  ]);
  const preview = buildVocabPreview({ content: json, fileName: "words.json", existingWords: [] });
  assert.equal(preview.format, "json");
  assert.equal(preview.total, 4);
  assert.equal(preview.newCount, 2);
  assert.equal(preview.duplicateCount, 0);
  assert.equal(preview.invalidCount, 2);
  assert.deepEqual(preview.rows.map((row) => row.status), ["new", "new", "invalid", "invalid"]);
  assert.equal(preview.rows[2].detail, "缺单词");
  assert.equal(preview.rows[3].detail, "缺释义");
  assert.equal(preview.accepted[0].word, "apple");
  assert.equal(preview.accepted[0].phonetic, "/ˈæpl/");
  assert.deepEqual(preview.accepted[0].tags, ["CET4", "水果"]);
  assert.equal(preview.accepted[1].word, "give up");
  assert.deepEqual(preview.accepted[1].tags, ["短语"]);

  // { words: [...] } 包裹 + 数组形式条目
  const wrapped = JSON.stringify({ words: [{ 单词: "orbit", 释义: "轨道" }, ["nebula", "星云", "/ˈnebjələ/"]] });
  const wrappedPreview = buildVocabPreview({ content: wrapped, fileName: "wrapped.json" });
  assert.equal(wrappedPreview.newCount, 2);
  assert.equal(wrappedPreview.accepted[1].word, "nebula");
  assert.equal(wrappedPreview.accepted[1].meaning, "星云");
  assert.equal(wrappedPreview.accepted[1].phonetic, "/ˈnebjələ/");

  // JSONL：每行一个对象；坏了的那行按无效计，且整体仍识别为 JSON
  const jsonl = '{"word":"alpha","meaning":"甲"}\n{"term":"beta","definition":"乙"}\nnot json';
  const jsonlPreview = buildVocabPreview({ content: jsonl, fileName: "words.jsonl" });
  assert.equal(jsonlPreview.format, "json");
  assert.equal(jsonlPreview.total, 3);
  assert.equal(jsonlPreview.newCount, 2);
  assert.equal(jsonlPreview.invalidCount, 1);
  assert.equal(jsonlPreview.rows[2].detail, "无法解析为 JSON");

  // 扁平的一行 JSON 对象也能当词表用
  const single = buildVocabPreview({ content: '{"word":"orbit","meaning":"轨道"}', fileName: "one.json" });
  assert.equal(single.newCount, 1);
  assert.equal(single.accepted[0].word, "orbit");
});

check("v1.2 词表导入：CSV 引号/单元格内换行/表头列名乱序/无表头位置约定", () => {
  assert.deepEqual(splitDelimitedRows('a,"b,c","d""e"', ","), [["a", "b,c", 'd"e']]);
  assert.deepEqual(splitDelimitedRows("x\ty\tz", "\t"), [["x", "y", "z"]]);

  const csv =
    'word,meaning,phonetic,example,tags\napple,"苹果, 苹果树",/ˈæpl/,"An apple a day\nkeeps the doctor away",CET4\n';
  const preview = buildVocabPreview({ content: csv, fileName: "words.csv" });
  assert.equal(preview.format, "csv");
  assert.equal(preview.total, 1);
  assert.equal(preview.newCount, 1);
  assert.equal(preview.rows[0].word, "apple");
  assert.equal(preview.rows[0].meaning, "苹果, 苹果树");
  assert.equal(preview.rows[0].phonetic, "/ˈæpl/");
  assert.ok(preview.rows[0].example.includes("keeps the doctor away"));
  assert.deepEqual(preview.rows[0].tags, ["CET4"]);

  // 表头列名乱序也能对上
  const reordered = buildVocabPreview({ content: "释义,单词\n苹果,apple\n", fileName: "r.csv" });
  assert.equal(reordered.rows[0].word, "apple");
  assert.equal(reordered.rows[0].meaning, "苹果");
  assert.equal(reordered.newCount, 1);

  // 无表头：单词, 释义, 音标, 例句, 标签
  const positional = buildVocabPreview({
    content: "orbit,轨道,/ˈɔːbɪt/,The moon orbits Earth,天文",
    fileName: "p.csv",
  });
  assert.equal(positional.rows[0].word, "orbit");
  assert.equal(positional.rows[0].meaning, "轨道");
  assert.equal(positional.rows[0].phonetic, "/ˈɔːbɪt/");
  assert.ok(positional.rows[0].example.includes("orbits Earth"));
  assert.deepEqual(positional.rows[0].tags, ["天文"]);
});

check("v1.2 词表导入：Anki 文本 #separator/#columns 与 HTML 还原", () => {
  const anki =
    "#separator:tab\n#html:true\n#notetype column:1\n#columns:Front\tBack\tTags\n" +
    "apple\t<b>苹果</b><br>苹果树\tCET4\n" +
    "give up\t放弃&nbsp;放弃\t短语\n";
  const preview = buildVocabPreview({ content: anki, fileName: "anki.txt" });
  assert.equal(preview.format, "anki");
  assert.equal(preview.total, 2);
  assert.equal(preview.rows[0].word, "apple");
  assert.equal(preview.rows[0].meaning, "苹果\n苹果树");
  assert.deepEqual(preview.rows[0].tags, ["CET4"]);
  assert.equal(preview.rows[1].word, "give up");
  assert.equal(preview.rows[1].meaning, "放弃 放弃");

  // 没有头的纯 TSV（两列：正面 / 背面）
  const tsv = buildVocabPreview({ content: "alpha\t甲\nbeta\t乙", fileName: "plain.tsv" });
  assert.equal(tsv.format, "anki");
  assert.equal(tsv.newCount, 2);

  // 分号分隔的 Anki 导出
  const semi = buildVocabPreview({
    content: "#separator:Semicolon\nalpha;甲;基础\n",
    fileName: "semi.txt",
  });
  assert.equal(semi.rows[0].word, "alpha");
  assert.equal(semi.rows[0].meaning, "甲");
  assert.deepEqual(semi.rows[0].tags, ["基础"]);
});

check("v1.2 词表导入：按单词去重（单词本已有 / 文件内重复 / 大小写与引号标点归一）", () => {
  const content = "apple,苹果\nApple,苹果\nbanana,香蕉\n“APPLE”,苹果\n";
  const preview = buildVocabPreview({ content, fileName: "dup.csv", existingWords: ["banana"] });
  assert.equal(preview.newCount, 1);
  assert.equal(preview.duplicateCount, 3);
  assert.equal(preview.invalidCount, 0);
  assert.deepEqual(
    preview.rows.map((row) => row.status),
    ["new", "duplicate", "duplicate", "duplicate"],
  );
  assert.equal(preview.rows[1].detail, "文件内重复");
  assert.equal(preview.rows[2].detail, "单词本里已有");
  assert.equal(preview.accepted.length, 1);
  assert.equal(preview.accepted[0].word, "apple");

  assert.equal(normalizeVocabWord("  “Apple!”  "), "apple");
  assert.equal(normalizeVocabWord("Give   Up."), "give up");
  assert.equal(vocabKeyFromFront("apple\n/ˈæpl/"), "apple");
  assert.equal(vocabKeyFromFront("**Give up** [ɡɪv ʌp]"), "give up");
  assert.equal(hasVocabTag(["单词", "CET4"]), true);
  assert.equal(hasVocabTag(["vocab"]), true);
  assert.equal(hasVocabTag(["语法"]), false);
  assert.equal(hasVocabTag(null), false);
});

check("v1.2 词表导入：超过单次上限截断 + 大词表 6000 词默认放行 + 预览文案 + 建卡草稿（正面首行是单词）", () => {
  assert.equal(VOCAB_IMPORT_LIMIT, 20000);
  const content = "apple,苹果\nbanana,香蕉\norbit,轨道\n";
  const preview = buildVocabPreview({ content, fileName: "limit.csv", limit: 2 });
  assert.equal(preview.total, 2);
  assert.equal(preview.newCount, 2);
  assert.equal(preview.truncated, true);
  assert.equal(describeVocabPreview(preview), "新增 2");

  // 旧上限 500 放开到 20,000：整本 6000 词词书一次全部进入预览，不再截断。
  const bigContent = Array.from({ length: 6000 }, (_, i) => `word${i},释义${i}`).join("\n");
  const bigPreview = buildVocabPreview({ content: bigContent, fileName: "cet6.csv" });
  assert.equal(bigPreview.total, 6000);
  assert.equal(bigPreview.newCount, 6000);
  assert.equal(bigPreview.truncated, false);
  assert.equal(bigPreview.accepted.length, 6000);

  const mixed = buildVocabPreview({ content: "apple,苹果\nApple,苹果\n,空\n", fileName: "mixed.csv" });
  assert.equal(describeVocabPreview(mixed), "新增 1 · 重复 1 · 无效 1");
  assert.equal(describeVocabFormat("json"), "JSON 词表");
  assert.equal(describeVocabFormat("csv"), "CSV / TSV 词表");
  assert.equal(describeVocabFormat("anki"), "Anki 文本");

  const draft = vocabDraft(
    {
      word: "apple",
      meaning: "苹果",
      phonetic: "/ˈæpl/",
      example: "An apple a day",
      tags: ["CET4"],
      source: "第 2 行",
    },
    "c1",
  );
  assert.equal(draft.courseId, "c1");
  assert.equal(draft.frontMd, "apple\n/ˈæpl/");
  assert.equal(draft.backMd, "苹果\n\n> An apple a day");
  assert.deepEqual(draft.tags, ["单词", "CET4"]);
  assert.equal(draft.sourceType, "manual");
  // 导入后再导同一份文件，必须全部判重复（正面 → 去重键的闭环）
  assert.equal(vocabKeyFromFront(draft.frontMd), "apple");

  const noPhonetic = vocabDraft(
    { word: "orbit", meaning: "轨道", phonetic: "", example: "", tags: [], source: "" },
    "c1",
  );
  assert.equal(noPhonetic.frontMd, "orbit");
  assert.equal(noPhonetic.backMd, "轨道");
  assert.deepEqual(noPhonetic.tags, ["单词"]);

  // 导入时指定「词书名称标签」自动打到本批全部单词上（去重 & 去首尾空白）。
  const withBook = vocabDraft(
    { word: "apple", meaning: "苹果", phonetic: "", example: "", tags: ["CET4"], source: "" },
    "c1",
    " 考研核心 ",
  );
  assert.deepEqual(withBook.tags, ["单词", "考研核心", "CET4"]);
  const sameBook = vocabDraft(
    { word: "apple", meaning: "苹果", phonetic: "", example: "", tags: ["考研核心"], source: "" },
    "c1",
    "考研核心",
  );
  assert.deepEqual(sameBook.tags, ["单词", "考研核心"]);
});

// v1.2 offline TTS: markdown + [[doc:...]] cleaning before speaking
check("v1.2 离线朗读：清洗 Markdown 与 [[doc:...]] 双链，代码块丢弃、图片取 alt、表格去竖线", () => {
  const sample = [
    "# 第三章 AI 助教",
    "",
    "**重点**：`SpeechSynthesis` 是浏览器 API，见 [[doc:abc123#2|第二节 语音合成]]。",
    "",
    "- [x] 阅读 [[doc:abc123#9]]",
    "- 看 [官方文档](https://example.com/doc) 与 ![界面截图](./a.png)",
    "",
    "> 引用一段 ~~删除线~~ 和 *斜体*",
    "",
    "---",
    "",
    "```ts",
    "const a = 1;",
    "```",
    "",
    "| 项目 | 值 |",
    "| --- | --- |",
    "| 延迟 | 0ms |",
  ].join("\n");
  assert.equal(
    cleanTextForSpeech(sample),
    "第三章 AI 助教 重点：SpeechSynthesis 是浏览器 API，见 第二节 语音合成。 阅读 看 官方文档 与 界面截图 引用一段 删除线 和 斜体 项目 值 延迟 0ms",
  );
  // Source links: labelled ones read their label, unlabeled ones vanish.
  assert.equal(cleanTextForSpeech("[[doc:x-1#3|第 3 页原文]]"), "第 3 页原文");
  assert.equal(cleanTextForSpeech("见 [[doc:x-1#3]]。"), "见。");
  assert.equal(cleanTextForSpeech("[[笔记标题]] 与 [[笔记标题|别名]]"), "笔记标题 与 别名");
  // Only syntax → nothing to say.
  assert.equal(cleanTextForSpeech("```js\nconst a = 1;\n```"), "");
  assert.equal(cleanTextForSpeech("---"), "");
  assert.equal(cleanTextForSpeech("![图](./a.png)"), "图");
  // Bullets, numbering, headings, inline code keep their words.
  assert.equal(cleanTextForSpeech("# 标题"), "标题");
  assert.equal(cleanTextForSpeech("1. 第一项\n2. 第二项"), "第一项 第二项");
  assert.equal(cleanTextForSpeech("- 甲\n- 乙"), "甲 乙");
  assert.equal(cleanTextForSpeech("行内 `code` 结束"), "行内 code 结束");
  assert.equal(cleanTextForSpeech("**加粗** 与 __下划__ 与 ~~删除~~"), "加粗 与 下划 与 删除");
  assert.equal(cleanTextForSpeech("| A | B |\n| --- | --- |\n| 1 | 2 |"), "A B 1 2");
  assert.equal(cleanTextForSpeech("裸链接 https://example.com/a?b=1 结束"), "裸链接 结束");
  assert.equal(cleanTextForSpeech("转义 \\*星号\\*"), "转义 *星号*");
  // Never throws on junk input.
  assert.equal(cleanTextForSpeech(""), "");
  assert.equal(cleanTextForSpeech("   "), "");
  assert.equal(cleanTextForSpeech(null), "");
  assert.equal(cleanTextForSpeech(undefined), "");
});

check("v1.2 离线朗读：中文默认 zh-CN、英文默认 en-US，显式 lang 归一化后优先", () => {
  assert.equal(resolveSpeechLang("这是一段中文笔记。"), "zh-CN");
  assert.equal(resolveSpeechLang("Hello world, this is NoteForge."), "en-US");
  assert.equal(resolveSpeechLang("你好"), "zh-CN");
  assert.equal(resolveSpeechLang(""), "zh-CN");
  assert.equal(resolveSpeechLang("hello 世界", "en-gb"), "en-GB");
  assert.equal(resolveSpeechLang("中文", "en"), "en-US");
  assert.equal(normalizeSpeechLang("ZH"), "zh-CN");
  assert.equal(normalizeSpeechLang("zh_hans"), "zh-CN");
  assert.equal(normalizeSpeechLang("zh-Hant"), "zh-TW");
  assert.equal(normalizeSpeechLang("en"), "en-US");
  assert.equal(normalizeSpeechLang("  "), "");
  assert.equal(normalizeSpeechLang(undefined), "");
});

check("v1.2 离线朗读：语音挑选优先精确语种，en-US 缺失时回退 en-GB，本地语音优先", () => {
  const voices = [
    { name: "Huihui", lang: "zh-CN", localService: true },
    { name: "David", lang: "en-US", localService: true },
    { name: "Daniel", lang: "en-GB", localService: true, default: true },
  ];
  assert.equal(pickVoice(voices, "zh-CN").name, "Huihui");
  assert.equal(pickVoice(voices, "en-US").name, "David");
  assert.equal(pickVoice([{ name: "Daniel", lang: "en-GB" }, { name: "Zira", lang: "en-US" }], "en-US").name, "Zira");
  assert.equal(pickVoice([{ name: "Daniel", lang: "en-GB" }], "en-US").name, "Daniel");
  assert.equal(pickVoice([{ name: "Remote", lang: "zh-CN", localService: false }, { name: "Local", lang: "zh-CN", localService: true }], "zh-CN").name, "Local");
  assert.equal(pickVoice([], "zh-CN"), null);
  assert.equal(pickVoice([{ name: "Amelie", lang: "fr-FR" }], "zh-CN"), null);
});

check("v1.2 离线朗读：长文按句子切块，拼回后与清洗结果一致", () => {
  assert.deepEqual(splitSpeechChunks(""), []);
  assert.deepEqual(splitSpeechChunks("   "), []);
  assert.deepEqual(splitSpeechChunks("短句"), ["短句"]);
  const long = "第一句。" + "很长的一句中文字符".repeat(30) + "。结束。";
  const chunks = splitSpeechChunks(long, 60);
  assert.ok(chunks.length > 1, `expected several chunks, got ${chunks.length}`);
  assert.equal(chunks.join(""), long);
  for (const chunk of chunks) assert.ok(chunk.length <= 60, `chunk too long: ${chunk.length}`);
  assert.deepEqual(splitSpeechChunks("one. two. three.", 40), ["one. two. three."]);
});

check("v1.2 离线朗读：无 window 或无语音包时静默返回 { ok: false, reason }，不抛异常", () => {
  const prevWindow = globalThis.window;
  try {
    globalThis.window = undefined;
    assert.equal(isTtsAvailable(), false);
    assert.deepEqual(speakText("你好"), { ok: false, reason: "unsupported" });
    assert.equal(stopSpeaking(), false);

    const spoken = [];
    let cancelled = 0;
    const fakeSynth = {
      getVoices: () => [{ name: "Huihui", lang: "zh-CN", localService: true }],
      speak: (utterance) => spoken.push(utterance),
      cancel: () => {
        cancelled += 1;
      },
    };
    globalThis.window = {
      speechSynthesis: fakeSynth,
      SpeechSynthesisUtterance: class {
        constructor(text) {
          this.text = text;
        }
      },
    };
    assert.equal(isTtsAvailable(), true);
    const result = speakText("**你好**，世界。", "zh");
    assert.equal(result.ok, true);
    assert.equal(result.lang, "zh-CN");
    assert.equal(result.chunks, 1);
    assert.equal(cancelled, 1);
    assert.equal(spoken[0].text, "你好，世界。");
    assert.equal(spoken[0].lang, "zh-CN");
    assert.equal(spoken[0].voice.name, "Huihui");
    // Long notes are queued sentence by sentence instead of one giant utterance.
    const many = speakText("甲。".repeat(200));
    assert.equal(many.ok, true);
    assert.ok(many.chunks > 1, `expected chunked output, got ${many.chunks}`);
    // Empty text and missing voice packs stay quiet instead of throwing.
    assert.deepEqual(speakText("```\ncode\n```"), { ok: false, reason: "empty" });
    fakeSynth.getVoices = () => [];
    assert.deepEqual(speakText("你好"), { ok: false, reason: "no-voice" });
    // A broken engine is reported, not raised.
    globalThis.window.speechSynthesis.speak = () => {
      throw new Error("boom");
    };
    fakeSynth.getVoices = () => [{ name: "Huihui", lang: "zh-CN" }];
    assert.deepEqual(speakText("你好"), { ok: false, reason: "error" });
  } finally {
    globalThis.window = prevWindow;
  }
});

// ---------------------------------------------------------------------------
// v1.2 单词本（src/lib/vocab.ts）
// ---------------------------------------------------------------------------

// Use local 14:00 so subtracting 2–3 hours always stays on the same local calendar day
// Shared vocab test fixtures imported from pureEnv (VOCAB_NOW, vocabIso, DAY, vocabCard, vocabFakeStore).

const FULL_VOCAB_ENTRY = {
  word: "abandon",
  phonetic: "/əˈbændən/",
  partOfSpeech: "v.",
  meanings: ["放弃", "抛弃"],
  example: "He abandoned the plan at the last minute.",
  exampleTranslation: "他在最后一刻放弃了这个计划。",
  roots: "a-（去）+ bandon（控制权）→ 交出控制权",
  source: { docId: "9f2c1a", page: 12 },
};

check("v1.2 单词本卡片约定：vocab 标签区分，后端 source_type 白名单不动", () => {
  assert.equal(VOCAB_TAG, "vocab");
  assert.equal(vocabHasVocabTag(["vocab"]), true);
  assert.equal(vocabHasVocabTag(["#Vocab", "cet6"]), true);
  assert.equal(vocabHasVocabTag([" vocabs "]), false);
  assert.equal(vocabHasVocabTag(["单词本"]), false);
  assert.equal(vocabHasVocabTag(null), false);
  assert.equal(vocabHasVocabTag(undefined), false);
  assert.equal(isVocabCard({ tags: ["vocab"] }), true);
  assert.equal(isVocabCard({ tags: ["cet6"] }), false);

  // 复用 tags 而非新增 source_type：Rust 白名单必须仍只有 4 种。
  const flashcardsRs = readFileSync(
    new URL("../../src-tauri/src/db/flashcards.rs", import.meta.url),
    "utf8",
  );
  const whitelist = /const FLASHCARD_SOURCE_TYPES: \[&str; (\d)\] = \[([^\]]+)\]/.exec(flashcardsRs);
  assert.ok(whitelist, "FLASHCARD_SOURCE_TYPES not found");
  assert.equal(Number(whitelist[1]), 4);
  assert.equal(whitelist[2].includes('"vocab"'), false);
  assert.equal(serializeVocabEntry(FULL_VOCAB_ENTRY).sourceType, "manual");
});

check("v1.2 词条序列化 → 解析往返：单词 / 音标 / 词性 / 释义 / 例句 / 译文 / 词根 / 回跳全字段一致", () => {
  const draft = serializeVocabEntry(FULL_VOCAB_ENTRY, ["cet6", "vocab", " cet6 "]);
  assert.equal(draft.frontMd, "abandon");
  assert.deepEqual(draft.tags, ["vocab", "cet6"]);
  assert.ok(draft.backMd.includes("释义：放弃；抛弃"), draft.backMd);
  assert.ok(draft.backMd.includes("音标：/əˈbændən/"), draft.backMd);
  assert.ok(draft.backMd.includes("词性：v."), draft.backMd);
  assert.ok(draft.backMd.includes("例句：He abandoned the plan at the last minute."));
  assert.ok(draft.backMd.includes("译文：他在最后一刻放弃了这个计划。"));
  assert.ok(draft.backMd.includes("词根：a-（去）+ bandon（控制权）→ 交出控制权"));
  assert.ok(draft.backMd.includes("回跳：[[doc:9f2c1a#12]]"), draft.backMd);

  assert.deepEqual(parseVocabEntry(draft.frontMd, draft.backMd), FULL_VOCAB_ENTRY);
  assert.equal(validateVocabEntry(FULL_VOCAB_ENTRY), null);

  // 只有单词时背面不会是一堆空标签，且解析仍然只回读单词。
  const bare = serializeVocabEntry({
    word: "  cushion  ",
    phonetic: "",
    partOfSpeech: "",
    meanings: ["垫子"],
    example: "",
    exampleTranslation: "",
    roots: "",
    source: null,
  });
  assert.equal(bare.frontMd, "cushion");
  assert.equal(bare.backMd, "释义：垫子");
  assert.deepEqual(parseVocabEntry(bare.frontMd, bare.backMd).meanings, ["垫子"]);
});

check("v1.2 解析容忍手改：半角冒号 / 加粗键名 / 无回跳 / 无字段行的旧卡片", () => {
  const edited = parseVocabEntry(
    "abandon",
    [
      "**释义:** 放弃；抛弃",
      "例句: He abandoned the plan.",
      "（联想：abandon a ship 弃船）",
      "来源：第 12 页",
    ].join("\n"),
  );
  assert.equal(edited.word, "abandon");
  assert.deepEqual(edited.meanings, ["放弃", "抛弃"]);
  assert.ok(edited.example.startsWith("He abandoned the plan."), edited.example);
  assert.ok(edited.example.includes("弃船"), edited.example);
  assert.equal(edited.source, null);

  // 完全没有字段行（早期手写卡片）时，正文按释义读。
  const legacy = parseVocabEntry("cushion", "垫子；缓冲\n缓冲物");
  assert.deepEqual(legacy.meanings, ["垫子", "缓冲", "缓冲物"]);

  // 例句里的英文冒号不会被误判成字段。
  const colon = parseVocabEntry("note", "释义：便条\n例句：He said: no way.");
  assert.equal(colon.example, "He said: no way.");
  assert.deepEqual(colon.meanings, ["便条"]);
});

check("v1.2 单词释义按词性分行：n. / adj. / v. 各自成组，没写词性的老卡片原样单行", () => {
  // 词表导入格式：每行一个词性；parseVocabEntry 拆平后由 groupVocabMeanings 还原分组
  const entry = parseVocabCard(
    vocabCard({
      backMd: "adj. 军队的；军事的；军人的\nn. 军队；武装力量；军人\n\n> a military helicopter\n> 军用直升机",
    }),
  );
  assert.deepEqual(groupVocabMeanings(entry.meanings), [
    { pos: "adj.", text: "军队的；军事的；军人的" },
    { pos: "n.", text: "军队；武装力量；军人" },
  ]);
  // 复合词性标签（n/v.）与大小写容错
  assert.deepEqual(groupVocabMeanings(["n/v. 倡导", "V. 提倡"]), [
    { pos: "n/v.", text: "倡导" },
    { pos: "v.", text: "提倡" },
  ]);
  // 没有词性前缀的老卡片：全部并入一组、pos 为空，按单行展示
  assert.deepEqual(groupVocabMeanings(["放弃", "抛弃"]), [{ pos: "", text: "放弃；抛弃" }]);
  // 不带词性的条目接在带词性的组后面时并入上一组
  assert.deepEqual(groupVocabMeanings(["n. 约会", "约定", "adj. 适合的"]), [
    { pos: "n.", text: "约会；约定" },
    { pos: "adj.", text: "适合的" },
  ]);
  assert.deepEqual(groupVocabMeanings([]), []);
  assert.deepEqual(groupVocabMeanings(null), []);
});

check("v1.2 单词本卡片读取：非单词本 / 缺单词 返回 null，正常卡片读出词条", () => {
  const card = vocabCard({ backMd: "释义：放弃；抛弃\n音标：/əˈbændən/" });
  assert.deepEqual(parseVocabCard(card), {
    word: "abandon",
    phonetic: "/əˈbændən/",
    partOfSpeech: "",
    meanings: ["放弃", "抛弃"],
    example: "",
    exampleTranslation: "",
    roots: "",
    source: null,
  });
  assert.equal(parseVocabCard(vocabCard({ tags: ["cet6"] })), null);
  assert.equal(parseVocabCard(vocabCard({ frontMd: "   " })), null);
  assert.deepEqual(vocabTags([" cet6 ", "", "VOCAB"]), ["vocab", "cet6"]);
  assert.equal(validateVocabEntry({ ...FULL_VOCAB_ENTRY, meanings: [] }), "请至少填写一条释义");
  assert.equal(validateVocabEntry({ ...FULL_VOCAB_ENTRY, word: "  " }), "请先填写单词");
});

check("v1.2 回跳链接：[[doc:<id>#<page>]] 生成与解析（有页码 / 无页码 / 说明文字里夹链接）", () => {
  assert.equal(vocabDocLink({ docId: "9f2c1a", page: 12 }), "[[doc:9f2c1a#12]]");
  assert.equal(vocabDocLink({ docId: "9f2c1a", page: null }), "[[doc:9f2c1a]]");
  assert.equal(vocabDocLink({ docId: "9f2c1a", page: 0 }), "[[doc:9f2c1a]]");

  assert.deepEqual(parseVocabEntry("abandon", "释义：放弃\n回跳：[[doc:9f2c1a#12]]").source, {
    docId: "9f2c1a",
    page: 12,
  });
  assert.deepEqual(parseVocabEntry("abandon", "释义：放弃\n回跳：[[doc:9f2c1a]]").source, {
    docId: "9f2c1a",
    page: null,
  });
  assert.deepEqual(
    parseVocabEntry("abandon", "释义：放弃\n回跳：来自原题 [[doc:77aa#3]]").source,
    { docId: "77aa", page: 3 },
  );
  assert.equal(
    parseVocabEntry("abandon", "释义：放弃\n回跳：来源：第 12 页").source,
    null,
  );
});

check("v1.2 每日词量目标独立存储：默认 20、5–200，且与闪卡日目标互不影响", () => {
  assert.equal(VOCAB_DAILY_GOAL_STORAGE_KEY, "noteforge:vocab-daily-goal");
  assert.notEqual(VOCAB_DAILY_GOAL_STORAGE_KEY, "noteforge:daily-goal");
  assert.equal(DEFAULT_VOCAB_DAILY_GOAL, 20);
  assert.equal(MIN_VOCAB_DAILY_GOAL, 5);
  assert.equal(MAX_VOCAB_DAILY_GOAL, 200);

  assert.equal(clampVocabDailyGoal(0), 5);
  assert.equal(clampVocabDailyGoal(1000), 200);
  assert.equal(clampVocabDailyGoal(37.6), 38);
  assert.equal(clampVocabDailyGoal("30"), 30);
  assert.equal(clampVocabDailyGoal("abc"), 20);
  assert.equal(clampVocabDailyGoal(""), 20);
  assert.equal(clampVocabDailyGoal(Number.NaN), 20);
  assert.equal(clampVocabDailyGoal(null), 20);
  assert.equal(clampVocabDailyGoal(undefined), 20);

  const store = vocabFakeStore();
  assert.equal(readVocabDailyGoal(store), 20);
  assert.equal(saveVocabDailyGoal(45, store), 45);
  assert.equal(store.getItem(VOCAB_DAILY_GOAL_STORAGE_KEY), "45");
  assert.equal(readVocabDailyGoal(store), 45);
  assert.equal(saveVocabDailyGoal(9999, store), 200);
  assert.equal(readVocabDailyGoal(store), 200);

  const blocked = {
    getItem() {
      throw new Error("storage blocked");
    },
    setItem() {
      throw new Error("storage blocked");
    },
  };
  assert.equal(readVocabDailyGoal(blocked), 20);
  assert.equal(saveVocabDailyGoal(33, blocked), 33);
  assert.equal(readVocabDailyGoal(null), 20);
  assert.equal(saveVocabDailyGoal(0, null), 5);
});

check("v1.2 今日单词队列：只取单词本、到期（含新词）优先、受词量上限截断", () => {
  const cards = [
    vocabCard({ id: "other-course-card", tags: ["cet6"], due: vocabIso(-30 * DAY) }),
    vocabCard({ id: "overdue", due: vocabIso(-9 * DAY), createdAt: vocabIso(-20 * DAY), reps: 3 }),
    vocabCard({ id: "fresh", due: null, createdAt: vocabIso(-1 * DAY) }),
    vocabCard({ id: "future", due: vocabIso(30 * DAY), reps: 1, createdAt: vocabIso(-3 * DAY) }),
  ];

  assert.deepEqual(
    buildVocabQueue(cards, { now: VOCAB_NOW, limit: 10 }).map((card) => card.id),
    ["overdue", "fresh"],
  );
  assert.deepEqual(
    buildVocabQueue(cards, { now: VOCAB_NOW, limit: 1 }).map((card) => card.id),
    ["overdue"],
  );
  assert.deepEqual(
    buildVocabQueue(cards, { now: VOCAB_NOW, limit: 10, includeFuture: true }).map((card) => card.id),
    ["overdue", "fresh", "future"],
  );
  assert.deepEqual(buildVocabQueue(cards, { now: VOCAB_NOW, limit: 0 }), []);
});

check("v1.2 今日单词统计：计划 = min(目标, 到期 + 今日已复习)，进度与队列长度对齐", () => {
  const reviewedCard = vocabCard({
    id: "reviewed",
    due: vocabIso(30 * DAY),
    reps: 2,
    lastReview: vocabIso(-2 * 60 * 60 * 1000),
  });
  const cards = [
    vocabCard({ id: "new-a", due: null, reps: 0, createdAt: vocabIso(-1 * DAY) }),
    vocabCard({ id: "due-b", due: vocabIso(-9 * DAY), reps: 3 }),
    reviewedCard,
    vocabCard({ id: "future-c", due: vocabIso(5 * DAY), reps: 1 }),
    vocabCard({ id: "future-d", due: vocabIso(6 * DAY), reps: 1 }),
    vocabCard({ id: "future-e", due: vocabIso(7 * DAY), reps: 1 }),
  ];

  const stats = computeVocabToday(cards, { now: VOCAB_NOW, dailyGoal: 5 });
  assert.equal(stats.total, 6);
  // 待复习只算到期旧词（due-b）；new-a 是到期新词，单列在 newWords，不重复计入待复习。
  assert.equal(stats.due, 1);
  assert.equal(stats.newWords, 1);
  assert.equal(stats.reviewedToday, 1);
  assert.equal(stats.dailyGoal, 5);
  assert.equal(stats.todayPlan, 3);
  assert.equal(stats.remaining, 2);
  assert.equal(stats.progress, 33);
  assert.deepEqual(stats.queue.map((card) => card.id), ["due-b", "new-a"]);

  const done = computeVocabToday([vocabCard({ id: "only", ...{ due: vocabIso(9 * DAY), reps: 2, lastReview: vocabIso(-3 * 60 * 60 * 1000) } })], {
    now: VOCAB_NOW,
    dailyGoal: 3,
  });
  assert.equal(done.due, 0);
  assert.equal(done.todayPlan, 1);
  assert.equal(done.remaining, 0);
  assert.equal(done.progress, 100);
  assert.deepEqual(done.queue, []);
});

check("v1.2 例句挖空：隐藏目标词（含变形）保留首字母与下划线长度", () => {
  const result = maskWordInSentence("He abandoned the plan at the last minute.", "abandon");
  assert.equal(result.found, true);
  assert.equal(result.answer, "abandoned");
  assert.equal(result.blankCount, 1);
  assert.equal(result.masked, "He a________ the plan at the last minute.");
  assert.equal(result.segments.map((segment) => segment.value).join(""), result.masked);
  const blank = result.segments.find((segment) => segment.kind === "blank");
  assert.deepEqual(blank, { kind: "blank", value: "a________", answer: "abandoned" });
  assert.equal(maskVocabWord("abandoned"), "a________");

  // 大小写按原句保留。
  assert.equal(maskWordInSentence("Abandon ship!", "abandon").masked, "A______ ship!");

  // 句中不存在 → 原样返回，不误伤。
  const missed = maskWordInSentence("Stay calm.", "vanish");
  assert.equal(missed.found, false);
  assert.equal(missed.masked, "Stay calm.");
  assert.equal(missed.blankCount, 0);
  assert.equal(missed.answer, "");

  // 多处命中：默认全藏，all:false 只藏第一处。
  assert.equal(maskWordInSentence("Plan the plan.", "plan").masked, "P___ the p___.");
  assert.equal(maskWordInSentence("Plan the plan.", "plan", { all: false }).masked, "P___ the plan.");

  assert.equal(maskWordInSentence("", "plan").found, false);
  assert.equal(maskWordInSentence("Plan it.", "").masked, "Plan it.");
});

check("v1.2 挖空题来自例句：无例句返回 null，词不在句中也如实标注未命中", () => {
  const cloze = buildVocabCloze(FULL_VOCAB_ENTRY);
  assert.ok(cloze);
  assert.equal(cloze.found, true);
  assert.equal(cloze.answer, "abandoned");
  assert.equal(cloze.masked, "He a________ the plan at the last minute.");
  assert.equal(buildVocabCloze({ ...FULL_VOCAB_ENTRY, example: "   " }), null);
  const miss = buildVocabCloze({ ...FULL_VOCAB_ENTRY, example: "The ship sailed away." });
  assert.equal(miss.found, false);
  assert.equal(miss.masked, "The ship sailed away.");
});

check("v1.2 拼写判题归一化：大小写 / 弯引号 / 破折号 / 空格 / 零宽 / 首尾标点", () => {
  assert.equal(normalizeSpellingAnswer("  Abandon.  "), "abandon");
  assert.equal(normalizeSpellingAnswer("don’t"), "don't");
  assert.equal(normalizeSpellingAnswer("well–being"), "well-being");
  assert.equal(normalizeSpellingAnswer("give   up"), "give up");
  assert.equal(normalizeSpellingAnswer("\u200BAbandon\u200B"), "abandon");
  assert.equal(normalizeSpellingAnswer("“Hello!”"), "hello");
  assert.equal(normalizeSpellingAnswer(null), "");

  assert.deepEqual(checkSpelling("Abandon.", "abandon"), {
    correct: true,
    normalized: "abandon",
    expected: "abandon",
    mismatchIndex: -1,
  });
  const wrong = checkSpelling("abandn", "abandon");
  assert.equal(wrong.correct, false);
  assert.equal(wrong.mismatchIndex, 5);
  assert.equal(isSpellingCorrect("abandon", "abandon"), true);
  assert.equal(checkSpelling("", "abandon").correct, false);

  // 多个可接受写法（英式 / 美式、连字符可选）。
  assert.equal(checkSpelling("colour", ["color", "colour"]).correct, true);
  assert.equal(checkSpelling("wellbeing", ["well-being"]).correct, false);

  // 变音符号默认算错，显式忽略后才等价。
  assert.equal(checkSpelling("cafe", "café").correct, false);
  assert.equal(checkSpelling("cafe", "café", { ignoreDiacritics: true }).correct, true);

  assert.equal(spellingHint("abandon"), "a______");
  assert.equal(spellingHint("abandon", 2), "ab_____");
  assert.equal(spellingHint("abandon", 99), "abandon");
  assert.equal(spellingHint(""), "");
});

check("v1.2 与词表导入互认：词书标签别名与导入器排版（正面音标、背面 > 例句）也能解析", () => {
  assert.equal(isVocabCard({ tags: ["单词"] }), true);
  assert.equal(vocabHasVocabTag(["生词"]), true);
  assert.equal(vocabHasVocabTag(["vocabulary"]), true);
  assert.equal(vocabHasVocabTag(["wordbook"]), true);
  assert.deepEqual(vocabTags(["单词", "cet6"]), ["vocab", "cet6"]);

  // vocabImport.ts 的 vocabDraft 排版：正面 word\n/phonetic/，背面 释义 + "> 例句"。
  const imported = parseVocabEntry("silicon\n/ˈsɪlɪkən/", "硅\n\n> Silicon is a semiconductor.");
  assert.equal(imported.word, "silicon");
  assert.equal(imported.phonetic, "/ˈsɪlɪkən/");
  assert.deepEqual(imported.meanings, ["硅"]);
  assert.equal(imported.example, "Silicon is a semiconductor.");

  // 开源词书里部分音标带引号（/'ɛmfəsaɪz/）或引号成对（/"..."/），都要识别并去掉引号。
  assert.equal(vocabPhoneticFromFront("emphasize\n/'ɛmfəsaɪz/"), "/ɛmfəsaɪz/");
  assert.equal(vocabPhoneticFromFront('emphasize\n/"ɛmfəsaɪz/"'), "/ɛmfəsaɪz/");
  assert.equal(vocabPhoneticFromFront("emphasize"), "");
  assert.equal(vocabPhoneticFromFront("emphasize\nnot a phonetic"), "");
});

check("v1.2 单词本搜索过滤：支持单词 / 释义 / 例句 / 标签多词匹配，空串返回全量", () => {
  const list = [
    vocabCard({ id: "v1", frontMd: "ubiquitous", backMd: "释义：无处不在的\n例句：Smartphones are ubiquitous.", tags: ["vocab", "cet6"] }),
    vocabCard({ id: "v2", frontMd: "meticulous", backMd: "释义：一丝不苟的\n音标：/məˈtɪkjələs/", tags: ["vocab", "ielts"] }),
    vocabCard({ id: "v3", frontMd: "resilient", backMd: "释义：有韧性的\n回跳：[[doc:d1#3]]", tags: ["vocab"] }),
  ];
  assert.equal(filterVocabCards(list, "").length, 3);
  assert.equal(filterVocabCards(list, "   ").length, 3);
  assert.deepEqual(filterVocabCards(list, "UBIQ").map((c) => c.id), ["v1"]);
  assert.deepEqual(filterVocabCards(list, "一丝不苟").map((c) => c.id), ["v2"]);
  assert.deepEqual(filterVocabCards(list, "ielts meticulous").map((c) => c.id), ["v2"]);
  assert.deepEqual(filterVocabCards(list, "smartphones cet6").map((c) => c.id), ["v1"]);
  assert.deepEqual(filterVocabCards(list, "不存在的词"), []);
});

check("v1.2 粘贴词单解析：支持 word - 释义、/音标/、裸单词与去重", () => {
  const pasted = [
    "ubiquitous - 无处不在的",
    "meticulous /məˈtɪkjələs/ 一丝不苟的",
    "resilient",
    "UBIQUITOUS - 重复词",
    "existingWord - 已存在",
  ].join("\n");
  const preview = buildPastedVocabPreview(pasted, ["existingword"]);
  assert.equal(preview.format, "lines");
  assert.equal(preview.newCount, 3);
  assert.equal(preview.duplicateCount, 2);
  assert.equal(preview.invalidCount, 0);
  assert.equal(preview.accepted[0].word, "ubiquitous");
  assert.equal(preview.accepted[0].meaning, "无处不在的");
  assert.equal(preview.accepted[1].phonetic, "/məˈtɪkjələs/");
  assert.equal(preview.accepted[2].word, "resilient");
  assert.equal(preview.accepted[2].meaning, "待补充释义");
});

check("v1.2 文章提词：过滤常见停用词与已有词、保留原文例句与频次", () => {
  const article =
    "Scientists developed a resilient semiconductor material. " +
    "The semiconductor remained resilient under extreme heat, and researchers praised its remarkable stability.";
  const res = extractArticleVocab(article, ["stability"]);
  assert.equal(res.existingCount, 1);
  const words = res.candidates.map((c) => c.word);
  assert.ok(words.includes("resilient"));
  assert.ok(words.includes("semiconductor"));
  assert.ok(words.includes("remarkable"));
  assert.ok(!words.includes("stability"), "已有词应跳过");
  assert.ok(!words.includes("under"), "停用词应跳过");
  const resilient = res.candidates.find((c) => c.word === "resilient");
  assert.equal(resilient.count, 2);
  assert.ok(resilient.example.includes("Scientists developed a resilient semiconductor material."));
  const entry = articleCandidateToEntry(resilient, ["论文精读"]);
  const draft = vocabDraft(entry, "c-vocab");
  assert.equal(draft.frontMd, "resilient");
  assert.ok(draft.backMd.includes("待补充释义"));
  assert.ok(draft.backMd.includes("Scientists developed"));
  assert.ok(draft.tags.includes("论文精读"));
});

check("v1.3 课表中枢：ICS 导入导出往返、CSV/WakeUp/AI JSON 解析与单双周/下节课计算", () => {
  const csv = "课程名称,星期,开始节次,结束节次,起始周,结束周,单双周,教室,老师\n高等数学,1,1,2,1,16,单,教一-203,张老师\n大学物理,3,3,4,1,16,双,理B-101,李老师\n";
  const csvSlots = parseWakeUpOrCsvTimetable(csv);
  assert.equal(csvSlots.length, 2);
  assert.equal(csvSlots[0].courseName, "高等数学");
  assert.equal(csvSlots[0].weekday, 1);
  assert.equal(csvSlots[0].weekType, "odd");
  assert.equal(csvSlots[0].location, "教一-203");
  assert.equal(csvSlots[1].weekType, "even");

  assert.equal(isSlotActiveInWeek(csvSlots[0], 1), true);
  assert.equal(isSlotActiveInWeek(csvSlots[0], 2), false);
  assert.equal(isSlotActiveInWeek(csvSlots[1], 2), true);

  const cfg = createDefaultTimetableConfig(new Date(2026, 8, 7)); // 2026-09-07 Monday
  cfg.semesterStart = "2026-09-07";
  cfg.slots = csvSlots;
  assert.equal(getCurrentSemesterWeek("2026-09-07", new Date(2026, 8, 7)), 1);
  assert.equal(getCurrentSemesterWeek("2026-09-07", new Date(2026, 8, 14)), 2);

  // Next class today (Week 1 Monday 07:30 -> 高等数学 08:00-09:40 upcoming)
  const next = getNextClassToday(cfg, new Date(2026, 8, 7, 7, 30, 0));
  assert.ok(next);
  assert.equal(next.status, "upcoming");
  assert.equal(next.slot.courseName, "高等数学");
  assert.equal(next.minutesUntil, 30);

  // ICS export + re-import roundtrip
  const ics = exportTimetableToIcs(cfg);
  assert.ok(ics.includes("BEGIN:VCALENDAR"));
  assert.ok(ics.includes("SUMMARY:高等数学"));
  const parsedIcs = parseIcsTimetable(ics);
  assert.equal(parsedIcs.slots.length, 2);
  assert.equal(parsedIcs.slots[0].courseName, "高等数学");
  assert.equal(parsedIcs.slots[0].location, "教一-203");

  // AI JSON extraction from markdown code block
  const aiRaw = "```json\n[{\"courseName\":\"线性代数\",\"weekday\":2,\"startPeriod\":3,\"endPeriod\":4,\"location\":\"教二-305\"}]\n```";
  const aiSlots = parseAiTimetableJson(aiRaw);
  assert.equal(aiSlots.length, 1);
  assert.equal(aiSlots[0].courseName, "线性代数");
  assert.equal(aiSlots[0].weekday, 2);
  assert.equal(aiSlots[0].startPeriod, 3);
  assert.equal(aiSlots[0].endPeriod, 4);
});

check("v1.4 作息时间：normalizePeriods 校验 HH:MM / 重排 index / 消除重叠 / 兜底默认", () => {
  // 空输入回落到默认作息（12 节，index 连续）
  const fallback = normalizePeriods([]);
  assert.equal(fallback.length, DEFAULT_PERIODS.length);
  assert.equal(fallback[0].index, 1);
  assert.equal(fallback[0].start, "08:00");
  assert.equal(fallback[fallback.length - 1].index, DEFAULT_PERIODS.length);

  // HH:MM 归一化与分钟互转
  assert.equal(normalizeHhmm("8:00"), "08:00");
  assert.equal(normalizeHhmm("08：05"), "08:05");
  assert.equal(normalizeHhmm("24:00"), null);
  assert.equal(normalizeHhmm("abc"), null);
  assert.equal(hhmmToMinutes("09:40"), 580);
  assert.equal(minutesToHhmm(580), "09:40");
  assert.ok(Number.isNaN(hhmmToMinutes("bad")));

  // 乱序 + 非法时间 + 结束早于开始 → 有序、不重叠、index 连续
  const cleaned = normalizePeriods([
    { index: 9, start: "08:00", end: "08:45" },
    { index: 9, start: "10:00", end: "10:45" },
    { index: 9, start: "25:00", end: "abc" },
    { index: 9, start: "09:40", end: "09:30" },
    { index: 9, start: "08:30", end: "09:00" },
  ]);
  assert.equal(cleaned.length, 5);
  cleaned.forEach((p, i) => {
    assert.equal(p.index, i + 1);
    assert.match(p.start, /^\d{2}:\d{2}$/);
    assert.match(p.end, /^\d{2}:\d{2}$/);
    assert.ok(hhmmToMinutes(p.end) > hhmmToMinutes(p.start));
    if (i > 0) assert.ok(hhmmToMinutes(p.start) >= hhmmToMinutes(cleaned[i - 1].end));
  });

  // 合法自定义作息保持原样，只重排 index
  const custom = normalizePeriods([
    { index: 1, start: "08:10", end: "08:55" },
    { index: 2, start: "09:05", end: "09:50" },
  ]);
  assert.deepEqual(custom, [
    { index: 1, start: "08:10", end: "08:55" },
    { index: 2, start: "09:05", end: "09:50" },
  ]);
});

check("v1.4 今日课表：getTodaySlots 按周次/星期/单双周筛选并按 startPeriod 升序", () => {
  const makeSlot = (courseName, weekday, startPeriod, endPeriod, startWeek, endWeek, weekType) => ({
    id: `t-${courseName}`,
    courseName,
    courseId: null,
    weekday,
    startPeriod,
    endPeriod,
    startWeek,
    endWeek,
    weekType,
    location: "",
    teacher: "",
    color: "#3d5d82",
  });
  const cfg = createDefaultTimetableConfig(new Date(2026, 8, 7));
  cfg.semesterStart = "2026-09-07"; // 周一
  cfg.totalWeeks = 18;
  cfg.slots = [
    makeSlot("线性代数", 1, 3, 4, 1, 16, "all"),
    makeSlot("高等数学", 1, 1, 2, 1, 16, "odd"),
    makeSlot("大学英语", 2, 1, 2, 1, 16, "all"),
    makeSlot("体育", 1, 5, 6, 1, 16, "even"),
  ];

  // 2026-09-07 周一 第 1 周：高数（单周 1-2 节）+ 线代（3-4 节），按 startPeriod 升序
  const mondayW1 = getTodaySlots(cfg, new Date(2026, 8, 7, 9, 0, 0));
  assert.deepEqual(mondayW1.map((s) => s.courseName), ["高等数学", "线性代数"]);
  // 第 2 周周一：高数（单周）停课，只剩线代 + 体育（双周）
  const mondayW2 = getTodaySlots(cfg, new Date(2026, 8, 14, 9, 0, 0));
  assert.deepEqual(mondayW2.map((s) => s.courseName), ["线性代数", "体育"]);
  // 周二：大学英语
  const tuesday = getTodaySlots(cfg, new Date(2026, 8, 8, 9, 0, 0));
  assert.deepEqual(tuesday.map((s) => s.courseName), ["大学英语"]);
  // 超出学期周次返回空数组
  assert.deepEqual(getTodaySlots(cfg, new Date(2027, 2, 1, 9, 0, 0)), []);
  // 空课表安全返回
  assert.deepEqual(getTodaySlots({ ...cfg, slots: [] }, new Date(2026, 8, 7)), []);
});

check("v1.4 网页课表：parseHtmlTimetable 解析 HTML 表格 / 文本 / 内嵌数据，失败给出明确提示", () => {
  // 1) 星期列 × 节次行 的 HTML 表格（含 rowspan 合并单元格）
  const htmlTable = `<html><body>
    <table class="kb">
      <tr><th>节次</th><th>周一</th><th>周二</th><th>周三</th><th>周四</th><th>周五</th></tr>
      <tr><td>第1-2节</td><td>高等数学<br>1-16周<br>教一-203<br>张老师</td><td></td><td></td><td></td><td></td></tr>
      <tr><td>第3-4节</td><td></td><td rowspan="2">大学物理<br>1-16周(双)<br>理B-101<br>李老师</td><td></td><td></td><td></td></tr>
      <tr><td>第5-6节</td><td></td><td></td><td></td><td></td><td></td></tr>
    </table>
  </body></html>`;
  const tableRes = parseHtmlTimetable(htmlTable);
  assert.equal(tableRes.slots.length, 2);
  const math = tableRes.slots.find((s) => s.courseName === "高等数学");
  const physics = tableRes.slots.find((s) => s.courseName === "大学物理");
  assert.ok(math && physics);
  assert.equal(math.weekday, 1);
  assert.equal(math.startPeriod, 1);
  assert.equal(math.endPeriod, 2);
  assert.equal(math.location, "教一-203");
  assert.equal(math.teacher, "张老师");
  assert.equal(math.weekType, "all");
  assert.equal(physics.weekday, 2);
  assert.equal(physics.startPeriod, 3);
  assert.equal(physics.endPeriod, 6); // rowspan 跨两行 → 3-6 节
  assert.equal(physics.weekType, "even");
  assert.equal(physics.location, "理B-101");

  // 1b) 纯中文地点（无数字）不应被拆成第二门课程
  const venueRes = parseHtmlTimetable(`<html><body><table>
    <tr><th>节次</th><th>周一</th><th>周二</th><th>周三</th><th>周四</th><th>周五</th></tr>
    <tr><td>第3-4节</td><td></td><td></td><td></td><td>体育<br>1-16周<br>体育馆<br>刘老师</td><td></td></tr>
  </table></body></html>`);
  assert.equal(venueRes.slots.length, 1);
  assert.equal(venueRes.slots[0].courseName, "体育");
  assert.equal(venueRes.slots[0].location, "体育馆");
  assert.equal(venueRes.slots[0].teacher, "刘老师");

  // 2) 纯文本模式：课程名 周次(单双) 教室 老师
  const textRes = parseHtmlTimetable("周一 第1-2节 高等数学 1-16周(单) 教一-203 张老师\n周三 第3-4节 线性代数 1-16周 教二-305 李老师");
  assert.equal(textRes.slots.length, 2);
  const tMath = textRes.slots.find((s) => s.courseName === "高等数学");
  const tLinear = textRes.slots.find((s) => s.courseName === "线性代数");
  assert.ok(tMath && tLinear);
  assert.equal(tMath.weekday, 1);
  assert.equal(tMath.startPeriod, 1);
  assert.equal(tMath.endPeriod, 2);
  assert.equal(tMath.weekType, "odd");
  assert.equal(tMath.startWeek, 1);
  assert.equal(tMath.endWeek, 16);
  assert.equal(tMath.location, "教一-203");
  assert.equal(tLinear.weekday, 3);
  assert.equal(tLinear.startPeriod, 3);
  assert.equal(tLinear.endPeriod, 4);
  assert.equal(tLinear.location, "教二-305");

  // 3) 网页内嵌 JSON（容器对象包装的 courses 列表）
  const embeddedJson = `<html><body><script>window.__KB__ = {"courses":[{"courseName":"数据结构","weekday":4,"startPeriod":5,"endPeriod":6,"location":"信A-201","teacher":"王老师"}]};</script></body></html>`;
  const jsonRes = parseHtmlTimetable(embeddedJson);
  assert.equal(jsonRes.slots.length, 1);
  assert.equal(jsonRes.slots[0].courseName, "数据结构");
  assert.equal(jsonRes.slots[0].weekday, 4);
  assert.equal(jsonRes.slots[0].startPeriod, 5);

  // 4) 网页内嵌 .ics
  const cfg = createDefaultTimetableConfig(new Date(2026, 8, 7));
  cfg.semesterStart = "2026-09-07";
  cfg.slots = [
    {
      id: "s-1",
      courseName: "概率论",
      courseId: null,
      weekday: 5,
      startPeriod: 1,
      endPeriod: 2,
      startWeek: 1,
      endWeek: 16,
      weekType: "all",
      location: "教三-101",
      teacher: "赵老师",
      color: "#2f6f58",
    },
  ];
  const icsHtml = `<html><body><pre>${exportTimetableToIcs(cfg)}</pre></body></html>`;
  const icsRes = parseHtmlTimetable(icsHtml);
  assert.equal(icsRes.slots.length, 1);
  assert.equal(icsRes.slots[0].courseName, "概率论");

  // 5) 解析不出内容时返回空数组 + 明确提示
  const emptyRes = parseHtmlTimetable("<html><body><div>请登录后查看课表</div></body></html>");
  assert.equal(emptyRes.slots.length, 0);
  assert.ok(typeof emptyRes.message === "string" && emptyRes.message.length > 0);
  const blankRes = parseHtmlTimetable("   ");
  assert.equal(blankRes.slots.length, 0);
  assert.ok(typeof blankRes.message === "string" && blankRes.message.includes("空"));
});

check("v1.6 课表网页导入：上午/下午/晚上分组列 + 跨行课程格不串列，多段周次拆分，教师/地点/课程名分离", () => {
  // 还原强智系教务课表：左侧「时间」列用 rowspan 合并 4 行（上午/下午/晚上）+「节次」列 1-12，
  // 课程格只在起始节次出现一次（rowspan 合并），从分组第二行开始的课程格此前会整体左移一列。
  const rows = [];
  for (let p = 1; p <= 12; p += 1) {
    const cells = [];
    const dayCells = { 1: "", 2: "", 3: "" };
    if (p === 1) cells.push(`<td rowspan="4">上午</td>`);
    if (p === 5) cells.push(`<td rowspan="4">下午</td>`);
    if (p === 9) cells.push(`<td rowspan="4">晚上</td>`);
    cells.push(`<td>${p}</td>`);
    const mon = { 5: [4, "电子产品制造T1｛ 4-5、7-9、11-13周[教师:付蔚,地点:仙桃数据谷C205]｝"], 9: [3, "模式识别理论与技术T2｛ 3-18周[教师:古长军,地点:仙桃数据谷C304]｝"] };
    const tue = { 3: [2, "新时代中国特色社会主义理论与实践T2｛ 3-17周[教师:何晓亮,地点:仙桃数据谷C205]｝"], 5: [2, "ICT学术英语T3｛ 3-18周[教师:雷雪梅,地点:仙桃数据谷C211]｝"], 9: [3, "线性系统理论T1｛ 3-18周[教师:蔡林沁,地点:仙桃数据谷C304]｝"] };
    const wed = { 5: [3, "矩阵分析T1｛ 2-17周[教师:秦超,地点:仙桃数据谷C205]｝"] };
    const sun = { 3: [2, "新时代中国特色社会主义理论与实践T2｛ 16周[教师:何晓亮,地点:仙桃数据谷C211]｝"] };
    const emit = (spec) => {
      if (spec[p]) cells.push(`<td rowspan="${spec[p][0]}">${spec[p][1]}</td>`);
      else if (!Object.keys(spec).some((k) => Number(k) < p && Number(k) + spec[k][0] > p)) cells.push("<td>&nbsp;</td>");
    };
    emit(mon);
    emit(tue);
    emit(wed);
    cells.push("<td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td>");
    emit(sun);
    rows.push(`<tr>${cells.join("")}</tr>`);
  }
  const html = `<html><body>
    <div class="ui_border ui_state_visible"><table><tr><td><div class="ui_title">系统通知</div></td></tr></table></div>
    <table id="ctl00_contentParent_dgListWs" border="1">
      <tr><th>时间</th><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th><th>星期六</th><th>星期日</th></tr>
      ${rows.join("\n")}
    </table>
  </body></html>`;
  const res = parseHtmlTimetable(html);
  assert.equal(res.slots.length, 9); // 电子产品制造T1 的「4-5、7-9、11-13周」拆为 3 条，其余 6 格各 1 条
  const find = (name, extra) =>
    res.slots.find((s) => s.courseName === name && (!extra || Object.entries(extra).every(([k, v]) => s[k] === v)));
  const theoryTue = find("新时代中国特色社会主义理论与实践T2", { weekday: 2, startPeriod: 3, endPeriod: 4, startWeek: 3, endWeek: 17 });
  assert.ok(theoryTue, "周二 3-17 周的新时代课程应落在星期二（不能因 rowspan 分组左移到星期一）");
  assert.equal(theoryTue.location, "仙桃数据谷C205");
  assert.equal(theoryTue.teacher, "何晓亮");
  const theorySun = find("新时代中国特色社会主义理论与实践T2", { weekday: 7, startWeek: 16, endWeek: 16 });
  assert.ok(theorySun, "周日 16 周的课程应落在星期日（不能左移到星期六）");
  assert.equal(theorySun.location, "仙桃数据谷C211");
  for (const [sw, ew] of [[4, 5], [7, 9], [11, 13]]) {
    const t = find("电子产品制造T1", { weekday: 1, startPeriod: 5, endPeriod: 8, startWeek: sw, endWeek: ew });
    assert.ok(t, `电子产品制造T1 应拆出独立时段 ${sw}-${ew} 周`);
    assert.equal(t.teacher, "付蔚");
    assert.equal(t.location, "仙桃数据谷C205");
  }
  const ict = find("ICT学术英语T3", { weekday: 2, startPeriod: 5, endPeriod: 6, startWeek: 3, endWeek: 18 });
  assert.ok(ict);
  assert.equal(ict.teacher, "雷雪梅");
  const matrix = find("矩阵分析T1", { weekday: 3, startPeriod: 5, endPeriod: 7, startWeek: 2, endWeek: 17 });
  assert.ok(matrix);
  assert.equal(matrix.location, "仙桃数据谷C205");
  const pattern = find("模式识别理论与技术T2", { weekday: 1, startPeriod: 9, endPeriod: 11 });
  assert.ok(pattern && pattern.teacher === "古长军" && pattern.location === "仙桃数据谷C304");
  const linear = find("线性系统理论T1", { weekday: 2, startPeriod: 9, endPeriod: 11 });
  assert.ok(linear && linear.teacher === "蔡林沁" && linear.location === "仙桃数据谷C304");
  // 课程名不应混入教师 / 地点 / 括号残片
  assert.ok(res.slots.every((s) => !/[｛｝\[\]【】]|何晓亮|付蔚|仙桃/.test(s.courseName)));
});

check("v2.4 太简单斩杀：斩杀标签幂等增删、队列/统计/新词排除、斩杀线按字母数筛选", () => {
  // 标签工具：加 / 去「斩杀」都不破坏原有词书标签，且只保留一个
  assert.equal(VOCAB_KILLED_TAG, "斩杀");
  assert.equal(isVocabKilledTag("斩杀"), true);
  assert.equal(isVocabKilledTag("# 斩杀 "), true);
  assert.equal(isVocabKilledTag("CET6"), false);
  assert.deepEqual(withVocabKilled(["vocab", "CET6"], true), ["vocab", "CET6", "斩杀"]);
  assert.deepEqual(withVocabKilled(["vocab", "斩杀", "CET6", "斩杀"], true), ["vocab", "CET6", "斩杀"]);
  assert.deepEqual(withVocabKilled(["vocab", "CET6", "斩杀"], false), ["vocab", "CET6"]);
  assert.deepEqual(withVocabKilled(null, true), ["斩杀"]);
  assert.equal(isVocabKilled({ tags: ["vocab", "斩杀"] }), true);
  assert.equal(isVocabKilled({ tags: ["vocab"] }), false);

  // 斩杀后的词：不进背诵队列、不算待复习 / 新词 / 到期
  const cards = [
    vocabCard({ id: "a", frontMd: "a\n/eɪ/", due: null, reps: 0 }),
    vocabCard({ id: "an", frontMd: "an\n/æn/", due: null, reps: 0 }),
    vocabCard({ id: "apple", frontMd: "apple\n/ˈæpl/", due: vocabIso(-2 * DAY), reps: 2, createdAt: vocabIso(-5 * DAY) }),
    vocabCard({ id: "killed-old", frontMd: "the\n/ðə/", due: vocabIso(-5 * DAY), reps: 3, createdAt: vocabIso(-9 * DAY), tags: ["vocab", "斩杀"] }),
    vocabCard({ id: "other", tags: ["cet6"], due: null }),
  ];
  // 斩杀后的 killed-old / 非单词本 other 都不在队列里
  const queueIds = buildVocabQueue(cards, { now: VOCAB_NOW, limit: 10 }).map((c) => c.id);
  assert.deepEqual(queueIds.sort(), ["a", "an", "apple"]);
  const stats = computeVocabToday(cards, { now: VOCAB_NOW, dailyGoal: 10 });
  assert.equal(stats.total, 3);
  assert.equal(stats.due, 1);
  assert.equal(stats.newWords, 2);
  assert.deepEqual(stats.queue.map((c) => c.id).sort(), ["a", "an", "apple"]);

  // 斩杀线：按字母数（只数字母），带连字符/撇号的词也算；已斩杀的不重复命中，非英文词不参与
  assert.equal(VOCAB_KILL_LINE_OPTIONS.join(","), "2,3,4");
  assert.equal(vocabLetterCount("a"), 1);
  assert.equal(vocabLetterCount("may's"), 4);
  assert.equal(vocabLetterCount("TV-show"), 6);
  assert.equal(vocabLetterCount(""), 0);
  assert.deepEqual(pickVocabKillLine(cards, 2).map((c) => c.id).sort(), ["a", "an"]);
  assert.deepEqual(pickVocabKillLine(cards, 3).map((c) => c.id).sort(), ["a", "an"]);
  const line3 = [
    ...cards,
    vocabCard({ id: "the2", frontMd: "the\n/ðə/" }),
    vocabCard({ id: "co-op", frontMd: "co-op" }),
    vocabCard({ id: "junk", frontMd: "a1" }),
    vocabCard({ id: "phrase", frontMd: "as to" }),
  ];
  assert.deepEqual(pickVocabKillLine(line3, 2).map((c) => c.id).sort(), ["a", "an"]);
  assert.deepEqual(pickVocabKillLine(line3, 3).map((c) => c.id).sort(), ["a", "an", "the2"]);
  assert.deepEqual(pickVocabKillLine(line3, 4).map((c) => c.id).sort(), ["a", "an", "co-op", "the2"]);
  assert.equal(pickVocabKillLine(line3, 4).some((c) => c.id === "junk" || c.id === "phrase"), false);
});

check("v2.4 单词本新词按每日目标逐日解锁，10 分钟到期词优先回流", () => {
  const newCards = Array.from({ length: 30 }, (_, i) =>
    vocabCard({
      id: `new-${i + 1}`,
      frontMd: `word${i + 1}\n/word/`,
      due: null,
      reps: 0,
      createdAt: vocabIso((-10 + i * 0.01) * DAY),
    }),
  );
  // 10 分钟前点了「模糊」：已计今日已复习 1，但 10 分钟后重新到期，必须排今日队列最前。
  const fuzzy = vocabCard({
    id: "fuzzy",
    frontMd: "favorable\n/favorable/",
    due: vocabIso(-60 * 1000),
    reps: 1,
    state: 1,
    lastReview: vocabIso(-11 * 60 * 1000),
    createdAt: vocabIso(-20 * DAY),
  });

  const stats = computeVocabToday([fuzzy, ...newCards], { now: VOCAB_NOW, dailyGoal: 10 });
  assert.equal(stats.newWords, 30);
  assert.equal(stats.due, 1);
  assert.equal(stats.reviewedToday, 1);
  assert.equal(stats.todayNew, 8); // 目标 10 - 已复习 1 - 待复习 1
  assert.equal(stats.queue.length, 9);
  assert.equal(stats.queue[0].id, "fuzzy");
  assert.deepEqual(
    stats.queue.slice(1).map((card) => card.id),
    ["new-1", "new-2", "new-3", "new-4", "new-5", "new-6", "new-7", "new-8"],
  );
  assert.equal(stats.remaining, 9);
  assert.equal(stats.todayPlan, 10);
  assert.equal(stats.progress, 10);

  // 未解锁的新词不在今日队列里；仅按日期推进（次日 0 已复习）也只解锁目标数量的新词。
  const nextDay = computeVocabToday([...newCards], {
    now: new Date(VOCAB_NOW.getTime() + DAY),
    dailyGoal: 10,
  });
  assert.equal(nextDay.due, 0);
  assert.equal(nextDay.reviewedToday, 0);
  assert.equal(nextDay.todayNew, 10);
  assert.equal(nextDay.queue.length, 10);
  assert.equal(nextDay.queue[0].id, "new-1");
  assert.equal(nextDay.queue[9].id, "new-10");
});

check("v2.4 旧库导入的新词 due=创建时间 仍按新词解锁，10 分钟回流词不会被埋到最后", () => {
  const importAt = vocabIso(-3 * DAY);
  // 真实旧库数据：批量导入把 due 写成了创建时间，reps 仍是 0、从没复习过。
  const imported = Array.from({ length: 30 }, (_, i) =>
    vocabCard({
      id: `imported-${String(i + 1).padStart(2, "0")}`,
      frontMd: `word${i + 1}\n/word/`,
      due: importAt,
      reps: 0,
      state: 0,
      lastReview: null,
      createdAt: importAt,
    }),
  );
  // 点过「不认识」的词：due（10 分钟后回流到期）比导入时间晚，但它是待复习旧词，必须排在新词前面。
  const relearn = vocabCard({
    id: "relearn",
    frontMd: "abandon\n/əˈbændən/",
    due: vocabIso(-60 * 1000),
    reps: 1,
    state: 1,
    lastReview: vocabIso(-11 * 60 * 1000),
    createdAt: importAt,
  });
  const stats = computeVocabToday([...imported, relearn], { now: VOCAB_NOW, dailyGoal: 10 });
  assert.equal(stats.total, 31);
  assert.equal(stats.newWords, 30, "从没复习过的导入词必须算新词，而不是待复习");
  assert.equal(stats.due, 1, "只有真正评过分的到期词才算待复习");
  assert.equal(stats.reviewedToday, 1);
  assert.equal(stats.todayNew, 8); // 目标 10 - 已复习 1 - 待复习 1
  assert.equal(stats.queue.length, 9);
  assert.equal(stats.queue[0].id, "relearn", "10 分钟回流到期词必须排今日队列最前，不能排到队尾");
  assert.deepEqual(
    stats.queue.slice(1).map((card) => card.id),
    ["imported-01", "imported-02", "imported-03", "imported-04", "imported-05", "imported-06", "imported-07", "imported-08"],
  );

  // 次日：未复习的导入词继续按每日目标只解锁 10 个，而不是整本 30 个一次性全塞进今日队列。
  const nextDay = computeVocabToday(imported, {
    now: new Date(VOCAB_NOW.getTime() + DAY),
    dailyGoal: 10,
  });
  assert.equal(nextDay.due, 0);
  assert.equal(nextDay.newWords, 30);
  assert.equal(nextDay.todayNew, 10);
  assert.equal(nextDay.queue.length, 10);
  assert.equal(nextDay.queue[0].id, "imported-01");
  assert.equal(nextDay.queue[9].id, "imported-10");
});

// ---------------------------------------------------------------------------
}
