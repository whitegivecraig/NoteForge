import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  api,
  type Course,
  type CreateFlashcardInput,
  Flashcard,
  FlashcardSourceType,
  ReviewFlashcardInput,
  UndoFlashcardReviewInput,
  UpdateFlashcardInput,
} from "../lib/api";
import { errorMessage, formatRelativeTime } from "../lib/format";
import { parseDocWikilink } from "../lib/harness";
import { cardHasTag, rankWeakTags } from "../lib/weakTags";
import { useIsLgViewport } from "../lib/useMediaQuery";
import { learningLanguageProfile } from "../lib/learningLanguage";
import { useLearningLanguage } from "../lib/useLearningLanguage";
import { useDoubleConfirmDelete } from "../lib/useDoubleConfirmDelete";
import {
  VOCAB_IMPORT_LIMIT,
  VOCAB_TAG,
  articleCandidateToEntry,
  buildPastedVocabPreview,
  buildVocabPreview,
  describeVocabFormat,
  describeVocabPreview,
  extractArticleVocab,
  hasVocabTag,
  vocabDraft,
  vocabKeyFromFront,
  type ArticleVocabExtraction,
  type VocabPreview,
  type VocabRowStatus,
} from "../lib/vocabImport";
import {
  MAX_VOCAB_DAILY_GOAL,
  MIN_VOCAB_DAILY_GOAL,
  VOCAB_COURSE_NAME,
  computeVocabToday,
  filterVocabCards,
  isVocabCourse,
  isVocabTag,
  parseVocabCard,
  readVocabDailyGoal,
  saveVocabDailyGoal,
  vocabDocLink,
  type VocabEntry,
} from "../lib/vocab";
import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  LayersIcon,
  LoaderIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
  XIcon,
} from "./Icons";
import { RichText } from "./MathRichText";
import { SpeakButton } from "./SpeakButton";
import { WordbookPanel } from "./WordbookPanel";

interface FlashcardPanelProps {
  courses: Course[];
  selectedCourseId: string | null;
  flashcards: Flashcard[];
  loading: boolean;
  dueOnly: boolean;
  onToggleDueOnly: (dueOnly: boolean) => void;
  onCreateFlashcard: (input: CreateFlashcardInput) => Promise<boolean>;
  /** v1.2 单词本批量导入：一次落库多张单词卡，只弹一次提示、只刷新一次列表；onProgress 用于显示分块进度。 */
  onCreateFlashcards?: (
    inputs: CreateFlashcardInput[],
    onProgress?: (done: number, total: number) => void,
  ) => Promise<{ created: number; failed: number }>;
  onUpdateFlashcard?: (input: UpdateFlashcardInput) => Promise<boolean>;
  onReviewFlashcard: (input: ReviewFlashcardInput) => Promise<boolean>;
  onUndoReview?: (input: UndoFlashcardReviewInput) => Promise<boolean>;
  onDeleteFlashcard: (card: Flashcard) => Promise<boolean>;
  /** Incremented by the home "今日" bar to jump straight into immersive review. */
  studyRequest?: number;
  /** Monotonic request from the home "去新建闪卡" CTA: expands the create form on arrival (NF-060). */
  createRequest?: number;
  onSubmitCreateRequestHandled?: () => void;
  /** Cards in the current scope ignoring the "due only" filter; undefined while unknown. */
  scopeTotalCount?: number;
  /** Unfiltered cards of the current scope (ignoring "due only"); lets the vocab track tell "词库为空" from "今日没有到期". */
  allScopeCards?: Flashcard[];
  /** All flashcards across every course (no scope / due filter): 单词本独立成课后按它取全量单词。 */
  allCards?: Flashcard[];
  /** True while the全量 allCards 正在加载。 */
  allCardsLoading?: boolean;
  /** 确保存在独立课程「单词本」（没有就创建），返回该课程。 */
  onEnsureVocabCourse?: () => Promise<Course | null>;
  /** All cards across every course (due or not); undefined while unknown. */
  totalCardCount?: number;
  /** Set by the workspace (all-courses) search to reveal a specific card. */
  focusCardRequest?: { cardId: string; nonce: number } | null;
  /** Opens the Harness panel on the "send flashcards" section. */
  onOpenHarness?: () => void;
  /** Opens the reader at a document page (used by [[doc:<id>#<page>]] source links on vocab/study cards). */
  onOpenDocPage?: (docId: string, page?: number) => void;
  /** v1.5 纯单词本模式：强制落在「单词本」轨道并隐藏学科闪卡切换。 */
  forceVocabTrack?: boolean;
}

const SOURCE_TYPE_META: Record<
  FlashcardSourceType,
  { label: string; pill: string }
> = {
  manual: { label: "手动", pill: "border-ink-200 bg-ink-50 text-ink-600" },
  qa: { label: "问答", pill: "border-sky-600/20 bg-sky-500/[0.08] text-sky-700" },
  cloze: { label: "挖空", pill: "border-amber-500/30 bg-amber-400/[0.16] text-amber-600" },
  excerpt: { label: "摘录", pill: "border-violet-600/20 bg-violet-500/[0.08] text-violet-700" },
};

const STATE_META: Record<number, { label: string; pill: string }> = {
  0: { label: "新卡", pill: "border-ink-900/10 bg-paper-50/70 text-ink-500" },
  1: { label: "学习中", pill: "border-amber-500/30 bg-amber-400/[0.16] text-amber-600" },
  2: { label: "复习中", pill: "border-emerald-600/20 bg-emerald-500/[0.08] text-emerald-700" },
  3: { label: "重学中", pill: "border-vermilion-500/25 bg-vermilion-500/[0.08] text-vermilion-600" },
};

/** v1.2 双轨模式：学科闪卡 = 全部卡片，单词本 = 带「单词」标签的卡片。 */
type FlashcardTrack = "cards" | "vocab";

/** 万词词库防卡顿：列表默认每页 50 条；导入预览默认只渲染前 15 条样本。 */
const VOCAB_PAGE_SIZE = 50;
const IMPORT_PREVIEW_SAMPLE = 15;
const IMPORT_PREVIEW_STEP = 50;
const IMPORT_PREVIEW_MAX = 200;

const VOCAB_STATUS_META: Record<VocabRowStatus, { label: string; className: string }> = {
  new: { label: "新增", className: "border-emerald-600/30 bg-emerald-600/10 text-emerald-700" },
  duplicate: { label: "重复", className: "border-amber-500/35 bg-amber-400/15 text-amber-800" },
  invalid: { label: "无效", className: "border-vermilion-500/35 bg-vermilion-500/10 text-vermilion-700" },
};

import {
  CardSkeleton,
  RATINGS,
  dueBadge,
  isDue,
  previewFsrsInterval,
  previewText,
} from "./flashcards/flashcardHelpers";

export function FlashcardPanel({
  courses,
  selectedCourseId,
  flashcards,
  loading,
  dueOnly,
  onToggleDueOnly,
  onCreateFlashcard,
  onCreateFlashcards,
  onUpdateFlashcard,
  onReviewFlashcard,
  onUndoReview,
  onDeleteFlashcard,
  studyRequest = 0,
  createRequest = 0,
  onSubmitCreateRequestHandled,
  scopeTotalCount,
  allCards,
  allCardsLoading = false,
  onEnsureVocabCourse,
  totalCardCount,
  focusCardRequest = null,
  onOpenHarness,
  onOpenDocPage,
  forceVocabTrack = false,
}: FlashcardPanelProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [courseId, setCourseId] = useState(selectedCourseId ?? courses[0]?.id ?? "");
  const [frontMd, setFrontMd] = useState("");
  const [backMd, setBackMd] = useState("");
  const [sourceType, setSourceType] = useState<FlashcardSourceType>("manual");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [flippedIds, setFlippedIds] = useState<Set<string>>(() => new Set());
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editFront, setEditFront] = useState("");
  const [editBack, setEditBack] = useState("");
  const [editSaving, setEditSaving] = useState(false);

  // v1.2 单词本：课程工作区固定为学科闪卡轨道；独立单词本由 forceVocabTrack 强制。
  // 不再读取旧 localStorage「noteforge:flashcard-track」残留值。
  const track: FlashcardTrack = forceVocabTrack ? "vocab" : "cards";
  const isLgViewport = useIsLgViewport();
  const learningLanguage = useLearningLanguage();
  const langProfile = learningLanguageProfile(learningLanguage);
  const isVocabTrack = track === "vocab";
  const [wordJump, setWordJump] = useState<{ cardId: string; nonce: number } | null>(null);
  const [vocabQuery, setVocabQuery] = useState("");
  const [vocabBookTag, setVocabBookTag] = useState("");
  const [vocabBookFilter, setVocabBookFilter] = useState("");
  // NF-033：薄弱标签 Top3 chip 的选中态，只作用于学科闪卡列表。
  const [weakTagFilter, setWeakTagFilter] = useState("");
  const [vocabVisibleCount, setVocabVisibleCount] = useState(VOCAB_PAGE_SIZE);
  const [importOpen, setImportOpen] = useState(false);
  const [importMode, setImportMode] = useState<"file" | "paste" | "article" | "url">("file");
  const [importBusy, setImportBusy] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [importFileName, setImportFileName] = useState("");
  const [importPreview, setImportPreview] = useState<VocabPreview | null>(null);
  const [importVisibleCount, setImportVisibleCount] = useState(IMPORT_PREVIEW_SAMPLE);
  const [importBookTag, setImportBookTag] = useState("");
  const [pasteText, setPasteText] = useState("");
  // v2.0 Batch 3：开源词表 URL 直链导入（仅 http/https，复用后端安全抓取）
  const [importUrl, setImportUrl] = useState("");
  const [articleText, setArticleText] = useState("");
  const [articleTag, setArticleTag] = useState("文章生词");
  const [articleResult, setArticleResult] = useState<ArticleVocabExtraction | null>(null);
  const [selectedArticleWords, setSelectedArticleWords] = useState<Set<string>>(() => new Set());
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const articleFileInputRef = useRef<HTMLInputElement | null>(null);

  // v1.2 单词本：每日词量目标独立于学科闪卡日目标，本机 localStorage 存储、不进同步。
  const [vocabGoal, setVocabGoal] = useState<number>(() => readVocabDailyGoal());
  const changeVocabGoal = (delta: number) => {
    setVocabGoal(saveVocabDailyGoal(vocabGoal + delta));
  };

  // 冷启动进入独立单词本时默认看全部单词：否则「仅看到期」会让刚导入的新词看起来像没导进去
  // （只在首次挂载时执行一次，之后用户手动开「仅看到期」不会被强行关掉）。
  const restoredTrackRef = useRef(false);
  useEffect(() => {
    if (restoredTrackRef.current) return;
    restoredTrackRef.current = true;
    if (isVocabTrack && dueOnly) onToggleDueOnly(false);
  }, [isVocabTrack, dueOnly, onToggleDueOnly]);

  const studyStorageKey = `noteforge:study:${isVocabTrack ? "vocab" : selectedCourseId ?? "all"}`;
  const [studyMode, setStudyMode] = useState(false);
  const [studyQueueIds, setStudyQueueIds] = useState<string[]>([]);
  const [studyIndex, setStudyIndex] = useState(0);
  const [studyFlipped, setStudyFlipped] = useState(false);
  const [studyDoneCount, setStudyDoneCount] = useState(0);
  const [studyHistory, setStudyHistory] = useState<
    Array<{ snapshot: UndoFlashcardReviewInput; index: number }>
  >([]);
  const [undoingReview, setUndoingReview] = useState(false);
  const [highlightCardId, setHighlightCardId] = useState<string | null>(null);
  const handledFocusNonceRef = useRef(0);

  // Workspace search → "其他命中" jumps here. Wait until the (possibly
  // due-only filtered) list contains the card, then scroll to and highlight it.
  useEffect(() => {
    const req = focusCardRequest;
    if (!req || handledFocusNonceRef.current === req.nonce) return;
    const lookup = allCards ?? flashcards;
    const hasCard = lookup.some((card) => card.id === req.cardId);
    if (!hasCard) {
      if (dueOnly) onToggleDueOnly(false);
      return;
    }
    handledFocusNonceRef.current = req.nonce;
    setStudyMode(false);
    const target = lookup.find((card) => card.id === req.cardId);
    // 轨道已去耦合：课程工作区只展示学科闪卡，独立单词本只展示单词卡，不再互相切换。
    const visibleInTrack = target
      ? isVocabTrack
        ? hasVocabTag(target.tags)
        : !hasVocabTag(target.tags)
      : false;
    if (visibleInTrack) {
      setHighlightCardId(req.cardId);
      const scrollTimer = window.setTimeout(() => {
        document
          .querySelector(`[data-card-id="${req.cardId}"]`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 100);
      const clearTimer = window.setTimeout(() => setHighlightCardId(null), 3200);
      return () => {
        window.clearTimeout(scrollTimer);
        window.clearTimeout(clearTimer);
      };
    }
  }, [focusCardRequest, flashcards, allCards, dueOnly, isVocabTrack, onToggleDueOnly]);

  // Restore persisted study session when entering or switching course scope.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(studyStorageKey);
      if (!raw) {
        setStudyMode(false);
        setStudyQueueIds([]);
        setStudyIndex(0);
        setStudyDoneCount(0);
        setStudyHistory([]);
        return;
      }
      const parsed = JSON.parse(raw) as {
        studyMode?: boolean;
        studyQueueIds?: string[];
        studyIndex?: number;
        studyDoneCount?: number;
        studyHistory?: Array<{ snapshot: UndoFlashcardReviewInput; index: number }>;
      };
      if (parsed && parsed.studyMode && Array.isArray(parsed.studyQueueIds) && parsed.studyQueueIds.length > 0) {
        setStudyMode(true);
        setStudyQueueIds(parsed.studyQueueIds);
        setStudyIndex(Math.max(0, Number(parsed.studyIndex ?? 0)));
        setStudyDoneCount(Math.max(0, Number(parsed.studyDoneCount ?? 0)));
        setStudyHistory(Array.isArray(parsed.studyHistory) ? parsed.studyHistory : []);
        setStudyFlipped(false);
      }
    } catch {
      // ignore corrupted session storage
    }
  }, [studyStorageKey]);

  // Persist immersive study queue & progress across tab switches.
  useEffect(() => {
    try {
      if (!studyMode || studyQueueIds.length === 0) {
        sessionStorage.removeItem(studyStorageKey);
        return;
      }
      sessionStorage.setItem(
        studyStorageKey,
        JSON.stringify({
          studyMode,
          studyQueueIds,
          studyIndex,
          studyDoneCount,
          studyHistory,
        }),
      );
    } catch {
      // ignore quota errors
    }
  }, [studyStorageKey, studyMode, studyQueueIds, studyIndex, studyDoneCount, studyHistory]);

  // v1.2 单词表独立成课：单词卡统一归属独立课程「单词本」，不再挂在线性代数等学科课程下。
  const vocabCourse = useMemo(
    () => courses.find((course) => !course.deletedAt && isVocabCourse(course)) ?? null,
    [courses],
  );
  // 单词本轨道取全量闪卡里的单词卡（不受左侧学科课程筛选影响）；旧调用没传 allCards 时退回当前范围列表。
  const vocabAll = useMemo(() => {
    const source = allCards ?? flashcards;
    return source.filter((card) => hasVocabTag(card.tags));
  }, [allCards, flashcards]);
  const vocabCards = useMemo(
    () => (dueOnly ? vocabAll.filter(isDue) : vocabAll),
    [vocabAll, dueOnly],
  );
  // 单词本卡片的解析结果（单词 / 音标 / 释义 / 例句），朗读与练习台共用，避免每帧重复解析。
  const vocabEntryById = useMemo(() => {
    const map = new Map<string, VocabEntry>();
    for (const card of vocabAll) {
      const entry = parseVocabCard(card);
      if (entry) map.set(card.id, entry);
    }
    return map;
  }, [vocabAll]);
  // 已有词书 / 标签（排除「单词 / 生词 / vocab」等单词本标记本身），按词数降序给筛选与快捷标签用。
  const vocabBookOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const card of vocabAll) {
      for (const rawTag of card.tags ?? []) {
        const tag = rawTag.trim();
        if (!tag || isVocabTag(tag)) continue;
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, count]) => ({ tag, count }));
  }, [vocabAll]);
  const vocabBookTags = useMemo(
    () => vocabBookOptions.map((item) => item.tag),
    [vocabBookOptions],
  );
  // 两条轨道互不掺杂：学科闪卡不再出现单词卡，单词本也只认带单词标记的卡片。
  const deckCards = useMemo(
    () => flashcards.filter((card) => !hasVocabTag(card.tags)),
    [flashcards],
  );
  const cards = isVocabTrack ? vocabCards : deckCards;
  // NF-033：学科闪卡的「薄弱标签 Top3」——难度高、逾期久、lapses 多的标签排在前面。
  const weakTags = useMemo(
    () => (isVocabTrack ? [] : rankWeakTags(deckCards)),
    [isVocabTrack, deckCards],
  );
  // 顶部搜索框与词书筛选始终对全量词库生效，分页只影响下方实际渲染的 DOM 数量。
  const vocabMatchedByBook = useMemo(
    () =>
      isVocabTrack && vocabBookFilter
        ? cards.filter((card) =>
            (card.tags ?? []).some((tag) => tag.trim() === vocabBookFilter),
          )
        : cards,
    [isVocabTrack, vocabBookFilter, cards],
  );
  const visibleCards = useMemo(
    () =>
      isVocabTrack && vocabQuery.trim()
        ? filterVocabCards(vocabMatchedByBook, vocabQuery)
        : weakTagFilter
          ? vocabMatchedByBook.filter((card) => cardHasTag(card, weakTagFilter))
          : vocabMatchedByBook,
    [isVocabTrack, vocabQuery, vocabMatchedByBook, weakTagFilter],
  );
  const renderedCards = useMemo(
    () => (isVocabTrack ? visibleCards.slice(0, vocabVisibleCount) : visibleCards),
    [isVocabTrack, visibleCards, vocabVisibleCount],
  );
  // 搜索 / 词书筛选变化时回到第一页，避免在旧页码上出现大片空白。
  useEffect(() => {
    setVocabVisibleCount(VOCAB_PAGE_SIZE);
  }, [isVocabTrack, vocabQuery, vocabBookFilter]);
  // 当前选中的词书被删空时回退到「全部词书」。
  useEffect(() => {
    if (vocabBookFilter && !vocabBookTags.includes(vocabBookFilter)) {
      setVocabBookFilter("");
    }
  }, [vocabBookFilter, vocabBookTags]);
  // 薄弱标签 chip 只在学科闪卡生效；切到单词本或标签消失时清掉过滤，避免看空列表。
  useEffect(() => {
    if (!weakTagFilter) return;
    if (isVocabTrack || !weakTags.some((item) => item.tag === weakTagFilter)) {
      setWeakTagFilter("");
    }
  }, [isVocabTrack, weakTagFilter, weakTags]);
  const jumpToDocWikilink = (target: string) => {
    const docLink = parseDocWikilink(target);
    if (docLink && onOpenDocPage) {
      setStudyMode(false);
      onOpenDocPage(docLink.docId, docLink.page ?? undefined);
    }
  };
  // 单词本的今日计划：独立每日词量目标 + 独立复习队列，FSRS 调度仍沿用闪卡那一套。
  const vocabToday = useMemo(
    () => computeVocabToday(vocabCards, { dailyGoal: vocabGoal }),
    [vocabCards, vocabGoal],
  );

  const isVocabWorkbench =
    isLgViewport && isVocabTrack && !studyMode && cards.length > 0;
  const selectedCourse = courses.find((course) => course.id === selectedCourseId) ?? null;
  const dueCount = cards.filter(isDue).length;
  // Total cards in this scope ignoring the "due only" filter (NF-060): tells a
  // truly empty scope apart from "has cards, none due today".
  // 学科闪卡的口径要减掉单词卡；「仅看到期」时不要减，否则会把「今天没有到期卡片」误报成空词库。
  const totalInScope =
    isVocabTrack
      ? vocabAll.length
      : Math.max(
          // 学科闪卡口径：全部卡片减去单词卡；「仅看到期」时只按到期列表算。
          deckCards.length,
          (scopeTotalCount ?? flashcards.length) -
            (dueOnly ? 0 : flashcards.filter((card) => hasVocabTag(card.tags)).length),
        );
  const scopeIsEmpty = totalInScope === 0;

  const courseName = (id: string) =>
    courses.find((course) => course.id === id)?.name ?? "未知课程";

  // Keep the new-card course valid while selection / courses change.
  useEffect(() => {
    if (selectedCourseId && courses.some((course) => course.id === selectedCourseId)) {
      setCourseId(selectedCourseId);
      return;
    }
    if (!courses.some((course) => course.id === courseId)) {
      setCourseId(courses[0]?.id ?? "");
    }
  }, [selectedCourseId, courses, courseId]);

  useEffect(() => {
    if (courses.length === 0 && !isVocabTrack) setFormOpen(false);
  }, [courses.length, isVocabTrack]);

  const toggleFlip = (id: string) => {
    setFlippedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleFlip = (card: Flashcard) => {
    if (reviewingId === card.id) return;
    setReviewError(null);
    toggleFlip(card.id);
  };

  // 单词本独立成课：取/建「单词本」课程，新建单词与导入词表都走这里，不再用学科课程 id。
  const resolveVocabCourseId = async (): Promise<string | null> => {
    if (vocabCourse) return vocabCourse.id;
    if (onEnsureVocabCourse) {
      const ensured = await onEnsureVocabCourse();
      return ensured?.id ?? null;
    }
    return courseId || null;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    if (!isVocabTrack && !courseId) {
      setFormError("请先创建一门课程");
      return;
    }
    if (!frontMd.trim()) {
      setFormError("请填写卡片正面内容");
      return;
    }
    if (!backMd.trim()) {
      setFormError("请填写卡片背面答案");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const targetCourseId = isVocabTrack ? await resolveVocabCourseId() : courseId;
      if (!targetCourseId) {
        setFormError(`无法创建或找到独立课程「${VOCAB_COURSE_NAME}」，请稍后重试`);
        return;
      }
      const ok = await onCreateFlashcard({
        courseId: targetCourseId,
        frontMd: frontMd.trim(),
        backMd: backMd.trim(),
        // 单词本隐藏「来源类型」技术字段：静默按手动记录。
        sourceType: isVocabTrack ? "manual" : sourceType,
        // 单词本里手动新建的卡片自动带上「单词」标签，再附加可选的词书 / 标签。
        tags: isVocabTrack
          ? Array.from(
              new Set(
                [VOCAB_TAG, vocabBookTag.trim()].filter(Boolean),
              ),
            )
          : undefined,
      });
      if (ok) {
        setFrontMd("");
        setBackMd("");
        setSourceType("manual");
        setVocabBookTag("");
        setFormOpen(false);
      } else {
        setFormError("创建失败，请稍后重试");
      }
    } catch (error) {
      setFormError(`创建失败：${errorMessage(error)}`);
    } finally {
      setSubmitting(false);
    }
  };

  const existingVocabKeys = useMemo(
    () => vocabAll.map((card) => vocabKeyFromFront(card.frontMd)).filter(Boolean),
    [vocabAll],
  );

  const resetImportState = () => {
    setImportPreview(null);
    setImportNotice(null);
    setImportError(null);
    setImportFileName("");
    setImportVisibleCount(IMPORT_PREVIEW_SAMPLE);
    setArticleResult(null);
    setSelectedArticleWords(new Set());
  };

  const handleParsePastedVocab = () => {
    if (importBusy) return;
    setImportError(null);
    setImportNotice(null);
    setImportVisibleCount(IMPORT_PREVIEW_SAMPLE);
    const preview = buildPastedVocabPreview(pasteText, existingVocabKeys);
    if (preview.total === 0) {
      setImportPreview(null);
      setImportError("没有解析到可用单词：每行填一个单词，或用「word - 释义」/ CSV / JSON 格式");
      return;
    }
    setImportFileName("手动粘贴词单");
    setImportPreview(preview);
  };

  const handleExtractArticleVocab = (rawText?: string) => {
    const source = rawText ?? articleText;
    setImportError(null);
    setImportNotice(null);
    const extracted = extractArticleVocab(source, existingVocabKeys, { minLength: 4, limit: 150 });
    if (extracted.candidates.length === 0) {
      setArticleResult(extracted);
      setSelectedArticleWords(new Set());
      setImportError(
        extracted.existingCount > 0
          ? `文章里识别到的 ${extracted.existingCount} 个词都已经在单词本里了`
          : langProfile.wordExtractEmptyHint,
      );
      return;
    }
    setArticleResult(extracted);
    // 默认勾选前 20 个新词，方便用户直接导入或按需增减。
    setSelectedArticleWords(new Set(extracted.candidates.slice(0, 20).map((item) => item.word)));
  };

  const handleArticleFilePicked = async (file: File | undefined | null) => {
    if (!file || importBusy) return;
    setImportError(null);
    try {
      if (file.size > 4 * 1024 * 1024) {
        setImportError("文章文件超过 4 MB，建议分段粘贴提取");
        return;
      }
      const text = await file.text();
      setArticleText(text);
      const stem = file.name.replace(/\.[^.]+$/, "").trim();
      if (stem) setArticleTag(stem.slice(0, 24));
      handleExtractArticleVocab(text);
    } catch (error) {
      setImportError(`读取文章失败：${errorMessage(error)}`);
    }
  };

  const handleConfirmArticleImport = async () => {
    if (!articleResult || importBusy) return;
    const picked = articleResult.candidates.filter((item) => selectedArticleWords.has(item.word));
    if (picked.length === 0) {
      setImportError("请先勾选要加入单词本的生词");
      return;
    }
    setImportBusy(true);
    setImportError(null);
    try {
      const targetCourseId = await resolveVocabCourseId();
      if (!targetCourseId) {
        setImportError(`无法创建或找到独立课程「${VOCAB_COURSE_NAME}」，请稍后重试`);
        return;
      }
      const tagList = articleTag.trim() ? [articleTag.trim()] : ["文章生词"];
      const inputs: CreateFlashcardInput[] = picked.map((candidate) =>
        vocabDraft(articleCandidateToEntry(candidate, tagList), targetCourseId),
      );
      let created = 0;
      let failed = 0;
      setImportProgress({ done: 0, total: inputs.length });
      if (onCreateFlashcards) {
        const result = await onCreateFlashcards(inputs, (done, total) =>
          setImportProgress({ done, total }),
        );
        created = result.created;
        failed = result.failed;
      } else {
        for (let index = 0; index < inputs.length; index += 1) {
          const input = inputs[index];
          try {
            if (await onCreateFlashcard(input)) created += 1;
            else failed += 1;
          } catch {
            failed += 1;
          }
          setImportProgress({ done: index + 1, total: inputs.length });
        }
      }
      setArticleResult(null);
      setSelectedArticleWords(new Set());
      setArticleText("");
      setImportOpen(false);
      setImportNotice({
        ok: failed === 0,
        text:
          failed === 0
            ? `已从文章导入 ${created} 个生词（附原文例句，可交给 Harness 补全释义与近义词对比）`
            : `已导入 ${created} 个生词，${failed} 个写入失败`,
      });
    } catch (error) {
      setImportError(`导入失败：${errorMessage(error)}`);
    } finally {
      setImportBusy(false);
      setImportProgress(null);
    }
  };

  const handleVocabFilePicked = async (file: File | undefined | null) => {
    if (!file || importBusy) return;
    setImportBusy(true);
    setImportPreview(null);
    setImportNotice(null);
    setImportError(null);
    setImportVisibleCount(IMPORT_PREVIEW_SAMPLE);
    setImportFileName(file.name);
    try {
      if (file.size > 8 * 1024 * 1024) {
        setImportError(`词表超过 8 MB，建议拆分成多个文件再导入（单次最多 ${VOCAB_IMPORT_LIMIT} 词）`);
        return;
      }
      const content = await file.text();
      if (!content.trim()) {
        setImportError("文件是空的");
        return;
      }
      const preview = buildVocabPreview({
        content,
        fileName: file.name,
        existingWords: existingVocabKeys,
      });
      if (preview.total === 0) {
        setImportError("没有解析出可用单词，请确认文件是 JSON / CSV / Anki 文本词表");
        return;
      }
      setImportPreview(preview);
    } catch (error) {
      setImportError(`读取词表失败：${errorMessage(error)}`);
    } finally {
      setImportBusy(false);
    }
  };

  // v2.0 Batch 3：开源词表 URL 直链导入 → 安全抓取 → 既有预览去重与批量建卡
  const handleVocabUrlFetch = async () => {
    if (importBusy) return;
    setImportError(null);
    setImportNotice(null);
    setImportPreview(null);
    setImportVisibleCount(IMPORT_PREVIEW_SAMPLE);
    const raw = importUrl.trim();
    if (!/^https?:\/\//i.test(raw)) {
      setImportError("请输入 http:// 或 https:// 开头的开源词表直链");
      return;
    }
    let normalizedUrl = "";
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("unsupported protocol");
      }
      normalizedUrl = parsed.toString();
    } catch {
      setImportError("请输入有效的 http / https 词表直链");
      return;
    }
    setImportBusy(true);
    setImportFileName("");
    try {
      const content = await api.fetchTimetableUrl(normalizedUrl);
      if (!content || !content.trim()) {
        setImportError("直链返回内容为空，请确认地址指向可公开访问的词表文件");
        return;
      }
      let fileName = "url-vocab";
      try {
        const rawName = normalizedUrl.split("/").pop()?.split("?")[0] ?? "";
        fileName = rawName ? decodeURIComponent(rawName) : fileName;
      } catch {
        fileName = "url-vocab";
      }
      setImportFileName(fileName);
      const preview = buildVocabPreview({
        content,
        fileName,
        existingWords: existingVocabKeys,
      });
      if (preview.total === 0) {
        setImportError("没有解析出可用单词，请确认直链是 JSON / CSV / TSV / Anki 文本词表");
        return;
      }
      setImportPreview(preview);
    } catch (error) {
      setImportError(`拉取词表失败：${errorMessage(error)}`);
    } finally {
      setImportBusy(false);
    }
  };

  const handleConfirmVocabImport = async () => {
    if (!importPreview || importBusy) return;
    const accepted = importPreview.accepted;
    if (accepted.length === 0) {
      setImportError("这一批没有可导入的新单词");
      return;
    }
    const skipped = importPreview.duplicateCount;
    const invalid = importPreview.invalidCount;
    setImportBusy(true);
    setImportError(null);
    try {
      const targetCourseId = await resolveVocabCourseId();
      if (!targetCourseId) {
        setImportError(`无法创建或找到独立课程「${VOCAB_COURSE_NAME}」，请稍后重试`);
        return;
      }
      const inputs: CreateFlashcardInput[] = accepted.map((entry) =>
        vocabDraft(entry, targetCourseId, importBookTag),
      );
      let created = 0;
      let failed = 0;
      setImportProgress({ done: 0, total: inputs.length });
      if (onCreateFlashcards) {
        const result = await onCreateFlashcards(inputs, (done, total) =>
          setImportProgress({ done, total }),
        );
        created = result.created;
        failed = result.failed;
      } else {
        // 没有批量入口时退回逐条调用既有创建 API。
        for (let index = 0; index < inputs.length; index += 1) {
          const input = inputs[index];
          try {
            if (await onCreateFlashcard(input)) created += 1;
            else failed += 1;
          } catch {
            failed += 1;
          }
          setImportProgress({ done: index + 1, total: inputs.length });
        }
      }
      const skippedText = [
        skipped > 0 ? `跳过重复 ${skipped}` : "",
        invalid > 0 ? `无效 ${invalid}` : "",
      ]
        .filter(Boolean)
        .join("，");
      setImportPreview(null);
      setImportOpen(false);
      setImportFileName("");
      setImportBookTag("");
      setImportNotice({
        ok: failed === 0,
        text:
          failed === 0
            ? `已导入 ${created} 个单词${skippedText ? `（${skippedText}）` : ""}`
            : `已导入 ${created} 个单词，${failed} 个写入失败，可重试剩余部分`,
      });
    } catch (error) {
      setImportError(`导入失败：${errorMessage(error)}`);
    } finally {
      setImportBusy(false);
      setImportProgress(null);
    }
  };

  const handleReview = async (card: Flashcard, rating: ReviewFlashcardInput["rating"]) => {
    if (reviewingId) return;
    setReviewingId(card.id);
    setReviewError(null);
    try {
      const ok = await onReviewFlashcard({ id: card.id, rating });
      if (ok) {
        setFlippedIds((current) => {
          const next = new Set(current);
          next.delete(card.id);
          return next;
        });
      } else {
        setReviewError("复习保存失败，请稍后重试");
      }
    } catch (error) {
      setReviewError(`复习保存失败：${errorMessage(error)}`);
    } finally {
      setReviewingId(null);
    }
  };

  // 练习台评分：与列表评分共用 FSRS + 撤销栈，但返回布尔值让练习台知道是否推进下一词。
  const handlePracticeRate = async (
    card: Flashcard,
    rating: 1 | 2 | 3 | 4,
  ): Promise<boolean> => {
    if (reviewingId) return false;
    setReviewError(null);
    setReviewingId(card.id);
    try {
      const ok = await onReviewFlashcard({ id: card.id, rating });
      if (!ok) setReviewError("复习保存失败，请稍后重试");
      return ok;
    } catch (error) {
      setReviewError(`复习保存失败：${errorMessage(error)}`);
      return false;
    } finally {
      setReviewingId(null);
    }
  };

  const currentStudyCard =
    studyMode && studyIndex < studyQueueIds.length
      ? cards.find((c) => c.id === studyQueueIds[studyIndex]) ?? null
      : null;
  const currentStudyVocab = currentStudyCard
    ? vocabEntryById.get(currentStudyCard.id) ?? null
    : null;
  const studySpeakFront = currentStudyVocab
    ? currentStudyVocab.word
    : currentStudyCard?.frontMd ?? "";
  const studySpeakBack = currentStudyVocab
    ? [currentStudyVocab.meanings.join("；"), currentStudyVocab.example]
        .filter(Boolean)
        .join("。")
    : currentStudyCard?.backMd ?? "";

  const startStudySession = () => {
    const dueCards = cards.filter(isDue);
    // 单词本按「今日队列」开背：队列长度由每日词量目标截断；目标已达标时退回剩余到期词，方便多背。
    const pool = isVocabTrack
      ? vocabToday.queue.length > 0
        ? vocabToday.queue
        : dueCards
      : dueCards.length > 0
        ? dueCards
        : cards;
    if (pool.length === 0) return;
    setStudyQueueIds(pool.map((c) => c.id));
    setStudyIndex(0);
    setStudyFlipped(false);
    setStudyDoneCount(0);
    setStudyHistory([]);
    setStudyMode(true);
    setFormOpen(false);
  };

  // Home "今日" bar → one tap lands here after the due-only / all-courses list
  // has loaded; start the immersive queue once (an existing session is kept).
  const handledStudyRequestRef = useRef(0);
  useEffect(() => {
    if (studyRequest <= 0 || studyRequest === handledStudyRequestRef.current) return;
    if (loading) return;
    handledStudyRequestRef.current = studyRequest;
    if (studyMode) return;
    startStudySession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studyRequest, loading, studyMode, flashcards, allCards]);

  // NF-060: the home "去新建闪卡" CTA lands here with the create form already
  // expanded and scrolled into view, so one tap is enough to start typing.
  const handledCreateRequestRef = useRef(0);
  useEffect(() => {
    if (createRequest <= 0 || createRequest === handledCreateRequestRef.current) return;
    if (courses.length === 0) return;
    handledCreateRequestRef.current = createRequest;
    setStudyMode(false);
    setFormOpen(true);
    onSubmitCreateRequestHandled?.();
    const timer = window.setTimeout(() => {
      document
        .getElementById("create-flashcard-form")
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [createRequest, courses.length, onSubmitCreateRequestHandled]);

  // NF-060: a brand-new library (0 cards anywhere) opens the form right away
  // instead of showing a "没有到期卡片" empty state that misreads the situation.
  const autoCreateConsumedRef = useRef(false);
  useEffect(() => {
    if (autoCreateConsumedRef.current) return;
    if (loading || totalCardCount !== 0) return;
    if (courses.length === 0 && !isVocabTrack) return;
    autoCreateConsumedRef.current = true;
    setFormOpen(true);
  }, [loading, courses.length, totalCardCount, isVocabTrack]);

  const handleStudyReview = async (card: Flashcard, rating: 1 | 2 | 3 | 4) => {
    if (reviewingId || undoingReview) return;
    setReviewError(null);
    setReviewingId(card.id);
    const snapshot: UndoFlashcardReviewInput = {
      id: card.id,
      state: card.state,
      due: card.due ?? null,
      stability: card.stability,
      difficulty: card.difficulty,
      reps: card.reps,
      lapses: card.lapses,
      lastReview: card.lastReview ?? null,
    };
    const prevIndex = studyIndex;
    try {
      const ok = await onReviewFlashcard({ id: card.id, rating });
      if (ok) {
        setStudyHistory((prev) => [...prev, { snapshot, index: prevIndex }]);
        setStudyDoneCount((c) => c + 1);
        setStudyFlipped(false);
        setStudyIndex((idx) => idx + 1);
      } else {
        setReviewError("复习保存失败，请稍后重试");
      }
    } catch (error) {
      setReviewError(`复习保存失败：${errorMessage(error)}`);
    } finally {
      setReviewingId(null);
    }
  };

  const handleStudyUndo = async () => {
    if (!onUndoReview || studyHistory.length === 0 || undoingReview || reviewingId) return;
    const last = studyHistory[studyHistory.length - 1];
    setUndoingReview(true);
    setReviewError(null);
    try {
      const ok = await onUndoReview(last.snapshot);
      if (ok) {
        setStudyHistory((prev) => prev.slice(0, -1));
        setStudyDoneCount((c) => Math.max(0, c - 1));
        setStudyIndex(last.index);
        setStudyFlipped(false);
      }
    } finally {
      setUndoingReview(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (event.code === "Space" && (tag === "BUTTON" || tag === "A")) return;
      if (reviewingId || deletingId || undoingReview) return;

      if (studyMode) {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
          event.preventDefault();
          void handleStudyUndo();
          return;
        }
        if (event.key === "ArrowLeft" && studyHistory.length > 0 && !studyFlipped) {
          event.preventDefault();
          void handleStudyUndo();
          return;
        }
        if (!currentStudyCard) return;
        if (event.code === "Space") {
          event.preventDefault();
          setStudyFlipped((v) => !v);
        } else if (studyFlipped && ["1", "2", "3", "4"].includes(event.key)) {
          event.preventDefault();
          void handleStudyReview(currentStudyCard, Number(event.key) as 1 | 2 | 3 | 4);
        } else if (event.key === "Escape") {
          setStudyMode(false);
        }
        return;
      }

      if (cards.length === 0) return;
      // 单词本轨道的 Space / 1·2·3 由练习台（WordbookPanel）接管，这里不再翻卡片，避免一次按键双触发。
      if (isVocabTrack) return;
      if (event.code === "Space") {
        const firstUnflipped = cards.find((c) => !flippedIds.has(c.id)) ?? cards[0];
        if (firstUnflipped) {
          event.preventDefault();
          toggleFlip(firstUnflipped.id);
        }
      } else if (["1", "2", "3", "4"].includes(event.key)) {
        const firstFlipped = cards.find((c) => flippedIds.has(c.id));
        if (firstFlipped) {
          event.preventDefault();
          void handleReview(firstFlipped, Number(event.key) as 1 | 2 | 3 | 4);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cards, flippedIds, reviewingId, deletingId, undoingReview, studyMode, currentStudyCard, studyFlipped, studyHistory, isVocabTrack]);

  const handleDelete = async (card: Flashcard) => {
    if (deletingId) return;
    setDeletingId(card.id);
    try {
      const ok = await onDeleteFlashcard(card);
      if (ok) {
        setConfirmingId(null);
        setFlippedIds((current) => {
          const next = new Set(current);
          next.delete(card.id);
          return next;
        });
      }
    } catch (error) {
      console.error("Failed to delete flashcard:", error);
    } finally {
      setDeletingId(null);
    }
  };

  // v1.1.1: clicking the same trash button twice within 2 s deletes directly.
  const { confirmingId, setConfirmingId, requestDelete } = useDoubleConfirmDelete((id) => {
    const card = cards.find((item) => item.id === id) ?? flashcards.find((item) => item.id === id);
    if (card) void handleDelete(card);
  });

  return (
    <section className="card p-4 sm:p-5" aria-labelledby="flashcards-heading">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ocean-500/10 text-ocean-600">
            <LayersIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2
                id="flashcards-heading"
                className="font-display text-lg font-bold leading-tight text-ink-900"
              >
                {forceVocabTrack ? "单词本" : "闪卡工作区"}
              </h2>
              <span className="chip border-ink-900/10 bg-paper-50/70 text-ink-500">
                {isVocabTrack ? VOCAB_COURSE_NAME : selectedCourse ? selectedCourse.name : "全部课程"} ·{" "}
                {cards.length} {isVocabTrack ? "词" : "张"}
              </span>
            </div>
            <p className="mt-0.5 hidden text-xs text-ink-400 sm:block">
              翻面回忆后按 1–4 评分，系统将按记忆曲线自动安排下次复习时间
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {cards.length > 0 && (
            <button
              type="button"
              onClick={() => (studyMode ? setStudyMode(false) : startStudySession())}
              className={
                studyMode
                  ? "btn-secondary !px-3 !py-2 text-xs"
                  : "rounded-xl border border-ocean-500/30 bg-ocean-500/10 px-3 py-2 text-xs font-semibold text-ocean-700 transition hover:bg-ocean-500/20"
              }
            >
              {studyMode
                ? "退出沉浸复习"
                : isVocabTrack
                  ? `今日背词 (${vocabToday.queue.length > 0 ? vocabToday.queue.length : dueCount})`
                  : `沉浸复习 (${dueCount > 0 ? dueCount : cards.length})`}
            </button>
          )}
          <button
            type="button"
            data-testid="flashcard-form-toggle"
            onClick={() => setFormOpen((open) => !open)}
            disabled={!isVocabTrack && courses.length === 0}
            title={!isVocabTrack && courses.length === 0 ? "请先创建课程" : undefined}
            aria-expanded={formOpen}
            aria-controls="create-flashcard-form"
            className={
              formOpen
                ? "btn-ghost shrink-0 !px-2.5"
                : "btn-primary shrink-0 !px-3 !py-2 text-xs"
            }
          >
            {formOpen ? <XIcon className="h-4 w-4" /> : <PlusIcon className="h-4 w-4" />}
            <span>
              {formOpen ? "收起" : isVocabTrack ? "新建单词" : "新建闪卡"}
            </span>
          </button>
        </div>
      </div>

      {formOpen && (isVocabTrack || courses.length > 0) && (
        <form
          id="create-flashcard-form"
          onSubmit={handleSubmit}
          className="mt-4 animate-fade-up rounded-2xl border border-ink-900/10 bg-paper-50/65 p-3.5 sm:p-4"
        >
          {!isVocabTrack && !selectedCourseId && (
            <p className="mb-3 rounded-xl border border-amber-500/30 bg-amber-400/10 px-3 py-2 text-meta font-medium text-amber-800">
              当前处于「全部课程」视图，新闪卡将归属到下方所选课程：
              <strong className="ml-1">{courseName(courseId)}</strong>
            </p>
          )}
          <div
            className={
              isVocabTrack || selectedCourseId
                ? "grid gap-3"
                : "grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]"
            }
          >
            {isVocabTrack ? (
              <div className="block">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-ink-500">
                    所属词书 / 标签（可选）
                  </span>
                  <input
                    type="text"
                    data-testid="vocab-book-input"
                    value={vocabBookTag}
                    onChange={(event) => setVocabBookTag(event.target.value)}
                    placeholder="可选，如：考研核心、CET-6"
                    maxLength={32}
                    className="field"
                  />
                </label>
                {vocabBookTags.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-meta text-ink-400">已有词书</span>
                    {vocabBookTags.slice(0, 12).map((tag) => {
                      const active = vocabBookTag.trim() === tag;
                      return (
                        <button
                          key={tag}
                          type="button"
                          data-testid={`vocab-book-chip-${tag}`}
                          aria-pressed={active}
                          onClick={() => setVocabBookTag(active ? "" : tag)}
                          className={`rounded-full border px-2 py-0.5 text-meta font-medium transition ${
                            active
                              ? "border-ocean-500/40 bg-ocean-500/15 text-ocean-700"
                              : "border-ink-900/10 bg-paper-50 text-ink-500 hover:border-ocean-500/30 hover:text-ocean-700"
                          }`}
                        >
                          #{tag}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <>
                {!selectedCourseId && (
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-semibold text-ink-500">归属课程</span>
                    <span className="relative block">
                      <select
                        value={courseId}
                        onChange={(event) => setCourseId(event.target.value)}
                        className="field appearance-none pr-9"
                      >
                        {courses.map((course) => (
                          <option key={course.id} value={course.id}>
                            {course.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDownIcon className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                    </span>
                  </label>
                )}
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-ink-500">来源类型</span>
                  <span className="relative block">
                    <select
                      value={sourceType}
                      onChange={(event) =>
                        setSourceType(event.target.value as FlashcardSourceType)
                      }
                      className="field appearance-none pr-9"
                    >
                      {(Object.keys(SOURCE_TYPE_META) as FlashcardSourceType[]).map((type) => (
                        <option key={type} value={type}>
                          {SOURCE_TYPE_META[type].label}
                        </option>
                      ))}
                    </select>
                    <ChevronDownIcon className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                  </span>
                </label>
              </>
            )}
          </div>

          <label className="mt-3 block">
            <span className="mb-1.5 block text-xs font-semibold text-ink-500">正面 · 问题</span>
            <textarea
              value={frontMd}
              onChange={(event) => {
                setFrontMd(event.target.value);
                if (formError) setFormError(null);
              }}
              rows={3}
              placeholder={
                isVocabTrack
                  ? "例如：ubiquitous"
                  : "例如：泰勒公式在 x=0 处的常见展开式是什么？"
              }
              className="field min-h-[84px] resize-y leading-relaxed"
            />
          </label>

          <label className="mt-3 block">
            <span className="mb-1.5 block text-xs font-semibold text-ink-500">背面 · 答案</span>
            <textarea
              value={backMd}
              onChange={(event) => {
                setBackMd(event.target.value);
                if (formError) setFormError(null);
              }}
              rows={3}
              placeholder={
                isVocabTrack
                  ? "例如：adj. 无处不在的；例句 The custom is ubiquitous in this region."
                  : "支持 Markdown；翻面后显示，用于自测回忆。"
              }
              className="field min-h-[84px] resize-y leading-relaxed"
            />
          </label>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-meta leading-relaxed text-ink-400">
              {formError ? (
                <span className="font-medium text-vermilion-600">{formError}</span>
              ) : (
                "新卡默认为「新卡」状态，复习评分后将由 FSRS 计算下次到期时间。"
              )}
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="btn-primary min-w-[112px] !px-4 !py-2.5 text-xs"
            >
              {submitting ? (
                <LoaderIcon className="h-4 w-4 animate-spin" />
              ) : (
                <PlusIcon className="h-4 w-4" />
              )}
              {submitting ? "保存中…" : isVocabTrack ? "保存单词" : "保存闪卡"}
            </button>
          </div>
        </form>
      )}

      {/* 课程工作区不再有「学科闪卡 / 单词本」轨道切换；只有独立单词本模式才出现词表导入入口 */}
      {isVocabTrack && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            data-testid="vocab-import-open"
            aria-expanded={importOpen}
            onClick={() => {
              setImportOpen((open) => !open);
              if (importOpen) resetImportState();
            }}
            className={importOpen ? "btn-ghost !px-3 !py-1.5 text-xs" : "btn-secondary !px-3 !py-1.5 text-xs"}
          >
            {importOpen ? "收起导入" : "导入词表 / 文章"}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,.jsonl,.csv,.tsv,.txt,application/json,text/csv,text/plain"
            className="hidden"
            data-testid="vocab-import-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              void handleVocabFilePicked(file);
              event.target.value = "";
            }}
          />
          <input
            ref={articleFileInputRef}
            type="file"
            accept=".txt,.md,.markdown,text/plain,text/markdown"
            className="hidden"
            data-testid="vocab-article-file-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              void handleArticleFilePicked(file);
              event.target.value = "";
            }}
          />
        </div>
      )}

      {isVocabTrack && importOpen && (
        <div className="mt-3 animate-fade-up rounded-2xl border border-ink-900/10 bg-paper-50/65 p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="单词本导入方式"
              data-testid="vocab-import-mode"
              className="flex gap-0.5 rounded-xl bg-ink-900/[0.05] p-0.5"
            >
              {(
                [
                  { id: "file", label: "词表文件" },
                  { id: "paste", label: "粘贴单词" },
                  { id: "article", label: "文章提词" },
                  { id: "url", label: "URL 直链" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={importMode === tab.id}
                  data-testid={`vocab-import-tab-${tab.id}`}
                  onClick={() => {
                    setImportMode(tab.id);
                    setImportError(null);
                  }}
                  className={
                    importMode === tab.id
                      ? "rounded-lg bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-800 shadow-sm transition"
                      : "rounded-lg px-2.5 py-1 text-meta font-semibold text-ink-500 transition hover:text-ink-700"
                  }
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {importMode === "file" && (
              <button
                type="button"
                disabled={importBusy}
                onClick={() => importInputRef.current?.click()}
                className="btn-secondary !px-3 !py-2 text-xs"
              >
                {importBusy ? (
                  <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <PlusIcon className="h-3.5 w-3.5" />
                )}
                {importBusy ? "读取中…" : "选择词表文件"}
              </button>
            )}
            {importMode === "article" && (
              <button
                type="button"
                disabled={importBusy}
                onClick={() => articleFileInputRef.current?.click()}
                className="btn-secondary !px-3 !py-2 text-xs"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                读取文章 (.txt/.md)
              </button>
            )}
          </div>

          <p className="mt-2 text-meta leading-relaxed text-ink-400">
            {importMode === "file"
              ? "支持 JSON / CSV / TSV / Anki 文本；本应用不内置任何版权词库，请使用自己提供的开源词表。"
              : importMode === "paste"
                ? "直接粘贴单词清单：每行一个词，或写「word - 释义」「word /音标/ 释义」、CSV / JSON；裸单词会自动标「待补充释义」，后续可交给 Harness 补全并生成近义词对比。"
                : importMode === "url"
                  ? "从开源词表直链（仅 http/https）拉取并在本地解析：支持 JSON / CSV / TSV / Anki 文本；预览去重后一键批量建卡，本应用不内置任何版权词库。"
                  : langProfile.vocabPasteHint}
          </p>

          {importMode !== "article" && (
            <div className="mt-2.5 rounded-xl border border-ink-900/10 bg-paper-50/70 px-3 py-2">
              <label className="flex flex-wrap items-center gap-2 text-meta text-ink-500">
                <span className="shrink-0 font-semibold text-ink-600">词书 / 标签</span>
                <input
                  type="text"
                  data-testid="vocab-import-book-tag"
                  value={importBookTag}
                  onChange={(event) => setImportBookTag(event.target.value)}
                  placeholder="可选，如：考研核心、CET-6（本批全部单词自动打上）"
                  maxLength={32}
                  className="min-h-[30px] min-w-0 flex-1 rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                />
              </label>
              {vocabBookTags.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-meta text-ink-400">已有词书</span>
                  {vocabBookTags.slice(0, 8).map((tag) => {
                    const active = importBookTag.trim() === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        data-testid={`vocab-import-book-chip-${tag}`}
                        aria-pressed={active}
                        onClick={() => setImportBookTag(active ? "" : tag)}
                        className={`rounded-full border px-2 py-0.5 text-meta font-medium transition ${
                          active
                            ? "border-ocean-500/40 bg-ocean-500/15 text-ocean-700"
                            : "border-ink-900/10 bg-paper-50 text-ink-500 hover:border-ocean-500/30 hover:text-ocean-700"
                        }`}
                      >
                        #{tag}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {importMode === "url" && (
            <div className="mt-2.5 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="url"
                  data-testid="vocab-url-input"
                  value={importUrl}
                  onChange={(event) => {
                    setImportUrl(event.target.value);
                    if (importError) setImportError(null);
                  }}
                  placeholder="https://example.com/open-words.csv"
                  aria-label="开源词表直链 URL"
                  className="field min-w-[220px] flex-1 !py-2 text-xs"
                />
                <button
                  type="button"
                  data-testid="vocab-url-fetch"
                  disabled={importBusy || !importUrl.trim()}
                  onClick={() => void handleVocabUrlFetch()}
                  className="btn-secondary !px-3 !py-2 text-xs"
                >
                  {importBusy ? "拉取解析中…" : "拉取词表"}
                </button>
              </div>
              <p className="text-meta leading-relaxed text-ink-400">
                格式指引：JSON 支持字符串数组或对象数组；CSV / TSV 每行一条（word, phonetic, meaning 或 word, meaning，也兼容 ECDICT 表头）；也支持 Anki 导出文本。仅支持 http/https 直链，请确保你有权使用该词表。
              </p>
            </div>
          )}

          {importMode === "paste" && (
            <div className="mt-2.5 space-y-2">
              <textarea
                rows={4}
                data-testid="vocab-paste-textarea"
                value={pasteText}
                onChange={(event) => {
                  setPasteText(event.target.value);
                  if (importError) setImportError(null);
                }}
                placeholder={"ubiquitous - 无处不在的\nmeticulous /məˈtɪkjələs/ 一丝不苟的\nresilient"}
                className="field w-full resize-y font-mono text-xs leading-relaxed"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="vocab-paste-parse"
                  disabled={importBusy || !pasteText.trim()}
                  onClick={handleParsePastedVocab}
                  className="btn-secondary !px-3 !py-1.5 text-xs"
                >
                  解析预览
                </button>
              </div>
            </div>
          )}

          {importMode === "article" && (
            <div className="mt-2.5 space-y-2">
              <textarea
                rows={4}
                data-testid="vocab-article-textarea"
                value={articleText}
                onChange={(event) => {
                  setArticleText(event.target.value);
                  if (importError) setImportError(null);
                }}
                placeholder={langProfile.vocabPastePlaceholder}
                className="field w-full resize-y text-xs leading-relaxed"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-meta text-ink-500">
                  <span>文章标签</span>
                  <input
                    value={articleTag}
                    onChange={(event) => setArticleTag(event.target.value)}
                    placeholder="例如：经济学人 / 论文精读"
                    className="min-h-[30px] w-40 rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                  />
                </label>
                <button
                  type="button"
                  data-testid="vocab-article-extract"
                  disabled={importBusy || !articleText.trim()}
                  onClick={() => handleExtractArticleVocab()}
                  className="btn-secondary !px-3 !py-1.5 text-xs"
                >
                  提取生词
                </button>
              </div>

              {articleResult && articleResult.candidates.length > 0 && (
                <div
                  data-testid="vocab-article-preview"
                  className="rounded-xl border border-ink-900/10 bg-paper-50/75 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-ink-600">
                      <strong className="text-ink-800">
                        提取到 {articleResult.candidates.length} 个新词
                      </strong>
                      {articleResult.existingCount > 0
                        ? `（已跳过单词本里已有的 ${articleResult.existingCount} 个）`
                        : ""}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedArticleWords(
                            selectedArticleWords.size === articleResult.candidates.length
                              ? new Set()
                              : new Set(articleResult.candidates.map((item) => item.word)),
                          )
                        }
                        className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600"
                      >
                        {selectedArticleWords.size === articleResult.candidates.length
                          ? "取消全选"
                          : "全选"}
                      </button>
                      <button
                        type="button"
                        data-testid="vocab-article-confirm"
                        disabled={importBusy || selectedArticleWords.size === 0}
                        onClick={() => void handleConfirmArticleImport()}
                        className="rounded-lg border border-ocean-500/35 bg-ocean-500/10 px-2.5 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20 disabled:opacity-60"
                      >
                        {importBusy
                          ? "导入中…"
                          : `确认导入 ${selectedArticleWords.size} 个生词`}
                      </button>
                    </div>
                  </div>
                  <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto pr-1">
                    {articleResult.candidates.map((item) => {
                      const checked = selectedArticleWords.has(item.word);
                      return (
                        <li key={item.word}>
                          <label
                            className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2 py-1.5 transition ${
                              checked
                                ? "border-ocean-500/35 bg-ocean-500/[0.06]"
                                : "border-ink-900/[0.06] bg-paper-50/70"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedArticleWords((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(item.word)) next.delete(item.word);
                                  else next.add(item.word);
                                  return next;
                                })
                              }
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-ocean-600"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5 text-meta font-semibold text-ink-800">
                                <span>{item.word}</span>
                                {item.count > 1 && (
                                  <span className="font-normal text-ink-400">×{item.count}</span>
                                )}
                              </span>
                              <span className="mt-0.5 block line-clamp-2 text-meta text-ink-500">
                                {item.example}
                              </span>
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-900/10 bg-paper-50/70 px-3 py-2 text-meta text-ink-500">
            <span className="flex flex-wrap items-center gap-1.5">
              {importBookTag.trim() ? (
                <>
                  本批词书标签：
                  <strong className="text-ink-800">#{importBookTag.trim()}</strong>
                </>
              ) : (
                "词表导入 · 可选词书标签方便之后按词书筛选"
              )}
            </span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 leading-relaxed text-ink-400">
              <span>单次上限 {VOCAB_IMPORT_LIMIT} 词</span>
              <span>按单词去重（不区分大小写）</span>
            </span>
          </div>

          {importFileName && (
            <p className="mt-2 truncate text-meta text-ink-500">已选择：{importFileName}</p>
          )}

          {importError && (
            <p className="mt-2 rounded-xl border border-vermilion-500/20 bg-vermilion-500/[0.06] px-3 py-2 text-meta font-medium text-vermilion-600">
              {importError}
            </p>
          )}

          {importBusy && importProgress && (
            <p
              data-testid="vocab-import-progress"
              className="mt-2 flex items-center gap-1.5 text-meta font-medium text-ocean-700"
            >
              <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
              正在导入 {importProgress.done} / {importProgress.total}{" "}
              {importMode === "article" ? "个生词" : "词"}…
            </p>
          )}

          {importNotice && (
            <p
              className={`mt-2 rounded-xl border px-3 py-2 text-meta ${
                importNotice.ok
                  ? "border-emerald-600/25 bg-emerald-600/[0.06] text-emerald-800"
                  : "border-vermilion-500/30 bg-vermilion-500/[0.07] text-vermilion-700"
              }`}
            >
              {importNotice.text}
            </p>
          )}

          {importPreview && (
            <div className="mt-3 rounded-xl border border-ink-900/10 bg-paper-50/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-ink-600">
                  <strong className="text-ink-800">{describeVocabFormat(importPreview.format)}导入预览</strong>
                  （{describeVocabPreview(importPreview)}）
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleConfirmVocabImport()}
                    disabled={importBusy || importPreview.newCount === 0}
                    data-testid="vocab-import-confirm"
                    className="rounded-lg border border-ocean-500/35 bg-ocean-500/10 px-2.5 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20 disabled:opacity-60"
                  >
                    {importBusy ? "导入中…" : `确认导入 ${importPreview.newCount} 个单词`}
                  </button>
                  <button
                    type="button"
                    onClick={() => resetImportState()}
                    disabled={importBusy}
                    className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600"
                  >
                    取消
                  </button>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5 text-meta">
                <span className="chip border-emerald-600/25 bg-emerald-600/10 text-emerald-700">
                  新增 {importPreview.newCount}
                </span>
                <span className="chip border-amber-500/30 bg-amber-400/15 text-amber-800">
                  重复 {importPreview.duplicateCount}
                </span>
                <span className="chip border-vermilion-500/25 bg-vermilion-500/10 text-vermilion-700">
                  无效 {importPreview.invalidCount}
                </span>
              </div>

              {importPreview.truncated && (
                <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-400/10 px-2.5 py-1.5 text-meta text-amber-800">
                  文件词条超过单次上限，本次只处理前 {VOCAB_IMPORT_LIMIT} 条。
                </p>
              )}

              <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto pr-1">
                {importPreview.rows.slice(0, importVisibleCount).map((row, index) => {
                    const meta = VOCAB_STATUS_META[row.status] ?? VOCAB_STATUS_META.new;
                    return (
                      <li
                        key={`${row.source}-${row.word}-${index}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-ink-900/[0.06] bg-paper-50/70 px-2 py-1.5"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-meta font-semibold text-ink-700">
                            {row.word || "（空）"}
                            {row.phonetic ? (
                              <span className="ml-1.5 font-normal text-ink-400">{row.phonetic}</span>
                            ) : null}
                          </div>
                          <div className="truncate text-meta text-ink-400">
                            {row.meaning || "（无释义）"}
                            {row.detail ? ` · ${row.detail}` : ""}
                          </div>
                        </div>
                        <span className={`chip shrink-0 border text-meta ${meta.className}`}>
                          {meta.label}
                        </span>
                      </li>
                    );
                  })}
              </ul>

              {importPreview.rows.length > IMPORT_PREVIEW_SAMPLE && (
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-meta text-ink-400">
                    已展示 {Math.min(importVisibleCount, importPreview.rows.length)} /{" "}
                    {importPreview.rows.length} 条样本
                    {importPreview.rows.length > IMPORT_PREVIEW_MAX
                      ? `（最多展示前 ${IMPORT_PREVIEW_MAX} 条，导入仍按全部 ${importPreview.rows.length} 条执行）`
                      : ""}
                  </span>
                  {importVisibleCount < Math.min(importPreview.rows.length, IMPORT_PREVIEW_MAX) && (
                    <button
                      type="button"
                      data-testid="vocab-import-more"
                      onClick={() =>
                        setImportVisibleCount((count) =>
                          Math.min(
                            Math.min(importPreview.rows.length, IMPORT_PREVIEW_MAX),
                            count + IMPORT_PREVIEW_STEP,
                          ),
                        )
                      }
                      className="text-meta font-semibold text-ocean-700 hover:underline"
                    >
                      显示更多（+
                      {Math.min(
                        IMPORT_PREVIEW_STEP,
                        Math.min(importPreview.rows.length, IMPORT_PREVIEW_MAX) - importVisibleCount,
                      )}
                      ）
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        {isVocabTrack ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5" data-testid="vocab-today">
            <p className="flex items-center gap-1.5 text-meta leading-relaxed text-ink-400">
              <ClockIcon className="h-3.5 w-3.5" />
              今日 <span className="font-semibold text-ink-700">{vocabToday.reviewedToday}</span>
              <span className="text-ink-400">/ {vocabToday.todayPlan} 词</span>
              {vocabToday.todayPlan > 0 && vocabToday.remaining === 0 && (
                <span className="font-semibold text-emerald-700">已达标</span>
              )}
            </p>
            <span
              className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-ink-900/[0.07]"
              role="progressbar"
              aria-valuenow={vocabToday.progress}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="今日单词进度"
            >
              <span
                className="block h-full rounded-full bg-emerald-600 transition-all duration-300"
                style={{ width: `${vocabToday.progress}%` }}
              />
            </span>
            <span className="text-meta text-ink-400">
              待复习 <span className="font-semibold text-ink-700">{vocabToday.due}</span> · 新词{" "}
              <span className="font-semibold text-ink-700">{vocabToday.newWords}</span>
            </span>
            <span
              className="flex items-center gap-1 text-meta text-ink-400"
              data-testid="vocab-daily-goal"
            >
              每日目标
              <button
                type="button"
                aria-label="减少每日词量目标"
                disabled={vocabGoal <= MIN_VOCAB_DAILY_GOAL}
                onClick={() => changeVocabGoal(-5)}
                className="grid h-6 w-6 place-items-center rounded-md border border-ink-900/10 bg-paper-50 text-sm font-semibold text-ink-600 transition hover:bg-ink-900/[0.04] disabled:opacity-40"
              >
                −
              </button>
              <span className="min-w-[2rem] text-center font-semibold text-ink-700">{vocabGoal}</span>
              <button
                type="button"
                aria-label="增加每日词量目标"
                disabled={vocabGoal >= MAX_VOCAB_DAILY_GOAL}
                onClick={() => changeVocabGoal(5)}
                className="grid h-6 w-6 place-items-center rounded-md border border-ink-900/10 bg-paper-50 text-sm font-semibold text-ink-600 transition hover:bg-ink-900/[0.04] disabled:opacity-40"
              >
                ＋
              </button>
            </span>
          </div>
        ) : (
          <p className="flex items-center gap-1.5 text-meta leading-relaxed text-ink-400">
            <ClockIcon className="h-3.5 w-3.5" />
            当前范围待复习 <span className="font-semibold text-ink-700">{dueCount}</span> 张
          </p>
        )}
        <button
          type="button"
          onClick={() => onToggleDueOnly(!dueOnly)}
          aria-pressed={dueOnly}
          className={
            dueOnly
              ? "inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-ink-800 bg-ink-800 px-3 py-1.5 text-xs font-semibold text-paper-50 transition hover:bg-ink-700"
              : "btn-secondary !px-3 !py-1.5 text-xs"
          }
        >
          {dueOnly && <CheckIcon className="h-3.5 w-3.5" />}
          {dueOnly ? "仅看到期：开" : "仅看到期"}
        </button>
        {onOpenHarness && (
          <button
            type="button"
            data-testid="flashcards-open-harness"
            onClick={onOpenHarness}
            title="勾选闪卡发给电脑上的 Harness（WorkBuddy / DeepSeek Harness）补充背面、整理成体系"
            className="btn-secondary !px-3 !py-1.5 text-xs"
          >
            交给 Harness
          </button>
        )}
      </div>

      {/* NF-033：薄弱标签 Top3 —— 闪卡页直接给出「先补哪一块知识」，点 chip 只看该标签 */}
      {!isVocabTrack && weakTags.length > 0 && (
        <div
          data-testid="flashcards-weak-tags"
          className="mt-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-ink-900/[0.08] bg-paper-50/60 px-3 py-2"
        >
          <span className="flex items-center gap-1 text-meta font-semibold text-ink-500">
            <LayersIcon className="h-3.5 w-3.5" />
            薄弱标签 Top{weakTags.length}
          </span>
          {weakTags.map((item, index) => {
            const active = weakTagFilter === item.tag;
            return (
              <button
                key={item.tag}
                type="button"
                data-testid={`flashcards-weak-tag-${index + 1}`}
                aria-pressed={active}
                title={`${item.cardCount} 张卡，其中 ${item.overdueCount} 张已逾期`}
                onClick={() => setWeakTagFilter(active ? "" : item.tag)}
                className={`inline-flex min-h-[28px] items-center gap-1 rounded-full border px-2 py-0.5 text-meta font-medium transition ${
                  active
                    ? "border-vermilion-500/40 bg-vermilion-500/12 text-vermilion-600"
                    : "border-ink-900/10 bg-paper-50 text-ink-500 hover:border-vermilion-500/30 hover:text-vermilion-600"
                }`}
              >
                #{item.tag}
                <span className="text-ink-400">{item.cardCount} 张</span>
                {item.overdueCount > 0 && (
                  <span className="text-vermilion-600">逾期 {item.overdueCount}</span>
                )}
              </button>
            );
          })}
          {weakTagFilter ? (
            <button
              type="button"
              data-testid="flashcards-weak-tag-clear"
              onClick={() => setWeakTagFilter("")}
              className="btn-secondary !min-h-[28px] !px-2 !py-0.5 text-meta"
            >
              <XIcon className="h-3 w-3" />
              只看全部
            </button>
          ) : (
            <span className="text-meta text-ink-400">点标签只看这一块</span>
          )}
        </div>
      )}

      {reviewError && (
        <p className="mt-2 rounded-xl border border-vermilion-500/20 bg-vermilion-500/[0.06] px-3 py-2 text-meta font-medium text-vermilion-600">
          {reviewError}
        </p>
      )}

      {/* v1.2 单词本练习台：速刷 / 例句挖空 / 拼写默写，三种模式共用同一套 FSRS 评分 */}
      {isVocabTrack && !studyMode && cards.length > 0 && (
        isVocabWorkbench ? (
          <div
            data-testid="wordbook-workbench"
            className="mt-3 grid grid-cols-[minmax(0,1fr)_20rem] items-start gap-4 xl:grid-cols-[minmax(0,1fr)_21rem]"
          >
            <div data-testid="wordbook-main" className="min-w-0">
              <WordbookPanel
                cards={cards}
                busy={Boolean(reviewingId)}
                dueOnly={dueOnly}
                courseName={courseName}
                showCourse={false}
                onRate={handlePracticeRate}
                onOpenDocPage={onOpenDocPage}
                jumpRequest={wordJump}
              />
            </div>
            <aside
              data-testid="wordbook-side"
              aria-label="单词本进度与词单速览"
              className="min-w-0 space-y-2.5 rounded-2xl border border-ink-900/10 bg-paper-50/70 p-3 lg:sticky lg:top-2 lg:max-h-[calc(100dvh-10rem)] lg:overflow-y-auto"
            >
              <div
                data-testid="wordbook-side-progress"
                className="rounded-xl border border-ink-900/10 bg-paper-50 p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-ink-800">今日背词进度</p>
                  <span className="text-meta font-semibold text-ink-700">
                    {vocabToday.reviewedToday} / {vocabToday.todayPlan} 词
                    {vocabToday.todayPlan > 0 && vocabToday.remaining === 0 && (
                      <span className="ml-1 text-emerald-700">已达标</span>
                    )}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-ink-900/[0.07]">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                    style={{ width: `${vocabToday.progress}%` }}
                  />
                </div>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  <div className="rounded-lg border border-amber-500/25 bg-amber-400/10 px-2 py-1.5">
                    <p className="text-meta text-ink-500">待复习</p>
                    <p className="font-display text-base font-bold text-amber-800">{vocabToday.due}</p>
                  </div>
                  <div className="rounded-lg border border-ocean-500/25 bg-ocean-500/[0.06] px-2 py-1.5">
                    <p className="text-meta text-ink-500">新词</p>
                    <p className="font-display text-base font-bold text-ocean-800">{vocabToday.newWords}</p>
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 text-meta text-ink-500">
                  <span>每日目标</span>
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="减少每日词量目标（侧栏）"
                      disabled={vocabGoal <= MIN_VOCAB_DAILY_GOAL}
                      onClick={() => changeVocabGoal(-5)}
                      className="grid h-6 w-6 place-items-center rounded-md border border-ink-900/10 bg-paper-50 text-sm font-semibold text-ink-600 transition hover:bg-ink-900/[0.04] disabled:opacity-40"
                    >
                      −
                    </button>
                    <span className="min-w-[2rem] text-center font-semibold text-ink-700">{vocabGoal}</span>
                    <button
                      type="button"
                      aria-label="增加每日词量目标（侧栏）"
                      disabled={vocabGoal >= MAX_VOCAB_DAILY_GOAL}
                      onClick={() => changeVocabGoal(5)}
                      className="grid h-6 w-6 place-items-center rounded-md border border-ink-900/10 bg-paper-50 text-sm font-semibold text-ink-600 transition hover:bg-ink-900/[0.04] disabled:opacity-40"
                    >
                      ＋
                    </button>
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-ink-800">词单速览</p>
                  <span className="text-meta text-ink-400">
                    {visibleCards.length} / {cards.length} 词
                  </span>
                </div>
                <div className="mt-1.5 space-y-1.5">
                  <div className="relative">
                    <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
                    <input
                      type="search"
                      value={vocabQuery}
                      onChange={(event) => setVocabQuery(event.target.value)}
                      placeholder="搜索单词、释义或标签…"
                      aria-label="搜索单词本"
                      data-testid="vocab-search-input"
                      className="field !py-1.5 !pl-8 !pr-7 text-xs"
                    />
                    {vocabQuery && (
                      <button
                        type="button"
                        aria-label="清空搜索"
                        onClick={() => setVocabQuery("")}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-400 transition hover:bg-ink-900/[0.06] hover:text-ink-700"
                      >
                        <XIcon className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {vocabBookOptions.length > 0 && (
                    <select
                      data-testid="vocab-book-filter"
                      aria-label="按词书筛选"
                      value={vocabBookFilter}
                      onChange={(event) => setVocabBookFilter(event.target.value)}
                      className="field !py-1.5 text-xs"
                    >
                      <option value="">全部词书（{cards.length}）</option>
                      {vocabBookOptions.map(({ tag, count }) => (
                        <option key={tag} value={tag}>
                          {tag}（{count}）
                        </option>
                      ))}
                    </select>
                  )}
                  {(vocabQuery.trim() || vocabBookFilter) && (
                    <p className="text-meta text-ink-500" data-testid="vocab-search-count">
                      {vocabBookFilter ? `${vocabBookFilter} · ` : ""}命中 {visibleCards.length} / {cards.length} 词
                    </p>
                  )}
                </div>
              </div>

              <div data-testid="wordbook-quick-list" className="space-y-1">
                {visibleCards.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-ink-900/15 px-2.5 py-3 text-center text-meta text-ink-400">
                    没有匹配「{vocabQuery.trim()}」的单词
                  </p>
                ) : (
                  visibleCards.slice(0, 40).map((card) => {
                    const entry = vocabEntryById.get(card.id) ?? null;
                    const due = dueBadge(card);
                    return (
                      <button
                        key={card.id}
                        type="button"
                        data-testid={`wordbook-quick-item-${card.id}`}
                        onClick={() => setWordJump({ cardId: card.id, nonce: Date.now() })}
                        className="block w-full rounded-lg border border-ink-900/[0.08] bg-paper-50 px-2.5 py-1.5 text-left transition hover:border-ocean-500/35 hover:bg-ocean-500/[0.05]"
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-xs font-bold text-ink-800">
                            {entry?.word || card.frontMd}
                          </span>
                          <span className={`chip shrink-0 !px-1.5 !py-0 text-meta ${due.pill}`}>
                            {due.label}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-meta text-ink-500">
                          {(entry?.meanings ?? []).join("；") || card.backMd}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
              {visibleCards.length > 40 && (
                <p className="text-meta text-ink-400">
                  还有 {visibleCards.length - 40} 词，输入关键词继续筛选。
                </p>
              )}
            </aside>
          </div>
        ) : (
          <div className="mt-3">
            <WordbookPanel
              cards={cards}
              busy={Boolean(reviewingId)}
              dueOnly={dueOnly}
              courseName={courseName}
              showCourse={false}
              onRate={handlePracticeRate}
              onOpenDocPage={onOpenDocPage}
            />
          </div>
        )
      )}

      <div className="mt-4">
        {studyMode ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="沉浸复习"
            className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-paper-100/95 p-4 backdrop-blur-md sm:p-8"
          >
            <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-2 pb-4">
              <span className="font-display text-sm font-bold text-ink-900">
                {isVocabTrack ? "今日背词" : "沉浸复习模式"}
              </span>
              <button
                type="button"
                onClick={() => setStudyMode(false)}
                className="btn-secondary !px-3.5 !py-2 text-xs"
              >
                退出沉浸复习
              </button>
            </div>
            <div className="my-auto w-full">
          {currentStudyCard ? (
            <div className="mx-auto max-w-2xl space-y-4 rounded-3xl border border-ink-900/15 bg-paper-50/85 p-5 shadow-card sm:p-7">
              <div className="flex items-center justify-between gap-2 text-xs text-ink-500">
                <span className="font-semibold text-ink-800">
                  {isVocabTrack ? "今日背词" : "沉浸复习"} · 第{" "}
                  {Math.min(studyIndex + 1, studyQueueIds.length)} / {studyQueueIds.length}{" "}
                  {isVocabTrack ? "词" : "张"}
                </span>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <SpeakButton text={studySpeakFront} label="朗读正面" />
                  {studyFlipped && studySpeakBack.trim() && (
                    <SpeakButton text={studySpeakBack} label="朗读答案" />
                  )}
                  {onUndoReview && studyHistory.length > 0 && (
                    <button
                      type="button"
                      disabled={undoingReview || Boolean(reviewingId)}
                      onClick={() => void handleStudyUndo()}
                      title="撤销上一张评分 (Ctrl+Z)"
                      className="rounded-lg border border-ink-900/12 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-600 transition hover:bg-ink-900/[0.04] disabled:opacity-50"
                    >
                      {undoingReview ? "撤销中…" : "↶ 上一张/撤销"}
                    </button>
                  )}
                  {!isVocabTrack && (
                    <span className="chip border-ink-900/10 bg-paper-50 text-ink-600">
                      {courseName(currentStudyCard.courseId)}
                    </span>
                  )}
                </div>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-900/[0.07]">
                <div
                  className="h-full rounded-full bg-ocean-600 transition-all duration-300"
                  style={{
                    width: `${Math.round((studyIndex / Math.max(1, studyQueueIds.length)) * 100)}%`,
                  }}
                />
              </div>

              <div
                onClick={() => setStudyFlipped((v) => !v)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setStudyFlipped((v) => !v);
                }}
                className="min-h-[200px] cursor-pointer rounded-2xl border border-ink-900/10 bg-paper-50/80 p-5 transition hover:border-ink-900/20"
              >
                <p className="text-meta font-bold uppercase tracking-wider text-ink-400">
                  {currentStudyVocab ? "单词" : "正面 · 问题"}{" "}
                  {studyFlipped ? "" : "（按 Space 或点击翻面）"}
                </p>
                {currentStudyVocab ? (
                  <div className="mt-3">
                    <div className="break-words font-display text-3xl font-bold leading-tight tracking-tight text-ink-900">
                      {currentStudyVocab.word}
                    </div>
                    {(currentStudyVocab.phonetic || currentStudyVocab.partOfSpeech) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-ink-500">
                        {currentStudyVocab.phonetic ? (
                          <span className="font-mono text-ink-600">
                            {currentStudyVocab.phonetic}
                          </span>
                        ) : null}
                        {currentStudyVocab.partOfSpeech ? (
                          <span className="rounded-md bg-ink-900/[0.05] px-1.5 py-0.5 text-meta font-semibold text-ink-500">
                            {currentStudyVocab.partOfSpeech}
                          </span>
                        ) : null}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-3 whitespace-pre-wrap break-words font-display text-lg font-semibold leading-relaxed text-ink-900">
                    <RichText text={currentStudyCard.frontMd} />
                  </div>
                )}

                {studyFlipped && (
                  <div className="mt-5 animate-fade-up border-t border-ink-900/10 pt-4">
                    <p className="text-meta font-bold uppercase tracking-wider text-ink-400">
                      {currentStudyVocab ? "释义 · 语境" : "背面 · 答案"}
                    </p>
                    {currentStudyVocab ? (
                      <div className="mt-2 space-y-2 text-sm leading-relaxed text-ink-700">
                        {currentStudyVocab.meanings.length > 0 ? (
                          <ol className="list-decimal space-y-0.5 pl-5">
                            {currentStudyVocab.meanings.map((meaning, index) => (
                              <li key={index} className="break-words">
                                {meaning}
                              </li>
                            ))}
                          </ol>
                        ) : null}
                        {currentStudyVocab.example ? (
                          <p className="rounded-lg bg-ink-900/[0.035] px-2.5 py-1.5 text-ink-600">
                            {currentStudyVocab.example}
                            {currentStudyVocab.exampleTranslation ? (
                              <span className="mt-0.5 block text-meta text-ink-400">
                                {currentStudyVocab.exampleTranslation}
                              </span>
                            ) : null}
                          </p>
                        ) : null}
                        {currentStudyVocab.roots ? (
                          <p className="text-meta text-ink-400">词根：{currentStudyVocab.roots}</p>
                        ) : null}
                        {currentStudyVocab.source ? (
                          onOpenDocPage ? (
                            <button
                              type="button"
                              data-testid="study-vocab-source-link"
                              onClick={(event) => {
                                event.stopPropagation();
                                setStudyMode(false);
                                onOpenDocPage(
                                  currentStudyVocab.source!.docId,
                                  currentStudyVocab.source!.page ?? undefined,
                                );
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-ocean-500/25 bg-ocean-500/10 px-2 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20"
                            >
                              <BookOpenIcon className="h-3.5 w-3.5" />
                              回到原文
                              {currentStudyVocab.source.page
                                ? ` · 第 ${currentStudyVocab.source.page} 页`
                                : ""}
                            </button>
                          ) : (
                            <p className="text-meta text-ink-400">
                              出处：{vocabDocLink(currentStudyVocab.source)}
                            </p>
                          )
                        ) : null}
                      </div>
                    ) : (
                      <div className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700">
                        <RichText
                          text={currentStudyCard.backMd}
                          onWikilinkClick={onOpenDocPage ? jumpToDocWikilink : undefined}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {!studyFlipped ? (
                <button
                  type="button"
                  onClick={() => setStudyFlipped(true)}
                  className="btn-primary w-full justify-center !py-3 text-sm"
                >
                  显示答案 (Space)
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {RATINGS.map((item) => (
                    <button
                      key={item.rating}
                      type="button"
                      disabled={Boolean(reviewingId)}
                      onClick={() => void handleStudyReview(currentStudyCard, item.rating)}
                      className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2.5 text-xs font-semibold transition active:scale-[0.98] disabled:opacity-50 ${item.className}`}
                    >
                      <span>
                        <span className="mr-1 font-mono opacity-70">{item.rating}</span>
                        {item.label}
                      </span>
                      <span className="mt-0.5 text-meta font-normal opacity-80">
                        {previewFsrsInterval(currentStudyCard, item.rating)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="mx-auto max-w-md rounded-3xl border border-emerald-600/20 bg-emerald-500/[0.06] p-6 text-center">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/15 text-emerald-700">
                <CheckIcon className="h-6 w-6" />
              </span>
              <h3 className="mt-3 font-display text-lg font-bold text-ink-900">
                {isVocabTrack ? "今日队列背完了！" : "本轮复习完成！"}
              </h3>
              <p className="mt-1 text-body text-ink-500">
                {isVocabTrack
                  ? `本次共背完 ${studyDoneCount} 个单词，FSRS 已自动安排下次复习时间。`
                  : `本次共完成 ${studyDoneCount} 张闪卡的记忆巩固，FSRS 已自动安排下次复习时间。`}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {onUndoReview && studyHistory.length > 0 && (
                  <button
                    type="button"
                    disabled={undoingReview}
                    onClick={() => void handleStudyUndo()}
                    className="btn-secondary !px-4 !py-2 text-xs"
                  >
                    {undoingReview ? "撤销中…" : "↶ 撤销最后一张评分"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStudyMode(false)}
                  className="btn-primary !px-5 !py-2 text-xs"
                >
                  {isVocabTrack ? "返回单词本" : "返回闪卡列表"}
                </button>
              </div>
            </div>
          )}
            </div>
          </div>
        ) : (loading || (isVocabTrack && allCardsLoading)) && cards.length === 0 ? (
          <div className="space-y-2.5">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : cards.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-4 py-8 text-center">
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-ink-900/[0.05] text-ink-500">
              <BookOpenIcon className="h-5 w-5" />
            </span>
            <p
              data-testid="flashcards-empty-title"
              className="mt-3 text-sm font-semibold text-ink-800"
            >
              {!isVocabTrack && courses.length === 0
                ? "先创建一门课程"
                : scopeIsEmpty
                  ? isVocabTrack
                    ? "单词本还是空的"
                    : "还没有闪卡"
                  : isVocabTrack
                    ? "当前范围没有到期单词"
                    : "当前范围没有到期卡片"}
            </p>
            <p className="mx-auto mt-1 max-w-sm text-body leading-relaxed text-ink-400">
              {!isVocabTrack && courses.length === 0
                ? "闪卡必须归属于某门课程，请先在左侧创建课程。"
                : scopeIsEmpty
                  ? isVocabTrack
                    ? `导入自己准备的开源词表（JSON / CSV / Anki 文本），或手动新建第一个单词。单词表是独立课程「${VOCAB_COURSE_NAME}」，不会混进线性代数等学科课程。`
                    : vocabAll.length > 0
                      ? `学科闪卡还是空的；已有 ${vocabAll.length} 个单词在独立「${VOCAB_COURSE_NAME}」里，从首页「开始背单词」进入即可背词。`
                      : formOpen
                        ? "在上方表单里填好正面（问题）和背面（答案），保存后第一张闪卡就会出现在这里。"
                        : "正面写问题、背面写答案，保存后翻面自测，系统会按记忆曲线安排复习。"
                  : "所有卡片都已经安排到未来复习，关闭「仅看到期」可查看全部。"}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {!scopeIsEmpty && dueOnly && (
                <button
                  type="button"
                  onClick={() => onToggleDueOnly(false)}
                  className="btn-secondary !px-3.5 !py-2 text-xs"
                >
                  {isVocabTrack ? "查看全部单词" : "查看全部闪卡"}
                </button>
              )}
              {scopeIsEmpty && isVocabTrack && (
                <button
                  type="button"
                  onClick={() => {
                    setImportOpen(true);
                    setImportError(null);
                    setImportNotice(null);
                  }}
                  className="btn-secondary !px-3.5 !py-2 text-xs"
                >
                  导入开源词表
                </button>
              )}
              {(isVocabTrack || courses.length > 0) && !formOpen && (
                <button
                  type="button"
                  onClick={() => setFormOpen(true)}
                  className="btn-primary !px-4 !py-2 text-xs"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  {isVocabTrack ? "新建第一个单词" : "新建第一张闪卡"}
                </button>
              )}
            </div>
          </div>
        ) : isVocabWorkbench ? null : (
          <div
            className={
              isVocabTrack
                ? "space-y-2.5"
                : "grid grid-cols-1 items-start gap-2.5 lg:grid-cols-2"
            }
          >
            {isVocabTrack && cards.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
                  <input
                    type="search"
                    value={vocabQuery}
                    onChange={(event) => setVocabQuery(event.target.value)}
                    placeholder="搜索单词、释义、例句或标签…"
                    aria-label="搜索单词本"
                    data-testid="vocab-search-input"
                    className="field !py-2 !pl-8 !pr-8 text-xs"
                  />
                  {vocabQuery && (
                    <button
                      type="button"
                      aria-label="清空搜索"
                      onClick={() => setVocabQuery("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-400 transition hover:bg-ink-900/[0.06] hover:text-ink-700"
                    >
                      <XIcon className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {vocabBookOptions.length > 0 && (
                  <select
                    data-testid="vocab-book-filter"
                    aria-label="按词书筛选"
                    value={vocabBookFilter}
                    onChange={(event) => setVocabBookFilter(event.target.value)}
                    className="field !w-auto max-w-[11rem] !py-2 text-xs"
                  >
                    <option value="">全部词书（{cards.length}）</option>
                    {vocabBookOptions.map(({ tag, count }) => (
                      <option key={tag} value={tag}>
                        {tag}（{count}）
                      </option>
                    ))}
                  </select>
                )}
                {(vocabQuery.trim() || vocabBookFilter) && (
                  <span
                    className="text-meta text-ink-500"
                    data-testid="vocab-search-count"
                  >
                    {vocabBookFilter ? `${vocabBookFilter} · ` : ""}命中 {visibleCards.length} /{" "}
                    {cards.length} 词
                  </span>
                )}
              </div>
            )}
            {isVocabTrack && (vocabQuery.trim() || vocabBookFilter) && visibleCards.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-ink-900/15 bg-paper-50/45 px-4 py-8 text-center">
                <p className="text-body font-medium text-ink-600">
                  {vocabBookFilter && !vocabQuery.trim()
                    ? `词书「${vocabBookFilter}」下没有可显示的单词`
                    : `没有匹配「${vocabQuery.trim()}」的单词`}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setVocabQuery("");
                    setVocabBookFilter("");
                  }}
                  className="btn-secondary mt-3 !px-3.5 !py-1.5 text-xs"
                >
                  清空筛选
                </button>
              </div>
            ) : null}
            {renderedCards.map((card) => {
              const flipped = flippedIds.has(card.id);
              const reviewing = reviewingId === card.id;
              const confirming = confirmingId === card.id;
              const deleting = deletingId === card.id;
              const typeMeta = SOURCE_TYPE_META[card.sourceType] ?? SOURCE_TYPE_META.manual;
              const stateMeta = STATE_META[card.state] ?? STATE_META[0];
              const due = dueBadge(card);
              // 单词卡只读单词 / 释义 + 例句，避免把「音标 / 来源」这类标签也念出来。
              const vocabEntry = isVocabTrack ? vocabEntryById.get(card.id) ?? null : null;
              const speakFrontText = vocabEntry ? vocabEntry.word : card.frontMd;
              const speakBackText = vocabEntry
                ? [vocabEntry.meanings.join("；"), vocabEntry.example].filter(Boolean).join("。")
                : card.backMd;
              return (
                <article
                  key={card.id}
                  data-card-id={card.id}
                  className={`rounded-2xl border border-ink-900/10 bg-paper-50/70 p-4 transition duration-150 hover:border-ink-900/20 hover:bg-paper-50 hover:shadow-card ${
                    highlightCardId === card.id
                      ? "ring-2 ring-amber-400 ring-offset-2 ring-offset-paper-50"
                      : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {!isVocabTrack && !selectedCourseId && (
                          <span className="chip border-ink-900/10 bg-paper-50/70 text-ink-500">
                            {courseName(card.courseId)}
                          </span>
                        )}
                        <span className={`chip ${due.pill}`} title={due.title}>
                          {due.label}
                        </span>
                        <span
                          className="inline-flex items-center gap-1 text-meta text-ink-400"
                          title={`来源：${typeMeta.label} · 状态：${stateMeta.label}`}
                        >
                          <ClockIcon className="h-3 w-3" />
                          {typeMeta.label} · {stateMeta.label} ·{" "}
                          {card.lastReview
                            ? `上次复习 ${formatRelativeTime(card.lastReview)}`
                            : `创建于 ${formatRelativeTime(card.createdAt)}`}
                        </span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {vocabEntry?.source && onOpenDocPage && (
                        <button
                          type="button"
                          data-testid={`vocab-card-source-${card.id}`}
                          onClick={() =>
                            onOpenDocPage(
                              vocabEntry.source!.docId,
                              vocabEntry.source!.page ?? undefined,
                            )
                          }
                          title={`回到原文${vocabEntry.source.page ? `第 ${vocabEntry.source.page} 页` : ""}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-ocean-500/25 bg-ocean-500/10 px-2 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20"
                        >
                          <BookOpenIcon className="h-3.5 w-3.5" />
                          <span>
                            原文{vocabEntry.source.page ? ` P.${vocabEntry.source.page}` : ""}
                          </span>
                        </button>
                      )}
                      <SpeakButton
                        text={flipped ? speakBackText : speakFrontText}
                        label={flipped ? "朗读答案" : "朗读正面"}
                      />
                      {onUpdateFlashcard && (
                        <button
                          type="button"
                          disabled={deleting || reviewing}
                          onClick={() => {
                            if (editingId === card.id) {
                              setEditingId(null);
                            } else {
                              setEditingId(card.id);
                              setEditFront(card.frontMd);
                              setEditBack(card.backMd);
                            }
                          }}
                          className="rounded-lg border border-ink-900/10 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600 transition hover:bg-ink-900/[0.04]"
                        >
                          {editingId === card.id ? "取消编辑" : "编辑"}
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`删除闪卡 ${previewText(card.frontMd, 24)}`}
                        aria-expanded={confirming}
                        title={confirming ? "2 秒内再点一次直接删除" : "删除闪卡"}
                        disabled={deleting || reviewing}
                        onClick={() => requestDelete(card.id)}
                        className={`icon-btn ${
                          confirming
                            ? "bg-vermilion-500/10 !text-vermilion-600"
                            : "hover:!text-vermilion-600"
                        }`}
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {editingId === card.id && onUpdateFlashcard ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!editFront.trim() || !editBack.trim() || editSaving) return;
                        setEditSaving(true);
                        void onUpdateFlashcard({
                          id: card.id,
                          frontMd: editFront,
                          backMd: editBack,
                        })
                          .then((ok) => {
                            if (ok) setEditingId(null);
                          })
                          .finally(() => setEditSaving(false));
                      }}
                      className="mt-3 space-y-2 rounded-xl border border-ink-900/10 bg-paper-50/80 p-3"
                    >
                      <textarea
                        rows={2}
                        value={editFront}
                        onChange={(e) => setEditFront(e.target.value)}
                        placeholder="正面（问题）"
                        className="field w-full text-xs"
                      />
                      <textarea
                        rows={2}
                        value={editBack}
                        onChange={(e) => setEditBack(e.target.value)}
                        placeholder="背面（答案）"
                        className="field w-full text-xs"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="btn-secondary !px-3 !py-1.5 text-xs"
                        >
                          取消
                        </button>
                        <button
                          type="submit"
                          disabled={editSaving || !editFront.trim() || !editBack.trim()}
                          className="btn-primary !px-3 !py-1.5 text-xs"
                        >
                          {editSaving ? "保存中…" : "保存闪卡"}
                        </button>
                      </div>
                    </form>
                  ) : (
                  <button
                    type="button"
                    onClick={() => handleFlip(card)}
                    disabled={reviewing}
                    aria-expanded={flipped}
                    className="mt-3 block w-full rounded-xl border border-ink-900/[0.08] bg-paper-50/70 px-3.5 py-3 text-left transition duration-150 hover:border-ink-900/20 hover:bg-paper-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span className="flex items-center gap-1.5 text-meta font-bold uppercase tracking-[0.14em] text-ink-400">
                      <LayersIcon className="h-3.5 w-3.5" />
                      {flipped ? "正面 · 问题" : "正面 · 点击翻面查看答案"}
                    </span>
                    <span className="mt-2 block whitespace-pre-wrap break-words font-display text-lead font-semibold leading-relaxed text-ink-900">
                      {card.frontMd.trim() ? <RichText text={card.frontMd} /> : "（暂无问题）"}
                    </span>
                    {flipped ? (
                      <span className="mt-3 block animate-fade-up border-t border-ink-900/[0.08] pt-3">
                        <span className="flex items-center gap-1.5 text-meta font-bold uppercase tracking-[0.14em] text-ink-400">
                          <RefreshIcon className="h-3.5 w-3.5" />
                          背面 · 答案
                        </span>
                        <span className="mt-2 block whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-600">
                          {card.backMd.trim() ? <RichText text={card.backMd} /> : "（暂无答案）"}
                        </span>
                      </span>
                    ) : (
                      <span className="mt-3 inline-flex items-center gap-1 text-meta font-semibold text-ink-500">
                        <RefreshIcon className="h-3.5 w-3.5" />
                        显示答案
                      </span>
                    )}
                  </button>
                  )}

                  {flipped && (
                    <div className="mt-3 animate-fade-up">
                      <p className="text-meta font-semibold text-ink-500">这次回忆得如何？</p>
                      <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                        {RATINGS.map((item) => (
                          <button
                            key={item.rating}
                            type="button"
                            onClick={() => void handleReview(card, item.rating)}
                            disabled={Boolean(reviewingId)}
                            title={`快捷键 ${item.rating}`}
                            className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-semibold transition duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${item.className}`}
                          >
                            {reviewing ? (
                              <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <span className="font-mono text-meta opacity-70">
                                {item.rating}
                              </span>
                            )}
                            {item.label}
                            <span className="ml-0.5 text-meta font-normal opacity-75">
                              ({previewFsrsInterval(card, item.rating)})
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <div className="flex flex-wrap gap-1.5">
                      {card.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md bg-ink-900/[0.045] px-2 py-0.5 text-meta font-medium text-ink-500"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                    <span className="text-meta text-ink-400">
                      复习 {card.reps} 次 · 遗忘 {card.lapses} 次
                    </span>
                  </div>

                  {confirming && (
                    <div className="mt-3 flex animate-fade-up flex-wrap items-center justify-between gap-2 rounded-xl border border-vermilion-500/20 bg-vermilion-500/[0.06] px-3 py-2 text-xs">
                      <span className="leading-relaxed text-ink-600">
                        确认删除这张闪卡？删除后可通过提示栏撤销恢复。
                        <span className="block text-meta text-ink-400">
                          提示：2 秒内再点一次右上角删除按钮可直接删除。
                        </span>
                      </span>
                      <span className="ml-auto flex shrink-0 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmingId(null)}
                          disabled={deleting}
                          className="min-h-[36px] rounded-lg px-3 py-1.5 font-semibold text-ink-500 transition hover:bg-paper-50 disabled:opacity-50"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(card)}
                          disabled={deleting}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-vermilion-500 px-3 py-1.5 font-semibold text-white transition hover:bg-vermilion-600 disabled:opacity-60"
                        >
                          {deleting && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
                          {deleting ? "删除中…" : "确认删除"}
                        </button>
                      </span>
                    </div>
                  )}
                </article>
              );
            })}
            {isVocabTrack && visibleCards.length > renderedCards.length && (
              <div className="flex flex-col items-center gap-1 pt-1" data-testid="vocab-load-more-wrap">
                <button
                  type="button"
                  data-testid="vocab-load-more"
                  onClick={() => setVocabVisibleCount((count) => count + VOCAB_PAGE_SIZE)}
                  className="btn-secondary !px-4 !py-2 text-xs"
                >
                  加载更多（剩余 {visibleCards.length - renderedCards.length} 词）
                </button>
                <span className="text-meta text-ink-400">
                  已显示 {renderedCards.length} / {visibleCards.length} 词
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
