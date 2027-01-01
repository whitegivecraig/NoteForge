import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { aiAnswerNoteTitle, describeLanSyncDocs, distillAiFlashcardAnswer, isLocalModelEndpoint } from "../../src/lib/format.ts";
import { sanitizePdfText } from "../../src/lib/pdfText.ts";
import { buildLanQrPayload, chooseQrVersion, encodeQrMatrix, qrSvgPath } from "../../src/lib/qrCode.ts";
import { diagnoseLanPairing } from "../../src/lib/lanDiagnose.ts";
import {
  cleanTextForSpeech,
  isTtsAvailable,
  normalizeSpeechLang,
  pickVoice,
  resolveSpeechLang,
  speakText,
  speechLangCandidates,
  splitSpeechChunks,
  stopSpeaking,
} from "../../src/lib/tts.ts";
import {
  daysUntilDue,
  describeDeadline,
  formatDeadlineDate,
  localDateKey,
  sortDeadlines,
} from "../../src/lib/deadlines.ts";
import {
  FOCUS_ACTIVE_TIMER_STORAGE_KEY,
  FOCUS_SESSION_MAX_RECORDS,
  FOCUS_SESSIONS_STORAGE_KEY,
  POMODORO_PRESET_MINUTES,
  appendFocusSession,
  buildFocusRecord,
  buildTodayActionItems,
  computeFocusSummary,
  focusElapsedSec,
  focusRemainingSec,
  formatFocusClock,
  formatFocusDuration,
  idleFocusTimer,
  isPomodoroComplete,
  loadFocusActiveTimer,
  loadFocusSessions,
  normalizeFocusActiveTimer,
  saveFocusActiveTimer,
  saveFocusSessions,
} from "../../src/lib/focusTimer.ts";
import {
  dismissReminderForDay,
  normalizeReminderSettings,
  normalizeReminderTime,
  shouldShowReminder,
} from "../../src/lib/reminder.ts";
import {
  buildMistakeNoteDraft,
  filterMistakeNotes,
  mistakeMastery,
  mistakeReasonOf,
  mistakeReasonTag,
  normalizeMistakeReason,
  splitMistakeContent,
  splitMistakeTags,
  toggleMistakeReason,
} from "../../src/lib/mistake.ts";
import {
  DEFAULT_WEB_BOOKMARKS,
  WEB_CATEGORY_META,
  WEB_HUB_STORAGE_KEY,
  deleteWebBookmark,
  filterWebBookmarks,
  loadWebBookmarks,
  normalizeWebUrl,
  parseWebCapturePayload,
  resetDefaultBookmarks,
  saveWebBookmarks,
  upsertWebBookmark,
} from "../../src/lib/webHub.ts";
import {
  cleanMarkdownForIntensiveReading,
  extractReadableMarkdownFromHtml,
} from "../../src/lib/webClipper.ts";
import {
  LAST_AUTO_WEEK_STORAGE_KEY,
  LATEST_DIGEST_STORAGE_KEY,
  WEEKLY_AUTO_REFRESH_STORAGE_KEY,
  buildExamSprintPrompt,
  buildLearningDigest,
  buildWeeklyReportPrompt,
  generateLocalExamSprintPlan,
  generateLocalWeeklyReport,
  getLastAutoWeekKey,
  isWeeklyAutoRefreshEnabled,
  loadLatestDigest,
  saveLatestDigest,
  setLastAutoWeekKey,
  setWeeklyAutoRefreshEnabled,
  shouldAutoRefreshWeeklyDigest,
  weekKeyOf,
} from "../../src/lib/learningDigest.ts";
import {
  cleanDraftBody,
  draftFlashcardFromExcerpt,
  draftFlashcardFromNote,
  firstSentence,
} from "../../src/lib/flashcardDrafts.ts";
import {
  buildLinkedCardSyncDrafts,
  describeCardProgress,
  findLinkedFlashcards,
  hasNoteContentChanged,
} from "../../src/lib/noteFlashcardSync.ts";
import { normalizeThemeMode, resolveThemeMode } from "../../src/lib/theme.ts";
import {
  forgetLastReadDoc,
  lastReadDocKey,
  loadLastReadDocId,
  rememberLastReadDoc,
} from "../../src/lib/readerMemory.ts";
import { installPdfRuntimePolyfills } from "../../src/lib/pdfPolyfills.ts";
import { WEAK_TAG_LIMIT, cardHasTag, rankWeakTags } from "../../src/lib/weakTags.ts";
import {
  backHandlerCount,
  pushBackHandler,
  resetBackHandlers,
  runBackHandlers,
} from "../../src/lib/backStack.ts";
import {
  DEFAULT_PERIODS,
  PERIOD_PRESETS,
  applyPeriodPreset,
  createDefaultTimetableConfig,
  exportTimetableToIcs,
  getCurrentSemesterWeek,
  getNextClassToday,
  getTodaySlots,
  hhmmToMinutes,
  isSlotActiveInWeek,
  isValidPeriodSequence,
  minutesToHhmm,
  normalizeHhmm,
  normalizePeriods,
  parseAiTimetableJson,
  parseHtmlTimetable,
  parseIcsTimetable,
  parseWakeUpOrCsvTimetable,
} from "../../src/lib/timetable.ts";
import { computeStudyStats } from "../../src/lib/studyStats.ts";
import {
  MAX_HARNESS_TASK_RETRIES,
  buildMcpHttpBlocks,
  countOpenHarnessTasks,
  describeHarnessCompletion,
  describeLease,
  failureCategoryAdvice,
  failureCategoryLabel,
  formatLeaseCountdown,
  harnessTaskSignature,
  leaseRemainingSeconds,
  normalizeFailureCategory,
  parseDocWikilink,
} from "../../src/lib/harness.ts";
import {
  KNOWLEDGE_MASTERY_META,
  buildCourseKnowledgeGraph,
  buildFeynmanSeedFromNode,
  extractWikilinks,
  filterKnowledgeNodes,
  layoutKnowledgeGraph,
} from "../../src/lib/knowledgeMap.ts";
import {
  FEYNMAN_HISTORY_LIMIT,
  FEYNMAN_HISTORY_STORAGE_KEY,
  FEYNMAN_MODE_META,
  appendFeynmanHistory,
  buildFeynmanReviewNote,
  buildFeynmanSystemPrompt,
  buildFeynmanTopicContext,
  buildFreeWebFeynmanPrompt,
  loadFeynmanHistory,
  normalizeFeynmanHistory,
  parseFeynmanGapsFromReply,
  pickCourseWeakTopics,
  saveFeynmanHistory,
} from "../../src/lib/feynman.ts";
import {
  argbIntToCssColor,
  mapContinuousNativeInkToPages,
  mapScratchNativeInkToPage,
  parseNativeInkPayload,
} from "../../src/lib/nativeInk.ts";
import {
  collectHandwritingPages,
  isAndroidPenOnlyEnv,
  isSelectableTextDocument,
} from "../../src/lib/handwritingIndex.ts";
import { pdfjsAssetPaths, pdfjsDocumentOptions } from "../../src/lib/pdfResources.ts";
import {
  isLegacyHarnessCaptureText,
  LEGACY_HARNESS_CAPTION_PREFIX,
} from "../../src/lib/excerptOrigin.ts";
import { NOTE_TEMPLATES, getNoteTemplate } from "../../src/lib/noteTemplates.ts";
import { DOUBLE_CONFIRM_WINDOW_MS, nextConfirmState } from "../../src/lib/confirmDelete.ts";
import {
  FONT_SCALE_OPTIONS,
  FONT_SCALE_STORAGE_KEY,
  applyFontScale,
  normalizeFontScale,
  readFontScale,
  saveFontScale,
} from "../../src/lib/fontScale.ts";
import {
  ONBOARDING_STEPS,
  ONBOARDING_STORAGE_KEY,
  clampOnboardingStep,
  isOnboardingDone,
  markOnboardingDone,
  resetOnboarding,
} from "../../src/lib/onboarding.ts";
import {
  IGNORED_UPDATE_KEY,
  RELEASES_PAGE_URL,
  SEEN_UPDATE_KEY,
  clearIgnoredUpdateVersion,
  compareVersionLabels,
  describeUpdateResult,
  formatReleaseDate,
  formatReleaseNotes,
  hasInstallerAsset,
  ignoreUpdateVersion,
  isUpdateIgnored,
  markUpdateSeen,
  normalizeUpdatePolicy,
  normalizeVersionLabel,
  readIgnoredUpdateVersion,
  readSeenUpdateVersion,
  resolveDownloadUrl,
  shouldAutoShowUpdate,
  shouldPushUpdateNotice,
} from "../../src/lib/appUpdate.ts";
import {
  VOCAB_IMPORT_LIMIT,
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
} from "../../src/lib/vocabImport.ts";
import {
  DEFAULT_VOCAB_DAILY_GOAL,
  MAX_VOCAB_DAILY_GOAL,
  MIN_VOCAB_DAILY_GOAL,
  VOCAB_DAILY_GOAL_STORAGE_KEY,
  VOCAB_TAG,
  VOCAB_KILLED_TAG,
  VOCAB_KILL_LINE_OPTIONS,
  buildVocabCloze,
  buildVocabQueue,
  checkSpelling,
  clampVocabDailyGoal,
  computeVocabToday,
  filterVocabCards,
  groupVocabMeanings,
  hasVocabTag as vocabHasVocabTag,
  isSpellingCorrect,
  isVocabCard,
  isVocabKilled,
  isVocabKilledTag,
  maskVocabWord,
  maskWordInSentence,
  normalizeSpellingAnswer,
  parseVocabCard,
  parseVocabEntry,
  pickVocabKillLine,
  readVocabDailyGoal,
  saveVocabDailyGoal,
  serializeVocabEntry,
  spellingHint,
  validateVocabEntry,
  vocabDocLink,
  vocabLetterCount,
  vocabPhoneticFromFront,
  vocabTags,
  withVocabKilled,
} from "../../src/lib/vocab.ts";
import {
  DICT_CACHE_KEY,
  WORD_ENCOUNTERS_STORAGE_KEY,
  WRITING_LEVELS,
  buildVocabCardIndex,
  buildVocabLookupIndex,
  buildWritingCorrectionPrompt,
  extractCorrectionPhrases,
  findLocalVocabCard,
  getHighFreqWords,
  getVocabCardIndex,
  getWordEncounter,
  isSingleEnglishWord,
  looksEnglishText,
  lookupWord,
  lookupWordWithAiContext,
  offlineEntryToLookupResult,
  parseAiWordJson,
  parseDictionaryApiJson,
  recordWordEncounter,
  splitArticleSentences,
  tokenizeArticleParagraphs,
  translateWithAi,
  vocabIndexMatches,
  wordMatchesVocab,
} from "../../src/lib/wordLookup.ts";
import {
  PDF_READING_MAX_PAGES,
  parsePageRange,
  reconstructPdfPageText,
  shouldFallbackToOcr,
} from "../../src/lib/pdfReading.ts";
import {
  DEFAULT_RSS_FEEDS,
  RSS_FEEDS_STORAGE_KEY,
  RSS_MAX_ITEMS_PER_FEED,
  appendCustomRssFeed,
  formatRssFetchError,
  loadRssFeeds,
  mergeRssFeedItems,
  parseRssOrAtomXml,
  resetRssFeeds,
  saveRssFeeds,
} from "../../src/lib/rssReader.ts";
import {
  STARTER_PROFILES,
  normalizeStarterCourseKey,
  planStarterCourses,
} from "../../src/lib/starterProfiles.ts";
import {
  PHONE_LAYOUT_MAX_WIDTH,
  isCompactLandscapeHeight,
  isPhoneLayout,
  phoneTabActive,
  shouldOverlaySidebar,
} from "../../src/lib/layoutMode.ts";
import {
  QUESTION_CROP_MIN_SPAN,
  applyQuestionCropHandle,
  buildQuestionMarkdown,
  buildQuestionTaskTitle,
  clampQuestionCropRect,
  cropRectToPixels,
  defaultQuestionCropRect,
  describeQuestionDelivery,
} from "../../src/lib/phoneCapture.ts";
import {
  DEVELOPER_MODE_EVENT,
  DEVELOPER_MODE_STORAGE_KEY,
  normalizeDeveloperMode,
  readDeveloperMode,
  saveDeveloperMode,
} from "../../src/lib/developerMode.ts";
import {
  LEARNING_LANGUAGES,
  LEARNING_LANGUAGE_EVENT,
  LEARNING_LANGUAGE_STORAGE_KEY,
  countTargetScriptChars,
  isMostlyTargetLanguage,
  isTargetSingleWord,
  learningLanguageProfile,
  looksTargetText,
  normalizeLearningLanguage,
  readLearningLanguage,
  saveLearningLanguage,
  targetWordRegexSource,
} from "../../src/lib/learningLanguage.ts";
import {
  aiHarnessHint,
  aiModeToggleLabel,
  aiQueueOptionLabel,
  aiSendFailedMessage,
  aiSendLabel,
  aiSendTitle,
  aiStatusText,
  captureFootnote,
  captureSubmitLabel,
  captureSubmittingLabel,
  captureSubtitle,
  captureTitle,
  connectGreenDetail,
  connectGreenLabel,
  connectInjectButtonLabel,
  connectInjectFailToast,
  connectInjectSuccessToast,
  connectInjectingLabel,
  connectManualTargetHint,
  connectMobileGuideBody,
  connectMobileGuideTitle,
  connectNoTargetHint,
  connectPromptExample,
  connectPromptTitle,
  connectRedetectLabel,
  connectReviewedTitle,
  connectSelfTestFailedLabel,
  connectSelfTestLabel,
  connectSelfTestingLabel,
  connectStepInjectLabel,
  connectStepInstallLabel,
  connectStepVerifyLabel,
  connectTargetName,
  connectTargetStatusLabel,
  connectWizardLead,
  connectWizardSkipHint,
  connectWizardTitle,
  harnessCardsQueuedToast,
  harnessConnectTabLabel,
  harnessEntryAria,
  harnessEntryLabel,
  harnessEntryMenuLabel,
  harnessEntryTitle,
  harnessFlashcardsEmptyHint,
  harnessFlashcardsLead,
  harnessFlashcardsTabLabel,
  harnessPanelSubtitle,
  harnessPanelTitle,
  harnessPickCardsHint,
  harnessQueueEmptyConnectLabel,
  harnessQueueEmptyHint,
  harnessQueueTabLabel,
  harnessQuestionQueuedToast,
  harnessWorkerAnyLabel,
  readerClipNoteTitle,
  readerClipPrompt,
  readerClipTargetLabel,
  readerClipTargetTitle,
  readerClipWholePageLabel,
  readerDragHarnessPrompt,
  readerQueuedNotice,
  readerQueuedToast,
  readerSendFailedPrefix,
  readerSendLabel,
  readerSendTitle,
  taskStatusLabel,
} from "../../src/lib/uiLabels.ts";
import {
  SETUP_CHOICES,
  SETUP_PROVIDER_PRESETS,
  buildQuickProviderInput,
  setupChoiceById,
  setupPresetById,
  summarizeAiProviders,
  validateQuickApiKey,
} from "../../src/lib/setupChoices.ts";
import {
  buildNoteforgeMcpEntry,
  codexNoteforgeBlock,
  configHasNoteforge,
  mergeCodexTomlText,
  mergeMcpJsonText,
} from "../../src/lib/mcpConfigMerge.ts";

// Load the pure preview helpers from NotePanel.tsx (TSX/React cannot be imported directly).
const notePanelSource = readFileSync(new URL("../../src/components/notes/MarkdownBody.tsx", import.meta.url), "utf8");
const pureBlock = notePanelSource
  .split("// ---- preview-markdown-pure:start ----")[1]
  .split("// ---- preview-markdown-pure:end ----")[0];
const { buildPreviewMarkdown, previewMarkdown } = await import(
  `data:text/javascript;charset=utf-8,${encodeURIComponent(stripTypeScriptTypes(pureBlock))}`
);

// Load the pure inline-unescape helpers from MathRichText.tsx (TSX/React cannot be imported directly).
const mathRichTextSource = readFileSync(new URL("../../src/components/MathRichText.tsx", import.meta.url), "utf8");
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

// Use local 14:00 so subtracting 2–3 hours stays on the same local calendar day across UTC & non-UTC CI.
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

export const pureEnv = { buildLanQrPayload, chooseQrVersion, encodeQrMatrix, qrSvgPath, diagnoseLanPairing, VOCAB_NOW, vocabIso, DAY, vocabCard, vocabFakeStore, assert, readFileSync, existsSync, stripTypeScriptTypes, buildPreviewMarkdown, previewMarkdown, unescapeMarkdownInline, RICH_TEXT_INLINE_TOKENS, checks, check, checkAsync, aiAnswerNoteTitle, distillAiFlashcardAnswer, isLocalModelEndpoint, sanitizePdfText, cleanTextForSpeech, isTtsAvailable, normalizeSpeechLang, pickVoice, resolveSpeechLang, speakText, speechLangCandidates, splitSpeechChunks, stopSpeaking, daysUntilDue, describeDeadline, formatDeadlineDate, localDateKey, sortDeadlines, FOCUS_ACTIVE_TIMER_STORAGE_KEY, FOCUS_SESSION_MAX_RECORDS, FOCUS_SESSIONS_STORAGE_KEY, POMODORO_PRESET_MINUTES, appendFocusSession, buildFocusRecord, buildTodayActionItems, computeFocusSummary, focusElapsedSec, focusRemainingSec, formatFocusClock, formatFocusDuration, idleFocusTimer, isPomodoroComplete, loadFocusActiveTimer, loadFocusSessions, normalizeFocusActiveTimer, saveFocusActiveTimer, saveFocusSessions, dismissReminderForDay, normalizeReminderSettings, normalizeReminderTime, shouldShowReminder, buildMistakeNoteDraft, filterMistakeNotes, mistakeMastery, mistakeReasonOf, mistakeReasonTag, splitMistakeContent, splitMistakeTags, toggleMistakeReason, DEFAULT_WEB_BOOKMARKS, WEB_CATEGORY_META, WEB_HUB_STORAGE_KEY, deleteWebBookmark, filterWebBookmarks, loadWebBookmarks, normalizeWebUrl, parseWebCapturePayload, resetDefaultBookmarks, saveWebBookmarks, upsertWebBookmark, cleanMarkdownForIntensiveReading, extractReadableMarkdownFromHtml, LAST_AUTO_WEEK_STORAGE_KEY, LATEST_DIGEST_STORAGE_KEY, WEEKLY_AUTO_REFRESH_STORAGE_KEY, buildExamSprintPrompt, buildLearningDigest, buildWeeklyReportPrompt, generateLocalExamSprintPlan, generateLocalWeeklyReport, getLastAutoWeekKey, isWeeklyAutoRefreshEnabled, loadLatestDigest, saveLatestDigest, setLastAutoWeekKey, setWeeklyAutoRefreshEnabled, shouldAutoRefreshWeeklyDigest, weekKeyOf, cleanDraftBody, draftFlashcardFromExcerpt, draftFlashcardFromNote, firstSentence, buildLinkedCardSyncDrafts, describeCardProgress, findLinkedFlashcards, hasNoteContentChanged, normalizeThemeMode, resolveThemeMode, installPdfRuntimePolyfills, backHandlerCount, pushBackHandler, resetBackHandlers, runBackHandlers, DEFAULT_PERIODS, PERIOD_PRESETS, applyPeriodPreset, createDefaultTimetableConfig, exportTimetableToIcs, getCurrentSemesterWeek, getNextClassToday, getTodaySlots, hhmmToMinutes, isSlotActiveInWeek, isValidPeriodSequence, minutesToHhmm, normalizeHhmm, normalizePeriods, parseAiTimetableJson, parseHtmlTimetable, parseIcsTimetable, parseWakeUpOrCsvTimetable, computeStudyStats, buildMcpHttpBlocks, countOpenHarnessTasks, describeHarnessCompletion, harnessTaskSignature, parseDocWikilink, KNOWLEDGE_MASTERY_META, buildCourseKnowledgeGraph, buildFeynmanSeedFromNode, extractWikilinks, filterKnowledgeNodes, layoutKnowledgeGraph, FEYNMAN_HISTORY_LIMIT, FEYNMAN_HISTORY_STORAGE_KEY, FEYNMAN_MODE_META, appendFeynmanHistory, buildFeynmanReviewNote, buildFeynmanSystemPrompt, buildFeynmanTopicContext, buildFreeWebFeynmanPrompt, loadFeynmanHistory, normalizeFeynmanHistory, parseFeynmanGapsFromReply, pickCourseWeakTopics, saveFeynmanHistory, argbIntToCssColor, mapContinuousNativeInkToPages, mapScratchNativeInkToPage, parseNativeInkPayload, collectHandwritingPages, isAndroidPenOnlyEnv, isSelectableTextDocument, pdfjsAssetPaths, pdfjsDocumentOptions, isLegacyHarnessCaptureText, LEGACY_HARNESS_CAPTION_PREFIX, NOTE_TEMPLATES, getNoteTemplate, DOUBLE_CONFIRM_WINDOW_MS, nextConfirmState, FONT_SCALE_OPTIONS, FONT_SCALE_STORAGE_KEY, applyFontScale, normalizeFontScale, readFontScale, saveFontScale, ONBOARDING_STEPS, ONBOARDING_STORAGE_KEY, clampOnboardingStep, isOnboardingDone, markOnboardingDone, resetOnboarding, IGNORED_UPDATE_KEY, RELEASES_PAGE_URL, clearIgnoredUpdateVersion, describeUpdateResult, formatReleaseDate, formatReleaseNotes, hasInstallerAsset, ignoreUpdateVersion, isUpdateIgnored, normalizeVersionLabel, readIgnoredUpdateVersion, resolveDownloadUrl, VOCAB_IMPORT_LIMIT, articleCandidateToEntry, buildPastedVocabPreview, buildVocabPreview, describeVocabFormat, describeVocabPreview, extractArticleVocab, hasVocabTag, normalizeVocabWord, splitDelimitedRows, vocabDraft, vocabKeyFromFront, DEFAULT_VOCAB_DAILY_GOAL, MAX_VOCAB_DAILY_GOAL, MIN_VOCAB_DAILY_GOAL, VOCAB_DAILY_GOAL_STORAGE_KEY, VOCAB_TAG, buildVocabCloze, buildVocabQueue, checkSpelling, clampVocabDailyGoal, computeVocabToday, filterVocabCards, vocabHasVocabTag, isSpellingCorrect, isVocabCard, maskVocabWord, maskWordInSentence, normalizeSpellingAnswer, parseVocabCard, parseVocabEntry, readVocabDailyGoal, saveVocabDailyGoal, serializeVocabEntry, spellingHint, validateVocabEntry, vocabDocLink, vocabTags, DICT_CACHE_KEY, WORD_ENCOUNTERS_STORAGE_KEY, WRITING_LEVELS, buildWritingCorrectionPrompt, extractCorrectionPhrases, findLocalVocabCard, getHighFreqWords, getWordEncounter, isSingleEnglishWord, looksEnglishText, lookupWord, lookupWordWithAiContext, offlineEntryToLookupResult, parseAiWordJson, parseDictionaryApiJson, recordWordEncounter, splitArticleSentences, tokenizeArticleParagraphs, translateWithAi, wordMatchesVocab, PDF_READING_MAX_PAGES, parsePageRange, reconstructPdfPageText, shouldFallbackToOcr, DEFAULT_RSS_FEEDS, RSS_FEEDS_STORAGE_KEY, RSS_MAX_ITEMS_PER_FEED, appendCustomRssFeed, formatRssFetchError, loadRssFeeds, mergeRssFeedItems, parseRssOrAtomXml, resetRssFeeds, saveRssFeeds, STARTER_PROFILES, normalizeStarterCourseKey, planStarterCourses, isCompactLandscapeHeight, shouldOverlaySidebar, PHONE_LAYOUT_MAX_WIDTH, isPhoneLayout, phoneTabActive, describeLanSyncDocs, buildQuestionTaskTitle, buildQuestionMarkdown, describeQuestionDelivery, QUESTION_CROP_MIN_SPAN, applyQuestionCropHandle, clampQuestionCropRect, cropRectToPixels, defaultQuestionCropRect, DEVELOPER_MODE_EVENT, DEVELOPER_MODE_STORAGE_KEY, normalizeDeveloperMode, readDeveloperMode, saveDeveloperMode, LEARNING_LANGUAGES, LEARNING_LANGUAGE_EVENT, LEARNING_LANGUAGE_STORAGE_KEY, countTargetScriptChars, isMostlyTargetLanguage, isTargetSingleWord, learningLanguageProfile, looksTargetText, normalizeLearningLanguage, readLearningLanguage, saveLearningLanguage, targetWordRegexSource, aiHarnessHint, aiModeToggleLabel, aiQueueOptionLabel, aiSendFailedMessage, aiSendLabel, aiSendTitle, aiStatusText, captureFootnote, captureSubmitLabel, captureSubmittingLabel, captureSubtitle, captureTitle, harnessCardsQueuedToast, harnessConnectTabLabel, harnessEntryAria, harnessEntryLabel, harnessEntryMenuLabel, harnessEntryTitle, harnessFlashcardsEmptyHint, harnessFlashcardsLead, harnessFlashcardsTabLabel, harnessPanelSubtitle, harnessPanelTitle, harnessPickCardsHint, harnessQueueEmptyConnectLabel, harnessQueueEmptyHint, harnessQueueTabLabel, harnessQuestionQueuedToast, harnessWorkerAnyLabel, readerClipNoteTitle, readerClipPrompt, readerClipTargetLabel, readerClipTargetTitle, readerClipWholePageLabel, readerDragHarnessPrompt, readerQueuedNotice, readerQueuedToast, readerSendFailedPrefix, readerSendLabel, readerSendTitle, taskStatusLabel, connectGreenDetail, connectGreenLabel, connectInjectButtonLabel, connectInjectFailToast, connectInjectSuccessToast, connectInjectingLabel, connectManualTargetHint, connectMobileGuideBody, connectMobileGuideTitle, connectNoTargetHint, connectPromptExample, connectPromptTitle, connectRedetectLabel, connectReviewedTitle, connectSelfTestFailedLabel, connectSelfTestLabel, connectSelfTestingLabel, connectStepInjectLabel, connectStepInstallLabel, connectStepVerifyLabel, connectTargetName, connectTargetStatusLabel, connectWizardLead, connectWizardSkipHint, connectWizardTitle, SETUP_CHOICES, SETUP_PROVIDER_PRESETS, buildQuickProviderInput, setupChoiceById, setupPresetById, summarizeAiProviders, validateQuickApiKey, buildNoteforgeMcpEntry, codexNoteforgeBlock, configHasNoteforge, mergeCodexTomlText, mergeMcpJsonText, MAX_HARNESS_TASK_RETRIES, normalizeFailureCategory, failureCategoryLabel, failureCategoryAdvice, leaseRemainingSeconds, formatLeaseCountdown, describeLease, normalizeMistakeReason, SEEN_UPDATE_KEY, compareVersionLabels, markUpdateSeen, normalizeUpdatePolicy, readSeenUpdateVersion, shouldAutoShowUpdate, shouldPushUpdateNotice, VOCAB_KILLED_TAG, VOCAB_KILL_LINE_OPTIONS, groupVocabMeanings, isVocabKilled, isVocabKilledTag, pickVocabKillLine, vocabLetterCount, withVocabKilled, vocabPhoneticFromFront, getVocabCardIndex, buildVocabCardIndex, buildVocabLookupIndex, vocabIndexMatches };
export { checks, check, checkAsync };
Object.assign(pureEnv, {
  lastReadDocKey,
  rememberLastReadDoc,
  loadLastReadDocId,
  forgetLastReadDoc,
  rankWeakTags,
  cardHasTag,
  WEAK_TAG_LIMIT,
});
