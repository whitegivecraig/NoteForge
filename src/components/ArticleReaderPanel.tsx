import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIsLgViewport } from "../lib/useMediaQuery";
import { api } from "../lib/api";
import type {
  Course,
  CreateFlashcardInput,
  DocumentItem,
  Flashcard,
  Note,
  OfflineDictStats,
  ReadingTranslationRow,
} from "../lib/api";
import {
  PDF_READING_MAX_PAGES,
  extractPdfPagesForReading,
  parsePageRange,
} from "../lib/pdfReading";
import {
  appendCustomRssFeed,
  formatRssFetchError,
  loadRssFeeds,
  mergeRssFeedItems,
  parseRssOrAtomXml,
  resetRssFeeds,
  saveRssFeeds,
  type RssArticleItem,
  type RssFeedSource,
} from "../lib/rssReader";
import {
  isVocabCourse,
  serializeVocabEntry,
  VOCAB_TAG,
} from "../lib/vocab";
import {
  WRITING_LEVELS,
  buildWritingCorrectionPrompt,
  extractCorrectionPhrases,
  getHighFreqWords,
  getVocabCardIndex,
  LEGACY_WORD_ENCOUNTERS_STORAGE_KEY,
  lookupWord,
  lookupWordWithAiContext,
  normalizeLookupWord,
  pickVocabCardForToken,
  recordWordEncounter,
  splitArticleSentences,
  tokenizeArticleParagraphs,
  translateWithAi,
  vocabIndexMatches,
  writingLevelLabel,
  type ArticleParagraph,
  type LookupProviders,
  type WordEncounter,
  type WordLookupResult,
  type WritingLevelId,
} from "../lib/wordLookup";
import {
  classifyArticleWord,
  estimateVocabLevel,
  levelBandLabel,
  type ArticleWordVerdict,
} from "../lib/vocabMastery";
import { loadWordFrequencyIndex, type WordFrequencyIndex } from "../lib/wordFrequency";
import { cleanTextForSpeech, speakText, stopSpeaking } from "../lib/tts";
import { learningLanguageProfile } from "../lib/learningLanguage";
import { useLearningLanguage } from "../lib/useLearningLanguage";
import { diffSpellingLetters } from "../lib/spellDiff";
import {
  cleanMarkdownForIntensiveReading,
  extractReadableMarkdownFromHtml,
} from "../lib/webClipper";
import { loadWebBookmarks, normalizeWebUrl } from "../lib/webHub";
import { USER_STATE_CHANGED_EVENT } from "../lib/userStateBus";
import {
  BookOpenIcon,
  CheckIcon,
  LoaderIcon,
  PlusIcon,
  SparkleIcon,
  TrashIcon,
  XIcon,
} from "./Icons";
import { MarkdownBody } from "./NotePanel";
import { SpeakButton } from "./SpeakButton";

import {
  ARTICLES_KEY,
  CURRENT_ARTICLE_KEY,
  SAMPLE_ARTICLE,
  TRANSLATIONS_KEY,
  TRANSLATION_VIEW_KEY,
  copyTextToClipboard,
  formatBytesCompact,
  formatRssDate,
  loadArticles,
  loadTranslations,
  loadTranslationViews,
  titleFromText,
  translationKey,
  type AddArticleTab,
  type ArticleTranslationView,
  type SavedArticle,
} from "./reading/articleStorage";
import { articleToRow, mergeReadingLibrary, translationToRow } from "./reading/readingSync";

interface ArticleReaderPanelProps {
  cards: Flashcard[];
  courses: Course[];
  documents: DocumentItem[];
  onCreateFlashcard: (input: CreateFlashcardInput) => Promise<boolean>;
  onEnsureVocabCourse: () => Promise<Course | null>;
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
}

// v2.4 体验收口：高亮与点词查词共用 wordLookup 侧按 cards 引用弱引用缓存的词卡索引（见 getVocabCardIndex）。

export function ArticleReaderPanel({
  cards,
  courses,
  documents,
  onCreateFlashcard,
  onEnsureVocabCourse,
  onToast,
}: ArticleReaderPanelProps) {
  const [articles, setArticles] = useState<SavedArticle[]>(() => loadArticles());
  const [currentId, setCurrentId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(CURRENT_ARTICLE_KEY);
      const list = loadArticles();
      return saved && list.some((item) => item.id === saved) ? saved : list[0]?.id ?? SAMPLE_ARTICLE.id;
    } catch {
      return SAMPLE_ARTICLE.id;
    }
  });
  // v2.0 Batch 3：统一「+ 添加文章」弹窗（粘贴 / PDF / 每日外刊 RSS / URL 剪藏 四 Tab）
  const [addOpen, setAddOpen] = useState(false);
  const [addTab, setAddTab] = useState<AddArticleTab>("paste");
  const [importTitle, setImportTitle] = useState("");
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerNotes, setPickerNotes] = useState<Note[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  // v2.0 Batch 3：PDF 精读
  const [pdfPickDocId, setPdfPickDocId] = useState<string | null>(null);
  const [pdfLocalFile, setPdfLocalFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [pdfRange, setPdfRange] = useState("1-3");
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfProgress, setPdfProgress] = useState<{ done: number; total: number; page: number } | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const pdfFileInputRef = useRef<HTMLInputElement | null>(null);
  // v2.0 Batch 3：每日外刊 RSS
  const [rssFeeds, setRssFeeds] = useState<RssFeedSource[]>(() => loadRssFeeds());
  const [rssArticles, setRssArticles] = useState<RssArticleItem[]>([]);
  const [rssLoading, setRssLoading] = useState(false);
  const [rssErrors, setRssErrors] = useState<string[]>([]);
  const [rssMessage, setRssMessage] = useState<string | null>(null);
  const [rssClipBusy, setRssClipBusy] = useState<string | null>(null);
  const [rssCustomName, setRssCustomName] = useState("");
  const [rssCustomUrl, setRssCustomUrl] = useState("");
  const [rssSourceError, setRssSourceError] = useState<string | null>(null);
  // v2.0 Batch 3：本地离线词典状态与管理弹窗
  const [dictStats, setDictStats] = useState<OfflineDictStats | null>(null);
  const [dictOpen, setDictOpen] = useState(false);
  const [dictBusy, setDictBusy] = useState(false);
  const [dictError, setDictError] = useState<string | null>(null);
  const [dictNotice, setDictNotice] = useState<string | null>(null);
  const [dictCsvText, setDictCsvText] = useState("");
  const [dictPath, setDictPath] = useState("");
  const dictFileInputRef = useRef<HTMLInputElement | null>(null);
  const [translationViews, setTranslationViews] = useState<Record<string, ArticleTranslationView>>(() =>
    loadTranslationViews(),
  );
  // v2.4 封面书架：阅读页点「← 全部文章」或删文后回到 shelf；默认仍直接进入当前文章，
  // 保证「PDF 本页精读 / 网页剪藏送入精读」等显式跳转落到正文，而不是停在书架列表。
  const [viewMode, setViewMode] = useState<"shelf" | "reading">("reading");
  const [brokenCovers, setBrokenCovers] = useState<Set<string>>(() => new Set());
  const markCoverBroken = useCallback((url: string) => {
    setBrokenCovers((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);
  const [translations, setTranslations] = useState<Record<string, string>>(() => loadTranslations());
  // 精读文章与译文缓存落 SQLite 并接入多端同步：电脑上翻译一次，手机/平板复用缓存译文，不再重复消耗 Token。
  // synced*Ref 为 null 表示尚未与数据库对齐（或当前端不支持），此时只写 localStorage，不回写数据库。
  const articlesRef = useRef(articles);
  articlesRef.current = articles;
  const translationsRef = useRef(translations);
  translationsRef.current = translations;
  const currentIdRef = useRef(currentId);
  currentIdRef.current = currentId;
  const syncedArticlesRef = useRef<Map<string, number> | null>(null);
  const syncedTranslationsRef = useRef<Map<string, string> | null>(null);

  const pullReadingLibrary = useCallback(async () => {
    let library;
    try {
      library = await api.listReadingLibrary();
    } catch {
      return;
    }
    if (!library || !Array.isArray(library.articles)) return;
    const merged = mergeReadingLibrary(articlesRef.current, translationsRef.current, library);
    syncedArticlesRef.current = merged.syncedArticles;
    syncedTranslationsRef.current = merged.syncedTranslations;
    setTranslations(merged.translations);
    setArticles(merged.articles);
    if (!merged.articles.some((item) => item.id === currentIdRef.current)) {
      setCurrentId(merged.articles[0]?.id ?? SAMPLE_ARTICLE.id);
    }
  }, []);

  // 面板打开时对齐一次数据库；同步拉到新数据（App 广播 nf-data-refreshed）后再对齐一次。
  useEffect(() => {
    void pullReadingLibrary();
    const onRefreshed = () => {
      void pullReadingLibrary();
    };
    window.addEventListener("nf-data-refreshed", onRefreshed);
    return () => window.removeEventListener("nf-data-refreshed", onRefreshed);
  }, [pullReadingLibrary]);
  const [translatingParagraph, setTranslatingParagraph] = useState<number | null>(null);
  const [translatingAll, setTranslatingAll] = useState(false);
  const [translationError, setTranslationError] = useState<string | null>(null);
  const isLgViewport = useIsLgViewport();
  const [selectedWord, setSelectedWord] = useState<{
    word: string;
    display: string;
    sentence: string;
    top: number;
    left: number;
    result: WordLookupResult | null;
    loading: boolean;
    error: string | null;
    aiLoading: boolean;
    highFreqCount: number;
  } | null>(null);
  const [addedWords, setAddedWords] = useState<Set<string>>(() => new Set());
  const [savingWord, setSavingWord] = useState(false);
  const [vocabError, setVocabError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const requestIdRef = useRef(0);

  // v1.3 Batch 4：学习模式（精读查词 / 精听听写 / 写作批改）、高频生词与 URL 剪藏
  const [studyMode, setStudyMode] = useState<"reading" | "listening" | "writing">("reading");
  const [highFreqOpen, setHighFreqOpen] = useState(false);
  const [highFreqList, setHighFreqList] = useState<WordEncounter[]>(() => getHighFreqWords());
  const [highFreqAdding, setHighFreqAdding] = useState(false);
  const [freqIndex, setFreqIndex] = useState<WordFrequencyIndex | null>(null);

  const [dictationInputs, setDictationInputs] = useState<Record<number, string>>({});
  const [dictationChecked, setDictationChecked] = useState<Record<number, boolean>>({});
  const [listenSpeed, setListenSpeed] = useState<number>(1);
  const [listenLoop, setListenLoop] = useState(false);
  const [playingSentence, setPlayingSentence] = useState<number | null>(null);
  const [revealOriginal, setRevealOriginal] = useState(false);
  const loopTimerRef = useRef<number | null>(null);
  const listenLoopRef = useRef(false);
  const listenSpeedRef = useRef(1);
  listenLoopRef.current = listenLoop;
  listenSpeedRef.current = listenSpeed;

  const learningLanguage = useLearningLanguage();
  const langProfile = learningLanguageProfile(learningLanguage);

  const [writingText, setWritingText] = useState("");
  const [writingLevel, setWritingLevel] = useState<WritingLevelId>("cet");
  const [writingBusy, setWritingBusy] = useState(false);
  const [writingReply, setWritingReply] = useState("");
  const [writingPaste, setWritingPaste] = useState("");
  const [writingError, setWritingError] = useState<string | null>(null);
  const [writingNoteBusy, setWritingNoteBusy] = useState(false);
  const [writingWebAiId, setWritingWebAiId] = useState<string>(() => {
    const first = loadWebBookmarks().find((item) => item.category === "ai");
    return first?.id ?? "";
  });

  const [clipUrl, setClipUrl] = useState("");
  const [clipBusy, setClipBusy] = useState(false);
  const [clipError, setClipError] = useState<string | null>(null);
  const [clipResult, setClipResult] = useState<{
    title: string;
    markdown: string;
    isMostlyEnglish: boolean;
    sourceUrl: string;
    coverUrl?: string;
  } | null>(null);

  const providers = useMemo<LookupProviders>(
    () => ({
      lookupOnline: (word) => api.lookupWordOnline(word),
      lookupOfflineDict: (word) => api.lookupOfflineDictionary(word),
      listAiProviders: () => api.listAiProviders(),
      aiChat: (providerId, messages, temperature) =>
        api.aiChatCompletion(providerId, messages, temperature),
    }),
    [],
  );

  const refreshDictStats = useCallback(async () => {
    try {
      const stats = await api.offlineDictionaryStats();
      if (stats && typeof stats.count === "number") {
        setDictStats({ count: stats.count, bytes: typeof stats.bytes === "number" ? stats.bytes : 0 });
      } else {
        setDictStats({ count: 0, bytes: 0 });
      }
    } catch {
      setDictStats({ count: 0, bytes: 0 });
    }
  }, []);

  useEffect(() => {
    void refreshDictStats();
  }, [refreshDictStats]);

  // v2.6 生词判定：懒加载常见度词频表（单独 chunk），并丢弃旧版按点击次数累加的遭遇计数。
  useEffect(() => {
    let alive = true;
    void loadWordFrequencyIndex()
      .then((index) => {
        if (alive) setFreqIndex(index);
      })
      .catch(() => {
        // 词频表加载失败时退化为只按背词记录判定（未学词先标「未判定」）。
      });
    try {
      localStorage.removeItem(LEGACY_WORD_ENCOUNTERS_STORAGE_KEY);
    } catch {
      // ignore
    }
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    saveRssFeeds(rssFeeds);
  }, [rssFeeds]);

  // 跨端同步拉到新的 RSS 源 / 高频生词后刷新界面状态。
  useEffect(() => {
    const onUserStateChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ ids?: string[] }>).detail;
      const ids = detail?.ids;
      if (!Array.isArray(ids)) return;
      if (ids.includes("rss-feeds")) setRssFeeds(loadRssFeeds());
      if (ids.includes("word-encounters")) setHighFreqList(getHighFreqWords());
    };
    window.addEventListener(USER_STATE_CHANGED_EVENT, onUserStateChanged);
    return () => window.removeEventListener(USER_STATE_CHANGED_EVENT, onUserStateChanged);
  }, []);

  useEffect(() => {
    if (!addOpen && !dictOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (dictOpen && !dictBusy) setDictOpen(false);
      if (addOpen && !pdfBusy) setAddOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [addOpen, dictOpen, dictBusy, pdfBusy]);

  const article = useMemo(
    () => articles.find((item) => item.id === currentId) ?? articles[0] ?? SAMPLE_ARTICLE,
    [articles, currentId],
  );
  const paragraphs = useMemo<ArticleParagraph[]>(
    () => tokenizeArticleParagraphs(article.content, learningLanguage),
    [article.content, learningLanguage],
  );

  // 译文显示状态（是否中英双语 / 纯英文下已展开的段落）按文章持久化在 localStorage：
  // 旧版本只缓存了译文没存显示状态的文章，只要已有缓存译文就默认直接中英双语展示，
  // 避免“上次翻译过、下次进入又变回纯英文”的假丢失。
  const currentTranslationView = translationViews[article.id];
  const hasCachedTranslation = useMemo(
    () =>
      paragraphs.some((para, index) => Boolean(translations[translationKey(article.id, index, para.text)])),
    [article.id, paragraphs, translations],
  );
  const bilingual = currentTranslationView ? currentTranslationView.bilingual : hasCachedTranslation;
  const revealedTranslations = useMemo(
    () => new Set(currentTranslationView?.revealed ?? []),
    [currentTranslationView],
  );
  const updateTranslationView = useCallback(
    (updater: (view: ArticleTranslationView) => ArticleTranslationView) => {
      setTranslationViews((prev) => {
        const current = prev[article.id] ?? { bilingual: hasCachedTranslation, revealed: [] };
        return { ...prev, [article.id]: updater(current) };
      });
    },
    [article.id, hasCachedTranslation],
  );
  const revealTranslationKey = useCallback(
    (key: string) => {
      updateTranslationView((view) =>
        view.revealed.includes(key) ? view : { ...view, revealed: [...view.revealed, key] },
      );
    },
    [updateTranslationView],
  );

  // v2.6 生词判定：不再看「是否在单词本」，而是按背词掌握度 + 词频水平推断（见 lib/vocabMastery.ts）。
  const vocabCardIndex = useMemo(() => getVocabCardIndex(cards), [cards]);
  const vocabLookup = vocabCardIndex.lookup;

  const vocabLevel = useMemo(
    () => estimateVocabLevel(cards, (word) => (freqIndex ? freqIndex.bandOf(word) : null)),
    [cards, freqIndex],
  );
  const wordVerdicts = useMemo(() => {
    const verdicts = new Map<string, ArticleWordVerdict>();
    for (const para of paragraphs) {
      for (const token of para.tokens) {
        if (token.type !== "word" || !token.word || verdicts.has(token.word)) continue;
        const card = pickVocabCardForToken(vocabCardIndex, token.word);
        const band = freqIndex ? freqIndex.bandOf(token.word) : null;
        verdicts.set(token.word, classifyArticleWord(card, band, vocabLevel));
      }
    }
    return verdicts;
  }, [paragraphs, vocabCardIndex, freqIndex, vocabLevel]);

  const highlightedWords = useMemo(() => {
    const matched = new Set<string>();
    for (const [word, verdict] of wordVerdicts) {
      if (verdict.isNew) matched.add(word);
    }
    return matched;
  }, [wordVerdicts]);

  // 文中已在单词本内的词：只作为「收录范围」展示，不再计作生词。
  const inVocabWords = useMemo(() => {
    const matched = new Set<string>();
    for (const word of wordVerdicts.keys()) {
      if (vocabIndexMatches(vocabLookup, word)) matched.add(word);
    }
    return matched;
  }, [wordVerdicts, vocabLookup]);

  // 高频生词只展示当前仍判为生词、且在不同文章出现过 ≥ 2 篇的词（已掌握/已斩杀/未学但属常见档的自动移出；不要求出现在当前文章）。
  const activeHighFreqList = useMemo(
    () =>
      highFreqList.filter((item) => {
        const card = pickVocabCardForToken(vocabCardIndex, item.word);
        const band = freqIndex ? freqIndex.bandOf(item.word) : null;
        return classifyArticleWord(card, band, vocabLevel).isNew;
      }),
    [highFreqList, vocabCardIndex, freqIndex, vocabLevel],
  );

  const isWordInVocab = useCallback(
    (word: string): boolean => {
      const key = word.trim().toLowerCase();
      if (!key) return false;
      if (addedWords.has(key)) return true;
      return vocabIndexMatches(vocabLookup, key);
    },
    [addedWords, vocabLookup],
  );

  const sentences = useMemo(() => splitArticleSentences(article.content), [article.content]);
  const aiBookmarks = useMemo(
    () => loadWebBookmarks().filter((item) => item.category === "ai"),
    [],
  );
  const selectedWebAi =
    aiBookmarks.find((item) => item.id === writingWebAiId) ?? aiBookmarks[0] ?? null;
  const writingPhrases = useMemo(() => extractCorrectionPhrases(writingReply), [writingReply]);

  useEffect(() => {
    try {
      localStorage.setItem(ARTICLES_KEY, JSON.stringify(articles));
    } catch {
      // 忽略存储配额错误
    }
    const synced = syncedArticlesRef.current;
    if (!synced) return;
    const pending = articles.filter(
      (item) => item.id !== SAMPLE_ARTICLE.id && synced.get(item.id) !== item.updatedAt,
    );
    for (const item of pending) synced.set(item.id, item.updatedAt);
    if (pending.length > 0) {
      void api.saveReadingArticles(pending.map(articleToRow)).catch(() => {
        for (const item of pending) {
          if (synced.get(item.id) === item.updatedAt) synced.delete(item.id);
        }
      });
    }
    const liveIds = new Set(articles.map((item) => item.id));
    const removed = [...synced.keys()].filter(
      (id) => id !== SAMPLE_ARTICLE.id && !liveIds.has(id),
    );
    for (const id of removed) synced.delete(id);
    for (const id of removed) {
      void api.deleteReadingArticle(id).catch(() => {
        // 删除失败不阻塞界面；下次同步对齐时本机文章仍会被识别为“待删除/待上传”的最新状态。
      });
    }
  }, [articles]);

  useEffect(() => {
    try {
      localStorage.setItem(CURRENT_ARTICLE_KEY, currentId);
    } catch {
      // ignore
    }
  }, [currentId]);

  useEffect(() => {
    try {
      localStorage.setItem(TRANSLATIONS_KEY, JSON.stringify(translations));
    } catch {
      // ignore
    }
    const synced = syncedTranslationsRef.current;
    if (!synced) return;
    const now = Date.now();
    const pending: ReadingTranslationRow[] = [];
    for (const [key, text] of Object.entries(translations)) {
      if (typeof text !== "string" || !text.trim()) continue;
      if (synced.get(key) === text) continue;
      synced.set(key, text);
      pending.push(translationToRow(key, key.split(":")[0] ?? "", text, now));
    }
    if (pending.length > 0) {
      void api.saveReadingTranslations(pending).catch(() => {
        for (const row of pending) {
          if (synced.get(row.id) === row.text) synced.delete(row.id);
        }
      });
    }
  }, [translations]);

  useEffect(() => {
    try {
      localStorage.setItem(TRANSLATION_VIEW_KEY, JSON.stringify(translationViews));
    } catch {
      // ignore
    }
  }, [translationViews]);

  useEffect(() => {
    setSelectedWord(null);
    setTranslationError(null);
    setVocabError(null);
    setImportError(null);
    setDictationInputs({});
    setDictationChecked({});
    setPlayingSentence(null);
    setRevealOriginal(false);
    if (loopTimerRef.current !== null) {
      window.clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    stopSpeaking();
    setHighFreqList(getHighFreqWords());
  }, [currentId]);

  useEffect(() => {
    setSelectedWord(null);
  }, [studyMode]);

  useEffect(() => {
    return () => {
      if (loopTimerRef.current !== null) window.clearTimeout(loopTimerRef.current);
      stopSpeaking();
    };
  }, []);

  useEffect(() => {
    if (!selectedWord) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (target.closest("[data-article-word]")) return;
      setSelectedWord(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedWord(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [selectedWord]);

  const openAddModal = (tab: AddArticleTab) => {
    setAddTab(tab);
    setAddOpen(true);
    setPickerOpen(false);
    setSelectedWord(null);
    setImportError(null);
    setPdfError(null);
    setPdfNotice(null);
    setRssSourceError(null);
    if (tab === "rss") void refreshDictStats();
  };

  const closeAddModal = () => {
    if (pdfBusy) return;
    setAddOpen(false);
    setImportError(null);
    setPdfError(null);
  };

  const saveNewArticle = useCallback(
    (
      title: string,
      content: string,
      source: string,
      extra?: { sourceDocId?: string; sourcePage?: number; coverUrl?: string },
    ) => {
      const trimmed = content.trim();
      if (!trimmed) {
        setImportError(langProfile.articleImportEmptyError);
        return;
      }
      const now = Date.now();
      const cover = extra?.coverUrl?.trim();
      const item: SavedArticle = {
        id: `article-${now}-${Math.random().toString(36).slice(2, 7)}`,
        title: title.trim() || titleFromText(trimmed, "未命名文章"),
        content: trimmed,
        source,
        createdAt: now,
        updatedAt: now,
        ...(cover && /^https?:\/\//i.test(cover) ? { coverUrl: cover } : {}),
        ...(extra?.sourceDocId?.trim()
          ? { sourceDocId: extra.sourceDocId.trim() }
          : {}),
        ...(extra?.sourcePage && extra.sourcePage > 0
          ? { sourcePage: Math.floor(extra.sourcePage) }
          : {}),
      };
      setArticles((prev) => [item, ...prev]);
      setCurrentId(item.id);
      setViewMode("reading");
      setAddOpen(false);
      setAddTab("paste");
      setImportTitle("");
      setImportText("");
      setImportError(null);
      onToast?.("success", `已导入文章「${item.title}」`);
    },
    [onToast],
  );

  const handleFilePicked = async (file: File | undefined | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const baseName = file.name.replace(/\.(txt|md|markdown)$/i, "");
      saveNewArticle(baseName || titleFromText(text, "导入文章"), text, `文件：${file.name}`);
    } catch {
      setImportError("读取文件失败，请确认是 UTF-8 文本文件");
    }
  };

  const openCoursePicker = async () => {
    setAddOpen(false);
    setPickerOpen((open) => !open);
    if (pickerOpen) return;
    setPickerLoading(true);
    try {
      const notes = await api.listNotes(null);
      setPickerNotes(Array.isArray(notes) ? notes.filter((note) => !note.deletedAt) : []);
    } catch {
      setPickerNotes([]);
    } finally {
      setPickerLoading(false);
    }
  };

  const loadNoteAsArticle = (note: Note) => {
    const plain = cleanTextForSpeech(note.contentMd) || note.contentMd;
    saveNewArticle(note.title || "课程笔记", plain, "课程笔记");
    setPickerOpen(false);
  };

  const loadDocumentAsArticle = async (doc: DocumentItem) => {
    setPickerLoading(true);
    try {
      const raw = await api.readDocumentBytes(doc.id);
      const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      const text = new TextDecoder("utf-8").decode(bytes);
      saveNewArticle(doc.title || "课程文档", text, "课程文档");
      setPickerOpen(false);
    } catch {
      setImportError("读取课程文档失败：仅支持已导入的纯文本 / Markdown 文档");
    } finally {
      setPickerLoading(false);
    }
  };

  const handleWordClick = async (
    word: string,
    display: string,
    sentence: string,
    target: HTMLElement,
  ) => {
    const rect = target.getBoundingClientRect();
    const width = 360;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const top = rect.bottom + 8 + 320 > window.innerHeight ? Math.max(12, rect.top - 320) : rect.bottom + 8;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setVocabError(null);
    const verdict = wordVerdicts.get(normalizeLookupWord(word));
    // 只有按掌握度判为「生词」的词才计入高频生词；且同一篇文章内重复点击不累加（见 recordWordEncounter）。
    let highFreqCount = 0;
    if (verdict?.isNew) {
      const encounter = recordWordEncounter(word, article.title || article.id);
      highFreqCount = encounter?.count ?? 0;
      setHighFreqList(getHighFreqWords());
    }
    setSelectedWord({
      word,
      display,
      sentence,
      top,
      left,
      result: null,
      loading: true,
      error: null,
      aiLoading: false,
      highFreqCount,
    });
    try {
      const result = await lookupWord(word, sentence, cards, providers, undefined, learningLanguage);
      if (requestIdRef.current !== requestId) return;
      setSelectedWord((prev) =>
        prev ? { ...prev, result, loading: false, error: null } : prev,
      );
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      const message = err instanceof Error ? err.message : String(err);
      setSelectedWord((prev) =>
        prev ? { ...prev, loading: false, error: message } : prev,
      );
    }
  };

  const handleAiContext = async () => {
    if (!selectedWord || selectedWord.aiLoading) return;
    const current = selectedWord;
    setSelectedWord({ ...current, aiLoading: true, error: null });
    try {
      const result = await lookupWordWithAiContext(
        current.word,
        current.sentence,
        providers,
        current.result,
        undefined,
        learningLanguage,
      );
      setSelectedWord((prev) =>
        prev ? { ...prev, result, aiLoading: false, error: null } : prev,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setSelectedWord((prev) =>
        prev ? { ...prev, aiLoading: false, error: message } : prev,
      );
    }
  };

  const handleAddVocab = async () => {
    if (!selectedWord || savingWord) return;
    const word = (selectedWord.result?.word || selectedWord.word || "").trim();
    if (!word) return;
    if (isWordInVocab(word)) return;
    setSavingWord(true);
    setVocabError(null);
    try {
      const vocabCourse = await onEnsureVocabCourse();
      if (!vocabCourse?.id) {
        setVocabError("无法创建或找到独立课程「单词本」");
        return;
      }
      const result = selectedWord.result;
      const meanings: string[] = [];
      if (result?.chineseMeaning) meanings.push(result.chineseMeaning);
      for (const def of result?.definitions ?? []) {
        for (const meaning of def.meanings) {
          if (meaning && !meanings.includes(meaning)) meanings.push(meaning);
        }
      }
      const partOfSpeech = result?.definitions?.find((def) => def.partOfSpeech)?.partOfSpeech ?? "";
      const draft = serializeVocabEntry(
        {
          word,
          phonetic: result?.phonetic ?? "",
          partOfSpeech,
          meanings: meanings.length > 0 ? meanings.slice(0, 3) : ["（精读生词，待补充释义）"],
          example: selectedWord.sentence.trim(),
          exampleTranslation: result?.notice?.replace(/^语境翻译：/, "") ?? "",
          roots: "",
          source: article.sourceDocId
            ? { docId: article.sourceDocId, page: article.sourcePage ?? null }
            : null,
        },
        [VOCAB_TAG, langProfile.articleDefaultTag],
      );
      const ok = await onCreateFlashcard({
        courseId: vocabCourse.id,
        frontMd: draft.frontMd,
        backMd: draft.backMd,
        sourceType: draft.sourceType,
        tags: draft.tags,
      });
      if (!ok) {
        setVocabError("加入生词本失败，请稍后重试");
        return;
      }
      setAddedWords((prev) => new Set(prev).add(word.toLowerCase()));
      onToast?.("success", `已把「${word}」加入生词本，并带上原句例句`);
    } catch (err) {
      setVocabError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingWord(false);
    }
  };

  // v1.3 Batch 4：批量加词 / 听写 / 写作批改 / URL 剪藏
  const addWordsToVocab = async (
    items: Array<{ word: string; example?: string; tag?: string }>,
    successLabel?: string,
  ): Promise<number> => {
    const seen = new Set<string>();
    const pending = items.filter((item) => {
      const word = item.word.trim();
      if (!word) return false;
      const key = word.toLowerCase();
      if (seen.has(key) || isWordInVocab(word)) return false;
      seen.add(key);
      return true;
    });
    if (pending.length === 0) {
      onToast?.("info", "这些词都已在生词本中");
      return 0;
    }
    try {
      const vocabCourse = await onEnsureVocabCourse();
      if (!vocabCourse?.id) {
        onToast?.("error", "无法创建或找到独立课程「单词本」");
        return 0;
      }
      let added = 0;
      for (const item of pending) {
        const word = item.word.trim();
        const draft = serializeVocabEntry(
          {
            word,
            phonetic: "",
            partOfSpeech: "",
            meanings: ["（待补充释义）"],
            example: (item.example ?? "").trim(),
            exampleTranslation: "",
            roots: "",
            source: null,
          },
          [VOCAB_TAG, item.tag ?? langProfile.articleDefaultTag],
        );
        const ok = await onCreateFlashcard({
          courseId: vocabCourse.id,
          frontMd: draft.frontMd,
          backMd: draft.backMd,
          sourceType: draft.sourceType,
          tags: draft.tags,
        });
        if (ok) {
          added += 1;
          setAddedWords((prev) => new Set(prev).add(word.toLowerCase()));
        }
      }
      if (added > 0) {
        onToast?.(
          "success",
          successLabel ? successLabel.replace("{n}", String(added)) : `已把 ${added} 个词加入生词本`,
        );
      }
      return added;
    } catch (err) {
      onToast?.("error", err instanceof Error ? err.message : String(err));
      return 0;
    }
  };

  const handleBatchAddHighFreq = async () => {
    if (highFreqAdding) return;
    setHighFreqAdding(true);
    try {
      const items = activeHighFreqList.map((item) => ({
        word: item.word,
        example: item.sources[0] ? `高频出处：${item.sources[0]}` : "",
        tag: "高频生词",
      }));
      await addWordsToVocab(items, "已把 {n} 个高频生词加入单词本");
      setHighFreqList(getHighFreqWords());
    } finally {
      setHighFreqAdding(false);
    }
  };

  const clearLoopTimer = () => {
    if (loopTimerRef.current !== null) {
      window.clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
  };

  const stopListening = () => {
    clearLoopTimer();
    stopSpeaking();
    setPlayingSentence(null);
  };

  function playSentence(index: number): void {
    const sentence = sentences[index];
    if (!sentence) return;
    clearLoopTimer();
    stopSpeaking();
    setPlayingSentence(index);
    const rate = listenSpeedRef.current;
    const result = speakText(sentence, langProfile.ttsLang, rate);
    if (!result.ok) {
      setPlayingSentence(null);
      onToast?.(
        "info",
        result.reason === "no-voice"
          ? langProfile.offlineVoiceHint
          : "当前环境暂不支持语音朗读",
      );
      return;
    }
    const words = sentence.split(/\s+/).filter(Boolean).length;
    const durationMs = Math.max(1200, Math.round((words * 430 + 900) / rate));
    loopTimerRef.current = window.setTimeout(() => {
      loopTimerRef.current = null;
      if (listenLoopRef.current) playSentence(index);
      else setPlayingSentence((cur) => (cur === index ? null : cur));
    }, durationMs);
  }

  const wrongWordsForSentence = (index: number): string[] => {
    const sentence = sentences[index] ?? "";
    const typed = (dictationInputs[index] ?? "").toLowerCase();
    const typedSet = new Set(typed.match(/[a-z]+(?:['’-][a-z]+)*/g) ?? []);
    const expected = sentence.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) ?? [];
    const out: string[] = [];
    for (const raw of expected) {
      const norm = raw.toLowerCase().replace(/[’]/g, "'");
      if (typedSet.has(norm)) continue;
      if (!out.some((word) => word.toLowerCase() === raw.toLowerCase())) out.push(raw);
    }
    return out;
  };

  const openWebAiBookmark = async (bookmark: (typeof aiBookmarks)[number] | null) => {
    if (!bookmark) {
      setWritingError("还没有可用的免费网页 AI 书签");
      return;
    }
    const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    if (bookmark.openExternal) {
      try {
        if (inTauri) await api.openExternalUrl(bookmark.url);
        else window.open(bookmark.url, "_blank", "noopener,noreferrer");
        return;
      } catch {
        // 回退到学习 Web 窗口
      }
    }
    try {
      if (inTauri) await api.openStudyWebWindow(bookmark.url, bookmark.name);
      else window.open(bookmark.url, "_blank", "noopener,noreferrer");
    } catch {
      try {
        window.open(bookmark.url, "_blank", "noopener,noreferrer");
      } catch {
        // ignore popup failure
      }
    }
  };

  const handleWritingAiCorrect = async () => {
    const text = writingText.trim();
    if (!text) {
      setWritingError(langProfile.writingEmptyError);
      return;
    }
    if (writingBusy) return;
    setWritingBusy(true);
    setWritingError(null);
    try {
      const list = (await providers.listAiProviders?.()) ?? [];
      const provider = list.find((item) => item.isDefault) ?? list[0];
      if (!provider || !providers.aiChat) {
        throw new Error("还没配置 AI 模型：可先用下方「免费网页 AI 零成本批改」");
      }
      const reply = await providers.aiChat(
        provider.id,
        [
          { role: "system", content: langProfile.writingSystemPrompt },
          { role: "user", content: buildWritingCorrectionPrompt(text, writingLevel, learningLanguage) },
        ],
        0.3,
      );
      setWritingReply(String(reply ?? "").trim());
      onToast?.("success", "AI 批改完成，可一键把地道表达加入生词本");
    } catch (err) {
      setWritingError(err instanceof Error ? err.message : String(err));
    } finally {
      setWritingBusy(false);
    }
  };

  const handleWritingCopyOpen = async () => {
    const text = writingText.trim();
    if (!text) {
      setWritingError(langProfile.writingEmptyError);
      return;
    }
    setWritingError(null);
    const prompt = buildWritingCorrectionPrompt(text, writingLevel, learningLanguage);
    const copied = await copyTextToClipboard(prompt);
    if (!copied) {
      setWritingError("复制失败，请手动复制 Prompt 或检查剪贴板权限");
      return;
    }
    await openWebAiBookmark(selectedWebAi);
    onToast?.(
      "info",
      "已复制批改 Prompt，请在网页 AI 中粘贴发送，再把回复粘贴到下方框",
    );
  };

  const handleWritingApplyPaste = () => {
    const text = writingPaste.trim();
    if (!text) {
      setWritingError("请先粘贴网页 AI 的批改回复");
      return;
    }
    setWritingError(null);
    setWritingReply(text);
    setWritingPaste("");
  };

  const handleWritingAddPhrases = async (phrases: string[]) => {
    await addWordsToVocab(
      phrases.map((phrase) => ({ word: phrase, tag: "写作地道表达" })),
      "已把 {n} 个地道表达加入生词本",
    );
  };

  const handleWritingSaveNote = async () => {
    const content = writingReply.trim();
    if (!content) {
      setWritingError("还没有可保存的批改结果");
      return;
    }
    if (writingNoteBusy) return;
    setWritingNoteBusy(true);
    setWritingError(null);
    try {
      let course = courses.find((item) => !item.deletedAt && !isVocabCourse(item));
      if (!course) course = (await onEnsureVocabCourse()) ?? undefined;
      if (!course?.id) throw new Error("还没有课程，请先创建一门课程");
      const title = `${langProfile.writingTitlePrefix} · ${writingLevelLabel(writingLevel)}`;
      const contentMd = `# ${title}\n\n## 原文\n\n${writingText.trim() || "（未填写原文）"}\n\n## 批改结果\n\n${content}`;
      await api.createNote({
        courseId: course.id,
        title,
        contentMd,
        noteType: "summary",
        tags: [...langProfile.writingTags],
      });
      onToast?.("success", `批改结果已保存为「${course.name}」课程笔记`);
    } catch (err) {
      setWritingError(err instanceof Error ? err.message : String(err));
    } finally {
      setWritingNoteBusy(false);
    }
  };

  const handleFetchClip = async () => {
    const normalized = normalizeWebUrl(clipUrl);
    if (!normalized) {
      setClipError("请输入有效的 http / https 网址");
      return;
    }
    if (clipBusy) return;
    setClipBusy(true);
    setClipError(null);
    try {
      const html = await api.fetchTimetableUrl(normalized);
      const extracted = extractReadableMarkdownFromHtml(html, normalized, learningLanguage);
      setClipResult({ ...extracted, sourceUrl: normalized });
    } catch (err) {
      setClipError(formatRssFetchError(err, "clip"));
    } finally {
      setClipBusy(false);
    }
  };

  const handleClipSaveNote = async () => {
    if (!clipResult) return;
    setClipError(null);
    try {
      let course = courses.find((item) => !item.deletedAt && !isVocabCourse(item));
      if (!course) course = (await onEnsureVocabCourse()) ?? undefined;
      if (!course?.id) throw new Error("还没有课程，请先创建一门课程");
      await api.createNote({
        courseId: course.id,
        title: clipResult.title,
        contentMd: clipResult.markdown,
        noteType: "note",
        tags: ["网页剪藏"],
      });
      onToast?.("success", `已剪藏为「${course.name}」课程笔记`);
    } catch (err) {
      setClipError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClipSendReading = () => {
    if (!clipResult) return;
    const readingText = cleanMarkdownForIntensiveReading(clipResult.markdown) || clipResult.markdown;
    saveNewArticle(
      clipResult.title,
      readingText,
      `网页剪藏：${clipResult.sourceUrl}`,
      clipResult.coverUrl ? { coverUrl: clipResult.coverUrl } : undefined,
    );
    setClipResult(null);
    setClipUrl("");
    setStudyMode("reading");
  };

  // v2.0 Batch 3：PDF 精读（课程书架 / 本地 PDF + 页码范围 + 文字层/扫描 OCR 自动识别）
  const pdfDocs = useMemo(
    () =>
      documents.filter((doc) => {
        const type = (doc.fileType || "").toLowerCase();
        const path = (doc.filePath || "").toLowerCase();
        return type.includes("pdf") || /\.pdf$/.test(path);
      }),
    [documents],
  );

  const handlePdfFilePicked = async (file: File | undefined | null) => {
    if (!file || pdfBusy) return;
    setPdfError(null);
    setPdfNotice(null);
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      setPdfError("请选择 .pdf 文件");
      return;
    }
    if (file.size > 80 * 1024 * 1024) {
      setPdfError("PDF 超过 80 MB，建议先拆分文档或只导入需要的页面");
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      setPdfLocalFile({ name: file.name.replace(/\.pdf$/i, ""), bytes });
      setPdfPickDocId(null);
    } catch (err) {
      setPdfError(`读取 PDF 失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handlePdfExtract = async () => {
    if (pdfBusy) return;
    const selectedDoc = pdfPickDocId
      ? pdfDocs.find((doc) => doc.id === pdfPickDocId) ?? null
      : null;
    if (!selectedDoc && !pdfLocalFile) {
      setPdfError("请先选择课程书架里的 PDF，或从本地选择 .pdf 文件");
      return;
    }
    const rangeInput = pdfRange.trim() || "1-3";
    const pages = parsePageRange(rangeInput, 100000, PDF_READING_MAX_PAGES);
    if (pages.length === 0) {
      setPdfError("请输入有效页码范围，例如 1-3 或 1,3,5-7（单次最多 20 页）");
      return;
    }
    setPdfBusy(true);
    setPdfError(null);
    setPdfNotice(null);
    setPdfProgress(null);
    try {
      let bytes: Uint8Array;
      if (selectedDoc) {
        const raw = await api.readDocumentBytes(selectedDoc.id);
        bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      } else {
        bytes = pdfLocalFile!.bytes;
      }
      const result = await extractPdfPagesForReading({
        docId: selectedDoc?.id ?? `local-pdf-${Date.now()}`,
        bytes,
        pages,
        onProgress: (progress) =>
          setPdfProgress({ done: progress.done, total: progress.total, page: progress.page }),
      });
      if (!result.text.trim() || result.totalExtractedPages === 0) {
        setPdfError(
          "这本 PDF 未能提取到文字（可能是纯图片扫描件且本机离线 OCR 不可用，或页码超出总页数）",
        );
        return;
      }
      const docTitle = selectedDoc
        ? selectedDoc.title.replace(/\.pdf$/i, "")
        : pdfLocalFile!.name;
      const pagesLabel =
        pages.length === 1 ? `${pages[0]}` : `${pages[0]}-${pages[pages.length - 1]}`;
      const ocrNote =
        result.usedOcrPages.length > 0 ? `（其中 ${result.usedOcrPages.length} 页走离线 OCR）` : "";
      const firstPage = pages[0];
      const notice = `已提取 ${result.totalExtractedPages} 页${ocrNote}，已送入${langProfile.readingLabel}`;
      saveNewArticle(
        `${docTitle} · P.${pagesLabel}`,
        result.text,
        `PDF 精读：${docTitle} · 原文 P.${firstPage}`,
        selectedDoc ? { sourceDocId: selectedDoc.id, sourcePage: firstPage } : undefined,
      );
      setPdfNotice(notice);
      setStudyMode("reading");
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : String(err));
    } finally {
      setPdfBusy(false);
      setPdfProgress(null);
    }
  };

  // v2.0 Batch 3：每日外刊 RSS（复用后端安全抓取 + webClipper 清洗）
  const updateRssFeed = (id: string, patch: Partial<RssFeedSource>) => {
    setRssFeeds((prev) => prev.map((feed) => (feed.id === id ? { ...feed, ...patch } : feed)));
  };

  const handleRssRefresh = async () => {
    if (rssLoading) return;
    const enabled = rssFeeds.filter((feed) => feed.enabled);
    if (enabled.length === 0) {
      setRssErrors(["请先勾选至少一个订阅源"]);
      setRssMessage(null);
      return;
    }
    setRssLoading(true);
    setRssErrors([]);
    setRssMessage(null);
    const failures: string[] = [];
    const collected: Array<{ items: RssArticleItem[] }> = [];
    await Promise.all(
      enabled.map(async (feed) => {
        try {
          const xml = await api.fetchTimetableUrl(feed.url);
          const items = parseRssOrAtomXml(xml, feed.name);
          if (items.length === 0) {
            failures.push(`${feed.name}：未解析到文章`);
          }
          collected.push({ items });
        } catch (err) {
          failures.push(`${feed.name}：${formatRssFetchError(err, "feed")}`);
        }
      }),
    );
    const merged = mergeRssFeedItems(collected);
    setRssArticles(merged);
    setRssErrors(failures);
    setRssMessage(
      merged.length > 0
        ? `已刷新 ${enabled.length} 个订阅源，共 ${merged.length} 篇最新文章`
        : "没有获取到最新文章，请检查网络或稍后重试",
    );
    setRssLoading(false);
  };

  const handleRssAddCustom = () => {
    setRssSourceError(null);
    const result = appendCustomRssFeed(rssFeeds, rssCustomName, rssCustomUrl);
    if (result.error || !result.source) {
      setRssSourceError(result.error ?? "无法添加订阅源");
      return;
    }
    setRssFeeds(result.feeds);
    setRssCustomName("");
    setRssCustomUrl("");
  };

  const handleRssReset = () => {
    setRssFeeds(resetRssFeeds());
    setRssArticles([]);
    setRssErrors([]);
    setRssMessage("已恢复默认订阅源");
    setRssSourceError(null);
  };

  const handleRssOpenArticle = async (item: RssArticleItem) => {
    if (rssClipBusy) return;
    setRssClipBusy(item.link);
    setRssErrors([]);
    setRssMessage(null);
    try {
      const html = await api.fetchTimetableUrl(item.link);
      const extracted = extractReadableMarkdownFromHtml(html, item.link, learningLanguage);
      const cleaned = cleanMarkdownForIntensiveReading(extracted.markdown) || item.summary.trim();
      if (!cleaned) throw new Error("正文清洗结果为空");
      const coverUrl = extracted.coverUrl || item.coverUrl;
      saveNewArticle(
        extracted.title || item.title,
        cleaned,
        `每日外刊：${item.feedName} · ${item.link}`,
        coverUrl ? { coverUrl } : undefined,
      );
      setStudyMode("reading");
    } catch (err) {
      const reason = formatRssFetchError(err, "article");
      const fallbackSummary = item.summary.trim();
      if (fallbackSummary) {
        saveNewArticle(
          item.title,
          fallbackSummary,
          `每日外刊（RSS 摘要）：${item.feedName} · ${item.link}`,
          item.coverUrl ? { coverUrl: item.coverUrl } : undefined,
        );
        setStudyMode("reading");
        setRssMessage(`原网页暂不可访问（${reason}），已载入 RSS 摘要供精读`);
        onToast?.("info", "原网页拒绝访问，已载入 RSS 摘要");
      } else {
        setRssErrors([`打开文章失败：${reason}`]);
      }
    } finally {
      setRssClipBusy(null);
    }
  };

  // v2.0 Batch 3：离线词典管理（导入 / 清空 / 状态刷新）
  const applyDictStats = async () => {
    await refreshDictStats();
  };

  const handleDictFilePicked = async (file: File | undefined | null) => {
    if (!file || dictBusy) return;
    setDictBusy(true);
    setDictError(null);
    setDictNotice(null);
    try {
      if (file.size > 150 * 1024 * 1024) {
        setDictError("词表文件过大（超过 150 MB），建议拆分后导入");
        return;
      }
      const content = await file.text();
      if (!content.trim()) {
        setDictError("词表文件是空的");
        return;
      }
      const report = await api.importOfflineDictionaryText(content);
      await applyDictStats();
      const imported = report && typeof report.imported === "number" ? report.imported : 0;
      const skipped = report && typeof report.skipped === "number" ? report.skipped : 0;
      setDictNotice(
        `已从「${file.name}」导入 ${imported} 条${skipped > 0 ? `（跳过 ${skipped} 条）` : ""}，离线查词即刻生效`,
      );
      onToast?.("success", `离线词典已导入 ${imported} 条`);
    } catch (err) {
      setDictError(err instanceof Error ? err.message : String(err));
    } finally {
      setDictBusy(false);
    }
  };

  const handleDictImportText = async () => {
    if (dictBusy) return;
    const content = dictCsvText.trim();
    if (!content) {
      setDictError("请粘贴 CSV / TSV 词表内容，或选择文件导入");
      return;
    }
    setDictBusy(true);
    setDictError(null);
    setDictNotice(null);
    try {
      const report = await api.importOfflineDictionaryText(content);
      await applyDictStats();
      const imported = report && typeof report.imported === "number" ? report.imported : 0;
      const skipped = report && typeof report.skipped === "number" ? report.skipped : 0;
      setDictNotice(
        `已导入 ${imported} 条${skipped > 0 ? `（跳过 ${skipped} 条）` : ""}，离线查词即刻生效`,
      );
      setDictCsvText("");
      onToast?.("success", `离线词典已导入 ${imported} 条`);
    } catch (err) {
      setDictError(err instanceof Error ? err.message : String(err));
    } finally {
      setDictBusy(false);
    }
  };

  const handleDictImportPath = async () => {
    if (dictBusy) return;
    const path = dictPath.trim();
    if (!path) {
      setDictError("请输入本机词表文件路径");
      return;
    }
    setDictBusy(true);
    setDictError(null);
    setDictNotice(null);
    try {
      const report = await api.importOfflineDictionaryPath(path);
      await applyDictStats();
      const imported = report && typeof report.imported === "number" ? report.imported : 0;
      const skipped = report && typeof report.skipped === "number" ? report.skipped : 0;
      setDictNotice(
        `已按路径导入 ${imported} 条${skipped > 0 ? `（跳过 ${skipped} 条）` : ""}，离线查词即刻生效`,
      );
      setDictPath("");
      onToast?.("success", `离线词典已导入 ${imported} 条`);
    } catch (err) {
      setDictError(err instanceof Error ? err.message : String(err));
    } finally {
      setDictBusy(false);
    }
  };

  const handleDictClear = async () => {
    if (dictBusy) return;
    setDictBusy(true);
    setDictError(null);
    setDictNotice(null);
    try {
      const stats = await api.clearOfflineDictionary();
      if (stats && typeof stats.count === "number") {
        setDictStats({ count: stats.count, bytes: typeof stats.bytes === "number" ? stats.bytes : 0 });
      } else {
        await applyDictStats();
      }
      setDictNotice("已清空离线词典");
      onToast?.("success", "已清空离线词典");
    } catch (err) {
      setDictError(err instanceof Error ? err.message : String(err));
    } finally {
      setDictBusy(false);
    }
  };

  const translateParagraph = useCallback(
    async (index: number, force = false): Promise<boolean> => {
      const para = paragraphs[index];
      if (!para) return true;
      const key = translationKey(article.id, index, para.text);
      const cached = translations[key];
      if (cached && !force) {
        revealTranslationKey(key);
        return true;
      }
      setTranslatingParagraph(index);
      setTranslationError(null);
      try {
        const translated = await translateWithAi(para.text, providers);
        if (!translated) throw new Error("AI 返回了空译文，请稍后重试");
        setTranslations((prev) => ({ ...prev, [key]: translated }));
        revealTranslationKey(key);
        return true;
      } catch (err) {
        setTranslationError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setTranslatingParagraph((current) => (current === index ? null : current));
      }
    },
    [article.id, paragraphs, providers, translations, revealTranslationKey],
  );

  const translateAll = async () => {
    if (translatingAll) return;
    updateTranslationView((view) => ({ ...view, bilingual: true }));
    setTranslatingAll(true);
    setTranslationError(null);
    try {
      for (let i = 0; i < paragraphs.length; i += 1) {
        const key = translationKey(article.id, i, paragraphs[i].text);
        if (translations[key]) continue;
        const ok = await translateParagraph(i);
        if (!ok) break;
      }
    } finally {
      setTranslatingAll(false);
    }
  };

  const deleteArticleById = (id: string) => {
    if (id === SAMPLE_ARTICLE.id) return;
    setArticles((prev) => {
      const next = prev.filter((item) => item.id !== id);
      const list = next.length > 0 ? next : [SAMPLE_ARTICLE];
      if (currentId === id) setCurrentId(list[0].id);
      return list;
    });
  };

  const deleteCurrentArticle = () => {
    deleteArticleById(article.id);
    setViewMode("shelf");
  };

  const textDocs = useMemo(
    () =>
      documents.filter((doc) => {
        const type = (doc.fileType || "").toLowerCase();
        const path = (doc.filePath || "").toLowerCase();
        return (
          type.includes("text") ||
          type.includes("markdown") ||
          /\.(txt|md|markdown)$/.test(path)
        );
      }),
    [documents],
  );

  const courseNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const course of courses) map.set(course.id, course.name);
    return map;
  }, [courses]);

  const selectedAlreadyInVocab = selectedWord
    ? isWordInVocab(selectedWord.result?.word || selectedWord.word)
    : false;
  const selectedChinese = selectedWord?.result?.chineseMeaning ?? "";
  const selectedDefinitions = selectedWord?.result?.definitions ?? [];
  const selectedWordVerdict = selectedWord
    ? wordVerdicts.get(normalizeLookupWord(selectedWord.word))
    : undefined;
  const selectedVerdictBadge = selectedWordVerdict ? (
    <span
      data-testid="article-popover-mastery"
      data-verdict={selectedWordVerdict.kind}
      title={selectedWordVerdict.detail}
      className={
        selectedWordVerdict.isNew
          ? "rounded bg-amber-400/25 px-1.5 py-0.5 text-meta font-semibold text-amber-900"
          : selectedWordVerdict.kind === "pending"
            ? "rounded bg-ink-900/[0.06] px-1.5 py-0.5 text-meta font-semibold text-ink-500"
            : "rounded bg-emerald-600/10 px-1.5 py-0.5 text-meta font-semibold text-emerald-800"
      }
    >
      {selectedWordVerdict.shortLabel}
    </span>
  ) : null;

  // v2.1 Batch 2：lg+ 横屏右栏常驻「词典与生词侧栏」，替代遮挡正文的悬浮查词层。
  const sideInspector = isLgViewport ? (
    <div
      ref={popoverRef}
      role="complementary"
      data-testid="article-side-inspector"
      aria-label="词典与生词侧栏"
      className="min-w-0 rounded-2xl border border-ink-900/10 bg-paper-50/80 p-3.5 lg:sticky lg:top-2 lg:max-h-[calc(100dvh-10rem)] lg:overflow-y-auto"
    >
      {selectedWord ? (
        <div data-testid="article-side-word">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-display text-xl font-bold text-ink-900" data-testid="article-popover-word">
                  {selectedWord.result?.word || selectedWord.word}
                </span>
                {selectedWord.result?.phonetic && (
                  <span className="font-mono text-xs text-ink-500" data-testid="article-popover-phonetic">
                    {selectedWord.result.phonetic}
                  </span>
                )}
                <SpeakButton
                  text={selectedWord.result?.word || selectedWord.word}
                  lang={langProfile.ttsLang}
                  label={`朗读单词 ${selectedWord.result?.word || selectedWord.word}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-ink-900/10 bg-paper-50 text-ocean-700 transition hover:bg-ocean-500/10"
                />
                {selectedVerdictBadge}
                {selectedWord.highFreqCount >= 2 && (
                  <span
                    data-testid="article-popover-highfreq"
                    className="rounded bg-amber-400/25 px-1.5 py-0.5 text-meta font-semibold text-amber-900"
                  >
                    高频生词 ×{selectedWord.highFreqCount}
                  </span>
                )}
              </div>
              {selectedWord.result?.source && (
                <span className="mt-0.5 inline-block text-meta text-ink-400">
                  {selectedWord.result.source === "local"
                    ? "来自生词本"
                    : selectedWord.result.source === "offline"
                      ? "离线词典 · 本地秒查"
                      : selectedWord.result.source === "cache"
                        ? "本地词典缓存"
                        : selectedWord.result.source === "online"
                          ? selectedWord.result.aiEnhanced
                            ? "在线词典 + AI 语境"
                            : "在线词典"
                          : "AI 语境释义"}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedWord(null)}
              aria-label="清空查词"
              title="清空当前查词"
              className="rounded-lg p-1 text-ink-400 transition hover:bg-ink-900/[0.06] hover:text-ink-700"
            >
              <XIcon className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-2.5 min-h-[52px]">
            {selectedWord.loading && (
              <p className="flex items-center gap-1.5 text-xs text-ink-400">
                <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                正在查询释义…
              </p>
            )}
            {selectedWord.error && !selectedWord.loading && (
              <p className="text-xs leading-relaxed text-vermilion-600" data-testid="article-popover-error">
                {selectedWord.error}
              </p>
            )}
            {selectedWord.result && !selectedWord.loading && (
              <>
                {selectedChinese && (
                  <p className="text-sm font-semibold leading-relaxed text-ink-900" data-testid="article-popover-chinese">
                    {selectedChinese}
                  </p>
                )}
                {selectedDefinitions.length > 0 && (
                  <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-ink-600">
                    {selectedDefinitions.slice(0, 4).map((def, idx) => (
                      <li key={`${def.partOfSpeech}-${idx}`} data-testid={`article-popover-def-${idx}`}>
                        {def.partOfSpeech && (
                          <span className="mr-1 rounded bg-ocean-500/10 px-1 py-0.5 font-mono text-meta font-semibold text-ocean-700">
                            {def.partOfSpeech}
                          </span>
                        )}
                        {def.meanings.filter(Boolean).join("; ")}
                      </li>
                    ))}
                  </ul>
                )}
                {selectedWord.result.notice && (
                  <p className="mt-1.5 rounded-lg bg-amber-400/15 px-2 py-1 text-meta leading-relaxed text-amber-900">
                    {selectedWord.result.notice}
                  </p>
                )}
              </>
            )}
          </div>

          {selectedWord.sentence && (
            <p className="mt-2 rounded-lg border border-ink-900/[0.07] bg-paper-100/60 px-2.5 py-1.5 text-meta leading-relaxed text-ink-500">
              原句：{selectedWord.sentence}
            </p>
          )}

          {vocabError && (
            <p className="mt-1.5 text-meta text-vermilion-600" data-testid="article-popover-vocab-error">
              {vocabError}
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="article-add-vocab"
              disabled={savingWord || selectedAlreadyInVocab}
              onClick={() => void handleAddVocab()}
              className={
                selectedAlreadyInVocab
                  ? "inline-flex items-center gap-1 rounded-lg border border-emerald-600/25 bg-emerald-600/10 px-2.5 py-1.5 text-meta font-semibold text-emerald-800"
                  : "btn-primary !min-h-[34px] !px-3 !py-1.5 text-meta"
              }
            >
              {selectedAlreadyInVocab ? (
                <>
                  <CheckIcon className="h-3.5 w-3.5" />
                  已在生词本
                </>
              ) : (
                <>
                  <PlusIcon className="h-3.5 w-3.5" />
                  {savingWord ? "加入中…" : "加入生词本"}
                </>
              )}
            </button>
            <button
              type="button"
              data-testid="article-ai-context"
              disabled={selectedWord.aiLoading || selectedWord.loading}
              onClick={() => void handleAiContext()}
              className="btn-secondary !min-h-[34px] !px-3 !py-1.5 text-meta"
            >
              <SparkleIcon className="h-3.5 w-3.5 text-ocean-600" />
              {selectedWord.aiLoading ? "AI 解释中…" : "AI 语境详解"}
            </button>
          </div>
        </div>
      ) : (
        <div data-testid="article-side-empty" className="space-y-3">
          <div>
            <p className="text-xs font-bold text-ink-800">词典与生词</p>
            <p data-testid="article-side-hint" className="mt-1 rounded-lg border border-dashed border-ocean-500/25 bg-ocean-500/[0.04] px-2.5 py-2 text-meta leading-relaxed text-ink-500">
              点击左侧任意{langProfile.wordNoun}即可在此秒查释义
            </p>
          </div>
          <div>
            <p className="text-meta font-semibold text-ink-500">
              本文生词（{highlightedWords.size}）
            </p>
            {highlightedWords.size > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1.5" data-testid="article-side-vocab-list">
                {[...highlightedWords].slice(0, 12).map((word) => (
                  <span
                    key={word}
                    className="rounded-md border border-amber-500/30 bg-amber-400/15 px-1.5 py-0.5 font-mono text-meta text-amber-900"
                  >
                    {word}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-1 text-meta text-ink-400">
                {freqIndex ? "按背词掌握度判断，本文暂无生词。" : "正在加载词频表并分析背词掌握度…"}
              </p>
            )}
            <p
              data-testid="article-side-level-hint"
              className="mt-1.5 text-meta leading-relaxed text-ink-400"
            >
              {vocabLevel.reviewedCount > 0
                ? `按 ${vocabLevel.reviewedCount} 条背词记录估计：已掌握到${levelBandLabel(vocabLevel.cutoff)}；未学词低于该档按熟词，高于该档按生词。`
                : "暂无背词记录：默认前 4000 词按熟词，超出按生词。"}
            </p>
            {inVocabWords.size > 0 && (
              <details className="mt-2">
                <summary className="cursor-pointer text-meta font-semibold text-ink-500">
                  单词本已收录（{inVocabWords.size}）
                </summary>
                <div className="mt-1.5 flex flex-wrap gap-1.5" data-testid="article-side-in-vocab-list">
                  {[...inVocabWords].slice(0, 12).map((word) => (
                    <span
                      key={word}
                      className="rounded-md border border-ink-900/10 bg-ink-900/[0.04] px-1.5 py-0.5 font-mono text-meta text-ink-500"
                    >
                      {word}
                    </span>
                  ))}
                </div>
              </details>
            )}
          </div>
          <div>
            <p className="text-meta font-semibold text-ink-500">
              高频生词速览（{activeHighFreqList.length}）
            </p>
            {activeHighFreqList.length > 0 ? (
              <ul className="mt-1.5 space-y-1" data-testid="article-side-highfreq-list">
                {activeHighFreqList.slice(0, 8).map((item) => (
                  <li key={item.word} className="flex items-center justify-between gap-2 text-meta text-ink-600">
                    <span className="truncate font-mono">{item.word}</span>
                    <span className="shrink-0 text-ink-400">×{item.count}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-meta text-ink-400">生词在不同文章出现 ≥ 2 篇才会汇总；同一篇内重复点不累加。</p>
            )}
          </div>
          <button
            type="button"
            data-testid="article-side-dict-open"
            onClick={() => {
              setDictOpen(true);
              setDictError(null);
              setDictNotice(null);
              void refreshDictStats();
            }}
            className="btn-secondary w-full justify-center !min-h-[34px] !px-2.5 !py-1.5 text-meta"
          >
            {dictStats && dictStats.count > 0 ? `离线词典 · ${dictStats.count} 词` : "离线词典 · 导入词表"}
          </button>
        </div>
      )}
    </div>
  ) : null;

  return (
    <section className="card overflow-hidden" data-testid="article-reader">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-ocean-500/10 text-ocean-700">
            <BookOpenIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h3
              className="font-display text-base font-bold leading-tight text-ink-900"
              data-testid="article-reader-title"
            >
              {langProfile.readingLabel}
            </h3>
            <p className="text-meta text-ink-400">
              点词即查 · 自动带例句入生词本 · 段落 / 全文双语翻译
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="article-offline-dict-toggle"
            onClick={() => {
              setDictOpen(true);
              setDictError(null);
              setDictNotice(null);
              void refreshDictStats();
            }}
            title="离线词典：本地离线英汉查词（不内置版权词库，支持导入开源或自备 CSV/TSV）"
            className="btn-secondary !min-h-[34px] !px-2.5 !py-1.5 text-xs"
          >
            {dictStats && dictStats.count > 0
              ? `离线词典 · ${dictStats.count} 词`
              : "离线词典 · 未导入"}
          </button>
          <button
            type="button"
            data-testid="article-add-toggle"
            aria-expanded={addOpen}
            onClick={() => {
              if (addOpen) closeAddModal();
              else openAddModal("paste");
            }}
            className={addOpen ? "btn-ghost !min-h-[34px] !px-3 !py-1.5 text-xs" : "btn-primary !min-h-[34px] !px-3 !py-1.5 text-xs"}
          >
            <PlusIcon className="h-3.5 w-3.5" />
            {addOpen ? "收起" : "添加文章"}
          </button>
          <button
            type="button"
            data-testid="article-picker-toggle"
            onClick={() => void openCoursePicker()}
            className={pickerOpen ? "btn-ghost !min-h-[34px] !px-3 !py-1.5 text-xs" : "btn-secondary !min-h-[34px] !px-3 !py-1.5 text-xs"}
          >
            从课程空间选择
          </button>
          {article.id !== SAMPLE_ARTICLE.id && (
            <button
              type="button"
              onClick={deleteCurrentArticle}
              title="删除当前文章"
              aria-label="删除当前文章"
              className="btn-ghost !min-h-[34px] !px-2.5 !py-1.5 text-xs text-ink-400 hover:text-vermilion-600"
            >
              <TrashIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.07] bg-paper-50/60 px-4 py-2">
        <div
          role="tablist"
          aria-label="学习模式"
          data-testid="article-study-modes"
          className="flex flex-wrap gap-0.5 rounded-xl bg-ink-900/[0.05] p-0.5"
        >
          {(
            [
              { id: "reading", label: "精读查词" },
              { id: "listening", label: "精听听写" },
              { id: "writing", label: "写作批改" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={studyMode === item.id}
              data-testid={`article-study-${item.id}`}
              onClick={() => setStudyMode(item.id)}
              className={
                studyMode === item.id
                  ? "rounded-lg bg-paper-50 px-3 py-1 text-xs font-semibold text-ink-800 shadow-sm"
                  : "rounded-lg px-3 py-1 text-xs font-semibold text-ink-500 hover:text-ink-700"
              }
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="article-highfreq-toggle"
            aria-pressed={highFreqOpen}
            onClick={() => {
              setHighFreqOpen((open) => !open);
              setHighFreqList(getHighFreqWords());
            }}
            className="btn-secondary !min-h-[32px] !px-2.5 !py-1 text-meta"
          >
            高频生词{activeHighFreqList.length > 0 ? ` (${activeHighFreqList.length})` : ""}
          </button>
        </div>
      </div>

      {highFreqOpen && (
        <div
          data-testid="article-highfreq-panel"
          className="border-b border-ink-900/[0.07] bg-paper-50/70 px-4 py-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-ink-700">
              高频生词 · 在不同文章遇到 ≥ 2 篇自动汇总（{activeHighFreqList.length}）
            </p>
            <button
              type="button"
              data-testid="article-highfreq-add-all"
              disabled={highFreqAdding || activeHighFreqList.length === 0}
              onClick={() => void handleBatchAddHighFreq()}
              className="btn-primary !min-h-[32px] !px-3 !py-1 text-meta disabled:opacity-50"
            >
              {highFreqAdding ? "加入中…" : "一键批量加入单词本"}
            </button>
          </div>
          {activeHighFreqList.length === 0 ? (
            <p className="mt-2 text-meta text-ink-400">
              还没有高频生词。只统计按背词掌握度判为生词的词；同一篇文章内重复点同一个词只算 1 篇，换一篇文章再遇到才累加。
            </p>
          ) : (
            <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {activeHighFreqList.slice(0, 24).map((item) => (
                <div
                  key={item.word}
                  data-testid={`article-highfreq-item-${item.word}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-ink-900/10 bg-paper-50 px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-xs font-semibold text-ink-800">{item.word}</span>
                    <span className="ml-1.5 rounded bg-amber-400/25 px-1.5 py-0.5 text-meta font-semibold text-amber-900">
                      高频生词 ×{item.count} 篇
                    </span>
                    {item.sources.length > 0 && (
                      <p className="truncate text-meta text-ink-400">最近出处：{item.sources.join(" / ")}</p>
                    )}
                  </div>
                  {isWordInVocab(item.word) && (
                    <CheckIcon className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {pickerOpen && (
        <div className="border-b border-ink-900/[0.07] bg-paper-50/70 px-4 py-3" data-testid="article-course-picker">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-ink-700">从课程空间选择已导入的笔记 / 文本文档</p>
            {pickerLoading && <LoaderIcon className="h-4 w-4 animate-spin text-ink-400" />}
          </div>
          {pickerNotes.length === 0 && textDocs.length === 0 ? (
            <p className="mt-2 text-meta text-ink-400">
              {langProfile.articleEmptyHint}
            </p>
          ) : (
            <div className="mt-2 grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2">
              {pickerNotes.map((note) => (
                <button
                  key={note.id}
                  type="button"
                  data-testid={`article-pick-note-${note.id}`}
                  onClick={() => loadNoteAsArticle(note)}
                  className="flex flex-col gap-0.5 rounded-xl border border-ink-900/10 bg-paper-50 px-3 py-2 text-left transition hover:border-ocean-500/40 hover:bg-ocean-500/[0.05]"
                >
                  <span className="truncate text-xs font-semibold text-ink-800">{note.title}</span>
                  <span className="truncate text-meta text-ink-400">
                    笔记 · {courseNameById.get(note.courseId) ?? "未知课程"} · {note.contentMd.slice(0, 48)}
                  </span>
                </button>
              ))}
              {textDocs.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  data-testid={`article-pick-doc-${doc.id}`}
                  onClick={() => void loadDocumentAsArticle(doc)}
                  className="flex flex-col gap-0.5 rounded-xl border border-ink-900/10 bg-paper-50 px-3 py-2 text-left transition hover:border-ocean-500/40 hover:bg-ocean-500/[0.05]"
                >
                  <span className="truncate text-xs font-semibold text-ink-800">{doc.title}</span>
                  <span className="truncate text-meta text-ink-400">
                    文本文档 · {courseNameById.get(doc.courseId) ?? "未知课程"}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {studyMode !== "writing" && (
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {studyMode === "reading" && viewMode === "reading" && (
            <button
              type="button"
              data-testid="article-back-shelf"
              onClick={() => setViewMode("shelf")}
              className="btn-ghost !min-h-[32px] shrink-0 !px-2.5 !py-1 text-xs font-semibold text-ink-600 hover:text-ink-900"
            >
              ← 全部文章
            </button>
          )}
          <select
            data-testid="article-select"
            value={article.id}
            onChange={(event) => {
              setCurrentId(event.target.value);
              if (studyMode === "reading") setViewMode("reading");
            }}
            aria-label="选择文章"
            className="max-w-[260px] rounded-lg border border-ink-900/[0.14] bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-800 outline-none focus:border-ocean-500 focus:ring-2 focus:ring-ocean-500/15"
          >
            {articles.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
          <span className="hidden truncate text-meta text-ink-400 sm:inline">
            {studyMode === "reading" && viewMode === "shelf"
              ? `共 ${articles.length} 篇文章 · 点击卡片开始精读`
              : `${article.source} · ${paragraphs.length} 段`}
          </span>
        </div>
        {studyMode === "reading" && viewMode === "reading" && (
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="tablist"
            aria-label="翻译模式"
            className="flex gap-0.5 rounded-xl bg-ink-900/[0.05] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!bilingual}
              data-testid="article-mode-english"
              onClick={() => updateTranslationView((view) => ({ ...view, bilingual: false }))}
              className={
                !bilingual
                  ? "rounded-lg bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-800 shadow-sm"
                  : "rounded-lg px-2.5 py-1 text-meta font-semibold text-ink-500 hover:text-ink-700"
              }
            >
              {langProfile.articlePureLabel}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={bilingual}
              data-testid="article-mode-bilingual"
              onClick={() => updateTranslationView((view) => ({ ...view, bilingual: true }))}
              className={
                bilingual
                  ? "rounded-lg bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-800 shadow-sm"
                  : "rounded-lg px-2.5 py-1 text-meta font-semibold text-ink-500 hover:text-ink-700"
              }
            >
              {learningLanguage === "en" ? "中英双语" : "双语对照"}
            </button>
          </div>
          <button
            type="button"
            data-testid="article-translate-all"
            disabled={translatingAll}
            onClick={() => void translateAll()}
            className="btn-secondary !min-h-[32px] !px-2.5 !py-1 text-meta"
          >
            {translatingAll ? (
              <>
                <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                翻译中…
              </>
            ) : (
              <>
                <SparkleIcon className="h-3.5 w-3.5 text-ocean-600" />
                一键翻译全文
              </>
            )}
          </button>
        </div>
        )}
      </div>
      )}

      {studyMode === "reading" && translationError && (
        <div
          role="status"
          data-testid="article-translation-error"
          className="mx-4 mt-3 flex items-start justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-400/15 px-3 py-2 text-meta text-amber-900"
        >
          <span>{translationError}</span>
          <button
            type="button"
            onClick={() => setTranslationError(null)}
            className="shrink-0 text-amber-700 hover:text-amber-900"
            aria-label="关闭翻译提示"
          >
            <XIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {studyMode === "reading" && viewMode === "shelf" && (
        <div
          data-testid="article-shelf-grid"
          className="mx-auto max-w-[1360px] px-4 py-5 sm:px-6"
        >
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {articles.map((item) => {
              const paras = item.content
                .split(/\n{2,}/)
                .map((p) => p.trim())
                .filter(Boolean);
              const wordCount = (item.content.match(/[A-Za-z]+/g) ?? []).length;
              const preview = paras[0] && paras[0] !== item.title ? paras[0] : (paras[1] ?? paras[0] ?? "");
              const sourceLabel = item.source.split("·")[0]?.trim() || "文章";
              const hasCover = Boolean(item.coverUrl && !brokenCovers.has(item.coverUrl));
              const isActive = item.id === article.id;
              return (
                <div
                  key={item.id}
                  data-testid={`article-card-${item.id}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setCurrentId(item.id);
                    setViewMode("reading");
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setCurrentId(item.id);
                      setViewMode("reading");
                    }
                  }}
                  className={`group flex cursor-pointer flex-col overflow-hidden rounded-2xl border bg-paper-50 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
                    isActive
                      ? "border-ocean-500/45 ring-1 ring-ocean-500/15"
                      : "border-ink-900/10 hover:border-ocean-500/35"
                  }`}
                >
                  <div className="relative aspect-[16/9] w-full overflow-hidden bg-gradient-to-br from-paper-100 via-ocean-500/[0.06] to-amber-500/[0.09]">
                    {hasCover ? (
                      <img
                        src={item.coverUrl}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() => markCoverBroken(item.coverUrl!)}
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-ink-400">
                        <BookOpenIcon className="h-7 w-7 opacity-45" />
                        <span className="px-3 text-center text-meta font-semibold text-ink-500">
                          {sourceLabel}
                        </span>
                      </div>
                    )}
                    <span className="absolute left-2.5 top-2.5 max-w-[72%] truncate rounded-lg bg-paper-50/90 px-2 py-0.5 text-meta font-semibold text-ink-700 shadow-sm backdrop-blur-sm">
                      {sourceLabel}
                    </span>
                    {item.id !== SAMPLE_ARTICLE.id && (
                      <button
                        type="button"
                        aria-label={`删除文章 ${item.title}`}
                        title="删除这篇文章"
                        onClick={(event) => {
                          event.stopPropagation();
                          deleteArticleById(item.id);
                        }}
                        className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-paper-50/90 text-ink-400 opacity-90 shadow-sm backdrop-blur-sm transition hover:bg-vermilion-50 hover:text-vermilion-600"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-1 flex-col p-3.5">
                    <h3 className="line-clamp-2 font-display text-[15px] font-bold leading-snug text-ink-900 group-hover:text-ocean-800">
                      {item.title}
                    </h3>
                    {preview && (
                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-ink-500">
                        {preview}
                      </p>
                    )}
                    <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-meta text-ink-400">
                      <span>
                        {paras.length} 段 · 约 {wordCount} 词
                      </span>
                      <span className="font-semibold text-ocean-700 opacity-85 group-hover:opacity-100">
                        开始精读 →
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
            <button
              type="button"
              data-testid="article-shelf-add-card"
              onClick={() => {
                setAddTab("rss");
                setAddOpen(true);
              }}
              className="flex min-h-[210px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-ink-900/20 bg-paper-50/50 p-5 text-center transition hover:border-ocean-500/45 hover:bg-ocean-500/[0.04]"
            >
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-ocean-500/10 text-ocean-700">
                <PlusIcon className="h-5 w-5" />
              </span>
              <span className="text-sm font-semibold text-ink-700">添加外刊 / 文章</span>
              <span className="text-meta text-ink-400">每日外刊 RSS · PDF · 网页剪藏 · 粘贴</span>
            </button>
          </div>
        </div>
      )}

      {studyMode === "reading" && viewMode === "reading" && (
      <div
        data-testid="article-reading-layout"
        className={
          isLgViewport
            ? "mx-auto grid max-w-[1360px] grid-cols-[minmax(0,1fr)_20rem] items-start gap-4 px-4 py-5 sm:px-6 xl:grid-cols-[minmax(0,1fr)_22rem]"
            : "mx-auto max-w-3xl px-4 py-5 sm:px-6"
        }
      >
        <div className="min-w-0">
        {article.coverUrl && !brokenCovers.has(article.coverUrl) && (
          <div className="mb-5 overflow-hidden rounded-2xl border border-ink-900/10 bg-paper-100 shadow-sm">
            <img
              src={article.coverUrl}
              alt={article.title}
              referrerPolicy="no-referrer"
              onError={() => markCoverBroken(article.coverUrl!)}
              className="max-h-60 w-full object-cover"
            />
          </div>
        )}
        <article className="space-y-5 font-serif text-[17px] leading-[1.95] text-ink-800 sm:text-[18px]">
          {paragraphs.map((para, index) => {
            const key = translationKey(article.id, index, para.text);
            const translated = translations[key];
            const showTranslation = Boolean(translated) && (bilingual || revealedTranslations.has(key));
            const busy = translatingParagraph === index;
            return (
              <div key={para.id} data-testid={`article-paragraph-${index}`} className="group relative">
                <div className="mb-1 flex items-center justify-end">
                  <button
                    type="button"
                    data-testid={`article-translate-para-${index}`}
                    disabled={busy}
                    onClick={() => void translateParagraph(index)}
                    title="翻译本段"
                    className="rounded-md border border-ink-900/10 bg-paper-50/80 px-2 py-0.5 text-meta font-semibold text-ink-500 transition hover:border-ocean-500/40 hover:text-ocean-700 disabled:opacity-50"
                  >
                    {busy ? "译中…" : "译"}
                  </button>
                </div>
                <p className="whitespace-pre-wrap">
                  {para.tokens.map((token, tokenIndex) => {
                    if (token.type !== "word" || !token.word) {
                      return (
                        <span key={`${para.id}-t-${tokenIndex}`} className="whitespace-pre-wrap">
                          {token.text}
                        </span>
                      );
                    }
                    const highlighted = highlightedWords.has(token.word);
                    const active = selectedWord?.display === token.text && selectedWord.sentence === token.sentence;
                    return (
                      <button
                        key={`${para.id}-w-${tokenIndex}`}
                        type="button"
                        data-article-word="true"
                        data-testid={`article-word-${token.word}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleWordClick(token.word!, token.text, token.sentence ?? "", event.currentTarget);
                        }}
                        className={`inline rounded-[3px] px-[1px] font-[inherit] text-[inherit] leading-[inherit] transition-colors ${
                          active
                            ? "bg-ocean-500/20 text-ocean-900"
                            : highlighted
                              ? "border-b-2 border-amber-500/70 bg-amber-300/20 text-ink-900"
                              : "hover:bg-ocean-500/10 hover:text-ocean-800"
                        }`}
                      >
                        {token.text}
                      </button>
                    );
                  })}
                </p>
                {showTranslation && (
                  <div
                    data-testid={`article-translation-${index}`}
                    className="mt-2 rounded-xl border border-slate-400/20 bg-slate-400/[0.08] px-3 py-2 font-sans text-sm leading-relaxed text-slate-600"
                  >
                    {translated}
                  </div>
                )}
              </div>
            );
          })}
        </article>
        </div>
        {sideInspector}
      </div>
      )}

      {studyMode === "listening" && (
        <div
          data-testid="article-listening-panel"
          className={
            isLgViewport
              ? "mx-auto grid max-w-[1360px] grid-cols-[minmax(0,1fr)_19rem] items-start gap-4 px-4 py-5 sm:px-6"
              : "mx-auto max-w-3xl px-4 py-5 sm:px-6"
          }
        >
          <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-ink-900/[0.08] bg-paper-50/70 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-ink-700">倍速</span>
              {[0.75, 1, 1.25].map((speed) => (
                <button
                  key={speed}
                  type="button"
                  data-testid={`article-listen-speed-${speed}`}
                  aria-pressed={listenSpeed === speed}
                  onClick={() => setListenSpeed(speed)}
                  className={
                    listenSpeed === speed
                      ? "rounded-lg bg-ocean-600 px-2 py-1 text-meta font-semibold text-white"
                      : "rounded-lg border border-ink-900/10 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600 hover:border-ocean-500/40"
                  }
                >
                  {speed === 1 ? "1.0x" : `${speed}x`}
                </button>
              ))}
              <button
                type="button"
                data-testid="article-listen-loop"
                aria-pressed={listenLoop}
                onClick={() => setListenLoop((loop) => !loop)}
                className={
                  listenLoop
                    ? "rounded-lg bg-amber-500/20 px-2 py-1 text-meta font-semibold text-amber-900"
                    : "rounded-lg border border-ink-900/10 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600 hover:border-amber-500/40"
                }
              >
                单句循环：{listenLoop ? "开" : "关"}
              </button>
              <button
                type="button"
                data-testid="article-listen-reveal"
                aria-pressed={revealOriginal}
                onClick={() => setRevealOriginal((reveal) => !reveal)}
                className="rounded-lg border border-ink-900/10 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600 hover:border-ocean-500/40"
              >
                {revealOriginal ? "遮盖原文" : "显示原文"}
              </button>
              <button
                type="button"
                data-testid="article-listen-stop"
                onClick={stopListening}
                className="btn-ghost !min-h-[28px] !px-2 !py-1 text-meta"
              >
                停止播放
              </button>
            </div>
            <span className="text-meta text-ink-400">
              <span className="font-semibold text-ink-600">正在听写《{article.title}》</span> · 共{" "}
              {sentences.length} 句 · 默认遮盖原文，核对用逐字 diff 标错
            </span>
          </div>
          {sentences.length === 0 ? (
            <p className="mt-3 text-meta text-ink-400">当前文章没有可切分的句子。</p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {sentences.map((sentence, index) => {
                const input = dictationInputs[index] ?? "";
                const checked = Boolean(dictationChecked[index]);
                const diff = checked ? diffSpellingLetters(input, sentence) : null;
                const wrongWords = checked ? wrongWordsForSentence(index) : [];
                const isPlaying = playingSentence === index;
                return (
                  <div
                    key={`${article.id}-sentence-${index}`}
                    data-testid={`article-sentence-${index}`}
                    className="rounded-2xl border border-ink-900/[0.08] bg-paper-50/70 p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-meta font-semibold text-ink-500">第 {index + 1} 句</span>
                        <button
                          type="button"
                          data-testid={`article-listen-play-${index}`}
                          onClick={() => playSentence(index)}
                          className="btn-secondary !min-h-[30px] !px-2.5 !py-1 text-meta"
                        >
                          {isPlaying ? "播放中…" : "▶ 播放"}
                        </button>
                        {listenLoop && isPlaying && (
                          <span className="text-meta font-semibold text-ocean-700">循环中</span>
                        )}
                      </div>
                    </div>
                    <p
                      data-testid={`article-sentence-text-${index}`}
                      className={
                        revealOriginal || checked
                          ? "mt-2 font-serif text-[16px] leading-relaxed text-ink-800"
                          : "mt-2 select-none font-mono text-sm tracking-[0.25em] text-ink-300"
                      }
                    >
                      {revealOriginal || checked ? sentence : "•••• ••••• •••• ••••••••"}
                    </p>
                    <textarea
                      data-testid={`article-dictation-input-${index}`}
                      value={input}
                      onChange={(event) =>
                        setDictationInputs((prev) => ({ ...prev, [index]: event.target.value }))
                      }
                      rows={2}
                      placeholder="听写这一句，然后点「核对听写」…"
                      className="field mt-2 w-full !py-2 text-sm leading-relaxed"
                    />
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid={`article-dictation-check-${index}`}
                        disabled={!input.trim()}
                        onClick={() => setDictationChecked((prev) => ({ ...prev, [index]: true }))}
                        className="btn-primary !min-h-[30px] !px-3 !py-1 text-meta disabled:opacity-50"
                      >
                        核对听写
                      </button>
                      {checked && (
                        <button
                          type="button"
                          onClick={() => {
                            setDictationInputs((prev) => ({ ...prev, [index]: "" }));
                            setDictationChecked((prev) => ({ ...prev, [index]: false }));
                          }}
                          className="btn-ghost !min-h-[30px] !px-2.5 !py-1 text-meta"
                        >
                          重写
                        </button>
                      )}
                    </div>
                    {checked && diff && (
                      <div
                        data-testid={`article-dictation-diff-${index}`}
                        className="mt-2 space-y-1.5 rounded-xl border border-ink-900/[0.07] bg-paper-50 px-3 py-2"
                      >
                        <p
                          className={
                            diff.ok
                              ? "text-meta font-semibold text-emerald-700"
                              : "text-meta font-semibold text-amber-800"
                          }
                        >
                          {diff.ok ? "完全正确！" : diff.hint}
                        </p>
                        <div>
                          <p className="text-meta text-ink-400">你的听写</p>
                          <p className="whitespace-pre-wrap font-mono text-sm leading-relaxed">
                            {diff.typedSegments.map((segment, segIndex) => (
                              <span
                                key={`typed-${segIndex}`}
                                className={
                                  segment.kind === "ok"
                                    ? "text-ink-800"
                                    : segment.kind === "wrong"
                                      ? "bg-amber-300/40 text-amber-900 underline decoration-amber-600"
                                      : segment.kind === "extra"
                                        ? "bg-rose-200/60 text-rose-800 line-through"
                                        : "text-ink-400"
                                }
                              >
                                {segment.text}
                              </span>
                            ))}
                          </p>
                        </div>
                        <div>
                          <p className="text-meta text-ink-400">标准原文</p>
                          <p className="whitespace-pre-wrap font-mono text-sm leading-relaxed">
                            {diff.answerSegments.map((segment, segIndex) => (
                              <span
                                key={`answer-${segIndex}`}
                                className={
                                  segment.kind === "ok"
                                    ? "text-ink-800"
                                    : segment.kind === "missing"
                                      ? "bg-rose-200/60 text-rose-800 underline"
                                      : "bg-amber-300/40 text-amber-900"
                                }
                              >
                                {segment.text}
                              </span>
                            ))}
                          </p>
                        </div>
                      </div>
                    )}
                    {checked && wrongWords.length > 0 && (
                      <div
                        data-testid={`article-dictation-wrong-${index}`}
                        className="mt-2 flex flex-wrap items-center gap-1.5"
                      >
                        <span className="text-meta text-ink-500">错词：</span>
                        {wrongWords.slice(0, 12).map((word) => (
                          <span
                            key={word}
                            className="rounded-md bg-rose-100/70 px-1.5 py-0.5 font-mono text-meta text-rose-800"
                          >
                            {word}
                          </span>
                        ))}
                        <button
                          type="button"
                          data-testid={`article-dictation-add-wrong-${index}`}
                          onClick={() =>
                            void addWordsToVocab(
                              wrongWords.map((word) => ({
                                word,
                                example: sentence,
                                tag: "听写错词",
                              })),
                              "已把 {n} 个听写错词加入单词本",
                            )
                          }
                          className="btn-secondary !min-h-[28px] !px-2.5 !py-1 text-meta"
                        >
                          错词加入单词本
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          </div>
          {isLgViewport && (
            <aside
              data-testid="article-listening-side"
              className="sticky top-2 min-w-0 space-y-2.5 rounded-2xl border border-ink-900/10 bg-paper-50/70 p-3.5 lg:max-h-[calc(100dvh-10rem)] lg:overflow-y-auto"
            >
              <p className="text-xs font-bold text-ink-800">精听辅助栏</p>
              <p className="text-meta leading-relaxed text-ink-500">
                共 {sentences.length} 句 · 默认遮盖原文；先听再写，核对时逐字标出漏写 / 多写 / 拼写错误。
              </p>
              <div className="space-y-1.5" data-testid="article-listening-side-sentences">
                {sentences.map((sentence, index) => (
                  <div
                    key={`side-${article.id}-sentence-${index}`}
                    className="rounded-xl border border-ink-900/10 bg-paper-50 px-2.5 py-1.5"
                  >
                    <p className="text-meta font-semibold text-ink-500">第 {index + 1} 句</p>
                    <p className="mt-0.5 break-words text-meta leading-relaxed text-ink-700">
                      {revealOriginal || dictationChecked[index] ? sentence : "•••• ••••• ••••"}
                    </p>
                  </div>
                ))}
              </div>
            </aside>
          )}
        </div>
      )}

      {studyMode === "writing" && (
        <div
          data-testid="article-writing-panel"
          className={
            isLgViewport
              ? "mx-auto grid max-w-[1360px] grid-cols-[minmax(0,1fr)_20rem] items-start gap-4 px-4 py-5 sm:px-6 xl:grid-cols-[minmax(0,1fr)_22rem]"
              : "mx-auto max-w-3xl space-y-3 px-4 py-5 sm:px-6"
          }
        >
          <div className="min-w-0 rounded-2xl border border-ink-900/[0.08] bg-paper-50/70 p-3.5 lg:col-start-1 lg:row-start-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-ink-700">
                {langProfile.writingLabel}
                <span className="ml-2 font-normal text-ink-400">通用工具 · 与当前文章无关</span>
              </p>
              <label className="flex items-center gap-1.5 text-meta text-ink-500">
                目标档位
                <select
                  data-testid="article-writing-level"
                  value={writingLevel}
                  onChange={(event) => setWritingLevel(event.target.value as WritingLevelId)}
                  className="rounded-lg border border-ink-900/[0.14] bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-800 outline-none focus:border-ocean-500"
                >
                  {WRITING_LEVELS.map((level) => (
                    <option key={level.id} value={level.id}>
                      {level.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <textarea
              data-testid="article-writing-input"
              value={writingText}
              onChange={(event) => setWritingText(event.target.value)}
              rows={6}
              placeholder={langProfile.writingPlaceholder}
              className="field mt-2 w-full !py-2 text-sm leading-relaxed"
            />
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="article-writing-ai-correct"
                disabled={writingBusy}
                onClick={() => void handleWritingAiCorrect()}
                className="btn-primary !min-h-[32px] !px-3 !py-1 text-meta disabled:opacity-50"
              >
                {writingBusy ? "AI 批改中…" : "自带 AI 一键批改"}
              </button>
              <span className="text-meta text-ink-400">或</span>
              <select
                data-testid="article-writing-webai-select"
                value={selectedWebAi?.id ?? ""}
                onChange={(event) => setWritingWebAiId(event.target.value)}
                aria-label="选择免费网页 AI"
                className="rounded-lg border border-ink-900/[0.14] bg-paper-50 px-2 py-1.5 text-meta font-semibold text-ink-800 outline-none focus:border-ocean-500"
              >
                {aiBookmarks.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.openExternal ? "（系统浏览器）" : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                data-testid="article-writing-copy-open"
                onClick={() => void handleWritingCopyOpen()}
                className="btn-secondary !min-h-[32px] !px-3 !py-1 text-meta"
              >
                复制 Prompt 并打开网页 AI
              </button>
            </div>
            <p className="mt-1.5 text-meta leading-relaxed text-ink-400">
              免费网页 AI 零成本批改：只复制 Prompt 并打开官方页面，不代理请求、不自动填表；把网页 AI 回复粘贴到下方框即可渲染并保存为笔记。
            </p>
          </div>

          {writingError && (
            <p
              data-testid="article-writing-error"
              className="rounded-xl border border-amber-500/35 bg-amber-400/15 px-3 py-2 text-meta text-amber-900 lg:col-start-2 lg:row-start-1"
            >
              {writingError}
            </p>
          )}

          {writingReply && (
            <div
              data-testid="article-writing-result"
              className="rounded-2xl border border-ink-900/[0.08] bg-paper-50 p-3.5 lg:col-start-2 lg:row-start-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-ink-700">批改结果</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {writingPhrases.length > 0 && (
                    <button
                      type="button"
                      data-testid="article-writing-add-all-phrases"
                      onClick={() => void handleWritingAddPhrases(writingPhrases)}
                      className="btn-secondary !min-h-[30px] !px-2.5 !py-1 text-meta"
                    >
                      地道表达全部加词本
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="article-writing-save-note"
                    disabled={writingNoteBusy}
                    onClick={() => void handleWritingSaveNote()}
                    className="btn-primary !min-h-[30px] !px-3 !py-1 text-meta disabled:opacity-50"
                  >
                    {writingNoteBusy ? "保存中…" : "保存为笔记"}
                  </button>
                </div>
              </div>
              {writingPhrases.length > 0 && (
                <div
                  data-testid="article-writing-phrases"
                  className="mt-2 flex flex-wrap items-center gap-1.5"
                >
                  {writingPhrases.map((phrase) => (
                    <button
                      key={phrase}
                      type="button"
                      data-testid={`article-writing-add-phrase-${phrase}`}
                      onClick={() => void handleWritingAddPhrases([phrase])}
                      className="rounded-lg border border-ocean-500/30 bg-ocean-500/[0.06] px-2 py-1 text-meta font-semibold text-ocean-800 transition hover:bg-ocean-500/15"
                    >
                      + {phrase}
                    </button>
                  ))}
                </div>
              )}
              <div
                data-testid="article-writing-rendered"
                className="mt-2 rounded-xl border border-ink-900/[0.07] bg-paper-50 px-3 py-2.5"
              >
                <MarkdownBody markdown={writingReply} expanded />
              </div>
            </div>
          )}

          <div className="min-w-0 rounded-2xl border border-ink-900/[0.08] bg-paper-50/70 p-3.5 lg:col-start-1 lg:row-start-2">
            <p className="text-xs font-semibold text-ink-700">粘贴网页 AI 回复写回</p>
            <textarea
              data-testid="article-writing-paste"
              value={writingPaste}
              onChange={(event) => setWritingPaste(event.target.value)}
              rows={4}
              placeholder="把网页 AI 返回的批改 Markdown 粘贴到这里…"
              className="field mt-2 w-full !py-2 text-sm leading-relaxed"
            />
            <div className="mt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                data-testid="article-writing-render"
                onClick={handleWritingApplyPaste}
                className="btn-primary !min-h-[32px] !px-3 !py-1 text-meta"
              >
                渲染批改结果
              </button>
            </div>
          </div>
        </div>
      )}

      {addOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-950/40 px-3 py-6 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeAddModal();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="添加文章"
            data-testid="article-add-modal"
            className="w-full max-w-3xl rounded-2xl border border-ink-900/12 bg-paper-50 shadow-lift"
          >
            <div className="flex items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-3">
              <div className="min-w-0">
                <h4 className="font-display text-sm font-bold text-ink-900">添加文章</h4>
                <p className="text-meta text-ink-400">
                  每日外刊 RSS · PDF 精读 · URL 一键剪藏 · 粘贴 / 导入文本
                </p>
              </div>
              <button
                type="button"
                data-testid="article-add-close"
                onClick={closeAddModal}
                aria-label="关闭添加文章"
                className="rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-900/[0.06] hover:text-ink-700"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <div
              role="tablist"
              aria-label="添加文章方式"
              className="flex flex-wrap gap-1 border-b border-ink-900/[0.07] bg-paper-50/70 px-4 py-2"
            >
              {(
                [
                  { id: "paste", label: "粘贴 / 导入文本" },
                  { id: "pdf", label: "导入 PDF" },
                  { id: "rss", label: "每日外刊 RSS" },
                  { id: "clip", label: "URL 一键剪藏" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={addTab === tab.id}
                  data-testid={`article-add-tab-${tab.id}`}
                  onClick={() => {
                    setAddTab(tab.id);
                    setImportError(null);
                    setPdfError(null);
                    setClipError(null);
                  }}
                  className={
                    addTab === tab.id
                      ? "rounded-lg border border-ocean-500/40 bg-ocean-500/10 px-3 py-1.5 text-xs font-semibold text-ocean-800"
                      : "rounded-lg border border-transparent px-3 py-1.5 text-xs font-medium text-ink-500 transition hover:bg-ink-900/[0.05] hover:text-ink-800"
                  }
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div data-testid="article-add-body" className="max-h-[70vh] overflow-y-auto px-4 py-3">
              {addTab === "paste" && (
                <div data-testid="article-import-panel">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={importTitle}
                      onChange={(event) => setImportTitle(event.target.value)}
                      placeholder="文章标题（可留空自动取首行）"
                      aria-label="文章标题"
                      className="field min-w-[200px] flex-1 !py-2 text-sm"
                    />
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".txt,.md,.markdown,text/plain,text/markdown"
                      className="hidden"
                      data-testid="article-file-input"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        void handleFilePicked(file);
                        event.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="btn-secondary !min-h-[36px] !px-3 !py-1.5 text-xs"
                    >
                      导入 .txt / .md
                    </button>
                  </div>
                  <textarea
                    data-testid="article-import-textarea"
                    value={importText}
                    onChange={(event) => setImportText(event.target.value)}
                    rows={7}
                    placeholder={langProfile.articleImportPlaceholder}
                    className="field mt-2 w-full !py-2 text-sm leading-relaxed"
                  />
                  {importError && (
                    <p className="mt-1.5 text-meta text-vermilion-600" data-testid="article-import-error">
                      {importError}
                    </p>
                  )}
                  <div className="mt-2 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={closeAddModal}
                      className="btn-ghost !min-h-[34px] !px-3 !py-1.5 text-xs"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      data-testid="article-import-save"
                      onClick={() => saveNewArticle(importTitle, importText, "粘贴导入")}
                      className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-xs"
                    >
                      保存并阅读
                    </button>
                  </div>
                </div>
              )}

              {addTab === "clip" && (
                <div data-testid="article-clip-panel">
                  <p className="text-xs font-semibold text-ink-700">URL 一键剪藏 · 抓取网页并清洗为 Markdown</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input
                      data-testid="article-clip-url-input"
                      value={clipUrl}
                      onChange={(event) => setClipUrl(event.target.value)}
                      placeholder="粘贴文章 URL，例如 https://example.com/article"
                      className="field min-w-[220px] flex-1 !py-2 text-sm"
                    />
                    <button
                      type="button"
                      data-testid="article-clip-fetch"
                      disabled={clipBusy}
                      onClick={() => void handleFetchClip()}
                      className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-xs"
                    >
                      {clipBusy ? "抓取清洗中…" : "抓取并清洗"}
                    </button>
                  </div>
                  {clipError && (
                    <p data-testid="article-clip-error" className="mt-1.5 text-meta text-vermilion-600">
                      {clipError}
                    </p>
                  )}
                  {clipResult && (
                    <div
                      data-testid="article-clip-preview"
                      className="mt-2 rounded-xl border border-ink-900/10 bg-paper-50 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="truncate text-xs font-semibold text-ink-800">{clipResult.title}</p>
                        <span className="rounded bg-ocean-500/10 px-1.5 py-0.5 text-meta font-semibold text-ocean-700">
                          {clipResult.isMostlyEnglish ? langProfile.clipLabelOk : langProfile.clipLabelReject}
                        </span>
                      </div>
                      <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg bg-paper-100/60 px-2.5 py-2 text-meta leading-relaxed text-ink-600">
                        {clipResult.markdown.slice(0, 1200)}
                      </pre>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-testid="article-clip-save-note"
                          onClick={() => void handleClipSaveNote()}
                          className="btn-primary !min-h-[32px] !px-3 !py-1 text-meta"
                        >
                          存为课程笔记
                        </button>
                        <button
                          type="button"
                          data-testid="article-clip-send-reading"
                          onClick={handleClipSendReading}
                          className="btn-secondary !min-h-[32px] !px-3 !py-1 text-meta"
                        >
                          送入{langProfile.readingLabel}
                        </button>
                      </div>
                    </div>
                  )}
                  <p className="mt-2 text-meta leading-relaxed text-ink-400">
                    仅抓取公开 http/https 网页并离线清洗正文，不登录、不注入脚本、不绕过任何访问限制。
                  </p>
                </div>
              )}

              {addTab === "pdf" && (
                <div data-testid="article-pdf-panel" className="space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-ink-700">从课程书架选择 PDF</p>
                    {pdfDocs.length === 0 ? (
                      <p className="mt-1.5 text-meta text-ink-400">
                        课程空间里还没有 PDF 文档，可在下方从本地选择 .pdf 文件。
                      </p>
                    ) : (
                      <div className="mt-2 grid max-h-44 gap-2 overflow-y-auto sm:grid-cols-2">
                        {pdfDocs.map((doc) => {
                          const active = pdfPickDocId === doc.id && !pdfLocalFile;
                          return (
                            <button
                              key={doc.id}
                              type="button"
                              data-testid={`article-pick-pdf-${doc.id}`}
                              aria-pressed={active}
                              onClick={() => {
                                setPdfPickDocId(doc.id);
                                setPdfLocalFile(null);
                                setPdfError(null);
                                setPdfNotice(null);
                              }}
                              className={
                                active
                                  ? "flex min-w-0 flex-col items-start gap-0.5 rounded-xl border border-ocean-500/50 bg-ocean-500/10 px-3 py-2 text-left"
                                  : "flex min-w-0 flex-col items-start gap-0.5 rounded-xl border border-ink-900/10 bg-paper-50 px-3 py-2 text-left transition hover:border-ocean-500/35 hover:bg-ocean-500/[0.05]"
                              }
                            >
                              <span className="max-w-full truncate text-xs font-semibold text-ink-800">
                                {doc.title.replace(/\.pdf$/i, "")}
                              </span>
                              <span className="max-w-full truncate text-meta text-ink-400">
                                PDF · {courseNameById.get(doc.courseId) ?? "未知课程"}
                                {doc.pageCount ? ` · ${doc.pageCount} 页` : ""}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-ink-900/10 bg-paper-50/70 px-3 py-2">
                    <input
                      ref={pdfFileInputRef}
                      type="file"
                      accept=".pdf,application/pdf"
                      className="hidden"
                      data-testid="article-pdf-file-input"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        void handlePdfFilePicked(file);
                        event.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      data-testid="article-pdf-file-pick"
                      disabled={pdfBusy}
                      onClick={() => pdfFileInputRef.current?.click()}
                      className="btn-secondary !min-h-[32px] !px-3 !py-1 text-meta disabled:opacity-50"
                    >
                      选择本地 PDF
                    </button>
                    <span className="min-w-0 flex-1 truncate text-meta text-ink-500">
                      {pdfLocalFile
                        ? `本地文件：${pdfLocalFile.name}.pdf`
                        : pdfPickDocId
                          ? `已选书架 PDF：${pdfDocs.find((doc) => doc.id === pdfPickDocId)?.title.replace(/\.pdf$/i, "") ?? ""}`
                          : "文字版自动合段清洗，扫描版自动离线 OCR"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1.5 text-meta text-ink-500">
                      <span className="font-semibold text-ink-600">页码范围</span>
                      <input
                        type="text"
                        data-testid="article-pdf-range-input"
                        value={pdfRange}
                        onChange={(event) => setPdfRange(event.target.value)}
                        placeholder="如 1-3 或 1,3,5-7"
                        className="field w-40 !py-1.5 text-xs"
                      />
                    </label>
                    <button
                      type="button"
                      data-testid="article-pdf-extract"
                      disabled={pdfBusy || (!pdfPickDocId && !pdfLocalFile)}
                      onClick={() => void handlePdfExtract()}
                      className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-xs disabled:opacity-50"
                    >
                      {pdfBusy ? "提取中…" : "提取所选页并开始精读"}
                    </button>
                    <span className="text-meta text-ink-400">
                      单次最多 {PDF_READING_MAX_PAGES} 页；支持 3、1-5、1,3,5-7
                    </span>
                  </div>

                  {pdfProgress && (
                    <div
                      data-testid="article-pdf-progress"
                      className="rounded-xl border border-ocean-500/25 bg-ocean-500/[0.06] px-3 py-2"
                    >
                      <div className="flex items-center justify-between text-meta text-ocean-800">
                        <span className="flex items-center gap-1.5">
                          <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                          正在提取第 {pdfProgress.page} 页（{pdfProgress.done} / {pdfProgress.total}）…
                        </span>
                        <span>{Math.round((pdfProgress.done / Math.max(1, pdfProgress.total)) * 100)}%</span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-900/[0.07]">
                        <div
                          className="h-full rounded-full bg-ocean-600 transition-all"
                          style={{
                            width: `${Math.round((pdfProgress.done / Math.max(1, pdfProgress.total)) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                  {pdfError && (
                    <p
                      data-testid="article-pdf-error"
                      className="rounded-xl border border-vermilion-500/20 bg-vermilion-500/[0.06] px-3 py-2 text-meta text-vermilion-700"
                    >
                      {pdfError}
                    </p>
                  )}
                  {pdfNotice && (
                    <p
                      data-testid="article-pdf-notice"
                      className="rounded-xl border border-emerald-600/25 bg-emerald-600/[0.06] px-3 py-2 text-meta text-emerald-800"
                    >
                      {pdfNotice}
                    </p>
                  )}
                  <p className="text-meta leading-relaxed text-ink-400">
                    提示：从课程书架导入的 PDF 会保留原文页码锚点，加入生词本时自动写入回跳链接（原文 P.N）；本地 PDF 仅用于本次精读。扫描版页面自动走本机离线 OCR（若本机未配置 OCR，则保留文字层结果）。
                  </p>
                </div>
              )}

              {addTab === "rss" && (
                <div data-testid="article-rss-panel" className="space-y-3">
                  <div className="rounded-xl border border-ink-900/10 bg-paper-50/70 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-ink-700">每日外刊 · RSS 订阅源</p>
                      <button
                        type="button"
                        data-testid="rss-reset-sources"
                        onClick={handleRssReset}
                        className="text-meta font-semibold text-ocean-700 hover:underline"
                      >
                        恢复默认
                      </button>
                    </div>
                    <div className="mt-2 grid gap-1.5 sm:grid-cols-2" data-testid="rss-source-list">
                      {rssFeeds.map((feed) => (
                        <label
                          key={feed.id}
                          data-testid={`rss-source-${feed.id}`}
                          className="flex items-start gap-2 rounded-lg border border-ink-900/10 bg-paper-50 px-2.5 py-1.5 text-meta"
                        >
                          <input
                            type="checkbox"
                            data-testid={`rss-source-toggle-${feed.id}`}
                            checked={feed.enabled}
                            onChange={(event) => updateRssFeed(feed.id, { enabled: event.target.checked })}
                            className="mt-0.5 h-3.5 w-3.5 accent-ocean-600"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-1 font-semibold text-ink-800">
                              <span className="truncate">{feed.name}</span>
                              {feed.directInCn && (
                                <span className="rounded bg-emerald-600/10 px-1 py-0.5 text-meta font-semibold text-emerald-800">
                                  国内可直连
                                </span>
                              )}
                              <span className="rounded bg-ink-900/[0.06] px-1 py-0.5 text-meta font-normal text-ink-500">
                                {feed.category === "learning" ? "学习" : feed.category === "tech" ? "科技" : "新闻"}
                              </span>
                            </span>
                            <span className="mt-0.5 block truncate text-ink-400">{feed.url}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input
                        data-testid="rss-custom-name"
                        value={rssCustomName}
                        onChange={(event) => setRssCustomName(event.target.value)}
                        placeholder="自定义源名称（可选）"
                        aria-label="自定义 RSS 源名称"
                        className="field w-36 !py-1.5 text-xs"
                      />
                      <input
                        data-testid="rss-custom-url"
                        value={rssCustomUrl}
                        onChange={(event) => setRssCustomUrl(event.target.value)}
                        placeholder="自定义 RSS / Atom 地址（仅 http/https）"
                        aria-label="自定义 RSS 地址"
                        className="field min-w-[200px] flex-1 !py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        data-testid="rss-add-source"
                        onClick={handleRssAddCustom}
                        className="btn-secondary !min-h-[32px] !px-3 !py-1 text-meta"
                      >
                        添加订阅源
                      </button>
                    </div>
                    {rssSourceError && (
                      <p data-testid="rss-source-error" className="mt-1.5 text-meta text-vermilion-600">
                        {rssSourceError}
                      </p>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <p className="max-w-md text-meta leading-relaxed text-ink-400">
                        预置官方免费公开、无付费墙 RSS；仓库不内置任何外刊原文，点击文章时才按需抓取公开网页并清洗。
                      </p>
                      <button
                        type="button"
                        data-testid="rss-refresh"
                        disabled={rssLoading}
                        onClick={() => void handleRssRefresh()}
                        className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-xs disabled:opacity-50"
                      >
                        {rssLoading ? "刷新中…" : "刷新最新文章"}
                      </button>
                    </div>
                  </div>

                  {rssMessage && (
                    <p data-testid="rss-message" className="text-meta text-ink-500">
                      {rssMessage}
                    </p>
                  )}
                  {rssErrors.length > 0 && (
                    <ul
                      data-testid="rss-error"
                      className="space-y-1 rounded-xl border border-amber-500/35 bg-amber-400/15 px-3 py-2 text-meta text-amber-900"
                    >
                      {rssErrors.map((message, index) => (
                        <li key={index}>{message}</li>
                      ))}
                    </ul>
                  )}
                  {rssArticles.length > 0 && (
                    <ul data-testid="rss-article-list" className="space-y-1.5">
                      {rssArticles.map((item) => (
                        <li key={item.link}>
                          <button
                            type="button"
                            data-testid="rss-article-item"
                            disabled={rssClipBusy !== null}
                            onClick={() => void handleRssOpenArticle(item)}
                            className="flex w-full flex-col gap-0.5 rounded-xl border border-ink-900/10 bg-paper-50 px-3 py-2 text-left transition hover:border-ocean-500/40 hover:bg-ocean-500/[0.05] disabled:opacity-60"
                          >
                            <span className="flex flex-wrap items-center gap-1.5 text-meta text-ink-400">
                              <span className="rounded bg-ocean-500/10 px-1.5 py-0.5 font-semibold text-ocean-700">
                                {item.feedName}
                              </span>
                              {item.publishedAt && <span>{formatRssDate(item.publishedAt)}</span>}
                              {rssClipBusy === item.link && (
                                <span className="text-ocean-700">正在抓取并清洗正文…</span>
                              )}
                            </span>
                            <span className="text-xs font-semibold leading-snug text-ink-800">
                              {item.title}
                            </span>
                            {item.summary && (
                              <span className="line-clamp-2 text-meta leading-relaxed text-ink-500">
                                {item.summary}
                              </span>
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {!rssLoading && rssArticles.length === 0 && (
                    <p className="text-meta leading-relaxed text-ink-400">
                      点击「刷新最新文章」拉取已启用订阅源的最新文章；{langProfile.rssOpenHint}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {dictOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-950/40 px-3 py-6 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !dictBusy) setDictOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="离线词典管理"
            data-testid="offline-dict-modal"
            className="w-full max-w-2xl rounded-2xl border border-ink-900/12 bg-paper-50 shadow-lift"
          >
            <div className="flex items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-3">
              <div className="min-w-0">
                <h4 className="font-display text-sm font-bold text-ink-900">离线词典 · 本地离线英汉</h4>
                <p className="text-meta text-ink-400">
                  独立本地词库文件 offline_dict.db · 查词 0 联网 0 API 费
                </p>
              </div>
              <button
                type="button"
                data-testid="offline-dict-close"
                disabled={dictBusy}
                onClick={() => setDictOpen(false)}
                aria-label="关闭离线词典管理"
                className="rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-900/[0.06] hover:text-ink-700 disabled:opacity-50"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[74vh] space-y-3 overflow-y-auto px-4 py-3">
              <div className="rounded-xl border border-ocean-500/25 bg-ocean-500/[0.06] px-3 py-2.5 text-meta leading-relaxed text-ink-600">
                <p>
                  <strong className="text-ink-800">当前状态：</strong>
                  {dictStats && dictStats.count > 0
                    ? `已导入 ${dictStats.count} 条词条（${formatBytesCompact(dictStats.bytes)}）`
                    : "未导入"}
                </p>
                <p className="mt-1">
                  不内置版权词库，支持一键导入开源 MIT 词典（如 ECDICT CSV）或自备 CSV/TSV 词典；词库独立存放在本机应用数据目录，不进入云端同步与备份包。
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={dictFileInputRef}
                  type="file"
                  accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
                  className="hidden"
                  data-testid="offline-dict-file-input"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    void handleDictFilePicked(file);
                    event.target.value = "";
                  }}
                />
                <button
                  type="button"
                  data-testid="offline-dict-file-pick"
                  disabled={dictBusy}
                  onClick={() => dictFileInputRef.current?.click()}
                  className="btn-secondary !min-h-[32px] !px-3 !py-1 text-meta disabled:opacity-50"
                >
                  选择 CSV / TSV 文件导入
                </button>
                {dictBusy && (
                  <span className="flex items-center gap-1.5 text-meta text-ocean-700">
                    <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                    导入中…
                  </span>
                )}
              </div>

              <div>
                <p className="text-xs font-semibold text-ink-700">
                  或直接粘贴词表文本导入（兼容 ECDICT 标准表头与通用 2~4 列 CSV / TSV）
                </p>
                <textarea
                  data-testid="offline-dict-textarea"
                  rows={3}
                  value={dictCsvText}
                  onChange={(event) => setDictCsvText(event.target.value)}
                  placeholder={"word,translation\nserendipity,意外发现珍奇事物的能力\nresilient,有韧性的"}
                  className="field mt-1.5 w-full resize-y font-mono text-xs leading-relaxed"
                />
                <div className="mt-1.5 flex justify-end">
                  <button
                    type="button"
                    data-testid="offline-dict-import-text"
                    disabled={dictBusy || !dictCsvText.trim()}
                    onClick={() => void handleDictImportText()}
                    className="btn-primary !min-h-[32px] !px-3 !py-1 text-meta disabled:opacity-50"
                  >
                    导入粘贴词表
                  </button>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-ink-700">
                  或按本机文件路径导入（桌面端大文件流式入库，零 IPC 内存拷贝）
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <input
                    data-testid="offline-dict-path-input"
                    value={dictPath}
                    onChange={(event) => setDictPath(event.target.value)}
                    placeholder="例如 C:\词表\ecdict.csv"
                    aria-label="本机词表文件路径"
                    className="field min-w-[220px] flex-1 !py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    data-testid="offline-dict-path-import"
                    disabled={dictBusy || !dictPath.trim()}
                    onClick={() => void handleDictImportPath()}
                    className="btn-secondary !min-h-[32px] !px-3 !py-1 text-meta disabled:opacity-50"
                  >
                    按路径导入
                  </button>
                </div>
              </div>

              {dictError && (
                <p
                  data-testid="offline-dict-error"
                  className="rounded-xl border border-vermilion-500/20 bg-vermilion-500/[0.06] px-3 py-2 text-meta text-vermilion-700"
                >
                  {dictError}
                </p>
              )}
              {dictNotice && (
                <p
                  data-testid="offline-dict-status"
                  className="rounded-xl border border-emerald-600/25 bg-emerald-600/[0.06] px-3 py-2 text-meta text-emerald-800"
                >
                  {dictNotice}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.07] pt-3">
                <button
                  type="button"
                  data-testid="offline-dict-clear"
                  disabled={dictBusy || !(dictStats && dictStats.count > 0)}
                  onClick={() => void handleDictClear()}
                  className="btn-ghost !min-h-[32px] !px-3 !py-1 text-meta text-vermilion-600 disabled:opacity-50"
                >
                  清空词典
                </button>
                <span className="text-meta text-ink-400">查词自动支持词形回退（复数 / 过去式 / 进行时 / 副词）</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {selectedWord && !isLgViewport && (
        <div
          ref={popoverRef}
          data-testid="article-word-popover"
          role="dialog"
          aria-label={`查词：${selectedWord.word}`}
          style={{ position: "fixed", top: selectedWord.top, left: selectedWord.left, width: 360, maxWidth: "calc(100vw - 24px)" }}
          className="z-50 max-h-[60vh] overflow-y-auto rounded-2xl border border-ink-900/12 bg-paper-50 p-3.5 shadow-lift"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-display text-xl font-bold text-ink-900" data-testid="article-popover-word">
                  {selectedWord.result?.word || selectedWord.word}
                </span>
                {selectedWord.result?.phonetic && (
                  <span className="font-mono text-xs text-ink-500" data-testid="article-popover-phonetic">
                    {selectedWord.result.phonetic}
                  </span>
                )}
                <SpeakButton
                  text={selectedWord.result?.word || selectedWord.word}
                  lang={langProfile.ttsLang}
                  label={`朗读单词 ${selectedWord.result?.word || selectedWord.word}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-ink-900/10 bg-paper-50 text-ocean-700 transition hover:bg-ocean-500/10"
                />
                {selectedVerdictBadge}
                {selectedWord.highFreqCount >= 2 && (
                  <span
                    data-testid="article-popover-highfreq"
                    className="rounded bg-amber-400/25 px-1.5 py-0.5 text-meta font-semibold text-amber-900"
                  >
                    高频生词 ×{selectedWord.highFreqCount}
                  </span>
                )}
              </div>
              {selectedWord.result?.source && (
                <span className="mt-0.5 inline-block text-meta text-ink-400">
                  {selectedWord.result.source === "local"
                    ? "来自生词本"
                    : selectedWord.result.source === "offline"
                      ? "离线词典 · 本地秒查"
                      : selectedWord.result.source === "cache"
                        ? "本地词典缓存"
                        : selectedWord.result.source === "online"
                          ? selectedWord.result.aiEnhanced
                            ? "在线词典 + AI 语境"
                            : "在线词典"
                          : "AI 语境释义"}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedWord(null)}
              aria-label="关闭查词浮窗"
              className="rounded-lg p-1 text-ink-400 transition hover:bg-ink-900/[0.06] hover:text-ink-700"
            >
              <XIcon className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-2.5 min-h-[52px]">
            {selectedWord.loading && (
              <p className="flex items-center gap-1.5 text-xs text-ink-400">
                <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                正在查询释义…
              </p>
            )}
            {selectedWord.error && !selectedWord.loading && (
              <p className="text-xs leading-relaxed text-vermilion-600" data-testid="article-popover-error">
                {selectedWord.error}
              </p>
            )}
            {selectedWord.result && !selectedWord.loading && (
              <>
                {selectedChinese && (
                  <p
                    className="text-sm font-semibold leading-relaxed text-ink-900"
                    data-testid="article-popover-chinese"
                  >
                    {selectedChinese}
                  </p>
                )}
                {selectedDefinitions.length > 0 && (
                  <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-ink-600">
                    {selectedDefinitions.slice(0, 4).map((def, idx) => (
                      <li key={`${def.partOfSpeech}-${idx}`} data-testid={`article-popover-def-${idx}`}>
                        {def.partOfSpeech && (
                          <span className="mr-1 rounded bg-ocean-500/10 px-1 py-0.5 font-mono text-meta font-semibold text-ocean-700">
                            {def.partOfSpeech}
                          </span>
                        )}
                        {def.meanings.filter(Boolean).join("; ")}
                      </li>
                    ))}
                  </ul>
                )}
                {selectedWord.result.notice && (
                  <p className="mt-1.5 rounded-lg bg-amber-400/15 px-2 py-1 text-meta leading-relaxed text-amber-900">
                    {selectedWord.result.notice}
                  </p>
                )}
              </>
            )}
          </div>

          {selectedWord.sentence && (
            <p className="mt-2 rounded-lg border border-ink-900/[0.07] bg-paper-100/60 px-2.5 py-1.5 text-meta leading-relaxed text-ink-500">
              原句：{selectedWord.sentence}
            </p>
          )}

          {vocabError && (
            <p className="mt-1.5 text-meta text-vermilion-600" data-testid="article-popover-vocab-error">
              {vocabError}
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="article-add-vocab"
              disabled={savingWord || selectedAlreadyInVocab}
              onClick={() => void handleAddVocab()}
              className={
                selectedAlreadyInVocab
                  ? "inline-flex items-center gap-1 rounded-lg border border-emerald-600/25 bg-emerald-600/10 px-2.5 py-1.5 text-meta font-semibold text-emerald-800"
                  : "btn-primary !min-h-[34px] !px-3 !py-1.5 text-meta"
              }
            >
              {selectedAlreadyInVocab ? (
                <>
                  <CheckIcon className="h-3.5 w-3.5" />
                  已在生词本
                </>
              ) : (
                <>
                  <PlusIcon className="h-3.5 w-3.5" />
                  {savingWord ? "加入中…" : "加入生词本"}
                </>
              )}
            </button>
            <button
              type="button"
              data-testid="article-ai-context"
              disabled={selectedWord.aiLoading || selectedWord.loading}
              onClick={() => void handleAiContext()}
              className="btn-secondary !min-h-[34px] !px-3 !py-1.5 text-meta"
            >
              <SparkleIcon className="h-3.5 w-3.5 text-ocean-600" />
              {selectedWord.aiLoading ? "AI 解释中…" : "AI 语境详解"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
