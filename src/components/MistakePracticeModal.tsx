import { useEffect, useMemo, useState } from "react";
import type {
  Course,
  CreateFlashcardInput,
  Flashcard,
  Note,
  ReviewFlashcardInput,
  UpdateNoteInput,
} from "../lib/api";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { parseDocWikilink } from "../lib/harness";
import {
  buildMistakeNoteDraft,
  mistakeMastery,
  splitMistakeContent,
  splitMistakeTags,
} from "../lib/mistake";
import { MarkdownBody } from "./NotePanel";
import { CheckIcon, LoaderIcon, SparkleIcon, XIcon } from "./Icons";

export interface MistakePracticeModalProps {
  notes: Note[];
  courses: Course[];
  flashcards: Flashcard[];
  onCreateFlashcard?: (input: CreateFlashcardInput) => Promise<boolean | Flashcard | null>;
  onReviewFlashcard?: (input: ReviewFlashcardInput) => Promise<boolean>;
  onUpdateNote?: (input: UpdateNoteInput) => Promise<boolean>;
  onOpenDocPage?: (docId: string, page?: number) => void;
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
  onClose: () => void;
}

type Rating = 1 | 2 | 3 | 4;

const RATINGS: Array<{
  value: Rating;
  label: string;
  hint: string;
  className: string;
}> = [
  {
    value: 1,
    label: "重来",
    hint: "完全不会",
    className: "border-vermilion-500/35 bg-vermilion-500/10 text-vermilion-600 hover:bg-vermilion-500/20",
  },
  {
    value: 2,
    label: "困难",
    hint: "勉强想起",
    className: "border-amber-500/40 bg-amber-400/15 text-amber-800 hover:bg-amber-400/25",
  },
  {
    value: 3,
    label: "良好",
    hint: "正确完成",
    className: "border-ocean-500/35 bg-ocean-500/12 text-ocean-700 hover:bg-ocean-500/20",
  },
  {
    value: 4,
    label: "容易",
    hint: "轻松秒杀",
    className: "border-emerald-600/30 bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/20",
  },
];

/**
 * v1.3 Batch 2 错题重刷台：先遮盖解析重做（支持自测草稿），揭晓解析后按 1–4
 * 评分联动 FSRS；尚无关联闪卡的错题会自动建卡并立即排程。
 */
export function MistakePracticeModal({
  notes,
  courses,
  flashcards,
  onCreateFlashcard,
  onReviewFlashcard,
  onUpdateNote,
  onOpenDocPage,
  onToast,
  onClose,
}: MistakePracticeModalProps) {
  const [queue, setQueue] = useState<Note[]>(() => notes.slice());
  const [initialMastered] = useState(
    () =>
      notes.filter((note) => mistakeMastery(note.id, flashcards).state === "mastered").length,
  );
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<"stem" | "solution">("stem");
  const [draft, setDraft] = useState("");
  const [draftOpen, setDraftOpen] = useState(false);
  const [supplement, setSupplement] = useState("");
  const [savingSupplement, setSavingSupplement] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ratedMap, setRatedMap] = useState<Partial<Record<string, Rating>>>({});
  const [finished, setFinished] = useState(false);

  const current = finished ? null : queue[index] ?? null;

  const split = useMemo(
    () =>
      current
        ? splitMistakeContent(current.contentMd)
        : { stemMd: "", solutionMd: "" },
    [current],
  );

  const docLink = useMemo(() => {
    if (!current) return null;
    const match = /\[\[(doc:[^\]]+)\]\]/.exec(current.contentMd);
    if (!match) return null;
    return parseDocWikilink(match[1]);
  }, [current]);

  const reasons = useMemo(
    () => (current ? splitMistakeTags(current.tags).reasons : []),
    [current],
  );

  const courseName = current
    ? courses.find((course) => course.id === current.courseId)?.name ?? "未知课程"
    : "";

  const mastery = current
    ? mistakeMastery(current.id, flashcards)
    : { state: "none" as const, cardCount: 0 };
  const masteryLabel =
    mastery.state === "mastered"
      ? `已掌握 · ${mastery.cardCount} 张闪卡`
      : mastery.state === "learning"
        ? `未掌握 · 复习中 ${mastery.cardCount} 张`
        : "未掌握 · 尚无闪卡";

  const practicedCount = Object.keys(ratedMap).length;

  const summaryMastered = useMemo(() => {
    return queue.reduce((count, note) => {
      const state = mistakeMastery(note.id, flashcards).state;
      const rating = ratedMap[note.id];
      if (state === "mastered" || (rating !== undefined && rating >= 3)) return count + 1;
      return count;
    }, 0);
  }, [queue, flashcards, ratedMap]);
  const improved = Math.max(0, summaryMastered - initialMastered);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (finished) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      if ((event.code === "Space" || event.key === " ") && phase === "stem") {
        event.preventDefault();
        setPhase("solution");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase, finished, onClose]);

  const handleSaveSupplement = async () => {
    if (!current || savingSupplement) return;
    const text = supplement.trim();
    if (!text) return;
    setSavingSupplement(true);
    setError(null);
    try {
      const rawDocLink = /\[\[(doc:[^\]]+)\]\]/.exec(current.contentMd)?.[1];
      const draftNote = buildMistakeNoteDraft({
        title: current.title,
        stemMd: split.stemMd,
        solutionMd: text,
        docLink: rawDocLink,
        extraTags: current.tags,
      });
      const input: UpdateNoteInput = {
        id: current.id,
        title: current.title,
        contentMd: draftNote.contentMd,
        tags: draftNote.tags,
      };
      let ok = false;
      if (onUpdateNote) {
        ok = await onUpdateNote(input);
      } else {
        try {
          await api.updateNote(input);
          ok = true;
        } catch {
          ok = false;
        }
      }
      if (!ok) throw new Error("保存解析失败");
      setQueue((prev) =>
        prev.map((note) =>
          note.id === current.id
            ? { ...note, contentMd: draftNote.contentMd, tags: draftNote.tags }
            : note,
        ),
      );
      setSupplement("");
      onToast?.("success", "解析已写回原错题笔记");
    } catch (err) {
      const message = errorMessage(err);
      setError(`保存解析失败：${message}`);
    } finally {
      setSavingSupplement(false);
    }
  };

  const handleRate = async (rating: Rating) => {
    if (busy || !current) return;
    setBusy(true);
    setError(null);
    try {
      const linked = flashcards.find((card) => card.noteId === current.id);
      let cardId = linked?.id ?? null;
      if (!cardId) {
        const input: CreateFlashcardInput = {
          courseId: current.courseId,
          noteId: current.id,
          frontMd: split.stemMd || current.title || "错题重刷",
          backMd: split.solutionMd || "（待补充解析）",
          sourceType: "manual",
          tags: current.tags,
        };
        let created: boolean | Flashcard | null = null;
        if (onCreateFlashcard) created = await onCreateFlashcard(input);
        if (created && typeof created === "object" && "id" in created) {
          cardId = created.id;
        } else if (created) {
          try {
            const list = await api.listFlashcards(current.courseId, false, 20000);
            cardId = list.find((card) => card.noteId === current.id)?.id ?? null;
          } catch {
            cardId = null;
          }
        }
        if (!cardId && !created) {
          const createdCard = await api.createFlashcard(input);
          cardId = createdCard.id;
        }
      }
      if (!cardId) throw new Error("未能创建关联闪卡");
      if (onReviewFlashcard) {
        const ok = await onReviewFlashcard({ id: cardId, rating });
        if (!ok) throw new Error("评分保存失败");
      } else {
        await api.reviewFlashcard({ id: cardId, rating });
      }
      setRatedMap((prev) => ({ ...prev, [current.id]: rating }));
      const ratingLabel = RATINGS.find((item) => item.value === rating)?.label ?? "";
      onToast?.("success", `已评分「${ratingLabel}」，FSRS 已排程`);
      if (index + 1 >= queue.length) {
        setFinished(true);
      } else {
        setIndex(index + 1);
        setPhase("stem");
        setDraft("");
        setDraftOpen(false);
        setSupplement("");
      }
    } catch (err) {
      const message = errorMessage(err);
      setError(`评分失败：${message}`);
      onToast?.("error", `评分失败：${message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="错题重刷"
      data-testid="mistake-practice-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/45 p-3 backdrop-blur-sm sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-ink-900/15 bg-paper-50 shadow-lift">
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-ink-900/10 bg-paper-100/90 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-bold text-ink-900">错题重刷台</h2>
              {!finished && current && (
                <span
                  data-testid="mistake-practice-progress"
                  className="chip border-vermilion-500/30 bg-vermilion-500/10 text-vermilion-600"
                >
                  错题重刷 · 第 {Math.min(index + 1, queue.length)} / {queue.length} 题
                </span>
              )}
            </div>
            {!finished && current && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-meta text-ink-500">
                <span
                  data-testid="mistake-practice-course"
                  className="chip border-ink-900/10 bg-paper-50/70 text-ink-600"
                >
                  {courseName}
                </span>
                {reasons.map((reason) => (
                  <span
                    key={reason}
                    data-testid="mistake-practice-reason"
                    className="chip border-vermilion-500/25 bg-vermilion-500/[0.07] text-vermilion-600"
                  >
                    错因：{reason}
                  </span>
                ))}
                <span
                  data-testid="mistake-practice-mastery"
                  data-state={mastery.state}
                  className={`chip ${
                    mastery.state === "mastered"
                      ? "border-emerald-600/25 bg-emerald-500/10 text-emerald-700"
                      : mastery.state === "learning"
                        ? "border-amber-500/30 bg-amber-400/15 text-amber-700"
                        : "border-vermilion-500/30 bg-vermilion-500/10 text-vermilion-600"
                  }`}
                >
                  {masteryLabel}
                </span>
                {docLink && (
                  <button
                    type="button"
                    data-testid="mistake-practice-source"
                    onClick={() => {
                      onOpenDocPage?.(docLink.docId, docLink.page ?? undefined);
                      onClose();
                    }}
                    className="chip border-ocean-500/30 bg-ocean-500/10 text-ocean-700 transition hover:bg-ocean-500/20"
                  >
                    原文{docLink.page ? ` P.${docLink.page}` : ""} ↗
                  </button>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            data-testid="mistake-practice-close"
            aria-label="关闭错题重刷"
            onClick={onClose}
            className="btn-ghost !px-2.5 !py-1.5 text-xs"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto bg-paper-200/40 p-4 sm:p-6">
          {queue.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-ink-900/15 bg-paper-50 p-8 text-center text-sm text-ink-500">
              当前没有可重刷的错题。
            </div>
          ) : finished ? (
            <div
              data-testid="mistake-practice-summary"
              className="rounded-2xl border border-ink-900/10 bg-paper-50 p-6 text-center"
            >
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-600/12 text-emerald-700">
                <CheckIcon className="h-5 w-5" />
              </span>
              <h3 className="mt-3 font-display text-xl font-bold text-ink-900">
                本轮错题重刷完成
              </h3>
              <p className="mt-1 text-meta text-ink-500">
                每道重刷过的错题都已进入 FSRS 记忆曲线
              </p>
              <div className="mx-auto mt-5 grid max-w-md grid-cols-2 gap-3">
                <div className="rounded-xl border border-ink-900/10 bg-paper-50 p-3">
                  <p className="text-meta text-ink-400">刷题数</p>
                  <p
                    data-testid="mistake-practice-count"
                    className="mt-1 font-display text-2xl font-bold text-ink-900"
                  >
                    {practicedCount} / {queue.length}
                  </p>
                </div>
                <div className="rounded-xl border border-ink-900/10 bg-paper-50 p-3">
                  <p className="text-meta text-ink-400">掌握提升</p>
                  <p
                    data-testid="mistake-practice-improved"
                    className="mt-1 font-display text-2xl font-bold text-emerald-700"
                  >
                    +{improved}{" "}
                    <span className="text-sm font-semibold text-ink-500">
                      已掌握 {summaryMastered}/{queue.length}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="mistake-practice-done"
                onClick={onClose}
                className="btn-primary mx-auto mt-5 !px-5 !py-2 text-sm"
              >
                返回错题本
              </button>
            </div>
          ) : current ? (
            <div className="space-y-4">
              <section className="rounded-2xl border border-ink-900/10 bg-paper-50 p-4 sm:p-5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-meta font-bold uppercase tracking-wider text-vermilion-600">
                    {phase === "stem" ? "阶段 1 · 遮盖解析重做" : "阶段 2 · 对照解析与评分"}
                  </span>
                  <button
                    type="button"
                    data-testid="mistake-draft-toggle"
                    aria-expanded={draftOpen}
                    onClick={() => setDraftOpen((open) => !open)}
                    className="text-meta font-semibold text-ocean-700 hover:underline"
                  >
                    {draftOpen ? "收起草稿框" : "自测草稿框"}
                  </button>
                </div>
                <div
                  data-testid="mistake-practice-stem"
                  className="text-sm leading-relaxed text-ink-900"
                >
                  <MarkdownBody
                    markdown={split.stemMd || current.title}
                    expanded={true}
                    className="text-ink-900"
                  />
                </div>
                {draftOpen && (
                  <div className="mt-3">
                    <textarea
                      data-testid="mistake-draft-input"
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      rows={4}
                      placeholder="在这里写思路、列式或关键步骤（仅自测，不会写入笔记）…"
                      className="w-full rounded-xl border border-ink-900/12 bg-paper-100/60 px-3 py-2 text-sm text-ink-800 outline-none focus:border-ocean-500/50"
                    />
                  </div>
                )}
                {phase === "stem" && (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-meta text-ink-400">
                      先独立作答，再揭晓解析；按{" "}
                      <kbd className="rounded border border-ink-900/15 bg-paper-100 px-1.5 py-0.5 font-mono text-[10px]">
                        Space
                      </kbd>{" "}
                      快速揭晓
                    </p>
                    <button
                      type="button"
                      data-testid="mistake-reveal-btn"
                      onClick={() => setPhase("solution")}
                      className="btn-primary !px-4 !py-2 text-sm"
                    >
                      <SparkleIcon className="h-4 w-4" />
                      揭晓解析
                    </button>
                  </div>
                )}
              </section>

              {phase === "solution" && (
                <section
                  data-testid="mistake-practice-solution"
                  className="rounded-2xl border border-ocean-500/25 bg-ocean-500/[0.05] p-4 sm:p-5"
                >
                  <div className="mb-2 flex items-center gap-2">
                    <span className="grid h-6 w-6 place-items-center rounded-lg bg-ocean-500/15 text-ocean-700">
                      <CheckIcon className="h-3.5 w-3.5" />
                    </span>
                    <h3 className="font-display text-base font-bold text-ink-900">
                      解析与答案
                    </h3>
                  </div>
                  {split.solutionMd ? (
                    <div
                      data-testid="mistake-solution-body"
                      className="text-sm leading-relaxed text-ink-800"
                    >
                      <MarkdownBody
                        markdown={split.solutionMd}
                        expanded={true}
                        className="text-ink-800"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-meta text-ink-500">
                        这道错题还没有解析，可以现在补充并写回原错题笔记：
                      </p>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          data-testid="mistake-supplement-input"
                          value={supplement}
                          onChange={(event) => setSupplement(event.target.value)}
                          placeholder="输入解析 / 正确思路…"
                          className="min-h-[38px] flex-1 rounded-xl border border-ink-900/12 bg-paper-50 px-3 text-sm text-ink-800 outline-none focus:border-ocean-500/50"
                        />
                        <button
                          type="button"
                          data-testid="mistake-supplement-save"
                          disabled={savingSupplement || !supplement.trim()}
                          onClick={() => void handleSaveSupplement()}
                          className="btn-secondary !px-3.5 !py-2 text-xs disabled:opacity-50"
                        >
                          {savingSupplement ? "保存中…" : "保存解析"}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="mt-5 border-t border-ocean-500/15 pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-label font-bold text-ink-900">
                          给这道题打分（联动 FSRS）
                        </p>
                        <p className="text-meta text-ink-400">
                          评分后自动进入下一题；尚无关联闪卡时会自动建卡并立即排程
                        </p>
                      </div>
                      {ratedMap[current.id] && (
                        <span className="chip border-emerald-600/25 bg-emerald-500/10 text-emerald-700">
                          本轮已评：
                          {RATINGS.find((item) => item.value === ratedMap[current.id])?.label}
                        </span>
                      )}
                    </div>
                    <div
                      data-testid="mistake-rating-buttons"
                      className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
                    >
                      {RATINGS.map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          data-testid={`mistake-rate-${item.value}`}
                          disabled={busy}
                          onClick={() => void handleRate(item.value)}
                          className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition disabled:opacity-50 ${item.className}`}
                        >
                          <span className="text-label font-bold">
                            {item.value} {item.label}
                          </span>
                          <span className="text-meta opacity-75">{item.hint}</span>
                        </button>
                      ))}
                    </div>
                    {busy && (
                      <p className="mt-2 flex items-center gap-1.5 text-meta text-ink-400">
                        <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                        正在保存评分并更新 FSRS…
                      </p>
                    )}
                  </div>
                </section>
              )}

              {error && (
                <p
                  data-testid="mistake-practice-error"
                  className="rounded-xl border border-vermilion-500/25 bg-vermilion-500/10 px-3 py-2 text-xs text-vermilion-600"
                >
                  {error}
                </p>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
