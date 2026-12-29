import { useMemo, useState, type FormEvent } from "react";
import type { Course, DocumentItem, Flashcard } from "../lib/api";
import {
  WEEKDAY_LABELS,
  getCurrentSemesterWeek,
  getTodaySlots,
  hhmmToMinutes,
  type TimetableConfig,
  type TimetableSlot,
} from "../lib/timetable";
import { computeVocabToday, isVocabCard, isVocabCourse, isVocabTag } from "../lib/vocab";
import {
  BookOpenIcon,
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  PlayIcon,
  PlusIcon,
  SparkleIcon,
} from "./Icons";

import type { TimetableModalMode } from "./TimetableModal";

export interface HomePageProps {
  /** 当前课表配置（学期 / 作息 / 时段）。 */
  timetableConfig: TimetableConfig;
  /** 全部课程（含归档，组件内部只展示非归档）。 */
  courses: Course[];
  /** 全量文档（所有课程），用于「课程空间」卡片的教材计数。 */
  documents: DocumentItem[];
  documentsLoading?: boolean;
  /** 全量闪卡（所有课程），用于「单词书 · 每日背词」进度。 */
  flashcards: Flashcard[];
  /** 时间基准（毫秒），由上层定时刷新，用于「进行中 / 即将开始」高亮。 */
  now?: number;
  /** 打开课表弹窗并进入指定模式。 */
  onOpenTimetable: (mode: TimetableModalMode) => void;
  /** 上课：选中该课程并进入它的文件夹（documents 书架）视图。 */
  onEnterCourse: (courseId: string, courseName: string) => void;
  /** 行内「去绑定」：把同一 courseName 的所有时段绑定到目标课程。 */
  onBindCourse: (courseName: string, targetCourseId: string) => void | Promise<void>;
  /** 新建同名课程并绑定。 */
  onCreateAndBindCourse: (courseName: string) => void | Promise<unknown>;
  /** 快捷选课：点击课程卡片直接进入该课程的文件夹视图。 */
  onOpenCourse: (courseId: string) => void;
  /** 行内新建课程。 */
  onCreateCourse: (name: string) => Promise<Course | null> | Course | null;
  /** 进入纯单词本模式。 */
  onStartVocab: () => void;
}

type SlotStatus = "ongoing" | "upcoming" | "later" | "done";

interface TodaySlotRow {
  slot: TimetableSlot;
  startTime: string;
  endTime: string;
  status: SlotStatus;
}

function PinIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z" />
      <circle cx="12" cy="10" r="2.4" />
    </svg>
  );
}

export function HomePage({
  timetableConfig,
  courses,
  documents,
  documentsLoading = false,
  flashcards,
  now,
  onOpenTimetable,
  onEnterCourse,
  onBindCourse,
  onCreateAndBindCourse,
  onOpenCourse,
  onCreateCourse,
  onStartVocab,
}: HomePageProps) {
  const nowMs = now ?? Date.now();

  // 行内绑定面板：当前展开的时段 id / 是否正在保存
  const [bindingSlotId, setBindingSlotId] = useState<string | null>(null);
  const [bindingBusy, setBindingBusy] = useState(false);
  // 课程空间：行内新建
  const [createOpen, setCreateOpen] = useState(false);
  const [newCourseName, setNewCourseName] = useState("");
  const [creatingCourse, setCreatingCourse] = useState(false);
  // 单词书：当前选中的快捷词书 chip
  const [activeChip, setActiveChip] = useState<string>("all");

  const activeCourses = useMemo(
    () =>
      courses.filter(
        (c) => !c.deletedAt && c.status !== "archived" && !isVocabCourse(c),
      ),
    [courses],
  );

  const docsByCourse = useMemo(() => {
    const map = new Map<string, number>();
    for (const doc of documents) {
      map.set(doc.courseId, (map.get(doc.courseId) ?? 0) + 1);
    }
    return map;
  }, [documents]);

  const courseById = useMemo(() => {
    const map = new Map<string, Course>();
    for (const c of courses) {
      if (!c.deletedAt) map.set(c.id, c);
    }
    return map;
  }, [courses]);

  const today = useMemo(() => {
    const date = new Date(nowMs);
    const jsDay = date.getDay(); // 0 = 周日
    const weekday = (jsDay === 0 ? 7 : jsDay) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
    const week = getCurrentSemesterWeek(timetableConfig.semesterStart, date);
    const nowMinutes = date.getHours() * 60 + date.getMinutes();

    const slots = getTodaySlots(timetableConfig, date);

    let nextTaken = false;
    const rows: TodaySlotRow[] = slots.map((slot) => {
      const startP = timetableConfig.periods[slot.startPeriod - 1];
      const endP = timetableConfig.periods[slot.endPeriod - 1];
      const startTime = startP?.start ?? "";
      const endTime = endP?.end ?? "";
      const startMin = hhmmToMinutes(startTime);
      const endMin = hhmmToMinutes(endTime);
      let status: SlotStatus = "later";
      if (!Number.isNaN(startMin) && !Number.isNaN(endMin)) {
        if (nowMinutes >= startMin && nowMinutes <= endMin) {
          status = "ongoing";
          nextTaken = true;
        } else if (nowMinutes > endMin) {
          status = "done";
        } else if (!nextTaken) {
          status = "upcoming";
          nextTaken = true;
        }
      }
      return { slot, startTime, endTime, status };
    });

    return {
      weekday,
      weekdayLabel: WEEKDAY_LABELS[weekday - 1],
      week,
      dateLabel: `${date.getMonth() + 1} 月 ${date.getDate()} 日`,
      rows,
    };
  }, [timetableConfig, nowMs]);

  const hasTimetable = timetableConfig.slots.length > 0;

  const vocabToday = useMemo(() => computeVocabToday(flashcards, { now: new Date(nowMs) }), [
    flashcards,
    nowMs,
  ]);

  const vocabChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; count: number }> = [
      { key: "all", label: "生词本", count: vocabToday.total },
    ];
    const tagCount = new Map<string, number>();
    const courseCount = new Map<string, number>();
    for (const card of flashcards) {
      if (!isVocabCard(card)) continue;
      for (const raw of card.tags ?? []) {
        const tag = raw.trim();
        if (!tag || isVocabTag(tag)) continue;
        tagCount.set(tag, (tagCount.get(tag) ?? 0) + 1);
      }
      const courseName = courseById.get(card.courseId)?.name;
      if (courseName) courseCount.set(courseName, (courseCount.get(courseName) ?? 0) + 1);
    }
    const topTags = [...tagCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    for (const [tag, count] of topTags) {
      chips.push({ key: `tag:${tag}`, label: `#${tag}`, count });
    }
    if (chips.length === 1) {
      // 没有自定义标签时，退而展示词书分组（按课程聚合）
      const topCourses = [...courseCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
      for (const [name, count] of topCourses) {
        chips.push({ key: `course:${name}`, label: name, count });
      }
    }
    return chips;
  }, [flashcards, courseById, vocabToday.total]);

  const handlePickBind = async (courseName: string, targetCourseId: string) => {
    if (bindingBusy) return;
    setBindingBusy(true);
    try {
      await onBindCourse(courseName, targetCourseId);
      setBindingSlotId(null);
    } finally {
      setBindingBusy(false);
    }
  };

  const handleCreateAndBind = async (courseName: string) => {
    if (bindingBusy) return;
    setBindingBusy(true);
    try {
      await onCreateAndBindCourse(courseName);
      setBindingSlotId(null);
    } finally {
      setBindingBusy(false);
    }
  };

  const handleSubmitNewCourse = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newCourseName.trim();
    if (!name || creatingCourse) return;
    setCreatingCourse(true);
    try {
      const created = await onCreateCourse(name);
      if (created) {
        setNewCourseName("");
        setCreateOpen(false);
      }
    } finally {
      setCreatingCourse(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="home-page">
      {/* ------------------------------------------------------------------ */}
      {/* 顶部：今日课表                                                       */}
      {/* ------------------------------------------------------------------ */}
      <section className="card overflow-hidden" data-testid="home-timetable-card">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-ink-900/[0.07] px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ocean-500/[0.12] text-ocean-700">
              <CalendarIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-card-title font-bold leading-tight text-ink-900">
                今日课表 · {today.weekdayLabel}
              </h2>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-meta text-ink-400">
                <span>{today.dateLabel}</span>
                {hasTimetable && (
                  <>
                    <span className="text-ink-300">·</span>
                    <span>第 {today.week} 周</span>
                    <span className="text-ink-300">·</span>
                    <span>今日 {today.rows.length} 节</span>
                  </>
                )}
              </p>
            </div>
          </div>

          {hasTimetable && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="home-open-periods"
                onClick={() => onOpenTimetable("periods")}
                className="btn-secondary !min-h-[36px] !px-3 !py-1.5 text-xs"
              >
                <ClockIcon className="h-3.5 w-3.5" />
                编辑课表 / 作息时间
              </button>
              <button
                type="button"
                data-testid="home-open-web-import"
                onClick={() => onOpenTimetable("web-import")}
                className="btn-secondary !min-h-[36px] !px-3 !py-1.5 text-xs"
              >
                <SparkleIcon className="h-3.5 w-3.5 text-ocean-600" />
                网页导入课表
              </button>
            </div>
          )}
        </header>

        {!hasTimetable ? (
          <div className="p-4 sm:p-5">
            <div className="rounded-2xl border border-dashed border-ocean-500/30 bg-ocean-500/[0.04] px-4 py-5 text-center">
              <p className="font-display text-lead font-bold text-ink-800">还没有配置课表</p>
              <p className="mx-auto mt-1.5 max-w-md text-meta leading-relaxed text-ink-500">
                把本学期课表导进来，首页就会列出每天的课程；绑定课程空间后，点一下就能直接进对应课程的教材文件夹。
              </p>
              <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  data-testid="home-empty-web-import"
                  onClick={() => onOpenTimetable("web-import")}
                  className="btn-primary !min-h-[38px] !px-3.5 !py-2 text-xs"
                >
                  <SparkleIcon className="h-3.5 w-3.5" />
                  导入课表 / 网页导入
                </button>
                <button
                  type="button"
                  data-testid="home-empty-add"
                  onClick={() => onOpenTimetable("edit")}
                  className="btn-secondary !min-h-[38px] !px-3.5 !py-2 text-xs"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  手动添加
                </button>
                <button
                  type="button"
                  data-testid="home-empty-ai-image"
                  onClick={() => onOpenTimetable("ai-image")}
                  className="btn-ghost !min-h-[38px] !px-3 !py-2 text-xs"
                >
                  AI 截图识图
                </button>
              </div>
            </div>
          </div>
        ) : today.rows.length === 0 ? (
          <div className="px-4 py-6 text-center sm:px-5" data-testid="home-today-empty">
            <p className="font-display text-lead font-bold text-ink-800">今日无排课</p>
            <p className="mt-1 text-meta text-ink-400">
              今天没有要上的课，可以整理笔记、读教材，或者背一组单词。
            </p>
            <button
              type="button"
              onClick={() => onOpenTimetable("grid")}
              className="btn-secondary mt-3 !min-h-[38px] !px-3.5 !py-2 text-xs"
            >
              查看本周课表
            </button>
          </div>
        ) : (
          <ul className="space-y-2 p-3 sm:p-4">
            {today.rows.map(({ slot, startTime, endTime, status }) => {
              const highlight = status === "ongoing" || status === "upcoming";
              const bound = slot.courseId ? courseById.get(slot.courseId) : undefined;
              const binderOpen = bindingSlotId === slot.id;
              const timeLabel =
                startTime && endTime
                  ? `${startTime} - ${endTime}`
                  : `第 ${slot.startPeriod}-${slot.endPeriod} 节`;

              return (
                <li
                  key={slot.id}
                  data-testid={`home-slot-${slot.id}`}
                  className={`rounded-2xl border px-3.5 py-3 transition ${
                    highlight
                      ? "border-ocean-500/45 bg-ocean-500/[0.05]"
                      : "border-ink-900/10 bg-paper-50"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span
                      className="inline-flex w-[104px] shrink-0 items-center gap-1.5 font-mono text-meta font-semibold tabular-nums text-ink-700"
                      title={`第 ${slot.startPeriod}-${slot.endPeriod} 节`}
                    >
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: slot.color }}
                        aria-hidden="true"
                      />
                      {timeLabel}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="truncate font-display text-lead font-bold text-ink-900">
                          {slot.courseName}
                        </span>
                        {status === "ongoing" && (
                          <span className="chip border-ocean-500/35 bg-ocean-500/[0.14] text-ocean-700">
                            进行中
                          </span>
                        )}
                        {status === "upcoming" && (
                          <span className="chip border-ocean-500/25 bg-ocean-500/[0.08] text-ocean-700">
                            即将开始
                          </span>
                        )}
                        {status === "done" && (
                          <span className="chip border-ink-900/10 bg-ink-900/[0.04] text-ink-400">
                            已结束
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ink-400">
                        <span className="inline-flex items-center gap-1">
                          <PinIcon className="h-3.5 w-3.5" />
                          {slot.location || "地点待定"}
                        </span>
                        {slot.teacher && <span>· {slot.teacher}</span>}
                        <span>· 第 {slot.startPeriod}-{slot.endPeriod} 节</span>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      {bound ? (
                        <>
                          <button
                            type="button"
                            data-testid={`home-bound-badge-${slot.id}`}
                            onClick={() => setBindingSlotId(binderOpen ? null : slot.id)}
                            title="点击修改绑定"
                            aria-expanded={binderOpen}
                            className="chip border-emerald-600/25 bg-emerald-600/10 text-emerald-800 transition hover:bg-emerald-600/20"
                          >
                            <CheckIcon className="h-3 w-3" />
                            已绑定：{bound.name}
                          </button>
                          <button
                            type="button"
                            data-testid={`home-enter-${slot.id}`}
                            onClick={() => onEnterCourse(bound.id, slot.courseName)}
                            className={
                              highlight
                                ? "btn-primary !min-h-[36px] !px-3 !py-1.5 text-xs"
                                : "btn-secondary !min-h-[36px] !px-3 !py-1.5 text-xs"
                            }
                          >
                            {highlight ? "上课 → 进入课程文件夹" : "上课"}
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="chip border-ink-900/[0.14] bg-ink-900/[0.04] text-ink-500">
                            未绑定课程
                          </span>
                          <button
                            type="button"
                            data-testid={`home-bind-${slot.id}`}
                            onClick={() => setBindingSlotId(binderOpen ? null : slot.id)}
                            aria-expanded={binderOpen}
                            className="btn-secondary !min-h-[36px] !px-3 !py-1.5 text-xs"
                          >
                            去绑定
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {binderOpen && (
                    <div
                      className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl border border-ocean-500/25 bg-ocean-500/[0.05] px-2.5 py-2"
                      data-testid={`home-binder-${slot.id}`}
                    >
                      <span className="text-meta font-semibold text-ink-600">
                        绑定到课程空间
                      </span>
                      <select
                        aria-label={`为「${slot.courseName}」选择要绑定的课程空间`}
                        disabled={bindingBusy}
                        value=""
                        onChange={(event) => {
                          const value = event.target.value;
                          if (!value) return;
                          if (value === "__create__") {
                            void handleCreateAndBind(slot.courseName);
                            return;
                          }
                          void handlePickBind(slot.courseName, value);
                        }}
                        className="min-w-[190px] flex-1 rounded-lg border border-ink-900/[0.14] bg-paper-50 px-2.5 py-1.5 text-meta font-medium text-ink-800 outline-none focus:border-ocean-500 focus:ring-2 focus:ring-ocean-500/15"
                      >
                        <option value="">选择已有课程…</option>
                        {activeCourses.map((course) => (
                          <option key={course.id} value={course.id}>
                            {course.name}
                            {course.semester ? ` · ${course.semester}` : ""}
                          </option>
                        ))}
                        <option value="__create__">＋ 新建同名课程并绑定</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => setBindingSlotId(null)}
                        className="btn-ghost !min-h-[32px] !px-2 !py-1 text-meta"
                      >
                        {bindingBusy ? "保存中…" : "取消"}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 下方双栏：课程空间 · 快捷选课 ｜ 单词书 · 每日背词                    */}
      {/* ------------------------------------------------------------------ */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="card p-4 sm:p-5 lg:col-span-8" data-testid="home-course-space">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-ink-900/[0.06] text-ink-700">
                <BookOpenIcon className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h3 className="font-display text-lead font-bold text-ink-900">
                  课程空间 · 快捷选课
                </h3>
                <p className="text-meta text-ink-400">
                  共 {activeCourses.length} 门进行中的课程 · 点卡片直接进教材文件夹
                </p>
              </div>
            </div>
          </header>

          <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {activeCourses.map((course) => {
              const docCount = docsByCourse.get(course.id) ?? 0;
              return (
                <button
                  key={course.id}
                  type="button"
                  data-testid={`home-course-${course.id}`}
                  onClick={() => onOpenCourse(course.id)}
                  className="group flex min-h-[84px] flex-col justify-between gap-2 rounded-2xl border border-ink-900/10 bg-paper-50 p-3.5 text-left transition hover:-translate-y-0.5 hover:border-ocean-500/40 hover:bg-ocean-500/[0.04] hover:shadow-card focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ocean-500/15"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 truncate font-display text-body font-bold text-ink-900">
                      {course.name}
                    </span>
                    <span
                      className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: course.color || "#3d5d82" }}
                      aria-hidden="true"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ink-400">
                    <span className="font-semibold text-ink-600">
                      {documentsLoading && documents.length === 0 ? "…" : docCount} 份教材
                    </span>
                    <span className="text-ink-300">·</span>
                    <span>{course.noteCount} 篇笔记</span>
                    {course.semester && (
                      <>
                        <span className="text-ink-300">·</span>
                        <span className="truncate">{course.semester}</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })}

            {/* 虚线卡片：新建 / 管理课程 */}
            <div
              className="flex min-h-[84px] flex-col justify-center rounded-2xl border border-dashed border-ink-900/20 bg-paper-50/40 p-3.5"
              data-testid="home-course-manage"
            >
              {createOpen ? (
                <form onSubmit={handleSubmitNewCourse} className="flex flex-col gap-2">
                  <input
                    autoFocus
                    value={newCourseName}
                    onChange={(event) => setNewCourseName(event.target.value)}
                    placeholder="新课程名称"
                    maxLength={60}
                    disabled={creatingCourse}
                    className="field !px-2.5 !py-1.5 text-meta"
                    aria-label="新课程名称"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="submit"
                      disabled={creatingCourse || !newCourseName.trim()}
                      className="btn-primary !min-h-[32px] !px-2.5 !py-1.5 text-meta"
                    >
                      {creatingCourse ? "创建中…" : "创建课程"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreateOpen(false);
                        setNewCourseName("");
                      }}
                      className="btn-ghost !min-h-[32px] !px-2 !py-1.5 text-meta"
                    >
                      取消
                    </button>
                  </div>
                  <span className="text-meta text-ink-400">
                    重命名 / 归档 / 删除课程可进入任意课程工作区后在左侧课程栏管理
                  </span>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="flex h-full w-full flex-col items-start justify-center gap-1 text-left"
                >
                  <span className="inline-flex items-center gap-1.5 text-label font-semibold text-ink-700">
                    <PlusIcon className="h-4 w-4" />
                    新建 / 管理课程
                  </span>
                  <span className="text-meta text-ink-400">
                    行内新建课程，或进入课程工作区管理
                  </span>
                </button>
              )}
            </div>
          </div>

          {activeCourses.length === 0 && !createOpen && (
            <p className="mt-3 rounded-xl border border-ink-900/10 bg-paper-50/60 px-3 py-2 text-meta text-ink-400">
              还没有课程空间。点上面的「新建 / 管理课程」建第一门课，之后就能把课表里的课绑定过来。
            </p>
          )}
        </section>

        <section className="card p-4 sm:p-5 lg:col-span-4" data-testid="home-wordbook">
          <header className="flex items-center gap-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-emerald-600/10 text-emerald-700">
              <BookOpenIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display text-lead font-bold text-ink-900">单词书 · 每日背词</h3>
              <p className="text-meta text-ink-400">生词本共 {vocabToday.total} 词</p>
            </div>
          </header>

          <div className="mt-3.5 grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-ink-900/[0.08] bg-paper-50 px-2.5 py-2">
              <p className="text-meta text-ink-400">待复习</p>
              <p className="mt-0.5 font-mono text-lg font-bold leading-none text-ocean-700">
                {vocabToday.due}
              </p>
            </div>
            <div className="rounded-xl border border-ink-900/[0.08] bg-paper-50 px-2.5 py-2">
              <p className="text-meta text-ink-400">新词</p>
              <p className="mt-0.5 font-mono text-lg font-bold leading-none text-ink-900">
                {vocabToday.newWords}
              </p>
            </div>
            <div className="rounded-xl border border-ink-900/[0.08] bg-paper-50 px-2.5 py-2">
              <p className="text-meta text-ink-400">今日已背</p>
              <p className="mt-0.5 font-mono text-lg font-bold leading-none text-ink-900">
                {vocabToday.reviewedToday}
                <span className="text-meta font-semibold text-ink-400">
                  /{vocabToday.dailyGoal}
                </span>
              </p>
            </div>
          </div>

          <div className="mt-3">
            <div className="flex items-center justify-between text-meta text-ink-400">
              <span>今日进度</span>
              <span className="font-semibold text-ink-700">{vocabToday.progress}%</span>
            </div>
            <div
              className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-ink-900/[0.07]"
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
            </div>
          </div>

          <div className="mt-3.5 flex flex-wrap gap-1.5">
            {vocabChips.map((chip) => {
              const active = activeChip === chip.key;
              return (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => {
                    setActiveChip(chip.key);
                    onStartVocab();
                  }}
                  title="进入单词本开始背词"
                  className={`chip border transition ${
                    active
                      ? "border-emerald-600/30 bg-emerald-600/10 text-emerald-800"
                      : "border-ink-900/[0.12] bg-paper-50 text-ink-600 hover:bg-ink-900/[0.04]"
                  }`}
                >
                  {chip.label}
                  <span className="ml-1 font-mono text-meta text-ink-400">{chip.count}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="home-start-vocab"
            onClick={onStartVocab}
            className="btn-primary mt-4 w-full"
          >
            <PlayIcon className="h-4 w-4" />
            开始背单词
          </button>
          <p className="mt-2 text-center text-meta text-ink-400">
            {vocabToday.remaining > 0
              ? `今日还差 ${vocabToday.remaining} 词达标`
              : vocabToday.todayPlan > 0
                ? "今日计划已完成，可继续加练"
                : "还没有单词卡，先去闪卡页导入单词"}
          </p>
        </section>
      </div>
    </div>
  );
}
