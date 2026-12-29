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
  parseVocabEntry,
  serializeVocabEntry,
  VOCAB_TAG,
} from "../lib/vocab";
import {
  lookupWord,
  lookupWordWithAiContext,
  tokenizeArticleParagraphs,
  translateWithAi,
  wordMatchesVocab,
  type ArticleParagraph,
  type LookupProviders,
  type WordLookupResult,
} from "../lib/wordLookup";
import { cleanTextForSpeech } from "../lib/tts";
import {
  BookOpenIcon,
  CheckIcon,
  LoaderIcon,
  PlusIcon,
  SparkleIcon,
  TrashIcon,
  XIcon,
} from "./Icons";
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
  } | null>(null);
  const [addedWords, setAddedWords] = useState<Set<string>>(() => new Set());
  const [savingWord, setSavingWord] = useState(false);
  const [vocabError, setVocabError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const requestIdRef = useRef(0);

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
  }, [currentId]);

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
      </div>

      {translationError && (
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
