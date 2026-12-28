import { useEffect, useRef, useState, type FormEvent } from "react";
import type {
  Course,
  CreateFlashcardInput,
  Flashcard,
  FlashcardSourceType,
  ReviewFlashcardInput,
  UndoFlashcardReviewInput,
  UpdateFlashcardInput,
} from "../lib/api";
import { errorMessage, formatRelativeTime } from "../lib/format";
import { useDoubleConfirmDelete } from "../lib/useDoubleConfirmDelete";
import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  LayersIcon,
  LoaderIcon,
  PlusIcon,
  RefreshIcon,
  TrashIcon,
  XIcon,
} from "./Icons";
import { RichText } from "./MathRichText";

interface FlashcardPanelProps {
  courses: Course[];
  selectedCourseId: string | null;
  flashcards: Flashcard[];
  loading: boolean;
  dueOnly: boolean;
  onToggleDueOnly: (dueOnly: boolean) => void;
  onCreateFlashcard: (input: CreateFlashcardInput) => Promise<boolean>;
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
  /** All cards across every course (due or not); undefined while unknown. */
  totalCardCount?: number;
  /** Set by the workspace (all-courses) search to reveal a specific card. */
  focusCardRequest?: { cardId: string; nonce: number } | null;
  /** Opens the Harness panel on the "send flashcards" section. */
  onOpenHarness?: () => void;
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

interface RatingMeta {
  rating: ReviewFlashcardInput["rating"];
  label: string;
  className: string;
}

const RATINGS: RatingMeta[] = [
  {
    rating: 1,
    label: "重来",
    className:
      "border-vermilion-500/30 bg-vermilion-500/[0.08] text-vermilion-600 hover:bg-vermilion-500/[0.16]",
  },
  {
    rating: 2,
    label: "困难",
    className:
      "border-amber-500/30 bg-amber-400/[0.12] text-amber-600 hover:bg-amber-400/[0.22]",
  },
  {
    rating: 3,
    label: "良好",
    className:
      "border-sky-600/20 bg-sky-500/[0.08] text-sky-700 hover:bg-sky-500/[0.16]",
  },
  {
    rating: 4,
    label: "简单",
    className:
      "border-emerald-600/20 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.16]",
  },
];

function CardSkeleton() {
  return (
    <div className="animate-pulse rounded-2xl border border-ink-900/[0.07] bg-paper-50/50 p-4">
      <div className="h-3 w-24 rounded-full bg-ink-900/10" />
      <div className="mt-3 h-4 w-2/3 rounded-full bg-ink-900/10" />
      <div className="mt-3 h-3 w-full rounded-full bg-ink-900/[0.06]" />
    </div>
  );
}

function previewText(markdown: string, maxChars = 240): string {
  const compact = markdown.replace(/\s+/g, " ").trim();
  return compact.length > maxChars ? `${compact.slice(0, maxChars)}…` : compact;
}

function isDue(card: Flashcard): boolean {
  if (!card.due) return true;
  const time = new Date(card.due).getTime();
  return Number.isNaN(time) || time <= Date.now();
}

/**
 * Due-state badge for the card header: overdue / today = vermilion, within 3 days
 * = amber, later = neutral. Replaces the old "待复习" chip that repeated on every
 * due card and told the student nothing about how soon it was due.
 */
function dueBadge(card: Flashcard): { label: string; pill: string; title: string } {
  const dayMs = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const neutral = "border-ink-900/10 bg-paper-50/70 text-ink-500";
  if (!card.due) {
    return {
      label: "待首次复习",
      pill: neutral,
      title: "还没有复习记录，翻面评分后由 FSRS 安排下次到期时间",
    };
  }
  const dueMs = new Date(card.due).getTime();
  if (Number.isNaN(dueMs)) {
    return { label: "待首次复习", pill: neutral, title: "到期时间无法解析，按今天到期处理" };
  }
  const dueText = new Date(dueMs).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  if (dueMs <= now) {
    const overdueDays = Math.floor((now - dueMs) / dayMs);
    return {
      label: overdueDays >= 1 ? `已逾期 ${overdueDays} 天` : "今天到期",
      pill: "border-vermilion-500/30 bg-vermilion-500/[0.1] text-vermilion-600",
      title: `到期时间 ${dueText}`,
    };
  }
  const days = Math.ceil((dueMs - now) / dayMs);
  return {
    label: `${days} 天后到期`,
    pill:
      days <= 3
        ? "border-amber-500/30 bg-amber-400/[0.16] text-amber-600"
        : neutral,
    title: `到期时间 ${dueText}`,
  };
}

const FSRS_W = [
  0.4, 0.6, 2.4, 5.8, 4.93, 0.94, 0.86, 0.01, 1.49, 0.14, 0.94, 2.18, 0.05, 0.34, 1.26, 0.29,
  2.61,
];
const FSRS_FACTOR = 19.0 / 81.0;
const FSRS_DECAY = -0.5;
const FSRS_REQUEST_RETENTION = 0.9;
const FSRS_MAX_INTERVAL = 36500.0;

function fsrsNextInterval(stability: number): number {
  const interval =
    (Math.max(0.1, stability) / FSRS_FACTOR) *
    (Math.pow(FSRS_REQUEST_RETENTION, 1.0 / FSRS_DECAY) - 1.0);
  return Math.min(FSRS_MAX_INTERVAL, Math.max(1, Math.round(interval)));
}

function previewFsrsInterval(card: Flashcard, rating: 1 | 2 | 3 | 4): string {
  if (rating === 1) return "10 分钟";
  let days = 1;
  if (card.reps === 0 || card.state === 0 || card.stability <= 0) {
    const s0 = Math.max(0.1, FSRS_W[rating - 1]);
    days = fsrsNextInterval(s0);
  } else {
    const s = Math.max(0.1, card.stability);
    const d = Math.min(10, Math.max(1, card.difficulty));
    const lastTs = card.lastReview ? new Date(card.lastReview).getTime() : NaN;
    const elapsedDays = Number.isNaN(lastTs)
      ? 0
      : Math.max(0, (Date.now() - lastTs) / 86_400_000);
    const retrievability = Math.pow(1.0 + (FSRS_FACTOR * elapsedDays) / s, FSRS_DECAY);
    const dInit3 = Math.min(10, Math.max(1, FSRS_W[4]));
    const dPrime = d - FSRS_W[6] * (rating - 3);
    const nextD = Math.min(10, Math.max(1, FSRS_W[7] * dInit3 + (1 - FSRS_W[7]) * dPrime));
    const hardPenalty = rating === 2 ? FSRS_W[15] : 1.0;
    const easyBonus = rating === 4 ? FSRS_W[16] : 1.0;
    const nextS = Math.max(
      0.1,
      s *
        (1.0 +
          Math.exp(FSRS_W[8]) *
            (11.0 - nextD) *
            Math.pow(s, -FSRS_W[9]) *
            (Math.exp((1.0 - retrievability) * FSRS_W[10]) - 1.0) *
            hardPenalty *
            easyBonus),
    );
    days = fsrsNextInterval(nextS);
  }
  if (days < 30) return `${days} 天`;
  if (days < 365) return `${Math.round(days / 30)} 个月`;
  return `${(days / 365).toFixed(1)} 年`;
}

export function FlashcardPanel({
  courses,
  selectedCourseId,
  flashcards,
  loading,
  dueOnly,
  onToggleDueOnly,
  onCreateFlashcard,
  onUpdateFlashcard,
  onReviewFlashcard,
  onUndoReview,
  onDeleteFlashcard,
  studyRequest = 0,
  createRequest = 0,
  onSubmitCreateRequestHandled,
  scopeTotalCount,
  totalCardCount,
  focusCardRequest = null,
  onOpenHarness,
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

  const studyStorageKey = `noteforge:study:${selectedCourseId ?? "all"}`;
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
    const hasCard = flashcards.some((card) => card.id === req.cardId);
    if (!hasCard) {
      if (dueOnly) onToggleDueOnly(false);
      return;
    }
    handledFocusNonceRef.current = req.nonce;
    setStudyMode(false);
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
  }, [focusCardRequest, flashcards, dueOnly, onToggleDueOnly]);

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

  const selectedCourse = courses.find((course) => course.id === selectedCourseId) ?? null;
  const dueCount = flashcards.filter(isDue).length;
  // Total cards in this scope ignoring the "due only" filter (NF-060): tells a
  // truly empty scope apart from "has cards, none due today".
  const totalInScope = scopeTotalCount ?? flashcards.length;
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
    if (courses.length === 0) setFormOpen(false);
  }, [courses.length]);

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

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    if (!courseId) {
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
      const ok = await onCreateFlashcard({
        courseId,
        frontMd: frontMd.trim(),
        backMd: backMd.trim(),
        sourceType,
      });
      if (ok) {
        setFrontMd("");
        setBackMd("");
        setSourceType("manual");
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

  const currentStudyCard =
    studyMode && studyIndex < studyQueueIds.length
      ? flashcards.find((c) => c.id === studyQueueIds[studyIndex]) ?? null
      : null;

  const startStudySession = () => {
    const dueCards = flashcards.filter(isDue);
    const pool = dueCards.length > 0 ? dueCards : flashcards;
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
  }, [studyRequest, loading, studyMode, flashcards]);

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
    if (loading || courses.length === 0 || totalCardCount !== 0) return;
    autoCreateConsumedRef.current = true;
    setFormOpen(true);
  }, [loading, courses.length, totalCardCount]);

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

      if (flashcards.length === 0) return;
      if (event.code === "Space") {
        const firstUnflipped = flashcards.find((c) => !flippedIds.has(c.id)) ?? flashcards[0];
        if (firstUnflipped) {
          event.preventDefault();
          toggleFlip(firstUnflipped.id);
        }
      } else if (["1", "2", "3", "4"].includes(event.key)) {
        const firstFlipped = flashcards.find((c) => flippedIds.has(c.id));
        if (firstFlipped) {
          event.preventDefault();
          void handleReview(firstFlipped, Number(event.key) as 1 | 2 | 3 | 4);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flashcards, flippedIds, reviewingId, deletingId, undoingReview, studyMode, currentStudyCard, studyFlipped, studyHistory]);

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
    const card = flashcards.find((item) => item.id === id);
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
                闪卡工作区
              </h2>
              <span className="chip border-ink-900/10 bg-paper-50/70 text-ink-500">
                {selectedCourse ? selectedCourse.name : "全部课程"} · {flashcards.length} 张
              </span>
            </div>
            <p className="mt-0.5 hidden text-xs text-ink-400 sm:block">
              翻面回忆后按 1–4 评分，系统将按记忆曲线自动安排下次复习时间
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {flashcards.length > 0 && (
            <button
              type="button"
              onClick={() => (studyMode ? setStudyMode(false) : startStudySession())}
              className={
                studyMode
                  ? "btn-secondary !px-3 !py-2 text-xs"
                  : "rounded-xl border border-ocean-500/30 bg-ocean-500/10 px-3 py-2 text-xs font-semibold text-ocean-700 transition hover:bg-ocean-500/20"
              }
            >
              {studyMode ? "退出沉浸复习" : `沉浸复习 (${dueCount > 0 ? dueCount : flashcards.length})`}
            </button>
          )}
          <button
            type="button"
            onClick={() => setFormOpen((open) => !open)}
            disabled={courses.length === 0}
            title={courses.length === 0 ? "请先创建课程" : undefined}
            aria-expanded={formOpen}
            aria-controls="create-flashcard-form"
            className={
              formOpen
                ? "btn-ghost shrink-0 !px-2.5"
                : "btn-primary shrink-0 !px-3 !py-2 text-xs"
            }
          >
            {formOpen ? <XIcon className="h-4 w-4" /> : <PlusIcon className="h-4 w-4" />}
            <span>{formOpen ? "收起" : "新建闪卡"}</span>
          </button>
        </div>
      </div>

      {formOpen && courses.length > 0 && (
        <form
          id="create-flashcard-form"
          onSubmit={handleSubmit}
          className="mt-4 animate-fade-up rounded-2xl border border-ink-900/10 bg-paper-50/65 p-3.5 sm:p-4"
        >
          {!selectedCourseId && (
            <p className="mb-3 rounded-xl border border-amber-500/30 bg-amber-400/10 px-3 py-2 text-meta font-medium text-amber-800">
              当前处于「全部课程」视图，新闪卡将归属到下方所选课程：
              <strong className="ml-1">{courseName(courseId)}</strong>
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]">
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
              placeholder="例如：泰勒公式在 x=0 处的常见展开式是什么？"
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
              placeholder="支持 Markdown；翻面后显示，用于自测回忆。"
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
              {submitting ? "保存中…" : "保存闪卡"}
            </button>
          </div>
        </form>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-meta leading-relaxed text-ink-400">
          <ClockIcon className="h-3.5 w-3.5" />
          当前范围待复习 <span className="font-semibold text-ink-700">{dueCount}</span> 张
        </p>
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

      {reviewError && (
        <p className="mt-2 rounded-xl border border-vermilion-500/20 bg-vermilion-500/[0.06] px-3 py-2 text-meta font-medium text-vermilion-600">
          {reviewError}
        </p>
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
                沉浸复习模式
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
                  沉浸复习 · 第 {Math.min(studyIndex + 1, studyQueueIds.length)} / {studyQueueIds.length} 张
                </span>
                <div className="flex items-center gap-2">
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
                  <span className="chip border-ink-900/10 bg-paper-50 text-ink-600">
                    {courseName(currentStudyCard.courseId)}
                  </span>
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
                  正面 · 问题 {studyFlipped ? "" : "（按 Space 或点击翻面）"}
                </p>
                <div className="mt-3 whitespace-pre-wrap break-words font-display text-lg font-semibold leading-relaxed text-ink-900">
                  <RichText text={currentStudyCard.frontMd} />
                </div>

                {studyFlipped && (
                  <div className="mt-5 animate-fade-up border-t border-ink-900/10 pt-4">
                    <p className="text-meta font-bold uppercase tracking-wider text-ink-400">
                      背面 · 答案
                    </p>
                    <div className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700">
                      <RichText text={currentStudyCard.backMd} />
                    </div>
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
              <h3 className="mt-3 font-display text-lg font-bold text-ink-900">本轮复习完成！</h3>
              <p className="mt-1 text-body text-ink-500">
                本次共完成 {studyDoneCount} 张闪卡的记忆巩固，FSRS 已自动安排下次复习时间。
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
                  返回闪卡列表
                </button>
              </div>
            </div>
          )}
            </div>
          </div>
        ) : loading && flashcards.length === 0 ? (
          <div className="space-y-2.5">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : flashcards.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-4 py-8 text-center">
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-ink-900/[0.05] text-ink-500">
              <BookOpenIcon className="h-5 w-5" />
            </span>
            <p
              data-testid="flashcards-empty-title"
              className="mt-3 text-sm font-semibold text-ink-800"
            >
              {courses.length === 0
                ? "先创建一门课程"
                : scopeIsEmpty
                  ? "还没有闪卡"
                  : "当前范围没有到期卡片"}
            </p>
            <p className="mx-auto mt-1 max-w-sm text-body leading-relaxed text-ink-400">
              {courses.length === 0
                ? "闪卡必须归属于某门课程，请先在左侧创建课程。"
                : scopeIsEmpty
                  ? formOpen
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
                  查看全部闪卡
                </button>
              )}
              {courses.length > 0 && !formOpen && (
                <button
                  type="button"
                  onClick={() => setFormOpen(true)}
                  className="btn-primary !px-4 !py-2 text-xs"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  新建第一张闪卡
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {flashcards.map((card) => {
              const flipped = flippedIds.has(card.id);
              const reviewing = reviewingId === card.id;
              const confirming = confirmingId === card.id;
              const deleting = deletingId === card.id;
              const typeMeta = SOURCE_TYPE_META[card.sourceType] ?? SOURCE_TYPE_META.manual;
              const stateMeta = STATE_META[card.state] ?? STATE_META[0];
              const due = dueBadge(card);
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
                        {!selectedCourseId && (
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
          </div>
        )}
      </div>
    </section>
  );
}
