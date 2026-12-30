/* eslint-disable @typescript-eslint/no-explicit-any */
// 协同侧栏（笔记 / AI 助教 / 闪卡）状态与操作：边读边记、AI 结果落笔记或闪卡、快捷建卡、侧栏沉浸复习。
import { useEffect, useMemo, useState } from "react";
import { api, type Note } from "../../lib/api";
import { errorDetail } from "../../lib/format";

export interface useSideWorkbenchDeps {
  document: any;
  notesProp?: any[];
  pageNumber: any;
  onDataChanged: any;
  flashcards: any[];
  selectedText: any;
  selectionSnapshotRef: any;
  setSelectedText: (value: any) => void;
  setQuickLookupOpen: (value: any) => void;
  setSelectionMistakeOpen: (value: any) => void;
  setVocabOpen: (value: any) => void;
  onSaveAsNote: any;
  onToast: any;
  onSaveAsFlashcard: any;
  onCreateFlashcard: any;
  onReviewFlashcard: any;
}

export interface useSideWorkbenchResult {
  handleNewSideNote: any;
  handleSelectSideNote: any;
  handleSaveSideNote: any;
  persistSideNote: any;
  courseFlashcards: any;
  docSourceLink: any;
  fcReviewCard: any;
  openSidePaneTab: any;
  askAiAboutSelection: any;
  handleSideAiSaveNote: any;
  handleSideAiSaveFlashcard: any;
  handleSaveQuickFlashcard: any;
  startSideFlashcardReview: any;
  rateSideFlashcard: any;
  notePaneOpen: any;
  setNotePaneOpen: any;
  sidePaneTab: any;
  setSidePaneTab: any;
  courseNotes: any;
  activeNoteId: any;
  noteTitle: any;
  setNoteTitle: any;
  noteContent: any;
  setNoteContent: any;
  noteSaving: any;
  setNoteSaving: any;
  noteStatus: any;
  setNoteStatus: any;
  notePreview: any;
  setNotePreview: any;
  aiPromptSeed: any;
  fcFormOpen: any;
  setFcFormOpen: any;
  fcFront: any;
  setFcFront: any;
  fcBack: any;
  setFcBack: any;
  fcSaving: any;
  fcNotice: any;
  setFcNotice: any;
  fcReviewOpen: any;
  setFcReviewOpen: any;
  fcReviewQueue: any;
  setFcReviewQueue: any;
  fcReviewIndex: any;
  setFcReviewIndex: any;
  fcReviewFlipped: any;
  setFcReviewFlipped: any;
  fcReviewBusy: any;
}

export function useSideWorkbench(props: useSideWorkbenchDeps): useSideWorkbenchResult {
  const {
    document,
    notesProp,
    pageNumber,
    onDataChanged,
    flashcards,
    selectedText,
    selectionSnapshotRef,
    setSelectedText,
    setQuickLookupOpen,
    setSelectionMistakeOpen,
    setVocabOpen,
    onSaveAsNote,
    onToast,
    onSaveAsFlashcard,
    onCreateFlashcard,
    onReviewFlashcard,
  } = props;
  const [notePaneOpen, setNotePaneOpen] = useState(false);
  const [sidePaneTab, setSidePaneTab] = useState<"notes" | "ai" | "flashcards">("notes");
  const [courseNotes, setCourseNotes] = useState<Note[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteStatus, setNoteStatus] = useState<string | null>(null);
  const [notePreview, setNotePreview] = useState(false);
  // AI 助教：从划词条 / 当前页带入提问，自动切到 AI 页签
  const [aiPromptSeed, setAiPromptSeed] = useState<{ text: string; nonce: number } | null>(null);
  // 闪卡页签：快捷新建（自动绑定当前文档页码）+ 侧栏内沉浸复习
  const [fcFormOpen, setFcFormOpen] = useState(false);
  const [fcFront, setFcFront] = useState("");
  const [fcBack, setFcBack] = useState("");
  const [fcSaving, setFcSaving] = useState(false);
  const [fcNotice, setFcNotice] = useState<string | null>(null);
  const [fcReviewOpen, setFcReviewOpen] = useState(false);
  const [fcReviewQueue, setFcReviewQueue] = useState<string[]>([]);
  const [fcReviewIndex, setFcReviewIndex] = useState(0);
  const [fcReviewFlipped, setFcReviewFlipped] = useState(false);
  const [fcReviewBusy, setFcReviewBusy] = useState(false);

  useEffect(() => {
    if (!notePaneOpen) return;
    let cancelled = false;
    api
      .listNotes(document.courseId)
      .then((list) => {
        if (cancelled) return;
        setCourseNotes(list);
      })
      .catch(() => {
        // 接口不可用时退回 App 透传的笔记列表
        if (cancelled) return;
        if (notesProp) {
          setCourseNotes(notesProp.filter((note) => note.courseId === document.courseId));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [notePaneOpen, document.courseId, notesProp]);

  const handleNewSideNote = () => {
    setActiveNoteId(null);
    setNoteTitle(`${document.title.slice(0, 28)} · p.${pageNumber} 笔记`);
    setNoteContent("");
    setNoteStatus(null);
    setNotePreview(false);
  };

  const handleSelectSideNote = (noteId: string) => {
    if (!noteId) {
      handleNewSideNote();
      return;
    }
    const found = courseNotes.find((n) => n.id === noteId);
    if (!found) return;
    setActiveNoteId(found.id);
    setNoteTitle(found.title);
    setNoteContent(found.contentMd);
    setNoteStatus(null);
    // Notes that already contain images open straight in rendered preview so the
    // screenshot is visible instead of raw `![...](noteforge-clip://...)` text.
    setNotePreview(/!\[[^\]]*\]\([^)]+\)/.test(found.contentMd));
  };

  const handleSaveSideNote = async () => {
    if (noteSaving) return;
    setNoteSaving(true);
    setNoteStatus(null);
    try {
      const status = await persistSideNote(noteTitle, noteContent, activeNoteId, pageNumber);
      setNoteStatus(status);
    } catch (err) {
      setNoteStatus(`保存失败：${errorDetail(err)}`);
    } finally {
      setNoteSaving(false);
    }
  };

  const persistSideNote = async (
    titleInput: string,
    contentInput: string,
    activeId: string | null,
    fallbackPage: number,
  ): Promise<string> => {
    const title =
      titleInput.trim() || `${document.title.slice(0, 28)} · p.${fallbackPage} 笔记`;
    if (activeId) {
      const updated = await api.updateNote({
        id: activeId,
        title,
        contentMd: contentInput,
      });
      setCourseNotes((prev) =>
        prev.some((n) => n.id === updated.id)
          ? prev.map((n) => (n.id === updated.id ? updated : n))
          : [updated, ...prev],
      );
      setActiveNoteId(updated.id);
      setNoteTitle(updated.title);
      setNoteContent(updated.contentMd);
      onDataChanged?.();
      return "已保存";
    }
    const created = await api.createNote({
      courseId: document.courseId,
      title,
      contentMd: contentInput,
      noteType: "note",
      documentId: document.id,
    });
    setActiveNoteId(created.id);
    setNoteTitle(created.title);
    setNoteContent(created.contentMd);
    setCourseNotes((prev) => [created, ...prev]);
    onDataChanged?.();
    return "已新建并保存";
  };

  // ---- 协同侧栏：AI 助教 / 闪卡 -------------------------------------------
  const courseFlashcards = useMemo(
    () => flashcards.filter((card) => card.courseId === document.courseId),
    [flashcards, document.courseId],
  );
  const docSourceLink = `[[doc:${document.id}#${pageNumber}]]`;
  const fcReviewCard =
    fcReviewOpen && fcReviewIndex < fcReviewQueue.length
      ? courseFlashcards.find((card) => card.id === fcReviewQueue[fcReviewIndex]) ?? null
      : null;

  const openSidePaneTab = (tab: "notes" | "ai" | "flashcards") => {
    setSidePaneTab(tab);
    setNotePaneOpen(true);
    if (tab === "notes" && !activeNoteId && !noteTitle.trim()) {
      setNoteTitle(`${document.title.slice(0, 28)} · p.${pageNumber} 笔记`);
    }
  };

  const openAiWithPrompt = (text: string) => {
    setAiPromptSeed((prev) => ({ text, nonce: (prev?.nonce ?? 0) + 1 }));
    openSidePaneTab("ai");
  };

  const askAiAboutSelection = () => {
    const text = selectedText.trim();
    if (!text) return;
    const snap = selectionSnapshotRef.current;
    const page = snap && snap.text === text ? snap.pageNumber : pageNumber;
    openAiWithPrompt(
      `我在阅读《${document.title}》第 ${page} 页时选中了下面这段内容，请结合上下文帮我讲解：\n「${text}」`,
    );
    setSelectedText("");
    selectionSnapshotRef.current = null;
    setQuickLookupOpen(false);
    setSelectionMistakeOpen(false);
    setVocabOpen(false);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
  };

  const handleSideAiSaveNote = async (courseId: string, title: string, contentMd: string) => {
    try {
      const ok = onSaveAsNote
        ? await onSaveAsNote(courseId, title, contentMd)
        : Boolean(await api.createNote({ courseId, title, contentMd, noteType: "summary" }));
      if (ok) {
        void api
          .listNotes(document.courseId)
          .then((list) => setCourseNotes(list))
          .catch(() => {});
        onDataChanged?.();
      }
      return ok;
    } catch (err) {
      onToast?.("error", `保存笔记失败：${errorDetail(err)}`);
      return false;
    }
  };

  const handleSideAiSaveFlashcard = async (courseId: string, frontMd: string, backMd: string) => {
    if (onSaveAsFlashcard) {
      const ok = await onSaveAsFlashcard(courseId, frontMd, backMd);
      if (ok) onDataChanged?.();
      return ok;
    }
    if (onCreateFlashcard) {
      const ok = await onCreateFlashcard({ courseId, frontMd, backMd, sourceType: "qa" });
      if (ok) onDataChanged?.();
      return ok;
    }
    return false;
  };

  const handleSaveQuickFlashcard = async () => {
    const front = fcFront.trim();
    const backRaw = fcBack.trim();
    if (!front || !backRaw || fcSaving) return;
    if (!onCreateFlashcard) {
      setFcNotice("当前环境不支持新建闪卡");
      return;
    }
    setFcSaving(true);
    setFcNotice(null);
    try {
      const backMd = backRaw.includes(docSourceLink) ? backRaw : `${backRaw}\n\n${docSourceLink}`;
      const ok = await onCreateFlashcard({
        courseId: document.courseId,
        frontMd: front,
        backMd,
        sourceType: "manual",
      });
      if (ok) {
        setFcFront("");
        setFcBack("");
        setFcFormOpen(false);
        setFcNotice("已新建闪卡，并绑定当前文档页码");
        onDataChanged?.();
      } else {
        setFcNotice("新建闪卡失败");
      }
    } catch (err) {
      setFcNotice(`新建闪卡失败：${errorDetail(err)}`);
    } finally {
      setFcSaving(false);
    }
  };

  const startSideFlashcardReview = () => {
    const due = courseFlashcards.filter(
      (card) => !card.due || new Date(card.due).getTime() <= Date.now(),
    );
    const pool = due.length > 0 ? due : courseFlashcards;
    if (pool.length === 0) return;
    setFcReviewQueue(pool.map((card) => card.id));
    setFcReviewIndex(0);
    setFcReviewFlipped(false);
    setFcReviewOpen(true);
  };

  const rateSideFlashcard = async (rating: 1 | 2 | 3 | 4) => {
    if (!fcReviewCard || fcReviewBusy || !onReviewFlashcard) return;
    setFcReviewBusy(true);
    try {
      const ok = await onReviewFlashcard({ id: fcReviewCard.id, rating });
      if (ok) {
        setFcReviewIndex((idx) => idx + 1);
        setFcReviewFlipped(false);
        onDataChanged?.();
      }
    } finally {
      setFcReviewBusy(false);
    }
  };

  return { handleNewSideNote, handleSelectSideNote, handleSaveSideNote, persistSideNote, courseFlashcards, docSourceLink, fcReviewCard, openSidePaneTab, askAiAboutSelection, handleSideAiSaveNote, handleSideAiSaveFlashcard, handleSaveQuickFlashcard, startSideFlashcardReview, rateSideFlashcard, notePaneOpen, setNotePaneOpen, sidePaneTab, setSidePaneTab, courseNotes, activeNoteId, noteTitle, setNoteTitle, noteContent, setNoteContent, noteSaving, setNoteSaving, noteStatus, setNoteStatus, notePreview, setNotePreview, aiPromptSeed, fcFormOpen, setFcFormOpen, fcFront, setFcFront, fcBack, setFcBack, fcSaving, fcNotice, setFcNotice, fcReviewOpen, setFcReviewOpen, fcReviewQueue, setFcReviewQueue, fcReviewIndex, setFcReviewIndex, fcReviewFlipped, setFcReviewFlipped, fcReviewBusy };
}
