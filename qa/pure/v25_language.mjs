// v2.5.0 顺带项：「英语学习」泛化为「外语学习」纯函数用例。
import { pureEnv } from "./env.mjs";

const {
  assert,
  check,
  checkAsync,
  vocabFakeStore,
  LEARNING_LANGUAGES,
  LEARNING_LANGUAGE_EVENT,
  LEARNING_LANGUAGE_STORAGE_KEY,
  normalizeLearningLanguage,
  readLearningLanguage,
  saveLearningLanguage,
  learningLanguageProfile,
  isTargetSingleWord,
  looksTargetText,
  isMostlyTargetLanguage,
  targetWordRegexSource,
  countTargetScriptChars,
  normalizeSpeechLang,
  resolveSpeechLang,
  speechLangCandidates,
  isSingleEnglishWord,
  looksEnglishText,
  tokenizeArticleParagraphs,
  buildWritingCorrectionPrompt,
  lookupWord,
  extractReadableMarkdownFromHtml,
} = pureEnv;

check("v2.5.0 外语学习：学习语种默认 en（不写库、仅本机 localStorage），四语种档案齐全", () => {
  const store = new Map();
  const fake = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  assert.equal(readLearningLanguage(fake), "en");
  assert.equal(normalizeLearningLanguage(""), "en");
  assert.equal(normalizeLearningLanguage("unknown"), "en");
  assert.equal(normalizeLearningLanguage("ja"), "ja");
  assert.equal(normalizeLearningLanguage("de-DE"), "de");
  assert.equal(normalizeLearningLanguage("RU"), "ru");
  assert.equal(saveLearningLanguage("ja", fake), "ja");
  assert.equal(fake.getItem(LEARNING_LANGUAGE_STORAGE_KEY), "ja");
  assert.equal(readLearningLanguage(fake), "ja");
  assert.deepEqual(LEARNING_LANGUAGES.map((p) => p.id), ["en", "ja", "ru", "de"]);
  assert.equal(LEARNING_LANGUAGE_STORAGE_KEY, "noteforge:learning-language");
  assert.ok(LEARNING_LANGUAGE_EVENT.includes("learning-language"));
});

check("v2.5.0 外语学习：en 档案文案与原界面逐字一致（单词本中心 / 英文精读 / 英文写作批改 / 离线英语语音包）", () => {
  const en = learningLanguageProfile("en");
  assert.equal(en.hubTitle, "单词本中心");
  assert.equal(en.hubSubtitle, "背单词与英文精读都在这里，和课程空间互不干扰");
  assert.equal(en.practiceTab, "背单词");
  assert.equal(en.readingTab, "英文精读");
  assert.equal(en.readingLabel, "英文精读");
  assert.equal(en.writingLabel, "英文写作 / 翻译批改");
  assert.equal(en.writingTitlePrefix, "英文写作批改");
  assert.deepEqual(en.writingTags, ["英文写作", "写作批改"]);
  assert.equal(en.offlineVoiceHint, "当前设备没有可用的离线英语语音包");
  assert.equal(en.clipLabelOk, "英文为主 · 可送入精读");
  assert.equal(en.clipLabelReject, "非英文为主");
  assert.equal(en.articlePureLabel, "纯英文");
  assert.equal(en.hasOfflineEnglishAssets, true);
  assert.equal(en.ttsLang, "en-US");
  assert.equal(learningLanguageProfile("ja").hubTitle, "外语学习中心");
  assert.equal(learningLanguageProfile("ja").readingTab, "日文精读");
  assert.equal(learningLanguageProfile("ru").readingTab, "俄文精读");
  assert.equal(learningLanguageProfile("de").readingTab, "德文精读");
  assert.ok(learningLanguageProfile("de").offlineDictNotice.includes("暂无本地词典"));
  assert.equal(learningLanguageProfile("ja").hasOfflineEnglishAssets, false);
});

check("v2.5.0 外语学习：TTS 语种候选与字符集自动识别（ja/ru/de），en 原有行为不变", () => {
  assert.equal(normalizeSpeechLang("ja"), "ja-JP");
  assert.equal(normalizeSpeechLang("ru"), "ru-RU");
  assert.equal(normalizeSpeechLang("de"), "de-DE");
  assert.deepEqual(speechLangCandidates("ja-JP").slice(0, 2), ["ja-JP", "ja"]);
  assert.deepEqual(speechLangCandidates("de-DE").slice(0, 4), ["de-DE", "de-AT", "de-CH", "de"]);
  assert.deepEqual(speechLangCandidates("ru-RU").slice(0, 2), ["ru-RU", "ru"]);
  assert.deepEqual(speechLangCandidates("en-US").slice(0, 3), ["en-US", "en-GB", "en"]);
  assert.equal(resolveSpeechLang("こんにちは、今日はいい天気ですね。"), "ja-JP");
  assert.equal(resolveSpeechLang("Привет, как дела сегодня?"), "ru-RU");
  assert.equal(resolveSpeechLang("Hello world, this is NoteForge."), "en-US");
  assert.equal(resolveSpeechLang("中文段落"), "zh-CN");
  assert.equal(resolveSpeechLang("こんにちは", "de"), "de-DE");
});

check("v2.5.0 外语学习：判单词 / 判语种（en 正则不变，de 支持变音符号，ru 西里尔，ja 假名汉字块）", () => {
  // en 与原实现逐字一致
  assert.equal(isSingleEnglishWord("hello"), true);
  assert.equal(isSingleEnglishWord("café"), false);
  assert.equal(isSingleEnglishWord("don't"), true);
  assert.equal(isSingleEnglishWord("hello", "en"), true);
  assert.equal(looksEnglishText("This is an English paragraph."), true);
  assert.equal(looksEnglishText("这是中文"), false);
  assert.equal(isSingleEnglishWord("Straße", "de"), true);
  assert.equal(isSingleEnglishWord("über", "de"), true);
  assert.equal(isSingleEnglishWord("привет", "ru"), true);
  assert.equal(isSingleEnglishWord("こんにちは", "ja"), true);
  assert.equal(isSingleEnglishWord("勉強", "ja"), true);
  assert.equal(looksEnglishText("Guten Morgen, wie geht es Ihnen heute?", "de"), true);
  assert.equal(looksEnglishText("Привет, это русский текст для проверки.", "ru"), true);
  assert.equal(looksEnglishText("これは日本語の文章です。", "ja"), true);
  assert.equal(looksEnglishText("这是中文段落不应该识别为俄语", "ru"), false);
  assert.equal(isTargetSingleWord("hello", "ja"), false);
  assert.equal(looksTargetText("Это тестовый русский текст", "ru"), true);
  assert.equal(isMostlyTargetLanguage("Привет это довольно длинный русский текст для статьи", "ru", 10), true);
  assert.equal(isMostlyTargetLanguage("This is a fairly long English article body.", "en", 10), true);
  assert.ok(countTargetScriptChars("äöüß", "de") === 4);
  assert.ok(targetWordRegexSource("ru").includes("0400"));
});

check("v2.5.0 外语学习：文章分词按语种走（en 不变，de/ru/ja 可切出单词 token）", () => {
  const en = tokenizeArticleParagraphs("Hello, world!");
  assert.deepEqual(
    en[0].tokens.filter((t) => t.type === "word").map((t) => t.word),
    ["hello", "world"],
  );
  const de = tokenizeArticleParagraphs("Guten Morgen, Straße und Bäume.", "de");
  assert.ok(de[0].tokens.some((t) => t.type === "word" && t.word === "straße"));
  const ru = tokenizeArticleParagraphs("Привет мир", "ru");
  assert.ok(ru[0].tokens.some((t) => t.type === "word" && t.word === "привет"));
  const ja = tokenizeArticleParagraphs("こんにちは世界", "ja");
  assert.ok(ja[0].tokens.some((t) => t.type === "word"));
});

check("v2.5.0 外语学习：写作批改提示词按语种切换（en 原文不变）", () => {
  const en = buildWritingCorrectionPrompt("I very like it.", "ielts", "en");
  assert.ok(en.includes("你是资深的英语写作与翻译批改老师"));
  assert.ok(en.includes("英文习作："));
  assert.ok(en.includes("雅思"));
  const ja = buildWritingCorrectionPrompt("私は学生です。", "cet", "ja");
  assert.ok(ja.includes("日语写作与翻译批改老师"));
  assert.ok(ja.includes("日文习作："));
  assert.ok(!ja.includes("英文习作"));
  const de = buildWritingCorrectionPrompt("Ich bin Student.", "cet", "de");
  assert.ok(de.includes("德语写作与翻译批改老师"));
  assert.ok(de.includes("ä/ö/ü/ß"));
});

await checkAsync("v2.5.0 外语学习：非英语查词跳过离线英汉词典与英文在线词典，诚实提示「暂无本地词典」，配 AI 时走 AI 释义", async () => {
  let offlineCalled = 0;
  let onlineCalled = 0;
  const providers = {
    lookupOfflineDict: async () => {
      offlineCalled += 1;
      return { word: "привет", phonetic: "", translation: "n. 问候", definition: "" };
    },
    lookupOnline: async () => {
      onlineCalled += 1;
      return "{}";
    },
  };
  await assert.rejects(
    () => lookupWord("Привет", "Привет, мир!", [], providers, vocabFakeStore(), "ru"),
    /暂无本地词典/,
  );
  assert.equal(offlineCalled, 0);
  assert.equal(onlineCalled, 0);

  const aiProviders = {
    ...providers,
    listAiProviders: async () => [{ id: "p1", name: "测试模型", isDefault: true }],
    aiChat: async () =>
      JSON.stringify({
        phonetic: "приве́т",
        partOfSpeech: "interj.",
        meaning: "你好",
        exampleTranslation: "你好，世界！",
      }),
  };
  const result = await lookupWord("Привет", "Привет, мир!", [], aiProviders, vocabFakeStore(), "ru");
  assert.equal(result.source, "ai");
  assert.equal(result.chineseMeaning, "你好");
  assert.ok(result.notice.includes("暂无本地词典"));
  assert.equal(offlineCalled, 0);
  assert.equal(onlineCalled, 0);
});

await checkAsync("v2.5.0 外语学习：网页剪藏语种占比判定按当前学习语种（俄文页 en 不通过、ru 通过）", async () => {
  const html =
    "<html><body><article><h1>Новости</h1><p>Сегодня мы расскажем о новых открытиях в науке и технике.</p></article></body></html>";
  const en = extractReadableMarkdownFromHtml(html, "https://example.com/a");
  assert.equal(en.isMostlyEnglish, false);
  const ru = extractReadableMarkdownFromHtml(html, "https://example.com/a", "ru");
  assert.equal(ru.isMostlyEnglish, true);
});
