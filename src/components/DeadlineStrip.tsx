import { useMemo, useState, type FormEvent } from "react";
import type { Course, CreateDeadlineInput, Deadline } from "../lib/api";
import {
  describeDeadline,
  formatDeadlineDate,
  localDateKey,
  sortDeadlines,
  type DeadlineTone,
} from "../lib/deadlines";
import { CalendarIcon, CheckIcon, LoaderIcon, PlusIcon, TrashIcon, XIcon } from "./Icons";
import { useDoubleConfirmDelete } from "../lib/useDoubleConfirmDelete";

interface DeadlineStripProps {
  courses: Course[];
  deadlines: Deadline[];
  loading?: boolean;
  /** Preselected course for new items (null = 不关联课程). */
  selectedCourseId: string | null;
  onAdd: (input: CreateDeadlineInput) => Promise<boolean>;
  onToggle: (deadline: Deadline) => Promise<boolean>;
  onDelete: (deadline: Deadline) => Promise<boolean>;
}

const TONE_CLASS: Record<DeadlineTone, string> = {
  overdue: "border-vermilion-500/30 bg-vermilion-500/10 text-vermilion-600",
  today: "border-amber-500/40 bg-amber-400/25 text-amber-800",
  soon: "border-amber-500/30 bg-amber-400/15 text-amber-700",
  normal: "border-ink-900/10 bg-ink-900/[0.04] text-ink-500",
  done: "border-ink-900/10 bg-ink-900/[0.03] text-ink-400",
};

/**
 * SG-06 lightweight deadline checklist on the notes home: homework, quizzes and
 * exam dates with overdue / today / within-3-days colour cues.
 */
export function DeadlineStrip({
  courses,
  deadlines,
  loading = false,
  selectedCourseId,
  onAdd,
  onToggle,
  onDelete,
}: DeadlineStripProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [courseId, setCourseId] = useState<string>(selectedCourseId ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const now = new Date();
  const sorted = useMemo(() => sortDeadlines(deadlines), [deadlines]);
  const openItems = sorted.filter((item) => !item.done);
  const doneItems = sorted.filter((item) => item.done);
  const visibleOpen = expanded ? openItems : openItems.slice(0, 3);
  const courseName = (id: string | null) =>
    id ? courses.find((course) => course.id === id)?.name ?? null : null;

  const openForm = () => {
    setFormOpen((open) => !open);
    setError(null);
    if (!formOpen) {
      setCourseId(selectedCourseId ?? "");
      if (!dueDate) {
        const nextWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
        setDueDate(localDateKey(nextWeek));
      }
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    if (!title.trim()) {
      setError("请填写截止事项标题，例如「第三章习题」");
      return;
    }
    if (!dueDate) {
      setError("请选择截止日期");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const ok = await onAdd({
        title: title.trim(),
        dueDate,
        courseId: courseId || null,
      });
      if (ok) {
        setTitle("");
        setFormOpen(false);
      } else {
        setError("保存失败，请稍后重试");
      }
    } catch {
      setError("保存失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (item: Deadline) => {
    if (busyId) return;
    setBusyId(item.id);
    try {
      await onToggle(item);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: Deadline) => {
    if (busyId) return;
    setBusyId(item.id);
    try {
      const ok = await onDelete(item);
      if (ok) setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  // v1.1.1: clicking the same delete button twice within 2 s deletes directly.
  const {
    confirmingId: confirmDeleteId,
    setConfirmingId: setConfirmDeleteId,
    requestDelete,
  } = useDoubleConfirmDelete((id) => {
    const item = deadlines.find((entry) => entry.id === id);
    if (item) void handleDelete(item);
  });

  const renderRow = (item: Deadline, isDone: boolean) => {
    const badge = describeDeadline(item, now);
    const course = courseName(item.courseId);
    const busy = busyId === item.id;
    return (
      <li
        key={item.id}
        data-testid="deadline-item"
        data-done={isDone ? "1" : "0"}
        className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 ${
          isDone ? "border-ink-900/10 bg-ink-900/[0.02]" : "border-ink-900/10 bg-paper-50/80"
        }`}
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={isDone}
          aria-label={isDone ? `恢复未完成：${item.title}` : `标记完成：${item.title}`}
          data-testid="deadline-toggle"
          disabled={busy}
          onClick={() => void handleToggle(item)}
          className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border transition disabled:opacity-50 ${
            isDone
              ? "border-emerald-600 bg-emerald-600 text-white"
              : "border-ink-900/25 bg-paper-50 text-transparent hover:border-ink-900/50"
          }`}
        >
          <CheckIcon className="h-3 w-3" />
        </button>
        <div className="min-w-0 flex-1">
          <p
            className={`truncate text-sm font-semibold ${
              isDone ? "text-ink-400 line-through" : "text-ink-800"
            }`}
            title={item.title}
          >
            {item.title}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ink-400">
            <span>{formatDeadlineDate(item.dueDate)}</span>
            {course && <span className="truncate">· {course}</span>}
          </p>
        </div>
        <span
          data-testid="deadline-badge"
          className={`chip shrink-0 border ${TONE_CLASS[badge.tone]}`}
        >
          {badge.relative}
        </span>
        {confirmDeleteId === item.id && (
          <span className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-testid="deadline-delete-confirm"
              disabled={busy}
              onClick={() => void handleDelete(item)}
              className="rounded-lg bg-vermilion-500 px-2 py-1 text-meta font-semibold text-white hover:bg-vermilion-600 disabled:opacity-60"
            >
              {busy ? "删除中…" : "确认删除"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmDeleteId(null)}
              aria-label="取消删除"
              className="grid h-7 w-7 place-items-center rounded-lg text-ink-400 hover:bg-ink-900/[0.06] hover:text-ink-700"
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </span>
        )}
        <button
          type="button"
          data-testid="deadline-delete"
          aria-label={
            confirmDeleteId === item.id
              ? `再次点击确认删除 ${item.title}`
              : `删除截止事项 ${item.title}`
          }
          aria-expanded={confirmDeleteId === item.id}
          title={confirmDeleteId === item.id ? "2 秒内再点一次直接删除" : "删除"}
          disabled={busy}
          onClick={() => requestDelete(item.id)}
          className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg transition disabled:opacity-50 ${
            confirmDeleteId === item.id
              ? "bg-vermilion-500/15 text-vermilion-600"
              : "text-ink-400 hover:bg-vermilion-500/10 hover:text-vermilion-600"
          }`}
        >
          <TrashIcon className="h-3.5 w-3.5" />
        </button>
      </li>
    );
  };

  return (
    <section
      aria-label="截止事项清单"
      data-testid="deadline-strip"
      className="nf-deadline-strip card mb-3 p-0"
    >
      <div className="nf-deadline-head flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-vermilion-500/10 text-vermilion-600">
            <CalendarIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0 leading-tight">
            <p className="text-label font-bold text-ink-800">
              截止事项
              {openItems.length > 0 && (
                <span className="ml-1.5 text-meta font-semibold text-ink-400">
                  {openItems.length} 项待办
                </span>
              )}
            </p>
            <p className="nf-deadline-sub truncate text-meta text-ink-400">
              作业、小测、考试日期，临近 3 天内会标黄，逾期标红
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {doneItems.length > 0 && (
            <button
              type="button"
              onClick={() => setShowDone((value) => !value)}
              className="rounded-lg px-2 py-1 text-meta font-semibold text-ink-500 hover:bg-ink-900/[0.05] hover:text-ink-800"
            >
              {showDone ? "收起已完成" : `已完成 (${doneItems.length})`}
            </button>
          )}
          <button
            type="button"
            data-testid="deadline-add-toggle"
            aria-expanded={formOpen}
            onClick={openForm}
            className="inline-flex items-center gap-1 rounded-lg border border-ink-900/10 bg-paper-50 px-2.5 py-1.5 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04]"
          >
            {formOpen ? <XIcon className="h-3.5 w-3.5" /> : <PlusIcon className="h-3.5 w-3.5" />}
            {formOpen ? "收起" : "添加"}
          </button>
        </div>
      </div>

      {formOpen && (
        <form
          onSubmit={(event) => void handleSubmit(event)}
          data-testid="deadline-form"
          className="mx-3.5 mb-3 grid gap-2 rounded-xl border border-ink-900/10 bg-paper-50/80 p-3 sm:mx-4 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_9.5rem_auto]"
        >
          <label className="block min-w-0">
            <span className="mb-1 block text-meta font-semibold text-ink-500">事项</span>
            <input
              data-testid="deadline-title-input"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                if (error) setError(null);
              }}
              maxLength={120}
              placeholder="例如：第三章习题 / 线代小测"
              className="field !py-2 text-xs"
              autoComplete="off"
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-meta font-semibold text-ink-500">课程（可选）</span>
            <select
              data-testid="deadline-course-select"
              value={courseId}
              onChange={(event) => setCourseId(event.target.value)}
              className="field !py-2 text-xs"
            >
              <option value="">不关联课程</option>
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-meta font-semibold text-ink-500">截止日期</span>
            <input
              data-testid="deadline-date-input"
              type="date"
              value={dueDate}
              onChange={(event) => {
                setDueDate(event.target.value);
                if (error) setError(null);
              }}
              className="field !py-2 text-xs"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              data-testid="deadline-submit"
              disabled={submitting}
              className="btn-primary w-full !px-4 !py-2 text-xs sm:w-auto"
            >
              {submitting && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
              {submitting ? "保存中…" : "添加"}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-meta font-medium text-vermilion-600 sm:col-span-4">
              {error}
            </p>
          )}
        </form>
      )}

      <div className="px-3.5 pb-3 sm:px-4">
        {loading && deadlines.length === 0 ? (
          <p className="py-2 text-meta text-ink-400">正在加载截止事项…</p>
        ) : openItems.length === 0 && doneItems.length === 0 ? (
          <p data-testid="deadline-empty" className="py-1 text-meta text-ink-400">
            还没有截止事项。点「添加」记下作业、小测或考试日期，就不会忘记交。
          </p>
        ) : (
          <>
            {openItems.length === 0 ? (
              <p className="py-1 text-meta text-ink-400">全部截止事项都已完成。</p>
            ) : (
              <ul className="space-y-1.5">
                {visibleOpen.map((item) => renderRow(item, false))}
              </ul>
            )}
            {openItems.length > 3 && (
              <button
                type="button"
                onClick={() => setExpanded((value) => !value)}
                className="mt-1.5 text-meta font-semibold text-ink-500 hover:text-ink-800 hover:underline"
              >
                {expanded ? "收起" : `展开其余 ${openItems.length - 3} 项`}
              </button>
            )}
            {showDone && doneItems.length > 0 && (
              <ul className="mt-1.5 space-y-1.5">
                {doneItems.map((item) => renderRow(item, true))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}
