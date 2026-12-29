import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Course, CourseStatus, CreateCourseInput } from "../lib/api";
import { COURSE_COLORS, STATUS_META } from "../lib/format";
import { isVocabCourse } from "../lib/vocab";
import { useDoubleConfirmDelete } from "../lib/useDoubleConfirmDelete";
import {
  BookOpenIcon,
  CheckIcon,
  ClockIcon,
  LayersIcon,
  LoaderIcon,
  PenLineIcon,
  PlusIcon,
  SparkleIcon,
  TrashIcon,
  XIcon,
} from "./Icons";

interface CoursePanelProps {
  courses: Course[];
  selectedCourseId: string | null;
  totalNotes: number;
  onSelect: (id: string | null) => void;
  onCreate: (input: CreateCourseInput) => Promise<boolean>;
  onCycleStatus: (course: Course) => Promise<void>;
  onDelete: (course: Course) => Promise<void>;
  onSeed: () => Promise<boolean>;
}

const STATUS_ORDER: CourseStatus[] = ["active", "exam_sprint", "archived"];

const MS_PER_DAY = 86_400_000;

/** Local calendar date (YYYY-MM-DD) as a day number, so DST never skews the diff. */
function toLocalDayNumber(date: Date): number {
  return Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / MS_PER_DAY,
  );
}

type Countdown = { label: string; tone: string };

/** Days left until the exam: >0 距考试 N 天, 0 今日考试, <0 已结束. */
function examCountdown(examDate: string | null): Countdown | null {
  if (!examDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(examDate.slice(0, 10));
  if (!match) return null;
  const examDay = Math.floor(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / MS_PER_DAY,
  );
  if (!Number.isFinite(examDay)) return null;
  const daysLeft = examDay - toLocalDayNumber(new Date());
  if (daysLeft < 0) {
    return { label: "已结束", tone: "border-ink-900/10 bg-ink-50 text-ink-400" };
  }
  if (daysLeft === 0) {
    return {
      label: "今日考试",
      tone: "border-vermilion-500/40 bg-vermilion-500 text-white shadow-sm",
    };
  }
  return {
    label: `距考试 ${daysLeft} 天`,
    tone:
      daysLeft <= 7
        ? "border-vermilion-500/30 bg-vermilion-500/[0.12] text-vermilion-600 animate-pulse"
        : "border-amber-500/30 bg-amber-400/[0.18] text-amber-700 shadow-sm",
  };
}

export function CoursePanel({
  courses,
  selectedCourseId,
  totalNotes,
  onSelect,
  onCreate,
  onCycleStatus,
  onDelete,
  onSeed,
}: CoursePanelProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [semester, setSemester] = useState("");
  const [color, setColor] = useState<string>(COURSE_COLORS[0]);
  const [status, setStatus] = useState<CourseStatus>("active");
  const [examDate, setExamDate] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [cyclingIds, setCyclingIds] = useState<string[]>([]);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // v1.5：内部占位课程「单词本」不再出现在课程空间列表里，避免与导入的英语课混淆。
  const visibleCourses = useMemo(
    () => courses.filter((course) => !isVocabCourse(course)),
    [courses],
  );

  // Keep form closed on empty state so onboarding CTA is immediately visible.

  const handleDelete = async (course: Course) => {
    if (deletingId) return;
    setDeletingId(course.id);
    try {
      await onDelete(course);
    } finally {
      setDeletingId(null);
      setConfirmingId(null);
    }
  };

  // v1.1.1: clicking the same trash button twice within 2 s deletes directly.
  const { confirmingId, setConfirmingId, requestDelete } = useDoubleConfirmDelete((id) => {
    const course = courses.find((item) => item.id === id);
    if (course) void handleDelete(course);
  });

  useEffect(() => {
    if (confirmingId && !visibleCourses.some((course) => course.id === confirmingId)) {
      setConfirmingId(null);
    }
  }, [visibleCourses, confirmingId, setConfirmingId]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError("请先填写课程名称");
      return;
    }
    setSubmitting(true);
    try {
      const ok = await onCreate({
        name: trimmed,
        semester: semester.trim(),
        color,
        status,
        examDate: examDate || null,
      });
      if (ok) {
        setName("");
        setSemester("");
        setColor(COURSE_COLORS[0]);
        setStatus("active");
        setExamDate("");
        setNameError(null);
        setFormOpen(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSeed = async () => {
    if (seeding) return;
    setSeeding(true);
    try {
      await onSeed();
    } finally {
      setSeeding(false);
    }
  };

  const handleCycleStatus = async (course: Course) => {
    if (cyclingIds.includes(course.id)) return;
    setCyclingIds((ids) => [...ids, course.id]);
    try {
      await onCycleStatus(course);
    } finally {
      setCyclingIds((ids) => ids.filter((id) => id !== course.id));
    }
  };

  return (
    <section className="card p-3.5" aria-labelledby="courses-heading">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-ink-800 text-paper-50">
            <LayersIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 id="courses-heading" className="truncate font-display text-base font-bold leading-tight text-ink-900">
              课程空间
            </h2>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setFormOpen((open) => !open)}
          aria-expanded={formOpen}
          aria-controls="create-course-form"
          className={
            formOpen
              ? "btn-ghost shrink-0 !px-2 !py-1.5 text-xs"
              : "btn-primary shrink-0 !px-2.5 !py-1.5 text-xs"
          }
        >
          {formOpen ? <XIcon className="h-3.5 w-3.5" /> : <PlusIcon className="h-3.5 w-3.5" />}
          <span>{formOpen ? "收起" : "新建课程"}</span>
        </button>
      </div>

      {formOpen && (
        <form
          id="create-course-form"
          onSubmit={handleSubmit}
          className="mt-3 animate-fade-up space-y-3 rounded-2xl border border-ink-900/10 bg-paper-50/65 p-3"
        >
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-ink-500">
              课程名称
            </span>
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (nameError) setNameError(null);
              }}
              maxLength={80}
              placeholder="例如：线性代数、计算机网络"
              className={`field ${nameError ? "!border-vermilion-500/60 !ring-vermilion-500/10" : ""}`}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? "course-name-error" : undefined}
              autoComplete="off"
            />
            {nameError && (
              <span id="course-name-error" className="mt-1 block text-xs text-vermilion-600">
                {nameError}
              </span>
            )}
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-ink-500">
              学期 <span className="font-normal text-ink-300">（可选）</span>
            </span>
            <input
              value={semester}
              onChange={(event) => setSemester(event.target.value)}
              maxLength={40}
              placeholder="例如：2026 秋季学期"
              className="field"
              autoComplete="off"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-ink-500">
              目标考试日期 <span className="font-normal text-ink-300">（可选）</span>
            </span>
            <input
              type="date"
              value={examDate}
              onChange={(event) => setExamDate(event.target.value)}
              className="field"
            />
          </label>

          <div>
            <span className="mb-1 block text-xs font-semibold text-ink-500">
              课程状态
            </span>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="课程状态">
              {STATUS_ORDER.map((item) => {
                const meta = STATUS_META[item];
                const active = status === item;
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setStatus(item)}
                    aria-pressed={active}
                    className={`min-h-[36px] whitespace-nowrap rounded-xl border px-1.5 py-1.5 text-meta font-semibold transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ink-500/15 ${
                      active
                        ? "border-ink-700/30 bg-ink-800 text-paper-50 shadow-sm"
                        : "border-ink-900/10 bg-paper-50/70 text-ink-500 hover:border-ink-900/20 hover:text-ink-800"
                    }`}
                  >
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="课程颜色">
              {COURSE_COLORS.map((swatch) => {
                const active = color === swatch;
                return (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => setColor(swatch)}
                    aria-label={`选择颜色 ${swatch}`}
                    aria-pressed={active}
                    title={swatch}
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-white transition active:scale-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ink-500/20 ${
                      active ? "ring-2 ring-ink-700 ring-offset-2 ring-offset-paper-50" : "hover:scale-105"
                    }`}
                    style={{ backgroundColor: swatch }}
                  >
                    {active && <CheckIcon className="h-3.5 w-3.5" />}
                  </button>
                );
              })}
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="btn-primary w-full justify-center !px-4 !py-2 text-xs"
            >
              {submitting ? (
                <LoaderIcon className="h-4 w-4 animate-spin" />
              ) : (
                <PlusIcon className="h-4 w-4" />
              )}
              {submitting ? "创建中…" : "创建课程"}
            </button>
          </div>
        </form>
      )}

      {visibleCourses.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-4 py-6 text-center">
          <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-amber-400/20 text-amber-600">
            <BookOpenIcon className="h-5 w-5" />
          </span>
          <p className="mt-3 text-sm font-semibold text-ink-800">还没有课程空间</p>
          <p className="mx-auto mt-1 max-w-xs text-body leading-relaxed text-ink-400">
            先载入两门示例课程看看效果，或在上方直接创建一门课。
          </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={handleSeed}
              disabled={seeding}
              className="btn-primary !px-3.5 !py-2 text-xs"
            >
              {seeding ? (
                <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <SparkleIcon className="h-3.5 w-3.5" />
              )}
              {seeding ? "写入中…" : "载入示例数据"}
            </button>
            <button
              type="button"
              onClick={() => setFormOpen(true)}
              className="btn-secondary !px-3.5 !py-2 text-xs"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              新建第一门课
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-1.5">
          <button
            type="button"
            onClick={() => onSelect(null)}
            aria-pressed={selectedCourseId === null}
            className={`flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ink-500/15 ${
              selectedCourseId === null
                ? "border-ink-700/25 bg-paper-50 shadow-sm ring-1 ring-ink-700/10"
                : "border-transparent hover:border-ink-900/10 hover:bg-paper-50/60"
            }`}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ink-900/[0.06] text-ink-600">
              <LayersIcon className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink-900">全部课程</span>
              <span className="mt-0.5 block text-meta text-ink-400">跨课程浏览与全文检索</span>
            </span>
            <span className="chip shrink-0 border-ink-900/10 bg-paper-50/70 text-ink-500">
              {totalNotes} 篇
            </span>
          </button>

          {visibleCourses.map((course) => {
            const meta = STATUS_META[course.status] ?? STATUS_META.active;
            const nextMeta = STATUS_META[meta.next] ?? STATUS_META.active;
            const countdown = examCountdown(course.examDate);
            const selected = selectedCourseId === course.id;
            const confirming = confirmingId === course.id;
            const deleting = deletingId === course.id;
            const cycling = cyclingIds.includes(course.id);

            return (
              <div
                key={course.id}
                className={`group relative rounded-2xl border transition duration-150 ${
                  selected
                    ? "border-ink-700/25 bg-paper-50 shadow-sm ring-1 ring-ink-700/10"
                    : "border-transparent hover:border-ink-900/10 hover:bg-paper-50/60"
                }`}
              >
                {/* Full-card hit target: the content layer lets clicks fall through to this
                    button except on nested controls (delete / status cycle). */}
                <button
                  type="button"
                  onClick={() => onSelect(course.id)}
                  aria-pressed={selected}
                  aria-label={`选择课程 ${course.name}`}
                  className="absolute inset-0 z-0 cursor-pointer rounded-2xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ink-500/15"
                />
                <div className="pointer-events-none relative z-10 space-y-1.5 p-2.5">
                  <div className="flex items-center gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl py-0.5 text-left">
                      <span
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl font-display text-sm font-bold"
                        style={{ backgroundColor: `${course.color}1f`, color: course.color }}
                      >
                        {course.name.trim().charAt(0) || "课"}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-ink-900">
                            {course.name}
                          </span>
                          {selected && (
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                          )}
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ink-400">
                          {course.semester && (
                            <span className="max-w-[120px] truncate">{course.semester}</span>
                          )}
                          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap">
                            <PenLineIcon className="h-3 w-3" />
                            {course.noteCount} 篇
                          </span>
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-label={`删除课程 ${course.name}`}
                      aria-expanded={confirming}
                      title={confirming ? "2 秒内再点一次直接删除" : "删除课程"}
                      onClick={() => requestDelete(course.id)}
                      className={`icon-btn pointer-events-auto shrink-0 transition-opacity ${
                        confirming
                          ? "bg-vermilion-500/10 !text-vermilion-600 opacity-100"
                          : "hover:!text-vermilion-600 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 md:focus-visible:opacity-100"
                      }`}
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pl-11">
                    <button
                      type="button"
                      onClick={() => handleCycleStatus(course)}
                      disabled={cycling}
                      title={`当前「${meta.label}」，点击切换为「${nextMeta.label}」`}
                      className={`pointer-events-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-meta font-semibold transition hover:brightness-[0.98] active:scale-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ink-500/15 disabled:cursor-not-allowed disabled:opacity-60 ${meta.pill}`}
                    >
                      {cycling ? (
                        <LoaderIcon className="h-3 w-3 animate-spin" />
                      ) : (
                        <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                      )}
                      {meta.label}
                    </button>
                    {countdown && (
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-meta font-semibold ${countdown.tone}`}
                      >
                        <ClockIcon className="h-2.5 w-2.5" />
                        {countdown.label}
                      </span>
                    )}
                  </div>
                </div>

                {confirming && (
                  <div className="pointer-events-auto relative z-10 mx-2 mb-2 flex animate-fade-up flex-wrap items-center justify-between gap-2 rounded-xl border border-vermilion-500/20 bg-vermilion-500/[0.06] px-3 py-2 text-xs">
                    <span className="leading-relaxed text-ink-600">
                      删除「{course.name}」将同时移除其下 {course.noteCount} 篇笔记，以及关联的资料文档、摘录、手写批注、闪卡与复习日志（删除后可通过提示栏撤销）。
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
                        onClick={() => handleDelete(course)}
                        disabled={deleting}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-vermilion-500 px-3 py-1.5 font-semibold text-white transition hover:bg-vermilion-600 disabled:opacity-60"
                      >
                        {deleting && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
                        {deleting ? "删除中…" : "确认删除"}
                      </button>
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {visibleCourses.length > 0 && (
        <p className="mt-4 border-t border-ink-900/[0.07] pt-3 text-meta leading-relaxed text-ink-400">
          点击状态徽标可循环切换：在修 → 考前冲刺 → 已结课。
        </p>
      )}
    </section>
  );
}
