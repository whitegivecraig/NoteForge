import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import type {
  Course,
  CreateFlashcardInput,
  DocumentItem,
  Flashcard,
  Note,
} from "../lib/api";
import {
  isVocabCard,
  isVocabCourse,
  parseVocabEntry,
  serializeVocabEntry,
  VOCAB_TAG,
} from "../lib/vocab";
import {
  WRITING_LEVELS,
  buildWritingCorrectionPrompt,
  extractCorrectionPhrases,
  getHighFreqWords,
  lookupWord,
  lookupWordWithAiContext,
  recordWordEncounter,
  splitArticleSentences,
  tokenizeArticleParagraphs,
  translateWithAi,
  wordMatchesVocab,
  writingLevelLabel,
  type ArticleParagraph,
  type LookupProviders,
  type WordEncounter,
  type WordLookupResult,
  type WritingLevelId,
} from "../lib/wordLookup";
import { cleanTextForSpeech, speakText, stopSpeaking } from "../lib/tts";
import { diffSpellingLetters } from "../lib/spellDiff";
import { extractReadableMarkdownFromHtml } from "../lib/webClipper";
import { loadWebBookmarks, normalizeWebUrl } from "../lib/webHub";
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

const ARTICLES_KEY = "noteforge:reading_articles:v1";
const CURRENT_ARTICLE_KEY = "noteforge:reading_current:v1";
const TRANSLATIONS_KEY = "noteforge:reading_translations:v1";

interface SavedArticle {
  id: string;
  title: string;
  content: string;
  source: string;
  createdAt: number;
  updatedAt: number;
}

interface ArticleReaderPanelProps {
  cards: Flashcard[];
  courses: Course[];
  documents: DocumentItem[];
  onCreateFlashcard: (input: CreateFlashcardInput) => Promise<boolean>;
  onEnsureVocabCourse: () => Promise<Course | null>;
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
}

const SAMPLE_ARTICLE: SavedArticle = {
  id: "sample-deliberate-practice",
  title: "The Art of Deliberate Practice",
  source: "内置示例",
  createdAt: 0,
  updatedAt: 0,
  content: [
    "Learning a language is not merely a matter of accumulating vocabulary. It requires deliberate practice, which means focusing on specific weaknesses instead of repeating what you already know.",
    "When you encounter an unfamiliar word in context, resist the urge to memorize a single translation. Notice how the word behaves in the sentence, what tone it carries, and which other words naturally accompany it.",
    "Curiosity is the engine of durable memory. A reader who pauses to ask why an author chose a particular expression will retain far more than one who rushes through the page.",
    "Over time, these small moments of attention compound into genuine fluency. The goal is not to finish the article quickly, but to leave it with a few phrases that have become truly yours.",
  ].join("\n\n"),
};

function loadArticles(): SavedArticle[] {
  try {
    const raw = localStorage.getItem(ARTICLES_KEY);
    if (!raw) return [SAMPLE_ARTICLE];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [SAMPLE_ARTICLE];
    const list = parsed
      .filter((item): item is SavedArticle => {
        if (!item || typeof item !== "object") return false;
        const obj = item as Partial<SavedArticle>;
        return (
          typeof obj.id === "string" &&
          typeof obj.title === "string" &&
          typeof obj.content === "string" &&
          obj.content.trim().length > 0
        );
      })
      .map((item) => ({
        id: item.id,
        title: item.title.trim() || "未命名文章",
        content: item.content,
        source: typeof item.source === "string" ? item.source : "导入",
        createdAt: typeof item.createdAt === "number" ? item.createdAt : Date.now(),
        updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : Date.now(),
      }));
    return list.length > 0 ? list : [SAMPLE_ARTICLE];
  } catch {
    return [SAMPLE_ARTICLE];
  }
}

function loadTranslations(): Record<string, string> {
  try {
    const raw = localStorage.getItem(TRANSLATIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function hashText(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function translationKey(articleId: string, paragraphIndex: number, text: string): string {
  return `${articleId}:${paragraphIndex}:${hashText(text)}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // WebView 剪贴板权限缺失时回退 execCommand
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function titleFromText(text: string, fallback: string): string {
  const firstLine = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return fallback;
  const clean = firstLine.replace(/^#+\s*/, "").slice(0, 42);
  return clean || fallback;
}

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
  const [importOpen, setImportOpen] = useState(false);
  const [importTitle, setImportTitle] = useState("");
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerNotes, setPickerNotes] = useState<Note[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [bilingual, setBilingual] = useState(false);
  const [translations, setTranslations] = useState<Record<string, string>>(() => loadTranslations());
  const [revealedTranslations, setRevealedTranslations] = useState<Set<string>>(() => new Set());
  const [translatingParagraph, setTranslatingParagraph] = useState<number | null>(null);
  const [translatingAll, setTranslatingAll] = useState(false);
  const [translationError, setTranslationError] = useState<string | null>(null);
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

  const [clipOpen, setClipOpen] = useState(false);
  const [clipUrl, setClipUrl] = useState("");
  const [clipBusy, setClipBusy] = useState(false);
  const [clipError, setClipError] = useState<string | null>(null);
  const [clipResult, setClipResult] = useState<{
    title: string;
    markdown: string;
    isMostlyEnglish: boolean;
    sourceUrl: string;
  } | null>(null);

  const providers = useMemo<LookupProviders>(
    () => ({
      lookupOnline: (word) => api.lookupWordOnline(word),
      listAiProviders: () => api.listAiProviders(),
      aiChat: (providerId, messages, temperature) =>
        api.aiChatCompletion(providerId, messages, temperature),
    }),
    [],
  );

  const article = useMemo(
    () => articles.find((item) => item.id === currentId) ?? articles[0] ?? SAMPLE_ARTICLE,
    [articles, currentId],
  );
  const paragraphs = useMemo<ArticleParagraph[]>(
    () => tokenizeArticleParagraphs(article.content),
    [article.content],
  );

  const vocabWordSet = useMemo(() => {
    const set = new Set<string>();
    for (const card of cards) {
      if (!isVocabCard(card)) continue;
      const entry = parseVocabEntry(card.frontMd, card.backMd);
      const word = entry.word || card.frontMd;
      if (word.trim()) set.add(word.trim().toLowerCase());
    }
    return [...set];
  }, [cards]);

  const highlightedWords = useMemo(() => {
    const matched = new Set<string>();
    for (const para of paragraphs) {
      for (const token of para.tokens) {
        if (token.type !== "word" || !token.word) continue;
        if (vocabWordSet.some((vocabWord) => wordMatchesVocab(vocabWord, token.word!))) {
          matched.add(token.word);
        }
      }
    }
    return matched;
  }, [paragraphs, vocabWordSet]);

  const isWordInVocab = useCallback(
    (word: string): boolean => {
      const key = word.trim().toLowerCase();
      if (!key) return false;
      if (addedWords.has(key)) return true;
      return vocabWordSet.some((vocabWord) => wordMatchesVocab(vocabWord, key));
    },
    [addedWords, vocabWordSet],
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
  }, [translations]);

  useEffect(() => {
    setSelectedWord(null);
    setRevealedTranslations(new Set());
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

  const saveNewArticle = useCallback(
    (title: string, content: string, source: string) => {
      const trimmed = content.trim();
      if (!trimmed) {
        setImportError("请先粘贴英文文章内容，或导入 .txt / .md 文件");
        return;
      }
      const now = Date.now();
      const item: SavedArticle = {
        id: `article-${now}-${Math.random().toString(36).slice(2, 7)}`,
        title: title.trim() || titleFromText(trimmed, "未命名文章"),
        content: trimmed,
        source,
        createdAt: now,
        updatedAt: now,
      };
      setArticles((prev) => [item, ...prev]);
      setCurrentId(item.id);
      setImportOpen(false);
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
    const encounter = recordWordEncounter(word, article.title);
    setHighFreqList(getHighFreqWords());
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
      highFreqCount: encounter?.count ?? 0,
    });
    try {
      const result = await lookupWord(word, sentence, cards, providers);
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
          source: null,
        },
        [VOCAB_TAG, "英文精读"],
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
          [VOCAB_TAG, item.tag ?? "英文精读"],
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
      const items = highFreqList.map((item) => ({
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
    const result = speakText(sentence, "en-US", rate);
    if (!result.ok) {
      setPlayingSentence(null);
      onToast?.(
        "info",
        result.reason === "no-voice"
          ? "当前设备没有可用的离线英语语音包"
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
      setWritingError("请先输入要批改的英文段落");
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
          { role: "system", content: "你是专业的英语写作批改老师，只输出 Markdown 批改结果。" },
          { role: "user", content: buildWritingCorrectionPrompt(text, writingLevel) },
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
      setWritingError("请先输入要批改的英文段落");
      return;
    }
    setWritingError(null);
    const prompt = buildWritingCorrectionPrompt(text, writingLevel);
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
      const title = `英文写作批改 · ${writingLevelLabel(writingLevel)}`;
      const contentMd = `# ${title}\n\n## 原文\n\n${writingText.trim() || "（未填写原文）"}\n\n## 批改结果\n\n${content}`;
      await api.createNote({
        courseId: course.id,
        title,
        contentMd,
        noteType: "summary",
        tags: ["英文写作", "写作批改"],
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
      const extracted = extractReadableMarkdownFromHtml(html, normalized);
      setClipResult({ ...extracted, sourceUrl: normalized });
    } catch (err) {
      setClipError(err instanceof Error ? err.message : String(err));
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
    saveNewArticle(clipResult.title, clipResult.markdown, `网页剪藏：${clipResult.sourceUrl}`);
    setClipOpen(false);
    setClipResult(null);
    setClipUrl("");
    setStudyMode("reading");
    setBilingual(false);
  };

  const translateParagraph = useCallback(
    async (index: number, force = false): Promise<boolean> => {
      const para = paragraphs[index];
      if (!para) return true;
      const key = translationKey(article.id, index, para.text);
      const cached = translations[key];
      if (cached && !force) {
        setRevealedTranslations((prev) => new Set(prev).add(key));
        return true;
      }
      setTranslatingParagraph(index);
      setTranslationError(null);
      try {
        const translated = await translateWithAi(para.text, providers);
        if (!translated) throw new Error("AI 返回了空译文，请稍后重试");
        setTranslations((prev) => ({ ...prev, [key]: translated }));
        setRevealedTranslations((prev) => new Set(prev).add(key));
        return true;
      } catch (err) {
        setTranslationError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setTranslatingParagraph((current) => (current === index ? null : current));
      }
    },
    [article.id, paragraphs, providers, translations],
  );

  const translateAll = async () => {
    if (translatingAll) return;
    setBilingual(true);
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

  const deleteCurrentArticle = () => {
    if (article.id === SAMPLE_ARTICLE.id) return;
    setArticles((prev) => {
      const next = prev.filter((item) => item.id !== article.id);
      const list = next.length > 0 ? next : [SAMPLE_ARTICLE];
      setCurrentId(list[0].id);
      return list;
    });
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

  return (
    <section className="card overflow-hidden" data-testid="article-reader">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-ocean-500/10 text-ocean-700">
            <BookOpenIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h3 className="font-display text-base font-bold leading-tight text-ink-900">
              英文精读
            </h3>
            <p className="text-meta text-ink-400">
              点词即查 · 自动带例句入生词本 · 段落 / 全文双语翻译
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="article-import-toggle"
            onClick={() => {
              setImportOpen((open) => !open);
              setPickerOpen(false);
            }}
            className={importOpen ? "btn-ghost !min-h-[34px] !px-3 !py-1.5 text-xs" : "btn-secondary !min-h-[34px] !px-3 !py-1.5 text-xs"}
          >
            {importOpen ? "收起导入" : "导入文章"}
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
            高频生词{highFreqList.length > 0 ? ` (${highFreqList.length})` : ""}
          </button>
          <button
            type="button"
            data-testid="article-clip-toggle"
            aria-pressed={clipOpen}
            onClick={() => {
              setClipOpen((open) => !open);
              setClipError(null);
            }}
            className="btn-secondary !min-h-[32px] !px-2.5 !py-1 text-meta"
          >
            URL 一键剪藏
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
              高频生词 · 跨文章查词 ≥ 2 次自动汇总（{highFreqList.length}）
            </p>
            <button
              type="button"
              data-testid="article-highfreq-add-all"
              disabled={highFreqAdding || highFreqList.length === 0}
              onClick={() => void handleBatchAddHighFreq()}
              className="btn-primary !min-h-[32px] !px-3 !py-1 text-meta disabled:opacity-50"
            >
              {highFreqAdding ? "加入中…" : "一键批量加入单词本"}
            </button>
          </div>
          {highFreqList.length === 0 ? (
            <p className="mt-2 text-meta text-ink-400">
              还没有高频生词。在「精读查词」里点击单词查词，遇到 ≥ 2 次的词会自动出现在这里。
            </p>
          ) : (
            <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {highFreqList.slice(0, 24).map((item) => (
                <div
                  key={item.word}
                  data-testid={`article-highfreq-item-${item.word}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-ink-900/10 bg-paper-50 px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-xs font-semibold text-ink-800">{item.word}</span>
                    <span className="ml-1.5 rounded bg-amber-400/25 px-1.5 py-0.5 text-meta font-semibold text-amber-900">
                      高频生词 ×{item.count}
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

      {clipOpen && (
        <div
          data-testid="article-clip-panel"
          className="border-b border-ink-900/[0.07] bg-paper-50/70 px-4 py-3"
        >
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
                  {clipResult.isMostlyEnglish ? "英文为主 · 可送入精读" : "非英文为主"}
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
                  送入英文精读
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {importOpen && (
        <div className="border-b border-ink-900/[0.07] bg-paper-50/70 px-4 py-3" data-testid="article-import-panel">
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
            rows={5}
            placeholder="粘贴英文文章，段落之间用空行分隔…"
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
              onClick={() => {
                setImportOpen(false);
                setImportError(null);
              }}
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

      {pickerOpen && (
        <div className="border-b border-ink-900/[0.07] bg-paper-50/70 px-4 py-3" data-testid="article-course-picker">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-ink-700">从课程空间选择已导入的笔记 / 文本文档</p>
            {pickerLoading && <LoaderIcon className="h-4 w-4 animate-spin text-ink-400" />}
          </div>
          {pickerNotes.length === 0 && textDocs.length === 0 ? (
            <p className="mt-2 text-meta text-ink-400">
              课程空间里还没有可读的文本笔记或 .txt / .md 文档；可在课程「笔记」里新建一篇英文笔记，或导入文本文件。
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

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <select
            data-testid="article-select"
            value={article.id}
            onChange={(event) => setCurrentId(event.target.value)}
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
            {article.source} · {paragraphs.length} 段
          </span>
        </div>
        {studyMode === "reading" && (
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
              onClick={() => setBilingual(false)}
              className={
                !bilingual
                  ? "rounded-lg bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-800 shadow-sm"
                  : "rounded-lg px-2.5 py-1 text-meta font-semibold text-ink-500 hover:text-ink-700"
              }
            >
              纯英文
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={bilingual}
              data-testid="article-mode-bilingual"
              onClick={() => setBilingual(true)}
              className={
                bilingual
                  ? "rounded-lg bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-800 shadow-sm"
                  : "rounded-lg px-2.5 py-1 text-meta font-semibold text-ink-500 hover:text-ink-700"
              }
            >
              中英双语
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

      {studyMode === "reading" && (
      <div className="mx-auto max-w-3xl px-4 py-5 sm:px-6">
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
      )}

      {studyMode === "listening" && (
        <div className="mx-auto max-w-3xl px-4 py-5 sm:px-6" data-testid="article-listening-panel">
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
              共 {sentences.length} 句 · 默认遮盖原文，核对用逐字 diff 标错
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
      )}

      {studyMode === "writing" && (
        <div className="mx-auto max-w-3xl space-y-3 px-4 py-5 sm:px-6" data-testid="article-writing-panel">
          <div className="rounded-2xl border border-ink-900/[0.08] bg-paper-50/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-ink-700">英文写作 / 翻译批改</p>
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
              placeholder="粘贴你的英文作文 / 翻译段落…"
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
              className="rounded-xl border border-amber-500/35 bg-amber-400/15 px-3 py-2 text-meta text-amber-900"
            >
              {writingError}
            </p>
          )}

          {writingReply && (
            <div
              data-testid="article-writing-result"
              className="rounded-2xl border border-ink-900/[0.08] bg-paper-50 p-3.5"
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

          <div className="rounded-2xl border border-ink-900/[0.08] bg-paper-50/70 p-3.5">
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

      {selectedWord && (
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
                  lang="en-US"
                  label={`朗读单词 ${selectedWord.result?.word || selectedWord.word}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-ink-900/10 bg-paper-50 text-ocean-700 transition hover:bg-ocean-500/10"
                />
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
