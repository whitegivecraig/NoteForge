import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { aiAnswerNoteTitle, distillAiFlashcardAnswer, isLocalModelEndpoint } from "../src/lib/format.ts";
import { sanitizePdfText } from "../src/lib/pdfText.ts";
import {
  cleanTextForSpeech,
  isTtsAvailable,
  normalizeSpeechLang,
  pickVoice,
  resolveSpeechLang,
  speakText,
  splitSpeechChunks,
  stopSpeaking,
} from "../src/lib/tts.ts";
import {
  daysUntilDue,
  describeDeadline,
  formatDeadlineDate,
  sortDeadlines,
} from "../src/lib/deadlines.ts";
import {
  dismissReminderForDay,
  normalizeReminderSettings,
  normalizeReminderTime,
  shouldShowReminder,
} from "../src/lib/reminder.ts";
import {
  mistakeMastery,
  mistakeReasonOf,
  mistakeReasonTag,
  splitMistakeTags,
  toggleMistakeReason,
} from "../src/lib/mistake.ts";
import {
  cleanDraftBody,
  draftFlashcardFromExcerpt,
  draftFlashcardFromNote,
  firstSentence,
} from "../src/lib/flashcardDrafts.ts";
import { normalizeThemeMode, resolveThemeMode } from "../src/lib/theme.ts";
import { installPdfRuntimePolyfills } from "../src/lib/pdfPolyfills.ts";
import {
  backHandlerCount,
  pushBackHandler,
  resetBackHandlers,
  runBackHandlers,
} from "../src/lib/backStack.ts";
import {
  DEFAULT_PERIODS,
  createDefaultTimetableConfig,
  exportTimetableToIcs,
  getCurrentSemesterWeek,
  getNextClassToday,
  getTodaySlots,
  hhmmToMinutes,
  isSlotActiveInWeek,
  minutesToHhmm,
  normalizeHhmm,
  normalizePeriods,
  parseAiTimetableJson,
  parseHtmlTimetable,
  parseIcsTimetable,
  parseWakeUpOrCsvTimetable,
} from "../src/lib/timetable.ts";
import { computeStudyStats } from "../src/lib/studyStats.ts";
import {
  buildMcpHttpBlocks,
  countOpenHarnessTasks,
  describeHarnessCompletion,
  harnessTaskSignature,
  parseDocWikilink,
} from "../src/lib/harness.ts";
import {
  argbIntToCssColor,
  mapContinuousNativeInkToPages,
  mapScratchNativeInkToPage,
  parseNativeInkPayload,
} from "../src/lib/nativeInk.ts";
import {
  collectHandwritingPages,
  isAndroidPenOnlyEnv,
  isSelectableTextDocument,
} from "../src/lib/handwritingIndex.ts";
import { pdfjsAssetPaths, pdfjsDocumentOptions } from "../src/lib/pdfResources.ts";
import {
  isLegacyHarnessCaptureText,
  LEGACY_HARNESS_CAPTION_PREFIX,
} from "../src/lib/excerptOrigin.ts";
import { NOTE_TEMPLATES, getNoteTemplate } from "../src/lib/noteTemplates.ts";
import { DOUBLE_CONFIRM_WINDOW_MS, nextConfirmState } from "../src/lib/confirmDelete.ts";
import {
  FONT_SCALE_OPTIONS,
  FONT_SCALE_STORAGE_KEY,
  applyFontScale,
  normalizeFontScale,
  readFontScale,
  saveFontScale,
} from "../src/lib/fontScale.ts";
import {
  ONBOARDING_STEPS,
  ONBOARDING_STORAGE_KEY,
  clampOnboardingStep,
  isOnboardingDone,
  markOnboardingDone,
  resetOnboarding,
} from "../src/lib/onboarding.ts";
import {
  IGNORED_UPDATE_KEY,
  RELEASES_PAGE_URL,
  clearIgnoredUpdateVersion,
  describeUpdateResult,
  formatReleaseDate,
  formatReleaseNotes,
  hasInstallerAsset,
  ignoreUpdateVersion,
  isUpdateIgnored,
  normalizeVersionLabel,
  readIgnoredUpdateVersion,
  resolveDownloadUrl,
} from "../src/lib/appUpdate.ts";
import {
  articleCandidateToEntry,
  buildPastedVocabPreview,
  buildVocabPreview,
  describeVocabFormat,
  describeVocabPreview,
  extractArticleVocab,
  hasVocabTag,
  normalizeVocabWord,
  splitDelimitedRows,
  vocabDraft,
  vocabKeyFromFront,
} from "../src/lib/vocabImport.ts";
import {
  DEFAULT_VOCAB_DAILY_GOAL,
  MAX_VOCAB_DAILY_GOAL,
  MIN_VOCAB_DAILY_GOAL,
  VOCAB_DAILY_GOAL_STORAGE_KEY,
  VOCAB_TAG,
  buildVocabCloze,
  buildVocabQueue,
  checkSpelling,
  clampVocabDailyGoal,
  computeVocabToday,
  filterVocabCards,
  hasVocabTag as vocabHasVocabTag,
  isSpellingCorrect,
  isVocabCard,
  maskVocabWord,
  maskWordInSentence,
  normalizeSpellingAnswer,
  parseVocabCard,
  parseVocabEntry,
  readVocabDailyGoal,
  saveVocabDailyGoal,
  serializeVocabEntry,
  spellingHint,
  validateVocabEntry,
  vocabDocLink,
  vocabTags,
} from "../src/lib/vocab.ts";
import {
  DICT_CACHE_KEY,
  findLocalVocabCard,
  isSingleEnglishWord,
  looksEnglishText,
  lookupWord,
  lookupWordWithAiContext,
  parseAiWordJson,
  parseDictionaryApiJson,
  tokenizeArticleParagraphs,
  translateWithAi,
  wordMatchesVocab,
} from "../src/lib/wordLookup.ts";

// Load the pure preview helpers from NotePanel.tsx (TSX/React cannot be imported directly).
const notePanelSource = readFileSync(new URL("../src/components/NotePanel.tsx", import.meta.url), "utf8");
const pureBlock = notePanelSource
  .split("// ---- preview-markdown-pure:start ----")[1]
  .split("// ---- preview-markdown-pure:end ----")[0];
const { buildPreviewMarkdown, previewMarkdown } = await import(
  `data:text/javascript;charset=utf-8,${encodeURIComponent(stripTypeScriptTypes(pureBlock))}`
);

// Load the pure inline-unescape helpers from MathRichText.tsx (TSX/React cannot be imported directly).
const mathRichTextSource = readFileSync(new URL("../src/components/MathRichText.tsx", import.meta.url), "utf8");
const unescapeBlock = mathRichTextSource
  .split("// ---- richtext-unescape-pure:start ----")[1]
  .split("// ---- richtext-unescape-pure:end ----")[0];
const { unescapeMarkdownInline, RICH_TEXT_INLINE_TOKENS } = await import(
  `data:text/javascript;charset=utf-8,${encodeURIComponent(stripTypeScriptTypes(unescapeBlock))}`
);

const checks = [];
function check(name, fn) {
  try {
    fn();
    checks.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (error) {
    checks.push({ name, ok: false });
    console.log(`  FAIL  ${name} — ${error.message}`);
  }
}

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

check("H-04 describeHarnessCompletion 汇总写回的笔记与闪卡", () => {
  assert.equal(
    describeHarnessCompletion({ title: "第 9 页", result: { noteTitle: "矩阵的秩：解答", cardsCreated: 2 } }),
    "Harness 已完成「第 9 页」：笔记「矩阵的秩：解答」、2 张闪卡已写回",
  );
  assert.equal(describeHarnessCompletion({ title: "第 9 页", result: { cardsCreated: 1 } }), "Harness 已完成「第 9 页」：1 张闪卡已写回");
  assert.equal(describeHarnessCompletion({ title: "第 9 页", result: null }), "Harness 已完成「第 9 页」");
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
  const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
  for (const scale of ["large", "xlarge"]) {
    const block = css.match(new RegExp(`html\\[data-font-scale="${scale}"\\]\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    assert.ok(block.length > 0, `缺少 ${scale} 字号档位`);
    for (const token of ["--text-meta", "--text-label", "--text-body", "--text-lead", "--text-card-title"]) {
      const value = block.match(new RegExp(`${token}:\\s*(\\d+)px`))?.[1];
      assert.ok(value !== undefined, `${scale} 缺少 ${token}`);
      assert.ok(Number(value) >= 12, `${scale} ${token} 不得小于 12px：${value}`);
    }
  }
  const main = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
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
check("v1.1.1 新手引导：4 步覆盖建课导入 / 划词截图手写 / 转闪卡复习 / AI 与 Harness", () => {
  assert.equal(ONBOARDING_STEPS.length, 4);
  assert.deepEqual(ONBOARDING_STEPS.map((s) => s.id), ["course", "note", "review", "ai"]);
  const all = ONBOARDING_STEPS.map((s) => `${s.title} ${s.body} ${s.tips.join(" ")}`).join("\n");
  for (const keyword of ["PDF", "划词", "截图", "手写", "闪卡", "FSRS", "AI 助教", "Harness"]) {
    assert.ok(all.includes(keyword), `引导缺少关键词：${keyword}`);
  }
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
    assert.equal(existsSync(new URL(`../${file}`, import.meta.url)), true, `missing ${file}`);
  }
});

check("v1.1.4 截图记笔记 vs Harness 任务截图：旧版 Harness 截图标识别并隐藏，新路径走独立命令不建摘录", () => {
  assert.equal(isLegacyHarnessCaptureText(`${LEGACY_HARNESS_CAPTION_PREFIX} · 第 9 页`), true);
  assert.equal(isLegacyHarnessCaptureText("  " + LEGACY_HARNESS_CAPTION_PREFIX + " · 第 9 页（区域截图）"), true);
  assert.equal(isLegacyHarnessCaptureText("用户主动保存的摘录"), false);
  assert.equal(isLegacyHarnessCaptureText(null), false);

  const rustCommands = readFileSync(new URL("../src-tauri/src/commands/documents.rs", import.meta.url), "utf8");
  const rustLib = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
  assert.ok(rustCommands.includes("pub fn save_reader_clip"));
  assert.ok(rustCommands.includes("pub fn save_harness_capture"));
  assert.ok(rustCommands.includes("pub struct SavedHarnessCapture"));
  assert.ok(rustLib.includes("commands::documents::save_harness_capture"));
  // save_harness_capture must not insert an excerpt row.
  const harnessFn = rustCommands.slice(rustCommands.indexOf("pub fn save_harness_capture"));
  assert.equal(harnessFn.slice(0, 700).includes("create_excerpt"), false);

  const readerSrc = readFileSync(new URL("../src/components/DocumentReader.tsx", import.meta.url), "utf8");
  assert.equal(readerSrc.includes("api.saveHarnessCapture("), true);
  assert.equal(readerSrc.includes("pdfjsLib.getDocument(pdfjsDocumentOptions(bytes))"), true);
  assert.equal(readerSrc.includes("Math.abs(pageNumber - activePage) <= 2"), true);
  assert.equal(readerSrc.includes("重试渲染"), true);
  assert.equal(readerSrc.includes("pdf-page-error-"), true);
  assert.equal(readerSrc.includes("// ignore transient render cancel on fast scroll or resize"), false);
  assert.ok(readerSrc.includes("console.error(`[Noteforge] PDF 第 ${pageNumber} 页渲染失败：`, err)"));
});

check("v1.1.4 Windows OCR 隐藏黑窗：ocrimage/ocr_reader_page 的 powershell 调用均带 CREATE_NO_WINDOW", () => {
  const dbSrc = readFileSync(new URL("../src-tauri/src/db/documents.rs", import.meta.url), "utf8");
  const flags = dbSrc.match(/creation_flags\(CREATE_NO_WINDOW\)/g) ?? [];
  assert.ok(flags.length >= 2, `expected >=2 creation_flags usages, got ${flags.length}`);
  const constants = dbSrc.match(/const CREATE_NO_WINDOW: u32 = 0x0800_0000;/g) ?? [];
  assert.ok(constants.length >= 2);
  assert.ok(dbSrc.includes("use std::os::windows::process::CommandExt;"));
});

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

check("v1.2 词表导入：超过单次上限截断 + 预览文案 + 建卡草稿（正面首行是单词）", () => {
  const content = "apple,苹果\nbanana,香蕉\norbit,轨道\n";
  const preview = buildVocabPreview({ content, fileName: "limit.csv", limit: 2 });
  assert.equal(preview.total, 2);
  assert.equal(preview.newCount, 2);
  assert.equal(preview.truncated, true);
  assert.equal(describeVocabPreview(preview), "新增 2");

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
// across UTC (GitHub Actions) and non-UTC developer timezones.
const VOCAB_NOW = new Date(2026, 11, 29, 14, 0, 0);
const vocabIso = (offsetMs) => new Date(VOCAB_NOW.getTime() + offsetMs).toISOString();
const DAY = 24 * 60 * 60 * 1000;

function vocabCard(overrides = {}) {
  return {
    id: "card-1",
    courseId: "course-vocab",
    noteId: null,
    excerptId: null,
    frontMd: "abandon",
    backMd: "释义：放弃；抛弃",
    sourceType: "manual",
    tags: [VOCAB_TAG],
    state: 0,
    due: null,
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    lastReview: null,
    createdAt: vocabIso(-2 * DAY),
    updatedAt: vocabIso(-2 * DAY),
    ...overrides,
  };
}

function vocabFakeStore() {
  const data = new Map();
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, value),
  };
}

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
    new URL("../src-tauri/src/db/flashcards.rs", import.meta.url),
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
    vocabCard({ id: "future", due: vocabIso(30 * DAY), createdAt: vocabIso(-3 * DAY) }),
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
  assert.equal(stats.due, 2);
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

// ---------------------------------------------------------------------------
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

const asyncChecks = [];
async function checkAsync(name, fn) {
  try {
    await fn();
    checks.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (error) {
    checks.push({ name, ok: false });
    console.log(`  FAIL  ${name} — ${error.message}`);
  }
}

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

const failed = checks.filter((item) => !item.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} pure checks passed.`);
if (failed.length > 0) process.exit(1);