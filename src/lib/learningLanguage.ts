/**
 * v2.5.0 顺带项：「英语学习」泛化为「外语学习」。
 * - 仅按设备生效的 localStorage 偏好（`noteforge:learning-language`），默认 `en`；
 * - 不写库、不参与任何跨端同步；零 schema 变更；
 * - 默认英语（en）下所有文案、正则与查词判定与原实现逐字一致；
 * - 纯模块（不依赖 React / Tauri），可被 qa/pure 直接 import 测试。
 */
export type LearningLanguageId = "en" | "ja" | "ru" | "de";

export const LEARNING_LANGUAGE_STORAGE_KEY = "noteforge:learning-language";
export const LEARNING_LANGUAGE_EVENT = "noteforge:learning-language-change";

export interface LearningLanguageProfile {
  id: LearningLanguageId;
  /** 语言中文名：英语 / 日语 / 俄语 / 德语 */
  label: string;
  /** 用于「英文精读」「英文习作」等偏正短语的短名：英文 / 日文 / 俄文 / 德文 */
  shortName: string;
  /** 离线词典 / 词频 / 本地词书是否可用（仅英语首期可用，其它语种降级走 AI / 在线词典并诚实提示） */
  hasOfflineEnglishAssets: boolean;
  ttsLang: string;
  speechCandidates: string[];
  /** 单词本中心标题与副标题（en 下与原界面逐字一致） */
  hubTitle: string;
  hubSubtitle: string;
  practiceTab: string;
  readingTab: string;
  readingLabel: string;
  /** 顶部「本页精读」等入口文案 */
  readingActionLabel: string;
  /** 写作 / 翻译批改 */
  writingLabel: string;
  writingTitlePrefix: string;
  writingSystemPrompt: string;
  writingTags: string[];
  writingStandard: string;
  writingPlaceholder: string;
  writingEmptyError: string;
  /** 精读 / 导入 / 查词提示 */
  articleDefaultTag: string;
  articleEmptyHint: string;
  articleSideHint: string;
  articlePureLabel: string;
  articleImportPlaceholder: string;
  articleImportEmptyError: string;
  articlePastePlaceholder: string;
  clipLabelOk: string;
  clipLabelReject: string;
  rssOpenHint: string;
  offlineVoiceHint: string;
  offlineDictNotice: string;
  wordNoun: string;
  aiTeacherRole: string;
  aiPhoneticHint: string;
  aiWordPromptPrefix: string;
  wordExtractEmptyHint: string;
  vocabPastePlaceholder: string;
  vocabPasteHint: string;
}

const EN_PROFILE: LearningLanguageProfile = {
  id: "en",
  label: "英语",
  shortName: "英文",
  hasOfflineEnglishAssets: true,
  ttsLang: "en-US",
  speechCandidates: ["en-US", "en-GB"],
  hubTitle: "单词本中心",
  hubSubtitle: "背单词与英文精读都在这里，和课程空间互不干扰",
  practiceTab: "背单词",
  readingTab: "英文精读",
  readingLabel: "英文精读",
  readingActionLabel: "本页精读",
  writingLabel: "英文写作 / 翻译批改",
  writingTitlePrefix: "英文写作批改",
  writingSystemPrompt: "你是专业的英语写作批改老师，只输出 Markdown 批改结果。",
  writingTags: ["英文写作", "写作批改"],
  writingStandard: "四六级 / 考研英语 / 雅思 / 学术论文",
  writingPlaceholder: "粘贴你的英文作文 / 翻译段落…",
  writingEmptyError: "请先输入要批改的英文段落",
  articleDefaultTag: "英文精读",
  articleEmptyHint:
    "课程空间里还没有可读的文本笔记或 .txt / .md 文档；可在课程「笔记」里新建一篇英文笔记，或导入文本文件。",
  articleSideHint: "点击左侧任意英文单词即可在此秒查释义",
  articlePureLabel: "纯英文",
  articleImportPlaceholder: "粘贴英文文章，段落之间用空行分隔…",
  articleImportEmptyError: "请先粘贴英文文章内容，或导入 .txt / .md 文件",
  articlePastePlaceholder: "粘贴一段英文文章、论文摘要或阅读材料，系统会自动提取生词并附带原文例句…",
  clipLabelOk: "英文为主 · 可送入精读",
  clipLabelReject: "非英文为主",
  rssOpenHint: "点任意文章会自动抓取清洗正文并直接打开英文精读。",
  offlineVoiceHint: "当前设备没有可用的离线英语语音包",
  offlineDictNotice: "",
  wordNoun: "英文单词",
  aiTeacherRole: "英语学习词典与精读老师",
  aiPhoneticHint: "含斜杠的国际音标",
  aiWordPromptPrefix: "你是英语学习词典与精读老师",
  wordExtractEmptyHint: "没有从文本里提取到新的英文生词，请粘贴英文段落或上传英文文章",
  vocabPastePlaceholder: "粘贴一段英文文章、论文摘要或阅读材料，系统会自动提取生词并附带原文例句…",
  vocabPasteHint: "粘贴任意英文文章或上传 .txt/.md，自动抓取生词并保留原文语境例句，勾选后一键入词卡。",
};

const JA_PROFILE: LearningLanguageProfile = {
  id: "ja",
  label: "日语",
  shortName: "日文",
  hasOfflineEnglishAssets: false,
  ttsLang: "ja-JP",
  speechCandidates: ["ja-JP"],
  hubTitle: "外语学习中心",
  hubSubtitle: "背单词与日文精读都在这里，和课程空间互不干扰",
  practiceTab: "背单词",
  readingTab: "日文精读",
  readingLabel: "日文精读",
  readingActionLabel: "本页精读",
  writingLabel: "日文写作 / 翻译批改",
  writingTitlePrefix: "日文写作批改",
  writingSystemPrompt: "你是专业的日语写作批改老师，只输出 Markdown 批改结果。",
  writingTags: ["日文写作", "写作批改"],
  writingStandard: "JLPT N5–N1 常见写作与翻译要求",
  writingPlaceholder: "粘贴你的日文作文 / 翻译段落…",
  writingEmptyError: "请先输入要批改的日文段落",
  articleDefaultTag: "日文精读",
  articleEmptyHint:
    "课程空间里还没有可读的文本笔记或 .txt / .md 文档；可在课程「笔记」里新建一篇日文笔记，或导入文本文件。",
  articleSideHint: "点击左侧任意日文单词即可在此秒查释义",
  articlePureLabel: "纯日文",
  articleImportPlaceholder: "粘贴日文文章，段落之间用空行分隔…",
  articleImportEmptyError: "请先粘贴日文文章内容，或导入 .txt / .md 文件",
  articlePastePlaceholder: "粘贴一段日文文章或阅读材料，系统会自动提取生词并附带原文例句…",
  clipLabelOk: "日文为主 · 可送入精读",
  clipLabelReject: "非日文为主",
  rssOpenHint: "点任意文章会自动抓取清洗正文并直接打开日文精读。",
  offlineVoiceHint: "当前设备没有可用的离线日语语音包",
  offlineDictNotice: "暂无本地词典（离线词典与本地词书尚未接入该语种），本条释义来自 AI / 在线词典",
  wordNoun: "日文单词",
  aiTeacherRole: "日语学习词典与精读老师",
  aiPhoneticHint: "假名读音（含罗马音或平假名标音）",
  aiWordPromptPrefix: "你是日语学习词典与精读老师（日语无空格，按整词或假名块降级处理）",
  wordExtractEmptyHint: "没有从文本里提取到新的日文生词，请粘贴日文段落或上传日文文章",
  vocabPastePlaceholder: "粘贴一段日文文章或阅读材料，系统会自动提取生词并附带原文例句…",
  vocabPasteHint: "粘贴任意日文文章或上传 .txt/.md，自动抓取生词并保留原文语境例句，勾选后一键入词卡。",
};

const RU_PROFILE: LearningLanguageProfile = {
  id: "ru",
  label: "俄语",
  shortName: "俄文",
  hasOfflineEnglishAssets: false,
  ttsLang: "ru-RU",
  speechCandidates: ["ru-RU"],
  hubTitle: "外语学习中心",
  hubSubtitle: "背单词与俄文精读都在这里，和课程空间互不干扰",
  practiceTab: "背单词",
  readingTab: "俄文精读",
  readingLabel: "俄文精读",
  readingActionLabel: "本页精读",
  writingLabel: "俄文写作 / 翻译批改",
  writingTitlePrefix: "俄文写作批改",
  writingSystemPrompt: "你是专业的俄语写作批改老师，只输出 Markdown 批改结果。",
  writingTags: ["俄文写作", "写作批改"],
  writingStandard: "俄语常见写作与翻译要求（含重音标注与格变化检查）",
  writingPlaceholder: "粘贴你的俄文作文 / 翻译段落…",
  writingEmptyError: "请先输入要批改的俄文段落",
  articleDefaultTag: "俄文精读",
  articleEmptyHint:
    "课程空间里还没有可读的文本笔记或 .txt / .md 文档；可在课程「笔记」里新建一篇俄文笔记，或导入文本文件。",
  articleSideHint: "点击左侧任意俄文单词即可在此秒查释义",
  articlePureLabel: "纯俄文",
  articleImportPlaceholder: "粘贴俄文文章，段落之间用空行分隔…",
  articleImportEmptyError: "请先粘贴俄文文章内容，或导入 .txt / .md 文件",
  articlePastePlaceholder: "粘贴一段俄文文章或阅读材料，系统会自动提取生词并附带原文例句…",
  clipLabelOk: "俄文为主 · 可送入精读",
  clipLabelReject: "非俄文为主",
  rssOpenHint: "点任意文章会自动抓取清洗正文并直接打开俄文精读。",
  offlineVoiceHint: "当前设备没有可用的离线俄语语音包",
  offlineDictNotice: "暂无本地词典（离线词典与本地词书尚未接入该语种），本条释义来自 AI / 在线词典",
  wordNoun: "俄文单词",
  aiTeacherRole: "俄语学习词典与精读老师",
  aiPhoneticHint: "国际音标或重音标注（用重音符号标出重读音节）",
  aiWordPromptPrefix: "你是俄语学习词典与精读老师（注意标出重音与词形变化）",
  wordExtractEmptyHint: "没有从文本里提取到新的俄文生词，请粘贴俄文段落或上传俄文文章",
  vocabPastePlaceholder: "粘贴一段俄文文章或阅读材料，系统会自动提取生词并附带原文例句…",
  vocabPasteHint: "粘贴任意俄文文章或上传 .txt/.md，自动抓取生词并保留原文语境例句，勾选后一键入词卡。",
};

const DE_PROFILE: LearningLanguageProfile = {
  id: "de",
  label: "德语",
  shortName: "德文",
  hasOfflineEnglishAssets: false,
  ttsLang: "de-DE",
  speechCandidates: ["de-DE", "de-AT", "de-CH"],
  hubTitle: "外语学习中心",
  hubSubtitle: "背单词与德文精读都在这里，和课程空间互不干扰",
  practiceTab: "背单词",
  readingTab: "德文精读",
  readingLabel: "德文精读",
  readingActionLabel: "本页精读",
  writingLabel: "德文写作 / 翻译批改",
  writingTitlePrefix: "德文写作批改",
  writingSystemPrompt: "你是专业的德语写作批改老师，只输出 Markdown 批改结果。",
  writingTags: ["德文写作", "写作批改"],
  writingStandard: "德语常见写作与翻译要求（含变音符号 ä/ö/ü/ß 与词性格位检查）",
  writingPlaceholder: "粘贴你的德文作文 / 翻译段落…",
  writingEmptyError: "请先输入要批改的德文段落",
  articleDefaultTag: "德文精读",
  articleEmptyHint:
    "课程空间里还没有可读的文本笔记或 .txt / .md 文档；可在课程「笔记」里新建一篇德文笔记，或导入文本文件。",
  articleSideHint: "点击左侧任意德文单词即可在此秒查释义",
  articlePureLabel: "纯德文",
  articleImportPlaceholder: "粘贴德文文章，段落之间用空行分隔…",
  articleImportEmptyError: "请先粘贴德文文章内容，或导入 .txt / .md 文件",
  articlePastePlaceholder: "粘贴一段德文文章或阅读材料，系统会自动提取生词并附带原文例句…",
  clipLabelOk: "德文为主 · 可送入精读",
  clipLabelReject: "非德文为主",
  rssOpenHint: "点任意文章会自动抓取清洗正文并直接打开德文精读。",
  offlineVoiceHint: "当前设备没有可用的离线德语语音包",
  offlineDictNotice: "暂无本地词典（离线词典与本地词书尚未接入该语种），本条释义来自 AI / 在线词典",
  wordNoun: "德文单词",
  aiTeacherRole: "德语学习词典与精读老师",
  aiPhoneticHint: "国际音标（注意变音符号 ä/ö/ü/ß）",
  aiWordPromptPrefix: "你是德语学习词典与精读老师（注意变音符号 ä/ö/ü/ß 与名词词性 der/die/das）",
  wordExtractEmptyHint: "没有从文本里提取到新的德文生词，请粘贴德文段落或上传德文文章",
  vocabPastePlaceholder: "粘贴一段德文文章或阅读材料，系统会自动提取生词并附带原文例句…",
  vocabPasteHint: "粘贴任意德文文章或上传 .txt/.md，自动抓取生词并保留原文语境例句，勾选后一键入词卡。",
};

export const LEARNING_LANGUAGES: readonly LearningLanguageProfile[] = [
  EN_PROFILE,
  JA_PROFILE,
  RU_PROFILE,
  DE_PROFILE,
];

export function normalizeLearningLanguage(value: unknown): LearningLanguageId {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (raw === "ja" || raw === "jp" || raw === "ja-jp") return "ja";
  if (raw === "ru" || raw === "ru-ru") return "ru";
  if (raw === "de" || raw === "de-de") return "de";
  return "en";
}

export function readLearningLanguage(
  storage?: { getItem(key: string): string | null } | null,
): LearningLanguageId {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof localStorage !== "undefined"
          ? localStorage
          : null;
    if (!store) return "en";
    return normalizeLearningLanguage(store.getItem(LEARNING_LANGUAGE_STORAGE_KEY));
  } catch {
    return "en";
  }
}

export function saveLearningLanguage(
  id: LearningLanguageId,
  storage?: { setItem(key: string, value: string): void } | null,
): LearningLanguageId {
  const next = normalizeLearningLanguage(id);
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof localStorage !== "undefined"
          ? localStorage
          : null;
    store?.setItem(LEARNING_LANGUAGE_STORAGE_KEY, next);
  } catch {
    // storage unavailable: the language still applies for this session
  }
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new Event(LEARNING_LANGUAGE_EVENT));
    }
  } catch {
    // non-browser test environment
  }
  return next;
}

export function learningLanguageProfile(id?: LearningLanguageId): LearningLanguageProfile {
  const target = id ?? readLearningLanguage();
  return LEARNING_LANGUAGES.find((item) => item.id === target) ?? EN_PROFILE;
}

// ---------------------------------------------------------------------------
// 判语种 / 分词规则（en 路径与旧实现逐字一致）
// ---------------------------------------------------------------------------

const EN_WORD_SOURCE = "[A-Za-z]+(?:['\\u2019-][A-Za-z]+)*";
const DE_WORD_SOURCE = "[A-Za-zÄÖÜäöüß]+(?:['\\u2019-][A-Za-zÄÖÜäöüß]+)*";
const RU_WORD_SOURCE = "[\\u0400-\\u04FF]+(?:['\\u2019-][\\u0400-\\u04FF]+)*";
const JA_WORD_SOURCE = "[\\u3040-\\u30ff\\u3400-\\u9fff々ー]{1,12}";

export function targetWordRegexSource(id: LearningLanguageId): string {
  switch (id) {
    case "de":
      return DE_WORD_SOURCE;
    case "ru":
      return RU_WORD_SOURCE;
    case "ja":
      return JA_WORD_SOURCE;
    default:
      return EN_WORD_SOURCE;
  }
}

const EN_SINGLE_RE = /^[A-Za-z]+(?:['\u2019-][A-Za-z]+)*$/;
const DE_SINGLE_RE = /^[A-Za-zÄÖÜäöüß]+(?:['\u2019-][A-Za-zÄÖÜäöüß]+)*$/;
const RU_SINGLE_RE = /^[\u0400-\u04FF]+(?:['\u2019-][\u0400-\u04FF]+)*$/;
const JA_SINGLE_RE = /^[\u3040-\u30ff\u3400-\u9fff々ー]{1,24}$/;

/** 判断选中文本是否为目标语种的单个单词（en 与旧 isSingleEnglishWord 完全一致）。 */
export function isTargetSingleWord(
  text: string,
  language: LearningLanguageId = readLearningLanguage(),
): boolean {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return false;
  if (language === "ja") return JA_SINGLE_RE.test(trimmed);
  if (trimmed.length > 48) return false;
  if (language === "de") return DE_SINGLE_RE.test(trimmed);
  if (language === "ru") return RU_SINGLE_RE.test(trimmed);
  return EN_SINGLE_RE.test(trimmed);
}

export function countTargetScriptChars(text: string, language: LearningLanguageId): number {
  const source = String(text ?? "");
  switch (language) {
    case "de":
      return (source.match(/[A-Za-zÄÖÜäöüß]/g) ?? []).length;
    case "ru":
      return (source.match(/[\u0400-\u04FF]/g) ?? []).length;
    case "ja":
      return (source.match(/[\u3040-\u30ff\u3400-\u9fff々ー]/g) ?? []).length;
    default:
      return (source.match(/[A-Za-z]/g) ?? []).length;
  }
}

/** 判断选中 / 文章是否主要为当前学习语种（en 路径与旧 looksEnglishText 逐字一致）。 */
export function looksTargetText(
  text: string,
  language: LearningLanguageId = readLearningLanguage(),
): boolean {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return false;
  const cjk = (trimmed.match(/[\u3400-\u9fff\uf900-\ufaff]/g) ?? []).length;
  if (language === "en") {
    const letters = (trimmed.match(/[A-Za-z]/g) ?? []).length;
    return letters >= 4 && letters > cjk * 2;
  }
  if (language === "ja") {
    const kana = (trimmed.match(/[\u3040-\u30ff]/g) ?? []).length;
    const han = (trimmed.match(/[\u3400-\u9fff々]/g) ?? []).length;
    const latin = (trimmed.match(/[A-Za-z]/g) ?? []).length;
    return kana + han >= 2 && kana + han > latin * 2;
  }
  const target = countTargetScriptChars(trimmed, language);
  return target >= 4 && target > cjk * 2;
}

/** 面向外刊 / 长文本的语种占比判定阈值：目标字符数 >= minChars 且明显多于中文字符。 */
export function isMostlyTargetLanguage(
  plainText: string,
  language: LearningLanguageId = readLearningLanguage(),
  minChars = 10,
): boolean {
  const plain = String(plainText ?? "");
  const cjk = (plain.match(/[\u3400-\u9fff\uf900-\ufaff]/g) ?? []).length;
  if (language === "en") {
    const letters = (plain.match(/[A-Za-z]/g) ?? []).length;
    return letters >= minChars && letters > cjk * 2;
  }
  if (language === "ja") {
    const kana = (plain.match(/[\u3040-\u30ff]/g) ?? []).length;
    const han = (plain.match(/[\u3400-\u9fff々]/g) ?? []).length;
    const latin = (plain.match(/[A-Za-z]/g) ?? []).length;
    const jp = kana + han;
    return jp >= Math.min(minChars, 2) && jp > (cjk - han + latin) * 2;
  }
  const target = countTargetScriptChars(plain, language);
  return target >= minChars && target > cjk * 2;
}
