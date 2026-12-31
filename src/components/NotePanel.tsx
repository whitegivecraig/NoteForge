import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useIsCoarsePointer, useIsLgViewport } from "../lib/useMediaQuery";
import { api } from "../lib/api";
import type {
  Course,
  CreateFlashcardInput,
  CreateNoteInput,
  DocumentItem,
  ExcerptItem,
  Flashcard,
  Note,
  NoteSearchHit,
  NoteType,
  ReviewFlashcardInput,
  UpdateNoteInput,
  WorkspaceHit,
} from "../lib/api";
import type { FeynmanSeed } from "../lib/knowledgeMap";
import { KnowledgeMapPanel } from "./KnowledgeMapPanel";
import {
  NOTE_TYPE_META,
  formatRelativeTime,
  parseTagInput,
} from "../lib/format";
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ClockIcon,
  LoaderIcon,
  PenLineIcon,
  PlusIcon,
  SearchIcon,
  SparkleIcon,
  TrashIcon,
  XIcon,
} from "./Icons";
import { RichText } from "./MathRichText";
import { parseDocWikilink } from "../lib/harness";
import { NoteHistoryModal } from "./NoteHistoryModal";
import { NotePrintModal } from "./NotePrintModal";
import { FlashcardDraftModal } from "./FlashcardDraftModal";
import { NOTE_TEMPLATES, type NoteTemplate } from "../lib/noteTemplates";
import {
  filterMistakeNotes,
  isMistakeUnmastered,
  mistakeMastery,
  mistakeReasonOf,
  mistakeReasonTag,
  splitMistakeTags,
} from "../lib/mistake";
import { MistakePracticeModal } from "./MistakePracticeModal";
import { draftFlashcardFromNote } from "../lib/flashcardDrafts";
import { useDoubleConfirmDelete } from "../lib/useDoubleConfirmDelete";
import { SpeakButton } from "./SpeakButton";

interface NotePanelProps {
  courses: Course[];
  notes: Note[];
  searchHits: NoteSearchHit[];
  /** 闪卡 / 摘录 / 文档 / 批注的检索命中（Ctrl+K 的「其他命中」）。 */
  extraHits?: WorkspaceHit[];
  onOpenExtraHit?: (hit: WorkspaceHit) => void;
  selectedCourseId: string | null;
  notesLoading: boolean;
  searchLoading: boolean;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  onSelectCourse: (id: string | null) => void;
  onCreateNote: (input: CreateNoteInput) => Promise<boolean>;
  onUpdateNote: (input: UpdateNoteInput) => Promise<boolean>;
  onDeleteNote: (note: Note) => Promise<boolean>;
  onCreateFlashcard?: (input: CreateFlashcardInput) => Promise<boolean>;
  /** 错题重刷评分：更新关联闪卡的 FSRS 调度。 */
  onReviewFlashcard?: (input: ReviewFlashcardInput) => Promise<boolean>;
  onNoteRestored?: (note: Note) => void;
  /** All flashcards (any course / due state) for mistake mastery and 「生成闪卡」. */
  flashcards?: Flashcard[];
  /** Current-course documents, used by the knowledge map's doc anchors & excerpt loading. */
  documents?: DocumentItem[];
  /** 知识地图「发起费曼抽查」：把结构化草稿交给上层（当前由 App 切入 AiPanel 提问框）。 */
  onStartFeynman?: (seed: FeynmanSeed) => void;
  /** Opens the reader at a document page (used by [[doc:<id>#<page>]] source links). */
  onOpenDocPage?: (docId: string, page?: number) => void;
  /** 窄分屏右侧栏：强制单列卡片流，不启用 lg 横屏双栏 Master-Detail。 */
  splitMode?: boolean;
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
}

export { MarkdownBody, buildPreviewMarkdown, previewMarkdown, type PreviewMarkdownResult } from "./notes/MarkdownBody";
import { toggleChecklistLine } from "./notes/MarkdownBody";
import {
  CardSkeleton,
  MistakeReasonPicker,
  NoteEditForm,
  NoteMarkdownPreview,
  hasTextSelection,
  isInteractiveTarget,
} from "./notes/NoteEditForm";

const EXTRA_KIND_META: Record<string, { label: string; hint: string }> = {
  flashcard: { label: "闪卡", hint: "跳到闪卡工作区" },
  excerpt: { label: "摘录", hint: "跳到阅读工作区" },
  document: { label: "文档", hint: "跳到阅读工作区" },
  annotation: { label: "批注", hint: "跳到阅读工作区" },
};

const NEW_NOTE_DRAFT_KEY = "nf_new_note_draft";

export function NotePanel({
  courses,
  notes,
  searchHits,
  extraHits = [],
  onOpenExtraHit,
  selectedCourseId,
  notesLoading,
  searchLoading,
  searchQuery,
  onSearchQueryChange,
  onSelectCourse,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onCreateFlashcard,
  onReviewFlashcard,
  onNoteRestored,
  flashcards = [],
  documents = [],
  onStartFeynman,
  onOpenDocPage,
  splitMode = false,
  onToast,
}: NotePanelProps) {
  const isLgViewport = useIsLgViewport();
  const isCoarsePointer = useIsCoarsePointer();
  const [noteView, setNoteView] = useState<"list" | "map">("list");
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const prevNoteIdsRef = useRef<Set<string> | null>(null);
  const [mapExcerpts, setMapExcerpts] = useState<ExcerptItem[]>([]);
  const [mapExcerptsLoading, setMapExcerptsLoading] = useState(false);
  const [mapExcerptsError, setMapExcerptsError] = useState<string | null>(null);
  /** 知识地图「去重刷」只重刷该节点关联的错题；null = 沿用列表筛选。 */
  const [practiceOverride, setPracticeOverride] = useState<Note[] | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [mistakePrintOpen, setMistakePrintOpen] = useState(false);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const [historyNoteId, setHistoryNoteId] = useState<string | null>(null);
  const [reciteMode, setReciteMode] = useState(false);
  const [autoOpened, setAutoOpened] = useState(false);
  const [courseId, setCourseId] = useState(selectedCourseId ?? courses[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [contentMd, setContentMd] = useState("");
  const [noteType, setNoteType] = useState<NoteType>("note");
  const [tagsRaw, setTagsRaw] = useState("");
  const [newDraftStatus, setNewDraftStatus] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editInitialView, setEditInitialView] = useState<"preview" | "split" | "edit">("preview");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<"all" | NoteType>("all");
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [unmasteredOnly, setUnmasteredOnly] = useState(false);
  const [newReasons, setNewReasons] = useState<string[]>([]);
  const [flashcardSourceNote, setFlashcardSourceNote] = useState<Note | null>(null);
  const [highlightedNoteId, setHighlightedNoteId] = useState<string | null>(null);
  const [expandedNoteIds, setExpandedNoteIds] = useState<Set<string>>(() => new Set());
  const draftRestoredRef = useState(() => ({ done: false }))[0];

  useEffect(() => {
    if (draftRestoredRef.done) return;
    draftRestoredRef.done = true;
    try {
      const raw = localStorage.getItem(NEW_NOTE_DRAFT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        title?: string;
        contentMd?: string;
        noteType?: NoteType;
        tagsRaw?: string;
        courseId?: string;
      };
      const hasContent = Boolean(
        parsed.title?.trim() || parsed.contentMd?.trim() || parsed.tagsRaw?.trim(),
      );
      if (!hasContent) return;
      if (typeof parsed.title === "string") setTitle(parsed.title);
      if (typeof parsed.contentMd === "string") setContentMd(parsed.contentMd);
      if (parsed.noteType && parsed.noteType in NOTE_TYPE_META) setNoteType(parsed.noteType);
      if (typeof parsed.tagsRaw === "string") setTagsRaw(parsed.tagsRaw);
      if (parsed.courseId && courses.some((c) => c.id === parsed.courseId)) {
        setCourseId(parsed.courseId);
      }
      setFormOpen(true);
      setNewDraftStatus("已恢复未保存的新建草稿");
    } catch {
      // ignore corrupted draft
    }
  }, [courses, draftRestoredRef]);

  const hasNewDraft = Boolean(title.trim() || contentMd.trim() || tagsRaw.trim());

  useEffect(() => {
    if (!hasNewDraft) {
      try {
        localStorage.removeItem(NEW_NOTE_DRAFT_KEY);
      } catch {
        // ignore
      }
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          NEW_NOTE_DRAFT_KEY,
          JSON.stringify({ title, contentMd, noteType, tagsRaw, courseId, savedAt: Date.now() }),
        );
        setNewDraftStatus("草稿已自动暂存");
      } catch {
        // ignore
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [hasNewDraft, title, contentMd, noteType, tagsRaw, courseId]);

  useEffect(() => {
    if (!hasNewDraft) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasNewDraft]);

  const searchActive = searchQuery.trim().length > 0;
  const selectedCourse = courses.find((course) => course.id === selectedCourseId) ?? null;

  const unmasteredMistakeCount = useMemo(
    () =>
      notes.filter(
        (note) =>
          note.noteType === "mistake" &&
          isMistakeUnmastered(mistakeMastery(note.id, flashcards)),
      ).length,
    [notes, flashcards],
  );

  const filteredNotes = useMemo(() => {
    return notes.filter((note) => {
      if (typeFilter !== "all" && note.noteType !== typeFilter) return false;
      if (tagFilter && !note.tags.includes(tagFilter)) return false;
      if (
        typeFilter === "mistake" &&
        unmasteredOnly &&
        !isMistakeUnmastered(mistakeMastery(note.id, flashcards))
      ) {
        return false;
      }
      return true;
    });
  }, [notes, typeFilter, tagFilter, unmasteredOnly, flashcards]);

  // v2.1 Batch 2：lg+ 且非分屏 / 非搜索态 / 非知识地图时，启用左目录右详情的 Master-Detail。
  const isMasterDetail =
    isLgViewport && isCoarsePointer && !splitMode && noteView === "list" && !searchActive && notes.length > 0;
  const selectedNote = useMemo(() => {
    if (filteredNotes.length === 0) return null;
    return filteredNotes.find((note) => note.id === selectedNoteId) ?? filteredNotes[0];
  }, [filteredNotes, selectedNoteId]);

  useEffect(() => {
    if (!isMasterDetail) return;
    if (filteredNotes.length === 0) return;
    if (!selectedNoteId || !filteredNotes.some((note) => note.id === selectedNoteId)) {
      setSelectedNoteId(filteredNotes[0].id);
    }
  }, [isMasterDetail, filteredNotes, selectedNoteId]);

  // 错题重刷 / 导出错题卷的范围：跟随当前错题筛选（错因、只看未掌握），未掌握优先。
  const mistakeNotesForPractice = useMemo(() => {
    const base = typeFilter === "mistake" ? filteredNotes : notes;
    const reasonTag = tagFilter ? mistakeReasonOf(tagFilter) : null;
    return filterMistakeNotes(base, flashcards, {
      courseId: null,
      reason: reasonTag,
      mastery: typeFilter === "mistake" && unmasteredOnly ? "unmastered" : "all",
    });
  }, [notes, filteredNotes, typeFilter, tagFilter, unmasteredOnly, flashcards]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of notes) {
      for (const tag of note.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([tag]) => tag);
  }, [notes]);

  const backlinksByNoteId = useMemo(() => {
    const map = new Map<string, Note[]>();
    for (const target of notes) {
      const needle = `[[${target.title}]]`.toLowerCase();
      if (!target.title.trim()) continue;
      const refs = notes.filter(
        (other) => other.id !== target.id && other.contentMd.toLowerCase().includes(needle),
      );
      if (refs.length > 0) map.set(target.id, refs);
    }
    return map;
  }, [notes]);

  const jumpToWikilink = (target: string) => {
    const docLink = parseDocWikilink(target);
    if (docLink) {
      if (onOpenDocPage) {
        onOpenDocPage(docLink.docId, docLink.page ?? undefined);
      } else {
        onSearchQueryChange(docLink.label);
      }
      return;
    }
    const normalized = target.trim().toLowerCase();
    if (!normalized) return;
    const match =
      notes.find((n) => n.title.trim().toLowerCase() === normalized) ??
      notes.find((n) => n.title.trim().toLowerCase().includes(normalized));
    if (match) {
      setTypeFilter("all");
      setTagFilter(null);
      setSelectedNoteId(match.id);
      setHighlightedNoteId(match.id);
      window.setTimeout(() => {
        document.getElementById(`note-card-${match.id}`)?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      }, 40);
      window.setTimeout(() => {
        setHighlightedNoteId((curr) => (curr === match.id ? null : curr));
      }, 2400);
    } else {
      onSearchQueryChange(target);
    }
  };

  // 知识地图按需拉取当前课程摘录：只有切到「知识地图」时才请求（复用 api.listExcerpts）。
  const mapDocumentKey = useMemo(
    () => documents.map((doc) => doc.id).filter(Boolean).join("|"),
    [documents],
  );

  useEffect(() => {
    if (noteView !== "map") return;
    const docIds = mapDocumentKey ? mapDocumentKey.split("|") : [];
    if (docIds.length === 0) {
      setMapExcerpts([]);
      setMapExcerptsLoading(false);
      setMapExcerptsError(null);
      return;
    }
    let cancelled = false;
    setMapExcerptsLoading(true);
    setMapExcerptsError(null);
    void (async () => {
      const results = await Promise.allSettled(docIds.map((docId) => api.listExcerpts(docId)));
      if (cancelled) return;
      const collected: ExcerptItem[] = [];
      let failed = 0;
      for (const result of results) {
        if (result.status === "fulfilled") {
          if (Array.isArray(result.value)) collected.push(...result.value);
        } else {
          failed += 1;
        }
      }
      setMapExcerpts(collected);
      setMapExcerptsLoading(false);
      setMapExcerptsError(
        failed > 0 ? `有 ${failed} 份资料的摘录读取失败，盲区识别可能不完整` : null,
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [noteView, mapDocumentKey]);

  const openNoteFromMap = (noteId: string) => {
    setNoteView("list");
    setTypeFilter("all");
    setTagFilter(null);
    setUnmasteredOnly(false);
    onSearchQueryChange("");
    setEditingId(null);
    setSelectedNoteId(noteId);
    setFormOpen(false);
    setExpandedNoteIds((prev) => {
      const next = new Set(prev);
      next.add(noteId);
      return next;
    });
    setHighlightedNoteId(noteId);
    window.setTimeout(() => {
      document.getElementById(`note-card-${noteId}`)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }, 80);
    window.setTimeout(() => {
      setHighlightedNoteId((curr) => (curr === noteId ? null : curr));
    }, 3200);
  };

  const practiceMistakesFromMap = (noteIds: string[]) => {
    const wanted = new Set(noteIds);
    const targets = notes.filter((note) => wanted.has(note.id) && note.noteType === "mistake");
    if (targets.length === 0) {
      onToast?.("info", "这些知识点下还没有可重刷的错题");
      return;
    }
    setPracticeOverride(targets);
    setPracticeOpen(true);
  };

  // Keep the target course valid while selection / courses change.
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

  // Do not auto-open the composer during cold start; users click 「写笔记」 or the empty-state CTA.
  useEffect(() => {
    if (!autoOpened && !notesLoading && notes.length > 0) {
      setAutoOpened(true);
    }
  }, [autoOpened, notesLoading, notes.length]);

  const courseName = (id: string) =>
    courses.find((course) => course.id === id)?.name ?? "未知课程";

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    if (!courseId) {
      setFormError("请先创建一门课程");
      return;
    }
    if (!title.trim() && !contentMd.trim()) {
      setFormError("标题和正文至少填写一项，再保存笔记");
      return;
    }
    setSubmitting(true);
    try {
      const ok = await onCreateNote({
        courseId,
        title: title.trim(),
        contentMd,
        noteType,
        tags: [
          ...parseTagInput(tagsRaw).filter((tag) => !mistakeReasonOf(tag)),
          ...newReasons.map(mistakeReasonTag),
        ],
      });
      if (ok) {
        try {
          localStorage.removeItem(NEW_NOTE_DRAFT_KEY);
        } catch {
          // ignore
        }
        setTitle("");
        setContentMd("");
        setTagsRaw("");
        setNewReasons([]);
        setNoteType("note");
        setNewDraftStatus(null);
        setFormError(null);
        setFormOpen(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  const handleDelete = async (note: Note) => {
    if (deletingId) return;
    setDeletingId(note.id);
    try {
      const ok = await onDeleteNote(note);
      if (ok) {
        setConfirmingId(null);
        if (editingId === note.id) setEditingId(null);
      }
    } finally {
      setDeletingId(null);
    }
  };

  // v1.1.1: clicking the same trash button twice within 2 s deletes directly.
  const { confirmingId, setConfirmingId, requestDelete } = useDoubleConfirmDelete((id) => {
    const note = notes.find((item) => item.id === id);
    if (note) void handleDelete(note);
  });

  // 新建 / 费曼复盘回流的新笔记：lg+ Master-Detail 自动选中它，右侧立即展示全文。
  useEffect(() => {
    const ids = new Set(notes.map((note) => note.id));
    const prev = prevNoteIdsRef.current;
    prevNoteIdsRef.current = ids;
    if (!isLgViewport || !prev) return;
    const added = notes.find((note) => !prev.has(note.id));
    if (added) {
      setSelectedNoteId(added.id);
      setEditingId(null);
      setConfirmingId(null);
    }
  }, [notes, isLgViewport, setConfirmingId]);

  const handleUpdate = async (input: UpdateNoteInput): Promise<boolean> => {
    try {
      const ok = await onUpdateNote(input);
      if (ok) setEditingId(null);
      return ok;
    } catch (error) {
      // Defensive: keep the editor open so edits are never lost if the caller rejects.
      console.error("Failed to update note:", error);
      return false;
    }
  };

  const historyNote = historyNoteId ? notes.find((n) => n.id === historyNoteId) ?? null : null;
  const showCreateForm = formOpen && courses.length > 0;

  const renderMasterDetail = (note: Note) => {
    const typeMeta = NOTE_TYPE_META[note.noteType] ?? NOTE_TYPE_META.note;
    const isMistake = note.noteType === "mistake";
    const mistakeTags = isMistake ? splitMistakeTags(note.tags) : { reasons: [], other: note.tags };
    const mastery = isMistake ? mistakeMastery(note.id, flashcards) : null;
    const confirming = confirmingId === note.id;
    const deleting = deletingId === note.id;
    const backlinks = backlinksByNoteId.get(note.id) ?? [];
    const highlighted = highlightedNoteId === note.id;
    return (
      <article
        id={`note-card-${note.id}`}
        data-testid="note-detail-pane"
        data-note-id={note.id}
        data-highlighted={highlighted ? "true" : "false"}
        data-expanded={expandedNoteIds.has(note.id) ? "true" : "false"}
        className={`min-w-0 rounded-2xl border p-4 transition duration-200 ${
          highlighted
            ? "border-ocean-500 bg-ocean-500/[0.06] ring-2 ring-ocean-500/30"
            : "border-ink-900/10 bg-paper-50/70"
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`chip ${typeMeta.pill}`}>{typeMeta.label}</span>
              {isMistake && mastery && (
                <span
                  data-testid="mistake-mastery"
                  data-state={mastery.state}
                  className={`chip ${
                    mastery.state === "mastered"
                      ? "border-emerald-600/25 bg-emerald-500/10 text-emerald-700"
                      : mastery.state === "learning"
                        ? "border-amber-500/30 bg-amber-400/15 text-amber-700"
                        : "border-vermilion-500/30 bg-vermilion-500/10 text-vermilion-600"
                  }`}
                >
                  {mastery.state === "mastered"
                    ? `已掌握 · ${mastery.cardCount} 张闪卡`
                    : mastery.state === "learning"
                      ? `未掌握 · 复习中 ${mastery.cardCount} 张`
                      : "未掌握 · 尚无闪卡"}
                </span>
              )}
              {mistakeTags.reasons.map((reason) => (
                <span
                  key={reason}
                  className="chip border-vermilion-500/25 bg-vermilion-500/[0.07] text-vermilion-600"
                >
                  错因：{reason}
                </span>
              ))}
              {!selectedCourseId && (
                <span className="chip border-ink-900/10 bg-paper-50/70 text-ink-500">
                  {courseName(note.courseId)}
                </span>
              )}
              <span className="inline-flex items-center gap-1 text-meta text-ink-400">
                <ClockIcon className="h-3 w-3" />
                {formatRelativeTime(note.updatedAt)}
              </span>
            </div>
            <h3 className="mt-2 font-display text-card-title font-bold leading-snug text-ink-900">
              {note.title}
            </h3>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <SpeakButton text={`${note.title}。\n${note.contentMd}`} label={`朗读笔记「${note.title}」`} />
            {onCreateFlashcard && (
              <button
                type="button"
                data-testid={`note-to-flashcard-${note.id}`}
                aria-label={`把笔记「${note.title}」生成闪卡`}
                title="生成闪卡"
                disabled={deleting}
                onClick={() => {
                  setFlashcardSourceNote(note);
                  setEditingId(null);
                  setConfirmingId(null);
                }}
                className="icon-btn hover:!text-amber-600"
              >
                <SparkleIcon className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              aria-label={`版本历史 ${note.title}`}
              title="查看版本历史"
              disabled={deleting}
              onClick={() => {
                setHistoryNoteId(note.id);
                setEditingId(null);
                setConfirmingId(null);
              }}
              className="icon-btn hover:!text-ocean-600"
            >
              <ClockIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={`编辑笔记 ${note.title}`}
              aria-expanded={editingId === note.id}
              disabled={deleting}
              onClick={() => {
                setEditInitialView("split");
                setEditingId(editingId === note.id ? null : note.id);
                setConfirmingId(null);
              }}
              className={`icon-btn ${editingId === note.id ? "bg-ocean-500/10 !text-ocean-600" : "hover:!text-ocean-600"}`}
            >
              <PenLineIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={`删除笔记 ${note.title}`}
              aria-expanded={confirming}
              title={confirming ? "2 秒内再点一次直接删除" : "删除笔记"}
              disabled={deleting}
              onClick={() => {
                setEditingId(null);
                requestDelete(note.id);
              }}
              className={`icon-btn ${confirming ? "bg-vermilion-500/10 !text-vermilion-600" : "hover:!text-vermilion-600"}`}
            >
              <TrashIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {editingId === note.id ? (
          <NoteEditForm
            key={note.id}
            note={note}
            initialView={editInitialView}
            onCancel={() => setEditingId(null)}
            onSave={handleUpdate}
          />
        ) : (
          <>
            {note.contentMd.trim() ? (
              <NoteMarkdownPreview
                markdown={note.contentMd}
                onWikilinkClick={jumpToWikilink}
                reciteMode={reciteMode}
                expanded={expandedNoteIds.has(note.id)}
                onToggleChecklist={(lineIndex) => {
                  const next = toggleChecklistLine(note.contentMd, lineIndex);
                  if (next !== note.contentMd) {
                    void onUpdateNote({ id: note.id, contentMd: next });
                  }
                }}
                onToggle={() =>
                  setExpandedNoteIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(note.id)) next.delete(note.id);
                    else next.add(note.id);
                    return next;
                  })
                }
              />
            ) : (
              <p className="mt-2 text-sm italic text-ink-300">（暂无正文）</p>
            )}

            {backlinks.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-meta text-ink-400">
                <span>被 {backlinks.length} 篇引用：</span>
                {backlinks.map((refNote) => (
                  <button
                    key={refNote.id}
                    type="button"
                    onClick={() => jumpToWikilink(refNote.title)}
                    className="rounded-md border border-ocean-500/20 bg-ocean-500/[0.06] px-1.5 py-0.5 text-meta font-medium text-ocean-700 hover:bg-ocean-500/15"
                  >
                    {refNote.title}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {mistakeTags.other.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
                    className="rounded-md bg-ink-900/[0.045] px-2 py-0.5 text-meta font-medium text-ink-500 transition hover:bg-ink-900/10 hover:text-ink-800"
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {confirming && (
          <div className="mt-3 flex animate-fade-up flex-wrap items-center justify-between gap-2 rounded-xl border border-vermilion-500/20 bg-vermilion-500/[0.06] px-3 py-2 text-xs">
            <span className="leading-relaxed text-ink-600">
              确认删除「{note.title}」？删除后可通过提示栏撤销恢复。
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
                onClick={() => handleDelete(note)}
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
  };

  return (
    <>
      <section className="card p-4 sm:p-5" aria-labelledby="notes-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-[13rem] items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-400/25 text-amber-600">
            <PenLineIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 id="notes-heading" className="font-display text-lg font-bold leading-tight text-ink-900">
                笔记与知识卡
              </h2>
              <span className="chip border-ink-900/10 bg-paper-50/70 text-ink-500">
                {selectedCourse ? selectedCourse.name : "全部课程"} ·{" "}
                {searchActive ? `${searchHits.length} 条命中` : `${notes.length} 篇`}
              </span>
            </div>
            <p className="mt-0.5 hidden text-xs text-ink-400 sm:block">
              支持背诵挖空、笔记互链跳转与全文检索
            </p>
          </div>
        </div>
        {noteView === "list" && (
        <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5">
          {(mistakeNotesForPractice.length > 0 || typeFilter === "mistake") && (
            <>
              <button
                type="button"
                data-testid="mistake-practice-open"
                onClick={() => {
                  setPracticeOverride(null);
                  setPracticeOpen(true);
                }}
                disabled={mistakeNotesForPractice.length === 0}
                title="遮盖解析逐题重刷，按 1–4 评分联动 FSRS"
                className="rounded-xl border border-vermilion-500/35 bg-vermilion-500/10 px-3 py-2 text-xs font-semibold text-vermilion-600 transition hover:bg-vermilion-500/20 disabled:cursor-not-allowed disabled:opacity-45"
              >
                错题重刷 ({mistakeNotesForPractice.length})
              </button>
              <button
                type="button"
                data-testid="mistake-print-open"
                onClick={() => setMistakePrintOpen(true)}
                disabled={mistakeNotesForPractice.length === 0}
                title="导出纯题干卷 / 答案解析卷（打印或另存为 PDF）"
                className="rounded-xl border border-ink-900/15 bg-paper-50 px-3 py-2 text-xs font-semibold text-ink-600 transition hover:bg-ink-900/[0.04] disabled:cursor-not-allowed disabled:opacity-45"
              >
                导出错题卷
              </button>
            </>
          )}
          <button
            type="button"
            data-testid="print-notes-btn"
            onClick={() => setPrintOpen(true)}
            disabled={filteredNotes.length === 0}
            title={
              filteredNotes.length === 0
                ? "当前列表没有可打印的笔记"
                : "将当前筛选列表导出为复习卷 / 错题卷（打印或另存为 PDF）"
            }
            className="rounded-xl border border-ink-900/15 bg-paper-50 px-3 py-2 text-xs font-semibold text-ink-600 transition hover:bg-ink-900/[0.04] disabled:cursor-not-allowed disabled:opacity-45"
          >
            打印 / PDF
          </button>
          <button
            type="button"
            onClick={() => setReciteMode((v) => !v)}
            aria-pressed={reciteMode}
            title="开启后遮挡所有挖空答案，点击逐个揭晓（考研/考证背诵）"
            className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
              reciteMode
                ? "border-amber-500/40 bg-amber-400/20 text-amber-800"
                : "border-ink-900/15 bg-paper-50 text-ink-600 hover:bg-ink-900/[0.04]"
            }`}
          >
            {reciteMode ? "背诵遮挡中" : "背诵模式"}
          </button>
          <button
            type="button"
            onClick={() => setFormOpen((open) => !open)}
            disabled={courses.length === 0}
            title={courses.length === 0 ? "请先创建课程" : undefined}
            aria-expanded={formOpen}
            aria-controls="create-note-form"
            className={
              formOpen
                ? "btn-ghost shrink-0 !px-2.5"
                : "btn-primary shrink-0 !px-3 !py-2 text-xs"
            }
          >
            {formOpen ? <XIcon className="h-4 w-4" /> : <PlusIcon className="h-4 w-4" />}
            <span>{formOpen ? "收起" : "写笔记"}</span>
          </button>
        </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="笔记子视图"
          className="inline-flex gap-0.5 rounded-xl border border-ink-900/10 bg-paper-50/80 p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={noteView === "list"}
            data-testid="note-view-list"
            onClick={() => setNoteView("list")}
            className={`inline-flex min-h-[36px] items-center justify-center rounded-lg px-3 py-1.5 text-xs font-semibold transition [@media(pointer:coarse)]:min-h-[44px] ${
              noteView === "list"
                ? "bg-ink-900 text-paper-50 shadow-sm"
                : "text-ink-600 hover:bg-ink-900/[0.04] hover:text-ink-900"
            }`}
          >
            笔记列表
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={noteView === "map"}
            data-testid="note-view-map"
            onClick={() => setNoteView("map")}
            className={`inline-flex min-h-[36px] items-center justify-center rounded-lg px-3 py-1.5 text-xs font-semibold transition [@media(pointer:coarse)]:min-h-[44px] ${
              noteView === "map"
                ? "bg-ink-900 text-paper-50 shadow-sm"
                : "text-ink-600 hover:bg-ink-900/[0.04] hover:text-ink-900"
            }`}
          >
            知识地图
          </button>
        </div>
        <span className="text-meta text-ink-400">
          {noteView === "map"
            ? "自动聚合教材 · 摘录 · 笔记双链 · 错题 · 闪卡，一眼定位薄弱点"
            : "支持背诵挖空、笔记互链跳转与全文检索"}
        </span>
      </div>

      {noteView === "map" ? (
        <KnowledgeMapPanel
          courseId={selectedCourseId}
          documents={documents}
          excerpts={mapExcerpts}
          excerptsLoading={mapExcerptsLoading}
          excerptsError={mapExcerptsError}
          notes={notes}
          flashcards={flashcards}
          onOpenDocPage={onOpenDocPage}
          onOpenNote={openNoteFromMap}
          onPracticeMistakes={practiceMistakesFromMap}
          onStartFeynman={onStartFeynman}
        />
      ) : (
        <>
      <div
        data-testid={isMasterDetail ? "note-master-detail" : undefined}
        className={
          isMasterDetail
            ? "mt-4 grid grid-cols-[17.5rem_minmax(0,1fr)] items-start gap-4 xl:grid-cols-[19rem_minmax(0,1fr)]"
            : ""
        }
      >
      {showCreateForm && (
        <form
          id="create-note-form"
          onSubmit={handleSubmit}
          className={`${
            isMasterDetail ? "col-start-2 row-start-1 min-w-0" : "mt-4"
          } animate-fade-up rounded-2xl border border-ink-900/10 bg-paper-50/65 p-3.5 sm:p-4`}
        >
          {!selectedCourseId && (
            <p className="mb-3 rounded-xl border border-amber-500/30 bg-amber-400/10 px-3 py-2 text-meta font-medium text-amber-800">
              当前处于「全部课程」视图，新笔记将归属到下方所选课程：
              <strong className="ml-1">{courseName(courseId)}</strong>
            </p>
          )}
          <div className="mb-3 flex flex-wrap items-center gap-1.5" data-testid="note-template-bar">
            <span className="text-meta font-semibold text-ink-400">快速模板：</span>
            {NOTE_TEMPLATES.map((tpl: NoteTemplate) => (
              <button
                key={tpl.id}
                type="button"
                data-testid={`note-template-${tpl.id}`}
                title={tpl.description}
                onClick={() => {
                  if (!title.trim()) setTitle(tpl.defaultTitle);
                  setContentMd((prev) =>
                    prev.trim() ? `${prev.trimEnd()}\n\n${tpl.contentMd}` : tpl.contentMd,
                  );
                  setNoteType(tpl.noteType);
                  if (!tagsRaw.trim() && tpl.defaultTags.length > 0) {
                    setTagsRaw(tpl.defaultTags.join(", "));
                  }
                  if (formError) setFormError(null);
                }}
                className="nf-compact-btn rounded-lg border border-ink-900/10 bg-paper-100/80 px-2.5 py-1 text-meta font-medium text-ink-600 transition hover:border-ink-900/25 hover:bg-paper-50 hover:text-ink-900"
              >
                {tpl.label}
              </button>
            ))}
          </div>
          <div className={selectedCourseId ? "grid gap-3" : "grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]"}>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-ink-500">标题</span>
              <input
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  if (formError) setFormError(null);
                }}
                maxLength={200}
                placeholder="例如：泰勒公式的常见展开"
                className="field"
                autoComplete="off"
              />
            </label>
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
          </div>

          <label className="mt-3 block">
            <span className="mb-1.5 block text-xs font-semibold text-ink-500">正文</span>
            <textarea
              value={contentMd}
              onChange={(event) => {
                setContentMd(event.target.value);
                if (formError) setFormError(null);
              }}
              onKeyDown={handleTextareaKeyDown}
              rows={6}
              placeholder="公式 $…$ / $$…$$ · 挖空 ==重点== · 列表 - [ ] 待办；Ctrl / ⌘ + Enter 快速保存。"
              className="field min-h-[24vh] resize-y leading-relaxed"
            />
          </label>

          <div className="mt-3 grid gap-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-ink-500">笔记类型</span>
              <span className="relative block">
                <select
                  value={noteType}
                  onChange={(event) => setNoteType(event.target.value as NoteType)}
                  className="field appearance-none pr-9"
                >
                  {(Object.keys(NOTE_TYPE_META) as NoteType[])
                    .filter((type) => type !== "handwriting")
                    .map((type) => (
                      <option key={type} value={type}>
                        {NOTE_TYPE_META[type].label}
                      </option>
                    ))}
                </select>
                <ChevronDownIcon className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
              </span>
              <span className="mt-1 block text-meta text-ink-400">
                手写笔记请到「阅读 / 手写 → 新建手写本」
              </span>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-ink-500">
                标签 <span className="font-normal text-ink-300">（用逗号分隔，可选）</span>
              </span>
              <input
                value={tagsRaw}
                onChange={(event) => setTagsRaw(event.target.value)}
                placeholder="极限, 公式, 期末重点"
                className="field"
                autoComplete="off"
              />
            </label>
          </div>

          {noteType === "mistake" && (
            <MistakeReasonPicker reasons={newReasons} onChange={setNewReasons} />
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-meta leading-relaxed text-ink-400">
              {formError ? (
                <span className="font-medium text-vermilion-600">{formError}</span>
              ) : newDraftStatus ? (
                <span className="font-medium text-emerald-700">{newDraftStatus}</span>
              ) : (
                "支持挖空考点、笔记互链与数学公式渲染。"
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
              {submitting ? "保存中…" : "保存笔记"}
            </button>
          </div>
        </form>
      )}

      <div
        data-testid={isMasterDetail ? "note-master-list-column" : undefined}
        className={
          isMasterDetail
            ? "col-start-1 row-start-1 min-w-0 space-y-3 lg:sticky lg:top-2 lg:max-h-[calc(100dvh-10rem)] lg:overflow-y-auto lg:pr-1"
            : ""
        }
      >
      <div className={isMasterDetail ? "relative" : "relative mt-4"}>
        <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
        <input
          id="note-search-input"
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.target.value)}
          type="search"
          enterKeyHint="search"
          placeholder="搜索标题、正文或标签…"
          aria-label="搜索笔记"
          className="field !pl-10 !pr-11 [&::-webkit-search-cancel-button]:hidden"
          autoComplete="off"
        />
        {searchLoading ? (
          <LoaderIcon className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-400" />
        ) : (
          searchQuery.length > 0 && (
            <button
              type="button"
              onClick={() => onSearchQueryChange("")}
              aria-label="清空搜索"
              className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-xl text-ink-400 transition hover:bg-ink-900/[0.06] hover:text-ink-700"
            >
              <XIcon className="h-4 w-4" />
            </button>
          )
        )}
      </div>

      {!searchActive && notes.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTypeFilter("all")}
            className={`rounded-lg border px-2.5 py-1 text-meta font-semibold transition ${
              typeFilter === "all"
                ? "border-ink-900 bg-ink-900 text-paper-50"
                : "border-ink-900/10 bg-paper-50/70 text-ink-600 hover:bg-paper-50"
            }`}
          >
            全部 ({notes.length})
          </button>
          {(Object.keys(NOTE_TYPE_META) as NoteType[]).map((type) => {
            const count = notes.filter((n) => n.noteType === type).length;
            if (count === 0) return null;
            return (
              <button
                key={type}
                type="button"
                onClick={() => setTypeFilter(typeFilter === type ? "all" : type)}
                className={`rounded-lg border px-2.5 py-1 text-meta font-semibold transition ${
                  typeFilter === type
                    ? "border-ink-900 bg-ink-900 text-paper-50"
                    : "border-ink-900/10 bg-paper-50/70 text-ink-600 hover:bg-paper-50"
                }`}
              >
                {NOTE_TYPE_META[type].label} ({count})
              </button>
            );
          })}
          {typeFilter === "mistake" && (
            <button
              type="button"
              data-testid="mistake-unmastered-toggle"
              aria-pressed={unmasteredOnly}
              title="未掌握 = 还没有关联闪卡，或关联闪卡尚未进入复习阶段"
              onClick={() => setUnmasteredOnly((value) => !value)}
              className={`rounded-lg border px-2.5 py-1 text-meta font-semibold transition ${
                unmasteredOnly
                  ? "border-vermilion-500/40 bg-vermilion-500/15 text-vermilion-600"
                  : "border-ink-900/10 bg-paper-50/70 text-ink-600 hover:bg-paper-50"
              }`}
            >
              只看未掌握 ({unmasteredMistakeCount})
            </button>
          )}
          {allTags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
              className={`rounded-md border px-2 py-0.5 text-meta font-medium transition ${
                tagFilter === tag
                  ? "border-amber-500/40 bg-amber-400/25 text-amber-800"
                  : "border-ink-900/10 bg-ink-900/[0.03] text-ink-500 hover:text-ink-800"
              }`}
            >
              #{tag}
            </button>
          ))}
        </div>
      )}

      {searchActive && (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-meta leading-relaxed text-ink-400">
          <span className="chip border-amber-500/30 bg-amber-400/[0.16] text-amber-600">
            全文检索
          </span>
          <span>
            {searchLoading
              ? "正在检索…"
              : `在${selectedCourse ? `「${selectedCourse.name}」` : "全部课程"}中命中 ${searchHits.length} 条`}
          </span>
        </p>
      )}

      <div className={isMasterDetail ? "" : "mt-4"}>
        {isMasterDetail ? (
          filteredNotes.length === 0 ? (
            <div
              data-testid="note-master-empty"
              className="rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-3 py-5 text-center"
            >
              <p className="text-xs font-semibold text-ink-800">当前筛选条件下没有笔记</p>
              <p className="mt-1 text-meta leading-relaxed text-ink-400">可清除类型或标签筛选查看全部笔记。</p>
              <button
                type="button"
                onClick={() => {
                  setTypeFilter("all");
                  setTagFilter(null);
                }}
                className="btn-secondary mx-auto mt-2.5 !px-3 !py-1.5 text-xs"
              >
                清除筛选
              </button>
            </div>
          ) : (
            <div className="space-y-1.5" data-testid="note-master-list">
              {filteredNotes.map((note) => {
                const typeMeta = NOTE_TYPE_META[note.noteType] ?? NOTE_TYPE_META.note;
                const isMistake = note.noteType === "mistake";
                const mastery = isMistake ? mistakeMastery(note.id, flashcards) : null;
                const active = selectedNote?.id === note.id;
                const summary = note.contentMd.replace(/\s+/g, " ").trim().slice(0, 72);
                return (
                  <button
                    key={note.id}
                    type="button"
                    data-testid={`note-list-item-${note.id}`}
                    data-note-id={note.id}
                    data-active={active ? "true" : "false"}
                    onClick={() => {
                      setSelectedNoteId(note.id);
                      setEditingId(null);
                      setConfirmingId(null);
                      setFormOpen(false);
                    }}
                    className={`block w-full rounded-xl border px-2.5 py-2 text-left transition ${
                      active
                        ? "border-ocean-500 bg-ocean-500/[0.08] ring-1 ring-ocean-500/30"
                        : "border-ink-900/10 bg-paper-50/70 hover:border-ink-900/20 hover:bg-paper-50"
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className={`chip ${typeMeta.pill}`}>{typeMeta.label}</span>
                      {isMistake && mastery && (
                        <span
                          data-testid="note-list-mistake-state"
                          data-state={mastery.state}
                          className={`chip ${
                            mastery.state === "mastered"
                              ? "border-emerald-600/25 bg-emerald-500/10 text-emerald-700"
                              : mastery.state === "learning"
                                ? "border-amber-500/30 bg-amber-400/15 text-amber-700"
                                : "border-vermilion-500/30 bg-vermilion-500/10 text-vermilion-600"
                          }`}
                        >
                          {mastery.state === "mastered" ? "已掌握" : mastery.state === "learning" ? "复习中" : "未掌握"}
                        </span>
                      )}
                      <span className="ml-auto shrink-0 text-meta text-ink-400">
                        {formatRelativeTime(note.updatedAt)}
                      </span>
                    </span>
                    <span className={`mt-1 block truncate text-xs font-bold ${active ? "text-ocean-800" : "text-ink-900"}`}>
                      {note.title}
                    </span>
                    <span className="mt-0.5 block line-clamp-1 text-meta text-ink-500">
                      {summary || "（暂无正文）"}
                    </span>
                    {note.tags.length > 0 && (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {note.tags.slice(0, 3).map((tag) => (
                          <span
                            key={tag}
                            className="rounded bg-ink-900/[0.045] px-1.5 py-0.5 text-meta font-medium text-ink-500"
                          >
                            #{tag}
                          </span>
                        ))}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )
        ) : searchActive ? (
          searchLoading && searchHits.length === 0 ? (
            <div className="space-y-2.5">
              <CardSkeleton />
              <CardSkeleton />
            </div>
          ) : searchHits.length === 0 && extraHits.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-4 py-8 text-center">
              <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-ink-900/[0.05] text-ink-500">
                <SearchIcon className="h-5 w-5" />
              </span>
              <p className="mt-3 text-sm font-semibold text-ink-800">
                没有找到匹配「{searchQuery.trim()}」的笔记
              </p>
              <p className="mx-auto mt-1 max-w-sm text-body leading-relaxed text-ink-400">
                {selectedCourse
                  ? "当前只在这门课中检索。可以切到全部课程再试一次，或换一个更短的关键词。"
                  : "换一个关键词试试，也可以切换课程范围重新检索。"}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {selectedCourseId && (
                  <button
                    type="button"
                    onClick={() => onSelectCourse(null)}
                    className="btn-primary !px-3.5 !py-2 text-xs"
                  >
                    在全部课程中搜索
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSearchQueryChange("")}
                  className="btn-secondary !px-3.5 !py-2 text-xs"
                >
                  清空搜索
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {searchHits.map((hit) => (
                <article
                  key={hit.note.id}
                  onClick={(event) => {
                    if (isInteractiveTarget(event.target) || hasTextSelection()) return;
                    onSelectCourse(hit.note.courseId);
                    onSearchQueryChange("");
                  }}
                  className="cursor-pointer rounded-2xl border border-ink-900/10 bg-paper-50/70 p-4 transition duration-150 hover:border-ink-900/20 hover:bg-paper-50 hover:shadow-card"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="chip border-amber-500/30 bg-amber-400/[0.16] text-amber-600">
                          检索命中
                        </span>
                        <span className="chip border-ink-900/10 bg-paper-50/70 text-ink-500">
                          {courseName(hit.note.courseId)}
                        </span>
                        <span className="inline-flex items-center gap-1 text-meta text-ink-400">
                          <ClockIcon className="h-3 w-3" />
                          {formatRelativeTime(hit.note.updatedAt)}
                        </span>
                      </div>
                      <h3 className="mt-2 font-display text-card-title font-bold leading-snug text-ink-900">
                        {hit.note.title}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectCourse(hit.note.courseId);
                        onSearchQueryChange("");
                      }}
                      title="跳到该课程并清空搜索"
                      className="btn-secondary shrink-0 !min-h-[36px] !px-3 !py-1.5 text-xs"
                    >
                      <ArrowUpRightIcon className="h-3.5 w-3.5" />
                      定位
                    </button>
                  </div>
                  <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-ink-600">
                    <RichText text={hit.snippet} />
                  </p>
                  {hit.note.tags.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {hit.note.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md bg-ink-900/[0.045] px-2 py-0.5 text-meta font-medium text-ink-500"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </article>
              ))}
              {extraHits.length > 0 && (
                <div data-testid="search-extra-hits" className="space-y-2">
                  <p className="flex flex-wrap items-center gap-x-2 text-meta text-ink-400">
                    <span className="chip border-ink-900/10 bg-ink-50 text-ink-500">其他命中</span>
                    <span>闪卡 / 摘录 / 文档 / 批注 {extraHits.length} 条</span>
                  </p>
                  {extraHits.map((hit) => {
                    const meta = EXTRA_KIND_META[hit.kind] ?? { label: hit.kind, hint: "打开" };
                    return (
                      <button
                        key={`${hit.kind}-${hit.id}`}
                        type="button"
                        data-testid={`search-extra-${hit.kind}`}
                        title={meta.hint}
                        onClick={() => onOpenExtraHit?.(hit)}
                        className="block w-full rounded-2xl border border-ink-900/10 bg-paper-50/60 px-4 py-3 text-left transition duration-150 hover:border-ink-900/20 hover:bg-paper-50 hover:shadow-card"
                      >
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="chip border-amber-500/30 bg-amber-400/[0.16] text-amber-600">
                            {meta.label}
                          </span>
                          <span className="chip border-ink-900/10 bg-paper-50/70 text-ink-500">
                            {hit.courseName}
                          </span>
                          {hit.pageNumber != null && (
                            <span className="text-meta text-ink-400">第 {hit.pageNumber} 页</span>
                          )}
                        </span>
                        <span className="mt-1.5 block truncate text-sm font-semibold text-ink-800">
                          {hit.title}
                        </span>
                        {hit.kind !== "document" && hit.snippet && (
                          <span className="mt-1 block line-clamp-2 text-body leading-relaxed text-ink-500">
                            {hit.snippet}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )
        ) : notesLoading && notes.length === 0 ? (
          <div className="space-y-2.5">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : filteredNotes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-4 py-8 text-center">
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-ink-900/[0.05] text-ink-500">
              <PenLineIcon className="h-5 w-5" />
            </span>
            <p className="mt-3 text-sm font-semibold text-ink-800">
              {courses.length === 0
                ? "先创建一门课程"
                : notes.length > 0
                  ? "当前筛选条件下没有笔记"
                  : "这个范围里还没有笔记"}
            </p>
            <p className="mx-auto mt-1 max-w-sm text-body leading-relaxed text-ink-400">
              {courses.length === 0
                ? "笔记必须归属于某门课程。先在左侧创建课程，或载入示例数据。"
                : notes.length > 0
                  ? "可以清除类型或标签筛选，查看全部笔记。"
                  : "点击右上角「写笔记」开始记录，或用上方搜索框检索已有内容。"}
            </p>
            {notes.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setTypeFilter("all");
                  setTagFilter(null);
                }}
                className="btn-secondary mx-auto mt-4 !px-4 !py-2 text-xs"
              >
                清除筛选
              </button>
            ) : (
              courses.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFormOpen(true)}
                  className="btn-primary mx-auto mt-4 !px-4 !py-2 text-xs"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  写第一篇笔记
                </button>
              )
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredNotes.map((note) => {
              const typeMeta = NOTE_TYPE_META[note.noteType] ?? NOTE_TYPE_META.note;
              const isMistake = note.noteType === "mistake";
              const mistakeTags = isMistake ? splitMistakeTags(note.tags) : { reasons: [], other: note.tags };
              const mastery = isMistake ? mistakeMastery(note.id, flashcards) : null;
              const confirming = confirmingId === note.id;
              const deleting = deletingId === note.id;
              const backlinks = backlinksByNoteId.get(note.id) ?? [];
              const highlighted = highlightedNoteId === note.id;
              return (
                <article
                  id={`note-card-${note.id}`}
                  key={note.id}
                  data-note-id={note.id}
                  data-highlighted={highlighted ? "true" : "false"}
                  data-expanded={expandedNoteIds.has(note.id) ? "true" : "false"}
                  onClick={(event) => {
                    if (editingId === note.id || deleting) return;
                    if (isInteractiveTarget(event.target) || hasTextSelection()) return;
                    setEditInitialView("preview");
                    setEditingId(note.id);
                    setConfirmingId(null);
                  }}
                  className={`rounded-2xl border p-4 transition duration-200 hover:border-ink-900/20 hover:bg-paper-50 hover:shadow-card ${
                    editingId === note.id ? "" : "cursor-pointer"
                  } ${
                    highlighted
                      ? "border-ocean-500 bg-ocean-500/[0.06] ring-2 ring-ocean-500/30"
                      : "border-ink-900/10 bg-paper-50/70"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`chip ${typeMeta.pill}`}>{typeMeta.label}</span>
                        {isMistake && mastery && (
                          <span
                            data-testid="mistake-mastery"
                            data-state={mastery.state}
                            className={`chip ${
                              mastery.state === "mastered"
                                ? "border-emerald-600/25 bg-emerald-500/10 text-emerald-700"
                                : mastery.state === "learning"
                                  ? "border-amber-500/30 bg-amber-400/15 text-amber-700"
                                  : "border-vermilion-500/30 bg-vermilion-500/10 text-vermilion-600"
                            }`}
                          >
                            {mastery.state === "mastered"
                              ? `已掌握 · ${mastery.cardCount} 张闪卡`
                              : mastery.state === "learning"
                                ? `未掌握 · 复习中 ${mastery.cardCount} 张`
                                : "未掌握 · 尚无闪卡"}
                          </span>
                        )}
                        {mistakeTags.reasons.map((reason) => (
                          <span
                            key={reason}
                            className="chip border-vermilion-500/25 bg-vermilion-500/[0.07] text-vermilion-600"
                          >
                            错因：{reason}
                          </span>
                        ))}
                        {!selectedCourseId && (
                          <span className="chip border-ink-900/10 bg-paper-50/70 text-ink-500">
                            {courseName(note.courseId)}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 text-meta text-ink-400">
                          <ClockIcon className="h-3 w-3" />
                          {formatRelativeTime(note.updatedAt)}
                        </span>
                      </div>
                      <h3
                        className="mt-2 font-display text-card-title font-bold leading-snug text-ink-900"
                        title={editingId === note.id ? undefined : "点击卡片阅读完整排版（可切分屏/源码编辑）"}
                      >
                        {note.title}
                      </h3>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <SpeakButton
                        text={`${note.title}。\n${note.contentMd}`}
                        label={`朗读笔记「${note.title}」`}
                      />
                      {onCreateFlashcard && (
                        <button
                          type="button"
                          data-testid={`note-to-flashcard-${note.id}`}
                          aria-label={`把笔记「${note.title}」生成闪卡`}
                          title="生成闪卡"
                          disabled={deleting}
                          onClick={() => {
                            setFlashcardSourceNote(note);
                            setEditingId(null);
                            setConfirmingId(null);
                          }}
                          className="icon-btn hover:!text-amber-600"
                        >
                          <SparkleIcon className="h-4 w-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`版本历史 ${note.title}`}
                        title="查看版本历史"
                        disabled={deleting}
                        onClick={() => {
                          setHistoryNoteId(note.id);
                          setEditingId(null);
                          setConfirmingId(null);
                        }}
                        className="icon-btn hover:!text-ocean-600"
                      >
                        <ClockIcon className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`编辑笔记 ${note.title}`}
                        aria-expanded={editingId === note.id}
                        disabled={deleting}
                        onClick={() => {
                          setEditInitialView("split");
                          setEditingId(editingId === note.id ? null : note.id);
                          setConfirmingId(null);
                        }}
                        className={`icon-btn ${
                          editingId === note.id
                            ? "bg-ocean-500/10 !text-ocean-600"
                            : "hover:!text-ocean-600"
                        }`}
                      >
                        <PenLineIcon className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`删除笔记 ${note.title}`}
                        aria-expanded={confirming}
                        title={confirming ? "2 秒内再点一次直接删除" : "删除笔记"}
                        disabled={deleting}
                        onClick={() => {
                          setEditingId(null);
                          requestDelete(note.id);
                        }}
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

                  {editingId === note.id ? (
                    <NoteEditForm
                      key={note.id}
                      note={note}
                      initialView={editInitialView}
                      onCancel={() => setEditingId(null)}
                      onSave={handleUpdate}
                    />
                  ) : (
                    <>
                      {note.contentMd.trim() ? (
                        <NoteMarkdownPreview
                          markdown={note.contentMd}
                          onWikilinkClick={jumpToWikilink}
                          reciteMode={reciteMode}
                          expanded={expandedNoteIds.has(note.id)}
                          onToggleChecklist={(lineIndex) => {
                            const next = toggleChecklistLine(note.contentMd, lineIndex);
                            if (next !== note.contentMd) {
                              void onUpdateNote({ id: note.id, contentMd: next });
                            }
                          }}
                          onToggle={() =>
                            setExpandedNoteIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(note.id)) next.delete(note.id);
                              else next.add(note.id);
                              return next;
                            })
                          }
                        />
                      ) : (
                        <p className="mt-2 text-sm italic text-ink-300">（暂无正文）</p>
                      )}

                      {backlinks.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-meta text-ink-400">
                          <span>被 {backlinks.length} 篇引用：</span>
                          {backlinks.map((refNote) => (
                            <button
                              key={refNote.id}
                              type="button"
                              onClick={() => jumpToWikilink(refNote.title)}
                              className="rounded-md border border-ocean-500/20 bg-ocean-500/[0.06] px-1.5 py-0.5 text-meta font-medium text-ocean-700 hover:bg-ocean-500/15"
                            >
                              {refNote.title}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1.5">
                          {mistakeTags.other.map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
                              className="rounded-md bg-ink-900/[0.045] px-2 py-0.5 text-meta font-medium text-ink-500 transition hover:bg-ink-900/10 hover:text-ink-800"
                            >
                              #{tag}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}

                  {confirming && (
                    <div className="mt-3 flex animate-fade-up flex-wrap items-center justify-between gap-2 rounded-xl border border-vermilion-500/20 bg-vermilion-500/[0.06] px-3 py-2 text-xs">
                      <span className="leading-relaxed text-ink-600">
                        确认删除「{note.title}」？删除后可通过提示栏撤销恢复。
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
                          onClick={() => handleDelete(note)}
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
      </div>
      {isMasterDetail && !showCreateForm && (
        selectedNote ? (
          <div data-testid="note-detail-column" className="col-start-2 row-start-1 min-w-0">
            {renderMasterDetail(selectedNote)}
          </div>
        ) : (
          <div
            data-testid="note-detail-column"
            className="col-start-2 row-start-1 min-w-0 rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-4 py-10 text-center text-xs text-ink-400"
          >
            选择左侧任意一篇笔记查看全文
          </div>
        )
      )}
      </div>
        </>
      )}
    </section>
    {flashcardSourceNote && onCreateFlashcard && (() => {
      const source = flashcardSourceNote;
      const draft = draftFlashcardFromNote(source);
      return (
        <FlashcardDraftModal
          sourceLabel={`笔记《${source.title || "未命名笔记"}》`}
          initialFront={draft.frontMd}
          initialBack={draft.backMd}
          onSave={(frontMd, backMd) =>
            onCreateFlashcard({
              courseId: source.courseId,
              noteId: source.id,
              frontMd,
              backMd,
              sourceType: "manual",
              tags: source.tags,
            })
          }
          onClose={() => setFlashcardSourceNote(null)}
        />
      );
    })()}
    {printOpen && (
      <NotePrintModal
        title={
          typeFilter === "mistake"
            ? `${selectedCourse ? selectedCourse.name : "全部课程"} · 错题复习卷`
            : `${selectedCourse ? selectedCourse.name : "全部课程"} · 笔记复习卷`
        }
        subtitle={
          [
            typeFilter === "all" ? "全部类型" : NOTE_TYPE_META[typeFilter]?.label ?? typeFilter,
            unmasteredOnly ? "仅未掌握" : null,
            tagFilter ? `标签：${tagFilter}` : null,
          ]
            .filter(Boolean)
            .join(" · ")
        }
        notes={filteredNotes}
        courseName={courseName}
        onClose={() => setPrintOpen(false)}
      />
    )}
    {mistakePrintOpen && (
      <NotePrintModal
        title={`${selectedCourse ? selectedCourse.name : "全部课程"} · 错题卷`}
        subtitle={[
          "错题重刷",
          unmasteredOnly ? "仅未掌握" : null,
          tagFilter ? `标签：${tagFilter}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        notes={mistakeNotesForPractice}
        courseName={courseName}
        initialMode="stem"
        onClose={() => setMistakePrintOpen(false)}
      />
    )}
    {practiceOpen && (
      <MistakePracticeModal
        notes={practiceOverride ?? mistakeNotesForPractice}
        courses={courses}
        flashcards={flashcards}
        onCreateFlashcard={onCreateFlashcard}
        onReviewFlashcard={onReviewFlashcard}
        onUpdateNote={onUpdateNote}
        onOpenDocPage={onOpenDocPage}
        onToast={onToast}
        onClose={() => {
          setPracticeOpen(false);
          setPracticeOverride(null);
        }}
      />
    )}
    {historyNote && (
      <NoteHistoryModal
        note={historyNote}
        onClose={() => setHistoryNoteId(null)}
        onRestored={(restored) => {
          setHistoryNoteId(null);
          onNoteRestored?.(restored);
        }}
      />
    )}
    </>
  );
}
